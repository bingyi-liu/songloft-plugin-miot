import type { MiotConfig } from "../types";
import { get, post, messageOf } from "../api";
import { defaultConfig, state } from "./core";

export async function loadConfig(): Promise<void> {
  const config = await get<MiotConfig>("/config");
  // Normalize nullable fields before touching the reactive object: never expose
  // transient null arrays (reactivity can render between individual assignments).
  const normalized: MiotConfig = {
    ...defaultConfig,
    ...(config || {}),
    suggested_addresses: Array.isArray(config?.suggested_addresses)
      ? config.suggested_addresses
      : [],
    external_search_sources: Array.isArray(config?.external_search_sources)
      ? config.external_search_sources
      : [],
    music_api_model_disabled: Array.isArray(config?.music_api_model_disabled)
      ? config.music_api_model_disabled
      : [],
    music_api_model_defaults: Array.isArray(config?.music_api_model_defaults)
      ? config.music_api_model_defaults
      : [],
    device_audio_formats:
      config?.device_audio_formats &&
      typeof config.device_audio_formats === "object" &&
      !Array.isArray(config.device_audio_formats)
        ? { ...config.device_audio_formats }
        : {},
    ai_config:
      config?.ai_config && typeof config.ai_config === "object"
        ? { ...config.ai_config }
        : {},
  };
  Object.assign(state.config, normalized);
  state.configLoaded = true;
}

let savedConfig = "";
let pendingConfigPatch: Partial<MiotConfig> | null = null;
let configSavePromise: Promise<void> | null = null;
export function configFingerprint(): string {
  return JSON.stringify(state.config);
}

/** refreshAll / retryInitialConfig 成功后重置已保存基线。 */
export function markConfigSaved(): void {
  savedConfig = configFingerprint();
}

export function saveConfig(patch: Partial<MiotConfig>): Promise<void> {
  const snapshot = JSON.parse(JSON.stringify(patch)) as Partial<MiotConfig>;
  Object.assign(state.config, snapshot);
  const saved = JSON.parse(savedConfig || "{}") as Partial<MiotConfig>;
  const changed = Object.keys(snapshot).some(
    (key) =>
      JSON.stringify(snapshot[key as keyof MiotConfig]) !==
      JSON.stringify(saved[key as keyof MiotConfig]),
  );
  if (!changed && !pendingConfigPatch && !configSavePromise)
    return Promise.resolve();
  pendingConfigPatch = { ...(pendingConfigPatch || {}), ...snapshot };
  if (configSavePromise) return configSavePromise;

  state.configSaving = true;
  state.configSaveState = "saving";
  state.configSaveError = "";
  configSavePromise = (async () => {
    try {
      while (pendingConfigPatch) {
        const nextPatch = pendingConfigPatch;
        pendingConfigPatch = null;
        try {
          await post("/config", nextPatch);
        } catch (error) {
          // Keep the failed write and prefer any newer edits for the same key.
          pendingConfigPatch = { ...nextPatch, ...(pendingConfigPatch || {}) };
          throw error;
        }
        if (
          nextPatch.server_host !== undefined &&
          state.config.server_host === nextPatch.server_host
        ) {
          const host = nextPatch.server_host.trim();
          state.config.server_host_status = !host
            ? "empty"
            : /^https?:\/\/(?:localhost|127(?:\.\d{1,3}){3}|\[::1\])(?::|\/|$)/i.test(
                  host,
                )
              ? "loopback"
              : "ok";
        }
        savedConfig = JSON.stringify({
          ...JSON.parse(savedConfig || "{}"),
          ...nextPatch,
        });
      }
      state.configSaveState = "saved";
    } catch (error) {
      state.configSaveState = "error";
      state.configSaveError = messageOf(error);
      throw error;
    } finally {
      state.configSaving = false;
      configSavePromise = null;
    }
  })();
  // Automatic change handlers may intentionally ignore the returned promise.
  // Awaiting callers still receive rejection; the persistent UI owns feedback.
  void configSavePromise.catch(() => {});
  return configSavePromise;
}

export function retryConfigSave(): Promise<void> {
  return saveConfig({});
}


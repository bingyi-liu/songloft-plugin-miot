import { onPush } from "@songloft/lynx-plugin-sdk";
import { PluginSocket as WebSocket } from "../socket";
import type { ChatStatus } from "../../../src/chat/types";
import { computed, reactive } from "@vue/reactivity";
import { del, get, messageOf, pluginWebSocketUrl, post, query } from "../api";
import type {
  Account,
  AccountDevices,
  ConversationMessage,
  Device,
  DeviceGroup,
  ProgressGroup,
  IndexStatus,
  MemoryEntity,
  MemoryStats,
  MiotConfig,
  PlayerStatus,
  Playlist,
  PlaylistProgress,
  PlayMode,
  ScheduleLog,
  ScheduledTask,
  SearchProvider,
  Song,
  VoiceCommand,
  Webhook,
} from "../types";

export const defaultConfig: MiotConfig = {
  server_host: "",
  server_host_status: "empty",
  suggested_addresses: [],
  conversation_monitor_enabled: false,
  conversation_poll_interval: 1,
  debug_log_enabled: false,
  voice_command_enabled: false,
  voice_memory_enabled: true,
  voice_memory_max_records: 100,
  scheduled_tasks_enabled: false,
  timezone: "Asia/Shanghai",
  force_mp3: false,
  radio_force_mp3: false,
  device_audio_formats: {},
  volume_normalize: false,
  song_transition_offset: 0,
  max_song_index: 10000,
  external_search_enabled: false,
  external_search_url: "",
  external_search_token: "",
  external_search_sources: [],
  external_search_playlist_id: "",
  external_search_timeout: 6,
  external_search_no_import: false,
  search_priority: "external_first",
  song_match_threshold: 70,
  music_api_model_disabled: [],
  music_api_model_defaults: [],
  indicator_light_enabled: false,
  interrupt_tts_hint_enabled: false,
  interrupt_tts_hint_text: "正在搜索，请稍候",
  play_announcement_enabled: false,
  play_announcement_template: "即将播放{artist}的{song}",
  play_announcement_wait_mode: "auto",
  play_announcement_delay: 3,
  play_announcement_scope: "voice",
  smart_resume_timeout: 30,
  hourly_chime_resume_enabled: false,
  default_cover_id: "",
  touchscreen_lyrics_enabled: false,
  ai_config: {},
};

export interface SnackbarState {
  text: string;
  kind: "info" | "success" | "warning" | "error";
  token: number;
}

export interface OperationLogEntry {
  id: number;
  time: string;
  message: string;
  success: boolean;
  ttsText?: string;
}

export interface ConfirmState {
  open: boolean;
  title: string;
  message: string;
  confirmText: string;
  dangerous: boolean;
  /**
   * 可选复选框：出现在确认对话框正文下方，勾选状态随 resolve 一起回传。
   * 用于"删歌"这种"是/否" + "要不要顺带做另一件事"的确认场景。
   */
  checkbox?: { label: string; checked: boolean };
  resolve?: (value: { confirmed: boolean; checked: boolean }) => void;
}

export const state = reactive({
  chatStatus: null as ChatStatus | null,
  refreshing: false,
  config: { ...defaultConfig } as MiotConfig,
  configLoaded: false,
  configSaving: false,
  configSaveState: "idle" as "idle" | "saving" | "saved" | "error",
  configSaveError: "",
  accounts: [] as Account[],
  devices: [] as AccountDevices[],
  groups: [] as DeviceGroup[],
  progressGroups: [] as ProgressGroup[],
  currentAccountId: "",
  currentDeviceId: "",
  playlists: [] as Playlist[],
  player: {} as Omit<PlayerStatus, "position">,
  playerBusy: false,
  playerSyncing: false,
  statusConnected: false,
  playerStatusState: "unknown" as "unknown" | "loading" | "ready" | "error",
  schedules: [] as ScheduledTask[],
  scheduleLogs: [] as ScheduleLog[],
  voiceCommands: [] as VoiceCommand[],
  customVoiceCommands: [] as VoiceCommand[],
  customVoiceCommandsStatus: "loading" as "loading" | "ready" | "error" | "saving",
  customVoiceCommandsError: "",
  conversationMessages: [] as ConversationMessage[],
  conversationStatus: null as Record<string, unknown> | null,
  webhooks: [] as Webhook[],
  indexStatus: {} as IndexStatus,
  memoryStats: {} as MemoryStats,
  memoryEntities: [] as MemoryEntity[],
  memoryUnclassified: [] as Array<Record<string, unknown>>,
  memoryAmbiguous: [] as Array<Record<string, unknown>>,
  searchProviders: [] as SearchProvider[],
  aiModels: [] as Array<{ id: string; ownedBy?: string }>,
  aiModelLoading: false,
  aiModelError: "" as string,
  snackbar: null as SnackbarState | null,
  confirm: {
    open: false,
    title: "",
    message: "",
    confirmText: "确定",
    dangerous: false,
  } as ConfirmState,
  operationLog: [] as OperationLogEntry[],
});

export const playerProgress = reactive({
  position: undefined as number | undefined,
});

export function deviceId(device: Device): string {
  return String(device.device_id || device.deviceID || device.id || "");
}

export function deviceName(device: Device): string {
  return device.name || device.alias || "未命名设备";
}

// 歌单选项统一显示成「名称 (歌曲数)」。数量直接来自后端 /playlists 的 song_count，
// 用户靠它比对新导入的歌曲有没有真的入库（songloft-org/songloft-plugin-miot#79）。
export function playlistLabel(playlist: Playlist): string {
  return `${playlist.name} (${playlist.song_count ?? 0})`;
}

export const managedAccounts = computed(() =>
  state.devices
    .map((account) => ({
      ...account,
      devices: account.devices.filter((device) => device.managed),
    }))
    .filter((account) => account.devices.length > 0),
);

export const currentDevice = computed(() => {
  const account = managedAccounts.value.find(
    (item) => item.account_id === state.currentAccountId,
  );
  return (
    account?.devices.find(
      (device) => deviceId(device) === state.currentDeviceId,
    ) || null
  );
});

export const managedDevices = computed(() =>
  managedAccounts.value.flatMap((account) =>
    account.devices.map((device) => ({
      accountId: account.account_id,
      accountName: account.account_name || account.account_id,
      device,
    })),
  ),
);

let snackbarTimer: ReturnType<typeof setTimeout> | null = null;
let snackbarToken = 0;

export function notify(
  text: string,
  kind: SnackbarState["kind"] = "info",
  duration = 3200,
): void {
  snackbarToken += 1;
  const token = snackbarToken;
  state.snackbar = { text, kind, token };
  if (snackbarTimer) clearTimeout(snackbarTimer);
  snackbarTimer = setTimeout(() => {
    if (state.snackbar?.token === token) state.snackbar = null;
  }, duration);
}

let operationId = 0;
export function addOperation(
  message: string,
  success: boolean,
  text?: string,
): void {
  const ttsText = text?.trim() || undefined;
  const existingIndex =
    ttsText === undefined
      ? -1
      : state.operationLog.findIndex((item) => item.ttsText === ttsText);
  const existing =
    existingIndex >= 0
      ? state.operationLog.splice(existingIndex, 1)[0]
      : undefined;
  state.operationLog.unshift({
    id: existing?.id ?? ++operationId,
    time: new Date().toLocaleTimeString(),
    message,
    success,
    ttsText,
  });
  state.operationLog.splice(30);
}

export function confirmAction(
  title: string,
  message: string,
  confirmText = "确定",
  dangerous = false,
  checkbox?: { label: string; initial?: boolean },
): Promise<{ confirmed: boolean; checked: boolean }> {
  return new Promise((resolve) => {
    state.confirm = {
      open: true,
      title,
      message,
      confirmText,
      dangerous,
      checkbox: checkbox
        ? { label: checkbox.label, checked: !!checkbox.initial }
        : undefined,
      resolve,
    };
  });
}

export function resolveConfirm(value: boolean): void {
  const checked = !!state.confirm.checkbox?.checked;
  state.confirm.resolve?.({ confirmed: value, checked });
  state.confirm.open = false;
  state.confirm.resolve = undefined;
  state.confirm.checkbox = undefined;
}

/** 清理 core 域的定时器与确认弹层（disposeStore 调用）。 */
export function disposeCore(): void {
  if (snackbarTimer) clearTimeout(snackbarTimer);
  state.confirm.resolve?.({ confirmed: false, checked: false });
}

/** 只保留当前歌单列表（播放器用于判定歌单名/内置/虚拟歌单），不再加载歌单歌曲分页。 */
export async function loadPlaylists(): Promise<void> {
  state.playlists = (await get<Playlist[]>("/playlists")) || [];
}


import { del, get, post, query, messageOf } from "../api";
import type { ConversationMessage, DeviceGroup, IndexStatus, MemoryEntity, MemoryStats, ProgressGroup, ScheduleLog, ScheduledTask, SearchProvider, VoiceCommand, Webhook, PlayerStatus } from "../types";
import { state, playerProgress, notify, addOperation, confirmAction, resolveConfirm, defaultConfig, loadPlaylists, disposeCore } from "./core";
import { configFingerprint, loadConfig, saveConfig, markConfigSaved } from "./config";
import { loadAccountsAndDevices, resetPlayerTarget, refreshPlayerStatus, connectStatusStream, disconnectStatusStream } from "./player";

export async function loadGroups(): Promise<void> {
  state.groups = (await get<DeviceGroup[]>("/groups")) || [];
}

export async function loadProgressGroups(): Promise<void> {
  state.progressGroups = (await get<ProgressGroup[]>('/progress-groups')) || [];
}

export async function saveProgressGroup(
  group: Pick<ProgressGroup, 'name' | 'members'> & { id?: string },
): Promise<void> {
  if (group.id) await post('/progress-groups/update', group);
  else await post('/progress-groups', group);
  await loadProgressGroups();
  notify('播放进度共享组已保存', 'success');
}

export async function deleteProgressGroup(id: string): Promise<void> {
  await del(`/progress-groups${query({ id })}`);
  await loadProgressGroups();
  notify('播放进度共享组已删除', 'success');
}

export async function saveGroup(
  group: Pick<DeviceGroup, "name" | "members"> & { id?: string },
) {
  if (group.id) await post("/groups/update", group);
  else await post("/groups", group);
  await loadGroups();
  notify("设备分组已保存", "success");
}

export async function deleteGroup(id: string) {
  await del(`/groups${query({ id })}`);
  await loadGroups();
  notify("设备分组已删除", "success");
}

export async function loadSchedules(): Promise<void> {
  const result = await get<{ enabled: boolean; tasks: ScheduledTask[] }>(
    "/schedules",
  );
  state.schedules = Array.isArray(result?.tasks) ? result.tasks : [];
  state.config.scheduled_tasks_enabled = !!result?.enabled;
}

export async function saveSchedule(task: ScheduledTask): Promise<void> {
  if (task.id) await post("/schedules/update", task);
  else await post("/schedules", task);
  await loadSchedules();
  notify("定时任务已保存", "success");
}

export async function toggleSchedule(
  task: ScheduledTask,
  enabled: boolean,
): Promise<void> {
  await post("/schedules/toggle", { id: task.id, enabled });
  task.enabled = enabled;
}

export async function deleteSchedule(id: string): Promise<void> {
  await del(`/schedules${query({ id })}`);
  await loadSchedules();
}

export async function loadScheduleLogs(): Promise<void> {
  const result = await get<{ logs: ScheduleLog[] }>("/schedules/logs?limit=50");
  state.scheduleLogs = result.logs || [];
}

export async function loadVoiceData(): Promise<void> {
  const [commands, conversation, webhooks, index] = await Promise.all([
    get<{ enabled: boolean; commands: VoiceCommand[] }>("/voice-commands"),
    get<Record<string, unknown>>("/conversation/status").catch(() => null),
    get<Webhook[]>("/conversation/webhooks").catch(() => []),
    get<IndexStatus>("/indexing/status").catch(() => ({})),
  ]);
  state.voiceCommands = Array.isArray(commands?.commands)
    ? commands.commands
    : [];
  state.config.voice_command_enabled = !!commands?.enabled;
  state.conversationStatus =
    conversation && typeof conversation === "object" ? conversation : null;
  state.webhooks = Array.isArray(webhooks) ? webhooks : [];
  state.indexStatus = index && typeof index === "object" ? index : {};
}

export async function saveVoiceCommands(
  commands = state.voiceCommands,
): Promise<void> {
  await post("/voice-commands", { commands });
  state.voiceCommands = commands;
  notify("语音口令已保存", "success");
}

export const loadCustomVoiceCommands = sharePending(async () => {
  if (state.customVoiceCommandsStatus === "saving") return;
  state.customVoiceCommandsStatus = "loading";
  state.customVoiceCommandsError = "";
  try {
    const result = await get<{ commands: VoiceCommand[] }>("/custom-commands");
    if (!Array.isArray(result?.commands)) throw new Error("自定义口令响应格式无效");
    state.customVoiceCommands = result.commands;
    state.customVoiceCommandsStatus = "ready";
  } catch (error) {
    state.customVoiceCommandsError = `读取自定义口令失败：${messageOf(error)}`;
    state.customVoiceCommandsStatus = "error";
  }
});

export async function saveCustomVoiceCommands(commands: VoiceCommand[]): Promise<void> {
  if (state.customVoiceCommandsStatus !== "ready") {
    throw new Error("请先加载自定义口令，等待当前操作完成");
  }
  state.customVoiceCommandsStatus = "saving";
  try {
    const result = await post<{ commands: VoiceCommand[] }>("/custom-commands", { commands });
    if (!Array.isArray(result?.commands)) {
      throw new Error("保存响应格式无效");
    }
    state.customVoiceCommands = result.commands;
  } catch (error) {
    state.customVoiceCommandsStatus = "error";
    state.customVoiceCommandsError = `保存自定义口令失败，请重新读取：${messageOf(error)}`;
    throw error;
  }
  state.customVoiceCommandsStatus = "ready";
  notify("自定义口令已保存", "success");
}

export async function loadConversationMessages(): Promise<void> {
  state.conversationMessages =
    (await get<ConversationMessage[]>("/conversation/messages?limit=50")) || [];
}

export async function addWebhook(name: string, url: string): Promise<void> {
  await post("/conversation/webhooks", { name, url });
  state.webhooks = await get<Webhook[]>("/conversation/webhooks");
}

export async function deleteWebhook(id: string): Promise<void> {
  await del(`/conversation/webhooks${query({ id })}`);
  state.webhooks = await get<Webhook[]>("/conversation/webhooks");
}

export async function refreshIndex(): Promise<void> {
  await post("/indexing/refresh");
  notify("索引刷新已开始", "success");
  setTimeout(async () => {
    state.indexStatus = await get<IndexStatus>("/indexing/status").catch(
      () => state.indexStatus,
    );
  }, 1500);
}

export async function loadMemory(): Promise<void> {
  const [stats, entities, ambiguous] = await Promise.all([
    get<MemoryStats>("/memory/stats"),
    get<{
      stats: MemoryStats;
      entities: MemoryEntity[];
      unclassified: Array<Record<string, unknown>>;
    }>("/memory/entities"),
    get<{ records: Array<Record<string, unknown>> }>("/memory/ambiguous"),
  ]);
  state.memoryStats = stats && typeof stats === "object" ? stats : {};
  state.memoryEntities = Array.isArray(entities?.entities)
    ? entities.entities
    : [];
  state.memoryUnclassified = Array.isArray(entities?.unclassified)
    ? entities.unclassified
    : [];
  state.memoryAmbiguous = Array.isArray(ambiguous?.records)
    ? ambiguous.records
    : [];
}

export async function clearMemory(): Promise<void> {
  await del("/memory/all");
  await loadMemory();
  notify("语音记忆已清空", "success");
}

export async function loadSearchProviders(): Promise<void> {
  const result = await get<SearchProvider[] | { providers?: SearchProvider[] }>(
    "/search-providers",
  ).catch(() => []);
  state.searchProviders = Array.isArray(result)
    ? result
    : result.providers || [];
}

/** 从 AI provider 拉取模型列表（同时预检 API 连通性） */
export async function loadAiModels(): Promise<void> {
  state.aiModelLoading = true;
  state.aiModelError = "";
  try {
    const resp = await get<{
      models: Array<{ id: string; ownedBy?: string }>;
      modelCount: number;
    }>("/voice-commands/models");
    state.aiModels = resp?.models || [];
  } catch (error) {
    state.aiModels = [];
    state.aiModelError = messageOf(error);
    throw error;
  } finally {
    state.aiModelLoading = false;
  }
}

export async function refreshAll(): Promise<void> {
  if (state.refreshing) return;
  state.refreshing = true;
  try {
    const [, targetChanged] = await Promise.all([
      loadConfig(),
      loadAccountsAndDevices(),
      loadPlaylists(),
      loadGroups(),
      loadProgressGroups(),
    ]);
    markConfigSaved();
    if (!targetChanged) connectStatusStream();
    await refreshPlayerStatus();
    notify("内容已刷新", "success");
  } catch (error) {
    notify(messageOf(error), "error");
  } finally {
    state.refreshing = false;
  }
}

function sharePending(operation: () => Promise<void>) {
  let pending: Promise<void> | undefined;
  return () =>
    (pending ??= operation().finally(() => {
      pending = undefined;
    }));
}

export const retryInitialConfig = sharePending(async () => {
  try {
    await loadConfig();
    markConfigSaved();
  } catch (error) {
    notify(messageOf(error), "error");
  }
});

const loadInitialDevices = sharePending(async () => {
  try {
    if (!(await loadAccountsAndDevices())) {
      connectStatusStream();
      void refreshPlayerStatus();
    }
  } catch (error) {
    notify(messageOf(error), "error");
  }
});

export async function initialize(): Promise<void> {
  await Promise.all([
    loadInitialDevices(),
    retryInitialConfig(),
    loadPlaylists().catch((error) => notify(messageOf(error), "error")),
    loadGroups().catch((error) => notify(messageOf(error), "error")),
    loadProgressGroups().catch((error) => notify(messageOf(error), "error")),
  ]);
}

export function disposeStore(): void {
  resetPlayerTarget();
  disconnectStatusStream();
  disposeCore();
}

export { messageOf };
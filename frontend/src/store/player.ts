import { onPush } from "@songloft/lynx-plugin-sdk";
import { PluginSocket as WebSocket } from "../socket";
import { del, get, post, query, pluginWebSocketUrl, messageOf } from "../api";
import type { Account, AccountDevices, Device, DeviceGroup, PlayerStatus, PlayMode, Playlist, Song } from "../types";
import { state, playerProgress, notify, addOperation, deviceId, managedAccounts, managedDevices, currentDevice } from "./core";

let managedRevision = 0;

/** 从当前音箱歌单移除一首歌（Player 更多菜单使用）；歌曲文件/曲库记录不动。 */
export async function removeSongFromPlaylist(
  song: Song,
  opts: { fromLibrary?: boolean; playlistId?: string | number } = {},
): Promise<void> {
  const playlistId = String(opts.playlistId ?? state.player.playlist_id ?? "");
  if (!playlistId) throw new Error("请先选择歌单");
  try {
    await post("/player/song/remove", {
      playlist_id: Number(playlistId),
      song_id: song.id,
      from_library: !!opts.fromLibrary,
      account_id: state.currentAccountId,
      device_id: state.currentDeviceId,
    });
    notify(opts.fromLibrary ? "已从歌单和曲库删除" : "已从歌单删除", "success");
    void refreshPlayerStatus();
  } catch (error) {
    notify(messageOf(error), "error");
    throw error;
  }
}



export async function loadAccountsAndDevices(): Promise<boolean> {
  const revision = managedRevision;
  const [accounts, devices] = await Promise.all([
    get<Account[]>("/auth/status"),
    get<AccountDevices[]>("/mina/devices"),
  ]);
  // 设置页刷新可能先于一次勾选保存发出，保存后只应用重新读取的设备状态。
  if (revision !== managedRevision) return loadAccountsAndDevices();
  state.accounts = accounts || [];
  state.devices = devices || [];
  return ensureCurrentDevice();
}

function ensureCurrentDevice(): boolean {
  if (currentDevice.value) return false;
  const account = managedAccounts.value[0];
  const selected =
    account?.devices.find(
      (device) => deviceId(device) === account.last_selected_device_id,
    ) ?? account?.devices[0];
  if (!selected && !state.currentAccountId && !state.currentDeviceId)
    return false;
  setPlayerTarget(account?.account_id ?? "", selected ? deviceId(selected) : "");
  void refreshPlayerStatus();
  return true;
}

let selectionRevision = 0;
function setPlayerTarget(accountId: string, selectedDeviceId: string): void {
  selectionRevision += 1;
  state.currentAccountId = accountId;
  state.currentDeviceId = selectedDeviceId;
  resetPlayerTarget();
  connectStatusStream();
}

export async function selectDevice(
  accountId: string,
  selectedDeviceId: string,
): Promise<void> {
  const account = managedAccounts.value.find(
    (item) => item.account_id === accountId,
  );
  if (!account?.devices.some((device) => deviceId(device) === selectedDeviceId))
    return;
  setPlayerTarget(accountId, selectedDeviceId);
  const revision = selectionRevision;
  try {
    await post("/mina/last_selection", {
      account_id: accountId,
      device_id: selectedDeviceId,
    });
    if (revision === selectionRevision) await refreshPlayerStatus();
  } catch (error) {
    if (revision === selectionRevision) notify(messageOf(error), "error");
  }
}

export async function toggleManaged(
  accountId: string,
  selectedDeviceId: string,
  managed: boolean,
) {
  await post("/mina/device/managed", {
    account_id: accountId,
    device_id: selectedDeviceId,
    managed,
  });
  managedRevision++;
  const account = state.devices.find((item) => item.account_id === accountId);
  const device = account?.devices.find(
    (item) => deviceId(item) === selectedDeviceId,
  );
  if (device) device.managed = managed;
  ensureCurrentDevice();
  notify(managed ? "已启用设备管理" : "已停用设备管理", "success");
}

function targetBody() {
  if (!state.currentAccountId || !state.currentDeviceId) {
    throw new Error("请先选择播放设备");
  }
  return {
    account_id: state.currentAccountId,
    device_id: state.currentDeviceId,
  };
}

/**
 * 播放指令去重窗口（songloft-org/songloft#449）。
 * playerCommand 的 playerBusy 只覆盖控制请求在途期间，
 * 紧随其后的同一个播放意图（一次点击触发两个事件，或用户手抖点了两下）照样发得出去，
 * 结果是同一首歌在一两秒内向音箱连推两次 play-music。这种重复下发没有意义，丢掉后一次。
 */
const PLAY_DEDUP_WINDOW_MS = 1500;
let lastPlayIntentKey = "";
let lastPlayIntentAt = 0;

let commandRevision = 0;
let confirmedPosition: number | undefined;
let commandRefreshTimer: ReturnType<typeof setTimeout> | undefined;

function finishCommandRefresh() {
  clearTimeout(commandRefreshTimer);
  commandRefreshTimer = undefined;
  state.playerSyncing = false;
}

export function resetPlayerTarget() {
  commandRevision++;
  state.playerBusy = false;
  finishCommandRefresh();
  lastPlayIntentKey = "";
  volumeSetAt = 0;
  confirmedPosition = undefined;
  state.player = {};
  playerProgress.position = undefined;
}

export async function playerCommand(
  path: string,
  body: Record<string, unknown> = {},
): Promise<boolean> {
  if (state.playerBusy) return false;
  const ttsText =
    path === "/mina/tts" && typeof body.text === "string"
      ? body.text.trim()
      : undefined;
  const target = targetBody();
  const revision = ++commandRevision;
  state.playerBusy = true;
  try {
    await post(path, { ...target, ...body });
    if (revision !== commandRevision) return false;
    if (ttsText) addOperation("文字播报已发送", true, ttsText);
    refreshAfterCommand();
    return true;
  } catch (error) {
    if (revision !== commandRevision) return false;
    if (path === "/player/seek") playerProgress.position = confirmedPosition;
    const message = messageOf(error);
    addOperation(message, false, ttsText);
    notify(message, "error");
    throw error;
  } finally {
    if (revision === commandRevision) state.playerBusy = false;
  }
}

export async function setPlayMode(mode: PlayMode): Promise<void> {
  await playerCommand("/player/mode", { play_mode: mode });
}

export async function setPlaybackSpeed(speed: number): Promise<void> {
  await playerCommand("/player/speed", { speed });
}

export async function seekPlayer(position: number): Promise<void> {
  const duration = Number(state.player.duration || 0);
  if (duration <= 0 || state.playerBusy || !currentDevice.value) return;
  const normalized = Math.max(
    0,
    Math.min(Math.max(0, duration - 3), Math.round(position)),
  );
  playerProgress.position = normalized;
  await playerCommand("/player/seek", { position: normalized });
}

export async function setVolume(volume: number): Promise<void> {
  const normalized = Math.max(0, Math.min(100, Math.round(volume)));
  state.player.volume = normalized;
  volumeSetAt = Date.now();
  try {
    await post("/mina/volume", { ...targetBody(), volume: normalized });
    requestStatusRefresh();
  } catch (error) {
    notify(messageOf(error), "error");
  }
}

export async function refreshPlayerStatus(): Promise<void> {
  if (!state.currentAccountId || !state.currentDeviceId) return;
  if (statusRequestBusy) return;
  statusRequestBusy = true;
  const generation = statusRequestGeneration;
  const socketFrame = statusFrameRevision;
  if (state.playerStatusState !== "ready") state.playerStatusState = "loading";
  try {
    const status = await get<PlayerStatus>(
      `/player/status${query({
        account_id: state.currentAccountId,
        device_id: state.currentDeviceId,
      })}`,
    );
    if (
      generation === statusRequestGeneration &&
      socketFrame === statusFrameRevision
    )
      applyPlayerStatus(status);
  } catch (error) {
    if (generation === statusRequestGeneration && !state.statusConnected) {
      state.playerStatusState = "error";
      console.warn("[miot] status refresh failed", messageOf(error));
    }
  } finally {
    if (generation === statusRequestGeneration) {
      statusRequestBusy = false;
      finishCommandRefresh();
    }
  }
}

let volumeSetAt = 0;
const VOLUME_GRACE_MS = 3000;

function applyPlayerStatus(incoming: PlayerStatus): void {
  state.playerStatusState = "ready";
  if (volumeSetAt && Date.now() - volumeSetAt < VOLUME_GRACE_MS) {
    incoming = { ...incoming, volume: state.player.volume };
  }
  const { position, ...status } = incoming;
  const previous = state.player;
  if (
    status.current_song &&
    JSON.stringify(status.current_song) ===
      JSON.stringify(previous.current_song)
  )
    status.current_song = previous.current_song;
  if (
    Object.keys(previous).some((key) => !(key in status)) ||
    Object.entries(status).some(
      ([key, value]) => previous[key as keyof typeof previous] !== value,
    )
  )
    state.player = status;
  confirmedPosition = position;
  playerProgress.position = position;
}

let statusLifecycle: (() => void) | undefined;
let statusSocket: WebSocket | null = null;
let statusReconnect: ReturnType<typeof setTimeout> | null = null;
let statusPoll: ReturnType<typeof setInterval> | null = null;
let statusOpenTimer: ReturnType<typeof setTimeout> | null = null;
let statusAttempts = 0;
let statusManualClose = false;
let appVisible = true;
export function setAppVisible(visible: boolean) {
  appVisible = visible;
}
let statusRequestBusy = false;
// 恢复、切设备或卸载后，旧 HTTP 请求的结果和 finally 都不能影响新一轮请求。
let statusRequestGeneration = 0;
let statusFrameRevision = 0;
// 每次开连自增。一次断线可能同时打到 onerror 和 onclose，用它保证回收只做一遍，
// 免得重连退避的 statusAttempts 被多加一次。
let statusSocketGen = 0;

// close 必须带关闭码：本地 close 不带码时，部分实现会把 closeCode 留成 null 并在
// 派发 close 事件时抛空指针，导致 onclose 永不触发、状态流静默停更
// （songloft-org/songloft-plugin-miot#96）。带上码之后各条赋值路径都非空了。
const STATUS_CLOSE_CODE = 1000;
const STATUS_CLOSE_REASON = "client";
// 开连后这么久还没 onopen 就先把轮询顶上，别让「连不上」等于「没状态」。
// 真连上时 onopen 会把轮询清掉。
const STATUS_OPEN_TIMEOUT_MS = 8000;

function resetStatusRequests(): void {
  statusRequestGeneration += 1;
  statusRequestBusy = false;
}

function refreshAfterCommand() {
  finishCommandRefresh();
  resetStatusRequests();
  if (!appVisible) return;
  state.playerSyncing = true;
  try {
    if (requestStatusRefresh()) {
      commandRefreshTimer = setTimeout(() => void refreshPlayerStatus(), 1500);
      return;
    }
  } catch (error) {
    console.warn("[miot] status refresh request failed", messageOf(error));
  }
  void refreshPlayerStatus();
}

function resumeStatusStream(): void {
  if (statusManualClose || !state.currentAccountId || !state.currentDeviceId)
    return;
  // 后台断网可能留下 readyState=OPEN 的旧连接，且不触发 error/close。
  // 恢复可见或网络恢复时主动换连接，HTTP 快照不必等待握手完成（songloft-org/songloft#493）。
  if (statusReconnect) clearTimeout(statusReconnect);
  statusReconnect = null;
  statusAttempts = 0;
  resetStatusRequests();
  abandonStatusSocket(statusSocketGen, false);
  openStatusSocket();
  void refreshPlayerStatus();
}

function startStatusPolling() {
  if (statusPoll) return;
  void refreshPlayerStatus();
  statusPoll = setInterval(() => void refreshPlayerStatus(), 5000);
}

function scheduleStatusReconnect() {
  if (statusManualClose || statusReconnect) return;
  const delay = Math.min(1000 * 2 ** statusAttempts, 15000);
  statusAttempts += 1;
  statusReconnect = setTimeout(() => {
    statusReconnect = null;
    openStatusSocket();
  }, delay);
}

function clearStatusOpenTimer() {
  if (statusOpenTimer) clearTimeout(statusOpenTimer);
  statusOpenTimer = null;
}

/** 回收当前 socket。`recover` 为真时按退避重连，并先让轮询顶上。 */
function abandonStatusSocket(gen: number, recover: boolean) {
  if (gen !== statusSocketGen) return;
  statusSocketGen += 1;
  clearStatusOpenTimer();
  const socket = statusSocket;
  statusSocket = null;
  state.statusConnected = false;
  // 读实例上的常量，不读 `WebSocket.CLOSED`：部分宿主环境的 WebSocket 实现只在
  // 构造函数里把 readyState 常量挂到实例上、类上没有静态同名成员。
  if (socket && socket.readyState !== socket.CLOSED) {
    try {
      socket.close(STATUS_CLOSE_CODE, STATUS_CLOSE_REASON);
    } catch {
      // 已经关掉、或根本没连上，都不影响下面的回落。
    }
  }
  if (recover && !statusManualClose) {
    startStatusPolling();
    scheduleStatusReconnect();
  }
}

function openStatusSocket() {
  if (!state.currentAccountId || !state.currentDeviceId) return;
  if (typeof WebSocket === "undefined") {
    startStatusPolling();
    return;
  }
  if (statusSocket) abandonStatusSocket(statusSocketGen, false);
  const gen = statusSocketGen;
  try {
    statusSocket = new WebSocket(
      pluginWebSocketUrl(
        `/status/ws${query({
          account_id: state.currentAccountId,
          device_id: state.currentDeviceId,
        })}`,
      ),
    );
    statusSocket.onopen = () => {
      if (gen !== statusSocketGen) return;
      clearStatusOpenTimer();
      state.statusConnected = true;
      statusAttempts = 0;
      if (statusPoll) clearInterval(statusPoll);
      statusPoll = null;
    };
    statusSocket.onmessage = (event) => {
      if (gen !== statusSocketGen) return;
      try {
        const frame = JSON.parse(String(event.data));
        if (frame?.type === "status" && frame.data) {
          statusFrameRevision++;
          finishCommandRefresh();
          applyPlayerStatus(frame.data);
        }
      } catch {
        // Ignore malformed frames; the next valid status replaces them.
      }
    };
    // 恢复动作必须在 onerror 里自己做完，不能 `close()` 一下等 onclose 收尾：
    // 部分实现的连接失败只发 error、不发 close，close() 也可能落在「未连接」分支
    // 不产生任何事件 —— 于是 onclose 永不触发，既不重连也不回落轮询。
    statusSocket.onerror = () => abandonStatusSocket(gen, true);
    statusSocket.onclose = () => abandonStatusSocket(gen, true);
    clearStatusOpenTimer();
    statusOpenTimer = setTimeout(() => {
      statusOpenTimer = null;
      if (gen !== statusSocketGen || state.statusConnected) return;
      startStatusPolling();
    }, STATUS_OPEN_TIMEOUT_MS);
  } catch {
    abandonStatusSocket(gen, true);
  }
}

export function connectStatusStream(): void {
  disconnectStatusStream();
  state.playerStatusState = "unknown";
  statusManualClose = !appVisible;
  statusAttempts = 0;
  statusLifecycle = onPush((event, data) => {
    if (event !== "lifecycle") return;
    const lifecycle = JSON.parse(String(data)).state;
    if (lifecycle === "resumed") {
      appVisible = true;
      statusManualClose = false;
      resumeStatusStream();
    } else if (lifecycle === "paused") {
      appVisible = false;
      statusManualClose = true;
      resetStatusRequests();
      finishCommandRefresh();
      if (statusReconnect) clearTimeout(statusReconnect);
      if (statusPoll) clearInterval(statusPoll);
      statusReconnect = null;
      statusPoll = null;
      abandonStatusSocket(statusSocketGen, false);
    }
  });
  if (appVisible) openStatusSocket();
}

export function requestStatusRefresh(): boolean {
  // 同上：读实例上的常量比对 readyState，类上的静态成员在部分宿主环境是 undefined。
  if (statusSocket && statusSocket.readyState === statusSocket.OPEN) {
    statusSocket.send(JSON.stringify({ type: "refresh" }));
    return true;
  }
  return false;
}

export function disconnectStatusStream(): void {
  finishCommandRefresh();
  statusManualClose = true;
  statusLifecycle?.();
  statusLifecycle = undefined;
  resetStatusRequests();
  if (statusReconnect) clearTimeout(statusReconnect);
  if (statusPoll) clearInterval(statusPoll);
  statusReconnect = null;
  statusPoll = null;
  abandonStatusSocket(statusSocketGen, false);
}


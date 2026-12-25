import { reactive } from "@vue/reactivity";
import { get, messageOf, post, query } from "./api";
import { notify, state } from "./store";
import { navigation } from "./runtime";

/**
 * 「播放」页发现 feed + 在线投送（lxmusic cast，经 miot 后端 /discover/* 代理）。
 * 数据与主程序首页同源：平台 tab（QQ/网易/酷狗/酷我/咪咕）、热门歌单、
 * 排行榜、新歌速递、聚合搜索；播放走 /discover/cast/*，由音箱播放。
 */
export const PLATFORMS = [
  { id: "tx", label: "QQ" },
  { id: "wy", label: "网易" },
  { id: "kg", label: "酷狗" },
  { id: "kw", label: "酷我" },
  { id: "mg", label: "咪咕" },
] as const;

export type DiscoverSong = {
  key: string;
  title: string;
  artist: string;
  album: string;
  durationSec: number;
  cover: string;
  source: string;
  sourceData: Record<string, any>;
};

export type DiscoverPlaylist = {
  id: string;
  name: string;
  cover: string;
  author: string;
  playCount: number;
  total: number;
  source: string;
};

export type DiscoverBoard = { id: string; name: string; cover: string; source: string };

export type DiscoverDetail = {
  kind: "playlist" | "chart";
  source: string;
  id: string;
  title: string;
  cover: string;
  subtitle: string;
  songs: DiscoverSong[];
  total: number;
  loading: boolean;
  error: string;
};

function str(v: any): string {
  return typeof v === "string" ? v : typeof v === "number" ? String(v) : "";
}
function num(v: any): number {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}
export const discover = reactive({
  source: "tx",
  view: "home" as "home" | "search" | "playlist" | "chart",
  loading: false,
  error: "",
  playlists: [] as DiscoverPlaylist[],
  boards: [] as DiscoverBoard[],
  boardPreviews: {} as Record<string, DiscoverSong[]>,
  newSongs: [] as DiscoverSong[],
  newLoading: false,

  searchTab: "songs" as "songs" | "playlists",
  searchKeyword: "",
  searchLoading: false,
  searchError: "",
  searchSongs: [] as DiscoverSong[],
  searchPlaylists: [] as DiscoverPlaylist[],
  searchTotal: 0,

  hotTerms: [] as string[],
  hotLoading: false,

  detail: {
    kind: "playlist",
    source: "tx",
    id: "",
    title: "",
    cover: "",
    subtitle: "",
    songs: [],
    total: 0,
    loading: false,
    error: "",
  } as DiscoverDetail,

  cast: {
    active: false,
    deviceName: "",
    hardwareState: "",
    position: 0,
    duration: 0,
    currentIndex: 0,
    title: "",
    artist: "",
    cover: "",
    busy: false,
  },
});

let homeSeq = 0;
let searchSeq = 0;
let detailSeq = 0;
let lastCastMode = "sequence";

function syncDiscoverSubview(): void {
  const open = discover.view !== "home";
  navigation.subviewOpen = open;
  navigation.subviewBack = open ? closeDiscoverView : null;
}

export function resetDiscoverView(): boolean {
  if (discover.view === "home") return false;
  discover.view = "home";
  syncDiscoverSubview();
  return true;
}

export async function loadDiscoverHome(force = false): Promise<void> {
  if (discover.loading && !force) return;
  const seq = ++homeSeq;
  const source = discover.source;
  discover.loading = true;
  discover.error = "";
  try {
    const [listData, boardsData] = await Promise.all([
      get<any>(`/discover/songlists${query({ source_id: source, page: 1 })}`),
      get<any>(`/discover/leaderboards${query({ source_id: source })}`),
    ]);
    if (seq !== homeSeq) return;
    const lists = Array.isArray(listData?.items) ? listData.items : [];
    discover.playlists = (lists as DiscoverPlaylist[]).slice(0, 12);
    const boards = Array.isArray(boardsData) ? boardsData : [];
    discover.boards = (boards as DiscoverBoard[]).slice(0, 6);
    discover.loading = false;
    const newBoard = discover.boards.find((b) => b.name.includes("新歌"));
    const previewBoards = discover.boards.slice(0, 6);
    if (newBoard) discover.newLoading = true;
    const previewPromise = Promise.all(
      previewBoards.map((b) =>
        get<any>(`/discover/chart${query({ source_id: source, board_id: b.id, page: 1 })}`)
          .then((chart) => (Array.isArray(chart?.items) ? (chart.items as DiscoverSong[]) : []))
          .catch(() => [] as DiscoverSong[]),
      ),
    );
    try {
      const previews = await previewPromise;
      if (seq !== homeSeq) return;
      const map: Record<string, DiscoverSong[]> = {};
      previewBoards.forEach((b, i) => {
        map[b.id] = (previews[i] ?? []).slice(0, 3);
      });
      discover.boardPreviews = map;
      discover.newSongs = newBoard ? (previews[previewBoards.indexOf(newBoard)] ?? []).slice(0, 8) : [];
    } finally {
      if (seq === homeSeq) discover.newLoading = false;
    }
  } catch (e) {
    if (seq !== homeSeq) return;
    discover.loading = false;
    discover.error = messageOf(e);
  }
}

export function setDiscoverSource(id: string): void {
  if (discover.source === id) return;
  discover.source = id;
  discover.playlists = [];
  discover.boards = [];
  discover.boardPreviews = {};
  discover.newSongs = [];
  discover.view = "home";
  void loadDiscoverHome(true);
}

export async function loadHotTerms(): Promise<void> {
  discover.hotLoading = true;
  try {
    const data = await get<any>(`/discover/hotsearch${query({ source: discover.source })}`);
    const rawList = Array.isArray(data) ? data : [];
    discover.hotTerms = rawList
      .map((item: any) => str(item?.keyword))
      .filter((v: string) => v.length > 0)
      .slice(0, 10);
  } catch {
    discover.hotTerms = [];
  } finally {
    discover.hotLoading = false;
  }
}

export function openDiscoverSearch(): void {
  discover.view = "search";
  syncDiscoverSubview();
  discover.searchKeyword = "";
  discover.searchSongs = [];
  discover.searchPlaylists = [];
  discover.searchError = "";
  discover.searchTab = "songs";
  void loadHotTerms();
}

export function closeDiscoverView(): void {
  discover.view = "home";
  discover.detail.error = "";
  syncDiscoverSubview();
}

export async function runDiscoverSearch(keyword: string, tab = discover.searchTab): Promise<void> {
  const trimmed = keyword.trim();
  discover.searchKeyword = trimmed;
  discover.searchTab = tab;
  if (!trimmed) {
    discover.searchSongs = [];
    discover.searchPlaylists = [];
    discover.searchTotal = 0;
    discover.searchError = "";
    return;
  }
  const seq = ++searchSeq;
  discover.searchLoading = true;
  discover.searchError = "";
  try {
    if (tab === "playlists") {
      const data = await get<any>(
        `/discover/songlist/search${query({ source_id: discover.source, keyword: trimmed, page: 1 })}`,
      );
      if (seq !== searchSeq) return;
      const items = Array.isArray(data?.items) ? data.items : [];
      discover.searchPlaylists = items as DiscoverPlaylist[];
      discover.searchTotal = num(data?.total) || discover.searchPlaylists.length;
    } else {
      const data = await post<any>("/discover/search", {
        keyword: trimmed,
        source_id: discover.source,
        type: "song",
        page: 1,
      });
      if (seq !== searchSeq) return;
      const items = Array.isArray(data?.items) ? data.items : [];
      discover.searchSongs = items as DiscoverSong[];
      discover.searchTotal = num(data?.total) || discover.searchSongs.length;
    }
  } catch (e) {
    if (seq !== searchSeq) return;
    discover.searchError = messageOf(e);
    discover.searchSongs = [];
    discover.searchPlaylists = [];
  } finally {
    if (seq === searchSeq) discover.searchLoading = false;
  }
}

export async function openDiscoverPlaylist(p: DiscoverPlaylist): Promise<void> {
  const seq = ++detailSeq;
  discover.view = "playlist";
  syncDiscoverSubview();
  discover.detail = {
    kind: "playlist",
    source: discover.source,
    id: p.id,
    title: p.name,
    cover: p.cover,
    subtitle: p.author,
    songs: [],
    total: 0,
    loading: true,
    error: "",
  };
  try {
    const data = await get<any>(
      `/discover/songlist/detail${query({ source_id: discover.source, id: p.id, page: 1 })}`,
    );
    if (seq !== detailSeq) return;
    const songs = Array.isArray(data?.songs) ? data.songs : [];
    discover.detail.songs = songs as DiscoverSong[];
    discover.detail.total = num(data?.total) || discover.detail.songs.length;
    discover.detail.cover = str(data?.info?.cover) || discover.detail.cover;
    discover.detail.title = str(data?.info?.name) || discover.detail.title;
    discover.detail.subtitle = str(data?.info?.author) || discover.detail.subtitle;
    discover.detail.loading = false;
  } catch (e) {
    if (seq !== detailSeq) return;
    discover.detail.loading = false;
    discover.detail.error = messageOf(e);
  }
}

export async function openDiscoverChart(b: DiscoverBoard): Promise<void> {
  const seq = ++detailSeq;
  discover.view = "chart";
  syncDiscoverSubview();
  discover.detail = {
    kind: "chart",
    source: discover.source,
    id: b.id,
    title: b.name,
    cover: b.cover,
    subtitle: "",
    songs: [],
    total: 0,
    loading: true,
    error: "",
  };
  try {
    const data = await get<any>(
      `/discover/chart${query({ source_id: discover.source, board_id: b.id, page: 1 })}`,
    );
    if (seq !== detailSeq) return;
    const songs = Array.isArray(data?.items) ? data.items : [];
    discover.detail.songs = songs as DiscoverSong[];
    discover.detail.total = num(data?.total) || discover.detail.songs.length;
    discover.detail.loading = false;
  } catch (e) {
    if (seq !== detailSeq) return;
    discover.detail.loading = false;
    discover.detail.error = messageOf(e);
  }
}

// ── 投送（统一走 miot PlaylistManager：临时队列 label='投送'，控制复用 /player/*）──

export async function refreshCastStatus(): Promise<void> {
  if (!state.currentAccountId || !state.currentDeviceId) return;
  try {
    const data = await get<any>(
      `/player/status${query({
        account_id: state.currentAccountId,
        device_id: state.currentDeviceId,
      })}`,
    );
    const song = data?.current_song;
    const stateName = str(data?.state);
    const isCasting =
      !!song &&
      str(data?.playlist_name) === "投送" &&
      (stateName === "playing" || stateName === "paused" || stateName === "buffering");
    if (isCasting) {
      discover.cast.active = true;
      discover.cast.hardwareState = stateName;
      discover.cast.position = num(data.position);
      discover.cast.duration = num(data.duration);
      discover.cast.currentIndex = Math.max(0, num(data.current_index));
      discover.cast.title = str(song.title);
      discover.cast.artist = str(song.artist);
      discover.cast.cover = str(song.cover_url) || str(song.source_cover_url);
      if (!discover.cast.deviceName) {
        const device = storeName();
        if (device) discover.cast.deviceName = device;
      }
    } else if (discover.cast.active) {
      discover.cast.active = false;
      discover.cast.hardwareState = "";
      discover.cast.title = "";
      discover.cast.artist = "";
      discover.cast.cover = "";
    }
  } catch {
    // 轮询失败保持现状，下一个周期重试
  }
}

function storeName(): string {
  // 延迟读取当前设备名，避免 discover.ts 与 runtime 互相依赖
  try {
    const managed = (state as any).devices as any[];
    if (Array.isArray(managed)) {
      for (const account of managed) {
        for (const device of account?.devices || []) {
          const id = String(device?.device_id || device?.deviceID || device?.id || "");
          if (account?.account_id === state.currentAccountId && id === state.currentDeviceId) {
            return String(device?.alias || device?.name || "小爱音箱");
          }
        }
      }
    }
  } catch {}
  return "";
}

async function castControl(action: "toggle" | "stop"): Promise<boolean> {
  if (!state.currentAccountId || !state.currentDeviceId) {
    notify("请先选择播放设备", "error");
    return false;
  }
  discover.cast.busy = true;
  try {
    await post(`/player/${action}`, {
      account_id: state.currentAccountId,
      device_id: state.currentDeviceId,
    });
    return true;
  } catch (e) {
    notify(messageOf(e), "error");
    return false;
  } finally {
    discover.cast.busy = false;
  }
}

export async function castStart(songs: DiscoverSong[], index = 0): Promise<void> {
  if (songs.length === 0) return;
  if (!state.currentAccountId || !state.currentDeviceId) {
    notify("请先选择播放设备", "error");
    return;
  }
  discover.cast.busy = true;
  try {
    const payload = songs.map((s) => ({ ...s }));
    await post("/discover/cast/start", {
      songs: payload,
      index: Math.max(0, Math.min(index, songs.length - 1)),
      playMode: lastCastMode,
      account_id: state.currentAccountId,
      device_id: state.currentDeviceId,
    });
    discover.cast.active = true;
    discover.cast.deviceName = storeName() || "小爱音箱";
    const s = songs[Math.max(0, Math.min(index, songs.length - 1))];
    if (s) {
      discover.cast.title = s.title;
      discover.cast.artist = s.artist;
      discover.cast.cover = s.cover;
      discover.cast.currentIndex = index;
    }
    discover.cast.hardwareState = "playing";
    discover.cast.position = 0;
    discover.cast.duration = s?.durationSec || 0;
    void refreshCastStatus();
  } catch (e) {
    notify(messageOf(e), "error");
  } finally {
    discover.cast.busy = false;
  }
}

export async function castToggle(): Promise<void> {
  if (!discover.cast.active || discover.cast.busy) return;
  const playing = discover.cast.hardwareState === "playing";
  if (await castControl("toggle")) {
    discover.cast.hardwareState = playing ? "paused" : "playing";
  }
  void refreshCastStatus();
}

export async function castStop(): Promise<void> {
  if (!discover.cast.active) return;
  await castControl("stop");
  discover.cast.active = false;
  discover.cast.hardwareState = "";
  discover.cast.title = "";
  discover.cast.artist = "";
  discover.cast.cover = "";
}

export function formatPlayCount(count: number): string {
  if (!count || count <= 0) return "";
  if (count >= 10000) {
    const v = count / 10000;
    return `${v >= 100 ? Math.round(v) : v.toFixed(1).replace(/\.0$/, "")}万`;
  }
  return String(Math.round(count));
}

export function formatClock(seconds: number): string {
  const s = Math.max(0, Math.round(seconds || 0));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

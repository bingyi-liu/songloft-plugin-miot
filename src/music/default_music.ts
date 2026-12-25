// 语音默认音乐：不指定歌名时直接播放热歌榜或每日推荐（每日推荐映射到新歌/推荐类榜单）。
// 数据统一取宿主发现聚合接口 /api/v1/discover/*，再按 lxmusic remote 歌曲去重入库播放。
import { callHostAPI } from '../utils/http';

export type DefaultMusicKind = 'hot' | 'daily';

interface Board {
  id?: string;
  name?: string;
}

interface DiscoverSong {
  key?: string;
  title?: string;
  artist?: string;
  album?: string;
  durationSec?: number;
  cover?: string;
  source?: string;
  sourceData?: Record<string, unknown>;
}

interface DiscoverSongPage {
  items?: DiscoverSong[];
}

const DEFAULT_MUSIC_LIMIT = 20;

function normalizeQuery(query: string): string {
  return query.trim().replace(/[。！？.!?，,\s]+$/g, '').trim();
}

/** 识别“播放音乐/来点歌/随机听点”等泛音乐口令；明确歌名/歌单/歌手不在此处理。 */
export function defaultMusicKind(query: string): DefaultMusicKind | null {
  const text = normalizeQuery(query);
  if (!text) return null;
  const trimmed = text
    .replace(/^(?:小爱同学|小爱)[，,\s]*/, '')
    .replace(/^(?:请|帮我|给我)\s*/, '');
  // 每日推荐/新歌类
  if (/^(?:播放|放|来点|听听|听)?\s*(?:每日推荐(?:歌单|歌曲|音乐)?|每日歌曲|每日音乐|每日歌单|今天推荐(?:的)?(?:歌|音乐)?|今天听什么|新歌速递|新歌榜)$/.test(trimmed)) {
    return 'daily';
  }
  // 热歌/热门类
  if (/^(?:播放|放|来点|听听|听)?\s*(?:热歌榜|热歌|热门歌曲|热门歌|热门音乐|排行榜)$/.test(trimmed)) {
    return 'hot';
  }
  // 泛音乐口令：不含具体歌名/歌手/歌单
  if (/^(?:播放|放|来|听)\s*(?:一?点|一?些|一?首|几首)?\s*(?:音乐|歌曲|歌|好听的歌)$/.test(trimmed)
    || /^(?:随机|随便)\s*(?:播放|放|来|听)?\s*(?:听听|听|放|播)?\s*(?:一?点|一?些|一?首|几首)?\s*(?:音乐|歌曲|歌)?$/.test(trimmed)) {
    return 'hot';
  }
  return null;
}

function pickBoard(boards: Board[], kind: DefaultMusicKind): Board | null {
  const valid = boards.filter((b) => b && b.id && b.name);
  if (valid.length === 0) return null;
  const patterns = kind === 'daily'
    ? [/每日/, /推荐/, /新歌/, /飙升/]
    : [/热歌/, /榜单/, /飙升/, /新歌/];
  for (const pattern of patterns) {
    const found = valid.find((b) => pattern.test(String(b.name)));
    if (found) return found;
  }
  return valid[0];
}

function toRemoteSong(song: DiscoverSong): Record<string, unknown> | null {
  const title = String(song?.title || '').trim();
  if (!title) return null;
  const source = String(song.source || song.sourceData?.platform || 'tx');
  const sourceData: Record<string, unknown> = song.sourceData && typeof song.sourceData === 'object'
    ? { ...song.sourceData } : {};
  if (!sourceData.platform) sourceData.platform = source;
  if (!sourceData.quality) sourceData.quality = '320k';
  if (!sourceData.songInfo || typeof sourceData.songInfo !== 'object') {
    sourceData.songInfo = {
      name: title,
      singer: String(song.artist || ''),
      album: String(song.album || ''),
      source,
    };
  }
  const key = String(song.key || `${source}:${title}:${String(song.artist || '')}`);
  return {
    title,
    artist: String(song.artist || ''),
    album: String(song.album || ''),
    cover_url: String(song.cover || ''),
    duration: Number(song.durationSec) || 0,
    plugin_entry_path: 'lxmusic',
    source_data: JSON.stringify(sourceData),
    dedup_key: `lxmusic:${key}`,
  };
}

/** 拉取并入库默认音乐队列。失败返回空数组，由调用方决定兜底。 */
export async function fetchDefaultMusicSongs(kind: DefaultMusicKind): Promise<any[]> {
  const boards = await callHostAPI<Board[]>('GET', '/api/v1/discover/leaderboard/boards?source_id=tx', undefined, { timeoutMs: 6000 });
  if (!Array.isArray(boards)) return [];
  const board = pickBoard(boards, kind);
  if (!board?.id) return [];
  const page = await callHostAPI<DiscoverSongPage>(
    'GET',
    `/api/v1/discover/leaderboard/list?source_id=tx&board_id=${encodeURIComponent(String(board.id))}&page=1`,
    undefined,
    { timeoutMs: 8000 },
  );
  const items = Array.isArray(page?.items) ? page.items.slice(0, DEFAULT_MUSIC_LIMIT) : [];
  const payload = items.map(toRemoteSong).filter((item): item is Record<string, unknown> => item != null);
  if (payload.length === 0) return [];
  const result = await callHostAPI<{ songs?: any[] }>('POST', '/api/v1/songs/remote', payload, { timeoutMs: 15000 });
  return Array.isArray(result?.songs) ? result.songs : [];
}

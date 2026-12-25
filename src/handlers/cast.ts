// MIoT 智能音箱插件 - 任意歌曲队列投送入口
//
// 主程序「播放到音箱」用 POST /player/cast 把任意 Songloft 歌曲队列交给音箱：
// 复用 PlaylistManager 的临时队列（label='投送'，由 URLBuilder 统一生成
// /songs/{id}/play 地址），因此本地/WebDAV/落雪在线歌曲一视同仁。
// 播放控制（toggle/stop/next/previous/seek/mode）与状态查询直接复用既有
// /player/* 接口，不在此重复实现。

import { jsonResponse } from '@songloft/plugin-sdk';
import type { HTTPRequest, HTTPResponse, Router } from '@songloft/plugin-sdk';
import type { ConfigManager } from '../config/manager';
import type { PlaylistManagerMap } from '../player/manager';
import { normalizePlayMode } from '../player/manager';

export const CAST_PLAYLIST_LABEL = '投送';

interface CastSong {
  id: number;
  type: string;
  title: string;
  artist: string;
  album: string;
  duration: number;
  file_path: string;
  url: string;
  cover_url: string;
  lyric_url?: string;
  file_size: number;
  format: string;
  bit_rate: number;
  sample_rate: number;
  is_live: boolean;
  bypass_cache?: boolean;
}

function parseBody(req: HTTPRequest): Record<string, any> {
  if (!req.body) return {};
  if (typeof req.body === 'string') {
    try {
      const parsed = JSON.parse(req.body);
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      return {};
    }
  }
  return typeof req.body === 'object' ? (req.body as Record<string, any>) : {};
}

function str(v: any): string {
  return typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '';
}

/** 接受主程序 Song 模型的 camelCase 与宿主 snake_case 两种字段名。 */
export function normalizeCastSong(raw: any): CastSong | null {
  if (!raw || typeof raw !== 'object') return null;
  const id = Number(raw.id ?? 0);
  const title = str(raw.title) || str(raw.name);
  if (!Number.isFinite(id) || id <= 0 || !title) return null;
  return {
    id,
    type: str(raw.type) || 'local',
    title,
    artist: str(raw.artist) || '',
    album: str(raw.album) || '',
    duration: Number(raw.duration ?? 0) || 0,
    file_path: str(raw.file_path) || str(raw.filePath) || '',
    url: str(raw.url) || str(raw.source_url) || str(raw.sourceUrl) || '',
    cover_url: str(raw.cover_url) || str(raw.coverUrl) || '',
    ...(str(raw.lyric_url) || str(raw.lyricUrl)
      ? { lyric_url: str(raw.lyric_url) || str(raw.lyricUrl) }
      : {}),
    file_size: Number(raw.file_size ?? raw.fileSize ?? 0) || 0,
    format: str(raw.format) || '',
    bit_rate: Number(raw.bit_rate ?? raw.bitRate ?? 0) || 0,
    sample_rate: Number(raw.sample_rate ?? raw.sampleRate ?? 0) || 0,
    is_live: raw.is_live === true || raw.isLive === true,
    ...(raw.bypass_cache === true || raw.bypassCache === true
      ? { bypass_cache: true }
      : {}),
  };
}

function isLoopback(host: string): boolean {
  const h = (host || '').trim().toLowerCase();
  return (
    h.startsWith('http://localhost') ||
    h.startsWith('http://127.') ||
    h.startsWith('http://[::1]') ||
    h.startsWith('http://0.0.0.0')
  );
}

function ok(data: unknown): HTTPResponse {
  return jsonResponse({ success: true, data });
}

function fail(error: unknown): HTTPResponse {
  const message = error instanceof Error ? error.message : String(error || '未知错误');
  return jsonResponse({ success: false, error: message });
}

export function registerCastHandlers(
  router: Router,
  playlistManagerMap: PlaylistManagerMap,
  configManager: ConfigManager,
): void {
  // POST /player/cast - 把任意队列投放到音箱（临时队列，label='投送'）
  router.post('/player/cast', async (req: HTTPRequest) => {
    try {
      const body = parseBody(req);
      const account_id = String(body.account_id || '');
      const device_id = String(body.device_id || '');
      if (!account_id || !device_id) return fail('account_id and device_id are required');
      const config = await configManager.getConfig();
      if (!config.server_host) {
        return fail('未配置服务器地址，请先在「设置」中配置服务器地址。');
      }
      if (isLoopback(config.server_host)) {
        return fail('服务器地址为本地回环地址，MIoT 智能音箱无法访问。请在「设置」中修改为局域网 IP 地址。');
      }
      const rawSongs = Array.isArray(body.songs) ? body.songs : [];
      const songs = rawSongs.map(normalizeCastSong).filter((s: CastSong | null): s is CastSong => s != null);
      if (songs.length === 0) return fail('没有可投送的歌曲');
      const index = Math.max(0, Math.min(Number(body.index ?? body.start_index ?? 0) || 0, songs.length - 1));
      const mode = normalizePlayMode(body.play_mode ?? body.playMode ?? 'order');
      const manager = await playlistManagerMap.getOrCreate(account_id, device_id);
      manager.setAnnounceOnSongChange(false);
      const autoplay = body.autoplay !== false && body.autoplay !== 'false';
      const loaded = autoplay
        ? await manager.playWithSongs(songs as any, index, mode, CAST_PLAYLIST_LABEL)
        : await manager.loadWithSongs(songs as any, index, mode, CAST_PLAYLIST_LABEL);
      if (!loaded) return fail(autoplay ? 'failed to start cast' : 'failed to load cast queue');
      const status = manager.getStatus();
      return ok({
        message: autoplay ? 'cast started' : 'cast loaded',
        current_index: status.current_index,
        current_song: manager.getCurrentSong(),
        play_mode: status.play_mode,
      });
    } catch (e) {
      return fail(e);
    }
  });
}

// MIoT 智能音箱插件 - 发现页后端代理 + 在线投送入库
//
// 发现数据统一由宿主 `/api/v1/discover/*` 聚合接口提供（lxmusic 原始字段
// 兼容与归一化只在宿主完成一次），本插件只做透明转发。
// 投送仍走插件自己的 PlaylistManager 临时队列（label='投送'）：先把在线歌曲
// 经宿主 /api/v1/songs/remote 入库成 lxmusic 来源网络歌曲拿到 song id，再与
// 主程序投送共用同一套音箱播放器。

import { jsonResponse, parseQuery } from '@songloft/plugin-sdk';
import type { HTTPRequest, HTTPResponse, Router } from '@songloft/plugin-sdk';
import { callHostAPI } from '../utils/http';
import type { ConfigManager } from '../config/manager';
import type { PlaylistManagerMap } from '../player/manager';
import { normalizePlayMode } from '../player/manager';

const DISCOVER = '/api/v1/discover';

function ok(data: unknown): HTTPResponse {
  return jsonResponse({ success: true, data });
}

function fail(error: unknown): HTTPResponse {
  const message = error instanceof Error ? error.message : String(error || '未知错误');
  return jsonResponse({ success: false, error: message });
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

function qs(params: Record<string, unknown>): string {
  const search = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && String(v) !== '') search.set(k, String(v));
  }
  const text = search.toString();
  return text ? `?${text}` : '';
}

function hostDiscover<T>(method: string, path: string, query = '', body?: unknown): Promise<T> {
  return callHostAPI<T>(method, `${DISCOVER}${path}${query}`, body, { timeoutMs: 15000 });
}

/**
 * lxmusic 投送入库前，规范歌曲对象来自宿主发现聚合接口：
 * `{ key, title, artist, album, durationSec, cover, source, sourceData }`。
 * sourceData 缺失 songInfo 时用歌曲最小字段补齐，供 lxmusic URL 解析使用。
 */
function toRemoteSong(raw: any): Record<string, any> | null {
  if (!raw || typeof raw !== 'object') return null;
  const title = String(raw.title || '').trim();
  if (!title) return null;
  const sourceData: Record<string, any> =
    raw.sourceData && typeof raw.sourceData === 'object' ? { ...raw.sourceData } : {};
  const source = String(raw.source || sourceData.platform || 'tx');
  if (!sourceData.platform) sourceData.platform = source;
  if (!sourceData.quality) sourceData.quality = '320k';
  if (!sourceData.songInfo || typeof sourceData.songInfo !== 'object') {
    sourceData.songInfo = {
      name: title,
      singer: String(raw.artist || ''),
      album: String(raw.album || ''),
      source,
    };
  }
  const key = String(raw.key || `${source}:${title}:${String(raw.artist || '')}`);
  return {
    title,
    artist: String(raw.artist || ''),
    album: String(raw.album || ''),
    cover_url: String(raw.cover || ''),
    duration: Number(raw.durationSec) || 0,
    plugin_entry_path: 'lxmusic',
    source_data: JSON.stringify(sourceData),
    dedup_key: `lxmusic:${key}`,
  };
}

export function registerDiscoverHandlers(
  router: Router,
  playlistManagerMap: PlaylistManagerMap,
  configManager: ConfigManager,
): void {
  // ── 发现数据（透明转发宿主聚合接口）──────────────────────────────────────
  router.get('/discover/hotsearch', async (req: HTTPRequest) => {
    try {
      const q = parseQuery(req.query);
      const data = await hostDiscover('GET', '/hotsearch', qs({ source: q.source }));
      return ok(data);
    } catch (e) {
      return fail(e);
    }
  });

  router.post('/discover/search', async (req: HTTPRequest) => {
    try {
      const body = parseBody(req);
      const data = await hostDiscover('POST', '/search', '', {
        keyword: String(body.keyword || '').trim(),
        source_id: String(body.source_id || 'tx'),
        type: String(body.type || 'song'),
        page: Number(body.page) || 1,
      });
      return ok(data);
    } catch (e) {
      return fail(e);
    }
  });

  router.get('/discover/songlists', async (req: HTTPRequest) => {
    try {
      const q = parseQuery(req.query);
      const data = await hostDiscover(
        'GET',
        '/songlist/list',
        qs({
          source_id: String(q.source_id || 'tx'),
          sort_id: String(q.sort_id || ''),
          tag_id: String(q.tag_id || ''),
          page: String(q.page || '1'),
        }),
      );
      return ok(data);
    } catch (e) {
      return fail(e);
    }
  });

  router.get('/discover/songlist/search', async (req: HTTPRequest) => {
    try {
      const q = parseQuery(req.query);
      const data = await hostDiscover(
        'GET',
        '/songlist/search',
        qs({
          source_id: String(q.source_id || 'tx'),
          keyword: String(q.keyword || '').trim(),
          page: String(q.page || '1'),
        }),
      );
      return ok(data);
    } catch (e) {
      return fail(e);
    }
  });

  router.get('/discover/songlist/detail', async (req: HTTPRequest) => {
    try {
      const q = parseQuery(req.query);
      const data = await hostDiscover(
        'GET',
        '/songlist/detail',
        qs({
          source_id: String(q.source_id || 'tx'),
          id: String(q.id || ''),
          page: String(q.page || '1'),
        }),
      );
      return ok(data);
    } catch (e) {
      return fail(e);
    }
  });

  router.get('/discover/leaderboards', async (req: HTTPRequest) => {
    try {
      const q = parseQuery(req.query);
      const data = await hostDiscover(
        'GET',
        '/leaderboard/boards',
        qs({ source_id: String(q.source_id || 'tx') }),
      );
      return ok(data);
    } catch (e) {
      return fail(e);
    }
  });

  router.get('/discover/chart', async (req: HTTPRequest) => {
    try {
      const q = parseQuery(req.query);
      const data = await hostDiscover(
        'GET',
        '/leaderboard/list',
        qs({
          source_id: String(q.source_id || 'tx'),
          board_id: String(q.board_id || ''),
          page: String(q.page || '1'),
        }),
      );
      return ok(data);
    } catch (e) {
      return fail(e);
    }
  });

  // ── 投送会话 ─────────────────────────────────────────────────────────────
  const CAST_LABEL = '投送';

  function castTarget(req: HTTPRequest, body: Record<string, any>) {
    const q = parseQuery(req.query);
    return {
      accountId: String(body.account_id || q.account_id || ''),
      deviceId: String(body.device_id || q.device_id || ''),
    };
  }

  async function importLxmusicSongs(rawSongs: any[]): Promise<any[]> {
    const payload = rawSongs.map(toRemoteSong).filter((item) => item != null);
    if (payload.length === 0) throw new Error('没有可投送的歌曲');
    const result = await callHostAPI<any>('POST', '/api/v1/songs/remote', payload, { timeoutMs: 20000 });
    const songs = Array.isArray(result?.songs) ? result.songs : [];
    if (songs.length === 0) throw new Error('歌曲入库失败');
    return songs;
  }

  router.post('/discover/cast/start', async (req: HTTPRequest) => {
    try {
      const body = parseBody(req);
      const { accountId, deviceId } = castTarget(req, body);
      if (!accountId || !deviceId) return fail('未选择播放设备');
      const config = await configManager.getConfig();
      if (!config.server_host) return fail('未配置服务器地址，请先在「设置」中配置服务器地址。');
      const rawSongs = Array.isArray(body.songs) ? body.songs : [];
      const songs = await importLxmusicSongs(rawSongs);
      const index = Math.max(0, Math.min(Number(body.index) || 0, songs.length - 1));
      const rawMode = String(body.playMode || body.play_mode || 'sequence');
      const mode =
        rawMode === 'sequence'
          ? 'order'
          : rawMode === 'singleLoop'
            ? 'single'
            : normalizePlayMode(rawMode, 'order');
      const manager = await playlistManagerMap.getOrCreate(accountId, deviceId);
      manager.setAnnounceOnSongChange(false);
      const started = await manager.playWithSongs(songs as any, index, mode, CAST_LABEL);
      if (!started) return fail('投送启动失败');
      return ok({
        queueVersion: 0,
        current_index: manager.getStatus().current_index,
      });
    } catch (e) {
      return fail(e);
    }
  });
}

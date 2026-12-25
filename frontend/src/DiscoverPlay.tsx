import { useEffect, useRef } from "@lynx-js/react";
import type { ReactNode } from "@lynx-js/react";
import { useObservedFields } from "./page-state";
import { Cover } from "./Cover";
import { SlIcon, SlInput } from "./ui/native";
import { navigation } from "./runtime";
import {
  currentDevice,
  deviceName,
  playerCommand,
  playerProgress,
  state,
} from "./store";
import {
  PLATFORMS,
  castStart,
  castStop,
  castToggle,
  closeDiscoverView,
  discover,
  formatClock,
  formatPlayCount,
  loadDiscoverHome,
  openDiscoverChart,
  openDiscoverPlaylist,
  openDiscoverSearch,
  refreshCastStatus,
  runDiscoverSearch,
  setDiscoverSource,
  type DiscoverSong,
} from "./discover";

const TABS = [
  { id: "play", label: "播放", icon: "play_arrow" },
  { id: "voice", label: "语音", icon: "mic" },
  { id: "schedule", label: "定时", icon: "schedule" },
  { id: "settings", label: "设置", icon: "settings" },
] as const;

/** 插件顶层分段：播放 / 语音 / 定时 / 设置（对齐主程序壳层的分段样式）。 */
export function PluginTabBar() {
  useObservedFields(() => [navigation.tab, navigation.settingsCategory]);
  return (
    <view className="plugin-tabs">
      {TABS.map((tab) => (
        <view
          key={tab.id}
          className={
            "plugin-tab" + (navigation.tab === tab.id ? " selected" : "")
          }
          bindtap={() => {
            if (navigation.tab === tab.id) return;
            navigation.tab = tab.id;
            navigation.playerPopup = "";
            navigation.selectOpen = false;
            if (tab.id === "play") closeDiscoverView();
            if (
              tab.id === "settings" &&
              navigation.wideLayout &&
              !navigation.settingsCategory
            ) {
              navigation.settingsCategory = "device";
            }
          }}
          accessibility-element={true}
          accessibility-label={tab.label}
          data-testid={`plugin-tab-${tab.id}`}
        >
          <SlIcon
            name={tab.icon}
            size={17}
            color={navigation.tab === tab.id ? "primary" : "muted"}
          />
          <text className="plugin-tab-text">{tab.label}</text>
        </view>
      ))}
    </view>
  );
}

function SectionHead({
  title,
  onMore,
  testId,
}: {
  title: string;
  onMore?: () => void;
  testId?: string;
}) {
  return (
    <view
      className="discover-section-head"
      bindtap={onMore}
      accessibility-element={!!onMore}
      accessibility-label={onMore ? title : undefined}
      data-testid={testId}
    >
      <text className="discover-section-title">{title}</text>
      {onMore ? (
        <SlIcon name="chevron_right" size={18} color="muted" />
      ) : null}
    </view>
  );
}

function SongRow({
  song,
  index,
  current,
  onTap,
}: {
  song: DiscoverSong;
  index?: number;
  current?: boolean;
  onTap: () => void;
}) {
  return (
    <view
      className={"discover-song" + (current ? " current" : "")}
      bindtap={onTap}
      accessibility-element={true}
      accessibility-label={song.title}
      data-testid={`discover-song-${song.key}`}
    >
      {typeof index === "number" ? (
        <text className="discover-song-index">{index + 1}</text>
      ) : null}
      <Cover
        song={{ id: -1, cover_url: song.cover } as any}
        className="discover-song-cover"
        width={44}
      />
      <view className="discover-song-copy">
        <text className="discover-song-title" text-maxline="1">
          {song.title}
        </text>
        <text className="discover-song-sub" text-maxline="1">
          {[song.artist, song.album].filter(Boolean).join(" · ")}
        </text>
      </view>
      {song.durationSec > 0 ? (
        <text className="discover-song-duration">
          {formatClock(song.durationSec)}
        </text>
      ) : null}
    </view>
  );
}

function FeedStrip({
  wide,
  extra = "",
  children,
}: {
  wide: boolean;
  extra?: string;
  children: ReactNode;
}) {
  if (wide) {
    return (
      <view className={"discover-strip discover-strip--grid " + extra}>
        <view className="discover-strip-row discover-strip-row--grid">
          {children}
        </view>
      </view>
    );
  }
  return (
    <scroll-view className={"discover-strip " + extra} scroll-x enable-nested-scroll={true}>
      <view className="discover-strip-row">{children}</view>
    </scroll-view>
  );
}

/** 音源平台切换（播放页顶行与设备切换并列）。 */
export function PlatformSourceTabs() {
  useObservedFields(() => [discover.source]);
  return (
    <scroll-view className="discover-source-tabs discover-source-tabs--top" scroll-x enable-nested-scroll={true}>
      <view className="discover-source-row">
        {PLATFORMS.map((p) => {
          const active = p.id === discover.source;
          return (
            <view
              key={p.id}
              className={
                "discover-source-tab" + (active ? " active" : "")
              }
              bindtap={() => setDiscoverSource(p.id)}
              accessibility-element={true}
              accessibility-label={p.label}
              data-testid={`discover-source-${p.id}`}
            >
              <text className="discover-source-text">{p.label}</text>
              <view className="discover-source-line" />
            </view>
          );
        })}
      </view>
    </scroll-view>
  );
}

function FeedHome() {
  const wide = navigation.wideLayout;
  const newSongs = discover.newSongs.slice(0, wide ? 8 : 4);
  const hotItems = discover.playlists.slice(0, wide ? 12 : 8);
  const hotCards = hotItems.map((p) => (
    <view
      key={p.id}
      className="discover-hcard"
      bindtap={() => void openDiscoverPlaylist(p)}
      accessibility-element={true}
      accessibility-label={p.name}
    >
      <view className="discover-hcard-cover-wrap">
        <Cover
          song={{ id: -1, cover_url: p.cover } as any}
          className="discover-hcard-cover"
          width={96}
        />
        {p.playCount > 0 ? (
          <view className="discover-hcard-count">
            <SlIcon name="play_arrow" size={11} color="#ffffff" />
            <text className="discover-hcard-count-text">
              {formatPlayCount(p.playCount)}
            </text>
          </view>
        ) : null}
      </view>
      <text className="discover-hcard-title">{p.name}</text>
    </view>
  ));
  const hotRowSize = Math.max(1, Math.ceil(hotCards.length / 2));

  return (
    <view className="discover-feed">
      <view
        className="discover-search-entry"
        bindtap={openDiscoverSearch}
        accessibility-element={true}
        accessibility-label="搜索歌曲、歌手、歌单"
        data-testid="discover-search-entry"
      >
        <SlIcon name="search" size={16} color="muted" />
        <text className="discover-search-placeholder">搜索歌曲、歌手、歌单</text>
      </view>

      <scroll-view className="discover-scroll" scroll-y>
        {discover.loading && discover.playlists.length === 0 ? (
          <view className="discover-state">
            <text className="discover-state-text">正在加载发现内容…</text>
          </view>
        ) : discover.error ? (
          <view className="discover-state">
            <text className="discover-state-text">{discover.error}</text>
            <view
              className="discover-retry"
              bindtap={() => void loadDiscoverHome(true)}
            >
              <text className="discover-retry-text">重试</text>
            </view>
          </view>
        ) : (
          <view className="discover-sections">
            <SectionHead title="热门歌单" testId="discover-more-playlists" />
            {discover.playlists.length === 0 ? (
              <text className="discover-empty-text">暂无歌单</text>
            ) : (
              wide ? (
                <FeedStrip wide={true}>{hotCards}</FeedStrip>
              ) : (
                <scroll-view className="discover-strip discover-strip--two-row" scroll-x enable-nested-scroll={true}>
                  <view className="discover-playlist-rows">
                    <view className="discover-strip-row">{hotCards.slice(0, hotRowSize)}</view>
                    {hotCards.length > hotRowSize ? (
                      <view className="discover-strip-row">{hotCards.slice(hotRowSize)}</view>
                    ) : null}
                  </view>
                </scroll-view>
              )
            )}

            <SectionHead title="排行榜" testId="discover-more-charts" />
            {discover.boards.length === 0 ? (
              <text className="discover-empty-text">暂无排行榜</text>
            ) : (
              <FeedStrip wide={wide} extra="discover-strip--charts">
                {discover.boards.map((b, boardIndex) => {
                  const lines = discover.boardPreviews[b.id] ?? [];
                  const cover = b.cover || lines[0]?.cover || "";
                  return (
                    <view
                      key={b.id}
                      className={`discover-chart-card discover-chart-card--tone${(boardIndex % 6) + 1}`}
                      bindtap={() => void openDiscoverChart(b)}
                      accessibility-element={true}
                      accessibility-label={b.name}
                    >
                      <view className="discover-chart-head">
                        <Cover
                          song={{ id: -1, cover_url: cover } as any}
                          className="discover-chart-cover"
                          width={32}
                        />
                        <text className="discover-chart-name" text-maxline="1">
                          {b.name}
                        </text>
                        <SlIcon name="chevron_right" size={14} color="muted" />
                      </view>
                      <view className="discover-chart-lines">
                        {lines.length > 0 ? (
                          lines.map((song, index) => (
                            <view
                              key={`${song.key}:${index}`}
                              className="discover-chart-line"
                            >
                              <text className="discover-chart-line-index">
                                {index + 1}
                              </text>
                              <text
                                className="discover-chart-line-title"
                                text-maxline="1"
                              >
                                {song.title}
                              </text>
                              {song.artist ? (
                                <text
                                  className="discover-chart-line-artist"
                                  text-maxline="1"
                                >
                                  {song.artist}
                                </text>
                              ) : null}
                            </view>
                          ))
                        ) : (
                          [0, 1, 2].map((i) => (
                            <view key={i} className="discover-chart-line">
                              <view className="discover-chart-skeleton" />
                            </view>
                          ))
                        )}
                      </view>
                    </view>
                  );
                })}
              </FeedStrip>
            )}

            {discover.newLoading || discover.newSongs.length > 0 ? (
              <>
                <SectionHead title="新歌速递" />
                <FeedStrip wide={wide} extra="discover-strip--songs">
                  {newSongs.length > 0
                    ? newSongs.map((s, i) => (
                        <view
                          key={s.key}
                          className="discover-release-card"
                          bindtap={() => void castStart(discover.newSongs, i)}
                          accessibility-element={true}
                          accessibility-label={s.title}
                        >
                          <Cover
                            song={{ id: -1, cover_url: s.cover } as any}
                            className="discover-release-cover"
                            width={70}
                          />
                          <text
                            className="discover-release-title"
                            text-maxline="1"
                          >
                            {s.title}
                          </text>
                          <text
                            className="discover-release-artist"
                            text-maxline="1"
                          >
                            {s.artist}
                          </text>
                        </view>
                      ))
                    : (wide ? [0, 1, 2, 3, 4, 5, 6, 7] : [0, 1, 2, 3]).map((i) => (
                        <view key={i} className="discover-release-card">
                          <view className="discover-release-cover discover-skeleton-box" />
                          <view className="discover-skeleton-line" />
                          <view className="discover-skeleton-line discover-skeleton-line--short" />
                        </view>
                      ))}
                </FeedStrip>
              </>
            ) : null}
          </view>
        )}
        <view className="discover-nav-tail" />
      </scroll-view>
    </view>
  );
}

function SearchView() {
  useObservedFields(() => [
    discover.searchKeyword,
    discover.searchTab,
    discover.searchLoading,
    discover.searchError,
    discover.searchSongs.length,
    discover.searchPlaylists.length,
    discover.hotTerms.length,
    discover.hotLoading,
  ]);

  const submit = (keyword: string) => {
    void runDiscoverSearch(keyword);
  };

  return (
    <view className="discover-subview">
      <view className="discover-toolbar">
        <view
          className="discover-toolbar-back"
          bindtap={closeDiscoverView}
          accessibility-element={true}
          accessibility-label="返回"
        >
          <SlIcon name="chevron_left" size={22} color="muted" />
        </view>
        <view className="discover-search-box">
          <SlIcon name="search" size={16} color="muted" />
          <SlInput
            className="discover-search-input"
            modelValue={discover.searchKeyword}
            placeholder="搜索歌曲、歌手、歌单"
            onUpdateModelValue={(value: string) => {
              discover.searchKeyword = value;
            }}
            onChange={() => submit(discover.searchKeyword)}
          />
          {discover.searchKeyword ? (
            <view
              className="discover-search-clear"
              bindtap={() => {
                discover.searchKeyword = "";
                void runDiscoverSearch("");
              }}
              accessibility-element={true}
              accessibility-label="清空"
            >
              <SlIcon name="close" size={16} color="muted" />
            </view>
          ) : null}
        </view>
        <view
          className="discover-toolbar-action"
          bindtap={() => submit(discover.searchKeyword)}
          accessibility-element={true}
          accessibility-label="搜索"
          data-testid="discover-search-submit"
        >
          <text className="discover-toolbar-action-text">搜索</text>
        </view>
      </view>

      {discover.searchKeyword.trim() ? (
      <view className="discover-filter-row">
        {(
          [
            { id: "songs", label: "歌曲" },
            { id: "playlists", label: "歌单" },
          ] as const
        ).map((f) => (
          <view
            key={f.id}
            className={
              "discover-chip" + (discover.searchTab === f.id ? " active" : "")
            }
            bindtap={() => {
              discover.searchTab = f.id;
              if (discover.searchKeyword.trim()) submit(discover.searchKeyword);
              else discover.searchSongs = discover.searchSongs;
            }}
            accessibility-element={true}
            accessibility-label={f.label}
          >
            <text className="discover-chip-text">{f.label}</text>
          </view>
        ))}
      </view>
      ) : null}

      <scroll-view className="discover-scroll" scroll-y>
        {!discover.searchKeyword.trim() ? (
          <view className="discover-sections">
            <SectionHead title="热门搜索" />
            {discover.hotLoading ? (
              <text className="discover-empty-text">正在加载…</text>
            ) : discover.hotTerms.length === 0 ? (
              <text className="discover-empty-text">暂无热搜</text>
            ) : (
              <view className="discover-hot-card">
                {discover.hotTerms.map((term, i) => (
                  <view
                    key={`${term}:${i}`}
                    className="discover-hot-row"
                    bindtap={() => {
                      discover.searchKeyword = term;
                      submit(term);
                    }}
                    accessibility-element={true}
                    accessibility-label={term}
                  >
                    <text
                      className={
                        "discover-hot-rank" + (i < 3 ? " top" : "")
                      }
                    >
                      {i + 1}
                    </text>
                    <text className="discover-hot-term" text-maxline="1">
                      {term}
                    </text>
                  </view>
                ))}
              </view>
            )}
          </view>
        ) : discover.searchLoading ? (
          <view className="discover-state">
            <text className="discover-state-text">正在搜索…</text>
          </view>
        ) : discover.searchError ? (
          <view className="discover-state">
            <text className="discover-state-text">{discover.searchError}</text>
            <view
              className="discover-retry"
              bindtap={() => submit(discover.searchKeyword)}
            >
              <text className="discover-retry-text">重试</text>
            </view>
          </view>
        ) : discover.searchTab === "playlists" ? (
          discover.searchPlaylists.length === 0 ? (
            <text className="discover-empty-text">没有找到相关歌单</text>
          ) : (
            <view className="discover-pl-grid">
              {discover.searchPlaylists.map((p) => (
                <view
                  key={p.id}
                  className="discover-pl-card"
                  bindtap={() => void openDiscoverPlaylist(p)}
                  accessibility-element={true}
                  accessibility-label={p.name}
                >
                  <view className="discover-pl-cover-wrap">
                    <Cover
                      song={{ id: -1, cover_url: p.cover } as any}
                      className="discover-pl-cover"
                      width={112}
                    />
                    {p.playCount > 0 ? (
                      <view className="discover-hcard-count">
                        <SlIcon name="play_arrow" size={11} color="#ffffff" />
                        <text className="discover-hcard-count-text">
                          {formatPlayCount(p.playCount)}
                        </text>
                      </view>
                    ) : null}
                  </view>
                  <text className="discover-pl-title">
                    {p.name}
                  </text>
                </view>
              ))}
            </view>
          )
        ) : discover.searchSongs.length === 0 ? (
          <text className="discover-empty-text">没有找到相关歌曲</text>
        ) : (
          <view className="discover-song-list">
            <view className="discover-list-head">
              <text className="discover-list-title">歌曲</text>
            </view>
            {discover.searchSongs.map((s, i) => (
              <SongRow
                key={`${s.key}:${i}`}
                song={s}
                onTap={() => void castStart(discover.searchSongs, i)}
              />
            ))}
          </view>
        )}
        <view className="discover-nav-tail" />
      </scroll-view>
    </view>
  );
}

function DetailView() {
  useObservedFields(() => [
    discover.detail.kind,
    discover.detail.title,
    discover.detail.subtitle,
    discover.detail.cover,
    discover.detail.loading,
    discover.detail.error,
    discover.detail.songs.length,
    discover.detail.total,
    discover.cast.active,
    discover.cast.currentIndex,
  ]);
  const d = discover.detail;
  return (
    <view className="discover-subview">
      <view className="discover-toolbar">
        <view
          className="discover-toolbar-back"
          bindtap={closeDiscoverView}
          accessibility-element={true}
          accessibility-label="返回"
        >
          <SlIcon name="chevron_left" size={22} color="muted" />
        </view>
        <text className="discover-toolbar-title" text-maxline="1">
          {d.kind === "chart" ? "排行榜" : "歌单"}
        </text>
        <view className="discover-toolbar-back" />
      </view>
      <scroll-view className="discover-scroll" scroll-y>
        <view className="discover-detail-head">
          <Cover
            song={{ id: -1, cover_url: d.cover || d.songs[0]?.cover || "" } as any}
            className="discover-detail-cover"
            width={100}
          />
          <view className="discover-detail-copy">
            <view className="discover-detail-badge">
              <text className="discover-detail-badge-text">
                {PLATFORMS.find((p) => p.id === d.source)?.label || d.source}
              </text>
            </view>
            <text className="discover-detail-title" text-maxline="2">
              {d.title}
            </text>
            {d.subtitle ? (
              <text className="discover-detail-sub" text-maxline="1">
                {d.subtitle}
              </text>
            ) : null}
          </view>
        </view>
        <view className="discover-detail-actions">
          <view
            className={
              "discover-primary-btn" +
              (d.songs.length === 0 ? " disabled" : "")
            }
            bindtap={() => {
              if (d.songs.length > 0) void castStart(d.songs, 0);
            }}
            accessibility-element={true}
            accessibility-label="播放全部"
            data-testid="discover-play-all"
          >
            <SlIcon name="play_arrow" size={16} color="#ffffff" />
            <text className="discover-primary-btn-text">播放全部</text>
          </view>
        </view>
        <view className="discover-list-head">
          <text className="discover-list-title">歌曲列表</text>
          <text className="discover-list-count">{d.total} 首</text>
        </view>
        {d.loading ? (
          <view className="discover-state">
            <text className="discover-state-text">正在加载歌曲…</text>
          </view>
        ) : d.error ? (
          <view className="discover-state">
            <text className="discover-state-text">{d.error}</text>
          </view>
        ) : d.songs.length === 0 ? (
          <text className="discover-empty-text">暂无歌曲</text>
        ) : (
          <view className="discover-song-list">
            {d.songs.map((s, i) => (
              <SongRow
                key={`${s.key}:${i}`}
                song={s}
                index={i}
                current={
                  discover.cast.active &&
                  discover.cast.title === s.title &&
                  discover.cast.artist === s.artist
                }
                onTap={() => void castStart(d.songs, i)}
              />
            ))}
          </view>
        )}
        <view className="discover-nav-tail" />
      </scroll-view>
    </view>
  );
}

/** 「播放」页：发现 feed / 搜索 / 歌单榜单详情。 */
export function DiscoverPlay() {
  useObservedFields(() => [
    discover.view,
    discover.source,
    discover.loading,
    discover.error,
    discover.playlists.length,
    discover.boards.length,
    discover.boardPreviews,
    discover.newSongs.length,
    discover.newLoading,
    navigation.wideLayout,
    state.currentAccountId,
    state.currentDeviceId,
  ]);
  useEffect(() => {
    if (discover.view === "home") void loadDiscoverHome();
    void refreshCastStatus();
  }, []);
  return (
    <view className="discover-page">
      {discover.view === "home" ? (
        <FeedHome />
      ) : discover.view === "search" ? (
        <SearchView />
      ) : (
        <DetailView />
      )}
    </view>
  );
}

/**
 * 在线投送迷你播放条：在插件播放页底部替代原 miot 播放条显示落雪投送会话
 * （当前目标设备 / 曲目 / 进度 / 暂停恢复 / 停止）。设备 chip 点击打开现有
 * 设备选择器；切换设备时先停止旧投送，避免两台同时出声。
 */
export function PluginMiniPlayer() {
  useObservedFields(() => [
    state.player.current_song,
    state.player.current_song?.id,
    state.player.current_song?.title,
    state.player.current_song?.artist,
    state.player.current_song?.album,
    state.player.current_song?.cover_url,
    state.player.is_playing,
    state.player.duration,
    state.playerBusy,
    playerProgress.position,
    storeDeviceName(),
  ]);
  const song = state.player.current_song;
  if (!song) return null;
  const playing = !!state.player.is_playing;
  const total = Number(state.player.duration) || 0;
  const position = Number(playerProgress.position) || 0;
  const pct = total > 0 ? Math.max(0, Math.min(100, (position / total) * 100)) : 0;
  return (
    <view className="cast-mini" data-testid="plugin-mini-player">
      <view className="cast-mini-row">
        <Cover song={song} className="cast-mini-cover" width={36} />
        <view className="cast-mini-copy">
          <view className="cast-mini-title-row">
            <text className="cast-mini-title" text-maxline="1">
              {song.title || "暂无播放"}
            </text>
            <view className="cast-mini-voice-tag">
              <SlIcon name="mic" size={10} color="primary" />
              <text className="cast-mini-voice-tag-text">语音点播</text>
            </view>
          </view>
          <text className="cast-mini-sub" text-maxline="1">
            {[song.artist, song.album].filter(Boolean).join(" · ")}
          </text>
        </view>
        <view
          className="cast-mini-queue"
          bindtap={() => {
            navigation.page = "player";
          }}
          accessibility-element={true}
          accessibility-label="播放队列"
        >
          <view className="cast-mini-queue-inner">
            <SlIcon name="queue_music" size={20} color="muted" />
          </view>
        </view>
        <view
          className="cast-mini-play"
          bindtap={() => {
            if (!state.playerBusy) void playerCommand("/player/toggle");
          }}
          accessibility-element={true}
          accessibility-label={playing ? "暂停" : "继续播放"}
        >
          <SlIcon
            name={playing ? "pause" : "play_arrow"}
            size={18}
            color="#ffffff"
          />
        </view>
      </view>
      <view className="cast-mini-progress">
        <view
          className="cast-mini-progress-fill"
          style={{ width: `${pct}%` }}
        />
      </view>
    </view>
  );
}

export function CastMiniPlayer() {
  useObservedFields(() => [
    discover.cast.active,
    discover.cast.hardwareState,
    discover.cast.position,
    discover.cast.duration,
    discover.cast.title,
    discover.cast.artist,
    discover.cast.cover,
    discover.cast.busy,
    discover.cast.deviceName,
    state.currentDeviceId,
    state.currentAccountId,
    storeDeviceName(),
  ]);
  const lastDevice = useRef(state.currentAccountId + ":" + state.currentDeviceId);
  useEffect(() => {
    const key = state.currentAccountId + ":" + state.currentDeviceId;
    if (lastDevice.current !== key) {
      lastDevice.current = key;
      if (discover.cast.active) void castStop();
    }
  }, [state.currentAccountId, state.currentDeviceId]);
  useEffect(() => {
    if (!discover.cast.active) return;
    const timer = setInterval(() => void refreshCastStatus(), 3000);
    return () => clearInterval(timer);
  }, [discover.cast.active]);
  if (!discover.cast.active) return null;
  const playing = discover.cast.hardwareState === "playing";
  const pct =
    discover.cast.duration > 0
      ? Math.max(
          0,
          Math.min(100, (discover.cast.position / discover.cast.duration) * 100),
        )
      : 0;
  return (
    <view className="cast-mini" data-testid="cast-mini-player">
      <view className="cast-mini-row">
        <Cover
          song={{ id: -1, cover_url: discover.cast.cover } as any}
          className="cast-mini-cover"
          width={36}
        />
        <view className="cast-mini-copy">
          <view className="cast-mini-title-row">
            <text className="cast-mini-title" text-maxline="1">
              {discover.cast.title || "正在投送"}
            </text>
            <view className="cast-mini-voice-tag">
              <SlIcon name="mic" size={10} color="primary" />
              <text className="cast-mini-voice-tag-text">语音点播</text>
            </view>
          </view>
          <text className="cast-mini-sub" text-maxline="1">
            {discover.cast.artist || ""}
          </text>
        </view>
        <view
          className="cast-mini-queue"
          bindtap={() => {
            navigation.page = "player";
          }}
          accessibility-element={true}
          accessibility-label="播放队列"
        >
          <view className="cast-mini-queue-inner">
            <SlIcon name="queue_music" size={20} color="muted" />
          </view>
        </view>
        <view
          className="cast-mini-play"
          bindtap={() => void castToggle()}
          accessibility-element={true}
          accessibility-label={playing ? "暂停" : "继续播放"}
          data-testid="cast-mini-toggle"
        >
          <SlIcon
            name={playing ? "pause" : "play_arrow"}
            size={18}
            color="#ffffff"
          />
        </view>
      </view>
      <view className="cast-mini-progress">
        <view
          className="cast-mini-progress-fill"
          style={{ width: `${pct}%` }}
        />
      </view>
    </view>
  );
}

function storeDeviceName(): string {
  const device = currentDevice.value;
  return device ? deviceName(device) : "";
}


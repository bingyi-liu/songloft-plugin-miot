import {
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "@lynx-js/react";
import { navigation, consumeBack, notifyHostFavorite, openPage } from "./runtime";
import * as store from "./store";
import { get, post, query, messageOf } from "./api";
import { Cover } from "./Cover";
import { createPlayerDetails } from "./player-details";
import { paletteFromMetadata } from "./player-palette";
import type { PlayMode, SleepTimerStatus } from "./types";
import type { LyricLine } from "./lyrics";
import { normalizeLyricDisplaySetting } from "../../src/config/lyric-display";
import { SlIcon, SlButton, SlInput, SlSlider, VolumeControl } from "./ui/native";
import SleepTimerPanel from "./views/SleepTimerPanel";
import { ThemeContext, themeColors } from "./ui/theme";
import { useObserved, useObservedFields, classes } from "./page-state";
import { Viewport, Modal, PopupMenu, useAnchoredPanel, run, duration } from "./app-shared";
import type { MenuItem } from "./app-shared";
import { discover } from "./discover";

const { state, playerProgress } = store;

const modes: Array<{ value: PlayMode; label: string; icon: string }> = [
  { value: "order", label: "顺序播放", icon: "format_list_numbered" },
  { value: "loop", label: "列表循环", icon: "repeat" },
  { value: "single", label: "单曲循环", icon: "repeat_one" },
  { value: "random", label: "随机播放", icon: "shuffle" },
  { value: "singlePlay", label: "单曲播放", icon: "looks_one" },
];

function MiniPlayerProgress() {
  useObservedFields(() => [
    playerProgress.position,
    state.player.duration,
    state.player.current_song?.is_live,
  ]);
  const elapsed = playerProgress.position ?? 0;
  const total = state.player.duration ?? 0;
  const fraction =
    Number.isFinite(elapsed) && total > 0 && !state.player.current_song?.is_live
      ? Math.min(1, Math.max(0, elapsed / total))
      : 0;
  return (
    <view className="mini-progress" event-through>
      <view
        className="mini-progress-fill"
        style={{ width: `${Math.round(fraction * 100)}%` }}
      />
    </view>
  );
}

function PlayerProgress() {
  useObservedFields(() => [
    playerProgress.position,
    state.player.duration,
    state.player.current_song?.id,
    state.player.current_song?.is_live,
    state.playerBusy,
  ]);
  const song = state.player.current_song;
  return (
    <view className="player-progress">
      <SlSlider
        key={song?.id || 0}
        modelValue={playerProgress.position || 0}
        max={state.player.duration || 1}
        disabled={!state.player.duration || song?.is_live || state.playerBusy}
        onCommit={(value: number) => run(() => store.seekPlayer(value))}
      />
      <view className="row time-row">
        <text>{duration(playerProgress.position)}</text>
        <text>{song?.is_live ? "直播" : duration(state.player.duration)}</text>
      </view>
    </view>
  );
}

function PlayerLyrics({
  details,
}: {
  details: ReturnType<typeof createPlayerDetails>;
}) {
  useObserved(
    playerProgress,
    details.lyrics,
    details.lyricLoading,
    details.lyricError,
  );
  useObservedFields(() => [
    state.config.lyric_font_size,
    state.config.lyric_line_spacing,
  ]);
  const fontSize = normalizeLyricDisplaySetting(
    "lyric_font_size",
    state.config.lyric_font_size,
  );
  const linePadding =
    normalizeLyricDisplaySetting(
      "lyric_line_spacing",
      state.config.lyric_line_spacing,
    ) / 2;
  const rowStyle = {
    paddingTop: `${linePadding}px`,
    paddingBottom: `${linePadding}px`,
  };
  const lineHeight = `${fontSize + 10}px`;
  const textStyle = { fontSize: `${fontSize}px`, lineHeight };
  const activeTextStyle = { fontSize: `${fontSize + 2}px`, lineHeight };
  const lyrics = details.lyrics.value;
  const lyricError = details.lyricError.value;
  const lyricLoading = details.lyricLoading.value;
  const [followLyrics, setFollowLyrics] = useState(true);
  const activeLine = lyrics.reduce(
    (active, line, index) =>
      line.time <= Number(playerProgress.position || 0) ? index : active,
    -1,
  );
  useEffect(() => {
    if (followLyrics && activeLine >= 0) {
      try {
        lynx
          .createSelectorQuery()
          .select("#lyric-" + activeLine)
          .invoke({
            method: "scrollIntoView",
            params: {
              scrollIntoViewOptions: { block: "center", behavior: "smooth" },
            },
          })
          .exec();
      } catch {}
    }
  }, [activeLine, followLyrics, fontSize, linePadding]);
  return (
    <view className="lyrics-panel">
      <scroll-view
        className="lyrics-scroll"
        scroll-y
        bindtouchmove={() => setFollowLyrics(false)}
        bindwheel={() => setFollowLyrics(false)}
        bindmousedown={() => setFollowLyrics(false)}
      >
        {lyricLoading && <text className="lyrics-empty">正在获取歌词…</text>}
        {lyricError && (
          <SlButton
            label="歌词获取失败，点击重试"
            onClick={() => run(details.retryLyrics)}
          />
        )}{" "}
        {!lyricLoading && !lyricError && !lyrics.length && (
          <view className="lyrics-empty">
            <text>暂无歌词，请确认已安装并启用歌词搜索插件</text>
            <SlButton
              label="重新获取歌词"
              onClick={() => run(details.retryLyrics)}
            />
          </view>
        )}
        {lyrics.map((line, index) => (
          <view
            id={"lyric-" + index}
            key={index}
            className={classes([
              "lyric-line",
              activeLine === index && "active",
            ])}
            style={rowStyle}
            bindtap={
              Number.isFinite(line.time)
                ? () =>
                    run(async () => {
                      await store.seekPlayer(line.time);
                      setFollowLyrics(true);
                    })
                : undefined
            }
          >
            <text style={activeLine === index ? activeTextStyle : textStyle}>
              {line.text}
            </text>
          </view>
        ))}
      </scroll-view>
      {!followLyrics && lyrics.length > 0 && (
        <SlButton
          className="lyrics-follow"
          label="回到当前歌词"
          onClick={() => setFollowLyrics(true)}
        />
      )}
    </view>
  );
}

function SleepTimerPopup({
  accountId,
  deviceId,
  hostVisible,
  isLive,
  captureTarget,
  close,
}: {
  accountId: string;
  deviceId: string;
  hostVisible: boolean;
  isLive: boolean;
  captureTarget: string;
  close: () => void;
}) {
  const { width, height } = useContext(Viewport);
  const [contentHeight, setContentHeight] = useState(0);
  const [status, setStatus] = useState<SleepTimerStatus>();
  const [readFailed, setReadFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  const maxScrollHeight = Math.max(1, height - 112);
  const scrollHeight = Math.min(
    contentHeight || maxScrollHeight,
    maxScrollHeight,
  );
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    if (!hostVisible || !deviceId) return;
    const path =
      "/voice-commands/sleep-timer" +
      query({ account_id: accountId, device_id: deviceId });
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const refresh = async () => {
      try {
        const result = await get<SleepTimerStatus>(path);
        if (stopped) return;
        setStatus(result);
        setReadFailed(false);
        if (result.active) timer = setTimeout(refresh, 5000);
      } catch {
        if (!stopped) setReadFailed(true);
      }
    };
    void refresh();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [hostVisible, accountId, deviceId, retry]);
  async function changeTimer(
    path: string,
    options?: { mode: "time" | "songs"; value: number },
  ) {
    await post(path, { account_id: accountId, device_id: deviceId, ...options });
    if (
      mounted.current &&
      navigation.playerPopup === "sleep" &&
      accountId === state.currentAccountId &&
      deviceId === state.currentDeviceId
    ) {
      close();
    }
  }
  return (
    <Modal
      className={classes([
        "player-popup player-popup-sleep",
        // Measure the scroll content before showing the centered card.
        !contentHeight && "sleep-popup-measuring",
      ])}
      captureTarget={captureTarget}
      cardStyle={{
        width: `${Math.min(360, width - 32)}px`,
        maxHeight: `${Math.max(1, height - 32)}px`,
      }}
      close={close}
      showClose={false}
    >
      <view className="sleep-popup-header">
        <text className="section-title">延迟停止</text>
        <SlButton
          variant="icon"
          icon="close"
          title="关闭延迟停止"
          onClick={close}
        />
      </view>
      <scroll-view
        className="sleep-popup-scroll"
        scroll-y
        style={{ height: `${scrollHeight}px` }}
      >
        <view
          className="sleep-panel-content"
          bindlayoutchange={(event) => {
            const next = event.detail?.height;
            if (next > 0) setContentHeight(next);
          }}
        >
          <SleepTimerPanel
            status={status}
            readFailed={readFailed}
            isLive={isLive}
            onRetry={() => setRetry((attempt) => attempt + 1)}
            onSet={(mode: "time" | "songs", value: number) =>
              run(() =>
                changeTimer("/voice-commands/sleep-timer", { mode, value }),
              )
            }
            onCancel={() =>
              run(() => changeTimer("/voice-commands/sleep-timer/cancel"))
            }
          />
        </view>
      </scroll-view>
    </Modal>
  );
}

export function Player({ lyricCache }: { lyricCache: Map<number, LyricLine[]> }) {
  const theme = useContext(ThemeContext);
  const { width, height, locateSong } = useContext(Viewport),
    narrow = width < 600;
  const song = state.player.current_song;
  const details = useMemo(
    () =>
      createPlayerDetails(get, () => state.player.current_song?.id, lyricCache),
    [lyricCache],
  );
  useObservedFields(() => [
    state.player,
    details.isFavorite.value,
    navigation.page,
    navigation.playerPage,
    navigation.playerPopup,
    navigation.playerPopupAnchor,
    navigation.hostVisible,
    state.currentAccountId,
    state.currentDeviceId,
    state.playerBusy,
    state.playerSyncing,
    state.playlists,
    navigation.tab,
    discover.cast.active,
  ]);
  const favorite = details.isFavorite.value,
    setFavorite = details.setFavorite;
  const swipeStart = useRef<number | null>(null);
  const [favoriteBusy, setFavoriteBusy] = useState(false);
  const identity = `${state.currentAccountId}:${state.currentDeviceId}:${song?.id || ""}`;
  const identityRef = useRef(identity);
  identityRef.current = identity;
  useEffect(() => {
    void details.loadSongDetails(false);
    if (showLyrics) void details.ensureLyrics();
    return details.dispose;
  }, [song?.id]);
  const showLyrics =
    navigation.hostVisible &&
    navigation.page === "player" &&
    (!narrow || navigation.playerPage === 1);
  useEffect(() => {
    if (showLyrics) void details.ensureLyrics();
  }, [details, showLyrics]);
  async function toggleFavorite() {
    if (!song || favoriteBusy) return;
    const previous = favorite;
    setFavoriteBusy(true);
    setFavorite(!previous);
    try {
      const result = await post<{ is_favorited: boolean }>(
        "/player/favorite/toggle",
        { song_id: song.id, action: previous ? "remove" : "add" },
      );
      notifyHostFavorite(song.id, result.is_favorited);
      if (identity === identityRef.current) setFavorite(result.is_favorited);
    } catch (error) {
      if (identity === identityRef.current) setFavorite(previous);
      throw error;
    } finally {
      setFavoriteBusy(false);
    }
  }
  const preferredCoverSize = narrow
    ? width * (height < 650 ? 0.54 : 0.75)
    : width >= 1600
      ? 420
      : width >= 960
        ? 300
        : 220;
  const coverSize = Math.max(
    96,
    Math.min(
      preferredCoverSize,
      narrow ? Math.max(96, height - 390) : height - 360,
    ),
  );
  const full = navigation.page === "player";
  const popup = navigation.playerPopup;
  const popupPosition = useAnchoredPanel(
    popup === "volume" ? navigation.playerPopupAnchor : null,
    76,
    294,
    "center",
  );
  const closePopup = () => {
    navigation.playerPopup = "";
  };
  const canRemoveSong =
    song &&
    Number(state.player.playlist_id) > 0 &&
    !state.playlists.find((p) => p.id === state.player.playlist_id)?.is_virtual;
  const popupItems: MenuItem[] =
    popup === "mode"
      ? modes.map((mode) => ({
          label: mode.label,
          icon: mode.icon,
          selected: state.player.play_mode === mode.value,
          action: () => {
            closePopup();
            run(() => store.setPlayMode(mode.value));
          },
        }))
      : popup === "speed"
        ? [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2].map((speed) => ({
            label: `${speed}×`,
            selected: speed === (state.player.speed || 1),
            action: () => {
              closePopup();
              run(() => store.setPlaybackSpeed(speed));
            },
          }))
        : popup === "more"
          ? [
              {
                label: `音量 · ${state.player.volume || 0}%`,
                icon: "volume_up",
                action: () => {
                  navigation.playerPopup = "volume";
                },
              },
              {
                label: `倍速 · ${state.player.speed || 1}×`,
                icon: "equalizer",
                action: () => {
                  navigation.playerPopup = "speed";
                },
              },
              {
                label: "延迟停止",
                icon: "bedtime",
                action: () => {
                  navigation.playerPopup = "sleep";
                },
              },
              {
                label: "停止播放",
                icon: "stop",
                action: () => {
                  closePopup();
                  run(() => store.playerCommand("/player/stop"));
                },
              },
              ...(canRemoveSong
                ? [
                    {
                      label: "从当前歌单移除",
                      icon: "delete",
                      danger: true,
                      action: () =>
                        run(async () => {
                          const playlistId = state.player.playlist_id;
                          const answer = await store.confirmAction(
                            "从当前歌单移除",
                            `将《${song.title}》从当前歌单移除？歌曲文件会保留。`,
                            "移除",
                            false,
                          );
                          if (answer.confirmed) {
                            await store.removeSongFromPlaylist(song, {
                              playlistId,
                            });
                            closePopup();
                          }
                        }),
                    },
                  ]
                : []),
            ]
          : [];
  const captureTarget = full ? "miot-player-content" : "miot-main-content";
  const shortWide = !narrow && height < 480;
  const palette =
    full && song?.cover_url?.trim() ? paletteFromMetadata(song) : null;
  const foreground = palette ? palette.onImage : themeColors[theme].label;
  const favoriteButton = (
    <SlButton
      variant="icon"
      icon={favorite ? "favorite" : "favorite_border"}
      title={favorite ? "取消收藏" : "收藏"}
      iconColor={favorite ? "#f44336" : foreground}
      disabled={!song || favoriteBusy}
      onClick={() => run(toggleFavorite)}
    />
  );
  const tools = [
    { popup: "volume", icon: "volume_up", title: "音量" },
    { popup: "sleep", icon: "bedtime", title: "延迟停止" },
    { popup: "more", icon: "more_vert", title: "更多" },
  ] as const;
  const toolButtons = tools
    .filter(({ popup }) => full || popup !== "more")
    .map(({ popup, icon, title }) => (
      <SlButton
        key={popup}
        variant="icon"
        icon={icon}
        popupTrigger
        title={title}
        iconColor={foreground}
        onClick={() => {
          navigation.playerPopup = popup;
        }}
      />
    ));
  const controls = (
    <view className="player-controls row">
      {(full || !narrow) && (
        <SlButton
          variant="icon"
          icon={
            modes.find((mode) => mode.value === state.player.play_mode)?.icon ||
            "format_list_numbered"
          }
          popupTrigger
          title="播放模式"
          iconColor={foreground}
          onClick={() => {
            navigation.playerPopup = "mode";
          }}
        />
      )}
      <view className="player-transport">
        <SlButton
          variant="icon"
          icon="skip_previous"
          title="上一首"
          iconSize={full ? 30 : 22}
          iconColor={foreground}
          disabled={state.playerBusy}
          onClick={() => run(() => store.playerCommand("/player/previous"))}
        />
        <SlButton
          variant="icon"
          className="play-primary"
          title="播放/暂停"
          disabled={state.playerBusy}
          onClick={() => run(() => store.playerCommand("/player/toggle"))}
        >
          <view className="play-primary-disc" event-through>
            <SlIcon
              name={state.player.is_playing ? "pause" : "play_arrow"}
              size={full ? 34 : 18}
              color={themeColors[theme].onAccent}
            />
          </view>
        </SlButton>
        <SlButton
          variant="icon"
          icon="skip_next"
          title="下一首"
          iconSize={full ? 30 : 22}
          iconColor={foreground}
          disabled={state.playerBusy}
          onClick={() => run(() => store.playerCommand("/player/next"))}
        />
      </view>
      {(full || !narrow) && favoriteButton}
    </view>
  );
  return (
    <view
      flatten={false}
      id="miot-player-content"
      className={classes([
        full ? "player-full" : "player-mini",
        palette && "player-tinted",
      ])}
      style={palette ? { backgroundColor: palette.darkMuted } : undefined}
    >
      {full ? (
        <>
          {palette && (
            <view
              className="player-ambient"
              style={{
                backgroundImage: `linear-gradient(145deg, ${palette.vibrant}, ${palette.dominant})`,
              }}
              event-through
            >
              <Cover
                song={song}
                className="player-ambient-cover"
                width={640}
                blur={48}
              />
              <view
                className="player-ambient-tint"
                style={{ backgroundColor: palette.darkMuted }}
              />
            </view>
          )}
          <view className="page-toolbar fullscreen-topbar">
            <SlButton
              variant="icon"
              icon="keyboard_arrow_down"
              iconSize={32}
              iconColor={foreground}
              title="收起播放器"
              onClick={consumeBack}
            />
            <text className="fullscreen-topbar-title" text-maxline="1">
              {state.playerBusy
                ? "正在发送指令…"
                : state.playerSyncing
                  ? "正在同步状态…"
                  : song?.album || "正在播放"}
            </text>
            <view className="fullscreen-topbar-spacer" />
          </view>
          <view className="fullscreen-inner">
            <view
              className="player-stage"
              bindtouchstart={(e: any) => {
                swipeStart.current =
                  e.touches?.[0]?.clientX ?? e.detail?.x ?? null;
              }}
              bindtouchend={(e: any) => {
                const x = e.changedTouches?.[0]?.clientX ?? e.detail?.x;
                if (
                  swipeStart.current !== null &&
                  typeof x === "number" &&
                  Math.abs(x - swipeStart.current) > 50
                )
                  navigation.playerPage = x < swipeStart.current ? 1 : 0;
                swipeStart.current = null;
              }}
            >
              {(!narrow || navigation.playerPage === 0) && (
                <view
                  className="player-art"
                  style={{
                    display:
                      !narrow || navigation.playerPage === 0 ? "flex" : "none",
                  }}
                >
                  <Cover
                    song={song}
                    className="large-cover"
                    width={640}
                    style={{
                      width: `${coverSize}px`,
                      height: `${coverSize}px`,
                    }}
                  />
                  {shortWide && (
                    <view className="player-copy desktop-meta">
                      <text className="song-title" text-maxline="1">
                        {song?.title || "暂无播放"}
                      </text>
                      <text className="muted" text-maxline="1">
                        {song?.artist || "未知艺术家"}
                      </text>
                    </view>
                  )}
                </view>
              )}
              {(!narrow || navigation.playerPage === 1) && (
                <PlayerLyrics key={identity} details={details} />
              )}
            </view>
            <view className="player-mobile-tabs row">
              <view
                className={classes([
                  "page-dot",
                  navigation.playerPage === 0 && "active",
                ])}
                accessibility-label="显示封面"
                bindtap={() => {
                  navigation.playerPage = 0;
                }}
              >
                <view className="page-dot-mark" event-through />
              </view>
              <view
                className={classes([
                  "page-dot",
                  navigation.playerPage === 1 && "active",
                ])}
                accessibility-label="显示歌词"
                bindtap={() => {
                  navigation.playerPage = 1;
                }}
              >
                <view className="page-dot-mark" event-through />
              </view>
            </view>
            <view className="fullscreen-playback">
              {!shortWide && (
                <view className="player-copy fullscreen-meta">
                  <text className="song-title" text-maxline="1">
                    {song?.title || "暂无播放"}
                  </text>
                  <text className="muted" text-maxline="1">
                    {song?.artist || "未知艺术家"}
                  </text>
                </view>
              )}
              <PlayerProgress />
              {controls}
              <view className="player-tools row">
                <SlButton
                  label={`${state.player.speed || 1}×`}
                  iconColor={foreground}
                  popupTrigger
                  title="播放速度"
                  onClick={() => {
                    navigation.playerPopup = "speed";
                  }}
                />
                {toolButtons}
              </view>
            </view>
          </view>
        </>
      ) : (
        <>
          <view className="mini-inner">
            <view className="mini-stage" bindtap={() => openPage("player")}>
              <Cover song={song} className="mini-cover" />
              <view className="player-copy">
                <view className="mini-title-row">
                  <text className="song-title" text-maxline="1">
                    {song?.title || "暂无播放"}
                  </text>
                  {navigation.tab === "play" && !discover.cast.active && song ? (
                    <text className="mini-voice-tag">语音点播</text>
                  ) : null}
                </view>
                <text className="muted" text-maxline="1">
                  {[song?.artist, song?.album].filter(Boolean).join(" · ")}
                </text>
              </view>
            </view>
            {!narrow && song && (
              <SlButton
                variant="icon"
                className="current-song-locate"
                icon="my_location"
                title="定位当前播放"
                onClick={() => run(async () => locateSong.current?.())}
              />
            )}
            {controls}
            {!narrow && (
              <view className="player-tools mini-tools">
                {toolButtons}
                <SlButton
                  variant="icon"
                  icon="lyrics"
                  title="歌词"
                  iconColor={foreground}
                  onClick={() => {
                    navigation.playerPage = 1;
                    openPage("player");
                  }}
                />
                <SlButton
                  variant="icon"
                  icon="stop"
                  title="停止播放"
                  iconColor={foreground}
                  disabled={state.playerBusy}
                  onClick={() => run(() => store.playerCommand("/player/stop"))}
                />
              </view>
            )}
          </view>
          <MiniPlayerProgress />
        </>
      )}
      {popupItems.length > 0 && (
        <PopupMenu
          anchor={navigation.playerPopupAnchor}
          panelWidth={popup === "more" ? 218 : popup === "speed" ? 144 : 176}
          className={`player-popup player-popup-${popup}`}
          captureTarget={captureTarget}
          close={closePopup}
          items={popupItems}
        />
      )}
      {popup === "volume" && popupPosition && (
        <Modal
          className="player-popup player-popup-volume"
          captureTarget={captureTarget}
          cardStyle={popupPosition}
          close={closePopup}
          showClose={false}
        >
          <VolumeControl
            key={state.currentAccountId + ":" + state.currentDeviceId}
            value={state.player.volume || 0}
            onChange={(value: number) => run(() => store.setVolume(value))}
            trackHeight={Math.max(
              32,
              Math.min(148, parseFloat(popupPosition.height) - 146),
            )}
          />
        </Modal>
      )}
      {popup === "sleep" && (
        <SleepTimerPopup
          key={JSON.stringify([state.currentAccountId, state.currentDeviceId])}
          accountId={state.currentAccountId}
          deviceId={state.currentDeviceId}
          hostVisible={navigation.hostVisible}
          isLive={!!song?.is_live}
          captureTarget={captureTarget}
          close={closePopup}
        />
      )}
    </view>
  );
}


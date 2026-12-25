import { useEffect, useMemo, useRef, useState } from "@lynx-js/react";
import { getTheme, onPush, onThemeChange } from "@songloft/lynx-plugin-sdk";
import { watch } from "@vue/reactivity";
import { useObservedFields, classes } from "./page-state";
import { installHostBack, navigation } from "./runtime";
import * as store from "./store";
import { get } from "./api";
import { stopChatSocket, setChatVisible } from "./chat-stream";
import type { LyricLine } from "./lyrics";
import { SlButton, SlCheckbox, SlIcon } from "./ui/native";
import DeviceSettings from "./views/settings/DeviceSettings";
import PlaybackSettings from "./views/settings/PlaybackSettings";
import VoiceSettings from "./views/settings/VoiceSettings";
import AISettings from "./views/settings/AISettings";
import ScheduleSettings from "./views/settings/ScheduleSettings";
import ToolboxSettings from "./views/settings/ToolboxSettings";
import { ThemeContext } from "./ui/theme";
import {
  CastMiniPlayer,
  DiscoverPlay,
  PlatformSourceTabs,
  PluginMiniPlayer,
  PluginTabBar,
} from "./DiscoverPlay";
import { discover } from "./discover";
import { Viewport, Modal } from "./app-shared";
import { Player } from "./Player";
import { PluginSettings } from "./PluginSettings";
import { DevicePicker } from "./DevicePicker";

const { state } = store;

const categories = [
  {
    id: "device",
    icon: "speaker_group",
    title: "设备与分组",
    description: "服务器、账号和设备分组",
    component: DeviceSettings,
  },
  {
    id: "playback",
    icon: "music_note",
    title: "播放",
    description: "格式、音量和触屏显示",
    component: PlaybackSettings,
  },
  {
    id: "ai",
    icon: "auto_awesome",
    title: "AI 设置",
    description: "模型连接、口令分析、对话与记忆",
    component: AISettings,
  },
  {
    id: "toolbox",
    icon: "construction",
    title: "工具箱",
    description: "URL、TTS 和操作结果",
    component: ToolboxSettings,
  },
];

const categoryGroups = [
  categories.slice(0, 2),
  categories.slice(2),
];

const headerTitles: Record<string, string> = {
  voice: "语音",
  schedule: "定时",
  settings: "设置",
};

function PluginPlayTop() {
  useObservedFields(() => [
    state.currentAccountId,
    state.currentDeviceId,
    store.managedDevices.value.length,
  ]);
  const device = store.currentDevice.value;
  const name = device ? store.deviceName(device) : "选择设备";
  return (
    <view className="plugin-play-top">
      <PlatformSourceTabs />
      <view
        id="plugin-device-chip"
        className="plugin-device-chip"
        bindtap={() => {
          navigation.devicePickerOpen = true;
        }}
        accessibility-element={true}
        accessibility-label="切换设备"
        data-testid="plugin-device-chip"
      >
        <SlIcon name="speaker" size={16} color="primary" />
        <text className="plugin-device-chip-name" text-maxline="1">
          {name}
        </text>
        <view className="plugin-device-chip-dot" />
        <SlIcon name="expand_more" size={14} color="muted" />
      </view>
    </view>
  );
}

function PluginHeader() {
  useObservedFields(() => [
    navigation.tab,
    state.accounts.length,
    state.currentAccountId,
    store.managedDevices.value.length,
  ]);
  const connected = !!state.currentAccountId || state.accounts.length > 0;
  return (
    <view className="plugin-top">
      <text className="plugin-top-title">
        {headerTitles[navigation.tab] || "智能音箱"}
      </text>
      <view
        className={classes([
          "plugin-status-pill",
          !connected && "plugin-status-pill--off",
        ])}
      >
        <view className="plugin-status-dot" />
        <text className="plugin-status-text">
          {connected ? "已连接" : "未连接"}
        </text>
      </view>
    </view>
  );
}

function EmbeddedTabPanel({ tab }: { tab: "voice" | "schedule" }) {
  useObservedFields(() => [navigation.tab, navigation.hostVisible]);
  const active = navigation.tab === tab && navigation.hostVisible;
  return (
    <view className="settings-page embedded-tab-page">
      <scroll-view className="settings-scroll" scroll-y>
        {tab === "voice" ? (
          <VoiceSettings active={active} />
        ) : (
          <ScheduleSettings active={active} />
        )}
      </scroll-view>
    </view>
  );
}

export function App() {
  useObservedFields(() => [
    navigation.page,
    navigation.tab,
    navigation.settingsCategory,
    navigation.devicePickerOpen,
    store.currentDevice.value,
    !!state.player.current_song,
    discover.view,
    discover.cast.active,
    state.confirm,
    state.snackbar,
  ]);
  const [theme, setTheme] = useState(getTheme());
  const [width, setWidth] = useState(390);
  const [height, setHeight] = useState(800);
  const locateSong = useRef<(() => Promise<void>) | null>(null);
  const viewport = useMemo(
    () => ({ width, height, locateSong }),
    [width, height],
  );
  const lyricCache = useMemo(() => new Map<number, LyricLine[]>(), []);
  const measure = () => {
    try {
      lynx
        .createSelectorQuery()
        .select("#miot-app")
        .invoke({
          method: "boundingClientRect",
          success: (rect: any) => {
            if (rect.width > 0) setWidth(rect.width);
            if (rect.height > 0) setHeight(rect.height);
          },
        })
        .exec();
    } catch {}
  };
  useEffect(measure, []);
  useEffect(() => {
    navigation.wideLayout = width >= 600;
  }, [width]);
  useEffect(() => onThemeChange(setTheme), []);
  useEffect(() => {
    const back = installHostBack();
    void store.initialize();
    // 语音/主程序在其他设备发起的播放自动切到该设备，插件首页播放条与新设计同步。
    let activeStopped = false;
    let lastActiveKey = "";
    const checkActiveSpeaker = async () => {
      if (activeStopped || !state.currentAccountId || !state.currentDeviceId) return;
      try {
        const resp = await get<{ active?: any[] }>("/player/active");
        const list = Array.isArray(resp?.active) ? resp.active : [];
        const priority = (value: string) =>
          value === "playing" ? 0 : value === "paused" ? 1 : value === "stopped" ? 2 : 3;
        const item = list
          .filter((entry: any) => entry && entry.account_id && entry.device_id && entry.current_song)
          .sort((a: any, b: any) => priority(a.state) - priority(b.state))[0];
        if (!item) return;
        const key = `${item.account_id}:${item.device_id}`;
        if (key === lastActiveKey) return;
        if (
          item.account_id === state.currentAccountId &&
          item.device_id === state.currentDeviceId
        ) {
          lastActiveKey = key;
          return;
        }
        if (
          item.state === "playing" ||
          item.state === "paused" ||
          !state.player.current_song
        ) {
          lastActiveKey = key;
          await store.selectDevice(item.account_id, item.device_id);
        }
      } catch {
        // 插件未就绪或接口暂不可用时静默重试。
      }
    };
    const activeTimer = setInterval(() => { void checkActiveSpeaker(); }, 2500);
    void checkActiveSpeaker();
    const stopWatch = watch(
      () =>
        [
          navigation.hostVisible &&
            navigation.tab === "settings" &&
            navigation.settingsCategory === "ai",
          navigation.tab,
          state.currentAccountId,
          state.currentDeviceId,
        ] as const,
      ([active]) => setChatVisible(active),
      { immediate: true },
    );
    const lifecycle = onPush((event, raw) => {
      if (event === "lifecycle") {
        const phase = JSON.parse(String(raw)).state;
        if (phase === "resumed") {
          store.setAppVisible(true);
          navigation.hostVisible = true;
        } else if (phase === "paused") {
          store.setAppVisible(false);
          navigation.hostVisible = false;
        }
      }
    });
    return () => {
      activeStopped = true;
      clearInterval(activeTimer);
      stopChatSocket();
      stopWatch();
      lifecycle();
      back();
      store.disposeStore();
    };
  }, []);
  return (
    <ThemeContext.Provider value={theme}>
      <view
        id="miot-app"
        flatten={false}
        bindlayoutchange={(event: any) => {
          const next = event.detail?.width || event.detail?.layout?.width;
          const nextHeight = event.detail?.height;
          if (nextHeight > 0) setHeight(nextHeight);
          if (next > 0) setWidth(next);
          else measure();
        }}
        className={classes([
          "miot-app",
          theme === "dark" && "dark",
          width < 600 && "narrow",
          width >= 600 && "wide",
          width < 960 && "tablet",
          width < 360 && "compact",
          width >= 960 && "wide-display",
          width >= 600 && height < 480 && "short-wide",
        ])}
      >
        <Viewport.Provider value={viewport}>
          <view id="miot-main-content" className="main-shell" flatten={false}>
            {navigation.tab === "play" &&
              discover.view === "home" &&
              navigation.page !== "player" && <PluginPlayTop />}
            {navigation.tab !== "play" &&
              !(navigation.tab === "settings" && navigation.settingsCategory) && (
                <PluginHeader />
              )}
            {!(navigation.tab === "settings" && navigation.settingsCategory) &&
              !(navigation.tab === "play" && discover.view !== "home") && (
                <PluginTabBar />
              )}
            {navigation.tab === "play" && <DiscoverPlay />}
            {navigation.tab === "voice" && <EmbeddedTabPanel tab="voice" />}
            {navigation.tab === "schedule" && (
              <EmbeddedTabPanel tab="schedule" />
            )}
            {navigation.tab === "settings" && <PluginSettings categories={categories} categoryGroups={categoryGroups} />}
          </view>
          {((store.currentDevice.value &&
            (state.player.current_song || discover.cast.active)) ||
            navigation.page === "player") &&
            (navigation.page === "player" || navigation.tab === "play") && (
            <view className="player-slot">
              {navigation.page === "player" ? (
                <Player lyricCache={lyricCache} />
              ) : discover.cast.active ? (
                <CastMiniPlayer />
              ) : (
                <PluginMiniPlayer />
              )}
            </view>
          )}
          {navigation.devicePickerOpen && <DevicePicker />}
        </Viewport.Provider>
        {state.confirm.open && (
          <Modal
            className="confirm-overlay"
            close={() => store.resolveConfirm(false)}
          >
            <text className="section-title">{state.confirm.title}</text>
            <text>{state.confirm.message}</text>
            {state.confirm.checkbox && (
              <view className="row">
                <SlCheckbox
                  modelValue={state.confirm.checkbox.checked}
                  onUpdateModelValue={(value: boolean) => {
                    if (state.confirm.checkbox)
                      state.confirm.checkbox.checked = value;
                  }}
                />
                <text>{state.confirm.checkbox.label}</text>
              </view>
            )}
            <SlButton
              variant="filled"
              label={state.confirm.confirmText}
              onClick={() => store.resolveConfirm(true)}
            />
          </Modal>
        )}
        {state.snackbar && (
          <view
            event-through
            className={classes(["snackbar", state.snackbar.kind])}
          >
            <text>{state.snackbar.text}</text>
          </view>
        )}
      </view>
    </ThemeContext.Provider>
  );
}

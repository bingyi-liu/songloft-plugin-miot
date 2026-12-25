import { useContext, useEffect, useState } from "@lynx-js/react";
import { CompactSettingsContext } from "./ui/theme";
import { SlButton, SlStatusChip, SlIcon } from "./ui/native";
import { consumeBack, navigation } from "./runtime";
import * as store from "./store";
import { useObservedFields, classes } from "./page-state";
import { Viewport } from "./app-shared";

const { state } = store;

export function PluginSettings({
  categories,
  categoryGroups,
}: {
  categories: Array<any>;
  categoryGroups: Array<any>;
}) {
  useObservedFields(() => [
    navigation.settingsCategory,
    navigation.page,
    navigation.tab,
    navigation.hostVisible,
    state.accounts.length,
    store.managedDevices.value.length,
    state.config.conversation_monitor_enabled,
    state.config.scheduled_tasks_enabled,
    state.schedules.length,
    state.configSaving,
    state.configSaveState,
    state.configSaveError,
  ]);
  const { width } = useContext(Viewport),
    wide = width >= 600;
  const current =
    navigation.settingsCategory ||
    (wide && navigation.tab === "settings" ? "device" : "");
  const category = categories.find((item) => item.id === current);
  const [visited, setVisited] = useState<string[]>([]);
  useEffect(() => {
    if (current)
      setVisited((items) =>
        items.includes(current) ? items : [...items, current],
      );
  }, [current]);
  function titleOf(item: any) {
    if (item.id === "device") return "设备与分组";
    if (item.id === "playback") return "播放与兼容";
    if (item.id === "ai") return "AI 对话与记忆";
    if (item.id === "toolbox") return "工具箱与调试";
    return item.title;
  }
  function subtitle(id: string, fallback: string) {
    if (id === "device")
      return state.accounts.length
        ? `${store.managedDevices.value.length} 台音箱 · ${state.accounts.length} 个账号`
        : "添加小米账号与音箱";
    if (id === "playback") return "MP3 转换 · 音量均衡";
    if (id === "ai")
      return state.config.ai_config?.enabled ? "模型已启用" : "未配置模型";
    if (id === "toolbox") return "URL 播放 · TTS · 操作日志";
    return fallback;
  }
  function status(id: string) {
    if (id === "device")
      return state.accounts.length
        ? `${store.managedDevices.value.length} 台`
        : "待配置";
    if (id === "voice")
      return state.config.conversation_monitor_enabled ? "运行中" : "未启用";
    if (id === "schedule")
      return state.config.scheduled_tasks_enabled ? "已启用" : "已暂停";
    return "";
  }
  return (
    <view className="settings-page">
      {(wide || !!category) && (
        <view
          className={classes([
            "page-toolbar",
            "settings-toolbar",
            !wide && category && "settings-toolbar-subpage",
          ])}
        >
          <SlButton
            variant="icon"
            icon="chevron_left"
            title="返回"
            onClick={() => consumeBack()}
          />
          <text className="page-title" text-maxline="1">
            {!wide && category ? titleOf(category) : "智能音箱"}
          </text>
          <text
            className={classes([
              "config-save-status",
              state.configSaveState === "error" && "error",
            ])}
          >
            {state.configSaving
              ? "正在保存…"
              : state.configSaveState === "error"
                ? "有更改未保存"
                : state.configSaveState === "saved"
                  ? "更改已保存"
                  : ""}
          </text>
        </view>
      )}
      {state.configSaveState === "error" && (
        <view className="config-save-error">
          <text>保存失败：{state.configSaveError}</text>
          <SlButton
            label="重试保存"
            disabled={state.configSaving}
            onClick={() => {
              void store.retryConfigSave();
            }}
          />
        </view>
      )}
      <CompactSettingsContext.Provider value={!wide}>
        <view className="settings-layout">
          {(wide || !current) && (
            <view
              className="settings-menu-panel"
              style={{ display: wide || !current ? "flex" : "none" }}
            >
              <scroll-view className="settings-menu" scroll-y>
                {categoryGroups.map((group) => (
                  <view className="settings-menu-section" key={group[0].id}>
                    <text className="settings-menu-group-label">
                      {group[0].id === "device" ? "设备与播放" : "AI 与工具"}
                    </text>
                    <view className="settings-menu-group">
                    {group.map((item) => (
                      <view
                        key={item.id}
                        className={classes([
                          "category",
                          current === item.id && "selected",
                        ])}
                        bindtap={() => {
                          navigation.settingsCategory = item.id;
                        }}
                      >
                        <view className={`settings-nav-icon settings-nav-icon--${item.id}`}>
                          <SlIcon name={item.icon} color="primary" />
                        </view>
                        <view className="settings-nav-content">
                          <view className="settings-nav-copy">
                            <text className="settings-nav-title">
                              {titleOf(item)}
                            </text>
                            <text
                              className="settings-nav-subtitle"
                              text-maxline="1"
                            >
                              {subtitle(item.id, item.description)}
                            </text>
                          </view>
                          {wide && status(item.id) && (
                            <SlStatusChip
                              label={status(item.id)}
                              tone={
                                item.id === "device" && !state.accounts.length
                                  ? "warning"
                                  : "neutral"
                              }
                            />
                          )}
                          <view className="category-chevron">
                            <SlIcon name="chevron_right" color="muted" />
                          </view>
                        </view>
                      </view>
                    ))}
                    </view>
                  </view>
                ))}
              </scroll-view>
            </view>
          )}
          <view
            flatten={false}
            className="settings-detail"
            style={{ display: wide || current ? "flex" : "none" }}
          >
            {categories
              .filter((item) => visited.includes(item.id))
              .map((item) => (
                <view
                  key={item.id}
                  flatten={false}
                  className="settings-panel"
                  style={{
                    display: current === item.id ? "flex" : "none",
                    visibility: current === item.id ? "visible" : "hidden",
                  }}
                >
                  <scroll-view className="settings-scroll" scroll-y>
                    {wide && (
                      <view className="settings-header">
                        <text className="settings-title">{item.title}</text>
                        <text className="settings-description">
                          {subtitle(item.id, item.description)}
                        </text>
                      </view>
                    )}
                    <item.component
                      active={current === item.id && navigation.hostVisible}
                    />
                  </scroll-view>
                </view>
              ))}
          </view>
        </view>
      </CompactSettingsContext.Provider>
    </view>
  );
}

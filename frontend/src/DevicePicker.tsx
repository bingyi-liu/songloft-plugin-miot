import { useContext, useState } from "@lynx-js/react";
import * as store from "./store";
import { SlButton, SlIcon, SlInput } from "./ui/native";
import { useObservedFields, classes } from "./page-state";
import { navigation } from "./runtime";
import { Viewport, Modal, run, useAnchoredPanel } from "./app-shared";

const { state } = store;

export function DevicePicker() {
  const { width, height } = useContext(Viewport);
  useObservedFields(() => [
    store.managedAccounts.value,
    state.accounts.length,
    state.currentAccountId,
    state.currentDeviceId,
  ]);
  const [search, setSearch] = useState("");
  const accounts = store.managedAccounts.value;
  const allDevices = accounts.flatMap((account) =>
    account.devices.map((device) => ({ account, device })),
  );
  const count = allDevices.length;
  const searchable = count > 8;
  const keyword = search.trim().toLowerCase();
  const devices = keyword
    ? allDevices.filter(({ account, device }) =>
        `${account.account_name || account.account_id} ${store.deviceName(device)}`
          .toLowerCase()
          .includes(keyword),
      )
    : allDevices;
  const panelWidth = Math.min(280, Math.max(220, width - 16));
  const rowsHeight = Math.max(56, devices.length * 58 + (count ? 0 : 56));
  const panelHeight = Math.min(
    height - 96,
    Math.max(120, 52 + (searchable ? 52 : 0) + rowsHeight + 8),
  );
  const position = useAnchoredPanel(
    "plugin-device-chip",
    panelWidth,
    panelHeight,
    "end",
  );
  if (!position) return null;
  const close = () => {
    navigation.devicePickerOpen = false;
  };
  const openManage = () => {
    navigation.devicePickerOpen = false;
    navigation.tab = "settings";
    navigation.settingsCategory = "device";
  };
  return (
    <Modal
      className="device-picker-overlay anchored-device-picker"
      captureTarget="miot-main-content"
      cardStyle={position}
      close={close}
      showClose={false}
    >
      <view className="device-picker-head">
        <text className="device-picker-title">切换设备</text>
        <SlButton
          className="device-picker-close"
          variant="icon"
          icon="close"
          title="关闭"
          onClick={close}
        />
      </view>
      {searchable && (
        <view className="device-picker-search">
          <SlInput
            modelValue={search}
            onUpdateModelValue={setSearch}
            placeholder="搜索设备或账号"
            aria-label="搜索播放设备"
          />
        </view>
      )}
      <scroll-view className="device-picker-options" scroll-y>
        {devices.map(({ account, device }) => {
          const selected =
            state.currentDeviceId === store.deviceId(device) &&
            state.currentAccountId === account.account_id;
          return (
            <view
              key={`${account.account_id}:${store.deviceId(device)}`}
              className={classes([
                "device-picker-row",
                selected && "device-picker-row--selected",
              ])}
              bindtap={() =>
                run(async () => {
                  await store.selectDevice(
                    account.account_id,
                    store.deviceId(device),
                  );
                  navigation.devicePickerOpen = false;
                })
              }
              accessibility-element={true}
              accessibility-label={store.deviceName(device)}
            >
              <view className="device-picker-icon">
                <SlIcon name="speaker" size={18} color="#ffffff" />
              </view>
              <view className="device-picker-copy">
                <text className="device-picker-name" text-maxline="1">
                  {store.deviceName(device)}
                </text>
                <text className="device-picker-sub" text-maxline="1">
                  {account.account_name || account.account_id}
                </text>
              </view>
              {selected && (
                <view className="device-picker-check">
                  <SlIcon name="check" size={14} color="#ffffff" />
                </view>
              )}
            </view>
          );
        })}
        {!count && (
          <view
            className="device-picker-row"
            bindtap={openManage}
            accessibility-element={true}
            accessibility-label={
              state.accounts.length ? "管理播放设备" : "添加账号与设备"
            }
          >
            <view className="device-picker-icon device-picker-icon--manage">
              <SlIcon name="settings" size={18} color="#ffffff" />
            </view>
            <view className="device-picker-copy">
              <text className="device-picker-name" text-maxline="1">
                {state.accounts.length ? "管理播放设备" : "添加账号与设备"}
              </text>
              <text className="device-picker-sub" text-maxline="1">
                前往设备与分组设置
              </text>
            </view>
            <SlIcon name="chevron_right" size={16} color="muted" />
          </view>
        )}
        {!!count && !devices.length && (
          <text className="device-picker-empty">没有匹配的设备</text>
        )}
      </scroll-view>
    </Modal>
  );
}

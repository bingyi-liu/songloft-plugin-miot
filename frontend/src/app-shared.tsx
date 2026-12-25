import {
  createContext,
  useContext,
  useEffect,
  useState,
} from "@lynx-js/react";
import { messageOf } from "./api";
import { useObservedFields, classes } from "./page-state";
import { SlButton, SlIcon } from "./ui/native";
import { Overlay } from "./ui/Overlay";
import { PopupMaterial } from "./ui/PopupMaterial";
import { measurePopover, placePopover } from "./ui/position";
import { notify, state } from "./store";

export const Viewport = createContext({
  locateSong: { current: null } as { current: (() => Promise<void>) | null },
  width: 390,
  height: 800,
});

export const run = (operation: () => Promise<unknown>) => {
  void operation().catch((error) => notify(messageOf(error), "error"));
};
export const target = () => ({
  account_id: state.currentAccountId,
  device_id: state.currentDeviceId,
});

export function duration(seconds = 0) {
  return `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;
}
export function Modal({
  children,
  close,
  className,
  cardStyle,
  captureTarget,
  showClose = true,
}: any) {
  return (
    <Overlay>
      <view
        flatten={false}
        className={classes(["modal-mask", className])}
        catchtap={close}
      >
        <view
          flatten={false}
          className={classes(["modal-card", captureTarget && "popup-glass"])}
          style={cardStyle}
          catchtap={() => {}}
        >
          {captureTarget && <PopupMaterial captureTarget={captureTarget} />}
          {children}
          {showClose && <SlButton label="关闭" onClick={close} />}
        </view>
      </view>
    </Overlay>
  );
}
const menuRowHeight = 44;
const popupInsets = 18; // 8px vertical padding and a 1px border on both sides.

export type MenuItem = {
  label: string;
  icon?: string;
  selected?: boolean;
  danger?: boolean;
  action: () => void;
};

export function useAnchoredPanel(
  anchor: string | null,
  panelWidth: number,
  panelHeight: number,
  align: "end" | "center" = "end",
) {
  const { width, height } = useContext(Viewport);
  const [placement, setPlacement] = useState<{
    key: string;
    style: ReturnType<typeof placePopover>;
  } | null>(null);
  const key = JSON.stringify([
    anchor,
    width,
    height,
    panelWidth,
    panelHeight,
    align,
  ]);
  useEffect(() => {
    if (!anchor) {
      setPlacement(null);
      return;
    }
    let active = true;
    void measurePopover("#" + anchor, panelWidth, panelHeight, align)
      .catch(() =>
        placePopover(
          { left: 0, top: 0, width, height },
          {
            left: width - 56,
            top: Math.max(0, height - 56),
            width: 40,
            height: 40,
          },
          panelWidth,
          panelHeight,
          align,
        ),
      )
      .then((style) => {
        if (active) setPlacement({ key, style });
      });
    return () => {
      active = false;
    };
  }, [key]);
  return placement?.key === key ? placement.style : null;
}

export function PopupMenu({
  anchor,
  panelWidth,
  items,
  className,
  captureTarget,
  close,
}: {
  anchor: string;
  panelWidth: number;
  items: MenuItem[];
  className?: string;
  captureTarget: string;
  close: () => void;
}) {
  const position = useAnchoredPanel(
    anchor,
    panelWidth,
    popupInsets + menuRowHeight * items.length,
  );
  if (!position) return null;
  return (
    <Modal
      className={classes(["popup-menu", className])}
      captureTarget={captureTarget}
      cardStyle={position}
      close={close}
      showClose={false}
    >
      <scroll-view
        className="popup-menu-scroll"
        style={{
          height: `${Math.max(1, parseFloat(position.height) - popupInsets)}px`,
        }}
        scroll-y
      >
        {items.map((item) => (
          <SlButton
            key={item.label}
            variant="text"
            title={item.label}
            className={classes([
              "popup-menu-item",
              item.selected && "popup-menu-selected",
              item.danger && "popup-menu-danger",
            ])}
            onClick={item.action}
          >
            {item.icon && <SlIcon name={item.icon} color="muted" size={18} />}
            <text className="popup-menu-label" text-maxline="1">
              {item.label}
            </text>
            {item.selected && <SlIcon name="check" size={18} />}
          </SlButton>
        ))}
      </scroll-view>
    </Modal>
  );
}


export interface ActiveSession {
  id: string;
  name: string;
  subtitle?: string;
  menuItemIndex?: number;
  windowIndex?: number;
  source: "window-menu" | "window" | "socket";
}

export type SlotSettings = {
  slotMode?: "auto" | "manual";
  slotNumber?: number;
  hideEmptyLabel?: boolean;
  hidePinnedOnSameScreen?: boolean;
  emptyAction?: "connection-center" | "none";
  longPressAction?: "cycle-monitor" | "close-session" | "none";
};

export interface SavedBookmark {
  id: string;
  name: string;
  host?: string;
  username?: string;
  matchIndex: number; // 1-based index among duplicate-named bookmarks
}

export type PinnedDeviceSettings = {
  bookmarkId?: string;
  deviceName?: string;
  username?: string;
  matchIndex?: number;
  customLabel?: string;
  longPressAction?: "cycle-monitor" | "close-session" | "none";
};

export type DialSettings = {
  pressAction?: "focus" | "connection-center";
  longPressAction?: "close-session" | "none";
};

export type NeoInfobarSettings = {
  showDeviceNames?: boolean;
};

export interface CycleMonitorResult {
  moved: boolean;
  displayName?: string;
  reason?: string;
}

export type CountSettings = {
  pressAction?: "connection-center" | "refresh";
};

export type GlobalSettings = {
  pollIntervalMs?: number;
};

export const DEFAULT_POLL_INTERVAL_MS = 2000;
export const MIN_POLL_INTERVAL_MS = 1000;
export const MAX_POLL_INTERVAL_MS = 30000;

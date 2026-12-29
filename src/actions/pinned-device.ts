import streamDeck, {
  action,
  type DidReceiveSettingsEvent,
  type KeyAction,
  type KeyDownEvent,
  type KeyUpEvent,
  type PropertyInspectorDidAppearEvent,
  type SendToPluginEvent,
  SingletonAction,
  type WillAppearEvent,
  type WillDisappearEvent,
} from "@elgato/streamdeck";
import {
  renderClosingSessionSvg,
  renderConnectingSvg,
  renderMonitorMovedSvg,
  renderMovingMonitorSvg,
  renderPinnedDeviceSvg,
} from "../rendering/key-svg.js";
import {
  closeSession,
  connectSavedDevice,
  cycleSessionMonitor,
  focusSession,
  listSavedBookmarks,
  openConnectionCenter,
} from "../services/session-detector.js";
import { sessionManager } from "../services/session-manager.js";
import type { ActiveSession, PinnedDeviceSettings } from "../types.js";

const LONG_PRESS_MS = 500;
const FEEDBACK_DURATION_MS = 1400;

interface PinnedInstance {
  action: KeyAction<PinnedDeviceSettings>;
  deviceId: string;
  settings: PinnedDeviceSettings;
  matchedSession?: ActiveSession;
  lastRenderKey?: string;
  longPressTimer?: NodeJS.Timeout;
  longPressTriggered?: boolean;
  feedbackTimer?: NodeJS.Timeout;
  refreshTimer?: NodeJS.Timeout;
  isShowingFeedback?: boolean;
}

@action({ UUID: "com.wdz.rdp-deck.pinned-device" })
export class PinnedDeviceAction extends SingletonAction<PinnedDeviceSettings> {
  private readonly instances = new Map<string, PinnedInstance>();
  private readonly lastDisplayBySession = new Map<string, string>();
  private isMovingMonitor = false;
  private unsubscribe: (() => void) | null = null;

  override async onWillAppear(ev: WillAppearEvent<PinnedDeviceSettings>): Promise<void> {
    if (!ev.action.isKey()) return;

    const settings = ev.payload.settings ?? {};
    this.instances.set(ev.action.id, {
      action: ev.action,
      deviceId: ev.action.device.id,
      settings,
    });

    if (settings.deviceName?.trim()) {
      sessionManager.setPinnedDeviceOnScreen(ev.action.device.id, ev.action.id, settings.deviceName);
    }

    if (!this.unsubscribe) {
      this.unsubscribe = sessionManager.subscribe((sessions) => {
        void this.renderAll(sessions);
      });
    }

    await this.renderAll(sessionManager.getSessions());
  }

  override onWillDisappear(ev: WillDisappearEvent<PinnedDeviceSettings>): void {
    const inst = this.instances.get(ev.action.id);
    if (inst) {
      this.clearTimers(inst);
      sessionManager.removePinnedDeviceOnScreen(inst.deviceId, ev.action.id);
    }
    this.instances.delete(ev.action.id);

    if (this.instances.size === 0 && this.unsubscribe) {
      this.unsubscribe();
      this.unsubscribe = null;
    }
  }

  override async onDidReceiveSettings(ev: DidReceiveSettingsEvent<PinnedDeviceSettings>): Promise<void> {
    const inst = this.instances.get(ev.action.id);
    if (!inst) return;
    inst.settings = ev.payload.settings ?? {};
    inst.lastRenderKey = undefined;
    if (inst.settings.deviceName?.trim()) {
      sessionManager.setPinnedDeviceOnScreen(inst.deviceId, ev.action.id, inst.settings.deviceName);
    } else {
      sessionManager.removePinnedDeviceOnScreen(inst.deviceId, ev.action.id);
    }
    await this.renderAll(sessionManager.getSessions());
  }

  override async onPropertyInspectorDidAppear(
    _ev: PropertyInspectorDidAppearEvent<PinnedDeviceSettings>,
  ): Promise<void> {
    await this.pushBookmarksToPI(false);
  }

  override async onSendToPlugin(
    ev: SendToPluginEvent<{ event?: string; refresh?: boolean }, PinnedDeviceSettings>,
  ): Promise<void> {
    if (ev.payload?.event === "getBookmarks") {
      await this.pushBookmarksToPI(Boolean(ev.payload.refresh));
    }
  }

  override async onKeyDown(ev: KeyDownEvent<PinnedDeviceSettings>): Promise<void> {
    if (!ev.action.isKey()) return;

    const inst = this.instances.get(ev.action.id);
    if (!inst) return;

    if (inst.longPressTimer) {
      clearTimeout(inst.longPressTimer);
      inst.longPressTimer = undefined;
    }
    inst.longPressTriggered = false;

    const deviceName = inst.settings.deviceName?.trim();
    if (!deviceName) {
      try {
        await openConnectionCenter();
      } catch (err) {
        streamDeck.logger.error("Failed to open Connection Center:", err);
        await ev.action.showAlert();
      }
      return;
    }

    const matched = inst.matchedSession;
    if (!matched) {
      await this.connectPinned(inst, deviceName);
      return;
    }

    const longPressAction = inst.settings.longPressAction ?? "cycle-monitor";
    if (longPressAction === "none") {
      await this.focusMatched(ev.action, matched);
      return;
    }

    const targetSession = matched;
    inst.longPressTimer = setTimeout(() => {
      inst.longPressTimer = undefined;
      inst.longPressTriggered = true;
      if (longPressAction === "close-session") {
        void this.handleLongPressClose(inst, targetSession);
      } else {
        void this.handleLongPressMove(inst, targetSession);
      }
    }, LONG_PRESS_MS);
  }

  override async onKeyUp(ev: KeyUpEvent<PinnedDeviceSettings>): Promise<void> {
    if (!ev.action.isKey()) return;

    const inst = this.instances.get(ev.action.id);
    if (!inst) return;

    if (inst.longPressTimer) {
      clearTimeout(inst.longPressTimer);
      inst.longPressTimer = undefined;
    }

    if (inst.longPressTriggered) {
      inst.longPressTriggered = false;
      return;
    }

    const longPressAction = inst.settings.longPressAction ?? "cycle-monitor";
    if (longPressAction === "none") {
      return;
    }

    const matched = inst.matchedSession;
    if (!matched) {
      return;
    }

    await this.focusMatched(ev.action, matched);
  }

  private async pushBookmarksToPI(forceRefresh: boolean): Promise<void> {
    try {
      const bookmarks = await listSavedBookmarks(forceRefresh);
      await streamDeck.ui.sendToPropertyInspector({
        event: "bookmarks",
        bookmarks: bookmarks.map((b) => ({
          id: b.id,
          name: b.name,
          host: b.host ?? null,
          username: b.username ?? null,
          matchIndex: b.matchIndex,
        })),
      });
    } catch (err) {
      streamDeck.logger.error("Failed to load saved Windows App bookmarks:", err);
      await streamDeck.ui.sendToPropertyInspector({
        event: "bookmarks",
        bookmarks: [],
        error: "Unable to read Windows App bookmarks.",
      });
    }
  }

  private async connectPinned(inst: PinnedInstance, deviceName: string): Promise<void> {
    if (inst.feedbackTimer) {
      clearTimeout(inst.feedbackTimer);
      inst.feedbackTimer = undefined;
    }

    const displayLabel = inst.settings.customLabel?.trim() || deviceName;
    const matchIndex = Math.max(1, Math.floor(Number(inst.settings.matchIndex) || 1));

    inst.isShowingFeedback = true;
    try {
      await inst.action.setTitle("");
      await inst.action.setImage(renderConnectingSvg(displayLabel));
    } catch {
    }

    try {
      const username = inst.settings.username?.trim() || undefined;
      await connectSavedDevice(deviceName, matchIndex, username);
      await inst.action.showOk();

      if (inst.refreshTimer) {
        clearTimeout(inst.refreshTimer);
      }
      inst.refreshTimer = setTimeout(() => {
        inst.refreshTimer = undefined;
        void sessionManager.refreshNow();
      }, 1200);
    } catch (err) {
      streamDeck.logger.error(`Failed to connect pinned device "${deviceName}":`, err);
      await inst.action.showAlert();
    } finally {
      inst.isShowingFeedback = false;
      inst.lastRenderKey = undefined;
      if (this.instances.has(inst.action.id)) {
        await this.renderAll(sessionManager.getSessions());
      }
    }
  }

  private async focusMatched(
    keyAction: KeyAction<PinnedDeviceSettings>,
    session: ActiveSession,
  ): Promise<void> {
    try {
      await focusSession(session);
      await keyAction.showOk();
    } catch (err) {
      streamDeck.logger.error(`Failed to focus pinned device "${session.name}":`, err);
      await keyAction.showAlert();
    }
  }

  private async handleLongPressMove(inst: PinnedInstance, session: ActiveSession): Promise<void> {
    if (this.isMovingMonitor) {
      return;
    }

    this.isMovingMonitor = true;
    if (inst.feedbackTimer) {
      clearTimeout(inst.feedbackTimer);
      inst.feedbackTimer = undefined;
    }

    inst.isShowingFeedback = true;
    try {
      await inst.action.setTitle("");
      await inst.action.setImage(renderMovingMonitorSvg(session.name));
    } catch {
    }

    try {
      const lastDisplay = this.lastDisplayBySession.get(session.name);
      const result = await cycleSessionMonitor(session, lastDisplay);

      if (result.moved && result.displayName) {
        this.lastDisplayBySession.set(session.name, result.displayName);
        await this.showMovedFeedback(inst, session.name, result.displayName);
      } else {
        streamDeck.logger.warn(
          `Could not move "${session.name}" to next monitor (reason: ${result.reason ?? "unknown"}).`,
        );
        inst.isShowingFeedback = false;
        inst.lastRenderKey = undefined;
        await this.renderAll(sessionManager.getSessions());
        await inst.action.showAlert();
      }
    } catch (err) {
      streamDeck.logger.error(`Failed to move session "${session.name}" to next monitor:`, err);
      inst.isShowingFeedback = false;
      inst.lastRenderKey = undefined;
      await this.renderAll(sessionManager.getSessions());
      await inst.action.showAlert();
    } finally {
      this.isMovingMonitor = false;
    }
  }

  private async handleLongPressClose(inst: PinnedInstance, session: ActiveSession): Promise<void> {
    if (inst.feedbackTimer) {
      clearTimeout(inst.feedbackTimer);
      inst.feedbackTimer = undefined;
    }

    inst.isShowingFeedback = true;
    try {
      await inst.action.setTitle("");
      await inst.action.setImage(renderClosingSessionSvg(session.name));
    } catch {
    }

    try {
      const closed = await closeSession(session);
      if (closed) {
        await inst.action.showOk();
        if (inst.refreshTimer) clearTimeout(inst.refreshTimer);
        inst.refreshTimer = setTimeout(() => {
          inst.refreshTimer = undefined;
          void sessionManager.refreshNow();
        }, 700);
      } else {
        await inst.action.showAlert();
      }
    } catch (err) {
      streamDeck.logger.error(`Failed to close pinned session "${session.name}":`, err);
      await inst.action.showAlert();
    } finally {
      inst.isShowingFeedback = false;
      inst.lastRenderKey = undefined;
      if (this.instances.has(inst.action.id)) {
        await this.renderAll(sessionManager.getSessions());
      }
    }
  }

  private async showMovedFeedback(
    inst: PinnedInstance,
    sessionName: string,
    displayName: string,
  ): Promise<void> {
    if (inst.feedbackTimer) {
      clearTimeout(inst.feedbackTimer);
      inst.feedbackTimer = undefined;
    }

    inst.isShowingFeedback = true;
    const feedbackImage = renderMonitorMovedSvg(sessionName, displayName);
    try {
      await inst.action.setTitle("");
      await inst.action.setImage(feedbackImage);
    } catch (err) {
      streamDeck.logger.error("Failed to render monitor-moved feedback:", err);
      inst.isShowingFeedback = false;
      return;
    }

    inst.feedbackTimer = setTimeout(() => {
      inst.feedbackTimer = undefined;
      inst.isShowingFeedback = false;
      inst.lastRenderKey = undefined;
      if (this.instances.has(inst.action.id)) {
        void this.renderAll(sessionManager.getSessions());
      }
    }, FEEDBACK_DURATION_MS);
  }

  private clearTimers(inst: PinnedInstance): void {
    if (inst.longPressTimer) {
      clearTimeout(inst.longPressTimer);
      inst.longPressTimer = undefined;
    }
    if (inst.feedbackTimer) {
      clearTimeout(inst.feedbackTimer);
      inst.feedbackTimer = undefined;
    }
    if (inst.refreshTimer) {
      clearTimeout(inst.refreshTimer);
      inst.refreshTimer = undefined;
    }
    inst.isShowingFeedback = false;
    inst.longPressTriggered = false;
  }

  private matchSession(deviceName: string, sessions: ActiveSession[]): ActiveSession | undefined {
    const exact = sessions.find((s) => s.name === deviceName);
    if (exact) return exact;
    const lower = deviceName.toLowerCase();
    return sessions.find((s) => s.name.toLowerCase() === lower);
  }

  private async renderAll(sessions: ActiveSession[]): Promise<void> {
    await Promise.all(
      [...this.instances.values()].map((inst) => this.applyRender(inst, sessions)),
    );
  }

  private async applyRender(inst: PinnedInstance, sessions: ActiveSession[]): Promise<void> {
    const deviceName = inst.settings.deviceName?.trim() || "";
    const isConfigured = deviceName.length > 0;
    const matched = isConfigured ? this.matchSession(deviceName, sessions) : undefined;
    inst.matchedSession = matched;

    if (inst.isShowingFeedback) {
      return;
    }

    const label = inst.settings.customLabel?.trim() || deviceName;
    const subtitle = inst.settings.username?.trim() || matched?.subtitle;
    const isConnected = Boolean(matched);
    const renderKey = isConfigured
      ? `${isConnected ? "on" : "off"}|${label}|${subtitle ?? ""}|${matched?.id ?? ""}`
      : "unconfigured";

    if (inst.lastRenderKey === renderKey) {
      return;
    }

    inst.lastRenderKey = renderKey;
    const image = renderPinnedDeviceSvg({
      label,
      subtitle,
      isConnected,
      isConfigured,
    });

    try {
      await inst.action.setTitle("");
      await inst.action.setImage(image);
    } catch (err) {
      streamDeck.logger.error("Failed to update pinned device key image:", err);
      inst.lastRenderKey = undefined;
    }
  }
}

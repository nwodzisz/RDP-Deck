import streamDeck, {
  action,
  type DidReceiveSettingsEvent,
  type KeyAction,
  type KeyDownEvent,
  type KeyUpEvent,
  SingletonAction,
  type WillAppearEvent,
  type WillDisappearEvent,
} from "@elgato/streamdeck";
import {
  renderClosingSessionSvg,
  renderMonitorMovedSvg,
  renderMovingMonitorSvg,
  renderSessionSlotSvg,
} from "../rendering/key-svg.js";
import {
  closeSession,
  cycleSessionMonitor,
  focusSession,
  openConnectionCenter,
} from "../services/session-detector.js";
import { sessionManager } from "../services/session-manager.js";
import type { ActiveSession, SlotSettings } from "../types.js";

const LONG_PRESS_MS = 500;
const FEEDBACK_DURATION_MS = 1400;

interface SlotInstance {
  action: KeyAction<SlotSettings>;
  deviceId: string;
  row: number;
  column: number;
  settings: SlotSettings;
  assignedSession?: ActiveSession;
  lastRenderKey?: string;
  longPressTimer?: NodeJS.Timeout;
  longPressTriggered?: boolean;
  feedbackTimer?: NodeJS.Timeout;
  refreshTimer?: NodeJS.Timeout;
  isShowingFeedback?: boolean;
}

@action({ UUID: "com.wdz.rdp-deck.session-slot" })
export class SessionSlotAction extends SingletonAction<SlotSettings> {
  private readonly instances = new Map<string, SlotInstance>();
  private readonly lastDisplayBySession = new Map<string, string>();
  private isMovingMonitor = false;
  private unsubscribe: (() => void) | null = null;

  override async onWillAppear(ev: WillAppearEvent<SlotSettings>): Promise<void> {
    if (!ev.action.isKey()) return;

    const coords = ev.action.coordinates;
    this.instances.set(ev.action.id, {
      action: ev.action,
      deviceId: ev.action.device.id,
      row: coords?.row ?? 0,
      column: coords?.column ?? 0,
      settings: ev.payload.settings ?? {},
    });

    if (!this.unsubscribe) {
      this.unsubscribe = sessionManager.subscribe((sessions) => {
        void this.renderAll(sessions);
      });
    }

    await this.renderAll(sessionManager.getSessions());
  }

  override onWillDisappear(ev: WillDisappearEvent<SlotSettings>): void {
    const inst = this.instances.get(ev.action.id);
    if (inst) {
      this.clearTimers(inst);
    }
    this.instances.delete(ev.action.id);

    if (this.instances.size === 0 && this.unsubscribe) {
      this.unsubscribe();
      this.unsubscribe = null;
      return;
    }

    void this.renderAll(sessionManager.getSessions());
  }

  override async onDidReceiveSettings(ev: DidReceiveSettingsEvent<SlotSettings>): Promise<void> {
    const inst = this.instances.get(ev.action.id);
    if (!inst) return;
    inst.settings = ev.payload.settings ?? {};
    await this.renderAll(sessionManager.getSessions());
  }

  override async onKeyDown(ev: KeyDownEvent<SlotSettings>): Promise<void> {
    if (!ev.action.isKey()) return;

    const inst = this.instances.get(ev.action.id);
    if (!inst) return;

    if (inst.longPressTimer) {
      clearTimeout(inst.longPressTimer);
      inst.longPressTimer = undefined;
    }
    inst.longPressTriggered = false;

    const assigned = inst.assignedSession;
    if (!assigned) {
      const emptyAction = ev.payload.settings?.emptyAction ?? "connection-center";
      if (emptyAction === "connection-center") {
        try {
          await openConnectionCenter();
        } catch (err) {
          streamDeck.logger.error("Failed to open Connection Center:", err);
          await ev.action.showAlert();
        }
      }
      return;
    }

    const longPressAction = ev.payload.settings?.longPressAction ?? "cycle-monitor";
    if (longPressAction === "none") {
      await this.focusAssigned(ev.action, assigned);
      return;
    }

    const targetSession = assigned;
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

  override async onKeyUp(ev: KeyUpEvent<SlotSettings>): Promise<void> {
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

    const longPressAction = ev.payload.settings?.longPressAction ?? "cycle-monitor";
    if (longPressAction === "none") {
      return;
    }

    const assigned = inst.assignedSession;
    if (!assigned) {
      return;
    }

    await this.focusAssigned(ev.action, assigned);
  }

  private async focusAssigned(keyAction: KeyAction<SlotSettings>, session: ActiveSession): Promise<void> {
    try {
      await focusSession(session);
      await keyAction.showOk();
    } catch (err) {
      streamDeck.logger.error(`Failed to focus session "${session.name}":`, err);
      await keyAction.showAlert();
    }
  }

  private async handleLongPressMove(inst: SlotInstance, session: ActiveSession): Promise<void> {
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

  private async handleLongPressClose(inst: SlotInstance, session: ActiveSession): Promise<void> {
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
      streamDeck.logger.error(`Failed to close session "${session.name}":`, err);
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
    inst: SlotInstance,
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

  private clearTimers(inst: SlotInstance): void {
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

  private async renderAll(sessions: ActiveSession[]): Promise<void> {
    const autoByDevice = new Map<string, SlotInstance[]>();
    const manualSlots: SlotInstance[] = [];

    for (const inst of this.instances.values()) {
      if (inst.settings.slotMode === "manual") {
        manualSlots.push(inst);
      } else {
        const list = autoByDevice.get(inst.deviceId);
        if (list) {
          list.push(inst);
        } else {
          autoByDevice.set(inst.deviceId, [inst]);
        }
      }
    }

    const updates: Array<Promise<void>> = [];

    for (const group of autoByDevice.values()) {
      group.sort((a, b) => {
        if (a.row !== b.row) return a.row - b.row;
        if (a.column !== b.column) return a.column - b.column;
        return a.action.id.localeCompare(b.action.id);
      });

      const deviceId = group[0].deviceId;
      const pinnedNames = sessionManager.getPinnedDeviceNamesOnScreen(deviceId);
      const filteredSessions =
        pinnedNames.size > 0
          ? sessions.filter((s) => !pinnedNames.has(s.name.toLowerCase()))
          : sessions;

      let autoIdx = 0;
      for (const inst of group) {
        const hidePinned = inst.settings.hidePinnedOnSameScreen !== false;
        const pool = hidePinned ? filteredSessions : sessions;
        updates.push(this.applySlotRender(inst, pool[autoIdx], autoIdx));
        autoIdx++;
      }
    }

    for (const inst of manualSlots) {
      const slotNum = Math.max(1, Math.floor(Number(inst.settings.slotNumber) || 1));
      const idx = slotNum - 1;
      const hidePinned = inst.settings.hidePinnedOnSameScreen !== false;
      const pinnedNames = hidePinned
        ? sessionManager.getPinnedDeviceNamesOnScreen(inst.deviceId)
        : new Set<string>();
      const pool =
        pinnedNames.size > 0
          ? sessions.filter((s) => !pinnedNames.has(s.name.toLowerCase()))
          : sessions;
      updates.push(this.applySlotRender(inst, pool[idx], idx));
    }

    await Promise.all(updates);
  }

  private async applySlotRender(
    inst: SlotInstance,
    session: ActiveSession | undefined,
    slotIndex: number,
  ): Promise<void> {
    inst.assignedSession = session;

    if (inst.isShowingFeedback) {
      return;
    }

    const hideEmptyLabel = Boolean(inst.settings.hideEmptyLabel);
    const renderKey = session
      ? `on|${slotIndex}|${session.id}|${session.name}|${session.subtitle ?? ""}`
      : `off|${slotIndex}|${hideEmptyLabel}`;

    if (inst.lastRenderKey === renderKey) {
      return;
    }

    inst.lastRenderKey = renderKey;
    const image = renderSessionSlotSvg(session, slotIndex, { hideEmptyLabel });

    try {
      await inst.action.setTitle("");
      await inst.action.setImage(image);
    } catch (err) {
      streamDeck.logger.error(`Failed to update slot ${slotIndex + 1} image:`, err);
      inst.lastRenderKey = undefined;
    }
  }
}

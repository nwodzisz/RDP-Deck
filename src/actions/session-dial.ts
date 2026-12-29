import streamDeck, {
  action,
  type DialAction,
  type DialDownEvent,
  type DialRotateEvent,
  type DidReceiveSettingsEvent,
  SingletonAction,
  type TouchTapEvent,
  type WillAppearEvent,
  type WillDisappearEvent,
} from "@elgato/streamdeck";
import { renderDialIconSvg } from "../rendering/key-svg.js";
import {
  closeSession,
  cycleSessionMonitor,
  focusSession,
  openConnectionCenter,
} from "../services/session-detector.js";
import { sessionManager } from "../services/session-manager.js";
import type { ActiveSession, DialSettings } from "../types.js";

interface DialInstance {
  action: DialAction<DialSettings>;
  selectedIndex: number;
  feedbackTimer?: NodeJS.Timeout;
  refreshTimer?: NodeJS.Timeout;
  isShowingFeedback?: boolean;
}

@action({ UUID: "com.wdz.rdp-deck.session-dial" })
export class SessionDialAction extends SingletonAction<DialSettings> {
  private readonly instances = new Map<string, DialInstance>();
  private unsubscribe: (() => void) | null = null;
  private isBusy = false;

  override async onWillAppear(ev: WillAppearEvent<DialSettings>): Promise<void> {
    if (!ev.action.isDial()) return;

    const inst: DialInstance = {
      action: ev.action,
      selectedIndex: 0,
    };
    this.instances.set(ev.action.id, inst);

    if (!this.unsubscribe) {
      this.unsubscribe = sessionManager.subscribe((sessions) => {
        void this.renderAll(sessions);
      });
    }

    await this.updateTriggerDescription(ev.action, ev.payload.settings);
    await this.renderInstance(inst, sessionManager.getSessions());
  }

  override async onDidReceiveSettings(ev: DidReceiveSettingsEvent<DialSettings>): Promise<void> {
    if (!ev.action.isDial()) return;
    await this.updateTriggerDescription(ev.action, ev.payload.settings);
  }

  override onWillDisappear(ev: WillDisappearEvent<DialSettings>): void {
    const inst = this.instances.get(ev.action.id);
    if (inst) {
      if (inst.feedbackTimer) clearTimeout(inst.feedbackTimer);
      if (inst.refreshTimer) clearTimeout(inst.refreshTimer);
    }
    this.instances.delete(ev.action.id);

    if (this.instances.size === 0 && this.unsubscribe) {
      this.unsubscribe();
      this.unsubscribe = null;
    }
  }

  override async onDialRotate(ev: DialRotateEvent<DialSettings>): Promise<void> {
    const inst = this.instances.get(ev.action.id);
    if (!inst) return;

    const sessions = sessionManager.getSessions();
    if (sessions.length === 0) return;

    const len = sessions.length;
    inst.selectedIndex = (((inst.selectedIndex + ev.payload.ticks) % len) + len) % len;
    inst.isShowingFeedback = false;
    await this.renderInstance(inst, sessions);
  }

  override async onDialDown(ev: DialDownEvent<DialSettings>): Promise<void> {
    const inst = this.instances.get(ev.action.id);
    if (!inst) return;

    const sessions = sessionManager.getSessions();
    if (sessions.length === 0) {
      try {
        await openConnectionCenter();
      } catch (err) {
        streamDeck.logger.error("Dial failed to open Connection Center:", err);
        await ev.action.showAlert();
      }
      return;
    }

    const selected = this.getSelectedSession(inst, sessions);
    if (!selected) return;

    try {
      await focusSession(selected);
    } catch (err) {
      streamDeck.logger.error(`Dial failed to focus "${selected.name}":`, err);
      await ev.action.showAlert();
    }
  }

  override async onTouchTap(ev: TouchTapEvent<DialSettings>): Promise<void> {
    const inst = this.instances.get(ev.action.id);
    if (!inst || this.isBusy) return;

    // Holding the touch strip does nothing unless closing has been turned on in settings.
    if (ev.payload.hold && ev.payload.settings?.longPressAction !== "close-session") return;

    const sessions = sessionManager.getSessions();
    const selected = this.getSelectedSession(inst, sessions);
    if (!selected) {
      await openConnectionCenter().catch(() => undefined);
      return;
    }

    this.isBusy = true;
    try {
      if (ev.payload.hold) {
        await this.showTempFeedback(inst, selected.name, "Closing…", "● CLOSE", true);
        const closed = await closeSession(selected);
        if (!closed) {
          await ev.action.showAlert();
        } else {
          if (inst.refreshTimer) clearTimeout(inst.refreshTimer);
          inst.refreshTimer = setTimeout(() => {
            inst.refreshTimer = undefined;
            void sessionManager.refreshNow();
          }, 700);
        }
      } else {
        await this.showTempFeedback(inst, selected.name, "Moving display…", "→ MOVE", true);
        const result = await cycleSessionMonitor(selected);
        if (result.moved && result.displayName) {
          await this.showTempFeedback(inst, selected.name, `→ ${result.displayName}`, "● MOVED", true, 1400);
          return;
        }
        await ev.action.showAlert();
      }
    } catch (err) {
      streamDeck.logger.error(`Dial touch action failed for "${selected.name}":`, err);
      await ev.action.showAlert();
    } finally {
      this.isBusy = false;
      if (!inst.feedbackTimer && this.instances.has(inst.action.id)) {
        inst.isShowingFeedback = false;
        await this.renderInstance(inst, sessionManager.getSessions());
      }
    }
  }

  private async updateTriggerDescription(
    dial: DialAction<DialSettings>,
    settings: DialSettings | undefined,
  ): Promise<void> {
    try {
      await dial.setTriggerDescription({
        rotate: "Select device",
        push: "Focus device",
        touch: "Move to next monitor",
        ...(settings?.longPressAction === "close-session" ? { longTouch: "Close session" } : {}),
      });
    } catch (err) {
      streamDeck.logger.error("Failed to update dial trigger descriptions:", err);
    }
  }

  private getSelectedSession(inst: DialInstance, sessions: ActiveSession[]): ActiveSession | undefined {
    if (sessions.length === 0) {
      inst.selectedIndex = 0;
      return undefined;
    }
    if (inst.selectedIndex >= sessions.length) {
      inst.selectedIndex = 0;
    }
    return sessions[inst.selectedIndex];
  }

  private async showTempFeedback(
    inst: DialInstance,
    title: string,
    value: string,
    status: string,
    active: boolean,
    durationMs?: number,
  ): Promise<void> {
    if (inst.feedbackTimer) {
      clearTimeout(inst.feedbackTimer);
      inst.feedbackTimer = undefined;
    }
    inst.isShowingFeedback = true;

    try {
      await inst.action.setFeedback({
        icon: renderDialIconSvg(active),
        title,
        value,
        status,
      });
    } catch {
    }

    if (durationMs && durationMs > 0) {
      inst.feedbackTimer = setTimeout(() => {
        inst.feedbackTimer = undefined;
        inst.isShowingFeedback = false;
        if (this.instances.has(inst.action.id)) {
          void this.renderInstance(inst, sessionManager.getSessions());
        }
      }, durationMs);
    }
  }

  private async renderAll(sessions: ActiveSession[]): Promise<void> {
    await Promise.all([...this.instances.values()].map((inst) => this.renderInstance(inst, sessions)));
  }

  private async renderInstance(inst: DialInstance, sessions: ActiveSession[]): Promise<void> {
    if (inst.isShowingFeedback) return;

    const selected = this.getSelectedSession(inst, sessions);
    try {
      if (!selected) {
        await inst.action.setFeedback({
          icon: renderDialIconSvg(false),
          title: "No Devices",
          value: "Push to open",
          status: "○ OFF",
          pager: "0 / 0",
        });
        return;
      }

      await inst.action.setFeedback({
        icon: renderDialIconSvg(true),
        title: selected.name,
        value: selected.subtitle?.trim() || "Connected",
        status: "● LIVE",
        pager: `${inst.selectedIndex + 1} / ${sessions.length}`,
      });
    } catch (err) {
      streamDeck.logger.error("Failed to update Stream Deck+ Dial feedback:", err);
    }
  }
}

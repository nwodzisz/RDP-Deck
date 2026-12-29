import streamDeck, {
  action,
  type DidReceiveSettingsEvent,
  type NeoInfobarAction as StreamDeckNeoInfobarAction,
  SingletonAction,
  type WillAppearEvent,
  type WillDisappearEvent,
} from "@elgato/streamdeck";
import { renderNeoInfobarIconSvg } from "../rendering/key-svg.js";
import { sessionManager } from "../services/session-manager.js";
import type { ActiveSession, NeoInfobarSettings } from "../types.js";

const MAX_VISIBLE_CHARS = 26;
const SCROLL_INTERVAL_MS = 280;
const PAUSE_TICKS_AT_START = 4;
const LOOP_SEPARATOR = "   •   ";

interface InfobarInstance {
  action: StreamDeckNeoInfobarAction<NeoInfobarSettings>;
  settings: NeoInfobarSettings;
  fullSubtitle: string;
  scrollOffset: number;
  pauseTicks: number;
  lastRenderKey?: string;
}

@action({ UUID: "com.wdz.rdp-deck.neo-infobar" })
export class NeoInfobarAction extends SingletonAction<NeoInfobarSettings> {
  private readonly instances = new Map<string, InfobarInstance>();
  private unsubscribe: (() => void) | null = null;
  private scrollTimer: NodeJS.Timeout | null = null;

  override async onWillAppear(ev: WillAppearEvent<NeoInfobarSettings>): Promise<void> {
    if (!ev.action.isNeoInfobar()) return;

    const inst: InfobarInstance = {
      action: ev.action,
      settings: ev.payload.settings ?? {},
      fullSubtitle: "",
      scrollOffset: 0,
      pauseTicks: PAUSE_TICKS_AT_START,
    };
    this.instances.set(ev.action.id, inst);

    try {
      await ev.action.setFeedbackLayout("layouts/neo-infobar.json");
    } catch (err) {
      streamDeck.logger.error("Failed to set Neo Infobar layout:", err);
    }

    if (!this.unsubscribe) {
      this.unsubscribe = sessionManager.subscribe((sessions) => {
        void this.renderAll(sessions);
      });
    }

    await this.renderInstance(inst, sessionManager.getSessions());
    this.syncScrollTimer();
  }

  override onWillDisappear(ev: WillDisappearEvent<NeoInfobarSettings>): void {
    this.instances.delete(ev.action.id);

    if (this.instances.size === 0) {
      if (this.unsubscribe) {
        this.unsubscribe();
        this.unsubscribe = null;
      }
      this.stopScrollTimer();
      return;
    }

    this.syncScrollTimer();
  }

  override async onDidReceiveSettings(ev: DidReceiveSettingsEvent<NeoInfobarSettings>): Promise<void> {
    const inst = this.instances.get(ev.action.id);
    if (!inst) return;
    inst.settings = ev.payload.settings ?? {};
    inst.scrollOffset = 0;
    inst.pauseTicks = PAUSE_TICKS_AT_START;
    inst.lastRenderKey = undefined;
    await this.renderInstance(inst, sessionManager.getSessions());
    this.syncScrollTimer();
  }

  private needsScrolling(inst: InfobarInstance): boolean {
    return (
      inst.settings.showDeviceNames !== false && inst.fullSubtitle.length > MAX_VISIBLE_CHARS
    );
  }

  private syncScrollTimer(): void {
    let anyNeedsScroll = false;
    for (const inst of this.instances.values()) {
      if (this.needsScrolling(inst)) {
        anyNeedsScroll = true;
        break;
      }
    }

    if (anyNeedsScroll && !this.scrollTimer) {
      this.scrollTimer = setInterval(() => {
        void this.tickScroll();
      }, SCROLL_INTERVAL_MS);
    } else if (!anyNeedsScroll && this.scrollTimer) {
      this.stopScrollTimer();
    }
  }

  private stopScrollTimer(): void {
    if (this.scrollTimer) {
      clearInterval(this.scrollTimer);
      this.scrollTimer = null;
    }
  }

  private getVisibleSlice(inst: InfobarInstance): string {
    const loop = inst.fullSubtitle + LOOP_SEPARATOR;
    const doubled = loop + loop;
    return doubled.slice(inst.scrollOffset, inst.scrollOffset + MAX_VISIBLE_CHARS);
  }

  private async tickScroll(): Promise<void> {
    const updates: Array<Promise<void>> = [];

    for (const inst of this.instances.values()) {
      if (!this.needsScrolling(inst)) continue;

      if (inst.pauseTicks > 0) {
        inst.pauseTicks -= 1;
        continue;
      }

      const loopLen = inst.fullSubtitle.length + LOOP_SEPARATOR.length;
      inst.scrollOffset = (inst.scrollOffset + 1) % loopLen;
      if (inst.scrollOffset === 0) {
        inst.pauseTicks = PAUSE_TICKS_AT_START;
      }

      const visible = this.getVisibleSlice(inst);
      updates.push(
        inst.action.setFeedback({ subtitle: visible }).catch((err) => {
          streamDeck.logger.error("Failed to scroll Neo Infobar subtitle:", err);
        }),
      );
    }

    await Promise.all(updates);
  }

  private async renderAll(sessions: ActiveSession[]): Promise<void> {
    await Promise.all([...this.instances.values()].map((inst) => this.renderInstance(inst, sessions)));
    this.syncScrollTimer();
  }

  private async renderInstance(inst: InfobarInstance, sessions: ActiveSession[]): Promise<void> {
    const count = sessions.length;
    const showNames = inst.settings.showDeviceNames !== false;
    const joined = count > 0 ? sessions.map((s) => s.name).join(" · ") : "";

    if (joined !== inst.fullSubtitle) {
      inst.fullSubtitle = joined;
      inst.scrollOffset = 0;
      inst.pauseTicks = PAUSE_TICKS_AT_START;
    }

    const title =
      count === 0 ? "No Devices" : `${count} ${count === 1 ? "Device" : "Devices"} Live`;
    const subtitle =
      count === 0
        ? "Windows App Idle"
        : !showNames
          ? "Connected"
          : joined.length > MAX_VISIBLE_CHARS
            ? this.getVisibleSlice(inst)
            : joined;

    const renderKey = `${count}|${title}|${subtitle}`;
    if (inst.lastRenderKey === renderKey) {
      return;
    }
    inst.lastRenderKey = renderKey;

    try {
      await inst.action.setFeedback({
        icon: renderNeoInfobarIconSvg(count),
        title,
        subtitle,
      });
    } catch (err) {
      streamDeck.logger.error("Failed to update Neo Infobar feedback:", err);
      inst.lastRenderKey = undefined;
    }
  }
}

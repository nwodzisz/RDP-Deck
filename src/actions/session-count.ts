import streamDeck, {
  action,
  type KeyAction,
  type KeyDownEvent,
  SingletonAction,
  type WillAppearEvent,
  type WillDisappearEvent,
} from "@elgato/streamdeck";
import { renderSessionCountSvg } from "../rendering/key-svg.js";
import { openConnectionCenter } from "../services/session-detector.js";
import { sessionManager } from "../services/session-manager.js";
import type { ActiveSession, CountSettings } from "../types.js";

interface CountInstance {
  action: KeyAction<CountSettings>;
  lastCount?: number;
}

@action({ UUID: "com.wdz.rdp-deck.session-count" })
export class SessionCountAction extends SingletonAction<CountSettings> {
  private readonly instances = new Map<string, CountInstance>();
  private unsubscribe: (() => void) | null = null;

  override async onWillAppear(ev: WillAppearEvent<CountSettings>): Promise<void> {
    if (!ev.action.isKey()) return;

    this.instances.set(ev.action.id, { action: ev.action });

    if (!this.unsubscribe) {
      this.unsubscribe = sessionManager.subscribe((sessions) => {
        void this.renderAll(sessions);
      });
    }

    await this.renderAll(sessionManager.getSessions());
  }

  override onWillDisappear(ev: WillDisappearEvent<CountSettings>): void {
    this.instances.delete(ev.action.id);

    if (this.instances.size === 0 && this.unsubscribe) {
      this.unsubscribe();
      this.unsubscribe = null;
    }
  }

  override async onKeyDown(ev: KeyDownEvent<CountSettings>): Promise<void> {
    if (!ev.action.isKey()) return;

    const pressAction = ev.payload.settings?.pressAction ?? "connection-center";
    try {
      if (pressAction === "refresh") {
        await sessionManager.refreshNow();
        await ev.action.showOk();
      } else {
        await openConnectionCenter();
      }
    } catch (err) {
      streamDeck.logger.error("Count button action failed:", err);
      await ev.action.showAlert();
    }
  }

  private async renderAll(sessions: ActiveSession[]): Promise<void> {
    const count = sessions.length;
    const image = renderSessionCountSvg(count);

    await Promise.all(
      [...this.instances.values()].map(async (inst) => {
        if (inst.lastCount === count) {
          return;
        }
        inst.lastCount = count;
        try {
          await inst.action.setTitle("");
          await inst.action.setImage(image);
        } catch (err) {
          streamDeck.logger.error("Failed to update count key image:", err);
          inst.lastCount = undefined;
        }
      }),
    );
  }
}

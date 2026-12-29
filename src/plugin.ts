import streamDeck from "@elgato/streamdeck";
import { NeoInfobarAction } from "./actions/neo-infobar.js";
import { PinnedDeviceAction } from "./actions/pinned-device.js";
import { SessionCountAction } from "./actions/session-count.js";
import { SessionDialAction } from "./actions/session-dial.js";
import { SessionSlotAction } from "./actions/session-slot.js";
import {
  checkAccessibilityPermission,
  openAccessibilitySettings,
} from "./services/session-detector.js";
import { sessionManager } from "./services/session-manager.js";
import type { GlobalSettings } from "./types.js";

streamDeck.logger.setLevel("info");

streamDeck.settings.onDidReceiveGlobalSettings<GlobalSettings>((ev) => {
  if (ev.settings.pollIntervalMs !== undefined) {
    sessionManager.setPollInterval(ev.settings.pollIntervalMs);
  }
});

async function sendAccessibilityStatus(): Promise<void> {
  const granted = await checkAccessibilityPermission();
  await streamDeck.ui.sendToPropertyInspector({
    event: "accessibilityStatus",
    granted,
  });
}

streamDeck.ui.onDidAppear(() => {
  void sendAccessibilityStatus();
});

streamDeck.ui.onSendToPlugin<{ event?: string }>((ev) => {
  if (ev.payload?.event === "checkAccessibility") {
    void sendAccessibilityStatus();
  } else if (ev.payload?.event === "openAccessibilitySettings") {
    void openAccessibilitySettings();
  }
});

streamDeck.actions.registerAction(new SessionSlotAction());
streamDeck.actions.registerAction(new PinnedDeviceAction());
streamDeck.actions.registerAction(new SessionCountAction());
streamDeck.actions.registerAction(new SessionDialAction());
streamDeck.actions.registerAction(new NeoInfobarAction());

streamDeck.connect().then(async () => {
  try {
    const globalSettings = await streamDeck.settings.getGlobalSettings<GlobalSettings>();
    if (globalSettings.pollIntervalMs !== undefined) {
      sessionManager.setPollInterval(globalSettings.pollIntervalMs);
    }
  } catch (err) {
    streamDeck.logger.warn("Unable to read initial global settings:", err);
  }
});

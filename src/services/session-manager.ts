import streamDeck from "@elgato/streamdeck";
import {
  DEFAULT_POLL_INTERVAL_MS,
  MAX_POLL_INTERVAL_MS,
  MIN_POLL_INTERVAL_MS,
  type ActiveSession,
} from "../types.js";
import { detectActiveSessions } from "./session-detector.js";

export type SessionsListener = (sessions: ActiveSession[]) => void;

class SessionManager {
  private readonly listeners = new Set<SessionsListener>();
  private readonly pinnedByDevice = new Map<string, Map<string, string>>();
  private timer: NodeJS.Timeout | null = null;
  private isPolling = false;
  private pendingRefresh = false;
  private pollIntervalMs = DEFAULT_POLL_INTERVAL_MS;
  private sessions: ActiveSession[] = [];
  private lastSignature = "";

  getSessions(): ActiveSession[] {
    return this.sessions;
  }

  setPinnedDeviceOnScreen(deviceId: string, actionId: string, deviceName: string): void {
    const normalized = deviceName.trim().toLowerCase();
    if (!normalized) {
      this.removePinnedDeviceOnScreen(deviceId, actionId);
      return;
    }

    let deviceMap = this.pinnedByDevice.get(deviceId);
    if (!deviceMap) {
      deviceMap = new Map<string, string>();
      this.pinnedByDevice.set(deviceId, deviceMap);
    }

    if (deviceMap.get(actionId) === normalized) {
      return;
    }

    deviceMap.set(actionId, normalized);
    this.notify();
  }

  removePinnedDeviceOnScreen(deviceId: string, actionId: string): void {
    const deviceMap = this.pinnedByDevice.get(deviceId);
    if (!deviceMap || !deviceMap.has(actionId)) {
      return;
    }

    deviceMap.delete(actionId);
    if (deviceMap.size === 0) {
      this.pinnedByDevice.delete(deviceId);
    }
    this.notify();
  }

  getPinnedDeviceNamesOnScreen(deviceId: string): Set<string> {
    const deviceMap = this.pinnedByDevice.get(deviceId);
    if (!deviceMap) {
      return new Set();
    }
    return new Set(deviceMap.values());
  }

  subscribe(listener: SessionsListener): () => void {
    this.listeners.add(listener);
    if (this.listeners.size === 1) {
      this.start();
    }
    return () => {
      this.listeners.delete(listener);
      if (this.listeners.size === 0) {
        this.stop();
      }
    };
  }

  setPollInterval(intervalMs: unknown): void {
    const numeric = typeof intervalMs === "number" ? intervalMs : Number(intervalMs);
    if (!Number.isFinite(numeric)) {
      return;
    }
    const clamped = Math.min(MAX_POLL_INTERVAL_MS, Math.max(MIN_POLL_INTERVAL_MS, Math.round(numeric)));
    if (clamped === this.pollIntervalMs) {
      return;
    }
    this.pollIntervalMs = clamped;
    if (this.timer) {
      this.stopTimerOnly();
      this.startTimer();
    }
  }

  async refreshNow(): Promise<ActiveSession[]> {
    if (this.isPolling) {
      this.pendingRefresh = true;
      return this.sessions;
    }

    this.isPolling = true;
    try {
      const next = await detectActiveSessions();
      const nextSig = next.map((s) => `${s.id}|${s.name}|${s.subtitle ?? ""}|${s.source}`).join("\n");
      this.sessions = next;

      if (nextSig !== this.lastSignature) {
        this.lastSignature = nextSig;
        this.notify();
      }
    } catch (err) {
      streamDeck.logger.error("Failed to poll Windows App sessions:", err);
    } finally {
      this.isPolling = false;
      if (this.pendingRefresh && this.listeners.size > 0) {
        this.pendingRefresh = false;
        void this.refreshNow();
      } else {
        this.pendingRefresh = false;
      }
    }

    return this.sessions;
  }

  private start(): void {
    this.startTimer();
    void this.refreshNow();
  }

  private startTimer(): void {
    this.timer = setInterval(() => {
      void this.refreshNow();
    }, this.pollIntervalMs);
  }

  private stopTimerOnly(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  private stop(): void {
    this.stopTimerOnly();
    this.pendingRefresh = false;
  }

  private notify(): void {
    for (const listener of this.listeners) {
      try {
        listener(this.sessions);
      } catch (err) {
        streamDeck.logger.error("Session listener error:", err);
      }
    }
  }
}

export const sessionManager = new SessionManager();

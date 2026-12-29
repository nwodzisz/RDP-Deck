import { execFile } from "node:child_process";
import { promises as dns } from "node:dns";
import { access } from "node:fs/promises";
import { promisify } from "node:util";
import type { ActiveSession, CycleMonitorResult, SavedBookmark } from "../types.js";

const execFileAsync = promisify(execFile);

const WINDOWS_APP_NAME = "Windows App";
const WINDOWS_APP_BIN = "/Applications/Windows App.app/Contents/MacOS/Windows App";
const COMMAND_TIMEOUT_MS = 2500;
const BOOKMARK_CACHE_TTL_MS = 60_000;
const DNS_CACHE_TTL_MS = 300_000;

interface BookmarkEntry {
  id: string;
  name: string;
  host: string;
  port: string;
  username?: string;
  matchIndex: number;
}

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

let bookmarkCache: CacheEntry<BookmarkEntry[]> | null = null;
const dnsCache = new Map<string, CacheEntry<string[]>>();
const recentConnectedUserByDevice = new Map<string, string>();

export async function detectActiveSessions(): Promise<ActiveSession[]> {
  if (process.platform !== "darwin") {
    return [];
  }

  let menuSessions: ActiveSession[] = [];
  let menuCheckFailed = false;

  try {
    menuSessions = await detectViaWindowMenu();
  } catch (err) {
    menuCheckFailed = true;
    if (!isPermissionError(err)) {
    }
  }

  const socketSessions = await detectViaSockets();

  let sessions: ActiveSession[];
  if (menuCheckFailed || menuSessions.length === 0) {
    sessions = socketSessions;
  } else if (socketSessions.length === 0) {
    sessions = menuSessions;
  } else {
    const countsByName = new Map<string, number>();
    for (const ms of menuSessions) {
      countsByName.set(ms.name, (countsByName.get(ms.name) ?? 0) + 1);
    }

    const merged: ActiveSession[] = [...menuSessions];
    for (const ss of socketSessions) {
      const remaining = countsByName.get(ss.name) ?? 0;
      if (remaining > 0) {
        countsByName.set(ss.name, remaining - 1);
        continue;
      }
      merged.push(ss);
    }
    sessions = merged;
  }

  return await enrichSessionsWithUsernames(sessions);
}

async function enrichSessionsWithUsernames(sessions: ActiveSession[]): Promise<ActiveSession[]> {
  const activeNames = new Set(sessions.map((s) => s.name));
  for (const deviceName of recentConnectedUserByDevice.keys()) {
    if (!activeNames.has(deviceName)) {
      recentConnectedUserByDevice.delete(deviceName);
    }
  }

  if (sessions.length === 0) {
    return sessions;
  }

  const needsLookup = sessions.some((s) => !s.subtitle?.trim());
  if (!needsLookup) {
    return sessions;
  }

  const bookmarks = await getBookmarksCached(false);
  return sessions.map((session) => {
    if (session.subtitle?.trim()) {
      return session;
    }

    const exactMatches = bookmarks.filter((b) => b.name === session.name);
    const matches =
      exactMatches.length > 0
        ? exactMatches
        : bookmarks.filter((b) => b.name.toLowerCase() === session.name.toLowerCase());

    const uniqueUsernames = [
      ...new Set(matches.map((m) => m.username?.trim()).filter((u): u is string => Boolean(u))),
    ];

    if (uniqueUsernames.length === 1) {
      return { ...session, subtitle: uniqueUsernames[0] };
    }

    const remembered = recentConnectedUserByDevice.get(session.name);
    if (remembered) {
      return { ...session, subtitle: remembered };
    }

    return session;
  });
}

const NON_SESSION_MENU_ITEMS = new Set([
  "Windows App",
  "Connection Center",
  "Bring All to Front",
  "Arrange in Front",
  "Preferences",
  "Settings",
  "About Windows App",
  "File Logging",
  "Health Checks",
  "Connection Information",
]);

const SYSTEM_WINDOW_MENU_PATTERN =
  /^(Move( All)? to |Tile Window|Replace Tiled|Remove Window|Show (Previous|Next) Tab|Merge All Windows|Enter Full Screen|Exit Full Screen)/i;

function isSystemWindowMenuItem(name: string): boolean {
  return NON_SESSION_MENU_ITEMS.has(name) || SYSTEM_WINDOW_MENU_PATTERN.test(name);
}

// Window menu lists open sessions across all macOS Spaces; stop at the separator before macOS display-move items.
export async function detectViaWindowMenu(): Promise<ActiveSession[]> {
  const script = `
tell application "System Events"
  if not (exists process "${WINDOWS_APP_NAME}") then return ""
  tell process "${WINDOWS_APP_NAME}"
    set itemNames to name of every menu item of menu 1 of menu bar item "Window" of menu bar 1
    set foundAnchor to false
    set outputLines to {}
    set itemCount to count of itemNames
    repeat with i from 1 to itemCount
      set n to item i of itemNames
      if n is missing value then
        if foundAnchor then exit repeat
      else
        set ns to n as text
        if ns is "Connection Center" then
          set foundAnchor to true
        else if foundAnchor and ns is not "" then
          set end of outputLines to (i as text) & tab & ns
        end if
      end if
    end repeat
    set AppleScript's text item delimiters to linefeed
    return outputLines as text
  end tell
end tell
`;

  const { stdout } = await execFileAsync("/usr/bin/osascript", ["-e", script], {
    timeout: COMMAND_TIMEOUT_MS,
  });

  const trimmed = stdout.trim();
  if (!trimmed) {
    return [];
  }

  const sessions: ActiveSession[] = [];
  for (const line of trimmed.split(/\r?\n/)) {
    const tabIdx = line.indexOf("\t");
    if (tabIdx === -1) continue;
    const indexStr = line.slice(0, tabIdx).trim();
    const name = line.slice(tabIdx + 1).trim();
    const menuItemIndex = Number.parseInt(indexStr, 10);
    if (!name || Number.isNaN(menuItemIndex) || isSystemWindowMenuItem(name)) {
      continue;
    }

    sessions.push({
      id: `menu:${menuItemIndex}:${name}`,
      name,
      menuItemIndex,
      source: "window-menu",
    });
  }

  return sessions;
}

export async function detectViaWindows(): Promise<ActiveSession[]> {
  const script = `
tell application "System Events"
  if not (exists process "${WINDOWS_APP_NAME}") then return ""
  tell process "${WINDOWS_APP_NAME}"
    set outputLines to {}
    set winList to windows
    set winCount to count of winList
    repeat with i from 1 to winCount
      try
        set w to item i of winList
        set wName to ""
        try
          set wName to name of w
        end try
        if wName is not "" and wName is not "Windows App" and wName is not "Connection Center" then
          set tbCount to 0
          set sgCount to 0
          try
            set tbCount to count of toolbars of w
          end try
          try
            set sgCount to count of splitter groups of w
          end try
          if tbCount is 0 and sgCount is 0 then
            set end of outputLines to (i as text) & tab & wName
          end if
        end if
      end try
    end repeat
    set AppleScript's text item delimiters to linefeed
    return outputLines as text
  end tell
end tell
`;

  const { stdout } = await execFileAsync("/usr/bin/osascript", ["-e", script], {
    timeout: COMMAND_TIMEOUT_MS,
  });

  const trimmed = stdout.trim();
  if (!trimmed) {
    return [];
  }

  const sessions: ActiveSession[] = [];
  for (const line of trimmed.split(/\r?\n/)) {
    const tabIdx = line.indexOf("\t");
    if (tabIdx === -1) continue;
    const indexStr = line.slice(0, tabIdx).trim();
    const name = line.slice(tabIdx + 1).trim();
    const windowIndex = Number.parseInt(indexStr, 10);
    if (!name || Number.isNaN(windowIndex)) continue;

    sessions.push({
      id: `win:${windowIndex}:${name}`,
      name,
      windowIndex,
      source: "window",
    });
  }

  return sessions;
}

export async function detectViaSockets(): Promise<ActiveSession[]> {
  let stdout = "";
  try {
    const res = await execFileAsync(
      "/usr/sbin/lsof",
      ["-nP", "-c", WINDOWS_APP_NAME, "-a", "-iTCP", "-sTCP:ESTABLISHED"],
      { timeout: COMMAND_TIMEOUT_MS },
    );
    stdout = res.stdout;
  } catch {
    // lsof exits 1 when Windows App is not running or has no open sockets.
    return [];
  }

  const endpoints = parseEstablishedEndpoints(stdout);
  if (endpoints.length === 0) {
    return [];
  }

  const bookmarks = await getBookmarksCached();
  const hostMap = await buildHostLookupMap(bookmarks);

  const sessions: ActiveSession[] = [];
  const seenKeys = new Set<string>();

  for (const ep of endpoints) {
    const exactKey = `${ep.ip}:${ep.port}`;
    const matches = hostMap.get(exactKey) ?? hostMap.get(ep.ip) ?? [];
    const isRdpPort = ep.port === "3389";

    if (matches.length === 0 && !isRdpPort) {
      continue;
    }

    if (seenKeys.has(exactKey)) {
      continue;
    }
    seenKeys.add(exactKey);

    if (matches.length > 0) {
      const bm = matches[0];
      const uniqueUsernames = new Set(matches.map((m) => m.username).filter(Boolean));
      const subtitle =
        matches.length === 1
          ? bm.username
          : uniqueUsernames.size === 1
            ? [...uniqueUsernames][0]
            : undefined;

      sessions.push({
        id: `sock:${exactKey}:${bm.name}`,
        name: bm.name,
        subtitle,
        source: "socket",
      });
    } else {
      sessions.push({
        id: `sock:${exactKey}`,
        name: ep.ip,
        subtitle: `:${ep.port}`,
        source: "socket",
      });
    }
  }

  return sessions;
}

export async function focusSession(session: ActiveSession): Promise<void> {
  if (process.platform !== "darwin") {
    return;
  }

  const script = `
on run argv
  set targetName to item 1 of argv
  set targetMenuIdx to (item 2 of argv) as integer
  tell application "${WINDOWS_APP_NAME}" to activate
  tell application "System Events"
    if not (exists process "${WINDOWS_APP_NAME}") then return
    tell process "${WINDOWS_APP_NAME}"
      set frontmost to true
      try
        set winMenu to menu 1 of menu bar item "Window" of menu bar 1
        if targetMenuIdx > 0 then
          try
            set mi to menu item targetMenuIdx of winMenu
            if name of mi is targetName then
              click mi
              return
            end if
          end try
        end if
        set itemNames to name of every menu item of winMenu
        set foundAnchor to false
        set fallbackMatch to 0
        repeat with i from 1 to count of itemNames
          set n to item i of itemNames
          if n is missing value then
            if foundAnchor then exit repeat
          else
            set ns to n as text
            if ns is "Connection Center" then
              set foundAnchor to true
            else if ns is targetName then
              if foundAnchor then
                click menu item i of winMenu
                return
              else if fallbackMatch is 0 then
                set fallbackMatch to i
              end if
            end if
          end if
        end repeat
        if fallbackMatch > 0 then
          click menu item fallbackMatch of winMenu
          return
        end if
      end try
      try
        set winList to windows
        repeat with w in winList
          try
            if (name of w is targetName) and ((count of toolbars of w) is 0) and ((count of splitter groups of w) is 0) then
              perform action "AXRaise" of w
              return
            end if
          end try
        end repeat
      end try
    end tell
  end tell
end run
`;

  const idxArg = session.menuItemIndex && session.menuItemIndex > 0 ? String(session.menuItemIndex) : "0";
  await execFileAsync("/usr/bin/osascript", ["-e", script, "--", session.name, idxArg], {
    timeout: COMMAND_TIMEOUT_MS,
  });
}

export interface DisplayRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface DisplayInfo {
  index: number;
  name: string;
  frame: DisplayRect;
  visible: DisplayRect;
}

// NSScreen uses bottom-left origin; System Events uses top-left relative to the primary display.
export async function getDisplays(): Promise<DisplayInfo[]> {
  if (process.platform !== "darwin") {
    return [];
  }

  const jxa = `
ObjC.import("AppKit");
const screens = $.NSScreen.screens;
const count = screens.count;
const primaryHeight = screens.objectAtIndex(0).frame.size.height;
const out = [];
for (let i = 0; i < count; i++) {
  const s = screens.objectAtIndex(i);
  const f = s.frame;
  const vf = s.visibleFrame;
  out.push({
    index: i,
    name: ObjC.unwrap(s.localizedName),
    frame: {
      x: f.origin.x,
      y: primaryHeight - (f.origin.y + f.size.height),
      w: f.size.width,
      h: f.size.height
    },
    visible: {
      x: vf.origin.x,
      y: primaryHeight - (vf.origin.y + vf.size.height),
      w: vf.size.width,
      h: vf.size.height
    }
  });
}
JSON.stringify(out);
`;

  const { stdout } = await execFileAsync("/usr/bin/osascript", ["-l", "JavaScript", "-e", jxa], {
    timeout: 3000,
  });

  const parsed = JSON.parse(stdout.trim()) as DisplayInfo[];
  return Array.isArray(parsed) ? parsed : [];
}

export async function cycleSessionMonitor(
  session: ActiveSession,
  _lastMovedDisplay?: string,
): Promise<CycleMonitorResult> {
  if (process.platform !== "darwin") {
    return { moved: false, reason: "unsupported-platform" };
  }

  const displays = await getDisplays();
  if (displays.length < 2) {
    return { moved: false, reason: "NO_DISPLAY" };
  }

  const prepared = await prepareSessionForMove(session);
  if (!prepared.ok) {
    return { moved: false, reason: prepared.reason };
  }

  const { x: px, y: py, w: sw, h: sh, wasFullScreen } = prepared;
  const cx = px + sw / 2;
  const cy = py + sh / 2;

  const currentIdx = findDisplayIndexForPoint(displays, cx, cy);
  const nextDisplay = displays[(currentIdx + 1) % displays.length];

  const padX = 40;
  const padY = 40;
  const targetW = Math.round(Math.max(400, Math.min(sw, nextDisplay.visible.w - padX * 2)));
  const targetH = Math.round(Math.max(300, Math.min(sh, nextDisplay.visible.h - padY * 2)));
  const targetX = Math.round(nextDisplay.visible.x + (nextDisplay.visible.w - targetW) / 2);
  const targetY = Math.round(nextDisplay.visible.y + (nextDisplay.visible.h - targetH) / 2);

  const moveResult = await moveSessionWindow(
    session.name,
    targetX,
    targetY,
    targetW,
    targetH,
    wasFullScreen,
  );

  if (moveResult !== "MOVED") {
    return { moved: false, reason: moveResult || "MOVE_FAILED" };
  }

  return {
    moved: true,
    displayName: nextDisplay.name,
  };
}

function findDisplayIndexForPoint(displays: DisplayInfo[], cx: number, cy: number): number {
  for (let i = 0; i < displays.length; i++) {
    const f = displays[i].frame;
    if (cx >= f.x && cx <= f.x + f.w && cy >= f.y && cy <= f.y + f.h) {
      return i;
    }
  }

  let bestIdx = 0;
  let bestDist = Number.POSITIVE_INFINITY;
  for (let i = 0; i < displays.length; i++) {
    const f = displays[i].frame;
    const dx = cx - (f.x + f.w / 2);
    const dy = cy - (f.y + f.h / 2);
    const dist = dx * dx + dy * dy;
    if (dist < bestDist) {
      bestDist = dist;
      bestIdx = i;
    }
  }
  return bestIdx;
}

type PrepareResult =
  | { ok: true; x: number; y: number; w: number; h: number; wasFullScreen: boolean }
  | { ok: false; reason: string };

async function prepareSessionForMove(session: ActiveSession): Promise<PrepareResult> {
  const script = `
on findSessionWindow(targetName)
  tell application "System Events"
    tell process "${WINDOWS_APP_NAME}"
      try
        set winList to windows
        if (count of winList) > 0 then
          set w1 to item 1 of winList
          try
            if (name of w1 is targetName) and ((count of toolbars of w1) is 0) and ((count of splitter groups of w1) is 0) then
              return w1
            end if
          end try
        end if
        repeat with w in winList
          try
            if (name of w is targetName) and ((count of toolbars of w) is 0) and ((count of splitter groups of w) is 0) then
              return w
            end if
          end try
        end repeat
      end try
    end tell
  end tell
  return missing value
end findSessionWindow

on isTargetWindowFront(targetName)
  tell application "System Events"
    tell process "${WINDOWS_APP_NAME}"
      try
        if (count of windows) > 0 then
          set w1 to window 1
          if (name of w1 is targetName) and ((count of toolbars of w1) is 0) and ((count of splitter groups of w1) is 0) then
            return true
          end if
        end if
      end try
    end tell
  end tell
  return false
end isTargetWindowFront

on ensureTargetFrontmost(targetName, preferredMenuIdx)
  tell application "System Events"
    if not (exists process "${WINDOWS_APP_NAME}") then return false
    tell process "${WINDOWS_APP_NAME}"
      set frontmost to true

      if my isTargetWindowFront(targetName) then return true

      set clickedMenu to false
      try
        set winMenu to menu 1 of menu bar item "Window" of menu bar 1
        if preferredMenuIdx > 0 then
          try
            set mi to menu item preferredMenuIdx of winMenu
            if name of mi is targetName then
              click mi
              set clickedMenu to true
            end if
          end try
        end if

        if not clickedMenu then
          set itemNames to name of every menu item of winMenu
          set foundAnchor to false
          set fallbackMatch to 0
          repeat with i from 1 to count of itemNames
            set n to item i of itemNames
            if n is missing value then
              if foundAnchor then exit repeat
            else
              set ns to n as text
              if ns is "Connection Center" then
                set foundAnchor to true
              else if ns is targetName then
                if foundAnchor then
                  click menu item i of winMenu
                  set clickedMenu to true
                  exit repeat
                else if fallbackMatch is 0 then
                  set fallbackMatch to i
                end if
              end if
            end if
          end repeat
          if (not clickedMenu) and fallbackMatch > 0 then
            click menu item fallbackMatch of winMenu
            set clickedMenu to true
          end if
        end if
      end try

      if clickedMenu then
        repeat 25 times
          if my isTargetWindowFront(targetName) then
            delay 0.2
            if my isTargetWindowFront(targetName) then return true
          end if
          delay 0.1
        end repeat
      end if

      set targetWin to my findSessionWindow(targetName)
      if targetWin is not missing value then
        try
          perform action "AXRaise" of targetWin
          delay 0.2
          if my isTargetWindowFront(targetName) then return true
        end try
      end if
    end tell
  end tell
  return false
end ensureTargetFrontmost

on run argv
  set targetName to item 1 of argv
  set targetMenuIdx to (item 2 of argv) as integer

  tell application "${WINDOWS_APP_NAME}" to activate
  tell application "System Events"
    if not (exists process "${WINDOWS_APP_NAME}") then return "NO_PROCESS"
    tell process "${WINDOWS_APP_NAME}"
      set frontmost to true

      if not my ensureTargetFrontmost(targetName, targetMenuIdx) then
        return "NOT_FOUND"
      end if

      set targetWin to my findSessionWindow(targetName)
      if targetWin is missing value then return "NOT_FOUND"

      set wasFS to false
      try
        if (value of attribute "AXFullScreen" of targetWin) is true then
          set wasFS to true
        end if
      end try

      if wasFS then
        set exitedOk to false
        try
          set value of attribute "AXFullScreen" of targetWin to false
          set exitedOk to true
        on error
          try
            click menu item "Exit Full Screen" of menu 1 of menu bar item "Window" of menu bar 1
            set exitedOk to true
          end try
        end try
        if not exitedOk then return "EXIT_FS_FAILED"

        repeat 30 times
          delay 0.12
          try
            set targetWin to my findSessionWindow(targetName)
            if targetWin is not missing value then
              if (value of attribute "AXFullScreen" of targetWin) is false then
                exit repeat
              end if
            end if
          end try
        end repeat

        delay 0.35
        if not my ensureTargetFrontmost(targetName, 0) then
          return "LOST_FOCUS"
        end if
        set targetWin to my findSessionWindow(targetName)
        if targetWin is missing value then return "LOST_FOCUS"
      end if

      set {px, py} to position of targetWin
      set {sw, sh} to size of targetWin
      return "OK" & tab & (px as text) & tab & (py as text) & tab & (sw as text) & tab & (sh as text) & tab & (wasFS as text)
    end tell
  end tell
end run
`;

  const idxArg = session.menuItemIndex && session.menuItemIndex > 0 ? String(session.menuItemIndex) : "0";
  const { stdout } = await execFileAsync(
    "/usr/bin/osascript",
    ["-e", script, "--", session.name, idxArg],
    { timeout: 10000 },
  );

  const trimmed = stdout.trim();
  if (!trimmed.startsWith("OK\t")) {
    return { ok: false, reason: trimmed || "UNKNOWN" };
  }

  const parts = trimmed.split("\t");
  const x = Number.parseFloat(parts[1]);
  const y = Number.parseFloat(parts[2]);
  const w = Number.parseFloat(parts[3]);
  const h = Number.parseFloat(parts[4]);
  const wasFullScreen = parts[5] === "true";

  if ([x, y, w, h].some((n) => !Number.isFinite(n))) {
    return { ok: false, reason: "INVALID_BOUNDS" };
  }

  return { ok: true, x, y, w, h, wasFullScreen };
}

async function moveSessionWindow(
  targetName: string,
  targetX: number,
  targetY: number,
  targetW: number,
  targetH: number,
  restoreFullScreen: boolean,
): Promise<string> {
  const script = `
on findSessionWindow(targetName)
  tell application "System Events"
    tell process "${WINDOWS_APP_NAME}"
      try
        set winList to windows
        if (count of winList) > 0 then
          set w1 to item 1 of winList
          try
            if (name of w1 is targetName) and ((count of toolbars of w1) is 0) and ((count of splitter groups of w1) is 0) then
              return w1
            end if
          end try
        end if
        repeat with w in winList
          try
            if (name of w is targetName) and ((count of toolbars of w) is 0) and ((count of splitter groups of w) is 0) then
              return w
            end if
          end try
        end repeat
      end try
    end tell
  end tell
  return missing value
end findSessionWindow

on isTargetWindowFront(targetName)
  tell application "System Events"
    tell process "${WINDOWS_APP_NAME}"
      try
        if (count of windows) > 0 then
          set w1 to window 1
          if (name of w1 is targetName) and ((count of toolbars of w1) is 0) and ((count of splitter groups of w1) is 0) then
            return true
          end if
        end if
      end try
    end tell
  end tell
  return false
end isTargetWindowFront

on run argv
  set targetName to item 1 of argv
  set targetX to (item 2 of argv) as integer
  set targetY to (item 3 of argv) as integer
  set targetW to (item 4 of argv) as integer
  set targetH to (item 5 of argv) as integer
  set restoreFS to (item 6 of argv)

  tell application "System Events"
    if not (exists process "${WINDOWS_APP_NAME}") then return "NO_PROCESS"
    tell process "${WINDOWS_APP_NAME}"
      set targetWin to my findSessionWindow(targetName)
      if targetWin is missing value then return "LOST_WINDOW"

      -- Resize -> move -> resize prevents macOS from clamping across displays with different DPIs.
      set size of targetWin to {targetW, targetH}
      set position of targetWin to {targetX, targetY}
      delay 0.08
      set size of targetWin to {targetW, targetH}
      set position of targetWin to {targetX, targetY}
      try
        perform action "AXRaise" of targetWin
      end try

      if restoreFS is "true" then
        delay 0.45
        set targetWin to my findSessionWindow(targetName)
        if targetWin is not missing value then
          try
            set value of attribute "AXFullScreen" of targetWin to true
          on error
            if my isTargetWindowFront(targetName) then
              try
                click menu item "Enter Full Screen" of menu 1 of menu bar item "Window" of menu bar 1
              end try
            end if
          end try
        end if
      end if

      return "MOVED"
    end tell
  end tell
end run
`;

  const { stdout } = await execFileAsync(
    "/usr/bin/osascript",
    [
      "-e",
      script,
      "--",
      targetName,
      String(targetX),
      String(targetY),
      String(targetW),
      String(targetH),
      restoreFullScreen ? "true" : "false",
    ],
    { timeout: 8000 },
  );

  return stdout.trim();
}

// Query Finder's menu bar (always running) to test Accessibility without launching Windows App.
export async function checkAccessibilityPermission(): Promise<boolean> {
  if (process.platform !== "darwin") {
    return true;
  }

  try {
    await execFileAsync(
      "/usr/bin/osascript",
      ["-e", 'tell application "System Events" to get exists menu bar 1 of process "Finder"'],
      { timeout: 1500 },
    );
    return true;
  } catch (err) {
    return !isPermissionError(err);
  }
}

export async function openAccessibilitySettings(): Promise<void> {
  if (process.platform !== "darwin") {
    return;
  }

  await execFileAsync(
    "/usr/bin/open",
    ["x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility"],
    { timeout: 2500 },
  );
}

export async function closeSession(session: ActiveSession): Promise<boolean> {
  if (process.platform !== "darwin") {
    return false;
  }

  const script = `
on findSessionWindow(targetName)
  tell application "System Events"
    tell process "${WINDOWS_APP_NAME}"
      try
        set winList to windows
        if (count of winList) > 0 then
          set w1 to item 1 of winList
          try
            if (name of w1 is targetName) and ((count of toolbars of w1) is 0) and ((count of splitter groups of w1) is 0) then
              return w1
            end if
          end try
        end if
        repeat with w in winList
          try
            if (name of w is targetName) and ((count of toolbars of w) is 0) and ((count of splitter groups of w) is 0) then
              return w
            end if
          end try
        end repeat
      end try
    end tell
  end tell
  return missing value
end findSessionWindow

on isTargetWindowFront(targetName)
  tell application "System Events"
    tell process "${WINDOWS_APP_NAME}"
      try
        if (count of windows) > 0 then
          set w1 to window 1
          if (name of w1 is targetName) and ((count of toolbars of w1) is 0) and ((count of splitter groups of w1) is 0) then
            return true
          end if
        end if
      end try
    end tell
  end tell
  return false
end isTargetWindowFront

on ensureTargetFrontmost(targetName, preferredMenuIdx)
  tell application "System Events"
    if not (exists process "${WINDOWS_APP_NAME}") then return false
    tell process "${WINDOWS_APP_NAME}"
      set frontmost to true
      if my isTargetWindowFront(targetName) then return true

      set clickedMenu to false
      try
        set winMenu to menu 1 of menu bar item "Window" of menu bar 1
        if preferredMenuIdx > 0 then
          try
            set mi to menu item preferredMenuIdx of winMenu
            if name of mi is targetName then
              click mi
              set clickedMenu to true
            end if
          end try
        end if

        if not clickedMenu then
          set itemNames to name of every menu item of winMenu
          set foundAnchor to false
          set fallbackMatch to 0
          repeat with i from 1 to count of itemNames
            set n to item i of itemNames
            if n is missing value then
              if foundAnchor then exit repeat
            else
              set ns to n as text
              if ns is "Connection Center" then
                set foundAnchor to true
              else if ns is targetName then
                if foundAnchor then
                  click menu item i of winMenu
                  set clickedMenu to true
                  exit repeat
                else if fallbackMatch is 0 then
                  set fallbackMatch to i
                end if
              end if
            end if
          end repeat
          if (not clickedMenu) and fallbackMatch > 0 then
            click menu item fallbackMatch of winMenu
            set clickedMenu to true
          end if
        end if
      end try

      if clickedMenu then
        repeat 25 times
          if my isTargetWindowFront(targetName) then
            delay 0.2
            if my isTargetWindowFront(targetName) then return true
          end if
          delay 0.1
        end repeat
      end if

      set targetWin to my findSessionWindow(targetName)
      if targetWin is not missing value then
        try
          perform action "AXRaise" of targetWin
          delay 0.2
          if my isTargetWindowFront(targetName) then return true
        end try
      end if
    end tell
  end tell
  return false
end ensureTargetFrontmost

on run argv
  set targetName to item 1 of argv
  set targetMenuIdx to (item 2 of argv) as integer

  tell application "${WINDOWS_APP_NAME}" to activate
  tell application "System Events"
    if not (exists process "${WINDOWS_APP_NAME}") then return "NO_PROCESS"
    tell process "${WINDOWS_APP_NAME}"
      set frontmost to true
      if not my ensureTargetFrontmost(targetName, targetMenuIdx) then
        return "NOT_FOUND"
      end if

      try
        set closeItem to menu item "Close" of menu 1 of menu bar item "Window" of menu bar 1
        if enabled of closeItem and my isTargetWindowFront(targetName) then
          click closeItem
          return "CLOSED"
        end if
      end try

      set targetWin to my findSessionWindow(targetName)
      if targetWin is not missing value then
        try
          click (first button of targetWin whose subrole is "AXCloseButton")
          return "CLOSED"
        end try
      end if

      return "CLOSE_FAILED"
    end tell
  end tell
end run
`;

  const idxArg = session.menuItemIndex && session.menuItemIndex > 0 ? String(session.menuItemIndex) : "0";
  const { stdout } = await execFileAsync(
    "/usr/bin/osascript",
    ["-e", script, "--", session.name, idxArg],
    { timeout: 8000 },
  );

  return stdout.trim() === "CLOSED";
}

export async function openConnectionCenter(): Promise<void> {
  if (process.platform !== "darwin") {
    return;
  }

  const script = `
tell application "${WINDOWS_APP_NAME}" to activate
tell application "System Events"
  repeat 20 times
    if exists process "${WINDOWS_APP_NAME}" then exit repeat
    delay 0.1
  end repeat
  if not (exists process "${WINDOWS_APP_NAME}") then return
  tell process "${WINDOWS_APP_NAME}"
    set frontmost to true
    try
      set w to window "Windows App"
      perform action "AXRaise" of w
      return
    end try
    try
      click menu item "Connection Center" of menu 1 of menu bar item "Window" of menu bar 1
    end try
  end tell
end tell
`;

  await execFileAsync("/usr/bin/osascript", ["-e", script], {
    timeout: COMMAND_TIMEOUT_MS,
  });
}

function isPermissionError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return msg.includes("-25211") || msg.includes("-1743") || msg.includes("assistive") || msg.includes("not authorized");
}

function parseEstablishedEndpoints(lsofOutput: string): Array<{ ip: string; port: string }> {
  const results: Array<{ ip: string; port: string }> = [];
  for (const line of lsofOutput.split(/\r?\n/)) {
    const match = line.match(/->(?:\[([^\]]+)\]|([^:\s]+)):(\d+)\s*\(ESTABLISHED\)/);
    if (!match) continue;
    const ip = match[1] ?? match[2];
    const port = match[3];
    if (ip && port) {
      results.push({ ip, port });
    }
  }
  return results;
}

export async function listSavedBookmarks(forceRefresh = false): Promise<SavedBookmark[]> {
  if (process.platform !== "darwin") {
    return [];
  }

  const entries = await getBookmarksCached(forceRefresh);
  return entries.map((e) => ({
    id: e.id,
    name: e.name,
    host: e.host || undefined,
    username: e.username,
    matchIndex: e.matchIndex,
  }));
}

export async function connectSavedDevice(
  deviceName: string,
  matchIndex = 1,
  username?: string,
): Promise<void> {
  if (process.platform !== "darwin") {
    return;
  }

  if (username?.trim()) {
    recentConnectedUserByDevice.set(deviceName, username.trim());
  }

  const safeMatchIndex = Math.max(1, Math.floor(matchIndex) || 1);
  const script = `
on findConnectionCenterWindow(winList)
  tell application "System Events"
    repeat with w in winList
      try
        set {ww, wh} to size of w
        if ww > 300 and wh > 200 then
          if (count of splitter groups of w) > 0 or (count of toolbars of w) > 0 then
            return w
          end if
        end if
      end try
    end repeat
  end tell
  return missing value
end findConnectionCenterWindow

on getTileLabel(el)
  tell application "System Events"
    try
      set d to description of el
      if d is not missing value and (d as text) is not "" then return d as text
    end try
    try
      set t to title of el
      if t is not missing value and (t as text) is not "" then return t as text
    end try
    try
      set n to name of el
      if n is not missing value and (n as text) is not "" then return n as text
    end try
    try
      set v to value of el
      if v is not missing value and (v as text) is not "" then return v as text
    end try
    return ""
  end tell
end getTileLabel

on collectMatchingGroups(containerEl, devName, foundTiles, desiredIdx, depth)
  if depth > 3 or (count of foundTiles) >= desiredIdx then return foundTiles
  tell application "System Events"
    try
      set grpList to groups of containerEl
      set grpCount to count of grpList
      if grpCount > 0 then
        set descList to description of every group of containerEl
        repeat with i from 1 to grpCount
          try
            set d to item i of descList
            if d is not missing value and (d as text) contains devName then
              set end of foundTiles to (item i of grpList)
              if (count of foundTiles) >= desiredIdx then return foundTiles
            end if
          end try
        end repeat
      end if
    end try
    try
      set childLists to lists of containerEl
      repeat with subList in childLists
        set foundTiles to my collectMatchingGroups(subList, devName, foundTiles, desiredIdx, depth + 1)
        if (count of foundTiles) >= desiredIdx then return foundTiles
      end repeat
    end try
  end tell
  return foundTiles
end collectMatchingGroups

on findDeviceTilesFast(winEl, devName, desiredIdx)
  set foundTiles to {}
  tell application "System Events"
    try
      set collectionList to list 1 of scroll area 1 of group 1 of splitter group 1 of winEl
      set foundTiles to my collectMatchingGroups(collectionList, devName, foundTiles, desiredIdx, 0)
    end try
  end tell
  return foundTiles
end findDeviceTilesFast

on findDeviceTilesFallback(winEl, devName, desiredIdx)
  set foundTiles to {}
  tell application "System Events"
    try
      set allElems to entire contents of group 1 of splitter group 1 of winEl
    on error
      try
        set allElems to entire contents of splitter group 1 of winEl
      on error
        return foundTiles
      end try
    end try
    repeat with el in allElems
      try
        set r to role of el
        if r is "AXGroup" or r is "AXRow" or r is "AXCell" then
          if my getTileLabel(el) contains devName then
            set {ew, eh} to size of el
            if ew > 80 and eh > 24 then
              set end of foundTiles to el
              if (count of foundTiles) >= desiredIdx then return foundTiles
            end if
          end if
        end if
      end try
    end repeat
  end tell
  return foundTiles
end findDeviceTilesFallback

on pickTargetTile(tileList, desiredIdx)
  set cnt to count of tileList
  if cnt is 0 then return missing value
  if cnt >= desiredIdx then
    return item desiredIdx of tileList
  else
    return item 1 of tileList
  end if
end pickTargetTile

on switchToDevicesTab(winEl)
  tell application "System Events"
    try
      set sidebarTable to table 1 of scroll area 1 of splitter group 1 of winEl
      repeat with r in rows of sidebarTable
        try
          set btn to button 1 of UI element 1 of r
          if my getTileLabel(btn) contains "Devices" then
            click btn
            return true
          end if
        end try
      end repeat
    end try
    try
      click menu item "Devices" of menu 1 of menu bar item "View" of menu bar 1
      return true
    end try
  end tell
  return false
end switchToDevicesTab

on findSearchField(winEl)
  tell application "System Events"
    try
      repeat with tf in text fields of toolbar 1 of winEl
        return tf
      end repeat
    end try
    try
      repeat with grp in groups of toolbar 1 of winEl
        repeat with tf in text fields of grp
          return tf
        end repeat
      end repeat
    end try
  end tell
  return missing value
end findSearchField

on filterWithSearch(winEl, queryText)
  tell application "System Events"
    try
      set searchField to my findSearchField(winEl)
      if searchField is not missing value then
        set focused of searchField to true
        set value of searchField to queryText
        return true
      end if
    end try
  end tell
  return false
end filterWithSearch

on clearSearchSilently(winEl, queryText)
  tell application "System Events"
    try
      set searchField to my findSearchField(winEl)
      if searchField is not missing value then
        if (value of searchField as text) is queryText then
          set value of searchField to ""
        end if
      end if
    end try
  end tell
end clearSearchSilently

on run argv
  set targetDeviceName to item 1 of argv
  set targetMatchIndex to (item 2 of argv) as integer

  tell application "${WINDOWS_APP_NAME}" to activate
  tell application "System Events"
    if not (exists process "${WINDOWS_APP_NAME}") then
      repeat 30 times
        if exists process "${WINDOWS_APP_NAME}" then exit repeat
        delay 0.15
      end repeat
    end if
    if not (exists process "${WINDOWS_APP_NAME}") then error "Windows App did not launch."

    tell process "${WINDOWS_APP_NAME}"
      set frontmost to true

      try
        set winMenu to menu 1 of menu bar item "Window" of menu bar 1
        set itemNames to name of every menu item of winMenu
        set foundAnchor to false
        repeat with i from 1 to count of itemNames
          set n to item i of itemNames
          if n is missing value then
            if foundAnchor then exit repeat
          else
            set ns to n as text
            if ns is "Connection Center" then
              set foundAnchor to true
            else if foundAnchor and ns is targetDeviceName then
              click menu item i of winMenu
              return "FOCUSED"
            end if
          end if
        end repeat
      end try

      set winNames to {}
      try
        set winNames to name of every window
      end try

      set ccWin to missing value
      if winNames contains "Windows App" then
        try
          set ccWin to window "Windows App"
        end try
      end if
      if ccWin is missing value then
        set ccWin to my findConnectionCenterWindow(windows)
      end if
      if ccWin is missing value then
        try
          click menu item "Connection Center" of menu 1 of menu bar item "Window" of menu bar 1
        end try
        repeat 30 times
          delay 0.06
          try
            set ccWin to window "Windows App"
            exit repeat
          end try
          set ccWin to my findConnectionCenterWindow(windows)
          if ccWin is not missing value then exit repeat
        end repeat
      end if
      if ccWin is missing value then error "Could not open Connection Center."

      try
        perform action "AXRaise" of ccWin
      end try

      set matches to my findDeviceTilesFast(ccWin, targetDeviceName, targetMatchIndex)
      if (count of matches) < targetMatchIndex then
        my switchToDevicesTab(ccWin)
        delay 0.15
        set matches to my findDeviceTilesFast(ccWin, targetDeviceName, targetMatchIndex)
      end if
      if (count of matches) < targetMatchIndex then
        set matches to my findDeviceTilesFallback(ccWin, targetDeviceName, targetMatchIndex)
      end if

      set usedSearch to false
      set targetEl to my pickTargetTile(matches, targetMatchIndex)
      set px to 0
      set py to 0
      set sw to 0
      set sh to 0
      set isVisible to false

      if targetEl is not missing value then
        try
          set {px, py} to position of targetEl
          set {sw, sh} to size of targetEl
          set {wx, wy} to position of ccWin
          set {ww, wh} to size of ccWin
          if sw > 0 and sh > 0 then
            set cx0 to px + (sw / 2)
            set cy0 to py + (sh / 2)
            set isVisible to (cx0 > wx and cx0 < (wx + ww) and cy0 > (wy + 80) and cy0 < (wy + wh))
          end if
        end try
      end if

      if targetEl is missing value or (not isVisible) then
        set usedSearch to my filterWithSearch(ccWin, targetDeviceName)
        if usedSearch then
          repeat 12 times
            delay 0.06
            set matches to my findDeviceTilesFast(ccWin, targetDeviceName, targetMatchIndex)
            if (count of matches) is 0 then
              set matches to my findDeviceTilesFallback(ccWin, targetDeviceName, targetMatchIndex)
            end if
            set targetEl to my pickTargetTile(matches, targetMatchIndex)
            if targetEl is not missing value then exit repeat
          end repeat
          if targetEl is not missing value then
            set {px, py} to position of targetEl
            set {sw, sh} to size of targetEl
          end if
        end if
      end if

      if targetEl is missing value then error "Device not found in Connection Center."

      -- "connected" is a read-only System Events property; use didConnect.
      set cx to (px + (sw / 2)) as integer
      set cy to (py + (sh / 2)) as integer
      click at {cx, cy}

      set didConnect to false
      delay 0.05
      repeat 4 times
        try
          set connectMenuItem to menu item "Connect" of menu 1 of menu bar item "Connections" of menu bar 1
          if enabled of connectMenuItem then
            click connectMenuItem
            set didConnect to true
            exit repeat
          end if
        end try
        delay 0.04
      end repeat

      if not didConnect then
        try
          key code 36
          set didConnect to true
        on error
          try
            perform action "AXShowMenu" of targetEl
            delay 0.1
            click menu item "Connect" of menu 1 of targetEl
            set didConnect to true
          end try
        end try
      end if

      if usedSearch then
        try
          my clearSearchSilently(ccWin, targetDeviceName)
        end try
      end if

      return "CONNECTING"
    end tell
  end tell
end run
`;

  // Retry once on transient System Events stale-reference errors (-609 / -1719).
  let lastErr: unknown;
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      await execFileAsync(
        "/usr/bin/osascript",
        ["-e", script, "--", deviceName, String(safeMatchIndex)],
        { timeout: 12000 },
      );
      return;
    } catch (err) {
      lastErr = err;
      const msg = err instanceof Error ? err.message : String(err);
      const isTransient = msg.includes("-609") || msg.includes("-1719");
      if (isTransient && attempt < 2) {
        await new Promise((r) => setTimeout(r, 250));
        continue;
      }
      throw err;
    }
  }
  throw lastErr;
}

async function getBookmarksCached(forceRefresh = false): Promise<BookmarkEntry[]> {
  const now = Date.now();
  if (!forceRefresh && bookmarkCache && bookmarkCache.expiresAt > now) {
    return bookmarkCache.value;
  }

  try {
    await access(WINDOWS_APP_BIN);
  } catch {
    bookmarkCache = { value: [], expiresAt: now + BOOKMARK_CACHE_TTL_MS };
    return [];
  }

  const entries: BookmarkEntry[] = [];
  try {
    const { stdout: listOut } = await execFileAsync(WINDOWS_APP_BIN, ["--script", "bookmark", "list"], {
      timeout: COMMAND_TIMEOUT_MS,
    });

    const parsed: Array<{ name: string; uuid: string; matchIndex: number }> = [];
    const seenCounts = new Map<string, number>();
    for (const line of listOut.split(/\r?\n/)) {
      const m = line.match(/^"(.+)",\s*([0-9A-Fa-f-]{36})\s*$/);
      if (m) {
        const name = m[1];
        const nextCount = (seenCounts.get(name) ?? 0) + 1;
        seenCounts.set(name, nextCount);
        parsed.push({ name, uuid: m[2], matchIndex: nextCount });
      }
    }

    const batchSize = 6;
    for (let i = 0; i < parsed.length; i += batchSize) {
      const batch = parsed.slice(i, i + batchSize);
      const batchResults = await Promise.all(
        batch.map(async (item): Promise<BookmarkEntry> => {
          try {
            const { stdout: exportOut } = await execFileAsync(
              WINDOWS_APP_BIN,
              ["--script", "bookmark", "export", item.uuid],
              { timeout: COMMAND_TIMEOUT_MS },
            );
            const addrMatch = exportOut.match(/^full address:s:(.+)$/m);
            const userMatch = exportOut.match(/^username:s:(.+)$/m);
            const rawAddr = addrMatch ? addrMatch[1].trim() : "";
            const { host, port } = rawAddr ? splitHostAndPort(rawAddr) : { host: "", port: "" };
            return {
              id: item.uuid,
              name: item.name,
              host,
              port: host ? port || "3389" : "",
              username: userMatch ? userMatch[1].trim() || undefined : undefined,
              matchIndex: item.matchIndex,
            };
          } catch {
            return {
              id: item.uuid,
              name: item.name,
              host: "",
              port: "",
              matchIndex: item.matchIndex,
            };
          }
        }),
      );

      entries.push(...batchResults);
    }
  } catch {
  }

  bookmarkCache = { value: entries, expiresAt: now + BOOKMARK_CACHE_TTL_MS };
  return entries;
}

function splitHostAndPort(raw: string): { host: string; port: string } {
  if (raw.startsWith("[")) {
    const closeIdx = raw.indexOf("]");
    if (closeIdx !== -1) {
      const host = raw.slice(1, closeIdx);
      const rest = raw.slice(closeIdx + 1);
      const port = rest.startsWith(":") ? rest.slice(1) : "";
      return { host, port };
    }
  }

  const lastColon = raw.lastIndexOf(":");
  if (lastColon !== -1 && /^\d+$/.test(raw.slice(lastColon + 1))) {
    return {
      host: raw.slice(0, lastColon),
      port: raw.slice(lastColon + 1),
    };
  }
  return { host: raw, port: "" };
}

async function buildHostLookupMap(bookmarks: BookmarkEntry[]): Promise<Map<string, BookmarkEntry[]>> {
  const map = new Map<string, BookmarkEntry[]>();
  const addEntry = (key: string, entry: BookmarkEntry) => {
    const existing = map.get(key);
    if (existing) {
      existing.push(entry);
    } else {
      map.set(key, [entry]);
    }
  };

  await Promise.all(
    bookmarks.map(async (bm) => {
      if (!bm.host) return;
      const isIp = /^(\d{1,3}\.){3}\d{1,3}$/.test(bm.host) || bm.host.includes(":");
      if (isIp) {
        addEntry(`${bm.host}:${bm.port}`, bm);
        addEntry(bm.host, bm);
        return;
      }

      const ips = await resolveHostCached(bm.host);
      for (const ip of ips) {
        addEntry(`${ip}:${bm.port}`, bm);
        addEntry(ip, bm);
      }
    }),
  );

  return map;
}

async function resolveHostCached(host: string): Promise<string[]> {
  const now = Date.now();
  const cached = dnsCache.get(host);
  if (cached && cached.expiresAt > now) {
    return cached.value;
  }

  try {
    const records = await dns.lookup(host, { all: true });
    const ips = records.map((r) => r.address);
    dnsCache.set(host, { value: ips, expiresAt: now + DNS_CACHE_TTL_MS });
    return ips;
  } catch {
    dnsCache.set(host, { value: [], expiresAt: now + 30_000 });
    return [];
  }
}

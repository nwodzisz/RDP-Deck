# RDP Deck

A macOS Stream Deck plugin for [Microsoft Windows App](https://apps.apple.com/app/windows-app/id1295203466) (formerly Microsoft Remote Desktop).

If you regularly have a few RDP sessions open on a Mac, switching between fullscreen Spaces, keeping track of what's still connected, or moving a session to another monitor gets annoying pretty fast. RDP Deck puts your active and saved Windows App connections on your Stream Deck so you can see what's live, jump right to a session, launch saved machines without password prompts, cycle sessions across monitors, or disconnect them with a long press.

## Requirements

- macOS 14 or later
- Elgato Stream Deck 7.6 or later
- Microsoft Windows App installed in `/Applications`

## Actions

### Connected Device Slot (Keys)
Automatically fills with your currently connected Windows App sessions, showing the device name and username. Short press brings that session into focus (works even if it's fullscreen on another Space). Hold for half a second to move it to your next monitor, or change the hold action in settings to close/disconnect the session instead. Any device you already pinned on the same page is hidden from the live slots by default so you don't end up with duplicates.

### Pinned Device (Keys)
Pin a saved Windows App device to a specific key whether it's online or not. Press it while it's offline to connect through Windows App using your saved Keychain credentials. Once connected, the key switches to live and works just like a normal slot (short press to focus, hold to move monitors or close).

### Connected Devices Count (Keys)
Shows how many RDP sessions are currently open. Press it to open Connection Center, or set it to force a refresh.

### Connected Devices Dial (Stream Deck+)
Turn the dial to scroll through active sessions, push it to focus the selected one (or open Connection Center when nothing is connected), or tap the touch strip to move it to the next monitor. Holding the touch strip does nothing by default; you can set it to close the session in settings.

### Connected Devices Infobar (Stream Deck Neo)
Shows your live connected count on the Neo's info bar and automatically scrolls through connected device names when they don't all fit.

## Permissions (macOS)

macOS needs **Accessibility** permission for **Elgato Stream Deck** (`System Settings -> Privacy & Security -> Accessibility`) so the plugin can focus windows across Spaces, launch saved connections from Connection Center, move sessions between monitors, and close windows.

If permission isn't granted yet, the action settings panel inside the Stream Deck app shows a banner with a button to open Accessibility settings directly and a button to re-check once you turn it on. Without Accessibility enabled, the plugin can still spot active RDP connections via `lsof`, but it won't be able to control them.

## How it works

Microsoft Windows App doesn't provide a full scripting API on macOS, so the plugin combines a few native pieces under the hood:

- Session detection reads Windows App's `Window` menu (which still lists fullscreen sessions sitting on other macOS Spaces) and uses `lsof` TCP socket detection as a fallback.
- Saved devices and usernames come from Windows App's built-in `--script bookmark` command and get matched up against live sessions.
- Monitor cycling uses `NSScreen` display bounds and macOS Accessibility APIs to exit fullscreen if needed, move the window to the next display, and put it back into fullscreen.
- All visible actions share a single background polling loop (every 2 seconds by default, configurable from 1 to 10 seconds) that shuts down completely when none of the actions are on screen.

## Privacy

Everything runs locally on your Mac. There's no telemetry, no analytics, and no outbound network requests. The plugin never sees or touches your passwords; launching a pinned device triggers Windows App directly, which handles sign-in through macOS Keychain. See [PRIVACY.md](./PRIVACY.md) for the full write-up.

## Building from source

```bash
npm install
npm run build      # Bundle TypeScript into com.wdz.rdp-deck.sdPlugin/bin/plugin.js
npm run link       # Symlink into Elgato Stream Deck's Plugins folder
npm run restart    # Reload the plugin in Stream Deck
```

Other scripts:
- `npm run watch` to rebuild on file changes
- `npm run validate` to run Elgato's CLI checks on the plugin bundle
- `npm run pack` to package a `.streamDeckPlugin` file into `dist/`

## Issues & License

Run into a bug or have a feature idea? Open an issue on [GitHub](https://github.com/nwodzisz/RDP-Deck/issues).

Licensed under the [MIT License](./LICENSE).

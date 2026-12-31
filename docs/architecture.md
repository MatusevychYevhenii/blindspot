# Architecture notes

What a maintainer needs beyond `CLAUDE.md`.

## Worker messages

| Direction | `type` | `payload` |
|---|---|---|
| main → worker | `config` | `carLength`, `carLengthByModel`, `searchRangeFactor`, `showDriverCount`, `diagnosticLogs` |
| main → worker | `shutdown` | none |
| worker → main | `telemetry` | frame, blank frame with `stale: true`, or `{ connected: false }` |
| worker → main | `diag` | log line |
| worker → main | `fields` | sorted iRSDK variable names, once per run |
| worker → main | `irsdkError` | load or `startSDK()` error |

The worker writes no files; main owns all disk I/O. With `diagnosticLogs` off it posts only error lines (`lib/diag-line.js`).

On Windows there is no mock fallback.

On quit, `will-quit` is held until the worker exits, 1 s at most.

## Worker failures

`lib/worker-supervisor.js` decides, `telemetry.js` turns every status except a normal frame into `{ connected: false }`, so the bars go dark.

| What happened | Reaction |
|---|---|
| Worker crashed | restart after 0.5, 2, 5, 10, 30 s; the sixth crash in a row is final; 60 s of stable work resets the count |
| `irsdk-node` failed to load | final at once: a restart would fail the same way |
| Silent for 0.5 s with a bar on screen | bars hidden |
| Silent for 10 s | reported as failed; recovers by itself if the worker speaks again. No second worker is started: the stuck one cannot be stopped (`terminate()` aborts the process) |

"Failed" is shown on the overlay, in the tray and in settings; settings have a restart button.

## Connection state

`lib/link.js`, by the time since the last frame: under 250 ms nothing changes; from 250 ms the bars are hidden (`stale`); it is a disconnect when iRacing also says it is not running, or after 2 s.

## Per-frame processing

- Candidates: up to two cars within `searchRangeFactor` times half the sum of the two car lengths. Cars on pit road, in a pit stall, approaching the pits or not in the world are skipped; off-track cars count.
- The player is `PlayerCarIdx`, with `CamCarIdx` only as a fallback when it is missing.
- If the player is not in the frame arrays, the worker sends a blank frame so no old bar stays on screen.
- The same poll error is logged once, and the bars are blanked.
- The loop has no timer: `waitForData(16)` returns when iRacing signals a frame, then `setImmediate` lets config and shutdown messages in. While disconnected it waits 100 ms at a time. A frame found before the wait leaves its signal behind, so the next call returns at once with nothing: the loop retries immediately, and pauses 4 ms only if that repeats.
- With no frames, a heartbeat goes out once a second.
- Session string (`TrackLength`, pace car indices, `CarPath` of each driver) is read when `SessionNum` changes, after a reconnect, and every 60 frames while the track length is still unknown. When iRacing updates it, it is read again at most every 10 s, or every 1 s while the nearest car has no model.
- `frame-reader.js` does a full read on the first frame, on a new connection or when the variable layout changes (another car). It only asks for variables that exist: a missing one crashes the native module.
- `closingRate`, `sideTime`, `threeWide` and `resetForNewCar()` are computed or exported but nothing draws or calls them in the app (some go to logs or tests only).

The settings window gets every frame (when `telemetryDiag` is on); the overlay only changed ones. The top-level `overlap` and `deltaMeters` describe the nearest car and feed the settings panel; the bars use `overlapLeft/Right` and `phaseLeft/Right`.

## Mock

An 8 s cycle: clear, car left, 3-wide, car right, with different fills per side. Differences from real data: the left bar pulses during 3-wide, the right bar never pulses, and there is no driver count.

## Persisted state

- `%APPDATA%\blindspot\config.json`: written on every settings change (no atomic write). An unreadable file means defaults.
- Values are not type or range checked, only key names.
- `x`, `y`, `width`, `height` in `DEFAULTS` are unused and kept only so old files pass the filter.
- "Launch at startup" is a Windows login item, not a config key; "reset to defaults" leaves it.
- `name` and `appId` in `package.json` decide the settings folder and upgrade-in-place. Do not change them.

## Logs

In `app.getPath('logs')` (`%APPDATA%\blindspot\logs`), named `<stem>-YYYY-MM-DD.log` (UTC). Each stem gets a `[boot]` version line on its first write of a run. `lib/log-store.js` checks the size before every write: 5 MB for all `*.log` files in the folder, including those of older versions; 1 MB per stem, so a noisy log cannot push out errors; 512 KB per file, then `<stem>-YYYY-MM-DD.2.log` and so on. The oldest go first. If a file cannot be deleted, new lines are dropped rather than going over the limit. Files older than 7 days are deleted at start and whenever a new file is opened. See the table in `release-flow.md`.

Reading them:
- Start with `irsdk-diagnostics`: `[transition]` shows connect and disconnect, `[heartbeat]` shows the SDK state while no data arrives, `[rate]` the frames per second and the longest gap between frames once a minute, `[session]` the track length, `[lr]` every `CarLeftRight` change.
- `spotter-events`: `bars:` lines say what was drawn: fill, distance (+ is ahead), `STRIPED`. One line when the picture changes, then two a second while a car is alongside, then `bars: off after …` with the totals. `[overlay]` and `[settings]` lines show when the overlay was hidden and when the settings window, with its own sample bars, was open.
- Several `[boot]` lines at the same moment mean the single-instance guard failed.

## `lib/`

| File | Content |
|---|---|
| `detection.js` | nearest cars, closing rate, track length, driver count |
| `state.js` | state factory and resets |
| `process.js` | one frame in, payload out; side attribution |
| `session.js` | fields from the raw session string |
| `frame-reader.js` | reads selected iRSDK variables |
| `diag-line.js` | which log lines survive with diagnostic logs off |
| `link.js` | live, stale or lost |
| `worker-supervisor.js` | worker restarts and watchdog |
| `log-store.js` | log files with a size limit |
| `spotter-log.js` | what the bars showed, as log lines |
| `accelerator.js` | the settings hotkey: from a key press, validation, label; loaded by settings with `<script>` |
| `overlay-key.js` | "would the overlay look different" |
| `color.js` | `hexToRgba`; loaded by the overlay with `<script>` and by tests with `require` |

Outside `lib/`, `updater.js` also has no Electron dependency: `load()` is injected, so tests use a fake.

## Window details

- `screen-saver` level was dropped because it blocks the auto-hide taskbar; no level draws over exclusive fullscreen.
- Windows clips a new window to the work area, so `createOverlay()` sets the bounds a second time.
- The settings window is moved back into a visible work area each time it is shown.
- Closing windows keeps the app in the tray; only an explicit quit ends it.

## Icon

`assets/icon.svg` is the source, `assets/icon-small.svg` is its simplified version for 16-24 px. `npm run icons` renders both into `assets/icon.ico` (Windows: tray, windows, installer) and `assets/icon.png` (other systems).

The car next to the driver count is inlined in `renderer/index.html`.

## Settings preview

`drawPreview()` in `settings/settings.js` repeats the fill rules of `renderer/overlay.js`. Change both together.


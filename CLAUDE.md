# CLAUDE.md

Blindspot is a Windows Electron overlay for iRacing: a left and a right bar show how much another car overlaps you.

More detail: `docs/architecture.md`, `docs/features.md`, `docs/release-flow.md`, `docs/manual-tests.md`.

## Commands

- `npm start`: run against real iRacing telemetry (Windows).
- `npm run start:mock`: mock telemetry (`IRACING_MOCK=1`); non-Windows hosts always use the mock.
- `npm test`: unit tests (`node --test`). One test: `node --test --test-name-pattern="<name>" tests/telemetry.test.js`.
- `npm run lint`: ESLint flat config (`eslint.config.mjs`).
- `npm run build`: local NSIS installer, never publishes.
- `tests/e2e/`: Windows-only checks that `ci.yml` runs on pull requests or by hand on any branch.
- `postinstall` runs `electron-builder install-app-deps`, which only matters on Windows.

## Architecture

**Main process** (`main.js`): lifecycle, windows, tray, global hotkeys, IPC, logs, feature switches.

**Two windows, two preloads.** Keep them separate: the overlay only listens.
- Overlay (`renderer/`, `preload.js` → `window.overlay`): transparent, frameless, click-through, not focusable, no taskbar entry, level `pop-up-menu`, covers the whole primary display and refits on display changes. Reloads if its renderer crashes.
- Settings (`settings/`, `preloadSettings.js` → `window.settings`): opened from the tray, its hotkey or a second launch. Every change applies live.

**Config** (`config.js`): flat JSON in `userData/config.json`, shallow-merged over `DEFAULTS`. `load()` and `set()` drop keys that are not in `DEFAULTS`. Call `init()` inside `app.whenReady()`.

**Telemetry pipeline**
- `telemetry.js`: on Windows spawns `telemetry-worker.js`; otherwise runs the mock loop in the main process.
- `telemetry-worker.js`: owns `irsdk-node` and the poll loop. `waitForData()` blocks until iRacing has a frame, so it stays off the main thread and sets the pace.
- `lib/worker-supervisor.js`: restarts a crashed worker with growing delays, then gives up visibly; hides the bars when the worker goes silent.
- `lib/link.js`: live, stale or lost, by the time since the last frame.
- `lib/frame-reader.js`: reads only the variables in `FIELDS`. A new iRSDK variable goes there (arrays also into `ARRAY_FIELDS`), or it is `undefined`.
- `lib/telemetry-core.js`: facade over `detection.js`, `state.js`, `process.js`, `session.js`.
- `lib/car-lengths.js`: length by `CarPath`, each with a source. No source or conflicting ones: leave the model out, `carLength` from settings is used.
- `lib/spotter-log.js`: what the bars showed, in words, for the log. It repeats the fill rules of `renderer/overlay.js`.
- `lib/overlay-key.js`: `main.js` sends a frame to the overlay only when this key changes. A new drawn value must be added to the key.

**Overlap and sides** (`lib/process.js`)
- `overlap = clamp01(1 - |delta| / reach)`; `reach` = half the sum of the two car lengths; `delta` = wrapped `CarIdxLapDistPct` difference × track length. It sets the fill height.
- The sign of `delta` anchors the fill: top if the other car is ahead, bottom if behind.
- Unknown track length: the side still shows, with an empty fill. Never guess a length.
- iRSDK has no lateral position, only `CarLeftRight`. The state keeps `sideAttr.{leftIdx, rightIdx}`: one side takes the nearest car; 3-wide keeps the car that already had a side and gives the other one the second nearest. With no history the sides cannot be known: `sidesUnknown` is set and both bars are striped. Never guess a side.
- `sideAttr` is cleared on disconnect and on `SessionNum` change.

**Updater** (`updater.js`): `electron-updater` against this repo's GitHub releases. Checks 15 s after start and on button; downloads only on button; installs on button or on quit. Loaded only when the app is packaged and `checkUpdates` is on. No token, so a private repo gives 404: one log line, no popup.

## Feature switches

Every feature except the overlap bars has a boolean in `DEFAULTS` (list in `docs/features.md`). To add one:
1. `config.js`: add the key with the default that keeps the old behaviour (usually `true`), so old configs lose nothing.
2. `settings/settings.html`: checkbox with `id` = key; add the key to `CHECKBOX_FIELDS` in `settings/settings.js`.
3. Apply it without restart: `applyFeatures()` (main), `cfg` (overlay renderer), or the worker. A worker key goes in both `workerConfig()` (`telemetry.js`) and the worker's `config` handler.
4. Extend the `switches` list in `tests/e2e/overlay-window.js`.

## Gotchas

- The single-instance loser calls `app.exit(0)`, not `app.quit()`: `quit` is async, so the duplicate would still start the SDK worker.
- Never `worker.terminate()`: inside native `waitForData` it aborts the whole process. Post `shutdown` and wait (`stopTelemetry()`).
- `waitForData` must be the first SDK call of each tick. The native buffer is allocated there, so gating on `sessionStatusOK` before it deadlocks.
- No timer between reads in the worker. The SDK returns only the newest frame and Windows timers tick in steps of up to 15.6 ms, so a "16 ms" pause drops a third of the 60 frames per second. `tests/e2e/probe.js` makes timers that coarse on CI.
- iRacing stalls for fractions of a second while loading. Judge the connection by time (`lib/link.js`), not by a count of missed reads.
- No CSS transition on the bar fill: it only adds lag to data that arrives 60 times a second.
- All log writes go through `lib/log-store.js`, which keeps the whole folder under 5 MB. Never append to a log file directly.
- `globalShortcut.register()` always fails while shortcuts are suspended (settings suspend them while the user presses a new key) and throws on a malformed accelerator: use `isValidAccelerator()`.
- F12 alone cannot be a global hotkey: Windows reserves it for the debugger.
- `build.files` is an allowlist. A new top-level folder must be added there and in `scripts/check-package.js`.
- No `forward: true` on `setIgnoreMouseEvents`: it installs a global mouse hook.
- Do not use `getWeekendInfo()` / `getDriverInfo()`: they re-parse the whole YAML every call, and one odd driver name breaks it. Use `parseSessionString()`.
- Keep `autoEnableTelemetry: false`, or iRacing starts writing `.ibt` files.
- SVG icons are inlined in the HTML: `fill="currentColor"` does not work through `<img>`.
- CSP has no `unsafe-inline`: no `style="..."` or `<style>`. Toggle a class (`.hidden` in settings); `el.style.x = ...` from JS is fine.
- `asarUnpack` must cover `@irsdk-node/native/prebuilds`: a `.node` file cannot load from `app.asar`.
- `overrides` in `package.json` replaces vulnerable versions pulled by `@irsdk-node/native` and `electron-builder`. Drop an entry when the parent package asks for a fixed version itself.
- CI and release are pinned to `windows-2022`: newer MSVC crashed (C1001) building `@irsdk-node/native`.
- CI `bash` steps run with `-eo pipefail`: a `grep` with no match fails the step.

## Security guardrails

- Every `BrowserWindow`: `sandbox: true`, `contextIsolation: true`, `nodeIntegration: false`.
- Navigation and `window.open` are denied for all web contents. External links would need `shell.openExternal` with an allowlist.
- The `DEFAULTS` allowlist is the only filter on settings coming from the renderer.
- Both HTML files carry the same strict CSP (`connect-src 'none'`). Changing it needs a security review.
- GitHub Actions are pinned to full commit SHAs. The release token with `contents: write` stays in a job that runs no npm code.
- The installer is unsigned: whoever can publish a release can push code to installs. Do not add other update feeds.

## Conventions

- Source comments are in Ukrainian. Window titles and tray menu are English; settings window texts are Ukrainian.
- `lib/` has `// @ts-check` and JSDoc, and never requires `electron`.
- Detection logic stays out of the overlay renderer.
- Handlers that need a packaged app return a `dev-mode` result otherwise.
- The code is the source of truth. When behaviour changes, update the docs in the same PR.

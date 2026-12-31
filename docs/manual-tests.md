# Manual tests

`npm test` covers the detection maths, side attribution, config, frame reading, overlay key, connection state, log size limit, hotkey rules, worker restarts and updater states. `tests/e2e` (Windows CI) covers the real worker against a fake iRacing with coarse Windows timers, the start of the packaged app, the overlay window in mock mode with its switches and crash recovery, and an update download from a local server. The cases below need Windows, iRacing or eyes.

## Install

- [ ] Install over v0.3.1: colours, sizes, car length and widget position are kept.
- [ ] A downloaded installer shows SmartScreen; "More info → Run anyway" works.
- [ ] Icon is right in the installer, Start menu, tray, Alt-Tab and settings title bar.
- [ ] A second launch only opens settings.
- [ ] "Запускати з Windows" starts the app after a reboot, with the overlay full-screen.

## In iRacing (borderless)

- [ ] Bars draw over the game and clicks pass through them.
- [ ] Auto-hide taskbar still pops up.
- [ ] Car left, then car right: correct side; fill at the top when it is ahead, bottom when behind, height matching the view.
- [ ] On track, settings → «Кадрів за секунду» is 58-60.
- [ ] The bar follows the other car with no visible lag or jitter.
- [ ] `irsdk-diagnostics` has a `[cars]` line with your model and length. In settings, the live data block shows both lengths.
- [ ] A slow pass of the same model, then of another one: the bar empties when the bumpers separate. `spotter-events`: the first and last distance of each event is close to its "empty at".
- [ ] 3-wide after one car was alongside alone: both bars, different fills, sides not swapped.
- [ ] 3-wide at once (race start): striped bars, then normal ones when a car leaves.
- [ ] Joining a session and getting in the car: no short disconnect in `irsdk-diagnostics`.
- [ ] Two cars on one side: that bar pulses.
- [ ] No leftover bar after the car leaves, after a tow, in the garage or after closing iRacing.
- [ ] Garage and replay: note what bars and driver count show; nothing is stuck.
- [ ] Driver count matches the session, without the pace car on a rolling start.
- [ ] Session change (practice → race) and car change: bars and count still work.
- [ ] Quit Blindspot while driving: no crash dialog.
- [ ] Task Manager on track: CPU near 6% of one core, no GPU load, memory near 300 MB (v0.5.0 baseline).

## Screen

- [ ] 100%, 125%, 150% scaling: overlay covers the screen, bars centred, outlines complete.
- [ ] Multi-monitor: bars on the primary display; change primary or resolution and they follow.
- [ ] Unplug the monitor holding the settings window, reopen it: it is visible.
- [ ] Driver count: snap buttons and scale keep it on screen.

## Switches (turn off, check, turn on; no restart; survives restart)

- [ ] `hideWhenClear` off: empty outlines stay.
- [ ] `twoCarPulse` off: two cars on one side give a steady bar.
- [ ] `showDriverCount` off: widget gone.
- [ ] Choose a new settings key: it opens settings while iRacing has focus, also after a restart. A key held by another program is refused.
- [ ] Each hotkey switch off: that key does nothing and other programs can use it.
- [ ] `telemetryDiag` off: live data block hidden.
- [ ] After a race: `spotter-events` has distance and fill for each car alongside; the logs folder is under 5 MB.
- [ ] `diagnosticLogs` off: diagnostic log files stop growing.
- [ ] `checkUpdates` off: button inactive, status "вимкнено".

## Updater (installed build)

- [ ] Private repo: status says releases are unavailable, no popup.
- [ ] Public repo, newer release published: found, tray shows "Update to v…".
- [ ] Download → "Перезапустити і встановити": new version starts (finish the installer if it opens), settings kept.
- [ ] Download, then quit instead: the new version is installed afterwards.
- [ ] Offline: a status message, the app keeps working.

# Features

Defaults are from `config.js`. All changes apply without a restart. "Reset to defaults" restores every key here.

## Overlap bars (no switch)

A bar appears on the side where iRacing's `CarLeftRight` reports a car. A light line marks the moving edge of the fill. The fill height is the overlap: full means door to door. It sits at the top when the other car is ahead and at the bottom when behind. The overlay shows no number.

| Key | Default | Meaning |
|---|---|---|
| `color`, `opacity` | `#ff8c1a`, `0.9` | fill |
| `barWidth`, `barHeight` | `36`, `480` px | size; centred vertically |
| `barInset` | `132` px | distance from the screen edge |
| `borderRadius` | `8` | corners |
| `borderColor`, `borderOpacity` | `#5a6a7a`, `0.25` | outline |
| `carLengthByModel` | `true` | length of each car from the table in `lib/car-lengths.js` |
| `carLength` | `4.7` m (3.5–6.5) | length of a model that is not in the table, or of every car when `carLengthByModel` is off |
| `searchRangeFactor` | `1.5` (1.0–3.0) | search distance in car lengths |

The bar is empty when the cars are half the sum of their lengths apart. An old config with a `carLength` other than 4.7 starts with `carLengthByModel` off, so a length set by hand keeps working.

Limits:
- If iRacing does not report a car alongside, there is no bar.
- iRacing's telemetry has no car dimensions. The table holds published lengths, which may differ from the 3D model by a few centimetres, and sources differ on whether a splitter or wing counts.
- Which point of a car `CarIdxLapDistPct` refers to is not documented. Between two cars of the same model it cancels out; between different models it can shift the bar by an unknown amount. Another overlay's recordings of two MX-5s put the spotter's own "alongside" edge within 0.25 m of one car length.
- A driver who joins or changes car mid-session: the previous length, or the one from settings, is used for up to 10 s.
- 3-wide formed with no car alongside before it: iRacing does not say which car is on which side, so both bars are full height and striped, with no overlap amount, until one car leaves.
- Two cars on one side: the fill follows the nearer one.
- Until the track length is known the bar is empty.
- With no fresh data for 250 ms the bars are hidden.
- Primary display only. Exclusive fullscreen is not supported.

## Hide when clear: `hideWhenClear` (`true`)

With no car alongside, nothing is drawn. Off: both outlines stay on screen, also when iRacing is not connected.

## Two-car pulse: `twoCarPulse` (`true`)

The bar pulses when iRacing reports two cars on that side.

## Driver count: `showDriverCount` (`true`)

Car icon and the number of cars in the world, including yours and cars in the pits, without the pace car. Shown also in the garage; hidden when disconnected; `—` when unknown.

| Key | Default | Meaning |
|---|---|---|
| `driverCountLeft`, `driverCountTop` | `null` (8 px) | position, kept on screen |
| `driverCountScale` | `1.0` (0.5–2.0) | size |
| `driverCountColor` | `#ff8c1a` | icon and number |

Limits: the "right", "bottom" and "centre" buttons use the size of the screen the settings window is on; "centre" puts the widget's top edge at mid-height. The mock shows `—`.

## Hotkeys: `hotkeyToggle`, `hotkeySettings`, `hotkeyQuit` (all `true`), `hotkeySettingsKey` (`Control+Shift+F9`)

`Ctrl+Shift+H` shows or hides the overlay, `Ctrl+Shift+F9` or the key you choose opens settings (it does not close them), `Ctrl+Shift+Q` quits. Off releases the key. If another program holds a key, settings say so next to its switch, the tray tooltip and menu mention it, and `runtime-errors` gets a line. Opening settings tries again.

The settings key is chosen by clicking it in settings and pressing a new one. It is tried at once; a taken one is refused and the old one stays. Accepted: two of Ctrl, Alt, Shift with a letter, digit, arrow or navigation key; Ctrl or Alt with F1–F12 (not Alt+F4); F13–F24 alone. "Reset to defaults" brings back the original key.

The tray menu always works.

## Live telemetry in settings: `telemetryDiag` (`true`)

Connection state, `CarLeftRight`, distance to the nearest car, overlap %, frames per second, frame counter and the iRSDK error if any. Use it to tell "not connected" from "nobody is alongside". If telemetry failed for good, a message with the reason and a restart button is at the top of settings, whatever this switch says.

## Updates: `checkUpdates` (`true`)

Settings → Оновлення. Installed app only. Checks 15 s after start and on button; downloads only on button; installs on "restart and install" or when you quit. A ready update adds "Update to v…" to the tray menu; there are no popups. Off: nothing is loaded or checked, a running download is cancelled. No periodic check. Needs a public repo (`release-flow.md`).

## Diagnostic logs: `diagnosticLogs` (`true`)

Writes SDK, field and spotter logs on this PC only: up to 7 days, at most 5 MB for the whole folder. When off, errors are still written.

## Launch at startup (not a config key)

Settings → Програма. A Windows login item, off until you turn it on; installed app only.

## Always on

- One instance: a second launch opens the settings of the first.
- Tray icon: click opens settings; menu has Settings, Show / Hide, Quit.

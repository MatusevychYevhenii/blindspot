# Blindspot

A Windows overlay for iRacing. When a car is alongside, a bar appears on the left or right of the screen, and the **fill of the bar shows how much that car overlaps you**. A full bar means door to door. The fill sits at the top when the other car is ahead and at the bottom when it is behind. There is no percent number on the overlay.

**Striped bars** on both sides mean cars on both sides at once, when iRacing gives no way to tell which car is on which side. They turn into normal fills once one of the cars has been alongside alone.

iRacing's built-in Visual Spotter only lights LEFT / RIGHT; it does not show the amount.

## Install

Windows only.

1. Download `Blindspot-Setup-X.Y.Z.exe` from this repo's GitHub Releases.
2. Run it. The installer is unsigned, so Windows SmartScreen may warn: click **More info → Run anyway**.
3. If it asks who to install for, "Only for me" needs no admin rights.
4. Start Blindspot, then iRacing.

Use **borderless** display mode in iRacing. Exclusive fullscreen is not supported: the overlay cannot draw over it. The bars appear on your primary monitor.

Blindspot stays in the system tray. Click the icon for settings; right-click to hide the overlay or quit.

## Car length

The overlap uses the length of your car and of the car alongside, looked up by model in [`lib/car-lengths.js`](lib/car-lengths.js) (101 models, each with a source, mostly iRacing's own manuals). A model that is not in the table uses the length from **Settings → Точність перекриття** (4.7 m by default). To use one length for every car, turn off «Довжина за моделлю машини» there.

## Hotkeys

| Key | Action |
|---|---|
| `Ctrl+Shift+F9` (you can change it) | Open settings |
| `Ctrl+Shift+H` | Show / hide the overlay |
| `Ctrl+Shift+Q` | Quit |

If another program already holds a key, settings say so next to it. To change the settings hotkey, open settings from the tray icon, click the key next to «Відкрити налаштування» and press a new combination.

## Features and switches

The bars are always on. Everything else can be turned on or off in settings.

| Feature | Default |
|---|---|
| Hide the bars when nobody is alongside | on |
| Pulse when two cars are on one side | on |
| Driver count (car icon and number) | on |
| `Ctrl+Shift+H` hotkey | on |
| Settings hotkey | on |
| `Ctrl+Shift+Q` hotkey | on |
| Live telemetry in the settings window | on |
| Updates from inside the app | on |
| Diagnostic logs (up to 7 days and 5 MB in total, on your PC only) | on |
| Start with Windows | off |

Bar colour, size, position and opacity are in settings too.

## Updating

- Installing a new version over an old one keeps your settings (stored in `%APPDATA%\blindspot`).
- **v0.3.1 and older** must be updated by hand once, with the installer from GitHub Releases.
- Later versions update from **Settings → Оновлення**: check, download, then restart and install. Nothing is downloaded until you press the button.

## Problems

If no bar appears, open Settings → Живі дані з iRacing: it shows whether iRacing is connected and what its spotter reports. «Кадрів за секунду» should be close to 60 on track.

If the overlay says «Бари не працюють», open settings: they show the reason and a restart button. Logs: Settings → Програма → «Відкрити папку логів».

## Development

```
npm install
npm run start:mock   # simulated telemetry, no iRacing needed
npm start            # real iRacing (Windows)
npm test             # unit tests
npm run lint
npm run build        # local Windows installer, does not publish
```

See `CLAUDE.md`, `docs/architecture.md` and `docs/release-flow.md`.

## License

[MIT](LICENSE). Third-party notices: [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).

iRacing is a trademark of its owner. This project is not affiliated with it.

# Release flow

Releases are GitHub releases of this repo.

1. Pull requests run `ci` on `windows-2022`: lint, unit tests, end-to-end telemetry, overlay window and updater tests, a start of the packaged app, syntax check.
2. Bump `version` in `package.json` and `package-lock.json`, add a `CHANGELOG.md` entry and `docs/releases/vX.Y.Z.md`; merge.
3. Run the `release` workflow by hand on `main` (`gh workflow run release.yml`; the workflow itself does not check the branch). It fails if the notes file is missing or a release or draft for that version exists.
4. It runs unit tests, builds, checks that the package holds only the app's own files (`scripts/check-package.js`), the unpacked native binary and `app-update.yml`, and creates a **draft** release with `Blindspot-Setup-X.Y.Z.exe`, `.exe.blockmap`, `latest.yml`, the notes and the installer's SHA-256.
5. Check the draft's target commit, install it on a Windows PC with iRacing (`manual-tests.md`), then publish it by hand as a normal (latest) release. GitHub creates the tag then.

A draft built before later merges does not include them. Delete it and run the workflow again.

The installer is unsigned, so SmartScreen warns. It is per-user NSIS.

## In-app updates

The installed app reads this repo's latest published release (`build.publish` in `package.json`). Drafts and pre-releases are not offered.

- `latest.yml` names the installer and its SHA-512; a download that does not match is refused. The blockmap lets the updater download only changed parts.
- Keep all three files on every release.
- The repo must be **public**: the app has no token. While it is private the check fails quietly with 404, and settings say releases are unavailable.
- Installs up to v0.3.1 cannot update this way and need one manual install.

**How to prove the updater:** with an updater-capable version installed, publish the next version. It must arrive through the app (check, download, restart and install), not through a manual installer.

## Logs

In `%APPDATA%\blindspot\logs`, `<stem>-YYYY-MM-DD.log`, at most 5 MB in total and 7 days. Settings → Програма → «Відкрити папку логів».

| Stem | Contents | With diagnostic logs off |
|---|---|---|
| `runtime-errors` | crashes, unhandled rejections, overlay crashes, update errors, taken hotkeys | written |
| `irsdk-load-errors` | `irsdk-node` failed to load or start | written |
| `irsdk-diagnostics` | SDK boot, connect/disconnect, heartbeats, session, worker crashes, poll errors | only the errors |
| `irsdk-fields` | iRSDK variable names | off |
| `spotter-events` | distance, fill and striped mode of the bars; changes of connected, on track and `CarLeftRight`; overlay hidden, settings open | off |

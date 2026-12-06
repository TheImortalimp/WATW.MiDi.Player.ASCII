# Security policy

## Model

WATW.MiDi.Player.ASCII is a local desktop app. It loads no remote code and sends no telemetry.

* Electron is run with `contextIsolation: true`, `sandbox: true` and `nodeIntegration: false`.
* The UI is served from a custom `app://watw/` origin that maps only to the app's own `src/renderer`, `samples` and `soundfonts` folders, with path-traversal checks.
* Every response carries a strict Content-Security-Policy (`default-src 'self'`, no remote origins).
* The permission handler grants only `midi` (and `midiSysex`) to the app's own origin and denies everything else.
* The main process reads a file only if the user chose it (open dialog, drag and drop, file association) or it is in the recent list, only for the extensions `.mid .midi .kar .rmi`, and only up to a size cap.
* TLS and certificate validation are never disabled, in the app or in the build scripts. The SoundFont fetch script verifies a pinned SHA-256.

## Reporting a vulnerability

Please open a private security advisory on GitHub (Security tab of this repository) or contact the maintainer through https://www.imortalimp.nl. Do not publish details before a fix is available.

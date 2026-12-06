# Security

WATW MiDi Player ASCII is a local desktop program that reads MIDI files and makes sound. This file says what is done to keep it safe, what that does not cover, and what to do if you find a problem.

## If you find a problem

This repository is **archived** (read-only) with the 1.0.0 release. GitHub takes no issues, pull requests or security advisories on an archived repository, so a report cannot be filed here while it is archived.

* You can write to the author through <https://www.imortalimp.nl>. There is no promise of an answer, a fix or a time frame.
* The code is public domain, so you may fix it yourself and publish your own build or fork, with no permission needed.
* Until then, the safest way to run the program is the zip, unpacked in a folder you can delete, with no administrator rights. The program makes no network connection of its own (see below).

## What the program does

**The window**

* The page runs in a sandboxed renderer with `contextIsolation: true`, `sandbox: true` and `nodeIntegration: false` (also in workers and sub-frames). `webSecurity` is on, insecure content is off, `webviewTag` is off and attaching a webview is refused.
* The developer tools exist only when the program is started with `--dev`.
* Only one copy runs at a time. A second start hands its MIDI file to the first and quits.

**What the page can load**

* The page and everything it uses come from one custom origin, `app://watw/`, which serves three folders and nothing else: the program's own `src/renderer`, the demo `samples` and the `soundfonts` folder. Only `GET` and `HEAD` are answered; `Range` requests work; every answer is `X-Content-Type-Options: nosniff`.
* A path is refused if it has a dot segment (also as `%2e`), a Windows reserved character or device name (`CON`, `NUL`, `COM1` and so on), a trailing dot or space, or if it ends up outside its folder.
* Pages, scripts and modules carry this Content-Security-Policy, so it also applies to the workers they start:

  ```
  default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self'; worker-src 'self' blob:; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'
  ```

  Scripts cannot be inline and `eval` is not allowed. Inline *styles* are allowed, because the panels set colours with style attributes. WebAssembly is not allowed, which is why compressed `.sf3` SoundFonts do not work.

**The network**

* The program contacts nobody: no telemetry, no crash reports, no update check, no web fonts or scripts.
* The session also cancels every `http`, `https`, `ws`, `wss`, `ftp` and `file` request at the network layer, so the page stays offline even if the policy above ever slipped.
* TLS and certificate checks are never touched, in the program or in the build scripts.

**Links and windows**

* `window.open` may open only another `app://watw/` page (the panels in windows of their own, 200 to 8192 pixels) or an `https:` link without a user name and password. An `https:` link is handed to your default browser, never shown inside the program. Everything else is refused.
* The page cannot navigate away from `app://watw/`, and neither can a frame.

**Permissions**

* Only `midi` and `midiSysex` are granted, only to `app://watw/`, so that MIDI keyboards and synths can be used. Camera, microphone, location, notifications and every other permission are denied.
* Access to USB, HID and serial devices is denied.

**Files**

* The page cannot read the disk. It asks the main process, which reads only a MIDI file (`.mid`, `.midi`, `.kar`, `.rmi`, up to 64 MiB) that you chose in the file chooser, dropped on the window, opened from Explorer or the command line, or that is in your recent list, and a SoundFont (`.sf2`, `.sf3`, `.dls`, up to 512 MiB) that you chose in the SoundFont chooser.
* Saving always goes through the system's save dialog, up to 256 MiB, with a cleaned file name. Writing an executable or script type (`.exe`, `.bat`, `.cmd`, `.ps1`, `.vbs`, `.js`, `.msi`, `.dll`, `.lnk`, `.reg` and the like) is refused.
* The program's own settings and recent-files list are small JSON files in `%APPDATA%\WATW MiDi Player ASCII`. They are written through a temporary file and a rename, read only up to 1 MiB, checked before use, and a settings message from the page can be at most 64 KiB. Twelve recent files are kept.

**The bridge**

* The page talks to the main process through `window.watw`, which has 13 fixed `watw:*` channels (open, read, recent files, settings, save, SoundFont chooser, full screen and the "file opened" push), nothing generic. A message is accepted only from the top frame of an `app://watw/` page.

**The installer**

* The installer works for the current user only: no administrator prompt, and it writes only inside your own profile and your own registry hive (`HKCU`): the program folder you chose, a desktop and a Start-menu shortcut, the uninstall entry with a small key that remembers the folder, and the file type entries (one file class, `WATW.MiDi.Player.ASCII.Sequence`, and the *Open with* list of `.mid`, `.midi`, `.kar` and `.rmi`).
* It never changes the Windows *default app* choice. The uninstaller removes everything listed above and keeps your settings folder. The rules are in `build/installer.nsh`.
* The zip build installs nothing and registers nothing.

## What this does not cover

* **A compromised page.** If someone ever got code to run inside the page, it could name the full path of any existing file on your disk that ends in `.mid`, `.midi`, `.kar` or `.rmi`, add it to the recent list and read it. It could not read any other kind of file and could not reach the network, and a save still needs your click in the save dialog.
* **A MIDI or SoundFont file made to break the parser.** The files are parsed by this program's own JavaScript in the sandboxed page, and sizes are capped, but the parsers were not fuzzed or audited. The worst case should be a crash of the window, not access to your computer.
* **Unsigned program.** Windows cannot tell you who made the download. Compare the SHA-256 checksum with `SHA256SUMS.txt` on the release page, or build it yourself.
* **Old Electron.** The program ships Electron 45.6.1 (Chromium 156) as it was in December 2026. As the repository is archived, it will not be updated, and Chromium bugs found later stay in it. If you keep using it for a long time, rebuild with a newer Electron.
* **The build tools.** `npm audit` on 6 December 2026 listed 12 advisories (11 moderate, 1 high) in packages that electron-builder pulls in (`glob`, `minimatch` and `tar`, reached through `@electron/asar`, `rimraf` and similar). These are tools that run when the installer is built; they are not part of the program you download, and nothing was listed for Electron, SpessaSynth or fflate. The `glob` and `minimatch` advisories can only be cleared by moving electron-builder back to 25.1.0, a breaking change, and the `tar` one has a plain `npm audit fix`. Neither was applied, so that the 0.1.0 build stays exactly the one that was tested.
* **Third-party code.** The parts other people wrote are listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). They are bundled as they were published.
* **No outside review.** Nobody but the author and Copilot has audited this.

## How the rules were checked

The rules above are tested, not only written. The automated tests include `tests/shell.test.cjs`, which covers the URL and `window.open` policy, the permission grants, the path rules of `app://watw/`, the exact policy text, the file and size rules, the settings and recent-files stores, and that only the top frame of an `app://` page is trusted and the preload repeats the channel names exactly.

The program also tests itself: `--smoke-test` runs 23 checks in the real window (the packaged build included). They try path traversal and other HTTP methods against `app://watw/`, an inline script, an inline event handler, `eval`, `new Function` and a remote script against the policy, notifications, microphone, location and clipboard permissions, the window settings, `window.open` with `file:`, `http:`, `javascript:`, `data:` and `ftp:` addresses, and the file calls with a file nobody opened, a non-MIDI file, a relative path and a 70 KB settings message. The input checks run locally without opening a debugging port. Run `npm test` and `npm run smoke` to repeat them.

The SoundFont is fetched at build time from a pinned revision and its SHA-256 is checked before it is bundled.

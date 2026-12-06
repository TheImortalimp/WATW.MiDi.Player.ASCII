# 1.0.0 Full-Fixed: playtest fixes and smoke test

| What failed in 0.1.0 | What changed | What the desktop smoke test checks |
| --- | --- | --- |
| `[W]` could miss a click during a redraw. | Mouse hit testing uses the persistent panel, rather than a highlighted character that the next frame replaces. | Opens, checks and docks every one of the 22 `[W]` panels during playback, then does it again during an active recorded take. Each satellite must be a real window with its panel painted and its transport playing. This includes the scrolling MIDI event transcript in MIDI MONITOR. The take must still be present after recording ends. |
| Dragging the pencil selected ASCII text instead of drawing a longer note. | The roll captures the pointer, fixes the starting pitch and time mapping, previews the length, and commits once on release. A cancelled gesture does not edit the song. | Drags with Chromium mouse input and checks for no text selection, one undo step, and the exact note-on and note-off ticks in the exported MIDI. |
| `[M]` and `[S]` could turn on but miss the second click during playback. | Their hit target now survives meter and highlight redraws, in the main window and in the shared satellite view. | With the real audio engine playing a two-layer song, presses and releases across redraws for mute, unmute, solo and unsolo; checks the latch and the audible layers after each click, and that the clock advances. |

## Repeat the test

From the repository with dependencies, worklets and SoundFont present, run `npm test`, then `npm run smoke`. To test a packaged copy, run this in PowerShell from the folder containing the **player**, not the setup EXE:

```powershell
$report = Join-Path $env:TEMP 'watw-1.0.0-smoke.json'
$p = Start-Process -FilePath '.\WATW MiDi Player ASCII.exe' -ArgumentList ('"--smoke-test=' + $report + '"') -Wait -PassThru
$p.ExitCode
Get-Content -LiteralPath $report -Raw
```

Success is exit code `0`, `ok: true`, and `mousePencil`, `liveMixerMouse` and `liveSatelliteMouse` all true. The report includes the pitch and tick range, and lists the panel IDs tested in each transport mode. The smoke run uses a separate profile. It runs the original shell and in-app self-tests as well.

On the unchanged 0.1.0 renderer the same regression test produced **no exported drag note**, **mute still latched on the second click**, and **no Now Playing satellite** when a redraw fell between press and release. On the fixed renderer the drag exported MIDI pitch **67**, ticks **1680 to 3960** at 480 PPQ (19 sixteenth-note steps); both mixer controls released and **44/44 satellite open/dock cycles** passed.

The [release smoke report](https://github.com/TheImortalimp/WATW.MiDi.Player.ASCII/releases/download/v1.0.0/smoke-test.json) covers the distributed Windows builds. These are automated Chromium mouse gestures and simulated MIDI input, not a claim that a physical mouse or MIDI keyboard was manually tested.

# Notes: where this came from

These are the notes behind WATW MiDi Player ASCII: how it started, what it echoes, and why it is built the way it is. They are a story and a record, not a promise. For how to use the app see [MANUAL.md](MANUAL.md), for the release see [RELEASE.md](RELEASE.md).

## The short version

A thunderstorm seen through a window became a looping video. The video's rain, thunder and piano became an album of twelve long tracks. The album's MIDI became a visualizer made of text. The visualizer grew into this player. Each step kept the one before it, and the name stayed: **WATW** is *Weather at the Window*.

## From a rainy window to an app

1. **The window.** A video called *Weather at the Window - a loop* showed a thunderstorm with rain and a full cloudy sky. It was extended into a one-minute day-and-night cycle that loops: a misty morning, a full-sun day, an afternoon with drizzle, rain showers and a rainbow, and a night where a lightning storm brews behind clouds that the moon shines through. Every weather has its own sound, under a relaxing lo-fi piano and classical background.
2. **The album.** The sounds and moods of that loop became **Weather at the Window: Twelve Elements**, twelve tracks of six minutes or more, named after elements and planets: Fire-Flame, Summer-Heat, Earth-Life, Growth-Nature, Air-Spirit, Gravity-Space, Water-Ocean, Rain-Clouds, Mercury-Dance, Venus-Passion, Earth-Being and Mars-Endings. It has a full 1080p cover that merges all twelve names into one picture, and a different icon for every track in its tags. The first rendering leaned too hard on the ambience, a monotonous drone, so the album was rendered again with the melodies in front and the weather sounds blended in only when they suit the music. It was mastered to -17 LUFS.
3. **The sequences.** A document describes the MIDI sequences, instruments and effects of the album, and the twelve `.mid` files came with it.
4. **The visualizer.** A single HTML page played those sequences back as black-on-white text: graphs, scopes and spectrum displays drawn in ASCII, with the document as an info panel. It was dedicated to December.
5. **The app.** The page became a desktop program: any `.mid` file can be played, the file name is the title, there are more colour pairs, instruments to choose, MIDI keyboards to play, a way to start a piece from scratch and to export it. This repository.

## What it echoes

The look and feel borrow from things that were loved long before this one:

* **Trackers** and the text-mode music programs of the DOS era, where a screen full of characters was a whole instrument.
* **Shareware** and its spirit: a program you may copy, pass around and keep.
* **BBS and ASCII art**, where a picture was made of the characters at hand.
* **Oscilloscopes, spectrum analysers and goniometers**, the instruments of the studio bench, drawn here with `#`, `:` and `.`.
* **Piano-roll DAWs**, for the idea that music is a picture of notes in time.
* **General MIDI and SoundFonts**, the old agreement that lets one small file sound the same, more or less, on every machine.

None of these is copied. The point was to see how far plain characters can go.

## Why it is built the way it is

* **All text, all the way down.** Every panel draws into a grid of character cells, and so do the dialogs, the welcome screen and the buttons. One rule for everything keeps the program consistent and easy to read, and it makes the themes trivial: a theme is two colours and an accent.
* **Plain JavaScript on one global namespace, no bundler in the page.** The panels already existed in that style. Less tooling means the source reads like a book and Node can run most of it in tests. (The SoundFont engine is the one bundled piece, built into an audio worklet by esbuild.)
* **Electron.** Chromium brings Web Audio with sample-accurate audio worklets, Web MIDI for devices, several windows for the detached panels, and native file dialogs. Tauri, .NET and JUCE were considered; see [docs/FRAMEWORK.md](docs/FRAMEWORK.md).
* **Three engines behind one interface.** A synth written for the project (so that the program has a voice of its own and works with no files), a SoundFont engine (so that General MIDI sounds like General MIDI), and MIDI output (so that real instruments can join in). The rack decides per channel.
* **A loaded file is never changed.** Choosing another instrument in the rack changes what you hear and what an MP3 export contains, not the file. Writing needs EDIT A COPY. Nothing is lost by exploring.
* **-17 LUFS.** The album was mastered to -17 LUFS, so that is what 100% volume means in the player and what the MP3 export aims for. See [docs/AUDIO.md](docs/AUDIO.md).
* **A narrow window into the computer.** The program loads only its own content, blocks every network request, grants MIDI and nothing else, and reads only files you pick. Nothing is sent anywhere. See [SECURITY.md](SECURITY.md).
* **Everything is remembered.** The colours, the MIDI devices, the volume and the rest come back at the next start, with REFRESH and RESET as two clearly different ways out.
* **Tests as a habit.** The first release had 289 automated tests, a 20-check packaged smoke test and a 17-check in-app self-test. The [1.0.0 playtest fixes](bugfixes.md) added mouse input across redraws to the smoke test.
* **The installer was tested by installing it.** A real install and uninstall showed that electron-builder's stock uninstall left an empty `.mid`, `.midi`, `.kar` and `.rmi` entry behind, pointing at a file class that no longer existed, and that it writes the open command without quotes around a path that holds spaces. `build/installer.nsh` fixes both, always installs for the current user and never touches the Windows default-app choice.

## How it was made

River Lyle Reuveni set the direction, the names, the themes and the taste, and asked for each next step. GitHub Copilot wrote the code, the tests and the documents, ran them, looked at the result in a browser and in the packaged program, and fixed what was wrong. Both names are on it because both did the work.

## Thanks

To the people whose open-source work is inside: **spessasus** for SpessaSynth, **S. Christian Collins** for GeneralUser GS, **zhuker** and the LAME team for lamejs and LAME, **Sean Barrett** for stb_vorbis, **Arjun Barrett** for fflate, the **OpenMPT** project, and the **Electron**, **Chromium**, **Node.js**, **electron-builder** and **esbuild** projects. Their licences are in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

And to everyone who ever shared a program for free.

## Ideas, not promises

This repository is archived with the 1.0.0 Full-Fixed release. The code is public domain, so anyone may pick up any of these:

* Code signing, so that Windows does not warn.
* Builds for macOS and Linux.
* Real-hardware testing of MIDI devices, and per-device settings.
* `.sf3` SoundFonts (this needs `'wasm-unsafe-eval'` in the content-security policy, a trade-off to weigh).
* An editor for loaded files that goes beyond the pencil: moving, copying and quantizing notes.
* More synthesis models and a bigger set of WATW instruments.
* A listening session: tuning the engine levels by ear instead of by measurement.
* Printing a piece as ASCII sheet music.

# Audio notes

How WATW MiDi Player ASCII makes, levels and exports its sound. Source files: `src/renderer/js/audio.js` (the player), `audio-core.js` (engine levels and limiter), `offline.js` (the export renderer), `loudness.js` (the meter and the levelling), `src/renderer/audio/*` (the engines).

## The signal path

```
 MIDI events (file, keyboard, device)
        |
        v
   scheduler  ---- looks 0.18 s ahead of the audio clock, driven by a worker timer
        |
        v
   16-channel rack ---> WATW synth   (AudioWorklet 'watw-synth', level 1)  --+
                  |---> SoundFont    (AudioWorklet 'watw-sf',    level 1.52) -+--> bus --+--> analysers: spectrum, scope, goniometer
                  `---> MIDI OUT     (Web MIDI, to your own synth)                       |
                                                                                         +--> master gain (volume squared)
                                                                                                  |
                                                                                           limiter (-2 dB)
                                                                                                  |
                                                                                           output device
```

The MP3 export builds the same graph in an `OfflineAudioContext` (same engines, same rack, same SoundFont, same limiter), so an export is made by the signal path that was heard.

## The engines

**WATW synth** is written for this project and runs as an AudioWorklet. It has 13 synthesis models (piano, modal, FM, pluck, organ, reed, pipe, bowed, choir, brass, analog, pad and noise effects) that together voice all 128 General MIDI programs, plus 16 instruments of its own in bank 1 (Glass Harmonica, Tape Flute, Sub Pad, ASCII Square Lead, Bit Bass, Pluck Grid, Neon Bell, Dust Choir, Ember Strings, Rain Keys, Tube Organ, Wire Harp, Noise Wind, Sweep Saw, Pulse Brass, Crystal Drops). Drums are synthesized too: the General MIDI kits Standard, Room, Power, Electronic, TR-808, Jazz and Brush. A master section adds an FDN reverb, a three-voice chorus and a soft limiter. Events are scheduled sample-accurately.

**SoundFont** is [SpessaSynth](https://github.com/spessasus/spessasynth_core) playing GeneralUser GS 2.0.3 (the rack lists 261 sounds). A SoundFont of your own can replace it until the app closes.

**MIDI output** sends a channel to a MIDI device through Web MIDI. Sound made there does not pass through the player's analysers or the export.

`AUTO` tries the SoundFont first and falls back to the WATW synth if the SoundFont cannot be loaded.

**Quality.** FULL asks the engines for up to 256 voices (the synth caps itself at 128) and turns reverb and chorus on. LIGHT asks for 48 voices and turns both effects off; it is meant for slow computers.

## Levels

### The reference: -17 LUFS

The album *Weather at the Window: Twelve Elements* was mastered to **-17 LUFS** integrated. The player is calibrated so that playing the album files at **100% volume** gives about that loudness, and the MP3 export aims at the same number.

Each engine has a make-up gain (`level` in `audio-core.js`) that brings it to that reference. It was found by rendering the twelve album files through each engine and the limiter at level 1 and measuring them (ITU-R BS.1770-4):

| Engine | Median at level 1 | Range at level 1 | Make-up gain |
| --- | --- | --- | --- |
| SoundFont | -20.6 LUFS | -26.2 to -17.9 | 1.52 (+3.6 dB) |
| WATW synth | -17.0 LUFS | -20.5 to -15.1 | 1 |

So the two engines are equally loud on average. A single piece can sit a few LU above or below the reference, because loudness depends on the music.

### The volume control

The master gain is the **square** of the volume setting, so the control feels even to the ear:

| Volume | Master gain | Level against 100% |
| --- | --- | --- |
| 100% | 1.00 | 0 dB (about -17 LUFS on the album) |
| 80% (the default) | 0.64 | -3.9 dB (about -21 LUFS) |
| 50% | 0.25 | -12 dB |
| 25% | 0.0625 | -24 dB |
| 0% | 0 | silence |

The volume slider affects only what you hear. It does **not** change an MP3 export (see below).

### The limiter

After the master gain comes a limiter (a Web Audio `DynamicsCompressor`): threshold -2 dB, knee 3 dB, ratio 20:1, attack 2 ms, release 100 ms. It is a safety net against clipping, not a brick wall.

## Loudness measurement

`loudness.js` measures loudness the way ITU-R BS.1770-4 and EBU R128 define it:

1. K-weighting: a high-shelf filter (about +4 dB above 1.7 kHz) followed by a 38 Hz high-pass filter.
2. Mean-square energy in 400 ms blocks, a new block every 100 ms (75% overlap), both channels added.
3. An absolute gate at -70 LUFS, then a relative gate 10 LU below the average of what remains.
4. The integrated loudness is the mean of the blocks that pass both gates, with the -0.691 dB offset of the standard.

It also reports the loudest 400 ms block and the sample peak.

## The MP3 export

1. **Render.** The piece is rendered offline at 44.1 kHz stereo with the engines at full level, **without the metronome**, with the muted (or non-soloed) layers left out. It runs much faster than real time (about 43 times in the tests). Playback is paused meanwhile. A render is capped at 30 minutes.
2. **Level** (the default choice, *album -17 LUFS*). The loudness is measured, then a gain and a look-ahead peak limiter bring it to **-17 LUFS** with every sample at or below **-2 dBFS**. The limiter looks 3 ms ahead and lets go over 100 ms, linked across both channels. The levelling is repeated, up to four passes, because the limiter takes a little loudness back. Its limits: at most 24 dB of gain in all, at most 6 dB of limiting on any peak (a piece that would need more stops short of the target and the dialog says so), and the target counts as reached when it is within 0.25 LU. The volume slider is **ignored**: you get the same file at any volume.
   The other choice, *as played*, keeps the engine's own level at full volume and does not level.
3. **Encode.** [lamejs](https://github.com/zhuker/lamejs) (LAME in JavaScript) encodes constant-bit-rate MP3 at 96, 128, 160, 192, 256 or 320 kbps, in a Web Worker. The file gets an ID3v2.3 tag with the title, the year, the software and a comment.

Levelling and encoding happen before the file is saved, and the file is saved only when you press SAVE.

**Expected accuracy.** The level is set on the PCM before encoding. An MP3 that is decoded again measures about 0.2 LU below the target, which is the encoder's own rounding: in the test export, the decoded file measured **-17.19 LUFS** for a -17 LUFS target.

## Timing

* The scheduler hands events to the engines **0.18 s** ahead of the audio clock. If the page stalls for more than **0.35 s**, the schedule jumps to the clock instead of releasing a burst.
* **PLAY** starts the first sound **60 ms** later. While you drag the seek bar, the engines restart only once the seeks have stopped for **30 ms**.
* The clock is the audio context time minus the output latency (at most 0.5 s), so the pictures follow what you hear and not what was scheduled.
* A jump to the middle of a piece first sends the state of every channel: its last program change, pitch bend and pressure, the last value of each plain controller (volume, pan, pedal and so on), all bank-select and RPN/NRPN messages in their original order, and the system-exclusive messages before that point. So the right instruments sound at once.
* A hidden window is throttled by Chromium. A tick from a worker keeps the music going; the pictures wait until the window is visible again.

## What has and has not been checked

* The loudness meter, the levelling, both engines, the scheduler, the export and the offline renderer have automated tests (`tests/loudness.test.cjs`, `audio.test.cjs`, `synth.test.cjs`, `sf.test.cjs`, `offline.test.cjs`, `export.test.cjs`), and the engines are also rendered inside a real Electron window (`npm run test:electron:synth`, `npm run test:electron:sf`) and compared with the Node versions.
* The sound was judged by measurement: levels, loudness, spectra and signal checks. It has not been judged by a critical listener, and the engine levels in the table above were fitted to numbers, not to taste.

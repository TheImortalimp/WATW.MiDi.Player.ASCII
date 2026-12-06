/* General MIDI tables: instrument names, families, drum names, kit names, and name-based instrument guessing. */
(function (W) {
  'use strict';

  const NAMES = [
    'Acoustic Grand Piano', 'Bright Acoustic Piano', 'Electric Grand Piano', 'Honky-tonk Piano', 'Electric Piano 1', 'Electric Piano 2', 'Harpsichord', 'Clavinet',
    'Celesta', 'Glockenspiel', 'Music Box', 'Vibraphone', 'Marimba', 'Xylophone', 'Tubular Bells', 'Dulcimer',
    'Drawbar Organ', 'Percussive Organ', 'Rock Organ', 'Church Organ', 'Reed Organ', 'Accordion', 'Harmonica', 'Tango Accordion',
    'Acoustic Guitar (nylon)', 'Acoustic Guitar (steel)', 'Electric Guitar (jazz)', 'Electric Guitar (clean)', 'Electric Guitar (muted)', 'Overdriven Guitar', 'Distortion Guitar', 'Guitar Harmonics',
    'Acoustic Bass', 'Electric Bass (finger)', 'Electric Bass (pick)', 'Fretless Bass', 'Slap Bass 1', 'Slap Bass 2', 'Synth Bass 1', 'Synth Bass 2',
    'Violin', 'Viola', 'Cello', 'Contrabass', 'Tremolo Strings', 'Pizzicato Strings', 'Orchestral Harp', 'Timpani',
    'String Ensemble 1', 'String Ensemble 2', 'Synth Strings 1', 'Synth Strings 2', 'Choir Aahs', 'Voice Oohs', 'Synth Voice', 'Orchestra Hit',
    'Trumpet', 'Trombone', 'Tuba', 'Muted Trumpet', 'French Horn', 'Brass Section', 'Synth Brass 1', 'Synth Brass 2',
    'Soprano Sax', 'Alto Sax', 'Tenor Sax', 'Baritone Sax', 'Oboe', 'English Horn', 'Bassoon', 'Clarinet',
    'Piccolo', 'Flute', 'Recorder', 'Pan Flute', 'Blown Bottle', 'Shakuhachi', 'Whistle', 'Ocarina',
    'Lead 1 (square)', 'Lead 2 (sawtooth)', 'Lead 3 (calliope)', 'Lead 4 (chiff)', 'Lead 5 (charang)', 'Lead 6 (voice)', 'Lead 7 (fifths)', 'Lead 8 (bass + lead)',
    'Pad 1 (new age)', 'Pad 2 (warm)', 'Pad 3 (polysynth)', 'Pad 4 (choir)', 'Pad 5 (bowed)', 'Pad 6 (metallic)', 'Pad 7 (halo)', 'Pad 8 (sweep)',
    'FX 1 (rain)', 'FX 2 (soundtrack)', 'FX 3 (crystal)', 'FX 4 (atmosphere)', 'FX 5 (brightness)', 'FX 6 (goblins)', 'FX 7 (echoes)', 'FX 8 (sci-fi)',
    'Sitar', 'Banjo', 'Shamisen', 'Koto', 'Kalimba', 'Bag pipe', 'Fiddle', 'Shanai',
    'Tinkle Bell', 'Agogo', 'Steel Drums', 'Woodblock', 'Taiko Drum', 'Melodic Tom', 'Synth Drum', 'Reverse Cymbal',
    'Guitar Fret Noise', 'Breath Noise', 'Seashore', 'Bird Tweet', 'Telephone Ring', 'Helicopter', 'Applause', 'Gunshot'
  ];

  const FAMILIES = ['Piano', 'Chromatic Percussion', 'Organ', 'Guitar', 'Bass', 'Strings', 'Ensemble', 'Brass', 'Reed', 'Pipe', 'Synth Lead', 'Synth Pad', 'Synth Effects', 'Ethnic', 'Percussive', 'Sound Effects'];

  // short voice class of every program, used by the panels (listing, silent spectrum stand-in)
  const VOICE = [];
  (function () {
    const set = function (a, b, v) { for (let i = a; i <= b; i++) VOICE[i] = v; };
    set(0, 3, 'piano'); set(4, 5, 'epiano'); set(6, 7, 'keys'); set(8, 15, 'mallet'); set(16, 23, 'organ'); set(24, 31, 'guitar'); set(32, 39, 'bass');
    set(40, 45, 'strings'); VOICE[46] = 'harp'; VOICE[47] = 'timpani'; set(48, 51, 'strings'); set(52, 54, 'choir'); VOICE[55] = 'hit';
    set(56, 63, 'brass'); set(64, 71, 'reed'); set(72, 79, 'pipe'); set(80, 87, 'lead'); set(88, 95, 'pad'); set(96, 103, 'fx');
    set(104, 111, 'ethnic'); set(112, 119, 'perc'); set(120, 127, 'sfx');
  })();
  const SUSTAINED = { strings: 1, choir: 1, brass: 1, reed: 1, pipe: 1, pad: 1, organ: 1, lead: 1 };

  const DRUM = {
    27: ['High Q', 'hiq'], 28: ['Slap', 'slap'], 29: ['Scratch Push', 'scrP'], 30: ['Scratch Pull', 'scrL'], 31: ['Sticks', 'stick'], 32: ['Square Click', 'click'], 33: ['Metronome Click', 'metro'], 34: ['Metronome Bell', 'mbell'],
    35: ['Acoustic Bass Drum', 'kick2'], 36: ['Bass Drum 1', 'kick'], 37: ['Side Stick', 'rim'], 38: ['Acoustic Snare', 'snare'], 39: ['Hand Clap', 'clap'], 40: ['Electric Snare', 'snar2'],
    41: ['Low Floor Tom', 'tomLF'], 42: ['Closed Hi-Hat', 'hat'], 43: ['High Floor Tom', 'tomHF'], 44: ['Pedal Hi-Hat', 'hatP'], 45: ['Low Tom', 'tomL'], 46: ['Open Hi-Hat', 'ohat'],
    47: ['Low-Mid Tom', 'tomLM'], 48: ['Hi-Mid Tom', 'tomHM'], 49: ['Crash Cymbal 1', 'crash'], 50: ['High Tom', 'tomH'], 51: ['Ride Cymbal 1', 'ride'], 52: ['Chinese Cymbal', 'china'],
    53: ['Ride Bell', 'rbell'], 54: ['Tambourine', 'tamb'], 55: ['Splash Cymbal', 'splsh'], 56: ['Cowbell', 'cowbl'], 57: ['Crash Cymbal 2', 'crsh2'], 58: ['Vibraslap', 'vslap'],
    59: ['Ride Cymbal 2', 'ride2'], 60: ['Hi Bongo', 'bongH'], 61: ['Low Bongo', 'bongL'], 62: ['Mute Hi Conga', 'cngM'], 63: ['Open Hi Conga', 'cngH'], 64: ['Low Conga', 'cngL'],
    65: ['High Timbale', 'timbH'], 66: ['Low Timbale', 'timbL'], 67: ['High Agogo', 'agoH'], 68: ['Low Agogo', 'agoL'], 69: ['Cabasa', 'cabas'], 70: ['Maracas', 'marac'],
    71: ['Short Whistle', 'whisS'], 72: ['Long Whistle', 'whisL'], 73: ['Short Guiro', 'guirS'], 74: ['Long Guiro', 'guirL'], 75: ['Claves', 'clave'], 76: ['Hi Wood Block', 'woodH'],
    77: ['Low Wood Block', 'woodL'], 78: ['Mute Cuica', 'cuicM'], 79: ['Open Cuica', 'cuicO'], 80: ['Mute Triangle', 'triM'], 81: ['Open Triangle', 'triO'], 82: ['Shaker', 'shake'],
    83: ['Jingle Bell', 'jingl'], 84: ['Bell Tree', 'btree'], 85: ['Castanets', 'casta'], 86: ['Mute Surdo', 'surdM'], 87: ['Open Surdo', 'surdO']
  };
  const drumShort = {}, drumFull = {};
  Object.keys(DRUM).forEach(function (k) { drumShort[k] = DRUM[k][1]; drumFull[k] = DRUM[k][0]; });

  const KITS = { 0: 'Standard Kit', 8: 'Room Kit', 16: 'Power Kit', 24: 'Electronic Kit', 25: 'TR-808 Kit', 32: 'Jazz Kit', 40: 'Brush Kit', 48: 'Orchestra Kit', 56: 'SFX Kit' };

  // [pattern, program]; first match wins. Used only when a channel has no program change.
  const GUESS = [
    [/\b(drum|drums|kit|perc|percussion|beat|rhythm)\b/, -2],
    [/(e\.?\s?piano|rhodes|wurli|electric piano|\bep\b)/, 4], [/harpsi/, 6], [/clav/, 7], [/celest/, 8], [/glock/, 9], [/music ?box/, 10], [/vibes|vibra/, 11], [/marimba/, 12], [/xylo/, 13],
    [/tubular|chime/, 14], [/dulcimer/, 15], [/organ/, 19], [/accordion/, 21], [/harmonica|harp ?mouth/, 22],
    [/(nylon|classical) ?(guitar|gtr)?/, 24], [/jazz ?(guitar|gtr)/, 26], [/clean ?(guitar|gtr)/, 27], [/muted ?(guitar|gtr)/, 28], [/(overdrive|crunch)/, 29], [/(distort|dist\b|metal)/, 30],
    [/(guitar|gtr)/, 25],
    [/(upright|acoustic bass|double bass|contrabass)/, 32], [/fretless/, 35], [/slap/, 36], [/synth ?bass|sub ?bass/, 38], [/(bass|bajo|basso)(?!oon)/, 33],
    [/viola/, 41], [/cello/, 42], [/violin|fiddle/, 40], [/pizz/, 45], [/(harp)(?!si)/, 46], [/timp/, 47], [/(string|strings|orch)/, 48],
    [/(choir|choral|vox|vocal|voice|aah|ooh|sing)/, 52], [/trumpet/, 56], [/trombone/, 57], [/tuba/, 58], [/(horn|french)/, 60], [/brass/, 61],
    [/soprano ?sax/, 64], [/tenor ?sax/, 66], [/bari/, 67], [/sax/, 65], [/oboe/, 68], [/english ?horn|cor anglais/, 69], [/bassoon/, 70], [/clarinet|clar\b/, 71],
    [/piccolo/, 72], [/flute|flt\b/, 73], [/recorder/, 74], [/pan ?flute|panpipe/, 75], [/whistle/, 78], [/ocarina/, 79],
    [/(lead|melody|solo|synth)/, 80], [/(pad|ambient|atmos|swell)/, 89], [/sitar/, 104], [/banjo/, 105], [/shamisen/, 106], [/koto/, 107], [/kalimba|mbira/, 108],
    [/bagpipe|pipes/, 109], [/steel ?drum/, 114], [/taiko/, 116], [/(piano|pno|keys|keyboard|klavier)/, 0]
  ];
  function guess(name) {
    const s = String(name || '').toLowerCase();
    if (!s) return -1;
    for (let i = 0; i < GUESS.length; i++) if (GUESS[i][0].test(s)) return GUESS[i][1];
    return -1;
  }

  // short layer ids (at most 8 characters) for the 128 programs
  const IDS = ('piano pno2 epno honky ep1 ep2 harpsi clav celesta glock mbox vibes marimba xylo tubbel dulc ' +
    'organ perorg rockorg church reedorg accord harmon bandon nylon steel jazzgt cleangt mutegt odrive distgt harmcs ' +
    'abass fbass pbass fretls slap1 slap2 synb1 synb2 violin viola cello cbass tremst pizz harp timp ' +
    'str1 str2 synst1 synst2 choir oohs synvox orchit trumpet trombone tuba mutetr horn brass synbr1 synbr2 ' +
    'sopsax altsax tensax barsax oboe enghrn bassoon clar piccolo flute record panfl bottle shaku whistle ocarina ' +
    'sqlead sawlead calliop chiff charang voice fifths basled newage warm polysyn choirpd bowed metal halo sweep ' +
    'rain sndtrk crystal atmos bright goblin echoes scifi sitar banjo shamis koto kalimba bagpip fiddle shanai ' +
    'tinkle agogo steeld wblock taiko mtom syndr revcym fretns breath seashr bird phone heli applau gunsht').split(' ');

  W.gm = {
    names: NAMES, families: FAMILIES, voice: VOICE, sustained: SUSTAINED, drumShort: drumShort, drumFull: drumFull, kits: KITS, ids: IDS,
    family: function (p) { return FAMILIES[p >> 3]; },
    name: function (p) { return NAMES[p & 127]; },
    voiceOf: function (p) { return VOICE[p & 127]; },
    kitName: function (p) { return KITS[p] || KITS[p & 0x78] || 'Standard Kit'; },
    drumName: function (n) { return drumFull[n] || ('Percussion ' + n); },
    drumLabel: function (n) { return drumShort[n] || ('p' + n); },
    guess: guess
  };
})(window.W = window.W || {});

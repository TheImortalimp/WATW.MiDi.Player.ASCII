/* WATW synth: General MIDI program map. Every GM program (and the 16 bank-1 "WATW Originals") is a preset: a synthesis
   model name plus parameter overrides on top of the model defaults. Presets are built once, frozen and shared by voices. */

import { MODELS_A } from './synth-models.mjs';
import { MODELS_B } from './synth-models2.mjs';
import { DRUM_MODEL, drumRecipe, DRUM_KITS } from './synth-drums.mjs';

export const MODELS = Object.assign({}, MODELS_A, MODELS_B, { drum: DRUM_MODEL });

export const GM_NAMES = [
  'Acoustic Grand Piano', 'Bright Acoustic Piano', 'Electric Grand Piano', 'Honky-tonk Piano', 'Electric Piano 1',
  'Electric Piano 2', 'Harpsichord', 'Clavinet', 'Celesta', 'Glockenspiel', 'Music Box', 'Vibraphone', 'Marimba',
  'Xylophone', 'Tubular Bells', 'Dulcimer', 'Drawbar Organ', 'Percussive Organ', 'Rock Organ', 'Church Organ',
  'Reed Organ', 'Accordion', 'Harmonica', 'Tango Accordion', 'Acoustic Guitar (nylon)', 'Acoustic Guitar (steel)',
  'Electric Guitar (jazz)', 'Electric Guitar (clean)', 'Electric Guitar (muted)', 'Overdriven Guitar',
  'Distortion Guitar', 'Guitar Harmonics', 'Acoustic Bass', 'Electric Bass (finger)', 'Electric Bass (pick)',
  'Fretless Bass', 'Slap Bass 1', 'Slap Bass 2', 'Synth Bass 1', 'Synth Bass 2', 'Violin', 'Viola', 'Cello',
  'Contrabass', 'Tremolo Strings', 'Pizzicato Strings', 'Orchestral Harp', 'Timpani', 'String Ensemble 1',
  'String Ensemble 2', 'Synth Strings 1', 'Synth Strings 2', 'Choir Aahs', 'Voice Oohs', 'Synth Voice',
  'Orchestra Hit', 'Trumpet', 'Trombone', 'Tuba', 'Muted Trumpet', 'French Horn', 'Brass Section', 'Synth Brass 1',
  'Synth Brass 2', 'Soprano Sax', 'Alto Sax', 'Tenor Sax', 'Baritone Sax', 'Oboe', 'English Horn', 'Bassoon',
  'Clarinet', 'Piccolo', 'Flute', 'Recorder', 'Pan Flute', 'Blown Bottle', 'Shakuhachi', 'Whistle', 'Ocarina',
  'Lead 1 (square)', 'Lead 2 (sawtooth)', 'Lead 3 (calliope)', 'Lead 4 (chiff)', 'Lead 5 (charang)',
  'Lead 6 (voice)', 'Lead 7 (fifths)', 'Lead 8 (bass + lead)', 'Pad 1 (new age)', 'Pad 2 (warm)',
  'Pad 3 (polysynth)', 'Pad 4 (choir)', 'Pad 5 (bowed)', 'Pad 6 (metallic)', 'Pad 7 (halo)', 'Pad 8 (sweep)',
  'FX 1 (rain)', 'FX 2 (soundtrack)', 'FX 3 (crystal)', 'FX 4 (atmosphere)', 'FX 5 (brightness)', 'FX 6 (goblins)',
  'FX 7 (echoes)', 'FX 8 (sci-fi)', 'Sitar', 'Banjo', 'Shamisen', 'Koto', 'Kalimba', 'Bag pipe', 'Fiddle', 'Shanai',
  'Tinkle Bell', 'Agogo', 'Steel Drums', 'Woodblock', 'Taiko Drum', 'Melodic Tom', 'Synth Drum', 'Reverse Cymbal',
  'Guitar Fret Noise', 'Breath Noise', 'Seashore', 'Bird Tweet', 'Telephone Ring', 'Helicopter', 'Applause', 'Gunshot',
];

export const DRUM_KIT_NAMES = {
  0: 'Standard', 8: 'Room', 16: 'Power', 24: 'Electronic', 25: 'TR-808', 32: 'Jazz', 40: 'Brush',
};

const CORE = {
  gain: 1, atk: 0.004, dec: 1, sus: 1, rel: 0.25, vib: 0, vibRate: 5.4, vibDelay: 0.25, vibRise: 0.4,
  pan: 0, rev: 1, cho: 1, shift: 0, group: 0,
};

// Builds a frozen, validated preset: unknown parameter names and malformed arrays are programming errors.
export function makePreset(id, model, o) {
  const m = MODELS[model];
  if (!m) throw new Error('unknown synth model ' + model + ' in ' + id);
  for (const k in o) {
    if (!(k in CORE) && !(k in m.def)) throw new Error('unknown parameter ' + k + ' for model ' + model + ' in ' + id);
  }
  const P = Object.assign({}, CORE, m.def, o, { id, model });
  if (P.ratios && (P.amps.length < P.ratios.length || (P.t60s && P.t60s.length < P.ratios.length))) {
    throw new Error('ratios/amps length mismatch in ' + id);
  }
  if (P.mr && P.ma && P.ma.length < P.mr.length) throw new Error('mr/ma length mismatch in ' + id);
  if (P.osc && P.osc.length > 4) throw new Error('too many oscillators in ' + id);
  if ((model === 'bowed' || model === 'choir' || model === 'brass') && P.n > 3) throw new Error('n > 3 in ' + id);
  if (model === 'pad' && P.n > 5) throw new Error('n > 5 in ' + id);
  return Object.freeze(P);
}

// Per-program loudness trims: the loudest 100 ms (dry, velocity 100, C3/C4/C5 mean) lands near -24 dBFS RMS with peaks <= 0.4.
const TRIM = [
  0.467, 0.5, 0.464, 0.5, 0.557, 0.649, 1.15, 2, 0.659, 0.648, 0.694, 0.724, 0.776, 0.909, 0.357, 0.401,
  1.1, 0.822, 1.19, 0.944, 0.822, 0.644, 0.451, 1.04, 1.25, 1.18, 1.15, 1.46, 2.41, 0.719, 0.49, 0.548,
  1.36, 0.996, 1.01, 0.987, 2.67, 2.73, 0.269, 0.155, 0.628, 0.674, 0.546, 0.618, 0.633, 1.39, 0.824, 0.752,
  0.492, 0.524, 1.34, 1.12, 1.37, 1.24, 1.76, 1.81, 0.8, 0.802, 0.735, 0.726, 0.819, 0.662, 0.711, 0.488,
  1.43, 1.3, 1.06, 0.849, 2.41, 1.56, 0.977, 0.757, 0.796, 0.674, 0.603, 0.619, 0.627, 0.73, 0.657, 0.668,
  0.396, 0.676, 0.69, 0.516, 0.886, 1.68, 0.897, 0.855, 1.3, 1.22, 0.954, 0.903, 0.533, 0.723, 1.45, 1.37,
  0.957, 1.39, 0.635, 0.749, 1.33, 1.28, 0.531, 0.726, 3.49, 1.99, 3.14, 1, 0.721, 1.81, 0.592, 1.85,
  0.659, 0.856, 0.428, 2.05, 1.01, 1.16, 1.91, 2.52, 3.7, 1.56, 6.32, 1.24, 1.24, 2.22, 3.83, 1.3,
];
const OTRIM = [0.726, 0.362, 1.43, 0.382, 0.913, 1.15, 0.646, 1.81, 0.517, 0.385, 0.919, 2.06, 2.31, 1.35, 0.49, 0.947];

const T = [];
const add = (i, model, o) => { T[i] = [model, o]; };

// piano family
add(0, 'piano', { rel: 0.3, atk: 0.002 });
add(1, 'piano', { hard: 2, tilt: 0.25, pos: 0.14, dk: 0.6, t60: 9, rel: 0.3, atk: 0.002 });
add(2, 'piano', { inh: 0.6, hard: 1.4, det: 3, d2: 0.7, t60: 8, pairs: 10, cho: 1.6, rel: 0.3, atk: 0.002 });
add(3, 'piano', { det: 14, d2: 0.9, pairs: 12, hard: 1.3, inh: 1.3, t60: 8, rel: 0.3, atk: 0.002 });
add(4, 'fm', { i1: 1.6, tau1: 0.8, fl1: 0.15, r2: 14, i2: 0.9, tau2: 0.045, vk: 0.7, dec: 5, sus: 0, rel: 0.2, atk: 0.002, cho: 1.6 });
add(5, 'fm', { i1: 1.8, tau1: 1.0, fl1: 0.12, r2: 14, i2: 1.6, tau2: 0.06, vk: 0.8, dec: 4, sus: 0, rel: 0.2, atk: 0.002, cho: 1.4, level: 0.45 });
add(6, 'pluck', { t60: 2.2, regk: 0.3, tr: 0.35, hf: 5000, pos: 0.18, nz: 0.1, lp: 0, bodyF: 1800, bodyQ: 1, bodyG: 0.3, atk: 0.001, rel: 0.04 });
add(7, 'pluck', { t60: 1.2, regk: 0.3, tr: 0.6, hf: 6000, pos: 0.1, nz: 0.2, lp: 0, bodyF: 2500, bodyQ: 1.2, bodyG: 0.5, atk: 0.001, rel: 0.05 });

// chromatic percussion
add(8, 'modal', { ratios: [1, 3.9, 9.5], amps: [1, 0.45, 0.15], t60: 3, regk: 0.6, vt: 0.7, click: 0.15, atk: 0.001, rel: 0.5 });
add(9, 'modal', { ratios: [1, 2.76, 5.4, 8.9], amps: [1, 0.6, 0.35, 0.2], t60: 3.5, regk: 0.5, vt: 0.6, click: 0.3, clickF: 6000, atk: 0.001, rel: 0.5 });
add(10, 'modal', { ratios: [1, 5.4, 11.3], amps: [1, 0.25, 0.1], t60: 2, regk: 0.5, vt: 0.5, click: 0.05, atk: 0.001, rel: 0.4 });
add(11, 'modal', { ratios: [1, 4, 10], amps: [1, 0.3, 0.12], t60: 5, regk: 0.5, vt: 0.6, click: 0.1, trem: 0.35, tremRate: 5.5, atk: 0.001, rel: 0.5 });
add(12, 'modal', { ratios: [1, 3.99, 9.9], amps: [1, 0.5, 0.2], t60: 1.2, regk: 0.8, vt: 0.6, click: 0.25, atk: 0.001, rel: 0.25 });
add(13, 'modal', { ratios: [1, 3, 6], amps: [1, 0.6, 0.35], t60: 0.7, regk: 0.8, vt: 0.6, click: 0.35, atk: 0.001, rel: 0.15 });
add(14, 'modal', { ratios: [1, 2, 3, 4.1, 5.2, 6.5], amps: [1, 0.55, 0.4, 0.3, 0.2, 0.12], t60: 6, regk: 0.6, vt: 0.5, det: 3, click: 0.1, atk: 0.001, rel: 0.8, rev: 1.5 });
add(15, 'modal', { ratios: [1, 2.01, 3.02, 4.04, 5.07, 6.1], amps: [1, 0.7, 0.5, 0.35, 0.25, 0.15], t60: 2.5, regk: 0.6, vt: 0.5, det: 6, click: 0.3, atk: 0.001, rel: 0.4 });

// organs
add(16, 'organ', { bars: [8, 8, 8, 0, 0, 0, 0, 0, 0], click: 0.5, rot: 0.2, atk: 0.004, rel: 0.04 });
add(17, 'organ', { bars: [8, 6, 8, 0, 0, 0, 0, 0, 0], click: 0.6, perc: 0.7, percH: 3, percTau: 0.18, atk: 0.004, rel: 0.04 });
add(18, 'organ', { bars: [8, 8, 8, 6, 0, 3, 0, 0, 0], click: 0.8, rot: 0.35, rotRate: 6.8, atk: 0.004, rel: 0.04 });
add(19, 'organ', { bars: [8, 0, 8, 8, 6, 5, 3, 2, 2], click: 0.1, atk: 0.03, rel: 0.2, rev: 1.8 });
add(20, 'reed', { odd: 1, even: 0.5, roll: 1.1, forms: [[1200, 500, 1.2]], nz: 0.02, lp: 4, bri: 6, atk: 0.03, rel: 0.1 });
add(21, 'reed', { odd: 1, even: 0.8, roll: 0.9, forms: [[1500, 600, 1]], det: 14, nz: 0.03, lp: 4, bri: 6, vib: 5, vibDelay: 0.1, atk: 0.04, rel: 0.08 });
add(22, 'reed', { odd: 1, even: 0.5, roll: 1.2, forms: [[1800, 700, 1.5]], det: 6, nz: 0.08, lp: 3, bri: 10, vib: 12, vibDelay: 0.3, atk: 0.03, rel: 0.1 });
add(23, 'reed', { odd: 1, even: 0.8, roll: 0.7, forms: [[1500, 600, 1]], det: 22, nz: 0.03, lp: 5, bri: 8, vib: 5, vibDelay: 0.1, atk: 0.04, rel: 0.08 });

// guitars
add(24, 'pluck', { t60: 3.2, regk: 0.5, tr: 0.14, hf: 3500, pos: 0.18, nz: 0.2, lp: 0.45, bodyF: 200, bodyQ: 3, bodyG: 0.5, atk: 0.001, rel: 0.25 });
add(25, 'pluck', { t60: 3.8, regk: 0.5, tr: 0.3, hf: 5000, pos: 0.2, nz: 0.3, lp: 0.2, bodyF: 250, bodyQ: 3, bodyG: 0.4, atk: 0.001, rel: 0.25 });
add(26, 'pluck', { t60: 3, regk: 0.5, tr: 0.08, hf: 3000, pos: 0.2, nz: 0.15, lp: 0.6, bodyF: 180, bodyQ: 3, bodyG: 0.4, atk: 0.001, rel: 0.2 });
add(27, 'pluck', { t60: 3.5, regk: 0.5, tr: 0.2, hf: 4000, pos: 0.15, nz: 0.2, lp: 0.3, atk: 0.001, rel: 0.2, cho: 1.6 });
add(28, 'pluck', { t60: 0.45, regk: 0.2, tr: 0.1, hf: 3000, pos: 0.18, nz: 0.2, lp: 0.4, atk: 0.001, rel: 0.05 });
add(29, 'pluck', { t60: 4, regk: 0.5, tr: 0.25, hf: 4500, pos: 0.15, nz: 0.2, lp: 0.3, dist: 6, atk: 0.001, rel: 0.12 });
add(30, 'pluck', { t60: 5, regk: 0.5, tr: 0.3, hf: 4500, pos: 0.15, nz: 0.2, lp: 0.3, dist: 14, atk: 0.001, rel: 0.12 });
add(31, 'pluck', { t60: 3, regk: 0.5, tr: 0.05, hf: 3000, pos: 0.5, nz: 0.05, lp: 0.7, shift: 12, atk: 0.001, rel: 0.25 });

// basses
add(32, 'pluck', { t60: 1.6, regk: 0.3, tr: 0.07, hf: 1800, pos: 0.2, nz: 0.12, lp: 0.6, bodyF: 90, bodyQ: 3, bodyG: 0.6, atk: 0.001, rel: 0.12 });
add(33, 'pluck', { t60: 2.2, regk: 0.3, tr: 0.12, hf: 2500, pos: 0.25, nz: 0.1, lp: 0.5, atk: 0.001, rel: 0.1 });
add(34, 'pluck', { t60: 2, regk: 0.3, tr: 0.25, hf: 3500, pos: 0.3, nz: 0.25, lp: 0.2, atk: 0.001, rel: 0.1 });
add(35, 'pluck', { t60: 2.6, regk: 0.3, tr: 0.06, hf: 1800, pos: 0.25, nz: 0.05, lp: 0.7, vib: 6, vibDelay: 0.4, atk: 0.001, rel: 0.12 });
add(36, 'pluck', { t60: 1.2, regk: 0.3, tr: 0.5, hf: 5000, pos: 0.1, nz: 0.45, lp: 0, atk: 0.001, rel: 0.08 });
add(37, 'pluck', { t60: 1, regk: 0.3, tr: 0.6, hf: 5500, pos: 0.08, nz: 0.5, lp: 0, bodyF: 2200, bodyQ: 1.5, bodyG: 0.4, atk: 0.001, rel: 0.08 });
add(38, 'analog', { osc: [[0, 0, 0, 1], [0, -12, 6, 0.7]], sub: 0.5, fc: 120, kt: 0.6, fenv: 3, fdec: 0.18, fsus: 0.15, q: 3, pole4: 1, atk: 0.002, rel: 0.08 });
add(39, 'analog', { osc: [[1, 0, 0, 1, 0.35], [0, 0, 6, 0.6]], fc: 90, kt: 0.5, fenv: 2.5, fdec: 0.22, fsus: 0.2, q: 2.5, pole4: 1, atk: 0.002, rel: 0.08 });

// strings
const BOWB = { vln: [[550, 3, 0.5], [1500, 4, 0.35]], vla: [[400, 3, 0.5], [1100, 4, 0.35]], vc: [[250, 3, 0.5], [800, 4, 0.35]], cb: [[150, 3, 0.5], [450, 4, 0.3]] };
add(40, 'bowed', { n: 2, det: 6, lp: 3, bri: 8, body: BOWB.vln, atk: 0.07, rel: 0.25, vib: 22, vibRate: 5.6, vibDelay: 0.25 });
add(41, 'bowed', { n: 2, det: 6, lp: 2.5, bri: 7, body: BOWB.vla, atk: 0.08, rel: 0.25, vib: 20, vibRate: 5.4, vibDelay: 0.25 });
add(42, 'bowed', { n: 3, det: 5, lp: 2, bri: 6, body: BOWB.vc, atk: 0.09, rel: 0.25, vib: 18, vibRate: 5.2, vibDelay: 0.3 });
add(43, 'bowed', { n: 3, det: 5, lp: 1.8, bri: 4, body: BOWB.cb, atk: 0.1, rel: 0.25, vib: 12, vibRate: 4.8, vibDelay: 0.3 });
add(44, 'bowed', { n: 3, det: 8, lp: 3, bri: 8, body: BOWB.vln, trem: 0.6, tremRate: 9, atk: 0.03, rel: 0.2 });
add(45, 'pluck', { t60: 0.9, regk: 0.4, tr: 0.15, hf: 3000, pos: 0.2, nz: 0.15, lp: 0.4, bodyF: 400, bodyQ: 2, bodyG: 0.3, atk: 0.001, rel: 0.1 });
add(46, 'pluck', { t60: 3, regk: 0.4, tr: 0.1, hf: 3500, pos: 0.25, nz: 0.05, lp: 0.5, bodyF: 300, bodyQ: 2, bodyG: 0.3, atk: 0.001, rel: 0.3 });
add(47, 'modal', { ratios: [1, 1.5, 2, 2.5, 3], amps: [1, 0.7, 0.5, 0.3, 0.2], t60s: [1, 0.7, 0.5, 0.35, 0.25], t60: 2.2, regk: 0.3, vt: 0.5, glide: 0.08, glideT: 0.08, click: 0.3, clickF: 2000, atk: 0.001, rel: 0.3 });
add(48, 'bowed', { n: 3, det: 9, lp: 2.8, bri: 7, body: BOWB.vln, atk: 0.12, rel: 0.35, vib: 8, vibDelay: 0.3, cho: 1.4 });
add(49, 'bowed', { n: 3, det: 9, lp: 2.4, bri: 5, body: BOWB.vla, atk: 0.3, rel: 0.45, vib: 6, vibDelay: 0.4, cho: 1.4 });
add(50, 'pad', { n: 5, spread: 14, lp: 5, bri: 3, lfoDepth: 0.15, atk: 0.15, rel: 0.4, cho: 1.3 });
add(51, 'pad', { n: 3, spread: 10, lp: 4, bri: 2, lfoDepth: 0.12, atk: 0.4, rel: 0.5, cho: 1.3 });

// choir / voice
add(52, 'choir', { n: 3, det: 10, vow: 0, atk: 0.15, rel: 0.4, vib: 12, vibDelay: 0.3, cho: 1.4 });
add(53, 'choir', { n: 3, det: 10, vow: 1, atk: 0.15, rel: 0.4, vib: 12, vibDelay: 0.3, cho: 1.4 });
add(54, 'choir', { n: 2, det: 6, vow: 0, vow2: 2, morphRate: 0.25, nz: 0.02, atk: 0.05, rel: 0.3, vib: 4 });
add(55, 'analog', { osc: [[0, 0, 0, 1], [0, 7, 0, 0.8], [0, 12, 0, 0.8], [0, 16, 0, 0.5]], fc: 1500, kt: 1, fenv: 0.8, fdec: 0.15, fsus: 0.6, q: 0.8, atk: 0.002, dec: 0.5, sus: 0, rel: 0.1 });

// brass
add(56, 'brass', { n: 2, det: 2, fmin: 2, fmax: 11, swell: 0.06, scoop: 25, vib: 8, vibDelay: 0.4, atk: 0.03, rel: 0.1 });
add(57, 'brass', { n: 2, det: 3, fmin: 1.6, fmax: 7, swell: 0.1, scoop: 15, vib: 8, vibDelay: 0.4, atk: 0.04, rel: 0.12 });
add(58, 'brass', { n: 2, det: 4, fmin: 1.2, fmax: 4, swell: 0.12, scoop: 10, vib: 5, vibDelay: 0.4, atk: 0.06, rel: 0.15 });
add(59, 'brass', { n: 2, det: 2, fmin: 3, fmax: 6, swell: 0.05, scoop: 15, mute: 0.8, muteF: 1200, vib: 8, vibDelay: 0.4, atk: 0.03, rel: 0.1 });
add(60, 'brass', { n: 2, det: 3, fmin: 1.4, fmax: 4.5, swell: 0.2, scoop: 12, vib: 6, vibDelay: 0.5, atk: 0.08, rel: 0.2 });
add(61, 'brass', { n: 3, det: 6, fmin: 2, fmax: 8, swell: 0.09, scoop: 10, vib: 5, vibDelay: 0.4, atk: 0.05, rel: 0.15, cho: 1.2 });
add(62, 'analog', { osc: [[0, 0, -10, 1], [0, 0, 10, 1]], fc: 600, kt: 1, fenv: 2.2, fdec: 0.4, fsus: 0.5, q: 1.2, atk: 0.02, rel: 0.12 });
add(63, 'analog', { osc: [[1, 0, -8, 1, 0.4], [0, 0, 8, 0.9]], fc: 500, kt: 1, fenv: 2, fdec: 0.5, fsus: 0.45, q: 1.5, pwm: 0.4, atk: 0.03, rel: 0.12 });

// reeds
add(64, 'reed', { odd: 1, even: 0.8, roll: 0.8, forms: [[1800, 700, 1]], nz: 0.06, lp: 3, bri: 12, vib: 14, vibDelay: 0.3, atk: 0.04, rel: 0.12 });
add(65, 'reed', { odd: 1, even: 0.8, roll: 0.8, forms: [[1200, 500, 1]], nz: 0.07, lp: 3, bri: 12, vib: 14, vibDelay: 0.3, atk: 0.04, rel: 0.12 });
add(66, 'reed', { odd: 1, even: 0.8, roll: 0.85, forms: [[850, 400, 1]], nz: 0.07, lp: 2.6, bri: 11, vib: 13, vibDelay: 0.3, atk: 0.045, rel: 0.12 });
add(67, 'reed', { odd: 1, even: 0.8, roll: 0.9, forms: [[600, 300, 1]], nz: 0.07, lp: 2.4, bri: 10, vib: 11, vibDelay: 0.3, atk: 0.05, rel: 0.14 });
add(68, 'reed', { odd: 1, even: 1, roll: 0.5, forms: [[1100, 300, 2], [2900, 600, 1]], nz: 0.03, lp: 3, bri: 8, vib: 12, vibDelay: 0.3, atk: 0.04, rel: 0.1 });
add(69, 'reed', { odd: 1, even: 1, roll: 0.7, forms: [[800, 250, 1.8], [2300, 500, 0.7]], nz: 0.03, lp: 3, bri: 8, vib: 12, vibDelay: 0.3, atk: 0.05, rel: 0.12 });
add(70, 'reed', { odd: 1, even: 0.9, roll: 0.8, forms: [[500, 200, 1.5], [1100, 300, 0.8]], nz: 0.04, lp: 2.6, bri: 8, vib: 10, vibDelay: 0.3, atk: 0.05, rel: 0.12 });
add(71, 'reed', { odd: 1, even: 0.08, roll: 0.9, forms: [[1500, 800, 0.5]], nz: 0.04, lp: 3, bri: 9, vib: 8, vibDelay: 0.4, atk: 0.03, rel: 0.1 });

// pipes
add(72, 'pipe', { harm: [1, 0.5, 0.3, 0.18, 0.1, 0.06], nz: 0.4, nzF: 3, nzQ: 2, lp: 6, bri: 6, chiff: 0.25, vib: 6, vibDelay: 0.4, atk: 0.03, rel: 0.1 });
add(73, 'pipe', { harm: [1, 0.3, 0.12, 0.05], nz: 0.8, nzF: 2.2, nzQ: 1.6, lp: 4, bri: 5, chiff: 0.3, vib: 6, vibDelay: 0.4, atk: 0.045, rel: 0.1 });
add(74, 'pipe', { harm: [1, 0.04, 0.35, 0.02, 0.12], nz: 0.25, nzF: 2, nzQ: 2.5, lp: 4, bri: 4, chiff: 0.45, vib: 2, vibDelay: 0.6, atk: 0.03, rel: 0.1 });
add(75, 'pipe', { harm: [1, 0.1, 0.04], nz: 1.7, nzF: 1.15, nzQ: 1.4, lp: 3, bri: 2, chiff: 0.3, atk: 0.06, rel: 0.12 });
add(76, 'pipe', { harm: [1, 0.02], nz: 2.4, nzF: 1, nzQ: 3.5, lp: 3, bri: 1, chiff: 0.1, atk: 0.08, rel: 0.2 });
add(77, 'pipe', { harm: [1, 0.45, 0.25, 0.15, 0.08], nz: 1.4, nzF: 1.8, nzQ: 1.2, lp: 4, bri: 4, chiff: 0.4, vib: 14, vibDelay: 0.25, atk: 0.07, rel: 0.15 });
add(78, 'pipe', { harm: [1], nz: 0.05, nzF: 2, nzQ: 4, lp: 5, bri: 1, chiff: 0, vib: 22, vibDelay: 0.12, atk: 0.05, rel: 0.1 });
add(79, 'pipe', { harm: [1, 0.015, 0.005], nz: 0.08, lp: 3, bri: 1, chiff: 0, vib: 3, vibDelay: 0.5, atk: 0.05, rel: 0.12 });

// synth leads
add(80, 'analog', { osc: [[1, 0, 0, 1, 0.5], [1, 0, 7, 0.7, 0.5]], fc: 2200, kt: 1, fenv: 0.3, fdec: 0.4, fsus: 0.7, q: 0.8, vib: 6, vibDelay: 0.2, atk: 0.003, rel: 0.08 });
add(81, 'analog', { osc: [[0, 0, 0, 1], [0, 0, 9, 0.8]], fc: 3500, kt: 1, fenv: 0.5, fdec: 0.4, fsus: 0.7, q: 0.9, vib: 6, vibDelay: 0.2, atk: 0.003, rel: 0.08 });
add(82, 'pipe', { harm: [1, 0.3, 0.2, 0.1, 0.05], nz: 0.15, lp: 6, bri: 4, chiff: 0.5, chiffT: 0.05, vib: 5, vibDelay: 0.3, atk: 0.02, rel: 0.1 });
add(83, 'analog', { osc: [[1, 0, 0, 1, 0.5]], fc: 2500, kt: 1, fenv: 1.2, fdec: 0.15, fsus: 0.6, q: 1, chiff: 1, vib: 5, vibDelay: 0.3, atk: 0.003, rel: 0.08 });
add(84, 'analog', { osc: [[0, 0, 0, 1], [0, 0, 12, 0.6]], drive: 3.5, fc: 2500, kt: 1, fenv: 1.5, fdec: 0.25, fsus: 0.5, q: 1.5, vib: 8, vibDelay: 0.2, atk: 0.003, rel: 0.1 });
add(85, 'choir', { n: 2, det: 8, vow: 0, nz: 0.05, vib: 10, vibDelay: 0.2, atk: 0.03, rel: 0.2 });
add(86, 'analog', { osc: [[0, 0, 0, 1], [0, 7, 0, 0.9], [0, 12, 0, 0.5]], fc: 2800, kt: 1, fenv: 0.5, fdec: 0.4, fsus: 0.7, q: 0.9, vib: 6, vibDelay: 0.2, atk: 0.003, rel: 0.1 });
add(87, 'analog', { osc: [[0, 0, 0, 1], [0, -12, 0, 1]], sub: 0.4, fc: 1500, kt: 1, fenv: 1.5, fdec: 0.3, fsus: 0.5, q: 1.2, atk: 0.003, rel: 0.1 });

// synth pads
add(88, 'pad', { n: 4, spread: 10, lp: 4, bri: 3, lfoDepth: 0.2, atk: 0.35, rel: 0.6, cho: 1.4 });
add(89, 'pad', { n: 3, spread: 6, lp: 2.5, bri: 2, lfoDepth: 0.1, atk: 0.5, rel: 0.7, cho: 1.3 });
add(90, 'pad', { n: 4, spread: 12, wave: 1, pw: 0.35, lp: 6, bri: 3, lfoDepth: 0.2, atk: 0.005, dec: 1.2, sus: 0.5, rel: 0.3 });
add(91, 'choir', { n: 3, det: 12, vow: 1, vow2: 0, morphRate: 0.1, atk: 0.5, rel: 0.7, vib: 6, vibDelay: 0.4, cho: 1.4 });
add(92, 'bowed', { n: 3, det: 10, lp: 2.5, bri: 3, body: BOWB.vla, atk: 0.5, rel: 0.7, vib: 5, vibDelay: 0.4, cho: 1.4 });
add(93, 'fm', { r1: 3.5, i1: 2.2, tau1: 4, fl1: 0.5, r2: 5.19, i2: 1.2, tau2: 3, fl2: 0.4, vk: 0.5, atk: 0.15, rel: 0.6, cho: 1.4, level: 0.4 });
add(94, 'choir', { n: 3, det: 14, vow: 0, vow2: 1, morphRate: 0.12, fs: 1.1, atk: 0.5, rel: 0.8, vib: 5, vibDelay: 0.4, cho: 1.5 });
add(95, 'pad', { n: 5, spread: 12, lp: 1.5, bri: 1, sweep: 3, swT: 3, lfoDepth: 0.4, lfoRate: 0.12, atk: 0.8, rel: 0.9, cho: 1.3 });

// synth effects
add(96, 'noisefx', { kind: 'rain', level: 0.3, rate: 70, atk: 0.3, rel: 0.6, rev: 1.5 });
add(97, 'pad', { n: 5, spread: 12, lp: 2, bri: 1.5, lfoDepth: 0.3, atk: 0.8, rel: 0.9, rev: 1.5 });
add(98, 'modal', { ratios: [1, 2.76, 5.4, 8.9, 13.3, 18.6], amps: [1, 0.8, 0.6, 0.45, 0.3, 0.2], t60: 4.5, regk: 0.5, vt: 0.8, click: 0.3, clickF: 7000, atk: 0.001, rel: 0.6, rev: 1.6 });
add(99, 'pluck', { t60: 5, regk: 0.4, tr: 0.1, hf: 3000, pos: 0.3, nz: 0.05, lp: 0.5, atk: 0.001, rel: 0.4, rev: 2, cho: 1.5 });
add(100, 'pad', { n: 5, spread: 14, lp: 10, bri: 6, lfoDepth: 0.25, atk: 0.2, rel: 0.5, cho: 1.3 });
add(101, 'choir', { n: 2, det: 10, vow: 1, vow2: 3, morphRate: 0.5, fs: 0.8, nz: 0.1, atk: 0.4, rel: 0.6, rev: 1.5 });
add(102, 'fm', { i1: 1.2, tau1: 2, fl1: 0.3, r2: 2, i2: 0.8, tau2: 1.5, fl2: 0.2, lfo: 0.3, lfoRate: 3, vk: 0.5, atk: 0.01, rel: 0.5, rev: 1.8, cho: 1.4 });
add(103, 'fm', { r1: 2.76, i1: 3, tau1: 2, fl1: 0.6, r2: 1.5, i2: 1.2, tau2: 2, fl2: 0.4, lfo: 0.5, lfoRate: 0.35, vk: 0.5, atk: 0.4, rel: 0.7, rev: 1.5, level: 0.4 });

// ethnic
add(104, 'pluck', { t60: 3, regk: 0.4, tr: 0.35, hf: 5500, pos: 0.12, nz: 0.15, lp: 0.15, bodyF: 1800, bodyQ: 2, bodyG: 0.3, buzz: 0.7, atk: 0.001, rel: 0.2 });
add(105, 'pluck', { t60: 0.9, regk: 0.4, tr: 0.4, hf: 5000, pos: 0.12, nz: 0.3, lp: 0.1, bodyF: 1100, bodyQ: 2.5, bodyG: 0.8, atk: 0.001, rel: 0.1 });
add(106, 'pluck', { t60: 1.1, regk: 0.4, tr: 0.4, hf: 5000, pos: 0.1, nz: 0.4, lp: 0.1, bodyF: 1400, bodyQ: 2.5, bodyG: 0.7, buzz: 0.25, atk: 0.001, rel: 0.1 });
add(107, 'pluck', { t60: 2, regk: 0.4, tr: 0.2, hf: 4000, pos: 0.25, nz: 0.2, lp: 0.3, bodyF: 300, bodyQ: 2, bodyG: 0.3, atk: 0.001, rel: 0.2 });
add(108, 'modal', { ratios: [1, 5.9, 14.5], amps: [1, 0.3, 0.06], t60: 1.6, regk: 0.5, vt: 0.5, click: 0.15, atk: 0.001, rel: 0.3 });
add(109, 'reed', { odd: 1, even: 0.8, roll: 0.6, forms: [[1000, 400, 1.2]], sub: 0.6, nz: 0.03, lp: 4, bri: 6, atk: 0.05, rel: 0.1 });
add(110, 'bowed', { n: 2, det: 8, lp: 4, bri: 10, bow: 1, body: [[600, 3, 0.5], [1700, 4, 0.5]], atk: 0.05, rel: 0.2, vib: 14, vibRate: 6, vibDelay: 0.2 });
add(111, 'reed', { odd: 1, even: 1, roll: 0.4, forms: [[1300, 400, 2], [2600, 600, 1]], det: 18, nz: 0.03, lp: 4, bri: 8, vib: 16, vibDelay: 0.2, atk: 0.04, rel: 0.1 });

// percussive
add(112, 'modal', { ratios: [1, 2.32, 4.25, 6.63, 9.38], amps: [1, 0.7, 0.5, 0.3, 0.2], t60: 3, regk: 0.5, vt: 0.6, click: 0.2, clickF: 6000, shift: 12, atk: 0.001, rel: 0.4 });
add(113, 'modal', { ratios: [1, 2.74, 5.4], amps: [1, 0.5, 0.25], t60: 0.8, regk: 0.4, vt: 0.5, click: 0.35, atk: 0.001, rel: 0.15 });
add(114, 'modal', { ratios: [1, 2, 3.01, 4.1], amps: [1, 0.7, 0.35, 0.15], t60: 1.4, regk: 0.5, vt: 0.5, det: 5, click: 0.2, atk: 0.001, rel: 0.2 });
add(115, 'modal', { ratios: [1, 2.4, 4.7], amps: [1, 0.4, 0.1], t60: 0.12, regk: 0.3, vt: 0.5, click: 0.4, atk: 0.001, rel: 0.05 });
add(116, 'modal', { ratios: [1, 1.59, 2.14, 2.3, 2.65], amps: [1, 0.6, 0.4, 0.3, 0.2], t60: 0.8, regk: 0.3, vt: 0.5, glide: 0.25, glideT: 0.06, click: 0.5, clickF: 2000, atk: 0.001, rel: 0.1 });
add(117, 'modal', { ratios: [1, 1.59, 2.14], amps: [1, 0.5, 0.3], t60: 0.5, regk: 0.3, vt: 0.5, glide: 0.2, glideT: 0.04, click: 0.3, clickF: 2500, atk: 0.001, rel: 0.1 });
add(118, 'modal', { ratios: [1], amps: [1], t60: 0.45, regk: 0.2, vt: 0.5, glide: 1.2, glideT: 0.05, click: 0.1, atk: 0.001, rel: 0.1 });
add(119, 'noisefx', { kind: 'rev', level: 0.4, dur: 1.6, atk: 0.001, rel: 0.05 });

// sound effects
add(120, 'noisefx', { kind: 'fret', level: 0.4, atk: 0.001, rel: 0.1 });
add(121, 'noisefx', { kind: 'breath', level: 0.4, atk: 0.15, rel: 0.4 });
add(122, 'noisefx', { kind: 'sea', level: 0.5, atk: 0.8, rel: 1, rev: 1.5 });
add(123, 'noisefx', { kind: 'bird', level: 0.3, atk: 0.01, rel: 0.2 });
add(124, 'noisefx', { kind: 'phone', level: 0.3, atk: 0.001, rel: 0.05 });
add(125, 'noisefx', { kind: 'heli', level: 0.4, atk: 0.4, rel: 0.6 });
add(126, 'noisefx', { kind: 'applause', level: 0.6, rate: 150, atk: 0.3, rel: 0.8 });
add(127, 'noisefx', { kind: 'gun', level: 0.5, atk: 0.001, rel: 0.2 });

// ---- bank 1: WATW Originals (CC0 = 1) -----------------------------------------------------------------------------------
export const ORIGINALS = [
  'Glass Harmonica', 'Tape Flute', 'Sub Pad', 'ASCII Square Lead', 'Bit Bass', 'Pluck Grid', 'Neon Bell', 'Dust Choir',
  'Ember Strings', 'Rain Keys', 'Tube Organ', 'Wire Harp', 'Noise Wind', 'Sweep Saw', 'Pulse Brass', 'Crystal Drops',
];

const O = [];
const addO = (i, model, o) => { O[i] = [model, o]; };
addO(0, 'fm', { r1: 2.756, i1: 0.35, tau1: 1, fl1: 1, r2: 5.4, i2: 0.15, tau2: 1, fl2: 1, vk: 0.2, atk: 0.25, rel: 0.6, vib: 5, vibRate: 4.5, vibDelay: 0.3, rev: 1.8, level: 0.4 });
addO(1, 'pipe', { harm: [1, 0.35, 0.12, 0.05, 0.02], nz: 0.1, det: 7, lp: 4, bri: 4, chiff: 0.15, vib: 9, vibRate: 4.2, vibDelay: 0.3, atk: 0.06, rel: 0.2, cho: 1.5 });
addO(2, 'pad', { n: 3, spread: 5, lp: 1.2, bri: 0.5, lfoDepth: 0.1, atk: 0.9, rel: 1.2, rev: 1.4 });
addO(3, 'analog', { osc: [[1, 0, -6, 1, 0.25], [1, 0, 6, 1, 0.25]], fc: 6000, kt: 1, fenv: 0, fsus: 1, q: 0.6, pwm: 0.5, pwmRate: 0.7, vib: 6, vibDelay: 0.2, atk: 0.002, rel: 0.06 });
addO(4, 'analog', { osc: [[1, 0, 0, 1, 0.25]], sub: 0.6, fc: 150, kt: 1.2, fenv: 2, fdec: 0.12, fsus: 0.3, q: 1.5, drive: 2, atk: 0.001, rel: 0.05 });
addO(5, 'pluck', { t60: 5, regk: 0.4, tr: 0.2, hf: 6000, pos: 0.15, nz: 0.1, lp: 0.2, bodyF: 500, bodyQ: 2, bodyG: 0.3, atk: 0.001, rel: 0.3, cho: 1.4 });
addO(6, 'fm', { r1: 3.5, i1: 1.5, tau1: 1.5, fl1: 0.1, r2: 1.41, i2: 1, tau2: 0.8, fl2: 0, vk: 0.8, dec: 4, sus: 0, atk: 0.001, rel: 0.4, rev: 1.6 });
addO(7, 'choir', { n: 3, det: 14, vow: 1, vow2: 2, morphRate: 0.15, nz: 0.15, atk: 0.5, rel: 0.8, vib: 4, vibDelay: 0.5, rev: 1.6 });
addO(8, 'bowed', { n: 3, det: 12, lp: 1.8, bri: 3, bow: 0.8, body: BOWB.vc, atk: 0.35, rel: 0.5, vib: 10, vibDelay: 0.4, cho: 1.4 });
addO(9, 'modal', { ratios: [1, 3.99, 9.9, 15], amps: [1, 0.4, 0.2, 0.1], t60: 2.5, regk: 0.6, vt: 0.7, det: 4, click: 0.2, clickF: 5000, atk: 0.001, rel: 0.4, rev: 1.5 });
addO(10, 'organ', { bars: [8, 4, 8, 6, 3, 4, 0, 2, 0], click: 0.4, rot: 0.3, rotRate: 5.5, atk: 0.005, rel: 0.06, vib: 4, vibDelay: 0.1 });
addO(11, 'pluck', { t60: 4, regk: 0.5, tr: 0.5, hf: 7000, pos: 0.08, nz: 0.15, lp: 0, bodyF: 2800, bodyQ: 2, bodyG: 0.3, atk: 0.001, rel: 0.3 });
addO(12, 'reed', { odd: 1, even: 0.3, roll: 0.5, nz: 0.5, nzF: 2, nzQ: 0.8, lp: 3, bri: 6, atk: 0.2, rel: 0.5, rev: 1.5 });
addO(13, 'pad', { n: 5, spread: 18, lp: 1.2, bri: 1, sweep: 4, swT: 2, lfoDepth: 0.5, lfoRate: 0.18, atk: 0.4, rel: 0.8 });
addO(14, 'analog', { osc: [[1, 0, -5, 1, 0.4], [0, 0, 5, 0.9]], fc: 700, kt: 1, fenv: 2, fdec: 0.35, fsus: 0.5, q: 1.3, pwm: 0.6, atk: 0.02, rel: 0.1 });
addO(15, 'noisefx', { kind: 'rain', level: 0.35, rate: 40, atk: 0.1, rel: 0.5, rev: 1.8 });

const DEFAULT_ID = (bank, prog) => (bank ? 'o' : 'g') + prog;
const GM = [];
const ORIG = [];
for (let i = 0; i < 128; i++) {
  const t = T[i];
  const o = Object.assign({}, t[1]);
  o.gain = (o.gain === undefined ? 1 : o.gain) * (TRIM[i] === undefined ? 1 : TRIM[i]);
  GM.push(makePreset(DEFAULT_ID(0, i), t[0], o));
}
for (let i = 0; i < 16; i++) {
  const o = Object.assign({}, O[i][1]);
  o.gain = (o.gain === undefined ? 1 : o.gain) * (OTRIM[i] === undefined ? 1 : OTRIM[i]);
  ORIG.push(makePreset(DEFAULT_ID(1, i), O[i][0], o));
}

export function melodicPreset(bankM, prog) {
  if (bankM === 1 && prog < 16) return ORIG[prog];
  return GM[prog & 127];
}

const KIT_SET = {};
for (let i = 0; i < DRUM_KITS.length; i++) KIT_SET[DRUM_KITS[i]] = true;
const DRUM_CACHE = new Map();

export function drumKit(prog) { return KIT_SET[prog] ? prog : 0; }

export function drumPreset(kitProg, note) {
  const kit = drumKit(kitProg), key = kit * 128 + note;
  let p = DRUM_CACHE.get(key);
  if (p === undefined) {
    const r = drumRecipe(kit, note);
    p = r ? makePreset('d' + kit + ':' + note, 'drum', Object.assign({ atk: 0.0007, dec: 10, sus: 1, rel: 0.05 }, r)) : null;
    DRUM_CACHE.set(key, p);
  }
  return p;
}

export function allPresets() { return { gm: GM, originals: ORIG }; }

/* The presets as the SoundFont engine reports its own ({bank, program, name}), for the instrument lists of the interface: General MIDI in bank 0,
   the WATW Originals in bank 1 and the drum kits in bank 128 (a drum channel picks its kit by program number). */
export function presetList() {
  const list = [];
  for (let i = 0; i < GM_NAMES.length; i++) list.push({ bank: 0, program: i, name: GM_NAMES[i] });
  for (let i = 0; i < ORIGINALS.length; i++) list.push({ bank: 1, program: i, name: ORIGINALS[i], family: 'Original' });
  for (const k of DRUM_KITS) list.push({ bank: 128, program: k, name: DRUM_KIT_NAMES[k] });
  return list;
}

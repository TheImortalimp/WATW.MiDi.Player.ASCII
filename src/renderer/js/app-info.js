/* Facts about the app that more than one script needs. tests/ui.test.cjs keeps `version` equal to package.json and checks that every
   demo name has a file in samples/. */
(function (W) {
  'use strict';
  W.APP = {
    name: 'WATW MIDI Player',
    caps: 'WATW MIDI PLAYER',
    repo: 'https://github.com/TheImortalimp/WATW.MiDi.Player.ASCII',
    version: '0.1.0',
    exts: ['.mid', '.midi', '.kar', '.rmi'],
    // the twelve demo files: samples/<name>.mid
    samples: [
      '01 Fire-Flame', '02 Summer-Heat', '03 Earth-Life', '04 Growth-Nature', '05 Air-Spirit', '06 Gravity-Space',
      '07 Water-Ocean', '08 Rain-Clouds', '09 Mercury-Dance', '10 Venus-Passion', '11 Earth-Being', '12 Mars-Endings'
    ]
  };
})(window.W = window.W || {});

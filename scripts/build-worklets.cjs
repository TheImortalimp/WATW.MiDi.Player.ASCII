'use strict';
/* Bundles the AudioWorklet modules that import npm packages into single self-contained ES modules.
   Usage: node scripts/build-worklets.cjs   (npm run build:worklets; runs from any working directory).
   The synth worklet needs no bundling: relative ES imports work inside a worklet. */
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const audioDir = path.join(root, 'src', 'renderer', 'audio');

// [entry, output] relative to src/renderer/audio - add one line per new bundle.
const ENTRIES = [
  ['sf-worklet-src.mjs', 'sf-worklet.js']
];

async function main() {
  const esbuild = require('esbuild');
  for (const [entry, out] of ENTRIES) {
    const outfile = path.join(audioDir, out);
    const t0 = Date.now();
    await esbuild.build({
      absWorkingDir: root,
      entryPoints: [path.join(audioDir, entry)],
      outfile,
      bundle: true,
      format: 'esm',
      platform: 'browser',
      target: 'es2022',
      minify: true,
      sourcemap: false,
      logLevel: 'warning'
    });
    const code = fs.readFileSync(outfile, 'utf8');
    if (/__require\(|\brequire\(/.test(code)) throw new Error(out + ' still contains a require() call');
    const bytes = Buffer.byteLength(code);
    console.log(out + ': ' + bytes.toLocaleString('en-US') + ' bytes (' + (bytes / 1048576).toFixed(2) + ' MiB) in ' + (Date.now() - t0) + ' ms');
  }
}

main().catch((e) => {
  console.error('build-worklets failed: ' + (e && e.message ? e.message : e));
  process.exit(1);
});

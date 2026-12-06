'use strict';
// Downloads the pinned GeneralUser GS revision into soundfonts/ and verifies its SHA-256.
// TLS verification is left at the Node defaults. Re-running is a no-op when the file is already correct.
const https = require('https');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const REV = '97049183643d5fc5a9322a69c5b09efb667c6c3a';
const URL_SF2 = 'https://github.com/mrbumpy409/GeneralUser-GS/raw/' + REV + '/GeneralUser-GS.sf2';
const SHA256 = '9575028c7a1f589f5770fccc8cff2734566af40cd26ed836944e9a5152688cfe';
const SIZE = 32319396;
const DIR = path.join(__dirname, '..', 'soundfonts');
const FILE = path.join(DIR, 'GeneralUser-GS.sf2');

function hashFile(file) {
  return new Promise(function (resolve, reject) {
    const h = crypto.createHash('sha256');
    fs.createReadStream(file).on('data', function (d) { h.update(d); }).on('end', function () { resolve(h.digest('hex')); }).on('error', reject);
  });
}

function download(url, dest, hops) {
  return new Promise(function (resolve, reject) {
    if (hops > 6) return reject(new Error('too many redirects'));
    https.get(url, { headers: { 'User-Agent': 'watw-midi-player-ascii-fetch' } }, function (res) {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume();
        return resolve(download(new (require('url').URL)(res.headers.location, url).toString(), dest, hops + 1));
      }
      if (res.statusCode !== 200) { res.resume(); return reject(new Error('HTTP ' + res.statusCode + ' for ' + url)); }
      const out = fs.createWriteStream(dest);
      let got = 0, last = 0;
      res.on('data', function (d) {
        got += d.length;
        if (got - last > 4e6) { last = got; process.stdout.write('\r  ' + (got / 1e6).toFixed(1) + ' MB'); }
      });
      res.pipe(out);
      out.on('finish', function () { out.close(function () { process.stdout.write('\r  ' + (got / 1e6).toFixed(1) + ' MB\n'); resolve(); }); });
      out.on('error', reject);
      res.on('error', reject);
    }).on('error', reject);
  });
}

(async function main() {
  fs.mkdirSync(DIR, { recursive: true });
  if (fs.existsSync(FILE) && fs.statSync(FILE).size === SIZE && (await hashFile(FILE)) === SHA256) {
    console.log('GeneralUser-GS.sf2 already present and verified');
    return;
  }
  console.log('downloading GeneralUser GS (pinned revision ' + REV.slice(0, 7) + ')');
  const part = FILE + '.part';
  await download(URL_SF2, part, 0);
  const got = await hashFile(part);
  if (got !== SHA256) {
    fs.unlinkSync(part);
    throw new Error('SHA-256 mismatch: expected ' + SHA256 + ' but got ' + got);
  }
  fs.renameSync(part, FILE);
  console.log('verified sha256 ' + SHA256);
})().catch(function (e) { console.error('fetch-soundfont failed: ' + e.message); process.exit(1); });

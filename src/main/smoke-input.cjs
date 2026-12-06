'use strict';
const assert = require('node:assert/strict');
const { setTimeout: delay } = require('node:timers/promises');

// Drive Chromium's mouse input, not HTMLElement.click(): hit testing, redraws,
// pointer capture and the browser's text selection must all participate.
module.exports = async function checkInput(wc, BrowserWindow, result, mark) {
  const run = (code) => wc.executeJavaScript(code, true);
  const until = async (test, what) => {
    for (const end = Date.now() + 5000; Date.now() < end; await delay(30)) if (await test()) return;
    throw new Error('timed out waiting for ' + what);
  };
  const check = async (name, fn) => {
    try { result.info[name] = await fn(); mark(name, true); } catch (e) { mark(name, false, e.message); }
  };
  const mouse = (type, point, buttons) => wc.debugger.sendCommand('Input.dispatchMouseEvent', {
    type, ...point, buttons, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: type === 'mouseMoved' ? 0 : 1
  });
  const paint = (id) => run(`(() => {
    const p = W.view.panels.find(p => p.d.id === ${JSON.stringify(id)});
    p.vis = true; p.html = null; p.last = -Infinity; W.S.touch(); W.view.frame(performance.now());
  })()`);
  const point = (id, col, row) => run(`(() => {
    const p = W.view.panels.find(p => p.d.id === ${JSON.stringify(id)});
    let r = p.pre.getBoundingClientRect();
    const dy = (${row} + 0.5) * r.height / p.r.rows;
    scrollBy(0, r.top + dy - innerHeight / 2);
    r = p.pre.getBoundingClientRect();
    const x = r.left + ((${col} < 0 ? p.d.cols + ${col} : ${col}) + 0.5) * r.width / p.d.cols, y = r.top + dy;
    if (!p.pre.contains(document.elementFromPoint(x, y))) throw Error('obscured: ' + p.d.id);
    return {x, y};
  })()`);
  const clickCell = async (id, col, row) => {
    const xy = await point(id, col, row);
    await mouse('mouseMoved', xy, 0);
    await paint(id); // hover highlight is visible when the user presses
    await mouse('mousePressed', xy, 1);
    await paint(id); // deterministically exercise a redraw between press and release
    await mouse('mouseReleased', xy, 0);
  };
  wc.debugger.attach();
  try {
    await run(`(async () => {
      const song = W.compose.create({title:'Input smoke', bpm:120, bars:128});
      for (let ch = 0; ch < 2; ch++) for (let i = 0; i < 96; i++)
        W.compose.addNote(song, {ch, t:i*480, dur:360, pitch:60+ch});
      W.app.openDoc(W.doc.fromSong(song, {title:'Input smoke', minEnd:128*W.compose.barTicks(song)}));
      W.S.setVol(0);
      if (!await W.app.ensureAudio()) throw Error('real audio backend did not start');
    })()`);
    await check('mousePencil', async () => {
      const start = await point('roll', 36, 10), end = await point('roll', 49, 10);
      await paint('roll');
      const expected = await run(`(() => {
        const m = W.S.rmap, song = W.S.doc.song, g = song.ppq / 4;
        const tick = col => Math.floor(W.midi.tempoMap(song).toTick(m.t0+(col-7+0.5)/m.cps)/g)*g;
        return {pitch:m.base+31-10, t0:tick(36), t1:tick(49)+g};
      })()`);
      await mouse('mouseMoved', start, 0);
      await mouse('mousePressed', start, 1);
      await mouse('mouseMoved', end, 1);
      const selected = await run('getSelection().toString()');
      await mouse('mouseReleased', end, 0);
      const notes = await run(`W.compose.notes(W.midi.parse(W.exporter.midi(W.S))).filter(n => n.pitch === ${expected.pitch}).map(({pitch,t0,t1}) => ({pitch,t0,t1}))`);
      assert.deepEqual(notes, [expected], 'export must contain exactly one note spanning the dragged cells');
      assert.equal(selected, '', 'ASCII text selected while drawing');
      assert.equal(await run('W.S.edit.undo.length'), 1);
      return expected;
    });
    await run('W.S.play()');
    await check('liveMixerMouse', async () => {
      const before = await run('W.S.A.now()');
      for (const [key, col] of [['mute', 2], ['solo', 5]]) for (const on of [true, false]) {
        await clickCell('meters', col, 2);
        const state = await run(`({on:W.S.${key}[0], audible:W.S.aud.slice(), playing:W.S.playing && W.audio.playing})`);
        assert.deepEqual(state, {on, audible: [!(on && key === 'mute'), !(on && key === 'solo')], playing:true}, key + '=' + on);
      }
      assert.ok(await run('W.S.A.now()') > before);
      return 'mute / unmute / solo / unsolo; both layers audible again without pausing';
    });
    await check('liveSatelliteMouse', async () => {
      const ids = await run('W.view.detachable()'), opened = {};
      assert.ok(ids.includes('monitor') && ids.includes('meters') && ids.includes('roll'));
      for (const mode of ['playback', 'recording']) {
        if (mode === 'recording') await run("document.getElementById('c-rec').click(); W.S.input(0x90,0,85,90)");
        opened[mode] = [];
        for (const id of ids) {
          const key = JSON.stringify(id);
          await clickCell(id, -5, 0);
          await until(() => run(`W.view.detached.includes(${key})`), mode + ' [W] ' + id);
          const child = BrowserWindow.getAllWindows().find(w => new URL(w.webContents.getURL()).searchParams.get('panel') === id);
          assert.ok(child, id + ' BrowserWindow missing');
          await until(() => child.webContents.executeJavaScript(`!!window.W?.S?.playing && !!document.querySelector('#pre-' + ${key})?.textContent.trim() && !document.querySelector('.err')`), id + ' playing and painted');
          assert.ok(await run(`W.S.playing && !!W.S.rec === ${mode === 'recording'}`), 'transport changed');
          await run(`W.popout.dock(${key})`);
          await until(async () => child.isDestroyed() && await run(`!W.popout.away(${key})`), id + ' docking');
          opened[mode].push(id);
        }
      }
      await run("W.S.input(0x80,0,85,0); document.getElementById('c-rec').click()");
      assert.ok(await run('W.S.playing && W.compose.notes(W.S.doc.song).some(n => n.pitch === 85 && n.t1 > n.t0)'), 'take not retained');
      return opened;
    });
  } finally {
    wc.debugger.detach();
    await run('W.popout.dockAll(); W.app.goHome()');
  }
};

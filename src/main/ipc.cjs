'use strict';
// IPC handlers behind window.watw. Every handler checks who is asking and validates its arguments.
const fs = require('node:fs');
const path = require('node:path');
const { isAppUrl } = require('./urls.cjs');
const F = require('./files.cjs');

// The preload keeps its own copy of these names (it cannot require local modules when sandboxed); a unit test compares them.
const CHANNELS = Object.freeze({
  openFile: 'watw:open-file',
  readFile: 'watw:read-file',
  getRecent: 'watw:get-recent',
  addRecent: 'watw:add-recent',
  clearRecent: 'watw:clear-recent',
  getSettings: 'watw:get-settings',
  setSettings: 'watw:set-settings',
  saveFile: 'watw:save-file',
  pickSoundFont: 'watw:pick-soundfont',
  toggleFullscreen: 'watw:toggle-fullscreen',
  openSubscribe: 'watw:open-subscribe',
  openUnsubscribe: 'watw:open-unsubscribe',
  openPush: 'watw:open-file-push'
});

// Only the top frame of a page served from app://watw/ may talk to us.
function isTrustedSender(event) {
  const frame = event && event.senderFrame;
  if (!frame || frame.parent) return false;
  return isAppUrl(frame.url);
}

function registerIpc({ ipcMain, dialog, BrowserWindow, app, allow, recent, settings, queue, getPrimaryContents, onSettings, fsp = fs.promises }) {
  let dialogOpen = false;

  function handle(channel, fn) {
    ipcMain.handle(channel, (event, ...args) => {
      if (!isTrustedSender(event)) throw new Error('blocked: the request did not come from the application page');
      return fn(event, ...args);
    });
  }

  function on(channel, fn) {
    ipcMain.on(channel, (event, ...args) => {
      if (isTrustedSender(event)) fn(event, ...args);
    });
  }

  const windowOf = (event) => BrowserWindow.fromWebContents(event.sender) || null;
  const showOpen = (win, options) => (win ? dialog.showOpenDialog(win, options) : dialog.showOpenDialog(options));
  const showSave = (win, options) => (win ? dialog.showSaveDialog(win, options) : dialog.showSaveDialog(options));

  // One native dialog at a time; a second request while one is open counts as "cancelled".
  async function exclusive(fn) {
    if (dialogOpen) return null;
    dialogOpen = true;
    try { return await fn(); } finally { dialogOpen = false; }
  }

  function defaultDir() {
    try { return app.getPath('documents'); } catch (e) { return app.getPath('home'); }
  }

  handle(CHANNELS.openFile, (event) => exclusive(async () => {
    const res = await showOpen(windowOf(event), {
      title: 'Open MIDI file',
      properties: ['openFile'],
      filters: [{ name: 'MIDI files', extensions: ['mid', 'midi', 'kar', 'rmi'] }, { name: 'All files', extensions: ['*'] }]
    });
    if (res.canceled || !res.filePaths || res.filePaths.length === 0) return null;
    const file = path.resolve(res.filePaths[0]);
    const bytes = await F.readCapped(file, F.LIMITS.midi, fsp);
    if (F.isMidiPath(file)) {
      allow.add(file);
      recent.add(file);
    }
    return { name: path.basename(file), path: file, bytes };
  }));

  handle(CHANNELS.readFile, (event, file) => F.readAllowedMidi(allow, file, fsp));

  handle(CHANNELS.getRecent, () => {
    const items = recent.list();
    for (const item of items) allow.add(item.path);
    return items;
  });

  handle(CHANNELS.addRecent, async (event, file) => {
    const abs = F.checkPathArg(file, 'addRecent');
    if (!F.isMidiPath(abs)) throw new Error('addRecent: only .mid, .midi, .kar and .rmi files can be added');
    let st;
    try { st = await fsp.stat(abs); } catch (e) { throw new Error('addRecent: file not found: ' + path.basename(abs)); }
    if (!st.isFile()) throw new Error('addRecent: not a file: ' + path.basename(abs));
    allow.add(abs);
    recent.add(abs);
  });

  handle(CHANNELS.clearRecent, () => {
    recent.clear();
  });

  handle(CHANNELS.getSettings, () => settings.get());

  handle(CHANNELS.setSettings, (event, value) => {
    settings.set(value);
    if (onSettings) {
      try { onSettings(); } catch (e) { /* a cosmetic follow-up must never fail the save */ }
    }
  });

  handle(CHANNELS.saveFile, async (event, req) => {
    const request = F.validateSaveRequest(req);
    return exclusive(async () => {
      const res = await showSave(windowOf(event), {
        title: 'Save',
        defaultPath: path.join(defaultDir(), request.defaultName),
        filters: request.filters
      });
      if (res.canceled || !res.filePath) return null;
      const file = path.resolve(res.filePath);
      if (F.isDangerousSaveTarget(file)) throw new Error('saveFile: refusing to write an executable or script file type (' + path.extname(file) + ')');
      await fsp.writeFile(file, request.bytes);
      return { path: file };
    });
  });

  handle(CHANNELS.pickSoundFont, (event) => exclusive(async () => {
    const res = await showOpen(windowOf(event), {
      title: 'Load SoundFont',
      properties: ['openFile'],
      filters: [{ name: 'SoundFont / DLS', extensions: ['sf2', 'sf3', 'dls'] }, { name: 'All files', extensions: ['*'] }]
    });
    if (res.canceled || !res.filePaths || res.filePaths.length === 0) return null;
    const file = path.resolve(res.filePaths[0]);
    if (!F.isSoundFontPath(file)) throw new Error('pickSoundFont: choose a .sf2, .sf3 or .dls file');
    const bytes = await F.readCapped(file, F.LIMITS.soundfont, fsp);
    return { name: path.basename(file), path: file, bytes };
  }));

  on(CHANNELS.toggleFullscreen, (event) => {
    const win = windowOf(event);
    if (win) win.setFullScreen(!win.isFullScreen());
  });

  const isPrimary = (event) => {
    const primary = getPrimaryContents();
    return !!primary && !primary.isDestroyed() && primary.id === event.sender.id;
  };
  on(CHANNELS.openSubscribe, (event) => { if (isPrimary(event)) queue.subscribe(); });
  on(CHANNELS.openUnsubscribe, (event) => { if (isPrimary(event)) queue.unsubscribe(); });
}

module.exports = { CHANNELS, isTrustedSender, registerIpc };

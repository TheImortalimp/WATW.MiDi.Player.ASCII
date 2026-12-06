'use strict';
// window.watw: the only bridge between the page and the main process. Sandboxed preloads cannot require local
// modules, so the channel names are repeated here (tests/shell.test.cjs checks they match src/main/ipc.cjs).
const { contextBridge, ipcRenderer, webUtils } = require('electron');

const CH = {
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
};

function appVersion() {
  const arg = process.argv.find((a) => typeof a === 'string' && a.startsWith('--watw-version='));
  return arg ? arg.slice('--watw-version='.length) : '';
}

// Electron prefixes handler errors with "Error invoking remote method '...': Error: "; the page gets the plain message.
function invoke(channel, ...args) {
  return ipcRenderer.invoke(channel, ...args).catch((err) => {
    const message = String((err && err.message) || err).replace(/^Error invoking remote method '[^']*': (?:[A-Za-z]*Error: )?/, '');
    throw new Error(message);
  });
}

// A typed array that is only a window into a bigger buffer would drag the whole buffer through IPC.
function exactBytes(value) {
  if (value instanceof Uint8Array && (value.byteOffset !== 0 || value.buffer.byteLength !== value.byteLength)) return value.slice();
  return value;
}

const openListeners = new Set();
let subscribed = false;

function onPush(event, payload) {
  for (const cb of Array.from(openListeners)) {
    try { cb(payload); } catch (e) { console.error('onOpenFile callback failed:', e); }
  }
}

const api = {
  isElectron: true,
  platform: process.platform,
  versions: {
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    node: process.versions.node,
    app: appVersion()
  },
  openFile: () => invoke(CH.openFile),
  readFile: (path) => invoke(CH.readFile, path),
  pathForFile(file) {
    try { return webUtils.getPathForFile(file); } catch (e) { return ''; }
  },
  getRecent: () => invoke(CH.getRecent),
  addRecent: (path) => invoke(CH.addRecent, path),
  clearRecent: () => invoke(CH.clearRecent),
  getSettings: () => invoke(CH.getSettings),
  setSettings: (settings) => invoke(CH.setSettings, settings),
  saveFile(options) {
    if (options && typeof options === 'object' && options.bytes) options = Object.assign({}, options, { bytes: exactBytes(options.bytes) });
    return invoke(CH.saveFile, options);
  },
  pickSoundFont: () => invoke(CH.pickSoundFont),
  onOpenFile(cb) {
    if (typeof cb !== 'function') throw new TypeError('onOpenFile: a function is required');
    openListeners.add(cb);
    if (!subscribed) {
      subscribed = true;
      ipcRenderer.on(CH.openPush, onPush);
    }
    ipcRenderer.send(CH.openSubscribe);
    return function unsubscribe() {
      openListeners.delete(cb);
      if (openListeners.size === 0 && subscribed) {
        subscribed = false;
        ipcRenderer.removeListener(CH.openPush, onPush);
        ipcRenderer.send(CH.openUnsubscribe);
      }
    };
  },
  toggleFullscreen() {
    ipcRenderer.send(CH.toggleFullscreen);
  }
};

contextBridge.exposeInMainWorld('watw', api);

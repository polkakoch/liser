'use strict';
// Мост для виджета задач: только то, что ему нужно, и ничего больше
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('widget', {
  ready: () => ipcRenderer.send('widget:ready'),
  check: (pageId, blockId, checked) => ipcRenderer.send('widget:check', { pageId, blockId, checked }),
  add: (text) => ipcRenderer.send('widget:add', text),
  open: (pageId, blockId) => ipcRenderer.send('widget:open', { pageId, blockId }),
  height: (h) => ipcRenderer.send('widget:height', h),
  pin: () => ipcRenderer.send('widget:pin'),
  close: () => ipcRenderer.send('widget:close'),
  hide: () => ipcRenderer.send('widget:hide'),
  collapse: (on) => ipcRenderer.send('widget:collapse', on),
  on: (channel, fn) => { if (channel === 'items' || channel === 'look' || channel === 'focus') ipcRenderer.on(channel, (_e, data) => fn(data)); },
});

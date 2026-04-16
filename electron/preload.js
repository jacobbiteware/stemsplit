const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('electronAPI', {
  // Expose IPC channels if needed in the future
  platform: process.platform,
})

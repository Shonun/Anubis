const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('anubisSearch', {
  search: (query, limit = 5) => ipcRenderer.invoke('anubis-search', query, limit)
});
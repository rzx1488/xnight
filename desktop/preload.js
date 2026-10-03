'use strict';
// Reserved for future native bridges (notifications, deep links). Kept minimal
// and contextIsolated so the web app cannot reach Node.
const { contextBridge } = require('electron');
contextBridge.exposeInMainWorld('xnightDesktop', { isDesktop: true, platform: process.platform });

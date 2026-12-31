import { contextBridge, ipcRenderer } from 'electron';
import type { YamiboDesktopAPI } from '../src/platform/desktopBridge';

interface StorageInitPayload {
  version: string;
  entries: Array<[string, string]>;
}

const initPayload = ipcRenderer.sendSync('yamibo:storage-init') as StorageInitPayload | undefined;
const storageMap = new Map<string, string>(
  Array.isArray(initPayload?.entries) ? initPayload.entries : [],
);

const api: YamiboDesktopAPI = {
  isDesktop: true,
  platform: process.platform,
  appVersion: initPayload?.version || '1.3.0',

  fetchDoc(req) {
    return ipcRenderer.invoke('yamibo:fetch-doc', req);
  },

  fetchPic(req) {
    return ipcRenderer.invoke('yamibo:fetch-pic', req);
  },

  evalSignScript(scriptHtml: string, baseUrl: string) {
    return ipcRenderer.invoke('yamibo:eval-sign', { scriptHtml, baseUrl });
  },

  openLoginWindow(loginUrl: string) {
    return ipcRenderer.invoke('yamibo:open-login', { loginUrl });
  },

  checkAuthCookies() {
    return ipcRenderer.invoke('yamibo:check-auth-cookies');
  },

  clearCookies() {
    return ipcRenderer.invoke('yamibo:clear-cookies');
  },

  storageGetSync(key: string): string | undefined {
    return storageMap.get(String(key));
  },

  storageSetSync(key: string, value: string): void {
    const k = String(key);
    const v = String(value);
    storageMap.set(k, v);
    ipcRenderer.send('yamibo:storage-set', { key: k, value: v });
  },

  storageDeleteSync(key: string): void {
    const k = String(key);
    storageMap.delete(k);
    ipcRenderer.send('yamibo:storage-delete', k);
  },

  storageGetAllKeysSync(): string[] {
    return Array.from(storageMap.keys());
  },

  clearImageCache() {
    return ipcRenderer.invoke('yamibo:clear-image-cache');
  },

  windowControls: {
    toggleFullscreen() {
      return ipcRenderer.invoke('yamibo:window-toggle-fullscreen');
    },
    isFullscreen() {
      return ipcRenderer.invoke('yamibo:window-is-fullscreen');
    },
    setTitle(title: string) {
      ipcRenderer.send('yamibo:window-set-title', String(title));
    },
  },
};

contextBridge.exposeInMainWorld('yamiboDesktop', api);

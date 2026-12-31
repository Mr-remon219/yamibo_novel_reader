import { getDesktopBridge } from './desktopBridge';

export interface CookieStoreWeb {
  clearAll: (useWebKit?: boolean) => Promise<boolean>;
  get: (url: string, useWebKit?: boolean) => Promise<Record<string, any>>;
  set: (url: string, cookie: Record<string, any>, useWebKit?: boolean) => Promise<boolean>;
}

const CookieManager: CookieStoreWeb = {
  async clearAll(): Promise<boolean> {
    const bridge = getDesktopBridge();
    if (bridge) {
      await bridge.clearCookies();
      return true;
    }
    if (typeof document !== 'undefined' && typeof document.cookie === 'string') {
      const cookies = document.cookie.split(';');
      for (const rawCookie of cookies) {
        const eqIdx = rawCookie.indexOf('=');
        const name = (eqIdx > -1 ? rawCookie.slice(0, eqIdx) : rawCookie).trim();
        if (name) {
          document.cookie = `${name}=;expires=Thu, 01 Jan 1970 00:00:00 GMT;path=/`;
        }
      }
    }
    return true;
  },
  async get(): Promise<Record<string, any>> {
    return {};
  },
  async set(): Promise<boolean> {
    return true;
  },
};

export default CookieManager;
export { CookieManager };

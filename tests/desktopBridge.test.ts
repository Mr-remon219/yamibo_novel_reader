import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { getDesktopBridge, isDesktopEnv, type YamiboDesktopAPI } from '../src/platform/desktopBridge';
import { MMKV, MMKVGetJson, MMKVSetJson, MMKVStorage } from '../src/store/MKKVStorage.web';
import type * as DimensionsModule from '../src/constants/Dimensions';

const rnMockState = {
  os: 'web' as 'web' | 'android',
  screenWidth: 1920,
  screenHeight: 1080,
  statusBarHeight: undefined as number | undefined,
};
(globalThis as any).__YAMIBO_TEST_RN_STATE__ = rnMockState;

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === 'react-native') {
      return {
        shortCircuit: true,
        url: 'mock://react-native',
      };
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url === 'mock://react-native') {
      return {
        shortCircuit: true,
        format: 'module',
        source: `
          const st = globalThis.__YAMIBO_TEST_RN_STATE__;
          export const Dimensions = { get: () => ({ width: st.screenWidth, height: st.screenHeight }) };
          export const Platform = { get OS() { return st.os; } };
          export const StatusBar = { get currentHeight() { return st.statusBarHeight; } };
        `,
      };
    }
    return nextLoad(url, context);
  },
});

function createMockDesktopBridge(): YamiboDesktopAPI {
  const store = new Map<string, string>();
  return {
    isDesktop: true,
    platform: 'win32',
    appVersion: '1.2.0',
    async fetchDoc() {
      return { code: 200, result: '' };
    },
    async fetchPic() {
      return { code: 200, result: '' };
    },
    async evalSignScript() {
      return '';
    },
    async openLoginWindow() {
      return { loggedIn: false };
    },
    async checkAuthCookies() {
      return false;
    },
    async clearCookies() {},
    storageGetSync(key: string) {
      return store.get(key);
    },
    storageSetSync(key: string, value: string) {
      store.set(key, value);
    },
    storageDeleteSync(key: string) {
      store.delete(key);
    },
    storageGetAllKeysSync() {
      return Array.from(store.keys());
    },
    async clearImageCache() {},
    windowControls: {
      async toggleFullscreen() {
        return true;
      },
      async isFullscreen() {
        return false;
      },
      setTitle() {},
    },
  };
}

function createMockLocalStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(key: string) {
      return map.has(key) ? map.get(key)! : null;
    },
    key(index: number) {
      return Array.from(map.keys())[index] ?? null;
    },
    removeItem(key: string) {
      map.delete(key);
    },
    setItem(key: string, value: string) {
      map.set(key, String(value));
    },
  };
}

describe('desktopBridge & MKKVStorage.web persistence (R1)', () => {
  it('detects desktop bridge only when window.yamiboDesktop.isDesktop === true', () => {
    const prevWindow = (globalThis as any).window;
    try {
      delete (globalThis as any).window;
      assert.equal(getDesktopBridge(), undefined);
      assert.equal(isDesktopEnv(), false);

      (globalThis as any).window = { yamiboDesktop: { isDesktop: false } };
      assert.equal(getDesktopBridge(), undefined);
      assert.equal(isDesktopEnv(), false);

      const bridge = createMockDesktopBridge();
      (globalThis as any).window = { yamiboDesktop: bridge };
      assert.equal(getDesktopBridge(), bridge);
      assert.equal(isDesktopEnv(), true);
    } finally {
      if (prevWindow === undefined) {
        delete (globalThis as any).window;
      } else {
        (globalThis as any).window = prevWindow;
      }
    }
  });

  it('persists via window.yamiboDesktop sync storage when present', () => {
    const prevWindow = (globalThis as any).window;
    const bridge = createMockDesktopBridge();
    (globalThis as any).window = { yamiboDesktop: bridge };
    try {
      MMKVStorage.clearAll();
      MMKVStorage.set('flag', true);
      MMKVStorage.set('count', 42);
      assert.equal(MMKVStorage.getBoolean('flag'), true);
      assert.equal(MMKVStorage.getNumber('count'), 42);

      MMKVSetJson('config.themeId', 'midnight-slate');
      MMKVSetJson('config.volPaging', true);
      assert.equal(MMKVGetJson('config.themeId'), 'midnight-slate');
      assert.equal(MMKVGetJson('config.volPaging'), true);
      assert.equal(bridge.storageGetSync('flag'), 'true');
      assert.ok(MMKVStorage.getAllKeys().includes('config'));

      MMKVStorage.delete('flag');
      assert.equal(MMKVStorage.getString('flag'), undefined);
    } finally {
      if (prevWindow === undefined) {
        delete (globalThis as any).window;
      } else {
        (globalThis as any).window = prevWindow;
      }
    }
  });

  it('falls back cleanly to window.localStorage and then Node in-memory Map', () => {
    const prevWindow = (globalThis as any).window;
    try {
      // 1. localStorage fallback
      const localStorage = createMockLocalStorage();
      (globalThis as any).window = { localStorage };
      const lsStorage = new MMKV();
      lsStorage.set('ls-key', 'hello-web');
      assert.equal(localStorage.getItem('ls-key'), 'hello-web');
      assert.equal(lsStorage.getString('ls-key'), 'hello-web');
      assert.deepEqual(lsStorage.getAllKeys(), ['ls-key']);
      lsStorage.clearAll();
      assert.equal(localStorage.length, 0);

      // 2. Node in-memory Map fallback (no window)
      delete (globalThis as any).window;
      MMKVStorage.clearAll();
      MMKVSetJson('novel.lastTid', '12345');
      assert.equal(MMKVGetJson('novel.lastTid'), '12345');
      assert.throws(() => MMKVGetJson('missing.key'));

      // 3. QuotaExceededError fallback when localStorage.setItem throws
      const quotaLs = createMockLocalStorage();
      quotaLs.setItem = () => {
        const err = new Error('QuotaExceededError');
        err.name = 'QuotaExceededError';
        throw err;
      };
      (globalThis as any).window = { localStorage: quotaLs };
      const quotaStorage = new MMKV();
      quotaStorage.set('quota-key', 'memory-persisted');
      assert.equal(quotaStorage.getString('quota-key'), 'memory-persisted');
      assert.ok(quotaStorage.getAllKeys().includes('quota-key'));

      // 4. MMKVSetJson dot-key resilience when parent JSON is corrupt or non-object
      quotaStorage.set('brokenParent', '{not-valid-json');
      MMKVSetJson('brokenParent.themeId', 'sepia-paper');
      assert.equal(MMKVGetJson('brokenParent.themeId'), 'sepia-paper');

      quotaStorage.set('arrayParent', '[1,2,3]');
      MMKVSetJson('arrayParent.flag', true);
      assert.equal(MMKVGetJson('arrayParent.flag'), true);
    } finally {
      if (prevWindow === undefined) {
        delete (globalThis as any).window;
      } else {
        (globalThis as any).window = prevWindow;
      }
    }
  });
});

const dynamicImport = new Function('u', 'return import(u)') as (
  u: string,
) => Promise<typeof DimensionsModule>;

describe('Dimensions.ts - web px2dp normalization & STATUS_BAR_HEIGHT safety (R1)', () => {
  it('normalizes px2dp to 0.5x on web desktop monitors and sets STATUS_BAR_HEIGHT = 0 when undefined', async () => {
    const dimsBaseUrl = pathToFileURL(path.resolve('src/constants/Dimensions.ts')).href;

    rnMockState.os = 'web';
    rnMockState.screenWidth = 1920;
    rnMockState.screenHeight = 1080;
    rnMockState.statusBarHeight = undefined;

    const webDims = await dynamicImport(`${dimsBaseUrl}?case=web`);
    assert.equal(webDims.STATUS_BAR_HEIGHT, 0);
    assert.equal(Number.isNaN(webDims.STATUS_BAR_HEIGHT), false);
    assert.equal(webDims.px2dp(100), 50);
    assert.equal(webDims.px2dp(420), 210);

    rnMockState.os = 'android';
    rnMockState.screenWidth = 750;
    rnMockState.screenHeight = 1600;
    rnMockState.statusBarHeight = 24;

    const androidDims = await dynamicImport(`${dimsBaseUrl}?case=android`);
    assert.equal(androidDims.STATUS_BAR_HEIGHT, 24);
    assert.equal(androidDims.px2dp(100), 100);
  });
});

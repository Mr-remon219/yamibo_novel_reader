import { getDesktopBridge } from '../platform/desktopBridge';

const memoryStorage = new Map<string, string>();

function getWebStorage(): Storage | undefined {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    // Ignore restricted storage access
  }
  return undefined;
}

export class MMKV {
  getString(key: string): string | undefined {
    const bridge = getDesktopBridge();
    if (bridge) {
      return bridge.storageGetSync(key);
    }
    const ls = getWebStorage();
    if (ls) {
      const val = ls.getItem(key);
      if (val !== null) return val;
    }
    return memoryStorage.get(key);
  }

  getBoolean(key: string): boolean | undefined {
    const raw = this.getString(key);
    if (raw === undefined) return undefined;
    if (raw === 'true') return true;
    if (raw === 'false') return false;
    return Boolean(raw);
  }

  getNumber(key: string): number | undefined {
    const raw = this.getString(key);
    if (raw === undefined) return undefined;
    const num = Number(raw);
    return Number.isFinite(num) ? num : undefined;
  }

  set(key: string, value: string | boolean | number): void {
    const serialized = String(value);
    const bridge = getDesktopBridge();
    if (bridge) {
      bridge.storageSetSync(key, serialized);
      return;
    }
    const ls = getWebStorage();
    if (ls) {
      try {
        ls.setItem(key, serialized);
        memoryStorage.delete(key);
        return;
      } catch {
        // Fallback to memory if quota exceeded
      }
    }
    memoryStorage.set(key, serialized);
  }

  delete(key: string): void {
    const bridge = getDesktopBridge();
    if (bridge) {
      bridge.storageDeleteSync(key);
      return;
    }
    const ls = getWebStorage();
    if (ls) {
      ls.removeItem(key);
    }
    memoryStorage.delete(key);
  }

  getAllKeys(): string[] {
    const bridge = getDesktopBridge();
    if (bridge) {
      return bridge.storageGetAllKeysSync();
    }
    const ls = getWebStorage();
    if (ls) {
      const keySet = new Set<string>();
      for (let i = 0; i < ls.length; i++) {
        const k = ls.key(i);
        if (k !== null) keySet.add(k);
      }
      for (const k of memoryStorage.keys()) {
        keySet.add(k);
      }
      return Array.from(keySet);
    }
    return Array.from(memoryStorage.keys());
  }

  clearAll(): void {
    for (const k of this.getAllKeys()) {
      this.delete(k);
    }
  }
}

export const MMKVStorage = new MMKV();
export const storage = MMKVStorage;

export function MMKVGetJson(key: string): any {
  try {
    if (key.includes('.')) {
      const keys = key.split('.');
      const raw = MMKVStorage.getString(keys[0]);
      if (!raw) throw new Error();
      return JSON.parse(raw)[keys[1]];
    }
    const raw = MMKVStorage.getString(key);
    if (raw === undefined) throw new Error();
    return JSON.parse(raw);
  } catch {
    throw new Error();
  }
}

export function MMKVSetJson(key: string, value: any): void {
  if (key.includes('.')) {
    const keys = key.split('.');
    const raw = MMKVStorage.getString(keys[0]);
    let parent: Record<string, any> = {};
    if (raw) {
      try {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          parent = parsed;
        }
      } catch {
        parent = {};
      }
    }
    MMKVStorage.set(keys[0], JSON.stringify(Object.assign({}, parent, { [keys[1]]: value })));
  } else {
    MMKVStorage.set(key, JSON.stringify(value));
  }
}

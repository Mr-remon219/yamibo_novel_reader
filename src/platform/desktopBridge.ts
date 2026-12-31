export interface DesktopFetchResult {
  code: number;       // HTTP status or 600 (timeout) / 601 (network error)
  result: string;     // HTML/text for 'doc'; file/cache/data URI for 'pic'
  width?: number;
  height?: number;
  finalUrl?: string;
}

export interface YamiboDesktopAPI {
  isDesktop: true;
  platform: string;
  appVersion: string;
  fetchDoc(req: {
    url: string;
    method?: string;
    timeout?: number;
    payload?: string | null;
  }): Promise<DesktopFetchResult>;
  fetchPic(req: { url: string; timeout?: number }): Promise<DesktopFetchResult>;
  evalSignScript(scriptHtml: string, baseUrl: string): Promise<string>;
  openLoginWindow(loginUrl: string): Promise<{ loggedIn: boolean }>;
  checkAuthCookies(): Promise<boolean>;
  clearCookies(): Promise<void>;
  storageGetSync(key: string): string | undefined;
  storageSetSync(key: string, value: string): void;
  storageDeleteSync(key: string): void;
  storageGetAllKeysSync(): string[];
  clearImageCache(): Promise<void>;
  windowControls: {
    toggleFullscreen(): Promise<boolean>;
    isFullscreen(): Promise<boolean>;
    setTitle(title: string): void;
  };
}

export function getDesktopBridge(): YamiboDesktopAPI | undefined {
  const win =
    typeof window !== 'undefined'
      ? (window as unknown as { yamiboDesktop?: YamiboDesktopAPI })
      : (globalThis as unknown as { yamiboDesktop?: YamiboDesktopAPI });
  const bridge = win?.yamiboDesktop;
  if (bridge && bridge.isDesktop === true) {
    return bridge;
  }
  return undefined;
}

export function isDesktopEnv(): boolean {
  return getDesktopBridge() !== undefined;
}

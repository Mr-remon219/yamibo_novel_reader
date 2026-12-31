import {
  app,
  BrowserWindow,
  ipcMain,
  nativeImage,
  protocol,
  session,
} from 'electron';
import crypto from 'crypto';
import fs from 'fs';
import fsPromises from 'fs/promises';
import path from 'path';

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'app',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
    },
  },
]);

const YAMIBO_BASE_URL = 'https://bbs.yamibo.com';
const DESKTOP_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';
const IMAGE_MEMORY_CACHE_LIMIT = 200;

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.cjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.map': 'application/json; charset=utf-8',
};

interface CachedImageMeta {
  fileName: string;
  mimeType: string;
  width: number;
  height: number;
}

let mainWindow: BrowserWindow | null = null;
let storageLoaded = false;
let storageDirty = false;
let storageGeneration = 0;
const storageMap = new Map<string, string>();
let storageWriteChain: Promise<void> = Promise.resolve();
let storageFlushTimer: NodeJS.Timeout | null = null;
const imageMemoryCache = new Map<string, CachedImageMeta>();

function getWebDistDir(): string {
  if (app.isPackaged) {
    return path.join(app.getAppPath(), 'web-dist');
  }
  return path.resolve(__dirname, '../web-dist');
}

function getStorageFilePath(): string {
  return path.join(app.getPath('userData'), 'yamibo-storage.json');
}

function getImageCacheDir(): string {
  return path.join(app.getPath('userData'), 'image-cache');
}

function ensureStorageLoaded(): void {
  if (storageLoaded) return;
  storageLoaded = true;
  const filePath = getStorageFilePath();
  try {
    if (fs.existsSync(filePath)) {
      const raw = fs.readFileSync(filePath, 'utf8');
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        for (const [k, v] of Object.entries(parsed)) {
          if (v !== undefined && v !== null) {
            storageMap.set(k, String(v));
          }
        }
      }
    }
  } catch {
    // Start with empty map if storage file is corrupt
  }
}

function buildStorageSnapshotJson(): string {
  const snapshot: Record<string, string> = {};
  for (const [k, v] of storageMap.entries()) {
    snapshot[k] = v;
  }
  return JSON.stringify(snapshot);
}

async function flushStorageToDisk(): Promise<void> {
  if (!storageLoaded || !storageDirty) return;
  const filePath = getStorageFilePath();
  const dir = path.dirname(filePath);
  const tmpPath = `${filePath}.${process.pid}.tmp`;
  const gen = storageGeneration;
  const serialized = buildStorageSnapshotJson();
  storageWriteChain = storageWriteChain
    .then(async () => {
      await fsPromises.mkdir(dir, { recursive: true });
      await fsPromises.writeFile(tmpPath, serialized, 'utf8');
      await fsPromises.rename(tmpPath, filePath);
      if (storageGeneration === gen) {
        storageDirty = false;
      }
    })
    .catch(() => {});
  return storageWriteChain;
}

function flushStorageToDiskSync(): void {
  if (!storageLoaded || !storageDirty) return;
  const filePath = getStorageFilePath();
  const dir = path.dirname(filePath);
  const tmpPath = `${filePath}.${process.pid}.sync.tmp`;
  try {
    const serialized = buildStorageSnapshotJson();
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(tmpPath, serialized, 'utf8');
    fs.renameSync(tmpPath, filePath);
    storageDirty = false;
  } catch {
    // Best-effort synchronous flush on quit
  }
}

function scheduleStorageFlush(): void {
  storageDirty = true;
  storageGeneration += 1;
  if (storageFlushTimer) {
    clearTimeout(storageFlushTimer);
  }
  storageFlushTimer = setTimeout(() => {
    storageFlushTimer = null;
    void flushStorageToDisk();
  }, 50);
}

function isPlainObject(val: unknown): val is Record<string, unknown> {
  return Boolean(val && typeof val === 'object' && !Array.isArray(val));
}

function normalizeTimeoutMs(timeout: unknown): number {
  return typeof timeout === 'number' && Number.isFinite(timeout) && timeout > 0
    ? timeout
    : 30000;
}

function normalizeTargetUrl(rawUrl: string): string {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) return YAMIBO_BASE_URL;
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (trimmed.startsWith('//')) return `https:${trimmed}`;
  if (trimmed.startsWith('/')) return `${YAMIBO_BASE_URL}${trimmed}`;
  return `${YAMIBO_BASE_URL}/${trimmed}`;
}

function getMimeFromExt(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  return MIME_TYPES[ext] || 'application/octet-stream';
}

function getExtFromMime(mimeType: string, targetUrl: string): string {
  const lower = (mimeType || '').toLowerCase();
  if (lower.includes('png')) return '.png';
  if (lower.includes('gif')) return '.gif';
  if (lower.includes('webp')) return '.webp';
  if (lower.includes('svg')) return '.svg';
  if (lower.includes('jpeg') || lower.includes('jpg')) return '.jpg';
  const urlExt = path.extname(targetUrl.split('?')[0] || '').toLowerCase();
  if (['.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg'].includes(urlExt)) {
    return urlExt;
  }
  return '.jpg';
}

function rememberImageMeta(key: string, meta: CachedImageMeta): void {
  if (imageMemoryCache.has(key)) {
    imageMemoryCache.delete(key);
  }
  imageMemoryCache.set(key, meta);
  if (imageMemoryCache.size > IMAGE_MEMORY_CACHE_LIMIT) {
    const oldest = imageMemoryCache.keys().next().value;
    if (oldest !== undefined) {
      imageMemoryCache.delete(oldest);
    }
  }
}

function shouldReturnDataUri(): boolean {
  const startUrl = process.env.YAMIBO_START_URL;
  return Boolean(startUrl && !startUrl.startsWith('app://'));
}

async function formatCachedPicResult(
  cacheDir: string,
  meta: CachedImageMeta,
): Promise<string> {
  if (shouldReturnDataUri()) {
    const buf = await fsPromises.readFile(path.join(cacheDir, meta.fileName));
    return `data:${meta.mimeType};base64,${buf.toString('base64')}`;
  }
  return `app://yamibo.local/__cache/${meta.fileName}`;
}

async function checkAuthCookiesInSession(): Promise<boolean> {
  const yamiboSession = session.fromPartition('persist:yamibo');
  const cookies = await yamiboSession.cookies.get({ domain: 'bbs.yamibo.com' });
  return cookies.some(
    (c) =>
      Boolean(c.value) &&
      (c.name === 'cdb_auth' || c.name === 'auth' || c.name.endsWith('_auth')),
  );
}

function isSafeChildPath(baseDir: string, targetPath: string): boolean {
  const resolvedBase = path.resolve(baseDir);
  const resolvedTarget = path.resolve(targetPath);
  return (
    resolvedTarget === resolvedBase ||
    resolvedTarget.startsWith(resolvedBase + path.sep)
  );
}

function registerAppProtocol(): void {
  const webDistDir = path.resolve(getWebDistDir());
  const imageCacheDir = path.resolve(getImageCacheDir());

  protocol.handle('app', async (request) => {
    try {
      const parsed = new URL(request.url);
      const rawPathname = decodeURIComponent(parsed.pathname || '/');

      if (rawPathname.startsWith('/__cache/')) {
        const relCachePath = rawPathname.slice('/__cache/'.length).replace(/^\/+/, '');
        if (!relCachePath) {
          return new Response('Not Found', { status: 404 });
        }
        const candidate = path.resolve(imageCacheDir, relCachePath);
        if (!isSafeChildPath(imageCacheDir, candidate) || !fs.existsSync(candidate)) {
          return new Response('Not Found', { status: 404 });
        }
        const stat = await fsPromises.stat(candidate);
        if (!stat.isFile()) {
          return new Response('Not Found', { status: 404 });
        }
        const buf = await fsPromises.readFile(candidate);
        return new Response(buf, {
          status: 200,
          headers: {
            'Content-Type': getMimeFromExt(candidate),
            'Cache-Control': 'public, max-age=31536000',
          },
        });
      }

      let relPath = rawPathname.replace(/^\/+/, '');
      if (!relPath) {
        relPath = 'index.html';
      }

      let filePath = path.resolve(webDistDir, relPath);
      if (!isSafeChildPath(webDistDir, filePath)) {
        return new Response('Forbidden', { status: 403 });
      }

      if (fs.existsSync(filePath) && fs.statSync(filePath).isDirectory()) {
        filePath = path.join(filePath, 'index.html');
      }

      if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
        if (!path.extname(relPath)) {
          filePath = path.join(webDistDir, 'index.html');
        } else {
          return new Response('Not Found', { status: 404 });
        }
      }

      const data = await fsPromises.readFile(filePath);
      return new Response(data, {
        status: 200,
        headers: {
          'Content-Type': getMimeFromExt(filePath),
        },
      });
    } catch {
      return new Response('Internal Server Error', { status: 500 });
    }
  });
}

function getAppVersion(): string {
  try {
    const pkgPath = app.isPackaged
      ? path.join(app.getAppPath(), 'package.json')
      : path.resolve(__dirname, '../package.json');
    if (fs.existsSync(pkgPath)) {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as { version?: string };
      if (pkg?.version) return String(pkg.version);
    }
  } catch {
    // Fallback to Electron app.getVersion()
  }
  return app.getVersion();
}

function registerIpcHandlers(): void {
  const yamiboSession = session.fromPartition('persist:yamibo');

  ipcMain.on('yamibo:storage-init', (event) => {
    ensureStorageLoaded();
    event.returnValue = {
      version: getAppVersion(),
      entries: Array.from(storageMap.entries()),
    };
  });

  ipcMain.on('yamibo:storage-set', (_event, payload: unknown) => {
    if (!isPlainObject(payload) || payload.key === undefined || payload.key === null) {
      return;
    }
    ensureStorageLoaded();
    storageMap.set(String(payload.key), String(payload.value ?? ''));
    scheduleStorageFlush();
  });

  ipcMain.on('yamibo:storage-delete', (_event, key: unknown) => {
    if (key === undefined || key === null || typeof key === 'object') {
      return;
    }
    ensureStorageLoaded();
    storageMap.delete(String(key));
    scheduleStorageFlush();
  });

  ipcMain.handle(
    'yamibo:fetch-doc',
    async (_event, req: unknown) => {
      if (!isPlainObject(req) || typeof req.url !== 'string' || !req.url.trim()) {
        return { code: 400, result: 'Invalid request' };
      }
      const targetUrl = normalizeTargetUrl(req.url);
      const method =
        typeof req.method === 'string' && req.method.trim()
          ? req.method.trim().toUpperCase()
          : 'GET';
      const timeoutMs = normalizeTimeoutMs(req.timeout);
      const payloadStr = typeof req.payload === 'string' ? req.payload : null;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);

      try {
        const headers: Record<string, string> = {
          Referer: `${YAMIBO_BASE_URL}/`,
          'User-Agent': DESKTOP_USER_AGENT,
        };
        if (method === 'POST' && payloadStr) {
          headers['Content-Type'] = 'application/x-www-form-urlencoded';
        }
        const response = await yamiboSession.fetch(targetUrl, {
          method,
          headers,
          body: method === 'POST' && payloadStr ? payloadStr : undefined,
          signal: controller.signal,
        });
        const text = await response.text();
        return {
          code: response.status,
          result: text,
          finalUrl: response.url || targetUrl,
        };
      } catch (err: any) {
        if (err?.name === 'AbortError') {
          return { code: 600, result: 'Request timeout', finalUrl: targetUrl };
        }
        return {
          code: 601,
          result: err instanceof Error ? err.message : String(err || 'Network error'),
          finalUrl: targetUrl,
        };
      } finally {
        clearTimeout(timer);
      }
    },
  );

  ipcMain.handle(
    'yamibo:fetch-pic',
    async (_event, req: unknown) => {
      if (!isPlainObject(req) || typeof req.url !== 'string' || !req.url.trim()) {
        return { code: 400, result: 'Invalid request' };
      }
      const targetUrl = normalizeTargetUrl(req.url);
      const cacheKey = crypto.createHash('sha256').update(targetUrl).digest('hex');
      const cacheDir = getImageCacheDir();

      const memMeta = imageMemoryCache.get(cacheKey);
      if (memMeta && fs.existsSync(path.join(cacheDir, memMeta.fileName))) {
        const resultUri = await formatCachedPicResult(cacheDir, memMeta);
        return {
          code: 200,
          result: resultUri,
          width: memMeta.width,
          height: memMeta.height,
          finalUrl: targetUrl,
        };
      }

      const metaPath = path.join(cacheDir, `${cacheKey}.json`);
      if (fs.existsSync(metaPath)) {
        try {
          const parsedMeta = JSON.parse(
            await fsPromises.readFile(metaPath, 'utf8'),
          ) as CachedImageMeta;
          if (
            parsedMeta?.fileName &&
            fs.existsSync(path.join(cacheDir, parsedMeta.fileName))
          ) {
            rememberImageMeta(cacheKey, parsedMeta);
            const resultUri = await formatCachedPicResult(cacheDir, parsedMeta);
            return {
              code: 200,
              result: resultUri,
              width: parsedMeta.width,
              height: parsedMeta.height,
              finalUrl: targetUrl,
            };
          }
        } catch {
          // Ignore corrupt cache metadata
        }
      }

      const timeoutMs = normalizeTimeoutMs(req.timeout);
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);

      try {
        const response = await yamiboSession.fetch(targetUrl, {
          method: 'GET',
          headers: {
            Referer: `${YAMIBO_BASE_URL}/`,
            'User-Agent': DESKTOP_USER_AGENT,
          },
          signal: controller.signal,
        });
        if (!response.ok) {
          return {
            code: response.status,
            result: `HTTP ${response.status}`,
            finalUrl: response.url || targetUrl,
          };
        }
        const arrayBuf = await response.arrayBuffer();
        const buf = Buffer.from(arrayBuf);
        if (buf.length === 0) {
          return {
            code: 601,
            result: 'Empty image response',
            finalUrl: response.url || targetUrl,
          };
        }

        const rawContentType =
          response.headers.get('content-type')?.split(';')[0].trim().toLowerCase() || '';

        let img = nativeImage.createEmpty();
        let width = 0;
        let height = 0;
        try {
          img = nativeImage.createFromBuffer(buf);
          const size = img.getSize();
          width = size.width;
          height = size.height;
        } catch {
          // Ignore image dimension decode failures
        }

        const isExplicitNonImage =
          Boolean(rawContentType) &&
          !rawContentType.startsWith('image/') &&
          rawContentType !== 'application/octet-stream';
        const isUnverifiedBinary = !rawContentType.startsWith('image/') && img.isEmpty();

        if (isExplicitNonImage || isUnverifiedBinary) {
          return {
            code: 415,
            result: `Unsupported non-image content-type: ${rawContentType || 'unknown'}`,
            finalUrl: response.url || targetUrl,
          };
        }

        const contentType = rawContentType || 'image/jpeg';
        const ext = getExtFromMime(contentType, targetUrl);
        const fileName = `${cacheKey}${ext}`;
        const mimeType = getMimeFromExt(fileName);

        await fsPromises.mkdir(cacheDir, { recursive: true });
        await fsPromises.writeFile(path.join(cacheDir, fileName), buf);
        const meta: CachedImageMeta = { fileName, mimeType, width, height };
        await fsPromises.writeFile(metaPath, JSON.stringify(meta), 'utf8');
        rememberImageMeta(cacheKey, meta);

        const resultUri = await formatCachedPicResult(cacheDir, meta);
        return {
          code: 200,
          result: resultUri,
          width,
          height,
          finalUrl: response.url || targetUrl,
        };
      } catch (err: any) {
        if (err?.name === 'AbortError') {
          return { code: 600, result: 'Image request timeout', finalUrl: targetUrl };
        }
        return {
          code: 601,
          result: err instanceof Error ? err.message : String(err || 'Image fetch failed'),
          finalUrl: targetUrl,
        };
      } finally {
        clearTimeout(timer);
      }
    },
  );

  ipcMain.handle('yamibo:clear-image-cache', async () => {
    imageMemoryCache.clear();
    const cacheDir = getImageCacheDir();
    await fsPromises.rm(cacheDir, { recursive: true, force: true });
  });

  ipcMain.handle('yamibo:clear-cookies', async () => {
    await yamiboSession.clearStorageData({ storages: ['cookies'] });
  });

  ipcMain.handle('yamibo:check-auth-cookies', async () => {
    return checkAuthCookiesInSession();
  });

  ipcMain.handle(
    'yamibo:open-login',
    async (_event, payload: unknown) => {
      const rawLoginUrl =
        isPlainObject(payload) && typeof payload.loginUrl === 'string' && payload.loginUrl.trim()
          ? payload.loginUrl
          : `${YAMIBO_BASE_URL}/member.php?mod=logging&action=login`;
      const loginUrl = normalizeTargetUrl(rawLoginUrl);
      return new Promise<{ loggedIn: boolean }>((resolve) => {
        let settled = false;
        const loginWin = new BrowserWindow({
          width: 980,
          height: 760,
          parent: mainWindow || undefined,
          title: '登录百合会账号 - 300轻小说',
          autoHideMenuBar: true,
          webPreferences: {
            partition: 'persist:yamibo',
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: true,
          },
        });

        const finish = async () => {
          if (settled) return;
          settled = true;
          clearInterval(pollTimer);
          const loggedIn = await checkAuthCookiesInSession().catch(() => false);
          if (!loginWin.isDestroyed()) {
            loginWin.close();
          }
          resolve({ loggedIn });
        };

        const checkLoginProgress = async () => {
          if (settled || loginWin.isDestroyed()) return;
          const ok = await checkAuthCookiesInSession().catch(() => false);
          if (ok) {
            await finish();
          }
        };

        const pollTimer = setInterval(() => {
          void checkLoginProgress();
        }, 1000);

        loginWin.webContents.on('did-finish-load', () => {
          void checkLoginProgress();
        });
        loginWin.webContents.on('did-navigate', () => {
          void checkLoginProgress();
        });
        loginWin.on('closed', () => {
          if (!settled) {
            settled = true;
            clearInterval(pollTimer);
            checkAuthCookiesInSession()
              .then((loggedIn) => resolve({ loggedIn }))
              .catch(() => resolve({ loggedIn: false }));
          }
        });

        void loginWin.loadURL(loginUrl);
      });
    },
  );

  ipcMain.handle(
    'yamibo:eval-sign',
    async (_event, payload: unknown) => {
      if (!isPlainObject(payload) || typeof payload.scriptHtml !== 'string') {
        throw new Error('Invalid evalSignScript request');
      }
      const rawBaseUrl =
        typeof payload.baseUrl === 'string' && payload.baseUrl.trim()
          ? payload.baseUrl
          : YAMIBO_BASE_URL;
      const baseUrl = normalizeTargetUrl(rawBaseUrl);
      const scriptHtml = payload.scriptHtml;
      return new Promise<string>((resolve, reject) => {
        let settled = false;
        const win = new BrowserWindow({
          show: false,
          width: 400,
          height: 300,
          webPreferences: {
            partition: 'persist:yamibo',
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: true,
          },
        });

        const cleanup = () => {
          clearTimeout(timer);
          if (!win.isDestroyed()) {
            win.destroy();
          }
        };

        const timer = setTimeout(() => {
          if (!settled) {
            settled = true;
            cleanup();
            reject(new Error('evalSignScript timed out'));
          }
        }, 8000);

        const handleTargetUrl = (url: string) => {
          if (settled || !url || url === 'about:blank' || url.startsWith('data:')) return;
          settled = true;
          cleanup();
          resolve(url);
        };

        win.webContents.on('will-navigate', (event, url) => {
          event.preventDefault();
          handleTargetUrl(url);
        });
        win.webContents.on('will-redirect', (event, url) => {
          event.preventDefault();
          handleTargetUrl(url);
        });

        const html = `<!doctype html><html><head><base href="${baseUrl.replace(/"/g, '&quot;')}"></head><body>${scriptHtml}</body></html>`;
        void win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
      });
    },
  );

  ipcMain.handle('yamibo:window-toggle-fullscreen', () => {
    if (!mainWindow) return false;
    const next = !mainWindow.isFullScreen();
    mainWindow.setFullScreen(next);
    return next;
  });

  ipcMain.handle('yamibo:window-is-fullscreen', () => {
    return mainWindow ? mainWindow.isFullScreen() : false;
  });

  ipcMain.on('yamibo:window-set-title', (_event, title: unknown) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      const nextTitle = typeof title === 'string' && title.trim() ? title : '300轻小说';
      mainWindow.setTitle(nextTitle);
    }
  });
}

function createMainWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 900,
    minHeight: 620,
    title: '300轻小说',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  const startUrl = process.env.YAMIBO_START_URL || 'app://yamibo.local/index.html';
  void mainWindow.loadURL(startUrl);

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

app.whenReady().then(() => {
  ensureStorageLoaded();
  registerAppProtocol();
  registerIpcHandlers();
  createMainWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createMainWindow();
    }
  });
});

app.on('before-quit', () => {
  if (storageFlushTimer) {
    clearTimeout(storageFlushTimer);
    storageFlushTimer = null;
  }
  flushStorageToDiskSync();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

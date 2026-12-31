import type { ParsedNovelThreadPage } from '../constants/types';
import { buildNovelThreadUrl } from '../constants/urls';
import { parseNovelThreadPage } from './novelParser';
import type { ImagePriority } from './imagePipeline';

export const MAX_DOC_CACHE_SIZE = 60;

export const inFlightDocRequests = new Map<string, Promise<string>>();

const cacheLruOrders = new WeakMap<Record<string, string>, string[]>();

function getOrderList(cache: Record<string, string>): string[] {
  let order = cacheLruOrders.get(cache);
  if (!order) {
    order = Object.keys(cache);
    cacheLruOrders.set(cache, order);
  }
  return order;
}

export function getBoundedDocCache(
  cache: Record<string, string>,
  key: string,
): string | undefined {
  if (!Object.prototype.hasOwnProperty.call(cache, key)) {
    return undefined;
  }
  const order = getOrderList(cache);
  const idx = order.indexOf(key);
  if (idx !== -1) {
    order.splice(idx, 1);
  }
  order.push(key);
  return cache[key];
}

export function setBoundedDocCache(
  cache: Record<string, string>,
  key: string,
  html: string,
  maxSize: number = MAX_DOC_CACHE_SIZE,
): void {
  const safeMax = Number.isFinite(maxSize) && maxSize >= 1 ? Math.floor(maxSize) : MAX_DOC_CACHE_SIZE;
  const order = getOrderList(cache);
  const existingIdx = order.indexOf(key);
  if (existingIdx !== -1) {
    order.splice(existingIdx, 1);
  }
  cache[key] = html;
  order.push(key);

  while (order.length > safeMax) {
    const oldestKey = order.shift();
    if (oldestKey !== undefined && oldestKey !== key) {
      delete cache[oldestKey];
    }
  }
}

export function clearBoundedDocCache(cache: Record<string, string>): void {
  for (const key of Object.keys(cache)) {
    delete cache[key];
  }
  cacheLruOrders.set(cache, []);
}

export function dedupeDocRequest(
  key: string,
  useCache: boolean,
  fetcher: () => Promise<string>,
  inFlightMap: Map<string, Promise<string>> = inFlightDocRequests,
): Promise<string> {
  if (!useCache) {
    return fetcher();
  }
  const existing = inFlightMap.get(key);
  if (existing) {
    return existing;
  }
  const promise = Promise.resolve()
    .then(() => fetcher())
    .finally(() => {
      if (inFlightMap.get(key) === promise) {
        inFlightMap.delete(key);
      }
    });
  inFlightMap.set(key, promise);
  return promise;
}

export type DocFetcher = (url: string) => Promise<string>;

let defaultDocFetcher: DocFetcher | null = null;

export function setDefaultDocFetcher(fetcher: DocFetcher | null): void {
  defaultDocFetcher = fetcher;
}

export async function prefetchNovelThreadPage(
  tid: string,
  page: number,
  authorOnly: boolean = true,
  authorId?: string,
  fetcher?: DocFetcher,
): Promise<ParsedNovelThreadPage | null> {
  const activeFetcher = fetcher ?? defaultDocFetcher;
  if (!activeFetcher) {
    return null;
  }
  const safePage = Number.isFinite(page) && page >= 1 ? Math.floor(page) : 1;
  try {
    let resolvedAuthorId = authorId;
    if (authorOnly && !resolvedAuthorId && safePage > 1) {
      const p1Url = buildNovelThreadUrl(tid, 1, false);
      const p1Html = await activeFetcher(p1Url);
      const p1Parsed = parseNovelThreadPage(p1Html, tid, {
        currentPage: 1,
        authorOnly: false,
      });
      if (p1Parsed.accessDeniedReason) {
        return p1Parsed;
      }
      resolvedAuthorId = p1Parsed.authorId;
    }

    const url = buildNovelThreadUrl(tid, safePage, authorOnly, resolvedAuthorId);
    const html = await activeFetcher(url);
    return parseNovelThreadPage(html, tid, {
      currentPage: safePage,
      authorOnly,
      expectedAuthorId: resolvedAuthorId,
    });
  } catch {
    return null;
  }
}

export interface BoundedPicListPrefetchOptions {
  concurrency?: number;
  lookahead?: number;
  maxErrors?: number;
  onError?: (index: number, url: string, err: unknown) => void;
}

export async function runBoundedPicListPrefetch<T = any>(
  imageList: string[],
  getCurrentPage: () => number,
  isActive: () => boolean,
  fetchPic: (url: string, priority: ImagePriority) => Promise<T>,
  onImageReady: (index: number, picData: T) => void,
  options?: BoundedPicListPrefetchOptions,
): Promise<{ completed: number; errors: number }> {
  const total = Array.isArray(imageList) ? imageList.length : 0;
  if (total === 0) {
    return { completed: 0, errors: 0 };
  }

  const concurrency = Math.max(1, Math.floor(options?.concurrency ?? 3));
  const lookahead = Math.max(1, Math.floor(options?.lookahead ?? 4));
  const maxErrors = Math.max(1, Math.floor(options?.maxErrors ?? 5));

  const completed = new Set<number>();
  const failed = new Set<number>();
  const inProgress = new Set<number>();
  let errorCount = 0;

  function pickNextTask(): { index: number; priority: ImagePriority } | null {
    const rawPage = Number(getCurrentPage());
    const curIdx = Math.max(
      0,
      Math.min(total - 1, (Number.isFinite(rawPage) ? Math.floor(rawPage) : 1) - 1),
    );

    const isAvailable = (idx: number) =>
      !completed.has(idx) && !failed.has(idx) && !inProgress.has(idx);

    if (isAvailable(curIdx)) {
      return { index: curIdx, priority: 'high' };
    }

    const windowEnd = Math.min(total - 1, curIdx + lookahead);
    for (let i = curIdx + 1; i <= windowEnd; i++) {
      if (isAvailable(i)) {
        return { index: i, priority: i === curIdx + 1 ? 'high' : 'normal' };
      }
    }

    for (let i = windowEnd + 1; i < total; i++) {
      if (isAvailable(i)) {
        return { index: i, priority: 'prefetch' };
      }
    }

    for (let i = curIdx - 1; i >= 0; i--) {
      if (isAvailable(i)) {
        return { index: i, priority: i === curIdx - 1 ? 'normal' : 'prefetch' };
      }
    }

    return null;
  }

  async function worker() {
    while (isActive() && errorCount < maxErrors) {
      const next = pickNextTask();
      if (!next) break;
      const { index, priority } = next;
      inProgress.add(index);
      try {
        const picData = await fetchPic(imageList[index], priority);
        if (!isActive()) {
          inProgress.delete(index);
          break;
        }
        completed.add(index);
        onImageReady(index, picData);
      } catch (err) {
        failed.add(index);
        errorCount += 1;
        options?.onError?.(index, imageList[index], err);
      } finally {
        inProgress.delete(index);
      }
    }
  }

  const workerCount = Math.min(concurrency, total);
  await Promise.all(Array.from({ length: workerCount }, () => worker()));

  return {
    completed: completed.size,
    errors: errorCount,
  };
}

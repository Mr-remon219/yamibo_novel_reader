export type ImagePriority = 'high' | 'normal' | 'prefetch';

export interface PicData {
  hash?: string;
  url: string;
  timeout?: number;
  code: number;
  result: string;
  width: number;
  height: number;
}

export interface ImageFetchHandle {
  promise: Promise<PicData>;
  boostPriority: (priority?: ImagePriority) => void;
  cancel: () => void;
}

export interface ImagePipelineOptions {
  maxConcurrent?: number;
  maxCacheSize?: number;
  yieldMacrotask?: boolean;
}

export const MAX_CONCURRENT_IMAGE_FETCHES = 3;
export const MAX_MEMORY_PIC_CACHE = 120;

const PRIORITY_RANK: Record<ImagePriority, number> = {
  high: 0,
  normal: 1,
  prefetch: 2,
};

function yieldToMacrotask(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

export function normalizePicCacheKey(url: string): string {
  return String(url || '').trim();
}

export function blobToDataUrlWithNewReader(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    if (typeof FileReader === 'undefined') {
      reject(new Error('FileReader is not available in this environment'));
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Unexpected FileReader result type'));
      }
    };
    reader.onerror = () => {
      reject(reader.error || new Error('FileReader failed to read image blob'));
    };
    reader.onabort = () => {
      reject(new Error('FileReader aborted'));
    };
    reader.readAsDataURL(blob);
  });
}

interface QueuedTask {
  key: string;
  priority: ImagePriority;
  seq: number;
  started: boolean;
  fetcher: () => Promise<PicData>;
  waiterCount: number;
  waiters: Set<{
    cancelled: boolean;
    resolve: (data: PicData) => void;
    reject: (err: unknown) => void;
  }>;
}

export function createImagePipeline(options?: ImagePipelineOptions) {
  const maxConcurrent =
    options?.maxConcurrent && options.maxConcurrent > 0
      ? Math.floor(options.maxConcurrent)
      : MAX_CONCURRENT_IMAGE_FETCHES;
  const maxCacheSize =
    options?.maxCacheSize && options.maxCacheSize > 0
      ? Math.floor(options.maxCacheSize)
      : MAX_MEMORY_PIC_CACHE;
  const yieldMacrotask = options?.yieldMacrotask !== false;

  const memoryPicCache = new Map<string, PicData>();
  const inFlightRequests = new Map<string, Promise<PicData>>();
  const tasksByKey = new Map<string, QueuedTask>();
  const queue: QueuedTask[] = [];

  let activeCount = 0;
  let seqCounter = 0;

  function getCached(rawKey: string): PicData | undefined {
    const key = normalizePicCacheKey(rawKey);
    if (!key) return undefined;
    const hit = memoryPicCache.get(key);
    if (!hit) return undefined;
    // Refresh LRU order
    memoryPicCache.delete(key);
    memoryPicCache.set(key, hit);
    return hit;
  }

  function setCached(rawKey: string, data: PicData): void {
    const key = normalizePicCacheKey(rawKey);
    if (!key || !data) return;
    if (memoryPicCache.has(key)) {
      memoryPicCache.delete(key);
    }
    memoryPicCache.set(key, data);
    while (memoryPicCache.size > maxCacheSize) {
      const oldest = memoryPicCache.keys().next().value;
      if (oldest === undefined) break;
      memoryPicCache.delete(oldest);
    }
  }

  function clearCache(): void {
    memoryPicCache.clear();
  }

  function sortQueue(): void {
    queue.sort((a, b) => {
      const rankDiff = PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority];
      if (rankDiff !== 0) return rankDiff;
      return a.seq - b.seq;
    });
  }

  function pumpQueue(): void {
    while (activeCount < maxConcurrent && queue.length > 0) {
      const nextTask = queue.shift();
      if (!nextTask) break;
      if (nextTask.waiterCount <= 0) {
        tasksByKey.delete(nextTask.key);
        inFlightRequests.delete(nextTask.key);
        continue;
      }

      nextTask.started = true;
      activeCount += 1;

      Promise.resolve()
        .then(() => nextTask.fetcher())
        .then(
          async (data) => {
            if (data && data.code === 200) {
              setCached(nextTask.key, data);
            }
            tasksByKey.delete(nextTask.key);
            inFlightRequests.delete(nextTask.key);
            activeCount = Math.max(0, activeCount - 1);
            if (yieldMacrotask) {
              await yieldToMacrotask();
            }
            for (const waiter of nextTask.waiters) {
              if (!waiter.cancelled) {
                waiter.resolve(data);
              }
            }
            pumpQueue();
          },
          async (err) => {
            tasksByKey.delete(nextTask.key);
            inFlightRequests.delete(nextTask.key);
            activeCount = Math.max(0, activeCount - 1);
            if (yieldMacrotask) {
              await yieldToMacrotask();
            }
            for (const waiter of nextTask.waiters) {
              if (!waiter.cancelled) {
                waiter.reject(err);
              }
            }
            pumpQueue();
          },
        );
    }
  }

  function enqueue(
    rawKey: string,
    fetcher: () => Promise<PicData>,
    priority: ImagePriority = 'normal',
  ): ImageFetchHandle {
    const key = normalizePicCacheKey(rawKey);
    const cached = getCached(key);
    if (cached) {
      return {
        promise: Promise.resolve(cached),
        boostPriority: () => {},
        cancel: () => {},
      };
    }

    let task = tasksByKey.get(key);
    if (!task) {
      task = {
        key,
        priority,
        seq: ++seqCounter,
        started: false,
        fetcher,
        waiterCount: 0,
        waiters: new Set(),
      };
      tasksByKey.set(key, task);
      queue.push(task);
      sortQueue();

      const sharedPromise = new Promise<PicData>((resolve, reject) => {
        const waiter = {
          cancelled: false,
          resolve,
          reject,
        };
        task!.waiterCount += 1;
        task!.waiters.add(waiter);
      });
      inFlightRequests.set(key, sharedPromise);
      pumpQueue();

      const onlyWaiter = Array.from(task.waiters)[0];
      return {
        promise: sharedPromise,
        boostPriority: (nextPriority: ImagePriority = 'high') => {
          if (!task || task.started) return;
          if (PRIORITY_RANK[nextPriority] < PRIORITY_RANK[task.priority]) {
            task.priority = nextPriority;
            sortQueue();
          }
        },
        cancel: () => {
          if (!task || onlyWaiter.cancelled) return;
          onlyWaiter.cancelled = true;
          task.waiterCount = Math.max(0, task.waiterCount - 1);
          if (task.waiterCount === 0 && !task.started) {
            const idx = queue.indexOf(task);
            if (idx !== -1) {
              queue.splice(idx, 1);
            }
            tasksByKey.delete(task.key);
            inFlightRequests.delete(task.key);
          }
          onlyWaiter.reject(new Error('Image fetch cancelled'));
        },
      };
    }

    // Coalesce onto existing in-flight or queued task
    if (!task.started && PRIORITY_RANK[priority] < PRIORITY_RANK[task.priority]) {
      task.priority = priority;
      sortQueue();
    }

    let waiterRef!: {
      cancelled: boolean;
      resolve: (data: PicData) => void;
      reject: (err: unknown) => void;
    };

    const promise = new Promise<PicData>((resolve, reject) => {
      waiterRef = {
        cancelled: false,
        resolve,
        reject,
      };
      task!.waiterCount += 1;
      task!.waiters.add(waiterRef);
    });

    return {
      promise,
      boostPriority: (nextPriority: ImagePriority = 'high') => {
        if (!task || task.started) return;
        if (PRIORITY_RANK[nextPriority] < PRIORITY_RANK[task.priority]) {
          task.priority = nextPriority;
          sortQueue();
        }
      },
      cancel: () => {
        if (!task || waiterRef.cancelled) return;
        waiterRef.cancelled = true;
        task.waiterCount = Math.max(0, task.waiterCount - 1);
        if (task.waiterCount === 0 && !task.started) {
          const idx = queue.indexOf(task);
          if (idx !== -1) {
            queue.splice(idx, 1);
          }
          tasksByKey.delete(task.key);
          inFlightRequests.delete(task.key);
        }
        waiterRef.reject(new Error('Image fetch cancelled'));
      },
    };
  }

  function getStats() {
    return {
      inFlightCount: inFlightRequests.size,
      activeCount,
      queuedCount: queue.length,
      cacheSize: memoryPicCache.size,
      maxConcurrent,
      maxCacheSize,
    };
  }

  return {
    enqueue,
    getCached,
    setCached,
    clearCache,
    getStats,
    inFlightRequests,
    memoryPicCache,
  };
}

export const defaultImagePipeline = createImagePipeline();
export const inFlightRequests = defaultImagePipeline.inFlightRequests;
export const memoryPicCache = defaultImagePipeline.memoryPicCache;

export function enqueueImageFetch(
  url: string,
  fetcher: () => Promise<PicData>,
  priority: ImagePriority = 'normal',
): ImageFetchHandle {
  return defaultImagePipeline.enqueue(url, fetcher, priority);
}

export function getCachedPic(url: string): PicData | undefined {
  return defaultImagePipeline.getCached(url);
}

export function setCachedPic(url: string, data: PicData): void {
  defaultImagePipeline.setCached(url, data);
}

export function clearMemoryPicCache(): void {
  defaultImagePipeline.clearCache();
}

export function getImagePipelineStats() {
  return defaultImagePipeline.getStats();
}

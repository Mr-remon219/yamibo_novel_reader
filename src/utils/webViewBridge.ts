export interface WebViewBridgeResponse<T = any> {
  hash: string;
  code: number;
  result: T;
  width?: number;
  height?: number;
  url?: string;
  timeout?: number;
}

interface PendingEntry<T = any> {
  resolve: (value: T) => void;
  reject: (reason?: any) => void;
  timer: ReturnType<typeof setTimeout>;
}

const pendingRequests = new Map<string, PendingEntry>();

export function registerWebViewRequest<T = WebViewBridgeResponse>(
  hash: string,
  resolve: (value: T) => void,
  reject: (reason?: any) => void,
  timeoutMs: number = 33000,
): () => void {
  const existing = pendingRequests.get(hash);
  if (existing) {
    clearTimeout(existing.timer);
    pendingRequests.delete(hash);
  }

  const safeTimeout = Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : 33000;
  const timer = setTimeout(() => {
    const entry = pendingRequests.get(hash);
    if (entry) {
      pendingRequests.delete(hash);
      entry.reject('timer timeout');
    }
  }, safeTimeout);

  pendingRequests.set(hash, {
    resolve: resolve as (value: any) => void,
    reject,
    timer,
  });

  return () => {
    const entry = pendingRequests.get(hash);
    if (entry && entry.timer === timer) {
      clearTimeout(entry.timer);
      pendingRequests.delete(hash);
    }
  };
}

export function resolveWebViewResponse(msg: WebViewBridgeResponse): boolean {
  if (!msg || typeof msg.hash !== 'string') {
    return false;
  }
  const entry = pendingRequests.get(msg.hash);
  if (!entry) {
    return false;
  }
  clearTimeout(entry.timer);
  pendingRequests.delete(msg.hash);

  if (msg.code === 200) {
    entry.resolve(msg);
  } else {
    entry.reject(msg);
  }
  return true;
}

export function rejectWebViewRequest(hash: string, err: unknown): boolean {
  const entry = pendingRequests.get(hash);
  if (!entry) {
    return false;
  }
  clearTimeout(entry.timer);
  pendingRequests.delete(hash);
  entry.reject(err);
  return true;
}

export function getPendingWebViewCount(): number {
  return pendingRequests.size;
}

export function clearPendingWebViewRequests(): void {
  for (const [, entry] of pendingRequests) {
    clearTimeout(entry.timer);
  }
  pendingRequests.clear();
}

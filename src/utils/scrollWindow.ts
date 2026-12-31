import type { ParsedNovelThreadPage } from '../constants/types';

export interface ScrollPageSegment {
  page: number;
  parsed: ParsedNovelThreadPage;
}

export function mergeAppendedNovelPage(
  window: ScrollPageSegment[],
  next: ParsedNovelThreadPage,
  maxWindowPages: number = 8,
): { segments: ScrollPageSegment[]; trimmedTopCount: number } {
  const safeMax = Number.isFinite(maxWindowPages) && maxWindowPages >= 1
    ? Math.floor(maxWindowPages)
    : 8;
  const nextPage = next.currentPage;
  const filtered = window.filter((seg) => seg.page !== nextPage);
  const combined = [...filtered, { page: nextPage, parsed: next }].sort(
    (a, b) => a.page - b.page,
  );
  if (combined.length > safeMax) {
    const trimmedTopCount = combined.length - safeMax;
    return {
      segments: combined.slice(trimmedTopCount),
      trimmedTopCount,
    };
  }
  return {
    segments: combined,
    trimmedTopCount: 0,
  };
}

export function mergePrependedNovelPage(
  window: ScrollPageSegment[],
  prev: ParsedNovelThreadPage,
  maxWindowPages: number = 8,
): { segments: ScrollPageSegment[]; trimmedBottomCount: number } {
  const safeMax = Number.isFinite(maxWindowPages) && maxWindowPages >= 1
    ? Math.floor(maxWindowPages)
    : 8;
  const prevPage = prev.currentPage;
  const filtered = window.filter((seg) => seg.page !== prevPage);
  const combined = [{ page: prevPage, parsed: prev }, ...filtered].sort(
    (a, b) => a.page - b.page,
  );
  if (combined.length > safeMax) {
    const trimmedBottomCount = combined.length - safeMax;
    return {
      segments: combined.slice(0, safeMax),
      trimmedBottomCount,
    };
  }
  return {
    segments: combined,
    trimmedBottomCount: 0,
  };
}

export function shouldTriggerScrollPrefetch(
  metrics: { offsetY: number; contentHeight: number; layoutHeight: number },
  thresholdPx: number = 1200,
): boolean {
  const { offsetY, contentHeight, layoutHeight } = metrics;
  if (
    !Number.isFinite(contentHeight) ||
    !Number.isFinite(layoutHeight) ||
    !Number.isFinite(offsetY) ||
    contentHeight <= 0 ||
    layoutHeight <= 0
  ) {
    return false;
  }
  const viewportBottom = Math.max(0, offsetY) + layoutHeight;
  const remaining = contentHeight - viewportBottom;
  const ratio = viewportBottom / contentHeight;
  return remaining <= thresholdPx || ratio >= 0.6;
}

export function shouldTriggerScrollAppend(
  metrics: { offsetY: number; contentHeight: number; layoutHeight: number },
  thresholdPx: number = 450,
): boolean {
  const { offsetY, contentHeight, layoutHeight } = metrics;
  if (
    !Number.isFinite(contentHeight) ||
    !Number.isFinite(layoutHeight) ||
    !Number.isFinite(offsetY) ||
    contentHeight <= 0 ||
    layoutHeight <= 0
  ) {
    return false;
  }
  const viewportBottom = Math.max(0, offsetY) + layoutHeight;
  const remaining = contentHeight - viewportBottom;
  return remaining <= thresholdPx;
}

export function resolveActiveScrollPage(
  pageOffsets: Array<{ page: number; y: number }>,
  offsetY: number,
  viewportLeadPx: number = 120,
): number {
  if (!Array.isArray(pageOffsets) || pageOffsets.length === 0) {
    return 1;
  }
  const valid = pageOffsets.filter((p) => p && Number.isFinite(p.y));
  if (valid.length === 0) {
    return 1;
  }
  const sorted = [...valid].sort((a, b) => a.y - b.y);
  const probeY = (Number.isFinite(offsetY) ? offsetY : 0) + viewportLeadPx;
  let activePage = sorted[0].page;
  for (let i = 0; i < sorted.length; i++) {
    if (sorted[i].y <= probeY) {
      activePage = sorted[i].page;
    } else {
      break;
    }
  }
  return activePage;
}

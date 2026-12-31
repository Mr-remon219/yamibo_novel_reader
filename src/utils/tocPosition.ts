import type { NovelTocEntry } from '../constants/types';

export interface TocPositionContext {
  activePid?: string | null;
  currentPage: number;
  activeFloorLabel?: string | null;
}

export function resolveActiveTocIndex(
  items: Array<{ entry: NovelTocEntry }>,
  ctx: TocPositionContext,
): number {
  if (!Array.isArray(items) || items.length === 0) {
    return -1;
  }

  const activePid = ctx.activePid ? String(ctx.activePid).trim() : '';
  if (activePid) {
    for (let i = 0; i < items.length; i++) {
      const pid = items[i]?.entry?.pid ? String(items[i].entry.pid).trim() : '';
      if (pid && pid === activePid) {
        return i;
      }
    }
  }

  const safeCurrentPage =
    Number.isFinite(ctx.currentPage) && ctx.currentPage >= 1
      ? Math.floor(ctx.currentPage)
      : 1;

  const activeFloorLabel = ctx.activeFloorLabel
    ? String(ctx.activeFloorLabel).trim()
    : '';
  if (activeFloorLabel) {
    let undefinedPageMatchIdx = -1;
    for (let i = 0; i < items.length; i++) {
      const entry = items[i]?.entry;
      if (!entry) continue;
      const floorLabel = entry.floorLabel ? String(entry.floorLabel).trim() : '';
      if (floorLabel && floorLabel === activeFloorLabel) {
        if (entry.page === safeCurrentPage) {
          return i;
        }
        if (entry.page === undefined && undefinedPageMatchIdx === -1) {
          undefinedPageMatchIdx = i;
        }
      }
    }
    if (undefinedPageMatchIdx !== -1) {
      return undefinedPageMatchIdx;
    }
  }

  let bestIdx = -1;
  let bestPage = -Infinity;
  for (let i = 0; i < items.length; i++) {
    const page = items[i]?.entry?.page;
    if (
      typeof page === 'number' &&
      Number.isFinite(page) &&
      page <= safeCurrentPage &&
      page > bestPage
    ) {
      bestPage = page;
      bestIdx = i;
    }
  }

  return bestIdx !== -1 ? bestIdx : 0;
}

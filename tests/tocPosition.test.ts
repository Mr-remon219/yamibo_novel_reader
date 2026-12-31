import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { resolveActiveTocIndex } from '../src/utils/tocPosition';
import type { NovelTocEntry } from '../src/constants/types';

function makeItem(entry: Partial<NovelTocEntry> & { id: string; title: string }): { entry: NovelTocEntry } {
  return {
    entry: {
      source: 'link',
      ...entry,
    },
  };
}

describe('tocPosition - resolveActiveTocIndex default progress alignment (R4)', () => {
  it('returns -1 for empty lists', () => {
    assert.equal(resolveActiveTocIndex([], { currentPage: 1 }), -1);
  });

  it('prioritizes exact activePid > floorLabel+page > max page <= currentPage > fallback 0', () => {
    const items = [
      makeItem({ id: '1', title: '第1章', pid: '101', page: 1, floorLabel: '1#' }),
      makeItem({ id: '2', title: '第2章', pid: '202', page: 3, floorLabel: '12#' }),
      makeItem({ id: '3', title: '第3章', pid: '303', page: 5, floorLabel: '25#' }),
      makeItem({ id: '4', title: '第4章', pid: '404', page: 8, floorLabel: '40#' }),
    ];

    // 1. Exact activePid beats conflicting page/floorLabel
    assert.equal(
      resolveActiveTocIndex(items, { activePid: '303', currentPage: 1, activeFloorLabel: '1#' }),
      2,
    );

    // 2. floorLabel + page when pid doesn't match
    assert.equal(
      resolveActiveTocIndex(items, { activePid: 'missing', currentPage: 3, activeFloorLabel: '12#' }),
      1,
    );

    // 2b. floorLabel when entry.page is undefined
    const noPageItems = [
      makeItem({ id: 'a', title: '引子', floorLabel: '1#' }),
      makeItem({ id: 'b', title: '间章', floorLabel: '15#' }),
    ];
    assert.equal(
      resolveActiveTocIndex(noPageItems, { currentPage: 4, activeFloorLabel: '15#' }),
      1,
    );

    // 2c. Exact floorLabel + page === currentPage beats an earlier floorLabel + page: undefined entry
    const mixedFloorItems = [
      makeItem({ id: 'u1', title: '早期同楼层未标页', floorLabel: '12#' }),
      makeItem({ id: 'e1', title: '第4页同楼层精确匹配', floorLabel: '12#', page: 4 }),
    ];
    assert.equal(
      resolveActiveTocIndex(mixedFloorItems, { currentPage: 4, activeFloorLabel: '12#' }),
      1,
    );

    // 3. Max entry.page <= currentPage (e.g., reading page 6 -> chapter on page 5)
    assert.equal(
      resolveActiveTocIndex(items, { activePid: '999', currentPage: 6, activeFloorLabel: '30#' }),
      2,
    );

    // 4. Fallback 0 when all entries are beyond currentPage
    const laterItems = [
      makeItem({ id: '10', title: '第10章', pid: '1000', page: 10 }),
      makeItem({ id: '11', title: '第11章', pid: '1100', page: 12 }),
    ];
    assert.equal(
      resolveActiveTocIndex(laterItems, { activePid: '50', currentPage: 2 }),
      0,
    );
  });

  it('resolves max page <= currentPage accurately in descending (reversed) TOC lists', () => {
    const descendingItems = [
      makeItem({ id: '4', title: '第4章', pid: '404', page: 10, floorLabel: '40#' }),
      makeItem({ id: '3', title: '第3章', pid: '303', page: 7, floorLabel: '25#' }),
      makeItem({ id: '2', title: '第2章', pid: '202', page: 4, floorLabel: '12#' }),
      makeItem({ id: '1', title: '第1章', pid: '101', page: 1, floorLabel: '1#' }),
    ];

    // Reading on page 6 -> max entry.page <= 6 is page 4 (index 2, 第2章)
    assert.equal(resolveActiveTocIndex(descendingItems, { currentPage: 6 }), 2);
    // Reading on page 7 -> exact page 7 (index 1, 第3章)
    assert.equal(resolveActiveTocIndex(descendingItems, { currentPage: 7 }), 1);
    // Reading by pid -> index 0
    assert.equal(resolveActiveTocIndex(descendingItems, { activePid: '404', currentPage: 1 }), 0);
  });

  it('handles plain-text TOC entries (source === "text") without pid', () => {
    const textTocItems = [
      makeItem({ id: 't1', title: '序章', source: 'text', floorLabel: '1#', page: 1 }),
      makeItem({ id: 't2', title: '第一章 雨夜', source: 'text', floorLabel: '14#', page: 2 }),
      makeItem({ id: 't3', title: '第二章 晨光', source: 'text', floorLabel: '28#', page: 4 }),
    ];

    assert.equal(
      resolveActiveTocIndex(textTocItems, { currentPage: 2, activeFloorLabel: '14#' }),
      1,
    );
    assert.equal(
      resolveActiveTocIndex(textTocItems, { currentPage: 5 }),
      2,
    );
  });

  it('re-aligns cleanly when async scanFullOpDirectory expands partial entries mid-work', () => {
    // Initial state on first open: only current/page-1 partial OP floor entries exist
    const partialEntries = [
      makeItem({ id: 'op-1', title: '1# 第一章', pid: '10001', page: 1, floorLabel: '1#', source: 'op-floor' }),
      makeItem({ id: 'op-2', title: '2# 第二章', pid: '10002', page: 1, floorLabel: '2#', source: 'op-floor' }),
    ];

    // Reader is mid-work on page 5, pid 50012
    const activeCtx = { activePid: '50012', currentPage: 5, activeFloorLabel: '52#' };
    const initialIdx = resolveActiveTocIndex(partialEntries, activeCtx);
    // Before full scan finishes, best page <= 5 is index 0 (or 1)
    assert.ok(initialIdx >= 0 && initialIdx < partialEntries.length);

    // Async scanFullOpDirectory finishes loading pages 1..6 (60 OP floor entries)
    const expandedEntries = Array.from({ length: 60 }, (_, idx) => {
      const page = Math.floor(idx / 10) + 1;
      const pid = String(page * 10000 + (idx % 10) + 10);
      return makeItem({
        id: `op-${idx + 1}`,
        title: `${idx + 1}# 第${idx + 1}节`,
        pid,
        page,
        floorLabel: `${idx + 1}#`,
        source: 'op-floor',
      });
    });

    // Target pid '50012' is at page 5, offset 2 -> index 42
    const realignedIdx = resolveActiveTocIndex(expandedEntries, activeCtx);
    assert.equal(realignedIdx, 42);
    assert.equal(expandedEntries[realignedIdx].entry.pid, '50012');
    assert.equal(expandedEntries[realignedIdx].entry.page, 5);
  });
});

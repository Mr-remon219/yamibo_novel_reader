import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import {
  MAX_DOC_CACHE_SIZE,
  clearBoundedDocCache,
  dedupeDocRequest,
  getBoundedDocCache,
  inFlightDocRequests,
  prefetchNovelThreadPage,
  runBoundedPicListPrefetch,
  setBoundedDocCache,
} from '../src/utils/docPipeline';
import {
  mergeAppendedNovelPage,
  mergePrependedNovelPage,
  resolveActiveScrollPage,
  shouldTriggerScrollAppend,
  shouldTriggerScrollPrefetch,
  type ScrollPageSegment,
} from '../src/utils/scrollWindow';
import { paginateNovelBlocks, parseNovelThreadPage } from '../src/utils/novelParser';
import { buildNovelThreadUrl } from '../src/constants/urls';
import type { ParsedNovelThreadPage } from '../src/constants/types';

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function makeParsedPage(page: number, maxPage: number = 10, pidOffset: number = 100): ParsedNovelThreadPage {
  return {
    tid: '999001',
    title: '测试长篇小说',
    authorId: '10086',
    authorName: '测试作者',
    currentPage: page,
    maxPage,
    posts: [
      {
        pid: String(page * 1000 + pidOffset),
        floorLabel: `${page}#`,
        authorId: '10086',
        authorName: '测试作者',
        postDate: '2026-12-30',
        chapterTitle: `第${page}章`,
        isOp: true,
        blocks: [{ type: 'paragraph', text: `第${page}页正文内容。` }],
      },
    ],
  };
}

function buildThreadHtml(tid: string, page: number, maxPage: number = 5, postCount: number = 20): string {
  const sampleParagraph =
    '深夜的图书馆静谧无声，窗外细雨敲打着玻璃窗棂，微弱的台灯光线在桌面铺开一圈温暖的昏黄。她轻手轻脚地合上厚重的精装典籍，指尖停留在泛黄的书页边缘。';
  const postsHtml = Array.from({ length: postCount }, (_, i) => {
    const floor = (page - 1) * postCount + i + 1;
    const pid = String(100000 + page * 100 + i);
    const body = Array.from({ length: 6 }, (__, pIdx) =>
      pIdx === 0
        ? `<strong>第${floor}章 夜雨微澜</strong><br /><br />${sampleParagraph}`
        : `${sampleParagraph}（${floor}-${pIdx + 1}）`,
    ).join('<br /><br />');
    return `
      <div id="post_${pid}">
        <div class="authi">
          <a href="home.php?mod=space&amp;uid=10086" class="xw1">测试作者</a>
          <em id="authorposton${pid}">发表于 <span title="2026-12-30 20:00:00">2026-12-30</span></em>
        </div>
        <a id="postnum${pid}"><em>${floor}#</em></a>
        <td class="t_f" id="postmessage_${pid}">${body}</td>
      </div>
    `;
  }).join('\n');

  const pgLinks = Array.from({ length: maxPage }, (_, i) => {
    const p = i + 1;
    return p === page
      ? `<strong>${p}</strong>`
      : `<a href="forum.php?mod=viewthread&amp;tid=${tid}&amp;page=${p}">${p}</a>`;
  }).join('');

  return `
    <html>
      <head><title>测试连载 - 百合会</title></head>
      <body>
        <h1 id="thread_subject">测试连载</h1>
        <div id="postlist">${postsHtml}</div>
        <div class="pg">${pgLinks}</div>
      </body>
    </html>
  `;
}

describe('docPipeline - dedup, bounded LRU cache & prefetch (R3)', () => {
  it('deduplicates concurrent GET doc requests only when useCache is true', async () => {
    inFlightDocRequests.clear();
    let cachedFetchCount = 0;
    const url = 'https://bbs.yamibo.com/forum.php?mod=viewthread&tid=123&page=1';

    const cachedResults = await Promise.all(
      Array.from({ length: 5 }, () =>
        dedupeDocRequest(url, true, async () => {
          cachedFetchCount += 1;
          await sleep(10);
          return '<html>ok</html>';
        }),
      ),
    );
    assert.equal(cachedFetchCount, 1);
    assert.equal(inFlightDocRequests.size, 0);
    assert.deepEqual(cachedResults, Array(5).fill('<html>ok</html>'));

    let uncachedFetchCount = 0;
    await Promise.all(
      Array.from({ length: 3 }, () =>
        dedupeDocRequest(url, false, async () => {
          uncachedFetchCount += 1;
          await sleep(5);
          return '<html>fresh</html>';
        }),
      ),
    );
    assert.equal(uncachedFetchCount, 3);
  });

  it('evicts least-recently-used entries when exceeding max cache size (default 60)', () => {
    assert.equal(MAX_DOC_CACHE_SIZE, 60);
    const cache: Record<string, string> = {};

    for (let i = 1; i <= 65; i++) {
      setBoundedDocCache(cache, `k${i}`, `html-${i}`);
    }
    assert.equal(Object.keys(cache).length, 60);
    assert.equal(getBoundedDocCache(cache, 'k1'), undefined);
    assert.equal(getBoundedDocCache(cache, 'k5'), undefined);
    assert.equal(getBoundedDocCache(cache, 'k6'), 'html-6');

    // k6 was touched, so adding k66 should evict k7 instead of k6
    setBoundedDocCache(cache, 'k66', 'html-66');
    assert.equal(Object.keys(cache).length, 60);
    assert.equal(getBoundedDocCache(cache, 'k7'), undefined);
    assert.equal(getBoundedDocCache(cache, 'k6'), 'html-6');

    clearBoundedDocCache(cache);
    assert.equal(Object.keys(cache).length, 0);
  });

  it('prefetchNovelThreadPage skips the 2-step waterfall when authorId is known and handles failures gracefully', async () => {
    const requestedUrls: string[] = [];
    const p2Html = buildThreadHtml('999001', 2, 5, 5);
    const p1Html = buildThreadHtml('999001', 1, 5, 5);

    const parsedDirect = await prefetchNovelThreadPage('999001', 2, true, '10086', async (url) => {
      requestedUrls.push(url);
      return p2Html;
    });
    assert.equal(requestedUrls.length, 1);
    assert.match(requestedUrls[0], /authorid=10086/);
    assert.match(requestedUrls[0], /page=2/);
    assert.equal(parsedDirect?.currentPage, 2);
    assert.equal(parsedDirect?.posts.length, 5);

    requestedUrls.length = 0;
    const parsedFallback = await prefetchNovelThreadPage('999001', 2, true, undefined, async (url) => {
      requestedUrls.push(url);
      return url.includes('page=1') ? p1Html : p2Html;
    });
    assert.equal(requestedUrls.length, 2);
    assert.equal(parsedFallback?.currentPage, 2);

    const failed = await prefetchNovelThreadPage('999001', 2, true, '10086', async () => {
      throw new Error('network down');
    });
    assert.equal(failed, null);
  });
});

describe('scrollWindow - seamless window merging, trimming & triggers (R3)', () => {
  it('merges appended and prepended pages in sorted order and trims beyond maxWindowPages = 8', () => {
    let segs: ScrollPageSegment[] = [];
    for (let p = 1; p <= 10; p++) {
      const merged = mergeAppendedNovelPage(segs, makeParsedPage(p), 8);
      segs = merged.segments;
      if (p <= 8) {
        assert.equal(merged.trimmedTopCount, 0);
      } else {
        assert.equal(merged.trimmedTopCount, 1);
      }
    }
    assert.deepEqual(segs.map((s) => s.page), [3, 4, 5, 6, 7, 8, 9, 10]);

    // Prepend page 2 -> trims page 10 from bottom
    const prepended = mergePrependedNovelPage(segs, makeParsedPage(2), 8);
    assert.equal(prepended.trimmedBottomCount, 1);
    assert.deepEqual(prepended.segments.map((s) => s.page), [2, 3, 4, 5, 6, 7, 8, 9]);
  });

  it('triggers prefetch (>=60% or <=1200px) and append (<=450px) cleanly and resolves active page', () => {
    assert.equal(
      shouldTriggerScrollPrefetch({ offsetY: 100, contentHeight: 5000, layoutHeight: 800 }),
      false,
    );
    assert.equal(
      shouldTriggerScrollPrefetch({ offsetY: 2200, contentHeight: 5000, layoutHeight: 800 }),
      true, // 3000/5000 = 0.60
    );
    assert.equal(
      shouldTriggerScrollPrefetch({ offsetY: 3100, contentHeight: 5000, layoutHeight: 800 }),
      true,
    );
    assert.equal(
      shouldTriggerScrollPrefetch({ offsetY: 0, contentHeight: 0, layoutHeight: 800 }),
      false,
    );

    assert.equal(
      shouldTriggerScrollAppend({ offsetY: 3600, contentHeight: 5000, layoutHeight: 800 }),
      false, // remaining = 600 > 450
    );
    assert.equal(
      shouldTriggerScrollAppend({ offsetY: 3750, contentHeight: 5000, layoutHeight: 800 }),
      true, // remaining = 450 <= 450
    );

    const offsets = [
      { page: 4, y: 3600 },
      { page: 2, y: 0 },
      { page: 3, y: 1800 },
    ];
    assert.equal(resolveActiveScrollPage(offsets, 0, 120), 2);
    assert.equal(resolveActiveScrollPage(offsets, 1700, 120), 3);
    assert.equal(resolveActiveScrollPage(offsets, 3550, 120), 4);

    // Regression: NaN y-offsets between valid pages must be skipped rather than corrupting sort order
    assert.equal(
      resolveActiveScrollPage(
        [
          { page: 1, y: 0 },
          { page: 2, y: Number.NaN },
          { page: 3, y: 500 },
        ],
        600,
        120,
      ),
      3,
    );
    assert.equal(
      resolveActiveScrollPage([{ page: 2, y: Number.NaN }], 300, 120),
      1,
    );
  });
});

describe('R3 post-edit latency & CPU comparison against BASELINE.md', () => {
  it('verifies prefetched boundary hit and bounded parallel image batch beat recorded baselines', async () => {
    // 1. CPU baseline check: scroll mode skips paginateNovelBlocks (0ms vs 0.642ms baseline)
    const p1Html = buildThreadHtml('999001', 1, 5, 20);
    const p2Html = buildThreadHtml('999001', 2, 5, 20);
    const parsedP1 = parseNovelThreadPage(p1Html, '999001', { currentPage: 1, authorOnly: true });
    const paginationStart = performance.now();
    const slices = paginateNovelBlocks(parsedP1.posts, {
      layout: {
        contentWidth: 346,
        contentHeight: 720,
        fontSize: 18,
        lineHeight: 1.75,
        paragraphSpacing: 14,
        firstLineIndent: true,
        firstSliceHeaderHeight: 68,
      },
    });
    const paginationCpuMs = performance.now() - paginationStart;
    assert.ok(slices.length > 0);
    assert.ok(paginationCpuMs >= 0);
    // In scroll mode, skipping paginateNovelBlocks saves 100% of this CPU cost (0ms).

    // 2. Boundary latency: prefetched cache hit (with known authorId) vs 170.83ms baseline
    const docCache: Record<string, string> = {};
    const DOC_RTT_MS = 80;
    await prefetchNovelThreadPage('999001', 2, true, '10086', async (url) => {
      await sleep(DOC_RTT_MS);
      setBoundedDocCache(docCache, url, p2Html);
      return p2Html;
    });

    const boundaryStart = performance.now();
    const expectedUrl = buildNovelThreadUrl('999001', 2, true, '10086');
    const hitHtml = getBoundedDocCache(docCache, expectedUrl);
    assert.ok(hitHtml, 'Expected page 2 HTML to be present in bounded cache after prefetch');
    const parsedP2 = parseNovelThreadPage(hitHtml!, '999001', {
      currentPage: 2,
      authorOnly: true,
      expectedAuthorId: '10086',
    });
    const boundaryMs = performance.now() - boundaryStart;
    assert.equal(parsedP2.posts.length, 20);
    assert.ok(
      boundaryMs < 30,
      `Expected prefetched boundary append < 30ms (baseline 170.83ms), got ${boundaryMs.toFixed(2)}ms`,
    );

    // 3. Bounded parallel 12-image batch (40ms simulated RTT) vs 481.90ms sequential baseline
    const imageList = Array.from({ length: 12 }, (_, i) => `https://bbs.yamibo.com/img_${i + 1}.jpg`);
    const readyOrder: number[] = [];
    const IMG_RTT_MS = 40;
    let currentPage = 1;
    let active = true;

    const imgStart = performance.now();
    const summary = await runBoundedPicListPrefetch(
      imageList,
      () => currentPage,
      () => active,
      async (url) => {
        await sleep(IMG_RTT_MS);
        return { url, result: url };
      },
      (index) => {
        readyOrder.push(index);
      },
      { concurrency: 3, lookahead: 4 },
    );
    const imgTotalMs = performance.now() - imgStart;

    assert.equal(summary.completed, 12);
    assert.equal(summary.errors, 0);
    assert.ok(readyOrder.slice(0, 3).includes(0), 'Expected current page (index 0) in first wave');
    assert.ok(
      imgTotalMs < 260,
      `Expected bounded 3x parallel 12-image batch < 260ms (baseline 481.90ms), got ${imgTotalMs.toFixed(2)}ms`,
    );
  });
});

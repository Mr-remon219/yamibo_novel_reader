import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_CONCURRENT_IMAGE_FETCHES,
  MAX_MEMORY_PIC_CACHE,
  blobToDataUrlWithNewReader,
  createImagePipeline,
  type PicData,
} from '../src/utils/imagePipeline';
import {
  clearPendingWebViewRequests,
  getPendingWebViewCount,
  registerWebViewRequest,
  rejectWebViewRequest,
  resolveWebViewResponse,
} from '../src/utils/webViewBridge';

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function makePic(url: string, idx: number = 1): PicData {
  return {
    url,
    code: 200,
    result: `file:///cache/pic_${idx}.jpg`,
    width: 800,
    height: 1200,
  };
}

describe('imagePipeline - concurrency, priority, dedup, cache & cancellation (R2)', () => {
  it('caps concurrent fetches at MAX_CONCURRENT_IMAGE_FETCHES = 3 across 24 simultaneous requests', async () => {
    assert.equal(MAX_CONCURRENT_IMAGE_FETCHES, 3);
    const pipeline = createImagePipeline({ maxConcurrent: MAX_CONCURRENT_IMAGE_FETCHES, yieldMacrotask: false });

    let active = 0;
    let peakActive = 0;

    const handles = Array.from({ length: 24 }, (_, i) => {
      const url = `https://img.example.com/page_${i}.jpg`;
      return pipeline.enqueue(url, async () => {
        active += 1;
        if (active > peakActive) peakActive = active;
        await sleep(6);
        active -= 1;
        return makePic(url, i);
      });
    });

    const results = await Promise.all(handles.map((h) => h.promise));
    await sleep(0);
    assert.equal(results.length, 24);
    assert.ok(peakActive > 1 && peakActive <= 3, `Expected peakActive in [2,3], got ${peakActive}`);
    assert.equal(pipeline.getStats().inFlightCount, 0);
    assert.equal(pipeline.getStats().activeCount, 0);
  });

  it('orders queued tasks by priority (high > normal > prefetch) and supports boostPriority', async () => {
    const pipeline = createImagePipeline({ maxConcurrent: 1, yieldMacrotask: false });
    const startedOrder: string[] = [];

    let releaseBlocker!: () => void;
    const blockerGate = new Promise<void>((resolve) => {
      releaseBlocker = resolve;
    });

    const blocker = pipeline.enqueue('https://img.example.com/blocker.jpg', async () => {
      startedOrder.push('blocker');
      await blockerGate;
      return makePic('https://img.example.com/blocker.jpg', 0);
    });

    const p1 = pipeline.enqueue(
      'https://img.example.com/prefetch-1.jpg',
      async () => {
        startedOrder.push('prefetch-1');
        return makePic('https://img.example.com/prefetch-1.jpg', 1);
      },
      'prefetch',
    );
    const p2 = pipeline.enqueue(
      'https://img.example.com/prefetch-boosted.jpg',
      async () => {
        startedOrder.push('prefetch-boosted');
        return makePic('https://img.example.com/prefetch-boosted.jpg', 2);
      },
      'prefetch',
    );
    const n1 = pipeline.enqueue(
      'https://img.example.com/normal-1.jpg',
      async () => {
        startedOrder.push('normal-1');
        return makePic('https://img.example.com/normal-1.jpg', 3);
      },
      'normal',
    );
    const h1 = pipeline.enqueue(
      'https://img.example.com/high-1.jpg',
      async () => {
        startedOrder.push('high-1');
        return makePic('https://img.example.com/high-1.jpg', 4);
      },
      'high',
    );

    // Boost prefetch-boosted to high; since h1 had earlier seq it stays before p2,
    // and both high tasks precede normal-1 and prefetch-1.
    p2.boostPriority('high');

    releaseBlocker();
    await Promise.all([blocker.promise, p1.promise, p2.promise, n1.promise, h1.promise]);

    assert.deepEqual(startedOrder, ['blocker', 'prefetch-boosted', 'high-1', 'normal-1', 'prefetch-1']);
  });

  it('deduplicates concurrent requests for identical URLs and evicts LRU memory cache entries', async () => {
    assert.equal(MAX_MEMORY_PIC_CACHE, 120);
    const pipeline = createImagePipeline({ maxConcurrent: 3, maxCacheSize: 3, yieldMacrotask: false });

    let fetchCalls = 0;
    const sharedUrl = '  https://img.example.com/shared.jpg  ';

    const handles = Array.from({ length: 5 }, (_, i) =>
      pipeline.enqueue(
        sharedUrl,
        async () => {
          fetchCalls += 1;
          await sleep(10);
          return makePic('https://img.example.com/shared.jpg', 99);
        },
        i === 4 ? 'high' : 'normal',
      ),
    );

    assert.equal(pipeline.getStats().inFlightCount, 1);
    const results = await Promise.all(handles.map((h) => h.promise));
    assert.equal(fetchCalls, 1);
    for (const r of results) {
      assert.equal(r.result, 'file:///cache/pic_99.jpg');
    }

    // Cache hit avoids fetcher
    let hitCalls = 0;
    const cachedRes = await pipeline.enqueue('https://img.example.com/shared.jpg', async () => {
      hitCalls += 1;
      return makePic('https://img.example.com/shared.jpg', 100);
    }).promise;
    assert.equal(hitCalls, 0);
    assert.equal(cachedRes.result, 'file:///cache/pic_99.jpg');

    // LRU eviction with maxCacheSize = 3
    pipeline.setCached('u1', makePic('u1', 1));
    pipeline.setCached('u2', makePic('u2', 2));
    // Now cache has [shared, u1, u2]; touch 'shared' to make 'u1' the LRU entry
    assert.ok(pipeline.getCached('https://img.example.com/shared.jpg'));
    pipeline.setCached('u3', makePic('u3', 3));
    assert.equal(pipeline.getCached('u1'), undefined);
    assert.ok(pipeline.getCached('u2'));
    assert.ok(pipeline.getCached('u3'));

    // Non-200 responses must not be cached
    await pipeline.enqueue('https://img.example.com/missing.jpg', async () => ({
      url: 'https://img.example.com/missing.jpg',
      code: 404,
      result: 'not found',
      width: 0,
      height: 0,
    })).promise;
    assert.equal(pipeline.getCached('https://img.example.com/missing.jpg'), undefined);
  });

  it('cancels queued tasks before execution while keeping coalesced active waiters alive', async () => {
    const pipeline = createImagePipeline({ maxConcurrent: 1, yieldMacrotask: false });
    let releaseBlocker!: () => void;
    const blocker = pipeline.enqueue('blocker', async () => {
      await new Promise<void>((r) => {
        releaseBlocker = r;
      });
      return makePic('blocker', 0);
    });

    let cancelledFetched = false;
    const cancelTarget = pipeline.enqueue('to-cancel', async () => {
      cancelledFetched = true;
      return makePic('to-cancel', 1);
    });

    let sharedFetches = 0;
    const sharedA = pipeline.enqueue('shared-cancel', async () => {
      sharedFetches += 1;
      return makePic('shared-cancel', 2);
    });
    const sharedB = pipeline.enqueue('shared-cancel', async () => {
      sharedFetches += 1;
      return makePic('shared-cancel', 2);
    });

    cancelTarget.cancel();
    sharedA.cancel();

    await assert.rejects(cancelTarget.promise, /cancelled/i);
    await assert.rejects(sharedA.promise, /cancelled/i);

    releaseBlocker();
    await blocker.promise;
    const sharedBRes = await sharedB.promise;

    assert.equal(cancelledFetched, false);
    assert.equal(sharedFetches, 1);
    assert.equal(sharedBRes.result, 'file:///cache/pic_2.jpg');
  });

  it('allows immediate retry of a failed (code: 500) URL during yieldToMacrotask gap and clears activeCount upon resolution', async () => {
    const pipeline = createImagePipeline({ maxConcurrent: 3, yieldMacrotask: true });
    let calls = 0;
    const url = 'https://img.example.com/flaky.jpg';

    const first = pipeline.enqueue(url, async () => {
      calls += 1;
      return { url, code: 500, result: 'server error', width: 0, height: 0 };
    });

    const firstRes = await first.promise;
    assert.equal(firstRes.code, 500);
    assert.equal(pipeline.getStats().activeCount, 0);

    const second = pipeline.enqueue(url, async () => {
      calls += 1;
      return makePic(url, 77);
    });
    const secondRes = await second.promise;
    assert.equal(calls, 2);
    assert.equal(secondRes.code, 200);
    assert.equal(secondRes.result, 'file:///cache/pic_77.jpg');
    assert.equal(pipeline.getStats().activeCount, 0);
    assert.equal(pipeline.getStats().inFlightCount, 0);
  });

  it('uses a fresh FileReader per blob in blobToDataUrlWithNewReader (5/5 concurrent success)', async () => {
    const prevFileReader = (globalThis as any).FileReader;

    class StatefulMockFileReader {
      readyState = 0;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      onabort: (() => void) | null = null;
      result: string | null = null;
      error: Error | null = null;

      readAsDataURL(blob: Blob) {
        if (this.readyState === 1) {
          throw new Error("InvalidStateError: Failed to execute 'readAsDataURL' on 'FileReader': The object is already busy reading Blobs.");
        }
        this.readyState = 1;
        setTimeout(() => {
          this.readyState = 2;
          const tag = (blob as unknown as { tag: string }).tag;
          this.result = `data:image/jpeg;base64,${Buffer.from(tag).toString('base64')}`;
          this.onload?.();
        }, 5);
      }
    }

    (globalThis as any).FileReader = StatefulMockFileReader;
    try {
      const blobs = Array.from({ length: 5 }, (_, i) => ({ tag: `img-${i}` }) as unknown as Blob);
      const results = await Promise.all(blobs.map((b) => blobToDataUrlWithNewReader(b)));
      assert.equal(results.length, 5);
      results.forEach((dataUrl, idx) => {
        assert.equal(
          dataUrl,
          `data:image/jpeg;base64,${Buffer.from(`img-${idx}`).toString('base64')}`,
        );
      });
    } finally {
      (globalThis as any).FileReader = prevFileReader;
    }
  });
});

describe('webViewBridge & multi-image event-loop responsiveness (R2)', () => {
  it('dispatches O(1) responses, rejections, cancellations, and timeouts cleanly', async () => {
    clearPendingWebViewRequests();
    assert.equal(getPendingWebViewCount(), 0);

    const pOk = new Promise<any>((resolve, reject) => {
      registerWebViewRequest('h1', resolve, reject, 5000);
    });
    const pErr = new Promise<any>((resolve, reject) => {
      registerWebViewRequest('h2', resolve, reject, 5000);
    });
    const pRej = new Promise<any>((resolve, reject) => {
      registerWebViewRequest('h3', resolve, reject, 5000);
    });
    const pTimeout = new Promise<any>((resolve, reject) => {
      registerWebViewRequest('h4', resolve, reject, 15);
    });

    assert.equal(getPendingWebViewCount(), 4);
    assert.equal(resolveWebViewResponse({ hash: 'missing', code: 200, result: 'x' }), false);

    assert.equal(resolveWebViewResponse({ hash: 'h1', code: 200, result: 'ok-data' }), true);
    assert.equal(resolveWebViewResponse({ hash: 'h2', code: 500, result: 'server-err' }), true);
    assert.equal(rejectWebViewRequest('h3', new Error('aborted')), true);

    const resOk = await pOk;
    assert.equal(resOk.result, 'ok-data');
    await assert.rejects(pErr, (err: any) => err?.code === 500);
    await assert.rejects(pRej, /aborted/);
    await assert.rejects(pTimeout, (err: any) => err === 'timer timeout');
    assert.equal(getPendingWebViewCount(), 0);
  });

  it('keeps UI/menu timer callbacks responsive while 24 images load with macrotask yielding', async () => {
    const pipeline = createImagePipeline({ maxConcurrent: 3, yieldMacrotask: true });

    const handles = Array.from({ length: 24 }, (_, i) =>
      pipeline.enqueue(`https://img.example.com/stress_${i}.jpg`, async () => {
        await sleep(3);
        return makePic(`https://img.example.com/stress_${i}.jpg`, i);
      }),
    );

    const menuT0 = performance.now();
    const menuLagMs = await new Promise<number>((resolve) => {
      setTimeout(() => {
        resolve(performance.now() - menuT0);
      }, 10);
    });

    await Promise.all(handles.map((h) => h.promise));
    assert.ok(menuLagMs < 60, `Expected menu timer callback lag < 60ms, observed ${menuLagMs.toFixed(2)}ms`);
  });
});

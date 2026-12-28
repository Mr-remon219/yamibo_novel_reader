import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  PAGED_BOUNDARY_MAX_OVERSCROLL,
  computePageTurnDuration,
  computePagedDragOffset,
  resolvePagedSwipeAction,
  shouldCaptureHorizontalSwipe,
} from '../src/utils/pagedGesture';

describe('pagedGesture - horizontal swipe capture & threshold math', () => {
  it('captures horizontal swipes while ignoring taps and vertical scrolls', () => {
    assert.equal(shouldCaptureHorizontalSwipe(0, 0), false);
    assert.equal(shouldCaptureHorizontalSwipe(8, 2), false);
    assert.equal(shouldCaptureHorizontalSwipe(4, 30), false);
    assert.equal(shouldCaptureHorizontalSwipe(18, 16), false);
    assert.equal(shouldCaptureHorizontalSwipe(20, 8), true);
    assert.equal(shouldCaptureHorizontalSwipe(-22, 10), true);
  });

  it('tracks drag 1:1 when allowed and applies clamped rubber-band damping at hard boundaries', () => {
    assert.equal(computePagedDragOffset(0, 360, true, true), 0);
    assert.equal(computePagedDragOffset(120, 360, true, true), 120);
    assert.equal(computePagedDragOffset(-150, 360, true, true), -150);
    assert.equal(computePagedDragOffset(500, 360, true, true), 360);
    assert.equal(computePagedDragOffset(-500, 360, true, true), -360);

    const dampRight = computePagedDragOffset(100, 360, false, true);
    assert.ok(dampRight > 0 && dampRight < 100);
    assert.equal(computePagedDragOffset(1000, 360, false, true), PAGED_BOUNDARY_MAX_OVERSCROLL);

    const dampLeft = computePagedDragOffset(-100, 360, true, false);
    assert.ok(dampLeft < 0 && dampLeft > -100);
    assert.equal(computePagedDragOffset(-1000, 360, true, false), -PAGED_BOUNDARY_MAX_OVERSCROLL);
  });

  it('resolves distance turns, velocity flicks, opposite-velocity guards, and hard boundaries', () => {
    assert.equal(resolvePagedSwipeAction(-80, -0.1, 360, true, true), 'next');
    assert.equal(resolvePagedSwipeAction(80, 0.1, 360, true, true), 'prev');
    assert.equal(resolvePagedSwipeAction(-30, -0.5, 360, true, true), 'next');
    assert.equal(resolvePagedSwipeAction(30, 0.5, 360, true, true), 'prev');

    // Should NOT turn page backward when user drags left slightly and flicks right weakly
    assert.equal(resolvePagedSwipeAction(-8, 0.5, 360, true, true), 'snap');
    assert.equal(resolvePagedSwipeAction(8, -0.5, 360, true, true), 'snap');
    assert.equal(resolvePagedSwipeAction(-20, -0.1, 360, true, true), 'snap');

    // Boundary actions when no prev/next exists
    assert.equal(resolvePagedSwipeAction(90, 0.2, 360, false, true), 'boundary-prev');
    assert.equal(resolvePagedSwipeAction(-90, -0.2, 360, true, false), 'boundary-next');
  });

  it('computes proportional turn duration clamped to [100, baseDurationMs]', () => {
    assert.equal(computePageTurnDuration(0, -360, 360, 240), 240);
    assert.equal(computePageTurnDuration(-180, -360, 360, 240), 120);
    assert.equal(computePageTurnDuration(-340, -360, 360, 240), 100);
  });
});

export type PagedSwipeAction =
  | 'prev'
  | 'next'
  | 'snap'
  | 'boundary-prev'
  | 'boundary-next';

export const PAGED_SWIPE_DISTANCE_RATIO = 0.18;
export const PAGED_SWIPE_MIN_DISTANCE = 48;
export const PAGED_SWIPE_VELOCITY_THRESHOLD = 0.35;
export const PAGED_SWIPE_VELOCITY_MIN_DX = 16;
export const PAGED_BOUNDARY_DAMPING = 0.22;
export const PAGED_BOUNDARY_MAX_OVERSCROLL = 64;
export const PAGED_CAPTURE_MIN_DX = 10;
export const PAGED_CAPTURE_HORIZONTAL_RATIO = 1.25;

export function shouldCaptureHorizontalSwipe(dx: number, dy: number): boolean {
  const absDx = Math.abs(dx);
  const absDy = Math.abs(dy);
  return absDx > PAGED_CAPTURE_MIN_DX && absDx > absDy * PAGED_CAPTURE_HORIZONTAL_RATIO;
}

export function computePagedDragOffset(
  dx: number,
  pageWidth: number,
  canGoPrev: boolean,
  canGoNext: boolean,
): number {
  const safeWidth = Math.max(1, pageWidth);
  if (dx > 0) {
    if (!canGoPrev) {
      return Math.min(PAGED_BOUNDARY_MAX_OVERSCROLL, dx * PAGED_BOUNDARY_DAMPING);
    }
    return Math.min(safeWidth, dx);
  }
  if (dx < 0) {
    if (!canGoNext) {
      return Math.max(-PAGED_BOUNDARY_MAX_OVERSCROLL, dx * PAGED_BOUNDARY_DAMPING);
    }
    return Math.max(-safeWidth, dx);
  }
  return 0;
}

export function resolvePagedSwipeAction(
  dx: number,
  vx: number,
  pageWidth: number,
  canGoPrev: boolean,
  canGoNext: boolean,
): PagedSwipeAction {
  const safeWidth = Math.max(1, pageWidth);
  const distanceThreshold = Math.max(
    PAGED_SWIPE_MIN_DISTANCE,
    safeWidth * PAGED_SWIPE_DISTANCE_RATIO,
  );

  const wantsNext =
    dx <= -distanceThreshold ||
    (vx <= -PAGED_SWIPE_VELOCITY_THRESHOLD && dx <= -PAGED_SWIPE_VELOCITY_MIN_DX);
  if (wantsNext) {
    return canGoNext ? 'next' : 'boundary-next';
  }

  const wantsPrev =
    dx >= distanceThreshold ||
    (vx >= PAGED_SWIPE_VELOCITY_THRESHOLD && dx >= PAGED_SWIPE_VELOCITY_MIN_DX);
  if (wantsPrev) {
    return canGoPrev ? 'prev' : 'boundary-prev';
  }

  return 'snap';
}

export function computePageTurnDuration(
  currentOffset: number,
  targetOffset: number,
  pageWidth: number,
  baseDurationMs: number = 240,
): number {
  const safeWidth = Math.max(1, pageWidth);
  const ratio = Math.min(1, Math.abs(targetOffset - currentOffset) / safeWidth);
  return Math.max(100, Math.min(baseDurationMs, Math.round(baseDurationMs * ratio)));
}

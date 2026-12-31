import React, {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  ActivityIndicator,
  FlatList,
  GestureResponderEvent,
  Image as RNImage,
  Modal,
  NativeScrollEvent,
  NativeSyntheticEvent,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  TouchableOpacity,
  View,
  ViewToken,
  useWindowDimensions,
} from 'react-native';
import { Image as ExpoImage } from 'expo-image';
import { useSnapshot } from 'valtio/react';
import MyText from './MyText';
import { appStore } from '../store/appStore';
import { getThemeById } from '../constants/themes';
import {
  ENUM_READ_DIRECTION,
  ENUM_ROW_DIRECTION,
  type MangaFitMode,
} from '../constants/types';
import { getPicByWebViewWithHandle, saveConfig } from '../utils';
import type { ImageFetchHandle } from '../utils/imagePipeline';
import { getDesktopBridge } from '../platform/desktopBridge';

export interface MangaReaderViewRef {
  prev: () => void;
  next: () => void;
  goToPage: (page: number) => void;
  toggleHud: () => void;
}

export interface MangaReaderViewProps {
  id: string;
  imageList: string[];
  initPage?: number;
  title?: string;
  onPageChange?: (page: number) => void;
  onBack?: () => void;
  onOpenComments?: () => void;
  onOverlayStateChange?: (overlayOpen: boolean) => void;
}

export interface MangaPageSpreadItem {
  key: string;
  primaryIndex: number;
  pageIndices: number[];
}

export interface LoadedMangaPic {
  status: 'loading' | 'ready' | 'error';
  uri?: string;
  width: number;
  height: number;
  error?: string;
}

const TOC_ITEM_HEIGHT = 52;
const DOUBLE_PAGE_MIN_WIDTH = 1000;
const MIN_ZOOM = 1;
const MAX_ZOOM = 4;
const PREFETCH_LOOKBACK = 1;
const PREFETCH_LOOKAHEAD = 4;

export function buildMangaSpreadItems(
  totalPages: number,
  doublePage: boolean,
): MangaPageSpreadItem[] {
  const safeTotal = Math.max(0, Math.floor(totalPages));
  const items: MangaPageSpreadItem[] = [];
  if (!doublePage) {
    for (let i = 0; i < safeTotal; i++) {
      items.push({
        key: `page-${i}`,
        primaryIndex: i,
        pageIndices: [i],
      });
    }
    return items;
  }

  for (let i = 0; i < safeTotal; i += 2) {
    const indices = i + 1 < safeTotal ? [i, i + 1] : [i];
    items.push({
      key: `spread-${i}`,
      primaryIndex: i,
      pageIndices: indices,
    });
  }
  return items;
}

export function resolveSpreadIndexForPage(
  items: MangaPageSpreadItem[],
  page1Based: number,
): number {
  if (!items.length) return 0;
  const targetIdx = Math.max(0, Math.floor(page1Based) - 1);
  const found = items.findIndex((item) => item.pageIndices.includes(targetIdx));
  return found >= 0 ? found : 0;
}

export function computeMangaImageBox(options: {
  naturalWidth: number;
  naturalHeight: number;
  viewportWidth: number;
  viewportHeight: number;
  fitMode: MangaFitMode;
  zoomScale: number;
  isDoubleSpread?: boolean;
}): { width: number; height: number } {
  const {
    naturalWidth,
    naturalHeight,
    viewportWidth,
    viewportHeight,
    fitMode,
    zoomScale,
    isDoubleSpread = false,
  } = options;

  const slotWidth = isDoubleSpread
    ? Math.max(160, Math.floor((viewportWidth - 16) / 2))
    : viewportWidth >= 900 && fitMode === 'width'
      ? Math.min(viewportWidth - 48, 1040)
      : Math.max(160, viewportWidth);

  const safeRatio =
    naturalWidth > 0 && naturalHeight > 0 ? naturalHeight / naturalWidth : 1.414;

  let baseW = slotWidth;
  let baseH = Math.round(baseW * safeRatio);

  if (fitMode === 'height') {
    const targetH = Math.max(200, viewportHeight - 16);
    const derivedW = Math.round(targetH / safeRatio);
    if (derivedW <= slotWidth) {
      baseH = targetH;
      baseW = derivedW;
    } else {
      baseW = slotWidth;
      baseH = Math.round(baseW * safeRatio);
    }
  } else if (fitMode === 'original' && naturalWidth > 0 && naturalHeight > 0) {
    baseW = naturalWidth;
    baseH = naturalHeight;
  }

  return {
    width: Math.max(80, Math.round(baseW * zoomScale)),
    height: Math.max(80, Math.round(baseH * zoomScale)),
  };
}

function getTouchDistance(touches: readonly any[]): number | null {
  if (!touches || touches.length < 2) return null;
  const dx = touches[0].pageX - touches[1].pageX;
  const dy = touches[0].pageY - touches[1].pageY;
  return Math.sqrt(dx * dx + dy * dy);
}

const MangaReaderView = forwardRef<MangaReaderViewRef, MangaReaderViewProps>(
  ({ id, imageList, initPage = 1, title, onPageChange, onBack, onOpenComments, onOverlayStateChange }, ref) => {
    const snap = useSnapshot(appStore);
    const theme = getThemeById(snap.config.themeId);
    const { width: windowWidth, height: windowHeight } = useWindowDimensions();

    const totalPages = imageList.length;
    const clampedInitPage = Math.max(1, Math.min(totalPages || 1, initPage || 1));

    const readDirection = snap.config.readDirection ?? ENUM_READ_DIRECTION.ROW;
    const readRowDirection = snap.config.readRowDirection ?? ENUM_ROW_DIRECTION.R_TO_L;
    const fitMode: MangaFitMode = snap.config.novelReader?.mangaFitMode || 'width';
    const doublePageEnabled = Boolean(snap.config.novelReader?.mangaDoublePage);
    const isDoubleSpread =
      doublePageEnabled &&
      readDirection === ENUM_READ_DIRECTION.ROW &&
      windowWidth >= DOUBLE_PAGE_MIN_WIDTH;

    const [currentPage, setCurrentPage] = useState<number>(clampedInitPage);
    const [hudVisible, setHudVisible] = useState<boolean>(false);
    const [tocVisible, setTocVisible] = useState<boolean>(false);
    const [zoomScale, setZoomScale] = useState<number>(1);
    const [jumpInput, setJumpInput] = useState<string>('');
    const [isFullscreen, setIsFullscreen] = useState<boolean>(false);
    const [picMap, setPicMap] = useState<Record<number, LoadedMangaPic>>({});

    const mountedRef = useRef(true);
    const handlesRef = useRef<Map<number, ImageFetchHandle>>(new Map());
    const picMapRef = useRef<Record<number, LoadedMangaPic>>({});
    const currentPageRef = useRef<number>(clampedInitPage);
    const verticalScrollOffsetRef = useRef<number>(0);
    const lastTapTimeRef = useRef<number>(0);
    const singleTapTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const pinchStartDistRef = useRef<number | null>(null);
    const pinchStartZoomRef = useRef<number>(1);
    const colAlignPendingRef = useRef<number | null>(
      readDirection === ENUM_READ_DIRECTION.COL && clampedInitPage > 1 ? clampedInitPage : null,
    );
    const colAlignTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const prevReadDirectionRef = useRef<ENUM_READ_DIRECTION>(readDirection);

    const mainListRef = useRef<FlatList<MangaPageSpreadItem>>(null);
    const tocListRef = useRef<FlatList<{ index: number; page: number }>>(null);

    const spreadItems = useMemo(
      () => buildMangaSpreadItems(totalPages, isDoubleSpread),
      [totalPages, isDoubleSpread],
    );

    const currentSpreadIndex = useMemo(
      () => resolveSpreadIndexForPage(spreadItems, currentPage),
      [spreadItems, currentPage],
    );

    const tocItems = useMemo(
      () => Array.from({ length: totalPages }, (_, index) => ({ index, page: index + 1 })),
      [totalPages],
    );

    const updateCurrentPage = useCallback(
      (nextPage: number) => {
        if (totalPages <= 0) return;
        const clamped = Math.max(1, Math.min(totalPages, Math.floor(nextPage)));
        if (clamped !== currentPageRef.current) {
          currentPageRef.current = clamped;
          setCurrentPage(clamped);
          onPageChange?.(clamped);
        }
      },
      [totalPages, onPageChange],
    );

    const startFetchForIndex = useCallback(
      (idx: number, priority: 'high' | 'normal' | 'prefetch', forceRetry: boolean = false) => {
        if (idx < 0 || idx >= totalPages) return;
        const rawUrl = String(imageList[idx] || '').trim();
        if (!rawUrl) {
          setPicMap((prev) => {
            const next: Record<number, LoadedMangaPic> = {
              ...prev,
              [idx]: { status: 'error', width: 0, height: 0, error: '无效的图片地址' },
            };
            picMapRef.current = next;
            return next;
          });
          return;
        }

        const existingState = picMapRef.current[idx];
        if (!forceRetry && existingState?.status === 'ready') {
          return;
        }

        const existingHandle = handlesRef.current.get(idx);
        if (existingHandle && !forceRetry) {
          if (priority === 'high') {
            existingHandle.boostPriority('high');
          }
          return;
        }

        if (existingHandle && forceRetry) {
          existingHandle.cancel();
          handlesRef.current.delete(idx);
        }

        setPicMap((prev) => {
          if (!forceRetry && prev[idx]?.status === 'loading') {
            return prev;
          }
          const next = {
            ...prev,
            [idx]: { status: 'loading' as const, width: 0, height: 0 },
          };
          picMapRef.current = next;
          return next;
        });

        const handle = getPicByWebViewWithHandle(rawUrl, { priority });
        handlesRef.current.set(idx, handle);

        handle.promise
          .then((pic) => {
            if (!mountedRef.current) return;
            if (handlesRef.current.get(idx) === handle) {
              handlesRef.current.delete(idx);
            }
            setPicMap((prev) => {
              const next = {
                ...prev,
                [idx]: {
                  status: 'ready' as const,
                  uri: pic.result,
                  width: Number(pic.width) || 0,
                  height: Number(pic.height) || 0,
                },
              };
              picMapRef.current = next;
              return next;
            });
          })
          .catch((err) => {
            if (!mountedRef.current) return;
            if (handlesRef.current.get(idx) === handle) {
              handlesRef.current.delete(idx);
            }
            const errText = err instanceof Error ? err.message : String(err || '加载失败');
            if (errText === 'Image fetch cancelled') {
              return;
            }
            setPicMap((prev) => {
              const next = {
                ...prev,
                [idx]: {
                  status: 'error' as const,
                  width: 0,
                  height: 0,
                  error: errText,
                },
              };
              picMapRef.current = next;
              return next;
            });
          });
      },
      [imageList, totalPages],
    );

    // Sliding window image prefetch around currentPage
    useEffect(() => {
      if (totalPages === 0) return;
      const curIdx = Math.max(0, Math.min(totalPages - 1, currentPage - 1));
      const start = Math.max(0, curIdx - PREFETCH_LOOKBACK);
      const end = Math.min(totalPages - 1, curIdx + PREFETCH_LOOKAHEAD);

      // Prioritize current and immediate next page first
      startFetchForIndex(curIdx, 'high');
      if (curIdx + 1 <= end) {
        startFetchForIndex(curIdx + 1, 'high');
      }
      for (let i = curIdx + 2; i <= end; i++) {
        startFetchForIndex(i, 'prefetch');
      }
      for (let i = curIdx - 1; i >= start; i--) {
        startFetchForIndex(i, 'normal');
      }
    }, [currentPage, totalPages, startFetchForIndex]);

    useEffect(() => {
      onOverlayStateChange?.(hudVisible || tocVisible);
    }, [hudVisible, tocVisible, onOverlayStateChange]);

    useEffect(() => {
      mountedRef.current = true;
      return () => {
        mountedRef.current = false;
        if (singleTapTimerRef.current) {
          clearTimeout(singleTapTimerRef.current);
        }
        if (colAlignTimerRef.current) {
          clearTimeout(colAlignTimerRef.current);
        }
        for (const [, handle] of handlesRef.current) {
          handle.cancel();
        }
        handlesRef.current.clear();
      };
    }, []);

    // Sync fullscreen status on desktop
    useEffect(() => {
      const bridge = getDesktopBridge();
      if (bridge?.windowControls) {
        bridge.windowControls
          .isFullscreen()
          .then((val) => {
            if (mountedRef.current) setIsFullscreen(Boolean(val));
          })
          .catch(() => {});
      }
    }, []);

    // Arm vertical alignment guard synchronously whenever switching into COL mode at page > 1
    if (prevReadDirectionRef.current !== readDirection) {
      prevReadDirectionRef.current = readDirection;
      if (readDirection === ENUM_READ_DIRECTION.COL && currentPageRef.current > 1) {
        colAlignPendingRef.current = currentPageRef.current;
      } else {
        colAlignPendingRef.current = null;
      }
    }

    const alignColToPage = useCallback(
      (targetPage: number) => {
        if (totalPages <= 0 || targetPage <= 1) {
          colAlignPendingRef.current = null;
          return;
        }
        const targetIdx = Math.max(0, Math.min(totalPages - 1, Math.floor(targetPage) - 1));
        colAlignPendingRef.current = targetPage;
        if (colAlignTimerRef.current) {
          clearTimeout(colAlignTimerRef.current);
        }
        colAlignTimerRef.current = setTimeout(() => {
          colAlignPendingRef.current = null;
        }, 1200);

        if (mainListRef.current) {
          try {
            mainListRef.current.scrollToIndex({
              index: targetIdx,
              animated: false,
              viewPosition: 0,
            });
          } catch {
            // Fallback handled by onScrollToIndexFailed
          }
        }
      },
      [totalPages],
    );

    useEffect(() => {
      if (readDirection !== ENUM_READ_DIRECTION.COL) {
        colAlignPendingRef.current = null;
        return;
      }
      const targetPage = currentPageRef.current;
      if (targetPage <= 1) {
        colAlignPendingRef.current = null;
        return;
      }
      colAlignPendingRef.current = targetPage;
      const raf = requestAnimationFrame(() => {
        alignColToPage(targetPage);
      });
      return () => cancelAnimationFrame(raf);
    }, [readDirection, totalPages, alignColToPage]);

    const scrollToPageInternal = useCallback(
      (targetPage: number, animated: boolean = true) => {
        if (totalPages <= 0) return;
        const clamped = Math.max(1, Math.min(totalPages, Math.floor(targetPage)));
        const targetSpreadIdx = resolveSpreadIndexForPage(spreadItems, clamped);
        if (readDirection === ENUM_READ_DIRECTION.COL && clamped > 1) {
          colAlignPendingRef.current = clamped;
          if (colAlignTimerRef.current) {
            clearTimeout(colAlignTimerRef.current);
          }
          colAlignTimerRef.current = setTimeout(() => {
            colAlignPendingRef.current = null;
          }, 1200);
        }
        updateCurrentPage(clamped);
        setZoomScale(1);

        if (mainListRef.current && targetSpreadIdx >= 0 && targetSpreadIdx < spreadItems.length) {
          try {
            mainListRef.current.scrollToIndex({
              index: targetSpreadIdx,
              animated,
              viewPosition: 0,
            });
          } catch {
            // Fallback handled by onScrollToIndexFailed
          }
        }
      },
      [readDirection, spreadItems, totalPages, updateCurrentPage],
    );

    const goPrev = useCallback(() => {
      const step = isDoubleSpread ? 2 : 1;
      const target = Math.max(1, currentPageRef.current - step);
      scrollToPageInternal(target, readDirection === ENUM_READ_DIRECTION.ROW);
    }, [isDoubleSpread, readDirection, scrollToPageInternal]);

    const goNext = useCallback(() => {
      const step = isDoubleSpread ? 2 : 1;
      const target = Math.min(totalPages, currentPageRef.current + step);
      scrollToPageInternal(target, readDirection === ENUM_READ_DIRECTION.ROW);
    }, [isDoubleSpread, readDirection, scrollToPageInternal, totalPages]);

    const toggleHud = useCallback(() => {
      setHudVisible((prev) => !prev);
    }, []);

    useImperativeHandle(
      ref,
      () => ({
        prev: goPrev,
        next: goNext,
        goToPage: (page: number) => scrollToPageInternal(page, true),
        toggleHud,
      }),
      [goPrev, goNext, scrollToPageInternal, toggleHud],
    );

    const adjustZoom = useCallback((delta: number) => {
      setZoomScale((prev) => {
        const next = Math.round((prev + delta) * 100) / 100;
        return Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, next));
      });
    }, []);

    const cycleDoubleTapZoom = useCallback(() => {
      setZoomScale((prev) => {
        if (prev < 1.35) return 1.75;
        if (prev < 2.2) return 2.5;
        return 1;
      });
    }, []);

    const handleCycleReadMode = useCallback(() => {
      if (appStore.config.readDirection === ENUM_READ_DIRECTION.COL) {
        appStore.config.readDirection = ENUM_READ_DIRECTION.ROW;
        appStore.config.readRowDirection = ENUM_ROW_DIRECTION.L_TO_R;
      } else if (appStore.config.readRowDirection === ENUM_ROW_DIRECTION.L_TO_R) {
        appStore.config.readRowDirection = ENUM_ROW_DIRECTION.R_TO_L;
      } else {
        if (currentPageRef.current > 1) {
          colAlignPendingRef.current = currentPageRef.current;
        }
        appStore.config.readDirection = ENUM_READ_DIRECTION.COL;
      }
      saveConfig();
    }, []);

    const handleCycleFitMode = useCallback(() => {
      const order: MangaFitMode[] = ['width', 'height', 'original'];
      const curIdx = order.indexOf(fitMode);
      const next = order[(curIdx + 1) % order.length];
      appStore.config.novelReader.mangaFitMode = next;
      setZoomScale(1);
      saveConfig();
    }, [fitMode]);

    const handleToggleDoublePage = useCallback(() => {
      appStore.config.novelReader.mangaDoublePage = !doublePageEnabled;
      setZoomScale(1);
      saveConfig();
    }, [doublePageEnabled]);

    const handleToggleFullscreen = useCallback(async () => {
      const bridge = getDesktopBridge();
      if (bridge?.windowControls) {
        try {
          const next = await bridge.windowControls.toggleFullscreen();
          setIsFullscreen(Boolean(next));
        } catch {
          // Ignore
        }
      }
    }, []);

    // Desktop keyboard shortcuts
    useEffect(() => {
      if (Platform.OS !== 'web' || typeof window === 'undefined') {
        return;
      }
      const onKeyDown = (e: KeyboardEvent) => {
        const target = e.target as HTMLElement | null;
        if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) {
          return;
        }

        if (e.key === 'Escape') {
          e.preventDefault();
          if (tocVisible) {
            setTocVisible(false);
          } else {
            setHudVisible((prev) => !prev);
          }
          return;
        }

        if (e.key === 'm' || e.key === 'M') {
          e.preventDefault();
          setHudVisible((prev) => !prev);
          return;
        }

        if (e.key === 't' || e.key === 'T') {
          e.preventDefault();
          setTocVisible((prev) => !prev);
          return;
        }

        if ((e.ctrlKey || e.metaKey) && (e.key === '=' || e.key === '+')) {
          e.preventDefault();
          adjustZoom(0.25);
          return;
        }
        if ((e.ctrlKey || e.metaKey) && e.key === '-') {
          e.preventDefault();
          adjustZoom(-0.25);
          return;
        }
        if ((e.ctrlKey || e.metaKey) && e.key === '0') {
          e.preventDefault();
          setZoomScale(1);
          return;
        }

        if (e.key === 'F11' || (e.key === 'f' && !e.ctrlKey && !e.metaKey)) {
          const bridge = getDesktopBridge();
          if (bridge?.windowControls) {
            e.preventDefault();
            handleToggleFullscreen();
          }
          return;
        }

        if (tocVisible) {
          return;
        }

        if (e.key === 'Home') {
          e.preventDefault();
          scrollToPageInternal(1, false);
          return;
        }
        if (e.key === 'End') {
          e.preventDefault();
          scrollToPageInternal(totalPages, false);
          return;
        }

        if (e.key === 'ArrowLeft') {
          e.preventDefault();
          if (readDirection === ENUM_READ_DIRECTION.ROW && readRowDirection === ENUM_ROW_DIRECTION.R_TO_L) {
            goNext();
          } else {
            goPrev();
          }
          return;
        }
        if (e.key === 'ArrowRight') {
          e.preventDefault();
          if (readDirection === ENUM_READ_DIRECTION.ROW && readRowDirection === ENUM_ROW_DIRECTION.R_TO_L) {
            goPrev();
          } else {
            goNext();
          }
          return;
        }

        if (e.key === 'PageDown' || (e.key === ' ' && !e.shiftKey)) {
          e.preventDefault();
          if (readDirection === ENUM_READ_DIRECTION.ROW) {
            goNext();
          } else if (mainListRef.current) {
            mainListRef.current.scrollToOffset({
              offset: verticalScrollOffsetRef.current + Math.max(240, windowHeight * 0.8),
              animated: true,
            });
          }
          return;
        }

        if (e.key === 'PageUp' || (e.key === ' ' && e.shiftKey)) {
          e.preventDefault();
          if (readDirection === ENUM_READ_DIRECTION.ROW) {
            goPrev();
          } else if (mainListRef.current) {
            mainListRef.current.scrollToOffset({
              offset: Math.max(0, verticalScrollOffsetRef.current - Math.max(240, windowHeight * 0.8)),
              animated: true,
            });
          }
          return;
        }

        if (e.key === 'ArrowDown') {
          e.preventDefault();
          if (readDirection === ENUM_READ_DIRECTION.ROW) {
            goNext();
          } else if (mainListRef.current) {
            mainListRef.current.scrollToOffset({
              offset: verticalScrollOffsetRef.current + 220,
              animated: true,
            });
          }
          return;
        }

        if (e.key === 'ArrowUp') {
          e.preventDefault();
          if (readDirection === ENUM_READ_DIRECTION.ROW) {
            goPrev();
          } else if (mainListRef.current) {
            mainListRef.current.scrollToOffset({
              offset: Math.max(0, verticalScrollOffsetRef.current - 220),
              animated: true,
            });
          }
        }
      };

      window.addEventListener('keydown', onKeyDown);
      return () => window.removeEventListener('keydown', onKeyDown);
    }, [
      adjustZoom,
      goNext,
      goPrev,
      handleToggleFullscreen,
      readDirection,
      readRowDirection,
      scrollToPageInternal,
      tocVisible,
      totalPages,
      windowHeight,
    ]);

    // Auto-position TOC Drawer to current readingPage - 1 whenever opened (R4)
    const alignTocToCurrentPage = useCallback(() => {
      if (!tocListRef.current || totalPages <= 0) return;
      const targetIndex = Math.max(0, Math.min(totalPages - 1, currentPageRef.current - 1));
      try {
        tocListRef.current.scrollToIndex({
          index: targetIndex,
          animated: false,
          viewPosition: 0.35,
        });
      } catch {
        tocListRef.current.scrollToOffset({
          offset: Math.max(0, targetIndex * TOC_ITEM_HEIGHT - 120),
          animated: false,
        });
      }
    }, [totalPages]);

    useEffect(() => {
      if (!tocVisible) return;
      const raf = requestAnimationFrame(() => {
        alignTocToCurrentPage();
      });
      return () => cancelAnimationFrame(raf);
    }, [tocVisible, alignTocToCurrentPage]);

    // Viewability tracking for Vertical Scroll mode
    const viewabilityConfig = useRef({
      itemVisiblePercentThreshold: 30,
      minimumViewTime: 50,
    }).current;

    const onViewableItemsChanged = useRef(
      ({ viewableItems }: { viewableItems: Array<ViewToken> }) => {
        if (!viewableItems || viewableItems.length === 0) return;

        const pendingTargetPage = colAlignPendingRef.current;
        if (pendingTargetPage !== null) {
          const targetIndex = pendingTargetPage - 1;
          const reachedTarget = viewableItems.some((v) => {
            if (typeof v.index !== 'number') return false;
            const item = v.item as MangaPageSpreadItem | undefined;
            const idx = item?.primaryIndex ?? v.index;
            return idx === targetIndex;
          });
          if (!reachedTarget) {
            return;
          }
          colAlignPendingRef.current = null;
          if (colAlignTimerRef.current) {
            clearTimeout(colAlignTimerRef.current);
            colAlignTimerRef.current = null;
          }
          updateCurrentPage(pendingTargetPage);
          return;
        }

        const firstVisible = viewableItems[0];
        if (firstVisible && typeof firstVisible.index === 'number') {
          const item = firstVisible.item as MangaPageSpreadItem | undefined;
          const nextPage = (item?.primaryIndex ?? firstVisible.index) + 1;
          updateCurrentPage(nextPage);
        }
      },
    ).current;

    const handleHorizontalScroll = useCallback(
      (e: NativeSyntheticEvent<NativeScrollEvent>) => {
        if (readDirection !== ENUM_READ_DIRECTION.ROW || windowWidth <= 0) {
          verticalScrollOffsetRef.current = e.nativeEvent.contentOffset.y;
          return;
        }
        const offsetX = e.nativeEvent.contentOffset.x;
        const spreadIdx = Math.max(
          0,
          Math.min(spreadItems.length - 1, Math.round(offsetX / windowWidth)),
        );
        const targetItem = spreadItems[spreadIdx];
        if (targetItem) {
          updateCurrentPage(targetItem.primaryIndex + 1);
        }
      },
      [readDirection, spreadItems, updateCurrentPage, windowWidth],
    );

    const handleViewportTap = useCallback(
      (e: GestureResponderEvent) => {
        const now = Date.now();
        const x = e.nativeEvent.locationX ?? windowWidth * 0.5;

        if (now - lastTapTimeRef.current < 260) {
          lastTapTimeRef.current = 0;
          if (singleTapTimerRef.current) {
            clearTimeout(singleTapTimerRef.current);
            singleTapTimerRef.current = null;
          }
          cycleDoubleTapZoom();
          return;
        }

        lastTapTimeRef.current = now;
        if (singleTapTimerRef.current) {
          clearTimeout(singleTapTimerRef.current);
        }

        singleTapTimerRef.current = setTimeout(() => {
          singleTapTimerRef.current = null;
          if (readDirection === ENUM_READ_DIRECTION.ROW && zoomScale <= 1.01) {
            if (x < windowWidth * 0.28) {
              if (readRowDirection === ENUM_ROW_DIRECTION.R_TO_L) {
                goNext();
              } else {
                goPrev();
              }
              return;
            }
            if (x > windowWidth * 0.72) {
              if (readRowDirection === ENUM_ROW_DIRECTION.R_TO_L) {
                goPrev();
              } else {
                goNext();
              }
              return;
            }
          }
          toggleHud();
        }, 220);
      },
      [cycleDoubleTapZoom, goNext, goPrev, readDirection, readRowDirection, toggleHud, windowWidth, zoomScale],
    );

    const handleTouchStart = useCallback(
      (e: GestureResponderEvent) => {
        const dist = getTouchDistance(e.nativeEvent.touches);
        if (dist !== null) {
          pinchStartDistRef.current = dist;
          pinchStartZoomRef.current = zoomScale;
        }
      },
      [zoomScale],
    );

    const handleTouchMove = useCallback((e: GestureResponderEvent) => {
      if (pinchStartDistRef.current === null) return;
      const dist = getTouchDistance(e.nativeEvent.touches);
      if (dist !== null && pinchStartDistRef.current > 10) {
        const ratio = dist / pinchStartDistRef.current;
        const nextZoom = Math.max(
          MIN_ZOOM,
          Math.min(MAX_ZOOM, Math.round(pinchStartZoomRef.current * ratio * 100) / 100),
        );
        setZoomScale(nextZoom);
      }
    }, []);

    const handleTouchEnd = useCallback(() => {
      pinchStartDistRef.current = null;
    }, []);

    const renderPageImage = useCallback(
      (pageIndex: number, spreadItem: MangaPageSpreadItem) => {
        const state = picMap[pageIndex];
        const box = computeMangaImageBox({
          naturalWidth: state?.width || 0,
          naturalHeight: state?.height || 0,
          viewportWidth: windowWidth,
          viewportHeight: windowHeight,
          fitMode,
          zoomScale,
          isDoubleSpread: spreadItem.pageIndices.length > 1,
        });

        if (!state || state.status === 'loading') {
          return (
            <View
              key={`slot-${pageIndex}`}
              style={[
                styles.placeholderCard,
                {
                  width: box.width,
                  height:
                    readDirection === ENUM_READ_DIRECTION.ROW
                      ? Math.min(box.height, windowHeight)
                      : Math.min(box.height, Math.round(windowHeight * 0.9)),
                },
              ]}
            >
              <MyText style={styles.placeholderNumber}>{pageIndex + 1}</MyText>
              <ActivityIndicator size="small" color="#D1D5DB" style={{ marginTop: 12 }} />
              <MyText style={styles.placeholderSub}>加载第 {pageIndex + 1} 页...</MyText>
            </View>
          );
        }

        if (state.status === 'error' || !state.uri) {
          return (
            <View
              key={`slot-${pageIndex}`}
              style={[
                styles.placeholderCard,
                {
                  width: box.width,
                  height: Math.min(box.height, Math.round(windowHeight * 0.7)),
                },
              ]}
            >
              <MyText style={styles.placeholderNumber}>{pageIndex + 1}</MyText>
              <MyText style={styles.errorText}>{state.error || '图片加载失败'}</MyText>
              <TouchableOpacity
                onPress={() => startFetchForIndex(pageIndex, 'high', true)}
                style={styles.retryBtn}
              >
                <MyText style={{ color: '#FFFFFF', fontSize: 13, fontWeight: '600' }}>
                  点击重试
                </MyText>
              </TouchableOpacity>
            </View>
          );
        }

        const imageElement =
          Platform.OS === 'web' ? (
            <RNImage
              source={{ uri: state.uri }}
              resizeMode="contain"
              style={{
                width: box.width,
                height: box.height,
                backgroundColor: '#111111',
              }}
            />
          ) : (
            <ExpoImage
              source={{ uri: state.uri }}
              contentFit="contain"
              style={{
                width: box.width,
                height: box.height,
                backgroundColor: '#111111',
              }}
            />
          );

        if (zoomScale > 1.01) {
          return (
            <ScrollView
              key={`slot-${pageIndex}`}
              horizontal
              nestedScrollEnabled
              showsHorizontalScrollIndicator={false}
              style={{
                maxWidth: spreadItem.pageIndices.length > 1 ? Math.floor(windowWidth / 2) : windowWidth,
                maxHeight:
                  readDirection === ENUM_READ_DIRECTION.ROW ? windowHeight : undefined,
              }}
              contentContainerStyle={{ alignItems: 'center', justifyContent: 'center' }}
            >
              <ScrollView
                nestedScrollEnabled
                showsVerticalScrollIndicator={false}
                contentContainerStyle={{ alignItems: 'center', justifyContent: 'center' }}
              >
                {imageElement}
              </ScrollView>
            </ScrollView>
          );
        }

        return (
          <View key={`slot-${pageIndex}`} style={styles.imageSlot}>
            {imageElement}
          </View>
        );
      },
      [fitMode, picMap, readDirection, startFetchForIndex, windowHeight, windowWidth, zoomScale],
    );

    const renderSpreadItem = useCallback(
      ({ item }: { item: MangaPageSpreadItem }) => {
        const isHorizontal = readDirection === ENUM_READ_DIRECTION.ROW;
        const orderedIndices =
          item.pageIndices.length > 1 && readRowDirection === ENUM_ROW_DIRECTION.R_TO_L
            ? [...item.pageIndices].reverse()
            : item.pageIndices;

        return (
          <Pressable
            onPress={handleViewportTap}
            onTouchStart={handleTouchStart}
            onTouchMove={handleTouchMove}
            onTouchEnd={handleTouchEnd}
            style={[
              styles.spreadContainer,
              isHorizontal
                ? {
                    width: windowWidth,
                    height: windowHeight,
                    flexDirection: 'row',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: item.pageIndices.length > 1 ? 8 : 0,
                  }
                : {
                    width: windowWidth,
                    alignItems: 'center',
                    paddingVertical: 4,
                  },
            ]}
          >
            {orderedIndices.map((pageIdx) => renderPageImage(pageIdx, item))}
          </Pressable>
        );
      },
      [
        handleTouchEnd,
        handleTouchMove,
        handleTouchStart,
        handleViewportTap,
        readDirection,
        readRowDirection,
        renderPageImage,
        windowHeight,
        windowWidth,
      ],
    );

    const horizontalGetItemLayout = useCallback(
      (_: ArrayLike<MangaPageSpreadItem> | null | undefined, index: number) => ({
        length: windowWidth,
        offset: windowWidth * index,
        index,
      }),
      [windowWidth],
    );

    const modeLabel =
      readDirection === ENUM_READ_DIRECTION.COL
        ? '上下滚动'
        : readRowDirection === ENUM_ROW_DIRECTION.R_TO_L
          ? '从右至左'
          : '从左至右';

    const fitLabel =
      fitMode === 'width' ? '适应宽度' : fitMode === 'height' ? '适应高度' : '原始尺寸';

    const handleJumpSubmit = () => {
      const parsed = parseInt(jumpInput.trim(), 10);
      if (Number.isFinite(parsed) && parsed >= 1 && parsed <= totalPages) {
        setTocVisible(false);
        setJumpInput('');
        scrollToPageInternal(parsed, false);
      }
    };

    if (totalPages === 0) {
      return (
        <View style={styles.emptyRoot}>
          <MyText style={{ color: '#FFFFFF', fontSize: 15 }}>暂无漫画图片</MyText>
          {onBack ? (
            <TouchableOpacity
              onPress={onBack}
              style={[styles.hudBtn, { backgroundColor: theme.colors.primary, marginTop: 14 }]}
            >
              <MyText style={{ color: theme.colors.primaryText, fontWeight: '700' }}>返回</MyText>
            </TouchableOpacity>
          ) : null}
        </View>
      );
    }

    return (
      <View style={styles.root} testID="manga-reader-view">
        <FlatList
          ref={mainListRef}
          key={`list-${readDirection}-${isDoubleSpread ? '2p' : '1p'}`}
          data={spreadItems}
          keyExtractor={(item) => item.key}
          renderItem={renderSpreadItem}
          horizontal={readDirection === ENUM_READ_DIRECTION.ROW}
          pagingEnabled={readDirection === ENUM_READ_DIRECTION.ROW && zoomScale <= 1.01}
          scrollEnabled={zoomScale <= 1.01 || readDirection === ENUM_READ_DIRECTION.COL}
          getItemLayout={
            readDirection === ENUM_READ_DIRECTION.ROW ? horizontalGetItemLayout : undefined
          }
          initialScrollIndex={
            readDirection === ENUM_READ_DIRECTION.ROW ? currentSpreadIndex : undefined
          }
          onScroll={handleHorizontalScroll}
          onScrollBeginDrag={() => {
            colAlignPendingRef.current = null;
            if (colAlignTimerRef.current) {
              clearTimeout(colAlignTimerRef.current);
              colAlignTimerRef.current = null;
            }
          }}
          scrollEventThrottle={32}
          viewabilityConfig={
            readDirection === ENUM_READ_DIRECTION.COL ? viewabilityConfig : undefined
          }
          onViewableItemsChanged={
            readDirection === ENUM_READ_DIRECTION.COL ? onViewableItemsChanged : undefined
          }
          onScrollToIndexFailed={(info) => {
            setTimeout(() => {
              if (!mainListRef.current) return;
              if (readDirection === ENUM_READ_DIRECTION.ROW) {
                mainListRef.current.scrollToOffset({
                  offset: info.index * windowWidth,
                  animated: false,
                });
              } else {
                mainListRef.current.scrollToOffset({
                  offset: info.averageItemLength * info.index,
                  animated: false,
                });
                setTimeout(() => {
                  if (!mainListRef.current) return;
                  try {
                    mainListRef.current.scrollToIndex({
                      index: info.index,
                      animated: false,
                      viewPosition: 0,
                    });
                  } catch {
                    // Already scrolled via estimated offset
                  }
                }, 40);
              }
            }, 60);
          }}
          windowSize={5}
          initialNumToRender={
            readDirection === ENUM_READ_DIRECTION.COL
              ? Math.max(8, currentSpreadIndex + 4)
              : 3
          }
          maxToRenderPerBatch={3}
          showsHorizontalScrollIndicator={false}
          showsVerticalScrollIndicator={false}
        />

        {/* Quick-access corner HUD trigger so menu is always reachable */}
        {!hudVisible ? (
          <TouchableOpacity
            testID="manga-hud-toggle-pill"
            accessibilityLabel="打开菜单"
            onPress={() => setHudVisible(true)}
            style={styles.floatingMenuBtn}
          >
            <MyText style={{ color: '#FFFFFF', fontSize: 12, fontWeight: '600' }}>
              菜单 {currentPage}/{totalPages}
            </MyText>
          </TouchableOpacity>
        ) : null}

        {/* Top & Bottom Reader HUD */}
        {hudVisible ? (
          <>
            <View testID="manga-reader-hud-top" style={styles.hudTop}>
              <View style={styles.hudRow}>
                <View style={styles.hudLeft}>
                  {onBack ? (
                    <TouchableOpacity onPress={onBack} style={styles.hudChip}>
                      <MyText style={styles.hudChipText}>← 返回</MyText>
                    </TouchableOpacity>
                  ) : null}
                  <MyText numberOfLines={1} style={styles.hudTitle}>
                    {title || `漫画 #${id}`} ({currentPage}/{totalPages})
                  </MyText>
                </View>

                <View style={styles.hudControls}>
                  <TouchableOpacity onPress={handleCycleReadMode} style={styles.hudChip}>
                    <MyText style={styles.hudChipText}>{modeLabel}</MyText>
                  </TouchableOpacity>
                  {windowWidth >= DOUBLE_PAGE_MIN_WIDTH &&
                  readDirection === ENUM_READ_DIRECTION.ROW ? (
                    <TouchableOpacity
                      onPress={handleToggleDoublePage}
                      style={[
                        styles.hudChip,
                        doublePageEnabled ? { backgroundColor: theme.colors.primary } : null,
                      ]}
                    >
                      <MyText style={styles.hudChipText}>
                        {doublePageEnabled ? '双页 ✓' : '单页'}
                      </MyText>
                    </TouchableOpacity>
                  ) : null}
                  <TouchableOpacity onPress={handleCycleFitMode} style={styles.hudChip}>
                    <MyText style={styles.hudChipText}>{fitLabel}</MyText>
                  </TouchableOpacity>
                  <TouchableOpacity
                    testID="manga-toc-button"
                    onPress={() => setTocVisible(true)}
                    style={[styles.hudChip, { backgroundColor: theme.colors.primary }]}
                  >
                    <MyText style={styles.hudChipText}>页码目录</MyText>
                  </TouchableOpacity>
                  {onOpenComments ? (
                    <TouchableOpacity onPress={onOpenComments} style={styles.hudChip}>
                      <MyText style={styles.hudChipText}>评论</MyText>
                    </TouchableOpacity>
                  ) : null}
                  {Platform.OS === 'web' && getDesktopBridge()?.windowControls ? (
                    <TouchableOpacity onPress={handleToggleFullscreen} style={styles.hudChip}>
                      <MyText style={styles.hudChipText}>
                        {isFullscreen ? '退出全屏' : '全屏'}
                      </MyText>
                    </TouchableOpacity>
                  ) : null}
                </View>
              </View>
            </View>

            <View testID="manga-reader-hud-bottom" style={styles.hudBottom}>
              <View style={styles.hudRow}>
                <TouchableOpacity
                  disabled={currentPage <= 1}
                  onPress={goPrev}
                  style={[styles.hudChip, currentPage <= 1 ? styles.hudChipDisabled : null]}
                >
                  <MyText style={styles.hudChipText}>上一页</MyText>
                </TouchableOpacity>

                <View style={styles.zoomControls}>
                  <TouchableOpacity onPress={() => adjustZoom(-0.25)} style={styles.hudChip}>
                    <MyText style={styles.hudChipText}>－</MyText>
                  </TouchableOpacity>
                  <TouchableOpacity onPress={() => setZoomScale(1)} style={styles.hudChip}>
                    <MyText style={styles.hudChipText}>{Math.round(zoomScale * 100)}%</MyText>
                  </TouchableOpacity>
                  <TouchableOpacity onPress={() => adjustZoom(0.25)} style={styles.hudChip}>
                    <MyText style={styles.hudChipText}>＋</MyText>
                  </TouchableOpacity>
                </View>

                <TouchableOpacity
                  disabled={currentPage >= totalPages}
                  onPress={goNext}
                  style={[
                    styles.hudChip,
                    currentPage >= totalPages ? styles.hudChipDisabled : null,
                  ]}
                >
                  <MyText style={styles.hudChipText}>下一页</MyText>
                </TouchableOpacity>
              </View>

              {Platform.OS === 'web' ? (
                <MyText style={styles.shortcutHint}>
                  快捷键: ←/→ 翻页 · Space 下一页 · Ctrl+=/- 缩放 · T 页码目录 · M/Esc 菜单
                </MyText>
              ) : null}
            </View>
          </>
        ) : null}

        {/* Page Jump / TOC Drawer Modal (R4: positioned at readingPage - 1) */}
        <Modal
          visible={tocVisible}
          transparent
          animationType="fade"
          onRequestClose={() => setTocVisible(false)}
        >
          <View style={styles.tocBackdrop}>
            <Pressable style={styles.tocBackdropDismiss} onPress={() => setTocVisible(false)} />
            <View
              style={[
                styles.tocDrawer,
                {
                  backgroundColor: theme.colors.surface,
                  borderColor: theme.colors.border,
                },
              ]}
            >
              <View style={[styles.tocHeader, { borderBottomColor: theme.colors.divider }]}>
                <MyText style={{ fontSize: 16, fontWeight: '700', color: theme.colors.text }}>
                  页码目录 ({currentPage}/{totalPages})
                </MyText>
                <TouchableOpacity onPress={() => setTocVisible(false)}>
                  <MyText style={{ fontSize: 14, color: theme.colors.primary, fontWeight: '600' }}>
                    关闭
                  </MyText>
                </TouchableOpacity>
              </View>

              <View style={[styles.jumpRow, { borderBottomColor: theme.colors.divider }]}>
                <TextInput
                  value={jumpInput}
                  onChangeText={setJumpInput}
                  placeholder={`输入页码 1-${totalPages}`}
                  placeholderTextColor={theme.colors.textSecondary}
                  keyboardType="number-pad"
                  onSubmitEditing={handleJumpSubmit}
                  style={[
                    styles.jumpInput,
                    {
                      color: theme.colors.text,
                      backgroundColor: theme.colors.background,
                      borderColor: theme.colors.border,
                    },
                  ]}
                />
                <TouchableOpacity
                  onPress={handleJumpSubmit}
                  style={[styles.jumpBtn, { backgroundColor: theme.colors.primary }]}
                >
                  <MyText style={{ color: theme.colors.primaryText, fontWeight: '600' }}>
                    跳转
                  </MyText>
                </TouchableOpacity>
              </View>

              <FlatList
                ref={tocListRef}
                data={tocItems}
                keyExtractor={(item) => String(item.page)}
                initialNumToRender={Math.min(totalPages, Math.max(30, currentPage + 12))}
                maxToRenderPerBatch={30}
                windowSize={11}
                getItemLayout={(_, index) => ({
                  length: TOC_ITEM_HEIGHT,
                  offset: TOC_ITEM_HEIGHT * index,
                  index,
                })}
                onLayout={alignTocToCurrentPage}
                onScrollToIndexFailed={(info) => {
                  setTimeout(() => {
                    tocListRef.current?.scrollToOffset({
                      offset: Math.max(0, info.index * TOC_ITEM_HEIGHT - 120),
                      animated: false,
                    });
                  }, 40);
                }}
                renderItem={({ item }) => {
                  const isActive = item.page === currentPage;
                  const state = picMap[item.index];
                  const statusLabel =
                    state?.status === 'ready'
                      ? '已加载'
                      : state?.status === 'error'
                        ? '失败'
                        : state?.status === 'loading'
                          ? '加载中'
                          : '待加载';
                  return (
                    <TouchableOpacity
                      onPress={() => {
                        setTocVisible(false);
                        scrollToPageInternal(item.page, false);
                      }}
                      style={[
                        styles.tocRow,
                        {
                          height: TOC_ITEM_HEIGHT,
                          borderBottomColor: theme.colors.divider,
                          backgroundColor: isActive ? theme.colors.accentSoft : 'transparent',
                        },
                      ]}
                    >
                      <MyText
                        style={{
                          fontSize: 14,
                          fontWeight: isActive ? '700' : '500',
                          color: isActive ? theme.colors.primary : theme.colors.text,
                        }}
                      >
                        第 {item.page} 页{isActive ? ' (当前)' : ''}
                      </MyText>
                      <MyText style={{ fontSize: 12, color: theme.colors.textSecondary }}>
                        {statusLabel}
                      </MyText>
                    </TouchableOpacity>
                  );
                }}
              />
            </View>
          </View>
        </Modal>
      </View>
    );
  },
);

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: '#121212',
    position: 'relative',
  },
  emptyRoot: {
    flex: 1,
    backgroundColor: '#121212',
    alignItems: 'center',
    justifyContent: 'center',
  },
  spreadContainer: {
    backgroundColor: '#121212',
  },
  imageSlot: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  placeholderCard: {
    backgroundColor: '#1D1D1F',
    borderRadius: 6,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 16,
  },
  placeholderNumber: {
    color: '#9CA3AF',
    fontSize: 32,
    fontWeight: '700',
  },
  placeholderSub: {
    color: '#9CA3AF',
    fontSize: 12,
    marginTop: 8,
  },
  errorText: {
    color: '#F87171',
    fontSize: 13,
    marginTop: 10,
    textAlign: 'center',
  },
  retryBtn: {
    marginTop: 12,
    backgroundColor: '#374151',
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 6,
  },
  floatingMenuBtn: {
    position: 'absolute',
    left: 12,
    bottom: 14,
    zIndex: 998,
    backgroundColor: 'rgba(20, 20, 24, 0.72)',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.2)',
  },
  hudTop: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    zIndex: 1000,
    backgroundColor: 'rgba(18, 18, 22, 0.88)',
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255,255,255,0.12)',
  },
  hudBottom: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    zIndex: 1000,
    backgroundColor: 'rgba(18, 18, 22, 0.88)',
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderTopWidth: 1,
    borderTopColor: 'rgba(255,255,255,0.12)',
    gap: 6,
  },
  hudRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 8,
  },
  hudLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flexShrink: 1,
  },
  hudTitle: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '700',
    flexShrink: 1,
  },
  hudControls: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
  },
  zoomControls: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  hudChip: {
    backgroundColor: 'rgba(255,255,255,0.14)',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
  },
  hudChipDisabled: {
    opacity: 0.45,
  },
  hudChipText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '600',
  },
  hudBtn: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 8,
  },
  shortcutHint: {
    color: 'rgba(255,255,255,0.65)',
    fontSize: 11,
    textAlign: 'center',
  },
  tocBackdrop: {
    flex: 1,
    flexDirection: 'row',
    backgroundColor: 'rgba(0,0,0,0.5)',
  },
  tocBackdropDismiss: {
    flex: 1,
  },
  tocDrawer: {
    width: 300,
    maxWidth: '82%',
    height: '100%',
    borderLeftWidth: 1,
  },
  tocHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 14,
    borderBottomWidth: 1,
  },
  jumpRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderBottomWidth: 1,
  },
  jumpInput: {
    flex: 1,
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
    fontSize: 13,
  },
  jumpBtn: {
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 8,
  },
  tocRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
});

export default React.memo(MangaReaderView);

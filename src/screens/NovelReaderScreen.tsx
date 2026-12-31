import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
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
  useWindowDimensions,
} from 'react-native';
import { useIsFocused } from '@react-navigation/native';
import type { StackScreenProps } from '@react-navigation/stack';
import { StatusBar } from 'expo-status-bar';
import Toast from 'react-native-root-toast';
import { VolumeManager } from '../platform/volumeManager';
import { getDesktopBridge } from '../platform/desktopBridge';
import { useSnapshot } from 'valtio';
import MyText from '../components/MyText';
import NovelInlineImage from '../components/NovelInlineImage';
import NovelPagedTurnView, {
  type NovelPagedTurnViewHandle,
} from '../components/NovelPagedTurnView';
import { THEMES, getThemeById } from '../constants/themes';
import type {
  AppStackParamList,
  NovelBlock,
  NovelPagedSlice,
  NovelPost,
  NovelTocEntry,
  ParsedNovelThreadPage,
} from '../constants/types';
import {
  LOGIN_URL,
  buildFindPostUrl,
  buildNovelThreadUrl,
  getMobileThreadUrl,
} from '../constants/urls';
import { appStore } from '../store/appStore';
import {
  getNovelThreadPage,
  getNovelThreadPageByUrl,
  prefetchNovelThreadPage,
  saveNovelReadProgress,
  setScriptConversionMode,
  setThemeId,
  toggleThreadFavorite,
  updateNovelReaderConfig,
  webViewRedirectTo,
} from '../utils';
import {
  mergeAppendedNovelPage,
  mergePrependedNovelPage,
  resolveActiveScrollPage,
  shouldTriggerScrollAppend,
  shouldTriggerScrollPrefetch,
  type ScrollPageSegment,
} from '../utils/scrollWindow';
import { resolveActiveTocIndex } from '../utils/tocPosition';
import {
  SCRIPT_CONVERSION_OPTIONS,
  convertChinese,
  convertNovelPost,
  convertNovelTocEntries,
  getNextScriptConversionMode,
  getScriptConversionOption,
  resolveScriptConversionMode,
} from '../utils/chineseConverter';
import { getLatestOpPostFromPosts } from '../utils/favoriteService';
import {
  buildCompactOrdinals,
  buildFullOpTocEntries,
  computeOpPostOrdinal,
  extractFloorSnippet,
  filterAndOrderTocEntries,
  getSliceAnchor,
  paginateNovelBlocks,
  parseOpPostOrdinalQuery,
  resolveOpPostTarget,
  resolveSliceIndexByAnchor,
  resolveTocQuickJumpEntry,
  wrapTextToVisualLines,
  type IndexedTocEntry,
  type NovelSliceAnchor,
  type OpPostPaginationMeta,
} from '../utils/novelParser';

type NovelReaderProps = StackScreenProps<AppStackParamList, 'NovelReader'>;

type ActivePanel = 'none' | 'toc' | 'typography' | 'theme';
type TocTab = 'directory' | 'floors';

const PAGED_PADDING_TOP = 14;
const PAGED_PADDING_BOTTOM = 12;
const AUTO_OP_SCAN_MAX_PAGES = 20;
const OP_SCAN_CONCURRENCY = 3;
const FULL_OP_CACHE_TTL_MS = 10 * 60 * 1000;
const FULL_OP_CACHE_MAX_ITEMS = 20;
const TOC_ROW_HEIGHT = 54;
const MAX_SCROLL_WINDOW_PAGES = 8;

interface CachedFullOpToc {
  authorId: string;
  authorMaxPage: number;
  entries: NovelTocEntry[];
  exactTotal: number;
  ts: number;
}

const fullOpTocCache = new Map<string, CachedFullOpToc>();

function setCachedFullOpToc(tid: string, record: CachedFullOpToc): void {
  if (fullOpTocCache.has(tid)) {
    fullOpTocCache.delete(tid);
  }
  fullOpTocCache.set(tid, record);
  while (fullOpTocCache.size > FULL_OP_CACHE_MAX_ITEMS) {
    const oldestKey = fullOpTocCache.keys().next().value;
    if (!oldestKey) break;
    fullOpTocCache.delete(oldestKey);
  }
}

function formatClock(date: Date): string {
  const h = String(date.getHours()).padStart(2, '0');
  const m = String(date.getMinutes()).padStart(2, '0');
  return `${h}:${m}`;
}

const NovelReaderScreen: React.FC<NovelReaderProps> = ({ route, navigation }) => {
  const { tid, title: paramTitle, authorId: paramAuthorId, authorName: paramAuthorName, fid: paramFid } =
    route.params;

  const snap = useSnapshot(appStore);
  const theme = getThemeById(snap.config.themeId);
  const { colors } = theme;
  const readerConfig = snap.config.novelReader;
  const scriptConversion = resolveScriptConversionMode(snap.config.scriptConversion);
  const scriptConversionOption = getScriptConversionOption(scriptConversion);
  const isFocused = useIsFocused();
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();

  const isDesktopLayout = Platform.OS === 'web' || windowWidth >= 960;
  const isWideDesktop = windowWidth >= 960;
  const desktopMaxWidth = Math.max(560, Math.min(1040, readerConfig.desktopMaxWidth ?? 760));

  // Initialize from saved progress once on mount
  const initialSaved = useMemo(() => appStore.novelReadProgress[tid], [tid]);
  const [currentPage, setCurrentPage] = useState<number>(initialSaved?.page ?? 1);
  const [authorOnly, setAuthorOnly] = useState<boolean>(
    initialSaved?.authorOnly ?? snap.config.novelReader.authorOnly,
  );
  const [resolvedAuthorId, setResolvedAuthorId] = useState<string | undefined>(paramAuthorId);

  const [parsedPage, setParsedPage] = useState<ParsedNovelThreadPage | null>(null);
  const [scrollSegments, setScrollSegments] = useState<ScrollPageSegment[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [loadingMoreBottom, setLoadingMoreBottom] = useState<boolean>(false);
  const [loadingMoreTop, setLoadingMoreTop] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [hudVisible, setHudVisible] = useState<boolean>(false);
  const [activePanel, setActivePanel] = useState<ActivePanel>('none');
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);
  const [revealedSpoilers, setRevealedSpoilers] = useState<Record<string, boolean>>({});
  const [pagedSliceIndex, setPagedSliceIndex] = useState<number>(
    initialSaved?.pagedSliceIndex ?? 0,
  );
  const [clockText, setClockText] = useState<string>(() => formatClock(new Date()));
  const [pagedViewport, setPagedViewport] = useState<{ width: number; height: number }>(() => ({
    width: windowWidth,
    height: Math.max(320, windowHeight - 90),
  }));

  const [threadTocEntries, setThreadTocEntries] = useState<NovelTocEntry[]>([]);
  const [tocLoading, setTocLoading] = useState<boolean>(false);
  const [opMeta, setOpMeta] = useState<OpPostPaginationMeta | null>(null);
  const [opMetaLoading, setOpMetaLoading] = useState<boolean>(false);
  const [opOrdinalInput, setOpOrdinalInput] = useState<string>('');
  const [tocTab, setTocTab] = useState<TocTab>('floors');
  const [tocScrollActivePid, setTocScrollActivePid] = useState<string | null>(null);
  const [activeFloorLabel, setActiveFloorLabel] = useState<string | null>(null);
  const [showAllFloors, setShowAllFloors] = useState<boolean>(false);
  const [chapterQuery, setChapterQuery] = useState<string>('');
  const [tocDescending, setTocDescending] = useState<boolean>(false);

  const [fullOpTocEntries, setFullOpTocEntries] = useState<NovelTocEntry[]>([]);
  const [fullOpScanLoading, setFullOpScanLoading] = useState<boolean>(false);
  const [fullOpScanProgress, setFullOpScanProgress] = useState<{ done: number; total: number } | null>(null);
  const [fullOpScanComplete, setFullOpScanComplete] = useState<boolean>(false);
  const [fullOpScanTruncated, setFullOpScanTruncated] = useState<boolean>(false);
  const [fullOpScanFailed, setFullOpScanFailed] = useState<boolean>(false);
  const [opTocQuery, setOpTocQuery] = useState<string>('');
  const [opTocDescending, setOpTocDescending] = useState<boolean>(false);

  const scrollViewRef = useRef<ScrollView>(null);
  const pagedTurnRef = useRef<NovelPagedTurnViewHandle>(null);
  const tocListRef = useRef<FlatList<IndexedTocEntry>>(null);
  const fullOpListRef = useRef<FlatList<IndexedTocEntry>>(null);
  const fallbackFloorsListRef = useRef<FlatList<IndexedTocEntry>>(null);
  const opPagesMapRef = useRef<Map<number, ParsedNovelThreadPage>>(new Map());
  const opScanSeqRef = useRef<number>(0);
  const userInteractedTocRef = useRef<boolean>(false);
  const scrollMetricsRef = useRef<{ offsetY: number; contentHeight: number; layoutHeight: number }>({
    offsetY: 0,
    contentHeight: 0,
    layoutHeight: 0,
  });
  const pendingScrollRatioRef = useRef<number | null>(
    initialSaved ? initialSaved.scrollRatio : null,
  );
  const hasRestoredScrollRef = useRef<boolean>(false);
  const isDraggingRef = useRef<boolean>(false);
  const lastDragEndRef = useRef<number>(0);
  const pendingJumpPidRef = useRef<string | null>(null);
  const activeTidRef = useRef<string>(tid);
  activeTidRef.current = tid;
  const tocFetchedPage1Ref = useRef<boolean>(false);
  const opMetaFetchedRef = useRef<boolean>(false);
  const lastSeenOpRef = useRef<{
    pid?: string;
    postDate?: string;
    postTime?: number;
    maxPage?: number;
  }>({});
  const pendingJumpToLastSliceRef = useRef<boolean>(false);
  const pagedSliceIndexRef = useRef<number>(initialSaved?.pagedSliceIndex ?? 0);
  pagedSliceIndexRef.current = pagedSliceIndex;
  const pagedAnchorRef = useRef<{ pageKey: string; anchor: NovelSliceAnchor } | null>(null);
  const authorOnlyRef = useRef<boolean>(authorOnly);
  authorOnlyRef.current = authorOnly;
  const currentPageRef = useRef<number>(currentPage);
  currentPageRef.current = currentPage;
  const resolvedAuthorIdRef = useRef<string | undefined>(resolvedAuthorId);
  resolvedAuthorIdRef.current = resolvedAuthorId;
  const parsedPageRef = useRef<ParsedNovelThreadPage | null>(parsedPage);
  parsedPageRef.current = parsedPage;
  const scrollSegmentsRef = useRef<ScrollPageSegment[]>(scrollSegments);
  scrollSegmentsRef.current = scrollSegments;

  const postOffsetsRef = useRef<Record<string, number>>({});
  const postRelOffsetsRef = useRef<Record<string, { page: number; y: number }>>({});
  const pageOffsetsRef = useRef<Record<number, number>>({});
  const pageHeightsRef = useRef<Record<number, number>>({});
  const lastScrollYRef = useRef<number>(0);
  const appendingPageRef = useRef<number | null>(null);
  const prependingPageRef = useRef<number | null>(null);
  const prefetchedPagesRef = useRef<Set<number>>(new Set());
  const pendingScrollCompRef = useRef<{
    type: 'trimTop' | 'prependTop';
    baseScrollY: number;
    removedHeight: number;
    prevContentHeight: number;
  } | null>(null);
  const lastActiveScrollPidRef = useRef<string | null>(null);
  const requestSeqRef = useRef<number>(0);

  const isFavorited = useMemo(
    () => snap.favorites.some((item) => item.id === tid),
    [snap.favorites, tid],
  );

  // Sync fullscreen status on desktop
  useEffect(() => {
    const bridge = getDesktopBridge();
    if (bridge) {
      bridge.windowControls.isFullscreen().then(setIsFullscreen).catch(() => {});
    }
  }, []);

  // Clock ticker for unobtrusive status bar
  useEffect(() => {
    const timer = setInterval(() => {
      setClockText(formatClock(new Date()));
    }, 30000);
    return () => clearInterval(timer);
  }, []);

  const getPostScrollY = useCallback((pid: string): number | undefined => {
    const rel = postRelOffsetsRef.current[pid];
    if (rel) {
      const segY = pageOffsetsRef.current[rel.page];
      if (typeof segY === 'number') {
        return segY + rel.y;
      }
      return rel.y;
    }
    return postOffsetsRef.current[pid];
  }, []);

  const persistProgress = useCallback(
    (overrides?: {
      page?: number;
      authorOnly?: boolean;
      scrollRatio?: number;
      pagedSliceIndex?: number;
      chapterTitle?: string;
    }) => {
      if (!parsedPage && !overrides) {
        return;
      }
      const m = scrollMetricsRef.current;
      const activePg = overrides?.page ?? currentPageRef.current;
      const activePageY = pageOffsetsRef.current[activePg];
      const activePageH = pageHeightsRef.current[activePg];
      let computedRatio = 0;
      if (typeof activePageY === 'number' && typeof activePageH === 'number' && activePageH > 0) {
        computedRatio = Math.max(0, Math.min(1, (m.offsetY - activePageY) / Math.max(1, activePageH)));
      } else if (m.contentHeight > m.layoutHeight) {
        const scrollable = Math.max(1, m.contentHeight - m.layoutHeight);
        computedRatio = Math.max(0, Math.min(1, m.offsetY / scrollable));
      }
      const effectiveRatio =
        overrides?.scrollRatio ??
        (pendingScrollRatioRef.current !== null ? pendingScrollRatioRef.current : computedRatio);

      const activeChapter =
        overrides?.chapterTitle ??
        parsedPage?.posts.find((p) => p.chapterTitle)?.chapterTitle;

      saveNovelReadProgress(
        {
          tid,
          page: activePg,
          authorOnly: overrides?.authorOnly ?? authorOnly,
          scrollRatio: effectiveRatio,
          pagedSliceIndex: overrides?.pagedSliceIndex ?? pagedSliceIndexRef.current,
          chapterTitle: activeChapter,
          title: parsedPage?.title || paramTitle,
          authorName: parsedPage?.authorName || paramAuthorName,
          lastSeenAuthorPid: lastSeenOpRef.current.pid,
          lastSeenAuthorPostDate: lastSeenOpRef.current.postDate,
          lastSeenAuthorPostTime: lastSeenOpRef.current.postTime,
          lastSeenMaxPage: lastSeenOpRef.current.maxPage,
          updatedAt: Date.now(),
        },
        {
          fid: parsedPage?.fid || paramFid,
          sectionName: parsedPage?.sectionName,
          authorId: parsedPage?.authorId || resolvedAuthorId || paramAuthorId,
        },
      );
    },
    [
      tid,
      authorOnly,
      parsedPage,
      paramTitle,
      paramAuthorName,
      paramFid,
      resolvedAuthorId,
      paramAuthorId,
    ],
  );

  const updateOpMetaFromPage = useCallback((result: ParsedNovelThreadPage) => {
    if (!result.posts || result.posts.length === 0) return;
    if (!result.posts.every((p) => p.isOp !== false)) return;
    if (!result.authorId && result.maxPage > 1) return;
    setOpMeta((prev) => {
      if (result.maxPage === 1) {
        return {
          postsPerPage: result.posts.length,
          authorMaxPage: 1,
          exactTotalPosts: result.posts.length,
        };
      }
      if (result.currentPage < result.maxPage) {
        const sameGrid =
          prev &&
          prev.authorMaxPage === result.maxPage &&
          prev.postsPerPage === result.posts.length;
        return {
          postsPerPage: result.posts.length,
          authorMaxPage: result.maxPage,
          exactTotalPosts: sameGrid ? prev.exactTotalPosts : undefined,
        };
      }
      if (prev && prev.postsPerPage > 0) {
        return {
          postsPerPage: prev.postsPerPage,
          authorMaxPage: result.maxPage,
          exactTotalPosts: (result.maxPage - 1) * prev.postsPerPage + result.posts.length,
        };
      }
      return prev;
    });
  }, []);

  const applyLoadedPage = useCallback(
    (
      result: ParsedNovelThreadPage,
      effectiveAuthorOnly?: boolean,
      windowMode: 'reset' | 'append' | 'prepend' = 'reset',
    ) => {
      const isAuthorOnlyPage =
        typeof effectiveAuthorOnly === 'boolean' ? effectiveAuthorOnly : authorOnlyRef.current;

      if (windowMode === 'reset') {
        const nextSegs: ScrollPageSegment[] = [{ page: result.currentPage, parsed: result }];
        scrollSegmentsRef.current = nextSegs;
        setScrollSegments(nextSegs);
        setParsedPage(result);
        currentPageRef.current = result.currentPage;
        setCurrentPage(result.currentPage);
        setTocScrollActivePid(result.posts[0]?.pid ?? null);
        setActiveFloorLabel(result.posts[0]?.floorLabel ?? null);
      } else if (windowMode === 'append') {
        const prevSegs = scrollSegmentsRef.current;
        const { segments: nextSegs, trimmedTopCount } = mergeAppendedNovelPage(
          prevSegs,
          result,
          MAX_SCROLL_WINDOW_PAGES,
        );
        if (trimmedTopCount > 0) {
          const trimmedSegs = prevSegs.slice(0, trimmedTopCount);
          let removedHeight = 0;
          for (const s of trimmedSegs) {
            removedHeight += pageHeightsRef.current[s.page] || 0;
            delete pageOffsetsRef.current[s.page];
            delete pageHeightsRef.current[s.page];
            for (const p of s.parsed.posts) {
              delete postRelOffsetsRef.current[p.pid];
              delete postOffsetsRef.current[p.pid];
            }
          }
          pendingScrollCompRef.current = {
            type: 'trimTop',
            baseScrollY: lastScrollYRef.current,
            removedHeight,
            prevContentHeight: scrollMetricsRef.current.contentHeight,
          };
        }
        scrollSegmentsRef.current = nextSegs;
        setScrollSegments(nextSegs);
        // Keep parsedPage's maxPage synced if it grew
        setParsedPage((prev) =>
          prev && result.maxPage > prev.maxPage ? { ...prev, maxPage: result.maxPage } : prev || result,
        );
      } else if (windowMode === 'prepend') {
        const prevSegs = scrollSegmentsRef.current;
        const { segments: nextSegs, trimmedBottomCount } = mergePrependedNovelPage(
          prevSegs,
          result,
          MAX_SCROLL_WINDOW_PAGES,
        );
        if (trimmedBottomCount > 0) {
          const trimmedSegs = prevSegs.slice(prevSegs.length - trimmedBottomCount);
          for (const s of trimmedSegs) {
            delete pageOffsetsRef.current[s.page];
            delete pageHeightsRef.current[s.page];
            for (const p of s.parsed.posts) {
              delete postRelOffsetsRef.current[p.pid];
              delete postOffsetsRef.current[p.pid];
            }
          }
        }
        pendingScrollCompRef.current = {
          type: 'prependTop',
          baseScrollY: lastScrollYRef.current,
          removedHeight: 0,
          prevContentHeight: scrollMetricsRef.current.contentHeight,
        };
        scrollSegmentsRef.current = nextSegs;
        setScrollSegments(nextSegs);
      }

      if (result.authorId) {
        resolvedAuthorIdRef.current = result.authorId;
        setResolvedAuthorId(result.authorId);
      }
      if (typeof effectiveAuthorOnly === 'boolean') {
        authorOnlyRef.current = effectiveAuthorOnly;
        setAuthorOnly(effectiveAuthorOnly);
      }
      if (result.currentPage === 1) {
        tocFetchedPage1Ref.current = true;
      }
      if (result.tocEntries && result.tocEntries.length > 0) {
        setThreadTocEntries((prev) => (prev.length > 0 ? prev : result.tocEntries || []));
      }
      if (
        isAuthorOnlyPage &&
        result.posts.length > 0 &&
        result.posts.every((p) => p.isOp !== false) &&
        (Boolean(result.authorId) || result.maxPage === 1)
      ) {
        updateOpMetaFromPage(result);
      }
      const opPosts = result.posts.filter(
        (p) => p.isOp === true || (!result.authorId && result.currentPage === 1 && p === result.posts[0]),
      );
      const latestOp = getLatestOpPostFromPosts(opPosts);
      if (latestOp) {
        const prevPidNum =
          lastSeenOpRef.current.pid && /^\d+$/.test(lastSeenOpRef.current.pid)
            ? parseInt(lastSeenOpRef.current.pid, 10)
            : 0;
        const nextPidNum =
          latestOp.pid && /^\d+$/.test(latestOp.pid) ? parseInt(latestOp.pid, 10) : 0;
        lastSeenOpRef.current = {
          pid: nextPidNum > prevPidNum ? latestOp.pid : lastSeenOpRef.current.pid || latestOp.pid,
          postTime: Math.max(lastSeenOpRef.current.postTime || 0, latestOp.postTime || 0) || undefined,
          postDate:
            (latestOp.postTime || 0) >= (lastSeenOpRef.current.postTime || 0) && latestOp.postDate
              ? latestOp.postDate
              : lastSeenOpRef.current.postDate || latestOp.postDate,
          maxPage: Math.max(lastSeenOpRef.current.maxPage || 0, result.maxPage || 0) || undefined,
        };
      } else if (result.maxPage > 0) {
        lastSeenOpRef.current = {
          ...lastSeenOpRef.current,
          maxPage: Math.max(lastSeenOpRef.current.maxPage || 0, result.maxPage),
        };
      }
    },
    [updateOpMetaFromPage],
  );

  const resetScrollWindowInFlightState = useCallback(() => {
    appendingPageRef.current = null;
    prependingPageRef.current = null;
    prefetchedPagesRef.current.clear();
    pendingScrollCompRef.current = null;
    setLoadingMoreBottom(false);
    setLoadingMoreTop(false);
  }, []);

  const loadThreadPage = useCallback(
    async (
      targetPage: number,
      targetAuthorOnly: boolean,
      authorIdHint?: string,
      opts?: { skipCache?: boolean; resetPosition?: boolean },
    ) => {
      const seq = ++requestSeqRef.current;
      resetScrollWindowInFlightState();
      setLoading(true);
      setErrorMsg(null);
      postOffsetsRef.current = {};
      postRelOffsetsRef.current = {};
      pageOffsetsRef.current = {};
      pageHeightsRef.current = {};
      lastActiveScrollPidRef.current = null;
      setRevealedSpoilers({});
      hasRestoredScrollRef.current = false;

      if (opts?.resetPosition) {
        pendingScrollRatioRef.current = 0;
        scrollMetricsRef.current.offsetY = 0;
        lastScrollYRef.current = 0;
        pagedSliceIndexRef.current = 0;
        setPagedSliceIndex(0);
      }

      try {
        const result = await getNovelThreadPage(
          tid,
          targetPage,
          targetAuthorOnly,
          authorIdHint,
          Boolean(opts?.skipCache),
        );
        if (seq !== requestSeqRef.current) return;
        applyLoadedPage(result, targetAuthorOnly, 'reset');
      } catch (err) {
        if (seq !== requestSeqRef.current) return;
        const msg = err instanceof Error ? err.message : String(err || '正文加载失败');
        setErrorMsg(msg);
        if (parsedPageRef.current) {
          Toast.show(`加载失败：${msg}`, { position: 0 });
        }
      } finally {
        if (seq === requestSeqRef.current) {
          setLoading(false);
        }
      }
    },
    [tid, applyLoadedPage, resetScrollWindowInFlightState],
  );

  const appendNextScrollPage = useCallback(
    async (nextPage: number) => {
      if (appendingPageRef.current !== null || loading) return;
      const seq = requestSeqRef.current;
      const reqTid = activeTidRef.current;
      appendingPageRef.current = nextPage;
      const targetUrl = buildNovelThreadUrl(
        reqTid,
        nextPage,
        authorOnlyRef.current,
        resolvedAuthorIdRef.current,
      );
      const isCached = Boolean(appStore.urlRequestCache[targetUrl]);
      if (!isCached) {
        setLoadingMoreBottom(true);
      }
      try {
        const result = await getNovelThreadPage(
          reqTid,
          nextPage,
          authorOnlyRef.current,
          resolvedAuthorIdRef.current,
        );
        if (seq !== requestSeqRef.current || activeTidRef.current !== reqTid) return;
        applyLoadedPage(result, authorOnlyRef.current, 'append');
      } catch {
        // Silent; user can retry via scroll or footer button
      } finally {
        if (seq === requestSeqRef.current && appendingPageRef.current === nextPage) {
          appendingPageRef.current = null;
        }
        if (seq === requestSeqRef.current && activeTidRef.current === reqTid) {
          setLoadingMoreBottom(false);
        }
      }
    },
    [loading, applyLoadedPage],
  );

  const prependPrevScrollPage = useCallback(
    async (prevPage: number) => {
      if (prevPage < 1 || prependingPageRef.current !== null || loading) return;
      const seq = requestSeqRef.current;
      const reqTid = activeTidRef.current;
      prependingPageRef.current = prevPage;
      setLoadingMoreTop(true);
      try {
        const result = await getNovelThreadPage(
          reqTid,
          prevPage,
          authorOnlyRef.current,
          resolvedAuthorIdRef.current,
        );
        if (seq !== requestSeqRef.current || activeTidRef.current !== reqTid) return;
        applyLoadedPage(result, authorOnlyRef.current, 'prepend');
      } catch (err) {
        if (seq === requestSeqRef.current && activeTidRef.current === reqTid) {
          Toast.show(`加载上一页失败：${err instanceof Error ? err.message : '请重试'}`, {
            position: 0,
          });
        }
      } finally {
        if (seq === requestSeqRef.current && prependingPageRef.current === prevPage) {
          prependingPageRef.current = null;
        }
        if (seq === requestSeqRef.current && activeTidRef.current === reqTid) {
          setLoadingMoreTop(false);
        }
      }
    },
    [loading, applyLoadedPage],
  );

  // Initial load on mount (and reset per-thread refs if tid changes)
  useEffect(() => {
    requestSeqRef.current += 1;
    opScanSeqRef.current += 1;
    opPagesMapRef.current = new Map();
    userInteractedTocRef.current = false;
    setScrollSegments([]);
    scrollSegmentsRef.current = [];
    setThreadTocEntries([]);
    setTocLoading(false);
    setOpMeta(null);
    setOpMetaLoading(false);
    setOpOrdinalInput('');
    setTocScrollActivePid(null);
    setActiveFloorLabel(null);
    setShowAllFloors(false);
    setChapterQuery('');
    setTocDescending(false);
    setFullOpTocEntries([]);
    setFullOpScanLoading(false);
    setFullOpScanProgress(null);
    setFullOpScanComplete(false);
    setFullOpScanTruncated(false);
    setFullOpScanFailed(false);
    setOpTocQuery('');
    setOpTocDescending(false);
    tocFetchedPage1Ref.current = false;
    opMetaFetchedRef.current = false;
    lastActiveScrollPidRef.current = null;
    lastSeenOpRef.current = {};
    pendingJumpPidRef.current = null;
    const saved = appStore.novelReadProgress[tid];
    const startPage = saved?.page ?? 1;
    const startAuthorOnly = saved?.authorOnly ?? appStore.config.novelReader.authorOnly;
    loadThreadPage(startPage, startAuthorOnly, paramAuthorId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tid]);

  // Save progress on unmount
  const latestPersistRef = useRef(persistProgress);
  latestPersistRef.current = persistProgress;
  useEffect(() => {
    return () => {
      latestPersistRef.current();
    };
  }, []);

  const handleContentAreaLayout = useCallback(
    (e: { nativeEvent: { layout: { width: number; height: number } } }) => {
      const { width, height } = e.nativeEvent.layout;
      if (width <= 0 || height <= 0) return;
      setPagedViewport((prev) =>
        Math.abs(prev.width - width) >= 1 || Math.abs(prev.height - height) >= 1
          ? { width, height }
          : prev,
      );
    },
    [],
  );

  const displayPosts: NovelPost[] = useMemo(() => {
    if (!parsedPage || parsedPage.posts.length === 0) {
      return [];
    }
    return parsedPage.posts.map((post) => convertNovelPost(post, scriptConversion));
  }, [parsedPage, scriptConversion]);

  const scrollDisplaySegments = useMemo(() => {
    return scrollSegments.map((seg) => ({
      page: seg.page,
      parsed: seg.parsed,
      posts: seg.parsed.posts.map((post) => convertNovelPost(post, scriptConversion)),
    }));
  }, [scrollSegments, scriptConversion]);

  const effectiveViewportWidth = pagedViewport.width > 0 ? pagedViewport.width : windowWidth;
  const effectiveViewportHeight =
    pagedViewport.height > 0 ? pagedViewport.height : Math.max(320, windowHeight - 90);

  const isTwoPageSpread = Boolean(
    readerConfig.desktopTwoPage &&
      effectiveViewportWidth >= 1180 &&
      readerConfig.readMode === 'paged',
  );

  const pagedColumnWidth = useMemo(() => {
    if (isTwoPageSpread) {
      return Math.max(320, Math.min(desktopMaxWidth, Math.floor((effectiveViewportWidth - 88) / 2)));
    }
    if (isDesktopLayout) {
      return Math.min(effectiveViewportWidth, desktopMaxWidth);
    }
    return effectiveViewportWidth;
  }, [isTwoPageSpread, isDesktopLayout, effectiveViewportWidth, desktopMaxWidth]);

  const firstSliceHeaderHeight = useMemo(() => {
    if (readerConfig.readMode === 'scroll') {
      return 0;
    }
    const firstNonEmptyPost = displayPosts.find(
      (p) => p.blocks && p.blocks.length > 0,
    );
    const firstTitle =
      firstNonEmptyPost?.chapterTitle ||
      convertChinese(parsedPage?.title || paramTitle || `主题 ${tid}`, scriptConversion);
    const usableW = Math.max(160, pagedColumnWidth - readerConfig.horizontalPadding * 2);
    const lines = wrapTextToVisualLines(firstTitle, usableW, 13, 0, 1.06);
    const titleLines = Math.max(1, Math.min(2, lines.length));
    // titleLines * ~19 + gap(4) + metaLine(16) + paddingBottom(8) + marginBottom(12)
    return titleLines * 19 + 40;
  }, [
    readerConfig.readMode,
    displayPosts,
    parsedPage?.title,
    paramTitle,
    tid,
    scriptConversion,
    pagedColumnWidth,
    readerConfig.horizontalPadding,
  ]);

  const paginationLayout = useMemo(
    () => ({
      contentWidth: Math.max(160, pagedColumnWidth - readerConfig.horizontalPadding * 2),
      contentHeight: Math.max(
        200,
        effectiveViewportHeight - PAGED_PADDING_TOP - PAGED_PADDING_BOTTOM,
      ),
      fontSize: readerConfig.fontSize,
      lineHeight: readerConfig.lineHeight,
      paragraphSpacing: readerConfig.paragraphSpacing,
      firstLineIndent: readerConfig.firstLineIndent,
      firstSliceHeaderHeight,
    }),
    [
      pagedColumnWidth,
      effectiveViewportHeight,
      readerConfig.horizontalPadding,
      readerConfig.fontSize,
      readerConfig.lineHeight,
      readerConfig.paragraphSpacing,
      readerConfig.firstLineIndent,
      firstSliceHeaderHeight,
    ],
  );

  // R3: Skip paginateNovelBlocks completely in scroll mode
  const slices: NovelPagedSlice[] = useMemo(() => {
    if (readerConfig.readMode === 'scroll' || displayPosts.length === 0) {
      return [];
    }
    return paginateNovelBlocks(displayPosts, { layout: paginationLayout });
  }, [readerConfig.readMode, displayPosts, paginationLayout]);

  // Clamp pagedSliceIndex, jump to pending pid / last slice after parsedPage loads, and persist progress
  useEffect(() => {
    if (!parsedPage) {
      return;
    }

    const maxIdx = Math.max(0, slices.length - 1);
    const curPageKey = `${tid}-${parsedPage.currentPage}-${authorOnlyRef.current}`;
    let resolvedIdx: number;
    const jumpPid = pendingJumpPidRef.current;

    if (jumpPid && readerConfig.readMode === 'paged') {
      const targetSliceIdx = slices.findIndex(
        (s) => s.postPid === jumpPid || Boolean(s.postPids?.includes(jumpPid)),
      );
      pendingJumpPidRef.current = null;
      if (targetSliceIdx >= 0) {
        resolvedIdx = targetSliceIdx;
      } else {
        resolvedIdx = 0;
      }
      pagedSliceIndexRef.current = resolvedIdx;
      setPagedSliceIndex(resolvedIdx);
      const nextAnchor = getSliceAnchor(slices, resolvedIdx);
      pagedAnchorRef.current = nextAnchor ? { pageKey: curPageKey, anchor: nextAnchor } : null;
    } else if (pendingJumpToLastSliceRef.current) {
      pendingJumpToLastSliceRef.current = false;
      resolvedIdx = isTwoPageSpread && maxIdx % 2 === 1 ? Math.max(0, maxIdx - 1) : maxIdx;
      pagedSliceIndexRef.current = resolvedIdx;
      setPagedSliceIndex(resolvedIdx);
      const nextAnchor = getSliceAnchor(slices, resolvedIdx);
      pagedAnchorRef.current = nextAnchor ? { pageKey: curPageKey, anchor: nextAnchor } : null;
    } else if (
      readerConfig.readMode === 'paged' &&
      pagedAnchorRef.current?.pageKey === curPageKey &&
      slices.length > 0
    ) {
      // Re-anchor to the same character offset when typography/padding/script/viewport changes
      resolvedIdx = resolveSliceIndexByAnchor(slices, pagedAnchorRef.current.anchor);
      if (resolvedIdx !== pagedSliceIndexRef.current) {
        pagedSliceIndexRef.current = resolvedIdx;
        setPagedSliceIndex(resolvedIdx);
      }
    } else {
      resolvedIdx = Math.max(0, Math.min(pagedSliceIndexRef.current, maxIdx));
      if (resolvedIdx !== pagedSliceIndexRef.current) {
        pagedSliceIndexRef.current = resolvedIdx;
        setPagedSliceIndex(resolvedIdx);
      }
      if (readerConfig.readMode === 'paged' && slices.length > 0) {
        const nextAnchor = getSliceAnchor(slices, resolvedIdx);
        pagedAnchorRef.current = nextAnchor ? { pageKey: curPageKey, anchor: nextAnchor } : null;
      } else if (pagedAnchorRef.current?.pageKey !== curPageKey) {
        pagedAnchorRef.current = null;
      }
    }

    if (jumpPid && readerConfig.readMode === 'scroll') {
      const measuredY = getPostScrollY(jumpPid);
      if (typeof measuredY === 'number') {
        pendingJumpPidRef.current = null;
        scrollViewRef.current?.scrollTo({ y: measuredY, animated: true });
      }
    }

    const m = scrollMetricsRef.current;
    const activePg = parsedPage.currentPage;
    const activePageY = pageOffsetsRef.current[activePg];
    const activePageH = pageHeightsRef.current[activePg];
    let computedRatio = 0;
    if (typeof activePageY === 'number' && typeof activePageH === 'number' && activePageH > 0) {
      computedRatio = Math.max(0, Math.min(1, (m.offsetY - activePageY) / Math.max(1, activePageH)));
    } else if (m.contentHeight > m.layoutHeight) {
      const scrollable = Math.max(1, m.contentHeight - m.layoutHeight);
      computedRatio = Math.max(0, Math.min(1, m.offsetY / scrollable));
    }
    const scrollRatioToSave =
      pendingScrollRatioRef.current !== null ? pendingScrollRatioRef.current : computedRatio;

    const activePostPid = slices[resolvedIdx]?.postPid;
    const activeChapter =
      (activePostPid
        ? parsedPage.posts.find((p) => p.pid === activePostPid)?.chapterTitle
        : undefined) ??
      parsedPage.posts.find((p) => p.chapterTitle)?.chapterTitle;

    saveNovelReadProgress(
      {
        tid,
        page: parsedPage.currentPage,
        authorOnly: authorOnlyRef.current,
        scrollRatio: scrollRatioToSave,
        pagedSliceIndex: resolvedIdx,
        chapterTitle: activeChapter,
        title: parsedPage.title || paramTitle,
        authorName: parsedPage.authorName || paramAuthorName,
        lastSeenAuthorPid: lastSeenOpRef.current.pid,
        lastSeenAuthorPostDate: lastSeenOpRef.current.postDate,
        lastSeenAuthorPostTime: lastSeenOpRef.current.postTime,
        lastSeenMaxPage: lastSeenOpRef.current.maxPage,
        updatedAt: Date.now(),
      },
      {
        fid: parsedPage.fid || paramFid,
        sectionName: parsedPage.sectionName,
        authorId: parsedPage.authorId || resolvedAuthorId || paramAuthorId,
      },
    );
  }, [
    slices,
    parsedPage,
    readerConfig.readMode,
    isTwoPageSpread,
    tid,
    paramTitle,
    paramAuthorName,
    paramFid,
    resolvedAuthorId,
    paramAuthorId,
    getPostScrollY,
  ]);

  // Fallback scroll compensation if top trim happened with measured height and onContentSizeChange didn't run
  useLayoutEffect(() => {
    const comp = pendingScrollCompRef.current;
    if (!comp || comp.type !== 'trimTop' || comp.removedHeight <= 0) {
      return;
    }
    const rafId =
      typeof requestAnimationFrame === 'function'
        ? requestAnimationFrame(() => {
            if (pendingScrollCompRef.current === comp) {
              pendingScrollCompRef.current = null;
              const nextY = Math.max(0, comp.baseScrollY - comp.removedHeight);
              lastScrollYRef.current = nextY;
              scrollMetricsRef.current.offsetY = nextY;
              scrollViewRef.current?.scrollTo({ y: nextY, animated: false });
            }
          })
        : null;
    return () => {
      if (rafId !== null && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(rafId);
      }
    };
  }, [scrollSegments]);

  // Restore scroll position once after content renders (never fight user dragging or image loads)
  const tryRestoreScroll = useCallback(() => {
    if (readerConfig.readMode !== 'scroll' || loading || hasRestoredScrollRef.current) return;
    if (pendingJumpPidRef.current) return;
    const targetRatio = pendingScrollRatioRef.current;
    if (targetRatio === null || targetRatio <= 0) {
      pendingScrollRatioRef.current = null;
      hasRestoredScrollRef.current = true;
      return;
    }
    const { contentHeight, layoutHeight } = scrollMetricsRef.current;
    if (contentHeight > layoutHeight && layoutHeight > 0) {
      const targetY = Math.round(targetRatio * (contentHeight - layoutHeight));
      hasRestoredScrollRef.current = true;
      pendingScrollRatioRef.current = null;
      lastScrollYRef.current = targetY;
      scrollViewRef.current?.scrollTo({ y: targetY, animated: false });
    }
  }, [readerConfig.readMode, loading]);

  const handleContentSizeChange = useCallback(
    (_w: number, h: number) => {
      scrollMetricsRef.current.contentHeight = h;
      const comp = pendingScrollCompRef.current;
      if (comp) {
        pendingScrollCompRef.current = null;
        if (comp.type === 'trimTop') {
          const delta =
            comp.removedHeight > 0
              ? comp.removedHeight
              : Math.max(0, comp.prevContentHeight - h);
          if (delta > 0) {
            const nextY = Math.max(0, comp.baseScrollY - delta);
            lastScrollYRef.current = nextY;
            scrollMetricsRef.current.offsetY = nextY;
            scrollViewRef.current?.scrollTo({ y: nextY, animated: false });
          }
        } else if (comp.type === 'prependTop') {
          const addedHeight = Math.max(0, h - comp.prevContentHeight);
          if (addedHeight > 0) {
            const nextY = comp.baseScrollY + addedHeight;
            lastScrollYRef.current = nextY;
            scrollMetricsRef.current.offsetY = nextY;
            scrollViewRef.current?.scrollTo({ y: nextY, animated: false });
          }
        }
      }
      tryRestoreScroll();
    },
    [tryRestoreScroll],
  );

  const handleScrollViewLayout = useCallback(
    (e: { nativeEvent: { layout: { height: number } } }) => {
      scrollMetricsRef.current.layoutHeight = e.nativeEvent.layout.height;
      tryRestoreScroll();
    },
    [tryRestoreScroll],
  );

  const handleScrollBeginDrag = useCallback(() => {
    isDraggingRef.current = true;
    hasRestoredScrollRef.current = true;
    pendingScrollRatioRef.current = null;
    pendingJumpPidRef.current = null;
  }, []);

  const handleScroll = useCallback(
    (e: NativeSyntheticEvent<NativeScrollEvent>) => {
      const { contentOffset, contentSize, layoutMeasurement } = e.nativeEvent;
      const metrics = {
        offsetY: contentOffset.y,
        contentHeight: contentSize.height,
        layoutHeight: layoutMeasurement.height,
      };
      scrollMetricsRef.current = metrics;
      lastScrollYRef.current = contentOffset.y;

      if (readerConfig.readMode !== 'scroll') {
        return;
      }

      const segs = scrollSegmentsRef.current;
      if (segs.length === 0) {
        return;
      }

      const pageOffsets = segs.map((s) => ({
        page: s.page,
        y: pageOffsetsRef.current[s.page] ?? 0,
      }));
      const activePage = resolveActiveScrollPage(pageOffsets, contentOffset.y, 120);
      const activeSeg = segs.find((s) => s.page === activePage) || segs[0];

      if (activePage !== currentPageRef.current) {
        currentPageRef.current = activePage;
        setCurrentPage(activePage);
        if (activeSeg) {
          setParsedPage(activeSeg.parsed);
        }
      }

      const probeY = contentOffset.y + 120;
      let candidatePid: string | null = null;
      let candidateFloor: string | null = null;
      for (const seg of segs) {
        const segY = pageOffsetsRef.current[seg.page] ?? 0;
        for (const p of seg.parsed.posts) {
          const rel = postRelOffsetsRef.current[p.pid];
          const absY = rel ? segY + rel.y : segY;
          if (absY <= probeY || !candidatePid) {
            candidatePid = p.pid;
            candidateFloor = p.floorLabel;
          }
        }
      }
      if (candidatePid && candidatePid !== lastActiveScrollPidRef.current) {
        lastActiveScrollPidRef.current = candidatePid;
        setTocScrollActivePid(candidatePid);
        setActiveFloorLabel(candidateFloor);
      }

      const lastLoadedPage = segs[segs.length - 1].page;
      const knownMaxPage = Math.max(
        parsedPageRef.current?.maxPage || 1,
        ...segs.map((s) => s.parsed.maxPage || 1),
      );

      if (lastLoadedPage < knownMaxPage) {
        const nextPage = lastLoadedPage + 1;
        if (
          shouldTriggerScrollPrefetch(metrics, 1200) &&
          !prefetchedPagesRef.current.has(nextPage)
        ) {
          prefetchedPagesRef.current.add(nextPage);
          prefetchNovelThreadPage(
            activeTidRef.current,
            nextPage,
            authorOnlyRef.current,
            resolvedAuthorIdRef.current,
          );
        }
        if (
          shouldTriggerScrollAppend(metrics, 450) &&
          appendingPageRef.current === null
        ) {
          appendNextScrollPage(nextPage);
        }
      }
    },
    [readerConfig.readMode, appendNextScrollPage],
  );

  const handleScrollEnd = useCallback(() => {
    isDraggingRef.current = false;
    lastDragEndRef.current = Date.now();
    persistProgress();
  }, [persistProgress]);

  const handleScrollContentTap = useCallback(() => {
    if (isDraggingRef.current || Date.now() - lastDragEndRef.current < 160) {
      return;
    }
    setHudVisible((prev) => !prev);
  }, []);

  const goToForumPage = useCallback(
    (targetPage: number, opts?: { jumpToLastSlice?: boolean; preserveJumpPid?: boolean }) => {
      const maxP = parsedPage?.maxPage || 1;
      const clamped = Math.max(1, Math.min(maxP, targetPage));
      if (!opts?.preserveJumpPid) {
        pendingJumpPidRef.current = null;
      }
      pendingJumpToLastSliceRef.current = Boolean(opts?.jumpToLastSlice);
      pendingScrollRatioRef.current = 0;
      scrollMetricsRef.current.offsetY = 0;
      lastScrollYRef.current = 0;
      if (!opts?.jumpToLastSlice) {
        pagedSliceIndexRef.current = 0;
        setPagedSliceIndex(0);
      }
      pagedAnchorRef.current = null;
      scrollViewRef.current?.scrollTo({ y: 0, animated: false });
      loadThreadPage(clamped, authorOnly, resolvedAuthorId, { resetPosition: !opts?.jumpToLastSlice });
    },
    [parsedPage?.maxPage, authorOnly, resolvedAuthorId, loadThreadPage],
  );

  const handleToggleAuthorOnly = useCallback(() => {
    const next = !authorOnly;
    authorOnlyRef.current = next;
    setAuthorOnly(next);
    setCurrentPage(1);
    currentPageRef.current = 1;
    pagedSliceIndexRef.current = 0;
    setPagedSliceIndex(0);
    pagedAnchorRef.current = null;
    pendingJumpPidRef.current = null;
    pendingJumpToLastSliceRef.current = false;
    pendingScrollRatioRef.current = 0;
    scrollMetricsRef.current.offsetY = 0;
    lastScrollYRef.current = 0;
    scrollViewRef.current?.scrollTo({ y: 0, animated: false });
    saveNovelReadProgress({
      tid,
      page: 1,
      authorOnly: next,
      scrollRatio: 0,
      pagedSliceIndex: 0,
      title: parsedPage?.title || paramTitle,
      authorName: parsedPage?.authorName || paramAuthorName,
      updatedAt: Date.now(),
    });
    loadThreadPage(1, next, resolvedAuthorId, { resetPosition: true });
    Toast.show(next ? '已切换：只看作者' : '已切换：查看全部回复', { position: 0 });
  }, [authorOnly, tid, parsedPage, paramTitle, paramAuthorName, resolvedAuthorId, loadThreadPage]);

  const handleToggleFavorite = useCallback(() => {
    toggleThreadFavorite({
      id: tid,
      title: parsedPage?.title || paramTitle || `主题 ${tid}`,
      author: resolvedAuthorId || paramAuthorId || '',
      authorName: parsedPage?.authorName || paramAuthorName || '匿名',
      fid: parsedPage?.fid || paramFid,
      contentType: 'novel',
    }).then((res) => {
      Toast.show(res.isFavorited ? '已收藏' : '已取消收藏', { position: 0 });
    });
  }, [tid, parsedPage, paramTitle, resolvedAuthorId, paramAuthorId, paramAuthorName, paramFid]);

  const handlePrevPaged = useCallback((): boolean => {
    if (loading) return false;
    const step = isTwoPageSpread ? 2 : 1;
    const curIdx = pagedSliceIndexRef.current;
    if (curIdx > 0) {
      const nextIdx = Math.max(0, curIdx - step);
      pagedSliceIndexRef.current = nextIdx;
      setPagedSliceIndex(nextIdx);
      const nextAnchor = getSliceAnchor(slices, nextIdx);
      const curPageKey = `${tid}-${parsedPage?.currentPage ?? currentPage}-${authorOnlyRef.current}`;
      pagedAnchorRef.current = nextAnchor ? { pageKey: curPageKey, anchor: nextAnchor } : null;
      const nextPid = slices[nextIdx]?.postPid;
      const rawChapter = nextPid
        ? parsedPage?.posts.find((p) => p.pid === nextPid)?.chapterTitle
        : undefined;
      persistProgress({ pagedSliceIndex: nextIdx, chapterTitle: rawChapter });
      return true;
    } else if (currentPage > 1) {
      goToForumPage(currentPage - 1, { jumpToLastSlice: true });
      return true;
    } else {
      Toast.show('已经是第一页了', { position: 0 });
      return false;
    }
  }, [loading, isTwoPageSpread, tid, currentPage, slices, parsedPage?.currentPage, parsedPage?.posts, persistProgress, goToForumPage]);

  const handleNextPaged = useCallback((): boolean => {
    if (loading) return false;
    const step = isTwoPageSpread ? 2 : 1;
    const maxP = parsedPage?.maxPage || 1;
    const curIdx = pagedSliceIndexRef.current;
    if (curIdx + step < slices.length) {
      const nextIdx = curIdx + step;
      pagedSliceIndexRef.current = nextIdx;
      setPagedSliceIndex(nextIdx);
      const nextAnchor = getSliceAnchor(slices, nextIdx);
      const curPageKey = `${tid}-${parsedPage?.currentPage ?? currentPage}-${authorOnlyRef.current}`;
      pagedAnchorRef.current = nextAnchor ? { pageKey: curPageKey, anchor: nextAnchor } : null;
      const nextPid = slices[nextIdx]?.postPid;
      const rawChapter = nextPid
        ? parsedPage?.posts.find((p) => p.pid === nextPid)?.chapterTitle
        : undefined;
      persistProgress({ pagedSliceIndex: nextIdx, chapterTitle: rawChapter });
      return true;
    } else if (currentPage < maxP) {
      goToForumPage(currentPage + 1);
      return true;
    } else {
      Toast.show('已经是最后一页了', { position: 0 });
      return false;
    }
  }, [loading, isTwoPageSpread, tid, slices, currentPage, parsedPage?.currentPage, parsedPage?.maxPage, parsedPage?.posts, persistProgress, goToForumPage]);

  const handleVolumePrev = useCallback(() => {
    if (readerConfig.readMode === 'paged') {
      if (pagedTurnRef.current) {
        pagedTurnRef.current.turnPrev();
      } else {
        handlePrevPaged();
      }
      return;
    }
    const { offsetY, layoutHeight } = scrollMetricsRef.current;
    if (offsetY <= 10) {
      const firstPage = scrollSegmentsRef.current[0]?.page ?? currentPage;
      if (firstPage > 1) {
        prependPrevScrollPage(firstPage - 1);
      } else {
        Toast.show('已经在顶部', { position: 0 });
      }
    } else {
      const nextY = Math.max(0, offsetY - Math.max(200, layoutHeight * 0.8));
      scrollViewRef.current?.scrollTo({ y: nextY, animated: true });
    }
  }, [readerConfig.readMode, handlePrevPaged, currentPage, prependPrevScrollPage]);

  const handleVolumeNext = useCallback(() => {
    if (readerConfig.readMode === 'paged') {
      if (pagedTurnRef.current) {
        pagedTurnRef.current.turnNext();
      } else {
        handleNextPaged();
      }
      return;
    }
    const { offsetY, contentHeight, layoutHeight } = scrollMetricsRef.current;
    const maxY = Math.max(0, contentHeight - layoutHeight);
    if (offsetY >= maxY - 10) {
      const lastPage = scrollSegmentsRef.current[scrollSegmentsRef.current.length - 1]?.page ?? currentPage;
      if (lastPage < (parsedPage?.maxPage || 1)) {
        appendNextScrollPage(lastPage + 1);
      } else {
        Toast.show('已到本页末尾', { position: 0 });
      }
    } else {
      const nextY = Math.min(maxY, offsetY + Math.max(200, layoutHeight * 0.8));
      scrollViewRef.current?.scrollTo({ y: nextY, animated: true });
    }
  }, [readerConfig.readMode, handleNextPaged, currentPage, parsedPage?.maxPage, appendNextScrollPage]);

  const volumePrevRef = useRef(handleVolumePrev);
  const volumeNextRef = useRef(handleVolumeNext);
  volumePrevRef.current = handleVolumePrev;
  volumeNextRef.current = handleVolumeNext;

  // Volume key paging when volPaging is enabled and screen is focused (native only)
  useEffect(() => {
    if (Platform.OS === 'web' || !snap.config.volPaging || !isFocused) {
      return;
    }
    let subscription: { remove: () => void } | undefined;
    try {
      VolumeManager.activateKeyListener();
      subscription = VolumeManager.addVolumeListener((result) => {
        if (result.press === 'up') {
          volumePrevRef.current();
        } else if (result.press === 'down') {
          volumeNextRef.current();
        }
      });
    } catch {
      // Ignore on unsupported web/simulator platforms
    }
    return () => {
      try {
        VolumeManager.inactivateKeyListener();
      } catch {
        // Ignore cleanup errors
      }
      subscription?.remove();
    };
  }, [snap.config.volPaging, isFocused]);

  const handleToggleFullscreen = useCallback(async () => {
    const bridge = getDesktopBridge();
    if (bridge) {
      try {
        const next = await bridge.windowControls.toggleFullscreen();
        setIsFullscreen(Boolean(next));
        return;
      } catch {
        // Fallback below
      }
    }
    if (Platform.OS === 'web' && typeof document !== 'undefined') {
      try {
        if (!document.fullscreenElement) {
          await document.documentElement?.requestFullscreen?.();
          setIsFullscreen(true);
        } else {
          await document.exitFullscreen?.();
          setIsFullscreen(false);
        }
      } catch {
        // Ignore fullscreen rejection
      }
    }
  }, []);

  const toggleSpoiler = useCallback((key: string) => {
    setRevealedSpoilers((prev) => ({ ...prev, [key]: !prev[key] }));
  }, []);

  const renderBlock = useCallback(
    (
      block: NovelBlock,
      key: string,
      opts?: { isFirstInSlice?: boolean; isLastInSlice?: boolean },
    ) => {
      const lineHeightPx = Math.round(readerConfig.fontSize * readerConfig.lineHeight);
      const isFirst = Boolean(opts?.isFirstInSlice);
      const isLast = Boolean(opts?.isLastInSlice);
      const bottomGap = isLast ? 0 : readerConfig.paragraphSpacing;

      switch (block.type) {
        case 'heading':
          return (
            <MyText
              key={key}
              selectable
              style={{
                fontSize: readerConfig.fontSize + 4,
                lineHeight: Math.round((readerConfig.fontSize + 4) * 1.45),
                fontWeight: '700',
                color: colors.readerText,
                marginTop: isFirst ? 0 : readerConfig.paragraphSpacing,
                marginBottom: isLast ? 0 : Math.round(readerConfig.paragraphSpacing * 0.75),
              }}
            >
              {block.text}
            </MyText>
          );

        case 'paragraph': {
          const textContent =
            readerConfig.firstLineIndent && !block.continued
              ? `\u3000\u3000${block.text}`
              : block.text;
          return (
            <MyText
              key={key}
              selectable
              style={{
                fontSize: readerConfig.fontSize,
                lineHeight: lineHeightPx,
                color: colors.readerText,
                marginBottom: bottomGap,
              }}
            >
              {textContent}
            </MyText>
          );
        }

        case 'quote':
          return (
            <View
              key={key}
              style={[
                styles.quoteBlock,
                {
                  backgroundColor: colors.surface,
                  borderLeftColor: colors.primary,
                  marginBottom: bottomGap,
                },
              ]}
            >
              <MyText
                selectable
                style={{
                  fontSize: Math.max(13, readerConfig.fontSize - 1),
                  lineHeight: Math.round(Math.max(13, readerConfig.fontSize - 1) * readerConfig.lineHeight),
                  color: colors.readerTextMuted,
                }}
              >
                {block.text}
              </MyText>
            </View>
          );

        case 'spoiler': {
          const revealed = Boolean(revealedSpoilers[key]);
          return (
            <TouchableOpacity
              key={key}
              activeOpacity={0.8}
              onPress={() => toggleSpoiler(key)}
              style={[
                styles.spoilerBlock,
                {
                  backgroundColor: revealed ? colors.surface : colors.surfaceAlt,
                  borderColor: colors.border,
                  marginBottom: bottomGap,
                },
              ]}
            >
              <MyText
                style={{
                  fontSize: 12,
                  fontWeight: '700',
                  color: colors.primary,
                  marginBottom: revealed ? 6 : 0,
                }}
              >
                {revealed ? '▼ 折叠内容（点击收起）' : '▶ 剧透 / 折叠内容（点击展开）'}
              </MyText>
              {revealed ? (
                <MyText
                  selectable
                  style={{
                    fontSize: readerConfig.fontSize,
                    lineHeight: lineHeightPx,
                    color: colors.readerText,
                  }}
                >
                  {block.text}
                </MyText>
              ) : null}
            </TouchableOpacity>
          );
        }

        case 'image': {
          const colTargetWidth = isDesktopLayout
            ? Math.min(effectiveViewportWidth, isTwoPageSpread ? pagedColumnWidth : desktopMaxWidth)
            : effectiveViewportWidth;
          const effectiveImgPad = isDesktopLayout
            ? Math.max(
                readerConfig.horizontalPadding,
                Math.round((windowWidth - (colTargetWidth - readerConfig.horizontalPadding * 2)) / 2),
              )
            : readerConfig.horizontalPadding;
          return (
            <NovelInlineImage
              key={key}
              url={block.url}
              horizontalPadding={effectiveImgPad}
            />
          );
        }

        case 'divider': {
          const sepVert = Math.max(6, Math.round(readerConfig.paragraphSpacing * 0.5));
          if (block.label) {
            return (
              <View
                key={key}
                style={[
                  styles.postSeparatorRow,
                  {
                    marginTop: isFirst ? 0 : sepVert,
                    marginBottom: isLast ? 0 : sepVert,
                  },
                ]}
              >
                <View style={[styles.postSeparatorLine, { backgroundColor: colors.divider }]} />
                <MyText
                  numberOfLines={1}
                  style={{
                    fontSize: 11,
                    color: colors.readerTextMuted,
                    marginHorizontal: 8,
                    maxWidth: '72%',
                  }}
                >
                  {block.label}
                </MyText>
                <View style={[styles.postSeparatorLine, { backgroundColor: colors.divider }]} />
              </View>
            );
          }
          return (
            <View
              key={key}
              style={{
                height: 1,
                backgroundColor: colors.divider,
                marginTop: isFirst ? 0 : readerConfig.paragraphSpacing,
                marginBottom: isLast ? 0 : readerConfig.paragraphSpacing,
              }}
            />
          );
        }

        default:
          return null;
      }
    },
    [
      readerConfig,
      colors,
      revealedSpoilers,
      toggleSpoiler,
      isDesktopLayout,
      effectiveViewportWidth,
      isTwoPageSpread,
      pagedColumnWidth,
      desktopMaxWidth,
      windowWidth,
    ],
  );

  const handleCycleScriptConversion = useCallback(() => {
    const nextMode = getNextScriptConversionMode(scriptConversion);
    setScriptConversionMode(nextMode);
    const opt = getScriptConversionOption(nextMode);
    Toast.show(`已切换为：${opt.label}`, { position: 0 });
  }, [scriptConversion]);

  const handleOpenToc = useCallback(() => {
    const hasExplicitToc = threadTocEntries.length > 0;
    const curMaxPage = parsedPage?.maxPage || 1;
    const curPostsLen = parsedPage?.posts.length || 0;
    if (readerConfig.readMode === 'scroll') {
      const segs = scrollSegmentsRef.current;
      let activePid = lastActiveScrollPidRef.current;
      let activeFloor: string | null = null;
      if (!activePid && segs.length > 0) {
        const threshold = scrollMetricsRef.current.offsetY + 120;
        let candidatePid: string | null = null;
        let candidateFloor: string | null = null;
        for (const seg of segs) {
          for (const p of seg.parsed.posts) {
            const y = getPostScrollY(p.pid);
            if ((typeof y === 'number' && y <= threshold) || !candidatePid) {
              candidatePid = p.pid;
              candidateFloor = p.floorLabel;
            }
          }
        }
        activePid = candidatePid || segs[0].parsed.posts[0]?.pid || null;
        activeFloor = candidateFloor || segs[0].parsed.posts[0]?.floorLabel || null;
      } else if (activePid && segs.length > 0) {
        for (const seg of segs) {
          const matched = seg.parsed.posts.find((p) => p.pid === activePid);
          if (matched) {
            activeFloor = matched.floorLabel;
            break;
          }
        }
      }
      setTocScrollActivePid(activePid);
      if (activeFloor) {
        setActiveFloorLabel(activeFloor);
      }
    } else {
      setTocScrollActivePid(null);
    }
    setTocTab(hasExplicitToc ? 'directory' : 'floors');
    setChapterQuery('');
    setOpTocQuery('');
    setOpOrdinalInput('');
    userInteractedTocRef.current = false;
    setActivePanel('toc');

    const applyPage1OpMeta = (p1: ParsedNovelThreadPage) => {
      if (p1.posts.length === 0 || !p1.posts.every((p) => p.isOp !== false)) return;
      if (!p1.authorId && p1.maxPage > 1) return;
      if (p1.maxPage === 1) {
        setOpMeta({
          postsPerPage: p1.posts.length,
          authorMaxPage: 1,
          exactTotalPosts: p1.posts.length,
        });
      } else if (authorOnlyRef.current && currentPage === p1.maxPage && curPostsLen > 0) {
        setOpMeta({
          postsPerPage: p1.posts.length,
          authorMaxPage: p1.maxPage,
          exactTotalPosts: (p1.maxPage - 1) * p1.posts.length + curPostsLen,
        });
      } else {
        setOpMeta({
          postsPerPage: p1.posts.length,
          authorMaxPage: p1.maxPage,
        });
      }
    };

    // Case 1: Entered directly on page > 1 — lazily fetch page 1 once (discover TOC + OP pagination meta)
    if (!hasExplicitToc && currentPage > 1 && !tocFetchedPage1Ref.current && !tocLoading) {
      const reqTid = tid;
      tocFetchedPage1Ref.current = true;
      setTocLoading(true);
      if (resolvedAuthorId) {
        const shouldSetOpMeta = !opMeta;
        if (shouldSetOpMeta) {
          opMetaFetchedRef.current = true;
          setOpMetaLoading(true);
        }
        getNovelThreadPage(tid, 1, true, resolvedAuthorId)
          .then(async (page1) => {
            if (activeTidRef.current !== reqTid) return;
            if (page1.posts.length === 0 && !page1.accessDeniedReason) {
              // Fallback if resolvedAuthorId was stale/poisoned
              const fallbackP1 = await getNovelThreadPage(reqTid, 1, false);
              if (activeTidRef.current !== reqTid) return;
              if (fallbackP1.authorId) {
                setResolvedAuthorId(fallbackP1.authorId);
              }
              if (fallbackP1.tocEntries && fallbackP1.tocEntries.length > 0) {
                setThreadTocEntries(fallbackP1.tocEntries);
                setTocTab('directory');
              }
              if (shouldSetOpMeta && fallbackP1.authorId) {
                const opP1 = await getNovelThreadPage(reqTid, 1, true, fallbackP1.authorId);
                if (activeTidRef.current !== reqTid) return;
                applyPage1OpMeta(opP1);
              }
              return;
            }
            if (page1.tocEntries && page1.tocEntries.length > 0) {
              setThreadTocEntries(page1.tocEntries);
              setTocTab('directory');
            }
            if (shouldSetOpMeta) {
              applyPage1OpMeta(page1);
            }
          })
          .catch(() => {
            if (activeTidRef.current !== reqTid) return;
            tocFetchedPage1Ref.current = false;
            if (shouldSetOpMeta) {
              opMetaFetchedRef.current = false;
            }
          })
          .finally(() => {
            if (activeTidRef.current !== reqTid) return;
            setTocLoading(false);
            if (shouldSetOpMeta) {
              setOpMetaLoading(false);
            }
          });
      } else {
        getNovelThreadPage(tid, 1, false, resolvedAuthorId)
          .then(async (page1) => {
            if (activeTidRef.current !== reqTid) return;
            if (page1.authorId && !resolvedAuthorId) {
              setResolvedAuthorId(page1.authorId);
            }
            if (page1.tocEntries && page1.tocEntries.length > 0) {
              setThreadTocEntries(page1.tocEntries);
              setTocTab('directory');
            }
            const opUid = resolvedAuthorId || page1.authorId;
            if (opUid && !opMeta && !opMetaFetchedRef.current && (page1.maxPage > 1 || !authorOnlyRef.current)) {
              opMetaFetchedRef.current = true;
              setOpMetaLoading(true);
              try {
                const opP1 = await getNovelThreadPage(tid, 1, true, opUid);
                if (activeTidRef.current !== reqTid) return;
                applyPage1OpMeta(opP1);
              } catch {
                if (activeTidRef.current === reqTid) {
                  opMetaFetchedRef.current = false;
                }
              } finally {
                if (activeTidRef.current === reqTid) {
                  setOpMetaLoading(false);
                }
              }
            }
          })
          .catch(() => {
            if (activeTidRef.current !== reqTid) return;
            tocFetchedPage1Ref.current = false;
          })
          .finally(() => {
            if (activeTidRef.current === reqTid) {
              setTocLoading(false);
            }
          });
      }
      return;
    }

    // Case 2: On page 1 (or TOC already checked) in all-replies mode — fetch authorOnly page 1 once for OP count
    if (!opMeta && resolvedAuthorId && !opMetaFetchedRef.current && !opMetaLoading && (curMaxPage > 1 || !authorOnlyRef.current)) {
      const reqTid = tid;
      opMetaFetchedRef.current = true;
      setOpMetaLoading(true);
      getNovelThreadPage(tid, 1, true, resolvedAuthorId)
        .then((opP1) => {
          if (activeTidRef.current !== reqTid) return;
          applyPage1OpMeta(opP1);
        })
        .catch(() => {
          if (activeTidRef.current !== reqTid) return;
          opMetaFetchedRef.current = false;
        })
        .finally(() => {
          if (activeTidRef.current === reqTid) {
            setOpMetaLoading(false);
          }
        });
    }
  }, [
    threadTocEntries.length,
    parsedPage,
    readerConfig.readMode,
    currentPage,
    tocLoading,
    opMeta,
    opMetaLoading,
    tid,
    resolvedAuthorId,
    getPostScrollY,
  ]);

  const handleJumpToPost = useCallback(
    (post: NovelPost, postIdx: number) => {
      if (!isWideDesktop) {
        setActivePanel('none');
      }
      setHudVisible(false);

      if (readerConfig.readMode === 'paged') {
        const targetSliceIdx = slices.findIndex(
          (s) => s.postPid === post.pid || Boolean(s.postPids?.includes(post.pid)),
        );
        if (targetSliceIdx >= 0) {
          const snappedIdx =
            isTwoPageSpread && targetSliceIdx % 2 === 1 ? targetSliceIdx - 1 : targetSliceIdx;
          pagedSliceIndexRef.current = snappedIdx;
          setPagedSliceIndex(snappedIdx);
          const nextAnchor = getSliceAnchor(slices, snappedIdx);
          const curPageKey = `${tid}-${parsedPage?.currentPage ?? currentPage}-${authorOnlyRef.current}`;
          pagedAnchorRef.current = nextAnchor ? { pageKey: curPageKey, anchor: nextAnchor } : null;
          const rawChapter = parsedPage?.posts.find((p) => p.pid === post.pid)?.chapterTitle;
          persistProgress({
            pagedSliceIndex: snappedIdx,
            chapterTitle: rawChapter,
          });
        }
        return;
      }

      lastActiveScrollPidRef.current = post.pid;
      setTocScrollActivePid(post.pid);
      setActiveFloorLabel(post.floorLabel || null);
      const y = getPostScrollY(post.pid);
      if (typeof y === 'number') {
        scrollViewRef.current?.scrollTo({ y, animated: true });
      } else if (postIdx === 0) {
        scrollViewRef.current?.scrollTo({ y: 0, animated: true });
      }
    },
    [
      isWideDesktop,
      readerConfig.readMode,
      isTwoPageSpread,
      tid,
      currentPage,
      slices,
      parsedPage?.currentPage,
      parsedPage?.posts,
      persistProgress,
      getPostScrollY,
    ],
  );

  const handleSelectTocEntry = useCallback(
    async (entry: NovelTocEntry) => {
      if (!isWideDesktop) {
        setActivePanel('none');
      }
      setHudVisible(false);

      // Case 1: Target pid is already in the currently rendered page / scroll window
      if (entry.pid) {
        if (readerConfig.readMode === 'scroll') {
          for (const seg of scrollSegmentsRef.current) {
            const localIdx = seg.parsed.posts.findIndex((p) => p.pid === entry.pid);
            if (localIdx >= 0) {
              setParsedPage(seg.parsed);
              currentPageRef.current = seg.page;
              setCurrentPage(seg.page);
              handleJumpToPost(seg.parsed.posts[localIdx], localIdx);
              return;
            }
          }
        } else if (parsedPage) {
          const localIdx = parsedPage.posts.findIndex((p) => p.pid === entry.pid);
          if (localIdx >= 0) {
            handleJumpToPost(parsedPage.posts[localIdx], localIdx);
            return;
          }
        }
      }

      // Case 1.5: Full-OP directory entry on another page — stay in authorOnly mode directly
      if (entry.source === 'op-floor' && entry.page && resolvedAuthorId) {
        const targetPage = entry.page;
        pendingJumpPidRef.current = entry.pid || null;
        pendingJumpToLastSliceRef.current = false;
        pendingScrollRatioRef.current = 0;
        scrollMetricsRef.current.offsetY = 0;
        lastScrollYRef.current = 0;
        pagedAnchorRef.current = null;
        if (!authorOnlyRef.current) {
          authorOnlyRef.current = true;
          setAuthorOnly(true);
          Toast.show('已切换「只看作者」并跳转至目标楼层', { position: 0 });
        }
        scrollViewRef.current?.scrollTo({ y: 0, animated: false });
        loadThreadPage(targetPage, true, resolvedAuthorId, { resetPosition: true });
        return;
      }

      // Case 2: Text-only TOC entry with a floor number on current page
      if (entry.source === 'text' && entry.floorNumber && parsedPage) {
        const targetLabel = `${entry.floorNumber}#`;
        const localIdx = parsedPage.posts.findIndex((p) => p.floorLabel === targetLabel);
        if (localIdx >= 0 && (!entry.page || entry.page === parsedPage.currentPage)) {
          handleJumpToPost(parsedPage.posts[localIdx], localIdx);
          return;
        }
        if (!entry.page) {
          Toast.show(`未在当前页找到 ${targetLabel}，可尝试翻页或使用楼主发帖直达`, { position: 0 });
          return;
        }
      }

      // Case 3: Cross-page explicit TOC link with pid or targetUrl (use findpost or exact URL)
      const jumpUrl = entry.targetUrl || (entry.pid ? buildFindPostUrl(tid, entry.pid) : '');
      if (jumpUrl) {
        const seq = ++requestSeqRef.current;
        resetScrollWindowInFlightState();
        setLoading(true);
        setErrorMsg(null);
        postOffsetsRef.current = {};
        postRelOffsetsRef.current = {};
        pageOffsetsRef.current = {};
        pageHeightsRef.current = {};
        setRevealedSpoilers({});
        hasRestoredScrollRef.current = false;
        pendingScrollRatioRef.current = 0;
        pendingJumpPidRef.current = entry.pid || null;

        try {
          const result = await getNovelThreadPageByUrl(jumpUrl, tid, {
            authorOnly: false,
            expectedAuthorId: resolvedAuthorId,
            fallbackPage: entry.page || 1,
          });
          if (seq !== requestSeqRef.current) return;

          const keepAuthorOnly =
            authorOnlyRef.current &&
            (result.maxPage === 1 || Boolean(entry.isAuthorOnlyUrl));
          if (keepAuthorOnly && result.authorId) {
            const filteredPosts = result.posts.filter((p) => p.authorId === result.authorId);
            const targetPresentInFiltered =
              !entry.pid || filteredPosts.some((p) => p.pid === entry.pid);
            applyLoadedPage(
              targetPresentInFiltered ? { ...result, posts: filteredPosts } : result,
              targetPresentInFiltered,
            );
          } else {
            if (authorOnlyRef.current) {
              Toast.show('已跳转至目标楼层（当前显示全部以确保楼层对应）', { position: 0 });
            }
            applyLoadedPage(result, false);
          }
        } catch (err) {
          if (seq !== requestSeqRef.current) return;
          pendingJumpPidRef.current = null;
          Toast.show(
            `跳转失败：${err instanceof Error ? err.message : '请稍后重试'}`,
            { position: 0 },
          );
        } finally {
          if (seq === requestSeqRef.current) {
            setLoading(false);
          }
        }
        return;
      }

      // Case 4: Entry only specifies a page number
      if (entry.page) {
        pendingJumpPidRef.current = entry.pid || null;
        goToForumPage(entry.page, { preserveJumpPid: Boolean(entry.pid) });
        return;
      }

      // Case 5: Plain-text entry without resolvable floor/page target
      Toast.show('该目录项缺少可跳转楼层或页码，请手动翻页查找', { position: 0 });
    },
    [
      isWideDesktop,
      readerConfig.readMode,
      parsedPage,
      handleJumpToPost,
      tid,
      resolvedAuthorId,
      applyLoadedPage,
      goToForumPage,
      loadThreadPage,
      resetScrollWindowInFlightState,
    ],
  );

  const scanFullOpDirectory = useCallback(
    async (opts?: { force?: boolean; expandAll?: boolean }) => {
      const reqTid = tid;
      const opUid = resolvedAuthorId || parsedPage?.authorId;
      if (!opUid) {
        return;
      }

      if (!opts?.force && !opts?.expandAll) {
        const cached = fullOpTocCache.get(reqTid);
        if (
          cached &&
          cached.authorId === opUid &&
          Date.now() - cached.ts < FULL_OP_CACHE_TTL_MS &&
          cached.entries.length > 0
        ) {
          setFullOpTocEntries(cached.entries);
          setFullOpScanComplete(true);
          setFullOpScanTruncated(false);
          setFullOpScanFailed(false);
          setFullOpScanProgress({ done: cached.authorMaxPage, total: cached.authorMaxPage });
          setOpMeta((prev) => ({
            postsPerPage: prev?.postsPerPage || 20,
            authorMaxPage: cached.authorMaxPage,
            exactTotalPosts: cached.exactTotal,
          }));
          return;
        }
      }

      const seq = ++opScanSeqRef.current;
      setFullOpScanLoading(true);
      setFullOpScanFailed(false);

      const pagesMap = opts?.force ? new Map<number, ParsedNovelThreadPage>() : new Map(opPagesMapRef.current);
      if (
        !opts?.force &&
        authorOnlyRef.current &&
        parsedPage &&
        parsedPage.posts.length > 0 &&
        parsedPage.posts.every((p) => p.isOp !== false)
      ) {
        pagesMap.set(parsedPage.currentPage, parsedPage);
      }

      try {
        let page1 = pagesMap.get(1);
        if (!page1) {
          page1 = await getNovelThreadPage(reqTid, 1, true, opUid, Boolean(opts?.force));
          if (activeTidRef.current !== reqTid || opScanSeqRef.current !== seq) return;
          if (page1.posts.length === 0 || !page1.posts.every((p) => p.isOp !== false)) {
            setFullOpScanFailed(true);
            return;
          }
          pagesMap.set(1, page1);
        }

        const totalPages = Math.max(1, page1.maxPage || 1);
        const ppp = Math.max(1, page1.posts.length);
        const targetMaxPage = opts?.expandAll
          ? totalPages
          : Math.min(totalPages, AUTO_OP_SCAN_MAX_PAGES);

        opPagesMapRef.current = new Map(pagesMap);
        const initialEntries = buildFullOpTocEntries(Array.from(pagesMap.values()));
        setFullOpTocEntries(initialEntries);
        setFullOpScanProgress({
          done: Array.from(pagesMap.keys()).filter((p) => p <= totalPages).length,
          total: totalPages,
        });

        const missing: number[] = [];
        for (let p = 1; p <= targetMaxPage; p += 1) {
          if (!pagesMap.has(p)) {
            missing.push(p);
          }
        }

        let failedCount = 0;
        let cursor = 0;
        const worker = async () => {
          while (cursor < missing.length) {
            const pageNum = missing[cursor];
            cursor += 1;
            try {
              const res = await getNovelThreadPage(reqTid, pageNum, true, opUid, Boolean(opts?.force));
              if (activeTidRef.current !== reqTid || opScanSeqRef.current !== seq) return;
              if (res.posts.length > 0 && res.posts.every((p) => p.isOp !== false)) {
                pagesMap.set(pageNum, res);
                opPagesMapRef.current = new Map(pagesMap);
                const merged = buildFullOpTocEntries(Array.from(pagesMap.values()));
                setFullOpTocEntries(merged);
                setFullOpScanProgress({
                  done: Array.from(pagesMap.keys()).filter((p) => p <= totalPages).length,
                  total: totalPages,
                });
              }
            } catch {
              failedCount += 1;
            }
          }
        };

        await Promise.all(
          Array.from({ length: Math.min(OP_SCAN_CONCURRENCY, Math.max(1, missing.length)) }, () =>
            worker(),
          ),
        );
        if (activeTidRef.current !== reqTid || opScanSeqRef.current !== seq) return;

        const finalEntries = buildFullOpTocEntries(Array.from(pagesMap.values()));
        setFullOpTocEntries(finalEntries);
        const doneCount = Array.from(pagesMap.keys()).filter((p) => p <= totalPages).length;
        setFullOpScanProgress({ done: doneCount, total: totalPages });

        const allDone = doneCount >= totalPages && failedCount === 0;
        const truncated = targetMaxPage < totalPages;
        setFullOpScanComplete(allDone);
        setFullOpScanTruncated(truncated);
        setFullOpScanFailed(failedCount > 0 && !allDone);

        if (allDone && finalEntries.length > 0) {
          setOpMeta({
            postsPerPage: ppp,
            authorMaxPage: totalPages,
            exactTotalPosts: finalEntries.length,
          });
          setCachedFullOpToc(reqTid, {
            authorId: opUid,
            authorMaxPage: totalPages,
            entries: finalEntries,
            exactTotal: finalEntries.length,
            ts: Date.now(),
          });
        } else {
          setOpMeta((prev) => ({
            postsPerPage: prev?.postsPerPage || ppp,
            authorMaxPage: Math.max(prev?.authorMaxPage || 1, totalPages),
            exactTotalPosts: prev?.exactTotalPosts,
          }));
        }
      } catch {
        if (activeTidRef.current === reqTid && opScanSeqRef.current === seq) {
          setFullOpScanFailed(true);
        }
      } finally {
        if (activeTidRef.current === reqTid && opScanSeqRef.current === seq) {
          setFullOpScanLoading(false);
        }
      }
    },
    [tid, resolvedAuthorId, parsedPage],
  );

  // Auto-scan full-thread OP directory when opening the floors tab (e.g. no-TOC threads)
  useEffect(() => {
    if (
      activePanel === 'toc' &&
      tocTab === 'floors' &&
      !showAllFloors &&
      resolvedAuthorId &&
      !fullOpScanComplete &&
      !fullOpScanLoading &&
      !fullOpScanFailed &&
      !fullOpScanTruncated
    ) {
      scanFullOpDirectory();
    }
  }, [
    activePanel,
    tocTab,
    showAllFloors,
    resolvedAuthorId,
    fullOpScanComplete,
    fullOpScanLoading,
    fullOpScanFailed,
    fullOpScanTruncated,
    scanFullOpDirectory,
  ]);

  const ensureOpMeta = useCallback(async (): Promise<OpPostPaginationMeta | null> => {
    const reqTid = tid;
    if (opMeta && opMeta.postsPerPage > 0) {
      return opMeta;
    }
    if (
      authorOnlyRef.current &&
      parsedPage &&
      parsedPage.posts.length > 0 &&
      parsedPage.posts.every((p) => p.isOp !== false)
    ) {
      if (parsedPage.maxPage === 1) {
        const localMeta: OpPostPaginationMeta = {
          postsPerPage: parsedPage.posts.length,
          authorMaxPage: 1,
          exactTotalPosts: parsedPage.posts.length,
        };
        setOpMeta(localMeta);
        return localMeta;
      }
      if (parsedPage.currentPage < parsedPage.maxPage) {
        const localMeta: OpPostPaginationMeta = {
          postsPerPage: parsedPage.posts.length,
          authorMaxPage: parsedPage.maxPage,
        };
        setOpMeta(localMeta);
        return localMeta;
      }
    }
    if (!resolvedAuthorId) {
      return null;
    }
    setOpMetaLoading(true);
    try {
      const opP1 = await getNovelThreadPage(reqTid, 1, true, resolvedAuthorId);
      if (activeTidRef.current !== reqTid) return null;
      if (opP1.posts.length === 0 || !opP1.posts.every((p) => p.isOp !== false)) {
        return null;
      }
      const nextMeta: OpPostPaginationMeta =
        opP1.maxPage === 1
          ? {
              postsPerPage: opP1.posts.length,
              authorMaxPage: 1,
              exactTotalPosts: opP1.posts.length,
            }
          : {
              postsPerPage: opP1.posts.length,
              authorMaxPage: opP1.maxPage,
              exactTotalPosts:
                authorOnlyRef.current && parsedPage && parsedPage.currentPage === opP1.maxPage
                  ? (opP1.maxPage - 1) * opP1.posts.length + parsedPage.posts.length
                  : undefined,
            };
      setOpMeta(nextMeta);
      return nextMeta;
    } catch {
      return null;
    } finally {
      if (activeTidRef.current === reqTid) {
        setOpMetaLoading(false);
      }
    }
  }, [opMeta, parsedPage, resolvedAuthorId, tid]);

  const handleJumpToOpOrdinal = useCallback(
    async (rawOrdinal: number) => {
      const reqTid = tid;
      const meta = await ensureOpMeta();
      if (activeTidRef.current !== reqTid) return;
      if (!meta) {
        Toast.show('暂无法确定楼主发帖数，请先开启「只看作者」或翻至第 1 页', { position: 0 });
        return;
      }
      const target = resolveOpPostTarget(rawOrdinal, meta);
      if (!target) {
        Toast.show('请输入有效的发帖序号（从 1 开始）', { position: 0 });
        return;
      }

      setActivePanel('none');
      setHudVisible(false);

      // Fast path: already viewing target authorOnly page
      if (authorOnlyRef.current && parsedPage && parsedPage.currentPage === target.page) {
        const clampedIdx = Math.max(0, Math.min(target.indexInPage, parsedPage.posts.length - 1));
        const targetPost = parsedPage.posts[clampedIdx];
        if (!targetPost) {
          Toast.show('当前页暂无楼主楼层', { position: 0 });
          return;
        }
        const actualOrdinal = computeOpPostOrdinal(parsedPage.currentPage, clampedIdx, meta.postsPerPage);
        handleJumpToPost(targetPost, clampedIdx);
        if (target.clamped || clampedIdx < target.indexInPage) {
          Toast.show(`楼主共 ${actualOrdinal} 次发帖，已定位至最后一次`, { position: 0 });
        }
        return;
      }

      const seq = ++requestSeqRef.current;
      resetScrollWindowInFlightState();
      setLoading(true);
      setErrorMsg(null);
      try {
        const result = await getNovelThreadPage(reqTid, target.page, true, resolvedAuthorId);
        if (seq !== requestSeqRef.current || activeTidRef.current !== reqTid) return;
        if (result.posts.length === 0) {
          Toast.show('未找到对应的楼主楼层', { position: 0 });
          return;
        }
        const clampedIdx = Math.max(0, Math.min(target.indexInPage, result.posts.length - 1));
        const targetPost = result.posts[clampedIdx];
        const actualOrdinal = computeOpPostOrdinal(result.currentPage, clampedIdx, meta.postsPerPage);

        // If currently showing all replies and the target OP post is already on this page, jump locally without changing mode
        if (!authorOnlyRef.current && parsedPage) {
          const localIdx = parsedPage.posts.findIndex((p) => p.pid === targetPost.pid);
          if (localIdx >= 0) {
            updateOpMetaFromPage(result);
            handleJumpToPost(parsedPage.posts[localIdx], localIdx);
            if (target.clamped || clampedIdx < target.indexInPage) {
              Toast.show(`楼主共 ${actualOrdinal} 次发帖，已定位至最后一次`, { position: 0 });
            }
            return;
          }
        }

        const wasAllReplies = !authorOnlyRef.current;
        postOffsetsRef.current = {};
        postRelOffsetsRef.current = {};
        pageOffsetsRef.current = {};
        pageHeightsRef.current = {};
        lastActiveScrollPidRef.current = targetPost.pid;
        setRevealedSpoilers({});
        hasRestoredScrollRef.current = false;
        pendingScrollRatioRef.current = 0;
        pendingJumpPidRef.current = targetPost.pid;
        applyLoadedPage(result, true);
        if (clampedIdx < target.indexInPage && result.currentPage === result.maxPage) {
          Toast.show(`楼主共 ${actualOrdinal} 次发帖，已定位至最后一次`, { position: 0 });
        } else if (wasAllReplies) {
          Toast.show(`已切换「只看作者」并定位至楼主第 ${actualOrdinal} 次发帖`, { position: 0 });
        } else if (target.clamped) {
          Toast.show(`超出范围，已定位至楼主第 ${actualOrdinal} 次发帖`, { position: 0 });
        }
      } catch (err) {
        if (seq !== requestSeqRef.current || activeTidRef.current !== reqTid) return;
        pendingJumpPidRef.current = null;
        Toast.show(
          `跳转失败：${err instanceof Error ? err.message : '请稍后重试'}`,
          { position: 0 },
        );
      } finally {
        if (seq === requestSeqRef.current && activeTidRef.current === reqTid) {
          setLoading(false);
        }
      }
    },
    [
      ensureOpMeta,
      parsedPage,
      tid,
      resolvedAuthorId,
      handleJumpToPost,
      applyLoadedPage,
      updateOpMetaFromPage,
      resetScrollWindowInFlightState,
    ],
  );

  const handleJumpToLatestOpPost = useCallback(async () => {
    const reqTid = tid;
    const meta = await ensureOpMeta();
    if (activeTidRef.current !== reqTid) return;
    if (!meta) {
      Toast.show('暂无法确定楼主发帖数，请先开启「只看作者」或翻至第 1 页', { position: 0 });
      return;
    }
    setActivePanel('none');
    setHudVisible(false);

    if (authorOnlyRef.current && parsedPage && parsedPage.currentPage === meta.authorMaxPage) {
      const lastIdx = parsedPage.posts.length - 1;
      if (lastIdx >= 0) {
        handleJumpToPost(parsedPage.posts[lastIdx], lastIdx);
        return;
      }
    }

    const seq = ++requestSeqRef.current;
    resetScrollWindowInFlightState();
    setLoading(true);
    setErrorMsg(null);
    try {
      let result = await getNovelThreadPage(reqTid, meta.authorMaxPage, true, resolvedAuthorId);
      if (seq !== requestSeqRef.current || activeTidRef.current !== reqTid) return;
      if (result.maxPage > result.currentPage) {
        result = await getNovelThreadPage(reqTid, result.maxPage, true, resolvedAuthorId, true);
        if (seq !== requestSeqRef.current || activeTidRef.current !== reqTid) return;
      }
      const lastIdx = result.posts.length - 1;
      if (lastIdx < 0) {
        Toast.show('末页暂无楼主楼层', { position: 0 });
        return;
      }
      const targetPost = result.posts[lastIdx];
      const totalOrdinal = computeOpPostOrdinal(result.currentPage, lastIdx, meta.postsPerPage);
      if (!authorOnlyRef.current && parsedPage) {
        const localIdx = parsedPage.posts.findIndex((p) => p.pid === targetPost.pid);
        if (localIdx >= 0) {
          updateOpMetaFromPage(result);
          handleJumpToPost(parsedPage.posts[localIdx], localIdx);
          return;
        }
      }
      const wasAllReplies = !authorOnlyRef.current;
      postOffsetsRef.current = {};
      postRelOffsetsRef.current = {};
      pageOffsetsRef.current = {};
      pageHeightsRef.current = {};
      lastActiveScrollPidRef.current = targetPost.pid;
      setRevealedSpoilers({});
      hasRestoredScrollRef.current = false;
      pendingScrollRatioRef.current = 0;
      pendingJumpPidRef.current = targetPost.pid;
      applyLoadedPage(result, true);
      Toast.show(
        wasAllReplies
          ? `已切换「只看作者」并定位至楼主第 ${totalOrdinal} 次（最新）`
          : `已定位至楼主第 ${totalOrdinal} 次（最新）`,
        { position: 0 },
      );
    } catch (err) {
      if (seq !== requestSeqRef.current || activeTidRef.current !== reqTid) return;
      pendingJumpPidRef.current = null;
      Toast.show(
        `跳转失败：${err instanceof Error ? err.message : '请稍后重试'}`,
        { position: 0 },
      );
    } finally {
      if (seq === requestSeqRef.current && activeTidRef.current === reqTid) {
        setLoading(false);
      }
    }
  }, [
    ensureOpMeta,
    parsedPage,
    tid,
    resolvedAuthorId,
    handleJumpToPost,
    applyLoadedPage,
    updateOpMetaFromPage,
    resetScrollWindowInFlightState,
  ]);

  const handleSubmitOpOrdinalJump = useCallback(() => {
    const ordinal = parseOpPostOrdinalQuery(opOrdinalInput);
    if (ordinal === null) {
      Toast.show('请输入楼主发帖序号（例如 1、3 或 第3次）', { position: 0 });
      return;
    }
    handleJumpToOpOrdinal(ordinal);
  }, [opOrdinalInput, handleJumpToOpOrdinal]);

  const rawOpFloorEntries: NovelTocEntry[] = useMemo(() => {
    if (!parsedPage) return [];
    if (parsedPage.opFloorEntries && parsedPage.opFloorEntries.length > 0) {
      return parsedPage.opFloorEntries;
    }
    return parsedPage.posts
      .filter((p) => p.isOp !== false)
      .map((post, idx) => ({
        id: `op-${post.pid || idx}`,
        title: extractFloorSnippet(post),
        pid: post.pid,
        page: parsedPage.currentPage,
        floorLabel: post.floorLabel,
        source: 'op-floor' as const,
      }));
  }, [parsedPage]);

  const opFloorEntries: NovelTocEntry[] = useMemo(
    () => convertNovelTocEntries(rawOpFloorEntries, scriptConversion),
    [rawOpFloorEntries, scriptConversion],
  );

  const rawAllFloorEntries: NovelTocEntry[] = useMemo(() => {
    if (!parsedPage) return [];
    return parsedPage.posts.map((post, idx) => ({
      id: `all-${post.pid || idx}`,
      title: extractFloorSnippet(post),
      pid: post.pid,
      page: parsedPage.currentPage,
      floorLabel: post.floorLabel,
      source: 'op-floor' as const,
    }));
  }, [parsedPage]);

  const allFloorEntries: NovelTocEntry[] = useMemo(
    () => convertNovelTocEntries(rawAllFloorEntries, scriptConversion),
    [rawAllFloorEntries, scriptConversion],
  );

  const displayTocEntries: NovelTocEntry[] = useMemo(
    () => convertNovelTocEntries(threadTocEntries, scriptConversion),
    [threadTocEntries, scriptConversion],
  );

  const rawTocTitles = useMemo(
    () => threadTocEntries.map((entry) => entry.title),
    [threadTocEntries],
  );

  const displayedTocEntries = useMemo(
    () => filterAndOrderTocEntries(displayTocEntries, chapterQuery, tocDescending, rawTocTitles),
    [displayTocEntries, chapterQuery, tocDescending, rawTocTitles],
  );

  const currentPagePidSet = useMemo(
    () => new Set((parsedPage?.posts || []).map((p) => p.pid).filter(Boolean)),
    [parsedPage?.posts],
  );

  const handleSubmitChapterJump = useCallback(() => {
    const trimmed = chapterQuery.trim();
    if (!trimmed) {
      Toast.show(`请输入章号 (1 ~ ${displayTocEntries.length}) 或章节关键词`, { position: 0 });
      return;
    }
    const target = resolveTocQuickJumpEntry(displayTocEntries, trimmed, rawTocTitles);
    if (!target) {
      Toast.show(`未找到匹配「${trimmed}」的章节`, { position: 0 });
      return;
    }
    handleSelectTocEntry(target.entry);
  }, [chapterQuery, displayTocEntries, rawTocTitles, handleSelectTocEntry]);

  const currentActiveOpPid =
    (readerConfig.readMode === 'paged' ? slices[pagedSliceIndex]?.postPid : tocScrollActivePid) ||
    null;

  const fallbackFloorEntriesRaw =
    showAllFloors && !authorOnly ? allFloorEntries : opFloorEntries;

  const fallbackFloorItems: IndexedTocEntry[] = useMemo(
    () =>
      fallbackFloorEntriesRaw.map((entry, idx) => ({
        entry,
        chapterNumber: idx + 1,
        rawTitle: entry.title,
      })),
    [fallbackFloorEntriesRaw],
  );

  const rawDisplayTitle = parsedPage?.title || paramTitle || `主题 ${tid}`;
  const displayTitle = useMemo(
    () => convertChinese(rawDisplayTitle, scriptConversion),
    [rawDisplayTitle, scriptConversion],
  );
  const displayAuthorName = useMemo(
    () => convertChinese(parsedPage?.authorName || paramAuthorName || '匿名', scriptConversion),
    [parsedPage?.authorName, paramAuthorName, scriptConversion],
  );
  const displaySectionName = useMemo(
    () => convertChinese(parsedPage?.sectionName || '', scriptConversion),
    [parsedPage?.sectionName, scriptConversion],
  );
  const maxPage = parsedPage?.maxPage || 1;
  const activeSlice = slices[pagedSliceIndex];

  const effectiveActiveFloorLabel = useMemo(() => {
    if (readerConfig.readMode === 'paged') {
      return (
        activeSlice?.floorLabel ||
        parsedPage?.posts.find((p) => p.pid === activeSlice?.postPid)?.floorLabel ||
        null
      );
    }
    return activeFloorLabel || parsedPage?.posts[0]?.floorLabel || null;
  }, [readerConfig.readMode, activeSlice, parsedPage, activeFloorLabel]);

  const tocPositionCtx = useMemo(
    () => ({
      activePid: currentActiveOpPid,
      currentPage,
      activeFloorLabel: effectiveActiveFloorLabel,
    }),
    [currentActiveOpPid, currentPage, effectiveActiveFloorLabel],
  );

  const effectiveOpMeta: OpPostPaginationMeta | null = useMemo(() => {
    if (opMeta && opMeta.postsPerPage > 0) {
      return opMeta;
    }
    if (authorOnly && parsedPage && parsedPage.maxPage === 1 && parsedPage.posts.length > 0) {
      return {
        postsPerPage: parsedPage.posts.length,
        authorMaxPage: 1,
        exactTotalPosts: parsedPage.posts.length,
      };
    }
    return null;
  }, [opMeta, authorOnly, parsedPage]);

  const rawFullOpOrCurrentEntries: NovelTocEntry[] = useMemo(
    () => (fullOpTocEntries.length > 0 ? fullOpTocEntries : rawOpFloorEntries),
    [fullOpTocEntries, rawOpFloorEntries],
  );

  const rawFullOpTitles = useMemo(
    () => rawFullOpOrCurrentEntries.map((e) => e.title),
    [rawFullOpOrCurrentEntries],
  );

  const displayFullOpEntries: NovelTocEntry[] = useMemo(
    () => convertNovelTocEntries(rawFullOpOrCurrentEntries, scriptConversion),
    [rawFullOpOrCurrentEntries, scriptConversion],
  );

  const displayedFullOpEntries = useMemo(
    () => filterAndOrderTocEntries(displayFullOpEntries, opTocQuery, opTocDescending, rawFullOpTitles),
    [displayFullOpEntries, opTocQuery, opTocDescending, rawFullOpTitles],
  );

  const scrollListToTocIndex = useCallback(
    (
      listRef: React.RefObject<FlatList<IndexedTocEntry> | null>,
      items: IndexedTocEntry[],
      animated: boolean = false,
    ) => {
      if (items.length === 0) return;
      const idx = resolveActiveTocIndex(items, tocPositionCtx);
      if (idx < 0 || idx >= items.length) return;
      const runScroll = () => {
        const list = listRef.current;
        if (!list) return;
        try {
          list.scrollToIndex({ index: idx, animated, viewPosition: 0.35 });
        } catch {
          list.scrollToOffset({
            offset: Math.max(0, idx * TOC_ROW_HEIGHT - TOC_ROW_HEIGHT * 2),
            animated,
          });
        }
      };
      if (typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(runScroll);
      } else {
        setTimeout(runScroll, 0);
      }
    },
    [tocPositionCtx],
  );

  const handleLocateCurrentChapterInToc = useCallback(() => {
    if (displayedTocEntries.length === 0) {
      Toast.show('当前页暂无对应目录项，可切换「贴主楼层」或按章号直达', { position: 0 });
      return;
    }
    userInteractedTocRef.current = false;
    scrollListToTocIndex(tocListRef, displayedTocEntries, true);
  }, [displayedTocEntries, scrollListToTocIndex]);

  const handleSubmitFullOpJump = useCallback(() => {
    const trimmed = opTocQuery.trim();
    if (!trimmed) {
      Toast.show(`请输入序号 (1 ~ ${displayFullOpEntries.length}) 或标题关键词`, { position: 0 });
      return;
    }
    const numOnly = parseOpPostOrdinalQuery(trimmed);
    if (
      numOnly !== null &&
      !fullOpScanComplete &&
      numOnly > displayFullOpEntries.length
    ) {
      handleJumpToOpOrdinal(numOnly);
      return;
    }
    const target = resolveTocQuickJumpEntry(displayFullOpEntries, trimmed, rawFullOpTitles);
    if (!target) {
      if (numOnly !== null) {
        handleJumpToOpOrdinal(numOnly);
        return;
      }
      Toast.show(`未找到匹配「${trimmed}」的楼层`, { position: 0 });
      return;
    }
    handleSelectTocEntry(target.entry);
  }, [
    opTocQuery,
    displayFullOpEntries,
    rawFullOpTitles,
    fullOpScanComplete,
    handleJumpToOpOrdinal,
    handleSelectTocEntry,
  ]);

  const handleLocateCurrentInFullOp = useCallback(() => {
    if (displayedFullOpEntries.length === 0) {
      Toast.show(
        fullOpScanLoading ? '正在汇总全楼目录，请稍候...' : '未在当前筛选结果中找到正在阅读的楼层',
        { position: 0 },
      );
      return;
    }
    userInteractedTocRef.current = false;
    scrollListToTocIndex(fullOpListRef, displayedFullOpEntries, true);
  }, [displayedFullOpEntries, fullOpScanLoading, scrollListToTocIndex]);

  // R4: Auto-align whichever TOC view is active whenever TOC opens or async scan updates,
  // until the user interacts (scrolls or types a search query).
  useEffect(() => {
    if (activePanel !== 'toc' || userInteractedTocRef.current) {
      return;
    }
    if (tocTab === 'directory') {
      if (chapterQuery.trim().length > 0 || displayedTocEntries.length === 0) {
        return;
      }
      scrollListToTocIndex(tocListRef, displayedTocEntries, false);
      return;
    }
    if (tocTab === 'floors') {
      if (!showAllFloors && displayFullOpEntries.length > 0) {
        if (opTocQuery.trim().length > 0 || displayedFullOpEntries.length === 0) {
          return;
        }
        scrollListToTocIndex(fullOpListRef, displayedFullOpEntries, false);
      } else if (fallbackFloorItems.length > 0) {
        scrollListToTocIndex(fallbackFloorsListRef, fallbackFloorItems, false);
      }
    }
  }, [
    activePanel,
    tocTab,
    showAllFloors,
    chapterQuery,
    opTocQuery,
    displayedTocEntries,
    displayFullOpEntries.length,
    displayedFullOpEntries,
    fallbackFloorItems,
    scrollListToTocIndex,
  ]);

  // Desktop keyboard shortcuts (web / Electron)
  useEffect(() => {
    if (Platform.OS !== 'web' || !isFocused || typeof window === 'undefined') {
      return;
    }
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toUpperCase();
      const isInput =
        tag === 'INPUT' ||
        tag === 'TEXTAREA' ||
        tag === 'SELECT' ||
        Boolean(target?.isContentEditable);

      if (e.key === 'Escape') {
        if (activePanel !== 'none') {
          e.preventDefault();
          setActivePanel('none');
          return;
        }
        if (hudVisible) {
          e.preventDefault();
          setHudVisible(false);
        }
        return;
      }

      if (isInput) {
        return;
      }

      const hasCtrlOrMeta = e.ctrlKey || e.metaKey;
      if (hasCtrlOrMeta && (e.key === 'b' || e.key === 'B')) {
        e.preventDefault();
        if (activePanel === 'toc') {
          setActivePanel('none');
        } else {
          handleOpenToc();
        }
        return;
      }

      if (hasCtrlOrMeta && (e.key === '=' || e.key === '+')) {
        e.preventDefault();
        updateNovelReaderConfig({
          fontSize: Math.min(28, readerConfig.fontSize + 1),
        });
        return;
      }

      if (hasCtrlOrMeta && e.key === '-') {
        e.preventDefault();
        updateNovelReaderConfig({
          fontSize: Math.max(14, readerConfig.fontSize - 1),
        });
        return;
      }

      if (
        e.key === 'F11' ||
        (!hasCtrlOrMeta && !e.altKey && !e.shiftKey && (e.key === 'f' || e.key === 'F'))
      ) {
        e.preventDefault();
        handleToggleFullscreen();
        return;
      }

      if (activePanel !== 'none' && !(isWideDesktop && activePanel === 'toc')) {
        return;
      }

      if (readerConfig.readMode === 'paged') {
        if (
          e.key === 'ArrowRight' ||
          e.key === 'PageDown' ||
          e.key === 'ArrowDown' ||
          (e.key === ' ' && !e.shiftKey)
        ) {
          e.preventDefault();
          if (pagedTurnRef.current) {
            pagedTurnRef.current.turnNext();
          } else {
            handleNextPaged();
          }
          return;
        }
        if (
          e.key === 'ArrowLeft' ||
          e.key === 'PageUp' ||
          e.key === 'ArrowUp' ||
          (e.key === ' ' && e.shiftKey)
        ) {
          e.preventDefault();
          if (pagedTurnRef.current) {
            pagedTurnRef.current.turnPrev();
          } else {
            handlePrevPaged();
          }
          return;
        }
        if (e.key === 'Home') {
          e.preventDefault();
          pagedSliceIndexRef.current = 0;
          setPagedSliceIndex(0);
          return;
        }
        if (e.key === 'End') {
          e.preventDefault();
          const lastIdx = Math.max(0, slices.length - 1);
          const targetIdx = isTwoPageSpread && lastIdx % 2 === 1 ? Math.max(0, lastIdx - 1) : lastIdx;
          pagedSliceIndexRef.current = targetIdx;
          setPagedSliceIndex(targetIdx);
          return;
        }
      } else {
        const { offsetY, contentHeight, layoutHeight } = scrollMetricsRef.current;
        const maxY = Math.max(0, contentHeight - layoutHeight);
        const pageStep = Math.max(240, Math.round(layoutHeight * 0.85));
        const lineStep = 140;

        if ((e.key === ' ' && !e.shiftKey) || e.key === 'PageDown') {
          e.preventDefault();
          scrollViewRef.current?.scrollTo({
            y: Math.min(maxY, offsetY + pageStep),
            animated: true,
          });
          return;
        }
        if ((e.key === ' ' && e.shiftKey) || e.key === 'PageUp') {
          e.preventDefault();
          scrollViewRef.current?.scrollTo({
            y: Math.max(0, offsetY - pageStep),
            animated: true,
          });
          return;
        }
        if (e.key === 'ArrowDown') {
          e.preventDefault();
          scrollViewRef.current?.scrollTo({
            y: Math.min(maxY, offsetY + lineStep),
            animated: true,
          });
          return;
        }
        if (e.key === 'ArrowUp') {
          e.preventDefault();
          scrollViewRef.current?.scrollTo({
            y: Math.max(0, offsetY - lineStep),
            animated: true,
          });
          return;
        }
        if (e.key === 'Home') {
          e.preventDefault();
          scrollViewRef.current?.scrollTo({ y: 0, animated: true });
          return;
        }
        if (e.key === 'End') {
          e.preventDefault();
          scrollViewRef.current?.scrollTo({ y: maxY, animated: true });
          return;
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [
    isFocused,
    activePanel,
    hudVisible,
    isWideDesktop,
    readerConfig.fontSize,
    readerConfig.readMode,
    slices.length,
    isTwoPageSpread,
    handleOpenToc,
    handleToggleFullscreen,
    handleNextPaged,
    handlePrevPaged,
  ]);

  const currentOpOrdinal = useMemo(() => {
    if (!authorOnly || !effectiveOpMeta || !parsedPage || parsedPage.posts.length === 0) {
      return undefined;
    }
    const activePid =
      readerConfig.readMode === 'paged' ? activeSlice?.postPid : tocScrollActivePid;
    if (activePid) {
      const idx = parsedPage.posts.findIndex((p) => p.pid === activePid);
      if (idx >= 0) {
        return computeOpPostOrdinal(currentPage, idx, effectiveOpMeta.postsPerPage);
      }
    }
    return computeOpPostOrdinal(currentPage, 0, effectiveOpMeta.postsPerPage);
  }, [
    authorOnly,
    effectiveOpMeta,
    parsedPage,
    readerConfig.readMode,
    activeSlice?.postPid,
    tocScrollActivePid,
    currentPage,
  ]);

  const renderOpPostJumpControls = () => {
    if (opMetaLoading && !effectiveOpMeta) {
      return (
        <View style={styles.opJumpLoadingRow}>
          <ActivityIndicator size="small" color={colors.primary} />
          <MyText style={{ fontSize: 12, color: colors.textSecondary }}>
            正在统计楼主发帖数...
          </MyText>
        </View>
      );
    }

    const hasUnknownGlobalCount = !effectiveOpMeta && maxPage > 1;
    const guaranteedTotal = effectiveOpMeta
      ? effectiveOpMeta.exactTotalPosts ||
        Math.max(1, (effectiveOpMeta.authorMaxPage - 1) * effectiveOpMeta.postsPerPage + 1)
      : maxPage === 1
      ? opFloorEntries.length
      : 0;
    const upperHintMax = effectiveOpMeta
      ? effectiveOpMeta.exactTotalPosts || effectiveOpMeta.authorMaxPage * effectiveOpMeta.postsPerPage
      : maxPage === 1
      ? opFloorEntries.length
      : 0;
    const hasExactTotal = Boolean(effectiveOpMeta?.exactTotalPosts) || (!effectiveOpMeta && maxPage === 1);
    const compactOrdinals = hasUnknownGlobalCount
      ? []
      : buildCompactOrdinals(currentOpOrdinal, guaranteedTotal);

    if (!hasUnknownGlobalCount && upperHintMax <= 0) {
      return null;
    }

    return (
      <View style={styles.opJumpBlock}>
        <View style={styles.pageJumpRow}>
          <MyText style={{ fontSize: 12, color: colors.textSecondary, fontWeight: '600' }}>
            楼主第
          </MyText>
          <TextInput
            allowFontScaling={false}
            keyboardType="number-pad"
            value={opOrdinalInput}
            onChangeText={setOpOrdinalInput}
            onSubmitEditing={handleSubmitOpOrdinalJump}
            placeholder={hasUnknownGlobalCount ? '序号' : upperHintMax > 1 ? `1-${upperHintMax}` : '1'}
            placeholderTextColor={colors.textSecondary}
            returnKeyType="go"
            style={[
              styles.pageJumpInput,
              {
                color: colors.text,
                borderColor: colors.border,
                backgroundColor: colors.surface,
              },
            ]}
          />
          <MyText style={{ fontSize: 12, color: colors.textSecondary, fontWeight: '600' }}>
            次
          </MyText>
          <TouchableOpacity
            onPress={handleSubmitOpOrdinalJump}
            style={[styles.pageJumpBtn, { backgroundColor: colors.primary }]}
          >
            <MyText style={{ color: colors.primaryText, fontSize: 12, fontWeight: '700' }}>
              直达
            </MyText>
          </TouchableOpacity>
          {hasUnknownGlobalCount || upperHintMax > 1 ? (
            <TouchableOpacity
              onPress={handleJumpToLatestOpPost}
              style={[
                styles.tocActionChip,
                { backgroundColor: colors.surface, borderColor: colors.border, marginLeft: 'auto' },
              ]}
            >
              <MyText style={{ fontSize: 11, fontWeight: '600', color: colors.text }}>
                最新一次
              </MyText>
            </TouchableOpacity>
          ) : null}
        </View>

        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            marginBottom: 4,
            gap: 8,
          }}
        >
          <MyText style={{ fontSize: 11, color: colors.textSecondary, flex: 1 }}>
            {hasExactTotal
              ? `楼主共 ${guaranteedTotal} 次发帖`
              : effectiveOpMeta
              ? `共 ${effectiveOpMeta.authorMaxPage} 页 · 约 ${guaranteedTotal}–${upperHintMax} 次发帖（点「最新一次」校准）`
              : '暂未获取到楼主总发帖数，可输入序号或点「最新一次」'}
          </MyText>
          {hasUnknownGlobalCount ? (
            <TouchableOpacity onPress={() => ensureOpMeta()}>
              <MyText style={{ fontSize: 11, fontWeight: '700', color: colors.primary }}>
                重试统计
              </MyText>
            </TouchableOpacity>
          ) : null}
        </View>

        {compactOrdinals.length > 1 ? (
          <ScrollView
            horizontal
            style={{ flexGrow: 0, flexShrink: 0 }}
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.opOrdinalRow}
          >
            {compactOrdinals.map((ord, idx) => {
              const active = currentOpOrdinal === ord;
              const prev = idx > 0 ? compactOrdinals[idx - 1] : ord - 1;
              return (
                <React.Fragment key={ord}>
                  {ord - prev > 1 ? (
                    <MyText style={{ color: colors.textSecondary, fontSize: 12, alignSelf: 'center' }}>
                      …
                    </MyText>
                  ) : null}
                  <TouchableOpacity
                    onPress={() => handleJumpToOpOrdinal(ord)}
                    style={[
                      styles.opOrdinalChip,
                      {
                        backgroundColor: active ? colors.primary : colors.surface,
                        borderColor: active ? colors.primary : colors.border,
                      },
                    ]}
                  >
                    <MyText
                      style={{
                        color: active ? colors.primaryText : colors.text,
                        fontWeight: '600',
                        fontSize: 12,
                      }}
                    >
                      第{ord}次
                    </MyText>
                  </TouchableOpacity>
                </React.Fragment>
              );
            })}
          </ScrollView>
        ) : null}
      </View>
    );
  };
  const lightThemes = useMemo(() => THEMES.filter((t) => !t.isDark), []);
  const darkThemes = useMemo(() => THEMES.filter((t) => t.isDark), []);
  const currentChapterLabel =
    (readerConfig.readMode === 'paged'
      ? activeSlice?.chapterTitle
      : displayPosts.find((p) => p.chapterTitle)?.chapterTitle) || displayTitle;

  const pagedStep = isTwoPageSpread ? 2 : 1;
  const prevSliceIdx = Math.max(0, pagedSliceIndex - pagedStep);
  const nextSliceIdx = pagedSliceIndex + pagedStep;
  const hasLocalPrevSlice = pagedSliceIndex > 0;
  const hasLocalNextSlice = nextSliceIdx < slices.length;

  const renderSingleSliceColumn = useCallback(
    (slice: NovelPagedSlice | undefined, sliceIdx: number, isSpreadHalf: boolean = false) => (
      <View
        style={{
          flex: 1,
          width: '100%',
          maxWidth: isDesktopLayout && !isSpreadHalf ? desktopMaxWidth : undefined,
          alignSelf: 'center',
          paddingHorizontal: readerConfig.horizontalPadding,
          paddingTop: PAGED_PADDING_TOP,
          paddingBottom: PAGED_PADDING_BOTTOM,
          backgroundColor: colors.readerBg,
        }}
      >
        {slice ? (
          <>
            {sliceIdx === 0 ? (
              <View style={[styles.sliceHeader, { borderBottomColor: colors.divider }]}>
                <MyText
                  numberOfLines={2}
                  style={{
                    fontSize: 13,
                    fontWeight: '700',
                    color: colors.readerTextMuted,
                  }}
                >
                  {slice.chapterTitle || displayTitle}
                </MyText>
                <MyText style={{ fontSize: 11, color: colors.readerTextMuted }}>
                  {slice.floorLabel} · {slice.authorName}
                </MyText>
              </View>
            ) : null}
            <View style={styles.sliceBody}>
              {slice.blocks.map((block, bIdx) =>
                renderBlock(block, `slice-${sliceIdx}-${bIdx}`, {
                  isFirstInSlice: bIdx === 0,
                  isLastInSlice: bIdx === slice.blocks.length - 1,
                }),
              )}
            </View>
          </>
        ) : isSpreadHalf ? (
          <View style={styles.centerBox} />
        ) : (
          <View style={styles.centerBox}>
            <MyText style={{ color: colors.readerTextMuted }}>
              {authorOnly ? '当前页暂无作者楼层内容，可尝试关闭“只看作者”或翻页' : '暂无正文内容'}
            </MyText>
          </View>
        )}
      </View>
    ),
    [
      isDesktopLayout,
      desktopMaxWidth,
      readerConfig.horizontalPadding,
      colors.readerBg,
      colors.divider,
      colors.readerTextMuted,
      displayTitle,
      renderBlock,
      authorOnly,
    ],
  );

  const renderSpreadOrSlice = useCallback(
    (startIdx: number) => {
      if (!isTwoPageSpread) {
        return renderSingleSliceColumn(slices[startIdx], startIdx, false);
      }
      const leftSlice = slices[startIdx];
      const rightSlice = slices[startIdx + 1];
      return (
        <View
          style={{
            flex: 1,
            backgroundColor: colors.readerBg,
            alignItems: 'center',
          }}
        >
          <View
            style={{
              flex: 1,
              flexDirection: 'row',
              width: '100%',
              maxWidth: pagedColumnWidth * 2 + 24,
            }}
          >
            <View style={{ flex: 1 }}>
              {renderSingleSliceColumn(leftSlice, startIdx, true)}
            </View>
            <View
              style={{
                width: 1,
                backgroundColor: colors.divider,
                marginVertical: 18,
              }}
            />
            <View style={{ flex: 1 }}>
              {renderSingleSliceColumn(rightSlice, startIdx + 1, true)}
            </View>
          </View>
        </View>
      );
    },
    [
      isTwoPageSpread,
      slices,
      colors.readerBg,
      colors.divider,
      pagedColumnWidth,
      renderSingleSliceColumn,
    ],
  );

  const renderErrorOrAccessDenied = (reason: string, isAuthError: boolean) => (
    <View style={[styles.centerBox, { backgroundColor: colors.readerBg }]}>
      <View
        style={[
          styles.errorCard,
          { backgroundColor: colors.card, borderColor: colors.border },
        ]}
      >
        <MyText style={[styles.errorCardTitle, { color: colors.danger }]}>
          {isAuthError ? '需要权限或登录' : '加载失败'}
        </MyText>
        <MyText style={[styles.errorCardMsg, { color: colors.textSecondary }]}>
          {reason}
        </MyText>
        <View style={styles.errorActions}>
          <TouchableOpacity
            onPress={() => navigation.goBack()}
            style={[
              styles.errorActionBtn,
              { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
            ]}
          >
            <MyText style={{ color: colors.text, fontWeight: '600', fontSize: 13 }}>
              ← 返回
            </MyText>
          </TouchableOpacity>
          <TouchableOpacity
            onPress={() =>
              loadThreadPage(currentPage, authorOnly, resolvedAuthorId, { skipCache: true })
            }
            style={[styles.errorActionBtn, { backgroundColor: colors.primary }]}
          >
            <MyText style={{ color: colors.primaryText, fontWeight: '700', fontSize: 13 }}>
              重试
            </MyText>
          </TouchableOpacity>
          <TouchableOpacity
            onPress={() => {
              appStore.webViewMode = 'login';
              webViewRedirectTo(LOGIN_URL);
              appStore.webViewShow = true;
            }}
            style={[
              styles.errorActionBtn,
              { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
            ]}
          >
            <MyText style={{ color: colors.text, fontWeight: '600', fontSize: 13 }}>
              去登录
            </MyText>
          </TouchableOpacity>
          <TouchableOpacity
            onPress={() =>
              navigation.push('ThreadNativeWebview', { url: getMobileThreadUrl(tid) })
            }
            style={[
              styles.errorActionBtn,
              { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
            ]}
          >
            <MyText style={{ color: colors.text, fontWeight: '600', fontSize: 13 }}>
              在网页中打开
            </MyText>
          </TouchableOpacity>
        </View>
      </View>
    </View>
  );

  const lastLoadedScrollPage =
    scrollDisplaySegments.length > 0
      ? scrollDisplaySegments[scrollDisplaySegments.length - 1].page
      : currentPage;
  const firstLoadedScrollPage =
    scrollDisplaySegments.length > 0 ? scrollDisplaySegments[0].page : currentPage;

  const renderTocPanelContent = (isSidebar: boolean) => {
    const listHeightStyle = isSidebar ? { flex: 1, minHeight: 0 } : { height: 310 };
    const fallbackListHeightStyle = isSidebar ? { flex: 1, minHeight: 0 } : { height: 280 };

    return (
      <View style={isSidebar ? styles.sidebarInner : undefined}>
        <View style={styles.sheetHeader}>
          <MyText style={[styles.sheetTitle, { color: colors.text }]}>
            {tocTab === 'directory' && displayTocEntries.length > 0
              ? `章节目录 (${displayTocEntries.length})`
              : fullOpScanComplete && displayFullOpEntries.length > 0
              ? `全楼目录 (${displayFullOpEntries.length})`
              : fullOpTocEntries.length > 0
              ? `全楼目录 (已载 ${fullOpTocEntries.length})`
              : '楼主发帖直达'}
          </MyText>
          <View style={styles.tocHeaderRight}>
            {maxPage > 1 ? (
              <MyText style={{ fontSize: 11, color: colors.textSecondary }}>
                P.{currentPage}/{maxPage}
              </MyText>
            ) : null}
            <TouchableOpacity onPress={() => setActivePanel('none')}>
              <MyText style={{ color: colors.primary, fontWeight: '700' }}>关闭</MyText>
            </TouchableOpacity>
          </View>
        </View>

        {/* Two-tab switcher: explicit directory vs OP floors */}
        <View style={[styles.tocTabRow, { borderColor: colors.border, backgroundColor: colors.surface }]}>
          <TouchableOpacity
            onPress={() => {
              userInteractedTocRef.current = false;
              setTocTab('directory');
            }}
            style={[
              styles.tocTabBtn,
              tocTab === 'directory' ? { backgroundColor: colors.primary } : null,
            ]}
          >
            <MyText
              style={{
                fontSize: 12,
                fontWeight: '700',
                color: tocTab === 'directory' ? colors.primaryText : colors.textSecondary,
              }}
            >
              章节目录{threadTocEntries.length > 0 ? ` (${threadTocEntries.length})` : ''}
            </MyText>
          </TouchableOpacity>
          <TouchableOpacity
            onPress={() => {
              userInteractedTocRef.current = false;
              setTocTab('floors');
            }}
            style={[
              styles.tocTabBtn,
              tocTab === 'floors' ? { backgroundColor: colors.primary } : null,
            ]}
          >
            <MyText
              style={{
                fontSize: 12,
                fontWeight: '700',
                color: tocTab === 'floors' ? colors.primaryText : colors.textSecondary,
              }}
            >
              {fullOpScanComplete && fullOpTocEntries.length > 0
                ? `全楼目录 (${fullOpTocEntries.length})`
                : fullOpScanLoading && fullOpTocEntries.length > 0
                ? `全楼目录 (${fullOpTocEntries.length}…)`
                : fullOpTocEntries.length > 0
                ? `全楼目录 (已载 ${fullOpTocEntries.length})`
                : `贴主楼层 (${maxPage > 1 ? `本页 ${opFloorEntries.length}` : opFloorEntries.length})`}
            </MyText>
          </TouchableOpacity>
        </View>

        {tocTab === 'directory' ? (
          tocLoading ? (
            <View style={{ paddingVertical: 20, alignItems: 'center', gap: 8 }}>
              <ActivityIndicator size="small" color={colors.primary} />
              <MyText style={{ fontSize: 12, color: colors.textSecondary }}>
                正在扫描首楼目录...
              </MyText>
            </View>
          ) : threadTocEntries.length > 0 ? (
            <View
              style={isSidebar ? { flex: 1, minHeight: 0 } : undefined}
              {...(Platform.OS === 'web'
                ? ({
                    onWheel: () => {
                      userInteractedTocRef.current = true;
                    },
                  } as any)
                : {})}
            >
              {/* Chapter quick-jump input */}
              <View style={styles.pageJumpRow}>
                <View
                  style={[
                    styles.chapterSearchBox,
                    {
                      borderColor: colors.border,
                      backgroundColor: colors.surface,
                    },
                  ]}
                >
                  <TextInput
                    allowFontScaling={false}
                    value={chapterQuery}
                    onChangeText={(txt) => {
                      if (txt.trim().length > 0) {
                        userInteractedTocRef.current = true;
                      }
                      setChapterQuery(txt);
                    }}
                    onSubmitEditing={handleSubmitChapterJump}
                    placeholder={`章号 (1-${threadTocEntries.length}) 或搜索章节名...`}
                    placeholderTextColor={colors.textSecondary}
                    returnKeyType="go"
                    style={[styles.chapterSearchInput, { color: colors.text }]}
                  />
                  {chapterQuery.length > 0 ? (
                    <TouchableOpacity
                      onPress={() => setChapterQuery('')}
                      style={styles.chapterClearBtn}
                    >
                      <MyText style={{ fontSize: 14, color: colors.textSecondary }}>×</MyText>
                    </TouchableOpacity>
                  ) : null}
                </View>
                <TouchableOpacity
                  onPress={handleSubmitChapterJump}
                  style={[styles.pageJumpBtn, { backgroundColor: colors.primary }]}
                >
                  <MyText style={{ color: colors.primaryText, fontSize: 12, fontWeight: '700' }}>
                    直达
                  </MyText>
                </TouchableOpacity>
              </View>

              {/* Compact quick chapter actions */}
              <ScrollView
                horizontal
                style={{ flexGrow: 0, flexShrink: 0 }}
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.tocActionRow}
              >
                <TouchableOpacity
                  onPress={() => setTocDescending((prev) => !prev)}
                  style={[
                    styles.tocActionChip,
                    {
                      backgroundColor: tocDescending ? colors.accentSoft : colors.surface,
                      borderColor: tocDescending ? colors.primary : colors.border,
                    },
                  ]}
                >
                  <MyText
                    style={{
                      fontSize: 11,
                      fontWeight: '600',
                      color: tocDescending ? colors.primary : colors.text,
                    }}
                  >
                    {tocDescending ? '倒序 ↓' : '正序 ↑'}
                  </MyText>
                </TouchableOpacity>
                <TouchableOpacity
                  onPress={() => handleSelectTocEntry(displayTocEntries[0])}
                  style={[
                    styles.tocActionChip,
                    { backgroundColor: colors.surface, borderColor: colors.border },
                  ]}
                >
                  <MyText style={{ fontSize: 11, fontWeight: '600', color: colors.text }}>
                    首章
                  </MyText>
                </TouchableOpacity>
                <TouchableOpacity
                  onPress={() =>
                    handleSelectTocEntry(displayTocEntries[displayTocEntries.length - 1])
                  }
                  style={[
                    styles.tocActionChip,
                    { backgroundColor: colors.surface, borderColor: colors.border },
                  ]}
                >
                  <MyText style={{ fontSize: 11, fontWeight: '600', color: colors.text }}>
                    最新章
                  </MyText>
                </TouchableOpacity>
                <TouchableOpacity
                  onPress={handleLocateCurrentChapterInToc}
                  style={[
                    styles.tocActionChip,
                    { backgroundColor: colors.surface, borderColor: colors.border },
                  ]}
                >
                  <MyText style={{ fontSize: 11, fontWeight: '600', color: colors.text }}>
                    定位当前
                  </MyText>
                </TouchableOpacity>
              </ScrollView>

              {chapterQuery.trim().length > 0 ? (
                <MyText style={{ fontSize: 11, color: colors.textSecondary, marginBottom: 4 }}>
                  匹配 {displayedTocEntries.length} / {threadTocEntries.length} 章
                </MyText>
              ) : null}

              <FlatList
                ref={tocListRef}
                data={displayedTocEntries}
                keyExtractor={(item) => item.entry.id}
                style={listHeightStyle}
                keyboardShouldPersistTaps="handled"
                initialNumToRender={20}
                maxToRenderPerBatch={30}
                windowSize={9}
                getItemLayout={(_data, index) => ({
                  length: TOC_ROW_HEIGHT,
                  offset: TOC_ROW_HEIGHT * index,
                  index,
                })}
                onLayout={() => {
                  if (!userInteractedTocRef.current && chapterQuery.trim().length === 0) {
                    scrollListToTocIndex(tocListRef, displayedTocEntries, false);
                  }
                }}
                onScrollBeginDrag={() => {
                  userInteractedTocRef.current = true;
                }}
                onScrollToIndexFailed={(info) => {
                  tocListRef.current?.scrollToOffset({
                    offset: Math.max(0, TOC_ROW_HEIGHT * info.index),
                    animated: false,
                  });
                }}
                ListEmptyComponent={
                  <MyText
                    style={{
                      fontSize: 12,
                      color: colors.textSecondary,
                      textAlign: 'center',
                      paddingVertical: 20,
                    }}
                  >
                    没有找到匹配的章节
                  </MyText>
                }
                renderItem={({ item: { entry, chapterNumber } }) => {
                  const isCurrentChapter = Boolean(
                    (currentActiveOpPid && entry.pid === currentActiveOpPid) ||
                      (!currentActiveOpPid &&
                        effectiveActiveFloorLabel &&
                        entry.floorLabel === effectiveActiveFloorLabel &&
                        (!entry.page || entry.page === currentPage)),
                  );
                  const metaHint = [
                    entry.page ? `P.${entry.page}` : '',
                    entry.floorLabel || '',
                    isCurrentChapter ? '当前' : '',
                  ]
                    .filter(Boolean)
                    .join(' · ');
                  return (
                    <TouchableOpacity
                      onPress={() => handleSelectTocEntry(entry)}
                      style={[
                        styles.tocItem,
                        {
                          borderBottomColor: colors.divider,
                          backgroundColor: isCurrentChapter ? colors.accentSoft : 'transparent',
                          paddingHorizontal: isCurrentChapter ? 8 : 4,
                          borderRadius: 6,
                        },
                      ]}
                    >
                      <View style={styles.tocItemHeader}>
                        <MyText
                          style={{
                            fontSize: 11,
                            fontWeight: '700',
                            color: isCurrentChapter ? colors.primary : colors.textSecondary,
                            minWidth: 34,
                            marginRight: 6,
                          }}
                        >
                          #{chapterNumber}
                        </MyText>
                        <MyText
                          numberOfLines={2}
                          style={{
                            flex: 1,
                            fontSize: 13,
                            lineHeight: 17,
                            fontWeight: isCurrentChapter ? '700' : '500',
                            color: isCurrentChapter ? colors.primary : colors.text,
                          }}
                        >
                          {entry.title}
                        </MyText>
                        {metaHint ? (
                          <MyText
                            numberOfLines={1}
                            style={{
                              fontSize: 11,
                              color: isCurrentChapter ? colors.primary : colors.textSecondary,
                              marginLeft: 8,
                            }}
                          >
                            {metaHint}
                          </MyText>
                        ) : null}
                      </View>
                    </TouchableOpacity>
                  );
                }}
              />
            </View>
          ) : (
            <View style={{ paddingVertical: 20, alignItems: 'center', gap: 10 }}>
              <MyText style={{ fontSize: 13, color: colors.textSecondary, textAlign: 'center' }}>
                未在首楼检测到目录，已按贴主楼层生成导航。
              </MyText>
              <TouchableOpacity
                onPress={() => {
                  userInteractedTocRef.current = false;
                  setTocTab('floors');
                }}
                style={[styles.pageJumpBtn, { backgroundColor: colors.primary }]}
              >
                <MyText style={{ color: colors.primaryText, fontSize: 12, fontWeight: '700' }}>
                  查看贴主楼层
                </MyText>
              </TouchableOpacity>
            </View>
          )
        ) : (
          <View
            style={isSidebar ? { flex: 1, minHeight: 0 } : undefined}
            {...(Platform.OS === 'web'
              ? ({
                  onWheel: () => {
                    userInteractedTocRef.current = true;
                  },
                } as any)
              : {})}
          >
            {!showAllFloors && displayFullOpEntries.length > 0 ? (
              <>
                {/* Search + ordinal quick-jump bar for full-thread OP directory */}
                <View style={styles.pageJumpRow}>
                  <View
                    style={[
                      styles.chapterSearchBox,
                      {
                        borderColor: colors.border,
                        backgroundColor: colors.surface,
                      },
                    ]}
                  >
                    <TextInput
                      allowFontScaling={false}
                      value={opTocQuery}
                      onChangeText={(txt) => {
                        if (txt.trim().length > 0) {
                          userInteractedTocRef.current = true;
                        }
                        setOpTocQuery(txt);
                      }}
                      onSubmitEditing={handleSubmitFullOpJump}
                      placeholder={
                        fullOpScanComplete
                          ? `序号 (1-${displayFullOpEntries.length}) 或搜索标题...`
                          : '输入序号或搜索已加载标题...'
                      }
                      placeholderTextColor={colors.textSecondary}
                      returnKeyType="go"
                      style={[styles.chapterSearchInput, { color: colors.text }]}
                    />
                    {opTocQuery.length > 0 ? (
                      <TouchableOpacity
                        onPress={() => setOpTocQuery('')}
                        style={styles.chapterClearBtn}
                      >
                        <MyText style={{ fontSize: 14, color: colors.textSecondary }}>×</MyText>
                      </TouchableOpacity>
                    ) : null}
                  </View>
                  <TouchableOpacity
                    onPress={handleSubmitFullOpJump}
                    style={[styles.pageJumpBtn, { backgroundColor: colors.primary }]}
                  >
                    <MyText style={{ color: colors.primaryText, fontSize: 12, fontWeight: '700' }}>
                      直达
                    </MyText>
                  </TouchableOpacity>
                </View>

                {/* Quick actions */}
                <ScrollView
                  horizontal
                  style={{ flexGrow: 0, flexShrink: 0 }}
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={styles.tocActionRow}
                >
                  <TouchableOpacity
                    onPress={() => setOpTocDescending((prev) => !prev)}
                    style={[
                      styles.tocActionChip,
                      {
                        backgroundColor: opTocDescending ? colors.accentSoft : colors.surface,
                        borderColor: opTocDescending ? colors.primary : colors.border,
                      },
                    ]}
                  >
                    <MyText
                      style={{
                        fontSize: 11,
                        fontWeight: '600',
                        color: opTocDescending ? colors.primary : colors.text,
                      }}
                    >
                      {opTocDescending ? '倒序 ↓' : '正序 ↑'}
                    </MyText>
                  </TouchableOpacity>
                  <TouchableOpacity
                    onPress={() => handleSelectTocEntry(displayFullOpEntries[0])}
                    style={[
                      styles.tocActionChip,
                      { backgroundColor: colors.surface, borderColor: colors.border },
                    ]}
                  >
                    <MyText style={{ fontSize: 11, fontWeight: '600', color: colors.text }}>
                      首篇
                    </MyText>
                  </TouchableOpacity>
                  <TouchableOpacity
                    onPress={() => {
                      if (fullOpScanComplete) {
                        handleSelectTocEntry(displayFullOpEntries[displayFullOpEntries.length - 1]);
                      } else {
                        handleJumpToLatestOpPost();
                      }
                    }}
                    style={[
                      styles.tocActionChip,
                      { backgroundColor: colors.surface, borderColor: colors.border },
                    ]}
                  >
                    <MyText style={{ fontSize: 11, fontWeight: '600', color: colors.text }}>
                      最新篇
                    </MyText>
                  </TouchableOpacity>
                  <TouchableOpacity
                    onPress={handleLocateCurrentInFullOp}
                    style={[
                      styles.tocActionChip,
                      { backgroundColor: colors.surface, borderColor: colors.border },
                    ]}
                  >
                    <MyText style={{ fontSize: 11, fontWeight: '600', color: colors.text }}>
                      定位当前
                    </MyText>
                  </TouchableOpacity>
                  {fullOpScanTruncated && !fullOpScanLoading ? (
                    <TouchableOpacity
                      onPress={() => scanFullOpDirectory({ expandAll: true })}
                      style={[
                        styles.tocActionChip,
                        { backgroundColor: colors.accentSoft, borderColor: colors.primary },
                      ]}
                    >
                      <MyText style={{ fontSize: 11, fontWeight: '700', color: colors.primary }}>
                        继续扫描全部
                      </MyText>
                    </TouchableOpacity>
                  ) : fullOpScanFailed && !fullOpScanLoading ? (
                    <TouchableOpacity
                      onPress={() => scanFullOpDirectory({ expandAll: fullOpScanTruncated })}
                      style={[
                        styles.tocActionChip,
                        { backgroundColor: colors.accentSoft, borderColor: colors.primary },
                      ]}
                    >
                      <MyText style={{ fontSize: 11, fontWeight: '700', color: colors.primary }}>
                        重试扫描
                      </MyText>
                    </TouchableOpacity>
                  ) : fullOpScanComplete && !fullOpScanLoading ? (
                    <TouchableOpacity
                      onPress={() => scanFullOpDirectory({ force: true })}
                      style={[
                        styles.tocActionChip,
                        { backgroundColor: colors.surface, borderColor: colors.border },
                      ]}
                    >
                      <MyText style={{ fontSize: 11, fontWeight: '600', color: colors.text }}>
                        刷新目录
                      </MyText>
                    </TouchableOpacity>
                  ) : null}
                </ScrollView>

                {/* Scan progress / exact summary status */}
                <View
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    marginBottom: 6,
                    gap: 6,
                  }}
                >
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flex: 1 }}>
                    {fullOpScanLoading ? (
                      <ActivityIndicator size="small" color={colors.primary} />
                    ) : null}
                    <MyText style={{ fontSize: 11, color: colors.textSecondary, flexShrink: 1 }}>
                      {fullOpScanLoading && fullOpScanProgress
                        ? `正在汇总全楼目录：${fullOpScanProgress.done}/${fullOpScanProgress.total} 页（已载 ${fullOpTocEntries.length} 篇）...`
                        : fullOpScanComplete && fullOpScanProgress
                        ? `已汇总全楼 ${displayFullOpEntries.length} 篇（共 ${fullOpScanProgress.total} 页）`
                        : fullOpScanTruncated && fullOpScanProgress
                        ? `已汇总前 ${fullOpScanProgress.done}/${fullOpScanProgress.total} 页（共 ${fullOpTocEntries.length} 篇）`
                        : fullOpScanFailed
                        ? `部分页面加载失败（已载 ${displayFullOpEntries.length} 篇），可点重试`
                        : opTocQuery.trim().length > 0
                        ? `匹配 ${displayedFullOpEntries.length} / ${displayFullOpEntries.length} 篇`
                        : `当前显示 ${displayFullOpEntries.length} 篇`}
                    </MyText>
                  </View>
                  {!authorOnly && allFloorEntries.length > opFloorEntries.length ? (
                    <TouchableOpacity
                      onPress={() => {
                        userInteractedTocRef.current = false;
                        setShowAllFloors(true);
                      }}
                    >
                      <MyText style={{ fontSize: 11, fontWeight: '700', color: colors.primary }}>
                        看本页全部 ({allFloorEntries.length})
                      </MyText>
                    </TouchableOpacity>
                  ) : null}
                </View>

                {opTocQuery.trim().length > 0 && (fullOpScanComplete || fullOpScanLoading) ? (
                  <MyText style={{ fontSize: 11, color: colors.textSecondary, marginBottom: 4 }}>
                    匹配 {displayedFullOpEntries.length} / {displayFullOpEntries.length} 篇
                  </MyText>
                ) : null}

                <FlatList
                  ref={fullOpListRef}
                  data={displayedFullOpEntries}
                  keyExtractor={(item) => item.entry.id}
                  style={listHeightStyle}
                  keyboardShouldPersistTaps="handled"
                  initialNumToRender={20}
                  maxToRenderPerBatch={30}
                  windowSize={9}
                  getItemLayout={(_data, index) => ({
                    length: TOC_ROW_HEIGHT,
                    offset: TOC_ROW_HEIGHT * index,
                    index,
                  })}
                  onLayout={() => {
                    if (!userInteractedTocRef.current && opTocQuery.trim().length === 0) {
                      scrollListToTocIndex(fullOpListRef, displayedFullOpEntries, false);
                    }
                  }}
                  onScrollBeginDrag={() => {
                    userInteractedTocRef.current = true;
                  }}
                  onScrollToIndexFailed={(info) => {
                    fullOpListRef.current?.scrollToOffset({
                      offset: Math.max(0, TOC_ROW_HEIGHT * info.index),
                      animated: false,
                    });
                  }}
                  ListEmptyComponent={
                    <MyText
                      style={{
                        fontSize: 12,
                        color: colors.textSecondary,
                        textAlign: 'center',
                        paddingVertical: 20,
                      }}
                    >
                      没有找到匹配的楼层
                    </MyText>
                  }
                  renderItem={({ item: { entry, chapterNumber } }) => {
                    const isCurrent = Boolean(
                      currentActiveOpPid && entry.pid === currentActiveOpPid,
                    );
                    const metaHint = [
                      entry.page ? `P.${entry.page}` : '',
                      entry.floorLabel || '',
                      isCurrent ? '当前' : '',
                    ]
                      .filter(Boolean)
                      .join(' · ');
                    return (
                      <TouchableOpacity
                        onPress={() => handleSelectTocEntry(entry)}
                        style={[
                          styles.tocItem,
                          {
                            borderBottomColor: colors.divider,
                            backgroundColor: isCurrent ? colors.accentSoft : 'transparent',
                            paddingHorizontal: isCurrent ? 8 : 4,
                            borderRadius: 6,
                          },
                        ]}
                      >
                        <View style={styles.tocItemHeader}>
                          <MyText
                            style={{
                              fontSize: 11,
                              fontWeight: '700',
                              color: isCurrent ? colors.primary : colors.textSecondary,
                              minWidth: 38,
                              marginRight: 6,
                            }}
                          >
                            #{chapterNumber}
                          </MyText>
                          <MyText
                            numberOfLines={2}
                            style={{
                              flex: 1,
                              fontSize: 13,
                              lineHeight: 17,
                              fontWeight: isCurrent ? '700' : '500',
                              color: isCurrent ? colors.primary : colors.text,
                            }}
                          >
                            {entry.title}
                          </MyText>
                          {metaHint ? (
                            <MyText
                              numberOfLines={1}
                              style={{
                                fontSize: 11,
                                color: isCurrent ? colors.primary : colors.textSecondary,
                                marginLeft: 8,
                              }}
                            >
                              {metaHint}
                            </MyText>
                          ) : null}
                        </View>
                      </TouchableOpacity>
                    );
                  }}
                />
              </>
            ) : (
              <>
                {renderOpPostJumpControls()}
                {!authorOnly && allFloorEntries.length > opFloorEntries.length ? (
                  <View style={styles.floorFilterRow}>
                    <MyText style={{ fontSize: 11, color: colors.textSecondary }}>
                      {showAllFloors ? '当前显示本页全部楼层' : '仅显示贴主楼层'}
                    </MyText>
                    <TouchableOpacity
                      onPress={() => {
                        userInteractedTocRef.current = false;
                        setShowAllFloors((prev) => !prev);
                      }}
                    >
                      <MyText style={{ fontSize: 11, fontWeight: '700', color: colors.primary }}>
                        {showAllFloors ? '返回全楼目录' : `显示全部 (${allFloorEntries.length})`}
                      </MyText>
                    </TouchableOpacity>
                  </View>
                ) : null}
                <FlatList
                  ref={fallbackFloorsListRef}
                  data={fallbackFloorItems}
                  keyExtractor={(item) => item.entry.id}
                  style={fallbackListHeightStyle}
                  keyboardShouldPersistTaps="handled"
                  initialNumToRender={20}
                  maxToRenderPerBatch={30}
                  windowSize={9}
                  getItemLayout={(_data, index) => ({
                    length: TOC_ROW_HEIGHT,
                    offset: TOC_ROW_HEIGHT * index,
                    index,
                  })}
                  onLayout={() => {
                    if (!userInteractedTocRef.current) {
                      scrollListToTocIndex(fallbackFloorsListRef, fallbackFloorItems, false);
                    }
                  }}
                  onScrollBeginDrag={() => {
                    userInteractedTocRef.current = true;
                  }}
                  onScrollToIndexFailed={(info) => {
                    fallbackFloorsListRef.current?.scrollToOffset({
                      offset: Math.max(0, TOC_ROW_HEIGHT * info.index),
                      animated: false,
                    });
                  }}
                  ListEmptyComponent={
                    <MyText style={{ color: colors.textSecondary, paddingVertical: 16, textAlign: 'center' }}>
                      当前页暂无贴主楼层
                    </MyText>
                  }
                  renderItem={({ item: { entry }, index: idx }) => {
                    const isCurrent = Boolean(
                      currentActiveOpPid && entry.pid === currentActiveOpPid,
                    );
                    const showOrdinal = Boolean(
                      !(showAllFloors && !authorOnly) && authorOnly && effectiveOpMeta,
                    );
                    const ordinal = showOrdinal
                      ? computeOpPostOrdinal(currentPage, idx, effectiveOpMeta!.postsPerPage)
                      : undefined;
                    const headerLabel = ordinal
                      ? `第 ${ordinal} 次 · ${entry.floorLabel || '楼层'}${isCurrent ? ' · 当前' : ''}`
                      : `${entry.floorLabel || '楼层'} · P.${entry.page || currentPage}${isCurrent ? ' · 当前' : ''}`;
                    return (
                      <TouchableOpacity
                        onPress={() => handleSelectTocEntry(entry)}
                        style={[
                          styles.tocItem,
                          {
                            borderBottomColor: colors.divider,
                            backgroundColor: isCurrent ? colors.accentSoft : 'transparent',
                            paddingHorizontal: isCurrent ? 8 : 4,
                            borderRadius: 6,
                          },
                        ]}
                      >
                        <MyText numberOfLines={1} style={{ fontSize: 11, fontWeight: '700', color: colors.primary }}>
                          {headerLabel}
                        </MyText>
                        <MyText
                          numberOfLines={1}
                          style={{ fontSize: 13, color: colors.text, marginTop: 2 }}
                        >
                          {entry.title}
                        </MyText>
                      </TouchableOpacity>
                    );
                  }}
                />
              </>
            )}
          </View>
        )}
      </View>
    );
  };

  return (
    <View style={[styles.container, { backgroundColor: colors.readerBg }]}>
      <StatusBar
        hidden={false}
        style={theme.statusBarStyle}
        backgroundColor={hudVisible ? colors.surfaceAlt : colors.readerBg}
      />

      {/* Unobtrusive Desktop Top Toolbar */}
      {isDesktopLayout ? (
        <View
          style={[
            styles.desktopTopBar,
            { backgroundColor: colors.surfaceAlt, borderBottomColor: colors.border },
          ]}
        >
          <TouchableOpacity
            onPress={() => {
              persistProgress();
              navigation.goBack();
            }}
            style={[
              styles.desktopBarBtn,
              { backgroundColor: colors.card, borderColor: colors.border },
            ]}
          >
            <MyText style={{ color: colors.text, fontSize: 12, fontWeight: '600' }}>← 返回</MyText>
          </TouchableOpacity>

          <View style={styles.desktopTitleGroup}>
            <MyText
              numberOfLines={1}
              style={{ fontSize: 14, fontWeight: '700', color: colors.text }}
            >
              {displayTitle}
            </MyText>
            <MyText numberOfLines={1} style={{ fontSize: 11, color: colors.textSecondary }}>
              {displayAuthorName} · P.{currentPage}/{maxPage}
            </MyText>
          </View>

          <View style={styles.desktopBarActions}>
            <TouchableOpacity
              onPress={() => {
                if (activePanel === 'toc') {
                  setActivePanel('none');
                } else {
                  handleOpenToc();
                }
              }}
              style={[
                styles.desktopBarBtn,
                {
                  backgroundColor: activePanel === 'toc' ? colors.primary : colors.card,
                  borderColor: activePanel === 'toc' ? colors.primary : colors.border,
                },
              ]}
            >
              <MyText
                style={{
                  fontSize: 12,
                  fontWeight: '600',
                  color: activePanel === 'toc' ? colors.primaryText : colors.text,
                }}
              >
                目录
              </MyText>
            </TouchableOpacity>

            <TouchableOpacity
              onPress={handleToggleAuthorOnly}
              style={[
                styles.desktopBarBtn,
                {
                  backgroundColor: authorOnly ? colors.primary : colors.card,
                  borderColor: authorOnly ? colors.primary : colors.border,
                },
              ]}
            >
              <MyText
                style={{
                  fontSize: 12,
                  fontWeight: '600',
                  color: authorOnly ? colors.primaryText : colors.text,
                }}
              >
                {authorOnly ? '✓ 只看作者' : '只看作者'}
              </MyText>
            </TouchableOpacity>

            <TouchableOpacity
              onPress={handleCycleScriptConversion}
              style={[
                styles.desktopBarBtn,
                {
                  backgroundColor: scriptConversion !== 'off' ? colors.accentSoft : colors.card,
                  borderColor: scriptConversion !== 'off' ? colors.primary : colors.border,
                },
              ]}
            >
              <MyText
                style={{
                  fontSize: 12,
                  fontWeight: '600',
                  color: scriptConversion !== 'off' ? colors.primary : colors.text,
                }}
              >
                {scriptConversion === 'off' ? '简繁' : scriptConversionOption.shortLabel}
              </MyText>
            </TouchableOpacity>

            <TouchableOpacity
              onPress={() => setActivePanel(activePanel === 'typography' ? 'none' : 'typography')}
              style={[
                styles.desktopBarBtn,
                {
                  backgroundColor: activePanel === 'typography' ? colors.primary : colors.card,
                  borderColor: activePanel === 'typography' ? colors.primary : colors.border,
                },
              ]}
            >
              <MyText
                style={{
                  fontSize: 12,
                  fontWeight: '600',
                  color: activePanel === 'typography' ? colors.primaryText : colors.text,
                }}
              >
                排版
              </MyText>
            </TouchableOpacity>

            <TouchableOpacity
              onPress={() => setActivePanel(activePanel === 'theme' ? 'none' : 'theme')}
              style={[
                styles.desktopBarBtn,
                {
                  backgroundColor: activePanel === 'theme' ? colors.primary : colors.card,
                  borderColor: activePanel === 'theme' ? colors.primary : colors.border,
                },
              ]}
            >
              <MyText
                style={{
                  fontSize: 12,
                  fontWeight: '600',
                  color: activePanel === 'theme' ? colors.primaryText : colors.text,
                }}
              >
                主题
              </MyText>
            </TouchableOpacity>

            <TouchableOpacity
              onPress={handleToggleFavorite}
              style={[
                styles.desktopBarBtn,
                {
                  backgroundColor: isFavorited ? colors.accentSoft : colors.card,
                  borderColor: isFavorited ? colors.primary : colors.border,
                },
              ]}
            >
              <MyText
                style={{
                  fontSize: 12,
                  fontWeight: '700',
                  color: isFavorited ? colors.primary : colors.text,
                }}
              >
                {isFavorited ? '♥ 已藏' : '♡ 收藏'}
              </MyText>
            </TouchableOpacity>

            <TouchableOpacity
              onPress={handleToggleFullscreen}
              style={[
                styles.desktopBarBtn,
                { backgroundColor: colors.card, borderColor: colors.border },
              ]}
            >
              <MyText style={{ fontSize: 12, fontWeight: '600', color: colors.text }}>
                {isFullscreen ? '退出全屏' : '全屏'}
              </MyText>
            </TouchableOpacity>
          </View>
        </View>
      ) : null}

      {/* Main Split Workspace: Collapsible Docked Left TOC Sidebar + Reader Content */}
      <View style={styles.workspaceRow}>
        {isWideDesktop && activePanel === 'toc' ? (
          <View
            style={[
              styles.desktopTocSidebar,
              { backgroundColor: colors.card, borderRightColor: colors.border },
            ]}
          >
            {renderTocPanelContent(true)}
          </View>
        ) : null}

        {/* Reader Content */}
        <View style={styles.contentArea} onLayout={handleContentAreaLayout}>
          {loading && !parsedPage ? (
            <View style={styles.centerBox}>
              <ActivityIndicator size="large" color={colors.primary} />
              <MyText style={{ marginTop: 12, color: colors.readerTextMuted, fontSize: 14 }}>
                正在加载正文...
              </MyText>
            </View>
          ) : parsedPage?.accessDeniedReason ? (
            renderErrorOrAccessDenied(parsedPage.accessDeniedReason, true)
          ) : errorMsg && !parsedPage ? (
            renderErrorOrAccessDenied(errorMsg, false)
          ) : readerConfig.readMode === 'paged' ? (
            <NovelPagedTurnView
              ref={pagedTurnRef}
              viewportWidth={effectiveViewportWidth}
              sliceKey={`${currentPage}-${pagedSliceIndex}-${slices.length}-${isTwoPageSpread ? '2p' : '1p'}`}
              pageKey={`${tid}-${currentPage}-${authorOnly}`}
              isLoading={loading}
              hudVisible={hudVisible}
              backgroundColor={colors.readerBg}
              textMutedColor={colors.readerTextMuted}
              borderColor={colors.border}
              hasLocalPrev={hasLocalPrevSlice}
              hasLocalNext={hasLocalNextSlice}
              canGoPrevForumPage={currentPage > 1}
              canGoNextForumPage={currentPage < maxPage}
              currentPage={currentPage}
              maxPage={maxPage}
              renderPrevSlice={() => renderSpreadOrSlice(prevSliceIdx)}
              renderCurrentSlice={() => renderSpreadOrSlice(pagedSliceIndex)}
              renderNextSlice={() => renderSpreadOrSlice(nextSliceIdx)}
              onCommitPrev={handlePrevPaged}
              onCommitNext={handleNextPaged}
              onBoundaryPrev={() => Toast.show('已经是第一页了', { position: 0 })}
              onBoundaryNext={() => Toast.show('已经是最后一页了', { position: 0 })}
              onToggleHud={() => {
                if (!isDesktopLayout) {
                  setHudVisible((prev) => !prev);
                }
              }}
              onDismissHud={() => setHudVisible(false)}
            />
          ) : (
            <ScrollView
              ref={scrollViewRef}
              style={styles.container}
              contentContainerStyle={{
                paddingHorizontal: isDesktopLayout ? 24 : readerConfig.horizontalPadding,
                paddingTop: 20,
                paddingBottom: 32,
              }}
              onLayout={handleScrollViewLayout}
              onContentSizeChange={handleContentSizeChange}
              onScrollBeginDrag={handleScrollBeginDrag}
              onScroll={handleScroll}
              onScrollEndDrag={handleScrollEnd}
              onMomentumScrollEnd={handleScrollEnd}
              scrollEventThrottle={120}
              showsVerticalScrollIndicator={isDesktopLayout}
            >
              <Pressable
                onPress={isDesktopLayout ? undefined : handleScrollContentTap}
                style={{
                  width: '100%',
                  maxWidth: isDesktopLayout ? desktopMaxWidth : undefined,
                  alignSelf: 'center',
                }}
              >
                {/* Top-of-stream previous page button when resuming mid-work */}
                {firstLoadedScrollPage > 1 ? (
                  <TouchableOpacity
                    disabled={loadingMoreTop}
                    onPress={() => prependPrevScrollPage(firstLoadedScrollPage - 1)}
                    style={[
                      styles.prependPageBtn,
                      { backgroundColor: colors.surface, borderColor: colors.border },
                    ]}
                  >
                    {loadingMoreTop ? (
                      <ActivityIndicator size="small" color={colors.primary} />
                    ) : null}
                    <MyText style={{ fontSize: 13, fontWeight: '600', color: colors.primary }}>
                      {loadingMoreTop
                        ? `正在加载第 ${firstLoadedScrollPage - 1} 页...`
                        : `↑ 加载上一页 (第 ${firstLoadedScrollPage - 1} 页)`}
                    </MyText>
                  </TouchableOpacity>
                ) : null}

                {/* Thread Header inside ScrollView */}
                <View style={[styles.threadHeader, { borderBottomColor: colors.divider }]}>
                  <MyText selectable style={[styles.threadTitle, { color: colors.readerText }]}>
                    {displayTitle}
                  </MyText>
                  <View style={styles.threadMetaRow}>
                    <MyText style={{ fontSize: 12, color: colors.readerTextMuted }}>
                      作者：{displayAuthorName}
                    </MyText>
                    <MyText style={{ fontSize: 12, color: colors.readerTextMuted }}>
                      {displaySectionName ? `${displaySectionName} · ` : ''}
                      P.{currentPage} / {maxPage}
                      {authorOnly ? ' · 只看作者' : ''}
                    </MyText>
                  </View>
                </View>

                {scrollDisplaySegments.length > 0 ? (
                  scrollDisplaySegments.map((seg, segIdx) => (
                    <View
                      key={`seg-${seg.page}`}
                      onLayout={(e) => {
                        pageOffsetsRef.current[seg.page] = e.nativeEvent.layout.y;
                        pageHeightsRef.current[seg.page] = e.nativeEvent.layout.height;
                      }}
                    >
                      {segIdx > 0 ? (
                        <View style={[styles.pageBoundaryDivider, { borderColor: colors.divider }]}>
                          <View style={[styles.postSeparatorLine, { backgroundColor: colors.divider }]} />
                          <MyText
                            style={{
                              fontSize: 11,
                              fontWeight: '600',
                              color: colors.readerTextMuted,
                              marginHorizontal: 10,
                            }}
                          >
                            第 {seg.page} / {seg.parsed.maxPage || maxPage} 页
                          </MyText>
                          <View style={[styles.postSeparatorLine, { backgroundColor: colors.divider }]} />
                        </View>
                      ) : null}

                      {seg.posts.length > 0 ? (
                        seg.posts.map((post, pIdx) => (
                          <View
                            key={`${seg.page}-${post.pid || String(pIdx)}`}
                            onLayout={(e) => {
                              const relY = e.nativeEvent.layout.y;
                              postRelOffsetsRef.current[post.pid] = { page: seg.page, y: relY };
                              const segY = pageOffsetsRef.current[seg.page] ?? 0;
                              const absY = segY + relY;
                              postOffsetsRef.current[post.pid] = absY;
                              if (pendingJumpPidRef.current && pendingJumpPidRef.current === post.pid) {
                                pendingJumpPidRef.current = null;
                                lastActiveScrollPidRef.current = post.pid;
                                setTocScrollActivePid(post.pid);
                                setActiveFloorLabel(post.floorLabel || null);
                                scrollViewRef.current?.scrollTo({ y: absY, animated: true });
                              }
                            }}
                            style={styles.postContainer}
                          >
                            {!authorOnly || seg.posts.length > 1 ? (
                              <View
                                style={[
                                  styles.postMetaBar,
                                  {
                                    backgroundColor: colors.surface,
                                    borderColor: colors.divider,
                                  },
                                ]}
                              >
                                <MyText style={{ fontSize: 12, fontWeight: '700', color: colors.primary }}>
                                  {post.floorLabel} · {post.authorName}
                                </MyText>
                                <MyText style={{ fontSize: 11, color: colors.readerTextMuted }}>
                                  {post.postDate}
                                </MyText>
                              </View>
                            ) : null}

                            {post.blocks.map((block, bIdx) =>
                              renderBlock(block, `${seg.page}-${post.pid}-${bIdx}`),
                            )}
                          </View>
                        ))
                      ) : (
                        <View style={styles.emptyPostsBox}>
                          <MyText style={{ color: colors.readerTextMuted, fontSize: 14, textAlign: 'center' }}>
                            {authorOnly
                              ? `第 ${seg.page} 页暂无作者正文楼层`
                              : `第 ${seg.page} 页暂无可显示的内容`}
                          </MyText>
                        </View>
                      )}
                    </View>
                  ))
                ) : (
                  <View style={styles.emptyPostsBox}>
                    <MyText style={{ color: colors.readerTextMuted, fontSize: 14, textAlign: 'center' }}>
                      {authorOnly
                        ? '本页暂无作者正文楼层，可切换关闭“只看作者”或查看上一页/下一页'
                        : '本页暂无可显示的内容'}
                    </MyText>
                  </View>
                )}

                {/* Seamless Scroll Footer / Subtle Bottom Loading Indicator */}
                {loadingMoreBottom ? (
                  <View style={styles.bottomLoadingFooter}>
                    <ActivityIndicator size="small" color={colors.primary} />
                    <MyText style={{ fontSize: 12, color: colors.readerTextMuted }}>
                      正在加载第 {lastLoadedScrollPage + 1} 页...
                    </MyText>
                  </View>
                ) : (
                  <View style={[styles.scrollPageFooter, { borderTopColor: colors.divider }]}>
                    <TouchableOpacity
                      disabled={currentPage <= 1 || loading}
                      onPress={() => goToForumPage(currentPage - 1)}
                      style={[
                        styles.footerPageBtn,
                        {
                          backgroundColor: colors.surface,
                          borderColor: colors.border,
                          opacity: currentPage <= 1 ? 0.45 : 1,
                        },
                      ]}
                    >
                      <MyText style={{ color: colors.text, fontWeight: '600', fontSize: 13 }}>
                        上一页
                      </MyText>
                    </TouchableOpacity>

                    <MyText style={{ fontSize: 13, color: colors.readerTextMuted, fontWeight: '600' }}>
                      {lastLoadedScrollPage < maxPage
                        ? `已载至 P.${lastLoadedScrollPage} / ${maxPage}`
                        : `已达末尾 · 第 ${currentPage} / ${maxPage} 页`}
                    </MyText>

                    <TouchableOpacity
                      disabled={lastLoadedScrollPage >= maxPage || loading}
                      onPress={() => appendNextScrollPage(lastLoadedScrollPage + 1)}
                      style={[
                        styles.footerPageBtn,
                        {
                          backgroundColor: colors.surface,
                          borderColor: colors.border,
                          opacity: lastLoadedScrollPage >= maxPage ? 0.45 : 1,
                        },
                      ]}
                    >
                      <MyText style={{ color: colors.text, fontWeight: '600', fontSize: 13 }}>
                        {lastLoadedScrollPage < maxPage ? '继续加载' : '已到底'}
                      </MyText>
                    </TouchableOpacity>
                  </View>
                )}
              </Pressable>
            </ScrollView>
          )}
        </View>
      </View>

      {/* Subtle Loading Banner when switching pages */}
      {loading && parsedPage ? (
        <View style={[styles.inlineLoadingBadge, { backgroundColor: colors.surfaceAlt, borderColor: colors.border }]}>
          <ActivityIndicator size="small" color={colors.primary} />
          <MyText style={{ fontSize: 12, color: colors.text }}>翻页中...</MyText>
        </View>
      ) : null}

      {/* Always-visible Unobtrusive Bottom Status Strip */}
      <View
        pointerEvents={isDesktopLayout ? 'auto' : 'none'}
        style={[
          styles.statusStrip,
          { backgroundColor: colors.readerBg },
        ]}
      >
        <MyText
          numberOfLines={1}
          style={[styles.statusStripText, { color: colors.readerTextMuted, flex: 1 }]}
        >
          {currentChapterLabel}
        </MyText>
        {isDesktopLayout ? (
          <View style={styles.desktopStatusControls}>
            <TouchableOpacity
              disabled={currentPage <= 1 && pagedSliceIndex <= 0}
              onPress={() => {
                if (readerConfig.readMode === 'paged') {
                  handlePrevPaged();
                } else {
                  goToForumPage(currentPage - 1);
                }
              }}
              style={{ opacity: currentPage <= 1 && pagedSliceIndex <= 0 ? 0.4 : 1 }}
            >
              <MyText style={[styles.statusStripText, { color: colors.primary, fontWeight: '600' }]}>
                上一页
              </MyText>
            </TouchableOpacity>
            <MyText style={[styles.statusStripText, { color: colors.readerTextMuted }]}>
              P.{currentPage}/{maxPage}
              {readerConfig.readMode === 'paged' && slices.length > 0
                ? ` · ${pagedSliceIndex + 1}/${slices.length}`
                : ''}{' '}
              · {clockText}
            </MyText>
            <TouchableOpacity
              disabled={currentPage >= maxPage && pagedSliceIndex + pagedStep >= slices.length}
              onPress={() => {
                if (readerConfig.readMode === 'paged') {
                  handleNextPaged();
                } else {
                  goToForumPage(currentPage + 1);
                }
              }}
              style={{
                opacity:
                  currentPage >= maxPage && pagedSliceIndex + pagedStep >= slices.length ? 0.4 : 1,
              }}
            >
              <MyText style={[styles.statusStripText, { color: colors.primary, fontWeight: '600' }]}>
                下一页
              </MyText>
            </TouchableOpacity>
          </View>
        ) : (
          <MyText style={[styles.statusStripText, { color: colors.readerTextMuted }]}>
            P.{currentPage}/{maxPage}
            {readerConfig.readMode === 'paged' && slices.length > 0
              ? ` · ${pagedSliceIndex + 1}/${slices.length}`
              : ''}{' '}
            · {clockText}
          </MyText>
        )}
      </View>

      {/* Top HUD Overlay (Mobile) */}
      {!isDesktopLayout && hudVisible ? (
        <View
          style={[
            styles.topHud,
            { backgroundColor: colors.surfaceAlt, borderBottomColor: colors.border },
          ]}
        >
          <View style={styles.topHudRow}>
            <TouchableOpacity
              onPress={() => {
                persistProgress();
                navigation.goBack();
              }}
              style={[
                styles.hudPillBtn,
                { backgroundColor: colors.card, borderColor: colors.border, flexShrink: 0 },
              ]}
            >
              <MyText style={{ color: colors.text, fontSize: 13, fontWeight: '600' }}>← 返回</MyText>
            </TouchableOpacity>

            <MyText
              numberOfLines={1}
              ellipsizeMode="tail"
              style={{
                flex: 1,
                minWidth: 0,
                marginHorizontal: 4,
                fontSize: 14,
                fontWeight: '700',
                color: colors.text,
              }}
            >
              {displayTitle}
            </MyText>

            <TouchableOpacity
              onPress={handleToggleFavorite}
              style={[
                styles.hudPillBtn,
                {
                  flexShrink: 0,
                  backgroundColor: isFavorited ? colors.accentSoft : colors.card,
                  borderColor: isFavorited ? colors.primary : colors.border,
                },
              ]}
            >
              <MyText
                style={{
                  fontSize: 13,
                  fontWeight: '700',
                  color: isFavorited ? colors.primary : colors.text,
                }}
              >
                {isFavorited ? '♥ 已藏' : '♡ 收藏'}
              </MyText>
            </TouchableOpacity>
          </View>

          <View style={styles.topHudSubRow}>
            <TouchableOpacity
              onPress={handleToggleAuthorOnly}
              style={[
                styles.hudPillBtn,
                {
                  backgroundColor: authorOnly ? colors.primary : colors.card,
                  borderColor: authorOnly ? colors.primary : colors.border,
                },
              ]}
            >
              <MyText
                style={{
                  fontSize: 12,
                  fontWeight: '600',
                  color: authorOnly ? colors.primaryText : colors.text,
                }}
              >
                {authorOnly ? '✓ 只看作者' : '只看作者'}
              </MyText>
            </TouchableOpacity>

            <TouchableOpacity
              onPress={handleCycleScriptConversion}
              style={[
                styles.hudPillBtn,
                {
                  backgroundColor: scriptConversion !== 'off' ? colors.accentSoft : colors.card,
                  borderColor: scriptConversion !== 'off' ? colors.primary : colors.border,
                },
              ]}
            >
              <MyText
                style={{
                  fontSize: 12,
                  fontWeight: scriptConversion !== 'off' ? '700' : '500',
                  color: scriptConversion !== 'off' ? colors.primary : colors.text,
                }}
              >
                {scriptConversion === 'off' ? '简繁' : scriptConversionOption.shortLabel}
              </MyText>
            </TouchableOpacity>

            <TouchableOpacity
              onPress={() =>
                navigation.push('ThreadNativeWebview', { url: getMobileThreadUrl(tid) })
              }
              style={[styles.hudPillBtn, { backgroundColor: colors.card, borderColor: colors.border }]}
            >
              <MyText style={{ fontSize: 12, color: colors.text }}>原帖</MyText>
            </TouchableOpacity>

            <TouchableOpacity
              onPress={() => navigation.push('Comment', { id: tid })}
              style={[styles.hudPillBtn, { backgroundColor: colors.card, borderColor: colors.border }]}
            >
              <MyText style={{ fontSize: 12, color: colors.text }}>评论</MyText>
            </TouchableOpacity>
          </View>
        </View>
      ) : null}

      {/* Bottom HUD Overlay (Mobile) */}
      {!isDesktopLayout && hudVisible ? (
        <View
          style={[
            styles.bottomHud,
            { backgroundColor: colors.surfaceAlt, borderTopColor: colors.border },
          ]}
        >
          <View style={styles.bottomPageRow}>
            <TouchableOpacity
              disabled={currentPage <= 1}
              onPress={() => goToForumPage(currentPage - 1)}
              style={[
                styles.hudPageBtn,
                {
                  backgroundColor: colors.card,
                  borderColor: colors.border,
                  opacity: currentPage <= 1 ? 0.45 : 1,
                },
              ]}
            >
              <MyText style={{ color: colors.text, fontSize: 13, fontWeight: '600' }}>上一页</MyText>
            </TouchableOpacity>

            <MyText style={{ color: colors.text, fontSize: 13, fontWeight: '700' }}>
              P. {currentPage} / {maxPage}
              {readerConfig.readMode === 'paged' && slices.length > 0
                ? `  (屏 ${pagedSliceIndex + 1}/${slices.length})`
                : ''}
            </MyText>

            <TouchableOpacity
              disabled={currentPage >= maxPage}
              onPress={() => goToForumPage(currentPage + 1)}
              style={[
                styles.hudPageBtn,
                {
                  backgroundColor: colors.card,
                  borderColor: colors.border,
                  opacity: currentPage >= maxPage ? 0.45 : 1,
                },
              ]}
            >
              <MyText style={{ color: colors.text, fontSize: 13, fontWeight: '600' }}>下一页</MyText>
            </TouchableOpacity>
          </View>

          <View style={styles.bottomActionsRow}>
            <TouchableOpacity
              onPress={handleOpenToc}
              style={[styles.bottomTabBtn, { backgroundColor: colors.card, borderColor: colors.border }]}
            >
              <MyText style={{ color: colors.text, fontSize: 13, fontWeight: '600' }}>目录</MyText>
            </TouchableOpacity>

            <TouchableOpacity
              onPress={() => setActivePanel('typography')}
              style={[styles.bottomTabBtn, { backgroundColor: colors.card, borderColor: colors.border }]}
            >
              <MyText style={{ color: colors.text, fontSize: 13, fontWeight: '600' }}>排版</MyText>
            </TouchableOpacity>

            <TouchableOpacity
              onPress={() => setActivePanel('theme')}
              style={[styles.bottomTabBtn, { backgroundColor: colors.card, borderColor: colors.border }]}
            >
              <MyText style={{ color: colors.text, fontSize: 13, fontWeight: '600' }}>主题</MyText>
            </TouchableOpacity>
          </View>
        </View>
      ) : null}

      {/* Modal 1: 目录 / 楼主发帖直达 (used on mobile or narrow viewport < 960px) */}
      <Modal
        visible={activePanel === 'toc' && !isWideDesktop}
        transparent
        animationType="slide"
        onRequestClose={() => setActivePanel('none')}
      >
        <Pressable style={styles.modalBackdrop} onPress={() => setActivePanel('none')}>
          <Pressable
            onPress={() => {}}
            style={[
              styles.sheetCard,
              {
                backgroundColor: colors.card,
                borderColor: colors.border,
                maxWidth: isDesktopLayout ? 520 : undefined,
                alignSelf: isDesktopLayout ? 'center' : undefined,
                width: isDesktopLayout ? '100%' : undefined,
              },
            ]}
          >
            {renderTocPanelContent(false)}
          </Pressable>
        </Pressable>
      </Modal>

      {/* Modal 2: 排版设置 */}
      <Modal
        visible={activePanel === 'typography'}
        transparent
        animationType="slide"
        onRequestClose={() => setActivePanel('none')}
      >
        <Pressable style={styles.modalBackdrop} onPress={() => setActivePanel('none')}>
          <Pressable
            onPress={() => {}}
            style={[
              styles.sheetCard,
              {
                backgroundColor: colors.card,
                borderColor: colors.border,
                maxWidth: isDesktopLayout ? 520 : undefined,
                alignSelf: isDesktopLayout ? 'center' : undefined,
                width: isDesktopLayout ? '100%' : undefined,
              },
            ]}
          >
            <View style={styles.sheetHeader}>
              <MyText style={[styles.sheetTitle, { color: colors.text }]}>阅读排版设置</MyText>
              <TouchableOpacity onPress={() => setActivePanel('none')}>
                <MyText style={{ color: colors.primary, fontWeight: '700' }}>完成</MyText>
              </TouchableOpacity>
            </View>

            {/* Font Size */}
            <View style={styles.settingRow}>
              <MyText style={[styles.settingLabel, { color: colors.text }]}>字号</MyText>
              <View style={styles.stepperRow}>
                <TouchableOpacity
                  onPress={() =>
                    updateNovelReaderConfig({
                      fontSize: Math.max(14, readerConfig.fontSize - 1),
                    })
                  }
                  style={[styles.stepBtn, { backgroundColor: colors.surface, borderColor: colors.border }]}
                >
                  <MyText style={{ color: colors.text, fontWeight: '700' }}>A-</MyText>
                </TouchableOpacity>
                <MyText style={[styles.stepVal, { color: colors.text }]}>
                  {readerConfig.fontSize}
                </MyText>
                <TouchableOpacity
                  onPress={() =>
                    updateNovelReaderConfig({
                      fontSize: Math.min(28, readerConfig.fontSize + 1),
                    })
                  }
                  style={[styles.stepBtn, { backgroundColor: colors.surface, borderColor: colors.border }]}
                >
                  <MyText style={{ color: colors.text, fontWeight: '700' }}>A+</MyText>
                </TouchableOpacity>
              </View>
            </View>

            {/* Line Height */}
            <View style={styles.settingRow}>
              <MyText style={[styles.settingLabel, { color: colors.text }]}>行距</MyText>
              <View style={styles.stepperRow}>
                <TouchableOpacity
                  onPress={() =>
                    updateNovelReaderConfig({
                      lineHeight: Math.max(1.4, Number((readerConfig.lineHeight - 0.1).toFixed(2))),
                    })
                  }
                  style={[styles.stepBtn, { backgroundColor: colors.surface, borderColor: colors.border }]}
                >
                  <MyText style={{ color: colors.text, fontWeight: '700' }}>-</MyText>
                </TouchableOpacity>
                <MyText style={[styles.stepVal, { color: colors.text }]}>
                  {readerConfig.lineHeight.toFixed(1)}
                </MyText>
                <TouchableOpacity
                  onPress={() =>
                    updateNovelReaderConfig({
                      lineHeight: Math.min(2.2, Number((readerConfig.lineHeight + 0.1).toFixed(2))),
                    })
                  }
                  style={[styles.stepBtn, { backgroundColor: colors.surface, borderColor: colors.border }]}
                >
                  <MyText style={{ color: colors.text, fontWeight: '700' }}>+</MyText>
                </TouchableOpacity>
              </View>
            </View>

            {/* Paragraph Spacing */}
            <View style={styles.settingRow}>
              <MyText style={[styles.settingLabel, { color: colors.text }]}>段距</MyText>
              <View style={styles.stepperRow}>
                <TouchableOpacity
                  onPress={() =>
                    updateNovelReaderConfig({
                      paragraphSpacing: Math.max(8, readerConfig.paragraphSpacing - 2),
                    })
                  }
                  style={[styles.stepBtn, { backgroundColor: colors.surface, borderColor: colors.border }]}
                >
                  <MyText style={{ color: colors.text, fontWeight: '700' }}>-</MyText>
                </TouchableOpacity>
                <MyText style={[styles.stepVal, { color: colors.text }]}>
                  {readerConfig.paragraphSpacing}
                </MyText>
                <TouchableOpacity
                  onPress={() =>
                    updateNovelReaderConfig({
                      paragraphSpacing: Math.min(28, readerConfig.paragraphSpacing + 2),
                    })
                  }
                  style={[styles.stepBtn, { backgroundColor: colors.surface, borderColor: colors.border }]}
                >
                  <MyText style={{ color: colors.text, fontWeight: '700' }}>+</MyText>
                </TouchableOpacity>
              </View>
            </View>

            {/* Horizontal Padding */}
            <View style={styles.settingRow}>
              <MyText style={[styles.settingLabel, { color: colors.text }]}>页边距</MyText>
              <View style={styles.stepperRow}>
                <TouchableOpacity
                  onPress={() =>
                    updateNovelReaderConfig({
                      horizontalPadding: Math.max(16, readerConfig.horizontalPadding - 2),
                    })
                  }
                  style={[styles.stepBtn, { backgroundColor: colors.surface, borderColor: colors.border }]}
                >
                  <MyText style={{ color: colors.text, fontWeight: '700' }}>-</MyText>
                </TouchableOpacity>
                <MyText style={[styles.stepVal, { color: colors.text }]}>
                  {readerConfig.horizontalPadding}
                </MyText>
                <TouchableOpacity
                  onPress={() =>
                    updateNovelReaderConfig({
                      horizontalPadding: Math.min(36, readerConfig.horizontalPadding + 2),
                    })
                  }
                  style={[styles.stepBtn, { backgroundColor: colors.surface, borderColor: colors.border }]}
                >
                  <MyText style={{ color: colors.text, fontWeight: '700' }}>+</MyText>
                </TouchableOpacity>
              </View>
            </View>

            {/* Desktop Column Width (560..1040) */}
            {isDesktopLayout ? (
              <View style={styles.settingRow}>
                <MyText style={[styles.settingLabel, { color: colors.text }]}>正文栏宽</MyText>
                <View style={styles.stepperRow}>
                  <TouchableOpacity
                    onPress={() =>
                      updateNovelReaderConfig({
                        desktopMaxWidth: Math.max(560, desktopMaxWidth - 40),
                      })
                    }
                    style={[styles.stepBtn, { backgroundColor: colors.surface, borderColor: colors.border }]}
                  >
                    <MyText style={{ color: colors.text, fontWeight: '700' }}>-</MyText>
                  </TouchableOpacity>
                  <MyText style={[styles.stepVal, { color: colors.text, minWidth: 46 }]}>
                    {desktopMaxWidth}
                  </MyText>
                  <TouchableOpacity
                    onPress={() =>
                      updateNovelReaderConfig({
                        desktopMaxWidth: Math.min(1040, desktopMaxWidth + 40),
                      })
                    }
                    style={[styles.stepBtn, { backgroundColor: colors.surface, borderColor: colors.border }]}
                  >
                    <MyText style={{ color: colors.text, fontWeight: '700' }}>+</MyText>
                  </TouchableOpacity>
                </View>
              </View>
            ) : null}

            {/* First Line Indent */}
            <View style={styles.settingRow}>
              <MyText style={[styles.settingLabel, { color: colors.text }]}>段首缩进</MyText>
              <TouchableOpacity
                onPress={() =>
                  updateNovelReaderConfig({ firstLineIndent: !readerConfig.firstLineIndent })
                }
                style={[
                  styles.modeBtn,
                  {
                    backgroundColor: readerConfig.firstLineIndent ? colors.primary : colors.surface,
                    borderColor: readerConfig.firstLineIndent ? colors.primary : colors.border,
                  },
                ]}
              >
                <MyText
                  style={{
                    color: readerConfig.firstLineIndent ? colors.primaryText : colors.text,
                    fontWeight: '600',
                    fontSize: 13,
                  }}
                >
                  {readerConfig.firstLineIndent ? '已开启（两格）' : '已关闭'}
                </MyText>
              </TouchableOpacity>
            </View>

            {/* Reading Mode */}
            <View style={styles.settingRow}>
              <MyText style={[styles.settingLabel, { color: colors.text }]}>阅读模式</MyText>
              <View style={styles.stepperRow}>
                <TouchableOpacity
                  onPress={() => updateNovelReaderConfig({ readMode: 'scroll' })}
                  style={[
                    styles.modeBtn,
                    {
                      backgroundColor:
                        readerConfig.readMode === 'scroll' ? colors.primary : colors.surface,
                      borderColor:
                        readerConfig.readMode === 'scroll' ? colors.primary : colors.border,
                    },
                  ]}
                >
                  <MyText
                    style={{
                      color:
                        readerConfig.readMode === 'scroll' ? colors.primaryText : colors.text,
                      fontWeight: '600',
                      fontSize: 13,
                    }}
                  >
                    滚动阅读
                  </MyText>
                </TouchableOpacity>

                <TouchableOpacity
                  onPress={() => updateNovelReaderConfig({ readMode: 'paged' })}
                  style={[
                    styles.modeBtn,
                    {
                      backgroundColor:
                        readerConfig.readMode === 'paged' ? colors.primary : colors.surface,
                      borderColor:
                        readerConfig.readMode === 'paged' ? colors.primary : colors.border,
                    },
                  ]}
                >
                  <MyText
                    style={{
                      color:
                        readerConfig.readMode === 'paged' ? colors.primaryText : colors.text,
                      fontWeight: '600',
                      fontSize: 13,
                    }}
                  >
                    分页翻页
                  </MyText>
                </TouchableOpacity>
              </View>
            </View>

            {/* Desktop Two-Page Spread Toggle */}
            {isDesktopLayout && readerConfig.readMode === 'paged' ? (
              <View style={styles.settingRow}>
                <MyText style={[styles.settingLabel, { color: colors.text }]}>宽屏双页</MyText>
                <TouchableOpacity
                  onPress={() =>
                    updateNovelReaderConfig({ desktopTwoPage: !readerConfig.desktopTwoPage })
                  }
                  style={[
                    styles.modeBtn,
                    {
                      backgroundColor: readerConfig.desktopTwoPage ? colors.primary : colors.surface,
                      borderColor: readerConfig.desktopTwoPage ? colors.primary : colors.border,
                    },
                  ]}
                >
                  <MyText
                    style={{
                      color: readerConfig.desktopTwoPage ? colors.primaryText : colors.text,
                      fontWeight: '600',
                      fontSize: 13,
                    }}
                  >
                    {readerConfig.desktopTwoPage ? '已开启（≥1180px）' : '已关闭'}
                  </MyText>
                </TouchableOpacity>
              </View>
            ) : null}

            {/* Script Conversion (简繁转换) */}
            <View style={styles.settingRow}>
              <MyText style={[styles.settingLabel, { color: colors.text }]}>简繁转换</MyText>
              <View style={styles.stepperRow}>
                {SCRIPT_CONVERSION_OPTIONS.map((opt) => {
                  const active = scriptConversion === opt.value;
                  return (
                    <TouchableOpacity
                      key={opt.value}
                      onPress={() => {
                        setScriptConversionMode(opt.value);
                        Toast.show(`已切换为：${opt.label}`, { position: 0 });
                      }}
                      style={[
                        styles.modeBtn,
                        {
                          backgroundColor: active ? colors.primary : colors.surface,
                          borderColor: active ? colors.primary : colors.border,
                        },
                      ]}
                    >
                      <MyText
                        style={{
                          color: active ? colors.primaryText : colors.text,
                          fontWeight: '600',
                          fontSize: 13,
                        }}
                      >
                        {opt.shortLabel}
                      </MyText>
                    </TouchableOpacity>
                  );
                })}
              </View>
            </View>
          </Pressable>
        </Pressable>
      </Modal>

      {/* Modal 3: 主题快速切换 */}
      <Modal
        visible={activePanel === 'theme'}
        transparent
        animationType="slide"
        onRequestClose={() => setActivePanel('none')}
      >
        <Pressable style={styles.modalBackdrop} onPress={() => setActivePanel('none')}>
          <Pressable
            onPress={() => {}}
            style={[
              styles.sheetCard,
              {
                backgroundColor: colors.card,
                borderColor: colors.border,
                maxWidth: isDesktopLayout ? 560 : undefined,
                alignSelf: isDesktopLayout ? 'center' : undefined,
                width: isDesktopLayout ? '100%' : undefined,
              },
            ]}
          >
            <View style={styles.sheetHeader}>
              <MyText style={[styles.sheetTitle, { color: colors.text }]}>
                阅读主题 ({THEMES.length})
              </MyText>
              <TouchableOpacity onPress={() => setActivePanel('none')}>
                <MyText style={{ color: colors.primary, fontWeight: '700' }}>完成</MyText>
              </TouchableOpacity>
            </View>

            <ScrollView style={{ maxHeight: 380 }} showsVerticalScrollIndicator={false}>
              <MyText style={[styles.sheetSectionLabel, { color: colors.textSecondary }]}>
                日间主题 ({lightThemes.length})
              </MyText>
              <View style={styles.themeGrid}>
                {lightThemes.map((t) => {
                  const active = t.id === theme.id;
                  return (
                    <TouchableOpacity
                      key={t.id}
                      onPress={() => setThemeId(t.id)}
                      style={[
                        styles.themeOption,
                        {
                          backgroundColor: t.colors.readerBg,
                          borderColor: active ? colors.primary : t.colors.border,
                          borderWidth: active ? 2 : 1,
                        },
                      ]}
                    >
                      <View style={styles.themeSwatchRow}>
                        <View
                          style={[
                            styles.themeDot,
                            { backgroundColor: t.colors.primary, borderColor: t.colors.border },
                          ]}
                        />
                        <MyText
                          style={{
                            fontSize: 13,
                            fontWeight: '700',
                            color: t.colors.readerText,
                          }}
                        >
                          {t.name}
                        </MyText>
                      </View>
                      <MyText
                        numberOfLines={1}
                        style={{ fontSize: 11, color: t.colors.readerTextMuted, marginTop: 4 }}
                      >
                        {t.subtitle}
                      </MyText>
                    </TouchableOpacity>
                  );
                })}
              </View>

              <MyText
                style={[styles.sheetSectionLabel, { color: colors.textSecondary, marginTop: 12 }]}
              >
                夜间主题 ({darkThemes.length})
              </MyText>
              <View style={styles.themeGrid}>
                {darkThemes.map((t) => {
                  const active = t.id === theme.id;
                  return (
                    <TouchableOpacity
                      key={t.id}
                      onPress={() => setThemeId(t.id)}
                      style={[
                        styles.themeOption,
                        {
                          backgroundColor: t.colors.readerBg,
                          borderColor: active ? colors.primary : t.colors.border,
                          borderWidth: active ? 2 : 1,
                        },
                      ]}
                    >
                      <View style={styles.themeSwatchRow}>
                        <View
                          style={[
                            styles.themeDot,
                            { backgroundColor: t.colors.primary, borderColor: t.colors.border },
                          ]}
                        />
                        <MyText
                          style={{
                            fontSize: 13,
                            fontWeight: '700',
                            color: t.colors.readerText,
                          }}
                        >
                          {t.name}
                        </MyText>
                      </View>
                      <MyText
                        numberOfLines={1}
                        style={{ fontSize: 11, color: t.colors.readerTextMuted, marginTop: 4 }}
                      >
                        {t.subtitle}
                      </MyText>
                    </TouchableOpacity>
                  );
                })}
              </View>
            </ScrollView>
          </Pressable>
        </Pressable>
      </Modal>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  workspaceRow: {
    flex: 1,
    flexDirection: 'row',
    minHeight: 0,
  },
  desktopTopBar: {
    height: 46,
    paddingHorizontal: 14,
    borderBottomWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  desktopTitleGroup: {
    flex: 1,
    minWidth: 0,
    gap: 1,
  },
  desktopBarActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  desktopBarBtn: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 6,
    borderWidth: 1,
  },
  desktopTocSidebar: {
    width: 300,
    minHeight: 0,
    overflow: 'hidden',
    borderRightWidth: 1,
    padding: 12,
  },
  sidebarInner: {
    flex: 1,
    minHeight: 0,
  },
  contentArea: {
    flex: 1,
    minWidth: 0,
  },
  centerBox: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  errorCard: {
    width: '100%',
    maxWidth: 340,
    borderRadius: 14,
    borderWidth: 1,
    padding: 20,
    alignItems: 'center',
    gap: 12,
  },
  errorCardTitle: {
    fontSize: 16,
    fontWeight: '700',
  },
  errorCardMsg: {
    fontSize: 13,
    textAlign: 'center',
    lineHeight: 20,
  },
  errorActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: 8,
  },
  errorActionBtn: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 8,
  },
  threadHeader: {
    paddingBottom: 14,
    marginBottom: 16,
    borderBottomWidth: StyleSheet.hairlineWidth,
    gap: 8,
  },
  threadTitle: {
    fontSize: 21,
    fontWeight: '700',
    lineHeight: 30,
  },
  threadMetaRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 8,
  },
  postContainer: {
    marginBottom: 18,
  },
  postMetaBar: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    borderWidth: 1,
    marginBottom: 12,
  },
  quoteBlock: {
    borderLeftWidth: 3,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 6,
  },
  spoilerBlock: {
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  emptyPostsBox: {
    paddingVertical: 48,
    paddingHorizontal: 16,
  },
  prependPageBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 10,
    paddingHorizontal: 14,
    borderRadius: 8,
    borderWidth: 1,
    marginBottom: 16,
  },
  pageBoundaryDivider: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 8,
    marginBottom: 18,
  },
  bottomLoadingFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 18,
  },
  scrollPageFooter: {
    marginTop: 16,
    paddingTop: 16,
    borderTopWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  footerPageBtn: {
    paddingHorizontal: 18,
    paddingVertical: 9,
    borderRadius: 8,
    borderWidth: 1,
  },
  pagedContainer: {
    flex: 1,
  },
  pagedInner: {
    flex: 1,
  },
  postSeparatorRow: {
    height: 22,
    flexDirection: 'row',
    alignItems: 'center',
  },
  postSeparatorLine: {
    flex: 1,
    height: StyleSheet.hairlineWidth,
  },
  sliceHeader: {
    paddingBottom: 8,
    marginBottom: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    gap: 4,
  },
  sliceBody: {
    flex: 1,
  },
  inlineLoadingBadge: {
    position: 'absolute',
    top: 16,
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 16,
    borderWidth: 1,
    zIndex: 20,
    elevation: 6,
  },
  statusStrip: {
    height: 26,
    paddingHorizontal: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: 'transparent',
  },
  desktopStatusControls: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  statusStripText: {
    fontSize: 11,
  },
  topHud: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    paddingHorizontal: 12,
    paddingTop: 10,
    paddingBottom: 10,
    borderBottomWidth: 1,
    gap: 8,
  },
  topHudRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  topHudSubRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  hudPillBtn: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    borderWidth: 1,
  },
  bottomHud: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    paddingHorizontal: 12,
    paddingTop: 10,
    paddingBottom: 14,
    borderTopWidth: 1,
    gap: 10,
  },
  bottomPageRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  hudPageBtn: {
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 8,
    borderWidth: 1,
  },
  bottomActionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  bottomTabBtn: {
    flex: 1,
    paddingVertical: 9,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: 'center',
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.45)',
    justifyContent: 'flex-end',
  },
  sheetCard: {
    borderTopLeftRadius: 16,
    borderTopRightRadius: 16,
    borderWidth: 1,
    paddingHorizontal: 16,
    paddingTop: 14,
    paddingBottom: 24,
  },
  sheetHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
  },
  sheetTitle: {
    fontSize: 16,
    fontWeight: '700',
  },
  sheetSectionLabel: {
    fontSize: 12,
    fontWeight: '600',
    marginBottom: 6,
  },
  pageJumpRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 6,
  },
  pageJumpInput: {
    width: 72,
    height: 32,
    borderRadius: 8,
    borderWidth: 1,
    paddingHorizontal: 8,
    paddingVertical: 0,
    fontSize: 13,
    textAlign: 'center',
  },
  pageJumpBtn: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 8,
  },
  tocHeaderRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  opJumpBlock: {
    marginBottom: 8,
  },
  opJumpLoadingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 12,
  },
  opOrdinalRow: {
    gap: 8,
    paddingVertical: 4,
  },
  opOrdinalChip: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 10,
    borderWidth: 1,
  },
  chapterSearchBox: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    height: 34,
    borderRadius: 8,
    borderWidth: 1,
    paddingHorizontal: 10,
  },
  chapterSearchInput: {
    flex: 1,
    fontSize: 13,
    paddingVertical: 0,
  },
  chapterClearBtn: {
    paddingLeft: 8,
    paddingVertical: 2,
  },
  tocActionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingBottom: 8,
  },
  tocActionChip: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
    borderWidth: 1,
  },
  tocTabRow: {
    flexDirection: 'row',
    borderRadius: 10,
    borderWidth: 1,
    padding: 3,
    marginTop: 6,
    marginBottom: 8,
    gap: 4,
  },
  tocTabBtn: {
    flex: 1,
    paddingVertical: 6,
    borderRadius: 7,
    alignItems: 'center',
  },
  tocItemHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  floorFilterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 4,
  },
  tocItem: {
    height: TOC_ROW_HEIGHT,
    justifyContent: 'center',
    paddingVertical: 4,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  settingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 8,
  },
  settingLabel: {
    fontSize: 14,
    fontWeight: '600',
  },
  stepperRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  stepBtn: {
    width: 38,
    height: 34,
    borderRadius: 8,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepVal: {
    minWidth: 36,
    textAlign: 'center',
    fontSize: 14,
    fontWeight: '700',
  },
  modeBtn: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 8,
    borderWidth: 1,
  },
  themeGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
  },
  themeOption: {
    width: '48%',
    borderRadius: 10,
    padding: 10,
  },
  themeSwatchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  themeDot: {
    width: 14,
    height: 14,
    borderRadius: 7,
    borderWidth: 1,
  },
});

export default NovelReaderScreen;

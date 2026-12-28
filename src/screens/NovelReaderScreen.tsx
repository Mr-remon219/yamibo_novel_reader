import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Modal,
  NativeScrollEvent,
  NativeSyntheticEvent,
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
import { VolumeManager } from 'react-native-volume-manager';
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
import { LOGIN_URL, buildFindPostUrl, getMobileThreadUrl } from '../constants/urls';
import { appStore } from '../store/appStore';
import {
  getNovelThreadPage,
  getNovelThreadPageByUrl,
  saveNovelReadProgress,
  setScriptConversionMode,
  setThemeId,
  toggleThreadFavorite,
  updateNovelReaderConfig,
  webViewRedirectTo,
} from '../utils';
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

  // Initialize from saved progress once on mount
  const initialSaved = useMemo(() => appStore.novelReadProgress[tid], [tid]);
  const [currentPage, setCurrentPage] = useState<number>(initialSaved?.page ?? 1);
  const [authorOnly, setAuthorOnly] = useState<boolean>(
    initialSaved?.authorOnly ?? snap.config.novelReader.authorOnly,
  );
  const [resolvedAuthorId, setResolvedAuthorId] = useState<string | undefined>(paramAuthorId);

  const [parsedPage, setParsedPage] = useState<ParsedNovelThreadPage | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [hudVisible, setHudVisible] = useState<boolean>(false);
  const [activePanel, setActivePanel] = useState<ActivePanel>('none');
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
  const opPagesMapRef = useRef<Map<number, ParsedNovelThreadPage>>(new Map());
  const opScanSeqRef = useRef<number>(0);
  const hasAutoScrolledFullOpRef = useRef<boolean>(false);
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
  const postOffsetsRef = useRef<Record<string, number>>({});
  const lastActiveScrollPidRef = useRef<string | null>(null);
  const requestSeqRef = useRef<number>(0);

  const isFavorited = useMemo(
    () => snap.favorites.some((item) => item.id === tid),
    [snap.favorites, tid],
  );

  // Clock ticker for unobtrusive status bar
  useEffect(() => {
    const timer = setInterval(() => {
      setClockText(formatClock(new Date()));
    }, 30000);
    return () => clearInterval(timer);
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
      const scrollable = Math.max(1, m.contentHeight - m.layoutHeight);
      const computedRatio =
        m.contentHeight > m.layoutHeight
          ? Math.max(0, Math.min(1, m.offsetY / scrollable))
          : 0;
      const effectiveRatio =
        overrides?.scrollRatio ??
        (pendingScrollRatioRef.current !== null ? pendingScrollRatioRef.current : computedRatio);

      const activeChapter =
        overrides?.chapterTitle ??
        parsedPage?.posts.find((p) => p.chapterTitle)?.chapterTitle;

      saveNovelReadProgress(
        {
          tid,
          page: overrides?.page ?? currentPage,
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
      currentPage,
      authorOnly,
      pagedSliceIndex,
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
    (result: ParsedNovelThreadPage, effectiveAuthorOnly?: boolean) => {
      const isAuthorOnlyPage =
        typeof effectiveAuthorOnly === 'boolean' ? effectiveAuthorOnly : authorOnlyRef.current;
      setParsedPage(result);
      setCurrentPage(result.currentPage);
      if (result.authorId) {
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

  const loadThreadPage = useCallback(
    async (
      targetPage: number,
      targetAuthorOnly: boolean,
      authorIdHint?: string,
      opts?: { skipCache?: boolean; resetPosition?: boolean },
    ) => {
      const seq = ++requestSeqRef.current;
      setLoading(true);
      setErrorMsg(null);
      postOffsetsRef.current = {};
      lastActiveScrollPidRef.current = null;
      setRevealedSpoilers({});
      hasRestoredScrollRef.current = false;

      if (opts?.resetPosition) {
        pendingScrollRatioRef.current = 0;
        scrollMetricsRef.current.offsetY = 0;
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
        applyLoadedPage(result, targetAuthorOnly);
      } catch (err) {
        if (seq !== requestSeqRef.current) return;
        const msg = err instanceof Error ? err.message : String(err || '正文加载失败');
        setErrorMsg(msg);
        if (parsedPage) {
          Toast.show(`加载失败：${msg}`, { position: 0 });
        }
      } finally {
        if (seq === requestSeqRef.current) {
          setLoading(false);
        }
      }
    },
    [tid, applyLoadedPage, parsedPage],
  );

  // Initial load on mount (and reset per-thread refs if tid changes)
  useEffect(() => {
    requestSeqRef.current += 1;
    opScanSeqRef.current += 1;
    opPagesMapRef.current = new Map();
    hasAutoScrolledFullOpRef.current = false;
    setThreadTocEntries([]);
    setTocLoading(false);
    setOpMeta(null);
    setOpMetaLoading(false);
    setOpOrdinalInput('');
    setTocScrollActivePid(null);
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

  const effectiveViewportWidth = pagedViewport.width > 0 ? pagedViewport.width : windowWidth;
  const effectiveViewportHeight =
    pagedViewport.height > 0 ? pagedViewport.height : Math.max(320, windowHeight - 90);

  const firstSliceHeaderHeight = useMemo(() => {
    const firstNonEmptyPost = displayPosts.find(
      (p) => p.blocks && p.blocks.length > 0,
    );
    const firstTitle =
      firstNonEmptyPost?.chapterTitle ||
      convertChinese(parsedPage?.title || paramTitle || `主题 ${tid}`, scriptConversion);
    const usableW = Math.max(160, effectiveViewportWidth - readerConfig.horizontalPadding * 2);
    const lines = wrapTextToVisualLines(firstTitle, usableW, 13, 0, 1.06);
    const titleLines = Math.max(1, Math.min(2, lines.length));
    // titleLines * ~19 + gap(4) + metaLine(16) + paddingBottom(8) + marginBottom(12)
    return titleLines * 19 + 40;
  }, [
    displayPosts,
    parsedPage?.title,
    paramTitle,
    tid,
    scriptConversion,
    effectiveViewportWidth,
    readerConfig.horizontalPadding,
  ]);

  const paginationLayout = useMemo(
    () => ({
      contentWidth: Math.max(160, effectiveViewportWidth - readerConfig.horizontalPadding * 2),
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
      effectiveViewportWidth,
      effectiveViewportHeight,
      readerConfig.horizontalPadding,
      readerConfig.fontSize,
      readerConfig.lineHeight,
      readerConfig.paragraphSpacing,
      readerConfig.firstLineIndent,
      firstSliceHeaderHeight,
    ],
  );

  const slices: NovelPagedSlice[] = useMemo(() => {
    if (displayPosts.length === 0) {
      return [];
    }
    return paginateNovelBlocks(displayPosts, { layout: paginationLayout });
  }, [displayPosts, paginationLayout]);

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
      resolvedIdx = maxIdx;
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
      const measuredY = postOffsetsRef.current[jumpPid];
      if (typeof measuredY === 'number') {
        pendingJumpPidRef.current = null;
        scrollViewRef.current?.scrollTo({ y: measuredY, animated: true });
      }
    }

    const m = scrollMetricsRef.current;
    const scrollable = Math.max(1, m.contentHeight - m.layoutHeight);
    const computedRatio =
      m.contentHeight > m.layoutHeight
        ? Math.max(0, Math.min(1, m.offsetY / scrollable))
        : 0;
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
  }, [slices, parsedPage, readerConfig.readMode, tid, paramTitle, paramAuthorName, paramFid, resolvedAuthorId, paramAuthorId]);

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
      scrollViewRef.current?.scrollTo({ y: targetY, animated: false });
    }
  }, [readerConfig.readMode, loading]);

  const handleContentSizeChange = useCallback(
    (_w: number, h: number) => {
      scrollMetricsRef.current.contentHeight = h;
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
    lastActiveScrollPidRef.current = null;
  }, []);

  const handleScroll = useCallback((e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const { contentOffset, contentSize, layoutMeasurement } = e.nativeEvent;
    scrollMetricsRef.current = {
      offsetY: contentOffset.y,
      contentHeight: contentSize.height,
      layoutHeight: layoutMeasurement.height,
    };
  }, []);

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
    pagedSliceIndexRef.current = 0;
    setPagedSliceIndex(0);
    pagedAnchorRef.current = null;
    pendingJumpPidRef.current = null;
    pendingJumpToLastSliceRef.current = false;
    pendingScrollRatioRef.current = 0;
    scrollMetricsRef.current.offsetY = 0;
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
    const curIdx = pagedSliceIndexRef.current;
    if (curIdx > 0) {
      const nextIdx = curIdx - 1;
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
  }, [loading, tid, currentPage, slices, parsedPage?.currentPage, parsedPage?.posts, persistProgress, goToForumPage]);

  const handleNextPaged = useCallback((): boolean => {
    if (loading) return false;
    const maxP = parsedPage?.maxPage || 1;
    const curIdx = pagedSliceIndexRef.current;
    if (curIdx < slices.length - 1) {
      const nextIdx = curIdx + 1;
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
  }, [loading, tid, slices, currentPage, parsedPage?.currentPage, parsedPage?.maxPage, parsedPage?.posts, persistProgress, goToForumPage]);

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
      if (currentPage > 1) {
        goToForumPage(currentPage - 1);
      } else {
        Toast.show('已经在顶部', { position: 0 });
      }
    } else {
      const nextY = Math.max(0, offsetY - Math.max(200, layoutHeight * 0.8));
      scrollViewRef.current?.scrollTo({ y: nextY, animated: true });
    }
  }, [readerConfig.readMode, handlePrevPaged, currentPage, goToForumPage]);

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
      if (currentPage < (parsedPage?.maxPage || 1)) {
        goToForumPage(currentPage + 1);
      } else {
        Toast.show('已到本页末尾', { position: 0 });
      }
    } else {
      const nextY = Math.min(maxY, offsetY + Math.max(200, layoutHeight * 0.8));
      scrollViewRef.current?.scrollTo({ y: nextY, animated: true });
    }
  }, [readerConfig.readMode, handleNextPaged, currentPage, parsedPage?.maxPage, goToForumPage]);

  const volumePrevRef = useRef(handleVolumePrev);
  const volumeNextRef = useRef(handleVolumeNext);
  volumePrevRef.current = handleVolumePrev;
  volumeNextRef.current = handleVolumeNext;

  // Volume key paging when volPaging is enabled and screen is focused
  useEffect(() => {
    if (!snap.config.volPaging || !isFocused) {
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

        case 'image':
          return (
            <NovelInlineImage
              key={key}
              url={block.url}
              horizontalPadding={readerConfig.horizontalPadding}
            />
          );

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
    [readerConfig, colors, revealedSpoilers, toggleSpoiler],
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
    if (readerConfig.readMode === 'scroll' && parsedPage && parsedPage.posts.length > 0) {
      let activePid = lastActiveScrollPidRef.current;
      if (!activePid) {
        const threshold = scrollMetricsRef.current.offsetY + 60;
        let candidate: string | null = null;
        for (const p of parsedPage.posts) {
          const y = postOffsetsRef.current[p.pid];
          if (typeof y === 'number' && y <= threshold) {
            candidate = p.pid;
          }
        }
        activePid = candidate || parsedPage.posts[0].pid;
      }
      setTocScrollActivePid(activePid);
    } else {
      setTocScrollActivePid(null);
    }
    setTocTab(hasExplicitToc ? 'directory' : 'floors');
    setChapterQuery('');
    setOpTocQuery('');
    setOpOrdinalInput('');
    hasAutoScrolledFullOpRef.current = false;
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
  ]);

  const handleJumpToPost = useCallback(
    (post: NovelPost, postIdx: number) => {
      setActivePanel('none');
      setHudVisible(false);

      if (readerConfig.readMode === 'paged') {
        const targetSliceIdx = slices.findIndex(
          (s) => s.postPid === post.pid || Boolean(s.postPids?.includes(post.pid)),
        );
        if (targetSliceIdx >= 0) {
          pagedSliceIndexRef.current = targetSliceIdx;
          setPagedSliceIndex(targetSliceIdx);
          const nextAnchor = getSliceAnchor(slices, targetSliceIdx);
          const curPageKey = `${tid}-${parsedPage?.currentPage ?? currentPage}-${authorOnlyRef.current}`;
          pagedAnchorRef.current = nextAnchor ? { pageKey: curPageKey, anchor: nextAnchor } : null;
          const rawChapter = parsedPage?.posts.find((p) => p.pid === post.pid)?.chapterTitle;
          persistProgress({
            pagedSliceIndex: targetSliceIdx,
            chapterTitle: rawChapter,
          });
        }
        return;
      }

      lastActiveScrollPidRef.current = post.pid;
      const y = postOffsetsRef.current[post.pid];
      if (typeof y === 'number') {
        scrollViewRef.current?.scrollTo({ y, animated: true });
      } else if (postIdx === 0) {
        scrollViewRef.current?.scrollTo({ y: 0, animated: true });
      }
    },
    [readerConfig.readMode, tid, currentPage, slices, parsedPage?.currentPage, parsedPage?.posts, persistProgress],
  );

  const handleSelectTocEntry = useCallback(
    async (entry: NovelTocEntry) => {
      setActivePanel('none');
      setHudVisible(false);

      // Case 1: Target pid is already on the currently rendered page
      if (entry.pid && parsedPage) {
        const localIdx = parsedPage.posts.findIndex((p) => p.pid === entry.pid);
        if (localIdx >= 0) {
          handleJumpToPost(parsedPage.posts[localIdx], localIdx);
          return;
        }
      }

      // Case 1.5: Full-OP directory entry on another page — stay in authorOnly mode directly
      if (entry.source === 'op-floor' && entry.page && resolvedAuthorId) {
        const targetPage = entry.page;
        pendingJumpPidRef.current = entry.pid || null;
        pendingJumpToLastSliceRef.current = false;
        pendingScrollRatioRef.current = 0;
        scrollMetricsRef.current.offsetY = 0;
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
        setLoading(true);
        setErrorMsg(null);
        postOffsetsRef.current = {};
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
    [parsedPage, handleJumpToPost, tid, resolvedAuthorId, applyLoadedPage, goToForumPage, loadThreadPage],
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
    [ensureOpMeta, parsedPage, tid, resolvedAuthorId, handleJumpToPost, applyLoadedPage, updateOpMetaFromPage],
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
  }, [ensureOpMeta, parsedPage, tid, resolvedAuthorId, handleJumpToPost, applyLoadedPage, updateOpMetaFromPage]);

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

  const handleLocateCurrentChapterInToc = useCallback(() => {
    let idx = currentActiveOpPid
      ? displayedTocEntries.findIndex((item) => item.entry.pid === currentActiveOpPid)
      : -1;
    if (idx < 0) {
      idx = displayedTocEntries.findIndex(
        (item) =>
          (item.entry.pid && currentPagePidSet.has(item.entry.pid)) ||
          (item.entry.page && item.entry.page === currentPage),
      );
    }
    if (idx < 0) {
      Toast.show('当前页暂无对应目录项，可切换「贴主楼层」或按章号直达', { position: 0 });
      return;
    }
    try {
      tocListRef.current?.scrollToIndex({ index: idx, animated: true, viewPosition: 0.3 });
    } catch {
      tocListRef.current?.scrollToOffset({ offset: Math.max(0, idx * 48), animated: true });
    }
  }, [displayedTocEntries, currentActiveOpPid, currentPagePidSet, currentPage]);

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
    const idx = displayedFullOpEntries.findIndex(
      (item) => currentActiveOpPid && item.entry.pid === currentActiveOpPid,
    );
    if (idx < 0) {
      Toast.show(
        fullOpScanLoading ? '正在汇总全楼目录，请稍候...' : '未在当前筛选结果中找到正在阅读的楼层',
        { position: 0 },
      );
      return;
    }
    try {
      fullOpListRef.current?.scrollToIndex({ index: idx, animated: true, viewPosition: 0.35 });
    } catch {
      fullOpListRef.current?.scrollToOffset({ offset: Math.max(0, idx * 54), animated: true });
    }
  }, [displayedFullOpEntries, currentActiveOpPid, fullOpScanLoading]);

  // Auto-scroll full-OP list once when opening modal so the currently read post is immediately visible
  useEffect(() => {
    if (
      activePanel !== 'toc' ||
      tocTab !== 'floors' ||
      showAllFloors ||
      hasAutoScrolledFullOpRef.current ||
      opTocQuery.trim().length > 0 ||
      !currentActiveOpPid
    ) {
      return;
    }
    const idx = displayedFullOpEntries.findIndex((item) => item.entry.pid === currentActiveOpPid);
    if (idx < 0) return;
    hasAutoScrolledFullOpRef.current = true;
    const timer = setTimeout(() => {
      try {
        fullOpListRef.current?.scrollToIndex({ index: idx, animated: false, viewPosition: 0.35 });
      } catch {
        fullOpListRef.current?.scrollToOffset({ offset: Math.max(0, idx * 54), animated: false });
      }
    }, 60);
    return () => clearTimeout(timer);
  }, [activePanel, tocTab, showAllFloors, opTocQuery, currentActiveOpPid, displayedFullOpEntries]);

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

  const prevSlice = pagedSliceIndex > 0 ? slices[pagedSliceIndex - 1] : undefined;
  const nextSlice =
    pagedSliceIndex < slices.length - 1 ? slices[pagedSliceIndex + 1] : undefined;

  const renderSliceView = useCallback(
    (slice: NovelPagedSlice | undefined, sliceIdx: number) => (
      <View
        style={{
          flex: 1,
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
        ) : (
          <View style={styles.centerBox}>
            <MyText style={{ color: colors.readerTextMuted }}>
              {authorOnly ? '当前页暂无作者楼层内容，可尝试关闭“只看作者”或翻页' : '暂无正文内容'}
            </MyText>
          </View>
        )}
      </View>
    ),
    [readerConfig.horizontalPadding, colors.readerBg, colors.divider, colors.readerTextMuted, displayTitle, renderBlock, authorOnly],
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

  return (
    <View style={[styles.container, { backgroundColor: colors.readerBg }]}>
      <StatusBar
        hidden={false}
        style={theme.statusBarStyle}
        backgroundColor={hudVisible ? colors.surfaceAlt : colors.readerBg}
      />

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
            sliceKey={`${currentPage}-${pagedSliceIndex}-${slices.length}`}
            pageKey={`${tid}-${currentPage}-${authorOnly}`}
            isLoading={loading}
            hudVisible={hudVisible}
            backgroundColor={colors.readerBg}
            textMutedColor={colors.readerTextMuted}
            borderColor={colors.border}
            hasLocalPrev={Boolean(prevSlice)}
            hasLocalNext={Boolean(nextSlice)}
            canGoPrevForumPage={currentPage > 1}
            canGoNextForumPage={currentPage < maxPage}
            currentPage={currentPage}
            maxPage={maxPage}
            renderPrevSlice={() => renderSliceView(prevSlice, pagedSliceIndex - 1)}
            renderCurrentSlice={() => renderSliceView(activeSlice, pagedSliceIndex)}
            renderNextSlice={() => renderSliceView(nextSlice, pagedSliceIndex + 1)}
            onCommitPrev={handlePrevPaged}
            onCommitNext={handleNextPaged}
            onBoundaryPrev={() => Toast.show('已经是第一页了', { position: 0 })}
            onBoundaryNext={() => Toast.show('已经是最后一页了', { position: 0 })}
            onToggleHud={() => setHudVisible((prev) => !prev)}
            onDismissHud={() => setHudVisible(false)}
          />
        ) : (
          <ScrollView
            ref={scrollViewRef}
            style={styles.container}
            contentContainerStyle={{
              paddingHorizontal: readerConfig.horizontalPadding,
              paddingTop: 20,
              paddingBottom: 28,
            }}
            onLayout={handleScrollViewLayout}
            onContentSizeChange={handleContentSizeChange}
            onScrollBeginDrag={handleScrollBeginDrag}
            onScroll={handleScroll}
            onScrollEndDrag={handleScrollEnd}
            onMomentumScrollEnd={handleScrollEnd}
            scrollEventThrottle={120}
            showsVerticalScrollIndicator={false}
          >
            <Pressable onPress={handleScrollContentTap}>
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

              {displayPosts.length > 0 ? (
                displayPosts.map((post, pIdx) => (
                  <View
                    key={post.pid || String(pIdx)}
                    onLayout={(e) => {
                      const y = e.nativeEvent.layout.y;
                      postOffsetsRef.current[post.pid] = y;
                      if (pendingJumpPidRef.current && pendingJumpPidRef.current === post.pid) {
                        pendingJumpPidRef.current = null;
                        lastActiveScrollPidRef.current = post.pid;
                        scrollViewRef.current?.scrollTo({ y, animated: true });
                      }
                    }}
                    style={styles.postContainer}
                  >
                    {!authorOnly || displayPosts.length > 1 ? (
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
                      renderBlock(block, `${post.pid}-${bIdx}`),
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

              {/* Bottom Page Turn Footer in Scroll Mode */}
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
                  第 {currentPage} / {maxPage} 页
                </MyText>

                <TouchableOpacity
                  disabled={currentPage >= maxPage || loading}
                  onPress={() => goToForumPage(currentPage + 1)}
                  style={[
                    styles.footerPageBtn,
                    {
                      backgroundColor: colors.surface,
                      borderColor: colors.border,
                      opacity: currentPage >= maxPage ? 0.45 : 1,
                    },
                  ]}
                >
                  <MyText style={{ color: colors.text, fontWeight: '600', fontSize: 13 }}>
                    下一页
                  </MyText>
                </TouchableOpacity>
              </View>
            </Pressable>
          </ScrollView>
        )}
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
        pointerEvents="none"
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
        <MyText style={[styles.statusStripText, { color: colors.readerTextMuted }]}>
          P.{currentPage}/{maxPage}
          {readerConfig.readMode === 'paged' && slices.length > 0
            ? ` · ${pagedSliceIndex + 1}/${slices.length}`
            : ''}{' '}
          · {clockText}
        </MyText>
      </View>

      {/* Top HUD Overlay */}
      {hudVisible ? (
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

      {/* Bottom HUD Overlay */}
      {hudVisible ? (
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

      {/* Modal 1: 目录 / 楼主发帖直达 */}
      <Modal
        visible={activePanel === 'toc'}
        transparent
        animationType="slide"
        onRequestClose={() => setActivePanel('none')}
      >
        <Pressable style={styles.modalBackdrop} onPress={() => setActivePanel('none')}>
          <Pressable
            onPress={() => {}}
            style={[
              styles.sheetCard,
              { backgroundColor: colors.card, borderColor: colors.border },
            ]}
          >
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
                onPress={() => setTocTab('directory')}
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
                onPress={() => setTocTab('floors')}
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
                <>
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
                        onChangeText={setChapterQuery}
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
                    style={{ height: 310 }}
                    keyboardShouldPersistTaps="handled"
                    initialNumToRender={20}
                    maxToRenderPerBatch={30}
                    windowSize={9}
                    onScrollToIndexFailed={(info) => {
                      tocListRef.current?.scrollToOffset({
                        offset: Math.max(0, info.averageItemLength * info.index),
                        animated: false,
                      });
                      setTimeout(() => {
                        try {
                          tocListRef.current?.scrollToIndex({
                            index: info.index,
                            animated: true,
                            viewPosition: 0.2,
                          });
                        } catch {
                          // Fallback offset already scrolled near target
                        }
                      }, 80);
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
                        currentActiveOpPid && entry.pid === currentActiveOpPid,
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
                              paddingHorizontal: isCurrentChapter ? 8 : 2,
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
                                fontWeight: isCurrentChapter ? '700' : '500',
                                color: isCurrentChapter ? colors.primary : colors.text,
                              }}
                            >
                              {entry.title}
                            </MyText>
                            {metaHint ? (
                              <MyText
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
                </>
              ) : (
                <View style={{ paddingVertical: 20, alignItems: 'center', gap: 10 }}>
                  <MyText style={{ fontSize: 13, color: colors.textSecondary, textAlign: 'center' }}>
                    未在首楼检测到目录，已按贴主楼层生成导航。
                  </MyText>
                  <TouchableOpacity
                    onPress={() => setTocTab('floors')}
                    style={[styles.pageJumpBtn, { backgroundColor: colors.primary }]}
                  >
                    <MyText style={{ color: colors.primaryText, fontSize: 12, fontWeight: '700' }}>
                      查看贴主楼层
                    </MyText>
                  </TouchableOpacity>
                </View>
              )
            ) : (
              <>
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
                          onChangeText={setOpTocQuery}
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
                        <TouchableOpacity onPress={() => setShowAllFloors(true)}>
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
                      style={{ height: 310 }}
                      keyboardShouldPersistTaps="handled"
                      initialNumToRender={20}
                      maxToRenderPerBatch={30}
                      windowSize={9}
                      onScrollToIndexFailed={(info) => {
                        fullOpListRef.current?.scrollToOffset({
                          offset: Math.max(0, info.averageItemLength * info.index),
                          animated: false,
                        });
                        setTimeout(() => {
                          try {
                            fullOpListRef.current?.scrollToIndex({
                              index: info.index,
                              animated: true,
                              viewPosition: 0.35,
                            });
                          } catch {
                            // Fallback offset already scrolled near target
                          }
                        }, 80);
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
                                paddingHorizontal: isCurrent ? 8 : 2,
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
                                  fontWeight: isCurrent ? '700' : '500',
                                  color: isCurrent ? colors.primary : colors.text,
                                }}
                              >
                                {entry.title}
                              </MyText>
                              {metaHint ? (
                                <MyText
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
                        <TouchableOpacity onPress={() => setShowAllFloors((prev) => !prev)}>
                          <MyText style={{ fontSize: 11, fontWeight: '700', color: colors.primary }}>
                            {showAllFloors ? '返回全楼目录' : `显示全部 (${allFloorEntries.length})`}
                          </MyText>
                        </TouchableOpacity>
                      </View>
                    ) : null}
                    <ScrollView style={{ height: 280 }}>
                      {(showAllFloors && !authorOnly ? allFloorEntries : opFloorEntries).length > 0 ? (
                        (showAllFloors && !authorOnly ? allFloorEntries : opFloorEntries).map((entry, idx) => {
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
                              key={entry.id}
                              onPress={() => handleSelectTocEntry(entry)}
                              style={[
                                styles.tocItem,
                                {
                                  borderBottomColor: colors.divider,
                                  backgroundColor: isCurrent ? colors.accentSoft : 'transparent',
                                  paddingHorizontal: isCurrent ? 8 : 2,
                                  borderRadius: 6,
                                },
                              ]}
                            >
                              <MyText style={{ fontSize: 12, fontWeight: '700', color: colors.primary }}>
                                {headerLabel}
                              </MyText>
                              <MyText
                                numberOfLines={2}
                                style={{ fontSize: 13, color: colors.text, marginTop: 2 }}
                              >
                                {entry.title}
                              </MyText>
                            </TouchableOpacity>
                          );
                        })
                      ) : (
                        <MyText style={{ color: colors.textSecondary, paddingVertical: 16, textAlign: 'center' }}>
                          当前页暂无贴主楼层
                        </MyText>
                      )}
                    </ScrollView>
                  </>
                )}
              </>
            )}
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
              { backgroundColor: colors.card, borderColor: colors.border },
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
              { backgroundColor: colors.card, borderColor: colors.border },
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
  contentArea: {
    flex: 1,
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
    paddingVertical: 10,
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

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Keyboard,
  Platform,
  RefreshControl,
  ScrollView,
  StyleSheet,
  TextInput,
  TouchableOpacity,
  useWindowDimensions,
  View,
} from 'react-native';
import { DrawerActions, StackActions, useNavigation } from '@react-navigation/native';
import type { StackNavigationProp } from '@react-navigation/stack';
import { useBackHandler } from '@react-native-community/hooks';
import { StatusBar } from 'expo-status-bar';
import Toast from 'react-native-root-toast';
import { useSnapshot } from 'valtio';
import MyText from '../components/MyText';
import NovelThreadCard from '../components/NovelThreadCard';
import { getThemeById } from '../constants/themes';
import type {
  AppStackParamList,
  NovelForumId,
  NovelForumSort,
  NovelThreadSummary,
  NovelTypeCategory,
} from '../constants/types';
import { LOGIN_URL, NOVEL_FORUM_FIDS } from '../constants/urls';
import { MMKVStorage } from '../store/MKKVStorage';
import { appStore } from '../store/appStore';
import {
  checkLogin,
  getNextNovelSearchPage,
  getNovelForumList,
  observeNovelForumThreadsForUpdates,
  searchNovelThreads,
  toggleThreadFavorite,
  webViewRedirectTo,
} from '../utils';
import { convertChinese, resolveScriptConversionMode } from '../utils/chineseConverter';
import { isCompletedNovelThread } from '../utils/novelParser';

const SORT_OPTIONS: Array<{ value: NovelForumSort; label: string }> = [
  { value: 'lastpost', label: '最新回复' },
  { value: 'dateline', label: '最新发布' },
  { value: 'replies', label: '评论最多' },
  { value: 'views', label: '观看最多' },
  { value: 'digest', label: '精华' },
];

const NovelHomeScreen: React.FC = () => {
  const navigation = useNavigation<StackNavigationProp<AppStackParamList>>();
  const snap = useSnapshot(appStore);
  const theme = getThemeById(snap.config.themeId);
  const { colors } = theme;
  const scriptConversion = resolveScriptConversionMode(snap.config.scriptConversion);
  const { width: windowWidth } = useWindowDimensions();
  const isWeb = Platform.OS === 'web';
  const numColumns = windowWidth >= 1180 ? 3 : windowWidth >= 720 ? 2 : 1;

  const [selectedFid, setSelectedFid] = useState<NovelForumId>('55');
  const [sort, setSort] = useState<NovelForumSort>('lastpost');
  const [completedOnly, setCompletedOnly] = useState<boolean>(false);
  const [selectedTypeId, setSelectedTypeId] = useState<string>('');
  const [typeCategories, setTypeCategories] = useState<NovelTypeCategory[]>([]);

  const [threads, setThreads] = useState<NovelThreadSummary[]>([]);
  const [currentPage, setCurrentPage] = useState<number>(1);
  const [hasNextPage, setHasNextPage] = useState<boolean>(false);
  const [loadingInitial, setLoadingInitial] = useState<boolean>(false);
  const [loadingMore, setLoadingMore] = useState<boolean>(false);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [mode, setMode] = useState<'normal' | 'search'>('normal');
  const [searchInput, setSearchInput] = useState<string>('');
  const [searchThreads, setSearchThreads] = useState<NovelThreadSummary[]>([]);
  const [nextSearchPageUrl, setNextSearchPageUrl] = useState<string>('');
  const [searchLoading, setSearchLoading] = useState<boolean>(false);
  const searchThrottleUntilRef = useRef<number>(0);
  const textInputRef = useRef<TextInput>(null);
  const listRef = useRef<FlatList<NovelThreadSummary>>(null);
  const requestSeqRef = useRef<number>(0);
  const loginVerifiedRef = useRef<boolean>(false);
  const completedAutoFetchRef = useRef<number>(0);

  // Login gate in useEffect (never synchronously during render)
  useEffect(() => {
    const isLoggedIn = Boolean(MMKVStorage.getBoolean('loginStatus'));
    if (!isLoggedIn) {
      appStore.webViewMode = 'login';
      appStore.loggingStatus = false;
      webViewRedirectTo(LOGIN_URL);
      appStore.webViewShow = true;
    } else {
      appStore.loggingStatus = true;
    }
  }, []);

  const favoriteIds = useMemo(() => {
    const set = new Set<string>();
    for (const item of snap.favorites) {
      set.add(item.id);
    }
    return set;
  }, [snap.favorites]);

  const loadForumPage = useCallback(
    async (
      fid: NovelForumId,
      page: number,
      sortMode: NovelForumSort,
      typeId: string,
      opts?: { skipCache?: boolean; isRefresh?: boolean; append?: boolean },
    ) => {
      if (!appStore.webViewReady || !appStore.loggingStatus) {
        return;
      }
      const seq = ++requestSeqRef.current;
      const append = Boolean(opts?.append);
      const isRefresh = Boolean(opts?.isRefresh);

      if (append) {
        setLoadingMore(true);
      } else if (isRefresh) {
        setRefreshing(true);
      } else {
        setLoadingInitial(true);
      }
      if (!append) {
        setErrorMsg(null);
      }

      try {
        if (page === 1 && !loginVerifiedRef.current) {
          loginVerifiedRef.current = true;
          try {
            const loginBtn = await checkLogin();
            if (loginBtn) {
              if (seq === requestSeqRef.current) {
                setLoadingInitial(false);
                setRefreshing(false);
                setLoadingMore(false);
              }
              return;
            }
          } catch {
            // Continue attempting forum fetch if checkLogin fails transiently
          }
        }

        const parsed = await getNovelForumList(
          fid,
          page,
          sortMode,
          typeId || undefined,
          Boolean(opts?.skipCache || isRefresh),
        );

        if (seq !== requestSeqRef.current) {
          return;
        }

        if (page === 1 && parsed.typeCategories.length > 0) {
          setTypeCategories(parsed.typeCategories);
        } else if (page === 1 && !typeId) {
          setTypeCategories([]);
        }

        setCurrentPage(parsed.currentPage);
        setHasNextPage(parsed.hasNextPage);
        observeNovelForumThreadsForUpdates(parsed.threads);
        setThreads((prev) => {
          if (!append) {
            return parsed.threads;
          }
          const seen = new Set(prev.map((t) => t.id));
          const merged = [...prev];
          for (const t of parsed.threads) {
            if (!seen.has(t.id)) {
              seen.add(t.id);
              merged.push(t);
            }
          }
          return merged;
        });
      } catch (err) {
        if (seq !== requestSeqRef.current) {
          return;
        }
        const msg = err instanceof Error ? err.message : String(err || '加载失败');
        if (append) {
          Toast.show(`加载下一页失败：${msg}`, { position: 0 });
        } else {
          setErrorMsg(msg);
        }
      } finally {
        if (seq === requestSeqRef.current) {
          setLoadingInitial(false);
          setRefreshing(false);
          setLoadingMore(false);
        }
      }
    },
    [],
  );

  useEffect(() => {
    if (mode === 'normal' && snap.loggingStatus && snap.webViewReady) {
      loadForumPage(selectedFid, 1, sort, selectedTypeId);
    }
  }, [selectedFid, sort, selectedTypeId, mode, snap.loggingStatus, snap.webViewReady, loadForumPage]);

  const handleOpenLogin = useCallback(() => {
    appStore.webViewMode = 'login';
    webViewRedirectTo(LOGIN_URL);
    appStore.webViewShow = true;
  }, []);

  const handleOpenDrawer = useCallback(() => {
    navigation.dispatch(DrawerActions.openDrawer());
  }, [navigation]);

  const handleOpenFavorites = useCallback(() => {
    navigation.navigate('MainTabs', { screen: 'Favorites' });
  }, [navigation]);

  const handleSelectForum = useCallback(
    (fid: NovelForumId) => {
      if (fid === selectedFid && mode === 'normal') return;
      completedAutoFetchRef.current = 0;
      setMode('normal');
      setSelectedFid(fid);
      setSelectedTypeId('');
      setTypeCategories([]);
      setThreads([]);
      setCurrentPage(1);
      setHasNextPage(false);
      listRef.current?.scrollToOffset({ offset: 0, animated: false });
    },
    [selectedFid, mode],
  );

  const handleSelectSort = useCallback(
    (nextSort: NovelForumSort) => {
      if (nextSort === sort) return;
      completedAutoFetchRef.current = 0;
      setSort(nextSort);
      if (mode === 'normal') {
        setThreads([]);
        setCurrentPage(1);
      }
      listRef.current?.scrollToOffset({ offset: 0, animated: false });
    },
    [sort, mode],
  );

  const handleToggleCompletedOnly = useCallback(() => {
    completedAutoFetchRef.current = 0;
    setCompletedOnly((prev) => !prev);
    listRef.current?.scrollToOffset({ offset: 0, animated: false });
  }, []);

  const handleSelectType = useCallback(
    (typeId: string) => {
      if (typeId === selectedTypeId) return;
      completedAutoFetchRef.current = 0;
      setSelectedTypeId(typeId);
      setThreads([]);
      setCurrentPage(1);
      listRef.current?.scrollToOffset({ offset: 0, animated: false });
    },
    [selectedTypeId],
  );

  const executeSearch = useCallback(
    async (rawKeyword: string) => {
      const keyword = rawKeyword.trim();
      Keyboard.dismiss();

      if (!keyword) {
        if (mode === 'search') {
          setMode('normal');
          setSearchThreads([]);
          setNextSearchPageUrl('');
        }
        return;
      }

      const now = Date.now();
      if (now < searchThrottleUntilRef.current) {
        const waitSec = Math.ceil((searchThrottleUntilRef.current - now) / 1000);
        Toast.show(`搜索间隔限制，请 ${waitSec} 秒后再试`, { position: 0 });
        return;
      }

      setMode('search');
      setSearchLoading(true);
      setErrorMsg(null);
      setSearchThreads([]);
      setNextSearchPageUrl('');
      listRef.current?.scrollToOffset({ offset: 0, animated: false });

      try {
        const res = await searchNovelThreads(keyword, [selectedFid]);
        searchThrottleUntilRef.current = Date.now() + 10000;
        setSearchThreads(res.threads);
        setNextSearchPageUrl(res.nextPageUrl);
        if (res.threads.length === 0) {
          Toast.show('未找到相关轻小说主题', { position: 0 });
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err || '搜索失败');
        setErrorMsg(msg);
        Toast.show(`搜索失败：${msg}`, { position: 0 });
      } finally {
        setSearchLoading(false);
      }
    },
    [mode, selectedFid],
  );

  const handleExitSearch = useCallback(() => {
    setMode('normal');
    setSearchInput('');
    setSearchThreads([]);
    setNextSearchPageUrl('');
    setErrorMsg(null);
    listRef.current?.scrollToOffset({ offset: 0, animated: false });
  }, []);

  useBackHandler(() => {
    if (navigation.isFocused() && mode === 'search') {
      handleExitSearch();
      return true;
    }
    return false;
  });

  const handleRefresh = useCallback(() => {
    if (mode === 'normal') {
      loadForumPage(selectedFid, 1, sort, selectedTypeId, {
        skipCache: true,
        isRefresh: true,
      });
    } else {
      executeSearch(searchInput);
    }
  }, [mode, selectedFid, sort, selectedTypeId, loadForumPage, executeSearch, searchInput]);

  const handleEndReached = useCallback(() => {
    if (loadingInitial || loadingMore || refreshing || searchLoading) {
      return;
    }
    if (mode === 'normal') {
      if (!hasNextPage) {
        return;
      }
      loadForumPage(selectedFid, currentPage + 1, sort, selectedTypeId, {
        append: true,
      });
    } else if (nextSearchPageUrl) {
      setLoadingMore(true);
      getNextNovelSearchPage(nextSearchPageUrl)
        .then((res) => {
          setSearchThreads((prev) => {
            const seen = new Set(prev.map((t) => t.id));
            const merged = [...prev];
            for (const item of res.threads) {
              if (!seen.has(item.id)) {
                seen.add(item.id);
                merged.push(item);
              }
            }
            return merged;
          });
          setNextSearchPageUrl(res.nextPageUrl);
        })
        .catch((err) => {
          Toast.show(err instanceof Error ? err.message : '加载更多搜索结果失败', {
            position: 0,
          });
        })
        .finally(() => {
          setLoadingMore(false);
        });
    }
  }, [
    loadingInitial,
    loadingMore,
    refreshing,
    searchLoading,
    mode,
    hasNextPage,
    loadForumPage,
    selectedFid,
    currentPage,
    sort,
    selectedTypeId,
    nextSearchPageUrl,
  ]);

  const handlePressThread = useCallback(
    (thread: NovelThreadSummary) => {
      navigation.dispatch(
        StackActions.push('NovelReader', {
          tid: thread.id,
          title: thread.title,
          authorId: thread.author || undefined,
          authorName: thread.authorName,
          fid: thread.fid || selectedFid,
        }),
      );
    },
    [navigation, selectedFid],
  );

  const handleToggleFavorite = useCallback((thread: NovelThreadSummary) => {
    toggleThreadFavorite({
      id: thread.id,
      title: thread.title,
      author: thread.author,
      authorName: thread.authorName,
      fid: thread.fid,
      contentType: 'novel',
    }).then((res) => {
      Toast.show(res.isFavorited ? '已加入收藏' : '已取消收藏', { position: 0 });
    });
  }, []);

  const rawData = mode === 'normal' ? threads : searchThreads;
  const displayedData = useMemo(() => {
    let list = completedOnly ? rawData.filter((t) => isCompletedNovelThread(t)) : rawData;
    if (mode === 'search' && (sort === 'replies' || sort === 'views')) {
      list = [...list].sort((a, b) =>
        sort === 'replies' ? b.replies - a.replies : b.views - a.views,
      );
    }
    return list;
  }, [rawData, completedOnly, mode, sort]);

  // Bounded auto-fetch (max 3 extra pages) when 已完结 filter leaves the feed sparse
  useEffect(() => {
    if (
      mode === 'normal' &&
      completedOnly &&
      snap.loggingStatus &&
      snap.webViewReady &&
      !loadingInitial &&
      !loadingMore &&
      !refreshing &&
      hasNextPage &&
      threads.length > 0 &&
      displayedData.length < 8 &&
      completedAutoFetchRef.current < 3
    ) {
      completedAutoFetchRef.current += 1;
      loadForumPage(selectedFid, currentPage + 1, sort, selectedTypeId, { append: true });
    }
  }, [
    mode,
    completedOnly,
    snap.loggingStatus,
    snap.webViewReady,
    loadingInitial,
    loadingMore,
    refreshing,
    hasNextPage,
    threads.length,
    displayedData.length,
    selectedFid,
    currentPage,
    sort,
    selectedTypeId,
    loadForumPage,
  ]);

  const isInitialBusy = mode === 'normal' ? loadingInitial && threads.length === 0 : searchLoading;
  // Avoid Object.keys(snap.novelReadProgress) — Hermes throws TypeError on proxy-compare non-extensible ownKeys traps
  const listExtraData = useMemo(
    () => ({
      themeId: theme.id,
      scriptConversion: snap.config.scriptConversion,
      favCount: snap.favorites.length,
      progress: snap.novelReadProgress,
    }),
    [theme.id, snap.config.scriptConversion, snap.favorites.length, snap.novelReadProgress],
  );

  if (!snap.loggingStatus) {
    return (
      <View style={[styles.container, { backgroundColor: colors.background }]}>
        <StatusBar style={theme.statusBarStyle} backgroundColor={colors.surfaceAlt} />
        <View
          style={[
            styles.headerBar,
            { backgroundColor: colors.surfaceAlt, borderBottomColor: colors.divider },
          ]}
        >
          {!isWeb ? (
            <TouchableOpacity
              onPress={handleOpenDrawer}
              style={[styles.iconBtn, { borderColor: colors.border, backgroundColor: colors.card }]}
            >
              <MyText style={{ fontSize: 18, color: colors.text }}>☰</MyText>
            </TouchableOpacity>
          ) : null}
          <MyText style={[styles.headerTitle, { color: colors.text }]}>百合会 · 轻小说</MyText>
          <TouchableOpacity
            onPress={handleOpenFavorites}
            style={[styles.favShortcut, { backgroundColor: colors.card, borderColor: colors.border }]}
          >
            <MyText style={{ fontSize: 13, color: colors.primary, fontWeight: '600' }}>
              ♥ {snap.favorites.length}
            </MyText>
          </TouchableOpacity>
        </View>

        <View style={styles.centerBox}>
          <View
            style={[
              styles.authCard,
              { backgroundColor: colors.card, borderColor: colors.border },
            ]}
          >
            <MyText style={[styles.authTitle, { color: colors.text }]}>尚未登录百合会账号</MyText>
            <MyText style={[styles.authDesc, { color: colors.textSecondary }]}>
              浏览轻小说/译文区与同步论坛收藏需要登录认证。
            </MyText>
            <TouchableOpacity
              onPress={handleOpenLogin}
              style={[styles.primaryBtn, { backgroundColor: colors.primary }]}
            >
              <MyText style={{ color: colors.primaryText, fontWeight: '700', fontSize: 14 }}>
                去登录
              </MyText>
            </TouchableOpacity>
          </View>
        </View>
      </View>
    );
  }

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <StatusBar style={theme.statusBarStyle} backgroundColor={colors.surfaceAlt} />

      {/* Top Search & Navigation Header */}
      <View
        style={[
          styles.headerBar,
          { backgroundColor: colors.surfaceAlt, borderBottomColor: colors.divider },
        ]}
      >
        {!isWeb ? (
          <TouchableOpacity
            onPress={handleOpenDrawer}
            style={[styles.iconBtn, { borderColor: colors.border, backgroundColor: colors.card }]}
          >
            <MyText style={{ fontSize: 18, color: colors.text }}>☰</MyText>
          </TouchableOpacity>
        ) : null}

        <View
          style={[
            styles.searchBox,
            isWeb ? styles.searchBoxDesktop : null,
            { backgroundColor: colors.card, borderColor: colors.border },
          ]}
        >
          <TextInput
            ref={textInputRef}
            allowFontScaling={false}
            value={searchInput}
            onChangeText={setSearchInput}
            onSubmitEditing={() => executeSearch(searchInput)}
            placeholder="搜索轻小说 / 译文..."
            placeholderTextColor={colors.textSecondary}
            returnKeyType="search"
            style={[styles.searchInput, { color: colors.text }]}
          />
          {mode === 'search' || searchInput.length > 0 ? (
            <TouchableOpacity onPress={handleExitSearch} style={styles.searchClearBtn}>
              <MyText style={{ fontSize: 13, color: colors.textSecondary }}>✕</MyText>
            </TouchableOpacity>
          ) : null}
          <TouchableOpacity
            onPress={() => executeSearch(searchInput)}
            style={[styles.searchSubmitBtn, { backgroundColor: colors.primary }]}
          >
            <MyText style={{ fontSize: 12, color: colors.primaryText, fontWeight: '700' }}>
              搜索
            </MyText>
          </TouchableOpacity>
        </View>

        <TouchableOpacity
          onPress={handleOpenFavorites}
          style={[styles.favShortcut, { backgroundColor: colors.card, borderColor: colors.border }]}
        >
          <MyText style={{ fontSize: 13, color: colors.primary, fontWeight: '700' }}>
            ♥ {snap.favorites.length}
          </MyText>
        </TouchableOpacity>
      </View>

      {/* Forum Section Pills */}
      <View
        style={[
          styles.sectionBar,
          { backgroundColor: colors.surface, borderBottomColor: colors.divider },
        ]}
      >
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.pillScroll}
        >
          {NOVEL_FORUM_FIDS.map((f) => {
            const active = selectedFid === f.id && mode === 'normal';
            return (
              <TouchableOpacity
                key={f.id}
                onPress={() => handleSelectForum(f.id)}
                style={[
                  styles.sectionPill,
                  {
                    backgroundColor: active ? colors.primary : colors.card,
                    borderColor: active ? colors.primary : colors.border,
                  },
                ]}
              >
                <MyText
                  style={{
                    fontSize: 13,
                    fontWeight: active ? '700' : '500',
                    color: active ? colors.primaryText : colors.text,
                  }}
                >
                  {f.shortName}
                </MyText>
              </TouchableOpacity>
            );
          })}
        </ScrollView>
      </View>

      {/* Sort & Category Bar (Normal Mode) or Search Banner + Client Sort/Filter (Search Mode) */}
      {mode === 'normal' ? (
        <View
          style={[
            styles.subBar,
            { backgroundColor: colors.background, borderBottomColor: colors.divider },
          ]}
        >
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.sortRow}
          >
            <TouchableOpacity
              onPress={handleToggleCompletedOnly}
              style={[
                styles.sortPill,
                {
                  backgroundColor: completedOnly ? colors.primary : colors.card,
                  borderColor: completedOnly ? colors.primary : colors.border,
                },
              ]}
            >
              <MyText
                style={{
                  fontSize: 12,
                  fontWeight: completedOnly ? '700' : '600',
                  color: completedOnly ? colors.primaryText : colors.primary,
                }}
              >
                {completedOnly ? '✓ 已完结' : '已完结'}
              </MyText>
            </TouchableOpacity>
            <View style={[styles.sortDivider, { backgroundColor: colors.divider }]} />
            {SORT_OPTIONS.map((opt) => {
              const active = sort === opt.value;
              return (
                <TouchableOpacity
                  key={opt.value}
                  onPress={() => handleSelectSort(opt.value)}
                  style={[
                    styles.sortPill,
                    {
                      backgroundColor: active ? colors.accentSoft : 'transparent',
                      borderColor: active ? colors.primary : colors.border,
                    },
                  ]}
                >
                  <MyText
                    style={{
                      fontSize: 12,
                      fontWeight: active ? '700' : '500',
                      color: active ? colors.primary : colors.textSecondary,
                    }}
                  >
                    {opt.label}
                  </MyText>
                </TouchableOpacity>
              );
            })}
          </ScrollView>

          {completedOnly ? (
            <View style={styles.completedHintRow}>
              <MyText style={{ fontSize: 11, color: colors.textSecondary, flex: 1 }}>
                {`已完结筛选 · 已扫描 P.1–${currentPage}，匹配 ${displayedData.length} 篇`}
              </MyText>
              {hasNextPage && !loadingMore ? (
                <TouchableOpacity
                  onPress={() =>
                    loadForumPage(selectedFid, currentPage + 1, sort, selectedTypeId, {
                      append: true,
                    })
                  }
                >
                  <MyText style={{ fontSize: 11, fontWeight: '700', color: colors.primary }}>
                    继续扫描
                  </MyText>
                </TouchableOpacity>
              ) : null}
            </View>
          ) : null}

          {typeCategories.length > 0 ? (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.typeScroll}
            >
              <TouchableOpacity
                onPress={() => handleSelectType('')}
                style={[
                  styles.typeChip,
                  {
                    backgroundColor: selectedTypeId === '' ? colors.primary : colors.card,
                    borderColor: selectedTypeId === '' ? colors.primary : colors.border,
                  },
                ]}
              >
                <MyText
                  style={{
                    fontSize: 12,
                    color: selectedTypeId === '' ? colors.primaryText : colors.text,
                  }}
                >
                  全部
                </MyText>
              </TouchableOpacity>
              {typeCategories
                .filter((cat) => cat.id !== '')
                .map((cat) => {
                  const active = selectedTypeId === cat.id;
                  return (
                    <TouchableOpacity
                      key={cat.id}
                      onPress={() => handleSelectType(cat.id)}
                      style={[
                        styles.typeChip,
                        {
                          backgroundColor: active ? colors.primary : colors.card,
                          borderColor: active ? colors.primary : colors.border,
                        },
                      ]}
                    >
                      <MyText
                        style={{
                          fontSize: 12,
                          color: active ? colors.primaryText : colors.text,
                        }}
                      >
                        {convertChinese(cat.name, scriptConversion)}
                        {cat.count !== undefined ? ` (${cat.count})` : ''}
                      </MyText>
                    </TouchableOpacity>
                  );
                })}
            </ScrollView>
          ) : null}
        </View>
      ) : (
        <View>
          <View
            style={[
              styles.searchBanner,
              { backgroundColor: colors.accentSoft, borderBottomColor: colors.border },
            ]}
          >
            <MyText style={{ fontSize: 13, color: colors.text, flex: 1 }} numberOfLines={1}>
              搜索结果：“{searchInput.trim()}” ({displayedData.length}/{searchThreads.length} 条)
            </MyText>
            <TouchableOpacity onPress={handleExitSearch}>
              <MyText style={{ fontSize: 13, color: colors.primary, fontWeight: '700' }}>
                返回列表
              </MyText>
            </TouchableOpacity>
          </View>
          <View
            style={[
              styles.subBar,
              { backgroundColor: colors.background, borderBottomColor: colors.divider },
            ]}
          >
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.sortRow}
            >
              <TouchableOpacity
                onPress={handleToggleCompletedOnly}
                style={[
                  styles.sortPill,
                  {
                    backgroundColor: completedOnly ? colors.primary : colors.card,
                    borderColor: completedOnly ? colors.primary : colors.border,
                  },
                ]}
              >
                <MyText
                  style={{
                    fontSize: 12,
                    fontWeight: completedOnly ? '700' : '600',
                    color: completedOnly ? colors.primaryText : colors.primary,
                  }}
                >
                  {completedOnly ? '✓ 已完结' : '已完结'}
                </MyText>
              </TouchableOpacity>
              <View style={[styles.sortDivider, { backgroundColor: colors.divider }]} />
              {SORT_OPTIONS.filter((opt) => opt.value !== 'digest').map((opt) => {
                const active = sort === opt.value;
                return (
                  <TouchableOpacity
                    key={opt.value}
                    onPress={() => handleSelectSort(opt.value)}
                    style={[
                      styles.sortPill,
                      {
                        backgroundColor: active ? colors.accentSoft : 'transparent',
                        borderColor: active ? colors.primary : colors.border,
                      },
                    ]}
                  >
                    <MyText
                      style={{
                        fontSize: 12,
                        fontWeight: active ? '700' : '500',
                        color: active ? colors.primary : colors.textSecondary,
                      }}
                    >
                      {opt.label}
                    </MyText>
                  </TouchableOpacity>
                );
              })}
            </ScrollView>
          </View>
        </View>
      )}

      {/* Feed List */}
      {isInitialBusy ? (
        <View style={styles.centerBox}>
          <ActivityIndicator size="large" color={colors.primary} />
          <MyText style={{ marginTop: 12, color: colors.textSecondary, fontSize: 14 }}>
            {mode === 'search' ? '正在搜索论坛帖子...' : '正在加载最新轻小说动态...'}
          </MyText>
        </View>
      ) : errorMsg && displayedData.length === 0 ? (
        <View style={styles.centerBox}>
          <View
            style={[
              styles.authCard,
              { backgroundColor: colors.card, borderColor: colors.border },
            ]}
          >
            <MyText style={[styles.authTitle, { color: colors.danger }]}>加载失败</MyText>
            <MyText style={[styles.authDesc, { color: colors.textSecondary }]}>{errorMsg}</MyText>
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <TouchableOpacity
                onPress={handleRefresh}
                style={[styles.primaryBtn, { backgroundColor: colors.primary }]}
              >
                <MyText style={{ color: colors.primaryText, fontWeight: '700', fontSize: 14 }}>
                  重试
                </MyText>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={handleOpenLogin}
                style={[
                  styles.primaryBtn,
                  { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
                ]}
              >
                <MyText style={{ color: colors.text, fontWeight: '600', fontSize: 14 }}>
                  检查登录
                </MyText>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      ) : (
        <FlatList
          key={`novel-grid-${numColumns}`}
          ref={listRef}
          data={displayedData}
          numColumns={numColumns}
          columnWrapperStyle={numColumns > 1 ? styles.gridRow : undefined}
          keyExtractor={(item) => item.id}
          removeClippedSubviews={false}
          extraData={listExtraData}
          renderItem={({ item }) => (
            <View style={numColumns > 1 ? { width: `${100 / numColumns}%` } : undefined}>
              <NovelThreadCard
                thread={item}
                isFavorited={favoriteIds.has(item.id)}
                progress={snap.novelReadProgress[item.id]}
                showSectionBadge={mode === 'search'}
                onPress={handlePressThread}
                onToggleFavorite={handleToggleFavorite}
              />
            </View>
          )}
          contentContainerStyle={
            displayedData.length === 0 ? styles.emptyContainer : styles.listContent
          }
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={handleRefresh}
              colors={[colors.primary]}
              tintColor={colors.primary}
            />
          }
          onEndReached={handleEndReached}
          onEndReachedThreshold={0.35}
          ListEmptyComponent={
            <View style={styles.centerBox}>
              <MyText style={{ color: colors.textSecondary, fontSize: 14 }}>
                {mode === 'search' ? '没有匹配的搜索结果' : '暂无帖子数据，下拉刷新试试'}
              </MyText>
            </View>
          }
          ListFooterComponent={
            loadingMore ? (
              <View style={styles.footerBox}>
                <ActivityIndicator size="small" color={colors.primary} />
                <MyText style={{ color: colors.textSecondary, fontSize: 12 }}>
                  正在加载下一页...
                </MyText>
              </View>
            ) : displayedData.length > 0 && !hasNextPage && mode === 'normal' ? (
              <View style={styles.footerBox}>
                <MyText style={{ color: colors.textSecondary, fontSize: 12 }}>
                  已加载全部内容
                </MyText>
              </View>
            ) : null
          }
        />
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  headerBar: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderBottomWidth: 1,
    gap: 8,
  },
  headerTitle: {
    flex: 1,
    fontSize: 16,
    fontWeight: '700',
  },
  iconBtn: {
    width: 38,
    height: 38,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  searchBox: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    height: 38,
    borderRadius: 10,
    borderWidth: 1,
    paddingLeft: 10,
    paddingRight: 4,
    gap: 4,
  },
  searchBoxDesktop: {
    maxWidth: 640,
  },
  gridRow: {
    paddingHorizontal: 4,
    alignItems: 'stretch',
  },
  searchInput: {
    flex: 1,
    fontSize: 14,
    paddingVertical: 0,
  },
  searchClearBtn: {
    paddingHorizontal: 6,
    paddingVertical: 4,
  },
  searchSubmitBtn: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 7,
  },
  favShortcut: {
    height: 38,
    minWidth: 52,
    paddingHorizontal: 10,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sectionBar: {
    borderBottomWidth: 1,
    paddingVertical: 8,
  },
  pillScroll: {
    paddingHorizontal: 12,
    gap: 8,
  },
  sectionPill: {
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 16,
    borderWidth: 1,
  },
  subBar: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderBottomWidth: 1,
    gap: 8,
  },
  sortRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 1,
  },
  sortDivider: {
    width: 1,
    height: 16,
  },
  completedHintRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  sortPill: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 12,
    borderWidth: 1,
  },
  typeScroll: {
    gap: 6,
    paddingVertical: 2,
  },
  typeChip: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 12,
    borderWidth: 1,
  },
  searchBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderBottomWidth: 1,
    gap: 8,
  },
  listContent: {
    paddingVertical: 6,
  },
  emptyContainer: {
    flexGrow: 1,
    justifyContent: 'center',
  },
  centerBox: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  authCard: {
    width: '100%',
    maxWidth: 340,
    borderRadius: 14,
    borderWidth: 1,
    padding: 20,
    alignItems: 'center',
    gap: 12,
  },
  authTitle: {
    fontSize: 16,
    fontWeight: '700',
  },
  authDesc: {
    fontSize: 13,
    textAlign: 'center',
    lineHeight: 20,
  },
  primaryBtn: {
    paddingHorizontal: 20,
    paddingVertical: 10,
    borderRadius: 10,
  },
  footerBox: {
    paddingVertical: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
});

export default NovelHomeScreen;

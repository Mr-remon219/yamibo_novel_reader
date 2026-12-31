import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Modal,
  Platform,
  Pressable,
  RefreshControl,
  StyleSheet,
  TextInput,
  TouchableOpacity,
  useWindowDimensions,
  View,
} from 'react-native';
import { DrawerActions, StackActions, useNavigation } from '@react-navigation/native';
import type { StackNavigationProp } from '@react-navigation/stack';
import { StatusBar } from 'expo-status-bar';
import Toast from 'react-native-root-toast';
import { useSnapshot } from 'valtio';
import FavoriteFilterBar from '../components/FavoriteFilterBar';
import MyText from '../components/MyText';
import { getThemeById } from '../constants/themes';
import type {
  AppStackParamList,
  FavoriteFilterState,
  FavoriteItem,
  FavoriteReadStatus,
} from '../constants/types';
import { getMobileThreadUrl } from '../constants/urls';
import { appStore } from '../store/appStore';
import {
  checkFavoriteAuthorUpdates,
  syncRemoteFavorites,
  toggleThreadFavorite,
  updateFavoriteCustomTags,
  updateFavoriteReadStatus,
} from '../utils';
import { convertChinese, resolveScriptConversionMode } from '../utils/chineseConverter';
import {
  classifyFavoriteCategories,
  collectCustomFavoriteTags,
  collectFavoriteCategories,
  filterAndSortFavorites,
  getItemCustomTags,
  normalizeFavoriteMetadata,
} from '../utils/favoriteService';

const DEFAULT_FILTER: FavoriteFilterState = {
  keyword: '',
  contentType: 'all',
  fid: 'all',
  readStatus: 'all',
  category: 'all',
  updatedOnly: false,
  tag: 'all',
  sortOrder: 'addedDesc',
};

const CONTENT_TYPE_LABEL: Record<FavoriteItem['contentType'], string> = {
  novel: '轻小说',
  manga: '漫画',
  other: '其他',
};

const READ_STATUS_LABEL: Record<FavoriteReadStatus, string> = {
  unread: '未读',
  reading: '在读',
  finished: '已读完',
};

const NEXT_READ_STATUS: Record<FavoriteReadStatus, FavoriteReadStatus> = {
  unread: 'reading',
  reading: 'finished',
  finished: 'unread',
};

const SUGGESTED_TAGS = ['重点追更', '强推', '甜文', '睡前看', '二刷', '慢热'];

const FavoritesScreen: React.FC = () => {
  const navigation = useNavigation<StackNavigationProp<AppStackParamList>>();
  const snap = useSnapshot(appStore);
  const theme = getThemeById(snap.config.themeId);
  const { colors } = theme;
  const scriptConversion = resolveScriptConversionMode(snap.config.scriptConversion);
  const { width: windowWidth } = useWindowDimensions();
  const isWeb = Platform.OS === 'web';
  const numColumns = windowWidth >= 1180 ? 3 : windowWidth >= 720 ? 2 : 1;

  const [filter, setFilter] = useState<FavoriteFilterState>(DEFAULT_FILTER);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [checkingUpdates, setCheckingUpdates] = useState<boolean>(false);
  const [updateProgressText, setUpdateProgressText] = useState<string>('');

  const [editingItem, setEditingItem] = useState<FavoriteItem | null>(null);
  const [draftTags, setDraftTags] = useState<string[]>([]);
  const [newTagInput, setNewTagInput] = useState<string>('');

  // Avoid spreading proxy-compare snapshot items directly on Hermes (ownKeys trap risk)
  const allFavorites = useMemo(() => {
    void snap.favorites;
    return appStore.favorites.map((item) =>
      normalizeFavoriteMetadata({
        ...item,
        tags: [...(item.tags || [])],
        customTags: item.customTags ? [...item.customTags] : undefined,
      }),
    );
  }, [snap.favorites]);

  const availableCategories = useMemo(
    () => collectFavoriteCategories(allFavorites),
    [allFavorites],
  );
  const availableCustomTags = useMemo(
    () => collectCustomFavoriteTags(allFavorites),
    [allFavorites],
  );
  const updatedCount = useMemo(
    () => allFavorites.filter((item) => item.hasAuthorUpdate).length,
    [allFavorites],
  );

  // Auto-clear tag/category filters if their last matching item was removed/edited
  useEffect(() => {
    setFilter((prev) => {
      const tagMissing = prev.tag !== 'all' && !availableCustomTags.includes(prev.tag);
      const catMissing =
        Boolean(prev.category) &&
        prev.category !== 'all' &&
        !availableCategories.includes(prev.category!);
      if (!tagMissing && !catMissing) {
        return prev;
      }
      return {
        ...prev,
        tag: tagMissing ? 'all' : prev.tag,
        category: catMissing ? 'all' : prev.category,
      };
    });
  }, [availableCustomTags, availableCategories]);

  const filteredFavorites = useMemo(
    () =>
      filterAndSortFavorites(
        allFavorites,
        filter,
        scriptConversion === 'off'
          ? undefined
          : { transformText: (text) => convertChinese(text, scriptConversion) },
      ),
    [allFavorites, filter, scriptConversion],
  );

  const handleOpenDrawer = useCallback(() => {
    navigation.dispatch(DrawerActions.openDrawer());
  }, [navigation]);

  const handleSync = useCallback(async () => {
    if (snap.favoritesSyncStatus.syncing) return;
    setRefreshing(true);
    try {
      const merged = await syncRemoteFavorites();
      Toast.show(`同步完成，共 ${merged.length} 条收藏`, { position: 0 });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err || '同步失败');
      Toast.show(`同步失败：${msg}`, { position: 0 });
    } finally {
      setRefreshing(false);
    }
  }, [snap.favoritesSyncStatus.syncing]);

  const handleCheckUpdates = useCallback(async () => {
    if (checkingUpdates) return;
    setCheckingUpdates(true);
    setUpdateProgressText('准备检测...');
    try {
      const res = await checkFavoriteAuthorUpdates((done, total) => {
        setUpdateProgressText(`${done}/${total}`);
      });
      if (res.checked === 0 && res.failed === 0) {
        Toast.show('暂无已读/在读的轻小说收藏可供比对更新', { position: 0 });
      } else {
        const failHint = res.failed > 0 ? `，${res.failed} 篇跳过` : '';
        Toast.show(`检测完成：发现 ${res.updatedCount} 篇楼主更新${failHint}`, {
          position: 0,
        });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err || '检测失败');
      Toast.show(`检测更新失败：${msg}`, { position: 0 });
    } finally {
      setCheckingUpdates(false);
      setUpdateProgressText('');
    }
  }, [checkingUpdates]);

  const handleOpenItem = useCallback(
    (item: FavoriteItem) => {
      if (item.contentType === 'manga') {
        navigation.dispatch(StackActions.push('MangaDetailLoading', { id: item.id }));
        return;
      }
      navigation.dispatch(
        StackActions.push('NovelReader', {
          tid: item.id,
          title: item.title,
          authorId: item.author || undefined,
          authorName: item.authorName,
          fid: item.fid,
        }),
      );
    },
    [navigation],
  );

  const handleCycleReadStatus = useCallback((item: FavoriteItem) => {
    const nextStatus = NEXT_READ_STATUS[item.readStatus];
    updateFavoriteReadStatus(item.id, nextStatus);
    Toast.show(`状态已更新为：${READ_STATUS_LABEL[nextStatus]}`, { position: 0 });
  }, []);

  const handleRemoveFavorite = useCallback((item: FavoriteItem) => {
    toggleThreadFavorite({
      id: item.id,
      title: item.title,
      author: item.author,
      authorName: item.authorName,
      fid: item.fid,
      contentType: item.contentType,
    }).then(() => {
      Toast.show('已移除收藏', { position: 0 });
    });
  }, []);

  const openTagEditor = useCallback((item: FavoriteItem) => {
    setEditingItem(item);
    setDraftTags(getItemCustomTags(item));
    setNewTagInput('');
  }, []);

  const handleAddDraftTag = useCallback((rawTag: string) => {
    const cleaned = rawTag.trim();
    if (!cleaned) return;
    setDraftTags((prev) => (prev.includes(cleaned) ? prev : [...prev, cleaned]));
    setNewTagInput('');
  }, []);

  const handleRemoveDraftTag = useCallback((tag: string) => {
    setDraftTags((prev) => prev.filter((t) => t !== tag));
  }, []);

  const handleSaveTags = useCallback(() => {
    if (!editingItem) return;
    const pending = newTagInput.trim();
    const finalTags = pending && !draftTags.includes(pending) ? [...draftTags, pending] : draftTags;
    updateFavoriteCustomTags(editingItem.id, finalTags);
    setEditingItem(null);
    setNewTagInput('');
    Toast.show('标签已更新', { position: 0 });
  }, [editingItem, newTagInput, draftTags]);

  const renderFavoriteCard = useCallback(
    ({ item }: { item: FavoriteItem }) => {
      const statusBg =
        item.readStatus === 'finished'
          ? colors.success
          : item.readStatus === 'reading'
          ? colors.primary
          : colors.surfaceAlt;
      const statusText =
        item.readStatus === 'finished' || item.readStatus === 'reading'
          ? colors.primaryText
          : colors.text;
      const categories = classifyFavoriteCategories(item).slice(0, 3);
      const customTags = getItemCustomTags(item);

      return (
        <View style={numColumns > 1 ? { width: `${100 / numColumns}%` } : undefined}>
          <TouchableOpacity
            activeOpacity={0.8}
            onPress={() => handleOpenItem(item)}
            style={[
              styles.card,
              { backgroundColor: colors.card, borderColor: item.hasAuthorUpdate ? colors.primary : colors.border },
            ]}
          >
          <View style={styles.cardTopRow}>
            <View style={styles.badgeGroup}>
              <View
                style={[
                  styles.badge,
                  { backgroundColor: colors.accentSoft, borderColor: colors.border },
                ]}
              >
                <MyText style={[styles.badgeText, { color: colors.text }]}>
                  {CONTENT_TYPE_LABEL[item.contentType]}
                </MyText>
              </View>

              {item.sectionName ? (
                <View
                  style={[
                    styles.badge,
                    { backgroundColor: colors.surface, borderColor: colors.border },
                  ]}
                >
                  <MyText style={[styles.badgeText, { color: colors.textSecondary }]}>
                    {convertChinese(item.sectionName, scriptConversion)}
                  </MyText>
                </View>
              ) : null}

              {item.hasAuthorUpdate ? (
                <View
                  style={[
                    styles.badge,
                    { backgroundColor: colors.badgeBg, borderColor: colors.badgeBg },
                  ]}
                >
                  <MyText style={[styles.badgeText, { color: colors.badgeText }]}>
                    楼主更新
                  </MyText>
                </View>
              ) : null}
            </View>

            <TouchableOpacity
              onPress={() => handleCycleReadStatus(item)}
              style={[
                styles.statusPill,
                { backgroundColor: statusBg, borderColor: colors.border },
              ]}
            >
              <MyText style={{ fontSize: 11, fontWeight: '700', color: statusText }}>
                {READ_STATUS_LABEL[item.readStatus]}
              </MyText>
            </TouchableOpacity>
          </View>

          <MyText numberOfLines={2} style={[styles.cardTitle, { color: colors.text }]}>
            {convertChinese(item.title, scriptConversion)}
          </MyText>

          <View style={styles.cardMetaRow}>
            <MyText numberOfLines={1} style={{ fontSize: 12, color: colors.textSecondary, flex: 1 }}>
              作者：{convertChinese(item.authorName || '未知作者', scriptConversion)}
            </MyText>
            {item.lastReadSummary ? (
              <MyText
                numberOfLines={1}
                style={{ fontSize: 12, color: colors.primary, fontWeight: '600', maxWidth: '58%' }}
              >
                {convertChinese(item.lastReadSummary, scriptConversion)}
              </MyText>
            ) : item.addedDateText ? (
              <MyText style={{ fontSize: 11, color: colors.textSecondary }}>
                收藏于 {item.addedDateText}
              </MyText>
            ) : null}
          </View>

          {item.hasAuthorUpdate && item.latestAuthorPostDate ? (
            <MyText style={{ fontSize: 11, color: colors.primary, marginBottom: 6, fontWeight: '600' }}>
              楼主新更：{item.latestAuthorPostDate}
            </MyText>
          ) : null}

          {categories.length > 0 || customTags.length > 0 ? (
            <View style={styles.tagsRow}>
              {categories.map((cat) => (
                <View
                  key={`cat-${cat}`}
                  style={[
                    styles.tagChip,
                    { backgroundColor: colors.accentSoft, borderColor: colors.border },
                  ]}
                >
                  <MyText style={{ fontSize: 11, color: colors.text, fontWeight: '500' }}>
                    {cat}
                  </MyText>
                </View>
              ))}
              {customTags.map((tag) => (
                <View
                  key={`tag-${tag}`}
                  style={[
                    styles.tagChip,
                    { backgroundColor: colors.surface, borderColor: colors.border },
                  ]}
                >
                  <MyText style={{ fontSize: 11, color: colors.textSecondary }}>#{tag}</MyText>
                </View>
              ))}
            </View>
          ) : null}

          <View style={[styles.cardActions, { borderTopColor: colors.divider }]}>
            <TouchableOpacity
              onPress={() => handleCycleReadStatus(item)}
              style={[styles.cardActionBtn, { backgroundColor: colors.surface, borderColor: colors.border }]}
            >
              <MyText style={{ fontSize: 12, color: colors.text }}>切换状态</MyText>
            </TouchableOpacity>

            <TouchableOpacity
              onPress={() => openTagEditor(item)}
              style={[styles.cardActionBtn, { backgroundColor: colors.surface, borderColor: colors.border }]}
            >
              <MyText style={{ fontSize: 12, color: colors.text }}>编辑标签</MyText>
            </TouchableOpacity>

            <TouchableOpacity
              onPress={() =>
                navigation.dispatch(
                  StackActions.push('ThreadNativeWebview', { url: getMobileThreadUrl(item.id) }),
                )
              }
              style={[styles.cardActionBtn, { backgroundColor: colors.surface, borderColor: colors.border }]}
            >
              <MyText style={{ fontSize: 12, color: colors.text }}>原帖</MyText>
            </TouchableOpacity>

            <TouchableOpacity
              onPress={() => handleRemoveFavorite(item)}
              style={[styles.cardActionBtn, { backgroundColor: colors.surface, borderColor: colors.border }]}
            >
              <MyText style={{ fontSize: 12, color: colors.danger }}>移除</MyText>
            </TouchableOpacity>
          </View>
        </TouchableOpacity>
        </View>
      );
    },
    [
      colors,
      numColumns,
      scriptConversion,
      handleOpenItem,
      handleCycleReadStatus,
      openTagEditor,
      navigation,
      handleRemoveFavorite,
    ],
  );

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <StatusBar style={theme.statusBarStyle} backgroundColor={colors.surfaceAlt} />

      {/* Header */}
      <View
        style={[
          styles.header,
          { backgroundColor: colors.surfaceAlt, borderBottomColor: colors.divider },
        ]}
      >
        {!isWeb ? (
          <TouchableOpacity
            onPress={handleOpenDrawer}
            style={[styles.iconBtn, { backgroundColor: colors.card, borderColor: colors.border }]}
          >
            <MyText style={{ fontSize: 18, color: colors.text }}>☰</MyText>
          </TouchableOpacity>
        ) : null}

        <View style={styles.headerTitleBox}>
          <MyText style={[styles.headerTitle, { color: colors.text }]}>
            我的收藏 ({allFavorites.length})
          </MyText>
          {snap.favoritesSyncStatus.lastSyncedAt > 0 ? (
            <MyText style={{ fontSize: 11, color: colors.textSecondary }}>
              已同步 · {new Date(snap.favoritesSyncStatus.lastSyncedAt).toLocaleTimeString()}
            </MyText>
          ) : null}
        </View>

        <TouchableOpacity
          disabled={snap.favoritesSyncStatus.syncing}
          onPress={handleSync}
          style={[styles.syncBtn, { backgroundColor: colors.primary }]}
        >
          {snap.favoritesSyncStatus.syncing ? (
            <ActivityIndicator size="small" color={colors.primaryText} />
          ) : (
            <MyText style={{ color: colors.primaryText, fontSize: 13, fontWeight: '700' }}>
              同步论坛
            </MyText>
          )}
        </TouchableOpacity>
      </View>

      {/* Multi-facet Filter Bar */}
      <FavoriteFilterBar
        filter={filter}
        availableCategories={availableCategories}
        availableCustomTags={availableCustomTags}
        updatedCount={updatedCount}
        checkingUpdates={checkingUpdates}
        updateProgressText={updateProgressText}
        totalCount={allFavorites.length}
        filteredCount={filteredFavorites.length}
        onChangeFilter={setFilter}
        onResetFilter={() => setFilter(DEFAULT_FILTER)}
        onCheckUpdates={handleCheckUpdates}
      />

      {/* Favorites List */}
      <FlatList
        key={`fav-grid-${numColumns}`}
        data={filteredFavorites}
        numColumns={numColumns}
        columnWrapperStyle={numColumns > 1 ? styles.gridRow : undefined}
        keyExtractor={(item) => item.id}
        renderItem={renderFavoriteCard}
        removeClippedSubviews={false}
        extraData={`${theme.id}:${scriptConversion}:${updatedCount}:${allFavorites.length}:${numColumns}`}
        contentContainerStyle={
          filteredFavorites.length === 0 ? styles.emptyContainer : styles.listContent
        }
        refreshControl={
          <RefreshControl
            refreshing={refreshing || snap.favoritesSyncStatus.syncing}
            onRefresh={handleSync}
            colors={[colors.primary]}
            tintColor={colors.primary}
          />
        }
        ListEmptyComponent={
          <View style={styles.emptyBox}>
            <MyText style={{ fontSize: 15, fontWeight: '700', color: colors.text }}>
              {allFavorites.length === 0
                ? '暂无收藏内容'
                : filter.updatedOnly
                ? '暂无检测到楼主更新的帖子'
                : '没有符合筛选条件的收藏'}
            </MyText>
            <MyText
              style={{
                fontSize: 13,
                color: colors.textSecondary,
                textAlign: 'center',
                marginTop: 8,
                lineHeight: 20,
              }}
            >
              {allFavorites.length === 0
                ? '在轻小说列表或阅读页点击 ♥ 收藏帖子，或点击右上角“同步论坛”导入账号收藏。'
                : filter.updatedOnly
                ? '可点击上方“查更新”检测已读/在读帖子是否有楼主新楼层，或重置筛选查看全部。'
                : '可以尝试清空搜索词或点击“重置”。'}
            </MyText>
          </View>
        }
      />

      {/* Tag Editor Modal */}
      <Modal
        visible={Boolean(editingItem)}
        transparent
        animationType="fade"
        onRequestClose={() => setEditingItem(null)}
      >
        <Pressable style={styles.modalBackdrop} onPress={() => setEditingItem(null)}>
          <Pressable
            onPress={() => {}}
            style={[
              styles.modalCard,
              { backgroundColor: colors.card, borderColor: colors.border },
            ]}
          >
            <MyText style={[styles.modalTitle, { color: colors.text }]}>编辑自定义标签</MyText>
            <MyText
              numberOfLines={1}
              style={{ fontSize: 12, color: colors.textSecondary, marginBottom: 10 }}
            >
              {editingItem?.title ? convertChinese(editingItem.title, scriptConversion) : ''}
            </MyText>

            <View style={styles.addTagRow}>
              <TextInput
                allowFontScaling={false}
                value={newTagInput}
                onChangeText={setNewTagInput}
                onSubmitEditing={() => handleAddDraftTag(newTagInput)}
                placeholder="输入新标签..."
                placeholderTextColor={colors.textSecondary}
                style={[
                  styles.tagInput,
                  {
                    color: colors.text,
                    borderColor: colors.border,
                    backgroundColor: colors.surface,
                  },
                ]}
              />
              <TouchableOpacity
                onPress={() => handleAddDraftTag(newTagInput)}
                style={[styles.addTagBtn, { backgroundColor: colors.primary }]}
              >
                <MyText style={{ color: colors.primaryText, fontWeight: '700', fontSize: 13 }}>
                  添加
                </MyText>
              </TouchableOpacity>
            </View>

            <MyText style={{ fontSize: 12, color: colors.textSecondary, marginBottom: 6 }}>
              当前标签（点击移除）：
            </MyText>
            <View style={styles.modalTagWrap}>
              {draftTags.length > 0 ? (
                draftTags.map((tag) => (
                  <TouchableOpacity
                    key={tag}
                    onPress={() => handleRemoveDraftTag(tag)}
                    style={[
                      styles.modalTagChip,
                      { backgroundColor: colors.accentSoft, borderColor: colors.primary },
                    ]}
                  >
                    <MyText style={{ fontSize: 12, color: colors.primary, fontWeight: '600' }}>
                      {tag} ✕
                    </MyText>
                  </TouchableOpacity>
                ))
              ) : (
                <MyText style={{ fontSize: 12, color: colors.textSecondary }}>暂无标签</MyText>
              )}
            </View>

            <MyText
              style={{ fontSize: 12, color: colors.textSecondary, marginTop: 10, marginBottom: 6 }}
            >
              常用推荐标签：
            </MyText>
            <View style={styles.modalTagWrap}>
              {SUGGESTED_TAGS.filter((t) => !draftTags.includes(t)).map((tag) => (
                <TouchableOpacity
                  key={tag}
                  onPress={() => handleAddDraftTag(tag)}
                  style={[
                    styles.modalTagChip,
                    { backgroundColor: colors.surface, borderColor: colors.border },
                  ]}
                >
                  <MyText style={{ fontSize: 12, color: colors.text }}>+ {tag}</MyText>
                </TouchableOpacity>
              ))}
            </View>

            <View style={styles.modalFooter}>
              <TouchableOpacity
                onPress={() => setEditingItem(null)}
                style={[
                  styles.modalFooterBtn,
                  { backgroundColor: colors.surface, borderColor: colors.border },
                ]}
              >
                <MyText style={{ color: colors.text, fontWeight: '600' }}>取消</MyText>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={handleSaveTags}
                style={[styles.modalFooterBtn, { backgroundColor: colors.primary }]}
              >
                <MyText style={{ color: colors.primaryText, fontWeight: '700' }}>保存</MyText>
              </TouchableOpacity>
            </View>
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
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderBottomWidth: 1,
    gap: 10,
  },
  iconBtn: {
    width: 38,
    height: 38,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTitleBox: {
    flex: 1,
  },
  headerTitle: {
    fontSize: 16,
    fontWeight: '700',
  },
  syncBtn: {
    height: 36,
    minWidth: 76,
    paddingHorizontal: 12,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  listContent: {
    paddingVertical: 6,
  },
  emptyContainer: {
    flexGrow: 1,
    justifyContent: 'center',
  },
  emptyBox: {
    paddingHorizontal: 28,
    alignItems: 'center',
  },
  card: {
    marginHorizontal: 12,
    marginVertical: 6,
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderRadius: 12,
    borderWidth: 1,
  },
  cardTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 6,
    gap: 8,
  },
  badgeGroup: {
    flex: 1,
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  badge: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 6,
    borderWidth: 1,
  },
  badgeText: {
    fontSize: 11,
    fontWeight: '600',
  },
  statusPill: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 10,
    borderWidth: 1,
  },
  cardTitle: {
    fontSize: 15,
    fontWeight: '700',
    lineHeight: 22,
    marginBottom: 6,
  },
  cardMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    marginBottom: 8,
  },
  tagsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginBottom: 8,
  },
  tagChip: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
    borderWidth: 1,
  },
  cardActions: {
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingTop: 8,
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: 8,
  },
  cardActionBtn: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
    borderWidth: 1,
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.45)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  modalCard: {
    width: '100%',
    maxWidth: Platform.OS === 'web' ? 460 : 360,
    borderRadius: 14,
    borderWidth: 1,
    padding: 16,
  },
  gridRow: {
    paddingHorizontal: 4,
    alignItems: 'stretch',
  },
  modalTitle: {
    fontSize: 16,
    fontWeight: '700',
    marginBottom: 4,
  },
  addTagRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 12,
  },
  tagInput: {
    flex: 1,
    height: 38,
    borderRadius: 8,
    borderWidth: 1,
    paddingHorizontal: 10,
    fontSize: 14,
  },
  addTagBtn: {
    paddingHorizontal: 14,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalTagWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  modalTagChip: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 12,
    borderWidth: 1,
  },
  modalFooter: {
    marginTop: 16,
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: 10,
  },
  modalFooterBtn: {
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: 'transparent',
  },
});

export default FavoritesScreen;

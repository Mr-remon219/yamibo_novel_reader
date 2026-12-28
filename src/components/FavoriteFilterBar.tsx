import React, { useState } from 'react';
import {
  ActivityIndicator,
  ScrollView,
  StyleSheet,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { useSnapshot } from 'valtio';
import MyText from './MyText';
import { getThemeById } from '../constants/themes';
import type {
  FavoriteCategory,
  FavoriteContentType,
  FavoriteFilterState,
  FavoriteReadStatus,
  FavoriteSortOrder,
} from '../constants/types';
import { appStore } from '../store/appStore';

interface FavoriteFilterBarProps {
  filter: FavoriteFilterState;
  availableCategories: FavoriteCategory[];
  availableCustomTags: string[];
  updatedCount: number;
  checkingUpdates: boolean;
  updateProgressText?: string;
  totalCount: number;
  filteredCount: number;
  onChangeFilter: (next: FavoriteFilterState) => void;
  onResetFilter: () => void;
  onCheckUpdates: () => void;
}

const CONTENT_TYPE_OPTIONS: Array<{ value: 'all' | FavoriteContentType; label: string }> = [
  { value: 'all', label: '全部' },
  { value: 'novel', label: '轻小说' },
  { value: 'manga', label: '漫画' },
  { value: 'other', label: '其他' },
];

const READ_STATUS_OPTIONS: Array<{ value: 'all' | FavoriteReadStatus; label: string }> = [
  { value: 'all', label: '全部' },
  { value: 'unread', label: '未读' },
  { value: 'reading', label: '在读' },
  { value: 'finished', label: '已读完' },
];

const SECTION_OPTIONS: Array<{ value: string; label: string }> = [
  { value: 'all', label: '全部版块' },
  { value: '55', label: '轻小说/译文' },
  { value: '49', label: '文学区' },
  { value: '60', label: 'TXT小说' },
  { value: '30', label: '中文漫画' },
  { value: '37', label: '漫画图源' },
];

const SORT_OPTIONS: Array<{ value: FavoriteSortOrder; label: string }> = [
  { value: 'addedDesc', label: '最近收藏' },
  { value: 'authorUpdatedDesc', label: '最近更新' },
  { value: 'recentRead', label: '最近阅读' },
  { value: 'titleAsc', label: '标题' },
  { value: 'authorAsc', label: '作者' },
];

const FavoriteFilterBar: React.FC<FavoriteFilterBarProps> = ({
  filter,
  availableCategories,
  availableCustomTags,
  updatedCount,
  checkingUpdates,
  updateProgressText,
  totalCount,
  filteredCount,
  onChangeFilter,
  onResetFilter,
  onCheckUpdates,
}) => {
  const snap = useSnapshot(appStore);
  const theme = getThemeById(snap.config.themeId);
  const { colors } = theme;
  const [expanded, setExpanded] = useState(true);

  const selectedCategory = filter.category || 'all';
  const updatedOnly = Boolean(filter.updatedOnly);

  const hasActiveFilter =
    Boolean(filter.keyword.trim()) ||
    filter.contentType !== 'all' ||
    filter.fid !== 'all' ||
    filter.readStatus !== 'all' ||
    selectedCategory !== 'all' ||
    updatedOnly ||
    filter.tag !== 'all' ||
    filter.sortOrder !== 'addedDesc';

  const renderChip = (
    label: string,
    selected: boolean,
    onPress: () => void,
    key?: string,
    highlightBorder?: boolean,
  ) => (
    <TouchableOpacity
      key={key || label}
      onPress={onPress}
      style={[
        styles.chip,
        {
          backgroundColor: selected ? colors.primary : highlightBorder ? colors.accentSoft : colors.card,
          borderColor: selected ? colors.primary : highlightBorder ? colors.primary : colors.border,
        },
      ]}
    >
      <MyText
        style={[
          styles.chipText,
          { color: selected ? colors.primaryText : highlightBorder ? colors.primary : colors.text },
        ]}
      >
        {label}
      </MyText>
    </TouchableOpacity>
  );

  return (
    <View
      style={[
        styles.container,
        {
          backgroundColor: colors.surface,
          borderBottomColor: colors.divider,
        },
      ]}
    >
      <View
        style={[
          styles.searchRow,
          {
            backgroundColor: colors.card,
            borderColor: colors.border,
          },
        ]}
      >
        <TextInput
          allowFontScaling={false}
          value={filter.keyword}
          onChangeText={(keyword) => onChangeFilter({ ...filter, keyword })}
          placeholder="搜索标题 / 作者 / 分类..."
          placeholderTextColor={colors.textSecondary}
          returnKeyType="search"
          style={[styles.searchInput, { color: colors.text }]}
        />
        {filter.keyword.length > 0 ? (
          <TouchableOpacity
            onPress={() => onChangeFilter({ ...filter, keyword: '' })}
            style={styles.clearBtn}
          >
            <MyText style={{ color: colors.textSecondary, fontSize: 13 }}>清空</MyText>
          </TouchableOpacity>
        ) : null}
      </View>

      <View style={styles.summaryRow}>
        <MyText style={[styles.summaryText, { color: colors.textSecondary }]}>
          显示 {filteredCount} / {totalCount} 项
          {updatedCount > 0 ? ` · ${updatedCount} 篇已更新` : ''}
        </MyText>
        <View style={styles.summaryActions}>
          <TouchableOpacity
            disabled={checkingUpdates || totalCount === 0}
            onPress={onCheckUpdates}
            style={[
              styles.actionPill,
              styles.checkUpdateBtn,
              {
                backgroundColor: colors.accentSoft,
                borderColor: colors.border,
                opacity: totalCount === 0 ? 0.5 : 1,
              },
            ]}
          >
            {checkingUpdates ? (
              <ActivityIndicator size="small" color={colors.primary} style={{ transform: [{ scale: 0.7 }] }} />
            ) : null}
            <MyText style={[styles.actionPillText, { color: colors.primary }]}>
              {checkingUpdates ? updateProgressText || '检测中...' : '查更新'}
            </MyText>
          </TouchableOpacity>
          {hasActiveFilter ? (
            <TouchableOpacity
              onPress={onResetFilter}
              style={[
                styles.actionPill,
                {
                  backgroundColor: colors.accentSoft,
                  borderColor: colors.border,
                },
              ]}
            >
              <MyText style={[styles.actionPillText, { color: colors.primary }]}>
                重置
              </MyText>
            </TouchableOpacity>
          ) : null}
          <TouchableOpacity
            onPress={() => setExpanded((prev) => !prev)}
            style={[
              styles.actionPill,
              {
                backgroundColor: colors.card,
                borderColor: colors.border,
              },
            ]}
          >
            <MyText style={[styles.actionPillText, { color: colors.text }]}>
              {expanded ? '收起' : '展开'}
            </MyText>
          </TouchableOpacity>
        </View>
      </View>

      {/* Primary always-visible labeled rows: read/update status + content type */}
      <View style={styles.labeledRow}>
        <MyText style={[styles.rowLabel, { color: colors.textSecondary }]}>状态</MyText>
        <ScrollView
          horizontal
          style={styles.rowScroll}
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.chipRow}
        >
          {renderChip(
            updatedCount > 0 ? `楼主更新 (${updatedCount})` : '楼主更新',
            updatedOnly,
            () => onChangeFilter({ ...filter, updatedOnly: !updatedOnly }),
            'updated-only',
            updatedCount > 0 && !updatedOnly,
          )}
          <View style={[styles.verticalDivider, { backgroundColor: colors.divider }]} />
          {READ_STATUS_OPTIONS.map((opt) =>
            renderChip(
              opt.label,
              filter.readStatus === opt.value,
              () => onChangeFilter({ ...filter, readStatus: opt.value }),
              `status-${opt.value}`,
            ),
          )}
        </ScrollView>
      </View>

      <View style={styles.labeledRow}>
        <MyText style={[styles.rowLabel, { color: colors.textSecondary }]}>类型</MyText>
        <ScrollView
          horizontal
          style={styles.rowScroll}
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.chipRow}
        >
          {CONTENT_TYPE_OPTIONS.map((opt) =>
            renderChip(
              opt.label,
              filter.contentType === opt.value,
              () => onChangeFilter({ ...filter, contentType: opt.value }),
              `type-${opt.value}`,
            ),
          )}
        </ScrollView>
      </View>

      {expanded ? (
        <View style={styles.expandedSection}>
          {/* Pinned row label outside horizontal ScrollView so it stays flush left */}
          <View style={styles.labeledRow}>
            <MyText style={[styles.rowLabel, { color: colors.textSecondary }]}>版块</MyText>
            <ScrollView
              horizontal
              style={styles.rowScroll}
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.chipRow}
            >
              {SECTION_OPTIONS.map((opt) =>
                renderChip(
                  opt.label,
                  filter.fid === opt.value,
                  () => onChangeFilter({ ...filter, fid: opt.value }),
                  `fid-${opt.value}`,
                ),
              )}
            </ScrollView>
          </View>

          {availableCategories.length > 0 ? (
            <View style={styles.labeledRow}>
              <MyText style={[styles.rowLabel, { color: colors.textSecondary }]}>分类</MyText>
              <ScrollView
                horizontal
                style={styles.rowScroll}
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.chipRow}
              >
                {renderChip(
                  '全部',
                  selectedCategory === 'all',
                  () => onChangeFilter({ ...filter, category: 'all' }),
                  'cat-all',
                )}
                {availableCategories.map((cat) =>
                  renderChip(
                    cat,
                    selectedCategory === cat,
                    () =>
                      onChangeFilter({
                        ...filter,
                        category: selectedCategory === cat ? 'all' : cat,
                      }),
                    `cat-${cat}`,
                  ),
                )}
              </ScrollView>
            </View>
          ) : null}

          {availableCustomTags.length > 0 ? (
            <View style={styles.labeledRow}>
              <MyText style={[styles.rowLabel, { color: colors.textSecondary }]}>标签</MyText>
              <ScrollView
                horizontal
                style={styles.rowScroll}
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.chipRow}
              >
                {renderChip(
                  '全部',
                  filter.tag === 'all',
                  () => onChangeFilter({ ...filter, tag: 'all' }),
                  'tag-all',
                )}
                {availableCustomTags.map((tag) =>
                  renderChip(
                    `#${tag}`,
                    filter.tag === tag,
                    () =>
                      onChangeFilter({
                        ...filter,
                        tag: filter.tag === tag ? 'all' : tag,
                      }),
                    `tag-${tag}`,
                  ),
                )}
              </ScrollView>
            </View>
          ) : null}

          <View style={styles.labeledRow}>
            <MyText style={[styles.rowLabel, { color: colors.textSecondary }]}>排序</MyText>
            <ScrollView
              horizontal
              style={styles.rowScroll}
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.chipRow}
            >
              {SORT_OPTIONS.map((opt) =>
                renderChip(
                  opt.label,
                  filter.sortOrder === opt.value,
                  () => onChangeFilter({ ...filter, sortOrder: opt.value }),
                  `sort-${opt.value}`,
                ),
              )}
            </ScrollView>
          </View>
        </View>
      ) : null}
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    paddingHorizontal: 12,
    paddingTop: 10,
    paddingBottom: 8,
    borderBottomWidth: 1,
    gap: 8,
  },
  searchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 10,
    height: 40,
  },
  searchInput: {
    flex: 1,
    fontSize: 14,
    paddingVertical: 0,
  },
  clearBtn: {
    paddingLeft: 8,
    paddingVertical: 4,
  },
  summaryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  summaryText: {
    fontSize: 12,
    flexShrink: 1,
  },
  summaryActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexShrink: 0,
  },
  actionPill: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 12,
    borderWidth: 1,
  },
  checkUpdateBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
  },
  actionPillText: {
    fontSize: 12,
    fontWeight: '600',
  },
  labeledRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  rowScroll: {
    flex: 1,
  },
  chipRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingVertical: 2,
    paddingRight: 8,
  },
  chip: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 14,
    borderWidth: 1,
  },
  chipText: {
    fontSize: 12,
    fontWeight: '500',
  },
  verticalDivider: {
    width: 1,
    height: 18,
    marginHorizontal: 2,
  },
  expandedSection: {
    gap: 6,
  },
  rowLabel: {
    fontSize: 12,
    fontWeight: '700',
    width: 34,
    flexShrink: 0,
  },
});

export default React.memo(FavoriteFilterBar);

import React from 'react';
import { StyleSheet, TouchableOpacity, View } from 'react-native';
import { useSnapshot } from 'valtio';
import MyText from './MyText';
import { getThemeById } from '../constants/themes';
import { NOVEL_FORUM_FIDS } from '../constants/urls';
import type { NovelReadProgressEntry, NovelThreadSummary } from '../constants/types';
import { appStore } from '../store/appStore';
import { convertChinese, resolveScriptConversionMode } from '../utils/chineseConverter';

interface NovelThreadCardProps {
  thread: NovelThreadSummary;
  isFavorited: boolean;
  progress?: NovelReadProgressEntry;
  showSectionBadge?: boolean;
  onPress: (thread: NovelThreadSummary) => void;
  onToggleFavorite: (thread: NovelThreadSummary) => void;
}

const FORUM_NAME_MAP: Record<string, string> = NOVEL_FORUM_FIDS.reduce(
  (acc, item) => {
    acc[item.id] = item.shortName;
    return acc;
  },
  {} as Record<string, string>,
);

const NovelThreadCard: React.FC<NovelThreadCardProps> = ({
  thread,
  isFavorited,
  progress,
  showSectionBadge = false,
  onPress,
  onToggleFavorite,
}) => {
  const snap = useSnapshot(appStore);
  const theme = getThemeById(snap.config.themeId);
  const { colors } = theme;
  const scriptConversion = resolveScriptConversionMode(snap.config.scriptConversion);

  const sectionLabel = showSectionBadge ? FORUM_NAME_MAP[thread.fid] : undefined;
  const displayTitle = convertChinese(thread.title, scriptConversion);
  const displayTypeName = thread.typeName
    ? convertChinese(thread.typeName, scriptConversion)
    : undefined;
  const displayAuthorName = convertChinese(thread.authorName || '匿名', scriptConversion);
  const displayLastPoster = thread.lastPoster
    ? convertChinese(thread.lastPoster, scriptConversion)
    : undefined;
  const progressLabel = progress
    ? progress.chapterTitle
      ? `上次读到 P.${progress.page} · ${convertChinese(progress.chapterTitle, scriptConversion)}`
      : `上次读到 P.${progress.page}`
    : undefined;

  return (
    <TouchableOpacity
      activeOpacity={0.78}
      onPress={() => onPress(thread)}
      style={[
        styles.card,
        {
          backgroundColor: colors.card,
          borderColor: colors.border,
        },
      ]}
    >
      <View style={styles.topRow}>
        <View style={styles.badgesRow}>
          {sectionLabel ? (
            <View
              style={[
                styles.badge,
                {
                  backgroundColor: colors.accentSoft,
                  borderColor: colors.border,
                },
              ]}
            >
              <MyText style={[styles.badgeText, { color: colors.text }]}>{sectionLabel}</MyText>
            </View>
          ) : null}

          {thread.typeName ? (
            <View
              style={[
                styles.badge,
                {
                  backgroundColor: colors.surfaceAlt,
                  borderColor: colors.border,
                },
              ]}
            >
              <MyText style={[styles.badgeText, { color: colors.text }]}>
                {displayTypeName}
              </MyText>
            </View>
          ) : null}

          {thread.isDigest ? (
            <View
              style={[
                styles.badge,
                {
                  backgroundColor: colors.badgeBg,
                  borderColor: colors.badgeBg,
                },
              ]}
            >
              <MyText style={[styles.badgeText, { color: colors.badgeText }]}>精华</MyText>
            </View>
          ) : null}
        </View>

        <TouchableOpacity
          hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
          onPress={() => onToggleFavorite(thread)}
          style={[
            styles.favButton,
            {
              backgroundColor: isFavorited ? colors.accentSoft : 'transparent',
              borderColor: isFavorited ? colors.primary : colors.border,
            },
          ]}
        >
          <MyText
            style={{
              fontSize: 15,
              color: isFavorited ? colors.primary : colors.textSecondary,
              fontWeight: '600',
            }}
          >
            {isFavorited ? '♥' : '♡'}
          </MyText>
        </TouchableOpacity>
      </View>

      <MyText
        numberOfLines={2}
        style={[
          styles.title,
          {
            color: colors.text,
          },
        ]}
      >
        {displayTitle}
      </MyText>

      {progressLabel ? (
        <View
          style={[
            styles.progressPill,
            {
              backgroundColor: colors.accentSoft,
              borderColor: colors.border,
            },
          ]}
        >
          <MyText
            numberOfLines={1}
            style={[styles.progressText, { color: colors.primary }]}
          >
            {progressLabel}
          </MyText>
        </View>
      ) : null}

      <View style={styles.metaRow}>
        <MyText
          numberOfLines={1}
          style={[styles.authorText, { color: colors.textSecondary }]}
        >
          作者：{displayAuthorName}
        </MyText>
        <MyText style={[styles.statsText, { color: colors.textSecondary }]}>
          回复 {thread.replies} · 浏览 {thread.views}
        </MyText>
      </View>

      <View style={[styles.dateRow, { borderTopColor: colors.divider }]}>
        <MyText numberOfLines={1} style={[styles.dateText, { color: colors.textSecondary }]}>
          发布：{thread.publishDate || '--'}
        </MyText>
        <MyText numberOfLines={1} style={[styles.dateText, { color: colors.textSecondary }]}>
          最后回复：
          {displayLastPoster ? `${displayLastPoster} · ` : ''}
          {thread.lastPostDate || thread.publishDate || '--'}
        </MyText>
      </View>
    </TouchableOpacity>
  );
};

const styles = StyleSheet.create({
  card: {
    marginHorizontal: 12,
    marginVertical: 6,
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderRadius: 12,
    borderWidth: 1,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 6,
    gap: 8,
  },
  badgesRow: {
    flex: 1,
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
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
  favButton: {
    width: 30,
    height: 28,
    borderRadius: 14,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: {
    fontSize: 16,
    fontWeight: '700',
    lineHeight: 23,
    marginBottom: 8,
  },
  progressPill: {
    alignSelf: 'flex-start',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    borderWidth: 1,
    marginBottom: 8,
    maxWidth: '100%',
  },
  progressText: {
    fontSize: 12,
    fontWeight: '600',
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    marginBottom: 6,
  },
  authorText: {
    fontSize: 12,
    flex: 1,
  },
  statsText: {
    fontSize: 12,
  },
  dateRow: {
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingTop: 6,
    flexDirection: 'row',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 6,
  },
  dateText: {
    fontSize: 11,
  },
});

export default React.memo(NovelThreadCard);

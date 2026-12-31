import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  StyleSheet,
  TouchableOpacity,
  View,
} from 'react-native';
import * as Linking from 'expo-linking';
import { StatusBar } from 'expo-status-bar';
import { parse } from 'node-html-parser';
import { useSnapshot } from 'valtio/react';
import MyText from '../components/MyText';
import { getMobileThreadUrl } from '../constants/urls';
import { getDocByWebView, getQueryValue } from '../utils';
import { appStore } from '../store/appStore';
import { getThemeById } from '../constants/themes';

interface CommentPostItem {
  pid: string;
  author: string;
  date: string;
  text: string;
  links: Array<{ label: string; href: string }>;
}

function parseMobileComments(html: string): CommentPostItem[] {
  const root = parse(String(html || ''));
  const postEls = root.querySelectorAll('div.plc.cl[id^="pid"]');
  const results: CommentPostItem[] = [];
  for (const postEl of postEls) {
    const pid = (postEl.getAttribute('id') || '').replace(/^pid/, '') || String(results.length);
    const author = postEl.querySelector('ul.authi a')?.textContent?.trim() || '匿名坛友';
    const date = postEl.querySelector('li.mtime')?.textContent?.trim() || '';
    const msgEl = postEl.querySelector('div.message') || postEl;
    const links: Array<{ label: string; href: string }> = [];
    const seen = new Set<string>();
    for (const a of msgEl.querySelectorAll('a')) {
      const href = (a.getAttribute('href') || '').trim();
      const label = (a.textContent || '').trim();
      if (!href || href.startsWith('javascript') || seen.has(href)) continue;
      if (href.includes('thread-') || href.includes('mod=tag') || href.startsWith('http')) {
        seen.add(href);
        links.push({ label: label || href, href });
      }
    }
    const text = (msgEl.innerText || msgEl.textContent || '')
      .replace(/\r/g, '')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
    if (text || links.length > 0) {
      results.push({ pid, author, date, text, links });
    }
  }
  return results;
}

const CommentScreen: React.FC<{ route: any; navigation: any }> = ({ route, navigation }) => {
  const { id } = route.params as { id: string };
  const { config } = useSnapshot(appStore);
  const theme = getThemeById(config.themeId);
  const [loading, setLoading] = useState(true);
  const [posts, setPosts] = useState<CommentPostItem[]>([]);
  const [error, setError] = useState<string | null>(null);

  const loadComments = useCallback(() => {
    setLoading(true);
    setError(null);
    getDocByWebView(getMobileThreadUrl(id))
      .then((html) => {
        setPosts(parseMobileComments(html));
        setLoading(false);
      })
      .catch((err) => {
        setError(err instanceof Error ? err.message : String(err || '加载评论失败'));
        setLoading(false);
      });
  }, [id]);

  useEffect(() => {
    loadComments();
  }, [loadComments]);

  const handleLinkPress = (href: string) => {
    if (href.startsWith('http') && !href.includes('yamibo.com')) {
      Linking.openURL(href);
      return;
    }
    if (href.includes('thread-')) {
      const threadId = href.split('-')[1];
      if (threadId) {
        navigation.push('MangaDetailLoading', { id: threadId });
      }
      return;
    }
    if (href.includes('mod=tag')) {
      const tagId = getQueryValue(href, 'id');
      if (tagId) {
        navigation.push('Menu', { id: tagId });
      }
      return;
    }
    const fullUrl = href.startsWith('http') ? href : `https://bbs.yamibo.com/${href.replace(/^\//, '')}`;
    Linking.openURL(fullUrl);
  };

  return (
    <View style={[styles.container, { backgroundColor: theme.colors.background }]}>
      <StatusBar style={theme.statusBarStyle} backgroundColor={theme.colors.primary} />
      <View
        style={[
          styles.header,
          {
            backgroundColor: theme.colors.surfaceAlt,
            borderBottomColor: theme.colors.divider,
          },
        ]}
      >
        <TouchableOpacity
          onPress={() => navigation.goBack()}
          style={[
            styles.btn,
            { backgroundColor: theme.colors.card, borderColor: theme.colors.border },
          ]}
        >
          <MyText style={{ fontSize: 13, fontWeight: '600', color: theme.colors.text }}>
            ← 返回
          </MyText>
        </TouchableOpacity>
        <MyText style={{ fontSize: 15, fontWeight: '700', color: theme.colors.text }}>
          评论区
        </MyText>
        <View style={styles.headerActions}>
          <TouchableOpacity
            onPress={loadComments}
            style={[
              styles.btn,
              { backgroundColor: theme.colors.card, borderColor: theme.colors.border },
            ]}
          >
            <MyText style={{ fontSize: 12, color: theme.colors.text }}>刷新</MyText>
          </TouchableOpacity>
          <TouchableOpacity
            onPress={() => Linking.openURL(getMobileThreadUrl(id))}
            style={[
              styles.btn,
              { backgroundColor: theme.colors.card, borderColor: theme.colors.border },
            ]}
          >
            <MyText style={{ fontSize: 12, color: theme.colors.primary }}>原网页</MyText>
          </TouchableOpacity>
        </View>
      </View>

      {loading ? (
        <View style={styles.center}>
          <ActivityIndicator size="small" color={theme.colors.primary} />
          <MyText style={{ marginTop: 10, color: theme.colors.textSecondary }}>加载评论中...</MyText>
        </View>
      ) : error ? (
        <View style={styles.center}>
          <MyText style={{ color: theme.colors.danger }}>{error}</MyText>
          <TouchableOpacity
            onPress={loadComments}
            style={[styles.retryBtn, { backgroundColor: theme.colors.primary }]}
          >
            <MyText style={{ color: theme.colors.primaryText, fontWeight: '600' }}>重试</MyText>
          </TouchableOpacity>
        </View>
      ) : (
        <FlatList
          data={posts}
          keyExtractor={(item) => item.pid}
          contentContainerStyle={styles.listContent}
          ListEmptyComponent={
            <View style={styles.center}>
              <MyText style={{ color: theme.colors.textSecondary }}>暂无评论内容</MyText>
            </View>
          }
          renderItem={({ item, index }) => (
            <View
              style={[
                styles.postCard,
                { backgroundColor: theme.colors.card, borderColor: theme.colors.border },
              ]}
            >
              <View style={styles.postHeader}>
                <MyText style={{ fontSize: 13, fontWeight: '700', color: theme.colors.text }}>
                  {item.author}
                </MyText>
                <MyText style={{ fontSize: 12, color: theme.colors.textSecondary }}>
                  #{index + 1} {item.date}
                </MyText>
              </View>
              {item.text ? (
                <MyText
                  selectable
                  style={{ fontSize: 14, lineHeight: 22, color: theme.colors.text, marginTop: 8 }}
                >
                  {item.text}
                </MyText>
              ) : null}
              {item.links.length > 0 ? (
                <View style={styles.linksRow}>
                  {item.links.map((link) => (
                    <TouchableOpacity
                      key={link.href}
                      onPress={() => handleLinkPress(link.href)}
                      style={[
                        styles.linkChip,
                        {
                          backgroundColor: theme.colors.badgeBg,
                          borderColor: theme.colors.border,
                        },
                      ]}
                    >
                      <MyText style={{ fontSize: 12, color: theme.colors.badgeText }}>
                        {link.label}
                      </MyText>
                    </TouchableOpacity>
                  ))}
                </View>
              ) : null}
            </View>
          )}
        />
      )}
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
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderBottomWidth: 1,
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  btn: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 8,
    borderWidth: 1,
  },
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  retryBtn: {
    marginTop: 12,
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 8,
  },
  listContent: {
    padding: 14,
    gap: 10,
    maxWidth: 880,
    width: '100%',
    alignSelf: 'center',
  },
  postCard: {
    padding: 14,
    borderRadius: 10,
    borderWidth: 1,
  },
  postHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  linksRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 10,
  },
  linkChip: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 6,
    borderWidth: 1,
  },
});

export default CommentScreen;

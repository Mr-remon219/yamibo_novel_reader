import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  StyleSheet,
  TouchableOpacity,
  View,
} from 'react-native';
import * as Linking from 'expo-linking';
import { parse } from 'node-html-parser';
import { useSnapshot } from 'valtio/react';
import MyText from '../components/MyText';
import { getMenuUrl } from '../constants/urls';
import { getDocByWebView } from '../utils';
import { appStore } from '../store/appStore';
import { getThemeById } from '../constants/themes';

interface TagThreadItem {
  id: string;
  title: string;
}

function parseTagMenuThreads(html: string): TagThreadItem[] {
  const root = parse(String(html || ''));
  const items: TagThreadItem[] = [];
  const seen = new Set<string>();
  for (const link of root.querySelectorAll('a')) {
    const href = (link.getAttribute('href') || '').trim();
    if (!href.includes('thread-')) continue;
    const match = href.match(/thread-(\d+)-/);
    const threadId = match?.[1] || href.split('-')[1] || '';
    const title = (link.textContent || '').trim();
    if (!threadId || !title || seen.has(threadId)) continue;
    seen.add(threadId);
    items.push({ id: threadId, title });
  }
  return items;
}

const MenuScreen: React.FC<{ route: any; navigation: any }> = ({ route, navigation }) => {
  const { id } = route.params as { id: string };
  const { config } = useSnapshot(appStore);
  const theme = getThemeById(config.themeId);
  const [loading, setLoading] = useState(true);
  const [threads, setThreads] = useState<TagThreadItem[]>([]);
  const [error, setError] = useState<string | null>(null);

  const loadTagThreads = useCallback(() => {
    setLoading(true);
    setError(null);
    getDocByWebView(getMenuUrl(id))
      .then((html) => {
        setThreads(parseTagMenuThreads(html));
        setLoading(false);
      })
      .catch((err) => {
        setError(err instanceof Error ? err.message : String(err || '加载标签列表失败'));
        setLoading(false);
      });
  }, [id]);

  useEffect(() => {
    loadTagThreads();
  }, [loadTagThreads]);

  return (
    <View style={[styles.container, { backgroundColor: theme.colors.background }]}>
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
          标签关联作品 #{id}
        </MyText>
        <TouchableOpacity
          onPress={() => Linking.openURL(getMenuUrl(id))}
          style={[
            styles.btn,
            { backgroundColor: theme.colors.card, borderColor: theme.colors.border },
          ]}
        >
          <MyText style={{ fontSize: 12, color: theme.colors.primary }}>原网页</MyText>
        </TouchableOpacity>
      </View>

      {loading ? (
        <View style={styles.center}>
          <ActivityIndicator size="small" color={theme.colors.primary} />
          <MyText style={{ marginTop: 10, color: theme.colors.textSecondary }}>加载中...</MyText>
        </View>
      ) : error ? (
        <View style={styles.center}>
          <MyText style={{ color: theme.colors.danger }}>{error}</MyText>
          <TouchableOpacity
            onPress={loadTagThreads}
            style={[styles.retryBtn, { backgroundColor: theme.colors.primary }]}
          >
            <MyText style={{ color: theme.colors.primaryText, fontWeight: '600' }}>重试</MyText>
          </TouchableOpacity>
        </View>
      ) : (
        <FlatList
          data={threads}
          keyExtractor={(item) => item.id}
          contentContainerStyle={styles.listContent}
          ListEmptyComponent={
            <View style={styles.center}>
              <MyText style={{ color: theme.colors.textSecondary }}>暂无相关主题</MyText>
            </View>
          }
          renderItem={({ item }) => (
            <TouchableOpacity
              onPress={() => navigation.push('MangaDetailLoading', { id: item.id })}
              style={[
                styles.rowCard,
                { backgroundColor: theme.colors.card, borderColor: theme.colors.border },
              ]}
            >
              <MyText style={{ fontSize: 15, fontWeight: '600', color: theme.colors.text }}>
                {item.title}
              </MyText>
              <MyText style={{ fontSize: 12, color: theme.colors.textSecondary, marginTop: 4 }}>
                TID: {item.id}
              </MyText>
            </TouchableOpacity>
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
  },
  rowCard: {
    padding: 14,
    borderRadius: 10,
    borderWidth: 1,
  },
});

export default MenuScreen;

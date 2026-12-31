import React, { useEffect, useState } from 'react';
import { ActivityIndicator, StyleSheet, TouchableOpacity, View } from 'react-native';
import * as Linking from 'expo-linking';
import { useNavigation } from '@react-navigation/native';
import { parse } from 'node-html-parser';
import { useSnapshot } from 'valtio/react';
import MyText from './MyText';
import { getMobileThreadUrl } from '../constants/urls';
import { getDocByWebView, getQueryValue } from '../utils';
import { appStore } from '../store/appStore';
import { getThemeById } from '../constants/themes';

interface ExtractedLink {
  label: string;
  href: string;
}

interface ParsedCommentSummary {
  author: string;
  date: string;
  text: string;
  links: ExtractedLink[];
}

function parseFirstPostSummary(html: string): ParsedCommentSummary | null {
  try {
    const root = parse(String(html || ''));
    const firstPlc = root.querySelector('div.plc.cl[id^="pid"]') || root.querySelector('div.plc.cl');
    if (!firstPlc) {
      return null;
    }
    const author = firstPlc.querySelector('ul.authi a')?.textContent?.trim() || '楼主';
    const date = firstPlc.querySelector('li.mtime')?.textContent?.trim() || '';
    const messageEl = firstPlc.querySelector('div.message') || firstPlc;
    const links: ExtractedLink[] = [];
    const seen = new Set<string>();
    for (const a of messageEl.querySelectorAll('a')) {
      const href = (a.getAttribute('href') || '').trim();
      const label = (a.textContent || '').trim();
      if (!href || href.startsWith('javascript') || seen.has(href)) continue;
      if (href.includes('thread-') || href.includes('mod=tag') || href.startsWith('http')) {
        seen.add(href);
        links.push({ label: label || href, href });
      }
    }
    const text = (messageEl.innerText || messageEl.textContent || '')
      .replace(/\r/g, '')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
    return { author, date, text, links };
  } catch {
    return null;
  }
}

const CommentsWebview: React.FC<{ tid: string; webviewHeight: number }> = ({ tid, webviewHeight }) => {
  const navigation = useNavigation<any>();
  const { config } = useSnapshot(appStore);
  const theme = getThemeById(config.themeId);
  const [loading, setLoading] = useState(true);
  const [summary, setSummary] = useState<ParsedCommentSummary | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    getDocByWebView(getMobileThreadUrl(tid))
      .then((html) => {
        if (cancelled) return;
        setSummary(parseFirstPostSummary(html));
        setLoading(false);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : String(err || '加载简介失败'));
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [tid]);

  const handleLinkPress = (href: string) => {
    if (href.startsWith('http') && !href.includes('yamibo.com')) {
      Linking.openURL(href);
      return;
    }
    if (href.includes('thread-')) {
      const id = href.split('-')[1];
      if (id) {
        navigation.push('MangaDetailLoading', { id });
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
    <View
      style={[
        styles.container,
        {
          minHeight: Math.max(120, webviewHeight || 0),
          backgroundColor: theme.colors.background,
        },
      ]}
    >
      {loading ? (
        <View style={styles.center}>
          <ActivityIndicator size="small" color={theme.colors.primary} />
          <MyText style={{ fontSize: 12, color: theme.colors.textSecondary, marginTop: 8 }}>
            加载原帖简介与标签...
          </MyText>
        </View>
      ) : error ? (
        <View style={styles.center}>
          <MyText style={{ fontSize: 12, color: theme.colors.danger }}>{error}</MyText>
        </View>
      ) : !summary ? (
        <View style={styles.center}>
          <MyText style={{ fontSize: 12, color: theme.colors.textSecondary }}>暂无帖子附注</MyText>
        </View>
      ) : (
        <View
          style={[
            styles.card,
            { backgroundColor: theme.colors.surface, borderColor: theme.colors.border },
          ]}
        >
          <View style={styles.metaRow}>
            <MyText style={{ fontSize: 13, fontWeight: '700', color: theme.colors.text }}>
              {summary.author}
            </MyText>
            {summary.date ? (
              <MyText style={{ fontSize: 12, color: theme.colors.textSecondary }}>
                {summary.date}
              </MyText>
            ) : null}
          </View>
          {summary.text ? (
            <MyText
              selectable
              style={{
                fontSize: 14,
                lineHeight: 22,
                color: theme.colors.text,
                marginTop: 8,
              }}
            >
              {summary.text}
            </MyText>
          ) : null}
          {summary.links.length > 0 ? (
            <View style={styles.linksRow}>
              {summary.links.map((item) => (
                <TouchableOpacity
                  key={item.href}
                  onPress={() => handleLinkPress(item.href)}
                  style={[
                    styles.linkChip,
                    {
                      backgroundColor: theme.colors.badgeBg,
                      borderColor: theme.colors.border,
                    },
                  ]}
                >
                  <MyText style={{ fontSize: 12, color: theme.colors.badgeText }}>
                    {item.label}
                  </MyText>
                </TouchableOpacity>
              ))}
            </View>
          ) : null}
        </View>
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    padding: 12,
  },
  center: {
    paddingVertical: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
  card: {
    borderRadius: 10,
    borderWidth: 1,
    padding: 14,
  },
  metaRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  linksRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 12,
  },
  linkChip: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 6,
    borderWidth: 1,
  },
});

export default CommentsWebview;

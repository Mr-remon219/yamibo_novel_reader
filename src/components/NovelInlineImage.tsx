import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Platform,
  StyleSheet,
  TouchableOpacity,
  View,
  useWindowDimensions,
} from 'react-native';
import { Image } from 'expo-image';
import { useSnapshot } from 'valtio';
import MyText from './MyText';
import { getThemeById } from '../constants/themes';
import { appStore } from '../store/appStore';
import { getPicByWebViewWithHandle } from '../utils';

interface NovelInlineImageProps {
  url: string;
  horizontalPadding: number;
}

export function normalizeNovelImageUrl(rawUrl: string): string {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) {
    return '';
  }
  if (trimmed.startsWith('http://') || trimmed.startsWith('https://') || trimmed.startsWith('file://') || trimmed.startsWith('data:')) {
    return trimmed;
  }
  if (trimmed.startsWith('//')) {
    return `https:${trimmed}`;
  }
  if (trimmed.startsWith('/')) {
    return `https://bbs.yamibo.com${trimmed}`;
  }
  return `https://bbs.yamibo.com/${trimmed}`;
}

interface LoadedPicData {
  uri: string;
  width: number;
  height: number;
}

const NovelInlineImage: React.FC<NovelInlineImageProps> = ({ url, horizontalPadding }) => {
  const snap = useSnapshot(appStore);
  const theme = getThemeById(snap.config.themeId);
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();

  const rawColumnLimit =
    Platform.OS === 'web' && snap.config.novelReader?.desktopMaxWidth
      ? Math.min(windowWidth, snap.config.novelReader.desktopMaxWidth)
      : windowWidth;
  const maxDisplayWidth = Math.max(180, rawColumnLimit - horizontalPadding * 2);
  const normalizedUrl = normalizeNovelImageUrl(url);

  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [picData, setPicData] = useState<LoadedPicData | null>(null);
  const [retryToken, setRetryToken] = useState(0);
  const [previewVisible, setPreviewVisible] = useState(false);

  const loadImage = useCallback(() => {
    setRetryToken((prev) => prev + 1);
  }, []);

  useEffect(() => {
    let cancelled = false;
    if (!normalizedUrl) {
      setLoading(false);
      setErrorMsg('无效的图片地址');
      return () => {
        cancelled = true;
      };
    }

    setLoading(true);
    setErrorMsg(null);

    const priority = retryToken > 0 ? 'high' : 'normal';
    const handle = getPicByWebViewWithHandle(normalizedUrl, { priority });

    handle.promise
      .then((res) => {
        if (cancelled) return;
        const resultUri = String(res?.result || normalizedUrl);
        const rawW = Number(res?.width) || 0;
        const rawH = Number(res?.height) || 0;
        setPicData({
          uri: resultUri,
          width: rawW > 0 ? rawW : 400,
          height: rawH > 0 ? rawH : 260,
        });
        setLoading(false);
      })
      .catch((err) => {
        if (cancelled) return;
        setErrorMsg(err instanceof Error ? err.message : String(err || '图片加载失败'));
        setLoading(false);
      });

    return () => {
      cancelled = true;
      handle.cancel();
    };
  }, [normalizedUrl, retryToken]);

  if (loading) {
    return (
      <View
        style={[
          styles.placeholder,
          {
            width: maxDisplayWidth,
            backgroundColor: theme.colors.surface,
            borderColor: theme.colors.border,
          },
        ]}
      >
        <ActivityIndicator size="small" color={theme.colors.primary} />
        <MyText style={[styles.placeholderText, { color: theme.colors.textSecondary }]}>
          插图加载中...
        </MyText>
      </View>
    );
  }

  if (errorMsg || !picData) {
    return (
      <View
        style={[
          styles.errorBox,
          {
            width: maxDisplayWidth,
            backgroundColor: theme.colors.surface,
            borderColor: theme.colors.border,
          },
        ]}
      >
        <MyText style={[styles.errorText, { color: theme.colors.danger }]}>
          图片加载失败：{errorMsg || '未知错误'}
        </MyText>
        <TouchableOpacity
          onPress={loadImage}
          style={[
            styles.retryButton,
            {
              backgroundColor: theme.colors.primary,
            },
          ]}
        >
          <MyText style={[styles.retryText, { color: theme.colors.primaryText }]}>重试</MyText>
        </TouchableOpacity>
      </View>
    );
  }

  const ratio = picData.width > 0 && picData.height > 0 ? picData.height / picData.width : 0.65;
  const renderWidth = Math.min(maxDisplayWidth, picData.width > 0 ? picData.width : maxDisplayWidth);
  const renderHeight = Math.max(80, Math.round(renderWidth * ratio));

  return (
    <>
      <TouchableOpacity
        activeOpacity={0.9}
        onPress={() => setPreviewVisible(true)}
        style={styles.imageWrapper}
      >
        <Image
          source={{ uri: picData.uri }}
          style={{
            width: renderWidth,
            height: renderHeight,
            borderRadius: 8,
            backgroundColor: theme.colors.surface,
          }}
          contentFit="contain"
        />
      </TouchableOpacity>

      <Modal
        visible={previewVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setPreviewVisible(false)}
      >
        <TouchableOpacity
          activeOpacity={1}
          onPress={() => setPreviewVisible(false)}
          style={styles.previewBackdrop}
        >
          <Image
            source={{ uri: picData.uri }}
            style={{
              width: windowWidth - 24,
              height: windowHeight * 0.85,
            }}
            contentFit="contain"
          />
          <MyText style={styles.previewHint}>轻触任意处关闭</MyText>
        </TouchableOpacity>
      </Modal>
    </>
  );
};

const styles = StyleSheet.create({
  imageWrapper: {
    alignItems: 'center',
    marginVertical: 10,
  },
  placeholder: {
    height: 120,
    borderRadius: 8,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    marginVertical: 10,
    gap: 8,
  },
  placeholderText: {
    fontSize: 12,
  },
  errorBox: {
    paddingVertical: 16,
    paddingHorizontal: 12,
    borderRadius: 8,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    marginVertical: 10,
    gap: 10,
  },
  errorText: {
    fontSize: 12,
    textAlign: 'center',
  },
  retryButton: {
    paddingHorizontal: 16,
    paddingVertical: 6,
    borderRadius: 6,
  },
  retryText: {
    fontSize: 12,
    fontWeight: '600',
  },
  previewBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.92)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  previewHint: {
    color: '#FFFFFF',
    fontSize: 12,
    marginTop: 12,
    opacity: 0.75,
  },
});

export default React.memo(NovelInlineImage);

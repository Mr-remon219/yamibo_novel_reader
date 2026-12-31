import React, { useCallback, useRef, useState } from 'react';
import { StyleSheet, TouchableOpacity, View } from 'react-native';
import * as Linking from 'expo-linking';
import { useSnapshot } from 'valtio/react';
import MyText from './MyText';
import { appStore } from '../store/appStore';
import { getThemeById } from '../constants/themes';

const BrowserWebview: React.FC<{ url: string; navigation: any }> = ({ url, navigation }) => {
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [reloadNonce, setReloadNonce] = useState(0);
  const { config } = useSnapshot(appStore);
  const theme = getThemeById(config.themeId);

  const exitToApp = useCallback(() => {
    if (navigation?.canGoBack?.()) {
      navigation.goBack();
      return;
    }
    navigation?.navigate?.('主页');
  }, [navigation]);

  const handleReload = useCallback(() => {
    setLoaded(false);
    setReloadNonce((n) => n + 1);
  }, []);

  const handleOpenExternal = useCallback(() => {
    if (url) {
      Linking.openURL(url);
    }
  }, [url]);

  return (
    <View style={[styles.container, { backgroundColor: theme.colors.background }]}>
      <View
        style={[
          styles.toolbar,
          {
            backgroundColor: theme.colors.surfaceAlt,
            borderBottomColor: theme.colors.divider,
          },
        ]}
      >
        <TouchableOpacity
          onPress={exitToApp}
          style={[
            styles.toolbarBtn,
            { backgroundColor: theme.colors.card, borderColor: theme.colors.border },
          ]}
        >
          <MyText style={{ fontSize: 13, fontWeight: '700', color: theme.colors.primary }}>
            ← 返回应用
          </MyText>
        </TouchableOpacity>

        <MyText
          numberOfLines={1}
          style={{
            flex: 1,
            fontSize: 12,
            color: theme.colors.textSecondary,
            marginHorizontal: 8,
          }}
        >
          {url}
        </MyText>

        <View style={styles.toolbarRight}>
          <TouchableOpacity
            onPress={handleReload}
            style={[
              styles.toolbarBtn,
              { backgroundColor: theme.colors.card, borderColor: theme.colors.border },
            ]}
          >
            <MyText style={{ fontSize: 12, fontWeight: '600', color: theme.colors.text }}>
              刷新
            </MyText>
          </TouchableOpacity>
          <TouchableOpacity
            onPress={handleOpenExternal}
            style={[
              styles.toolbarBtn,
              { backgroundColor: theme.colors.primary, borderColor: theme.colors.primary },
            ]}
          >
            <MyText style={{ fontSize: 12, fontWeight: '600', color: theme.colors.primaryText }}>
              浏览器打开
            </MyText>
          </TouchableOpacity>
        </View>
      </View>

      {!loaded ? (
        <View style={styles.loadingBanner}>
          <MyText style={{ fontSize: 12, color: theme.colors.textSecondary }}>
            正在加载页面... 如目标站点限制内嵌显示，可点击右上角“浏览器打开”。
          </MyText>
        </View>
      ) : null}

      <View style={styles.frameWrapper}>
        {React.createElement('iframe', {
          key: `${url}-${reloadNonce}`,
          ref: iframeRef,
          src: url,
          title: 'yamibo-browser',
          onLoad: () => setLoaded(true),
          style: {
            width: '100%',
            height: '100%',
            border: 'none',
            backgroundColor: '#ffffff',
          },
        })}
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  toolbar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderBottomWidth: 1,
    gap: 8,
  },
  toolbarRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  toolbarBtn: {
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 8,
    borderWidth: 1,
  },
  loadingBanner: {
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  frameWrapper: {
    flex: 1,
  },
});

export default BrowserWebview;

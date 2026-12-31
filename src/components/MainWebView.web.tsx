import React, { useEffect, useState } from 'react';
import { ActivityIndicator, StyleSheet, TouchableOpacity, View } from 'react-native';
import * as Linking from 'expo-linking';
import { useSnapshot } from 'valtio/react';
import Toast from 'react-native-root-toast';
import { appStore } from '../store/appStore';
import { getThemeById } from '../constants/themes';
import { LOGIN_URL } from '../constants/urls';
import { getDesktopBridge } from '../platform/desktopBridge';
import { checkLogin, getMyInfo } from '../utils';
import { MMKVStorage } from '../store/MKKVStorage';
import MyText from './MyText';

const MainWebView: React.FC = () => {
  const { webViewMode, config } = useSnapshot(appStore);
  const theme = getThemeById(config.themeId);
  const [openingLogin, setOpeningLogin] = useState(false);

  useEffect(() => {
    // Unblock Splash immediately on web/desktop regardless of network/login state
    appStore.webViewReady = true;

    const bridge = getDesktopBridge();
    if (bridge) {
      bridge
        .checkAuthCookies()
        .then((hasAuth) => {
          if (hasAuth && !appStore.loggingStatus) {
            appStore.loggingStatus = true;
            MMKVStorage.set('loginStatus', true);
            getMyInfo();
          }
        })
        .catch(() => {});
    }
  }, []);

  const handleOpenDesktopLogin = async () => {
    if (openingLogin) return;
    const bridge = getDesktopBridge();
    if (!bridge) {
      Linking.openURL(LOGIN_URL);
      return;
    }
    setOpeningLogin(true);
    try {
      const res = await bridge.openLoginWindow(LOGIN_URL);
      if (res?.loggedIn) {
        appStore.loggingStatus = true;
        MMKVStorage.set('loginStatus', true);
        appStore.webViewShow = false;
        appStore.webViewMode = 'common';
        getMyInfo();
        Toast.show('登录成功！', { position: 0 });
      } else {
        await checkLogin().catch(() => {});
      }
    } catch (err) {
      Toast.show(err instanceof Error ? err.message : '打开登录窗口失败', { position: 0 });
    } finally {
      setOpeningLogin(false);
    }
  };

  if (webViewMode === 'login') {
    const hasBridge = Boolean(getDesktopBridge());
    return (
      <View style={[styles.panel, { backgroundColor: theme.colors.background }]}>
        <View
          style={[
            styles.card,
            { backgroundColor: theme.colors.card, borderColor: theme.colors.border },
          ]}
        >
          <MyText style={[styles.title, { color: theme.colors.text }]}>
            登录百合会论坛账号
          </MyText>
          <MyText style={[styles.desc, { color: theme.colors.textSecondary }]}>
            {hasBridge
              ? '点击下方按钮将打开独立的桌面安全登录窗口，登录完成后会话 Cookie 会自动同步到桌面客户端。'
              : '当前浏览器环境无桌面会话桥接，可打开论坛登录页面后点击右上角“我已登录”检测状态。'}
          </MyText>
          <TouchableOpacity
            disabled={openingLogin}
            activeOpacity={0.85}
            onPress={handleOpenDesktopLogin}
            style={[
              styles.loginBtn,
              { backgroundColor: theme.colors.primary, opacity: openingLogin ? 0.65 : 1 },
            ]}
          >
            {openingLogin ? (
              <ActivityIndicator size="small" color={theme.colors.primaryText} />
            ) : null}
            <MyText style={[styles.loginBtnText, { color: theme.colors.primaryText }]}>
              {hasBridge ? '打开桌面登录窗口' : '前往论坛登录'}
            </MyText>
          </TouchableOpacity>
        </View>
      </View>
    );
  }

  if (webViewMode === 'challenge') {
    return (
      <View style={[styles.panel, { backgroundColor: theme.colors.background }]}>
        <ActivityIndicator size="small" color={theme.colors.primary} />
        <MyText style={[styles.desc, { color: theme.colors.textSecondary, marginTop: 10 }]}>
          正在完成站点安全验证...
        </MyText>
      </View>
    );
  }

  return <View style={styles.hidden} />;
};

const styles = StyleSheet.create({
  hidden: {
    width: 0,
    height: 0,
    overflow: 'hidden',
  },
  panel: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  card: {
    width: '100%',
    maxWidth: 440,
    borderRadius: 12,
    borderWidth: 1,
    padding: 24,
    alignItems: 'center',
    gap: 14,
  },
  title: {
    fontSize: 18,
    fontWeight: '700',
  },
  desc: {
    fontSize: 13,
    lineHeight: 20,
    textAlign: 'center',
  },
  loginBtn: {
    marginTop: 6,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingHorizontal: 20,
    paddingVertical: 11,
    borderRadius: 8,
  },
  loginBtnText: {
    fontSize: 14,
    fontWeight: '700',
  },
});

export default React.memo(MainWebView);

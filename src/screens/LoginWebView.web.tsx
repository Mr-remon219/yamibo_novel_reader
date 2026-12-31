import React, { useState } from 'react';
import {
  ActivityIndicator,
  StyleSheet,
  TouchableOpacity,
  View,
} from 'react-native';
import * as Linking from 'expo-linking';
import { StatusBar } from 'expo-status-bar';
import Toast from 'react-native-root-toast';
import { useSnapshot } from 'valtio/react';
import LoadingModal from '../components/LoadingModal';
import MainWebView from '../components/MainWebView';
import MyText from '../components/MyText';
import { getThemeById } from '../constants/themes';
import { LOGIN_URL } from '../constants/urls';
import { getDesktopBridge } from '../platform/desktopBridge';
import { appStore } from '../store/appStore';
import { MMKVStorage } from '../store/MKKVStorage';
import { checkLogin, getMyInfo } from '../utils';

const LoginWebView: React.FC = () => {
  const [checkingLogin, setCheckingLogin] = useState(false);
  const [openingLogin, setOpeningLogin] = useState(false);
  const { webViewMode, webViewUpdateFlag, webViewReady, loggingStatus, config } =
    useSnapshot(appStore);
  const theme = getThemeById(config.themeId);
  const { colors } = theme;
  const canDismiss = webViewReady || loggingStatus;
  const desktopBridge = getDesktopBridge();

  const handleDismiss = () => {
    appStore.webViewShow = false;
    appStore.webViewMode = 'common';
  };

  const handleOpenDesktopLogin = async () => {
    if (openingLogin) return;
    if (!desktopBridge) {
      Linking.openURL(LOGIN_URL);
      return;
    }
    setOpeningLogin(true);
    try {
      const res = await desktopBridge.openLoginWindow(LOGIN_URL);
      if (res?.loggedIn) {
        appStore.loggingStatus = true;
        MMKVStorage.set('loginStatus', true);
        appStore.webViewShow = false;
        appStore.webViewMode = 'common';
        getMyInfo();
        Toast.show('登录成功！', { position: 0 });
      } else {
        await webViewCheckLogin();
      }
    } catch (err) {
      Toast.show(err instanceof Error ? err.message : '打开登录窗口失败', { position: 0 });
    } finally {
      setOpeningLogin(false);
    }
  };

  const webViewCheckLogin = async () => {
    if (checkingLogin) return;
    setCheckingLogin(true);
    try {
      if (desktopBridge) {
        const hasAuthCookie = await desktopBridge.checkAuthCookies();
        if (hasAuthCookie) {
          appStore.loggingStatus = true;
          MMKVStorage.set('loginStatus', true);
          appStore.webViewShow = false;
          appStore.webViewMode = 'common';
          getMyInfo();
          Toast.show('登录成功！', { position: 0 });
          setCheckingLogin(false);
          return;
        }
      }
      const needsLogin = await checkLogin();
      if (needsLogin) {
        Toast.show('未检测到登录状态！', { position: 0 });
      } else {
        appStore.webViewShow = false;
        appStore.webViewMode = 'common';
        Toast.show('登录成功！', { position: 0 });
      }
    } catch {
      Toast.show('检测失败！', { position: 0 });
    } finally {
      setCheckingLogin(false);
    }
  };

  return (
    <View style={[styles.root, { backgroundColor: colors.background }]}>
      <StatusBar style={theme.statusBarStyle} backgroundColor={colors.surfaceAlt} />
      <LoadingModal visible={checkingLogin} message="检查登录状态..." />

      {/* Mount hidden MainWebView.web so startup auth-cookie sync & webViewReady run */}
      <View style={styles.hiddenBridge}>
        <MainWebView key={webViewUpdateFlag} />
      </View>

      <View
        style={[
          styles.header,
          {
            backgroundColor: colors.surfaceAlt,
            borderBottomColor: colors.divider,
          },
        ]}
      >
        <View style={styles.headerSide}>
          {canDismiss ? (
            <TouchableOpacity
              onPress={handleDismiss}
              style={[
                styles.headerBtn,
                { borderColor: colors.border, backgroundColor: colors.card },
              ]}
            >
              <MyText style={{ fontSize: 13, color: colors.text, fontWeight: '600' }}>
                ← 返回
              </MyText>
            </TouchableOpacity>
          ) : null}
        </View>

        <MyText
          numberOfLines={1}
          style={{ fontSize: 16, fontWeight: '700', color: colors.text }}
        >
          {webViewMode === 'challenge' ? '人机验证中...' : '登录百合会账号'}
        </MyText>

        <View style={[styles.headerSide, { alignItems: 'flex-end' }]}>
          <TouchableOpacity
            disabled={checkingLogin}
            onPress={webViewCheckLogin}
            style={[
              styles.headerBtn,
              {
                backgroundColor: colors.primary,
                borderColor: colors.primary,
                opacity: checkingLogin ? 0.65 : 1,
              },
            ]}
          >
            <MyText style={{ fontSize: 13, fontWeight: '700', color: colors.primaryText }}>
              我已登录
            </MyText>
          </TouchableOpacity>
        </View>
      </View>

      <View style={styles.body}>
        <View
          style={[
            styles.card,
            { backgroundColor: colors.card, borderColor: colors.border },
          ]}
        >
          <MyText style={[styles.cardTitle, { color: colors.text }]}>
            {desktopBridge ? '桌面安全登录' : '浏览器预览登录提示'}
          </MyText>
          <MyText style={[styles.cardDesc, { color: colors.textSecondary }]}>
            {desktopBridge
              ? '点击下方按钮将打开独立的桌面登录窗口（与主程序共享持久化 Cookie 会话）。登录百合会后窗口会自动关闭并同步账号信息。'
              : '当前在纯浏览器环境中运行，无法直接跨域同步论坛 Cookie。请在 Electron 桌面客户端中打开应用，或点击“返回”继续浏览本地离线数据。'}
          </MyText>

          <View style={styles.actionRow}>
            <TouchableOpacity
              disabled={openingLogin}
              activeOpacity={0.85}
              onPress={handleOpenDesktopLogin}
              style={[
                styles.primaryBtn,
                {
                  backgroundColor: colors.primary,
                  opacity: openingLogin ? 0.65 : 1,
                },
              ]}
            >
              {openingLogin ? (
                <ActivityIndicator size="small" color={colors.primaryText} />
              ) : null}
              <MyText style={{ fontSize: 14, fontWeight: '700', color: colors.primaryText }}>
                {desktopBridge ? '打开桌面登录窗口' : '在浏览器打开论坛'}
              </MyText>
            </TouchableOpacity>

            <TouchableOpacity
              disabled={checkingLogin}
              onPress={webViewCheckLogin}
              style={[
                styles.secondaryBtn,
                {
                  backgroundColor: colors.surface,
                  borderColor: colors.border,
                },
              ]}
            >
              <MyText style={{ fontSize: 14, fontWeight: '600', color: colors.text }}>
                检测登录状态
              </MyText>
            </TouchableOpacity>
          </View>
        </View>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  hiddenBridge: {
    display: 'none',
  },
  header: {
    height: 54,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    borderBottomWidth: 1,
  },
  headerSide: {
    minWidth: 96,
    alignItems: 'flex-start',
  },
  headerBtn: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 8,
    borderWidth: 1,
  },
  body: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  card: {
    width: '100%',
    maxWidth: 480,
    borderRadius: 14,
    borderWidth: 1,
    padding: 28,
    alignItems: 'center',
    gap: 14,
  },
  cardTitle: {
    fontSize: 19,
    fontWeight: '700',
  },
  cardDesc: {
    fontSize: 14,
    lineHeight: 22,
    textAlign: 'center',
  },
  actionRow: {
    marginTop: 8,
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: 12,
  },
  primaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 20,
    paddingVertical: 11,
    borderRadius: 10,
  },
  secondaryBtn: {
    paddingHorizontal: 18,
    paddingVertical: 11,
    borderRadius: 10,
    borderWidth: 1,
  },
});

export default LoginWebView;

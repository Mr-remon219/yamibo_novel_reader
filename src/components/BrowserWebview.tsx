import React, {useCallback, useMemo, useRef, useState} from 'react';
import {WebView, WebViewNavigation} from 'react-native-webview';
import {StyleSheet, TouchableOpacity, View} from 'react-native';
import {useBackHandler} from '@react-native-community/hooks';
import {WebViewMessageEvent, WebViewOpenWindowEvent} from 'react-native-webview/lib/WebViewTypes';
import * as Linking from 'expo-linking';
import {useSnapshot} from 'valtio/react';
import MyText from './MyText';
import {appStore} from '../store/appStore';
import {getThemeById} from '../constants/themes';

const BrowserWebview: React.FC<{url: string; navigation: any}> = ({url, navigation}) => {
  const webViewRef = useRef<WebView>(null);
  const canGoBackRef = useRef<boolean>(false);
  const [loaded, setLoaded] = useState<boolean>(false);
  const [canGoBack, setCanGoBack] = useState<boolean>(false);
  const {config} = useSnapshot(appStore);
  const theme = getThemeById(config.themeId);

  const exitToApp = useCallback(() => {
    if (navigation?.canGoBack?.()) {
      navigation.goBack();
      return;
    }
    navigation?.navigate?.('主页');
  }, [navigation]);

  const handleWebBack = useCallback(() => {
    if (canGoBackRef.current && webViewRef.current) {
      webViewRef.current.goBack();
      return;
    }
    exitToApp();
  }, [exitToApp]);

  useBackHandler(() => {
    if (navigation.isFocused()) {
      handleWebBack();
      return true;
    }
    return false;
  });

  const onNavigationStateChange = useCallback((navState: WebViewNavigation) => {
    canGoBackRef.current = Boolean(navState.canGoBack);
    setCanGoBack(Boolean(navState.canGoBack));
  }, []);

  const onOpenWindow = (e: WebViewOpenWindowEvent) => {
    const targetUrl = e.nativeEvent.targetUrl;
    if (targetUrl.startsWith('http') && !targetUrl.includes('yamibo.com')) {
      Linking.openURL(targetUrl);
    } else {
      webViewRef.current?.injectJavaScript(`
        var aEle = document.createElement('a');
        aEle.href = ${JSON.stringify(targetUrl)};
        document.body.appendChild(aEle);
        aEle.click();
        document.body.removeChild(aEle);
        true;
      `);
    }
  };

  const onMessage = (e: WebViewMessageEvent) => {
    try {
      const data = JSON.parse(e.nativeEvent.data);
      if (data.msgType === 'ok') {
        setLoaded(true);
      }
    } catch {
      // Ignore malformed webview messages
    }
  };

  const onLoadEnd = () => {
    setLoaded(true);
  };

  const script = useMemo(
    () => `
    document.addEventListener('DOMContentLoaded', function() {
      ReactNativeWebView.postMessage(JSON.stringify({
        'msgType': 'ok',
        'msg': {}
      }));
      document.querySelectorAll('a').forEach(function(link) {
        if(!link.href.startsWith('javascript')){
          link.setAttribute('target', '_blank');
        }
      });
    });
    true;
  `,
    [],
  );

  return (
    <View style={[styles.container, {backgroundColor: theme.colors.background}]}>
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
            {backgroundColor: theme.colors.card, borderColor: theme.colors.border},
          ]}
        >
          <MyText style={{fontSize: 13, fontWeight: '700', color: theme.colors.primary}}>
            ← 返回应用
          </MyText>
        </TouchableOpacity>

        <View style={styles.toolbarRight}>
          <TouchableOpacity
            disabled={!canGoBack}
            onPress={() => webViewRef.current?.goBack()}
            style={[
              styles.toolbarBtn,
              {
                backgroundColor: theme.colors.card,
                borderColor: theme.colors.border,
                opacity: canGoBack ? 1 : 0.45,
              },
            ]}
          >
            <MyText style={{fontSize: 12, fontWeight: '600', color: theme.colors.text}}>
              ‹ 后退
            </MyText>
          </TouchableOpacity>
          <TouchableOpacity
            onPress={() => webViewRef.current?.reload()}
            style={[
              styles.toolbarBtn,
              {backgroundColor: theme.colors.card, borderColor: theme.colors.border},
            ]}
          >
            <MyText style={{fontSize: 12, fontWeight: '600', color: theme.colors.text}}>
              刷新
            </MyText>
          </TouchableOpacity>
        </View>
      </View>

      {loaded ? null : (
        <View style={styles.loadingOverlay}>
          <MyText style={{color: theme.colors.textSecondary}}>Loading...</MyText>
        </View>
      )}
      <WebView
        ref={webViewRef}
        style={loaded ? styles.webview : styles.webviewHidden}
        source={{uri: url}}
        onNavigationStateChange={onNavigationStateChange}
        onOpenWindow={onOpenWindow}
        onMessage={onMessage}
        onLoadEnd={onLoadEnd}
        injectedJavaScriptBeforeContentLoaded={script}
      />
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
    paddingHorizontal: 10,
    paddingVertical: 7,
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
  loadingOverlay: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  webview: {
    flex: 1,
  },
  webviewHidden: {
    flex: 0,
    height: 1,
    opacity: 0,
  },
});

export default BrowserWebview;

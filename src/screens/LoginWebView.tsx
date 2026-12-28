import React, {useState} from 'react';
import {TouchableOpacity, View} from 'react-native';
import {useBackHandler} from '@react-native-community/hooks';
import {appStore} from '../store/appStore';
import {useSnapshot} from 'valtio/react';
import {StatusBar} from 'expo-status-bar';
import {checkLogin, px2dp} from '../utils';
import LoadingModal from '../components/LoadingModal';
import MainWebView from '../components/MainWebView';
import Toast from 'react-native-root-toast';
import MyText from '../components/MyText';
import {getThemeById} from '../constants/themes';

const LoginWebView: React.FC = () => {
  const [checkingLogin, setCheckingLogin] = useState(false);
  const {webViewShow, webViewMode, webViewUpdateFlag, webViewReady, loggingStatus, config} =
    useSnapshot(appStore);
  const theme = getThemeById(config.themeId);
  const canDismiss = webViewReady || loggingStatus;

  const handleDismiss = () => {
    appStore.webViewShow = false;
    appStore.webViewMode = 'common';
  };

  useBackHandler(() => {
    if (webViewShow && canDismiss && webViewMode === 'login') {
      handleDismiss();
      return true;
    }
    return false;
  });

  const webViewCheckLogin = () => {
    if (!checkingLogin) {
      setCheckingLogin(true);
      checkLogin()
        .then((r) => {
          if (r) {
            Toast.show('未登录！', {position: 0});
          } else {
            appStore.webViewShow = false;
            appStore.webViewMode = 'common';
            Toast.show('登录成功！', {position: 0});
          }
          setCheckingLogin(false);
        })
        .catch(() => {
          setCheckingLogin(false);
          Toast.show('检测失败！', {position: 0});
        });
    }
  };

  return (
    <View style={{flex: 1, backgroundColor: theme.colors.background}}>
      <LoadingModal visible={checkingLogin} message={'检查登录状态...'} />
      {webViewMode === 'login' && (
        <View
          style={{
            height: px2dp(100),
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            paddingHorizontal: px2dp(20),
            gap: 8,
            backgroundColor: theme.colors.surfaceAlt,
          }}
        >
          <View style={{minWidth: 68, alignItems: 'flex-start'}}>
            {canDismiss ? (
              <TouchableOpacity
                onPress={handleDismiss}
                style={{
                  paddingHorizontal: 10,
                  paddingVertical: 6,
                  borderRadius: 8,
                  borderWidth: 1,
                  borderColor: theme.colors.border,
                  backgroundColor: theme.colors.card,
                }}
              >
                <MyText style={{fontSize: 13, color: theme.colors.text, fontWeight: '600'}}>
                  ← 返回
                </MyText>
              </TouchableOpacity>
            ) : null}
          </View>
          <MyText
            numberOfLines={1}
            style={{fontSize: 17, fontWeight: '600', color: theme.colors.text, flexShrink: 1}}
          >
            请先登录
          </MyText>
          <View style={{minWidth: 68, alignItems: 'flex-end'}}>
            <TouchableOpacity
              disabled={checkingLogin}
              activeOpacity={0.85}
              onPress={webViewCheckLogin}
              style={{
                paddingHorizontal: 12,
                paddingVertical: 7,
                borderRadius: 8,
                backgroundColor: theme.colors.primary,
                opacity: checkingLogin ? 0.65 : 1,
              }}
            >
              <MyText style={{fontSize: 13, fontWeight: '700', color: theme.colors.primaryText}}>
                我已登录
              </MyText>
            </TouchableOpacity>
          </View>
          <StatusBar style={theme.statusBarStyle} backgroundColor={theme.colors.surfaceAlt} />
        </View>
      )}
      {webViewMode === 'challenge' && (
        <View
          style={{
            height: px2dp(100),
            alignItems: 'center',
            justifyContent: 'center',
            borderBottomWidth: px2dp(1),
            borderBottomColor: theme.colors.border,
            backgroundColor: theme.colors.surfaceAlt,
          }}
        >
          <MyText style={{fontSize: 18, color: theme.colors.text}}>人机验证中...</MyText>
        </View>
      )}
      <MainWebView key={webViewUpdateFlag} />
    </View>
  );
};

export default LoginWebView;

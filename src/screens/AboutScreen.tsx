import React, { useState } from 'react';
import { Platform, ScrollView, StyleSheet, TouchableOpacity, View } from 'react-native';
import { useSnapshot } from 'valtio/react';
import { checkUpdate, px2dp } from '../utils';
import MyText from '../components/MyText';
import { Image } from 'expo-image';
import { StatusBar } from 'expo-status-bar';
import LoadingModal from '../components/LoadingModal';
import Toast from 'react-native-root-toast';
import { nativeApplicationVersion } from '../platform/application';
import * as Linking from 'expo-linking';
import {appStore} from '../store/appStore';
import OptionsContainer from '../components/OptionsContainer';
import {Options} from '../constants/types';
import {BACK_ICON} from '../constants/images';
import {getThemeById} from '../constants/themes';

const AboutScreen: React.FC<{navigation: any}> = ({navigation}) => {
  const [checking, setChecking] = useState(false);
  const {config} = useSnapshot(appStore);
  const theme = getThemeById(config.themeId);

  const checkUpdateExplicitly = async () => {
    if (!checking) {
      setChecking(true);
      checkUpdate()
        .then((res) => {
          setChecking(false);
          if (res.hasUpdate) {
            appStore.showUpdateModal(res.data, `${res.data.version}更新`);
          } else {
            Toast.show('已是最新版本！', {position: 0});
          }
        })
        .catch(() => {
          setChecking(false);
          Toast.show('检查更新失败！', {position: 0});
        });
    }
  };

  const rawVersion = nativeApplicationVersion ?? '1.3.0';
  const displayVersion = `v${rawVersion.replace(/^(\d+\.\d+)\.0$/, '$1')}`;
  const isWeb = Platform.OS === 'web';

  const aboutOptions: Options = [
    {
      description: '300轻小说',
      info: '300轻小说为第三方客户端，基于 300阅读器 二次开发，与百合会论坛无直接关系',
    },
    {
      description: '第一作者 (base)',
      info: 'duck123ducker <huster@duck.com> (base)',
      operation: () => {
        Linking.openURL('mailto:huster@duck.com');
      },
    },
    {
      description: '发布者 / 轻小说阅读',
      info: '柠檬山上的柠檬精（轻小说阅读）',
    },
    {
      description: '本仓库地址',
      info: 'https://github.com/Mr-remon219/yamibo_novel_reader',
      operation: () => {
        Linking.openURL('https://github.com/Mr-remon219/yamibo_novel_reader');
      },
    },
    {
      description: '上游原仓库（鸣谢）',
      info: 'https://github.com/duck123ducker/yamibo_manga_reader',
      operation: () => {
        Linking.openURL('https://github.com/duck123ducker/yamibo_manga_reader');
      },
    },
    {
      description: '最新版本',
      info: 'https://github.com/Mr-remon219/yamibo_novel_reader/releases/latest',
      operation: () => {
        Linking.openURL('https://github.com/Mr-remon219/yamibo_novel_reader/releases/latest');
      },
    },
    {
      description: '问题反馈',
      info: 'https://github.com/Mr-remon219/yamibo_novel_reader/issues',
      operation: () => {
        Linking.openURL('https://github.com/Mr-remon219/yamibo_novel_reader/issues');
      },
    },
    {
      description: '版本号',
      info: displayVersion,
    },
    {
      description: '检查更新',
      operation: checkUpdateExplicitly,
    },
  ];

  return (
    <ScrollView style={[styles.container, {backgroundColor: theme.colors.background}]}>
      <LoadingModal visible={checking} message={'检查更新中...'} />
      <View
        style={{
          height: isWeb ? 54 : px2dp(100),
          flexDirection: 'row',
          backgroundColor: theme.colors.surfaceAlt,
          borderBottomWidth: isWeb ? 1 : 0,
          borderBottomColor: theme.colors.divider,
          alignItems: 'center',
          justifyContent: 'center',
          position: 'relative',
        }}
      >
        <MyText style={{fontSize: 18, fontWeight: isWeb ? '700' : '400', color: theme.colors.text}}>
          更新与支持
        </MyText>
        <TouchableOpacity
          onPress={navigation.goBack}
          style={{
            height: isWeb ? 36 : px2dp(60),
            width: isWeb ? 68 : px2dp(60),
            position: 'absolute',
            left: isWeb ? 16 : px2dp(20),
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          {isWeb ? (
            <MyText style={{fontSize: 14, fontWeight: '600', color: theme.colors.text}}>
              ← 返回
            </MyText>
          ) : (
            <Image
              style={{height: px2dp(60), width: px2dp(60)}}
              tintColor={theme.colors.text}
              source={{uri: BACK_ICON}}
            />
          )}
        </TouchableOpacity>
        <StatusBar style={theme.statusBarStyle} backgroundColor={theme.colors.surfaceAlt} />
      </View>
      <View style={isWeb ? styles.desktopContent : undefined}>
        <OptionsContainer options={aboutOptions} />
      </View>
    </ScrollView>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  desktopContent: {
    width: '100%',
    maxWidth: 820,
    alignSelf: 'center',
    paddingVertical: 16,
  },
});

export default AboutScreen;

import React, {useEffect} from 'react';
import {View} from 'react-native';
import {useSnapshot} from 'valtio/react';
import {appStore} from '../store/appStore';
import Mangas from '../components/Mangas';
import {webViewRedirectTo} from '../utils';
import MyText from '../components/MyText';
import {MMKVStorage} from '../store/MKKVStorage';
import {getThemeById} from '../constants/themes';

const HomeScreen: React.FC<{route: any; navigation: any}> = ({route, navigation}) => {
  const {loggingStatus, config} = useSnapshot(appStore);
  const theme = getThemeById(config.themeId);

  useEffect(() => {
    if (!MMKVStorage.getBoolean('loginStatus')) {
      appStore.webViewMode = 'login';
      appStore.loggingStatus = false;
      webViewRedirectTo('https://bbs.yamibo.com/home.php?mod=space&mobile=no');
      appStore.webViewShow = true;
    } else {
      appStore.loggingStatus = true;
    }
  }, []);

  return (
    <View style={{flex: 1, backgroundColor: theme.colors.background}}>
      {loggingStatus ? (
        <Mangas route={route} navigation={navigation} />
      ) : (
        <MyText style={{color: theme.colors.text}}>未登录</MyText>
      )}
    </View>
  );
};

export default HomeScreen;

import React from 'react';
import { Platform } from 'react-native';
import {createStackNavigator} from '@react-navigation/stack';
import {useSnapshot} from 'valtio/react';
import MangaDetailScreen from '../screens/MangaDetailScreen';
import MangaReaderScreen from '../screens/MangaReaderScreen';
import HomeScreen from '../screens/HomeScreen';
import MangaNativeWebviewScreen from '../screens/MangaNativeWebviewScreen';
import MangaDetailLoadingScreen from '../screens/MangaDetailLoadingScreen';
import MenuScreen from '../screens/MenuScreen';
import CommentScreen from '../screens/CommentScreen';
import ThreadNativeWebviewScreen from '../screens/ThreadNativeWebviewScreen';
import NovelReaderScreen from '../screens/NovelReaderScreen';
import FavoritesScreen from '../screens/FavoritesScreen';
import {px2dp} from '../utils';
import {appStore} from '../store/appStore';
import {getThemeById} from '../constants/themes';
import type {AppStackParamList} from '../constants/types';

const Stack = createStackNavigator<AppStackParamList>();

function MangaStackScreens() {
  const {config} = useSnapshot(appStore);
  const theme = getThemeById(config.themeId);

  return (
    <Stack.Navigator
      initialRouteName="HomeScreen"
      screenOptions={{
        headerShown: false,
        cardStyle:
          Platform.OS === 'web'
            ? {flex: 1, height: '100%', minHeight: 0, overflow: 'hidden'}
            : undefined,
      }}
    >
      <Stack.Screen
        name="HomeScreen"
        component={HomeScreen}
        initialParams={{routeMode: 'normal'}}
      />
      <Stack.Screen name="MangaDetailLoading" component={MangaDetailLoadingScreen} />
      <Stack.Screen name="MangaDetail" component={MangaDetailScreen} />
      <Stack.Screen name="MangaReader" component={MangaReaderScreen} />
      <Stack.Screen
        name="MangaNativeWebview"
        component={MangaNativeWebviewScreen as React.ComponentType<any>}
      />
      <Stack.Screen name="Menu" component={MenuScreen} />
      <Stack.Screen
        name="ThreadNativeWebview"
        component={ThreadNativeWebviewScreen as React.ComponentType<any>}
      />
      <Stack.Screen
        name="Comment"
        component={CommentScreen}
        options={{
          headerShown: true,
          headerStyle: {
            backgroundColor: theme.colors.primary,
            height: Platform.OS === 'web' ? 52 : px2dp(80),
          },
          headerStatusBarHeight: 0,
          headerTintColor: theme.colors.primaryText,
          headerTitleStyle: {fontWeight: 'normal'},
          headerTitle: '评论区',
        }}
      />
      <Stack.Screen
        name="NovelReader"
        component={NovelReaderScreen as React.ComponentType<any>}
      />
      <Stack.Screen
        name="Favorites"
        component={FavoritesScreen as React.ComponentType<any>}
      />
    </Stack.Navigator>
  );
}

export default MangaStackScreens;

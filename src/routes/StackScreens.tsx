import React from 'react';
import { Platform } from 'react-native';
import { createStackNavigator } from '@react-navigation/stack';
import {createBottomTabNavigator} from '@react-navigation/bottom-tabs';
import {useSnapshot} from 'valtio/react';
import MangaDetailScreen from '../screens/MangaDetailScreen';
import MangaReaderScreen from '../screens/MangaReaderScreen';
import HomeScreen from '../screens/HomeScreen';
import MangaNativeWebviewScreen from '../screens/MangaNativeWebviewScreen';
import MangaDetailLoadingScreen from '../screens/MangaDetailLoadingScreen';
import MenuScreen from '../screens/MenuScreen';
import CommentScreen from '../screens/CommentScreen';
import ThreadNativeWebviewScreen from '../screens/ThreadNativeWebviewScreen';
import NovelHomeScreen from '../screens/NovelHomeScreen';
import NovelReaderScreen from '../screens/NovelReaderScreen';
import FavoritesScreen from '../screens/FavoritesScreen';
import {px2dp} from '../utils';
import {appStore} from '../store/appStore';
import {getThemeById} from '../constants/themes';
import type {AppStackParamList, MainTabsParamList} from '../constants/types';
import MyText from '../components/MyText';

const Stack = createStackNavigator<AppStackParamList>();
const Tab = createBottomTabNavigator<MainTabsParamList>();

const MainTabs: React.FC = () => {
  const {config, favorites} = useSnapshot(appStore);
  const theme = getThemeById(config.themeId);
  const isWeb = Platform.OS === 'web';

  return (
    <Tab.Navigator
      initialRouteName="NovelHome"
      tabBar={isWeb ? () => null : undefined}
      screenOptions={{
        headerShown: false,
        tabBarStyle: isWeb
          ? {display: 'none'}
          : {
              backgroundColor: theme.colors.surface,
              borderTopColor: theme.colors.border,
              borderTopWidth: 1,
              height: px2dp(96),
              paddingBottom: px2dp(10),
              paddingTop: px2dp(8),
            },
        tabBarActiveTintColor: theme.colors.primary,
        tabBarInactiveTintColor: theme.colors.textSecondary,
        tabBarLabelStyle: {
          fontSize: 12,
          fontWeight: '600',
        },
      }}
    >
      <Tab.Screen
        name="NovelHome"
        component={NovelHomeScreen as React.ComponentType<any>}
        options={{
          title: '轻小说',
          tabBarIcon: ({color}) => (
            <MyText style={{color, fontSize: 16, fontWeight: '700'}}>文</MyText>
          ),
        }}
      />
      <Tab.Screen
        name="Favorites"
        component={FavoritesScreen as React.ComponentType<any>}
        options={{
          title: '收藏',
          tabBarBadge: favorites.length > 0 ? favorites.length : undefined,
          tabBarBadgeStyle: {
            backgroundColor: theme.colors.primary,
            color: theme.colors.primaryText,
            fontSize: 10,
            minWidth: 18,
            height: 16,
            lineHeight: 14,
            paddingHorizontal: 4,
            transform: [{translateX: 10}, {translateY: -2}],
          },
          tabBarIcon: ({color}) => (
            <MyText style={{color, fontSize: 16, fontWeight: '700'}}>★</MyText>
          ),
        }}
      />
    </Tab.Navigator>
  );
};

function StackScreens() {
  const {config} = useSnapshot(appStore);
  const theme = getThemeById(config.themeId);

  return (
    <Stack.Navigator
      initialRouteName="MainTabs"
      screenOptions={{
        headerShown: false,
        cardStyle:
          Platform.OS === 'web'
            ? {flex: 1, height: '100%', minHeight: 0, overflow: 'hidden'}
            : undefined,
      }}
    >
      <Stack.Screen name="MainTabs" component={MainTabs} />
      <Stack.Screen
        name="HomeScreen"
        component={HomeScreen}
        initialParams={{routeMode: 'normal'}}
      />
      <Stack.Screen
        name="NovelReader"
        component={NovelReaderScreen as React.ComponentType<any>}
      />
      <Stack.Screen
        name="Favorites"
        component={FavoritesScreen as React.ComponentType<any>}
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
    </Stack.Navigator>
  );
}

export default StackScreens;

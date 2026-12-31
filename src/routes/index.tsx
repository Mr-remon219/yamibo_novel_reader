import React, { useCallback, useRef, useState } from 'react';
import { Platform } from 'react-native';
import { createDrawerNavigator } from '@react-navigation/drawer';
import { createNavigationContainerRef } from '@react-navigation/native';
import { useSnapshot } from 'valtio/react';
import StackScreens from './StackScreens';
import MangaStackScreens from './MangaStackScreens';
import CustomDrawer from '../components/CustomDrawer';
import DesktopShell, { type ActiveDesktopRoute } from '../components/DesktopShell';
import { px2dp } from '../utils';
import BBSNativeWebviewScreen from '../screens/BBSNativeWebviewScreen';
import NewSiteNativeWebviewScreen from '../screens/NewSiteNativeWebviewScreen';
import BBSCheckinNativeWebviewScreen from '../screens/BBSCheckinNativeWebviewScreen';
import SettingScreens from './SettingScreens';
import { appStore } from '../store/appStore';
import { getThemeById } from '../constants/themes';
import { DEFAULT_DRAWER_ROUTE, type DrawerRouteName } from './navigationConfig';

const Drawer = createDrawerNavigator();

export const rootNavigationRef = createNavigationContainerRef<any>();

function extractActiveDesktopRoute(state: any): ActiveDesktopRoute | null {
  if (!state || !Array.isArray(state.routes) || state.routes.length === 0) {
    return null;
  }
  const topRoute = state.routes[state.index ?? 0];
  if (!topRoute) return null;

  const drawerRoute = topRoute.name || DEFAULT_DRAWER_ROUTE;
  let stackRoute: string | undefined;
  let tabRoute: string | undefined;

  const stackState = topRoute.state;
  if (stackState && Array.isArray(stackState.routes) && stackState.routes.length > 0) {
    const activeStack = stackState.routes[stackState.index ?? 0];
    stackRoute = activeStack?.name;
    if (
      activeStack?.name === 'MainTabs' &&
      activeStack.state &&
      Array.isArray(activeStack.state.routes)
    ) {
      const activeTab = activeStack.state.routes[activeStack.state.index ?? 0];
      tabRoute = activeTab?.name;
    }
  }

  return { drawerRoute, stackRoute, tabRoute };
}

const AppNavigation: React.FC = () => {
  const { config } = useSnapshot(appStore);
  const theme = getThemeById(config.themeId);
  const isWeb = Platform.OS === 'web';
  const drawerNavRef = useRef<any>(null);
  const [activeRoute, setActiveRoute] = useState<ActiveDesktopRoute>({
    drawerRoute: DEFAULT_DRAWER_ROUTE,
    stackRoute: 'MainTabs',
    tabRoute: 'NovelHome',
  });

  const handleNavigateDrawer = useCallback((routeName: DrawerRouteName) => {
    const nav = rootNavigationRef.isReady() ? rootNavigationRef : drawerNavRef.current;
    if (!nav) return;

    if (routeName === '主页') {
      nav.navigate('主页', {
        screen: 'MainTabs',
        params: { screen: 'NovelHome' },
      });
    } else if (routeName === '收藏') {
      nav.navigate('主页', {
        screen: 'MainTabs',
        params: { screen: 'Favorites' },
      });
    } else if (routeName === '漫画') {
      nav.navigate('漫画', { screen: 'HomeScreen' });
    } else if (routeName === '设置') {
      nav.navigate('设置', { screen: 'SettingScreen' });
    } else {
      nav.navigate(routeName);
    }
  }, []);

  const navigator = (
    <Drawer.Navigator
      initialRouteName={DEFAULT_DRAWER_ROUTE}
      defaultStatus="closed"
      drawerContent={(props) => <CustomDrawer {...props} />}
      screenListeners={({ navigation }) => ({
        state: (e: any) => {
          drawerNavRef.current = navigation;
          const next = extractActiveDesktopRoute(e?.data?.state);
          if (next) {
            setActiveRoute(next);
          }
        },
      })}
      screenOptions={{
        headerShown: false,
        swipeEnabled: !isWeb,
        drawerStyle: isWeb
          ? { width: 0, display: 'none' }
          : {
              width: Math.min(px2dp(420), 320),
              backgroundColor: theme.colors.background,
            },
        drawerLabelStyle: { margin: 0, padding: 0 },
        drawerActiveTintColor: theme.colors.primary,
        drawerInactiveTintColor: theme.colors.text,
        drawerActiveBackgroundColor: theme.colors.accentSoft,
      }}
    >
      <Drawer.Screen name="主页" component={StackScreens} />
      <Drawer.Screen name="漫画" component={MangaStackScreens} />
      <Drawer.Screen
        name="签到"
        component={BBSCheckinNativeWebviewScreen as React.ComponentType<any>}
        options={{ unmountOnBlur: true }}
      />
      <Drawer.Screen
        name="论坛"
        component={BBSNativeWebviewScreen as React.ComponentType<any>}
        options={{
          unmountOnBlur: true,
          headerShown: true,
          headerStyle: {
            backgroundColor: theme.colors.primary,
            height: isWeb ? 52 : px2dp(80),
          },
          headerStatusBarHeight: 0,
          headerTintColor: theme.colors.primaryText,
          headerTitleStyle: { fontWeight: 'normal' },
          headerTitle: '论坛',
        }}
      />
      <Drawer.Screen
        name="新站"
        component={NewSiteNativeWebviewScreen as React.ComponentType<any>}
        options={{
          unmountOnBlur: true,
          headerShown: true,
          headerStyle: {
            backgroundColor: theme.colors.primary,
            height: isWeb ? 52 : px2dp(80),
          },
          headerStatusBarHeight: 0,
          headerTintColor: theme.colors.primaryText,
          headerTitleStyle: { fontWeight: 'normal' },
          headerTitle: '新站',
        }}
      />
      <Drawer.Screen
        name="设置"
        component={SettingScreens}
        options={{ unmountOnBlur: true, headerStatusBarHeight: 0 }}
      />
    </Drawer.Navigator>
  );

  if (isWeb) {
    return (
      <DesktopShell activeRoute={activeRoute} onNavigateDrawer={handleNavigateDrawer}>
        {navigator}
      </DesktopShell>
    );
  }

  return navigator;
};

export default AppNavigation;

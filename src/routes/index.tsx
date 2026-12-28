import React from 'react';
import {createDrawerNavigator} from '@react-navigation/drawer';
import {useSnapshot} from 'valtio/react';
import StackScreens from './StackScreens';
import MangaStackScreens from './MangaStackScreens';
import CustomDrawer from '../components/CustomDrawer';
import {px2dp} from '../utils';
import BBSNativeWebviewScreen from '../screens/BBSNativeWebviewScreen';
import NewSiteNativeWebviewScreen from '../screens/NewSiteNativeWebviewScreen';
import BBSCheckinNativeWebviewScreen from '../screens/BBSCheckinNativeWebviewScreen';
import SettingScreens from './SettingScreens';
import {appStore} from '../store/appStore';
import {getThemeById} from '../constants/themes';
import {DEFAULT_DRAWER_ROUTE} from './navigationConfig';

const Drawer = createDrawerNavigator();

const AppNavigation: React.FC = () => {
  const {config} = useSnapshot(appStore);
  const theme = getThemeById(config.themeId);

  return (
    <Drawer.Navigator
      initialRouteName={DEFAULT_DRAWER_ROUTE}
      defaultStatus="closed"
      drawerContent={(props) => <CustomDrawer {...props} />}
      screenOptions={{
        headerShown: false,
        drawerStyle: {
          width: px2dp(420),
          backgroundColor: theme.colors.background,
        },
        drawerLabelStyle: {margin: 0, padding: 0},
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
        options={{unmountOnBlur: true}}
      />
      <Drawer.Screen
        name="论坛"
        component={BBSNativeWebviewScreen as React.ComponentType<any>}
        options={{
          unmountOnBlur: true,
          headerShown: true,
          headerStyle: {backgroundColor: theme.colors.primary, height: px2dp(80)},
          headerStatusBarHeight: 0,
          headerTintColor: theme.colors.primaryText,
          headerTitleStyle: {fontWeight: 'normal'},
          headerTitle: '论坛',
        }}
      />
      <Drawer.Screen
        name="新站"
        component={NewSiteNativeWebviewScreen as React.ComponentType<any>}
        options={{
          unmountOnBlur: true,
          headerShown: true,
          headerStyle: {backgroundColor: theme.colors.primary, height: px2dp(80)},
          headerStatusBarHeight: 0,
          headerTintColor: theme.colors.primaryText,
          headerTitleStyle: {fontWeight: 'normal'},
          headerTitle: '新站',
        }}
      />
      <Drawer.Screen
        name="设置"
        component={SettingScreens}
        options={{unmountOnBlur: true, headerStatusBarHeight: 0}}
      />
    </Drawer.Navigator>
  );
};

export default AppNavigation;

import type { MainTabsParamList } from '../constants/types';

export type DrawerRouteName =
  | '主页'
  | '收藏'
  | '漫画'
  | '签到'
  | '论坛'
  | '新站'
  | '设置';

export type DrawerTargetType = 'stack' | 'tab-shortcut' | 'webview' | 'settings';

export interface DrawerRouteConfig {
  name: DrawerRouteName;
  label: string;
  targetType: DrawerTargetType;
  initialScreen: string;
  targetTab?: keyof MainTabsParamList;
}

export interface MainTabRouteConfig {
  name: keyof MainTabsParamList;
  label: string;
}

export const DEFAULT_DRAWER_ROUTE: DrawerRouteName = '主页';

export const MAIN_TAB_ROUTES: readonly MainTabRouteConfig[] = [
  { name: 'NovelHome', label: '轻小说' },
  { name: 'Favorites', label: '收藏' },
] as const;

export const DRAWER_ROUTES: readonly DrawerRouteConfig[] = [
  {
    name: '主页',
    label: '主页',
    targetType: 'stack',
    initialScreen: 'MainTabs',
    targetTab: 'NovelHome',
  },
  {
    name: '收藏',
    label: '收藏',
    targetType: 'tab-shortcut',
    initialScreen: 'Favorites',
    targetTab: 'Favorites',
  },
  {
    name: '漫画',
    label: '漫画',
    targetType: 'stack',
    initialScreen: 'HomeScreen',
  },
  {
    name: '签到',
    label: '签到',
    targetType: 'webview',
    initialScreen: 'BBSCheckinNativeWebviewScreen',
  },
  {
    name: '论坛',
    label: '论坛',
    targetType: 'webview',
    initialScreen: 'BBSNativeWebviewScreen',
  },
  {
    name: '新站',
    label: '新站',
    targetType: 'webview',
    initialScreen: 'NewSiteNativeWebviewScreen',
  },
  {
    name: '设置',
    label: '设置',
    targetType: 'settings',
    initialScreen: 'SettingScreen',
  },
] as const;

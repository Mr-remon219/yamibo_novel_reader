import React, { useEffect, useState } from 'react';
import {
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  View,
} from 'react-native';
import { useSnapshot } from 'valtio/react';
import { Image } from 'expo-image';
import MyText from './MyText';
import { appStore } from '../store/appStore';
import { getThemeById } from '../constants/themes';
import { NO_AVATAR_ICON } from '../constants/images';
import { DRAWER_ROUTES, type DrawerRouteName } from '../routes/navigationConfig';
import { getDesktopBridge } from '../platform/desktopBridge';

export interface ActiveDesktopRoute {
  drawerRoute: DrawerRouteName | string;
  stackRoute?: string;
  tabRoute?: string;
}

interface DesktopShellProps {
  activeRoute: ActiveDesktopRoute;
  onNavigateDrawer: (routeName: DrawerRouteName) => void;
  children: React.ReactNode;
}

const ROUTE_ICONS: Record<DrawerRouteName, string> = {
  主页: '文',
  收藏: '★',
  漫画: '漫',
  签到: '签',
  论坛: '坛',
  新站: '站',
  设置: '⚙',
};

const READER_ROUTES = new Set(['NovelReader', 'MangaReader']);

const DesktopShell: React.FC<DesktopShellProps> = ({
  activeRoute,
  onNavigateDrawer,
  children,
}) => {
  const { width } = useWindowDimensions();
  const snap = useSnapshot(appStore);
  const theme = getThemeById(snap.config.themeId);
  const { colors } = theme;

  const [collapsed, setCollapsed] = useState<boolean>(width < 960);
  const [userToggled, setUserToggled] = useState<boolean>(false);
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);
  const desktopBridge = getDesktopBridge();

  useEffect(() => {
    if (!userToggled) {
      setCollapsed(width < 960);
    }
  }, [width, userToggled]);

  useEffect(() => {
    if (!desktopBridge) return;
    desktopBridge.windowControls
      .isFullscreen()
      .then((fs) => setIsFullscreen(fs))
      .catch(() => {});
  }, [desktopBridge]);

  if (Platform.OS !== 'web') {
    return <>{children}</>;
  }

  const isReaderActive = Boolean(
    activeRoute.stackRoute && READER_ROUTES.has(activeRoute.stackRoute),
  );

  const railWidth = collapsed ? 64 : 220;

  const isItemFocused = (name: DrawerRouteName): boolean => {
    const favoritesActive =
      activeRoute.drawerRoute === '主页' &&
      (activeRoute.stackRoute === 'Favorites' || activeRoute.tabRoute === 'Favorites');

    if (name === '收藏') {
      return favoritesActive;
    }
    if (name === '主页') {
      return activeRoute.drawerRoute === '主页' && !favoritesActive;
    }
    return activeRoute.drawerRoute === name;
  };

  const handleToggleCollapse = () => {
    setUserToggled(true);
    setCollapsed((prev) => !prev);
  };

  const handleToggleFullscreen = () => {
    if (!desktopBridge) return;
    desktopBridge.windowControls
      .toggleFullscreen()
      .then((next) => setIsFullscreen(next))
      .catch(() => {});
  };

  return (
    <View style={[styles.root, { backgroundColor: colors.background }]}>
      <View
        style={[
          styles.rail,
          {
            width: railWidth,
            backgroundColor: colors.surface,
            borderRightColor: colors.border,
          },
          isReaderActive ? styles.railHidden : null,
        ]}
      >
        {/* Top brand + collapse button */}
        <View
          style={[
            styles.railHeader,
            {
              borderBottomColor: colors.divider,
              justifyContent: collapsed ? 'center' : 'space-between',
            },
          ]}
        >
          {!collapsed ? (
            <View style={styles.brandRow}>
              <View style={[styles.brandMark, { backgroundColor: colors.primary }]}>
                <MyText style={{ color: colors.primaryText, fontSize: 12, fontWeight: '800' }}>
                  300
                </MyText>
              </View>
              <MyText numberOfLines={1} style={[styles.brandTitle, { color: colors.text }]}>
                300轻小说
              </MyText>
            </View>
          ) : null}

          <Pressable
            accessibilityLabel={collapsed ? '展开导航栏' : '收起导航栏'}
            onPress={handleToggleCollapse}
            style={({ hovered }: any) => [
              styles.collapseBtn,
              {
                backgroundColor: hovered ? colors.accentSoft : colors.card,
                borderColor: colors.border,
              },
            ]}
          >
            <MyText style={{ fontSize: 14, color: colors.text, fontWeight: '700' }}>
              {collapsed ? '»' : '«'}
            </MyText>
          </Pressable>
        </View>

        {/* User profile */}
        <View
          style={[
            styles.userBox,
            {
              borderBottomColor: colors.divider,
              justifyContent: collapsed ? 'center' : 'flex-start',
            },
          ]}
        >
          <Image
            style={[styles.avatar, { borderColor: colors.border }]}
            source={{ uri: snap.myInfo.avatarUri || NO_AVATAR_ICON }}
            contentFit="cover"
          />
          {!collapsed ? (
            <View style={styles.userInfo}>
              <MyText numberOfLines={1} style={[styles.userName, { color: colors.text }]}>
                {snap.myInfo.nickName || '百合会读者'}
              </MyText>
              <View style={styles.statusRow}>
                <View
                  style={[
                    styles.statusDot,
                    {
                      backgroundColor: snap.loggingStatus ? colors.success : colors.textSecondary,
                    },
                  ]}
                />
                <MyText style={{ fontSize: 11, color: colors.textSecondary }}>
                  {snap.loggingStatus ? '已登录' : '未登录'}
                </MyText>
              </View>
            </View>
          ) : null}
        </View>

        {/* Navigation links */}
        <ScrollView
          style={styles.navScroll}
          contentContainerStyle={styles.navContent}
          showsVerticalScrollIndicator={false}
        >
          {DRAWER_ROUTES.map((route) => {
            const focused = isItemFocused(route.name);
            const icon = ROUTE_ICONS[route.name] || '•';
            const displayLabel = route.name === '主页' ? '轻小说' : route.label;

            return (
              <Pressable
                key={route.name}
                accessibilityRole="button"
                accessibilityLabel={displayLabel}
                onPress={() => onNavigateDrawer(route.name)}
                style={({ hovered }: any) => [
                  styles.navItem,
                  {
                    backgroundColor: focused
                      ? colors.accentSoft
                      : hovered
                        ? colors.surfaceAlt
                        : 'transparent',
                    borderColor: focused ? colors.primary : 'transparent',
                    justifyContent: collapsed ? 'center' : 'flex-start',
                  },
                ]}
              >
                <View
                  style={[
                    styles.navIconBox,
                    {
                      backgroundColor: focused ? colors.primary : colors.card,
                      borderColor: focused ? colors.primary : colors.border,
                    },
                  ]}
                >
                  <MyText
                    style={{
                      fontSize: 13,
                      fontWeight: '700',
                      color: focused ? colors.primaryText : colors.text,
                    }}
                  >
                    {icon}
                  </MyText>
                </View>

                {!collapsed ? (
                  <View style={styles.navLabelRow}>
                    <MyText
                      numberOfLines={1}
                      style={[
                        styles.navLabel,
                        {
                          color: focused ? colors.primary : colors.text,
                          fontWeight: focused ? '700' : '500',
                        },
                      ]}
                    >
                      {displayLabel}
                    </MyText>
                    {route.name === '收藏' && snap.favorites.length > 0 ? (
                      <View
                        style={[
                          styles.badge,
                          {
                            backgroundColor: focused ? colors.primary : colors.accentSoft,
                          },
                        ]}
                      >
                        <MyText
                          style={{
                            fontSize: 11,
                            fontWeight: '700',
                            color: focused ? colors.primaryText : colors.primary,
                          }}
                        >
                          {snap.favorites.length}
                        </MyText>
                      </View>
                    ) : null}
                  </View>
                ) : null}
              </Pressable>
            );
          })}
        </ScrollView>

        {/* Bottom theme + desktop controls */}
        <View style={[styles.railFooter, { borderTopColor: colors.divider }]}>
          <Pressable
            onPress={() => onNavigateDrawer('设置')}
            style={({ hovered }: any) => [
              styles.footerBtn,
              {
                backgroundColor: hovered ? colors.accentSoft : colors.card,
                borderColor: colors.border,
                justifyContent: collapsed ? 'center' : 'flex-start',
              },
            ]}
          >
            <View
              style={[
                styles.themeSwatch,
                { backgroundColor: colors.primary, borderColor: colors.border },
              ]}
            />
            {!collapsed ? (
              <MyText numberOfLines={1} style={[styles.footerText, { color: colors.text }]}>
                {theme.name}
              </MyText>
            ) : null}
          </Pressable>

          {desktopBridge ? (
            <Pressable
              onPress={handleToggleFullscreen}
              style={({ hovered }: any) => [
                styles.footerBtn,
                {
                  backgroundColor: hovered ? colors.accentSoft : colors.card,
                  borderColor: colors.border,
                  justifyContent: collapsed ? 'center' : 'flex-start',
                },
              ]}
            >
              <MyText style={{ fontSize: 13, color: colors.text, fontWeight: '700' }}>
                {isFullscreen ? '⤢' : '⛶'}
              </MyText>
              {!collapsed ? (
                <MyText numberOfLines={1} style={[styles.footerText, { color: colors.text }]}>
                  {isFullscreen ? '退出全屏' : '全屏阅读'}
                </MyText>
              ) : null}
            </Pressable>
          ) : null}
        </View>
      </View>

      <View style={styles.content}>{children}</View>
    </View>
  );
};

const styles = StyleSheet.create({
  root: {
    flex: 1,
    flexDirection: 'row',
    overflow: 'hidden',
  },
  rail: {
    borderRightWidth: 1,
    flexShrink: 0,
  },
  railHidden: {
    display: 'none',
  },
  railHeader: {
    height: 54,
    paddingHorizontal: 12,
    borderBottomWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  brandRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flex: 1,
  },
  brandMark: {
    width: 28,
    height: 28,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  brandTitle: {
    fontSize: 15,
    fontWeight: '700',
  },
  collapseBtn: {
    width: 32,
    height: 32,
    borderRadius: 8,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  userBox: {
    paddingHorizontal: 12,
    paddingVertical: 12,
    borderBottomWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  avatar: {
    width: 36,
    height: 36,
    borderRadius: 18,
    borderWidth: 1,
  },
  userInfo: {
    flex: 1,
    gap: 2,
  },
  userName: {
    fontSize: 13,
    fontWeight: '700',
  },
  statusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  statusDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
  },
  navScroll: {
    flex: 1,
  },
  navContent: {
    padding: 8,
    gap: 4,
  },
  navItem: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 8,
    paddingVertical: 8,
    borderRadius: 10,
    borderWidth: 1,
    gap: 10,
  },
  navIconBox: {
    width: 30,
    height: 30,
    borderRadius: 8,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  navLabelRow: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 6,
  },
  navLabel: {
    fontSize: 14,
  },
  badge: {
    minWidth: 22,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 10,
    alignItems: 'center',
  },
  railFooter: {
    padding: 8,
    borderTopWidth: 1,
    gap: 6,
  },
  footerBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 8,
    borderWidth: 1,
  },
  themeSwatch: {
    width: 14,
    height: 14,
    borderRadius: 7,
    borderWidth: 1,
  },
  footerText: {
    fontSize: 12,
    fontWeight: '600',
    flex: 1,
  },
  content: {
    flex: 1,
    minWidth: 0,
  },
});

export default DesktopShell;

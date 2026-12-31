import React from 'react';
import {
  DrawerContentComponentProps,
  DrawerContentScrollView,
  DrawerItem,
} from '@react-navigation/drawer';
import {StyleSheet, View} from 'react-native';
import ImageLoader from './ImageLoader';
import {useSnapshot} from 'valtio/react';
import {appStore} from '../store/appStore';
import {Image} from 'expo-image';
import {px2dp} from '../utils';
import MyText from './MyText';
import {NO_AVATAR_ICON} from '../constants/images';
import {getThemeById} from '../constants/themes';
import {DRAWER_ROUTES} from '../routes/navigationConfig';

function isFavoritesTabActive(props: DrawerContentComponentProps): boolean {
  const activeDrawerRoute = props.state.routes[props.state.index];
  if (!activeDrawerRoute || activeDrawerRoute.name !== '主页') {
    return false;
  }
  const stackState = activeDrawerRoute.state;
  if (!stackState || !stackState.routes || stackState.routes.length === 0) {
    return false;
  }
  const activeStackRoute = stackState.routes[stackState.index ?? 0];
  if (!activeStackRoute) {
    return false;
  }
  if (activeStackRoute.name === 'Favorites') {
    return true;
  }
  if (activeStackRoute.name === 'MainTabs' && activeStackRoute.state) {
    const tabState = activeStackRoute.state;
    const activeTab = tabState.routes?.[tabState.index ?? 0];
    return activeTab?.name === 'Favorites';
  }
  return false;
}

const CustomDrawer: React.FC<DrawerContentComponentProps> = (props) => {
  const {myInfo, config, favorites} = useSnapshot(appStore);
  const theme = getThemeById(config.themeId);
  const favoritesFocused = isFavoritesTabActive(props);
  const activeDrawerRouteName = props.state.routes[props.state.index]?.name;

  const renderDrawerItem = (routeConfig: (typeof DRAWER_ROUTES)[number]) => {
    if (routeConfig.targetType === 'tab-shortcut') {
      return (
        <DrawerItem
          key={routeConfig.name}
          label={() => (
            <View style={styles.drawerLabelRow}>
              <MyText
                style={{
                  fontSize: 14,
                  fontWeight: favoritesFocused ? '700' : '500',
                  color: favoritesFocused ? theme.colors.primary : theme.colors.text,
                }}
              >
                {routeConfig.label}
              </MyText>
              {favorites.length > 0 ? (
                <View
                  style={[
                    styles.countBadge,
                    {
                      backgroundColor: favoritesFocused
                        ? theme.colors.primary
                        : theme.colors.accentSoft,
                    },
                  ]}
                >
                  <MyText
                    style={{
                      fontSize: 11,
                      color: favoritesFocused ? theme.colors.primaryText : theme.colors.primary,
                      fontWeight: '700',
                    }}
                  >
                    {favorites.length}
                  </MyText>
                </View>
              ) : null}
            </View>
          )}
          focused={favoritesFocused}
          activeTintColor={theme.colors.primary}
          inactiveTintColor={theme.colors.text}
          activeBackgroundColor={theme.colors.accentSoft}
          onPress={() => {
            props.navigation.navigate('主页', {
              screen: 'MainTabs',
              params: {screen: 'Favorites'},
            });
            props.navigation.closeDrawer();
          }}
        />
      );
    }

    const isFocused =
      routeConfig.name === '主页'
        ? activeDrawerRouteName === '主页' && !favoritesFocused
        : activeDrawerRouteName === routeConfig.name;

    return (
      <DrawerItem
        key={routeConfig.name}
        label={routeConfig.label}
        focused={isFocused}
        activeTintColor={theme.colors.primary}
        inactiveTintColor={theme.colors.text}
        activeBackgroundColor={theme.colors.accentSoft}
        labelStyle={{
          margin: 0,
          padding: 0,
          fontSize: 14,
          fontWeight: isFocused ? '700' : '500',
        }}
        onPress={() => {
          if (routeConfig.name === '主页') {
            props.navigation.navigate('主页', {
              screen: 'MainTabs',
              params: {screen: 'NovelHome'},
            });
          } else {
            props.navigation.navigate(routeConfig.name);
          }
          props.navigation.closeDrawer();
        }}
      />
    );
  };

  return (
    <View style={[styles.container, {backgroundColor: theme.colors.surface}]}>
      <DrawerContentScrollView contentContainerStyle={styles.scrollContent} {...props}>
        <View style={styles.avatar}>
          {myInfo.avatarUri === '' ? (
            <Image
              style={[{height: '100%', width: '100%'}, styles.image]}
              source={{uri: NO_AVATAR_ICON}}
            />
          ) : (
            <ImageLoader
              height={px2dp(150)}
              width={px2dp(150)}
              resizeMode={'cover'}
              imgWidth={150}
              imgHeight={150}
              visible={true}
              hideMessage={''}
              fade={false}
              loadingMessage={'...'}
              imageStyle={styles.image}
              uri={myInfo.avatarUri}
            />
          )}
        </View>
        <MyText style={[styles.name, {color: theme.colors.text}]}>
          {myInfo.nickName || '百合会读者'}
        </MyText>
        <View
          style={[
            styles.container,
            styles.options,
            {
              backgroundColor: theme.colors.background,
              borderTopColor: theme.colors.divider,
            },
          ]}
        >
          {DRAWER_ROUTES.map(renderDrawerItem)}
        </View>
      </DrawerContentScrollView>
    </View>
  );
};

const AVATAR_SIZE = Math.min(px2dp(150), 80);

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  scrollContent: {
    flexGrow: 1,
  },
  avatar: {
    marginLeft: 16,
    height: AVATAR_SIZE,
    width: AVATAR_SIZE,
  },
  image: {
    borderRadius: AVATAR_SIZE / 2,
  },
  name: {
    marginLeft: 16,
    marginTop: 12,
    marginBottom: 18,
    fontSize: 15,
    fontWeight: 'bold',
  },
  options: {
    paddingTop: 6,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  drawerLabelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    width: '100%',
    minHeight: 22,
  },
  countBadge: {
    minWidth: 24,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 10,
  },
});

export default CustomDrawer;

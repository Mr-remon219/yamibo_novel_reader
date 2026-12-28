import React, {useCallback, useEffect, useRef, useState} from 'react';
import {
  View,
  ScrollView,
  StyleSheet,
  NativeSyntheticEvent,
  NativeScrollEvent,
  TouchableOpacity,
  TextInput,
  TextInputSubmitEditingEventData,
  Keyboard,
  RefreshControl,
} from 'react-native';
import {useSnapshot} from 'valtio/react';
import {
  checkLogin,
  getNextSearchPage,
  getTitlesByWebView,
  px2dp,
  searchThread,
  uniqueJsonArray,
} from '../utils';
import MangaCoverImageLazyLoad from './MangaCoverImageLazyLoad';
import {Image} from 'expo-image';
import Toast from 'react-native-root-toast';
import MyText from './MyText';
import {StatusBar} from 'expo-status-bar';
import Marquee from './Marquee';
import {useBackHandler} from '@react-native-community/hooks';
import {appStore} from '../store/appStore';
import {MENU_ICON, SEARCH_ICON} from '../constants/images';
import {getThemeById} from '../constants/themes';

const Mangas: React.FC<{route: any; navigation: any}> = ({route, navigation}) => {
  const {routeMode = 'normal', keyWord = ''} = route?.params ?? {};
  const {config} = useSnapshot(appStore);
  const theme = getThemeById(config.themeId);

  const [threadList, setThreadList] = useState<any[]>([]);
  const [currentPage, setCurrentPage] = useState(1);
  const [scrollViewOffsetY, setScrollViewOffsetY] = useState<number>(0);
  const scrollViewRef = useRef<ScrollView>(null);
  const [visibleHeight, setVisibleHeight] = useState(0);
  const [requesting, setRequesting] = useState(false);
  const [searchValue, setSearchValue] = useState('');
  const textInputRef = useRef<TextInput>(null);
  const [mode, setMode] = useState('normal'); //'search'
  const [nextSearchPage, setNextSearchPage] = useState('');
  const [searchThreadList, setSearchThreadList] = useState<any[]>([]);
  const [refreshing, setRefreshing] = useState(false);
  const [searchThrottle, setSearchThrottle] = useState(false);

  const onRefresh = useCallback(() => {
    if (mode === 'normal') {
      setRefreshing(true);
      setCurrentPage(1);
      getTitlesByWebView(`https://bbs.yamibo.com/forum-30-1.html?mobile=no`)
        .then((res) => {
          const list = Array.isArray(res) ? [...res] : [];
          if (list.length > 0) {
            list.shift();
          }
          setThreadList(list);
        })
        .catch(() => {
          Toast.show('刷新失败', {position: 0});
        })
        .finally(() => {
          setRefreshing(false);
        });
    }
  }, [mode]);

  const getThreadsByPage = async () => {
    setRequesting(true);
    try {
      if (currentPage === 1) {
        if (await checkLogin()) {
          console.log('unlogin');
          appStore.webViewReady = false;
        } else {
          console.log('checked');
        }
      }
      if (appStore.webViewReady) {
        const res = await getTitlesByWebView(
          `https://bbs.yamibo.com/forum-30-${currentPage}.html?mobile=no`,
        );
        const list = Array.isArray(res) ? [...res] : [];
        if (currentPage === 1 && list.length > 0) {
          list.shift();
        }
        setThreadList((prev) =>
          currentPage === 1 ? list : uniqueJsonArray([...prev, ...list]),
        );
      }
    } catch {
      Toast.show('加载失败', {position: 0});
    } finally {
      setRequesting(false);
    }
  };

  const handleLayout = (event: any) => {
    const {height} = event.nativeEvent.layout;
    setVisibleHeight(height);
  };

  const onEndReached = () => {
    if (!requesting) {
      if (mode === 'normal') {
        setCurrentPage((prevState) => prevState + 1);
      } else if (mode === 'search') {
        if (nextSearchPage === '') {
          Toast.show('到底了！', {position: 0});
        } else {
          setRequesting(true);
          getNextSearchPage(nextSearchPage).then((rawRes) => {
            const res = rawRes as {threadList: any[]; nextPageUrl: string};
            setSearchThreadList((prevState) => [...prevState, ...res.threadList]);
            setNextSearchPage(res.nextPageUrl);
            setRequesting(false);
          });
        }
      }
    }
  };

  const handleScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const {contentOffset, contentSize, layoutMeasurement} = e.nativeEvent;
    const {y} = contentOffset;
    setScrollViewOffsetY(y);
    if (contentSize.height > 0 && layoutMeasurement.height + y + 10 >= contentSize.height) {
      onEndReached();
    }
  };

  const handlePress = (
    id: string,
    author: string,
    authorName: string,
    title: string,
    date: string,
  ) => {
    navigation.push('MangaDetail', {
      id: id,
      author: author,
      authorName: authorName,
      title: title,
      date: date,
    });
  };

  useEffect(() => {
    if (routeMode === 'normal') {
      if (!refreshing) {
        getThreadsByPage();
      }
    }
  }, [currentPage]);

  useEffect(() => {
    if (routeMode === 'search') {
      search(keyWord);
    }
  }, []);

  const onChangeText = (e: string) => {
    setSearchValue(e);
  };

  const onSubmitEditing = (e: NativeSyntheticEvent<TextInputSubmitEditingEventData>) => {
    search(e.nativeEvent.text);
  };

  const search = (value: string) => {
    if (scrollViewRef.current) {
      scrollViewRef.current.scrollTo({x: 0, y: 0, animated: false});
    }
    if (value.trim()) {
      if (!searchThrottle) {
        setSearchThreadList([]);
        setNextSearchPage('');
        setMode('search');
        searchThread(value.trim()).then((res) => {
          setSearchThreadList(res.threadList);
          setNextSearchPage(res.nextPageUrl);
          setSearchThrottle(true);
          setTimeout(() => {
            setSearchThrottle(false);
          }, 10000);
          if (res.threadList.length === 0) {
            Toast.show('无结果', {position: 0});
          }
        });
      } else {
        Toast.show('10秒内仅能搜索一次！', {position: 0});
      }
    } else {
      setSearchThreadList([]);
      setNextSearchPage('');
      setMode('normal');
    }
  };

  const onFocus = () => {
    Keyboard.addListener('keyboardDidHide', () => {
      if (textInputRef.current) {
        textInputRef.current.blur();
        Keyboard.removeAllListeners('keyboardDidHide');
      }
    });
  };

  const onBlur = () => {
    Keyboard.removeAllListeners('keyboardDidHide');
  };

  const isOdd = (num: number) => {
    return num % 2 !== 0;
  };

  useBackHandler(() => {
    if (navigation.isFocused()) {
      if (mode === 'search' && routeMode === 'normal') {
        setSearchThreadList([]);
        setNextSearchPage('');
        setMode('normal');
        if (scrollViewRef.current) {
          scrollViewRef.current.scrollTo({x: 0, y: 0, animated: false});
        }
        return true;
      }
      return false;
    } else {
      return false;
    }
  });

  return (
    <>
      <StatusBar style={theme.statusBarStyle} backgroundColor={theme.colors.surface} translucent={false} />
      <View style={{backgroundColor: theme.colors.background, flex: 1, position: 'relative'}}>
        <View
          style={{
            backgroundColor: theme.colors.surface,
            height: px2dp(100),
            alignItems: 'center',
            flexDirection: 'row',
            justifyContent: 'center',
            display: routeMode === 'normal' ? 'flex' : 'none',
          }}
        >
          <View
            style={{
              borderWidth: px2dp(1),
              borderColor: theme.colors.border,
              borderRadius: px2dp(10),
              height: px2dp(80),
              width: px2dp(730),
              flexDirection: 'row',
              backgroundColor: theme.colors.card,
            }}
          >
            <TouchableOpacity
              onPress={() => {
                navigation.openDrawer();
              }}
            >
              <View
                style={{
                  height: px2dp(78),
                  width: px2dp(78),
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <Image
                  source={{uri: MENU_ICON}}
                  tintColor={theme.colors.text}
                  style={{height: '75%', width: '75%'}}
                />
              </View>
            </TouchableOpacity>
            <TextInput
              allowFontScaling={false}
              ref={textInputRef}
              onFocus={onFocus}
              onBlur={onBlur}
              onSubmitEditing={onSubmitEditing}
              onChangeText={onChangeText}
              placeholder="搜索漫画..."
              placeholderTextColor={theme.colors.textSecondary}
              style={{
                paddingLeft: px2dp(10),
                height: px2dp(78),
                width: px2dp(572),
                borderRightWidth: px2dp(1),
                borderLeftWidth: px2dp(1),
                borderColor: theme.colors.border,
                color: theme.colors.text,
              }}
            />
            <TouchableOpacity onPress={() => search(searchValue)}>
              <View
                style={{
                  height: px2dp(78),
                  width: px2dp(78),
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <Image
                  source={{uri: SEARCH_ICON}}
                  tintColor={theme.colors.text}
                  style={{height: '75%', width: '75%'}}
                />
              </View>
            </TouchableOpacity>
          </View>
        </View>
        {(mode === 'normal' ? threadList.length === 0 : searchThreadList.length === 0) ? (
          <Marquee width={px2dp(750)} height={px2dp(5)} color1="#ff5d5d" color2="#8bacff" speed={2000} />
        ) : (
          <>
            <ScrollView
              style={{flex: 1}}
              key={mode}
              ref={scrollViewRef}
              onLayout={handleLayout}
              onScroll={handleScroll}
              scrollEventThrottle={120}
              refreshControl={
                mode === 'normal' ? (
                  <RefreshControl refreshing={refreshing} onRefresh={onRefresh} />
                ) : (
                  <></>
                )
              }
            >
              {(mode === 'normal' ? threadList : mode === 'search' ? searchThreadList : []).map(
                (thread, index) => (
                  <TouchableOpacity
                    key={thread.id}
                    onPress={() =>
                      handlePress(
                        thread.id,
                        thread.author,
                        thread.authorName,
                        thread.title,
                        thread.date,
                      )
                    }
                  >
                    <View
                      style={[
                        styles.manga,
                        {borderBottomColor: theme.colors.divider},
                        isOdd(index) ? {backgroundColor: theme.colors.surface} : {},
                      ]}
                    >
                      <MangaCoverImageLazyLoad
                        id={thread.id}
                        author={thread.author}
                        visibleHeight={visibleHeight}
                        scrollViewOffsetY={scrollViewOffsetY}
                        scrollViewRef={scrollViewRef}
                        style={styles.cover}
                        mode={'scrollView'}
                        selfVisible={true}
                      />
                      <View style={styles.description}>
                        <MyText style={{fontSize: 16, color: theme.colors.text}}>
                          {thread.title}
                        </MyText>
                        <View style={styles.authorDate}>
                          <MyText style={{color: theme.colors.textSecondary}}>
                            {thread.authorName}
                          </MyText>
                          <MyText style={{color: theme.colors.textSecondary}}>{thread.date}</MyText>
                        </View>
                      </View>
                    </View>
                  </TouchableOpacity>
                ),
              )}
            </ScrollView>
            {requesting ? (
              <View style={{width: px2dp(750), height: px2dp(5), position: 'absolute', bottom: px2dp(5)}}>
                <Marquee width={px2dp(750)} height={px2dp(5)} color1="#ff5d5d" color2="#8bacff" speed={2000} />
              </View>
            ) : (
              <></>
            )}
          </>
        )}
      </View>
    </>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  manga: {
    flex: 1,
    flexDirection: 'row',
    height: px2dp(251),
    borderStyle: 'solid',
    borderBottomWidth: px2dp(1),
    paddingVertical: px2dp(5),
    paddingHorizontal: px2dp(8),
  },
  cover: {
    height: px2dp(240),
    width: px2dp(170),
  },
  description: {
    flex: 1,
    paddingLeft: px2dp(10),
    justifyContent: 'space-between',
  },
  authorDate: {
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
});

export default Mangas;

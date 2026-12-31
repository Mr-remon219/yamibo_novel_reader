import React, {useCallback, useEffect, useRef, useState} from 'react';
import {
  View,
  FlatList,
  StyleSheet,
  NativeSyntheticEvent,
  TouchableOpacity,
  TextInput,
  TextInputSubmitEditingEventData,
  Keyboard,
  RefreshControl,
  useWindowDimensions,
} from 'react-native';
import {useSnapshot} from 'valtio/react';
import {
  checkLogin,
  getNextSearchPage,
  getTitlesByWebView,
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
  const snap = useSnapshot(appStore);
  const {config, webViewReady} = snap;
  const theme = getThemeById(config.themeId);
  const {width: windowWidth} = useWindowDimensions();

  const numColumns = windowWidth >= 1180 ? 3 : windowWidth >= 720 ? 2 : 1;
  const canOpenDrawer = typeof navigation?.openDrawer === 'function';

  const [threadList, setThreadList] = useState<any[]>([]);
  const [currentPage, setCurrentPage] = useState(1);
  const flatListRef = useRef<FlatList<any>>(null);
  const loadedNormalPageRef = useRef<number>(0);
  const lastRequestedPageRef = useRef<number>(0);
  const prevWebViewReadyRef = useRef<boolean>(webViewReady);
  const didInitialAttemptRef = useRef<boolean>(false);
  const requestingRef = useRef<boolean>(false);
  const endToastShownRef = useRef<boolean>(false);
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
      loadedNormalPageRef.current = 0;
      lastRequestedPageRef.current = 1;
      setCurrentPage(1);
      getTitlesByWebView(`https://bbs.yamibo.com/forum-30-1.html?mobile=no`)
        .then((res) => {
          const list = Array.isArray(res) ? [...res] : [];
          if (list.length > 0) {
            list.shift();
          }
          loadedNormalPageRef.current = 1;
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

  const getThreadsByPage = useCallback(async (targetPage: number) => {
    if (requestingRef.current) return;
    requestingRef.current = true;
    setRequesting(true);
    try {
      if (targetPage === 1 && loadedNormalPageRef.current === 0) {
        if (await checkLogin()) {
          console.log('unlogin');
          appStore.webViewReady = false;
        } else {
          console.log('checked');
        }
      }
      if (appStore.webViewReady) {
        const res = await getTitlesByWebView(
          `https://bbs.yamibo.com/forum-30-${targetPage}.html?mobile=no`,
        );
        const list = Array.isArray(res) ? [...res] : [];
        if (targetPage === 1 && list.length > 0) {
          list.shift();
        }
        loadedNormalPageRef.current = targetPage;
        setThreadList((prev) =>
          targetPage === 1 ? list : uniqueJsonArray([...prev, ...list]),
        );
      }
    } catch {
      Toast.show('加载失败', {position: 0});
    } finally {
      requestingRef.current = false;
      setRequesting(false);
    }
  }, []);

  const onEndReached = useCallback(() => {
    if (requestingRef.current) return;
    if (mode === 'normal') {
      if (threadList.length === 0) return;
      setCurrentPage((prevState) => prevState + 1);
    } else if (mode === 'search') {
      if (searchThreadList.length === 0) return;
      if (nextSearchPage === '') {
        if (!endToastShownRef.current) {
          endToastShownRef.current = true;
          Toast.show('到底了！', {position: 0});
        }
      } else {
        requestingRef.current = true;
        setRequesting(true);
        getNextSearchPage(nextSearchPage)
          .then((rawRes) => {
            const res = rawRes as {threadList: any[]; nextPageUrl: string};
            setSearchThreadList((prevState) => [...prevState, ...res.threadList]);
            setNextSearchPage(res.nextPageUrl);
          })
          .catch(() => {
            Toast.show('加载更多失败', {position: 0});
          })
          .finally(() => {
            requestingRef.current = false;
            setRequesting(false);
          });
      }
    }
  }, [mode, threadList.length, searchThreadList.length, nextSearchPage]);

  const handlePress = useCallback(
    (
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
    },
    [navigation],
  );

  useEffect(() => {
    const webViewJustReady = webViewReady && !prevWebViewReadyRef.current;
    prevWebViewReadyRef.current = webViewReady;

    if (routeMode !== 'normal' || refreshing) {
      return;
    }

    if (!didInitialAttemptRef.current) {
      didInitialAttemptRef.current = true;
      lastRequestedPageRef.current = currentPage;
      getThreadsByPage(currentPage);
      return;
    }

    if (webViewJustReady && currentPage > loadedNormalPageRef.current) {
      lastRequestedPageRef.current = currentPage;
      getThreadsByPage(currentPage);
      return;
    }

    if (
      webViewReady &&
      currentPage > loadedNormalPageRef.current &&
      currentPage > lastRequestedPageRef.current
    ) {
      lastRequestedPageRef.current = currentPage;
      getThreadsByPage(currentPage);
    }
  }, [currentPage, webViewReady, routeMode, refreshing, getThreadsByPage]);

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
    flatListRef.current?.scrollToOffset({offset: 0, animated: false});
    endToastShownRef.current = false;
    if (value.trim()) {
      if (!searchThrottle) {
        setSearchThreadList([]);
        setNextSearchPage('');
        setMode('search');
        searchThread(value.trim())
          .then((res) => {
            setSearchThreadList(res.threadList);
            setNextSearchPage(res.nextPageUrl);
            setSearchThrottle(true);
            setTimeout(() => {
              setSearchThrottle(false);
            }, 10000);
            if (res.threadList.length === 0) {
              Toast.show('无结果', {position: 0});
            }
          })
          .catch(() => {
            Toast.show('搜索失败', {position: 0});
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

  useBackHandler(() => {
    if (navigation.isFocused()) {
      if (mode === 'search' && routeMode === 'normal') {
        setSearchThreadList([]);
        setNextSearchPage('');
        setMode('normal');
        flatListRef.current?.scrollToOffset({offset: 0, animated: false});
        return true;
      }
      return false;
    } else {
      return false;
    }
  });

  const activeData = mode === 'normal' ? threadList : mode === 'search' ? searchThreadList : [];

  const renderMangaItem = useCallback(
    ({item: thread, index}: {item: any; index: number}) => {
      const isGrid = numColumns > 1;
      const isOdd = index % 2 !== 0;
      return (
        <TouchableOpacity
          activeOpacity={0.82}
          onPress={() =>
            handlePress(
              thread.id,
              thread.author,
              thread.authorName,
              thread.title,
              thread.date,
            )
          }
          style={[
            isGrid
              ? [
                  styles.mangaGridCard,
                  {
                    backgroundColor: theme.colors.card,
                    borderColor: theme.colors.border,
                    maxWidth: `${100 / numColumns}%` as any,
                  },
                ]
              : [
                  styles.mangaRow,
                  {
                    borderBottomColor: theme.colors.divider,
                    backgroundColor: isOdd ? theme.colors.surface : theme.colors.background,
                  },
                ],
          ]}
        >
          <MangaCoverImageLazyLoad
            id={thread.id}
            author={thread.author}
            visibleHeight={0}
            scrollViewOffsetY={0}
            scrollViewRef={flatListRef}
            style={styles.cover}
            mode={'flatList'}
            selfVisible={true}
          />
          <View style={styles.description}>
            <MyText
              numberOfLines={3}
              style={{fontSize: 15, fontWeight: '600', lineHeight: 22, color: theme.colors.text}}
            >
              {thread.title}
            </MyText>
            <View style={styles.authorDate}>
              <MyText
                numberOfLines={1}
                style={{fontSize: 12, color: theme.colors.textSecondary, flex: 1, marginRight: 8}}
              >
                {thread.authorName}
              </MyText>
              <MyText style={{fontSize: 12, color: theme.colors.textSecondary}}>
                {thread.date}
              </MyText>
            </View>
          </View>
        </TouchableOpacity>
      );
    },
    [numColumns, theme.colors, handlePress],
  );

  return (
    <>
      <StatusBar style={theme.statusBarStyle} backgroundColor={theme.colors.surface} translucent={false} />
      <View style={{backgroundColor: theme.colors.background, flex: 1, position: 'relative'}}>
        <View
          style={[
            styles.searchHeader,
            {
              backgroundColor: theme.colors.surface,
              borderBottomColor: theme.colors.divider,
              display: routeMode === 'normal' ? 'flex' : 'none',
            },
          ]}
        >
          <View
            style={[
              styles.searchBarBox,
              {
                borderColor: theme.colors.border,
                backgroundColor: theme.colors.card,
              },
            ]}
          >
            {canOpenDrawer ? (
              <TouchableOpacity
                onPress={() => {
                  navigation.openDrawer();
                }}
                style={styles.searchIconBtn}
              >
                <Image
                  source={{uri: MENU_ICON}}
                  tintColor={theme.colors.text}
                  style={styles.searchIconImg}
                />
              </TouchableOpacity>
            ) : null}
            <TextInput
              allowFontScaling={false}
              ref={textInputRef}
              onFocus={onFocus}
              onBlur={onBlur}
              onSubmitEditing={onSubmitEditing}
              onChangeText={onChangeText}
              placeholder="搜索漫画..."
              placeholderTextColor={theme.colors.textSecondary}
              style={[
                styles.searchInput,
                {
                  borderLeftWidth: canOpenDrawer ? 1 : 0,
                  borderColor: theme.colors.border,
                  color: theme.colors.text,
                },
              ]}
            />
            <TouchableOpacity onPress={() => search(searchValue)} style={styles.searchIconBtn}>
              <Image
                source={{uri: SEARCH_ICON}}
                tintColor={theme.colors.text}
                style={styles.searchIconImg}
              />
            </TouchableOpacity>
          </View>
        </View>

        {activeData.length === 0 ? (
          <View style={styles.marqueeWrap}>
            <Marquee
              width={Math.max(200, windowWidth)}
              height={3}
              color1="#ff5d5d"
              color2="#8bacff"
              speed={2000}
            />
          </View>
        ) : (
          <>
            <FlatList
              style={styles.container}
              key={`${mode}-${numColumns}`}
              ref={flatListRef}
              data={activeData}
              keyExtractor={(item) => String(item.id)}
              renderItem={renderMangaItem}
              numColumns={numColumns}
              columnWrapperStyle={numColumns > 1 ? styles.columnWrapper : undefined}
              contentContainerStyle={
                numColumns > 1 ? styles.gridContentContainer : styles.listContentContainer
              }
              onEndReached={onEndReached}
              onEndReachedThreshold={0.6}
              initialNumToRender={12}
              maxToRenderPerBatch={12}
              windowSize={7}
              removeClippedSubviews={numColumns === 1}
              refreshControl={
                mode === 'normal' ? (
                  <RefreshControl refreshing={refreshing} onRefresh={onRefresh} />
                ) : undefined
              }
            />
            {requesting ? (
              <View style={styles.bottomLoadingBar}>
                <Marquee
                  width={Math.max(200, windowWidth)}
                  height={3}
                  color1="#ff5d5d"
                  color2="#8bacff"
                  speed={2000}
                />
              </View>
            ) : null}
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
  searchHeader: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    alignItems: 'center',
    justifyContent: 'center',
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  searchBarBox: {
    width: '100%',
    maxWidth: 760,
    height: 42,
    borderWidth: 1,
    borderRadius: 8,
    flexDirection: 'row',
    alignItems: 'center',
    overflow: 'hidden',
  },
  searchIconBtn: {
    width: 42,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
  },
  searchIconImg: {
    width: 24,
    height: 24,
  },
  searchInput: {
    flex: 1,
    minWidth: 0,
    height: 40,
    paddingHorizontal: 10,
    borderRightWidth: 1,
    fontSize: 14,
  },
  marqueeWrap: {
    width: '100%',
    overflow: 'hidden',
  },
  bottomLoadingBar: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: 3,
    overflow: 'hidden',
  },
  listContentContainer: {
    paddingBottom: 16,
  },
  gridContentContainer: {
    paddingHorizontal: 12,
    paddingTop: 12,
    paddingBottom: 20,
    gap: 12,
  },
  columnWrapper: {
    gap: 12,
  },
  mangaRow: {
    flexDirection: 'row',
    minHeight: 132,
    borderBottomWidth: StyleSheet.hairlineWidth,
    paddingVertical: 8,
    paddingHorizontal: 12,
  },
  mangaGridCard: {
    flex: 1,
    flexDirection: 'row',
    minHeight: 138,
    borderWidth: 1,
    borderRadius: 10,
    padding: 10,
  },
  cover: {
    height: 120,
    width: 85,
    borderRadius: 6,
    overflow: 'hidden',
  },
  description: {
    flex: 1,
    minWidth: 0,
    paddingLeft: 12,
    justifyContent: 'space-between',
    paddingVertical: 2,
  },
  authorDate: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 8,
  },
});

export default Mangas;

import React, {createRef, useEffect, useMemo, useRef, useState} from 'react';
import {
  ActivityIndicator,
  Keyboard,
  Platform,
  ScrollView,
  StyleSheet,
  TextInput,
  TouchableOpacity,
  useWindowDimensions,
  View,
} from 'react-native';
import {useSnapshot} from 'valtio/react';
import {
  getThreadRateInfo,
  getThreadsImageListByWebView,
  px2dp,
  rateThread,
  toggleThreadFavorite,
} from '../utils';
import MangaCoverImage from '../components/MangaCoverImage';
import MyText from '../components/MyText';
import {StatusBar} from 'expo-status-bar';
import {Feature} from '../../types';
import {Image} from 'expo-image';
import MyModal from '../components/MyModal';
import Toast from 'react-native-root-toast';
import CommentsWebview from '../components/CommentsWebview';
import {STATUS_BAR_HEIGHT} from '../constants/Dimensions';
import {getMobileThreadUrl} from '../constants/urls';
import {HEART_ICON, INTERNET_ICON, SEARCH_ICON} from '../constants/images';
import {appStore} from '../store/appStore';
import {getThemeById} from '../constants/themes';

const MangaDetailScreen: React.FC<{route: any; navigation: any}> = ({route, navigation}) => {
  const [loaded, setLoaded] = useState(false);
  const [imageList, setImageList] = useState<string[]>([]);
  const [quickSearchShow, setQuickSearchShow] = useState(false);
  const [queryRatingStatus, setQueryRatingStatus] = useState(false);
  const [ratingShow, setRatingShow] = useState(false);
  const [textInputValue, setTextInputValue] = useState('');
  const textInputRef = useRef<TextInput>(null);
  const {id, author, authorName, title, date} = route.params;

  const {config, favorites} = useSnapshot(appStore);
  const theme = getThemeById(config.themeId);
  const isFavorited = favorites.some((item) => item.id === String(id));
  const {width: windowWidth, height: windowHeight} = useWindowDimensions();
  const isWeb = Platform.OS === 'web';
  const isWideDesktop = isWeb || windowWidth >= 768;

  useEffect(() => {
    getThreadsImageListByWebView(id, author).then((res) => {
      setLoaded(true);
      setImageList(Array.isArray(res) ? [...(res as string[])] : []);
    });
  }, [id, author]);

  const handleToggleFavorite = () => {
    toggleThreadFavorite({
      id: String(id),
      title: String(title || ''),
      author: String(author || ''),
      authorName: String(authorName || ''),
      fid: '30',
      contentType: 'manga',
    }).then((res) => {
      Toast.show(res.isFavorited ? '已添加到收藏' : '已取消收藏', {position: 0});
    });
  };

  const features: Feature[] = [
    {
      title: '快捷搜索',
      operation: () => {
        const keyword =
          String(title || '')
            .split('】')
            .pop()
            ?.split(']')
            .pop()
            ?.split(' ')
            .find((item: string) => item.trim() !== '') ?? '';
        setTextInputValue(keyword);
        setQuickSearchShow(true);
      },
      icon: {uri: SEARCH_ICON},
    },
    {
      title: '评分',
      operation: () => {
        setRatingShow(true);
        setQueryRatingStatus(true);
        getThreadRateInfo(id)
          .then((res) => {
            setQueryRatingStatus(false);
            const rated = Boolean((res as {rated?: boolean})?.rated);
            if (rated) {
              setRatingShow(false);
              Toast.show('抱歉，您不能对同一个帖子重复评分', {position: 0});
            } else {
              setRatingShow(true);
            }
          })
          .catch((e) => {
            Toast.show(String(e), {position: 0});
            setQueryRatingStatus(false);
          });
      },
      icon: {uri: HEART_ICON},
    },
    {
      title: '源网页',
      operation: () => {
        navigation.push('ThreadNativeWebview', {url: getMobileThreadUrl(id)});
      },
      icon: {uri: INTERNET_ICON},
    },
  ];

  const quickSearchModalButtons = [
    {
      description: '搜索',
      operation: () => {
        setQuickSearchShow(false);
        navigation.push('HomeScreen', {routeMode: 'search', keyWord: textInputValue});
      },
    },
    {
      description: '取消',
      operation: () => {
        setQuickSearchShow(false);
      },
    },
  ];

  const ratingModalButtons = [
    {
      description: '确定',
      operation: () => {
        rateThread(id, ratingScoreTextInputValue, ratingReasonTextInputValue)
          .then(() => {
            Toast.show('评分成功！', {position: 0});
          })
          .catch((e) => {
            Toast.show(String(e), {position: 0});
          });
        setRatingShow(false);
      },
    },
    {
      description: '取消',
      operation: () => {
        setRatingShow(false);
      },
    },
  ];

  const onChangeText = (e: string) => {
    setTextInputValue(e);
  };

  const onFocus = () => {
    Keyboard.addListener('keyboardDidHide', () => {
      if (
        textInputRef.current ||
        ratingScoreTextInputRef.current ||
        ratingReasonTextInputRef.current
      ) {
        try {
          textInputRef.current?.blur();
        } catch (e) {}
        try {
          ratingScoreTextInputRef.current?.blur();
          ratingReasonTextInputRef.current?.blur();
        } catch (e) {}
        try {
          if (typeof Keyboard.removeAllListeners === 'function') {
            Keyboard.removeAllListeners('keyboardDidHide');
          }
        } catch (e) {}
      }
    });
  };

  const onBlur = () => {
    try {
      if (typeof Keyboard.removeAllListeners === 'function') {
        Keyboard.removeAllListeners('keyboardDidHide');
      }
    } catch (e) {}
  };

  const [ratingScoreTextInputValue, setRatingScoreTextInputValue] = useState('5');
  const ratingScoreTextInputRef = useRef<TextInput>(null);
  const [ratingReasonTextInputValue, setRatingReasonTextInputValue] = useState('');
  const ratingReasonTextInputRef = useRef<TextInput>(null);

  const onChangeRatingScoreText = (e: string) => {
    setRatingScoreTextInputValue(e);
  };
  const onChangeRatingReasonText = (e: string) => {
    setRatingReasonTextInputValue(e);
  };

  const scrollViewRef = createRef<ScrollView>();
  const [nativeHeight, setNativeHeight] = useState<number>(0);
  const handleNativeLayout = (event: any) => {
    const {height} = event.nativeEvent.layout;
    setNativeHeight(height);
  };
  const webviewHeight = useMemo(() => {
    if (nativeHeight === 0) return 0;
    const safeStatusBar = Number.isFinite(STATUS_BAR_HEIGHT) ? STATUS_BAR_HEIGHT : 0;
    return Math.max(isWeb ? 380 : 240, windowHeight - safeStatusBar - nativeHeight);
  }, [nativeHeight, windowHeight, isWeb]);

  return (
    <ScrollView
      ref={scrollViewRef}
      style={[styles.container, {backgroundColor: theme.colors.background}]}
      showsVerticalScrollIndicator={false}
      showsHorizontalScrollIndicator={false}
    >
      <StatusBar style={theme.statusBarStyle} backgroundColor={theme.colors.surface} />
      <MyModal buttons={quickSearchModalButtons} visible={quickSearchShow}>
        <TextInput
          allowFontScaling={false}
          ref={textInputRef}
          onFocus={onFocus}
          onBlur={onBlur}
          onChangeText={onChangeText}
          value={textInputValue}
          style={{
            borderWidth: px2dp(1),
            borderColor: theme.colors.border,
            color: theme.colors.text,
            backgroundColor: theme.colors.surface,
            paddingLeft: px2dp(10),
            marginBottom: px2dp(10),
          }}
        />
      </MyModal>
      <MyModal buttons={ratingModalButtons} visible={ratingShow} buttonShow={!queryRatingStatus}>
        {queryRatingStatus ? (
          <ActivityIndicator animating={queryRatingStatus} color={theme.colors.primary} />
        ) : (
          <>
            <View style={styles.ratingTitle}>
              <MyText style={[styles.ratingTitleText, {color: theme.colors.text}]}>评分</MyText>
            </View>
            <View style={styles.ratingFormContainer}>
              <View style={styles.ratingOption}>
                <MyText style={[styles.ratingOptionLabel, {color: theme.colors.text}]}>积分</MyText>
                <TextInput
                  allowFontScaling={false}
                  ref={ratingScoreTextInputRef}
                  onFocus={onFocus}
                  onBlur={onBlur}
                  onChangeText={onChangeRatingScoreText}
                  value={ratingScoreTextInputValue}
                  style={[
                    styles.ratingOptionInput,
                    {
                      borderColor: theme.colors.border,
                      color: theme.colors.text,
                      backgroundColor: theme.colors.surface,
                    },
                  ]}
                  keyboardType={'number-pad'}
                />
              </View>
              <View style={styles.ratingOption}>
                <MyText style={[styles.ratingOptionLabel, {color: theme.colors.text}]}>理由</MyText>
                <TextInput
                  allowFontScaling={false}
                  ref={ratingReasonTextInputRef}
                  onFocus={onFocus}
                  onBlur={onBlur}
                  onChangeText={onChangeRatingReasonText}
                  value={ratingReasonTextInputValue}
                  style={[
                    styles.ratingOptionInput,
                    {
                      borderColor: theme.colors.border,
                      color: theme.colors.text,
                      backgroundColor: theme.colors.surface,
                    },
                  ]}
                  placeholder={'选填评分理由'}
                  placeholderTextColor={theme.colors.textSecondary}
                />
              </View>
            </View>
          </>
        )}
      </MyModal>
      {loaded ? (
        <View style={isWideDesktop ? styles.desktopWrapper : undefined}>
          <View onLayout={handleNativeLayout}>
            {isWeb ? (
              <View
                style={[
                  styles.desktopTopBar,
                  {backgroundColor: theme.colors.surfaceAlt, borderBottomColor: theme.colors.divider},
                ]}
              >
                <TouchableOpacity
                  onPress={() => navigation.goBack()}
                  style={[
                    styles.desktopBackBtn,
                    {backgroundColor: theme.colors.card, borderColor: theme.colors.border},
                  ]}
                >
                  <MyText style={{fontSize: 13, fontWeight: '600', color: theme.colors.text}}>
                    ← 返回
                  </MyText>
                </TouchableOpacity>
                <MyText
                  numberOfLines={1}
                  style={{fontSize: 15, fontWeight: '700', color: theme.colors.text, flex: 1}}
                >
                  {title}
                </MyText>
              </View>
            ) : null}
            <View
              style={[
                styles.head,
                isWideDesktop ? styles.headDesktop : null,
                {backgroundColor: theme.colors.surface},
              ]}
            >
              <MangaCoverImage
                id={id}
                author={author}
                width={isWideDesktop ? 176 : px2dp(255)}
                height={isWideDesktop ? 248 : px2dp(360)}
                visible={true}
              />
              <View
                style={[
                  styles.container,
                  styles.description,
                  isWideDesktop ? styles.descriptionDesktop : null,
                ]}
              >
                <MyText style={[styles.title, {color: theme.colors.text}]}>{title}</MyText>
                <View style={styles.infos}>
                  <MyText style={{color: theme.colors.textSecondary, fontSize: 14}}>
                    作者：{authorName}
                  </MyText>
                  <View style={{flexDirection: 'row', justifyContent: 'space-between', marginTop: 6}}>
                    <MyText style={{color: theme.colors.textSecondary, fontSize: 13}}>{date}</MyText>
                    <MyText style={{color: theme.colors.primary, fontSize: 13, fontWeight: '600'}}>
                      共 {imageList.length} 页
                    </MyText>
                  </View>
                </View>
              </View>
            </View>
            <View
              style={[
                styles.downloadReadBtns,
                isWideDesktop ? styles.downloadReadBtnsDesktop : null,
                {backgroundColor: theme.colors.surface, borderColor: theme.colors.border},
              ]}
            >
              <TouchableOpacity
                onPress={() => {
                  navigation.navigate('MangaReader', {imageList: imageList, id});
                }}
                style={styles.container}
              >
                <View style={styles.downloadReadBtn}>
                  <MyText style={{color: theme.colors.primary, fontWeight: '700'}}>开始阅读</MyText>
                </View>
              </TouchableOpacity>
              <View style={[styles.verticalLine, {backgroundColor: theme.colors.divider}]} />
              <TouchableOpacity
                onPress={() => navigation.navigate('Comment', {id: id})}
                style={styles.container}
              >
                <View style={styles.downloadReadBtn}>
                  <MyText style={{color: theme.colors.text, fontWeight: '600'}}>评论区</MyText>
                </View>
              </TouchableOpacity>
              <View style={[styles.verticalLine, {backgroundColor: theme.colors.divider}]} />
              <TouchableOpacity onPress={handleToggleFavorite} style={styles.container}>
                <View style={styles.downloadReadBtn}>
                  <MyText
                    style={{
                      color: isFavorited ? theme.colors.primary : theme.colors.text,
                      fontWeight: '600',
                    }}
                  >
                    {isFavorited ? '★ 已收藏' : '☆ 收藏'}
                  </MyText>
                </View>
              </TouchableOpacity>
            </View>
            <View style={[styles.horizonLine, {backgroundColor: theme.colors.divider}]} />
            <View style={styles.features}>
              {features.map((item) => (
                <TouchableOpacity
                  onPress={() => item.operation()}
                  key={item.title}
                  style={styles.feature}
                >
                  <Image
                    source={item.icon}
                    tintColor={theme.colors.text}
                    style={isWideDesktop ? styles.featureIconDesktop : styles.featureIcon}
                  />
                  <MyText style={[styles.featureDescription, {color: theme.colors.text}]}>
                    {item.title}
                  </MyText>
                </TouchableOpacity>
              ))}
            </View>
            <View style={[styles.horizonLine, {backgroundColor: theme.colors.divider}]} />
          </View>
          <CommentsWebview webviewHeight={webviewHeight} tid={id} />
        </View>
      ) : (
        <View style={styles.loadingBox}>
          <ActivityIndicator size="large" color={theme.colors.primary} />
          <MyText style={{marginTop: 12, color: theme.colors.textSecondary}}>
            正在加载漫画详情...
          </MyText>
        </View>
      )}
    </ScrollView>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  desktopWrapper: {
    width: '100%',
    maxWidth: 960,
    alignSelf: 'center',
  },
  desktopTopBar: {
    height: 52,
    paddingHorizontal: 16,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderBottomWidth: 1,
  },
  desktopBackBtn: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 8,
    borderWidth: 1,
  },
  loadingBox: {
    paddingVertical: 80,
    alignItems: 'center',
    justifyContent: 'center',
  },
  head: {
    paddingLeft: px2dp(20),
    paddingRight: px2dp(20),
    paddingTop: px2dp(10),
    paddingBottom: px2dp(30),
    flexDirection: 'row',
    height: px2dp(400),
    marginBottom: px2dp(20),
  },
  headDesktop: {
    height: 'auto',
    padding: 20,
    borderRadius: 12,
    marginTop: 16,
    marginHorizontal: 16,
  },
  description: {
    flexDirection: 'column',
    marginLeft: px2dp(10),
    justifyContent: 'space-between',
  },
  descriptionDesktop: {
    marginLeft: 20,
    paddingVertical: 4,
  },
  title: {
    fontSize: 20,
    fontWeight: '700',
  },
  infos: {
    flexDirection: 'column',
  },
  downloadReadBtns: {
    marginLeft: px2dp(20),
    marginRight: px2dp(20),
    marginBottom: px2dp(40),
    marginTop: px2dp(10),
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    height: px2dp(90),
    borderRadius: px2dp(5),
    shadowColor: '#000',
    shadowOffset: {
      width: px2dp(2),
      height: px2dp(2),
    },
    shadowOpacity: 1,
    elevation: 5,
  },
  downloadReadBtnsDesktop: {
    marginHorizontal: 16,
    marginBottom: 16,
    height: 48,
    borderRadius: 10,
    borderWidth: 1,
  },
  downloadReadBtn: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  verticalLine: {
    width: StyleSheet.hairlineWidth,
    height: '70%',
  },
  horizonLine: {
    marginLeft: 16,
    marginRight: 16,
    height: StyleSheet.hairlineWidth,
  },
  features: {
    paddingVertical: 12,
    flexDirection: 'row',
    alignItems: 'center',
  },
  feature: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  featureIcon: {
    height: px2dp(70),
    width: px2dp(70),
  },
  featureIconDesktop: {
    height: 32,
    width: 32,
    marginBottom: 4,
  },
  featureDescription: {},
  ratingTitle: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: px2dp(20),
  },
  ratingTitleText: {
    fontSize: 16,
    fontWeight: 'bold',
  },
  ratingFormContainer: {},
  ratingOption: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: px2dp(10),
  },
  ratingOptionLabel: {
    marginRight: px2dp(10),
  },
  ratingOptionInput: {
    borderWidth: px2dp(1),
    paddingLeft: px2dp(10),
    marginBottom: px2dp(5),
    marginTop: px2dp(5),
    flex: 1,
  },
});

export default MangaDetailScreen;

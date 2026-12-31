import React, { useEffect, useState } from 'react';
import {
  Platform,
  ScrollView,
  StyleSheet,
  TouchableOpacity,
  useWindowDimensions,
  View,
} from 'react-native';
import { useSnapshot } from 'valtio/react';
import { appStore } from '../store/appStore';
import {
  clearCache,
  getSettingReadDirection,
  px2dp,
  saveConfig,
  setScriptConversionMode,
  setThemeId,
  switchVolPaging,
  webViewRedirectTo,
} from '../utils';
import {
  SCRIPT_CONVERSION_OPTIONS,
  getScriptConversionLabel,
  resolveScriptConversionMode,
} from '../utils/chineseConverter';
import CookieManager from '../platform/cookies';
import { getDesktopBridge } from '../platform/desktopBridge';
import {MMKVStorage} from '../store/MKKVStorage';
import MyText from '../components/MyText';
import {Image} from 'expo-image';
import {StatusBar} from 'expo-status-bar';
import {
  ENUM_READ_DIRECTION,
  ENUM_ROW_DIRECTION,
  ENUM_SETTING_DIRECTION,
  Options,
  type ThemeDefinition,
} from '../constants/types';
import {THEMES, getThemeById} from '../constants/themes';
import OptionsContainer from '../components/OptionsContainer';
import MyModal from '../components/MyModal';
import {BACK_ICON} from '../constants/images';

interface SelectModalProps {
  selections: string[];
  confirmOperate: (value: string) => void;
  visible: boolean;
  close: () => void;
  initial: string;
  title: string;
}

const SelectModal: React.FC<SelectModalProps> = (props) => {
  const {visible, selections, confirmOperate, close, initial, title} = props;
  const [selected, setSelected] = useState<string>(initial);
  const {config} = useSnapshot(appStore);
  const theme = getThemeById(config.themeId);

  useEffect(() => {
    if (visible) {
      setSelected(initial);
    }
  }, [visible, initial]);

  const buttons = [
    {
      description: '确定',
      operation: () => {
        confirmOperate(selected);
      },
    },
    {
      description: '取消',
      operation: close,
    },
  ];

  const CustomCheckbox = (isSelected: boolean) => {
    return (
      <View
        style={
          isSelected
            ? [selectStyles.checked, {borderColor: theme.colors.primary}]
            : [selectStyles.unchecked, {borderColor: theme.colors.textSecondary}]
        }
      >
        {isSelected && (
          <View
            style={[selectStyles.innerCircle, {backgroundColor: theme.colors.primary}]}
          />
        )}
      </View>
    );
  };

  const selectionEle = (text: string) => {
    return (
      <TouchableOpacity
        key={text}
        onPress={() => {
          setSelected(text);
        }}
      >
        <View style={{flexDirection: 'row', alignItems: 'center', paddingVertical: px2dp(6)}}>
          {CustomCheckbox(selected === text)}
          <MyText style={{fontSize: 16, color: theme.colors.text}}>{text}</MyText>
        </View>
      </TouchableOpacity>
    );
  };

  return (
    <MyModal buttons={buttons} visible={visible} onRequestClose={close}>
      <MyText style={{fontSize: 18, fontWeight: '500', color: theme.colors.text}}>
        {title}
      </MyText>
      <View style={{height: px2dp(20)}} />
      {selections.map((selection) => selectionEle(selection))}
      <View style={{height: px2dp(20)}} />
    </MyModal>
  );
};

const selectStyles = StyleSheet.create({
  unchecked: {
    margin: 6,
    marginLeft: 0,
    width: 24,
    height: 24,
    borderRadius: 12,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checked: {
    margin: 6,
    marginLeft: 0,
    width: 24,
    height: 24,
    borderRadius: 12,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'transparent',
  },
  innerCircle: {
    width: 12,
    height: 12,
    borderRadius: 6,
  },
});

const ThemePickerModal: React.FC<{
  visible: boolean;
  activeTheme: ThemeDefinition;
  onClose: () => void;
}> = ({visible, activeTheme, onClose}) => {
  const [modeTab, setModeTab] = useState<'light' | 'dark'>(activeTheme.isDark ? 'dark' : 'light');
  const {height: windowHeight} = useWindowDimensions();
  const isWeb = Platform.OS === 'web';

  useEffect(() => {
    if (visible) {
      setModeTab(activeTheme.isDark ? 'dark' : 'light');
    }
  }, [visible, activeTheme.isDark]);

  const buttons = [
    {
      description: '完成',
      operation: onClose,
    },
  ];

  const lightThemes = THEMES.filter((item) => !item.isDark);
  const darkThemes = THEMES.filter((item) => item.isDark);
  const visibleThemes = modeTab === 'light' ? lightThemes : darkThemes;

  const renderThemeItem = (item: ThemeDefinition) => {
    const isActive = item.id === activeTheme.id;
    return (
      <TouchableOpacity
        key={item.id}
        onPress={() => setThemeId(item.id)}
        style={[
          themePickerStyles.itemCard,
          {
            backgroundColor: item.colors.card,
            borderColor: isActive ? activeTheme.colors.primary : item.colors.border,
            borderWidth: isActive ? 2 : 1,
          },
        ]}
      >
        <View style={themePickerStyles.swatchRow}>
          <View
            style={[
              themePickerStyles.swatch,
              {backgroundColor: item.colors.background, borderColor: item.colors.border},
            ]}
          />
          <View
            style={[
              themePickerStyles.swatch,
              {backgroundColor: item.colors.surface, borderColor: item.colors.border},
            ]}
          />
          <View
            style={[
              themePickerStyles.swatch,
              {backgroundColor: item.colors.primary, borderColor: item.colors.border},
            ]}
          />
        </View>
        <View style={themePickerStyles.itemInfo}>
          <View style={themePickerStyles.itemHeaderRow}>
            <MyText style={[themePickerStyles.itemName, {color: item.colors.text}]}>
              {item.name}
            </MyText>
            <View
              style={[
                themePickerStyles.modeBadge,
                {backgroundColor: item.colors.accentSoft},
              ]}
            >
              <MyText style={{fontSize: 10, color: item.colors.primary, fontWeight: '600'}}>
                {item.isDark ? '夜间' : '日间'}
              </MyText>
            </View>
          </View>
          <MyText style={[themePickerStyles.itemSub, {color: item.colors.textSecondary}]}>
            {item.subtitle}
          </MyText>
        </View>
        <View style={themePickerStyles.checkArea}>
          {isActive ? (
            <View
              style={[
                themePickerStyles.checkCircle,
                {backgroundColor: activeTheme.colors.primary},
              ]}
            >
              <MyText
                style={{
                  color: activeTheme.colors.primaryText,
                  fontSize: 12,
                  fontWeight: 'bold',
                }}
              >
                ✓
              </MyText>
            </View>
          ) : null}
        </View>
      </TouchableOpacity>
    );
  };

  return (
    <MyModal buttons={buttons} visible={visible} onRequestClose={onClose}>
      <MyText style={[themePickerStyles.title, {color: activeTheme.colors.text}]}>
        外观主题 ({THEMES.length})
      </MyText>
      <View
        style={[
          themePickerStyles.tabBar,
          {
            backgroundColor: activeTheme.colors.surface,
            borderColor: activeTheme.colors.border,
          },
        ]}
      >
        <TouchableOpacity
          onPress={() => setModeTab('light')}
          style={[
            themePickerStyles.tabBtn,
            modeTab === 'light' ? {backgroundColor: activeTheme.colors.primary} : null,
          ]}
        >
          <MyText
            style={[
              themePickerStyles.tabText,
              {
                color:
                  modeTab === 'light'
                    ? activeTheme.colors.primaryText
                    : activeTheme.colors.textSecondary,
              },
            ]}
          >
            日间 ({lightThemes.length})
          </MyText>
        </TouchableOpacity>
        <TouchableOpacity
          onPress={() => setModeTab('dark')}
          style={[
            themePickerStyles.tabBtn,
            modeTab === 'dark' ? {backgroundColor: activeTheme.colors.primary} : null,
          ]}
        >
          <MyText
            style={[
              themePickerStyles.tabText,
              {
                color:
                  modeTab === 'dark'
                    ? activeTheme.colors.primaryText
                    : activeTheme.colors.textSecondary,
              },
            ]}
          >
            夜间 ({darkThemes.length})
          </MyText>
        </TouchableOpacity>
      </View>
      <ScrollView
        style={[
          themePickerStyles.list,
          {maxHeight: isWeb ? Math.min(windowHeight * 0.55, 420) : px2dp(820)},
        ]}
        contentContainerStyle={themePickerStyles.listContent}
        showsVerticalScrollIndicator={false}
      >
        {visibleThemes.map(renderThemeItem)}
      </ScrollView>
    </MyModal>
  );
};

const isWebScale = Platform.OS === 'web';

const themePickerStyles = StyleSheet.create({
  title: {
    fontSize: 18,
    fontWeight: '600',
    marginBottom: isWebScale ? 12 : px2dp(14),
  },
  tabBar: {
    flexDirection: 'row',
    borderRadius: isWebScale ? 10 : px2dp(12),
    borderWidth: 1,
    padding: 4,
    marginBottom: 12,
  },
  tabBtn: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: isWebScale ? 8 : px2dp(10),
    borderRadius: 8,
  },
  tabText: {
    fontSize: 13,
    fontWeight: '700',
  },
  list: {
    maxHeight: 420,
  },
  listContent: {
    paddingBottom: 4,
  },
  itemCard: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: isWebScale ? 12 : px2dp(18),
    borderRadius: 10,
    marginBottom: 10,
  },
  swatchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginRight: 12,
  },
  swatch: {
    width: isWebScale ? 16 : px2dp(26),
    height: isWebScale ? 16 : px2dp(26),
    borderRadius: isWebScale ? 8 : px2dp(13),
    borderWidth: 1,
    marginRight: 3,
  },
  itemInfo: {
    flex: 1,
  },
  itemHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  itemName: {
    fontSize: 15,
    fontWeight: '600',
    marginRight: 8,
  },
  modeBadge: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 6,
  },
  itemSub: {
    fontSize: 12,
    marginTop: 3,
  },
  checkArea: {
    width: 32,
    alignItems: 'flex-end',
  },
  checkCircle: {
    width: 24,
    height: 24,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
});

const SettingScreen: React.FC<{navigation: any}> = ({navigation}) => {
  const {config} = useSnapshot(appStore);
  const theme = getThemeById(config.themeId);
  const scriptConversion = resolveScriptConversionMode(config.scriptConversion);
  const desktopBridge = getDesktopBridge();
  const isWeb = Platform.OS === 'web';

  const [selectorVisible, setSelectorVisible] = useState<boolean>(false);
  const [themeModalVisible, setThemeModalVisible] = useState<boolean>(false);
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);
  const [selectConfirmOperate, setSelectConfirmOperate] = useState<(text: string) => void>(
    () => () => {},
  );
  const [selections, setSelections] = useState<string[]>([]);
  const [selectInitial, setSelectInitial] = useState<string>('');
  const [selectTitle, setSelectTitle] = useState<string>('');

  useEffect(() => {
    if (desktopBridge) {
      desktopBridge.windowControls
        .isFullscreen()
        .then((val) => setIsFullscreen(val))
        .catch(() => {});
    }
  }, [desktopBridge]);

  const openDirectSelector = () => {
    setSelections(Object.values(ENUM_SETTING_DIRECTION));
    setSelectInitial(getSettingReadDirection());
    setSelectTitle('阅读方向');
    const handleSelectConfirm = (text: string) => {
      switch (text as ENUM_SETTING_DIRECTION) {
        case ENUM_SETTING_DIRECTION.L_TO_R:
          appStore.config.readDirection = ENUM_READ_DIRECTION.ROW;
          appStore.config.readRowDirection = ENUM_ROW_DIRECTION.L_TO_R;
          break;
        case ENUM_SETTING_DIRECTION.R_TO_L:
          appStore.config.readDirection = ENUM_READ_DIRECTION.ROW;
          appStore.config.readRowDirection = ENUM_ROW_DIRECTION.R_TO_L;
          break;
        case ENUM_SETTING_DIRECTION.T_TO_B:
          appStore.config.readDirection = ENUM_READ_DIRECTION.COL;
          break;
      }
      saveConfig();
      setSelectorVisible(false);
    };
    setSelectConfirmOperate(() => handleSelectConfirm);
    setSelectorVisible(true);
  };

  const openScriptConversionSelector = () => {
    setSelections(SCRIPT_CONVERSION_OPTIONS.map((item) => item.label));
    setSelectInitial(getScriptConversionLabel(scriptConversion));
    setSelectTitle('简繁转换');
    const handleSelectConfirm = (text: string) => {
      const matched = SCRIPT_CONVERSION_OPTIONS.find((item) => item.label === text);
      if (matched) {
        setScriptConversionMode(matched.value);
      }
      setSelectorVisible(false);
    };
    setSelectConfirmOperate(() => handleSelectConfirm);
    setSelectorVisible(true);
  };

  const resetCookies = () => {
    CookieManager.clearAll().then(() => {
      MMKVStorage.set('loginStatus', false);
      appStore.webViewUpdateFlag += 1;
      webViewRedirectTo('https://bbs.yamibo.com/home.php?mod=space&mobile=no');
      appStore.loggingStatus = false;
      appStore.webViewShow = true;
      appStore.webViewMode = 'login';
    });
  };

  const settingOptions: Options = [
    {
      description: '外观主题',
      info: `${theme.name} · ${theme.subtitle}`,
      operation: () => {
        setThemeModalVisible(true);
      },
    },
    {
      description: '简繁转换',
      info: getScriptConversionLabel(scriptConversion),
      operation: openScriptConversionSelector,
    },
    {
      description: '清除缓存',
      info: desktopBridge
        ? '清除桌面本地磁盘图片缓存与页面缓存'
        : '清除缓存的图片，图片加载错误时可尝试清除',
      operation: clearCache,
    },
    {
      description: '阅读方向',
      info: getSettingReadDirection(),
      operation: openDirectSelector,
    },
    ...(desktopBridge
      ? [
          {
            description: '桌面全屏模式',
            info: isFullscreen ? '已开启全屏 (按 F11 可切换)' : '窗口模式 (按 F11 可切换)',
            operation: () => {
              desktopBridge.windowControls
                .toggleFullscreen()
                .then((next) => setIsFullscreen(next))
                .catch(() => {});
            },
          },
        ]
      : [
          {
            description: '音量键翻页',
            info: config.volPaging ? '启用' : '关闭',
            operation: switchVolPaging,
          },
        ]),
    {
      description: '更新与支持',
      operation: () => {
        navigation.navigate('AboutScreen');
      },
    },
  ];

  return (
    <>
      <ScrollView style={[styles.container, {backgroundColor: theme.colors.background}]}>
        <View
          style={{
            height: isWeb ? 54 : px2dp(100),
            flexDirection: 'row',
            backgroundColor: theme.colors.surfaceAlt,
            borderBottomWidth: isWeb ? 1 : 0,
            borderBottomColor: theme.colors.divider,
            alignItems: 'center',
            justifyContent: 'center',
            position: 'relative',
          }}
        >
          <MyText style={{fontSize: 18, fontWeight: isWeb ? '700' : '400', color: theme.colors.text}}>
            设置
          </MyText>
          {!isWeb ? (
            <TouchableOpacity
              onPress={navigation.goBack}
              style={{height: px2dp(60), width: px2dp(60), position: 'absolute', left: px2dp(20)}}
            >
              <Image
                style={{height: px2dp(60), width: px2dp(60)}}
                tintColor={theme.colors.text}
                source={{uri: BACK_ICON}}
              />
            </TouchableOpacity>
          ) : null}
          <StatusBar style={theme.statusBarStyle} backgroundColor={theme.colors.surfaceAlt} />
        </View>
        <View style={isWeb ? styles.desktopContent : undefined}>
          <OptionsContainer options={settingOptions} />
          <View style={styles.button}>
            <TouchableOpacity
              activeOpacity={0.85}
              onPress={resetCookies}
              style={[styles.logoutButton, {backgroundColor: theme.colors.primary}]}
            >
              <MyText style={[styles.logoutButtonText, {color: theme.colors.primaryText}]}>
                退出登录
              </MyText>
            </TouchableOpacity>
          </View>
        </View>
      </ScrollView>
      <SelectModal
        close={() => {
          setSelectorVisible(false);
        }}
        confirmOperate={selectConfirmOperate}
        selections={selections}
        visible={selectorVisible}
        initial={selectInitial}
        title={selectTitle}
      />
      <ThemePickerModal
        visible={themeModalVisible}
        activeTheme={theme}
        onClose={() => {
          setThemeModalVisible(false);
        }}
      />
    </>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  desktopContent: {
    width: '100%',
    maxWidth: 820,
    alignSelf: 'center',
    paddingVertical: 16,
  },
  button: {
    marginTop: Platform.OS === 'web' ? 28 : px2dp(50),
    paddingLeft: 20,
    paddingRight: 20,
    marginBottom: 40,
  },
  logoutButton: {
    height: Platform.OS === 'web' ? 44 : px2dp(76),
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  logoutButtonText: {
    fontSize: 15,
    fontWeight: '700',
  },
});

export default SettingScreen;

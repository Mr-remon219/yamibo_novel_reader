import {proxy} from 'valtio'
import {MMKVGetJson, MMKVSetJson} from "./MKKVStorage";
import {
  ENUM_READ_DIRECTION,
  ENUM_ROW_DIRECTION,
  type FavoriteItem,
  type NovelReaderConfig,
  type NovelReadProgressEntry,
  type ScriptConversionMode,
  type ThemeId,
} from "../constants/types";
import {DEFAULT_THEME_ID, resolveThemeId} from "../constants/themes";
import {DEFAULT_SCRIPT_CONVERSION, resolveScriptConversionMode} from "../utils/chineseConverter";
import {normalizeFavoriteMetadata, sanitizePoisonedFavoriteAuthors} from "../utils/favoriteService";
import {storageReadProgress} from "../utils";

export const DEFAULT_NOVEL_READER_CONFIG: NovelReaderConfig = {
  fontSize: 18,
  lineHeight: 1.75,
  paragraphSpacing: 14,
  horizontalPadding: 22,
  firstLineIndent: true,
  readMode: 'scroll',
  authorOnly: true,
};

function loadConfig() {
  const defaultConfig = {
    readDirection: ENUM_READ_DIRECTION.ROW,
    readRowDirection: ENUM_ROW_DIRECTION.R_TO_L,
    volPaging: true,
    themeId: DEFAULT_THEME_ID as ThemeId,
    scriptConversion: DEFAULT_SCRIPT_CONVERSION as ScriptConversionMode,
    novelReader: {...DEFAULT_NOVEL_READER_CONFIG},
  };
  try {
    const persisted = MMKVGetJson('config');
    if (!persisted || typeof persisted !== 'object' || Array.isArray(persisted)) {
      MMKVSetJson('config', defaultConfig);
      return defaultConfig;
    }
    const merged = Object.assign({}, defaultConfig, persisted);
    merged.themeId = resolveThemeId(persisted.themeId);
    merged.scriptConversion = resolveScriptConversionMode(persisted.scriptConversion);
    merged.novelReader = Object.assign(
      {},
      DEFAULT_NOVEL_READER_CONFIG,
      persisted.novelReader && typeof persisted.novelReader === 'object'
        ? persisted.novelReader
        : {},
    );
    return merged;
  } catch (e) {
    MMKVSetJson('config', defaultConfig);
    return defaultConfig;
  }
}

function loadJsonObject<T extends Record<string, any>>(key: string, fallback: T): T {
  try {
    const parsed = MMKVGetJson(key);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return Object.assign({}, fallback, parsed);
    }
    MMKVSetJson(key, fallback);
    return fallback;
  } catch (e) {
    MMKVSetJson(key, fallback);
    return fallback;
  }
}

function loadJsonArray<T>(key: string): T[] {
  try {
    const parsed = MMKVGetJson(key);
    if (Array.isArray(parsed)) {
      return parsed;
    }
    MMKVSetJson(key, []);
    return [];
  } catch (e) {
    MMKVSetJson(key, []);
    return [];
  }
}

export const appStore = proxy({
  webViewShow: false,
  loggingStatus: false,
  webViewUrl: 'https://bbs.yamibo.com/home.php?mod=space&mobile=no',
  webViewMode: 'common', //'common','login','challenge','pic'
  webViewReady: false,
  webViewUpdateFlag: 1,
  webViewRequest: {} as Record<string, any>,
  webViewResult: {} as Record<string, any>,
  scriptRequest: {} as Record<string, any>,
  scriptResult: {} as Record<string, any>,
  reading: false,
  formHash: '',
  downloadProgress: {} as Record<string, any>,
  myInfo: {
    avatarUri: (() => {
      try {
        return MMKVGetJson('myAccountInfo').avatarUri
      } catch (e) {
        return ''
      }
    })(),
    nickName: (() => {
      try {
        return MMKVGetJson('myAccountInfo').nickName
      } catch (e) {
        return ''
      }
    })()
  },
  readingPage: 1,
  updateProps: {message: {info: "", url: "", version: ""}, title: "", visible: false},
  closeUpdateModal: () => {
    appStore.updateProps = {message: {info: "", url: "", version: ""}, title: "", visible: false}
  },
  showUpdateModal: (message, title) => {
    appStore.updateProps = {message: message, title: title, visible: true}
  },
  urlRequestCache: {} as Record<string, string>,
  config: loadConfig(),
  readProgress: loadJsonObject<Record<string, number>>('readProgress', {}),
  novelReadProgress: loadJsonObject<Record<string, NovelReadProgressEntry>>('novelReadProgress', {}),
  favorites: (() => {
    const loaded = loadJsonArray<FavoriteItem>('favorites');
    let changed = false;
    const normalized = loaded.map((item) => {
      if (!item || typeof item !== 'object') return item;
      const next = normalizeFavoriteMetadata(item);
      if (next !== item) changed = true;
      return next;
    });
    const sanitized = sanitizePoisonedFavoriteAuthors(normalized);
    if (changed || sanitized.changed) {
      MMKVSetJson('favorites', sanitized.items);
    }
    return sanitized.items;
  })(),
  deletedFavoriteIds: loadJsonObject<Record<string, number>>('deletedFavoriteIds', {}),
  favoritesSyncStatus: {
    syncing: false,
    lastSyncedAt: 0,
    error: '',
  },
})

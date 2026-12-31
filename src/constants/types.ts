export enum ENUM_READ_DIRECTION {
  COL = 0,
  ROW = 1
}

export enum ENUM_ROW_DIRECTION {
  R_TO_L = 0,
  L_TO_R = 1
}

export enum ENUM_SETTING_DIRECTION {
  R_TO_L = '从右至左',
  L_TO_R = '从左至右',
  T_TO_B = '从上至下'
}

export interface Option {
  description: string;
  info?: string;
  operation?: () => void;
  switch?: boolean;
}

export type Options = Option[]

export type NovelForumId = '55' | '49' | '60';
export type NovelForumSort = 'lastpost' | 'dateline' | 'replies' | 'views' | 'digest';

export interface NovelTypeCategory {
  id: string; // '' for 全部
  name: string;
  count?: number;
}

export interface NovelThreadSummary {
  id: string;
  fid: string;
  title: string;
  typeId?: string;
  typeName?: string;
  author: string; // uid
  authorName: string;
  publishDate: string;
  lastPostDate: string;
  lastPoster?: string;
  replies: number;
  views: number;
  isDigest?: boolean;
}

export interface ParsedNovelForumPage {
  fid: string;
  threads: NovelThreadSummary[];
  typeCategories: NovelTypeCategory[];
  currentPage: number;
  maxPage: number;
  hasNextPage: boolean;
}

export type NovelBlock =
  | { type: 'heading'; text: string }
  | { type: 'paragraph'; text: string; continued?: boolean }
  | { type: 'quote'; text: string; continued?: boolean }
  | { type: 'spoiler'; text: string }
  | { type: 'image'; url: string }
  | { type: 'divider'; label?: string };

export interface NovelPost {
  pid: string;
  floorLabel: string; // e.g. '1#' / '沙发' / '2#'
  authorId: string;
  authorName: string;
  postDate: string;
  chapterTitle?: string;
  isOp?: boolean;
  blocks: NovelBlock[];
}

export interface NovelTocEntry {
  id: string;
  title: string;
  pid?: string;
  page?: number;
  floorLabel?: string;
  floorNumber?: number;
  targetUrl?: string;
  isAuthorOnlyUrl?: boolean;
  source: 'link' | 'text' | 'op-floor';
}

export interface NovelPagedSlice {
  sliceIndex: number;
  postPid: string;
  postPids?: string[];
  floorLabel: string;
  authorName: string;
  postDate: string;
  chapterTitle?: string;
  blocks: NovelBlock[];
  charCount: number;
}

export interface ParsedNovelThreadPage {
  tid: string;
  title: string;
  fid?: string;
  sectionName?: string;
  authorId: string;
  authorName: string;
  currentPage: number;
  maxPage: number;
  posts: NovelPost[];
  tocEntries?: NovelTocEntry[];
  opFloorEntries?: NovelTocEntry[];
  accessDeniedReason?: string;
}

export type NovelReadMode = 'scroll' | 'paged';
export type ScriptConversionMode = 'off' | 't2s' | 's2t';
export type MangaFitMode = 'width' | 'height' | 'original';

export interface NovelReaderConfig {
  fontSize: number;          // 14..28, default 18
  lineHeight: number;        // 1.4..2.2, default 1.75
  paragraphSpacing: number;  // 8..28, default 14
  horizontalPadding: number; // 16..36, default 22
  firstLineIndent: boolean;  // default true
  readMode: NovelReadMode;   // default 'scroll'
  authorOnly: boolean;       // default true
  desktopMaxWidth?: number;      // 560..1040, default 760
  desktopTwoPage?: boolean;      // default false
  mangaFitMode?: MangaFitMode;   // default 'width'
  mangaDoublePage?: boolean;     // default false
}

export interface NovelReadProgressEntry {
  tid: string;
  page: number;
  authorOnly: boolean;
  scrollRatio: number;    // 0..1 within current thread page
  pagedSliceIndex: number;
  chapterTitle?: string;
  title?: string;
  authorName?: string;
  lastSeenAuthorPid?: string;
  lastSeenAuthorPostDate?: string;
  lastSeenAuthorPostTime?: number;
  lastSeenMaxPage?: number;
  updatedAt: number;
}

export type FavoriteContentType = 'novel' | 'manga' | 'other';
export type FavoriteReadStatus = 'unread' | 'reading' | 'finished';
export type FavoriteCategory =
  | '已完结'
  | '连载中'
  | '译文'
  | '原创'
  | '同人'
  | '短篇'
  | '中长篇';
export type FavoriteSortOrder =
  | 'addedDesc'
  | 'authorUpdatedDesc'
  | 'recentRead'
  | 'titleAsc'
  | 'authorAsc';

export interface FavoriteItem {
  id: string; // tid
  favId?: string;
  title: string;
  author: string; // uid (may be '' for remote items lacking uid)
  authorName: string;
  fid?: string;
  sectionName?: string;
  contentType: FavoriteContentType;
  tags: string[];
  customTags?: string[];
  addedAt: number;
  addedDateText?: string;
  lastReadAt?: number;
  readStatus: FavoriteReadStatus;
  lastReadSummary?: string;
  lastReadAuthorPostPid?: string;
  lastReadAuthorPostDate?: string;
  lastReadAuthorPostTime?: number;
  lastReadMaxPage?: number;
  latestAuthorPostPid?: string;
  latestAuthorPostDate?: string;
  latestAuthorPostTime?: number;
  lastPoster?: string;
  hasAuthorUpdate?: boolean;
  lastUpdateCheckedAt?: number;
  source: 'remote' | 'local' | 'synced';
}

export interface FavoriteFilterState {
  keyword: string;
  contentType: 'all' | FavoriteContentType;
  fid: string; // 'all' | '55' | '49' | '60' | '30' | '37'
  readStatus: 'all' | FavoriteReadStatus;
  category?: 'all' | FavoriteCategory;
  updatedOnly?: boolean;
  tag: string; // 'all' | tag name
  sortOrder: FavoriteSortOrder;
}

export type ThemeId =
  | 'yamibo-classic'
  | 'sepia-paper'
  | 'mint-eyecare'
  | 'sakura-mist'
  | 'rose-blossom'
  | 'lavender-milk'
  | 'mist-blue'
  | 'midnight-slate'
  | 'oled-pure'
  | 'sakura-night'
  | 'forest-night'
  | 'warm-charcoal'
  | 'twilight-violet';

export interface ThemeColors {
  background: string;
  surface: string;
  surfaceAlt: string;
  card: string;
  cardAlt: string;
  primary: string;
  primaryText: string;
  text: string;
  textSecondary: string;
  border: string;
  divider: string;
  accentSoft: string;
  badgeBg: string;
  badgeText: string;
  readerBg: string;
  readerText: string;
  readerTextMuted: string;
  danger: string;
  success: string;
}

export interface ThemeDefinition {
  id: ThemeId;
  name: string;
  subtitle: string;
  isDark: boolean;
  statusBarStyle: 'dark' | 'light';
  colors: ThemeColors;
}

export interface JsonStorageAdapter {
  getString: (key: string) => string | undefined;
  set: (key: string, value: string | boolean | number) => void;
}

export interface NovelReaderParams {
  tid: string;
  title?: string;
  authorId?: string;
  authorName?: string;
  fid?: string;
}

export interface HomeScreenParams {
  routeMode?: 'normal' | 'search';
  keyWord?: string;
}

export type MainTabsParamList = {
  NovelHome: undefined;
  Favorites: undefined;
};

export type AppStackParamList = {
  MainTabs: { screen?: keyof MainTabsParamList } | undefined;
  HomeScreen: HomeScreenParams | undefined;
  NovelReader: NovelReaderParams;
  Favorites: undefined;
  MangaDetailLoading: { id: string };
  MangaDetail: { id: string; author: string; authorName: string; title: string; date: string };
  MangaReader: { imageList: string[]; id: string };
  MangaNativeWebview: { id: string };
  Menu: { id: string };
  ThreadNativeWebview: { url: string };
  Comment: { id: string };
};

import type {
  JsonStorageAdapter,
  ThemeColors,
  ThemeDefinition,
  ThemeId,
} from './types';

export const DEFAULT_THEME_ID: ThemeId = 'yamibo-classic';

export const THEMES: ThemeDefinition[] = [
  {
    id: 'yamibo-classic',
    name: '百合经典',
    subtitle: '暖黄纸感 · 默认风格',
    isDark: false,
    statusBarStyle: 'dark',
    colors: {
      background: '#f8f8e0',
      surface: '#FFEDBB',
      surfaceAlt: '#ffe6b7',
      card: '#FFFDF2',
      cardAlt: '#FFEDBB',
      primary: '#551200',
      primaryText: '#FFFFFF',
      text: '#2B1B17',
      textSecondary: '#5D4B44',
      border: '#D4BE8A',
      divider: '#E2D2A8',
      accentSoft: '#F5DFAA',
      badgeBg: '#551200',
      badgeText: '#FFFFFF',
      readerBg: '#F9F5E3',
      readerText: '#2B1B17',
      readerTextMuted: '#6A564E',
      danger: '#B3261E',
      success: '#1E6B3A',
    },
  },
  {
    id: 'sepia-paper',
    name: '羊皮纸',
    subtitle: '护眼暖棕 · 复古书页',
    isDark: false,
    statusBarStyle: 'dark',
    colors: {
      background: '#F4ECD8',
      surface: '#EAE0C8',
      surfaceAlt: '#E0D2B2',
      card: '#FAF4E6',
      cardAlt: '#EFE5CE',
      primary: '#6D4C3D',
      primaryText: '#FFFFFF',
      text: '#3B2F2F',
      textSecondary: '#66554D',
      border: '#CBBBA0',
      divider: '#DCD0B8',
      accentSoft: '#E3D5B8',
      badgeBg: '#6D4C3D',
      badgeText: '#FFFFFF',
      readerBg: '#F4ECD8',
      readerText: '#3B2F2F',
      readerTextMuted: '#6E5E55',
      danger: '#A93226',
      success: '#2E6B42',
    },
  },
  {
    id: 'mint-eyecare',
    name: '豆沙绿',
    subtitle: '舒缓护眼 · 久读不累',
    isDark: false,
    statusBarStyle: 'dark',
    colors: {
      background: '#E5F1E5',
      surface: '#D3E6D3',
      surfaceAlt: '#C5DEC5',
      card: '#F0F7F0',
      cardAlt: '#DCECDC',
      primary: '#1F5E3B',
      primaryText: '#FFFFFF',
      text: '#1A2E22',
      textSecondary: '#3E5B49',
      border: '#A9C9AA',
      divider: '#C4DEC5',
      accentSoft: '#CBE2CC',
      badgeBg: '#1F5E3B',
      badgeText: '#FFFFFF',
      readerBg: '#DCECD9',
      readerText: '#1A2E22',
      readerTextMuted: '#466451',
      danger: '#B3261E',
      success: '#1F5E3B',
    },
  },
  {
    id: 'sakura-mist',
    name: '浅樱',
    subtitle: '柔粉雅致 · 轻柔阅读',
    isDark: false,
    statusBarStyle: 'dark',
    colors: {
      background: '#FDF2F4',
      surface: '#F9E0E6',
      surfaceAlt: '#F4CED7',
      card: '#FFF9FA',
      cardAlt: '#FCEBEF',
      primary: '#9E2A4B',
      primaryText: '#FFFFFF',
      text: '#331B22',
      textSecondary: '#694651',
      border: '#E5B8C4',
      divider: '#F0D1D9',
      accentSoft: '#F6D6DE',
      badgeBg: '#9E2A4B',
      badgeText: '#FFFFFF',
      readerBg: '#FDF5F7',
      readerText: '#331B22',
      readerTextMuted: '#734F5A',
      danger: '#B3261E',
      success: '#246A43',
    },
  },
  {
    id: 'rose-blossom',
    name: '绯樱粉',
    subtitle: '甜美玫瑰 · 浪漫粉调',
    isDark: false,
    statusBarStyle: 'dark',
    colors: {
      background: '#FCE8EF',
      surface: '#F8D2DF',
      surfaceAlt: '#F2BDCE',
      card: '#FFF5F8',
      cardAlt: '#FBE1EA',
      primary: '#9B104E',
      primaryText: '#FFFFFF',
      text: '#381022',
      textSecondary: '#6F314C',
      border: '#DF9AB3',
      divider: '#ECB7C9',
      accentSoft: '#F5C9D8',
      badgeBg: '#9B104E',
      badgeText: '#FFFFFF',
      readerBg: '#FDF0F4',
      readerText: '#381022',
      readerTextMuted: '#743650',
      danger: '#A91E22',
      success: '#1E663D',
    },
  },
  {
    id: 'lavender-milk',
    name: '暮紫',
    subtitle: '淡紫奶雾 · 温柔清新',
    isDark: false,
    statusBarStyle: 'dark',
    colors: {
      background: '#F2EEF9',
      surface: '#E4DDF3',
      surfaceAlt: '#D6CBEB',
      card: '#FAF8FD',
      cardAlt: '#ECE6F6',
      primary: '#59368F',
      primaryText: '#FFFFFF',
      text: '#241A36',
      textSecondary: '#544470',
      border: '#C2B4DC',
      divider: '#D8CEE9',
      accentSoft: '#DFD4F0',
      badgeBg: '#59368F',
      badgeText: '#FFFFFF',
      readerBg: '#F5F2FA',
      readerText: '#241A36',
      readerTextMuted: '#584874',
      danger: '#AD2424',
      success: '#1D6942',
    },
  },
  {
    id: 'mist-blue',
    name: '晴空',
    subtitle: '淡蓝清爽 · 通透明亮',
    isDark: false,
    statusBarStyle: 'dark',
    colors: {
      background: '#EEF4F9',
      surface: '#DCE8F2',
      surfaceAlt: '#CEE0EE',
      card: '#F7FAFD',
      cardAlt: '#E5EFF7',
      primary: '#1E5288',
      primaryText: '#FFFFFF',
      text: '#1A2736',
      textSecondary: '#465B70',
      border: '#B8CDE0',
      divider: '#CFDFF0',
      accentSoft: '#D1E2F0',
      badgeBg: '#1E5288',
      badgeText: '#FFFFFF',
      readerBg: '#F0F5FA',
      readerText: '#1A2736',
      readerTextMuted: '#4F657A',
      danger: '#B3261E',
      success: '#1D6A4A',
    },
  },
  {
    id: 'midnight-slate',
    name: '静夜',
    subtitle: '深蓝灰调 · 夜间舒适',
    isDark: true,
    statusBarStyle: 'light',
    colors: {
      background: '#121822',
      surface: '#1C2533',
      surfaceAlt: '#243042',
      card: '#18202C',
      cardAlt: '#1F2A3A',
      primary: '#6BB3FF',
      primaryText: '#0B1522',
      text: '#E6ECF5',
      textSecondary: '#A4B3C7',
      border: '#324259',
      divider: '#273447',
      accentSoft: '#25354A',
      badgeBg: '#6BB3FF',
      badgeText: '#0B1522',
      readerBg: '#121822',
      readerText: '#D5DFEC',
      readerTextMuted: '#8FA2BA',
      danger: '#FF7B72',
      success: '#56D364',
    },
  },
  {
    id: 'oled-pure',
    name: '极夜',
    subtitle: '纯黑 OLED · 极致省电',
    isDark: true,
    statusBarStyle: 'light',
    colors: {
      background: '#000000',
      surface: '#121212',
      surfaceAlt: '#1C1C1C',
      card: '#0E0E0E',
      cardAlt: '#161616',
      primary: '#FF8A65',
      primaryText: '#1A0B06',
      text: '#E5E5E5',
      textSecondary: '#A6A6A6',
      border: '#2E2E2E',
      divider: '#222222',
      accentSoft: '#261814',
      badgeBg: '#FF8A65',
      badgeText: '#1A0B06',
      readerBg: '#000000',
      readerText: '#CFCFCF',
      readerTextMuted: '#8C8C8C',
      danger: '#FF6B6B',
      success: '#66BB6A',
    },
  },
  {
    id: 'sakura-night',
    name: '樱夜',
    subtitle: '深莓玫瑰 · 柔粉暗夜',
    isDark: true,
    statusBarStyle: 'light',
    colors: {
      background: '#1E1319',
      surface: '#2A1B23',
      surfaceAlt: '#35222C',
      card: '#25171F',
      cardAlt: '#301E28',
      primary: '#FF8FB1',
      primaryText: '#2A0B16',
      text: '#F5E5EC',
      textSecondary: '#CBA7B7',
      border: '#4F3342',
      divider: '#3D2733',
      accentSoft: '#3B212E',
      badgeBg: '#FF8FB1',
      badgeText: '#2A0B16',
      readerBg: '#1D1218',
      readerText: '#EBD9E2',
      readerTextMuted: '#BE99AA',
      danger: '#FF8A80',
      success: '#76D29B',
    },
  },
  {
    id: 'forest-night',
    name: '松烟',
    subtitle: '墨绿深林 · 护眼低眩',
    isDark: true,
    statusBarStyle: 'light',
    colors: {
      background: '#111A15',
      surface: '#19261F',
      surfaceAlt: '#213229',
      card: '#16211B',
      cardAlt: '#1E2D24',
      primary: '#7FD49E',
      primaryText: '#0C2014',
      text: '#E3EFE7',
      textSecondary: '#9DBAA7',
      border: '#314A3B',
      divider: '#25392D',
      accentSoft: '#1F3528',
      badgeBg: '#7FD49E',
      badgeText: '#0C2014',
      readerBg: '#111A15',
      readerText: '#D6E6DC',
      readerTextMuted: '#94B19E',
      danger: '#FF8A80',
      success: '#7FD49E',
    },
  },
  {
    id: 'warm-charcoal',
    name: '暖炭',
    subtitle: '琥珀棕灰 · 睡前阅读',
    isDark: true,
    statusBarStyle: 'light',
    colors: {
      background: '#1A1614',
      surface: '#26201C',
      surfaceAlt: '#312924',
      card: '#221C19',
      cardAlt: '#2B2420',
      primary: '#F0B070',
      primaryText: '#241406',
      text: '#EFE6DF',
      textSecondary: '#BFAEA2',
      border: '#4A3D35',
      divider: '#392F29',
      accentSoft: '#3A2C21',
      badgeBg: '#F0B070',
      badgeText: '#241406',
      readerBg: '#191513',
      readerText: '#E2D7CE',
      readerTextMuted: '#B2A092',
      danger: '#FF8A80',
      success: '#7ED092',
    },
  },
  {
    id: 'twilight-violet',
    name: '紫夜',
    subtitle: '靛紫星夜 · 静谧深邃',
    isDark: true,
    statusBarStyle: 'light',
    colors: {
      background: '#151424',
      surface: '#1F1D33',
      surfaceAlt: '#292742',
      card: '#1B1A2D',
      cardAlt: '#24223B',
      primary: '#B49CFF',
      primaryText: '#181130',
      text: '#E9E6F7',
      textSecondary: '#AFA8CC',
      border: '#3E3A5E',
      divider: '#302D4B',
      accentSoft: '#2C274C',
      badgeBg: '#B49CFF',
      badgeText: '#181130',
      readerBg: '#151424',
      readerText: '#DDD9EF',
      readerTextMuted: '#A49DC2',
      danger: '#FF8A8A',
      success: '#75D69E',
    },
  },
];

export const THEME_MAP: Record<ThemeId, ThemeDefinition> = THEMES.reduce(
  (acc, theme) => {
    acc[theme.id] = theme;
    return acc;
  },
  {} as Record<ThemeId, ThemeDefinition>,
);

export function resolveThemeId(id?: string): ThemeId {
  if (id && Object.prototype.hasOwnProperty.call(THEME_MAP, id)) {
    return id as ThemeId;
  }
  return DEFAULT_THEME_ID;
}

export function getThemeById(id?: string): ThemeDefinition {
  return THEME_MAP[resolveThemeId(id)];
}

export function loadThemeId(storage: JsonStorageAdapter): ThemeId {
  try {
    const rawConfig = storage.getString('config');
    if (rawConfig) {
      const parsed = JSON.parse(rawConfig);
      if (parsed && typeof parsed === 'object' && typeof parsed.themeId === 'string') {
        return resolveThemeId(parsed.themeId);
      }
    }
    const direct = storage.getString('themeId');
    if (direct) {
      return resolveThemeId(direct);
    }
  } catch {
    // Fallback to default theme when persisted value is invalid
  }
  return DEFAULT_THEME_ID;
}

export function persistThemeId(storage: JsonStorageAdapter, themeId: ThemeId): ThemeId {
  const resolved = resolveThemeId(themeId);
  let nextConfig: Record<string, unknown> = {};
  try {
    const rawConfig = storage.getString('config');
    if (rawConfig) {
      const parsed = JSON.parse(rawConfig);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        nextConfig = parsed as Record<string, unknown>;
      }
    }
  } catch {
    nextConfig = {};
  }
  nextConfig.themeId = resolved;
  storage.set('config', JSON.stringify(nextConfig));
  return resolved;
}

function parseHexToRgb(hex: string): [number, number, number] {
  const cleaned = hex.trim().replace(/^#/, '');
  if (cleaned.length === 3) {
    const r = parseInt(cleaned[0] + cleaned[0], 16);
    const g = parseInt(cleaned[1] + cleaned[1], 16);
    const b = parseInt(cleaned[2] + cleaned[2], 16);
    return [r, g, b];
  }
  if (cleaned.length === 6) {
    const r = parseInt(cleaned.slice(0, 2), 16);
    const g = parseInt(cleaned.slice(2, 4), 16);
    const b = parseInt(cleaned.slice(4, 6), 16);
    return [r, g, b];
  }
  throw new Error(`Invalid hex color: ${hex}`);
}

function relativeLuminance(hex: string): number {
  const [r8, g8, b8] = parseHexToRgb(hex);
  const toLinear = (v: number): number => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * toLinear(r8) + 0.7152 * toLinear(g8) + 0.0722 * toLinear(b8);
}

export function getContrastRatio(hexA: string, hexB: string): number {
  const lumA = relativeLuminance(hexA);
  const lumB = relativeLuminance(hexB);
  const lighter = Math.max(lumA, lumB);
  const darker = Math.min(lumA, lumB);
  return (lighter + 0.05) / (darker + 0.05);
}

export type ThemeContrastPair = [keyof ThemeColors, keyof ThemeColors];

export const REQUIRED_CONTRAST_PAIRS: ThemeContrastPair[] = [
  ['text', 'background'],
  ['text', 'surface'],
  ['text', 'surfaceAlt'],
  ['text', 'card'],
  ['text', 'cardAlt'],
  ['readerText', 'readerBg'],
  ['primaryText', 'primary'],
  ['badgeText', 'badgeBg'],
];

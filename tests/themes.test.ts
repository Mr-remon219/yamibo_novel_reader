import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_THEME_ID,
  REQUIRED_CONTRAST_PAIRS,
  THEME_MAP,
  THEMES,
  getContrastRatio,
  getThemeById,
  loadThemeId,
  persistThemeId,
  resolveThemeId,
} from '../src/constants/themes';
import type { JsonStorageAdapter, ThemeColors, ThemeId } from '../src/constants/types';

const EXPECTED_TOKEN_KEYS: Array<keyof ThemeColors> = [
  'background',
  'surface',
  'surfaceAlt',
  'card',
  'cardAlt',
  'primary',
  'primaryText',
  'text',
  'textSecondary',
  'border',
  'divider',
  'accentSoft',
  'badgeBg',
  'badgeText',
  'readerBg',
  'readerText',
  'readerTextMuted',
  'danger',
  'success',
];

const HEX_COLOR_RE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;

function createMemoryStorage(initial: Record<string, string> = {}): JsonStorageAdapter {
  const store = new Map<string, string>(Object.entries(initial));
  return {
    getString(key: string): string | undefined {
      return store.get(key);
    },
    set(key: string, value: string | boolean | number): void {
      store.set(key, String(value));
    },
  };
}

describe('themes - registry, tokens & WCAG contrast', () => {
  it('defines 13 unique themes (7 light, 6 dark) with all 19 valid hex color tokens', () => {
    assert.equal(THEMES.length, 13);
    const ids = new Set(THEMES.map((t) => t.id));
    assert.equal(ids.size, 13);

    const expectedIds: ThemeId[] = [
      'yamibo-classic',
      'sepia-paper',
      'mint-eyecare',
      'sakura-mist',
      'rose-blossom',
      'lavender-milk',
      'mist-blue',
      'midnight-slate',
      'oled-pure',
      'sakura-night',
      'forest-night',
      'warm-charcoal',
      'twilight-violet',
    ];
    for (const id of expectedIds) {
      assert.ok(ids.has(id), `Missing theme ${id}`);
      assert.equal(THEME_MAP[id].id, id);
    }

    assert.equal(THEMES.filter((t) => !t.isDark).length, 7);
    assert.equal(THEMES.filter((t) => t.isDark).length, 6);

    for (const theme of THEMES) {
      assert.ok(theme.name.trim().length > 0);
      assert.ok(theme.subtitle.trim().length > 0);
      const keys = Object.keys(theme.colors) as Array<keyof ThemeColors>;
      assert.equal(keys.length, 19, `${theme.id} should have 19 color tokens`);
      for (const token of EXPECTED_TOKEN_KEYS) {
        const val = theme.colors[token];
        assert.match(val, HEX_COLOR_RE, `${theme.id}.${token} (${val}) must be valid hex`);
      }
    }
  });

  it('meets WCAG AA (>= 4.5:1) contrast for all REQUIRED_CONTRAST_PAIRS across all 13 themes', () => {
    assert.ok(REQUIRED_CONTRAST_PAIRS.length >= 8);
    for (const theme of THEMES) {
      for (const [fgKey, bgKey] of REQUIRED_CONTRAST_PAIRS) {
        const ratio = getContrastRatio(theme.colors[fgKey], theme.colors[bgKey]);
        assert.ok(
          ratio >= 4.5,
          `${theme.id} (${fgKey} on ${bgKey}) contrast ratio ${ratio.toFixed(2)} is below 4.5:1`,
        );
      }
    }
  });
});

describe('themes - resolution & MMKV storage persistence', () => {
  it('resolves valid and invalid theme IDs safely', () => {
    assert.equal(resolveThemeId(undefined), DEFAULT_THEME_ID);
    assert.equal(resolveThemeId('non-existent-theme'), DEFAULT_THEME_ID);
    assert.equal(resolveThemeId('midnight-slate'), 'midnight-slate');

    assert.equal(getThemeById('invalid').id, DEFAULT_THEME_ID);
    assert.equal(getThemeById('oled-pure').isDark, true);
    assert.equal(getThemeById('oled-pure').statusBarStyle, 'light');
  });

  it('persists and loads themeId round-trip while preserving unrelated config and falling back on invalid values', () => {
    const storage = createMemoryStorage({
      config: JSON.stringify({ volPaging: true, themeId: 'sepia-paper' }),
    });
    assert.equal(loadThemeId(storage), 'sepia-paper');

    const saved = persistThemeId(storage, 'midnight-slate');
    assert.equal(saved, 'midnight-slate');
    assert.equal(loadThemeId(storage), 'midnight-slate');

    const rawConfig = JSON.parse(storage.getString('config') || '{}');
    assert.equal(rawConfig.volPaging, true);
    assert.equal(rawConfig.themeId, 'midnight-slate');

    // Invalid JSON or unknown themeId falls back to default
    const corruptStorage = createMemoryStorage({ config: '{not-json' });
    assert.equal(loadThemeId(corruptStorage), DEFAULT_THEME_ID);

    const unknownThemeStorage = createMemoryStorage({
      config: JSON.stringify({ themeId: 'deleted-theme' }),
    });
    assert.equal(loadThemeId(unknownThemeStorage), DEFAULT_THEME_ID);

    assert.equal(loadThemeId(createMemoryStorage({ config: 'null' })), DEFAULT_THEME_ID);
    assert.equal(loadThemeId(createMemoryStorage({ config: '[]' })), DEFAULT_THEME_ID);
    assert.equal(loadThemeId(createMemoryStorage({ config: '{"themeId":"__proto__"}' })), DEFAULT_THEME_ID);
  });

  it('meets WCAG AA (>= 4.5:1) contrast for all extended UI component token pairs', () => {
    const extendedPairs: Array<[keyof ThemeColors, keyof ThemeColors]> = [
      ['textSecondary', 'background'],
      ['textSecondary', 'surface'],
      ['textSecondary', 'surfaceAlt'],
      ['textSecondary', 'card'],
      ['textSecondary', 'cardAlt'],
      ['readerTextMuted', 'readerBg'],
      ['readerTextMuted', 'surface'],
      ['danger', 'background'],
      ['danger', 'surface'],
      ['danger', 'card'],
      ['success', 'background'],
      ['success', 'card'],
      ['primary', 'background'],
      ['primary', 'surface'],
      ['primary', 'surfaceAlt'],
      ['primary', 'card'],
      ['primary', 'cardAlt'],
      ['primary', 'accentSoft'],
      ['primaryText', 'success'],
      ['text', 'accentSoft'],
    ];
    for (const theme of THEMES) {
      for (const [fg, bg] of extendedPairs) {
        const ratio = getContrastRatio(theme.colors[fg], theme.colors[bg]);
        assert.ok(
          ratio >= 4.5,
          `${theme.id} (${fg} on ${bg}) contrast ratio ${ratio.toFixed(2)} is below 4.5:1`,
        );
      }
    }
  });
});

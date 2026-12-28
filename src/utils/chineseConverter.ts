import { Converter } from 'opencc-js';
import type {
  NovelBlock,
  NovelPost,
  NovelTocEntry,
  ScriptConversionMode,
} from '../constants/types';

export const DEFAULT_SCRIPT_CONVERSION: ScriptConversionMode = 'off';

export interface ScriptConversionOption {
  value: ScriptConversionMode;
  label: string;
  shortLabel: string;
  description: string;
}

export const SCRIPT_CONVERSION_OPTIONS: ScriptConversionOption[] = [
  {
    value: 'off',
    label: '原文（不转换）',
    shortLabel: '原文',
    description: '保持帖子原始简繁体',
  },
  {
    value: 't2s',
    label: '繁转简',
    shortLabel: '繁→简',
    description: '将繁体中文转换为简体中文',
  },
  {
    value: 's2t',
    label: '简转繁',
    shortLabel: '简→繁',
    description: '将简体中文转换为繁体中文',
  },
];

type ConverterFn = (text: string) => string;

let cachedT2S: ConverterFn | null = null;
let cachedS2T: ConverterFn | null = null;

function getConverter(mode: 't2s' | 's2t'): ConverterFn {
  if (mode === 't2s') {
    if (!cachedT2S) {
      // 'tw' -> 'cn' accurately handles 著->着 (while preserving 著作), 裏/裡->里, 臺->台, 爲/為->为, and keeps 妳
      cachedT2S = Converter({ from: 'tw', to: 'cn' });
    }
    return cachedT2S;
  }
  if (!cachedS2T) {
    cachedS2T = Converter({ from: 'cn', to: 'tw' });
  }
  return cachedS2T;
}

export function resolveScriptConversionMode(value: unknown): ScriptConversionMode {
  if (value === 't2s' || value === 's2t' || value === 'off') {
    return value;
  }
  return DEFAULT_SCRIPT_CONVERSION;
}

export function getNextScriptConversionMode(
  mode: ScriptConversionMode,
): ScriptConversionMode {
  if (mode === 'off') return 't2s';
  if (mode === 't2s') return 's2t';
  return 'off';
}

export function getScriptConversionOption(
  mode: ScriptConversionMode,
): ScriptConversionOption {
  const resolved = resolveScriptConversionMode(mode);
  return (
    SCRIPT_CONVERSION_OPTIONS.find((item) => item.value === resolved) ||
    SCRIPT_CONVERSION_OPTIONS[0]
  );
}

export function getScriptConversionLabel(mode: ScriptConversionMode): string {
  return getScriptConversionOption(mode).label;
}

export function convertChinese(
  text: string,
  mode: ScriptConversionMode,
): string {
  if (!text) return text;
  const resolved = resolveScriptConversionMode(mode);
  if (resolved === 'off') return text;
  return getConverter(resolved)(text);
}

export function convertNovelBlock(
  block: NovelBlock,
  mode: ScriptConversionMode,
): NovelBlock {
  const resolved = resolveScriptConversionMode(mode);
  if (resolved === 'off' || block.type === 'image' || block.type === 'divider') {
    return block;
  }
  return {
    ...block,
    text: convertChinese(block.text, resolved),
  };
}

export function convertNovelPost(
  post: NovelPost,
  mode: ScriptConversionMode,
): NovelPost {
  const resolved = resolveScriptConversionMode(mode);
  if (resolved === 'off') {
    return post;
  }
  return {
    ...post,
    floorLabel: convertChinese(post.floorLabel, resolved),
    authorName: convertChinese(post.authorName, resolved),
    chapterTitle: post.chapterTitle
      ? convertChinese(post.chapterTitle, resolved)
      : post.chapterTitle,
    blocks: post.blocks.map((block) => convertNovelBlock(block, resolved)),
  };
}

export function convertNovelTocEntries(
  entries: NovelTocEntry[],
  mode: ScriptConversionMode,
): NovelTocEntry[] {
  const resolved = resolveScriptConversionMode(mode);
  if (resolved === 'off') {
    return entries;
  }
  return entries.map((entry) => ({
    ...entry,
    title: convertChinese(entry.title, resolved),
    floorLabel: entry.floorLabel
      ? convertChinese(entry.floorLabel, resolved)
      : entry.floorLabel,
  }));
}

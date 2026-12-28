import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_SCRIPT_CONVERSION,
  SCRIPT_CONVERSION_OPTIONS,
  convertChinese,
  convertNovelBlock,
  convertNovelPost,
  convertNovelTocEntries,
  getNextScriptConversionMode,
  getScriptConversionLabel,
  resolveScriptConversionMode,
} from '../src/utils/chineseConverter';
import type { NovelPost, NovelTocEntry } from '../src/constants/types';

describe('chineseConverter - mode resolution & cycling', () => {
  it('resolves valid modes and safely falls back to off on invalid inputs', () => {
    assert.equal(DEFAULT_SCRIPT_CONVERSION, 'off');
    assert.equal(resolveScriptConversionMode('off'), 'off');
    assert.equal(resolveScriptConversionMode('t2s'), 't2s');
    assert.equal(resolveScriptConversionMode('s2t'), 's2t');
    assert.equal(resolveScriptConversionMode(undefined), 'off');
    assert.equal(resolveScriptConversionMode(null), 'off');
    assert.equal(resolveScriptConversionMode('invalid'), 'off');
    assert.equal(resolveScriptConversionMode(123), 'off');
  });

  it('cycles off -> t2s -> s2t -> off and exposes all 3 options with labels', () => {
    assert.deepEqual(
      SCRIPT_CONVERSION_OPTIONS.map((o) => o.value),
      ['off', 't2s', 's2t'],
    );
    assert.equal(getNextScriptConversionMode('off'), 't2s');
    assert.equal(getNextScriptConversionMode('t2s'), 's2t');
    assert.equal(getNextScriptConversionMode('s2t'), 'off');
    assert.equal(getScriptConversionLabel('off'), '原文（不转换）');
    assert.equal(getScriptConversionLabel('t2s'), '繁转简');
    assert.equal(getScriptConversionLabel('s2t'), '简转繁');
  });
});

describe('chineseConverter - OpenCC conversion accuracy & safety', () => {
  it('returns exact original text for off mode and empty strings', () => {
    assert.equal(convertChinese('', 't2s'), '');
    assert.equal(convertChinese('', 's2t'), '');
    assert.equal(convertChinese('輕小說與头发', 'off'), '輕小說與头发');
  });

  it('converts Traditional (Taiwan/HK variants) to Simplified accurately while preserving 妳 and 著作', () => {
    const input = '輕小說這裏和這裡都有，後臺與台灣，爲什麼著迷看著妳的著作，皇后與頭髮。';
    const out = convertChinese(input, 't2s');
    assert.equal(
      out,
      '轻小说这里和这里都有，后台与台湾，为什么着迷看着妳的著作，皇后与头发。',
    );
  });

  it('converts Simplified to Traditional with phrase disambiguation', () => {
    const input = '皇后在头发后面发现里面很干净，干嘛干燥面条，着急着凉与著作。';
    const out = convertChinese(input, 's2t');
    assert.equal(
      out,
      '皇后在頭髮後面發現裡面很乾淨，幹嘛乾燥麵條，著急著涼與著作。',
    );
  });

  it('converts text blocks inside posts without mutating images, dividers, IDs, or URLs', () => {
    const post: NovelPost = {
      pid: '101',
      floorLabel: '沙發',
      authorId: '42',
      authorName: '櫻花寫手',
      postDate: '2026-12-28 10:00',
      chapterTitle: '第1話 輕小說開始',
      isOp: true,
      blocks: [
        { type: 'heading', text: '標題：遇見妳' },
        { type: 'paragraph', text: '這裏是一個測試段落。' },
        { type: 'quote', text: '引用內容：發現秘密' },
        { type: 'spoiler', text: '劇透內容：最後結局' },
        { type: 'image', url: 'https://bbs.yamibo.com/data/attachment/forum/測試圖片.jpg' },
        { type: 'divider' },
      ],
    };

    const unchanged = convertNovelPost(post, 'off');
    assert.equal(unchanged, post);

    const converted = convertNovelPost(post, 't2s');
    assert.equal(converted.pid, '101');
    assert.equal(converted.floorLabel, '沙发');
    assert.equal(converted.authorId, '42');
    assert.equal(converted.authorName, '樱花写手');
    assert.equal(converted.chapterTitle, '第1话 轻小说开始');
    assert.deepEqual(converted.blocks, [
      { type: 'heading', text: '标题：遇见妳' },
      { type: 'paragraph', text: '这里是一个测试段落。' },
      { type: 'quote', text: '引用内容：发现秘密' },
      { type: 'spoiler', text: '剧透内容：最后结局' },
      { type: 'image', url: 'https://bbs.yamibo.com/data/attachment/forum/測試圖片.jpg' },
      { type: 'divider' },
    ]);
    // Verify original post was never mutated
    assert.equal(post.floorLabel, '沙發');
    assert.equal(post.authorName, '櫻花寫手');
    assert.equal((post.blocks[1] as { text: string }).text, '這裏是一個測試段落。');
    assert.equal(convertNovelBlock({ type: 'divider' }, 't2s').type, 'divider');
  });

  it('converts TOC entry titles only without mutating jump target fields', () => {
    const entries: NovelTocEntry[] = [
      {
        id: 'link-1',
        title: '番外：櫻花樹下',
        pid: '500',
        page: 2,
        floorLabel: '樓主',
        targetUrl: 'https://bbs.yamibo.com/forum.php?mod=redirect&goto=findpost&ptid=1&pid=500',
        source: 'link',
      },
    ];
    assert.equal(convertNovelTocEntries(entries, 'off'), entries);
    const converted = convertNovelTocEntries(entries, 't2s');
    assert.equal(converted[0].title, '番外：樱花树下');
    assert.equal(converted[0].floorLabel, '楼主');
    assert.equal(converted[0].pid, '500');
    assert.equal(converted[0].page, 2);
    assert.equal(converted[0].targetUrl, entries[0].targetUrl);
    assert.equal(entries[0].title, '番外：櫻花樹下');
    assert.equal(entries[0].floorLabel, '樓主');
  });

  it('handles emojis, non-BMP CJK characters, and lone UTF-16 surrogates safely', () => {
    assert.equal(convertChinese('🌸輕小說𠮷「妳好」', 't2s'), '🌸轻小说𠮷「妳好」');
    assert.equal(convertChinese('hello \uD800 測試', 't2s'), 'hello \uD800 测试');
    assert.equal(convertChinese('hello \uDFFF 测试', 's2t'), 'hello \uDFFF 測試');
  });
});

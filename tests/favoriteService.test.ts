import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  applyAuthorUpdateCheck,
  classifyFavoriteCategories,
  collectCustomFavoriteTags,
  collectFavoriteCategories,
  collectFavoriteTags,
  extractTagsFromTitle,
  filterAndSortFavorites,
  getLatestOpPostFromPosts,
  hasAuthorUpdatedSinceRead,
  inferContentTypeFromTitle,
  inferSectionByFid,
  mergeFavoriteLists,
  normalizeFavoriteMetadata,
  normalizeTagToCategory,
  observeForumThreadUpdate,
  parseFavoriteThreadsFromApi,
  parseFavoriteThreadsFromHtml,
  sanitizePoisonedFavoriteAuthors,
  toggleFavoriteInList,
  updateFavoriteCustomTagsInList,
  updateFavoriteReadStatusInList,
  updateFavoriteTagsInList,
} from '../src/utils/favoriteService';
import { convertChinese } from '../src/utils/chineseConverter';
import type { FavoriteItem, NovelReadProgressEntry } from '../src/constants/types';

describe('favoriteService - inference & tag extraction', () => {
  it('infers section and contentType by fid', () => {
    assert.deepEqual(inferSectionByFid('55'), { contentType: 'novel', sectionName: '轻小说/译文区' });
    assert.deepEqual(inferSectionByFid('49'), { contentType: 'novel', sectionName: '文学区' });
    assert.deepEqual(inferSectionByFid('60'), { contentType: 'novel', sectionName: 'TXT小说区' });
    assert.deepEqual(inferSectionByFid('30'), { contentType: 'manga', sectionName: '中文百合漫画区' });
    assert.deepEqual(inferSectionByFid('37'), { contentType: 'manga', sectionName: '百合漫画图源区' });
    assert.deepEqual(inferSectionByFid('999'), { contentType: 'other', sectionName: undefined });
  });

  it('infers contentType from title when fid is absent', () => {
    assert.equal(inferContentTypeFromTitle('[轻小说] 魔女与花店'), 'novel');
    assert.equal(inferContentTypeFromTitle('【译文】雪国来信'), 'novel');
    assert.equal(inferContentTypeFromTitle('【漫画】双子星的秘密'), 'manga');
    assert.equal(inferContentTypeFromTitle('[汉化] 午后茶会 第3话'), 'manga');
    assert.equal(inferContentTypeFromTitle('闲聊随笔记录'), 'other');
  });

  it('extracts deduplicated tags from square and CJK brackets', () => {
    assert.deepEqual(
      extractTagsFromTitle('[轻小说]【完结】[轻小说][校园] 春日之诗'),
      ['轻小说', '完结', '校园'],
    );
  });
});

describe('favoriteService - API and HTML parsers', () => {
  it('parses myfavthread JSON API and maps item.author to authorName', () => {
    const jsonText = JSON.stringify({
      Variables: {
        list: [
          {
            favid: '901',
            id: '510001',
            title: '[轻小说][校园] 夏日重逢',
            author: '织星者',
            dateline: '1700000000',
          },
          {
            favid: '902',
            id: '510002',
            title: '【汉化】橘色晴空 第12话',
            author: '晴空汉化组',
            fid: '30',
            dateline: '2026-12-20 12:00',
          },
        ],
      },
    });

    const items = parseFavoriteThreadsFromApi(jsonText);
    assert.equal(items.length, 2);

    assert.equal(items[0].id, '510001');
    assert.equal(items[0].favId, '901');
    assert.equal(items[0].authorName, '织星者');
    assert.equal(items[0].author, '');
    assert.equal(items[0].contentType, 'novel');
    assert.deepEqual(items[0].tags, ['轻小说', '校园']);
    assert.equal(items[0].addedAt, 1700000000 * 1000);
    assert.equal(items[0].source, 'remote');

    assert.equal(items[1].id, '510002');
    assert.equal(items[1].fid, '30');
    assert.equal(items[1].sectionName, '中文百合漫画区');
    assert.equal(items[1].contentType, 'manga');
    assert.equal(items[1].authorName, '晴空汉化组');
  });

  it('parses Discuz space&do=favorite HTML fallback', () => {
    const html = `
      <ul id="favorite_ul">
        <li id="fav_7001">
          <a href="forum.php?mod=viewthread&tid=520001">[译文] 静谧之海</a>
          <a href="space-uid-1234.html">译者甲</a>
          <a href="forum-55-1.html">轻小说/译文区</a>
          <span class="xg1">2026-12-25 18:30</span>
        </li>
        <li id="fav_7002">
          <a href="thread-520002-1-1.html">【图源】学院日常</a>
          <span class="xg1">2026-12-24 09:00</span>
        </li>
      </ul>
    `;

    const items = parseFavoriteThreadsFromHtml(html);
    assert.equal(items.length, 2);

    assert.equal(items[0].id, '520001');
    assert.equal(items[0].favId, '7001');
    assert.equal(items[0].author, '1234');
    assert.equal(items[0].authorName, '译者甲');
    assert.equal(items[0].fid, '55');
    assert.equal(items[0].contentType, 'novel');
    assert.deepEqual(items[0].tags, ['译文']);

    assert.equal(items[1].id, '520002');
    assert.equal(items[1].favId, '7002');
    assert.equal(items[1].contentType, 'manga');
    assert.deepEqual(items[1].tags, ['图源']);
  });
});

describe('favoriteService - merge, tombstones, mutations & filtering', () => {
  it('merges remote/local lists, prevents tombstone resurrection, preserves local metadata, and syncs progress', () => {
    const remote: FavoriteItem[] = [
      {
        id: '100',
        favId: 'f-100',
        title: '被删除但服务端仍存在',
        author: '',
        authorName: '作者X',
        contentType: 'other',
        tags: [],
        addedAt: 1000,
        readStatus: 'unread',
        source: 'remote',
      },
      {
        id: '101',
        favId: 'f-101',
        title: '星夜协奏曲',
        author: '',
        authorName: '作者A',
        contentType: 'other',
        tags: [],
        addedAt: 2000,
        readStatus: 'unread',
        source: 'remote',
      },
      {
        id: '102',
        favId: 'f-102',
        title: '[漫画] 午后走廊',
        author: '',
        authorName: '作者B',
        fid: '30',
        sectionName: '中文百合漫画区',
        contentType: 'manga',
        tags: ['漫画'],
        addedAt: 3000,
        readStatus: 'unread',
        source: 'remote',
      },
    ];

    const local: FavoriteItem[] = [
      {
        id: '101',
        title: '星夜协奏曲',
        author: '8801',
        authorName: '作者A',
        fid: '55',
        sectionName: '轻小说/译文区',
        contentType: 'novel',
        tags: ['长篇', '强推'],
        addedAt: 1500,
        readStatus: 'reading',
        source: 'local',
      },
      {
        id: '103',
        title: '仅本地收藏',
        author: '8803',
        authorName: '作者C',
        fid: '49',
        sectionName: '文学区',
        contentType: 'novel',
        tags: ['短篇'],
        addedAt: 4000,
        readStatus: 'finished',
        lastReadAt: 4500,
        source: 'local',
      },
    ];

    const deletedMap = { '100': 2500 };
    const mangaProgress = { '102': 14 };
    const novelProgress: Record<string, NovelReadProgressEntry> = {
      '101': {
        tid: '101',
        page: 3,
        authorOnly: true,
        scrollRatio: 0.4,
        pagedSliceIndex: 0,
        chapterTitle: '第三章 钟声',
        updatedAt: 5000,
      },
    };

    const merged = mergeFavoriteLists(remote, local, deletedMap, mangaProgress, novelProgress);
    const byId = new Map(merged.map((i) => [i.id, i]));

    // 100 was tombstoned after remote.addedAt -> must not resurrect
    assert.equal(byId.has('100'), false);

    // 101 preserves local fid/contentType/tags/readStatus and gets remote favId + novelProgress
    const item101 = byId.get('101')!;
    assert.equal(item101.favId, 'f-101');
    assert.equal(item101.fid, '55');
    assert.equal(item101.contentType, 'novel');
    assert.deepEqual(item101.tags, ['长篇', '强推']);
    assert.equal(item101.readStatus, 'reading');
    assert.equal(item101.lastReadAt, 5000);
    assert.equal(item101.lastReadSummary, 'P.3 · 第三章 钟声');
    assert.equal(item101.source, 'synced');

    // 102 picks up mangaProgress
    const item102 = byId.get('102')!;
    assert.equal(item102.readStatus, 'reading');
    assert.equal(item102.lastReadSummary, '第 14 页');

    // 103 remains in merged list
    assert.equal(byId.get('103')?.readStatus, 'finished');
  });

  it('toggles favorites, updates tags & readStatus, collects tags, and filters/sorts across all facets', () => {
    const t1 = toggleFavoriteInList(
      [],
      { '201': 1000 },
      { id: '201', title: '[轻小说][甜文] 花与茶', author: '1', authorName: '乙作者', fid: '55' },
      2000,
    );
    assert.equal(t1.isFavorited, true);
    assert.equal(t1.deletedFavoriteIds['201'], undefined);
    assert.equal(t1.favorites.length, 1);

    const t2 = toggleFavoriteInList(
      t1.favorites,
      t1.deletedFavoriteIds,
      { id: '202', title: '[漫画][校园] 铃声响起', author: '2', authorName: '甲作者', fid: '30' },
      3000,
    );
    const t3 = toggleFavoriteInList(
      t2.favorites,
      t2.deletedFavoriteIds,
      { id: '203', title: '[文学][校园] 雨后', author: '3', authorName: '丙作者', fid: '49' },
      4000,
    );

    let items = updateFavoriteTagsInList(t3.favorites, '201', ['甜文', '治愈', '甜文']);
    assert.deepEqual(items.find((i) => i.id === '201')?.tags, ['甜文', '治愈']);

    items = updateFavoriteReadStatusInList(items, '201', 'finished', 9000);
    items = updateFavoriteReadStatusInList(items, '202', 'reading', 8000);

    const allTags = collectFavoriteTags(items);
    assert.equal(allTags[0], '校园'); // appears twice

    // Filter by keyword
    assert.deepEqual(
      filterAndSortFavorites(items, {
        keyword: '花与茶',
        contentType: 'all',
        fid: 'all',
        readStatus: 'all',
        tag: 'all',
        sortOrder: 'addedDesc',
      }).map((i) => i.id),
      ['201'],
    );

    // Filter by contentType + fid + readStatus + tag combined
    assert.deepEqual(
      filterAndSortFavorites(items, {
        keyword: '',
        contentType: 'novel',
        fid: '49',
        readStatus: 'unread',
        tag: '校园',
        sortOrder: 'addedDesc',
      }).map((i) => i.id),
      ['203'],
    );

    // Sort orders
    const baseFilter = {
      keyword: '',
      contentType: 'all' as const,
      fid: 'all',
      readStatus: 'all' as const,
      tag: 'all',
    };
    assert.deepEqual(
      filterAndSortFavorites(items, { ...baseFilter, sortOrder: 'addedDesc' }).map((i) => i.id),
      ['203', '202', '201'],
    );
    assert.deepEqual(
      filterAndSortFavorites(items, { ...baseFilter, sortOrder: 'recentRead' }).map((i) => i.id),
      ['201', '202', '203'],
    );
    assert.deepEqual(
      filterAndSortFavorites(items, { ...baseFilter, sortOrder: 'titleAsc' }).map((i) => i.id),
      ['202', '201', '203'],
    );
    assert.deepEqual(
      filterAndSortFavorites(items, { ...baseFilter, sortOrder: 'authorAsc' }).map((i) => i.id),
      ['203', '202', '201'],
    );

    // Removing an item records a tombstone and returns removedFavId
    const withFavId = items.map((i) => (i.id === '202' ? { ...i, favId: 'srv-202' } : i));
    const removed = toggleFavoriteInList(
      withFavId,
      t3.deletedFavoriteIds,
      { id: '202', title: '[漫画][校园] 铃声响起' },
      10000,
    );
    assert.equal(removed.isFavorited, false);
    assert.equal(removed.removedFavId, 'srv-202');
    assert.equal(removed.deletedFavoriteIds['202'], 10000);
    assert.equal(removed.favorites.some((i) => i.id === '202'), false);
  });
});

describe('favoriteService - Gate 2 boundary & regression checks', () => {
  it('handles corrupt/null JSON, numeric id/author, whitespace search, and case-insensitive sorting', () => {
    assert.deepEqual(parseFavoriteThreadsFromApi('{corrupt'), []);
    assert.deepEqual(parseFavoriteThreadsFromApi('null'), []);

    const numericParsed = parseFavoriteThreadsFromApi(
      JSON.stringify({
        Variables: {
          list: [{ favid: 123, id: 456, title: '测试', author: 789, dateline: '2026-1-5 9:05' }],
        },
      }),
    );
    assert.equal(numericParsed.length, 1);
    assert.equal(numericParsed[0].id, '456');
    assert.equal(numericParsed[0].favId, '123');
    assert.equal(numericParsed[0].authorName, '789');

    const sortItems: FavoriteItem[] = [
      { id: '1', title: 'beta', author: '', authorName: 'charlie', contentType: 'novel', tags: [], addedAt: 1, readStatus: 'unread', source: 'local' },
      { id: '2', title: 'Alpha', author: '', authorName: 'Alice', contentType: 'novel', tags: [], addedAt: 2, readStatus: 'unread', source: 'local' },
    ];
    assert.deepEqual(
      filterAndSortFavorites(sortItems, {
        keyword: '   ',
        contentType: 'all',
        fid: 'all',
        readStatus: 'all',
        tag: 'all',
        sortOrder: 'titleAsc',
      }).map((i) => i.title),
      ['Alpha', 'beta'],
    );
    assert.deepEqual(
      filterAndSortFavorites(sortItems, {
        keyword: '',
        contentType: 'all',
        fid: 'all',
        readStatus: 'all',
        tag: 'all',
        sortOrder: 'authorAsc',
      }).map((i) => i.authorName),
      ['Alice', 'charlie'],
    );
  });

  it('does not resurrect a tombstoned favorite when remote HTML uses relative dates like "3 天前"', () => {
    const html = `
      <ul id="favorite_ul">
        <li id="fav_1">
          <a href="thread-555-1-1.html">已删除帖子</a>
          <span class="xg1">3 天前</span>
        </li>
      </ul>
    `;
    const remoteItems = parseFavoriteThreadsFromHtml(html);
    const deletedAt = Date.now() - 60_000;
    const merged = mergeFavoriteLists(remoteItems, [], { '555': deletedAt });
    assert.equal(merged.some((i) => i.id === '555'), false);
  });
});

describe('favoriteService - canonical categorization & OP update detection', () => {
  it('collapses noisy raw bracket tags into at most 7 canonical categories and preserves customTags', () => {
    assert.equal(normalizeTagToCategory('个人翻译'), '译文');
    assert.equal(normalizeTagToCategory('个人渣翻'), '译文');
    assert.equal(normalizeTagToCategory('自翻'), '译文');
    assert.equal(normalizeTagToCategory('长篇'), '中长篇');
    assert.equal(normalizeTagToCategory('中篇'), '中长篇');
    assert.equal(normalizeTagToCategory('短篇'), '短篇');
    assert.equal(normalizeTagToCategory('完结'), '已完结');
    assert.equal(normalizeTagToCategory('未完结'), '连载中');
    assert.equal(normalizeTagToCategory('病娇'), null);

    const noisyItems: FavoriteItem[] = [
      {
        id: '1',
        title: '[个人翻译][个人渣翻][长篇][病娇][未完结] 测试一',
        author: '1',
        authorName: 'A',
        contentType: 'novel',
        tags: ['个人翻译', '个人渣翻', '翻译', '自翻', '长篇', '中篇', '已完结', '病娇'],
        customTags: ['重点追更'],
        addedAt: 1000,
        readStatus: 'reading',
        source: 'local',
      },
      {
        id: '2',
        title: '【原创】【短篇】（完） 测试二',
        author: '2',
        authorName: 'B',
        contentType: 'novel',
        tags: ['原创', '短篇', '26.12.28'],
        addedAt: 2000,
        readStatus: 'finished',
        source: 'local',
      },
    ];

    assert.deepEqual(classifyFavoriteCategories(noisyItems[0]), ['连载中', '译文', '中长篇']);
    assert.deepEqual(classifyFavoriteCategories(noisyItems[1]), ['已完结', '原创', '短篇']);

    const cats = collectFavoriteCategories(noisyItems);
    assert.deepEqual(cats, ['已完结', '连载中', '译文', '原创', '短篇', '中长篇']);
    assert.ok(cats.length <= 7);

    assert.deepEqual(collectCustomFavoriteTags(noisyItems), ['重点追更']);
    const updatedCustom = updateFavoriteCustomTagsInList(noisyItems, '2', ['甜文', '甜文', '睡前看']);
    assert.deepEqual(updatedCustom.find((i) => i.id === '2')?.customTags, ['甜文', '睡前看']);

    // Filter by canonical category matches noisy legacy tags seamlessly
    assert.deepEqual(
      filterAndSortFavorites(updatedCustom, {
        keyword: '',
        contentType: 'all',
        fid: 'all',
        readStatus: 'all',
        category: '译文',
        tag: 'all',
        sortOrder: 'addedDesc',
      }).map((i) => i.id),
      ['1'],
    );
  });

  it('detects OP updates since last read via PID/timestamp, never flags unread items, clears on finished, and preserves state on merge', () => {
    // Unread with no baseline must never be flagged as updated
    const unreadItem: FavoriteItem = {
      id: '300',
      title: '未读帖子',
      author: '10',
      authorName: '楼主A',
      contentType: 'novel',
      tags: [],
      addedAt: 1000,
      readStatus: 'unread',
      source: 'local',
    };
    const checkedUnread = applyAuthorUpdateCheck(
      unreadItem,
      { pid: '500', postDate: '2026-12-28 12:00' },
      2000,
    );
    assert.equal(checkedUnread.hasAuthorUpdate, false);

    // Finished item with baseline PID 500 -> OP posts PID 520 => updated!
    const finishedItem: FavoriteItem = {
      id: '301',
      title: '追更帖子',
      author: '10',
      authorName: '楼主A',
      contentType: 'novel',
      tags: [],
      addedAt: 1000,
      readStatus: 'finished',
      lastReadAt: Date.parse('2026-12-20T10:00:00Z'),
      lastReadAuthorPostPid: '500',
      lastReadAuthorPostDate: '2026-12-20 10:00',
      lastReadAuthorPostTime: Date.parse('2026-12-20T10:00:00Z'),
      source: 'local',
    };
    const checkedUpdated = applyAuthorUpdateCheck(
      finishedItem,
      { pid: '520', postDate: '2026-12-28 12:00' },
      3000,
    );
    assert.equal(checkedUpdated.hasAuthorUpdate, true);
    assert.equal(checkedUpdated.latestAuthorPostPid, '520');
    assert.equal(hasAuthorUpdatedSinceRead(checkedUpdated), true);

    // Same PID -> not updated
    const checkedSame = applyAuthorUpdateCheck(
      finishedItem,
      { pid: '500', postDate: '2026-12-20 10:00' },
      3000,
    );
    assert.equal(checkedSame.hasAuthorUpdate, false);

    // Marking finished advances baseline and clears hasAuthorUpdate
    const markedFinished = updateFavoriteReadStatusInList([checkedUpdated], '301', 'finished', 4000)[0];
    assert.equal(markedFinished.hasAuthorUpdate, false);
    assert.equal(markedFinished.lastReadAuthorPostPid, '520');

    // Forum list observation detects OP as lastPoster (ignores random reader replies)
    const afterReaderReply = observeForumThreadUpdate(finishedItem, {
      author: '10',
      authorName: '楼主A',
      lastPoster: '路人乙',
      lastPostDate: '2026-12-28 18:00',
    });
    assert.equal(afterReaderReply.hasAuthorUpdate, undefined);

    const afterOpReply = observeForumThreadUpdate(finishedItem, {
      author: '10',
      authorName: '楼主A',
      lastPoster: '楼主A',
      lastPostDate: '2026-12-28 18:00',
    });
    assert.equal(afterOpReply.hasAuthorUpdate, true);

    // getLatestOpPostFromPosts picks highest numeric pid
    const latest = getLatestOpPostFromPosts([
      { pid: '100', floorLabel: '1#', authorId: '10', authorName: 'A', postDate: '2026-12-01 10:00', blocks: [] },
      { pid: '150', floorLabel: '5#', authorId: '10', authorName: 'A', postDate: '2026-12-28 15:00', blocks: [] },
    ]);
    assert.equal(latest?.pid, '150');

    // updatedOnly filter + authorUpdatedDesc sort
    const filteredUpdated = filterAndSortFavorites([checkedUnread, checkedUpdated], {
      keyword: '',
      contentType: 'all',
      fid: 'all',
      readStatus: 'all',
      updatedOnly: true,
      tag: 'all',
      sortOrder: 'authorUpdatedDesc',
    });
    assert.deepEqual(filteredUpdated.map((i) => i.id), ['301']);

    // mergeFavoriteLists preserves customTags & update baseline across remote sync
    const merged = mergeFavoriteLists(
      [
        {
          id: '301',
          favId: 'srv-301',
          title: '追更帖子',
          author: '',
          authorName: '楼主A',
          contentType: 'novel',
          tags: [],
          addedAt: 900,
          readStatus: 'unread',
          source: 'remote',
        },
      ],
      [{ ...checkedUpdated, customTags: ['强推'] }],
    );
    assert.equal(merged[0].hasAuthorUpdate, true);
    assert.equal(merged[0].latestAuthorPostPid, '520');
    assert.deepEqual(merged[0].customTags, ['强推']);
  });

  it('correctly classifies real synced Yamibo favorites (no fid), manga 汉化, and same-PID forum-list OP timestamp advances', () => {
    const t1 = '【个人翻译】【矛珍太郎】放学后的女王大人和普通的我（12.25 更新至第45话）';
    const t2 = '【授权翻译】[天濑智]不小心撞了千金小姐的我（10.12更新至第21话）';
    const t3 = '[个人翻译][恋みぞれ雨]恋上朋友的妹妹了……这可怎么办（2.11 更新至最终话，已完结）';
    const t4 = '[個人翻譯][恋みぞれ雨]隔壁的青梅竹馬(2026.10.24更新至最終話，已完結)';
    const t5 = '(授权) 雨野天游 《向虎百合祈愿》 (12/27更新第102话)';
    const t6 = '[自翻][犬甘あんず]我明明想结束青梅关系【完結】';

    assert.equal(inferContentTypeFromTitle(t1), 'novel');
    assert.equal(inferContentTypeFromTitle(t2), 'novel');
    assert.equal(inferContentTypeFromTitle(t3), 'novel');
    assert.equal(inferContentTypeFromTitle(t4), 'novel');
    assert.equal(inferContentTypeFromTitle(t5), 'novel');
    assert.equal(inferContentTypeFromTitle(t6), 'novel');
    assert.equal(inferContentTypeFromTitle('[汉化] 午后茶会 第3话'), 'manga');

    // Legacy persisted item with contentType:'other' migrates via normalizeFavoriteMetadata
    const legacyOther: FavoriteItem = {
      id: '900',
      title: t1,
      author: '',
      authorName: '呆侑.',
      contentType: 'other',
      tags: ['个人翻译', '矛珍太郎'],
      addedAt: 1000,
      readStatus: 'unread',
      source: 'synced',
    };
    const migrated = normalizeFavoriteMetadata(legacyOther);
    assert.equal(migrated.contentType, 'novel');
    assert.deepEqual(classifyFavoriteCategories(migrated), ['连载中', '译文']);
    assert.deepEqual(classifyFavoriteCategories({ title: t3, tags: ['个人翻译'], contentType: 'novel' }), ['已完结', '译文']);
    assert.deepEqual(classifyFavoriteCategories({ title: t5, tags: [], contentType: 'novel' }), ['连载中', '译文']);

    // Manga [汉化] should NOT be labeled as novel '译文'
    assert.deepEqual(
      classifyFavoriteCategories({ title: '[汉化] 午后茶会 第3话', tags: ['汉化'], contentType: 'manga' }),
      [],
    );

    // Same PID previously checked, then OP replies later (>1m) on forum list => flagged updated!
    const samePidBase: FavoriteItem = {
      id: '901',
      title: t1,
      author: '10',
      authorName: '呆侑.',
      contentType: 'novel',
      tags: [],
      addedAt: 1000,
      readStatus: 'finished',
      lastReadAt: Date.parse('2026-12-20T10:00:00'),
      lastReadAuthorPostPid: '500',
      lastReadAuthorPostTime: Date.parse('2026-12-20T10:00:00'),
      latestAuthorPostPid: '500',
      latestAuthorPostTime: Date.parse('2026-12-20T10:00:00'),
      hasAuthorUpdate: false,
      source: 'synced',
    };
    // Within 30s (rounding/seconds drift) -> NOT flagged
    const nearSameTime = observeForumThreadUpdate(samePidBase, {
      author: '10',
      authorName: '呆侑.',
      lastPoster: '呆侑.',
      lastPostDate: '2026-12-20 10:00:30',
    });
    assert.equal(nearSameTime.hasAuthorUpdate, false);

    // 2 hours later -> FLAGGED!
    const laterOp = observeForumThreadUpdate(samePidBase, {
      author: '10',
      authorName: '呆侑.',
      lastPoster: '呆侑.',
      lastPostDate: '2026-12-20 12:00:00',
    });
    assert.equal(laterOp.hasAuthorUpdate, true);
  });

  it('never treats Discuz myfavthread raw.uid (bookmarker uid) as thread OP authorId and sanitizes poisoned records', () => {
    const apiJson = JSON.stringify({
      Variables: {
        member_uid: '683162',
        list: [
          {
            favid: '10',
            uid: '683162',
            id: '544422',
            title: '【个人翻译】[入間人間] 人妻教师',
            author: '106371928',
            dateline: '1700000000',
          },
          {
            favid: '11',
            uid: '683162',
            id: '555362',
            title: '【翻译】（海神）测试',
            author: 'door3021',
            authorid: '99999',
            dateline: '1700000100',
          },
        ],
      },
    });
    const parsed = parseFavoriteThreadsFromApi(apiJson);
    assert.equal(parsed[0].author, '');
    assert.equal(parsed[0].authorName, '106371928');
    assert.equal(parsed[1].author, '99999');

    // Legacy poisoned MMKV list: same uid across 3 distinct authorNames -> wiped
    const poisoned: FavoriteItem[] = [
      { id: '1', title: 'A', author: '683162', authorName: '作者甲', contentType: 'novel', tags: [], addedAt: 1, readStatus: 'reading', source: 'synced' },
      { id: '2', title: 'B', author: '683162', authorName: '作者乙', contentType: 'novel', tags: [], addedAt: 2, readStatus: 'reading', source: 'synced' },
      { id: '3', title: 'C', author: '683162', authorName: '作者丙', contentType: 'novel', tags: [], addedAt: 3, readStatus: 'reading', source: 'synced' },
      { id: '4', title: 'D', author: '397633', authorName: '作者丁', contentType: 'novel', tags: [], addedAt: 4, readStatus: 'reading', source: 'synced' },
    ];
    const sanitized = sanitizePoisonedFavoriteAuthors(poisoned);
    assert.equal(sanitized.changed, true);
    assert.deepEqual(sanitized.items.map((i) => i.author), ['', '', '', '397633']);

    // Chinese numeral ongoing update
    const cnOngoing = '隔镜的恋歌 (12/28 更新至第十九話)';
    assert.equal(inferContentTypeFromTitle(cnOngoing), 'novel');
    assert.deepEqual(classifyFavoriteCategories({ title: cnOngoing, tags: [], contentType: 'novel' }), ['连载中']);
  });

  it('classifies bare 最终话/大结局 as 已完结 while rejecting negated final-chapter phrases', () => {
    assert.equal(normalizeTagToCategory('最终话'), '已完结');
    assert.equal(normalizeTagToCategory('大结局'), '已完结');
    assert.equal(normalizeTagToCategory('非最终话'), '连载中');
    assert.deepEqual(
      classifyFavoriteCategories({
        title: '[个人渣翻][长篇] 青梅竹马的好朋友在偷偷做vtuber（5.12 最终话）',
        tags: [],
        contentType: 'novel',
      }),
      ['已完结', '译文', '中长篇'],
    );
    assert.deepEqual(
      classifyFavoriteCategories({
        title: '[个人翻译] 作品（2.11 更新至第31话/最终话）',
        tags: ['更新中'],
        contentType: 'novel',
      }),
      ['已完结', '译文'],
    );
    assert.deepEqual(
      classifyFavoriteCategories({
        title: '[原创] 作品（更新至第10话，非最终话）',
        tags: [],
        contentType: 'novel',
      }),
      ['连载中', '原创'],
    );
    assert.deepEqual(
      classifyFavoriteCategories({
        title: '[原创] 作品（未完结，最终话预告）',
        tags: [],
        contentType: 'novel',
      }),
      ['连载中', '原创'],
    );
  });

  it('matches cross-script favorite search keywords and sorts using transformText without mutating items', () => {
    const items: FavoriteItem[] = [
      {
        id: 't1',
        title: '【自翻】因為能看見幽靈',
        author: '1',
        authorName: '食語蟲',
        sectionName: '輕小說',
        contentType: 'novel',
        tags: [],
        addedAt: 100,
        readStatus: 'reading',
        source: 'synced',
      },
      {
        id: 't2',
        title: '【原創】放學後的女王',
        author: '2',
        authorName: '作者甲',
        sectionName: '文學區',
        contentType: 'novel',
        tags: [],
        addedAt: 200,
        readStatus: 'unread',
        source: 'synced',
      },
    ];
    const baseFilter = {
      keyword: '幽灵',
      contentType: 'all' as const,
      fid: 'all',
      readStatus: 'all' as const,
      tag: 'all',
      sortOrder: 'addedDesc' as const,
    };
    // Without transformText, Simplified query does not match Traditional title
    assert.equal(filterAndSortFavorites(items, baseFilter).length, 0);
    // With transformText (t2s), both Simplified and Traditional queries match
    const t2sOpt = { transformText: (s: string) => convertChinese(s, 't2s') };
    assert.deepEqual(
      filterAndSortFavorites(items, baseFilter, t2sOpt).map((i) => i.id),
      ['t1'],
    );
    assert.deepEqual(
      filterAndSortFavorites(items, { ...baseFilter, keyword: '食语虫' }, t2sOpt).map((i) => i.id),
      ['t1'],
    );
    assert.deepEqual(
      filterAndSortFavorites(items, { ...baseFilter, keyword: '幽靈' }, t2sOpt).map((i) => i.id),
      ['t1'],
    );
    assert.deepEqual(
      filterAndSortFavorites(items, { ...baseFilter, keyword: '文学区' }, t2sOpt).map((i) => i.id),
      ['t2'],
    );
    // Original items remain untouched
    assert.equal(items[0].title, '【自翻】因為能看見幽靈');
    assert.equal(items[0].authorName, '食語蟲');
  });
});

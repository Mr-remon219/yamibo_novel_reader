import { parse } from 'node-html-parser';
import type {
  FavoriteCategory,
  FavoriteContentType,
  FavoriteFilterState,
  FavoriteItem,
  FavoriteReadStatus,
  NovelPost,
  NovelReadProgressEntry,
  NovelThreadSummary,
} from '../constants/types';

export const FAVORITE_CATEGORIES: readonly FavoriteCategory[] = [
  '已完结',
  '连载中',
  '译文',
  '原创',
  '同人',
  '短篇',
  '中长篇',
] as const;

export const FAVORITE_CATEGORY_GROUPS: ReadonlyArray<{
  key: string;
  label: string;
  items: readonly FavoriteCategory[];
}> = [
  { key: 'status', label: '进度', items: ['已完结', '连载中'] },
  { key: 'origin', label: '来源', items: ['译文', '原创', '同人'] },
  { key: 'length', label: '篇幅', items: ['短篇', '中长篇'] },
] as const;

const CATEGORY_SET = new Set<string>(FAVORITE_CATEGORIES);

export function normalizeTagToCategory(rawTag: string): FavoriteCategory | null {
  const t = String(rawTag || '').trim().toLowerCase();
  if (!t) return null;
  if (/(?:未完结|未完結|未完|(?:非|并非|不是|距离|期待|预告|即将|接近)\s*(?:最终|最終)[话話回章]|(?:最终|最終)[话話回章]预告)/.test(t)) return '连载中';
  if (/(?:已?完结|已?完結|完结篇|完结版|全文完|最终[话話回章]|最終[話回章]|大结局|大結局|全一[卷册话回話]|^(?:完|end|fin|completed?)$)/.test(t)) {
    return '已完结';
  }
  if (/(?:连载|連載|更新中|更新(?:至|到)?\s*第?\s*\d+|更至)/.test(t)) return '连载中';
  if (/(?:译文|譯文|翻译|翻譯|自翻|渣翻|机翻|汉化|漢化|搬运|转贴|转载|授权|授權)/.test(t)) {
    return '译文';
  }
  if (/(?:原创|原創|自创|自創)/.test(t)) return '原创';
  if (/(?:同人|二创|二創|衍生)/.test(t)) return '同人';
  if (/(?:短篇|微小说|段子|一发完|单篇|單篇)/.test(t)) return '短篇';
  if (/(?:中长篇|中篇|长篇|長篇|合集)/.test(t)) return '中长篇';
  return null;
}

const COMPLETED_TITLE_REGEX =
  /(?:已?完结|已?完結|完结篇|完结版|全文完|最终[话話回章]|最終[話回章]|大结局|大結局|[\[【(（]\s*(?:完|end|fin|completed?)\s*[\]】)）]|全一[卷册话回話])/i;

const ONGOING_TITLE_REGEX =
  /(?:连载中|連載中|更新(?:至|到)?\s*第?\s*[零一二三四五六七八九十百千万两\d]+|更至\s*第?\s*[零一二三四五六七八九十百千万两\d]+|未完结|未完結)/i;

export function classifyFavoriteCategories(
  item: Pick<FavoriteItem, 'title' | 'tags' | 'contentType'>,
): FavoriteCategory[] {
  const found = new Set<FavoriteCategory>();
  const titleStr = String(item.title || '');
  const sanitizedTitle = titleStr.replace(
    /未完结|未完結|未完|连载中|連載中|(?:非|并非|不是|距离|期待|预告|即将|接近)\s*(?:最终|最終)[话話回章]|(?:最终|最終)[话話回章]预告|(?:即将|接近)\s*大(?:结局|結局)/gi,
    '',
  );

  for (const tag of item.tags || []) {
    const cat = normalizeTagToCategory(tag);
    if (!cat) continue;
    // Do not label manga scanlations as novel '译文' unless explicitly tagged otherwise
    if (
      cat === '译文' &&
      item.contentType === 'manga' &&
      /(?:汉化|漢化)/.test(tag) &&
      !/(?:译|譯|翻)/.test(tag)
    ) {
      continue;
    }
    found.add(cat);
  }
  for (const bracket of extractTagsFromTitle(titleStr)) {
    const cat = normalizeTagToCategory(bracket);
    if (!cat) continue;
    if (
      cat === '译文' &&
      item.contentType === 'manga' &&
      /(?:汉化|漢化)/.test(bracket) &&
      !/(?:译|譯|翻)/.test(bracket)
    ) {
      continue;
    }
    found.add(cat);
  }

  // Also detect parenthesized origin markers like (授权) in non-manga titles
  if (
    item.contentType !== 'manga' &&
    !found.has('译文') &&
    /[（(]\s*(?:授权|授權|自翻|翻译|翻譯)\s*[）)]/.test(titleStr)
  ) {
    found.add('译文');
  }

  // Fallback heuristics on full title
  if (!found.has('已完结') && COMPLETED_TITLE_REGEX.test(sanitizedTitle)) {
    found.add('已完结');
  }
  if (!found.has('已完结') && !found.has('连载中') && ONGOING_TITLE_REGEX.test(titleStr)) {
    found.add('连载中');
  }
  // If both appeared via noisy legacy tags, prefer 已完结 only if title says final+completed or isn't ongoing
  if (found.has('已完结') && found.has('连载中')) {
    const explicitlyOngoing = /未完结|未完結|连载中|連載中/.test(titleStr);
    const saysFinalCompleted =
      !explicitlyOngoing &&
      /(?:最终[话話回章]|最終[話回章]|大结局|大結局)/.test(sanitizedTitle);
    if (!saysFinalCompleted && ONGOING_TITLE_REGEX.test(titleStr)) {
      found.delete('已完结');
    } else {
      found.delete('连载中');
    }
  }

  return FAVORITE_CATEGORIES.filter((cat) => found.has(cat));
}

export function getItemCustomTags(item: Pick<FavoriteItem, 'customTags'>): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of item.customTags || []) {
    const t = String(raw || '').trim();
    if (t && !seen.has(t)) {
      seen.add(t);
      out.push(t);
    }
  }
  return out;
}

export function collectFavoriteCategories(items: FavoriteItem[]): FavoriteCategory[] {
  const present = new Set<FavoriteCategory>();
  for (const item of items) {
    for (const cat of classifyFavoriteCategories(item)) {
      present.add(cat);
    }
  }
  return FAVORITE_CATEGORIES.filter((cat) => present.has(cat));
}

export function collectCustomFavoriteTags(items: FavoriteItem[]): string[] {
  const counts = new Map<string, number>();
  for (const item of items) {
    for (const tag of getItemCustomTags(item)) {
      counts.set(tag, (counts.get(tag) || 0) + 1);
    }
  }
  return Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'zh-CN'))
    .map(([tag]) => tag);
}

export function parseAuthorPostTime(raw?: string): number {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return 0;
  if (/^\d{9,13}$/.test(trimmed)) {
    const n = parseInt(trimmed, 10);
    return n < 1e11 ? n * 1000 : n;
  }
  const m = trimmed.match(
    /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?/,
  );
  if (m) {
    const dt = new Date(
      parseInt(m[1], 10),
      parseInt(m[2], 10) - 1,
      parseInt(m[3], 10),
      m[4] ? parseInt(m[4], 10) : 0,
      m[5] ? parseInt(m[5], 10) : 0,
      m[6] ? parseInt(m[6], 10) : 0,
    ).getTime();
    return Number.isFinite(dt) ? dt : 0;
  }
  const parsed = Date.parse(trimmed);
  return Number.isFinite(parsed) ? parsed : 0;
}

function parseNumericPid(pid?: string): number {
  if (!pid || !/^\d+$/.test(pid.trim())) return 0;
  const n = parseInt(pid.trim(), 10);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

export function getLatestOpPostFromPosts(posts: NovelPost[]): {
  pid?: string;
  postDate?: string;
  postTime: number;
} | null {
  if (!Array.isArray(posts) || posts.length === 0) return null;
  let bestPid = 0;
  let bestPidStr: string | undefined;
  let bestTime = 0;
  let bestDate: string | undefined;
  for (const post of posts) {
    const pidNum = parseNumericPid(post.pid);
    const t = parseAuthorPostTime(post.postDate);
    if (pidNum > bestPid || (pidNum === bestPid && t > bestTime)) {
      bestPid = pidNum;
      bestPidStr = post.pid?.trim() || bestPidStr;
      bestTime = Math.max(bestTime, t);
      bestDate = post.postDate || bestDate;
    } else if (t > bestTime) {
      bestTime = t;
      bestDate = post.postDate || bestDate;
    }
  }
  if (!bestPidStr && bestTime <= 0) return null;
  return {
    pid: bestPidStr,
    postDate: bestDate,
    postTime: bestTime,
  };
}

export function hasAuthorUpdatedSinceRead(item: FavoriteItem): boolean {
  const basePid = parseNumericPid(item.lastReadAuthorPostPid);
  const latestPid = parseNumericPid(item.latestAuthorPostPid);
  const baseTime = item.lastReadAuthorPostTime || item.lastReadAt || 0;
  const latestTime = item.latestAuthorPostTime || 0;

  // Unread items with zero read baseline are never flagged as "updated since last finished read"
  if (basePid <= 0 && baseTime <= 0) {
    return false;
  }

  if (basePid > 0 && latestPid > 0) {
    if (latestPid > basePid) return true;
    if (latestPid < basePid) return false;
    // Same PID recorded earlier, but a forum-list observation may report a strictly newer OP reply (>1m avoids second-precision mismatch)
    return baseTime > 0 && latestTime > baseTime + 60_000;
  }
  if (baseTime > 0 && latestTime > 0) {
    return latestTime > baseTime;
  }
  return false;
}

export function applyAuthorUpdateCheck(
  item: FavoriteItem,
  latest: { pid?: string; postDate?: string; postTime?: number; maxPage?: number },
  now: number = Date.now(),
): FavoriteItem {
  const nextLatestPidNum = Math.max(
    parseNumericPid(item.latestAuthorPostPid),
    parseNumericPid(latest.pid),
  );
  const nextLatestPid =
    nextLatestPidNum > 0
      ? String(nextLatestPidNum)
      : latest.pid || item.latestAuthorPostPid;
  const parsedIncomingTime =
    latest.postTime && latest.postTime > 0
      ? latest.postTime
      : parseAuthorPostTime(latest.postDate);
  const prevLatestTime = item.latestAuthorPostTime || 0;
  const nextLatestTime = Math.max(prevLatestTime, parsedIncomingTime) || undefined;
  const nextLatestDate =
    parsedIncomingTime >= prevLatestTime && latest.postDate
      ? latest.postDate
      : item.latestAuthorPostDate || latest.postDate;

  const updated: FavoriteItem = {
    ...item,
    latestAuthorPostPid: nextLatestPid,
    latestAuthorPostDate: nextLatestDate,
    latestAuthorPostTime: nextLatestTime,
    lastUpdateCheckedAt: now,
  };
  updated.hasAuthorUpdate = hasAuthorUpdatedSinceRead(updated);
  return updated;
}

export function observeForumThreadUpdate(
  item: FavoriteItem,
  thread: Pick<NovelThreadSummary, 'author' | 'authorName' | 'lastPoster' | 'lastPostDate'>,
): FavoriteItem {
  const isOpLastPoster =
    Boolean(thread.lastPoster) &&
    Boolean(item.authorName) &&
    thread.lastPoster === item.authorName;
  const lastPostTime = parseAuthorPostTime(thread.lastPostDate);
  const nextAuthor = item.author || thread.author || '';
  if (!isOpLastPoster || lastPostTime <= 0) {
    if (nextAuthor !== item.author) {
      return { ...item, author: nextAuthor };
    }
    return item;
  }
  const prevLatestTime = item.latestAuthorPostTime || 0;
  const updated: FavoriteItem = {
    ...item,
    author: nextAuthor,
    lastPoster: thread.lastPoster,
    latestAuthorPostDate:
      lastPostTime >= prevLatestTime ? thread.lastPostDate : item.latestAuthorPostDate,
    latestAuthorPostTime: Math.max(prevLatestTime, lastPostTime) || undefined,
  };
  updated.hasAuthorUpdate = hasAuthorUpdatedSinceRead(updated);
  return updated;
}

export function inferSectionByFid(fid?: string): {
  contentType: FavoriteContentType;
  sectionName?: string;
} {
  switch (String(fid || '').trim()) {
    case '55':
      return { contentType: 'novel', sectionName: '轻小说/译文区' };
    case '49':
      return { contentType: 'novel', sectionName: '文学区' };
    case '60':
      return { contentType: 'novel', sectionName: 'TXT小说区' };
    case '30':
      return { contentType: 'manga', sectionName: '中文百合漫画区' };
    case '37':
      return { contentType: 'manga', sectionName: '百合漫画图源区' };
    default:
      return { contentType: 'other', sectionName: undefined };
  }
}

export function inferContentTypeFromTitle(title: string): FavoriteContentType {
  const t = String(title || '');
  if (
    /[\[【(（]\s*(?:[^\]】)）]*(?:漫画|漫畫|图源|圖源|短漫|条漫|條漫|四格|生肉|熟肉)[^\]】)）]*)\s*[\]】)）]|(?:汉化组|漢化組|图源区|圖源區|漫画|漫畫)/i.test(
      t,
    )
  ) {
    return 'manga';
  }
  if (
    /[\[【(（]\s*(?:[^\]】)）]*(?:轻小说|輕小說|小说|小說|译文|譯文|翻译|翻譯|自翻|渣翻|机翻|授权|授權|文学|文學|TXT|同人|原创|原創|短篇|中篇|长篇|長篇|中长篇|完结|完結|连载|連載)[^\]】)）]*)\s*[\]】)）]|(?:轻小说|輕小說|译文|譯文|个人翻译|個人翻譯|授权翻译|授權翻譯|更新(?:至|到)?\s*第?\s*[零一二三四五六七八九十百千万两\d]+\s*[话話章回卷]|TXT)/i.test(
      t,
    )
  ) {
    return 'novel';
  }
  if (/[\[【(（]\s*(?:汉化|漢化)\s*[\]】)）]/.test(t)) {
    return 'manga';
  }
  return 'other';
}

export function normalizeFavoriteMetadata(item: FavoriteItem): FavoriteItem {
  const sectionByFid = item.fid ? inferSectionByFid(item.fid) : undefined;
  let nextType: FavoriteContentType = item.contentType;
  let nextSection = item.sectionName;

  if (sectionByFid && sectionByFid.contentType !== 'other') {
    if (nextType === 'other') {
      nextType = sectionByFid.contentType;
    }
    if (!nextSection && sectionByFid.sectionName) {
      nextSection = sectionByFid.sectionName;
    }
  } else if (nextType === 'other') {
    const inferred = inferContentTypeFromTitle(item.title);
    if (inferred !== 'other') {
      nextType = inferred;
    }
  }

  if (nextType === item.contentType && nextSection === item.sectionName) {
    return item;
  }
  return {
    ...item,
    contentType: nextType,
    sectionName: nextSection,
  };
}

export function extractTagsFromTitle(title: string): string[] {
  const tags: string[] = [];
  const seen = new Set<string>();
  const regex = /[\[【]([^\]】]{1,24})[\]】]/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(String(title || ''))) !== null) {
    const tag = match[1].trim();
    if (tag && !seen.has(tag)) {
      seen.add(tag);
      tags.push(tag);
    }
  }
  return tags;
}

function parseTimestamp(raw: unknown, fallback: number): { timestamp: number; dateText?: string } {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
    const ms = raw < 1e11 ? raw * 1000 : raw;
    return { timestamp: ms };
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) {
      return { timestamp: fallback };
    }
    if (/^\d{9,13}$/.test(trimmed)) {
      const n = parseInt(trimmed, 10);
      const ms = n < 1e11 ? n * 1000 : n;
      return { timestamp: ms };
    }
    const parsed = Date.parse(trimmed.replace(/\s+/g, 'T'));
    if (Number.isFinite(parsed)) {
      return { timestamp: parsed, dateText: trimmed };
    }
    const parsedLoose = Date.parse(trimmed);
    if (Number.isFinite(parsedLoose)) {
      return { timestamp: parsedLoose, dateText: trimmed };
    }
    return { timestamp: fallback, dateText: trimmed };
  }
  return { timestamp: fallback };
}

export function sanitizePoisonedFavoriteAuthors(
  items: FavoriteItem[],
  ownerUid?: string,
): { items: FavoriteItem[]; changed: boolean } {
  const poisonedUids = new Set<string>();
  const cleanOwner = String(ownerUid || '').trim();
  if (cleanOwner) {
    poisonedUids.add(cleanOwner);
  }

  // Discuz myfavthread API previously returned the bookmarker's own uid as raw.uid;
  // if a single uid appears across >= 3 distinct authorNames on synced/remote items, it is poisoned.
  const namesByUid = new Map<string, Set<string>>();
  for (const item of items) {
    if (!item || (item.source !== 'remote' && item.source !== 'synced')) continue;
    const uid = String(item.author || '').trim();
    const name = String(item.authorName || '').trim();
    if (!uid || !name || name === '匿名' || name === '未知作者') continue;
    let set = namesByUid.get(uid);
    if (!set) {
      set = new Set<string>();
      namesByUid.set(uid, set);
    }
    set.add(name);
  }
  for (const [uid, names] of namesByUid.entries()) {
    if (names.size >= 3) {
      poisonedUids.add(uid);
    }
  }

  if (poisonedUids.size === 0) {
    return { items, changed: false };
  }

  let changed = false;
  const next = items.map((item) => {
    if (!item) return item;
    if (
      (item.source === 'remote' || item.source === 'synced') &&
      item.author &&
      poisonedUids.has(item.author.trim())
    ) {
      changed = true;
      return { ...item, author: '' };
    }
    return item;
  });
  return { items: changed ? next : items, changed };
}

export function parseFavoriteThreadsFromApi(jsonText: string): FavoriteItem[] {
  let data: any;
  try {
    data = JSON.parse(String(jsonText || '{}'));
  } catch {
    return [];
  }
  const list = data?.Variables?.list;
  if (!Array.isArray(list)) {
    return [];
  }

  const memberUid = data?.Variables?.member_uid ? String(data.Variables.member_uid).trim() : '';
  const items: FavoriteItem[] = [];
  for (const raw of list) {
    if (!raw || typeof raw !== 'object') continue;
    const id = String(raw.id || raw.tid || '').trim();
    if (!id) continue;

    const favId = raw.favid ? String(raw.favid).trim() : undefined;
    const title = String(raw.title || '').trim() || `主题 ${id}`;
    const authorName = String(raw.author || raw.authorName || '').trim() || '未知作者';
    // In Discuz myfavthread API, raw.uid is the favorite owner's UID, NOT the thread OP's UID!
    const rawAuthorId = raw.authorid ? String(raw.authorid).trim() : '';
    const author = rawAuthorId && rawAuthorId !== memberUid ? rawAuthorId : '';
    const fid = raw.fid ? String(raw.fid).trim() : undefined;

    const sectionInfo = fid ? inferSectionByFid(fid) : undefined;
    const contentType: FavoriteContentType =
      sectionInfo && sectionInfo.contentType !== 'other'
        ? sectionInfo.contentType
        : inferContentTypeFromTitle(title);

    const { timestamp, dateText } = parseTimestamp(raw.dateline, 0);
    const tags = extractTagsFromTitle(title);

    items.push({
      id,
      favId,
      title,
      author,
      authorName,
      fid,
      sectionName: sectionInfo?.sectionName,
      contentType,
      tags,
      addedAt: timestamp,
      addedDateText: dateText,
      readStatus: 'unread',
      source: 'remote',
    });
  }
  return items;
}

export function parseFavoriteThreadsFromHtml(html: string): FavoriteItem[] {
  const root = parse(String(html || ''));
  const nodes = root.querySelectorAll('#favorite_ul li[id^="fav_"], li[id^="fav_"]');
  const items: FavoriteItem[] = [];

  for (const li of nodes) {
    const favId = li.id.replace(/^fav_/, '').trim() || undefined;
    const threadLink = li.querySelector('a[href*="thread-"], a[href*="tid="]');
    if (!threadLink) continue;

    const href = threadLink.getAttribute('href') || '';
    const threadMatch = href.match(/thread-(\d+)-/i) || href.match(/[?&]tid=(\d+)/i);
    const id = threadMatch ? threadMatch[1] : '';
    if (!id) continue;

    const title = threadLink.text.replace(/\s+/g, ' ').trim();
    const authorLink = li.querySelector('a[href*="space-uid-"], a[href*="uid="]');
    const authorHref = authorLink?.getAttribute('href') || '';
    const uidMatch = authorHref.match(/space-uid-(\d+)/i) || authorHref.match(/[?&]uid=(\d+)/i);
    const author = uidMatch ? uidMatch[1] : '';
    const authorName = authorLink ? authorLink.text.trim() : '';

    const dateTextRaw = li.querySelector('span.xg1')?.text.trim() || '';
    const { timestamp, dateText } = parseTimestamp(dateTextRaw, 0);

    const fidLink = li.querySelector('a[href*="forum-"], a[href*="fid="]');
    const fidHref = fidLink?.getAttribute('href') || '';
    const fidMatch = fidHref.match(/forum-(\d+)-/i) || fidHref.match(/[?&]fid=(\d+)/i);
    const fid = fidMatch ? fidMatch[1] : undefined;

    const sectionInfo = fid ? inferSectionByFid(fid) : undefined;
    const contentType: FavoriteContentType =
      sectionInfo && sectionInfo.contentType !== 'other'
        ? sectionInfo.contentType
        : inferContentTypeFromTitle(title);

    items.push({
      id,
      favId,
      title,
      author,
      authorName,
      fid,
      sectionName: sectionInfo?.sectionName,
      contentType,
      tags: extractTagsFromTitle(title),
      addedAt: timestamp,
      addedDateText: dateText || (dateTextRaw || undefined),
      readStatus: 'unread',
      source: 'remote',
    });
  }

  return items;
}

function applyProgressToItem(
  item: FavoriteItem,
  mangaProgress?: Record<string, number>,
  novelProgress?: Record<string, NovelReadProgressEntry>,
): FavoriteItem {
  const np = novelProgress?.[item.id];
  if (np) {
    const lastReadAt = Math.max(item.lastReadAt || 0, np.updatedAt || 0) || undefined;
    const lastReadSummary = np.chapterTitle
      ? `P.${np.page} · ${np.chapterTitle}`
      : `P.${np.page}`;
    const readStatus: FavoriteReadStatus =
      item.readStatus === 'unread' ? 'reading' : item.readStatus;

    const prevBasePid = parseNumericPid(item.lastReadAuthorPostPid);
    const seenPid = parseNumericPid(np.lastSeenAuthorPid);
    const nextBasePid =
      seenPid > prevBasePid ? String(seenPid) : item.lastReadAuthorPostPid;

    const prevBaseTime = item.lastReadAuthorPostTime || 0;
    const seenTime = np.lastSeenAuthorPostTime || 0;
    const nextBaseTime = Math.max(prevBaseTime, seenTime) || undefined;
    const nextBaseDate =
      seenTime >= prevBaseTime && np.lastSeenAuthorPostDate
        ? np.lastSeenAuthorPostDate
        : item.lastReadAuthorPostDate;

    const nextMaxPage =
      Math.max(item.lastReadMaxPage || 0, np.lastSeenMaxPage || 0) || undefined;

    const updated: FavoriteItem = {
      ...item,
      lastReadAt,
      lastReadSummary,
      readStatus,
      lastReadAuthorPostPid: nextBasePid,
      lastReadAuthorPostDate: nextBaseDate,
      lastReadAuthorPostTime: nextBaseTime,
      lastReadMaxPage: nextMaxPage,
    };
    updated.hasAuthorUpdate = hasAuthorUpdatedSinceRead(updated);
    return updated;
  }

  const mp = mangaProgress?.[item.id];
  if (typeof mp === 'number' && mp > 0) {
    const readStatus: FavoriteReadStatus =
      item.readStatus === 'unread' ? 'reading' : item.readStatus;
    return {
      ...item,
      lastReadSummary: `第 ${mp} 页`,
      readStatus,
    };
  }

  return item;
}

export function mergeFavoriteLists(
  remote: FavoriteItem[],
  local: FavoriteItem[],
  deletedMap: Record<string, number> = {},
  mangaProgress?: Record<string, number>,
  novelProgress?: Record<string, NovelReadProgressEntry>,
): FavoriteItem[] {
  const localMap = new Map<string, FavoriteItem>();
  for (const item of local) {
    if (item && item.id) {
      localMap.set(item.id, item);
    }
  }

  const mergedMap = new Map<string, FavoriteItem>();

  for (const rItem of remote) {
    if (!rItem || !rItem.id) continue;
    const deletedAt = deletedMap[rItem.id];
    if (
      typeof deletedAt === 'number' &&
      (rItem.addedAt <= 0 || rItem.addedAt <= deletedAt)
    ) {
      continue;
    }

    const lItem = localMap.get(rItem.id);
    if (lItem) {
      const fid = rItem.fid || lItem.fid;
      const sectionByFid = fid ? inferSectionByFid(fid) : undefined;
      const contentType: FavoriteContentType =
        rItem.fid && sectionByFid && sectionByFid.contentType !== 'other'
          ? sectionByFid.contentType
          : lItem.contentType !== 'other'
          ? lItem.contentType
          : rItem.contentType !== 'other'
          ? rItem.contentType
          : inferContentTypeFromTitle(rItem.title || lItem.title);

      const sectionName =
        rItem.sectionName || lItem.sectionName || sectionByFid?.sectionName;

      const merged: FavoriteItem = {
        ...lItem,
        ...rItem,
        favId: rItem.favId || lItem.favId,
        author: lItem.author || rItem.author,
        authorName:
          rItem.authorName && rItem.authorName !== '未知作者'
            ? rItem.authorName
            : lItem.authorName || rItem.authorName,
        fid,
        sectionName,
        contentType,
        tags: lItem.tags && lItem.tags.length > 0 ? [...lItem.tags] : [...rItem.tags],
        customTags: lItem.customTags ? [...lItem.customTags] : undefined,
        addedAt: lItem.addedAt || rItem.addedAt,
        addedDateText: rItem.addedDateText || lItem.addedDateText,
        lastReadAt: lItem.lastReadAt ?? rItem.lastReadAt,
        readStatus: lItem.readStatus || rItem.readStatus,
        lastReadSummary: lItem.lastReadSummary || rItem.lastReadSummary,
        lastReadAuthorPostPid: lItem.lastReadAuthorPostPid,
        lastReadAuthorPostDate: lItem.lastReadAuthorPostDate,
        lastReadAuthorPostTime: lItem.lastReadAuthorPostTime,
        lastReadMaxPage: lItem.lastReadMaxPage,
        latestAuthorPostPid: lItem.latestAuthorPostPid,
        latestAuthorPostDate: lItem.latestAuthorPostDate,
        latestAuthorPostTime: lItem.latestAuthorPostTime,
        lastPoster: lItem.lastPoster,
        hasAuthorUpdate: lItem.hasAuthorUpdate,
        lastUpdateCheckedAt: lItem.lastUpdateCheckedAt,
        source: 'synced',
      };
      mergedMap.set(rItem.id, applyProgressToItem(normalizeFavoriteMetadata(merged), mangaProgress, novelProgress));
    } else {
      mergedMap.set(rItem.id, applyProgressToItem(normalizeFavoriteMetadata({ ...rItem }), mangaProgress, novelProgress));
    }
  }

  for (const lItem of local) {
    if (!lItem || !lItem.id) continue;
    if (mergedMap.has(lItem.id)) continue;
    if (typeof deletedMap[lItem.id] === 'number') continue;
    mergedMap.set(lItem.id, applyProgressToItem(normalizeFavoriteMetadata({ ...lItem }), mangaProgress, novelProgress));
  }

  return Array.from(mergedMap.values()).sort((a, b) => (b.addedAt || 0) - (a.addedAt || 0));
}

export function toggleFavoriteInList(
  list: FavoriteItem[],
  deletedMap: Record<string, number>,
  input: {
    id: string;
    title: string;
    author?: string;
    authorName?: string;
    fid?: string;
    contentType?: FavoriteContentType;
  },
  now: number = Date.now(),
): {
  favorites: FavoriteItem[];
  deletedFavoriteIds: Record<string, number>;
  isFavorited: boolean;
  removedFavId?: string;
} {
  const existing = list.find((item) => item.id === input.id);
  const nextDeleted = { ...deletedMap };

  if (existing) {
    nextDeleted[input.id] = now;
    return {
      favorites: list.filter((item) => item.id !== input.id),
      deletedFavoriteIds: nextDeleted,
      isFavorited: false,
      removedFavId: existing.favId,
    };
  }

  delete nextDeleted[input.id];
  const sectionInfo = input.fid ? inferSectionByFid(input.fid) : undefined;
  const contentType: FavoriteContentType =
    input.contentType ||
    (sectionInfo && sectionInfo.contentType !== 'other'
      ? sectionInfo.contentType
      : inferContentTypeFromTitle(input.title));

  const newItem: FavoriteItem = {
    id: input.id,
    title: input.title,
    author: input.author || '',
    authorName: input.authorName || '匿名',
    fid: input.fid,
    sectionName: sectionInfo?.sectionName,
    contentType,
    tags: extractTagsFromTitle(input.title),
    addedAt: now,
    readStatus: 'unread',
    source: 'local',
  };

  return {
    favorites: [newItem, ...list],
    deletedFavoriteIds: nextDeleted,
    isFavorited: true,
  };
}

export function updateFavoriteTagsInList(
  list: FavoriteItem[],
  id: string,
  tags: string[],
): FavoriteItem[] {
  const cleaned: string[] = [];
  const seen = new Set<string>();
  for (const tag of tags) {
    const t = String(tag || '').trim();
    if (t && !seen.has(t)) {
      seen.add(t);
      cleaned.push(t);
    }
  }
  return list.map((item) => (item.id === id ? { ...item, tags: cleaned } : item));
}

export function updateFavoriteCustomTagsInList(
  list: FavoriteItem[],
  id: string,
  customTags: string[],
): FavoriteItem[] {
  const cleaned: string[] = [];
  const seen = new Set<string>();
  for (const tag of customTags) {
    const t = String(tag || '').trim();
    if (t && !seen.has(t)) {
      seen.add(t);
      cleaned.push(t);
    }
  }
  return list.map((item) => (item.id === id ? { ...item, customTags: cleaned } : item));
}

export function updateFavoriteReadStatusInList(
  list: FavoriteItem[],
  id: string,
  readStatus: FavoriteReadStatus,
  now: number = Date.now(),
): FavoriteItem[] {
  return list.map((item) => {
    if (item.id !== id) return item;
    if (readStatus === 'finished') {
      const nextBasePid = item.latestAuthorPostPid || item.lastReadAuthorPostPid;
      const nextBaseTime =
        Math.max(item.latestAuthorPostTime || 0, item.lastReadAuthorPostTime || 0, now) ||
        undefined;
      const nextBaseDate = item.latestAuthorPostDate || item.lastReadAuthorPostDate;
      return {
        ...item,
        readStatus,
        lastReadAt: Math.max(item.lastReadAt || 0, now),
        lastReadAuthorPostPid: nextBasePid,
        lastReadAuthorPostDate: nextBaseDate,
        lastReadAuthorPostTime: nextBaseTime,
        hasAuthorUpdate: false,
      };
    }
    return {
      ...item,
      readStatus,
      lastReadAt: readStatus !== 'unread' ? item.lastReadAt || now : item.lastReadAt,
    };
  });
}

export function collectFavoriteTags(items: FavoriteItem[]): string[] {
  const counts = new Map<string, number>();
  for (const item of items) {
    for (const tag of item.tags || []) {
      const t = tag.trim();
      if (t) {
        counts.set(t, (counts.get(t) || 0) + 1);
      }
    }
  }
  return Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'zh-CN'))
    .map(([tag]) => tag);
}

export function filterAndSortFavorites(
  items: FavoriteItem[],
  filter: FavoriteFilterState,
  options?: { transformText?: (text: string) => string },
): FavoriteItem[] {
  const keyword = (filter.keyword || '').trim().toLowerCase();
  const category = filter.category || 'all';
  const updatedOnly = Boolean(filter.updatedOnly);
  const transformText = options?.transformText;

  const filtered = items.filter((item) => {
    if (filter.contentType !== 'all' && item.contentType !== filter.contentType) {
      return false;
    }
    if (filter.fid !== 'all' && (item.fid || '') !== filter.fid) {
      return false;
    }
    if (filter.readStatus !== 'all' && item.readStatus !== filter.readStatus) {
      return false;
    }
    if (updatedOnly && !item.hasAuthorUpdate) {
      return false;
    }
    if (category !== 'all') {
      const cats = classifyFavoriteCategories(item);
      if (!cats.includes(category)) {
        return false;
      }
    }
    if (filter.tag !== 'all') {
      const hasLegacyTag = (item.tags || []).includes(filter.tag);
      const hasCustomTag = (item.customTags || []).includes(filter.tag);
      if (!hasLegacyTag && !hasCustomTag) {
        return false;
      }
    }
    if (keyword) {
      const rawParts = [
        item.title,
        item.authorName,
        item.sectionName || '',
        ...classifyFavoriteCategories(item),
        ...(item.customTags || []),
        ...(item.tags || []),
      ];
      const haystack = rawParts.join(' ').toLowerCase();
      if (!haystack.includes(keyword)) {
        if (!transformText) {
          return false;
        }
        const convertedHaystack = [
          transformText(item.title),
          transformText(item.authorName),
          item.sectionName ? transformText(item.sectionName) : '',
        ]
          .join(' ')
          .toLowerCase();
        if (!convertedHaystack.includes(keyword)) {
          return false;
        }
      }
    }
    return true;
  });

  const sorted = [...filtered];
  sorted.sort((a, b) => {
    switch (filter.sortOrder) {
      case 'authorUpdatedDesc': {
        const updateFlagDiff = Number(Boolean(b.hasAuthorUpdate)) - Number(Boolean(a.hasAuthorUpdate));
        if (updateFlagDiff !== 0) return updateFlagDiff;
        const timeDiff = (b.latestAuthorPostTime || 0) - (a.latestAuthorPostTime || 0);
        if (timeDiff !== 0) return timeDiff;
        return (b.addedAt || 0) - (a.addedAt || 0);
      }
      case 'recentRead': {
        const diff = (b.lastReadAt || 0) - (a.lastReadAt || 0);
        return diff !== 0 ? diff : (b.addedAt || 0) - (a.addedAt || 0);
      }
      case 'titleAsc': {
        const titleA = transformText ? transformText(a.title) : a.title;
        const titleB = transformText ? transformText(b.title) : b.title;
        return titleA.localeCompare(titleB, 'zh-CN');
      }
      case 'authorAsc': {
        const authorA = transformText ? transformText(a.authorName) : a.authorName;
        const authorB = transformText ? transformText(b.authorName) : b.authorName;
        return authorA.localeCompare(authorB, 'zh-CN');
      }
      case 'addedDesc':
      default:
        return (b.addedAt || 0) - (a.addedAt || 0);
    }
  });

  return sorted;
}

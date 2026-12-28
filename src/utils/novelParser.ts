import { parse, HTMLElement, Node, TextNode, NodeType } from 'node-html-parser';
import { NO_CACHE_LIST, buildFindPostUrl } from '../constants/urls';
import type {
  NovelBlock,
  NovelPagedSlice,
  NovelPost,
  NovelThreadSummary,
  NovelTocEntry,
  NovelTypeCategory,
  ParsedNovelForumPage,
  ParsedNovelThreadPage,
} from '../constants/types';

export function parseDiscuzDateToMs(raw?: string): number {
  const trimmed = cleanText(String(raw || ''));
  if (!trimmed) return 0;
  if (/^\d{9,13}$/.test(trimmed)) {
    const n = parseInt(trimmed, 10);
    return n < 1e11 ? n * 1000 : n;
  }
  const m = trimmed.match(
    /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?/,
  );
  if (m) {
    const year = parseInt(m[1], 10);
    const month = parseInt(m[2], 10);
    const day = parseInt(m[3], 10);
    const hour = m[4] ? parseInt(m[4], 10) : 0;
    const min = m[5] ? parseInt(m[5], 10) : 0;
    const sec = m[6] ? parseInt(m[6], 10) : 0;
    const dt = new Date(year, month - 1, day, hour, min, sec).getTime();
    return Number.isFinite(dt) ? dt : 0;
  }
  const parsed = Date.parse(trimmed);
  return Number.isFinite(parsed) ? parsed : 0;
}

export function normalizeFloorLabel(raw: string, fallbackIdx: number): string {
  const cleaned = cleanText(String(raw || ''));
  if (!cleaned) {
    return `${fallbackIdx + 1}#`;
  }
  if (/^\d+$/.test(cleaned)) {
    return `${cleaned}#`;
  }
  return cleaned;
}

export function isCompletedNovelThread(
  thread: Pick<NovelThreadSummary, 'title' | 'typeName'>,
): boolean {
  const combined = `${thread.typeName || ''} ${thread.title || ''}`.trim();
  if (!combined) return false;
  // Strip negation/ongoing phrases so "未完结", "连载中", or "非最终话" never false-match
  const sanitized = combined.replace(
    /未完结|未完結|未完|连载中|連載中|更新中|不定期更新|缓慢更新|坑了|停更|(?:非|并非|不是|距离|期待|预告|即将|接近)\s*(?:最终|最終)[话話回章]|(?:最终|最終)[话話回章]预告|(?:即将|接近)\s*大(?:结局|結局)/gi,
    '',
  );
  if (
    /(?:已?完结|已?完結|完结篇|完结版|全文完|最终[话話回章]|最終[話回章]|大结局|大結局|[\[【(（]\s*(?:完|end|fin|completed?)\s*[\]】)）])/i.test(
      sanitized,
    )
  ) {
    return true;
  }
  if (/(?:更新(?:至|到)?\s*第?\s*[零一二三四五六七八九十百千万两\d]+|更至\s*第?\s*[零一二三四五六七八九十百千万两\d]+)/.test(combined)) {
    return false;
  }
  if (/全一[卷册话回話]|全\s*\d+\s*[卷册话回話]\s*完/i.test(sanitized)) {
    return true;
  }
  return false;
}

export function shouldUseDocCache(
  url: string,
  method: string = 'GET',
  skipCache: boolean = false,
  noCacheList: readonly string[] = NO_CACHE_LIST,
): boolean {
  if (skipCache) {
    return false;
  }
  const normalizedMethod = (method || 'GET').trim().toUpperCase();
  if (normalizedMethod !== 'GET') {
    return false;
  }
  for (const pattern of noCacheList) {
    if (pattern && url.includes(pattern)) {
      return false;
    }
  }
  return true;
}

function decodeUtf8Bytes(bytes: number[]): string {
  if (typeof TextDecoder !== 'undefined') {
    return new TextDecoder().decode(new Uint8Array(bytes));
  }
  let pct = '';
  for (const b of bytes) {
    pct += '%' + b.toString(16).padStart(2, '0');
  }
  try {
    return decodeURIComponent(pct);
  } catch {
    return bytes.map((b) => String.fromCharCode(b)).join('');
  }
}

export function decodeYjsEmail(encoded: string): string {
  if (!encoded || encoded.length < 4) {
    return '';
  }
  const key = parseInt(encoded.slice(0, 2), 16);
  if (Number.isNaN(key)) {
    return '';
  }
  const encodedChars = encoded.slice(2).match(/.{1,2}/g);
  if (!encodedChars) {
    return '';
  }
  let result = '';
  for (let i = 0; i < encodedChars.length; i++) {
    const charCode = parseInt(encodedChars[i], 16) ^ key;
    if (Number.isNaN(charCode)) {
      continue;
    }
    if (charCode >= 0x80) {
      let bytesCount = 2;
      if (charCode >= 0xf0) bytesCount = 4;
      else if (charCode >= 0xe0) bytesCount = 3;
      const multibyte = [charCode];
      for (let j = 1; j < bytesCount && i + 1 < encodedChars.length; j++) {
        i++;
        multibyte.push(parseInt(encodedChars[i], 16) ^ key);
      }
      result += decodeUtf8Bytes(multibyte);
    } else {
      result += String.fromCharCode(charCode);
    }
  }
  return result;
}

export function replaceDecryptEmailInRoot(root: HTMLElement): void {
  const elements = root.querySelectorAll('a.__yjs_email__');
  for (const el of elements) {
    const encryptedEmail = el.getAttribute('data-yjsemail') || '';
    const decryptedEmail = decodeYjsEmail(encryptedEmail);
    el.replaceWith(new TextNode(decryptedEmail));
  }
}

function extractUidFromHref(href: string): string {
  if (!href) return '';
  const spaceMatch = href.match(/space-uid-(\d+)/i);
  if (spaceMatch) return spaceMatch[1];
  const queryMatch = href.match(/[?&](?:uid|authorid)=(\d+)/i);
  if (queryMatch) return queryMatch[1];
  return '';
}

function extractTidFromHref(href: string): string {
  if (!href) return '';
  const threadMatch = href.match(/thread-(\d+)-/i);
  if (threadMatch) return threadMatch[1];
  const queryMatch = href.match(/[?&]tid=(\d+)/i);
  if (queryMatch) return queryMatch[1];
  return '';
}

function extractFidFromHref(href: string): string {
  if (!href) return '';
  const forumMatch = href.match(/forum-(\d+)-/i);
  if (forumMatch) return forumMatch[1];
  const queryMatch = href.match(/[?&]fid=(\d+)/i);
  if (queryMatch) return queryMatch[1];
  return '';
}

function cleanText(text: string): string {
  return text.replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
}

function extractTextExcluding(node: Node, excluded: Node | null): string {
  if (node === excluded) return '';
  if (node.nodeType === NodeType.TEXT_NODE) return node.text;
  if (node.nodeType !== NodeType.ELEMENT_NODE) return '';
  let out = '';
  for (const child of node.childNodes) {
    out += extractTextExcluding(child, excluded);
  }
  return out;
}

function parsePagination(root: HTMLElement, fallbackCurrentPage: number): {
  currentPage: number;
  maxPage: number;
  hasNextPage: boolean;
} {
  const pg = root.querySelector('div.pg');
  if (!pg) {
    return { currentPage: fallbackCurrentPage, maxPage: fallbackCurrentPage, hasNextPage: false };
  }
  const hasNextPage = Boolean(pg.querySelector('a.nxt'));
  const strongText = pg.querySelector('strong')?.text.trim() || '';
  const strongNum = parseInt(strongText, 10);
  const currentPage = Number.isFinite(strongNum) && strongNum > 0 ? strongNum : fallbackCurrentPage;

  let maxPage = currentPage;

  const lastLink = pg.querySelector('a.last');
  if (lastLink) {
    const lastTextNum = parseInt(lastLink.text.replace(/[^\d]/g, ''), 10);
    if (Number.isFinite(lastTextNum) && lastTextNum > maxPage) {
      maxPage = lastTextNum;
    }
    const lastHref = lastLink.getAttribute('href') || '';
    const hrefMatch = lastHref.match(/[?&]page=(\d+)/i) || lastHref.match(/forum-\d+-(\d+)\.html/i) || lastHref.match(/thread-\d+-(\d+)-/i);
    if (hrefMatch) {
      const n = parseInt(hrefMatch[1], 10);
      if (Number.isFinite(n) && n > maxPage) {
        maxPage = n;
      }
    }
  }

  const labelSpan = pg.querySelector('label span');
  if (labelSpan) {
    const titleOrText = `${labelSpan.getAttribute('title') || ''} ${labelSpan.text}`;
    const spanMatch = titleOrText.match(/(\d+)/);
    if (spanMatch) {
      const n = parseInt(spanMatch[1], 10);
      if (Number.isFinite(n) && n > maxPage) {
        maxPage = n;
      }
    }
  }

  for (const node of pg.querySelectorAll('a, strong')) {
    const raw = node.text.trim();
    if (/^\d+$/.test(raw)) {
      const n = parseInt(raw, 10);
      if (n > maxPage) {
        maxPage = n;
      }
    }
  }

  if (hasNextPage && maxPage <= currentPage) {
    maxPage = currentPage + 1;
  }

  return { currentPage, maxPage, hasNextPage };
}

export function parseNovelForumPage(
  html: string,
  fid: string,
  currentPage: number = 1,
): ParsedNovelForumPage {
  const root = parse(String(html || ''));
  replaceDecryptEmailInRoot(root);

  const typeCategories: NovelTypeCategory[] = [];
  const seenTypeIds = new Set<string>();
  const categoryLinks = root.querySelectorAll('ul#thread_types > li > a, ul#thread_types li a');
  for (const a of categoryLinks) {
    const href = a.getAttribute('href') || '';
    const typeMatch = href.match(/[?&]typeid=(\d+)/i);
    const id = typeMatch ? typeMatch[1] : '';
    if (seenTypeIds.has(id)) {
      continue;
    }
    seenTypeIds.add(id);

    const countSpan = a.querySelector('span.xg1.num') || a.querySelector('span.num');
    let count: number | undefined;
    if (countSpan) {
      const parsedCount = parseInt(countSpan.text.replace(/[^\d]/g, ''), 10);
      if (Number.isFinite(parsedCount)) {
        count = parsedCount;
      }
    }
    const nameText = countSpan ? extractTextExcluding(a, countSpan) : a.text;
    const name = cleanText(nameText);
    if (name) {
      typeCategories.push(count !== undefined ? { id, name, count } : { id, name });
    }
  }

  const threads: NovelThreadSummary[] = [];
  const tbodyElements = root.querySelectorAll('tbody[id^="normalthread_"]');
  for (const tbody of tbodyElements) {
    const titleLink = tbody.querySelector('th a.s.xst') || tbody.querySelector('th a.xst');
    if (!titleLink) {
      continue;
    }
    const rawId = tbody.id.split('_')[1] || '';
    const tid = rawId || extractTidFromHref(titleLink.getAttribute('href') || '');
    if (!tid) {
      continue;
    }

    const title = cleanText(titleLink.text);
    const typeLink = tbody.querySelector('th em a[href*="typeid="]');
    const typeIdMatch = (typeLink?.getAttribute('href') || '').match(/[?&]typeid=(\d+)/i);
    const typeId = typeIdMatch ? typeIdMatch[1] : undefined;
    const typeName = typeLink ? cleanText(typeLink.text) : undefined;

    const isDigest = Boolean(
      tbody.querySelector('img[alt*="digest"], img[src*="digest"], img[title*="精华"]'),
    );

    const byCells = tbody.querySelectorAll('td.by');
    const authorCell = byCells[0];
    const lastCell = byCells[1];

    const authorLink = authorCell?.querySelector('cite a');
    const author = extractUidFromHref(authorLink?.getAttribute('href') || '');
    const authorName = cleanText(authorLink?.text || '') || '匿名';

    const pubSpan = authorCell?.querySelector('em span') || authorCell?.querySelector('em');
    const publishDate = cleanText(
      pubSpan?.getAttribute('title') || pubSpan?.text || '',
    );

    const lastPosterLink = lastCell?.querySelector('cite a');
    const lastPoster = lastPosterLink ? cleanText(lastPosterLink.text) : undefined;
    const lastDateEl =
      lastCell?.querySelector('em a') ||
      lastCell?.querySelector('em span') ||
      lastCell?.querySelector('em');
    const lastPostDate =
      cleanText(lastDateEl?.getAttribute('title') || lastDateEl?.text || '') || publishDate;

    const numCell = tbody.querySelector('td.num');
    const replies = parseInt(numCell?.querySelector('a')?.text.replace(/[^\d]/g, '') || '0', 10) || 0;
    const views = parseInt(numCell?.querySelector('em')?.text.replace(/[^\d]/g, '') || '0', 10) || 0;

    threads.push({
      id: tid,
      fid,
      title,
      typeId,
      typeName,
      author,
      authorName,
      publishDate,
      lastPostDate,
      lastPoster,
      replies,
      views,
      isDigest,
    });
  }

  const pagination = parsePagination(root, currentPage);

  return {
    fid,
    threads,
    typeCategories,
    currentPage: pagination.currentPage,
    maxPage: pagination.maxPage,
    hasNextPage: pagination.hasNextPage,
  };
}

export function parseNovelSearchResult(html: string): {
  threads: NovelThreadSummary[];
  nextPageUrl: string;
} {
  const root = parse(String(html || ''));
  replaceDecryptEmailInRoot(root);

  const rawNextHref = root.querySelector('div.pg a.nxt')?.getAttribute('href') || '';
  const nextPageUrl = rawNextHref.replace(/&amp;/g, '&').trim();

  const threads: NovelThreadSummary[] = [];
  const items = root.querySelectorAll('li.pbw');
  for (const item of items) {
    const titleEl = item.querySelector('h3 a') || item.querySelector('h3');
    if (!titleEl) {
      continue;
    }
    const titleHref = item.querySelector('h3 a')?.getAttribute('href') || '';
    const tid = (item.getAttribute('id') || '').trim() || extractTidFromHref(titleHref);
    if (!tid) {
      continue;
    }
    const title = cleanText(titleEl.text);

    const authorLink = item.querySelector(
      'a[href*="space-uid-"], a[href*="uid="]',
    );
    const author = extractUidFromHref(authorLink?.getAttribute('href') || '');
    const authorName = cleanText(authorLink?.text || '') || '匿名';

    const forumLink = item.querySelector(
      'a[href*="forum-"], a[href*="fid="]',
    );
    const fid = extractFidFromHref(forumLink?.getAttribute('href') || '') || '55';

    const paragraphs = item.querySelectorAll('p');
    let publishDate = '';
    const metaParagraph =
      paragraphs.find((p) => Boolean(p.querySelector('a[href*="uid"]'))) ||
      paragraphs[paragraphs.length - 1];
    if (metaParagraph) {
      const spans = metaParagraph.querySelectorAll('span');
      for (const span of spans) {
        if (!span.querySelector('a')) {
          const candidate = cleanText(span.getAttribute('title') || span.text);
          if (candidate) {
            publishDate = candidate;
            break;
          }
        }
      }
      if (!publishDate) {
        const dateMatch = metaParagraph.text.match(/\d{4}-\d{1,2}-\d{1,2}(?:\s+\d{1,2}:\d{2})?/);
        if (dateMatch) {
          publishDate = dateMatch[0];
        }
      }
    }

    let replies = 0;
    let views = 0;
    for (const p of paragraphs) {
      const txt = p.text;
      const repMatch = txt.match(/(\d+)\s*个回复/);
      const viewMatch = txt.match(/(\d+)\s*次查看/);
      if (repMatch) replies = parseInt(repMatch[1], 10) || 0;
      if (viewMatch) views = parseInt(viewMatch[1], 10) || 0;
    }

    threads.push({
      id: tid,
      fid,
      title,
      author,
      authorName,
      publishDate,
      lastPostDate: publishDate,
      replies,
      views,
    });
  }

  return { threads, nextPageUrl };
}

function normalizeImageUrl(rawUrl: string): string | null {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) return null;
  if (/^(?:data:|blob:|javascript:)/i.test(trimmed)) return null;
  if (
    /(?:^|\/)(?:static\/image\/|smilies\/|uc_server\/)|smiley|none\.gif(?:\?|$)|avatar\.php|^(?:\/)?(?:common|block)\//i.test(
      trimmed,
    ) ||
    /bbs\.yamibo\.com\/(?:static\/|template\/.*\/common\/|data\/attachment\/common\/)/i.test(
      trimmed,
    )
  ) {
    return null;
  }
  if (trimmed.startsWith('//')) {
    return `https:${trimmed}`;
  }
  if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
    return trimmed;
  }
  if (trimmed.startsWith('/')) {
    return `https://bbs.yamibo.com${trimmed}`;
  }
  return `https://bbs.yamibo.com/${trimmed}`;
}

function isHiddenOrAntiCopyElement(el: HTMLElement): boolean {
  const tag = (el.rawTagName || '').toLowerCase();
  if (tag === 'script' || tag === 'style' || tag === 'noscript') {
    return true;
  }
  if (el.classList.contains('jammer') || el.classList.contains('pstatus')) {
    return true;
  }
  const style = (el.getAttribute('style') || '').toLowerCase();
  if (
    /display\s*:\s*none/.test(style) ||
    /visibility\s*:\s*hidden/.test(style) ||
    /font-size\s*:\s*0(?:px|pt|em|rem)?\b/.test(style)
  ) {
    return true;
  }
  return false;
}

function isSpoilerElement(el: HTMLElement): boolean {
  if (
    el.classList.contains('spoiler') ||
    el.classList.contains('showhide')
  ) {
    return true;
  }
  const onclick = (el.getAttribute('onclick') || '').toLowerCase();
  if (onclick.includes('toggle')) {
    return true;
  }
  const colorAttr = (el.getAttribute('color') || '').trim().toLowerCase();
  if (colorAttr === 'white' || colorAttr === '#fff' || colorAttr === '#ffffff') {
    return true;
  }
  const style = (el.getAttribute('style') || '').toLowerCase();
  const fgWhite = /(?<![a-z-])color\s*:\s*(?:#fff(?:fff)?\b|white\b|rgb\(\s*255\s*,\s*255\s*,\s*255\s*\))/.test(
    style,
  );
  const bgDark = /background(?:-color)?\s*:\s*(?:#000(?:000)?\b|black\b)/.test(style);
  const fgDark = /(?<![a-z-])color\s*:\s*(?:#000(?:000)?\b|black\b|transparent\b)/.test(style);
  if (fgWhite && !bgDark) {
    return true;
  }
  if (bgDark && fgDark) {
    return true;
  }
  return false;
}

function sanitizePostBodyClone(bodyEl: HTMLElement): HTMLElement {
  const cloned = parse(bodyEl.outerHTML);

  const ignoredOps = cloned.querySelectorAll('ignore_js_op');
  for (const op of ignoredOps) {
    const noiseSelectors = ['.tip', '.aimg_tip', '.mbn', '.xs0', 'dl.tattl'];
    for (const sel of noiseSelectors) {
      for (const n of op.querySelectorAll(sel)) {
        n.remove();
      }
    }
  }

  for (const el of cloned.querySelectorAll('*')) {
    if (isHiddenOrAntiCopyElement(el)) {
      el.remove();
    }
  }

  for (const ruby of cloned.querySelectorAll('ruby')) {
    const rts = ruby.querySelectorAll('rt').map((rt) => cleanText(rt.text)).filter(Boolean);
    for (const rt of ruby.querySelectorAll('rt, rp')) {
      rt.remove();
    }
    const baseText = cleanText(ruby.text);
    const replacement = rts.length > 0 ? `${baseText}（${rts.join('')}）` : baseText;
    ruby.replaceWith(new TextNode(replacement));
  }

  return cloned;
}

function collectPlainTextWithBreaks(node: Node): string {
  if (node.nodeType === NodeType.TEXT_NODE) {
    return node.text.replace(/\u00a0/g, ' ');
  }
  if (node.nodeType !== NodeType.ELEMENT_NODE) {
    return '';
  }
  const el = node as HTMLElement;
  const tag = (el.rawTagName || '').toLowerCase();
  if (tag === 'br') {
    return '\n';
  }
  if (isHiddenOrAntiCopyElement(el)) {
    return '';
  }
  let inner = '';
  for (const child of el.childNodes) {
    inner += collectPlainTextWithBreaks(child);
  }
  if (tag === 'p' || tag === 'div' || tag === 'li' || tag === 'tr') {
    return `\n${inner}\n`;
  }
  return inner;
}

function pushTextParagraphs(blocks: NovelBlock[], rawBuffer: string): void {
  const normalized = rawBuffer
    .replace(/\u00a0/g, ' ')
    .replace(/\r\n?/g, '\n')
    .replace(/\n{3,}/g, '\n\n');
  const lines = normalized.split(/\n+/);
  for (const line of lines) {
    const trimmed = line.replace(/[ \t]+/g, ' ').trim();
    if (trimmed) {
      blocks.push({ type: 'paragraph', text: trimmed });
    }
  }
}

function extractBlocksFromBody(bodyEl: HTMLElement): NovelBlock[] {
  const sanitized = sanitizePostBodyClone(bodyEl);
  const rootNode = sanitized.firstChild || sanitized;
  const blocks: NovelBlock[] = [];
  let textBuffer = '';

  const flushBuffer = () => {
    if (textBuffer) {
      pushTextParagraphs(blocks, textBuffer);
      textBuffer = '';
    }
  };

  const walk = (node: Node) => {
    if (node.nodeType === NodeType.TEXT_NODE) {
      textBuffer += node.text;
      return;
    }
    if (node.nodeType !== NodeType.ELEMENT_NODE) {
      return;
    }
    const el = node as HTMLElement;
    const tag = (el.rawTagName || '').toLowerCase();

    if (isHiddenOrAntiCopyElement(el)) {
      return;
    }

    if (tag === 'br') {
      textBuffer += '\n';
      return;
    }

    if (tag === 'hr') {
      flushBuffer();
      blocks.push({ type: 'divider' });
      return;
    }

    if (tag === 'img') {
      let url: string | null = null;
      for (const attr of ['zoomfile', 'file', 'zsrc', 'data-src', 'src']) {
        const raw = el.getAttribute(attr);
        if (raw) {
          const normalized = normalizeImageUrl(raw);
          if (normalized) {
            url = normalized;
            break;
          }
        }
      }
      if (url) {
        flushBuffer();
        blocks.push({ type: 'image', url });
      }
      return;
    }

    if (tag === 'blockquote' || (tag === 'div' && el.classList.contains('quote'))) {
      flushBuffer();
      const quoteText = collectPlainTextWithBreaks(el)
        .replace(/\r\n?/g, '\n')
        .replace(/\n{3,}/g, '\n\n')
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean)
        .join('\n');
      if (quoteText) {
        blocks.push({ type: 'quote', text: quoteText });
      }
      return;
    }

    if (isSpoilerElement(el)) {
      flushBuffer();
      const spoilerText = collectPlainTextWithBreaks(el)
        .replace(/\r\n?/g, '\n')
        .replace(/\n{3,}/g, '\n\n')
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean)
        .join('\n');
      if (spoilerText) {
        blocks.push({ type: 'spoiler', text: spoilerText });
      }
      return;
    }

    if (/^h[1-6]$/.test(tag)) {
      flushBuffer();
      const headingText = cleanText(collectPlainTextWithBreaks(el));
      if (headingText) {
        blocks.push({ type: 'heading', text: headingText });
      }
      return;
    }

    const isBlockTag =
      tag === 'p' ||
      tag === 'div' ||
      tag === 'li' ||
      tag === 'tr' ||
      tag === 'section' ||
      tag === 'article';

    if (isBlockTag && el !== rootNode) {
      flushBuffer();
      for (const child of el.childNodes) {
        walk(child);
      }
      flushBuffer();
      return;
    }

    for (const child of el.childNodes) {
      walk(child);
    }
  };

  walk(rootNode);
  flushBuffer();

  return blocks;
}

export function extractChapterTitle(blocks: NovelBlock[]): string | undefined {
  for (const block of blocks) {
    if (block.type === 'heading' && block.text.trim()) {
      const text = block.text.trim();
      if (text.length <= 80) {
        return text;
      }
    }
  }
  const chapterPattern =
    /^(?:第[零一二三四五六七八九十百千万两\d]+[章话回节幕卷篇部]|序章|序幕|楔子|终章|尾声|番外|后记|间章|幕间|Prologue|Epilogue|Chapter\s*\d+|Ch\.?\s*\d+|Episode\s*\d+)(?:[\s：:·\-—].*)?$/i;
  const numberedPattern = /^\d{1,3}[\.、．]\s*\S{1,40}$/;

  let inspectedParagraphs = 0;
  for (const block of blocks) {
    if (block.type !== 'paragraph') {
      continue;
    }
    inspectedParagraphs++;
    const text = block.text.trim();
    if (text.length <= 80 && (chapterPattern.test(text) || numberedPattern.test(text))) {
      return text;
    }
    if (inspectedParagraphs >= 5) {
      break;
    }
  }
  return undefined;
}

const ACCESS_DENIED_REGEX =
  /阅读权限|权限不足|没有权限|沒有權限|無權訪問|无权访问|无权进行|無權進行|请先登录|您需要先登录|您需要先登錄|未登录|未登錄|您所在的用户组|特定用户组|特定用戶組|需要密码|需要密碼|主题不存在|主題不存在|本帖要求阅读权限/;

const TOC_HEADER_REGEX =
  /(?:目录|目次|章节目录|正文目录|全文目录|内容目录|阅读目录|传送门|直达电梯|\bINDEX\b|\bContents\b)/i;

const TOC_SKIP_LINK_TEXT = new Set([
  '引用',
  '回复',
  '评分',
  '编辑',
  '只看该作者',
  '收藏',
  '举报',
  '下载',
  '上一页',
  '下一页',
  '返回列表',
  '查看全部',
  '显示全部',
]);

const DECORATIVE_LINE_REGEX =
  /^[\s\-_=*~·•◆◇★☆▲△▼▽■□●○═─│┌┐└┘〖〗【】《》<>|/\\+.,:;!?，。：；！？]+$/;

export function extractFloorSnippet(post: NovelPost): string {
  if (post.chapterTitle && post.chapterTitle.trim()) {
    return post.chapterTitle.trim();
  }
  for (const block of post.blocks) {
    if (block.type !== 'heading' && block.type !== 'paragraph' && block.type !== 'quote') {
      continue;
    }
    const line = cleanText(block.text);
    if (!line || DECORATIVE_LINE_REGEX.test(line)) {
      continue;
    }
    if (/^本帖最后由/.test(line)) {
      continue;
    }
    return line.length > 60 ? `${line.slice(0, 60)}…` : line;
  }
  if (post.blocks.some((b) => b.type === 'image')) {
    return '插图内容';
  }
  return '楼层内容';
}

function parseTocHrefTarget(
  rawHref: string,
  tid: string,
  selfPid: string,
): { pid?: string; page?: number; targetUrl: string; isAuthorOnlyUrl: boolean } | null {
  const href = String(rawHref || '').replace(/&amp;/g, '&').trim();
  if (!href || /^(?:javascript:|mailto:|#?$)/i.test(href)) {
    return null;
  }
  if (/^https?:\/\//i.test(href) && !/^https?:\/\/bbs\.yamibo\.com\//i.test(href)) {
    return null;
  }
  if (
    /(?:space-uid-|mod=space|mod=tag|mod=forumdisplay|mod=attachment|mod=misc|action=login|action=rate|action=reply)/i.test(
      href,
    )
  ) {
    return null;
  }

  const normalizedUrl = href.startsWith('#')
    ? ''
    : href.startsWith('http://') || href.startsWith('https://')
    ? href
    : href.startsWith('/')
    ? `https://bbs.yamibo.com${href}`
    : `https://bbs.yamibo.com/${href}`;

  const isAuthorOnlyUrl = /[?&]authorid=\d+/i.test(href);
  const hashPidMatch = href.match(/#pid(\d+)/i);

  // Pure fragment anchor #pid12345
  if (href.startsWith('#pid')) {
    const pid = hashPidMatch?.[1];
    if (!pid || pid === selfPid) return null;
    return { pid, targetUrl: buildFindPostUrl(tid, pid), isAuthorOnlyUrl: false };
  }

  // Discuz redirect findpost link: forum.php?mod=redirect&goto=findpost&ptid=TID&pid=PID
  if (/goto=findpost/i.test(href)) {
    const ptidMatch = href.match(/[?&]ptid=(\d+)/i);
    if (ptidMatch && ptidMatch[1] !== tid) {
      return null;
    }
    const pidMatch = href.match(/[?&]pid=(\d+)/i);
    const pid = pidMatch?.[1] || hashPidMatch?.[1];
    if (!pid || pid === selfPid) return null;
    return {
      pid,
      targetUrl: normalizedUrl || buildFindPostUrl(tid, pid),
      isAuthorOnlyUrl,
    };
  }

  // Pseudo-static thread link: thread-TID-PAGE-1.html#pidPID
  const staticMatch = href.match(/thread-(\d+)-(\d+)-\d+\.html/i);
  if (staticMatch) {
    if (staticMatch[1] !== tid) return null;
    const page = parseInt(staticMatch[2], 10);
    const pid = hashPidMatch?.[1];
    if (pid && pid === selfPid) return null;
    return {
      pid,
      page: Number.isFinite(page) && page > 0 ? page : undefined,
      targetUrl: normalizedUrl,
      isAuthorOnlyUrl,
    };
  }

  // Dynamic viewthread link: forum.php?mod=viewthread&tid=TID&page=N#pidPID
  if (/mod=viewthread/i.test(href)) {
    const tidMatch = href.match(/[?&]tid=(\d+)/i);
    if (tidMatch && tidMatch[1] !== tid) return null;
    const pageMatch = href.match(/[?&]page=(\d+)/i);
    const page = pageMatch ? parseInt(pageMatch[1], 10) : undefined;
    const pid = hashPidMatch?.[1];
    if (pid && pid === selfPid) return null;
    if (!pid && !page) return null;
    return {
      pid,
      page: page && Number.isFinite(page) && page > 0 ? page : undefined,
      targetUrl: normalizedUrl,
      isAuthorOnlyUrl,
    };
  }

  return null;
}

function extractTextTocEntries(post: NovelPost): NovelTocEntry[] {
  const lines = post.blocks
    .filter((b): b is Extract<NovelBlock, { type: 'heading' | 'paragraph' | 'quote' }> =>
      b.type === 'heading' || b.type === 'paragraph' || b.type === 'quote',
    )
    .flatMap((b) => b.text.split('\n'))
    .map((l) => cleanText(l))
    .filter(Boolean);

  let headerIdx = -1;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (
      line.length <= 32 &&
      /^(?:[\s◆◇★☆●○■□·•\-_=–—【\[（(]*)(?:目录|目次|章节目录|正文目录|全文目录|内容目录|阅读目录|传送门|直达电梯|INDEX|Contents)(?:如下|一览)?(?:[\s：:◆◇★☆●○■□·•\-_=–—】\]）)]*)$/i.test(
        line,
      )
    ) {
      headerIdx = i;
      break;
    }
  }
  if (headerIdx === -1) {
    return [];
  }

  const chapterLineRegex =
    /^(?:第[零一二三四五六七八九十百千万两\d]+[章话話回节幕卷篇部]|序章|序幕|楔子|终章|尾声|番外|后记|间章|幕间|Prologue|Epilogue|Chapter\s*\d+|Ch\.?\s*\d+|Episode\s*\d+|\d{1,3}[\.、．])/i;
  const entries: NovelTocEntry[] = [];
  const seen = new Set<string>();

  for (let i = headerIdx + 1; i < lines.length; i++) {
    const line = lines[i];
    if (line.length > 80) {
      if (entries.length >= 2) break;
      continue;
    }
    const floorMatch = line.match(
      /(?:^|[\s\[【(（:：\-—…·.])(\d{1,4})\s*(?:#|楼|樓|L\b|l\b)(?:[\]】)）]|\s|$)/,
    );
    const pageMatch = line.match(/(?:[Pp]\.?\s*(\d{1,4})|第\s*(\d{1,4})\s*页)/);
    const floorNumber = floorMatch ? parseInt(floorMatch[1], 10) : undefined;
    const pageRaw = pageMatch ? pageMatch[1] || pageMatch[2] : undefined;
    const page = pageRaw ? parseInt(pageRaw, 10) : undefined;

    if (!chapterLineRegex.test(line) && !floorNumber && !page) {
      if (entries.length >= 2) break;
      continue;
    }

    const dedupeKey = `${floorNumber || ''}:${page || ''}:${line}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    entries.push({
      id: `text-${post.pid}-${entries.length}`,
      title: line,
      floorNumber: floorNumber && Number.isFinite(floorNumber) ? floorNumber : undefined,
      floorLabel: floorNumber ? `${floorNumber}#` : undefined,
      page: page && Number.isFinite(page) ? page : undefined,
      source: 'text',
    });
  }

  return entries.length >= 2 ? entries : [];
}

function extractExplicitTocEntries(
  rawPosts: Array<{ post: NovelPost; bodyEl?: HTMLElement }>,
  tid: string,
  opAuthorId: string,
): NovelTocEntry[] {
  const candidates = rawPosts
    .filter((entry) => !opAuthorId || !entry.post.authorId || entry.post.authorId === opAuthorId)
    .slice(0, 2);

  // Pass 1: Look for explicit HTML anchor TOC links in OP's opening post(s)
  for (const { post, bodyEl } of candidates) {
    if (!bodyEl) continue;
    const bodyText = cleanText(bodyEl.text);
    const hasTocKeyword = TOC_HEADER_REGEX.test(bodyText);
    const anchors = bodyEl.querySelectorAll('a[href]');
    const entries: NovelTocEntry[] = [];
    const seen = new Set<string>();

    for (const a of anchors) {
      const text = cleanText(a.text);
      if (!text || TOC_SKIP_LINK_TEXT.has(text) || /^https?:\/\//i.test(text)) {
        continue;
      }
      const target = parseTocHrefTarget(a.getAttribute('href') || '', tid, post.pid);
      if (!target) continue;

      const dedupeKey = target.pid || `${target.page || ''}:${text}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);

      entries.push({
        id: `link-${target.pid || `${target.page || 0}-${entries.length}`}`,
        title: text.length > 80 ? `${text.slice(0, 80)}…` : text,
        pid: target.pid,
        page: target.page,
        targetUrl: target.targetUrl,
        isAuthorOnlyUrl: target.isAuthorOnlyUrl,
        source: 'link',
      });
    }

    if (entries.length >= 2 || (hasTocKeyword && entries.length >= 1)) {
      return entries;
    }
  }

  // Pass 2: Look for structured plain-text TOC under a 目次/目录 heading
  for (const { post } of candidates) {
    const textEntries = extractTextTocEntries(post);
    if (textEntries.length >= 2) {
      return textEntries;
    }
  }

  return [];
}

function buildOpFloorEntries(posts: NovelPost[], currentPage: number): NovelTocEntry[] {
  return posts.map((post, idx) => {
    const numMatch = post.floorLabel.match(/^(\d+)#$/);
    const floorNumber = numMatch ? parseInt(numMatch[1], 10) : idx === 0 && currentPage === 1 ? 1 : undefined;
    return {
      id: `op-${post.pid || idx}`,
      title: extractFloorSnippet(post),
      pid: post.pid,
      page: currentPage,
      floorLabel: post.floorLabel,
      floorNumber,
      source: 'op-floor',
    };
  });
}

export function parseNovelThreadPage(
  html: string,
  tid: string,
  options?: {
    currentPage?: number;
    authorOnly?: boolean;
    expectedAuthorId?: string;
  },
): ParsedNovelThreadPage {
  const root = parse(String(html || ''));
  replaceDecryptEmailInRoot(root);

  const fallbackPage = options?.currentPage && options.currentPage > 0 ? options.currentPage : 1;
  const subjectText = cleanText(root.querySelector('#thread_subject')?.text || '');
  const htmlTitle = cleanText(root.querySelector('title')?.text || '')
    .replace(/\s*-\s*百合会.*$/, '')
    .replace(/\s*-\s*Powered by Discuz!.*$/i, '')
    .trim();
  const title = subjectText || htmlTitle || `主题 ${tid}`;

  let fid: string | undefined;
  let sectionName: string | undefined;
  const breadcrumbLinks = root.querySelectorAll('#pt a[href*="forum-"], #pt a[href*="mod=forumdisplay"]');
  if (breadcrumbLinks.length > 0) {
    const lastForumLink = breadcrumbLinks[breadcrumbLinks.length - 1];
    const extractedFid = extractFidFromHref(lastForumLink.getAttribute('href') || '');
    if (extractedFid) {
      fid = extractedFid;
    }
    const secName = cleanText(lastForumLink.text);
    if (secName) {
      sectionName = secName;
    }
  }

  const allPosts: NovelPost[] = [];
  const rawPostsWithBody: Array<{ post: NovelPost; bodyEl?: HTMLElement }> = [];
  const postDivs = root.querySelectorAll('div[id^="post_"]');
  for (const postDiv of postDivs) {
    const rawPid = postDiv.id.replace(/^post_/, '').trim();
    const bodyEl =
      postDiv.querySelector('td.t_f[id^="postmessage_"]') ||
      postDiv.querySelector('td[id^="postmessage_"]') ||
      postDiv.querySelector('.message') ||
      postDiv.querySelector('.postmessage');

    if (!/^\d+$/.test(rawPid) && !bodyEl) {
      continue;
    }

    const authorLink =
      postDiv.querySelector('.authi a[href*="space-uid-"]') ||
      postDiv.querySelector('.authi a[href*="uid="]') ||
      postDiv.querySelector('.authi a[href*="authorid="]') ||
      postDiv.querySelector('.authi a.xw1') ||
      postDiv.querySelector('.authi a');

    const authorId = extractUidFromHref(authorLink?.getAttribute('href') || '');
    const authorName = cleanText(authorLink?.text || '') || '匿名';

    const postOnEl =
      postDiv.querySelector('em[id^="authorposton"] span') ||
      postDiv.querySelector('em[id^="authorposton"]');
    const postDate = cleanText(
      postOnEl?.getAttribute('title') || postOnEl?.text || '',
    ).replace(/^发表于\s*/, '');

    const rawFloorLabel =
      postDiv.querySelector('a[id^="postnum"] em')?.text ||
      postDiv.querySelector('a[id^="postnum"]')?.text ||
      '';
    const floorLabel = normalizeFloorLabel(rawFloorLabel, allPosts.length);

    const blocks = bodyEl ? extractBlocksFromBody(bodyEl) : [];
    const chapterTitle = extractChapterTitle(blocks);

    const post: NovelPost = {
      pid: rawPid,
      floorLabel,
      authorId,
      authorName,
      postDate,
      chapterTitle,
      blocks,
    };
    allPosts.push(post);
    rawPostsWithBody.push({ post, bodyEl: bodyEl || undefined });
  }

  const hasPostMessage = root.querySelectorAll('[id^="postmessage_"]').length > 0;
  let accessDeniedReason: string | undefined;
  if (!hasPostMessage || allPosts.length === 0) {
    const msgEl =
      root.querySelector('#messagetext') ||
      root.querySelector('.alert_error') ||
      root.querySelector('.showmessage');
    if (msgEl) {
      const msgText = cleanText(msgEl.text);
      if (msgText && ACCESS_DENIED_REGEX.test(msgText)) {
        accessDeniedReason = msgText;
      }
    }
  }

  const pagination = parsePagination(root, fallbackPage);
  const opAuthorId = options?.expectedAuthorId || (pagination.currentPage === 1 ? allPosts[0]?.authorId || '' : '');
  const opAuthorName =
    (opAuthorId ? allPosts.find((p) => p.authorId === opAuthorId)?.authorName : undefined) ||
    (pagination.currentPage === 1 ? allPosts[0]?.authorName : '') ||
    '';

  for (let idx = 0; idx < allPosts.length; idx++) {
    const post = allPosts[idx];
    if (opAuthorId) {
      post.isOp = post.authorId === opAuthorId;
    } else if (pagination.currentPage === 1) {
      post.isOp = idx === 0;
    } else {
      post.isOp = undefined;
    }
  }

  const opPosts = opAuthorId
    ? allPosts.filter((p) => p.authorId === opAuthorId)
    : pagination.currentPage === 1
    ? allPosts
    : [];

  const posts = options?.authorOnly && opAuthorId ? opPosts : allPosts;

  const tocEntries = extractExplicitTocEntries(rawPostsWithBody, tid, opAuthorId);
  const opFloorEntries = buildOpFloorEntries(opPosts, pagination.currentPage);

  return {
    tid,
    title,
    fid,
    sectionName,
    authorId: opAuthorId,
    authorName: opAuthorName,
    currentPage: pagination.currentPage,
    maxPage: pagination.maxPage,
    posts,
    tocEntries,
    opFloorEntries,
    accessDeniedReason,
  };
}

function splitLongText(text: string, maxChars: number): string[] {
  if (text.length <= maxChars) {
    return [text];
  }
  const chunks: string[] = [];
  let remaining = text;
  while (remaining.length > maxChars) {
    const window = remaining.slice(0, maxChars);
    let splitAt = -1;
    const minBreak = Math.floor(maxChars * 0.45);
    for (let i = window.length - 1; i >= minBreak; i--) {
      if ('。！？.!?\n'.includes(window[i])) {
        splitAt = i + 1;
        break;
      }
    }
    if (splitAt === -1) {
      splitAt = maxChars;
    }
    const piece = remaining.slice(0, splitAt).trim();
    if (piece) {
      chunks.push(piece);
    }
    remaining = remaining.slice(splitAt).trimStart();
  }
  if (remaining.trim()) {
    chunks.push(remaining.trim());
  }
  return chunks;
}

export interface NovelPaginationLayout {
  contentWidth: number;
  contentHeight: number;
  fontSize: number;
  lineHeight: number;
  paragraphSpacing: number;
  firstLineIndent: boolean;
  firstSliceHeaderHeight?: number;
}

interface VisualLineSpan {
  start: number;
  end: number;
  hasNewline?: boolean;
}

const NO_LINE_START_CHARS = new Set(
  '。，、；：？！）」』】》〉〕—…·～.,:;?!)]}’”'.split(''),
);
const NO_LINE_END_CHARS = new Set('（「『【《〈〔([{#‘“'.split(''));

function isAsciiWordCodePoint(cp: number): boolean {
  return (
    (cp >= 0x30 && cp <= 0x39) ||
    (cp >= 0x41 && cp <= 0x5a) ||
    (cp >= 0x61 && cp <= 0x7a)
  );
}

export function estimateCharWidthPx(
  codePoint: number,
  fontSize: number,
  widthScale: number = 1,
): number {
  const size = Math.max(8, fontSize) * widthScale;
  if (codePoint === 0x0d || codePoint === 0x0a) {
    return 0;
  }
  if (codePoint === 0x20 || codePoint === 0x09) {
    return size * 0.34;
  }
  if (
    codePoint === 0x3000 ||
    (codePoint >= 0x1100 && codePoint <= 0x11ff) ||
    (codePoint >= 0x2013 && codePoint <= 0x2027) ||
    (codePoint >= 0x2500 && codePoint <= 0x257f) ||
    (codePoint >= 0x2e80 && codePoint <= 0xa4cf) ||
    (codePoint >= 0xac00 && codePoint <= 0xd7af) ||
    (codePoint >= 0xf900 && codePoint <= 0xfaff) ||
    (codePoint >= 0xfe10 && codePoint <= 0xfe6f) ||
    (codePoint >= 0xff00 && codePoint <= 0xff60) ||
    (codePoint >= 0xffe0 && codePoint <= 0xffe6) ||
    (codePoint >= 0x1f000 && codePoint <= 0x1ffff) ||
    (codePoint >= 0x20000 && codePoint <= 0x3fffd)
  ) {
    return size * 1.0;
  }
  if (codePoint === 0x4d || codePoint === 0x57 || codePoint === 0x6d || codePoint === 0x77) {
    return size * 0.82;
  }
  if (
    codePoint === 0x69 ||
    codePoint === 0x6c ||
    codePoint === 0x49 ||
    codePoint === 0x6a ||
    codePoint === 0x74 ||
    codePoint === 0x66 ||
    codePoint === 0x72 ||
    codePoint === 0x2e ||
    codePoint === 0x2c ||
    codePoint === 0x3a ||
    codePoint === 0x3b ||
    codePoint === 0x21 ||
    codePoint === 0x27 ||
    codePoint === 0x7c ||
    codePoint === 0x28 ||
    codePoint === 0x29 ||
    codePoint === 0x5b ||
    codePoint === 0x5d
  ) {
    return size * 0.36;
  }
  if (codePoint === 0x25 || codePoint === 0x40 || codePoint === 0x23) {
    return size * 0.85;
  }
  if (codePoint >= 0x41 && codePoint <= 0x5a) {
    return size * 0.66;
  }
  if (codePoint >= 0x21 && codePoint <= 0x7e) {
    return size * 0.56;
  }
  return size * 0.68;
}

export function wrapTextToVisualLines(
  text: string,
  maxWidth: number,
  fontSize: number,
  firstLineIndentPx: number = 0,
  widthScale: number = 1,
): VisualLineSpan[] {
  if (!text) {
    return [{ start: 0, end: 0 }];
  }
  const safeMaxWidth = Math.max(fontSize * 2, maxWidth);
  const lines: VisualLineSpan[] = [];

  let i = 0;
  let lineStart = 0;
  let lineWidth = 0;
  let lineChars = 0;
  let lineIdx = 0;
  let prevCharStart = 0;
  let prevCp = -1;
  let lastWordBreak = -1;

  while (i < text.length) {
    const cp = text.codePointAt(i)!;
    const step = cp > 0xffff ? 2 : 1;

    if (cp === 0x0a) {
      lines.push({ start: lineStart, end: i, hasNewline: true });
      i += step;
      lineStart = i;
      lineWidth = 0;
      lineChars = 0;
      lineIdx += 1;
      prevCharStart = i;
      prevCp = -1;
      lastWordBreak = -1;
      continue;
    }

    const chW = estimateCharWidthPx(cp, fontSize, widthScale);
    const lineLimit =
      lineIdx === 0
        ? Math.max(fontSize * 1.5, safeMaxWidth - firstLineIndentPx)
        : safeMaxWidth;

    if (lineChars > 0 && lineWidth + chW > lineLimit + 0.01) {
      let wrapAt = i;
      const ch = String.fromCodePoint(cp);
      const prevCh = prevCp >= 0 ? String.fromCodePoint(prevCp) : '';

      if (
        NO_LINE_START_CHARS.has(ch) &&
        lineChars >= 2 &&
        prevCharStart > lineStart &&
        !NO_LINE_END_CHARS.has(prevCh)
      ) {
        wrapAt = prevCharStart;
      } else if (
        isAsciiWordCodePoint(cp) &&
        prevCp >= 0 &&
        isAsciiWordCodePoint(prevCp) &&
        lastWordBreak > lineStart
      ) {
        wrapAt = lastWordBreak;
      }

      lines.push({ start: lineStart, end: wrapAt });
      lineStart = wrapAt;
      i = wrapAt;
      lineWidth = 0;
      lineChars = 0;
      lineIdx += 1;
      prevCharStart = wrapAt;
      prevCp = -1;
      lastWordBreak = -1;
      continue;
    }

    if (isAsciiWordCodePoint(cp) && (prevCp < 0 || !isAsciiWordCodePoint(prevCp))) {
      lastWordBreak = i;
    }

    lineWidth += chW;
    lineChars += 1;
    prevCharStart = i;
    prevCp = cp;
    i += step;
  }

  if (lineStart < text.length || lines.length === 0) {
    lines.push({ start: lineStart, end: text.length });
  }
  return lines;
}

export interface NovelSliceAnchor {
  postPid: string;
  globalCharOffset: number;
}

export function getSliceAnchor(
  slices: NovelPagedSlice[],
  sliceIndex: number,
): NovelSliceAnchor | null {
  if (!slices || slices.length === 0) {
    return null;
  }
  const idx = Math.max(0, Math.min(slices.length - 1, sliceIndex));
  let globalCharOffset = 0;
  for (let i = 0; i < idx; i += 1) {
    globalCharOffset += Math.max(0, slices[i].charCount || 0);
  }
  return {
    postPid: slices[idx].postPid,
    globalCharOffset,
  };
}

export function resolveSliceIndexByAnchor(
  slices: NovelPagedSlice[],
  anchor: NovelSliceAnchor | null,
): number {
  if (!slices || slices.length === 0 || !anchor) {
    return 0;
  }
  const targetOffset = Math.max(0, anchor.globalCharOffset);
  if (targetOffset === 0) {
    const matched = slices.findIndex(
      (s) => s.postPid === anchor.postPid || Boolean(s.postPids?.includes(anchor.postPid)),
    );
    return matched >= 0 ? matched : 0;
  }

  let acc = 0;
  for (let i = 0; i < slices.length; i += 1) {
    const slice = slices[i];
    const count = Math.max(0, slice.charCount || 0);
    if (count === 0) {
      if (acc === targetOffset && (slice.postPid === anchor.postPid || Boolean(slice.postPids?.includes(anchor.postPid)))) {
        return i;
      }
      continue;
    }
    if (acc + count > targetOffset) {
      return i;
    }
    acc += count;
  }
  return Math.max(0, slices.length - 1);
}

function hasRenderableNovelBlock(blocks: NovelBlock[] | undefined): boolean {
  if (!blocks || blocks.length === 0) {
    return false;
  }
  return blocks.some((b) => {
    if (b.type === 'paragraph' || b.type === 'quote') {
      return b.text.length > 0;
    }
    if (b.type === 'heading' || b.type === 'spoiler') {
      return b.text.length > 0;
    }
    return b.type === 'image';
  });
}

function paginateNovelBlocksByLayout(
  posts: NovelPost[],
  layout: NovelPaginationLayout,
): NovelPagedSlice[] {
  const fontSize = Math.max(12, Math.min(36, layout.fontSize || 18));
  const lineHeightMult = Math.max(1.2, Math.min(2.6, layout.lineHeight || 1.75));
  const paragraphSpacing = Math.max(0, Math.min(48, layout.paragraphSpacing ?? 14));
  const lineHeightPx = Math.round(fontSize * lineHeightMult);
  const contentWidth = Math.max(160, layout.contentWidth);
  const usableHeight = Math.max(lineHeightPx * 4, layout.contentHeight - 12);
  const firstSliceHeaderHeight = Math.max(0, layout.firstSliceHeaderHeight ?? 78);
  const firstLineIndent = Boolean(layout.firstLineIndent);
  const bodyWidthScale = 1.025;
  const headingWidthScale = 1.06;
  const indentWidthPx = fontSize * 2.08;

  const slices: NovelPagedSlice[] = [];
  let currentBlocks: NovelBlock[] = [];
  let currentChars = 0;
  let currentContentHeight = 0;
  let lastTrailingMargin = 0;
  let currentMetaPost: NovelPost | null = null;
  let currentPostPids: string[] = [];

  const getAvailableHeight = () => {
    const reserve = slices.length === 0 ? firstSliceHeaderHeight : 0;
    return Math.max(lineHeightPx * 2, usableHeight - reserve);
  };

  const getBaseHeight = () =>
    currentBlocks.length > 0 ? currentContentHeight + lastTrailingMargin : 0;

  const pushBlock = (
    block: NovelBlock,
    blockContentHeight: number,
    blockTrailingMargin: number,
    chars: number,
  ) => {
    currentContentHeight = getBaseHeight() + blockContentHeight;
    lastTrailingMargin = blockTrailingMargin;
    currentBlocks.push(block);
    currentChars += chars;
  };

  const flush = () => {
    if (currentBlocks.length > 0 && currentMetaPost) {
      slices.push({
        sliceIndex: slices.length,
        postPid: currentMetaPost.pid,
        postPids: [...currentPostPids],
        floorLabel: currentMetaPost.floorLabel,
        authorName: currentMetaPost.authorName,
        postDate: currentMetaPost.postDate,
        chapterTitle: currentMetaPost.chapterTitle,
        blocks: currentBlocks,
        charCount: currentChars,
      });
    }
    currentBlocks = [];
    currentChars = 0;
    currentContentHeight = 0;
    lastTrailingMargin = 0;
    currentMetaPost = null;
    currentPostPids = [];
  };

  const ensureMetaPost = (post: NovelPost) => {
    if (!currentMetaPost) {
      currentMetaPost = post;
      currentPostPids = [post.pid];
    } else if (!currentPostPids.includes(post.pid)) {
      currentPostPids.push(post.pid);
    }
  };

  const sepVertMargin = Math.max(6, Math.round(paragraphSpacing * 0.5));
  const sepContentHeight = 22;
  const sepTotalHeight = sepVertMargin + sepContentHeight + sepVertMargin;
  const imgReserveBase = Math.min(Math.max(150, Math.round(usableHeight * 0.45)), 260);
  const qFontSize = Math.max(13, fontSize - 1);
  const qLineHeightPx = Math.round(qFontSize * lineHeightMult);
  const qWidth = Math.max(80, contentWidth - 27);
  const qChromeH = 16;
  const renderablePosts = posts.filter((p) => hasRenderableNovelBlock(p.blocks));

  for (let postIdx = 0; postIdx < renderablePosts.length; postIdx += 1) {
    const post = renderablePosts[postIdx];
    const sepLabel = [post.floorLabel, post.authorName].filter(Boolean).join(' · ');

    // Defer pushing the floor divider until the post's first actual content block is committed
    // so neither an empty post nor an orphan-heading/image flush can ever leave a dangling divider.
    let pendingDivider = postIdx > 0;

    const getPendingDividerHeight = () => {
      if (!pendingDivider) return 0;
      if (currentBlocks.length > 0) return sepTotalHeight;
      if (renderablePosts.length > 1 && sepLabel) {
        return getAvailableHeight() >= sepTotalHeight + lineHeightPx * 2
          ? sepContentHeight + sepVertMargin
          : 0;
      }
      return 0;
    };

    const consumePendingDivider = () => {
      if (!pendingDivider) return;
      pendingDivider = false;
      if (currentBlocks.length > 0) {
        ensureMetaPost(post);
        pushBlock(
          { type: 'divider', label: sepLabel || undefined },
          sepVertMargin + sepContentHeight,
          sepVertMargin,
          0,
        );
      } else if (renderablePosts.length > 1 && sepLabel) {
        if (getAvailableHeight() >= sepTotalHeight + lineHeightPx * 2) {
          ensureMetaPost(post);
          pushBlock(
            { type: 'divider', label: sepLabel },
            sepContentHeight,
            sepVertMargin,
            0,
          );
        }
      }
    };

    if (postIdx > 0 && currentBlocks.length > 0) {
      const firstRealBlock = post.blocks.find((b) =>
        b.type === 'paragraph' || b.type === 'quote' || b.type === 'heading' || b.type === 'spoiler'
          ? b.text.length > 0
          : b.type === 'image',
      );
      let firstBlockMinH = lineHeightPx;
      if (firstRealBlock?.type === 'image') {
        firstBlockMinH = 10 + imgReserveBase + 10;
      } else if (firstRealBlock?.type === 'spoiler') {
        firstBlockMinH = 42;
      } else if (firstRealBlock?.type === 'heading') {
        const hFontSize = fontSize + 4;
        const hLineHeightPx = Math.round(hFontSize * 1.45);
        const hLines = wrapTextToVisualLines(
          firstRealBlock.text,
          contentWidth,
          hFontSize,
          0,
          headingWidthScale,
        );
        firstBlockMinH =
          paragraphSpacing +
          hLines.length * hLineHeightPx +
          Math.round(paragraphSpacing * 0.75) +
          lineHeightPx;
      } else if (firstRealBlock?.type === 'quote') {
        firstBlockMinH = qChromeH + qLineHeightPx;
      }

      const remaining = getAvailableHeight() - getBaseHeight();
      const neededForPack =
        sepTotalHeight + Math.max(firstBlockMinH, lineHeightPx * 3);
      if (remaining < neededForPack) {
        flush();
      }
    }

    for (const block of post.blocks) {
      if (block.type === 'paragraph') {
        let remainingText = block.text;
        let isContinued = Boolean(block.continued);

        if (!remainingText) {
          continue;
        }

        while (remainingText.length > 0) {
          const avail = getAvailableHeight();
          const divH = getPendingDividerHeight();
          const base = getBaseHeight() + divH;
          const indentPx = firstLineIndent && !isContinued ? indentWidthPx : 0;
          const lines = wrapTextToVisualLines(
            remainingText,
            contentWidth,
            fontSize,
            indentPx,
            bodyWidthScale,
          );
          const fullH = lines.length * lineHeightPx;

          if (base + fullH <= avail) {
            consumePendingDivider();
            ensureMetaPost(post);
            pushBlock(
              isContinued
                ? { type: 'paragraph', text: remainingText, continued: true }
                : { type: 'paragraph', text: remainingText },
              fullH,
              paragraphSpacing,
              remainingText.length,
            );
            remainingText = '';
            break;
          }

          const fitLines = Math.floor((avail - base) / lineHeightPx);
          if (currentBlocks.length > 0 && fitLines < 1) {
            flush();
            continue;
          }

          const takeCount =
            lines.length > 1
              ? Math.max(1, Math.min(lines.length - 1, fitLines))
              : 1;
          const cutLine = lines[takeCount - 1];
          const headText = remainingText.slice(0, cutLine.end);
          const tailStart = cutLine.hasNewline ? cutLine.end + 1 : cutLine.end;
          const tailText = remainingText.slice(tailStart);

          if (headText.length > 0) {
            consumePendingDivider();
            ensureMetaPost(post);
            pushBlock(
              isContinued
                ? { type: 'paragraph', text: headText, continued: true }
                : { type: 'paragraph', text: headText },
              takeCount * lineHeightPx,
              paragraphSpacing,
              headText.length,
            );
          }

          if (tailText.length === 0) {
            break;
          }
          flush();
          remainingText = tailText;
          isContinued = true;
        }
        continue;
      }

      if (block.type === 'quote') {
        let remainingText = block.text;
        let isContinued = Boolean(block.continued);

        if (!remainingText) {
          continue;
        }

        while (remainingText.length > 0) {
          const avail = getAvailableHeight();
          const divH = getPendingDividerHeight();
          const base = getBaseHeight() + divH;
          const lines = wrapTextToVisualLines(
            remainingText,
            qWidth,
            qFontSize,
            0,
            bodyWidthScale,
          );
          const fullH = qChromeH + lines.length * qLineHeightPx;

          if (base + fullH <= avail) {
            consumePendingDivider();
            ensureMetaPost(post);
            pushBlock(
              isContinued
                ? { type: 'quote', text: remainingText, continued: true }
                : { type: 'quote', text: remainingText },
              fullH,
              paragraphSpacing,
              remainingText.length,
            );
            remainingText = '';
            break;
          }

          const fitLines = Math.floor((avail - base - qChromeH) / qLineHeightPx);
          if (currentBlocks.length > 0 && fitLines < 1) {
            flush();
            continue;
          }

          const takeCount =
            lines.length > 1
              ? Math.max(1, Math.min(lines.length - 1, fitLines))
              : 1;
          const cutLine = lines[takeCount - 1];
          const headText = remainingText.slice(0, cutLine.end);
          const tailStart = cutLine.hasNewline ? cutLine.end + 1 : cutLine.end;
          const tailText = remainingText.slice(tailStart);

          if (headText.length > 0) {
            consumePendingDivider();
            ensureMetaPost(post);
            pushBlock(
              isContinued
                ? { type: 'quote', text: headText, continued: true }
                : { type: 'quote', text: headText },
              qChromeH + takeCount * qLineHeightPx,
              paragraphSpacing,
              headText.length,
            );
          }

          if (tailText.length === 0) {
            break;
          }
          flush();
          remainingText = tailText;
          isContinued = true;
        }
        continue;
      }

      if (block.type === 'heading') {
        if (!block.text) {
          continue;
        }
        const hFontSize = fontSize + 4;
        const hLineHeightPx = Math.round(hFontSize * 1.45);
        const hLines = wrapTextToVisualLines(block.text, contentWidth, hFontSize, 0, headingWidthScale);
        const hTopMargin = currentBlocks.length === 0 && !pendingDivider ? 0 : paragraphSpacing;
        const hBottomMargin = Math.round(paragraphSpacing * 0.75);
        const hContentH = hTopMargin + hLines.length * hLineHeightPx;
        const avail = getAvailableHeight();
        const divH = getPendingDividerHeight();
        const base = getBaseHeight() + divH;

        // Avoid stranding a heading alone at the bottom of a page without a body line
        if (
          currentBlocks.length > 0 &&
          base + hContentH + hBottomMargin + lineHeightPx > avail
        ) {
          flush();
        }
        consumePendingDivider();
        const effectiveTop = currentBlocks.length === 0 ? 0 : paragraphSpacing;
        ensureMetaPost(post);
        pushBlock(
          block,
          effectiveTop + hLines.length * hLineHeightPx,
          hBottomMargin,
          block.text.length,
        );
        continue;
      }

      if (block.type === 'spoiler') {
        if (!block.text) {
          continue;
        }
        const spoilerH = 42;
        if (
          currentBlocks.length > 0 &&
          getBaseHeight() + getPendingDividerHeight() + spoilerH > getAvailableHeight()
        ) {
          flush();
        }
        consumePendingDivider();
        ensureMetaPost(post);
        pushBlock(block, spoilerH, paragraphSpacing, block.text.length);
        continue;
      }

      if (block.type === 'image') {
        // NovelInlineImage always renders with marginVertical: 10 (top 10 + bottom 10).
        const imgH = 10 + imgReserveBase + 10;
        if (
          currentBlocks.length > 0 &&
          getBaseHeight() + getPendingDividerHeight() + imgH > getAvailableHeight()
        ) {
          flush();
        }
        consumePendingDivider();
        ensureMetaPost(post);
        pushBlock(block, 10 + imgReserveBase, 10, 0);
        continue;
      }

      if (block.type === 'divider') {
        // Do not emit an unlabeled divider before the post's first real content block.
        if (pendingDivider) {
          continue;
        }
        const isLabeled = Boolean(block.label);
        const topM = isLabeled ? sepVertMargin : paragraphSpacing;
        const bodyH = isLabeled ? sepContentHeight : 1;
        const botM = isLabeled ? sepVertMargin : paragraphSpacing;
        if (
          currentBlocks.length > 0 &&
          getBaseHeight() + topM + bodyH + botM + lineHeightPx > getAvailableHeight()
        ) {
          flush();
        }
        ensureMetaPost(post);
        pushBlock(block, topM + bodyH, botM, 0);
      }
    }
  }

  flush();
  return slices;
}

export function paginateNovelBlocks(
  posts: NovelPost[],
  config: { charsPerPage?: number; layout?: NovelPaginationLayout },
): NovelPagedSlice[] {
  if (config.layout) {
    return paginateNovelBlocksByLayout(posts, config.layout);
  }
  const maxChars = Math.max(120, Math.floor(config.charsPerPage || 600));
  const slices: NovelPagedSlice[] = [];

  for (const post of posts) {
    let currentBlocks: NovelBlock[] = [];
    let currentChars = 0;

    const flush = () => {
      if (currentBlocks.length > 0) {
        slices.push({
          sliceIndex: slices.length,
          postPid: post.pid,
          floorLabel: post.floorLabel,
          authorName: post.authorName,
          postDate: post.postDate,
          chapterTitle: post.chapterTitle,
          blocks: currentBlocks,
          charCount: currentChars,
        });
        currentBlocks = [];
        currentChars = 0;
      }
    };

    for (const block of post.blocks) {
      if (block.type === 'paragraph' && block.text.length > maxChars) {
        flush();
        const chunks = splitLongText(block.text, maxChars);
        for (const chunk of chunks) {
          slices.push({
            sliceIndex: slices.length,
            postPid: post.pid,
            floorLabel: post.floorLabel,
            authorName: post.authorName,
            postDate: post.postDate,
            chapterTitle: post.chapterTitle,
            blocks: [{ type: 'paragraph', text: chunk }],
            charCount: chunk.length,
          });
        }
        continue;
      }

      if (block.type === 'quote' && block.text.length > maxChars) {
        flush();
        const chunks = splitLongText(block.text, maxChars);
        for (const chunk of chunks) {
          slices.push({
            sliceIndex: slices.length,
            postPid: post.pid,
            floorLabel: post.floorLabel,
            authorName: post.authorName,
            postDate: post.postDate,
            chapterTitle: post.chapterTitle,
            blocks: [{ type: 'quote', text: chunk }],
            charCount: chunk.length,
          });
        }
        continue;
      }

      const weight =
        block.type === 'image'
          ? Math.ceil(maxChars * 0.65)
          : block.type === 'divider'
          ? 20
          : block.text.length;

      if (currentBlocks.length > 0 && currentChars + weight > maxChars) {
        flush();
      }
      currentBlocks.push(block);
      currentChars += weight;
    }

    flush();
  }

  return slices;
}

export interface IndexedTocEntry {
  entry: NovelTocEntry;
  chapterNumber: number;
}

function parseChapterNumberQuery(raw: string): number | null {
  const cleaned = raw.trim();
  if (!cleaned) return null;
  const m = cleaned.match(/^(?:第|#)?\s*(\d+)\s*(?:[章话話回节節]|#)?$/i);
  if (!m) return null;
  const num = parseInt(m[1], 10);
  return Number.isFinite(num) && num >= 1 ? num : null;
}

export function filterAndOrderTocEntries(
  entries: NovelTocEntry[],
  rawQuery: string,
  descending: boolean = false,
  alternateTitles?: string[],
): IndexedTocEntry[] {
  const indexed: IndexedTocEntry[] = entries.map((entry, idx) => ({
    entry,
    chapterNumber: idx + 1,
  }));
  const query = (rawQuery || '').trim().toLowerCase();
  const numQuery = parseChapterNumberQuery(rawQuery || '');

  let filtered = indexed;
  if (query) {
    filtered = indexed.filter((item) => {
      const altTitle = alternateTitles?.[item.chapterNumber - 1];
      if (item.entry.title.toLowerCase().includes(query)) {
        return true;
      }
      if (altTitle && altTitle.toLowerCase().includes(query)) {
        return true;
      }
      if (numQuery !== null) {
        return (
          item.chapterNumber === numQuery ||
          String(item.chapterNumber).includes(String(numQuery))
        );
      }
      return String(item.chapterNumber).includes(query);
    });
  }

  return descending ? [...filtered].reverse() : filtered;
}

export function resolveTocQuickJumpEntry(
  entries: NovelTocEntry[],
  rawQuery: string,
  alternateTitles?: string[],
): IndexedTocEntry | null {
  if (!entries.length) return null;
  const numQuery = parseChapterNumberQuery(rawQuery || '');
  if (numQuery !== null && numQuery >= 1 && numQuery <= entries.length) {
    return { entry: entries[numQuery - 1], chapterNumber: numQuery };
  }
  const matches = filterAndOrderTocEntries(entries, rawQuery, false, alternateTitles);
  return matches.length > 0 ? matches[0] : null;
}

export interface OpPostPaginationMeta {
  postsPerPage: number;
  authorMaxPage: number;
  exactTotalPosts?: number;
}

export function parseOpPostOrdinalQuery(raw: string): number | null {
  const cleaned = String(raw || '').trim();
  if (!cleaned) return null;
  const m = cleaned.match(/^(?:第|#)?\s*(\d+)\s*(?:[次帖篇回章条條]|#)?$/i);
  if (!m) return null;
  const num = parseInt(m[1], 10);
  return Number.isFinite(num) && num >= 1 ? num : null;
}

export function computeOpPostOrdinal(
  page: number,
  indexInPage: number,
  postsPerPage: number,
): number {
  const safePage = Number.isFinite(page) && page >= 1 ? Math.floor(page) : 1;
  const safeIdx = Number.isFinite(indexInPage) && indexInPage >= 0 ? Math.floor(indexInPage) : 0;
  const safePpp = Number.isFinite(postsPerPage) && postsPerPage >= 1 ? Math.floor(postsPerPage) : 1;
  return (safePage - 1) * safePpp + safeIdx + 1;
}

export function resolveOpPostTarget(
  ordinal: number,
  meta: OpPostPaginationMeta,
): { page: number; indexInPage: number; clamped: boolean; clampedOrdinal: number } | null {
  if (
    !Number.isFinite(ordinal) ||
    ordinal < 1 ||
    !Number.isFinite(meta.postsPerPage) ||
    meta.postsPerPage < 1 ||
    !Number.isFinite(meta.authorMaxPage) ||
    meta.authorMaxPage < 1
  ) {
    return null;
  }
  const safeOrd = Math.floor(ordinal);
  const safePpp = Math.floor(meta.postsPerPage);
  const safeMaxPage = Math.floor(meta.authorMaxPage);
  const upperBound =
    meta.exactTotalPosts && Number.isFinite(meta.exactTotalPosts) && meta.exactTotalPosts > 0
      ? Math.floor(meta.exactTotalPosts)
      : safeMaxPage * safePpp;
  const clampedOrdinal = Math.min(safeOrd, upperBound);
  const page = Math.min(safeMaxPage, Math.floor((clampedOrdinal - 1) / safePpp) + 1);
  const indexInPage = (clampedOrdinal - 1) % safePpp;
  return {
    page,
    indexInPage,
    clamped: clampedOrdinal !== safeOrd,
    clampedOrdinal,
  };
}

export function buildCompactOrdinals(
  currentOrdinal: number | undefined,
  totalCount: number,
): number[] {
  const safeTotal = Number.isFinite(totalCount) ? Math.floor(totalCount) : 0;
  if (safeTotal <= 0) {
    return [];
  }
  if (safeTotal <= 12) {
    return Array.from({ length: safeTotal }, (_, i) => i + 1);
  }
  const center =
    currentOrdinal && Number.isFinite(currentOrdinal)
      ? Math.max(1, Math.min(safeTotal, Math.floor(currentOrdinal)))
      : 1;
  const set = new Set<number>([1, 2, safeTotal - 1, safeTotal]);
  for (let n = center - 2; n <= center + 2; n++) {
    if (n >= 1 && n <= safeTotal) {
      set.add(n);
    }
  }
  return Array.from(set).sort((a, b) => a - b);
}

export function buildFullOpTocEntries(
  pages: Array<{ currentPage: number; posts: NovelPost[] }>,
): NovelTocEntry[] {
  const sortedPages = [...pages].sort((a, b) => a.currentPage - b.currentPage);
  const seenPids = new Set<string>();
  const entries: NovelTocEntry[] = [];

  for (const page of sortedPages) {
    const pageNum = Math.max(1, Math.floor(page.currentPage || 1));
    for (let idx = 0; idx < page.posts.length; idx += 1) {
      const post = page.posts[idx];
      if (!post || post.isOp === false) continue;
      if (post.pid) {
        if (seenPids.has(post.pid)) continue;
        seenPids.add(post.pid);
      }
      const ordinal = entries.length + 1;
      entries.push({
        id: `fullop-${post.pid || `${pageNum}-${idx}`}`,
        title: extractFloorSnippet(post),
        pid: post.pid,
        page: pageNum,
        floorLabel: post.floorLabel || `${ordinal}#`,
        floorNumber: ordinal,
        source: 'op-floor',
      });
    }
  }

  return entries;
}

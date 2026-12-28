import type { NovelForumId, NovelForumSort } from './types';

export const LOGIN_URL = 'https://bbs.yamibo.com/member.php?mod=logging&action=login&mobile=2'

export const NO_CACHE_LIST = [
  'action=login',
  'action=rate',
  'ac=favorite',
  'myfavthread',
  'do=favorite',
]

export const getMobileThreadUrl = (tid: string) => `https://bbs.yamibo.com/forum.php?mod=viewthread&tid=${tid}&mobile=2`;

export const getMenuUrl = (id: string) => `https://bbs.yamibo.com/misc.php?mod=tag&id=${id}&type=thread&page=1&forcemobile=1`

export const CHECKIN_URL = 'https://bbs.yamibo.com/plugin.php?id=zqlj_sign&mobile=2'

export const HOME_URL = 'https://bbs.yamibo.com/forum.php?mobile=2'

export const NEW_SITE_URL = 'https://www.yamibo.com/'

export const NOVEL_FORUM_FIDS: Array<{ id: NovelForumId; name: string; shortName: string }> = [
  { id: '55', name: '轻小说/译文区', shortName: '轻小说/译文' },
  { id: '49', name: '文学区', shortName: '文学区' },
  { id: '60', name: 'TXT小说区', shortName: 'TXT小说' },
];

export const MANGA_FORUM_FIDS: Array<{ id: string; name: string }> = [
  { id: '30', name: '中文百合漫画区' },
  { id: '37', name: '百合漫画图源区' },
];

export function buildForumListUrl(
  fid: NovelForumId | string,
  page: number = 1,
  sort: NovelForumSort = 'lastpost',
  typeId?: string,
): string {
  const safePage = Number.isFinite(page) && page >= 1 ? Math.floor(page) : 1;
  let url = `https://bbs.yamibo.com/forum.php?mod=forumdisplay&fid=${encodeURIComponent(fid)}&page=${safePage}&mobile=no`;
  const cleanTypeId = (typeId || '').trim();
  if (cleanTypeId) {
    url += `&filter=typeid&typeid=${encodeURIComponent(cleanTypeId)}`;
    if (sort === 'dateline') {
      url += '&orderby=dateline';
    } else if (sort === 'replies') {
      url += '&orderby=replies';
    } else if (sort === 'views') {
      url += '&orderby=views';
    } else if (sort === 'digest') {
      url += '&digest=1';
    } else {
      url += '&orderby=lastpost';
    }
    return url;
  }

  if (sort === 'dateline') {
    url += '&filter=author&orderby=dateline';
  } else if (sort === 'replies') {
    url += '&orderby=replies';
  } else if (sort === 'views') {
    url += '&orderby=views';
  } else if (sort === 'digest') {
    url += '&filter=digest&digest=1';
  } else {
    url += '&filter=lastpost&orderby=lastpost';
  }
  return url;
}

export function buildFindPostUrl(tid: string, pid: string): string {
  return `https://bbs.yamibo.com/forum.php?mod=redirect&goto=findpost&ptid=${encodeURIComponent(tid)}&pid=${encodeURIComponent(pid)}&mobile=no`;
}

export function buildNovelThreadUrl(
  tid: string,
  page: number = 1,
  authorOnly: boolean = false,
  authorId?: string,
): string {
  const safePage = Number.isFinite(page) && page >= 1 ? Math.floor(page) : 1;
  let url = `https://bbs.yamibo.com/forum.php?mod=viewthread&tid=${encodeURIComponent(tid)}&page=${safePage}&mobile=no`;
  if (authorOnly && authorId) {
    url += `&authorid=${encodeURIComponent(authorId)}`;
  }
  return url;
}

export const FAVORITES_API_URL = 'https://bbs.yamibo.com/api/mobile/index.php?module=myfavthread&version=1';
export const FAVORITES_HTML_URL = 'https://bbs.yamibo.com/home.php?mod=space&do=favorite&view=me&type=thread&mobile=no';
export const FAVORITE_ADD_URL = 'https://bbs.yamibo.com/home.php?mod=spacecp&ac=favorite&type=thread&inajax=1';
export const FAVORITE_DELETE_URL = 'https://bbs.yamibo.com/home.php?mod=spacecp&ac=favorite&op=delete&type=all&checkall=1&inajax=1';

export function buildFavoritesApiUrl(page: number = 1): string {
  const safePage = Number.isFinite(page) && page >= 1 ? Math.floor(page) : 1;
  return `${FAVORITES_API_URL}&page=${safePage}`;
}

export function buildFavoritesHtmlUrl(page: number = 1): string {
  const safePage = Number.isFinite(page) && page >= 1 ? Math.floor(page) : 1;
  return `${FAVORITES_HTML_URL}&page=${safePage}`;
}

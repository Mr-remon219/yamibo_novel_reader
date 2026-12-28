import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_DRAWER_ROUTE,
  DRAWER_ROUTES,
  MAIN_TAB_ROUTES,
} from '../src/routes/navigationConfig';

function extractRouteNames(routes: unknown): string[] {
  if (Array.isArray(routes)) {
    return routes.map((entry) => {
      if (typeof entry === 'string') return entry;
      if (entry && typeof entry === 'object') {
        const obj = entry as Record<string, unknown>;
        return String(obj.name ?? obj.routeName ?? obj.key ?? obj.label ?? '');
      }
      return '';
    });
  }
  if (routes && typeof routes === 'object') {
    return Object.values(routes as Record<string, unknown>).map((v) => String(v));
  }
  return [];
}

describe('navigationConfig - drawer & main tab route contracts (SPEC §4.1)', () => {
  it('sets DEFAULT_DRAWER_ROUTE to 主页 (NovelHome)', () => {
    assert.equal(DEFAULT_DRAWER_ROUTE, '主页');
  });

  it('exposes DRAWER_ROUTES in required order with 收藏 and 漫画 entries and preserved legacy entries', () => {
    const names = extractRouteNames(DRAWER_ROUTES);
    assert.deepEqual(names, ['主页', '收藏', '漫画', '签到', '论坛', '新站', '设置']);
    assert.equal(names[0], DEFAULT_DRAWER_ROUTE);

    const homeEntry = DRAWER_ROUTES.find((r) => r.name === '主页');
    assert.equal(homeEntry?.initialScreen, 'MainTabs');
    assert.equal(homeEntry?.targetTab, 'NovelHome');

    const favEntry = DRAWER_ROUTES.find((r) => r.name === '收藏');
    assert.equal(favEntry?.targetTab, 'Favorites');

    const mangaEntry = DRAWER_ROUTES.find((r) => r.name === '漫画');
    assert.equal(mangaEntry?.initialScreen, 'HomeScreen');
  });

  it('exposes MAIN_TAB_ROUTES with NovelHome first and Favorites second', () => {
    const tabNames = extractRouteNames(MAIN_TAB_ROUTES);
    assert.deepEqual(tabNames, ['NovelHome', 'Favorites']);
    assert.deepEqual(
      MAIN_TAB_ROUTES.map((t) => t.label),
      ['轻小说', '收藏'],
    );
  });
});

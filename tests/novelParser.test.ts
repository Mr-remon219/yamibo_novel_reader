import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCompactOrdinals,
  computeOpPostOrdinal,
  decodeYjsEmail,
  extractChapterTitle,
  extractFloorSnippet,
  filterAndOrderTocEntries,
  isCompletedNovelThread,
  normalizeFloorLabel,
  paginateNovelBlocks,
  parseDiscuzDateToMs,
  parseNovelForumPage,
  parseNovelSearchResult,
  parseNovelThreadPage,
  parseOpPostOrdinalQuery,
  resolveOpPostTarget,
  resolveTocQuickJumpEntry,
  shouldUseDocCache,
} from '../src/utils/novelParser';
import { NO_CACHE_LIST, buildFindPostUrl, buildForumListUrl } from '../src/constants/urls';
import type { NovelBlock, NovelPost } from '../src/constants/types';

function encodeYjsEmail(plain: string, key: number = 0x2b): string {
  const bytes = new TextEncoder().encode(plain);
  let out = key.toString(16).padStart(2, '0');
  for (const b of bytes) {
    out += (b ^ key).toString(16).padStart(2, '0');
  }
  return out;
}

describe('novelParser - parseNovelForumPage', () => {
  it('parses normalthread rows with & without typeid, ignores stickthread, extracts exact dates & categories & pagination', () => {
    const html = `
      <html>
        <body>
          <ul id="thread_types">
            <li class="xw1 a"><a href="forum.php?mod=forumdisplay&fid=55">全部</a></li>
            <li><a href="forum.php?mod=forumdisplay&fid=55&filter=typeid&typeid=101">轻小说<span class="xg1 num">320</span></a></li>
            <li><a href="forum.php?mod=forumdisplay&fid=55&filter=typeid&typeid=102">译文<span class="xg1 num">145</span></a></li>
          </ul>
          <table id="threadlisttableid">
            <tbody id="stickthread_999001">
              <tr>
                <th class="common">
                  <a href="thread-999001-1-1.html" class="s xst">【版规】轻小说版发帖规范</a>
                </th>
                <td class="by"><cite><a href="space-uid-1.html">管理员</a></cite><em><span>2020-01-01</span></em></td>
                <td class="num"><a href="thread-999001-1-1.html">10</a><em>9999</em></td>
                <td class="by"><cite><a href="space-uid-1.html">管理员</a></cite><em><a href="forum.php">2024-01-01</a></em></td>
              </tr>
            </tbody>
            <tbody id="normalthread_512345">
              <tr>
                <th class="new">
                  <em>[<a href="forum.php?mod=forumdisplay&fid=55&filter=typeid&typeid=101">轻小说</a>]</em>
                  <a href="thread-512345-1-1.html" class="s xst">星之彼端的约定（第一卷）</a>
                  <img src="static/image/common/digest_1.gif" alt="digest" title="精华 1" />
                </th>
                <td class="by">
                  <cite><a href="space-uid-23456.html">百合旅人</a></cite>
                  <em><span title="2026-12-27 19:45">3 小时前</span></em>
                </td>
                <td class="num"><a href="thread-512345-1-1.html">42</a><em>1280</em></td>
                <td class="by">
                  <cite><a href="home.php?mod=space&uid=777">夜读星</a></cite>
                  <em><a href="forum.php?mod=redirect" title="2026-12-28 08:10">1 小时前</a></em>
                </td>
              </tr>
            </tbody>
            <tbody id="normalthread_512346">
              <tr>
                <th class="common">
                  <a href="forum.php?mod=viewthread&tid=512346" class="s xst">无前缀短篇试读</a>
                </th>
                <td class="by">
                  <cite><a href="home.php?mod=space&uid=88899">无名作者</a></cite>
                  <em><span>2026-12-25</span></em>
                </td>
                <td class="num"><a href="forum.php">5</a><em>190</em></td>
                <td class="by">
                  <cite><a href="space-uid-88899.html">无名作者</a></cite>
                  <em><span>2026-12-26</span></em>
                </td>
              </tr>
            </tbody>
          </table>
          <div class="pg">
            <strong>1</strong>
            <a href="forum.php?mod=forumdisplay&fid=55&page=2">2</a>
            <a href="forum.php?mod=forumdisplay&fid=55&page=12" class="last">... 12</a>
            <a href="forum.php?mod=forumdisplay&fid=55&page=2" class="nxt">下一页</a>
          </div>
        </body>
      </html>
    `;

    const parsed = parseNovelForumPage(html, '55', 1);

    assert.equal(parsed.fid, '55');
    assert.equal(parsed.currentPage, 1);
    assert.equal(parsed.maxPage, 12);
    assert.equal(parsed.hasNextPage, true);

    assert.equal(parsed.typeCategories.length, 3);
    assert.deepEqual(parsed.typeCategories[0], { id: '', name: '全部' });
    assert.deepEqual(parsed.typeCategories[1], { id: '101', name: '轻小说', count: 320 });
    assert.deepEqual(parsed.typeCategories[2], { id: '102', name: '译文', count: 145 });

    // Must ignore stickthread_999001
    assert.equal(parsed.threads.length, 2);

    const t1 = parsed.threads[0];
    assert.equal(t1.id, '512345');
    assert.equal(t1.fid, '55');
    assert.equal(t1.title, '星之彼端的约定（第一卷）');
    assert.equal(t1.typeId, '101');
    assert.equal(t1.typeName, '轻小说');
    assert.equal(t1.author, '23456');
    assert.equal(t1.authorName, '百合旅人');
    assert.equal(t1.publishDate, '2026-12-27 19:45');
    assert.equal(t1.lastPostDate, '2026-12-28 08:10');
    assert.equal(t1.lastPoster, '夜读星');
    assert.equal(t1.replies, 42);
    assert.equal(t1.views, 1280);
    assert.equal(t1.isDigest, true);

    const t2 = parsed.threads[1];
    assert.equal(t2.id, '512346');
    assert.equal(t2.typeId, undefined);
    assert.equal(t2.typeName, undefined);
    assert.equal(t2.author, '88899');
    assert.equal(t2.authorName, '无名作者');
    assert.equal(t2.publishDate, '2026-12-25');
    assert.equal(t2.lastPostDate, '2026-12-26');
    assert.equal(t2.replies, 5);
    assert.equal(t2.views, 190);
    assert.equal(t2.isDigest, false);
  });
});

describe('novelParser - parseNovelSearchResult', () => {
  it('handles missing p[2], both space-uid- and uid= hrefs, and missing author/date fallback', () => {
    const html = `
      <div class="tl">
        <ul>
          <li class="pbw" id="600101">
            <h3><a href="forum.php?mod=viewthread&tid=600101">雪夜微光</a></h3>
            <p class="xg1">18 个回复 - 450 次查看</p>
            <p><span><a href="space-uid-11223.html">冬日作者</a></span> - <span title="2026-11-11 20:00">2026-11-11</span> - <a href="forum-55-1.html">轻小说/译文区</a></p>
          </li>
          <li class="pbw">
            <h3><a href="thread-600102-1-1.html">仅两段p且uid查询参数</a></h3>
            <p><span>2026-10-05 14:30</span> - <a href="home.php?mod=space&uid=44556">译者乙</a> - <a href="forum.php?mod=forumdisplay&fid=49">文学区</a></p>
          </li>
          <li class="pbw" id="600103">
            <h3><a href="thread-600103-1-1.html">缺失作者与日期条目</a></h3>
            <p class="xg1">0 个回复 - 12 次查看</p>
          </li>
        </ul>
      </div>
      <div class="pg">
        <a href="search.php?mod=forum&amp;searchid=9&amp;page=2" class="nxt">下一页</a>
      </div>
    `;

    const res = parseNovelSearchResult(html);
    assert.equal(res.nextPageUrl, 'search.php?mod=forum&searchid=9&page=2');
    assert.equal(res.threads.length, 3);

    assert.equal(res.threads[0].id, '600101');
    assert.equal(res.threads[0].author, '11223');
    assert.equal(res.threads[0].authorName, '冬日作者');
    assert.equal(res.threads[0].publishDate, '2026-11-11 20:00');
    assert.equal(res.threads[0].fid, '55');
    assert.equal(res.threads[0].replies, 18);
    assert.equal(res.threads[0].views, 450);

    assert.equal(res.threads[1].id, '600102');
    assert.equal(res.threads[1].author, '44556');
    assert.equal(res.threads[1].authorName, '译者乙');
    assert.equal(res.threads[1].publishDate, '2026-10-05 14:30');
    assert.equal(res.threads[1].fid, '49');

    assert.equal(res.threads[2].id, '600103');
    assert.equal(res.threads[2].author, '');
    assert.equal(res.threads[2].authorName, '匿名');
    assert.equal(res.threads[2].publishDate, '');
    assert.equal(res.threads[2].fid, '55');
    assert.equal(res.threads[2].replies, 0);
    assert.equal(res.threads[2].views, 12);
  });
});

describe('novelParser - parseNovelThreadPage', () => {
  it('parses post_<pid>, filters authorOnly, strips noise/jammer/pstatus/ignore_js_op metadata, converts ruby, extracts quotes/spoilers/images, and decrypts __yjs_email__', () => {
    const emailHex = encodeYjsEmail('author@yamibo.com', 0x33);
    const html = `
      <html>
        <head><title>冬之章 - 百合会</title></head>
        <body>
          <div id="pt">
            <a href="forum.php">论坛</a>
            <a href="forum.php?mod=forumdisplay&fid=55">轻小说/译文区</a>
          </div>
          <span id="thread_subject">冬之章：雪与誓言</span>
          <div id="postlist">
            <div id="post_1001">
              <div class="authi"><a class="xw1" href="space-uid-5001.html">主楼作者</a></div>
              <em id="authorposton1001">发表于 2026-12-20 21:00</em>
              <a id="postnum1001"><em>1#</em></a>
              <td class="t_f" id="postmessage_1001">
                <i class="pstatus"> 本帖最后由 主楼作者 于 2026-12-21 00:00 编辑 </i>
                第一章 雪夜<br />
                第一段正文<font class="jammer">干扰乱码文字</font>继续阅读。<span style="display:none">隐藏防爬文本</span><br />
                注音示例：<ruby>百合<rp>(</rp><rt>ゆり</rt><rp>)</rp></ruby>盛开。<br />
                联系：<a class="__yjs_email__" data-yjsemail="${emailHex}">[email protected]</a>
                <div class="quote"><blockquote>前情提要引用内容</blockquote></div>
                <div class="spoiler">剧透块内容</div>
                <div class="showhide">折叠剧透内容</div>
                <div onclick="toggleSpoiler(this)">点击展开剧透</div>
                <font color="#ffffff">白字反白剧透</font>
                <img src="static/image/smiley/default/smile.gif" alt="smiley" />
                <img src="static/image/common/none.gif" />
                <ignore_js_op>
                  <img src="static/image/common/none.gif" zoomfile="/data/attachment/forum/202612/20/cover.jpg" />
                  <div class="tip">
                    <div class="aimg_tip">cover.jpg (240 KB, 下载次数: 12)</div>
                  </div>
                  <p class="mbn">保存到相册</p>
                  <span class="xs0">2026-12-20 上传</span>
                </ignore_js_op>
              </td>
            </div>
            <div id="post_1002">
              <div class="authi"><a class="xw1" href="home.php?mod=space&uid=9002">路人读者</a></div>
              <em id="authorposton1002">发表于 2026-12-20 21:05</em>
              <a id="postnum1002"><em>沙发</em></a>
              <td class="t_f" id="postmessage_1002">催更！写得真好！</td>
            </div>
            <div id="post_1003">
              <div class="authi"><a class="xw1" href="space-uid-5001.html">主楼作者</a></div>
              <em id="authorposton1003">发表于 2026-12-20 22:30</em>
              <a id="postnum1003"><em>3#</em></a>
              <td class="t_f" id="postmessage_1003">
                <h2>第二章 晨光</h2>
                <p>清晨的阳光落在了窗台上。</p>
                <img src="data/attachment/forum/202612/20/illu.png" />
              </td>
            </div>
          </div>
          <div class="pg">
            <strong>1</strong>
            <a href="forum.php?mod=viewthread&tid=778899&page=2">2</a>
          </div>
        </body>
      </html>
    `;

    const authorOnlyParsed = parseNovelThreadPage(html, '778899', {
      currentPage: 1,
      authorOnly: true,
    });

    assert.equal(authorOnlyParsed.tid, '778899');
    assert.equal(authorOnlyParsed.title, '冬之章：雪与誓言');
    assert.equal(authorOnlyParsed.fid, '55');
    assert.equal(authorOnlyParsed.sectionName, '轻小说/译文区');
    assert.equal(authorOnlyParsed.authorId, '5001');
    assert.equal(authorOnlyParsed.authorName, '主楼作者');
    assert.equal(authorOnlyParsed.currentPage, 1);
    assert.equal(authorOnlyParsed.maxPage, 2);
    assert.equal(authorOnlyParsed.accessDeniedReason, undefined);

    // post_1002 (uid=9002) must be filtered out under authorOnly=true
    assert.equal(authorOnlyParsed.posts.length, 2);
    assert.equal(authorOnlyParsed.posts[0].pid, '1001');
    assert.equal(authorOnlyParsed.posts[0].floorLabel, '1#');
    assert.equal(authorOnlyParsed.posts[0].postDate, '2026-12-20 21:00');
    assert.equal(authorOnlyParsed.posts[0].chapterTitle, '第一章 雪夜');

    const blocks = authorOnlyParsed.posts[0].blocks;
    const allText = blocks
      .filter((b): b is Extract<NovelBlock, { text: string }> => 'text' in b)
      .map((b) => b.text)
      .join('\n');

    assert.ok(!allText.includes('干扰乱码文字'), 'should strip font.jammer');
    assert.ok(!allText.includes('隐藏防爬文本'), 'should strip display:none');
    assert.ok(!allText.includes('本帖最后由'), 'should strip .pstatus');
    assert.ok(!allText.includes('240 KB'), 'should strip ignore_js_op .aimg_tip');
    assert.ok(!allText.includes('保存到相册'), 'should strip ignore_js_op .mbn');
    assert.ok(!allText.includes('2026-12-20 上传'), 'should strip ignore_js_op .xs0');

    assert.ok(allText.includes('第一章 雪夜'));
    assert.ok(allText.includes('第一段正文继续阅读。'));
    assert.ok(allText.includes('注音示例：百合（ゆり）盛开。'));
    assert.ok(allText.includes('联系：author@yamibo.com'));

    assert.ok(blocks.some((b) => b.type === 'quote' && b.text === '前情提要引用内容'));
    assert.ok(blocks.some((b) => b.type === 'spoiler' && b.text === '剧透块内容'));
    assert.ok(blocks.some((b) => b.type === 'spoiler' && b.text === '折叠剧透内容'));
    assert.ok(blocks.some((b) => b.type === 'spoiler' && b.text === '点击展开剧透'));
    assert.ok(blocks.some((b) => b.type === 'spoiler' && b.text === '白字反白剧透'));

    const images = blocks.filter((b): b is Extract<NovelBlock, { type: 'image' }> => b.type === 'image');
    assert.deepEqual(
      images.map((i) => i.url),
      ['https://bbs.yamibo.com/data/attachment/forum/202612/20/cover.jpg'],
    );

    const post2 = authorOnlyParsed.posts[1];
    assert.equal(post2.pid, '1003');
    assert.equal(post2.chapterTitle, '第二章 晨光');
    assert.ok(post2.blocks.some((b) => b.type === 'heading' && b.text === '第二章 晨光'));
    assert.ok(
      post2.blocks.some(
        (b) => b.type === 'image' && b.url === 'https://bbs.yamibo.com/data/attachment/forum/202612/20/illu.png',
      ),
    );

    // Without authorOnly, all 3 posts should appear
    const allParsed = parseNovelThreadPage(html, '778899', { authorOnly: false });
    assert.equal(allParsed.posts.length, 3);
    assert.equal(allParsed.posts[1].floorLabel, '沙发');
  });

  it('detects accessDeniedReason when thread requires higher permissions or login', () => {
    const html = `
      <html>
        <head><title>提示信息 - 百合会</title></head>
        <body>
          <div id="messagetext" class="alert_info">
            <p>抱歉，本帖要求阅读权限高于 20 才能浏览，请先登录或提升用户组。</p>
          </div>
        </body>
      </html>
    `;
    const parsed = parseNovelThreadPage(html, '998877');
    assert.equal(parsed.posts.length, 0);
    assert.ok(parsed.accessDeniedReason);
    assert.ok(parsed.accessDeniedReason.includes('阅读权限'));
  });

  it('decodes __yjs_email__ static hex vector and UTF-8 characters', () => {
    assert.equal(decodeYjsEmail('1f6b7a6c6b5f667e72767d70317c7072'), 'test@yamibo.com');
    const utf8Hex = encodeYjsEmail('读者@example.com', 0x5a);
    assert.equal(decodeYjsEmail(utf8Hex), '读者@example.com');
  });
});

describe('novelParser - paginateNovelBlocks & extractChapterTitle', () => {
  it('splits long paragraphs cleanly and preserves chapter metadata across slices', () => {
    const longText = `${'这是第一句很长的描写。'.repeat(18)}${'这是第二句很长的描写！'.repeat(18)}`;
    const posts: NovelPost[] = [
      {
        pid: '101',
        floorLabel: '1#',
        authorId: '1',
        authorName: '作者A',
        postDate: '2026-12-28',
        chapterTitle: '第1章 启程',
        blocks: [
          { type: 'heading', text: '第1章 启程' },
          { type: 'paragraph', text: longText },
          { type: 'image', url: 'https://bbs.yamibo.com/data/a.jpg' },
        ],
      },
    ];

    const slices = paginateNovelBlocks(posts, { charsPerPage: 160 });
    assert.ok(slices.length >= 3);
    assert.equal(slices[0].postPid, '101');
    assert.equal(slices[0].chapterTitle, '第1章 启程');
    for (let i = 0; i < slices.length; i++) {
      assert.equal(slices[i].sliceIndex, i);
    }
    const reconstructed = slices
      .flatMap((s) => s.blocks)
      .filter((b): b is Extract<NovelBlock, { type: 'paragraph' }> => b.type === 'paragraph')
      .map((b) => b.text)
      .join('');
    assert.equal(reconstructed, longText);
    assert.ok(
      slices.flatMap((s) => s.blocks).some((b) => b.type === 'image' && b.url.endsWith('/data/a.jpg')),
    );
  });

  it('extracts chapter titles from headings or early chapter-like paragraphs', () => {
    assert.equal(
      extractChapterTitle([
        { type: 'paragraph', text: '前略' },
        { type: 'heading', text: '序章 初遇' },
      ]),
      '序章 初遇',
    );
    assert.equal(
      extractChapterTitle([{ type: 'paragraph', text: '第十二话 雨停之后' }]),
      '第十二话 雨停之后',
    );
  });
});

describe('novelParser - shouldUseDocCache', () => {
  it('disables cache for non-GET methods, skipCache=true, and NO_CACHE_LIST endpoints', () => {
    assert.equal(
      shouldUseDocCache('https://bbs.yamibo.com/forum.php?mod=forumdisplay&fid=55&page=1', 'GET', false),
      true,
    );
    assert.equal(
      shouldUseDocCache('https://bbs.yamibo.com/search.php?mod=forum&mobile=no', 'POST', false),
      false,
    );
    assert.equal(
      shouldUseDocCache('https://bbs.yamibo.com/search.php?mod=forum&mobile=no', 'post', false),
      false,
    );
    assert.equal(
      shouldUseDocCache('https://bbs.yamibo.com/forum.php?mod=forumdisplay&fid=55&page=1', 'GET', true),
      false,
    );

    assert.ok(NO_CACHE_LIST.includes('ac=favorite'));
    assert.ok(NO_CACHE_LIST.includes('myfavthread'));
    assert.ok(NO_CACHE_LIST.includes('do=favorite'));

    assert.equal(
      shouldUseDocCache('https://bbs.yamibo.com/home.php?mod=spacecp&ac=favorite&type=thread', 'GET', false),
      false,
    );
    assert.equal(
      shouldUseDocCache('https://bbs.yamibo.com/api/mobile/index.php?module=myfavthread&version=1', 'GET', false),
      false,
    );
    assert.equal(
      shouldUseDocCache('https://bbs.yamibo.com/home.php?mod=space&do=favorite&view=me', 'GET', false),
      false,
    );
  });
});

describe('novelParser - Gate 2 boundary & regression checks', () => {
  it('handles malformed HTML, closed threads, multiple <em> tags, <ruby> without <rt>, and giant 10,000-char paragraphs', () => {
    const forumHtml = `
      <table id="threadlisttableid">
        <tbody id="normalthread_801">
          <tr>
            <th class="lock">
              <em>[<a href="forum.php?mod=forumdisplay&fid=55&filter=typeid&typeid=1">短篇</a>]</em>
              <em>[锁帖]</em>
              <a href="thread-801-1-1.html" class="s xst">A &amp; B &lt;Test&gt;</a>
            </th>
            <td class="by"><cite><a href="space-uid-10.html">作&amp;者</a></cite><em><span>3 天前</span></em></td>
            <td class="num"><a href="thread-801-1-1.html">1,234</a><em>-</em></td>
            <td class="by"></td>
          </tr>
        </tbody>
        <tbody id="normalthread_802"><tr></tr></tbody>
      </table>
    `;
    const parsedForum = parseNovelForumPage(forumHtml, '55');
    assert.equal(parsedForum.threads.length, 1);
    assert.equal(parsedForum.threads[0].title, 'A & B <Test>');
    assert.equal(parsedForum.threads[0].typeId, '1');
    assert.equal(parsedForum.threads[0].typeName, '短篇');
    assert.equal(parsedForum.threads[0].replies, 1234);
    assert.equal(parsedForum.threads[0].views, 0);

    const malformedThread = `
      <div id="post_1">
        <div class="authi"><a href="space-uid-1.html">OP</a></div>
        <td class="t_f" id="postmessage_1">
          <ruby>漢字<rp>(</rp><rp>)</rp></ruby>
          <p>未闭合段落<br>第二行<div class="spoiler"><p>嵌套剧透</div>
        </td>
      </div>
    `;
    const parsedThread = parseNovelThreadPage(malformedThread, '1');
    assert.equal(parsedThread.posts.length, 1);
    assert.ok(parsedThread.posts[0].blocks.some((b) => b.type === 'paragraph' && b.text === '漢字'));
    assert.ok(parsedThread.posts[0].blocks.some((b) => b.type === 'spoiler' && b.text === '嵌套剧透'));

    const giant = 'あ'.repeat(10000);
    const slices = paginateNovelBlocks(
      [{ pid: '1', floorLabel: '1#', authorId: '1', authorName: 'A', postDate: '', blocks: [{ type: 'paragraph', text: giant }] }],
      { charsPerPage: 600 },
    );
    assert.equal(slices.length, 17);
    assert.equal(slices.reduce((sum, s) => sum + s.charCount, 0), 10000);
  });

  it('preserves category names containing digits that match the category thread count', () => {
    const html = `
      <ul id="thread_types">
        <li><a href="forum.php?mod=forumdisplay&fid=55&filter=typeid&typeid=105">10周年<span class="xg1 num">10</span></a></li>
        <li><a href="forum.php?mod=forumdisplay&fid=55&filter=typeid&typeid=106">2026征文<span class="xg1 num">20</span></a></li>
      </ul>
    `;
    const parsed = parseNovelForumPage(html, '55');
    assert.deepEqual(parsed.typeCategories, [
      { id: '105', name: '10周年', count: 10 },
      { id: '106', name: '2026征文', count: 20 },
    ]);
  });

  it('preserves external illustration URLs with common/ path segments and falls back from none.gif zoomfile to file', () => {
    const html = `
      <div id="post_9">
        <div class="authi"><a href="space-uid-1.html">OP</a></div>
        <td class="t_f" id="postmessage_9">
          <img src="https://img.example.com/novel/common/illustration.jpg" />
          <img zoomfile="static/image/common/none.gif" file="data/attachment/forum/real.jpg" />
        </td>
      </div>
    `;
    const parsed = parseNovelThreadPage(html, '9');
    const urls = parsed.posts[0].blocks
      .filter((b): b is Extract<NovelBlock, { type: 'image' }> => b.type === 'image')
      .map((b) => b.url);
    assert.deepEqual(urls, [
      'https://img.example.com/novel/common/illustration.jpg',
      'https://bbs.yamibo.com/data/attachment/forum/real.jpg',
    ]);
  });
});

describe('novelParser - completion filter, sort URLs, TOC & OP-floor fallback', () => {
  it('detects completed threads while avoiding false positives on ongoing/negative titles', () => {
    assert.equal(isCompletedNovelThread({ title: '[译文][已完结] 春日之信' }), true);
    assert.equal(isCompletedNovelThread({ title: '冬日短篇（完）' }), true);
    assert.equal(isCompletedNovelThread({ title: '【END】午后庭院' }), true);
    assert.equal(isCompletedNovelThread({ title: '[轻小说] 某作 全一卷' }), true);
    assert.equal(isCompletedNovelThread({ title: '短篇集', typeName: '已完结' }), true);

    assert.equal(isCompletedNovelThread({ title: '[未完结] 测试长篇' }), false);
    assert.equal(isCompletedNovelThread({ title: '听见你的声音（26.12.28更新至53话）' }), false);
    assert.equal(isCompletedNovelThread({ title: '[连载中] 星夜纪行' }), false);
    assert.equal(isCompletedNovelThread({ title: '全3卷 连载中' }), false);
    assert.equal(isCompletedNovelThread({ title: '普通讨论贴' }), false);
  });

  it('builds forum sort URLs for replies/views (with and without typeId) and findpost URLs', () => {
    assert.equal(
      buildForumListUrl('55', 2, 'replies'),
      'https://bbs.yamibo.com/forum.php?mod=forumdisplay&fid=55&page=2&mobile=no&orderby=replies',
    );
    assert.equal(
      buildForumListUrl('55', 1, 'views'),
      'https://bbs.yamibo.com/forum.php?mod=forumdisplay&fid=55&page=1&mobile=no&orderby=views',
    );
    assert.equal(
      buildForumListUrl('49', 3, 'replies', '101'),
      'https://bbs.yamibo.com/forum.php?mod=forumdisplay&fid=49&page=3&mobile=no&filter=typeid&typeid=101&orderby=replies',
    );
    assert.equal(
      buildForumListUrl('49', 1, 'views', '102'),
      'https://bbs.yamibo.com/forum.php?mod=forumdisplay&fid=49&page=1&mobile=no&filter=typeid&typeid=102&orderby=views',
    );
    assert.equal(
      buildFindPostUrl('512345', '889900'),
      'https://bbs.yamibo.com/forum.php?mod=redirect&goto=findpost&ptid=512345&pid=889900&mobile=no',
    );
  });

  it('normalizes numeric floor labels and parses Discuz dates safely', () => {
    assert.equal(normalizeFloorLabel('5', 0), '5#');
    assert.equal(normalizeFloorLabel('1#', 0), '1#');
    assert.equal(normalizeFloorLabel('沙发', 1), '沙发');
    assert.equal(normalizeFloorLabel('', 2), '3#');

    const t1 = parseDiscuzDateToMs('2026-12-28 09:30');
    const t2 = parseDiscuzDateToMs('2026-12-28 10:00');
    assert.ok(t1 > 0 && t2 > t1);
    assert.equal(parseDiscuzDateToMs('3 小时前'), 0);
    assert.equal(parseDiscuzDateToMs(''), 0);
  });

  it('extracts explicit HTML TOC links from 1# and ignores self/external/utility links', () => {
    const html = `
      <div id="postlist">
        <div id="post_1001">
          <div class="authi"><a href="space-uid-500.html">OP</a></div>
          <a id="postnum1001"><em>1</em></a>
          <td class="t_f" id="postmessage_1001">
            目录：<br />
            <a href="forum.php?mod=redirect&amp;goto=findpost&amp;ptid=777&amp;pid=1002">第一章 雪夜</a><br />
            <a href="https://bbs.yamibo.com/thread-777-2-1.html#pid2001">第二章 晨光</a><br />
            <a href="forum.php?mod=viewthread&amp;tid=777&amp;page=3#pid3001">第三章 回响</a><br />
            <a href="forum.php?mod=redirect&amp;goto=findpost&amp;ptid=777&amp;pid=1001">自链忽略</a>
            <a href="forum.php?mod=redirect&amp;goto=findpost&amp;ptid=777&amp;pid=1002">回复</a>
            <a href="https://example.com/other">外部链接</a>
            <a href="space-uid-500.html">作者主页</a>
          </td>
        </div>
        <div id="post_1002">
          <div class="authi"><a href="space-uid-500.html">OP</a></div>
          <a id="postnum1002"><em>2</em></a>
          <td class="t_f" id="postmessage_1002">第一章正文内容。</td>
        </div>
      </div>
    `;
    const parsed = parseNovelThreadPage(html, '777', { authorOnly: true });
    assert.equal(parsed.tocEntries?.length, 3);
    assert.deepEqual(
      parsed.tocEntries?.map((e) => ({ title: e.title, pid: e.pid, page: e.page, source: e.source })),
      [
        { title: '第一章 雪夜', pid: '1002', page: undefined, source: 'link' },
        { title: '第二章 晨光', pid: '2001', page: 2, source: 'link' },
        { title: '第三章 回响', pid: '3001', page: 3, source: 'link' },
      ],
    );
    assert.equal(parsed.posts[0].floorLabel, '1#');
    assert.equal(parsed.posts[1].floorLabel, '2#');
  });

  it('extracts plain-text TOC entries when no HTML anchors exist, and builds OP-only floor fallback otherwise', () => {
    const textTocHtml = `
      <div id="postlist">
        <div id="post_10">
          <div class="authi"><a href="space-uid-9.html">Author</a></div>
          <a id="postnum10"><em>1</em></a>
          <td class="t_f" id="postmessage_10">
            【目录】<br />
            序章 相遇 2#<br />
            第一章 雨落 3#<br />
            第二章 天晴 P.2
          </td>
        </div>
      </div>
    `;
    const textTocParsed = parseNovelThreadPage(textTocHtml, '888');
    assert.equal(textTocParsed.tocEntries?.length, 3);
    assert.equal(textTocParsed.tocEntries?.[0].source, 'text');
    assert.equal(textTocParsed.tocEntries?.[0].floorNumber, 2);
    assert.equal(textTocParsed.tocEntries?.[2].page, 2);

    const noTocHtml = `
      <div id="postlist">
        <div id="post_20">
          <div class="authi"><a href="space-uid-7.html">OP</a></div>
          <a id="postnum20"><em>1</em></a>
          <td class="t_f" id="postmessage_20">◆◆◆<br />开篇第一段正文。</td>
        </div>
        <div id="post_21">
          <div class="authi"><a href="space-uid-88.html">Reader</a></div>
          <a id="postnum21"><em>2</em></a>
          <td class="t_f" id="postmessage_21">路人催更回复！</td>
        </div>
        <div id="post_22">
          <div class="authi"><a href="space-uid-7.html">OP</a></div>
          <a id="postnum22"><em>3</em></a>
          <td class="t_f" id="postmessage_22">下一段贴主更新的正文。</td>
        </div>
      </div>
    `;
    const noTocParsed = parseNovelThreadPage(noTocHtml, '889', { authorOnly: false });
    assert.equal(noTocParsed.tocEntries?.length, 0);
    assert.equal(noTocParsed.posts.length, 3);
    assert.equal(noTocParsed.opFloorEntries?.length, 2);
    assert.deepEqual(
      noTocParsed.opFloorEntries?.map((e) => ({ floorLabel: e.floorLabel, title: e.title, pid: e.pid })),
      [
        { floorLabel: '1#', title: '开篇第一段正文。', pid: '20' },
        { floorLabel: '3#', title: '下一段贴主更新的正文。', pid: '22' },
      ],
    );
    assert.equal(
      extractFloorSnippet({
        pid: '99',
        floorLabel: '5#',
        authorId: '7',
        authorName: 'OP',
        postDate: '',
        blocks: [
          { type: 'paragraph', text: '------' },
          { type: 'paragraph', text: '本帖最后由 OP 于 2026-12-28 编辑' },
          { type: 'paragraph', text: '真正的正文首行。' },
        ],
      }),
      '真正的正文首行。',
    );
  });

  it('handles real Yamibo titles (Traditional 話, 更新至第N话, 全文完), decorative text TOC headers, and empty authorId isOp safety', () => {
    assert.equal(isCompletedNovelThread({ title: '【个人翻译】【矛珍太郎】放学后的女王大人和普通的我（12.25 更新至第45话）' }), false);
    assert.equal(isCompletedNovelThread({ title: '【授权】作品（12/27更新第102話）' }), false);
    assert.equal(isCompletedNovelThread({ title: '[个人翻译][東海林 春山] 隔镜的恋歌 (12/28 更新至第十九話)' }), false);
    assert.equal(isCompletedNovelThread({ title: '[个人翻译][恋みぞれ雨] 标题（2.11 更新至最终话，已完结）' }), true);
    assert.equal(isCompletedNovelThread({ title: '[自翻] 标题【完結】' }), true);
    assert.equal(isCompletedNovelThread({ title: '短篇 标题 全一話' }), true);
    assert.equal(isCompletedNovelThread({ title: '短篇 标题（全文完）' }), true);

    const decoTextTocHtml = `
      <div id="postlist">
        <div id="post_10">
          <div class="authi"><a href="space-uid-9.html">Author</a></div>
          <a id="postnum10"><em>1</em></a>
          <td class="t_f" id="postmessage_10">
            ——目录——<br />
            序章……2#<br />
            第一章——12楼<br />
            第二章:18樓
          </td>
        </div>
      </div>
    `;
    const decoParsed = parseNovelThreadPage(decoTextTocHtml, '990');
    assert.equal(decoParsed.tocEntries?.length, 3);
    assert.deepEqual(
      decoParsed.tocEntries?.map((e) => e.floorNumber),
      [2, 12, 18],
    );

    // Empty authorId on page 1 marks only first post as OP; on page 2 leaves isOp undefined (never guesses!)
    const anonP1Html = `
      <div id="postlist">
        <div id="post_1"><div class="authi">游客</div><td id="postmessage_1">首楼</td></div>
        <div id="post_2"><div class="authi">游客</div><td id="postmessage_2">二楼</td></div>
      </div>
    `;
    const p1 = parseNovelThreadPage(anonP1Html, '991', { currentPage: 1 });
    assert.equal(p1.posts[0].isOp, true);
    assert.equal(p1.posts[1].isOp, false);

    const p2 = parseNovelThreadPage(anonP1Html, '991', { currentPage: 2 });
    assert.equal(p2.posts[0].isOp, undefined);
    assert.equal(p2.posts[1].isOp, undefined);
    assert.equal(p2.authorId, '');
    assert.equal(p2.opFloorEntries?.length, 0);
  });

  it('recognizes bare 最终话/最终章/大结局 as completed without false positives and expands accessDenied detection', () => {
    assert.equal(
      isCompletedNovelThread({
        title: '[个人渣翻][长篇][不和二亚]青梅竹马的好朋友在偷偷做vtuber（5.12 最终话）',
      }),
      true,
    );
    assert.equal(isCompletedNovelThread({ title: '【翻译】作品名【最終話】' }), true);
    assert.equal(isCompletedNovelThread({ title: '[原创] 标题（12.28 更新至最终话）' }), true);
    assert.equal(isCompletedNovelThread({ title: '[原创] 标题 最终章' }), true);
    assert.equal(isCompletedNovelThread({ title: '[原创] 标题 大结局' }), true);
    assert.equal(isCompletedNovelThread({ title: '[原创] 标题 更新至第10话（非最终话）' }), false);
    assert.equal(isCompletedNovelThread({ title: '[原创] 标题 最终话预告' }), false);
    assert.equal(isCompletedNovelThread({ title: '[原创] 标题（未完结，期待最终话）' }), false);
    assert.equal(isCompletedNovelThread({ title: '[原创] 标题（即将大结局）' }), false);

    for (const msg of [
      '抱歉，您需要先登录才能继续本操作',
      '抱歉，您无权进行当前操作',
      '抱歉，本版块只有特定用户组可以访问',
      '没有权限访问该页面',
      '抱歉，本帖需要密码才能浏览',
    ]) {
      const deniedHtml = `<html><body><div id="messagetext" class="alert_error"><p>${msg}</p></div></body></html>`;
      const parsed = parseNovelThreadPage(deniedHtml, '999999');
      assert.equal(parsed.posts.length, 0);
      assert.ok(parsed.accessDeniedReason?.includes(msg), `expected accessDeniedReason for: ${msg}`);
    }
  });

  it('filters, reverses, and quick-jumps explicit chapter TOC entries by number or title keyword', () => {
    const entries = [
      { id: 'c1', title: '序章：初遇', source: 'html' as const, page: 1, pid: '1' },
      { id: 'c2', title: '第1话 雨天', source: 'html' as const, page: 1, pid: '2' },
      { id: 'c3', title: '第2话 放学后', source: 'html' as const, page: 2, pid: '3' },
      { id: 'c4', title: '番外：樱花', source: 'html' as const, page: 3, pid: '4' },
    ];

    assert.deepEqual(
      filterAndOrderTocEntries(entries, '', true).map((x) => x.chapterNumber),
      [4, 3, 2, 1],
    );
    assert.deepEqual(
      filterAndOrderTocEntries(entries, '番外').map((x) => x.entry.id),
      ['c4'],
    );
    assert.deepEqual(
      filterAndOrderTocEntries(entries, '第3章').map((x) => x.entry.id),
      ['c3'],
    );
    assert.equal(resolveTocQuickJumpEntry(entries, '2')?.entry.id, 'c2');
    assert.equal(resolveTocQuickJumpEntry(entries, '第4话')?.entry.id, 'c4');
    assert.equal(resolveTocQuickJumpEntry(entries, '#1')?.entry.id, 'c1');
    assert.equal(resolveTocQuickJumpEntry(entries, '樱花')?.entry.id, 'c4');
    assert.equal(resolveTocQuickJumpEntry(entries, '不存在'), null);
    assert.equal(resolveTocQuickJumpEntry(entries, '99'), null);
  });

  it('matches TOC search and quick jump across alternate (unconverted) titles', () => {
    const convertedEntries = [
      { id: 'c1', title: '第1话 樱花树下', source: 'link' as const, page: 1, pid: '1' },
      { id: 'c2', title: '第2话 雨后彩虹', source: 'link' as const, page: 2, pid: '2' },
    ];
    const originalTitles = ['第1話 櫻花樹下', '第2話 雨後彩虹'];
    assert.deepEqual(
      filterAndOrderTocEntries(convertedEntries, '櫻花', false, originalTitles).map((x) => x.entry.id),
      ['c1'],
    );
    assert.deepEqual(
      filterAndOrderTocEntries(convertedEntries, '樱花', false, originalTitles).map((x) => x.entry.id),
      ['c1'],
    );
    assert.equal(
      resolveTocQuickJumpEntry(convertedEntries, '雨後', originalTitles)?.entry.id,
      'c2',
    );
  });

  it('parses, computes, resolves, and compacts OP post ordinal direct jumps', () => {
    assert.equal(parseOpPostOrdinalQuery('1'), 1);
    assert.equal(parseOpPostOrdinalQuery('15'), 15);
    assert.equal(parseOpPostOrdinalQuery('第3次'), 3);
    assert.equal(parseOpPostOrdinalQuery('第 12 帖'), 12);
    assert.equal(parseOpPostOrdinalQuery('#7'), 7);
    assert.equal(parseOpPostOrdinalQuery('0'), null);
    assert.equal(parseOpPostOrdinalQuery('-3'), null);
    assert.equal(parseOpPostOrdinalQuery('2.5'), null);
    assert.equal(parseOpPostOrdinalQuery('3楼'), null);
    assert.equal(parseOpPostOrdinalQuery('P.3'), null);
    assert.equal(parseOpPostOrdinalQuery(''), null);

    assert.equal(computeOpPostOrdinal(1, 0, 10), 1);
    assert.equal(computeOpPostOrdinal(1, 9, 10), 10);
    assert.equal(computeOpPostOrdinal(2, 0, 10), 11);
    assert.equal(computeOpPostOrdinal(3, 4, 15), 35);

    const exactMeta = { postsPerPage: 10, authorMaxPage: 3, exactTotalPosts: 24 };
    assert.deepEqual(resolveOpPostTarget(1, exactMeta), {
      page: 1,
      indexInPage: 0,
      clamped: false,
      clampedOrdinal: 1,
    });
    assert.deepEqual(resolveOpPostTarget(11, exactMeta), {
      page: 2,
      indexInPage: 0,
      clamped: false,
      clampedOrdinal: 11,
    });
    assert.deepEqual(resolveOpPostTarget(24, exactMeta), {
      page: 3,
      indexInPage: 3,
      clamped: false,
      clampedOrdinal: 24,
    });
    assert.deepEqual(resolveOpPostTarget(99, exactMeta), {
      page: 3,
      indexInPage: 3,
      clamped: true,
      clampedOrdinal: 24,
    });

    const estMeta = { postsPerPage: 10, authorMaxPage: 3 };
    assert.deepEqual(resolveOpPostTarget(25, estMeta), {
      page: 3,
      indexInPage: 4,
      clamped: false,
      clampedOrdinal: 25,
    });
    assert.deepEqual(resolveOpPostTarget(50, estMeta), {
      page: 3,
      indexInPage: 9,
      clamped: true,
      clampedOrdinal: 30,
    });
    assert.equal(resolveOpPostTarget(0, estMeta), null);
    assert.equal(resolveOpPostTarget(1, { postsPerPage: 0, authorMaxPage: 1 }), null);

    assert.deepEqual(buildCompactOrdinals(1, 0), []);
    assert.deepEqual(buildCompactOrdinals(1, 5), [1, 2, 3, 4, 5]);
    assert.deepEqual(buildCompactOrdinals(12, 12), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    assert.deepEqual(buildCompactOrdinals(10, 25), [1, 2, 8, 9, 10, 11, 12, 24, 25]);
    assert.deepEqual(buildCompactOrdinals(undefined, 20), [1, 2, 3, 19, 20]);
  });
});

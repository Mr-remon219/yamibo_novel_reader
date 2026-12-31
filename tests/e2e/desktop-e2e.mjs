import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { performance } from 'node:perf_hooks';
import { _electron as electron } from 'playwright';

const REPO_ROOT = path.resolve(import.meta.dirname, '../..');
const SCREENSHOT_DIR =
  '/home/mrremon/.gemini/antigravity/brain/5b4eaca9-5e0a-45f4-ba0f-e370dee28231/scratch/.agents/teamwork/orchestrator/screenshots';

// ============================================================================
// Pure Node PNG generator (valid RGBA PNGs decoded by Electron nativeImage)
// ============================================================================
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcInput = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function createSolidPatternPng(width, height, bgRgb, accentRgb, seed = 0) {
  const stride = 1 + width * 4;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const rowOff = y * stride;
    raw[rowOff] = 0;
    for (let x = 0; x < width; x++) {
      const px = rowOff + 1 + x * 4;
      const border = x < 6 || x >= width - 6 || y < 6 || y >= height - 6;
      const band =
        Math.abs((y - ((seed * 23) % height)) % 64) < 12 ||
        (x > width * 0.2 && x < width * 0.8 && y > height * 0.25 && y < height * 0.75 && (x + y + seed * 11) % 36 < 6);
      const [r, g, b] = border || band ? accentRgb : bgRgb;
      raw[px] = r;
      raw[px + 1] = g;
      raw[px + 2] = b;
      raw[px + 3] = 255;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  const idat = zlib.deflateSync(raw);
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

const PNG_CACHE = new Map();
function getPngFixture(key, width, height, bgRgb, accentRgb, seed) {
  if (!PNG_CACHE.has(key)) {
    PNG_CACHE.set(key, createSolidPatternPng(width, height, bgRgb, accentRgb, seed));
  }
  return PNG_CACHE.get(key);
}

// ============================================================================
// Realistic Mock Yamibo Discuz HTML Fixtures
// ============================================================================
function buildForumDisplayHtml(fid) {
  const rows = [
    {
      tid: '5001',
      typeId: '10',
      typeName: '连载',
      title: '【长篇】星夜与风铃草（共30章）',
      uid: '10086',
      author: '测试作者',
      date: '2026-12-30',
      replies: 128,
      views: 4520,
      digest: true,
    },
    {
      tid: '5002',
      typeId: '10',
      typeName: '连载',
      title: '【连载】钟楼晨雾（多页连续阅读）',
      uid: '10087',
      author: '作者乙',
      date: '2026-12-29',
      replies: 84,
      views: 2890,
      digest: false,
    },
    {
      tid: '5003',
      typeId: '11',
      typeName: '短篇',
      title: '【插图集】二十二幅夜色插画与短章',
      uid: '10088',
      author: '作者丙',
      date: '2026-12-28',
      replies: 46,
      views: 1930,
      digest: false,
    },
    {
      tid: '5004',
      typeId: '12',
      typeName: '完结',
      title: '【完结】夏末信笺与白色栀子花',
      uid: '10089',
      author: '作者丁',
      date: '2026-12-27',
      replies: 215,
      views: 8820,
      digest: true,
    },
    {
      tid: '5005',
      typeId: '10',
      typeName: '连载',
      title: '【现代】雨后电车与旧书店',
      uid: '10090',
      author: '作者戊',
      date: '2026-12-26',
      replies: 63,
      views: 2140,
      digest: false,
    },
    {
      tid: '5006',
      typeId: '11',
      typeName: '短篇',
      title: '【校园】天台午后三点半的秘密',
      uid: '10091',
      author: '作者己',
      date: '2026-12-25',
      replies: 39,
      views: 1580,
      digest: false,
    },
    {
      tid: '5007',
      typeId: '12',
      typeName: '完结',
      title: '【完结】玻璃温室里的雪松香',
      uid: '10092',
      author: '作者庚',
      date: '2026-12-24',
      replies: 175,
      views: 6410,
      digest: true,
    },
    {
      tid: '5008',
      typeId: '10',
      typeName: '连载',
      title: '【幻想】银月城的双人舞会',
      uid: '10093',
      author: '作者辛',
      date: '2026-12-23',
      replies: 92,
      views: 3110,
      digest: false,
    },
    {
      tid: '5009',
      typeId: '11',
      typeName: '短篇',
      title: '【日常】冬日热可可与围巾',
      uid: '10094',
      author: '作者壬',
      date: '2026-12-22',
      replies: 27,
      views: 980,
      digest: false,
    },
  ];

  const tbodies = rows
    .map(
      (r) => `
      <tbody id="normalthread_${r.tid}">
        <tr>
          <td class="icn"></td>
          <th class="common">
            <em>[<a href="forum.php?mod=forumdisplay&amp;fid=${fid}&amp;filter=typeid&amp;typeid=${r.typeId}">${r.typeName}</a>]</em>
            <a href="forum.php?mod=viewthread&amp;tid=${r.tid}" class="s xst">${r.title}</a>
            ${r.digest ? '<img src="static/image/common/digest_1.gif" alt="digest" title="精华 1" />' : ''}
          </th>
          <td class="by">
            <cite><a href="home.php?mod=space&amp;uid=${r.uid}">${r.author}</a></cite>
            <em><span>${r.date}</span></em>
          </td>
          <td class="num"><a href="forum.php?mod=viewthread&amp;tid=${r.tid}">${r.replies}</a><em>${r.views}</em></td>
          <td class="by">
            <cite><a href="home.php?mod=space&amp;uid=${r.uid}">${r.author}</a></cite>
            <em><span>${r.date}</span></em>
          </td>
        </tr>
      </tbody>
    `,
    )
    .join('\n');

  return `
    <html>
      <head><title>文学区 - 百合会</title></head>
      <body>
        <ul id="thread_types">
          <li class="xw1 a"><a href="forum.php?mod=forumdisplay&amp;fid=${fid}">全部</a></li>
          <li><a href="forum.php?mod=forumdisplay&amp;fid=${fid}&amp;filter=typeid&amp;typeid=10">连载<span>120</span></a></li>
          <li><a href="forum.php?mod=forumdisplay&amp;fid=${fid}&amp;filter=typeid&amp;typeid=11">短篇<span>85</span></a></li>
          <li><a href="forum.php?mod=forumdisplay&amp;fid=${fid}&amp;filter=typeid&amp;typeid=12">完结<span>64</span></a></li>
        </ul>
        <table id="threadlisttableid">${tbodies}</table>
        <div class="pg"><strong>1</strong><a href="forum.php?mod=forumdisplay&amp;fid=${fid}&amp;page=2">2</a></div>
      </body>
    </html>
  `;
}

function buildNovelThread5001Html(page) {
  const maxPage = 6;
  const postsPerPage = 10;
  const tocLinks = Array.from({ length: 60 }, (_, idx) => {
    const chNum = idx + 1;
    const chPage = Math.floor(idx / postsPerPage) + 1;
    const chPid = String(500000 + chPage * 100 + (idx % postsPerPage) + 1);
    const chTitle =
      chNum === 41
        ? '第41章 雨夜星光'
        : chNum === 60
          ? '第60章 终幕与清晨'
          : `第${chNum}章 风铃草与长廊`;
    return `<a href="forum.php?mod=viewthread&amp;tid=5001&amp;page=${chPage}#pid${chPid}">${chTitle}</a>`;
  }).join('<br />');

  const para =
    '雨丝顺着老旧的石板屋檐悄然滑落，窗台上的风铃草在夜风里微微摇曳。她将折好的信笺压在台灯底座之下，抬头望向图书馆对面仍亮着微光的阁楼窗户。';

  const postsHtml = Array.from({ length: postsPerPage }, (_, idx) => {
    const globalIdx = (page - 1) * postsPerPage + idx;
    const chNum = globalIdx + 1;
    const pid = String(500000 + page * 100 + idx + 1);
    const title =
      chNum === 41
        ? '第41章 雨夜星光'
        : chNum === 60
          ? '第60章 终幕与清晨'
          : `第${chNum}章 风铃草与长廊`;

    const tocHeader = page === 1 && idx === 0 ? `<strong>目录</strong><br />${tocLinks}<br /><br />` : '';
    return `
      <div id="post_${pid}">
        <div class="authi">
          <a href="home.php?mod=space&amp;uid=10086" class="xw1">测试作者</a>
          <em id="authorposton${pid}">发表于 <span title="2026-12-30 21:${String(idx).padStart(2, '0')}:00">2026-12-30</span></em>
        </div>
        <a id="postnum${pid}"><em>${chNum}#</em></a>
        <td class="t_f" id="postmessage_${pid}">
          ${tocHeader}
          <strong>${title}</strong><br /><br />
          ${para}<br /><br />
          ${para}（本节编号 ${chNum}-2）<br /><br />
          ${para}（本节编号 ${chNum}-3）
        </td>
      </div>
    `;
  }).join('\n');

  const pgLinks = Array.from({ length: maxPage }, (_, i) => {
    const p = i + 1;
    return p === page
      ? `<strong>${p}</strong>`
      : `<a href="forum.php?mod=viewthread&amp;tid=5001&amp;page=${p}">${p}</a>`;
  }).join('');

  return `
    <html>
      <head><title>【长篇】星夜与风铃草（共30章） - 百合会</title></head>
      <body>
        <div id="pt"><a href="forum.php?mod=forumdisplay&amp;fid=55">轻小说/译文区</a></div>
        <h1 id="thread_subject">【长篇】星夜与风铃草（共30章）</h1>
        <div id="postlist">${postsHtml}</div>
        <div class="pg">${pgLinks}<label><span title="共 ${maxPage} 页"> / ${maxPage} 页</span></label></div>
      </body>
    </html>
  `;
}

function buildNovelThread5002Html(page) {
  const maxPage = 3;
  const para =
    '钟楼古老的铜钟在清晨七点敲响第一声，薄雾笼罩着河岸边的梧桐长街。她们并肩踩过湿润的石阶，鞋底与石板轻触的声音在寂静里格外清脆。';

  const postsHtml = Array.from({ length: 8 }, (_, idx) => {
    const chNum = (page - 1) * 8 + idx + 1;
    const pid = String(502000 + page * 100 + idx + 1);
    const specialMarker =
      page === 2 && idx === 0
        ? '<strong>第2页正文标记：钟楼顶端的铜铃在晨雾中轻响</strong><br /><br />'
        : page === 3 && idx === 0
          ? '<strong>第3页正文标记：夕阳映红了整片湖面</strong><br /><br />'
          : `<strong>第${chNum}节 晨雾与钟声</strong><br /><br />`;
    return `
      <div id="post_${pid}">
        <div class="authi">
          <a href="home.php?mod=space&amp;uid=10087" class="xw1">作者乙</a>
          <em id="authorposton${pid}">发表于 <span title="2026-12-29 18:00:00">2026-12-29</span></em>
        </div>
        <a id="postnum${pid}"><em>${chNum}#</em></a>
        <td class="t_f" id="postmessage_${pid}">
          ${specialMarker}
          ${para}<br /><br />
          ${para}<br /><br />
          ${para}<br /><br />
          ${para}
        </td>
      </div>
    `;
  }).join('\n');

  const pgLinks = Array.from({ length: maxPage }, (_, i) => {
    const p = i + 1;
    return p === page
      ? `<strong>${p}</strong>`
      : `<a href="forum.php?mod=viewthread&amp;tid=5002&amp;page=${p}">${p}</a>`;
  }).join('');

  return `
    <html>
      <head><title>【连载】钟楼晨雾（多页连续阅读） - 百合会</title></head>
      <body>
        <div id="pt"><a href="forum.php?mod=forumdisplay&amp;fid=55">轻小说/译文区</a></div>
        <h1 id="thread_subject">【连载】钟楼晨雾（多页连续阅读）</h1>
        <div id="postlist">${postsHtml}</div>
        <div class="pg">${pgLinks}<label><span title="共 ${maxPage} 页"> / ${maxPage} 页</span></label></div>
      </body>
    </html>
  `;
}

function buildNovelThread5003Html() {
  const imagesHtml = Array.from({ length: 22 }, (_, i) => {
    const idxStr = String(i + 1).padStart(2, '0');
    return `
      <p>插图 ${idxStr} 说明：夜色下的灯影与花瓣缓缓飘落。</p>
      <img file="https://bbs.yamibo.com/data/attachment/forum/novel_illus_${idxStr}.png" src="static/image/common/none.gif" />
    `;
  }).join('\n');

  return `
    <html>
      <head><title>【插图集】二十二幅夜色插画与短章 - 百合会</title></head>
      <body>
        <div id="pt"><a href="forum.php?mod=forumdisplay&amp;fid=55">轻小说/译文区</a></div>
        <h1 id="thread_subject">【插图集】二十二幅夜色插画与短章</h1>
        <div id="postlist">
          <div id="post_503101">
            <div class="authi">
              <a href="home.php?mod=space&amp;uid=10088" class="xw1">作者丙</a>
              <em id="authorposton503101">发表于 <span title="2026-12-28 20:00:00">2026-12-28</span></em>
            </div>
            <a id="postnum503101"><em>1#</em></a>
            <td class="t_f" id="postmessage_503101">
              <strong>夜色插画集（22P）</strong><br /><br />
              这是一个用于测试多张插图并发加载下菜单与排版面板仍可即时响应的章节。<br /><br />
              ${imagesHtml}
            </td>
          </div>
        </div>
        <div class="pg"><strong>1</strong></div>
      </body>
    </html>
  `;
}

function buildMangaForumHtml() {
  const rows = [
    { tid: '9999', title: '置顶版规导读', uid: '2000', author: '版主', date: '2026-01-01' }, // shifted by Mangas.tsx on page 1
    { tid: '6001', title: '【汉化】仲夏夜的秘密花园（24P）', uid: '2001', author: '汉化组甲', date: '2026-12-30' },
    { tid: '6002', title: '【短篇】雨季教室的双人伞', uid: '2002', author: '汉化组乙', date: '2026-12-29' },
    { tid: '6003', title: '【连载】橘色黄昏的第7话', uid: '2003', author: '汉化组丙', date: '2026-12-28' },
    { tid: '6004', title: '【生肉】雪夜车站的约定', uid: '2004', author: '图源君', date: '2026-12-27' },
    { tid: '6005', title: '【汉化】咖啡馆的周末值班表', uid: '2005', author: '汉化组丁', date: '2026-12-26' },
    { tid: '6006', title: '【短篇】樱花树下的吉他盒', uid: '2006', author: '汉化组戊', date: '2026-12-25' },
  ];

  const tbodies = rows
    .map(
      (r) => `
      <tbody id="normalthread_${r.tid}">
        <tr>
          <td class="icn"></td>
          <th>
            <a href="javascript:;">隐藏</a>
            <a href="forum.php?mod=forumdisplay&amp;fid=30">漫画区</a>
            <a href="forum.php?mod=viewthread&amp;tid=${r.tid}">${r.title}</a>
          </th>
          <td>
            <a href="space-uid-${r.uid}.html">${r.author}</a>
            <span>${r.date}</span>
          </td>
        </tr>
      </tbody>
    `,
    )
    .join('\n');

  return `
    <html>
      <head><title>中文百合漫画区 - 百合会</title></head>
      <body>
        <table>${tbodies}</table>
      </body>
    </html>
  `;
}

function buildMangaThreadHtml(tid, count = 24) {
  const imgs = Array.from({ length: count }, (_, i) => {
    const p = String(i + 1).padStart(2, '0');
    return `<img class="zoom" file="https://bbs.yamibo.com/data/attachment/manga/${tid}_p${p}.png" src="static/image/common/none.gif" />`;
  }).join('\n');
  return `
    <html>
      <head><title>漫画帖子 ${tid}</title></head>
      <body>
        <div id="post_600001">${imgs}</div>
      </body>
    </html>
  `;
}

function startMockServer() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
      const full = reqUrl.pathname + reqUrl.search;

      // Image fixtures
      if (reqUrl.pathname.startsWith('/data/attachment/')) {
        const isNovelIllus = reqUrl.pathname.includes('novel_illus_');
        const isManga = reqUrl.pathname.includes('/manga/');
        const match = reqUrl.pathname.match(/(\d+)/g);
        const seed = match ? parseInt(match[match.length - 1], 10) : 1;

        const respondImg = () => {
          const buf = isManga
            ? getPngFixture(reqUrl.pathname, 360, 500, [242, 236, 234], [190, 62, 92], seed)
            : isNovelIllus
              ? getPngFixture(reqUrl.pathname, 420, 260, [232, 240, 246], [59, 130, 246], seed)
              : getPngFixture('avatar', 64, 64, [245, 224, 230], [180, 60, 90], 1);
          res.writeHead(200, { 'Content-Type': 'image/png' });
          res.end(buf);
        };

        // Introduce 150ms per-image delay on Thread 5003 to test menu responsiveness under active load
        if (isNovelIllus) {
          setTimeout(respondImg, 150);
        } else {
          respondImg();
        }
        return;
      }

      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });

      if (full.includes('mod=logging') && full.includes('action=login')) {
        // Logged in: no div.btn_login
        res.end('<html><body><div class="user_panel">已登录</div></body></html>');
        return;
      }
      if (full.includes('home.php?mod=space')) {
        res.end(
          '<html><body><div class="hm">百合测试读者</div><img class="user_avatar" src="https://bbs.yamibo.com/data/attachment/avatar.png" /></body></html>',
        );
        return;
      }
      if (full.includes('mod=forumdisplay')) {
        const fid = reqUrl.searchParams.get('fid') || '55';
        res.end(buildForumDisplayHtml(fid));
        return;
      }
      if (full.includes('mod=viewthread') && reqUrl.searchParams.get('tid') === '5001') {
        const page = parseInt(reqUrl.searchParams.get('page') || '1', 10) || 1;
        res.end(buildNovelThread5001Html(page));
        return;
      }
      if (full.includes('mod=viewthread') && reqUrl.searchParams.get('tid') === '5002') {
        const page = parseInt(reqUrl.searchParams.get('page') || '1', 10) || 1;
        res.end(buildNovelThread5002Html(page));
        return;
      }
      if (full.includes('mod=viewthread') && reqUrl.searchParams.get('tid') === '5003') {
        res.end(buildNovelThread5003Html());
        return;
      }
      if (reqUrl.pathname.includes('forum-30-')) {
        res.end(buildMangaForumHtml());
        return;
      }
      const threadMatch = reqUrl.pathname.match(/thread-(\d+)-/);
      if (threadMatch) {
        const tid = threadMatch[1];
        res.end(buildMangaThreadHtml(tid, tid === '6001' ? 24 : 6));
        return;
      }

      res.end('<html><body>OK</body></html>');
    });

    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, port: addr.port });
    });
  });
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function main() {
  fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
  const tmpUserDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'yamibo-e2e-'));
  const { server, port } = await startMockServer();
  const mockOrigin = `http://127.0.0.1:${port}`;

  // Pre-seed storage so app starts logged in with mid-work progress for R4 + favorites
  const initialStorage = {
    loginStatus: 'true',
    myAccountInfo: JSON.stringify({ nickName: '百合测试读者', avatarUri: '' }),
    config: JSON.stringify({
      readDirection: 1, // ROW
      readRowDirection: 1, // L_TO_R
      volPaging: false,
      themeId: 'yamibo-classic',
      scriptConversion: 'off',
      novelReader: {
        fontSize: 18,
        lineHeight: 1.75,
        paragraphSpacing: 14,
        horizontalPadding: 22,
        firstLineIndent: true,
        readMode: 'scroll',
        authorOnly: true,
        desktopMaxWidth: 760,
        desktopTwoPage: false,
        mangaFitMode: 'width',
        mangaDoublePage: false,
      },
    }),
    novelReadProgress: JSON.stringify({
      '5001': {
        tid: '5001',
        page: 5,
        authorOnly: true,
        scrollRatio: 0.05,
        pagedSliceIndex: 0,
        chapterTitle: '第41章 雨夜星光',
        title: '【长篇】星夜与风铃草（共30章）',
        authorName: '测试作者',
        updatedAt: Date.now() - 60000,
      },
    }),
    readProgress: JSON.stringify({
      '6001': 12,
    }),
    favorites: JSON.stringify([
      {
        id: '5001',
        title: '【长篇】星夜与风铃草（共30章）',
        author: '10086',
        authorName: '测试作者',
        fid: '55',
        sectionName: '轻小说/译文区',
        contentType: 'novel',
        tags: ['连载'],
        customTags: ['强推'],
        readStatus: 'reading',
        lastReadSummary: 'P.2 · 第18章 雨夜星光',
        hasAuthorUpdate: true,
        addedAt: Date.now() - 86400000,
        lastReadAt: Date.now() - 60000,
      },
      {
        id: '5004',
        title: '【完结】夏末信笺与白色栀子花',
        author: '10089',
        authorName: '作者丁',
        fid: '55',
        sectionName: '轻小说/译文区',
        contentType: 'novel',
        tags: ['完结'],
        customTags: ['甜文'],
        readStatus: 'finished',
        lastReadSummary: 'P.4 · 终章',
        hasAuthorUpdate: false,
        addedAt: Date.now() - 172800000,
        lastReadAt: Date.now() - 120000,
      },
      {
        id: '6001',
        title: '【汉化】仲夏夜的秘密花园（24P）',
        author: '2001',
        authorName: '汉化组甲',
        fid: '30',
        sectionName: '中文百合漫画区',
        contentType: 'manga',
        tags: ['汉化'],
        customTags: ['重点追更'],
        readStatus: 'reading',
        lastReadSummary: '第 12 页',
        hasAuthorUpdate: false,
        addedAt: Date.now() - 259200000,
        lastReadAt: Date.now() - 180000,
      },
    ]),
  };
  fs.writeFileSync(
    path.join(tmpUserDataDir, 'yamibo-storage.json'),
    JSON.stringify(initialStorage),
    'utf8',
  );

  let electronApp;
  const results = [];
  const record = (name, ok, detail) => {
    results.push({ name, ok, detail });
    console.log(`${ok ? 'PASS' : 'FAIL'} | ${name}: ${detail}`);
    if (!ok) {
      throw new Error(`E2E check failed: ${name} -> ${detail}`);
    }
  };

  try {
    electronApp = await electron.launch({
      args: [
        '--no-sandbox',
        '--disable-gpu',
        `--user-data-dir=${tmpUserDataDir}`,
        path.join(REPO_ROOT, 'dist-electron/main.js'),
      ],
      cwd: REPO_ROOT,
      env: {
        ...process.env,
        ELECTRON_DISABLE_SECURITY_WARNINGS: '1',
      },
    });

    // Intercept bbs.yamibo.com in Electron's persist:yamibo session -> local mock server
    await electronApp.evaluate(({ session }, origin) => {
      const ses = session.fromPartition('persist:yamibo');
      ses.webRequest.onBeforeRequest({ urls: ['https://bbs.yamibo.com/*'] }, (details, callback) => {
        const parsed = new URL(details.url);
        callback({ redirectURL: `${origin}${parsed.pathname}${parsed.search}` });
      });
    }, mockOrigin);

    const page = await electronApp.firstWindow();
    page.setDefaultTimeout(15000);

    // Block external GitHub update check so it never stalls offline
    await page.route('https://api.github.com/**', (route) => route.abort());

    const consoleErrors = [];
    page.on('pageerror', (err) => {
      consoleErrors.push(String(err));
      console.error('PAGEERROR:', err);
    });
    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        console.error('CONSOLE_ERR:', msg.text());
      }
    });

    const resizeWindow = async (width, height) => {
      await electronApp.evaluate(({ BrowserWindow }, dims) => {
        const win = BrowserWindow.getAllWindows()[0];
        if (win) {
          win.setSize(dims.width, dims.height);
        }
      }, { width, height });
      await page.setViewportSize({ width, height });
      await sleep(350);
    };

    // ------------------------------------------------------------------------
    // 1. R1: Desktop Proportions & Responsive Home Grid (1440, 1024, 1920)
    // ------------------------------------------------------------------------
    await resizeWindow(1440, 900);
    await page.getByText('【长篇】星夜与风铃草（共30章）').first().waitFor({ state: 'visible' });

    const bridgeOk = await page.evaluate(() => Boolean(window.yamiboDesktop?.isDesktop));
    record('R1.desktopBridge', bridgeOk, 'window.yamiboDesktop.isDesktop === true');

    // Verify full-bleed desktop layout (no phone-sized frame)
    const rootFill1440 = await page.evaluate(() => {
      const r = document.getElementById('root')?.getBoundingClientRect();
      return r ? { w: Math.round(r.width), h: Math.round(r.height), iw: window.innerWidth, ih: window.innerHeight } : null;
    });
    record(
      'R1.fullBleed1440',
      Boolean(rootFill1440 && rootFill1440.w >= 1400 && rootFill1440.h >= 850),
      JSON.stringify(rootFill1440),
    );

    const countCardColumns = async () => {
      return page.evaluate(() => {
        const titleEls = Array.from(document.querySelectorAll('div')).filter(
          (el) =>
            el.children.length === 0 &&
            /^【(长篇|连载|插图集|完结|现代|校园|幻想|日常)】/.test((el.textContent || '').trim()),
        );
        const rects = titleEls.map((el) => el.getBoundingClientRect());
        if (rects.length === 0) return 0;
        const minTop = Math.min(...rects.map((r) => r.top));
        const topRowXs = new Set(
          rects
            .filter((r) => Math.abs(r.top - minTop) < 40)
            .map((r) => Math.round(r.left / 40) * 40),
        );
        return topRowXs.size;
      });
    };

    const cols1440 = await countCardColumns();
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '01-home-1440x900.png') });

    // Collapse & re-expand DesktopShell rail
    await page.getByLabel('收起导航栏').click();
    await sleep(200);
    await page.getByLabel('展开导航栏').waitFor({ state: 'visible' });
    await page.getByLabel('展开导航栏').click();
    await sleep(200);
    record('R1.shellCollapseToggle', true, 'Left navigation rail collapsed and expanded');

    // 1024x768 -> 2 columns
    await resizeWindow(1024, 768);
    const cols1024 = await countCardColumns();
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '02-home-1024x768.png') });

    // 1920x1080 -> 3 columns
    await resizeWindow(1920, 1080);
    const cols1920 = await countCardColumns();
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '03-home-1920x1080.png') });

    record(
      'R1.responsiveColumns',
      cols1024 === 2 && cols1440 === 3 && cols1920 === 3,
      `1024->${cols1024} cols, 1440->${cols1440} cols, 1920->${cols1920} cols`,
    );

    await resizeWindow(1440, 900);

    // ------------------------------------------------------------------------
    // 2. R1 + R4: Novel Reader Desktop UX & TOC Default Position (Thread 5001)
    // ------------------------------------------------------------------------
    await page.getByText('【长篇】星夜与风铃草（共30章）').locator('visible=true').first().click();
    await page.getByText('第41章 雨夜星光').locator('visible=true').first().waitFor({ state: 'visible' });
    await sleep(300);

    // Verify centered prose column measure (~760px)
    const proseBox = await page.evaluate(() => {
      const target = Array.from(document.querySelectorAll('div')).find((el) =>
        el.offsetParent !== null &&
        (el.textContent || '').includes('雨丝顺着老旧的石板屋檐悄然滑落') &&
        el.getBoundingClientRect().width <= 900,
      );
      if (!target) return null;
      let cur = target;
      while (cur && cur.parentElement) {
        const w = cur.getBoundingClientRect().width;
        if (w >= 680 && w <= 840) {
          return { width: Math.round(w), left: Math.round(cur.getBoundingClientRect().left) };
        }
        cur = cur.parentElement;
      }
      return { width: Math.round(target.getBoundingClientRect().width), left: Math.round(target.getBoundingClientRect().left) };
    });
    record(
      'R1.novelProseMeasure',
      Boolean(proseBox && proseBox.width <= 820 && proseBox.left > 100),
      JSON.stringify(proseBox),
    );

    // Open TOC via Ctrl+B -> verify active Chapter 41 is positioned in viewport (scrollTop > 0)
    await page.keyboard.press('Control+b');
    await sleep(500);

    const tocCheck = await page.evaluate(() => {
      const items = Array.from(document.querySelectorAll('div')).filter((el) =>
        el.offsetParent !== null &&
        /第41章 雨夜星光/.test(el.textContent || '') &&
        /当前/.test(el.textContent || ''),
      );
      const row = items
        .map((el) => ({ el, rect: el.getBoundingClientRect() }))
        .filter((x) => x.rect.width > 120 && x.rect.width < 360 && x.rect.height >= 25 && x.rect.height <= 90)
        .sort((a, b) => a.rect.height - b.rect.height)[0];
      if (!row) return { found: false };

      // Walk up to find scrollable FlatList container
      let scroller = row.el.parentElement;
      while (scroller && scroller !== document.body) {
        const style = window.getComputedStyle(scroller);
        if ((style.overflowY === 'auto' || style.overflowY === 'scroll') && scroller.scrollHeight > scroller.clientHeight) {
          break;
        }
        scroller = scroller.parentElement;
      }
      if (!scroller || scroller === document.body) return { found: true, hasScroller: false, rowRect: row.rect };
      const sRect = scroller.getBoundingClientRect();
      const inViewport = row.rect.top >= sRect.top - 5 && row.rect.bottom <= sRect.bottom + 5;
      return {
        found: true,
        hasScroller: true,
        scrollTop: Math.round(scroller.scrollTop),
        inViewport,
        rowTop: Math.round(row.rect.top),
        scrollerTop: Math.round(sRect.top),
        scrollerBottom: Math.round(sRect.bottom),
      };
    });

    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '04-novel-reader-toc-1440x900.png') });
    record(
      'R4.novelTocDefaultPosition',
      Boolean(tocCheck.found && tocCheck.hasScroller && tocCheck.scrollTop > 0 && tocCheck.inViewport),
      JSON.stringify(tocCheck),
    );

    // Resize to 1024x768 for Novel Reader screenshot
    await resizeWindow(1024, 768);
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '05-novel-reader-1024x768.png') });

    await resizeWindow(1440, 900);
    await page.getByText('← 返回').locator('visible=true').first().click();
    await page.getByText('【连载】钟楼晨雾（多页连续阅读）').locator('visible=true').first().waitFor({ state: 'visible' });

    // ------------------------------------------------------------------------
    // 3. R3: Seamless Continuous Scroll across Page 1 -> Page 2 (Thread 5002)
    // ------------------------------------------------------------------------
    await page.getByText('【连载】钟楼晨雾（多页连续阅读）').locator('visible=true').first().click();
    await page.getByText('第1节 晨雾与钟声').locator('visible=true').first().waitFor({ state: 'visible' });
    await sleep(250);

    const hasPage2Initially = await page.evaluate(() =>
      (document.body.innerText || '').includes('第2页正文标记：钟楼顶端的铜铃在晨雾中轻响'),
    );
    assert.equal(hasPage2Initially, false, 'Page 2 content should not be rendered before scrolling');

    // Scroll down the NovelReader ScrollView smoothly in steps without clicking any next-page button
    for (let step = 0; step < 8; step++) {
      await page.evaluate(() => {
        const scrollers = Array.from(document.querySelectorAll('div')).filter((el) => {
          if (el.offsetParent === null) return false;
          const st = window.getComputedStyle(el);
          return (st.overflowY === 'auto' || st.overflowY === 'scroll') && el.scrollHeight > el.clientHeight + 200;
        });
        const readerScroller = scrollers.sort((a, b) => b.clientWidth - a.clientWidth)[0];
        if (readerScroller) {
          readerScroller.scrollTop = readerScroller.scrollHeight - readerScroller.clientHeight - 80;
          readerScroller.dispatchEvent(new Event('scroll'));
        }
      });
      await sleep(250);
      const appended = await page.evaluate(() =>
        (document.body.innerText || '').includes('第2页正文标记：钟楼顶端的铜铃在晨雾中轻响'),
      );
      if (appended) break;
    }

    await page.getByText('第2页正文标记：钟楼顶端的铜铃在晨雾中轻响').locator('visible=true').first().waitFor({ state: 'visible' });
    // Scroll further so Page 2 marker is centered in viewport & active page updates to P.2/3
    await page.evaluate(() => {
      const marker = Array.from(document.querySelectorAll('div')).find((el) =>
        el.offsetParent !== null && (el.textContent || '').trim() === '第2页正文标记：钟楼顶端的铜铃在晨雾中轻响',
      );
      marker?.scrollIntoView({ block: 'center' });
    });
    await sleep(300);

    const page2ActiveText = await page.evaluate(() => document.body.innerText || '');
    const page2Updated = /P\.2\/3|第 2 \/ 3 页/.test(page2ActiveText);
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '06-novel-scroll-page2-1440x900.png') });
    record('R3.seamlessContinuousScroll', page2Updated, 'Page 2 appended automatically on scroll and updated active page indicator');

    await page.getByText('← 返回').locator('visible=true').first().click();
    await page.getByText('【插图集】二十二幅夜色插画与短章').locator('visible=true').first().waitFor({ state: 'visible' });

    // ------------------------------------------------------------------------
    // 4. R2: Multi-Image Non-Freezing & Menu Responsiveness (Thread 5003)
    // ------------------------------------------------------------------------
    await page.getByText('【插图集】二十二幅夜色插画与短章').locator('visible=true').first().click();
    await page.getByText('夜色插画集（22P）').locator('visible=true').first().waitFor({ state: 'visible' });

    // While the 22 delayed (150ms) images are loading, immediately click 排版 and measure latency
    const tMenuStart = performance.now();
    await page.getByText('排版').locator('visible=true').first().click();
    await page.getByText('阅读排版').locator('visible=true').first().waitFor({ state: 'visible' });
    const menuLatencyMs = performance.now() - tMenuStart;

    // Wait briefly so several images have decoded while others continue loading, then capture screenshot
    await sleep(600);
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '07-novel-multi-image-menu-1440x900.png') });
    record(
      'R2.multiImageMenuResponsiveness',
      menuLatencyMs < 350,
      `Typography menu opened in ${menuLatencyMs.toFixed(1)}ms during 22-image batch load`,
    );

    await page.keyboard.press('Escape');
    await sleep(200);
    await page.getByText('← 返回').locator('visible=true').first().click();
    await page.getByText('【长篇】星夜与风铃草（共30章）').locator('visible=true').first().waitFor({ state: 'visible' });

    // ------------------------------------------------------------------------
    // 5. R1 + R2 + R4: Manga Reader (6001) Fit / Double-Page / HUD / TOC
    // ------------------------------------------------------------------------
    await page.getByRole('button', { name: '漫画' }).locator('visible=true').first().click();
    await page.getByText('【汉化】仲夏夜的秘密花园（24P）').locator('visible=true').first().waitFor({ state: 'visible' });
    await page.getByText('【汉化】仲夏夜的秘密花园（24P）').locator('visible=true').first().click();
    await page.getByText('开始阅读').locator('visible=true').first().waitFor({ state: 'visible' });
    await page.getByText('开始阅读').locator('visible=true').first().click();

    // Opens at Page 12 of 24 from pre-seeded readProgress
    await page.getByText('菜单 12/24').locator('visible=true').first().waitFor({ state: 'visible' });
    await sleep(400);

    // Open Manga HUD and test responsiveness + Double-Page / Fit controls
    const tMangaHud = performance.now();
    await page.getByText('菜单 12/24').locator('visible=true').first().click();
    await page.getByText('页码目录').locator('visible=true').first().waitFor({ state: 'visible' });
    const mangaHudLatencyMs = performance.now() - tMangaHud;

    // Toggle double-page spread and Fit-Height on desktop 1440x900 + verify Ctrl+= zoom
    await page.getByText('单页').locator('visible=true').first().click();
    await page.getByText('双页 ✓').locator('visible=true').first().waitFor({ state: 'visible' });
    await page.getByText('适应宽度').locator('visible=true').first().click();
    await page.getByText('适应高度').locator('visible=true').first().waitFor({ state: 'visible' });
    await page.keyboard.press('Control+=');
    await page.getByText('125%').locator('visible=true').first().waitFor({ state: 'visible' });
    await page.keyboard.press('Control+0');
    await page.getByText('100%').locator('visible=true').first().waitFor({ state: 'visible' });
    await sleep(400);

    // Regression: ProgressStatusBar must not overlap HUD controls (e.g., 全屏) when HUD is open
    const hudOverlapCheck = await page.evaluate(() => {
      const statusMatches = Array.from(document.querySelectorAll('div')).filter(
        (el) => el.offsetParent !== null && /^11\/24\s+\d{1,2}:\d{2}$/.test((el.textContent || '').trim()),
      );
      const fullscreenBtn = Array.from(document.querySelectorAll('div')).find(
        (el) => el.offsetParent !== null && (el.textContent || '').trim() === '全屏',
      );
      if (!fullscreenBtn) return { ok: false, reason: 'missing 全屏 button' };
      if (statusMatches.length === 0) return { ok: true, hiddenWhileHudOpen: true };
      const fsRect = fullscreenBtn.getBoundingClientRect();
      const stRect = statusMatches[0].getBoundingClientRect();
      const overlaps = !(
        stRect.right <= fsRect.left ||
        stRect.left >= fsRect.right ||
        stRect.bottom <= fsRect.top ||
        stRect.top >= fsRect.bottom
      );
      return { ok: !overlaps, overlaps, fsRect, stRect };
    });
    record('R2.mangaHudNoStatusOverlap', hudOverlapCheck.ok, JSON.stringify(hudOverlapCheck));

    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '08-manga-reader-1440x900.png') });

    // Open Manga Page Jump / TOC Drawer -> verify active Page (11 or 12) is scrolled into view
    // AND preceding rows (第 9 页, 第 10 页) are visibly rendered above it with zero blank gap (R4)
    await page.getByText('页码目录').locator('visible=true').first().click();
    await page.getByText(/第 (11|12) 页 \(当前\)/).locator('visible=true').first().waitFor({ state: 'visible' });
    await sleep(350);

    const mangaTocCheck = await page.evaluate(() => {
      const findRowRect = (labelRe) => {
        const el = Array.from(document.querySelectorAll('div')).find(
          (d) => d.offsetParent !== null && labelRe.test((d.textContent || '').trim()),
        );
        if (!el) return null;
        let row = el;
        while (row && row.parentElement && row.getBoundingClientRect().height < 40) {
          row = row.parentElement;
        }
        return { el: row, rect: row.getBoundingClientRect() };
      };

      const active = findRowRect(/^第 (11|12) 页 \(当前\)$/);
      if (!active) return { found: false };
      let scroller = active.el.parentElement;
      while (scroller) {
        const st = window.getComputedStyle(scroller);
        if ((st.overflowY === 'auto' || st.overflowY === 'scroll') && scroller.scrollHeight > scroller.clientHeight) {
          break;
        }
        scroller = scroller.parentElement;
      }
      if (!scroller) return { found: true, hasScroller: false };
      const rRect = active.rect;
      const sRect = scroller.getBoundingClientRect();
      const row9 = findRowRect(/^第 9 页$/);
      const row10 = findRowRect(/^第 10 页$/);
      const row9Above = Boolean(
        row9 && row9.rect.top >= sRect.top - 5 && row9.rect.bottom <= rRect.top + 2,
      );
      const row10Above = Boolean(
        row10 && row10.rect.top >= sRect.top - 5 && row10.rect.bottom <= rRect.top + 2,
      );
      return {
        found: true,
        hasScroller: true,
        scrollTop: Math.round(scroller.scrollTop),
        inViewport: rRect.top >= sRect.top - 5 && rRect.bottom <= sRect.bottom + 5,
        row9Above,
        row10Above,
      };
    });

    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '09-manga-toc-drawer-1440x900.png') });
    record(
      'R4.mangaTocDefaultPosition',
      Boolean(
        mangaTocCheck.found &&
          mangaTocCheck.hasScroller &&
          mangaTocCheck.scrollTop > 0 &&
          mangaTocCheck.inViewport &&
          mangaTocCheck.row9Above &&
          mangaTocCheck.row10Above,
      ),
      `${JSON.stringify(mangaTocCheck)} | HUD latency=${mangaHudLatencyMs.toFixed(1)}ms`,
    );

    await page.getByText('关闭').locator('visible=true').first().click();
    await sleep(200);
    await page.getByText('← 返回').locator('visible=true').first().click();
    await page.getByText('← 返回').locator('visible=true').first().click();
    await page.getByRole('button', { name: '收藏' }).locator('visible=true').first().waitFor({ state: 'visible' });

    // ------------------------------------------------------------------------
    // 6. R1: Favorites Desktop Multi-Column View (1440x900)
    // ------------------------------------------------------------------------
    await page.getByRole('button', { name: '收藏' }).locator('visible=true').first().click();
    await page.getByText('【完结】夏末信笺与白色栀子花').locator('visible=true').first().waitFor({ state: 'visible' });
    await sleep(350);
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '10-favorites-1440x900.png') });
    record('R1.favoritesDesktopView', true, 'Favorites view rendered cleanly at 1440x900');

    record(
      'E2E.zeroUncaughtPageErrors',
      consoleErrors.length === 0,
      consoleErrors.length === 0 ? '0 uncaught page errors' : consoleErrors.join('; '),
    );

    console.log(`\nALL E2E CHECKS PASSED (${results.length}/${results.length})`);
  } catch (err) {
    if (electronApp) {
      const w = electronApp.windows()[0];
      if (w) {
        await w.screenshot({ path: path.join(SCREENSHOT_DIR, 'debug-error.png') }).catch(() => {});
        const txt = await w.evaluate(() => document.body?.innerText?.slice(0, 600) || '').catch(() => '');
        console.error('DEBUG_PAGE_TEXT:\n', txt);
      }
    }
    throw err;
  } finally {
    if (electronApp) {
      await electronApp.close().catch(() => {});
    }
    server.close();
    fs.rmSync(tmpUserDataDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

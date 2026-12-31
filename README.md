# 300轻小说

> 当前版本：**`v1.3`** ｜ 仓库：[`Mr-remon219/yamibo_novel_reader`](https://github.com/Mr-remon219/yamibo_novel_reader)

这是一个面向[百合会论坛](https://bbs.yamibo.com/)的第三方 **Android & Windows 桌面端** 阅读器，基于 **[duck123ducker/yamibo_manga_reader](https://github.com/duck123ducker/yamibo_manga_reader)**（300 阅读器 / 300 Reader）进行二次开发，专注于**轻小说/译文区长文阅读**体验，同时在侧边栏完整保留了原版漫画浏览与阅读功能。

## 作者与发布者

| 顺序 | 名称 | 负责内容 |
| --- | --- | --- |
| 1 | **duck123ducker**（base） | 原项目作者，提供基础架构、登录/WebView 通信、漫画阅读器与基础存储框架 |
| 2 | **柠檬山上的柠檬精** | 轻小说阅读与 Windows 桌面端二次开发与发布（轻小说主页、长文阅读页、桌面端 Electron 客户端、目录/楼主直达、无缝滑动加载、多图管线优化、简繁转换、收藏筛选与更新检测、多主题扩展） |

## 鸣谢（致谢原项目）

本项目基于 **duck123ducker** 开源的 **[300 Reader（yamibo_manga_reader）](https://github.com/duck123ducker/yamibo_manga_reader)** 开发，特此向原作者表示诚挚感谢！

- 原项目作者：`duck123ducker`（`<huster@duck.com>`）
- 原项目仓库：[https://github.com/duck123ducker/yamibo_manga_reader](https://github.com/duck123ducker/yamibo_manga_reader)
- 原项目遵循 Apache License 2.0，本项目继续沿用该开源协议，并保留原仓库 [LICENSE](./LICENSE) 与提交历史。

## 主要功能

- **轻小说/译文区主页**：启动默认进入轻小说/译文区（`fid=55`），支持切换文学区（`49`）/ TXT 小说区（`60`）、专区搜索、动态分类筛选、`已完结` 筛选，以及 `最新回复` / `最新发布` / `评论最多` / `观看最多` / `精华` 排序（普通列表与搜索模式均支持）。
- **轻小说长文阅读页**：支持连续滚动与左右分页模式（含音量键翻页）、`只看作者` 持久化、字号/行高/段距/边距/首行缩进自定义、插图展示、`<ruby>` 注音、引用与防剧透折叠块。
- **智能目录与楼主发帖直达**：
  - 带目录帖（HTML 或常见文本目录）：提供虚拟化章节列表（支持 `#1..#N` 编号）、章号/关键词直达、`正序 / 倒序`、`首章`、`最新章` 与 `定位当前`。
  - 无目录帖（及「贴主楼层」页签）：取消繁琐页码跳转，改为按**楼主第 N 次发帖直达**（含 `最新一次` 与自动校准真实楼主总发帖数）。
- **实时简繁转换**：基于 [`opencc-js`](https://github.com/nk2028/opencc-js) 提供 `原文` / `繁→简` / `简→繁` 三档切换（阅读页顶部栏、排版面板与全局设置三处入口，持久化生效），并支持收藏页跨简繁关键词搜索与排序。
- **收藏管理与楼主更新检测**：底部标签、主页右上角与侧边栏均可直达；精简为 `全部` / `已完结` / `连载中` / `译文` / `短篇` / `中长篇` 分类，支持 `状态` / `类型` / `版块` / `分类` / `排序` 多维筛选、自定义标签管理，以及检测并筛选**自上次阅读后楼主更新的帖子**。
- **13 套日/夜间主题**：日间 7 款（含 `百合经典`、`羊皮纸`、`豆沙绿`、`浅樱`、`绯樱粉`、`暮紫`、`晴空`），夜间 6 款（`静夜`、`极夜`、`樱夜`、`松烟`、`暖炭`、`紫夜`），主题弹窗支持日/夜间分段切换。
- **Windows 桌面版（Electron）**：独立原生桌面客户端（非模拟器），提供可折叠左侧导航栏（`220px`/`64px`）、1/2/3 列响应式网格、居中小说阅读栏（`560–1040px`）、可折叠目录侧栏（`Ctrl+B`）、可选双页、漫画缩放/适配与键盘导航，并保留原生登录窗口与持久化会话。
- **流畅度与多图加载优化**：限并发优先级图片管线（`MAX_CONCURRENT_IMAGE_FETCHES = 3`）、`O(1)` WebView 消息派发、虚拟化漫画阅读器与滑动窗口无缝加载（最多 8 页、回收偏移补偿、GET 去重与 60 页 LRU 缓存），避免多图页面卡死与翻页停顿。
- **目录默认定位当前进度**：小说目录（含异步全楼目录与桌面侧栏）与漫画页码抽屉打开时自动定位并高亮当前阅读进度。
- **侧边栏保留「漫画」入口**：原版漫画主页完整保留在侧边栏「漫画」中；遇权限不足进入论坛网页时提供顶部 `← 返回应用 | ‹ 后退 | 刷新` 工具栏。

## 本仓库与下载

- 本仓库地址：[https://github.com/Mr-remon219/yamibo_novel_reader](https://github.com/Mr-remon219/yamibo_novel_reader)
- 版本与发行说明：[Releases (`v1.3`)](https://github.com/Mr-remon219/yamibo_novel_reader/releases)
- 问题反馈：[Issues](https://github.com/Mr-remon219/yamibo_novel_reader/issues)

## 本地开发与测试

```bash
# 安装依赖
npm install

# 运行单元测试与 Electron 类型检查
npm test
npm run typecheck:electron

# TypeScript 类型检查（注：部分继承自原仓库的未改动遗留文件存在既有 strict 报错）
npm run typecheck

# 打包 Windows 桌面端（输出至 release/300轻小说-win32-x64.zip）
npm run desktop:package:win

# 预构建并编译 Android 应用（需 JDK 17 与 Android SDK）
npx expo prebuild --platform android
npx expo run:android
```

## 原项目预览

<img src="./docs/yamibo_manga_reader-preview.gif" alt="原项目 300 Reader 预览" style="width: 200px;">

## 开源协议

本项目基于 [Apache License 2.0](./LICENSE) 开源；与百合会论坛无直接官方关联，仅供个人学习与阅读交流使用。

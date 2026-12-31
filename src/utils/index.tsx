import {appStore} from "../store/appStore";
import {Image, Platform} from "react-native";
import {parse, HTMLElement} from 'node-html-parser';
import {TextDecoder} from 'text-encoding';
import {subscribe} from "valtio";
import {getFilename} from "expo-asset/build/AssetUris";
import {MMKVGetJson, MMKVSetJson, MMKVStorage} from "../store/MKKVStorage";
import Toast from "react-native-root-toast";
import {nativeApplicationVersion} from '../platform/application';
import {getDesktopBridge, isDesktopEnv} from '../platform/desktopBridge';
import {
  deleteAsync,
  documentDirectory,
  EncodingType,
  getInfoAsync,
  makeDirectoryAsync,
  readDirectoryAsync,
  writeAsStringAsync
} from "../platform/fileCache";
import {
  buildFavoritesApiUrl,
  buildFavoritesHtmlUrl,
  buildForumListUrl,
  buildNovelThreadUrl,
  FAVORITE_ADD_URL,
  FAVORITE_DELETE_URL,
  getMobileThreadUrl,
  LOGIN_URL,
  NO_CACHE_LIST
} from "../constants/urls";
import {
  ENUM_READ_DIRECTION,
  ENUM_ROW_DIRECTION,
  ENUM_SETTING_DIRECTION,
  type FavoriteContentType,
  type FavoriteItem,
  type FavoriteReadStatus,
  type NovelForumId,
  type NovelForumSort,
  type NovelReaderConfig,
  type NovelReadProgressEntry,
  type NovelThreadSummary,
  type ParsedNovelForumPage,
  type ParsedNovelThreadPage,
  type ScriptConversionMode,
  type ThemeId,
} from "../constants/types";
import {resolveThemeId} from "../constants/themes";
import {resolveScriptConversionMode} from "./chineseConverter";
import {
  parseNovelForumPage,
  parseNovelSearchResult,
  parseNovelThreadPage,
  replaceDecryptEmailInRoot,
  shouldUseDocCache,
} from "./novelParser";
import {
  applyAuthorUpdateCheck,
  getLatestOpPostFromPosts,
  hasAuthorUpdatedSinceRead,
  inferContentTypeFromTitle,
  inferSectionByFid,
  mergeFavoriteLists,
  normalizeFavoriteMetadata,
  observeForumThreadUpdate,
  parseFavoriteThreadsFromApi,
  parseFavoriteThreadsFromHtml,
  sanitizePoisonedFavoriteAuthors,
  toggleFavoriteInList,
  updateFavoriteCustomTagsInList,
  updateFavoriteReadStatusInList,
  updateFavoriteTagsInList,
} from "./favoriteService";
import {px2dp} from "../constants/Dimensions";
import {RefObject} from "react";
import {registerWebViewRequest, resolveWebViewResponse} from "./webViewBridge";
import {
  blobToDataUrlWithNewReader,
  clearMemoryPicCache,
  enqueueImageFetch,
  getCachedPic,
  type ImageFetchHandle,
  type ImagePriority,
  type PicData,
} from "./imagePipeline";
import {
  clearBoundedDocCache,
  dedupeDocRequest,
  getBoundedDocCache,
  prefetchNovelThreadPage as prefetchNovelThreadPagePipeline,
  runBoundedPicListPrefetch,
  setBoundedDocCache,
  setDefaultDocFetcher,
} from "./docPipeline";

export { px2dp };

export interface WebViewInjectTarget {
  injectJavaScript?: (script: string) => void;
}

// Single O(1) adapter forwarding legacy appStore.webViewResult writes into webViewBridge
subscribe(appStore.webViewResult, () => {
  const keys = Object.keys(appStore.webViewResult);
  for (const hash of keys) {
    const msg = appStore.webViewResult[hash];
    if (msg) {
      delete appStore.webViewResult[hash];
      resolveWebViewResponse({ ...msg, hash });
    }
  }
});

export function webViewRedirectTo(url: string) {
  appStore.webViewUrl = '';
  const schedule = typeof setImmediate === 'function'
    ? setImmediate
    : (fn: () => void) => setTimeout(fn, 0);
  schedule(() => {
    appStore.webViewUrl = String(url);
  });
}

export function getHash() {
  return Math.random().toString(36).slice(2)
}

export function getDocByWebView(
  url: string,
  method: string = 'GET',
  timeout: number = 30000,
  payload: string | null = null,
  options?: { skipCache?: boolean },
): Promise<string> {
  const urlKey = String(url);
  const useCache = shouldUseDocCache(urlKey, method, options?.skipCache, NO_CACHE_LIST);
  if (useCache) {
    const cached = getBoundedDocCache(appStore.urlRequestCache, urlKey);
    if (cached !== undefined) {
      return Promise.resolve(cached);
    }
  }

  return dedupeDocRequest(urlKey, useCache, async () => {
    const desktopBridge = getDesktopBridge();
    if (desktopBridge) {
      let res = await desktopBridge.fetchDoc({
        url: urlKey,
        method,
        timeout,
        payload,
      });
      if (
        res.code === 200 &&
        typeof res.result === 'string' &&
        res.result.startsWith('<script')
      ) {
        try {
          const signedPath = await desktopBridge.evalSignScript(res.result, urlKey);
          const signedUrl = signedPath.startsWith('http')
            ? signedPath
            : replaceUrlPathAndQuery(signedPath, urlKey);
          res = await desktopBridge.fetchDoc({
            url: signedUrl,
            method: 'GET',
            timeout,
            payload: null,
          });
        } catch (err) {
          throw err;
        }
      }
      if (res.code === 200) {
        if (useCache) {
          setBoundedDocCache(appStore.urlRequestCache, urlKey, res.result);
        }
        return res.result;
      }
      errorHandler(res.code);
      throw res.result;
    }

    const hash = getHash();
    return new Promise<string>((resolve, reject) => {
      registerWebViewRequest(
        hash,
        (msg) => {
          if (useCache) {
            setBoundedDocCache(appStore.urlRequestCache, urlKey, msg.result);
          }
          resolve(msg.result);
        },
        (err) => {
          const code = err && typeof err === 'object' && 'code' in err ? err.code : undefined;
          const result = err && typeof err === 'object' && 'result' in err ? err.result : err;
          reject(result);
          if (code !== undefined) {
            errorHandler(code);
          }
        },
        timeout + 3000,
      );
      appStore.webViewRequest[hash] = {
        type: 'doc',
        method: method,
        url: urlKey,
        timeout: timeout,
        payload: payload,
      };
    });
  });
}

setDefaultDocFetcher((url: string) =>
  getDocByWebView(url, 'GET', 30000, null, { skipCache: false }),
);

export function getTitlesByWebView(url: string): Promise<any[]> {
  return new Promise((resolve, reject) => {
    getDocByWebView(url).then(res => {
      const threadTitles = []
      const root = parse(String(res));
      replaceDecryptEmail(root)
      const tbodyElements = root.querySelectorAll('tbody[id*=normalthread_]');
      tbodyElements.forEach(tbody => {
        const aElement = tbody.querySelectorAll('tr')[0].querySelectorAll('th')[0].querySelectorAll('a')[2]
        const author = tbody.querySelectorAll('tr')[0].querySelectorAll('td')[1].querySelectorAll('a')[0]
        const date = tbody.querySelectorAll('tr')[0].querySelectorAll('td')[1].querySelectorAll('span')[0].innerText.trim()
        if(aElement != undefined){
          threadTitles.push({
            id: tbody.id.split('_')[1],
            title: aElement.text.trim(),
            author: author.getAttribute('href').split('-')[2].split('.')[0],
            authorName: author.innerText.trim(),
            date: date
          })
        }
      });
      resolve(threadTitles);
    })
  })
}

function getImageDimensions(uri: string): Promise<{ width: number; height: number }> {
  return new Promise((resolve) => {
    if (typeof Image !== 'undefined' && typeof Image.getSize === 'function') {
      Image.getSize(
        uri,
        (width, height) => resolve({ width, height }),
        () => resolve({ width: 0, height: 0 }),
      );
      return;
    }
    if (typeof globalThis !== 'undefined' && typeof (globalThis as any).Image === 'function') {
      const BrowserImage = (globalThis as any).Image;
      const img = new BrowserImage();
      img.onload = () => resolve({ width: img.naturalWidth || 0, height: img.naturalHeight || 0 });
      img.onerror = () => resolve({ width: 0, height: 0 });
      img.src = uri;
      return;
    }
    resolve({ width: 0, height: 0 });
  });
}

export function getPicByWebViewWithHandle(
  url: string,
  options?: { method?: string; timeout?: number; priority?: ImagePriority },
): ImageFetchHandle {
  const normalizedUrl = String(url || '').trim();
  const method = options?.method ?? 'GET';
  const timeout = options?.timeout ?? 30000;
  const priority = options?.priority ?? 'normal';

  if (!normalizedUrl) {
    return {
      promise: Promise.reject(new Error('Empty image URL')),
      boostPriority: () => {},
      cancel: () => {},
    };
  }

  const cached = getCachedPic(normalizedUrl);
  if (cached) {
    return {
      promise: Promise.resolve(cached),
      boostPriority: () => {},
      cancel: () => {},
    };
  }

  return enqueueImageFetch(
    normalizedUrl,
    async (): Promise<PicData> => {
      const desktopBridge = getDesktopBridge();
      if (desktopBridge) {
        const res = await desktopBridge.fetchPic({ url: normalizedUrl, timeout });
        if (res.code === 200) {
          return {
            hash: getHash(),
            url: normalizedUrl,
            timeout,
            code: 200,
            result: res.result,
            width: res.width || 0,
            height: res.height || 0,
          };
        }
        errorHandler(res.code);
        throw res.result;
      }

      if (Platform.OS !== 'web') {
        try {
          const cachedDisk = await getImageInCache(url2FileName(normalizedUrl));
          if (cachedDisk.exist && cachedDisk.uri) {
            const dims = await getImageDimensions(cachedDisk.uri);
            return {
              hash: getHash(),
              url: normalizedUrl,
              timeout,
              code: 200,
              result: cachedDisk.uri,
              width: dims.width,
              height: dims.height,
            };
          }
        } catch {
          // Continue to network fetch on cache lookup failure
        }
      }

      if (!normalizedUrl.startsWith('http') || normalizedUrl.includes('bbs.yamibo.com')) {
        if (Platform.OS === 'web') {
          try {
            const response = await fetch(normalizedUrl);
            if (!response.ok) {
              throw {
                hash: getHash(),
                url: normalizedUrl,
                timeout: 0,
                code: response.status,
                result: String(response.status),
              };
            }
            const imageBlob = await response.blob();
            const base64Data = await blobToDataUrlWithNewReader(imageBlob);
            const dims = await getImageDimensions(base64Data);
            return {
              hash: getHash(),
              url: normalizedUrl,
              timeout,
              code: 200,
              result: base64Data,
              width: dims.width,
              height: dims.height,
            };
          } catch (e) {
            throw {
              hash: getHash(),
              url: normalizedUrl,
              timeout: 0,
              code: 602,
              result: String(e),
            };
          }
        }

        const hash = getHash();
        const msg = await new Promise<any>((resolve, reject) => {
          registerWebViewRequest(
            hash,
            (resMsg) => resolve(resMsg),
            (err) => {
              const code = err && typeof err === 'object' && 'code' in err ? err.code : undefined;
              const result = err && typeof err === 'object' && 'result' in err ? err.result : err;
              if (code !== undefined) {
                errorHandler(code);
              }
              reject(result);
            },
            timeout + 3000,
          );
          appStore.webViewRequest[hash] = {
            type: 'pic',
            url: normalizedUrl,
            method,
            timeout,
          };
        });

        let finalUri = msg.result;
        let finalW = Number(msg.width) || 0;
        let finalH = Number(msg.height) || 0;
        try {
          const savedPath = await saveImageToCache(msg.result, url2FileName(normalizedUrl), 'b64');
          if (savedPath) {
            finalUri = savedPath;
            if (!finalW || !finalH) {
              const dims = await getImageDimensions(savedPath);
              finalW = dims.width;
              finalH = dims.height;
            }
          }
        } catch {
          // Fallback to base64 payload returned by WebView
        }
        return {
          hash,
          url: normalizedUrl,
          timeout,
          code: 200,
          result: finalUri,
          width: finalW,
          height: finalH,
        };
      }

      try {
        const response = await fetch(normalizedUrl);
        if (!response.ok) {
          throw {
            hash: getHash(),
            url: normalizedUrl,
            timeout: 0,
            code: response.status,
            result: String(response.status),
          };
        }
        const imageBlob = await response.blob();
        const base64Data = await blobToDataUrlWithNewReader(imageBlob);
        let finalUri = base64Data;
        if (Platform.OS !== 'web') {
          try {
            const savedPath = await saveImageToCache(base64Data, url2FileName(normalizedUrl), 'blob');
            if (savedPath) {
              finalUri = savedPath;
            }
          } catch {
            // Keep base64 URI if disk save fails
          }
        }
        const dims = await getImageDimensions(finalUri);
        return {
          hash: getHash(),
          url: normalizedUrl,
          timeout,
          code: 200,
          result: finalUri,
          width: dims.width,
          height: dims.height,
        };
      } catch (e) {
        if (e && typeof e === 'object' && 'code' in e) {
          throw e;
        }
        throw {
          hash: getHash(),
          url: normalizedUrl,
          timeout: 0,
          code: 602,
          result: String(e),
        };
      }
    },
    priority,
  );
}

export function getPicByWebView(
  url: string,
  method = 'GET',
  timeout: number = 30000,
  options?: { priority?: ImagePriority },
): Promise<PicData> {
  return getPicByWebViewWithHandle(url, {
    method,
    timeout,
    priority: options?.priority,
  }).promise;
}

export function checkImageListInMKKV(id) {
  // const cache = MMKVStorage.getString(`imageList.${id}`)
  let cache = null
  try {
    cache = MMKVGetJson(`imageList.${id}`)
  } catch (e) {
  }
  if (!!cache && cache.length !== 0) {
    return {exist: true, data: cache}
  } else {
    return {exist: false}
  }
}

export function getThreadsImageListByWebView(id: string, author: string) {
  return new Promise((resolve, reject) => {
    const check = checkImageListInMKKV(id)
    if (check.exist) {
      resolve(check['data'])
    } else {
      getDocByWebView(`https://bbs.yamibo.com/thread-${id}-1-1.html?mobile=no&authorid=${author}`).then(res => {
        const imgList = []
        const root = parse(String(res));
        let zoomImages = root.querySelectorAll('img.zoom[file*="data/attachment"]');
        if (zoomImages.length === 0) {
          zoomImages = root.querySelectorAll('img.zoom')
        }
        zoomImages.forEach(function (img) {
          imgList.push(img.getAttribute('file'))
        });
        // MMKVStorage.set(`imageList.${id}`, JSON.stringify(imgList))
        MMKVSetJson(`imageList.${id}`, imgList)
        resolve(imgList)
      })
    }
  })
}

export function errorHandler(code) {
  switch (code) {
    case 403: {
      if (appStore.webViewMode !== 'login') {
        webViewRedirectTo('https://bbs.yamibo.com/home.php?mod=space&mobile=no')
      }
      alert('人机验证')
      break
    }
    default: {
      Toast.show(code, {position: 0})
    }
  }
}

// px2dp is re-exported from ../constants/Dimensions above

export function uniqueJsonArray(array) {
  return array.reduce((accumulator, currentValue) => {
    const key = JSON.stringify(currentValue);
    if (!accumulator[key]) {
      accumulator[key] = true;
      accumulator.result.push(currentValue);
    }
    return accumulator;
  }, {result: []}).result;
}

export function getSignedUrl(script: string, hash, url, timeout) {
  const html = getScriptContent(script)
  const signHash = getHash()
  appStore.scriptRequest[signHash] = html
  const unsubscribe = subscribe(appStore.scriptResult, () => {
    if (appStore.scriptResult.hasOwnProperty(signHash)) {
      unsubscribe();
      const path = appStore.scriptResult[signHash]
      delete appStore.scriptResult[signHash]
      appStore.webViewRequest[hash] = {
        type: 'doc',
        url: replaceUrlPathAndQuery(path, url),
        method: 'GET',
        timeout: timeout
      }
    }
  });
}

export function getScriptContent(script: string) {
  const root = parse(script);
  const scriptTags = root.querySelectorAll('script');
  return scriptTags[0].innerHTML
}

export function addQueryParam(url, params) {
  const separator = url.includes('?') ? '&' : '?';
  const queryParams = Object.keys(params).map(key => `${encodeURIComponent(key)}=${encodeURIComponent(params[key])}`).join('&');
  return `${url}${separator}${queryParams}`;
}

export function getUrlPathWithQuery(url) {
  const parsedUrl = new URL(url);
  return parsedUrl.pathname + parsedUrl.search;
}

export function replaceUrlPathAndQuery(pathWithQuery, newUrl) {
  const parsedUrl = new URL(newUrl);
  const [newPath, newQuery] = pathWithQuery.split('?');
  parsedUrl.pathname = newPath;
  if (newQuery) {
    parsedUrl.search = `?${newQuery}`;
  } else {
    parsedUrl.search = '';
  }
  return parsedUrl.toString();
}

export async function ensureDirExists(dir) {
  const dirInfo = await getInfoAsync(dir);
  if (!dirInfo.exists) {
    console.log("directory doesn't exist, creating…");
    await makeDirectoryAsync(dir, {intermediates: true});
  }
}

export function saveImageToCache(data: string, fileName: string, type: 'b64' | 'blob'): Promise<string> {
  return new Promise(async (resolve, reject) => {
    try {
      if (Platform.OS === 'web' || !documentDirectory) {
        resolve(data);
        return;
      }
      let base64Data = '';
      if (type === 'b64') {
        const matches = String(data).match(/^data:([A-Za-z-+\/]+);base64,(.+)$/);
        base64Data = matches ? matches[2] : String(data).split(',')[1] || '';
      } else if (type === 'blob') {
        base64Data = String(data).split(',')[1] || '';
      }
      if (!base64Data) {
        throw new Error('Empty base64 image payload');
      }
      const cacheDirectory = documentDirectory + 'cache/images/';
      await ensureDirExists(cacheDirectory);
      const cachePath = cacheDirectory + fileName;
      await writeAsStringAsync(cachePath, base64Data, {
        encoding: EncodingType.Base64,
      });
      resolve(cachePath);
    } catch (error) {
      reject(error);
    }
  });
}

export function getImageInCache(fileName: string): Promise<{ exist: boolean; uri?: string }> {
  return new Promise(async (resolve, reject) => {
    try {
      const fileUri = documentDirectory + 'cache/images/' + fileName;
      const fileInfo = await getInfoAsync(fileUri, {md5: false});
      if (fileInfo.exists) {
        resolve({exist: true, uri: fileInfo.uri});
      } else {
        resolve({exist: false});
      }
    } catch (error) {
      reject(new Error('检查文件时出错: ' + error.message));
    }
  });
}

export function url2FileName(url) {
  // return url.split('/').pop()
  const lastDotIndex = url.lastIndexOf('.');
  if (lastDotIndex === -1) {
    return url.replace(/[\/\:\?\#\[\]\@\!\$\&\'\(\)\*\+\,\;\=\% \<\>\"\\\{\}\|\^\`]/g, '_');
  } else {
    let firstPart = url.substring(0, lastDotIndex);
    let secondPart = url.substring(lastDotIndex);
    firstPart = firstPart.replace(/[\/\:\?\#\[\]\@\!\$\&\'\(\)\*\+\,\;\=\% \<\>\"\\\{\}\|\^\`\.]/g, '_');
    secondPart = secondPart.replace(/[\/\:\?\#\[\]\@\!\$\&\'\(\)\*\+\,\;\=\% \<\>\"\\\{\}\|\^\`]/g, '_');
    return firstPart + secondPart;
  }
}

export function parseSearchResult(res) {
  const root = parse(String(res));
  let nextPageUrl = ''
  try {
    nextPageUrl = root.querySelector('div.pg').querySelector('a.nxt').getAttribute('href');
  } catch (e) {
  }
  const threads = root.querySelectorAll('li.pbw')
  const threadsInfos = threads.map(thread => {
    return {
      id: thread.getAttribute('id'),
      title: thread.querySelector('h3').innerText.trim(),
      author: thread.querySelectorAll('p')[2].querySelectorAll('span')[1].querySelector('a').getAttribute('href').split('-')[2].split('.')[0],
      authorName: thread.querySelectorAll('p')[2].querySelectorAll('span')[1].querySelector('a').innerText.trim(),
      date: thread.querySelectorAll('p')[2].querySelectorAll('span')[0].innerText.trim()
    }
  })
  return {
    threadList: threadsInfos,
    nextPageUrl: nextPageUrl
  }
}

export function getNextSearchPage(url) {
  return new Promise((resolve, reject) => {
    getDocByWebView(url).then(res => {
      resolve(parseSearchResult(res))
    })
  })
}

export function searchThread(keyWords: string): Promise<{ threadList: any[]; nextPageUrl: string }> {
  const url = addQueryParam('/search.php', {
    mod: 'forum',
    formhash: appStore.formHash,
    srchtxt: keyWords,
    'srchfid[]': 30,
    mobile: 'no',
    searchsubmit: 'yes'
  })
  return new Promise((resolve, reject) => {
    getDocByWebView(url, 'POST').then(res => {
      resolve(parseSearchResult(res))
    })
  })
}

export function rateThreadPost(tid, pid, score, reason) {
  const url = addQueryParam('/forum.php', {
    mod: 'misc',
    action: 'rate',
    ratesubmit: 'yes',
    infloat: 'yes',
    inajax: '1'
  })
  const payload = new URLSearchParams({
    formhash: appStore.formHash,
    tid: tid,
    pid: pid,
    referer: `https://bbs.yamibo.com/forum.php?mod=viewthread&tid=${tid}#pid${pid}`,
    handlekey: "rate",
    score1: score,
    reason: reason
  });
  return new Promise((resolve, reject) => {
    getDocByWebView(url, 'POST', 30000, payload.toString()).then(res => {
      if(res.includes('感谢您的参与')) resolve('success')
      else reject('error')
    }).catch(e => {
      reject(e)
    })
  })
}

export function rateThread(tid, score, reason) {
  return new Promise((resolve, reject) => {
    getDocByWebView(`https://bbs.yamibo.com/forum.php?mod=viewthread&tid=${tid}&mobile=2`).then(res => {
      const root = parse(String(res));
      const pid = root.querySelector('div[id*=pid]').getAttribute('id').slice(3).trim()
      rateThreadPost(tid, pid, score, reason).then(res => {
        resolve(res)
      }).catch(e => {
        reject(e)
      })
    })
  })
}

export function initDownloadManga(id, imageList, author, authorName, title, date) {
  MMKVSetJson(`downloadMangas.${id}`, {
    id: id,
    imageList: imageList,
    title: title,
    author: author,
    authorName: authorName,
    date: date,
    progress: 0,
    createTime: Date.now(),
    imageListInfo: {},
    status: ''
  })
  continueDownloadManga(id, imageList, author, authorName, title, date)
}

export function continueDownloadManga(id, imageList, author, authorName, title, date) {
  const path = documentDirectory + `downloads/${id}/`
  ensureDirExists(path).then(() => {
    const info = MMKVGetJson(`downloadMangas.${id}`)
    appStore.downloadProgress[id] = {
      id: id,
      imageList: info.imageList,
      progress: info.progress,
      createTime: info.createTime,
      continueTime: Date.now(),
      status: 'queue' //pause,complete,downloading,''
    }
  })
}

function decodeEmail(encodedString) {
  let result = "";
  let key = parseInt(encodedString.substr(0, 2), 16);
  let encodedChars = encodedString.slice(2).match(/.{1,2}/g);
  for (let i = 0; i < encodedChars.length;) {
    let hex = encodedChars[i];
    let charCode = parseInt(hex, 16) ^ key;
    if (charCode >= 0x80) {
      let bytesCount;
      if (charCode >= 0xF0) bytesCount = 4;
      else if (charCode >= 0xE0) bytesCount = 3;
      else bytesCount = 2;
      let multibyte = [charCode];
      for (let j = 1; j < bytesCount; j++) {
        i++;
        multibyte.push(parseInt(encodedChars[i], 16) ^ key);
      }
      let charBytes = new Uint8Array(multibyte);
      let decoder = new TextDecoder();
      result += decoder.decode(charBytes);
    } else {
      result += String.fromCharCode(charCode);
    }
    i++;
  }
  return result;
}

function replaceDecryptEmail(element: HTMLElement) {
  replaceDecryptEmailInRoot(element);
}

export function getThreadAuthorComment(id) {
  return new Promise((resolve, reject) => {
    getDocByWebView(`https://bbs.yamibo.com/forum.php?mod=viewthread&tid=${id}&mobile=2`).then(res => {
      const root = parse(String(res));
      replaceDecryptEmail(root)
      resolve(root.querySelector('div[id*=pid]').querySelector('div.message').innerText.trim());
    })
  })
}

export function getThreadRateInfo(id) {
  return new Promise((resolve, reject) => {
    getDocByWebView(`https://bbs.yamibo.com/forum.php?mod=viewthread&tid=${id}&mobile=2`).then(res => {
      const root = parse(String(res));
      const pid = root.querySelector('div[id*=pid]').getAttribute('id').slice(3).trim()
      getDocByWebView(`https://bbs.yamibo.com/forum.php?mod=misc&action=rate&tid=${id}&pid=${pid}&mobile=2&inajax=1`).then(res => {
        if (String(res).includes('抱歉，您不能对同一个帖子重复评分')) {
          resolve({
            rated: true
          })
        } else {
          resolve({
            rated: false
          })
        }
      }).catch(e => {
        reject(e)
      })
    }).catch(e => {
      reject(e)
    })
  })
}

export function replaceNewlines(inputString) {
  return inputString.replace(/(\n|\r|\r\n|&nbsp;){3,}/g, '\n\n').replace(/&nbsp;/g, ' ');
}

export function getMyInfo() {
  getDocByWebView('https://bbs.yamibo.com/home.php?mod=space&mobile=no').then(res => {
    const document = parse(String(res))
    const name = document.querySelector('div.hm').innerText.trim()
    let avatarUri = document.querySelector('img.user_avatar').getAttribute('src')
    if (getFilename(avatarUri) === 'noavatar.svg') avatarUri = ''
    Object.assign(appStore.myInfo, {
      avatarUri: avatarUri,
      nickName: name
    })
    MMKVSetJson('myAccountInfo', {
      avatarUri: avatarUri,
      nickName: name
    })
  })
}

const clearDirectory = async (directoryUri) => {
  try {
    const fileInfoArray = await readDirectoryAsync(directoryUri);
    for (const fileInfo of fileInfoArray) {
      const fileUri = `${directoryUri}/${fileInfo}`;
      await deleteAsync(fileUri, {idempotent: true});
    }
    console.log('All files in directory cleared successfully.');
  } catch (error) {
    console.error('Error while clearing directory:', error);
  }
};

export async function clearCache() {
  if (Platform.OS !== 'web' && documentDirectory) {
    await clearDirectory(documentDirectory + `cache/`);
    await clearDirectory(documentDirectory + `downloads/`);
  }
  clearMemoryPicCache();
  clearBoundedDocCache(appStore.urlRequestCache);
  const desktopBridge = getDesktopBridge();
  if (desktopBridge) {
    await desktopBridge.clearImageCache();
  }
  MMKVStorage.getAllKeys().forEach(key => {
    if (key.includes('imageList.')) {
      MMKVStorage.delete(key);
    }
  });
  MMKVStorage.delete('imageList');
  Toast.show('清除成功！', {position: 0});
}

export async function checkLogin() {
  return new Promise((resolve, reject) => {
    getDocByWebView(LOGIN_URL).then(res => {
      const root = parse(String(res));
      const loginBtn = root.querySelector('div.btn_login');
      if (!loginBtn) {
        MMKVStorage.set('loginStatus', true)
        appStore.loggingStatus = true;
        getMyInfo()
      } else {
        MMKVStorage.set('loginStatus', false)
        appStore.loggingStatus = false;
        appStore.webViewMode = 'login'
      }
      resolve(loginBtn)
    }).catch(error => {
      reject(error)
    })
  })
}

function normalizeSemver(version?: string | null): string {
  const cleaned = (version || '').trim().replace(/^v/i, '');
  const parts = cleaned.split('.').map((p) => (p.trim() || '0'));
  while (parts.length < 3) parts.push('0');
  return parts.slice(0, 3).join('.');
}

export async function checkUpdate() {
  return new Promise<any>((resolve, reject) => {
    fetch('https://api.github.com/repos/Mr-remon219/yamibo_novel_reader/releases/latest')
      .then((response) => {
        if (!response.ok) {
          throw new Error('网络请求错误');
        }
        return response.json();
      })
      .then((data) => {
        if (!data?.tag_name) {
          resolve({hasUpdate: false});
          return;
        }
        const current = normalizeSemver(nativeApplicationVersion || '1.0.0');
        const latest = normalizeSemver(String(data.tag_name));
        if (current !== latest) {
          resolve({hasUpdate: true, data: {version: data.tag_name, info: data.body, url: data.html_url}});
        } else {
          resolve({hasUpdate: false});
        }
      })
      .catch((err) => {
        reject(err);
      });
  });
}

export async function switchReadDirection() {
  appStore.config.readDirection = appStore.config.readDirection ? ENUM_READ_DIRECTION.COL : ENUM_READ_DIRECTION.ROW;
  saveConfig()
}

export async function switchReadRowDirection() {
  appStore.config.readRowDirection = appStore.config.readRowDirection ? ENUM_ROW_DIRECTION.R_TO_L : ENUM_ROW_DIRECTION.L_TO_R;
  saveConfig()
}

export async function switchVolPaging() {
  appStore.config.volPaging = !appStore.config.volPaging;
  saveConfig()
}

export function saveConfig() {
  MMKVSetJson('config', appStore.config)
}

export const fillInfoById = async (id: string): Promise<{ id: string; author: string; authorName: string; title: string; date: string }> => {
  return new Promise((resolve, reject) => {
    getDocByWebView(getMobileThreadUrl(id)).then(res => {
      try{
        const document = parse(String(res));
        const authUlEle = document.querySelector('ul.authi');
        const authorNameEle = authUlEle.querySelector('span.z').querySelector('a')
        const authorName = authorNameEle.innerText.trim()
        const author = authorNameEle.getAttribute('href').split('uid=')[1].split('&')[0]
        const titleEle = document.querySelector('div.view_tit')
        const title = titleEle.lastChild.textContent.trim()
        const dateEle = document.querySelector('li.mtime')
        const date = dateEle.lastChild.textContent.trim()
        const result = {
          id,
          author,
          authorName,
          title,
          date
        }
        resolve(result)
      }catch (e) {
        reject(e)
      }
    }).catch(e => { reject(e) })
  })
};

export function getQueryValue(url, key) {
  const queryString = url.split('?').pop().split('#')[0];
  const regex = /([^&=]+)=([^&]*)/g;
  let match;
  while ((match = regex.exec(queryString))) {
    if (decodeURIComponent(match[1]) === key) {
      return decodeURIComponent(match[2]);
    }
  }
  const simpleParams = queryString.split('&');
  for (const param of simpleParams) {
    const [k, v] = param.split('=');
    if (decodeURIComponent(k) === key) {
      return decodeURIComponent(v);
    }
  }
  return null;
}

export const storageReadProgress = (id: string, page: number) => {
  appStore.readProgress[String(id)] = page
  MMKVSetJson('readProgress', appStore.readProgress)
}

export const insertImageToWebview = (
  webViewRef: RefObject<WebViewInjectTarget | null>,
  index: number,
  picData: Pick<PicData, 'result'>,
) => {
  if (webViewRef.current && typeof webViewRef.current.injectJavaScript === 'function') {
    webViewRef.current.injectJavaScript(`
      try{
        var divElement = document.querySelector('div[id="${index}"]');
        var imgElement = document.createElement('img');
        imgElement.src = '${picData.result}';
        imgElement.style.width = '100vw';
        while (divElement.firstChild) {
          divElement.removeChild(divElement.firstChild);
        }
        divElement.appendChild(imgElement);
      }catch(e){
      // ReactNativeWebView.postMessage(e.toString())
      }
    `)
  }
}

export const getPicListThread = async (
  imageList: string[],
  webViewRef: RefObject<WebViewInjectTarget | null>,
) => {
  appStore.reading = true;
  await runBoundedPicListPrefetch(
    imageList,
    () => appStore.readingPage,
    () => appStore.reading,
    (url, priority) => getPicByWebView(url, 'GET', 30000, { priority }),
    (index, picData) => {
      insertImageToWebview(webViewRef, index, picData);
    },
    { concurrency: 3, lookahead: 4, maxErrors: 5 },
  );
}

export const getSettingReadDirection = (): ENUM_SETTING_DIRECTION => {
  if(appStore.config.readDirection === ENUM_READ_DIRECTION.COL) {
    return ENUM_SETTING_DIRECTION.T_TO_B
  }else if(appStore.config.readDirection === ENUM_READ_DIRECTION.ROW) {
    if(appStore.config.readRowDirection === ENUM_ROW_DIRECTION.R_TO_L) {
      return ENUM_SETTING_DIRECTION.R_TO_L
    }else if(appStore.config.readRowDirection === ENUM_ROW_DIRECTION.L_TO_R) {
      return ENUM_SETTING_DIRECTION.L_TO_R
    }
  }
  return ENUM_SETTING_DIRECTION.R_TO_L
}

export async function ensureFormHash(): Promise<string> {
  if (appStore.formHash && appStore.formHash.trim()) {
    return appStore.formHash.trim();
  }
  const html = await getDocByWebView(
    'https://bbs.yamibo.com/forum.php?mobile=no',
    'GET',
    30000,
    null,
    { skipCache: true },
  );
  const root = parse(String(html));
  const inputVal = root.querySelector('input[name="formhash"]')?.getAttribute('value')?.trim();
  if (inputVal) {
    appStore.formHash = inputVal;
    return inputVal;
  }
  const regexMatch = String(html).match(/formhash=([a-f0-9]{6,16})/i);
  if (regexMatch && regexMatch[1]) {
    appStore.formHash = regexMatch[1];
    return regexMatch[1];
  }
  throw new Error('无法获取 formhash，请先确认已登录百合会账号');
}

export async function getNovelForumList(
  fid: NovelForumId,
  page: number = 1,
  sort: NovelForumSort = 'lastpost',
  typeId?: string,
  skipCache: boolean = false,
): Promise<ParsedNovelForumPage> {
  const url = buildForumListUrl(fid, page, sort, typeId);
  const html = await getDocByWebView(url, 'GET', 30000, null, { skipCache });
  return parseNovelForumPage(html, fid, page);
}

export async function searchNovelThreads(
  keyword: string,
  fids: NovelForumId[] = ['55', '49', '60'],
): Promise<{ threads: NovelThreadSummary[]; nextPageUrl: string }> {
  const formhash = await ensureFormHash();
  const params = new URLSearchParams();
  params.append('formhash', formhash);
  params.append('srchtxt', keyword);
  params.append('searchsubmit', 'yes');
  const targetFids = fids && fids.length > 0 ? fids : (['55'] as NovelForumId[]);
  for (const fid of targetFids) {
    params.append('srchfid[]', fid);
  }
  const html = await getDocByWebView(
    'https://bbs.yamibo.com/search.php?mod=forum&mobile=no',
    'POST',
    30000,
    params.toString(),
    { skipCache: true },
  );
  return parseNovelSearchResult(html);
}

export async function getNextNovelSearchPage(
  nextPageUrl: string,
): Promise<{ threads: NovelThreadSummary[]; nextPageUrl: string }> {
  const fullUrl = nextPageUrl.startsWith('http')
    ? nextPageUrl
    : `https://bbs.yamibo.com/${nextPageUrl.replace(/^\//, '')}`;
  const html = await getDocByWebView(fullUrl, 'GET', 30000, null, { skipCache: true });
  return parseNovelSearchResult(html);
}

export async function prefetchNovelThreadPage(
  tid: string,
  page: number,
  authorOnly: boolean = true,
  authorId?: string,
  fetcher?: (url: string) => Promise<string>,
): Promise<ParsedNovelThreadPage | null> {
  return prefetchNovelThreadPagePipeline(
    tid,
    page,
    authorOnly,
    authorId,
    fetcher ?? ((url: string) => getDocByWebView(url, 'GET', 30000, null, { skipCache: false })),
  );
}

export async function getNovelThreadPage(
  tid: string,
  page: number = 1,
  authorOnly: boolean = true,
  authorId?: string,
  skipCache: boolean = false,
): Promise<ParsedNovelThreadPage> {
  let resolvedAuthorId = authorId;
  if (authorOnly && !resolvedAuthorId && page > 1) {
    const page1Url = buildNovelThreadUrl(tid, 1, false);
    const page1Html = await getDocByWebView(page1Url, 'GET', 30000, null, { skipCache });
    const page1Parsed = parseNovelThreadPage(page1Html, tid, {
      currentPage: 1,
      authorOnly: false,
    });
    if (page1Parsed.accessDeniedReason) {
      return page1Parsed;
    }
    resolvedAuthorId = page1Parsed.authorId;
  }

  const url = buildNovelThreadUrl(tid, page, authorOnly, resolvedAuthorId);
  const html = await getDocByWebView(url, 'GET', 30000, null, { skipCache });
  return parseNovelThreadPage(html, tid, {
    currentPage: page,
    authorOnly,
    expectedAuthorId: resolvedAuthorId,
  });
}

export async function syncRemoteFavorites(maxPages: number = 3): Promise<FavoriteItem[]> {
  appStore.favoritesSyncStatus = {
    ...appStore.favoritesSyncStatus,
    syncing: true,
    error: '',
  };
  try {
    const remoteItems: FavoriteItem[] = [];
    let memberUid = '';
    let useHtmlFallback = false;

    for (let page = 1; page <= maxPages; page++) {
      if (!useHtmlFallback) {
        const apiUrl = buildFavoritesApiUrl(page);
        const raw = await getDocByWebView(apiUrl, 'GET', 30000, null, { skipCache: true });
        let parsedJson: any = null;
        try {
          parsedJson = JSON.parse(raw);
        } catch {
          parsedJson = null;
        }
        if (parsedJson && parsedJson.Variables && Array.isArray(parsedJson.Variables.list)) {
          if (!memberUid && parsedJson.Variables.member_uid) {
            memberUid = String(parsedJson.Variables.member_uid).trim();
          }
          const pageItems = parseFavoriteThreadsFromApi(raw);
          remoteItems.push(...pageItems);
          const perPage = parseInt(String(parsedJson.Variables.perpage || '20'), 10) || 20;
          const totalCount = parseInt(String(parsedJson.Variables.count || '0'), 10) || 0;
          if (
            pageItems.length === 0 ||
            pageItems.length < perPage ||
            (totalCount > 0 && remoteItems.length >= totalCount)
          ) {
            break;
          }
          continue;
        } else {
          useHtmlFallback = true;
        }
      }

      if (useHtmlFallback) {
        const htmlUrl = buildFavoritesHtmlUrl(page);
        const html = await getDocByWebView(htmlUrl, 'GET', 30000, null, { skipCache: true });
        const pageItems = parseFavoriteThreadsFromHtml(html);
        remoteItems.push(...pageItems);
        if (pageItems.length === 0 || !String(html).includes('class="nxt"')) {
          break;
        }
      }
    }

    const sanitizedLocal = sanitizePoisonedFavoriteAuthors([...appStore.favorites], memberUid);
    const merged = mergeFavoriteLists(
      remoteItems,
      sanitizedLocal.items,
      {...appStore.deletedFavoriteIds},
      appStore.readProgress,
      appStore.novelReadProgress,
    );
    appStore.favorites = merged;
    MMKVSetJson('favorites', merged);
    appStore.favoritesSyncStatus = {
      syncing: false,
      lastSyncedAt: Date.now(),
      error: '',
    };
    return merged;
  } catch (err) {
    appStore.favoritesSyncStatus = {
      ...appStore.favoritesSyncStatus,
      syncing: false,
      error: err instanceof Error ? err.message : String(err),
    };
    throw err;
  }
}

export async function toggleThreadFavorite(input: {
  id: string;
  title: string;
  author?: string;
  authorName?: string;
  fid?: string;
  contentType?: FavoriteContentType;
}): Promise<{ isFavorited: boolean; remoteSynced: boolean }> {
  const result = toggleFavoriteInList(
    [...appStore.favorites],
    {...appStore.deletedFavoriteIds},
    input,
  );
  appStore.favorites = result.favorites;
  appStore.deletedFavoriteIds = result.deletedFavoriteIds;
  MMKVSetJson('favorites', result.favorites);
  MMKVSetJson('deletedFavoriteIds', result.deletedFavoriteIds);

  try {
    const formhash = await ensureFormHash();
    if (result.isFavorited) {
      const payload = new URLSearchParams({
        formhash,
        id: input.id,
        type: 'thread',
        favoritesubmit: 'true',
      }).toString();
      await getDocByWebView(FAVORITE_ADD_URL, 'POST', 30000, payload, { skipCache: true });
      return { isFavorited: true, remoteSynced: true };
    } else if (result.removedFavId) {
      const payload = new URLSearchParams({
        formhash,
        delfavorite: 'true',
        deletesubmit: 'true',
      });
      payload.append('favorite[]', result.removedFavId);
      await getDocByWebView(FAVORITE_DELETE_URL, 'POST', 30000, payload.toString(), {
        skipCache: true,
      });
      return { isFavorited: false, remoteSynced: true };
    }
    return { isFavorited: result.isFavorited, remoteSynced: false };
  } catch {
    return { isFavorited: result.isFavorited, remoteSynced: false };
  }
}

export async function getNovelThreadPageByUrl(
  url: string,
  tid: string,
  options?: {
    authorOnly?: boolean;
    expectedAuthorId?: string;
    skipCache?: boolean;
    fallbackPage?: number;
  },
): Promise<ParsedNovelThreadPage> {
  const fullUrl = url.startsWith('http')
    ? url
    : `https://bbs.yamibo.com/${url.replace(/^\//, '')}`;
  const html = await getDocByWebView(fullUrl, 'GET', 30000, null, {
    skipCache: Boolean(options?.skipCache),
  });
  return parseNovelThreadPage(html, tid, {
    currentPage: options?.fallbackPage && options.fallbackPage > 0 ? options.fallbackPage : 1,
    authorOnly: options?.authorOnly ?? false,
    expectedAuthorId: options?.expectedAuthorId,
  });
}

export function observeNovelForumThreadsForUpdates(threads: NovelThreadSummary[]): void {
  if (!Array.isArray(threads) || threads.length === 0 || appStore.favorites.length === 0) {
    return;
  }
  const byId = new Map<string, NovelThreadSummary>();
  for (const t of threads) {
    if (t && t.id) byId.set(t.id, t);
  }
  let changed = false;
  const nextFavorites = appStore.favorites.map((fav) => {
    const matched = byId.get(fav.id);
    if (!matched) return fav;
    const updated = observeForumThreadUpdate(fav, matched);
    if (updated !== fav) {
      changed = true;
    }
    return updated;
  });
  if (changed) {
    appStore.favorites = nextFavorites;
    MMKVSetJson('favorites', nextFavorites);
  }
}

export async function checkFavoriteAuthorUpdates(
  onProgress?: (done: number, total: number) => void,
): Promise<{ checked: number; updatedCount: number; failed: number }> {
  // Check novel favorites (including legacy 'other' items whose titles indicate novels or have novel progress)
  // that actually have a read baseline (read/finished/in-progress)
  const candidates = appStore.favorites.filter((item) => {
    const effectiveType = normalizeFavoriteMetadata(item).contentType;
    const isNovelLike =
      effectiveType === 'novel' ||
      Boolean(appStore.novelReadProgress[item.id]);
    const hasBaseline =
      Boolean(item.lastReadAuthorPostPid) ||
      Boolean(item.lastReadAuthorPostTime) ||
      Boolean(item.lastReadAt) ||
      item.readStatus === 'finished' ||
      item.readStatus === 'reading';
    return isNovelLike && hasBaseline;
  });
  // Prioritize finished/reading items first so the most relevant threads get checked first
  const ordered = [...candidates].sort((a, b) => {
    const rank = (status: FavoriteReadStatus) =>
      status === 'finished' ? 0 : status === 'reading' ? 1 : 2;
    return rank(a.readStatus) - rank(b.readStatus) || (b.lastReadAt || 0) - (a.lastReadAt || 0);
  });

  const total = ordered.length;
  if (total === 0) {
    onProgress?.(0, 0);
    return { checked: 0, updatedCount: 0, failed: 0 };
  }

  let done = 0;
  let updatedCount = 0;
  let failed = 0;
  const patchMap = new Map<string, FavoriteItem>();

  const checkOne = async (fav: FavoriteItem) => {
    try {
      let authorId = fav.author || undefined;
      let resolvedFid = fav.fid;
      let resolvedSectionName = fav.sectionName;
      let resolvedAuthorName = fav.authorName;

      // Always resolve OP authorId from page 1 first if missing — never guess OP from page > 1 allPosts[0]
      let parsed: ParsedNovelThreadPage;
      const resolveFromPage1 = async () => {
        const p1 = await getNovelThreadPage(fav.id, 1, false, undefined, true);
        if (p1.accessDeniedReason) {
          return { denied: true as const, page: p1 };
        }
        if (p1.authorId) {
          authorId = p1.authorId;
        }
        if (p1.fid && !resolvedFid) resolvedFid = p1.fid;
        if (p1.sectionName && !resolvedSectionName) resolvedSectionName = p1.sectionName;
        if (p1.authorName && (!resolvedAuthorName || resolvedAuthorName === '未知作者')) {
          resolvedAuthorName = p1.authorName;
        }
        let target = p1;
        if (authorId && p1.maxPage > 1) {
          const opPage1 = await getNovelThreadPage(fav.id, 1, true, authorId, true);
          if (!opPage1.accessDeniedReason) {
            target = opPage1;
            if (opPage1.maxPage > opPage1.currentPage) {
              const lastOpPage = await getNovelThreadPage(fav.id, opPage1.maxPage, true, authorId, true);
              if (!lastOpPage.accessDeniedReason) {
                target = lastOpPage;
              }
            }
          }
        }
        return { denied: false as const, page: target };
      };

      if (!authorId) {
        const res = await resolveFromPage1();
        if (res.denied) return;
        parsed = res.page;
      } else {
        const startPage = Math.max(1, fav.lastReadMaxPage || 1);
        parsed = await getNovelThreadPage(fav.id, startPage, true, authorId, true);
        if (parsed.accessDeniedReason) {
          return;
        }
        if (parsed.fid && !resolvedFid) resolvedFid = parsed.fid;
        if (parsed.sectionName && !resolvedSectionName) resolvedSectionName = parsed.sectionName;
        if (parsed.authorName && (!resolvedAuthorName || resolvedAuthorName === '未知作者')) {
          resolvedAuthorName = parsed.authorName;
        }
        if (parsed.maxPage > parsed.currentPage) {
          const lastOpPage = await getNovelThreadPage(fav.id, parsed.maxPage, true, authorId, true);
          if (!lastOpPage.accessDeniedReason) {
            parsed = lastOpPage;
          }
        } else if (parsed.posts.length === 0) {
          // Either startPage exceeded authorOnly maxPage, or stored authorId was wrong/poisoned
          const page1Op = await getNovelThreadPage(fav.id, 1, true, authorId, true);
          if (page1Op.accessDeniedReason) {
            return;
          }
          if (page1Op.posts.length === 0) {
            // Wrong authorId (e.g., old myfavthread bookmarker uid) — re-resolve true OP from page 1
            authorId = undefined;
            const res = await resolveFromPage1();
            if (res.denied) return;
            parsed = res.page;
          } else {
            parsed = page1Op;
            if (page1Op.maxPage > 1) {
              const lastOpPage = await getNovelThreadPage(fav.id, page1Op.maxPage, true, authorId, true);
              if (!lastOpPage.accessDeniedReason) {
                parsed = lastOpPage;
              }
            }
          }
        }
      }

      // Never fall back to non-OP posts — only real OP posts may trigger an update flag
      const opPosts = parsed.posts.filter((p) => p.isOp === true);
      const latest = opPosts.length > 0 ? getLatestOpPostFromPosts(opPosts) : null;
      const secInfo = resolvedFid ? inferSectionByFid(resolvedFid) : undefined;
      const basePatched = normalizeFavoriteMetadata({
        ...fav,
        author: authorId || fav.author || '',
        authorName: resolvedAuthorName || fav.authorName,
        fid: resolvedFid,
        sectionName: resolvedSectionName || secInfo?.sectionName,
        contentType:
          secInfo && secInfo.contentType !== 'other' ? secInfo.contentType : fav.contentType,
      });
      if (latest) {
        const nextFav = applyAuthorUpdateCheck(basePatched, latest);
        patchMap.set(fav.id, nextFav);
        if (nextFav.hasAuthorUpdate) {
          updatedCount += 1;
        }
      } else if (basePatched !== fav) {
        patchMap.set(fav.id, basePatched);
      }
    } catch {
      failed += 1;
    } finally {
      done += 1;
      onProgress?.(done, total);
    }
  };

  // Gentle concurrency of 2 to avoid overloading the forum
  for (let i = 0; i < ordered.length; i += 2) {
    const batch = ordered.slice(i, i + 2);
    await Promise.all(batch.map((item) => checkOne(item)));
  }

  if (patchMap.size > 0) {
    const nextFavorites = appStore.favorites.map((fav) => patchMap.get(fav.id) || fav);
    appStore.favorites = nextFavorites;
    MMKVSetJson('favorites', nextFavorites);
  }

  return { checked: total - failed, updatedCount, failed };
}

export function updateFavoriteTags(id: string, tags: string[]): void {
  const next = updateFavoriteTagsInList([...appStore.favorites], id, tags);
  appStore.favorites = next;
  MMKVSetJson('favorites', next);
}

export function updateFavoriteCustomTags(id: string, customTags: string[]): void {
  const next = updateFavoriteCustomTagsInList([...appStore.favorites], id, customTags);
  appStore.favorites = next;
  MMKVSetJson('favorites', next);
}

export function updateFavoriteReadStatus(id: string, readStatus: FavoriteReadStatus): void {
  const next = updateFavoriteReadStatusInList([...appStore.favorites], id, readStatus);
  appStore.favorites = next;
  MMKVSetJson('favorites', next);
}

export function setThemeId(themeId: ThemeId): void {
  appStore.config.themeId = resolveThemeId(themeId);
  saveConfig();
}

export function setScriptConversionMode(mode: ScriptConversionMode): void {
  appStore.config.scriptConversion = resolveScriptConversionMode(mode);
  saveConfig();
}

export function updateNovelReaderConfig(patch: Partial<NovelReaderConfig>): void {
  appStore.config.novelReader = Object.assign({}, appStore.config.novelReader, patch);
  saveConfig();
}

export function saveNovelReadProgress(
  entry: NovelReadProgressEntry,
  meta?: {
    fid?: string;
    sectionName?: string;
    authorId?: string;
  },
): void {
  const prevProgress = appStore.novelReadProgress[entry.tid];
  const prevPidNum =
    prevProgress?.lastSeenAuthorPid && /^\d+$/.test(prevProgress.lastSeenAuthorPid)
      ? parseInt(prevProgress.lastSeenAuthorPid, 10)
      : 0;
  const nextPidNum =
    entry.lastSeenAuthorPid && /^\d+$/.test(entry.lastSeenAuthorPid)
      ? parseInt(entry.lastSeenAuthorPid, 10)
      : 0;
  const mergedEntry: NovelReadProgressEntry = {
    ...entry,
    lastSeenAuthorPid:
      nextPidNum > prevPidNum
        ? entry.lastSeenAuthorPid
        : prevProgress?.lastSeenAuthorPid || entry.lastSeenAuthorPid,
    lastSeenAuthorPostTime:
      Math.max(prevProgress?.lastSeenAuthorPostTime || 0, entry.lastSeenAuthorPostTime || 0) ||
      undefined,
    lastSeenAuthorPostDate:
      (entry.lastSeenAuthorPostTime || 0) >= (prevProgress?.lastSeenAuthorPostTime || 0) &&
      entry.lastSeenAuthorPostDate
        ? entry.lastSeenAuthorPostDate
        : prevProgress?.lastSeenAuthorPostDate || entry.lastSeenAuthorPostDate,
    lastSeenMaxPage:
      Math.max(prevProgress?.lastSeenMaxPage || 0, entry.lastSeenMaxPage || 0) || undefined,
  };

  appStore.novelReadProgress[entry.tid] = mergedEntry;
  MMKVSetJson('novelReadProgress', appStore.novelReadProgress);

  const favIndex = appStore.favorites.findIndex((item) => item.id === entry.tid);
  if (favIndex !== -1) {
    const existing = appStore.favorites[favIndex];
    const nextSummary = mergedEntry.chapterTitle
      ? `P.${mergedEntry.page} · ${mergedEntry.chapterTitle}`
      : `P.${mergedEntry.page}`;
    const existingBasePidNum =
      existing.lastReadAuthorPostPid && /^\d+$/.test(existing.lastReadAuthorPostPid)
        ? parseInt(existing.lastReadAuthorPostPid, 10)
        : 0;
    const seenPidNum =
      mergedEntry.lastSeenAuthorPid && /^\d+$/.test(mergedEntry.lastSeenAuthorPid)
        ? parseInt(mergedEntry.lastSeenAuthorPid, 10)
        : 0;

    const nextFid = existing.fid || meta?.fid;
    const secInfo = nextFid ? inferSectionByFid(nextFid) : undefined;
    const nextSectionName = existing.sectionName || meta?.sectionName || secInfo?.sectionName;
    const nextAuthor = existing.author || meta?.authorId || '';
    const nextAuthorName =
      existing.authorName && existing.authorName !== '未知作者'
        ? existing.authorName
        : mergedEntry.authorName || existing.authorName;
    const nextReadStatus: FavoriteReadStatus =
      existing.readStatus === 'unread' ? 'reading' : existing.readStatus;
    const nextBasePid =
      seenPidNum > existingBasePidNum
        ? mergedEntry.lastSeenAuthorPid
        : existing.lastReadAuthorPostPid;
    const nextBaseTime =
      Math.max(existing.lastReadAuthorPostTime || 0, mergedEntry.lastSeenAuthorPostTime || 0) ||
      undefined;
    const nextBaseDate =
      (mergedEntry.lastSeenAuthorPostTime || 0) >= (existing.lastReadAuthorPostTime || 0) &&
      mergedEntry.lastSeenAuthorPostDate
        ? mergedEntry.lastSeenAuthorPostDate
        : existing.lastReadAuthorPostDate;
    const nextMaxPage =
      Math.max(existing.lastReadMaxPage || 0, mergedEntry.lastSeenMaxPage || 0) || undefined;

    const updatedItem: FavoriteItem = normalizeFavoriteMetadata({
      ...existing,
      fid: nextFid,
      sectionName: nextSectionName,
      contentType:
        secInfo && secInfo.contentType !== 'other' ? secInfo.contentType : existing.contentType,
      author: nextAuthor,
      authorName: nextAuthorName,
      lastReadAt: mergedEntry.updatedAt,
      lastReadSummary: nextSummary,
      readStatus: nextReadStatus,
      lastReadAuthorPostPid: nextBasePid,
      lastReadAuthorPostTime: nextBaseTime,
      lastReadAuthorPostDate: nextBaseDate,
      lastReadMaxPage: nextMaxPage,
    });
    updatedItem.hasAuthorUpdate = hasAuthorUpdatedSinceRead(updatedItem);

    // Avoid unnecessary global favorites array churn if no displayed/tracked field changed meaningfully
    const materialChange =
      updatedItem.fid !== existing.fid ||
      updatedItem.sectionName !== existing.sectionName ||
      updatedItem.contentType !== existing.contentType ||
      updatedItem.author !== existing.author ||
      updatedItem.authorName !== existing.authorName ||
      updatedItem.lastReadSummary !== existing.lastReadSummary ||
      updatedItem.readStatus !== existing.readStatus ||
      updatedItem.lastReadAuthorPostPid !== existing.lastReadAuthorPostPid ||
      updatedItem.lastReadAuthorPostTime !== existing.lastReadAuthorPostTime ||
      updatedItem.lastReadMaxPage !== existing.lastReadMaxPage ||
      updatedItem.hasAuthorUpdate !== existing.hasAuthorUpdate ||
      Math.abs((updatedItem.lastReadAt || 0) - (existing.lastReadAt || 0)) > 5000;

    if (materialChange) {
      const nextFavorites = [...appStore.favorites];
      nextFavorites[favIndex] = updatedItem;
      appStore.favorites = nextFavorites;
      MMKVSetJson('favorites', nextFavorites);
    }
  }
}

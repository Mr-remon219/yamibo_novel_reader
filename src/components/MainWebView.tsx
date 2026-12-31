import React, { useEffect, useRef } from "react";
import { useSnapshot } from "valtio/react";
import { appStore } from "../store/appStore";
import { WebView, WebViewNavigation } from "react-native-webview";
import { subscribe } from "valtio";
import { NativeSyntheticEvent } from "react-native";
import { WebViewMessage } from "react-native-webview/lib/WebViewTypes";
import { getSignedUrl } from "../utils";
import { resolveWebViewResponse } from "../utils/webViewBridge";

type WebViewPostMessage = {
  msgType: string;
  msg: any;
};

function buildRequestScript(hash: string, req: any): string {
  const safeHash = JSON.stringify(String(hash));
  const safeUrl = JSON.stringify(String(req.url || ''));
  const safeMethod = JSON.stringify(String(req.method || 'GET'));
  const safeType = JSON.stringify(String(req.type || 'doc'));
  const safeTimeout = Number.isFinite(Number(req.timeout)) ? Number(req.timeout) : 30000;
  const safePayload = req.payload ? JSON.stringify(String(req.payload)) : 'null';

  if (req.type === 'pic') {
    return `
      (function() {
        var hash = ${safeHash};
        var url = ${safeUrl};
        var timeout = ${safeTimeout};
        var reqType = ${safeType};
        var responded = false;
        function postReply(payload) {
          if (responded) return;
          responded = true;
          try {
            ReactNativeWebView.postMessage(JSON.stringify({
              msgType: reqType,
              msg: payload
            }));
          } catch (e) {}
        }
        var xhr = new XMLHttpRequest();
        xhr.open(${safeMethod}, url, true);
        xhr.setRequestHeader("Cache-Control", "max-age=3600");
        xhr.timeout = timeout;
        xhr.responseType = 'blob';
        xhr.onload = function () {
          if (xhr.status === 200) {
            var reader = new FileReader();
            reader.onloadend = function () {
              var result = reader.result;
              if (typeof result !== 'string' || !result) {
                postReply({ hash: hash, url: url, timeout: timeout, code: 602, result: 'emptyImageData' });
                return;
              }
              var img = new Image();
              img.onload = function() {
                postReply({
                  hash: hash,
                  url: url,
                  timeout: timeout,
                  code: 200,
                  result: result,
                  width: this.naturalWidth || 0,
                  height: this.naturalHeight || 0
                });
              };
              img.onerror = function() {
                postReply({
                  hash: hash,
                  url: url,
                  timeout: timeout,
                  code: 602,
                  result: 'imageDecodeError'
                });
              };
              img.onabort = function() {
                postReply({
                  hash: hash,
                  url: url,
                  timeout: timeout,
                  code: 602,
                  result: 'imageDecodeAborted'
                });
              };
              img.src = result;
            };
            reader.onerror = function () {
              postReply({
                hash: hash,
                url: url,
                timeout: timeout,
                code: 602,
                result: 'fileReaderError'
              });
            };
            reader.onabort = function () {
              postReply({
                hash: hash,
                url: url,
                timeout: timeout,
                code: 602,
                result: 'fileReaderAborted'
              });
            };
            reader.readAsDataURL(xhr.response);
          } else {
            postReply({
              hash: hash,
              url: url,
              timeout: timeout,
              code: xhr.status || 601,
              result: String(xhr.status || 'httpError')
            });
          }
        };
        xhr.ontimeout = function () {
          postReply({
            hash: hash,
            url: url,
            timeout: timeout,
            code: 600,
            result: 'timeoutError'
          });
        };
        xhr.onerror = function () {
          postReply({
            hash: hash,
            url: url,
            timeout: timeout,
            code: 601,
            result: 'unknownError'
          });
        };
        xhr.onabort = function () {
          postReply({
            hash: hash,
            url: url,
            timeout: timeout,
            code: 601,
            result: 'abortedError'
          });
        };
        xhr.send(${safePayload});
      })();
      true;
    `;
  }

  return `
    (function() {
      var hash = ${safeHash};
      var url = ${safeUrl};
      var timeout = ${safeTimeout};
      var reqType = ${safeType};
      var responded = false;
      function postReply(payload) {
        if (responded) return;
        responded = true;
        try {
          ReactNativeWebView.postMessage(JSON.stringify({
            msgType: reqType,
            msg: payload
          }));
        } catch (e) {}
      }
      var xhr = new XMLHttpRequest();
      xhr.open(${safeMethod}, url, true);
      ${req.method === 'POST' ? 'xhr.setRequestHeader("Content-Type", "application/x-www-form-urlencoded");' : ''}
      xhr.timeout = timeout;
      xhr.responseType = 'text';
      xhr.onload = function () {
        if (xhr.status === 200) {
          postReply({
            hash: hash,
            url: url,
            timeout: timeout,
            code: 200,
            result: xhr.responseText || ''
          });
        } else {
          postReply({
            hash: hash,
            url: url,
            timeout: timeout,
            code: xhr.status || 601,
            result: String(xhr.status || 'httpError')
          });
        }
      };
      xhr.ontimeout = function () {
        postReply({
          hash: hash,
          url: url,
          timeout: timeout,
          code: 600,
          result: 'timeoutError'
        });
      };
      xhr.onerror = function () {
        postReply({
          hash: hash,
          url: url,
          timeout: timeout,
          code: 601,
          result: 'unknownError'
        });
      };
      xhr.onabort = function () {
        postReply({
          hash: hash,
          url: url,
          timeout: timeout,
          code: 601,
          result: 'abortedError'
        });
      };
      xhr.send(${safePayload});
    })();
    true;
  `;
}

const MainWebView: React.FC = () => {
  const { webViewUrl } = useSnapshot(appStore);
  const webViewRef = useRef<WebView>(null);
  const isDrainingRef = useRef(false);

  const drainRequests = () => {
    if (isDrainingRef.current || !webViewRef.current) {
      return;
    }
    isDrainingRef.current = true;
    try {
      while (webViewRef.current) {
        const hashes = Object.keys(appStore.webViewRequest);
        if (hashes.length === 0) {
          break;
        }
        const batch: Array<[string, any]> = [];
        for (const hash of hashes) {
          const req = appStore.webViewRequest[hash];
          if (req) {
            batch.push([hash, { ...req }]);
          }
          delete appStore.webViewRequest[hash];
        }
        for (const [hash, req] of batch) {
          const script = buildRequestScript(hash, req);
          webViewRef.current?.injectJavaScript(script);
        }
      }
    } finally {
      isDrainingRef.current = false;
    }
  };

  useEffect(() => {
    drainRequests();
    const unsubscribe = subscribe(appStore.webViewRequest, () => {
      drainRequests();
    });
    return unsubscribe;
  }, []);

  const onNavigationStateChange = (navigationState: WebViewNavigation) => {
    const { loading } = navigationState;
    if (loading === false && webViewRef.current) {
      webViewRef.current.injectJavaScript(`
        window.scrollTo(0, 0);
        try {
          ReactNativeWebView.postMessage(JSON.stringify({'msgType': 'formHash', 'msg': document.getElementsByName('formhash')[0].value}));
        } catch(e) {}
        ReactNativeWebView.postMessage(JSON.stringify({
          'msgType': 'newUrl',
          'msg': window.location.href
        }));
        var metaTags = document.getElementsByTagName('meta');
        var robotFlag = 'noRobots';
        for (var i = 0; i < metaTags.length; i++) {
          if (metaTags[i].getAttribute('name') === 'robots') {
            robotFlag = 'robots';
            break;
          }
        }
        ReactNativeWebView.postMessage(JSON.stringify({
          'msgType': 'robotFlag',
          'msg': robotFlag
        }));
        true;
      `);
    }
  };

  const onMessage = (event: NativeSyntheticEvent<WebViewMessage>) => {
    const { data } = event.nativeEvent;
    let dataDecoded: WebViewPostMessage;
    try {
      dataDecoded = JSON.parse(data);
    } catch {
      return;
    }
    if (!dataDecoded || typeof dataDecoded !== 'object') {
      return;
    }

    switch (dataDecoded.msgType) {
      case 'newUrl': {
        break;
      }
      case 'robotFlag': {
        if (dataDecoded.msg === 'robots') {
          if (appStore.webViewMode !== 'login') {
            appStore.webViewShow = true;
            appStore.webViewMode = 'challenge';
          }
        } else if (dataDecoded.msg === 'noRobots' && appStore.webViewMode === 'challenge') {
          appStore.webViewMode = 'common';
          appStore.webViewShow = false;
        }
        if (dataDecoded.msg === 'noRobots') {
          appStore.webViewReady = true;
          drainRequests();
        }
        break;
      }
      case 'doc': {
        const msg = dataDecoded.msg;
        if (
          msg &&
          msg.code === 200 &&
          typeof msg.result === 'string' &&
          msg.result.startsWith('<script')
        ) {
          getSignedUrl(msg.result, msg.hash, msg.url, msg.timeout);
        } else if (msg) {
          resolveWebViewResponse(msg);
        }
        break;
      }
      case 'pic': {
        if (dataDecoded.msg) {
          resolveWebViewResponse(dataDecoded.msg);
        }
        break;
      }
      case 'formHash': {
        appStore.formHash = dataDecoded.msg;
        break;
      }
      default: {
        break;
      }
    }
  };

  return (
    <WebView
      ref={webViewRef}
      onError={(error) => {
        console.log("error", error.nativeEvent.description);
      }}
      source={{ uri: webViewUrl }}
      onNavigationStateChange={onNavigationStateChange}
      onMessage={onMessage}
    />
  );
};

export default React.memo(MainWebView);

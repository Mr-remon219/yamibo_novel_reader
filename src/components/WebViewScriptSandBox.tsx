import React, { useMemo, useRef, useState } from 'react';
import { appStore } from "../store/appStore";
import { WebView } from "react-native-webview";
import { NativeSyntheticEvent } from "react-native";
import { WebViewMessage } from "react-native-webview/lib/WebViewTypes";

const WebViewScriptSandBox: React.FC<{ hash: string }> = ({ hash }) => {
  const [loaded, setLoaded] = useState(false);
  const webViewRef = useRef<WebView>(null);
  const script = appStore.scriptRequest[hash] || '';

  const html = useMemo(
    () => `
    <script>
      (function() {
        let location = {
          set href(url) {
            window.ReactNativeWebView.postMessage(url);
            return;
          },
          get href() {},
          replace: function(url) {
            window.ReactNativeWebView.postMessage(url);
            return;
          },
          assign: function(url) {
            window.ReactNativeWebView.postMessage(url);
            return;
          },
        };
        ${script}
        window.ReactNativeWebView.postMessage(location);
        return;
      })();
    </script>
  `,
    [script],
  );

  const onMessage = (event: NativeSyntheticEvent<WebViewMessage>) => {
    if (!loaded) {
      const { data } = event.nativeEvent;
      setLoaded(true);
      appStore.scriptResult[hash] = data;
      delete appStore.scriptRequest[hash];
    }
  };

  if (loaded) {
    return null;
  }

  return (
    <WebView
      ref={webViewRef}
      onError={(error) => {
        console.log("error", error.nativeEvent);
      }}
      source={{ html }}
      onMessage={onMessage}
    />
  );
};

export default React.memo(WebViewScriptSandBox);

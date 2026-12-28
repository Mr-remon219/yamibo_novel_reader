import React, {useMemo, useRef, useState} from 'react';
import {WebView, WebViewNavigation} from 'react-native-webview';
import {getMobileThreadUrl} from '../constants/urls';
import {WebViewMessageEvent, WebViewOpenWindowEvent} from 'react-native-webview/lib/WebViewTypes';
import {View} from 'react-native';
import * as Linking from 'expo-linking';
import {useSnapshot} from 'valtio/react';
import MyText from '../components/MyText';
import {useBackHandler} from '@react-native-community/hooks';
import {StatusBar} from 'expo-status-bar';
import {getQueryValue} from '../utils';
import {appStore} from '../store/appStore';
import {getThemeById} from '../constants/themes';

const CommentScreen: React.FC<{route: any; navigation: any}> = ({route, navigation}) => {
  const {id} = route.params as {id: string};
  const [url] = useState<string>(getMobileThreadUrl(id));
  const webViewRef = useRef<WebView>(null);
  const canGoBackRef = useRef<boolean>(false);
  const [prepared, setPrepared] = useState<boolean>(false);
  const [loaded, setLoaded] = useState<boolean>(false);
  const {config} = useSnapshot(appStore);
  const theme = getThemeById(config.themeId);

  useBackHandler(() => {
    if (navigation.isFocused()) {
      if (canGoBackRef.current && webViewRef.current) {
        webViewRef.current.goBack();
      } else {
        navigation.goBack();
      }
      return true;
    } else {
      return false;
    }
  });

  const onNavigationStateChange = (navState: WebViewNavigation) => {
    canGoBackRef.current = Boolean(navState.canGoBack);
  };

  const onOpenWindow = (e: WebViewOpenWindowEvent) => {
    const targetUrl = e.nativeEvent.targetUrl;
    console.log(targetUrl);
    if (targetUrl.startsWith('http') && !targetUrl.includes('yamibo.com')) {
      Linking.openURL(targetUrl);
    } else {
      if (targetUrl.includes('thread-')) {
        const threadId = targetUrl.split('-')[1];
        navigation.push('MangaDetailLoading', {id: threadId});
      } else if (targetUrl.includes('mod=tag')) {
        const tagId = getQueryValue(targetUrl, 'id');
        navigation.push('Menu', {id: tagId});
      } else {
        webViewRef.current?.injectJavaScript(`
          var aEle = document.createElement('a');
          aEle.href = ${JSON.stringify(targetUrl)};
          document.body.appendChild(aEle);
          aEle.click();
          document.body.removeChild(aEle);
        `);
        setLoaded(false);
      }
    }
  };

  const onMessage = (e: WebViewMessageEvent) => {
    const data = JSON.parse(e.nativeEvent.data);
    switch (data.msgType) {
      case 'ok': {
        setPrepared(true);
        break;
      }
      case 'referrer': {
        if (data.msg.data === '') {
          navigation.goBack();
        }
        break;
      }
      default:
        console.log(data);
        break;
    }
  };

  const onLoadEnd = () => {
    setLoaded(true);
  };

  const script = useMemo(
    () => `
    document.addEventListener('DOMContentLoaded', function() {
      var style = document.createElement('style');
      style.type = 'text/css';
      var css = \`
        div.view_tit,
        div#header-padding,
        div.header.cl,
        div#viewui_fontsize {
          display: none !important;
        }
      \`;
      style.appendChild(document.createTextNode(css));
      document.head.appendChild(style);
      document.querySelectorAll('a').forEach(function(link) {
        if(!link.href.startsWith('javascript')){
          link.setAttribute('target', '_blank');
        }
      });
      var author = document.querySelector('div.plc.cl');
      if (author) {
        var links = author.querySelectorAll('a.orange');
        links.forEach(function(link) {
            link.remove();
        });
        for (let i = 0; i < 100; i++) {
          var elements = author.querySelectorAll('font');
          elements.forEach(el => {
            if (el.innerHTML.trim() === '<br>' || el.innerHTML === '') {
              const newElement = document.createElement('br');
              el.parentNode.replaceChild(newElement, el);
            }
          });
        }
        for (let i = 0; i < 100; i++) {
          var elements = author.querySelectorAll('font');
          elements.forEach(font => {
              const lastChild = font.lastElementChild;
              if (lastChild && lastChild.nodeName === 'BR') {
                  const br = lastChild.cloneNode();
                  font.removeChild(lastChild);
                  font.parentNode.insertBefore(br, font.nextSibling);
              }
          });
        }
      }
      document.body.innerHTML = document.body.innerHTML.replace(/(<br\\s*\\/?>\\s*){3,}/g, "<br><br>");
      ReactNativeWebView.postMessage(JSON.stringify({
        'msgType': 'ok',
        'msg': {}
      }));
    })
  `,
    [],
  );

  return (
    <View style={{flex: 1, backgroundColor: theme.colors.background}}>
      <StatusBar style={theme.statusBarStyle} backgroundColor={theme.colors.primary} />
      {prepared && loaded ? null : (
        <View style={{flex: 1, alignItems: 'center', justifyContent: 'center'}}>
          <MyText style={{color: theme.colors.text}}>Loading...</MyText>
        </View>
      )}
      <WebView
        ref={webViewRef}
        style={prepared && loaded ? {flex: 1} : {flex: 0, height: 1, opacity: 0}}
        source={{uri: url}}
        onNavigationStateChange={onNavigationStateChange}
        onOpenWindow={onOpenWindow}
        onMessage={onMessage}
        onLoadEnd={onLoadEnd}
        injectedJavaScriptBeforeContentLoaded={script}
      />
    </View>
  );
};

export default CommentScreen;

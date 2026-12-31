const path = require('path');
const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);

const WEB_SHIM_PATH = path.resolve(__dirname, 'src/platform/nativeShims.web.ts');
const MMKV_WEB_PATH = path.resolve(__dirname, 'src/store/MKKVStorage.web.ts');

const WEB_ALIASES = {
  'react-native-mmkv': MMKV_WEB_PATH,
  '@react-native-cookies/cookies': WEB_SHIM_PATH,
  'react-native-volume-manager': WEB_SHIM_PATH,
  'expo-file-system': WEB_SHIM_PATH,
  'expo-application': WEB_SHIM_PATH,
  'expo-battery': WEB_SHIM_PATH,
  'react-native-webview': WEB_SHIM_PATH,
  '@react-native-community/hooks': WEB_SHIM_PATH,
};

const defaultResolveRequest = config.resolver.resolveRequest;

config.resolver.resolveRequest = (context, moduleName, platform) => {
  if (platform === 'web' && Object.prototype.hasOwnProperty.call(WEB_ALIASES, moduleName)) {
    return {
      filePath: WEB_ALIASES[moduleName],
      type: 'sourceFile',
    };
  }
  if (defaultResolveRequest) {
    return defaultResolveRequest(context, moduleName, platform);
  }
  return context.resolveRequest(context, moduleName, platform);
};

module.exports = config;

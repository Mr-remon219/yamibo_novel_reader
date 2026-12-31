import React from 'react';
import { View } from 'react-native';
import { MMKV } from '../store/MKKVStorage.web';
import CookieManager from './cookies.web';
import { VolumeManager } from './volumeManager.web';
import {
  addBatteryLevelListener,
  getBatteryLevelAsync,
  useBatteryLevel,
} from './battery.web';
import { nativeApplicationVersion } from './application.web';
import {
  copyAsync,
  deleteAsync,
  documentDirectory,
  EncodingType,
  getInfoAsync,
  makeDirectoryAsync,
  readDirectoryAsync,
  writeAsStringAsync,
} from './fileCache.web';

export const WebView = React.forwardRef<any, any>(function WebViewStub(_props, _ref) {
  return React.createElement(View, { style: { display: 'none' } });
});

export function useBackHandler(_handler: () => boolean): void {}

export {
  MMKV,
  CookieManager,
  VolumeManager,
  useBatteryLevel,
  addBatteryLevelListener,
  getBatteryLevelAsync,
  nativeApplicationVersion,
  documentDirectory,
  EncodingType,
  getInfoAsync,
  makeDirectoryAsync,
  writeAsStringAsync,
  readDirectoryAsync,
  deleteAsync,
  copyAsync,
};

export default CookieManager;

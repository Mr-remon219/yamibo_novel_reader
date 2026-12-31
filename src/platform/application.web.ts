import { getDesktopBridge } from './desktopBridge';

export const nativeApplicationVersion: string =
  getDesktopBridge()?.appVersion || '1.3.0';

import {Dimensions, Platform, StatusBar} from "react-native";

export const WIDTH = Dimensions.get("screen").width;

export const HEIGHT = Dimensions.get("screen").height;

export const STATUS_BAR_HEIGHT = StatusBar.currentHeight ?? 0;

export function px2dp(uiElementPx: number): number {
  if (Platform.OS === 'web') {
    return uiElementPx * 0.5;
  }
  const uiWidthPx = 750;
  return (uiElementPx * WIDTH) / uiWidthPx;
}

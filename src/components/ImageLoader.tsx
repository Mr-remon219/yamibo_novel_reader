import React, { useEffect, useRef, useState } from 'react';
import { View, Animated, StyleProp } from 'react-native';
import { getPicByWebViewWithHandle, px2dp } from '../utils';
import type { ImageFetchHandle } from '../utils/imagePipeline';
import { Image, ImageContentFit, ImageStyle } from 'expo-image';
import MyText from './MyText';

export interface ImageLoaderProps {
  uri: string;
  width?: number;
  height?: number;
  resizeMode?: ImageContentFit;
  imgWidth?: number;
  imgHeight?: number;
  visible?: boolean;
  hideMessage?: string;
  fade?: boolean;
  loadingMessage?: string;
  imageStyle?: StyleProp<ImageStyle>;
}

const ImageLoader: React.FC<ImageLoaderProps> = ({
  uri,
  width,
  height,
  resizeMode = 'cover',
  imgWidth = 0,
  imgHeight = 0,
  visible = true,
  hideMessage = '',
  fade = false,
  loadingMessage = 'Loading...',
  imageStyle,
}) => {
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  const [imgData, setImgData] = useState<{ result: string; width: number; height: number } | null>(null);
  const opacity = useRef(new Animated.Value(fade ? 0 : 1)).current;

  useEffect(() => {
    let cancelled = false;
    let handle: ImageFetchHandle | null = null;
    const normalized = String(uri || '').trim();

    setFailed(false);

    if (!normalized) {
      setImgData(null);
      setLoaded(false);
      setFailed(true);
      return () => {
        cancelled = true;
      };
    }

    if (normalized.startsWith('data:')) {
      setImgData({
        result: normalized,
        width: imgWidth,
        height: imgHeight,
      });
      setLoaded(true);
      return () => {
        cancelled = true;
      };
    }

    if (
      normalized.startsWith('data/') ||
      normalized.startsWith('http') ||
      normalized.startsWith('file://') ||
      normalized.startsWith('/')
    ) {
      setLoaded(false);
      setImgData(null);
      handle = getPicByWebViewWithHandle(normalized, { priority: 'normal' });
      handle.promise
        .then((data) => {
          if (cancelled) return;
          setImgData({
            result: data.result,
            width: Number(data.width) || imgWidth,
            height: Number(data.height) || imgHeight,
          });
          setLoaded(true);
        })
        .catch(() => {
          if (cancelled) return;
          setFailed(true);
          setLoaded(false);
        });
    } else {
      setLoaded(false);
      setImgData(null);
    }

    return () => {
      cancelled = true;
      if (handle) {
        handle.cancel();
      }
    };
  }, [uri, imgWidth, imgHeight]);

  useEffect(() => {
    if (!fade) {
      opacity.setValue(1);
      return;
    }
    if (!loaded) {
      opacity.setValue(0);
      return;
    }
    const anim = Animated.timing(opacity, {
      toValue: 1,
      duration: 300,
      useNativeDriver: true,
    });
    anim.start();
    return () => {
      anim.stop();
    };
  }, [loaded, fade, opacity]);

  const safeUri = String(uri || '');
  if (
    !safeUri.startsWith('data') &&
    !safeUri.startsWith('http') &&
    !safeUri.startsWith('file://') &&
    !safeUri.startsWith('/')
  ) {
    return (
      <View style={{ height, width, alignItems: 'center', justifyContent: 'center' }}>
        <MyText>{safeUri}</MyText>
      </View>
    );
  }

  if (failed) {
    return (
      <View style={{ height, width, alignItems: 'center', justifyContent: 'center' }}>
        <MyText style={{ fontSize: 12, opacity: 0.6 }}>{hideMessage || '加载失败'}</MyText>
      </View>
    );
  }

  if (!loaded || !imgData) {
    return (
      <View style={{ height, width, alignItems: 'center', justifyContent: 'center' }}>
        <MyText>{loadingMessage}</MyText>
      </View>
    );
  }

  if (!visible) {
    return (
      <View style={{ height, width, alignItems: 'center', justifyContent: 'center' }}>
        <MyText>{hideMessage}</MyText>
      </View>
    );
  }

  const resolvedStyle = [
    {
      height: height === undefined ? px2dp(imgData.height) : height,
      width: width === undefined ? px2dp(imgData.width) : width,
    },
    imageStyle,
  ];

  if (fade) {
    return (
      <Animated.View style={{ opacity }}>
        <Image style={resolvedStyle} source={{ uri: imgData.result }} contentFit={resizeMode} />
      </Animated.View>
    );
  }

  return <Image style={resolvedStyle} source={{ uri: imgData.result }} contentFit={resizeMode} />;
};

export default React.memo(ImageLoader);

import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { appStore } from '../store/appStore';
import ProgressStatusBar from '../components/progressStatusBar';
import MangaReaderView, { type MangaReaderViewRef } from '../components/MangaReaderView';
import { VolumeManager } from '../platform/volumeManager';
import { storageReadProgress } from '../utils';

interface MangaReaderScreenProps {
  route: {
    params: {
      imageList: string[];
      id: string;
      title?: string;
    };
  };
  navigation: {
    goBack: () => void;
    navigate: (screen: string, params?: any) => void;
  };
}

const MangaReaderScreen: React.FC<MangaReaderScreenProps> = ({ route, navigation }) => {
  const { imageList = [], id, title } = route.params;
  const readerRef = useRef<MangaReaderViewRef>(null);
  const [overlayOpen, setOverlayOpen] = useState(false);

  const initPage = useMemo(() => {
    const saved = appStore.readProgress[String(id)] || 1;
    const total = Math.max(1, imageList.length);
    const clamped = Math.max(1, Math.min(total, saved));
    appStore.readingPage = clamped;
    return clamped;
  }, [id, imageList.length]);

  useEffect(() => {
    appStore.reading = true;
    return () => {
      appStore.reading = false;
    };
  }, []);

  useEffect(() => {
    const volPaging = appStore.config.volPaging;
    let volumeListener: ReturnType<typeof VolumeManager.addVolumeListener> | undefined;
    if (volPaging) {
      VolumeManager.activateKeyListener();
      volumeListener = VolumeManager.addVolumeListener((result) => {
        if (result.press === 'up') {
          readerRef.current?.prev();
        } else if (result.press === 'down') {
          readerRef.current?.next();
        }
      });
    }
    return () => {
      if (volPaging) {
        VolumeManager.inactivateKeyListener();
        volumeListener?.remove();
      }
    };
  }, []);

  const handlePageChange = useCallback(
    (page: number) => {
      appStore.readingPage = page;
      storageReadProgress(id, page);
    },
    [id],
  );

  const handleBack = useCallback(() => {
    navigation.goBack();
  }, [navigation]);

  const handleOpenComments = useCallback(() => {
    navigation.navigate('Comment', { id });
  }, [navigation, id]);

  return (
    <View style={{ flex: 1, position: 'relative', backgroundColor: '#121212' }}>
      <StatusBar hidden={true} />
      {!overlayOpen ? (
        <View style={{ position: 'absolute', zIndex: 999, right: 0, top: 0 }} pointerEvents="none">
          <ProgressStatusBar totalPage={imageList.length} />
        </View>
      ) : null}
      <MangaReaderView
        ref={readerRef}
        id={String(id)}
        imageList={imageList}
        initPage={initPage}
        title={title}
        onPageChange={handlePageChange}
        onBack={handleBack}
        onOpenComments={handleOpenComments}
        onOverlayStateChange={setOverlayOpen}
      />
    </View>
  );
};

export default memo(MangaReaderScreen);

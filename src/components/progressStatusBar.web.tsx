import React, { useEffect, useState } from 'react';
import { View } from 'react-native';
import { useSnapshot } from 'valtio';
import MyText from './MyText';
import { appStore } from '../store/appStore';

const formatTime = (timestamp: number): string => {
  const currentDate = new Date(timestamp);
  const hours = currentDate.getHours().toString().padStart(2, '0');
  const minutes = currentDate.getMinutes().toString().padStart(2, '0');
  return `${hours}:${minutes}`;
};

const ProgressStatusBar: React.FC<{ totalPage: number }> = ({ totalPage }) => {
  const [currentTime, setCurrentTime] = useState<string>(() => formatTime(Date.now()));
  const { readingPage } = useSnapshot(appStore);

  useEffect(() => {
    const intervalID = setInterval(() => {
      setCurrentTime(formatTime(Date.now()));
    }, 15000);
    return () => {
      clearInterval(intervalID);
    };
  }, []);

  return (
    <View
      style={{
        flexDirection: 'row',
        backgroundColor: 'rgba(0,0,0,0.56)',
        paddingHorizontal: 10,
        paddingVertical: 3,
        borderBottomLeftRadius: 6,
      }}
    >
      <MyText style={{ color: '#FFFFFF', fontSize: 12 }}>
        {readingPage}/{totalPage}  {currentTime}
      </MyText>
    </View>
  );
};

export default ProgressStatusBar;

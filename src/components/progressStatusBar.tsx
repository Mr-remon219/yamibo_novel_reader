import React, { useEffect, useState } from "react";
import MyText from "./MyText";
import { useSnapshot } from "valtio";
import { appStore } from "../store/appStore";
import { View } from "react-native";
import { addBatteryLevelListener, useBatteryLevel } from "../platform/battery";

const formatTime = (timestamp: number) => {
  const currentDate = new Date(timestamp);
  const hours = currentDate.getHours().toString().padStart(2, '0');
  const minutes = currentDate.getMinutes().toString().padStart(2, '0');
  return `${hours}:${minutes}`;
};

const decimalToPercent = (decimal: number) => {
  const percent = decimal * 100;
  const roundedPercent = Math.round(percent);
  return `${roundedPercent}%`;
};

const ProgressStatusBar: React.FC<{ totalPage: number }> = ({ totalPage }) => {
  const initialBattery = useBatteryLevel();
  const [batteryLevel, setBatteryLevel] = useState<number>(initialBattery);
  const [currentTime, setCurrentTime] = useState<string>(() => formatTime(Date.now()));
  const { readingPage } = useSnapshot(appStore);

  useEffect(() => {
    setBatteryLevel(initialBattery);
  }, [initialBattery]);

  useEffect(() => {
    const intervalID = setInterval(() => {
      setCurrentTime(formatTime(Date.now()));
    }, 1000);
    const batteryLevelSubscription = addBatteryLevelListener(({ batteryLevel: nextLevel }) => {
      setBatteryLevel(nextLevel);
    });
    return () => {
      clearInterval(intervalID);
      batteryLevelSubscription.remove();
    };
  }, []);

  return (
    <View
      style={{
        flexDirection: 'row',
        backgroundColor: 'rgba(0,0,0,0.52)',
        paddingHorizontal: 10,
        paddingVertical: 3,
        borderBottomLeftRadius: 6,
      }}
    >
      <MyText style={{ color: 'white', fontSize: 12 }}>
        {readingPage}/{totalPage} {batteryLevel < 0 ? '' : `${decimalToPercent(batteryLevel)}  `}
        {currentTime}
      </MyText>
    </View>
  );
};

export default ProgressStatusBar;

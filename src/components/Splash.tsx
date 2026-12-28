import React from 'react';
import { StyleSheet, View } from 'react-native';
import { Image } from 'expo-image';

const Splash: React.FC = () => {
  return (
    <View style={styles.container}>
      <Image
        style={styles.image}
        contentFit="cover"
        cachePolicy="none"
        source={require('../../assets/splash.png')}
      />
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#f8eae9',
  },
  image: {
    width: '100%',
    height: '100%',
  },
});

export default Splash;

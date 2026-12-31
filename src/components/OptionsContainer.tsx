import React from 'react';
import { Platform, Pressable, StyleSheet, View } from 'react-native';
import { Options } from '../constants/types';
import {useSnapshot} from 'valtio/react';
import MyText from './MyText';
import {px2dp} from '../utils';
import {appStore} from '../store/appStore';
import {getThemeById} from '../constants/themes';

interface PropsType {
  options: Options;
}

const OptionsContainer: React.FC<PropsType> = (props) => {
  const {options} = props;
  const {config} = useSnapshot(appStore);
  const theme = getThemeById(config.themeId);

  return (
    <>
      {options.map((option) => (
        <View key={option.description} style={{ backgroundColor: theme.colors.background }}>
          <Pressable
            onPress={() => {
              if (option.operation) {
                option.operation();
              }
            }}
            style={({ hovered }: any) => [
              styles.option,
              hovered && option.operation ? { backgroundColor: theme.colors.surface } : null,
            ]}
          >
            <MyText style={[styles.description, { color: theme.colors.text }]}>
              {option.description}
            </MyText>
            {Object.prototype.hasOwnProperty.call(option, 'info') && option.info !== undefined ? (
              <MyText style={[styles.info, { color: theme.colors.textSecondary }]}>
                {option.info}
              </MyText>
            ) : null}
          </Pressable>
          <View style={[styles.line, { backgroundColor: theme.colors.divider }]} />
        </View>
      ))}
    </>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  option: {
    paddingVertical: Platform.OS === 'web' ? 16 : px2dp(30),
    paddingHorizontal: Platform.OS === 'web' ? 20 : px2dp(30),
  },
  description: {
    fontSize: 16,
    fontWeight: '500',
  },
  info: {
    fontSize: 14,
    marginTop: Platform.OS === 'web' ? 4 : px2dp(6),
  },
  line: {
    height: StyleSheet.hairlineWidth,
    width: '100%',
  },
});

export default OptionsContainer;

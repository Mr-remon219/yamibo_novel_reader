import React from 'react';
import {Options} from '../constants/types';
import {StyleSheet, TouchableOpacity, View} from 'react-native';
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
        <View key={option.description} style={{backgroundColor: theme.colors.background}}>
          <TouchableOpacity
            style={styles.option}
            onPress={() => {
              if (option.operation) {
                option.operation();
              }
            }}
          >
            <MyText style={[styles.description, {color: theme.colors.text}]}>
              {option.description}
            </MyText>
            {Object.prototype.hasOwnProperty.call(option, 'info') && option.info !== undefined ? (
              <MyText style={[styles.info, {color: theme.colors.textSecondary}]}>
                {option.info}
              </MyText>
            ) : null}
          </TouchableOpacity>
          <View style={[styles.line, {backgroundColor: theme.colors.divider}]} />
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
    paddingTop: px2dp(30),
    paddingBottom: px2dp(30),
    paddingLeft: px2dp(30),
    paddingRight: px2dp(30),
  },
  description: {
    fontSize: 16,
  },
  info: {
    fontSize: 14,
    marginTop: px2dp(6),
  },
  line: {
    height: px2dp(1),
    width: '100%',
  },
});

export default OptionsContainer;

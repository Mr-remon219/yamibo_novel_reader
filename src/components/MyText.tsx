import React from 'react';
import {StyleSheet, Text, TextProps} from 'react-native';
import {useSnapshot} from 'valtio/react';
import {appStore} from '../store/appStore';
import {getThemeById} from '../constants/themes';

const MyText: React.FC<TextProps> = (props) => {
  const {allowFontScaling = false, style, ...rest} = props;
  const {config} = useSnapshot(appStore);
  const theme = getThemeById(config.themeId);
  const flattened = StyleSheet.flatten(style);
  const hasExplicitColor = flattened && flattened.color !== undefined;

  return (
    <Text
      {...rest}
      style={hasExplicitColor ? style : [{color: theme.colors.text}, style]}
      allowFontScaling={allowFontScaling}
    />
  );
};

export default MyText;

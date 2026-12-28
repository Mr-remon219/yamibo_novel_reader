import React from 'react';
import {Modal, View, ActivityIndicator, StyleSheet} from 'react-native';
import {useSnapshot} from 'valtio/react';
import {px2dp} from '../utils';
import {appStore} from '../store/appStore';
import {getThemeById} from '../constants/themes';
import MyText from './MyText';

interface LoadingModalProps {
  visible: boolean;
  message?: string;
}

const LoadingModal: React.FC<LoadingModalProps> = ({visible, message}) => {
  const {config} = useSnapshot(appStore);
  const theme = getThemeById(config.themeId);

  return (
    <Modal
      animationType="fade"
      transparent={true}
      visible={visible}
      onRequestClose={() => {}}
    >
      <View style={styles.modalBackground}>
        <View
          style={[
            styles.activityIndicatorWrapper,
            {
              backgroundColor: theme.colors.card,
              borderColor: theme.colors.border,
            },
          ]}
        >
          <ActivityIndicator animating={visible} color={theme.colors.primary} size="large" />
          {message ? (
            <MyText style={{marginTop: px2dp(15), color: theme.colors.text}}>
              {message}
            </MyText>
          ) : null}
        </View>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  modalBackground: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.5)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  activityIndicatorWrapper: {
    borderRadius: 10,
    borderWidth: 1,
    padding: 20,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
  },
});

export default LoadingModal;

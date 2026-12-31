import React from 'react';
import { Modal, Platform, StyleSheet, TouchableOpacity, View } from 'react-native';
import {useSnapshot} from 'valtio/react';
import {px2dp} from '../utils';
import {appStore} from '../store/appStore';
import {getThemeById} from '../constants/themes';
import MyText from './MyText';

interface Button {
  description: string;
  operation: (...args: any[]) => any;
}

interface MyModalProps {
  visible: boolean;
  buttons: Button[];
  children: React.ReactNode;
  buttonShow?: boolean;
  onRequestClose?: () => void;
}

const MyModal: React.FC<MyModalProps> = ({
  visible,
  buttons,
  children,
  buttonShow = true,
  onRequestClose,
}) => {
  const {config} = useSnapshot(appStore);
  const theme = getThemeById(config.themeId);

  return (
    <Modal
      animationType="fade"
      transparent={true}
      visible={visible}
      onRequestClose={onRequestClose ?? (() => {})}
    >
      <View style={styles.mask}>
        <View
          style={[
            styles.modalContainer,
            {
              backgroundColor: theme.colors.card,
              borderColor: theme.colors.border,
            },
          ]}
        >
          {children}
          {buttonShow && (
            <View style={styles.modalButtons}>
              {buttons.map((item) => (
                <TouchableOpacity key={item.description} onPress={() => item.operation()}>
                  <MyText style={[styles.modalBtn, {color: theme.colors.primary}]}>
                    {item.description}
                  </MyText>
                </TouchableOpacity>
              ))}
            </View>
          )}
        </View>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  mask: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.5)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  modalContainer: {
    width: '92%',
    maxWidth: Platform.OS === 'web' ? 540 : Math.min(px2dp(620), 420),
    padding: Platform.OS === 'web' ? 20 : px2dp(28),
    borderRadius: Platform.OS === 'web' ? 14 : px2dp(16),
    borderWidth: 1,
  },
  modalButtons: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: 12,
    marginTop: Platform.OS === 'web' ? 16 : px2dp(16),
  },
  modalBtn: {
    fontWeight: 'bold',
    fontSize: 15,
    paddingHorizontal: Platform.OS === 'web' ? 12 : px2dp(12),
    paddingVertical: Platform.OS === 'web' ? 6 : px2dp(6),
  },
});

export default MyModal;

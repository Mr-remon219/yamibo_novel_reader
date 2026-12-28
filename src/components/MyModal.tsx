import React from 'react';
import {Modal, View, TouchableOpacity, StyleSheet} from 'react-native';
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
  },
  modalContainer: {
    width: px2dp(620),
    padding: px2dp(28),
    borderRadius: px2dp(16),
    borderWidth: 1,
  },
  modalButtons: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: px2dp(16),
  },
  modalBtn: {
    fontWeight: 'bold',
    fontSize: 15,
    paddingHorizontal: px2dp(12),
    paddingVertical: px2dp(6),
  },
});

export default MyModal;

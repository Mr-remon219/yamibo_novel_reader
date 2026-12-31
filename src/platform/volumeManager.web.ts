export interface VolumeListenerSubscription {
  remove: () => void;
}

export const VolumeManager = {
  activateKeyListener(): void {},
  inactivateKeyListener(): void {},
  addVolumeListener(
    _cb: (result: { volume?: number; press?: 'up' | 'down' }) => void,
  ): VolumeListenerSubscription {
    return {
      remove: () => {},
    };
  },
  showNativeVolumeUI(_config?: { enabled?: boolean }): void {},
};

export default VolumeManager;

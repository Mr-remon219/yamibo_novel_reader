export interface BatterySubscription {
  remove: () => void;
}

export function useBatteryLevel(): number {
  return -1;
}

export function addBatteryLevelListener(
  _listener: (event: { batteryLevel: number }) => void,
): BatterySubscription {
  return {
    remove: () => {},
  };
}

export async function getBatteryLevelAsync(): Promise<number> {
  return -1;
}

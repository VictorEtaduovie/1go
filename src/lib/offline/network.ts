import * as Network from "expo-network";

export type OfflineNetworkState = {
  isOnline: boolean;
  isConnected: boolean | null;
  isInternetReachable: boolean | null;
  type: string | null;
};

type ExpoNetworkState = Awaited<ReturnType<typeof Network.getNetworkStateAsync>>;

function mapNetworkState(state: ExpoNetworkState): OfflineNetworkState {
  const isConnected = state.isConnected ?? null;
  const isInternetReachable = state.isInternetReachable ?? null;
  return {
    isOnline: isConnected === true && isInternetReachable !== false,
    isConnected,
    isInternetReachable,
    type: state.type ?? null,
  };
}

export async function getOfflineNetworkState(): Promise<OfflineNetworkState> {
  try {
    return mapNetworkState(await Network.getNetworkStateAsync());
  } catch {
    return {
      isOnline: false,
      isConnected: null,
      isInternetReachable: null,
      type: null,
    };
  }
}

export function subscribeToOfflineNetwork(
  listener: (state: OfflineNetworkState) => void,
): () => void {
  const subscription = Network.addNetworkStateListener((state) => {
    listener(mapNetworkState(state));
  });
  return () => subscription.remove();
}

import AsyncStorage from "@react-native-async-storage/async-storage";

const ACTIVE_ACCOUNT_KEY = "1go:offline:active-account:v1";
const AUTH_BOOTSTRAP_PREFIX = "1go:offline:auth-bootstrap:v1:";

export interface CachedAuthBootstrap {
  onboardingStep: string;
  themeName: string;
  themeMode: string;
  savedAt: number;
}

function authBootstrapKey(userId: string): string {
  return `${AUTH_BOOTSTRAP_PREFIX}${userId}`;
}

export async function setActiveOfflineAccount(userId: string | null): Promise<void> {
  if (!userId) {
    await AsyncStorage.removeItem(ACTIVE_ACCOUNT_KEY);
    return;
  }
  await AsyncStorage.setItem(ACTIVE_ACCOUNT_KEY, userId);
}

export async function getActiveOfflineAccount(): Promise<string | null> {
  return AsyncStorage.getItem(ACTIVE_ACCOUNT_KEY);
}

export async function saveCachedAuthBootstrap(
  userId: string,
  bootstrap: Omit<CachedAuthBootstrap, "savedAt">,
): Promise<void> {
  const value: CachedAuthBootstrap = { ...bootstrap, savedAt: Date.now() };
  await AsyncStorage.setItem(authBootstrapKey(userId), JSON.stringify(value));
}

export async function getCachedAuthBootstrap(
  userId: string,
): Promise<CachedAuthBootstrap | null> {
  const raw = await AsyncStorage.getItem(authBootstrapKey(userId));
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as CachedAuthBootstrap;
    if (
      typeof value.onboardingStep !== "string" ||
      typeof value.themeName !== "string" ||
      typeof value.themeMode !== "string"
    ) return null;
    return value;
  } catch {
    return null;
  }
}

/**
 * Local account data is retained on sign-out so the same account can restore
 * its own offline cache after signing back in. The active-account marker is not.
 */
export async function forgetActiveAccount(): Promise<void> {
  await setActiveOfflineAccount(null);
}

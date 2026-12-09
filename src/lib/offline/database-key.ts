import * as Crypto from "expo-crypto";
import * as SecureStore from "expo-secure-store";

const KEY_PREFIX = "1go.offline.sqlcipher.v1.";
const HEX_KEY_PATTERN = /^[0-9a-f]{64}$/i;

function secureStoreKey(userId: string): string {
  const safeId = userId.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 160);
  if (!safeId) throw new Error("A valid account ID is required for the database key.");
  return `${KEY_PREFIX}${safeId}`;
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/**
 * Returns a per-account 256-bit SQLCipher key stored in the OS secure store.
 * The raw key is never written to AsyncStorage, SQLite, logs, or source code.
 */
export async function getOrCreateOfflineDatabaseKey(userId: string): Promise<string> {
  const storageKey = secureStoreKey(userId);
  const existing = await SecureStore.getItemAsync(storageKey);

  if (existing) {
    if (!HEX_KEY_PATTERN.test(existing)) {
      throw new Error(
        "The saved offline database key is invalid. Local offline data was not reset to avoid data loss.",
      );
    }
    return existing.toLowerCase();
  }

  const generated = bytesToHex(await Crypto.getRandomBytesAsync(32));
  await SecureStore.setItemAsync(storageKey, generated);

  // Read-after-write protects against a secure-store write failure or mismatch.
  const saved = await SecureStore.getItemAsync(storageKey);
  if (saved !== generated) {
    throw new Error("Could not safely store the offline database encryption key.");
  }

  return generated;
}

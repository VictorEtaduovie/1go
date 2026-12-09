import * as SQLite from "expo-sqlite";
import { Platform } from "react-native";
import Constants from "expo-constants";
import { applyOfflineMigrations } from "./migrations";
import { getOrCreateOfflineDatabaseKey } from "./database-key";

export type OfflineDatabase = SQLite.SQLiteDatabase;

const databasePromises = new Map<string, Promise<OfflineDatabase>>();

/** Expo Go does not bundle SQLCipher. Keep this check separate from StoreClient
 * so custom development clients (which also use StoreClient execution) still work. */
export function isExpoGoEnvironment(): boolean {
  return Constants.appOwnership === "expo";
}

function safeAccountDatabaseName(userId: string): string {
  const safeId = userId.replace(/[^a-zA-Z0-9_-]/g, "_");
  if (!safeId) throw new Error("A valid account ID is required for offline storage.");
  // Versioned filename keeps any Stage 1 plaintext prototype database untouched.
  return `1go-offline-secure-v1-${safeId}.db`;
}

/** Opens one SQLCipher-encrypted SQLite database per authenticated account. */
export async function openOfflineDatabase(userId: string): Promise<OfflineDatabase> {
  if (!userId?.trim()) throw new Error("Cannot open offline storage without an account ID.");
  if (isExpoGoEnvironment()) {
    throw new Error(
      "Encrypted offline storage is unavailable in Expo Go. Continue testing online with the existing AsyncStorage fallback, then use the 1Go custom development build for SQLCipher offline storage.",
    );
  }
  if (Platform.OS !== "android" && Platform.OS !== "ios") {
    throw new Error("The encrypted 1Go offline database is currently supported on Android and iOS only.");
  }

  const existing = databasePromises.get(userId);
  if (existing) return existing;

  const opening = (async () => {
    const encryptionKey = await getOrCreateOfflineDatabaseKey(userId);
    const databaseName = safeAccountDatabaseName(userId);
    let db: SQLite.SQLiteDatabase | null = null;

    try {
      db = await SQLite.openDatabaseAsync(databaseName);

      // SQLCipher key must be set before any schema, version, or pragma reads.
      // The key contains only validated hexadecimal characters.
      await db.execAsync(`PRAGMA key = \"x'${encryptionKey}'\";`);

      const cipher = await db.getFirstAsync<{ cipher_version: string }>(
        "PRAGMA cipher_version;",
      );
      if (!cipher?.cipher_version) {
        // Expo Go / a non-SQLCipher build may create an empty plaintext file
        // when openDatabaseAsync runs. Remove that empty file before failing
        // so a later SQLCipher-enabled build can create the encrypted DB.
        await db.closeAsync();
        db = null;
        await SQLite.deleteDatabaseAsync(databaseName);
        throw new Error(
          "SQLCipher is unavailable in this app build. Install the expo-sqlite SQLCipher config and rebuild the Android/iOS development app; Expo Go does not include SQLCipher.",
        );
      }

      await db.execAsync(
        "PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;",
      );
      await applyOfflineMigrations(db);
      return db;
    } catch (error) {
      if (db) {
        try {
          await db.closeAsync();
        } catch {
          // Preserve the initialization error.
        }
      }
      throw error;
    }
  })();

  databasePromises.set(userId, opening);
  try {
    return await opening;
  } catch (error) {
    databasePromises.delete(userId);
    throw error;
  }
}

/** Close a cached handle when deliberately disposing the account runtime. */
export async function closeOfflineDatabase(userId: string): Promise<void> {
  const pending = databasePromises.get(userId);
  if (!pending) return;
  databasePromises.delete(userId);
  try {
    const db = await pending;
    await db.closeAsync();
  } catch (error) {
    console.warn("[1Go Offline] Could not close account database:", error);
  }
}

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
  if (!safeId)
    throw new Error("A valid account ID is required for offline storage.");
  // New filename preserves the previously failing v1 database for diagnosis/recovery.
  return `1go-offline-secure-v3-${safeId}.db`;
}

/** Opens one SQLCipher-encrypted SQLite database per authenticated account. */
export async function openOfflineDatabase(
  userId: string,
): Promise<OfflineDatabase> {
  if (!userId?.trim())
    throw new Error("Cannot open offline storage without an account ID.");
  if (isExpoGoEnvironment()) {
    throw new Error(
      "Encrypted offline storage is unavailable in Expo Go. Continue testing online with the existing AsyncStorage fallback, then use the 1Go custom development build for SQLCipher offline storage.",
    );
  }
  if (Platform.OS !== "android" && Platform.OS !== "ios") {
    throw new Error(
      "The encrypted 1Go offline database is currently supported on Android and iOS only.",
    );
  }

  const existing = databasePromises.get(userId);
  if (existing) return existing;

  const opening = (async () => {
    let stage = "reading the account encryption key";
    const encryptionKey = await getOrCreateOfflineDatabaseKey(userId);
    const databaseName = safeAccountDatabaseName(userId);
    let db: SQLite.SQLiteDatabase | null = null;

    try {
      stage = "opening the new v3 database file";
      db = await SQLite.openDatabaseAsync(databaseName);

      stage = "checking SQLCipher support in this installed app";
      const cipher = await db.getFirstAsync<{ cipher_version: string }>(
        "PRAGMA cipher_version;",
      );
      if (!cipher?.cipher_version) {
        // v3 is a new, versioned filename and has not been used for app data.
        // Remove only this empty/unusable file if SQLCipher is missing, so a
        // later SQLCipher-enabled build does not inherit a plaintext file.
        await db.closeAsync();
        db = null;
        try {
          await SQLite.deleteDatabaseAsync(databaseName);
        } catch {
          // Preserve the actionable SQLCipher error below.
        }
        throw new Error(
          "SQLCipher is not included in this installed app. The unused v3 database file was removed. Confirm expo-sqlite has useSQLCipher enabled and install the custom Development build.",
        );
      }

      stage = "applying the account encryption key";
      await db.execAsync(`PRAGMA key = "x'${encryptionKey}'";`);

      stage = "checking whether the v3 database can be read";
      try {
        await db.getFirstAsync<{ table_count: number }>(
          "SELECT COUNT(*) AS table_count FROM sqlite_master;",
        );
      } catch (error) {
        throw new Error(
          `The v3 database could not be decrypted/read with this account's SQLCipher key. The older v1 and v2 files were not changed. Original error: ${String(error)}`,
        );
      }

      stage = "enabling SQLite journal and foreign-key settings";
      await db.execAsync(
        "PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;",
      );

      stage = "applying local database migrations";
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
      const detail = error instanceof Error ? error.message : String(error);
      throw new Error(
        `[1Go Offline Database] Failed while ${stage}: ${detail}`,
      );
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

import type { SQLiteDatabase } from "expo-sqlite";
import { OFFLINE_MIGRATIONS } from "./schema";

/**
 * Applies migrations on the already-keyed database connection.
 *
 * Do not use withExclusiveTransactionAsync here: Expo opens a separate
 * connection for that API. SQLCipher's PRAGMA key is connection-specific,
 * so the new connection would try to read this encrypted database without
 * the key and can fail with "file is not a database".
 */
export async function applyOfflineMigrations(
  db: SQLiteDatabase,
): Promise<void> {
  const current = await db.getFirstAsync<{ user_version: number }>(
    "PRAGMA user_version",
  );

  let currentVersion = current?.user_version ?? 0;

  for (const migration of OFFLINE_MIGRATIONS) {
    if (migration.version <= currentVersion) continue;

    try {
      // withTransactionAsync uses this same db connection. Keep both the
      // schema changes and user_version update in one atomic transaction.
      await db.withTransactionAsync(async () => {
        await db.execAsync(migration.sql);
        await db.execAsync(`PRAGMA user_version = ${migration.version}`);
      });

      currentVersion = migration.version;
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      throw new Error(
        `Offline migration ${migration.version} failed: ${detail}`,
      );
    }
  }
}

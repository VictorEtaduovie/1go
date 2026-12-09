import type { SQLiteDatabase } from "expo-sqlite";
import { OFFLINE_MIGRATIONS } from "./schema";

export async function applyOfflineMigrations(db: SQLiteDatabase): Promise<void> {
  const current = await db.getFirstAsync<{ user_version: number }>(
    "PRAGMA user_version",
  );
  const currentVersion = current?.user_version ?? 0;

  for (const migration of OFFLINE_MIGRATIONS) {
    if (migration.version <= currentVersion) continue;
    await db.withExclusiveTransactionAsync(async (transaction) => {
      await transaction.execAsync(migration.sql);
      await transaction.execAsync(`PRAGMA user_version = ${migration.version}`);
    });
  }
}

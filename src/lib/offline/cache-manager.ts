import { openOfflineDatabase } from "./database";

export type OfflineRecord<T = unknown> = {
  namespace: string;
  recordId: string;
  data: T;
  updatedAt: number;
  serverUpdatedAt: string | null;
  syncState: "synced" | "pending";
};

function serialize(value: unknown): string {
  const result = JSON.stringify(value);
  if (result === undefined) throw new Error("Offline cache values must be JSON serializable.");
  return result;
}

export async function cacheRecord<T>(
  userId: string,
  namespace: string,
  recordId: string,
  data: T,
  options: { serverUpdatedAt?: string | null; syncState?: "synced" | "pending" } = {},
): Promise<void> {
  if (!namespace.trim() || !recordId.trim()) {
    throw new Error("Offline records require a namespace and record ID.");
  }
  const db = await openOfflineDatabase(userId);
  const now = Date.now();
  await db.runAsync(
    `INSERT INTO offline_records
      (namespace, record_id, payload_json, updated_at, server_updated_at, sync_state)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(namespace, record_id) DO UPDATE SET
       payload_json = excluded.payload_json,
       updated_at = excluded.updated_at,
       server_updated_at = excluded.server_updated_at,
       sync_state = excluded.sync_state`,
    namespace,
    recordId,
    serialize(data),
    now,
    options.serverUpdatedAt ?? null,
    options.syncState ?? "synced",
  );
}

export async function getCachedRecord<T>(
  userId: string,
  namespace: string,
  recordId: string,
): Promise<OfflineRecord<T> | null> {
  const db = await openOfflineDatabase(userId);
  const row = await db.getFirstAsync<{
    namespace: string;
    record_id: string;
    payload_json: string;
    updated_at: number;
    server_updated_at: string | null;
    sync_state: "synced" | "pending";
  }>(
    "SELECT namespace, record_id, payload_json, updated_at, server_updated_at, sync_state FROM offline_records WHERE namespace = ? AND record_id = ?",
    namespace,
    recordId,
  );
  if (!row) return null;
  try {
    return {
      namespace: row.namespace,
      recordId: row.record_id,
      data: JSON.parse(row.payload_json) as T,
      updatedAt: row.updated_at,
      serverUpdatedAt: row.server_updated_at,
      syncState: row.sync_state,
    };
  } catch {
    return null;
  }
}

export async function getCachedRecords<T>(
  userId: string,
  namespace: string,
  limit = 100,
): Promise<OfflineRecord<T>[]> {
  const db = await openOfflineDatabase(userId);
  const safeLimit = Math.max(1, Math.min(1000, Math.floor(limit)));
  const rows = await db.getAllAsync<{
    namespace: string;
    record_id: string;
    payload_json: string;
    updated_at: number;
    server_updated_at: string | null;
    sync_state: "synced" | "pending";
  }>(
    `SELECT namespace, record_id, payload_json, updated_at, server_updated_at, sync_state
     FROM offline_records WHERE namespace = ? ORDER BY updated_at DESC LIMIT ${safeLimit}`,
    namespace,
  );
  return rows.flatMap((row) => {
    try {
      return [{
        namespace: row.namespace,
        recordId: row.record_id,
        data: JSON.parse(row.payload_json) as T,
        updatedAt: row.updated_at,
        serverUpdatedAt: row.server_updated_at,
        syncState: row.sync_state,
      }];
    } catch {
      return [];
    }
  });
}

export async function removeCachedRecord(
  userId: string,
  namespace: string,
  recordId: string,
): Promise<void> {
  const db = await openOfflineDatabase(userId);
  await db.runAsync(
    "DELETE FROM offline_records WHERE namespace = ? AND record_id = ?",
    namespace,
    recordId,
  );
}

export async function saveSyncCheckpoint(
  userId: string,
  namespace: string,
  cursor: string | null,
): Promise<void> {
  const db = await openOfflineDatabase(userId);
  await db.runAsync(
    `INSERT INTO offline_sync_checkpoints(namespace, cursor, last_success_at, updated_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(namespace) DO UPDATE SET
       cursor = excluded.cursor,
       last_success_at = excluded.last_success_at,
       updated_at = excluded.updated_at`,
    namespace,
    cursor,
    Date.now(),
    Date.now(),
  );
}

export async function getSyncCheckpoint(
  userId: string,
  namespace: string,
): Promise<{ cursor: string | null; lastSuccessAt: number | null } | null> {
  const db = await openOfflineDatabase(userId);
  const row = await db.getFirstAsync<{
    cursor: string | null;
    last_success_at: number | null;
  }>(
    "SELECT cursor, last_success_at FROM offline_sync_checkpoints WHERE namespace = ?",
    namespace,
  );
  return row ? { cursor: row.cursor, lastSuccessAt: row.last_success_at } : null;
}

export async function saveFeedPosition(
  userId: string,
  screenKey: string,
  position: { itemId: string | null; offsetY: number; pageCursor?: string | null },
): Promise<void> {
  const db = await openOfflineDatabase(userId);
  await db.runAsync(
    `INSERT INTO offline_feed_positions(screen_key, item_id, offset_y, page_cursor, updated_at)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(screen_key) DO UPDATE SET
       item_id = excluded.item_id,
       offset_y = excluded.offset_y,
       page_cursor = excluded.page_cursor,
       updated_at = excluded.updated_at`,
    screenKey,
    position.itemId,
    Number.isFinite(position.offsetY) ? position.offsetY : 0,
    position.pageCursor ?? null,
    Date.now(),
  );
}

export async function getFeedPosition(
  userId: string,
  screenKey: string,
): Promise<{ itemId: string | null; offsetY: number; pageCursor: string | null } | null> {
  const db = await openOfflineDatabase(userId);
  const row = await db.getFirstAsync<{
    item_id: string | null;
    offset_y: number;
    page_cursor: string | null;
  }>(
    "SELECT item_id, offset_y, page_cursor FROM offline_feed_positions WHERE screen_key = ?",
    screenKey,
  );
  return row
    ? { itemId: row.item_id, offsetY: row.offset_y, pageCursor: row.page_cursor }
    : null;
}

export async function setOfflinePreference<T>(
  userId: string,
  key: string,
  value: T,
): Promise<void> {
  const db = await openOfflineDatabase(userId);
  await db.runAsync(
    `INSERT INTO offline_local_preferences(preference_key, value_json, updated_at)
     VALUES (?, ?, ?)
     ON CONFLICT(preference_key) DO UPDATE SET
       value_json = excluded.value_json,
       updated_at = excluded.updated_at`,
    key,
    serialize(value),
    Date.now(),
  );
}

export async function getOfflinePreference<T>(
  userId: string,
  key: string,
  fallback: T,
): Promise<T> {
  const db = await openOfflineDatabase(userId);
  const row = await db.getFirstAsync<{ value_json: string }>(
    "SELECT value_json FROM offline_local_preferences WHERE preference_key = ?",
    key,
  );
  if (!row) return fallback;
  try {
    return JSON.parse(row.value_json) as T;
  } catch {
    return fallback;
  }
}

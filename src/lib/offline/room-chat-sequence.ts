import type { SQLiteDatabase } from "expo-sqlite";
import { openOfflineDatabase } from "@/lib/offline/database";
import { supabase } from "@/lib/supabase";
import {
  getCachedRecords,
  removeCachedRecord,
} from "@/lib/offline/cache-manager";
import { removeStoredMedia } from "@/lib/offline/media-storage";

type JsonRow = Record<string, any>;
export type RoomChatChange = {
  sequence: number;
  change_type: string;
  entity_type: string;
  entity_id: string;
  payload: JsonRow;
  created_at: string;
};

const PAGE_SIZE = 200;
const initializedHandles = new WeakSet<object>();
const initializationPromises = new WeakMap<object, Promise<void>>();
const transactionQueues = new WeakMap<object, Promise<void>>();
const syncPromises = new Map<
  string,
  Promise<{
    applied: number;
    sequence: number;
    changes: RoomChatChange[];
    recovered: boolean;
  }>
>();

/** Serialize writes made by this helper on the shared account database handle. */
function withSerializedTransaction(
  db: SQLiteDatabase,
  task: () => Promise<void>,
): Promise<void> {
  const key = db as object;
  const previous = transactionQueues.get(key) || Promise.resolve();
  const next = previous
    .catch(() => undefined)
    .then(() => db.withTransactionAsync(task));
  transactionQueues.set(key, next);
  return next.finally(() => {
    if (transactionQueues.get(key) === next) transactionQueues.delete(key);
  });
}

async function dbFor(userId: string): Promise<SQLiteDatabase> {
  const db = await openOfflineDatabase(userId);
  const handle = db as object;
  if (initializedHandles.has(handle)) return db;
  const activeInitialization = initializationPromises.get(handle);
  if (activeInitialization) {
    await activeInitialization;
    return db;
  }
  const initializing = (async () => {
    // Match the private-chat expiry hygiene: overwriting/deleting expired row
    // content marks freed SQLite cells for secure deletion in this account DB.
    await db.execAsync("PRAGMA secure_delete = ON;");
    await db.execAsync(`
    CREATE TABLE IF NOT EXISTS room_chat_local_messages (
      account_id TEXT NOT NULL,
      room_id TEXT NOT NULL,
      message_id TEXT NOT NULL,
      row_json TEXT NOT NULL,
      created_at TEXT,
      deleted INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY(account_id, room_id, message_id)
    );
    CREATE INDEX IF NOT EXISTS room_chat_local_messages_order
      ON room_chat_local_messages(account_id, room_id, created_at, message_id);
    CREATE TABLE IF NOT EXISTS room_chat_local_reactions (
      account_id TEXT NOT NULL,
      room_id TEXT NOT NULL,
      message_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      reaction TEXT NOT NULL,
      row_json TEXT NOT NULL,
      deleted INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY(account_id, room_id, message_id, user_id)
    );
    CREATE INDEX IF NOT EXISTS room_chat_local_reactions_message
      ON room_chat_local_reactions(account_id, room_id, message_id);
    CREATE TABLE IF NOT EXISTS room_chat_local_receipts (
      account_id TEXT NOT NULL,
      room_id TEXT NOT NULL,
      message_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      delivered_at TEXT,
      read_at TEXT,
      deleted INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY(account_id, room_id, message_id, user_id)
    );
    CREATE INDEX IF NOT EXISTS room_chat_local_receipts_message
      ON room_chat_local_receipts(account_id, room_id, message_id);
    CREATE TABLE IF NOT EXISTS room_chat_local_state (
      account_id TEXT NOT NULL,
      room_id TEXT NOT NULL,
      last_sequence INTEGER NOT NULL DEFAULT 0,
      bootstrapped INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY(account_id, room_id)
    );
    `);
    initializedHandles.add(handle);
  })();
  initializationPromises.set(handle, initializing);
  try {
    await initializing;
  } finally {
    if (initializationPromises.get(handle) === initializing) {
      initializationPromises.delete(handle);
    }
  }
  return db;
}

function rowId(row: JsonRow): string {
  return String(row?.id || row?.message_id || "");
}
function rowCreatedAt(row: JsonRow): string | null {
  const value = row?.created_at ?? row?.createdAt ?? null;
  return typeof value === "string" ? value : null;
}
function isViewOnce(row: JsonRow): boolean {
  const enabled = (value: unknown) =>
    value === true || value === 1 || String(value).toLowerCase() === "true";
  return (
    enabled(row?.view_once) ||
    enabled(row?.viewOnce) ||
    enabled(row?.attachment_metadata?.viewOnce) ||
    enabled(row?.attachment_metadata?.view_once) ||
    enabled(row?.attachmentMetadata?.viewOnce) ||
    enabled(row?.attachmentMetadata?.view_once)
  );
}
function isPending(row: JsonRow): boolean {
  return Boolean(
    row?.isOptimistic ||
    row?.optimistic ||
    ["queued", "sending", "failed"].includes(String(row?.deliveryStatus || "")),
  );
}

function isExpiredRoomMessage(row: JsonRow, nowMs = Date.now()): boolean {
  if (
    isViewOnce(row) ||
    Boolean(
      row?.attachmentMetadata?.systemEvent ||
      row?.attachment_metadata?.systemEvent,
    )
  )
    return false;
  let expiresAt = Date.parse(String(row?.expiresAt ?? row?.expires_at ?? ""));
  if (
    !Number.isFinite(expiresAt) &&
    !Boolean(
      row?.hasPersonalExpiryOverride ?? row?.has_personal_expiry_override,
    )
  ) {
    const duration = Number(
      row?.disappearingDefaultDurationSeconds ??
        row?.disappearing_default_duration_seconds ??
        0,
    );
    const createdAt = Date.parse(
      String(row?.createdAt ?? row?.created_at ?? ""),
    );
    if (duration > 0 && Number.isFinite(createdAt))
      expiresAt = createdAt + duration * 1000;
  }
  return Number.isFinite(expiresAt) && expiresAt <= nowMs;
}

export async function readRoomChatLocalMessages(
  userId: string,
  roomId: string,
  limit = 300,
): Promise<JsonRow[]> {
  const db = await dbFor(userId);
  await purgeExpiredRoomChatLocalMessages(userId, roomId).catch(
    () => undefined,
  );
  const rows = await db.getAllAsync<{ row_json: string }>(
    `SELECT row_json FROM room_chat_local_messages
     WHERE account_id=? AND room_id=? AND deleted=0
     ORDER BY created_at DESC, message_id DESC LIMIT ?`,
    [userId, roomId, Math.max(1, Math.min(limit, 1000))],
  );
  return rows.reverse().map((item) => JSON.parse(item.row_json) as JsonRow);
}

export async function readRoomChatLocalMessage(
  userId: string,
  roomId: string,
  messageId: string,
): Promise<{ row: JsonRow | null; deleted: boolean }> {
  const db = await dbFor(userId);
  await purgeExpiredRoomChatLocalMessages(userId, roomId).catch(
    () => undefined,
  );
  const result = await db.getFirstAsync<{ row_json: string; deleted: number }>(
    `SELECT row_json,deleted FROM room_chat_local_messages
     WHERE account_id=? AND room_id=? AND message_id=?`,
    [userId, roomId, messageId],
  );
  return result
    ? {
        row: JSON.parse(result.row_json) as JsonRow,
        deleted: result.deleted === 1,
      }
    : { row: null, deleted: false };
}

/** Save UI messages (including stable optimistic IDs) in the same encrypted account DB. */
/**
 * Erase only this account's expired room-message copies from its encrypted
 * local database. Other members' SQLite databases and server messages remain
 * untouched. A compact tombstone prevents an expired row from reappearing via
 * a stale screen cache while retaining its stable message ID for reconciliation.
 */
export async function purgeExpiredRoomChatLocalMessages(
  userId: string,
  roomId: string,
  nowMs = Date.now(),
): Promise<string[]> {
  const db = await dbFor(userId);
  const rows = await db.getAllAsync<{ message_id: string; row_json: string }>(
    `SELECT message_id,row_json FROM room_chat_local_messages
     WHERE account_id=? AND room_id=? AND deleted=0`,
    [userId, roomId],
  );
  const expiredIds: string[] = [];
  for (const row of rows) {
    let message: JsonRow;
    try {
      message = JSON.parse(row.row_json) as JsonRow;
    } catch {
      continue;
    }
    if (isViewOnce(message)) continue;
    let expiresAtMs = Date.parse(
      String(message.expiresAt ?? message.expires_at ?? ""),
    );
    if (
      !Number.isFinite(expiresAtMs) &&
      !Boolean(
        message.hasPersonalExpiryOverride ??
        message.has_personal_expiry_override,
      )
    ) {
      const durationSeconds = Number(
        message.disappearingDefaultDurationSeconds ??
          message.disappearing_default_duration_seconds ??
          0,
      );
      const createdAtMs = Date.parse(
        String(message.createdAt ?? message.created_at ?? ""),
      );
      if (durationSeconds > 0 && Number.isFinite(createdAtMs)) {
        expiresAtMs = createdAtMs + durationSeconds * 1000;
      }
    }
    if (Number.isFinite(expiresAtMs) && expiresAtMs <= nowMs) {
      expiredIds.push(String(row.message_id));
    }
  }
  if (!expiredIds.length) return [];

  await withSerializedTransaction(db, async () => {
    for (const messageId of expiredIds) {
      const tombstone = {
        id: messageId,
        roomId,
        messageType: "deleted",
        messageBody: null,
        mediaPath: null,
        mediaUrl: null,
        expired: true,
        deletedAt: new Date(nowMs).toISOString(),
      };
      await db.runAsync(
        `UPDATE room_chat_local_messages SET row_json=?,deleted=1
         WHERE account_id=? AND room_id=? AND message_id=?`,
        [JSON.stringify(tombstone), userId, roomId, messageId],
      );
      await db.runAsync(
        `DELETE FROM room_chat_local_reactions WHERE account_id=? AND room_id=? AND message_id=?`,
        [userId, roomId, messageId],
      );
      await db.runAsync(
        `DELETE FROM room_chat_local_receipts WHERE account_id=? AND room_id=? AND message_id=?`,
        [userId, roomId, messageId],
      );
    }
  });
  await Promise.all(
    expiredIds.map((messageId) =>
      removeStoredMedia(userId, `room:${roomId}:${messageId}`).catch(
        () => undefined,
      ),
    ),
  );
  return expiredIds;
}

export async function saveRoomChatLocalMessages(
  userId: string,
  roomId: string,
  messages: JsonRow[],
): Promise<void> {
  const durable = messages.filter(
    (row) => rowId(row) && !isViewOnce(row) && !isExpiredRoomMessage(row),
  );
  if (!durable.length) return;
  const db = await dbFor(userId);
  await withSerializedTransaction(db, async () => {
    for (const message of durable) {
      const id = rowId(message);
      const createdAt = rowCreatedAt(message);
      const existing = await db.getFirstAsync<{
        row_json: string;
        deleted: number;
      }>(
        `SELECT row_json,deleted FROM room_chat_local_messages
         WHERE account_id=? AND room_id=? AND message_id=?`,
        [userId, roomId, id],
      );
      let nextMessage = message;
      if (existing && existing.deleted === 0 && isPending(message)) {
        // A late React persistence effect must never downgrade a message that
        // the outbox handler or ordered change log has already confirmed sent.
        // Preserve any local-only media URI from the incoming UI row.
        try {
          const current = JSON.parse(existing.row_json) as JsonRow;
          if (!isPending(current)) {
            nextMessage = {
              ...message,
              ...current,
              mediaUrl:
                message.mediaUrl?.startsWith("file://") ||
                message.mediaUrl?.startsWith("content://")
                  ? message.mediaUrl
                  : (current.mediaUrl ?? null),
            };
          }
        } catch {
          // A malformed old row is replaced by the valid incoming snapshot.
        }
      }
      await db.runAsync(
        `INSERT INTO room_chat_local_messages(account_id,room_id,message_id,row_json,created_at,deleted)
         VALUES(?,?,?,?,?,0)
         ON CONFLICT(account_id,room_id,message_id) DO UPDATE SET
           row_json=excluded.row_json,created_at=excluded.created_at,deleted=0`,
        [userId, roomId, id, JSON.stringify(nextMessage), createdAt],
      );
    }
  });
}

/** Read an older chronological window from the existing encrypted room database. */
export async function readRoomChatLocalMessagesBefore(
  userId: string,
  roomId: string,
  beforeCreatedAt: string,
  beforeMessageId: string,
  limit = 50,
  notBeforeCreatedAt?: string | null,
): Promise<JsonRow[]> {
  const db = await dbFor(userId);
  await purgeExpiredRoomChatLocalMessages(userId, roomId).catch(
    () => undefined,
  );
  const safeLimit = Math.max(1, Math.min(Math.floor(limit), 200));
  const rows = await db.getAllAsync<{ row_json: string }>(
    `SELECT row_json FROM room_chat_local_messages
     WHERE account_id=? AND room_id=? AND deleted=0
       AND (created_at < ? OR (created_at = ? AND message_id < ?))
       AND (? IS NULL OR created_at >= ?)
     ORDER BY created_at DESC,message_id DESC LIMIT ?`,
    [
      userId,
      roomId,
      beforeCreatedAt,
      beforeCreatedAt,
      beforeMessageId,
      notBeforeCreatedAt ?? null,
      notBeforeCreatedAt ?? null,
      safeLimit,
    ],
  );
  return rows.reverse().map((item) => JSON.parse(item.row_json) as JsonRow);
}

/**
 * Persist a server-fetched older history page and its reactions/receipts without
 * moving the ordered realtime checkpoint. This is a historical read, not a
 * new change-log batch.
 */
export async function saveRoomChatHistoryPage(
  userId: string,
  roomId: string,
  messages: JsonRow[],
  reactions: JsonRow[] = [],
  receipts: JsonRow[] = [],
): Promise<void> {
  const durable = messages.filter(
    (row) => rowId(row) && !isViewOnce(row) && !isExpiredRoomMessage(row),
  );
  if (!durable.length) return;
  const db = await dbFor(userId);
  await withSerializedTransaction(db, async () => {
    const durableIds = new Set<string>();
    for (const message of durable) {
      const id = rowId(message);
      durableIds.add(id);
      await db.runAsync(
        `INSERT INTO room_chat_local_messages
           (account_id,room_id,message_id,row_json,created_at,deleted)
         VALUES(?,?,?,?,?,0)
         ON CONFLICT(account_id,room_id,message_id) DO UPDATE SET
           row_json=excluded.row_json,created_at=excluded.created_at,deleted=0`,
        [userId, roomId, id, JSON.stringify(message), rowCreatedAt(message)],
      );
    }

    const ids = [...durableIds];
    const placeholders = ids.map(() => "?").join(",");
    await db.runAsync(
      `DELETE FROM room_chat_local_reactions
       WHERE account_id=? AND room_id=? AND message_id IN (${placeholders})`,
      [userId, roomId, ...ids],
    );
    await db.runAsync(
      `DELETE FROM room_chat_local_receipts
       WHERE account_id=? AND room_id=? AND message_id IN (${placeholders})`,
      [userId, roomId, ...ids],
    );

    for (const reaction of reactions) {
      const messageId = String(reaction?.message_id || "");
      const actorId = String(reaction?.user_id || "");
      const emoji = String(reaction?.reaction || "");
      if (!durableIds.has(messageId) || !actorId || !emoji) continue;
      await db.runAsync(
        `INSERT INTO room_chat_local_reactions
           (account_id,room_id,message_id,user_id,reaction,row_json,deleted)
         VALUES(?,?,?,?,?,?,0)
         ON CONFLICT(account_id,room_id,message_id,user_id) DO UPDATE SET
           reaction=excluded.reaction,row_json=excluded.row_json,deleted=0`,
        [userId, roomId, messageId, actorId, emoji, JSON.stringify(reaction)],
      );
    }

    for (const receipt of receipts) {
      const messageId = String(receipt?.message_id || "");
      const recipientId = String(receipt?.user_id || "");
      if (!durableIds.has(messageId) || !recipientId) continue;
      await db.runAsync(
        `INSERT INTO room_chat_local_receipts
           (account_id,room_id,message_id,user_id,delivered_at,read_at,deleted)
         VALUES(?,?,?,?,?,?,0)
         ON CONFLICT(account_id,room_id,message_id,user_id) DO UPDATE SET
           delivered_at=excluded.delivered_at,read_at=excluded.read_at,deleted=0`,
        [
          userId,
          roomId,
          messageId,
          recipientId,
          receipt.delivered_at ?? null,
          receipt.read_at ?? null,
        ],
      );
    }
  });
}

export async function readRoomChatLocalReactions(
  userId: string,
  roomId: string,
  messageIds?: string[],
): Promise<JsonRow[]> {
  const db = await dbFor(userId);
  if (messageIds?.length) {
    const ids = [...new Set(messageIds.filter(Boolean))];
    if (!ids.length) return [];
    const placeholders = ids.map(() => "?").join(",");
    const rows = await db.getAllAsync<{ row_json: string }>(
      `SELECT row_json FROM room_chat_local_reactions
       WHERE account_id=? AND room_id=? AND deleted=0 AND message_id IN (${placeholders})`,
      [userId, roomId, ...ids],
    );
    return rows.map((item) => JSON.parse(item.row_json) as JsonRow);
  }
  const rows = await db.getAllAsync<{ row_json: string }>(
    `SELECT row_json FROM room_chat_local_reactions
     WHERE account_id=? AND room_id=? AND deleted=0`,
    [userId, roomId],
  );
  return rows.map((item) => JSON.parse(item.row_json) as JsonRow);
}

export async function readRoomChatLocalReceipts(
  userId: string,
  roomId: string,
  messageIds?: string[],
): Promise<JsonRow[]> {
  const db = await dbFor(userId);
  if (messageIds?.length) {
    const ids = [...new Set(messageIds.filter(Boolean))];
    if (!ids.length) return [];
    const placeholders = ids.map(() => "?").join(",");
    const rows = await db.getAllAsync<JsonRow>(
      `SELECT message_id,user_id,delivered_at,read_at FROM room_chat_local_receipts
       WHERE account_id=? AND room_id=? AND deleted=0 AND message_id IN (${placeholders})`,
      [userId, roomId, ...ids],
    );
    return rows;
  }
  return db.getAllAsync<JsonRow>(
    `SELECT message_id,user_id,delivered_at,read_at FROM room_chat_local_receipts
     WHERE account_id=? AND room_id=? AND deleted=0`,
    [userId, roomId],
  );
}

export async function readRoomChatSequence(
  userId: string,
  roomId: string,
): Promise<number> {
  const db = await dbFor(userId);
  const row = await db.getFirstAsync<{ last_sequence: number }>(
    `SELECT last_sequence FROM room_chat_local_state WHERE account_id=? AND room_id=?`,
    [userId, roomId],
  );
  return Number(row?.last_sequence || 0);
}

export async function isRoomChatBootstrapped(
  userId: string,
  roomId: string,
): Promise<boolean> {
  const db = await dbFor(userId);
  const row = await db.getFirstAsync<{ bootstrapped: number }>(
    `SELECT bootstrapped FROM room_chat_local_state WHERE account_id=? AND room_id=?`,
    [userId, roomId],
  );
  return row?.bootstrapped === 1;
}

async function installBootstrap(
  userId: string,
  roomId: string,
  messages: JsonRow[],
  reactions: JsonRow[],
  receipts: JsonRow[],
  sequence: number,
  forceReplace = false,
  bootstrapLimit = 300,
  hasMore: boolean | null = null,
): Promise<void> {
  const db = await dbFor(userId);
  const snapshot = messages
    .filter((row) => row?.id && !isViewOnce(row))
    .slice()
    .sort(
      (a, b) =>
        String(rowCreatedAt(a) || "").localeCompare(
          String(rowCreatedAt(b) || ""),
        ) || rowId(a).localeCompare(rowId(b)),
    );
  await withSerializedTransaction(db, async () => {
    const state = await db.getFirstAsync<{
      bootstrapped: number;
      last_sequence: number;
    }>(
      `SELECT bootstrapped,last_sequence FROM room_chat_local_state WHERE account_id=? AND room_id=?`,
      [userId, roomId],
    );
    if (state?.bootstrapped === 1 && !forceReplace) return;
    // Never let a delayed recovery snapshot rewind a newer committed cursor.
    if (forceReplace && Number(state?.last_sequence || 0) > sequence) return;

    // Reconcile the server snapshot window on first bootstrap and on gap
    // recovery. If fewer than the requested limit came back, the snapshot
    // represents all history visible to this member. Otherwise preserve older
    // locally paged history outside the authoritative latest window.
    const oldest = snapshot[0] || null;
    const snapshotCoversAllVisibleHistory =
      typeof hasMore === "boolean"
        ? !hasMore
        : snapshot.length < bootstrapLimit;
    const existing = await db.getAllAsync<{
      message_id: string;
      created_at: string | null;
      row_json: string;
    }>(
      `SELECT message_id,created_at,row_json FROM room_chat_local_messages WHERE account_id=? AND room_id=? AND deleted=0`,
      [userId, roomId],
    );
    const snapshotIds = new Set(snapshot.map(rowId));
    const staleIds: string[] = [];
    for (const item of existing) {
      if (snapshotIds.has(item.message_id)) continue;
      const withinLatestWindow =
        snapshotCoversAllVisibleHistory ||
        !oldest ||
        String(item.created_at || "") > String(rowCreatedAt(oldest) || "") ||
        (String(item.created_at || "") === String(rowCreatedAt(oldest) || "") &&
          item.message_id >= rowId(oldest));
      if (!withinLatestWindow) continue;
      let stored: JsonRow = {};
      try {
        stored = JSON.parse(item.row_json) as JsonRow;
      } catch {
        /* ignore corrupt local row */
      }
      if (isPending(stored)) continue;
      staleIds.push(item.message_id);
      await db.runAsync(
        `UPDATE room_chat_local_messages SET deleted=1 WHERE account_id=? AND room_id=? AND message_id=?`,
        [userId, roomId, item.message_id],
      );
    }
    for (const id of staleIds) {
      await db.runAsync(
        `DELETE FROM room_chat_local_reactions WHERE account_id=? AND room_id=? AND message_id=?`,
        [userId, roomId, id],
      );
      await db.runAsync(
        `DELETE FROM room_chat_local_receipts WHERE account_id=? AND room_id=? AND message_id=?`,
        [userId, roomId, id],
      );
    }

    for (const message of snapshot) {
      const createdAt = rowCreatedAt(message);
      await db.runAsync(
        `INSERT INTO room_chat_local_messages(account_id,room_id,message_id,row_json,created_at,deleted)
         VALUES(?,?,?,?,?,0)
         ON CONFLICT(account_id,room_id,message_id) DO UPDATE SET
           row_json=excluded.row_json,created_at=excluded.created_at,deleted=0`,
        [userId, roomId, rowId(message), JSON.stringify(message), createdAt],
      );
    }
    for (const message of snapshot) {
      const messageId = rowId(message);
      await db.runAsync(
        `DELETE FROM room_chat_local_reactions WHERE account_id=? AND room_id=? AND message_id=?`,
        [userId, roomId, messageId],
      );
      await db.runAsync(
        `DELETE FROM room_chat_local_receipts WHERE account_id=? AND room_id=? AND message_id=?`,
        [userId, roomId, messageId],
      );
    }
    for (const reaction of reactions) {
      if (!reaction?.message_id || !reaction?.user_id || !reaction?.reaction)
        continue;
      await db.runAsync(
        `INSERT INTO room_chat_local_reactions(account_id,room_id,message_id,user_id,reaction,row_json,deleted)
         VALUES(?,?,?,?,?,?,0)
         ON CONFLICT(account_id,room_id,message_id,user_id) DO UPDATE SET
           reaction=excluded.reaction,row_json=excluded.row_json,deleted=0`,
        [
          userId,
          roomId,
          String(reaction.message_id),
          String(reaction.user_id),
          String(reaction.reaction),
          JSON.stringify(reaction),
        ],
      );
    }
    for (const receipt of receipts) {
      if (!receipt?.message_id || !receipt?.user_id) continue;
      await db.runAsync(
        `INSERT INTO room_chat_local_receipts(account_id,room_id,message_id,user_id,delivered_at,read_at,deleted)
         VALUES(?,?,?,?,?,?,0)
         ON CONFLICT(account_id,room_id,message_id,user_id) DO UPDATE SET
           delivered_at=excluded.delivered_at,read_at=excluded.read_at,deleted=0`,
        [
          userId,
          roomId,
          String(receipt.message_id),
          String(receipt.user_id),
          receipt.delivered_at ?? null,
          receipt.read_at ?? null,
        ],
      );
    }
    await db.runAsync(
      `INSERT INTO room_chat_local_state(account_id,room_id,last_sequence,bootstrapped,updated_at)
       VALUES(?,?,?,1,CURRENT_TIMESTAMP)
       ON CONFLICT(account_id,room_id) DO UPDATE SET
         last_sequence=excluded.last_sequence,bootstrapped=1,updated_at=CURRENT_TIMESTAMP`,
      [userId, roomId, sequence],
    );
  });
}

export async function bootstrapRoomChatFromServer(
  userId: string,
  roomId: string,
  limit = 300,
): Promise<{
  messages: JsonRow[];
  reactions: JsonRow[];
  receipts: JsonRow[];
  sequence: number;
  hasMore: boolean;
}> {
  const { data, error } = await (supabase as any).rpc("bootstrap_room_chat", {
    p_room_id: roomId,
    p_limit: limit,
  });
  if (error) throw error;
  const result = data as JsonRow | null;
  if (!result || !Array.isArray(result.messages))
    throw new Error("The room-chat bootstrap snapshot was invalid.");
  const messages = result.messages.filter((row: JsonRow) => !isViewOnce(row));
  const reactions = Array.isArray(result.reactions) ? result.reactions : [];
  const receipts = Array.isArray(result.receipts) ? result.receipts : [];
  const sequence = Number(result.sequence || 0);
  const hasMore = result.has_more === true;
  await installBootstrap(
    userId,
    roomId,
    messages,
    reactions,
    receipts,
    sequence,
    false,
    limit,
    hasMore,
  );
  return { messages, reactions, receipts, sequence, hasMore };
}

export async function recoverRoomChatFromServer(
  userId: string,
  roomId: string,
  limit = 300,
): Promise<{ messages: JsonRow[]; sequence: number }> {
  const { data, error } = await (supabase as any).rpc("bootstrap_room_chat", {
    p_room_id: roomId,
    p_limit: limit,
  });
  if (error) throw error;
  const result = data as JsonRow | null;
  if (!result || !Array.isArray(result.messages))
    throw new Error("The room-chat recovery snapshot was invalid.");
  const messages = result.messages.filter((row: JsonRow) => !isViewOnce(row));
  await installBootstrap(
    userId,
    roomId,
    messages,
    Array.isArray(result.reactions) ? result.reactions : [],
    Array.isArray(result.receipts) ? result.receipts : [],
    Number(result.sequence || 0),
    true,
    limit,
    result.has_more === true,
  );
  return { messages, sequence: Number(result.sequence || 0) };
}

async function applyChange(
  db: SQLiteDatabase,
  userId: string,
  roomId: string,
  change: RoomChatChange,
): Promise<void> {
  const payload = change.payload || {};
  if (change.entity_type === "message") {
    const id = String(change.entity_id || payload.id || "");
    if (!id)
      throw new Error(
        `Room message change ${change.sequence} has no message ID`,
      );
    if (
      change.change_type === "message.deleted" ||
      payload.hard_deleted === true
    ) {
      await db.runAsync(
        `INSERT INTO room_chat_local_messages(account_id,room_id,message_id,row_json,created_at,deleted)
         VALUES(?,?,?,?,?,1)
         ON CONFLICT(account_id,room_id,message_id) DO UPDATE SET deleted=1`,
        [
          userId,
          roomId,
          id,
          JSON.stringify({ id, room_id: roomId, deleted: true }),
          payload.created_at ?? null,
        ],
      );
      await db.runAsync(
        `DELETE FROM room_chat_local_reactions WHERE account_id=? AND room_id=? AND message_id=?`,
        [userId, roomId, id],
      );
      await db.runAsync(
        `DELETE FROM room_chat_local_receipts WHERE account_id=? AND room_id=? AND message_id=?`,
        [userId, roomId, id],
      );
      return;
    }
    if (isViewOnce(payload)) return;
    const createdAt = rowCreatedAt(payload);
    await db.runAsync(
      `INSERT INTO room_chat_local_messages(account_id,room_id,message_id,row_json,created_at,deleted)
       VALUES(?,?,?,?,?,0)
       ON CONFLICT(account_id,room_id,message_id) DO UPDATE SET
         row_json=excluded.row_json,created_at=excluded.created_at,deleted=0`,
      [userId, roomId, id, JSON.stringify(payload), createdAt],
    );
    return;
  }
  if (change.entity_type === "reaction") {
    const messageId = String(payload.message_id || "");
    const reactionUserId = String(payload.user_id || "");
    if (!messageId || !reactionUserId)
      throw new Error(
        `Room reaction change ${change.sequence} is missing its message/user ID`,
      );
    if (change.change_type === "reaction.deleted" || payload.deleted === true) {
      await db.runAsync(
        `DELETE FROM room_chat_local_reactions WHERE account_id=? AND room_id=? AND message_id=? AND user_id=?`,
        [userId, roomId, messageId, reactionUserId],
      );
    } else {
      await db.runAsync(
        `INSERT INTO room_chat_local_reactions(account_id,room_id,message_id,user_id,reaction,row_json,deleted)
         VALUES(?,?,?,?,?,?,0)
         ON CONFLICT(account_id,room_id,message_id,user_id) DO UPDATE SET
           reaction=excluded.reaction,row_json=excluded.row_json,deleted=0`,
        [
          userId,
          roomId,
          messageId,
          reactionUserId,
          String(payload.reaction || ""),
          JSON.stringify(payload),
        ],
      );
    }
    return;
  }
  if (change.entity_type === "receipt") {
    const messageId = String(payload.message_id || change.entity_id || "");
    const receiptUserId = String(payload.user_id || "");
    if (!messageId || !receiptUserId)
      throw new Error(
        `Room receipt change ${change.sequence} is missing its message/user ID`,
      );
    if (change.change_type === "receipt.deleted" || payload.deleted === true) {
      await db.runAsync(
        `DELETE FROM room_chat_local_receipts WHERE account_id=? AND room_id=? AND message_id=? AND user_id=?`,
        [userId, roomId, messageId, receiptUserId],
      );
    } else {
      await db.runAsync(
        `INSERT INTO room_chat_local_receipts(account_id,room_id,message_id,user_id,delivered_at,read_at,deleted)
         VALUES(?,?,?,?,?,?,0)
         ON CONFLICT(account_id,room_id,message_id,user_id) DO UPDATE SET
           delivered_at=COALESCE(excluded.delivered_at,room_chat_local_receipts.delivered_at),
           read_at=COALESCE(excluded.read_at,room_chat_local_receipts.read_at),deleted=0`,
        [
          userId,
          roomId,
          messageId,
          receiptUserId,
          payload.delivered_at ?? null,
          payload.read_at ?? null,
        ],
      );
    }
  }
}

/** Ordered pull; each page and its checkpoint commit in the same SQLite transaction. */
async function syncRoomChatChangesInternal(
  userId: string,
  roomId: string,
  bootstrapLimit = 300,
): Promise<{
  applied: number;
  sequence: number;
  changes: RoomChatChange[];
  recovered: boolean;
}> {
  const db = await dbFor(userId);
  let cursor = await readRoomChatSequence(userId, roomId);
  let applied = 0;
  const committed: RoomChatChange[] = [];
  let emptyAheadSequence: number | null = null;

  for (let page = 0; page < 1000; page += 1) {
    const { data, error } = await (supabase as any).rpc(
      "get_room_chat_changes",
      {
        p_room_id: roomId,
        p_after_sequence: cursor,
        p_limit: PAGE_SIZE,
      },
    );
    if (error) throw error;
    const changes = (data || []) as RoomChatChange[];
    if (!changes.length) {
      const { data: serverPosition, error: positionError } = await (
        supabase as any
      ).rpc("get_room_chat_sync_position", { p_room_id: roomId });
      if (positionError) throw positionError;
      const latest = Number(serverPosition || 0);
      if (latest === cursor)
        return {
          applied,
          sequence: cursor,
          changes: committed,
          recovered: false,
        };
      if (latest < cursor) {
        await recoverRoomChatFromServer(userId, roomId, bootstrapLimit);
        return {
          applied,
          sequence: await readRoomChatSequence(userId, roomId),
          changes: committed,
          recovered: true,
        };
      }
      if (emptyAheadSequence === latest) {
        await recoverRoomChatFromServer(userId, roomId, bootstrapLimit);
        return {
          applied,
          sequence: await readRoomChatSequence(userId, roomId),
          changes: committed,
          recovered: true,
        };
      }
      emptyAheadSequence = latest;
      continue;
    }

    emptyAheadSequence = null;
    const pageApplied: RoomChatChange[] = [];
    try {
      await withSerializedTransaction(db, async () => {
        let transactionCursor = cursor;
        for (const change of changes) {
          const sequence = Number(change.sequence);
          if (sequence <= transactionCursor) continue;
          if (sequence !== transactionCursor + 1) {
            throw new Error(
              `ROOM_CHAT_SEQUENCE_GAP:${transactionCursor + 1}:${sequence}`,
            );
          }
          await applyChange(db, userId, roomId, change);
          transactionCursor = sequence;
          pageApplied.push(change);
        }
        await db.runAsync(
          `INSERT INTO room_chat_local_state(account_id,room_id,last_sequence,bootstrapped,updated_at)
           VALUES(?,?,?,1,CURRENT_TIMESTAMP)
           ON CONFLICT(account_id,room_id) DO UPDATE SET
             last_sequence=excluded.last_sequence,bootstrapped=1,updated_at=CURRENT_TIMESTAMP`,
          [userId, roomId, transactionCursor],
        );
        cursor = transactionCursor;
      });
    } catch (error) {
      if (
        error instanceof Error &&
        error.message.startsWith("ROOM_CHAT_SEQUENCE_GAP:")
      ) {
        await recoverRoomChatFromServer(userId, roomId, bootstrapLimit);
        return {
          applied,
          sequence: await readRoomChatSequence(userId, roomId),
          changes: committed,
          recovered: true,
        };
      }
      throw error;
    }
    committed.push(...pageApplied);
    applied += pageApplied.length;
  }
  throw new Error(
    "ROOM_CHAT_SYNC_BACKLOG_LIMIT: resume from the saved sequence",
  );
}

/** Coalesce simultaneous Realtime/focus sync requests for the same account/room. */
export function syncRoomChatChanges(
  userId: string,
  roomId: string,
  bootstrapLimit = 300,
): Promise<{
  applied: number;
  sequence: number;
  changes: RoomChatChange[];
  recovered: boolean;
}> {
  const key = `${userId}:${roomId}`;
  const active = syncPromises.get(key);
  if (active) return active;
  const pending = syncRoomChatChangesInternal(
    userId,
    roomId,
    bootstrapLimit,
  ).finally(() => {
    if (syncPromises.get(key) === pending) syncPromises.delete(key);
  });
  syncPromises.set(key, pending);
  return pending;
}

/** Compatibility migration from the previous generic offline_records room namespace. */
export async function migrateLegacyRoomChatMessages(
  userId: string,
  roomId: string,
): Promise<number> {
  const namespace = `room_messages:${roomId}`;
  const legacy = await getCachedRecords<JsonRow>(userId, namespace, 1000);
  if (!legacy.length) return 0;
  const db = await dbFor(userId);
  let migrated = 0;
  await withSerializedTransaction(db, async () => {
    for (const item of legacy) {
      const message = item.data;
      if (!rowId(message) || isViewOnce(message)) continue;
      await db.runAsync(
        `INSERT OR IGNORE INTO room_chat_local_messages(account_id,room_id,message_id,row_json,created_at,deleted)
         VALUES(?,?,?,?,?,0)`,
        [
          userId,
          roomId,
          rowId(message),
          JSON.stringify(message),
          rowCreatedAt(message),
        ],
      );
      migrated += 1;
    }
  });
  for (const item of legacy)
    await removeCachedRecord(userId, namespace, item.recordId);
  return migrated;
}

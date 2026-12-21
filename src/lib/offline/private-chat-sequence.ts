import type { SQLiteDatabase } from "expo-sqlite";
import { openOfflineDatabase } from "@/lib/offline/database";
import { supabase } from "@/lib/supabase";
import {
  getCachedRecords,
  removeCachedRecord,
} from "@/lib/offline/cache-manager";
import { removeStoredMedia } from "@/lib/offline/media-storage";

type JsonRow = Record<string, any>;
export type PrivateChatChange = {
  sequence: number;
  change_type: string;
  entity_type: string;
  entity_id: string;
  payload: JsonRow;
  created_at: string;
};

const PAGE_SIZE = 200;
const initializedDatabaseHandles = new WeakSet<object>();
const databaseInitializationPromises = new WeakMap<object, Promise<void>>();
const privateChatTransactionTails = new WeakMap<object, Promise<void>>();
type ChangeRow = PrivateChatChange;

/**
 * expo-sqlite's withTransactionAsync uses the shared connection. Two callers
 * starting transactions concurrently on that handle can produce
 * "cannot start a transaction within a transaction". Queue every private-chat
 * transaction per database handle, without creating a second DB connection
 * (which would not inherit the account's SQLCipher key).
 */
async function withSerializedPrivateChatTransaction(
  db: SQLiteDatabase,
  operation: () => Promise<void>,
): Promise<void> {
  const key = db as object;
  const previous = privateChatTransactionTails.get(key) ?? Promise.resolve();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const tail = previous.catch(() => undefined).then(() => gate);
  privateChatTransactionTails.set(key, tail);

  await previous.catch(() => undefined);
  try {
    await db.withTransactionAsync(operation);
  } finally {
    release();
    if (privateChatTransactionTails.get(key) === tail) {
      privateChatTransactionTails.delete(key);
    }
  }
}

async function dbFor(userId: string): Promise<SQLiteDatabase> {
  const db = await openOfflineDatabase(userId);
  const key = db as object;
  if (initializedDatabaseHandles.has(key)) return db;
  const pendingInitialization = databaseInitializationPromises.get(key);
  if (pendingInitialization) {
    await pendingInitialization;
    return db;
  }
  const initialization = (async () => {
    // Ask SQLite to overwrite freed cell content when rows are deleted or wiped.
    // The database is already SQLCipher-encrypted; this adds local page hygiene.
    await db.execAsync("PRAGMA secure_delete = ON;");
    await db.execAsync(`
      CREATE TABLE IF NOT EXISTS private_chat_local_messages (
        account_id TEXT NOT NULL,
        chat_id TEXT NOT NULL,
        message_id TEXT NOT NULL,
        row_json TEXT NOT NULL,
        created_at TEXT,
        expires_at TEXT,
        deleted INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY(account_id, chat_id, message_id)
      );
      CREATE INDEX IF NOT EXISTS private_chat_local_messages_order
        ON private_chat_local_messages(account_id, chat_id, created_at, message_id);
      CREATE TABLE IF NOT EXISTS private_chat_local_activities (
        account_id TEXT NOT NULL,
        chat_id TEXT NOT NULL,
        activity_id TEXT NOT NULL,
        sequence INTEGER NOT NULL,
        created_at TEXT NOT NULL,
        row_json TEXT NOT NULL,
        PRIMARY KEY(account_id, chat_id, activity_id)
      );
      CREATE INDEX IF NOT EXISTS private_chat_local_activities_order
        ON private_chat_local_activities(account_id, chat_id, created_at, sequence);
      CREATE TABLE IF NOT EXISTS private_chat_local_receipts (
        account_id TEXT NOT NULL,
        chat_id TEXT NOT NULL,
        message_id TEXT NOT NULL,
        delivered_at TEXT,
        read_at TEXT,
        PRIMARY KEY(account_id, chat_id, message_id)
      );
      CREATE TABLE IF NOT EXISTS private_chat_local_reactions (
        account_id TEXT NOT NULL,
        chat_id TEXT NOT NULL,
        reaction_id TEXT NOT NULL,
        message_id TEXT NOT NULL,
        row_json TEXT NOT NULL,
        deleted INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY(account_id, chat_id, reaction_id)
      );
      CREATE INDEX IF NOT EXISTS private_chat_local_reactions_message
        ON private_chat_local_reactions(account_id, chat_id, message_id);
      CREATE TABLE IF NOT EXISTS private_chat_local_state (
        account_id TEXT NOT NULL,
        chat_id TEXT NOT NULL,
        last_sequence INTEGER NOT NULL DEFAULT 0,
        bootstrapped INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY(account_id, chat_id)
      );
      CREATE TABLE IF NOT EXISTS private_chat_local_preferences (
        account_id TEXT NOT NULL,
        chat_id TEXT NOT NULL,
        preference_key TEXT NOT NULL,
        value_json TEXT NOT NULL,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY(account_id, chat_id, preference_key)
      );
    `);

    // Existing encrypted chat databases predate expiry support. Add the nullable
    // field in place; do not rename, recreate, or reset the account database.
    const messageColumns = await db.getAllAsync<{ name: string }>(
      "PRAGMA table_info(private_chat_local_messages)",
    );
    if (!messageColumns.some((column) => column.name === "expires_at")) {
      await db.execAsync(
        "ALTER TABLE private_chat_local_messages ADD COLUMN expires_at TEXT",
      );
    }
  })();
  databaseInitializationPromises.set(key, initialization);
  try {
    await initialization;
    initializedDatabaseHandles.add(key);
    return db;
  } catch (error) {
    if (databaseInitializationPromises.get(key) === initialization) {
      databaseInitializationPromises.delete(key);
    }
    throw error;
  }
}

async function purgeExpiredLocalMessages(
  db: SQLiteDatabase,
  userId: string,
  chatId: string,
): Promise<string[]> {
  const expired = await db.getAllAsync<{ message_id: string }>(
    `SELECT message_id FROM private_chat_local_messages
     WHERE account_id=? AND chat_id=? AND deleted=0
       AND expires_at IS NOT NULL AND julianday(expires_at) <= julianday('now')`,
    [userId, chatId],
  );
  if (!expired.length) return [];

  await withSerializedPrivateChatTransaction(db, async () => {
    for (const item of expired) {
      // Wipe the message body and metadata from the durable row as well as
      // marking its tombstone. A deleted flag alone would leave expired text
      // recoverable from the local database file.
      await db.runAsync(
        `UPDATE private_chat_local_messages
         SET row_json=?, expires_at=NULL, deleted=1
         WHERE account_id=? AND chat_id=? AND message_id=?`,
        [
          JSON.stringify({
            id: item.message_id,
            chat_id: chatId,
            deleted: true,
            expired: true,
          }),
          userId,
          chatId,
          item.message_id,
        ],
      );
      await db.runAsync(
        `DELETE FROM private_chat_local_receipts
         WHERE account_id=? AND chat_id=? AND message_id=?`,
        [userId, chatId, item.message_id],
      );
      await db.runAsync(
        `DELETE FROM private_chat_local_reactions
         WHERE account_id=? AND chat_id=? AND message_id=?`,
        [userId, chatId, item.message_id],
      );
    }
  });

  // Remove encrypted media-cache entries even for expired messages that were
  // not part of the currently rendered message page.
  await Promise.all(
    expired.map((item) =>
      removeStoredMedia(userId, `private:${chatId}:${item.message_id}`).catch(
        () => undefined,
      ),
    ),
  );
  return expired.map((item) => item.message_id);
}

function activityToLocalMessage(
  chatId: string,
  activity: JsonRow,
): JsonRow | null {
  const sequence = Number(activity?.sequence ?? 0);
  if (!Number.isFinite(sequence) || sequence <= 0) return null;
  const payload =
    activity.payload && typeof activity.payload === "object"
      ? activity.payload
      : {};
  const createdAt = String(
    activity.created_at ?? payload.changed_at ?? new Date().toISOString(),
  );
  return {
    id: `system-activity-${sequence}`,
    chat_id: chatId,
    sender_id: String(payload.actor_id ?? ""),
    message_type: "system_activity",
    message_body: null,
    media_url: null,
    created_at: createdAt,
    delivered_at: createdAt,
    read_at: createdAt,
    view_once: false,
    system_activity: {
      ...payload,
      sequence,
      change_type: activity.change_type ?? "disappearing_messages.updated",
    },
  };
}

export async function savePrivateChatLocalActivity(
  userId: string,
  chatId: string,
  activity: JsonRow,
): Promise<void> {
  const db = await dbFor(userId);
  const localActivity = activityToLocalMessage(chatId, activity);
  if (!localActivity) return;
  const sequence = Number(activity.sequence);
  await db.runAsync(
    `INSERT OR REPLACE INTO private_chat_local_activities
     (account_id,chat_id,activity_id,sequence,created_at,row_json)
     VALUES(?,?,?,?,?,?)`,
    [
      userId,
      chatId,
      `system-activity-${sequence}`,
      sequence,
      String(localActivity.created_at),
      JSON.stringify(localActivity),
    ],
  );
}

export async function readPrivateChatLocalMessages(
  userId: string,
  chatId: string,
  limit = 300,
): Promise<JsonRow[]> {
  const db = await dbFor(userId);
  await purgeExpiredLocalMessages(db, userId, chatId);
  const rows = await db.getAllAsync<{
    row_json: string;
    receipt_message_id: string | null;
    receipt_delivered_at: string | null;
    receipt_read_at: string | null;
  }>(
    `SELECT m.row_json, r.message_id AS receipt_message_id,
            r.delivered_at AS receipt_delivered_at, r.read_at AS receipt_read_at
     FROM private_chat_local_messages m
     LEFT JOIN private_chat_local_receipts r
       ON r.account_id=m.account_id AND r.chat_id=m.chat_id AND r.message_id=m.message_id
     WHERE m.account_id=? AND m.chat_id=? AND m.deleted=0
       AND (m.expires_at IS NULL OR julianday(m.expires_at) > julianday('now'))
     ORDER BY m.created_at DESC, m.message_id DESC LIMIT ?`,
    [userId, chatId, Math.max(1, Math.min(limit, 1000))],
  );
  const messages = rows.reverse().map((stored) => {
    const row = JSON.parse(stored.row_json) as JsonRow;
    if (stored.receipt_message_id) {
      row.delivered_at = stored.receipt_delivered_at;
      row.read_at = stored.receipt_read_at;
    }
    return row;
  });
  const activityRows = await db.getAllAsync<{ row_json: string }>(
    `SELECT row_json FROM private_chat_local_activities
     WHERE account_id=? AND chat_id=? ORDER BY created_at ASC, sequence ASC`,
    [userId, chatId],
  );
  const activities = activityRows.map(
    (item) => JSON.parse(item.row_json) as JsonRow,
  );
  return [...messages, ...activities].sort(
    (a, b) =>
      String(a.created_at ?? "").localeCompare(String(b.created_at ?? "")) ||
      String(a.id ?? "").localeCompare(String(b.id ?? "")),
  );
}

export async function purgeExpiredPrivateChatLocalMessages(
  userId: string,
  chatId: string,
): Promise<string[]> {
  const db = await dbFor(userId);
  return purgeExpiredLocalMessages(db, userId, chatId);
}

export async function readPrivateChatLocalMessage(
  userId: string,
  chatId: string,
  messageId: string,
): Promise<{ row: JsonRow | null; deleted: boolean }> {
  const db = await dbFor(userId);
  await purgeExpiredLocalMessages(db, userId, chatId);
  const record = await db.getFirstAsync<{
    row_json: string;
    deleted: number;
    receipt_message_id: string | null;
    receipt_delivered_at: string | null;
    receipt_read_at: string | null;
  }>(
    `SELECT m.row_json,m.deleted,r.message_id AS receipt_message_id,
            r.delivered_at AS receipt_delivered_at,r.read_at AS receipt_read_at
     FROM private_chat_local_messages m
     LEFT JOIN private_chat_local_receipts r
       ON r.account_id=m.account_id AND r.chat_id=m.chat_id AND r.message_id=m.message_id
     WHERE m.account_id=? AND m.chat_id=? AND m.message_id=?`,
    [userId, chatId, messageId],
  );
  if (!record) return { row: null, deleted: false };
  const row = JSON.parse(record.row_json) as JsonRow;
  if (record.receipt_message_id) {
    row.delivered_at = record.receipt_delivered_at;
    row.read_at = record.receipt_read_at;
  }
  return { row, deleted: record.deleted === 1 };
}

function toStoredPrivateMessage(
  chatId: string,
  message: any,
): { row: JsonRow; deleted: boolean } | null {
  if (!message?.id || message.view_once === true || message.viewOnce === true)
    return null;
  // `meta.deleted` is the app's user-visible "This message was deleted"
  // placeholder. Only a server hard-delete/tombstone sets the SQL deleted flag.
  const deleted = message.deleted === true;
  const row = deleted
    ? { id: String(message.id), chat_id: chatId, deleted: true }
    : {
        id: String(message.id),
        chat_id: chatId,
        sender_id: message.sender_id,
        message_type: message.message_type,
        message_body: message.message_body ?? message.rawBody ?? null,
        media_url: message.media_url ?? null,
        created_at: message.created_at ?? null,
        expires_at: message.expires_at ?? null,
        delivered_at: message.delivered_at ?? null,
        read_at: message.read_at ?? null,
        view_once: false,
        optimistic: Boolean(message.optimistic),
        deliveryStatus: message.deliveryStatus,
        deliveryError: message.deliveryError ?? null,
        media_size_bytes:
          message.media_size_bytes ?? message.mediaSizeBytes ?? null,
        local_meta: message.meta ?? null,
      };
  return { row, deleted };
}

/** Persist one ordinary message/optimistic draft as an individual row. */
export async function savePrivateChatLocalMessage(
  userId: string,
  chatId: string,
  message: any,
): Promise<void> {
  const stored = toStoredPrivateMessage(chatId, message);
  if (!stored) return;
  const { row, deleted } = stored;
  const db = await dbFor(userId);
  await withSerializedPrivateChatTransaction(db, async () => {
    await db.runAsync(
      `INSERT INTO private_chat_local_messages(account_id,chat_id,message_id,row_json,created_at,expires_at,deleted)
       VALUES(?,?,?,?,?,?,?)
       ON CONFLICT(account_id,chat_id,message_id) DO UPDATE SET
         row_json=excluded.row_json,created_at=excluded.created_at,
         expires_at=excluded.expires_at,deleted=excluded.deleted`,
      [
        userId,
        chatId,
        String(message.id),
        JSON.stringify(row),
        message.created_at ?? null,
        message.expires_at ?? null,
        deleted ? 1 : 0,
      ],
    );
    if (!deleted) {
      await db.runAsync(
        `INSERT INTO private_chat_local_receipts(account_id,chat_id,message_id,delivered_at,read_at)
         VALUES(?,?,?,?,?)
         ON CONFLICT(account_id,chat_id,message_id) DO UPDATE SET
           delivered_at=excluded.delivered_at,read_at=excluded.read_at`,
        [
          userId,
          chatId,
          String(message.id),
          message.delivered_at ?? null,
          message.read_at ?? null,
        ],
      );
    }
  });
}

/**
 * One-time upgrade from the previous generic offline_records namespace into
 * the dedicated private-chat tables. It preserves queued drafts, skips View
 * Once records, and removes the old rows only after the SQLite transaction
 * has committed successfully.
 */
export async function migrateLegacyPrivateChatMessages(
  userId: string,
  chatId: string,
): Promise<number> {
  const namespace = `private_messages:${chatId}`;
  const legacy = await getCachedRecords<JsonRow>(userId, namespace, 1000);
  if (!legacy.length) return 0;
  const db = await dbFor(userId);

  // Once the dedicated chat store has completed its authoritative bootstrap,
  // never import stale compatibility rows again (for example, after an
  // interrupted cleanup of the old generic offline_records namespace).
  const localState = await db.getFirstAsync<{ bootstrapped: number }>(
    `SELECT bootstrapped FROM private_chat_local_state WHERE account_id=? AND chat_id=?`,
    [userId, chatId],
  );
  if (localState?.bootstrapped === 1) {
    for (const record of legacy) {
      await removeCachedRecord(userId, namespace, record.recordId);
    }
    return 0;
  }

  let migrated = 0;

  await withSerializedPrivateChatTransaction(db, async () => {
    for (const record of legacy) {
      const message = record.data;
      const stored = toStoredPrivateMessage(chatId, message);
      if (stored) {
        const { row, deleted } = stored;
        await db.runAsync(
          `INSERT OR IGNORE INTO private_chat_local_messages
           (account_id,chat_id,message_id,row_json,created_at,expires_at,deleted)
           VALUES(?,?,?,?,?,?,?)`,
          [
            userId,
            chatId,
            String(message.id),
            JSON.stringify(row),
            message.created_at ?? null,
            message.expires_at ?? null,
            deleted ? 1 : 0,
          ],
        );
        if (!deleted) {
          await db.runAsync(
            `INSERT OR IGNORE INTO private_chat_local_receipts
             (account_id,chat_id,message_id,delivered_at,read_at)
             VALUES(?,?,?,?,?)`,
            [
              userId,
              chatId,
              String(message.id),
              message.delivered_at ?? null,
              message.read_at ?? null,
            ],
          );
        }
        const existingReaction = await db.getFirstAsync<{ total: number }>(
          `SELECT COUNT(*) AS total FROM private_chat_local_reactions
           WHERE account_id=? AND chat_id=? AND message_id=? AND deleted=0`,
          [userId, chatId, String(message.id)],
        );
        const reactionMap = existingReaction?.total
          ? null
          : message.meta?.reactions;
        if (reactionMap && typeof reactionMap === "object") {
          for (const [emoji, users] of Object.entries(reactionMap)) {
            if (!Array.isArray(users)) continue;
            for (const rawUserId of users) {
              const reactionUserId = String(rawUserId || "");
              if (!reactionUserId) continue;
              const reactionId = `${message.id}:${reactionUserId}`;
              const reaction = {
                id: reactionId,
                chat_id: chatId,
                message_id: String(message.id),
                user_id: reactionUserId,
                emoji,
              };
              await db.runAsync(
                `INSERT OR IGNORE INTO private_chat_local_reactions
                 (account_id,chat_id,reaction_id,message_id,row_json,deleted)
                 VALUES(?,?,?,?,?,0)`,
                [
                  userId,
                  chatId,
                  reactionId,
                  String(message.id),
                  JSON.stringify(reaction),
                ],
              );
            }
          }
        }
        migrated += 1;
      }
    }
  });

  // The dedicated rows are now committed. Remove the legacy duplicate records.
  for (const record of legacy) {
    await removeCachedRecord(userId, namespace, record.recordId);
  }
  return migrated;
}

export async function readPrivateChatLocalReactionsForMessage(
  userId: string,
  chatId: string,
  messageId: string,
): Promise<JsonRow[]> {
  const db = await dbFor(userId);
  const rows = await db.getAllAsync<{ row_json: string }>(
    `SELECT row_json FROM private_chat_local_reactions
     WHERE account_id=? AND chat_id=? AND message_id=? AND deleted=0`,
    [userId, chatId, messageId],
  );
  return rows.map((row) => JSON.parse(row.row_json) as JsonRow);
}

/** Replace only one message's reaction records, never the whole conversation. */
export async function replacePrivateChatLocalReactionsForMessage(
  userId: string,
  chatId: string,
  messageId: string,
  reactions: Array<{ user_id: string; emoji: string; id?: string }>,
): Promise<void> {
  const db = await dbFor(userId);
  await withSerializedPrivateChatTransaction(db, async () => {
    await db.runAsync(
      `DELETE FROM private_chat_local_reactions
       WHERE account_id=? AND chat_id=? AND message_id=?`,
      [userId, chatId, messageId],
    );
    for (const reaction of reactions) {
      if (!reaction.user_id || !reaction.emoji) continue;
      const id = `${messageId}:${reaction.user_id}`;
      const row = {
        id,
        chat_id: chatId,
        message_id: messageId,
        user_id: reaction.user_id,
        emoji: reaction.emoji,
      };
      await db.runAsync(
        `INSERT OR REPLACE INTO private_chat_local_reactions
         (account_id,chat_id,reaction_id,message_id,row_json,deleted)
         VALUES(?,?,?,?,?,0)`,
        [userId, chatId, id, messageId, JSON.stringify(row)],
      );
    }
  });
}

export async function readPrivateChatLocalMessagesBefore(
  userId: string,
  chatId: string,
  beforeCreatedAt: string,
  beforeMessageId: string,
  limit = 100,
): Promise<JsonRow[]> {
  const db = await dbFor(userId);
  await purgeExpiredLocalMessages(db, userId, chatId);
  const rows = await db.getAllAsync<{
    row_json: string;
    receipt_message_id: string | null;
    receipt_delivered_at: string | null;
    receipt_read_at: string | null;
  }>(
    `SELECT m.row_json,r.message_id AS receipt_message_id,
            r.delivered_at AS receipt_delivered_at,r.read_at AS receipt_read_at
     FROM private_chat_local_messages m
     LEFT JOIN private_chat_local_receipts r
       ON r.account_id=m.account_id AND r.chat_id=m.chat_id AND r.message_id=m.message_id
     WHERE m.account_id=? AND m.chat_id=? AND m.deleted=0
       AND (m.expires_at IS NULL OR julianday(m.expires_at) > julianday('now'))
       AND (m.created_at < ? OR (m.created_at = ? AND m.message_id < ?))
     ORDER BY m.created_at DESC,m.message_id DESC LIMIT ?`,
    [
      userId,
      chatId,
      beforeCreatedAt,
      beforeCreatedAt,
      beforeMessageId,
      Math.max(1, Math.min(limit, 200)),
    ],
  );
  return rows.reverse().map((stored) => {
    const row = JSON.parse(stored.row_json) as JsonRow;
    if (stored.receipt_message_id) {
      row.delivered_at = stored.receipt_delivered_at;
      row.read_at = stored.receipt_read_at;
    }
    return row;
  });
}

/** Insert an explicitly requested older page without moving the sync cursor. */
export async function savePrivateChatHistoryPage(
  userId: string,
  chatId: string,
  messages: JsonRow[],
  reactions: JsonRow[] = [],
): Promise<void> {
  const db = await dbFor(userId);
  await withSerializedPrivateChatTransaction(db, async () => {
    const durableMessageIds: string[] = [];
    for (const message of messages) {
      if (!message?.id || message.view_once === true) continue;
      const messageId = String(message.id);
      durableMessageIds.push(messageId);
      // An older page is a fresh server read, so it may replace a migrated
      // legacy row. It never advances or modifies the ordered sync checkpoint.
      await db.runAsync(
        `INSERT INTO private_chat_local_messages
         (account_id,chat_id,message_id,row_json,created_at,expires_at,deleted)
         VALUES(?,?,?,?,?,?,0)
         ON CONFLICT(account_id,chat_id,message_id) DO UPDATE SET
           row_json=excluded.row_json,created_at=excluded.created_at,
           expires_at=excluded.expires_at,deleted=0`,
        [
          userId,
          chatId,
          messageId,
          JSON.stringify(message),
          message.created_at ?? null,
          message.expires_at ?? null,
        ],
      );
      await db.runAsync(
        `INSERT INTO private_chat_local_receipts(account_id,chat_id,message_id,delivered_at,read_at)
         VALUES(?,?,?,?,?)
         ON CONFLICT(account_id,chat_id,message_id) DO UPDATE SET
           delivered_at=excluded.delivered_at,read_at=excluded.read_at`,
        [
          userId,
          chatId,
          messageId,
          message.delivered_at ?? null,
          message.read_at ?? null,
        ],
      );
    }
    for (const messageId of durableMessageIds) {
      await db.runAsync(
        `DELETE FROM private_chat_local_reactions WHERE account_id=? AND chat_id=? AND message_id=?`,
        [userId, chatId, messageId],
      );
    }
    for (const reaction of reactions) {
      if (!reaction?.id || !reaction?.message_id) continue;
      await db.runAsync(
        `INSERT OR REPLACE INTO private_chat_local_reactions
         (account_id,chat_id,reaction_id,message_id,row_json,deleted)
         VALUES(?,?,?,?,?,0)`,
        [
          userId,
          chatId,
          String(reaction.id),
          String(reaction.message_id),
          JSON.stringify(reaction),
        ],
      );
    }
  });
}

export async function readPrivateChatLocalReactionsForMessages(
  userId: string,
  chatId: string,
  messageIds: string[],
): Promise<JsonRow[]> {
  if (!messageIds.length) return [];
  const db = await dbFor(userId);
  const placeholders = messageIds.map(() => "?").join(",");
  const rows = await db.getAllAsync<{ row_json: string }>(
    `SELECT row_json FROM private_chat_local_reactions
     WHERE account_id=? AND chat_id=? AND deleted=0 AND message_id IN (${placeholders})`,
    [userId, chatId, ...messageIds],
  );
  return rows.map((row) => JSON.parse(row.row_json) as JsonRow);
}

export async function readPrivateChatSequence(
  userId: string,
  chatId: string,
): Promise<number> {
  const db = await dbFor(userId);
  const row = await db.getFirstAsync<{ last_sequence: number }>(
    `SELECT last_sequence FROM private_chat_local_state WHERE account_id=? AND chat_id=?`,
    [userId, chatId],
  );
  return row?.last_sequence ?? 0;
}

/**
 * Used only for a genuinely empty/new local conversation. Caller must fetch
 * the initial history and its server sync position from a consistent bootstrap
 * operation before calling this. Never use it to overwrite a bootstrapped chat.
 */
export async function installPrivateChatBootstrap(
  userId: string,
  chatId: string,
  messages: JsonRow[],
  sequence: number,
  reactions: JsonRow[] = [],
  forceReplace = false,
  activities?: JsonRow[],
): Promise<void> {
  const db = await dbFor(userId);
  await withSerializedPrivateChatTransaction(db, async () => {
    const state = await db.getFirstAsync<{ bootstrapped: number }>(
      `SELECT bootstrapped FROM private_chat_local_state WHERE account_id=? AND chat_id=?`,
      [userId, chatId],
    );
    if (state?.bootstrapped && !forceReplace) return;
    if (forceReplace) {
      // Rebase only the bootstrap window. Keep older locally paged history so
      // sequence-gap recovery never discards messages the user already saved.
      const snapshot = messages
        .filter((message) => message?.id && message.view_once !== true)
        .slice()
        .sort(
          (a, b) =>
            String(a.created_at ?? "").localeCompare(
              String(b.created_at ?? ""),
            ) || String(a.id).localeCompare(String(b.id)),
        );
      const oldest = snapshot[0] ?? null;
      const existing = await db.getAllAsync<{
        message_id: string;
        created_at: string | null;
        row_json: string;
      }>(
        `SELECT message_id,created_at,row_json FROM private_chat_local_messages WHERE account_id=? AND chat_id=?`,
        [userId, chatId],
      );
      const replacedWindowIds: string[] = [];
      const snapshotIds = new Set(
        snapshot.map((message) => String(message.id)),
      );
      for (const row of existing) {
        const inWindow =
          !oldest ||
          String(row.created_at ?? "") > String(oldest.created_at ?? "") ||
          (String(row.created_at ?? "") === String(oldest.created_at ?? "") &&
            row.message_id >= String(oldest.id));
        if (!inWindow) continue;
        let stored: JsonRow = {};
        try {
          stored = JSON.parse(row.row_json) as JsonRow;
        } catch {
          /* malformed row is tombstoned below */
        }
        const pending =
          Boolean(stored.optimistic) ||
          stored.deliveryStatus === "queued" ||
          stored.deliveryStatus === "sending" ||
          stored.deliveryStatus === "failed" ||
          Boolean(stored.local_meta?.deleted);
        if (!snapshotIds.has(row.message_id) && !pending) {
          replacedWindowIds.push(row.message_id);
          await db.runAsync(
            `UPDATE private_chat_local_messages
             SET row_json=?, expires_at=NULL, deleted=1
             WHERE account_id=? AND chat_id=? AND message_id=?`,
            [
              JSON.stringify({
                id: row.message_id,
                chat_id: chatId,
                deleted: true,
              }),
              userId,
              chatId,
              row.message_id,
            ],
          );
        }
      }
      for (const messageId of replacedWindowIds) {
        await db.runAsync(
          `DELETE FROM private_chat_local_reactions WHERE account_id=? AND chat_id=? AND message_id=?`,
          [userId, chatId, messageId],
        );
      }
    }
    if (!forceReplace && !state?.bootstrapped) {
      // Reconcile the latest bootstrap window with the server without throwing
      // away older history that was already present in the previous encrypted
      // offline store. Only stale records inside the authoritative latest
      // window are tombstoned; records older than that window remain available
      // for local-first history pagination.
      const orderedSnapshot = messages
        .filter((message) => message?.id && message.view_once !== true)
        .slice()
        .sort(
          (a, b) =>
            String(a.created_at ?? "").localeCompare(
              String(b.created_at ?? ""),
            ) || String(a.id).localeCompare(String(b.id)),
        );
      const oldestSnapshot = orderedSnapshot[0] ?? null;
      const snapshotCoversAllServerHistory = orderedSnapshot.length < 300;
      const snapshotIds = new Set(
        orderedSnapshot.map((message) => String(message.id)),
      );
      const localRows = await db.getAllAsync<{
        message_id: string;
        created_at: string | null;
        row_json: string;
      }>(
        `SELECT message_id,created_at,row_json FROM private_chat_local_messages WHERE account_id=? AND chat_id=?`,
        [userId, chatId],
      );
      for (const local of localRows) {
        let stored: JsonRow = {};
        try {
          stored = JSON.parse(local.row_json) as JsonRow;
        } catch {
          /* malformed old row is treated as stale */
        }
        const pending =
          Boolean(stored.optimistic) ||
          stored.deliveryStatus === "queued" ||
          stored.deliveryStatus === "sending" ||
          stored.deliveryStatus === "failed" ||
          Boolean(stored.local_meta?.deleted);
        if (pending || snapshotIds.has(local.message_id)) continue;
        const isWithinLatestWindow =
          snapshotCoversAllServerHistory ||
          !oldestSnapshot ||
          String(local.created_at ?? "") >
            String(oldestSnapshot.created_at ?? "") ||
          (String(local.created_at ?? "") ===
            String(oldestSnapshot.created_at ?? "") &&
            local.message_id >= String(oldestSnapshot.id));
        if (!isWithinLatestWindow) continue;
        await db.runAsync(
          `UPDATE private_chat_local_messages
           SET row_json=?, expires_at=NULL, deleted=1
           WHERE account_id=? AND chat_id=? AND message_id=?`,
          [
            JSON.stringify({
              id: local.message_id,
              chat_id: chatId,
              deleted: true,
            }),
            userId,
            chatId,
            local.message_id,
          ],
        );
        await db.runAsync(
          `DELETE FROM private_chat_local_receipts WHERE account_id=? AND chat_id=? AND message_id=?`,
          [userId, chatId, local.message_id],
        );
        await db.runAsync(
          `DELETE FROM private_chat_local_reactions WHERE account_id=? AND chat_id=? AND message_id=?`,
          [userId, chatId, local.message_id],
        );
      }
    }
    for (const message of messages) {
      if (!message?.id || message.view_once) continue;
      await db.runAsync(
        `INSERT OR REPLACE INTO private_chat_local_messages
         (account_id,chat_id,message_id,row_json,created_at,expires_at,deleted)
         VALUES (?,?,?,?,?,?,0)`,
        [
          userId,
          chatId,
          String(message.id),
          JSON.stringify(message),
          message.created_at ?? null,
          message.expires_at ?? null,
        ],
      );
    }
    for (const message of messages) {
      if (!message?.id || message.view_once) continue;
      await db.runAsync(
        `INSERT OR REPLACE INTO private_chat_local_receipts
         (account_id,chat_id,message_id,delivered_at,read_at)
         VALUES(?,?,?,?,?)`,
        [
          userId,
          chatId,
          String(message.id),
          message.delivered_at ?? null,
          message.read_at ?? null,
        ],
      );
    }
    for (const message of messages) {
      if (!message?.id || message.view_once === true) continue;
      await db.runAsync(
        `DELETE FROM private_chat_local_reactions WHERE account_id=? AND chat_id=? AND message_id=?`,
        [userId, chatId, String(message.id)],
      );
    }
    for (const reaction of reactions) {
      if (!reaction?.id || !reaction?.message_id) continue;
      await db.runAsync(
        `INSERT OR REPLACE INTO private_chat_local_reactions
         (account_id,chat_id,reaction_id,message_id,row_json,deleted)
         VALUES(?,?,?,?,?,0)`,
        [
          userId,
          chatId,
          String(reaction.id),
          String(reaction.message_id),
          JSON.stringify(reaction),
        ],
      );
    }
    if (Array.isArray(activities)) {
      if (forceReplace) {
        await db.runAsync(
          `DELETE FROM private_chat_local_activities WHERE account_id=? AND chat_id=?`,
          [userId, chatId],
        );
      }
      for (const activity of activities) {
        const localActivity = activityToLocalMessage(chatId, activity);
        if (!localActivity) continue;
        const sequenceValue = Number(activity.sequence);
        await db.runAsync(
          `INSERT OR REPLACE INTO private_chat_local_activities
           (account_id,chat_id,activity_id,sequence,created_at,row_json)
           VALUES(?,?,?,?,?,?)`,
          [
            userId,
            chatId,
            `system-activity-${sequenceValue}`,
            sequenceValue,
            String(localActivity.created_at),
            JSON.stringify(localActivity),
          ],
        );
      }
    }
    await db.runAsync(
      `INSERT INTO private_chat_local_state(account_id,chat_id,last_sequence,bootstrapped,updated_at)
       VALUES(?,?,?,1,CURRENT_TIMESTAMP)
       ON CONFLICT(account_id,chat_id) DO UPDATE SET
         last_sequence=excluded.last_sequence, bootstrapped=1, updated_at=CURRENT_TIMESTAMP`,
      [userId, chatId, sequence],
    );
  });
}

async function applyChange(
  db: SQLiteDatabase,
  userId: string,
  chatId: string,
  change: ChangeRow,
): Promise<void> {
  const p = change.payload ?? {};
  if (
    change.entity_type === "chat_setting" &&
    change.change_type === "disappearing_messages.updated"
  ) {
    const localActivity = activityToLocalMessage(
      chatId,
      change as unknown as JsonRow,
    );
    if (localActivity) {
      await db.runAsync(
        `INSERT OR REPLACE INTO private_chat_local_activities
         (account_id,chat_id,activity_id,sequence,created_at,row_json)
         VALUES(?,?,?,?,?,?)`,
        [
          userId,
          chatId,
          `system-activity-${change.sequence}`,
          Number(change.sequence),
          String(localActivity.created_at),
          JSON.stringify(localActivity),
        ],
      );
    }
    const nextSetting = {
      is_overridden: Boolean(p.is_overridden),
      duration_seconds:
        p.duration_seconds == null ? null : Number(p.duration_seconds),
      changed_by: p.actor_id ?? null,
      updated_at: p.changed_at ?? change.created_at ?? null,
    };
    await db.runAsync(
      `INSERT INTO private_chat_local_preferences
       (account_id,chat_id,preference_key,value_json,updated_at)
       VALUES(?,?, 'disappearing_messages_setting', ?, CURRENT_TIMESTAMP)
       ON CONFLICT(account_id,chat_id,preference_key) DO UPDATE SET
         value_json=excluded.value_json,updated_at=CURRENT_TIMESTAMP`,
      [userId, chatId, JSON.stringify(nextSetting)],
    );
    return;
  }

  if (change.entity_type === "message") {
    const id = String(change.entity_id || p.id || "");
    if (!id)
      throw new Error(`Message change ${change.sequence} has no message ID`);
    if (
      change.change_type === "receipt.delivered" ||
      change.change_type === "receipt.read"
    ) {
      // Receipt changes can concern messages older than the pages stored on
      // this device. Persist their receipt independently without creating a
      // partial/ghost message row; a later history page will join the receipt.
      await db.runAsync(
        `INSERT INTO private_chat_local_receipts(account_id,chat_id,message_id,delivered_at,read_at)
         VALUES(?,?,?,?,?)
         ON CONFLICT(account_id,chat_id,message_id) DO UPDATE SET
           delivered_at=COALESCE(excluded.delivered_at,private_chat_local_receipts.delivered_at),
           read_at=COALESCE(excluded.read_at,private_chat_local_receipts.read_at)`,
        [userId, chatId, id, p.delivered_at ?? null, p.read_at ?? null],
      );
      return;
    }
    if (change.change_type === "message.deleted" || p.deleted === true) {
      await db.runAsync(
        `INSERT INTO private_chat_local_messages(account_id,chat_id,message_id,row_json,created_at,expires_at,deleted)
         VALUES(?,?,?,?,?,NULL,1)
         ON CONFLICT(account_id,chat_id,message_id) DO UPDATE SET
           row_json=excluded.row_json,
           expires_at=NULL,
           deleted=1`,
        [
          userId,
          chatId,
          id,
          JSON.stringify({ id, chat_id: chatId, deleted: true }),
          p.created_at ?? null,
        ],
      );
      await db.runAsync(
        `DELETE FROM private_chat_local_reactions WHERE account_id=? AND chat_id=? AND message_id=?`,
        [userId, chatId, id],
      );
      await db.runAsync(
        `DELETE FROM private_chat_local_receipts WHERE account_id=? AND chat_id=? AND message_id=?`,
        [userId, chatId, id],
      );
      return;
    }
    if (p.view_once === true) return;
    const existing = await db.getFirstAsync<{ row_json: string }>(
      `SELECT row_json FROM private_chat_local_messages
       WHERE account_id=? AND chat_id=? AND message_id=?`,
      [userId, chatId, id],
    );
    const old = existing ? JSON.parse(existing.row_json) : {};
    const merged = { ...old, ...p, id, chat_id: chatId };
    delete merged.optimistic;
    delete merged.deliveryStatus;
    delete merged.deliveryError;
    delete merged.local_meta;
    await db.runAsync(
      `INSERT INTO private_chat_local_messages(account_id,chat_id,message_id,row_json,created_at,expires_at,deleted)
       VALUES(?,?,?,?,?,?,0)
       ON CONFLICT(account_id,chat_id,message_id) DO UPDATE SET
         row_json=excluded.row_json, created_at=excluded.created_at,
         expires_at=excluded.expires_at, deleted=0`,
      [
        userId,
        chatId,
        id,
        JSON.stringify(merged),
        merged.created_at ?? null,
        merged.expires_at ?? null,
      ],
    );
    await db.runAsync(
      `INSERT INTO private_chat_local_receipts(account_id,chat_id,message_id,delivered_at,read_at)
       VALUES(?,?,?,?,?)
       ON CONFLICT(account_id,chat_id,message_id) DO UPDATE SET
         delivered_at=excluded.delivered_at,read_at=excluded.read_at`,
      [userId, chatId, id, merged.delivered_at ?? null, merged.read_at ?? null],
    );
    return;
  }

  if (change.entity_type === "reaction") {
    const id = String(change.entity_id || p.id || "");
    if (!id)
      throw new Error(`Reaction change ${change.sequence} has no reaction ID`);
    if (p.message_id && p.user_id) {
      const existingRows = await db.getAllAsync<{
        reaction_id: string;
        row_json: string;
      }>(
        `SELECT reaction_id,row_json FROM private_chat_local_reactions
         WHERE account_id=? AND chat_id=? AND message_id=?`,
        [userId, chatId, String(p.message_id)],
      );
      for (const existingRow of existingRows) {
        let existingReaction: JsonRow = {};
        try {
          existingReaction = JSON.parse(existingRow.row_json) as JsonRow;
        } catch {
          /* ignore malformed legacy row */
        }
        if (String(existingReaction.user_id ?? "") === String(p.user_id)) {
          await db.runAsync(
            `DELETE FROM private_chat_local_reactions
             WHERE account_id=? AND chat_id=? AND reaction_id=?`,
            [userId, chatId, existingRow.reaction_id],
          );
        }
      }
    }
    if (change.change_type === "reaction.deleted" || p.deleted === true) {
      await db.runAsync(
        `INSERT INTO private_chat_local_reactions(account_id,chat_id,reaction_id,message_id,row_json,deleted)
         VALUES(?,?,?,?,?,1)
         ON CONFLICT(account_id,chat_id,reaction_id) DO UPDATE SET deleted=1`,
        [userId, chatId, id, String(p.message_id ?? ""), JSON.stringify(p)],
      );
    } else {
      await db.runAsync(
        `INSERT INTO private_chat_local_reactions(account_id,chat_id,reaction_id,message_id,row_json,deleted)
         VALUES(?,?,?,?,?,0)
         ON CONFLICT(account_id,chat_id,reaction_id) DO UPDATE SET
           message_id=excluded.message_id,row_json=excluded.row_json,deleted=0`,
        [userId, chatId, id, String(p.message_id ?? ""), JSON.stringify(p)],
      );
    }
  }
}

export async function readPrivateChatLocalReactions(
  userId: string,
  chatId: string,
): Promise<JsonRow[]> {
  const db = await dbFor(userId);
  const rows = await db.getAllAsync<{ row_json: string }>(
    `SELECT row_json FROM private_chat_local_reactions
     WHERE account_id=? AND chat_id=? AND deleted=0`,
    [userId, chatId],
  );
  return rows.map((row) => JSON.parse(row.row_json) as JsonRow);
}

/** Pulls only ordered events after the locally committed sequence. */
export async function syncPrivateChatChanges(
  userId: string,
  chatId: string,
): Promise<{
  applied: number;
  sequence: number;
  changes: PrivateChatChange[];
  recovered: boolean;
}> {
  const db = await dbFor(userId);
  let applied = 0;
  let cursor = await readPrivateChatSequence(userId, chatId);
  const committedChanges: PrivateChatChange[] = [];
  let emptyAheadSequence: number | null = null;

  for (let page = 0; page < 1000; page += 1) {
    const { data, error } = await (supabase as any).rpc(
      "get_private_chat_changes",
      {
        p_chat_id: chatId,
        p_after_sequence: cursor,
        p_limit: PAGE_SIZE,
      },
    );
    if (error) throw error;
    const changes = (data ?? []) as ChangeRow[];

    if (!changes.length) {
      // Detect a missing tail as well as an internal gap. This catches stale or
      // incomplete event history instead of silently considering the chat synced.
      const { data: serverPosition, error: positionError } = await (
        supabase as any
      ).rpc("get_private_chat_sync_position", { p_chat_id: chatId });
      if (positionError) throw positionError;
      const latestSequence = Number(serverPosition ?? 0);
      if (latestSequence < cursor) {
        throw new Error(
          `PRIVATE_CHAT_SEQUENCE_GAP:${cursor + 1}:${latestSequence}`,
        );
      }
      if (latestSequence > cursor) {
        // A change may commit between the empty-page query and this position
        // read. Retry once against the log before classifying it as a real gap.
        if (emptyAheadSequence === latestSequence) {
          throw new Error(
            `PRIVATE_CHAT_SEQUENCE_GAP:${cursor + 1}:${latestSequence}`,
          );
        }
        emptyAheadSequence = latestSequence;
        continue;
      }
      return {
        applied,
        sequence: cursor,
        changes: committedChanges,
        recovered: false,
      };
    }

    emptyAheadSequence = null;
    const pageApplied: PrivateChatChange[] = [];
    await withSerializedPrivateChatTransaction(db, async () => {
      let transactionCursor = cursor;
      for (const change of changes) {
        const sequence = Number(change.sequence);
        if (sequence <= transactionCursor) continue;
        if (sequence !== transactionCursor + 1) {
          throw new Error(
            `PRIVATE_CHAT_SEQUENCE_GAP:${transactionCursor + 1}:${sequence}`,
          );
        }
        await applyChange(db, userId, chatId, change);
        transactionCursor = sequence;
        pageApplied.push(change);
      }
      await db.runAsync(
        `INSERT INTO private_chat_local_state(account_id,chat_id,last_sequence,bootstrapped,updated_at)
         VALUES(?,?,?,1,CURRENT_TIMESTAMP)
         ON CONFLICT(account_id,chat_id) DO UPDATE SET
           last_sequence=excluded.last_sequence,bootstrapped=1,updated_at=CURRENT_TIMESTAMP`,
        [userId, chatId, transactionCursor],
      );
      cursor = transactionCursor;
    });
    committedChanges.push(...pageApplied);
    applied += pageApplied.length;
    // Always request the next page. An empty response followed by a matching
    // server position confirms catch-up; a concurrently committed event is
    // picked up before returning.
  }

  // The cursor was committed page-by-page, so a retry safely resumes here.
  throw new Error(
    "PRIVATE_CHAT_SYNC_BACKLOG_LIMIT: continue from the saved sequence",
  );
}

export async function isPrivateChatBootstrapped(
  userId: string,
  chatId: string,
): Promise<boolean> {
  const db = await dbFor(userId);
  const row = await db.getFirstAsync<{ bootstrapped: number }>(
    `SELECT bootstrapped FROM private_chat_local_state WHERE account_id=? AND chat_id=?`,
    [userId, chatId],
  );
  return row?.bootstrapped === 1;
}

export async function readPrivateChatDeletedMessageIds(
  userId: string,
  chatId: string,
): Promise<string[]> {
  const db = await dbFor(userId);
  const rows = await db.getAllAsync<{ message_id: string }>(
    `SELECT message_id FROM private_chat_local_messages
     WHERE account_id=? AND chat_id=? AND deleted=1`,
    [userId, chatId],
  );
  return rows.map((row) => row.message_id);
}

/** Explicit snapshot recovery is used only when the ordered server log has a gap. */
export async function recoverPrivateChatFromServer(
  userId: string,
  chatId: string,
  limit = 300,
): Promise<{ messages: JsonRow[]; sequence: number; activities: JsonRow[] }> {
  const { data, error } = await (supabase as any).rpc(
    "bootstrap_private_chat",
    {
      p_chat_id: chatId,
      p_limit: limit,
    },
  );
  if (error) throw error;
  const result = data as {
    messages?: JsonRow[];
    reactions?: JsonRow[];
    activities?: JsonRow[];
    sequence?: number;
  } | null;
  if (!result || !Array.isArray(result.messages)) {
    throw new Error("The private-chat recovery snapshot was invalid.");
  }
  const sequence = Number(result.sequence ?? 0);
  await installPrivateChatBootstrap(
    userId,
    chatId,
    result.messages,
    sequence,
    Array.isArray(result.reactions) ? result.reactions : [],
    true,
    Array.isArray(result.activities) ? result.activities : [],
  );
  return {
    messages: result.messages,
    sequence,
    activities: result.activities ?? [],
  };
}

export async function bootstrapPrivateChatFromServer(
  userId: string,
  chatId: string,
  limit = 300,
): Promise<{ messages: JsonRow[]; sequence: number; activities: JsonRow[] }> {
  const { data, error } = await (supabase as any).rpc(
    "bootstrap_private_chat",
    {
      p_chat_id: chatId,
      p_limit: limit,
    },
  );
  if (error) throw error;
  const result = data as {
    messages?: JsonRow[];
    reactions?: JsonRow[];
    activities?: JsonRow[];
    sequence?: number;
  } | null;
  if (!result || !Array.isArray(result.messages)) {
    throw new Error("The private-chat bootstrap returned an invalid snapshot.");
  }
  await installPrivateChatBootstrap(
    userId,
    chatId,
    result.messages,
    Number(result.sequence ?? 0),
    Array.isArray(result.reactions) ? result.reactions : [],
    false,
    Array.isArray(result.activities) ? result.activities : [],
  );
  return {
    messages: result.messages,
    sequence: Number(result.sequence ?? 0),
    activities: result.activities ?? [],
  };
}

export async function savePrivateChatLocalPreference(
  userId: string,
  chatId: string,
  key: string,
  value: unknown,
): Promise<void> {
  const db = await dbFor(userId);
  await db.runAsync(
    `INSERT INTO private_chat_local_preferences(account_id,chat_id,preference_key,value_json,updated_at)
     VALUES(?,?,?,?,CURRENT_TIMESTAMP)
     ON CONFLICT(account_id,chat_id,preference_key) DO UPDATE SET
       value_json=excluded.value_json,updated_at=CURRENT_TIMESTAMP`,
    [userId, chatId, key, JSON.stringify(value)],
  );
}

export async function readPrivateChatLocalPreference<T>(
  userId: string,
  chatId: string,
  key: string,
): Promise<T | null> {
  const db = await dbFor(userId);
  const row = await db.getFirstAsync<{ value_json: string }>(
    `SELECT value_json FROM private_chat_local_preferences
     WHERE account_id=? AND chat_id=? AND preference_key=?`,
    [userId, chatId, key],
  );
  return row ? (JSON.parse(row.value_json) as T) : null;
}

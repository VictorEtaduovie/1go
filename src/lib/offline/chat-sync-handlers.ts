import { supabase } from "@/lib/supabase";
import { cacheRecord } from "./cache-manager";
import { registerOfflineSyncHandler } from "./sync-engine";

type QueuedChatMessage = {
  row: Record<string, any>;
  cachedMessage?: Record<string, any>;
  mentions?: Array<{ userId: string; username?: string; name?: string }>;
};

function parsePayload(value: unknown): QueuedChatMessage {
  if (!value || typeof value !== "object") {
    throw new Error("The queued message payload is invalid.");
  }
  const payload = value as QueuedChatMessage;
  if (!payload.row || typeof payload.row !== "object") {
    throw new Error("The queued message has no database row.");
  }
  if (typeof payload.row.id !== "string" || !payload.row.id) {
    throw new Error("The queued message has no stable message ID.");
  }
  if (payload.row.view_once === true) {
    throw new Error("View Once messages cannot be stored in the offline queue.");
  }
  return payload;
}

async function assertCurrentAccount(userId: string): Promise<void> {
  const { data, error } = await supabase.auth.getSession();
  if (error) throw error;
  if (!data.session?.user?.id || data.session.user.id !== userId) {
    throw new Error("The active account changed before this message could synchronize.");
  }
}


async function insertMessageOnce(
  table: "private_messages" | "room_messages",
  row: Record<string, any>,
  columns: string,
): Promise<Record<string, any>> {
  const client = supabase as any;
  const inserted = await client.from(table).insert(row).select(columns).single();
  if (!inserted.error && inserted.data) return inserted.data as Record<string, any>;

  // A request can commit on the server and lose its response. On retry, recover
  // that row instead of requiring UPDATE permission or creating a duplicate.
  if (inserted.error?.code === "23505" && typeof row.id === "string") {
    const existing = await client.from(table)
      .select(columns)
      .eq("id", row.id)
      .eq("sender_id", row.sender_id)
      .maybeSingle();
    if (!existing.error && existing.data) return existing.data as Record<string, any>;
  }

  throw inserted.error || new Error("The message insert returned no row.");
}

function markCachedMessageSynced(message: Record<string, any> | undefined, row: Record<string, any>) {
  if (!message) return null;
  return {
    ...message,
    id: String(row.id),
    created_at: row.created_at || message.created_at,
    createdAt: row.created_at || message.createdAt,
    optimistic: false,
    isOptimistic: false,
  };
}

let handlersRegistered = false;

/** Register idempotent, account-scoped message outbox writers once per app runtime. */
export function registerCoreChatOfflineHandlers(): () => void {
  const unregister: Array<() => void> = [];
  if (handlersRegistered) return () => undefined;
  handlersRegistered = true;

  unregister.push(registerOfflineSyncHandler("private_message.send", async ({ userId, operation }) => {
    await assertCurrentAccount(userId);
    const payload = parsePayload(operation.payload);
    const row = payload.row;
    if (String(row.sender_id || "") !== userId || !row.chat_id) {
      throw new Error("The queued private message does not belong to this account or chat.");
    }

    const data = await insertMessageOnce(
      "private_messages",
      row,
      "id, chat_id, sender_id, message_type, message_body, media_url, created_at, read_at, delivered_at, view_once",
    );

    const cachedMessage = markCachedMessageSynced(payload.cachedMessage, data as Record<string, any>);
    if (cachedMessage) {
      await cacheRecord(
        userId,
        `private_messages:${String(row.chat_id)}`,
        String(row.id),
        cachedMessage,
        { serverUpdatedAt: String(data.created_at || row.created_at || ""), syncState: "synced" },
      );
    }
  }));

  unregister.push(registerOfflineSyncHandler("room_message.send", async ({ userId, operation }) => {
    await assertCurrentAccount(userId);
    const payload = parsePayload(operation.payload);
    const row = payload.row;
    if (String(row.sender_id || "") !== userId || !row.room_id) {
      throw new Error("The queued room message does not belong to this account or room.");
    }

    const data = await insertMessageOnce("room_messages", row, "*");

    // Notification failure must not cause the already-sent message to be sent
    // repeatedly. The RPC's recipient/message uniqueness rule provides dedupe.
    const mentions = Array.isArray(payload.mentions) ? payload.mentions : [];
    if (mentions.length) {
      const { error: mentionError } = await (supabase as any).rpc("notify_room_message_mentions", {
        p_room_id: row.room_id,
        p_message_id: row.id,
        p_mentions: mentions,
      });
      if (mentionError) {
        // Retry the operation: the message insert is idempotent, so this retries
        // only the notification RPC without duplicating the room message.
        throw mentionError;
      }
    }

    const cachedMessage = markCachedMessageSynced(payload.cachedMessage, data as Record<string, any>);
    if (cachedMessage) {
      await cacheRecord(
        userId,
        `room_messages:${String(row.room_id)}`,
        String(row.id),
        cachedMessage,
        { serverUpdatedAt: String(data.created_at || row.created_at || ""), syncState: "synced" },
      );
    }
  }));

  return () => {
    unregister.forEach((remove) => remove());
    handlersRegistered = false;
  };
}

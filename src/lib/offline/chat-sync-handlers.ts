import { File } from "expo-file-system";
import { supabase } from "@/lib/supabase";
import { cacheRecord, getOfflinePreference } from "./cache-manager";
import {
  getStoredMedia,
  persistMediaForOffline,
  removeStoredMedia,
} from "./media-storage";
import {
  OfflineSyncPermanentError,
  registerOfflineSyncHandler,
} from "./sync-engine";
import { saveRoomChatLocalMessages } from "./room-chat-sequence";

type QueuedChatMessage = {
  row: Record<string, any>;
  cachedMessage?: Record<string, any>;
  mentions?: Array<{ userId: string; username?: string; name?: string }>;
};

type QueuedChatAttachment = {
  row: Record<string, any>;
  cachedMessage: Record<string, any>;
  bucket: string;
  localUri: string;
  contentType: string;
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
    throw new Error(
      "View Once messages cannot be stored in the offline queue.",
    );
  }
  return payload;
}

function parseAttachmentPayload(value: unknown): QueuedChatAttachment {
  if (!value || typeof value !== "object") {
    throw new Error("The queued attachment payload is invalid.");
  }
  const payload = value as QueuedChatAttachment;
  if (
    !payload.row ||
    typeof payload.row !== "object" ||
    typeof payload.row.id !== "string"
  ) {
    throw new Error("The queued attachment has no stable message row.");
  }
  if (payload.row.view_once === true) {
    throw new Error(
      "View Once attachments cannot be stored in the offline queue.",
    );
  }
  if (
    !payload.bucket?.trim() ||
    !payload.localUri?.trim() ||
    !payload.contentType?.trim()
  ) {
    throw new Error(
      "The queued attachment is missing its local file or upload details.",
    );
  }
  if (typeof payload.cachedMessage !== "object" || !payload.cachedMessage) {
    throw new Error("The queued attachment has no local message snapshot.");
  }
  return payload;
}

type PrivateMessageCancellation = {
  message_body: string;
  cachedMessage?: Record<string, any>;
  cancelledAt?: string;
};

async function getPrivateMessageCancellation(
  userId: string,
  messageId: string,
): Promise<PrivateMessageCancellation | null> {
  const marker = await getOfflinePreference<PrivateMessageCancellation | null>(
    userId,
    `private_message_cancelled:${messageId}`,
    null,
  );
  return marker &&
    typeof marker.message_body === "string" &&
    marker.message_body
    ? marker
    : null;
}

async function persistPrivateMessageTombstone(
  userId: string,
  row: Record<string, any>,
  marker: PrivateMessageCancellation,
): Promise<void> {
  const result = await (supabase as any)
    .from("private_messages")
    .update({ message_body: marker.message_body, media_url: null })
    .eq("id", row.id)
    .eq("sender_id", userId)
    .select("id")
    .maybeSingle();
  if (result.error) throw result.error;
  if (marker.cachedMessage && row.chat_id) {
    await cacheRecord(
      userId,
      `private_messages:${String(row.chat_id)}`,
      String(row.id),
      {
        ...marker.cachedMessage,
        media_url: null,
        rawBody: marker.message_body,
        body: "This message was deleted",
        optimistic: false,
        deliveryStatus: "sent",
        deliveryError: null,
      },
      { serverUpdatedAt: String(row.created_at || ""), syncState: "synced" },
    );
  }
}

async function assertCurrentAccount(userId: string): Promise<void> {
  const { data, error } = await supabase.auth.getSession();
  if (error) throw error;
  if (!data.session?.user?.id || data.session.user.id !== userId) {
    throw new Error(
      "The active account changed before this message could synchronize.",
    );
  }
}

type QueuedPostComment = {
  row: Record<string, any>;
  cachedComment?: Record<string, any>;
};

function parsePostCommentPayload(value: unknown): QueuedPostComment {
  if (!value || typeof value !== "object") {
    throw new Error("The queued comment payload is invalid.");
  }
  const payload = value as QueuedPostComment;
  if (!payload.row || typeof payload.row !== "object") {
    throw new Error("The queued comment has no database row.");
  }
  if (typeof payload.row.id !== "string" || !payload.row.id) {
    throw new Error("The queued comment has no stable comment ID.");
  }
  if (
    !payload.row.post_id ||
    !payload.row.author_id ||
    typeof payload.row.body !== "string"
  ) {
    throw new Error("The queued comment is missing its post, author, or text.");
  }
  return payload;
}

async function insertPostCommentOnce(
  row: Record<string, any>,
): Promise<Record<string, any>> {
  const client = supabase as any;
  const columns =
    "id, post_id, author_id, body, parent_comment_id, created_at, updated_at";
  const inserted = await client
    .from("comments")
    .insert(row)
    .select(columns)
    .single();
  if (!inserted.error && inserted.data) {
    return inserted.data as Record<string, any>;
  }

  // The insert may have reached Supabase even if the response was lost.
  // Reuse the stable comment ID so retrying cannot create a duplicate.
  if (inserted.error?.code === "23505") {
    const existing = await client
      .from("comments")
      .select(columns)
      .eq("id", row.id)
      .eq("author_id", row.author_id)
      .eq("post_id", row.post_id)
      .maybeSingle();
    if (!existing.error && existing.data) {
      return existing.data as Record<string, any>;
    }
  }

  throw inserted.error || new Error("The comment insert returned no row.");
}

async function insertMessageOnce(
  table: "private_messages" | "room_messages",
  row: Record<string, any>,
  columns: string,
): Promise<Record<string, any>> {
  const client = supabase as any;
  const inserted = await client
    .from(table)
    .insert(row)
    .select(columns)
    .single();
  if (!inserted.error && inserted.data)
    return inserted.data as Record<string, any>;

  // A request can commit on the server and lose its response. On retry, recover
  // that row instead of requiring UPDATE permission or creating a duplicate.
  if (inserted.error?.code === "23505" && typeof row.id === "string") {
    let existingQuery = client
      .from(table)
      .select(columns)
      .eq("id", row.id)
      .eq("sender_id", row.sender_id);
    // Scope duplicate recovery to the same parent conversation as well as
    // sender. A retry must never adopt a same-ID row from another chat/room.
    existingQuery =
      table === "room_messages"
        ? existingQuery.eq("room_id", row.room_id)
        : existingQuery.eq("chat_id", row.chat_id);
    const existing = await existingQuery.maybeSingle();
    if (!existing.error && existing.data)
      return existing.data as Record<string, any>;
  }

  throw inserted.error || new Error("The message insert returned no row.");
}

async function existingMessage(
  table: "private_messages" | "room_messages",
  row: Record<string, any>,
): Promise<Record<string, any> | null> {
  let query = (supabase as any)
    .from(table)
    .select("id, sender_id, media_url, created_at")
    .eq("id", row.id)
    .eq("sender_id", row.sender_id);
  query =
    table === "room_messages"
      ? query.eq("room_id", row.room_id)
      : query.eq("chat_id", row.chat_id);
  const result = await query.maybeSingle();
  if (result.error) throw result.error;
  return result.data as Record<string, any> | null;
}

function isDuplicateStorageError(error: any): boolean {
  const value = `${error?.message || ""} ${error?.error || ""} ${error?.statusCode || ""}`;
  return (
    error?.statusCode === 409 ||
    error?.status === 409 ||
    /already exists|duplicate|resource exists|409/i.test(value)
  );
}

function isTransientAttachmentError(error: any): boolean {
  const value = `${error?.message || ""} ${error?.error || ""} ${error?.statusCode || ""} ${error?.status || ""}`;
  const rawStatus = error?.statusCode ?? error?.status;
  const status = rawStatus == null ? null : Number(rawStatus);
  return (
    (status !== null && (status === 0 || status >= 500)) ||
    /network request failed|failed to fetch|fetch failed|load failed|offline|timed? out|connection (?:lost|reset|closed)|econn|enetunreach|etimedout/i.test(
      value,
    )
  );
}

async function uploadQueuedFile(
  bucketName: string,
  objectPath: string,
  localUri: string,
  contentType: string,
): Promise<void> {
  const localFile = new File(localUri);
  const size = Number(localFile.size || 0);
  if (!size)
    throw new Error(
      "The saved attachment is empty or no longer available on this device.",
    );
  const bytes = await localFile.arrayBuffer();
  if (!bytes.byteLength)
    throw new Error(
      "The saved attachment could not be read from local storage.",
    );

  const storage = supabase.storage.from(bucketName) as any;
  const { error } = await storage.upload(objectPath, bytes, {
    contentType,
    cacheControl: "3600",
    upsert: false,
  });
  if (!error) return;

  // Upload may have completed before the connection dropped. Since each queued
  // message has a unique, stable storage path, an existing object at that exact
  // path belongs to this same operation and is safe to reuse.
  if (isDuplicateStorageError(error)) {
    const slash = objectPath.lastIndexOf("/");
    const folder = slash >= 0 ? objectPath.slice(0, slash) : "";
    const filename = slash >= 0 ? objectPath.slice(slash + 1) : objectPath;
    const listed = await storage.list(folder, { search: filename, limit: 10 });
    if (
      !listed.error &&
      Array.isArray(listed.data) &&
      listed.data.some((item: any) => item.name === filename)
    ) {
      return;
    }
    const signed = await storage.createSignedUrl(objectPath, 30);
    if (!signed.error && signed.data?.signedUrl) return;
  }
  throw error;
}

function markCachedMessageSynced(
  message: Record<string, any> | undefined,
  row: Record<string, any>,
  kind: "private" | "room" = "private",
) {
  if (!message) return null;
  if (kind === "room") {
    return {
      ...message,
      id: String(row.id),
      mediaPath: row.media_url || message.mediaPath || null,
      isOptimistic: false,
      optimistic: false,
      deliveryStatus: "sent",
      deliveryError: null,
    };
  }
  return {
    ...message,
    id: String(row.id),
    media_url: row.media_url ?? message.media_url ?? null,
    created_at: row.created_at || message.created_at,
    createdAt: row.created_at || message.createdAt,
    optimistic: false,
    isOptimistic: false,
    deliveryStatus: "sent",
    deliveryError: null,
  };
}

async function removePendingPrivateUploadCopy(
  userId: string,
  chatId: unknown,
  messageId: unknown,
): Promise<void> {
  if (!chatId || !messageId) return;
  await removeStoredMedia(
    userId,
    `private-pending-upload:${String(chatId)}:${String(messageId)}`,
  ).catch((error) => {
    console.warn(
      "[1Go Offline] Pending private upload file cleanup deferred:",
      error,
    );
  });
}

/** Keep the sender's already-local attachment after the outbox item succeeds.
 * The pending source is copied into the canonical per-chat media key before
 * the temporary upload key is removed, so app reloads never prompt the sender
 * to download their own image/video/document again. */
async function preserveSentPrivateAttachment(
  userId: string,
  payload: QueuedChatAttachment,
): Promise<void> {
  const chatId = String(payload.row.chat_id || "");
  const messageId = String(payload.row.id || "");
  if (!chatId || !messageId || payload.row.view_once === true) return;

  const durableKey = `private:${chatId}:${messageId}`;
  const existing = await getStoredMedia(userId, durableKey).catch(() => null);
  if (existing) return;

  const pending = await getStoredMedia(
    userId,
    `private-pending-upload:${chatId}:${messageId}`,
  ).catch(() => null);
  const sourceUri = pending?.localUri || payload.localUri;
  if (!sourceUri) return;

  try {
    await persistMediaForOffline(userId, {
      mediaKey: durableKey,
      uri: sourceUri,
      mimeType: payload.contentType,
      pinned: false,
    });
  } catch (error) {
    // The remote send has already succeeded. Keep sync success authoritative;
    // the chat can still retrieve the remote object when the user opens it.
    console.warn(
      "[1Go Offline] Sent attachment could not be retained locally:",
      error,
    );
  }
}

async function processQueuedAttachment(
  userId: string,
  payloadValue: unknown,
  kind: "private" | "room",
): Promise<void> {
  await assertCurrentAccount(userId);
  const payload = parseAttachmentPayload(payloadValue);
  const row = payload.row;
  const isPrivate = kind === "private";
  const table = isPrivate ? "private_messages" : "room_messages";
  const parentId = isPrivate ? row.chat_id : row.room_id;
  if (String(row.sender_id || "") !== userId || !parentId) {
    throw new Error(
      "The queued attachment does not belong to this account or conversation.",
    );
  }

  try {
    if (isPrivate) {
      const cancellation = await getPrivateMessageCancellation(
        userId,
        String(row.id),
      );
      if (cancellation) {
        if (typeof row.media_url === "string" && row.media_url) {
          await supabase.storage
            .from(payload.bucket)
            .remove([row.media_url])
            .catch(() => undefined);
        }
        await persistPrivateMessageTombstone(userId, row, cancellation);
        await removePendingPrivateUploadCopy(userId, parentId, row.id);
        return;
      }
    }
    // If the row already exists, a prior attempt completed the upload and insert
    // but lost its response. Do not upload again or create another message.
    const alreadySaved = await existingMessage(table, row);
    let data: Record<string, any>;
    if (alreadySaved) {
      data = alreadySaved;
    } else {
      if (typeof row.media_url !== "string" || !row.media_url.trim()) {
        throw new Error(
          "The queued attachment has no destination storage path.",
        );
      }
      await uploadQueuedFile(
        payload.bucket,
        row.media_url,
        payload.localUri,
        payload.contentType,
      );
      if (isPrivate) {
        const cancellationAfterUpload = await getPrivateMessageCancellation(
          userId,
          String(row.id),
        );
        if (cancellationAfterUpload) {
          await supabase.storage
            .from(payload.bucket)
            .remove([String(row.media_url)])
            .catch(() => undefined);
          await persistPrivateMessageTombstone(
            userId,
            row,
            cancellationAfterUpload,
          );
          await removePendingPrivateUploadCopy(userId, parentId, row.id);
          return;
        }
      }
      data = await insertMessageOnce(
        table,
        row,
        isPrivate
          ? "id, chat_id, sender_id, message_type, message_body, media_url, created_at, read_at, delivered_at, view_once"
          : "*",
      );
    }

    if (isPrivate) {
      const cancellationAfterInsert = await getPrivateMessageCancellation(
        userId,
        String(row.id),
      );
      if (cancellationAfterInsert) {
        await supabase.storage
          .from(payload.bucket)
          .remove([String(row.media_url)])
          .catch(() => undefined);
        await persistPrivateMessageTombstone(
          userId,
          row,
          cancellationAfterInsert,
        );
        await removePendingPrivateUploadCopy(userId, parentId, row.id);
        return;
      }
    }

    const cachedMessage = markCachedMessageSynced(
      payload.cachedMessage,
      {
        ...row,
        ...data,
        media_url: data.media_url || row.media_url,
      },
      kind,
    );
    if (cachedMessage) {
      if (isPrivate) {
        // Private Chat retains its existing cache/persistence pipeline.
        await cacheRecord(
          userId,
          `private_messages:${String(parentId)}`,
          String(row.id),
          cachedMessage,
          {
            serverUpdatedAt: String(data.created_at || row.created_at || ""),
            syncState: "synced",
          },
        );
      } else {
        // Room messages live in the room's durable tables inside the same
        // account-specific SQLCipher database. Do not create another generic
        // offline_records conversation snapshot from the background worker.
        // The remote send already succeeded; a local-write hiccup is recovered
        // by the ordered room change log, not by re-uploading the attachment.
        await saveRoomChatLocalMessages(userId, String(parentId), [
          cachedMessage,
        ]).catch((localError) => {
          console.warn(
            "[1Go Offline] Room attachment sent; local snapshot will reconcile from the change log:",
            localError,
          );
        });
      }
    }
    if (isPrivate) {
      // Promote the sender's upload source before deleting the temporary outbox
      // copy. The permanent media key is the same key hydrateMedia restores.
      await preserveSentPrivateAttachment(userId, payload);
      await removePendingPrivateUploadCopy(userId, parentId, row.id);
    }
  } catch (error: any) {
    if (isPrivate) {
      const cancellationAfterFailure = await getPrivateMessageCancellation(
        userId,
        String(row.id),
      ).catch(() => null);
      if (cancellationAfterFailure) {
        // A cancelled upload must not be converted back into a Failed bubble.
        await supabase.storage
          .from(payload.bucket)
          .remove([String(row.media_url)])
          .catch(() => undefined);
        await persistPrivateMessageTombstone(
          userId,
          row,
          cancellationAfterFailure,
        );
        await removePendingPrivateUploadCopy(userId, parentId, row.id);
        return;
      }
    }
    const transient = isTransientAttachmentError(error);
    const failedSnapshot = {
      ...payload.cachedMessage,
      optimistic: isPrivate ? true : payload.cachedMessage.optimistic,
      isOptimistic: isPrivate ? payload.cachedMessage.isOptimistic : true,
      deliveryStatus: transient ? "queued" : "failed",
      deliveryError: transient
        ? null
        : String(error?.message || error || "Attachment upload failed."),
    };
    try {
      if (isPrivate) {
        await cacheRecord(
          userId,
          `private_messages:${String(parentId)}`,
          String(row.id),
          failedSnapshot,
          {
            serverUpdatedAt: String(row.created_at || ""),
            syncState: "pending",
          },
        );
      } else {
        await saveRoomChatLocalMessages(userId, String(parentId), [
          failedSnapshot,
        ]);
      }
    } catch (cacheError) {
      console.warn(
        "[1Go Offline] Could not persist attachment sync status:",
        cacheError,
      );
    }
    throw error;
  }
}

let handlersRegistered = false;

/** Register idempotent, account-scoped message outbox writers once per app runtime. */
export function registerCoreChatOfflineHandlers(): () => void {
  const unregister: Array<() => void> = [];
  if (handlersRegistered) return () => undefined;
  handlersRegistered = true;

  unregister.push(
    registerOfflineSyncHandler(
      "post_comment.send",
      async ({ userId, operation }) => {
        await assertCurrentAccount(userId);
        const payload = parsePostCommentPayload(operation.payload);
        const row = payload.row;
        if (String(row.author_id || "") !== userId) {
          throw new Error(
            "The queued comment does not belong to this account.",
          );
        }

        const data = await insertPostCommentOnce(row);
        if (payload.cachedComment) {
          const cachedComment = {
            ...payload.cachedComment,
            id: String(data.id || row.id),
            postId: String(data.post_id || row.post_id),
            authorId: String(data.author_id || row.author_id),
            body: String(
              data.body ?? row.body ?? payload.cachedComment.body ?? "",
            ),
            createdAt: String(
              data.created_at ||
                row.created_at ||
                payload.cachedComment.createdAt ||
                new Date().toISOString(),
            ),
            parentCommentId:
              data.parent_comment_id ?? row.parent_comment_id ?? null,
            deliveryStatus: "sent",
            deliveryError: null,
            mediaItems: [],
          };
          await cacheRecord(
            userId,
            `post_comments:${String(row.post_id)}`,
            String(row.id),
            cachedComment,
            {
              serverUpdatedAt: String(data.created_at || row.created_at || ""),
              syncState: "synced",
            },
          );
        }
      },
    ),
  );

  unregister.push(
    registerOfflineSyncHandler(
      "private_message.send",
      async ({ userId, operation }) => {
        await assertCurrentAccount(userId);
        const payload = parsePayload(operation.payload);
        const row = payload.row;
        if (String(row.sender_id || "") !== userId || !row.chat_id) {
          throw new Error(
            "The queued private message does not belong to this account or chat.",
          );
        }

        const cancellationBeforeSend = await getPrivateMessageCancellation(
          userId,
          String(row.id),
        );
        if (cancellationBeforeSend) {
          await persistPrivateMessageTombstone(
            userId,
            row,
            cancellationBeforeSend,
          );
          return;
        }

        const data = await insertMessageOnce(
          "private_messages",
          row,
          "id, chat_id, sender_id, message_type, message_body, media_url, created_at, read_at, delivered_at, view_once",
        );

        const cancellationAfterSend = await getPrivateMessageCancellation(
          userId,
          String(row.id),
        );
        if (cancellationAfterSend) {
          await persistPrivateMessageTombstone(
            userId,
            row,
            cancellationAfterSend,
          );
          return;
        }

        const cachedMessage = markCachedMessageSynced(
          payload.cachedMessage,
          data as Record<string, any>,
        );
        if (cachedMessage) {
          await cacheRecord(
            userId,
            `private_messages:${String(row.chat_id)}`,
            String(row.id),
            cachedMessage,
            {
              serverUpdatedAt: String(data.created_at || row.created_at || ""),
              syncState: "synced",
            },
          );
        }
      },
    ),
  );

  unregister.push(
    registerOfflineSyncHandler(
      "room_message.send",
      async ({ userId, operation }) => {
        await assertCurrentAccount(userId);
        const payload = parsePayload(operation.payload);
        const row = payload.row;
        if (String(row.sender_id || "") !== userId || !row.room_id) {
          throw new OfflineSyncPermanentError(
            "The queued room message does not belong to this account or room.",
          );
        }

        let data: Record<string, any>;
        try {
          data = await insertMessageOnce("room_messages", row, "*");
        } catch (error: any) {
          const transient = isTransientAttachmentError(error);
          const failedSnapshot = payload.cachedMessage
            ? {
                ...payload.cachedMessage,
                isOptimistic: true,
                deliveryStatus: transient ? "queued" : "failed",
                deliveryError: transient
                  ? null
                  : String(
                      error?.message || error || "Message could not be sent.",
                    ),
              }
            : null;
          if (failedSnapshot) {
            await saveRoomChatLocalMessages(userId, String(row.room_id), [
              failedSnapshot,
            ]).catch((persistError) => {
              console.warn(
                "[1Go Offline] Could not persist room message retry status:",
                persistError,
              );
            });
          }
          if (transient) throw error;
          throw error instanceof OfflineSyncPermanentError
            ? error
            : new OfflineSyncPermanentError(
                String(
                  error?.message || error || "Room message could not be sent.",
                ),
              );
        }

        // The insert is now authoritative. Never downgrade it to Failed or issue a
        // second insert because a local snapshot write or mention notification fails.
        const cachedMessage = markCachedMessageSynced(
          payload.cachedMessage,
          data as Record<string, any>,
          "room",
        );
        if (cachedMessage) {
          await saveRoomChatLocalMessages(userId, String(row.room_id), [
            cachedMessage,
          ]).catch((localError) => {
            console.warn(
              "[1Go Offline] Room message sent; local snapshot will reconcile from the change log:",
              localError,
            );
          });
        }

        const mentions = Array.isArray(payload.mentions)
          ? payload.mentions
          : [];
        if (mentions.length) {
          try {
            const { error: mentionError } = await (supabase as any).rpc(
              "notify_room_message_mentions",
              {
                p_room_id: row.room_id,
                p_message_id: row.id,
                p_mentions: mentions,
              },
            );
            if (mentionError) {
              console.warn(
                "[1Go Room Chat] Queued-message mention notification failed:",
                mentionError.message || mentionError,
              );
            }
          } catch (mentionError: any) {
            console.warn(
              "[1Go Room Chat] Queued-message mention notification failed:",
              mentionError?.message || mentionError,
            );
          }
        }
      },
    ),
  );

  const processAttachmentOperation = async (
    userId: string,
    payload: unknown,
    kind: "private" | "room",
  ) => {
    try {
      await processQueuedAttachment(userId, payload, kind);
    } catch (error: any) {
      if (
        error instanceof OfflineSyncPermanentError ||
        isTransientAttachmentError(error)
      ) {
        throw error;
      }
      throw new OfflineSyncPermanentError(
        String(error?.message || error || "The attachment could not be sent."),
      );
    }
  };

  unregister.push(
    registerOfflineSyncHandler(
      "private_attachment.send",
      async ({ userId, operation }) => {
        await processAttachmentOperation(userId, operation.payload, "private");
      },
    ),
  );

  unregister.push(
    registerOfflineSyncHandler(
      "room_attachment.send",
      async ({ userId, operation }) => {
        await processAttachmentOperation(userId, operation.payload, "room");
      },
    ),
  );

  return () => {
    unregister.forEach((remove) => remove());
    handlersRegistered = false;
  };
}

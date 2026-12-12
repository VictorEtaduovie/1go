import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";

import {
  Alert,
  Animated,
  BackHandler,
  Image,
  LayoutAnimation,
  PanResponder,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  ToastAndroid,
  UIManager,
  Platform,
  useColorScheme,
  useWindowDimensions,
  View,
} from "react-native";

import { SafeAreaView } from "react-native-safe-area-context";

import { Ionicons } from "@expo/vector-icons";

import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import Constants from "expo-constants";

import {
  cacheRecord,
  getCachedRecord,
  getFeedPosition,
  saveFeedPosition,
} from "@/lib/offline/cache-manager";
import { persistMediaForOffline } from "@/lib/offline/media-storage";
import {
  getOfflineNetworkState,
  subscribeToOfflineNetwork,
} from "@/lib/offline/network";

import { themes, type ThemeColors } from "@/theme/colors";
import { useAuth } from "@/features/auth/AuthProvider";
import { supabase } from "@/lib/supabase";
import RoomThumbnail from "@/components/rooms/RoomThumbnail";

type TimeFormatPreference = "12h" | "24h";

let activeConversationTimeFormat: TimeFormatPreference = "12h";

const STORAGE_BUCKET = "room-media";
const MESSAGE_META_MARKER = "\u20631GO_META:";
const MESSAGE_META_SEPARATOR = "\u2063";
const CENTER_CACHE_TTL = 30 * 1000;

const CONVERSATION_PREFERENCES_TABLE = "conversation_preferences";
const PRIVATE_DRAFT_STORAGE_PREFIX = "1GO_PRIVATE_DRAFT:";
const ROOM_DRAFT_STORAGE_PREFIX = "1GO_ROOM_DRAFT:";

if (Platform.OS === "android") {
  (UIManager as any).setLayoutAnimationEnabledExperimental?.(true);
}

const LIVE_WINDOW_MS = 5 * 60 * 1000;
const LIVE_RECENT_WINDOW_MS = 60 * 1000;
const LIVE_MIN_MESSAGES_5M = 8;
const LIVE_MIN_UNIQUE_USERS_5M = 3;
const LIVE_MIN_MESSAGES_1M = 2;

const SUGGESTED_ROOM_LIMIT = 10;
const SUGGESTED_ROOM_CANDIDATE_LIMIT = 100;
const MAX_ROOM_BEHAVIOUR_HISTORY = 300;
const SUGGESTED_ROOM_REPEAT_WINDOW_MS = 24 * 60 * 60 * 1000;

/**
 * Remember rooms shown in this app session so a pull-to-refresh can rotate
 * through a larger recommendation pool instead of returning the same first
 * ten rooms every time. This is a presentation cache, not a source of truth.
 */
const suggestedRoomSeenCache = new Map<string, Map<string, number>>();

type ConversationPreference = {
  isArchived: boolean;
  isFavorite: boolean;
  isDeleted: boolean;
};

type SelectionKey = `${ConversationKind}:${string}`;

const DEFAULT_CONVERSATION_PREFERENCE: ConversationPreference = {
  isArchived: false,
  isFavorite: false,
  isDeleted: false,
};

/**
 * In-memory cache keeps the Messages screen immediately available when the
 * user leaves a room and comes back. Supabase remains the source of truth;
 * the cache only prevents an unnecessary full-screen loading state.
 */
const messagesCenterCache = new Map<
  string,
  {
    rooms: RoomConversation[];
    privateMessages: PrivateConversation[];
    suggestedRooms: SuggestedRoom[];
    cachedAt: number;
  }
>();

/**
 * Keep one stable resolved URL for each storage object during this app
 * session. Recreating a Supabase signed URL on every Messages refresh makes
 * React Native treat the avatar as a new image source and can visibly blink.
 */
const storageImageUrlCache = new Map<
  string,
  {
    url: string;
    expiresAt: number;
  }
>();

/**
 * These are session-local read markers. They allow the current UI to show
 * useful unread counts immediately without changing the existing database
 * schema. Persistent cross-device read receipts still require backend data.
 */
const roomReadAtCache = new Map<string, number>();
const privateReadAtCache = new Map<string, number>();

type ConversationFilter = "all" | "unread" | "favorite" | "archived";
type ConversationKind = "room" | "message";
type MessageStatus = "sent" | "delivered" | "read" | null;

type RoomHighlightItem = {
  id: string;
  messageId: string;
  kind: "reply" | "mention";
  createdAt: string;
};

type RoomConversation = {
  id: string;
  name: string;
  description: string | null;
  imageUrl: string | null;
  preview: string;
  time: string;
  lastActivity: number;
  unread: number;
  people: number;
  maxParticipants: number | null;
  messageCount: number;
  status: "Live now" | "Upcoming" | "Active";
  isLive: boolean;
  isPresenting: boolean;
  hasMention: boolean;
  hasReply: boolean;
  highlightCount: number;
  highlightMessages: RoomHighlightItem[];
  lastMessageIsOwn: boolean;
  lastMessageStatus: MessageStatus;
  searchText: string;
};

type SuggestedRoom = {
  id: string;
  name: string;
  description: string;
  imageUrl: string | null;
  people: string;
  maxParticipants: number | null;
  status: "Live now" | "Starting soon" | "Active";
  category: string;
  categoryId: string | null;
};

type PrivateConversation = {
  id: string;
  name: string;
  username: string | null;
  profilePhotoUrl: string | null;
  preview: string;
  time: string;
  unread: number;
  lastActivity: number;
  lastMessageIsOwn: boolean;
  lastMessageStatus: MessageStatus;
  searchText: string;
};

type DynamicRecord = Record<string, unknown>;

type ForwardPayload = {
  id: string;
  roomId: string;
  messageType: string;
  messageBody: string | null;
  mediaPath: string | null;
  sourceType?: "room" | "private";
  sourceBucket?: string;
  sourceRoomId?: string | null;
  sourceRoomName?: string | null;
  sourceRoomImageUrl?: string | null;
  sourceChatId?: string | null;
  sourceChatName?: string | null;
  sourceSenderId?: string | null;
  sourceSenderName?: string | null;
  attachmentKind?: "document" | "location" | null;
  attachmentMetadata?: DynamicRecord | null;
  messageMeta?: DynamicRecord | null;
  audioDurationMs?: number | null;
  isAnonymous?: boolean;
  viewOnce?: boolean;
};

type ForwardDestination =
  | {
      kind: "room";
      id: string;
      label: string;
    }
  | {
      kind: "message";
      id: string;
      label: string;
    };

type ShareRoomPayload = {
  id: string;
  name: string;
  description: string;
  imageUrl: string | null;
  people: number;
};

type MessagesCenterOfflineSnapshot = {
  rooms: RoomConversation[];
  privateMessages: PrivateConversation[];
  suggestedRooms: SuggestedRoom[];
  preferences: Record<SelectionKey, ConversationPreference>;
  cachedAt: number;
};

const MESSAGES_OFFLINE_NAMESPACE = "messages_center";
const MESSAGES_OFFLINE_RECORD_ID = "main";
const MESSAGES_OFFLINE_MAX_ROOM_IMAGES = 12;
const MESSAGES_OFFLINE_MAX_PRIVATE_AVATARS = 12;
const MESSAGES_OFFLINE_MAX_SUGGESTED_IMAGES = 8;

// Expo Go does not include the SQLCipher-enabled database used by 1Go offline
// storage. Keep the normal online Messages path unchanged in that runtime.
function isExpoGoRuntime(): boolean {
  return Constants.appOwnership === "expo";
}

function messagesImageCacheKey(kind: string, id: string, uri: string): string {
  // Signed URL query strings rotate. Use the stable object path so the same
  // thumbnail is reused across refreshes, but a changed storage path gets a
  // new local asset.
  const stableUri = uri.split("?")[0].split("#")[0];
  let hash = 0;
  for (let index = 0; index < stableUri.length; index += 1) {
    hash = (hash * 31 + stableUri.charCodeAt(index)) | 0;
  }
  return `messages:${kind}:${id}:${Math.abs(hash)}`;
}

async function persistMessagesImage(
  userId: string,
  kind: string,
  id: string,
  uri: string | null,
): Promise<string | null> {
  if (!uri) return null;
  if (uri.startsWith("file://")) return uri;

  try {
    const stored = await persistMediaForOffline(userId, {
      mediaKey: messagesImageCacheKey(kind, id, uri),
      uri,
      mimeType: "image/jpeg",
      pinned: false,
    });
    return stored.localUri;
  } catch (error) {
    console.warn(
      "[1Go Offline] Messages thumbnail could not be cached:",
      error,
    );
    return null;
  }
}

/**
 * Store a durable Messages list snapshot. Live/presenting states are
 * deliberately cleared because they cannot be trusted after a disconnect.
 * A bounded set of thumbnails is copied to app-private persistent storage;
 * uncached remote URLs are removed from the offline snapshot.
 */
async function buildMessagesCenterOfflineSnapshot(
  userId: string,
  source: Omit<MessagesCenterOfflineSnapshot, "cachedAt">,
): Promise<MessagesCenterOfflineSnapshot> {
  const rooms = await Promise.all(
    source.rooms.map(async (room, index) => ({
      ...room,
      imageUrl:
        index < MESSAGES_OFFLINE_MAX_ROOM_IMAGES
          ? await persistMessagesImage(userId, "room", room.id, room.imageUrl)
          : null,
      isLive: false,
      isPresenting: false,
      status: (room.status === "Upcoming"
        ? "Upcoming"
        : "Active") as RoomConversation["status"],
    })),
  );

  const privateMessages = await Promise.all(
    source.privateMessages.map(async (conversation, index) => ({
      ...conversation,
      profilePhotoUrl:
        index < MESSAGES_OFFLINE_MAX_PRIVATE_AVATARS
          ? await persistMessagesImage(
              userId,
              "private",
              conversation.id,
              conversation.profilePhotoUrl,
            )
          : null,
    })),
  );

  const suggestedRooms = await Promise.all(
    source.suggestedRooms.map(async (room, index) => ({
      ...room,
      imageUrl:
        index < MESSAGES_OFFLINE_MAX_SUGGESTED_IMAGES
          ? await persistMessagesImage(userId, "room", room.id, room.imageUrl)
          : null,
      status: "Active" as const,
    })),
  );

  return {
    rooms,
    privateMessages,
    suggestedRooms,
    preferences: source.preferences,
    cachedAt: Date.now(),
  };
}

function decodeShareRoomPayload(
  value: string | undefined,
): ShareRoomPayload | null {
  if (!value) return null;
  try {
    let parsed: any;
    try {
      parsed = JSON.parse(value);
    } catch {
      parsed = JSON.parse(decodeURIComponent(value));
    }
    if (
      !parsed ||
      typeof parsed.id !== "string" ||
      typeof parsed.name !== "string"
    )
      return null;
    return {
      id: parsed.id,
      name: parsed.name,
      description:
        typeof parsed.description === "string" ? parsed.description : "",
      imageUrl: typeof parsed.imageUrl === "string" ? parsed.imageUrl : null,
      people: Math.max(0, Number(parsed.people || 0) || 0),
    };
  } catch {
    return null;
  }
}

type RoomThumbnailWithFallbackProps = {
  imageUrl: string | null;
  colors: ThemeColors;
  size: number;
  showLiveDot?: boolean;
};

/**
 * Keep the database-backed room image whenever one exists. Use the app icon
 * only when the room has no profile image.
 */
function RoomThumbnailWithFallback({
  imageUrl,
  colors,
  size,
  showLiveDot = false,
}: RoomThumbnailWithFallbackProps) {
  if (imageUrl?.trim()) {
    return (
      <RoomThumbnail
        imageUrl={imageUrl}
        colors={colors}
        size={size}
        showLiveDot={showLiveDot}
      />
    );
  }

  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        overflow: "hidden",
        position: "relative",
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: colors.disabledBackground,
      }}
    >
      <Ionicons
        name="people-outline"
        size={Math.max(22, Math.round(size * 0.46))}
        color={colors.textSecondary}
      />
      {showLiveDot ? (
        <View
          style={{
            position: "absolute",
            right: 0,
            bottom: 0,
            width: 12,
            height: 12,
            borderRadius: 6,
            borderWidth: 2,
            borderColor: colors.background,
            backgroundColor: colors.online,
          }}
        />
      ) : null}
    </View>
  );
}

/* ============================================================
   HELPERS
============================================================ */

function isRecord(value: unknown): value is DynamicRecord {
  return typeof value === "object" && value !== null;
}

function getString(record: DynamicRecord, keys: string[]): string | null {
  for (const key of keys) {
    const value = record[key];

    if (typeof value === "string" && value.trim().length > 0) {
      return value.trim();
    }
  }

  return null;
}

function getNumber(
  record: DynamicRecord,
  keys: string[],
  fallback = 0,
): number {
  for (const key of keys) {
    const value = record[key];

    if (typeof value === "number" && Number.isFinite(value)) {
      return value;
    }

    if (typeof value === "string" && value.trim() !== "") {
      const parsed = Number(value);

      if (Number.isFinite(parsed)) {
        return parsed;
      }
    }
  }

  return fallback;
}

function getBoolean(record: DynamicRecord, keys: string[]): boolean | null {
  for (const key of keys) {
    const value = record[key];

    if (typeof value === "boolean") {
      return value;
    }

    if (typeof value === "string") {
      if (value.toLowerCase() === "true") {
        return true;
      }

      if (value.toLowerCase() === "false") {
        return false;
      }
    }
  }

  return null;
}

function getDateValue(record: DynamicRecord, keys: string[]): number {
  const value = getString(record, keys);

  if (!value) {
    return 0;
  }

  const timestamp = Date.parse(value);

  return Number.isNaN(timestamp) ? 0 : timestamp;
}

function getOptionalImageUrl(record: DynamicRecord): string | null {
  return getString(record, [
    "image_url",
    "cover_image_url",
    "thumbnail_url",
    "photo_url",
    "room_image_url",
    "profile_photo_url",
  ]);
}

async function resolveStorageImage(
  value: string | null,
  bucket: string,
): Promise<string | null> {
  if (!value) {
    return null;
  }

  if (/^https?:\/\//i.test(value)) {
    return value;
  }

  const cacheKey = `${bucket}:${value}`;
  const cached = storageImageUrlCache.get(cacheKey);

  if (cached && cached.expiresAt > Date.now()) {
    return cached.url;
  }

  const { data, error } = await supabase.storage
    .from(bucket)
    .createSignedUrl(value, 60 * 60);

  if (error || !data?.signedUrl) {
    // Keep a still-valid previous URL if Supabase temporarily fails to
    // refresh it. This prevents an avatar from disappearing during a
    // background refresh.
    if (cached && cached.url) {
      return cached.url;
    }
    return null;
  }

  // Refresh slightly before the actual one-hour expiry so the URL stays
  // usable while avoiding a new URL on every Messages refresh.
  storageImageUrlCache.set(cacheKey, {
    url: data.signedUrl,
    expiresAt: Date.now() + 55 * 60 * 1000,
  });

  return data.signedUrl;
}

function getMessageType(record: DynamicRecord): string {
  return getString(record, ["message_type", "type"]) ?? "text";
}

function getMessageBody(record: DynamicRecord): string {
  return (
    getString(record, [
      "content",
      "body",
      "message",
      "text",
      "message_text",
      "message_body",
    ]) ?? ""
  );
}

const SHARED_POST_MESSAGE_PREFIX = "\u20631GO_SHARED_POST:";
const SHARED_ROOM_MESSAGE_PREFIX = "\u20631GO_SHARED_ROOM:";

function decodeMessageBody(value: string | null): {
  body: string | null;
  replyToId: string | null;
  mentions: {
    userId: string;
    username: string;
    name: string;
  }[];
  kind: string | null;
  payload: DynamicRecord | null;
  editedAt: string | null;
  isAnonymous: boolean;
  forwardedFrom: DynamicRecord | null;
} {
  const emptyDecoded = {
    body: null,
    replyToId: null,
    mentions: [],
    kind: null,
    payload: null,
    editedAt: null,
    isAnonymous: false,
    forwardedFrom: null,
  };

  if (typeof value !== "string") {
    return emptyDecoded;
  }

  // Private chats use 1GO_PRIVATE_META while room messages use 1GO_META.
  // Support both marker styles (with or without the invisible separator at
  // the start) so encoded metadata is never shown as regular message text.
  const markers = [
    MESSAGE_META_MARKER,
    `${MESSAGE_META_SEPARATOR}1GO_PRIVATE_META:`,
    "1GO_PRIVATE_META:",
    "1GO_META:",
  ];
  const marker = markers.find(
    (candidate) =>
      value.slice(0, candidate.length).toLowerCase() ===
      candidate.toLowerCase(),
  );

  if (!marker) {
    return {
      body: value,
      replyToId: null,
      mentions: [],
      kind: null,
      payload: null,
      editedAt: null,
      isAnonymous: false,
      forwardedFrom: null,
    };
  }

  const isPrivateMeta = marker.toLowerCase().includes("1go_private_meta:");
  const separatorIndex = value.indexOf(MESSAGE_META_SEPARATOR, marker.length);
  const encodedSeparator = value
    .toLowerCase()
    .indexOf("%e2%81%a3", marker.length);
  const hasLiteralSeparator = separatorIndex >= 0;
  const metadataEnd = hasLiteralSeparator
    ? separatorIndex
    : encodedSeparator >= 0
      ? encodedSeparator
      : value.length;
  const separatorLength = hasLiteralSeparator
    ? MESSAGE_META_SEPARATOR.length
    : encodedSeparator >= 0
      ? "%E2%81%A3".length
      : 0;

  try {
    const encoded = value.slice(marker.length, metadataEnd);
    const body = separatorLength
      ? value.slice(metadataEnd + separatorLength)
      : "";
    const metadata = JSON.parse(decodeURIComponent(encoded));

    return {
      body,
      replyToId:
        typeof metadata?.replyToId === "string" ? metadata.replyToId : null,
      mentions: Array.isArray(metadata?.mentions) ? metadata.mentions : [],
      kind:
        isPrivateMeta && typeof metadata?.kind === "string"
          ? metadata.kind
          : null,
      payload:
        isPrivateMeta && isRecord(metadata?.payload) ? metadata.payload : null,
      editedAt:
        typeof metadata?.editedAt === "string" ? metadata.editedAt : null,
      isAnonymous: Boolean(metadata?.isAnonymous),
      forwardedFrom: isRecord(metadata?.forwardedFrom)
        ? metadata.forwardedFrom
        : null,
    };
  } catch {
    // If legacy or malformed metadata is encountered, hide the internal
    // prefix and retain only any readable body after the separator.
    const fallbackBody = separatorLength
      ? value.slice(metadataEnd + separatorLength)
      : "";
    return {
      body: fallbackBody,
      replyToId: null,
      mentions: [],
      kind: null,
      payload: null,
      editedAt: null,
      isAnonymous: false,
      forwardedFrom: null,
    };
  }
}

function getMessagePreview(
  record: DynamicRecord | null | undefined,
  senderLabel?: string | null,
): string {
  if (!record) {
    return "Start the conversation";
  }

  const messageType = getMessageType(record);
  if (getString(record, ["deleted_at"])) {
    const deletedLabel = "This message was deleted";
    return senderLabel ? `${senderLabel}: ${deletedLabel}` : deletedLabel;
  }

  // Never reveal the payload or attachment type in the Messages list.
  // Both sender and recipient receive the same generic View once preview.
  if (getBoolean(record, ["view_once", "viewOnce"]) === true) {
    return senderLabel ? `${senderLabel}: View once` : "View once";
  }
  const decoded = decodeMessageBody(getMessageBody(record));
  const body = decoded.body?.trim() ?? "";
  const metaKind = decoded.kind?.toLowerCase();
  const payload = decoded.payload ?? {};
  const payloadLabel = getString(payload, [
    "name",
    "fileName",
    "filename",
    "label",
    "title",
  ]);

  let preview = body;

  if (messageType === "post" || body.startsWith(SHARED_POST_MESSAGE_PREFIX)) {
    preview = "Shared a post";
  } else if (body.startsWith(SHARED_ROOM_MESSAGE_PREFIX)) {
    preview = "Shared a room";
  } else if (metaKind === "document") {
    const documentName =
      getString(payload, ["name", "fileName", "filename", "title"]) ??
      (body && !/^document$/i.test(body) ? body : null);
    preview = documentName ? `📎 ${documentName}` : "📎 Document";
  } else if (metaKind === "location") {
    const locationLabel =
      payloadLabel ?? (body && !/^shared location$/i.test(body) ? body : null);
    preview = locationLabel ? `📍 ${locationLabel}` : "📍 Location shared";
  } else if (metaKind === "call") {
    const callLabel =
      payloadLabel ?? (body && !/^call$/i.test(body) ? body : null);
    preview = callLabel ? `📞 ${callLabel}` : "📞 Call";
  } else if (metaKind === "event") {
    const eventLabel =
      payloadLabel ?? (body && !/^event$/i.test(body) ? body : null);
    preview = eventLabel ? `📅 ${eventLabel}` : "📅 Event";
  } else if (messageType === "image") {
    preview = body ? `📷 ${body}` : "📷 Photo";
  } else if (messageType === "audio") {
    preview = "🎤 Voice message";
  } else if (messageType === "video") {
    preview = body ? `🎥 ${body}` : "🎥 Video";
  } else if (messageType === "file") {
    preview = body ? `📎 ${body}` : "📎 File";
  }

  if (!preview) {
    preview = "New message";
  }

  return senderLabel ? `${senderLabel}: ${preview}` : preview;
}

function getMentionState(
  record: DynamicRecord | null | undefined,
  currentUserId: string,
): boolean {
  if (!record) {
    return false;
  }

  const decoded = decodeMessageBody(getMessageBody(record));

  return (Array.isArray(decoded.mentions) ? decoded.mentions : []).some(
    (mention) => mention?.userId === currentUserId,
  );
}

function getMessageStatus(
  record: DynamicRecord | null | undefined,
  senderIsCurrentUser: boolean,
): MessageStatus {
  if (!record || !senderIsCurrentUser) {
    return null;
  }

  const explicitStatus = getString(record, [
    "delivery_status",
    "message_status",
    "status",
  ]);

  if (explicitStatus) {
    const normalized = explicitStatus.toLowerCase();

    if (normalized.includes("read") || normalized.includes("seen")) {
      return "read";
    }

    if (normalized.includes("deliver")) {
      return "delivered";
    }
  }

  const isRead = getBoolean(record, ["is_read", "read"]);

  if (isRead === true || getString(record, ["read_at", "seen_at"])) {
    return "read";
  }

  const isDelivered = getBoolean(record, ["is_delivered", "delivered"]);

  if (isDelivered === true || getString(record, ["delivered_at"])) {
    return "delivered";
  }

  return "sent";
}

function formatConversationTimestamp(timestamp: number): string {
  if (!timestamp) {
    return "";
  }

  const date = new Date(timestamp);
  const now = new Date();

  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();

  if (sameDay) {
    return date.toLocaleTimeString(undefined, {
      hour: activeConversationTimeFormat === "24h" ? "2-digit" : "numeric",
      minute: "2-digit",
      hour12: activeConversationTimeFormat === "12h",
    });
  }

  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);

  const isYesterday =
    date.getFullYear() === yesterday.getFullYear() &&
    date.getMonth() === yesterday.getMonth() &&
    date.getDate() === yesterday.getDate();

  if (isYesterday) {
    return "Yesterday";
  }

  const sameYear = date.getFullYear() === now.getFullYear();

  return date.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    ...(sameYear ? {} : { year: "numeric" }),
  });
}

async function loadRoomLiveMetrics(
  roomIds: string[],
): Promise<Map<string, boolean>> {
  const result = new Map<string, boolean>();
  if (roomIds.length === 0) return result;

  const uniqueRoomIds = Array.from(new Set(roomIds.filter(Boolean)));
  const now = Date.now();
  const fiveMinuteCutoff = new Date(now - LIVE_WINDOW_MS).toISOString();

  const [messagesResult, roomCapacityResult] = await Promise.all([
    supabase
      .from("room_messages")
      .select("room_id, sender_id, created_at")
      .in("room_id", uniqueRoomIds)
      .gte("created_at", fiveMinuteCutoff)
      .is("deleted_at", null)
      .order("created_at", { ascending: false })
      .limit(Math.min(Math.max(uniqueRoomIds.length * 60, 500), 5000)),
    supabase
      .from("rooms")
      .select("id,max_participants")
      .in("id", uniqueRoomIds),
  ]);

  if (messagesResult.error) {
    console.warn(
      "[1Go Messages] Room live metrics unavailable:",
      messagesResult.error,
    );
    return result;
  }
  if (roomCapacityResult.error) {
    console.warn(
      "[1Go Messages] Room capacity metrics unavailable:",
      roomCapacityResult.error.message,
    );
    // Fail closed: do not advertise a room as LIVE when its join capacity
    // cannot be verified.
    return result;
  }

  const byRoom = new Map<
    string,
    { timestamps: number[]; senders: Set<string> }
  >();
  for (const raw of messagesResult.data ?? []) {
    if (!isRecord(raw)) continue;
    const roomId = getString(raw, ["room_id"]);
    const senderId = getString(raw, ["sender_id"]);
    const createdAt = getDateValue(raw, ["created_at"]);
    if (!roomId || !createdAt) continue;
    const bucket = byRoom.get(roomId) ?? {
      timestamps: [],
      senders: new Set<string>(),
    };
    bucket.timestamps.push(createdAt);
    if (senderId) bucket.senders.add(senderId);
    byRoom.set(roomId, bucket);
  }

  const maxByRoom = new Map<string, number>();
  for (const raw of roomCapacityResult.data ?? []) {
    if (!isRecord(raw)) continue;
    const roomId = getString(raw, ["id"]);
    if (roomId) maxByRoom.set(roomId, getNumber(raw, ["max_participants"]));
  }

  // Room membership count is obtained from the same database RPC used by the
  // room screens, so a full room never receives a LIVE badge.
  const fullCapacityCounts = await Promise.all(
    uniqueRoomIds
      .filter((roomId) => (maxByRoom.get(roomId) ?? 0) > 0)
      .map(async (roomId) => {
        try {
          const { data, error } = await (supabase as any).rpc(
            "get_room_participant_count",
            { p_room_id: roomId },
          );
          return [roomId, error ? Number.NaN : Number(data)] as const;
        } catch {
          return [roomId, Number.NaN] as const;
        }
      }),
  );
  const participantCountByRoom = new Map<string, number>(fullCapacityCounts);

  for (const roomId of uniqueRoomIds) {
    const maxParticipants = maxByRoom.get(roomId) ?? 0;
    const participantCount = participantCountByRoom.get(roomId);
    const hasCapacity =
      maxParticipants <= 0 ||
      (Number.isFinite(participantCount) &&
        participantCount! < maxParticipants);
    if (!hasCapacity) {
      result.set(roomId, false);
      continue;
    }

    const bucket = byRoom.get(roomId);
    if (!bucket) {
      result.set(roomId, false);
      continue;
    }
    const messagesLastMinute = bucket.timestamps.filter(
      (time) => time >= now - LIVE_RECENT_WINDOW_MS,
    ).length;
    result.set(
      roomId,
      bucket.timestamps.length >= LIVE_MIN_MESSAGES_5M &&
        bucket.senders.size >= LIVE_MIN_UNIQUE_USERS_5M &&
        messagesLastMinute >= LIVE_MIN_MESSAGES_1M,
    );
  }
  return result;
}

function getRoomStatus(
  room: DynamicRecord,
): "Live now" | "Upcoming" | "Active" {
  const now = Date.now();

  const start = getDateValue(room, ["start_time"]);
  const expires = getDateValue(room, ["expires_at"]);

  if (start > now) {
    return "Upcoming";
  }

  if (!expires || expires > now) {
    return "Live now";
  }

  return "Active";
}

function getRouteParam(
  value: string | string[] | undefined,
): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

function stripForwardSourceMessageIds(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((entry) => stripForwardSourceMessageIds(entry));
  }
  if (!isRecord(value)) return value;

  const sourceMessageIdKeys = new Set([
    "forwardedfrommessageid",
    "forwarded_from_message_id",
    "sourcemessageid",
    "source_message_id",
    "messageid",
    "message_id",
    "roommessageid",
    "room_message_id",
    "privatemessageid",
    "private_message_id",
  ]);
  const safe: DynamicRecord = {};
  for (const [key, child] of Object.entries(value)) {
    if (sourceMessageIdKeys.has(key.toLowerCase())) continue;
    safe[key] = stripForwardSourceMessageIds(child);
  }
  return safe;
}

function decodeForwardPayload(
  value: string | undefined,
): ForwardPayload | null {
  if (!value) {
    return null;
  }

  try {
    const decoded = JSON.parse(decodeURIComponent(value));

    if (!decoded?.id) {
      return null;
    }

    return {
      id: String(decoded.id),
      roomId: String(decoded.roomId || ""),
      messageType: String(decoded.messageType || "text"),
      messageBody:
        typeof decoded.messageBody === "string" ? decoded.messageBody : null,
      mediaPath:
        typeof decoded.mediaPath === "string" ? decoded.mediaPath : null,
      sourceType: decoded.sourceType === "private" ? "private" : "room",
      sourceBucket:
        typeof decoded.sourceBucket === "string"
          ? decoded.sourceBucket
          : "room-media",
      sourceRoomId:
        typeof decoded.sourceRoomId === "string" ? decoded.sourceRoomId : null,
      sourceRoomName:
        typeof decoded.sourceRoomName === "string"
          ? decoded.sourceRoomName
          : null,
      sourceRoomImageUrl:
        typeof decoded.sourceRoomImageUrl === "string"
          ? decoded.sourceRoomImageUrl
          : null,
      sourceChatId:
        typeof decoded.sourceChatId === "string" ? decoded.sourceChatId : null,
      sourceChatName:
        typeof decoded.sourceChatName === "string"
          ? decoded.sourceChatName
          : null,
      sourceSenderId:
        typeof decoded.sourceSenderId === "string"
          ? decoded.sourceSenderId
          : null,
      sourceSenderName:
        typeof decoded.sourceSenderName === "string"
          ? decoded.sourceSenderName
          : null,
      attachmentKind:
        decoded.attachmentKind === "document" ||
        decoded.attachmentKind === "location"
          ? decoded.attachmentKind
          : null,
      attachmentMetadata: isRecord(decoded.attachmentMetadata)
        ? decoded.attachmentMetadata
        : null,
      messageMeta: isRecord(decoded.messageMeta) ? decoded.messageMeta : null,
      audioDurationMs: Number.isFinite(Number(decoded.audioDurationMs))
        ? Number(decoded.audioDurationMs)
        : null,
      isAnonymous: Boolean(decoded.isAnonymous),
      viewOnce: Boolean(decoded.viewOnce),
    };
  } catch {
    return null;
  }
}

function truncatePreview(value: string, maxLength = 52): string {
  const normalized = value.replace(/\s+/g, " ").trim();

  if (normalized.length <= maxLength) {
    return normalized;
  }

  return `${normalized.slice(0, Math.max(1, maxLength - 3)).trim()}...`;
}

async function loadConversationPreferences(
  userId: string,
): Promise<Record<SelectionKey, ConversationPreference> | null> {
  const output: Record<SelectionKey, ConversationPreference> = {};

  try {
    const { data, error } = await (supabase as any)
      .from(CONVERSATION_PREFERENCES_TABLE)
      .select(
        "conversation_type, conversation_id, is_archived, is_favorite, is_deleted",
      )
      .eq("user_id", userId);

    if (error) {
      console.warn(
        "[1Go Messages] Conversation preferences unavailable:",
        error,
      );
      return null;
    }

    for (const row of data ?? []) {
      if (!isRecord(row)) continue;
      const kind = getString(row, [
        "conversation_type",
      ]) as ConversationKind | null;
      const id = getString(row, ["conversation_id"]);
      if (!kind || !id || (kind !== "room" && kind !== "message")) continue;
      output[`${kind}:${id}`] = {
        isArchived: getBoolean(row, ["is_archived"]) ?? false,
        isFavorite: getBoolean(row, ["is_favorite"]) ?? false,
        isDeleted: getBoolean(row, ["is_deleted"]) ?? false,
      };
    }
  } catch (error) {
    console.warn(
      "[1Go Messages] Failed to load conversation preferences:",
      error,
    );
    return null;
  }

  return output;
}

async function upsertConversationPreference(
  userId: string,
  kind: ConversationKind,
  conversationId: string,
  patch: Partial<ConversationPreference>,
): Promise<ConversationPreference> {
  const payload = {
    user_id: userId,
    conversation_type: kind,
    conversation_id: conversationId,
    is_archived: patch.isArchived ?? false,
    is_favorite: patch.isFavorite ?? false,
    is_deleted: patch.isDeleted ?? false,
  };

  const { data, error } = await (supabase as any)
    .from(CONVERSATION_PREFERENCES_TABLE)
    .upsert(payload, {
      onConflict: "user_id,conversation_type,conversation_id",
    })
    .select("is_archived, is_favorite, is_deleted")
    .single();

  if (error) throw error;

  return {
    isArchived: Boolean(data?.is_archived),
    isFavorite: Boolean(data?.is_favorite),
    isDeleted: Boolean(data?.is_deleted),
  };
}

/* ============================================================
   SCREEN
============================================================ */

export default function MessagesScreen() {
  const colorScheme = useColorScheme();
  const { width } = useWindowDimensions();
  const colors: ThemeColors =
    colorScheme === "dark"
      ? themes.electricAzure.dark
      : themes.electricAzure.light;
  const isDark = colorScheme === "dark";
  const { session } = useAuth();
  const [, setTimeFormatPreference] = useState<TimeFormatPreference>("12h");
  const params = useLocalSearchParams<{
    tab?: string | string[];
    filter?: string | string[];
    forward?: string | string[];
    shareRoom?: string | string[];
  }>();

  const [activeTab, setActiveTab] = useState<"all" | "rooms" | "messages">(
    "all",
  );
  const activeTabRef = useRef<"all" | "rooms" | "messages">("all");
  const [conversationFilter, setConversationFilter] =
    useState<ConversationFilter>("all");
  const [conversationPreferences, setConversationPreferences] = useState<
    Record<SelectionKey, ConversationPreference>
  >({});
  const [selectedConversations, setSelectedConversations] = useState<
    Set<SelectionKey>
  >(new Set());
  const [selectionBusy, setSelectionBusy] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");

  const [joinedRooms, setJoinedRooms] = useState<RoomConversation[]>([]);
  const loadJoinedRoomsRef = useRef<
    ((userId: string) => Promise<RoomConversation[]>) | null
  >(null);
  const [suggestedRooms, setSuggestedRooms] = useState<SuggestedRoom[]>([]);
  const [privateMessages, setPrivateMessages] = useState<PrivateConversation[]>(
    [],
  );
  const [draftPreviews, setDraftPreviews] = useState<Record<string, string>>(
    {},
  );

  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [isRefreshingSuggestedRooms, setIsRefreshingSuggestedRooms] =
    useState(false);
  const [unreadNotificationCount, setUnreadNotificationCount] = useState(0);

  const [forwardPayload, setForwardPayload] = useState<ForwardPayload | null>(
    null,
  );
  const [shareRoomPayload, setShareRoomPayload] =
    useState<ShareRoomPayload | null>(null);
  const [selectedForwardDestination, setSelectedForwardDestination] =
    useState<ForwardDestination | null>(null);
  const [forwarding, setForwarding] = useState(false);

  const horizontalPadding = Math.max(18, Math.min(26, width * 0.06));

  const currentUserId = session?.userId ?? null;

  const refreshDraftPreviews = useCallback(async () => {
    if (!currentUserId) {
      setDraftPreviews({});
      return;
    }
    try {
      const allKeys = await AsyncStorage.getAllKeys();
      const privatePrefix = `${PRIVATE_DRAFT_STORAGE_PREFIX}${currentUserId}:`;
      const roomPrefix = `${ROOM_DRAFT_STORAGE_PREFIX}${currentUserId}:`;
      const draftKeys = allKeys.filter(
        (key) => key.startsWith(privatePrefix) || key.startsWith(roomPrefix),
      );
      if (!draftKeys.length) {
        setDraftPreviews({});
        return;
      }
      const pairs = await AsyncStorage.multiGet(draftKeys);
      const next: Record<string, string> = {};
      for (const [key, value] of pairs) {
        if (!value?.trim()) continue;
        if (key.startsWith(privatePrefix)) {
          next[`message:${key.slice(privatePrefix.length)}`] = value;
        } else if (key.startsWith(roomPrefix)) {
          next[`room:${key.slice(roomPrefix.length)}`] = value;
        }
      }
      setDraftPreviews(next);
    } catch (error) {
      console.warn("[1Go Messages] Draft previews unavailable:", error);
    }
  }, [currentUserId]);

  useFocusEffect(
    useCallback(() => {
      void refreshDraftPreviews();
      return undefined;
    }, [refreshDraftPreviews]),
  );
  const userIdRef = useRef<string | null>(currentUserId);
  const suggestedRoomRequestVersionRef = useRef(0);
  const joinedRoomIdsRef = useRef<Set<string>>(new Set());
  const privateChatIdsRef = useRef<Set<string>>(new Set());
  const realtimeChannelRef = useRef<any>(null);
  const suppressNextPressRef = useRef(false);
  const lastScrollYRef = useRef(0);
  const lastSavedScrollYRef = useRef(0);
  const scrollRef = useRef<ScrollView | null>(null);
  const messagesCacheHydratedForUserRef = useRef<string | null>(null);
  const lastPersistedMessagesSnapshotRef = useRef<string>("");
  const messagesSnapshotWriteVersionRef = useRef(0);
  const lastBackPressAtRef = useRef(0);
  const filterHiddenRef = useRef(false);
  const filterBarHeight = useRef(new Animated.Value(44)).current;
  const selectionEntrance = useRef(new Animated.Value(0)).current;

  const tabSwipeResponder = useRef(
    PanResponder.create({
      onMoveShouldSetPanResponder: (_event, gestureState) => {
        const horizontal = Math.abs(gestureState.dx);
        const vertical = Math.abs(gestureState.dy);
        return horizontal > 18 && horizontal > vertical * 1.25;
      },
      onPanResponderRelease: (_event, gestureState) => {
        const horizontal = gestureState.dx;

        if (Math.abs(horizontal) < 45) {
          return;
        }

        exitSelection();

        const tabOrder = ["all", "rooms", "messages"] as const;
        const currentIndex = tabOrder.indexOf(activeTabRef.current);
        const direction = horizontal < 0 ? 1 : -1;
        const nextIndex = Math.max(
          0,
          Math.min(tabOrder.length - 1, currentIndex + direction),
        );

        if (nextIndex !== currentIndex) {
          setActiveTab(tabOrder[nextIndex]);
        }
      },
    }),
  ).current;

  useEffect(() => {
    if (selectedConversations.size > 0) {
      selectionEntrance.setValue(0);
      Animated.spring(selectionEntrance, {
        toValue: 1,
        friction: 7,
        tension: 85,
        useNativeDriver: true,
      }).start();
    } else {
      selectionEntrance.setValue(0);
    }
  }, [selectedConversations.size, selectionEntrance]);

  useEffect(() => {
    activeTabRef.current = activeTab;
  }, [activeTab]);

  useEffect(() => {
    userIdRef.current = currentUserId;
  }, [currentUserId]);

  // Keep the Messages notification badge in sync with the same unread
  // notifications query and realtime updates used by the For You header.
  const loadUnreadNotificationCount = useCallback(async () => {
    if (!currentUserId) {
      setUnreadNotificationCount(0);
      return;
    }

    const { count, error } = await (supabase as any)
      .from("notifications")
      .select("id", { count: "exact", head: true })
      .eq("user_id", currentUserId)
      .is("read_at", null);

    if (error) {
      console.warn(
        "[1Go Messages] Unread notification count unavailable:",
        error.message,
      );
      return;
    }

    setUnreadNotificationCount(count ?? 0);
  }, [currentUserId]);

  useEffect(() => {
    if (!currentUserId) {
      setUnreadNotificationCount(0);
      return;
    }

    void loadUnreadNotificationCount();

    const channel = supabase
      .channel(`messages-notifications-${currentUserId}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "notifications",
          filter: `user_id=eq.${currentUserId}`,
        },
        (payload) => {
          void loadUnreadNotificationCount();
          const changed = (payload?.new || payload?.old || {}) as Record<
            string,
            any
          >;
          if (
            currentUserId &&
            (changed.room_id || changed.entity_type === "room") &&
            ["reply", "mention"].includes(String(changed.type || ""))
          ) {
            void loadJoinedRoomsRef
              .current?.(currentUserId)
              .catch((error) =>
                console.warn(
                  "[1Go Messages] Room highlight refresh failed:",
                  error,
                ),
              );
          }
        },
      )
      .subscribe();

    const fallbackPoll = setInterval(() => {
      void loadUnreadNotificationCount();
      if (currentUserId) {
        void loadJoinedRoomsRef
          .current?.(currentUserId)
          .catch((error) =>
            console.warn(
              "[1Go Messages] Room highlight fallback refresh failed:",
              error,
            ),
          );
      }
    }, 45000);

    return () => {
      clearInterval(fallbackPoll);
      void supabase.removeChannel(channel);
    };
  }, [currentUserId, loadUnreadNotificationCount]);

  // Recheck immediately whenever Messages becomes the active screen. The
  // realtime subscription and fallback poll keep it updated while mounted,
  // while this focus refresh prevents a stale badge after returning from
  // Notifications or switching back to the Messages tab.
  useFocusEffect(
    useCallback(() => {
      void loadUnreadNotificationCount();
      return undefined;
    }, [loadUnreadNotificationCount]),
  );

  useFocusEffect(
    useCallback(() => {
      let active = true;
      void (async () => {
        try {
          const { data, error } = await supabase.auth.getUser();
          if (error) throw error;
          const savedFormat: TimeFormatPreference =
            data.user?.user_metadata?.time_format === "24h" ? "24h" : "12h";
          if (active) {
            activeConversationTimeFormat = savedFormat;
            setTimeFormatPreference(savedFormat);
          }
        } catch (error) {
          console.warn(
            "[1Go Messages] Time format preference unavailable:",
            error,
          );
        }
      })();
      return () => {
        active = false;
      };
    }, []),
  );

  useEffect(() => {
    joinedRoomIdsRef.current = new Set(joinedRooms.map((room) => room.id));
    privateChatIdsRef.current = new Set(
      privateMessages.map((message) => message.id),
    );
  }, [joinedRooms, privateMessages]);

  useEffect(() => {
    const onBackPress = () => {
      const now = Date.now();
      const elapsed = now - lastBackPressAtRef.current;

      if (elapsed < 2000) {
        BackHandler.exitApp();
        return true;
      }

      lastBackPressAtRef.current = now;
      ToastAndroid.show("Press back again to exit", ToastAndroid.SHORT);
      return true;
    };

    const subscription = BackHandler.addEventListener(
      "hardwareBackPress",
      onBackPress,
    );

    return () => subscription.remove();
  }, []);

  /* ==========================================================
     LOAD JOINED ROOMS
  ========================================================== */

  const loadJoinedRooms = useCallback(
    async (userId: string): Promise<RoomConversation[]> => {
      let memberships: any[] = [];
      const membershipResult = await supabase
        .from("room_members")
        .select("*")
        .eq("user_id", userId)
        .eq("status", "active");

      if (membershipResult.error?.code === "42703") {
        const fallbackMembershipResult = await supabase
          .from("room_members")
          .select("*")
          .eq("user_id", userId)
          .eq("status", "active");

        if (fallbackMembershipResult.error) {
          throw fallbackMembershipResult.error;
        }

        memberships = (fallbackMembershipResult.data ?? []) as any[];
      } else {
        if (membershipResult.error) {
          throw membershipResult.error;
        }

        memberships = (membershipResult.data ?? []) as any[];
      }

      const roomIds = (memberships ?? [])
        .map((membership) => membership.room_id)
        .filter((id): id is string => typeof id === "string");

      if (roomIds.length === 0) {
        setJoinedRooms([]);
        return [];
      }

      const messageLimit = Math.min(Math.max(roomIds.length * 20, 250), 1000);

      /*
       * Resolve the exact room metrics before the conversation rows are
       * rendered. This prevents the UI from ever rendering 0 first and then
       * replacing it with the real number in a background pass.
       */
      const roomMetricPromises = roomIds.map(async (roomId) => {
        const [messageCountResult, peopleCountResult] = await Promise.all([
          supabase
            .from("room_messages")
            .select("id", { count: "exact", head: true })
            .eq("room_id", roomId)
            .is("deleted_at", null),
          supabase
            .from("room_members")
            .select("user_id", { count: "exact", head: true })
            .eq("room_id", roomId)
            .eq("status", "active"),
        ]);

        return {
          id: roomId,
          messageCount:
            typeof messageCountResult.count === "number"
              ? messageCountResult.count
              : null,
          people:
            typeof peopleCountResult.count === "number"
              ? peopleCountResult.count
              : null,
        };
      });

      const [
        roomsResult,
        messagesResult,
        roomMetricResults,
        liveMetrics,
        roomHighlightsResult,
      ] = await Promise.all([
        supabase.from("rooms").select("*").in("id", roomIds),
        supabase
          .from("room_messages")
          .select("*")
          .in("room_id", roomIds)
          .order("created_at", { ascending: false })
          .limit(messageLimit),
        Promise.all(roomMetricPromises),
        loadRoomLiveMetrics(roomIds),
        (supabase as any)
          .from("notifications")
          .select("id,room_id,room_message_id,type,created_at,read_at")
          .eq("user_id", userId)
          .in("room_id", roomIds)
          .in("type", ["reply", "mention"])
          .is("read_at", null)
          .not("room_message_id", "is", null)
          .order("created_at", { ascending: false })
          .limit(500),
      ]);

      const roomMetrics = new Map(
        roomMetricResults.map((metric) => [metric.id, metric]),
      );

      if (roomsResult.error) {
        throw roomsResult.error;
      }

      if (messagesResult.error) {
        console.warn(
          "[1Go Messages] Room message preview unavailable:",
          messagesResult.error,
        );
      }

      const latestByRoom = new Map<string, DynamicRecord>();
      const roomMessagesByRoom = new Map<string, DynamicRecord[]>();

      for (const raw of messagesResult.data ?? []) {
        if (!isRecord(raw)) {
          continue;
        }

        const roomId = getString(raw, ["room_id"]);

        if (!roomId) {
          continue;
        }

        if (!latestByRoom.has(roomId)) {
          latestByRoom.set(roomId, raw);
        }

        const existing = roomMessagesByRoom.get(roomId) ?? [];
        existing.push(raw);
        roomMessagesByRoom.set(roomId, existing);
      }

      const roomHighlightsByRoom = new Map<string, RoomHighlightItem[]>();
      if (!roomHighlightsResult.error) {
        for (const row of roomHighlightsResult.data ?? []) {
          const roomId = getString(row, ["room_id"]);
          const messageId = getString(row, ["room_message_id"]);
          const kind = getString(row, ["type"]);
          if (!roomId || !messageId || (kind !== "reply" && kind !== "mention"))
            continue;
          const items = roomHighlightsByRoom.get(roomId) ?? [];
          const existingIndex = items.findIndex(
            (item) => item.messageId === messageId,
          );
          const nextItem: RoomHighlightItem = {
            id: getString(row, ["id"]) ?? `highlight-${kind}-${messageId}`,
            messageId,
            kind,
            createdAt: getString(row, ["created_at"]) ?? "",
          };
          if (existingIndex < 0) {
            items.push(nextItem);
          } else if (
            items[existingIndex].kind === "mention" &&
            kind === "reply"
          ) {
            items[existingIndex] = nextItem;
          }
          roomHighlightsByRoom.set(roomId, items);
        }
      } else {
        console.warn(
          "[1Go Messages] Room reply/mention link metadata unavailable:",
          roomHighlightsResult.error.message,
        );
      }

      const latestSenderIds = Array.from(latestByRoom.values())
        .map((raw) => getString(raw, ["sender_id"]))
        .filter((value): value is string => Boolean(value));

      const profileMap = new Map<string, DynamicRecord>();

      if (latestSenderIds.length > 0) {
        const { data: profiles } = await supabase
          .from("profiles")
          .select("*")
          .in("id", Array.from(new Set(latestSenderIds)));

        for (const profile of profiles ?? []) {
          if (!isRecord(profile)) {
            continue;
          }

          const profileId = getString(profile, ["id"]);

          if (profileId) {
            profileMap.set(profileId, profile);
          }
        }
      }

      const roomImageMap = new Map<string, string>();
      await Promise.all(
        ((roomsResult.data ?? []) as unknown as DynamicRecord[]).map(
          async (raw) => {
            const roomId = getString(raw, ["id"]);
            if (!roomId) return;

            const roomImage = await resolveStorageImage(
              getOptionalImageUrl(raw),
              STORAGE_BUCKET,
            );

            if (roomImage) {
              roomImageMap.set(roomId, roomImage);
            }
          },
        ),
      );

      const normalized = (
        (roomsResult.data ?? []) as unknown as DynamicRecord[]
      )
        .map((raw): RoomConversation => {
          const roomId = getString(raw, ["id"]) ?? "";
          const latest = latestByRoom.get(roomId);
          const latestSenderId = latest
            ? getString(latest, ["sender_id"])
            : null;
          const senderProfile = latestSenderId
            ? profileMap.get(latestSenderId)
            : undefined;
          const latestDecoded = latest
            ? decodeMessageBody(getMessageBody(latest))
            : null;
          const latestIsAnonymous = Boolean(
            getBoolean(latest ?? {}, ["is_anonymous", "isAnonymous"]) ||
            latestDecoded?.isAnonymous,
          );
          const senderName = latestIsAnonymous
            ? latestSenderId === userId
              ? "You"
              : "Anonymous"
            : latestSenderId === userId
              ? "You"
              : getString(senderProfile ?? {}, [
                  "display_name",
                  "name",
                  "username",
                ]);
          const lastActivity = getDateValue(latest ?? raw, [
            "created_at",
            "updated_at",
            "start_time",
          ]);

          const roomMessages = roomMessagesByRoom.get(roomId) ?? [];
          const membership = (memberships ?? []).find(
            (candidate: any) => candidate?.room_id === roomId,
          );
          const persistedReadAt = getDateValue(membership ?? {}, [
            "last_read_at",
          ]);
          const sessionReadAt = roomReadAtCache.get(roomId) ?? 0;
          const readAt = Math.max(persistedReadAt, sessionReadAt);

          // The member's saved history-access mode is the authoritative
          // snapshot for this join. When it is absent (older installs using
          // the room-level toggle), fall back to show_history_to_new_members.
          // A room setting changed later must not retroactively change an
          // existing member's saved access window.
          const historyAccessMode = getString(membership ?? {}, [
            "history_access_mode",
          ])?.toLowerCase();
          const joinedAt = getDateValue(membership ?? {}, [
            "joined_at",
            "created_at",
          ]);
          const roomHistoryVisibility = getString(raw, [
            "new_member_history_visibility",
          ])?.toLowerCase();
          const showHistoryToNewMembers = getBoolean(raw, [
            "show_history_to_new_members",
          ]);
          const thirtyDaysMs = 30 * 24 * 60 * 60 * 1000;
          let historyAccessStartsAt = 0;

          if (
            historyAccessMode === "none" ||
            historyAccessMode === "from_joining" ||
            historyAccessMode === "since_joining"
          ) {
            historyAccessStartsAt = joinedAt;
          } else if (historyAccessMode === "last_30_days") {
            historyAccessStartsAt = joinedAt
              ? Math.max(0, joinedAt - thirtyDaysMs)
              : 0;
          } else if (historyAccessMode === "full") {
            historyAccessStartsAt = 0;
          } else if (roomHistoryVisibility === "none") {
            historyAccessStartsAt = joinedAt;
          } else if (roomHistoryVisibility === "last_30_days") {
            historyAccessStartsAt = joinedAt
              ? Math.max(0, joinedAt - thirtyDaysMs)
              : 0;
          } else if (roomHistoryVisibility === "full") {
            historyAccessStartsAt = 0;
          } else if (showHistoryToNewMembers === false) {
            historyAccessStartsAt = joinedAt;
          }

          // For members whose access begins at joining, pre-join messages do
          // not contribute to unread badges or unread mentions. The existing
          // last_read_at marker still takes precedence after they read messages.
          const unreadAfter = Math.max(readAt, historyAccessStartsAt);
          const isUnreadRoomMessage = (message: DynamicRecord) => {
            const senderId = getString(message, ["sender_id"]);
            if (senderId === userId) return false;
            if (!unreadAfter) return true;
            const createdAt = getDateValue(message, ["created_at"]);
            return createdAt > unreadAfter;
          };
          const unread = roomMessages.filter(isUnreadRoomMessage).length;
          const hasUnreadMention = roomMessages.some(
            (message) =>
              isUnreadRoomMessage(message) && getMentionState(message, userId),
          );

          const highlightItems = [
            ...(roomHighlightsByRoom.get(roomId) ?? []),
          ].filter((item) => {
            const createdAt = item.createdAt ? Date.parse(item.createdAt) : 0;
            return (
              !historyAccessStartsAt ||
              !createdAt ||
              createdAt > historyAccessStartsAt
            );
          });

          // Fallback for recent messages created before room_message_id was
          // added to notifications. Use the same encoded reply/mention metadata.
          const ownMessageIds = new Set(
            roomMessages
              .filter((message) => getString(message, ["sender_id"]) === userId)
              .map((message) => getString(message, ["id"]))
              .filter((id): id is string => Boolean(id)),
          );
          for (const message of roomMessages) {
            if (!isUnreadRoomMessage(message)) continue;
            const senderId = getString(message, ["sender_id"]);
            if (!senderId || senderId === userId) continue;
            const decoded = decodeMessageBody(getMessageBody(message));
            const kind =
              decoded.replyToId && ownMessageIds.has(decoded.replyToId)
                ? "reply"
                : (Array.isArray(decoded.mentions)
                      ? decoded.mentions
                      : []
                    ).some((mention) => mention?.userId === userId)
                  ? "mention"
                  : null;
            if (!kind) continue;
            const messageId = getString(message, ["id"]);
            if (!messageId) continue;
            const existingHighlightIndex = highlightItems.findIndex(
              (item) => item.messageId === messageId,
            );
            if (existingHighlightIndex < 0) {
              highlightItems.push({
                id: `derived-${kind}-${messageId}`,
                messageId,
                kind,
                createdAt: getString(message, ["created_at"]) ?? "",
              });
            } else if (
              highlightItems[existingHighlightIndex].kind === "mention" &&
              kind === "reply"
            ) {
              highlightItems[existingHighlightIndex] = {
                id: `derived-${kind}-${messageId}`,
                messageId,
                kind,
                createdAt: getString(message, ["created_at"]) ?? "",
              };
            }
          }
          highlightItems.sort((a, b) => b.createdAt.localeCompare(a.createdAt));

          const isPresenting = (memberships ?? []).some(
            (membership) =>
              membership.room_id === raw.id &&
              ["host", "moderator", "presenter", "creator"].includes(
                membership.role,
              ),
          );

          const roomSearchText = [
            getString(raw, ["name", "title"]),
            getString(raw, ["description"]),
            ...roomMessages.map((message) => getMessagePreview(message)),
          ]
            .filter(Boolean)
            .join(" ")
            .toLowerCase();

          return {
            id: roomId,
            name: getString(raw, ["name", "title"]) ?? "Room",
            description: getString(raw, ["description"]),
            imageUrl: roomImageMap.get(roomId) ?? null,
            preview: latest
              ? truncatePreview(getMessagePreview(latest, senderName), 58)
              : "Join the conversation and meet people",
            time: formatConversationTimestamp(lastActivity),
            lastActivity,
            unread,
            people:
              roomMetrics.get(roomId)?.people ??
              getNumber(raw, ["current_participants", "participants"]),
            maxParticipants:
              getNumber(raw, [
                "max_participants",
                "participant_limit",
                "max_members",
              ]) || null,
            messageCount: roomMetrics.get(roomId)?.messageCount ?? 0,
            status: getRoomStatus(raw),
            isLive: liveMetrics.get(roomId) === true,
            isPresenting,
            hasMention:
              hasUnreadMention ||
              highlightItems.some((item) => item.kind === "mention"),
            hasReply: highlightItems.some((item) => item.kind === "reply"),
            highlightCount: highlightItems.length,
            highlightMessages: highlightItems.slice(0, 100),
            lastMessageIsOwn: latestSenderId === userId,
            lastMessageStatus: getMessageStatus(
              latest,
              latestSenderId === userId,
            ),
            searchText: roomSearchText,
          };
        })
        .filter((room) => room.id.length > 0);

      normalized.sort((a, b) => b.lastActivity - a.lastActivity);
      setJoinedRooms(normalized);

      return normalized;
    },
    [],
  );
  loadJoinedRoomsRef.current = loadJoinedRooms;

  /* ==========================================================
     LOAD PERSONALIZED / ROTATING SUGGESTED ROOMS
  ========================================================== */

  const loadSuggestedRooms = useCallback(
    async (joinedRoomIds: Set<string>, rotate = false) => {
      const requestVersion = ++suggestedRoomRequestVersionRef.current;
      const behaviouralDb = supabase as any;
      const userId = currentUserId;

      // Fetch a broad candidate pool. The discovery RPC supplies authoritative
      // participant counts, while the recommended RPC may include extra room
      // metadata. The client combines both before applying personal ranking.
      const [
        recommendedResult,
        discoverResult,
        interestsResult,
        membershipResult,
        roomMessageResult,
      ] = await Promise.all([
        behaviouralDb.rpc("get_recommended_rooms", {
          p_limit: SUGGESTED_ROOM_CANDIDATE_LIMIT,
        }),
        behaviouralDb.rpc("get_discover_rooms", {
          p_limit: SUGGESTED_ROOM_CANDIDATE_LIMIT,
        }),
        userId
          ? behaviouralDb
              .from("user_interests")
              .select("interest_id")
              .eq("user_id", userId)
              .limit(100)
          : Promise.resolve({ data: [], error: null }),
        userId
          ? behaviouralDb
              .from("room_members")
              .select("*")
              .eq("user_id", userId)
              .limit(MAX_ROOM_BEHAVIOUR_HISTORY)
          : Promise.resolve({ data: [], error: null }),
        userId
          ? behaviouralDb
              .from("room_messages")
              .select("room_id, created_at")
              .eq("sender_id", userId)
              .is("deleted_at", null)
              .order("created_at", { ascending: false })
              .limit(MAX_ROOM_BEHAVIOUR_HISTORY)
          : Promise.resolve({ data: [], error: null }),
      ]);

      if (interestsResult.error) {
        console.warn(
          "[1Go Messages] User interest history unavailable:",
          interestsResult.error.message,
        );
      }
      if (membershipResult.error) {
        console.warn(
          "[1Go Messages] Room membership history unavailable:",
          membershipResult.error.message,
        );
      }
      if (roomMessageResult.error) {
        console.warn(
          "[1Go Messages] Room participation history unavailable:",
          roomMessageResult.error.message,
        );
      }
      if (recommendedResult.error) {
        console.warn(
          "[1Go Messages] Recommended rooms RPC failed:",
          recommendedResult.error.message,
        );
      }
      if (discoverResult.error) {
        console.warn(
          "[1Go Messages] Discover rooms RPC failed:",
          discoverResult.error.message,
        );
      }

      const interestIds = new Set<string>(
        (interestsResult.data ?? [])
          .map((row: DynamicRecord) => getString(row, ["interest_id"]))
          .filter((value: string | null): value is string => Boolean(value)),
      );

      const membershipRows: DynamicRecord[] = (
        membershipResult.data ?? []
      ).filter(isRecord);
      const roomMessageRows: DynamicRecord[] = (
        roomMessageResult.data ?? []
      ).filter(isRecord);

      const membershipByRoom = new Map<
        string,
        { active: boolean; count: number; latestActivity: number }
      >();
      for (const row of membershipRows) {
        const roomId = getString(row, ["room_id"]);
        if (!roomId) continue;
        const existing = membershipByRoom.get(roomId) ?? {
          active: false,
          count: 0,
          latestActivity: 0,
        };
        const status = (getString(row, ["status"]) ?? "").toLowerCase();
        existing.active = existing.active || status === "active";
        existing.count += 1;
        existing.latestActivity = Math.max(
          existing.latestActivity,
          getDateValue(row, ["joined_at", "created_at", "updated_at"]),
        );
        membershipByRoom.set(roomId, existing);
      }

      const authoredMessagesByRoom = new Map<string, number>();
      for (const row of roomMessageRows) {
        const roomId = getString(row, ["room_id"]);
        if (!roomId) continue;
        authoredMessagesByRoom.set(
          roomId,
          (authoredMessagesByRoom.get(roomId) ?? 0) + 1,
        );
      }

      const recommendedRows: DynamicRecord[] = Array.isArray(
        recommendedResult.data,
      )
        ? recommendedResult.data.filter(isRecord)
        : [];
      const discoverRows: DynamicRecord[] = Array.isArray(discoverResult.data)
        ? discoverResult.data.filter(isRecord)
        : [];

      // Merge by room ID without allowing nullable fields from one RPC to erase
      // useful values returned by the other RPC.
      const candidateById = new Map<string, DynamicRecord>();
      const addCandidate = (row: DynamicRecord) => {
        const roomId = getString(row, ["id", "room_id"]);
        if (!roomId) return;
        const merged = { ...(candidateById.get(roomId) ?? {}) };
        for (const [key, value] of Object.entries(row)) {
          if (value !== null && value !== undefined && value !== "") {
            merged[key] = value;
          }
        }
        merged.id = roomId;
        candidateById.set(roomId, merged);
      };
      // Reserve part of the pool for discovery results so a popular-room
      // recommendation list cannot crowd out new rooms before rotation.
      recommendedRows.slice(0, 50).forEach(addCandidate);
      discoverRows.forEach(addCandidate);
      recommendedRows.slice(50).forEach(addCandidate);

      // Older installations or restricted RPC permissions may not return a
      // useful candidate list. Fall back to the public active rooms table.
      if (candidateById.size < 20) {
        const { data: fallbackRooms, error: fallbackError } = await supabase
          .from("rooms")
          .select("*")
          .eq("status", "active")
          .eq("visibility", "public")
          .order("current_participants", { ascending: false })
          .limit(SUGGESTED_ROOM_CANDIDATE_LIMIT);

        if (fallbackError) {
          console.warn(
            "[1Go Messages] Public room fallback failed:",
            fallbackError.message,
          );
        } else {
          (fallbackRooms ?? []).filter(isRecord).forEach(addCandidate);
        }
      }

      const candidateIds = Array.from(candidateById.keys())
        .filter((roomId) => !joinedRoomIds.has(roomId))
        .slice(0, SUGGESTED_ROOM_CANDIDATE_LIMIT);

      if (candidateIds.length === 0) {
        if (requestVersion !== suggestedRoomRequestVersionRef.current) return;
        setSuggestedRooms([]);
        if (userId) {
          const cached = messagesCenterCache.get(userId);
          if (cached) {
            messagesCenterCache.set(userId, {
              ...cached,
              suggestedRooms: [],
              cachedAt: Date.now(),
            });
          }
        }
        return;
      }

      // Load canonical room records for category IDs, visibility, images and
      // participant counts. Only the final ten rooms have image URLs resolved.
      const [canonicalResult, interestNamesResult] = await Promise.all([
        supabase.from("rooms").select("*").in("id", candidateIds),
        interestIds.size
          ? behaviouralDb
              .from("interests")
              .select("id, name")
              .in("id", Array.from(interestIds))
          : Promise.resolve({ data: [], error: null }),
      ]);

      const canonicalById = new Map<string, DynamicRecord>();
      if (canonicalResult.error) {
        console.warn(
          "[1Go Messages] Canonical suggested room lookup failed:",
          canonicalResult.error.message,
        );
      } else {
        (canonicalResult.data ?? []).filter(isRecord).forEach((row) => {
          const roomId = getString(row, ["id"]);
          if (roomId) canonicalById.set(roomId, row);
        });
      }

      const discoverParticipantCounts = new Map<string, number>();
      for (const row of discoverRows) {
        const roomId = getString(row, ["id", "room_id"]);
        const count = getNumber(
          row,
          ["current_participants", "participants"],
          Number.NaN,
        );
        if (roomId && Number.isFinite(count)) {
          discoverParticipantCounts.set(roomId, count);
        }
      }

      const limitedCapacityRoomIds = candidateIds.filter((roomId) => {
        const raw =
          canonicalById.get(roomId) ?? candidateById.get(roomId) ?? {};
        return (
          getNumber(raw, [
            "max_participants",
            "participant_limit",
            "max_members",
          ]) > 0
        );
      });
      const authoritativeParticipantCounts = await loadRoomParticipantCounts(
        limitedCapacityRoomIds,
      );

      const interestNameKeys = new Set<string>();
      if (interestNamesResult.error) {
        console.warn(
          "[1Go Messages] Interest names unavailable for room matching:",
          interestNamesResult.error.message,
        );
      } else {
        for (const row of interestNamesResult.data ?? []) {
          if (!isRecord(row)) continue;
          const key = normalizeRecommendationCategory(getString(row, ["name"]));
          if (key) interestNameKeys.add(key);
        }
      }

      const historyRoomIds = Array.from(
        new Set([...membershipByRoom.keys(), ...authoredMessagesByRoom.keys()]),
      ).slice(0, MAX_ROOM_BEHAVIOUR_HISTORY);

      const historyRoomsResult = historyRoomIds.length
        ? await supabase.from("rooms").select("*").in("id", historyRoomIds)
        : { data: [], error: null };
      if (historyRoomsResult.error) {
        console.warn(
          "[1Go Messages] Past room categories unavailable:",
          historyRoomsResult.error.message,
        );
      }

      const categoryPreferenceWeights = new Map<string, number>();
      const addCategoryPreference = (room: DynamicRecord, weight: number) => {
        const categoryId = getString(room, [
          "category_id",
          "interest_id",
          "topic_id",
        ]);
        const categoryName = getString(room, [
          "category_name",
          "category",
          "topic_name",
        ]);
        if (categoryId) {
          const key = `id:${categoryId}`;
          categoryPreferenceWeights.set(
            key,
            (categoryPreferenceWeights.get(key) ?? 0) + weight,
          );
        }
        const normalizedName = normalizeRecommendationCategory(categoryName);
        if (normalizedName) {
          const key = `name:${normalizedName}`;
          categoryPreferenceWeights.set(
            key,
            (categoryPreferenceWeights.get(key) ?? 0) + weight,
          );
        }
      };

      for (const raw of (historyRoomsResult.data ?? []).filter(isRecord)) {
        const roomId = getString(raw, ["id"]);
        if (!roomId) continue;
        const membership = membershipByRoom.get(roomId);
        const messageCount = authoredMessagesByRoom.get(roomId) ?? 0;
        const membershipWeight = membership ? (membership.active ? 5 : 2) : 0;
        const participationWeight = Math.min(10, messageCount * 0.7);
        const totalWeight = membershipWeight + participationWeight;
        if (totalWeight > 0) addCategoryPreference(raw, totalWeight);
      }

      const now = Date.now();
      const rankedCandidates = candidateIds
        .map((roomId) => {
          const candidate = candidateById.get(roomId) ?? {};
          const canonical = canonicalById.get(roomId) ?? {};
          const raw: DynamicRecord = { ...candidate };
          for (const [key, value] of Object.entries(canonical)) {
            if (value !== null && value !== undefined && value !== "") {
              raw[key] = value;
            }
          }

          const visibility = (
            getString(raw, ["visibility"]) ?? "public"
          ).toLowerCase();
          const rawStatus = (
            getString(raw, ["status"]) ?? "active"
          ).toLowerCase();
          if (
            visibility !== "public" ||
            [
              "deleted",
              "archived",
              "cancelled",
              "canceled",
              "ended",
              "inactive",
              "private",
            ].includes(rawStatus)
          ) {
            return null;
          }

          const normalizedRoom = normalizeSuggestedRoom(raw);
          if (!normalizedRoom.id) return null;

          const categoryId = normalizedRoom.categoryId;
          const categoryKey = normalizeRecommendationCategory(
            normalizedRoom.category,
          );
          const matchingInterestName =
            categoryKey &&
            Array.from(interestNameKeys).some(
              (interestKey) =>
                interestKey === categoryKey ||
                (interestKey.length >= 4 &&
                  categoryKey.includes(interestKey)) ||
                (categoryKey.length >= 4 && interestKey.includes(categoryKey)),
            );
          const explicitInterestScore =
            (categoryId && interestIds.has(categoryId) ? 18 : 0) +
            (matchingInterestName ? 14 : 0);
          const idPreferenceWeight = categoryId
            ? (categoryPreferenceWeights.get(`id:${categoryId}`) ?? 0)
            : 0;
          const namePreferenceWeight = categoryKey
            ? (categoryPreferenceWeights.get(`name:${categoryKey}`) ?? 0)
            : 0;
          const learnedCategoryScore = Math.min(
            20,
            Math.log2(1 + idPreferenceWeight + namePreferenceWeight) * 5,
          );

          const previousMembership = membershipByRoom.get(roomId);
          const previousRoomMessages = authoredMessagesByRoom.get(roomId) ?? 0;
          const previousRoomActivityScore = Math.min(
            7,
            (previousMembership ? 1.5 : 0) + previousRoomMessages * 0.2,
          );
          const cachedParticipantCount =
            discoverParticipantCounts.get(roomId) ??
            getNumber(raw, ["current_participants", "participants"]);
          const maxParticipants = getNumber(raw, [
            "max_participants",
            "participant_limit",
            "max_members",
          ]);
          const measuredParticipantCount =
            authoritativeParticipantCounts.get(roomId);
          const participantCount =
            maxParticipants > 0
              ? measuredParticipantCount
              : cachedParticipantCount;
          // A full room, or a limited room whose member count cannot be
          // verified, must not consume a suggestion slot.
          if (
            maxParticipants > 0 &&
            (!Number.isFinite(participantCount) ||
              participantCount! >= maxParticipants)
          ) {
            return null;
          }
          const safeParticipantCount = Number.isFinite(participantCount)
            ? Number(participantCount)
            : 0;
          const popularityScore = Math.min(
            5,
            Math.log2(1 + Math.max(0, safeParticipantCount)),
          );
          const createdAt = getDateValue(raw, ["created_at", "updated_at"]);
          const ageDays = createdAt
            ? Math.max(0, (now - createdAt) / (24 * 60 * 60 * 1000))
            : 30;
          const freshnessScore = Math.max(0, 4 - ageDays / 7);
          const liveOrUpcomingScore =
            normalizeSuggestedRoom(raw).status === "Live now"
              ? 2.5
              : normalizeSuggestedRoom(raw).status === "Starting soon"
                ? 1.5
                : 0;
          const refreshVariation = rotate ? Math.random() * 2.25 : 0;
          const score =
            explicitInterestScore +
            learnedCategoryScore +
            previousRoomActivityScore +
            popularityScore +
            freshnessScore +
            liveOrUpcomingScore +
            refreshVariation;

          return {
            room: normalizedRoom,
            raw,
            score,
            participantCount: safeParticipantCount,
          };
        })
        .filter(
          (
            item,
          ): item is {
            room: SuggestedRoom;
            raw: DynamicRecord;
            score: number;
            participantCount: number;
          } => Boolean(item),
        )
        .sort((a, b) => b.score - a.score);

      const seenAtByRoom = userId
        ? (suggestedRoomSeenCache.get(userId) ?? new Map<string, number>())
        : new Map<string, number>();
      if (userId && !suggestedRoomSeenCache.has(userId)) {
        suggestedRoomSeenCache.set(userId, seenAtByRoom);
      }

      let selectedCandidates = rankedCandidates;
      if (rotate && userId) {
        const unseen = rankedCandidates.filter((item) => {
          const seenAt = seenAtByRoom.get(item.room.id) ?? 0;
          return !seenAt || now - seenAt > SUGGESTED_ROOM_REPEAT_WINDOW_MS;
        });
        const previouslyShown = rankedCandidates
          .filter((item) => !unseen.includes(item))
          .sort(
            (a, b) =>
              (seenAtByRoom.get(a.room.id) ?? 0) -
                (seenAtByRoom.get(b.room.id) ?? 0) || b.score - a.score,
          );
        selectedCandidates = [...unseen, ...previouslyShown];
      }

      const selected = selectedCandidates.slice(0, SUGGESTED_ROOM_LIMIT);
      const selectedIds = selected.map((item) => item.room.id);
      const imageMap = new Map<string, string>();
      await Promise.all(
        selected.map(async (item) => {
          const imageUrl = await resolveStorageImage(
            getOptionalImageUrl(item.raw),
            STORAGE_BUCKET,
          );
          if (imageUrl) imageMap.set(item.room.id, imageUrl);
        }),
      );

      const liveMetrics = await loadRoomLiveMetrics(selectedIds);
      const normalized: SuggestedRoom[] = selected.map((item) => ({
        ...item.room,
        imageUrl: imageMap.get(item.room.id) ?? null,
        people: formatRoomOccupancy(
          item.participantCount,
          item.room.maxParticipants,
        ),
        maxParticipants: item.room.maxParticipants,
        status: (liveMetrics.get(item.room.id)
          ? "Live now"
          : item.room.status === "Starting soon"
            ? "Starting soon"
            : "Active") as SuggestedRoom["status"],
      }));

      // Ignore older background requests if a newer refresh completed first.
      if (requestVersion !== suggestedRoomRequestVersionRef.current) return;

      // Mark this page of suggestions as shown. On the next explicit refresh,
      // unseen rooms are preferred until the candidate pool has been explored.
      if (userId) {
        for (const room of normalized) {
          seenAtByRoom.set(room.id, now);
        }
        for (const [roomId, seenAt] of seenAtByRoom) {
          if (now - seenAt > 7 * SUGGESTED_ROOM_REPEAT_WINDOW_MS) {
            seenAtByRoom.delete(roomId);
          }
        }
        while (seenAtByRoom.size > 300) {
          const oldest = Array.from(seenAtByRoom.entries()).sort(
            (a, b) => a[1] - b[1],
          )[0];
          if (!oldest) break;
          seenAtByRoom.delete(oldest[0]);
        }
      }

      setSuggestedRooms(normalized);

      if (userId) {
        const cached = messagesCenterCache.get(userId);
        if (cached) {
          messagesCenterCache.set(userId, {
            ...cached,
            suggestedRooms: normalized,
            cachedAt: Date.now(),
          });
        }
      }
    },
    [currentUserId],
  );

  /* ==========================================================
     LOAD PRIVATE MESSAGES
  ========================================================== */

  const loadPrivateMessages = useCallback(
    async (userId: string): Promise<PrivateConversation[] | null> => {
      try {
        const { data: membershipRows, error: membershipError } = await supabase
          .from("private_chat_members")
          .select("*")
          .eq("user_id", userId);

        if (membershipError) {
          throw membershipError;
        }

        const memberships = (membershipRows ?? []).filter(isRecord);

        // A bad/duplicated membership response must never render the same
        // conversation more than once in Messages. The chat ID is the stable
        // identity of a private conversation.
        const chatIds = Array.from(
          new Set(
            memberships
              .map((row) =>
                getString(row, [
                  "chat_id",
                  "private_chat_id",
                  "conversation_id",
                ]),
              )
              .filter((value): value is string => Boolean(value)),
          ),
        );

        if (chatIds.length === 0) {
          setPrivateMessages([]);
          return [];
        }

        const [chatRowsResult, participantRowsResult, messageRowsResult] =
          await Promise.all([
            supabase.from("private_chats").select("*").in("id", chatIds),
            supabase
              .from("private_chat_members")
              .select(
                "user_id, chat_id, profiles(id, display_name, username, profile_photo_url, bio, city)",
              )
              .in("chat_id", chatIds)
              .neq("user_id", userId),
            supabase
              .from("private_messages")
              .select("*")
              .in("chat_id", chatIds)
              .order("created_at", { ascending: false })
              .limit(Math.min(Math.max(chatIds.length * 20, 200), 1000)),
          ]);

        const participantRecords = (participantRowsResult.data ?? []).filter(
          isRecord,
        );

        const otherUserIds = participantRecords
          .map((row) => getString(row, ["user_id"]))
          .filter((value): value is string => Boolean(value));

        const profileMap = new Map<string, DynamicRecord>();

        // First use the actual FK relationship from private_chat_members -> profiles.
        for (const row of participantRecords) {
          const profileValue = isRecord(row.profiles) ? row.profiles : null;
          const profileId = profileValue
            ? getString(profileValue, ["id"])
            : null;

          if (profileId && profileValue) {
            profileMap.set(profileId, profileValue);
          }
        }

        // Fallback: explicitly load the same profile ids when the nested relation
        // is unavailable in the generated Supabase types/runtime response.
        const missingProfileIds = otherUserIds.filter(
          (id) => !profileMap.has(id),
        );

        if (missingProfileIds.length > 0) {
          const { data: profiles, error: profileError } = await supabase
            .from("profiles")
            .select(
              "id, display_name, username, profile_photo_url, bio, city, status",
            )
            .in("id", Array.from(new Set(missingProfileIds)));

          if (profileError) {
            console.warn(
              "[1Go Messages] Could not load private-chat profiles:",
              profileError,
            );
          }

          for (const raw of profiles ?? []) {
            if (!isRecord(raw)) {
              continue;
            }

            const id = getString(raw, ["id"]);

            if (id) {
              profileMap.set(id, raw);
            }
          }
        }

        const resolvedProfileImageMap = new Map<string, string>();
        await Promise.all(
          Array.from(profileMap.entries()).map(async ([profileId, profile]) => {
            const value = getString(profile, [
              "profile_photo_url",
              "avatar_url",
              "photo_url",
              "profile_image_url",
            ]);
            const resolved = await resolveStorageImage(value, "profile-media");
            if (resolved) {
              resolvedProfileImageMap.set(profileId, resolved);
            }
          }),
        );

        if (messageRowsResult.error) {
          console.warn(
            "[1Go Messages] Private message preview unavailable:",
            messageRowsResult.error,
          );
        }

        const latestByChat = new Map<string, DynamicRecord>();
        const messagesByChat = new Map<string, DynamicRecord[]>();

        for (const raw of messageRowsResult.data ?? []) {
          if (!isRecord(raw)) {
            continue;
          }

          const chatId = getString(raw, [
            "chat_id",
            "private_chat_id",
            "conversation_id",
          ]);

          if (!chatId) {
            continue;
          }

          if (!latestByChat.has(chatId)) {
            latestByChat.set(chatId, raw);
          }

          const existing = messagesByChat.get(chatId) ?? [];
          existing.push(raw);
          messagesByChat.set(chatId, existing);
        }

        const normalized = chatIds.map((chatId): PrivateConversation => {
          const member = participantRecords.find(
            (row) =>
              getString(row, [
                "chat_id",
                "private_chat_id",
                "conversation_id",
              ]) === chatId,
          );

          const otherUserId = member ? getString(member, ["user_id"]) : null;
          const profile = otherUserId ? profileMap.get(otherUserId) : undefined;
          const latest = latestByChat.get(chatId);
          const chatRecord = (chatRowsResult.data ?? []).find(
            (raw) => isRecord(raw) && raw.id === chatId,
          );

          const messages = messagesByChat.get(chatId) ?? [];
          const unread = messages.filter((message) => {
            const senderId = getString(message, ["sender_id"]);
            return senderId !== userId && !getString(message, ["read_at"]);
          }).length;

          const lastActivity = getDateValue(latest ?? chatRecord ?? {}, [
            "created_at",
            "updated_at",
            "last_message_at",
          ]);

          const latestSenderId = latest
            ? getString(latest, ["sender_id"])
            : null;

          const resolvedName =
            getString(profile ?? {}, [
              "display_name",
              "full_name",
              "name",
              "username",
            ]) ??
            getString(chatRecord ?? {}, ["name"]) ??
            "1Go User";

          const senderLabel = latestSenderId === userId ? "You" : null;

          const privateSearchText = [
            resolvedName,
            getString(profile ?? {}, ["username"]),
            ...messages.map((message) => getMessagePreview(message)),
          ]
            .filter(Boolean)
            .join(" ")
            .toLowerCase();

          return {
            id: chatId,
            name: resolvedName,
            username: getString(profile ?? {}, ["username"]),
            profilePhotoUrl: otherUserId
              ? (resolvedProfileImageMap.get(otherUserId) ??
                getString(profile ?? {}, [
                  "profile_photo_url",
                  "avatar_url",
                  "photo_url",
                ]))
              : null,
            preview: latest
              ? truncatePreview(getMessagePreview(latest, senderLabel), 58)
              : "Start the conversation",
            time: formatConversationTimestamp(lastActivity),
            unread,
            lastActivity,
            lastMessageIsOwn: latestSenderId === userId,
            lastMessageStatus: getMessageStatus(
              latest,
              latestSenderId === userId,
            ),
            searchText: privateSearchText,
          };
        });

        normalized.sort((a, b) => b.lastActivity - a.lastActivity);

        const pendingDeliveryIds = (messageRowsResult.data ?? [])
          .filter(isRecord)
          .filter((row) => getString(row, ["sender_id"]) !== userId)
          .filter((row) => !getString(row, ["delivered_at"]))
          .map((row) => getString(row, ["id"]))
          .filter((value): value is string => Boolean(value));

        if (pendingDeliveryIds.length) {
          await (supabase as any).rpc("mark_private_messages_delivered", {
            p_message_ids: Array.from(new Set(pendingDeliveryIds)),
          });
        }

        setPrivateMessages(normalized);
        return normalized;
      } catch (error) {
        console.warn("[1Go Messages] Failed to load private messages:", error);
        // Keep the last successfully loaded list. On a network interruption,
        // clearing it here would erase the offline-hydrated conversation rows.
        return null;
      }
    },
    [],
  );

  /* ==========================================================
     LOAD EVERYTHING — PROGRESSIVE / CACHED
  ========================================================== */

  const loadData = useCallback(
    async (mode: "initial" | "refresh" | "background" = "initial") => {
      const userId = session?.userId;

      if (!userId) {
        setIsLoading(false);
        setIsRefreshing(false);
        return;
      }

      try {
        if (mode === "refresh") {
          setIsRefreshing(true);
        } else if (mode === "initial") {
          setIsLoading(true);
        }

        // Restore the persistent conversation snapshot before making any
        // Supabase request. This is what makes a cold offline launch useful;
        // the existing Map above only survives while the JS process is alive.
        if (messagesCacheHydratedForUserRef.current !== userId) {
          if (isExpoGoRuntime()) {
            messagesCacheHydratedForUserRef.current = userId;
          } else {
            try {
              const offlineRecord =
                await getCachedRecord<MessagesCenterOfflineSnapshot>(
                  userId,
                  MESSAGES_OFFLINE_NAMESPACE,
                  MESSAGES_OFFLINE_RECORD_ID,
                );
              const offlineSnapshot = offlineRecord?.data ?? null;

              if (offlineSnapshot) {
                const safeRooms = Array.isArray(offlineSnapshot.rooms)
                  ? offlineSnapshot.rooms
                  : [];
                const safePrivateMessages = Array.isArray(
                  offlineSnapshot.privateMessages,
                )
                  ? offlineSnapshot.privateMessages
                  : [];
                const safeSuggestedRooms = Array.isArray(
                  offlineSnapshot.suggestedRooms,
                )
                  ? offlineSnapshot.suggestedRooms
                  : [];
                const safePreferences: Record<
                  SelectionKey,
                  ConversationPreference
                > =
                  offlineSnapshot.preferences &&
                  typeof offlineSnapshot.preferences === "object"
                    ? offlineSnapshot.preferences
                    : {};
                const cachedSuggestedRooms = safeSuggestedRooms.map((room) => ({
                  ...room,
                  status: "Active" as const,
                }));

                setJoinedRooms(safeRooms);
                setPrivateMessages(safePrivateMessages);
                setSuggestedRooms(cachedSuggestedRooms);
                setConversationPreferences(safePreferences);

                messagesCenterCache.set(userId, {
                  rooms: safeRooms,
                  privateMessages: safePrivateMessages,
                  suggestedRooms: cachedSuggestedRooms,
                  cachedAt: Number(offlineSnapshot.cachedAt) || 0,
                });

                const savedPosition = await getFeedPosition(
                  userId,
                  "messages_center",
                );
                if (savedPosition) {
                  const restoredY = Math.max(0, savedPosition.offsetY || 0);
                  lastScrollYRef.current = restoredY;
                  lastSavedScrollYRef.current = restoredY;
                  requestAnimationFrame(() => {
                    requestAnimationFrame(() => {
                      scrollRef.current?.scrollTo({
                        y: restoredY,
                        animated: false,
                      });
                    });
                  });
                }

                setIsLoading(false);
              }

              messagesCacheHydratedForUserRef.current = userId;
            } catch (cacheError) {
              // Keep the network path usable if local storage has not finished
              // opening yet or a previous cache record cannot be read.
              console.warn(
                "[1Go Offline] Messages snapshot could not be restored:",
                cacheError,
              );
            }
          }
        }

        // Do not issue Supabase list queries while offline. The cached rows
        // above remain visible instead of being replaced by empty results.
        const networkState = await getOfflineNetworkState().catch(() => ({
          isOnline: true,
        }));
        if (!networkState.isOnline) {
          setIsLoading(false);
          setIsRefreshing(false);
          return;
        }

        const [rooms, privateResult, preferences] = await Promise.all([
          loadJoinedRooms(userId),
          loadPrivateMessages(userId),
          loadConversationPreferences(userId),
        ]);

        const privateConversations =
          privateResult ??
          messagesCenterCache.get(userId)?.privateMessages ??
          [];
        const joinedRoomIds = new Set(rooms.map((room) => room.id));

        if (privateResult) {
          setPrivateMessages(privateResult);
        }

        if (preferences) {
          setConversationPreferences(preferences);
        }
        messagesCenterCache.set(userId, {
          rooms,
          privateMessages: privateConversations,
          suggestedRooms:
            messagesCenterCache.get(userId)?.suggestedRooms ?? suggestedRooms,
          cachedAt: Date.now(),
        });
        messagesCacheHydratedForUserRef.current = userId;

        setIsLoading(false);

        // Keep initial/background loading progressive, but complete the room
        // recommendation rotation before ending a pull-to-refresh gesture.
        if (mode === "refresh") {
          await loadSuggestedRooms(joinedRoomIds, true).catch((error) => {
            console.warn(
              "[1Go Messages] Suggested room refresh failed:",
              error,
            );
          });
        } else {
          void loadSuggestedRooms(joinedRoomIds, false).catch((error) => {
            console.warn("[1Go Messages] Suggested room load failed:", error);
          });
        }
      } catch (error) {
        console.error("[1Go Messages] Failed to load message center:", error);

        if (mode !== "background" && !messagesCenterCache.has(userId)) {
          Alert.alert(
            "Unable to load messages",
            "We couldn't load your conversations right now. Please try again.",
          );
        }
      } finally {
        setIsLoading(false);
        setIsRefreshing(false);
      }
    },
    [session?.userId, loadJoinedRooms, loadPrivateMessages, loadSuggestedRooms],
  );

  const refreshSuggestedRooms = useCallback(async () => {
    if (!currentUserId || isRefreshingSuggestedRooms) return;
    setIsRefreshingSuggestedRooms(true);
    try {
      await loadSuggestedRooms(
        new Set(joinedRooms.map((room) => room.id)),
        true,
      );
    } catch (error) {
      console.warn("[1Go Messages] Could not refresh suggested rooms:", error);
    } finally {
      setIsRefreshingSuggestedRooms(false);
    }
  }, [
    currentUserId,
    isRefreshingSuggestedRooms,
    joinedRooms,
    loadSuggestedRooms,
  ]);

  useEffect(() => {
    const userId = session?.userId;

    if (!userId) {
      setIsLoading(false);
      return;
    }

    const cached = messagesCenterCache.get(userId);

    if (cached) {
      setJoinedRooms(cached.rooms);
      setPrivateMessages(cached.privateMessages);
      setSuggestedRooms(cached.suggestedRooms);
      setIsLoading(false);

      const freshEnough = Date.now() - cached.cachedAt < CENTER_CACHE_TTL;

      void loadData(freshEnough ? "background" : "background");
      return;
    }

    void loadData("initial");
  }, [session?.userId, loadData]);

  // Persist the current list after successful loads and realtime changes. The
  // helper keeps a bounded number of image thumbnails and strips remote image
  // URLs from the durable record when they were not saved locally.
  useEffect(() => {
    if (
      !currentUserId ||
      isExpoGoRuntime() ||
      messagesCacheHydratedForUserRef.current !== currentUserId
    ) {
      return;
    }

    messagesCenterCache.set(currentUserId, {
      rooms: joinedRooms,
      privateMessages,
      suggestedRooms,
      cachedAt: Date.now(),
    });

    const signature = JSON.stringify({
      rooms: joinedRooms.map((room) => ({
        ...room,
        isLive: false,
        isPresenting: false,
        status: room.status === "Upcoming" ? "Upcoming" : "Active",
      })),
      privateMessages,
      suggestedRooms: suggestedRooms.map((room) => ({
        ...room,
        status: "Active",
      })),
      preferences: conversationPreferences,
    });
    const accountSignature = `${currentUserId}:${signature}`;
    if (accountSignature === lastPersistedMessagesSnapshotRef.current) {
      return;
    }
    lastPersistedMessagesSnapshotRef.current = accountSignature;
    const writeVersion = ++messagesSnapshotWriteVersionRef.current;

    void (async () => {
      const snapshot = await buildMessagesCenterOfflineSnapshot(currentUserId, {
        rooms: joinedRooms,
        privateMessages,
        suggestedRooms,
        preferences: conversationPreferences,
      });
      // An older media download must not overwrite a newer conversation list.
      if (writeVersion !== messagesSnapshotWriteVersionRef.current) return;
      await cacheRecord(
        currentUserId,
        MESSAGES_OFFLINE_NAMESPACE,
        MESSAGES_OFFLINE_RECORD_ID,
        snapshot,
      );
    })().catch((error) => {
      if (writeVersion === messagesSnapshotWriteVersionRef.current) {
        lastPersistedMessagesSnapshotRef.current = "";
      }
      console.warn(
        "[1Go Offline] Messages snapshot could not be saved:",
        error,
      );
    });
  }, [
    currentUserId,
    joinedRooms,
    privateMessages,
    suggestedRooms,
    conversationPreferences,
  ]);

  // Reconnect refreshes the authoritative list, filling any events missed
  // while the app was disconnected. Until then, the last saved list remains.
  useEffect(() => {
    if (!currentUserId || isExpoGoRuntime()) return;

    return subscribeToOfflineNetwork((state) => {
      if (state.isOnline) {
        void loadData("background");
      }
    });
  }, [currentUserId, loadData]);

  /* ==========================================================
     ROUTE / FORWARD MODE
  ========================================================== */

  const routeForwardValue = getRouteParam(params.forward);
  const routeShareRoomValue = getRouteParam(params.shareRoom);
  const routeTabValue = getRouteParam(params.tab);
  const routeFilterValue = getRouteParam(params.filter);

  useEffect(() => {
    if (
      routeTabValue === "all" ||
      routeTabValue === "rooms" ||
      routeTabValue === "messages"
    ) {
      setActiveTab(routeTabValue);
    } else if (
      routeTabValue === "unread" ||
      routeTabValue === "favorite" ||
      routeTabValue === "archived"
    ) {
      // Backward-compatible support for older links that used `tab` for the filter.
      setConversationFilter(routeTabValue);
    }

    if (
      routeFilterValue === "all" ||
      routeFilterValue === "unread" ||
      routeFilterValue === "favorite" ||
      routeFilterValue === "archived"
    ) {
      setConversationFilter(routeFilterValue);
    }

    if (routeShareRoomValue) {
      const payload = decodeShareRoomPayload(routeShareRoomValue);
      setShareRoomPayload(payload);
      setForwardPayload(null);
      setSelectedForwardDestination(null);
      setActiveTab("all");
      setConversationFilter("all");
    } else if (routeForwardValue) {
      const payload = decodeForwardPayload(routeForwardValue);
      setForwardPayload(payload);
      setShareRoomPayload(null);
      setSelectedForwardDestination(null);
      setActiveTab("all");
      setConversationFilter("all");
    } else {
      setForwardPayload(null);
      setShareRoomPayload(null);
      setSelectedForwardDestination(null);
    }
  }, [routeFilterValue, routeForwardValue, routeShareRoomValue, routeTabValue]);

  /* ==========================================================
     REALTIME MESSAGE CENTER
  ========================================================== */

  useEffect(() => {
    const refreshLiveState = async () => {
      const joinedIds = Array.from(joinedRoomIdsRef.current);
      const suggestedIds = suggestedRooms.map((room) => room.id);
      const roomIds = Array.from(new Set([...joinedIds, ...suggestedIds]));

      if (roomIds.length === 0) return;

      const liveMap = await loadRoomLiveMetrics(roomIds);

      setJoinedRooms((current) =>
        current.map((room) => ({
          ...room,
          isLive: liveMap.get(room.id) === true,
        })),
      );

      setSuggestedRooms((current) =>
        current.map((room) => ({
          ...room,
          status: liveMap.get(room.id)
            ? "Live now"
            : room.status === "Starting soon"
              ? "Starting soon"
              : "Active",
        })),
      );
    };

    void refreshLiveState();
    const interval = setInterval(() => {
      void refreshLiveState();
    }, 30 * 1000);

    return () => clearInterval(interval);
  }, [suggestedRooms.map((room) => room.id).join(",")]);

  useEffect(() => {
    const userId = session?.userId;

    if (!userId) {
      return;
    }

    if (realtimeChannelRef.current) {
      void supabase.removeChannel(realtimeChannelRef.current);
      realtimeChannelRef.current = null;
    }

    const channel = supabase
      .channel(`messages-center-${userId}`)
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "room_messages",
        },
        (payload) => {
          const row = payload.new as DynamicRecord;
          const roomId = getString(row, ["room_id"]);

          if (!roomId || !joinedRoomIdsRef.current.has(roomId)) {
            return;
          }

          const currentUser = userIdRef.current;
          const senderId = getString(row, ["sender_id"]);
          const incomingFromOther = senderId !== currentUser;
          const createdAt = getDateValue(row, ["created_at"]);

          void loadRoomLiveMetrics([roomId]).then((liveMap) => {
            setJoinedRooms((current) => {
              const existing = current.find((room) => room.id === roomId);
              if (!existing) return current;

              const nextRoom: RoomConversation = {
                ...existing,
                preview: truncatePreview(
                  getMessagePreview(
                    row,
                    senderId === currentUser ? "You" : null,
                  ),
                  58,
                ),
                time: formatConversationTimestamp(createdAt),
                lastActivity: createdAt,
                unread: incomingFromOther
                  ? existing.unread + 1
                  : existing.unread,
                hasMention:
                  existing.hasMention ||
                  getMentionState(row, currentUser ?? ""),
                lastMessageIsOwn: senderId === currentUser,
                lastMessageStatus: getMessageStatus(
                  row,
                  senderId === currentUser,
                ),
                searchText:
                  `${existing.searchText} ${getMessagePreview(row)}`.toLowerCase(),
                messageCount: Math.max(0, existing.messageCount + 1),
                isLive: liveMap.get(roomId) === true,
              };

              return [
                nextRoom,
                ...current.filter((room) => room.id !== roomId),
              ];
            });
          });

          const preference = getConversationPreference("room", roomId);
          if (preference.isDeleted && currentUser) {
            const next = { ...preference, isDeleted: false };
            updatePreferenceState(`room:${roomId}`, next);
            void upsertConversationPreference(
              currentUser,
              "room",
              roomId,
              next,
            ).catch(() => undefined);
          }
        },
      )
      .on(
        "postgres_changes",
        {
          event: "UPDATE",
          schema: "public",
          table: "room_messages",
        },
        async (payload) => {
          const row = payload.new as DynamicRecord;
          const roomId = getString(row, ["room_id"]);

          if (!roomId || !joinedRoomIdsRef.current.has(roomId)) {
            return;
          }

          if (getString(row, ["deleted_at"])) {
            const { data } = await supabase
              .from("room_messages")
              .select("*")
              .eq("room_id", roomId)
              .is("deleted_at", null)
              .order("created_at", { ascending: false })
              .limit(1);

            const latest = data?.[0] as DynamicRecord | undefined;
            const createdAt = latest ? getDateValue(latest, ["created_at"]) : 0;

            setJoinedRooms((current) => {
              const existing = current.find((room) => room.id === roomId);

              if (!existing) {
                return current;
              }

              return [
                {
                  ...existing,
                  preview: latest
                    ? truncatePreview(getMessagePreview(latest), 58)
                    : "Join the conversation and meet people",
                  lastActivity: createdAt,
                  time: formatConversationTimestamp(createdAt),
                  messageCount: Math.max(0, existing.messageCount - 1),
                },
                ...current
                  .filter((room) => room.id !== roomId)
                  .sort((a, b) => b.lastActivity - a.lastActivity),
              ];
            });

            return;
          }

          const senderId = getString(row, ["sender_id"]);
          const createdAt = getDateValue(row, ["created_at"]);

          void loadRoomLiveMetrics([roomId]).then((liveMap) => {
            setJoinedRooms((current) => {
              const existing = current.find((room) => room.id === roomId);

              if (!existing) {
                return current;
              }

              const updated = {
                ...existing,
                preview: truncatePreview(
                  getMessagePreview(row, senderId === userId ? "You" : null),
                  58,
                ),
                lastActivity: createdAt,
                time: formatConversationTimestamp(createdAt),
                hasMention: existing.hasMention || getMentionState(row, userId),
                lastMessageIsOwn: senderId === userId,
                lastMessageStatus: getMessageStatus(row, senderId === userId),
                searchText:
                  `${existing.searchText} ${getMessagePreview(row)}`.toLowerCase(),
                isLive: liveMap.get(roomId) === true,
              };

              return [updated, ...current.filter((room) => room.id !== roomId)];
            });
          });
        },
      )
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "private_messages",
        },
        (payload) => {
          const row = payload.new as DynamicRecord;
          const chatId = getString(row, [
            "chat_id",
            "private_chat_id",
            "conversation_id",
          ]);

          if (!chatId || !privateChatIdsRef.current.has(chatId)) {
            return;
          }

          const senderId = getString(row, ["sender_id"]);
          const createdAt = getDateValue(row, ["created_at"]);
          const incomingFromOther = senderId !== userId;

          const preference = getConversationPreference("message", chatId);
          if (preference.isDeleted && userId) {
            const nextPreference = { ...preference, isDeleted: false };
            updatePreferenceState(`message:${chatId}`, nextPreference);
            void upsertConversationPreference(
              userId,
              "message",
              chatId,
              nextPreference,
            ).catch(() => undefined);
          }

          setPrivateMessages((current) => {
            const existing = current.find((message) => message.id === chatId);

            if (!existing) {
              return current;
            }

            const updated = {
              ...existing,
              preview: truncatePreview(
                getMessagePreview(row, senderId === userId ? "You" : null),
                58,
              ),
              lastActivity: createdAt,
              time: formatConversationTimestamp(createdAt),
              unread: incomingFromOther ? existing.unread + 1 : existing.unread,
              lastMessageIsOwn: senderId === userId,
              lastMessageStatus: getMessageStatus(row, senderId === userId),
              searchText:
                `${existing.searchText} ${getMessagePreview(row)}`.toLowerCase(),
            };

            return [
              updated,
              ...current.filter((message) => message.id !== chatId),
            ];
          });

          if (incomingFromOther && row.id) {
            void (supabase as any).rpc("mark_private_messages_delivered", {
              p_message_ids: [row.id],
            });
          }
        },
      )
      .on(
        "postgres_changes",
        {
          event: "UPDATE",
          schema: "public",
          table: "private_messages",
        },
        (payload) => {
          const row = payload.new as DynamicRecord;
          const chatId = getString(row, [
            "chat_id",
            "private_chat_id",
            "conversation_id",
          ]);
          if (!chatId || !privateChatIdsRef.current.has(chatId)) {
            return;
          }

          const updatedAt = getDateValue(row, ["created_at"]);
          const senderId = getString(row, ["sender_id"]);

          setPrivateMessages((current) =>
            current.map((message) =>
              message.id === chatId && updatedAt >= message.lastActivity
                ? {
                    ...message,
                    lastMessageStatus: getMessageStatus(
                      row,
                      senderId === userId,
                    ),
                  }
                : message,
            ),
          );
        },
      )
      .subscribe();

    realtimeChannelRef.current = channel;

    return () => {
      if (realtimeChannelRef.current === channel) {
        realtimeChannelRef.current = null;
      }

      void supabase.removeChannel(channel);
    };
  }, [session?.userId]);

  const getConversationPreference = useCallback(
    (kind: ConversationKind, id: string): ConversationPreference => {
      return (
        conversationPreferences[`${kind}:${id}`] ??
        DEFAULT_CONVERSATION_PREFERENCE
      );
    },
    [conversationPreferences],
  );

  const updatePreferenceState = useCallback(
    (key: SelectionKey, next: ConversationPreference) => {
      setConversationPreferences((current) => ({ ...current, [key]: next }));
    },
    [],
  );

  const enterSelection = useCallback((kind: ConversationKind, id: string) => {
    setSelectedConversations((current) => {
      const next = new Set(current);
      next.add(`${kind}:${id}` as SelectionKey);
      return next;
    });
  }, []);

  const toggleSelection = useCallback((kind: ConversationKind, id: string) => {
    setSelectedConversations((current) => {
      const next = new Set(current);
      const key = `${kind}:${id}` as SelectionKey;
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);

  const exitSelection = useCallback(() => {
    setSelectedConversations(new Set());
  }, []);

  const leaveRooms = useCallback(
    async (roomIds: string[]) => {
      const userId = userIdRef.current;
      if (!userId || roomIds.length === 0) return;
      try {
        setSelectionBusy(true);
        const { error } = await (supabase as any)
          .from("room_members")
          .update({ status: "left" })
          .eq("user_id", userId)
          .in("room_id", roomIds);
        if (error) throw error;

        await Promise.all(
          roomIds.map(async (roomId) => {
            const current = getConversationPreference("room", roomId);
            const next = { ...current, isDeleted: true };
            updatePreferenceState(`room:${roomId}`, next);
            try {
              await upsertConversationPreference(userId, "room", roomId, next);
            } catch (preferenceError) {
              console.warn(
                "[1Go Messages] Could not persist room leave preference:",
                preferenceError,
              );
            }
          }),
        );

        setJoinedRooms((current) =>
          current.filter((room) => !roomIds.includes(room.id)),
        );
        exitSelection();
      } catch (error: any) {
        Alert.alert(
          "Unable to leave room",
          error?.message || "Please try again.",
        );
      } finally {
        setSelectionBusy(false);
      }
    },
    [exitSelection, getConversationPreference, updatePreferenceState],
  );

  const longPressAction = useCallback(
    (kind: ConversationKind, id: string) => {
      // Match the familiar mobile messaging interaction: a long press immediately
      // enters selection mode for that conversation; no system alert/menu is shown.
      suppressNextPressRef.current = true;
      setTimeout(() => {
        suppressNextPressRef.current = false;
      }, 450);
      enterSelection(kind, id);
    },
    [enterSelection],
  );

  /* ==========================================================
     SEARCH + FILTER
  ========================================================== */

  const query = searchQuery.trim().toLowerCase();

  const visibleRooms = useMemo(() => {
    return joinedRooms.filter((room) => {
      const preference = getConversationPreference("room", room.id);
      if (preference.isDeleted) return false;
      if (conversationFilter === "archived") return preference.isArchived;
      if (preference.isArchived) return false;
      if (conversationFilter === "unread" && room.unread <= 0) return false;
      if (conversationFilter === "favorite" && !preference.isFavorite)
        return false;
      if (query && !room.searchText.includes(query)) return false;
      return true;
    });
  }, [joinedRooms, conversationFilter, getConversationPreference, query]);

  const visibleMessages = useMemo(() => {
    return privateMessages.filter((message) => {
      const preference = getConversationPreference("message", message.id);
      if (preference.isDeleted) return false;
      if (conversationFilter === "archived") return preference.isArchived;
      if (preference.isArchived) return false;
      if (conversationFilter === "unread" && message.unread <= 0) return false;
      if (conversationFilter === "favorite" && !preference.isFavorite)
        return false;
      if (query && !message.searchText.includes(query)) return false;
      return true;
    });
  }, [privateMessages, conversationFilter, getConversationPreference, query]);

  const combinedConversations = useMemo<
    Array<
      | { kind: "room"; id: string; activity: number; room: RoomConversation }
      | {
          kind: "message";
          id: string;
          activity: number;
          message: PrivateConversation;
        }
    >
  >(() => {
    const roomItems = visibleRooms.map((room) => ({
      kind: "room" as const,
      id: `room-${room.id}`,
      activity: room.lastActivity,
      room,
    }));

    const messageItems = visibleMessages.map((message) => ({
      kind: "message" as const,
      id: `message-${message.id}`,
      activity: message.lastActivity,
      message,
    }));

    const combined =
      activeTab === "rooms"
        ? roomItems
        : activeTab === "messages"
          ? messageItems
          : [...roomItems, ...messageItems];

    return combined.sort((a, b) => b.activity - a.activity);
  }, [activeTab, visibleRooms, visibleMessages]);

  const hasSearchResults = combinedConversations.length > 0;

  // The number beside the Messages title represents conversations, not
  // individual message rows: one unread person or room contributes one.
  // Archived (and personally deleted) conversations are deliberately excluded.
  const unreadConversationCount = useMemo(
    () =>
      joinedRooms.reduce((count, room) => {
        const preference = getConversationPreference("room", room.id);
        return !preference.isDeleted &&
          !preference.isArchived &&
          room.unread > 0
          ? count + 1
          : count;
      }, 0) +
      privateMessages.reduce((count, message) => {
        const preference = getConversationPreference("message", message.id);
        return !preference.isDeleted &&
          !preference.isArchived &&
          message.unread > 0
          ? count + 1
          : count;
      }, 0),
    [joinedRooms, privateMessages, getConversationPreference],
  );

  // Keep this as the aggregate number of unread messages. It is still used by
  // the Unread filter label and must not be changed to a conversation count.
  const totalUnread =
    joinedRooms.reduce((sum, room) => {
      const p = getConversationPreference("room", room.id);
      return p.isDeleted || p.isArchived ? sum : sum + room.unread;
    }, 0) +
    privateMessages.reduce((sum, message) => {
      const p = getConversationPreference("message", message.id);
      return p.isDeleted || p.isArchived ? sum : sum + message.unread;
    }, 0);

  /* ==========================================================
     NAVIGATION
  ========================================================== */

  const markRoomRead = useCallback((roomId: string) => {
    const readAt = new Date().toISOString();
    roomReadAtCache.set(roomId, Date.now());

    setJoinedRooms((current) =>
      current.map((room) =>
        room.id === roomId
          ? {
              ...room,
              unread: 0,
              hasMention: (Array.isArray(room.highlightMessages)
                ? room.highlightMessages
                : []
              ).some((item) => item?.kind === "mention"),
            }
          : room,
      ),
    );

    const userId = userIdRef.current;
    if (userId) {
      void (supabase as any)
        .from("room_members")
        .update({ last_read_at: readAt })
        .eq("room_id", roomId)
        .eq("user_id", userId)
        .then(
          ({
            error,
          }: {
            error: { code?: string; message?: string } | null;
          }) => {
            if (error && error.code !== "42703") {
              console.warn(
                "[1Go Messages] Could not persist room read state:",
                error,
              );
            }
          },
        );
    }
  }, []);

  const markPrivateRead = useCallback((chatId: string) => {
    privateReadAtCache.set(chatId, Date.now());

    setPrivateMessages((current) =>
      current.map((message) =>
        message.id === chatId
          ? {
              ...message,
              unread: 0,
              lastMessageStatus:
                message.lastMessageIsOwn &&
                message.lastMessageStatus === "delivered"
                  ? "delivered"
                  : message.lastMessageStatus,
            }
          : message,
      ),
    );

    void (supabase as any)
      .rpc("mark_private_messages_read", { p_chat_id: chatId })
      .then(
        ({ error }: { error: { code?: string; message?: string } | null }) => {
          if (error) {
            console.warn(
              "[1Go Messages] Could not persist private read state:",
              error,
            );
          }
        },
      );
  }, []);

  const handleRoomPress = useCallback(
    (roomId: string) => {
      if (suppressNextPressRef.current) {
        suppressNextPressRef.current = false;
        return;
      }

      if (selectedConversations.size > 0) {
        toggleSelection("room", roomId);
        return;
      }

      if (forwardPayload || shareRoomPayload) {
        const selected = joinedRooms.find((room) => room.id === roomId);
        if (selected) {
          setSelectedForwardDestination({
            kind: "room",
            id: roomId,
            label: selected.name,
          });
        }
        return;
      }

      markRoomRead(roomId);
      router.push({
        pathname: "/(app)/room-chat/[id]",
        params: { id: roomId },
      });
    },
    [
      forwardPayload,
      shareRoomPayload,
      joinedRooms,
      markRoomRead,
      selectedConversations.size,
      toggleSelection,
    ],
  );

  const handleConversationPress = useCallback(
    (chatId: string) => {
      if (suppressNextPressRef.current) {
        suppressNextPressRef.current = false;
        return;
      }

      if (selectedConversations.size > 0) {
        toggleSelection("message", chatId);
        return;
      }

      if (forwardPayload || shareRoomPayload) {
        const selected = privateMessages.find(
          (message) => message.id === chatId,
        );
        if (selected) {
          setSelectedForwardDestination({
            kind: "message",
            id: chatId,
            label: selected.name,
          });
        }
        return;
      }

      markPrivateRead(chatId);
      router.push({ pathname: "/(app)/chat/[id]", params: { id: chatId } });
    },
    [
      forwardPayload,
      shareRoomPayload,
      markPrivateRead,
      privateMessages,
      selectedConversations.size,
      toggleSelection,
    ],
  );

  const selectedEntries = useMemo(() => {
    return Array.from(selectedConversations).map((key) => {
      const separator = key.indexOf(":");
      return {
        kind: key.slice(0, separator) as ConversationKind,
        id: key.slice(separator + 1),
      };
    });
  }, [selectedConversations]);

  const selectionContainsOnlyRooms =
    selectedEntries.length > 0 &&
    selectedEntries.every((entry) => entry.kind === "room");

  const applySelectionPreference = useCallback(
    async (
      patchFactory: (current: ConversationPreference) => ConversationPreference,
    ) => {
      const userId = userIdRef.current;
      if (!userId || selectedEntries.length === 0) return;
      try {
        setSelectionBusy(true);
        await Promise.all(
          selectedEntries.map(async ({ kind, id }) => {
            const current = getConversationPreference(kind, id);
            const next = patchFactory(current);
            updatePreferenceState(`${kind}:${id}`, next);
            await upsertConversationPreference(userId, kind, id, next);
          }),
        );
        exitSelection();
      } catch (error: any) {
        Alert.alert(
          "Unable to update selection",
          error?.message || "Please try again.",
        );
      } finally {
        setSelectionBusy(false);
      }
    },
    [
      exitSelection,
      getConversationPreference,
      selectedEntries,
      updatePreferenceState,
    ],
  );

  const archiveSelection = useCallback(() => {
    const shouldUnarchive = conversationFilter === "archived";
    void applySelectionPreference((current) => ({
      ...current,
      isArchived: shouldUnarchive ? false : true,
    }));
  }, [applySelectionPreference, conversationFilter]);

  const favoriteSelection = useCallback(() => {
    const allFavorite = selectedEntries.every(
      ({ kind, id }) => getConversationPreference(kind, id).isFavorite,
    );
    void applySelectionPreference((current) => ({
      ...current,
      isFavorite: !allFavorite,
    }));
  }, [applySelectionPreference, getConversationPreference, selectedEntries]);

  const deleteSelection = useCallback(() => {
    Alert.alert(
      "Remove from Messages?",
      "This removes the selected items from your Messages list. It does not delete the underlying conversations or rooms.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Remove",
          style: "destructive",
          onPress: () => {
            void applySelectionPreference((current) => ({
              ...current,
              isDeleted: true,
            }));
          },
        },
      ],
    );
  }, [applySelectionPreference]);

  const leaveSelectedRooms = useCallback(() => {
    if (!selectionContainsOnlyRooms) return;
    Alert.alert(
      selectedEntries.length === 1 ? "Leave room?" : "Leave rooms?",
      "You will leave the selected rooms.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Leave",
          style: "destructive",
          onPress: () => {
            void leaveRooms(selectedEntries.map((entry) => entry.id));
          },
        },
      ],
    );
  }, [leaveRooms, selectedEntries, selectionContainsOnlyRooms]);

  const handleConversationListScroll = useCallback(
    (event: any) => {
      const y = Math.max(0, Number(event?.nativeEvent?.contentOffset?.y ?? 0));
      const delta = y - lastScrollYRef.current;

      if (y <= 8) {
        if (filterHiddenRef.current) {
          filterHiddenRef.current = false;
          Animated.parallel([
            Animated.timing(filterBarHeight, {
              toValue: 44,
              duration: 180,
              useNativeDriver: false,
            }),
          ]).start();
        }
      } else if (delta > 4 && !filterHiddenRef.current) {
        filterHiddenRef.current = true;
        Animated.timing(filterBarHeight, {
          toValue: 0,
          duration: 180,
          useNativeDriver: false,
        }).start();
      } else if (delta < -4 && filterHiddenRef.current) {
        filterHiddenRef.current = false;
        Animated.timing(filterBarHeight, {
          toValue: 44,
          duration: 180,
          useNativeDriver: false,
        }).start();
      }

      lastScrollYRef.current = y;

      if (
        currentUserId &&
        !isExpoGoRuntime() &&
        Math.abs(y - lastSavedScrollYRef.current) >= 80
      ) {
        lastSavedScrollYRef.current = y;
        void saveFeedPosition(currentUserId, "messages_center", {
          itemId: "conversation-list",
          offsetY: y,
          pageCursor: null,
        }).catch((error) => {
          console.warn(
            "[1Go Offline] Messages scroll position could not be saved:",
            error,
          );
        });
      }
    },
    [filterBarHeight, currentUserId],
  );

  /* ==========================================================
     FORWARDING
  ========================================================== */

  const cancelForward = useCallback(() => {
    setForwardPayload(null);
    setShareRoomPayload(null);
    setSelectedForwardDestination(null);
    router.replace("/(app)/(tabs)/messages");
  }, []);

  const completeShareRoom = useCallback(async () => {
    if (!shareRoomPayload || !selectedForwardDestination || forwarding) return;
    const userId = userIdRef.current;
    if (!userId) return;

    try {
      setForwarding(true);
      const messageBody = `${SHARED_ROOM_MESSAGE_PREFIX}${JSON.stringify({
        id: shareRoomPayload.id,
        name: shareRoomPayload.name,
        description: shareRoomPayload.description,
        imageUrl: shareRoomPayload.imageUrl,
        people: shareRoomPayload.people,
      })}`;

      if (selectedForwardDestination.kind === "message") {
        const { error } = await supabase.from("private_messages").insert({
          chat_id: selectedForwardDestination.id,
          sender_id: userId,
          message_type: "text",
          message_body: messageBody,
          media_url: null,
        });
        if (error) throw error;
      } else {
        const { error } = await (supabase as any).from("room_messages").insert({
          room_id: selectedForwardDestination.id,
          sender_id: userId,
          message_type: "text",
          message_body: messageBody,
          media_url: null,
          is_anonymous: false,
          view_once: false,
        });
        if (error) throw error;
      }

      Alert.alert(
        "Room shared",
        `Sent to ${selectedForwardDestination.label}.`,
      );
      setForwarding(false);
      setShareRoomPayload(null);
      setSelectedForwardDestination(null);
      router.replace("/(app)/(tabs)/messages");
      void loadData("background");
    } catch (error: any) {
      setForwarding(false);
      Alert.alert(
        "Unable to share room",
        error?.message || "The room could not be shared.",
      );
    }
  }, [forwarding, loadData, selectedForwardDestination, shareRoomPayload]);

  const copyForwardedMedia = useCallback(
    async (
      sourcePath: string,
      destinationId: string,
      destinationBucket: "room-media" | "private-chat-media",
    ) => {
      if (!sourcePath) return sourcePath;

      const storageMatch = sourcePath.match(
        /\/storage\/v1\/object\/(?:public|sign|authenticated)\/([^/]+)\/(.+)$/i,
      );
      const sourceBucket =
        storageMatch?.[1] ||
        (forwardPayload?.sourceBucket === "private-chat-media"
          ? "private-chat-media"
          : "room-media");
      let normalizedPath = storageMatch
        ? decodeURIComponent(storageMatch[2].split("?")[0])
        : sourcePath.replace(/^\/+/, "");
      if (normalizedPath.startsWith(`${sourceBucket}/`))
        normalizedPath = normalizedPath.slice(sourceBucket.length + 1);

      const extension =
        (normalizedPath.split("?")[0].split(".").pop() || "bin")
          .toLowerCase()
          .replace(/[^a-z0-9]/g, "") || "bin";
      const destinationPath = `${destinationId}/${userIdRef.current || "user"}/forward-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${extension}`;
      let bytes: ArrayBuffer | null = null;
      let detectedContentType: string | null = null;

      if (storageMatch || !/^https?:\/\//i.test(sourcePath)) {
        // Same-bucket forwarding can use a server-side copy without downloading
        // large media into the React Native JS runtime.
        if (sourceBucket === destinationBucket) {
          const { error: copyError } = await supabase.storage
            .from(sourceBucket)
            .copy(normalizedPath, destinationPath);
          if (!copyError) return destinationPath;
        }
        const { data: signedData, error: signedError } = await supabase.storage
          .from(sourceBucket)
          .createSignedUrl(normalizedPath, 10 * 60);
        if (signedError || !signedData?.signedUrl)
          throw (
            signedError ||
            new Error("The original attachment could not be accessed.")
          );
        const response = await fetch(signedData.signedUrl);
        if (!response.ok)
          throw new Error(
            "The original attachment could not be downloaded for forwarding.",
          );
        bytes = await response.arrayBuffer();
        detectedContentType = response.headers.get("content-type");
      } else {
        // External HTTP attachments are supported too: download and move them
        // into the destination's own bucket so the recipient does not depend on
        // the original external URL remaining available.
        const response = await fetch(sourcePath);
        if (!response.ok)
          throw new Error(
            "The original attachment could not be downloaded for forwarding.",
          );
        bytes = await response.arrayBuffer();
        detectedContentType = response.headers.get("content-type");
      }

      if (!bytes?.byteLength)
        throw new Error("The original attachment was empty.");
      const extensionContentType: Record<string, string> = {
        m4a: "audio/mp4",
        mp3: "audio/mpeg",
        wav: "audio/wav",
        aac: "audio/aac",
        ogg: "audio/ogg",
        mp4: "video/mp4",
        mov: "video/quicktime",
        webm: "video/webm",
        png: "image/png",
        webp: "image/webp",
        jpg: "image/jpeg",
        jpeg: "image/jpeg",
        gif: "image/gif",
        pdf: "application/pdf",
        doc: "application/msword",
        docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        xls: "application/vnd.ms-excel",
        xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        ppt: "application/vnd.ms-powerpoint",
        pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
        txt: "text/plain",
        csv: "text/csv",
        rtf: "application/rtf",
        zip: "application/zip",
        json: "application/json",
      };
      const headerContentType =
        detectedContentType?.split(";")[0]?.trim() || "";
      const contentType =
        headerContentType &&
        headerContentType.toLowerCase() !== "application/octet-stream"
          ? headerContentType
          : extensionContentType[extension] ||
            headerContentType ||
            "application/octet-stream";
      const { error: uploadError } = await supabase.storage
        .from(destinationBucket)
        .upload(destinationPath, bytes, {
          contentType,
          cacheControl: "3600",
          upsert: false,
        });
      if (uploadError) throw uploadError;
      return destinationPath;
    },
    [forwardPayload?.sourceBucket],
  );

  const completeForward = useCallback(async () => {
    if (!forwardPayload || !selectedForwardDestination || forwarding) return;
    if (forwardPayload.viewOnce) {
      Alert.alert(
        "Can't forward this item",
        "View Once messages cannot be forwarded.",
      );
      return;
    }
    const userId = userIdRef.current;
    if (!userId) return;

    try {
      setForwarding(true);
      const originalBody = forwardPayload.messageBody || "";
      const sharedPostPrefix = "\u20631GO_SHARED_POST:";
      const isSharedPost =
        forwardPayload.messageType === "post" ||
        originalBody.startsWith(sharedPostPrefix);
      const decodedSource = isSharedPost
        ? {
            body: originalBody,
            replyToId: null,
            mentions: [],
            kind: null,
            payload: null,
            editedAt: null,
            isAnonymous: false,
            forwardedFrom: null,
          }
        : decodeMessageBody(originalBody);
      const visibleBody = isSharedPost
        ? originalBody
        : (decodedSource.body ?? originalBody);
      const sourceMeta = forwardPayload.messageMeta || {};
      const sourceMetaPayload = isRecord(sourceMeta.payload)
        ? sourceMeta.payload
        : {};
      const decodedPayload = decodedSource.payload || {};
      const forwardedKind =
        (typeof decodedSource.kind === "string" && decodedSource.kind) ||
        (typeof sourceMeta.kind === "string" && sourceMeta.kind) ||
        (typeof sourceMetaPayload.kind === "string" &&
          sourceMetaPayload.kind) ||
        forwardPayload.attachmentKind ||
        null;
      const attachmentKind =
        forwardedKind === "document" || forwardedKind === "location"
          ? forwardedKind
          : null;
      const attachmentMetadata = stripForwardSourceMessageIds({
        ...(isRecord(decodedPayload) ? decodedPayload : {}),
        ...sourceMetaPayload,
        ...(forwardPayload.attachmentMetadata || {}),
      }) as DynamicRecord;

      let forwardedMediaPath = forwardPayload.mediaPath;
      const destinationBucket =
        selectedForwardDestination.kind === "room"
          ? "room-media"
          : "private-chat-media";
      // Documents are stored as text messages with an attachment path. Copy
      // every non-post attachment, regardless of message_type.
      if (forwardedMediaPath && !isSharedPost) {
        forwardedMediaPath = await copyForwardedMedia(
          forwardedMediaPath,
          selectedForwardDestination.id,
          destinationBucket,
        );
      }

      const currentSourceIdentity: DynamicRecord = {
        type: forwardPayload.sourceType === "private" ? "private" : "room",
        roomId:
          forwardPayload.sourceType === "private"
            ? null
            : forwardPayload.sourceRoomId || forwardPayload.roomId || null,
        roomName: forwardPayload.sourceRoomName || null,
        roomImageUrl: forwardPayload.sourceRoomImageUrl || null,
        chatId: forwardPayload.sourceChatId || null,
        chatName: forwardPayload.sourceChatName || null,
        senderId:
          forwardPayload.isAnonymous || decodedSource.isAnonymous
            ? null
            : forwardPayload.sourceSenderId || null,
        senderName:
          forwardPayload.isAnonymous || decodedSource.isAnonymous
            ? "Anonymous"
            : forwardPayload.sourceSenderName || null,
      };

      // If this message was forwarded before, retain its first origin (especially
      // the room name) while also recording the immediate source as forwardedVia.
      let previousOrigin: DynamicRecord | null = isRecord(
        decodedSource.forwardedFrom,
      )
        ? decodedSource.forwardedFrom
        : isRecord(sourceMeta.forwardedFrom)
          ? sourceMeta.forwardedFrom
          : isRecord(sourceMetaPayload.forwardedFrom)
            ? sourceMetaPayload.forwardedFrom
            : null;
      if (!previousOrigin && sourceMetaPayload.forwardedFromRoomId) {
        previousOrigin = {
          type: "room",
          roomId: sourceMetaPayload.forwardedFromRoomId,
          roomName: sourceMetaPayload.forwardedFromRoomName || null,
          senderId: sourceMetaPayload.forwardedFromSenderId || null,
          senderName:
            sourceMetaPayload.forwardedFromSenderName ||
            sourceMetaPayload.forwardedFromName ||
            null,
        };
      } else if (!previousOrigin && sourceMetaPayload.forwardedFromChatId) {
        previousOrigin = {
          type: "private",
          chatId: sourceMetaPayload.forwardedFromChatId,
          chatName: sourceMetaPayload.forwardedFromChatName || null,
          senderId: sourceMetaPayload.forwardedFromSenderId || null,
          senderName:
            sourceMetaPayload.forwardedFromSenderName ||
            sourceMetaPayload.forwardedFromName ||
            null,
        };
      }
      const sourceIdentity = stripForwardSourceMessageIds(
        previousOrigin || currentSourceIdentity,
      ) as DynamicRecord;
      const forwardedVia = previousOrigin ? currentSourceIdentity : null;
      const audioDurationMs =
        forwardPayload.audioDurationMs ??
        (Number.isFinite(Number(sourceMetaPayload.audioDurationMs))
          ? Number(sourceMetaPayload.audioDurationMs)
          : null) ??
        (Number.isFinite(Number(sourceMetaPayload.audioDurationSeconds))
          ? Number(sourceMetaPayload.audioDurationSeconds) * 1000
          : null);

      if (selectedForwardDestination.kind === "message") {
        const privateMarker = "\u20631GO_PRIVATE_META:";
        const separator = "\u2063";
        let messageBody = visibleBody;
        if (isSharedPost) {
          try {
            const snapshot = JSON.parse(
              originalBody.slice(sharedPostPrefix.length),
            );
            messageBody = `${sharedPostPrefix}${JSON.stringify({ ...snapshot, forwardedFrom: sourceIdentity, ...(forwardedVia ? { forwardedVia } : {}) })}`;
          } catch {
            messageBody = originalBody;
          }
        } else {
          const privateMeta = {
            replyToId: null,
            mentions: Array.isArray(decodedSource.mentions)
              ? decodedSource.mentions
              : [],
            editedAt: null,
            deleted: false,
            forwarded: true,
            forwardedFrom: sourceIdentity,
            ...(forwardedVia ? { forwardedVia } : {}),
            kind: forwardedKind,
            payload: {
              ...attachmentMetadata,
              ...(sourceIdentity.roomId
                ? {
                    forwardedFromRoomId: sourceIdentity.roomId,
                    forwardedFromRoomName: sourceIdentity.roomName || null,
                  }
                : {}),
              forwardedFromChatId: sourceIdentity.chatId || null,
              forwardedFromName:
                sourceIdentity.roomName ||
                sourceIdentity.senderName ||
                sourceIdentity.chatName ||
                "another conversation",
              forwardedFromSenderId: sourceIdentity.senderId || null,
              forwardedFromSenderName: sourceIdentity.senderName || null,
              ...(forwardedVia ? { forwardedVia } : {}),
              ...(audioDurationMs != null
                ? {
                    audioDurationMs,
                    audioDurationSeconds: audioDurationMs / 1000,
                  }
                : {}),
            },
          };
          messageBody = `${privateMarker}${encodeURIComponent(JSON.stringify(privateMeta))}${separator}${visibleBody}`;
        }
        const outgoingType = isSharedPost ? "post" : forwardPayload.messageType;
        const { error } = await supabase.from("private_messages").insert({
          chat_id: selectedForwardDestination.id,
          sender_id: userId,
          message_type: outgoingType,
          message_body: messageBody,
          // Documents also have a storage path even though their message_type is text.
          media_url: isSharedPost ? messageBody : forwardedMediaPath,
        });
        if (error) throw error;
      } else {
        const roomMarker = "\u20631GO_META:";
        const separator = "\u2063";
        let messageBody = visibleBody;
        if (isSharedPost) {
          try {
            const snapshot = JSON.parse(
              originalBody.slice(sharedPostPrefix.length),
            );
            messageBody = `${sharedPostPrefix}${JSON.stringify({ ...snapshot, forwardedFrom: sourceIdentity, ...(forwardedVia ? { forwardedVia } : {}) })}`;
          } catch {
            messageBody = originalBody;
          }
        } else {
          const roomMeta = {
            replyToId: null,
            mentions: Array.isArray(decodedSource.mentions)
              ? decodedSource.mentions
              : [],
            editedAt: null,
            isAnonymous: false,
            forwardedFrom: sourceIdentity,
            ...(forwardedVia ? { forwardedVia } : {}),
          };
          messageBody = `${roomMarker}${encodeURIComponent(JSON.stringify(roomMeta))}${separator}${visibleBody}`;
        }
        const roomAttachmentMetadata = {
          ...attachmentMetadata,
          ...(forwardedKind
            ? { kind: forwardedKind, payload: attachmentMetadata }
            : {}),
          ...(audioDurationMs != null
            ? { audioDurationMs, audioDurationSeconds: audioDurationMs / 1000 }
            : {}),
          forwardedFrom: sourceIdentity,
          ...(forwardedVia ? { forwardedVia } : {}),
        };
        const { error } = await (supabase as any).from("room_messages").insert({
          room_id: selectedForwardDestination.id,
          sender_id: userId,
          message_type: isSharedPost ? "post" : forwardPayload.messageType,
          message_body: messageBody || null,
          media_url: forwardedMediaPath,
          attachment_kind: attachmentKind,
          attachment_metadata: roomAttachmentMetadata,
          is_anonymous: false,
          view_once: false,
          ...(audioDurationMs != null
            ? { audio_duration_ms: audioDurationMs }
            : {}),
        });
        if (error) throw error;
      }

      Alert.alert(
        "Message forwarded",
        `Sent to ${selectedForwardDestination.label}.`,
      );
      setForwarding(false);
      setForwardPayload(null);
      setSelectedForwardDestination(null);
      router.replace("/(app)/(tabs)/messages");
      void loadData("background");
    } catch (error: any) {
      setForwarding(false);
      Alert.alert(
        "Unable to forward",
        error?.message || "The message could not be forwarded.",
      );
    }
  }, [
    copyForwardedMedia,
    forwardPayload,
    forwarding,
    loadData,
    router,
    selectedForwardDestination,
  ]);

  /* ==========================================================
     LOADING
  ========================================================== */

  if (isLoading) {
    return (
      <SafeAreaView
        edges={["top"]}
        style={[
          styles.safeArea,
          {
            backgroundColor: colors.background,
          },
        ]}
      >
        <View style={styles.loadingState}>
          <Ionicons
            name="chatbubbles-outline"
            size={30}
            color={colors.primary}
          />

          <Text
            style={[
              styles.loadingTitle,
              {
                color: colors.textPrimary,
              },
            ]}
          >
            Loading your conversations
          </Text>

          <Text
            style={[
              styles.loadingDescription,
              {
                color: colors.textSecondary,
              },
            ]}
          >
            Checking your rooms and messages…
          </Text>
        </View>
      </SafeAreaView>
    );
  }

  /* ==========================================================
     SCREEN
  ========================================================== */

  return (
    <SafeAreaView
      edges={["top"]}
      style={[
        styles.safeArea,
        {
          backgroundColor: colors.background,
        },
      ]}
    >
      <View style={styles.container}>
        <View
          style={[
            styles.header,
            {
              paddingHorizontal: horizontalPadding,
            },
          ]}
        >
          <View style={styles.headerTitleRow}>
            <Text
              style={[
                styles.pageTitle,
                {
                  color: colors.textPrimary,
                },
              ]}
            >
              Messages
            </Text>

            {unreadConversationCount > 0 ? (
              <View
                style={[
                  styles.headerUnreadPill,
                  {
                    backgroundColor: colors.primary,
                  },
                ]}
              >
                <Text style={styles.headerUnreadText}>
                  {unreadConversationCount > 999
                    ? "999+"
                    : unreadConversationCount}
                </Text>
              </View>
            ) : null}
          </View>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${unreadNotificationCount} unread notifications`}
            hitSlop={8}
            onPress={() => router.push("/(app)/notification" as any)}
            style={[
              styles.notificationButton,
              {
                backgroundColor: colors.surface,
                borderColor: colors.border,
              },
            ]}
          >
            <Ionicons
              name="notifications-outline"
              size={25}
              color={colors.textPrimary}
            />
            {unreadNotificationCount > 0 ? (
              <View style={styles.notificationBadge}>
                <Text style={styles.notificationBadgeText}>
                  {unreadNotificationCount > 99
                    ? "99+"
                    : unreadNotificationCount}
                </Text>
              </View>
            ) : null}
          </Pressable>
        </View>

        {/* SEARCH */}

        <View
          style={[
            styles.searchContainer,
            {
              marginHorizontal: horizontalPadding,
              backgroundColor: isDark
                ? colors.surface
                : colors.disabledBackground,
              borderColor: colors.border,
            },
          ]}
        >
          <Ionicons
            name="search-outline"
            size={21}
            color={colors.textSecondary}
          />

          <TextInput
            value={searchQuery}
            onChangeText={setSearchQuery}
            placeholder="Search conversations"
            placeholderTextColor={colors.disabledText}
            returnKeyType="search"
            autoCorrect={false}
            autoCapitalize="none"
            style={[
              styles.searchInput,
              {
                color: colors.textPrimary,
              },
            ]}
          />

          {searchQuery.length > 0 && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Clear search"
              hitSlop={8}
              onPress={() => setSearchQuery("")}
              style={styles.clearButton}
            >
              <Ionicons
                name="close-circle"
                size={18}
                color={colors.textSecondary}
              />
            </Pressable>
          )}
        </View>

        <View style={styles.swipeArea}>
          <View
            style={[
              styles.tabsContainer,
              { borderBottomColor: colors.divider },
            ]}
            {...tabSwipeResponder.panHandlers}
          >
            <MessageTabButton
              label="All"
              active={activeTab === "all"}
              colors={colors}
              onPress={() => {
                exitSelection();
                setActiveTab("all");
              }}
            />
            <MessageTabButton
              label="Rooms"
              active={activeTab === "rooms"}
              colors={colors}
              onPress={() => {
                exitSelection();
                setActiveTab("rooms");
              }}
            />
            <MessageTabButton
              label="Messages"
              active={activeTab === "messages"}
              colors={colors}
              onPress={() => {
                exitSelection();
                setActiveTab("messages");
              }}
            />
          </View>

          <Animated.View
            pointerEvents={filterHiddenRef.current ? "none" : "auto"}
            style={[styles.filterBarWrap, { height: filterBarHeight }]}
          >
            <Animated.View
              style={[
                styles.filterBar,
                {
                  borderBottomColor: colors.divider,
                  opacity: filterBarHeight.interpolate({
                    inputRange: [0, 44],
                    outputRange: [0, 1],
                  }),
                  transform: [
                    {
                      translateY: filterBarHeight.interpolate({
                        inputRange: [0, 44],
                        outputRange: [-10, 0],
                      }),
                    },
                  ],
                },
              ]}
            >
              <FilterButton
                label="All"
                active={conversationFilter === "all"}
                colors={colors}
                onPress={() => setConversationFilter("all")}
              />
              <FilterButton
                label={
                  totalUnread > 0
                    ? `Unread ${totalUnread > 999 ? "999+" : totalUnread}`
                    : "Unread"
                }
                active={conversationFilter === "unread"}
                colors={colors}
                onPress={() => setConversationFilter("unread")}
              />
              <FilterButton
                label="Archive"
                active={conversationFilter === "archived"}
                colors={colors}
                onPress={() => setConversationFilter("archived")}
              />
              <FilterButton
                label="Favorites"
                active={conversationFilter === "favorite"}
                colors={colors}
                onPress={() => setConversationFilter("favorite")}
              />
            </Animated.View>
          </Animated.View>

          {selectedConversations.size > 0 ? (
            <Animated.View
              style={[
                styles.selectionBar,
                {
                  borderColor: colors.border,
                  backgroundColor: colors.surface,
                  opacity: selectionEntrance,
                  transform: [
                    {
                      scale: selectionEntrance.interpolate({
                        inputRange: [0, 1],
                        outputRange: [0.96, 1],
                      }),
                    },
                    {
                      translateY: selectionEntrance.interpolate({
                        inputRange: [0, 1],
                        outputRange: [-5, 0],
                      }),
                    },
                  ],
                },
              ]}
            >
              <Pressable
                onPress={exitSelection}
                style={styles.selectionClose}
                hitSlop={8}
              >
                <Ionicons name="close" size={21} color={colors.textPrimary} />
              </Pressable>
              <Text
                style={[styles.selectionTitle, { color: colors.textPrimary }]}
              >
                {selectedConversations.size} selected
              </Text>
              <View style={styles.selectionActions}>
                <Pressable
                  onPress={archiveSelection}
                  disabled={selectionBusy}
                  style={styles.selectionAction}
                >
                  <Ionicons
                    name="archive-outline"
                    size={20}
                    color={
                      selectionBusy ? colors.textSecondary : colors.textPrimary
                    }
                  />
                </Pressable>
                <Pressable
                  onPress={favoriteSelection}
                  disabled={selectionBusy}
                  style={styles.selectionAction}
                >
                  <Ionicons
                    name="star-outline"
                    size={20}
                    color={
                      selectionBusy ? colors.textSecondary : colors.textPrimary
                    }
                  />
                </Pressable>
                <Pressable
                  onPress={deleteSelection}
                  disabled={selectionBusy}
                  style={styles.selectionAction}
                >
                  <Ionicons
                    name="trash-outline"
                    size={20}
                    color={
                      selectionBusy ? colors.textSecondary : colors.warning
                    }
                  />
                </Pressable>
                {selectionContainsOnlyRooms ? (
                  <Pressable
                    onPress={leaveSelectedRooms}
                    disabled={selectionBusy}
                    style={styles.selectionAction}
                  >
                    <Ionicons
                      name="exit-outline"
                      size={20}
                      color={
                        selectionBusy ? colors.textSecondary : colors.warning
                      }
                    />
                  </Pressable>
                ) : null}
              </View>
            </Animated.View>
          ) : null}

          {/* FORWARD MODE */}

          {forwardPayload || shareRoomPayload ? (
            <View
              style={[
                styles.forwardBar,
                {
                  backgroundColor: colors.surface,
                  borderColor: colors.border,
                },
              ]}
            >
              <Pressable
                accessibilityRole="button"
                onPress={cancelForward}
                style={styles.forwardCancelButton}
              >
                <Ionicons name="close" size={19} color={colors.textSecondary} />
              </Pressable>

              <View style={styles.forwardBarText}>
                <Text
                  style={[
                    styles.forwardBarTitle,
                    {
                      color: colors.textPrimary,
                    },
                  ]}
                >
                  {shareRoomPayload ? "Share room" : "Forward message"}
                </Text>

                <Text
                  numberOfLines={1}
                  style={[
                    styles.forwardBarSubtitle,
                    {
                      color: colors.textSecondary,
                    },
                  ]}
                >
                  {selectedForwardDestination
                    ? `Selected: ${selectedForwardDestination.label}`
                    : shareRoomPayload
                      ? "Choose a room or conversation"
                      : "Select a room or conversation"}
                </Text>
              </View>

              <Pressable
                disabled={!selectedForwardDestination || forwarding}
                onPress={() =>
                  void (shareRoomPayload
                    ? completeShareRoom()
                    : completeForward())
                }
                style={[
                  styles.forwardAction,
                  {
                    backgroundColor:
                      selectedForwardDestination && !forwarding
                        ? colors.primary
                        : colors.disabledBackground,
                  },
                ]}
              >
                <Ionicons
                  name={
                    forwarding
                      ? "hourglass-outline"
                      : shareRoomPayload
                        ? "share-social-outline"
                        : "arrow-forward"
                  }
                  size={17}
                  color={
                    selectedForwardDestination && !forwarding
                      ? "#FFFFFF"
                      : colors.textSecondary
                  }
                />
              </Pressable>
            </View>
          ) : null}

          {/* CONTENT */}

          <ScrollView
            ref={scrollRef}
            style={styles.scrollView}
            contentContainerStyle={[
              styles.listContent,
              {
                paddingHorizontal: horizontalPadding,
                paddingBottom: 24,
              },
            ]}
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            scrollEventThrottle={16}
            onScroll={handleConversationListScroll}
            refreshControl={
              <RefreshControl
                refreshing={isRefreshing}
                onRefresh={() => void loadData("refresh")}
                tintColor={colors.primary}
              />
            }
          >
            {query && !hasSearchResults ? (
              <SearchEmptyState
                colors={colors}
                query={searchQuery}
                onClear={() => setSearchQuery("")}
              />
            ) : combinedConversations.length > 0 ? (
              combinedConversations.map((item) =>
                item.kind === "room" ? (
                  <RoomConversationRow
                    key={item.id}
                    room={item.room}
                    colors={colors}
                    draftPreview={draftPreviews[`room:${item.room.id}`]}
                    forwardSelected={
                      selectedForwardDestination?.kind === "room" &&
                      selectedForwardDestination.id === item.room.id
                    }
                    forwardMode={Boolean(forwardPayload || shareRoomPayload)}
                    selected={selectedConversations.has(`room:${item.room.id}`)}
                    selectionMode={selectedConversations.size > 0}
                    isFavorite={
                      getConversationPreference("room", item.room.id).isFavorite
                    }
                    onPress={() => handleRoomPress(item.room.id)}
                    onLongPress={() => longPressAction("room", item.room.id)}
                  />
                ) : (
                  <PrivateMessageRow
                    key={item.id}
                    message={item.message}
                    colors={colors}
                    draftPreview={draftPreviews[`message:${item.message.id}`]}
                    forwardSelected={
                      selectedForwardDestination?.kind === "message" &&
                      selectedForwardDestination.id === item.message.id
                    }
                    forwardMode={Boolean(forwardPayload || shareRoomPayload)}
                    selected={selectedConversations.has(
                      `message:${item.message.id}`,
                    )}
                    selectionMode={selectedConversations.size > 0}
                    isFavorite={
                      getConversationPreference("message", item.message.id)
                        .isFavorite
                    }
                    onPress={() => handleConversationPress(item.message.id)}
                    onLongPress={() =>
                      longPressAction("message", item.message.id)
                    }
                  />
                ),
              )
            ) : !query && conversationFilter === "all" ? (
              <EmptyMessageHub
                colors={colors}
                suggestedRooms={suggestedRooms}
                onRoomPress={handleRoomPress}
                onRefreshSuggestedRooms={refreshSuggestedRooms}
                refreshingSuggestions={
                  isRefreshingSuggestedRooms || isRefreshing
                }
              />
            ) : !query ? (
              <EmptyFilteredState colors={colors} filter={conversationFilter} />
            ) : null}

            {(activeTab === "all" || activeTab === "rooms") &&
            conversationFilter === "all" &&
            combinedConversations.length > 0 &&
            suggestedRooms.length > 0 &&
            !query &&
            selectedConversations.size === 0 ? (
              <SuggestedRoomsSection
                rooms={suggestedRooms}
                colors={colors}
                onRoomPress={handleRoomPress}
                onRefresh={refreshSuggestedRooms}
                refreshing={isRefreshingSuggestedRooms || isRefreshing}
              />
            ) : null}
          </ScrollView>
        </View>
      </View>
    </SafeAreaView>
  );
}

/* ============================================================
   TAB BUTTON
============================================================ */

function MessageTabButton({
  label,
  active,
  colors,
  onPress,
}: {
  label: string;
  active: boolean;
  colors: ThemeColors;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="tab"
      accessibilityState={{
        selected: active,
      }}
      onPress={onPress}
      style={styles.tab}
    >
      <Text
        style={[
          styles.tabText,
          {
            color: active ? colors.primary : colors.textSecondary,
          },
        ]}
      >
        {label}
      </Text>

      {active && (
        <View
          style={[
            styles.conversationFilterIndicator,
            {
              backgroundColor: colors.primary,
            },
          ]}
        />
      )}
    </Pressable>
  );
}

function FilterButton({
  label,
  active,
  colors,
  onPress,
}: {
  label: string;
  active: boolean;
  colors: ThemeColors;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="tab"
      accessibilityState={{ selected: active }}
      onPress={onPress}
      style={[
        styles.filterButton,
        {
          backgroundColor: active ? colors.disabledBackground : "transparent",
        },
      ]}
    >
      <Text
        numberOfLines={1}
        style={[
          styles.filterButtonText,
          {
            color: active ? colors.primary : colors.textSecondary,
          },
        ]}
      >
        {label}
      </Text>
    </Pressable>
  );
}

function MessageStatus({
  status,
  colors,
}: {
  status: MessageStatus;
  colors: ThemeColors;
}) {
  if (!status) {
    return null;
  }

  const read = status === "read";
  const double = status !== "sent";

  return (
    <Ionicons
      name={double ? "checkmark-done-outline" : "checkmark-outline"}
      size={15}
      color={read ? colors.recipient : colors.textSecondary}
      style={styles.messageStatusIcon}
    />
  );
}

/* ============================================================
   ROOM ROW
============================================================ */

function RoomConversationRow({
  room,
  colors,
  draftPreview,
  onPress,
  onLongPress,
  forwardMode,
  forwardSelected,
  selected,
  selectionMode,
  isFavorite,
}: {
  room: RoomConversation;
  colors: ThemeColors;
  draftPreview?: string;
  onPress: () => void;
  forwardMode: boolean;
  forwardSelected: boolean;
  selected: boolean;
  selectionMode: boolean;
  isFavorite: boolean;
  onLongPress: () => void;
}) {
  const isLive = room.isLive;
  const unread = room.unread > 0;
  const hasTrailing =
    forwardMode || selectionMode || unread || room.highlightCount > 0;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Open ${room.name}`}
      onPress={onPress}
      onLongPress={forwardMode ? undefined : onLongPress}
      delayLongPress={380}
      style={({ pressed }) => [
        styles.roomRow,
        {
          backgroundColor: selected
            ? colors.disabledBackground
            : colors.background,
          borderBottomColor:
            forwardSelected || selected ? colors.primary : colors.divider,
          opacity: pressed ? 0.72 : 1,
        },
      ]}
    >
      <RoomThumbnailWithFallback
        imageUrl={room.imageUrl}
        colors={colors}
        size={56}
      />

      <View
        style={[
          styles.roomContent,
          hasTrailing ? styles.conversationContentWithTrailing : null,
        ]}
      >
        <View style={styles.roomTopRow}>
          {isFavorite ? (
            <Ionicons
              name="star"
              size={12}
              color={colors.warning}
              style={styles.favoriteStar}
            />
          ) : null}
          <Text
            numberOfLines={1}
            style={[
              styles.roomName,
              {
                color: colors.textPrimary,
                fontWeight: unread ? "900" : "800",
              },
            ]}
          >
            {room.name}
          </Text>

          <Text
            style={[
              styles.roomTime,
              {
                color: unread ? colors.primary : colors.textSecondary,
                fontWeight: unread ? "800" : "500",
              },
            ]}
          >
            {formatConversationTimestamp(room.lastActivity)}
          </Text>
        </View>

        <View style={styles.roomPreviewRow}>
          {room.lastMessageIsOwn && !draftPreview?.trim() ? (
            <MessageStatus status={room.lastMessageStatus} colors={colors} />
          ) : null}

          <Text
            numberOfLines={1}
            style={[
              styles.roomPreview,
              {
                color: unread ? colors.textPrimary : colors.textSecondary,
                fontWeight: unread ? "700" : "500",
              },
            ]}
          >
            {draftPreview?.trim() ? (
              <>
                <Text style={{ color: colors.primary, fontWeight: "800" }}>
                  Draft:{" "}
                </Text>
                {truncatePreview(draftPreview, 54)}
              </>
            ) : (
              room.preview
            )}
          </Text>
        </View>

        <View style={styles.roomMetaRow}>
          <View style={styles.roomMetaItem}>
            <Ionicons
              name="people-outline"
              size={13}
              color={colors.textSecondary}
            />
            <Text
              style={[
                styles.roomMetaText,
                {
                  color: colors.textSecondary,
                },
              ]}
            >
              {formatRoomOccupancy(room.people, room.maxParticipants)}
            </Text>
          </View>

          {isLive ? (
            <View style={styles.liveMeta}>
              <View
                style={[
                  styles.liveMetaDot,
                  {
                    backgroundColor: colors.online,
                  },
                ]}
              />
              <Text
                style={[
                  styles.liveMetaText,
                  {
                    color: colors.online,
                  },
                ]}
              >
                LIVE
              </Text>
            </View>
          ) : null}

          {room.hasMention ? (
            <View
              style={[
                styles.mentionMeta,
                {
                  backgroundColor: colors.primary + "18",
                },
              ]}
            >
              <Text
                style={[
                  styles.mentionMetaText,
                  {
                    color: colors.primary,
                  },
                ]}
              >
                @
              </Text>
            </View>
          ) : null}

          {room.hasReply ? (
            <View
              style={{
                width: 20,
                height: 20,
                borderRadius: 10,
                alignItems: "center",
                justifyContent: "center",
                backgroundColor: colors.primary + "18",
              }}
              accessibilityLabel="You have a reply in this room"
            >
              <Ionicons
                name="return-up-back"
                size={13}
                color={colors.primary}
              />
            </View>
          ) : null}

          {room.isPresenting ? (
            <Text
              numberOfLines={1}
              style={[
                styles.presentingText,
                {
                  color: colors.textSecondary,
                },
              ]}
            >
              Presenting
            </Text>
          ) : null}
        </View>
      </View>

      <View style={styles.roomTrailing}>
        {forwardMode || selectionMode ? (
          <View
            style={[
              styles.forwardSelectCircle,
              {
                backgroundColor: forwardMode
                  ? forwardSelected
                    ? colors.primary
                    : colors.disabledBackground
                  : selected
                    ? colors.primary
                    : colors.disabledBackground,
                borderColor: (forwardMode ? forwardSelected : selected)
                  ? colors.primary
                  : colors.border,
              },
            ]}
          >
            {(forwardMode ? forwardSelected : selected) ? (
              <Ionicons name="checkmark" size={15} color="#FFFFFF" />
            ) : null}
          </View>
        ) : (
          <>
            {unread ? (
              <View
                style={[
                  styles.unreadBadge,
                  { backgroundColor: colors.primary },
                ]}
              >
                <Text style={styles.unreadText}>
                  {room.unread > 999 ? "999+" : room.unread}
                </Text>
              </View>
            ) : null}
            {room.highlightCount > 0 ? (
              <View
                style={{
                  minWidth: 22,
                  height: 22,
                  paddingHorizontal: 5,
                  marginLeft: unread ? 5 : 0,
                  borderRadius: 11,
                  alignItems: "center",
                  justifyContent: "center",
                  backgroundColor: colors.primary + "18",
                }}
                accessibilityLabel={`${room.highlightCount} new replies or mentions`}
              >
                <Text
                  style={{
                    color: colors.primary,
                    fontSize: 10,
                    fontWeight: "800",
                  }}
                >
                  {room.highlightCount > 99 ? "99+" : room.highlightCount}
                </Text>
              </View>
            ) : null}
          </>
        )}
      </View>
    </Pressable>
  );
}

/* ============================================================
   PRIVATE MESSAGE ROW
============================================================ */

function PrivateMessageRow({
  message,
  colors,
  draftPreview,
  onPress,
  onLongPress,
  forwardMode,
  forwardSelected,
  selected,
  selectionMode,
  isFavorite,
}: {
  message: PrivateConversation;
  colors: ThemeColors;
  draftPreview?: string;
  onPress: () => void;
  forwardMode: boolean;
  forwardSelected: boolean;
  selected: boolean;
  selectionMode: boolean;
  isFavorite: boolean;
  onLongPress: () => void;
}) {
  const unread = message.unread > 0;
  const hasTrailing = forwardMode || selectionMode || unread;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Open message with ${message.name}`}
      onPress={onPress}
      onLongPress={forwardMode ? undefined : onLongPress}
      delayLongPress={380}
      style={({ pressed }) => [
        styles.privateRow,
        {
          backgroundColor: selected
            ? colors.disabledBackground
            : colors.background,
          borderBottomColor:
            forwardSelected || selected ? colors.primary : colors.divider,
          opacity: pressed ? 0.72 : 1,
        },
      ]}
    >
      <View
        style={[
          styles.privateAvatar,
          {
            backgroundColor: colors.surface,
            borderColor: colors.border,
          },
        ]}
      >
        {message.profilePhotoUrl ? (
          <Image
            source={{ uri: message.profilePhotoUrl }}
            style={styles.privateAvatarImage}
            resizeMode="cover"
            fadeDuration={0}
          />
        ) : (
          <Ionicons
            name="person-outline"
            size={25}
            color={colors.textSecondary}
          />
        )}
      </View>

      <View
        style={[
          styles.privateContent,
          hasTrailing ? styles.conversationContentWithTrailing : null,
        ]}
      >
        <View style={styles.privateTopRow}>
          <View style={styles.privateNameBlock}>
            {isFavorite ? (
              <Ionicons
                name="star"
                size={12}
                color={colors.warning}
                style={styles.favoriteStar}
              />
            ) : null}
            <Text
              numberOfLines={1}
              style={[
                styles.privateName,
                {
                  color: colors.textPrimary,
                  fontWeight: unread ? "900" : "800",
                },
              ]}
            >
              {message.name}
            </Text>
          </View>

          <Text
            style={[
              styles.privateTime,
              {
                color: unread ? colors.primary : colors.textSecondary,
                fontWeight: unread ? "800" : "500",
              },
            ]}
          >
            {formatConversationTimestamp(message.lastActivity)}
          </Text>
        </View>

        <View style={styles.privatePreviewRow}>
          {message.lastMessageIsOwn && !draftPreview?.trim() ? (
            <MessageStatus status={message.lastMessageStatus} colors={colors} />
          ) : null}

          <Text
            numberOfLines={1}
            style={[
              styles.privatePreview,
              {
                color: unread ? colors.textPrimary : colors.textSecondary,
                fontWeight: unread ? "700" : "500",
              },
            ]}
          >
            {draftPreview?.trim() ? (
              <>
                <Text style={{ color: colors.primary, fontWeight: "800" }}>
                  Draft:{" "}
                </Text>
                {truncatePreview(draftPreview, 54)}
              </>
            ) : (
              message.preview
            )}
          </Text>
        </View>
      </View>

      <View style={styles.privateTrailing}>
        {forwardMode || selectionMode ? (
          <View
            style={[
              styles.forwardSelectCircle,
              {
                backgroundColor: forwardMode
                  ? forwardSelected
                    ? colors.primary
                    : colors.disabledBackground
                  : selected
                    ? colors.primary
                    : colors.disabledBackground,
                borderColor: (forwardMode ? forwardSelected : selected)
                  ? colors.primary
                  : colors.border,
              },
            ]}
          >
            {(forwardMode ? forwardSelected : selected) ? (
              <Ionicons name="checkmark" size={15} color="#FFFFFF" />
            ) : null}
          </View>
        ) : unread ? (
          <View
            style={[styles.unreadBadge, { backgroundColor: colors.primary }]}
          >
            <Text style={styles.unreadText}>
              {message.unread > 999 ? "999+" : message.unread}
            </Text>
          </View>
        ) : null}
      </View>
    </Pressable>
  );
}

/* ============================================================
   EMPTY STATES
============================================================ */

function EmptyMessageHub({
  colors,
  suggestedRooms,
  onRoomPress,
  onRefreshSuggestedRooms,
  refreshingSuggestions,
}: {
  colors: ThemeColors;
  suggestedRooms: SuggestedRoom[];
  onRoomPress: (roomId: string) => void;
  onRefreshSuggestedRooms: () => void;
  refreshingSuggestions: boolean;
}) {
  return (
    <View>
      <View style={styles.emptyHub}>
        <View
          style={[
            styles.emptyHubIcon,
            {
              backgroundColor: colors.disabledBackground,
            },
          ]}
        >
          <Ionicons
            name="chatbubbles-outline"
            size={29}
            color={colors.primary}
          />
        </View>

        <Text
          style={[
            styles.emptyHubTitle,
            {
              color: colors.textPrimary,
            },
          ]}
        >
          Start your first conversation
        </Text>

        <Text
          style={[
            styles.emptyHubDescription,
            {
              color: colors.textSecondary,
            },
          ]}
        >
          Join a room to meet people, participate in live conversations, and
          start building connections.
        </Text>
      </View>

      {suggestedRooms.length > 0 && (
        <SuggestedRoomsSection
          rooms={suggestedRooms}
          colors={colors}
          onRoomPress={onRoomPress}
          onRefresh={onRefreshSuggestedRooms}
          refreshing={refreshingSuggestions}
        />
      )}
    </View>
  );
}

function EmptyRoomsState({
  colors,
  unreadFilter,
}: {
  colors: ThemeColors;
  unreadFilter: boolean;
}) {
  return (
    <View style={styles.smallEmptyState}>
      <View
        style={[
          styles.smallEmptyIcon,
          {
            backgroundColor: colors.disabledBackground,
          },
        ]}
      >
        <Ionicons name="radio-outline" size={24} color={colors.primary} />
      </View>

      <Text
        style={[
          styles.smallEmptyTitle,
          {
            color: colors.textPrimary,
          },
        ]}
      >
        {unreadFilter ? "No unread rooms" : "You haven't joined a room yet"}
      </Text>

      <Text
        style={[
          styles.smallEmptyDescription,
          {
            color: colors.textSecondary,
          },
        ]}
      >
        {unreadFilter
          ? "You are all caught up in your rooms."
          : "Explore the rooms below and join a conversation that interests you."}
      </Text>
    </View>
  );
}

function EmptyPrivateMessagesState({
  colors,
  unreadFilter,
}: {
  colors: ThemeColors;
  unreadFilter: boolean;
}) {
  return (
    <View style={styles.smallEmptyState}>
      <View
        style={[
          styles.smallEmptyIcon,
          {
            backgroundColor: colors.disabledBackground,
          },
        ]}
      >
        <Ionicons name="chatbubble-outline" size={24} color={colors.primary} />
      </View>

      <Text
        style={[
          styles.smallEmptyTitle,
          {
            color: colors.textPrimary,
          },
        ]}
      >
        {unreadFilter
          ? "No unread private messages"
          : "No private messages yet"}
      </Text>

      <Text
        style={[
          styles.smallEmptyDescription,
          {
            color: colors.textSecondary,
          },
        ]}
      >
        {unreadFilter
          ? "You are all caught up."
          : "Messages with people you connect with will appear here."}
      </Text>
    </View>
  );
}

function SearchEmptyState({
  colors,
  query,
  onClear,
}: {
  colors: ThemeColors;
  query: string;
  onClear: () => void;
}) {
  return (
    <View style={styles.searchEmpty}>
      <View
        style={[
          styles.smallEmptyIcon,
          {
            backgroundColor: colors.disabledBackground,
          },
        ]}
      >
        <Ionicons name="search-outline" size={24} color={colors.primary} />
      </View>

      <Text
        style={[
          styles.smallEmptyTitle,
          {
            color: colors.textPrimary,
          },
        ]}
      >
        No conversations found
      </Text>

      <Text
        style={[
          styles.smallEmptyDescription,
          {
            color: colors.textSecondary,
          },
        ]}
      >
        Nothing matched “{query}”.
      </Text>

      <Pressable
        onPress={onClear}
        style={[
          styles.clearSearchAction,
          {
            backgroundColor: colors.primary,
          },
        ]}
      >
        <Text style={styles.clearSearchActionText}>Clear search</Text>
      </Pressable>
    </View>
  );
}

function EmptyFilteredState({
  colors,
  filter,
}: {
  colors: ThemeColors;
  filter: ConversationFilter;
}) {
  const title =
    filter === "unread"
      ? "No unread conversations"
      : filter === "favorite"
        ? "No favorite conversations"
        : "No archived conversations";
  const description =
    filter === "unread"
      ? "You are all caught up."
      : filter === "favorite"
        ? "Favorite chats and rooms will appear here."
        : "Archived chats and rooms will appear here.";

  return (
    <View style={styles.smallEmptyState}>
      <View
        style={[
          styles.smallEmptyIcon,
          { backgroundColor: colors.disabledBackground },
        ]}
      >
        <Ionicons
          name={
            filter === "favorite"
              ? "star-outline"
              : filter === "archived"
                ? "archive-outline"
                : "mail-unread-outline"
          }
          size={24}
          color={colors.primary}
        />
      </View>
      <Text style={[styles.smallEmptyTitle, { color: colors.textPrimary }]}>
        {title}
      </Text>
      <Text
        style={[styles.smallEmptyDescription, { color: colors.textSecondary }]}
      >
        {description}
      </Text>
    </View>
  );
}

/* ============================================================
   SUGGESTED ROOMS
============================================================ */

function SuggestedRoomsSection({
  rooms,
  colors,
  onRoomPress,
  onRefresh,
  refreshing,
}: {
  rooms: SuggestedRoom[];
  colors: ThemeColors;
  onRoomPress: (roomId: string) => void;
  onRefresh: () => void;
  refreshing: boolean;
}) {
  const [expanded, setExpanded] = useState(true);
  const toggleExpanded = () => {
    LayoutAnimation.configureNext({
      duration: 260,
      update: { type: "easeInEaseOut" },
      create: { type: "easeInEaseOut", property: "opacity" },
      delete: { type: "easeInEaseOut", property: "opacity" },
    });
    setExpanded((current) => !current);
  };

  return (
    <View style={styles.suggestedSection}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={
          expanded ? "Hide Rooms for you" : "Show Rooms for you"
        }
        accessibilityState={{ expanded }}
        onPress={toggleExpanded}
        hitSlop={8}
        style={({ pressed }) => ({
          minHeight: 38,
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "center",
          opacity: pressed ? 0.65 : 1,
          marginBottom: expanded ? 4 : 0,
        })}
      >
        <Ionicons
          name={expanded ? "chevron-down" : "chevron-up"}
          size={19}
          color={colors.textSecondary}
        />
      </Pressable>

      {expanded ? (
        <View>
          <View style={styles.suggestedHeader}>
            <View style={styles.suggestedHeaderText}>
              <Text
                style={[styles.suggestedTitle, { color: colors.textPrimary }]}
              >
                Rooms for you
              </Text>
              <Text
                style={[
                  styles.suggestedSubtitle,
                  { color: colors.textSecondary },
                ]}
              >
                Based on your interests and the rooms you spend time in.
              </Text>
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Show different room recommendations"
              disabled={refreshing}
              onPress={onRefresh}
              hitSlop={8}
              style={({ pressed }) => [
                styles.suggestedRefreshAction,
                { opacity: refreshing ? 0.5 : pressed ? 0.65 : 1 },
              ]}
            >
              <Ionicons
                name={refreshing ? "sync" : "refresh-outline"}
                size={16}
                color={colors.primary}
              />
              <Text
                style={[styles.suggestedRefreshText, { color: colors.primary }]}
              >
                {refreshing ? "Loading" : "Refresh"}
              </Text>
            </Pressable>
          </View>

          {rooms.map((room) => {
            const isLive = room.status === "Live now";
            return (
              <Pressable
                key={room.id}
                accessibilityRole="button"
                accessibilityLabel={`Open ${room.name}`}
                onPress={() => onRoomPress(room.id)}
                style={({ pressed }) => [
                  styles.suggestedRoomCard,
                  {
                    backgroundColor: colors.background,
                    borderBottomColor: colors.divider,
                    opacity: pressed ? 0.72 : 1,
                  },
                ]}
              >
                <RoomThumbnailWithFallback
                  imageUrl={room.imageUrl}
                  colors={colors}
                  size={59}
                  showLiveDot={isLive}
                />
                <View style={styles.suggestedRoomContent}>
                  <View style={styles.suggestedRoomTopRow}>
                    <Text
                      numberOfLines={1}
                      style={[
                        styles.suggestedRoomName,
                        { color: colors.textPrimary },
                      ]}
                    >
                      {room.name}
                    </Text>
                  </View>
                  <Text
                    numberOfLines={1}
                    style={[
                      styles.suggestedRoomDescription,
                      { color: colors.textSecondary },
                    ]}
                  >
                    {room.description}
                  </Text>
                  <View style={styles.suggestedRoomMeta}>
                    <View style={styles.suggestedStatus}>
                      <View
                        style={[
                          styles.suggestedStatusDot,
                          {
                            backgroundColor: isLive
                              ? colors.online
                              : colors.textSecondary,
                          },
                        ]}
                      />
                      <Text
                        style={[
                          styles.suggestedStatusText,
                          {
                            color: isLive
                              ? colors.online
                              : colors.textSecondary,
                          },
                        ]}
                      >
                        {room.status}
                      </Text>
                    </View>
                    <Text
                      style={[
                        styles.suggestedPeople,
                        { color: colors.textSecondary },
                      ]}
                    >
                      {room.people}
                    </Text>
                    <Text
                      style={[
                        styles.suggestedCategory,
                        { color: colors.textSecondary },
                      ]}
                    >
                      {room.category}
                    </Text>
                  </View>
                </View>
              </Pressable>
            );
          })}
        </View>
      ) : null}
    </View>
  );
}

/* ============================================================
   NORMALIZE SUGGESTED ROOM
============================================================ */

function formatRoomOccupancy(
  current: number | null | undefined,
  maximum: number | null | undefined,
) {
  const count = Math.max(0, Number(current ?? 0));
  const limit = Number(maximum ?? 0);
  const formattedCurrent = Number.isFinite(count)
    ? String(Math.floor(count))
    : "0";
  return `${formattedCurrent}/${Number.isFinite(limit) && limit > 0 ? String(Math.floor(limit)) : "∞"}`;
}

async function loadRoomParticipantCounts(
  roomIds: string[],
): Promise<Map<string, number>> {
  const ids = Array.from(new Set(roomIds.filter(Boolean)));
  const counts = new Map<string, number>();
  for (let offset = 0; offset < ids.length; offset += 8) {
    const batch = ids.slice(offset, offset + 8);
    const results = await Promise.all(
      batch.map(async (roomId) => {
        try {
          const { data, error } = await (supabase as any).rpc(
            "get_room_participant_count",
            { p_room_id: roomId },
          );
          const count = error ? Number.NaN : Number(data);
          return [roomId, Number.isFinite(count) ? count : Number.NaN] as const;
        } catch {
          return [roomId, Number.NaN] as const;
        }
      }),
    );
    results.forEach(([roomId, count]) => counts.set(roomId, count));
  }
  return counts;
}

function normalizeRecommendationCategory(value: unknown): string {
  return typeof value === "string"
    ? value
        .trim()
        .toLowerCase()
        .replace(/&/g, "and")
        .replace(/[^a-z0-9]+/g, " ")
        .trim()
    : "";
}

function normalizeSuggestedRoom(raw: DynamicRecord): SuggestedRoom {
  const startTime = getDateValue(raw, ["start_time"]);
  const expiresAt = getDateValue(raw, ["expires_at"]);
  const now = Date.now();

  let status: "Live now" | "Starting soon" | "Active" = "Active";

  if (startTime > now) {
    status = "Starting soon";
  } else if (!expiresAt || expiresAt > now) {
    status = "Live now";
  }

  const people = getNumber(raw, ["current_participants", "participants"]);
  const maxParticipants =
    getNumber(raw, ["max_participants", "participant_limit", "max_members"]) ||
    null;

  return {
    id: getString(raw, ["id", "room_id"]) ?? "",
    name: getString(raw, ["name", "title"]) ?? "1Go Room",
    description: getString(raw, ["description"]) ?? "",
    imageUrl: getOptionalImageUrl(raw),
    people: formatRoomOccupancy(people, maxParticipants),
    maxParticipants,
    status,
    category:
      getString(raw, ["category_name", "category", "topic_name"]) ??
      "Community",
    categoryId: getString(raw, ["category_id", "interest_id", "topic_id"]),
  };
}

/* ============================================================
   STYLES
============================================================ */

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
  },

  container: {
    flex: 1,
  },

  header: {
    minHeight: 64,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },

  notificationButton: {
    width: 42,
    height: 42,
    borderRadius: 21,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
    position: "relative",
  },

  notificationBadge: {
    position: "absolute",
    top: 1,
    right: 0,
    minWidth: 17,
    height: 17,
    paddingHorizontal: 4,
    borderRadius: 9,
    backgroundColor: "#E53935",
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1.5,
    borderColor: "#FFFFFF",
  },

  notificationBadgeText: {
    color: "#FFFFFF",
    fontSize: 9,
    lineHeight: 12,
    fontWeight: "900",
  },

  headerTitleRow: {
    flexDirection: "row",
    alignItems: "center",
  },

  pageTitle: {
    fontSize: 30,
    lineHeight: 38,
    fontWeight: "900",
    letterSpacing: -0.8,
  },

  headerUnreadPill: {
    minWidth: 24,
    height: 24,
    borderRadius: 12,
    paddingHorizontal: 7,
    alignItems: "center",
    justifyContent: "center",
    marginLeft: 9,
  },

  headerUnreadText: {
    color: "#FFFFFF",
    fontSize: 10.5,
    fontWeight: "900",
  },

  searchContainer: {
    height: 48,
    borderRadius: 24,
    borderWidth: 1,
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 15,
    marginBottom: 9,
  },

  searchInput: {
    flex: 1,
    height: 46,
    marginLeft: 9,
    paddingVertical: 0,
    fontSize: 14.5,
    lineHeight: 20,
    fontWeight: "500",
  },

  clearButton: {
    width: 28,
    height: 28,
    alignItems: "center",
    justifyContent: "center",
  },

  swipeArea: {
    flex: 1,
  },

  tabsContainer: {
    height: 57,
    flexDirection: "row",
    borderBottomWidth: 1,
  },

  tab: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    position: "relative",
  },

  tabText: {
    fontSize: 14,
    lineHeight: 19,
    fontWeight: "800",
  },

  conversationFilterIndicator: {
    position: "absolute",
    left: 12,
    right: 12,
    bottom: -1,
    height: 3,
    borderRadius: 3,
  },

  selectionBar: {
    minHeight: 54,
    marginHorizontal: 12,
    marginTop: 7,
    borderWidth: 1,
    borderRadius: 17,
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 10,
    shadowColor: "#000",
    shadowOpacity: 0.08,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 2 },
    elevation: 2,
  },

  filterBarWrap: {
    overflow: "hidden",
  },

  filterBar: {
    height: 44,
    flexDirection: "row",
    alignItems: "center",
    borderBottomWidth: 1,
    paddingHorizontal: 8,
  },

  filterButton: {
    flex: 1,
    height: 36,
    borderRadius: 18,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 10,
  },

  filterButtonText: {
    fontSize: 11.5,
    lineHeight: 15,
    fontWeight: "800",
  },

  selectionClose: {
    width: 34,
    height: 34,
    alignItems: "center",
    justifyContent: "center",
  },

  selectionTitle: {
    flex: 1,
    marginLeft: 6,
    fontSize: 14,
    fontWeight: "800",
  },

  selectionActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 2,
  },

  selectionAction: {
    width: 36,
    height: 36,
    alignItems: "center",
    justifyContent: "center",
  },

  forwardBar: {
    minHeight: 60,
    marginHorizontal: 14,
    marginTop: 8,
    borderRadius: 15,
    borderWidth: 1,
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 9,
  },

  forwardCancelButton: {
    width: 34,
    height: 34,
    alignItems: "center",
    justifyContent: "center",
  },

  forwardBarText: {
    flex: 1,
    minWidth: 0,
    marginHorizontal: 5,
  },

  forwardBarTitle: {
    fontSize: 13,
    lineHeight: 17,
    fontWeight: "900",
  },

  forwardBarSubtitle: {
    marginTop: 2,
    fontSize: 11,
    lineHeight: 15,
    fontWeight: "500",
  },

  forwardAction: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: "center",
    justifyContent: "center",
  },

  scrollView: {
    flex: 1,
  },

  listContent: {
    paddingTop: 8,
  },

  roomRow: {
    minHeight: 84,
    width: "100%",
    borderBottomWidth: 1,
    flexDirection: "row",
    position: "relative",
    alignItems: "center",
    paddingHorizontal: 0,
    paddingVertical: 11,
  },

  roomContent: {
    flex: 1,
    minWidth: 0,
    marginLeft: 11,
  },

  conversationContentWithTrailing: {
    paddingRight: 32,
  },

  roomTopRow: {
    flexDirection: "row",
    alignItems: "center",
  },

  roomName: {
    flex: 1,
    fontSize: 14,
    lineHeight: 19,
  },

  roomTime: {
    marginLeft: 8,
    flexShrink: 0,
    fontSize: 11,
    lineHeight: 15,
  },

  roomPreviewRow: {
    flexDirection: "row",
    alignItems: "center",
    minWidth: 0,
    marginTop: 3,
  },

  roomPreview: {
    flex: 1,
    minWidth: 0,
    fontSize: 12.2,
    lineHeight: 17,
  },

  messageStatusIcon: {
    marginRight: 3,
  },

  roomMetaRow: {
    flexDirection: "row",
    alignItems: "center",
    marginTop: 5,
    minHeight: 16,
  },

  roomMetaItem: {
    flexDirection: "row",
    alignItems: "center",
    marginRight: 9,
  },

  roomMetaText: {
    marginLeft: 3,
    fontSize: 10.5,
    lineHeight: 14,
    fontWeight: "600",
  },

  liveMeta: {
    flexDirection: "row",
    alignItems: "center",
    marginRight: 8,
  },

  liveMetaDot: {
    width: 5,
    height: 5,
    borderRadius: 2.5,
    marginRight: 4,
  },

  liveMetaText: {
    fontSize: 9.5,
    lineHeight: 13,
    fontWeight: "900",
  },

  mentionMeta: {
    width: 22,
    height: 22,
    borderRadius: 11,
    alignItems: "center",
    justifyContent: "center",
    marginRight: 7,
  },

  mentionMetaText: {
    fontSize: 11,
    lineHeight: 13,
    fontWeight: "900",
  },

  presentingText: {
    flexShrink: 1,
    fontSize: 10,
    lineHeight: 14,
    fontWeight: "600",
  },

  roomTrailing: {
    position: "absolute",
    right: 0,
    top: 0,
    bottom: 0,
    width: 28,
    alignItems: "flex-end",
    justifyContent: "center",
  },

  favoriteStar: {
    marginRight: 5,
  },

  unreadBadge: {
    minWidth: 21,
    height: 21,
    borderRadius: 11,
    paddingHorizontal: 5,
    alignItems: "center",
    justifyContent: "center",
  },

  unreadText: {
    color: "#FFFFFF",
    fontSize: 10,
    lineHeight: 13,
    fontWeight: "900",
  },

  forwardSelectCircle: {
    width: 24,
    height: 24,
    borderRadius: 12,
    borderWidth: 1.5,
    alignItems: "center",
    justifyContent: "center",
  },

  privateRow: {
    minHeight: 84,
    width: "100%",
    borderBottomWidth: 1,
    flexDirection: "row",
    position: "relative",
    alignItems: "center",
    paddingHorizontal: 0,
    paddingVertical: 11,
  },

  privateAvatar: {
    width: 52,
    height: 52,
    borderRadius: 26,
    borderWidth: 1,
    overflow: "hidden",
    alignItems: "center",
    justifyContent: "center",
  },

  privateAvatarImage: {
    width: "100%",
    height: "100%",
  },

  privateContent: {
    flex: 1,
    minWidth: 0,
    marginLeft: 13,
  },

  privateTrailing: {
    position: "absolute",
    right: 0,
    top: 0,
    bottom: 0,
    width: 28,
    alignItems: "flex-end",
    justifyContent: "center",
  },

  privateTopRow: {
    flexDirection: "row",
    alignItems: "center",
  },

  privateNameBlock: {
    flex: 1,
    minWidth: 0,
    flexDirection: "row",
    alignItems: "center",
  },

  privateName: {
    fontSize: 14.5,
    lineHeight: 19,
  },

  privateTime: {
    marginLeft: 8,
    flexShrink: 0,
    fontSize: 11,
    lineHeight: 15,
  },

  privatePreviewRow: {
    flexDirection: "row",
    alignItems: "center",
    minWidth: 0,
    marginTop: 3,
  },

  privatePreview: {
    flex: 1,
    minWidth: 0,
    fontSize: 12.5,
    lineHeight: 17,
  },

  emptyHub: {
    alignItems: "center",
    justifyContent: "center",
    paddingTop: 38,
    paddingHorizontal: 27,
  },

  emptyHubIcon: {
    width: 62,
    height: 62,
    borderRadius: 31,
    alignItems: "center",
    justifyContent: "center",
  },

  emptyHubTitle: {
    marginTop: 15,
    fontSize: 18,
    lineHeight: 24,
    fontWeight: "900",
    textAlign: "center",
  },

  emptyHubDescription: {
    marginTop: 7,
    maxWidth: 325,
    fontSize: 13,
    lineHeight: 20,
    fontWeight: "500",
    textAlign: "center",
  },

  smallEmptyState: {
    alignItems: "center",
    justifyContent: "center",
    paddingTop: 55,
    paddingHorizontal: 30,
    paddingBottom: 25,
  },

  smallEmptyIcon: {
    width: 55,
    height: 55,
    borderRadius: 18,
    alignItems: "center",
    justifyContent: "center",
  },

  smallEmptyTitle: {
    marginTop: 13,
    fontSize: 16,
    lineHeight: 21,
    fontWeight: "800",
    textAlign: "center",
  },

  smallEmptyDescription: {
    marginTop: 6,
    maxWidth: 310,
    fontSize: 12.5,
    lineHeight: 19,
    fontWeight: "500",
    textAlign: "center",
  },

  searchEmpty: {
    alignItems: "center",
    justifyContent: "center",
    paddingTop: 55,
    paddingHorizontal: 30,
  },

  clearSearchAction: {
    marginTop: 17,
    paddingHorizontal: 17,
    paddingVertical: 10,
    borderRadius: 10,
  },

  clearSearchActionText: {
    color: "#FFFFFF",
    fontSize: 12,
    fontWeight: "800",
  },

  suggestedSection: {
    marginTop: 22,
    paddingTop: 8,
  },

  suggestedHeader: {
    flexDirection: "row",
    alignItems: "flex-start",
    justifyContent: "space-between",
    marginBottom: 10,
  },

  suggestedHeaderText: {
    flex: 1,
    paddingRight: 10,
  },

  suggestedRefreshAction: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 5,
    paddingVertical: 5,
    gap: 4,
  },

  suggestedRefreshText: {
    fontSize: 11,
    fontWeight: "800",
  },

  suggestedTitle: {
    fontSize: 18,
    lineHeight: 23,
    fontWeight: "900",
  },

  suggestedSubtitle: {
    marginTop: 2,
    fontSize: 12,
    lineHeight: 17,
    fontWeight: "500",
  },

  suggestedRoomCard: {
    minHeight: 92,
    width: "100%",
    borderBottomWidth: 1,
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 0,
    paddingVertical: 11,
  },

  suggestedRoomContent: {
    flex: 1,
    minWidth: 0,
    marginLeft: 11,
  },

  suggestedRoomTopRow: {
    flexDirection: "row",
    alignItems: "center",
  },

  suggestedRoomName: {
    flex: 1,
    fontSize: 14,
    lineHeight: 19,
    fontWeight: "800",
  },

  suggestedRoomDescription: {
    marginTop: 3,
    fontSize: 11.5,
    lineHeight: 16,
    fontWeight: "500",
  },

  suggestedRoomMeta: {
    flexDirection: "row",
    alignItems: "center",
    marginTop: 5,
  },

  suggestedStatus: {
    flexDirection: "row",
    alignItems: "center",
  },

  suggestedStatusDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    marginRight: 4,
  },

  suggestedStatusText: {
    fontSize: 10.5,
    lineHeight: 14,
    fontWeight: "700",
  },

  suggestedPeople: {
    marginLeft: 8,
    fontSize: 10.5,
    lineHeight: 14,
    fontWeight: "500",
  },

  suggestedCategory: {
    marginLeft: 8,
    fontSize: 10.5,
    lineHeight: 14,
    fontWeight: "500",
  },

  loadingState: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 30,
  },

  loadingTitle: {
    marginTop: 14,
    fontSize: 17,
    lineHeight: 22,
    fontWeight: "800",
    textAlign: "center",
  },

  loadingDescription: {
    marginTop: 6,
    maxWidth: 300,
    fontSize: 12.5,
    lineHeight: 19,
    fontWeight: "500",
    textAlign: "center",
  },
});

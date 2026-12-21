import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";

import {
  ActivityIndicator,
  Alert,
  AppState,
  Animated,
  BackHandler,
  Image,
  LayoutAnimation,
  Modal,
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
  getCachedRecords,
  removeCachedRecord,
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
  updatedAt?: number;
};

type SelectionKey = `${ConversationKind}:${string}`;

const DEFAULT_CONVERSATION_PREFERENCE: ConversationPreference = {
  isArchived: false,
  isFavorite: false,
  isDeleted: false,
};

/**
 * Warm in-memory layer for immediate same-session rendering. Durable inbox
 * records live in account-scoped SQLCipher SQLite; the server change log only
 * reconciles changes made on other devices or while this app was offline.
 */
const messagesCenterCache = new Map<
  string,
  {
    rooms: RoomConversation[];
    privateMessages: PrivateConversation[];
    suggestedRooms: SuggestedRoom[];
    preferences: Record<SelectionKey, ConversationPreference>;
    privateInboxSequence: number;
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
type MessagesScreenUiSnapshot = {
  activeTab: "all" | "rooms" | "messages";
  conversationFilter: ConversationFilter;
  searchQuery: string;
  scrollY: number;
  filterHidden: boolean;
};

// Preserve the Messages screen as a live screen when a private chat is pushed
// above it. This is presentation state only; conversation data remains in the
// existing inbox cache/SQLite rows.
const messagesScreenUiCache = new Map<string, MessagesScreenUiSnapshot>();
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
  joinedAt?: number;
  membershipJoinedAt: number;
  membershipStatus: "active" | "muted" | "left";
  isMember: boolean;
  unread: number;
  people: number;
  onlinePeople: number;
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
  /** Peer identity and chat metadata travel with the inbox row so navigation
   * never has to ask Supabase who the conversation belongs to. */
  otherUserId?: string | null;
  chatCreatedAt?: string | null;
  chatName?: string | null;
  hasLatestMessage?: boolean;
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
  privateInboxSequence?: number;
  cachedAt: number;
};

type PrivateInboxChange = {
  sequence: number | string;
  chat_id: string | null;
  change_type: string;
  entity_id: string | null;
  payload?: DynamicRecord | null;
};

// The old aggregate snapshot remains a migration fallback. New inbox data is
// stored as one SQLite record per conversation so one changed item never
// requires rewriting the entire Messages screen snapshot.
const MESSAGES_OFFLINE_NAMESPACE = "messages_center";
const MESSAGES_OFFLINE_RECORD_ID = "main";
const MESSAGES_ROOMS_NAMESPACE = "messages_center_rooms";
const MESSAGES_PRIVATE_NAMESPACE = "messages_center_private";
const MESSAGES_SUGGESTED_NAMESPACE = "messages_center_suggested";
const MESSAGES_PREFERENCES_NAMESPACE = "messages_center_preferences";
const MESSAGES_META_NAMESPACE = "messages_center_meta";
const MESSAGES_META_RECORD_ID = "inbox_sync";
const PRIVATE_INBOX_CHANGE_TABLE = "private_inbox_changes";
const PRIVATE_INBOX_STATE_TABLE = "private_inbox_sync_state";
const PRIVATE_INBOX_CHANGE_PAGE_SIZE = 250;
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

/**
 * The unread boundary must match the history window the member is actually
 * allowed to see. In particular, "last 30 days" means the later of the
 * membership join time and now minus 30 days (not joined_at minus 30 days).
 */
function getRoomHistoryUnreadStartAt(
  membership: DynamicRecord | null | undefined,
  room: DynamicRecord | null | undefined,
  now = Date.now(),
  currentUserId?: string,
): number {
  if (
    currentUserId &&
    getString(room ?? {}, ["creator_id", "owner_id"]) === currentUserId
  ) {
    return 0;
  }

  const joinedAt = getDateValue(membership ?? {}, ["joined_at", "created_at"]);
  const memberMode = getString(membership ?? {}, [
    "history_access_mode",
  ])?.toLowerCase();
  const roomMode = getString(room ?? {}, [
    "new_member_history_visibility",
  ])?.toLowerCase();
  const legacyShowHistory = getBoolean(room ?? {}, [
    "show_history_to_new_members",
  ]);
  const thirtyDaysAgo = now - 30 * 24 * 60 * 60 * 1000;

  const mode = memberMode || roomMode;
  if (
    ["none", "from_joining", "since_joining", "from_join"].includes(mode || "")
  ) {
    // If an old membership has no timestamp, do not suddenly count hidden
    // pre-join history as unread.
    return joinedAt || now;
  }
  if (["last_30_days", "last30days", "30_days"].includes(mode || "")) {
    // The member's history-access mode is a join-time snapshot. Keep its
    // 30-day window anchored to that join, instead of moving the boundary
    // forward every time Messages refreshes.
    return joinedAt
      ? Math.max(0, joinedAt - 30 * 24 * 60 * 60 * 1000)
      : thirtyDaysAgo;
  }
  if (["full", "all", "all_history"].includes(mode || "")) {
    return 0;
  }
  if (legacyShowHistory === false) {
    return joinedAt || now;
  }
  return 0;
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

function isSharedPostForwardPayload(
  payload: ForwardPayload | null | undefined,
): boolean {
  return Boolean(
    payload &&
    (payload.messageType === "post" ||
      payload.messageBody?.startsWith(SHARED_POST_MESSAGE_PREFIX)),
  );
}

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

type RoomParticipantMetrics = { memberCount: number; onlineCount: number };

async function loadRoomParticipantMetrics(
  roomIds: string[],
): Promise<Map<string, RoomParticipantMetrics>> {
  const metrics = new Map<string, RoomParticipantMetrics>();
  const uniqueIds = Array.from(new Set(roomIds.filter(Boolean)));
  if (!uniqueIds.length) return metrics;

  const { data, error } = await (supabase as any).rpc(
    "get_room_participant_metrics",
    { p_room_ids: uniqueIds },
  );

  if (!error && Array.isArray(data)) {
    for (const row of data as DynamicRecord[]) {
      const id = getString(row, ["room_id"]);
      if (!id) continue;
      metrics.set(id, {
        memberCount: Math.max(0, getNumber(row, ["member_count", "people"])),
        onlineCount: Math.max(
          0,
          getNumber(row, ["online_count", "online_people"]),
        ),
      });
    }
    return metrics;
  }

  console.warn(
    "[1Go Messages] Aggregate room metrics unavailable:",
    error?.message,
  );
  await Promise.all(
    uniqueIds.map(async (roomId) => {
      const { data: count, error: countError } = await (supabase as any).rpc(
        "get_room_participant_count",
        { p_room_id: roomId },
      );
      if (!countError && Number.isFinite(Number(count))) {
        metrics.set(roomId, {
          memberCount: Math.max(0, Number(count)),
          onlineCount: 0,
        });
      }
    }),
  );
  return metrics;
}

function isActiveMembershipStatus(value: unknown): boolean {
  const status = String(value ?? "")
    .trim()
    .toLowerCase();
  return status === "active" || status === "muted";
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

function toLocalDateInputValue(date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

async function loadConversationPreferences(
  userId: string,
): Promise<Record<SelectionKey, ConversationPreference> | null> {
  const output: Record<SelectionKey, ConversationPreference> = {};

  try {
    const { data, error } = await (supabase as any)
      .from(CONVERSATION_PREFERENCES_TABLE)
      .select(
        "conversation_type, conversation_id, is_archived, is_favorite, is_deleted, updated_at",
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
        updatedAt: getDateValue(row, ["updated_at"]) || undefined,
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
    .select("is_archived, is_favorite, is_deleted, updated_at")
    .single();

  if (error) throw error;

  return {
    isArchived: Boolean(data?.is_archived),
    isFavorite: Boolean(data?.is_favorite),
    isDeleted: Boolean(data?.is_deleted),
    updatedAt:
      getDateValue((data ?? {}) as DynamicRecord, ["updated_at"]) || undefined,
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
  const currentUserId = session?.userId ?? null;
  const warmMessagesCenter = currentUserId
    ? messagesCenterCache.get(currentUserId)
    : undefined;
  const initialMessagesUi = currentUserId
    ? messagesScreenUiCache.get(currentUserId)
    : undefined;
  const [, setTimeFormatPreference] = useState<TimeFormatPreference>("12h");
  const params = useLocalSearchParams<{
    tab?: string | string[];
    filter?: string | string[];
    forward?: string | string[];
    shareRoom?: string | string[];
  }>();

  const [activeTab, setActiveTab] = useState<"all" | "rooms" | "messages">(
    initialMessagesUi?.activeTab ?? "all",
  );
  const activeTabRef = useRef<"all" | "rooms" | "messages">(
    initialMessagesUi?.activeTab ?? "all",
  );
  const [conversationFilter, setConversationFilter] =
    useState<ConversationFilter>(
      initialMessagesUi?.conversationFilter ?? "all",
    );
  const [conversationPreferences, setConversationPreferences] = useState<
    Record<SelectionKey, ConversationPreference>
  >(() => warmMessagesCenter?.preferences ?? {});
  const [selectedConversations, setSelectedConversations] = useState<
    Set<SelectionKey>
  >(new Set());
  const [selectionBusy, setSelectionBusy] = useState(false);
  const [clearChatVisible, setClearChatVisible] = useState(false);
  const [clearChatMode, setClearChatMode] = useState<"all" | "before">("all");
  const [clearBeforeDate, setClearBeforeDate] = useState(() =>
    toLocalDateInputValue(),
  );
  const [clearChatBusy, setClearChatBusy] = useState(false);
  const [searchQuery, setSearchQuery] = useState(
    initialMessagesUi?.searchQuery ?? "",
  );
  const [isSearchExpanded, setIsSearchExpanded] = useState(() =>
    Boolean(initialMessagesUi?.searchQuery?.trim()),
  );
  const searchInputRef = useRef<TextInput>(null);

  const [joinedRooms, setJoinedRooms] = useState<RoomConversation[]>(
    () => warmMessagesCenter?.rooms ?? [],
  );
  const loadJoinedRoomsRef = useRef<
    ((userId: string) => Promise<RoomConversation[]>) | null
  >(null);
  const [suggestedRooms, setSuggestedRooms] = useState<SuggestedRoom[]>(
    () => warmMessagesCenter?.suggestedRooms ?? [],
  );
  const [privateMessages, setPrivateMessages] = useState<PrivateConversation[]>(
    () => warmMessagesCenter?.privateMessages ?? [],
  );
  const [draftPreviews, setDraftPreviews] = useState<Record<string, string>>(
    {},
  );
  const [isMessagesFocused, setIsMessagesFocused] = useState(false);
  const [typingPreviews, setTypingPreviews] = useState<Record<string, string>>(
    {},
  );
  const typingTimeoutsRef = useRef(
    new Map<string, ReturnType<typeof setTimeout>>(),
  );
  const roomTypingPeersRef = useRef(new Map<string, Map<string, string>>());

  const [isLoading, setIsLoading] = useState(!warmMessagesCenter);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [isRefreshingSuggestedRooms, setIsRefreshingSuggestedRooms] =
    useState(false);
  const [unreadNotificationCount, setUnreadNotificationCount] = useState(0);
  const [messagesStateUserId, setMessagesStateUserId] = useState<string | null>(
    currentUserId,
  );

  const [forwardPayload, setForwardPayload] = useState<ForwardPayload | null>(
    null,
  );
  const [shareRoomPayload, setShareRoomPayload] =
    useState<ShareRoomPayload | null>(null);
  const [selectedForwardDestination, setSelectedForwardDestination] =
    useState<ForwardDestination | null>(null);
  const [forwarding, setForwarding] = useState(false);
  const [forwardCommentary, setForwardCommentary] = useState("");

  const horizontalPadding = Math.max(18, Math.min(26, width * 0.06));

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
      setIsMessagesFocused(true);
      void refreshDraftPreviews();
      return () => setIsMessagesFocused(false);
    }, [refreshDraftPreviews]),
  );
  const userIdRef = useRef<string | null>(currentUserId);
  const suggestedRoomRequestVersionRef = useRef(0);
  const joinedRoomIdsRef = useRef<Set<string>>(new Set());
  // Joined-at is the durable signal that distinguishes a real rejoin from
  // ordinary room_members updates such as last_read_at writes. Realtime UPDATE
  // payloads do not always include OLD non-primary-key columns.
  const membershipJoinedAtByRoomRef = useRef<Map<string, number>>(new Map());
  const privateChatIdsRef = useRef<Set<string>>(new Set());
  const realtimeChannelRef = useRef<any>(null);
  const membershipRefreshInFlightRef = useRef(false);
  const suppressNextPressRef = useRef(false);
  const lastScrollYRef = useRef(initialMessagesUi?.scrollY ?? 0);
  const lastSavedScrollYRef = useRef(initialMessagesUi?.scrollY ?? 0);
  const scrollRef = useRef<ScrollView | null>(null);
  const pendingMessagesScrollRestoreRef = useRef<number | null>(null);
  const restoredMessagesUiForUserRef = useRef<string | null>(null);
  const messagesCacheHydratedForUserRef = useRef<string | null>(null);
  const privateMessagesRef = useRef<PrivateConversation[]>(
    warmMessagesCenter?.privateMessages ?? [],
  );
  const conversationPreferencesRef = useRef<
    Record<SelectionKey, ConversationPreference>
  >(warmMessagesCenter?.preferences ?? {});
  const privateInboxSyncSequenceRef = useRef(
    warmMessagesCenter?.privateInboxSequence ?? 0,
  );
  const privateInboxSyncInFlightRef = useRef<Promise<void> | null>(null);
  const privateInboxSyncRequestedRef = useRef(false);
  const privateInboxChangeLogAvailableRef = useRef(true);
  const privateInboxChangeLogLastProbeAtRef = useRef(0);
  const syncPrivateInboxChangesRef = useRef<
    ((userId: string) => Promise<void>) | null
  >(null);
  const persistedMessagesRowsRef = useRef(new Map<string, string>());
  const persistedMessagesRowIdsRef = useRef(new Map<string, Set<string>>());
  const messagesPersistenceQueueRef = useRef<Promise<void>>(Promise.resolve());

  useEffect(() => {
    if (userIdRef.current !== currentUserId) {
      userIdRef.current = currentUserId;
      privateInboxSyncSequenceRef.current = 0;
      privateInboxChangeLogAvailableRef.current = true;
      privateInboxSyncInFlightRef.current = null;
      privateInboxSyncRequestedRef.current = false;
      privateInboxChangeLogLastProbeAtRef.current = 0;
      messagesCacheHydratedForUserRef.current = null;
      persistedMessagesRowsRef.current.clear();
      persistedMessagesRowIdsRef.current.clear();
      const nextAccountCache = currentUserId
        ? messagesCenterCache.get(currentUserId)
        : undefined;
      const nextRooms = nextAccountCache?.rooms ?? [];
      const nextPrivateMessages = nextAccountCache?.privateMessages ?? [];
      const nextSuggestedRooms = nextAccountCache?.suggestedRooms ?? [];
      const nextPreferences = nextAccountCache?.preferences ?? {};
      privateMessagesRef.current = nextPrivateMessages;
      conversationPreferencesRef.current = nextPreferences;
      privateInboxSyncSequenceRef.current =
        nextAccountCache?.privateInboxSequence ?? 0;
      setJoinedRooms(nextRooms);
      setPrivateMessages(nextPrivateMessages);
      setSuggestedRooms(nextSuggestedRooms);
      setConversationPreferences(nextPreferences);
      setMessagesStateUserId(currentUserId);
      setIsLoading(!nextAccountCache);
    } else {
      privateMessagesRef.current = privateMessages;
      conversationPreferencesRef.current = conversationPreferences;
    }
  }, [currentUserId, privateMessages, conversationPreferences]);

  const lastBackPressAtRef = useRef(0);
  const filterHiddenRef = useRef(initialMessagesUi?.filterHidden ?? false);
  const filterBarHeight = useRef(
    new Animated.Value(initialMessagesUi?.filterHidden ? 0 : 44),
  ).current;
  const selectionEntrance = useRef(new Animated.Value(0)).current;
  const searchDropdownAnimation = useRef(
    new Animated.Value(isSearchExpanded ? 1 : 0),
  ).current;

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
    Animated.spring(searchDropdownAnimation, {
      toValue: isSearchExpanded ? 1 : 0,
      friction: 8,
      tension: 90,
      useNativeDriver: true,
    }).start();

    if (!isSearchExpanded) {
      searchInputRef.current?.blur();
    }
  }, [isSearchExpanded, searchDropdownAnimation]);

  const openSearch = useCallback(() => {
    setIsSearchExpanded(true);
    searchInputRef.current?.focus();
  }, []);

  const closeSearch = useCallback(() => {
    searchInputRef.current?.blur();
    setSearchQuery("");
    setIsSearchExpanded(false);
  }, []);

  useEffect(() => {
    activeTabRef.current = activeTab;
  }, [activeTab]);

  useEffect(() => {
    if (
      !currentUserId ||
      restoredMessagesUiForUserRef.current === currentUserId
    )
      return;
    restoredMessagesUiForUserRef.current = currentUserId;
    const savedUi = messagesScreenUiCache.get(currentUserId);
    if (!savedUi) return;
    setActiveTab(savedUi.activeTab);
    activeTabRef.current = savedUi.activeTab;
    setConversationFilter(savedUi.conversationFilter);
    setSearchQuery(savedUi.searchQuery);
    setIsSearchExpanded(Boolean(savedUi.searchQuery.trim()));
    lastScrollYRef.current = Math.max(0, savedUi.scrollY);
    lastSavedScrollYRef.current = Math.max(0, savedUi.scrollY);
    filterHiddenRef.current = savedUi.filterHidden;
    filterBarHeight.setValue(savedUi.filterHidden ? 0 : 44);
    pendingMessagesScrollRestoreRef.current = Math.max(0, savedUi.scrollY);
  }, [currentUserId, filterBarHeight]);

  useEffect(() => {
    if (
      !currentUserId ||
      restoredMessagesUiForUserRef.current !== currentUserId
    )
      return;
    messagesScreenUiCache.set(currentUserId, {
      activeTab,
      conversationFilter,
      searchQuery,
      scrollY: Math.max(0, lastScrollYRef.current),
      filterHidden: filterHiddenRef.current,
    });
  }, [currentUserId, activeTab, conversationFilter, searchQuery]);

  useEffect(() => {
    userIdRef.current = currentUserId;
  }, [currentUserId]);

  // Re-read the authoritative membership list when a room join is approved.
  // This is deliberately separate from room-message activity: a newly approved
  // member must see the room even before anyone sends the first message.
  const refreshJoinedRoomsFromServer = useCallback(
    async (reason: string) => {
      if (!currentUserId || membershipRefreshInFlightRef.current) return;
      const loader = loadJoinedRoomsRef.current;
      if (!loader) return;

      membershipRefreshInFlightRef.current = true;
      try {
        const refreshedRooms = await loader(currentUserId);
        // A successful rejoin must restore the row even if the user had
        // previously hidden it. An ordinary incoming message must not undo a
        // deliberate Remove-from-Messages preference.
        let nextPreferences = { ...conversationPreferencesRef.current };
        const restoredRoomIds: string[] = [];
        for (const room of refreshedRooms) {
          if (!room.isMember || !room.joinedAt) continue;
          const key = `room:${room.id}` as SelectionKey;
          const saved = nextPreferences[key] ?? DEFAULT_CONVERSATION_PREFERENCE;
          const savedUpdatedAt =
            typeof saved.updatedAt === "number"
              ? saved.updatedAt
              : Date.parse(String(saved.updatedAt || "")) || 0;
          if (saved.isDeleted && room.joinedAt > savedUpdatedAt) {
            nextPreferences = {
              ...nextPreferences,
              [key]: { ...saved, isDeleted: false },
            };
            restoredRoomIds.push(room.id);
          }
        }
        if (restoredRoomIds.length) {
          conversationPreferencesRef.current = nextPreferences;
          setConversationPreferences(nextPreferences);
          await Promise.all(
            restoredRoomIds.map((roomId) =>
              upsertConversationPreference(
                currentUserId,
                "room",
                roomId,
                nextPreferences[`room:${roomId}`],
              ).catch((error) => {
                console.warn(
                  "[1Go Messages] Could not restore a rejoined room preference:",
                  error,
                );
              }),
            ),
          );
        }
      } catch (error) {
        console.warn(
          `[1Go Messages] Could not refresh rooms after ${reason}:`,
          error,
        );
      } finally {
        membershipRefreshInFlightRef.current = false;
      }
    },
    [currentUserId],
  );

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
          const notificationType = String(changed.type || "").toLowerCase();
          if (notificationType === "room_join_approved") {
            // A fresh full load also reconciles per-user Remove-from-Messages
            // state against the new membership joined_at timestamp.
            void refreshJoinedRoomsFromServer(
              "room join approval notification",
            );
          } else if (
            currentUserId &&
            (changed.room_id || changed.entity_type === "room") &&
            ["reply", "mention"].includes(notificationType)
          ) {
            void refreshJoinedRoomsFromServer(
              "room reply/mention notification",
            );
          }
        },
      )
      .subscribe();

    const fallbackPoll = setInterval(() => {
      void loadUnreadNotificationCount();
      void refreshJoinedRoomsFromServer("periodic membership fallback");
    }, 45000);

    return () => {
      clearInterval(fallbackPoll);
      void supabase.removeChannel(channel);
    };
  }, [
    currentUserId,
    loadUnreadNotificationCount,
    refreshJoinedRoomsFromServer,
  ]);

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
    joinedRoomIdsRef.current = new Set(
      joinedRooms.filter((room) => room.isMember).map((room) => room.id),
    );
    const membershipJoinedAtByRoom = new Map<string, number>();
    for (const room of joinedRooms) {
      if (
        Number.isFinite(room.membershipJoinedAt) &&
        room.membershipJoinedAt > 0
      ) {
        membershipJoinedAtByRoom.set(room.id, room.membershipJoinedAt);
      }
    }
    membershipJoinedAtByRoomRef.current = membershipJoinedAtByRoom;
    privateChatIdsRef.current = new Set(
      privateMessages.map((message) => message.id),
    );
  }, [joinedRooms, privateMessages]);

  // Listen to the exact Realtime activity channels already used by the chat
  // screens. This makes the Messages preview react immediately to typing,
  // without polling or waiting for a new message to arrive.
  const roomTypingSubscriptionKey = joinedRooms
    .filter((room) => room.isMember)
    .map((room) => room.id)
    .filter(Boolean)
    .sort()
    .join("|");
  const privateTypingSubscriptionKey = privateMessages
    .map((message) => message.id)
    .filter(Boolean)
    .sort()
    .join("|");

  useEffect(() => {
    if (!currentUserId || !isMessagesFocused) {
      setTypingPreviews({});
      return;
    }

    const channels: Array<ReturnType<typeof supabase.channel>> = [];
    const timers = typingTimeoutsRef.current;
    const roomPeers = roomTypingPeersRef.current;

    const clearTimer = (key: string) => {
      const existing = timers.get(key);
      if (existing) clearTimeout(existing);
      timers.delete(key);
    };

    const removePreview = (key: string) => {
      setTypingPreviews((current) => {
        if (!(key in current)) return current;
        const next = { ...current };
        delete next[key];
        return next;
      });
    };

    const refreshRoomPreview = (roomId: string) => {
      const names = Array.from(roomPeers.get(roomId)?.values() ?? []);
      const previewKey = `room:${roomId}`;
      if (!names.length) {
        removePreview(previewKey);
        return;
      }
      const preview =
        names.length === 1
          ? `${names[0]} is typing…`
          : `${names.length} people are typing…`;
      setTypingPreviews((current) =>
        current[previewKey] === preview
          ? current
          : { ...current, [previewKey]: preview },
      );
    };

    const roomIds = roomTypingSubscriptionKey
      ? roomTypingSubscriptionKey.split("|")
      : [];
    const privateChatIds = privateTypingSubscriptionKey
      ? privateTypingSubscriptionKey.split("|")
      : [];

    for (const roomId of roomIds) {
      const channel = supabase
        .channel(`room-chat-${roomId}`)
        .on("broadcast", { event: "room_activity" }, (event) => {
          const payload = (event?.payload ?? {}) as DynamicRecord;
          const senderId = getString(payload, ["user_id"]);
          const activity = getString(payload, ["activity"]);
          if (
            !senderId ||
            senderId === currentUserId ||
            activity !== "typing"
          ) {
            return;
          }

          const peerMap = roomPeers.get(roomId) ?? new Map<string, string>();
          roomPeers.set(roomId, peerMap);
          const timerKey = `room:${roomId}:${senderId}`;
          clearTimer(timerKey);

          if (payload.active === false) {
            peerMap.delete(senderId);
            refreshRoomPreview(roomId);
            if (!peerMap.size) roomPeers.delete(roomId);
            return;
          }

          const suppliedName = getString(payload, ["display_name"]);
          peerMap.set(senderId, suppliedName || "Someone");
          refreshRoomPreview(roomId);

          // Room Chat sends typing heartbeats while the composer is active.
          // This fallback removes stale state if the stop event is missed.
          const timeout = setTimeout(() => {
            peerMap.delete(senderId);
            timers.delete(timerKey);
            refreshRoomPreview(roomId);
            if (!peerMap.size) roomPeers.delete(roomId);
          }, 5000);
          timers.set(timerKey, timeout);
        })
        .subscribe();
      channels.push(channel);
    }

    for (const chatId of privateChatIds) {
      const previewKey = `message:${chatId}`;
      const channel = supabase
        .channel(`private-chat-${chatId}`)
        .on("broadcast", { event: "private_chat_activity" }, (event) => {
          const payload = (event?.payload ?? {}) as DynamicRecord;
          const senderId = getString(payload, ["user_id"]);
          const activity = getString(payload, ["activity"]);
          if (!senderId || senderId === currentUserId) return;

          clearTimer(previewKey);
          if (activity !== "typing") {
            removePreview(previewKey);
            return;
          }

          setTypingPreviews((current) =>
            current[previewKey] === "Typing…"
              ? current
              : { ...current, [previewKey]: "Typing…" },
          );

          // Private Chat explicitly broadcasts idle, with a timeout as a
          // safety net for disconnects or a missed final broadcast.
          const timeout = setTimeout(() => {
            timers.delete(previewKey);
            removePreview(previewKey);
          }, 6500);
          timers.set(previewKey, timeout);
        })
        .subscribe();
      channels.push(channel);
    }

    return () => {
      channels.forEach((channel) => {
        void supabase.removeChannel(channel);
      });
      timers.forEach((timeout) => clearTimeout(timeout));
      timers.clear();
      roomPeers.clear();
      setTypingPreviews({});
    };
  }, [
    currentUserId,
    isMessagesFocused,
    roomTypingSubscriptionKey,
    privateTypingSubscriptionKey,
  ]);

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
        .or("status.is.null,status.in.(active,muted,left)");

      if (membershipResult.error?.code === "42703") {
        const fallbackMembershipResult = await supabase
          .from("room_members")
          .select("*")
          .eq("user_id", userId)
          .in("status", ["active", "muted"]);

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
        const messageCountResult = await supabase
          .from("room_messages")
          .select("id", { count: "exact", head: true })
          .eq("room_id", roomId)
          .is("deleted_at", null);
        return {
          id: roomId,
          messageCount:
            typeof messageCountResult.count === "number"
              ? messageCountResult.count
              : null,
        };
      });

      const [
        roomsResult,
        messagesResult,
        roomMetricResults,
        participantMetrics,
        liveMetrics,
        roomHighlightsResult,
        personalClearsResult,
      ] = await Promise.all([
        supabase.from("rooms").select("*").in("id", roomIds),
        supabase
          .from("room_messages")
          .select("*")
          .in("room_id", roomIds)
          .order("created_at", { ascending: false })
          .limit(messageLimit),
        Promise.all(roomMetricPromises),
        loadRoomParticipantMetrics(roomIds),
        loadRoomLiveMetrics(
          roomIds.filter((id) => {
            const membership = memberships.find(
              (row: any) => row?.room_id === id,
            );
            return (
              isActiveMembershipStatus(membership?.status) &&
              !membership?.left_at
            );
          }),
        ),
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
        (supabase as any)
          .from("room_chat_user_clears")
          .select("room_id,cleared_before")
          .eq("user_id", userId)
          .in("room_id", roomIds),
      ]);

      const roomMetrics = new Map(
        roomMetricResults.map((metric) => [metric.id, metric]),
      );
      const personalClearMap = new Map<string, number>();
      if (personalClearsResult.error) {
        console.warn(
          "[1Go Messages] Personal room history clear settings unavailable:",
          personalClearsResult.error.message,
        );
      } else {
        for (const clearRow of (personalClearsResult.data ||
          []) as DynamicRecord[]) {
          const clearRoomId = getString(clearRow, ["room_id"]);
          const cutoff = getDateValue(clearRow, ["cleared_before"]);
          if (clearRoomId && cutoff) personalClearMap.set(clearRoomId, cutoff);
        }
      }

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
        const clearCutoff = personalClearMap.get(roomId) ?? 0;
        const messageCreatedAt = getDateValue(raw, ["created_at"]);
        if (clearCutoff && messageCreatedAt < clearCutoff) continue;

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

      // The preview fetch above is deliberately capped because Messages only
      // needs a small recent window for text/search previews. Never use that
      // capped batch as the authoritative unread count: a busy room can have
      // more unread messages than fit in it. Ask Supabase for an exact count
      // per room, applying the same read and history-visibility boundary that
      // Room Chat uses. Limit concurrency to avoid opening one request per room
      // all at once for accounts that belong to many rooms.
      const unreadCountByRoom = new Map<string, number>();
      const unreadBoundaryByRoom = new Map<string, number>();
      const unreadCountNow = Date.now();
      const unreadCountTasks = roomIds.map((roomId) => async () => {
        const membership = memberships.find(
          (candidate: any) => candidate?.room_id === roomId,
        ) as DynamicRecord | undefined;
        const rawStatus = String(membership?.status ?? "active").toLowerCase();
        const currentlyMember =
          !membership?.left_at &&
          !["left", "removed", "banned"].includes(rawStatus);
        if (!currentlyMember) {
          unreadCountByRoom.set(roomId, 0);
          unreadBoundaryByRoom.set(roomId, Date.now());
          return;
        }
        const roomRow = (
          (roomsResult.data ?? []) as unknown as DynamicRecord[]
        ).find((candidate) => getString(candidate, ["id"]) === roomId);
        const persistedReadAt = getDateValue(membership ?? {}, [
          "last_read_at",
        ]);
        const sessionReadAt = roomReadAtCache.get(roomId) ?? 0;
        const historyStartAt = getRoomHistoryUnreadStartAt(
          membership,
          roomRow,
          unreadCountNow,
          userId,
        );
        const unreadAfter = Math.max(
          persistedReadAt,
          sessionReadAt,
          historyStartAt,
          personalClearMap.get(roomId) ?? 0,
        );
        unreadBoundaryByRoom.set(roomId, unreadAfter);

        let query = supabase
          .from("room_messages")
          .select("id", { count: "exact", head: true })
          .eq("room_id", roomId)
          .neq("sender_id", userId)
          .is("deleted_at", null);
        if (unreadAfter > 0) {
          query = query.gt("created_at", new Date(unreadAfter).toISOString());
        }

        const { count, error } = await query;
        if (!error && typeof count === "number") {
          unreadCountByRoom.set(roomId, Math.max(0, count));
          return;
        }

        console.warn(
          `[1Go Messages] Exact unread count unavailable for room ${roomId}; using loaded preview rows:`,
          error?.message,
        );
        const fallbackCount = (roomMessagesByRoom.get(roomId) ?? []).filter(
          (message) => {
            if (getString(message, ["sender_id"]) === userId) return false;
            if (getString(message, ["deleted_at"])) return false;
            const createdAt = getDateValue(message, ["created_at"]);
            return createdAt > unreadAfter;
          },
        ).length;
        unreadCountByRoom.set(roomId, fallbackCount);
      });
      for (let index = 0; index < unreadCountTasks.length; index += 10) {
        await Promise.all(
          unreadCountTasks.slice(index, index + 10).map((run) => run()),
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
          const rawMembershipStatus = String(
            membership?.status ?? "active",
          ).toLowerCase();
          const isMember =
            !membership?.left_at &&
            !["left", "removed", "banned"].includes(rawMembershipStatus);
          const membershipStatus: RoomConversation["membershipStatus"] =
            !isMember
              ? "left"
              : rawMembershipStatus === "muted"
                ? "muted"
                : "active";
          const membershipJoinedAt = getDateValue(membership ?? {}, [
            "joined_at",
            "created_at",
          ]);
          const persistedReadAt = getDateValue(membership ?? {}, [
            "last_read_at",
          ]);
          const sessionReadAt = roomReadAtCache.get(roomId) ?? 0;
          const readAt = Math.max(persistedReadAt, sessionReadAt);

          // Keep the visible-history boundary consistent with the server's
          // can_read_room_message_history() rule. A member's saved access mode
          // is authoritative; room settings are only the legacy fallback.
          const historyAccessStartsAt = getRoomHistoryUnreadStartAt(
            membership,
            raw,
            unreadCountNow,
            userId,
          );
          const unreadAfter = Math.max(
            readAt,
            historyAccessStartsAt,
            unreadBoundaryByRoom.get(roomId) ?? 0,
          );
          const isUnreadRoomMessage = (message: DynamicRecord) => {
            const senderId = getString(message, ["sender_id"]);
            if (senderId === userId) return false;
            if (getString(message, ["deleted_at"])) return false;
            if (!unreadAfter) return true;
            const createdAt = getDateValue(message, ["created_at"]);
            return createdAt > unreadAfter;
          };
          const unread = isMember
            ? (unreadCountByRoom.get(roomId) ??
              roomMessages.filter(isUnreadRoomMessage).length)
            : 0;
          const hasUnreadMention =
            isMember &&
            roomMessages.some(
              (message) =>
                isUnreadRoomMessage(message) &&
                getMentionState(message, userId),
            );

          const highlightItems = isMember
            ? [...(roomHighlightsByRoom.get(roomId) ?? [])].filter((item) => {
                const createdAt = item.createdAt
                  ? Date.parse(item.createdAt)
                  : 0;
                return (
                  (!historyAccessStartsAt ||
                    !createdAt ||
                    createdAt > historyAccessStartsAt) &&
                  (!personalClearMap.get(roomId) ||
                    createdAt >= personalClearMap.get(roomId)!)
                );
              })
            : [];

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
            preview: !isMember
              ? "You left this room"
              : latest
                ? truncatePreview(getMessagePreview(latest, senderName), 58)
                : personalClearMap.has(roomId)
                  ? "Chat cleared for you"
                  : "Join the conversation and meet people",
            time: formatConversationTimestamp(
              !isMember
                ? getDateValue(membership ?? {}, ["left_at", "updated_at"]) ||
                    lastActivity
                : lastActivity,
            ),
            lastActivity: !isMember
              ? getDateValue(membership ?? {}, ["left_at", "updated_at"]) ||
                lastActivity
              : lastActivity,
            joinedAt: membershipJoinedAt || undefined,
            membershipJoinedAt,
            membershipStatus,
            isMember,
            unread,
            people:
              participantMetrics.get(roomId)?.memberCount ??
              getNumber(raw, ["current_participants", "participants"]),
            onlinePeople: participantMetrics.get(roomId)?.onlineCount ?? 0,
            maxParticipants:
              getNumber(raw, [
                "max_participants",
                "participant_limit",
                "max_members",
              ]) || null,
            messageCount: roomMetrics.get(roomId)?.messageCount ?? 0,
            status: getRoomStatus(raw),
            isLive: isMember && liveMetrics.get(roomId) === true,
            isPresenting: isMember && isPresenting,
            hasMention:
              isMember &&
              (hasUnreadMention ||
                highlightItems.some((item) => item.kind === "mention")),
            hasReply:
              isMember && highlightItems.some((item) => item.kind === "reply"),
            highlightCount: isMember ? highlightItems.length : 0,
            highlightMessages: isMember ? highlightItems.slice(0, 100) : [],
            lastMessageIsOwn: isMember && latestSenderId === userId,
            lastMessageStatus: isMember
              ? getMessageStatus(latest, latestSenderId === userId)
              : null,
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
    async (
      userId: string,
      onlyChatIds?: string[],
    ): Promise<PrivateConversation[] | null> => {
      try {
        // The server function returns exactly one summary per membership:
        // peer identity, latest message, and exact unread count. The Messages
        // tab never downloads a page of historical message bodies just to
        // build an inbox preview.
        const { data, error } = await (supabase as any).rpc(
          "get_private_inbox_summaries",
          { p_chat_ids: onlyChatIds?.length ? onlyChatIds : null },
        );
        if (error) throw error;

        const summaryRows = (data ?? []).filter(isRecord) as DynamicRecord[];
        const normalized = await Promise.all(
          summaryRows.map(async (raw): Promise<PrivateConversation | null> => {
            const chatId = getString(raw, ["chat_id", "id"]);
            if (!chatId) return null;

            const profile = isRecord(raw.profile) ? raw.profile : {};
            const latest = isRecord(raw.latest_message)
              ? raw.latest_message
              : null;
            const name =
              getString(profile, [
                "display_name",
                "full_name",
                "name",
                "username",
              ]) ??
              getString(raw, ["chat_name", "name"]) ??
              "1Go User";
            const username = getString(profile, ["username"]);
            const rawAvatar = getString(profile, [
              "profile_photo_url",
              "avatar_url",
              "photo_url",
              "profile_image_url",
            ]);
            const profilePhotoUrl = rawAvatar
              ? await resolveStorageImage(rawAvatar, "profile-media")
              : null;
            const senderId = latest ? getString(latest, ["sender_id"]) : null;
            const lastActivity = getDateValue(
              latest ?? raw,
              latest ? ["created_at"] : ["chat_created_at", "created_at"],
            );
            const unreadCount = Math.max(0, Number(raw.unread_count) || 0);
            const messagePreview = latest
              ? getMessagePreview(latest, senderId === userId ? "You" : null)
              : "Start the conversation";

            return {
              id: chatId,
              name,
              username,
              profilePhotoUrl,
              otherUserId:
                getString(profile, ["id", "user_id"]) ??
                getString(raw, ["peer_user_id", "other_user_id", "user_id"]),
              chatCreatedAt: getString(raw, ["chat_created_at", "created_at"]),
              chatName: getString(raw, ["chat_name", "name"]),
              hasLatestMessage: Boolean(latest),
              preview: truncatePreview(messagePreview, 58),
              time: formatConversationTimestamp(lastActivity),
              unread: unreadCount,
              lastActivity,
              lastMessageIsOwn: senderId === userId,
              lastMessageStatus: getMessageStatus(latest, senderId === userId),
              searchText: [
                name,
                username,
                latest ? getMessagePreview(latest) : "",
              ]
                .filter(Boolean)
                .join(" ")
                .toLowerCase(),
            };
          }),
        );

        const safeNormalized = normalized
          .filter((item): item is PrivateConversation => Boolean(item?.id))
          .sort((a, b) => b.lastActivity - a.lastActivity);

        // Keep the established delivered-receipt behaviour, but fetch only
        // message IDs (never message content) for messages not yet delivered.
        const chatIds = onlyChatIds?.length
          ? onlyChatIds
          : safeNormalized.map((item) => item.id);
        if (chatIds.length) {
          const { data: pendingRows, error: pendingError } = await (
            supabase as any
          )
            .from("private_messages")
            .select("id")
            .in("chat_id", chatIds)
            .neq("sender_id", userId)
            .is("delivered_at", null)
            .limit(1000);
          if (pendingError) {
            console.warn(
              "[1Go Messages] Pending delivery receipts could not be loaded:",
              pendingError.message,
            );
          } else {
            const pendingIds = (pendingRows ?? [])
              .map((row: DynamicRecord) => getString(row, ["id"]))
              .filter((value: string | null): value is string =>
                Boolean(value),
              );
            if (pendingIds.length) {
              await (supabase as any).rpc("mark_private_messages_delivered", {
                p_message_ids: Array.from(new Set(pendingIds)),
              });
            }
          }
        }

        if (!onlyChatIds) {
          privateMessagesRef.current = safeNormalized;
          setPrivateMessages(safeNormalized);
        }
        return safeNormalized;
      } catch (error) {
        console.warn(
          "[1Go Messages] Failed to load private inbox summaries:",
          error,
        );
        // Retain the last successful local inbox if summary synchronization
        // fails. The next foreground/reconnect will retry.
        return null;
      }
    },
    [],
  );

  /* ==========================================================
     PRIVATE INBOX CHANGE SYNCHRONIZATION
  ========================================================== */

  const readPrivateInboxServerSequence = useCallback(async (userId: string) => {
    const { data, error } = await (supabase as any)
      .from(PRIVATE_INBOX_STATE_TABLE)
      .select("last_sequence")
      .eq("user_id", userId)
      .maybeSingle();
    if (error) throw error;
    return Math.max(0, Number(data?.last_sequence) || 0);
  }, []);

  const persistPrivateInboxConversation = useCallback(
    async (userId: string, conversation: PrivateConversation) => {
      if (isExpoGoRuntime()) return;
      const cachedAvatar = await persistMessagesImage(
        userId,
        "private",
        conversation.id,
        conversation.profilePhotoUrl,
      );
      await cacheRecord(
        userId,
        MESSAGES_PRIVATE_NAMESPACE,
        conversation.id,
        { ...conversation, profilePhotoUrl: cachedAvatar },
        {
          serverUpdatedAt: new Date(
            conversation.lastActivity || 0,
          ).toISOString(),
        },
      );
      persistedMessagesRowsRef.current.set(
        `${MESSAGES_PRIVATE_NAMESPACE}:${conversation.id}`,
        JSON.stringify(conversation),
      );
      const ids =
        persistedMessagesRowIdsRef.current.get(MESSAGES_PRIVATE_NAMESPACE) ??
        new Set<string>();
      ids.add(conversation.id);
      persistedMessagesRowIdsRef.current.set(MESSAGES_PRIVATE_NAMESPACE, ids);
    },
    [],
  );

  const syncPrivateInboxChanges = useCallback(
    async (userId: string): Promise<void> => {
      if (!userId) return;
      if (privateInboxSyncInFlightRef.current) {
        privateInboxSyncRequestedRef.current = true;
        await privateInboxSyncInFlightRef.current;
        return;
      }

      // If the screen was first used before the server migration was installed,
      // probe again occasionally. On success, establish a baseline at the
      // current server sequence; the inbox itself was already bootstrapped.
      if (!privateInboxChangeLogAvailableRef.current) {
        if (Date.now() - privateInboxChangeLogLastProbeAtRef.current < 30_000)
          return;
        privateInboxChangeLogLastProbeAtRef.current = Date.now();
        try {
          const baseline = await readPrivateInboxServerSequence(userId);
          privateInboxSyncSequenceRef.current = baseline;
          privateInboxChangeLogAvailableRef.current = true;
          if (!isExpoGoRuntime()) {
            await cacheRecord(
              userId,
              MESSAGES_META_NAMESPACE,
              MESSAGES_META_RECORD_ID,
              {
                initialSyncComplete: true,
                privateInboxSequence: baseline,
                privateInboxConversationCount:
                  privateMessagesRef.current.length,
                cachedAt: Date.now(),
              },
            );
          }
          const warm = messagesCenterCache.get(userId);
          if (warm)
            messagesCenterCache.set(userId, {
              ...warm,
              privateInboxSequence: baseline,
              cachedAt: Date.now(),
            });
        } catch {
          return;
        }
      }

      const syncTask = (async () => {
        let cursor = Math.max(0, privateInboxSyncSequenceRef.current);
        let reachedEnd = false;
        let batches = 0;

        while (!reachedEnd && batches < 20) {
          batches += 1;
          const { data, error } = await (supabase as any)
            .from(PRIVATE_INBOX_CHANGE_TABLE)
            .select("sequence, chat_id, change_type, entity_id, payload")
            .eq("user_id", userId)
            .gt("sequence", cursor)
            .order("sequence", { ascending: true })
            .limit(PRIVATE_INBOX_CHANGE_PAGE_SIZE);

          if (error) {
            const code = String(error.code || "");
            const detail = String(error.message || error);
            if (
              code === "42P01" ||
              code === "PGRST205" ||
              /does not exist|schema cache/i.test(detail)
            ) {
              privateInboxChangeLogAvailableRef.current = false;
              console.warn(
                "[1Go Messages] Incremental inbox sync is not installed. Apply 20261214_0003_messages_private_inbox_change_log.sql:",
                detail,
              );
              return;
            }
            throw error;
          }

          const changes = (data ?? []) as PrivateInboxChange[];
          if (!changes.length) {
            reachedEnd = true;
            break;
          }

          const chatIds = Array.from(
            new Set(
              changes
                .map((change) => String(change.chat_id || "").trim())
                .filter(Boolean),
            ),
          );
          const preferenceChanges = changes.filter(
            (change) => change.change_type === "preference_changed",
          );

          let nextPrivateMessages = privateMessagesRef.current.slice();
          let nextPreferences = { ...conversationPreferencesRef.current };
          let hasPrivateChanges = false;
          let hasPreferenceChanges = false;

          // Re-read only the affected conversation IDs. This intentionally
          // avoids re-querying every private_chat_members row and the message
          // preview history for every conversation in the inbox.
          if (chatIds.length) {
            const refreshed = await loadPrivateMessages(userId, chatIds);
            if (refreshed === null) {
              throw new Error(
                "An affected private conversation could not be synchronized.",
              );
            }
            const refreshedById = new Map(
              refreshed.map((item) => [item.id, item]),
            );
            for (const chatId of chatIds) {
              const updated = refreshedById.get(chatId);
              nextPrivateMessages = nextPrivateMessages.filter(
                (item) => item.id !== chatId,
              );
              if (updated) {
                nextPrivateMessages.push(updated);
                await persistPrivateInboxConversation(userId, updated);
              } else {
                await removeCachedRecord(
                  userId,
                  MESSAGES_PRIVATE_NAMESPACE,
                  chatId,
                ).catch(() => undefined);
                persistedMessagesRowsRef.current.delete(
                  `${MESSAGES_PRIVATE_NAMESPACE}:${chatId}`,
                );
                persistedMessagesRowIdsRef.current
                  .get(MESSAGES_PRIVATE_NAMESPACE)
                  ?.delete(chatId);
              }
              hasPrivateChanges = true;
            }
            nextPrivateMessages.sort((a, b) => b.lastActivity - a.lastActivity);
          }

          for (const change of changes) {
            const chatId = String(change.chat_id || "");
            if (
              change.change_type === "message_inserted" &&
              chatId &&
              nextPreferences[`message:${chatId}` as SelectionKey]?.isDeleted
            ) {
              const key = `message:${chatId}` as SelectionKey;
              nextPreferences[key] = {
                ...nextPreferences[key],
                isDeleted: false,
              };
              hasPreferenceChanges = true;
              if (!isExpoGoRuntime()) {
                await cacheRecord(userId, MESSAGES_PREFERENCES_NAMESPACE, key, {
                  key,
                  preference: nextPreferences[key],
                });
              }
              persistedMessagesRowsRef.current.set(
                `${MESSAGES_PREFERENCES_NAMESPACE}:${key}`,
                JSON.stringify(nextPreferences[key]),
              );
              const preferenceIds =
                persistedMessagesRowIdsRef.current.get(
                  MESSAGES_PREFERENCES_NAMESPACE,
                ) ?? new Set<string>();
              preferenceIds.add(key);
              persistedMessagesRowIdsRef.current.set(
                MESSAGES_PREFERENCES_NAMESPACE,
                preferenceIds,
              );
              await upsertConversationPreference(userId, "message", chatId, {
                ...nextPreferences[key],
                isDeleted: false,
              }).catch((preferenceError) => {
                console.warn(
                  "[1Go Messages] Could not restore a conversation after a new message:",
                  preferenceError,
                );
              });
            }
          }

          for (const change of preferenceChanges) {
            const payload = isRecord(change.payload) ? change.payload : {};
            const kind = getString(payload, [
              "conversation_type",
            ]) as ConversationKind | null;
            const id = getString(payload, ["conversation_id"]);
            if (!kind || !id || (kind !== "room" && kind !== "message"))
              continue;
            const key = `${kind}:${id}` as SelectionKey;
            const preference: ConversationPreference = {
              isArchived: getBoolean(payload, ["is_archived"]) ?? false,
              isFavorite: getBoolean(payload, ["is_favorite"]) ?? false,
              isDeleted: getBoolean(payload, ["is_deleted"]) ?? false,
              updatedAt: getDateValue(payload, ["updated_at"]) || undefined,
            };
            nextPreferences[key] = preference;
            if (!isExpoGoRuntime()) {
              await cacheRecord(userId, MESSAGES_PREFERENCES_NAMESPACE, key, {
                key,
                preference,
              });
            }
            persistedMessagesRowsRef.current.set(
              `${MESSAGES_PREFERENCES_NAMESPACE}:${key}`,
              JSON.stringify(preference),
            );
            const ids =
              persistedMessagesRowIdsRef.current.get(
                MESSAGES_PREFERENCES_NAMESPACE,
              ) ?? new Set<string>();
            ids.add(key);
            persistedMessagesRowIdsRef.current.set(
              MESSAGES_PREFERENCES_NAMESPACE,
              ids,
            );
            hasPreferenceChanges = true;
          }

          // Persist the changed conversation rows and preference rows first.
          // Only then advance the durable sequence checkpoint. A crash before
          // this point simply replays idempotent changes on the next launch.
          if (hasPrivateChanges) {
            privateMessagesRef.current = nextPrivateMessages;
            setPrivateMessages(nextPrivateMessages);
          }
          if (hasPreferenceChanges) {
            conversationPreferencesRef.current = nextPreferences;
            setConversationPreferences(nextPreferences);
          }

          const lastSequence = Math.max(
            cursor,
            ...changes.map((change) => Number(change.sequence) || 0),
          );
          if (!isExpoGoRuntime()) {
            await cacheRecord(
              userId,
              MESSAGES_META_NAMESPACE,
              MESSAGES_META_RECORD_ID,
              {
                initialSyncComplete: true,
                privateInboxSequence: lastSequence,
                privateInboxConversationCount: nextPrivateMessages.length,
                cachedAt: Date.now(),
              },
            );
          }
          cursor = lastSequence;
          privateInboxSyncSequenceRef.current = cursor;
          const warm = messagesCenterCache.get(userId);
          if (warm) {
            messagesCenterCache.set(userId, {
              ...warm,
              privateMessages: nextPrivateMessages,
              preferences: nextPreferences,
              privateInboxSequence: cursor,
              cachedAt: Date.now(),
            });
          }

          if (changes.length < PRIVATE_INBOX_CHANGE_PAGE_SIZE) {
            reachedEnd = true;
          }
        }
      })();

      privateInboxSyncInFlightRef.current = syncTask;
      try {
        await syncTask;
      } catch (syncError) {
        console.warn(
          "[1Go Messages] Incremental inbox synchronization will retry:",
          syncError,
        );
      } finally {
        if (privateInboxSyncInFlightRef.current === syncTask) {
          privateInboxSyncInFlightRef.current = null;
        }
        if (privateInboxSyncRequestedRef.current) {
          privateInboxSyncRequestedRef.current = false;
          void syncPrivateInboxChangesRef.current?.(userId);
        }
      }
    },
    [
      loadPrivateMessages,
      persistPrivateInboxConversation,
      readPrivateInboxServerSequence,
    ],
  );
  syncPrivateInboxChangesRef.current = syncPrivateInboxChanges;

  /* ==========================================================
     LOCAL-FIRST MESSAGE CENTER
  ========================================================== */

  const loadData = useCallback(
    async (mode: "initial" | "refresh" | "background" = "initial") => {
      const userId = session?.userId;
      if (!userId) {
        setIsLoading(false);
        setIsRefreshing(false);
        return;
      }

      if (mode === "refresh") setIsRefreshing(true);
      // Do not put the whole page behind a loading screen while local records
      // are being read or while an incremental sync is running.
      if (mode !== "initial") setIsLoading(false);

      try {
        let hasLocalInbox = messagesCenterCache.has(userId);
        let needsInitialBootstrap = !hasLocalInbox;
        if (messagesCacheHydratedForUserRef.current !== userId) {
          if (isExpoGoRuntime()) {
            messagesCacheHydratedForUserRef.current = userId;
          } else {
            try {
              const [
                cachedRooms,
                cachedPrivate,
                cachedSuggested,
                cachedPreferences,
                cachedMeta,
                legacyRecord,
              ] = await Promise.all([
                getCachedRecords<RoomConversation>(
                  userId,
                  MESSAGES_ROOMS_NAMESPACE,
                  500,
                ),
                getCachedRecords<PrivateConversation>(
                  userId,
                  MESSAGES_PRIVATE_NAMESPACE,
                  2000,
                ),
                getCachedRecords<SuggestedRoom>(
                  userId,
                  MESSAGES_SUGGESTED_NAMESPACE,
                  SUGGESTED_ROOM_CANDIDATE_LIMIT,
                ),
                getCachedRecords<{
                  key: SelectionKey;
                  preference: ConversationPreference;
                }>(userId, MESSAGES_PREFERENCES_NAMESPACE, 1000),
                getCachedRecord<any>(
                  userId,
                  MESSAGES_META_NAMESPACE,
                  MESSAGES_META_RECORD_ID,
                ),
                getCachedRecord<MessagesCenterOfflineSnapshot>(
                  userId,
                  MESSAGES_OFFLINE_NAMESPACE,
                  MESSAGES_OFFLINE_RECORD_ID,
                ),
              ]);

              let safeRooms = cachedRooms
                .map((entry) => entry.data)
                .filter((item): item is RoomConversation => Boolean(item?.id));
              let safePrivateMessages = cachedPrivate
                .map((entry) => entry.data)
                .filter((item): item is PrivateConversation =>
                  Boolean(item?.id),
                );
              let safeSuggestedRooms = cachedSuggested
                .map((entry) => entry.data)
                .filter((item): item is SuggestedRoom => Boolean(item?.id));
              let safePreferences: Record<
                SelectionKey,
                ConversationPreference
              > = {};
              for (const entry of cachedPreferences) {
                const key = entry.data?.key;
                const preference = entry.data?.preference;
                if (key && preference) safePreferences[key] = preference;
              }

              // Migrate the previous single-record inbox snapshot without
              // forcing users to download their conversations again.
              const legacy = legacyRecord?.data ?? null;
              if (legacy) {
                if (!safeRooms.length && Array.isArray(legacy.rooms))
                  safeRooms = legacy.rooms;
                if (
                  !safePrivateMessages.length &&
                  Array.isArray(legacy.privateMessages)
                )
                  safePrivateMessages = legacy.privateMessages;
                if (
                  !safeSuggestedRooms.length &&
                  Array.isArray(legacy.suggestedRooms)
                )
                  safeSuggestedRooms = legacy.suggestedRooms;
                if (
                  !Object.keys(safePreferences).length &&
                  legacy.preferences &&
                  typeof legacy.preferences === "object"
                )
                  safePreferences = legacy.preferences;
              }

              const cachedMetaData = cachedMeta?.data ?? {};
              const initialSyncComplete = Boolean(
                cachedMetaData.initialSyncComplete,
              );
              const expectedPrivateConversationCount = Number.isFinite(
                Number(cachedMetaData.privateInboxConversationCount),
              )
                ? Number(cachedMetaData.privateInboxConversationCount)
                : null;
              const savedSequence =
                Number(
                  cachedMetaData.privateInboxSequence ??
                    legacy?.privateInboxSequence ??
                    0,
                ) || 0;

              safeSuggestedRooms = safeSuggestedRooms.map((room) => ({
                ...room,
                status: "Active" as const,
              }));

              hasLocalInbox = Boolean(
                initialSyncComplete ||
                legacy ||
                safeRooms.length ||
                safePrivateMessages.length ||
                safeSuggestedRooms.length,
              );
              // Partially written per-row records are useful to display, but
              // they do not prove the first inbox bootstrap completed.
              // An older aggregate snapshot is displayed immediately, then
              // reconciled once into the new per-conversation format. Only the
              // new durable meta record proves this version completed bootstrap.
              needsInitialBootstrap =
                !initialSyncComplete ||
                expectedPrivateConversationCount === null ||
                expectedPrivateConversationCount !== safePrivateMessages.length;

              if (hasLocalInbox) {
                setIsLoading(false);
                setJoinedRooms(safeRooms);
                setPrivateMessages(safePrivateMessages);
                setSuggestedRooms(safeSuggestedRooms);
                setConversationPreferences(safePreferences);
                privateMessagesRef.current = safePrivateMessages;
                conversationPreferencesRef.current = safePreferences;
                privateInboxSyncSequenceRef.current = savedSequence;

                messagesCenterCache.set(userId, {
                  rooms: safeRooms,
                  privateMessages: safePrivateMessages,
                  suggestedRooms: safeSuggestedRooms,
                  preferences: safePreferences,
                  privateInboxSequence: savedSequence,
                  cachedAt:
                    Number(cachedMetaData.cachedAt || legacy?.cachedAt) || 0,
                });

                // Mark only records actually read from the per-row namespaces
                // as persisted. Legacy aggregate rows must still be copied into
                // the new one-record-per-conversation format by the writer below.
                persistedMessagesRowIdsRef.current.set(
                  MESSAGES_ROOMS_NAMESPACE,
                  new Set(cachedRooms.map((entry) => entry.data.id)),
                );
                persistedMessagesRowIdsRef.current.set(
                  MESSAGES_PRIVATE_NAMESPACE,
                  new Set(cachedPrivate.map((entry) => entry.data.id)),
                );
                persistedMessagesRowIdsRef.current.set(
                  MESSAGES_SUGGESTED_NAMESPACE,
                  new Set(cachedSuggested.map((entry) => entry.data.id)),
                );
                persistedMessagesRowIdsRef.current.set(
                  MESSAGES_PREFERENCES_NAMESPACE,
                  new Set(
                    cachedPreferences
                      .map((entry) => entry.data.key)
                      .filter(Boolean),
                  ),
                );
                for (const entry of cachedRooms)
                  persistedMessagesRowsRef.current.set(
                    `${MESSAGES_ROOMS_NAMESPACE}:${entry.data.id}`,
                    JSON.stringify(entry.data),
                  );
                for (const entry of cachedPrivate)
                  persistedMessagesRowsRef.current.set(
                    `${MESSAGES_PRIVATE_NAMESPACE}:${entry.data.id}`,
                    JSON.stringify(entry.data),
                  );
                for (const entry of cachedSuggested)
                  persistedMessagesRowsRef.current.set(
                    `${MESSAGES_SUGGESTED_NAMESPACE}:${entry.data.id}`,
                    JSON.stringify(entry.data),
                  );
                for (const entry of cachedPreferences)
                  if (entry.data?.key)
                    persistedMessagesRowsRef.current.set(
                      `${MESSAGES_PREFERENCES_NAMESPACE}:${entry.data.key}`,
                      JSON.stringify(entry.data.preference),
                    );

                const savedPosition = await getFeedPosition(
                  userId,
                  "messages_center",
                );
                if (savedPosition) {
                  const restoredY = Math.max(0, savedPosition.offsetY || 0);
                  lastScrollYRef.current = restoredY;
                  lastSavedScrollYRef.current = restoredY;
                  requestAnimationFrame(() =>
                    requestAnimationFrame(() => {
                      scrollRef.current?.scrollTo({
                        y: restoredY,
                        animated: false,
                      });
                    }),
                  );
                }
                setIsLoading(false);
              }

              messagesCacheHydratedForUserRef.current = userId;
            } catch (cacheError) {
              console.warn(
                "[1Go Offline] Messages records could not be restored:",
                cacheError,
              );
              messagesCacheHydratedForUserRef.current = userId;
            }
          }
        }

        const networkState = await getOfflineNetworkState().catch(() => ({
          isOnline: true,
        }));
        if (!networkState.isOnline) {
          setIsLoading(false);
          setIsRefreshing(false);
          return;
        }

        if (needsInitialBootstrap) {
          // First login / first use on this device: take a sequence checkpoint
          // before loading the initial inbox. Changes committed during that
          // bootstrap are then replayed from this exact point.
          if (!hasLocalInbox) setIsLoading(true);
          let startingSequence = 0;
          try {
            startingSequence = await readPrivateInboxServerSequence(userId);
            privateInboxChangeLogAvailableRef.current = true;
          } catch (sequenceError) {
            privateInboxChangeLogAvailableRef.current = false;
            console.warn(
              "[1Go Messages] Could not read the inbox sync position. Run the Messages inbox migration:",
              sequenceError,
            );
          }

          const [rooms, privateResult, preferences] = await Promise.all([
            loadJoinedRooms(userId),
            loadPrivateMessages(userId),
            loadConversationPreferences(userId),
          ]);
          if (privateResult === null) {
            throw new Error(
              "The private inbox summary could not be loaded. Apply the Messages inbox SQL migration, then reopen Messages.",
            );
          }

          const nextPrivateMessages = privateResult;
          let nextPreferences =
            preferences ?? conversationPreferencesRef.current;
          const rejoinedRoomIds: string[] = [];
          for (const room of rooms) {
            const key = `room:${room.id}` as SelectionKey;
            const savedPreference = nextPreferences[key];
            if (
              savedPreference?.isDeleted &&
              typeof room.joinedAt === "number" &&
              room.joinedAt > 0 &&
              typeof savedPreference.updatedAt === "number" &&
              room.joinedAt > savedPreference.updatedAt
            ) {
              nextPreferences = {
                ...nextPreferences,
                [key]: { ...savedPreference, isDeleted: false },
              };
              rejoinedRoomIds.push(room.id);
            }
          }

          setJoinedRooms(rooms);
          setPrivateMessages(nextPrivateMessages);
          setConversationPreferences(nextPreferences);
          privateMessagesRef.current = nextPrivateMessages;
          conversationPreferencesRef.current = nextPreferences;
          privateInboxSyncSequenceRef.current = startingSequence;

          if (rejoinedRoomIds.length) {
            await Promise.all(
              rejoinedRoomIds.map((roomId) =>
                upsertConversationPreference(userId, "room", roomId, {
                  ...nextPreferences[`room:${roomId}` as SelectionKey],
                  isDeleted: false,
                }).catch((error) =>
                  console.warn(
                    "[1Go Messages] Could not restore a rejoined room:",
                    error,
                  ),
                ),
              ),
            );
          }

          // Save initial rows separately. A later update to one conversation
          // only overwrites that conversation's SQLite row. Expo Go deliberately
          // skips SQLCipher; its online session still uses the warm in-memory list.
          if (!isExpoGoRuntime()) {
            // Save initial rows separately. A later update to one conversation
            // only overwrites that conversation's SQLite row.
            await Promise.all([
              ...rooms.map(async (room, index) => {
                const imageUrl =
                  index < MESSAGES_OFFLINE_MAX_ROOM_IMAGES
                    ? await persistMessagesImage(
                        userId,
                        "room",
                        room.id,
                        room.imageUrl,
                      )
                    : null;
                await cacheRecord(userId, MESSAGES_ROOMS_NAMESPACE, room.id, {
                  ...room,
                  imageUrl,
                });
              }),
              ...nextPrivateMessages.map(async (conversation, index) => {
                const profilePhotoUrl =
                  index < MESSAGES_OFFLINE_MAX_PRIVATE_AVATARS
                    ? await persistMessagesImage(
                        userId,
                        "private",
                        conversation.id,
                        conversation.profilePhotoUrl,
                      )
                    : null;
                await cacheRecord(
                  userId,
                  MESSAGES_PRIVATE_NAMESPACE,
                  conversation.id,
                  { ...conversation, profilePhotoUrl },
                );
              }),
              ...suggestedRooms.map(async (room, index) => {
                const imageUrl =
                  index < MESSAGES_OFFLINE_MAX_SUGGESTED_IMAGES
                    ? await persistMessagesImage(
                        userId,
                        "room",
                        room.id,
                        room.imageUrl,
                      )
                    : null;
                await cacheRecord(
                  userId,
                  MESSAGES_SUGGESTED_NAMESPACE,
                  room.id,
                  { ...room, imageUrl, status: "Active" },
                );
              }),
              ...Object.entries(nextPreferences).map(([key, preference]) =>
                cacheRecord(userId, MESSAGES_PREFERENCES_NAMESPACE, key, {
                  key,
                  preference,
                }),
              ),
            ]);

            await cacheRecord(
              userId,
              MESSAGES_META_NAMESPACE,
              MESSAGES_META_RECORD_ID,
              {
                initialSyncComplete: true,
                privateInboxSequence: startingSequence,
                privateInboxConversationCount: nextPrivateMessages.length,
                cachedAt: Date.now(),
              },
            );

            // Seed write signatures so the state-persistence effect does not
            // immediately rewrite the rows just committed by this bootstrap.
            persistedMessagesRowIdsRef.current.set(
              MESSAGES_ROOMS_NAMESPACE,
              new Set(rooms.map((room) => room.id)),
            );
            persistedMessagesRowIdsRef.current.set(
              MESSAGES_PRIVATE_NAMESPACE,
              new Set(nextPrivateMessages.map((item) => item.id)),
            );
            persistedMessagesRowIdsRef.current.set(
              MESSAGES_SUGGESTED_NAMESPACE,
              new Set(suggestedRooms.map((item) => item.id)),
            );
            persistedMessagesRowIdsRef.current.set(
              MESSAGES_PREFERENCES_NAMESPACE,
              new Set(Object.keys(nextPreferences)),
            );
            for (const room of rooms)
              persistedMessagesRowsRef.current.set(
                `${MESSAGES_ROOMS_NAMESPACE}:${room.id}`,
                JSON.stringify(room),
              );
            for (const item of nextPrivateMessages)
              persistedMessagesRowsRef.current.set(
                `${MESSAGES_PRIVATE_NAMESPACE}:${item.id}`,
                JSON.stringify(item),
              );
            for (const item of suggestedRooms)
              persistedMessagesRowsRef.current.set(
                `${MESSAGES_SUGGESTED_NAMESPACE}:${item.id}`,
                JSON.stringify(item),
              );
            for (const [key, preference] of Object.entries(nextPreferences))
              persistedMessagesRowsRef.current.set(
                `${MESSAGES_PREFERENCES_NAMESPACE}:${key}`,
                JSON.stringify(preference),
              );
            await removeCachedRecord(
              userId,
              MESSAGES_OFFLINE_NAMESPACE,
              MESSAGES_OFFLINE_RECORD_ID,
            ).catch(() => undefined);
          }
          messagesCenterCache.set(userId, {
            rooms,
            privateMessages: nextPrivateMessages,
            suggestedRooms,
            preferences: nextPreferences,
            privateInboxSequence: startingSequence,
            cachedAt: Date.now(),
          });
          await syncPrivateInboxChanges(userId);
          setIsLoading(false);

          const joinedRoomIds = new Set(rooms.map((room) => room.id));
          void loadSuggestedRooms(joinedRoomIds, false).catch((error) => {
            console.warn("[1Go Messages] Suggested room load failed:", error);
          });
        } else {
          // Normal reopen, focus and reconnect: no all-membership query and no
          // all-message preview query. Retrieve only changes after the durable
          // per-user sequence checkpoint.
          await syncPrivateInboxChanges(userId);

          if (mode === "refresh") {
            const rooms = await loadJoinedRooms(userId);
            setJoinedRooms(rooms);
            await loadSuggestedRooms(
              new Set(rooms.map((room) => room.id)),
              true,
            ).catch((error) => {
              console.warn(
                "[1Go Messages] Suggested room refresh failed:",
                error,
              );
            });
          }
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
    [
      session?.userId,
      loadJoinedRooms,
      loadPrivateMessages,
      loadSuggestedRooms,
      readPrivateInboxServerSequence,
      syncPrivateInboxChanges,
    ],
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
      setConversationPreferences(cached.preferences ?? {});
      privateMessagesRef.current = cached.privateMessages;
      conversationPreferencesRef.current = cached.preferences ?? {};
      privateInboxSyncSequenceRef.current = cached.privateInboxSequence ?? 0;
      setIsLoading(false);

      // A warm inbox is already complete locally. Catch up only ordered private
      // inbox changes; do not reload/rebuild the Messages list on return.
      void syncPrivateInboxChangesRef.current?.(userId);
      return;
    }

    void loadData("initial");
  }, [session?.userId, loadData]);

  useEffect(() => {
    if (!currentUserId) return;
    const userId = currentUserId;
    const unsubscribeNetwork = subscribeToOfflineNetwork((state) => {
      if (state.isOnline) {
        void syncPrivateInboxChangesRef.current?.(userId);
      }
    });
    const appStateSubscription = AppState.addEventListener(
      "change",
      (state) => {
        if (state === "active") {
          void syncPrivateInboxChangesRef.current?.(userId);
        }
      },
    );
    return () => {
      unsubscribeNetwork();
      appStateSubscription.remove();
    };
  }, [currentUserId]);

  // Persist individual inbox records. Signatures prevent unchanged rows from
  // being rewritten when another conversation receives a message or receipt.
  useEffect(() => {
    if (
      !currentUserId ||
      messagesCacheHydratedForUserRef.current !== currentUserId
    )
      return;

    // Keep the warm in-memory inbox current in every runtime. Expo Go skips
    // SQLCipher persistence, but same-session navigation should still be instant.
    messagesCenterCache.set(currentUserId, {
      rooms: joinedRooms,
      privateMessages,
      suggestedRooms,
      preferences: conversationPreferences,
      privateInboxSequence: privateInboxSyncSequenceRef.current,
      cachedAt: Date.now(),
    });

    if (isExpoGoRuntime()) return;

    messagesPersistenceQueueRef.current = messagesPersistenceQueueRef.current
      .then(async () => {
        const persistCollection = async <T extends { id: string }>(
          namespace: string,
          rows: T[],
          makeDurable: (row: T, index: number) => Promise<T>,
        ) => {
          const ids = new Set(rows.map((row) => row.id));
          const knownIds =
            persistedMessagesRowIdsRef.current.get(namespace) ??
            new Set<string>();
          for (const staleId of knownIds) {
            if (ids.has(staleId)) continue;
            await removeCachedRecord(currentUserId, namespace, staleId).catch(
              () => undefined,
            );
            persistedMessagesRowsRef.current.delete(`${namespace}:${staleId}`);
          }
          for (const [index, row] of rows.entries()) {
            const signature = JSON.stringify(row);
            const cacheKey = `${namespace}:${row.id}`;
            if (persistedMessagesRowsRef.current.get(cacheKey) === signature)
              continue;
            const durable = await makeDurable(row, index);
            await cacheRecord(currentUserId, namespace, row.id, durable);
            persistedMessagesRowsRef.current.set(cacheKey, signature);
          }
          persistedMessagesRowIdsRef.current.set(namespace, ids);
        };

        await persistCollection(
          MESSAGES_ROOMS_NAMESPACE,
          joinedRooms,
          async (room, index) => ({
            ...room,
            imageUrl:
              index < MESSAGES_OFFLINE_MAX_ROOM_IMAGES
                ? await persistMessagesImage(
                    currentUserId,
                    "room",
                    room.id,
                    room.imageUrl,
                  )
                : null,
            isLive: false,
            isPresenting: false,
            status: (room.status === "Upcoming"
              ? "Upcoming"
              : "Active") as RoomConversation["status"],
          }),
        );

        await persistCollection(
          MESSAGES_PRIVATE_NAMESPACE,
          privateMessages,
          async (conversation, index) => ({
            ...conversation,
            profilePhotoUrl:
              index < MESSAGES_OFFLINE_MAX_PRIVATE_AVATARS
                ? await persistMessagesImage(
                    currentUserId,
                    "private",
                    conversation.id,
                    conversation.profilePhotoUrl,
                  )
                : null,
          }),
        );

        await persistCollection(
          MESSAGES_SUGGESTED_NAMESPACE,
          suggestedRooms,
          async (room, index) => ({
            ...room,
            imageUrl:
              index < MESSAGES_OFFLINE_MAX_SUGGESTED_IMAGES
                ? await persistMessagesImage(
                    currentUserId,
                    "room",
                    room.id,
                    room.imageUrl,
                  )
                : null,
            status: "Active" as const,
          }),
        );

        const preferenceIds = new Set(Object.keys(conversationPreferences));
        const knownPreferenceIds =
          persistedMessagesRowIdsRef.current.get(
            MESSAGES_PREFERENCES_NAMESPACE,
          ) ?? new Set<string>();
        for (const staleId of knownPreferenceIds) {
          if (preferenceIds.has(staleId)) continue;
          await removeCachedRecord(
            currentUserId,
            MESSAGES_PREFERENCES_NAMESPACE,
            staleId,
          ).catch(() => undefined);
          persistedMessagesRowsRef.current.delete(
            `${MESSAGES_PREFERENCES_NAMESPACE}:${staleId}`,
          );
        }
        for (const [key, preference] of Object.entries(
          conversationPreferences,
        )) {
          const signature = JSON.stringify(preference);
          const cacheKey = `${MESSAGES_PREFERENCES_NAMESPACE}:${key}`;
          if (persistedMessagesRowsRef.current.get(cacheKey) === signature)
            continue;
          await cacheRecord(
            currentUserId,
            MESSAGES_PREFERENCES_NAMESPACE,
            key,
            { key, preference },
          );
          persistedMessagesRowsRef.current.set(cacheKey, signature);
        }
        persistedMessagesRowIdsRef.current.set(
          MESSAGES_PREFERENCES_NAMESPACE,
          preferenceIds,
        );
      })
      .catch((error) => {
        console.warn(
          "[1Go Offline] A changed Messages record could not be saved:",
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
      setForwardCommentary("");
      setSelectedForwardDestination(null);
      setActiveTab("all");
      setConversationFilter("all");
    } else if (routeForwardValue) {
      const payload = decodeForwardPayload(routeForwardValue);
      setForwardPayload(payload);
      setForwardCommentary("");
      setShareRoomPayload(null);
      setSelectedForwardDestination(null);
      setActiveTab("all");
      setConversationFilter("all");
    } else {
      setForwardPayload(null);
      setForwardCommentary("");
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
          isLive: room.isMember && liveMap.get(room.id) === true,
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
          table: PRIVATE_INBOX_CHANGE_TABLE,
          filter: `user_id=eq.${userId}`,
        },
        () => {
          // Realtime is a wake-up signal. The durable sequence query is the
          // authoritative source and safely recovers duplicate/out-of-order
          // notifications.
          void syncPrivateInboxChangesRef.current?.(userId);
        },
      )
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "room_members",
          filter: `user_id=eq.${userId}`,
        },
        (payload) => {
          const nextRow = (payload?.new || {}) as DynamicRecord;
          const previousRow = (payload?.old || {}) as DynamicRecord;
          const nextStatus = getString(nextRow, ["status"])?.toLowerCase();
          const previousStatus = getString(previousRow, [
            "status",
          ])?.toLowerCase();
          const roomId =
            getString(nextRow, ["room_id"]) ||
            getString(previousRow, ["room_id"]);
          const activeStatuses = ["active", "muted"];
          const inactiveStatuses = ["left", "removed", "banned"];
          const becameMember =
            activeStatuses.includes(nextStatus ?? "") &&
            !activeStatuses.includes(previousStatus ?? "");
          const nextJoinedAt = getDateValue(nextRow, ["joined_at"]);
          const previousKnownJoinedAt = roomId
            ? (membershipJoinedAtByRoomRef.current.get(roomId) ?? 0)
            : 0;
          // The membership lifecycle trigger advances joined_at on every
          // successful rejoin. This still works when Realtime omits OLD.status.
          const joinedAtAdvanced =
            activeStatuses.includes(nextStatus ?? "") &&
            nextJoinedAt > 0 &&
            nextJoinedAt > previousKnownJoinedAt;
          const becameInactive =
            Boolean(roomId && joinedRoomIdsRef.current.has(roomId)) &&
            inactiveStatuses.includes(nextStatus ?? "");

          if (
            payload?.eventType === "INSERT" ||
            becameMember ||
            joinedAtAdvanced
          ) {
            void refreshJoinedRoomsFromServer(
              "room membership added or rejoined",
            );
            return;
          }

          // A leave/removal also refreshes the retained Messages row even when
          // the Realtime old record contains only its primary key. Do not
          // refresh for ordinary last_read_at/heartbeat-related membership writes.
          if (
            payload?.eventType === "DELETE" ||
            becameInactive ||
            (previousStatus && nextStatus && previousStatus !== nextStatus)
          ) {
            void refreshJoinedRoomsFromServer("room membership status change");
          }
        },
      )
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
                unread: !existing.isMember
                  ? 0
                  : incomingFromOther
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
                isLive: existing.isMember && liveMap.get(roomId) === true,
              };

              return [
                nextRoom,
                ...current.filter((room) => room.id !== roomId),
              ];
            });
          });

          // Preserve the original Messages behavior: a new message in a room
          // the user still belongs to restores a conversation they previously
          // removed from the Messages list. Former members are not restored.
          const preference = getConversationPreference("room", roomId);
          if (
            preference.isDeleted &&
            currentUser &&
            joinedRoomIdsRef.current.has(roomId)
          ) {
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

              // Ignore delayed/duplicate Realtime events. The list is always
              // ordered by the newest message timestamp, never event arrival.
              if (!existing || !createdAt || createdAt <= existing.lastActivity) {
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
                isLive: existing.isMember && liveMap.get(roomId) === true,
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

            // Ignore duplicate or out-of-order message events so an older
            // preview can never push a conversation ahead of a newer one.
            if (!existing || !createdAt || createdAt <= existing.lastActivity) {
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

  // Keep the Messages list current without remounting or reloading the page.
  // Room Chat uses touch_room_presence followed by get_room_participant_metrics;
  // mirror that exact sequence here so the signed-in member is included in
  // the aggregate online count while the Messages screen is active.
  const activeMemberRoomIdsKey = joinedRooms
    .filter((room) => room.isMember)
    .map((room) => room.id)
    .filter(Boolean)
    .sort()
    .join("|");

  useEffect(() => {
    if (!currentUserId || !isMessagesFocused) return undefined;

    const roomIds = activeMemberRoomIdsKey
      ? activeMemberRoomIdsKey.split("|").filter(Boolean)
      : [];

    let active = true;
    let appActive = AppState.currentState === "active";
    let refreshInFlight = false;
    let presenceApiUnavailable = false;
    let interval: ReturnType<typeof setInterval> | null = null;

    const stopInterval = () => {
      if (interval) clearInterval(interval);
      interval = null;
    };

    const clearPresence = () => {
      if (!roomIds.length) return;
      for (const roomId of roomIds) {
        try {
          const request = (supabase as any).rpc(
            "clear_room_presence_for_me",
            { p_room_id: roomId },
          );
          void Promise.resolve(request).catch(() => undefined);
        } catch {
          // Presence cleanup must never interrupt Messages navigation.
        }
      }
    };

    const refreshRoomPresence = async () => {
      if (!roomIds.length || presenceApiUnavailable) return;

      try {
        // Match RoomChatScreen: touch this user's room presence before asking
        // the privacy-preserving aggregate RPC for the online count.
        for (let offset = 0; offset < roomIds.length; offset += 10) {
          const batch = roomIds.slice(offset, offset + 10);
          const results = await Promise.all(
            batch.map((roomId) =>
              (supabase as any).rpc("touch_room_presence", {
                p_room_id: roomId,
              }),
            ),
          );
          const failed = results.find((result: any) => result?.error);
          if (failed?.error) throw failed.error;
        }

        const metrics = await loadRoomParticipantMetrics(roomIds);
        if (!active) return;

        setJoinedRooms((current) => {
          let changed = false;
          const next = current.map((room) => {
            if (!room.isMember) return room;
            const metric = metrics.get(room.id);
            if (!metric) return room;

            const onlinePeople = Math.max(0, metric.onlineCount);
            const people = Math.max(0, metric.memberCount);
            if (
              room.onlinePeople === onlinePeople &&
              room.people === people
            ) {
              return room;
            }

            changed = true;
            return { ...room, onlinePeople, people };
          });
          return changed ? next : current;
        });
      } catch (error: any) {
        const errorCode = String(error?.code || "");
        const errorMessage = String(error?.message || error || "");
        const missingPresenceApi =
          errorCode === "42883" ||
          errorCode === "PGRST202" ||
          /function .*?(touch_room_presence|get_room_participant_metrics).*? does not exist|could not find the function/i.test(
            errorMessage,
          );

        if (missingPresenceApi) {
          presenceApiUnavailable = true;
        }
        console.warn(
          "[1Go Messages] Room presence refresh failed:",
          errorMessage,
        );
      }
    };

    const refreshLatestRoomMessages = async () => {
      if (!roomIds.length) return;

      // Retrieve only the latest message for each joined room. This is a
      // targeted reconciliation, not a full Messages-screen reload.
      const latestByRoom = new Map<string, DynamicRecord>();
      for (let offset = 0; offset < roomIds.length; offset += 8) {
        const batch = roomIds.slice(offset, offset + 8);
        const results = await Promise.all(
          batch.map(async (roomId) => {
            const { data, error } = await supabase
              .from("room_messages")
              .select("*")
              .eq("room_id", roomId)
              .is("deleted_at", null)
              .order("created_at", { ascending: false })
              .limit(1)
              .maybeSingle();

            if (error) throw error;
            return { roomId, row: (data as DynamicRecord | null) ?? null };
          }),
        );

        for (const result of results) {
          if (result.row) latestByRoom.set(result.roomId, result.row);
        }
      }

      if (!active || !latestByRoom.size) return;

      setJoinedRooms((current) => {
        let changed = false;
        const next = current.map((existing) => {
          if (!existing.isMember) return existing;
          const row = latestByRoom.get(existing.id);
          if (!row) return existing;

          const createdAt = getDateValue(row, ["created_at"]);
          if (!createdAt || createdAt <= existing.lastActivity) {
            return existing;
          }

          const senderId = getString(row, ["sender_id"]);
          const isOwnMessage = senderId === currentUserId;
          changed = true;

          return {
            ...existing,
            preview: truncatePreview(
              getMessagePreview(row, isOwnMessage ? "You" : null),
              58,
            ),
            lastActivity: createdAt,
            time: formatConversationTimestamp(createdAt),
            lastMessageIsOwn: isOwnMessage,
            lastMessageStatus: getMessageStatus(row, isOwnMessage),
            hasMention:
              existing.hasMention || getMentionState(row, currentUserId),
            searchText:
              `${existing.searchText} ${getMessagePreview(row)}`.toLowerCase(),
          };
        });

        // combinedConversations sorts by lastActivity, so only changed room
        // records move. Unchanged conversation rows keep their object identity.
        return changed ? next : current;
      });
    };

    const refreshChangedData = async () => {
      if (!active || !appActive || refreshInFlight) return;

      const network = await getOfflineNetworkState().catch(() => ({
        isOnline: false,
      }));
      if (!active || !appActive || !network.isOnline) return;

      refreshInFlight = true;
      try {
        await Promise.all([
          refreshRoomPresence(),
          refreshLatestRoomMessages().catch((error) => {
            console.warn(
              "[1Go Messages] Latest room-message check failed:",
              error,
            );
          }),
          syncPrivateInboxChangesRef.current?.(currentUserId),
        ]);
      } finally {
        refreshInFlight = false;
      }
    };

    const startInterval = () => {
      stopInterval();
      if (!active || !appActive) return;
      void refreshChangedData();
      interval = setInterval(() => {
        void refreshChangedData();
      }, 30_000);
    };

    startInterval();

    const appStateSubscription = AppState.addEventListener(
      "change",
      (state) => {
        appActive = state === "active";
        if (appActive) {
          startInterval();
        } else {
          stopInterval();
          clearPresence();
        }
      },
    );

    const unsubscribeNetwork = subscribeToOfflineNetwork((state) => {
      if (state.isOnline) {
        startInterval();
      } else {
        stopInterval();
      }
    });

    return () => {
      active = false;
      stopInterval();
      unsubscribeNetwork();
      appStateSubscription.remove();
      clearPresence();
    };
  }, [currentUserId, isMessagesFocused, activeMemberRoomIdsKey]);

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
      if (roomIds.length === 0) return;
      try {
        setSelectionBusy(true);
        const leaveResults = await Promise.all(
          roomIds.map((roomId) =>
            (supabase as any).rpc("leave_room", { p_room_id: roomId }),
          ),
        );
        const failed = leaveResults.find((result: any) => result?.error);
        if (failed?.error) throw failed.error;
        const refreshedMetrics = await loadRoomParticipantMetrics(roomIds);
        setJoinedRooms((current) =>
          current.map((room) => {
            if (!roomIds.includes(room.id)) return room;
            const metrics = refreshedMetrics.get(room.id);
            return {
              ...room,
              membershipStatus: "left",
              isMember: false,
              preview: "You left this room",
              unread: 0,
              hasMention: false,
              hasReply: false,
              highlightCount: 0,
              highlightMessages: [],
              lastMessageIsOwn: false,
              lastMessageStatus: null,
              isLive: false,
              isPresenting: false,
              people: metrics?.memberCount ?? room.people,
              onlinePeople: metrics?.onlineCount ?? 0,
            };
          }),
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
    [exitSelection],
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

  // Returning from a private chat must restore the existing Messages screen,
  // not trigger a new inbox load. Any missed private inbox changes are caught
  // by the ordered sequence listener/network wake-up already installed above.
  const latestMessagesUiRef = useRef<MessagesScreenUiSnapshot>({
    activeTab,
    conversationFilter,
    searchQuery,
    scrollY: lastScrollYRef.current,
    filterHidden: filterHiddenRef.current,
  });
  latestMessagesUiRef.current = {
    activeTab,
    conversationFilter,
    searchQuery,
    scrollY: Math.max(0, lastScrollYRef.current),
    filterHidden: filterHiddenRef.current,
  };

  const restorePendingMessagesScroll = useCallback(() => {
    const targetY = pendingMessagesScrollRestoreRef.current;
    if (targetY == null) return;
    if (isLoading && combinedConversations.length === 0) return;
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        if (pendingMessagesScrollRestoreRef.current !== targetY) return;
        scrollRef.current?.scrollTo({ y: targetY, animated: false });
        lastScrollYRef.current = targetY;
        lastSavedScrollYRef.current = targetY;
        pendingMessagesScrollRestoreRef.current = null;
      }),
    );
  }, [isLoading, combinedConversations.length]);

  const restorePendingMessagesScrollRef = useRef<(() => void) | null>(null);
  restorePendingMessagesScrollRef.current = restorePendingMessagesScroll;

  useEffect(() => {
    restorePendingMessagesScroll();
  }, [restorePendingMessagesScroll]);

  useFocusEffect(
    useCallback(() => {
      if (!currentUserId) return undefined;
      let active = true;
      void (async () => {
        const savedUi = messagesScreenUiCache.get(currentUserId);
        let targetY = savedUi?.scrollY;
        if (targetY == null) {
          try {
            const savedPosition = await getFeedPosition(
              currentUserId,
              "messages_center",
            );
            targetY = Math.max(0, savedPosition?.offsetY ?? 0);
          } catch {
            targetY = 0;
          }
        }
        if (!active) return;
        if (savedUi) {
          setActiveTab(savedUi.activeTab);
          setConversationFilter(savedUi.conversationFilter);
          setSearchQuery(savedUi.searchQuery);
          filterHiddenRef.current = savedUi.filterHidden;
          filterBarHeight.setValue(savedUi.filterHidden ? 0 : 44);
        }
        const safeY = Math.max(0, targetY ?? 0);
        pendingMessagesScrollRestoreRef.current = safeY;
        lastScrollYRef.current = safeY;
        lastSavedScrollYRef.current = safeY;
        restorePendingMessagesScrollRef.current?.();
      })();

      return () => {
        active = false;
        const snapshot: MessagesScreenUiSnapshot = {
          ...latestMessagesUiRef.current,
          scrollY: Math.max(0, lastScrollYRef.current),
          filterHidden: filterHiddenRef.current,
        };
        messagesScreenUiCache.set(currentUserId, snapshot);
        if (!isExpoGoRuntime()) {
          void saveFeedPosition(currentUserId, "messages_center", {
            itemId: "conversation-list",
            offsetY: snapshot.scrollY,
            pageCursor: null,
          }).catch((error) => {
            console.warn(
              "[1Go Offline] Messages scroll position could not be saved:",
              error,
            );
          });
        }
      };
    }, [currentUserId, filterBarHeight]),
  );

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

  // This is the aggregate number of unread message rows, not the number of
  // conversations. Archived/deleted conversations stay out of the active
  // inbox totals; the separate title badge below is a conversation count.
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

  const markRoomRead = useCallback(
    (roomId: string) => {
      const selectedRoom = joinedRooms.find((room) => room.id === roomId);
      if (selectedRoom && !selectedRoom.isMember) return;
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
          .or("status.is.null,status.in.(active,muted)")
          .is("left_at", null)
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
    },
    [joinedRooms],
  );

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

      const selectedRoom = joinedRooms.find((room) => room.id === roomId);
      if (selectedRoom && !selectedRoom.isMember) {
        router.push({
          pathname: "/(app)/room-info/[id]",
          params: { id: roomId },
        });
        return;
      }

      if (forwardPayload || shareRoomPayload) {
        const selected = selectedRoom;
        if (selected) {
          setSelectedForwardDestination({
            kind: "room",
            id: roomId,
            label: selected.name,
          });
        }
        return;
      }

      // A room with an unread mention should open directly at that exact
      // message. Room Chat validates the member's history window, loads only
      // the target row when needed, and applies its existing short highlight.
      const mentionTarget = selectedRoom?.highlightMessages?.find(
        (item) => item.kind === "mention" && Boolean(item.messageId),
      );

      markRoomRead(roomId);
      router.push({
        pathname: "/(app)/room-chat/[id]",
        params: {
          id: roomId,
          ...(mentionTarget ? { messageId: mentionTarget.messageId } : {}),
        },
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

      const conversation = privateMessages.find((item) => item.id === chatId);
      const viewerId = currentUserId ?? userIdRef.current ?? "";
      if (viewerId) {
        messagesScreenUiCache.set(viewerId, {
          activeTab,
          conversationFilter,
          searchQuery,
          scrollY: Math.max(0, lastScrollYRef.current),
          filterHidden: filterHiddenRef.current,
        });
      }
      markPrivateRead(chatId);
      // The Messages row already knows the conversation identity. Pass it with
      // navigation so the chat can render its header immediately, without
      // waiting for a metadata/profile lookup after the tap.
      router.push({
        pathname: "/(app)/chat/[id]",
        params: {
          id: chatId,
          userId: viewerId,
          peerId: conversation?.otherUserId ?? "",
          peerName: conversation?.name ?? "1Go User",
          peerUsername: conversation?.username ?? "",
          peerPhoto: conversation?.profilePhotoUrl ?? "",
          chatName: conversation?.chatName ?? "",
          chatCreatedAt: conversation?.chatCreatedAt ?? "",
          hasMessages: conversation?.hasLatestMessage ? "1" : "0",
        },
      });
    },
    [
      forwardPayload,
      shareRoomPayload,
      markPrivateRead,
      privateMessages,
      currentUserId,
      activeTab,
      conversationFilter,
      searchQuery,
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
  const selectionContainsOnlyActiveRooms =
    selectionContainsOnlyRooms &&
    selectedEntries.every(
      (entry) =>
        joinedRooms.find((room) => room.id === entry.id)?.isMember === true,
    );

  const openClearChat = useCallback(() => {
    if (!selectionContainsOnlyRooms) return;
    setClearChatMode("all");
    setClearBeforeDate(toLocalDateInputValue());
    setClearChatVisible(true);
  }, [selectionContainsOnlyRooms]);

  const clearSelectedRoomChats = useCallback(async () => {
    const userId = userIdRef.current;
    const roomIds = selectedEntries
      .filter((entry) => entry.kind === "room")
      .map((entry) => entry.id);
    if (!userId || roomIds.length === 0 || clearChatBusy) return;

    let cutoffDate = new Date();
    if (clearChatMode === "before") {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(clearBeforeDate)) {
        Alert.alert("Date required", "Enter a date in YYYY-MM-DD format.");
        return;
      }
      const parsed = new Date(`${clearBeforeDate}T00:00:00`);
      if (
        Number.isNaN(parsed.getTime()) ||
        toLocalDateInputValue(parsed) !== clearBeforeDate
      ) {
        Alert.alert(
          "Invalid date",
          "Enter a real calendar date in YYYY-MM-DD format.",
        );
        return;
      }
      if (parsed.getTime() > Date.now()) {
        Alert.alert("Invalid date", "Choose today or an earlier date.");
        return;
      }
      cutoffDate = parsed;
    }

    try {
      setClearChatBusy(true);
      const cutoffIso = cutoffDate.toISOString();
      const results = await Promise.all(
        roomIds.map((roomId) =>
          (supabase as any).rpc("clear_room_chat_for_me", {
            p_room_id: roomId,
            p_cleared_before: cutoffIso,
          }),
        ),
      );
      const failed = results.find((result: any) => result?.error);
      if (failed?.error) throw failed.error;

      setJoinedRooms((current) =>
        current.map((room) => {
          if (!roomIds.includes(room.id)) return room;
          const latestWasCleared =
            clearChatMode === "all" || room.lastActivity < cutoffDate.getTime();
          return {
            ...room,
            preview: latestWasCleared
              ? room.isMember
                ? "Chat cleared for you"
                : "You left this room"
              : room.preview,
            lastActivity: latestWasCleared
              ? cutoffDate.getTime()
              : room.lastActivity,
            messageCount: clearChatMode === "all" ? 0 : room.messageCount,
            unread: latestWasCleared ? 0 : room.unread,
            hasMention: latestWasCleared ? false : room.hasMention,
            hasReply: latestWasCleared ? false : room.hasReply,
            highlightCount: latestWasCleared ? 0 : room.highlightCount,
            highlightMessages: latestWasCleared ? [] : room.highlightMessages,
            lastMessageIsOwn: latestWasCleared ? false : room.lastMessageIsOwn,
            lastMessageStatus: latestWasCleared ? null : room.lastMessageStatus,
          };
        }),
      );
      setClearChatVisible(false);
      exitSelection();
      void loadData("background");
      Alert.alert(
        "Chat cleared",
        clearChatMode === "all"
          ? "These messages are now hidden only from your account. Other room members are not affected. New messages will still appear."
          : `Messages before ${clearBeforeDate} are now hidden only from your account. Other room members are not affected.`,
      );
    } catch (error: any) {
      Alert.alert(
        "Could not clear chat",
        error?.message || "Please try again.",
      );
    } finally {
      setClearChatBusy(false);
    }
  }, [
    clearBeforeDate,
    clearChatBusy,
    clearChatMode,
    exitSelection,
    loadData,
    selectedEntries,
  ]);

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
    if (!selectionContainsOnlyActiveRooms) return;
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
  }, [leaveRooms, selectedEntries, selectionContainsOnlyActiveRooms]);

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
      if (currentUserId) {
        const previousUi = messagesScreenUiCache.get(currentUserId);
        messagesScreenUiCache.set(currentUserId, {
          activeTab: activeTabRef.current,
          conversationFilter,
          searchQuery,
          scrollY: y,
          filterHidden: filterHiddenRef.current,
        });
      }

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
    [filterBarHeight, currentUserId, conversationFilter, searchQuery],
  );

  /* ==========================================================
     FORWARDING
  ========================================================== */

  const cancelForward = useCallback(() => {
    setForwardPayload(null);
    setShareRoomPayload(null);
    setSelectedForwardDestination(null);
    setForwardCommentary("");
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
      void syncPrivateInboxChangesRef.current?.(userId);
    } catch (error: any) {
      setForwarding(false);
      Alert.alert(
        "Unable to share room",
        error?.message || "The room could not be shared.",
      );
    }
  }, [forwarding, selectedForwardDestination, shareRoomPayload]);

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
      let sharedPostBody = originalBody;
      const optionalCommentary = forwardCommentary.trim().slice(0, 500);
      if (
        isSharedPost &&
        optionalCommentary &&
        originalBody.startsWith(sharedPostPrefix)
      ) {
        try {
          const sharedSnapshot = JSON.parse(
            originalBody.slice(sharedPostPrefix.length),
          );
          sharedPostBody = `${sharedPostPrefix}${JSON.stringify({
            ...sharedSnapshot,
            commentary: optionalCommentary,
          })}`;
        } catch {
          // Keep the original embedded post untouched if an older payload is malformed.
          sharedPostBody = originalBody;
        }
      }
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
        ? sharedPostBody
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
              sharedPostBody.slice(sharedPostPrefix.length),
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
              sharedPostBody.slice(sharedPostPrefix.length),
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
        isSharedPost ? "Post shared" : "Message forwarded",
        `Sent to ${selectedForwardDestination.label}.`,
      );
      setForwarding(false);
      setForwardPayload(null);
      setForwardCommentary("");
      setSelectedForwardDestination(null);
      router.replace("/(app)/(tabs)/messages");
      void syncPrivateInboxChangesRef.current?.(userId);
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
    forwardCommentary,
    forwarding,
    router,
    selectedForwardDestination,
  ]);

  /* ==========================================================
     LOADING
  ========================================================== */

  if (messagesStateUserId !== currentUserId) {
    return null;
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

          <View style={styles.headerActions}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={
                isSearchExpanded
                  ? "Close conversation search"
                  : "Search conversations"
              }
              accessibilityState={{ expanded: isSearchExpanded }}
              hitSlop={8}
              onPress={isSearchExpanded ? closeSearch : openSearch}
              style={[
                styles.notificationButton,
                {
                  backgroundColor: colors.surface,
                  borderColor: colors.border,
                },
              ]}
            >
              <Ionicons
                name="search-outline"
                size={24}
                color={colors.textPrimary}
              />
            </Pressable>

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
        </View>

        {/* SEARCH DROPDOWN: overlays the conversation area instead of
            reserving permanent vertical space beneath the header. */}
        <Animated.View
          pointerEvents={isSearchExpanded ? "auto" : "none"}
          style={[
            styles.searchDropdown,
            {
              left: horizontalPadding,
              right: horizontalPadding,
              opacity: searchDropdownAnimation,
              transform: [
                {
                  translateY: searchDropdownAnimation.interpolate({
                    inputRange: [0, 1],
                    outputRange: [-12, 0],
                  }),
                },
                {
                  scaleY: searchDropdownAnimation.interpolate({
                    inputRange: [0, 1],
                    outputRange: [0.96, 1],
                  }),
                },
              ],
            },
          ]}
        >
          <View
            style={[
              styles.searchContainer,
              {
                backgroundColor: isDark
                  ? colors.surface
                  : colors.disabledBackground,
                borderColor: colors.border,
                shadowColor: "#000000",
              },
            ]}
          >
            <Ionicons
              name="search-outline"
              size={21}
              color={colors.textSecondary}
            />

            <TextInput
              ref={searchInputRef}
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

            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Cancel search"
              hitSlop={10}
              onPress={closeSearch}
              style={styles.searchCancelButton}
            >
              <Ionicons name="close" size={20} color={colors.textSecondary} />
            </Pressable>
          </View>
        </Animated.View>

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
                  accessibilityRole="button"
                  accessibilityLabel="Remove selected conversations from Messages"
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
                    accessibilityRole="button"
                    accessibilityLabel="Clear selected room chats for me"
                    onPress={openClearChat}
                    disabled={selectionBusy || clearChatBusy}
                    style={styles.selectionAction}
                  >
                    <Ionicons
                      name="chatbox-ellipses-outline"
                      size={20}
                      color={
                        selectionBusy || clearChatBusy
                          ? colors.textSecondary
                          : colors.textPrimary
                      }
                    />
                  </Pressable>
                ) : null}
                {selectionContainsOnlyActiveRooms ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Leave selected rooms"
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
                  {shareRoomPayload
                    ? "Share room"
                    : isSharedPostForwardPayload(forwardPayload)
                      ? "Share post"
                      : "Forward message"}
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
                      : isSharedPostForwardPayload(forwardPayload)
                        ? "Share the original post as an embedded card"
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
                      : shareRoomPayload ||
                          isSharedPostForwardPayload(forwardPayload)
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

          {isSharedPostForwardPayload(forwardPayload) ? (
            <View
              style={{
                marginHorizontal: horizontalPadding,
                marginTop: 8,
                marginBottom: 4,
                paddingHorizontal: 11,
                paddingVertical: 5,
                borderRadius: 12,
                borderWidth: StyleSheet.hairlineWidth,
                borderColor: colors.border,
                backgroundColor: colors.surface,
              }}
            >
              <TextInput
                value={forwardCommentary}
                onChangeText={setForwardCommentary}
                placeholder="Add a comment (optional)"
                placeholderTextColor={colors.textSecondary}
                multiline
                maxLength={500}
                textAlignVertical="top"
                style={{
                  color: colors.textPrimary,
                  fontSize: 13,
                  lineHeight: 18,
                  minHeight: 34,
                  maxHeight: 88,
                  paddingVertical: 5,
                }}
              />
            </View>
          ) : null}

          {/* CONTENT */}

          <ScrollView
            ref={scrollRef}
            style={styles.scrollView}
            onContentSizeChange={restorePendingMessagesScroll}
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
            {isLoading && combinedConversations.length === 0 ? (
              <MessagesListLoadingPlaceholder colors={colors} />
            ) : query && !hasSearchResults ? (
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
                    typingPreview={typingPreviews[`room:${item.room.id}`]}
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
                    typingPreview={typingPreviews[`message:${item.message.id}`]}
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

          <Modal
            visible={clearChatVisible}
            transparent
            animationType="fade"
            onRequestClose={() => setClearChatVisible(false)}
          >
            <View style={styles.clearChatModalRoot}>
              <Pressable
                style={styles.clearChatBackdrop}
                onPress={() => setClearChatVisible(false)}
              />
              <View
                style={[
                  styles.clearChatSheet,
                  {
                    backgroundColor: colors.surface,
                    borderColor: colors.border,
                  },
                ]}
              >
                <View style={styles.clearChatHeader}>
                  <View style={{ flex: 1 }}>
                    <Text
                      style={[
                        styles.clearChatTitle,
                        { color: colors.textPrimary },
                      ]}
                    >
                      Clear chat for me
                    </Text>
                    <Text
                      style={[
                        styles.clearChatSubtitle,
                        { color: colors.textSecondary },
                      ]}
                    >
                      Other room members will keep their messages.
                    </Text>
                  </View>
                  <Pressable
                    onPress={() => setClearChatVisible(false)}
                    hitSlop={10}
                  >
                    <Ionicons
                      name="close"
                      size={23}
                      color={colors.textSecondary}
                    />
                  </Pressable>
                </View>
                <Pressable
                  onPress={() => setClearChatMode("all")}
                  style={[
                    styles.clearChatChoice,
                    {
                      borderColor:
                        clearChatMode === "all"
                          ? colors.primary
                          : colors.border,
                      backgroundColor:
                        clearChatMode === "all"
                          ? colors.disabledBackground
                          : colors.background,
                    },
                  ]}
                >
                  <Ionicons
                    name={
                      clearChatMode === "all"
                        ? "radio-button-on"
                        : "radio-button-off"
                    }
                    size={19}
                    color={
                      clearChatMode === "all"
                        ? colors.primary
                        : colors.textSecondary
                    }
                  />
                  <View style={{ flex: 1 }}>
                    <Text
                      style={[
                        styles.clearChatChoiceTitle,
                        { color: colors.textPrimary },
                      ]}
                    >
                      Clear all messages
                    </Text>
                    <Text
                      style={[
                        styles.clearChatChoiceHint,
                        { color: colors.textSecondary },
                      ]}
                    >
                      New messages will appear after the clear.
                    </Text>
                  </View>
                </Pressable>
                <Pressable
                  onPress={() => setClearChatMode("before")}
                  style={[
                    styles.clearChatChoice,
                    {
                      borderColor:
                        clearChatMode === "before"
                          ? colors.primary
                          : colors.border,
                      backgroundColor:
                        clearChatMode === "before"
                          ? colors.disabledBackground
                          : colors.background,
                    },
                  ]}
                >
                  <Ionicons
                    name={
                      clearChatMode === "before"
                        ? "radio-button-on"
                        : "radio-button-off"
                    }
                    size={19}
                    color={
                      clearChatMode === "before"
                        ? colors.primary
                        : colors.textSecondary
                    }
                  />
                  <View style={{ flex: 1 }}>
                    <Text
                      style={[
                        styles.clearChatChoiceTitle,
                        { color: colors.textPrimary },
                      ]}
                    >
                      Clear messages before a date
                    </Text>
                    <Text
                      style={[
                        styles.clearChatChoiceHint,
                        { color: colors.textSecondary },
                      ]}
                    >
                      Messages on and after the chosen date remain visible.
                    </Text>
                  </View>
                </Pressable>
                {clearChatMode === "before" ? (
                  <>
                    <Text
                      style={[
                        styles.clearChatDateLabel,
                        { color: colors.textPrimary },
                      ]}
                    >
                      Keep messages from
                    </Text>
                    <TextInput
                      value={clearBeforeDate}
                      onChangeText={setClearBeforeDate}
                      placeholder="YYYY-MM-DD"
                      placeholderTextColor={colors.textSecondary}
                      autoCapitalize="none"
                      keyboardType="numbers-and-punctuation"
                      maxLength={10}
                      style={[
                        styles.clearChatDateInput,
                        {
                          color: colors.textPrimary,
                          backgroundColor: colors.background,
                          borderColor: colors.border,
                        },
                      ]}
                    />
                  </>
                ) : null}
                <View style={styles.clearChatActions}>
                  <Pressable
                    onPress={() => setClearChatVisible(false)}
                    style={[
                      styles.clearChatCancel,
                      { borderColor: colors.border },
                    ]}
                  >
                    <Text
                      style={[
                        styles.clearChatCancelText,
                        { color: colors.textPrimary },
                      ]}
                    >
                      Cancel
                    </Text>
                  </Pressable>
                  <Pressable
                    disabled={clearChatBusy}
                    onPress={() => void clearSelectedRoomChats()}
                    style={[
                      styles.clearChatConfirm,
                      {
                        backgroundColor: colors.primary,
                        opacity: clearChatBusy ? 0.65 : 1,
                      },
                    ]}
                  >
                    {clearChatBusy ? (
                      <ActivityIndicator color="#FFFFFF" />
                    ) : (
                      <Text style={styles.clearChatConfirmText}>
                        Clear chat
                      </Text>
                    )}
                  </Pressable>
                </View>
              </View>
            </View>
          </Modal>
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
  typingPreview,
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
  typingPreview?: string;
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
      accessibilityLabel={
        room.isMember ? `Open ${room.name}` : `Rejoin ${room.name}`
      }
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
          {room.lastMessageIsOwn &&
          !draftPreview?.trim() &&
          !typingPreview?.trim() ? (
            <MessageStatus status={room.lastMessageStatus} colors={colors} />
          ) : null}

          <Text
            numberOfLines={1}
            style={[
              styles.roomPreview,
              {
                color:
                  typingPreview?.trim() && !draftPreview?.trim()
                    ? colors.online
                    : unread
                      ? colors.textPrimary
                      : colors.textSecondary,
                fontWeight:
                  typingPreview?.trim() && !draftPreview?.trim()
                    ? "700"
                    : unread
                      ? "700"
                      : "500",
              },
            ]}
          >
            {!room.isMember ? (
              "You left this room · Tap to rejoin"
            ) : draftPreview?.trim() ? (
              <>
                <Text style={{ color: colors.primary, fontWeight: "800" }}>
                  Draft:{" "}
                </Text>
                {truncatePreview(draftPreview, 54)}
              </>
            ) : typingPreview?.trim() ? (
              typingPreview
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

          <View style={styles.roomMetaItem}>
            <View
              style={[styles.onlineMetaDot, { backgroundColor: colors.online }]}
            />
            <Text
              style={[styles.roomMetaText, { color: colors.textSecondary }]}
            >
              {room.onlinePeople} online
            </Text>
          </View>

          {isLive && room.isMember ? (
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
  typingPreview,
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
  typingPreview?: string;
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
          {message.lastMessageIsOwn &&
          !draftPreview?.trim() &&
          !typingPreview?.trim() ? (
            <MessageStatus status={message.lastMessageStatus} colors={colors} />
          ) : null}

          <Text
            numberOfLines={1}
            style={[
              styles.privatePreview,
              {
                color:
                  typingPreview?.trim() && !draftPreview?.trim()
                    ? colors.online
                    : unread
                      ? colors.textPrimary
                      : colors.textSecondary,
                fontWeight:
                  typingPreview?.trim() && !draftPreview?.trim()
                    ? "700"
                    : unread
                      ? "700"
                      : "500",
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
            ) : typingPreview?.trim() ? (
              typingPreview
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

function MessagesListLoadingPlaceholder({ colors }: { colors: ThemeColors }) {
  return (
    <View
      accessibilityLabel="Restoring conversations"
      style={{ paddingTop: 4 }}
    >
      {Array.from({ length: 5 }, (_, index) => (
        <View
          key={`messages-placeholder-${index}`}
          style={{
            minHeight: 76,
            flexDirection: "row",
            alignItems: "center",
            borderBottomWidth: StyleSheet.hairlineWidth,
            borderBottomColor: colors.divider,
            gap: 13,
          }}
        >
          <View
            style={{
              width: 48,
              height: 48,
              borderRadius: 24,
              backgroundColor: colors.disabledBackground,
            }}
          />
          <View style={{ flex: 1, gap: 9 }}>
            <View
              style={{
                width: `${54 + (index % 3) * 9}%`,
                height: 11,
                borderRadius: 6,
                backgroundColor: colors.disabledBackground,
              }}
            />
            <View
              style={{
                width: `${70 + (index % 2) * 8}%`,
                height: 9,
                borderRadius: 5,
                backgroundColor: colors.disabledBackground,
                opacity: 0.72,
              }}
            />
          </View>
          <View
            style={{
              width: 34,
              height: 8,
              borderRadius: 5,
              backgroundColor: colors.disabledBackground,
              opacity: 0.72,
            }}
          />
        </View>
      ))}
    </View>
  );
}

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

  headerActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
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

  searchDropdown: {
    position: "absolute",
    top: 64,
    zIndex: 100,
    elevation: 14,
  },

  searchContainer: {
    height: 48,
    borderRadius: 24,
    borderWidth: 1,
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 15,
    shadowOffset: { width: 0, height: 5 },
    shadowOpacity: 0.14,
    shadowRadius: 10,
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

  searchCancelButton: {
    width: 28,
    height: 28,
    alignItems: "center",
    justifyContent: "center",
    marginLeft: 3,
  },

  swipeArea: {
    flex: 1,
    minHeight: 0,
    overflow: "hidden",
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
    flexShrink: 0,
    zIndex: 5,
    elevation: 5,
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
  clearChatModalRoot: {
    flex: 1,
    justifyContent: "center",
    paddingHorizontal: 22,
  },
  clearChatBackdrop: {
    ...StyleSheet.absoluteFill,
    backgroundColor: "rgba(0,0,0,0.5)",
  },
  clearChatSheet: {
    width: "100%",
    borderWidth: 1,
    borderRadius: 20,
    padding: 18,
    gap: 12,
  },
  clearChatHeader: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 12,
    marginBottom: 3,
  },
  clearChatTitle: { fontSize: 18, fontWeight: "800" },
  clearChatSubtitle: { fontSize: 12, lineHeight: 17, marginTop: 4 },
  clearChatChoice: {
    minHeight: 64,
    borderWidth: 1,
    borderRadius: 13,
    paddingHorizontal: 12,
    paddingVertical: 10,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  clearChatChoiceTitle: { fontSize: 13, fontWeight: "700" },
  clearChatChoiceHint: { fontSize: 11, lineHeight: 15, marginTop: 3 },
  clearChatDateLabel: { fontSize: 12, fontWeight: "700", marginTop: 2 },
  clearChatDateInput: {
    minHeight: 44,
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    fontSize: 14,
  },
  clearChatActions: { flexDirection: "row", gap: 10, marginTop: 4 },
  clearChatCancel: {
    flex: 1,
    minHeight: 44,
    borderWidth: 1,
    borderRadius: 11,
    alignItems: "center",
    justifyContent: "center",
  },
  clearChatCancelText: { fontSize: 13, fontWeight: "700" },
  clearChatConfirm: {
    flex: 1,
    minHeight: 44,
    borderRadius: 11,
    alignItems: "center",
    justifyContent: "center",
  },
  clearChatConfirmText: { color: "#FFFFFF", fontSize: 13, fontWeight: "800" },
  onlineMetaDot: { width: 6, height: 6, borderRadius: 3 },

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
    minHeight: 0,
    zIndex: 0,
  },

  listContent: {
    paddingTop: 10,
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

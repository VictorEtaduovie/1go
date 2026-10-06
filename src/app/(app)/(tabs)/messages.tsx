import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import {
  Alert,
  Image,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useColorScheme,
  useWindowDimensions,
  View,
} from "react-native";

import { SafeAreaView } from "react-native-safe-area-context";

import { Ionicons } from "@expo/vector-icons";

import { router, useLocalSearchParams } from "expo-router";

import { themes, type ThemeColors } from "@/theme/colors";
import { useAuth } from "@/features/auth/AuthProvider";
import { supabase } from "@/lib/supabase";
import RoomThumbnail from "@/components/rooms/RoomThumbnail";

const electricAzure = themes.electricAzure;

const STORAGE_BUCKET = "room-media";
const MESSAGE_META_MARKER = "\u20631GO_META:";
const MESSAGE_META_SEPARATOR = "\u2063";
const CENTER_CACHE_TTL = 30 * 1000;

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

type MessageTab = "all" | "rooms" | "messages";
type ConversationFilter = "all" | "unread";
type MessageStatus = "sent" | "delivered" | "read" | null;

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
  messageCount: number;
  status: "Live now" | "Upcoming" | "Active";
  isPresenting: boolean;
  hasMention: boolean;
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
  status: "Live now" | "Starting soon" | "Active";
  category: string;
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

function decodeMessageBody(value: string | null): {
  body: string | null;
  replyToId: string | null;
  mentions: {
    userId: string;
    username: string;
    name: string;
  }[];
} {
  if (typeof value !== "string") {
    return { body: null, replyToId: null, mentions: [] };
  }

  if (!value.startsWith(MESSAGE_META_MARKER)) {
    return { body: value, replyToId: null, mentions: [] };
  }

  const separatorIndex = value.indexOf(
    MESSAGE_META_SEPARATOR,
    MESSAGE_META_MARKER.length,
  );

  if (separatorIndex < 0) {
    return { body: value, replyToId: null, mentions: [] };
  }

  try {
    const encoded = value.slice(MESSAGE_META_MARKER.length, separatorIndex);
    const body = value.slice(separatorIndex + MESSAGE_META_SEPARATOR.length);
    const metadata = JSON.parse(decodeURIComponent(encoded));

    return {
      body,
      replyToId:
        typeof metadata?.replyToId === "string" ? metadata.replyToId : null,
      mentions: Array.isArray(metadata?.mentions) ? metadata.mentions : [],
    };
  } catch {
    return { body: value, replyToId: null, mentions: [] };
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
  const decoded = decodeMessageBody(getMessageBody(record));
  const body = decoded.body?.trim() ?? "";

  let preview = body;

  if (messageType === "image") {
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

  return decoded.mentions.some((mention) => mention?.userId === currentUserId);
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
      hour: "numeric",
      minute: "2-digit",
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

/* ============================================================
   SCREEN
============================================================ */

export default function MessagesScreen() {
  const colorScheme = useColorScheme();
  const { width } = useWindowDimensions();
  const colors: ThemeColors =
    colorScheme === "dark" ? electricAzure.dark : electricAzure.light;
  const isDark = colorScheme === "dark";
  const { session } = useAuth();
  const params = useLocalSearchParams<{
    tab?: string | string[];
    forward?: string | string[];
  }>();

  const [activeTab, setActiveTab] = useState<MessageTab>("all");
  const [conversationFilter, setConversationFilter] =
    useState<ConversationFilter>("all");
  const [searchQuery, setSearchQuery] = useState("");

  const [joinedRooms, setJoinedRooms] = useState<RoomConversation[]>([]);
  const [suggestedRooms, setSuggestedRooms] = useState<SuggestedRoom[]>([]);
  const [privateMessages, setPrivateMessages] = useState<PrivateConversation[]>(
    [],
  );

  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);

  const [forwardPayload, setForwardPayload] = useState<ForwardPayload | null>(
    null,
  );
  const [selectedForwardDestination, setSelectedForwardDestination] =
    useState<ForwardDestination | null>(null);
  const [forwarding, setForwarding] = useState(false);

  const horizontalPadding = Math.max(18, Math.min(26, width * 0.06));

  const currentUserId = session?.userId ?? null;
  const userIdRef = useRef<string | null>(currentUserId);
  const joinedRoomIdsRef = useRef<Set<string>>(new Set());
  const privateChatIdsRef = useRef<Set<string>>(new Set());
  const realtimeChannelRef = useRef<any>(null);

  useEffect(() => {
    userIdRef.current = currentUserId;
  }, [currentUserId]);

  useEffect(() => {
    joinedRoomIdsRef.current = new Set(joinedRooms.map((room) => room.id));
    privateChatIdsRef.current = new Set(
      privateMessages.map((message) => message.id),
    );
  }, [joinedRooms, privateMessages]);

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

      const [roomsResult, messagesResult, roomMetricResults] =
        await Promise.all([
          supabase.from("rooms").select("*").in("id", roomIds),
          supabase
            .from("room_messages")
            .select("*")
            .in("room_id", roomIds)
            .is("deleted_at", null)
            .order("created_at", { ascending: false })
            .limit(messageLimit),
          Promise.all(roomMetricPromises),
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
          const senderName =
            latestSenderId === userId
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
          const unread = readAt
            ? roomMessages.filter((message) => {
                const senderId = getString(message, ["sender_id"]);
                const createdAt = getDateValue(message, ["created_at"]);
                return senderId !== userId && createdAt > readAt;
              }).length
            : roomMessages.filter((message) => {
                const senderId = getString(message, ["sender_id"]);
                return senderId !== userId;
              }).length;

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
            messageCount: roomMetrics.get(roomId)?.messageCount ?? 0,
            status: getRoomStatus(raw),
            isPresenting,
            hasMention: getMentionState(latest, userId),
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

  /* ==========================================================
     LOAD SUGGESTED ROOMS
  ========================================================== */

  const loadSuggestedRooms = useCallback(
    async (joinedRoomIds: Set<string>) => {
      const { data, error } = await supabase.rpc("get_recommended_rooms", {
        p_limit: 10,
      });

      let rows: DynamicRecord[];

      if (error) {
        console.warn("[1Go Messages] Recommended rooms RPC failed:", error);

        const { data: fallbackRooms, error: fallbackError } = await supabase
          .from("rooms")
          .select("*")
          .eq("status", "active")
          .eq("visibility", "public")
          .order("current_participants", { ascending: false })
          .limit(10);

        if (fallbackError) {
          throw fallbackError;
        }

        rows = (fallbackRooms ?? []) as unknown as DynamicRecord[];
      } else {
        rows = (data ?? []) as unknown as DynamicRecord[];
      }

      const normalized = rows
        .map(normalizeSuggestedRoom)
        .filter((room) => room.id.length > 0 && !joinedRoomIds.has(room.id));

      setSuggestedRooms(normalized);

      if (currentUserId) {
        const cached = messagesCenterCache.get(currentUserId);

        if (cached) {
          messagesCenterCache.set(currentUserId, {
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

  const loadPrivateMessages = useCallback(async (userId: string) => {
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
              getString(row, ["chat_id", "private_chat_id", "conversation_id"]),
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
        const profileId = profileValue ? getString(profileValue, ["id"]) : null;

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

        const latestSenderId = latest ? getString(latest, ["sender_id"]) : null;

        const resolvedName =
          getString(profile ?? {}, [
            "display_name",
            "full_name",
            "name",
            "username",
          ]) ??
          getString(chatRecord ?? {}, ["name"]) ??
          "1Go User";

        const senderLabel =
          latestSenderId === userId
            ? "You"
            : latestSenderId && latestSenderId === otherUserId
              ? resolvedName
              : null;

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
      setPrivateMessages([]);
      return [];
    }
  }, []);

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

        const [rooms, privateConversations] = await Promise.all([
          loadJoinedRooms(userId),
          loadPrivateMessages(userId),
        ]);

        const joinedRoomIds = new Set(rooms.map((room) => room.id));

        messagesCenterCache.set(userId, {
          rooms,
          privateMessages: privateConversations,
          suggestedRooms,
          cachedAt: Date.now(),
        });

        setIsLoading(false);

        // Suggested rooms are secondary content. They should never delay the
        // conversation list from becoming usable.
        void loadSuggestedRooms(joinedRoomIds).catch((error) => {
          console.warn("[1Go Messages] Suggested room load failed:", error);
        });
      } catch (error) {
        console.error("[1Go Messages] Failed to load message center:", error);

        if (mode !== "background") {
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
      suggestedRooms,
    ],
  );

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

  /* ==========================================================
     ROUTE / FORWARD MODE
  ========================================================== */

  const routeForwardValue = getRouteParam(params.forward);
  const routeTabValue = getRouteParam(params.tab);

  useEffect(() => {
    if (
      routeTabValue === "all" ||
      routeTabValue === "rooms" ||
      routeTabValue === "messages"
    ) {
      setActiveTab(routeTabValue);
    }

    if (routeForwardValue) {
      const payload = decodeForwardPayload(routeForwardValue);
      setForwardPayload(payload);
      setSelectedForwardDestination(null);
      setActiveTab("all");
    } else {
      setForwardPayload(null);
      setSelectedForwardDestination(null);
    }
  }, [routeForwardValue, routeTabValue]);

  /* ==========================================================
     REALTIME MESSAGE CENTER
  ========================================================== */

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

          setJoinedRooms((current) => {
            const existing = current.find((room) => room.id === roomId);

            if (!existing) {
              return current;
            }

            const nextRoom: RoomConversation = {
              ...existing,
              preview: truncatePreview(
                getMessagePreview(row, senderId === currentUser ? "You" : null),
                58,
              ),
              time: formatConversationTimestamp(createdAt),
              lastActivity: createdAt,
              unread: incomingFromOther ? existing.unread + 1 : existing.unread,
              hasMention: getMentionState(row, currentUser ?? ""),
              lastMessageIsOwn: senderId === currentUser,
              lastMessageStatus: getMessageStatus(
                row,
                senderId === currentUser,
              ),
              searchText:
                `${existing.searchText} ${getMessagePreview(row)}`.toLowerCase(),
              messageCount: Math.max(0, existing.messageCount + 1),
            };

            return [nextRoom, ...current.filter((room) => room.id !== roomId)];
          });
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
              hasMention: getMentionState(row, userId),
              lastMessageIsOwn: senderId === userId,
              lastMessageStatus: getMessageStatus(row, senderId === userId),
              searchText:
                `${existing.searchText} ${getMessagePreview(row)}`.toLowerCase(),
            };

            return [updated, ...current.filter((room) => room.id !== roomId)];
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

  /* ==========================================================
     SEARCH + FILTER
  ========================================================== */

  const query = searchQuery.trim().toLowerCase();

  const filteredRooms = useMemo(() => {
    return joinedRooms.filter((room) => {
      if (conversationFilter === "unread" && room.unread <= 0) {
        return false;
      }

      if (!query) {
        return true;
      }

      return room.searchText.includes(query);
    });
  }, [joinedRooms, conversationFilter, query]);

  const filteredMessages = useMemo(() => {
    return privateMessages.filter((message) => {
      if (conversationFilter === "unread" && message.unread <= 0) {
        return false;
      }

      if (!query) {
        return true;
      }

      return message.searchText.includes(query);
    });
  }, [privateMessages, conversationFilter, query]);

  const combinedConversations = useMemo<
    Array<
      | {
          kind: "room";
          id: string;
          activity: number;
          room: RoomConversation;
        }
      | {
          kind: "message";
          id: string;
          activity: number;
          message: PrivateConversation;
        }
    >
  >(() => {
    const roomItems = filteredRooms.map((room) => ({
      kind: "room" as const,
      id: `room-${room.id}`,
      activity: room.lastActivity,
      room,
    }));

    const messageItems = filteredMessages.map((message) => ({
      kind: "message" as const,
      id: `message-${message.id}`,
      activity: message.lastActivity,
      message,
    }));

    return [...roomItems, ...messageItems].sort(
      (a, b) => b.activity - a.activity,
    );
  }, [filteredRooms, filteredMessages]);

  const hasAnyConversations =
    joinedRooms.length > 0 || privateMessages.length > 0;

  const hasSearchResults =
    activeTab === "all"
      ? combinedConversations.length > 0
      : activeTab === "rooms"
        ? filteredRooms.length > 0
        : filteredMessages.length > 0;

  const totalUnread =
    joinedRooms.reduce((sum, room) => sum + room.unread, 0) +
    privateMessages.reduce((sum, message) => sum + message.unread, 0);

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
      if (forwardPayload) {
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
        params: {
          id: roomId,
        },
      });
    },
    [forwardPayload, joinedRooms, markRoomRead],
  );

  const handleConversationPress = useCallback(
    (chatId: string) => {
      if (forwardPayload) {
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

      router.push({
        pathname: "/(app)/chat/[id]",
        params: {
          id: chatId,
        },
      });
    },
    [forwardPayload, markPrivateRead, privateMessages],
  );

  /* ==========================================================
     FORWARDING
  ========================================================== */

  const cancelForward = useCallback(() => {
    setForwardPayload(null);
    setSelectedForwardDestination(null);
    router.replace("/(app)/(tabs)/messages");
  }, []);

  const copyForwardedMedia = useCallback(
    async (sourcePath: string, destinationRoomId: string) => {
      if (!sourcePath || /^https?:\/\//i.test(sourcePath)) {
        return sourcePath;
      }

      const extension = sourcePath.includes(".")
        ? sourcePath.split(".").pop() || "bin"
        : "bin";

      const destinationPath = `${destinationRoomId}/${userIdRef.current || "user"}/forward-${Date.now()}-${Math.random()
        .toString(36)
        .slice(2, 8)}.${extension}`;

      const { error } = await supabase.storage
        .from(STORAGE_BUCKET)
        .copy(sourcePath, destinationPath);

      if (error) {
        throw error;
      }

      return destinationPath;
    },
    [],
  );

  const completeForward = useCallback(async () => {
    if (!forwardPayload || !selectedForwardDestination || forwarding) {
      return;
    }

    const userId = userIdRef.current;

    if (!userId) {
      return;
    }

    try {
      setForwarding(true);

      if (selectedForwardDestination.kind === "message") {
        const encoded = encodeURIComponent(JSON.stringify(forwardPayload));

        setForwarding(false);
        setForwardPayload(null);
        setSelectedForwardDestination(null);

        router.push({
          pathname: "/(app)/chat/[id]",
          params: {
            id: selectedForwardDestination.id,
            forward: encoded,
          },
        });

        return;
      }

      let mediaPath = forwardPayload.mediaPath;

      if (mediaPath && forwardPayload.messageType !== "text") {
        mediaPath = await copyForwardedMedia(
          mediaPath,
          selectedForwardDestination.id,
        );
      }

      const { error } = await supabase.from("room_messages").insert({
        room_id: selectedForwardDestination.id,
        sender_id: userId,
        message_type: forwardPayload.messageType,
        message_body: forwardPayload.messageBody,
        media_url: mediaPath,
      });

      if (error) {
        throw error;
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

            {totalUnread > 0 ? (
              <View
                style={[
                  styles.headerUnreadPill,
                  {
                    backgroundColor: colors.primary,
                  },
                ]}
              >
                <Text style={styles.headerUnreadText}>
                  {totalUnread > 99 ? "99+" : totalUnread}
                </Text>
              </View>
            ) : null}
          </View>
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

        {/* MESSAGE TABS */}

        <View
          style={[
            styles.tabsContainer,
            {
              borderBottomColor: colors.divider,
            },
          ]}
        >
          <MessageTabButton
            label="All"
            active={activeTab === "all"}
            colors={colors}
            onPress={() => setActiveTab("all")}
          />

          <MessageTabButton
            label="Rooms"
            active={activeTab === "rooms"}
            colors={colors}
            onPress={() => setActiveTab("rooms")}
          />

          <MessageTabButton
            label="Messages"
            active={activeTab === "messages"}
            colors={colors}
            onPress={() => setActiveTab("messages")}
          />
        </View>

        {/* ALL / UNREAD FILTER */}

        <View
          style={[
            styles.filterBar,
            {
              borderBottomColor: colors.divider,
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
                ? `Unread ${totalUnread > 99 ? "99+" : totalUnread}`
                : "Unread"
            }
            active={conversationFilter === "unread"}
            colors={colors}
            onPress={() => setConversationFilter("unread")}
          />
        </View>

        {/* FORWARD MODE */}

        {forwardPayload ? (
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
                Forward message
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
                  : "Select a room or conversation"}
              </Text>
            </View>

            <Pressable
              disabled={!selectedForwardDestination || forwarding}
              onPress={() => void completeForward()}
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
                name={forwarding ? "hourglass-outline" : "arrow-forward"}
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
          ) : null}

          {activeTab === "all" ? (
            combinedConversations.length > 0 ? (
              combinedConversations.map((item) =>
                item.kind === "room" ? (
                  <RoomConversationRow
                    key={item.id}
                    room={item.room}
                    colors={colors}
                    forwardSelected={
                      selectedForwardDestination?.kind === "room" &&
                      selectedForwardDestination.id === item.room.id
                    }
                    forwardMode={Boolean(forwardPayload)}
                    onPress={() => handleRoomPress(item.room.id)}
                  />
                ) : (
                  <PrivateMessageRow
                    key={item.id}
                    message={item.message}
                    colors={colors}
                    forwardSelected={
                      selectedForwardDestination?.kind === "message" &&
                      selectedForwardDestination.id === item.message.id
                    }
                    forwardMode={Boolean(forwardPayload)}
                    onPress={() => handleConversationPress(item.message.id)}
                  />
                ),
              )
            ) : !query ? (
              <EmptyMessageHub
                colors={colors}
                suggestedRooms={suggestedRooms}
                onRoomPress={handleRoomPress}
              />
            ) : null
          ) : null}

          {activeTab === "rooms" ? (
            filteredRooms.length > 0 ? (
              filteredRooms.map((room) => (
                <RoomConversationRow
                  key={room.id}
                  room={room}
                  colors={colors}
                  forwardSelected={
                    selectedForwardDestination?.kind === "room" &&
                    selectedForwardDestination.id === room.id
                  }
                  forwardMode={Boolean(forwardPayload)}
                  onPress={() => handleRoomPress(room.id)}
                />
              ))
            ) : !query ? (
              <>
                <EmptyRoomsState
                  colors={colors}
                  unreadFilter={conversationFilter === "unread"}
                />

                {conversationFilter === "all" && suggestedRooms.length > 0 ? (
                  <SuggestedRoomsSection
                    rooms={suggestedRooms}
                    colors={colors}
                    onRoomPress={handleRoomPress}
                  />
                ) : null}
              </>
            ) : null
          ) : null}

          {activeTab === "messages" ? (
            filteredMessages.length > 0 ? (
              filteredMessages.map((message) => (
                <PrivateMessageRow
                  key={message.id}
                  message={message}
                  colors={colors}
                  forwardSelected={
                    selectedForwardDestination?.kind === "message" &&
                    selectedForwardDestination.id === message.id
                  }
                  forwardMode={Boolean(forwardPayload)}
                  onPress={() => handleConversationPress(message.id)}
                />
              ))
            ) : !query ? (
              <EmptyPrivateMessagesState
                colors={colors}
                unreadFilter={conversationFilter === "unread"}
              />
            ) : null
          ) : null}
        </ScrollView>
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
            styles.activeTabIndicator,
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
      onPress={onPress}
      style={[
        styles.filterButton,
        {
          backgroundColor: active ? colors.primary : colors.surface,
          borderColor: active ? colors.primary : colors.border,
        },
      ]}
    >
      <Text
        style={[
          styles.filterButtonText,
          {
            color: active ? "#FFFFFF" : colors.textSecondary,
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
      color={read ? colors.primary : colors.textSecondary}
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
  onPress,
  forwardMode,
  forwardSelected,
}: {
  room: RoomConversation;
  colors: ThemeColors;
  onPress: () => void;
  forwardMode: boolean;
  forwardSelected: boolean;
}) {
  const isLive = room.status === "Live now";
  const unread = room.unread > 0;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Open ${room.name}`}
      onPress={onPress}
      style={({ pressed }) => [
        styles.roomRow,
        {
          backgroundColor: unread ? colors.disabledBackground : colors.surface,
          borderColor: forwardSelected ? colors.primary : colors.border,
          opacity: pressed ? 0.78 : 1,
        },
      ]}
    >
      <RoomThumbnail imageUrl={room.imageUrl} colors={colors} size={56} />

      <View style={styles.roomContent}>
        <View style={styles.roomTopRow}>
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
          {room.lastMessageIsOwn ? (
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
            {room.preview}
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
              {room.people}
            </Text>
          </View>

          <View style={styles.roomMetaItem}>
            <Ionicons
              name="chatbubble-ellipses-outline"
              size={12}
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
              {room.messageCount}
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
                  backgroundColor: colors.disabledBackground,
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
        {unread ? (
          <View
            style={[
              styles.unreadBadge,
              {
                backgroundColor: colors.primary,
              },
            ]}
          >
            <Text style={styles.unreadText}>
              {room.unread > 99 ? "99+" : room.unread}
            </Text>
          </View>
        ) : null}

        {forwardMode ? (
          <View
            style={[
              styles.forwardSelectCircle,
              {
                backgroundColor: forwardSelected
                  ? colors.primary
                  : colors.disabledBackground,
                borderColor: forwardSelected ? colors.primary : colors.border,
              },
            ]}
          >
            {forwardSelected ? (
              <Ionicons name="checkmark" size={15} color="#FFFFFF" />
            ) : null}
          </View>
        ) : (
          <Ionicons
            name="chevron-forward"
            size={17}
            color={colors.textSecondary}
          />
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
  onPress,
  forwardMode,
  forwardSelected,
}: {
  message: PrivateConversation;
  colors: ThemeColors;
  onPress: () => void;
  forwardMode: boolean;
  forwardSelected: boolean;
}) {
  const unread = message.unread > 0;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Open message with ${message.name}`}
      onPress={onPress}
      style={({ pressed }) => [
        styles.privateRow,
        {
          backgroundColor: unread ? colors.disabledBackground : colors.surface,
          borderColor: forwardSelected ? colors.primary : colors.border,
          opacity: pressed ? 0.78 : 1,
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
        <Image
          source={
            message.profilePhotoUrl
              ? {
                  uri: message.profilePhotoUrl,
                }
              : require("@/assets/images/icon.png")
          }
          style={styles.privateAvatarImage}
          resizeMode="cover"
          fadeDuration={0}
        />
      </View>

      <View style={styles.privateContent}>
        <View style={styles.privateTopRow}>
          <View style={styles.privateNameBlock}>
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

            {message.username ? (
              <Text
                numberOfLines={1}
                style={[
                  styles.privateUsername,
                  {
                    color: colors.textSecondary,
                  },
                ]}
              >
                @{message.username.replace(/^@+/, "")}
              </Text>
            ) : null}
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
          {message.lastMessageIsOwn ? (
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
            {message.preview}
          </Text>
        </View>
      </View>

      {forwardMode ? (
        <View
          style={[
            styles.forwardSelectCircle,
            {
              backgroundColor: forwardSelected
                ? colors.primary
                : colors.disabledBackground,
              borderColor: forwardSelected ? colors.primary : colors.border,
            },
          ]}
        >
          {forwardSelected ? (
            <Ionicons name="checkmark" size={15} color="#FFFFFF" />
          ) : null}
        </View>
      ) : unread ? (
        <View
          style={[
            styles.unreadBadge,
            {
              backgroundColor: colors.primary,
            },
          ]}
        >
          <Text style={styles.unreadText}>
            {message.unread > 99 ? "99+" : message.unread}
          </Text>
        </View>
      ) : null}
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
}: {
  colors: ThemeColors;
  suggestedRooms: SuggestedRoom[];
  onRoomPress: (roomId: string) => void;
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

/* ============================================================
   SUGGESTED ROOMS
============================================================ */

function SuggestedRoomsSection({
  rooms,
  colors,
  onRoomPress,
}: {
  rooms: SuggestedRoom[];
  colors: ThemeColors;
  onRoomPress: (roomId: string) => void;
}) {
  return (
    <View style={styles.suggestedSection}>
      <View style={styles.suggestedHeader}>
        <View style={styles.suggestedHeaderText}>
          <Text
            style={[
              styles.suggestedTitle,
              {
                color: colors.textPrimary,
              },
            ]}
          >
            Rooms for you
          </Text>

          <Text
            style={[
              styles.suggestedSubtitle,
              {
                color: colors.textSecondary,
              },
            ]}
          >
            Conversations you may want to join.
          </Text>
        </View>

        <Ionicons name="sparkles-outline" size={19} color={colors.primary} />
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
                backgroundColor: colors.surface,
                borderColor: colors.border,
                opacity: pressed ? 0.82 : 1,
              },
            ]}
          >
            <RoomThumbnail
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
                    {
                      color: colors.textPrimary,
                    },
                  ]}
                >
                  {room.name}
                </Text>

                <Ionicons
                  name="chevron-forward"
                  size={18}
                  color={colors.textSecondary}
                />
              </View>

              <Text
                numberOfLines={1}
                style={[
                  styles.suggestedRoomDescription,
                  {
                    color: colors.textSecondary,
                  },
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
                        color: isLive ? colors.online : colors.textSecondary,
                      },
                    ]}
                  >
                    {room.status}
                  </Text>
                </View>

                <Text
                  style={[
                    styles.suggestedPeople,
                    {
                      color: colors.textSecondary,
                    },
                  ]}
                >
                  {room.people}
                </Text>

                <Text
                  style={[
                    styles.suggestedCategory,
                    {
                      color: colors.textSecondary,
                    },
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
  );
}

/* ============================================================
   NORMALIZE SUGGESTED ROOM
============================================================ */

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

  return {
    id: getString(raw, ["id"]) ?? "",
    name: getString(raw, ["name", "title"]) ?? "1Go Room",
    description: getString(raw, ["description"]) ?? "",
    imageUrl: getOptionalImageUrl(raw),
    people: `${people} ${people === 1 ? "person" : "people"}`,
    status,
    category: getString(raw, ["category_name", "category"]) ?? "Community",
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
    justifyContent: "center",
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

  activeTabIndicator: {
    position: "absolute",
    left: 12,
    right: 12,
    bottom: -1,
    height: 3,
    borderRadius: 3,
  },

  filterBar: {
    minHeight: 48,
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 18,
    gap: 7,
    borderBottomWidth: 1,
  },

  filterButton: {
    minHeight: 30,
    borderRadius: 15,
    borderWidth: 1,
    paddingHorizontal: 12,
    alignItems: "center",
    justifyContent: "center",
  },

  filterButtonText: {
    fontSize: 11.5,
    lineHeight: 15,
    fontWeight: "800",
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
    marginHorizontal: -12,
    borderRadius: 16,
    borderWidth: 1,
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 12,
    paddingVertical: 9,
    marginBottom: 8,
  },

  roomContent: {
    flex: 1,
    minWidth: 0,
    marginLeft: 11,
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
    width: 18,
    height: 18,
    borderRadius: 9,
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
    marginLeft: 8,
    alignItems: "flex-end",
    justifyContent: "center",
    gap: 6,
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
    minHeight: 78,
    borderRadius: 16,
    borderWidth: 1,
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 10,
    paddingVertical: 9,
    marginBottom: 8,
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
    marginRight: 7,
  },

  privateTopRow: {
    flexDirection: "row",
    alignItems: "center",
  },

  privateNameBlock: {
    flex: 1,
    minWidth: 0,
  },

  privateName: {
    fontSize: 14.5,
    lineHeight: 19,
  },

  privateUsername: {
    marginTop: 1,
    fontSize: 10.5,
    lineHeight: 14,
    fontWeight: "500",
  },

  privateTime: {
    marginLeft: 8,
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
    borderRadius: 16,
    borderWidth: 1,
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 10,
    paddingVertical: 9,
    marginBottom: 9,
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

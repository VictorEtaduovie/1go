import React, {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  ActivityIndicator,
  Alert,
  Animated,
  BackHandler,
  FlatList,
  Image,
  ImageStyle,
  KeyboardAvoidingView,
  Linking,
  Modal,
  PanResponder,
  Platform,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  useColorScheme,
  useWindowDimensions,
  View,
} from "react-native";
import * as Camera from "expo-camera";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { CameraView } from "expo-camera";
import { useVideoPlayer, VideoView } from "expo-video";
import * as Clipboard from "expo-clipboard";
import {
  AudioModule,
  RecordingPresets,
  setAudioModeAsync,
  useAudioPlayer,
  useAudioPlayerStatus,
  useAudioRecorder,
} from "expo-audio";
import { File } from "expo-file-system";
import * as FileSystem from "expo-file-system/legacy";
import * as DocumentPicker from "expo-document-picker";
import * as ImagePicker from "expo-image-picker";
import * as ImageManipulator from "expo-image-manipulator";
import * as Location from "expo-location";
import * as IntentLauncher from "expo-intent-launcher";
import * as Sharing from "expo-sharing";
import { Ionicons } from "@expo/vector-icons";
import {
  SafeAreaView,
  useSafeAreaInsets,
} from "react-native-safe-area-context";
import { useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";

import { supabase } from "@/lib/supabase";
import { themes, type ThemeColors } from "@/theme/colors";
import ChatWallpaper from "@/components/chat/ChatWallpaper";
import {
  RoomEventCard,
  RoomPollCard,
  type RoomEventData,
  type RoomPollData,
} from "@/components/rooms/RoomEngagementCards";

/* -------------------------------------------------------------------------- */
/* Types                                                                      */
/* -------------------------------------------------------------------------- */

type RoomData = Record<string, any>;
type ProfileData = Record<string, any>;
type RoomActivityKind = "typing" | "recording";
type TimeFormatPreference = "12h" | "24h";
type RoomActivityPresence = {
  activity: RoomActivityKind;
  displayName: string;
  updatedAt: number;
};

// Keep client feedback aligned with the database link detector. The database
// trigger remains authoritative for every insert and edit.
function containsRoomLink(value: string): boolean {
  return /(?:https?:\/\/|www\.|(?:^|[\s(])[a-z0-9-]+(?:\.[a-z]{2,})(?:\/[^\s]*)?)/i.test(
    value,
  );
}

function createRoomMapsUrl(
  latitude: unknown,
  longitude: unknown,
): string | null {
  const lat = Number(latitude);
  const lng = Number(longitude);
  if (
    !Number.isFinite(lat) ||
    !Number.isFinite(lng) ||
    lat < -90 ||
    lat > 90 ||
    lng < -180 ||
    lng > 180
  )
    return null;
  return `https://www.google.com/maps/search/?api=1&query=${lat},${lng}`;
}

const ROOM_ATTACHMENT_MIME_TYPES: Record<string, string> = {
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
  odt: "application/vnd.oasis.opendocument.text",
  ods: "application/vnd.oasis.opendocument.spreadsheet",
  odp: "application/vnd.oasis.opendocument.presentation",
  zip: "application/zip",
  rar: "application/vnd.rar",
  "7z": "application/x-7z-compressed",
  tar: "application/x-tar",
  gz: "application/gzip",
  json: "application/json",
  xml: "application/xml",
  html: "text/html",
  htm: "text/html",
  md: "text/markdown",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  gif: "image/gif",
  webp: "image/webp",
  heic: "image/heic",
  mp3: "audio/mpeg",
  wav: "audio/wav",
  m4a: "audio/mp4",
  mp4: "video/mp4",
  mov: "video/quicktime",
};

function getRoomAttachmentMimeType(
  fileName: string,
  suppliedMimeType?: string | null,
): string {
  const normalized = suppliedMimeType?.trim().toLowerCase();
  if (
    normalized &&
    normalized !== "application/octet-stream" &&
    normalized !== "binary/octet-stream"
  ) {
    return normalized;
  }
  const extension = fileName.split(".").pop()?.toLowerCase() || "";
  return (
    ROOM_ATTACHMENT_MIME_TYPES[extension] ||
    normalized ||
    "application/octet-stream"
  );
}

function safeRoomAttachmentName(value: string, mimeType?: string): string {
  const clean =
    value
      .replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_")
      .trim()
      .replace(/^\.+$/, "") || `attachment-${Date.now()}`;
  if (/\.[a-z0-9]{1,10}$/i.test(clean)) return clean.slice(-160);
  const knownExtension = Object.entries(ROOM_ATTACHMENT_MIME_TYPES).find(
    ([, mappedMime]) => mappedMime === mimeType,
  )?.[0];
  return `${clean.slice(-150)}.${knownExtension || "bin"}`;
}

/**
 * Uses the same one-pass image optimization as 1Go Create Post.
 * - Resize only when the longest edge exceeds 2048px.
 * - JPEG/WebP quality is 88%.
 * - PNG remains lossless and animated GIFs are left untouched.
 * - HEIC and other ordinary photo formats are exported as JPEG.
 * - On processing failure, keep the original file so sending still works.
 */
async function optimizeRoomChatImageForUpload(
  uri: string,
  mimeType: string,
  width: number,
  height: number,
): Promise<{ uri: string; mimeType: string }> {
  const normalizedMime = (mimeType || "image/jpeg").toLowerCase();

  // Never flatten an animated GIF into a still image.
  if (normalizedMime.includes("gif")) {
    return { uri, mimeType: normalizedMime || "image/gif" };
  }

  const actions: ImageManipulator.Action[] = [];
  const longestEdge = Math.max(width || 0, height || 0);
  if (longestEdge > 2048) {
    if (width >= height) {
      actions.push({ resize: { width: 2048 } });
    } else {
      actions.push({ resize: { height: 2048 } });
    }
  }

  const format = normalizedMime.includes("png")
    ? ImageManipulator.SaveFormat.PNG
    : normalizedMime.includes("webp")
      ? ImageManipulator.SaveFormat.WEBP
      : ImageManipulator.SaveFormat.JPEG;

  try {
    const optimized = await ImageManipulator.manipulateAsync(uri, actions, {
      format,
      // PNG remains lossless; JPEG and WebP use the Create Post 88% setting.
      compress: format === ImageManipulator.SaveFormat.PNG ? 1 : 0.88,
    });

    const optimizedMimeType =
      format === ImageManipulator.SaveFormat.PNG
        ? "image/png"
        : format === ImageManipulator.SaveFormat.WEBP
          ? "image/webp"
          : "image/jpeg";

    return { uri: optimized.uri, mimeType: optimizedMimeType };
  } catch (error) {
    console.warn(
      "[1Go Room Chat] Image optimization skipped; using original:",
      error,
    );
    return { uri, mimeType: mimeType || "image/jpeg" };
  }
}

type CameraPhoto = {
  uri: string;
  width: number;
  height: number;
  mimeType: string;
};

type ChatMessage = {
  id: string;
  roomId: string;
  senderId: string;

  senderName: string;
  senderUsername: string | null;
  senderAvatar: string | null;

  messageType: string;
  messageBody: string | null;

  mediaPath: string | null;
  mediaUrl: string | null;

  createdAt: string;

  isOptimistic?: boolean;

  imageWidth?: number;
  imageHeight?: number;

  replyTo?: {
    id: string;
    senderName: string;
    messageBody: string;
    messageType: string;
  } | null;
  replyToId?: string | null;
  isPinned?: boolean;
  adminDeletedAt?: string | null;
  mentions?: {
    userId: string;
    username: string;
    name: string;
  }[];
  audioDuration?: number;
  videoDuration?: number;
  attachmentKind?: "document" | "location" | null;
  attachmentMetadata?: Record<string, any> | null;
};

type RoomTimelineItem =
  | { kind: "message"; key: string; timestamp: number; message: ChatMessage }
  | { kind: "poll"; key: string; timestamp: number; poll: RoomPollData }
  | { kind: "event"; key: string; timestamp: number; event: RoomEventData };

type MentionMember = {
  userId: string;
  name: string;
  username: string;
  avatar: string | null;
};

type RoomScreenCacheEntry = {
  room: RoomData;
  roomName: string;
  roomDescription: string;
  participantCount: number;
  isMember: boolean;
  imageUrl: string | null;
  messages: ChatMessage[];
  savedAt: number;
};

const roomScreenCache = new Map<string, RoomScreenCacheEntry>();

/** Merge a persisted/optimistic message without creating duplicate chat rows. */
function mergeRoomChatMessage(
  current: ChatMessage[],
  incoming: ChatMessage,
): ChatMessage[] {
  const exactIndex = current.findIndex((message) => message.id === incoming.id);
  const optimisticIndex =
    exactIndex < 0 && !incoming.isOptimistic
      ? current.findIndex(
          (message) =>
            message.isOptimistic &&
            message.senderId === incoming.senderId &&
            message.messageType === incoming.messageType &&
            message.messageBody === incoming.messageBody &&
            (!incoming.mediaPath ||
              !message.mediaPath ||
              incoming.mediaPath === message.mediaPath),
        )
      : -1;
  const matchIndex = exactIndex >= 0 ? exactIndex : optimisticIndex;

  if (matchIndex < 0) {
    return [...current, incoming].sort((a, b) =>
      a.createdAt.localeCompare(b.createdAt),
    );
  }

  const previous = current[matchIndex];
  const next = [...current];
  next[matchIndex] = {
    ...previous,
    ...incoming,
    mediaUrl: incoming.mediaUrl || previous.mediaUrl,
    imageWidth: incoming.imageWidth || previous.imageWidth,
    imageHeight: incoming.imageHeight || previous.imageHeight,
    replyTo: incoming.replyTo || previous.replyTo || null,
    isOptimistic: incoming.isOptimistic ? previous.isOptimistic : false,
  };

  return next.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

function cacheRoomChatMessage(roomId: string, message: ChatMessage): void {
  const cachedRoom = roomScreenCache.get(roomId);
  if (!cachedRoom) return;

  roomScreenCache.set(roomId, {
    ...cachedRoom,
    messages: mergeRoomChatMessage(cachedRoom.messages, message),
    savedAt: Date.now(),
  });
}

function removeCachedRoomChatMessage(roomId: string, messageId: string): void {
  const cachedRoom = roomScreenCache.get(roomId);
  if (!cachedRoom) return;

  roomScreenCache.set(roomId, {
    ...cachedRoom,
    messages: cachedRoom.messages.filter((message) => message.id !== messageId),
    savedAt: Date.now(),
  });
}

const STORAGE_BUCKET = "room-media";
const PROFILE_MEDIA_BUCKET = "profile-media";
const PROFILE_MEDIA_SIGNED_SECONDS = 60 * 60;
const SIGNED_URL_SECONDS = 60 * 60;
const MAX_MESSAGES = 200;

// Match the exact activity rules used by the For You and Messages screens.
const LIVE_WINDOW_MS = 5 * 60 * 1000;
const LIVE_RECENT_WINDOW_MS = 60 * 1000;
const LIVE_MIN_MESSAGES_5M = 8;
const LIVE_MIN_UNIQUE_USERS_5M = 3;
const LIVE_MIN_MESSAGES_1M = 2;

const FALLBACK_ROOM_NAME = "Room";

const EMOJI_SECTIONS = {
  Smileys: [
    "😀",
    "😃",
    "😄",
    "😁",
    "😆",
    "😅",
    "😂",
    "🤣",
    "😊",
    "😇",
    "🙂",
    "🙃",
    "😉",
    "😍",
    "🥰",
    "😘",
    "😋",
    "😛",
    "😜",
    "🤪",
    "🤨",
    "🤓",
    "😎",
    "🥳",
    "😏",
    "😒",
    "😞",
    "😔",
    "😟",
    "😕",
    "🙁",
    "😣",
    "😖",
    "😫",
    "😩",
    "🥺",
    "😢",
    "😭",
    "😤",
    "😠",
    "😡",
    "🤬",
    "🤯",
    "😳",
    "🥵",
    "🥶",
    "😱",
    "😨",
    "😰",
    "🤗",
    "🤔",
    "🤭",
    "🤫",
    "😶",
    "😐",
    "😑",
    "🙄",
    "😮",
    "😲",
    "🥱",
    "😴",
    "🤤",
    "🤢",
    "🤮",
    "🤧",
    "😷",
  ],

  Gestures: [
    "👍",
    "👎",
    "👌",
    "✌️",
    "🤞",
    "🤟",
    "🤘",
    "🤙",
    "👈",
    "👉",
    "👆",
    "👇",
    "☝️",
    "✋",
    "🤚",
    "🖐️",
    "🖖",
    "👏",
    "🙌",
    "🫶",
    "🙏",
    "🤝",
    "💪",
    "👊",
    "✊",
    "🤲",
    "👐",
    "💅",
    "👀",
    "👂",
    "👃",
    "🫂",
    "❤️",
    "🧡",
    "💛",
    "💚",
    "💙",
    "💜",
    "🖤",
    "🤍",
    "🤎",
    "💔",
    "💕",
    "💞",
    "💓",
    "💗",
    "💘",
    "💝",
  ],

  People: [
    "👋",
    "🙋",
    "🙋‍♂️",
    "🙋‍♀️",
    "💁",
    "💁‍♂️",
    "💁‍♀️",
    "🙆",
    "🙆‍♂️",
    "🙆‍♀️",
    "🙅",
    "🙅‍♂️",
    "🙅‍♀️",
    "🤷",
    "🤷‍♂️",
    "🤷‍♀️",
    "🤦",
    "🤦‍♂️",
    "🤦‍♀️",
    "🧘",
    "🧍",
    "🧎",
    "🚶",
    "🏃",
    "🕺",
    "💃",
    "👶",
    "🧒",
    "👦",
    "👧",
    "🧑",
    "👨",
    "👩",
    "🧔",
    "👴",
    "👵",
    "🤠",
    "🥸",
    "🤩",
    "🥹",
    "😈",
    "👿",
    "👹",
    "👺",
    "🤡",
    "💀",
    "☠️",
  ],

  Objects: [
    "🔥",
    "⭐",
    "🌟",
    "✨",
    "💫",
    "⚡",
    "💥",
    "🎉",
    "🎊",
    "🎈",
    "🎁",
    "🏆",
    "🥇",
    "🥈",
    "🥉",
    "🎯",
    "🚀",
    "💎",
    "💡",
    "📱",
    "💻",
    "⌚",
    "🎧",
    "🎵",
    "🎶",
    "📷",
    "📸",
    "🎬",
    "🎤",
    "🎮",
    "⚽",
    "🏀",
    "🏈",
    "⚾",
    "🎾",
    "🏐",
    "🥊",
    "🚗",
    "✈️",
    "🏠",
    "🌍",
    "☀️",
    "🌙",
    "☁️",
    "🌧️",
    "❄️",
    "☕",
    "🍕",
    "🍔",
    "🍟",
    "🍎",
    "🍌",
    "🍓",
    "🍉",
  ],
} as const;

type EmojiCategory = keyof typeof EMOJI_SECTIONS;

/* -------------------------------------------------------------------------- */
/* Helpers                                                                    */
/* -------------------------------------------------------------------------- */

function pickString(
  object: Record<string, any> | null | undefined,
  keys: string[],
  fallback = "",
): string {
  if (!object) {
    return fallback;
  }

  for (const key of keys) {
    const value = object[key];

    if (typeof value === "string" && value.trim().length > 0) {
      return value.trim();
    }
  }

  return fallback;
}

function getProfileName(profile: ProfileData | undefined): string {
  return pickString(
    profile,
    ["display_name", "name", "username", "full_name", "first_name"],
    "User",
  );
}

function getProfileAvatar(profile: ProfileData | undefined): string | null {
  const avatar = pickString(
    profile,
    [
      "profile_photo_url",
      "avatar_url",
      "photo_url",
      "profile_photo",
      "profile_image",
      "image_url",
      "avatar",
    ],
    "",
  );

  return avatar || null;
}

function getProfileUsername(profile: ProfileData | undefined): string | null {
  const username = pickString(profile, ["username", "user_name", "handle"], "");

  return username ? username.replace(/^@+/, "") : null;
}

const MESSAGE_META_MARKER = "\u20631GO_META:";
const MESSAGE_META_SEPARATOR = "\u2063";

function encodeMessageBody(
  body: string,
  options?: {
    replyToId?: string | null;
    mentions?: {
      userId: string;
      username: string;
      name: string;
    }[];
  },
): string {
  const replyToId = options?.replyToId || null;
  const mentions = options?.mentions || [];

  if (!replyToId && !mentions.length) {
    return body;
  }

  const metadata = encodeURIComponent(
    JSON.stringify({
      replyToId,
      mentions,
    }),
  );

  return `${MESSAGE_META_MARKER}${metadata}${MESSAGE_META_SEPARATOR}${body}`;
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

function getDateSeparatorLabel(value: string): string {
  const date = new Date(value);
  const now = new Date();

  if (Number.isNaN(date.getTime())) {
    return "";
  }

  const dateKey = date.toDateString();
  const todayKey = now.toDateString();
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);

  if (dateKey === todayKey) {
    return "Today";
  }

  if (dateKey === yesterday.toDateString()) {
    return "Yesterday";
  }

  return date.toLocaleDateString([], {
    day: "numeric",
    month: "long",
    year: "numeric",
  });
}

function getRoomName(room: RoomData | null): string {
  return pickString(
    room,
    ["name", "title", "room_name", "roomName", "display_name"],
    FALLBACK_ROOM_NAME,
  );
}

function getRoomDescription(room: RoomData | null): string {
  return pickString(room, ["description", "room_description", "summary"], "");
}

function getRoomImage(room: RoomData | null): string | null {
  const image = pickString(
    room,
    [
      "image_url",
      "cover_image_url",
      "thumbnail_url",
      "image",
      "photo_url",
      "cover_url",
      "cover_image",
      "room_image_url",
      "room_image",
    ],
    "",
  );

  return image || null;
}

/**
 * A room is LIVE only when recent room_messages meet the shared For You /
 * Messages activity thresholds: 8 messages in 5 minutes, 3 unique senders in
 * those 5 minutes, and at least 2 messages in the most recent minute.
 */
async function roomMeetsLiveActivityCriteria(roomId: string): Promise<boolean> {
  if (!roomId) return false;

  const now = Date.now();
  const fiveMinuteCutoff = new Date(now - LIVE_WINDOW_MS).toISOString();
  const { data, error } = await supabase
    .from("room_messages")
    .select("sender_id,created_at")
    .eq("room_id", roomId)
    .gte("created_at", fiveMinuteCutoff)
    .is("deleted_at", null)
    .order("created_at", { ascending: false })
    .limit(500);

  if (error) {
    console.warn("[1Go Room Chat] Live activity check failed:", error.message);
    return false;
  }

  const timestamps: number[] = [];
  const senders = new Set<string>();

  for (const row of data ?? []) {
    const createdAt = Date.parse(String(row.created_at ?? ""));
    if (!Number.isFinite(createdAt) || createdAt <= 0) continue;
    timestamps.push(createdAt);

    const senderId = String(row.sender_id ?? "").trim();
    if (senderId) senders.add(senderId);
  }

  const messagesLastMinute = timestamps.filter(
    (timestamp) => timestamp >= now - LIVE_RECENT_WINDOW_MS,
  ).length;

  return (
    timestamps.length >= LIVE_MIN_MESSAGES_5M &&
    senders.size >= LIVE_MIN_UNIQUE_USERS_5M &&
    messagesLastMinute >= LIVE_MIN_MESSAGES_1M
  );
}

function formatTime(
  value: string,
  timeFormat: TimeFormatPreference = "12h",
): string {
  try {
    return new Date(value).toLocaleTimeString([], {
      hour: timeFormat === "24h" ? "2-digit" : "numeric",
      minute: "2-digit",
      hour12: timeFormat === "12h",
    });
  } catch {
    return "";
  }
}

function imageExtension(mimeType: string): string {
  const value = mimeType.toLowerCase();

  if (value.includes("png")) {
    return "png";
  }

  if (value.includes("webp")) {
    return "webp";
  }

  if (value.includes("gif")) {
    return "gif";
  }

  if (value.includes("heic")) {
    return "heic";
  }

  if (value.includes("heif")) {
    return "heif";
  }

  return "jpg";
}

function calculateImageFrame(
  width: number,
  height: number,
  maxWidth: number,
  maxHeight: number,
): {
  width: number;
  height: number;
} {
  if (!width || !height || width <= 0 || height <= 0) {
    return {
      width: Math.min(maxWidth, 300),
      height: Math.min(maxHeight, 220),
    };
  }

  const ratio = width / height;

  let frameWidth = maxWidth;

  let frameHeight = frameWidth / ratio;

  if (frameHeight > maxHeight) {
    frameHeight = maxHeight;

    frameWidth = frameHeight * ratio;
  }

  return {
    width: Math.max(1, frameWidth),
    height: Math.max(1, frameHeight),
  };
}

function isEmojiOnly(text: string | null): boolean {
  if (!text) {
    return false;
  }

  const value = text.trim();

  if (!value) {
    return false;
  }

  let found = false;

  for (const character of value) {
    const code = character.codePointAt(0);

    if (!code) {
      continue;
    }

    if (code === 0xfe0f || code === 0x200d) {
      continue;
    }

    if (code >= 0x1f3fb && code <= 0x1f3ff) {
      continue;
    }

    const emojiRange =
      (code >= 0x1f000 && code <= 0x1faff) ||
      (code >= 0x2600 && code <= 0x27ff);

    if (!emojiRange) {
      return false;
    }

    found = true;
  }

  return found;
}

function MentionedText({
  text,
  mentions,
  style,
  mentionColor,
}: {
  text: string;
  mentions?: { userId: string; username: string; name: string }[];
  style?: any;
  mentionColor: string;
}) {
  const known = new Map(
    (mentions || []).map((mention) => [
      mention.username.toLowerCase(),
      mention,
    ]),
  );

  const parts = text.split(/(@[A-Za-z0-9._-]+)/g);

  return (
    <Text style={style}>
      {parts.map((part, index) => {
        if (!part.startsWith("@")) {
          return <Text key={`${part}-${index}`}>{part}</Text>;
        }

        const username = part.slice(1).toLowerCase();
        const mention = known.get(username);

        return (
          <Text
            key={`${part}-${index}`}
            style={
              mention ? { color: mentionColor, fontWeight: "800" } : undefined
            }
          >
            {part}
          </Text>
        );
      })}
    </Text>
  );
}

function getMentionsForText(
  text: string,
  members: MentionMember[],
): { userId: string; username: string; name: string }[] {
  const usernameMap = new Map(
    members.map((member) => [member.username.toLowerCase(), member]),
  );

  const matches = text.match(/@([A-Za-z0-9._-]+)/g) || [];
  const seen = new Set<string>();

  return matches
    .map((value) => usernameMap.get(value.slice(1).toLowerCase()))
    .filter((member): member is MentionMember => Boolean(member))
    .filter((member) => {
      if (seen.has(member.userId)) {
        return false;
      }
      seen.add(member.userId);
      return true;
    })
    .map((member) => ({
      userId: member.userId,
      username: member.username,
      name: member.name,
    }));
}

function findActiveMention(text: string): string | null {
  const match = text.match(/(?:^|\s)@([A-Za-z0-9._-]*)$/);
  return match ? match[1] : null;
}

/* -------------------------------------------------------------------------- */
/* Animated emoji                                                             */
/* -------------------------------------------------------------------------- */

function AnimatedEmoji({ emoji }: { emoji: string }) {
  const scale = useRef(new Animated.Value(0.65)).current;

  const opacity = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    Animated.parallel([
      Animated.spring(scale, {
        toValue: 1,
        useNativeDriver: true,
        damping: 12,
        stiffness: 200,
      }),
      Animated.timing(opacity, {
        toValue: 1,
        duration: 160,
        useNativeDriver: true,
      }),
    ]).start();
  }, [opacity, scale]);

  return (
    <Animated.View
      style={[
        styles.emojiMessage,
        {
          transform: [
            {
              scale,
            },
          ],
          opacity,
        },
      ]}
    >
      <Text style={styles.largeEmoji}>{emoji}</Text>
    </Animated.View>
  );
}

function VideoMessageBubble({
  uri,
  isOwn,
  colors,
  width,
}: {
  uri: string;
  isOwn: boolean;
  colors: ThemeColors;
  width: number;
}) {
  const player = useVideoPlayer(uri);

  return (
    <View
      style={[
        styles.videoBubble,
        {
          width,
          backgroundColor: isOwn ? colors.primary : colors.surface,
          borderColor: isOwn ? colors.primary : colors.border,
        },
      ]}
    >
      <VideoView
        player={player}
        style={styles.videoMessageView}
        contentFit="contain"
      />
    </View>
  );
}

function AudioMessageBubble({
  uri,
  isOwn,
  colors,
  duration,
}: {
  uri: string;
  isOwn: boolean;
  colors: ThemeColors;
  duration?: number;
}) {
  const player = useAudioPlayer(uri || null, {
    updateInterval: 100,
    downloadFirst: true,
  });
  const status = useAudioPlayerStatus(player);

  const totalDuration = Math.max(0, status.duration || duration || 0);
  const currentTime = Math.min(
    Math.max(0, status.currentTime || 0),
    totalDuration || Number.MAX_SAFE_INTEGER,
  );
  const [isScrubbing, setIsScrubbing] = useState(false);
  const [scrubTime, setScrubTime] = useState(0);
  const trackRef = useRef<View | null>(null);
  const trackPageX = useRef(0);
  const trackWidth = useRef(0);
  const durationRef = useRef(totalDuration);
  const playingRef = useRef(Boolean(status.playing));
  const scrubTimeRef = useRef(0);
  const wasPlayingBeforeScrub = useRef(false);

  durationRef.current = totalDuration;
  playingRef.current = Boolean(status.playing);
  scrubTimeRef.current = scrubTime;

  const displayedTime = isScrubbing ? scrubTime : currentTime;
  const progress =
    totalDuration > 0
      ? Math.max(0, Math.min(1, displayedTime / totalDuration))
      : 0;

  const formatSeconds = (value: number) => {
    const seconds = Math.max(0, Math.floor(value));
    const minutes = Math.floor(seconds / 60);
    const remaining = seconds % 60;
    return `${minutes}:${String(remaining).padStart(2, "0")}`;
  };

  const getTimeFromPageX = useCallback((pageX: number) => {
    const width = trackWidth.current;
    const total = durationRef.current;
    if (width <= 0 || total <= 0) return 0;
    const relativeX = Math.max(0, Math.min(width, pageX - trackPageX.current));
    return (relativeX / width) * total;
  }, []);

  const updateScrubPreview = useCallback(
    (pageX: number) => {
      const nextTime = getTimeFromPageX(pageX);
      scrubTimeRef.current = nextTime;
      setScrubTime(nextTime);
    },
    [getTimeFromPageX],
  );

  const finishScrubbing = useCallback(
    (pageX: number) => {
      const nextTime = getTimeFromPageX(pageX);
      scrubTimeRef.current = nextTime;
      setScrubTime(nextTime);
      setIsScrubbing(false);

      if (durationRef.current <= 0) return;
      void player
        .seekTo(nextTime)
        .then(() => {
          // Preserve whether the voice note was playing before the user scrubbed.
          if (wasPlayingBeforeScrub.current) player.play();
        })
        .catch((error) => {
          console.warn("[1Go Audio] Could not seek voice message:", error);
        });
    },
    [getTimeFromPageX, player],
  );

  const seekResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => durationRef.current > 0,
        onMoveShouldSetPanResponder: () => durationRef.current > 0,
        onPanResponderTerminationRequest: () => false,
        onPanResponderGrant: (event) => {
          wasPlayingBeforeScrub.current = playingRef.current;
          setIsScrubbing(true);
          trackRef.current?.measureInWindow((x, _y, width) => {
            trackPageX.current = x;
            trackWidth.current = width;
            updateScrubPreview(event.nativeEvent.pageX);
          });
        },
        onPanResponderMove: (_event, gestureState) => {
          updateScrubPreview(gestureState.moveX);
        },
        onPanResponderRelease: (_event, gestureState) => {
          finishScrubbing(gestureState.moveX);
        },
        onPanResponderTerminate: (_event, gestureState) => {
          finishScrubbing(gestureState.moveX);
        },
      }),
    [finishScrubbing, updateScrubPreview],
  );

  const handlePress = async () => {
    if (!uri) return;

    if (status.playing) {
      player.pause();
      return;
    }

    try {
      if (totalDuration > 0 && currentTime >= totalDuration - 0.25) {
        await player.seekTo(0);
      }
      player.play();
    } catch (error) {
      console.warn("[1Go Audio] Could not start voice message:", error);
    }
  };

  return (
    <View
      style={[
        styles.audioBubble,
        {
          backgroundColor: isOwn ? colors.primary : colors.surface,
          borderColor: isOwn ? colors.primary : colors.border,
        },
      ]}
    >
      <TouchableOpacity
        activeOpacity={0.82}
        onPress={() => void handlePress()}
        disabled={!uri}
        accessibilityRole="button"
        accessibilityLabel={
          status.playing ? "Pause voice message" : "Play voice message"
        }
        style={[
          styles.audioIconCircle,
          {
            backgroundColor: isOwn
              ? "rgba(255,255,255,0.18)"
              : "rgba(127,127,127,0.12)",
          },
        ]}
      >
        <Ionicons
          name={status.playing ? "pause" : "play"}
          size={16}
          color={isOwn ? "#FFFFFF" : colors.primary}
        />
      </TouchableOpacity>

      <View style={[styles.audioMeta, { flex: 1, minWidth: 0 }]}>
        <View style={styles.audioTitleRow}>
          <Text
            numberOfLines={1}
            style={[
              styles.audioTitle,
              { color: isOwn ? "#FFFFFF" : colors.textPrimary },
            ]}
          >
            Voice message
          </Text>
          <Text
            numberOfLines={1}
            style={[
              styles.audioDuration,
              {
                color: isOwn ? "rgba(255,255,255,0.80)" : colors.textSecondary,
              },
            ]}
          >
            {formatSeconds(displayedTime)}
            {totalDuration > 0 ? ` / ${formatSeconds(totalDuration)}` : ""}
          </Text>
        </View>

        <View
          ref={trackRef}
          onLayout={(event) => {
            trackWidth.current = event.nativeEvent.layout.width;
            trackRef.current?.measureInWindow((x, _y, width) => {
              trackPageX.current = x;
              trackWidth.current = width;
            });
          }}
          {...seekResponder.panHandlers}
          accessibilityRole="adjustable"
          accessibilityLabel="Voice message playback position"
          accessibilityValue={{
            min: 0,
            max: Math.round(totalDuration),
            now: Math.round(displayedTime),
            text: `${formatSeconds(displayedTime)} of ${formatSeconds(totalDuration)}`,
          }}
          style={styles.audioSeekTouchArea}
        >
          <View
            pointerEvents="none"
            style={[
              styles.audioProgressTrack,
              {
                backgroundColor: isOwn
                  ? "rgba(255,255,255,0.25)"
                  : colors.disabledBackground,
              },
            ]}
          >
            <View
              style={[
                styles.audioProgressFill,
                {
                  width: `${progress * 100}%`,
                  backgroundColor: isOwn ? "#FFFFFF" : colors.primary,
                },
              ]}
            />
          </View>
          <View
            pointerEvents="none"
            style={[
              styles.audioSeekThumb,
              {
                left: `${progress * 100}%`,
                backgroundColor: isOwn ? "#FFFFFF" : colors.primary,
                borderColor: isOwn ? colors.primary : colors.surface,
              },
            ]}
          />
        </View>
      </View>
    </View>
  );
}

/* -------------------------------------------------------------------------- */
/* Message bubble                                                             */
/* -------------------------------------------------------------------------- */

const MessageBubble = memo(function MessageBubble({
  item,
  isOwn,
  colors,
  screenWidth,
  timeFormat,
  onAvatarPress,
  onImagePress,
  onImageSize,
  onDocumentPress,
  onLocationPress,
  onLongPress,
  onSwipeReply,
  reactions,
  readByCount = 0,
  deliveredToCount = 0,
  dateLabel,
  highlighted = false,
}: {
  item: ChatMessage;
  isOwn: boolean;
  colors: ThemeColors;
  screenWidth: number;
  timeFormat: TimeFormatPreference;
  onAvatarPress: (participantId: string) => void;
  onImagePress: (message: ChatMessage) => void;
  onImageSize: (messageId: string, width: number, height: number) => void;
  onDocumentPress: (message: ChatMessage) => void;
  onLocationPress: (message: ChatMessage) => void;
  onLongPress: (message: ChatMessage) => void;
  onSwipeReply: (message: ChatMessage) => void;
  reactions: string[];
  readByCount?: number;
  deliveredToCount?: number;
  dateLabel?: string;
  highlighted?: boolean;
}) {
  const emojiOnly =
    item.messageType === "text" && isEmojiOnly(item.messageBody);

  const imageMessage = item.messageType === "image";

  const gestureStartRef = useRef({ x: 0, y: 0 });
  const gestureTriggeredRef = useRef(false);

  const responderProps = useMemo(
    () => ({
      onStartShouldSetResponder: () => false,
      onMoveShouldSetResponder: (event: any) => {
        const dx = event.nativeEvent.pageX - gestureStartRef.current.x;
        const dy = event.nativeEvent.pageY - gestureStartRef.current.y;

        return dx < -12 && Math.abs(dx) > Math.abs(dy) * 1.2;
      },
      onResponderGrant: (event: any) => {
        gestureStartRef.current = {
          x: event.nativeEvent.pageX,
          y: event.nativeEvent.pageY,
        };
        gestureTriggeredRef.current = false;
      },
      onResponderMove: (event: any) => {
        const dx = event.nativeEvent.pageX - gestureStartRef.current.x;

        if (dx < -55 && !gestureTriggeredRef.current) {
          gestureTriggeredRef.current = true;
          onSwipeReply(item);
        }
      },
      onResponderRelease: () => {
        gestureTriggeredRef.current = false;
      },
      onResponderTerminate: () => {
        gestureTriggeredRef.current = false;
      },
    }),
    [item, onSwipeReply],
  );

  const replyReactionRow = reactions.length ? (
    <View style={styles.messageReactionSummary}>
      {reactions.map((reaction) => (
        <Text key={reaction} style={styles.messageReactionSummaryText}>
          {reaction}
        </Text>
      ))}
    </View>
  ) : null;

  const dateSeparator = dateLabel ? (
    <View style={styles.dateSeparatorRow}>
      <View
        style={[
          styles.dateSeparatorPill,
          { backgroundColor: colors.disabledBackground },
        ]}
      >
        <Text
          style={[styles.dateSeparatorText, { color: colors.textSecondary }]}
        >
          {dateLabel}
        </Text>
      </View>
    </View>
  ) : null;

  if (emojiOnly && item.messageBody) {
    return (
      <>
        {dateSeparator}
        <Pressable
          {...responderProps}
          onLongPress={() => onLongPress(item)}
          delayLongPress={450}
          style={[
            styles.messageRow,
            isOwn ? styles.messageRowOwn : styles.messageRowOther,
            highlighted
              ? {
                  backgroundColor: `${colors.primary}12`,
                  borderColor: colors.primary,
                  borderWidth: 1,
                  borderRadius: 14,
                }
              : null,
          ]}
        >
          {!isOwn ? (
            <TouchableOpacity
              activeOpacity={0.8}
              onPress={() => onAvatarPress(item.senderId)}
              style={styles.avatarButton}
            >
              {item.senderAvatar ? (
                <Image
                  source={{
                    uri: item.senderAvatar,
                    cache: "force-cache",
                  }}
                  style={styles.avatarImage}
                />
              ) : (
                <View
                  style={[
                    styles.avatarFallback,
                    { backgroundColor: colors.disabledBackground },
                  ]}
                >
                  <Ionicons
                    name="person-outline"
                    size={19}
                    color={colors.textSecondary}
                  />
                </View>
              )}
            </TouchableOpacity>
          ) : null}

          <View
            style={[styles.messageColumn, isOwn && styles.messageColumnOwn]}
          >
            {!isOwn ? (
              <View style={styles.senderMetaRow}>
                <TouchableOpacity
                  activeOpacity={0.7}
                  onPress={() => onAvatarPress(item.senderId)}
                >
                  <Text
                    numberOfLines={1}
                    style={[
                      styles.senderName,
                      {
                        color: colors.textSecondary,
                      },
                    ]}
                  >
                    {item.senderName}
                  </Text>
                </TouchableOpacity>
                {item.senderUsername ? (
                  <Text
                    numberOfLines={1}
                    style={[
                      styles.senderUsername,
                      { color: colors.textSecondary },
                    ]}
                  >
                    @{item.senderUsername}
                  </Text>
                ) : null}
              </View>
            ) : null}

            {item.isPinned ? (
              <View style={styles.pinnedMessageBadge}>
                <Ionicons name="pin" size={11} color={colors.primary} />
                <Text
                  style={[styles.pinnedMessageText, { color: colors.primary }]}
                >
                  Pinned
                </Text>
              </View>
            ) : null}
            {item.messageType !== "admin_deleted" && item.replyTo ? (
              <View
                style={[
                  styles.replyPreviewEmoji,
                  {
                    backgroundColor: "transparent",
                    borderLeftColor: colors.primary,
                    borderBottomColor: colors.divider,
                  },
                ]}
              >
                <Text
                  numberOfLines={1}
                  style={[
                    styles.replyPreviewName,
                    {
                      color: colors.primary,
                    },
                  ]}
                >
                  {item.replyTo.senderName}
                </Text>

                <Text
                  numberOfLines={1}
                  style={[
                    styles.replyPreviewBody,
                    {
                      color: colors.textSecondary,
                    },
                  ]}
                >
                  {item.replyTo.messageBody}
                </Text>
              </View>
            ) : null}

            <AnimatedEmoji emoji={item.messageBody} />

            <Text
              style={[
                styles.messageTime,
                {
                  color: colors.textSecondary,
                  alignSelf: isOwn ? "flex-end" : "flex-start",
                },
              ]}
            >
              {formatTime(item.createdAt, timeFormat)}
            </Text>
          </View>
          {replyReactionRow}
        </Pressable>
      </>
    );
  }

  const imageFrame = calculateImageFrame(
    item.imageWidth || 0,
    item.imageHeight || 0,
    Math.min(screenWidth * 0.72, 300),
    420,
  );

  return (
    <>
      {dateSeparator}
      <Pressable
        {...responderProps}
        onLongPress={() => onLongPress(item)}
        delayLongPress={450}
        style={[
          styles.messageRow,
          isOwn ? styles.messageRowOwn : styles.messageRowOther,
          highlighted
            ? {
                backgroundColor: `${colors.primary}12`,
                borderColor: colors.primary,
                borderWidth: 1,
                borderRadius: 14,
              }
            : null,
        ]}
      >
        {!isOwn ? (
          <TouchableOpacity
            activeOpacity={0.8}
            onPress={() => onAvatarPress(item.senderId)}
            style={styles.avatarButton}
          >
            {item.senderAvatar ? (
              <Image
                source={{
                  uri: item.senderAvatar,
                  cache: "force-cache",
                }}
                style={styles.avatarImage}
              />
            ) : (
              <View
                style={[
                  styles.avatarFallback,
                  { backgroundColor: colors.disabledBackground },
                ]}
              >
                <Ionicons
                  name="person-outline"
                  size={19}
                  color={colors.textSecondary}
                />
              </View>
            )}
          </TouchableOpacity>
        ) : null}

        <View style={[styles.messageColumn, isOwn && styles.messageColumnOwn]}>
          {!isOwn ? (
            <TouchableOpacity
              activeOpacity={0.7}
              onPress={() => onAvatarPress(item.senderId)}
            >
              <Text
                numberOfLines={1}
                style={[
                  styles.senderName,
                  {
                    color: colors.textSecondary,
                  },
                ]}
              >
                {item.senderName}
              </Text>
            </TouchableOpacity>
          ) : null}

          {item.isPinned ? (
            <View style={styles.pinnedMessageBadge}>
              <Ionicons name="pin" size={11} color={colors.primary} />
              <Text
                style={[styles.pinnedMessageText, { color: colors.primary }]}
              >
                Pinned
              </Text>
            </View>
          ) : null}
          {item.messageType === "admin_deleted" ? (
            <View
              style={[
                styles.textBubble,
                {
                  backgroundColor: colors.disabledBackground,
                  borderColor: colors.border,
                },
                styles.textBubbleOther,
              ]}
            >
              <Text
                style={{ color: colors.textSecondary, fontStyle: "italic" }}
              >
                Message deleted by admin
              </Text>
            </View>
          ) : item.messageType === "audio" ? (
            item.mediaUrl ? (
              <AudioMessageBubble
                uri={item.mediaUrl}
                isOwn={isOwn}
                colors={colors}
                duration={item.audioDuration}
              />
            ) : (
              <View
                style={[
                  styles.audioBubble,
                  {
                    backgroundColor: isOwn ? colors.primary : colors.surface,
                    borderColor: isOwn ? colors.primary : colors.border,
                  },
                ]}
              >
                <View
                  style={[
                    styles.audioIconCircle,
                    {
                      backgroundColor: isOwn
                        ? "rgba(255,255,255,0.18)"
                        : "rgba(127,127,127,0.12)",
                    },
                  ]}
                >
                  <ActivityIndicator
                    size="small"
                    color={isOwn ? "#FFFFFF" : colors.primary}
                  />
                </View>
                <View style={styles.audioMeta}>
                  <Text
                    style={[
                      styles.audioTitle,
                      { color: isOwn ? "#FFFFFF" : colors.textPrimary },
                    ]}
                  >
                    Loading voice message…
                  </Text>
                </View>
              </View>
            )
          ) : item.attachmentKind === "document" ? (
            <TouchableOpacity
              activeOpacity={0.82}
              onPress={() => onDocumentPress(item)}
              style={[
                styles.textBubble,
                {
                  backgroundColor: isOwn ? colors.primary : colors.surface,
                  borderColor: isOwn ? colors.primary : colors.border,
                },
                isOwn ? styles.textBubbleOwn : styles.textBubbleOther,
                styles.roomAttachmentRow,
              ]}
              accessibilityRole="button"
              accessibilityLabel={`Open ${item.attachmentMetadata?.name || item.messageBody || "document"}`}
            >
              <Ionicons
                name="document-text-outline"
                size={24}
                color={isOwn ? "#FFFFFF" : colors.primary}
              />
              <View style={styles.roomAttachmentCopy}>
                <Text
                  style={[
                    styles.roomAttachmentTitle,
                    { color: isOwn ? "#FFFFFF" : colors.textPrimary },
                  ]}
                >
                  Document
                </Text>
                <Text
                  numberOfLines={2}
                  style={[
                    styles.roomAttachmentSubtitle,
                    {
                      color: isOwn
                        ? "rgba(255,255,255,0.78)"
                        : colors.textSecondary,
                    },
                  ]}
                >
                  {String(
                    item.attachmentMetadata?.name || item.messageBody || "File",
                  )}
                </Text>
              </View>
            </TouchableOpacity>
          ) : item.attachmentKind === "location" ? (
            <TouchableOpacity
              activeOpacity={0.82}
              onPress={() => onLocationPress(item)}
              style={[
                styles.textBubble,
                {
                  backgroundColor: isOwn ? colors.primary : colors.surface,
                  borderColor: isOwn ? colors.primary : colors.border,
                },
                isOwn ? styles.textBubbleOwn : styles.textBubbleOther,
                styles.roomAttachmentRow,
              ]}
              accessibilityRole="button"
              accessibilityLabel="Open shared location in Maps"
            >
              <Ionicons
                name="location-outline"
                size={24}
                color={isOwn ? "#FFFFFF" : colors.primary}
              />
              <View style={styles.roomAttachmentCopy}>
                <Text
                  style={[
                    styles.roomAttachmentTitle,
                    { color: isOwn ? "#FFFFFF" : colors.textPrimary },
                  ]}
                >
                  Shared location
                </Text>
                <Text
                  numberOfLines={2}
                  style={[
                    styles.roomAttachmentSubtitle,
                    {
                      color: isOwn
                        ? "rgba(255,255,255,0.78)"
                        : colors.textSecondary,
                    },
                  ]}
                >
                  {String(item.attachmentMetadata?.label || "Location")}
                </Text>
              </View>
            </TouchableOpacity>
          ) : item.messageType === "video" ? (
            item.mediaUrl ? (
              <VideoMessageBubble
                uri={item.mediaUrl}
                isOwn={isOwn}
                colors={colors}
                width={Math.min(screenWidth * 0.72, 300)}
              />
            ) : (
              <View
                style={[
                  styles.videoPlaceholder,
                  {
                    width: Math.min(screenWidth * 0.72, 300),
                    height: 190,
                    backgroundColor: colors.disabledBackground,
                    borderColor: colors.border,
                  },
                ]}
              >
                <ActivityIndicator size="small" color={colors.textSecondary} />
              </View>
            )
          ) : imageMessage ? (
            <TouchableOpacity
              activeOpacity={0.92}
              disabled={!item.mediaUrl}
              onPress={() => onImagePress(item)}
              onLongPress={() => onLongPress(item)}
              delayLongPress={450}
              style={[
                styles.imageBubble,
                {
                  backgroundColor: colors.surface,
                  borderColor: colors.border,
                  width: imageFrame.width,
                },
                isOwn && styles.imageBubbleOwn,
              ]}
            >
              {item.replyTo ? (
                <View
                  style={[
                    styles.replyPreviewInImageBubble,
                    {
                      backgroundColor: "transparent",
                      borderLeftColor: isOwn
                        ? "rgba(255,255,255,0.78)"
                        : colors.primary,
                      borderBottomColor: isOwn
                        ? "rgba(255,255,255,0.24)"
                        : colors.divider,
                    },
                  ]}
                >
                  <Text
                    numberOfLines={1}
                    style={[
                      styles.replyPreviewName,
                      {
                        color: isOwn ? "#FFFFFF" : colors.primary,
                      },
                    ]}
                  >
                    {item.replyTo.senderName}
                  </Text>

                  <Text
                    numberOfLines={1}
                    style={[
                      styles.replyPreviewBody,
                      {
                        color: isOwn
                          ? "rgba(255,255,255,0.84)"
                          : colors.textSecondary,
                      },
                    ]}
                  >
                    {item.replyTo.messageBody}
                  </Text>
                </View>
              ) : null}

              {item.mediaUrl ? (
                <Image
                  source={{
                    uri: item.mediaUrl,
                    cache: "force-cache",
                  }}
                  style={[
                    styles.messageImage,
                    {
                      width: imageFrame.width,
                      height: imageFrame.height,
                    },
                  ]}
                  resizeMode="contain"
                  fadeDuration={0}
                  onLoad={(event) => {
                    const source = event.nativeEvent.source;

                    if (source && source.width > 0 && source.height > 0) {
                      onImageSize(item.id, source.width, source.height);
                    }
                  }}
                />
              ) : (
                <View
                  style={[
                    styles.imagePlaceholder,
                    {
                      width: imageFrame.width,
                      height: imageFrame.height,
                      backgroundColor: colors.disabledBackground,
                    },
                  ]}
                >
                  <ActivityIndicator
                    size="small"
                    color={colors.textSecondary}
                  />
                </View>
              )}

              {item.messageBody ? (
                <MentionedText
                  text={item.messageBody}
                  mentions={item.mentions}
                  mentionColor={colors.primary}
                  style={[
                    styles.imageCaption,
                    {
                      color: colors.textPrimary,
                    },
                  ]}
                />
              ) : null}
            </TouchableOpacity>
          ) : (
            <View
              style={[
                styles.textBubble,
                {
                  backgroundColor: isOwn ? colors.primary : colors.surface,
                  borderColor: isOwn ? colors.primary : colors.border,
                },
                isOwn ? styles.textBubbleOwn : styles.textBubbleOther,
              ]}
            >
              {item.replyTo ? (
                <View
                  style={[
                    styles.replyPreviewInBubble,
                    {
                      backgroundColor: "transparent",
                      borderLeftColor: isOwn
                        ? "rgba(255,255,255,0.78)"
                        : colors.primary,
                      borderBottomColor: isOwn
                        ? "rgba(255,255,255,0.24)"
                        : colors.divider,
                    },
                  ]}
                >
                  <Text
                    numberOfLines={1}
                    style={[
                      styles.replyPreviewName,
                      {
                        color: isOwn ? "#FFFFFF" : colors.primary,
                      },
                    ]}
                  >
                    {item.replyTo.senderName}
                  </Text>

                  <Text
                    numberOfLines={1}
                    style={[
                      styles.replyPreviewBody,
                      {
                        color: isOwn
                          ? "rgba(255,255,255,0.84)"
                          : colors.textSecondary,
                      },
                    ]}
                  >
                    {item.replyTo.messageBody}
                  </Text>
                </View>
              ) : null}

              <MentionedText
                text={item.messageBody || ""}
                mentions={item.mentions}
                mentionColor={isOwn ? "#BFDBFE" : colors.primary}
                style={[
                  styles.messageText,
                  {
                    color: isOwn ? "#FFFFFF" : colors.textPrimary,
                  },
                ]}
              />
            </View>
          )}

          <Text
            style={[
              styles.messageTime,
              {
                color: colors.textSecondary,
                alignSelf: isOwn ? "flex-end" : "flex-start",
              },
            ]}
          >
            {formatTime(item.createdAt, timeFormat)}
            {item.isOptimistic
              ? " • Sending..."
              : isOwn && readByCount > 0
                ? ` • Seen by ${readByCount}`
                : isOwn && deliveredToCount > 0
                  ? ` • Delivered to ${deliveredToCount}`
                  : ""}
          </Text>
          {replyReactionRow}
        </View>
      </Pressable>
    </>
  );
});

/* -------------------------------------------------------------------------- */
/* Main screen                                                                */
/* -------------------------------------------------------------------------- */

export default function RoomChatScreen() {
  const router = useRouter();

  const params = useLocalSearchParams<{
    id?: string | string[];
  }>();

  const colorScheme = useColorScheme();

  const insets = useSafeAreaInsets();

  const { width: screenWidth, height: screenHeight } = useWindowDimensions();

  const colors: ThemeColors =
    colorScheme === "dark"
      ? themes.electricAzure.dark
      : themes.electricAzure.light;

  const roomId = Array.isArray(params.id)
    ? params.id[0] || ""
    : params.id || "";

  const [, requestCameraPermission] = Camera.useCameraPermissions();
  const [, requestMicrophonePermission] = Camera.useMicrophonePermissions();

  const userIdRef = useRef<string | null>(null);

  const channelRef = useRef<any>(null);
  // Preserve live changes received during the initial fetch/refresh.
  const realtimeMessageBufferRef = useRef<Map<string, ChatMessage>>(new Map());
  const realtimeDeletedMessageIdsRef = useRef<Set<string>>(new Set());

  const listRef = useRef<FlatList<RoomTimelineItem> | null>(null);
  const initialScrollDoneRef = useRef(false);
  const isNearBottomRef = useRef(true);

  const mountedRef = useRef(true);

  const profileCacheRef = useRef<Record<string, ProfileData>>({});

  const [room, setRoom] = useState<RoomData | null>(null);
  const roomRef = useRef<RoomData | null>(null);
  const firstChatFocusRef = useRef(false);

  const [roomName, setRoomName] = useState(FALLBACK_ROOM_NAME);

  const [roomDescription, setRoomDescription] = useState("");

  const [roomImage, setRoomImage] = useState<string | null>(null);

  const [participantCount, setParticipantCount] = useState(0);
  const [isRoomLive, setIsRoomLive] = useState(false);
  const [roomActivityPresence, setRoomActivityPresence] = useState<
    Record<string, RoomActivityPresence>
  >({});
  const roomActivityTimeoutsRef = useRef<
    Map<string, ReturnType<typeof setTimeout>>
  >(new Map());
  const roomActivityKindsRef = useRef<Map<string, RoomActivityKind>>(new Map());
  const typingStopTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );
  const lastTypingBroadcastAtRef = useRef(0);
  const recordingPresenceHeartbeatRef = useRef<ReturnType<
    typeof setInterval
  > | null>(null);

  const [isMember, setIsMember] = useState<boolean | null>(null);
  const [isRoomAdmin, setIsRoomAdmin] = useState(false);

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [roomPolls, setRoomPolls] = useState<RoomPollData[]>([]);
  const [roomEvents, setRoomEvents] = useState<RoomEventData[]>([]);
  const [activitySaving, setActivitySaving] = useState(false);
  const [pinnedMessagesExpanded, setPinnedMessagesExpanded] = useState(true);
  const [highlightedMessageId, setHighlightedMessageId] = useState<
    string | null
  >(null);
  const highlightedMessageTimeoutRef = useRef<ReturnType<
    typeof setTimeout
  > | null>(null);

  const [loading, setLoading] = useState(true);
  const [timeFormat, setTimeFormat] = useState<TimeFormatPreference>("12h");

  const [errorMessage, setErrorMessage] = useState("");

  const [messageText, setMessageText] = useState("");

  const [sending, setSending] = useState(false);

  const [uploadingImage, setUploadingImage] = useState(false);

  const [showMenu, setShowMenu] = useState(false);
  const [hiddenMessageIds, setHiddenMessageIds] = useState<Set<string>>(
    () => new Set(),
  );
  const [leaveRoomModalMode, setLeaveRoomModalMode] = useState<
    "confirm" | "error" | null
  >(null);
  const [leaveRoomBusy, setLeaveRoomBusy] = useState(false);
  const [leaveRoomError, setLeaveRoomError] = useState("");

  const [showSearch, setShowSearch] = useState(false);

  const [searchQuery, setSearchQuery] = useState("");

  const [searchIndex, setSearchIndex] = useState(0);

  const [searchFeedback, setSearchFeedback] = useState("");

  const [showEmojiPicker, setShowEmojiPicker] = useState(false);
  const [showAttachmentSheet, setShowAttachmentSheet] = useState(false);
  const [showCameraChoice, setShowCameraChoice] = useState(false);
  const [attachmentSending, setAttachmentSending] = useState(false);

  const [emojiCategory, setEmojiCategory] = useState<EmojiCategory>("Smileys");

  const [cameraPhoto, setCameraPhoto] = useState<CameraPhoto | null>(null);

  const [cameraCaption, setCameraCaption] = useState("");

  const [showCameraPreview, setShowCameraPreview] = useState(false);
  const [showCameraCapture, setShowCameraCapture] = useState(false);
  const [cameraCaptureMode, setCameraCaptureMode] = useState<
    "picture" | "video"
  >("picture");
  const [cameraFacing, setCameraFacing] = useState<"back" | "front">("back");
  const [cameraReady, setCameraReady] = useState(false);
  const [videoRecording, setVideoRecording] = useState(false);
  const [videoRecordingSeconds, setVideoRecordingSeconds] = useState(0);
  const [videoSending, setVideoSending] = useState(false);
  const cameraRef = useRef<any>(null);
  const videoStartedAtRef = useRef<number | null>(null);
  const discardVideoRef = useRef(false);

  const [viewerUrl, setViewerUrl] = useState<string | null>(null);

  const [selectedMessage, setSelectedMessage] = useState<ChatMessage | null>(
    null,
  );

  const [editingMessageId, setEditingMessageId] = useState<string | null>(null);

  const [replyingTo, setReplyingTo] = useState<{
    id: string;
    senderName: string;
    messageBody: string;
    messageType: string;
  } | null>(null);

  const [mentionMembers, setMentionMembers] = useState<MentionMember[]>([]);
  const [recording, setRecording] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const recordingStartedAtRef = useRef<number | null>(null);
  const [messageReactions, setMessageReactions] = useState<
    Record<string, string[]>
  >({});
  const [userMessageReactions, setUserMessageReactions] = useState<
    Record<string, string[]>
  >({});
  const [messageReadBy, setMessageReadBy] = useState<Record<string, number>>(
    {},
  );
  const [messageDeliveredTo, setMessageDeliveredTo] = useState<
    Record<string, number>
  >({});
  const [floatingDateLabel, setFloatingDateLabel] = useState("");
  const [showFloatingDate, setShowFloatingDate] = useState(false);
  const [showJumpToLatest, setShowJumpToLatest] = useState(false);
  const floatingDateTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );
  const [showPlayChat, setShowPlayChat] = useState(false);
  const [playIndex, setPlayIndex] = useState(0);
  const playTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const [callRequestVisible, setCallRequestVisible] = useState(false);
  const [incomingCallRequest, setIncomingCallRequest] = useState<{
    id: string;
    requesterId: string;
    requesterName: string;
    callType: "voice" | "phone" | "video";
  } | null>(null);

  const audioRecorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);

  useEffect(() => {
    roomRef.current = room;
  }, [room]);

  // Never leave member-only room options open while membership is unknown
  // or after the user is no longer a member.
  useEffect(() => {
    if (isMember !== true && showMenu) {
      setShowMenu(false);
    }
  }, [isMember, showMenu]);

  const canSendRoomMessages =
    Boolean(isMember) && (!room?.admins_only_messaging || isRoomAdmin);
  const roomLinksAllowed =
    Boolean(room) &&
    room?.room_origin !== "general" &&
    room?.allow_links !== false;

  const broadcastRoomActivity = useCallback(
    (activity: RoomActivityKind, active: boolean) => {
      const currentUserId = userIdRef.current;
      const channel = channelRef.current;
      if (!currentUserId || !channel || !roomId) return;

      const profile = profileCacheRef.current[currentUserId];
      const displayName = profile ? getProfileName(profile) : "Someone";

      try {
        const sendResult = channel.send({
          type: "broadcast",
          event: "room_activity",
          payload: {
            user_id: currentUserId,
            activity,
            active,
            display_name: displayName,
            sent_at: Date.now(),
          },
        });
        void Promise.resolve(sendResult).catch((error: any) => {
          console.warn(
            `[1Go Room Chat] Could not broadcast ${activity} status:`,
            error?.message || error,
          );
        });
      } catch (error: any) {
        console.warn(
          `[1Go Room Chat] Could not broadcast ${activity} status:`,
          error?.message || error,
        );
      }
    },
    [roomId],
  );

  const stopRoomTyping = useCallback(() => {
    if (typingStopTimeoutRef.current) {
      clearTimeout(typingStopTimeoutRef.current);
      typingStopTimeoutRef.current = null;
    }
    lastTypingBroadcastAtRef.current = 0;
    broadcastRoomActivity("typing", false);
  }, [broadcastRoomActivity]);

  const handleRoomTypingInput = useCallback(
    (value: string) => {
      if (!value.trim() || !canSendRoomMessages) {
        stopRoomTyping();
        return;
      }

      const now = Date.now();
      if (now - lastTypingBroadcastAtRef.current >= 900) {
        lastTypingBroadcastAtRef.current = now;
        broadcastRoomActivity("typing", true);
      }

      if (typingStopTimeoutRef.current) {
        clearTimeout(typingStopTimeoutRef.current);
      }
      typingStopTimeoutRef.current = setTimeout(() => {
        typingStopTimeoutRef.current = null;
        lastTypingBroadcastAtRef.current = 0;
        broadcastRoomActivity("typing", false);
      }, 2500);
    },
    [broadcastRoomActivity, canSendRoomMessages, stopRoomTyping],
  );

  const stopRoomRecordingPresence = useCallback(() => {
    if (recordingPresenceHeartbeatRef.current) {
      clearInterval(recordingPresenceHeartbeatRef.current);
      recordingPresenceHeartbeatRef.current = null;
    }
    broadcastRoomActivity("recording", false);
  }, [broadcastRoomActivity]);

  useEffect(() => {
    if (!incomingCallRequest || !room) return;
    const allowed =
      incomingCallRequest.callType === "video"
        ? room.room_origin !== "general" && room.allow_video_calls === true
        : room.allow_voice_calls === true;
    if (!allowed) setIncomingCallRequest(null);
  }, [incomingCallRequest, room]);

  const visibleMessages = useMemo(
    () => messages.filter((message) => !hiddenMessageIds.has(message.id)),
    [hiddenMessageIds, messages],
  );

  const pinnedMessages = useMemo(
    () =>
      visibleMessages
        .filter(
          (message) =>
            Boolean(message.isPinned) &&
            !message.adminDeletedAt &&
            message.messageType !== "admin_deleted",
        )
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    [visibleMessages],
  );

  const timelineItems = useMemo<RoomTimelineItem[]>(() => {
    const items: RoomTimelineItem[] = [
      ...visibleMessages.map((message) => ({
        kind: "message" as const,
        key: `message:${message.id}`,
        timestamp: Date.parse(message.createdAt) || 0,
        message,
      })),
      ...(room?.allow_polls === true ? roomPolls : []).map((poll) => ({
        kind: "poll" as const,
        key: `poll:${poll.id}`,
        timestamp: Date.parse(poll.created_at) || 0,
        poll,
      })),
      ...(room?.allow_events === true ? roomEvents : []).map((event) => ({
        kind: "event" as const,
        key: `event:${event.id}`,
        timestamp:
          Date.parse(event.created_at) || Date.parse(event.starts_at) || 0,
        event,
      })),
    ];
    return items.sort(
      (a, b) => a.timestamp - b.timestamp || a.key.localeCompare(b.key),
    );
  }, [room, roomEvents, roomPolls, visibleMessages]);

  const loadRoomActivities = useCallback(async () => {
    if (!roomId) return;
    try {
      const [pollResult, eventResult, roomSettingsResult] = await Promise.all([
        (supabase as any)
          .from("room_polls")
          .select("*")
          .eq("room_id", roomId)
          .order("created_at", { ascending: false })
          .limit(100),
        (supabase as any)
          .from("room_events")
          .select("*")
          .eq("room_id", roomId)
          .order("created_at", { ascending: false })
          .limit(100),
        supabase.from("rooms").select("*").eq("id", roomId).maybeSingle(),
      ]);
      if (pollResult.error) throw pollResult.error;
      if (eventResult.error) throw eventResult.error;
      if (!roomSettingsResult.error && roomSettingsResult.data) {
        const latestRoom = roomSettingsResult.data as Record<string, any>;
        const previousRoom = roomRef.current;
        const settingKeys = [
          "room_origin",
          "join_approval_required",
          "admins_only_messaging",
          "allow_links",
          "allow_voice_calls",
          "allow_video_calls",
          "allow_polls",
          "allow_events",
          "allow_photos",
          "allow_videos",
          "allow_documents",
          "allow_locations",
          "allow_voice_messages",
          "messages_per_minute",
          "spam_warnings_before_removal",
          "spam_window_minutes",
        ];
        const settingsChanged =
          !previousRoom ||
          settingKeys.some((key) => previousRoom[key] !== latestRoom[key]);
        roomRef.current = latestRoom;
        if (settingsChanged) setRoom(latestRoom);
      } else if (roomSettingsResult.error) {
        console.warn(
          "[1Go Room Chat] Could not refresh room settings:",
          roomSettingsResult.error.message,
        );
      }

      const rawPolls: Record<string, any>[] = pollResult.data || [];
      const rawEvents: Record<string, any>[] = eventResult.data || [];
      const pollIds = rawPolls.map((poll) => String(poll.id)).filter(Boolean);
      const eventIds = rawEvents
        .map((event) => String(event.id))
        .filter(Boolean);
      let optionRows: Record<string, any>[] = [];
      let voteRows: Record<string, any>[] = [];
      let rsvpRows: Record<string, any>[] = [];

      const [pollChildren, eventChildren] = await Promise.all([
        pollIds.length
          ? Promise.all([
              (supabase as any)
                .from("room_poll_options")
                .select("*")
                .in("poll_id", pollIds)
                .order("sort_order", { ascending: true }),
              (supabase as any)
                .from("room_poll_votes")
                .select("poll_id,option_id,user_id")
                .in("poll_id", pollIds),
            ])
          : Promise.resolve(null),
        eventIds.length
          ? (supabase as any)
              .from("room_event_rsvps")
              .select("event_id,user_id,response")
              .in("event_id", eventIds)
          : Promise.resolve(null),
      ]);

      if (pollChildren) {
        const [optionsResult, votesResult] = pollChildren;
        if (optionsResult.error) throw optionsResult.error;
        if (votesResult.error) throw votesResult.error;
        optionRows = optionsResult.data || [];
        voteRows = votesResult.data || [];
      }
      if (eventChildren) {
        if (eventChildren.error) throw eventChildren.error;
        rsvpRows = eventChildren.data || [];
      }

      setRoomPolls(
        rawPolls.map((poll) => ({
          ...poll,
          options: optionRows.filter((option) => option.poll_id === poll.id),
          votes: voteRows.filter((vote) => vote.poll_id === poll.id),
        })) as RoomPollData[],
      );

      const currentUserId = userIdRef.current;
      setRoomEvents(
        rawEvents.map((event) => {
          const rsvps = rsvpRows.filter((rsvp) => rsvp.event_id === event.id);
          return {
            ...event,
            rsvps,
            myResponse:
              rsvps.find((rsvp) => rsvp.user_id === currentUserId)?.response ??
              null,
          };
        }) as RoomEventData[],
      );
    } catch (error) {
      console.warn(
        "[1Go Room Chat] Could not refresh room polls/events:",
        error,
      );
    }
  }, [roomId]);

  useEffect(() => {
    if (!roomId) return;
    void loadRoomActivities();
    const interval = setInterval(() => void loadRoomActivities(), 15000);
    let refreshTimeout: ReturnType<typeof setTimeout> | null = null;
    const requestRefresh = () => {
      if (refreshTimeout) clearTimeout(refreshTimeout);
      refreshTimeout = setTimeout(() => void loadRoomActivities(), 180);
    };
    const channel = supabase
      .channel(`room-activities-${roomId}`)
      .on(
        "postgres_changes",
        {
          event: "UPDATE",
          schema: "public",
          table: "rooms",
          filter: `id=eq.${roomId}`,
        },
        requestRefresh,
      )
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "room_polls",
          filter: `room_id=eq.${roomId}`,
        },
        requestRefresh,
      )
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "room_events",
          filter: `room_id=eq.${roomId}`,
        },
        requestRefresh,
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "room_poll_options" },
        requestRefresh,
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "room_poll_votes" },
        requestRefresh,
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "room_event_rsvps" },
        requestRefresh,
      )
      .subscribe();
    return () => {
      clearInterval(interval);
      if (refreshTimeout) clearTimeout(refreshTimeout);
      void supabase.removeChannel(channel);
    };
  }, [loadRoomActivities, roomId]);

  useEffect(
    () => () => {
      if (highlightedMessageTimeoutRef.current) {
        clearTimeout(highlightedMessageTimeoutRef.current);
      }
    },
    [],
  );

  const jumpToMessage = useCallback(
    (messageId: string) => {
      const index = timelineItems.findIndex(
        (entry) => entry.kind === "message" && entry.message.id === messageId,
      );
      if (index < 0) return;
      setHighlightedMessageId(messageId);
      if (highlightedMessageTimeoutRef.current) {
        clearTimeout(highlightedMessageTimeoutRef.current);
      }
      requestAnimationFrame(() => {
        listRef.current?.scrollToIndex({
          index,
          animated: true,
          viewPosition: 0.4,
        });
      });
      highlightedMessageTimeoutRef.current = setTimeout(() => {
        setHighlightedMessageId(null);
        highlightedMessageTimeoutRef.current = null;
      }, 2500);
    },
    [timelineItems],
  );

  const voteInChat = useCallback(
    async (poll: RoomPollData, option: Record<string, any>) => {
      if (roomRef.current?.allow_polls !== true) {
        Alert.alert("Voting unavailable", "Polls are disabled in this room.");
        return;
      }
      if (!userIdRef.current) {
        Alert.alert("Sign in required", "Sign in to vote in this poll.");
        return;
      }
      setActivitySaving(true);
      try {
        const { error } = await (supabase as any).rpc("cast_room_poll_vote", {
          p_poll_id: poll.id,
          p_option_id: option.id,
        });
        if (error) throw error;
        await loadRoomActivities();
      } catch (error: any) {
        Alert.alert("Vote not saved", error?.message || "Please try again.");
      } finally {
        setActivitySaving(false);
      }
    },
    [loadRoomActivities],
  );

  const closePollInChat = useCallback(
    (poll: RoomPollData) => {
      if (!isRoomAdmin || roomRef.current?.allow_polls !== true) return;
      Alert.alert("Close poll?", "Members will no longer be able to vote.", [
        { text: "Cancel", style: "cancel" },
        {
          text: "Close poll",
          style: "destructive",
          onPress: async () => {
            setActivitySaving(true);
            try {
              const { error } = await (supabase as any).rpc("close_room_poll", {
                p_poll_id: poll.id,
              });
              if (error) throw error;
              await loadRoomActivities();
            } catch (error: any) {
              Alert.alert(
                "Poll not closed",
                error?.message || "Please try again.",
              );
            } finally {
              setActivitySaving(false);
            }
          },
        },
      ]);
    },
    [isRoomAdmin, loadRoomActivities],
  );

  const respondToEventInChat = useCallback(
    async (event: RoomEventData, response: "going" | "maybe" | "not_going") => {
      if (roomRef.current?.allow_events !== true) {
        Alert.alert(
          "RSVP unavailable",
          "Room events are disabled in this room.",
        );
        return;
      }
      if (!userIdRef.current) {
        Alert.alert("Sign in required", "Sign in to respond to this event.");
        return;
      }
      setActivitySaving(true);
      try {
        const { error } = await (supabase as any).rpc("set_room_event_rsvp", {
          p_event_id: event.id,
          p_response: response,
        });
        if (error) throw error;
        await loadRoomActivities();
      } catch (error: any) {
        Alert.alert("RSVP not saved", error?.message || "Please try again.");
      } finally {
        setActivitySaving(false);
      }
    },
    [loadRoomActivities],
  );

  useEffect(() => {
    if (!recording) {
      setRecordingSeconds(0);
      return;
    }

    const startedAt = recordingStartedAtRef.current || Date.now();

    const timer = setInterval(() => {
      setRecordingSeconds(
        Math.max(0, Math.floor((Date.now() - startedAt) / 1000)),
      );
    }, 500);

    return () => clearInterval(timer);
  }, [recording]);

  useEffect(() => {
    if (!videoRecording) {
      setVideoRecordingSeconds(0);
      return;
    }

    const startedAt = videoStartedAtRef.current || Date.now();

    const timer = setInterval(() => {
      setVideoRecordingSeconds(
        Math.max(0, Math.floor((Date.now() - startedAt) / 1000)),
      );
    }, 500);

    return () => clearInterval(timer);
  }, [videoRecording]);

  useEffect(() => {
    return () => {
      if (floatingDateTimeoutRef.current) {
        clearTimeout(floatingDateTimeoutRef.current);
      }

      if (playTimerRef.current) {
        clearInterval(playTimerRef.current);
      }
    };
  }, []);

  /* ------------------------------------------------------------------------ */
  /* Current user                                                             */
  /* ------------------------------------------------------------------------ */

  const getCurrentUser = useCallback(async () => {
    // getSession() reads the already-restored local session and avoids an
    // extra network round-trip on every room open.
    const {
      data: { session },
      error: sessionError,
    } = await supabase.auth.getSession();

    if (sessionError) {
      throw sessionError;
    }

    if (session?.user?.id) {
      return session.user.id;
    }

    // Fall back to server validation only when no local session is present.
    const {
      data: { user },
      error,
    } = await supabase.auth.getUser();

    if (error) {
      throw error;
    }

    if (!user) {
      throw new Error("You are not signed in.");
    }

    return user.id;
  }, []);

  const loadTimeFormatPreference = useCallback(async () => {
    try {
      const {
        data: { user },
        error,
      } = await supabase.auth.getUser();

      if (error) throw error;
      if (!mountedRef.current) return;

      setTimeFormat(user?.user_metadata?.time_format === "24h" ? "24h" : "12h");
    } catch (error: any) {
      console.warn(
        "[1Go Room Chat] Time format preference unavailable:",
        error?.message || error,
      );
    }
  }, []);

  /* ------------------------------------------------------------------------ */
  /* Profiles                                                                  */
  /* ------------------------------------------------------------------------ */

  const loadProfiles = useCallback(async (ids: string[]) => {
    const uniqueIds = [...new Set(ids.filter(Boolean))];

    const missingIds = uniqueIds.filter((id) => !profileCacheRef.current[id]);

    if (!missingIds.length) {
      return;
    }

    const { data, error } = await supabase
      .from("profiles")
      .select("*")
      .in("id", missingIds);

    if (error) {
      console.warn("Failed to load profiles:", error.message);
      return;
    }

    const nextProfiles = {
      ...profileCacheRef.current,
    };

    for (const profile of data || []) {
      if (profile?.id) {
        nextProfiles[String(profile.id)] = profile;
      }
    }

    profileCacheRef.current = nextProfiles;
  }, []);

  /* ------------------------------------------------------------------------ */
  /* Media URL                                                                 */
  /* ------------------------------------------------------------------------ */

  const createMediaUrl = useCallback(
    async (mediaPath: string | null, warmImage = true) => {
      if (!mediaPath) {
        return null;
      }

      if (/^https?:\/\//i.test(mediaPath)) {
        return mediaPath;
      }

      const { data, error } = await supabase.storage
        .from(STORAGE_BUCKET)
        .createSignedUrl(mediaPath, SIGNED_URL_SECONDS);

      if (error || !data?.signedUrl) {
        console.warn(
          "Unable to create signed URL:",
          error?.message || mediaPath,
        );

        return null;
      }

      /*
       * Warm the native image cache in
       * the background. This does not block
       * room rendering.
       */
      if (warmImage) {
        void Image.prefetch(data.signedUrl).catch(() => undefined);
      }

      return data.signedUrl;
    },
    [],
  );

  const resolveRoomImage = useCallback(async (value: string | null) => {
    if (!value) {
      return null;
    }

    const rawValue = value.trim();
    if (!rawValue) {
      return null;
    }

    let objectPath = rawValue;
    const storageMarkers = [
      `/storage/v1/object/public/${STORAGE_BUCKET}/`,
      `/storage/v1/object/sign/${STORAGE_BUCKET}/`,
      `/storage/v1/object/authenticated/${STORAGE_BUCKET}/`,
    ];
    let isRoomStorageUrl = false;

    for (const marker of storageMarkers) {
      const markerIndex = rawValue.indexOf(marker);
      if (markerIndex >= 0) {
        objectPath = rawValue.slice(markerIndex + marker.length).split("?")[0];
        isRoomStorageUrl = true;
        break;
      }
    }

    if (/^https?:\/\//i.test(rawValue) && !isRoomStorageUrl) {
      return rawValue;
    }

    try {
      objectPath = decodeURIComponent(objectPath);
    } catch {
      // Keep the original storage path if it is not URI-encoded.
    }

    if (objectPath.startsWith(`${STORAGE_BUCKET}/`)) {
      objectPath = objectPath.slice(STORAGE_BUCKET.length + 1);
    }

    if (!objectPath) {
      return null;
    }

    const { data, error } = await supabase.storage
      .from(STORAGE_BUCKET)
      .createSignedUrl(objectPath, SIGNED_URL_SECONDS);

    if (error || !data?.signedUrl) {
      console.warn(
        "Unable to resolve room image:",
        error?.message || objectPath,
      );
      return null;
    }

    void Image.prefetch(data.signedUrl).catch(() => undefined);
    return data.signedUrl;
  }, []);

  const hydrateProfileAvatars = useCallback(async (ids: string[]) => {
    const uniqueIds = [...new Set(ids.filter(Boolean))];

    if (!uniqueIds.length) {
      return;
    }

    await Promise.all(
      uniqueIds.map(async (id) => {
        const profile = profileCacheRef.current[id];

        if (!profile) {
          return;
        }

        const rawAvatar = getProfileAvatar(profile);

        if (!rawAvatar) {
          return;
        }

        if (/^https?:\/\//i.test(rawAvatar)) {
          return;
        }

        try {
          const { data, error } = await supabase.storage
            .from(PROFILE_MEDIA_BUCKET)
            .createSignedUrl(rawAvatar, PROFILE_MEDIA_SIGNED_SECONDS);

          if (error || !data?.signedUrl) {
            console.warn(
              "Unable to create profile avatar URL:",
              error?.message || rawAvatar,
            );
            return;
          }

          profileCacheRef.current[id] = {
            ...profile,
            profile_photo_url: data.signedUrl,
          };

          void Image.prefetch(data.signedUrl).catch(() => undefined);
        } catch (error) {
          console.warn("Profile avatar hydration failed:", error);
        }
      }),
    );
  }, []);

  /* ------------------------------------------------------------------------ */
  /* Map DB row without waiting for images                                   */
  /* ------------------------------------------------------------------------ */

  const mapRow = useCallback(
    (row: Record<string, any>, currentUserId: string): ChatMessage => {
      const senderId = String(row.sender_id || "");

      const profile = profileCacheRef.current[senderId];
      const decodedBody = decodeMessageBody(
        typeof row.message_body === "string" ? row.message_body : null,
      );

      const adminDeletedAt =
        typeof row.admin_deleted_at === "string" ? row.admin_deleted_at : null;
      const mediaPath =
        typeof row.media_url === "string" && row.media_url.trim()
          ? row.media_url.trim()
          : null;

      const directUrl =
        (["image", "video", "audio"].includes(String(row.message_type || "")) ||
          row.attachment_kind === "document") &&
        mediaPath &&
        /^https?:\/\//i.test(mediaPath)
          ? mediaPath
          : null;

      return {
        id: String(row.id),

        roomId: String(row.room_id || roomId),

        senderId,

        senderName:
          senderId === currentUserId ? "You" : getProfileName(profile),

        senderUsername:
          senderId === currentUserId ? null : getProfileUsername(profile),

        senderAvatar: getProfileAvatar(profile),

        messageType: adminDeletedAt
          ? "admin_deleted"
          : String(row.message_type || "text"),

        messageBody: decodedBody.body,
        attachmentKind:
          row.attachment_kind === "document" ||
          row.attachment_kind === "location"
            ? row.attachment_kind
            : null,
        attachmentMetadata:
          row.attachment_metadata && typeof row.attachment_metadata === "object"
            ? (row.attachment_metadata as Record<string, any>)
            : null,
        isPinned: Boolean(row.is_pinned),
        adminDeletedAt,

        mediaPath,

        mediaUrl: directUrl,

        createdAt: String(row.created_at || new Date().toISOString()),
        replyToId: decodedBody.replyToId,
        mentions: decodedBody.mentions,
        audioDuration:
          typeof row.audio_duration_ms === "number"
            ? Math.max(0, Math.round(row.audio_duration_ms / 1000))
            : undefined,
      };
    },
    [roomId],
  );

  const resolveReplyReferences = useCallback((list: ChatMessage[]) => {
    const byId = new Map(list.map((message) => [message.id, message]));

    return list.map((message) => {
      if (!message.replyToId) {
        return message;
      }

      const target = byId.get(message.replyToId);

      if (!target) {
        return { ...message, replyTo: message.replyTo || null };
      }

      return {
        ...message,
        replyTo: {
          id: target.id,
          senderName: target.senderName,
          messageBody:
            target.messageBody?.trim() ||
            (target.messageType === "image" ? "Photo" : "Message"),
          messageType: target.messageType,
        },
      };
    });
  }, []);

  /* ------------------------------------------------------------------------ */
  /* Background image hydration                                               */
  /* ------------------------------------------------------------------------ */

  const hydrateImageMessages = useCallback(
    async (messageList: ChatMessage[]) => {
      const mediaMessages = messageList.filter(
        (message) =>
          (message.messageType === "image" ||
            message.messageType === "video" ||
            message.messageType === "audio" ||
            message.attachmentKind === "document") &&
          message.mediaPath &&
          !message.mediaUrl,
      );

      if (!mediaMessages.length) {
        return;
      }

      await Promise.all(
        mediaMessages.map(async (message) => {
          try {
            const signedUrl = await createMediaUrl(
              message.mediaPath,
              message.messageType === "image",
            );

            if (!signedUrl || !mountedRef.current) {
              return;
            }

            setMessages((current) =>
              current.map((item) =>
                item.id === message.id
                  ? {
                      ...item,
                      mediaUrl: signedUrl,
                    }
                  : item,
              ),
            );
          } catch (error) {
            console.warn("Image hydration failed:", error);
          }
        }),
      );
    },
    [createMediaUrl],
  );

  /* ------------------------------------------------------------------------ */
  /* Load room                                                                */
  /* ------------------------------------------------------------------------ */

  const loadRoom = useCallback(
    async (currentUserId: string) => {
      // Reuse the last rendered room immediately, then refresh it from Supabase.
      const cachedRoom = roomScreenCache.get(roomId);
      if (cachedRoom) {
        setRoom(cachedRoom.room);
        setRoomName(cachedRoom.roomName);
        setRoomDescription(cachedRoom.roomDescription);
        setRoomImage(cachedRoom.imageUrl);
        setParticipantCount(cachedRoom.participantCount);
        // Do not trust a cached membership flag for access-sensitive controls.
        // The current account's membership is revalidated from Supabase below.
        setMessages(cachedRoom.messages);
        setLoading(false);
      }

      const [
        roomResult,
        membershipResult,
        participantResult,
        roomMembersResult,
        messagesResult,
        pinnedMessagesResult,
      ] = await Promise.all([
        supabase.from("rooms").select("*").eq("id", roomId).maybeSingle(),

        supabase
          .from("room_members")
          .select("user_id,role,status")
          .eq("room_id", roomId)
          .eq("user_id", currentUserId)
          .or("status.is.null,status.in.(active,muted)")
          .maybeSingle(),

        // Participant totals remain visible on public room previews, while
        // the room_members table itself is now restricted to room members.
        (supabase as any).rpc("get_room_participant_count", {
          p_room_id: roomId,
        }),

        supabase
          .from("room_members")
          .select("user_id")
          .eq("room_id", roomId)
          .or("status.is.null,status.in.(active,muted)"),

        supabase
          .from("room_messages")
          .select("*")
          .eq("room_id", roomId)
          .is("deleted_at", null)
          .order("created_at", {
            ascending: true,
          })
          .limit(MAX_MESSAGES),

        (supabase as any)
          .from("room_messages")
          .select("*")
          .eq("room_id", roomId)
          .eq("is_pinned", true)
          .is("deleted_at", null)
          .order("created_at", { ascending: true })
          .limit(500),
      ]);

      if (roomResult.error) {
        throw roomResult.error;
      }

      if (!roomResult.data) {
        throw new Error("This room could not be found.");
      }

      if (messagesResult.error) {
        throw messagesResult.error;
      }

      const roomData = roomResult.data as RoomData;

      /*
       * Render room identity and membership
       * immediately after the parallel query.
       */
      setRoom(roomData);

      setRoomName(getRoomName(roomData));

      setRoomDescription(getRoomDescription(roomData));

      const roomImageValue = getRoomImage(roomData);
      const directRoomImage =
        roomImageValue &&
        /^https?:\/\//i.test(roomImageValue) &&
        !roomImageValue.includes(
          `/storage/v1/object/public/${STORAGE_BUCKET}/`,
        ) &&
        !roomImageValue.includes(
          `/storage/v1/object/sign/${STORAGE_BUCKET}/`,
        ) &&
        !roomImageValue.includes(
          `/storage/v1/object/authenticated/${STORAGE_BUCKET}/`,
        )
          ? roomImageValue
          : null;
      setRoomImage(directRoomImage);
      if (roomImageValue) {
        const requestRoomId = roomId;
        void resolveRoomImage(roomImageValue).then((url) => {
          if (mountedRef.current && requestRoomId === roomId) {
            setRoomImage(url);
          }
        });
      }

      const isRoomCreator = String(roomData.creator_id || "") === currentUserId;
      setIsMember(Boolean(membershipResult.data) || isRoomCreator);
      setIsRoomAdmin(
        isRoomCreator ||
          ["admin", "moderator", "owner"].includes(
            String((membershipResult.data as any)?.role || ""),
          ),
      );

      let publicParticipantTotal = Number.NaN;
      if (participantResult.error) {
        console.warn(
          "[1Go Room Chat] Unable to load the public participant total:",
          participantResult.error.message,
        );
      } else {
        publicParticipantTotal = Number(participantResult.data ?? Number.NaN);
      }
      if (Number.isFinite(publicParticipantTotal)) {
        publicParticipantTotal = Math.max(0, publicParticipantTotal);
        setParticipantCount(publicParticipantTotal);
      }

      const recentRows = (messagesResult.data || []) as Record<string, any>[];
      const rowsById = new Map<string, Record<string, any>>(
        recentRows.map((row) => [String(row.id), row]),
      );
      if (pinnedMessagesResult.error) {
        console.warn(
          "Pinned room messages could not be loaded separately:",
          pinnedMessagesResult.error.message,
        );
      } else {
        for (const row of (pinnedMessagesResult.data || []) as Record<
          string,
          any
        >[]) {
          rowsById.set(String(row.id), row);
        }
      }
      const rows = Array.from(rowsById.values()).sort((a, b) =>
        String(a.created_at || "").localeCompare(String(b.created_at || "")),
      );

      const senderIds = rows
        .map((row) => String(row.sender_id || ""))
        .filter(Boolean);

      const roomMemberIds = (roomMembersResult.data || [])
        .map((row: any) => String(row.user_id || ""))
        .filter(Boolean);

      const allProfileIds = [...new Set([...senderIds, ...roomMemberIds])];

      /*
       * Do not make profile retrieval a
       * blocker for displaying messages.
       */
      const fetchedMessages = rows
        .filter(
          (row) =>
            !realtimeDeletedMessageIdsRef.current.has(String(row.id || "")),
        )
        .map((row) => mapRow(row, currentUserId));
      const messagesById = new Map<string, ChatMessage>(
        fetchedMessages.map((message) => [message.id, message]),
      );
      // Prefer the latest Realtime version if an INSERT/UPDATE arrived while
      // the database query (or a later refresh) was still in progress.
      for (const [
        messageId,
        realtimeMessage,
      ] of realtimeMessageBufferRef.current) {
        if (!realtimeDeletedMessageIdsRef.current.has(messageId)) {
          messagesById.set(messageId, realtimeMessage);
        }
      }
      const basicMessages = Array.from(messagesById.values()).sort((a, b) =>
        a.createdAt.localeCompare(b.createdAt),
      );

      const visibleBasicMessages = resolveReplyReferences(basicMessages);
      setMessages(visibleBasicMessages);

      const messageIds = visibleBasicMessages
        .map((message) => message.id)
        .filter((id) => !id.startsWith("local-"));
      if (messageIds.length) {
        const [reactionResult, receiptResult] = await Promise.all([
          (supabase as any)
            .from("room_message_reactions")
            .select("message_id,user_id,reaction")
            .in("message_id", messageIds),
          (supabase as any)
            .from("room_message_receipts")
            .select("message_id,user_id,delivered_at,read_at")
            .in("message_id", messageIds),
        ]);
        if (!reactionResult.error) {
          const summary: Record<string, Record<string, number>> = {};
          const mine: Record<string, string[]> = {};
          for (const row of (reactionResult.data || []) as any[]) {
            const messageId = String(row.message_id || "");
            const emoji = String(row.reaction || "");
            if (!messageId || !emoji) continue;
            summary[messageId] ??= {};
            summary[messageId][emoji] = (summary[messageId][emoji] || 0) + 1;
            if (String(row.user_id) === currentUserId) {
              mine[messageId] ??= [];
              mine[messageId].push(emoji);
            }
          }
          const summaryForUi: Record<string, string[]> = {};
          Object.entries(summary).forEach(([messageId, counts]) => {
            summaryForUi[messageId] = Object.entries(counts).map(
              ([emoji, count]) => (count > 1 ? `${emoji} ${count}` : emoji),
            );
          });
          setMessageReactions(summaryForUi);
          setUserMessageReactions(mine);
        }
        if (!receiptResult.error) {
          const seen: Record<string, Set<string>> = {};
          const delivered: Record<string, Set<string>> = {};
          for (const row of (receiptResult.data || []) as any[]) {
            if (String(row.user_id) === currentUserId) continue;
            const messageId = String(row.message_id || "");
            if (!messageId) continue;
            if (row.delivered_at) {
              delivered[messageId] ??= new Set<string>();
              delivered[messageId].add(String(row.user_id));
            }
            if (row.read_at) {
              seen[messageId] ??= new Set<string>();
              seen[messageId].add(String(row.user_id));
            }
          }
          const readCounts: Record<string, number> = {};
          const deliveredCounts: Record<string, number> = {};
          Object.entries(seen).forEach(([messageId, users]) => {
            readCounts[messageId] = users.size;
          });
          Object.entries(delivered).forEach(([messageId, users]) => {
            deliveredCounts[messageId] = users.size;
          });
          setMessageReadBy(readCounts);
          setMessageDeliveredTo(deliveredCounts);
        }
        const receiptRows = visibleBasicMessages
          .filter(
            (message) =>
              message.senderId !== currentUserId && !message.isOptimistic,
          )
          .map((message) => ({
            room_id: roomId,
            message_id: message.id,
            user_id: currentUserId,
            delivered_at: new Date().toISOString(),
            read_at: null,
          }));
        if (receiptRows.length) {
          const { error: receiptWriteError } = await (supabase as any)
            .from("room_message_receipts")
            .upsert(receiptRows, {
              onConflict: "message_id,user_id",
              ignoreDuplicates: true,
            });
          if (receiptWriteError)
            console.warn(
              "Unable to save room delivery receipts:",
              receiptWriteError.message,
            );
        }
      }
      const latestCacheMessagesById = new Map<string, ChatMessage>(
        visibleBasicMessages.map((message) => [message.id, message]),
      );
      // Include any messages received while delivery receipts were being saved.
      for (const [
        messageId,
        realtimeMessage,
      ] of realtimeMessageBufferRef.current) {
        if (!realtimeDeletedMessageIdsRef.current.has(messageId)) {
          latestCacheMessagesById.set(messageId, realtimeMessage);
        }
      }
      const latestCacheMessages = resolveReplyReferences(
        Array.from(latestCacheMessagesById.values()).sort((a, b) =>
          a.createdAt.localeCompare(b.createdAt),
        ),
      );

      roomScreenCache.set(roomId, {
        room: roomData,
        roomName: getRoomName(roomData),
        roomDescription: getRoomDescription(roomData),
        participantCount: Number.isFinite(publicParticipantTotal)
          ? publicParticipantTotal
          : 0,
        isMember: Boolean(membershipResult.data),
        imageUrl: directRoomImage,
        messages: latestCacheMessages,
        savedAt: Date.now(),
      });

      /*
       * Profile names/avatars resolve
       * after the conversation is already
       * on screen.
       */
      void (async () => {
        await loadProfiles(allProfileIds);
        await hydrateProfileAvatars(allProfileIds);

        if (!mountedRef.current) {
          return;
        }

        // Hydrate the latest cache snapshot, not the older initial-query array;
        // otherwise a message received during profile loading could be lost.
        const existingCache = roomScreenCache.get(roomId);
        if (existingCache) {
          const cachedProfileMessages = existingCache.messages.map(
            (message) => {
              const profile = profileCacheRef.current[message.senderId];
              if (!profile) return message;
              return {
                ...message,
                senderName:
                  message.senderId === currentUserId
                    ? "You"
                    : getProfileName(profile),
                senderUsername:
                  message.senderId === currentUserId
                    ? null
                    : getProfileUsername(profile),
                senderAvatar: getProfileAvatar(profile),
              };
            },
          );
          roomScreenCache.set(roomId, {
            ...existingCache,
            messages: resolveReplyReferences(cachedProfileMessages),
            savedAt: Date.now(),
          });
        }

        setMessages((current) =>
          current.map((message) => {
            const profile = profileCacheRef.current[message.senderId];

            if (!profile) {
              return message;
            }

            return {
              ...message,
              senderName:
                message.senderId === currentUserId
                  ? "You"
                  : getProfileName(profile),
              senderUsername:
                message.senderId === currentUserId
                  ? null
                  : getProfileUsername(profile),
              senderAvatar: getProfileAvatar(profile),
            };
          }),
        );

        setMentionMembers(
          roomMemberIds
            .map((memberId) => {
              const profile = profileCacheRef.current[memberId];

              if (!profile) {
                return null;
              }

              const username = getProfileUsername(profile);

              if (!username) {
                return null;
              }

              return {
                userId: memberId,
                name: getProfileName(profile),
                username,
                avatar: getProfileAvatar(profile),
              };
            })
            .filter(Boolean) as MentionMember[],
        );
      })();

      /*
       * Images are also resolved after
       * the conversation is visible.
       */
      void hydrateImageMessages(basicMessages);
    },
    [
      hydrateImageMessages,
      hydrateProfileAvatars,
      loadProfiles,
      mapRow,
      resolveReplyReferences,
      resolveRoomImage,
      roomId,
    ],
  );

  /* ------------------------------------------------------------------------ */
  /* Realtime                                                                  */
  /* ------------------------------------------------------------------------ */

  const startRealtime = useCallback(() => {
    if (!roomId) {
      return;
    }

    if (channelRef.current) {
      supabase.removeChannel(channelRef.current);
    }

    for (const timeout of roomActivityTimeoutsRef.current.values()) {
      clearTimeout(timeout);
    }
    roomActivityTimeoutsRef.current.clear();
    roomActivityKindsRef.current.clear();
    setRoomActivityPresence({});

    const channel = supabase
      .channel(`room-chat-${roomId}`)
      .on("broadcast", { event: "room_activity" }, (event) => {
        const payload = (event?.payload || {}) as Record<string, any>;
        const senderId = String(payload.user_id || "");
        const activity = payload.activity as RoomActivityKind;
        const currentUserId = userIdRef.current;

        if (
          !senderId ||
          senderId === currentUserId ||
          (activity !== "typing" && activity !== "recording")
        ) {
          return;
        }

        if (payload.active === false) {
          if (roomActivityKindsRef.current.get(senderId) !== activity) {
            return;
          }
          const previousTimeout = roomActivityTimeoutsRef.current.get(senderId);
          if (previousTimeout) clearTimeout(previousTimeout);
          roomActivityTimeoutsRef.current.delete(senderId);
          roomActivityKindsRef.current.delete(senderId);
          setRoomActivityPresence((current) => {
            const existing = current[senderId];
            if (!existing || existing.activity !== activity) return current;
            const next = { ...current };
            delete next[senderId];
            return next;
          });
          return;
        }

        const previousTimeout = roomActivityTimeoutsRef.current.get(senderId);
        if (previousTimeout) clearTimeout(previousTimeout);
        roomActivityTimeoutsRef.current.delete(senderId);

        const receivedAt = Date.now();
        roomActivityKindsRef.current.set(senderId, activity);
        const suppliedName =
          typeof payload.display_name === "string" &&
          payload.display_name.trim()
            ? payload.display_name.trim()
            : "Someone";
        const cachedProfile = profileCacheRef.current[senderId];
        const displayName = cachedProfile
          ? getProfileName(cachedProfile)
          : suppliedName;

        setRoomActivityPresence((current) => ({
          ...current,
          [senderId]: {
            activity,
            displayName,
            updatedAt: receivedAt,
          },
        }));

        const timeout = setTimeout(
          () => {
            setRoomActivityPresence((current) => {
              const existing = current[senderId];
              if (!existing || existing.updatedAt !== receivedAt)
                return current;
              const next = { ...current };
              delete next[senderId];
              return next;
            });
            roomActivityTimeoutsRef.current.delete(senderId);
            if (roomActivityKindsRef.current.get(senderId) === activity) {
              roomActivityKindsRef.current.delete(senderId);
            }
          },
          activity === "recording" ? 6500 : 4500,
        );
        roomActivityTimeoutsRef.current.set(senderId, timeout);

        if (!cachedProfile) {
          void loadProfiles([senderId]).then(() => {
            const resolvedProfile = profileCacheRef.current[senderId];
            const resolvedName = resolvedProfile
              ? getProfileName(resolvedProfile)
              : suppliedName;
            setRoomActivityPresence((current) => {
              const existing = current[senderId];
              if (!existing || existing.updatedAt !== receivedAt) {
                return current;
              }
              return {
                ...current,
                [senderId]: {
                  ...existing,
                  displayName: resolvedName,
                },
              };
            });
          });
        }
      })
      .on(
        "postgres_changes",
        {
          event: "UPDATE",
          schema: "public",
          table: "rooms",
          filter: `id=eq.${roomId}`,
        },
        (payload) => {
          const updatedRoom = payload.new as Record<string, any>;
          roomRef.current = updatedRoom;
          setRoom(updatedRoom);
        },
      )
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "room_messages",
          filter: `room_id=eq.${roomId}`,
        },
        (payload) => {
          try {
            const currentUserId = userIdRef.current;
            if (!currentUserId) return;

            const row = payload.new as Record<string, any>;
            const messageId = String(row.id || "");
            if (
              !messageId ||
              row.deleted_at ||
              realtimeDeletedMessageIdsRef.current.has(messageId)
            ) {
              return;
            }

            // Render and cache the message immediately. Profile lookups,
            // avatar signing, media hydration and receipts run separately.
            const incoming = mapRow(row, currentUserId);
            realtimeMessageBufferRef.current.set(incoming.id, incoming);
            cacheRoomChatMessage(roomId, incoming);
            setMessages((current) => mergeRoomChatMessage(current, incoming));

            void (async () => {
              try {
                const senderId = incoming.senderId;
                await loadProfiles([senderId]);
                if (
                  !mountedRef.current ||
                  realtimeDeletedMessageIdsRef.current.has(incoming.id)
                ) {
                  return;
                }

                const latestMessage =
                  realtimeMessageBufferRef.current.get(incoming.id) || incoming;
                const profile = profileCacheRef.current[senderId];
                const profiledMessage: ChatMessage = {
                  ...latestMessage,
                  senderName:
                    senderId === currentUserId
                      ? "You"
                      : getProfileName(profile),
                  senderUsername:
                    senderId === currentUserId
                      ? null
                      : getProfileUsername(profile),
                  senderAvatar: getProfileAvatar(profile),
                };
                realtimeMessageBufferRef.current.set(
                  profiledMessage.id,
                  profiledMessage,
                );
                cacheRoomChatMessage(roomId, profiledMessage);
                setMessages((current) =>
                  current.map((message) =>
                    message.id === profiledMessage.id
                      ? {
                          ...message,
                          senderName: profiledMessage.senderName,
                          senderUsername: profiledMessage.senderUsername,
                          senderAvatar: profiledMessage.senderAvatar,
                        }
                      : message,
                  ),
                );

                void hydrateProfileAvatars([senderId]).then(() => {
                  if (
                    !mountedRef.current ||
                    realtimeDeletedMessageIdsRef.current.has(incoming.id)
                  ) {
                    return;
                  }
                  const latestMessageAfterAvatar =
                    realtimeMessageBufferRef.current.get(incoming.id) ||
                    profiledMessage;
                  const latestProfile = profileCacheRef.current[senderId];
                  const avatar = getProfileAvatar(latestProfile);
                  const withAvatar = {
                    ...latestMessageAfterAvatar,
                    senderAvatar: avatar,
                  };
                  realtimeMessageBufferRef.current.set(
                    withAvatar.id,
                    withAvatar,
                  );
                  cacheRoomChatMessage(roomId, withAvatar);
                  setMessages((current) =>
                    current.map((message) =>
                      message.id === withAvatar.id
                        ? { ...message, senderAvatar: avatar }
                        : message,
                    ),
                  );
                });
              } catch (profileError) {
                console.warn(
                  "Realtime sender profile hydration failed:",
                  profileError,
                );
              }
            })();

            if (incoming.senderId !== currentUserId && !incoming.isOptimistic) {
              void (supabase as any)
                .from("room_message_receipts")
                .upsert(
                  {
                    room_id: roomId,
                    message_id: incoming.id,
                    user_id: currentUserId,
                    delivered_at: new Date().toISOString(),
                    read_at: null,
                  },
                  { onConflict: "message_id,user_id", ignoreDuplicates: true },
                )
                .then((result: { error: { message: string } | null }) => {
                  if (result.error)
                    console.warn(
                      "Unable to mark room message as delivered:",
                      result.error.message,
                    );
                });
            }

            if (
              ["image", "video", "audio"].includes(incoming.messageType) ||
              incoming.attachmentKind === "document"
            ) {
              void hydrateImageMessages([incoming]);
            }

            if (isNearBottomRef.current) {
              setTimeout(() => {
                listRef.current?.scrollToEnd({ animated: true });
              }, 40);
            }
          } catch (error) {
            console.warn("Realtime message failed:", error);
          }
        },
      )
      .on(
        "postgres_changes",
        {
          event: "UPDATE",
          schema: "public",
          table: "room_messages",
          filter: `room_id=eq.${roomId}`,
        },
        (payload) => {
          try {
            const currentUserId = userIdRef.current;
            if (!currentUserId) return;

            const row = payload.new as Record<string, any>;
            const messageId = String(row.id || "");
            if (!messageId) return;

            if (row.deleted_at) {
              realtimeDeletedMessageIdsRef.current.add(messageId);
              realtimeMessageBufferRef.current.delete(messageId);
              removeCachedRoomChatMessage(roomId, messageId);
              setMessages((current) =>
                current.filter((message) => message.id !== messageId),
              );
              return;
            }

            const incoming = mapRow(row, currentUserId);
            realtimeMessageBufferRef.current.set(incoming.id, incoming);
            cacheRoomChatMessage(roomId, incoming);
            setMessages((current) => mergeRoomChatMessage(current, incoming));

            // Keep profile and media hydration off the immediate update path.
            void (async () => {
              try {
                await loadProfiles([incoming.senderId]);
                if (
                  !mountedRef.current ||
                  realtimeDeletedMessageIdsRef.current.has(incoming.id)
                ) {
                  return;
                }
                const latestMessage =
                  realtimeMessageBufferRef.current.get(incoming.id) || incoming;
                const profile = profileCacheRef.current[incoming.senderId];
                const profiledMessage: ChatMessage = {
                  ...latestMessage,
                  senderName:
                    incoming.senderId === currentUserId
                      ? "You"
                      : getProfileName(profile),
                  senderUsername:
                    incoming.senderId === currentUserId
                      ? null
                      : getProfileUsername(profile),
                  senderAvatar: getProfileAvatar(profile),
                };
                realtimeMessageBufferRef.current.set(
                  profiledMessage.id,
                  profiledMessage,
                );
                cacheRoomChatMessage(roomId, profiledMessage);
                setMessages((current) =>
                  current.map((message) =>
                    message.id === profiledMessage.id
                      ? {
                          ...message,
                          senderName: profiledMessage.senderName,
                          senderUsername: profiledMessage.senderUsername,
                          senderAvatar: profiledMessage.senderAvatar,
                        }
                      : message,
                  ),
                );
                void hydrateProfileAvatars([incoming.senderId]).then(() => {
                  if (
                    !mountedRef.current ||
                    realtimeDeletedMessageIdsRef.current.has(incoming.id)
                  ) {
                    return;
                  }
                  const latestMessageAfterAvatar =
                    realtimeMessageBufferRef.current.get(incoming.id) ||
                    profiledMessage;
                  const avatar = getProfileAvatar(
                    profileCacheRef.current[incoming.senderId],
                  );
                  const withAvatar = {
                    ...latestMessageAfterAvatar,
                    senderAvatar: avatar,
                  };
                  realtimeMessageBufferRef.current.set(
                    withAvatar.id,
                    withAvatar,
                  );
                  cacheRoomChatMessage(roomId, withAvatar);
                  setMessages((current) =>
                    current.map((message) =>
                      message.id === withAvatar.id
                        ? { ...message, senderAvatar: avatar }
                        : message,
                    ),
                  );
                });
              } catch (profileError) {
                console.warn(
                  "Realtime updated-message profile hydration failed:",
                  profileError,
                );
              }
            })();

            if (
              ["image", "video", "audio"].includes(incoming.messageType) ||
              incoming.attachmentKind === "document"
            ) {
              void hydrateImageMessages([incoming]);
            }
          } catch (error) {
            console.warn("Realtime message update failed:", error);
          }
        },
      )
      .on(
        "postgres_changes",
        {
          event: "DELETE",
          schema: "public",
          table: "room_messages",
          filter: `room_id=eq.${roomId}`,
        },
        (payload) => {
          const deletedId = String((payload.old as any)?.id || "");
          if (!deletedId) return;

          realtimeDeletedMessageIdsRef.current.add(deletedId);
          realtimeMessageBufferRef.current.delete(deletedId);
          removeCachedRoomChatMessage(roomId, deletedId);
          setMessages((current) =>
            current.filter((message) => message.id !== deletedId),
          );
        },
      )
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "room_call_requests",
          filter: `room_id=eq.${roomId}`,
        },
        async (payload) => {
          const row = payload.new as Record<string, any>;
          const requesterId = String(row.requester_id || "");
          const currentUserId = userIdRef.current;

          if (!requesterId || requesterId === currentUserId) {
            return;
          }

          const callType = row.call_type as "voice" | "phone" | "video";
          if (!callType) {
            return;
          }
          const currentRoom = roomRef.current;
          const callAllowed =
            callType === "video"
              ? currentRoom?.room_origin !== "general" &&
                currentRoom?.allow_video_calls === true
              : currentRoom?.allow_voice_calls === true;
          if (!callAllowed) return;

          await loadProfiles([requesterId]);
          const profile = profileCacheRef.current[requesterId];

          setIncomingCallRequest({
            id: String(row.id),
            requesterId,
            requesterName: getProfileName(profile),
            callType,
          });
        },
      )
      .on(
        "postgres_changes",
        {
          event: "UPDATE",
          schema: "public",
          table: "room_call_requests",
          filter: `room_id=eq.${roomId}`,
        },
        (payload) => {
          const row = payload.new as Record<string, any>;
          const currentUserId = userIdRef.current;

          if (String(row.requester_id || "") === currentUserId) {
            const status = String(row.status || "");
            const callType = String(row.call_type || "call");
            if (status === "accepted") {
              Alert.alert(
                "Call request accepted",
                `${callType} call request was accepted.`,
              );
            } else if (status === "declined") {
              Alert.alert(
                "Call request declined",
                `${callType} call request was declined.`,
              );
            }
          }

          if (row.status !== "pending") {
            setIncomingCallRequest((current) =>
              current && current.id === String(row.id) ? null : current,
            );
          }
        },
      )
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "room_message_reactions",
          filter: `room_id=eq.${roomId}`,
        },
        async () => {
          const currentUserId = userIdRef.current;
          const { data, error } = await (supabase as any)
            .from("room_message_reactions")
            .select("message_id,user_id,reaction")
            .eq("room_id", roomId);
          if (error) return;
          const summary: Record<string, Record<string, number>> = {};
          const mine: Record<string, string[]> = {};
          for (const row of (data || []) as any[]) {
            const messageId = String(row.message_id || "");
            const emoji = String(row.reaction || "");
            if (!messageId || !emoji) continue;
            summary[messageId] ??= {};
            summary[messageId][emoji] = (summary[messageId][emoji] || 0) + 1;
            if (String(row.user_id) === currentUserId) {
              mine[messageId] ??= [];
              mine[messageId].push(emoji);
            }
          }
          const summaryForUi: Record<string, string[]> = {};
          Object.entries(summary).forEach(([messageId, counts]) => {
            summaryForUi[messageId] = Object.entries(counts).map(
              ([emoji, count]) => (count > 1 ? `${emoji} ${count}` : emoji),
            );
          });
          setMessageReactions(summaryForUi);
          setUserMessageReactions(mine);
        },
      )
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "room_message_receipts",
          filter: `room_id=eq.${roomId}`,
        },
        async () => {
          const currentUserId = userIdRef.current;
          const { data, error } = await (supabase as any)
            .from("room_message_receipts")
            .select("message_id,user_id,delivered_at,read_at")
            .eq("room_id", roomId);
          if (error) return;
          const seen: Record<string, Set<string>> = {};
          const delivered: Record<string, Set<string>> = {};
          for (const row of (data || []) as any[]) {
            if (String(row.user_id) === currentUserId) continue;
            const messageId = String(row.message_id || "");
            if (!messageId) continue;
            if (row.delivered_at) {
              delivered[messageId] ??= new Set<string>();
              delivered[messageId].add(String(row.user_id));
            }
            if (row.read_at) {
              seen[messageId] ??= new Set<string>();
              seen[messageId].add(String(row.user_id));
            }
          }
          const counts: Record<string, number> = {};
          const deliveredCounts: Record<string, number> = {};
          Object.entries(seen).forEach(([messageId, users]) => {
            counts[messageId] = users.size;
          });
          Object.entries(delivered).forEach(([messageId, users]) => {
            deliveredCounts[messageId] = users.size;
          });
          setMessageReadBy(counts);
          setMessageDeliveredTo(deliveredCounts);
        },
      )
      .subscribe((status, error) => {
        if (status === "SUBSCRIBED") {
          console.info(
            `[1Go Room Chat] Realtime connected for room ${roomId}.`,
          );
          if (typingStopTimeoutRef.current) {
            broadcastRoomActivity("typing", true);
          }
          if (recordingPresenceHeartbeatRef.current) {
            broadcastRoomActivity("recording", true);
          }
          return;
        }
        if (
          status === "CHANNEL_ERROR" ||
          status === "TIMED_OUT" ||
          status === "CLOSED"
        ) {
          console.warn(
            `[1Go Room Chat] Realtime ${status.toLowerCase()} for room ${roomId}.`,
            error?.message || error || "No additional error details.",
          );
        }
      });

    channelRef.current = channel;
  }, [
    broadcastRoomActivity,
    hydrateImageMessages,
    hydrateProfileAvatars,
    loadProfiles,
    mapRow,
    roomId,
  ]);

  /* ------------------------------------------------------------------------ */
  /* Initialize                                                               */
  /* ------------------------------------------------------------------------ */

  useEffect(() => {
    mountedRef.current = true;

    const initialize = async () => {
      try {
        realtimeMessageBufferRef.current.clear();
        realtimeDeletedMessageIdsRef.current.clear();
        setLoading(true);

        setErrorMessage("");

        const currentUserId = await getCurrentUser();

        void loadTimeFormatPreference();
        userIdRef.current = currentUserId;
        void loadRoomActivities();

        try {
          const hiddenKey = `1go:hidden-room-messages:${currentUserId}:${roomId}`;
          const hiddenJson = await AsyncStorage.getItem(hiddenKey);
          const parsedHiddenIds = hiddenJson ? JSON.parse(hiddenJson) : [];
          setHiddenMessageIds(
            new Set(
              Array.isArray(parsedHiddenIds)
                ? parsedHiddenIds.filter(
                    (value: unknown): value is string =>
                      typeof value === "string",
                  )
                : [],
            ),
          );
        } catch (storageError) {
          console.warn(
            "Unable to load locally hidden room messages:",
            storageError,
          );
          setHiddenMessageIds(new Set());
        }

        startRealtime();

        await loadRoom(currentUserId);

        if (!mountedRef.current) {
          return;
        }

        setLoading(false);

        setTimeout(() => {
          listRef.current?.scrollToEnd({
            animated: false,
          });
        }, 80);
      } catch (error: any) {
        console.error("Room initialization failed:", error);

        if (mountedRef.current) {
          setErrorMessage(
            error?.message || "Unable to open this room right now.",
          );

          setLoading(false);
        }
      }
    };

    initialize();

    return () => {
      mountedRef.current = false;

      stopRoomTyping();
      stopRoomRecordingPresence();

      if (typingStopTimeoutRef.current) {
        clearTimeout(typingStopTimeoutRef.current);
        typingStopTimeoutRef.current = null;
      }
      if (recordingPresenceHeartbeatRef.current) {
        clearInterval(recordingPresenceHeartbeatRef.current);
        recordingPresenceHeartbeatRef.current = null;
      }
      for (const timeout of roomActivityTimeoutsRef.current.values()) {
        clearTimeout(timeout);
      }
      roomActivityTimeoutsRef.current.clear();
      roomActivityKindsRef.current.clear();

      if (channelRef.current) {
        supabase.removeChannel(channelRef.current);

        channelRef.current = null;
      }
    };
  }, [
    getCurrentUser,
    loadTimeFormatPreference,
    loadRoom,
    loadRoomActivities,
    startRealtime,
    stopRoomRecordingPresence,
    stopRoomTyping,
  ]);

  useFocusEffect(
    useCallback(() => {
      void loadTimeFormatPreference();
      if (!firstChatFocusRef.current) {
        firstChatFocusRef.current = true;
        return;
      }
      const currentUserId = userIdRef.current;
      if (!currentUserId) return;
      void loadRoom(currentUserId)
        .then(() => loadRoomActivities())
        .catch((error: any) => {
          console.warn(
            "[1Go Room Chat] Could not refresh room settings on return:",
            error?.message || error,
          );
        });
    }, [loadRoom, loadRoomActivities, loadTimeFormatPreference]),
  );

  // Keep the LIVE badge in sync with the same 5-minute / 1-minute activity
  // thresholds used in For You and Messages. Inactive or inaccessible rooms
  // safely remain unbadged instead of being labelled LIVE by default.
  useEffect(() => {
    let active = true;
    let requestVersion = 0;

    setIsRoomLive(false);

    const refreshLiveStatus = async () => {
      const currentVersion = ++requestVersion;
      const live = await roomMeetsLiveActivityCriteria(roomId);
      if (active && currentVersion === requestVersion) {
        setIsRoomLive(live);
      }
    };

    void refreshLiveStatus();
    const interval = setInterval(() => {
      void refreshLiveStatus();
    }, 30 * 1000);

    return () => {
      active = false;
      requestVersion += 1;
      clearInterval(interval);
    };
  }, [roomId]);

  useEffect(() => {
    initialScrollDoneRef.current = false;
    isNearBottomRef.current = true;
    setShowJumpToLatest(false);
    setShowMenu(false);
    setIsMember(null);
    setIsRoomAdmin(false);
  }, [roomId]);

  // Keep the warm cache current so returning to an active room shows its latest
  // messages immediately instead of briefly showing an older conversation.
  useEffect(() => {
    if (!room || String(room.id || "") !== roomId) {
      return;
    }

    const existingCache = roomScreenCache.get(roomId);
    if (!existingCache) {
      return;
    }

    roomScreenCache.set(roomId, {
      ...existingCache,
      room,
      roomName,
      roomDescription,
      participantCount,
      isMember: Boolean(isMember),
      imageUrl: roomImage,
      messages,
      savedAt: Date.now(),
    });
  }, [
    roomId,
    room,
    roomName,
    roomDescription,
    participantCount,
    isMember,
    messages,
  ]);

  /* ------------------------------------------------------------------------ */
  /* Android hardware back                                                    */
  /* ------------------------------------------------------------------------ */

  useEffect(() => {
    const subscription = BackHandler.addEventListener(
      "hardwareBackPress",
      () => {
        if (showCameraCapture) {
          if (videoRecording) {
            discardVideoRef.current = true;
            cameraRef.current?.stopRecording?.();
            setVideoRecording(false);
          }
          setShowCameraCapture(false);
          setCameraReady(false);
          return true;
        }

        if (showCameraPreview) {
          if (!uploadingImage) {
            setShowCameraPreview(false);

            setCameraPhoto(null);

            setCameraCaption("");
          }

          return true;
        }

        if (showEmojiPicker) {
          setShowEmojiPicker(false);

          return true;
        }

        if (showMenu) {
          setShowMenu(false);

          return true;
        }

        if (showSearch) {
          setShowSearch(false);

          setSearchQuery("");

          setSearchFeedback("");

          return true;
        }

        router.replace("/(app)/(tabs)/messages");

        return true;
      },
    );

    return () => {
      subscription.remove();
    };
  }, [
    router,
    showCameraPreview,
    showCameraCapture,
    videoRecording,
    showEmojiPicker,
    showMenu,
    showSearch,
    uploadingImage,
  ]);

  /* ------------------------------------------------------------------------ */
  /* Back                                                                      */
  /* ------------------------------------------------------------------------ */

  const goBackToMessages = useCallback(() => {
    router.replace("/(app)/(tabs)/messages");
  }, [router]);

  /* ------------------------------------------------------------------------ */
  /* Room navigation                                                          */
  /* ------------------------------------------------------------------------ */

  const openRoomInfo = useCallback(() => {
    router.push({
      pathname: "/(app)/room-info/[id]",
      params: {
        id: roomId,
      },
    } as any);
  }, [roomId, router]);

  const openParticipants = useCallback(() => {
    // Membership is required to open the participant directory. The destination
    // screen and Supabase RLS enforce the same rule as a second layer.
    if (!roomId || isMember !== true) return;
    router.push({
      pathname: "/(app)/room-participants/[id]",
      params: {
        id: roomId,
      },
    } as any);
  }, [isMember, roomId, router]);

  /* ------------------------------------------------------------------------ */
  /* Participant profile navigation                                           */
  /* ------------------------------------------------------------------------ */

  const handleParticipantAvatarPress = useCallback(
    (participantId: string) => {
      const profileId = String(participantId || "").trim();
      if (!profileId) return;

      router.push({
        pathname: "/(app)/profile/[id]",
        params: { id: profileId },
      } as any);
    },
    [router],
  );

  /* ------------------------------------------------------------------------ */
  /* Search                                                                    */
  /* ------------------------------------------------------------------------ */

  const searchMatches = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();

    if (!query) {
      return [];
    }

    return visibleMessages
      .map((message, index) => {
        const body = message.messageBody || "";

        const sender = message.senderName || "";

        if (
          body.toLowerCase().includes(query) ||
          sender.toLowerCase().includes(query)
        ) {
          return index;
        }

        return -1;
      })
      .filter((index) => index >= 0);
  }, [searchQuery, visibleMessages]);

  useEffect(() => {
    setSearchIndex(0);

    setSearchFeedback("");
  }, [searchQuery]);

  const jumpToSearchResult = useCallback(
    (index: number) => {
      if (index < 0 || index >= searchMatches.length) {
        return;
      }

      const message = visibleMessages[searchMatches[index]];
      if (!message) return;
      const timelineIndex = timelineItems.findIndex(
        (entry) => entry.kind === "message" && entry.message.id === message.id,
      );
      if (timelineIndex < 0) return;
      listRef.current?.scrollToIndex({
        index: timelineIndex,
        animated: true,
        viewPosition: 0.4,
      });
    },
    [searchMatches, timelineItems, visibleMessages],
  );

  const searchPrevious = useCallback(() => {
    if (!searchMatches.length) {
      setSearchFeedback("No results found.");
      return;
    }

    if (searchIndex <= 0) {
      setSearchFeedback("You are at the first result.");
      return;
    }

    const nextIndex = searchIndex - 1;

    setSearchIndex(nextIndex);

    setSearchFeedback("");

    jumpToSearchResult(nextIndex);
  }, [jumpToSearchResult, searchIndex, searchMatches.length]);

  const searchNext = useCallback(() => {
    if (!searchMatches.length) {
      setSearchFeedback("No results found.");
      return;
    }

    if (searchIndex >= searchMatches.length - 1) {
      setSearchFeedback("You are at the last result.");
      return;
    }

    const nextIndex = searchIndex + 1;

    setSearchIndex(nextIndex);

    setSearchFeedback("");

    jumpToSearchResult(nextIndex);
  }, [jumpToSearchResult, searchIndex, searchMatches.length]);

  /* ------------------------------------------------------------------------ */
  /* Message actions                                                          */
  /* ------------------------------------------------------------------------ */

  const handleMessageLongPress = useCallback((message: ChatMessage) => {
    setSelectedMessage(message);
  }, []);

  const closeMessageActions = useCallback(() => {
    setSelectedMessage(null);
  }, []);

  const startMessageEdit = useCallback(() => {
    const message = selectedMessage;
    const currentUserId = userIdRef.current;

    if (
      !message ||
      !currentUserId ||
      message.senderId !== currentUserId ||
      message.isOptimistic ||
      !["text", "image"].includes(message.messageType)
    ) {
      return;
    }

    setSelectedMessage(null);
    setReplyingTo(null);
    setEditingMessageId(message.id);
    setMessageText(message.messageBody ?? "");
  }, [selectedMessage]);

  const startMessageReply = useCallback(() => {
    const message = selectedMessage;

    if (!message) {
      return;
    }

    setSelectedMessage(null);
    setEditingMessageId(null);
    setReplyingTo({
      id: message.id,
      senderName: message.senderName || "You",
      messageBody:
        message.messageBody?.trim() ||
        (message.messageType === "image" ? "Photo" : "Message"),
      messageType: message.messageType,
    });
  }, [selectedMessage]);

  const reactToSelectedMessage = useCallback(
    async (reaction: string) => {
      const message = selectedMessage;
      const currentUserId = userIdRef.current;
      if (
        !message ||
        !currentUserId ||
        message.isOptimistic ||
        message.messageType === "admin_deleted"
      )
        return;

      setSelectedMessage(null);
      try {
        const { data: existing, error: lookupError } = await (supabase as any)
          .from("room_message_reactions")
          .select("id")
          .eq("message_id", message.id)
          .eq("user_id", currentUserId)
          .eq("reaction", reaction)
          .maybeSingle();
        if (lookupError) throw lookupError;
        if (existing?.id) {
          const { error } = await (supabase as any)
            .from("room_message_reactions")
            .delete()
            .eq("id", existing.id)
            .eq("user_id", currentUserId);
          if (error) throw error;
        } else {
          const { error } = await (supabase as any)
            .from("room_message_reactions")
            .insert({
              room_id: roomId,
              message_id: message.id,
              user_id: currentUserId,
              reaction,
            });
          if (error) throw error;
        }
        const { data: rows, error: reloadError } = await (supabase as any)
          .from("room_message_reactions")
          .select("message_id,user_id,reaction")
          .eq("room_id", roomId);
        if (reloadError) throw reloadError;
        const summary: Record<string, Record<string, number>> = {};
        const mine: Record<string, string[]> = {};
        for (const row of (rows || []) as any[]) {
          const messageId = String(row.message_id || "");
          const emoji = String(row.reaction || "");
          if (!messageId || !emoji) continue;
          summary[messageId] ??= {};
          summary[messageId][emoji] = (summary[messageId][emoji] || 0) + 1;
          if (String(row.user_id) === currentUserId) {
            mine[messageId] ??= [];
            mine[messageId].push(emoji);
          }
        }
        const summaryForUi: Record<string, string[]> = {};
        Object.entries(summary).forEach(([messageId, counts]) => {
          summaryForUi[messageId] = Object.entries(counts).map(
            ([emoji, count]) => (count > 1 ? `${emoji} ${count}` : emoji),
          );
        });
        setMessageReactions(summaryForUi);
        setUserMessageReactions(mine);
      } catch (error: any) {
        Alert.alert(
          "Reaction not saved",
          error?.message || "Please try again.",
        );
      }
    },
    [roomId, selectedMessage],
  );

  const copyMessage = useCallback(async () => {
    const message = selectedMessage;

    if (!message) {
      return;
    }

    setSelectedMessage(null);

    const textToCopy = message.messageBody?.trim();

    if (!textToCopy) {
      Alert.alert(
        "Nothing to copy",
        message.messageType === "image"
          ? "This photo has no caption to copy."
          : "This message has no text to copy.",
      );
      return;
    }

    try {
      await Clipboard.setStringAsync(textToCopy);
      Alert.alert("Copied", "Message copied to clipboard.");
    } catch (error: any) {
      Alert.alert(
        "Unable to copy",
        error?.message || "The message could not be copied.",
      );
    }
  }, [selectedMessage]);

  const deleteMessage = useCallback(() => {
    const message = selectedMessage;
    const currentUserId = userIdRef.current;

    const ownMessage = Boolean(
      message && currentUserId && message.senderId === currentUserId,
    );
    if (
      !message ||
      !currentUserId ||
      message.isOptimistic ||
      (!ownMessage && !isRoomAdmin) ||
      message.messageType === "admin_deleted"
    )
      return;

    setSelectedMessage(null);
    Alert.alert(
      ownMessage ? "Delete message?" : "Delete message for everyone?",
      ownMessage
        ? "This message will be removed from the room."
        : "The message will be replaced with a visible admin deletion notice for everyone.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: ownMessage ? "Delete" : "Delete as admin",
          style: "destructive",
          onPress: async () => {
            if (!ownMessage) {
              const { error } = await (supabase as any).rpc(
                "admin_delete_room_message",
                {
                  p_message_id: message.id,
                  p_reason: "Removed by a room admin",
                },
              );
              if (error)
                Alert.alert(
                  "Unable to delete message",
                  error.message || "Please try again.",
                );
              return;
            }
            const previousMessage = message;
            setMessages((current) =>
              current.filter((item) => item.id !== previousMessage.id),
            );
            const { error } = await supabase
              .from("room_messages")
              .update({ deleted_at: new Date().toISOString() })
              .eq("id", previousMessage.id)
              .eq("room_id", roomId)
              .eq("sender_id", currentUserId);
            if (error) {
              setMessages((current) =>
                [...current, previousMessage].sort((a, b) =>
                  a.createdAt.localeCompare(b.createdAt),
                ),
              );
              Alert.alert(
                "Unable to delete",
                error.message || "The message could not be deleted.",
              );
            }
          },
        },
      ],
    );
  }, [isRoomAdmin, roomId, selectedMessage]);

  const toggleSelectedMessagePin = useCallback(async () => {
    const message = selectedMessage;
    if (!message || !isRoomAdmin || message.isOptimistic) return;
    const nextPinned = !message.isPinned;
    setSelectedMessage(null);
    const { error } = await (supabase as any).rpc("set_room_message_pinned", {
      p_message_id: message.id,
      p_pinned: nextPinned,
    });
    if (error) {
      Alert.alert("Could not update pin", error.message || "Please try again.");
      return;
    }
    setMessages((current) =>
      current.map((item) =>
        item.id === message.id ? { ...item, isPinned: nextPinned } : item,
      ),
    );
  }, [isRoomAdmin, selectedMessage]);

  const reportSelectedMessage = useCallback(() => {
    const message = selectedMessage;
    if (!message || message.isOptimistic) return;
    setSelectedMessage(null);
    Alert.alert(
      "Report message",
      "Choose why you are reporting this message.",
      [
        {
          text: "Spam",
          onPress: () => void submitMessageReport(message, "spam"),
        },
        {
          text: "Harassment",
          onPress: () => void submitMessageReport(message, "harassment"),
        },
        {
          text: "Scam or harmful link",
          onPress: () => void submitMessageReport(message, "scam_or_link"),
        },
        {
          text: "Other",
          onPress: () => void submitMessageReport(message, "other"),
        },
        { text: "Cancel", style: "cancel" },
      ],
    );
  }, [selectedMessage]);

  const submitMessageReport = useCallback(
    async (message: ChatMessage, reason: string) => {
      const { error } = await (supabase as any).rpc("report_room_content", {
        p_room_id: roomId,
        p_message_id: message.id,
        p_reported_user_id: message.senderId,
        p_reason: reason,
        p_details: null,
      });
      if (error)
        Alert.alert("Report not sent", error.message || "Please try again.");
      else
        Alert.alert(
          "Report submitted",
          "The room moderation team can review this report.",
        );
    },
    [roomId],
  );

  const deleteMessageForMe = useCallback(async () => {
    const message = selectedMessage;
    const currentUserId = userIdRef.current;
    if (!message || !currentUserId || message.isOptimistic) return;

    setSelectedMessage(null);
    const nextHiddenIds = new Set(hiddenMessageIds);
    nextHiddenIds.add(message.id);
    setHiddenMessageIds(nextHiddenIds);

    try {
      const hiddenKey = `1go:hidden-room-messages:${currentUserId}:${roomId}`;
      await AsyncStorage.setItem(hiddenKey, JSON.stringify([...nextHiddenIds]));
    } catch (error: any) {
      setHiddenMessageIds((current) => {
        const restored = new Set(current);
        restored.delete(message.id);
        return restored;
      });
      Alert.alert(
        "Could not hide message",
        error?.message || "The message could not be hidden on this device.",
      );
    }
  }, [hiddenMessageIds, roomId, selectedMessage]);

  const forwardMessage = useCallback(() => {
    const message = selectedMessage;

    if (!message) {
      return;
    }

    setSelectedMessage(null);

    const payload = encodeURIComponent(
      JSON.stringify({
        id: message.id,
        roomId: message.roomId,
        messageType: message.messageType,
        messageBody: message.messageBody,
        mediaPath: message.mediaPath,
      }),
    );

    router.push({
      pathname: "/(app)/(tabs)/messages",
      params: {
        tab: "all",
        forward: payload,
      },
    });
  }, [router, selectedMessage]);

  const startAudioRecording = useCallback(async () => {
    if (roomRef.current?.allow_voice_messages === false) {
      Alert.alert(
        "Voice messages disabled",
        "The room admin has disabled voice messages.",
      );
      return;
    }
    if (!canSendRoomMessages) {
      Alert.alert(
        "Messaging restricted",
        "Only room admins can send messages in this room.",
      );
      return;
    }
    try {
      const permission = await AudioModule.requestRecordingPermissionsAsync();

      if (!permission.granted) {
        Alert.alert(
          "Microphone permission",
          "Microphone access is required to record a voice message.",
        );
        return;
      }

      await setAudioModeAsync({
        playsInSilentMode: true,
        allowsRecording: true,
      });

      await audioRecorder.prepareToRecordAsync();
      audioRecorder.record();

      recordingStartedAtRef.current = Date.now();
      setRecordingSeconds(0);
      setRecording(true);
      stopRoomTyping();
      broadcastRoomActivity("recording", true);
      if (recordingPresenceHeartbeatRef.current) {
        clearInterval(recordingPresenceHeartbeatRef.current);
      }
      recordingPresenceHeartbeatRef.current = setInterval(() => {
        broadcastRoomActivity("recording", true);
      }, 2500);
    } catch (error: any) {
      stopRoomRecordingPresence();
      setRecording(false);
      Alert.alert(
        "Unable to record",
        error?.message || "Audio recording could not be started.",
      );
    }
  }, [
    audioRecorder,
    broadcastRoomActivity,
    canSendRoomMessages,
    stopRoomRecordingPresence,
    stopRoomTyping,
  ]);

  const stopAudioRecording = useCallback(async () => {
    const optimisticId = `local-audio-${Date.now()}-${Math.random()
      .toString(36)
      .slice(2, 8)}`;

    try {
      await audioRecorder.stop();
      stopRoomRecordingPresence();

      const uri = audioRecorder.uri;
      const duration = Math.max(
        1,
        recordingStartedAtRef.current
          ? Math.floor((Date.now() - recordingStartedAtRef.current) / 1000)
          : recordingSeconds,
      );

      setRecording(false);
      recordingStartedAtRef.current = null;
      setRecordingSeconds(0);

      if (!uri) {
        throw new Error("The recording file could not be found.");
      }

      const currentUserId = userIdRef.current;

      if (!currentUserId || !roomId || !canSendRoomMessages) {
        return;
      }
      if (roomRef.current?.allow_voice_messages === false) {
        Alert.alert(
          "Voice messages disabled",
          "The room admin disabled voice messages before this recording was sent.",
        );
        return;
      }

      const replyContext = replyingTo;

      const localAudio: ChatMessage = {
        id: optimisticId,
        roomId,
        senderId: currentUserId,
        senderName: "You",
        senderUsername: null,
        senderAvatar: null,
        messageType: "audio",
        messageBody: null,
        mediaPath: uri,
        mediaUrl: uri,
        createdAt: new Date().toISOString(),
        isOptimistic: true,
        audioDuration: duration,
        mentions: [],
        replyToId: replyContext?.id || null,
        replyTo: replyContext || null,
      };

      cacheRoomChatMessage(roomId, localAudio);
      setMessages((current) => [...current, localAudio]);

      setTimeout(() => {
        listRef.current?.scrollToEnd({ animated: true });
      }, 30);

      /*
       * Read the real native recording file before uploading it.
       */
      const localFile = new File(uri);
      const fileSize = localFile.size;

      if (!fileSize || fileSize < 1000) {
        throw new Error(
          `The recorded audio file could not be read correctly. File size: ${
            fileSize || 0
          } bytes.`,
        );
      }

      const arrayBuffer = await localFile.arrayBuffer();

      if (arrayBuffer.byteLength < 1000) {
        throw new Error(
          `The recorded audio data is invalid. ArrayBuffer size: ${arrayBuffer.byteLength} bytes.`,
        );
      }

      /*
       * Store audio under the same room-media bucket used by images.
       */
      const fileName = `${Date.now()}-${Math.random()
        .toString(36)
        .slice(2, 9)}.m4a`;
      const storagePath = `${roomId}/${currentUserId}/${fileName}`;

      setMessages((current) =>
        current.map((message) =>
          message.id === optimisticId
            ? {
                ...message,
                mediaPath: storagePath,
              }
            : message,
        ),
      );

      const { error: uploadError } = await supabase.storage
        .from(STORAGE_BUCKET)
        .upload(storagePath, arrayBuffer, {
          contentType: "audio/mp4",
          cacheControl: "3600",
          upsert: false,
        });

      if (uploadError) {
        throw uploadError;
      }

      /*
       * Persist the audio message in room_messages.
       * The reply reference is kept inside the existing message_body
       * metadata so no extra reply column is required at this stage.
       */
      const messageBody = replyContext?.id
        ? encodeMessageBody("", {
            replyToId: replyContext.id,
            mentions: [],
          })
        : null;

      const { data, error } = await supabase
        .from("room_messages")
        .insert({
          room_id: roomId,
          sender_id: currentUserId,
          message_type: "audio",
          message_body: messageBody,
          media_url: storagePath,
          audio_duration_ms: duration * 1000,
          audio_mime_type: "audio/mp4",
        })
        .select("*")
        .single();

      if (error) {
        await supabase.storage.from(STORAGE_BUCKET).remove([storagePath]);
        throw error;
      }

      if (!data) {
        throw new Error("The audio message was not saved.");
      }

      const authoritative = mapRow(data as Record<string, any>, currentUserId);

      setMessages((current) =>
        current.map((message) =>
          message.id === optimisticId
            ? {
                ...authoritative,
                mediaPath: storagePath,
                mediaUrl: uri,
                audioDuration: duration,
                replyTo: replyContext || null,
                isOptimistic: false,
              }
            : message,
        ),
      );

      setReplyingTo(null);

      /*
       * Get a signed URL for the persisted audio in the background.
       */
      const { data: signedData, error: signedError } = await supabase.storage
        .from(STORAGE_BUCKET)
        .createSignedUrl(storagePath, SIGNED_URL_SECONDS);

      if (!signedError && signedData?.signedUrl && mountedRef.current) {
        setMessages((current) =>
          current.map((message) =>
            message.id === optimisticId || message.mediaPath === storagePath
              ? {
                  ...message,
                  mediaUrl: signedData.signedUrl,
                }
              : message,
          ),
        );
      }
    } catch (error: any) {
      stopRoomRecordingPresence();
      setMessages((current) =>
        current.filter((message) => message.id !== optimisticId),
      );

      setRecording(false);
      recordingStartedAtRef.current = null;
      setRecordingSeconds(0);

      Alert.alert(
        "Audio not sent",
        error?.message ||
          "Something went wrong while sending the audio message.",
      );
    }
  }, [
    audioRecorder,
    canSendRoomMessages,
    mapRow,
    recordingSeconds,
    stopRoomRecordingPresence,
    replyingTo,
    roomId,
  ]);

  const selectMention = useCallback(
    (member: MentionMember) => {
      const atIndex = messageText.lastIndexOf("@");

      if (atIndex < 0) {
        return;
      }

      const nextText = `${messageText.slice(0, atIndex)}@${member.username} `;
      setMessageText(nextText);
    },
    [messageText],
  );

  const requestCall = useCallback(
    async (type: "voice" | "phone" | "video") => {
      const currentUserId = userIdRef.current;

      if (!currentUserId || !roomId || !isMember) {
        return;
      }
      const currentRoom = roomRef.current || room;
      const allowed =
        type === "video"
          ? currentRoom?.room_origin !== "general" &&
            currentRoom?.allow_video_calls === true
          : currentRoom?.allow_voice_calls === true;
      if (!allowed) {
        Alert.alert(
          "Call unavailable",
          type === "video"
            ? "Video calls are disabled in this room."
            : "Voice calls are disabled in this room.",
        );
        setCallRequestVisible(false);
        return;
      }

      const { error } = await supabase.from("room_call_requests").insert({
        room_id: roomId,
        requester_id: currentUserId,
        call_type: type,
        status: "pending",
      });

      if (error) {
        Alert.alert(
          "Call request failed",
          error.message || "The call request could not be sent.",
        );
        return;
      }

      setCallRequestVisible(false);
      const label =
        type === "voice" ? "Voice" : type === "video" ? "Video" : "Phone";
      Alert.alert("Call requested", `${label} call request sent to the room.`);
    },
    [isMember, room, roomId],
  );

  const respondToCallRequest = useCallback(
    async (status: "accepted" | "declined") => {
      if (!incomingCallRequest || !roomId) {
        return;
      }

      const currentUserId = userIdRef.current;

      if (!currentUserId) {
        return;
      }
      const currentRoom = roomRef.current || room;
      const callAllowed =
        incomingCallRequest.callType === "video"
          ? currentRoom?.room_origin !== "general" &&
            currentRoom?.allow_video_calls === true
          : currentRoom?.allow_voice_calls === true;
      if (status === "accepted" && !callAllowed) {
        setIncomingCallRequest(null);
        Alert.alert(
          "Call unavailable",
          "This room's call setting has been turned off.",
        );
        return;
      }

      const { error } = await supabase
        .from("room_call_requests")
        .update({
          status,
          responder_id: currentUserId,
          responded_at: new Date().toISOString(),
        })
        .eq("id", incomingCallRequest.id)
        .eq("room_id", roomId);

      if (error) {
        Alert.alert(
          "Call request",
          error.message || "Unable to respond to this call request.",
        );
        return;
      }

      setIncomingCallRequest(null);

      if (status === "accepted") {
        Alert.alert(
          "Call accepted",
          "The room call request was accepted. The live voice/video connection still needs the calling transport to be connected.",
        );
      }
    },
    [incomingCallRequest, room, roomId],
  );

  const exportChat = useCallback(async () => {
    const content = visibleMessages
      .map((message) => {
        const body =
          message.messageBody ||
          (message.messageType === "image"
            ? "[Photo]"
            : message.messageType === "audio"
              ? `[Voice message ${message.audioDuration || 0}s]`
              : "[Message]");
        return `[${getDateSeparatorLabel(message.createdAt)} ${formatTime(message.createdAt, timeFormat)}] ${message.senderName}${message.senderUsername ? ` (@${message.senderUsername})` : ""}: ${body}`;
      })
      .join("\n");

    try {
      await Share.share({
        title: `${roomName} chat`,
        message: `${roomName}\n\n${content}`.trim(),
      });
    } catch (error: any) {
      Alert.alert(
        "Unable to export chat",
        error?.message || "The chat could not be exported.",
      );
    }
  }, [roomName, timeFormat, visibleMessages]);

  const playChat = useCallback(() => {
    if (!visibleMessages.length) {
      return;
    }

    setShowMenu(false);
    setPlayIndex(0);
    setShowPlayChat(true);

    if (playTimerRef.current) {
      clearInterval(playTimerRef.current);
    }

    playTimerRef.current = setInterval(() => {
      setPlayIndex((current) => {
        if (current >= visibleMessages.length - 1) {
          if (playTimerRef.current) {
            clearInterval(playTimerRef.current);
            playTimerRef.current = null;
          }
          return current;
        }
        return current + 1;
      });
    }, 1800);
  }, [visibleMessages]);

  /* ------------------------------------------------------------------------ */
  /* Text messages                                                            */
  /* ------------------------------------------------------------------------ */

  const sendText = useCallback(
    async (explicitText?: string) => {
      const text = (explicitText ?? messageText).trim();

      const currentUserId = userIdRef.current;

      if (!text || !currentUserId || !roomId || !canSendRoomMessages) {
        if (text && room?.admins_only_messaging && !isRoomAdmin) {
          Alert.alert(
            "Messaging restricted",
            "Only room admins can send messages in this room.",
          );
        }
        return;
      }
      if (!roomLinksAllowed && containsRoomLink(text)) {
        Alert.alert(
          "Links are disabled",
          "This room does not allow links in messages.",
        );
        return;
      }

      stopRoomTyping();

      if (editingMessageId) {
        const targetId = editingMessageId;
        const targetMessage = messages.find(
          (message) => message.id === targetId,
        );
        const mentions = getMentionsForText(text, mentionMembers);

        setMessageText("");
        setEditingMessageId(null);

        try {
          const { data, error } = await supabase
            .from("room_messages")
            .update({
              message_body: encodeMessageBody(text, {
                replyToId: targetMessage?.replyToId || null,
                mentions,
              }),
            })
            .eq("id", targetId)
            .eq("room_id", roomId)
            .eq("sender_id", currentUserId)
            .select("*")
            .single();

          if (error) {
            throw error;
          }

          if (!data) {
            return;
          }

          const authoritative = mapRow(
            data as Record<string, any>,
            currentUserId,
          );

          setMessages((current) =>
            current.map((message) =>
              message.id === targetId
                ? {
                    ...authoritative,
                    replyTo: message.replyTo || authoritative.replyTo || null,
                    replyToId:
                      message.replyToId || authoritative.replyToId || null,
                    mentions,
                  }
                : message,
            ),
          );
        } catch (error: any) {
          setEditingMessageId(targetId);
          setMessageText(text);

          Alert.alert(
            "Message not updated",
            error?.message || "Something went wrong while editing the message.",
          );
        }

        return;
      }

      const replyContext = replyingTo;
      const mentions = getMentionsForText(text, mentionMembers);

      setMessageText("");

      setReplyingTo(null);

      setShowEmojiPicker(false);

      const optimisticId = `local-${Date.now()}-${Math.random()
        .toString(36)
        .slice(2, 8)}`;

      const optimistic: ChatMessage = {
        id: optimisticId,

        roomId,

        senderId: currentUserId,

        senderName: "You",

        senderUsername: null,

        senderAvatar: null,

        messageType: "text",

        messageBody: text,

        mediaPath: null,

        mentions,

        replyToId: replyContext?.id || null,

        mediaUrl: null,

        createdAt: new Date().toISOString(),

        isOptimistic: true,

        replyTo: replyContext,
      };

      cacheRoomChatMessage(roomId, optimistic);
      setMessages((current) => [...current, optimistic]);

      setTimeout(() => {
        listRef.current?.scrollToEnd({
          animated: true,
        });
      }, 30);

      try {
        const { data, error } = await supabase
          .from("room_messages")
          .insert({
            room_id: roomId,
            sender_id: currentUserId,
            message_type: "text",
            message_body: encodeMessageBody(text, {
              replyToId: replyContext?.id || null,
              mentions,
            }),
          })
          .select("*")
          .single();

        if (error) {
          throw error;
        }

        if (!data) {
          return;
        }

        const authoritative = mapRow(
          data as Record<string, any>,
          currentUserId,
        );

        setMessages((current) =>
          current.map((message) =>
            message.id === optimisticId
              ? {
                  ...authoritative,
                  replyTo: message.replyTo || null,
                }
              : message,
          ),
        );
      } catch (error: any) {
        setMessages((current) =>
          current.filter((message) => message.id !== optimisticId),
        );

        if (error?.code === "PGRST116") {
          const { data: spamEvent } = await (supabase as any)
            .from("room_spam_events")
            .select("action,occurrence")
            .eq("room_id", roomId)
            .eq("user_id", currentUserId)
            .order("created_at", { ascending: false })
            .limit(1)
            .maybeSingle();
          if (spamEvent?.action === "removed") {
            setIsMember(false);
            Alert.alert(
              "Removed from room",
              "Repeated identical messages were blocked, and you have been removed from this room. The room and its messages remain available to other participants.",
            );
            router.replace({
              pathname: "/(app)/room-info/[id]",
              params: { id: roomId },
            } as any);
          } else {
            Alert.alert(
              "Duplicate message blocked",
              `This repeated message was flagged as spam. Warning ${spamEvent?.occurrence ?? 1}. Continued repeated messages can result in removal from this room.`,
            );
          }
        } else {
          Alert.alert(
            "Message not sent",
            error?.message || "Something went wrong while sending the message.",
          );
        }
      }
    },
    [
      canSendRoomMessages,
      editingMessageId,
      isRoomAdmin,
      mapRow,
      room,
      roomLinksAllowed,
      messageText,
      mentionMembers,
      messages,
      replyingTo,
      roomId,
      router,
      stopRoomTyping,
    ],
  );

  /* ------------------------------------------------------------------------ */
  /* Camera                                                                    */
  /* ------------------------------------------------------------------------ */

  const openCamera = useCallback(async () => {
    if (roomRef.current?.allow_photos === false) {
      Alert.alert(
        "Photos disabled",
        "The room admin has disabled photo sharing.",
      );
      return;
    }
    try {
      const permission = await requestCameraPermission();

      if (!permission.granted) {
        Alert.alert(
          "Camera permission required",
          "1Go needs camera permission to take a photo.",
        );
        return;
      }

      setCameraCaptureMode("picture");
      setCameraFacing("back");
      setCameraReady(false);
      setShowCameraCapture(true);
    } catch (error: any) {
      Alert.alert(
        "Camera error",
        error?.message || "Unable to open the camera.",
      );
    }
  }, [requestCameraPermission]);

  const openVideoCamera = useCallback(async () => {
    if (roomRef.current?.allow_videos === false) {
      Alert.alert(
        "Videos disabled",
        "The room admin has disabled video sharing.",
      );
      return;
    }
    try {
      const cameraPermission = await requestCameraPermission();
      const microphonePermission = await requestMicrophonePermission();

      if (!cameraPermission.granted) {
        Alert.alert(
          "Camera permission required",
          "1Go needs camera permission to record video.",
        );
        return;
      }

      if (!microphonePermission.granted) {
        Alert.alert(
          "Microphone permission required",
          "1Go needs microphone access to record video with sound.",
        );
        return;
      }

      setCameraCaptureMode("video");
      setCameraFacing("back");
      setCameraReady(false);
      setShowCameraCapture(true);
    } catch (error: any) {
      Alert.alert(
        "Camera error",
        error?.message || "Unable to open the video camera.",
      );
    }
  }, [requestCameraPermission, requestMicrophonePermission]);

  const closeCameraCapture = useCallback(() => {
    if (videoRecording) {
      discardVideoRef.current = true;
      cameraRef.current?.stopRecording?.();
      setVideoRecording(false);
    }
    setShowCameraCapture(false);
    setCameraReady(false);
  }, [videoRecording]);

  const capturePhotoFromCamera = useCallback(async () => {
    if (roomRef.current?.allow_photos === false) {
      Alert.alert(
        "Photos disabled",
        "The room admin has disabled photo sharing.",
      );
      closeCameraCapture();
      return;
    }
    try {
      if (!cameraRef.current || !cameraReady) {
        return;
      }

      const result = await cameraRef.current.takePictureAsync({ quality: 1 });

      if (!result?.uri) {
        return;
      }

      setCameraPhoto({
        uri: result.uri,
        width: result.width || 1080,
        height: result.height || 1440,
        mimeType: "image/jpeg",
      });
      setCameraCaption("");
      setShowCameraCapture(false);
      setShowCameraPreview(true);
      setCameraReady(false);
    } catch (error: any) {
      Alert.alert(
        "Camera error",
        error?.message || "Unable to capture the photo.",
      );
    }
  }, [cameraReady, closeCameraCapture]);

  const sendVideo = useCallback(
    async (
      uri: string,
      durationSeconds: number,
      sourceMimeType?: string | null,
    ) => {
      const currentUserId = userIdRef.current;

      if (!currentUserId || !roomId || !canSendRoomMessages) {
        return;
      }
      if (roomRef.current?.allow_videos === false) {
        Alert.alert(
          "Videos disabled",
          "The room admin has disabled video sharing.",
        );
        return;
      }

      const optimisticId = `local-video-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const optimistic: ChatMessage = {
        id: optimisticId,
        roomId,
        senderId: currentUserId,
        senderName: "You",
        senderUsername: null,
        senderAvatar: null,
        messageType: "video",
        messageBody: null,
        mediaPath: uri,
        mediaUrl: uri,
        createdAt: new Date().toISOString(),
        isOptimistic: true,
        mentions: [],
        videoDuration: durationSeconds,
      };

      cacheRoomChatMessage(roomId, optimistic);
      setMessages((current) => [...current, optimistic]);

      setTimeout(() => {
        listRef.current?.scrollToEnd({ animated: true });
      }, 30);

      try {
        setVideoSending(true);
        const localFile = new File(uri);
        const fileSize = localFile.size;

        if (!fileSize || fileSize < 1000) {
          throw new Error("The recorded video could not be read correctly.");
        }

        const arrayBuffer = await localFile.arrayBuffer();

        if (arrayBuffer.byteLength < 1000) {
          throw new Error("The recorded video data is invalid.");
        }

        const normalizedVideoMime = String(sourceMimeType || "").toLowerCase();
        const isQuickTime =
          normalizedVideoMime.includes("quicktime") || /\.mov$/i.test(uri);
        const isWebM =
          normalizedVideoMime.includes("webm") || /\.webm$/i.test(uri);
        const extension = isQuickTime ? "mov" : isWebM ? "webm" : "mp4";
        const contentType = isQuickTime
          ? "video/quicktime"
          : isWebM
            ? "video/webm"
            : "video/mp4";
        const fileName = `${Date.now()}-${Math.random().toString(36).slice(2, 9)}.${extension}`;
        const storagePath = `${roomId}/${currentUserId}/${fileName}`;

        setMessages((current) =>
          current.map((message) =>
            message.id === optimisticId
              ? { ...message, mediaPath: storagePath }
              : message,
          ),
        );

        const { error: uploadError } = await supabase.storage
          .from(STORAGE_BUCKET)
          .upload(storagePath, arrayBuffer, {
            contentType,
            cacheControl: "3600",
            upsert: false,
          });

        if (uploadError) {
          throw uploadError;
        }

        const { data, error } = await supabase
          .from("room_messages")
          .insert({
            room_id: roomId,
            sender_id: currentUserId,
            message_type: "video",
            message_body: null,
            media_url: storagePath,
          })
          .select("*")
          .single();

        if (error) {
          await supabase.storage.from(STORAGE_BUCKET).remove([storagePath]);
          throw error;
        }

        if (!data) {
          return;
        }

        const authoritative = mapRow(
          data as Record<string, any>,
          currentUserId,
        );

        setMessages((current) =>
          current.map((message) =>
            message.id === optimisticId
              ? {
                  ...authoritative,
                  mediaPath: storagePath,
                  mediaUrl: uri,
                  isOptimistic: false,
                }
              : message,
          ),
        );

        const signedUrl = await createMediaUrl(storagePath, false);

        if (signedUrl && mountedRef.current) {
          setMessages((current) =>
            current.map((message) =>
              message.id === optimisticId
                ? { ...message, mediaUrl: signedUrl }
                : message,
            ),
          );
        }
      } catch (error: any) {
        setMessages((current) =>
          current.filter((message) => message.id !== optimisticId),
        );
        Alert.alert(
          "Video not sent",
          error?.message || "Something went wrong while sending the video.",
        );
      } finally {
        setVideoSending(false);
      }
    },
    [canSendRoomMessages, createMediaUrl, mapRow, roomId],
  );

  const toggleVideoRecording = useCallback(async () => {
    if (roomRef.current?.allow_videos === false) {
      if (videoRecording) {
        discardVideoRef.current = true;
        cameraRef.current?.stopRecording?.();
        setVideoRecording(false);
      }
      Alert.alert(
        "Videos disabled",
        "The room admin has disabled video sharing.",
      );
      closeCameraCapture();
      return;
    }
    if (!cameraRef.current || !cameraReady || videoSending) {
      return;
    }

    if (videoRecording) {
      cameraRef.current.stopRecording();
      return;
    }

    try {
      discardVideoRef.current = false;
      videoStartedAtRef.current = Date.now();
      setVideoRecording(true);

      const result = await cameraRef.current.recordAsync({ maxDuration: 60 });
      const duration = Math.max(
        1,
        videoStartedAtRef.current
          ? Math.floor((Date.now() - videoStartedAtRef.current) / 1000)
          : 1,
      );

      setVideoRecording(false);
      videoStartedAtRef.current = null;

      if (!result?.uri || discardVideoRef.current) {
        discardVideoRef.current = false;
        return;
      }

      setShowCameraCapture(false);
      setCameraReady(false);
      await sendVideo(result.uri, duration);
    } catch (error: any) {
      setVideoRecording(false);
      videoStartedAtRef.current = null;
      Alert.alert(
        "Video recording",
        error?.message || "Unable to record video.",
      );
    }
  }, [
    cameraReady,
    closeCameraCapture,
    sendVideo,
    videoRecording,
    videoSending,
  ]);

  /* ------------------------------------------------------------------------ */
  /* Send photo                                                                */
  /* ------------------------------------------------------------------------ */

  const sendPhoto = useCallback(async () => {
    const currentUserId = userIdRef.current;

    if (!cameraPhoto || !currentUserId || !roomId || !canSendRoomMessages) {
      return;
    }
    if (roomRef.current?.allow_photos === false) {
      Alert.alert(
        "Photos disabled",
        "The room admin has disabled photo sharing.",
      );
      setCameraPhoto(null);
      setShowCameraPreview(false);
      return;
    }

    const photo = cameraPhoto;

    const caption = cameraCaption.trim() || null;
    if (caption && !roomLinksAllowed && containsRoomLink(caption)) {
      Alert.alert(
        "Links are disabled",
        "This room does not allow links in messages.",
      );
      return;
    }

    const optimisticId = `local-image-${Date.now()}-${Math.random()
      .toString(36)
      .slice(2, 7)}`;

    /*
     * Show the local camera image immediately.
     * We do not wait for Supabase.
     */
    const optimistic: ChatMessage = {
      id: optimisticId,

      roomId,

      senderId: currentUserId,

      senderName: "You",

      senderUsername: null,

      senderAvatar: null,

      messageType: "image",

      messageBody: caption,

      mediaPath: null,

      mediaUrl: photo.uri,

      createdAt: new Date().toISOString(),

      isOptimistic: true,

      imageWidth: photo.width,

      imageHeight: photo.height,
    };

    cacheRoomChatMessage(roomId, optimistic);
    setMessages((current) => [...current, optimistic]);

    setShowCameraPreview(false);

    setCameraPhoto(null);

    setCameraCaption("");

    setTimeout(() => {
      listRef.current?.scrollToEnd({
        animated: true,
      });
    }, 40);

    try {
      setUploadingImage(true);

      /*
       * ----------------------------------------------------------
       * Read actual camera file.
       * ----------------------------------------------------------
       */
      // Apply the same Create Post image optimizer once, immediately before
      // upload. The original local URI remains in the optimistic preview.
      const optimizedPhoto = await optimizeRoomChatImageForUpload(
        photo.uri,
        photo.mimeType || "image/jpeg",
        photo.width,
        photo.height,
      );
      const localFile = new File(optimizedPhoto.uri);

      const fileSize = localFile.size;

      if (!fileSize || fileSize < 1000) {
        throw new Error(
          `The captured image could not be read correctly. File size: ${
            fileSize || 0
          } bytes.`,
        );
      }

      const arrayBuffer = await localFile.arrayBuffer();

      if (arrayBuffer.byteLength < 1000) {
        throw new Error(
          `The captured image data is invalid. ArrayBuffer size: ${arrayBuffer.byteLength} bytes.`,
        );
      }

      /*
       * ----------------------------------------------------------
       * Create Storage path.
       * ----------------------------------------------------------
       */
      const extension = imageExtension(optimizedPhoto.mimeType);

      const fileName = `${Date.now()}-${Math.random()
        .toString(36)
        .slice(2, 9)}.${extension}`;

      const storagePath = `${roomId}/${currentUserId}/${fileName}`;

      /*
       * Keep local image visible while upload happens,
       * but now attach the Storage path to the optimistic
       * message so Realtime can deduplicate it later.
       */
      setMessages((current) =>
        current.map((message) =>
          message.id === optimisticId
            ? {
                ...message,
                mediaPath: storagePath,
              }
            : message,
        ),
      );

      /*
       * ----------------------------------------------------------
       * Upload actual binary.
       * ----------------------------------------------------------
       */
      const { error: uploadError } = await supabase.storage
        .from(STORAGE_BUCKET)
        .upload(storagePath, arrayBuffer, {
          contentType: optimizedPhoto.mimeType || "image/jpeg",

          cacheControl: "3600",

          upsert: false,
        });

      if (uploadError) {
        throw uploadError;
      }

      /*
       * ----------------------------------------------------------
       * Save room_messages.
       * ----------------------------------------------------------
       */
      const { data, error } = await supabase
        .from("room_messages")
        .insert({
          room_id: roomId,

          sender_id: currentUserId,

          message_type: "image",

          message_body: caption,

          media_url: storagePath,
        })
        .select("*")
        .single();

      if (error) {
        await supabase.storage.from(STORAGE_BUCKET).remove([storagePath]);

        throw error;
      }

      if (!data) {
        return;
      }

      const authoritative = mapRow(data as Record<string, any>, currentUserId);

      /*
       * Keep the local camera URI.
       *
       * A signed URL is obtained below
       * without blocking the visible image.
       */
      setMessages((current) =>
        current.map((message) =>
          message.id === optimisticId
            ? {
                ...authoritative,

                mediaPath: storagePath,

                mediaUrl: photo.uri,

                imageWidth: photo.width,

                imageHeight: photo.height,

                isOptimistic: false,
              }
            : message,
        ),
      );

      /*
       * Signed URL happens in the background.
       */
      const signedUrl = await createMediaUrl(storagePath);

      if (signedUrl && mountedRef.current) {
        setMessages((current) =>
          current.map((message) =>
            message.id === optimisticId
              ? {
                  ...message,
                  mediaUrl: signedUrl,
                }
              : message,
          ),
        );
      }
    } catch (error: any) {
      setMessages((current) =>
        current.filter((message) => message.id !== optimisticId),
      );

      console.error("PHOTO SEND ERROR:", error);

      Alert.alert(
        "Photo not sent",
        error?.message || "Something went wrong while sending the photo.",
      );
    } finally {
      setUploadingImage(false);
    }
  }, [
    cameraCaption,
    cameraPhoto,
    createMediaUrl,
    canSendRoomMessages,
    mapRow,
    roomId,
    roomLinksAllowed,
  ]);

  /* ------------------------------------------------------------------------ */
  /* Room chat attachments                                                     */
  /* ------------------------------------------------------------------------ */

  const pickRoomGalleryMedia = useCallback(async () => {
    setShowAttachmentSheet(false);
    const allowPhotos = roomRef.current?.allow_photos !== false;
    const allowVideos = roomRef.current?.allow_videos !== false;
    if (!allowPhotos && !allowVideos) return;
    try {
      const permission =
        await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!permission.granted) {
        Alert.alert(
          "Photos permission",
          "Allow 1Go to access your library to attach media.",
        );
        return;
      }
      const mediaTypes =
        allowPhotos && allowVideos
          ? ["images", "videos"]
          : allowPhotos
            ? ["images"]
            : ["videos"];
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: mediaTypes as any,
        // Let the picker return the source image; our optimizer performs one
        // controlled 88% image-compression pass before upload.
        quality: 1,
        // Match Create Post: iOS picker videos are exported as H.264 720p.
        // Expo Image Picker does not provide this export compression on Android.
        ...(Platform.OS === "ios" && allowVideos
          ? {
              videoExportPreset: ImagePicker.VideoExportPreset.H264_1280x720,
            }
          : {}),
        allowsEditing: false,
        selectionLimit: 1,
      });
      if (result.canceled || !result.assets?.[0]) return;
      const asset = result.assets[0];
      const isVideo =
        asset.type === "video" ||
        String(asset.mimeType || "").startsWith("video/");
      if (isVideo) {
        if (roomRef.current?.allow_videos === false) {
          Alert.alert(
            "Videos disabled",
            "The room admin has disabled video sharing.",
          );
          return;
        }
        await sendVideo(
          asset.uri,
          Math.max(1, Math.round(Number(asset.duration || 1000) / 1000)),
          asset.mimeType || "video/mp4",
        );
        return;
      }
      if (roomRef.current?.allow_photos === false) {
        Alert.alert(
          "Photos disabled",
          "The room admin has disabled photo sharing.",
        );
        return;
      }
      setCameraPhoto({
        uri: asset.uri,
        width: Number(asset.width || 1080),
        height: Number(asset.height || 1080),
        mimeType: asset.mimeType || "image/jpeg",
      });
      setCameraCaption("");
      setShowCameraPreview(true);
    } catch (error: any) {
      Alert.alert(
        "Media unavailable",
        error?.message || "Unable to choose media.",
      );
    }
  }, [sendVideo]);

  const sendRoomDocument = useCallback(async () => {
    setShowAttachmentSheet(false);
    if (roomRef.current?.allow_documents === false) {
      Alert.alert(
        "Documents disabled",
        "The room admin has disabled document sharing.",
      );
      return;
    }
    const currentUserId = userIdRef.current;
    if (!currentUserId || !roomId || !canSendRoomMessages) return;
    try {
      const result = await DocumentPicker.getDocumentAsync({
        copyToCacheDirectory: true,
        multiple: false,
      });
      if (result.canceled || !result.assets?.[0]) return;
      const picked = result.assets[0];
      if (roomRef.current?.allow_documents === false) {
        Alert.alert(
          "Documents disabled",
          "The room admin has disabled document sharing.",
        );
        return;
      }
      if (!canSendRoomMessages) return;
      setAttachmentSending(true);
      const localFile = new File(picked.uri);
      const size = Number(picked.size ?? localFile.size ?? 0);
      const arrayBuffer = await localFile.arrayBuffer();
      if (!arrayBuffer.byteLength)
        throw new Error("The selected file is empty or could not be read.");
      const originalName = picked.name || `document-${Date.now()}`;
      const mimeType = getRoomAttachmentMimeType(originalName, picked.mimeType);
      const safeName = safeRoomAttachmentName(originalName, mimeType);
      const storagePath = `${roomId}/${currentUserId}/files/${Date.now()}-${safeName}`;
      const { error: uploadError } = await supabase.storage
        .from(STORAGE_BUCKET)
        .upload(storagePath, arrayBuffer, {
          contentType: mimeType,
          cacheControl: "3600",
          upsert: false,
        });
      if (uploadError) throw uploadError;
      const { data, error } = await (supabase as any)
        .from("room_messages")
        .insert({
          room_id: roomId,
          sender_id: currentUserId,
          message_type: "text",
          message_body: originalName,
          media_url: storagePath,
          attachment_kind: "document",
          attachment_metadata: { name: originalName, mimeType, size },
        })
        .select("*")
        .single();
      if (error || !data) {
        await supabase.storage.from(STORAGE_BUCKET).remove([storagePath]);
        throw error || new Error("The document message was not saved.");
      }
      const mapped = mapRow(data as Record<string, any>, currentUserId);
      setMessages((current) =>
        current.some((item) => item.id === mapped.id)
          ? current
          : [...current, mapped],
      );
      const signedUrl = await createMediaUrl(storagePath, false);
      if (signedUrl && mountedRef.current) {
        setMessages((current) =>
          current.map((item) =>
            item.id === mapped.id ? { ...item, mediaUrl: signedUrl } : item,
          ),
        );
      }
      requestAnimationFrame(() =>
        listRef.current?.scrollToEnd({ animated: true }),
      );
      setReplyingTo(null);
    } catch (error: any) {
      Alert.alert("Document not sent", error?.message || "Please try again.");
    } finally {
      setAttachmentSending(false);
    }
  }, [canSendRoomMessages, createMediaUrl, mapRow, roomId]);

  const sendRoomLocation = useCallback(async () => {
    setShowAttachmentSheet(false);
    if (roomRef.current?.allow_locations === false) {
      Alert.alert(
        "Location sharing disabled",
        "The room admin has disabled location sharing.",
      );
      return;
    }
    const currentUserId = userIdRef.current;
    if (!currentUserId || !roomId || !canSendRoomMessages) return;
    setAttachmentSending(true);
    try {
      const permission = await Location.requestForegroundPermissionsAsync();
      if (permission.status !== "granted") {
        Alert.alert(
          "Location permission",
          "Allow location access to share your current location.",
        );
        return;
      }
      const position = await Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.Balanced,
      });
      const { latitude, longitude } = position.coords;
      if (roomRef.current?.allow_locations === false) {
        Alert.alert(
          "Location sharing disabled",
          "The room admin has disabled location sharing.",
        );
        return;
      }
      if (!canSendRoomMessages) return;
      const url = createRoomMapsUrl(latitude, longitude);
      if (!url) throw new Error("The current location could not be prepared.");
      const { data, error } = await (supabase as any)
        .from("room_messages")
        .insert({
          room_id: roomId,
          sender_id: currentUserId,
          message_type: "text",
          message_body: "Shared location",
          attachment_kind: "location",
          attachment_metadata: {
            latitude,
            longitude,
            url,
            label: "Current location",
          },
        })
        .select("*")
        .single();
      if (error || !data)
        throw error || new Error("The location message was not saved.");
      const mapped = mapRow(data as Record<string, any>, currentUserId);
      setMessages((current) =>
        current.some((item) => item.id === mapped.id)
          ? current
          : [...current, mapped],
      );
      requestAnimationFrame(() =>
        listRef.current?.scrollToEnd({ animated: true }),
      );
      setReplyingTo(null);
    } catch (error: any) {
      Alert.alert("Location not sent", error?.message || "Please try again.");
    } finally {
      setAttachmentSending(false);
    }
  }, [canSendRoomMessages, mapRow, roomId]);

  const openRoomAttachmentLocation = useCallback(async (item: ChatMessage) => {
    const metadata = item.attachmentMetadata || {};
    const url =
      createRoomMapsUrl(metadata.latitude, metadata.longitude) ||
      (typeof metadata.url === "string" ? metadata.url : "");
    if (!url) {
      Alert.alert(
        "Location unavailable",
        "This shared location does not contain valid coordinates.",
      );
      return;
    }
    try {
      const latitude = Number(metadata.latitude);
      const longitude = Number(metadata.longitude);
      if (
        Platform.OS === "android" &&
        Number.isFinite(latitude) &&
        Number.isFinite(longitude)
      ) {
        try {
          await Linking.openURL(
            `geo:${latitude},${longitude}?q=${latitude},${longitude}(Shared%20location)`,
          );
          return;
        } catch {
          // Continue to the browser URL when no Android map app handles geo:.
        }
      }
      await Linking.openURL(url);
    } catch (error: any) {
      Alert.alert(
        "Could not open location",
        error?.message || "Install a maps app or browser and try again.",
      );
    }
  }, []);

  const openRoomAttachmentDocument = useCallback(
    async (item: ChatMessage) => {
      const name = String(
        item.attachmentMetadata?.name || item.messageBody || "shared-file",
      );
      const mimeType = getRoomAttachmentMimeType(
        name,
        item.attachmentMetadata?.mimeType,
      );
      try {
        const signedUrl = await createMediaUrl(
          item.mediaPath || item.mediaUrl,
          false,
        );
        if (!signedUrl)
          throw new Error(
            "The file link could not be prepared. Please try again.",
          );
        const baseDirectory =
          FileSystem.cacheDirectory || FileSystem.documentDirectory;
        if (!baseDirectory)
          throw new Error(
            "This device does not provide a writable file location.",
          );
        const safeName = safeRoomAttachmentName(name, mimeType);
        const destination = `${baseDirectory}${baseDirectory.endsWith("/") ? "" : "/"}${Date.now()}-${safeName}`;
        const downloaded = await FileSystem.downloadAsync(
          signedUrl,
          destination,
        );
        if (!downloaded?.uri)
          throw new Error("The attachment could not be downloaded.");
        if (Platform.OS === "android") {
          try {
            const contentUri = await FileSystem.getContentUriAsync(
              downloaded.uri,
            );
            await IntentLauncher.startActivityAsync(
              "android.intent.action.VIEW",
              {
                data: contentUri,
                flags: 1,
                type: mimeType,
              },
            );
            return;
          } catch (intentError) {
            console.warn(
              "No direct document viewer opened; falling back to share sheet:",
              intentError,
            );
          }
        }
        if (await Sharing.isAvailableAsync()) {
          await Sharing.shareAsync(downloaded.uri, {
            mimeType,
            dialogTitle: `Open or share ${safeName}`,
          });
          return;
        }
        throw new Error(
          "No compatible app could open this file. Install a viewer and try again.",
        );
      } catch (error: any) {
        Alert.alert(
          "Unable to open attachment",
          error?.message || "Check your connection and try again.",
        );
      }
    },
    [createMediaUrl],
  );

  /* ------------------------------------------------------------------------ */
  /* Image dimensions                                                         */
  /* ------------------------------------------------------------------------ */

  const handleImageSize = useCallback(
    (messageId: string, width: number, height: number) => {
      if (!width || !height) {
        return;
      }

      setMessages((current) =>
        current.map((message) =>
          message.id === messageId
            ? {
                ...message,
                imageWidth: width,
                imageHeight: height,
              }
            : message,
        ),
      );
    },
    [],
  );

  /* ------------------------------------------------------------------------ */
  /* Full image viewer                                                        */
  /* ------------------------------------------------------------------------ */

  const openImage = useCallback((message: ChatMessage) => {
    if (!message.mediaUrl) {
      return;
    }

    setViewerUrl(message.mediaUrl);
  }, []);

  /* ------------------------------------------------------------------------ */
  /* Join room                                                                */
  /* ------------------------------------------------------------------------ */

  const joinRoom = useCallback(async () => {
    const currentUserId = userIdRef.current;

    if (!currentUserId || !roomId) {
      return;
    }

    try {
      setSending(true);

      const { error } = await supabase.from("room_members").insert({
        room_id: roomId,
        user_id: currentUserId,
      });

      if (error) {
        throw error;
      }

      setIsMember(true);

      setParticipantCount((value) => value + 1);

      await loadRoom(currentUserId);

      setTimeout(() => {
        listRef.current?.scrollToEnd({
          animated: false,
        });
      }, 100);
    } catch (error: any) {
      Alert.alert(
        "Unable to join room",
        error?.message || "Something went wrong while joining this room.",
      );
    } finally {
      setSending(false);
    }
  }, [loadRoom, roomId]);

  /* ------------------------------------------------------------------------ */
  /* Leave room                                                               */
  /* ------------------------------------------------------------------------ */

  const leaveRoom = useCallback(() => {
    if (isMember !== true) return;
    setShowMenu(false);
    setLeaveRoomError("");
    setLeaveRoomModalMode("confirm");
  }, [isMember]);

  const confirmLeaveRoom = useCallback(async () => {
    const currentUserId = userIdRef.current;
    if (!currentUserId || !roomId || leaveRoomBusy) return;

    setLeaveRoomBusy(true);
    try {
      const { error } = await supabase.rpc("leave_room", {
        p_room_id: roomId,
      });
      if (error) throw error;

      setIsMember(false);
      setParticipantCount((value) => Math.max(0, value - 1));
      roomScreenCache.delete(roomId);
      setLeaveRoomModalMode(null);

      if (channelRef.current) {
        void supabase.removeChannel(channelRef.current);
        channelRef.current = null;
      }

      router.replace({
        pathname: "/(app)/room-info/[id]",
        params: { id: roomId },
      });
    } catch (error: any) {
      setLeaveRoomError(
        error?.message || "Something went wrong while leaving this room.",
      );
      setLeaveRoomModalMode("error");
    } finally {
      setLeaveRoomBusy(false);
    }
  }, [leaveRoomBusy, roomId, router]);

  const startMessageReplyFromGesture = useCallback((message: ChatMessage) => {
    setEditingMessageId(null);
    setReplyingTo({
      id: message.id,
      senderName: message.senderName || "You",
      messageBody:
        message.messageBody?.trim() ||
        (message.messageType === "image"
          ? "Photo"
          : message.messageType === "audio"
            ? "Voice message"
            : "Message"),
      messageType: message.messageType,
    });
  }, []);

  /* ------------------------------------------------------------------------ */
  /* Render message                                                           */
  /* ------------------------------------------------------------------------ */

  const renderMessage = useCallback(
    ({ item, index }: { item: ChatMessage; index: number }) => {
      const own = item.senderId === userIdRef.current;

      return (
        <MessageBubble
          item={item}
          isOwn={own}
          colors={colors}
          screenWidth={screenWidth}
          timeFormat={timeFormat}
          onAvatarPress={handleParticipantAvatarPress}
          onImagePress={openImage}
          onImageSize={handleImageSize}
          onDocumentPress={openRoomAttachmentDocument}
          onLocationPress={openRoomAttachmentLocation}
          onLongPress={handleMessageLongPress}
          onSwipeReply={startMessageReplyFromGesture}
          reactions={messageReactions[item.id] || []}
          readByCount={messageReadBy[item.id] || 0}
          deliveredToCount={messageDeliveredTo[item.id] || 0}
          highlighted={highlightedMessageId === item.id}
          dateLabel={
            index === 0 ||
            getDateSeparatorLabel(
              visibleMessages[index - 1]?.createdAt || "",
            ) !== getDateSeparatorLabel(item.createdAt)
              ? getDateSeparatorLabel(item.createdAt)
              : undefined
          }
        />
      );
    },
    [
      colors,
      timeFormat,
      handleImageSize,
      openRoomAttachmentDocument,
      openRoomAttachmentLocation,
      handleParticipantAvatarPress,
      handleMessageLongPress,
      messageReactions,
      messageDeliveredTo,
      messageReadBy,
      visibleMessages,
      openImage,
      screenWidth,
      startMessageReplyFromGesture,
      highlightedMessageId,
    ],
  );

  const renderTimelineItem = useCallback(
    ({ item }: { item: RoomTimelineItem; index: number }) => {
      if (item.kind === "message") {
        const messageIndex = visibleMessages.findIndex(
          (message) => message.id === item.message.id,
        );
        return renderMessage({
          item: item.message,
          index: Math.max(0, messageIndex),
        });
      }
      if (item.kind === "poll") {
        return (
          <RoomPollCard
            poll={item.poll}
            colors={colors}
            userId={userIdRef.current}
            isAdmin={isRoomAdmin}
            disabled={activitySaving}
            onVote={(poll, option) => void voteInChat(poll, option)}
            onClose={(poll) => closePollInChat(poll)}
          />
        );
      }
      return (
        <RoomEventCard
          event={item.event}
          colors={colors}
          disabled={activitySaving}
          onRsvp={(event, response) =>
            void respondToEventInChat(event, response)
          }
        />
      );
    },
    [
      activitySaving,
      closePollInChat,
      colors,
      isRoomAdmin,
      renderMessage,
      respondToEventInChat,
      visibleMessages,
      voteInChat,
    ],
  );

  const messageViewabilityConfig = useRef({
    itemVisiblePercentThreshold: 35,
  }).current;

  const handleViewableMessagesChanged = useRef(
    ({ viewableItems }: { viewableItems: any[] }) => {
      const visibleMessageEntries = viewableItems
        .map((entry) => entry?.item as RoomTimelineItem | undefined)
        .filter(
          (item): item is Extract<RoomTimelineItem, { kind: "message" }> =>
            Boolean(item && item.kind === "message"),
        );
      const first = visibleMessageEntries[0]?.message;

      if (!first) {
        return;
      }

      const currentUserId = userIdRef.current;
      const readableMessages = visibleMessageEntries
        .map((entry) => entry.message)
        .filter((message): message is ChatMessage =>
          Boolean(
            currentUserId &&
            message.senderId !== currentUserId &&
            !message.isOptimistic &&
            !message.id.startsWith("local-"),
          ),
        );
      if (readableMessages.length && currentUserId) {
        void (supabase as any)
          .from("room_message_receipts")
          .upsert(
            readableMessages.map((message) => ({
              room_id: message.roomId,
              message_id: message.id,
              user_id: currentUserId,
              delivered_at: new Date().toISOString(),
              read_at: new Date().toISOString(),
            })),
            { onConflict: "message_id,user_id" },
          )
          .then((result: { error: { message: string } | null }) => {
            if (result.error)
              console.warn(
                "Unable to save room read receipts:",
                result.error.message,
              );
          });
      }

      setFloatingDateLabel(getDateSeparatorLabel(first.createdAt));
    },
  ).current;

  const handleMessagesScroll = useCallback(
    (event: any) => {
      const { contentOffset, contentSize, layoutMeasurement } =
        event.nativeEvent;
      const distanceFromBottom =
        contentSize.height - (contentOffset.y + layoutMeasurement.height);
      const nearBottom = distanceFromBottom <= 90;

      isNearBottomRef.current = nearBottom;
      setShowJumpToLatest(!nearBottom && visibleMessages.length > 0);
      setShowFloatingDate(true);

      if (floatingDateTimeoutRef.current) {
        clearTimeout(floatingDateTimeoutRef.current);
      }

      floatingDateTimeoutRef.current = setTimeout(() => {
        setShowFloatingDate(false);
      }, 1000);
    },
    [visibleMessages.length],
  );

  const jumpToLatest = useCallback(() => {
    isNearBottomRef.current = true;
    setShowJumpToLatest(false);
    listRef.current?.scrollToEnd({ animated: true });
  }, []);

  /* ------------------------------------------------------------------------ */
  /* Header                                                                    */
  /* ------------------------------------------------------------------------ */

  const recordingParticipants = Object.values(roomActivityPresence).filter(
    (entry) => entry.activity === "recording",
  );
  const typingParticipants = Object.values(roomActivityPresence).filter(
    (entry) => entry.activity === "typing",
  );
  const roomActivityKind: RoomActivityKind | null =
    recordingParticipants.length > 0
      ? "recording"
      : typingParticipants.length > 0
        ? "typing"
        : null;
  const activeRoomParticipants =
    roomActivityKind === "recording"
      ? recordingParticipants
      : typingParticipants;
  const activeRoomNames = activeRoomParticipants.map(
    (entry) => entry.displayName || "Someone",
  );
  const roomActivityLabel =
    roomActivityKind && activeRoomNames.length === 1
      ? roomActivityKind === "recording"
        ? `${activeRoomNames[0]} is recording audio…`
        : `${activeRoomNames[0]} is typing…`
      : roomActivityKind && activeRoomNames.length === 2
        ? roomActivityKind === "recording"
          ? `${activeRoomNames[0]} and ${activeRoomNames[1]} are recording audio…`
          : `${activeRoomNames[0]} and ${activeRoomNames[1]} are typing…`
        : roomActivityKind && activeRoomNames.length > 2
          ? roomActivityKind === "recording"
            ? `${activeRoomNames.length} people are recording audio…`
            : `${activeRoomNames.length} people are typing…`
          : null;

  const header = (
    <View
      style={[
        styles.header,
        {
          backgroundColor: colors.background,
          borderBottomColor: colors.border,
        },
      ]}
    >
      <TouchableOpacity
        activeOpacity={0.75}
        onPress={goBackToMessages}
        style={styles.headerButton}
      >
        <Ionicons name="chevron-back" size={24} color={colors.textPrimary} />
      </TouchableOpacity>

      <TouchableOpacity
        activeOpacity={0.8}
        onPress={openRoomInfo}
        style={styles.roomIdentity}
      >
        {roomImage ? (
          <Image
            source={{
              uri: roomImage,
              cache: "force-cache",
            }}
            style={styles.roomHeaderImage}
            resizeMode="cover"
            onError={() => setRoomImage(null)}
          />
        ) : (
          <View
            style={[
              styles.roomHeaderIcon,
              { backgroundColor: colors.disabledBackground },
            ]}
          >
            <Ionicons
              name="people-outline"
              size={22}
              color={colors.textSecondary}
            />
          </View>
        )}

        <View style={styles.roomHeaderText}>
          <View style={styles.roomTitleRow}>
            <Text
              numberOfLines={1}
              style={[
                styles.roomTitle,
                {
                  color: colors.textPrimary,
                },
              ]}
            >
              {roomName}
            </Text>

            {isRoomLive ? (
              <View
                style={styles.livePill}
                accessibilityLabel="Room is live now"
              >
                <View style={styles.liveDot} />
                <Text style={styles.liveText}>LIVE</Text>
              </View>
            ) : null}
          </View>

          {roomActivityLabel && roomActivityKind ? (
            <View style={styles.roomActivityRow}>
              <Ionicons
                name={
                  roomActivityKind === "recording"
                    ? "mic-outline"
                    : "ellipsis-horizontal"
                }
                size={13}
                color={
                  roomActivityKind === "recording"
                    ? colors.warning
                    : colors.primary
                }
                style={styles.roomActivityIcon}
              />
              <Text
                numberOfLines={1}
                style={[
                  styles.participantText,
                  styles.roomActivityText,
                  {
                    color:
                      roomActivityKind === "recording"
                        ? colors.warning
                        : colors.primary,
                  },
                ]}
              >
                {roomActivityLabel}
              </Text>
            </View>
          ) : (
            <Text
              numberOfLines={1}
              style={[
                styles.participantText,
                {
                  color: colors.textSecondary,
                },
              ]}
            >
              {participantCount} {participantCount === 1 ? "person" : "people"}
            </Text>
          )}
        </View>
      </TouchableOpacity>

      {isMember === true ? (
        <TouchableOpacity
          activeOpacity={0.75}
          accessibilityRole="button"
          accessibilityLabel="View room participants"
          onPress={openParticipants}
          style={styles.headerButton}
        >
          <Ionicons
            name="people-outline"
            size={22}
            color={colors.textPrimary}
          />
        </TouchableOpacity>
      ) : null}

      {isMember === true ? (
        <TouchableOpacity
          activeOpacity={0.75}
          accessibilityRole="button"
          accessibilityLabel="Room options"
          onPress={() => {
            if (isMember === true) setShowMenu(true);
          }}
          style={styles.headerButton}
        >
          <Ionicons
            name="ellipsis-horizontal"
            size={22}
            color={colors.textPrimary}
          />
        </TouchableOpacity>
      ) : null}
    </View>
  );

  /* ------------------------------------------------------------------------ */
  /* Inline search bar                                                        */
  /* ------------------------------------------------------------------------ */

  const searchBar = showSearch ? (
    <View
      style={[
        styles.inlineSearchBar,
        {
          backgroundColor: colors.surface,
          borderBottomColor: colors.border,
        },
      ]}
    >
      <TouchableOpacity
        activeOpacity={0.75}
        onPress={() => {
          setShowSearch(false);

          setSearchQuery("");

          setSearchFeedback("");
        }}
        style={styles.searchBackButton}
      >
        <Ionicons name="chevron-back" size={22} color={colors.textPrimary} />
      </TouchableOpacity>

      <View
        style={[
          styles.inlineSearchInputWrap,
          {
            backgroundColor: colors.background,
            borderColor: colors.inputBorder,
          },
        ]}
      >
        <Ionicons
          name="search-outline"
          size={18}
          color={colors.textSecondary}
        />

        <TextInput
          value={searchQuery}
          onChangeText={setSearchQuery}
          autoFocus
          placeholder="Search messages"
          placeholderTextColor={colors.textSecondary}
          style={[
            styles.inlineSearchInput,
            {
              color: colors.textPrimary,
            },
          ]}
        />

        {searchQuery.length > 0 ? (
          <Text
            style={[
              styles.searchPosition,
              {
                color: colors.textSecondary,
              },
            ]}
          >
            {searchMatches.length
              ? `${searchIndex + 1}/${searchMatches.length}`
              : "0/0"}
          </Text>
        ) : null}
      </View>

      <TouchableOpacity
        activeOpacity={0.75}
        onPress={searchPrevious}
        style={[
          styles.searchArrowButton,
          {
            backgroundColor: colors.disabledBackground,
          },
        ]}
      >
        <Ionicons name="chevron-up" size={19} color={colors.textPrimary} />
      </TouchableOpacity>

      <TouchableOpacity
        activeOpacity={0.75}
        onPress={searchNext}
        style={[
          styles.searchArrowButton,
          {
            backgroundColor: colors.disabledBackground,
          },
        ]}
      >
        <Ionicons name="chevron-down" size={19} color={colors.textPrimary} />
      </TouchableOpacity>
    </View>
  ) : null;

  /* ------------------------------------------------------------------------ */
  /* Composer                                                                  */
  /* ------------------------------------------------------------------------ */

  const activeMention = findActiveMention(messageText);
  const mentionSuggestions =
    activeMention !== null
      ? mentionMembers
          .filter((member) => member.userId !== userIdRef.current)
          .filter(
            (member) =>
              member.username
                .toLowerCase()
                .startsWith(activeMention.toLowerCase()) ||
              member.name.toLowerCase().includes(activeMention.toLowerCase()),
          )
          .slice(0, 5)
      : [];

  const composer = (
    <View
      style={{
        backgroundColor: colors.background,
        position: "relative",
      }}
    >
      {editingMessageId || replyingTo ? (
        <View
          style={[
            styles.messageContextBar,
            {
              backgroundColor: colors.surface,
              borderTopColor: colors.border,
              borderBottomColor: colors.border,
            },
          ]}
        >
          <Ionicons
            name={editingMessageId ? "create-outline" : "return-down-forward"}
            size={18}
            color={colors.primary}
          />

          <View style={styles.messageContextText}>
            <Text
              numberOfLines={1}
              style={[
                styles.messageContextTitle,
                {
                  color: colors.primary,
                },
              ]}
            >
              {editingMessageId
                ? "Editing message"
                : `Replying to ${replyingTo?.senderName || "message"}`}
            </Text>

            <Text
              numberOfLines={1}
              style={[
                styles.messageContextBody,
                {
                  color: colors.textSecondary,
                },
              ]}
            >
              {editingMessageId
                ? messageText || "Message"
                : replyingTo?.messageBody || "Message"}
            </Text>
          </View>

          <TouchableOpacity
            activeOpacity={0.75}
            onPress={() => {
              setEditingMessageId(null);
              setReplyingTo(null);

              if (editingMessageId) {
                setMessageText("");
              }
            }}
            style={styles.messageContextClose}
          >
            <Ionicons name="close" size={19} color={colors.textSecondary} />
          </TouchableOpacity>
        </View>
      ) : null}

      {mentionSuggestions.length > 0 ? (
        <View
          style={[
            styles.mentionSuggestions,
            {
              backgroundColor: colors.surface,
              borderColor: colors.border,
            },
          ]}
        >
          <FlatList
            data={mentionSuggestions}
            keyExtractor={(item) => item.userId}
            keyboardShouldPersistTaps="handled"
            renderItem={({ item }) => (
              <TouchableOpacity
                activeOpacity={0.75}
                onPress={() => selectMention(item)}
                style={styles.mentionSuggestionRow}
              >
                {item.avatar ? (
                  <Image
                    source={{ uri: item.avatar, cache: "force-cache" }}
                    style={styles.mentionSuggestionAvatar}
                  />
                ) : (
                  <View
                    style={[
                      styles.mentionSuggestionAvatarFallback,
                      { backgroundColor: colors.disabledBackground },
                    ]}
                  >
                    <Ionicons
                      name="person-outline"
                      size={19}
                      color={colors.textSecondary}
                    />
                  </View>
                )}
                <View style={styles.mentionSuggestionText}>
                  <Text
                    numberOfLines={1}
                    style={[
                      styles.mentionSuggestionName,
                      { color: colors.textPrimary },
                    ]}
                  >
                    {item.name}
                  </Text>
                  <Text
                    numberOfLines={1}
                    style={[
                      styles.mentionSuggestionUsername,
                      { color: colors.textSecondary },
                    ]}
                  >
                    @{item.username}
                  </Text>
                </View>
              </TouchableOpacity>
            )}
          />
        </View>
      ) : null}

      <View
        style={[
          styles.composer,
          {
            backgroundColor: colors.background,
            borderTopColor: colors.border,
            paddingBottom: 0,
          },
        ]}
      >
        {room?.allow_photos !== false ||
        room?.allow_videos !== false ||
        room?.allow_documents !== false ||
        room?.allow_locations !== false ||
        (isRoomAdmin && room?.allow_events === true) ? (
          <TouchableOpacity
            activeOpacity={0.75}
            onPress={() => setShowAttachmentSheet(true)}
            disabled={attachmentSending || uploadingImage || videoSending}
            style={styles.composerIconButton}
            accessibilityRole="button"
            accessibilityLabel="Add an attachment"
          >
            <Ionicons
              name="add-circle-outline"
              size={27}
              color={
                attachmentSending || uploadingImage || videoSending
                  ? colors.textSecondary
                  : colors.primary
              }
            />
          </TouchableOpacity>
        ) : (
          <View style={styles.composerIconButton} />
        )}

        {room?.allow_photos !== false ? (
          <TouchableOpacity
            activeOpacity={0.75}
            onPress={() => void openCamera()}
            disabled={
              !canSendRoomMessages ||
              attachmentSending ||
              uploadingImage ||
              videoSending
            }
            style={styles.composerCameraButton}
            accessibilityRole="button"
            accessibilityLabel="Take a photo with the camera"
          >
            <Ionicons
              name="camera-outline"
              size={22}
              color={
                canSendRoomMessages &&
                !attachmentSending &&
                !uploadingImage &&
                !videoSending
                  ? colors.primary
                  : colors.textSecondary
              }
            />
          </TouchableOpacity>
        ) : null}

        <View
          style={[
            styles.inputShell,
            {
              backgroundColor: colors.surface,
              borderColor: colors.inputBorder,
            },
          ]}
        >
          <TextInput
            value={messageText}
            onChangeText={(value) => {
              setMessageText(value);
              handleRoomTypingInput(value);

              if (recording && value.trim()) {
                void stopAudioRecording();
              }
            }}
            onBlur={stopRoomTyping}
            placeholder="Message room"
            placeholderTextColor={colors.textSecondary}
            multiline
            style={[
              styles.messageInput,
              {
                color: colors.textPrimary,
              },
            ]}
          />

          <TouchableOpacity
            activeOpacity={0.75}
            onPress={() => setShowEmojiPicker(true)}
            style={styles.cameraInsideInput}
            accessibilityRole="button"
            accessibilityLabel="Open emoji picker"
          >
            <Ionicons
              name="happy-outline"
              size={22}
              color={colors.textSecondary}
            />
          </TouchableOpacity>
        </View>

        {messageText.trim() ? (
          <TouchableOpacity
            activeOpacity={0.8}
            disabled={sending || !canSendRoomMessages}
            onPress={() => sendText()}
            style={[
              styles.sendButton,
              {
                backgroundColor:
                  !sending && canSendRoomMessages
                    ? colors.primary
                    : colors.disabledBackground,
              },
            ]}
          >
            <Ionicons
              name="send"
              size={17}
              color={
                !sending && canSendRoomMessages
                  ? "#FFFFFF"
                  : colors.textSecondary
              }
            />
          </TouchableOpacity>
        ) : room?.allow_voice_messages !== false ? (
          <TouchableOpacity
            activeOpacity={0.8}
            disabled={!canSendRoomMessages || attachmentSending}
            onPress={() => {
              if (recording) void stopAudioRecording();
              else void startAudioRecording();
            }}
            style={[
              styles.sendButton,
              {
                backgroundColor: recording ? colors.warning : colors.primary,
                opacity: canSendRoomMessages ? 1 : 0.5,
              },
            ]}
          >
            {recording ? (
              <View style={styles.recordingButtonContent}>
                <Ionicons name="stop" size={14} color="#FFFFFF" />
                <Text
                  style={styles.recordingTimerText}
                >{`0:${String(recordingSeconds).padStart(2, "0")}`}</Text>
              </View>
            ) : (
              <Ionicons name="mic" size={19} color="#FFFFFF" />
            )}
          </TouchableOpacity>
        ) : (
          <View style={styles.sendButton} />
        )}
      </View>
    </View>
  );

  /* ------------------------------------------------------------------------ */
  /* Error state                                                              */
  /* ------------------------------------------------------------------------ */

  if (errorMessage) {
    return (
      <SafeAreaView
        edges={["top", "bottom"]}
        style={[
          styles.safeArea,
          {
            backgroundColor: colors.background,
          },
        ]}
      >
        {header}

        <View style={styles.errorContainer}>
          <Ionicons
            name="alert-circle-outline"
            size={52}
            color={colors.warning}
          />

          <Text
            style={[
              styles.errorTitle,
              {
                color: colors.textPrimary,
              },
            ]}
          >
            Unable to open room
          </Text>

          <Text
            style={[
              styles.errorText,
              {
                color: colors.textSecondary,
              },
            ]}
          >
            {errorMessage}
          </Text>

          <TouchableOpacity
            activeOpacity={0.8}
            onPress={() => {
              setErrorMessage("");

              setLoading(true);

              getCurrentUser()
                .then((currentUserId) => {
                  userIdRef.current = currentUserId;

                  startRealtime();

                  return loadRoom(currentUserId);
                })
                .then(() => {
                  setLoading(false);
                })
                .catch((error: any) => {
                  setErrorMessage(
                    error?.message || "Unable to reload the room.",
                  );

                  setLoading(false);
                });
            }}
            style={[
              styles.retryButton,
              {
                backgroundColor: colors.primary,
              },
            ]}
          >
            <Text style={styles.retryButtonText}>Try Again</Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }

  /* ------------------------------------------------------------------------ */
  /* Main render                                                              */
  /* ------------------------------------------------------------------------ */

  return (
    <SafeAreaView
      edges={["top", "bottom"]}
      style={[
        styles.safeArea,
        {
          backgroundColor: colors.background,
        },
      ]}
    >
      {header}

      {searchBar}

      {loading && !room ? (
        <View style={styles.loadingContainer}>
          <ActivityIndicator size="small" color={colors.primary} />

          <Text
            style={[
              styles.loadingText,
              {
                color: colors.textSecondary,
              },
            ]}
          >
            Loading room…
          </Text>
        </View>
      ) : isMember === false ? (
        <View style={styles.joinContainer}>
          <View
            style={[
              styles.joinIcon,
              {
                backgroundColor: colors.primary,
              },
            ]}
          >
            {roomImage ? (
              <Image
                source={{
                  uri: roomImage,
                  cache: "force-cache",
                }}
                style={styles.joinImage}
                resizeMode="cover"
                onError={() => setRoomImage(null)}
              />
            ) : (
              <Ionicons name="people-outline" size={42} color="#FFFFFF" />
            )}
          </View>

          <Text
            style={[
              styles.joinTitle,
              {
                color: colors.textPrimary,
              },
            ]}
          >
            {roomName}
          </Text>

          <Text
            style={[
              styles.joinDescription,
              {
                color: colors.textSecondary,
              },
            ]}
          >
            {roomDescription ||
              "Join the room to see the conversation and participate."}
          </Text>

          <TouchableOpacity
            activeOpacity={0.85}
            disabled={sending}
            onPress={joinRoom}
            style={[
              styles.joinButton,
              {
                backgroundColor: colors.primary,
              },
            ]}
          >
            {sending ? (
              <ActivityIndicator color="#FFFFFF" />
            ) : (
              <>
                <Ionicons name="enter-outline" size={19} color="#FFFFFF" />

                <Text style={styles.joinButtonText}>Join Room</Text>
              </>
            )}
          </TouchableOpacity>
        </View>
      ) : (
        <KeyboardAvoidingView
          style={styles.flex}
          behavior={Platform.OS === "ios" ? "padding" : "height"}
          keyboardVerticalOffset={0}
        >
          <View style={styles.messageListWrap}>
            <ChatWallpaper
              colors={colors}
              mode={colorScheme === "dark" ? "dark" : "light"}
            />
            {pinnedMessages.length > 0 ? (
              <View
                style={[
                  styles.pinnedMessagesPanel,
                  {
                    backgroundColor: colors.surface,
                    borderColor: colors.border,
                  },
                ]}
              >
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={
                    pinnedMessagesExpanded
                      ? "Collapse pinned messages"
                      : "Show pinned messages"
                  }
                  onPress={() =>
                    setPinnedMessagesExpanded((current) => !current)
                  }
                  style={styles.pinnedMessagesHeading}
                >
                  <Ionicons name="pin" size={16} color={colors.primary} />
                  <Text
                    style={[
                      styles.pinnedMessagesTitle,
                      { color: colors.textPrimary },
                    ]}
                  >
                    Pinned messages
                  </Text>
                  <View
                    style={[
                      styles.pinnedCountBadge,
                      { backgroundColor: `${colors.primary}18` },
                    ]}
                  >
                    <Text
                      style={[
                        styles.pinnedCountText,
                        { color: colors.primary },
                      ]}
                    >
                      {pinnedMessages.length}
                    </Text>
                  </View>
                  <Ionicons
                    name={
                      pinnedMessagesExpanded ? "chevron-up" : "chevron-down"
                    }
                    size={17}
                    color={colors.textSecondary}
                  />
                </Pressable>
                {pinnedMessagesExpanded ? (
                  <ScrollView
                    style={styles.pinnedMessagesList}
                    nestedScrollEnabled
                    showsVerticalScrollIndicator={pinnedMessages.length > 3}
                  >
                    {pinnedMessages.map((message) => (
                      <Pressable
                        key={message.id}
                        onPress={() => jumpToMessage(message.id)}
                        style={[
                          styles.pinnedMessageItem,
                          { borderTopColor: colors.divider },
                        ]}
                      >
                        <View
                          style={[
                            styles.pinnedMessageAccent,
                            { backgroundColor: colors.primary },
                          ]}
                        />
                        <View style={styles.pinnedMessageTextWrap}>
                          <Text
                            style={[
                              styles.pinnedMessageSender,
                              { color: colors.primary },
                            ]}
                            numberOfLines={1}
                          >
                            {message.senderName || "Member"}
                          </Text>
                          <Text
                            style={[
                              styles.pinnedMessagePreview,
                              { color: colors.textSecondary },
                            ]}
                            numberOfLines={1}
                          >
                            {message.messageBody?.trim() ||
                              (message.messageType === "image"
                                ? "Photo"
                                : message.messageType === "video"
                                  ? "Video"
                                  : message.messageType === "audio"
                                    ? "Voice message"
                                    : message.messageType === "file"
                                      ? "File"
                                      : "Message")}
                          </Text>
                        </View>
                        <Ionicons
                          name="arrow-forward-circle-outline"
                          size={19}
                          color={colors.textSecondary}
                        />
                      </Pressable>
                    ))}
                  </ScrollView>
                ) : null}
              </View>
            ) : null}
            <FlatList
              ref={listRef}
              data={timelineItems}
              keyExtractor={(item) => item.key}
              renderItem={renderTimelineItem}
              showsVerticalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
              removeClippedSubviews={false}
              windowSize={7}
              initialNumToRender={20}
              maxToRenderPerBatch={20}
              contentContainerStyle={styles.messagesContent}
              viewabilityConfig={messageViewabilityConfig}
              onViewableItemsChanged={handleViewableMessagesChanged}
              onScroll={handleMessagesScroll}
              onContentSizeChange={() => {
                if (!initialScrollDoneRef.current && timelineItems.length) {
                  initialScrollDoneRef.current = true;
                  requestAnimationFrame(() => {
                    listRef.current?.scrollToEnd({ animated: false });
                  });
                }
              }}
              onMomentumScrollEnd={() => {
                if (floatingDateTimeoutRef.current) {
                  clearTimeout(floatingDateTimeoutRef.current);
                }
                floatingDateTimeoutRef.current = setTimeout(
                  () => setShowFloatingDate(false),
                  500,
                );
              }}
              onScrollToIndexFailed={(info) => {
                setTimeout(() => {
                  listRef.current?.scrollToIndex({
                    index: info.index,
                    animated: true,
                    viewPosition: 0.4,
                  });
                }, 200);
              }}
              ListEmptyComponent={
                <View style={styles.emptyContainer}>
                  <View
                    style={[
                      styles.emptyIcon,
                      {
                        backgroundColor: colors.primary,
                      },
                    ]}
                  >
                    <Ionicons
                      name="chatbubble-ellipses"
                      size={28}
                      color="#FFFFFF"
                    />
                  </View>

                  <Text
                    style={[
                      styles.emptyTitle,
                      {
                        color: colors.textPrimary,
                      },
                    ]}
                  >
                    You’re in the room
                  </Text>

                  <Text
                    style={[
                      styles.emptyText,
                      {
                        color: colors.textSecondary,
                      },
                    ]}
                  >
                    Start the conversation.
                  </Text>
                </View>
              }
            />

            {showJumpToLatest ? (
              <TouchableOpacity
                activeOpacity={0.85}
                onPress={jumpToLatest}
                style={[
                  styles.jumpToLatestButton,
                  {
                    backgroundColor: colors.surface,
                    borderColor: colors.border,
                  },
                ]}
              >
                <Ionicons
                  name="arrow-down"
                  size={19}
                  color={colors.textPrimary}
                />
              </TouchableOpacity>
            ) : null}

            {showFloatingDate && floatingDateLabel ? (
              <View
                style={[
                  styles.floatingDateWrap,
                  {
                    top:
                      pinnedMessages.length > 0
                        ? pinnedMessagesExpanded
                          ? 205
                          : 52
                        : 10,
                  },
                ]}
              >
                <View
                  style={[
                    styles.floatingDatePill,
                    {
                      backgroundColor: colors.surface,
                      borderColor: colors.border,
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.floatingDateText,
                      { color: colors.textSecondary },
                    ]}
                  >
                    {floatingDateLabel}
                  </Text>
                </View>
              </View>
            ) : null}
          </View>

          {searchFeedback ? (
            <View
              style={[
                styles.searchFeedbackPill,
                {
                  backgroundColor: colors.surface,
                  borderColor: colors.border,
                },
              ]}
            >
              <Text
                style={[
                  styles.searchFeedbackPillText,
                  {
                    color: colors.textSecondary,
                  },
                ]}
              >
                {searchFeedback}
              </Text>
            </View>
          ) : null}

          {canSendRoomMessages ? (
            composer
          ) : room?.admins_only_messaging && !isRoomAdmin ? (
            <View
              style={{
                paddingHorizontal: 18,
                paddingVertical: 14,
                borderTopWidth: StyleSheet.hairlineWidth,
                borderTopColor: colors.border,
                backgroundColor: colors.surface,
              }}
            >
              <Text
                style={{
                  color: colors.textSecondary,
                  fontSize: 13,
                  textAlign: "center",
                }}
              >
                Only room admins can send messages right now.
              </Text>
            </View>
          ) : null}
        </KeyboardAvoidingView>
      )}

      {/* ------------------------------------------------------------------ */}
      {/* Themed leave-room confirmation                                      */}
      {/* ------------------------------------------------------------------ */}

      <Modal
        visible={leaveRoomModalMode !== null}
        transparent
        animationType="fade"
        statusBarTranslucent
        onRequestClose={() => {
          if (!leaveRoomBusy) setLeaveRoomModalMode(null);
        }}
      >
        <View
          style={{
            flex: 1,
            justifyContent: "flex-end",
            backgroundColor: "rgba(0,0,0,0.48)",
          }}
        >
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Close leave room dialog"
            style={{
              position: "absolute",
              top: 0,
              right: 0,
              bottom: 0,
              left: 0,
            }}
            onPress={() => {
              if (!leaveRoomBusy) setLeaveRoomModalMode(null);
            }}
          />
          <View
            style={{
              backgroundColor: colors.surface,
              borderColor: colors.border,
              borderWidth: StyleSheet.hairlineWidth,
              borderTopLeftRadius: 24,
              borderTopRightRadius: 24,
              paddingHorizontal: 22,
              paddingTop: 12,
              paddingBottom: Math.max(insets.bottom, 12) + 18,
            }}
          >
            <View
              style={{
                width: 42,
                height: 4,
                borderRadius: 2,
                alignSelf: "center",
                backgroundColor: colors.border,
                marginBottom: 18,
              }}
            />
            <View
              style={{
                width: 48,
                height: 48,
                borderRadius: 16,
                backgroundColor: colors.disabledBackground,
                alignItems: "center",
                justifyContent: "center",
                alignSelf: "center",
                marginBottom: 12,
              }}
            >
              <Ionicons
                name={
                  leaveRoomModalMode === "confirm"
                    ? "exit-outline"
                    : "alert-circle-outline"
                }
                size={24}
                color={
                  leaveRoomModalMode === "confirm"
                    ? colors.primary
                    : colors.textSecondary
                }
              />
            </View>
            <Text
              style={{
                color: colors.textPrimary,
                fontSize: 19,
                fontWeight: "900",
                textAlign: "center",
              }}
            >
              {leaveRoomModalMode === "confirm"
                ? `Leave ${roomName}?`
                : "Could not leave room"}
            </Text>
            <Text
              style={{
                color: colors.textSecondary,
                fontSize: 13.5,
                lineHeight: 20,
                textAlign: "center",
                marginTop: 8,
              }}
            >
              {leaveRoomModalMode === "confirm"
                ? `You will no longer be a participant. The room and its messages will remain available to other members. You can rejoin unless the room creator has banned you.`
                : leaveRoomError}
            </Text>
            <View style={{ flexDirection: "row", gap: 10, marginTop: 22 }}>
              {leaveRoomModalMode === "confirm" ? (
                <>
                  <Pressable
                    disabled={leaveRoomBusy}
                    onPress={() => setLeaveRoomModalMode(null)}
                    style={({ pressed }) => ({
                      flex: 1,
                      minHeight: 47,
                      borderRadius: 14,
                      borderWidth: 1,
                      borderColor: colors.border,
                      alignItems: "center",
                      justifyContent: "center",
                      opacity: pressed || leaveRoomBusy ? 0.7 : 1,
                    })}
                  >
                    <Text
                      style={{
                        color: colors.textPrimary,
                        fontSize: 14,
                        fontWeight: "800",
                      }}
                    >
                      Cancel
                    </Text>
                  </Pressable>
                  <Pressable
                    disabled={leaveRoomBusy}
                    onPress={() => void confirmLeaveRoom()}
                    style={({ pressed }) => ({
                      flex: 1,
                      minHeight: 47,
                      borderRadius: 14,
                      backgroundColor: colors.primary,
                      alignItems: "center",
                      justifyContent: "center",
                      flexDirection: "row",
                      opacity: pressed || leaveRoomBusy ? 0.7 : 1,
                    })}
                  >
                    {leaveRoomBusy ? (
                      <ActivityIndicator size="small" color="#FFFFFF" />
                    ) : null}
                    <Text
                      style={{
                        color: "#FFFFFF",
                        fontSize: 14,
                        fontWeight: "800",
                        marginLeft: leaveRoomBusy ? 7 : 0,
                      }}
                    >
                      Leave room
                    </Text>
                  </Pressable>
                </>
              ) : (
                <Pressable
                  onPress={() => setLeaveRoomModalMode(null)}
                  style={({ pressed }) => ({
                    flex: 1,
                    minHeight: 47,
                    borderRadius: 14,
                    backgroundColor: colors.primary,
                    alignItems: "center",
                    justifyContent: "center",
                    opacity: pressed ? 0.8 : 1,
                  })}
                >
                  <Text
                    style={{
                      color: "#FFFFFF",
                      fontSize: 14,
                      fontWeight: "800",
                    }}
                  >
                    Okay
                  </Text>
                </Pressable>
              )}
            </View>
          </View>
        </View>
      </Modal>

      {/* ------------------------------------------------------------------ */}
      {/* Message actions                                                      */}
      {/* ------------------------------------------------------------------ */}

      <Modal
        visible={!!selectedMessage}
        transparent
        animationType="fade"
        onRequestClose={closeMessageActions}
      >
        <Pressable style={styles.menuBackdrop} onPress={closeMessageActions}>
          <Pressable
            onPress={(event) => event.stopPropagation()}
            style={[
              styles.messageActionMenu,
              {
                backgroundColor: colors.surface,
                borderColor: colors.border,
              },
            ]}
          >
            {selectedMessage ? (
              <>
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={styles.reactionSelectorRow}
                >
                  {[
                    "❤️",
                    "😂",
                    "😮",
                    "😢",
                    "👍",
                    "👏",
                    "🔥",
                    "🙏",
                    "🎉",
                    "😍",
                    "🤔",
                  ].map((reaction) => {
                    const active = (
                      userMessageReactions[selectedMessage.id] || []
                    ).includes(reaction);
                    return (
                      <TouchableOpacity
                        key={reaction}
                        activeOpacity={0.75}
                        onPress={() => reactToSelectedMessage(reaction)}
                        style={[
                          styles.reactionButton,
                          active && {
                            backgroundColor: colors.disabledBackground,
                          },
                        ]}
                      >
                        <Text style={styles.reactionButtonText}>
                          {reaction}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </ScrollView>

                <Text
                  numberOfLines={1}
                  style={[
                    styles.menuTitle,
                    {
                      color: colors.textPrimary,
                    },
                  ]}
                >
                  Message actions
                </Text>

                {selectedMessage.senderId === userIdRef.current &&
                !selectedMessage.isOptimistic ? (
                  <>
                    <MenuOption
                      icon="create-outline"
                      label="Edit"
                      colors={colors}
                      onPress={startMessageEdit}
                    />

                    <MenuOption
                      icon="trash-outline"
                      label="Delete"
                      colors={colors}
                      destructive
                      onPress={deleteMessage}
                    />

                    <View
                      style={[
                        styles.menuDivider,
                        {
                          backgroundColor: colors.divider,
                        },
                      ]}
                    />
                  </>
                ) : null}

                {isRoomAdmin &&
                selectedMessage.senderId !== userIdRef.current &&
                !selectedMessage.isOptimistic &&
                selectedMessage.messageType !== "admin_deleted" ? (
                  <MenuOption
                    icon="shield-half-outline"
                    label="Delete for everyone (admin)"
                    colors={colors}
                    destructive
                    onPress={deleteMessage}
                  />
                ) : null}
                {isRoomAdmin &&
                !selectedMessage.isOptimistic &&
                selectedMessage.messageType !== "admin_deleted" ? (
                  <MenuOption
                    icon="pin-outline"
                    label={
                      selectedMessage.isPinned ? "Unpin message" : "Pin message"
                    }
                    colors={colors}
                    onPress={() => void toggleSelectedMessagePin()}
                  />
                ) : null}
                {!selectedMessage.isOptimistic &&
                selectedMessage.messageType !== "admin_deleted" ? (
                  <MenuOption
                    icon="flag-outline"
                    label="Report message"
                    colors={colors}
                    destructive
                    onPress={reportSelectedMessage}
                  />
                ) : null}
                <MenuOption
                  icon="trash-outline"
                  label="Delete for me"
                  colors={colors}
                  onPress={() => void deleteMessageForMe()}
                />

                <MenuOption
                  icon="copy-outline"
                  label="Copy"
                  colors={colors}
                  onPress={copyMessage}
                />

                <MenuOption
                  icon="return-down-forward-outline"
                  label="Reply"
                  colors={colors}
                  onPress={startMessageReply}
                />

                <MenuOption
                  icon="arrow-redo-outline"
                  label="Forward"
                  colors={colors}
                  onPress={forwardMessage}
                />
              </>
            ) : null}
          </Pressable>
        </Pressable>
      </Modal>

      {/* ------------------------------------------------------------------ */}
      {/* Menu                                                                */}
      {/* ------------------------------------------------------------------ */}

      <Modal
        visible={showMenu && isMember === true}
        transparent
        animationType="slide"
        statusBarTranslucent
        onRequestClose={() => setShowMenu(false)}
      >
        <Pressable
          style={styles.menuBackdrop}
          onPress={() => setShowMenu(false)}
        >
          <Pressable
            onPress={(event) => event.stopPropagation()}
            style={[
              styles.menu,
              {
                backgroundColor: colors.surface,
                borderColor: colors.border,
                paddingBottom: Math.max(insets.bottom, 12) + 10,
              },
            ]}
          >
            <View style={styles.menuSheetHandleWrap}>
              <View
                style={[
                  styles.menuSheetHandle,
                  { backgroundColor: colors.border },
                ]}
              />
            </View>
            <Text
              style={[
                styles.menuTitle,
                {
                  color: colors.textPrimary,
                },
              ]}
            >
              Room options
            </Text>

            <MenuOption
              icon="search-outline"
              label="Search"
              colors={colors}
              onPress={() => {
                setShowMenu(false);

                setShowSearch(true);
              }}
            />

            <MenuOption
              icon="play-circle-outline"
              label="Play Chat"
              colors={colors}
              onPress={playChat}
            />

            <MenuOption
              icon="download-outline"
              label="Export Chat"
              colors={colors}
              onPress={() => {
                setShowMenu(false);
                void exportChat();
              }}
            />

            {room?.allow_polls === true ? (
              <MenuOption
                icon="bar-chart-outline"
                label="Polls and voting"
                colors={colors}
                onPress={() => {
                  setShowMenu(false);
                  router.push({
                    pathname: "/(app)/room-polls/[id]",
                    params: { id: roomId },
                  } as any);
                }}
              />
            ) : null}
            {room?.allow_events === true ? (
              <MenuOption
                icon="calendar-outline"
                label="Room events"
                colors={colors}
                onPress={() => {
                  setShowMenu(false);
                  router.push({
                    pathname: "/(app)/room-events/[id]",
                    params: { id: roomId },
                  } as any);
                }}
              />
            ) : null}
            {room?.allow_voice_calls === true ? (
              <MenuOption
                icon="call-outline"
                label="Request a voice call"
                colors={colors}
                onPress={() => {
                  setShowMenu(false);
                  requestCall("voice");
                }}
              />
            ) : null}
            {room?.room_origin !== "general" &&
            room?.allow_video_calls === true ? (
              <MenuOption
                icon="videocam-outline"
                label="Request a video call"
                colors={colors}
                onPress={() => {
                  setShowMenu(false);
                  void requestCall("video");
                }}
              />
            ) : null}

            <MenuOption
              icon="information-circle-outline"
              label="Room info"
              colors={colors}
              onPress={() => {
                setShowMenu(false);

                openRoomInfo();
              }}
            />

            <View
              style={[
                styles.menuDivider,
                {
                  backgroundColor: colors.divider,
                },
              ]}
            />

            {String(room?.creator_id || "") ===
            String(userIdRef.current || "") ? null : (
              <MenuOption
                icon="exit-outline"
                label="Leave room"
                colors={colors}
                destructive
                onPress={leaveRoom}
              />
            )}
          </Pressable>
        </Pressable>
      </Modal>

      {/* ------------------------------------------------------------------ */}
      {/* Play Chat                                                           */}
      {/* ------------------------------------------------------------------ */}

      <Modal
        visible={showPlayChat}
        transparent
        animationType="fade"
        onRequestClose={() => {
          setShowPlayChat(false);
          if (playTimerRef.current) {
            clearInterval(playTimerRef.current);
            playTimerRef.current = null;
          }
        }}
      >
        <Pressable
          style={styles.menuBackdrop}
          onPress={() => {
            setShowPlayChat(false);
            if (playTimerRef.current) {
              clearInterval(playTimerRef.current);
              playTimerRef.current = null;
            }
          }}
        >
          <Pressable
            onPress={(event) => event.stopPropagation()}
            style={[
              styles.playChatCard,
              { backgroundColor: colors.surface, borderColor: colors.border },
            ]}
          >
            <View style={styles.playChatHeader}>
              <Text
                style={[styles.playChatTitle, { color: colors.textPrimary }]}
              >
                Play Chat
              </Text>
              <TouchableOpacity
                onPress={() => {
                  setShowPlayChat(false);
                  if (playTimerRef.current) {
                    clearInterval(playTimerRef.current);
                    playTimerRef.current = null;
                  }
                }}
                style={styles.messageContextClose}
              >
                <Ionicons name="close" size={19} color={colors.textSecondary} />
              </TouchableOpacity>
            </View>

            {visibleMessages[playIndex] ? (
              <View
                style={[
                  styles.playChatMessage,
                  { backgroundColor: colors.disabledBackground },
                ]}
              >
                <Text
                  style={[styles.playChatSender, { color: colors.primary }]}
                >
                  {visibleMessages[playIndex].senderName}
                </Text>
                <Text
                  style={[styles.playChatBody, { color: colors.textPrimary }]}
                >
                  {visibleMessages[playIndex].messageBody ||
                    (visibleMessages[playIndex].messageType === "image"
                      ? "[Photo]"
                      : visibleMessages[playIndex].messageType === "audio"
                        ? "[Voice message]"
                        : "[Message]")}
                </Text>
                <Text
                  style={[styles.playChatTime, { color: colors.textSecondary }]}
                >
                  {formatTime(visibleMessages[playIndex].createdAt, timeFormat)}
                </Text>
              </View>
            ) : null}

            <Text
              style={[styles.playChatProgress, { color: colors.textSecondary }]}
            >
              {visibleMessages.length
                ? `${playIndex + 1} / ${visibleMessages.length}`
                : "0 / 0"}
            </Text>
          </Pressable>
        </Pressable>
      </Modal>

      {/* ------------------------------------------------------------------ */}
      {/* Incoming call request                                              */}
      {/* ------------------------------------------------------------------ */}

      <Modal
        visible={!!incomingCallRequest}
        transparent
        animationType="fade"
        onRequestClose={() => setIncomingCallRequest(null)}
      >
        <Pressable
          style={styles.menuBackdrop}
          onPress={() => setIncomingCallRequest(null)}
        >
          <Pressable
            onPress={(event) => event.stopPropagation()}
            style={[
              styles.callRequestCard,
              { backgroundColor: colors.surface, borderColor: colors.border },
            ]}
          >
            <View style={styles.incomingCallIcon}>
              <Ionicons
                name={
                  incomingCallRequest?.callType === "video"
                    ? "videocam"
                    : "call"
                }
                size={22}
                color="#FFFFFF"
              />
            </View>
            <Text style={[styles.menuTitle, { color: colors.textPrimary }]}>
              Incoming room call
            </Text>
            <Text
              style={[styles.callRequestText, { color: colors.textSecondary }]}
            >
              {incomingCallRequest
                ? `${incomingCallRequest.requesterName} requested a ${incomingCallRequest.callType} call.`
                : ""}
            </Text>
            <View style={styles.incomingCallActions}>
              <TouchableOpacity
                activeOpacity={0.8}
                onPress={() => void respondToCallRequest("declined")}
                style={[
                  styles.incomingCallButton,
                  { backgroundColor: colors.disabledBackground },
                ]}
              >
                <Ionicons name="close" size={20} color={colors.textPrimary} />
                <Text
                  style={[
                    styles.incomingCallButtonText,
                    { color: colors.textPrimary },
                  ]}
                >
                  Decline
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                activeOpacity={0.8}
                onPress={() => void respondToCallRequest("accepted")}
                style={[
                  styles.incomingCallButton,
                  { backgroundColor: colors.primary },
                ]}
              >
                <Ionicons name="call" size={19} color="#FFFFFF" />
                <Text style={styles.incomingCallButtonTextLight}>Accept</Text>
              </TouchableOpacity>
            </View>
          </Pressable>
        </Pressable>
      </Modal>

      {/* ------------------------------------------------------------------ */}
      {/* Call request                                                        */}
      {/* ------------------------------------------------------------------ */}

      <Modal
        visible={callRequestVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setCallRequestVisible(false)}
      >
        <Pressable
          style={styles.menuBackdrop}
          onPress={() => setCallRequestVisible(false)}
        >
          <Pressable
            onPress={(event) => event.stopPropagation()}
            style={[
              styles.callRequestCard,
              { backgroundColor: colors.surface, borderColor: colors.border },
            ]}
          >
            <Text style={[styles.menuTitle, { color: colors.textPrimary }]}>
              Request a call
            </Text>
            <Text
              style={[styles.callRequestText, { color: colors.textSecondary }]}
            >
              Choose the type of call you want to request from the room.
            </Text>

            {(
              [
                ...(room?.allow_voice_calls === true
                  ? [
                      ["voice", "Voice call", "mic-outline"] as const,
                      ["phone", "Phone call", "call-outline"] as const,
                    ]
                  : []),
                ...(room?.room_origin !== "general" &&
                room?.allow_video_calls === true
                  ? [["video", "Video call", "videocam-outline"] as const]
                  : []),
              ] as const
            ).map(([type, label, icon]) => (
              <React.Fragment key={type}>
                <MenuOption
                  icon={icon}
                  label={label}
                  colors={colors}
                  onPress={() => {
                    void requestCall(type);
                  }}
                />
              </React.Fragment>
            ))}

            <TouchableOpacity
              activeOpacity={0.8}
              onPress={() => setCallRequestVisible(false)}
              style={styles.callRequestCancel}
            >
              <Text
                style={[
                  styles.callRequestCancelText,
                  { color: colors.primary },
                ]}
              >
                Close
              </Text>
            </TouchableOpacity>
          </Pressable>
        </Pressable>
      </Modal>

      {/* ------------------------------------------------------------------ */}
      {/* Emoji picker                                                        */}
      {/* ------------------------------------------------------------------ */}

      <Modal
        visible={showEmojiPicker}
        animationType="slide"
        onRequestClose={() => setShowEmojiPicker(false)}
      >
        <SafeAreaView
          style={[
            styles.emojiScreen,
            {
              backgroundColor: colors.background,
            },
          ]}
        >
          <View
            style={[
              styles.emojiHeader,
              {
                borderBottomColor: colors.border,
              },
            ]}
          >
            <Text
              style={[
                styles.emojiHeaderTitle,
                {
                  color: colors.textPrimary,
                },
              ]}
            >
              Emoji
            </Text>

            <TouchableOpacity
              activeOpacity={0.75}
              onPress={() => setShowEmojiPicker(false)}
              style={styles.closeButton}
            >
              <Ionicons name="close" size={22} color={colors.textPrimary} />
            </TouchableOpacity>
          </View>

          <View
            style={[
              styles.emojiCategoryRow,
              {
                borderBottomColor: colors.border,
              },
            ]}
          >
            {(Object.keys(EMOJI_SECTIONS) as EmojiCategory[]).map(
              (category) => {
                const active = category === emojiCategory;

                return (
                  <TouchableOpacity
                    key={category}
                    activeOpacity={0.75}
                    onPress={() => setEmojiCategory(category)}
                    style={[
                      styles.emojiCategoryButton,
                      active && {
                        borderBottomColor: colors.primary,
                      },
                    ]}
                  >
                    <Text
                      style={[
                        styles.emojiCategoryText,
                        {
                          color: active ? colors.primary : colors.textSecondary,
                        },
                      ]}
                    >
                      {category}
                    </Text>
                  </TouchableOpacity>
                );
              },
            )}
          </View>

          <FlatList
            data={EMOJI_SECTIONS[emojiCategory]}
            keyExtractor={(item, index) => `${item}-${index}`}
            numColumns={8}
            showsVerticalScrollIndicator={false}
            contentContainerStyle={styles.emojiGrid}
            renderItem={({ item }) => (
              <TouchableOpacity
                activeOpacity={0.7}
                onPress={() => {
                  setShowEmojiPicker(false);

                  sendText(item);
                }}
                style={styles.emojiCell}
              >
                <Text style={styles.emojiCellText}>{item}</Text>
              </TouchableOpacity>
            )}
          />
        </SafeAreaView>
      </Modal>

      {/* ------------------------------------------------------------------ */}
      {/* Room chat attachment sheet                                          */}
      {/* ------------------------------------------------------------------ */}
      <Modal
        visible={showAttachmentSheet}
        transparent
        animationType="slide"
        onRequestClose={() => setShowAttachmentSheet(false)}
      >
        <Pressable
          style={styles.attachmentBackdrop}
          onPress={() => setShowAttachmentSheet(false)}
        >
          <Pressable
            style={[
              styles.attachmentSheet,
              {
                backgroundColor: colors.surface,
                paddingBottom: Math.max(18, insets.bottom + 14),
              },
            ]}
            onPress={(event) => event.stopPropagation()}
          >
            <View
              style={[
                styles.attachmentHandle,
                { backgroundColor: colors.border },
              ]}
            />
            <Text
              style={[
                styles.attachmentSheetTitle,
                { color: colors.textPrimary },
              ]}
            >
              Attach
            </Text>
            <View style={styles.attachGrid}>
              {room?.allow_photos !== false || room?.allow_videos !== false ? (
                <RoomAttachAction
                  icon="images-outline"
                  label={
                    room?.allow_photos !== false && room?.allow_videos !== false
                      ? "Photos & videos"
                      : room?.allow_photos !== false
                        ? "Photos"
                        : "Videos"
                  }
                  color={colors.primary}
                  onPress={() => void pickRoomGalleryMedia()}
                />
              ) : null}
              {room?.allow_photos !== false ? (
                <RoomAttachAction
                  icon="camera-outline"
                  label="Camera"
                  color={colors.primary}
                  onPress={() => {
                    setShowAttachmentSheet(false);
                    setShowCameraChoice(true);
                  }}
                />
              ) : null}
              {room?.allow_videos !== false ? (
                <RoomAttachAction
                  icon="videocam-outline"
                  label="Video"
                  color={colors.primary}
                  onPress={() => void openVideoCamera()}
                />
              ) : null}
              {room?.allow_documents !== false ? (
                <RoomAttachAction
                  icon="document-outline"
                  label="Document"
                  color={colors.primary}
                  onPress={() => void sendRoomDocument()}
                />
              ) : null}
              {room?.allow_locations !== false ? (
                <RoomAttachAction
                  icon="location-outline"
                  label="Location"
                  color={colors.primary}
                  onPress={() => void sendRoomLocation()}
                />
              ) : null}
              {isRoomAdmin && room?.allow_events === true ? (
                <RoomAttachAction
                  icon="calendar-outline"
                  label="Event"
                  color={colors.primary}
                  onPress={() => {
                    setShowAttachmentSheet(false);
                    router.push({
                      pathname: "/(app)/room-events/[id]",
                      params: { id: roomId },
                    } as any);
                  }}
                />
              ) : null}
            </View>
            {attachmentSending || uploadingImage || videoSending ? (
              <View style={styles.attachmentBusyRow}>
                <ActivityIndicator size="small" color={colors.primary} />
                <Text
                  style={[
                    styles.attachmentBusyText,
                    { color: colors.textSecondary },
                  ]}
                >
                  Preparing attachment…
                </Text>
              </View>
            ) : null}
          </Pressable>
        </Pressable>
      </Modal>

      <Modal
        visible={showCameraChoice}
        transparent
        animationType="slide"
        onRequestClose={() => setShowCameraChoice(false)}
      >
        <Pressable
          style={styles.attachmentBackdrop}
          onPress={() => setShowCameraChoice(false)}
        >
          <Pressable
            style={[
              styles.attachmentSheet,
              {
                backgroundColor: colors.surface,
                paddingBottom: Math.max(18, insets.bottom + 14),
              },
            ]}
            onPress={(event) => event.stopPropagation()}
          >
            <View
              style={[
                styles.attachmentHandle,
                { backgroundColor: colors.border },
              ]}
            />
            <Text
              style={[
                styles.attachmentSheetTitle,
                { color: colors.textPrimary },
              ]}
            >
              Camera
            </Text>
            <View style={styles.attachGrid}>
              {room?.allow_photos !== false ? (
                <RoomAttachAction
                  icon="camera-outline"
                  label="Take photo"
                  color={colors.primary}
                  onPress={() => {
                    setShowCameraChoice(false);
                    void openCamera();
                  }}
                />
              ) : null}
              {room?.allow_videos !== false ? (
                <RoomAttachAction
                  icon="videocam-outline"
                  label="Record video"
                  color={colors.primary}
                  onPress={() => {
                    setShowCameraChoice(false);
                    void openVideoCamera();
                  }}
                />
              ) : null}
            </View>
          </Pressable>
        </Pressable>
      </Modal>

      {/* ------------------------------------------------------------------ */}
      {/* Camera capture                                                      */}
      {/* ------------------------------------------------------------------ */}

      <Modal
        visible={showCameraCapture}
        animationType="slide"
        presentationStyle="fullScreen"
        onRequestClose={closeCameraCapture}
      >
        <View style={styles.cameraCaptureScreen}>
          <CameraView
            ref={cameraRef}
            style={styles.cameraCaptureView}
            facing={cameraFacing}
            mode={cameraCaptureMode}
            onCameraReady={() => setCameraReady(true)}
            mute={false}
          />

          <View
            style={[
              styles.cameraCaptureHeader,
              { paddingTop: Math.max(insets.top, 12) },
            ]}
          >
            <TouchableOpacity
              activeOpacity={0.8}
              onPress={closeCameraCapture}
              style={styles.cameraCaptureClose}
            >
              <Ionicons name="close" size={24} color="#FFFFFF" />
            </TouchableOpacity>
            <Text style={styles.cameraCaptureTitle}>
              {cameraCaptureMode === "video" ? "Video" : "Camera"}
            </Text>
            <TouchableOpacity
              activeOpacity={0.8}
              disabled={videoRecording}
              onPress={() =>
                setCameraFacing((current) =>
                  current === "back" ? "front" : "back",
                )
              }
              style={[
                styles.cameraCaptureFlip,
                videoRecording && { opacity: 0.45 },
              ]}
            >
              <Ionicons
                name="camera-reverse-outline"
                size={24}
                color="#FFFFFF"
              />
            </TouchableOpacity>
          </View>

          <View
            style={[
              styles.cameraCaptureBottom,
              { paddingBottom: Math.max(insets.bottom, 18) },
            ]}
          >
            {cameraCaptureMode === "video" ? (
              <>
                <Text style={styles.cameraRecordingHint}>
                  {videoRecording
                    ? `Recording 0:${String(videoRecordingSeconds).padStart(2, "0")}`
                    : "Tap the circle to record"}
                </Text>
                <TouchableOpacity
                  activeOpacity={0.85}
                  disabled={!cameraReady || videoSending}
                  onPress={() => void toggleVideoRecording()}
                  style={[
                    styles.cameraRecordButton,
                    videoRecording && styles.cameraRecordButtonActive,
                    (!cameraReady || videoSending) && { opacity: 0.45 },
                  ]}
                >
                  <View
                    style={
                      videoRecording
                        ? styles.cameraRecordSquare
                        : styles.cameraRecordInner
                    }
                  />
                </TouchableOpacity>
              </>
            ) : (
              <TouchableOpacity
                activeOpacity={0.85}
                disabled={!cameraReady}
                onPress={() => void capturePhotoFromCamera()}
                style={[
                  styles.cameraShutterOuter,
                  !cameraReady && { opacity: 0.45 },
                ]}
              >
                <View style={styles.cameraShutterInner} />
              </TouchableOpacity>
            )}
          </View>
        </View>
      </Modal>

      {/* ------------------------------------------------------------------ */}
      {/* Camera preview                                                      */}
      {/* ------------------------------------------------------------------ */}

      <Modal
        visible={showCameraPreview}
        animationType="slide"
        presentationStyle="fullScreen"
        onRequestClose={() => {
          if (uploadingImage) {
            return;
          }

          setShowCameraPreview(false);

          setCameraPhoto(null);

          setCameraCaption("");
        }}
      >
        <View style={styles.cameraScreen}>
          <View
            style={[
              styles.cameraHeader,
              {
                paddingTop: Math.max(insets.top, 12),
              },
            ]}
          >
            <TouchableOpacity
              activeOpacity={0.8}
              disabled={uploadingImage}
              onPress={() => {
                setShowCameraPreview(false);

                setCameraPhoto(null);

                setCameraCaption("");
              }}
              style={styles.cameraClose}
            >
              <Ionicons name="close" size={25} color="#FFFFFF" />
            </TouchableOpacity>

            <Text style={styles.cameraTitle}>Preview</Text>

            <View style={styles.cameraSpacer} />
          </View>

          <View style={styles.cameraImageArea}>
            {cameraPhoto ? (
              <Image
                source={{
                  uri: cameraPhoto.uri,
                }}
                style={{
                  width: calculateImageFrame(
                    cameraPhoto.width,
                    cameraPhoto.height,
                    screenWidth - 28,
                    Math.min(screenHeight * 0.64, 680),
                  ).width,

                  height: calculateImageFrame(
                    cameraPhoto.width,
                    cameraPhoto.height,
                    screenWidth - 28,
                    Math.min(screenHeight * 0.64, 680),
                  ).height,
                }}
                resizeMode="contain"
              />
            ) : (
              <ActivityIndicator color="#FFFFFF" />
            )}
          </View>

          <View
            style={[
              styles.cameraBottom,
              {
                paddingBottom: Math.max(insets.bottom, 10),
              },
            ]}
          >
            <View style={styles.cameraCaptionBox}>
              <TextInput
                value={cameraCaption}
                onChangeText={setCameraCaption}
                placeholder="Add a caption"
                placeholderTextColor="#98A2B3"
                multiline
                style={styles.cameraCaptionInput}
              />
            </View>

            <TouchableOpacity
              activeOpacity={0.85}
              disabled={uploadingImage}
              onPress={sendPhoto}
              style={styles.cameraSend}
            >
              {uploadingImage ? (
                <ActivityIndicator color="#FFFFFF" />
              ) : (
                <Ionicons name="send" size={20} color="#FFFFFF" />
              )}
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* ------------------------------------------------------------------ */}
      {/* Full-screen image                                                   */}
      {/* ------------------------------------------------------------------ */}

      <Modal
        visible={!!viewerUrl}
        transparent
        animationType="fade"
        statusBarTranslucent
        onRequestClose={() => setViewerUrl(null)}
      >
        <View style={styles.viewer}>
          <TouchableOpacity
            activeOpacity={0.8}
            onPress={() => setViewerUrl(null)}
            style={[
              styles.viewerClose,
              {
                top: Math.max(insets.top, 18),
              },
            ]}
          >
            <Ionicons name="close" size={25} color="#FFFFFF" />
          </TouchableOpacity>

          <TouchableOpacity
            activeOpacity={0.85}
            onPress={() =>
              Alert.alert(
                "Download",
                "Image downloading will be enabled here soon.",
              )
            }
            accessibilityRole="button"
            accessibilityLabel="Download image (coming soon)"
            style={[
              styles.viewerDownload,
              { bottom: Math.max(insets.bottom, 18) + 12 },
            ]}
          >
            <Ionicons name="download-outline" size={17} color="#111827" />
            <Text style={styles.viewerDownloadText}>Download</Text>
          </TouchableOpacity>

          {viewerUrl ? (
            <Image
              source={{
                uri: viewerUrl,
                cache: "force-cache",
              }}
              style={styles.viewerImage}
              resizeMode="contain"
            />
          ) : null}
        </View>
      </Modal>
    </SafeAreaView>
  );
}

/* -------------------------------------------------------------------------- */
/* Menu option                                                                */
/* -------------------------------------------------------------------------- */

function MenuOption({
  icon,
  label,
  colors,
  onPress,
  destructive = false,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  colors: ThemeColors;
  onPress: () => void;
  destructive?: boolean;
}) {
  return (
    <TouchableOpacity
      activeOpacity={0.75}
      onPress={onPress}
      style={styles.menuOption}
    >
      <View
        style={[
          styles.menuIcon,
          {
            backgroundColor: destructive
              ? "#FEF3F2"
              : colors.disabledBackground,
          },
        ]}
      >
        <Ionicons
          name={icon}
          size={19}
          color={destructive ? "#D92D20" : colors.textSecondary}
        />
      </View>

      <Text
        style={[
          styles.menuOptionText,
          {
            color: destructive ? "#D92D20" : colors.textPrimary,
          },
        ]}
      >
        {label}
      </Text>
    </TouchableOpacity>
  );
}

/* -------------------------------------------------------------------------- */
/* Styles                                                                     */
/* -------------------------------------------------------------------------- */

function RoomAttachAction({
  icon,
  label,
  color,
  onPress,
}: {
  icon: React.ComponentProps<typeof Ionicons>["name"];
  label: string;
  color: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      style={styles.attachAction}
      accessibilityRole="button"
      accessibilityLabel={label}
    >
      <View style={[styles.attachCircle, { backgroundColor: `${color}18` }]}>
        <Ionicons name={icon} size={23} color={color} />
      </View>
      <Text style={styles.attachLabel}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
  },

  flex: {
    flex: 1,
  },

  header: {
    minHeight: 62,
    paddingHorizontal: 6,
    flexDirection: "row",
    alignItems: "center",
    borderBottomWidth: StyleSheet.hairlineWidth,
  },

  headerButton: {
    width: 42,
    height: 42,
    alignItems: "center",
    justifyContent: "center",
  },

  roomIdentity: {
    flex: 1,
    minWidth: 0,
    flexDirection: "row",
    alignItems: "center",
  },

  roomHeaderImage: {
    width: 42,
    height: 42,
    borderRadius: 12,
  } as ImageStyle,

  roomHeaderIcon: {
    width: 42,
    height: 42,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
  },

  roomHeaderText: {
    flex: 1,
    minWidth: 0,
    marginLeft: 9,
  },

  roomTitleRow: {
    flexDirection: "row",
    alignItems: "center",
  },

  roomTitle: {
    flexShrink: 1,
    fontSize: 15,
    fontWeight: "800",
  },

  livePill: {
    flexDirection: "row",
    alignItems: "center",
    marginLeft: 7,
    paddingHorizontal: 6,
    paddingVertical: 3,
    borderRadius: 999,
    backgroundColor: "#ECFDF3",
  },

  liveDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    marginRight: 4,
    backgroundColor: "#16A34A",
  },

  liveText: {
    color: "#15803D",
    fontSize: 8,
    fontWeight: "900",
  },

  participantText: {
    marginTop: 2,
    fontSize: 11,
    fontWeight: "500",
  },

  roomActivityRow: {
    minWidth: 0,
    marginTop: 2,
    flexDirection: "row",
    alignItems: "center",
  },

  roomActivityIcon: {
    marginRight: 4,
  },

  roomActivityText: {
    flexShrink: 1,
    fontWeight: "700",
  },

  /* Search */

  inlineSearchBar: {
    minHeight: 55,
    paddingHorizontal: 7,
    flexDirection: "row",
    alignItems: "center",
    borderBottomWidth: StyleSheet.hairlineWidth,
  },

  searchBackButton: {
    width: 38,
    height: 42,
    alignItems: "center",
    justifyContent: "center",
  },

  inlineSearchInputWrap: {
    flex: 1,
    height: 42,
    paddingHorizontal: 10,
    borderRadius: 13,
    borderWidth: 1,
    flexDirection: "row",
    alignItems: "center",
  },

  inlineSearchInput: {
    flex: 1,
    height: 42,
    marginLeft: 7,
    fontSize: 13,
  },

  searchPosition: {
    fontSize: 11,
    fontWeight: "600",
  },

  searchArrowButton: {
    width: 37,
    height: 37,
    marginLeft: 5,
    borderRadius: 11,
    alignItems: "center",
    justifyContent: "center",
  },

  searchFeedbackPill: {
    alignSelf: "center",
    marginBottom: 4,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
  },

  searchFeedbackPillText: {
    fontSize: 10,
    fontWeight: "600",
  },

  /* Messages */

  messagesContent: {
    paddingHorizontal: 12,
    paddingTop: 10,
    paddingBottom: 16,
  },

  messageRow: {
    width: "100%",
    marginVertical: 4,
    flexDirection: "row",
  },

  messageRowOwn: {
    justifyContent: "flex-end",
  },

  messageRowOther: {
    justifyContent: "flex-start",
  },

  avatarButton: {
    width: 31,
    height: 31,
    marginTop: 18,
    marginRight: 8,
    borderRadius: 16,
    overflow: "hidden",
  },

  avatarImage: {
    width: "100%",
    height: "100%",
    borderRadius: 16,
  } as ImageStyle,

  avatarFallback: {
    width: "100%",
    height: "100%",
    borderRadius: 16,
    alignItems: "center",
    justifyContent: "center",
  },

  messageColumn: {
    maxWidth: "82%",
    alignItems: "flex-start",
  },

  messageColumnOwn: {
    alignItems: "flex-end",
  },

  senderName: {
    maxWidth: 220,
    marginBottom: 3,
    fontSize: 10,
    fontWeight: "700",
  },

  senderMetaRow: {
    maxWidth: 260,
    marginBottom: 3,
    flexDirection: "row",
    alignItems: "center",
  },

  senderUsername: {
    marginLeft: 5,
    fontSize: 9,
    fontWeight: "600",
  },

  textBubble: {
    maxWidth: 290,
    paddingHorizontal: 13,
    paddingVertical: 9,
    borderRadius: 17,
    borderWidth: 1,
  },

  textBubbleOwn: {
    borderBottomRightRadius: 5,
  },

  textBubbleOther: {
    borderBottomLeftRadius: 5,
  },

  messageText: {
    fontSize: 14,
    lineHeight: 20,
    fontWeight: "500",
  },

  messageTime: {
    marginTop: 3,
    paddingHorizontal: 3,
    fontSize: 9,
    fontWeight: "500",
  },

  pinnedMessageBadge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    marginBottom: 5,
  },
  pinnedMessageText: { fontSize: 10, fontWeight: "800" },
  messageReactionSummary: {
    marginTop: 3,
    paddingHorizontal: 5,
    paddingVertical: 2,
    flexDirection: "row",
    alignSelf: "flex-start",
    borderRadius: 999,
    backgroundColor: "rgba(127,127,127,0.10)",
  },

  messageReactionSummaryText: {
    marginRight: 2,
    fontSize: 11,
  },

  dateSeparatorRow: {
    width: "100%",
    marginVertical: 8,
    alignItems: "center",
  },

  dateSeparatorPill: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    backgroundColor: "rgba(127,127,127,0.10)",
  },

  dateSeparatorText: {
    fontSize: 10,
    fontWeight: "700",
    color: "#667085",
  },

  /* Images */

  imageBubble: {
    overflow: "hidden",
    borderRadius: 16,
    borderWidth: 1,
  },

  imageBubbleOwn: {
    borderBottomRightRadius: 5,
  },

  messageImage: {
    backgroundColor: "#EEF2F6",
  } as ImageStyle,

  imagePlaceholder: {
    alignItems: "center",
    justifyContent: "center",
  },

  imageCaption: {
    paddingHorizontal: 10,
    paddingVertical: 9,
    fontSize: 13,
    lineHeight: 18,
    fontWeight: "500",
  },

  replyPreviewInBubble: {
    maxWidth: 240,
    minWidth: 120,
    marginBottom: 7,
    paddingLeft: 8,
    paddingRight: 0,
    paddingVertical: 3,
    borderRadius: 0,
    borderLeftWidth: 2,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },

  replyPreviewInImageBubble: {
    marginTop: 7,
    marginHorizontal: 7,
    marginBottom: 7,
    paddingLeft: 8,
    paddingRight: 0,
    paddingVertical: 3,
    borderRadius: 0,
    borderLeftWidth: 2,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },

  replyPreviewEmoji: {
    maxWidth: 240,
    marginBottom: 5,
    paddingLeft: 8,
    paddingRight: 0,
    paddingVertical: 3,
    borderRadius: 0,
    borderLeftWidth: 2,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },

  replyPreviewName: {
    fontSize: 10,
    fontWeight: "800",
  },

  replyPreviewBody: {
    marginTop: 2,
    fontSize: 10,
    fontWeight: "500",
  },

  /* Room attachments */

  attachmentBackdrop: {
    flex: 1,
    justifyContent: "flex-end",
    backgroundColor: "rgba(0,0,0,0.48)",
  },
  attachmentSheet: {
    width: "100%",
    maxHeight: "78%",
    paddingHorizontal: 18,
    paddingTop: 8,
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
  },
  attachmentHandle: {
    alignSelf: "center",
    width: 38,
    height: 4,
    borderRadius: 2,
    marginBottom: 14,
  },
  attachmentSheetTitle: { fontSize: 17, fontWeight: "800", marginBottom: 14 },
  attachGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "space-between",
  },
  attachAction: { width: "31%", alignItems: "center", marginBottom: 18 },
  attachCircle: {
    width: 50,
    height: 50,
    borderRadius: 25,
    alignItems: "center",
    justifyContent: "center",
  },
  attachLabel: {
    marginTop: 6,
    fontSize: 11,
    color: "#667085",
    textAlign: "center",
  },
  attachmentBusyRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    paddingVertical: 7,
  },
  attachmentBusyText: { fontSize: 12 },
  roomAttachmentRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 9,
    minWidth: 210,
    maxWidth: 290,
  },
  roomAttachmentCopy: { flex: 1, minWidth: 0 },
  roomAttachmentTitle: { fontSize: 13, fontWeight: "800" },
  roomAttachmentSubtitle: { fontSize: 11, lineHeight: 15, marginTop: 2 },

  /* Composer */

  composer: {
    minHeight: 62,
    paddingHorizontal: 6,
    paddingTop: 7,
    flexDirection: "row",
    alignItems: "flex-end",
    borderTopWidth: StyleSheet.hairlineWidth,
  },

  composerIconButton: {
    width: 39,
    height: 43,
    alignItems: "center",
    justifyContent: "center",
  },

  composerCameraButton: {
    width: 34,
    height: 43,
    alignItems: "center",
    justifyContent: "center",
  },

  inputShell: {
    flex: 1,
    minHeight: 44,
    maxHeight: 110,
    borderRadius: 22,
    borderWidth: 1,
    flexDirection: "row",
    alignItems: "flex-end",
  },

  messageInput: {
    flex: 1,
    minHeight: 42,
    maxHeight: 104,
    paddingLeft: 14,
    paddingRight: 4,
    paddingVertical: 10,
    fontSize: 14,
    lineHeight: 19,
  },

  cameraInsideInput: {
    width: 42,
    height: 42,
    alignItems: "center",
    justifyContent: "center",
  },

  sendButton: {
    width: 42,
    height: 42,
    marginLeft: 5,
    borderRadius: 21,
    alignItems: "center",
    justifyContent: "center",
  },

  recordingButtonContent: {
    alignItems: "center",
    justifyContent: "center",
  },

  recordingTimerText: {
    marginTop: 1,
    color: "#FFFFFF",
    fontSize: 7,
    fontWeight: "800",
  },

  mentionSuggestions: {
    position: "absolute",
    left: 47,
    right: 48,
    bottom: 62,
    maxHeight: 220,
    borderRadius: 14,
    borderWidth: 1,
    overflow: "hidden",
    elevation: 10,
    zIndex: 50,
  },

  mentionSuggestionRow: {
    minHeight: 48,
    paddingHorizontal: 10,
    flexDirection: "row",
    alignItems: "center",
  },

  mentionSuggestionAvatar: {
    width: 31,
    height: 31,
    borderRadius: 16,
  },

  mentionSuggestionAvatarFallback: {
    width: 31,
    height: 31,
    borderRadius: 16,
    alignItems: "center",
    justifyContent: "center",
  },

  mentionSuggestionText: {
    flex: 1,
    marginLeft: 9,
  },

  mentionSuggestionName: {
    fontSize: 12,
    fontWeight: "700",
  },

  mentionSuggestionUsername: {
    marginTop: 1,
    fontSize: 10,
    fontWeight: "500",
  },

  /* Loading / empty */

  loadingContainer: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
  },

  loadingText: {
    marginTop: 8,
    fontSize: 13,
    fontWeight: "600",
  },

  emptyContainer: {
    alignItems: "center",
    paddingTop: 110,
    paddingHorizontal: 40,
  },

  emptyIcon: {
    width: 60,
    height: 60,
    marginBottom: 15,
    borderRadius: 20,
    alignItems: "center",
    justifyContent: "center",
  },

  emptyTitle: {
    fontSize: 17,
    fontWeight: "800",
  },

  emptyText: {
    marginTop: 6,
    fontSize: 13,
    fontWeight: "500",
  },

  /* Join */

  joinContainer: {
    flex: 1,
    paddingHorizontal: 34,
    alignItems: "center",
    justifyContent: "center",
  },

  joinIcon: {
    width: 96,
    height: 96,
    marginBottom: 20,
    borderRadius: 28,
    overflow: "hidden",
    alignItems: "center",
    justifyContent: "center",
  },

  joinImage: {
    width: "100%",
    height: "100%",
  } as ImageStyle,

  joinTitle: {
    fontSize: 22,
    fontWeight: "800",
    textAlign: "center",
  },

  joinDescription: {
    marginTop: 8,
    fontSize: 14,
    lineHeight: 21,
    textAlign: "center",
  },

  joinButton: {
    minWidth: 160,
    height: 48,
    marginTop: 22,
    paddingHorizontal: 22,
    borderRadius: 15,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
  },

  joinButtonText: {
    marginLeft: 8,
    color: "#FFFFFF",
    fontSize: 14,
    fontWeight: "800",
  },

  /* Message actions */

  pinnedMessagesPanel: {
    borderWidth: 1,
    borderRadius: 14,
    marginHorizontal: 10,
    marginTop: 8,
    marginBottom: 2,
    overflow: "hidden",
  },
  pinnedMessagesHeading: {
    minHeight: 42,
    paddingHorizontal: 12,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  pinnedMessagesTitle: {
    flex: 1,
    fontSize: 12,
    lineHeight: 16,
    fontWeight: "800",
  },
  pinnedCountBadge: {
    minWidth: 22,
    height: 22,
    paddingHorizontal: 6,
    borderRadius: 11,
    alignItems: "center",
    justifyContent: "center",
  },
  pinnedCountText: { fontSize: 11, fontWeight: "800" },
  pinnedMessagesList: { maxHeight: 156 },
  pinnedMessageItem: {
    minHeight: 48,
    paddingHorizontal: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
    flexDirection: "row",
    alignItems: "center",
    gap: 9,
  },
  pinnedMessageAccent: { width: 3, height: 27, borderRadius: 2 },
  pinnedMessageTextWrap: { flex: 1, minWidth: 0, gap: 2 },
  pinnedMessageSender: { fontSize: 11, fontWeight: "800" },
  pinnedMessagePreview: { fontSize: 12, lineHeight: 16 },

  messageListWrap: {
    flex: 1,
    position: "relative",
  },

  floatingDateWrap: {
    position: "absolute",
    top: 10,
    left: 0,
    right: 0,
    alignItems: "center",
    pointerEvents: "none",
  },

  floatingDatePill: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    borderWidth: 1,
    elevation: 4,
  },

  floatingDateText: {
    fontSize: 10,
    fontWeight: "700",
  },

  reactionSelectorRow: {
    paddingHorizontal: 8,
    paddingBottom: 6,
  },

  reactionButton: {
    width: 38,
    height: 38,
    marginHorizontal: 3,
    borderRadius: 19,
    alignItems: "center",
    justifyContent: "center",
  },

  reactionButtonText: {
    fontSize: 21,
  },

  audioBubble: {
    minWidth: 172,
    minHeight: 55,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 17,
    borderWidth: 1,
    flexDirection: "row",
    alignItems: "center",
  },

  audioIconCircle: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: "rgba(127,127,127,0.12)",
    alignItems: "center",
    justifyContent: "center",
  },

  audioMeta: {
    marginLeft: 8,
  },

  audioTitle: {
    flex: 1,
    minWidth: 0,
    flexShrink: 1,
    fontSize: 12,
    fontWeight: "700",
  },

  audioDuration: {
    flexShrink: 0,
    marginTop: 2,
    fontSize: 10,
    fontWeight: "600",
    textAlign: "right",
  },

  audioTitleRow: {
    width: "100%",
    flex: 1,
    minWidth: 0,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    columnGap: 6,
  },

  audioProgressTrack: {
    height: 3,
    borderRadius: 2,
    marginTop: 5,
    overflow: "hidden",
  },

  audioProgressFill: {
    height: "100%",
    borderRadius: 2,
  },

  audioSeekTouchArea: {
    height: 24,
    marginTop: 1,
    justifyContent: "center",
  },

  audioSeekThumb: {
    position: "absolute",
    width: 10,
    height: 10,
    marginLeft: -5,
    borderRadius: 5,
    borderWidth: 2,
  },

  playChatCard: {
    position: "absolute",
    left: 18,
    right: 18,
    top: "24%",
    paddingBottom: 10,
    borderRadius: 18,
    borderWidth: 1,
    elevation: 10,
  },

  playChatHeader: {
    minHeight: 52,
    paddingLeft: 15,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },

  playChatTitle: {
    fontSize: 15,
    fontWeight: "800",
  },

  playChatMessage: {
    marginHorizontal: 14,
    padding: 13,
    borderRadius: 14,
  },

  playChatSender: {
    fontSize: 11,
    fontWeight: "800",
  },

  playChatBody: {
    marginTop: 6,
    fontSize: 15,
    lineHeight: 21,
    fontWeight: "500",
  },

  playChatTime: {
    marginTop: 7,
    fontSize: 9,
    fontWeight: "600",
  },

  playChatProgress: {
    marginTop: 9,
    textAlign: "center",
    fontSize: 10,
    fontWeight: "600",
  },

  callRequestCard: {
    position: "absolute",
    left: 18,
    right: 18,
    top: "18%",
    paddingVertical: 8,
    borderRadius: 18,
    borderWidth: 1,
    elevation: 10,
  },

  callRequestText: {
    marginHorizontal: 15,
    marginBottom: 5,
    fontSize: 12,
    lineHeight: 18,
  },

  callRequestCancel: {
    minHeight: 46,
    alignItems: "center",
    justifyContent: "center",
  },

  callRequestCancelText: {
    fontSize: 13,
    fontWeight: "800",
  },

  messageActionMenu: {
    position: "absolute",
    left: 10,
    right: 10,
    bottom: 12,
    paddingVertical: 8,
    borderRadius: 18,
    borderWidth: 1,
    elevation: 8,
  },

  messageContextBar: {
    minHeight: 53,
    paddingHorizontal: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderBottomWidth: StyleSheet.hairlineWidth,
    flexDirection: "row",
    alignItems: "center",
  },

  messageContextText: {
    flex: 1,
    minWidth: 0,
    marginLeft: 9,
  },

  messageContextTitle: {
    fontSize: 11,
    fontWeight: "800",
  },

  messageContextBody: {
    marginTop: 2,
    fontSize: 11,
    fontWeight: "500",
  },

  messageContextClose: {
    width: 34,
    height: 34,
    alignItems: "center",
    justifyContent: "center",
  },

  /* Menu */

  menuBackdrop: {
    flex: 1,
    justifyContent: "flex-end",
    backgroundColor: "rgba(0,0,0,0.42)",
  },

  menu: {
    width: "100%",
    maxHeight: "82%",
    alignSelf: "center",
    paddingTop: 10,
    paddingHorizontal: 8,
    paddingBottom: 18,
    borderTopLeftRadius: 26,
    borderTopRightRadius: 26,
    borderBottomLeftRadius: 0,
    borderBottomRightRadius: 0,
    borderWidth: 1,
    borderBottomWidth: 0,
    elevation: 12,
  },

  menuSheetHandleWrap: {
    height: 12,
    alignItems: "center",
    justifyContent: "center",
  },

  menuSheetHandle: {
    width: 38,
    height: 4,
    borderRadius: 999,
  },

  menuTitle: {
    paddingHorizontal: 15,
    paddingTop: 8,
    paddingBottom: 9,
    fontSize: 13,
    fontWeight: "800",
  },

  menuOption: {
    minHeight: 51,
    paddingHorizontal: 12,
    flexDirection: "row",
    alignItems: "center",
  },

  menuIcon: {
    width: 34,
    height: 34,
    marginRight: 10,
    borderRadius: 11,
    alignItems: "center",
    justifyContent: "center",
  },

  menuOptionText: {
    fontSize: 14,
    fontWeight: "600",
  },

  menuDivider: {
    height: StyleSheet.hairlineWidth,
    marginHorizontal: 12,
    marginVertical: 5,
  },

  /* Emoji */

  emojiScreen: {
    flex: 1,
  },

  emojiHeader: {
    minHeight: 58,
    paddingHorizontal: 14,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    borderBottomWidth: StyleSheet.hairlineWidth,
  },

  emojiHeaderTitle: {
    fontSize: 18,
    fontWeight: "800",
  },

  closeButton: {
    width: 40,
    height: 40,
    alignItems: "center",
    justifyContent: "center",
  },

  emojiCategoryRow: {
    minHeight: 46,
    flexDirection: "row",
    borderBottomWidth: StyleSheet.hairlineWidth,
  },

  emojiCategoryButton: {
    flex: 1,
    minHeight: 46,
    alignItems: "center",
    justifyContent: "center",
    borderBottomWidth: 2,
    borderBottomColor: "transparent",
  },

  emojiCategoryText: {
    fontSize: 11,
    fontWeight: "700",
  },

  emojiGrid: {
    paddingTop: 10,
    paddingBottom: 20,
  },

  emojiCell: {
    width: "12.5%",
    minHeight: 48,
    alignItems: "center",
    justifyContent: "center",
  },

  emojiCellText: {
    fontSize: 29,
  },

  emojiMessage: {
    alignItems: "center",
    justifyContent: "center",
  },

  largeEmoji: {
    fontSize: 48,
    lineHeight: 56,
  },

  videoBubble: {
    overflow: "hidden",
    minHeight: 190,
    borderWidth: 1,
    borderRadius: 15,
  },

  videoMessageView: {
    width: "100%",
    height: 190,
    backgroundColor: "#000000",
  },

  videoPlaceholder: {
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderRadius: 15,
  },

  jumpToLatestButton: {
    position: "absolute",
    right: 14,
    bottom: 14,
    width: 42,
    height: 42,
    borderRadius: 21,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
    elevation: 4,
    shadowOpacity: 0.12,
    shadowRadius: 5,
    shadowOffset: { width: 0, height: 2 },
  },

  incomingCallIcon: {
    width: 48,
    height: 48,
    borderRadius: 24,
    alignItems: "center",
    justifyContent: "center",
    alignSelf: "center",
    marginBottom: 10,
    backgroundColor: "#2563EB",
  },

  incomingCallActions: {
    flexDirection: "row",
    gap: 10,
    marginTop: 12,
  },

  incomingCallButton: {
    flex: 1,
    minHeight: 46,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
    flexDirection: "row",
    gap: 7,
  },

  incomingCallButtonText: {
    fontSize: 14,
    fontWeight: "800",
  },

  incomingCallButtonTextLight: {
    color: "#FFFFFF",
    fontSize: 14,
    fontWeight: "800",
  },

  /* Camera capture */

  cameraCaptureScreen: {
    flex: 1,
    backgroundColor: "#000000",
  },

  cameraCaptureView: {
    flex: 1,
  },

  cameraCaptureHeader: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    minHeight: 66,
    paddingHorizontal: 14,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },

  cameraCaptureClose: {
    width: 42,
    height: 42,
    borderRadius: 21,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(0,0,0,0.36)",
  },

  cameraCaptureFlip: {
    width: 42,
    height: 42,
    borderRadius: 21,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(0,0,0,0.36)",
  },

  cameraCaptureTitle: {
    color: "#FFFFFF",
    fontSize: 16,
    fontWeight: "800",
  },

  cameraCaptureBottom: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    paddingTop: 10,
    alignItems: "center",
  },

  cameraRecordingHint: {
    marginBottom: 12,
    color: "#FFFFFF",
    fontSize: 13,
    fontWeight: "700",
  },

  cameraRecordButton: {
    width: 76,
    height: 76,
    borderRadius: 38,
    borderWidth: 5,
    borderColor: "#FFFFFF",
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(0,0,0,0.18)",
  },

  cameraRecordButtonActive: {
    backgroundColor: "rgba(220,38,38,0.22)",
  },

  cameraRecordInner: {
    width: 58,
    height: 58,
    borderRadius: 29,
    backgroundColor: "#EF4444",
  },

  cameraRecordSquare: {
    width: 26,
    height: 26,
    borderRadius: 6,
    backgroundColor: "#EF4444",
  },

  cameraShutterOuter: {
    width: 78,
    height: 78,
    borderRadius: 39,
    borderWidth: 5,
    borderColor: "#FFFFFF",
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(0,0,0,0.18)",
  },

  cameraShutterInner: {
    width: 60,
    height: 60,
    borderRadius: 30,
    backgroundColor: "#FFFFFF",
  },

  /* Camera */

  cameraScreen: {
    flex: 1,
    backgroundColor: "#000000",
  },

  cameraHeader: {
    minHeight: 60,
    paddingHorizontal: 12,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },

  cameraClose: {
    width: 42,
    height: 42,
    borderRadius: 21,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(255,255,255,0.10)",
  },

  cameraTitle: {
    color: "#FFFFFF",
    fontSize: 16,
    fontWeight: "800",
  },

  cameraSpacer: {
    width: 42,
    height: 42,
  },

  cameraImageArea: {
    flex: 1,
    paddingHorizontal: 14,
    alignItems: "center",
    justifyContent: "center",
  },

  cameraBottom: {
    paddingHorizontal: 12,
    paddingTop: 10,
    flexDirection: "row",
    alignItems: "flex-end",
  },

  cameraCaptionBox: {
    flex: 1,
    minHeight: 46,
    maxHeight: 100,
    paddingHorizontal: 15,
    borderRadius: 23,
    justifyContent: "center",
    backgroundColor: "#1D2939",
  },

  cameraCaptionInput: {
    minHeight: 44,
    maxHeight: 90,
    paddingVertical: 9,
    color: "#FFFFFF",
    fontSize: 14,
  },

  cameraSend: {
    width: 46,
    height: 46,
    marginLeft: 8,
    borderRadius: 23,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#2563EB",
  },

  /* Viewer */

  viewer: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#000000",
  },

  viewerImage: {
    width: "100%",
    height: "100%",
  } as ImageStyle,

  viewerClose: {
    position: "absolute",
    right: 14,
    zIndex: 10,
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(255,255,255,0.12)",
  },

  viewerDownload: {
    position: "absolute",
    alignSelf: "center",
    zIndex: 10,
    minHeight: 40,
    paddingHorizontal: 16,
    borderRadius: 20,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 7,
    backgroundColor: "#FFFFFF",
  },

  viewerDownloadText: {
    color: "#111827",
    fontSize: 12,
    fontWeight: "800",
  },

  /* Error */

  errorContainer: {
    flex: 1,
    paddingHorizontal: 30,
    alignItems: "center",
    justifyContent: "center",
  },

  errorTitle: {
    marginTop: 14,
    fontSize: 20,
    fontWeight: "800",
    textAlign: "center",
  },

  errorText: {
    marginTop: 8,
    fontSize: 14,
    lineHeight: 20,
    textAlign: "center",
  },

  retryButton: {
    minWidth: 130,
    height: 45,
    marginTop: 20,
    paddingHorizontal: 22,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
  },

  retryButtonText: {
    color: "#FFFFFF",
    fontSize: 14,
    fontWeight: "800",
  },
});

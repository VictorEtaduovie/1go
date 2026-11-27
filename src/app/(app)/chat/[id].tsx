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
  BackHandler,
  FlatList,
  Image,
  ImageBackground,
  KeyboardAvoidingView,
  Linking,
  Modal,
  PanResponder,
  Animated,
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
import {
  CameraView,
  useCameraPermissions,
  useMicrophonePermissions,
} from "expo-camera";
import * as Clipboard from "expo-clipboard";
import * as FileSystem from "expo-file-system/legacy";
import { File } from "expo-file-system";
import * as IntentLauncher from "expo-intent-launcher";
import * as DocumentPicker from "expo-document-picker";
import * as ImagePicker from "expo-image-picker";
import * as ImageManipulator from "expo-image-manipulator";
import * as Location from "expo-location";
import * as Sharing from "expo-sharing";
import {
  AudioModule,
  RecordingPresets,
  setAudioModeAsync,
  useAudioPlayer,
  useAudioPlayerStatus,
  useAudioRecorder,
} from "expo-audio";
import { useVideoPlayer, VideoView } from "expo-video";
import { Ionicons } from "@expo/vector-icons";
import { router, useLocalSearchParams, useFocusEffect } from "expo-router";
import {
  SafeAreaView,
  useSafeAreaInsets,
} from "react-native-safe-area-context";

import { supabase } from "@/lib/supabase";
import { themes, type ThemeColors } from "@/theme/colors";
import ChatWallpaper from "@/components/chat/ChatWallpaper";

// Message bubbles can use a custom per-chat accent colour for `primary`.
// All other values continue to come from the active light/dark theme.
type MessageBubbleColors = Omit<ThemeColors, "primary"> & {
  primary: string;
};

type TimeFormatPreference = "12h" | "24h";

type Profile = {
  id: string;
  display_name?: string | null;
  username?: string | null;
  profile_photo_url?: string | null;
  [key: string]: any;
};

type Chat = {
  id: string;
  chat_type?: string | null;
  name?: string | null;
  image_url?: string | null;
  created_by?: string | null;
  created_at: string;
};

type PrivateMeta = {
  replyToId?: string | null;
  replyToSnapshot?: {
    senderName: string;
    body: string;
    type: string;
  } | null;
  reactions?: Record<string, string[]>;
  forwarded?: boolean;
  editedAt?: string | null;
  deleted?: boolean;
  kind?: "document" | "location" | "event" | "call" | null;
  payload?: Record<string, any>;
};

type Message = {
  id: string;
  chat_id: string;
  sender_id: string;
  message_type: "text" | "image" | "audio" | "video" | string;
  rawBody: string | null;
  body: string | null;
  media_url: string | null;
  created_at: string;
  delivered_at: string | null;
  read_at: string | null;
  meta: PrivateMeta;
  sender?: Profile | null;
  optimistic?: boolean;
};

type MediaAsset = {
  uri: string;
  mimeType?: string | null;
  width?: number;
  height?: number;
  name?: string;
};

type ListItem =
  | { kind: "date"; id: string; label: string }
  | { kind: "message"; id: string; message: Message };

type NoticeTone = "info" | "success" | "warning" | "danger";
type ReactionMap = Record<string, Record<string, string[]>>;
type ReactionRow = { message_id: string; user_id: string; emoji: string };

type NoticeState = {
  title: string;
  message: string;
  tone: NoticeTone;
  actionLabel?: string;
  onAction?: () => void;
};

type ConfirmState = {
  title: string;
  message: string;
  confirmLabel: string;
  danger?: boolean;
  onConfirm: () => void | Promise<void>;
};

type ForwardTarget = {
  chatId: string;
  userId: string;
  name: string;
  username: string;
  avatarUrl: string | null;
};

type ActiveCall = {
  id: string;
  chatId: string;
  peerId: string;
  peer: Profile | null;
  callType: "voice" | "video" | "phone";
  status: "calling" | "accepted";
  minimized: boolean;
  createdAt: string;
};

type IncomingCall = {
  id: string;
  chatId: string;
  requesterId: string;
  requester: Profile | null;
  callType: "voice" | "video" | "phone";
};

type PendingMedia = {
  kind: "image" | "video";
  uri: string;
  mimeType?: string | null;
  width?: number;
  height?: number;
  duration?: number;
};

const STORAGE_BUCKET = "private-chat-media";
const SIGNED_URL_SECONDS = 60 * 60;
const MAX_MESSAGES = 300;
const CACHE_LIMIT = 20;
const META_MARKER = "\u20631GO_PRIVATE_META:";
const META_SEPARATOR = "\u2063";
const PROFILE_STORAGE_BUCKET = "profile-media";
const PROFILE_SIGNED_URL_SECONDS = 60 * 60;

let privateCallMutationBusy = false;

const reactionChoices = [
  "❤️",
  "👍",
  "😂",
  "😮",
  "😢",
  "🙏",
  "🔥",
  "👏",
  "😍",
  "🥰",
  "🤣",
  "😊",
  "🎉",
  "💯",
  "✨",
  "💙",
  "💚",
  "💜",
  "🤝",
  "🙌",
  "💪",
  "👀",
  "😎",
  "🤔",
  "😅",
  "😡",
  "🤯",
  "🥳",
  "😭",
  "❤️‍🔥",
  "💔",
  "⭐",
  "🌟",
  "✅",
  "❗",
  "❓",
  "🎯",
  "🚀",
  "🫶",
  "😆",
] as const;

const cache = new Map<
  string,
  {
    chat: Chat | null;
    otherPerson: Profile | null;
    otherAvatarUrl: string | null;
    messages: Message[];
    savedAt: number;
  }
>();

function pickString(value: any, keys: string[], fallback = "") {
  for (const key of keys) {
    const candidate = value?.[key];
    if (typeof candidate === "string" && candidate.trim())
      return candidate.trim();
  }
  return fallback;
}

function profileName(profile: Profile | null | undefined) {
  return pickString(profile, ["display_name", "username"], "User");
}

function profileUsername(profile: Profile | null | undefined) {
  const value = pickString(profile, ["username", "user_name", "handle"], "");
  return value.replace(/^@+/, "");
}

function profileAvatar(profile: Profile | null | undefined) {
  return pickString(profile, ["profile_photo_url"], "") || null;
}

function storagePathFromValue(value: string, bucket = PROFILE_STORAGE_BUCKET) {
  if (!value) return "";

  const markers = [
    `/storage/v1/object/public/${bucket}/`,
    `/storage/v1/object/sign/${bucket}/`,
    `/storage/v1/object/authenticated/${bucket}/`,
  ];

  for (const marker of markers) {
    const markerIndex = value.indexOf(marker);
    if (markerIndex >= 0) {
      const encodedPath = value
        .slice(markerIndex + marker.length)
        .split("?")[0];
      try {
        return decodeURIComponent(encodedPath);
      } catch {
        return encodedPath;
      }
    }
  }

  const bucketPrefix = `${bucket}/`;
  return value.startsWith(bucketPrefix)
    ? value.slice(bucketPrefix.length)
    : value;
}

async function resolveProfileImage(value: string | null) {
  if (!value) return null;
  if (/^https?:\/\//i.test(value)) return value;

  const path = storagePathFromValue(value, PROFILE_STORAGE_BUCKET);
  if (!path) return null;

  const { data, error } = await supabase.storage
    .from(PROFILE_STORAGE_BUCKET)
    .createSignedUrl(path, PROFILE_SIGNED_URL_SECONDS);

  if (error || !data?.signedUrl) return null;
  return data.signedUrl;
}

function encodeBody(body: string, meta: PrivateMeta = {}) {
  const hasMeta = Object.keys(meta).length > 0;
  if (!hasMeta) return body;
  return `${META_MARKER}${encodeURIComponent(JSON.stringify(meta))}${META_SEPARATOR}${body}`;
}

function decodeBody(raw: string | null): {
  body: string | null;
  meta: PrivateMeta;
} {
  if (typeof raw !== "string") return { body: null, meta: {} };
  if (!raw.startsWith(META_MARKER)) return { body: raw, meta: {} };
  const separator = raw.indexOf(META_SEPARATOR, META_MARKER.length);
  if (separator < 0) return { body: raw, meta: {} };
  try {
    const encoded = raw.slice(META_MARKER.length, separator);
    const body = raw.slice(separator + META_SEPARATOR.length);
    const meta = JSON.parse(decodeURIComponent(encoded));
    return { body, meta: meta && typeof meta === "object" ? meta : {} };
  } catch {
    return { body: raw, meta: {} };
  }
}

function displayBody(message: Message) {
  if (message.meta.deleted) return "This message was deleted";
  if (message.meta.kind === "document")
    return message.meta.payload?.name || "Document";
  if (message.meta.kind === "location")
    return message.meta.payload?.label || "Location";
  if (message.meta.kind === "event")
    return message.meta.payload?.title || "Event";
  if (message.meta.kind === "call")
    return message.meta.payload?.label || "Call";
  if (message.message_type === "image") return message.body || "Photo";
  if (message.message_type === "audio") return "Voice message";
  if (message.message_type === "video") return message.body || "Video";
  return message.body || "";
}

function formatTime(value: string, timeFormat: TimeFormatPreference) {
  return new Date(value).toLocaleTimeString([], {
    hour: timeFormat === "24h" ? "2-digit" : "numeric",
    minute: "2-digit",
    hour12: timeFormat === "12h",
  });
}

function createMapsUrl(latitude: unknown, longitude: unknown) {
  if (
    latitude === null ||
    latitude === undefined ||
    longitude === null ||
    longitude === undefined
  ) {
    return null;
  }
  const lat = Number(latitude);
  const lng = Number(longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  return `https://www.google.com/maps/search/?api=1&query=${lat},${lng}`;
}

const MIME_TYPES_BY_EXTENSION: Record<string, string> = {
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
  apk: "application/vnd.android.package-archive",
};

function getAttachmentMimeType(
  fileName: string,
  suppliedMimeType?: string | null,
) {
  const normalizedMime = suppliedMimeType?.trim().toLowerCase();
  if (
    normalizedMime &&
    normalizedMime !== "application/octet-stream" &&
    normalizedMime !== "binary/octet-stream"
  ) {
    return normalizedMime;
  }

  const extension = fileName.split(".").pop()?.toLowerCase() || "";
  return (
    MIME_TYPES_BY_EXTENSION[extension] ||
    normalizedMime ||
    "application/octet-stream"
  );
}

function getSafeAttachmentName(fileName: string, mimeType: string) {
  const cleaned =
    fileName
      .replace(/[<>:"\/\\|?*\u0000-\u001f]/g, "_")
      .trim()
      .replace(/^\.+$/, "") || "shared-file";
  const hasExtension = /\.[a-z0-9]{1,10}$/i.test(cleaned);
  if (hasExtension) return cleaned;

  const knownExtension = Object.entries(MIME_TYPES_BY_EXTENSION).find(
    ([, mappedMime]) => mappedMime === mimeType,
  )?.[0];
  return `${cleaned}${knownExtension ? `.${knownExtension}` : ".bin"}`;
}

const CHAT_IMAGE_MAX_DIMENSION = 2048;
const CHAT_IMAGE_QUALITY = 0.88;
const CHAT_VIDEO_MAX_DIMENSION = 1280;
const CHAT_VIDEO_BITRATE = 2_000_000;

function inferImageMimeType(uri: string, suppliedMimeType?: string | null) {
  const supplied = suppliedMimeType?.trim().toLowerCase();
  if (supplied?.startsWith("image/")) return supplied;

  const cleanUri = uri.split(/[?#]/, 1)[0].toLowerCase();
  if (cleanUri.endsWith(".png")) return "image/png";
  if (cleanUri.endsWith(".webp")) return "image/webp";
  if (cleanUri.endsWith(".gif")) return "image/gif";
  if (cleanUri.endsWith(".heic")) return "image/heic";
  if (cleanUri.endsWith(".heif")) return "image/heif";
  return "image/jpeg";
}

function imageExtensionForMimeType(mimeType: string) {
  const normalized = mimeType.toLowerCase();
  if (normalized.includes("png")) return "png";
  if (normalized.includes("webp")) return "webp";
  if (normalized.includes("gif")) return "gif";
  return "jpg";
}

/**
 * Applies the established 1Go image policy to chat photos and chat wallpapers:
 * 2048 px maximum on the longest edge, JPEG/WebP quality 88%, lossless PNG,
 * animated GIF passthrough, and the original-file fallback on processing errors.
 */
async function optimizeChatImageForUpload(
  asset: MediaAsset,
): Promise<MediaAsset> {
  const originalMimeType = inferImageMimeType(asset.uri, asset.mimeType);

  // Keep animated GIFs intact; a still-image encoder would remove animation.
  if (originalMimeType.includes("gif")) {
    return { ...asset, mimeType: originalMimeType };
  }

  const longestEdge = Math.max(asset.width || 0, asset.height || 0);
  const actions: ImageManipulator.Action[] = [];
  if (longestEdge > CHAT_IMAGE_MAX_DIMENSION) {
    if ((asset.width || 0) >= (asset.height || 0)) {
      actions.push({ resize: { width: CHAT_IMAGE_MAX_DIMENSION } });
    } else {
      actions.push({ resize: { height: CHAT_IMAGE_MAX_DIMENSION } });
    }
  }

  const format = originalMimeType.includes("png")
    ? ImageManipulator.SaveFormat.PNG
    : originalMimeType.includes("webp")
      ? ImageManipulator.SaveFormat.WEBP
      : ImageManipulator.SaveFormat.JPEG;

  try {
    const optimized = await ImageManipulator.manipulateAsync(
      asset.uri,
      actions,
      {
        format,
        compress:
          format === ImageManipulator.SaveFormat.PNG ? 1 : CHAT_IMAGE_QUALITY,
      },
    );

    const mimeType =
      format === ImageManipulator.SaveFormat.PNG
        ? "image/png"
        : format === ImageManipulator.SaveFormat.WEBP
          ? "image/webp"
          : "image/jpeg";

    return {
      ...asset,
      uri: optimized.uri,
      mimeType,
      width: optimized.width,
      height: optimized.height,
    };
  } catch (error) {
    console.warn(
      "[1Go Media] Chat image optimization failed; using original:",
      error,
    );
    return { ...asset, mimeType: originalMimeType };
  }
}

function inferVideoMimeType(uri: string, suppliedMimeType?: string | null) {
  const supplied = suppliedMimeType?.trim().toLowerCase();
  if (supplied?.includes("quicktime")) return "video/quicktime";
  if (supplied?.includes("webm")) return "video/webm";
  if (supplied?.startsWith("video/")) return "video/mp4";
  const cleanUri = uri.split(/[?#]/, 1)[0].toLowerCase();
  if (cleanUri.endsWith(".mov")) return "video/quicktime";
  if (cleanUri.endsWith(".webm")) return "video/webm";
  return "video/mp4";
}

/**
 * Compresses picked and camera-recorded chat videos on both Android and iOS.
 * The output is capped at a 1280 px longest edge (720p landscape equivalent)
 * using H.264/AAC encoding at a target video bitrate of 2 Mbps. Metadata is
 * stripped for privacy. If native compression fails, the original is retained
 * so a compression problem does not prevent the user from sending the video.
 */
async function optimizeChatVideoForUpload(
  uri: string,
  suppliedMimeType?: string | null,
): Promise<{ uri: string; mimeType: string; compressed: boolean }> {
  const originalMimeType = inferVideoMimeType(uri, suppliedMimeType);

  try {
    // Load the native compressor only when video compression is requested.
    // This prevents a missing NitroModules native implementation from
    // crashing Expo Router while it is importing this chat screen.
    const { Video: VideoCompressor } = await import("react-native-compressor");
    const optimizedUri = await VideoCompressor.compress(uri, {
      compressionMethod: "manual",
      maxSize: CHAT_VIDEO_MAX_DIMENSION,
      bitrate: CHAT_VIDEO_BITRATE,
      minimumFileSizeForCompress: 0,
      preserveMetadata: false,
    });

    if (!optimizedUri) {
      throw new Error("The video compressor returned an empty file path.");
    }

    return {
      uri: optimizedUri,
      mimeType: "video/mp4",
      compressed: true,
    };
  } catch (error) {
    console.warn(
      "[1Go Media] Chat video compression failed; using original:",
      error,
    );
    return { uri, mimeType: originalMimeType, compressed: false };
  }
}

function formatCallElapsed(totalSeconds: number): string {
  const safeSeconds = Math.max(0, Math.floor(totalSeconds || 0));
  const hours = Math.floor(safeSeconds / 3600);
  const minutes = Math.floor((safeSeconds % 3600) / 60);
  const seconds = safeSeconds % 60;

  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
  }

  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

function formatDate(value: string) {
  return new Date(value).toLocaleDateString([], {
    day: "numeric",
    month: "short",
  });
}

function dateKey(value: string) {
  return new Date(value).toDateString();
}

function dateLabel(value: string) {
  const date = new Date(value);
  const today = new Date();
  const yesterday = new Date();
  yesterday.setDate(today.getDate() - 1);
  if (date.toDateString() === today.toDateString()) return "Today";
  if (date.toDateString() === yesterday.toDateString()) return "Yesterday";
  return date.toLocaleDateString([], {
    day: "numeric",
    month: "long",
    year: "numeric",
  });
}

function isEmojiOnly(value: string) {
  const trimmed = value.trim();
  if (!trimmed) return false;
  let found = false;
  for (const char of trimmed) {
    const code = char.codePointAt(0);
    if (
      !code ||
      code === 0xfe0f ||
      code === 0x200d ||
      (code >= 0x1f3fb && code <= 0x1f3ff)
    )
      continue;
    if (!(
      (code >= 0x1f000 && code <= 0x1faff) ||
      (code >= 0x2600 && code <= 0x27ff)
    ))
      return false;
    found = true;
  }
  return found;
}

function normalizeMessage(row: any, profile?: Profile | null): Message {
  const decoded = decodeBody(row.message_body ?? null);
  return {
    id: row.id,
    chat_id: row.chat_id,
    sender_id: row.sender_id,
    message_type: row.message_type,
    rawBody: row.message_body ?? null,
    body: decoded.body,
    media_url: row.media_url ?? null,
    created_at: row.created_at,
    delivered_at: row.delivered_at ?? null,
    read_at: row.read_at ?? null,
    meta: decoded.meta,
    sender: profile ?? null,
  };
}

function makeOptimisticMessage(params: {
  chatId: string;
  senderId: string;
  type: string;
  body: string | null;
  mediaUrl?: string | null;
  sender: Profile | null;
  replyTo?: {
    id: string;
    senderName: string;
    body: string;
    type: string;
  } | null;
}) {
  const tempId = `optimistic-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const meta: PrivateMeta = params.replyTo
    ? { replyToId: params.replyTo.id, replyToSnapshot: params.replyTo }
    : {};
  return normalizeMessage(
    {
      id: tempId,
      chat_id: params.chatId,
      sender_id: params.senderId,
      message_type: params.type,
      message_body: encodeBody(params.body || "", meta),
      media_url: params.mediaUrl ?? null,
      created_at: new Date().toISOString(),
      read_at: null,
    },
    params.sender,
  );
}

async function signMedia(value: string | null) {
  if (!value) return null;
  const rawValue = value.trim();
  if (!rawValue) return null;

  const hasPrivateChatStorageMarker = [
    `/storage/v1/object/public/${STORAGE_BUCKET}/`,
    `/storage/v1/object/sign/${STORAGE_BUCKET}/`,
    `/storage/v1/object/authenticated/${STORAGE_BUCKET}/`,
  ].some((marker) => rawValue.includes(marker));

  // External URLs can be used as-is. Supabase URLs for our private bucket are
  // re-signed so old/expired links and stored storage paths still work.
  if (/^https?:\/\//i.test(rawValue) && !hasPrivateChatStorageMarker) {
    return rawValue;
  }

  const objectPath = storagePathFromValue(rawValue, STORAGE_BUCKET);
  if (!objectPath) return null;

  const { data, error } = await supabase.storage
    .from(STORAGE_BUCKET)
    .createSignedUrl(objectPath, SIGNED_URL_SECONDS);
  if (error || !data?.signedUrl) {
    console.warn("[1Go] Media URL error:", error?.message || objectPath);
    return null;
  }
  return data.signedUrl;
}

async function uploadBinary(
  uri: string,
  path: string,
  contentType: string,
  minimumBytes = 1,
) {
  if (!uri) {
    throw new Error("The selected file has no local URI.");
  }

  let arrayBuffer: ArrayBuffer | null = null;
  let fileReadError: unknown = null;

  // Match the working room-chat upload flow: read the actual native file
  // with Expo's File API before uploading it to Supabase Storage.
  try {
    const localFile = new File(uri);
    arrayBuffer = await localFile.arrayBuffer();
  } catch (error) {
    fileReadError = error;
  }

  // Some Android content:// providers are exposed more reliably through fetch.
  // Keep this fallback, but never upload an empty response.
  if (!arrayBuffer?.byteLength) {
    try {
      const response = await fetch(uri);
      if (!response.ok) {
        throw new Error(`Local file read failed (${response.status}).`);
      }
      const fallbackBuffer = await response.arrayBuffer();
      if (fallbackBuffer.byteLength) arrayBuffer = fallbackBuffer;
    } catch (fallbackError: any) {
      if (!arrayBuffer?.byteLength) {
        const reason =
          fallbackError?.message ||
          (fileReadError instanceof Error ? fileReadError.message : "");
        throw new Error(
          reason || "The selected file could not be read from this device.",
        );
      }
    }
  }

  if (!arrayBuffer?.byteLength || arrayBuffer.byteLength < minimumBytes) {
    throw new Error(
      `The selected file is empty or incomplete (${arrayBuffer?.byteLength || 0} bytes).`,
    );
  }

  const { error } = await supabase.storage
    .from(STORAGE_BUCKET)
    .upload(path, arrayBuffer, {
      contentType,
      cacheControl: "3600",
      upsert: false,
    });
  if (error) throw error;
  return path;
}

function AudioBubble({
  uri,
  own,
  colors,
  fallbackDuration = 0,
}: {
  uri: string;
  own: boolean;
  colors: MessageBubbleColors;
  fallbackDuration?: number;
}) {
  const player = useAudioPlayer(uri || null, {
    updateInterval: 100,
    downloadFirst: true,
  });
  const status = useAudioPlayerStatus(player);

  const duration = Math.max(
    Number(status.duration || 0),
    Number(fallbackDuration || 0),
  );
  const currentTime = Math.min(
    Math.max(0, Number(status.currentTime || 0)),
    duration || Number.MAX_SAFE_INTEGER,
  );
  const [isScrubbing, setIsScrubbing] = useState(false);
  const [scrubTime, setScrubTime] = useState(0);
  const trackRef = useRef<View | null>(null);
  const trackPageX = useRef(0);
  const trackWidth = useRef(0);
  const durationRef = useRef(duration);
  const playingRef = useRef(Boolean(status.playing));
  const wasPlayingBeforeScrub = useRef(false);

  durationRef.current = duration;
  playingRef.current = Boolean(status.playing);

  const displayedTime = isScrubbing ? scrubTime : currentTime;
  const progress =
    duration > 0 ? Math.max(0, Math.min(1, displayedTime / duration)) : 0;

  const formatSeconds = (value: number) => {
    const safe = Math.max(0, Math.floor(Number(value) || 0));
    return `${Math.floor(safe / 60)}:${String(safe % 60).padStart(2, "0")}`;
  };

  const getTimeFromPageX = useCallback((pageX: number) => {
    const width = trackWidth.current;
    const totalDuration = durationRef.current;
    if (width <= 0 || totalDuration <= 0) return 0;
    const relativeX = Math.max(0, Math.min(width, pageX - trackPageX.current));
    return (relativeX / width) * totalDuration;
  }, []);

  const updateScrubPreview = useCallback(
    (pageX: number) => {
      setScrubTime(getTimeFromPageX(pageX));
    },
    [getTimeFromPageX],
  );

  const finishScrubbing = useCallback(
    (pageX: number) => {
      const nextTime = getTimeFromPageX(pageX);
      setScrubTime(nextTime);
      setIsScrubbing(false);
      if (durationRef.current <= 0) return;

      void player
        .seekTo(nextTime)
        .then(() => {
          if (wasPlayingBeforeScrub.current) player.play();
        })
        .catch((error) => {
          console.warn("[1Go Audio] Could not seek private voice note:", error);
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

  const togglePlayback = useCallback(async () => {
    if (status.playing) {
      player.pause();
      return;
    }

    try {
      await setAudioModeAsync({
        playsInSilentMode: true,
        allowsRecording: false,
      });

      const hasFinished =
        Boolean(status.didJustFinish) ||
        (duration > 0 && currentTime >= duration - 0.15);
      if (hasFinished) await player.seekTo(0);
      player.play();
    } catch (error) {
      console.warn("[1Go Audio] Could not start private voice note:", error);
    }
  }, [currentTime, duration, player, status.didJustFinish, status.playing]);

  return (
    <View
      style={[
        styles.audioBubble,
        {
          backgroundColor: own ? colors.primary : colors.surface,
          borderColor: own ? colors.primary : colors.border,
        },
      ]}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={
          status.playing ? "Pause voice note" : "Play voice note"
        }
        onPress={() => void togglePlayback()}
        style={[
          styles.audioPlay,
          {
            backgroundColor: own
              ? "rgba(255,255,255,.18)"
              : colors.disabledBackground,
          },
        ]}
      >
        <Ionicons
          name={status.playing ? "pause" : "play"}
          size={15}
          color={own ? "#FFFFFF" : colors.primary}
        />
      </Pressable>

      <View style={[styles.audioContent, { flex: 1, minWidth: 0 }]}>
        <View style={styles.audioTitleLine}>
          <Text
            numberOfLines={1}
            ellipsizeMode="tail"
            style={[
              styles.audioTitle,
              {
                color: own ? "#FFFFFF" : colors.textPrimary,
                flex: 1,
                flexShrink: 1,
                minWidth: 0,
              },
            ]}
          >
            Voice message
          </Text>
          <Text
            numberOfLines={1}
            style={[
              styles.audioTime,
              {
                flexShrink: 0,
                marginLeft: 6,
                minWidth: 54,
                textAlign: "right",
                color: own ? "rgba(255,255,255,.82)" : colors.textSecondary,
                fontVariant: ["tabular-nums"],
              },
            ]}
          >
            {formatSeconds(displayedTime)} / {formatSeconds(duration)}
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
          accessibilityLabel="Voice note playback position"
          accessibilityValue={{
            min: 0,
            max: Math.round(duration),
            now: Math.round(displayedTime),
            text: `${formatSeconds(displayedTime)} of ${formatSeconds(duration)}`,
          }}
          style={{
            height: 24,
            marginTop: 1,
            justifyContent: "center",
          }}
        >
          <View
            pointerEvents="none"
            style={{
              height: 4,
              borderRadius: 4,
              backgroundColor: own
                ? "rgba(255,255,255,.25)"
                : colors.disabledBackground,
              overflow: "visible",
            }}
          >
            <View
              style={{
                width: `${progress * 100}%`,
                height: 4,
                borderRadius: 4,
                backgroundColor: own ? "#FFFFFF" : colors.primary,
              }}
            />
          </View>
          <View
            pointerEvents="none"
            style={{
              position: "absolute",
              left: `${progress * 100}%`,
              width: 10,
              height: 10,
              marginLeft: -5,
              borderRadius: 5,
              backgroundColor: own ? "#FFFFFF" : colors.primary,
              borderWidth: 2,
              borderColor: own ? colors.primary : colors.surface,
            }}
          />
        </View>
      </View>
    </View>
  );
}

function VideoBubble({
  uri,
  own,
  colors,
}: {
  uri: string;
  own: boolean;
  colors: MessageBubbleColors;
}) {
  const player = useVideoPlayer(uri);
  return (
    <View
      style={[
        styles.videoBubble,
        {
          backgroundColor: own ? colors.primary : colors.surface,
          borderColor: colors.border,
        },
      ]}
    >
      <VideoView
        player={player}
        style={styles.videoView}
        contentFit="contain"
      />
    </View>
  );
}

function PreviewVideo({ uri }: { uri: string }) {
  const player = useVideoPlayer(uri, (instance) => {
    instance.loop = false;
  });

  return (
    <VideoView
      player={player}
      style={styles.previewVideo}
      contentFit="contain"
    />
  );
}

const MessageBubble = memo(function MessageBubble({
  item,
  own,
  colors,
  themePrimaryColor,
  timeFormat,
  mediaUrl,
  onLongPress,
  onReply,
  onImage,
  onLocation,
  onDocument,
}: {
  item: Message;
  own: boolean;
  colors: MessageBubbleColors;
  themePrimaryColor: string;
  timeFormat: TimeFormatPreference;
  mediaUrl: string | null;
  onLongPress: (item: Message) => void;
  onReply: (item: Message) => void;
  onImage: (item: Message, url: string) => void;
  onLocation: (url: string, latitude?: unknown, longitude?: unknown) => void;
  onDocument: (item: Message) => void;
}) {
  const gestureStart = useRef({ x: 0, y: 0 });
  const replyTriggered = useRef(false);
  const body = displayBody(item);
  const { width: viewportWidth } = useWindowDimensions();
  const [imageSize, setImageSize] = useState({ width: 0, height: 0 });
  const imageFrame = useMemo(() => {
    const maxWidth = Math.min(viewportWidth * 0.72, 300);
    const maxHeight = 420;
    if (!imageSize.width || !imageSize.height) {
      return {
        width: Math.min(maxWidth, 300),
        height: Math.min(maxHeight, 220),
      };
    }
    const ratio = imageSize.width / imageSize.height;
    let width = maxWidth;
    let height = width / ratio;
    if (height > maxHeight) {
      height = maxHeight;
      width = height * ratio;
    }
    return { width: Math.max(1, width), height: Math.max(1, height) };
  }, [imageSize, viewportWidth]);
  const standaloneMedia =
    !item.meta.deleted &&
    ["image", "audio", "video"].includes(item.message_type);
  const emoji =
    item.message_type === "text" && !item.meta.deleted && isEmojiOnly(body);
  const reactions = item.meta.reactions || {};
  const reply = item.meta.replyToSnapshot;
  const activity =
    item.message_type === "text" && item.meta.kind ? item.meta : null;

  const responder = useMemo(
    () => ({
      onStartShouldSetResponder: () => false,
      onMoveShouldSetResponder: (e: any) => {
        const dx = e.nativeEvent.pageX - gestureStart.current.x;
        const dy = e.nativeEvent.pageY - gestureStart.current.y;
        return dx < -16 && Math.abs(dx) > Math.abs(dy) * 1.2;
      },
      onResponderGrant: (e: any) => {
        gestureStart.current = {
          x: e.nativeEvent.pageX,
          y: e.nativeEvent.pageY,
        };
        replyTriggered.current = false;
      },
      onResponderMove: (e: any) => {
        const dx = e.nativeEvent.pageX - gestureStart.current.x;
        if (dx < -55 && !replyTriggered.current) {
          replyTriggered.current = true;
          onReply(item);
        }
      },
      onResponderRelease: () => {
        replyTriggered.current = false;
      },
      onResponderTerminate: () => {
        replyTriggered.current = false;
      },
    }),
    [item, onReply],
  );

  const reactionPills = Object.entries(reactions).filter(
    ([, users]) => Array.isArray(users) && users.length,
  );

  return (
    <View
      {...responder}
      style={[styles.messageRow, own ? styles.rowOwn : styles.rowOther]}
    >
      <Pressable
        onLongPress={() => onLongPress(item)}
        delayLongPress={380}
        style={[
          styles.messageBubble,
          standaloneMedia && styles.mediaMessageBubble,
          emoji && styles.emojiBubble,
          {
            backgroundColor: standaloneMedia
              ? "transparent"
              : own
                ? colors.primary
                : colors.surface,
            borderColor: standaloneMedia
              ? "transparent"
              : own
                ? colors.primary
                : colors.border,
          },
        ]}
      >
        {reply ? (
          <View
            style={[
              styles.replyPreview,
              {
                borderLeftColor: own ? "rgba(255,255,255,.75)" : colors.primary,
              },
            ]}
          >
            <Text
              style={[
                styles.replyName,
                { color: own ? "#fff" : colors.primary },
              ]}
              numberOfLines={1}
            >
              {reply.senderName}
            </Text>
            <Text
              style={[
                styles.replyBody,
                { color: own ? "rgba(255,255,255,.78)" : colors.textSecondary },
              ]}
              numberOfLines={1}
            >
              {reply.body}
            </Text>
          </View>
        ) : null}

        {item.meta.deleted ? (
          <Text
            style={[
              styles.deletedText,
              { color: own ? "rgba(255,255,255,.75)" : colors.textSecondary },
            ]}
          >
            This message was deleted
          </Text>
        ) : item.message_type === "image" ? (
          <Pressable
            disabled={!mediaUrl}
            onPress={() => {
              if (mediaUrl) onImage(item, mediaUrl);
            }}
          >
            {mediaUrl ? (
              <Image
                source={{ uri: mediaUrl, cache: "force-cache" }}
                style={[styles.imageMessage, imageFrame]}
                resizeMode="contain"
                fadeDuration={0}
                onLoad={(event) => {
                  const source = event.nativeEvent.source;
                  if (source?.width > 0 && source?.height > 0) {
                    setImageSize({
                      width: source.width,
                      height: source.height,
                    });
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
                <ActivityIndicator size="small" color={colors.textSecondary} />
              </View>
            )}
            {item.body?.trim() ? (
              <View
                style={[
                  styles.captionContainer,
                  {
                    backgroundColor: own ? colors.primary : colors.surface,
                    borderColor: own ? colors.primary : colors.border,
                  },
                ]}
              >
                <Text
                  style={[
                    styles.caption,
                    { color: own ? "#fff" : colors.textPrimary },
                  ]}
                >
                  {item.body.trim()}
                </Text>
              </View>
            ) : null}
          </Pressable>
        ) : item.message_type === "audio" ? (
          mediaUrl ? (
            <AudioBubble
              uri={mediaUrl}
              own={own}
              colors={colors}
              fallbackDuration={Number(
                item.meta.payload?.audioDurationSeconds ??
                  item.meta.payload?.durationSeconds ??
                  item.meta.payload?.duration ??
                  0,
              )}
            />
          ) : (
            <View
              style={[
                styles.audioBubble,
                {
                  backgroundColor: own ? colors.primary : colors.surface,
                  borderColor: own ? colors.primary : colors.border,
                },
              ]}
            >
              <View style={styles.audioPlay}>
                <ActivityIndicator
                  size="small"
                  color={own ? "#fff" : colors.primary}
                />
              </View>
              <Text
                style={[
                  styles.audioTitle,
                  { color: own ? "#fff" : colors.textPrimary },
                ]}
                numberOfLines={1}
              >
                Loading voice message…
              </Text>
            </View>
          )
        ) : item.message_type === "video" ? (
          mediaUrl ? (
            <VideoBubble uri={mediaUrl} own={own} colors={colors} />
          ) : (
            <View
              style={[
                styles.videoBubble,
                styles.videoPlaceholder,
                {
                  width: 250,
                  height: 190,
                  backgroundColor: colors.disabledBackground,
                  borderColor: colors.border,
                },
              ]}
            >
              <ActivityIndicator size="small" color={colors.textSecondary} />
            </View>
          )
        ) : activity?.kind === "location" ? (
          <Pressable
            onPress={() => {
              const url =
                createMapsUrl(
                  activity.payload?.latitude,
                  activity.payload?.longitude,
                ) || activity.payload?.url;
              if (typeof url === "string" && url) {
                onLocation(
                  url,
                  activity.payload?.latitude,
                  activity.payload?.longitude,
                );
              }
            }}
            style={styles.locationCard}
          >
            <Ionicons
              name="location"
              size={24}
              color={own ? "#fff" : colors.primary}
            />
            <View style={{ flex: 1 }}>
              <Text
                style={[
                  styles.activityTitle,
                  { color: own ? "#fff" : colors.textPrimary },
                ]}
              >
                Shared location
              </Text>
              <Text
                style={[
                  styles.activitySub,
                  {
                    color: own ? "rgba(255,255,255,.75)" : colors.textSecondary,
                  },
                ]}
                numberOfLines={2}
              >
                {activity.payload?.label || "Location"}
              </Text>
            </View>
          </Pressable>
        ) : activity?.kind === "document" ? (
          <Pressable
            onPress={() => onDocument(item)}
            style={styles.locationCard}
            accessibilityRole="button"
            accessibilityLabel={`Open ${activity.payload?.name || "attachment"}`}
          >
            <Ionicons
              name="document-text-outline"
              size={24}
              color={own ? "#fff" : colors.primary}
            />
            <View style={{ flex: 1 }}>
              <Text
                style={[
                  styles.activityTitle,
                  { color: own ? "#fff" : colors.textPrimary },
                ]}
              >
                Document
              </Text>
              <Text
                style={[
                  styles.activitySub,
                  {
                    color: own ? "rgba(255,255,255,.75)" : colors.textSecondary,
                  },
                ]}
                numberOfLines={2}
              >
                {activity.payload?.name || "File"}
              </Text>
            </View>
          </Pressable>
        ) : activity?.kind === "event" ? (
          <View style={styles.eventCard}>
            <Ionicons
              name="calendar-outline"
              size={24}
              color={own ? "#fff" : colors.primary}
            />
            <View style={{ flex: 1 }}>
              <Text
                style={[
                  styles.activityTitle,
                  { color: own ? "#fff" : colors.textPrimary },
                ]}
              >
                {activity.payload?.title || "Event"}
              </Text>
              <Text
                style={[
                  styles.activitySub,
                  {
                    color: own ? "rgba(255,255,255,.75)" : colors.textSecondary,
                  },
                ]}
              >
                {activity.payload?.when || "Scheduled event"}
              </Text>
            </View>
          </View>
        ) : activity?.kind === "call" ? (
          <View style={styles.locationCard}>
            <Ionicons
              name={
                activity.payload?.type === "video"
                  ? "videocam-outline"
                  : "call-outline"
              }
              size={24}
              color={own ? "#fff" : colors.primary}
            />
            <View style={{ flex: 1 }}>
              <Text
                style={[
                  styles.activityTitle,
                  { color: own ? "#fff" : colors.textPrimary },
                ]}
              >
                {activity.payload?.label || "Call"}
              </Text>
              <Text
                style={[
                  styles.activitySub,
                  {
                    color: own ? "rgba(255,255,255,.75)" : colors.textSecondary,
                  },
                ]}
              >
                {activity.payload?.status || "Call activity"}
              </Text>
            </View>
          </View>
        ) : emoji ? (
          <Text style={styles.emojiMessage}>{body}</Text>
        ) : (
          <Text
            style={[
              styles.bodyText,
              { color: own ? "#fff" : colors.textPrimary },
            ]}
          >
            {body}
          </Text>
        )}

        {!item.meta.deleted && item.meta.editedAt ? (
          <Text
            style={[
              styles.editedText,
              {
                color: standaloneMedia
                  ? colors.textSecondary
                  : own
                    ? "rgba(255,255,255,.65)"
                    : colors.textSecondary,
              },
            ]}
          >
            edited
          </Text>
        ) : null}

        <View style={styles.messageFooter}>
          <Text
            style={[
              styles.messageTime,
              {
                color: standaloneMedia
                  ? colors.textSecondary
                  : own
                    ? "rgba(255,255,255,.72)"
                    : colors.textSecondary,
              },
            ]}
          >
            {formatTime(item.created_at, timeFormat)}
          </Text>
          {own ? (
            <Ionicons
              name={
                item.read_at || item.delivered_at
                  ? "checkmark-done-outline"
                  : "checkmark-outline"
              }
              size={15}
              color={item.read_at ? themePrimaryColor : colors.textSecondary}
            />
          ) : null}
        </View>

        {reactionPills.length ? (
          <View style={styles.reactionSummary}>
            {reactionPills.map(([emojiValue, users]) => (
              <View
                key={emojiValue}
                style={[
                  styles.reactionPill,
                  {
                    backgroundColor: own
                      ? "rgba(255,255,255,.16)"
                      : colors.background,
                    borderColor: own ? "rgba(255,255,255,.25)" : colors.border,
                  },
                ]}
              >
                <Text style={styles.reactionEmoji}>{emojiValue}</Text>
                <Text
                  style={[
                    styles.reactionCount,
                    { color: own ? "#fff" : colors.textSecondary },
                  ]}
                >
                  {users.length}
                </Text>
              </View>
            ))}
          </View>
        ) : null}
      </Pressable>
    </View>
  );
});

export default function PrivateChatScreen() {
  const scheme = useColorScheme();
  const colors: ThemeColors =
    scheme === "dark" ? themes.electricAzure.dark : themes.electricAzure.light;
  const insets = useSafeAreaInsets();
  const { width: screenWidth } = useWindowDimensions();
  const { id } = useLocalSearchParams<{ id: string }>();
  const chatId = Array.isArray(id) ? id[0] : id;
  const [timeFormat, setTimeFormat] = useState<TimeFormatPreference>("12h");

  const [chat, setChat] = useState<Chat | null>(null);
  const [otherPerson, setOtherPerson] = useState<Profile | null>(null);
  const [otherAvatarUrl, setOtherAvatarUrl] = useState<string | null>(null);
  const [currentUserId, setCurrentUserId] = useState<string | null>(null);
  const [currentProfile, setCurrentProfile] = useState<Profile | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [loading, setLoading] = useState(true);
  const [messageText, setMessageText] = useState("");
  const [otherActivity, setOtherActivity] = useState<
    "typing" | "recording" | null
  >(null);
  const otherActivityTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );
  const [viewEyeVisible, setViewEyeVisible] = useState(false);
  const viewEyeTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const viewEyeOpacity = useRef(new Animated.Value(0)).current;
  const viewEyeOffsetY = useRef(new Animated.Value(-3)).current;
  const viewEyePupilX = useRef(new Animated.Value(0)).current;
  const viewEyeScaleY = useRef(new Animated.Value(1)).current;
  const chatScreenFocusedRef = useRef(false);
  const viewAnnouncementSentForFocusRef = useRef(false);
  const typingIdleTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );
  const recordingActivityHeartbeatRef = useRef<ReturnType<
    typeof setInterval
  > | null>(null);
  const outgoingActivityRef = useRef<"idle" | "typing" | "recording">("idle");
  const lastActivityBroadcastAtRef = useRef(0);
  const [sending, setSending] = useState(false);
  const [recording, setRecording] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const recordingStartedAt = useRef<number | null>(null);
  const recorderActionInProgress = useRef(false);
  const [cameraVisible, setCameraVisible] = useState(false);
  const [cameraMode, setCameraMode] = useState<"photo" | "video">("photo");
  const [cameraFacing, setCameraFacing] = useState<"front" | "back">("back");
  const [videoRecording, setVideoRecording] = useState(false);
  const [cameraReady, setCameraReady] = useState(false);
  const cameraLongPressRef = useRef(false);
  const videoStartedAtRef = useRef<number | null>(null);
  const [selectedMessage, setSelectedMessage] = useState<Message | null>(null);
  const [editingMessage, setEditingMessage] = useState<Message | null>(null);
  const [replyingTo, setReplyingTo] = useState<Message | null>(null);
  const [imagePreview, setImagePreview] = useState<string | null>(null);
  const [searchVisible, setSearchVisible] = useState(false);
  const [searchText, setSearchText] = useState("");
  const [searchIndex, setSearchIndex] = useState(0);
  const [menuVisible, setMenuVisible] = useState(false);
  const menuSheetTranslateY = useRef(new Animated.Value(0)).current;
  const menuSheetPanResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => false,
        onMoveShouldSetPanResponder: (_event, gesture) =>
          gesture.dy > 5 && Math.abs(gesture.dy) > Math.abs(gesture.dx),
        onPanResponderMove: (_event, gesture) => {
          if (gesture.dy > 0) menuSheetTranslateY.setValue(gesture.dy);
        },
        onPanResponderRelease: (_event, gesture) => {
          if (gesture.dy > 90 || gesture.vy > 0.8) {
            Animated.timing(menuSheetTranslateY, {
              toValue: 500,
              duration: 170,
              useNativeDriver: true,
            }).start(() => {
              menuSheetTranslateY.setValue(0);
              setMenuVisible(false);
            });
          } else {
            Animated.spring(menuSheetTranslateY, {
              toValue: 0,
              useNativeDriver: true,
              bounciness: 3,
            }).start();
          }
        },
        onPanResponderTerminate: () => {
          Animated.spring(menuSheetTranslateY, {
            toValue: 0,
            useNativeDriver: true,
          }).start();
        },
      }),
    [menuSheetTranslateY],
  );
  const [attachmentVisible, setAttachmentVisible] = useState(false);
  const [eventVisible, setEventVisible] = useState(false);
  const [eventTitle, setEventTitle] = useState("");
  const [eventWhen, setEventWhen] = useState("");
  const [emojiVisible, setEmojiVisible] = useState(false);
  const [editMessageValue, setEditMessageValue] = useState("");
  const [editVisible, setEditVisible] = useState(false);
  const [incomingCall, setIncomingCall] = useState<IncomingCall | null>(null);
  const [activeCall, setActiveCall] = useState<ActiveCall | null>(null);
  const [callElapsedSeconds, setCallElapsedSeconds] = useState(0);
  const [callBusy, setCallBusy] = useState(false);
  const callActionLockRef = useRef(false);
  const activeCallStartedAtRef = useRef<number | null>(null);
  const [floatingDate, setFloatingDate] = useState("");
  const [showJump, setShowJump] = useState(false);
  const [mediaUrls, setMediaUrls] = useState<Record<string, string>>({});
  const [pendingMedia, setPendingMedia] = useState<PendingMedia | null>(null);
  const [mediaCaption, setMediaCaption] = useState("");
  const [cameraChoiceVisible, setCameraChoiceVisible] = useState(false);
  const autoRecordVideoRef = useRef(false);
  const [deleteChoiceMessage, setDeleteChoiceMessage] =
    useState<Message | null>(null);
  const hiddenForMeRef = useRef<Set<string>>(new Set());
  const [blockedByMe, setBlockedByMe] = useState(false);
  const [blockedByThem, setBlockedByThem] = useState(false);
  const [themeVisible, setThemeVisible] = useState(false);
  const [chatAccent, setChatAccent] = useState<string | null>(null);
  const messageColors = useMemo<MessageBubbleColors>(
    () =>
      ({
        ...colors,
        primary: chatAccent ?? colors.primary,
      }) as MessageBubbleColors,
    [colors, chatAccent],
  );
  const [chatBackgroundColor, setChatBackgroundColor] = useState<string | null>(
    null,
  );
  const [chatWallpaperUrl, setChatWallpaperUrl] = useState<string | null>(null);
  const [notice, setNotice] = useState<NoticeState | null>(null);
  const noticeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [confirmDialog, setConfirmDialog] = useState<ConfirmState | null>(null);
  const [forwardVisible, setForwardVisible] = useState(false);
  const [forwardMessageTarget, setForwardMessageTarget] =
    useState<Message | null>(null);
  const [forwardTargets, setForwardTargets] = useState<ForwardTarget[]>([]);
  const [forwardSearch, setForwardSearch] = useState("");
  const [forwardLoading, setForwardLoading] = useState(false);
  const [messageReactions, setMessageReactions] = useState<ReactionMap>({});

  const listRef = useRef<FlatList<ListItem> | null>(null);
  const cameraRef = useRef<CameraView | null>(null);
  const audioRecorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);
  const [cameraPermission, requestCameraPermission] = useCameraPermissions();
  const [microphonePermission, requestMicrophonePermission] =
    useMicrophonePermissions();

  const currentUserRef = useRef<string | null>(null);
  const messageEventsDuringLoadRef = useRef(new Map<string, Message>());
  const initialMessagesLoadedRef = useRef(false);
  const channelRef = useRef<any>(null);

  const publishChatViewed = useCallback(() => {
    const channel = channelRef.current;
    const userId = currentUserRef.current;
    if (
      !chatId ||
      !userId ||
      !channel ||
      !chatScreenFocusedRef.current ||
      viewAnnouncementSentForFocusRef.current
    ) {
      return;
    }

    viewAnnouncementSentForFocusRef.current = true;
    void channel
      .send({
        type: "broadcast",
        event: "private_chat_viewed",
        payload: { user_id: userId, sent_at: Date.now() },
      })
      .then((result: unknown) => {
        if (result === "error" || result === "timed out") {
          console.warn("[1Go] Private chat view broadcast failed:", result);
        }
      })
      .catch((error: unknown) => {
        console.warn("[1Go] Private chat view broadcast failed:", error);
      });
  }, [chatId]);

  const publishPrivateReadReceipt = useCallback(
    (messageIds: string[], readAt: string) => {
      const channel = channelRef.current;
      const userId = currentUserRef.current;
      const uniqueIds = Array.from(new Set(messageIds.filter(Boolean)));
      if (!channel || !userId || !uniqueIds.length) return;

      void channel
        .send({
          type: "broadcast",
          event: "private_message_read_receipt",
          payload: {
            user_id: userId,
            message_ids: uniqueIds,
            read_at: readAt,
            sent_at: Date.now(),
          },
        })
        .then((result: unknown) => {
          if (result === "error" || result === "timed out") {
            console.warn(
              "[1Go] Private read-receipt broadcast failed:",
              result,
            );
          }
        })
        .catch((error: unknown) => {
          console.warn("[1Go] Private read-receipt broadcast failed:", error);
        });
    },
    [],
  );

  const showPeerViewedEye = useCallback(() => {
    if (viewEyeTimeoutRef.current) {
      clearTimeout(viewEyeTimeoutRef.current);
      viewEyeTimeoutRef.current = null;
    }

    viewEyeOpacity.stopAnimation();
    viewEyeOffsetY.stopAnimation();
    viewEyePupilX.stopAnimation();
    viewEyeScaleY.stopAnimation();
    viewEyeOpacity.setValue(0);
    viewEyeOffsetY.setValue(-3);
    viewEyePupilX.setValue(0);
    viewEyeScaleY.setValue(1);
    setViewEyeVisible(true);

    Animated.parallel([
      Animated.timing(viewEyeOpacity, {
        toValue: 1,
        duration: 125,
        useNativeDriver: true,
      }),
      Animated.timing(viewEyeOffsetY, {
        toValue: 0,
        duration: 145,
        useNativeDriver: true,
      }),
    ]).start();

    Animated.sequence([
      Animated.delay(90),
      Animated.timing(viewEyePupilX, {
        toValue: -4,
        duration: 145,
        useNativeDriver: true,
      }),
      Animated.timing(viewEyePupilX, {
        toValue: 4,
        duration: 225,
        useNativeDriver: true,
      }),
      Animated.timing(viewEyePupilX, {
        toValue: 0,
        duration: 140,
        useNativeDriver: true,
      }),
      Animated.delay(75),
      Animated.timing(viewEyeScaleY, {
        toValue: 0.12,
        duration: 65,
        useNativeDriver: true,
      }),
      Animated.timing(viewEyeScaleY, {
        toValue: 1,
        duration: 105,
        useNativeDriver: true,
      }),
      Animated.delay(75),
      Animated.timing(viewEyeScaleY, {
        toValue: 0.12,
        duration: 55,
        useNativeDriver: true,
      }),
      Animated.timing(viewEyeScaleY, {
        toValue: 1,
        duration: 95,
        useNativeDriver: true,
      }),
    ]).start();

    viewEyeTimeoutRef.current = setTimeout(() => {
      viewEyeTimeoutRef.current = null;
      Animated.parallel([
        Animated.timing(viewEyeOpacity, {
          toValue: 0,
          duration: 175,
          useNativeDriver: true,
        }),
        Animated.timing(viewEyeOffsetY, {
          toValue: -3,
          duration: 175,
          useNativeDriver: true,
        }),
      ]).start(({ finished }) => {
        if (finished) setViewEyeVisible(false);
      });
    }, 1450);
  }, [viewEyeOffsetY, viewEyeOpacity, viewEyePupilX, viewEyeScaleY]);

  const publishChatActivity = useCallback(
    (activity: "idle" | "typing" | "recording", force = false) => {
      const userId = currentUserRef.current;
      const channel = channelRef.current;
      if (!chatId || !userId || !channel) return;

      if (activity === "idle" && outgoingActivityRef.current === "idle") {
        return;
      }

      const now = Date.now();
      if (
        !force &&
        activity === outgoingActivityRef.current &&
        now - lastActivityBroadcastAtRef.current < 1800
      ) {
        return;
      }

      outgoingActivityRef.current = activity;
      lastActivityBroadcastAtRef.current = now;
      void channel
        .send({
          type: "broadcast",
          event: "private_chat_activity",
          payload: {
            user_id: userId,
            activity,
            sent_at: now,
          },
        })
        .then((result: unknown) => {
          if (result === "error" || result === "timed out") {
            console.warn(
              "[1Go] Private chat activity broadcast failed:",
              result,
            );
          }
        })
        .catch((error: unknown) => {
          console.warn("[1Go] Private chat activity broadcast failed:", error);
        });
    },
    [chatId],
  );

  const handleComposerTextChange = useCallback(
    (value: string) => {
      setMessageText(value);
      if (typingIdleTimeoutRef.current) {
        clearTimeout(typingIdleTimeoutRef.current);
        typingIdleTimeoutRef.current = null;
      }

      if (!value.trim()) {
        publishChatActivity("idle", true);
        return;
      }

      publishChatActivity("typing");
      typingIdleTimeoutRef.current = setTimeout(() => {
        typingIdleTimeoutRef.current = null;
        publishChatActivity("idle", true);
      }, 2400);
    },
    [publishChatActivity],
  );

  const updateMessagesAndCache = useCallback(
    (updater: (current: Message[]) => Message[]) => {
      setMessages((current) => {
        const next = updater(current);
        if (chatId) {
          const cached = cache.get(chatId);
          if (cached) {
            cache.set(chatId, {
              ...cached,
              messages: next,
              savedAt: Date.now(),
            });
          }
        }
        return next;
      });
    },
    [chatId],
  );

  useEffect(() => {
    if (!activeCall) {
      activeCallStartedAtRef.current = null;
      setCallElapsedSeconds(0);
      return;
    }

    if (activeCall.status === "accepted") {
      if (activeCallStartedAtRef.current === null) {
        activeCallStartedAtRef.current =
          new Date(activeCall.createdAt).getTime() || Date.now();
      }

      const tick = () => {
        const started = activeCallStartedAtRef.current ?? Date.now();
        setCallElapsedSeconds(
          Math.max(0, Math.floor((Date.now() - started) / 1000)),
        );
      };

      tick();
      const interval = setInterval(tick, 1000);
      return () => clearInterval(interval);
    }

    activeCallStartedAtRef.current = null;
    setCallElapsedSeconds(0);
  }, [activeCall?.id, activeCall?.status]);

  const handleBack = useCallback(() => {
    router.replace("/(app)/(tabs)/messages");
  }, []);

  const showNotice = useCallback(
    (
      title: string,
      message: string,
      tone: NoticeTone = "info",
      action?: { label: string; onPress: () => void },
    ) => {
      if (noticeTimerRef.current) {
        clearTimeout(noticeTimerRef.current);
      }

      setNotice({
        title,
        message,
        tone,
        actionLabel: action?.label,
        onAction: action?.onPress,
      });

      noticeTimerRef.current = setTimeout(
        () => setNotice(null),
        action ? 5200 : 3600,
      );
    },
    [],
  );

  useEffect(() => {
    return () => {
      if (noticeTimerRef.current) {
        clearTimeout(noticeTimerRef.current);
        noticeTimerRef.current = null;
      }
    };
  }, []);

  const showConfirm = useCallback(
    (state: ConfirmState) => setConfirmDialog(state),
    [],
  );

  const openOtherProfile = useCallback(() => {
    if (!otherPerson?.id) return;
    setMenuVisible(false);
    router.push(`/(app)/profile/${otherPerson.id}` as any);
  }, [otherPerson?.id]);

  useFocusEffect(
    useCallback(() => {
      let active = true;
      chatScreenFocusedRef.current = true;
      viewAnnouncementSentForFocusRef.current = false;
      publishChatViewed();
      void (async () => {
        try {
          const { data, error } = await supabase.auth.getUser();
          if (error) throw error;
          if (active) {
            setTimeFormat(
              data.user?.user_metadata?.time_format === "24h" ? "24h" : "12h",
            );
          }
        } catch (error) {
          console.warn(
            "[1Go] Private chat time format preference unavailable:",
            error,
          );
        }
      })();

      const sub = BackHandler.addEventListener("hardwareBackPress", () => {
        handleBack();
        return true;
      });
      return () => {
        active = false;
        chatScreenFocusedRef.current = false;
        viewAnnouncementSentForFocusRef.current = false;
        sub.remove();
      };
    }, [handleBack, publishChatViewed]),
  );

  const mergeMessages = useCallback(
    (incoming: Message[]) => {
      updateMessagesAndCache((current) => {
        const map = new Map(current.map((item) => [item.id, item]));
        for (const item of incoming) map.set(item.id, item);
        return [...map.values()]
          .sort(
            (a, b) =>
              new Date(a.created_at).getTime() -
              new Date(b.created_at).getTime(),
          )
          .slice(-MAX_MESSAGES);
      });
    },
    [updateMessagesAndCache],
  );

  const hydrateMedia = useCallback(async (items: Message[]) => {
    const mediaItems = items.filter(
      (item) =>
        (item.message_type === "image" ||
          item.message_type === "audio" ||
          item.message_type === "video" ||
          item.meta.kind === "document") &&
        item.media_url,
    );
    if (!mediaItems.length) return;
    const resolved: Record<string, string> = {};
    await Promise.all(
      mediaItems.map(async (item) => {
        const url = await signMedia(item.media_url);
        if (url) resolved[item.id] = url;
      }),
    );
    if (Object.keys(resolved).length)
      setMediaUrls((current) => ({ ...current, ...resolved }));
  }, []);

  const loadChat = useCallback(
    async (background = false) => {
      if (!chatId) return;
      initialMessagesLoadedRef.current = false;
      messageEventsDuringLoadRef.current.clear();
      const cached = cache.get(chatId);
      if (cached) {
        setChat(cached.chat);
        setOtherPerson(cached.otherPerson);
        setOtherAvatarUrl(cached.otherAvatarUrl);
        updateMessagesAndCache(() => cached.messages);
        setLoading(false);
      } else if (!background) {
        setLoading(true);
      }

      try {
        const { data: sessionData, error: sessionError } =
          await supabase.auth.getSession();
        if (sessionError) throw sessionError;
        let user = sessionData.session?.user ?? null;
        if (!user) {
          const { data: userData, error: userError } =
            await supabase.auth.getUser();
          if (userError) throw userError;
          user = userData.user;
        }
        if (!user) throw new Error("No authenticated user.");
        const authenticatedUserId = user.id;
        currentUserRef.current = authenticatedUserId;
        setCurrentUserId(authenticatedUserId);

        const [
          { data: chatData, error: chatError },
          { data: memberRows, error: memberError },
          { data: messageRows, error: messageError },
        ] = await Promise.all([
          supabase
            .from("private_chats")
            .select("id, chat_type, name, image_url, created_by, created_at")
            .eq("id", chatId)
            .single(),
          supabase
            .from("private_chat_members")
            .select("user_id")
            .eq("chat_id", chatId),
          supabase
            .from("private_messages")
            .select(
              "id, chat_id, sender_id, message_type, message_body, media_url, created_at, read_at, delivered_at",
            )
            .eq("chat_id", chatId)
            .order("created_at", { ascending: true })
            .limit(MAX_MESSAGES),
        ]);

        if (chatError) throw chatError;
        if (memberError) throw memberError;
        if (messageError) throw messageError;

        const chatValue = chatData as Chat;
        const memberIds = (memberRows ?? [])
          .map((row: any) => row.user_id)
          .filter(
            (id: unknown): id is string =>
              typeof id === "string" && Boolean(id),
          );

        let memberProfiles: Profile[] = [];
        if (memberIds.length) {
          const { data: profileRows, error: profileError } = await supabase
            .from("profiles")
            .select(
              "id, display_name, username, profile_photo_url, bio, city, status",
            )
            .in("id", memberIds);

          if (profileError) throw profileError;
          memberProfiles = (profileRows ?? []) as Profile[];
        }

        const otherId =
          memberIds.find((id: string) => id !== authenticatedUserId) ?? null;
        const other =
          memberProfiles.find((profile) => profile.id === otherId) ?? null;
        const me =
          memberProfiles.find(
            (profile) => profile.id === authenticatedUserId,
          ) ?? null;
        const resolvedOtherAvatar = other ? null : null;

        if (otherId) {
          // Block status is secondary UI state. Fetch it in the background so
          // the chat and recent messages can paint without waiting for it.
          void (async () => {
            try {
              const { data: blockRows } = await supabase
                .from("user_blocks")
                .select("blocker_id, blocked_id")
                .or(
                  `blocker_id.eq.${authenticatedUserId},blocked_id.eq.${authenticatedUserId}`,
                );
              const row = (blockRows ?? []).find(
                (candidate: any) =>
                  (candidate.blocker_id === authenticatedUserId &&
                    candidate.blocked_id === otherId) ||
                  (candidate.blocker_id === otherId &&
                    candidate.blocked_id === authenticatedUserId),
              );
              setBlockedByMe(
                Boolean(row && row.blocker_id === authenticatedUserId),
              );
              setBlockedByThem(Boolean(row && row.blocker_id === otherId));
            } catch {
              setBlockedByMe(false);
              setBlockedByThem(false);
            }
          })();
        }

        const normalized = (messageRows ?? [])
          .map((row: any) => {
            const sender =
              memberProfiles.find((profile) => profile.id === row.sender_id) ??
              null;
            return normalizeMessage(row, sender);
          })
          .filter((item) => !hiddenForMeRef.current.has(item.id));

        const mergedById = new Map(normalized.map((item) => [item.id, item]));
        for (const [
          eventId,
          eventMessage,
        ] of messageEventsDuringLoadRef.current) {
          if (hiddenForMeRef.current.has(eventId)) {
            mergedById.delete(eventId);
            continue;
          }
          const eventSender =
            eventMessage.sender ??
            memberProfiles.find(
              (profile) => profile.id === eventMessage.sender_id,
            ) ??
            null;
          mergedById.set(eventId, { ...eventMessage, sender: eventSender });
        }
        initialMessagesLoadedRef.current = true;
        messageEventsDuringLoadRef.current.clear();
        const visibleMessages = [...mergedById.values()]
          .filter((item) => !hiddenForMeRef.current.has(item.id))
          .sort(
            (a, b) =>
              new Date(a.created_at).getTime() -
              new Date(b.created_at).getTime(),
          )
          .slice(-MAX_MESSAGES);

        const visibleCache = {
          chat: chatValue,
          otherPerson: other,
          otherAvatarUrl: resolvedOtherAvatar,
          messages: visibleMessages,
          savedAt: Date.now(),
        };
        cache.set(chatId, visibleCache);
        while (cache.size > CACHE_LIMIT)
          cache.delete(cache.keys().next().value as string);

        setChat(chatValue);
        setOtherPerson(other);
        setOtherAvatarUrl(resolvedOtherAvatar);
        setCurrentProfile(me);
        updateMessagesAndCache(() => visibleMessages);
        setLoading(false);
        void (async () => {
          if (!other) return;
          const signed = await resolveProfileImage(profileAvatar(other));
          if (signed) setOtherAvatarUrl(signed);
        })();
        void hydrateMedia(visibleMessages.slice(-80));
        void (async () => {
          try {
            const messageIds = visibleMessages.map((item) => item.id);
            if (!messageIds.length) return;
            const { data: reactionRows } = await (supabase as any)
              .from("private_message_reactions")
              .select("message_id, user_id, emoji")
              .in("message_id", messageIds);
            const reactionMap: ReactionMap = {};
            for (const row of (reactionRows || []) as ReactionRow[]) {
              reactionMap[row.message_id] ||= {};
              reactionMap[row.message_id][row.emoji] ||= [];
              if (
                !reactionMap[row.message_id][row.emoji].includes(row.user_id)
              ) {
                reactionMap[row.message_id][row.emoji].push(row.user_id);
              }
            }
            setMessageReactions(reactionMap);
            if (Object.keys(reactionMap).length) {
              updateMessagesAndCache((current) =>
                current.map((item: Message) => {
                  const messageReactionMap = reactionMap[item.id];
                  if (!messageReactionMap) return item;
                  return {
                    ...item,
                    meta: {
                      ...item.meta,
                      reactions: {
                        ...(item.meta.reactions || {}),
                        ...messageReactionMap,
                      },
                    },
                  };
                }),
              );
            }
          } catch {
            // Reaction history is secondary data; the chat stays usable if unavailable.
          }
        })();

        const unreadIds = visibleMessages
          .filter(
            (item) => item.sender_id !== authenticatedUserId && !item.read_at,
          )
          .map((item) => item.id);
        if (unreadIds.length) {
          void (async () => {
            try {
              const { error: readReceiptError } = await (supabase as any).rpc(
                "mark_private_messages_read",
                { p_chat_id: chatId },
              );

              if (readReceiptError) {
                console.warn(
                  "[1Go] Could not persist private read state:",
                  readReceiptError,
                );
                return;
              }

              const readAt = new Date().toISOString();
              updateMessagesAndCache((current) =>
                current.map((item) =>
                  unreadIds.includes(item.id)
                    ? {
                        ...item,
                        delivered_at: item.delivered_at || readAt,
                        read_at: item.read_at || readAt,
                      }
                    : item,
                ),
              );
              publishPrivateReadReceipt(unreadIds, readAt);
            } catch (error) {
              console.warn(
                "[1Go] Could not persist private read state:",
                error,
              );
            }
          })();
        }
      } catch (error: any) {
        console.error("[1Go] Private chat load failed:", error);
        if (!cached)
          showNotice(
            "Unable to open chat",
            "This conversation could not be loaded.",
            "danger",
            { label: "Back to Messages", onPress: handleBack },
          );
      } finally {
        initialMessagesLoadedRef.current = true;
        messageEventsDuringLoadRef.current.clear();
        if (!cached || !background) setLoading(false);
      }
    },
    [
      chatId,
      handleBack,
      hydrateMedia,
      publishPrivateReadReceipt,
      showNotice,
      updateMessagesAndCache,
    ],
  );

  useEffect(() => {
    if (!chatId) return;
    void loadChat(false);
  }, [chatId, loadChat]);

  useEffect(() => {
    if (!chatId || !currentUserId) return;
    let cancelled = false;
    const run = async () => {
      try {
        const { data } = await (supabase as any)
          .from("conversation_preferences")
          .select("wallpaper_url, wallpaper_color")
          .eq("user_id", currentUserId)
          .eq("conversation_type", "message")
          .eq("conversation_id", chatId)
          .maybeSingle();
        if (cancelled || !data) return;
        setChatBackgroundColor(data.wallpaper_color || null);
        if (data.wallpaper_url) {
          const signed = await signMedia(data.wallpaper_url);
          if (!cancelled) setChatWallpaperUrl(signed);
        } else if (!cancelled) {
          setChatWallpaperUrl(null);
        }
      } catch {
        // Appearance is optional and must never block chat rendering.
      }
    };
    void run();
    return () => {
      cancelled = true;
    };
  }, [chatId, currentUserId]);

  useEffect(() => {
    if (!chatId) return;
    channelRef.current?.unsubscribe?.();
    const channel = supabase
      .channel(`private-chat-${chatId}`)
      .on(
        "broadcast",
        { event: "private_chat_viewed" },
        ({ payload }: { payload?: any }) => {
          const senderId = payload?.user_id;
          if (
            !senderId ||
            senderId === currentUserRef.current ||
            (otherPerson?.id && senderId !== otherPerson.id)
          ) {
            return;
          }
          showPeerViewedEye();
          const readAt = new Date().toISOString();
          updateMessagesAndCache((current) =>
            current.map((message) =>
              message.sender_id === currentUserRef.current && !message.read_at
                ? {
                    ...message,
                    delivered_at: message.delivered_at || readAt,
                    read_at: readAt,
                  }
                : message,
            ),
          );
        },
      )
      .on(
        "broadcast",
        { event: "private_message_read_receipt" },
        ({ payload }: { payload?: any }) => {
          const readerId = payload?.user_id;
          if (
            !readerId ||
            readerId === currentUserRef.current ||
            (otherPerson?.id && readerId !== otherPerson.id)
          ) {
            return;
          }
          const ids = Array.isArray(payload?.message_ids)
            ? new Set(
                payload.message_ids.filter(
                  (id: unknown) => typeof id === "string",
                ),
              )
            : new Set<string>();
          if (!ids.size) return;
          const readAt =
            typeof payload?.read_at === "string" && payload.read_at
              ? payload.read_at
              : new Date().toISOString();
          updateMessagesAndCache((current) =>
            current.map((message) =>
              ids.has(message.id) &&
              message.sender_id === currentUserRef.current
                ? {
                    ...message,
                    delivered_at: message.delivered_at || readAt,
                    read_at: message.read_at || readAt,
                  }
                : message,
            ),
          );
        },
      )
      .on(
        "broadcast",
        { event: "private_chat_activity" },
        ({ payload }: { payload?: any }) => {
          const senderId = payload?.user_id;
          const activity = payload?.activity;
          if (
            !senderId ||
            senderId === currentUserRef.current ||
            (otherPerson?.id && senderId !== otherPerson.id)
          ) {
            return;
          }

          if (otherActivityTimeoutRef.current) {
            clearTimeout(otherActivityTimeoutRef.current);
            otherActivityTimeoutRef.current = null;
          }

          if (activity === "idle") {
            setOtherActivity(null);
            return;
          }

          if (activity !== "typing" && activity !== "recording") return;
          setOtherActivity(activity);
          // A missed stop event (for example, if the sender disconnects) must
          // never leave a stale typing/recording indicator on screen.
          otherActivityTimeoutRef.current = setTimeout(() => {
            otherActivityTimeoutRef.current = null;
            setOtherActivity(null);
          }, 7000);
        },
      )
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "private_messages",
          filter: `chat_id=eq.${chatId}`,
        },
        (payload) => {
          const row: any = payload.new;
          if (hiddenForMeRef.current.has(row.id)) return;
          const profile =
            row.sender_id === currentUserRef.current
              ? currentProfile
              : otherPerson;
          const item = normalizeMessage(row, profile);
          if (!initialMessagesLoadedRef.current) {
            messageEventsDuringLoadRef.current.set(item.id, item);
          }
          updateMessagesAndCache((current) => {
            const existingIndex = current.findIndex(
              (message) => message.id === item.id,
            );
            if (existingIndex >= 0) {
              const next = [...current];
              next[existingIndex] = {
                ...item,
                sender: item.sender ?? current[existingIndex].sender,
              };
              return next;
            }

            const optimisticIndex = current.findIndex(
              (message) =>
                message.optimistic &&
                message.sender_id === row.sender_id &&
                message.message_type === row.message_type &&
                message.rawBody === row.message_body,
            );
            if (optimisticIndex >= 0) {
              const next = [...current];
              next[optimisticIndex] = {
                ...item,
                sender: item.sender ?? current[optimisticIndex].sender,
              };
              return next;
            }

            return [...current, item]
              .sort(
                (a, b) =>
                  new Date(a.created_at).getTime() -
                  new Date(b.created_at).getTime(),
              )
              .slice(-MAX_MESSAGES);
          });

          // Painting and caching the message happen before any secondary work.
          void hydrateMedia([item]);
          if (
            currentUserRef.current &&
            row.sender_id !== currentUserRef.current
          ) {
            void (async () => {
              try {
                const { error: readReceiptError } = await (supabase as any).rpc(
                  "mark_private_messages_read",
                  { p_chat_id: chatId },
                );

                if (readReceiptError) {
                  console.warn(
                    "[1Go] Could not mark incoming private message as read:",
                    readReceiptError,
                  );
                  return;
                }

                const readAt = new Date().toISOString();
                updateMessagesAndCache((current) =>
                  current.map((message) =>
                    message.sender_id !== currentUserRef.current
                      ? {
                          ...message,
                          delivered_at: message.delivered_at || readAt,
                          read_at: message.read_at || readAt,
                        }
                      : message,
                  ),
                );
                publishPrivateReadReceipt([row.id], readAt);
              } catch (error) {
                console.warn(
                  "[1Go] Could not mark incoming private message as read:",
                  error,
                );
              }
            })();
          }
          requestAnimationFrame(() =>
            listRef.current?.scrollToEnd({ animated: true }),
          );
        },
      )
      .on(
        "postgres_changes",
        {
          event: "UPDATE",
          schema: "public",
          table: "private_messages",
          filter: `chat_id=eq.${chatId}`,
        },
        (payload) => {
          const item = normalizeMessage(
            payload.new,
            payload.new.sender_id === currentUserRef.current
              ? currentProfile
              : otherPerson,
          );
          if (!initialMessagesLoadedRef.current) {
            messageEventsDuringLoadRef.current.set(item.id, item);
          }
          updateMessagesAndCache((current) => {
            const existingIndex = current.findIndex(
              (message) => message.id === item.id,
            );
            if (existingIndex < 0) {
              return [...current, item]
                .sort(
                  (a, b) =>
                    new Date(a.created_at).getTime() -
                    new Date(b.created_at).getTime(),
                )
                .slice(-MAX_MESSAGES);
            }
            const next = [...current];
            next[existingIndex] = {
              ...item,
              sender: item.sender ?? current[existingIndex].sender,
            };
            return next;
          });
          if (item.meta.deleted)
            setMediaUrls((current) => {
              const copy = { ...current };
              delete copy[item.id];
              return copy;
            });
        },
      )
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "private_message_reactions",
          filter: `chat_id=eq.${chatId}`,
        },
        (payload) => {
          const row = payload.new as ReactionRow;
          setMessageReactions((current: ReactionMap): ReactionMap => {
            const messageReactions = current[row.message_id] || {};
            const emojiUsers = messageReactions[row.emoji] || [];
            const next: ReactionMap = {
              ...current,
              [row.message_id]: {
                ...messageReactions,
                [row.emoji]: [...new Set([...emojiUsers, row.user_id])],
              },
            };
            updateMessagesAndCache((items) =>
              items.map((item) =>
                item.id === row.message_id
                  ? {
                      ...item,
                      meta: { ...item.meta, reactions: next[row.message_id] },
                    }
                  : item,
              ),
            );
            return next;
          });
        },
      )
      .on(
        "postgres_changes",
        {
          event: "DELETE",
          schema: "public",
          table: "private_message_reactions",
          filter: `chat_id=eq.${chatId}`,
        },
        (payload) => {
          const row = payload.old as ReactionRow;
          setMessageReactions((current: ReactionMap): ReactionMap => {
            const messageReactions = current[row.message_id] || {};
            const remaining = (messageReactions[row.emoji] || []).filter(
              (userId: string) => userId !== row.user_id,
            );
            const nextEmojiMap: Record<string, string[]> = {
              ...messageReactions,
            };
            if (remaining.length) nextEmojiMap[row.emoji] = remaining;
            else delete nextEmojiMap[row.emoji];
            const next: ReactionMap = {
              ...current,
              [row.message_id]: nextEmojiMap,
            };
            updateMessagesAndCache((items) =>
              items.map((item) =>
                item.id === row.message_id
                  ? {
                      ...item,
                      meta: { ...item.meta, reactions: next[row.message_id] },
                    }
                  : item,
              ),
            );
            return next;
          });
        },
      )
      .subscribe((status, error) => {
        if (status === "SUBSCRIBED") {
          console.log(`[1Go] Private chat realtime connected: ${chatId}`);
          publishChatViewed();
        } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
          console.error(
            `[1Go] Private chat realtime ${status.toLowerCase()}: ${chatId}`,
            error,
          );
        }
      });
    channelRef.current = channel;
    return () => {
      supabase.removeChannel(channel);
      channelRef.current = null;
    };
  }, [
    chatId,
    currentProfile,
    hydrateMedia,
    otherPerson,
    publishChatViewed,
    publishPrivateReadReceipt,
    showPeerViewedEye,
    updateMessagesAndCache,
  ]);

  useEffect(() => {
    return () => {
      if (otherActivityTimeoutRef.current) {
        clearTimeout(otherActivityTimeoutRef.current);
        otherActivityTimeoutRef.current = null;
      }
      if (viewEyeTimeoutRef.current) {
        clearTimeout(viewEyeTimeoutRef.current);
        viewEyeTimeoutRef.current = null;
      }
      if (typingIdleTimeoutRef.current) {
        clearTimeout(typingIdleTimeoutRef.current);
        typingIdleTimeoutRef.current = null;
      }
      if (recordingActivityHeartbeatRef.current) {
        clearInterval(recordingActivityHeartbeatRef.current);
        recordingActivityHeartbeatRef.current = null;
      }
      const channel = channelRef.current;
      const userId = currentUserRef.current;
      if (channel && userId && outgoingActivityRef.current !== "idle") {
        void channel
          .send({
            type: "broadcast",
            event: "private_chat_activity",
            payload: { user_id: userId, activity: "idle", sent_at: Date.now() },
          })
          .catch(() => undefined);
        outgoingActivityRef.current = "idle";
      }
    };
  }, [chatId]);

  const findActiveCall = useCallback(async () => {
    if (!currentUserId) return null;

    const { data, error } = await (supabase as any)
      .from("private_call_requests")
      .select(
        "id, chat_id, requester_id, responder_id, call_type, status, created_at",
      )
      .or(`requester_id.eq.${currentUserId},responder_id.eq.${currentUserId}`)
      .in("status", ["pending", "accepted"])
      .order("created_at", { ascending: false })
      .limit(25);

    if (error) throw error;

    const rows = (data ?? []) as Array<{
      id: string;
      chat_id: string;
      requester_id: string;
      responder_id: string | null;
      call_type: "voice" | "video" | "phone";
      status: "pending" | "accepted";
      created_at: string;
    }>;

    if (!rows.length) return null;

    const now = Date.now();

    // Keep one accepted call above all pending requests. Otherwise keep the
    // newest pending request. This also cleans up duplicate/stale call rows
    // created by previous UI versions.
    const accepted = rows.filter((row) => row.status === "accepted");
    const pending = rows.filter((row) => row.status === "pending");

    const stalePending = pending.filter((row) => {
      const createdAt = new Date(row.created_at).getTime();
      return Number.isFinite(createdAt) && now - createdAt > 2 * 60 * 1000;
    });

    if (stalePending.length) {
      await Promise.all(
        stalePending.map((row) =>
          (supabase as any)
            .from("private_call_requests")
            .update({
              status: "cancelled",
              responded_at: new Date().toISOString(),
            })
            .eq("id", row.id)
            .eq("status", "pending"),
        ),
      );
    }

    const freshPending = pending.filter(
      (row) => !stalePending.some((stale) => stale.id === row.id),
    );

    const winner = accepted[0] ?? freshPending[0] ?? null;

    if (!winner) return null;

    const duplicates = rows.filter((row) => row.id !== winner.id);
    if (duplicates.length) {
      await Promise.all(
        duplicates.map((row) =>
          (supabase as any)
            .from("private_call_requests")
            .update({
              status: row.status === "accepted" ? "ended" : "cancelled",
              responded_at: new Date().toISOString(),
            })
            .eq("id", row.id)
            .in("status", ["pending", "accepted"]),
        ),
      );
    }

    return winner;
  }, [currentUserId]);

  const endActiveCall = useCallback(async () => {
    const call = activeCall;
    if (!call || callBusy) return;

    setCallBusy(true);

    try {
      const nextStatus = call.status === "calling" ? "cancelled" : "ended";

      const { error } = await (supabase as any)
        .from("private_call_requests")
        .update({
          status: nextStatus,
          responded_at: new Date().toISOString(),
        })
        .eq("id", call.id)
        .in("status", ["pending", "accepted"]);

      if (error) throw error;

      setActiveCall(null);
      activeCallStartedAtRef.current = null;
      setCallElapsedSeconds(0);

      showNotice(
        nextStatus === "cancelled" ? "Call cancelled" : "Call ended",
        nextStatus === "cancelled"
          ? "The call request was cancelled."
          : "The call has ended.",
        "info",
      );
    } catch (error: any) {
      showNotice(
        "Call could not end",
        error?.message || "Please try again.",
        "danger",
      );
    } finally {
      setCallBusy(false);
    }
  }, [activeCall, callBusy, showNotice]);

  const hydrateActiveCall = useCallback(async () => {
    if (!currentUserId) return;

    try {
      const row = await findActiveCall();

      if (!row) {
        setActiveCall(null);
        return;
      }

      const outgoing = row.requester_id === currentUserId;
      const peerId = outgoing ? row.responder_id : row.requester_id;

      if (!peerId || peerId === currentUserId) return;

      const { data: peer } = await supabase
        .from("profiles")
        .select(
          "id, display_name, username, profile_photo_url, bio, city, status",
        )
        .eq("id", peerId)
        .maybeSingle();

      const resolvedPeer = (peer ??
        (peerId === otherPerson?.id ? otherPerson : null)) as Profile | null;

      if (row.status === "pending" && !outgoing) {
        setIncomingCall({
          id: row.id,
          chatId: row.chat_id,
          requesterId: row.requester_id,
          requester: resolvedPeer,
          callType: row.call_type,
        });
        setActiveCall(null);
        return;
      }

      setActiveCall({
        id: row.id,
        chatId: row.chat_id,
        peerId,
        peer: resolvedPeer,
        callType: row.call_type,
        status: row.status === "accepted" ? "accepted" : "calling",
        minimized: row.chat_id !== chatId,
        createdAt: row.created_at,
      });
    } catch {
      // Call state is secondary to the chat. Do not block chat rendering.
    }
  }, [chatId, currentUserId, findActiveCall, otherPerson]);

  useEffect(() => {
    if (!currentUserId) return;
    void hydrateActiveCall();
  }, [currentUserId, hydrateActiveCall]);

  useEffect(() => {
    if (!currentUserId) return;

    const channel = supabase
      .channel(`private-calls-user-${currentUserId}`)
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "private_call_requests",
        },
        async (payload) => {
          const row = payload.new as {
            id?: string;
            chat_id?: string;
            requester_id?: string;
            responder_id?: string | null;
            call_type?: "voice" | "video" | "phone";
            status?: string;
          };

          if (
            !row.id ||
            !row.chat_id ||
            !row.requester_id ||
            row.requester_id === currentUserId ||
            row.status !== "pending" ||
            !row.call_type
          ) {
            return;
          }

          try {
            const existing = await findActiveCall();

            if (existing && existing.id !== row.id) {
              await (supabase as any)
                .from("private_call_requests")
                .update({
                  status: "declined",
                  responder_id: currentUserId,
                  responded_at: new Date().toISOString(),
                })
                .eq("id", row.id)
                .eq("status", "pending");
              return;
            }

            const { data: requester } = await supabase
              .from("profiles")
              .select(
                "id, display_name, username, profile_photo_url, bio, city, status",
              )
              .eq("id", row.requester_id)
              .maybeSingle();

            setIncomingCall({
              id: row.id,
              chatId: row.chat_id,
              requesterId: row.requester_id,
              requester: (requester ?? null) as Profile | null,
              callType: row.call_type,
            });
          } catch {
            // The request remains stored even if the incoming UI cannot hydrate.
          }
        },
      )
      .on(
        "postgres_changes",
        {
          event: "UPDATE",
          schema: "public",
          table: "private_call_requests",
        },
        (payload) => {
          const row = payload.new as {
            id?: string;
            chat_id?: string;
            requester_id?: string;
            responder_id?: string | null;
            call_type?: "voice" | "video" | "phone";
            status?: string;
            created_at?: string;
          };

          if (!row.id || !row.status) return;

          if (activeCall?.id === row.id) {
            if (row.status === "accepted") {
              setActiveCall((current) =>
                current
                  ? {
                      ...current,
                      status: "accepted",
                      minimized: false,
                    }
                  : current,
              );
              showNotice("Call accepted", "Connecting…", "success");
            } else if (
              row.status === "declined" ||
              row.status === "cancelled" ||
              row.status === "ended"
            ) {
              setActiveCall(null);
              activeCallStartedAtRef.current = null;
              setCallElapsedSeconds(0);
              showNotice(
                row.status === "declined"
                  ? "Call declined"
                  : row.status === "cancelled"
                    ? "Call cancelled"
                    : "Call ended",
                row.status === "declined"
                  ? "The other person declined the call."
                  : row.status === "cancelled"
                    ? "The call request was cancelled."
                    : "The call has ended.",
                row.status === "declined" ? "warning" : "info",
              );
            }
          }

          if (incomingCall?.id === row.id && row.status !== "pending") {
            setIncomingCall(null);
          }
        },
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [
    activeCall?.id,
    currentUserId,
    findActiveCall,
    incomingCall?.id,
    showNotice,
  ]);

  const respondToCall = useCallback(
    async (requestId: string, status: "accepted" | "declined") => {
      const call = incomingCall;
      if (!call || !currentUserId || callBusy) return;

      setCallBusy(true);

      try {
        if (status === "accepted") {
          const existing = await findActiveCall();

          if (existing && existing.id !== requestId) {
            showNotice(
              "Call already in progress",
              "End the current call before accepting another one.",
              "warning",
            );
            return;
          }
        }

        const { data: updatedRows, error } = await (supabase as any)
          .from("private_call_requests")
          .update({
            status,
            responder_id: currentUserId,
            responded_at: new Date().toISOString(),
          })
          .eq("id", requestId)
          .eq("status", "pending")
          .select(
            "id, chat_id, requester_id, responder_id, call_type, status, created_at",
          )
          .limit(1);

        if (error) throw error;

        const updated = updatedRows?.[0];
        if (!updated) throw new Error("That call is no longer available.");

        setIncomingCall(null);

        if (status === "accepted") {
          setActiveCall({
            id: updated.id,
            chatId: updated.chat_id,
            peerId: call.requesterId,
            peer: call.requester,
            callType: call.callType,
            status: "accepted",
            minimized: false,
            createdAt: updated.created_at,
          });
        }
      } catch (error: any) {
        showNotice(
          "Call action failed",
          error?.message || "Please try again.",
          "danger",
        );
      } finally {
        setCallBusy(false);
      }
    },
    [callBusy, currentUserId, findActiveCall, incomingCall, showNotice],
  );

  useEffect(() => {
    if (!recording) {
      setRecordingSeconds(0);
      return;
    }
    const timer = setInterval(() => {
      if (recordingStartedAt.current)
        setRecordingSeconds(
          Math.floor((Date.now() - recordingStartedAt.current) / 1000),
        );
    }, 500);
    return () => clearInterval(timer);
  }, [recording]);

  const listItems = useMemo<ListItem[]>(() => {
    const result: ListItem[] = [];
    let lastKey = "";
    for (const message of messages) {
      const key = dateKey(message.created_at);
      if (key !== lastKey) {
        result.push({
          kind: "date",
          id: `date-${key}`,
          label: dateLabel(message.created_at),
        });
        lastKey = key;
      }
      result.push({ kind: "message", id: message.id, message });
    }
    return result;
  }, [messages]);

  const searchMatches = useMemo(() => {
    const query = searchText.trim().toLowerCase();
    if (!query) return [];
    return messages.filter((message) =>
      displayBody(message).toLowerCase().includes(query),
    );
  }, [messages, searchText]);

  const scrollToMessage = useCallback(
    (messageId: string) => {
      const index = listItems.findIndex(
        (item) => item.kind === "message" && item.id === messageId,
      );
      if (index >= 0)
        listRef.current?.scrollToIndex({
          index,
          animated: true,
          viewPosition: 0.45,
        });
    },
    [listItems],
  );

  useEffect(() => {
    if (!searchMatches.length) return;
    const index = Math.min(searchIndex, searchMatches.length - 1);
    scrollToMessage(searchMatches[index].id);
  }, [searchIndex, searchMatches, scrollToMessage]);

  const persistMessage = useCallback(
    async (params: {
      type: string;
      body: string | null;
      mediaUrl?: string | null;
      meta?: PrivateMeta;
      optimisticId?: string;
    }) => {
      if (!chatId || !currentUserId) throw new Error("Chat is not ready.");
      const storedBody = encodeBody(params.body || "", params.meta || {});
      const { data, error } = await supabase
        .from("private_messages")
        .insert({
          chat_id: chatId,
          sender_id: currentUserId,
          message_type: params.type,
          message_body: storedBody,
          media_url: params.mediaUrl ?? null,
        })
        .select(
          "id, chat_id, sender_id, message_type, message_body, media_url, created_at, delivered_at, read_at",
        )
        .single();
      if (error) throw error;
      const item = normalizeMessage(data, currentProfile);
      updateMessagesAndCache((current) => {
        const exists = current.some((message) => message.id === item.id);
        if (exists) return current;
        return [
          ...current.filter((message) => message.id !== params.optimisticId),
          item,
        ]
          .sort(
            (a, b) =>
              new Date(a.created_at).getTime() -
              new Date(b.created_at).getTime(),
          )
          .slice(-MAX_MESSAGES);
      });
      if (
        item.message_type === "image" ||
        item.message_type === "audio" ||
        item.message_type === "video" ||
        item.meta.kind === "document"
      ) {
        void hydrateMedia([item]);
      }
      return item;
    },
    [
      chatId,
      currentProfile,
      currentUserId,
      hydrateMedia,
      updateMessagesAndCache,
    ],
  );

  const sendText = useCallback(async () => {
    const body = messageText.trim();
    if (!body || !chatId || !currentUserId || sending) return;
    setSending(true);
    setMessageText("");
    if (typingIdleTimeoutRef.current) {
      clearTimeout(typingIdleTimeoutRef.current);
      typingIdleTimeoutRef.current = null;
    }
    publishChatActivity("idle", true);
    const replySnapshot = replyingTo
      ? {
          id: replyingTo.id,
          senderName: profileName(replyingTo.sender),
          body: displayBody(replyingTo),
          type: replyingTo.message_type,
        }
      : null;
    const optimistic = {
      ...makeOptimisticMessage({
        chatId,
        senderId: currentUserId,
        type: "text",
        body,
        sender: currentProfile,
        replyTo: replySnapshot,
      }),
      optimistic: true,
    };
    updateMessagesAndCache((current) =>
      [...current, optimistic].slice(-MAX_MESSAGES),
    );
    setReplyingTo(null);
    requestAnimationFrame(() =>
      listRef.current?.scrollToEnd({ animated: true }),
    );
    try {
      await persistMessage({
        type: "text",
        body,
        meta: replySnapshot
          ? { replyToId: replySnapshot.id, replyToSnapshot: replySnapshot }
          : {},
        optimisticId: optimistic.id,
      });
    } catch (error) {
      console.error("[1Go] Send text failed:", error);
      updateMessagesAndCache((current) =>
        current.filter((message) => message.id !== optimistic.id),
      );
      setMessageText(body);
      showNotice("Message not sent", "Please try again.", "danger");
    } finally {
      setSending(false);
    }
  }, [
    chatId,
    currentProfile,
    currentUserId,
    messageText,
    persistMessage,
    publishChatActivity,
    replyingTo,
    sending,
    showNotice,
    updateMessagesAndCache,
  ]);

  const startRecording = useCallback(async () => {
    if (recorderActionInProgress.current || recording) return;
    recorderActionInProgress.current = true;

    try {
      const permission = await AudioModule.requestRecordingPermissionsAsync();
      if (!permission.granted) {
        showNotice(
          "Microphone permission",
          "Microphone access is required to record a voice message.",
          "warning",
        );
        return;
      }

      await setAudioModeAsync({
        playsInSilentMode: true,
        allowsRecording: true,
      });

      // Avoid preparing an Android recorder twice. If the native session is
      // already prepared, reuse it exactly as the working room flow does.
      const statusBeforePrepare = audioRecorder.getStatus();
      if (!statusBeforePrepare?.canRecord) {
        try {
          await audioRecorder.prepareToRecordAsync();
        } catch (prepareError) {
          const statusAfterPrepare = audioRecorder.getStatus();
          if (!statusAfterPrepare?.canRecord) throw prepareError;
        }
      }

      audioRecorder.record();
      recordingStartedAt.current = Date.now();
      setRecordingSeconds(0);
      setRecording(true);
      if (typingIdleTimeoutRef.current) {
        clearTimeout(typingIdleTimeoutRef.current);
        typingIdleTimeoutRef.current = null;
      }
      publishChatActivity("recording", true);
      if (recordingActivityHeartbeatRef.current) {
        clearInterval(recordingActivityHeartbeatRef.current);
      }
      recordingActivityHeartbeatRef.current = setInterval(() => {
        publishChatActivity("recording", true);
      }, 2500);
    } catch (error: any) {
      console.error("[1Go] Start recording failed:", error);
      recordingStartedAt.current = null;
      setRecording(false);
      setRecordingSeconds(0);
      await setAudioModeAsync({
        playsInSilentMode: true,
        allowsRecording: false,
      }).catch(() => undefined);
      showNotice(
        "Recording unavailable",
        error?.message || "The microphone could not be started.",
        "danger",
      );
    } finally {
      recorderActionInProgress.current = false;
    }
  }, [audioRecorder, recording, publishChatActivity, showNotice]);

  const stopRecording = useCallback(
    async (cancel = false) => {
      if (!recording || recorderActionInProgress.current) return;
      recorderActionInProgress.current = true;

      let uploadedPath: string | null = null;
      let optimisticId: string | null = null;
      try {
        const durationSeconds = Math.max(
          1,
          Math.round(
            recordingStartedAt.current
              ? (Date.now() - recordingStartedAt.current) / 1000
              : recordingSeconds,
          ),
        );

        await audioRecorder.stop();
        const uri = audioRecorder.uri;

        recordingStartedAt.current = null;
        setRecording(false);
        setRecordingSeconds(0);
        if (recordingActivityHeartbeatRef.current) {
          clearInterval(recordingActivityHeartbeatRef.current);
          recordingActivityHeartbeatRef.current = null;
        }
        publishChatActivity("idle", true);

        await setAudioModeAsync({
          playsInSilentMode: true,
          allowsRecording: false,
        });

        if (cancel) return;
        if (!uri) {
          throw new Error("The recorded voice note file could not be found.");
        }

        const senderId = currentUserRef.current;
        if (!senderId || !chatId) {
          throw new Error("Your account session is not ready.");
        }

        // Validate the native recording before placing an optimistic message.
        const localFile = new File(uri);
        const fileSize = Number(localFile.size || 0);
        if (!fileSize || fileSize < 1000) {
          throw new Error(
            `The recorded audio file is empty or incomplete (${fileSize} bytes). Please record again.`,
          );
        }

        const arrayBuffer = await localFile.arrayBuffer();
        if (arrayBuffer.byteLength < 1000) {
          throw new Error(
            `The recorded audio data is incomplete (${arrayBuffer.byteLength} bytes). Please record again.`,
          );
        }

        const replySnapshot = replyingTo
          ? {
              id: replyingTo.id,
              senderName: profileName(replyingTo.sender),
              body: displayBody(replyingTo),
              type: replyingTo.message_type,
            }
          : null;
        const audioMeta: PrivateMeta = {
          replyToId: replySnapshot?.id ?? null,
          replyToSnapshot: replySnapshot,
          payload: {
            audioDurationSeconds: durationSeconds,
            audioDurationMs: durationSeconds * 1000,
            mimeType: "audio/mp4",
          },
        };
        const optimisticBase = makeOptimisticMessage({
          chatId,
          senderId,
          type: "audio",
          body: null,
          mediaUrl: uri,
          sender: currentProfile,
          replyTo: replySnapshot,
        });
        const optimistic: Message = {
          ...optimisticBase,
          rawBody: encodeBody("", audioMeta),
          meta: audioMeta,
          optimistic: true,
        };
        optimisticId = optimistic.id;
        updateMessagesAndCache((current) =>
          [...current, optimistic].slice(-MAX_MESSAGES),
        );
        setMediaUrls((current) => ({ ...current, [optimistic.id]: uri }));
        requestAnimationFrame(() =>
          listRef.current?.scrollToEnd({ animated: true }),
        );

        const path = `${chatId}/${senderId}/audio-${Date.now()}-${Math.random()
          .toString(36)
          .slice(2, 8)}.m4a`;

        const { error: uploadError } = await supabase.storage
          .from(STORAGE_BUCKET)
          .upload(path, arrayBuffer, {
            contentType: "audio/mp4",
            cacheControl: "3600",
            upsert: false,
          });
        if (uploadError) throw uploadError;
        uploadedPath = path;

        const saved = await persistMessage({
          type: "audio",
          body: null,
          mediaUrl: path,
          meta: audioMeta,
          optimisticId,
        });

        uploadedPath = null;
        updateMessagesAndCache((current) =>
          current.filter((message) => message.id !== optimisticId),
        );
        setReplyingTo(null);

        // Keep the local recording playable while its signed URL resolves.
        if (saved?.id) {
          setMediaUrls((current) => {
            const next = { ...current };
            if (optimisticId) delete next[optimisticId];
            next[saved.id] = uri;
            return next;
          });
          void hydrateMedia([saved]);
        }

        requestAnimationFrame(() =>
          listRef.current?.scrollToEnd({ animated: true }),
        );
      } catch (error: any) {
        if (optimisticId) {
          updateMessagesAndCache((current) =>
            current.filter((message) => message.id !== optimisticId),
          );
          setMediaUrls((current) => {
            const next = { ...current };
            delete next[optimisticId!];
            return next;
          });
        }
        if (uploadedPath) {
          await supabase.storage
            .from(STORAGE_BUCKET)
            .remove([uploadedPath])
            .catch(() => undefined);
        }
        console.error("[1Go] Send audio failed:", error);
        showNotice(
          "Voice message failed",
          error?.message || "Please try again.",
          "danger",
        );
      } finally {
        recordingStartedAt.current = null;
        setRecording(false);
        setRecordingSeconds(0);
        if (recordingActivityHeartbeatRef.current) {
          clearInterval(recordingActivityHeartbeatRef.current);
          recordingActivityHeartbeatRef.current = null;
        }
        publishChatActivity("idle", true);
        await setAudioModeAsync({
          playsInSilentMode: true,
          allowsRecording: false,
        }).catch(() => undefined);
        recorderActionInProgress.current = false;
      }
    },
    [
      audioRecorder,
      chatId,
      currentProfile,
      hydrateMedia,
      persistMessage,
      publishChatActivity,
      recording,
      recordingSeconds,
      replyingTo,
      showNotice,
      updateMessagesAndCache,
    ],
  );

  const sendImageAsset = useCallback(
    async (asset: MediaAsset, caption = "") => {
      const senderId = currentUserRef.current;
      if (!senderId || !chatId) throw new Error("Chat is not ready.");

      const replySnapshot = replyingTo
        ? {
            id: replyingTo.id,
            senderName: profileName(replyingTo.sender),
            body: displayBody(replyingTo),
            type: replyingTo.message_type,
          }
        : null;

      const optimistic = {
        ...makeOptimisticMessage({
          chatId,
          senderId,
          type: "image",
          body: caption || null,
          mediaUrl: asset.uri,
          sender: currentProfile,
          replyTo: replySnapshot,
        }),
        optimistic: true,
      };

      updateMessagesAndCache((current) =>
        [...current, optimistic].slice(-MAX_MESSAGES),
      );
      requestAnimationFrame(() =>
        listRef.current?.scrollToEnd({ animated: true }),
      );

      try {
        const optimizedAsset = await optimizeChatImageForUpload(asset);
        const imageMimeType = optimizedAsset.mimeType || "image/jpeg";
        const ext = imageExtensionForMimeType(imageMimeType);

        const path = `${chatId}/${senderId}/image-${Date.now()}-${Math.random()
          .toString(36)
          .slice(2, 8)}.${ext}`;

        const stored = await uploadBinary(
          optimizedAsset.uri,
          path,
          imageMimeType,
          1000,
        );

        const item = await persistMessage({
          type: "image",
          body: caption || "",
          mediaUrl: stored,
          meta: replySnapshot
            ? {
                replyToId: replySnapshot.id,
                replyToSnapshot: {
                  senderName: replySnapshot.senderName,
                  body: replySnapshot.body,
                  type: replySnapshot.type,
                },
              }
            : {},
          optimisticId: optimistic.id,
        });

        updateMessagesAndCache((current) =>
          current.filter((message) => message.id !== optimistic.id),
        );

        setMediaUrls((current) => ({
          ...current,
          [item.id]: optimizedAsset.uri,
        }));

        void hydrateMedia([item]);

        setReplyingTo(null);
        requestAnimationFrame(() =>
          listRef.current?.scrollToEnd({ animated: true }),
        );
      } catch (error) {
        updateMessagesAndCache((current) =>
          current.filter((message) => message.id !== optimistic.id),
        );
        throw error;
      }
    },
    [
      chatId,
      currentProfile,
      hydrateMedia,
      persistMessage,
      replyingTo,
      updateMessagesAndCache,
    ],
  );

  const sendVideoAsset = useCallback(
    async (asset: PendingMedia, caption = "") => {
      const senderId = currentUserRef.current;
      if (!senderId || !chatId) throw new Error("Chat is not ready.");

      const replySnapshot = replyingTo
        ? {
            id: replyingTo.id,
            senderName: profileName(replyingTo.sender),
            body: displayBody(replyingTo),
            type: replyingTo.message_type,
          }
        : null;

      const optimistic = {
        ...makeOptimisticMessage({
          chatId,
          senderId,
          type: "video",
          body: caption || null,
          mediaUrl: asset.uri,
          sender: currentProfile,
          replyTo: replySnapshot,
        }),
        optimistic: true,
      };

      updateMessagesAndCache((current) =>
        [...current, optimistic].slice(-MAX_MESSAGES),
      );
      requestAnimationFrame(() =>
        listRef.current?.scrollToEnd({ animated: true }),
      );

      try {
        const optimizedVideo = await optimizeChatVideoForUpload(
          asset.uri,
          asset.mimeType,
        );
        if (!optimizedVideo.compressed) {
          showNotice(
            "Video compression unavailable",
            "The original video will be sent. Use a 1Go development build that includes the video-compression native module to enable optimized uploads.",
            "warning",
          );
        }

        const contentType = optimizedVideo.mimeType;
        const ext = contentType.includes("quicktime")
          ? "mov"
          : contentType.includes("webm")
            ? "webm"
            : "mp4";

        const path = `${chatId}/${senderId}/video-${Date.now()}-${Math.random()
          .toString(36)
          .slice(2, 8)}.${ext}`;

        const stored = await uploadBinary(
          optimizedVideo.uri,
          path,
          contentType,
          1000,
        );

        const item = await persistMessage({
          type: "video",
          body: caption || "",
          mediaUrl: stored,
          meta: replySnapshot
            ? {
                replyToId: replySnapshot.id,
                replyToSnapshot: {
                  senderName: replySnapshot.senderName,
                  body: replySnapshot.body,
                  type: replySnapshot.type,
                },
              }
            : {},
          optimisticId: optimistic.id,
        });

        updateMessagesAndCache((current) =>
          current.filter((message) => message.id !== optimistic.id),
        );

        setMediaUrls((current) => ({
          ...current,
          [item.id]: optimizedVideo.uri,
        }));

        void hydrateMedia([item]);

        setReplyingTo(null);
        requestAnimationFrame(() =>
          listRef.current?.scrollToEnd({ animated: true }),
        );
      } catch (error) {
        updateMessagesAndCache((current) =>
          current.filter((message) => message.id !== optimistic.id),
        );
        throw error;
      }
    },
    [
      chatId,
      currentProfile,
      hydrateMedia,
      persistMessage,
      replyingTo,
      showNotice,
      updateMessagesAndCache,
    ],
  );

  const sendPendingMedia = useCallback(async () => {
    const item = pendingMedia;
    if (!item || sending) return;

    setSending(true);

    try {
      if (item.kind === "image") {
        await sendImageAsset(
          {
            uri: item.uri,
            mimeType: item.mimeType,
            width: item.width,
            height: item.height,
          },
          mediaCaption.trim(),
        );
      } else {
        await sendVideoAsset(item, mediaCaption.trim());
      }

      setPendingMedia(null);
      setMediaCaption("");
    } catch (error: any) {
      showNotice(
        item.kind === "image" ? "Photo not sent" : "Video not sent",
        error?.message || "Please try again.",
        "danger",
      );
    } finally {
      setSending(false);
    }
  }, [
    mediaCaption,
    pendingMedia,
    sending,
    sendImageAsset,
    sendVideoAsset,
    showNotice,
  ]);

  const pickGalleryMedia = useCallback(async () => {
    setAttachmentVisible(false);

    try {
      const permission =
        await ImagePicker.requestMediaLibraryPermissionsAsync();

      if (!permission.granted) {
        showNotice(
          "Photos permission",
          "Photo library access is required to choose media.",
          "warning",
        );
        return;
      }

      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ["images", "videos"] as any,
        quality: 1,
        allowsEditing: false,
        selectionLimit: 1,
      });

      if (result.canceled || !result.assets?.[0]) return;

      const asset = result.assets[0];
      const isVideo =
        asset.type === "video" || (asset.mimeType || "").startsWith("video/");

      setMediaCaption("");
      setPendingMedia({
        kind: isVideo ? "video" : "image",
        uri: asset.uri,
        mimeType: asset.mimeType,
        width: asset.width,
        height: asset.height,
        duration: asset.duration ?? undefined,
      });
    } catch (error: any) {
      showNotice(
        "Media unavailable",
        error?.message || "Unable to choose media.",
        "danger",
      );
    }
  }, [showNotice]);

  const openCamera = useCallback(
    async (mode: "photo" | "video", autoRecord = false) => {
      setAttachmentVisible(false);
      setCameraChoiceVisible(false);

      try {
        const camera = cameraPermission?.granted
          ? cameraPermission
          : await requestCameraPermission();

        if (!camera?.granted) {
          showNotice(
            "Camera permission",
            "Camera access is required to use the camera.",
            "warning",
          );
          return;
        }

        if (mode === "video") {
          const mic = microphonePermission?.granted
            ? microphonePermission
            : await requestMicrophonePermission();

          if (!mic?.granted) {
            showNotice(
              "Microphone permission",
              "Microphone access is required to record video with sound.",
              "warning",
            );
            return;
          }
        }

        autoRecordVideoRef.current = autoRecord && mode === "video";
        setCameraMode(mode);
        setCameraFacing("back");
        setCameraReady(false);
        setVideoRecording(false);
        setCameraVisible(true);
      } catch (error: any) {
        showNotice(
          "Camera unavailable",
          error?.message || "Unable to open the camera.",
          "danger",
        );
      }
    },
    [
      cameraPermission,
      microphonePermission,
      requestCameraPermission,
      requestMicrophonePermission,
      showNotice,
    ],
  );

  const takePhoto = useCallback(async () => {
    if (
      !cameraRef.current ||
      !cameraReady ||
      cameraMode !== "photo" ||
      videoRecording
    ) {
      return;
    }

    try {
      const photo = await cameraRef.current.takePictureAsync({
        quality: 1,
      });

      if (!photo?.uri) return;

      autoRecordVideoRef.current = false;
      setCameraVisible(false);
      setCameraReady(false);
      setPendingMedia({
        kind: "image",
        uri: photo.uri,
        mimeType: "image/jpeg",
        width: photo.width ?? undefined,
        height: photo.height ?? undefined,
      });
      setMediaCaption("");
    } catch (error: any) {
      showNotice(
        "Photo failed",
        error?.message || "Unable to capture the photo.",
        "danger",
      );
    }
  }, [cameraMode, cameraReady, showNotice, videoRecording]);

  const startVideoRecording = useCallback(async () => {
    if (
      !cameraRef.current ||
      !cameraReady ||
      cameraMode !== "video" ||
      videoRecording
    ) {
      return;
    }

    try {
      videoStartedAtRef.current = Date.now();
      setVideoRecording(true);

      const result = await cameraRef.current.recordAsync({
        maxDuration: 60,
      });

      const duration = Math.max(
        1,
        videoStartedAtRef.current
          ? Math.floor((Date.now() - videoStartedAtRef.current) / 1000)
          : 1,
      );

      videoStartedAtRef.current = null;
      setVideoRecording(false);

      if (!result?.uri) {
        throw new Error("No video data was produced by the camera.");
      }

      setCameraVisible(false);
      setCameraReady(false);
      setPendingMedia({
        kind: "video",
        uri: result.uri,
        mimeType: "video/mp4",
        duration,
      });
      setMediaCaption("");
    } catch (error: any) {
      videoStartedAtRef.current = null;
      setVideoRecording(false);
      showNotice(
        "Video failed",
        error?.message || "Unable to record video.",
        "danger",
      );
    }
  }, [cameraMode, cameraReady, showNotice, videoRecording]);

  const toggleVideo = useCallback(async () => {
    if (videoRecording) {
      cameraRef.current?.stopRecording();
      return;
    }
    await startVideoRecording();
  }, [startVideoRecording, videoRecording]);

  const pickDocument = useCallback(async () => {
    setAttachmentVisible(false);

    try {
      const result = await DocumentPicker.getDocumentAsync({
        copyToCacheDirectory: true,
        multiple: false,
      });
      if (result.canceled || !result.assets?.[0]) return;

      const file = result.assets[0];
      const fileName = file.name || `file-${Date.now()}`;
      const mime = getAttachmentMimeType(fileName, file.mimeType);

      // Images selected from the Android file manager must become image
      // messages, not generic document cards (which cannot preview images).
      if (mime.startsWith("image/")) {
        setSending(true);
        await sendImageAsset(
          {
            uri: file.uri,
            mimeType: mime,
            width: undefined,
            height: undefined,
            name: fileName,
          },
          "",
        );
        return;
      }

      // Route selected videos through the same optimizer and video bubble
      // used by gallery and camera uploads.
      if (mime.startsWith("video/")) {
        setSending(true);
        await sendVideoAsset(
          {
            kind: "video",
            uri: file.uri,
            mimeType: mime,
          },
          "",
        );
        return;
      }

      // Audio files selected from storage use the audio renderer/player.
      if (mime.startsWith("audio/")) {
        setSending(true);
        const senderId = currentUserRef.current;
        if (!senderId || !chatId) {
          throw new Error("Your account session is not ready.");
        }
        const safeName = getSafeAttachmentName(fileName, mime);
        const path = `${chatId}/${senderId}/audio-${Date.now()}-${safeName}`;
        const replySnapshot = replyingTo
          ? {
              id: replyingTo.id,
              senderName: profileName(replyingTo.sender),
              body: displayBody(replyingTo),
              type: replyingTo.message_type,
            }
          : null;
        const audioMeta: PrivateMeta = {
          replyToId: replySnapshot?.id ?? null,
          replyToSnapshot: replySnapshot,
          payload: { mimeType: mime },
        };
        const optimisticBase = makeOptimisticMessage({
          chatId,
          senderId,
          type: "audio",
          body: null,
          mediaUrl: file.uri,
          sender: currentProfile,
          replyTo: replySnapshot,
        });
        const optimistic: Message = {
          ...optimisticBase,
          rawBody: encodeBody("", audioMeta),
          meta: audioMeta,
          optimistic: true,
        };
        updateMessagesAndCache((current) =>
          [...current, optimistic].slice(-MAX_MESSAGES),
        );
        setMediaUrls((current) => ({
          ...current,
          [optimistic.id]: file.uri,
        }));
        requestAnimationFrame(() =>
          listRef.current?.scrollToEnd({ animated: true }),
        );

        let stored: string | null = null;
        try {
          stored = await uploadBinary(file.uri, path, mime, 1000);
          const saved = await persistMessage({
            type: "audio",
            body: null,
            mediaUrl: stored,
            meta: audioMeta,
            optimisticId: optimistic.id,
          });
          updateMessagesAndCache((current) =>
            current.filter((message) => message.id !== optimistic.id),
          );
          if (saved?.id) {
            setMediaUrls((current) => {
              const next = { ...current };
              delete next[optimistic.id];
              next[saved.id] = file.uri;
              return next;
            });
            void hydrateMedia([saved]);
          }
          setReplyingTo(null);
        } catch (error) {
          updateMessagesAndCache((current) =>
            current.filter((message) => message.id !== optimistic.id),
          );
          setMediaUrls((current) => {
            const next = { ...current };
            delete next[optimistic.id];
            return next;
          });
          if (stored) {
            await supabase.storage
              .from(STORAGE_BUCKET)
              .remove([stored])
              .catch(() => undefined);
          }
          throw error;
        }
        return;
      }

      // Keep existing document handling for PDFs, office files, archives, etc.
      setSending(true);
      const senderId = currentUserRef.current;
      if (!senderId) throw new Error("Your account session is not ready.");
      const safeName = getSafeAttachmentName(fileName, mime);
      const path = `${chatId}/${senderId}/files/${Date.now()}-${safeName}`;
      const stored = await uploadBinary(file.uri, path, mime);
      const signed = await signMedia(stored);
      const replySnapshot = replyingTo
        ? {
            id: replyingTo.id,
            senderName: profileName(replyingTo.sender),
            body: displayBody(replyingTo),
            type: replyingTo.message_type,
          }
        : null;
      try {
        await persistMessage({
          type: "text",
          body: fileName,
          mediaUrl: stored,
          meta: {
            kind: "document",
            payload: {
              name: fileName,
              mimeType: mime,
              size: file.size ?? null,
              url: signed,
            },
            replyToId: replySnapshot?.id ?? null,
            replyToSnapshot: replySnapshot,
          },
        });
      } catch (error) {
        await supabase.storage
          .from(STORAGE_BUCKET)
          .remove([stored])
          .catch(() => undefined);
        throw error;
      }
      setReplyingTo(null);
    } catch (error: any) {
      showNotice(
        "File not sent",
        error?.message || "Please try again.",
        "danger",
      );
    } finally {
      setSending(false);
    }
  }, [
    chatId,
    currentProfile,
    hydrateMedia,
    persistMessage,
    replyingTo,
    sendImageAsset,
    sendVideoAsset,
    showNotice,
    updateMessagesAndCache,
  ]);

  const sendLocation = useCallback(async () => {
    setAttachmentVisible(false);
    try {
      const permission = await Location.requestForegroundPermissionsAsync();
      if (permission.status !== "granted") {
        showNotice(
          "Location permission",
          "Location access is required to share your location.",
          "warning",
        );
        return;
      }
      const position = await Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.Balanced,
      });
      const { latitude, longitude } = position.coords;
      const url = createMapsUrl(latitude, longitude);
      if (!url) throw new Error("The current location could not be prepared.");
      await persistMessage({
        type: "text",
        body: "Shared location",
        meta: {
          kind: "location",
          payload: { latitude, longitude, url, label: "Current location" },
        },
      });
      requestAnimationFrame(() =>
        listRef.current?.scrollToEnd({ animated: true }),
      );
    } catch (error: any) {
      showNotice(
        "Location not sent",
        error?.message || "Please try again.",
        "danger",
      );
    }
  }, [persistMessage, showNotice]);

  const sendEvent = useCallback(async () => {
    if (!eventTitle.trim()) return;
    try {
      await persistMessage({
        type: "text",
        body: eventTitle.trim(),
        meta: {
          kind: "event",
          payload: {
            title: eventTitle.trim(),
            when: eventWhen.trim() || "Time not specified",
          },
        },
      });
      setEventTitle("");
      setEventWhen("");
      setEventVisible(false);
      requestAnimationFrame(() =>
        listRef.current?.scrollToEnd({ animated: true }),
      );
    } catch (error: any) {
      showNotice(
        "Event not sent",
        error?.message || "Please try again.",
        "danger",
      );
    }
  }, [eventTitle, eventWhen, persistMessage, showNotice]);

  const performBlockUser = useCallback(async () => {
    if (!currentUserId || !otherPerson?.id) return;
    try {
      const existing = await supabase
        .from("user_blocks")
        .select("blocker_id, blocked_id")
        .eq("blocker_id", currentUserId)
        .eq("blocked_id", otherPerson.id)
        .maybeSingle();
      if (existing.error) throw existing.error;

      if (!existing.data) {
        const { error } = await supabase.from("user_blocks").insert({
          blocker_id: currentUserId,
          blocked_id: otherPerson.id,
        });
        if (error && error.code !== "23505") throw error;
      }

      setBlockedByMe(true);
      showNotice(
        "Person blocked",
        `${profileName(otherPerson)} has been blocked. You can unblock them from this chat menu at any time.`,
        "success",
      );
    } catch (error: any) {
      showNotice(
        "Block failed",
        error?.message || "We could not update the block status.",
        "danger",
      );
    }
  }, [currentUserId, otherPerson, showNotice]);

  const requestBlockUser = useCallback(() => {
    setMenuVisible(false);
    if (!currentUserId || !otherPerson?.id) return;
    showConfirm({
      title: "Block this person?",
      message: `You will stop receiving messages from ${profileName(otherPerson)}. You can unblock them later from this chat menu.`,
      confirmLabel: "Block person",
      danger: true,
      onConfirm: async () => {
        setConfirmDialog(null);
        await performBlockUser();
      },
    });
  }, [currentUserId, otherPerson, performBlockUser, showConfirm]);

  const unblockUser = useCallback(() => {
    setMenuVisible(false);
    if (!currentUserId || !otherPerson?.id) return;
    showConfirm({
      title: "Unblock this person?",
      message: `${profileName(otherPerson)} will be able to message you again if other chat controls allow it.`,
      confirmLabel: "Unblock",
      onConfirm: async () => {
        try {
          const { error } = await supabase
            .from("user_blocks")
            .delete()
            .eq("blocker_id", currentUserId)
            .eq("blocked_id", otherPerson.id);
          if (error) throw error;
          setBlockedByMe(false);
          setConfirmDialog(null);
          showNotice(
            "Person unblocked",
            `${profileName(otherPerson)} has been unblocked.`,
            "success",
          );
        } catch (error: any) {
          setConfirmDialog(null);
          showNotice(
            "Unblock failed",
            error?.message || "We could not remove the block.",
            "danger",
          );
        }
      },
    });
  }, [currentUserId, otherPerson, showConfirm, showNotice]);

  const reportUser = useCallback(() => {
    setMenuVisible(false);
    if (!currentUserId || !otherPerson?.id || !chatId) return;
    showConfirm({
      title: "Report this person?",
      message: "Your report will be sent to 1Go for review.",
      confirmLabel: "Send report",
      onConfirm: async () => {
        try {
          const { error } = await (supabase as any)
            .from("private_chat_reports")
            .insert({
              chat_id: chatId,
              reporter_id: currentUserId,
              reported_user_id: otherPerson.id,
              reason: "Reported from private chat",
            });
          if (error) throw error;
          setConfirmDialog(null);
          showNotice(
            "Report submitted",
            "Your report has been recorded for review.",
            "success",
          );
        } catch (error: any) {
          setConfirmDialog(null);
          showNotice(
            "Report failed",
            error?.message || "We could not submit the report.",
            "danger",
          );
        }
      },
    });
  }, [chatId, currentUserId, otherPerson, showConfirm, showNotice]);

  const sendCallRequest = useCallback(
    async (type: "voice" | "video" | "phone") => {
      setMenuVisible(false);

      if (
        !chatId ||
        !currentUserId ||
        !otherPerson?.id ||
        callBusy ||
        callActionLockRef.current ||
        privateCallMutationBusy
      ) {
        return;
      }

      callActionLockRef.current = true;
      privateCallMutationBusy = true;
      setCallBusy(true);

      try {
        const existing = await findActiveCall();

        if (existing) {
          showNotice(
            "Call already in progress",
            "End the current call before starting another one.",
            "warning",
          );
          return;
        }

        const { data: insertedRows, error } = await (supabase as any)
          .from("private_call_requests")
          .insert({
            chat_id: chatId,
            requester_id: currentUserId,
            responder_id: otherPerson.id,
            call_type: type,
            status: "pending",
          })
          .select(
            "id, chat_id, requester_id, responder_id, call_type, status, created_at",
          )
          .limit(1);

        if (error) throw error;

        const request = insertedRows?.[0];
        if (!request?.id) {
          throw new Error("The call request could not be created.");
        }

        setActiveCall({
          id: request.id,
          chatId,
          peerId: otherPerson.id,
          peer: otherPerson,
          callType: type,
          status: "calling",
          minimized: false,
          createdAt: request.created_at,
        });

        const callLabel = `${type === "video" ? "Video" : type === "phone" ? "Phone" : "Voice"} call`;
        void persistMessage({
          type: "text",
          body: callLabel,
          meta: {
            kind: "call",
            payload: {
              type,
              status: "Calling…",
              requestId: request.id,
              label: callLabel,
            },
          },
        }).catch((messageError: any) => {
          console.warn(
            "[1Go] Call event could not be added to chat:",
            messageError?.message,
          );
        });
      } catch (error: any) {
        console.error("[1Go] Call request failed:", error);
        showNotice(
          "Call unavailable",
          error?.message || "The call request could not be created.",
          "danger",
        );
      } finally {
        privateCallMutationBusy = false;
        callActionLockRef.current = false;
        setCallBusy(false);
      }
    },
    [
      callBusy,
      chatId,
      currentUserId,
      findActiveCall,
      otherPerson,
      persistMessage,
      showNotice,
    ],
  );

  const beginEditMessage = useCallback(
    (message: Message) => {
      const ageMs = Date.now() - new Date(message.created_at).getTime();

      if (ageMs > 30 * 60 * 1000) {
        setSelectedMessage(null);
        showNotice(
          "Editing unavailable",
          "Messages can only be edited within 30 minutes.",
          "warning",
        );
        return;
      }

      if (message.sender_id !== currentUserId || message.meta.deleted) {
        return;
      }

      setSelectedMessage(null);
      setEditingMessage(message);
      setEditMessageValue(displayBody(message));
      setEditVisible(true);
    },
    [currentUserId, showNotice],
  );

  const saveEditedMessage = useCallback(async () => {
    const message = editingMessage;
    const body = editMessageValue.trim();

    if (!message || !body || message.meta.deleted || !currentUserId) return;

    if (Date.now() - new Date(message.created_at).getTime() > 30 * 60 * 1000) {
      setEditVisible(false);
      setEditingMessage(null);
      showNotice(
        "Editing unavailable",
        "Messages can only be edited within 30 minutes.",
        "warning",
      );
      return;
    }

    try {
      const meta = { ...message.meta, editedAt: new Date().toISOString() };
      const { data, error } = await supabase
        .from("private_messages")
        .update({ message_body: encodeBody(body, meta) })
        .eq("id", message.id)
        .eq("sender_id", currentUserId)
        .select(
          "id, chat_id, sender_id, message_type, message_body, media_url, created_at, delivered_at, read_at",
        )
        .maybeSingle();
      if (error) throw error;
      if (!data)
        throw new Error("The message could not be updated. Please try again.");
      const updated = normalizeMessage(data, currentProfile);
      const nextMessages = messages.map((item) =>
        item.id === updated.id ? updated : item,
      );
      updateMessagesAndCache(() => nextMessages);
      setEditVisible(false);
      setEditingMessage(null);
      showNotice("Message edited", "Your message has been updated.", "success");
    } catch (error: any) {
      showNotice(
        "Edit failed",
        error?.message || "Please try again.",
        "danger",
      );
    }
  }, [
    currentProfile,
    currentUserId,
    editMessageValue,
    editingMessage,
    messages,
    showNotice,
    updateMessagesAndCache,
  ]);

  const deleteForMe = useCallback(
    (message: Message) => {
      hiddenForMeRef.current.add(message.id);
      updateMessagesAndCache((current) =>
        current.filter((item) => item.id !== message.id),
      );
      setMediaUrls((current) => {
        const next = { ...current };
        delete next[message.id];
        return next;
      });
      setDeleteChoiceMessage(null);
      setSelectedMessage(null);
      showNotice(
        "Message deleted",
        "The message was removed from your chat.",
        "success",
      );
    },
    [showNotice, updateMessagesAndCache],
  );

  const deleteForEveryone = useCallback(
    async (message: Message) => {
      if (
        !currentUserId ||
        message.sender_id !== currentUserId ||
        message.meta.deleted
      ) {
        return;
      }

      if (
        Date.now() - new Date(message.created_at).getTime() >
        2 * 24 * 60 * 60 * 1000
      ) {
        setDeleteChoiceMessage(null);
        showNotice(
          "Delete for everyone unavailable",
          "Messages can only be deleted for everyone within 2 days.",
          "warning",
        );
        return;
      }

      try {
        const meta: PrivateMeta = {
          ...message.meta,
          deleted: true,
          editedAt: null,
          payload: {
            ...(message.meta.payload || {}),
            deletedAt: new Date().toISOString(),
          },
        };

        const { data, error } = await supabase
          .from("private_messages")
          .update({
            message_body: encodeBody("This message was deleted", meta),
            media_url: null,
          })
          .eq("id", message.id)
          .eq("sender_id", currentUserId)
          .select(
            "id, chat_id, sender_id, message_type, message_body, media_url, created_at, delivered_at, read_at",
          )
          .maybeSingle();

        if (error) throw error;
        if (!data) {
          throw new Error("The message could not be deleted for everyone.");
        }

        const updated = normalizeMessage(data, currentProfile);
        updateMessagesAndCache((current) =>
          current.map((item) => (item.id === updated.id ? updated : item)),
        );
        setMediaUrls((current) => {
          const next = { ...current };
          delete next[message.id];
          return next;
        });
        setDeleteChoiceMessage(null);
        setSelectedMessage(null);
        showNotice(
          "Message deleted",
          "This message was deleted for everyone.",
          "success",
        );
      } catch (error: any) {
        setDeleteChoiceMessage(null);
        showNotice(
          "Delete failed",
          error?.message || "Please try again.",
          "danger",
        );
      }
    },
    [currentProfile, currentUserId, showNotice, updateMessagesAndCache],
  );

  const deleteMessage = useCallback(
    (message: Message) => {
      if (message.sender_id !== currentUserId || message.meta.deleted) {
        return;
      }

      setSelectedMessage(null);
      setDeleteChoiceMessage(message);
    },
    [currentUserId],
  );

  const reactToMessage = useCallback(
    async (message: Message, emoji: string) => {
      if (!currentUserId || message.meta.deleted) return;

      try {
        const table = (supabase as any).from("private_message_reactions");

        const { data: existing, error: existingError } = await table
          .select("id")
          .eq("message_id", message.id)
          .eq("user_id", currentUserId)
          .eq("emoji", emoji)
          .maybeSingle();

        if (existingError) throw existingError;

        if (existing?.id) {
          const { error } = await table
            .delete()
            .eq("id", existing.id)
            .eq("user_id", currentUserId);
          if (error) throw error;
        } else {
          const { error } = await table.insert({
            message_id: message.id,
            chat_id: chatId,
            user_id: currentUserId,
            emoji,
          });
          if (error && error.code !== "23505") throw error;
        }

        setMessageReactions((current: ReactionMap): ReactionMap => {
          const messageReactions = current[message.id] || {};
          const users = new Set(messageReactions[emoji] || []);

          if (users.has(currentUserId)) users.delete(currentUserId);
          else users.add(currentUserId);

          const nextEmojiMap: Record<string, string[]> = {
            ...messageReactions,
          };

          if (users.size) nextEmojiMap[emoji] = Array.from(users);
          else delete nextEmojiMap[emoji];

          const next: ReactionMap = {
            ...current,
            [message.id]: nextEmojiMap,
          };

          updateMessagesAndCache((items) =>
            items.map((item) =>
              item.id === message.id
                ? {
                    ...item,
                    meta: {
                      ...item.meta,
                      reactions: next[message.id],
                    },
                  }
                : item,
            ),
          );

          return next;
        });
      } catch (error: any) {
        showNotice(
          "Reaction failed",
          error?.message || "Please try again.",
          "danger",
        );
      }
    },
    [chatId, currentUserId, showNotice, updateMessagesAndCache],
  );

  const copyMessage = useCallback(
    async (message: Message) => {
      setSelectedMessage(null);
      try {
        await Clipboard.setStringAsync(displayBody(message));
        showNotice(
          "Copied",
          "Message text copied to your clipboard.",
          "success",
        );
      } catch (error: any) {
        showNotice(
          "Copy failed",
          error?.message || "Please try again.",
          "danger",
        );
      }
    },
    [showNotice],
  );

  const shareMessage = useCallback(async (message: Message) => {
    setSelectedMessage(null);
    try {
      await Share.share({ message: displayBody(message) });
    } catch {}
  }, []);

  const loadForwardTargets = useCallback(async () => {
    if (!currentUserId) return;
    setForwardLoading(true);
    try {
      const { data: memberships, error: membershipError } = await supabase
        .from("private_chat_members")
        .select("chat_id")
        .eq("user_id", currentUserId)
        .limit(80);
      if (membershipError) throw membershipError;
      const ids = [
        ...new Set(
          (memberships || []).map((row: any) => row.chat_id).filter(Boolean),
        ),
      ]
        .filter((value) => value !== chatId)
        .slice(0, 40);
      if (!ids.length) {
        setForwardTargets([]);
        return;
      }
      const [
        { data: chats, error: chatError },
        { data: members, error: membersError },
      ] = await Promise.all([
        supabase.from("private_chats").select("id, name").in("id", ids),
        supabase
          .from("private_chat_members")
          .select("chat_id, user_id")
          .in("chat_id", ids),
      ]);
      if (chatError) throw chatError;
      if (membersError) throw membersError;
      const otherIds = [
        ...new Set(
          (members || [])
            .map((row: any) => row.user_id)
            .filter((id: string) => id !== currentUserId),
        ),
      ];
      const { data: profiles, error: profileError } = otherIds.length
        ? await supabase
            .from("profiles")
            .select("id, display_name, username, profile_photo_url")
            .in("id", otherIds)
        : { data: [], error: null };
      if (profileError) throw profileError;
      const profileMap = new Map(
        (profiles || []).map((item: any) => [item.id, item as Profile]),
      );
      const result: ForwardTarget[] = [];
      for (const id of ids) {
        const member = (members || []).find(
          (row: any) => row.chat_id === id && row.user_id !== currentUserId,
        );
        if (!member) continue;
        const profile = profileMap.get(member.user_id);
        if (!profile) continue;
        result.push({
          chatId: id,
          userId: member.user_id,
          name: profileName(profile),
          username: profileUsername(profile),
          avatarUrl: await resolveProfileImage(profileAvatar(profile)),
        });
      }
      setForwardTargets(result);
    } catch (error: any) {
      showNotice(
        "Forwarding unavailable",
        error?.message || "Could not load your conversations.",
        "danger",
      );
    } finally {
      setForwardLoading(false);
    }
  }, [chatId, currentUserId, showNotice]);

  const forwardMessageToChat = useCallback(
    async (target: ForwardTarget) => {
      const message = forwardMessageTarget;
      if (!message || !currentUserId) return;
      try {
        const forwardedBody = encodeBody(message.body || "", {
          ...message.meta,
          forwarded: true,
          payload: {
            ...(message.meta.payload || {}),
            forwardedFromChatId: chatId,
            forwardedFromMessageId: message.id,
            forwardedFromName: profileName(message.sender),
          },
        });
        const { error } = await supabase.from("private_messages").insert({
          chat_id: target.chatId,
          sender_id: currentUserId,
          message_type: message.message_type,
          message_body: forwardedBody,
          media_url: message.media_url,
        });
        if (error) throw error;
        setForwardVisible(false);
        setForwardMessageTarget(null);
        setForwardSearch("");
        showNotice("Message forwarded", `Sent to ${target.name}.`, "success");
      } catch (error: any) {
        showNotice(
          "Forward failed",
          error?.message || "Please try again.",
          "danger",
        );
      }
    },
    [chatId, currentUserId, forwardMessageTarget, showNotice],
  );

  const forwardMessage = useCallback(
    (message: Message) => {
      setSelectedMessage(null);
      setForwardMessageTarget(message);
      setForwardSearch("");
      setForwardVisible(true);
      if (!forwardTargets.length) void loadForwardTargets();
    },
    [forwardTargets.length, loadForwardTargets],
  );

  const setChatBackground = useCallback(
    async (background: string) => {
      if (!chatId || !currentUserId) return;
      try {
        setChatBackgroundColor(background);
        setChatWallpaperUrl(null);
        const { error } = await (supabase as any)
          .from("conversation_preferences")
          .upsert(
            {
              user_id: currentUserId,
              conversation_type: "message",
              conversation_id: chatId,
              wallpaper_color: background,
              wallpaper_url: null,
            },
            { onConflict: "user_id,conversation_type,conversation_id" },
          );
        if (error) throw error;
        setThemeVisible(false);
      } catch (error: any) {
        showNotice(
          "Theme not saved",
          error?.message || "Please try again.",
          "danger",
        );
      }
    },
    [chatId, currentUserId, showNotice],
  );

  const pickChatWallpaper = useCallback(async () => {
    if (!chatId || !currentUserId) return;
    try {
      const permission =
        await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!permission.granted) {
        showNotice(
          "Photos permission",
          "Photo library access is required to choose a wallpaper.",
          "warning",
        );
        return;
      }
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ["images"] as any,
        quality: 1,
        allowsEditing: true,
        aspect: [9, 16],
        selectionLimit: 1,
      });
      if (result.canceled || !result.assets?.[0]) return;
      const asset = result.assets[0];
      const optimizedAsset = await optimizeChatImageForUpload({
        uri: asset.uri,
        mimeType: asset.mimeType,
        width: asset.width,
        height: asset.height,
        name: asset.fileName || undefined,
      });
      const imageMimeType = optimizedAsset.mimeType || "image/jpeg";
      const imageExt = imageExtensionForMimeType(imageMimeType);
      const path = `${chatId}/${currentUserId}/wallpaper-${Date.now()}.${imageExt}`;
      const stored = await uploadBinary(
        optimizedAsset.uri,
        path,
        imageMimeType,
        1000,
      );
      const signed = await signMedia(stored);
      if (!signed) throw new Error("The wallpaper could not be prepared.");
      const { error } = await (supabase as any)
        .from("conversation_preferences")
        .upsert(
          {
            user_id: currentUserId,
            conversation_type: "message",
            conversation_id: chatId,
            wallpaper_url: stored,
            wallpaper_color: null,
          },
          { onConflict: "user_id,conversation_type,conversation_id" },
        );
      if (error) throw error;
      setChatWallpaperUrl(signed);
      setChatBackgroundColor(null);
      setThemeVisible(false);
      showNotice(
        "Wallpaper saved",
        "Your chat background has been updated.",
        "success",
      );
    } catch (error: any) {
      showNotice(
        "Wallpaper failed",
        error?.message || "Please try again.",
        "danger",
      );
    }
  }, [chatId, currentUserId, showNotice]);

  const openSharedLocation = useCallback(
    async (url: string, latitude?: unknown, longitude?: unknown) => {
      const lat = Number(latitude);
      const lng = Number(longitude);
      const hasCoordinates =
        latitude !== null &&
        latitude !== undefined &&
        longitude !== null &&
        longitude !== undefined &&
        Number.isFinite(lat) &&
        Number.isFinite(lng) &&
        lat >= -90 &&
        lat <= 90 &&
        lng >= -180 &&
        lng <= 180;

      const candidateUrl = (url || "").trim();
      const secureUrl = candidateUrl.replace(
        /^http:\/\/(maps\.google\.com|www\.google\.com)/i,
        "https://$1",
      );
      const webUrl = /^https?:\/\//i.test(secureUrl)
        ? secureUrl
        : hasCoordinates
          ? createMapsUrl(lat, lng)
          : null;

      try {
        // Android maps apps understand geo: URIs more reliably than a web URL.
        if (Platform.OS === "android" && hasCoordinates) {
          try {
            await Linking.openURL(
              `geo:${lat},${lng}?q=${lat},${lng}(Shared%20location)`,
            );
            return;
          } catch {
            // Continue to the HTTPS fallback if no map app handles geo:.
          }
        }

        if (webUrl) {
          await Linking.openURL(webUrl);
          return;
        }

        if (/^geo:/i.test(candidateUrl)) {
          await Linking.openURL(candidateUrl);
          return;
        }

        throw new Error(
          "This shared location does not contain a valid map link.",
        );
      } catch (error: any) {
        console.warn("[1Go] Could not open shared location:", error);
        showNotice(
          "Location unavailable",
          "Could not open this location. Check that a browser or maps app is installed, then try again.",
          "danger",
        );
      }
    },
    [showNotice],
  );

  const openSharedDocument = useCallback(
    async (item: Message) => {
      const fileName = String(
        item.meta.payload?.name || item.body || "shared-file",
      );
      const mimeType = getAttachmentMimeType(
        fileName,
        item.meta.payload?.mimeType,
      );

      try {
        // Re-sign the stored Supabase path when needed so expired links do not break.
        const remoteUrl = await signMedia(
          item.media_url || item.meta.payload?.url || null,
        );
        if (!remoteUrl) {
          throw new Error(
            "The file link could not be prepared. Please try again.",
          );
        }

        const baseDirectory =
          FileSystem.cacheDirectory || FileSystem.documentDirectory;
        if (!baseDirectory) {
          throw new Error(
            "This device does not provide a writable file location.",
          );
        }

        const safeName = getSafeAttachmentName(fileName, mimeType);
        const separator = baseDirectory.endsWith("/") ? "" : "/";
        const destination = `${baseDirectory}${separator}${Date.now()}-${safeName}`;

        // Most Android document viewers cannot open a private HTTPS storage link
        // directly. Download to app cache, then grant the viewer read access.
        const downloaded = await FileSystem.downloadAsync(
          remoteUrl,
          destination,
        );
        if (!downloaded?.uri) {
          throw new Error("The attachment could not be downloaded.");
        }

        if (Platform.OS === "android") {
          try {
            const contentUri = await FileSystem.getContentUriAsync(
              downloaded.uri,
            );
            await IntentLauncher.startActivityAsync(
              "android.intent.action.VIEW",
              {
                data: contentUri,
                flags: 1, // FLAG_GRANT_READ_URI_PERMISSION
                type: mimeType,
              },
            );
            return;
          } catch (intentError) {
            // If Android has no compatible viewer, present its share/open sheet.
            console.warn(
              "[1Go] No direct viewer opened the attachment; using share sheet:",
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
          "No compatible app could open this file. Install a viewer for this file type and try again.",
        );
      } catch (error: any) {
        console.warn("[1Go] Could not open shared attachment:", error);
        const rawMessage = String(error?.message || "");
        const friendlyMessage =
          /no activity|activity not found|no handler|intent/i.test(rawMessage)
            ? "No app on this device can open this file type. Install a compatible document viewer and try again."
            : rawMessage ||
              "Unable to open this attachment. Check your connection and try again.";
        showNotice("Unable to open attachment", friendlyMessage, "danger");
      }
    },
    [showNotice],
  );

  const renderItem = useCallback(
    ({ item }: { item: ListItem }) => {
      if (item.kind === "date") {
        return (
          <View style={styles.dateSeparatorWrap}>
            <View
              style={[
                styles.dateSeparator,
                {
                  backgroundColor: colors.background,
                  borderColor: colors.border,
                },
              ]}
            >
              <Text
                style={[
                  styles.dateSeparatorText,
                  { color: colors.textSecondary },
                ]}
              >
                {item.label}
              </Text>
            </View>
          </View>
        );
      }
      const message = item.message;
      return (
        <MessageBubble
          item={message}
          own={message.sender_id === currentUserId}
          colors={messageColors}
          themePrimaryColor={colors.recipient}
          timeFormat={timeFormat}
          mediaUrl={
            mediaUrls[message.id] ||
            (/^https?:\/\//i.test(message.media_url || "") &&
            !(message.media_url || "").includes("/storage/v1/object/")
              ? message.media_url
              : null)
          }
          onLongPress={(selected) => setSelectedMessage(selected)}
          onReply={(selected) => {
            setReplyingTo(selected);
            requestAnimationFrame(() =>
              listRef.current?.scrollToEnd({ animated: true }),
            );
          }}
          onImage={(_, url) => setImagePreview(url)}
          onLocation={(url, latitude, longitude) => {
            void openSharedLocation(url, latitude, longitude);
          }}
          onDocument={(selected) => {
            void openSharedDocument(selected);
          }}
        />
      );
    },
    [
      messageColors,
      currentUserId,
      timeFormat,
      mediaUrls,
      openSharedLocation,
      openSharedDocument,
    ],
  );

  const onScroll = useCallback(
    (e: any) => {
      const { contentOffset, layoutMeasurement, contentSize } = e.nativeEvent;
      const distanceFromEnd =
        contentSize.height - (contentOffset.y + layoutMeasurement.height);
      setShowJump(distanceFromEnd > 220);
      const centerY = contentOffset.y + layoutMeasurement.height / 2;
      const index = listItems.findIndex((item) => item.kind === "message");
      if (index >= 0) {
        const roughIndex = Math.max(
          0,
          Math.min(listItems.length - 1, Math.floor(centerY / 90)),
        );
        const candidate = listItems[roughIndex];
        if (candidate?.kind === "message")
          setFloatingDate(dateLabel(candidate.message.created_at));
      }
    },
    [listItems],
  );

  if (loading && !chat) {
    return (
      <SafeAreaView
        style={[styles.safeArea, { backgroundColor: colors.background }]}
      >
        <View style={styles.loadingWrap}>
          <ActivityIndicator size="large" color={colors.primary} />
          <Text style={[styles.loadingText, { color: colors.textSecondary }]}>
            Opening conversation...
          </Text>
        </View>
      </SafeAreaView>
    );
  }

  if (!chat) {
    return (
      <SafeAreaView
        style={[styles.safeArea, { backgroundColor: colors.background }]}
      >
        <View style={styles.loadingWrap}>
          <Text style={[styles.emptyTitle, { color: colors.textPrimary }]}>
            Conversation not found
          </Text>
          <Pressable
            onPress={handleBack}
            style={[styles.primaryButton, { backgroundColor: colors.primary }]}
          >
            <Text style={styles.primaryButtonText}>Back to Messages</Text>
          </Pressable>
        </View>
      </SafeAreaView>
    );
  }

  const displayName =
    profileName(otherPerson) !== "User" ? profileName(otherPerson) : "1Go User";
  const avatar = otherAvatarUrl || null;
  const canSend = Boolean(messageText.trim()) && !sending;

  return (
    <SafeAreaView
      style={[styles.safeArea, { backgroundColor: colors.background }]}
    >
      <KeyboardAvoidingView
        style={styles.container}
        behavior={Platform.OS === "ios" ? "padding" : "height"}
        keyboardVerticalOffset={Platform.OS === "ios" ? 4 : 0}
      >
        <View
          style={[
            styles.header,
            {
              borderBottomColor: colors.divider,
              backgroundColor: colors.background,
            },
          ]}
        >
          <Pressable
            onPress={handleBack}
            hitSlop={10}
            style={styles.headerIcon}
          >
            <Ionicons name="arrow-back" size={22} color={colors.textPrimary} />
          </Pressable>
          <Pressable onPress={openOtherProfile} style={styles.headerIdentity}>
            {avatar ? (
              <Image source={{ uri: avatar }} style={styles.headerAvatar} />
            ) : (
              <View
                style={[
                  styles.headerAvatar,
                  {
                    backgroundColor: colors.disabledBackground,
                    alignItems: "center",
                    justifyContent: "center",
                  },
                ]}
              >
                <Ionicons
                  name="person-outline"
                  size={21}
                  color={colors.textSecondary}
                />
              </View>
            )}
            <View style={{ flex: 1 }}>
              <Text
                numberOfLines={1}
                style={[styles.headerName, { color: colors.textPrimary }]}
              >
                {displayName}
              </Text>
              {otherActivity ? (
                <View style={styles.headerActivityRow}>
                  {otherActivity === "recording" ? (
                    <Ionicons name="mic" size={12} color={colors.warning} />
                  ) : (
                    <View style={styles.headerTypingDots}>
                      <View
                        style={[
                          styles.headerTypingDot,
                          { backgroundColor: colors.primary },
                        ]}
                      />
                      <View
                        style={[
                          styles.headerTypingDot,
                          { backgroundColor: colors.primary },
                        ]}
                      />
                      <View
                        style={[
                          styles.headerTypingDot,
                          { backgroundColor: colors.primary },
                        ]}
                      />
                    </View>
                  )}
                  <Text
                    numberOfLines={1}
                    style={[
                      styles.headerStatus,
                      {
                        color:
                          otherActivity === "recording"
                            ? colors.warning
                            : colors.primary,
                        fontWeight: "700",
                      },
                    ]}
                  >
                    {otherActivity === "recording"
                      ? "recording audio…"
                      : "typing…"}
                  </Text>
                </View>
              ) : profileUsername(otherPerson) ? (
                <Text
                  numberOfLines={1}
                  style={[styles.headerStatus, { color: colors.textSecondary }]}
                >
                  @{profileUsername(otherPerson)}
                </Text>
              ) : null}
            </View>
          </Pressable>
          <Pressable
            onPress={() => setMenuVisible(true)}
            hitSlop={10}
            style={styles.headerIcon}
          >
            <Ionicons
              name="ellipsis-horizontal"
              size={22}
              color={colors.textPrimary}
            />
          </Pressable>
        </View>

        {viewEyeVisible ? (
          <Animated.View
            pointerEvents="none"
            style={[
              styles.viewEyeIndicator,
              {
                opacity: viewEyeOpacity,
                transform: [{ translateY: viewEyeOffsetY }],
              },
            ]}
          >
            <Animated.View
              style={[
                styles.viewEyeShell,
                {
                  backgroundColor: colors.surface,
                  borderColor: colors.primary,
                  transform: [{ scaleY: viewEyeScaleY }],
                },
              ]}
            >
              <Animated.View
                style={[
                  styles.viewEyePupil,
                  {
                    backgroundColor: colors.primary,
                    transform: [{ translateX: viewEyePupilX }],
                  },
                ]}
              />
            </Animated.View>
          </Animated.View>
        ) : null}

        {floatingDate ? (
          <View pointerEvents="none" style={styles.floatingDateWrap}>
            <View
              style={[
                styles.floatingDate,
                { backgroundColor: colors.surface, borderColor: colors.border },
              ]}
            >
              <Text
                style={[
                  styles.floatingDateText,
                  { color: colors.textSecondary },
                ]}
              >
                {floatingDate}
              </Text>
            </View>
          </View>
        ) : null}

        {searchVisible ? (
          <View
            style={[
              styles.searchBar,
              { backgroundColor: colors.surface, borderColor: colors.border },
            ]}
          >
            <Ionicons name="search" size={18} color={colors.textSecondary} />
            <TextInput
              value={searchText}
              onChangeText={(text) => {
                setSearchText(text);
                setSearchIndex(0);
              }}
              autoFocus
              placeholder="Search messages"
              placeholderTextColor={colors.textSecondary}
              style={[styles.searchInput, { color: colors.textPrimary }]}
            />
            <Text style={[styles.searchCount, { color: colors.textSecondary }]}>
              {searchMatches.length
                ? `${searchIndex + 1}/${searchMatches.length}`
                : "0"}
            </Text>
            <Pressable
              onPress={() =>
                searchMatches.length &&
                setSearchIndex(
                  (value) =>
                    (value - 1 + searchMatches.length) % searchMatches.length,
                )
              }
            >
              <Ionicons
                name="chevron-up"
                size={18}
                color={colors.textPrimary}
              />
            </Pressable>
            <Pressable
              onPress={() =>
                searchMatches.length &&
                setSearchIndex((value) => (value + 1) % searchMatches.length)
              }
            >
              <Ionicons
                name="chevron-down"
                size={18}
                color={colors.textPrimary}
              />
            </Pressable>
            <Pressable
              onPress={() => {
                setSearchVisible(false);
                setSearchText("");
              }}
            >
              <Ionicons name="close" size={18} color={colors.textPrimary} />
            </Pressable>
          </View>
        ) : null}

        {blockedByMe || blockedByThem ? (
          <View
            style={[
              styles.blockBanner,
              {
                backgroundColor: colors.surface,
                borderBottomColor: colors.divider,
              },
            ]}
          >
            <Ionicons name="ban-outline" size={18} color={colors.warning} />
            <Text
              style={[styles.blockBannerText, { color: colors.textSecondary }]}
            >
              {blockedByMe
                ? "You blocked this person."
                : "This person has blocked you."}
            </Text>
          </View>
        ) : null}

        <View
          style={[
            styles.listWrap,
            { backgroundColor: chatBackgroundColor || colors.background },
          ]}
        >
          {!chatWallpaperUrl && !chatBackgroundColor ? (
            <ChatWallpaper
              colors={colors}
              mode={scheme === "dark" ? "dark" : "light"}
            />
          ) : null}
          {chatWallpaperUrl ? (
            <>
              <ImageBackground
                source={{ uri: chatWallpaperUrl }}
                resizeMode="cover"
                style={styles.chatWallpaperImage}
                imageStyle={styles.chatWallpaperImageInner}
              />
              <View pointerEvents="none" style={styles.chatWallpaperOverlay} />
            </>
          ) : null}
          <FlatList
            ref={listRef}
            data={listItems}
            keyExtractor={(item) => item.id}
            renderItem={renderItem}
            onScroll={onScroll}
            scrollEventThrottle={80}
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={styles.messagesContent}
            removeClippedSubviews={Platform.OS === "android"}
            initialNumToRender={18}
            maxToRenderPerBatch={10}
            updateCellsBatchingPeriod={40}
            windowSize={9}
            onContentSizeChange={() => {
              if (!showJump)
                requestAnimationFrame(() =>
                  listRef.current?.scrollToEnd({ animated: false }),
                );
            }}
            ListEmptyComponent={
              <View style={styles.emptyChat}>
                <Ionicons
                  name="chatbubble-ellipses-outline"
                  size={44}
                  color={colors.textSecondary}
                />
                <Text
                  style={[styles.emptyChatTitle, { color: colors.textPrimary }]}
                >
                  Start the conversation
                </Text>
                <Text
                  style={[
                    styles.emptyChatText,
                    { color: colors.textSecondary },
                  ]}
                >
                  Send a message to begin chatting.
                </Text>
              </View>
            }
            ListFooterComponent={<View style={{ height: 8 }} />}
          />
          {showJump ? (
            <Pressable
              onPress={() => listRef.current?.scrollToEnd({ animated: true })}
              style={[
                styles.jumpButton,
                { backgroundColor: colors.surface, borderColor: colors.border },
              ]}
            >
              <Ionicons name="arrow-down" size={18} color={colors.primary} />
            </Pressable>
          ) : null}
        </View>

        {replyingTo ? (
          <View
            style={[
              styles.replyComposer,
              {
                backgroundColor: colors.surface,
                borderTopColor: colors.divider,
              },
            ]}
          >
            <View
              style={[
                styles.replyComposerAccent,
                { backgroundColor: colors.primary },
              ]}
            />
            <View style={{ flex: 1 }}>
              <Text
                style={[styles.replyComposerTitle, { color: colors.primary }]}
                numberOfLines={1}
              >
                Replying to {profileName(replyingTo.sender)}
              </Text>
              <Text
                style={[
                  styles.replyComposerText,
                  { color: colors.textSecondary },
                ]}
                numberOfLines={1}
              >
                {displayBody(replyingTo)}
              </Text>
            </View>
            <Pressable onPress={() => setReplyingTo(null)}>
              <Ionicons
                name="close-circle"
                size={20}
                color={colors.textSecondary}
              />
            </Pressable>
          </View>
        ) : null}

        {blockedByMe || blockedByThem ? null : (
          <View
            style={[
              styles.composer,
              {
                backgroundColor: colors.surface,
                borderTopColor: colors.divider,
                paddingBottom: Math.max(8, insets.bottom > 0 ? 8 : 9),
              },
            ]}
          >
            <Pressable
              onPress={() => setAttachmentVisible(true)}
              disabled={recording}
              style={[styles.composerIcon, recording && { opacity: 0.45 }]}
              hitSlop={5}
            >
              <Ionicons
                name="add-circle-outline"
                size={24}
                color={colors.primary}
              />
            </Pressable>
            <TextInput
              value={messageText}
              onChangeText={handleComposerTextChange}
              onBlur={() => {
                if (typingIdleTimeoutRef.current) {
                  clearTimeout(typingIdleTimeoutRef.current);
                  typingIdleTimeoutRef.current = null;
                }
                publishChatActivity("idle", true);
              }}
              editable={!recording}
              placeholder={recording ? "Recording voice message…" : "Message"}
              placeholderTextColor={colors.textSecondary}
              multiline
              style={[
                styles.input,
                {
                  backgroundColor: colors.background,
                  borderColor: colors.inputBorder,
                  color: colors.textPrimary,
                },
              ]}
            />
            <Pressable
              onPress={() => setEmojiVisible(true)}
              disabled={recording}
              style={[styles.composerIcon, recording && { opacity: 0.45 }]}
              hitSlop={5}
            >
              <Ionicons
                name="happy-outline"
                size={23}
                color={colors.textSecondary}
              />
            </Pressable>
            <Pressable
              onPress={() => {
                if (cameraLongPressRef.current) {
                  cameraLongPressRef.current = false;
                  return;
                }
                setCameraChoiceVisible(true);
              }}
              onLongPress={() => {
                cameraLongPressRef.current = true;
                void openCamera("video", true);
              }}
              disabled={recording}
              delayLongPress={320}
              style={[styles.composerIcon, recording && { opacity: 0.45 }]}
              hitSlop={5}
            >
              <Ionicons
                name="camera-outline"
                size={23}
                color={colors.textSecondary}
              />
            </Pressable>
            <Pressable
              onPress={() => {
                if (recording) {
                  void stopRecording(false);
                } else if (canSend) {
                  void sendText();
                } else {
                  void startRecording();
                }
              }}
              onLongPress={!canSend && !recording ? startRecording : undefined}
              disabled={sending}
              delayLongPress={260}
              style={[
                styles.sendButton,
                {
                  backgroundColor: recording
                    ? colors.warning
                    : canSend
                      ? chatAccent || colors.primary
                      : colors.disabledBackground,
                },
              ]}
            >
              {sending ? (
                <ActivityIndicator size="small" color="#fff" />
              ) : recording ? (
                <View style={styles.recordingButtonContent}>
                  <Ionicons name="stop" size={12} color="#fff" />
                  <Text style={styles.recordingTimerText}>
                    {`0:${String(recordingSeconds).padStart(2, "0")}`}
                  </Text>
                </View>
              ) : (
                <Ionicons
                  name={canSend ? "send" : "mic"}
                  size={18}
                  color={canSend ? "#fff" : colors.textSecondary}
                />
              )}
            </Pressable>
          </View>
        )}
      </KeyboardAvoidingView>

      <Modal
        visible={cameraChoiceVisible}
        transparent
        animationType="slide"
        onRequestClose={() => setCameraChoiceVisible(false)}
      >
        <Pressable
          style={styles.modalBackdrop}
          onPress={() => setCameraChoiceVisible(false)}
        >
          <Pressable
            style={[
              styles.sheet,
              {
                backgroundColor: colors.surface,
                paddingBottom: Math.max(18, insets.bottom + 14),
              },
            ]}
            onPress={(event) => event.stopPropagation()}
          >
            <View
              style={[styles.sheetHandle, { backgroundColor: colors.border }]}
            />
            <Text style={[styles.sheetTitle, { color: colors.textPrimary }]}>
              Camera
            </Text>

            <View style={styles.cameraChoiceRow}>
              <AttachAction
                icon="camera-outline"
                label="Take photo"
                color={colors.primary}
                onPress={() => void openCamera("photo")}
              />
              <AttachAction
                icon="videocam-outline"
                label="Record video"
                color={colors.primary}
                onPress={() => void openCamera("video")}
              />
            </View>
          </Pressable>
        </Pressable>
      </Modal>

      <Modal
        visible={cameraVisible}
        animationType="slide"
        onRequestClose={() => {
          if (!videoRecording) {
            setCameraReady(false);
            setCameraVisible(false);
          }
        }}
      >
        <View style={styles.cameraScreen}>
          <CameraView
            ref={cameraRef}
            style={StyleSheet.absoluteFill}
            facing={cameraFacing}
            mode={cameraMode === "photo" ? "picture" : "video"}
            onCameraReady={() => {
              setCameraReady(true);
              if (
                cameraMode === "video" &&
                autoRecordVideoRef.current &&
                !videoRecording
              ) {
                autoRecordVideoRef.current = false;
                requestAnimationFrame(() => void startVideoRecording());
              }
            }}
          />
          <SafeAreaView style={styles.cameraOverlay}>
            <View style={styles.cameraTopBar}>
              <Pressable
                onPress={() => {
                  if (!videoRecording) {
                    setCameraReady(false);
                    setCameraVisible(false);
                  }
                }}
                style={styles.cameraCircle}
              >
                <Ionicons name="close" size={22} color="#fff" />
              </Pressable>
              <Text style={styles.cameraModeText}>
                {cameraMode === "video" ? "Video" : "Photo"}
              </Text>
              <Pressable
                onPress={() =>
                  setCameraFacing((value) =>
                    value === "back" ? "front" : "back",
                  )
                }
                style={styles.cameraCircle}
              >
                <Ionicons name="camera-reverse" size={22} color="#fff" />
              </Pressable>
            </View>
            <View style={styles.cameraBottomBar}>
              <Pressable
                onPress={() =>
                  cameraMode === "photo" ? void takePhoto() : void toggleVideo()
                }
                disabled={!cameraReady}
                style={[
                  styles.captureButton,
                  {
                    borderColor: "#fff",
                    opacity: cameraReady ? 1 : 0.45,
                  },
                ]}
              >
                <View
                  style={[
                    styles.captureInner,
                    {
                      backgroundColor:
                        cameraMode === "video" && videoRecording
                          ? "#ef4444"
                          : "#fff",
                    },
                  ]}
                />
              </Pressable>
              {cameraMode === "photo" ? (
                <Pressable
                  onPress={takePhoto}
                  disabled={!cameraReady}
                  style={styles.captureTapHint}
                >
                  <Text style={styles.cameraHint}>Tap to take photo</Text>
                </Pressable>
              ) : (
                <Pressable
                  onPress={toggleVideo}
                  disabled={!cameraReady}
                  style={styles.captureTapHint}
                >
                  <Text style={styles.cameraHint}>
                    {videoRecording ? "Tap to stop" : "Tap to record"}
                  </Text>
                </Pressable>
              )}
            </View>
          </SafeAreaView>
        </View>
      </Modal>

      <Modal
        visible={Boolean(pendingMedia)}
        animationType="slide"
        presentationStyle="fullScreen"
        onRequestClose={() => {
          if (sending) return;
          setPendingMedia(null);
          setMediaCaption("");
        }}
      >
        <View
          style={[
            styles.mediaPreviewScreen,
            { backgroundColor: colors.background },
          ]}
        >
          <SafeAreaView style={styles.mediaPreviewSafe}>
            <View style={styles.mediaPreviewHeader}>
              <Pressable
                onPress={() => {
                  if (sending) return;
                  setPendingMedia(null);
                  setMediaCaption("");
                }}
                style={styles.cameraCircle}
              >
                <Ionicons name="close" size={22} color={colors.textPrimary} />
              </Pressable>

              <Text
                style={[
                  styles.mediaPreviewTitle,
                  { color: colors.textPrimary },
                ]}
              >
                {pendingMedia?.kind === "video"
                  ? "Video preview"
                  : "Photo preview"}
              </Text>

              <View style={styles.cameraCircle} />
            </View>

            <View style={styles.mediaPreviewContent}>
              {pendingMedia?.kind === "image" ? (
                <Image
                  source={{ uri: pendingMedia.uri }}
                  style={styles.mediaPreviewImage}
                  resizeMode="contain"
                />
              ) : pendingMedia?.kind === "video" ? (
                <PreviewVideo uri={pendingMedia.uri} />
              ) : null}
            </View>

            <View
              style={[
                styles.mediaPreviewComposer,
                {
                  backgroundColor: colors.surface,
                  borderTopColor: colors.border,
                },
              ]}
            >
              <TextInput
                value={mediaCaption}
                onChangeText={setMediaCaption}
                placeholder="Add a caption"
                placeholderTextColor={colors.textSecondary}
                multiline
                style={[
                  styles.mediaPreviewCaption,
                  {
                    color: colors.textPrimary,
                    backgroundColor: colors.background,
                    borderColor: colors.border,
                  },
                ]}
              />

              <Pressable
                disabled={sending}
                onPress={() => void sendPendingMedia()}
                style={[
                  styles.cameraSend,
                  {
                    backgroundColor: colors.primary,
                    opacity: sending ? 0.6 : 1,
                  },
                ]}
              >
                {sending ? (
                  <ActivityIndicator color="#fff" />
                ) : (
                  <Ionicons name="send" size={20} color="#fff" />
                )}
              </Pressable>
            </View>
          </SafeAreaView>
        </View>
      </Modal>

      <Modal
        visible={attachmentVisible}
        transparent
        animationType="slide"
        onRequestClose={() => setAttachmentVisible(false)}
      >
        <Pressable
          style={styles.modalBackdrop}
          onPress={() => setAttachmentVisible(false)}
        >
          <Pressable
            style={[
              styles.sheet,
              {
                backgroundColor: colors.surface,
                paddingBottom: Math.max(18, insets.bottom + 14),
              },
            ]}
            onPress={(event) => event.stopPropagation()}
          >
            <View
              style={[styles.sheetHandle, { backgroundColor: colors.border }]}
            />
            <Text style={[styles.sheetTitle, { color: colors.textPrimary }]}>
              Attach
            </Text>
            <View style={styles.attachGrid}>
              <AttachAction
                icon="images-outline"
                label="Photos & videos"
                color={colors.primary}
                onPress={pickGalleryMedia}
              />
              <AttachAction
                icon="camera-outline"
                label="Camera"
                color={colors.primary}
                onPress={() => {
                  setAttachmentVisible(false);
                  setCameraChoiceVisible(true);
                }}
              />
              <AttachAction
                icon="videocam-outline"
                label="Video"
                color={colors.primary}
                onPress={() => void openCamera("video")}
              />
              <AttachAction
                icon="document-outline"
                label="Document"
                color={colors.primary}
                onPress={pickDocument}
              />
              <AttachAction
                icon="location-outline"
                label="Location"
                color={colors.primary}
                onPress={sendLocation}
              />
              <AttachAction
                icon="calendar-outline"
                label="Event"
                color={colors.primary}
                onPress={() => {
                  setAttachmentVisible(false);
                  setEventVisible(true);
                }}
              />
            </View>
          </Pressable>
        </Pressable>
      </Modal>

      <Modal
        visible={emojiVisible}
        transparent
        animationType="slide"
        onRequestClose={() => setEmojiVisible(false)}
      >
        <Pressable
          style={styles.modalBackdrop}
          onPress={() => setEmojiVisible(false)}
        >
          <Pressable
            style={[
              styles.emojiSheet,
              {
                backgroundColor: colors.surface,
                paddingBottom: Math.max(18, insets.bottom + 10),
              },
            ]}
            onPress={(event) => event.stopPropagation()}
          >
            <View
              style={[styles.sheetHandle, { backgroundColor: colors.border }]}
            />
            <Text style={[styles.sheetTitle, { color: colors.textPrimary }]}>
              Emoji
            </Text>
            <ScrollView contentContainerStyle={styles.emojiGrid}>
              {Array.from(
                new Set(
                  "😀 😃 😄 😁 😂 🤣 😊 😍 🥰 😎 😘 😜 🤔 😴 😭 😡 👍 👎 👌 ✌️ 🤞 👋 🙏 👏 🙌 ❤️ 💕 💔 🔥 🎉 ⭐ ✅ ❌ 💯 🚀 😂 😮 😢 🤍 🫶 💪 👀 🎉 🎊 🥳".split(
                    " ",
                  ),
                ),
              ).map((emoji) => (
                <Pressable
                  key={emoji}
                  onPress={() => {
                    setMessageText((value) => `${value}${emoji}`);
                    setEmojiVisible(false);
                  }}
                  style={styles.emojiPickerButton}
                >
                  <Text style={styles.emojiPickerText}>{emoji}</Text>
                </Pressable>
              ))}
            </ScrollView>
          </Pressable>
        </Pressable>
      </Modal>

      <Modal
        visible={eventVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setEventVisible(false)}
      >
        <View style={styles.modalBackdrop}>
          <View style={[styles.dialog, { backgroundColor: colors.surface }]}>
            <Text style={[styles.sheetTitle, { color: colors.textPrimary }]}>
              Create event
            </Text>
            <TextInput
              value={eventTitle}
              onChangeText={setEventTitle}
              placeholder="Event title"
              placeholderTextColor={colors.textSecondary}
              style={[
                styles.dialogInput,
                {
                  color: colors.textPrimary,
                  borderColor: colors.inputBorder,
                  backgroundColor: colors.background,
                },
              ]}
            />
            <TextInput
              value={eventWhen}
              onChangeText={setEventWhen}
              placeholder="When"
              placeholderTextColor={colors.textSecondary}
              style={[
                styles.dialogInput,
                {
                  color: colors.textPrimary,
                  borderColor: colors.inputBorder,
                  backgroundColor: colors.background,
                },
              ]}
            />
            <View style={styles.dialogActions}>
              <Pressable onPress={() => setEventVisible(false)}>
                <Text
                  style={[styles.dialogCancel, { color: colors.textSecondary }]}
                >
                  Cancel
                </Text>
              </Pressable>
              <Pressable
                onPress={sendEvent}
                style={[
                  styles.primaryButtonSmall,
                  { backgroundColor: colors.primary },
                ]}
              >
                <Text style={styles.primaryButtonText}>Send event</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>

      <Modal
        visible={Boolean(selectedMessage)}
        transparent
        animationType="slide"
        onRequestClose={() => setSelectedMessage(null)}
      >
        <Pressable
          style={styles.modalBackdrop}
          onPress={() => setSelectedMessage(null)}
        >
          <Pressable
            style={[
              styles.actionSheet,
              {
                backgroundColor: colors.surface,
                paddingBottom: Math.max(16, insets.bottom + 10),
              },
            ]}
            onPress={(event) => event.stopPropagation()}
          >
            <View
              style={[styles.sheetHandle, { backgroundColor: colors.border }]}
            />
            <Text
              style={[styles.actionTitle, { color: colors.textPrimary }]}
              numberOfLines={2}
            >
              {selectedMessage ? displayBody(selectedMessage) : "Message"}
            </Text>
            {selectedMessage && !selectedMessage.meta.deleted ? (
              <View style={styles.inlineReactionBar}>
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={styles.inlineReactionContent}
                >
                  {reactionChoices.map((emoji) => {
                    const selected = Boolean(
                      currentUserId &&
                      (selectedMessage.meta.reactions?.[emoji] || []).includes(
                        currentUserId,
                      ),
                    );

                    return (
                      <Pressable
                        key={emoji}
                        onPress={() => {
                          const value = selectedMessage;
                          setSelectedMessage(null);
                          if (value) {
                            void reactToMessage(value, emoji);
                          }
                        }}
                        style={[
                          styles.inlineReactionButton,
                          {
                            backgroundColor: selected
                              ? `${colors.primary}18`
                              : colors.background,
                            borderColor: selected
                              ? colors.primary
                              : colors.border,
                          },
                        ]}
                      >
                        <Text style={styles.inlineReactionEmoji}>{emoji}</Text>
                      </Pressable>
                    );
                  })}
                </ScrollView>
              </View>
            ) : null}

            <ActionRow
              icon="arrow-undo-outline"
              label="Reply"
              colors={colors}
              onPress={() => {
                const value = selectedMessage;
                setSelectedMessage(null);
                if (value) setReplyingTo(value);
              }}
            />
            {selectedMessage &&
            selectedMessage.sender_id === currentUserId &&
            !selectedMessage.meta.deleted &&
            (selectedMessage.message_type === "text" ||
              selectedMessage.message_type === "image") &&
            Date.now() - new Date(selectedMessage.created_at).getTime() <=
              30 * 60 * 1000 ? (
              <ActionRow
                icon="create-outline"
                label="Edit"
                colors={colors}
                onPress={() =>
                  selectedMessage && beginEditMessage(selectedMessage)
                }
              />
            ) : null}
            {selectedMessage &&
            selectedMessage.sender_id === currentUserId &&
            !selectedMessage.meta.deleted ? (
              <ActionRow
                icon="trash-outline"
                label="Delete"
                danger
                colors={colors}
                onPress={() =>
                  selectedMessage && deleteMessage(selectedMessage)
                }
              />
            ) : null}
            <ActionRow
              icon="copy-outline"
              label="Copy"
              colors={colors}
              onPress={() => selectedMessage && copyMessage(selectedMessage)}
            />
            <ActionRow
              icon="share-outline"
              label="Forward"
              colors={colors}
              onPress={() => selectedMessage && forwardMessage(selectedMessage)}
            />
            <ActionRow
              icon="share-social-outline"
              label="Share text"
              colors={colors}
              onPress={() => selectedMessage && shareMessage(selectedMessage)}
            />
          </Pressable>
        </Pressable>
      </Modal>

      <Modal
        visible={Boolean(deleteChoiceMessage)}
        transparent
        animationType="fade"
        onRequestClose={() => setDeleteChoiceMessage(null)}
      >
        <View style={styles.noticeBackdrop}>
          <View
            style={[
              styles.deleteChoiceCard,
              {
                backgroundColor: colors.surface,
                borderColor: colors.border,
              },
            ]}
          >
            <View
              style={[
                styles.noticeIcon,
                { backgroundColor: `${colors.primary}14` },
              ]}
            >
              <Ionicons name="trash-outline" size={23} color={colors.primary} />
            </View>

            <Text style={[styles.noticeTitle, { color: colors.textPrimary }]}>
              Delete message
            </Text>
            <Text
              style={[styles.noticeMessage, { color: colors.textSecondary }]}
            >
              Choose how you want this message removed.
            </Text>

            <Pressable
              onPress={() =>
                deleteChoiceMessage &&
                void deleteForEveryone(deleteChoiceMessage)
              }
              style={[styles.deleteOption, { borderColor: colors.border }]}
            >
              <View style={{ flex: 1 }}>
                <Text
                  style={[
                    styles.deleteOptionTitle,
                    { color: colors.textPrimary },
                  ]}
                >
                  Delete for everyone
                </Text>
                <Text
                  style={[
                    styles.deleteOptionSub,
                    { color: colors.textSecondary },
                  ]}
                >
                  Remove this message from the conversation.
                </Text>
              </View>
              <Ionicons
                name="people-outline"
                size={20}
                color={colors.primary}
              />
            </Pressable>

            <Pressable
              onPress={() =>
                deleteChoiceMessage && deleteForMe(deleteChoiceMessage)
              }
              style={[styles.deleteOption, { borderColor: colors.border }]}
            >
              <View style={{ flex: 1 }}>
                <Text
                  style={[
                    styles.deleteOptionTitle,
                    { color: colors.textPrimary },
                  ]}
                >
                  Delete for me
                </Text>
                <Text
                  style={[
                    styles.deleteOptionSub,
                    { color: colors.textSecondary },
                  ]}
                >
                  Remove your copy of this message.
                </Text>
              </View>
              <Ionicons
                name="person-outline"
                size={20}
                color={colors.textSecondary}
              />
            </Pressable>

            <Pressable
              onPress={() => setDeleteChoiceMessage(null)}
              style={styles.deleteCancel}
            >
              <Text
                style={[
                  styles.noticeSecondaryText,
                  { color: colors.textPrimary },
                ]}
              >
                Cancel
              </Text>
            </Pressable>
          </View>
        </View>
      </Modal>

      <Modal
        visible={editVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setEditVisible(false)}
      >
        <View style={styles.modalBackdrop}>
          <View style={[styles.dialog, { backgroundColor: colors.surface }]}>
            <Text style={[styles.sheetTitle, { color: colors.textPrimary }]}>
              Edit message
            </Text>
            <TextInput
              autoFocus
              multiline
              value={editMessageValue}
              onChangeText={setEditMessageValue}
              placeholder="Message"
              placeholderTextColor={colors.textSecondary}
              style={[
                styles.editInput,
                {
                  color: colors.textPrimary,
                  backgroundColor: colors.background,
                  borderColor: colors.inputBorder,
                },
              ]}
            />
            <View style={styles.dialogActions}>
              <Pressable
                onPress={() => {
                  setEditVisible(false);
                  setEditingMessage(null);
                }}
              >
                <Text
                  style={[styles.dialogCancel, { color: colors.textSecondary }]}
                >
                  Cancel
                </Text>
              </Pressable>
              <Pressable
                onPress={saveEditedMessage}
                style={[
                  styles.primaryButtonSmall,
                  { backgroundColor: colors.primary },
                ]}
              >
                <Text style={styles.primaryButtonText}>Save</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>

      <Modal
        visible={menuVisible}
        transparent
        animationType="slide"
        onRequestClose={() => setMenuVisible(false)}
      >
        <Pressable
          style={styles.modalBackdrop}
          onPress={() => setMenuVisible(false)}
        >
          <Animated.View
            style={{ transform: [{ translateY: menuSheetTranslateY }] }}
          >
            <Pressable
              style={[
                styles.actionSheet,
                {
                  backgroundColor: colors.surface,
                  paddingBottom: Math.max(16, insets.bottom + 10),
                },
              ]}
              onPress={(event) => event.stopPropagation()}
            >
              <View
                style={styles.sheetDragArea}
                {...menuSheetPanResponder.panHandlers}
              >
                <View
                  style={[
                    styles.sheetHandle,
                    { backgroundColor: colors.border, marginBottom: 0 },
                  ]}
                />
              </View>
              <Text style={[styles.actionTitle, { color: colors.textPrimary }]}>
                {displayName}
              </Text>
              <ActionRow
                icon="search-outline"
                label="Search"
                colors={colors}
                onPress={() => {
                  setMenuVisible(false);
                  setSearchVisible(true);
                }}
              />
              <ActionRow
                icon="person-outline"
                label="View profile"
                colors={colors}
                onPress={openOtherProfile}
              />
              <ActionRow
                icon="call-outline"
                label={activeCall ? "Voice call unavailable" : "Voice call"}
                colors={colors}
                onPress={() => {
                  if (activeCall) {
                    showNotice(
                      "Call already in progress",
                      "End the current call before starting another one.",
                      "warning",
                    );
                    return;
                  }
                  void sendCallRequest("voice");
                }}
              />
              <ActionRow
                icon="videocam-outline"
                label={activeCall ? "Video call unavailable" : "Video call"}
                colors={colors}
                onPress={() => {
                  if (activeCall) {
                    showNotice(
                      "Call already in progress",
                      "End the current call before starting another one.",
                      "warning",
                    );
                    return;
                  }
                  void sendCallRequest("video");
                }}
              />
              <ActionRow
                icon="phone-portrait-outline"
                label={activeCall ? "Phone call unavailable" : "Phone call"}
                colors={colors}
                onPress={() => {
                  if (activeCall) {
                    showNotice(
                      "Call already in progress",
                      "End the current call before starting another one.",
                      "warning",
                    );
                    return;
                  }
                  void sendCallRequest("phone");
                }}
              />
              <ActionRow
                icon="play-outline"
                label="Play chat"
                colors={colors}
                onPress={() => {
                  setMenuVisible(false);
                  requestAnimationFrame(() =>
                    listRef.current?.scrollToEnd({ animated: false }),
                  );
                }}
              />
              <ActionRow
                icon="download-outline"
                label="Export chat"
                colors={colors}
                onPress={async () => {
                  setMenuVisible(false);
                  await Share.share({
                    message: messages
                      .map(
                        (m) =>
                          `${m.sender_id === currentUserId ? "You" : displayName}: ${displayBody(m)}`,
                      )
                      .join("\n"),
                  });
                }}
              />
              <ActionRow
                icon="color-palette-outline"
                label="Chat theme"
                colors={colors}
                onPress={() => {
                  setMenuVisible(false);
                  setThemeVisible(true);
                }}
              />
              <ActionRow
                icon="flag-outline"
                label="Report"
                colors={colors}
                onPress={reportUser}
              />
              <ActionRow
                icon="ban-outline"
                label={
                  blockedByMe
                    ? "Unblock"
                    : blockedByThem
                      ? "Blocked you"
                      : "Block"
                }
                danger={!blockedByThem}
                colors={colors}
                onPress={
                  blockedByMe
                    ? unblockUser
                    : blockedByThem
                      ? () => setMenuVisible(false)
                      : requestBlockUser
                }
              />
            </Pressable>
          </Animated.View>
        </Pressable>
      </Modal>

      {activeCall?.minimized ? (
        <View pointerEvents="box-none" style={styles.callMiniHost}>
          <View
            style={[
              styles.callMiniBar,
              {
                backgroundColor: colors.surface,
                borderColor: colors.border,
              },
            ]}
          >
            <View
              style={[styles.callMiniIcon, { backgroundColor: colors.primary }]}
            >
              <Ionicons
                name={activeCall.callType === "video" ? "videocam" : "call"}
                size={16}
                color="#fff"
              />
            </View>

            <Pressable
              onPress={() =>
                setActiveCall((current) =>
                  current ? { ...current, minimized: false } : current,
                )
              }
              style={{ flex: 1 }}
            >
              <Text
                style={[styles.callMiniTitle, { color: colors.textPrimary }]}
                numberOfLines={1}
              >
                {profileName(activeCall.peer)}
              </Text>
              <Text
                style={[styles.callMiniSub, { color: colors.textSecondary }]}
              >
                {activeCall.status === "calling"
                  ? "Calling…"
                  : formatCallElapsed(callElapsedSeconds)}
              </Text>
            </Pressable>

            <Pressable
              onPress={() => void endActiveCall()}
              disabled={callBusy}
              style={[styles.callMiniEnd, { opacity: callBusy ? 0.6 : 1 }]}
            >
              <Ionicons name="call" size={17} color="#fff" />
            </Pressable>
          </View>
        </View>
      ) : null}

      <Modal
        visible={Boolean(incomingCall) && !activeCall}
        animationType="slide"
        presentationStyle="fullScreen"
        onRequestClose={() => setIncomingCall(null)}
      >
        <View
          style={[styles.callScreen, { backgroundColor: colors.background }]}
        >
          <SafeAreaView style={styles.callSafe}>
            <View style={styles.callTopRow}>
              <View style={styles.callBackButton} />
              <Text
                style={[styles.callStatusTop, { color: colors.textSecondary }]}
              >
                Incoming call
              </Text>
              <View style={styles.callBackButton} />
            </View>

            <View style={styles.callCenter}>
              <View style={styles.callPulse}>
                {incomingCall?.requester?.profile_photo_url ? (
                  <Image
                    source={{ uri: incomingCall.requester.profile_photo_url }}
                    style={styles.callAvatar}
                  />
                ) : (
                  <View
                    style={[
                      styles.callAvatar,
                      {
                        backgroundColor: colors.disabledBackground,
                        alignItems: "center",
                        justifyContent: "center",
                      },
                    ]}
                  >
                    <Ionicons
                      name="person-outline"
                      size={52}
                      color={colors.textSecondary}
                    />
                  </View>
                )}
              </View>
              <Text style={[styles.callName, { color: colors.textPrimary }]}>
                {profileName(incomingCall?.requester)}
              </Text>
              <Text style={[styles.callType, { color: colors.textSecondary }]}>
                {incomingCall?.callType === "video"
                  ? "Incoming video call"
                  : incomingCall?.callType === "phone"
                    ? "Incoming phone call"
                    : "Incoming voice call"}
              </Text>
            </View>

            <View style={styles.callControlsRow}>
              <Pressable
                onPress={() =>
                  incomingCall &&
                  void respondToCall(incomingCall.id, "declined")
                }
                disabled={callBusy}
                style={[styles.callEndButton, { backgroundColor: "#DC2626" }]}
              >
                <Ionicons name="close" size={28} color="#fff" />
              </Pressable>

              <Pressable
                onPress={() =>
                  incomingCall &&
                  void respondToCall(incomingCall.id, "accepted")
                }
                disabled={callBusy}
                style={[
                  styles.callAcceptButton,
                  { backgroundColor: "#16A34A" },
                ]}
              >
                <Ionicons
                  name={
                    incomingCall?.callType === "video" ? "videocam" : "call"
                  }
                  size={28}
                  color="#fff"
                />
              </Pressable>
            </View>
          </SafeAreaView>
        </View>
      </Modal>

      <Modal
        visible={Boolean(activeCall) && !activeCall?.minimized}
        animationType="slide"
        presentationStyle="fullScreen"
        onRequestClose={() =>
          setActiveCall((current) =>
            current ? { ...current, minimized: true } : current,
          )
        }
      >
        <View
          style={[styles.callScreen, { backgroundColor: colors.background }]}
        >
          <SafeAreaView style={styles.callSafe}>
            <View style={styles.callTopRow}>
              <Pressable
                onPress={() =>
                  setActiveCall((current) =>
                    current ? { ...current, minimized: true } : current,
                  )
                }
                style={styles.callBackButton}
              >
                <Ionicons
                  name="chevron-down"
                  size={22}
                  color={colors.textPrimary}
                />
              </Pressable>

              <Text
                style={[styles.callStatusTop, { color: colors.textSecondary }]}
              >
                {activeCall?.status === "calling"
                  ? "Calling…"
                  : formatCallElapsed(callElapsedSeconds)}
              </Text>

              <View style={styles.callBackButton} />
            </View>

            <View style={styles.callCenter}>
              <View style={styles.callPulse}>
                {activeCall?.peer?.profile_photo_url ? (
                  <Image
                    source={{ uri: activeCall.peer.profile_photo_url }}
                    style={styles.callAvatar}
                  />
                ) : (
                  <View
                    style={[
                      styles.callAvatar,
                      {
                        backgroundColor: colors.disabledBackground,
                        alignItems: "center",
                        justifyContent: "center",
                      },
                    ]}
                  >
                    <Ionicons
                      name="person-outline"
                      size={52}
                      color={colors.textSecondary}
                    />
                  </View>
                )}
              </View>

              <Text style={[styles.callName, { color: colors.textPrimary }]}>
                {profileName(activeCall?.peer)}
              </Text>

              <Text style={[styles.callType, { color: colors.textSecondary }]}>
                {activeCall?.callType === "video"
                  ? "Video call"
                  : activeCall?.callType === "phone"
                    ? "Phone call"
                    : "Voice call"}
              </Text>

              <Text
                style={[styles.callConnecting, { color: colors.textSecondary }]}
              >
                {activeCall?.status === "calling"
                  ? "Waiting for them to answer"
                  : "Connecting…"}
              </Text>
            </View>

            <View style={styles.callControlsRow}>
              <View
                style={[
                  styles.callControlButton,
                  {
                    backgroundColor: colors.surface,
                    borderColor: colors.border,
                  },
                ]}
              >
                <Ionicons name="mic" size={22} color={colors.textPrimary} />
              </View>

              {activeCall?.callType === "video" ? (
                <View
                  style={[
                    styles.callControlButton,
                    {
                      backgroundColor: colors.surface,
                      borderColor: colors.border,
                    },
                  ]}
                >
                  <Ionicons
                    name="videocam"
                    size={22}
                    color={colors.textPrimary}
                  />
                </View>
              ) : null}

              <Pressable
                onPress={() => void endActiveCall()}
                disabled={callBusy}
                style={[styles.callEndButton, { backgroundColor: "#DC2626" }]}
              >
                <Ionicons name="call" size={25} color="#fff" />
              </Pressable>
            </View>
          </SafeAreaView>
        </View>
      </Modal>

      <Modal
        visible={Boolean(imagePreview)}
        transparent
        animationType="fade"
        onRequestClose={() => setImagePreview(null)}
      >
        <Pressable
          style={styles.imageViewer}
          onPress={() => setImagePreview(null)}
        >
          {imagePreview ? (
            <Image
              source={{ uri: imagePreview }}
              style={styles.fullImage}
              resizeMode="contain"
            />
          ) : null}
          <View style={styles.imageClose}>
            <Ionicons name="close" size={24} color="#fff" />
          </View>
        </Pressable>
      </Modal>

      <Modal
        visible={themeVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setThemeVisible(false)}
      >
        <Pressable
          style={styles.modalBackdrop}
          onPress={() => setThemeVisible(false)}
        >
          <Pressable
            style={[styles.themeDialog, { backgroundColor: colors.surface }]}
            onPress={(event) => event.stopPropagation()}
          >
            <Text style={[styles.sheetTitle, { color: colors.textPrimary }]}>
              Chat theme
            </Text>
            <Text
              style={[styles.profilePrivate, { color: colors.textSecondary }]}
            >
              Personalize this conversation with an accent, a clean background
              color, or your own wallpaper.
            </Text>
            <Text
              style={[styles.themeSectionTitle, { color: colors.textPrimary }]}
            >
              Accent
            </Text>
            {[colors.primary, "#7C3AED", "#DB2777", "#059669"].map((accent) => (
              <Pressable
                key={accent}
                onPress={() => {
                  setChatAccent(accent);
                  setThemeVisible(false);
                }}
                style={styles.themeChoice}
              >
                <View
                  style={[styles.themeSwatch, { backgroundColor: accent }]}
                />
                <Text
                  style={[styles.actionRowText, { color: colors.textPrimary }]}
                >
                  {accent === colors.primary
                    ? "Electric Azure"
                    : "Custom accent"}
                </Text>
                {chatAccent === accent ? (
                  <Ionicons name="checkmark" size={18} color={accent} />
                ) : null}
              </Pressable>
            ))}
            <Text
              style={[styles.themeSectionTitle, { color: colors.textPrimary }]}
            >
              Background
            </Text>
            <View style={styles.backgroundSwatchRow}>
              {[
                "#0B1020",
                "#141A2D",
                "#F7F9FC",
                "#EEF4FF",
                "#F4F7F6",
                "#FFF5F7",
              ].map((background) => (
                <Pressable
                  key={background}
                  onPress={() => void setChatBackground(background)}
                  style={[
                    styles.backgroundSwatch,
                    { backgroundColor: background },
                  ]}
                >
                  {chatBackgroundColor === background ? (
                    <Ionicons
                      name="checkmark"
                      size={16}
                      color={
                        background === "#F7F9FC" ||
                        background === "#EEF4FF" ||
                        background === "#F4F7F6" ||
                        background === "#FFF5F7"
                          ? "#111827"
                          : "#fff"
                      }
                    />
                  ) : null}
                </Pressable>
              ))}
            </View>
            <Pressable
              onPress={() => void pickChatWallpaper()}
              style={[styles.wallpaperButton, { borderColor: colors.border }]}
            >
              <Ionicons name="image-outline" size={20} color={colors.primary} />
              <View style={{ flex: 1 }}>
                <Text
                  style={[styles.actionRowText, { color: colors.textPrimary }]}
                >
                  Choose wallpaper
                </Text>
                <Text
                  style={[
                    styles.wallpaperSubtext,
                    { color: colors.textSecondary },
                  ]}
                >
                  Use a photo from your gallery
                </Text>
              </View>
              <Ionicons
                name="chevron-forward"
                size={17}
                color={colors.textSecondary}
              />
            </Pressable>
          </Pressable>
        </Pressable>
      </Modal>

      <Modal
        visible={forwardVisible}
        transparent
        animationType="slide"
        onRequestClose={() => {
          setForwardVisible(false);
          setForwardMessageTarget(null);
        }}
      >
        <Pressable
          style={styles.modalBackdrop}
          onPress={() => {
            setForwardVisible(false);
            setForwardMessageTarget(null);
          }}
        >
          <Pressable
            style={[
              styles.forwardSheet,
              {
                backgroundColor: colors.surface,
                paddingBottom: Math.max(16, insets.bottom + 10),
              },
            ]}
            onPress={(event) => event.stopPropagation()}
          >
            <View
              style={[styles.sheetHandle, { backgroundColor: colors.border }]}
            />
            <Text style={[styles.sheetTitle, { color: colors.textPrimary }]}>
              Forward message
            </Text>
            <View
              style={[
                styles.forwardPreview,
                {
                  backgroundColor: colors.background,
                  borderColor: colors.border,
                },
              ]}
            >
              <Text
                numberOfLines={2}
                style={[
                  styles.forwardPreviewText,
                  { color: colors.textPrimary },
                ]}
              >
                {forwardMessageTarget
                  ? displayBody(forwardMessageTarget)
                  : "Message"}
              </Text>
            </View>
            <View
              style={[
                styles.forwardSearch,
                {
                  backgroundColor: colors.background,
                  borderColor: colors.border,
                },
              ]}
            >
              <Ionicons name="search" size={17} color={colors.textSecondary} />
              <TextInput
                value={forwardSearch}
                onChangeText={setForwardSearch}
                placeholder="Search conversations"
                placeholderTextColor={colors.textSecondary}
                style={[styles.searchInput, { color: colors.textPrimary }]}
              />
            </View>
            {forwardLoading ? (
              <View style={styles.forwardLoading}>
                <ActivityIndicator color={colors.primary} />
              </View>
            ) : (
              <FlatList
                data={forwardTargets.filter((target) => {
                  const q = forwardSearch.trim().toLowerCase();
                  return (
                    !q ||
                    target.name.toLowerCase().includes(q) ||
                    target.username.toLowerCase().includes(q)
                  );
                })}
                keyExtractor={(target) => target.chatId}
                keyboardShouldPersistTaps="handled"
                showsVerticalScrollIndicator={false}
                style={styles.forwardList}
                renderItem={({ item }) => (
                  <Pressable
                    onPress={() => void forwardMessageToChat(item)}
                    style={styles.forwardTargetRow}
                  >
                    {item.avatarUrl ? (
                      <Image
                        source={{ uri: item.avatarUrl }}
                        style={styles.forwardAvatar}
                      />
                    ) : (
                      <View
                        style={[
                          styles.forwardAvatar,
                          {
                            backgroundColor: colors.disabledBackground,
                            alignItems: "center",
                            justifyContent: "center",
                          },
                        ]}
                      >
                        <Ionicons
                          name="person-outline"
                          size={21}
                          color={colors.textSecondary}
                        />
                      </View>
                    )}
                    <View style={{ flex: 1 }}>
                      <Text
                        style={[
                          styles.actionRowText,
                          { color: colors.textPrimary },
                        ]}
                        numberOfLines={1}
                      >
                        {item.name}
                      </Text>
                      {item.username ? (
                        <Text
                          style={[
                            styles.forwardUsername,
                            { color: colors.textSecondary },
                          ]}
                          numberOfLines={1}
                        >
                          @{item.username}
                        </Text>
                      ) : null}
                    </View>
                    <Ionicons
                      name="arrow-forward-circle-outline"
                      size={22}
                      color={colors.primary}
                    />
                  </Pressable>
                )}
                ListEmptyComponent={
                  <View style={styles.forwardEmpty}>
                    <Ionicons
                      name="chatbubbles-outline"
                      size={34}
                      color={colors.textSecondary}
                    />
                    <Text
                      style={[
                        styles.forwardEmptyText,
                        { color: colors.textSecondary },
                      ]}
                    >
                      No other conversations found.
                    </Text>
                  </View>
                }
              />
            )}
          </Pressable>
        </Pressable>
      </Modal>

      <Modal
        visible={Boolean(confirmDialog)}
        transparent
        animationType="fade"
        onRequestClose={() => setConfirmDialog(null)}
      >
        <View style={styles.noticeBackdrop}>
          <View
            style={[
              styles.noticeCard,
              { backgroundColor: colors.surface, borderColor: colors.border },
            ]}
          >
            <View
              style={[
                styles.noticeIcon,
                {
                  backgroundColor: confirmDialog?.danger
                    ? "rgba(220,38,38,.12)"
                    : `${colors.primary}18`,
                },
              ]}
            >
              <Ionicons
                name={
                  confirmDialog?.danger
                    ? "warning-outline"
                    : "help-circle-outline"
                }
                size={24}
                color={confirmDialog?.danger ? "#DC2626" : colors.primary}
              />
            </View>
            <Text style={[styles.noticeTitle, { color: colors.textPrimary }]}>
              {confirmDialog?.title}
            </Text>
            <Text
              style={[styles.noticeMessage, { color: colors.textSecondary }]}
            >
              {confirmDialog?.message}
            </Text>
            <View style={styles.noticeActions}>
              <Pressable
                onPress={() => setConfirmDialog(null)}
                style={[
                  styles.noticeSecondaryButton,
                  { borderColor: colors.border },
                ]}
              >
                <Text
                  style={[
                    styles.noticeSecondaryText,
                    { color: colors.textPrimary },
                  ]}
                >
                  Cancel
                </Text>
              </Pressable>
              <Pressable
                onPress={() => {
                  void confirmDialog?.onConfirm();
                }}
                style={[
                  styles.noticePrimaryButton,
                  {
                    backgroundColor: confirmDialog?.danger
                      ? "#DC2626"
                      : colors.primary,
                  },
                ]}
              >
                <Text style={styles.noticePrimaryText}>
                  {confirmDialog?.confirmLabel || "Continue"}
                </Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>

      {notice ? (
        <View pointerEvents="box-none" style={styles.noticeToastHost}>
          <View
            style={[
              styles.noticeToast,
              {
                backgroundColor: colors.surface,
                borderColor: colors.border,
              },
            ]}
          >
            <View
              style={[
                styles.noticeToastIcon,
                {
                  backgroundColor:
                    notice.tone === "danger"
                      ? "rgba(220,38,38,.12)"
                      : notice.tone === "warning"
                        ? "rgba(217,119,6,.12)"
                        : notice.tone === "success"
                          ? "rgba(22,163,74,.12)"
                          : `${colors.primary}14`,
                },
              ]}
            >
              <Ionicons
                name={
                  notice.tone === "danger"
                    ? "close-circle-outline"
                    : notice.tone === "warning"
                      ? "alert-circle-outline"
                      : notice.tone === "success"
                        ? "checkmark-circle-outline"
                        : "information-circle-outline"
                }
                size={20}
                color={
                  notice.tone === "danger"
                    ? "#DC2626"
                    : notice.tone === "warning"
                      ? "#D97706"
                      : notice.tone === "success"
                        ? "#16A34A"
                        : colors.primary
                }
              />
            </View>

            <View style={{ flex: 1 }}>
              <Text
                style={[styles.noticeToastTitle, { color: colors.textPrimary }]}
                numberOfLines={1}
              >
                {notice.title}
              </Text>
              <Text
                style={[
                  styles.noticeToastMessage,
                  { color: colors.textSecondary },
                ]}
                numberOfLines={2}
              >
                {notice.message}
              </Text>
            </View>

            {notice.onAction ? (
              <Pressable
                onPress={() => {
                  const fn = notice.onAction;
                  setNotice(null);
                  fn?.();
                }}
                hitSlop={8}
              >
                <Text
                  style={[styles.noticeToastAction, { color: colors.primary }]}
                >
                  {notice.actionLabel || "Open"}
                </Text>
              </Pressable>
            ) : null}
          </View>
        </View>
      ) : null}
    </SafeAreaView>
  );
}

function AttachAction({
  icon,
  label,
  color,
  onPress,
}: {
  icon: any;
  label: string;
  color: string;
  onPress: () => void;
}) {
  return (
    <Pressable onPress={onPress} style={styles.attachAction}>
      <View style={[styles.attachCircle, { backgroundColor: `${color}18` }]}>
        <Ionicons name={icon} size={23} color={color} />
      </View>
      <Text style={styles.attachLabel}>{label}</Text>
    </Pressable>
  );
}

function ActionRow({
  icon,
  label,
  colors,
  onPress,
  danger = false,
}: {
  icon: any;
  label: string;
  colors: ThemeColors;
  onPress: () => void;
  danger?: boolean;
}) {
  return (
    <Pressable onPress={onPress} style={styles.actionRow}>
      <Ionicons
        name={icon}
        size={21}
        color={danger ? "#dc2626" : colors.textPrimary}
      />
      <Text
        style={[
          styles.actionRowText,
          { color: danger ? "#dc2626" : colors.textPrimary },
        ]}
      >
        {label}
      </Text>
      <Ionicons name="chevron-forward" size={16} color={colors.textSecondary} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1 },
  container: { flex: 1 },
  header: {
    minHeight: 62,
    paddingHorizontal: 10,
    flexDirection: "row",
    alignItems: "center",
    borderBottomWidth: 1,
  },
  headerIcon: {
    width: 38,
    height: 38,
    alignItems: "center",
    justifyContent: "center",
  },
  headerIdentity: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 4,
  },
  headerAvatar: {
    width: 39,
    height: 39,
    borderRadius: 20,
    marginHorizontal: 7,
  },
  headerName: { fontSize: 15, fontWeight: "800" },
  headerStatus: { fontSize: 11, marginTop: 2 },
  headerActivityRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    marginTop: 2,
  },
  headerTypingDots: {
    flexDirection: "row",
    alignItems: "center",
    gap: 2,
  },
  headerTypingDot: { width: 4, height: 4, borderRadius: 2 },
  viewEyeIndicator: {
    position: "absolute",
    top: 66,
    left: 0,
    right: 0,
    height: 26,
    alignItems: "center",
    justifyContent: "center",
    zIndex: 20,
    elevation: 5,
  },
  viewEyeShell: {
    width: 27,
    height: 16,
    borderRadius: 10,
    borderWidth: 1.25,
    alignItems: "center",
    justifyContent: "center",
  },
  viewEyePupil: { width: 7, height: 7, borderRadius: 4 },
  listWrap: { flex: 1, position: "relative" },
  messagesContent: {
    paddingHorizontal: 12,
    paddingTop: 10,
    paddingBottom: 10,
    flexGrow: 1,
  },
  messageRow: { width: "100%", marginVertical: 4 },
  rowOwn: { alignItems: "flex-end" },
  rowOther: { alignItems: "flex-start" },
  messageBubble: {
    maxWidth: "84%",
    borderWidth: 1,
    borderRadius: 17,
    paddingHorizontal: 11,
    paddingVertical: 8,
  },
  bodyText: { fontSize: 14, lineHeight: 20 },
  emojiBubble: {
    backgroundColor: "transparent",
    borderWidth: 0,
    paddingHorizontal: 2,
  },
  emojiMessage: { fontSize: 45, lineHeight: 54 },
  mediaMessageBubble: {
    backgroundColor: "transparent",
    borderWidth: 0,
    paddingHorizontal: 0,
    paddingVertical: 0,
    borderRadius: 12,
  },
  imageMessage: { borderRadius: 12, backgroundColor: "transparent" },
  imagePlaceholder: {
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 12,
    overflow: "hidden",
  },
  captionContainer: {
    alignSelf: "flex-start",
    maxWidth: "100%",
    marginTop: 5,
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 8,
    borderWidth: 1,
  },
  caption: { fontSize: 13, lineHeight: 18 },
  deletedText: { fontSize: 13, fontStyle: "italic" },
  messageFooter: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "flex-end",
    gap: 3,
    marginTop: 3,
  },
  messageTime: { fontSize: 10.5 },
  editedText: { fontSize: 9.5, marginTop: 2, textAlign: "right" },
  replyPreview: { borderLeftWidth: 3, paddingLeft: 8, marginBottom: 6 },
  replyName: { fontSize: 11, fontWeight: "800" },
  replyBody: { fontSize: 11, marginTop: 2 },
  reactionSummary: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 4,
    marginTop: 6,
  },
  reactionPill: {
    flexDirection: "row",
    alignItems: "center",
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  reactionEmoji: { fontSize: 13 },
  reactionCount: { fontSize: 10, marginLeft: 3 },
  audioBubble: {
    minWidth: 172,
    maxWidth: 235,
    minHeight: 55,
    borderRadius: 16,
    borderWidth: 1,
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  audioPlay: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: "center",
    justifyContent: "center",
  },
  audioContent: { flex: 1, minWidth: 0, marginLeft: 8 },
  audioTitleLine: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    minWidth: 0,
  },
  audioTitle: { fontSize: 12.5, fontWeight: "700", flexShrink: 1, minWidth: 0 },
  audioTime: { fontSize: 10, flexShrink: 0 },
  audioTrack: {
    width: "100%",
    height: 3,
    borderRadius: 2,
    marginTop: 5,
    overflow: "hidden",
  },
  audioFill: { height: 3, borderRadius: 2 },
  videoBubble: {
    width: 250,
    height: 210,
    borderRadius: 14,
    overflow: "hidden",
    borderWidth: 1,
  },
  videoPlaceholder: {
    alignItems: "center",
    justifyContent: "center",
  },
  videoView: { flex: 1 },
  locationCard: {
    flexDirection: "row",
    alignItems: "center",
    gap: 9,
    minWidth: 210,
  },
  eventCard: {
    flexDirection: "row",
    alignItems: "center",
    gap: 9,
    minWidth: 210,
  },
  activityTitle: { fontSize: 13, fontWeight: "800" },
  activitySub: { fontSize: 11, marginTop: 2 },
  dateSeparatorWrap: { alignItems: "center", marginVertical: 8 },
  dateSeparator: {
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  dateSeparatorText: { fontSize: 10.5, fontWeight: "700" },
  floatingDateWrap: {
    position: "absolute",
    zIndex: 20,
    top: 72,
    width: "100%",
    alignItems: "center",
    pointerEvents: "none",
  },
  floatingDate: {
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  floatingDateText: { fontSize: 10.5, fontWeight: "700" },
  jumpButton: {
    position: "absolute",
    right: 13,
    bottom: 12,
    width: 38,
    height: 38,
    borderRadius: 19,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
    shadowColor: "#000",
    shadowOpacity: 0.12,
    shadowRadius: 5,
    elevation: 2,
  },
  searchBar: {
    minHeight: 45,
    margin: 9,
    borderRadius: 13,
    borderWidth: 1,
    paddingHorizontal: 10,
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
  },
  searchInput: { flex: 1, height: 40, fontSize: 13 },
  searchCount: { fontSize: 10 },
  composer: {
    flexDirection: "row",
    alignItems: "flex-end",
    gap: 5,
    paddingHorizontal: 8,
    paddingTop: 8,
    borderTopWidth: 1,
  },
  composerIcon: {
    width: 33,
    height: 43,
    alignItems: "center",
    justifyContent: "center",
  },
  input: {
    flex: 1,
    minHeight: 43,
    maxHeight: 108,
    borderRadius: 15,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
  },
  sendButton: {
    width: 43,
    height: 43,
    borderRadius: 15,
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
  recordingBar: {
    minHeight: 60,
    paddingHorizontal: 12,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    borderTopWidth: 1,
  },
  recordingDot: {
    width: 9,
    height: 9,
    borderRadius: 5,
    backgroundColor: "#ef4444",
  },
  recordingText: { flex: 1, fontSize: 13, fontWeight: "700" },
  recordStop: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: "center",
    justifyContent: "center",
  },
  replyComposer: {
    flexDirection: "row",
    alignItems: "center",
    minHeight: 48,
    paddingHorizontal: 11,
    borderTopWidth: 1,
    gap: 8,
  },
  replyComposerAccent: { width: 3, height: 34, borderRadius: 2 },
  replyComposerTitle: { fontSize: 11.5, fontWeight: "800" },
  replyComposerText: { fontSize: 11, marginTop: 2 },
  loadingWrap: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: 24,
  },
  loadingText: { marginTop: 12, fontSize: 13 },
  emptyTitle: { fontSize: 18, fontWeight: "800", marginBottom: 18 },
  emptyChat: {
    flex: 1,
    minHeight: 320,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 30,
  },
  emptyChatTitle: { fontSize: 16, fontWeight: "800", marginTop: 11 },
  emptyChatText: {
    fontSize: 13,
    lineHeight: 19,
    marginTop: 5,
    textAlign: "center",
  },
  primaryButton: {
    minHeight: 43,
    borderRadius: 12,
    paddingHorizontal: 18,
    alignItems: "center",
    justifyContent: "center",
  },
  primaryButtonSmall: {
    minHeight: 40,
    borderRadius: 11,
    paddingHorizontal: 15,
    alignItems: "center",
    justifyContent: "center",
  },
  primaryButtonText: { color: "#fff", fontSize: 13, fontWeight: "800" },
  modalBackdrop: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,.48)",
    justifyContent: "flex-end",
  },
  sheet: { borderTopLeftRadius: 22, borderTopRightRadius: 22, padding: 18 },
  actionSheet: {
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    padding: 18,
  },
  sheetDragArea: {
    height: 30,
    alignItems: "center",
    justifyContent: "center",
    marginTop: -4,
  },
  sheetHandle: {
    width: 38,
    height: 4,
    borderRadius: 2,
    alignSelf: "center",
    marginBottom: 14,
  },
  sheetTitle: { fontSize: 17, fontWeight: "800", marginBottom: 14 },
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
  attachLabel: { marginTop: 6, fontSize: 11, color: "#667085" },
  dialog: { marginHorizontal: 22, borderRadius: 18, padding: 18 },
  dialogInput: {
    height: 45,
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    fontSize: 13,
    marginBottom: 9,
  },
  dialogActions: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "flex-end",
    gap: 16,
    marginTop: 5,
  },
  dialogCancel: { fontSize: 13, fontWeight: "700" },
  actionTitle: { fontSize: 15, fontWeight: "800", marginBottom: 8 },
  actionRow: {
    minHeight: 48,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: "rgba(127,127,127,.15)",
  },
  actionRowText: { flex: 1, fontSize: 13, fontWeight: "650" as any },
  reactionSheet: {
    marginHorizontal: 22,
    borderRadius: 18,
    borderWidth: 1,
    padding: 16,
    marginBottom: 35,
  },
  reactionPickerRow: { gap: 8 },
  reactionPickerButton: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: "center",
    justifyContent: "center",
  },
  reactionPickerEmoji: { fontSize: 28 },
  emojiSheet: {
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    padding: 18,
    maxHeight: "62%",
  },
  emojiGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "space-between",
    paddingBottom: 5,
  },
  emojiPickerButton: {
    width: "12.5%",
    aspectRatio: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  emojiPickerText: { fontSize: 27 },
  editInput: {
    minHeight: 110,
    maxHeight: 180,
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
    textAlignVertical: "top",
    fontSize: 14,
  },
  incomingCall: {
    marginHorizontal: 28,
    borderRadius: 22,
    padding: 24,
    alignItems: "center",
  },
  incomingCallIcon: {
    width: 58,
    height: 58,
    borderRadius: 29,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 12,
  },
  callActions: { flexDirection: "row", gap: 28, marginTop: 15 },
  callAction: {
    width: 52,
    height: 52,
    borderRadius: 26,
    alignItems: "center",
    justifyContent: "center",
  },
  callMiniHost: {
    position: "absolute",
    left: 12,
    right: 12,
    bottom: 92,
    zIndex: 900,
  },
  callMiniBar: {
    minHeight: 56,
    borderRadius: 15,
    borderWidth: 1,
    paddingHorizontal: 10,
    flexDirection: "row",
    alignItems: "center",
    gap: 9,
    shadowColor: "#000",
    shadowOpacity: 0.16,
    shadowRadius: 10,
    elevation: 6,
  },
  callMiniIcon: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: "center",
    justifyContent: "center",
  },
  callMiniTitle: { fontSize: 12.5, fontWeight: "800" },
  callMiniSub: { fontSize: 10.5, marginTop: 2 },
  callMiniEnd: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#DC2626",
  },
  callScreen: { flex: 1 },
  callSafe: {
    flex: 1,
    paddingHorizontal: 24,
    justifyContent: "space-between",
  },
  callTopRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingTop: 8,
  },
  callBackButton: {
    width: 40,
    height: 40,
    alignItems: "center",
    justifyContent: "center",
  },
  callStatusTop: {
    textAlign: "center",
    fontSize: 12,
    fontWeight: "700",
  },
  callCenter: {
    alignItems: "center",
    justifyContent: "center",
    flex: 1,
  },
  callPulse: {
    width: 124,
    height: 124,
    borderRadius: 62,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(37,99,235,.10)",
    marginBottom: 18,
  },
  callAvatar: {
    width: 110,
    height: 110,
    borderRadius: 55,
  },
  callName: { fontSize: 25, fontWeight: "800", textAlign: "center" },
  callType: { fontSize: 13, marginTop: 6, textAlign: "center" },
  callConnecting: {
    maxWidth: 280,
    textAlign: "center",
    marginTop: 16,
    fontSize: 12,
    lineHeight: 17,
  },
  callControlsRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 18,
    paddingBottom: 24,
  },
  callEndButton: {
    width: 58,
    height: 58,
    borderRadius: 29,
    alignItems: "center",
    justifyContent: "center",
  },
  callAcceptButton: {
    width: 58,
    height: 58,
    borderRadius: 29,
    alignItems: "center",
    justifyContent: "center",
  },
  callControlButton: {
    width: 50,
    height: 50,
    borderRadius: 25,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  inlineReactionBar: { marginBottom: 8 },
  inlineReactionContent: {
    gap: 7,
    paddingVertical: 3,
    paddingHorizontal: 1,
  },
  inlineReactionButton: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
  },
  inlineReactionEmoji: { fontSize: 23 },
  deleteChoiceCard: {
    width: "100%",
    maxWidth: 420,
    borderRadius: 20,
    padding: 18,
    borderWidth: 1,
  },
  deleteOption: {
    minHeight: 62,
    borderRadius: 15,
    borderWidth: 1,
    paddingHorizontal: 13,
    marginTop: 9,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  deleteOptionTitle: { fontSize: 13, fontWeight: "800" },
  deleteOptionSub: {
    fontSize: 11,
    marginTop: 3,
    lineHeight: 15,
  },
  deleteCancel: { alignItems: "center", paddingTop: 15 },
  mediaPreviewScreen: { flex: 1 },
  mediaPreviewSafe: { flex: 1 },
  mediaPreviewHeader: {
    height: 58,
    paddingHorizontal: 14,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  mediaPreviewTitle: { fontSize: 16, fontWeight: "800" },
  mediaPreviewContent: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: 12,
  },
  mediaPreviewImage: { width: "100%", height: "100%" },
  previewVideo: {
    width: "100%",
    height: "100%",
    maxHeight: 620,
  },
  mediaPreviewComposer: {
    minHeight: 76,
    padding: 10,
    flexDirection: "row",
    alignItems: "flex-end",
    gap: 8,
    borderTopWidth: 1,
  },
  mediaPreviewCaption: {
    flex: 1,
    minHeight: 44,
    maxHeight: 92,
    borderWidth: 1,
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
  },
  cameraSend: {
    width: 46,
    height: 46,
    borderRadius: 15,
    alignItems: "center",
    justifyContent: "center",
  },
  cameraChoiceRow: {
    flexDirection: "row",
    alignItems: "stretch",
    gap: 10,
    marginTop: 8,
  },
  cameraScreen: { flex: 1, backgroundColor: "#000" },
  cameraOverlay: { flex: 1, justifyContent: "space-between" },
  cameraTopBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 14,
    paddingTop: 8,
  },
  cameraCircle: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: "rgba(0,0,0,.36)",
    alignItems: "center",
    justifyContent: "center",
  },
  cameraModeText: { color: "#fff", fontSize: 14, fontWeight: "800" },
  cameraBottomBar: { alignItems: "center", paddingBottom: 26 },
  captureButton: {
    width: 76,
    height: 76,
    borderRadius: 38,
    borderWidth: 4,
    alignItems: "center",
    justifyContent: "center",
  },
  captureInner: { width: 62, height: 62, borderRadius: 31 },
  captureTapHint: { marginTop: 11 },
  cameraHint: { color: "#fff", fontSize: 11, fontWeight: "700" },
  imageViewer: {
    flex: 1,
    backgroundColor: "#000",
    alignItems: "center",
    justifyContent: "center",
  },
  fullImage: { width: "100%", height: "100%" },
  imageClose: {
    position: "absolute",
    top: 46,
    right: 18,
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: "rgba(0,0,0,.45)",
    alignItems: "center",
    justifyContent: "center",
  },
  profileDialog: {
    marginHorizontal: 28,
    borderRadius: 21,
    padding: 22,
    alignItems: "center",
  },
  profileAvatarLarge: {
    width: 88,
    height: 88,
    borderRadius: 44,
    marginBottom: 12,
  },
  profileName: { fontSize: 18, fontWeight: "800" },
  profileUsername: { fontSize: 12, marginTop: 3 },
  profilePrivate: { fontSize: 12, marginVertical: 16, textAlign: "center" },
  blockBanner: {
    minHeight: 42,
    paddingHorizontal: 13,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    borderBottomWidth: 1,
  },
  blockBannerText: { flex: 1, fontSize: 11.5 },
  chatWallpaperImage: { ...StyleSheet.absoluteFill },
  chatWallpaperImageInner: { opacity: 0.28 },
  chatWallpaperOverlay: {
    ...StyleSheet.absoluteFill,
    backgroundColor: "rgba(0,0,0,.08)",
  },
  forwardSheet: {
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    padding: 18,
    maxHeight: "78%",
  },
  forwardPreview: {
    borderWidth: 1,
    borderRadius: 13,
    padding: 11,
    marginBottom: 10,
  },
  forwardPreviewText: { fontSize: 12.5, lineHeight: 18 },
  forwardSearch: {
    minHeight: 44,
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 10,
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
  },
  forwardList: { marginTop: 8 },
  forwardTargetRow: {
    minHeight: 61,
    flexDirection: "row",
    alignItems: "center",
    gap: 11,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: "rgba(127,127,127,.12)",
  },
  forwardAvatar: { width: 42, height: 42, borderRadius: 21 },
  forwardUsername: { fontSize: 10.5, marginTop: 2 },
  forwardLoading: {
    minHeight: 170,
    alignItems: "center",
    justifyContent: "center",
  },
  forwardEmpty: {
    minHeight: 180,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 22,
    gap: 8,
  },
  forwardEmptyText: { fontSize: 12.5, textAlign: "center" },
  noticeBackdrop: {
    flex: 1,
    backgroundColor: "rgba(5,10,20,.62)",
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 24,
  },
  noticeCard: {
    width: "100%",
    maxWidth: 390,
    borderRadius: 22,
    borderWidth: 1,
    padding: 20,
    shadowColor: "#000",
    shadowOpacity: 0.22,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: 8 },
    elevation: 8,
  },
  noticeToastHost: {
    position: "absolute",
    left: 12,
    right: 12,
    bottom: 92,
    zIndex: 1000,
    alignItems: "center",
  },
  noticeToast: {
    width: "100%",
    maxWidth: 430,
    minHeight: 54,
    borderRadius: 13,
    borderWidth: 1,
    paddingHorizontal: 11,
    paddingVertical: 8,
    flexDirection: "row",
    alignItems: "center",
    gap: 9,
    shadowColor: "#000",
    shadowOpacity: 0.12,
    shadowRadius: 9,
    shadowOffset: { width: 0, height: 4 },
    elevation: 5,
  },
  noticeToastIcon: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: "center",
    justifyContent: "center",
  },
  noticeToastTitle: { fontSize: 12, fontWeight: "700" },
  noticeToastMessage: {
    fontSize: 11,
    lineHeight: 15,
    marginTop: 1,
  },
  noticeToastAction: { fontSize: 11, fontWeight: "700" },
  noticeIcon: {
    width: 48,
    height: 48,
    borderRadius: 16,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 13,
  },
  noticeTitle: { fontSize: 17, fontWeight: "800" },
  noticeMessage: { fontSize: 13, lineHeight: 19, marginTop: 6 },
  noticeActions: { flexDirection: "row", gap: 9, marginTop: 18 },
  noticePrimaryButton: {
    minHeight: 43,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 16,
    marginTop: 18,
    flex: 1,
  },
  noticePrimaryText: { color: "#fff", fontSize: 12.5, fontWeight: "800" },
  noticeSecondaryButton: {
    minHeight: 43,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 16,
    flex: 1,
  },
  noticeSecondaryText: { fontSize: 12.5, fontWeight: "800" },
  themeSectionTitle: {
    fontSize: 12,
    fontWeight: "800",
    marginTop: 7,
    marginBottom: 2,
  },
  backgroundSwatchRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 10,
    paddingVertical: 10,
  },
  backgroundSwatch: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderColor: "rgba(127,127,127,.15)",
  },
  wallpaperButton: {
    minHeight: 56,
    borderWidth: 1,
    borderRadius: 13,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 12,
    marginTop: 5,
  },
  wallpaperSubtext: { fontSize: 10.5, marginTop: 2 },
  themeDialog: { marginHorizontal: 26, borderRadius: 20, padding: 20 },
  themeChoice: {
    minHeight: 48,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: "rgba(127,127,127,.15)",
  },
  themeSwatch: { width: 28, height: 28, borderRadius: 14 },
});

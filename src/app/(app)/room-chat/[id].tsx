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
  AppState,
  Animated,
  BackHandler,
  FlatList,
  Image,
  ImageStyle,
  Keyboard,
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
import * as Crypto from "expo-crypto";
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
import {
  cacheRecord,
  getCachedRecord,
  getFeedPosition,
  getOfflinePreference,
  getOfflineNetworkState,
  getStoredMedia,
  runOfflineSyncCycle,
  enqueueOfflineOperation,
  persistMediaForOffline,
  setOfflinePreference,
  subscribeToOfflineNetwork,
} from "@/lib/offline";
import {
  bootstrapRoomChatFromServer,
  isRoomChatBootstrapped,
  migrateLegacyRoomChatMessages,
  readRoomChatLocalMessages,
  readRoomChatLocalMessage,
  readRoomChatLocalMessagesBefore,
  readRoomChatLocalReactions,
  readRoomChatLocalReceipts,
  saveRoomChatHistoryPage,
  saveRoomChatLocalMessages,
  purgeExpiredRoomChatLocalMessages,
  syncRoomChatChanges,
} from "@/lib/offline/room-chat-sequence";
import { themes, type ThemeColors } from "@/theme/colors";
import ChatWallpaper from "@/components/chat/ChatWallpaper";
import {
  RoomEventCard,
  RoomPollCard,
  type RoomEventData,
  type RoomPollData,
} from "@/components/rooms/RoomEngagementCards";

/**
 * Presence cleanup is best-effort. Supabase PostgREST builders are thenables,
 * not native Promises, so normalize the RPC result before attaching catch().
 * This prevents AppState/focus cleanup from throwing during screen teardown.
 */
function clearRoomPresenceBestEffort(roomId: string): void {
  try {
    const request = (supabase as any).rpc("clear_room_presence_for_me", {
      p_room_id: roomId,
    });
    void Promise.resolve(request).catch(() => undefined);
  } catch {
    // A presence cleanup failure must never crash room navigation.
  }
}

/* -------------------------------------------------------------------------- */
/* Types                                                                      */
/* -------------------------------------------------------------------------- */

type RoomData = Record<string, any>;

/**
 * Returns the first timestamp this member is allowed to read and count as
 * unread in the room. Keep this aligned with Messages Tab's unread boundary:
 * a membership-specific mode overrides the room default, and a missing join
 * timestamp for a restricted-history member fails closed at the current time.
 */
function getRoomHistoryAccessStartAt(
  room: Record<string, any> | null | undefined,
  membership: Record<string, any> | null | undefined,
  currentUserId: string,
  now = Date.now(),
): number {
  if (
    currentUserId &&
    String(room?.creator_id || room?.owner_id || "") === currentUserId
  ) {
    return 0;
  }

  const joinedAtValue = membership?.joined_at || membership?.created_at;
  const parsedJoinedAt = joinedAtValue ? Date.parse(String(joinedAtValue)) : 0;
  const joinedAt =
    Number.isFinite(parsedJoinedAt) && parsedJoinedAt > 0 ? parsedJoinedAt : 0;
  const memberMode = String(membership?.history_access_mode || "")
    .trim()
    .toLowerCase();
  const roomMode = String(room?.new_member_history_visibility || "")
    .trim()
    .toLowerCase();
  const mode = memberMode || roomMode;
  const legacyShowHistory = room?.show_history_to_new_members;
  const thirtyDaysAgo = now - 30 * 24 * 60 * 60 * 1000;

  if (["none", "from_joining", "since_joining", "from_join"].includes(mode)) {
    return joinedAt || now;
  }
  if (["last_30_days", "last30days", "30_days"].includes(mode)) {
    return Math.max(joinedAt, thirtyDaysAgo);
  }
  if (["full", "all", "all_history"].includes(mode)) {
    return 0;
  }
  if (legacyShowHistory === false) {
    return joinedAt || now;
  }
  return 0;
}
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

type RoomPendingMedia =
  | ({ kind: "image" } & CameraPhoto)
  | {
      kind: "video";
      uri: string;
      mimeType?: string | null;
      width?: number;
      height?: number;
      duration?: number | null;
    };

type RoomCropRect = { x: number; y: number; width: number; height: number };
type RoomImageCropModalProps = {
  visible: boolean;
  media: CameraPhoto | null;
  onCancel: () => void;
  onApply: (result: {
    uri: string;
    width: number;
    height: number;
    mimeType: string;
  }) => void;
};

type CropDragMode =
  | "move"
  | "left"
  | "right"
  | "top"
  | "bottom"
  | "top-left"
  | "top-right"
  | "bottom-left"
  | "bottom-right"
  | "create";

function RoomImageCropModal({
  visible,
  media,
  onCancel,
  onApply,
}: RoomImageCropModalProps) {
  const [viewport, setViewport] = useState({ width: 0, height: 0 });
  const [sourceSize, setSourceSize] = useState({ width: 0, height: 0 });
  const [cropBox, setCropBox] = useState<RoomCropRect | null>(null);
  const cropBoxRef = useRef<RoomCropRect | null>(null);
  cropBoxRef.current = cropBox;
  const [processing, setProcessing] = useState(false);
  const dragOriginRef = useRef<{
    x: number;
    y: number;
    crop: RoomCropRect;
    mode: CropDragMode;
  } | null>(null);

  useEffect(() => {
    if (!visible || !media) return;
    setCropBox(null);
    setSourceSize({
      width: Number(media.width) > 0 ? Number(media.width) : 0,
      height: Number(media.height) > 0 ? Number(media.height) : 0,
    });
    if (!(Number(media.width) > 0 && Number(media.height) > 0)) {
      Image.getSize(
        media.uri,
        (width, height) => setSourceSize({ width, height }),
        () =>
          Alert.alert(
            "Photo unavailable",
            "The image dimensions could not be read.",
          ),
      );
    }
  }, [visible, media?.uri, media?.width, media?.height]);

  const imageRect = useMemo(() => {
    if (
      !viewport.width ||
      !viewport.height ||
      !sourceSize.width ||
      !sourceSize.height
    )
      return null;
    const scale = Math.min(
      viewport.width / sourceSize.width,
      viewport.height / sourceSize.height,
    );
    const width = sourceSize.width * scale;
    const height = sourceSize.height * scale;
    return {
      x: (viewport.width - width) / 2,
      y: (viewport.height - height) / 2,
      width,
      height,
      scale,
    };
  }, [viewport, sourceSize]);
  const imageRectRef = useRef<typeof imageRect>(imageRect);
  imageRectRef.current = imageRect;

  useEffect(() => {
    if (!visible || !imageRect) return;
    // Begin with the whole image selected. The user can pull any edge or
    // corner inward to create any crop shape; no ratio is imposed.
    setCropBox({
      x: imageRect.x,
      y: imageRect.y,
      width: imageRect.width,
      height: imageRect.height,
    });
  }, [visible, imageRect, media?.uri]);

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        // Keep this responder stable for the complete drag. Recreating it when
        // cropBox changes interrupts Android gestures after the first movement.
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: (_event, gesture) =>
          Math.abs(gesture.dx) > 1 || Math.abs(gesture.dy) > 1,
        onPanResponderTerminationRequest: () => false,
        onPanResponderGrant: (event) => {
          const rect = imageRectRef.current;
          const box = cropBoxRef.current;
          if (!rect || !box) return;
          const x = Number(event.nativeEvent.locationX || 0);
          const y = Number(event.nativeEvent.locationY || 0);
          // Generous hit area makes the four edges/corners easy to grab on a phone.
          const edge = 38;
          const nearLeft = Math.abs(x - box.x) <= edge;
          const nearRight = Math.abs(x - (box.x + box.width)) <= edge;
          const nearTop = Math.abs(y - box.y) <= edge;
          const nearBottom = Math.abs(y - (box.y + box.height)) <= edge;
          const inside =
            x >= box.x &&
            x <= box.x + box.width &&
            y >= box.y &&
            y <= box.y + box.height;
          let mode: CropDragMode = "move";
          if (!inside) mode = "create";
          else if (nearLeft && nearTop) mode = "top-left";
          else if (nearRight && nearTop) mode = "top-right";
          else if (nearLeft && nearBottom) mode = "bottom-left";
          else if (nearRight && nearBottom) mode = "bottom-right";
          else if (nearLeft) mode = "left";
          else if (nearRight) mode = "right";
          else if (nearTop) mode = "top";
          else if (nearBottom) mode = "bottom";
          dragOriginRef.current = { x, y, crop: { ...box }, mode };
        },
        onPanResponderMove: (_event, gesture) => {
          const origin = dragOriginRef.current;
          const rect = imageRectRef.current;
          if (!origin || !rect) return;
          const minX = rect.x;
          const minY = rect.y;
          const maxX = rect.x + rect.width;
          const maxY = rect.y + rect.height;
          const dx = gesture.dx;
          const dy = gesture.dy;
          const start = origin.crop;
          const minSize = 28;
          let next: RoomCropRect = { ...start };

          if (origin.mode === "move") {
            next.x = Math.max(minX, Math.min(maxX - start.width, start.x + dx));
            next.y = Math.max(
              minY,
              Math.min(maxY - start.height, start.y + dy),
            );
          } else if (origin.mode === "create") {
            const x1 = Math.max(minX, Math.min(maxX, origin.x));
            const y1 = Math.max(minY, Math.min(maxY, origin.y));
            const x2 = Math.max(minX, Math.min(maxX, origin.x + dx));
            const y2 = Math.max(minY, Math.min(maxY, origin.y + dy));
            next = {
              x: Math.min(x1, x2),
              y: Math.min(y1, y2),
              width: Math.max(minSize, Math.abs(x2 - x1)),
              height: Math.max(minSize, Math.abs(y2 - y1)),
            };
            next.width = Math.min(next.width, maxX - next.x);
            next.height = Math.min(next.height, maxY - next.y);
          } else {
            const hasLeft = origin.mode.includes("left");
            const hasRight = origin.mode.includes("right");
            const hasTop = origin.mode.includes("top");
            const hasBottom = origin.mode.includes("bottom");
            if (hasLeft) {
              const left = Math.max(
                minX,
                Math.min(start.x + start.width - minSize, start.x + dx),
              );
              next.x = left;
              next.width = start.x + start.width - left;
            }
            if (hasRight) {
              next.width = Math.max(
                minSize,
                Math.min(maxX - start.x, start.width + dx),
              );
            }
            if (hasTop) {
              const top = Math.max(
                minY,
                Math.min(start.y + start.height - minSize, start.y + dy),
              );
              next.y = top;
              next.height = start.y + start.height - top;
            }
            if (hasBottom) {
              next.height = Math.max(
                minSize,
                Math.min(maxY - start.y, start.height + dy),
              );
            }
          }
          cropBoxRef.current = next;
          setCropBox(next);
        },
        onPanResponderRelease: () => {
          dragOriginRef.current = null;
        },
        onPanResponderTerminate: () => {
          dragOriginRef.current = null;
        },
      }),
    [],
  );

  const applyCrop = useCallback(async () => {
    if (
      !media ||
      !imageRect ||
      !cropBox ||
      !sourceSize.width ||
      !sourceSize.height ||
      processing
    )
      return;
    setProcessing(true);
    try {
      const originX = Math.max(
        0,
        Math.min(
          sourceSize.width - 1,
          Math.round((cropBox.x - imageRect.x) / imageRect.scale),
        ),
      );
      const originY = Math.max(
        0,
        Math.min(
          sourceSize.height - 1,
          Math.round((cropBox.y - imageRect.y) / imageRect.scale),
        ),
      );
      const width = Math.max(
        1,
        Math.min(
          sourceSize.width - originX,
          Math.round(cropBox.width / imageRect.scale),
        ),
      );
      const height = Math.max(
        1,
        Math.min(
          sourceSize.height - originY,
          Math.round(cropBox.height / imageRect.scale),
        ),
      );
      if (
        originX === 0 &&
        originY === 0 &&
        width >= sourceSize.width - 1 &&
        height >= sourceSize.height - 1
      ) {
        onApply({
          uri: media.uri,
          width: sourceSize.width,
          height: sourceSize.height,
          mimeType: media.mimeType || "image/jpeg",
        });
        return;
      }
      const format = String(media.mimeType || "")
        .toLowerCase()
        .includes("png")
        ? ImageManipulator.SaveFormat.PNG
        : String(media.mimeType || "")
              .toLowerCase()
              .includes("webp")
          ? ImageManipulator.SaveFormat.WEBP
          : ImageManipulator.SaveFormat.JPEG;
      const result = await ImageManipulator.manipulateAsync(
        media.uri,
        [{ crop: { originX, originY, width, height } }],
        {
          compress: format === ImageManipulator.SaveFormat.PNG ? 1 : 0.96,
          format,
        },
      );
      onApply({
        uri: result.uri,
        width: result.width,
        height: result.height,
        mimeType:
          format === ImageManipulator.SaveFormat.PNG
            ? "image/png"
            : format === ImageManipulator.SaveFormat.WEBP
              ? "image/webp"
              : "image/jpeg",
      });
    } catch (error: any) {
      Alert.alert(
        "Unable to adjust photo",
        error?.message ||
          "The image could not be adjusted. Your original image is unchanged.",
      );
    } finally {
      setProcessing(false);
    }
  }, [cropBox, imageRect, media, onApply, processing, sourceSize]);

  const handleSize = 13;
  const handles = cropBox
    ? [
        { left: cropBox.x - handleSize / 2, top: cropBox.y - handleSize / 2 },
        {
          left: cropBox.x + cropBox.width - handleSize / 2,
          top: cropBox.y - handleSize / 2,
        },
        {
          left: cropBox.x - handleSize / 2,
          top: cropBox.y + cropBox.height - handleSize / 2,
        },
        {
          left: cropBox.x + cropBox.width - handleSize / 2,
          top: cropBox.y + cropBox.height - handleSize / 2,
        },
      ]
    : [];
  const edgeHandles = cropBox
    ? [
        {
          left: cropBox.x + cropBox.width / 2 - 8,
          top: cropBox.y - 3,
          width: 16,
          height: 6,
        },
        {
          left: cropBox.x + cropBox.width / 2 - 8,
          top: cropBox.y + cropBox.height - 3,
          width: 16,
          height: 6,
        },
        {
          left: cropBox.x - 3,
          top: cropBox.y + cropBox.height / 2 - 8,
          width: 6,
          height: 16,
        },
        {
          left: cropBox.x + cropBox.width - 3,
          top: cropBox.y + cropBox.height / 2 - 8,
          width: 6,
          height: 16,
        },
      ]
    : [];

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="fullScreen"
      onRequestClose={() => {
        if (!processing) onCancel();
      }}
    >
      <View style={{ flex: 1, backgroundColor: "#0B1220" }}>
        <SafeAreaView style={{ flex: 1 }}>
          <View
            style={{
              height: 58,
              paddingHorizontal: 18,
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
            }}
          >
            <Pressable onPress={onCancel} disabled={processing} hitSlop={12}>
              <Text
                style={{ color: "#FFFFFF", fontSize: 15, fontWeight: "600" }}
              >
                Cancel
              </Text>
            </Pressable>
            <Text style={{ color: "#FFFFFF", fontSize: 16, fontWeight: "800" }}>
              Adjust photo
            </Text>
            <Pressable
              onPress={() => void applyCrop()}
              disabled={!cropBox || processing}
              hitSlop={12}
            >
              {processing ? (
                <ActivityIndicator color="#FFFFFF" />
              ) : (
                <Text
                  style={{
                    color: "#FFFFFF",
                    fontSize: 15,
                    fontWeight: "800",
                    opacity: cropBox ? 1 : 0.45,
                  }}
                >
                  Done
                </Text>
              )}
            </Pressable>
          </View>

          <View
            style={{
              flex: 1,
              marginHorizontal: 12,
              marginVertical: 12,
              overflow: "hidden",
              backgroundColor: "#050A13",
              borderRadius: 12,
            }}
            onLayout={(event) => {
              const { width, height } = event.nativeEvent.layout;
              setViewport((current) =>
                current.width === width && current.height === height
                  ? current
                  : { width, height },
              );
            }}
          >
            {media?.uri && imageRect ? (
              <Image
                source={{ uri: media.uri }}
                resizeMode="contain"
                style={{
                  position: "absolute",
                  left: imageRect.x,
                  top: imageRect.y,
                  width: imageRect.width,
                  height: imageRect.height,
                }}
              />
            ) : null}
            {cropBox ? (
              <>
                <View
                  pointerEvents="none"
                  style={{
                    position: "absolute",
                    left: 0,
                    right: 0,
                    top: 0,
                    height: cropBox.y,
                    backgroundColor: "rgba(0,0,0,0.58)",
                  }}
                />
                <View
                  pointerEvents="none"
                  style={{
                    position: "absolute",
                    left: 0,
                    right: 0,
                    top: cropBox.y + cropBox.height,
                    bottom: 0,
                    backgroundColor: "rgba(0,0,0,0.58)",
                  }}
                />
                <View
                  pointerEvents="none"
                  style={{
                    position: "absolute",
                    left: 0,
                    top: cropBox.y,
                    width: cropBox.x,
                    height: cropBox.height,
                    backgroundColor: "rgba(0,0,0,0.58)",
                  }}
                />
                <View
                  pointerEvents="none"
                  style={{
                    position: "absolute",
                    left: cropBox.x + cropBox.width,
                    right: 0,
                    top: cropBox.y,
                    height: cropBox.height,
                    backgroundColor: "rgba(0,0,0,0.58)",
                  }}
                />
                <View
                  pointerEvents="none"
                  style={{
                    position: "absolute",
                    left: cropBox.x,
                    top: cropBox.y,
                    width: cropBox.width,
                    height: cropBox.height,
                    borderWidth: 1.5,
                    borderColor: "#FFFFFF",
                  }}
                >
                  <View
                    style={{
                      position: "absolute",
                      left: "33.333%",
                      top: 0,
                      bottom: 0,
                      width: 1,
                      backgroundColor: "rgba(255,255,255,0.45)",
                    }}
                  />
                  <View
                    style={{
                      position: "absolute",
                      left: "66.666%",
                      top: 0,
                      bottom: 0,
                      width: 1,
                      backgroundColor: "rgba(255,255,255,0.45)",
                    }}
                  />
                  <View
                    style={{
                      position: "absolute",
                      top: "33.333%",
                      left: 0,
                      right: 0,
                      height: 1,
                      backgroundColor: "rgba(255,255,255,0.45)",
                    }}
                  />
                  <View
                    style={{
                      position: "absolute",
                      top: "66.666%",
                      left: 0,
                      right: 0,
                      height: 1,
                      backgroundColor: "rgba(255,255,255,0.45)",
                    }}
                  />
                </View>
                {handles.map((position, index) => (
                  <View
                    key={`corner-${index}`}
                    pointerEvents="none"
                    style={[
                      {
                        position: "absolute",
                        width: handleSize,
                        height: handleSize,
                        borderRadius: handleSize / 2,
                        backgroundColor: "#FFFFFF",
                        borderWidth: 2,
                        borderColor: "#344054",
                      },
                      position,
                    ]}
                  />
                ))}
                {edgeHandles.map((position, index) => (
                  <View
                    key={`edge-${index}`}
                    pointerEvents="none"
                    style={[
                      {
                        position: "absolute",
                        borderRadius: 4,
                        backgroundColor: "#FFFFFF",
                        borderWidth: 1,
                        borderColor: "#344054",
                      },
                      position,
                    ]}
                  />
                ))}
              </>
            ) : null}
            <View
              {...panResponder.panHandlers}
              collapsable={false}
              style={{
                position: "absolute",
                left: 0,
                right: 0,
                top: 0,
                bottom: 0,
                backgroundColor: "transparent",
              }}
            />
          </View>
        </SafeAreaView>
      </View>
    </Modal>
  );
}

type MediaGroupInfo = { id: string; index: number; count: number };

type RoomReplySnapshot = {
  id: string;
  senderName: string;
  messageBody: string;
  messageType: string;
  thumbnailUrl?: string | null;
  mediaPath?: string | null;
  thumbnailPath?: string | null;
  viewOnce?: boolean;
  attachmentKind?: "document" | "location" | null;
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
  mediaSizeBytes?: number;

  createdAt: string;
  /** Per-account expiry assigned by the server for this member's copy. */
  expiresAt?: string | null;
  /** True when the server returned an explicit per-member expiry row (including Off/null). */
  hasPersonalExpiryOverride?: boolean;
  /** Room-wide duration snapshotted when the message was accepted. */
  disappearingDefaultDurationSeconds?: number;

  isOptimistic?: boolean;
  /** Local delivery state for outgoing text messages. */
  deliveryStatus?: "sending" | "queued" | "failed" | "sent";
  deliveryError?: string | null;
  deliveryQueuedAt?: string | null;
  /** True when a transient failure prevented the local outbox row from being created. */
  deliveryRetryRequired?: boolean;
  editedAt?: string | null;
  isAnonymous?: boolean;
  viewOnce?: boolean;
  /** Metadata-only audit card retained after a View Once server row is removed. */
  viewOnceAuditOnly?: boolean;
  viewedByMe?: boolean;
  openedByRecipient?: boolean;

  imageWidth?: number;
  imageHeight?: number;

  replyTo?: RoomReplySnapshot | null;
  replyToId?: string | null;
  isPinned?: boolean;
  adminDeletedAt?: string | null;
  deletedAt?: string | null;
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

function disappearingDurationLabel(seconds: number): string {
  if (seconds === 86400) return "24 hours";
  if (seconds === 604800) return "7 days";
  if (seconds === 2592000) return "30 days";
  return "Off";
}

function buildRoomReplySnapshot(message: ChatMessage): RoomReplySnapshot {
  const isViewOnce = Boolean(message.viewOnce);
  const body = isViewOnce
    ? "View once"
    : isSharedRoomMessage(message.messageBody)
      ? "Shared room"
      : isSharedPostMessage(message)
        ? "Shared post"
        : message.messageBody?.trim() ||
          (message.messageType === "image"
            ? "Photo"
            : message.messageType === "video"
              ? "Video"
              : message.messageType === "audio"
                ? "Voice message"
                : message.attachmentKind === "document"
                  ? String(message.attachmentMetadata?.name || "Document")
                  : message.attachmentKind === "location"
                    ? "Location"
                    : "Message");
  const thumbnailValue =
    message.attachmentMetadata?.thumbnailUrl ||
    message.attachmentMetadata?.thumbnail_url ||
    message.attachmentMetadata?.previewUrl ||
    message.attachmentMetadata?.preview_url ||
    null;

  return {
    id: message.id,
    senderName: message.senderName || "Member",
    messageBody: body,
    messageType: message.messageType,
    thumbnailUrl:
      isViewOnce ||
      (message.messageType !== "image" && message.messageType !== "video")
        ? null
        : typeof thumbnailValue === "string"
          ? thumbnailValue
          : null,
    mediaPath: isViewOnce ? null : message.mediaPath || null,
    thumbnailPath: isViewOnce
      ? null
      : String(
          message.attachmentMetadata?.thumbnailPath ||
            message.attachmentMetadata?.thumbnail_path ||
            "",
        ) || null,
    viewOnce: isViewOnce,
    attachmentKind: message.attachmentKind ?? null,
  };
}

type RoomHighlightNotification = {
  id: string;
  messageId: string;
  kind: "reply" | "mention";
  createdAt: string;
  derived?: boolean;
};

const SHARED_POST_MESSAGE_PREFIX = "\u20631GO_SHARED_POST:";
const SHARED_ROOM_MESSAGE_PREFIX = "\u20631GO_SHARED_ROOM:";

type SharedRoomSnapshot = {
  id: string;
  name: string;
  description?: string | null;
  imageUrl?: string | null;
  people?: number;
};

function parseSharedRoomMessageBody(
  value: string | null,
): SharedRoomSnapshot | null {
  if (!value?.startsWith(SHARED_ROOM_MESSAGE_PREFIX)) return null;
  try {
    const parsed = JSON.parse(value.slice(SHARED_ROOM_MESSAGE_PREFIX.length));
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
      people: Number(parsed.people || 0) || 0,
    };
  } catch {
    return null;
  }
}

function isSharedRoomMessage(value: string | null): boolean {
  return Boolean(value?.startsWith(SHARED_ROOM_MESSAGE_PREFIX));
}

function normalizeRoomActivityMetadata(value: any): Record<string, any> {
  const raw = value?.attachmentMetadata || value?.attachment_metadata || {};
  const nested =
    raw.systemActivity ||
    raw.system_activity ||
    value?.systemActivity ||
    value?.system_activity;
  const metadata = {
    ...(nested && typeof nested === "object" ? nested : {}),
    ...(raw && typeof raw === "object" ? raw : {}),
  };
  const knownEvents = new Set([
    "member_joined",
    "room_admin_role_changed",
    "room_disappearing_settings_changed",
  ]);
  const directType = String(value?.message_type || value?.messageType || "");
  const eventName = String(
    metadata.systemEvent ??
      metadata.system_event ??
      metadata.eventName ??
      metadata.event_name ??
      value?.systemEvent ??
      value?.system_event ??
      (knownEvents.has(directType) ? directType : ""),
  ).trim();
  const rawScope =
    metadata.scope ?? metadata.settingScope ?? metadata.setting_scope;
  const scopeText = String(rawScope ?? "")
    .trim()
    .toLowerCase();
  const normalizedScope = [
    "room",
    "room-wide",
    "room_default",
    "group",
    "all",
    "everyone",
    "global",
  ].includes(scopeText)
    ? "room"
    : rawScope;
  const rawDuration =
    metadata.durationSeconds ??
    metadata.duration_seconds ??
    metadata.timerSeconds ??
    metadata.timer_seconds;
  const rawOverride = metadata.isOverridden ?? metadata.is_overridden;
  const actorName = metadata.actorName ?? metadata.actor_name;
  const targetName = metadata.targetName ?? metadata.target_name;
  const joinedUserId = metadata.joinedUserId ?? metadata.joined_user_id;
  const joinedUserName = metadata.joinedUserName ?? metadata.joined_user_name;

  return {
    ...metadata,
    ...(eventName ? { systemEvent: eventName } : {}),
    ...(normalizedScope != null ? { scope: normalizedScope } : {}),
    ...(rawDuration != null && Number.isFinite(Number(rawDuration))
      ? { durationSeconds: Number(rawDuration) }
      : {}),
    ...(rawOverride != null
      ? {
          isOverridden:
            rawOverride === true || rawOverride === 1 || rawOverride === "true",
        }
      : {}),
    ...(actorName != null ? { actorName: String(actorName) } : {}),
    ...(targetName != null ? { targetName: String(targetName) } : {}),
    ...(joinedUserId != null ? { joinedUserId: String(joinedUserId) } : {}),
    ...(joinedUserName != null
      ? { joinedUserName: String(joinedUserName) }
      : {}),
  };
}

/** Room timer changes are ordered room-log events, not ordinary chat messages.
 * Convert them into a durable, renderable system row after the ordered sync
 * returns the event. The ID is derived from the server sequence so a local
 * optimistic announcement and a later log replay replace the same row. */
function isRoomDisappearingSettingsChange(change: any): boolean {
  const changeType = String(change?.change_type || "").toLowerCase();
  const entityType = String(change?.entity_type || "").toLowerCase();
  return (
    changeType.includes("disappearing") ||
    (entityType.includes("setting") &&
      String(
        change?.payload?.systemEvent ?? change?.payload?.system_event ?? "",
      ) === "room_disappearing_settings_changed")
  );
}

function roomDisappearingActivityToMessage(
  roomId: string,
  activity: any,
  fallback: {
    scope?: "room" | "member";
    durationSeconds?: number;
    isOverridden?: boolean;
    actorId?: string | null;
    createdAt?: string;
  } = {},
): Record<string, any> | null {
  if (!activity || typeof activity !== "object") return null;
  const payload =
    activity.payload && typeof activity.payload === "object"
      ? activity.payload
      : activity;
  const nested =
    payload.systemActivity ||
    payload.system_activity ||
    activity.systemActivity ||
    activity.system_activity ||
    {};
  const source = { ...payload, ...nested };
  const entityType = String(activity.entity_type || "").toLowerCase();
  const inferredScope = entityType.includes("member")
    ? "member"
    : entityType.includes("room") || entityType.includes("setting")
      ? "room"
      : source.is_overridden != null || source.isOverridden != null
        ? "member"
        : "room";
  const rawScope = String(
    source.scope ??
      source.setting_scope ??
      source.settingScope ??
      fallback.scope ??
      inferredScope,
  )
    .trim()
    .toLowerCase();
  const scope = [
    "room",
    "room-wide",
    "room_default",
    "group",
    "all",
    "everyone",
    "global",
  ].includes(rawScope)
    ? "room"
    : "member";
  const rawDuration =
    source.duration_seconds ??
    source.durationSeconds ??
    source.timer_seconds ??
    source.timerSeconds ??
    fallback.durationSeconds ??
    0;
  const durationSeconds = Number(rawDuration);
  const rawOverride =
    source.is_overridden ?? source.isOverridden ?? fallback.isOverridden;
  const isOverridden =
    rawOverride == null
      ? scope === "member"
      : rawOverride === true || rawOverride === 1 || rawOverride === "true";
  const actorId = String(
    source.actor_id ??
      source.actorId ??
      source.changed_by ??
      activity.sender_id ??
      fallback.actorId ??
      "",
  );
  const createdAt = String(
    activity.created_at ??
      activity.createdAt ??
      source.changed_at ??
      source.updated_at ??
      fallback.createdAt ??
      new Date().toISOString(),
  );
  const sequence = Number(
    activity.sequence ?? activity.change_sequence ?? source.sequence ?? 0,
  );
  const suppliedId = String(
    activity.activity_id ??
      activity.entity_id ??
      activity.id ??
      source.activity_id ??
      "",
  );
  const stableId =
    sequence > 0
      ? `system-activity-${sequence}`
      : suppliedId
        ? suppliedId.startsWith("system-activity-")
          ? suppliedId
          : `system-activity-${suppliedId}`
        : `room-disappearing-${roomId}-${scope}-${actorId || "member"}-${createdAt}-${Number.isFinite(durationSeconds) ? durationSeconds : 0}`;
  const actorName = source.actor_name ?? source.actorName ?? null;

  return {
    id: stableId,
    room_id: roomId,
    sender_id: actorId,
    message_type: "system",
    message_body: null,
    media_url: null,
    view_once: false,
    created_at: createdAt,
    attachment_metadata: {
      systemEvent: "room_disappearing_settings_changed",
      scope,
      durationSeconds: Number.isFinite(durationSeconds) ? durationSeconds : 0,
      isOverridden,
      actor_id: actorId,
      ...(actorName ? { actor_name: String(actorName) } : {}),
    },
  };
}

/** Only the person who actually joined should have the join notice hidden. */
function isOwnMemberJoinedEvent(
  value: {
    attachmentMetadata?: Record<string, any> | null;
    attachment_metadata?: Record<string, any> | null;
    senderId?: string | null;
    sender_id?: string | null;
  },
  currentUserId: string,
): boolean {
  const metadata = normalizeRoomActivityMetadata(value);
  if (metadata.systemEvent !== "member_joined") return false;
  const joinedUserId = String(metadata.joinedUserId || "");
  const eventSenderId = String(value.senderId || value.sender_id || "");
  // When an admin approves a request, the approval actor may be the event's
  // sender. The joining user is identified by joinedUserId and must not see
  // that event; existing members (including the approving admin) still do.
  return joinedUserId
    ? joinedUserId === currentUserId
    : eventSenderId === currentUserId;
}

function isSharedPostMessage(message: {
  messageType?: string | null;
  messageBody?: string | null;
}): boolean {
  return (
    message.messageType === "post" ||
    Boolean(message.messageBody?.startsWith(SHARED_POST_MESSAGE_PREFIX))
  );
}

type SharedPostMediaSnapshot = {
  id?: string;
  url?: string | null;
  path?: string | null;
  mediaType?: string | null;
  durationMs?: number | null;
};

type SharedPostPersonSnapshot = {
  userId: string;
  displayName: string;
  username?: string | null;
};

type SharedPostRoomSnapshot = {
  id: string;
  name: string;
  description?: string | null;
  imageUrl?: string | null;
  people?: number;
  isMember?: boolean;
  status?: string;
};

type SharedPostOriginalSnapshot = {
  id: string;
  authorType: "person" | "organization";
  authorId: string;
  name: string;
  username?: string | null;
  avatarUrl?: string | null;
  verified?: boolean;
  allowVideoDownloads?: boolean;
  time?: string | null;
  createdAt?: string | null;
  updatedAt?: string | null;
  text?: string | null;
  taggedPeople?: SharedPostPersonSnapshot[];
  mediaItems?: SharedPostMediaSnapshot[];
  room?: SharedPostRoomSnapshot | null;
  topicName?: string | null;
};

type SharedPostSnapshot = {
  id: string;
  authorType: "person" | "organization";
  authorId: string;
  name: string;
  username?: string | null;
  avatarUrl?: string | null;
  verified?: boolean;
  allowVideoDownloads?: boolean;
  time?: string | null;
  createdAt?: string | null;
  updatedAt?: string | null;
  text?: string | null;
  taggedPeople?: SharedPostPersonSnapshot[];
  mediaItems?: SharedPostMediaSnapshot[];
  room?: SharedPostRoomSnapshot | null;
  topicName?: string | null;
  /** Optional note written by the person sharing this embedded post. */
  commentary?: string | null;
  viewCount?: number;
  likes?: number;
  comments?: number;
  shares?: number;
  likedByMe?: boolean;
  isReshared?: boolean;
  originalPost?: SharedPostOriginalSnapshot | null;
};

function parseSharedPostMessageBody(
  value: string | null,
): SharedPostSnapshot | null {
  if (!value?.startsWith(SHARED_POST_MESSAGE_PREFIX)) return null;
  try {
    const parsed = JSON.parse(value.slice(SHARED_POST_MESSAGE_PREFIX.length));
    if (
      !parsed ||
      typeof parsed.id !== "string" ||
      typeof parsed.authorId !== "string" ||
      typeof parsed.name !== "string"
    ) {
      return null;
    }
    return parsed as SharedPostSnapshot;
  } catch {
    return null;
  }
}

function normalizeSharedPostMediaPath(value: string): string | null {
  const markers = [
    `/storage/v1/object/public/${PROFILE_MEDIA_BUCKET}/`,
    `/storage/v1/object/sign/${PROFILE_MEDIA_BUCKET}/`,
    `/storage/v1/object/authenticated/${PROFILE_MEDIA_BUCKET}/`,
  ];
  let path = value.trim();
  let isProfileStorageUrl = false;
  for (const marker of markers) {
    const markerIndex = path.indexOf(marker);
    if (markerIndex >= 0) {
      path = path.slice(markerIndex + marker.length).split("?")[0];
      isProfileStorageUrl = true;
      break;
    }
  }
  if (/^https?:\/\//i.test(path) && !isProfileStorageUrl) return null;
  try {
    path = decodeURIComponent(path);
  } catch {
    // Keep the raw storage path when it is not URI-encoded.
  }
  if (path.startsWith(`${PROFILE_MEDIA_BUCKET}/`)) {
    path = path.slice(PROFILE_MEDIA_BUCKET.length + 1);
  }
  return path.replace(/^\/+/, "") || null;
}

function SharedPostPreview({
  post,
  colors,
  screenWidth,
  onOpenPost,
  onOpenAuthor,
  onOpenRoom,
}: {
  post: SharedPostSnapshot;
  colors: ThemeColors;
  screenWidth: number;
  onOpenPost: (postId: string, mediaIndex?: number, autoPlay?: boolean) => void;
  onOpenAuthor: (
    authorType: "person" | "organization",
    authorId: string,
  ) => void;
  onOpenRoom: (roomId: string) => void;
}) {
  const mediaItems = Array.isArray(post.mediaItems) ? post.mediaItems : [];
  const originalPost = post.originalPost;
  const originalMediaItems = Array.isArray(originalPost?.mediaItems)
    ? originalPost.mediaItems
    : [];
  const [mediaUrls, setMediaUrls] = useState<Record<string, string>>({});
  const [livePostTimes, setLivePostTimes] = useState<
    Record<string, { createdAt: string | null; updatedAt: string | null }>
  >({});
  const [postTextExpanded, setPostTextExpanded] = useState(false);
  const [postTextHasMore, setPostTextHasMore] = useState(false);
  const [originalTextExpanded, setOriginalTextExpanded] = useState(false);
  const [originalTextHasMore, setOriginalTextHasMore] = useState(false);

  useEffect(() => {
    setPostTextExpanded(false);
    setPostTextHasMore(false);
    setOriginalTextExpanded(false);
    setOriginalTextHasMore(false);
  }, [post.id, post.text, originalPost?.id, originalPost?.text]);

  useEffect(() => {
    const ids = [
      ...new Set(
        [post.id, originalPost?.id].filter((value): value is string =>
          Boolean(value),
        ),
      ),
    ];
    if (!ids.length) return;
    let active = true;
    void (async () => {
      try {
        const { data, error } = await supabase
          .from("posts")
          .select("id,created_at,updated_at")
          .in("id", ids);
        if (error) throw error;
        if (!active) return;
        setLivePostTimes(
          Object.fromEntries(
            (data ?? []).map((row: any) => [
              String(row.id),
              {
                createdAt:
                  typeof row.created_at === "string" ? row.created_at : null,
                updatedAt:
                  typeof row.updated_at === "string" ? row.updated_at : null,
              },
            ]),
          ),
        );
      } catch (error) {
        // Private/shared snapshots remain usable if the viewer cannot query the
        // source post row; their timestamp metadata is the display fallback.
        console.warn(
          "[1Go Shared Post] Latest edit state could not be refreshed:",
          error,
        );
      }
    })();
    return () => {
      active = false;
    };
  }, [post.id, originalPost?.id]);

  const isSnapshotEdited = (snapshot: {
    id: string;
    createdAt?: string | null;
    updatedAt?: string | null;
  }) => {
    const live = livePostTimes[snapshot.id];
    const createdAt = live?.createdAt || snapshot.createdAt;
    const updatedAt = live?.updatedAt || snapshot.updatedAt;
    return Boolean(
      createdAt && updatedAt && Date.parse(updatedAt) > Date.parse(createdAt),
    );
  };

  useEffect(() => {
    let active = true;
    const resolveMedia = async () => {
      const mediaSources = [
        ...mediaItems.map((item, index) => ({
          item,
          key: `main:${String(item.id || `${post.id}-${index}`)}`,
        })),
        ...originalMediaItems.map((item, index) => ({
          item,
          key: `original:${String(item.id || `${originalPost?.id || post.id}-${index}`)}`,
        })),
      ];
      const resolved = await Promise.all(
        mediaSources.map(async ({ item, key }) => {
          const pathSource = item.path || item.url;
          const path = pathSource
            ? normalizeSharedPostMediaPath(String(pathSource))
            : null;
          if (path) {
            const { data, error } = await supabase.storage
              .from(PROFILE_MEDIA_BUCKET)
              .createSignedUrl(path, PROFILE_MEDIA_SIGNED_SECONDS);
            return [
              key,
              !error && data?.signedUrl
                ? data.signedUrl
                : String(item.url || ""),
            ] as const;
          }
          return [key, String(item.url || "")] as const;
        }),
      );
      if (!active) return;
      setMediaUrls(
        Object.fromEntries(resolved.filter(([, uri]) => Boolean(uri))),
      );
    };
    void resolveMedia().catch((error) => {
      console.warn(
        "[1Go Room Chat] Shared post media could not be refreshed:",
        error,
      );
    });
    return () => {
      active = false;
    };
  }, [post.id]);

  const openAuthor = () => onOpenAuthor(post.authorType, post.authorId);
  const visibleMedia = mediaItems.slice(0, 4);
  const taggedPeople = Array.isArray(post.taggedPeople)
    ? post.taggedPeople
    : [];
  const attachedRoom =
    post.room && typeof post.room.id === "string" ? post.room : null;
  const roomIds = useMemo(
    () => [
      ...new Set(
        [attachedRoom?.id, originalPost?.room?.id].filter(
          (value): value is string => Boolean(value),
        ),
      ),
    ],
    [attachedRoom?.id, originalPost?.room?.id],
  );
  const roomIdsKey = roomIds.join("|");
  const [viewerRoomMembership, setViewerRoomMembership] = useState<
    Record<string, boolean | null>
  >({});

  useEffect(() => {
    let active = true;
    const loadMembership = async () => {
      if (!roomIds.length) return;
      setViewerRoomMembership((current) => {
        const next = { ...current };
        roomIds.forEach((id) => {
          next[id] = null;
        });
        return next;
      });
      try {
        const { data: authData } = await supabase.auth.getUser();
        const userId = authData.user?.id;
        if (!userId) {
          if (active)
            setViewerRoomMembership((current) => ({
              ...current,
              ...Object.fromEntries(roomIds.map((id) => [id, false])),
            }));
          return;
        }
        const { data, error } = await supabase
          .from("room_members")
          .select("room_id")
          .eq("user_id", userId)
          .eq("status", "active")
          .in("room_id", roomIds);
        if (error) throw error;
        const joined = new Set(
          (data ?? []).map((row: any) => String(row.room_id)),
        );
        if (active)
          setViewerRoomMembership((current) => ({
            ...current,
            ...Object.fromEntries(roomIds.map((id) => [id, joined.has(id)])),
          }));
      } catch (error) {
        console.warn(
          "[1Go Shared Post] Room membership could not be checked:",
          error,
        );
      }
    };
    void loadMembership();
    return () => {
      active = false;
    };
  }, [roomIdsKey]);

  const roomActionLabel = (roomId: string) =>
    viewerRoomMembership[roomId] === true
      ? "Open Room"
      : viewerRoomMembership[roomId] === false
        ? "Join Room"
        : "Checking room…";

  return (
    <View
      style={{
        width: Math.min(screenWidth * 0.72, 370),
        borderRadius: 14,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: colors.border,
        backgroundColor: colors.surface,
        overflow: "hidden",
      }}
    >
      {post.commentary?.trim() ? (
        <Text
          style={{
            color: colors.textPrimary,
            fontSize: 13.5,
            lineHeight: 19,
            paddingHorizontal: 12,
            paddingTop: 12,
            paddingBottom: 4,
          }}
        >
          {post.commentary.trim().slice(0, 500)}
        </Text>
      ) : null}
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          paddingHorizontal: 12,
          paddingTop: post.commentary?.trim() ? 6 : 12,
          paddingBottom: 9,
        }}
      >
        <Pressable onPress={openAuthor} hitSlop={5} style={{ marginRight: 9 }}>
          {post.avatarUrl ? (
            <Image
              source={{ uri: post.avatarUrl }}
              style={{
                width: 40,
                height: 40,
                borderRadius: 20,
                backgroundColor: colors.disabledBackground,
              }}
            />
          ) : (
            <View
              style={{
                width: 40,
                height: 40,
                borderRadius: 20,
                alignItems: "center",
                justifyContent: "center",
                backgroundColor: colors.disabledBackground,
              }}
            >
              <Ionicons
                name={
                  post.authorType === "organization"
                    ? "business-outline"
                    : "person-outline"
                }
                size={19}
                color={colors.textSecondary}
              />
            </View>
          )}
        </Pressable>
        <View style={{ flex: 1 }}>
          <Pressable
            onPress={openAuthor}
            style={{ flexDirection: "row", alignItems: "center" }}
          >
            <Text
              numberOfLines={1}
              style={{
                color: colors.textPrimary,
                fontSize: 14,
                fontWeight: "700",
                flexShrink: 1,
              }}
            >
              {post.name}
            </Text>
            {post.verified ? (
              <View
                style={{
                  width: 15,
                  height: 15,
                  borderRadius: 8,
                  marginLeft: 5,
                  alignItems: "center",
                  justifyContent: "center",
                  backgroundColor: colors.primary,
                }}
              >
                <Ionicons name="checkmark" size={9} color="#FFFFFF" />
              </View>
            ) : null}
          </Pressable>
          <Text
            numberOfLines={1}
            style={{
              color: colors.textSecondary,
              fontSize: 11.5,
              marginTop: 2,
            }}
          >
            {post.username
              ? `@${String(post.username).replace(/^@+/, "")}`
              : "1Go"}
            {post.time ? ` · ${post.time}` : ""}
          </Text>
          {post.isReshared ? (
            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                marginTop: 3,
              }}
            >
              <Ionicons
                name="repeat-outline"
                size={12}
                color={colors.textSecondary}
              />
              <Text
                style={{
                  color: colors.textSecondary,
                  fontSize: 10.5,
                  marginLeft: 4,
                  fontWeight: "600",
                }}
              >
                Reshared
              </Text>
            </View>
          ) : null}
          {isSnapshotEdited(post) ? (
            <Text
              style={{
                color: colors.textSecondary,
                fontSize: 10,
                marginTop: 2,
                fontWeight: "700",
              }}
            >
              Edited
            </Text>
          ) : null}
        </View>
      </View>

      {taggedPeople.length || attachedRoom || post.topicName ? (
        <View
          style={{
            flexDirection: "row",
            flexWrap: "wrap",
            alignItems: "center",
            paddingHorizontal: 12,
            paddingBottom: 8,
            columnGap: 9,
            rowGap: 5,
          }}
        >
          {taggedPeople.length ? (
            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                flexWrap: "wrap",
              }}
            >
              <Text style={{ color: colors.textSecondary, fontSize: 11.5 }}>
                with{" "}
              </Text>
              {taggedPeople.slice(0, 3).map((person, index) => (
                <Text
                  key={person.userId || `${person.displayName}-${index}`}
                  onPress={() =>
                    person.userId && onOpenAuthor("person", person.userId)
                  }
                  style={{
                    color: colors.textPrimary,
                    fontSize: 11.5,
                    fontWeight: "700",
                  }}
                >
                  {index > 0 ? ", " : ""}
                  {person.displayName}
                </Text>
              ))}
              {taggedPeople.length > 3 ? (
                <Text style={{ color: colors.textSecondary, fontSize: 11.5 }}>
                  {" "}
                  and {taggedPeople.length - 3} others
                </Text>
              ) : null}
            </View>
          ) : null}
          {attachedRoom ? (
            <Pressable
              onPress={() => onOpenRoom(attachedRoom.id)}
              style={{ flexDirection: "row", alignItems: "center" }}
            >
              <Ionicons
                name="chatbubbles-outline"
                size={12}
                color={colors.primary}
              />
              <Text
                numberOfLines={1}
                style={{ color: colors.primary, fontSize: 11.5, marginLeft: 4 }}
              >
                {attachedRoom.name}
              </Text>
            </Pressable>
          ) : null}
          {post.topicName ? (
            <Pressable onPress={() => onOpenPost(post.id)}>
              <Text
                numberOfLines={1}
                style={{ color: colors.textSecondary, fontSize: 11.5 }}
              >
                {post.topicName}
              </Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}

      {post.text ? (
        <View
          style={{
            paddingHorizontal: 12,
            paddingBottom: mediaItems.length || originalPost ? 9 : 12,
            position: "relative",
          }}
        >
          <Text
            onPress={() => onOpenPost(post.id)}
            onTextLayout={(event) =>
              setPostTextHasMore(
                event.nativeEvent.lines.length >= 6 ||
                  String(post.text || "").length > 300,
              )
            }
            numberOfLines={postTextExpanded ? undefined : 6}
            style={{
              color: colors.textPrimary,
              fontSize: 13.5,
              lineHeight: 20,
            }}
          >
            {post.text}
          </Text>
          {postTextHasMore ? (
            <Pressable
              onPress={() => setPostTextExpanded((value) => !value)}
              hitSlop={6}
            >
              <Text
                style={{
                  color: colors.primary,
                  fontSize: 12,
                  fontWeight: "800",
                  marginTop: 4,
                }}
              >
                {postTextExpanded ? "See less" : "See more"}
              </Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}

      {originalPost ? (
        <View
          style={{
            marginHorizontal: 10,
            marginBottom: 9,
            borderRadius: 11,
            borderWidth: StyleSheet.hairlineWidth,
            borderColor: colors.border,
            backgroundColor: colors.background,
            overflow: "hidden",
          }}
        >
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              paddingHorizontal: 10,
              paddingTop: 10,
              paddingBottom: 7,
            }}
          >
            <Pressable
              onPress={() =>
                onOpenAuthor(originalPost.authorType, originalPost.authorId)
              }
              style={{ marginRight: 8 }}
            >
              {originalPost.avatarUrl ? (
                <Image
                  source={{ uri: originalPost.avatarUrl }}
                  style={{
                    width: 32,
                    height: 32,
                    borderRadius: 16,
                    backgroundColor: colors.disabledBackground,
                  }}
                />
              ) : (
                <View
                  style={{
                    width: 32,
                    height: 32,
                    borderRadius: 16,
                    alignItems: "center",
                    justifyContent: "center",
                    backgroundColor: colors.disabledBackground,
                  }}
                >
                  <Ionicons
                    name={
                      originalPost.authorType === "organization"
                        ? "business-outline"
                        : "person-outline"
                    }
                    size={15}
                    color={colors.textSecondary}
                  />
                </View>
              )}
            </Pressable>
            <View style={{ flex: 1 }}>
              <Pressable
                onPress={() =>
                  onOpenAuthor(originalPost.authorType, originalPost.authorId)
                }
                style={{ flexDirection: "row", alignItems: "center" }}
              >
                <Text
                  numberOfLines={1}
                  style={{
                    color: colors.textPrimary,
                    fontSize: 12,
                    fontWeight: "700",
                    flexShrink: 1,
                  }}
                >
                  {originalPost.name}
                </Text>
                {originalPost.verified ? (
                  <Ionicons
                    name="checkmark-circle"
                    size={13}
                    color={colors.primary}
                    style={{ marginLeft: 4 }}
                  />
                ) : null}
              </Pressable>
              <Text
                numberOfLines={1}
                style={{
                  color: colors.textSecondary,
                  fontSize: 10,
                  marginTop: 1,
                }}
              >
                {originalPost.username
                  ? `@${String(originalPost.username).replace(/^@+/, "")}`
                  : "1Go"}
                {originalPost.time ? ` · ${originalPost.time}` : ""}
              </Text>
              {isSnapshotEdited(originalPost) ? (
                <Text
                  style={{
                    color: colors.textSecondary,
                    fontSize: 9.5,
                    marginTop: 2,
                    fontWeight: "700",
                  }}
                >
                  Edited
                </Text>
              ) : null}
            </View>
          </View>
          {originalPost.taggedPeople?.length ? (
            <View
              style={{
                flexDirection: "row",
                flexWrap: "wrap",
                paddingHorizontal: 10,
                paddingBottom: 6,
              }}
            >
              <Text style={{ color: colors.textSecondary, fontSize: 10.5 }}>
                with{" "}
              </Text>
              {originalPost.taggedPeople.slice(0, 3).map((person, index) => (
                <Text
                  key={person.userId || `${person.displayName}-${index}`}
                  onPress={() =>
                    person.userId && onOpenAuthor("person", person.userId)
                  }
                  style={{
                    color: colors.textPrimary,
                    fontSize: 10.5,
                    fontWeight: "700",
                  }}
                >
                  {index > 0 ? ", " : ""}
                  {person.displayName}
                </Text>
              ))}
              {originalPost.taggedPeople.length > 3 ? (
                <Text style={{ color: colors.textSecondary, fontSize: 10.5 }}>
                  {" "}
                  and {originalPost.taggedPeople.length - 3} others
                </Text>
              ) : null}
            </View>
          ) : null}
          {originalPost.topicName ? (
            <Text
              style={{
                color: colors.textSecondary,
                fontSize: 10.5,
                paddingHorizontal: 10,
                paddingBottom: 6,
              }}
            >
              {originalPost.topicName}
            </Text>
          ) : null}
          {originalPost.text ? (
            <View
              style={{
                paddingHorizontal: 10,
                paddingBottom: originalMediaItems.length ? 7 : 10,
                position: "relative",
              }}
            >
              <Text
                onPress={() => onOpenPost(originalPost.id)}
                onTextLayout={(event) =>
                  setOriginalTextHasMore(
                    event.nativeEvent.lines.length >= 5 ||
                      String(originalPost.text || "").length > 230,
                  )
                }
                numberOfLines={originalTextExpanded ? undefined : 5}
                style={{
                  color: colors.textPrimary,
                  fontSize: 11.5,
                  lineHeight: 16.5,
                }}
              >
                {originalPost.text}
              </Text>
              {originalTextHasMore ? (
                <Pressable
                  onPress={() => setOriginalTextExpanded((value) => !value)}
                  hitSlop={6}
                >
                  <Text
                    style={{
                      color: colors.primary,
                      fontSize: 11,
                      fontWeight: "800",
                      marginTop: 4,
                    }}
                  >
                    {originalTextExpanded ? "See less" : "See more"}
                  </Text>
                </Pressable>
              ) : null}
            </View>
          ) : null}
          {originalMediaItems.length ? (
            <View
              style={{
                flexDirection: "row",
                flexWrap: "wrap",
                justifyContent: "space-between",
                rowGap: 2,
                backgroundColor: colors.surface,
              }}
            >
              {originalMediaItems.slice(0, 4).map((media, index) => {
                const key = String(media.id || `${originalPost.id}-${index}`);
                const uri =
                  mediaUrls[`original:${key}`] || String(media.url || "");
                const mediaType = String(
                  media.mediaType || "image",
                ).toLowerCase();
                const isAudio = mediaType.includes("audio");
                const isVideo = mediaType.includes("video");
                const multi = originalMediaItems.length > 1;
                return (
                  <Pressable
                    key={`original-${key}`}
                    onPress={
                      isAudio
                        ? undefined
                        : () => onOpenPost(originalPost.id, index, isVideo)
                    }
                    style={{
                      width: multi ? "49.7%" : "100%",
                      aspectRatio: multi
                        ? 1
                        : isAudio
                          ? 2.35
                          : isVideo
                            ? 16 / 9
                            : 1.2,
                      minHeight: 70,
                      maxHeight: multi ? 160 : 230,
                      alignItems: "center",
                      justifyContent: "center",
                      overflow: "hidden",
                      backgroundColor: isAudio ? colors.surface : "#17191E",
                    }}
                  >
                    {isAudio ? (
                      uri ? (
                        <View style={{ width: "100%", padding: 5 }}>
                          <AudioMessageBubble
                            uri={uri}
                            isOwn={false}
                            colors={colors}
                            duration={
                              media.durationMs
                                ? Math.round(media.durationMs / 1000)
                                : undefined
                            }
                          />
                        </View>
                      ) : (
                        <Ionicons
                          name="mic-circle-outline"
                          size={30}
                          color={colors.primary}
                        />
                      )
                    ) : isVideo ? (
                      <View
                        style={{
                          width: "100%",
                          height: "100%",
                          alignItems: "center",
                          justifyContent: "center",
                          backgroundColor: "#101828",
                        }}
                      >
                        <Ionicons
                          name="play-circle"
                          size={40}
                          color="#FFFFFF"
                        />
                        <Text style={{ color: "#FFFFFF", fontSize: 10 }}>
                          Open video
                        </Text>
                      </View>
                    ) : uri ? (
                      <Image
                        source={{ uri }}
                        style={{ width: "100%", height: "100%" }}
                        resizeMode={multi ? "cover" : "contain"}
                        fadeDuration={0}
                      />
                    ) : (
                      <ActivityIndicator size="small" color="#FFFFFF" />
                    )}
                    {index === 3 && originalMediaItems.length > 4 ? (
                      <View
                        style={{
                          position: "absolute",
                          top: 0,
                          right: 0,
                          bottom: 0,
                          left: 0,
                          alignItems: "center",
                          justifyContent: "center",
                          backgroundColor: "rgba(0,0,0,0.55)",
                        }}
                      >
                        <Text
                          style={{
                            color: "#FFFFFF",
                            fontSize: 19,
                            fontWeight: "800",
                          }}
                        >
                          +{originalMediaItems.length - 4}
                        </Text>
                      </View>
                    ) : null}
                  </Pressable>
                );
              })}
            </View>
          ) : null}
          {originalPost.room ? (
            <View style={{ paddingHorizontal: 10, paddingVertical: 8 }}>
              <Pressable
                onPress={() => onOpenRoom(originalPost.room!.id)}
                style={{ flexDirection: "row", alignItems: "center" }}
              >
                <Ionicons
                  name="chatbubbles-outline"
                  size={13}
                  color={colors.primary}
                />
                <Text
                  numberOfLines={1}
                  style={{
                    color: colors.primary,
                    fontSize: 10.5,
                    fontWeight: "600",
                    marginLeft: 5,
                    flex: 1,
                  }}
                >
                  {originalPost.room.name}
                </Text>
              </Pressable>
              <Pressable
                disabled={viewerRoomMembership[originalPost.room.id] == null}
                onPress={() => onOpenRoom(originalPost.room!.id)}
                style={{
                  alignItems: "center",
                  justifyContent: "center",
                  marginTop: 7,
                  paddingVertical: 7,
                  borderRadius: 8,
                  backgroundColor: colors.primary,
                  opacity:
                    viewerRoomMembership[originalPost.room.id] == null
                      ? 0.65
                      : 1,
                }}
              >
                <Text
                  style={{
                    color: "#FFFFFF",
                    fontSize: 10.5,
                    fontWeight: "700",
                  }}
                >
                  {roomActionLabel(originalPost.room.id)}
                </Text>
              </Pressable>
            </View>
          ) : null}
          <Pressable
            onPress={() => onOpenPost(originalPost.id)}
            style={{
              paddingHorizontal: 10,
              paddingVertical: 7,
              borderTopWidth: StyleSheet.hairlineWidth,
              borderTopColor: colors.divider,
            }}
          >
            <Text
              style={{
                color: colors.primary,
                fontSize: 10.5,
                fontWeight: "700",
              }}
            >
              Open original post
            </Text>
          </Pressable>
        </View>
      ) : null}

      {visibleMedia.length ? (
        <View
          style={{
            flexDirection: "row",
            flexWrap: "wrap",
            justifyContent: "space-between",
            rowGap: 2,
            backgroundColor: colors.background,
          }}
        >
          {visibleMedia.map((media, index) => {
            const key = String(media.id || `${post.id}-${index}`);
            const uri = mediaUrls[`main:${key}`] || String(media.url || "");
            const mediaType = String(media.mediaType || "image").toLowerCase();
            const isAudio = mediaType.includes("audio");
            const isVideo = mediaType.includes("video");
            const multi = mediaItems.length > 1;
            return (
              <Pressable
                key={key}
                onPress={
                  isAudio
                    ? undefined
                    : () => onOpenPost(post.id, index, isVideo)
                }
                style={{
                  width: multi ? "49.7%" : "100%",
                  aspectRatio: multi
                    ? 1
                    : isAudio
                      ? 2.35
                      : isVideo
                        ? 16 / 9
                        : 1.2,
                  minHeight: 84,
                  maxHeight: multi ? 220 : 340,
                  alignItems: "center",
                  justifyContent: "center",
                  overflow: "hidden",
                  backgroundColor: isAudio ? colors.surface : "#17191E",
                  borderColor: isAudio ? colors.border : "transparent",
                  borderWidth: isAudio ? StyleSheet.hairlineWidth : 0,
                }}
              >
                {isAudio ? (
                  uri ? (
                    <View
                      pointerEvents="box-none"
                      style={{ width: "100%", padding: 7 }}
                    >
                      <AudioMessageBubble
                        uri={uri}
                        isOwn={false}
                        colors={colors}
                        duration={
                          media.durationMs
                            ? Math.round(media.durationMs / 1000)
                            : undefined
                        }
                      />
                    </View>
                  ) : (
                    <Ionicons
                      name="mic-circle-outline"
                      size={38}
                      color={colors.primary}
                    />
                  )
                ) : isVideo ? (
                  <View
                    style={{
                      alignItems: "center",
                      justifyContent: "center",
                      width: "100%",
                      height: "100%",
                      backgroundColor: "#101828",
                    }}
                  >
                    <Ionicons name="play-circle" size={48} color="#FFFFFF" />
                    <Text
                      style={{ color: "#FFFFFF", fontSize: 11, marginTop: 4 }}
                    >
                      Open video
                    </Text>
                  </View>
                ) : uri ? (
                  <Image
                    source={{ uri }}
                    style={{ width: "100%", height: "100%" }}
                    resizeMode={multi ? "cover" : "contain"}
                    fadeDuration={0}
                  />
                ) : (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                )}
                {index === 3 && mediaItems.length > 4 ? (
                  <View
                    style={{
                      position: "absolute",
                      top: 0,
                      right: 0,
                      bottom: 0,
                      left: 0,
                      alignItems: "center",
                      justifyContent: "center",
                      backgroundColor: "rgba(0,0,0,0.55)",
                    }}
                  >
                    <Text
                      style={{
                        color: "#FFFFFF",
                        fontSize: 22,
                        fontWeight: "800",
                      }}
                    >
                      +{mediaItems.length - 4}
                    </Text>
                  </View>
                ) : null}
              </Pressable>
            );
          })}
        </View>
      ) : null}

      {attachedRoom ? (
        <View style={{ paddingHorizontal: 12, paddingTop: 9 }}>
          <Pressable
            onPress={() => onOpenRoom(attachedRoom.id)}
            style={{ flexDirection: "row", alignItems: "center" }}
          >
            {attachedRoom.imageUrl ? (
              <Image
                source={{ uri: attachedRoom.imageUrl }}
                style={{
                  width: 34,
                  height: 34,
                  borderRadius: 8,
                  backgroundColor: colors.disabledBackground,
                }}
              />
            ) : (
              <View
                style={{
                  width: 34,
                  height: 34,
                  borderRadius: 8,
                  alignItems: "center",
                  justifyContent: "center",
                  backgroundColor: colors.disabledBackground,
                }}
              >
                <Ionicons
                  name="chatbubbles-outline"
                  size={17}
                  color={colors.primary}
                />
              </View>
            )}
            <View style={{ flex: 1, marginLeft: 8 }}>
              <Text
                numberOfLines={1}
                style={{
                  color: colors.textPrimary,
                  fontSize: 12,
                  fontWeight: "700",
                }}
              >
                {attachedRoom.name}
              </Text>
              <Text
                numberOfLines={2}
                style={{
                  color: colors.textSecondary,
                  fontSize: 10.5,
                  marginTop: 2,
                }}
              >
                {attachedRoom.description ||
                  `${Number(attachedRoom.people || 0).toLocaleString()} members · Attached room`}
              </Text>
            </View>
            <Ionicons
              name="chevron-forward"
              size={15}
              color={colors.textSecondary}
            />
          </Pressable>
          <Pressable
            disabled={viewerRoomMembership[attachedRoom.id] == null}
            onPress={() => onOpenRoom(attachedRoom.id)}
            style={{
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "center",
              marginTop: 9,
              marginBottom: 10,
              paddingVertical: 9,
              borderRadius: 9,
              backgroundColor: colors.primary,
              opacity: viewerRoomMembership[attachedRoom.id] == null ? 0.65 : 1,
            }}
          >
            <Ionicons name="chatbubbles-outline" size={16} color="#FFFFFF" />
            <Text
              style={{
                color: "#FFFFFF",
                fontSize: 12,
                fontWeight: "700",
                marginLeft: 6,
              }}
            >
              {roomActionLabel(attachedRoom.id)}
            </Text>
          </Pressable>
        </View>
      ) : null}

      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          paddingHorizontal: 12,
          paddingVertical: 9,
          borderTopWidth: StyleSheet.hairlineWidth,
          borderTopColor: colors.divider,
        }}
      >
        <Pressable
          onPress={() => onOpenPost(post.id)}
          style={{ flexDirection: "row", alignItems: "center" }}
        >
          <Ionicons
            name={post.likedByMe ? "heart" : "heart-outline"}
            size={17}
            color={post.likedByMe ? colors.primary : colors.textSecondary}
          />
          <Text
            style={{
              color: colors.textSecondary,
              fontSize: 10.5,
              marginLeft: 4,
            }}
          >
            {Number(post.likes || 0).toLocaleString()}
          </Text>
        </Pressable>
        <Pressable
          onPress={() => onOpenPost(post.id)}
          style={{ flexDirection: "row", alignItems: "center" }}
        >
          <Ionicons
            name="chatbubble-outline"
            size={16}
            color={colors.textSecondary}
          />
          <Text
            style={{
              color: colors.textSecondary,
              fontSize: 10.5,
              marginLeft: 4,
            }}
          >
            {Number(post.comments || 0).toLocaleString()}
          </Text>
        </Pressable>
        <Pressable
          onPress={() => onOpenPost(post.id)}
          style={{ flexDirection: "row", alignItems: "center" }}
        >
          <Ionicons
            name="share-social-outline"
            size={16}
            color={colors.textSecondary}
          />
          <Text
            style={{
              color: colors.textSecondary,
              fontSize: 10.5,
              marginLeft: 4,
            }}
          >
            {Number(post.shares || 0).toLocaleString()}
          </Text>
        </Pressable>
        <View style={{ flexDirection: "row", alignItems: "center" }}>
          <Ionicons name="eye-outline" size={15} color={colors.textSecondary} />
          <Text
            style={{
              color: colors.textSecondary,
              fontSize: 10.5,
              marginLeft: 4,
            }}
          >
            {Number(post.viewCount || 0).toLocaleString()}
          </Text>
        </View>
      </View>
      <Pressable
        onPress={() => onOpenPost(post.id)}
        style={{
          paddingHorizontal: 12,
          paddingVertical: 8,
          borderTopWidth: StyleSheet.hairlineWidth,
          borderTopColor: colors.divider,
        }}
      >
        <Text
          style={{ color: colors.primary, fontSize: 11.5, fontWeight: "700" }}
        >
          View full post and open interactions
        </Text>
      </Pressable>
    </View>
  );
}

type RoomTimelineItem =
  | { kind: "unread"; key: string; timestamp: number }
  | { kind: "message"; key: string; timestamp: number; message: ChatMessage }
  | {
      kind: "mediaGroup";
      key: string;
      timestamp: number;
      messages: ChatMessage[];
    }
  | { kind: "poll"; key: string; timestamp: number; poll: RoomPollData }
  | { kind: "event"; key: string; timestamp: number; event: RoomEventData };

type MentionMember = {
  userId: string;
  name: string;
  username: string;
  avatar: string | null;
};

type RoomScreenCacheEntry = {
  userId: string;
  room: RoomData;
  roomName: string;
  roomDescription: string;
  participantCount: number;
  isMember: boolean;
  joinRequestStatus?: "pending" | "rejected" | null;
  imageUrl: string | null;
  messages: ChatMessage[];
  savedAt: number;
};

const roomScreenCache = new Map<string, RoomScreenCacheEntry>();
const roomScrollPositionCache = new Map<
  string,
  { offsetY: number; wasAtLatest: boolean }
>();
const roomScrollPositionCacheKey = (userId: string, roomId: string) =>
  `${userId}:${roomId}`;
type RoomScrollPositionPreference = {
  offsetY?: number;
  wasAtLatest: boolean;
  distanceFromBottom?: number;
  savedAt?: number;
};
// This is the durable key in the account's encrypted SQLite
// offline_local_preferences table, matching Private Chat's
// `private_chat_scroll:${chatId}` preference.
const roomScrollPreferenceKey = (roomId: string) =>
  `room_chat_scroll:${roomId}`;
// Retained only to migrate values written by older Room Chat versions.
const ROOM_SCROLL_POSITION_KEY_PREFIX = "1go:room-chat-scroll-position:v1:";
const ROOM_VIEW_ONCE_AUDIT_KEY_PREFIX = "1go:room-view-once-audit:v1:";
const ROOM_DELIVERY_RETRY_GRACE_MS = 24 * 60 * 60 * 1000;
const legacyRoomScrollPositionKey = (userId: string, roomId: string) =>
  `${ROOM_SCROLL_POSITION_KEY_PREFIX}${userId}:${roomId}`;
const roomViewOnceAuditKey = (userId: string, roomId: string) =>
  `${ROOM_VIEW_ONCE_AUDIT_KEY_PREFIX}${userId}:${roomId}`;

let activeRoomScrollOwnerId: string | null = null;
void supabase.auth.onAuthStateChange((event, session) => {
  const nextUserId = session?.user?.id ?? null;
  if (
    event === "SIGNED_OUT" ||
    (activeRoomScrollOwnerId &&
      nextUserId &&
      nextUserId !== activeRoomScrollOwnerId)
  ) {
    // A sign-out starts a fresh local chat session. Another account must not
    // inherit the previous account's room position or warm room cache.
    roomScreenCache.clear();
    roomScrollPositionCache.clear();
    void AsyncStorage.getAllKeys()
      .then((keys) =>
        AsyncStorage.multiRemove(
          keys.filter((key) => key.startsWith(ROOM_SCROLL_POSITION_KEY_PREFIX)),
        ),
      )
      .catch((error) =>
        console.warn(
          "[1Go Room Chat] Saved room positions could not be cleared:",
          error,
        ),
      );
  }
  activeRoomScrollOwnerId = nextUserId;
});

function isRoomNetworkFailure(error: unknown): boolean {
  const message = String((error as any)?.message || error || "");
  return /network request failed|fetch failed|offline|timed? out|connection lost|failed to fetch/i.test(
    message,
  );
}

const ROOM_MEDIA_CACHE_PREFIX = "1go:room-media-cache:v1:"; // Read-only legacy migration key.

function formatRoomMediaSize(value: unknown): string {
  const bytes = Number(value);
  if (!Number.isFinite(bytes) || bytes <= 0) return "Size unavailable";
  const compact = (amount: number) =>
    Number.isInteger(Math.round(amount * 10) / 10)
      ? String(Math.round(amount * 10) / 10)
      : (Math.round(amount * 10) / 10).toFixed(1);
  if (bytes >= 1024 * 1024) return `${compact(bytes / (1024 * 1024))} MB`;
  if (bytes >= 1024) return `${compact(bytes / 1024)} KB`;
  return `${Math.max(1, Math.round(bytes))} B`;
}

function isRoomMediaLocalUri(uri: string | null | undefined): uri is string {
  return Boolean(
    uri && (/^file:\/\//i.test(uri) || /^content:\/\//i.test(uri)),
  );
}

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
  next[matchIndex] = incoming.deletedAt
    ? {
        ...previous,
        ...incoming,
        mediaPath: null,
        mediaUrl: null,
        imageWidth: undefined,
        imageHeight: undefined,
        replyTo: null,
        replyToId: null,
        attachmentKind: null,
        attachmentMetadata: null,
        viewOnce: false,
        isPinned: false,
        isOptimistic: false,
      }
    : {
        ...previous,
        ...incoming,
        mediaUrl: incoming.mediaUrl || previous.mediaUrl,
        imageWidth: incoming.imageWidth || previous.imageWidth,
        imageHeight: incoming.imageHeight || previous.imageHeight,
        replyTo: incoming.replyTo || previous.replyTo || null,
        isOptimistic: incoming.isOptimistic ? previous.isOptimistic : false,
        deliveryStatus: incoming.isOptimistic
          ? incoming.deliveryStatus || previous.deliveryStatus
          : "sent",
        deliveryError: incoming.isOptimistic
          ? (incoming.deliveryError ?? previous.deliveryError ?? null)
          : null,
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
const MAX_LOCAL_RESTORE_MESSAGES = 1000;
const OLDER_ROOM_HISTORY_PAGE_SIZE = 50;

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
    editedAt?: string | null;
    isAnonymous?: boolean;
    forwardedFrom?: Record<string, any> | null;
    replyToSnapshot?: RoomReplySnapshot | null;
  },
): string {
  const replyToId = options?.replyToId || null;
  const replySnapshotSource = options?.replyToSnapshot;
  const replyToSnapshot =
    replySnapshotSource && !replySnapshotSource.viewOnce
      ? {
          id: replySnapshotSource.id,
          senderName: replySnapshotSource.senderName,
          messageBody: replySnapshotSource.messageBody,
          messageType: replySnapshotSource.messageType,
          // Keep remote preview URLs for immediate fallback, but never serialize
          // device-local file/content URIs into a room message sent to others.
          thumbnailUrl:
            typeof replySnapshotSource.thumbnailUrl === "string" &&
            /^https?:\/\//i.test(replySnapshotSource.thumbnailUrl)
              ? replySnapshotSource.thumbnailUrl
              : null,
          // Durable media object paths are safe to re-sign after reopening.
          // Native file URIs remain local-only in the SQLite message snapshot.
          mediaPath:
            typeof replySnapshotSource.mediaPath === "string" &&
            !/^[a-z][a-z0-9+.-]*:/i.test(replySnapshotSource.mediaPath)
              ? replySnapshotSource.mediaPath
              : null,
          thumbnailPath:
            typeof replySnapshotSource.thumbnailPath === "string" &&
            !/^[a-z][a-z0-9+.-]*:/i.test(replySnapshotSource.thumbnailPath)
              ? replySnapshotSource.thumbnailPath
              : null,
          viewOnce: false,
          attachmentKind: replySnapshotSource.attachmentKind ?? null,
        }
      : null;
  const mentions = options?.mentions || [];
  const editedAt = options?.editedAt || null;
  const isAnonymous = Boolean(options?.isAnonymous);
  const forwardedFrom = options?.forwardedFrom || null;

  if (
    !replyToId &&
    !replyToSnapshot &&
    !mentions.length &&
    !editedAt &&
    !isAnonymous &&
    !forwardedFrom
  ) {
    return body;
  }

  const metadata = encodeURIComponent(
    JSON.stringify({
      replyToId,
      replyToSnapshot,
      mentions,
      editedAt,
      isAnonymous,
      forwardedFrom,
    }),
  );

  return `${MESSAGE_META_MARKER}${metadata}${MESSAGE_META_SEPARATOR}${body}`;
}

function decodeMessageBody(value: string | null): {
  body: string | null;
  replyToId: string | null;
  replyToSnapshot: RoomReplySnapshot | null;
  mentions: {
    userId: string;
    username: string;
    name: string;
  }[];
  editedAt: string | null;
  isAnonymous: boolean;
  forwardedFrom: Record<string, any> | null;
} {
  if (typeof value !== "string") {
    return {
      body: null,
      replyToId: null,
      replyToSnapshot: null,
      mentions: [],
      editedAt: null,
      isAnonymous: false,
      forwardedFrom: null,
    };
  }

  if (!value.startsWith(MESSAGE_META_MARKER)) {
    return {
      body: value,
      replyToId: null,
      replyToSnapshot: null,
      mentions: [],
      editedAt: null,
      isAnonymous: false,
      forwardedFrom: null,
    };
  }

  const separatorIndex = value.indexOf(
    MESSAGE_META_SEPARATOR,
    MESSAGE_META_MARKER.length,
  );

  if (separatorIndex < 0) {
    return {
      body: value,
      replyToId: null,
      replyToSnapshot: null,
      mentions: [],
      editedAt: null,
      isAnonymous: false,
      forwardedFrom: null,
    };
  }

  try {
    const encoded = value.slice(MESSAGE_META_MARKER.length, separatorIndex);
    const body = value.slice(separatorIndex + MESSAGE_META_SEPARATOR.length);
    const metadata = JSON.parse(decodeURIComponent(encoded));

    return {
      body,
      replyToId:
        typeof metadata?.replyToId === "string" ? metadata.replyToId : null,
      replyToSnapshot:
        metadata?.replyToSnapshot &&
        typeof metadata.replyToSnapshot === "object" &&
        typeof metadata.replyToSnapshot.id === "string"
          ? (metadata.replyToSnapshot as RoomReplySnapshot)
          : null,
      mentions: Array.isArray(metadata?.mentions) ? metadata.mentions : [],
      editedAt:
        typeof metadata?.editedAt === "string" ? metadata.editedAt : null,
      isAnonymous: Boolean(metadata?.isAnonymous),
      forwardedFrom:
        metadata?.forwardedFrom && typeof metadata.forwardedFrom === "object"
          ? metadata.forwardedFrom
          : null,
    };
  } catch {
    return {
      body: value,
      replyToId: null,
      replyToSnapshot: null,
      mentions: [],
      editedAt: null,
      isAnonymous: false,
      forwardedFrom: null,
    };
  }
}

function getRoomMediaGroupId(message: ChatMessage): string | null {
  if (
    message.viewOnce ||
    message.deletedAt ||
    message.messageType === "admin_deleted" ||
    message.messageType === "deleted"
  )
    return null;
  if (message.messageType !== "image" && message.messageType !== "video")
    return null;
  const value = message.attachmentMetadata?.mediaGroupId;
  return typeof value === "string" && value.trim() ? value.trim() : null;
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
  const [messageResult, roomResult, participantResult] = await Promise.all([
    supabase
      .from("room_messages")
      .select("sender_id,created_at")
      .eq("room_id", roomId)
      .gte("created_at", fiveMinuteCutoff)
      .is("deleted_at", null)
      .order("created_at", { ascending: false })
      .limit(500),
    supabase
      .from("rooms")
      .select("id,max_participants")
      .eq("id", roomId)
      .maybeSingle(),
    (supabase as any).rpc("get_room_participant_count", { p_room_id: roomId }),
  ]);

  if (messageResult.error) {
    console.warn(
      "[1Go Room Chat] Live activity check failed:",
      messageResult.error.message,
    );
    return false;
  }
  if (roomResult.error || participantResult.error || !roomResult.data) {
    console.warn(
      "[1Go Room Chat] Live capacity could not be verified:",
      roomResult.error?.message ||
        participantResult.error?.message ||
        "Room unavailable.",
    );
    return false;
  }

  const maxParticipants = Number(roomResult.data.max_participants || 0);
  const participantCount = Number(participantResult.data);
  if (
    maxParticipants > 0 &&
    (!Number.isFinite(participantCount) || participantCount >= maxParticipants)
  ) {
    return false;
  }

  const timestamps: number[] = [];
  const senders = new Set<string>();
  for (const row of messageResult.data ?? []) {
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
  numberOfLines,
  onTextLayout,
}: {
  text: string;
  mentions?: { userId: string; username: string; name: string }[];
  style?: any;
  mentionColor: string;
  numberOfLines?: number;
  onTextLayout?: (event: any) => void;
}) {
  const known = new Map(
    (mentions || []).map((mention) => [
      mention.username.toLowerCase(),
      mention,
    ]),
  );

  const parts = text.split(/(@[A-Za-z0-9._-]+)/g);

  return (
    <Text
      style={style}
      numberOfLines={numberOfLines}
      onTextLayout={onTextLayout}
    >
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
  onExpand,
  onLongPress,
}: {
  uri: string;
  isOwn: boolean;
  colors: ThemeColors;
  width: number;
  onExpand?: (currentTime: number, wasPlaying: boolean) => void;
  onLongPress?: () => void;
}) {
  const player = useVideoPlayer(uri);
  const [isPlaying, setIsPlaying] = useState(Boolean((player as any).playing));

  useEffect(() => {
    const subscription = (player as any).addListener?.(
      "playingChange",
      (event: any) => {
        setIsPlaying(Boolean(event?.isPlaying));
      },
    );
    return () => subscription?.remove?.();
  }, [player]);

  const togglePlayback = useCallback(() => {
    if ((player as any).playing) {
      player.pause();
      setIsPlaying(false);
    } else {
      player.play();
      setIsPlaying(true);
    }
  }, [player]);

  const expand = useCallback(() => {
    const currentTime = Math.max(0, Number((player as any).currentTime || 0));
    const wasPlaying = Boolean((player as any).playing);
    player.pause();
    setIsPlaying(false);
    onExpand?.(currentTime, wasPlaying);
  }, [onExpand, player]);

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
        nativeControls
        surfaceType="textureView"
      />
      {/* Receive long presses on the video canvas without covering the native seek row. */}
      <Pressable
        onPress={togglePlayback}
        onLongPress={() => onLongPress?.()}
        delayLongPress={430}
        style={{
          position: "absolute",
          top: 0,
          left: 0,
          right: 0,
          bottom: 44,
          zIndex: 2,
          alignItems: "center",
          justifyContent: "center",
        }}
        accessibilityRole="button"
        accessibilityLabel={
          isPlaying
            ? "Pause video or hold for message actions"
            : "Play video or hold for message actions"
        }
      >
        {!isPlaying ? (
          <View
            style={{
              width: 54,
              height: 54,
              borderRadius: 27,
              backgroundColor: "rgba(0,0,0,.62)",
              alignItems: "center",
              justifyContent: "center",
              borderWidth: 1,
              borderColor: "rgba(255,255,255,.45)",
            }}
          >
            <Ionicons
              name="play"
              size={27}
              color="#FFFFFF"
              style={{ marginLeft: 3 }}
            />
          </View>
        ) : null}
      </Pressable>
      {onExpand ? (
        <Pressable
          onPress={expand}
          style={{
            position: "absolute",
            top: 8,
            right: 8,
            zIndex: 4,
            elevation: 4,
            width: 34,
            height: 34,
            borderRadius: 17,
            backgroundColor: "rgba(0,0,0,.72)",
            alignItems: "center",
            justifyContent: "center",
          }}
          accessibilityRole="button"
          accessibilityLabel="Open video full screen"
        >
          <Ionicons name="expand-outline" size={18} color="#FFFFFF" />
        </Pressable>
      ) : null}
    </View>
  );
}

function FullScreenRoomVideo({
  uri,
  startAtSeconds = 0,
  autoPlay = false,
}: {
  uri: string;
  startAtSeconds?: number;
  autoPlay?: boolean;
}) {
  const player = useVideoPlayer(uri);
  useEffect(() => {
    let didRestorePlayback = false;
    const restorePlayback = () => {
      if (didRestorePlayback) return;
      didRestorePlayback = true;
      if (startAtSeconds > 0) {
        try {
          (player as any).currentTime = startAtSeconds;
        } catch {
          /* Player may not be seekable yet. */
        }
      }
      if (autoPlay) player.play();
    };
    const subscription = (player as any).addListener?.(
      "statusChange",
      (event: any) => {
        if (event?.status === "readyToPlay") restorePlayback();
      },
    );
    if ((player as any).status === "readyToPlay") restorePlayback();
    return () => subscription?.remove?.();
  }, [autoPlay, player, startAtSeconds]);
  return (
    <VideoView
      player={player}
      style={{ width: "100%", height: "100%", backgroundColor: "#000000" }}
      contentFit="contain"
      nativeControls
      surfaceType="textureView"
    />
  );
}

function AudioMessageBubble({
  uri,
  isOwn,
  colors,
  duration,
  onPlaybackStart,
}: {
  uri: string;
  isOwn: boolean;
  colors: ThemeColors;
  duration?: number;
  onPlaybackStart?: () => void;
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
  const waveformBars = useMemo(
    () =>
      Array.from({ length: 38 }, (_, index) => {
        const seed = `${uri}:${index}`;
        let hash = 0;
        for (let i = 0; i < seed.length; i += 1)
          hash = (hash * 31 + seed.charCodeAt(i)) | 0;
        const wave = Math.abs(
          Math.sin(index * 0.71 + (hash & 31)) *
            Math.cos(index * 0.19 + ((hash >>> 4) & 15)),
        );
        return 5 + Math.round(wave * 16);
      }),
    [uri],
  );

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
      onPlaybackStart?.();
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
            style={{
              height: 26,
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              width: "100%",
            }}
          >
            {waveformBars.map((height, index) => (
              <View
                key={`${index}-${height}`}
                style={{
                  width: 3,
                  height,
                  borderRadius: 3,
                  backgroundColor:
                    index / waveformBars.length <= progress
                      ? isOwn
                        ? "#FFFFFF"
                        : colors.primary
                      : isOwn
                        ? "rgba(255,255,255,.38)"
                        : colors.disabledBackground,
                }}
              />
            ))}
          </View>
        </View>
      </View>
    </View>
  );
}

function buildRoomReactionState(rows: any[], currentUserId: string | null) {
  // Collapse any legacy multi-reaction rows to the last stored reaction per user/message.
  const oneReactionPerUser = new Map<string, any>();
  for (const row of rows || []) {
    const messageId = String(row.message_id || "");
    const userId = String(row.user_id || "");
    if (!messageId || !userId || !row.reaction) continue;
    oneReactionPerUser.set(`${messageId}:${userId}`, row);
  }

  const summary: Record<string, Record<string, number>> = {};
  const mine: Record<string, string[]> = {};
  for (const row of oneReactionPerUser.values()) {
    const messageId = String(row.message_id);
    const emoji = String(row.reaction);
    const userId = String(row.user_id);
    summary[messageId] ??= {};
    summary[messageId][emoji] = (summary[messageId][emoji] || 0) + 1;
    if (userId === currentUserId) mine[messageId] = [emoji];
  }

  const summaryForUi: Record<string, string[]> = {};
  Object.entries(summary).forEach(([messageId, counts]) => {
    summaryForUi[messageId] = Object.entries(counts).map(([emoji, count]) =>
      count > 1 ? `${emoji} ${count}` : emoji,
    );
  });
  return { summaryForUi, mine };
}

/* -------------------------------------------------------------------------- */
/* Message bubble                                                             */
/* -------------------------------------------------------------------------- */

const RoomSharedRoomCard = memo(function RoomSharedRoomCard({
  room,
  colors,
  onOpen,
}: {
  room: SharedRoomSnapshot;
  colors: ThemeColors;
  onOpen: (roomId: string) => void;
}) {
  const [membershipState, setMembershipState] = useState<
    "checking" | "member" | "not_member" | "pending"
  >("checking");
  const [actionBusy, setActionBusy] = useState(false);

  const checkMembership = useCallback(async () => {
    const { data: authData, error: authError } = await supabase.auth.getUser();
    if (authError) throw authError;
    const userId = authData.user?.id;
    if (!userId) return "not_member" as const;

    const [memberResult, roomResult] = await Promise.all([
      supabase
        .from("room_members")
        .select("status,left_at")
        .eq("room_id", room.id)
        .eq("user_id", userId)
        .maybeSingle(),
      supabase
        .from("rooms")
        .select("creator_id")
        .eq("id", room.id)
        .maybeSingle(),
    ]);
    if (memberResult.error) throw memberResult.error;
    if (roomResult.error) throw roomResult.error;

    const member = memberResult.data as any;
    const memberStatus = String(member?.status || "").toLowerCase();
    const activeMembership = Boolean(
      member &&
      !member.left_at &&
      (member.status == null || ["active", "muted"].includes(memberStatus)),
    );
    const isCreator =
      String((roomResult.data as any)?.creator_id || "") === userId;
    if (activeMembership || isCreator) return "member" as const;

    const { data: request, error: requestError } = await (supabase as any)
      .from("room_join_requests")
      .select("status")
      .eq("room_id", room.id)
      .eq("user_id", userId)
      .order("requested_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (requestError) throw requestError;
    return String(request?.status || "").toLowerCase() === "pending"
      ? ("pending" as const)
      : ("not_member" as const);
  }, [room.id]);

  useFocusEffect(
    useCallback(() => {
      let active = true;
      setMembershipState("checking");
      void checkMembership()
        .then((state) => {
          if (active) setMembershipState(state);
        })
        .catch((error) => {
          console.warn(
            "[1Go Room Chat] Shared-room membership check failed:",
            error,
          );
          if (active) setMembershipState("not_member");
        });
      return () => {
        active = false;
      };
    }, [checkMembership]),
  );

  const handleRoomAction = useCallback(async () => {
    if (actionBusy || membershipState === "checking") return;
    setActionBusy(true);
    try {
      // Recheck on tap so a membership approval or removal that happened
      // while this conversation was open cannot leave the CTA stale.
      const currentState = await checkMembership();
      setMembershipState(currentState);
      if (currentState === "member") {
        onOpen(room.id);
        return;
      }
      if (currentState === "pending") {
        Alert.alert(
          "Request pending",
          "Your request is waiting for a room admin to review it.",
        );
        return;
      }

      const { data: authData, error: authError } =
        await supabase.auth.getUser();
      if (authError) throw authError;
      const userId = authData.user?.id;
      if (!userId) throw new Error("Sign in to join this room.");

      const { data, error } = await (supabase as any).rpc("request_room_join", {
        p_room_id: room.id,
      });
      if (error) throw error;

      const outcome = String(data || "").toLowerCase();
      if (outcome === "request_pending") {
        setMembershipState("pending");
        Alert.alert(
          "Request sent",
          "Your request has been sent to the room admins. You can join once it is approved.",
        );
        return;
      }
      if (outcome === "already_member") {
        setMembershipState("member");
        onOpen(room.id);
        return;
      }
      if (outcome !== "joined") {
        throw new Error(
          "The room did not confirm your join. Please try again.",
        );
      }

      // The database emits the join announcement from the successful
      // room_members activation trigger. Do not create a second client row.
      setMembershipState("member");
      onOpen(room.id);
    } catch (error: any) {
      Alert.alert("Could not join room", error?.message || "Please try again.");
    } finally {
      setActionBusy(false);
    }
  }, [actionBusy, checkMembership, membershipState, onOpen, room.id]);

  const actionLabel = actionBusy
    ? "Joining…"
    : membershipState === "checking"
      ? "Checking…"
      : membershipState === "member"
        ? "Open"
        : membershipState === "pending"
          ? "Request Pending"
          : "Join";

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${actionLabel} ${room.name}`}
      disabled={actionBusy || membershipState === "checking"}
      onPress={() => void handleRoomAction()}
      style={{
        width: 270,
        borderRadius: 14,
        overflow: "hidden",
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: colors.border,
        backgroundColor: colors.surface,
      }}
    >
      {room.imageUrl ? (
        <Image
          source={{ uri: room.imageUrl, cache: "force-cache" }}
          style={{ width: "100%", height: 112 }}
          resizeMode="cover"
        />
      ) : (
        <View
          style={{
            height: 82,
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: colors.disabledBackground,
          }}
        >
          <Ionicons
            name="people-outline"
            size={30}
            color={colors.textSecondary}
          />
        </View>
      )}
      <View style={{ padding: 11, gap: 5 }}>
        <Text
          numberOfLines={1}
          style={{
            color: colors.textPrimary,
            fontSize: 13.5,
            fontWeight: "800",
          }}
        >
          {room.name}
        </Text>
        <Text
          numberOfLines={2}
          style={{
            color: colors.textSecondary,
            fontSize: 11.5,
            lineHeight: 16,
          }}
        >
          {room.description?.trim() || "Room"}
        </Text>
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            marginTop: 5,
          }}
        >
          <Text style={{ color: colors.textSecondary, fontSize: 10.5 }}>
            {Number(room.people || 0).toLocaleString()}{" "}
            {Number(room.people || 0) === 1 ? "member" : "members"}
          </Text>
          <View
            style={{
              paddingHorizontal: 13,
              paddingVertical: 7,
              borderRadius: 8,
              backgroundColor: colors.primary,
              opacity: membershipState === "checking" || actionBusy ? 0.65 : 1,
            }}
          >
            <Text style={{ color: "#FFFFFF", fontSize: 11, fontWeight: "800" }}>
              {actionLabel}
            </Text>
          </View>
        </View>
      </View>
    </Pressable>
  );
});

const RoomMediaAlbumGrid = memo(function RoomMediaAlbumGrid({
  items,
  isOwn,
  width,
  previewUrls,
  downloadedMediaUris,
  colors,
  onOpen,
  onLongPress,
}: {
  items: ChatMessage[];
  isOwn: boolean;
  width: number;
  previewUrls: Record<string, string>;
  downloadedMediaUris: Record<string, string>;
  colors: ThemeColors;
  onOpen: (items: ChatMessage[], index: number) => void;
  onLongPress: (message: ChatMessage) => void;
}) {
  const count = items.length;
  const tileWidth = (width - 3) / 2;
  const tileHeight = count === 2 ? 148 : 116;
  return (
    <View
      style={{
        width,
        alignSelf: isOwn ? "flex-end" : "flex-start",
        marginVertical: 3,
      }}
    >
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 3 }}>
        {items.slice(0, 4).map((item, index) => {
          const downloadedUri =
            downloadedMediaUris[item.id] ||
            (isRoomMediaLocalUri(item.mediaUrl) ? item.mediaUrl : null);
          const preview =
            downloadedUri ||
            previewUrls[item.id] ||
            item.attachmentMetadata?.thumbnailUrl ||
            null;
          const isDownloaded = Boolean(downloadedUri);
          const isVideo = item.messageType === "video";
          const overflow = index === 3 && count > 4;
          return (
            <Pressable
              key={item.id}
              onPress={() => onOpen(items, index)}
              onLongPress={() => onLongPress(item)}
              delayLongPress={430}
              style={{
                width: tileWidth,
                height: tileHeight,
                borderRadius: 10,
                overflow: "hidden",
                alignItems: "center",
                justifyContent: "center",
                backgroundColor: colors.disabledBackground,
              }}
            >
              {preview ? (
                <Image
                  source={{ uri: preview, cache: "force-cache" }}
                  style={{
                    width: "100%",
                    height: "100%",
                    opacity: isDownloaded ? 1 : 0.76,
                  }}
                  blurRadius={isDownloaded ? 0 : 3}
                  resizeMode="cover"
                  fadeDuration={0}
                />
              ) : (
                <View
                  style={{
                    width: "100%",
                    height: "100%",
                    alignItems: "center",
                    justifyContent: "center",
                    backgroundColor: "#26344B",
                  }}
                >
                  <Ionicons
                    name={isVideo ? "videocam" : "image-outline"}
                    size={30}
                    color="#FFFFFF"
                  />
                </View>
              )}
              {isVideo ? (
                <View
                  pointerEvents="none"
                  style={{
                    position: "absolute",
                    alignSelf: "center",
                    width: 38,
                    height: 38,
                    borderRadius: 19,
                    alignItems: "center",
                    justifyContent: "center",
                    backgroundColor: "rgba(0,0,0,.62)",
                  }}
                >
                  <Ionicons
                    name="play"
                    size={20}
                    color="#FFFFFF"
                    style={{ marginLeft: 2 }}
                  />
                </View>
              ) : null}
              {overflow ? (
                <View
                  style={{
                    position: "absolute",
                    top: 0,
                    right: 0,
                    bottom: 0,
                    left: 0,
                    backgroundColor: "rgba(0,0,0,.58)",
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <Text
                    style={{
                      color: "#FFFFFF",
                      fontSize: 25,
                      fontWeight: "800",
                    }}
                  >
                    +{count - 4}
                  </Text>
                </View>
              ) : null}
            </Pressable>
          );
        })}
      </View>
      {items[0]?.messageBody ? (
        <Text
          style={{
            color: isOwn ? "#FFFFFF" : colors.textPrimary,
            fontSize: 12,
            paddingHorizontal: 3,
            paddingTop: 4,
          }}
        >
          {items[0].messageBody}
        </Text>
      ) : null}
    </View>
  );
});

const RoomReplyMediaThumbnail = memo(function RoomReplyMediaThumbnail({
  uri,
  type,
  isOwn,
  colors,
  size = 34,
}: {
  uri: string | null;
  type: string;
  isOwn: boolean;
  colors: ThemeColors;
  size?: number;
}) {
  const isVideo = type === "video";
  const [imageFailed, setImageFailed] = useState(false);
  useEffect(() => setImageFailed(false), [uri]);
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: 6,
        overflow: "hidden",
        flexShrink: 0,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: isOwn
          ? "rgba(255,255,255,.14)"
          : colors.disabledBackground,
      }}
    >
      {uri && !imageFailed ? (
        <Image
          source={{ uri, cache: "force-cache" }}
          style={StyleSheet.absoluteFill}
          resizeMode="cover"
          fadeDuration={0}
          onError={() => setImageFailed(true)}
        />
      ) : (
        <Ionicons
          name={isVideo ? "videocam-outline" : "image-outline"}
          size={Math.max(16, size * 0.52)}
          color={isOwn ? "#FFFFFF" : colors.textSecondary}
        />
      )}
      {isVideo ? (
        <View
          pointerEvents="none"
          style={{
            position: "absolute",
            width: Math.max(16, size * 0.5),
            height: Math.max(16, size * 0.5),
            borderRadius: 20,
            backgroundColor: "rgba(0,0,0,.62)",
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <Ionicons
            name="play"
            size={Math.max(9, size * 0.26)}
            color="#FFFFFF"
          />
        </View>
      ) : null}
    </View>
  );
});

const RoomReplyPreview = memo(function RoomReplyPreview({
  reply,
  uri,
  isOwn,
  colors,
  style,
  onPress,
}: {
  reply: RoomReplySnapshot;
  uri: string | null;
  isOwn: boolean;
  colors: ThemeColors;
  style: any;
  onPress: () => void;
}) {
  const mediaReply =
    !reply.viewOnce &&
    (reply.messageType === "image" || reply.messageType === "video");
  const mediaLabelOnly =
    reply.messageBody === "Photo" || reply.messageBody === "Video";
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Go to ${reply.senderName}'s ${reply.messageType === "image" ? "photo" : reply.messageType === "video" ? "video" : "message"}`}
      onPress={(event) => {
        event.stopPropagation();
        onPress();
      }}
      style={[style, { flexDirection: "row", alignItems: "center", gap: 7 }]}
    >
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text
          numberOfLines={1}
          style={[
            styles.replyPreviewName,
            { color: isOwn ? "#FFFFFF" : colors.primary },
          ]}
        >
          {reply.senderName}
        </Text>
        {reply.viewOnce ? (
          <Text
            numberOfLines={1}
            style={[
              styles.replyPreviewBody,
              { color: isOwn ? "rgba(255,255,255,.78)" : colors.textSecondary },
            ]}
          >
            View once
          </Text>
        ) : mediaReply ? (
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: 6,
              marginTop: 3,
            }}
          >
            <RoomReplyMediaThumbnail
              uri={uri || reply.thumbnailUrl || null}
              type={reply.messageType}
              isOwn={isOwn}
              colors={colors}
              size={31}
            />
            {!mediaLabelOnly && reply.messageBody ? (
              <Text
                numberOfLines={1}
                style={[
                  styles.replyPreviewBody,
                  {
                    color: isOwn
                      ? "rgba(255,255,255,.78)"
                      : colors.textSecondary,
                    marginTop: 0,
                    flexShrink: 1,
                  },
                ]}
              >
                {reply.messageBody}
              </Text>
            ) : null}
          </View>
        ) : (
          <Text
            numberOfLines={1}
            style={[
              styles.replyPreviewBody,
              { color: isOwn ? "rgba(255,255,255,.78)" : colors.textSecondary },
            ]}
          >
            {reply.messageBody || "Message"}
          </Text>
        )}
      </View>
      <Ionicons
        name="chevron-forward"
        size={12}
        color={isOwn ? "rgba(255,255,255,.7)" : colors.textSecondary}
      />
    </Pressable>
  );
});

const MessageBubble = memo(function MessageBubble({
  item,
  isOwn,
  colors,
  screenWidth,
  timeFormat,
  onAvatarPress,
  onAvatarPreviewPress,
  onImagePress,
  onImageSize,
  onDocumentPress,
  downloadingMedia = false,
  onVideoPress,
  mediaPreviewUri,
  downloadedMediaUri,
  replyPreviewUri,
  onJumpToMessage,
  onAudioPlaybackStart,
  onLocationPress,
  onOpenPost,
  onOpenAuthor,
  onOpenRoom,
  onOpenViewOnce,
  onLongPress,
  onSwipeReply,
  onRetrySend,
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
  onAvatarPreviewPress: (
    participantId: string,
    avatarUrl: string | null,
    name: string,
  ) => void;
  onImagePress: (message: ChatMessage) => void;
  onImageSize: (messageId: string, width: number, height: number) => void;
  onDocumentPress: (message: ChatMessage) => void;
  downloadingMedia?: boolean;
  onVideoPress: (
    message: ChatMessage,
    currentTime: number,
    wasPlaying: boolean,
  ) => void;
  mediaPreviewUri?: string | null;
  downloadedMediaUri?: string | null;
  replyPreviewUri?: string | null;
  onJumpToMessage: (messageId: string) => void;
  onAudioPlaybackStart?: () => void;
  onLocationPress: (message: ChatMessage) => void;
  onOpenPost: (postId: string, mediaIndex?: number, autoPlay?: boolean) => void;
  onOpenAuthor: (
    authorType: "person" | "organization",
    authorId: string,
  ) => void;
  onOpenRoom: (roomId: string) => void;
  onOpenViewOnce: (message: ChatMessage) => void;
  onLongPress: (message: ChatMessage) => void;
  onSwipeReply: (message: ChatMessage) => void;
  onRetrySend: (message: ChatMessage) => void;
  reactions: string[];
  readByCount?: number;
  deliveredToCount?: number;
  dateLabel?: string;
  highlighted?: boolean;
}) {
  const emojiOnly =
    item.messageType === "text" && isEmojiOnly(item.messageBody);
  const [bodyExpanded, setBodyExpanded] = useState(false);
  const [bodyHasMore, setBodyHasMore] = useState(false);
  useEffect(() => {
    setBodyExpanded(false);
    setBodyHasMore(false);
  }, [item.id, item.messageBody]);

  const imageMessage = item.messageType === "image";
  const resolvedDownloadedMediaUri =
    downloadedMediaUri ||
    (isRoomMediaLocalUri(item.mediaUrl) ? item.mediaUrl : null);
  const isSharedPost = isSharedPostMessage(item);
  const sharedPost = parseSharedPostMessageBody(item.messageBody);
  const sharedRoom = isSharedRoomMessage(item.messageBody)
    ? parseSharedRoomMessageBody(item.messageBody)
    : null;

  const gestureTriggeredRef = useRef(false);
  const replyPanResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => false,
        onMoveShouldSetPanResponder: (_event, gesture) =>
          gesture.dx > 18 && Math.abs(gesture.dx) > Math.abs(gesture.dy) * 1.25,
        onPanResponderGrant: () => {
          gestureTriggeredRef.current = false;
        },
        onPanResponderMove: (_event, gesture) => {
          if (gesture.dx > 58 && !gestureTriggeredRef.current) {
            gestureTriggeredRef.current = true;
            onSwipeReply(item);
          }
        },
        onPanResponderRelease: () => {
          gestureTriggeredRef.current = false;
        },
        onPanResponderTerminate: () => {
          gestureTriggeredRef.current = false;
        },
        onPanResponderTerminationRequest: () => true,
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

  const activityMetadata = normalizeRoomActivityMetadata(item);
  if (activityMetadata.systemEvent === "member_joined") {
    return (
      <>
        {dateSeparator}
        <View
          style={{
            alignSelf: "center",
            marginVertical: 7,
            paddingHorizontal: 13,
            paddingVertical: 6,
            borderRadius: 15,
            backgroundColor: colors.disabledBackground,
          }}
        >
          <Text
            style={{
              color: colors.textSecondary,
              fontSize: 11.5,
              fontWeight: "600",
              textAlign: "center",
            }}
          >{`${String(activityMetadata.joinedUserName || item.senderName || "A member")} joined the room`}</Text>
        </View>
      </>
    );
  }

  if (
    ["room_admin_role_changed", "room_disappearing_settings_changed"].includes(
      String(activityMetadata.systemEvent || ""),
    )
  ) {
    const metadata = activityMetadata;
    const eventName = String(metadata.systemEvent || "");
    const actorName = String(
      metadata.actorName || item.senderName || "A member",
    );
    let activityText = "Room settings were updated";
    if (eventName === "room_admin_role_changed") {
      const targetName = String(metadata.targetName || "a member");
      activityText =
        metadata.action === "promoted"
          ? `${actorName} made ${targetName} a room admin`
          : `${actorName} dismissed ${targetName} as a room admin`;
    } else if (metadata.scope === "room") {
      const duration = Number(metadata.durationSeconds || 0);
      activityText =
        duration > 0
          ? `${actorName} turned on disappearing messages for everyone (${disappearingDurationLabel(duration)})`
          : `${actorName} turned off disappearing messages for this room`;
    } else {
      const duration = Number(metadata.durationSeconds || 0);
      activityText = !metadata.isOverridden
        ? `${actorName} chose to use the room's disappearing-message setting`
        : duration > 0
          ? `${actorName} changed their personal disappearing-message timer to ${disappearingDurationLabel(duration)}`
          : `${actorName} turned off disappearing messages for their own copy`;
    }
    return (
      <>
        {dateSeparator}
        <View
          style={{
            alignSelf: "center",
            maxWidth: "88%",
            marginVertical: 9,
            paddingHorizontal: 13,
            paddingVertical: 8,
            borderRadius: 14,
            backgroundColor: colors.disabledBackground,
            borderWidth: 1,
            borderColor: colors.border,
          }}
        >
          <Text
            style={{
              color: colors.textSecondary,
              fontSize: 12,
              lineHeight: 17,
              textAlign: "center",
            }}
          >
            {activityText}
          </Text>
        </View>
      </>
    );
  }

  if (emojiOnly && item.messageBody) {
    return (
      <>
        {dateSeparator}
        <Pressable
          {...replyPanResponder.panHandlers}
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
              onPress={() =>
                onAvatarPreviewPress(
                  item.senderId,
                  item.senderAvatar,
                  item.senderName,
                )
              }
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
            {!item.deletedAt &&
            item.messageType !== "admin_deleted" &&
            item.replyTo ? (
              <RoomReplyPreview
                reply={item.replyTo}
                uri={replyPreviewUri || null}
                isOwn={isOwn}
                colors={colors}
                style={[
                  styles.replyPreviewEmoji,
                  {
                    backgroundColor: "transparent",
                    borderLeftColor: colors.primary,
                    borderBottomColor: colors.divider,
                  },
                ]}
                onPress={() => onJumpToMessage(item.replyTo!.id)}
              />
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
        {...replyPanResponder.panHandlers}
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
            onPress={() => {
              if (!item.isAnonymous)
                onAvatarPreviewPress(
                  item.senderId,
                  item.senderAvatar,
                  item.senderName,
                );
            }}
            disabled={Boolean(item.isAnonymous)}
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
              onPress={() => {
                if (!item.isAnonymous) onAvatarPress(item.senderId);
              }}
              disabled={Boolean(item.isAnonymous)}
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

          {isOwn && item.isAnonymous && !item.deletedAt ? (
            <View
              style={{
                alignSelf: "flex-end",
                flexDirection: "row",
                alignItems: "center",
                borderRadius: 10,
                paddingHorizontal: 7,
                paddingVertical: 3,
                marginBottom: 5,
                backgroundColor: colors.primary + "18",
              }}
            >
              <Ionicons
                name="eye-off-outline"
                size={11}
                color={colors.primary}
              />
              <Text
                style={{
                  color: colors.primary,
                  fontSize: 10,
                  fontWeight: "800",
                  marginLeft: 4,
                }}
              >
                Anonymous
              </Text>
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
          {item.attachmentMetadata?.forwardedFrom && !isSharedPost ? (
            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                marginBottom: 5,
              }}
            >
              <Ionicons
                name="return-up-forward-outline"
                size={12}
                color={isOwn ? "rgba(255,255,255,.72)" : colors.textSecondary}
              />
              <Text
                style={{
                  color: isOwn ? "rgba(255,255,255,.72)" : colors.textSecondary,
                  fontSize: 10.5,
                  fontStyle: "italic",
                  marginLeft: 4,
                }}
              >
                Forwarded
                {item.attachmentMetadata.forwardedFrom.roomName
                  ? " from "
                  : item.attachmentMetadata.forwardedFrom.chatName
                    ? ` from ${item.attachmentMetadata.forwardedFrom.chatName}`
                    : item.attachmentMetadata.forwardedFrom.senderName
                      ? ` from ${item.attachmentMetadata.forwardedFrom.senderName}`
                      : ""}
                {item.attachmentMetadata.forwardedFrom.roomName ? (
                  <Text
                    onPress={() =>
                      item.attachmentMetadata?.forwardedFrom?.roomId &&
                      onOpenRoom(
                        String(item.attachmentMetadata.forwardedFrom.roomId),
                      )
                    }
                    style={{ textDecorationLine: "underline" }}
                  >
                    {String(item.attachmentMetadata.forwardedFrom.roomName)}
                  </Text>
                ) : null}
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
          ) : item.deletedAt ? (
            <View
              style={[
                styles.textBubble,
                isOwn ? styles.textBubbleOwn : styles.textBubbleOther,
                {
                  backgroundColor: colors.disabledBackground,
                  borderColor: colors.border,
                },
              ]}
            >
              <Text
                style={{ color: colors.textSecondary, fontStyle: "italic" }}
              >
                This message was deleted
              </Text>
            </View>
          ) : item.viewOnce ? (
            <TouchableOpacity
              activeOpacity={0.8}
              disabled={
                isOwn ||
                Boolean(item.viewedByMe) ||
                Boolean(item.viewOnceAuditOnly)
              }
              onPress={() => onOpenViewOnce(item)}
              style={{
                minWidth: 190,
                maxWidth: 270,
                minHeight: 64,
                borderRadius: 12,
                paddingHorizontal: 13,
                paddingVertical: 11,
                flexDirection: "row",
                alignItems: "center",
                backgroundColor: isOwn
                  ? "rgba(255,255,255,.12)"
                  : colors.surface,
                borderWidth: StyleSheet.hairlineWidth,
                borderColor: isOwn ? "rgba(255,255,255,.22)" : colors.border,
              }}
            >
              <View
                style={{
                  width: 36,
                  height: 36,
                  borderRadius: 18,
                  alignItems: "center",
                  justifyContent: "center",
                  backgroundColor: isOwn
                    ? "rgba(255,255,255,.16)"
                    : colors.disabledBackground,
                }}
              >
                <Ionicons
                  name={item.viewedByMe ? "eye-off-outline" : "eye-outline"}
                  size={19}
                  color={isOwn ? "#fff" : colors.primary}
                />
              </View>
              <View style={{ flex: 1, marginLeft: 10 }}>
                <Text
                  style={{
                    color: isOwn ? "#fff" : colors.textPrimary,
                    fontSize: 13,
                    fontWeight: "800",
                  }}
                >
                  {isOwn
                    ? item.openedByRecipient
                      ? "Opened by recipient"
                      : "View once sent"
                    : item.viewedByMe
                      ? "Opened"
                      : "View once"}
                </Text>
                <Text
                  style={{
                    color: isOwn
                      ? "rgba(255,255,255,.75)"
                      : colors.textSecondary,
                    fontSize: 11,
                    marginTop: 2,
                  }}
                >
                  {isOwn
                    ? item.openedByRecipient
                      ? "A room member has viewed this item"
                      : "Room members can open this once each"
                    : item.viewOnceAuditOnly
                      ? "One-time content is no longer available"
                      : item.viewedByMe
                        ? "You have already viewed this"
                        : "Tap to open once"}
                </Text>
              </View>
              {!isOwn && !item.viewedByMe && !item.viewOnceAuditOnly ? (
                <Ionicons
                  name="chevron-forward"
                  size={17}
                  color={colors.textSecondary}
                />
              ) : null}
            </TouchableOpacity>
          ) : sharedRoom ? (
            <RoomSharedRoomCard
              room={sharedRoom}
              colors={colors}
              onOpen={onOpenRoom}
            />
          ) : isSharedPost ? (
            sharedPost ? (
              <SharedPostPreview
                post={sharedPost}
                colors={colors}
                screenWidth={screenWidth}
                onOpenPost={onOpenPost}
                onOpenAuthor={onOpenAuthor}
                onOpenRoom={onOpenRoom}
              />
            ) : (
              <View
                style={[
                  styles.textBubble,
                  {
                    backgroundColor: colors.surface,
                    borderColor: colors.border,
                  },
                  styles.textBubbleOther,
                ]}
              >
                <Text style={{ color: colors.textSecondary }}>
                  Shared post unavailable
                </Text>
              </View>
            )
          ) : item.messageType === "audio" ? (
            <AudioMessageBubble
              uri={item.mediaUrl || ""}
              isOwn={isOwn}
              colors={colors}
              duration={item.audioDuration}
              onPlaybackStart={onAudioPlaybackStart}
            />
          ) : item.attachmentKind === "document" ? (
            <TouchableOpacity
              activeOpacity={0.82}
              onPress={() => onDocumentPress(item)}
              onLongPress={() => onLongPress(item)}
              delayLongPress={450}
              style={[
                styles.textBubble,
                {
                  backgroundColor: isOwn ? colors.primary : colors.surface,
                  borderColor: isOwn ? colors.primary : colors.border,
                },
                isOwn ? styles.textBubbleOwn : styles.textBubbleOther,
                styles.roomAttachmentRow,
                { position: "relative", paddingRight: 100 },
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
              <View
                pointerEvents="none"
                style={{
                  position: "absolute",
                  top: 8,
                  right: 8,
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 5,
                  borderRadius: 12,
                  paddingHorizontal: 9,
                  paddingVertical: 6,
                  backgroundColor: "rgba(15,23,42,.88)",
                  borderWidth: StyleSheet.hairlineWidth,
                  borderColor: "rgba(255,255,255,.22)",
                }}
              >
                <Ionicons
                  name={
                    item.mediaUrl?.startsWith("file://") ||
                    item.mediaUrl?.startsWith("content://")
                      ? "folder-open-outline"
                      : "document-text-outline"
                  }
                  size={12}
                  color="#FFFFFF"
                />
                <Text
                  style={{ color: "#FFFFFF", fontSize: 11, fontWeight: "800" }}
                >
                  {formatRoomMediaSize(
                    item.mediaSizeBytes ||
                      item.attachmentMetadata?.sizeBytes ||
                      item.attachmentMetadata?.size,
                  )}
                </Text>
              </View>
            </TouchableOpacity>
          ) : item.attachmentKind === "location" ? (
            <TouchableOpacity
              activeOpacity={0.82}
              onPress={() => onLocationPress(item)}
              onLongPress={() => onLongPress(item)}
              delayLongPress={450}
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
          ) : item.attachmentMetadata?.kind === "event" ? (
            <View
              style={[
                styles.textBubble,
                isOwn ? styles.textBubbleOwn : styles.textBubbleOther,
                {
                  backgroundColor: isOwn ? colors.primary : colors.surface,
                  borderColor: isOwn ? colors.primary : colors.border,
                  flexDirection: "row",
                  alignItems: "center",
                  padding: 12,
                },
              ]}
            >
              <Ionicons
                name="calendar-outline"
                size={24}
                color={isOwn ? "#FFFFFF" : colors.primary}
              />
              <View style={{ flex: 1, marginLeft: 10 }}>
                <Text
                  style={{
                    color: isOwn ? "#FFFFFF" : colors.textPrimary,
                    fontWeight: "800",
                  }}
                >
                  {String(
                    item.attachmentMetadata?.payload?.title ||
                      item.attachmentMetadata?.title ||
                      "Event",
                  )}
                </Text>
                <Text
                  style={{
                    color: isOwn
                      ? "rgba(255,255,255,.78)"
                      : colors.textSecondary,
                    fontSize: 11,
                    marginTop: 3,
                  }}
                >
                  {String(
                    item.attachmentMetadata?.payload?.when ||
                      item.attachmentMetadata?.when ||
                      "Scheduled event",
                  )}
                </Text>
              </View>
            </View>
          ) : item.attachmentMetadata?.kind === "call" ? (
            <View
              style={[
                styles.textBubble,
                isOwn ? styles.textBubbleOwn : styles.textBubbleOther,
                {
                  backgroundColor: isOwn ? colors.primary : colors.surface,
                  borderColor: isOwn ? colors.primary : colors.border,
                  flexDirection: "row",
                  alignItems: "center",
                  padding: 12,
                },
              ]}
            >
              <Ionicons
                name={
                  item.attachmentMetadata?.payload?.type === "video"
                    ? "videocam-outline"
                    : "call-outline"
                }
                size={24}
                color={isOwn ? "#FFFFFF" : colors.primary}
              />
              <View style={{ flex: 1, marginLeft: 10 }}>
                <Text
                  style={{
                    color: isOwn ? "#FFFFFF" : colors.textPrimary,
                    fontWeight: "800",
                  }}
                >
                  {String(
                    item.attachmentMetadata?.payload?.label ||
                      item.attachmentMetadata?.label ||
                      "Call",
                  )}
                </Text>
                <Text
                  style={{
                    color: isOwn
                      ? "rgba(255,255,255,.78)"
                      : colors.textSecondary,
                    fontSize: 11,
                    marginTop: 3,
                  }}
                >
                  {String(
                    item.attachmentMetadata?.payload?.status ||
                      item.attachmentMetadata?.status ||
                      "Call activity",
                  )}
                </Text>
              </View>
            </View>
          ) : item.messageType === "video" ? (
            resolvedDownloadedMediaUri ? (
              <VideoMessageBubble
                uri={resolvedDownloadedMediaUri}
                isOwn={isOwn}
                colors={colors}
                width={Math.min(screenWidth * 0.72, 300)}
                onLongPress={() => onLongPress(item)}
                onExpand={(currentTime, wasPlaying) =>
                  onVideoPress(
                    { ...item, mediaUrl: resolvedDownloadedMediaUri },
                    currentTime,
                    wasPlaying,
                  )
                }
              />
            ) : (
              <Pressable
                onPress={() => onVideoPress(item, 0, false)}
                onLongPress={() => onLongPress(item)}
                delayLongPress={450}
                accessibilityRole="button"
                accessibilityLabel="Open video"
                style={[
                  styles.videoBubble,
                  {
                    width: Math.min(screenWidth * 0.72, 300),
                    minHeight: 190,
                    alignItems: "center",
                    justifyContent: "center",
                    backgroundColor: isOwn
                      ? colors.primary
                      : colors.disabledBackground,
                    borderColor: isOwn ? colors.primary : colors.border,
                  },
                ]}
              >
                {mediaPreviewUri || item.attachmentMetadata?.thumbnailUrl ? (
                  <Image
                    source={{
                      uri:
                        mediaPreviewUri ||
                        item.attachmentMetadata?.thumbnailUrl,
                      cache: "force-cache",
                    }}
                    style={{
                      position: "absolute",
                      top: 0,
                      right: 0,
                      bottom: 0,
                      left: 0,
                      width: "100%",
                      height: "100%",
                    }}
                    resizeMode="cover"
                    fadeDuration={0}
                  />
                ) : null}
                <View
                  pointerEvents="none"
                  style={{
                    position: "absolute",
                    top: 0,
                    right: 0,
                    bottom: 0,
                    left: 0,
                    backgroundColor: "rgba(0,0,0,.22)",
                  }}
                />
                <Ionicons name="play-circle" size={48} color="#FFFFFF" />
                <ActivityIndicator
                  size="small"
                  color="#FFFFFF"
                  style={{ marginTop: 8 }}
                />
              </Pressable>
            )
          ) : imageMessage ? (
            <TouchableOpacity
              activeOpacity={0.92}
              onPress={() =>
                onImagePress(
                  resolvedDownloadedMediaUri
                    ? { ...item, mediaUrl: resolvedDownloadedMediaUri }
                    : item,
                )
              }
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
                <RoomReplyPreview
                  reply={item.replyTo}
                  uri={replyPreviewUri || null}
                  isOwn={isOwn}
                  colors={colors}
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
                  onPress={() => onJumpToMessage(item.replyTo!.id)}
                />
              ) : null}

              {resolvedDownloadedMediaUri ? (
                <Image
                  source={{
                    uri: resolvedDownloadedMediaUri,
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
                      backgroundColor: isOwn
                        ? "rgba(37,99,235,.14)"
                        : colors.disabledBackground,
                    },
                  ]}
                >
                  {mediaPreviewUri || item.attachmentMetadata?.thumbnailUrl ? (
                    <Image
                      source={{
                        uri:
                          mediaPreviewUri ||
                          item.attachmentMetadata?.thumbnailUrl,
                        cache: "force-cache",
                      }}
                      style={{
                        width: imageFrame.width,
                        height: imageFrame.height,
                      }}
                      resizeMode="contain"
                      fadeDuration={0}
                    />
                  ) : null}
                  <View
                    pointerEvents="none"
                    style={{
                      position: "absolute",
                      right: 8,
                      bottom: 8,
                      width: 28,
                      height: 28,
                      borderRadius: 14,
                      backgroundColor: "rgba(15,23,42,.68)",
                      alignItems: "center",
                      justifyContent: "center",
                    }}
                  >
                    <ActivityIndicator size="small" color="#FFFFFF" />
                  </View>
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
                <RoomReplyPreview
                  reply={item.replyTo}
                  uri={replyPreviewUri || null}
                  isOwn={isOwn}
                  colors={colors}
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
                  onPress={() => onJumpToMessage(item.replyTo!.id)}
                />
              ) : null}

              <MentionedText
                text={item.messageBody || ""}
                mentions={item.mentions}
                numberOfLines={bodyExpanded ? undefined : 6}
                onTextLayout={(event) => {
                  if (!bodyExpanded)
                    setBodyHasMore(event.nativeEvent.lines.length >= 6);
                }}
                mentionColor={isOwn ? "#BFDBFE" : colors.primary}
                style={[
                  styles.messageText,
                  {
                    color: isOwn ? "#FFFFFF" : colors.textPrimary,
                  },
                ]}
              />
              {bodyHasMore ? (
                <Pressable
                  onPress={() => setBodyExpanded((value) => !value)}
                  hitSlop={6}
                >
                  <Text
                    style={{
                      color: isOwn ? "rgba(255,255,255,.9)" : colors.primary,
                      fontSize: 12,
                      fontWeight: "800",
                      marginTop: 4,
                    }}
                  >
                    {bodyExpanded ? "See less" : "See more"}
                  </Text>
                </Pressable>
              ) : null}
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
            {item.editedAt ? " · Edited" : ""}
            {item.isOptimistic && item.deliveryStatus !== "failed"
              ? item.deliveryStatus === "queued"
                ? " • Waiting to send"
                : " • Sending..."
              : isOwn && item.deliveryStatus !== "failed" && readByCount > 0
                ? ` • Seen by ${readByCount}`
                : isOwn &&
                    item.deliveryStatus !== "failed" &&
                    deliveredToCount > 0
                  ? ` • Delivered to ${deliveredToCount}`
                  : ""}
          </Text>
          {isOwn && item.deliveryStatus === "failed" ? (
            <Pressable
              onPress={() => onRetrySend(item)}
              accessibilityRole="button"
              accessibilityLabel="Unable to send. Tap to retry."
              hitSlop={8}
              style={{
                alignSelf: "flex-end",
                flexDirection: "row",
                alignItems: "center",
                gap: 4,
                marginTop: 3,
                paddingVertical: 2,
              }}
            >
              <Ionicons name="alert-circle" size={12} color="#DC2626" />
              <Text
                style={{ color: "#DC2626", fontSize: 10.5, fontWeight: "700" }}
              >
                Unable to send · Tap to retry
              </Text>
            </Pressable>
          ) : null}
          {replyReactionRow}
        </View>
      </Pressable>
    </>
  );
});

/* -------------------------------------------------------------------------- */
/* Main screen                                                                */
/* -------------------------------------------------------------------------- */

function VoiceNoteDraftPreview({
  uri,
  durationSeconds,
  onDelete,
  onSend,
  sending = false,
  backgroundColor,
  textColor,
  mutedColor,
  accentColor,
  borderColor,
}: {
  uri: string;
  durationSeconds: number;
  onDelete: () => void;
  onSend: () => void;
  sending?: boolean;
  backgroundColor: string;
  textColor: string;
  mutedColor: string;
  accentColor: string;
  borderColor: string;
}) {
  const player = useAudioPlayer(uri, {
    updateInterval: 100,
    downloadFirst: true,
  });
  const status = useAudioPlayerStatus(player);
  const totalDuration = Math.max(
    0,
    Number(status.duration || durationSeconds || 0),
  );
  const currentTime = Math.min(
    Math.max(0, Number(status.currentTime || 0)),
    totalDuration || Number.MAX_SAFE_INTEGER,
  );
  const progress =
    totalDuration > 0
      ? Math.max(0, Math.min(1, currentTime / totalDuration))
      : 0;
  const formatTime = (value: number) => {
    const safe = Math.max(0, Math.floor(Number(value) || 0));
    return `${Math.floor(safe / 60)}:${String(safe % 60).padStart(2, "0")}`;
  };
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
      if (
        status.didJustFinish ||
        (totalDuration > 0 && currentTime >= totalDuration - 0.15)
      ) {
        await player.seekTo(0);
      }
      player.play();
    } catch (error) {
      console.warn("[1Go Audio] Could not preview recorded voice note:", error);
    }
  }, [
    currentTime,
    player,
    status.didJustFinish,
    status.playing,
    totalDuration,
  ]);

  useEffect(
    () => () => {
      try {
        player.pause();
      } catch {
        /* The player may already be released. */
      }
    },
    [player],
  );

  return (
    <View
      style={{
        flex: 1,
        minWidth: 0,
        minHeight: 52,
        flexDirection: "row",
        alignItems: "center",
        paddingHorizontal: 8,
        paddingVertical: 5,
        borderRadius: 14,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor,
        backgroundColor,
        gap: 9,
      }}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Delete recorded voice note"
        disabled={sending}
        onPress={() => {
          player.pause();
          onDelete();
        }}
        hitSlop={7}
        style={{
          width: 34,
          height: 40,
          alignItems: "center",
          justifyContent: "center",
          opacity: sending ? 0.45 : 1,
        }}
      >
        <Ionicons name="trash-outline" size={21} color="#D94A4A" />
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={
          status.playing
            ? "Pause voice note preview"
            : "Play voice note preview"
        }
        onPress={() => void togglePlayback()}
        style={{
          width: 38,
          height: 38,
          borderRadius: 19,
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: accentColor,
        }}
      >
        <Ionicons
          name={status.playing ? "pause" : "play"}
          size={19}
          color="#FFFFFF"
        />
      </Pressable>
      <View style={{ flex: 1, minWidth: 0, gap: 5 }}>
        <Text
          numberOfLines={1}
          style={{ color: textColor, fontSize: 13, fontWeight: "600" }}
        >
          Voice message preview
        </Text>
        <View
          style={{
            height: 4,
            borderRadius: 2,
            overflow: "hidden",
            backgroundColor: borderColor,
          }}
        >
          <View
            style={{
              width: `${progress * 100}%`,
              height: 4,
              borderRadius: 2,
              backgroundColor: accentColor,
            }}
          />
        </View>
        <Text
          style={{
            color: mutedColor,
            fontSize: 11,
            fontVariant: ["tabular-nums"],
          }}
        >
          {formatTime(currentTime)} /{" "}
          {formatTime(totalDuration || durationSeconds)}
        </Text>
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Send voice note"
        disabled={sending}
        onPress={onSend}
        hitSlop={7}
        style={{
          width: 40,
          height: 40,
          borderRadius: 20,
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: accentColor,
          opacity: sending ? 0.55 : 1,
        }}
      >
        {sending ? (
          <ActivityIndicator size="small" color="#FFFFFF" />
        ) : (
          <Ionicons name="send" size={18} color="#FFFFFF" />
        )}
      </Pressable>
    </View>
  );
}

export default function RoomChatScreen() {
  const router = useRouter();

  const params = useLocalSearchParams<{
    id?: string | string[];
    messageId?: string | string[];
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
  const requestedMessageId = Array.isArray(params.messageId)
    ? params.messageId[0] || ""
    : params.messageId || "";
  const initialRoomCacheCandidate = roomScreenCache.get(roomId);
  const initialRoomCache =
    activeRoomScrollOwnerId &&
    initialRoomCacheCandidate?.userId === activeRoomScrollOwnerId
      ? initialRoomCacheCandidate
      : undefined;
  // Use a warm room snapshot only when it belongs to the currently signed-in
  // account. View Once content is never revived from the ordinary warm cache;
  // content-free audit cards remain safe to display.
  const initialWarmRoomMessages = (initialRoomCache?.messages ?? []).filter(
    (message) => !message.viewOnce || message.viewOnceAuditOnly,
  );
  const initialWarmRoomScrollPosition = activeRoomScrollOwnerId
    ? roomScrollPositionCache.get(
        roomScrollPositionCacheKey(activeRoomScrollOwnerId, roomId),
      )
    : undefined;

  const [, requestCameraPermission] = Camera.useCameraPermissions();
  const [, requestMicrophonePermission] = Camera.useMicrophonePermissions();

  const userIdRef = useRef<string | null>(null);

  const channelRef = useRef<any>(null);
  const realtimeReconnectTimeoutRef = useRef<ReturnType<
    typeof setTimeout
  > | null>(null);
  const realtimeReconnectAttemptRef = useRef(0);
  const restartRealtimeRef = useRef<(() => void) | null>(null);
  // Preserve live changes received during the initial fetch/refresh.
  const realtimeMessageBufferRef = useRef<Map<string, ChatMessage>>(new Map());
  const realtimeDeletedMessageIdsRef = useRef<Set<string>>(new Set());

  const listRef = useRef<FlatList<RoomTimelineItem> | null>(null);
  const olderRoomHistoryInFlightRef = useRef(false);
  const olderRoomHistoryCursorRef = useRef<{
    created_at: string;
    id: string;
  } | null>(null);
  const loadOlderRoomMessagesRef = useRef<(() => void) | null>(null);
  // Room lists are chronological. Store the raw vertical offset like Private
  // Chat stores its inverted-list offset, plus whether the reader was at latest.
  const restoredRoomDistanceFromBottomRef = useRef<number | null>(
    initialWarmRoomScrollPosition?.wasAtLatest ? 0 : null,
  );
  const restoredLegacyRoomScrollOffsetRef = useRef<number | null>(
    initialWarmRoomScrollPosition && !initialWarmRoomScrollPosition.wasAtLatest
      ? initialWarmRoomScrollPosition.offsetY
      : null,
  );
  const roomScrollRestoreAppliedRef = useRef(false);
  // Keep a restored latest-position anchored to the real end while media rows
  // finish resolving their dimensions. A manual drag or explicit message jump
  // releases this lock so it never fights the reader.
  const roomRestoreFollowLatestRef = useRef(false);
  const retryQueuedRoomMessagesRef = useRef<(() => void) | null>(null);
  const roomViewOnceAuditWriteRef = useRef<Promise<void>>(Promise.resolve());
  const hasRestoredRoomDataRef = useRef(Boolean(initialRoomCache));
  const initialScrollDoneRef = useRef(false);
  const isNearBottomRef = useRef(
    initialWarmRoomScrollPosition?.wasAtLatest ?? true,
  );
  const roomScrollGestureActiveRef = useRef(false);
  const roomScrollUserInteractedRef = useRef(false);
  const roomScrollReleaseTimerRef = useRef<ReturnType<
    typeof setTimeout
  > | null>(null);
  const roomScrollOffsetRef = useRef(
    initialWarmRoomScrollPosition?.offsetY ?? 0,
  );
  const roomContentHeightRef = useRef(0);
  const roomViewportHeightRef = useRef(0);
  // A warm, account-owned room snapshot is already usable. The list can
  // restore its saved position as soon as its first layout is measured.
  const roomInitialLoadReadyRef = useRef(Boolean(initialRoomCache));
  const roomRestoreScheduledRef = useRef(false);
  const restoreRoomInitialPositionRef = useRef<(() => void) | null>(null);
  const scrollRoomToLatestIfAllowedRef = useRef<
    ((animated?: boolean) => boolean) | null
  >(null);
  const pendingRoomScrollIndexRef = useRef<{
    index: number;
    animated: boolean;
    viewPosition: number;
  } | null>(null);

  const mountedRef = useRef(true);

  const profileCacheRef = useRef<Record<string, ProfileData>>({});
  const profileCacheOwnerRef = useRef<string | null>(null);
  const profileCacheHydrationRef = useRef<{
    key: string;
    promise: Promise<void>;
  } | null>(null);
  const profileFetchedAtRef = useRef<Map<string, number>>(new Map());
  const profileFetchInFlightRef = useRef<Set<string>>(new Set());
  const participantAvatarPreviewRequestRef = useRef(0);
  const roomPresenceRequestInFlightRef = useRef(false);
  const roomPresenceUnavailableRoomRef = useRef<string | null>(null);

  const [room, setRoom] = useState<RoomData | null>(
    () => initialRoomCache?.room ?? null,
  );
  const [historyCutoffAt, setHistoryCutoffAt] = useState<string | null>(null);
  const historyCutoffAtRef = useRef<string | null>(historyCutoffAt);
  historyCutoffAtRef.current = historyCutoffAt;
  const roomRef = useRef<RoomData | null>(initialRoomCache?.room ?? null);
  const firstChatFocusRef = useRef(false);

  const [roomName, setRoomName] = useState(
    () => initialRoomCache?.roomName || FALLBACK_ROOM_NAME,
  );

  const [roomDescription, setRoomDescription] = useState(
    () => initialRoomCache?.roomDescription || "",
  );

  const [roomImage, setRoomImage] = useState<string | null>(
    () => initialRoomCache?.imageUrl ?? null,
  );

  const [participantCount, setParticipantCount] = useState(
    () => initialRoomCache?.participantCount ?? 0,
  );
  // The secure room metrics RPC exposes an aggregate online count only. It
  // deliberately does not disclose individual members' last-seen timestamps.
  const [roomOnlineCount, setRoomOnlineCount] = useState<number | null>(null);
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
  const isMemberRef = useRef<boolean | null>(isMember);
  isMemberRef.current = isMember;
  const [isRoomAdmin, setIsRoomAdmin] = useState(false);
  // A non-member's latest join request is restored locally first, then
  // refreshed from room_join_requests when the room is online.
  const [joinRequestStatus, setJoinRequestStatus] = useState<
    "pending" | "rejected" | null
  >(null);

  const [messages, setMessages] = useState<ChatMessage[]>(
    () => initialWarmRoomMessages,
  );
  const [expiryClock, setExpiryClock] = useState(() => Date.now());
  const [hasSavedRoomScrollPosition, setHasSavedRoomScrollPosition] =
    useState(false);
  const [roomScrollRestoreReady, setRoomScrollRestoreReady] = useState(false);
  const messagesRef = useRef<ChatMessage[]>([]);
  messagesRef.current = messages;
  const [loadingOlderMessages, setLoadingOlderMessages] = useState(false);
  const [hasMoreHistory, setHasMoreHistory] = useState(false);
  const roomOutboxInFlightRef = useRef<Set<string>>(new Set());

  // Keep optimistic, queued, failed and confirmed room-message states in the
  // same account-specific SQLCipher database. View Once rows are filtered by
  // the storage helper and never enter the permanent conversation store.
  const persistRoomMessageSnapshot = useCallback(
    async (message: ChatMessage) => {
      const currentUserId = userIdRef.current;
      if (!currentUserId || !roomId || message.viewOnce) return;
      const snapshot: ChatMessage = {
        ...message,
        mediaUrl: isRoomMediaLocalUri(message.mediaUrl)
          ? message.mediaUrl
          : null,
      };
      cacheRoomChatMessage(roomId, snapshot);
      await saveRoomChatLocalMessages(currentUserId, roomId, [snapshot]);
    },
    [roomId],
  );
  const persistRoomViewOnceAudit = useCallback(
    (auditMessages: ChatMessage[]) => {
      const currentUserId = userIdRef.current;
      if (!currentUserId || !roomId) return Promise.resolve();
      const updates = auditMessages
        .filter((message) => message.viewOnce && Boolean(message.id))
        .map((message) => ({
          id: message.id,
          roomId,
          senderId: message.senderId,
          senderName: message.senderName,
          senderUsername: message.senderUsername || null,
          senderAvatar: message.senderAvatar || null,
          messageType: message.messageType,
          createdAt: message.createdAt,
          isAnonymous: message.isAnonymous === true,
          viewOnce: true,
          viewedByMe: message.viewedByMe === true,
          openedByRecipient: message.openedByRecipient === true,
        }));
      if (!updates.length) return Promise.resolve();

      const write = roomViewOnceAuditWriteRef.current
        .catch(() => undefined)
        .then(async () => {
          const key = roomViewOnceAuditKey(currentUserId, roomId);
          const existingRaw = await AsyncStorage.getItem(key).catch(() => null);
          let existing: Record<string, any>[] = [];
          if (existingRaw) {
            try {
              const parsed = JSON.parse(existingRaw);
              if (Array.isArray(parsed)) existing = parsed;
            } catch {
              existing = [];
            }
          }
          const records = new Map<string, Record<string, any>>();
          for (const record of existing) {
            if (record && typeof record.id === "string") {
              records.set(record.id, record);
            }
          }
          for (const update of updates) {
            const previous = records.get(update.id);
            records.set(update.id, {
              ...previous,
              ...update,
              // Audit states are monotonic: viewing once cannot be undone by a
              // later stale row refresh or an offline cache replay.
              viewedByMe: Boolean(previous?.viewedByMe || update.viewedByMe),
              openedByRecipient: Boolean(
                previous?.openedByRecipient || update.openedByRecipient,
              ),
            });
          }
          await AsyncStorage.setItem(
            key,
            JSON.stringify([...records.values()]),
          );
        });
      roomViewOnceAuditWriteRef.current = write;
      return write;
    },
    [roomId],
  );

  useEffect(() => {
    if (!roomId) return;
    let active = true;
    const refreshExpirations = async () => {
      const now = Date.now();
      if (active) setExpiryClock(now);
      const currentUserId = userIdRef.current;
      if (!currentUserId) return;
      try {
        const expiredIds = await purgeExpiredRoomChatLocalMessages(
          currentUserId,
          roomId,
          now,
        );
        if (!active || !expiredIds.length) return;
        const expiredSet = new Set(expiredIds);
        for (const id of expiredIds) {
          realtimeDeletedMessageIdsRef.current.add(id);
          realtimeMessageBufferRef.current.delete(id);
        }
        setMessages((current) =>
          current.filter((message) => !expiredSet.has(message.id)),
        );
        setMessageReactions((current) =>
          Object.fromEntries(
            Object.entries(current).filter(([id]) => !expiredSet.has(id)),
          ),
        );
        setUserMessageReactions((current) =>
          Object.fromEntries(
            Object.entries(current).filter(([id]) => !expiredSet.has(id)),
          ),
        );
        setMessageReadBy((current) =>
          Object.fromEntries(
            Object.entries(current).filter(([id]) => !expiredSet.has(id)),
          ),
        );
        setMessageDeliveredTo((current) =>
          Object.fromEntries(
            Object.entries(current).filter(([id]) => !expiredSet.has(id)),
          ),
        );
        setDownloadedRoomMediaUris((current) =>
          Object.fromEntries(
            Object.entries(current).filter(([id]) => !expiredSet.has(id)),
          ),
        );
        const cached = roomScreenCache.get(roomId);
        if (cached)
          roomScreenCache.set(roomId, {
            ...cached,
            messages: cached.messages.filter(
              (message) => !expiredSet.has(message.id),
            ),
            savedAt: now,
          });
      } catch (error) {
        console.warn(
          "[1Go Room Chat] Expired local room messages could not be purged:",
          error instanceof Error ? error.message : error,
        );
      }
    };
    void refreshExpirations();
    const timer = setInterval(() => void refreshExpirations(), 15_000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [roomId]);

  const [unreadMessageId, setUnreadMessageId] = useState<string | null>(null);
  const [mediaDownloading, setMediaDownloading] = useState<
    Record<string, boolean>
  >({});
  // Explicit local-URI map keeps the download badge in sync with completed downloads,
  // even when the message object came from an older cached snapshot.
  const [downloadedRoomMediaUris, setDownloadedRoomMediaUris] = useState<
    Record<string, string>
  >({});
  const [mediaPreviewUrls, setMediaPreviewUrls] = useState<
    Record<string, string>
  >({});
  const mediaPreviewAttemptedRef = useRef<Set<string>>(new Set());
  const [viewOnceNext, setViewOnceNext] = useState(false);
  const [viewOncePersistent, setViewOncePersistent] = useState(false);
  const [viewOncePreview, setViewOncePreview] = useState<ChatMessage | null>(
    null,
  );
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
  const [roomHighlights, setRoomHighlights] = useState<
    RoomHighlightNotification[]
  >([]);
  const roomHighlightsRef = useRef<RoomHighlightNotification[]>([]);
  roomHighlightsRef.current = roomHighlights;
  const dismissedDerivedHighlightsRef = useRef<Set<string>>(new Set());
  const roomHighlightSchemaWarningRef = useRef(false);
  const [highlightNavigationBusy, setHighlightNavigationBusy] = useState(false);
  const [pendingJumpMessageId, setPendingJumpMessageId] = useState<
    string | null
  >(null);
  const requestedMessageHandledRef = useRef<string | null>(null);

  const [loading, setLoading] = useState(!initialRoomCache);
  const loadingRef = useRef(loading);
  loadingRef.current = loading;
  const [timeFormat, setTimeFormat] = useState<TimeFormatPreference>("12h");

  const [errorMessage, setErrorMessage] = useState("");

  const [messageText, setMessageText] = useState("");
  const [draftUserId, setDraftUserId] = useState<string | null>(null);
  const draftLoadedKeyRef = useRef<string | null>(null);

  const [anonymousPosting, setAnonymousPosting] = useState(false);
  const [anonymousPersistent, setAnonymousPersistent] = useState(false);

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
  const keyboardVisibleRef = useRef(false);
  const attachmentSheetOpenTimerRef = useRef<ReturnType<
    typeof setTimeout
  > | null>(null);
  useEffect(() => {
    const showSubscription = Keyboard.addListener("keyboardDidShow", () => {
      keyboardVisibleRef.current = true;
    });
    const hideSubscription = Keyboard.addListener("keyboardDidHide", () => {
      keyboardVisibleRef.current = false;
    });
    return () => {
      showSubscription.remove();
      hideSubscription.remove();
      if (attachmentSheetOpenTimerRef.current) {
        clearTimeout(attachmentSheetOpenTimerRef.current);
        attachmentSheetOpenTimerRef.current = null;
      }
    };
  }, []);
  const openAttachmentSheet = useCallback(() => {
    if (!keyboardVisibleRef.current) {
      setShowAttachmentSheet(true);
      return;
    }
    Keyboard.dismiss();
    if (attachmentSheetOpenTimerRef.current) {
      clearTimeout(attachmentSheetOpenTimerRef.current);
    }
    attachmentSheetOpenTimerRef.current = setTimeout(
      () => {
        attachmentSheetOpenTimerRef.current = null;
        setShowAttachmentSheet(true);
      },
      Platform.OS === "android" ? 220 : 100,
    );
  }, []);
  const [showCameraChoice, setShowCameraChoice] = useState(false);
  const [attachmentSending, setAttachmentSending] = useState(false);

  const toggleAnonymousMode = useCallback(() => {
    if (roomRef.current?.allow_anonymous_posts === false) {
      Alert.alert(
        "Anonymous mode unavailable",
        "The room admin has disabled anonymous messages.",
      );
      return;
    }
    setAnonymousPosting((current) => {
      const next = !current;
      if (!next) setAnonymousPersistent(false);
      return next;
    });
  }, []);
  const askToKeepAnonymousEnabled = useCallback(() => {
    if (roomRef.current?.allow_anonymous_posts === false) return;
    setAnonymousPosting(true);
    Alert.alert(
      "Keep Anonymous enabled?",
      "Your upcoming room messages will continue to appear as Anonymous until you turn this off.",
      [
        {
          text: "Next message only",
          style: "cancel",
          onPress: () => setAnonymousPersistent(false),
        },
        {
          text: "Keep enabled",
          onPress: () => {
            setAnonymousPosting(true);
            setAnonymousPersistent(true);
          },
        },
      ],
    );
  }, []);
  const toggleRoomViewOnceMode = useCallback(() => {
    setViewOnceNext((current) => {
      const next = !current;
      if (!next) setViewOncePersistent(false);
      return next;
    });
  }, []);
  const askToKeepRoomViewOnceEnabled = useCallback(() => {
    setViewOnceNext(true);
    Alert.alert(
      "Keep View Once enabled?",
      "View Once will stay enabled for future messages until you turn it off.",
      [
        {
          text: "Next message only",
          style: "cancel",
          onPress: () => setViewOncePersistent(false),
        },
        {
          text: "Keep enabled",
          onPress: () => {
            setViewOnceNext(true);
            setViewOncePersistent(true);
          },
        },
      ],
    );
  }, []);
  const consumeComposerModes = useCallback(() => {
    if (!anonymousPersistent) setAnonymousPosting(false);
    if (!viewOncePersistent) setViewOnceNext(false);
  }, [anonymousPersistent, viewOncePersistent]);

  const [emojiCategory, setEmojiCategory] = useState<EmojiCategory>("Smileys");

  const [cameraPhoto, setCameraPhoto] = useState<CameraPhoto | null>(null);

  const [cameraCaption, setCameraCaption] = useState("");

  const [showCameraPreview, setShowCameraPreview] = useState(false);
  const [showImageCropEditor, setShowImageCropEditor] = useState(false);
  const [pendingRoomMedia, setPendingRoomMedia] = useState<
    RoomPendingMedia[] | null
  >(null);
  const [pendingRoomCropIndex, setPendingRoomCropIndex] = useState<
    number | null
  >(null);
  const [showPendingRoomPreview, setShowPendingRoomPreview] = useState(false);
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
  const [viewerIsVideo, setViewerIsVideo] = useState(false);
  const [viewerMessage, setViewerMessage] = useState<ChatMessage | null>(null);
  const [mediaAlbumViewer, setMediaAlbumViewer] = useState<{
    items: ChatMessage[];
    index: number;
  } | null>(null);
  const [mediaAlbumIndex, setMediaAlbumIndex] = useState(0);
  const mediaAlbumScrollRef = useRef<ScrollView | null>(null);
  const [participantAvatarPreview, setParticipantAvatarPreview] = useState<{
    name: string;
    uri: string | null;
  } | null>(null);
  const [participantAvatarPreviewLoading, setParticipantAvatarPreviewLoading] =
    useState(false);
  const [viewerVideoStartAt, setViewerVideoStartAt] = useState(0);
  const [viewerVideoAutoPlay, setViewerVideoAutoPlay] = useState(false);

  const [selectedMessage, setSelectedMessage] = useState<ChatMessage | null>(
    null,
  );

  const [editingMessageId, setEditingMessageId] = useState<string | null>(null);

  useEffect(() => {
    if (!roomId || !draftUserId || editingMessageId) return;
    const key = `1GO_ROOM_DRAFT:${draftUserId}:${roomId}`;
    let active = true;
    draftLoadedKeyRef.current = null;
    void (async () => {
      try {
        const localDraft = await getOfflinePreference<string | null>(
          draftUserId,
          `room_draft:${roomId}`,
          null,
        ).catch(() => null);
        const legacyDraft =
          localDraft === null ? await AsyncStorage.getItem(key) : null;
        if (!active) return;
        setMessageText(localDraft ?? legacyDraft ?? "");
        draftLoadedKeyRef.current = key;
        if (localDraft === null && legacyDraft) {
          void setOfflinePreference(
            draftUserId,
            `room_draft:${roomId}`,
            legacyDraft,
          ).catch(() => undefined);
        }
      } catch (error) {
        console.warn("[1Go Room Chat] Could not restore room draft:", error);
        if (active) draftLoadedKeyRef.current = key;
      }
    })();
    return () => {
      active = false;
    };
  }, [roomId, draftUserId, editingMessageId]);

  useEffect(() => {
    if (!roomId || !draftUserId || editingMessageId) return;
    const key = `1GO_ROOM_DRAFT:${draftUserId}:${roomId}`;
    if (draftLoadedKeyRef.current !== key) return;
    const value = messageText;
    if (value.trim()) {
      void Promise.all([
        AsyncStorage.setItem(key, value),
        setOfflinePreference(draftUserId, `room_draft:${roomId}`, value),
      ]).catch((error) =>
        console.warn("[1Go Room Chat] Could not save room draft:", error),
      );
    } else {
      void Promise.all([
        AsyncStorage.removeItem(key),
        setOfflinePreference(draftUserId, `room_draft:${roomId}`, ""),
      ]).catch(() => undefined);
    }
  }, [roomId, draftUserId, messageText, editingMessageId]);

  const [replyingTo, setReplyingTo] = useState<RoomReplySnapshot | null>(null);

  const [mentionMembers, setMentionMembers] = useState<MentionMember[]>([]);
  const [recording, setRecording] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [voiceDraft, setVoiceDraft] = useState<{
    uri: string;
    durationSeconds: number;
  } | null>(null);
  const [sendingVoiceDraft, setSendingVoiceDraft] = useState(false);
  const recordingActionInProgressRef = useRef(false);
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

  useEffect(() => {
    if (isMember !== true) {
      setCallRequestVisible(false);
      setIncomingCallRequest(null);
    }
  }, [isMember]);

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
  // Keep the composer mounted from the first room render while membership is
  // being confirmed. Its controls remain disabled until the server confirms
  // that this account may send; confirmed non-members still see the join page.
  const showRoomComposer = canSendRoomMessages || isMember === null;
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

  const visibleMessages = useMemo(() => {
    const cutoff = historyCutoffAt ? Date.parse(historyCutoffAt) : 0;
    const viewerId = draftUserId || userIdRef.current;
    const withDeliveryTimeout = messages.map((message) => {
      const pending =
        message.deliveryStatus === "queued" ||
        message.deliveryStatus === "sending";
      const queuedAt = Date.parse(
        String(message.deliveryQueuedAt || message.createdAt || ""),
      );
      if (
        pending &&
        Number.isFinite(queuedAt) &&
        expiryClock - queuedAt >= ROOM_DELIVERY_RETRY_GRACE_MS
      ) {
        return {
          ...message,
          deliveryStatus: "failed" as const,
          deliveryRetryRequired: true,
        };
      }
      return message;
    });
    return withDeliveryTimeout.filter((message) => {
      // Join events are stored once for the room, but are not shown to the
      // member who caused that event. This also covers admin-approved joins.
      if (viewerId && isOwnMemberJoinedEvent(message, viewerId)) return false;
      if (hiddenMessageIds.has(message.id)) return false;
      const activityMetadata = normalizeRoomActivityMetadata(message);
      if (
        activityMetadata.systemEvent === "room_disappearing_settings_changed" &&
        activityMetadata.scope !== "room"
      ) {
        const roomDefaultDuration = Number(
          room?.disappearing_messages_duration_seconds ??
            room?.disappearingMessagesDurationSeconds ??
            0,
        );
        if (roomDefaultDuration <= 0) return false;
      }
      let expiresAtMs = Date.parse(String(message.expiresAt || ""));
      if (!Number.isFinite(expiresAtMs) && !message.hasPersonalExpiryOverride) {
        const duration = Number(
          message.disappearingDefaultDurationSeconds || 0,
        );
        const createdAtMs = Date.parse(message.createdAt || "");
        if (duration > 0 && Number.isFinite(createdAtMs))
          expiresAtMs = createdAtMs + duration * 1000;
      }
      if (Number.isFinite(expiresAtMs) && expiresAtMs <= expiryClock)
        return false;
      if (!cutoff) return true;
      const createdAt = Date.parse(message.createdAt);
      return Number.isFinite(createdAt) && createdAt >= cutoff;
    });
  }, [
    draftUserId,
    expiryClock,
    hiddenMessageIds,
    historyCutoffAt,
    messages,
    room,
  ]);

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
    const messageItems: RoomTimelineItem[] = [];
    for (let index = 0; index < visibleMessages.length; index += 1) {
      const message = visibleMessages[index];
      const groupId = getRoomMediaGroupId(message);
      const grouped: ChatMessage[] = [message];
      if (groupId) {
        let nextIndex = index + 1;
        while (
          nextIndex < visibleMessages.length &&
          getRoomMediaGroupId(visibleMessages[nextIndex]) === groupId
        ) {
          grouped.push(visibleMessages[nextIndex]);
          nextIndex += 1;
        }
      }
      if (grouped.length > 1 && groupId) {
        grouped.sort(
          (a, b) =>
            Number(a.attachmentMetadata?.mediaGroupIndex || 0) -
            Number(b.attachmentMetadata?.mediaGroupIndex || 0),
        );
        messageItems.push({
          kind: "mediaGroup",
          key: `media-group:${groupId}`,
          timestamp: Date.parse(message.createdAt) || 0,
          messages: grouped,
        });
        index += grouped.length - 1;
      } else {
        messageItems.push({
          kind: "message",
          key: `message:${message.id}`,
          timestamp: Date.parse(message.createdAt) || 0,
          message,
        });
      }
    }
    const items: RoomTimelineItem[] = [
      ...messageItems,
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
    items.sort(
      (a, b) => a.timestamp - b.timestamp || a.key.localeCompare(b.key),
    );
    if (unreadMessageId && !hasSavedRoomScrollPosition) {
      const unreadIndex = items.findIndex((entry) =>
        entry.kind === "message"
          ? entry.message.id === unreadMessageId
          : entry.kind === "mediaGroup"
            ? entry.messages.some((message) => message.id === unreadMessageId)
            : false,
      );
      if (unreadIndex >= 0) {
        const target = items[unreadIndex];
        items.splice(unreadIndex, 0, {
          kind: "unread",
          key: `unread:${unreadMessageId}`,
          timestamp: target.timestamp - 0.001,
        });
      }
    }
    return items;
  }, [
    room,
    roomEvents,
    roomPolls,
    visibleMessages,
    unreadMessageId,
    hasSavedRoomScrollPosition,
  ]);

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
          "disappearing_messages_duration_seconds",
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
          event: "*",
          schema: "public",
          table: "notifications",
          filter: userIdRef.current
            ? `user_id=eq.${userIdRef.current}`
            : "user_id=eq.00000000-0000-0000-0000-000000000000",
        },
        (payload) => {
          const row = payload.new as Record<string, any>;
          if (
            String(row.room_id || "") !== roomId ||
            !row.room_message_id ||
            !["reply", "mention"].includes(String(row.type || "")) ||
            row.read_at
          )
            return;
          const item: RoomHighlightNotification = {
            id: String(row.id || `live-${row.type}-${row.room_message_id}`),
            messageId: String(row.room_message_id),
            kind: row.type === "mention" ? "mention" : "reply",
            createdAt: String(row.created_at || new Date().toISOString()),
          };
          setRoomHighlights((current) => {
            if (
              current.some(
                (existing) =>
                  existing.id === item.id ||
                  (existing.messageId === item.messageId &&
                    existing.kind === item.kind),
              )
            )
              return current;
            return [item, ...current].sort((a, b) =>
              b.createdAt.localeCompare(a.createdAt),
            );
          });
        },
      )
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
      const index = timelineItems.findIndex((entry) =>
        entry.kind === "message"
          ? entry.message.id === messageId
          : entry.kind === "mediaGroup"
            ? entry.messages.some((message) => message.id === messageId)
            : false,
      );
      if (index < 0) return;

      // A quoted-message tap is an explicit navigation action. It may override
      // the short release window left by a previous drag, while ordinary
      // realtime updates remain blocked by the scroll-coordination guards.
      if (roomScrollReleaseTimerRef.current) {
        clearTimeout(roomScrollReleaseTimerRef.current);
        roomScrollReleaseTimerRef.current = null;
      }
      roomScrollGestureActiveRef.current = false;
      roomScrollUserInteractedRef.current = true;
      roomRestoreFollowLatestRef.current = false;
      roomScrollRestoreAppliedRef.current = true;
      initialScrollDoneRef.current = true;

      setHighlightedMessageId(messageId);
      if (highlightedMessageTimeoutRef.current) {
        clearTimeout(highlightedMessageTimeoutRef.current);
      }
      pendingRoomScrollIndexRef.current = {
        index,
        animated: true,
        viewPosition: 0.4,
      };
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
      if (isMember !== true) {
        Alert.alert(
          "Join the room",
          "You must be an active room member to vote.",
        );
        return;
      }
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
    [isMember, loadRoomActivities],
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
      if (isMember !== true) {
        Alert.alert(
          "Join the room",
          "You must be an active room member to RSVP.",
        );
        return;
      }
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
    [isMember, loadRoomActivities],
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

  const loadProfiles = useCallback(
    async (ids: string[]) => {
      const uniqueIds = [
        ...new Set(ids.filter(Boolean).map((id) => String(id))),
      ];
      if (!uniqueIds.length) return;

      const currentUserId = userIdRef.current;
      if (currentUserId && profileCacheOwnerRef.current !== currentUserId) {
        // Never carry one account's participant snapshots into another account.
        profileCacheRef.current = {};
        profileFetchedAtRef.current.clear();
        profileFetchInFlightRef.current.clear();
        profileCacheHydrationRef.current = null;
        profileCacheOwnerRef.current = currentUserId;
      }

      if (currentUserId) {
        const hydrationKey = `${currentUserId}:${roomId}`;
        if (profileCacheHydrationRef.current?.key !== hydrationKey) {
          const promise = getCachedRecord<Record<string, ProfileData>>(
            currentUserId,
            `room_profiles:${roomId}`,
            "meta",
          )
            .then((saved) => {
              const localProfiles = saved?.data;
              if (
                localProfiles &&
                typeof localProfiles === "object" &&
                !Array.isArray(localProfiles)
              ) {
                profileCacheRef.current = {
                  ...(localProfiles as Record<string, ProfileData>),
                  ...profileCacheRef.current,
                };
              }
            })
            .catch((error) => {
              console.warn(
                "[1Go Room Chat] Local participant profiles could not be restored:",
                error,
              );
            });
          profileCacheHydrationRef.current = { key: hydrationKey, promise };
        }
        const profileHydration = profileCacheHydrationRef.current;
        if (profileHydration) await profileHydration.promise;
      }

      const refreshProfiles = async (requestedIds: string[]) => {
        const fetchIds = requestedIds.filter(
          (id) => !profileFetchInFlightRef.current.has(id),
        );
        if (!fetchIds.length) return;
        fetchIds.forEach((id) => profileFetchInFlightRef.current.add(id));
        try {
          const network = await getOfflineNetworkState().catch(() => ({
            isOnline: false,
          }));
          if (!network.isOnline) return;
          const { data, error } = await supabase
            .from("profiles")
            .select("*")
            .in("id", fetchIds);
          if (error) throw error;
          if (currentUserId && userIdRef.current !== currentUserId) return;

          const nextProfiles = { ...profileCacheRef.current };
          const refreshedIds = new Set<string>();
          for (const profile of data || []) {
            if (!profile?.id) continue;
            const id = String(profile.id);
            nextProfiles[id] = profile;
            refreshedIds.add(id);
            profileFetchedAtRef.current.set(id, Date.now());
          }
          profileCacheRef.current = nextProfiles;

          if (currentUserId && refreshedIds.size) {
            // Persist only the public identity fields needed by Room Chat, not
            // private profile fields. Raw storage paths are retained, never signed URLs.
            const durableProfiles = Object.fromEntries(
              Object.entries(nextProfiles)
                .slice(-250)
                .map(([id, profile]) => {
                  const avatar = getProfileAvatar(profile);
                  const isSignedProfileUrl = Boolean(
                    avatar &&
                    /\/storage\/v1\/object\/(?:sign|authenticated)\/profile-media\//i.test(
                      avatar,
                    ),
                  );
                  return [
                    id,
                    {
                      id,
                      display_name: pickString(profile, [
                        "display_name",
                        "name",
                        "full_name",
                        "first_name",
                      ]),
                      name: pickString(profile, ["name"], ""),
                      full_name: pickString(profile, ["full_name"], ""),
                      first_name: pickString(profile, ["first_name"], ""),
                      username: getProfileUsername(profile),
                      profile_photo_url: isSignedProfileUrl ? null : avatar,
                      verified: Boolean(profile.verified),
                    },
                  ];
                }),
            );
            void cacheRecord(
              currentUserId,
              `room_profiles:${roomId}`,
              "meta",
              durableProfiles,
            ).catch((cacheError) =>
              console.warn(
                "[1Go Room Chat] Participant profile snapshot could not be saved:",
                cacheError,
              ),
            );
          }

          if (refreshedIds.size && mountedRef.current) {
            // Refresh visible sender labels without replacing the message list or
            // touching media URLs/scroll position. Avatar paths are hydrated separately.
            setMessages((current) => {
              let changed = false;
              const next = current.map((message) => {
                if (message.isAnonymous || message.senderId === currentUserId)
                  return message;
                const profile = profileCacheRef.current[message.senderId];
                if (!profile || !refreshedIds.has(message.senderId))
                  return message;
                const senderName = getProfileName(profile);
                const senderUsername = getProfileUsername(profile);
                if (
                  message.senderName === senderName &&
                  message.senderUsername === senderUsername
                )
                  return message;
                changed = true;
                return { ...message, senderName, senderUsername };
              });
              return changed ? next : current;
            });
          }
        } catch (error: any) {
          console.warn(
            "[1Go Room Chat] Participant profile refresh failed:",
            error?.message || error,
          );
        } finally {
          fetchIds.forEach((id) => profileFetchInFlightRef.current.delete(id));
        }
      };

      const missingIds = uniqueIds.filter((id) => !profileCacheRef.current[id]);
      if (missingIds.length) {
        // New senders need an initial profile before their message row is mapped.
        await refreshProfiles(missingIds);
      }

      const now = Date.now();
      const staleCachedIds = uniqueIds.filter((id) => {
        if (!profileCacheRef.current[id] || missingIds.includes(id))
          return false;
        const lastFetchedAt = profileFetchedAtRef.current.get(id) || 0;
        return now - lastFetchedAt >= 5 * 60 * 1000;
      });
      if (staleCachedIds.length) {
        // Existing names/photos paint from SQLite immediately; fresh profile data
        // is then fetched in the background rather than blocking the conversation.
        void refreshProfiles(staleCachedIds);
      }
    },
    [roomId],
  );

  /* ------------------------------------------------------------------------ */
  /* Media URL                                                                 */
  /* ------------------------------------------------------------------------ */

  const createMediaUrl = useCallback(
    async (
      mediaPath: string | null,
      warmImage = true,
      expiresInSeconds = SIGNED_URL_SECONDS,
    ) => {
      if (!mediaPath) {
        return null;
      }

      const storageUrlMatch = mediaPath.match(
        new RegExp(
          `/storage/v1/object/(?:public|sign|authenticated)/${STORAGE_BUCKET}/(.+)$`,
          "i",
        ),
      );
      if (/^https?:\/\//i.test(mediaPath) && !storageUrlMatch) {
        return mediaPath;
      }
      const storagePath = storageUrlMatch
        ? decodeURIComponent(storageUrlMatch[1].split("?")[0])
        : mediaPath.replace(/^\/+/, "");

      const { data, error } = await supabase.storage
        .from(STORAGE_BUCKET)
        .createSignedUrl(storagePath, expiresInSeconds);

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

        const storageUrlMatch = rawAvatar.match(
          new RegExp(
            `/storage/v1/object/(?:public|sign|authenticated)/${PROFILE_MEDIA_BUCKET}/(.+)$`,
            "i",
          ),
        );
        if (
          /^(?:https?:|file:|content:|data:)/i.test(rawAvatar) &&
          !storageUrlMatch
        ) {
          return;
        }
        let storagePath = storageUrlMatch
          ? storageUrlMatch[1].split("?")[0]
          : rawAvatar.replace(/^\/+/, "");
        try {
          storagePath = decodeURIComponent(storagePath);
        } catch {
          // Keep the unescaped path if it is not URI encoded.
        }

        try {
          const { data, error } = await supabase.storage
            .from(PROFILE_MEDIA_BUCKET)
            .createSignedUrl(storagePath, PROFILE_MEDIA_SIGNED_SECONDS);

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
      const normalizedActivityMetadata = normalizeRoomActivityMetadata(row);

      const adminDeletedAt =
        typeof row.admin_deleted_at === "string" ? row.admin_deleted_at : null;
      const deletedAt =
        typeof row.deleted_at === "string" ? row.deleted_at : null;
      const mediaPath =
        !deletedAt && typeof row.media_url === "string" && row.media_url.trim()
          ? row.media_url.trim()
          : null;

      return {
        id: String(row.id),

        roomId: String(row.room_id || roomId),

        senderId,

        senderName: Boolean(row.is_anonymous || decodedBody.isAnonymous)
          ? senderId === currentUserId
            ? "You"
            : "Anonymous"
          : senderId === currentUserId
            ? "You"
            : getProfileName(profile),

        senderUsername: Boolean(row.is_anonymous || decodedBody.isAnonymous)
          ? null
          : senderId === currentUserId
            ? null
            : getProfileUsername(profile),

        senderAvatar: Boolean(row.is_anonymous || decodedBody.isAnonymous)
          ? null
          : getProfileAvatar(profile),
        isAnonymous: Boolean(row.is_anonymous || decodedBody.isAnonymous),
        viewOnce: !deletedAt && Boolean(row.view_once),
        editedAt: deletedAt
          ? null
          : decodedBody.editedAt ||
            (typeof row.edited_at === "string" ? row.edited_at : null),
        deletedAt,

        messageType: adminDeletedAt
          ? "admin_deleted"
          : deletedAt
            ? "deleted"
            : [
                  "member_joined",
                  "room_admin_role_changed",
                  "room_disappearing_settings_changed",
                ].includes(String(normalizedActivityMetadata.systemEvent || ""))
              ? "system"
              : String(row.message_type || "text"),

        messageBody: deletedAt ? null : decodedBody.body,
        attachmentKind:
          !deletedAt &&
          (row.attachment_kind === "document" ||
            row.attachment_kind === "location")
            ? row.attachment_kind
            : null,
        attachmentMetadata:
          !deletedAt && Object.keys(normalizedActivityMetadata).length
            ? {
                ...normalizedActivityMetadata,
                ...(decodedBody.forwardedFrom
                  ? { forwardedFrom: decodedBody.forwardedFrom }
                  : {}),
              }
            : !deletedAt && decodedBody.forwardedFrom
              ? { forwardedFrom: decodedBody.forwardedFrom }
              : null,
        isPinned: !deletedAt && Boolean(row.is_pinned),
        adminDeletedAt,

        mediaPath,

        mediaUrl: null,
        mediaSizeBytes:
          Number(
            row.media_size_bytes ||
              row.attachment_metadata?.sizeBytes ||
              row.attachment_metadata?.size ||
              0,
          ) || undefined,

        createdAt: String(row.created_at || new Date().toISOString()),
        expiresAt: typeof row.expires_at === "string" ? row.expires_at : null,
        disappearingDefaultDurationSeconds: Math.max(
          0,
          Number(
            row.disappearing_default_duration_seconds ??
              row.disappearingDefaultDurationSeconds ??
              0,
          ) || 0,
        ),
        replyToId: decodedBody.replyToId,
        replyTo: decodedBody.replyToSnapshot,
        mentions: decodedBody.mentions,
        audioDuration:
          typeof row.audio_duration_ms === "number"
            ? Math.max(0, Math.round(row.audio_duration_ms / 1000))
            : undefined,
      };
    },
    [roomId],
  );

  const hydrateRoomMessageExpirations = useCallback(
    async (
      items: ChatMessage[],
      currentUserId: string,
    ): Promise<ChatMessage[]> => {
      const ids = items
        .filter(
          (item) =>
            !item.viewOnce &&
            !item.id.startsWith("local-") &&
            !item.id.startsWith("optimistic-"),
        )
        .map((item) => item.id);
      if (!roomId || !currentUserId || !ids.length) return items;
      const expirationById = new Map<string, string | null>();
      try {
        const { data, error } = await (supabase as any)
          .from("room_message_user_expirations")
          .select("message_id,expires_at")
          .eq("room_id", roomId)
          .eq("user_id", currentUserId)
          .in("message_id", ids);
        if (error) throw error;
        for (const row of data || []) {
          expirationById.set(
            String(row.message_id),
            row.expires_at ? String(row.expires_at) : null,
          );
        }
      } catch (error) {
        console.warn(
          "[1Go Room Chat] Personal disappearing-message expiry could not be loaded:",
          error instanceof Error ? error.message : error,
        );
      }
      return items.map((item) => {
        if (expirationById.has(item.id)) {
          return {
            ...item,
            expiresAt: expirationById.get(item.id) ?? null,
            hasPersonalExpiryOverride: true,
          };
        }
        if (item.expiresAt) return item;
        const duration = Number(item.disappearingDefaultDurationSeconds || 0);
        const createdAt = Date.parse(item.createdAt);
        return duration > 0 && Number.isFinite(createdAt)
          ? {
              ...item,
              expiresAt: new Date(createdAt + duration * 1000).toISOString(),
            }
          : item;
      });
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
        return {
          ...message,
          replyTo: message.replyTo || {
            id: message.replyToId,
            senderName: "Original message",
            messageBody: "Message",
            messageType: "text",
          },
        };
      }

      return {
        ...message,
        replyTo: buildRoomReplySnapshot(target),
      };
    });
  }, []);

  /* ------------------------------------------------------------------------ */
  /* Background image hydration                                               */
  /* ------------------------------------------------------------------------ */

  const hydrateImageMessages = useCallback(
    async (messageList: ChatMessage[]) => {
      const currentUserId = userIdRef.current;
      if (!currentUserId || !roomId || !messageList.length) return;
      try {
        const candidates = messageList.filter(
          (message) =>
            !message.viewOnce &&
            (message.messageType === "image" ||
              message.messageType === "video" ||
              message.messageType === "audio" ||
              message.attachmentKind === "document"),
        );
        const restored: Record<string, string> = {};
        const legacyKey = `${ROOM_MEDIA_CACHE_PREFIX}${currentUserId}:${roomId}`;
        const legacyRaw = await AsyncStorage.getItem(legacyKey).catch(
          () => null,
        );
        let legacyIndex: Record<string, string> = {};
        if (legacyRaw) {
          try {
            legacyIndex = JSON.parse(legacyRaw) as Record<string, string>;
          } catch {
            // A damaged legacy index must not block restoration from SQLite.
            legacyIndex = {};
          }
        }

        // The existing account-specific encrypted media index is authoritative.
        // No second AsyncStorage media index or thumbnail-file cache is created.
        await Promise.all(
          candidates.map(async (message) => {
            try {
              const stored = await getStoredMedia(
                currentUserId,
                `room:${roomId}:${message.id}`,
              );
              if (stored) {
                restored[message.id] = stored.localUri;
                return;
              }

              // One-way compatibility migration for files downloaded by the
              // previous screen version. New downloads never write this index.
              const legacyUri = legacyIndex[message.id];
              if (!legacyUri || !isRoomMediaLocalUri(legacyUri)) return;
              const info = await FileSystem.getInfoAsync(legacyUri);
              if (!info.exists || info.isDirectory) return;
              const fileName = String(
                message.attachmentMetadata?.name ||
                  `${message.messageType}-${message.id}`,
              );
              const durable = await persistMediaForOffline(currentUserId, {
                mediaKey: `room:${roomId}:${message.id}`,
                uri: legacyUri,
                mimeType: getRoomAttachmentMimeType(
                  fileName,
                  message.attachmentMetadata?.mimeType,
                ),
                pinned: true,
              });
              restored[message.id] = durable.localUri;
            } catch {
              // A missing/expired local file must not prevent chat history loading.
            }
          }),
        );

        if (
          !mountedRef.current ||
          userIdRef.current !== currentUserId ||
          !Object.keys(restored).length
        )
          return;
        setDownloadedRoomMediaUris((current) => ({ ...current, ...restored }));
        setMessages((current) =>
          current.map((message) =>
            restored[message.id] && !message.viewOnce
              ? { ...message, mediaUrl: restored[message.id] }
              : message,
          ),
        );
      } catch (error) {
        console.warn("Room downloaded-media restore failed:", error);
      }
    },
    [roomId],
  );

  const cacheRoomVoiceNoteOffline = useCallback(
    async (item: ChatMessage) => {
      const currentUserId = userIdRef.current;
      if (!currentUserId || !roomId || item.viewOnce || !item.mediaPath) return;
      try {
        const mediaKey = `room:${roomId}:${item.id}`;
        const existing = await getStoredMedia(currentUserId, mediaKey);
        const stored =
          existing ||
          (await persistMediaForOffline(currentUserId, {
            mediaKey,
            uri:
              item.mediaUrl ||
              (await createMediaUrl(
                item.mediaPath,
                false,
                SIGNED_URL_SECONDS,
              )) ||
              "",
            mimeType: String(item.attachmentMetadata?.mimeType || "audio/mp4"),
            pinned: false,
          }));
        if (userIdRef.current !== currentUserId || !stored?.localUri) return;
        setDownloadedRoomMediaUris((current) => ({
          ...current,
          [item.id]: stored.localUri,
        }));
        setMessages((current) =>
          current.map((message) =>
            message.id === item.id && !message.viewOnce
              ? { ...message, mediaUrl: stored.localUri }
              : message,
          ),
        );
      } catch (error) {
        console.warn(
          "[1Go Offline] Room voice note could not be retained after playback:",
          error,
        );
      }
    },
    [createMediaUrl, roomId],
  );

  const audioUrlAttemptedRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    let active = true;
    const pendingAudio = visibleMessages.filter(
      (message) =>
        message.messageType === "audio" &&
        !message.viewOnce &&
        Boolean(message.mediaPath) &&
        !message.mediaUrl &&
        !audioUrlAttemptedRef.current.has(message.id),
    );
    pendingAudio.forEach((message) =>
      audioUrlAttemptedRef.current.add(message.id),
    );
    if (!pendingAudio.length || !roomId || !userIdRef.current) {
      return () => {
        active = false;
      };
    }
    void (async () => {
      const resolved = await Promise.all(
        pendingAudio.map(async (message) => {
          try {
            const url = await createMediaUrl(
              message.mediaPath,
              false,
              SIGNED_URL_SECONDS,
            );
            return url ? ([message.id, url] as const) : null;
          } catch (error) {
            console.warn(
              "Could not prepare room voice-message playback:",
              error,
            );
            return null;
          }
        }),
      );
      if (!active) return;
      const updates = resolved.filter(
        (entry): entry is readonly [string, string] => Boolean(entry),
      );
      if (updates.length) {
        setMessages((current) =>
          current.map((message) => {
            const entry = updates.find(
              ([messageId]) => messageId === message.id,
            );
            return entry && !message.mediaUrl
              ? { ...message, mediaUrl: entry[1] }
              : message;
          }),
        );
      }
    })();
    return () => {
      active = false;
    };
  }, [visibleMessages, roomId, createMediaUrl]);

  useEffect(() => {
    let active = true;
    const replyPreviewCandidates: ChatMessage[] = visibleMessages
      .map((message) => message.replyTo)
      .filter((reply): reply is RoomReplySnapshot =>
        Boolean(reply && !reply.viewOnce),
      )
      .filter(
        (reply) =>
          (reply.messageType === "image" && Boolean(reply.mediaPath)) ||
          (reply.messageType === "video" && Boolean(reply.thumbnailPath)),
      )
      .map((reply) => ({
        id: reply.id,
        roomId,
        senderId: "",
        senderName: reply.senderName,
        senderUsername: null,
        senderAvatar: null,
        messageType: "image",
        messageBody: null,
        mediaPath:
          reply.messageType === "video"
            ? reply.thumbnailPath || null
            : reply.mediaPath || null,
        mediaUrl: null,
        createdAt: "",
      }));
    const previewSourceById = new Map<string, ChatMessage>();
    for (const candidate of [...visibleMessages, ...replyPreviewCandidates]) {
      if (
        candidate.messageType === "image" &&
        !candidate.viewOnce &&
        !candidate.mediaUrl &&
        candidate.mediaPath &&
        !mediaPreviewAttemptedRef.current.has(candidate.id)
      ) {
        previewSourceById.set(candidate.id, candidate);
      }
    }
    const pending = [...previewSourceById.values()];
    pending.forEach((message) =>
      mediaPreviewAttemptedRef.current.add(message.id),
    );
    if (!pending.length || !roomId) {
      return () => {
        active = false;
      };
    }
    void (async () => {
      const updates: Record<string, string> = {};
      for (const message of pending) {
        try {
          const raw = String(message.mediaPath || "");
          const match = raw.match(
            new RegExp(
              `/storage/v1/object/(?:public|sign|authenticated)/${STORAGE_BUCKET}/(.+)$`,
              "i",
            ),
          );
          if (/^https?:\/\//i.test(raw) && !match) continue;
          const objectPath = match
            ? decodeURIComponent(match[1].split("?")[0])
            : raw.replace(/^\/+/, "");
          if (!objectPath) continue;
          const storage = supabase.storage.from(STORAGE_BUCKET) as any;
          const { data, error } = await storage.createSignedUrl(
            objectPath,
            60 * 60,
            {
              transform: {
                width: 320,
                height: 220,
                resize: "contain",
                quality: 40,
              },
            },
          );
          if (!error && data?.signedUrl) updates[message.id] = data.signedUrl;
        } catch {
          // A missing transformed preview never blocks opening the original.
        }
      }
      if (active && Object.keys(updates).length) {
        setMediaPreviewUrls((current) => ({ ...current, ...updates }));
      }
    })();
    return () => {
      active = false;
    };
  }, [visibleMessages, roomId]);

  // Room messages are durable rows in the existing account-specific encrypted
  // SQLite database. Do not duplicate the conversation into AsyncStorage or a
  // second generic offline_records snapshot.
  useEffect(() => {
    const currentUserId = userIdRef.current;
    if (!currentUserId || !roomId) return;
    let active = true;
    void (async () => {
      try {
        await cacheRecord(currentUserId, `room_meta:${roomId}`, "meta", {
          room,
          roomName,
          roomDescription,
          participantCount,
          historyCutoffAt,
          isMember: Boolean(isMember),
          isRoomAdmin,
          joinRequestStatus,
          imageUrl: roomImage,
        });
        if (!active) return;
        const durableMessages = messages
          .slice(-MAX_MESSAGES)
          .map((message) => ({
            ...message,
            // Never persist a signed remote URL; explicitly downloaded media is
            // restored from the existing offline media store.
            mediaUrl:
              message.mediaUrl?.startsWith("file://") ||
              message.mediaUrl?.startsWith("content://")
                ? message.mediaUrl
                : null,
          }));
        await saveRoomChatLocalMessages(currentUserId, roomId, durableMessages);
      } catch (error) {
        console.warn(
          "[1Go Offline] Room chat local persistence failed:",
          error,
        );
      }
    })();
    return () => {
      active = false;
    };
  }, [
    roomId,
    room,
    roomName,
    roomDescription,
    participantCount,
    historyCutoffAt,
    isMember,
    isRoomAdmin,
    joinRequestStatus,
    roomImage,
    messages,
  ]);

  const broadcastRoomReceiptChanges = useCallback(
    (messageIds: string[]) => {
      const channel = channelRef.current;
      const currentUserId = userIdRef.current;
      const ids = Array.from(new Set(messageIds.filter(Boolean))).slice(
        -MAX_MESSAGES,
      );
      if (!channel || !currentUserId || !ids.length) return;
      void channel
        .send({
          type: "broadcast",
          event: "room_message_receipt_changed",
          payload: {
            room_id: roomId,
            user_id: currentUserId,
            message_ids: ids,
            changed_at: Date.now(),
          },
        })
        .catch((error: unknown) => {
          console.warn("[1Go Room Chat] Receipt broadcast failed:", error);
        });
    },
    [roomId],
  );

  /* ------------------------------------------------------------------------ */
  /* Load room                                                                */
  /* ------------------------------------------------------------------------ */

  const loadRoom = useCallback(
    async (currentUserId: string, options?: { preserveViewport?: boolean }) => {
      // Opening/retrying a room starts a single coordinated restoration. A
      // focus refresh, however, must preserve the reader's current viewport.
      const preserveViewport = options?.preserveViewport === true;
      if (!preserveViewport) {
        initialScrollDoneRef.current = false;
        roomScrollRestoreAppliedRef.current = false;
        hasRestoredRoomDataRef.current = false;
        roomInitialLoadReadyRef.current = false;
        roomScrollUserInteractedRef.current = false;
        roomScrollGestureActiveRef.current = false;
        roomRestoreFollowLatestRef.current = false;
        roomScrollOffsetRef.current = 0;
        restoredRoomDistanceFromBottomRef.current = null;
        restoredLegacyRoomScrollOffsetRef.current = null;
        setHasSavedRoomScrollPosition(false);
        setRoomScrollRestoreReady(false);
        pendingRoomScrollIndexRef.current = null;
        olderRoomHistoryCursorRef.current = null;
        olderRoomHistoryInFlightRef.current = false;
        setHasMoreHistory(false);
        setLoadingOlderMessages(false);
        if (roomScrollReleaseTimerRef.current) {
          clearTimeout(roomScrollReleaseTimerRef.current);
          roomScrollReleaseTimerRef.current = null;
        }
      }
      let persistedMessages: ChatMessage[] = [];
      try {
        const readLocalRoomSnapshot = async () => {
          const [
            localMessages,
            meta,
            legacyPosition,
            sqliteScrollPosition,
            legacyScrollPositionRaw,
            localViewOnceAuditRaw,
          ] = await Promise.all([
            readRoomChatLocalMessages(
              currentUserId,
              roomId,
              MAX_LOCAL_RESTORE_MESSAGES,
            ),
            getCachedRecord<Record<string, any>>(
              currentUserId,
              `room_meta:${roomId}`,
              "meta",
            ),
            getFeedPosition(currentUserId, `room_chat:${roomId}`),
            getOfflinePreference<RoomScrollPositionPreference | null>(
              currentUserId,
              roomScrollPreferenceKey(roomId),
              null,
            ).catch(() => null),
            // Read the former AsyncStorage key only as a one-time migration
            // fallback. All new durable scroll writes go to SQLite below.
            AsyncStorage.getItem(
              legacyRoomScrollPositionKey(currentUserId, roomId),
            ).catch(() => null),
            AsyncStorage.getItem(
              roomViewOnceAuditKey(currentUserId, roomId),
            ).catch(() => null),
          ]);
          let savedPosition: RoomScrollPositionPreference | null = null;
          const validStoredPosition = (
            value: unknown,
          ): RoomScrollPositionPreference | null => {
            if (!value || typeof value !== "object") return null;
            const candidate = value as Record<string, unknown>;
            const offset = Number(candidate.offsetY);
            const distance = Number(candidate.distanceFromBottom);
            if (candidate.wasAtLatest === true) {
              return {
                offsetY: Number.isFinite(offset) ? Math.max(0, offset) : 0,
                wasAtLatest: true,
              };
            }
            if (Number.isFinite(offset) && offset >= 0) {
              return { offsetY: offset, wasAtLatest: false };
            }
            if (Number.isFinite(distance) && distance >= 0) {
              // Backward compatibility with the first room-scroll format.
              return { wasAtLatest: false, distanceFromBottom: distance };
            }
            return null;
          };

          // Prefer the same encrypted SQLite preference store used by Private
          // Chat. The old AsyncStorage value is consulted only for migration.
          savedPosition = validStoredPosition(sqliteScrollPosition);
          if (!savedPosition && legacyScrollPositionRaw) {
            try {
              savedPosition = validStoredPosition(
                JSON.parse(legacyScrollPositionRaw),
              );
              if (savedPosition) {
                void setOfflinePreference(
                  currentUserId,
                  roomScrollPreferenceKey(roomId),
                  { ...savedPosition, savedAt: Date.now() },
                )
                  .then(() =>
                    AsyncStorage.removeItem(
                      legacyRoomScrollPositionKey(currentUserId, roomId),
                    ),
                  )
                  .catch((migrationError) =>
                    console.warn(
                      "[1Go Room Chat] Legacy scroll position could not be migrated to SQLite:",
                      migrationError,
                    ),
                  );
              }
            } catch {
              // Ignore malformed legacy storage; use the older feed-position
              // record below when one is available.
            }
          }
          if (
            !savedPosition &&
            legacyPosition &&
            Number.isFinite(Number(legacyPosition.offsetY))
          ) {
            savedPosition = {
              offsetY: Math.max(0, Number(legacyPosition.offsetY)),
              wasAtLatest: false,
            };
          }
          let localViewOnceAuditMessages: ChatMessage[] = [];
          if (localViewOnceAuditRaw) {
            try {
              const parsed = JSON.parse(localViewOnceAuditRaw);
              if (Array.isArray(parsed)) {
                localViewOnceAuditMessages = parsed
                  .filter(
                    (record: any) =>
                      record &&
                      record.roomId === roomId &&
                      record.viewOnce === true &&
                      typeof record.id === "string" &&
                      typeof record.senderId === "string" &&
                      typeof record.createdAt === "string",
                  )
                  .map((record: any): ChatMessage => ({
                    id: record.id,
                    roomId,
                    senderId: record.senderId,
                    senderName:
                      record.senderId === currentUserId
                        ? "You"
                        : record.senderName || "Member",
                    senderUsername: record.senderUsername || null,
                    senderAvatar: record.senderAvatar || null,
                    isAnonymous: record.isAnonymous === true,
                    messageType: record.messageType || "text",
                    messageBody: null,
                    mediaPath: null,
                    mediaUrl: null,
                    attachmentMetadata: null,
                    createdAt: record.createdAt,
                    viewOnce: true,
                    viewOnceAuditOnly: true,
                    viewedByMe: record.viewedByMe === true,
                    openedByRecipient: record.openedByRecipient === true,
                    isOptimistic: false,
                  }));
              }
            } catch (auditError) {
              console.warn(
                "[1Go Room Chat] Local View Once audit metadata could not be restored:",
                auditError,
              );
            }
          }
          return [
            localMessages,
            meta,
            savedPosition,
            localViewOnceAuditMessages,
          ] as const;
        };

        // Keep legacy migration/import running alongside the first SQLite read.
        // Existing rooms can therefore paint from their current encrypted cache
        // without waiting for one-time maintenance work to finish.
        const legacyRestorePromise = (async () => {
          await migrateLegacyRoomChatMessages(currentUserId, roomId).catch(
            (error) => {
              console.warn(
                "[1Go Offline] Legacy room records could not be migrated yet:",
                error,
              );
            },
          );

          // One-time import of the previous AsyncStorage snapshot. The old key
          // is removed only after eligible rows have been committed to SQLite.
          const legacySnapshotKey = `1go:room-chat-cache:v2:${currentUserId}:${roomId}`;
          const legacySnapshotRaw =
            await AsyncStorage.getItem(legacySnapshotKey);
          if (legacySnapshotRaw) {
            try {
              const legacySnapshot = JSON.parse(legacySnapshotRaw);
              const legacyMessages = Array.isArray(legacySnapshot?.messages)
                ? legacySnapshot.messages
                    .filter(
                      (message: any) =>
                        message && !message.viewOnce && !message.view_once,
                    )
                    .map((message: any) => ({
                      ...message,
                      mediaUrl:
                        message.mediaUrl?.startsWith("file://") ||
                        message.mediaUrl?.startsWith("content://")
                          ? message.mediaUrl
                          : null,
                    }))
                : [];
              if (legacyMessages.length) {
                await saveRoomChatLocalMessages(
                  currentUserId,
                  roomId,
                  legacyMessages,
                );
              }
              await AsyncStorage.removeItem(legacySnapshotKey);
            } catch (legacySnapshotError) {
              // Keep the legacy key when import fails; a later open can retry.
              console.warn(
                "[1Go Offline] Legacy room snapshot import was deferred:",
                legacySnapshotError,
              );
            }
          }
        })().catch((legacyRestoreError) => {
          console.warn(
            "[1Go Offline] Legacy room restore could not finish yet:",
            legacyRestoreError,
          );
        });

        let [localRows, sqliteMeta, savedPosition, localViewOnceAuditMessages] =
          await readLocalRoomSnapshot();
        // Match Private Chat's in-memory fast path for a leave/reopen flow.
        // The memory value is newer than an asynchronous preference read.
        const warmScrollPosition = roomScrollPositionCache.get(
          roomScrollPositionCacheKey(currentUserId, roomId),
        );
        if (!preserveViewport && warmScrollPosition) {
          savedPosition = {
            offsetY: warmScrollPosition.offsetY,
            wasAtLatest: warmScrollPosition.wasAtLatest,
          };
        }
        // On a first open after an upgrade, wait for migration only when there
        // is no current SQLite history to display, then read the imported rows.
        if (!localRows.length) {
          await legacyRestorePromise;
          [localRows, sqliteMeta, savedPosition, localViewOnceAuditMessages] =
            await readLocalRoomSnapshot();
          if (!preserveViewport && warmScrollPosition) {
            savedPosition = {
              offsetY: warmScrollPosition.offsetY,
              wasAtLatest: warmScrollPosition.wasAtLatest,
            };
          }
        }
        const sqliteHistoryCutoff =
          typeof sqliteMeta?.data?.historyCutoffAt === "string"
            ? Date.parse(sqliteMeta.data.historyCutoffAt)
            : 0;
        const mappedLocalMessages = localRows
          .filter((row) => row && !row.viewOnce && !row.view_once)
          .map((row) =>
            row.roomId === roomId && row.senderId
              ? (row as ChatMessage)
              : mapRow(row, currentUserId),
          )
          .filter(
            (message) =>
              !sqliteHistoryCutoff ||
              Date.parse(message.createdAt) >= sqliteHistoryCutoff,
          )
          .sort(
            (a, b) =>
              a.createdAt.localeCompare(b.createdAt) ||
              a.id.localeCompare(b.id),
          );

        // Paint the locally stored conversation and its content-free View Once
        // audit cards immediately. Expiry rows are reconciled just after this
        // first render rather than delaying the chat for a network round-trip.
        const localRestoredMessages = [
          ...mappedLocalMessages,
          ...localViewOnceAuditMessages,
        ].sort(
          (a, b) =>
            a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id),
        );
        if (!preserveViewport) {
          const savedDistance = Number(savedPosition?.distanceFromBottom);
          const savedOffset = Number(savedPosition?.offsetY);
          if (savedPosition?.wasAtLatest === true) {
            restoredRoomDistanceFromBottomRef.current = 0;
            restoredLegacyRoomScrollOffsetRef.current = null;
            setHasSavedRoomScrollPosition(true);
          } else if (Number.isFinite(savedOffset) && savedOffset >= 0) {
            restoredLegacyRoomScrollOffsetRef.current = savedOffset;
            restoredRoomDistanceFromBottomRef.current = null;
            setHasSavedRoomScrollPosition(true);
          } else if (Number.isFinite(savedDistance) && savedDistance >= 0) {
            restoredRoomDistanceFromBottomRef.current = savedDistance;
            restoredLegacyRoomScrollOffsetRef.current = null;
            setHasSavedRoomScrollPosition(true);
          } else {
            restoredRoomDistanceFromBottomRef.current = null;
            restoredLegacyRoomScrollOffsetRef.current = null;
            setHasSavedRoomScrollPosition(false);
          }

          if (localRestoredMessages.length) {
            hasRestoredRoomDataRef.current = true;
            setMessages(localRestoredMessages);
            setLoading(false);
            void hydrateImageMessages(mappedLocalMessages);
          }

          // Do not hold the message list transparent while waiting for personal
          // expiry RPCs or local receipt hydration. The local snapshot and saved
          // position are already available; those details reconcile afterward.
          if (localRestoredMessages.length || sqliteMeta?.data?.room) {
            roomInitialLoadReadyRef.current = true;
            requestAnimationFrame(() =>
              requestAnimationFrame(() =>
                restoreRoomInitialPositionRef.current?.(),
              ),
            );
          }
        }

        const expiryHydration = hydrateRoomMessageExpirations(
          mappedLocalMessages,
          currentUserId,
        );
        persistedMessages = (await expiryHydration)
          .filter(
            (message) =>
              (!sqliteHistoryCutoff ||
                Date.parse(message.createdAt) >= sqliteHistoryCutoff) &&
              (!message.expiresAt ||
                Date.parse(message.expiresAt) > Date.now()),
          )
          .sort(
            (a, b) =>
              a.createdAt.localeCompare(b.createdAt) ||
              a.id.localeCompare(b.id),
          );
        if (!preserveViewport) {
          const oldestCachedMessage = persistedMessages.find(
            (message) =>
              !message.viewOnce &&
              !message.isOptimistic &&
              !message.id.startsWith("local-") &&
              !message.id.startsWith("optimistic-"),
          );
          olderRoomHistoryCursorRef.current = oldestCachedMessage
            ? {
                created_at: oldestCachedMessage.createdAt,
                id: oldestCachedMessage.id,
              }
            : null;
          // Keep the pager available while offline too; its first step reads
          // cached history and only then decides whether a network page is needed.
          setHasMoreHistory(persistedMessages.length > 0);
        }
        if (sqliteMeta?.data) {
          const meta = sqliteMeta.data;
          // A background focus refresh must not replace already-visible room
          // identity with an older cached snapshot. It also must not clear the
          // verified membership state: doing so hides the composer until the
          // live query returns and can restart the focus refresh again.
          if (!preserveViewport) {
            if (meta.room) setRoom(meta.room as RoomData);
            if (
              meta.roomName &&
              String(meta.roomName).trim() !== FALLBACK_ROOM_NAME
            )
              setRoomName(String(meta.roomName));
            if (meta.roomDescription != null)
              setRoomDescription(String(meta.roomDescription));
            if (meta.imageUrl) setRoomImage(String(meta.imageUrl));
            if (Number.isFinite(Number(meta.participantCount)))
              setParticipantCount(Number(meta.participantCount));
            if (
              typeof meta.historyCutoffAt === "string" ||
              meta.historyCutoffAt === null
            )
              setHistoryCutoffAt(meta.historyCutoffAt);
            setJoinRequestStatus(
              meta.joinRequestStatus === "pending" ||
                meta.joinRequestStatus === "rejected"
                ? meta.joinRequestStatus
                : null,
            );
          }
          // Membership/admin access is never restored from SQLite. A fresh
          // route already starts with unknown membership; an in-place refresh
          // keeps the membership that was confirmed by the live server query.
          hasRestoredRoomDataRef.current = true;
        }
        if (!preserveViewport) {
          const savedDistance = Number(savedPosition?.distanceFromBottom);
          const savedOffset = Number(savedPosition?.offsetY);
          if (savedPosition?.wasAtLatest === true) {
            restoredRoomDistanceFromBottomRef.current = 0;
            restoredLegacyRoomScrollOffsetRef.current = null;
            setHasSavedRoomScrollPosition(true);
          } else if (Number.isFinite(savedOffset) && savedOffset >= 0) {
            restoredLegacyRoomScrollOffsetRef.current = savedOffset;
            restoredRoomDistanceFromBottomRef.current = null;
            setHasSavedRoomScrollPosition(true);
          } else if (Number.isFinite(savedDistance) && savedDistance >= 0) {
            restoredRoomDistanceFromBottomRef.current = savedDistance;
            restoredLegacyRoomScrollOffsetRef.current = null;
            setHasSavedRoomScrollPosition(true);
          } else {
            restoredRoomDistanceFromBottomRef.current = null;
            restoredLegacyRoomScrollOffsetRef.current = null;
            setHasSavedRoomScrollPosition(false);
          }
        }
        if (persistedMessages.length || localViewOnceAuditMessages.length) {
          const restored = [...persistedMessages, ...localViewOnceAuditMessages]
            .map((message) => ({
              ...message,
              mediaUrl:
                message.mediaUrl?.startsWith("file://") ||
                message.mediaUrl?.startsWith("content://")
                  ? message.mediaUrl
                  : null,
            }))
            .sort(
              (a, b) =>
                a.createdAt.localeCompare(b.createdAt) ||
                a.id.localeCompare(b.id),
            );
          persistedMessages = restored;
          // Restore unread positioning only on a fresh room entry. A focus
          // refresh must preserve the reader's current date boundary and scroll
          // position instead of briefly recalculating it from a cache snapshot.
          if (!preserveViewport) {
            try {
              const localIds = restored
                .filter((message) => !message.viewOnce)
                .map((message) => message.id)
                .filter(
                  (id) => Boolean(id) && !String(id).startsWith("local-"),
                );
              const localReceiptRows = localIds.length
                ? await readRoomChatLocalReceipts(
                    currentUserId,
                    roomId,
                    localIds,
                  )
                : [];
              const locallyReadByMe = new Set(
                localReceiptRows
                  .filter(
                    (row: any) =>
                      String(row.user_id) === currentUserId &&
                      Boolean(row.read_at),
                  )
                  .map((row: any) => String(row.message_id)),
              );
              const firstLocalUnread = restored.find(
                (message) =>
                  !message.viewOnce &&
                  message.senderId !== currentUserId &&
                  !message.isOptimistic &&
                  !locallyReadByMe.has(message.id),
              );
              setUnreadMessageId(firstLocalUnread?.id || null);
              roomInitialLoadReadyRef.current = true;
            } catch (localUnreadError) {
              console.warn(
                "[1Go Room Chat] Local unread position could not be restored yet:",
                localUnreadError,
              );
            }
          }
          hasRestoredRoomDataRef.current = true;
          if (!preserveViewport) {
            setMessages(restored);
            setLoading(false);
            void hydrateImageMessages(restored);
          }
          const restoredSenderIds = [
            ...new Set(
              restored
                .filter(
                  (message) =>
                    !message.isAnonymous &&
                    message.senderId &&
                    message.senderId !== currentUserId,
                )
                .map((message) => message.senderId),
            ),
          ];
          if (!preserveViewport && restoredSenderIds.length) {
            // Restore profile snapshots from the same encrypted account database
            // before the network check. Cached names/avatars remain available
            // during offline opens; stale details refresh after connectivity returns.
            void (async () => {
              await loadProfiles(restoredSenderIds);
              await hydrateProfileAvatars(restoredSenderIds);
              if (!mountedRef.current) return;
              setMessages((current) => {
                const next = current.map((message) => {
                  if (message.isAnonymous || message.senderId === currentUserId)
                    return message;
                  const profile = profileCacheRef.current[message.senderId];
                  if (!profile) return message;
                  return {
                    ...message,
                    senderName: getProfileName(profile),
                    senderUsername: getProfileUsername(profile),
                    senderAvatar: getProfileAvatar(profile),
                  };
                });
                return next;
              });
            })().catch((profileError) =>
              console.warn(
                "[1Go Room Chat] Local participant identity hydration failed:",
                profileError,
              ),
            );
          }
          if (roomInitialLoadReadyRef.current) {
            requestAnimationFrame(() =>
              requestAnimationFrame(() =>
                restoreRoomInitialPositionRef.current?.(),
              ),
            );
          }
        }
      } catch (sqliteCacheError) {
        console.warn(
          "[1Go Offline] SQLite room restore unavailable:",
          sqliteCacheError,
        );
      }
      const networkState = await getOfflineNetworkState();
      if (!networkState.isOnline) {
        if (hasRestoredRoomDataRef.current || persistedMessages.length) {
          setErrorMessage("");
          setLoading(false);
          return;
        }
        throw new Error(
          "This room has not been saved on this device yet. Connect to the internet to load it for offline use.",
        );
      }
      const cachedRoom = roomScreenCache.get(roomId);
      if (cachedRoom?.userId === currentUserId && !preserveViewport) {
        setRoom(cachedRoom.room);
        if (cachedRoom.roomName && cachedRoom.roomName !== FALLBACK_ROOM_NAME) {
          setRoomName(cachedRoom.roomName);
        }
        setRoomDescription(cachedRoom.roomDescription);
        setRoomImage(cachedRoom.imageUrl);
        setParticipantCount(cachedRoom.participantCount);
        setJoinRequestStatus(
          cachedRoom.joinRequestStatus === "pending" ||
            cachedRoom.joinRequestStatus === "rejected"
            ? cachedRoom.joinRequestStatus
            : null,
        );
        // Do not trust a cached membership flag for access-sensitive controls.
        // The current account's membership is revalidated from Supabase below.
        setMessages(
          cachedRoom.messages.map((message) => ({
            ...message,
            mediaUrl: message.viewOnce
              ? null
              : message.mediaUrl?.startsWith("file://") ||
                  message.mediaUrl?.startsWith("content://")
                ? message.mediaUrl
                : null,
          })),
        );
        setLoading(false);
      }

      const [
        roomResult,
        membershipResult,
        participantResult,
        roomMembersResult,
        pinnedMessagesResult,
        joinRequestResult,
        personalClearResult,
      ] = await Promise.all([
        supabase.from("rooms").select("*").eq("id", roomId).maybeSingle(),

        supabase
          .from("room_members")
          .select("*")
          .eq("room_id", roomId)
          .eq("user_id", currentUserId)
          .or("status.is.null,status.in.(active,muted)")
          .is("left_at", null)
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
          .or("status.is.null,status.in.(active,muted)")
          .is("left_at", null),

        (supabase as any)
          .from("room_messages")
          .select("*")
          .eq("room_id", roomId)
          .eq("is_pinned", true)
          .is("deleted_at", null)
          .order("created_at", { ascending: true })
          .limit(500),

        // Read only the current user's latest request. This query is kept
        // separate from room-message synchronization and is non-fatal if an
        // older deployment has not yet installed the governance migration.
        (supabase as any)
          .from("room_join_requests")
          .select("id,status")
          .eq("room_id", roomId)
          .eq("user_id", currentUserId)
          .order("requested_at", { ascending: false })
          .limit(1)
          .maybeSingle(),

        (supabase as any)
          .from("room_chat_user_clears")
          .select("cleared_before")
          .eq("user_id", currentUserId)
          .eq("room_id", roomId)
          .maybeSingle(),
      ]);

      if (roomResult.error) {
        throw roomResult.error;
      }

      if (!roomResult.data) {
        throw new Error("This room could not be found.");
      }

      const roomData = roomResult.data as RoomData;
      const membershipRow = membershipResult.data as Record<string, any> | null;
      const historyAccessStartAt = getRoomHistoryAccessStartAt(
        roomData,
        membershipRow,
        currentUserId,
      );
      const personalClearCutoff = !personalClearResult?.error
        ? Date.parse(String(personalClearResult?.data?.cleared_before || "")) ||
          0
        : 0;
      if (
        personalClearResult?.error &&
        personalClearResult.error.code !== "PGRST116"
      ) {
        console.warn(
          "[1Go Room Chat] Personal Clear Chat cutoff unavailable:",
          personalClearResult.error.message,
        );
      }
      const effectiveHistoryCutoff = Math.max(
        historyAccessStartAt,
        personalClearCutoff,
      );
      const historyCutoff =
        effectiveHistoryCutoff > 0
          ? new Date(effectiveHistoryCutoff).toISOString()
          : null;
      setHistoryCutoffAt(historyCutoff);

      // Members use the Room Chat ordered change log as the incremental source
      // of truth. Public/non-member previews retain the existing bounded query.
      let messagesResult: { data: Record<string, any>[] | null; error: any } = {
        data: [],
        error: null,
      };
      const hasMemberAccess =
        Boolean(membershipRow) ||
        String(roomData.creator_id || "") === currentUserId;
      if (hasMemberAccess) {
        try {
          const bootstrapped = await isRoomChatBootstrapped(
            currentUserId,
            roomId,
          );
          if (!bootstrapped) {
            await bootstrapRoomChatFromServer(
              currentUserId,
              roomId,
              MAX_MESSAGES,
            );
          }
          await syncRoomChatChanges(currentUserId, roomId, MAX_MESSAGES);
          messagesResult.data = await readRoomChatLocalMessages(
            currentUserId,
            roomId,
            MAX_MESSAGES,
          );
        } catch (orderedSyncError) {
          console.warn(
            "[1Go Room Chat] Ordered local-first sync could not complete; preserving saved room messages:",
            orderedSyncError,
          );
          messagesResult.data = await readRoomChatLocalMessages(
            currentUserId,
            roomId,
            MAX_MESSAGES,
          ).catch(() => []);
          if (!messagesResult.data.length && !persistedMessages.length) {
            throw orderedSyncError;
          }
        }
      } else {
        const previewResult = await (supabase as any)
          .from("room_messages")
          .select("*")
          .eq("room_id", roomId)
          .order("created_at", { ascending: false })
          .limit(MAX_MESSAGES);
        messagesResult = previewResult;
      }
      if (messagesResult.error) throw messagesResult.error;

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
      if (!preserveViewport || directRoomImage || !roomImageValue) {
        setRoomImage(directRoomImage);
      }
      if (roomImageValue) {
        const requestRoomId = roomId;
        void resolveRoomImage(roomImageValue).then((url) => {
          if (mountedRef.current && requestRoomId === roomId) {
            setRoomImage(url);
          }
        });
      }

      const isRoomCreator = String(roomData.creator_id || "") === currentUserId;
      const isCurrentMember = Boolean(membershipRow) || isRoomCreator;
      setIsMember(isCurrentMember);
      setIsRoomAdmin(
        isRoomCreator ||
          ["admin", "moderator", "owner"].includes(
            String((membershipResult.data as any)?.role || ""),
          ),
      );
      if (joinRequestResult.error) {
        console.warn(
          "[1Go Room Chat] Latest join request status is unavailable:",
          joinRequestResult.error.message,
        );
      }
      const latestJoinRequestStatus = String(
        (joinRequestResult.data as any)?.status || "",
      ).toLowerCase();
      setJoinRequestStatus(
        !isCurrentMember &&
          roomData.join_approval_required === true &&
          (latestJoinRequestStatus === "pending" ||
            latestJoinRequestStatus === "rejected")
          ? latestJoinRequestStatus
          : null,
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

      const cutoffTime = historyCutoff ? Date.parse(historyCutoff) : 0;
      const withinMemberHistory = (row: Record<string, any>) => {
        if (!cutoffTime) return true;
        const createdAt = Date.parse(
          String(row.created_at || row.createdAt || ""),
        );
        return Number.isFinite(createdAt) && createdAt >= cutoffTime;
      };
      // View Once messages are deliberately excluded from the durable room
      // message cache. Restore their audit cards from the server separately,
      // matching Private Chat's ephemeral-message fetch.
      let viewOnceRows: Record<string, any>[] = [];
      let localViewOnceAudit: Record<string, any>[] = [];
      if (hasMemberAccess) {
        const { data: ephemeralRows, error: ephemeralError } = await (
          supabase as any
        )
          .from("room_messages")
          .select("*")
          .eq("room_id", roomId)
          .eq("view_once", true)
          .order("created_at", { ascending: false })
          .limit(50);
        if (ephemeralError) {
          console.warn(
            "[1Go Room Chat] View-once audit cards could not be restored:",
            ephemeralError.message,
          );
        } else {
          viewOnceRows = (ephemeralRows || []) as Record<string, any>[];
        }
        const auditRaw = await AsyncStorage.getItem(
          roomViewOnceAuditKey(currentUserId, roomId),
        ).catch(() => null);
        if (auditRaw) {
          try {
            const parsed = JSON.parse(auditRaw);
            if (Array.isArray(parsed)) {
              localViewOnceAudit = parsed
                .filter(
                  (record: any) =>
                    record &&
                    record.roomId === roomId &&
                    typeof record.id === "string" &&
                    typeof record.senderId === "string" &&
                    typeof record.createdAt === "string",
                )
                .map((record: any) => ({
                  id: record.id,
                  room_id: roomId,
                  sender_id: record.senderId,
                  message_type: record.messageType || "text",
                  created_at: record.createdAt,
                  is_anonymous: record.isAnonymous === true,
                  view_once: true,
                  // Deliberately omit message_body, media_url, and attachment
                  // metadata. The audit card survives; the one-time content does not.
                  _local_view_once_audit: record,
                }));
            }
          } catch (auditError) {
            console.warn(
              "[1Go Room Chat] Local View Once audit metadata could not be read:",
              auditError,
            );
          }
        }
      }
      const serverViewOnceIds = new Set(
        viewOnceRows.map((row) => String(row.id)),
      );
      for (const auditRow of localViewOnceAudit) {
        if (!serverViewOnceIds.has(String(auditRow.id))) {
          viewOnceRows.push(auditRow);
        }
      }
      const recentRows = [
        ...((messagesResult.data || []) as Record<string, any>[]),
        ...viewOnceRows,
      ].filter(withinMemberHistory);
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
          if (withinMemberHistory(row)) rowsById.set(String(row.id), row);
        }
      }
      const rows = Array.from(rowsById.values())
        .filter((row) => !isOwnMemberJoinedEvent(row, currentUserId))
        .sort((a, b) =>
          String(a.created_at || a.createdAt || "").localeCompare(
            String(b.created_at || b.createdAt || ""),
          ),
        );

      const senderIds = [
        ...new Set(
          [
            ...rows.map((row) => String(row.sender_id || row.senderId || "")),
            ...(hasMemberAccess
              ? persistedMessages.map((message) => message.senderId)
              : []),
          ].filter(Boolean),
        ),
      ];

      const roomMemberIds = (roomMembersResult.data || [])
        .map((row: any) => String(row.user_id || ""))
        .filter(Boolean);

      const allProfileIds = [...new Set([...senderIds, ...roomMemberIds])];

      /*
       * Do not make profile retrieval a
       * blocker for displaying messages.
       */
      const fetchedMessages = await hydrateRoomMessageExpirations(
        rows
          .filter(
            (row) =>
              !realtimeDeletedMessageIdsRef.current.has(String(row.id || "")),
          )
          .map((row) =>
            row.roomId === roomId && row.senderId
              ? (row as ChatMessage)
              : mapRow(row, currentUserId),
          ),
        currentUserId,
      );
      const messagesById = new Map<string, ChatMessage>(
        (hasMemberAccess ? persistedMessages : [])
          .filter(
            (message) =>
              (!cutoffTime || Date.parse(message.createdAt) >= cutoffTime) &&
              (!message.expiresAt ||
                Date.parse(message.expiresAt) > Date.now()) &&
              !realtimeDeletedMessageIdsRef.current.has(message.id),
          )
          .map((message) => [message.id, message]),
      );
      if (preserveViewport && hasMemberAccess) {
        // A focus/realtime refresh must not discard older pages already loaded
        // into this screen while the reader is away from the latest messages.
        for (const message of messagesRef.current) {
          if (
            !realtimeDeletedMessageIdsRef.current.has(message.id) &&
            (!cutoffTime || Date.parse(message.createdAt) >= cutoffTime)
          ) {
            messagesById.set(message.id, message);
          }
        }
      }
      for (const message of fetchedMessages)
        messagesById.set(message.id, message);
      // Prefer the latest Realtime version if an INSERT/UPDATE arrived while
      // the database query (or a later refresh) was still in progress.
      for (const [
        messageId,
        realtimeMessage,
      ] of realtimeMessageBufferRef.current) {
        if (
          !realtimeDeletedMessageIdsRef.current.has(messageId) &&
          (!cutoffTime || Date.parse(realtimeMessage.createdAt) >= cutoffTime)
        ) {
          messagesById.set(messageId, realtimeMessage);
        }
      }
      const basicMessages = Array.from(messagesById.values()).sort(
        (a, b) =>
          a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id),
      );
      // Build the keyset cursor from the actual latest/local history window,
      // not pinned messages fetched separately (a pinned message can be much
      // older than the contiguous timeline and must not make us skip a range).
      const cursorCandidates = [
        ...(hasMemberAccess ? persistedMessages : []),
        ...recentRows.map((row) =>
          row.roomId === roomId && row.senderId
            ? (row as ChatMessage)
            : mapRow(row, currentUserId),
        ),
        ...(preserveViewport && hasMemberAccess ? messagesRef.current : []),
      ]
        .filter(
          (message) =>
            !message.viewOnce &&
            !message.isOptimistic &&
            !message.id.startsWith("local-") &&
            !message.id.startsWith("optimistic-") &&
            (!cutoffTime || Date.parse(message.createdAt) >= cutoffTime) &&
            (!message.expiresAt ||
              Date.parse(message.expiresAt) > Date.now()) &&
            !isOwnMemberJoinedEvent(message, currentUserId) &&
            !realtimeDeletedMessageIdsRef.current.has(message.id),
        )
        .sort(
          (a, b) =>
            a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id),
        );
      const oldestDurableMessage = cursorCandidates[0];
      olderRoomHistoryCursorRef.current = oldestDurableMessage
        ? {
            created_at: oldestDurableMessage.createdAt,
            id: oldestDurableMessage.id,
          }
        : null;
      if (!preserveViewport) {
        // Keep the history edge available whenever this member has a timeline.
        // The encrypted local cache can contain only the pages visited so far,
        // and View Once rows are intentionally filtered before reaching this
        // list. A strict >= MAX_MESSAGES check could therefore hide older
        // server history after a reopen. The first explicit top-edge request
        // drains cached pages, then asks Supabase; an empty server page closes
        // the pager. This costs no request until the member actually scrolls up.
        setHasMoreHistory(
          hasMemberAccess &&
            ((messagesResult.data || []).length > 0 ||
              persistedMessages.length > 0),
        );
      }

      const visibleBasicMessages = resolveReplyReferences(basicMessages);
      const oneTimeMessageIds = visibleBasicMessages
        .filter(
          (message) => message.viewOnce && !message.id.startsWith("local-"),
        )
        .map((message) => message.id);
      let openedOneTimeIds = new Set<string>();
      let openedByRecipientIds = new Set<string>();
      if (oneTimeMessageIds.length) {
        const { data: openedRows, error: openedError } = await (supabase as any)
          .from("room_message_view_once_opens")
          .select("message_id,viewer_id")
          .in("message_id", oneTimeMessageIds);
        if (openedError)
          console.warn(
            "[1Go Room Chat] View-once history could not be loaded:",
            openedError.message,
          );
        else {
          openedOneTimeIds = new Set(
            (openedRows || [])
              .filter((row: any) => String(row.viewer_id) === currentUserId)
              .map((row: any) => String(row.message_id)),
          );
          openedByRecipientIds = new Set(
            (openedRows || [])
              .filter((row: any) => {
                const source = visibleBasicMessages.find(
                  (message) => message.id === String(row.message_id),
                );
                return source && String(row.viewer_id) !== source.senderId;
              })
              .map((row: any) => String(row.message_id)),
          );
        }
      }
      const localAuditById = new Map(
        localViewOnceAudit.map((row) => [
          String(row.id),
          row._local_view_once_audit || {},
        ]),
      );
      const messagesWithViewState = visibleBasicMessages.map((message) => {
        const localAudit = localAuditById.get(message.id) || {};
        const isLocalAuditOnly = Boolean(
          message.viewOnce &&
          !message.mediaPath &&
          !message.messageBody &&
          localAudit.id,
        );
        return {
          ...message,
          senderName: localAudit.senderName || message.senderName,
          senderUsername:
            localAudit.senderUsername || message.senderUsername || null,
          senderAvatar: localAudit.senderAvatar || message.senderAvatar || null,
          viewedByMe: Boolean(
            openedOneTimeIds.has(message.id) || localAudit.viewedByMe,
          ),
          openedByRecipient: Boolean(
            openedByRecipientIds.has(message.id) ||
            localAudit.openedByRecipient,
          ),
          viewOnceAuditOnly: isLocalAuditOnly,
        };
      });
      setMessages(messagesWithViewState);
      void persistRoomViewOnceAudit(
        messagesWithViewState.filter((message) => message.viewOnce),
      ).catch((auditError) =>
        console.warn(
          "[1Go Room Chat] View Once audit state could not be persisted:",
          auditError,
        ),
      );

      const messageIds = messagesWithViewState
        .map((message) => message.id)
        .filter((id) => !id.startsWith("local-"));
      if (messageIds.length) {
        let reactionRows: Record<string, any>[] = [];
        let receiptRowsLocal: Record<string, any>[] = [];
        if (hasMemberAccess) {
          [reactionRows, receiptRowsLocal] = await Promise.all([
            readRoomChatLocalReactions(currentUserId, roomId, messageIds),
            readRoomChatLocalReceipts(currentUserId, roomId, messageIds),
          ]);
        } else {
          const [reactionResult, receiptResult] = await Promise.all([
            (supabase as any)
              .from("room_message_reactions")
              .select("message_id,user_id,reaction")
              .eq("room_id", roomId)
              .in("message_id", messageIds),
            (supabase as any)
              .from("room_message_receipts")
              .select("message_id,user_id,delivered_at,read_at")
              .eq("room_id", roomId)
              .in("message_id", messageIds),
          ]);
          reactionRows = reactionResult.data || [];
          receiptRowsLocal = receiptResult.data || [];
        }
        const normalizedReactions = buildRoomReactionState(
          reactionRows,
          currentUserId,
        );
        setMessageReactions(normalizedReactions.summaryForUi);
        setUserMessageReactions(normalizedReactions.mine);
        {
          const readByMe = new Set(
            receiptRowsLocal
              .filter(
                (row: any) =>
                  String(row.user_id) === currentUserId && Boolean(row.read_at),
              )
              .map((row: any) => String(row.message_id)),
          );
          const historyUnreadBoundary = historyCutoff
            ? Date.parse(historyCutoff)
            : 0;
          const firstUnread = messagesWithViewState.find((message) => {
            const createdAt = Date.parse(message.createdAt || "");
            return (
              message.senderId !== currentUserId &&
              !message.isOptimistic &&
              !readByMe.has(message.id) &&
              (!historyUnreadBoundary ||
                (Number.isFinite(createdAt) &&
                  createdAt >= historyUnreadBoundary))
            );
          });
          setUnreadMessageId(firstUnread?.id || null);
          // When no local message snapshot existed, the server receipt result
          // becomes the first reliable unread boundary for initial positioning.
          roomInitialLoadReadyRef.current = true;
          initialScrollDoneRef.current = false;
          requestAnimationFrame(() =>
            requestAnimationFrame(() =>
              restoreRoomInitialPositionRef.current?.(),
            ),
          );
          const seen: Record<string, Set<string>> = {};
          const delivered: Record<string, Set<string>> = {};
          for (const row of (receiptRowsLocal || []) as Array<{
            user_id?: string | null;
            message_id?: string | null;
            delivered_at?: string | null;
            read_at?: string | null;
          }>) {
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
          if (receiptWriteError) {
            console.warn(
              "Unable to save room delivery receipts:",
              receiptWriteError.message,
            );
          } else {
            broadcastRoomReceiptChanges(
              receiptRows.map((row) => row.message_id),
            );
          }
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
        userId: currentUserId,
        room: roomData,
        roomName: getRoomName(roomData),
        roomDescription: getRoomDescription(roomData),
        participantCount: Number.isFinite(publicParticipantTotal)
          ? publicParticipantTotal
          : 0,
        isMember: Boolean(membershipResult.data) || isRoomCreator,
        joinRequestStatus:
          !isCurrentMember &&
          roomData.join_approval_required === true &&
          (latestJoinRequestStatus === "pending" ||
            latestJoinRequestStatus === "rejected")
            ? latestJoinRequestStatus
            : null,
        imageUrl: directRoomImage,
        messages: latestCacheMessages,
        savedAt: Date.now(),
      });
      const roomMetaSnapshot = {
        room: roomData,
        roomName: getRoomName(roomData),
        roomDescription: getRoomDescription(roomData),
        participantCount: Number.isFinite(publicParticipantTotal)
          ? publicParticipantTotal
          : 0,
        isMember: Boolean(membershipResult.data) || isRoomCreator,
        isRoomAdmin:
          isRoomCreator ||
          ["admin", "moderator", "owner"].includes(
            String((membershipResult.data as any)?.role || ""),
          ),
        joinRequestStatus:
          !isCurrentMember &&
          roomData.join_approval_required === true &&
          (latestJoinRequestStatus === "pending" ||
            latestJoinRequestStatus === "rejected")
            ? latestJoinRequestStatus
            : null,
        historyCutoffAt: historyCutoff,
        imageUrl: directRoomImage,
      };
      void cacheRecord(
        currentUserId,
        `room_meta:${roomId}`,
        "meta",
        roomMetaSnapshot,
      ).catch(() => undefined);
      hasRestoredRoomDataRef.current = true;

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
                senderName: message.isAnonymous
                  ? message.senderId === currentUserId
                    ? "You"
                    : "Anonymous"
                  : message.senderId === currentUserId
                    ? "You"
                    : getProfileName(profile),
                senderUsername:
                  message.isAnonymous || message.senderId === currentUserId
                    ? null
                    : getProfileUsername(profile),
                senderAvatar: message.isAnonymous
                  ? null
                  : getProfileAvatar(profile),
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
              senderName: message.isAnonymous
                ? message.senderId === currentUserId
                  ? "You"
                  : "Anonymous"
                : message.senderId === currentUserId
                  ? "You"
                  : getProfileName(profile),
              senderUsername:
                message.isAnonymous || message.senderId === currentUserId
                  ? null
                  : getProfileUsername(profile),
              senderAvatar: message.isAnonymous
                ? null
                : getProfileAvatar(profile),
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
      broadcastRoomReceiptChanges,
      hydrateImageMessages,
      hydrateRoomMessageExpirations,
      hydrateProfileAvatars,
      loadProfiles,
      mapRow,
      persistRoomViewOnceAudit,
      resolveReplyReferences,
      resolveRoomImage,
      roomId,
    ],
  );

  const loadOlderRoomMessages = useCallback(async () => {
    const currentUserId = userIdRef.current;
    if (
      !currentUserId ||
      !roomId ||
      isMember !== true ||
      !hasMoreHistory ||
      olderRoomHistoryInFlightRef.current
    )
      return;

    const currentMessages = messagesRef.current;
    const oldestLoaded = currentMessages
      .filter(
        (message) =>
          !message.viewOnce &&
          !message.isOptimistic &&
          !message.id.startsWith("local-") &&
          !message.id.startsWith("optimistic-"),
      )
      .sort(
        (a, b) =>
          a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id),
      )[0];
    const cursor =
      olderRoomHistoryCursorRef.current ||
      (oldestLoaded
        ? { created_at: oldestLoaded.createdAt, id: oldestLoaded.id }
        : null);
    if (!cursor) {
      setHasMoreHistory(false);
      return;
    }

    olderRoomHistoryInFlightRef.current = true;
    setLoadingOlderMessages(true);
    try {
      // Continue from already-cached history first. Only reach the network
      // after the local page range is exhausted.
      let pageRows = await readRoomChatLocalMessagesBefore(
        currentUserId,
        roomId,
        cursor.created_at,
        cursor.id,
        OLDER_ROOM_HISTORY_PAGE_SIZE,
        historyCutoffAt,
      );
      let reactionRows: Record<string, any>[] = [];
      let receiptRows: Record<string, any>[] = [];
      let fetchedFromServer = false;
      let nextCursorRow: Record<string, any> | null = null;

      if (pageRows.length) {
        const pageIds = pageRows
          .filter((row) => !row.view_once && !row.viewOnce)
          .map((row) => String(row.id || row.message_id || ""))
          .filter(Boolean);
        if (pageIds.length) {
          [reactionRows, receiptRows] = await Promise.all([
            readRoomChatLocalReactions(currentUserId, roomId, pageIds),
            readRoomChatLocalReceipts(currentUserId, roomId, pageIds),
          ]);
        }
        nextCursorRow = pageRows[0] as Record<string, any>;
        // There may be further local pages or older server history after the
        // local cache ends, so keep the pager enabled until the server confirms
        // that its final page has been reached.
        setHasMoreHistory(true);
      } else {
        const networkState = await getOfflineNetworkState();
        if (!networkState.isOnline) {
          console.info(
            "[1Go Room Chat] Older history is not cached; waiting for a connection.",
          );
          return;
        }

        let query = (supabase as any)
          .from("room_messages")
          .select("*")
          .eq("room_id", roomId)
          .eq("view_once", false)
          .or(
            `created_at.lt.${cursor.created_at},and(created_at.eq.${cursor.created_at},id.lt.${cursor.id})`,
          )
          .order("created_at", { ascending: false })
          .order("id", { ascending: false })
          .limit(OLDER_ROOM_HISTORY_PAGE_SIZE);
        if (historyCutoffAt) query = query.gte("created_at", historyCutoffAt);

        const { data, error } = await query;
        if (error) throw error;
        const serverRows = (data || []) as Record<string, any>[];
        if (!serverRows.length) {
          setHasMoreHistory(false);
          return;
        }
        fetchedFromServer = true;
        nextCursorRow = serverRows[serverRows.length - 1];
        const pageIds = serverRows
          .filter((row) => !row.view_once)
          .map((row) => String(row.id || ""))
          .filter(Boolean);
        if (pageIds.length) {
          const [reactionResult, receiptResult] = await Promise.all([
            (supabase as any)
              .from("room_message_reactions")
              .select("message_id,user_id,reaction")
              .eq("room_id", roomId)
              .in("message_id", pageIds),
            (supabase as any)
              .from("room_message_receipts")
              .select("message_id,user_id,delivered_at,read_at")
              .eq("room_id", roomId)
              .in("message_id", pageIds),
          ]);
          if (reactionResult.error) throw reactionResult.error;
          if (receiptResult.error) throw receiptResult.error;
          reactionRows = reactionResult.data || [];
          receiptRows = receiptResult.data || [];
        }
        await saveRoomChatHistoryPage(
          currentUserId,
          roomId,
          serverRows,
          reactionRows,
          receiptRows,
        );
        pageRows = serverRows.slice().reverse();
        setHasMoreHistory(serverRows.length >= OLDER_ROOM_HISTORY_PAGE_SIZE);
      }

      if (nextCursorRow) {
        const cursorId = String(
          nextCursorRow.id || nextCursorRow.message_id || "",
        );
        const cursorCreatedAt = String(
          nextCursorRow.created_at || nextCursorRow.createdAt || "",
        );
        if (cursorId && cursorCreatedAt) {
          olderRoomHistoryCursorRef.current = {
            created_at: cursorCreatedAt,
            id: cursorId,
          };
        }
      }

      const cutoffTime = historyCutoffAt ? Date.parse(historyCutoffAt) : 0;
      const pageMessages = (
        await hydrateRoomMessageExpirations(
          pageRows
            .filter(
              (row) =>
                row &&
                !row.view_once &&
                !row.viewOnce &&
                !isOwnMemberJoinedEvent(row, currentUserId),
            )
            .map((row) =>
              row.roomId === roomId && row.senderId
                ? (row as ChatMessage)
                : mapRow(row, currentUserId),
            ),
          currentUserId,
        )
      ).filter(
        (message) =>
          (!cutoffTime || Date.parse(message.createdAt) >= cutoffTime) &&
          (!message.expiresAt || Date.parse(message.expiresAt) > Date.now()),
      );
      if (!pageMessages.length) return;

      const senderIds = [
        ...new Set(
          pageMessages.map((message) => message.senderId).filter(Boolean),
        ),
      ];
      if (senderIds.length) await loadProfiles(senderIds);
      if (!mountedRef.current || userIdRef.current !== currentUserId) return;

      setMessages((current) => {
        const merged = pageMessages.reduce(
          (items, message) => mergeRoomChatMessage(items, message),
          current,
        );
        return resolveReplyReferences(merged);
      });
      void hydrateImageMessages(pageMessages);

      const pageIds = pageMessages.map((message) => message.id);
      const normalized = buildRoomReactionState(reactionRows, currentUserId);
      setMessageReactions((current) => {
        const next = { ...current };
        for (const id of pageIds) delete next[id];
        return { ...next, ...normalized.summaryForUi };
      });
      setUserMessageReactions((current) => {
        const next = { ...current };
        for (const id of pageIds) delete next[id];
        return { ...next, ...normalized.mine };
      });

      const pageIdSet = new Set(pageIds);
      const readCounts: Record<string, Set<string>> = {};
      const deliveredCounts: Record<string, Set<string>> = {};
      for (const receipt of receiptRows) {
        const messageId = String(receipt.message_id || "");
        const recipientId = String(receipt.user_id || "");
        if (
          !pageIdSet.has(messageId) ||
          !recipientId ||
          recipientId === currentUserId
        )
          continue;
        if (receipt.delivered_at) {
          deliveredCounts[messageId] ??= new Set<string>();
          deliveredCounts[messageId].add(recipientId);
        }
        if (receipt.read_at) {
          readCounts[messageId] ??= new Set<string>();
          readCounts[messageId].add(recipientId);
        }
      }
      setMessageReadBy((current) => {
        const next = { ...current };
        for (const id of pageIds) delete next[id];
        for (const [id, users] of Object.entries(readCounts))
          next[id] = users.size;
        return next;
      });
      setMessageDeliveredTo((current) => {
        const next = { ...current };
        for (const id of pageIds) delete next[id];
        for (const [id, users] of Object.entries(deliveredCounts))
          next[id] = users.size;
        return next;
      });

      if (
        !fetchedFromServer &&
        pageRows.length < OLDER_ROOM_HISTORY_PAGE_SIZE
      ) {
        // Keep `hasMoreHistory` true so the next top-edge request can exhaust
        // the server range after these local rows have been consumed.
        setHasMoreHistory(true);
      }
    } catch (error: any) {
      console.warn(
        "[1Go Room Chat] Older message history could not be loaded:",
        error?.message || error,
      );
    } finally {
      olderRoomHistoryInFlightRef.current = false;
      if (mountedRef.current) setLoadingOlderMessages(false);
    }
  }, [
    hasMoreHistory,
    historyCutoffAt,
    hydrateRoomMessageExpirations,
    hydrateImageMessages,
    isMember,
    loadProfiles,
    mapRow,
    resolveReplyReferences,
    roomId,
  ]);
  loadOlderRoomMessagesRef.current = () => {
    void loadOlderRoomMessages();
  };

  /* ------------------------------------------------------------------------ */
  /* Live reconciliation + room reply/mention highlights                      */
  /* ------------------------------------------------------------------------ */

  const refreshRoomLiveState = useCallback(
    async (specificMessageId?: string) => {
      const currentUserId = userIdRef.current;
      if (!roomId || !currentUserId) return;

      const networkState = await getOfflineNetworkState().catch(() => ({
        isOnline: false,
      }));
      if (!networkState.isOnline) return;
      if (loadingRef.current && !specificMessageId) return;

      // View Once is intentionally outside the permanent change log. A
      // targeted read keeps its existing ephemeral behaviour without caching it.
      if (specificMessageId) {
        const { data: targetedRow, error: targetedError } = await (
          supabase as any
        )
          .from("room_messages")
          .select("*")
          .eq("room_id", roomId)
          .eq("id", specificMessageId)
          .maybeSingle();
        if (targetedError) throw targetedError;
        if (targetedRow?.view_once) {
          const ephemeral = mapRow(targetedRow, currentUserId);
          setMessages((current) =>
            current.some((item) => item.id === ephemeral.id)
              ? current.map((item) =>
                  item.id === ephemeral.id ? { ...item, ...ephemeral } : item,
                )
              : [...current, ephemeral].sort((a, b) =>
                  a.createdAt.localeCompare(b.createdAt),
                ),
          );
          return;
        }
      }

      if (isMemberRef.current !== true) return;

      // Realtime notifications are wake-up signals only. The ordered room log
      // is authoritative; each page + checkpoint is committed transactionally
      // by syncRoomChatChanges in the existing encrypted account database.
      const syncResult = await syncRoomChatChanges(
        currentUserId,
        roomId,
        MAX_MESSAGES,
      );
      const settingActivityRows = syncResult.changes
        .filter(isRoomDisappearingSettingsChange)
        .map((change) => roomDisappearingActivityToMessage(roomId, change))
        .filter((row): row is Record<string, any> => Boolean(row));
      if (settingActivityRows.length) {
        // The ordered room sequence owns delivery. The screen materializes its
        // setting events as ordinary local timeline rows, like Private Chat's
        // dedicated activity table, so reopening the room retains the notice.
        await saveRoomChatLocalMessages(
          currentUserId,
          roomId,
          settingActivityRows,
        );
      }
      const latestHistoryCutoffAt = historyCutoffAtRef.current;
      const cutoffTime = latestHistoryCutoffAt
        ? Date.parse(latestHistoryCutoffAt)
        : 0;
      const localRows = await readRoomChatLocalMessages(
        currentUserId,
        roomId,
        MAX_LOCAL_RESTORE_MESSAGES,
      );
      const incomingMessages: ChatMessage[] = (
        await hydrateRoomMessageExpirations(
          localRows
            .filter((row) => !row.view_once && !row.viewOnce)
            .map((row) =>
              row.roomId === roomId && row.senderId
                ? (row as ChatMessage)
                : mapRow(row, currentUserId),
            ),
          currentUserId,
        )
      ).filter(
        (message) =>
          (!cutoffTime || Date.parse(message.createdAt) >= cutoffTime) &&
          (!message.expiresAt || Date.parse(message.expiresAt) > Date.now()) &&
          !realtimeDeletedMessageIdsRef.current.has(message.id),
      );

      const deletedMessageIds = new Set(
        syncResult.changes
          .filter(
            (change) =>
              change.entity_type === "message" &&
              (change.change_type === "message.deleted" ||
                change.payload?.hard_deleted === true),
          )
          .map((change) => String(change.entity_id || change.payload?.id || ""))
          .filter(Boolean),
      );
      const authoritativeLocalIds = new Set(
        incomingMessages.map((message) => message.id),
      );
      if (syncResult.recovered) {
        // A recovery bootstrap can reconcile hard-deleted rows which no longer
        // have an individual event (for example after a previously missed log
        // range). Remove those IDs from every in-memory overlay as well.
        for (const message of messagesRef.current) {
          if (
            !message.isOptimistic &&
            !message.viewOnce &&
            !authoritativeLocalIds.has(message.id)
          ) {
            deletedMessageIds.add(message.id);
          }
        }
      }
      for (const id of deletedMessageIds) {
        realtimeDeletedMessageIdsRef.current.add(id);
        realtimeMessageBufferRef.current.delete(id);
      }
      const cachedRoom = roomScreenCache.get(roomId);
      if (cachedRoom && deletedMessageIds.size) {
        roomScreenCache.set(roomId, {
          ...cachedRoom,
          messages: cachedRoom.messages.filter(
            (message) => !deletedMessageIds.has(message.id),
          ),
          savedAt: Date.now(),
        });
      }
      for (const message of incomingMessages) {
        realtimeMessageBufferRef.current.set(message.id, message);
        cacheRoomChatMessage(roomId, message);
      }

      if (
        incomingMessages.length ||
        deletedMessageIds.size ||
        syncResult.recovered
      ) {
        setMessages((current) => {
          const merged = new Map<string, ChatMessage>(
            current.map((message) => [message.id, message]),
          );
          for (const id of deletedMessageIds) merged.delete(id);
          if (syncResult.recovered) {
            // Recovery replaces the visible server window. Keep local pending
            // sends and ephemeral View Once rows, but drop durable rows that
            // the authoritative SQLite snapshot no longer contains.
            for (const message of current) {
              if (
                !message.isOptimistic &&
                !message.viewOnce &&
                !authoritativeLocalIds.has(message.id)
              ) {
                merged.delete(message.id);
              }
            }
          }
          for (const incoming of incomingMessages) {
            const previous = merged.get(incoming.id);
            merged.set(
              incoming.id,
              previous
                ? {
                    ...previous,
                    ...incoming,
                    isOptimistic: incoming.isOptimistic
                      ? previous.isOptimistic
                      : false,
                    deliveryStatus: incoming.isOptimistic
                      ? incoming.deliveryStatus || previous.deliveryStatus
                      : "sent",
                    deliveryError: incoming.isOptimistic
                      ? (incoming.deliveryError ??
                        previous.deliveryError ??
                        null)
                      : null,
                  }
                : incoming,
            );
          }
          return [...merged.values()].sort(
            (a, b) =>
              a.createdAt.localeCompare(b.createdAt) ||
              a.id.localeCompare(b.id),
          );
        });
      }

      const newlyCreatedIncoming = syncResult.recovered
        ? incomingMessages
            .filter(
              (message) =>
                message.senderId !== currentUserId && !message.viewOnce,
            )
            .map((message) => ({ id: message.id, sender_id: message.senderId }))
        : syncResult.changes
            .filter(
              (change) =>
                change.entity_type === "message" &&
                change.change_type === "message.created",
            )
            .map((change) => change.payload)
            .filter(
              (row) =>
                row?.sender_id &&
                String(row.sender_id) !== currentUserId &&
                !row.view_once,
            );
      if (newlyCreatedIncoming.length) {
        const deliveredAt = new Date().toISOString();
        const deliveredRows = newlyCreatedIncoming.map((row) => ({
          room_id: roomId,
          message_id: String(row.id),
          user_id: currentUserId,
          delivered_at: deliveredAt,
        }));
        const { error: receiptError } = await (supabase as any)
          .from("room_message_receipts")
          .upsert(deliveredRows, {
            onConflict: "message_id,user_id",
            ignoreDuplicates: true,
          });
        if (receiptError) {
          console.warn(
            "[1Go Room Chat] Delivery receipt reconciliation failed:",
            receiptError.message,
          );
        } else {
          broadcastRoomReceiptChanges(
            deliveredRows.map((row) => row.message_id),
          );
        }
      }

      const messageIds = incomingMessages
        .filter(
          (message) =>
            !message.id.startsWith("local-") &&
            !message.id.startsWith("optimistic-"),
        )
        .map((message) => message.id);
      const [reactionRows, receiptRows] = await Promise.all([
        readRoomChatLocalReactions(currentUserId, roomId, messageIds),
        readRoomChatLocalReceipts(currentUserId, roomId, messageIds),
      ]);
      const normalized = buildRoomReactionState(reactionRows, currentUserId);
      setMessageReactions(normalized.summaryForUi);
      setUserMessageReactions(normalized.mine);

      const seen: Record<string, Set<string>> = {};
      const delivered: Record<string, Set<string>> = {};
      for (const row of receiptRows) {
        if (String(row.user_id) === currentUserId) continue;
        const messageId = String(row.message_id || "");
        const recipientId = String(row.user_id || "");
        if (!messageId || !recipientId) continue;
        if (row.delivered_at) {
          delivered[messageId] ??= new Set<string>();
          delivered[messageId].add(recipientId);
        }
        if (row.read_at) {
          seen[messageId] ??= new Set<string>();
          seen[messageId].add(recipientId);
        }
      }
      const readCounts: Record<string, number> = {};
      const deliveredCounts: Record<string, number> = {};
      Object.entries(seen).forEach(([id, users]) => {
        readCounts[id] = users.size;
      });
      Object.entries(delivered).forEach(([id, users]) => {
        deliveredCounts[id] = users.size;
      });
      setMessageReadBy(readCounts);
      setMessageDeliveredTo(deliveredCounts);

      const mediaMessages = incomingMessages.filter(
        (message) =>
          ["image", "video", "audio"].includes(message.messageType) ||
          message.attachmentKind === "document",
      );
      if (mediaMessages.length) void hydrateImageMessages(mediaMessages);

      const senderIds = [
        ...new Set(
          incomingMessages.map((message) => message.senderId).filter(Boolean),
        ),
      ];
      if (senderIds.length) {
        void loadProfiles(senderIds)
          .then(() => {
            if (!mountedRef.current) return;
            const updates = new Map(
              incomingMessages.map((message) => {
                const profile = profileCacheRef.current[message.senderId];
                return [
                  message.id,
                  profile
                    ? {
                        ...message,
                        senderName: message.isAnonymous
                          ? message.senderId === currentUserId
                            ? "You"
                            : "Anonymous"
                          : message.senderId === currentUserId
                            ? "You"
                            : getProfileName(profile),
                        senderUsername:
                          message.isAnonymous ||
                          message.senderId === currentUserId
                            ? null
                            : getProfileUsername(profile),
                        senderAvatar: message.isAnonymous
                          ? null
                          : getProfileAvatar(profile),
                      }
                    : message,
                ] as const;
              }),
            );
            setMessages((current) =>
              current.map((message) => updates.get(message.id) || message),
            );
          })
          .catch(() => undefined);
      }

      if (
        incomingMessages.some((message) => message.senderId !== currentUserId)
      ) {
        requestAnimationFrame(() =>
          scrollRoomToLatestIfAllowedRef.current?.(true),
        );
      }
    },
    [
      broadcastRoomReceiptChanges,
      hydrateImageMessages,
      loadProfiles,
      hydrateRoomMessageExpirations,
      mapRow,
      roomId,
    ],
  );

  const loadRoomHighlights = useCallback(async () => {
    const currentUserId = userIdRef.current;
    if (!currentUserId || !roomId) return [];

    let notificationItems: RoomHighlightNotification[] = [];
    const { data, error } = await (supabase as any)
      .from("notifications")
      .select("id,room_id,room_message_id,type,created_at,read_at")
      .eq("user_id", currentUserId)
      .eq("room_id", roomId)
      .in("type", ["reply", "mention"])
      .is("read_at", null)
      .not("room_message_id", "is", null)
      .order("created_at", { ascending: false })
      .limit(100);

    if (error) {
      if (!roomHighlightSchemaWarningRef.current) {
        roomHighlightSchemaWarningRef.current = true;
        console.warn(
          "[1Go Room Chat] Reply/mention links require the room reply notification migration:",
          error.message,
        );
      }
    } else {
      roomHighlightSchemaWarningRef.current = false;
      const latestHistoryCutoffAt = historyCutoffAtRef.current;
      const cutoffTime = latestHistoryCutoffAt
        ? Date.parse(latestHistoryCutoffAt)
        : 0;
      notificationItems = (data || [])
        .filter((row: Record<string, any>) => {
          if (!row.room_message_id) return false;
          if (!cutoffTime) return true;
          const createdAt = Date.parse(String(row.created_at || ""));
          return Number.isFinite(createdAt) && createdAt >= cutoffTime;
        })
        .map((row: Record<string, any>) => ({
          id: String(row.id),
          messageId: String(row.room_message_id),
          kind:
            String(row.type) === "mention"
              ? ("mention" as const)
              : ("reply" as const),
          createdAt: String(row.created_at || ""),
        }));
    }

    // Derive recent highlights from message metadata as a fallback for older
    // notifications or before the room-message link migration is installed.
    const cachedMessages = messagesRef.current;
    const latestHistoryCutoffAt = historyCutoffAtRef.current;
    const highlightHistoryCutoff = latestHistoryCutoffAt
      ? Date.parse(latestHistoryCutoffAt)
      : 0;
    const historyVisibleCachedMessages = cachedMessages.filter((message) => {
      if (!highlightHistoryCutoff) return true;
      const createdAt = Date.parse(message.createdAt || "");
      return Number.isFinite(createdAt) && createdAt >= highlightHistoryCutoff;
    });
    const ownMessageIds = new Set(
      historyVisibleCachedMessages
        .filter((message) => message.senderId === currentUserId)
        .map((message) => message.id),
    );
    const derivedItems: RoomHighlightNotification[] = [];
    for (const message of historyVisibleCachedMessages) {
      if (
        message.senderId === currentUserId ||
        message.deletedAt ||
        message.viewOnce ||
        dismissedDerivedHighlightsRef.current.has(message.id)
      )
        continue;
      const kind =
        message.replyToId && ownMessageIds.has(message.replyToId)
          ? "reply"
          : message.mentions?.some(
                (mention) => mention.userId === currentUserId,
              )
            ? "mention"
            : null;
      if (!kind) continue;
      derivedItems.push({
        id: `derived-${kind}-${message.id}`,
        messageId: message.id,
        kind,
        createdAt: message.createdAt,
        derived: true,
      });
    }

    const unique = new Map<string, RoomHighlightNotification>();
    for (const item of [...notificationItems, ...derivedItems]) {
      const existing = unique.get(item.messageId);
      if (!existing || (existing.kind === "mention" && item.kind === "reply")) {
        unique.set(item.messageId, item);
      }
    }
    const sorted = [...unique.values()].sort((a, b) =>
      b.createdAt.localeCompare(a.createdAt),
    );
    setRoomHighlights(sorted);
    return sorted;
  }, [roomId]);

  const ensureRoomMessageLoaded = useCallback(
    async (messageId: string): Promise<boolean> => {
      if (!messageId || !roomId) return false;
      const currentUserId = userIdRef.current;
      if (!currentUserId) return false;
      const cutoffTime = historyCutoffAt ? Date.parse(historyCutoffAt) : 0;
      const alreadyLoaded = messagesRef.current.find(
        (message) => message.id === messageId,
      );
      if (alreadyLoaded) {
        const alreadyLoadedAt = Date.parse(alreadyLoaded.createdAt || "");
        const outsideVisibleHistory =
          cutoffTime > 0 &&
          (!Number.isFinite(alreadyLoadedAt) || alreadyLoadedAt < cutoffTime);
        const expired =
          Boolean(alreadyLoaded.expiresAt) &&
          Date.parse(String(alreadyLoaded.expiresAt)) <= Date.now();
        return (
          !alreadyLoaded.deletedAt &&
          !alreadyLoaded.viewOnce &&
          !expired &&
          !outsideVisibleHistory
        );
      }

      // Search the same account-specific encrypted SQLite history first. This
      // lets a reply jump work offline for previously downloaded/paged history.
      const localResult = await readRoomChatLocalMessage(
        currentUserId,
        roomId,
        messageId,
      ).catch(() => ({ row: null, deleted: false }));
      if (localResult.deleted) return false;
      if (localResult.row) {
        const localRow = localResult.row as Record<string, any>;
        const localSenderId = String(
          localRow.senderId || localRow.sender_id || "",
        );
        if (localSenderId) await loadProfiles([localSenderId]);
        const localMessageRaw =
          localRow.roomId && localRow.senderId
            ? (localRow as unknown as ChatMessage)
            : mapRow(localRow, currentUserId);
        const [localMessage] = await hydrateRoomMessageExpirations(
          [localMessageRaw],
          currentUserId,
        );
        const localCreatedAt = Date.parse(localMessage.createdAt || "");
        if (
          localMessage.deletedAt ||
          localMessage.viewOnce ||
          (localMessage.expiresAt &&
            Date.parse(localMessage.expiresAt) <= Date.now()) ||
          (cutoffTime > 0 &&
            (!Number.isFinite(localCreatedAt) || localCreatedAt < cutoffTime))
        )
          return false;
        if (userIdRef.current !== currentUserId || !mountedRef.current)
          return false;
        setMessages((current) =>
          resolveReplyReferences(mergeRoomChatMessage(current, localMessage)),
        );
        return true;
      }

      // If the original is not in local history, fetch only this exact room
      // message. Never reload the room or its full conversation for a reply tap.
      let messageQuery: any = (supabase as any)
        .from("room_messages")
        .select("*")
        .eq("room_id", roomId)
        .eq("id", messageId)
        .eq("view_once", false);
      if (cutoffTime > 0)
        messageQuery = messageQuery.gte(
          "created_at",
          new Date(cutoffTime).toISOString(),
        );
      const { data, error } = await messageQuery.maybeSingle();
      if (error) throw error;
      if (!data) return false;

      const senderId = String(data.sender_id || "");
      if (senderId) await loadProfiles([senderId]);
      const incomingRaw = mapRow(data as Record<string, any>, currentUserId);
      const [incoming] = await hydrateRoomMessageExpirations(
        [incomingRaw],
        currentUserId,
      );
      if (
        incoming.deletedAt ||
        incoming.viewOnce ||
        (incoming.expiresAt && Date.parse(incoming.expiresAt) <= Date.now())
      )
        return false;
      if (userIdRef.current !== currentUserId || !mountedRef.current)
        return false;
      setMessages((current) =>
        resolveReplyReferences(mergeRoomChatMessage(current, incoming)),
      );
      return true;
    },
    [
      historyCutoffAt,
      hydrateRoomMessageExpirations,
      loadProfiles,
      mapRow,
      resolveReplyReferences,
      roomId,
    ],
  );

  const navigateToReplyMessage = useCallback(
    async (messageId: string) => {
      if (!messageId) return;
      try {
        const available = await ensureRoomMessageLoaded(messageId);
        if (!available) {
          Alert.alert(
            "Message unavailable",
            "The original message is no longer available in this room or is outside your visible history.",
          );
          return;
        }
        // The existing pending-jump effect waits until React has committed the
        // row (including a row represented by a grouped-media timeline item).
        setPendingJumpMessageId(messageId);
      } catch (error: any) {
        Alert.alert(
          "Unable to open message",
          error?.message || "Please try again.",
        );
      }
    },
    [ensureRoomMessageLoaded],
  );

  useEffect(() => {
    if (
      !requestedMessageId ||
      loading ||
      requestedMessageHandledRef.current === requestedMessageId
    )
      return;

    requestedMessageHandledRef.current = requestedMessageId;
    let active = true;
    void ensureRoomMessageLoaded(requestedMessageId)
      .then((available) => {
        if (!active) return;
        if (!available) {
          Alert.alert(
            "Message unavailable",
            "This mention is no longer available or is outside your room history.",
          );
          return;
        }
        setPendingJumpMessageId(requestedMessageId);
        // A direct navigation from the Messages mention indicator has already
        // taken the member to its target. Dismiss the in-room banner and mark
        // any matching durable notification as read to avoid offering the same
        // message again as the next unread highlight.
        dismissedDerivedHighlightsRef.current.add(requestedMessageId);
        setRoomHighlights((current) =>
          current.filter((item) => item.messageId !== requestedMessageId),
        );
        const currentUserId = userIdRef.current;
        if (currentUserId && roomId) {
          void (async () => {
            const { error } = await (supabase as any)
              .from("notifications")
              .update({ read_at: new Date().toISOString() })
              .eq("user_id", currentUserId)
              .eq("room_id", roomId)
              .eq("room_message_id", requestedMessageId)
              .is("read_at", null);
            if (error) {
              console.warn(
                "[1Go Room Chat] Could not mark directly opened mention as read:",
                error.message,
              );
            }
          })().catch((error: any) =>
            console.warn(
              "[1Go Room Chat] Mention read-state update failed:",
              error?.message || error,
            ),
          );
        }
      })
      .catch((error: any) => {
        console.warn(
          "[1Go Room Chat] Could not load linked room message:",
          error?.message || error,
        );
      });
    return () => {
      active = false;
    };
  }, [ensureRoomMessageLoaded, loading, requestedMessageId]);

  useEffect(() => {
    if (!pendingJumpMessageId) return;
    const exists = timelineItems.some((entry) =>
      entry.kind === "message"
        ? entry.message.id === pendingJumpMessageId
        : entry.kind === "mediaGroup"
          ? entry.messages.some(
              (message) => message.id === pendingJumpMessageId,
            )
          : false,
    );
    if (!exists) return;
    const timer = setTimeout(() => {
      jumpToMessage(pendingJumpMessageId);
      setPendingJumpMessageId(null);
    }, 160);
    return () => clearTimeout(timer);
  }, [jumpToMessage, pendingJumpMessageId, timelineItems]);

  const markRoomHighlightRead = useCallback(
    async (highlight: RoomHighlightNotification) => {
      const currentUserId = userIdRef.current;
      setRoomHighlights((current) =>
        current.filter((item) => item.id !== highlight.id),
      );
      if (highlight.derived) {
        dismissedDerivedHighlightsRef.current.add(highlight.messageId);
        return;
      }
      if (!currentUserId) return;
      const { error } = await (supabase as any)
        .from("notifications")
        .update({ read_at: new Date().toISOString() })
        .eq("user_id", currentUserId)
        .eq("room_id", roomId)
        .eq("room_message_id", highlight.messageId)
        .is("read_at", null);
      if (error) {
        console.warn(
          "[1Go Room Chat] Could not mark room highlight as read:",
          error.message,
        );
      }
    },
    [roomId],
  );

  const jumpToNextRoomHighlight = useCallback(async () => {
    const highlight = roomHighlightsRef.current[0];
    if (!highlight || highlightNavigationBusy) return;
    setHighlightNavigationBusy(true);
    try {
      const available = await ensureRoomMessageLoaded(highlight.messageId);
      if (!available) {
        Alert.alert(
          "Message unavailable",
          "This highlighted message is no longer available in this room.",
        );
        await markRoomHighlightRead(highlight);
        return;
      }
      setPendingJumpMessageId(highlight.messageId);
      await markRoomHighlightRead(highlight);
    } catch (error: any) {
      Alert.alert(
        "Unable to open message",
        error?.message || "Please try again.",
      );
    } finally {
      setHighlightNavigationBusy(false);
    }
  }, [ensureRoomMessageLoaded, highlightNavigationBusy, markRoomHighlightRead]);

  /* ------------------------------------------------------------------------ */
  /* Realtime                                                                  */
  /* ------------------------------------------------------------------------ */

  const startRealtime = useCallback(() => {
    if (!roomId) {
      return;
    }

    if (realtimeReconnectTimeoutRef.current) {
      clearTimeout(realtimeReconnectTimeoutRef.current);
      realtimeReconnectTimeoutRef.current = null;
    }
    if (channelRef.current) {
      const previousChannel = channelRef.current;
      // Clear ownership before removing. Supabase emits CLOSED for this
      // intentional removal; the old callback must not treat it as a failure.
      channelRef.current = null;
      void supabase.removeChannel(previousChannel);
    }

    for (const timeout of roomActivityTimeoutsRef.current.values()) {
      clearTimeout(timeout);
    }
    roomActivityTimeoutsRef.current.clear();
    roomActivityKindsRef.current.clear();
    setRoomActivityPresence({});

    const channel = supabase
      .channel(`room-chat-${roomId}`)
      .on(
        "broadcast",
        { event: "room_disappearing_settings_changed" },
        ({ payload }: { payload?: any }) => {
          if (payload?.room_id && String(payload.room_id) !== roomId) return;
          const currentUserId = userIdRef.current;
          if (!currentUserId) return;
          const message =
            payload?.message && typeof payload.message === "object"
              ? payload.message
              : roomDisappearingActivityToMessage(
                  roomId,
                  payload?.activity ?? payload,
                );
          if (!message) return;
          void saveRoomChatLocalMessages(currentUserId, roomId, [message])
            .then(() => refreshRoomLiveState())
            .catch((activityError) =>
              console.warn(
                "[1Go Room Chat] Disappearing-message activity could not be stored:",
                activityError,
              ),
            );
        },
      )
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
        "broadcast",
        { event: "room_message_created" },
        ({ payload }: { payload?: any }) => {
          if (payload?.room_id && String(payload.room_id) !== roomId) return;
          const messageId =
            typeof payload?.message_id === "string"
              ? payload.message_id
              : undefined;
          void refreshRoomLiveState(messageId).catch((syncError) =>
            console.warn(
              "[1Go Room Chat] Broadcast message refresh failed:",
              syncError,
            ),
          );
        },
      )
      .on(
        "broadcast",
        { event: "room_message_reaction_changed" },
        ({ payload }: { payload?: any }) => {
          if (payload?.room_id && String(payload.room_id) !== roomId) return;
          void refreshRoomLiveState().catch((syncError) =>
            console.warn(
              "[1Go Room Chat] Ordered reaction sync failed:",
              syncError,
            ),
          );
        },
      )
      .on(
        "broadcast",
        { event: "room_message_receipt_changed" },
        ({ payload }: { payload?: any }) => {
          if (payload?.room_id && String(payload.room_id) !== roomId) return;
          void refreshRoomLiveState().catch((receiptError) =>
            console.warn(
              "[1Go Room Chat] Receipt broadcast refresh failed:",
              receiptError,
            ),
          );
        },
      )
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
          event: "*",
          schema: "public",
          table: "room_members",
          filter: `room_id=eq.${roomId}`,
        },
        (payload) => {
          const currentUserId = userIdRef.current;
          const row = (
            payload?.eventType === "DELETE"
              ? payload?.old
              : payload?.new || payload?.old || {}
          ) as Record<string, any>;
          if (!currentUserId || String(row.user_id || "") !== currentUserId)
            return;

          const status = String(row.status || "")
            .trim()
            .toLowerCase();
          const isRoomCreator =
            String(roomRef.current?.creator_id || "") === currentUserId;
          const activeMember =
            isRoomCreator ||
            (payload?.eventType !== "DELETE" &&
              ["", "active", "muted"].includes(status) &&
              !row.left_at);
          const currentMembership = isMemberRef.current;
          const wasMember = currentMembership === true;

          if (!activeMember) {
            if (wasMember || currentMembership === null) {
              setIsMember(false);
              setIsRoomAdmin(false);
              setIncomingCallRequest(null);
              setCallRequestVisible(false);
              setShowMenu(false);
              setReplyingTo(null);
              setEditingMessageId(null);
              setMessageText("");
              setMessages([]);
              clearRoomPresenceBestEffort(roomId);
              router.replace({
                pathname: "/(app)/room-info/[id]",
                params: { id: roomId },
              });
            }
            return;
          }

          const role = String(row.role || "")
            .trim()
            .toLowerCase();
          setIsMember(true);
          if (isRoomCreator || role) {
            setIsRoomAdmin(
              isRoomCreator || ["owner", "admin", "moderator"].includes(role),
            );
          }
          if (!wasMember) {
            // Rejoin becomes usable from membership state alone; it does not
            // wait for the former member to send a first message.
            void loadRoom(currentUserId).catch((membershipLoadError) =>
              console.warn(
                "[1Go Room Chat] Rejoined room refresh failed:",
                membershipLoadError,
              ),
            );
          }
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
          const currentUserId = userIdRef.current;
          if (!currentUserId) return;
          const row = payload.new as Record<string, any>;
          if (isOwnMemberJoinedEvent(row, currentUserId)) return;
          const messageId = String(row.id || "");
          if (!messageId || realtimeDeletedMessageIdsRef.current.has(messageId))
            return;

          if (row.view_once) {
            // Ephemeral messages are not written to SQLite, AsyncStorage, or
            // the ordinary offline queue. Keep the existing in-memory viewer.
            const ephemeral = mapRow(row, currentUserId);
            setMessages((current) => mergeRoomChatMessage(current, ephemeral));
            void persistRoomViewOnceAudit([ephemeral]).catch(() => undefined);
            return;
          }

          // Durable room messages are applied only after their ordered event
          // and local checkpoint have committed together.
          void refreshRoomLiveState().catch((syncError) =>
            console.warn(
              "[1Go Room Chat] New room message sync failed:",
              syncError,
            ),
          );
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
          const currentUserId = userIdRef.current;
          if (!currentUserId) return;
          const row = payload.new as Record<string, any>;
          const messageId = String(row.id || "");
          if (!messageId) return;
          if (row.view_once) {
            const previous = messagesRef.current.find(
              (message) => message.id === messageId && message.viewOnce,
            );
            const ephemeral = mapRow(row, currentUserId);
            const auditMessage: ChatMessage =
              previous && row.deleted_at
                ? {
                    ...previous,
                    messageBody: null,
                    mediaPath: null,
                    mediaUrl: null,
                    attachmentMetadata: null,
                    deletedAt: null,
                    viewOnce: true,
                    viewOnceAuditOnly: true,
                  }
                : {
                    ...previous,
                    ...ephemeral,
                    viewOnce: true,
                    viewedByMe: Boolean(
                      previous?.viewedByMe || ephemeral.viewedByMe,
                    ),
                    openedByRecipient: Boolean(
                      previous?.openedByRecipient ||
                      ephemeral.openedByRecipient,
                    ),
                  };
            setMessages((current) =>
              current.map((message) =>
                message.id === messageId ? auditMessage : message,
              ),
            );
            void persistRoomViewOnceAudit([auditMessage]).catch(
              () => undefined,
            );
            return;
          }
          void refreshRoomLiveState().catch((syncError) =>
            console.warn(
              "[1Go Room Chat] Updated room message sync failed:",
              syncError,
            ),
          );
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
          // View Once messages are intentionally absent from the durable change
          // log, so remove an already-visible ephemeral row directly on DELETE.
          // Durable rows are removed only after their ordered tombstone commits.
          const deletedId = String((payload.old as any)?.id || "");
          const deletedViewOnce = messagesRef.current.find(
            (message) => message.id === deletedId && message.viewOnce,
          );
          if (deletedId && deletedViewOnce) {
            // Keep the audit card after the ephemeral server row is removed,
            // but discard every field that could expose the one-time content.
            const auditOnlyMessage: ChatMessage = {
              ...deletedViewOnce,
              messageBody: null,
              mediaPath: null,
              mediaUrl: null,
              attachmentMetadata: null,
              viewOnce: true,
              viewOnceAuditOnly: true,
            };
            setMessages((current) =>
              current.map((message) =>
                message.id === deletedId ? auditOnlyMessage : message,
              ),
            );
            void persistRoomViewOnceAudit([auditOnlyMessage]).catch(
              () => undefined,
            );
          }
          void refreshRoomLiveState().catch((syncError) =>
            console.warn(
              "[1Go Room Chat] Deleted room message sync failed:",
              syncError,
            ),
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

          if (
            isMemberRef.current !== true ||
            !requesterId ||
            requesterId === currentUserId
          ) {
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
          if (isMemberRef.current !== true) return;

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
        () => {
          void refreshRoomLiveState().catch((syncError) =>
            console.warn(
              "[1Go Room Chat] Reaction change sync failed:",
              syncError,
            ),
          );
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
        () => {
          void refreshRoomLiveState().catch((syncError) =>
            console.warn(
              "[1Go Room Chat] Receipt change sync failed:",
              syncError,
            ),
          );
        },
      )
      .subscribe((status, error) => {
        if (status === "SUBSCRIBED") {
          realtimeReconnectAttemptRef.current = 0;
          console.info(
            `[1Go Room Chat] Realtime connected for room ${roomId}.`,
          );
          void refreshRoomLiveState().catch((syncError) =>
            console.warn(
              "[1Go Room Chat] Initial live reconciliation failed:",
              syncError,
            ),
          );
          void loadRoomHighlights().catch((syncError) =>
            console.warn(
              "[1Go Room Chat] Reply/mention refresh failed:",
              syncError,
            ),
          );
          if (typingStopTimeoutRef.current)
            broadcastRoomActivity("typing", true);
          if (recordingPresenceHeartbeatRef.current)
            broadcastRoomActivity("recording", true);
          return;
        }

        if (!mountedRef.current || channelRef.current !== channel) return;
        if (
          status === "CHANNEL_ERROR" ||
          status === "TIMED_OUT" ||
          status === "CLOSED"
        ) {
          if (status !== "CLOSED") {
            console.warn(
              `[1Go Room Chat] Realtime ${status.toLowerCase()} for room ${roomId}.`,
              error?.message || error || "No additional error details.",
            );
          }
          if (realtimeReconnectTimeoutRef.current) return;

          const attempt = Math.min(realtimeReconnectAttemptRef.current, 5);
          realtimeReconnectAttemptRef.current += 1;
          const delayMs = Math.min(20000, 1000 * 2 ** attempt);
          realtimeReconnectTimeoutRef.current = setTimeout(() => {
            realtimeReconnectTimeoutRef.current = null;
            if (mountedRef.current && channelRef.current === channel) {
              restartRealtimeRef.current?.();
            }
          }, delayMs);
        }
      });

    channelRef.current = channel;
  }, [
    broadcastRoomActivity,
    broadcastRoomReceiptChanges,
    hydrateImageMessages,
    hydrateProfileAvatars,
    loadProfiles,
    loadRoom,
    loadRoomHighlights,
    mapRow,
    persistRoomViewOnceAudit,
    refreshRoomLiveState,
    roomId,
    router,
  ]);

  const broadcastRoomMessageCreated = useCallback(
    (messageId: string, sentMessage?: ChatMessage) => {
      const currentUserId = userIdRef.current;
      const channel = channelRef.current;
      if (!messageId || !currentUserId) return;
      if (sentMessage?.viewOnce) {
        void persistRoomViewOnceAudit([sentMessage]).catch(() => undefined);
      }
      if (!channel) return;
      void channel
        .send({
          type: "broadcast",
          event: "room_message_created",
          payload: {
            room_id: roomId,
            message_id: messageId,
            sender_id: currentUserId,
            sent_at: Date.now(),
          },
        })
        .catch((error: unknown) => {
          console.warn(
            "[1Go Room Chat] Message-created broadcast failed:",
            error,
          );
        });
    },
    [persistRoomViewOnceAudit, roomId],
  );

  useEffect(() => {
    restartRealtimeRef.current = startRealtime;
    return () => {
      if (restartRealtimeRef.current === startRealtime)
        restartRealtimeRef.current = null;
    };
  }, [startRealtime]);

  /* ------------------------------------------------------------------------ */
  /* Initialize                                                               */
  /* ------------------------------------------------------------------------ */

  useEffect(() => {
    mountedRef.current = true;

    const initialize = async () => {
      try {
        realtimeMessageBufferRef.current.clear();
        realtimeDeletedMessageIdsRef.current.clear();

        setErrorMessage("");

        const currentUserId = await getCurrentUser();
        const warmRoomCache = roomScreenCache.get(roomId);
        const hasWarmRoomCache =
          Boolean(warmRoomCache) && warmRoomCache?.userId === currentUserId;
        const warmRoomMessages = (warmRoomCache?.messages ?? []).filter(
          (message) => !message.viewOnce || message.viewOnceAuditOnly,
        );

        void loadTimeFormatPreference();
        userIdRef.current = currentUserId;
        setDraftUserId(currentUserId);

        if (hasWarmRoomCache && warmRoomCache) {
          // Reuse the already-rendered account-owned conversation. The live
          // membership/server checks continue in the background, but the user
          // does not wait for them to see the room they just left.
          roomRef.current = warmRoomCache.room;
          setRoom(warmRoomCache.room);
          setRoomName(warmRoomCache.roomName || FALLBACK_ROOM_NAME);
          setRoomDescription(warmRoomCache.roomDescription || "");
          setRoomImage(warmRoomCache.imageUrl ?? null);
          setParticipantCount(warmRoomCache.participantCount ?? 0);
          if (messagesRef.current.length === 0 && warmRoomMessages.length) {
            setMessages(warmRoomMessages);
          }
          hasRestoredRoomDataRef.current = true;
          roomInitialLoadReadyRef.current = true;
          setLoading(false);

          const warmScrollPosition = roomScrollPositionCache.get(
            roomScrollPositionCacheKey(currentUserId, roomId),
          );
          if (warmScrollPosition) {
            restoredRoomDistanceFromBottomRef.current =
              warmScrollPosition.wasAtLatest ? 0 : null;
            restoredLegacyRoomScrollOffsetRef.current =
              warmScrollPosition.wasAtLatest
                ? null
                : warmScrollPosition.offsetY;
            roomScrollOffsetRef.current = warmScrollPosition.offsetY;
            isNearBottomRef.current = warmScrollPosition.wasAtLatest;
          }
          // The saved offset is applied non-animated after the warm list's
          // first layout. This does not wait for SQLite, expiry RPCs or fetches.
          setRoomScrollRestoreReady(false);
          requestAnimationFrame(() =>
            requestAnimationFrame(() =>
              restoreRoomInitialPositionRef.current?.(),
            ),
          );
        } else {
          setLoading(true);
        }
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

        restartRealtimeRef.current?.();

        await loadRoom(currentUserId, {
          preserveViewport: hasWarmRoomCache,
        });

        if (!mountedRef.current) {
          return;
        }

        roomInitialLoadReadyRef.current = true;
        setLoading(false);
        requestAnimationFrame(() => {
          requestAnimationFrame(() =>
            restoreRoomInitialPositionRef.current?.(),
          );
        });
      } catch (error: any) {
        console.error("Room initialization failed:", error);

        if (mountedRef.current) {
          if (hasRestoredRoomDataRef.current) {
            setErrorMessage("");
          } else {
            setErrorMessage(
              error?.message || "Unable to open this room right now.",
            );
          }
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

      if (realtimeReconnectTimeoutRef.current) {
        clearTimeout(realtimeReconnectTimeoutRef.current);
        realtimeReconnectTimeoutRef.current = null;
      }
      if (channelRef.current) {
        const activeChannel = channelRef.current;
        channelRef.current = null;
        void supabase.removeChannel(activeChannel);
      }
    };
  }, [
    getCurrentUser,
    loadTimeFormatPreference,
    loadRoom,
    loadRoomActivities,
    stopRoomRecordingPresence,
    stopRoomTyping,
  ]);

  useEffect(() => {
    // Expo Network listeners may be exposed either as an unsubscribe function
    // or as an EventSubscription with .remove(), depending on the installed
    // runtime/API wrapper. Always give React a real cleanup function.
    const networkSubscription: any = subscribeToOfflineNetwork((state) => {
      const currentUserId = userIdRef.current;
      if (state.isOnline && currentUserId && roomId) {
        void runOfflineSyncCycle(currentUserId)
          .then(() => {
            retryQueuedRoomMessagesRef.current?.();
            return refreshRoomLiveState();
          })
          .catch((syncError) =>
            console.warn(
              "[1Go Offline] Room outbox retry/reconciliation deferred:",
              syncError,
            ),
          );
      }
    });

    return () => {
      if (typeof networkSubscription === "function") {
        networkSubscription();
      } else if (
        networkSubscription &&
        typeof networkSubscription.remove === "function"
      ) {
        networkSubscription.remove();
      }
    };
  }, [refreshRoomLiveState, roomId]);

  useFocusEffect(
    useCallback(() => {
      let focused = true;
      void loadTimeFormatPreference();

      const currentUserId = userIdRef.current;
      if (!firstChatFocusRef.current) {
        firstChatFocusRef.current = true;
      } else if (currentUserId) {
        void loadRoom(currentUserId, { preserveViewport: true })
          .then(() => loadRoomActivities())
          .catch((error: any) => {
            console.warn(
              "[1Go Room Chat] Could not refresh room settings on return:",
              error?.message || error,
            );
          });
      }

      if (currentUserId) {
        void getOfflineNetworkState()
          .then((network) => {
            if (!network.isOnline || !focused) return undefined;
            return runOfflineSyncCycle(currentUserId).then(() => {
              retryQueuedRoomMessagesRef.current?.();
            });
          })
          .catch((error) =>
            console.warn(
              "[1Go Offline] Room outbox could not be checked on focus:",
              error,
            ),
          );
        void refreshRoomLiveState().catch((error) =>
          console.warn("[1Go Room Chat] Focus live refresh failed:", error),
        );
        void loadRoomHighlights().catch((error) =>
          console.warn(
            "[1Go Room Chat] Focus highlight refresh failed:",
            error,
          ),
        );
      }

      // Postgres changes are the primary delivery path. This short, scoped
      // reconciliation is a fallback for mobile transport interruptions and
      // missed reaction / receipt events; it does not reload the whole screen.
      const liveInterval = setInterval(() => {
        if (!focused || !userIdRef.current) return;
        void refreshRoomLiveState().catch((error) =>
          console.warn(
            "[1Go Room Chat] Live reconciliation will retry:",
            error,
          ),
        );
        void loadRoomHighlights().catch(() => undefined);
      }, 4000);
      const outboxInterval = setInterval(() => {
        const activeUserId = userIdRef.current;
        if (!focused || !activeUserId) return;
        void getOfflineNetworkState()
          .then((network) => {
            if (!network.isOnline || !focused) return undefined;
            return runOfflineSyncCycle(activeUserId).then(() => {
              retryQueuedRoomMessagesRef.current?.();
            });
          })
          .catch((error) =>
            console.warn(
              "[1Go Offline] Room queued-message retry check deferred:",
              error,
            ),
          );
      }, 15000);

      return () => {
        focused = false;
        clearInterval(liveInterval);
        clearInterval(outboxInterval);
      };
    }, [
      loadRoom,
      loadRoomActivities,
      loadTimeFormatPreference,
      loadRoomHighlights,
      refreshRoomLiveState,
    ]),
  );

  // Room-specific presence powers the header's aggregate "people online"
  // status. This intentionally uses the existing privacy-preserving metrics
  // RPC; it never reads individual room_presence rows or leaks member last-seen.
  useFocusEffect(
    useCallback(() => {
      if (!roomId || isMember !== true || !userIdRef.current) {
        setRoomOnlineCount(null);
        return;
      }

      let focused = true;
      let appActive = AppState.currentState === "active";
      let heartbeat: ReturnType<typeof setInterval> | null = null;
      let presenceApiUnavailable =
        roomPresenceUnavailableRoomRef.current === roomId;

      if (roomPresenceUnavailableRoomRef.current !== roomId) {
        roomPresenceUnavailableRoomRef.current = null;
      }

      const stopHeartbeat = () => {
        if (heartbeat) clearInterval(heartbeat);
        heartbeat = null;
      };

      const refreshRoomPresence = async () => {
        const currentUserId = userIdRef.current;
        if (
          !focused ||
          !appActive ||
          !currentUserId ||
          presenceApiUnavailable ||
          roomPresenceRequestInFlightRef.current
        )
          return;

        const network = await getOfflineNetworkState().catch(() => ({
          isOnline: false,
        }));
        if (!focused || !appActive) return;
        if (!network.isOnline) {
          setRoomOnlineCount(null);
          return;
        }

        roomPresenceRequestInFlightRef.current = true;
        try {
          const { error: touchError } = await (supabase as any).rpc(
            "touch_room_presence",
            {
              p_room_id: roomId,
            },
          );
          if (touchError) throw touchError;

          const { data, error } = await (supabase as any).rpc(
            "get_room_participant_metrics",
            {
              p_room_ids: [roomId],
            },
          );
          if (error) throw error;

          const metric = Array.isArray(data)
            ? (data.find(
                (row: any) => String(row.room_id) === String(roomId),
              ) ?? data[0])
            : data;
          if (!focused) return;
          if (!metric) {
            setRoomOnlineCount(0);
            return;
          }
          const nextOnlineCount = Number(metric.online_count);
          setRoomOnlineCount(
            Number.isFinite(nextOnlineCount)
              ? Math.max(0, nextOnlineCount)
              : null,
          );
        } catch (error: any) {
          if (focused) setRoomOnlineCount(null);
          const errorCode = String(error?.code || "");
          const errorMessage = String(error?.message || error || "");
          const missingPresenceApi =
            errorCode === "42883" ||
            errorCode === "PGRST202" ||
            /function .*?(touch_room_presence|get_room_participant_metrics).*? does not exist|could not find the function/i.test(
              errorMessage,
            );
          if (!presenceApiUnavailable) {
            console.warn(
              "[1Go Room Chat] Room presence refresh failed:",
              errorMessage,
            );
          }
          if (missingPresenceApi) {
            presenceApiUnavailable = true;
            roomPresenceUnavailableRoomRef.current = roomId;
          }
        } finally {
          roomPresenceRequestInFlightRef.current = false;
        }
      };

      const startHeartbeat = () => {
        stopHeartbeat();
        if (!focused || !appActive) return;
        void refreshRoomPresence();
        heartbeat = setInterval(() => void refreshRoomPresence(), 30_000);
      };

      startHeartbeat();
      const handleAppStateChange = (state: string) => {
        appActive = state === "active";
        if (appActive) {
          startHeartbeat();
        } else {
          stopHeartbeat();
          setRoomOnlineCount(null);
          clearRoomPresenceBestEffort(roomId);
        }
      };
      // React Native normally returns an EventSubscription with .remove(),
      // but keep cleanup compatible with runtimes that return an unsubscribe
      // function or expose only the legacy removeEventListener API.
      const appStateSubscription: any = AppState.addEventListener(
        "change",
        handleAppStateChange,
      );
      const networkSubscription: any = subscribeToOfflineNetwork((state) => {
        if (state.isOnline) {
          startHeartbeat();
        } else {
          setRoomOnlineCount(null);
        }
      });

      return () => {
        focused = false;
        stopHeartbeat();
        try {
          if (typeof appStateSubscription === "function") {
            appStateSubscription();
          } else if (typeof appStateSubscription?.remove === "function") {
            appStateSubscription.remove();
          } else if (
            typeof (AppState as any).removeEventListener === "function"
          ) {
            (AppState as any).removeEventListener(
              "change",
              handleAppStateChange,
            );
          }
        } catch (cleanupError) {
          // An unsupported listener cleanup shape must never crash navigation.
          console.warn(
            "[1Go Room Chat] AppState listener cleanup failed:",
            cleanupError,
          );
        }
        if (typeof networkSubscription === "function") {
          networkSubscription();
        } else if (
          networkSubscription &&
          typeof networkSubscription.remove === "function"
        ) {
          networkSubscription.remove();
        }
        setRoomOnlineCount(null);
        clearRoomPresenceBestEffort(roomId);
      };
    }, [isMember, roomId]),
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
    roomScrollRestoreAppliedRef.current = false;
    roomScrollUserInteractedRef.current = false;
    roomRestoreFollowLatestRef.current = false;
    mediaPreviewAttemptedRef.current.clear();
    setMediaPreviewUrls({});
    isNearBottomRef.current = true;
    setShowJumpToLatest(false);
    setShowMenu(false);
    setIsMember(null);
    setIsRoomAdmin(false);
    setJoinRequestStatus(null);

    const currentOwnerId = userIdRef.current || activeRoomScrollOwnerId;
    const cacheCandidate = roomScreenCache.get(roomId);
    const cachedRoom =
      currentOwnerId && cacheCandidate?.userId === currentOwnerId
        ? cacheCandidate
        : undefined;
    const warmPosition = currentOwnerId
      ? roomScrollPositionCache.get(
          roomScrollPositionCacheKey(currentOwnerId, roomId),
        )
      : undefined;

    if (cachedRoom) {
      const warmMessages = cachedRoom.messages.filter(
        (message) => !message.viewOnce || message.viewOnceAuditOnly,
      );
      roomRef.current = cachedRoom.room;
      setRoom(cachedRoom.room);
      setRoomName(cachedRoom.roomName || FALLBACK_ROOM_NAME);
      setRoomDescription(cachedRoom.roomDescription || "");
      setRoomImage(cachedRoom.imageUrl ?? null);
      setParticipantCount(cachedRoom.participantCount ?? 0);
      setMessages(warmMessages);
      hasRestoredRoomDataRef.current = true;
      // A valid warm snapshot is ready immediately. The saved offset is
      // restored after FlatList measures the existing rows.
      roomInitialLoadReadyRef.current = true;
      if (warmPosition) {
        restoredRoomDistanceFromBottomRef.current = warmPosition.wasAtLatest
          ? 0
          : null;
        restoredLegacyRoomScrollOffsetRef.current = warmPosition.wasAtLatest
          ? null
          : warmPosition.offsetY;
        roomScrollOffsetRef.current = warmPosition.offsetY;
        isNearBottomRef.current = warmPosition.wasAtLatest;
      } else {
        restoredRoomDistanceFromBottomRef.current = null;
        restoredLegacyRoomScrollOffsetRef.current = null;
        roomScrollOffsetRef.current = 0;
      }
      setRoomScrollRestoreReady(false);
      setLoading(false);
      setErrorMessage("");
      requestAnimationFrame(() =>
        requestAnimationFrame(() => restoreRoomInitialPositionRef.current?.()),
      );
    } else {
      roomInitialLoadReadyRef.current = false;
      hasRestoredRoomDataRef.current = false;
      restoredRoomDistanceFromBottomRef.current = null;
      restoredLegacyRoomScrollOffsetRef.current = null;
      roomScrollOffsetRef.current = 0;
      setRoomScrollRestoreReady(false);
      roomRef.current = null;
      setRoom(null);
      setRoomName(FALLBACK_ROOM_NAME);
      setRoomDescription("");
      setRoomImage(null);
      setParticipantCount(0);
      setMessages([]);
      setLoading(true);
    }
  }, [roomId]);

  // Keep the warm cache current so returning to an active room shows its latest
  // messages immediately instead of briefly showing an older conversation.
  useEffect(() => {
    if (!room || String(room.id || "") !== roomId) {
      return;
    }

    const existingCache = roomScreenCache.get(roomId);
    if (!existingCache || existingCache.userId !== userIdRef.current) {
      return;
    }

    roomScreenCache.set(roomId, {
      ...existingCache,
      room,
      roomName,
      roomDescription,
      participantCount,
      isMember: Boolean(isMember),
      joinRequestStatus,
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
    joinRequestStatus,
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

        if (showPendingRoomPreview) {
          if (!attachmentSending) {
            setShowPendingRoomPreview(false);
            setPendingRoomMedia(null);
            setPendingRoomCropIndex(null);
            setCameraCaption("");
          }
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
    showPendingRoomPreview,
    attachmentSending,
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
    const source = roomRef.current || {};
    const visibilityValue = String(
      source.new_member_history_visibility ||
        (source.show_history_to_new_members === false ? "none" : "full"),
    );
    const initialRoom = {
      id: roomId,
      name: roomName || String(source.name || source.title || "Room"),
      category: source.category ?? null,
      description: roomDescription || String(source.description || ""),
      imageUrl: roomImage ?? null,
      imagePath:
        source.image_url ||
        source.cover_image_url ||
        source.thumbnail_url ||
        null,
      status: String(source.status || "active"),
      participants: Number(participantCount || 0),
      onlineParticipants: Number(roomOnlineCount || 0),
      historyVisibility: ["full", "last_30_days", "none"].includes(
        visibilityValue,
      )
        ? visibilityValue
        : "full",
      maxParticipants: Number(
        source.max_participants || source.participant_limit || 0,
      ),
      creatorId: source.creator_id ? String(source.creator_id) : null,
      roomOrigin: source.room_origin === "general" ? "general" : "individual",
      joinApprovalRequired: Boolean(source.join_approval_required),
      adminsOnlyMessaging: Boolean(source.admins_only_messaging),
      allowLinks: source.allow_links !== false,
      allowVoiceCalls: source.allow_voice_calls !== false,
      allowVideoCalls: source.allow_video_calls === true,
      allowPolls: source.allow_polls !== false,
      allowEvents: source.allow_events !== false,
      allowPhotos: source.allow_photos !== false,
      allowVideos: source.allow_videos !== false,
      allowDocuments: source.allow_documents !== false,
      allowLocations: source.allow_locations !== false,
      allowVoiceMessages: source.allow_voice_messages !== false,
      messagesPerMinute:
        source.messages_per_minute == null
          ? null
          : Number(source.messages_per_minute),
      spamWarningsBeforeRemoval: Number(
        source.spam_warnings_before_removal || 2,
      ),
      spamWindowMinutes: Number(source.spam_window_minutes || 10),
      disappearingMessagesDurationSeconds: Number(
        source.disappearing_messages_duration_seconds ??
          source.disappearingMessagesDurationSeconds ??
          0,
      ),
    };
    const seed = {
      room: initialRoom,
      currentUserId: userIdRef.current,
      isMember: isMemberRef.current === true,
      isRoomAdmin,
    };
    router.push({
      pathname: "/(app)/room-info/[id]",
      params: {
        id: roomId,
        seed: JSON.stringify(seed),
      },
    } as any);
  }, [
    isRoomAdmin,
    participantCount,
    roomDescription,
    roomImage,
    roomName,
    roomOnlineCount,
    roomId,
    router,
  ]);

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

      // Keep navigation immediate and pass only the identity already available
      // in this account's encrypted room-profile snapshot. The profile route
      // uses it as a loading placeholder while its full data refreshes.
      const cachedProfile = profileCacheRef.current[profileId];
      const previewName = getProfileName(cachedProfile);
      const previewUsername = getProfileUsername(cachedProfile) || "";

      router.push({
        pathname: "/(app)/profile/[id]",
        params: {
          id: profileId,
          previewName: previewName !== "User" ? previewName : "",
          previewUsername,
        },
      } as any);
    },
    [router],
  );

  const handleParticipantAvatarPreviewPress = useCallback(
    (participantId: string, avatarUrl: string | null, name: string) => {
      const profileId = String(participantId || "").trim();
      const cachedProfile = profileId
        ? profileCacheRef.current[profileId]
        : undefined;
      const cachedAvatar = getProfileAvatar(cachedProfile);
      const candidate = cachedAvatar || avatarUrl;
      const directUri =
        candidate && /^(?:https?:|file:|content:|data:)/i.test(candidate)
          ? candidate
          : null;
      const isProfileStorageUrl = Boolean(
        directUri &&
        /\/storage\/v1\/object\/(?:public|sign|authenticated)\/profile-media\//i.test(
          directUri,
        ),
      );
      const requestId = ++participantAvatarPreviewRequestRef.current;

      setParticipantAvatarPreview({
        name:
          name && name !== "User"
            ? name
            : getProfileName(cachedProfile) || "Participant",
        // Expiring Supabase URLs are re-signed before display instead of leaving
        // a broken image on screen while the replacement is being resolved.
        uri: isProfileStorageUrl ? null : directUri,
      });
      setParticipantAvatarPreviewLoading(
        Boolean(profileId && (!directUri || isProfileStorageUrl)),
      );

      if (!profileId) {
        setParticipantAvatarPreviewLoading(false);
        return;
      }
      // External and local image URLs are already renderable. Only stored
      // profile-media paths/URLs require resolution through Supabase Storage.
      if (directUri && !isProfileStorageUrl) {
        setParticipantAvatarPreviewLoading(false);
        return;
      }

      void (async () => {
        try {
          if (!profileCacheRef.current[profileId])
            await loadProfiles([profileId]);
          await hydrateProfileAvatars([profileId]);
          const profile = profileCacheRef.current[profileId];
          const resolvedCandidate = getProfileAvatar(profile);
          const resolvedUri =
            resolvedCandidate &&
            /^(?:https?:|file:|content:|data:)/i.test(resolvedCandidate)
              ? resolvedCandidate
              : null;
          if (participantAvatarPreviewRequestRef.current !== requestId) return;
          setParticipantAvatarPreview((current) =>
            current
              ? {
                  name:
                    getProfileName(profile) !== "User"
                      ? getProfileName(profile)
                      : current.name,
                  uri: resolvedUri,
                }
              : current,
          );
        } catch (error) {
          console.warn(
            "[1Go Room Chat] Participant photo could not be resolved:",
            error,
          );
        } finally {
          if (participantAvatarPreviewRequestRef.current === requestId) {
            setParticipantAvatarPreviewLoading(false);
          }
        }
      })();
    },
    [hydrateProfileAvatars, loadProfiles],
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
        const body = isSharedPostMessage(message)
          ? "Shared post"
          : message.messageBody || "";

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
      roomRestoreFollowLatestRef.current = false;
      roomScrollUserInteractedRef.current = true;
      const timelineIndex = timelineItems.findIndex(
        (entry) => entry.kind === "message" && entry.message.id === message.id,
      );
      if (timelineIndex < 0) return;
      pendingRoomScrollIndexRef.current = {
        index: timelineIndex,
        animated: true,
        viewPosition: 0.4,
      };
      if (!roomScrollGestureActiveRef.current) {
        listRef.current?.scrollToIndex({
          index: timelineIndex,
          animated: true,
          viewPosition: 0.4,
        });
      }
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
    // View Once is opened only through its dedicated tap flow. Never expose
    // the ordinary long-press action sheet for ephemeral content.
    if (
      message.viewOnce ||
      message.viewedByMe ||
      message.deletedAt ||
      message.messageType === "admin_deleted"
    )
      return;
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

    if (!message || message.viewOnce || message.viewedByMe) {
      return;
    }

    setSelectedMessage(null);
    setEditingMessageId(null);
    setReplyingTo(buildRoomReplySnapshot(message));
  }, [selectedMessage]);

  const reactToSelectedMessage = useCallback(
    async (reaction: string) => {
      const message = selectedMessage;
      const currentUserId = userIdRef.current;
      if (
        isMember !== true ||
        !message ||
        message.viewOnce ||
        message.viewedByMe ||
        !currentUserId ||
        message.isOptimistic ||
        message.messageType === "admin_deleted"
      )
        return;

      setSelectedMessage(null);
      try {
        const table = (supabase as any).from("room_message_reactions");
        const { data: existingRows, error: lookupError } = await table
          .select("id,reaction")
          .eq("message_id", message.id)
          .eq("user_id", currentUserId)
          .eq("room_id", roomId);
        if (lookupError) throw lookupError;

        const existing = (existingRows || []) as Array<{
          id: string;
          reaction: string;
        }>;
        const currentReaction = existing[0]?.reaction || null;
        const isTogglingOff = currentReaction === reaction;

        if (isTogglingOff) {
          // Tapping the current reaction removes it.
          const { error } = await table
            .delete()
            .eq("message_id", message.id)
            .eq("user_id", currentUserId)
            .eq("room_id", roomId);
          if (error) throw error;
        } else {
          // A unique (message_id, user_id) index plus upsert makes replacing
          // a reaction atomic across fast taps and multiple devices.
          const { error } = await table.upsert(
            {
              room_id: roomId,
              message_id: message.id,
              user_id: currentUserId,
              reaction,
            },
            { onConflict: "message_id,user_id" },
          );
          if (error) throw error;
        }

        const reactionChannel = channelRef.current;
        if (reactionChannel) {
          void reactionChannel
            .send({
              type: "broadcast",
              event: "room_message_reaction_changed",
              payload: {
                room_id: roomId,
                message_id: message.id,
                user_id: currentUserId,
                reaction: isTogglingOff ? null : reaction,
                sent_at: Date.now(),
              },
            })
            .catch((broadcastError: unknown) => {
              console.warn(
                "[1Go Room Chat] Reaction broadcast failed:",
                broadcastError,
              );
            });
        }

        const { data: rows, error: reloadError } = await table
          .select("message_id,user_id,reaction")
          .eq("room_id", roomId);
        if (reloadError) throw reloadError;
        const normalizedReactions = buildRoomReactionState(
          rows || [],
          currentUserId,
        );
        setMessageReactions(normalizedReactions.summaryForUi);
        setUserMessageReactions(normalizedReactions.mine);
      } catch (error: any) {
        Alert.alert(
          "Reaction not saved",
          error?.message || "Please try again.",
        );
      }
    },
    [isMember, roomId, selectedMessage],
  );

  const copyMessage = useCallback(async () => {
    const message = selectedMessage;

    if (!message) {
      return;
    }

    setSelectedMessage(null);

    const textToCopy = isSharedPostMessage(message)
      ? "Shared post"
      : message.messageBody?.trim();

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
      message.deletedAt ||
      message.messageType === "admin_deleted"
    )
      return;

    setSelectedMessage(null);
    Alert.alert(
      ownMessage ? "Delete message?" : "Delete message for everyone?",
      ownMessage
        ? "The message will be replaced with 'This message was deleted' for everyone."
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
            const deletedAt = new Date().toISOString();
            const deletedMessage: ChatMessage = {
              ...previousMessage,
              deletedAt,
              messageType: "deleted",
              messageBody: null,
              mediaPath: null,
              mediaUrl: null,
              imageWidth: undefined,
              imageHeight: undefined,
              replyTo: null,
              replyToId: null,
              attachmentKind: null,
              attachmentMetadata: null,
              viewOnce: false,
              viewedByMe: false,
              openedByRecipient: false,
              isPinned: false,
              editedAt: null,
              isOptimistic: false,
            };
            setMessages((current) =>
              current.map((item) =>
                item.id === previousMessage.id ? deletedMessage : item,
              ),
            );
            cacheRoomChatMessage(roomId, deletedMessage);
            const { error } = await supabase
              .from("room_messages")
              .update({ deleted_at: deletedAt })
              .eq("id", previousMessage.id)
              .eq("room_id", roomId)
              .eq("sender_id", currentUserId);
            if (error) {
              setMessages((current) =>
                current.map((item) =>
                  item.id === previousMessage.id ? previousMessage : item,
                ),
              );
              cacheRoomChatMessage(roomId, previousMessage);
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

    const sourceRoom = roomRef.current || room;
    const payload = encodeURIComponent(
      JSON.stringify({
        id: message.id,
        roomId: message.roomId,
        messageType: message.messageType,
        messageBody: message.messageBody,
        mediaPath: message.mediaPath,
        sourceType: "room",
        sourceBucket: STORAGE_BUCKET,
        sourceRoomId: message.roomId,
        sourceRoomName: sourceRoom?.name || roomName || "Room",
        sourceRoomImageUrl: sourceRoom?.image_url || roomImage || null,
        sourceSenderId: message.isAnonymous ? null : message.senderId,
        sourceSenderName: message.isAnonymous
          ? "Anonymous"
          : message.senderName,
        attachmentKind: message.attachmentKind || null,
        attachmentMetadata: message.attachmentMetadata || null,
        messageMeta: {
          forwardedFrom: message.attachmentMetadata?.forwardedFrom || null,
          kind: message.attachmentMetadata?.kind || null,
          payload: message.attachmentMetadata?.payload || null,
        },
        audioDurationMs: Number.isFinite(Number(message.audioDuration))
          ? Number(message.audioDuration) * 1000
          : null,
        isAnonymous: Boolean(message.isAnonymous),
        viewOnce: Boolean(message.viewOnce),
      }),
    );

    router.push({
      pathname: "/(app)/(tabs)/messages",
      params: {
        tab: "all",
        forward: payload,
      },
    });
  }, [room, roomImage, roomName, router, selectedMessage]);

  const startAudioRecording = useCallback(async () => {
    if (
      recordingActionInProgressRef.current ||
      recording ||
      voiceDraft ||
      sendingVoiceDraft
    )
      return;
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
    recordingActionInProgressRef.current = true;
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
    } finally {
      recordingActionInProgressRef.current = false;
    }
  }, [
    audioRecorder,
    broadcastRoomActivity,
    canSendRoomMessages,
    stopRoomRecordingPresence,
    stopRoomTyping,
    recording,
    voiceDraft,
    sendingVoiceDraft,
  ]);

  const queueRoomAttachment = useCallback(
    async (params: {
      message: ChatMessage;
      row: Record<string, any>;
      localUri: string;
      contentType: string;
      retry?: boolean;
    }) => {
      const currentUserId = userIdRef.current;
      if (!currentUserId || !roomId) throw new Error("The room is not ready.");
      if (params.message.viewOnce || params.row.view_once === true) {
        throw new Error(
          "View Once attachments require an internet connection and cannot be queued.",
        );
      }
      if (
        String(params.row.sender_id || "") !== currentUserId ||
        String(params.row.room_id || "") !== roomId
      ) {
        throw new Error(
          "The attachment does not belong to this room or account.",
        );
      }
      const outboxKey = `attachment:${params.message.id}`;
      if (roomOutboxInFlightRef.current.has(outboxKey)) return;
      roomOutboxInFlightRef.current.add(outboxKey);
      const initialNetwork = await getOfflineNetworkState().catch(() => ({
        isOnline: false,
      }));

      const queuedAt =
        params.message.deliveryQueuedAt || new Date().toISOString();
      const initialMessage: ChatMessage = {
        ...params.message,
        mediaPath: String(
          params.row.media_url || params.message.mediaPath || "",
        ),
        mediaUrl: params.localUri,
        isOptimistic: true,
        deliveryStatus: initialNetwork.isOnline ? "sending" : "queued",
        deliveryError: null,
        deliveryQueuedAt: queuedAt,
        deliveryRetryRequired: false,
      };
      cacheRoomChatMessage(roomId, initialMessage);
      setMessages((current) => mergeRoomChatMessage(current, initialMessage));
      // Keep the local recording/picker file in the room snapshot before any
      // network operation. View Once items remain excluded by the snapshot API.
      await persistRoomMessageSnapshot(initialMessage).catch((error) =>
        console.warn(
          "[1Go Offline] Initial room attachment snapshot deferred:",
          error,
        ),
      );

      try {
        let storedLocalUri = params.localUri;
        try {
          const stored = await persistMediaForOffline(currentUserId, {
            mediaKey: `room:${roomId}:${params.message.id}`,
            uri: params.localUri,
            mimeType: params.contentType,
            pinned: true,
          });
          storedLocalUri = stored.localUri;
          if (isRoomMediaLocalUri(stored.localUri)) {
            setDownloadedRoomMediaUris((current) => ({
              ...current,
              [params.message.id]: stored.localUri,
            }));
          }
        } catch (mediaError) {
          const mediaNetwork = await getOfflineNetworkState().catch(() => ({
            isOnline: false,
          }));
          if (mediaNetwork.isOnline && !isRoomNetworkFailure(mediaError)) {
            throw mediaError;
          }
          // The source URI is still a valid retry candidate. Do not turn an
          // offline voice note/photo/file into a hard failure just because the
          // durable-media helper could not finish while connectivity is down.
          console.warn(
            "[1Go Offline] Room media pinning deferred until connectivity returns:",
            mediaError,
          );
        }

        const network = await getOfflineNetworkState().catch(() => ({
          isOnline: false,
        }));
        const queuedMessage: ChatMessage = {
          ...initialMessage,
          mediaUrl: storedLocalUri,
          attachmentMetadata:
            params.row.attachment_metadata ||
            params.message.attachmentMetadata ||
            null,
          mediaSizeBytes:
            Number(
              params.row.attachment_metadata?.size ||
                params.message.mediaSizeBytes ||
                0,
            ) || undefined,
          isOptimistic: true,
          deliveryStatus: network.isOnline ? "sending" : "queued",
          deliveryError: null,
          deliveryQueuedAt: queuedAt,
          deliveryRetryRequired: false,
        };

        await persistRoomMessageSnapshot(queuedMessage);
        try {
          await enqueueOfflineOperation(currentUserId, {
            operation: "room_attachment.send",
            entityType: "room_attachment",
            entityId: params.message.id,
            idempotencyId: params.retry
              ? `room-attachment-retry:${params.message.id}:${Date.now()}`
              : `room-attachment:${params.message.id}`,
            payload: {
              row: params.row,
              bucket: STORAGE_BUCKET,
              localUri: storedLocalUri,
              contentType: params.contentType,
              cachedMessage: queuedMessage,
            },
          });
        } catch (queueError) {
          const afterQueue = await getOfflineNetworkState().catch(() => ({
            isOnline: false,
          }));
          if (afterQueue.isOnline && !isRoomNetworkFailure(queueError)) {
            throw queueError;
          }
          const deferredMessage: ChatMessage = {
            ...queuedMessage,
            deliveryStatus: "queued",
            deliveryRetryRequired: true,
            deliveryError: String(
              (queueError as any)?.message ||
                queueError ||
                "Waiting for a connection to queue this attachment.",
            ),
          };
          await persistRoomMessageSnapshot(deferredMessage).catch(
            () => undefined,
          );
          cacheRoomChatMessage(roomId, deferredMessage);
          setMessages((current) =>
            mergeRoomChatMessage(current, deferredMessage),
          );
          setUnreadMessageId(null);
          setReplyingTo(null);
          roomOutboxInFlightRef.current.delete(outboxKey);
          return;
        }

        cacheRoomChatMessage(roomId, queuedMessage);
        setMessages((current) => mergeRoomChatMessage(current, queuedMessage));
        setUnreadMessageId(null);
        setReplyingTo(null);

        if (network.isOnline) {
          // Reconcile the ordered room log only; do not reload room metadata or
          // reset the user's current viewport.
          void runOfflineSyncCycle(currentUserId)
            .then(() => refreshRoomLiveState())
            .catch((syncError) =>
              console.warn(
                "[1Go Offline] Room attachment sync will retry:",
                syncError,
              ),
            );
        }
        roomOutboxInFlightRef.current.delete(outboxKey);
      } catch (error: any) {
        const network = await getOfflineNetworkState().catch(() => ({
          isOnline: false,
        }));
        if (!network.isOnline || isRoomNetworkFailure(error)) {
          const deferredMessage: ChatMessage = {
            ...initialMessage,
            mediaUrl: params.localUri,
            deliveryStatus: "queued",
            deliveryQueuedAt: queuedAt,
            deliveryRetryRequired: true,
            deliveryError: String(
              error?.message ||
                error ||
                "Waiting for a connection to send this attachment.",
            ),
          };
          await persistRoomMessageSnapshot(deferredMessage).catch(
            (cacheError) =>
              console.warn(
                "[1Go Offline] Deferred room attachment snapshot could not be saved:",
                cacheError,
              ),
          );
          cacheRoomChatMessage(roomId, deferredMessage);
          setMessages((current) =>
            mergeRoomChatMessage(current, deferredMessage),
          );
          setUnreadMessageId(null);
          setReplyingTo(null);
          roomOutboxInFlightRef.current.delete(outboxKey);
          return;
        }

        const failedMessage: ChatMessage = {
          ...initialMessage,
          deliveryStatus: "failed",
          deliveryError: String(
            error?.message || error || "Attachment could not be queued.",
          ),
        };
        await persistRoomMessageSnapshot(failedMessage).catch((cacheError) =>
          console.warn(
            "[1Go Offline] Could not persist failed room attachment locally:",
            cacheError,
          ),
        );
        cacheRoomChatMessage(roomId, failedMessage);
        setMessages((current) => mergeRoomChatMessage(current, failedMessage));
        roomOutboxInFlightRef.current.delete(outboxKey);
        throw error;
      }
    },
    [roomId, persistRoomMessageSnapshot, refreshRoomLiveState],
  );

  const stopAudioRecording = useCallback(async () => {
    if (!recording || recordingActionInProgressRef.current) return;
    recordingActionInProgressRef.current = true;
    try {
      await audioRecorder.stop();
      stopRoomRecordingPresence();
      const uri = audioRecorder.uri;
      const durationSeconds = Math.max(
        1,
        recordingStartedAtRef.current
          ? Math.floor((Date.now() - recordingStartedAtRef.current) / 1000)
          : recordingSeconds,
      );
      setRecording(false);
      recordingStartedAtRef.current = null;
      setRecordingSeconds(0);
      await setAudioModeAsync({
        playsInSilentMode: true,
        allowsRecording: false,
      });
      if (!uri) throw new Error("The recording file could not be found.");
      if (!userIdRef.current || !roomId || !canSendRoomMessages) {
        throw new Error(
          "You no longer have permission to send messages in this room.",
        );
      }
      if (roomRef.current?.allow_voice_messages === false) {
        throw new Error(
          "The room admin disabled voice messages before this recording was stopped.",
        );
      }
      const localFile = new File(uri);
      const fileSize = Number(localFile.size || 0);
      if (!fileSize || fileSize < 1000) {
        throw new Error(
          `The recorded audio file could not be read correctly. File size: ${fileSize || 0} bytes.`,
        );
      }
      setVoiceDraft({ uri, durationSeconds });
    } catch (error: any) {
      stopRoomRecordingPresence();
      setRecording(false);
      recordingStartedAtRef.current = null;
      setRecordingSeconds(0);
      Alert.alert(
        "Recording unavailable",
        error?.message || "The recorded voice note could not be prepared.",
      );
    } finally {
      setAudioModeAsync({
        playsInSilentMode: true,
        allowsRecording: false,
      }).catch(() => undefined);
      recordingActionInProgressRef.current = false;
    }
  }, [
    audioRecorder,
    recording,
    recordingSeconds,
    stopRoomRecordingPresence,
    roomId,
    canSendRoomMessages,
  ]);

  const deleteVoiceDraft = useCallback(async () => {
    const draft = voiceDraft;
    setVoiceDraft(null);
    if (draft?.uri) {
      await FileSystem.deleteAsync(draft.uri, { idempotent: true }).catch(
        () => undefined,
      );
    }
  }, [voiceDraft]);

  const sendVoiceDraft = useCallback(async () => {
    if (
      !voiceDraft ||
      sendingVoiceDraft ||
      recordingActionInProgressRef.current
    )
      return;
    recordingActionInProgressRef.current = true;
    setSendingVoiceDraft(true);
    const optimisticId = Crypto.randomUUID();
    let uploadedPath: string | null = null;
    let optimisticMessageAdded = false;
    try {
      const { uri, durationSeconds } = voiceDraft;
      const currentUserId = userIdRef.current;
      if (!currentUserId || !roomId || !canSendRoomMessages)
        throw new Error(
          "You no longer have permission to send messages in this room.",
        );
      if (roomRef.current?.allow_voice_messages === false)
        throw new Error(
          "The room admin disabled voice messages before this recording was sent.",
        );
      const replyContext = replyingTo;
      const localFile = new File(uri);
      const fileSize = Number(localFile.size || 0);
      if (!fileSize || fileSize < 1000)
        throw new Error(
          "The recorded audio file could not be read correctly. Please record again.",
        );

      const localAudio: ChatMessage = {
        id: optimisticId,
        roomId,
        senderId: currentUserId,
        senderName: "You",
        senderUsername: null,
        senderAvatar: null,
        isAnonymous: anonymousPosting,
        viewOnce: viewOnceNext,
        messageType: "audio",
        messageBody: null,
        mediaPath: uri,
        mediaUrl: uri,
        createdAt: new Date().toISOString(),
        isOptimistic: true,
        deliveryStatus: viewOnceNext ? "sending" : "queued",
        deliveryQueuedAt: new Date().toISOString(),
        deliveryRetryRequired: false,
        audioDuration: durationSeconds,
        mentions: [],
        replyToId: replyContext?.id || null,
        replyTo: replyContext || null,
      };
      cacheRoomChatMessage(roomId, localAudio);
      setMessages((current) => [...current, localAudio]);
      optimisticMessageAdded = true;
      requestAnimationFrame(() =>
        scrollRoomToLatestIfAllowedRef.current?.(true),
      );

      const fileName = `voice-${optimisticId}.m4a`;
      const storagePath = `${roomId}/${currentUserId}/${fileName}`;
      const createdAt = localAudio.createdAt;
      const audioRow = {
        id: optimisticId,
        room_id: roomId,
        sender_id: currentUserId,
        message_type: "audio",
        message_body: replyContext?.id
          ? encodeMessageBody("", {
              replyToId: replyContext.id,
              replyToSnapshot: replyContext,
              mentions: [],
            })
          : null,
        media_url: storagePath,
        attachment_metadata: {
          name: fileName,
          mimeType: "audio/mp4",
          size: fileSize,
        },
        audio_duration_ms: durationSeconds * 1000,
        audio_mime_type: "audio/mp4",
        is_anonymous: anonymousPosting,
        view_once: false,
        created_at: createdAt,
      };
      if (!viewOnceNext) {
        await queueRoomAttachment({
          message: localAudio,
          row: audioRow,
          localUri: uri,
          contentType: "audio/mp4",
        });
        setReplyingTo(null);
        consumeComposerModes();
        setVoiceDraft(null);
        setUnreadMessageId(null);
        return;
      }

      setMessages((current) =>
        current.map((message) =>
          message.id === optimisticId
            ? { ...message, mediaPath: storagePath }
            : message,
        ),
      );
      const arrayBuffer = await localFile.arrayBuffer();
      if (arrayBuffer.byteLength < 1000)
        throw new Error(
          "The recorded audio data is incomplete. Please record again.",
        );
      const { error: uploadError } = await supabase.storage
        .from(STORAGE_BUCKET)
        .upload(storagePath, arrayBuffer, {
          contentType: "audio/mp4",
          cacheControl: "3600",
          upsert: false,
        });
      if (uploadError) throw uploadError;
      uploadedPath = storagePath;

      const messageBody = replyContext?.id
        ? encodeMessageBody("", {
            replyToId: replyContext.id,
            replyToSnapshot: replyContext,
            mentions: [],
          })
        : null;
      const { data, error } = await supabase
        .from("room_messages")
        .insert({
          ...audioRow,
          message_body: messageBody,
          view_once: viewOnceNext,
        })
        .select("*")
        .single();
      if (error) throw error;
      if (!data) throw new Error("The audio message was not saved.");
      const authoritative = mapRow(data as Record<string, any>, currentUserId);
      broadcastRoomMessageCreated(String(data.id), authoritative);
      setMessages((current) =>
        current.map((message) =>
          message.id === optimisticId
            ? {
                ...authoritative,
                mediaPath: storagePath,
                mediaUrl: uri,
                audioDuration: durationSeconds,
                replyTo: replyContext || null,
                isOptimistic: false,
              }
            : message,
        ),
      );
      setReplyingTo(null);
      consumeComposerModes();
      setVoiceDraft(null);
      setUnreadMessageId(null);
      uploadedPath = null;
    } catch (error: any) {
      if (viewOnceNext) {
        setMessages((current) =>
          current.filter((message) => message.id !== optimisticId),
        );
      } else if (optimisticMessageAdded) {
        const failureMessage = String(
          error?.message || error || "Voice message could not be sent.",
        );
        setMessages((current) =>
          current.map((message) =>
            message.id === optimisticId
              ? {
                  ...message,
                  isOptimistic: true,
                  deliveryStatus: "failed",
                  deliveryError: failureMessage,
                }
              : message,
          ),
        );
        setVoiceDraft(null);
      }
      if (uploadedPath)
        await supabase.storage
          .from(STORAGE_BUCKET)
          .remove([uploadedPath])
          .catch(() => undefined);
      Alert.alert(
        "Audio not sent",
        error?.message ||
          "Something went wrong while sending the audio message.",
      );
    } finally {
      setSendingVoiceDraft(false);
      setAudioModeAsync({
        playsInSilentMode: true,
        allowsRecording: false,
      }).catch(() => undefined);
      recordingActionInProgressRef.current = false;
    }
  }, [
    voiceDraft,
    sendingVoiceDraft,
    roomId,
    canSendRoomMessages,
    replyingTo,
    anonymousPosting,
    viewOnceNext,
    queueRoomAttachment,
    consumeComposerModes,
    mapRow,
    broadcastRoomMessageCreated,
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

      if (!currentUserId || !roomId || isMember !== true) {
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
      if (!incomingCallRequest || !roomId || isMember !== true) {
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
    [incomingCallRequest, isMember, room, roomId],
  );

  const exportChat = useCallback(async () => {
    const content = visibleMessages
      .map((message) => {
        const body =
          (isSharedPostMessage(message)
            ? "[Shared post]"
            : message.messageBody) ||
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

  const retryRoomTextMessage = useCallback(
    async (message: ChatMessage) => {
      const currentUserId = userIdRef.current;
      const isDocument = message.attachmentKind === "document";
      const isLocation = message.attachmentKind === "location";
      const isAttachment =
        isDocument || ["image", "video", "audio"].includes(message.messageType);

      if (isAttachment) {
        if (
          !currentUserId ||
          !roomId ||
          message.senderId !== currentUserId ||
          message.viewOnce ||
          (message.deliveryStatus !== "failed" &&
            !(
              message.deliveryStatus === "queued" &&
              message.deliveryRetryRequired
            ))
        )
          return;

        const stored = await getStoredMedia(
          currentUserId,
          `room:${roomId}:${message.id}`,
        ).catch(() => null);
        const mediaUrlIsLocal = Boolean(
          message.mediaUrl && /^(file|content):\/\//i.test(message.mediaUrl),
        );
        const localUri =
          stored?.localUri || (mediaUrlIsLocal ? message.mediaUrl! : null);
        const storagePath = message.mediaPath;
        if (
          !localUri ||
          !storagePath ||
          /^(file|content):\/\//i.test(storagePath)
        ) {
          const failedMessage: ChatMessage = {
            ...message,
            deliveryStatus: "failed",
            deliveryError:
              "The saved attachment is no longer available on this device.",
          };
          setMessages((current) =>
            current.map((item) =>
              item.id === message.id ? failedMessage : item,
            ),
          );
          await persistRoomMessageSnapshot(failedMessage).catch(
            () => undefined,
          );
          return;
        }

        const metadata = message.attachmentMetadata || {};
        const row: Record<string, any> = {
          id: message.id,
          room_id: roomId,
          sender_id: currentUserId,
          message_type: isDocument ? "text" : message.messageType,
          message_body: message.replyToId
            ? encodeMessageBody(message.messageBody || "", {
                replyToId: message.replyToId,
                replyToSnapshot: message.replyTo || null,
                mentions: message.mentions || [],
                isAnonymous: message.isAnonymous === true,
              })
            : message.messageBody,
          media_url: storagePath,
          attachment_metadata: metadata,
          is_anonymous: message.isAnonymous === true,
          view_once: false,
          created_at: message.createdAt,
        };
        if (isDocument) row.attachment_kind = "document";
        if (message.messageType === "audio") {
          row.audio_duration_ms = Math.max(
            0,
            Number(message.audioDuration || 0) * 1000,
          );
          row.audio_mime_type = String(metadata.mimeType || "audio/mp4");
        }
        try {
          const previousQueueTime = Date.parse(
            String(message.deliveryQueuedAt || message.createdAt || ""),
          );
          const retryMessage = {
            ...message,
            deliveryQueuedAt:
              message.deliveryStatus === "failed" ||
              !Number.isFinite(previousQueueTime) ||
              Date.now() - previousQueueTime >= ROOM_DELIVERY_RETRY_GRACE_MS
                ? new Date().toISOString()
                : message.deliveryQueuedAt || message.createdAt,
            deliveryRetryRequired: false,
          };
          await queueRoomAttachment({
            message: retryMessage,
            row,
            localUri,
            contentType: String(
              metadata.mimeType ||
                (message.messageType === "image"
                  ? "image/jpeg"
                  : message.messageType === "video"
                    ? "video/mp4"
                    : message.messageType === "audio"
                      ? "audio/mp4"
                      : "application/octet-stream"),
            ),
            retry: true,
          });
        } catch (error: any) {
          const failedMessage: ChatMessage = {
            ...message,
            deliveryStatus: "failed",
            deliveryError: String(
              error?.message || error || "Attachment retry failed.",
            ),
          };
          setMessages((current) =>
            current.map((item) =>
              item.id === message.id ? failedMessage : item,
            ),
          );
          await persistRoomMessageSnapshot(failedMessage).catch(
            () => undefined,
          );
        }
        return;
      }

      if (
        !currentUserId ||
        !roomId ||
        message.senderId !== currentUserId ||
        (!isLocation && message.messageType !== "text") ||
        message.viewOnce ||
        (message.deliveryStatus !== "failed" &&
          !(
            message.deliveryStatus === "queued" && message.deliveryRetryRequired
          ))
      )
        return;

      const outboxKey = `message:${message.id}`;
      if (roomOutboxInFlightRef.current.has(outboxKey)) return;
      roomOutboxInFlightRef.current.add(outboxKey);

      const row: Record<string, any> = {
        id: message.id,
        room_id: roomId,
        sender_id: currentUserId,
        message_type: "text",
        message_body: encodeMessageBody(
          String(message.messageBody || (isLocation ? "Shared location" : "")),
          {
            replyToId: message.replyToId || null,
            replyToSnapshot: message.replyTo || null,
            mentions: message.mentions || [],
            isAnonymous: message.isAnonymous === true,
          },
        ),
        is_anonymous: message.isAnonymous === true,
        view_once: false,
        created_at: message.createdAt,
      };
      if (isLocation) {
        row.attachment_kind = "location";
        row.attachment_metadata = message.attachmentMetadata || {};
      }
      const mentions = isLocation ? [] : message.mentions || [];
      const previousQueueTime = Date.parse(
        String(message.deliveryQueuedAt || message.createdAt || ""),
      );
      const retryQueuedAt =
        message.deliveryStatus === "failed" ||
        !Number.isFinite(previousQueueTime) ||
        Date.now() - previousQueueTime >= ROOM_DELIVERY_RETRY_GRACE_MS
          ? new Date().toISOString()
          : message.deliveryQueuedAt || message.createdAt;
      const queuedMessage: ChatMessage = {
        ...message,
        isOptimistic: true,
        deliveryStatus: "queued",
        deliveryError: null,
        deliveryQueuedAt: retryQueuedAt,
        deliveryRetryRequired: false,
      };
      const queuedPayload = {
        row,
        cachedMessage: queuedMessage,
        mentions,
      };

      const setMessageState = (nextMessage: ChatMessage) => {
        setMessages((current) =>
          current.map((item) => (item.id === message.id ? nextMessage : item)),
        );
      };
      const queueForRetry = async () => {
        await persistRoomMessageSnapshot(queuedMessage);
        await enqueueOfflineOperation(currentUserId, {
          operation: "room_message.send",
          entityType: "room_message",
          entityId: message.id,
          // The outbox attempt can be retried independently, but the actual
          // room_messages.id stays fixed, making every server insert idempotent.
          idempotencyId: `room-message-retry:${message.id}:${Crypto.randomUUID()}`,
          payload: queuedPayload,
        });
        setMessageState(queuedMessage);
        void runOfflineSyncCycle(currentUserId)
          .then(() => refreshRoomLiveState())
          .catch((syncError) =>
            console.warn(
              "[1Go Offline] Retried room message sync will retry:",
              syncError,
            ),
          );
      };

      try {
        const sendingMessage: ChatMessage = {
          ...message,
          isOptimistic: true,
          deliveryStatus: "sending",
          deliveryError: null,
        };
        setMessageState(sendingMessage);
        await persistRoomMessageSnapshot(sendingMessage).catch((persistError) =>
          console.warn(
            "[1Go Offline] Could not persist retry-in-progress state:",
            persistError,
          ),
        );

        const network = await getOfflineNetworkState();
        if (!network.isOnline) {
          await queueForRetry();
          return;
        }

        let result = await (supabase as any)
          .from("room_messages")
          .insert(row)
          .select("*")
          .single();

        if (result.error?.code === "23505") {
          result = await (supabase as any)
            .from("room_messages")
            .select("*")
            .eq("id", message.id)
            .eq("room_id", roomId)
            .eq("sender_id", currentUserId)
            .maybeSingle();
        }
        if (result.error) throw result.error;
        if (!result.data)
          throw new Error("The message was not returned after retry.");

        const authoritative: ChatMessage = {
          ...mapRow(result.data as Record<string, any>, currentUserId),
          replyTo: message.replyTo || null,
          isOptimistic: false,
          deliveryStatus: "sent",
          deliveryError: null,
        };
        setMessageState(authoritative);
        await persistRoomMessageSnapshot(authoritative).catch((persistError) =>
          console.warn(
            "[1Go Offline] Could not persist sent room retry:",
            persistError,
          ),
        );
        broadcastRoomMessageCreated(String(result.data.id));
      } catch (error: any) {
        const afterFailure = await getOfflineNetworkState();
        if (!afterFailure.isOnline || isRoomNetworkFailure(error)) {
          try {
            await queueForRetry();
            return;
          } catch (queueError: any) {
            error = queueError;
          }
        }
        const retryNetwork = await getOfflineNetworkState().catch(() => ({
          isOnline: false,
        }));
        if (!retryNetwork.isOnline || isRoomNetworkFailure(error)) {
          const waitingMessage: ChatMessage = {
            ...message,
            isOptimistic: true,
            deliveryStatus: "queued",
            deliveryQueuedAt: retryQueuedAt,
            deliveryRetryRequired: true,
            deliveryError: String(
              error?.message ||
                error ||
                "Waiting for a connection to retry this message.",
            ),
          };
          setMessageState(waitingMessage);
          await persistRoomMessageSnapshot(waitingMessage).catch(
            () => undefined,
          );
          return;
        }
        const failedMessage: ChatMessage = {
          ...message,
          isOptimistic: true,
          deliveryStatus: "failed",
          deliveryError: String(
            error?.message || error || "Message could not be sent.",
          ),
        };
        setMessageState(failedMessage);
        await persistRoomMessageSnapshot(failedMessage).catch((persistError) =>
          console.warn(
            "[1Go Offline] Could not persist failed room retry:",
            persistError,
          ),
        );
      } finally {
        roomOutboxInFlightRef.current.delete(outboxKey);
      }
    },
    [
      mapRow,
      roomId,
      queueRoomAttachment,
      broadcastRoomMessageCreated,
      persistRoomMessageSnapshot,
      refreshRoomLiveState,
    ],
  );

  useEffect(() => {
    retryQueuedRoomMessagesRef.current = () => {
      const pending = messagesRef.current.filter(
        (message) =>
          message.isOptimistic &&
          message.deliveryRetryRequired === true &&
          (message.deliveryStatus === "queued" ||
            message.deliveryStatus === "failed"),
      );
      pending.forEach((message) => {
        void retryRoomTextMessage(message);
      });
    };
    return () => {
      retryQueuedRoomMessagesRef.current = null;
    };
  }, [retryRoomTextMessage]);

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
      setUnreadMessageId(null);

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
                replyToSnapshot: targetMessage?.replyTo || null,
                mentions,
                editedAt: new Date().toISOString(),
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

          // Newly added mentions are notified by the database message-activity
          // trigger. This keeps notification delivery single-sourced and mute-aware.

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

      const optimisticId = Crypto.randomUUID();

      const optimistic: ChatMessage = {
        id: optimisticId,

        roomId,

        senderId: currentUserId,

        senderName: "You",

        senderUsername: null,

        senderAvatar: null,

        messageType: "text",

        messageBody: text,
        isAnonymous: anonymousPosting,
        viewOnce: viewOnceNext,

        mediaPath: null,

        mentions,

        replyToId: replyContext?.id || null,

        mediaUrl: null,

        createdAt: new Date().toISOString(),

        isOptimistic: true,
        // Match Private Chat: a new online send starts as Sending.
        // It becomes Waiting to send only after the network check fails/offline.
        deliveryStatus: "sending",
        deliveryError: null,
        deliveryQueuedAt: new Date().toISOString(),
        deliveryRetryRequired: false,

        replyTo: replyContext,
      };

      cacheRoomChatMessage(roomId, optimistic);
      setMessages((current) => [...current, optimistic]);

      requestAnimationFrame(() =>
        scrollRoomToLatestIfAllowedRef.current?.(true),
      );

      const offlineRow = {
        id: optimisticId,
        room_id: roomId,
        sender_id: currentUserId,
        message_type: "text",
        message_body: encodeMessageBody(text, {
          replyToId: replyContext?.id || null,
          replyToSnapshot: replyContext || null,
          mentions,
          isAnonymous: anonymousPosting,
        }),
        is_anonymous: anonymousPosting,
        view_once: false,
        created_at: optimistic.createdAt,
      };
      // Persist ordinary optimistic messages before attempting the network.
      // The helper rejects View Once rows, preserving their ephemeral rules.
      await persistRoomMessageSnapshot(optimistic).catch((persistError) =>
        console.warn(
          "[1Go Offline] Could not persist optimistic room message:",
          persistError,
        ),
      );

      const queuedMessage: ChatMessage = {
        ...optimistic,
        deliveryStatus: "queued",
        deliveryError: null,
        isOptimistic: true,
        deliveryQueuedAt: optimistic.deliveryQueuedAt || optimistic.createdAt,
        deliveryRetryRequired: false,
      };
      const queueRoomMessage = async () => {
        if (viewOnceNext) {
          throw new Error(
            "View Once messages require an internet connection and cannot be queued offline.",
          );
        }
        await persistRoomMessageSnapshot(queuedMessage);
        try {
          await enqueueOfflineOperation(currentUserId, {
            operation: "room_message.send",
            entityType: "room_message",
            entityId: optimisticId,
            idempotencyId: optimisticId,
            payload: {
              row: offlineRow,
              cachedMessage: { ...queuedMessage, viewOnce: false },
              mentions,
            },
          });
        } catch (queueError) {
          const queueNetwork = await getOfflineNetworkState().catch(() => ({
            isOnline: false,
          }));
          if (queueNetwork.isOnline && !isRoomNetworkFailure(queueError)) {
            throw queueError;
          }
          const deferredMessage: ChatMessage = {
            ...queuedMessage,
            deliveryStatus: "queued",
            deliveryRetryRequired: true,
            deliveryError: String(
              (queueError as any)?.message ||
                queueError ||
                "Waiting for a connection to queue this message.",
            ),
          };
          setMessages((current) =>
            current.map((message) =>
              message.id === optimisticId ? deferredMessage : message,
            ),
          );
          await persistRoomMessageSnapshot(deferredMessage).catch(
            () => undefined,
          );
          setUnreadMessageId(null);
          setReplyingTo(null);
          consumeComposerModes();
          return;
        }
        setMessages((current) =>
          current.map((message) =>
            message.id === optimisticId ? { ...queuedMessage } : message,
          ),
        );
        void runOfflineSyncCycle(currentUserId)
          .then(() => refreshRoomLiveState())
          .catch((syncError) =>
            console.warn(
              "[1Go Offline] Room message sync/reconciliation will retry:",
              syncError,
            ),
          );
        consumeComposerModes();
      };

      try {
        const networkState = await getOfflineNetworkState();
        if (!networkState.isOnline) {
          await queueRoomMessage();
          return;
        }
        const sendingMessage: ChatMessage = {
          ...optimistic,
          deliveryStatus: "sending",
          deliveryRetryRequired: false,
        };
        setMessages((current) =>
          current.map((message) =>
            message.id === optimisticId ? sendingMessage : message,
          ),
        );
        await persistRoomMessageSnapshot(sendingMessage).catch(() => undefined);
        let sendResult = await (supabase as any)
          .from("room_messages")
          .insert({
            id: optimisticId,
            room_id: roomId,
            sender_id: currentUserId,
            message_type: "text",
            message_body: encodeMessageBody(text, {
              replyToId: replyContext?.id || null,
              replyToSnapshot: replyContext || null,
              mentions,
              isAnonymous: anonymousPosting,
            }),
            is_anonymous: anonymousPosting,
            view_once: viewOnceNext,
          })
          .select("*")
          .single();

        // The server may have committed the insert while the response was lost.
        // Resolve that same UUID before marking it failed or queueing another
        // attempt. The room+sender filters prevent adopting another row.
        if (sendResult.error?.code === "23505") {
          sendResult = await (supabase as any)
            .from("room_messages")
            .select("*")
            .eq("id", optimisticId)
            .eq("room_id", roomId)
            .eq("sender_id", currentUserId)
            .maybeSingle();
        }
        if (sendResult.error) throw sendResult.error;
        const data = sendResult.data;
        if (!data) {
          throw new Error("The room message was not returned after sending.");
        }
        const authoritative: ChatMessage = {
          ...mapRow(data as Record<string, any>, currentUserId),
          replyTo: replyContext || null,
          isOptimistic: false,
          deliveryStatus: "sent",
          deliveryError: null,
        };
        broadcastRoomMessageCreated(String(data.id), authoritative);

        setMessages((current) =>
          current.map((message) =>
            message.id === optimisticId ? authoritative : message,
          ),
        );
        await persistRoomMessageSnapshot(authoritative).catch((persistError) =>
          console.warn(
            "[1Go Offline] Could not persist sent room message:",
            persistError,
          ),
        );
        consumeComposerModes();
      } catch (error: any) {
        const networkState = await getOfflineNetworkState();
        if (
          (!networkState.isOnline || isRoomNetworkFailure(error)) &&
          !viewOnceNext
        ) {
          try {
            await queueRoomMessage();
            return;
          } catch (queueError: any) {
            console.warn(
              "[1Go Room Chat] Could not queue offline message:",
              queueError,
            );
            error = queueError;
          }
        }
        // A transient network/outbox failure must remain queued. The outbox
        // retry callback will create the missing operation when connectivity
        // returns; only genuine non-network failures become failed immediately.
        if (
          !viewOnceNext &&
          (!networkState.isOnline || isRoomNetworkFailure(error))
        ) {
          const waitingMessage: ChatMessage = {
            ...queuedMessage,
            deliveryStatus: "queued",
            deliveryRetryRequired: true,
            deliveryError: String(
              error?.message ||
                error ||
                "Waiting for a connection to send this message.",
            ),
          };
          setMessages((current) =>
            current.map((message) =>
              message.id === optimisticId ? waitingMessage : message,
            ),
          );
          await persistRoomMessageSnapshot(waitingMessage).catch(
            (persistError) =>
              console.warn(
                "[1Go Offline] Could not persist waiting room message:",
                persistError,
              ),
          );
          consumeComposerModes();
          return;
        }
        // Never discard the user's text after a genuine failed send.
        const failureMessage = String(
          error?.message || error || "Message could not be sent.",
        );
        const failedMessage: ChatMessage = {
          ...optimistic,
          isOptimistic: true,
          deliveryStatus: "failed",
          deliveryError: failureMessage,
        };
        setMessages((current) =>
          current.map((message) =>
            message.id === optimisticId ? failedMessage : message,
          ),
        );
        await persistRoomMessageSnapshot(failedMessage).catch((persistError) =>
          console.warn(
            "[1Go Offline] Could not persist failed room message:",
            persistError,
          ),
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
          // The inline red retry label below the message is the user-facing
          // failure state; avoid a blocking alert that interrupts the chat.
          console.warn(
            "[1Go Room Chat] Message remains locally unsent:",
            error?.message || error,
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
      viewOnceNext,
      anonymousPosting,
      roomId,
      router,
      stopRoomTyping,
      consumeComposerModes,
      broadcastRoomMessageCreated,
      persistRoomMessageSnapshot,
      refreshRoomLiveState,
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
      setShowImageCropEditor(true);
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
      mediaGroup?: MediaGroupInfo,
      captionOverride?: string | null,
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

      setUnreadMessageId(null);
      const replyContext = replyingTo;
      const caption = captionOverride?.trim() || null;
      const optimisticId = Crypto.randomUUID();
      const optimistic: ChatMessage = {
        id: optimisticId,
        roomId,
        senderId: currentUserId,
        senderName: "You",
        senderUsername: null,
        senderAvatar: null,
        isAnonymous: anonymousPosting,
        viewOnce: viewOnceNext,
        replyToId: replyContext?.id || null,
        replyTo: replyContext || null,
        messageType: "video",
        messageBody: caption,
        mediaPath: uri,
        mediaUrl: uri,
        createdAt: new Date().toISOString(),
        isOptimistic: true,
        deliveryStatus: viewOnceNext ? "sending" : "queued",
        deliveryQueuedAt: new Date().toISOString(),
        deliveryRetryRequired: false,
        mentions: [],
        videoDuration: durationSeconds,
      };

      cacheRoomChatMessage(roomId, optimistic);
      setMessages((current) => [...current, optimistic]);

      requestAnimationFrame(() =>
        scrollRoomToLatestIfAllowedRef.current?.(true),
      );

      try {
        setVideoSending(true);
        const localFile = new File(uri);
        const fileSize = localFile.size;

        if (!fileSize || fileSize < 1000) {
          throw new Error("The recorded video could not be read correctly.");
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
        const fileName = `video-${optimisticId}.${extension}`;
        const storagePath = `${roomId}/${currentUserId}/${fileName}`;
        const attachmentMetadata = {
          name: fileName,
          mimeType: contentType,
          size: fileSize,
          ...(mediaGroup
            ? {
                mediaGroupId: mediaGroup.id,
                mediaGroupIndex: mediaGroup.index,
                mediaGroupCount: mediaGroup.count,
              }
            : {}),
        };
        const videoRow = {
          id: optimisticId,
          room_id: roomId,
          sender_id: currentUserId,
          message_type: "video",
          message_body: replyContext?.id
            ? encodeMessageBody(caption || "", {
                replyToId: replyContext.id,
                replyToSnapshot: replyContext,
                mentions: [],
                isAnonymous: anonymousPosting,
              })
            : caption,
          media_url: storagePath,
          attachment_metadata: attachmentMetadata,
          is_anonymous: anonymousPosting,
          view_once: false,
          created_at: optimistic.createdAt,
        };
        if (!viewOnceNext) {
          await queueRoomAttachment({
            message: optimistic,
            row: videoRow,
            localUri: uri,
            contentType,
          });
          if (!mediaGroup) {
            setReplyingTo(null);
            consumeComposerModes();
          }
          return;
        }
        const arrayBuffer = await localFile.arrayBuffer();
        if (arrayBuffer.byteLength < 1000)
          throw new Error("The recorded video data is invalid.");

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
            ...videoRow,
            view_once: viewOnceNext,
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
        broadcastRoomMessageCreated(String(data.id), authoritative);

        let senderLocalMediaUri = uri;
        if (!viewOnceNext) {
          try {
            const savedMedia = await persistMediaForOffline(currentUserId, {
              mediaKey: `room:${roomId}:${authoritative.id}`,
              uri,
              mimeType: contentType,
              pinned: true,
            });
            senderLocalMediaUri = savedMedia.localUri;
          } catch (cacheError) {
            console.warn(
              "[1Go Offline] Sent room video could not be retained locally:",
              cacheError,
            );
          }
        }
        if (isRoomMediaLocalUri(senderLocalMediaUri)) {
          setDownloadedRoomMediaUris((current) => ({
            ...current,
            [authoritative.id]: senderLocalMediaUri,
          }));
        }

        setMessages((current) =>
          current.map((message) =>
            message.id === optimisticId
              ? {
                  ...authoritative,
                  mediaPath: storagePath,
                  mediaUrl: senderLocalMediaUri,
                  isOptimistic: false,
                }
              : message,
          ),
        );

        if (!mediaGroup) {
          setReplyingTo(null);
          consumeComposerModes();
        }
      } catch (error: any) {
        if (viewOnceNext) {
          setMessages((current) =>
            current.filter((message) => message.id !== optimisticId),
          );
        } else {
          const failureMessage = String(
            error?.message || error || "Video could not be sent.",
          );
          setMessages((current) =>
            current.map((message) =>
              message.id === optimisticId
                ? {
                    ...message,
                    isOptimistic: true,
                    deliveryStatus: "failed",
                    deliveryError: failureMessage,
                  }
                : message,
            ),
          );
        }
        Alert.alert(
          "Video not sent",
          error?.message || "Something went wrong while sending the video.",
        );
      } finally {
        setVideoSending(false);
      }
    },
    [
      canSendRoomMessages,
      createMediaUrl,
      mapRow,
      roomId,
      anonymousPosting,
      viewOnceNext,
      consumeComposerModes,
      queueRoomAttachment,
      broadcastRoomMessageCreated,
      replyingTo,
    ],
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

  const sendPhoto = useCallback(
    async (
      photoOverride?: CameraPhoto,
      mediaGroup?: MediaGroupInfo,
      captionOverride?: string | null,
    ) => {
      const currentUserId = userIdRef.current;
      const photo = photoOverride || cameraPhoto;

      if (!photo || !currentUserId || !roomId || !canSendRoomMessages) {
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

      setUnreadMessageId(null);
      const replyContext = replyingTo;

      const caption = (captionOverride ?? cameraCaption).trim() || null;
      if (caption && !roomLinksAllowed && containsRoomLink(caption)) {
        Alert.alert(
          "Links are disabled",
          "This room does not allow links in messages.",
        );
        return;
      }

      const optimisticId = Crypto.randomUUID();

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
        isAnonymous: anonymousPosting,
        viewOnce: viewOnceNext,

        messageType: "image",

        messageBody: caption,

        mediaPath: null,

        mediaUrl: photo.uri,

        createdAt: new Date().toISOString(),

        isOptimistic: true,
        deliveryStatus: viewOnceNext ? "sending" : "queued",
        deliveryQueuedAt: new Date().toISOString(),
        deliveryRetryRequired: false,

        imageWidth: photo.width,

        imageHeight: photo.height,
        replyToId: replyContext?.id || null,
        replyTo: replyContext || null,
      };

      cacheRoomChatMessage(roomId, optimistic);
      setMessages((current) => [...current, optimistic]);

      setShowCameraPreview(false);

      setCameraPhoto(null);

      setCameraCaption("");

      requestAnimationFrame(() =>
        scrollRoomToLatestIfAllowedRef.current?.(true),
      );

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

        /*
         * ----------------------------------------------------------
         * Create Storage path.
         * ----------------------------------------------------------
         */
        const extension = imageExtension(optimizedPhoto.mimeType);

        const fileName = `image-${optimisticId}.${extension}`;

        const storagePath = `${roomId}/${currentUserId}/${fileName}`;
        const imageMimeType = optimizedPhoto.mimeType || "image/jpeg";
        const attachmentMetadata = {
          name: fileName,
          mimeType: imageMimeType,
          size: fileSize,
          ...(mediaGroup
            ? {
                mediaGroupId: mediaGroup.id,
                mediaGroupIndex: mediaGroup.index,
                mediaGroupCount: mediaGroup.count,
              }
            : {}),
        };
        const imageRow = {
          id: optimisticId,
          room_id: roomId,
          sender_id: currentUserId,
          message_type: "image",
          message_body: replyContext?.id
            ? encodeMessageBody(caption || "", {
                replyToId: replyContext.id,
                replyToSnapshot: replyContext,
                mentions: [],
                isAnonymous: anonymousPosting,
              })
            : caption,
          media_url: storagePath,
          attachment_metadata: attachmentMetadata,
          is_anonymous: anonymousPosting,
          view_once: false,
          created_at: optimistic.createdAt,
        };
        if (!viewOnceNext) {
          await queueRoomAttachment({
            message: optimistic,
            row: imageRow,
            localUri: optimizedPhoto.uri,
            contentType: imageMimeType,
          });
          if (!mediaGroup) {
            setReplyingTo(null);
            consumeComposerModes();
          }
          return;
        }
        const arrayBuffer = await localFile.arrayBuffer();
        if (arrayBuffer.byteLength < 1000)
          throw new Error("The captured image data is invalid.");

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
            ...imageRow,
            view_once: viewOnceNext,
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
        broadcastRoomMessageCreated(String(data.id), authoritative);

        // Keep the sender's own uploaded image in the app's durable media store.
        // This prevents the sender from being asked to download their own image
        // again after leaving and reopening the room. View Once media is excluded.
        let senderLocalMediaUri = optimizedPhoto.uri;
        if (!viewOnceNext) {
          try {
            const savedMedia = await persistMediaForOffline(currentUserId, {
              mediaKey: `room:${roomId}:${authoritative.id}`,
              uri: optimizedPhoto.uri,
              mimeType: optimizedPhoto.mimeType,
              pinned: true,
            });
            senderLocalMediaUri = savedMedia.localUri;
          } catch (cacheError) {
            console.warn(
              "[1Go Offline] Sent room photo could not be retained locally:",
              cacheError,
            );
          }
        }
        if (isRoomMediaLocalUri(senderLocalMediaUri)) {
          setDownloadedRoomMediaUris((current) => ({
            ...current,
            [authoritative.id]: senderLocalMediaUri,
          }));
        }

        setMessages((current) =>
          current.map((message) =>
            message.id === optimisticId
              ? {
                  ...authoritative,
                  mediaPath: storagePath,
                  mediaUrl: senderLocalMediaUri,
                  imageWidth: photo.width,
                  imageHeight: photo.height,
                  isOptimistic: false,
                }
              : message,
          ),
        );

        if (!mediaGroup) {
          setReplyingTo(null);
          consumeComposerModes();
        }
      } catch (error: any) {
        if (viewOnceNext) {
          setMessages((current) =>
            current.filter((message) => message.id !== optimisticId),
          );
        } else {
          const failureMessage = String(
            error?.message || error || "Photo could not be sent.",
          );
          setMessages((current) =>
            current.map((message) =>
              message.id === optimisticId
                ? {
                    ...message,
                    isOptimistic: true,
                    deliveryStatus: "failed",
                    deliveryError: failureMessage,
                  }
                : message,
            ),
          );
        }

        console.error("PHOTO SEND ERROR:", error);

        Alert.alert(
          "Photo not sent",
          error?.message || "Something went wrong while sending the photo.",
        );
      } finally {
        setUploadingImage(false);
      }
    },
    [
      cameraCaption,
      cameraPhoto,
      createMediaUrl,
      canSendRoomMessages,
      mapRow,
      roomId,
      roomLinksAllowed,
      anonymousPosting,
      viewOnceNext,
      consumeComposerModes,
      queueRoomAttachment,
      broadcastRoomMessageCreated,
      replyingTo,
    ],
  );

  /* ------------------------------------------------------------------------ */
  /* Room chat attachments                                                     */
  /* ------------------------------------------------------------------------ */

  const nextRoomImageCropIndex = useCallback(
    (items: RoomPendingMedia[] | null, currentIndex: number) => {
      if (!items) return null;
      const nextIndex = items.findIndex(
        (item, index) => index > currentIndex && item.kind === "image",
      );
      return nextIndex >= 0 ? nextIndex : null;
    },
    [],
  );

  const applyPendingRoomImageCrop = useCallback(
    (result: {
      uri: string;
      width: number;
      height: number;
      mimeType: string;
    }) => {
      const targetIndex = pendingRoomCropIndex;
      if (targetIndex === null) return;
      setPendingRoomMedia((current) =>
        current
          ? current.map((item, index) =>
              index === targetIndex && item.kind === "image"
                ? { ...item, ...result }
                : item,
            )
          : current,
      );
      setPendingRoomCropIndex((current) =>
        current === null
          ? null
          : nextRoomImageCropIndex(pendingRoomMedia, current),
      );
    },
    [nextRoomImageCropIndex, pendingRoomCropIndex, pendingRoomMedia],
  );

  const sendPendingRoomMedia = useCallback(async () => {
    const items = pendingRoomMedia || [];
    if (!items.length || attachmentSending) return;
    setAttachmentSending(true);
    const groupId =
      items.length > 1
        ? `album-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
        : undefined;
    try {
      for (let index = 0; index < items.length; index += 1) {
        const item = items[index];
        const group = groupId
          ? { id: groupId, index, count: items.length }
          : undefined;
        if (item.kind === "image") {
          await sendPhoto(
            {
              uri: item.uri,
              width: item.width,
              height: item.height,
              mimeType: item.mimeType || "image/jpeg",
            },
            group,
            index === 0 ? cameraCaption : "",
          );
        } else {
          await sendVideo(
            item.uri,
            Math.max(1, Math.round(Number(item.duration || 1000) / 1000)),
            item.mimeType || "video/mp4",
            group,
            index === 0 ? cameraCaption : "",
          );
        }
      }
      setPendingRoomMedia(null);
      setPendingRoomCropIndex(null);
      setShowPendingRoomPreview(false);
      setCameraCaption("");
      setReplyingTo(null);
      consumeComposerModes();
    } catch (error: any) {
      Alert.alert("Media not sent", error?.message || "Please try again.");
    } finally {
      setAttachmentSending(false);
    }
  }, [
    attachmentSending,
    cameraCaption,
    consumeComposerModes,
    pendingRoomMedia,
    sendPhoto,
    sendVideo,
  ]);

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
        quality: 1,
        ...(Platform.OS === "ios" && allowVideos
          ? { videoExportPreset: ImagePicker.VideoExportPreset.H264_1280x720 }
          : {}),
        allowsEditing: false,
        allowsMultipleSelection: true,
        selectionLimit: 10,
      });
      if (result.canceled || !result.assets?.length) return;
      const selected = result.assets
        .slice(0, 10)
        .flatMap((asset): RoomPendingMedia[] => {
          const isVideoAsset =
            asset.type === "video" ||
            String(asset.mimeType || "").startsWith("video/");
          if (isVideoAsset) {
            if (!allowVideos || roomRef.current?.allow_videos === false)
              return [];
            return [
              {
                kind: "video",
                uri: asset.uri,
                mimeType: asset.mimeType || "video/mp4",
                width: asset.width,
                height: asset.height,
                duration: asset.duration ?? 1000,
              },
            ];
          }
          if (!allowPhotos || roomRef.current?.allow_photos === false)
            return [];
          return [
            {
              kind: "image",
              uri: asset.uri,
              width: Number(asset.width || 1080),
              height: Number(asset.height || 1080),
              mimeType: asset.mimeType || "image/jpeg",
            },
          ];
        });
      if (!selected.length) return;

      setCameraCaption("");
      if (selected.length === 1 && selected[0].kind === "image") {
        const image = selected[0];
        setCameraPhoto({
          uri: image.uri,
          width: image.width,
          height: image.height,
          mimeType: image.mimeType || "image/jpeg",
        });
        setShowCameraPreview(true);
        setShowImageCropEditor(true);
        return;
      }
      if (selected.length === 1 && selected[0].kind === "video") {
        const video = selected[0];
        await sendVideo(
          video.uri,
          Math.max(1, Math.round(Number(video.duration || 1000) / 1000)),
          video.mimeType || "video/mp4",
        );
        return;
      }

      setPendingRoomMedia(selected);
      setPendingRoomCropIndex(
        selected.findIndex((item) => item.kind === "image") >= 0
          ? selected.findIndex((item) => item.kind === "image")
          : null,
      );
      setShowPendingRoomPreview(true);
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
      setUnreadMessageId(null);
      const replyContext = replyingTo;
      const localFile = new File(picked.uri);
      const size = Number(picked.size ?? localFile.size ?? 0);
      if (!size)
        throw new Error("The selected file is empty or could not be read.");
      const originalName = picked.name || `document-${Date.now()}`;
      const mimeType = getRoomAttachmentMimeType(originalName, picked.mimeType);
      const safeName = safeRoomAttachmentName(originalName, mimeType);
      const messageId = Crypto.randomUUID();
      const createdAt = new Date().toISOString();
      const storagePath = `${roomId}/${currentUserId}/files/${messageId}-${safeName}`;
      const metadata = { name: originalName, mimeType, size };
      const optimistic: ChatMessage = {
        id: messageId,
        roomId,
        senderId: currentUserId,
        senderName: "You",
        senderUsername: null,
        senderAvatar: null,
        messageType: "text",
        messageBody: originalName,
        mediaPath: storagePath,
        mediaUrl: picked.uri,
        createdAt,
        isOptimistic: true,
        deliveryStatus: viewOnceNext ? "sending" : "queued",
        deliveryQueuedAt: createdAt,
        deliveryRetryRequired: false,
        isAnonymous: anonymousPosting,
        viewOnce: viewOnceNext,
        attachmentKind: "document",
        attachmentMetadata: metadata,
        replyToId: replyContext?.id || null,
        replyTo: replyContext || null,
      };
      if (!viewOnceNext) {
        const row = {
          id: messageId,
          room_id: roomId,
          sender_id: currentUserId,
          message_type: "text",
          message_body: replyContext?.id
            ? encodeMessageBody(originalName, {
                replyToId: replyContext.id,
                replyToSnapshot: replyContext,
                mentions: [],
                isAnonymous: anonymousPosting,
              })
            : originalName,
          media_url: storagePath,
          attachment_kind: "document",
          attachment_metadata: metadata,
          is_anonymous: anonymousPosting,
          view_once: false,
          created_at: createdAt,
        };
        await queueRoomAttachment({
          message: optimistic,
          row,
          localUri: picked.uri,
          contentType: mimeType,
        });
        setReplyingTo(null);
        consumeComposerModes();
        return;
      }
      const arrayBuffer = await localFile.arrayBuffer();
      if (!arrayBuffer.byteLength)
        throw new Error("The selected file is empty or could not be read.");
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
          id: messageId,
          room_id: roomId,
          sender_id: currentUserId,
          message_type: "text",
          message_body: replyContext?.id
            ? encodeMessageBody(originalName, {
                replyToId: replyContext.id,
                replyToSnapshot: replyContext,
                mentions: [],
                isAnonymous: anonymousPosting,
              })
            : originalName,
          media_url: storagePath,
          attachment_kind: "document",
          attachment_metadata: metadata,
          is_anonymous: anonymousPosting,
          view_once: viewOnceNext,
          created_at: createdAt,
        })
        .select("*")
        .single();
      if (error || !data) {
        await supabase.storage.from(STORAGE_BUCKET).remove([storagePath]);
        throw error || new Error("The document message was not saved.");
      }
      const mapped = mapRow(data as Record<string, any>, currentUserId);
      broadcastRoomMessageCreated(String(data.id), mapped);
      setMessages((current) =>
        current.some((item) => item.id === mapped.id)
          ? current
          : [...current, mapped],
      );
      requestAnimationFrame(() =>
        scrollRoomToLatestIfAllowedRef.current?.(true),
      );
      setReplyingTo(null);
      consumeComposerModes();
    } catch (error: any) {
      const failureMessage = String(
        error?.message || error || "Document could not be sent.",
      );
      Alert.alert("Document not sent", failureMessage);
    } finally {
      setAttachmentSending(false);
    }
  }, [
    canSendRoomMessages,
    createMediaUrl,
    mapRow,
    roomId,
    anonymousPosting,
    viewOnceNext,
    consumeComposerModes,
    queueRoomAttachment,
    broadcastRoomMessageCreated,
    replyingTo,
  ]);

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
      const replyContext = replyingTo;

      const messageId = Crypto.randomUUID();
      const createdAt = new Date().toISOString();
      const attachmentMetadata = {
        latitude,
        longitude,
        url,
        label: "Current location",
      };
      const optimistic: ChatMessage = {
        id: messageId,
        roomId,
        senderId: currentUserId,
        senderName: "You",
        senderUsername: null,
        senderAvatar: null,
        messageType: "text",
        messageBody: "Shared location",
        mediaPath: null,
        mediaUrl: null,
        createdAt,
        isOptimistic: true,
        // A location message is also actively sending until it actually needs
        // to be deferred to the offline outbox.
        deliveryStatus: "sending",
        deliveryError: null,
        deliveryQueuedAt: createdAt,
        deliveryRetryRequired: false,
        isAnonymous: anonymousPosting,
        viewOnce: viewOnceNext,
        attachmentKind: "location",
        attachmentMetadata,
        replyToId: replyContext?.id || null,
        replyTo: replyContext || null,
      };
      const row: Record<string, any> = {
        id: messageId,
        room_id: roomId,
        sender_id: currentUserId,
        message_type: "text",
        message_body: replyContext?.id
          ? encodeMessageBody("Shared location", {
              replyToId: replyContext.id,
              replyToSnapshot: replyContext,
              mentions: [],
              isAnonymous: anonymousPosting,
            })
          : "Shared location",
        attachment_kind: "location",
        attachment_metadata: attachmentMetadata,
        is_anonymous: anonymousPosting,
        view_once: viewOnceNext,
        created_at: createdAt,
      };
      cacheRoomChatMessage(roomId, optimistic);
      setMessages((current) => mergeRoomChatMessage(current, optimistic));
      await persistRoomMessageSnapshot(optimistic).catch((persistError) =>
        console.warn(
          "[1Go Offline] Could not persist optimistic room location:",
          persistError,
        ),
      );

      const queueLocationMessage = async () => {
        if (viewOnceNext) {
          throw new Error(
            "View Once messages require an internet connection and cannot be queued offline.",
          );
        }
        const queuedMessage: ChatMessage = {
          ...optimistic,
          isOptimistic: true,
          deliveryStatus: "queued",
          deliveryError: null,
          deliveryQueuedAt: optimistic.deliveryQueuedAt || createdAt,
          deliveryRetryRequired: false,
        };
        await persistRoomMessageSnapshot(queuedMessage);
        try {
          await enqueueOfflineOperation(currentUserId, {
            operation: "room_message.send",
            entityType: "room_message",
            entityId: messageId,
            idempotencyId: `room-location:${messageId}`,
            payload: {
              row: { ...row, view_once: false },
              cachedMessage: queuedMessage,
            },
          });
        } catch (queueError) {
          const queueNetwork = await getOfflineNetworkState().catch(() => ({
            isOnline: false,
          }));
          if (queueNetwork.isOnline && !isRoomNetworkFailure(queueError)) {
            throw queueError;
          }
          const deferredMessage: ChatMessage = {
            ...queuedMessage,
            deliveryRetryRequired: true,
            deliveryError: String(
              (queueError as any)?.message ||
                queueError ||
                "Waiting for a connection to queue this location.",
            ),
          };
          setMessages((current) =>
            current.map((item) =>
              item.id === messageId ? deferredMessage : item,
            ),
          );
          await persistRoomMessageSnapshot(deferredMessage).catch(
            () => undefined,
          );
          setUnreadMessageId(null);
          setReplyingTo(null);
          consumeComposerModes();
          return;
        }
        setMessages((current) =>
          current.map((item) => (item.id === messageId ? queuedMessage : item)),
        );
        void runOfflineSyncCycle(currentUserId)
          .then(() => refreshRoomLiveState())
          .catch((syncError) =>
            console.warn(
              "[1Go Offline] Room location sync/reconciliation will retry:",
              syncError,
            ),
          );
        setUnreadMessageId(null);
        setReplyingTo(null);
        consumeComposerModes();
      };

      try {
        const network = await getOfflineNetworkState();
        if (!network.isOnline) {
          await queueLocationMessage();
          return;
        }
        setMessages((current) =>
          current.map((item) =>
            item.id === messageId
              ? { ...item, deliveryStatus: "sending" }
              : item,
          ),
        );
        let result = await (supabase as any)
          .from("room_messages")
          .insert(row)
          .select("*")
          .single();
        if (result.error?.code === "23505") {
          result = await (supabase as any)
            .from("room_messages")
            .select("*")
            .eq("id", messageId)
            .eq("room_id", roomId)
            .eq("sender_id", currentUserId)
            .maybeSingle();
        }
        if (result.error) throw result.error;
        if (!result.data)
          throw new Error(
            "The location message was not returned after sending.",
          );

        const sentMessage: ChatMessage = {
          ...mapRow(result.data as Record<string, any>, currentUserId),
          isOptimistic: false,
          deliveryStatus: "sent",
          deliveryError: null,
        };
        broadcastRoomMessageCreated(String(result.data.id), sentMessage);
        setMessages((current) =>
          current.map((item) =>
            item.id === sentMessage.id ? sentMessage : item,
          ),
        );
        await persistRoomMessageSnapshot(sentMessage).catch((persistError) =>
          console.warn(
            "[1Go Offline] Could not persist sent room location:",
            persistError,
          ),
        );
        requestAnimationFrame(() =>
          scrollRoomToLatestIfAllowedRef.current?.(true),
        );
        setUnreadMessageId(null);
        setReplyingTo(null);
        consumeComposerModes();
      } catch (error: any) {
        const networkAfterFailure = await getOfflineNetworkState();
        if (
          (!networkAfterFailure.isOnline || isRoomNetworkFailure(error)) &&
          !viewOnceNext
        ) {
          try {
            await queueLocationMessage();
            return;
          } catch (queueError: any) {
            error = queueError;
          }
        }
        const failedMessage: ChatMessage = {
          ...optimistic,
          isOptimistic: true,
          deliveryStatus: "failed",
          deliveryError: String(
            error?.message || error || "Location could not be sent.",
          ),
        };
        setMessages((current) =>
          current.map((item) => (item.id === messageId ? failedMessage : item)),
        );
        await persistRoomMessageSnapshot(failedMessage).catch(() => undefined);
        Alert.alert("Location not sent", error?.message || "Please try again.");
      }
    } catch (error: any) {
      Alert.alert("Location not sent", error?.message || "Please try again.");
    } finally {
      setAttachmentSending(false);
    }
  }, [
    canSendRoomMessages,
    mapRow,
    roomId,
    anonymousPosting,
    viewOnceNext,
    consumeComposerModes,
    broadcastRoomMessageCreated,
    persistRoomMessageSnapshot,
    refreshRoomLiveState,
    replyingTo,
  ]);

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

  const downloadRoomMedia = useCallback(
    async (item: ChatMessage): Promise<string | null> => {
      const currentUserId = userIdRef.current;
      if (
        !currentUserId ||
        !roomId ||
        item.viewOnce ||
        mediaDownloading[item.id]
      )
        return null;
      setMediaDownloading((current) => ({ ...current, [item.id]: true }));

      const markDownloaded = async (stored: {
        localUri: string;
        sizeBytes: number | null;
      }) => {
        setDownloadedRoomMediaUris((current) => ({
          ...current,
          [item.id]: stored.localUri,
        }));
        setMessages((current) =>
          current.map((message) =>
            message.id === item.id
              ? {
                  ...message,
                  mediaUrl: stored.localUri,
                  mediaSizeBytes:
                    stored.sizeBytes || message.mediaSizeBytes || undefined,
                }
              : message,
          ),
        );
        const cachedRoom = roomScreenCache.get(roomId);
        if (cachedRoom) {
          roomScreenCache.set(roomId, {
            ...cachedRoom,
            messages: cachedRoom.messages.map((message) =>
              message.id === item.id
                ? {
                    ...message,
                    mediaUrl: stored.localUri,
                    mediaSizeBytes:
                      stored.sizeBytes || message.mediaSizeBytes || undefined,
                  }
                : message,
            ),
            savedAt: Date.now(),
          });
        }
      };

      try {
        const mediaKey = `room:${roomId}:${item.id}`;
        const existingStored = await getStoredMedia(
          currentUserId,
          mediaKey,
        ).catch(() => null);
        if (userIdRef.current !== currentUserId) return null;
        if (existingStored) {
          await markDownloaded(existingStored);
          return existingStored.localUri;
        }

        let sourceUri: string | null = null;
        const existingLocal = item.mediaUrl;
        if (isRoomMediaLocalUri(existingLocal)) {
          const info = await FileSystem.getInfoAsync(existingLocal);
          if (info.exists && !info.isDirectory) sourceUri = existingLocal;
        }
        if (!sourceUri) {
          sourceUri = await createMediaUrl(
            item.mediaPath || item.mediaUrl,
            false,
          );
        }
        if (!sourceUri) {
          throw new Error("The attachment could not be prepared for download.");
        }

        const fileName = String(
          item.attachmentMetadata?.name || `${item.messageType}-${item.id}`,
        );
        const mimeType = getRoomAttachmentMimeType(
          fileName,
          item.attachmentMetadata?.mimeType,
        );

        // persistMediaForOffline writes directly into the existing account-
        // scoped media store. Do not make a second room-media copy or index.
        const durable = await persistMediaForOffline(currentUserId, {
          mediaKey,
          uri: sourceUri,
          mimeType,
          pinned: true,
        });
        if (userIdRef.current !== currentUserId) return null;
        await markDownloaded(durable);
        return durable.localUri;
      } catch (error: any) {
        Alert.alert(
          "Download failed",
          error?.message || "Unable to download this attachment.",
        );
        return null;
      } finally {
        setMediaDownloading((current) => ({ ...current, [item.id]: false }));
      }
    },
    [createMediaUrl, mediaDownloading, roomId],
  );

  const keepRoomDocumentOffline = useCallback(
    async (item: ChatMessage) => {
      if (item.viewOnce || item.attachmentKind !== "document") return;
      const localUri = await downloadRoomMedia(item);
      if (localUri) {
        Alert.alert(
          "File saved",
          "This document is now available offline on this device.",
        );
      }
    },
    [downloadRoomMedia],
  );

  const resolveRoomMediaUrl = useCallback(
    async (message: ChatMessage): Promise<string | null> => {
      if (message.viewOnce) return null;
      // Keep a plain string snapshot for the remote-URL fallback. The local-URI
      // type guard narrows message.mediaUrl on its false branch, so reading the
      // property again below can otherwise be inferred as never.
      const fallbackMediaUrl =
        typeof message.mediaUrl === "string" ? message.mediaUrl : null;
      if (isRoomMediaLocalUri(message.mediaUrl)) return message.mediaUrl;
      if (
        fallbackMediaUrl &&
        /^https?:\/\//i.test(fallbackMediaUrl) &&
        !message.mediaPath
      ) {
        return fallbackMediaUrl;
      }
      const resolved = await createMediaUrl(
        message.mediaPath || fallbackMediaUrl,
        false,
        SIGNED_URL_SECONDS,
      );
      return (
        resolved ||
        (fallbackMediaUrl?.startsWith("https://") ? fallbackMediaUrl : null)
      );
    },
    [createMediaUrl],
  );

  const openRoomMediaAlbum = useCallback(
    async (items: ChatMessage[], index: number) => {
      const selected = items[index];
      if (!selected || selected.viewOnce) return;
      const visibleItems = items.filter((entry) => !entry.viewOnce);
      const visibleIndex = visibleItems.findIndex(
        (entry) => entry.id === selected.id,
      );
      if (visibleIndex < 0) return;
      const uri = await resolveRoomMediaUrl(selected);
      if (!uri) {
        Alert.alert(
          "Media unavailable",
          "This attachment could not be opened right now.",
        );
        return;
      }
      const readyItems = visibleItems.map((entry) =>
        entry.id === selected.id ? { ...entry, mediaUrl: uri } : entry,
      );
      setMediaAlbumIndex(visibleIndex);
      setMediaAlbumViewer({ items: readyItems, index: visibleIndex });
    },
    [resolveRoomMediaUrl],
  );

  const resolveRoomMediaAlbumPage = useCallback(
    (index: number) => {
      const selected = mediaAlbumViewer?.items[index];
      if (!selected || selected.viewOnce) return;
      if (
        isRoomMediaLocalUri(selected.mediaUrl) ||
        (selected.mediaUrl && /^https?:\/\//i.test(selected.mediaUrl))
      ) {
        return;
      }
      void resolveRoomMediaUrl(selected).then((uri) => {
        if (!uri) return;
        setMediaAlbumViewer((current) =>
          current
            ? {
                ...current,
                items: current.items.map((entry) =>
                  entry.id === selected.id
                    ? { ...entry, mediaUrl: uri }
                    : entry,
                ),
              }
            : current,
        );
      });
    },
    [mediaAlbumViewer, resolveRoomMediaUrl],
  );

  const downloadRoomMediaAlbumPage = useCallback(
    (index: number) => {
      const selected = mediaAlbumViewer?.items[index];
      if (!selected || selected.viewOnce) return;
      void downloadRoomMedia(selected).then((localUri) => {
        if (!localUri) return;
        setMediaAlbumViewer((current) =>
          current
            ? {
                ...current,
                items: current.items.map((entry) =>
                  entry.id === selected.id
                    ? { ...entry, mediaUrl: localUri }
                    : entry,
                ),
              }
            : current,
        );
      });
    },
    [downloadRoomMedia, mediaAlbumViewer],
  );

  const openRoomAttachmentDocument = useCallback(
    async (item: ChatMessage) => {
      const currentUserId = userIdRef.current;
      if (!currentUserId || item.viewOnce) return;
      const name = String(
        item.attachmentMetadata?.name || item.messageBody || "shared-file",
      );
      const mimeType = getRoomAttachmentMimeType(
        name,
        item.attachmentMetadata?.mimeType,
      );
      const safeName = safeRoomAttachmentName(name, mimeType);
      setMediaDownloading((current) => ({ ...current, [item.id]: true }));
      try {
        // Opening a document is not the user's request to keep it offline.
        // Reuse a previously saved copy when one exists; otherwise use the
        // operating-system cache directory for this one open operation.
        const saved = await getStoredMedia(
          currentUserId,
          `room:${roomId}:${item.id}`,
        ).catch(() => null);
        if (userIdRef.current !== currentUserId) return;
        let localUri = saved?.localUri || null;

        if (!localUri && isRoomMediaLocalUri(item.mediaUrl)) {
          const info = await FileSystem.getInfoAsync(item.mediaUrl);
          if (info.exists && !info.isDirectory) localUri = item.mediaUrl;
        }

        if (!localUri) {
          const remoteUrl = await createMediaUrl(
            item.mediaPath || item.mediaUrl,
            false,
          );
          if (!remoteUrl) {
            throw new Error(
              "The attachment could not be prepared for opening.",
            );
          }
          const cacheRoot = FileSystem.cacheDirectory;
          if (!cacheRoot) {
            throw new Error(
              "Temporary file storage is unavailable on this device.",
            );
          }
          const folder = `${cacheRoot}1go-room-open/`;
          await FileSystem.makeDirectoryAsync(folder, { intermediates: true });
          const extension = safeName.split(".").pop() || "bin";
          const destination = `${folder}${item.id}.${extension}`;
          const existingTemp = await FileSystem.getInfoAsync(destination);
          if (existingTemp.exists && !existingTemp.isDirectory) {
            localUri = destination;
          } else {
            const result = await FileSystem.downloadAsync(
              remoteUrl,
              destination,
            );
            if (result.status < 200 || result.status >= 300) {
              throw new Error(
                `The attachment download failed (HTTP ${result.status}).`,
              );
            }
            localUri = result.uri;
          }
        }

        if (userIdRef.current !== currentUserId) return;
        const downloaded = { uri: localUri };
        if (Platform.OS === "android") {
          try {
            const contentUri = await FileSystem.getContentUriAsync(
              downloaded.uri,
            );
            if (!contentUri)
              throw new Error("The attachment URI could not be opened.");
            await IntentLauncher.startActivityAsync(
              "android.intent.action.VIEW",
              { data: contentUri, flags: 1, type: mimeType },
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
            dialogTitle: `Open ${safeName}`,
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
      } finally {
        setMediaDownloading((current) => ({ ...current, [item.id]: false }));
      }
    },
    [roomId, createMediaUrl],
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

  const openImage = useCallback(
    async (message: ChatMessage) => {
      const uri = await resolveRoomMediaUrl(message);
      if (!uri) {
        Alert.alert(
          "Media unavailable",
          "This image could not be opened right now.",
        );
        return;
      }
      const openedMessage = { ...message, mediaUrl: uri };
      setViewerMessage(openedMessage);
      setViewerIsVideo(false);
      setViewerUrl(uri);
    },
    [resolveRoomMediaUrl],
  );

  const downloadCurrentViewerMedia = useCallback(async () => {
    const selected = viewerMessage;
    if (!selected || selected.viewOnce) return;
    const localUri = await downloadRoomMedia(selected);
    if (!localUri) return;
    setViewerMessage({ ...selected, mediaUrl: localUri });
    setViewerUrl(localUri);
  }, [downloadRoomMedia, viewerMessage]);

  /* ------------------------------------------------------------------------ */
  /* Join room                                                                */
  /* ------------------------------------------------------------------------ */

  const joinRoom = useCallback(async () => {
    const currentUserId = userIdRef.current;

    if (
      !currentUserId ||
      !roomId ||
      sending ||
      joinRequestStatus === "pending"
    ) {
      return;
    }

    try {
      setSending(true);

      // The server is the authority for direct joins versus admin approval.
      // Never insert into room_members directly from this screen: doing so
      // bypasses the room's join-approval guard and request notifications.
      const { data, error } = await (supabase as any).rpc("request_room_join", {
        p_room_id: roomId,
      });
      if (error) throw error;

      const outcome = String(data || "").toLowerCase();
      if (outcome === "request_pending") {
        setJoinRequestStatus("pending");
        Alert.alert(
          "Request sent",
          "Your request has been sent to the room admins. You can join once an admin approves it.",
        );
        return;
      }

      if (outcome === "already_member") {
        setJoinRequestStatus(null);
        await loadRoom(currentUserId);
        return;
      }

      if (outcome !== "joined") {
        throw new Error(
          "The room did not confirm your join request. Please try again.",
        );
      }

      setJoinRequestStatus(null);
      // The database publishes the existing-member join event atomically with
      // membership activation, including joins approved by room administrators.
      await loadRoom(currentUserId);
      roomInitialLoadReadyRef.current = true;
      roomScrollRestoreAppliedRef.current = true;
      roomRestoreFollowLatestRef.current = true;
      initialScrollDoneRef.current = true;
      isNearBottomRef.current = true;
      setShowJumpToLatest(false);
      requestAnimationFrame(() => {
        listRef.current?.scrollToEnd({ animated: false });
      });
    } catch (error: any) {
      Alert.alert(
        "Unable to join room",
        error?.message || "Something went wrong while submitting your request.",
      );
    } finally {
      setSending(false);
    }
  }, [joinRequestStatus, loadRoom, roomId, sending]);

  /* ------------------------------------------------------------------------ */
  /* Leave room                                                               */
  /* ------------------------------------------------------------------------ */

  const leaveRoom = useCallback(() => {
    if (isMember !== true) return;
    const currentUserId = userIdRef.current;
    if (
      currentUserId &&
      String(roomRef.current?.creator_id || "") === currentUserId
    ) {
      Alert.alert(
        "Transfer ownership first",
        "The room creator cannot leave while they own the room. Transfer ownership to an active member first.",
      );
      return;
    }
    setShowMenu(false);
    setLeaveRoomError("");
    setLeaveRoomModalMode("confirm");
  }, [isMember]);

  const confirmLeaveRoom = useCallback(async () => {
    const currentUserId = userIdRef.current;
    if (!currentUserId || !roomId || leaveRoomBusy) return;
    if (String(roomRef.current?.creator_id || "") === currentUserId) {
      setLeaveRoomError(
        "Transfer ownership to an active room member before leaving.",
      );
      setLeaveRoomModalMode("error");
      return;
    }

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

      if (realtimeReconnectTimeoutRef.current) {
        clearTimeout(realtimeReconnectTimeoutRef.current);
        realtimeReconnectTimeoutRef.current = null;
      }
      if (channelRef.current) {
        const activeChannel = channelRef.current;
        channelRef.current = null;
        void supabase.removeChannel(activeChannel);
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
    if (message.viewOnce || message.viewedByMe) return;
    setEditingMessageId(null);
    setReplyingTo(buildRoomReplySnapshot(message));
  }, []);

  const openViewOnce = useCallback(
    async (message: ChatMessage) => {
      const currentUserId = userIdRef.current;
      if (
        !message.viewOnce ||
        message.viewedByMe ||
        !currentUserId ||
        message.senderId === currentUserId
      )
        return;
      try {
        const mediaNeedsResolve =
          (["image", "video", "audio"].includes(message.messageType) ||
            message.attachmentKind === "document") &&
          Boolean(message.mediaPath);
        let mediaUrl = message.mediaUrl;
        if (mediaNeedsResolve && message.mediaPath) {
          mediaUrl = await createMediaUrl(message.mediaPath, false, 5 * 60);
          if (!mediaUrl)
            throw new Error(
              "The attachment is not ready to open. Please try again.",
            );
        }
        const { error } = await (supabase as any)
          .from("room_message_view_once_opens")
          .upsert(
            { message_id: message.id, viewer_id: currentUserId },
            { onConflict: "message_id,viewer_id", ignoreDuplicates: true },
          );
        if (error) throw error;
        const openedMessage = {
          ...message,
          mediaUrl: mediaUrl || message.mediaUrl,
          viewedByMe: true,
        };
        setMessages((current) =>
          current.map((item) =>
            item.id === message.id ? openedMessage : item,
          ),
        );
        void persistRoomViewOnceAudit([openedMessage]).catch(() => undefined);
        setViewOncePreview(openedMessage);
      } catch (error: any) {
        Alert.alert(
          "Unable to open",
          error?.message || "This one-time message could not be opened.",
        );
      }
    },
    [createMediaUrl, persistRoomViewOnceAudit],
  );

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
          onAvatarPreviewPress={handleParticipantAvatarPreviewPress}
          onImagePress={openImage}
          onImageSize={handleImageSize}
          onDocumentPress={openRoomAttachmentDocument}
          downloadingMedia={Boolean(mediaDownloading[item.id])}
          onVideoPress={(selected, currentTime, wasPlaying) => {
            void resolveRoomMediaUrl(selected).then((uri) => {
              if (!uri) {
                Alert.alert(
                  "Media unavailable",
                  "This video could not be opened right now.",
                );
                return;
              }
              const openedMessage = { ...selected, mediaUrl: uri };
              setViewerVideoStartAt(currentTime);
              setViewerVideoAutoPlay(wasPlaying);
              setViewerMessage(openedMessage);
              setViewerIsVideo(true);
              setViewerUrl(uri);
            });
          }}
          mediaPreviewUri={mediaPreviewUrls[item.id] || null}
          downloadedMediaUri={downloadedRoomMediaUris[item.id] || null}
          replyPreviewUri={
            item.replyTo
              ? downloadedRoomMediaUris[item.replyTo.id] ||
                mediaPreviewUrls[item.replyTo.id] ||
                item.replyTo.thumbnailUrl ||
                null
              : null
          }
          onJumpToMessage={(messageId) =>
            void navigateToReplyMessage(messageId)
          }
          onAudioPlaybackStart={() => void cacheRoomVoiceNoteOffline(item)}
          onLocationPress={openRoomAttachmentLocation}
          onOpenPost={(postId, mediaIndex, autoPlay) =>
            router.push({
              pathname: "/(app)/(tabs)/for-you",
              params: {
                postId,
                ...(mediaIndex == null
                  ? {}
                  : { mediaIndex: String(mediaIndex) }),
                ...(autoPlay ? { mediaAutoPlay: "true" } : {}),
              },
            } as never)
          }
          onOpenAuthor={(authorType, authorId) => {
            if (authorType === "organization") {
              router.push({
                pathname: "/(app)/organization-profile",
                params: { id: authorId },
              } as never);
            } else if (authorId === userIdRef.current) {
              router.push("/(app)/(tabs)/profile" as never);
            } else {
              router.push({
                pathname: "/(app)/profile/[id]",
                params: { id: authorId },
              } as never);
            }
          }}
          onOpenRoom={(attachedRoomId) =>
            router.push(`/(app)/room-chat/${attachedRoomId}` as never)
          }
          onOpenViewOnce={(selected) => void openViewOnce(selected)}
          onLongPress={handleMessageLongPress}
          onSwipeReply={startMessageReplyFromGesture}
          onRetrySend={(message) => void retryRoomTextMessage(message)}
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
      mediaDownloading,
      resolveRoomMediaUrl,
      mediaPreviewUrls,
      downloadedRoomMediaUris,
      openRoomAttachmentLocation,
      handleParticipantAvatarPress,
      handleParticipantAvatarPreviewPress,
      handleMessageLongPress,
      messageReactions,
      messageDeliveredTo,
      messageReadBy,
      visibleMessages,
      openImage,
      startMessageReplyFromGesture,
      navigateToReplyMessage,
      highlightedMessageId,
      openViewOnce,
      retryRoomTextMessage,
      cacheRoomVoiceNoteOffline,
      router,
    ],
  );

  const renderTimelineItem = useCallback(
    ({ item }: { item: RoomTimelineItem; index: number }) => {
      if (item.kind === "unread") {
        return (
          <View
            style={{
              alignSelf: "center",
              paddingHorizontal: 12,
              paddingVertical: 5,
              borderRadius: 14,
              marginVertical: 8,
              backgroundColor: colors.disabledBackground,
            }}
          >
            <Text
              style={{
                color: colors.textSecondary,
                fontSize: 11,
                fontWeight: "800",
              }}
            >
              Unread messages
            </Text>
          </View>
        );
      }
      if (item.kind === "mediaGroup") {
        const first = item.messages[0];
        return (
          <View
            style={{
              width: "100%",
              alignItems:
                first.senderId === userIdRef.current
                  ? "flex-end"
                  : "flex-start",
              paddingHorizontal: 8,
              paddingVertical: item.messages.some(
                (message) => message.id === highlightedMessageId,
              )
                ? 5
                : 0,
              backgroundColor: item.messages.some(
                (message) => message.id === highlightedMessageId,
              )
                ? `${colors.primary}12`
                : "transparent",
              borderColor: item.messages.some(
                (message) => message.id === highlightedMessageId,
              )
                ? `${colors.primary}88`
                : "transparent",
              borderWidth: item.messages.some(
                (message) => message.id === highlightedMessageId,
              )
                ? 1
                : 0,
              borderRadius: 14,
            }}
          >
            <RoomMediaAlbumGrid
              items={item.messages}
              isOwn={first.senderId === userIdRef.current}
              width={Math.min(screenWidth * 0.72, 300)}
              previewUrls={mediaPreviewUrls}
              downloadedMediaUris={downloadedRoomMediaUris}
              colors={colors}
              onOpen={(items, index) => void openRoomMediaAlbum(items, index)}
              onLongPress={handleMessageLongPress}
            />
            <Text
              style={[
                styles.messageTime,
                {
                  color: colors.textSecondary,
                  alignSelf:
                    first.senderId === userIdRef.current
                      ? "flex-end"
                      : "flex-start",
                },
              ]}
            >
              {formatTime(first.createdAt, timeFormat)}
            </Text>
          </View>
        );
      }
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
      timeFormat,
      isRoomAdmin,
      openRoomMediaAlbum,
      highlightedMessageId,
      downloadedRoomMediaUris,
      mediaPreviewUrls,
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
            if (result.error) {
              console.warn(
                "Unable to save room read receipts:",
                result.error.message,
              );
            } else {
              broadcastRoomReceiptChanges(
                readableMessages.map((message) => message.id),
              );
            }
          });
      }

      setFloatingDateLabel(getDateSeparatorLabel(first.createdAt));
    },
  ).current;

  const persistRoomScrollPosition = useCallback(
    (event?: any) => {
      const currentUserId = userIdRef.current;
      if (!currentUserId || !roomId || !roomScrollRestoreAppliedRef.current)
        return;
      const nativeEvent = event?.nativeEvent;
      const eventOffset = nativeEvent?.contentOffset?.y;
      const offsetY = Number.isFinite(Number(eventOffset))
        ? Number(eventOffset)
        : roomScrollOffsetRef.current;
      const contentHeight = Number(
        nativeEvent?.contentSize?.height ?? roomContentHeightRef.current,
      );
      const viewportHeight = Number(
        nativeEvent?.layoutMeasurement?.height ?? roomViewportHeightRef.current,
      );
      if (
        !Number.isFinite(contentHeight) ||
        !Number.isFinite(viewportHeight) ||
        contentHeight <= 0 ||
        viewportHeight <= 0
      )
        return;
      roomScrollOffsetRef.current = Math.max(0, offsetY);
      roomContentHeightRef.current = contentHeight;
      roomViewportHeightRef.current = viewportHeight;
      const distanceFromBottom = Math.max(
        0,
        contentHeight - (roomScrollOffsetRef.current + viewportHeight),
      );
      const wasAtLatest = distanceFromBottom <= 40;
      roomScrollPositionCache.set(
        roomScrollPositionCacheKey(currentUserId, roomId),
        { offsetY: roomScrollOffsetRef.current, wasAtLatest },
      );
      // Persist with the same account-encrypted SQLite preference API as
      // Private Chat; the in-memory map above is only the same-session fast path.
      void setOfflinePreference(
        currentUserId,
        roomScrollPreferenceKey(roomId),
        {
          offsetY: roomScrollOffsetRef.current,
          wasAtLatest,
          distanceFromBottom,
          savedAt: Date.now(),
        },
      ).catch((error) =>
        console.warn(
          "[1Go Room Chat] SQLite scroll position could not be saved:",
          error,
        ),
      );
    },
    [roomId],
  );

  useFocusEffect(
    useCallback(() => {
      return () => {
        // Persist on navigation blur even when the screen stays mounted.
        persistRoomScrollPosition();
      };
    }, [persistRoomScrollPosition]),
  );

  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      if (state !== "active") persistRoomScrollPosition();
    });
    return () => subscription.remove();
  }, [persistRoomScrollPosition]);

  const requestRoomAutoScrollToLatest = useCallback((animated = true) => {
    // Only follow new content when the reader was already at the latest end.
    // A finger drag or momentum always owns the list until it has settled.
    if (
      !roomScrollRestoreAppliedRef.current ||
      roomScrollGestureActiveRef.current ||
      !isNearBottomRef.current
    ) {
      if (!isNearBottomRef.current) setShowJumpToLatest(true);
      return false;
    }
    roomRestoreFollowLatestRef.current = true;
    listRef.current?.scrollToEnd({ animated });
    return true;
  }, []);
  scrollRoomToLatestIfAllowedRef.current = requestRoomAutoScrollToLatest;

  const handleMessagesScroll = useCallback(
    (event: any) => {
      const { contentOffset, contentSize, layoutMeasurement } =
        event.nativeEvent;
      const offsetY = Math.max(0, Number(contentOffset?.y || 0));
      const contentHeight = Math.max(0, Number(contentSize?.height || 0));
      const viewportHeight = Math.max(
        0,
        Number(layoutMeasurement?.height || 0),
      );
      roomScrollOffsetRef.current = offsetY;
      roomContentHeightRef.current = contentHeight;
      roomViewportHeightRef.current = viewportHeight;
      const distanceFromBottom = Math.max(
        0,
        contentHeight - (offsetY + viewportHeight),
      );
      const nearBottom = distanceFromBottom <= 90;

      // Room messages are chronological (not inverted). Load an older keyset
      // page only when the reader is actively moving at the top edge.
      if (
        offsetY <= 72 &&
        roomScrollGestureActiveRef.current &&
        hasMoreHistory &&
        !olderRoomHistoryInFlightRef.current
      ) {
        loadOlderRoomMessagesRef.current?.();
      }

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
    [hasMoreHistory, visibleMessages.length],
  );

  const restoreRoomInitialPosition = useCallback(() => {
    if (roomScrollRestoreAppliedRef.current || !roomInitialLoadReadyRef.current)
      return;
    if (!timelineItems.length) {
      roomRestoreFollowLatestRef.current = true;
      roomScrollRestoreAppliedRef.current = true;
      initialScrollDoneRef.current = true;
      setRoomScrollRestoreReady(true);
      return;
    }
    if (roomScrollUserInteractedRef.current) {
      // Do not let a delayed cache/network/layout callback take control after
      // the reader has already started moving the list.
      roomScrollRestoreAppliedRef.current = true;
      initialScrollDoneRef.current = true;
      setRoomScrollRestoreReady(true);
      return;
    }
    if (
      roomContentHeightRef.current <= 0 ||
      roomViewportHeightRef.current <= 0 ||
      roomRestoreScheduledRef.current
    )
      return;

    roomRestoreScheduledRef.current = true;
    requestAnimationFrame(() => {
      roomRestoreScheduledRef.current = false;
      if (roomScrollRestoreAppliedRef.current) return;
      if (
        roomScrollGestureActiveRef.current ||
        roomScrollUserInteractedRef.current
      ) {
        roomScrollRestoreAppliedRef.current = true;
        initialScrollDoneRef.current = true;
        setRoomScrollRestoreReady(true);
        return;
      }

      const maxOffset = Math.max(
        0,
        roomContentHeightRef.current - roomViewportHeightRef.current,
      );
      let targetOffset = maxOffset;
      if (restoredRoomDistanceFromBottomRef.current !== null) {
        targetOffset = Math.max(
          0,
          Math.min(
            maxOffset,
            maxOffset - restoredRoomDistanceFromBottomRef.current,
          ),
        );
      } else if (restoredLegacyRoomScrollOffsetRef.current !== null) {
        // Upgrade a position written by the previous top-offset format.
        targetOffset = Math.max(
          0,
          Math.min(maxOffset, restoredLegacyRoomScrollOffsetRef.current),
        );
      }

      // The list is kept transparent until this non-animated positioning is
      // complete, so reopening never visibly jumps from the top/bottom.
      roomScrollOffsetRef.current = targetOffset;
      roomRestoreFollowLatestRef.current = maxOffset - targetOffset <= 40;
      isNearBottomRef.current = maxOffset - targetOffset <= 90;
      setShowJumpToLatest(
        !isNearBottomRef.current && visibleMessages.length > 0,
      );
      listRef.current?.scrollToOffset({
        offset: targetOffset,
        animated: false,
      });
      restoredRoomDistanceFromBottomRef.current = Math.max(
        0,
        maxOffset - targetOffset,
      );
      restoredLegacyRoomScrollOffsetRef.current = null;

      roomScrollRestoreAppliedRef.current = true;
      initialScrollDoneRef.current = true;
      setRoomScrollRestoreReady(true);
      if (userIdRef.current && roomId) {
        const currentUserId = userIdRef.current;
        const wasAtLatest = maxOffset - targetOffset <= 40;
        roomScrollPositionCache.set(
          roomScrollPositionCacheKey(currentUserId, roomId),
          { offsetY: targetOffset, wasAtLatest },
        );
        void setOfflinePreference(
          currentUserId,
          roomScrollPreferenceKey(roomId),
          {
            offsetY: targetOffset,
            wasAtLatest,
            distanceFromBottom: Math.max(0, maxOffset - targetOffset),
            savedAt: Date.now(),
          },
        ).catch(() => undefined);
      }
    });
  }, [timelineItems.length, visibleMessages.length, roomId]);
  restoreRoomInitialPositionRef.current = restoreRoomInitialPosition;

  useEffect(() => {
    return () => {
      if (roomScrollReleaseTimerRef.current) {
        clearTimeout(roomScrollReleaseTimerRef.current);
        roomScrollReleaseTimerRef.current = null;
      }
      if (floatingDateTimeoutRef.current) {
        clearTimeout(floatingDateTimeoutRef.current);
        floatingDateTimeoutRef.current = null;
      }
      persistRoomScrollPosition();
    };
  }, [persistRoomScrollPosition]);

  const jumpToLatest = useCallback(() => {
    if (roomScrollReleaseTimerRef.current) {
      clearTimeout(roomScrollReleaseTimerRef.current);
      roomScrollReleaseTimerRef.current = null;
    }
    roomScrollUserInteractedRef.current = true;
    roomScrollGestureActiveRef.current = false;
    roomRestoreFollowLatestRef.current = true;
    roomScrollRestoreAppliedRef.current = true;
    initialScrollDoneRef.current = true;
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
              {roomOnlineCount !== null
                ? `${roomOnlineCount} online · ${participantCount} ${participantCount === 1 ? "person" : "people"}`
                : `${participantCount} ${participantCount === 1 ? "person" : "people"}`}
            </Text>
          )}
        </View>
      </TouchableOpacity>

      {isMember !== false ? (
        <TouchableOpacity
          activeOpacity={0.75}
          disabled={isMember !== true}
          accessibilityRole="button"
          accessibilityLabel="View room participants"
          accessibilityState={{ disabled: isMember !== true }}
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

      {isMember !== false ? (
        <TouchableOpacity
          activeOpacity={0.75}
          disabled={isMember !== true}
          accessibilityRole="button"
          accessibilityLabel="Room options"
          accessibilityState={{ disabled: isMember !== true }}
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

            {editingMessageId ? (
              <Text
                numberOfLines={1}
                style={[
                  styles.messageContextBody,
                  { color: colors.textSecondary },
                ]}
              >
                {messageText || "Message"}
              </Text>
            ) : replyingTo &&
              !replyingTo.viewOnce &&
              (replyingTo.messageType === "image" ||
                replyingTo.messageType === "video") ? (
              <View
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 7,
                  marginTop: 3,
                }}
              >
                <RoomReplyMediaThumbnail
                  uri={
                    downloadedRoomMediaUris[replyingTo.id] ||
                    mediaPreviewUrls[replyingTo.id] ||
                    replyingTo.thumbnailUrl ||
                    null
                  }
                  type={replyingTo.messageType}
                  isOwn={false}
                  colors={colors}
                  size={32}
                />
                {replyingTo.messageBody !== "Photo" &&
                replyingTo.messageBody !== "Video" ? (
                  <Text
                    numberOfLines={1}
                    style={[
                      styles.messageContextBody,
                      { color: colors.textSecondary, flexShrink: 1 },
                    ]}
                  >
                    {replyingTo.messageBody}
                  </Text>
                ) : null}
              </View>
            ) : (
              <Text
                numberOfLines={1}
                style={[
                  styles.messageContextBody,
                  { color: colors.textSecondary },
                ]}
              >
                {replyingTo?.viewOnce
                  ? "View once"
                  : replyingTo?.messageBody || "Message"}
              </Text>
            )}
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
        <TouchableOpacity
          activeOpacity={0.75}
          onPress={openAttachmentSheet}
          disabled={
            !canSendRoomMessages ||
            attachmentSending ||
            uploadingImage ||
            videoSending ||
            recording ||
            Boolean(voiceDraft)
          }
          style={styles.composerIconButton}
          accessibilityRole="button"
          accessibilityLabel="Add an attachment"
        >
          <Ionicons
            name="add-circle-outline"
            size={27}
            color={
              !canSendRoomMessages ||
              attachmentSending ||
              uploadingImage ||
              videoSending
                ? colors.textSecondary
                : colors.primary
            }
          />
        </TouchableOpacity>

        {room?.allow_photos !== false ? (
          <TouchableOpacity
            activeOpacity={0.75}
            onPress={() => void openCamera()}
            disabled={
              !canSendRoomMessages ||
              recording ||
              Boolean(voiceDraft) ||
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

        {voiceDraft ? (
          <VoiceNoteDraftPreview
            uri={voiceDraft.uri}
            durationSeconds={voiceDraft.durationSeconds}
            onDelete={() => void deleteVoiceDraft()}
            onSend={() => void sendVoiceDraft()}
            sending={sendingVoiceDraft}
            backgroundColor={colors.surface}
            textColor={colors.textPrimary}
            mutedColor={colors.textSecondary}
            accentColor={colors.primary}
            borderColor={colors.border}
          />
        ) : (
          <>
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
                editable={canSendRoomMessages}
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
                disabled={!canSendRoomMessages}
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
                    backgroundColor: recording
                      ? colors.warning
                      : colors.primary,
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
          </>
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
                  roomInitialLoadReadyRef.current = true;
                  setLoading(false);
                  requestAnimationFrame(() =>
                    restoreRoomInitialPositionRef.current?.(),
                  );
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
          // Keep the Android status and navigation-bar insets on the same
          // solid theme surface. The wallpaper is deliberately confined to
          // the app content area below.
          backgroundColor: colors.background,
        },
      ]}
    >
      {room && isMember !== false ? (
        <View
          pointerEvents="none"
          style={[
            styles.roomFixedBackdrop,
            // This layer is a sibling of (not a child of) the keyboard-aware
            // layout. The message list/composer can resize for the keyboard
            // without resizing, remounting or repositioning the wallpaper.
            { top: insets.top, bottom: insets.bottom },
          ]}
        >
          <ChatWallpaper
            colors={colors}
            mode={colorScheme === "dark" ? "dark" : "light"}
          />
        </View>
      ) : null}

      {header}

      {searchBar}

      {isMember === false ? (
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

          {joinRequestStatus === "pending" ? (
            <Text
              style={{
                color: colors.textSecondary,
                fontSize: 13,
                lineHeight: 19,
                textAlign: "center",
                marginTop: 10,
                marginHorizontal: 18,
              }}
            >
              Your request is waiting for an admin's approval.
            </Text>
          ) : joinRequestStatus === "rejected" ? (
            <Text
              style={{
                color: colors.warning,
                fontSize: 13,
                lineHeight: 19,
                textAlign: "center",
                marginTop: 10,
                marginHorizontal: 18,
              }}
            >
              Your previous request was declined. You can request to join again.
            </Text>
          ) : null}

          <TouchableOpacity
            activeOpacity={0.85}
            disabled={sending || joinRequestStatus === "pending"}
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

                <Text style={styles.joinButtonText}>
                  {joinRequestStatus === "pending"
                    ? "Request Pending"
                    : joinRequestStatus === "rejected"
                      ? "Request to Join Again"
                      : room?.join_approval_required === true
                        ? "Request to Join"
                        : "Join Room"}
                </Text>
              </>
            )}
          </TouchableOpacity>
        </View>
      ) : (
        <KeyboardAvoidingView
          style={styles.flex}
          behavior={Platform.OS === "ios" ? "padding" : "height"}
          // Match Private Chat: Android has no artificial offset, while iOS
          // compensates only for its small header/safe-area difference.
          keyboardVerticalOffset={Platform.OS === "ios" ? 4 : 0}
        >
          <View style={styles.messageListWrap}>
            {roomHighlights.length > 0 ? (
              <View
                style={{
                  marginHorizontal: 12,
                  marginTop: 9,
                  marginBottom: 4,
                  paddingHorizontal: 12,
                  paddingVertical: 10,
                  borderRadius: 13,
                  borderWidth: 1,
                  borderColor: `${colors.primary}55`,
                  backgroundColor: colors.surface,
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 10,
                }}
              >
                <Ionicons
                  name={
                    roomHighlights[0].kind === "mention"
                      ? "at"
                      : "chatbubble-ellipses-outline"
                  }
                  size={19}
                  color={colors.primary}
                />
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text
                    style={{
                      color: colors.textPrimary,
                      fontSize: 12,
                      fontWeight: "800",
                    }}
                    numberOfLines={1}
                  >
                    {roomHighlights.length} new{" "}
                    {roomHighlights.length === 1
                      ? "reply or mention"
                      : "replies or mentions"}
                  </Text>
                  <Text
                    style={{
                      color: colors.textSecondary,
                      fontSize: 11,
                      marginTop: 2,
                    }}
                    numberOfLines={1}
                  >
                    {roomHighlights[0].kind === "mention"
                      ? "Someone mentioned you in this room"
                      : "Someone replied to your message"}
                  </Text>
                </View>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Go to next room reply or mention"
                  disabled={highlightNavigationBusy}
                  onPress={() => void jumpToNextRoomHighlight()}
                  style={{
                    paddingHorizontal: 11,
                    paddingVertical: 8,
                    borderRadius: 9,
                    backgroundColor: colors.primary,
                    opacity: highlightNavigationBusy ? 0.65 : 1,
                  }}
                >
                  <Text
                    style={{
                      color: "#FFFFFF",
                      fontSize: 11,
                      fontWeight: "800",
                    }}
                  >
                    {highlightNavigationBusy ? "Opening..." : "View next"}
                  </Text>
                </Pressable>
              </View>
            ) : null}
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
                            {(isSharedPostMessage(message)
                              ? "Shared post"
                              : message.messageBody?.trim()) ||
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
              style={{ opacity: roomScrollRestoreReady ? 1 : 0 }}
              pointerEvents={roomScrollRestoreReady ? "auto" : "none"}
              data={timelineItems}
              keyExtractor={(item) => item.key}
              renderItem={renderTimelineItem}
              showsVerticalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
              removeClippedSubviews={false}
              maintainVisibleContentPosition={{ minIndexForVisible: 0 }}
              windowSize={7}
              initialNumToRender={20}
              maxToRenderPerBatch={20}
              contentContainerStyle={styles.messagesContent}
              viewabilityConfig={messageViewabilityConfig}
              onViewableItemsChanged={handleViewableMessagesChanged}
              onScroll={handleMessagesScroll}
              onLayout={(event) => {
                roomViewportHeightRef.current = Math.max(
                  0,
                  event.nativeEvent.layout.height || 0,
                );
                restoreRoomInitialPositionRef.current?.();
              }}
              onScrollEndDrag={(event) => {
                const { contentOffset, contentSize, layoutMeasurement } =
                  event.nativeEvent;
                const distanceFromBottom = Math.max(
                  0,
                  Number(contentSize?.height || 0) -
                    (Number(contentOffset?.y || 0) +
                      Number(layoutMeasurement?.height || 0)),
                );
                roomRestoreFollowLatestRef.current = distanceFromBottom <= 90;
                persistRoomScrollPosition(event);
                if (roomScrollReleaseTimerRef.current) {
                  clearTimeout(roomScrollReleaseTimerRef.current);
                }
                roomScrollReleaseTimerRef.current = setTimeout(() => {
                  roomScrollReleaseTimerRef.current = null;
                  roomScrollGestureActiveRef.current = false;
                }, 220);
              }}
              onMomentumScrollBegin={() => {
                if (roomScrollReleaseTimerRef.current) {
                  clearTimeout(roomScrollReleaseTimerRef.current);
                  roomScrollReleaseTimerRef.current = null;
                }
                roomScrollGestureActiveRef.current = true;
              }}
              onMomentumScrollEnd={(event) => {
                roomScrollGestureActiveRef.current = false;
                const { contentOffset, contentSize, layoutMeasurement } =
                  event.nativeEvent;
                const distanceFromBottom = Math.max(
                  0,
                  Number(contentSize?.height || 0) -
                    (Number(contentOffset?.y || 0) +
                      Number(layoutMeasurement?.height || 0)),
                );
                roomRestoreFollowLatestRef.current = distanceFromBottom <= 90;
                if (roomScrollReleaseTimerRef.current) {
                  clearTimeout(roomScrollReleaseTimerRef.current);
                  roomScrollReleaseTimerRef.current = null;
                }
                persistRoomScrollPosition(event);
                if (floatingDateTimeoutRef.current) {
                  clearTimeout(floatingDateTimeoutRef.current);
                }
                floatingDateTimeoutRef.current = setTimeout(
                  () => setShowFloatingDate(false),
                  500,
                );
              }}
              onScrollBeginDrag={() => {
                if (roomScrollReleaseTimerRef.current) {
                  clearTimeout(roomScrollReleaseTimerRef.current);
                  roomScrollReleaseTimerRef.current = null;
                }
                roomScrollGestureActiveRef.current = true;
                roomScrollUserInteractedRef.current = true;
                roomRestoreFollowLatestRef.current = false;
                roomScrollRestoreAppliedRef.current = true;
                initialScrollDoneRef.current = true;
                pendingRoomScrollIndexRef.current = null;
                setUnreadMessageId(null);
              }}
              onContentSizeChange={(_width, height) => {
                const nextContentHeight = Math.max(0, Number(height || 0));
                const contentHeightChanged =
                  Math.abs(nextContentHeight - roomContentHeightRef.current) >
                  1;
                roomContentHeightRef.current = nextContentHeight;
                restoreRoomInitialPositionRef.current?.();

                // Images may initially render with a placeholder frame. Their
                // real dimensions arrive through Image.onLoad after the first
                // restore and can substantially increase the timeline height.
                // Apply the same bottom anchoring to every dynamic row size
                // (images, albums, video previews, audio and attachments).
                if (
                  contentHeightChanged &&
                  roomScrollRestoreAppliedRef.current &&
                  roomRestoreFollowLatestRef.current &&
                  !roomScrollGestureActiveRef.current
                ) {
                  requestAnimationFrame(() => {
                    if (
                      !roomScrollRestoreAppliedRef.current ||
                      !roomRestoreFollowLatestRef.current ||
                      roomScrollGestureActiveRef.current
                    )
                      return;
                    listRef.current?.scrollToEnd({ animated: false });
                    requestAnimationFrame(() => {
                      if (
                        !roomScrollRestoreAppliedRef.current ||
                        !roomRestoreFollowLatestRef.current ||
                        roomScrollGestureActiveRef.current
                      )
                        return;
                      const latestOffset = Math.max(
                        0,
                        roomContentHeightRef.current -
                          roomViewportHeightRef.current,
                      );
                      roomScrollOffsetRef.current = latestOffset;
                      isNearBottomRef.current = true;
                      setShowJumpToLatest(false);
                      persistRoomScrollPosition();
                    });
                  });
                }
              }}
              onScrollToIndexFailed={(info) => {
                const pending = pendingRoomScrollIndexRef.current;
                if (!pending || pending.index !== info.index) return;
                pendingRoomScrollIndexRef.current = null;
                if (roomScrollGestureActiveRef.current) return;
                // First move near the target so FlatList mounts the surrounding
                // rows, then make one frame-scheduled retry. No arbitrary 200ms
                // timer and no repeated scroll commands fighting the reader.
                const estimatedOffset = Math.max(
                  0,
                  info.averageItemLength * info.index,
                );
                listRef.current?.scrollToOffset({
                  offset: estimatedOffset,
                  animated: false,
                });
                requestAnimationFrame(() => {
                  requestAnimationFrame(() => {
                    if (roomScrollGestureActiveRef.current) return;
                    listRef.current?.scrollToIndex({
                      index: pending.index,
                      animated: pending.animated,
                      viewPosition: pending.viewPosition,
                    });
                  });
                });
              }}
              ListEmptyComponent={
                !loading &&
                roomInitialLoadReadyRef.current &&
                isMember === true &&
                messages.length === 0 ? (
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
                      Start the conversation
                    </Text>

                    <Text
                      style={[
                        styles.emptyText,
                        {
                          color: colors.textSecondary,
                        },
                      ]}
                    >
                      Send a message to begin chatting.
                    </Text>
                  </View>
                ) : null
              }
            />

            {loadingOlderMessages ? (
              <View
                pointerEvents="none"
                style={{
                  position: "absolute",
                  top: 8,
                  left: 0,
                  right: 0,
                  alignItems: "center",
                  zIndex: 12,
                  elevation: 12,
                }}
              >
                <ActivityIndicator size="small" color={colors.primary} />
              </View>
            ) : null}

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

          {showRoomComposer ? (
            composer
          ) : room?.admins_only_messaging &&
            isMember === true &&
            !isRoomAdmin ? (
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
        visible={
          !!selectedMessage &&
          !selectedMessage.viewOnce &&
          !selectedMessage.viewedByMe
        }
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
                {!selectedMessage.viewOnce && !selectedMessage.viewedByMe ? (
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
                ) : null}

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

                {selectedMessage.attachmentKind === "document" &&
                !selectedMessage.viewOnce ? (
                  <MenuOption
                    icon="cloud-download-outline"
                    label={
                      downloadedRoomMediaUris[selectedMessage.id] ||
                      isRoomMediaLocalUri(selectedMessage.mediaUrl)
                        ? "Available offline"
                        : "Keep file available offline"
                    }
                    colors={colors}
                    onPress={() => {
                      const value = selectedMessage;
                      setSelectedMessage(null);
                      if (
                        value &&
                        !downloadedRoomMediaUris[value.id] &&
                        !isRoomMediaLocalUri(value.mediaUrl)
                      ) {
                        void keepRoomDocumentOffline(value);
                      }
                    }}
                  />
                ) : null}

                {!selectedMessage.viewOnce ? (
                  <MenuOption
                    icon="copy-outline"
                    label="Copy"
                    colors={colors}
                    onPress={copyMessage}
                  />
                ) : null}

                {!selectedMessage.viewOnce && !selectedMessage.viewedByMe ? (
                  <MenuOption
                    icon="return-down-forward-outline"
                    label="Reply"
                    colors={colors}
                    onPress={startMessageReply}
                  />
                ) : null}

                {!selectedMessage.viewOnce ? (
                  <MenuOption
                    icon="arrow-redo-outline"
                    label="Forward"
                    colors={colors}
                    onPress={forwardMessage}
                  />
                ) : null}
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
                  {(isSharedPostMessage(visibleMessages[playIndex])
                    ? "Shared post"
                    : visibleMessages[playIndex].messageBody) ||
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
        statusBarTranslucent
        onShow={() => Keyboard.dismiss()}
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
            {!editingMessageId && room?.allow_anonymous_posts !== false ? (
              <Pressable
                onPress={toggleAnonymousMode}
                onLongPress={askToKeepAnonymousEnabled}
                delayLongPress={550}
                disabled={attachmentSending || uploadingImage || videoSending}
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  padding: 12,
                  borderRadius: 12,
                  borderWidth: 1,
                  borderColor: anonymousPosting
                    ? colors.primary
                    : colors.border,
                  backgroundColor: anonymousPosting
                    ? `${colors.primary}14`
                    : colors.background,
                  marginBottom: 10,
                }}
              >
                <View
                  style={{
                    width: 38,
                    height: 38,
                    borderRadius: 19,
                    alignItems: "center",
                    justifyContent: "center",
                    backgroundColor: anonymousPosting
                      ? colors.primary
                      : colors.disabledBackground,
                  }}
                >
                  <Ionicons
                    name="eye-off-outline"
                    size={19}
                    color={anonymousPosting ? "#FFFFFF" : colors.textSecondary}
                  />
                </View>
                <View style={{ flex: 1, marginLeft: 10 }}>
                  <Text
                    style={{
                      color: colors.textPrimary,
                      fontSize: 13,
                      fontWeight: "800",
                    }}
                  >
                    Anonymous
                  </Text>
                  <Text
                    style={{
                      color: colors.textSecondary,
                      fontSize: 11,
                      marginTop: 2,
                    }}
                  >
                    {anonymousPosting
                      ? anonymousPersistent
                        ? "Keeps applying until switched off"
                        : "Enabled for the next message"
                      : "Hide your name and profile photo"}
                  </Text>
                </View>
                <Ionicons
                  name={
                    anonymousPosting ? "checkmark-circle" : "ellipse-outline"
                  }
                  size={21}
                  color={
                    anonymousPosting ? colors.primary : colors.textSecondary
                  }
                />
              </Pressable>
            ) : null}
            {!editingMessageId ? (
              <Pressable
                onPress={toggleRoomViewOnceMode}
                onLongPress={askToKeepRoomViewOnceEnabled}
                delayLongPress={550}
                disabled={attachmentSending || uploadingImage || videoSending}
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  padding: 12,
                  borderRadius: 12,
                  borderWidth: 1,
                  borderColor: viewOnceNext ? colors.primary : colors.border,
                  backgroundColor: viewOnceNext
                    ? `${colors.primary}14`
                    : colors.background,
                  marginBottom: 12,
                }}
              >
                <View
                  style={{
                    width: 38,
                    height: 38,
                    borderRadius: 19,
                    alignItems: "center",
                    justifyContent: "center",
                    backgroundColor: viewOnceNext
                      ? colors.primary
                      : colors.disabledBackground,
                  }}
                >
                  <Ionicons
                    name="eye-outline"
                    size={19}
                    color={viewOnceNext ? "#FFFFFF" : colors.textSecondary}
                  />
                </View>
                <View style={{ flex: 1, marginLeft: 10 }}>
                  <Text
                    style={{
                      color: colors.textPrimary,
                      fontSize: 13,
                      fontWeight: "800",
                    }}
                  >
                    View Once
                  </Text>
                  <Text
                    style={{
                      color: colors.textSecondary,
                      fontSize: 11,
                      marginTop: 2,
                    }}
                  >
                    {viewOnceNext
                      ? viewOncePersistent
                        ? "Keeps applying until switched off"
                        : "Enabled for the next message"
                      : "Can be opened once by each recipient"}
                  </Text>
                </View>
                <Ionicons
                  name={viewOnceNext ? "checkmark-circle" : "ellipse-outline"}
                  size={21}
                  color={viewOnceNext ? colors.primary : colors.textSecondary}
                />
              </Pressable>
            ) : null}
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
        visible={showPendingRoomPreview}
        animationType="slide"
        presentationStyle="fullScreen"
        onRequestClose={() => {
          if (attachmentSending) return;
          setShowPendingRoomPreview(false);
          setPendingRoomMedia(null);
          setPendingRoomCropIndex(null);
          setCameraCaption("");
        }}
      >
        <View style={{ flex: 1, backgroundColor: "#0B1220" }}>
          <SafeAreaView style={{ flex: 1 }}>
            <View
              style={{
                minHeight: 58,
                paddingHorizontal: 18,
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "space-between",
              }}
            >
              <TouchableOpacity
                disabled={attachmentSending}
                onPress={() => {
                  if (attachmentSending) return;
                  setShowPendingRoomPreview(false);
                  setPendingRoomMedia(null);
                  setPendingRoomCropIndex(null);
                  setCameraCaption("");
                }}
                style={{ width: 42, height: 42, justifyContent: "center" }}
              >
                <Ionicons name="close" size={24} color="#FFFFFF" />
              </TouchableOpacity>
              <Text
                style={{ color: "#FFFFFF", fontSize: 16, fontWeight: "800" }}
              >
                {pendingRoomMedia?.length || 0} media selected
              </Text>
              <View style={{ width: 42 }} />
            </View>

            <ScrollView
              contentContainerStyle={{
                padding: 12,
                flexDirection: "row",
                flexWrap: "wrap",
                gap: 8,
                justifyContent: "center",
                flexGrow: 1,
              }}
            >
              {(pendingRoomMedia || []).map((item, index) => (
                <View
                  key={`${item.uri}-${index}`}
                  style={{
                    width: (screenWidth - 44) / 2,
                    height: 156,
                    borderRadius: 12,
                    overflow: "hidden",
                    backgroundColor: "#172235",
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  {item.kind === "image" ? (
                    <Image
                      source={{ uri: item.uri }}
                      style={{ width: "100%", height: "100%" }}
                      resizeMode="cover"
                    />
                  ) : (
                    <>
                      <Ionicons name="videocam" size={34} color="#FFFFFF" />
                      <Text
                        style={{ color: "#FFFFFF", fontSize: 12, marginTop: 6 }}
                      >
                        Video
                      </Text>
                    </>
                  )}
                </View>
              ))}
            </ScrollView>

            <View
              style={{
                paddingHorizontal: 14,
                paddingTop: 12,
                paddingBottom: Math.max(insets.bottom, 12),
                flexDirection: "row",
                alignItems: "flex-end",
                gap: 10,
                borderTopWidth: StyleSheet.hairlineWidth,
                borderTopColor: "rgba(255,255,255,.18)",
                backgroundColor: "#111B2B",
              }}
            >
              <TextInput
                value={cameraCaption}
                onChangeText={setCameraCaption}
                placeholder="Add a caption"
                placeholderTextColor="#98A2B3"
                multiline
                style={{
                  flex: 1,
                  minHeight: 44,
                  maxHeight: 110,
                  borderRadius: 12,
                  paddingHorizontal: 13,
                  paddingVertical: 10,
                  color: "#FFFFFF",
                  backgroundColor: "#0B1220",
                }}
              />
              <TouchableOpacity
                activeOpacity={0.85}
                disabled={attachmentSending || !pendingRoomMedia?.length}
                onPress={() => void sendPendingRoomMedia()}
                style={{
                  width: 46,
                  height: 46,
                  borderRadius: 23,
                  alignItems: "center",
                  justifyContent: "center",
                  backgroundColor: "#2563EB",
                  opacity:
                    attachmentSending || !pendingRoomMedia?.length ? 0.55 : 1,
                }}
              >
                {attachmentSending ? (
                  <ActivityIndicator color="#FFFFFF" />
                ) : (
                  <Ionicons name="send" size={20} color="#FFFFFF" />
                )}
              </TouchableOpacity>
            </View>
          </SafeAreaView>
        </View>
      </Modal>

      <Modal
        visible={showCameraPreview}
        animationType="slide"
        presentationStyle="fullScreen"
        onRequestClose={() => {
          if (uploadingImage) {
            return;
          }

          setShowCameraPreview(false);
          setShowImageCropEditor(false);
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
                setShowImageCropEditor(false);
                setCameraPhoto(null);
                setCameraCaption("");
              }}
              style={styles.cameraClose}
            >
              <Ionicons name="close" size={25} color="#FFFFFF" />
            </TouchableOpacity>

            <Text style={styles.cameraTitle}>Preview</Text>

            <View style={{ width: 48 }} />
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
              onPress={() => void sendPhoto()}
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

      <RoomImageCropModal
        visible={
          (showImageCropEditor && Boolean(cameraPhoto)) ||
          (pendingRoomCropIndex !== null &&
            pendingRoomMedia?.[pendingRoomCropIndex]?.kind === "image")
        }
        media={
          pendingRoomCropIndex !== null &&
          pendingRoomMedia?.[pendingRoomCropIndex]?.kind === "image"
            ? (pendingRoomMedia[pendingRoomCropIndex] as CameraPhoto)
            : cameraPhoto
        }
        onCancel={() => {
          if (pendingRoomCropIndex !== null) setPendingRoomCropIndex(null);
          else setShowImageCropEditor(false);
        }}
        onApply={(croppedPhoto) => {
          if (pendingRoomCropIndex !== null) {
            applyPendingRoomImageCrop(croppedPhoto);
          } else {
            setCameraPhoto(croppedPhoto);
            setShowImageCropEditor(false);
          }
        }}
      />

      <Modal
        visible={Boolean(viewOncePreview)}
        transparent
        animationType="fade"
        statusBarTranslucent
        onRequestClose={() => {
          const openedId = viewOncePreview?.id;
          setViewOncePreview(null);
          if (openedId)
            setMessages((current) =>
              current.map((item) =>
                item.id === openedId ? { ...item, mediaUrl: null } : item,
              ),
            );
        }}
      >
        <View
          style={{
            flex: 1,
            backgroundColor: "rgba(0,0,0,.96)",
            justifyContent: "center",
            padding: 18,
          }}
        >
          <TouchableOpacity
            activeOpacity={0.8}
            onPress={() => {
              const openedId = viewOncePreview?.id;
              setViewOncePreview(null);
              if (openedId)
                setMessages((current) =>
                  current.map((item) =>
                    item.id === openedId ? { ...item, mediaUrl: null } : item,
                  ),
                );
            }}
            style={{
              position: "absolute",
              top: Math.max(insets.top, 18),
              right: 18,
              zIndex: 5,
              width: 42,
              height: 42,
              borderRadius: 21,
              alignItems: "center",
              justifyContent: "center",
              backgroundColor: "rgba(255,255,255,.14)",
            }}
          >
            <Ionicons name="close" size={24} color="#FFFFFF" />
          </TouchableOpacity>
          {viewOncePreview ? (
            <View
              style={{
                alignItems: "center",
                justifyContent: "center",
                width: "100%",
              }}
            >
              {viewOncePreview.messageType === "image" ? (
                <Image
                  source={{ uri: viewOncePreview.mediaUrl || "" }}
                  style={{ width: "100%", height: "78%" }}
                  resizeMode="contain"
                />
              ) : null}
              {viewOncePreview.messageType === "video" ? (
                <VideoMessageBubble
                  uri={viewOncePreview.mediaUrl || ""}
                  isOwn={false}
                  colors={colors}
                  width={Math.min(screenWidth * 0.9, 420)}
                />
              ) : null}
              {viewOncePreview.messageType === "audio" ? (
                <AudioMessageBubble
                  uri={viewOncePreview.mediaUrl || ""}
                  isOwn={false}
                  colors={colors}
                  duration={viewOncePreview.audioDuration}
                />
              ) : null}
              {viewOncePreview.attachmentKind === "document" ? (
                <Pressable
                  onPress={() =>
                    void openRoomAttachmentDocument(viewOncePreview)
                  }
                  style={{
                    width: "100%",
                    padding: 18,
                    borderRadius: 14,
                    backgroundColor: colors.surface,
                    flexDirection: "row",
                    alignItems: "center",
                  }}
                >
                  <Ionicons
                    name="document-text-outline"
                    size={28}
                    color={colors.primary}
                  />
                  <View style={{ flex: 1, marginLeft: 12 }}>
                    <Text
                      style={{ color: colors.textPrimary, fontWeight: "800" }}
                    >
                      {viewOncePreview.attachmentMetadata?.name ||
                        viewOncePreview.messageBody ||
                        "Document"}
                    </Text>
                    <Text
                      style={{
                        color: colors.textSecondary,
                        fontSize: 11,
                        marginTop: 3,
                      }}
                    >
                      Tap to open once
                    </Text>
                  </View>
                </Pressable>
              ) : null}
              {viewOncePreview.attachmentKind === "location" ? (
                <Pressable
                  onPress={() =>
                    void openRoomAttachmentLocation(viewOncePreview)
                  }
                  style={{
                    width: "100%",
                    padding: 18,
                    borderRadius: 14,
                    backgroundColor: colors.surface,
                    flexDirection: "row",
                    alignItems: "center",
                  }}
                >
                  <Ionicons
                    name="location-outline"
                    size={28}
                    color={colors.primary}
                  />
                  <View style={{ flex: 1, marginLeft: 12 }}>
                    <Text
                      style={{ color: colors.textPrimary, fontWeight: "800" }}
                    >
                      Shared location
                    </Text>
                    <Text
                      style={{
                        color: colors.textSecondary,
                        fontSize: 11,
                        marginTop: 3,
                      }}
                    >
                      {viewOncePreview.attachmentMetadata?.label ||
                        "Tap to open once"}
                    </Text>
                  </View>
                </Pressable>
              ) : null}
              {viewOncePreview.messageType === "text" &&
              !viewOncePreview.attachmentKind ? (
                <ScrollView
                  style={{ maxHeight: "75%", width: "100%" }}
                  contentContainerStyle={{
                    padding: 18,
                    borderRadius: 16,
                    backgroundColor: colors.surface,
                  }}
                >
                  <Text
                    style={{
                      color: colors.textPrimary,
                      fontSize: 17,
                      lineHeight: 25,
                    }}
                  >
                    {viewOncePreview.messageBody || ""}
                  </Text>
                </ScrollView>
              ) : null}
              <Text
                style={{
                  color: "rgba(255,255,255,.7)",
                  fontSize: 12,
                  marginTop: 18,
                }}
              >
                View once · Close to finish viewing
              </Text>
            </View>
          ) : null}
        </View>
      </Modal>

      {/* ------------------------------------------------------------------ */}
      {/* Full-screen image                                                   */}
      {/* ------------------------------------------------------------------ */}

      <Modal
        visible={Boolean(participantAvatarPreview)}
        transparent
        animationType="fade"
        statusBarTranslucent
        onRequestClose={() => {
          participantAvatarPreviewRequestRef.current += 1;
          setParticipantAvatarPreviewLoading(false);
          setParticipantAvatarPreview(null);
        }}
      >
        <Pressable
          onPress={() => {
            participantAvatarPreviewRequestRef.current += 1;
            setParticipantAvatarPreviewLoading(false);
            setParticipantAvatarPreview(null);
          }}
          style={{
            flex: 1,
            backgroundColor: "rgba(0,0,0,.92)",
            alignItems: "center",
            justifyContent: "center",
            padding: 24,
          }}
        >
          <TouchableOpacity
            activeOpacity={0.8}
            onPress={() => {
              participantAvatarPreviewRequestRef.current += 1;
              setParticipantAvatarPreviewLoading(false);
              setParticipantAvatarPreview(null);
            }}
            style={[
              styles.viewerClose,
              { top: Math.max(insets.top, 18), right: 18 },
            ]}
          >
            <Ionicons name="close" size={25} color="#FFFFFF" />
          </TouchableOpacity>
          {participantAvatarPreview?.uri ? (
            <Image
              source={{
                uri: participantAvatarPreview.uri,
                cache: "force-cache",
              }}
              style={{
                width: "100%",
                maxWidth: 360,
                height: 420,
                borderRadius: 16,
              }}
              resizeMode="contain"
            />
          ) : (
            <View
              style={{
                alignItems: "center",
                justifyContent: "center",
                width: 220,
                height: 220,
                borderRadius: 110,
                backgroundColor: "#26344B",
              }}
            >
              {participantAvatarPreviewLoading ? (
                <>
                  <ActivityIndicator size="large" color="#FFFFFF" />
                  <Text
                    style={{
                      color: "rgba(255,255,255,.78)",
                      fontSize: 12,
                      fontWeight: "600",
                      marginTop: 12,
                    }}
                  >
                    Loading profile photo…
                  </Text>
                </>
              ) : (
                <>
                  <Ionicons name="person-outline" size={76} color="#FFFFFF" />
                  <Text
                    style={{
                      color: "#FFFFFF",
                      fontSize: 13,
                      fontWeight: "700",
                      marginTop: 12,
                    }}
                  >
                    No profile picture
                  </Text>
                </>
              )}
            </View>
          )}
          <Text
            style={{
              color: "#FFFFFF",
              fontSize: 15,
              fontWeight: "800",
              marginTop: 18,
            }}
          >
            {participantAvatarPreview?.name || "Participant"}
          </Text>
        </Pressable>
      </Modal>

      <Modal
        visible={Boolean(mediaAlbumViewer)}
        transparent
        animationType="fade"
        statusBarTranslucent
        onRequestClose={() => setMediaAlbumViewer(null)}
      >
        <View style={styles.viewer}>
          <TouchableOpacity
            activeOpacity={0.8}
            onPress={() => setMediaAlbumViewer(null)}
            style={[styles.viewerClose, { top: Math.max(insets.top, 18) }]}
          >
            <Ionicons name="close" size={25} color="#FFFFFF" />
          </TouchableOpacity>
          {mediaAlbumViewer ? (
            <>
              <Text
                style={{
                  position: "absolute",
                  top: Math.max(insets.top, 18) + 5,
                  alignSelf: "center",
                  color: "#FFFFFF",
                  fontSize: 13,
                  fontWeight: "800",
                }}
              >
                {mediaAlbumIndex + 1} / {mediaAlbumViewer.items.length}
              </Text>
              {mediaAlbumViewer.items[mediaAlbumIndex] &&
              !mediaAlbumViewer.items[mediaAlbumIndex].viewOnce ? (
                <TouchableOpacity
                  activeOpacity={0.8}
                  disabled={
                    Boolean(
                      mediaDownloading[
                        mediaAlbumViewer.items[mediaAlbumIndex].id
                      ],
                    ) ||
                    Boolean(
                      downloadedRoomMediaUris[
                        mediaAlbumViewer.items[mediaAlbumIndex].id
                      ],
                    ) ||
                    isRoomMediaLocalUri(
                      mediaAlbumViewer.items[mediaAlbumIndex].mediaUrl,
                    )
                  }
                  onPress={() => downloadRoomMediaAlbumPage(mediaAlbumIndex)}
                  style={{
                    position: "absolute",
                    top: Math.max(insets.top, 18) + 48,
                    right: 18,
                    minWidth: 42,
                    height: 42,
                    borderRadius: 21,
                    alignItems: "center",
                    justifyContent: "center",
                    backgroundColor: "rgba(15,23,42,.82)",
                    zIndex: 5,
                  }}
                  accessibilityRole="button"
                  accessibilityLabel="Download this media"
                >
                  {mediaDownloading[
                    mediaAlbumViewer.items[mediaAlbumIndex].id
                  ] ? (
                    <ActivityIndicator size="small" color="#FFFFFF" />
                  ) : (
                    <Ionicons
                      name={
                        downloadedRoomMediaUris[
                          mediaAlbumViewer.items[mediaAlbumIndex].id
                        ] ||
                        isRoomMediaLocalUri(
                          mediaAlbumViewer.items[mediaAlbumIndex].mediaUrl,
                        )
                          ? "checkmark"
                          : "download-outline"
                      }
                      size={21}
                      color="#FFFFFF"
                    />
                  )}
                </TouchableOpacity>
              ) : null}
              <ScrollView
                ref={(ref) => {
                  mediaAlbumScrollRef.current = ref;
                }}
                horizontal
                pagingEnabled
                showsHorizontalScrollIndicator={false}
                contentOffset={{
                  x: mediaAlbumViewer.index * screenWidth,
                  y: 0,
                }}
                onMomentumScrollEnd={(event) => {
                  const nextIndex = Math.max(
                    0,
                    Math.min(
                      mediaAlbumViewer.items.length - 1,
                      Math.round(
                        event.nativeEvent.contentOffset.x / screenWidth,
                      ),
                    ),
                  );
                  setMediaAlbumIndex(nextIndex);
                  resolveRoomMediaAlbumPage(nextIndex);
                }}
                style={{ flex: 1, width: screenWidth }}
              >
                {mediaAlbumViewer.items.map((entry, index) => {
                  const fullMediaUri =
                    isRoomMediaLocalUri(entry.mediaUrl) ||
                    (typeof entry.mediaUrl === "string" &&
                      /^https?:\/\//i.test(entry.mediaUrl))
                      ? entry.mediaUrl
                      : null;
                  const previewUri =
                    mediaPreviewUrls[entry.id] ||
                    entry.attachmentMetadata?.thumbnailUrl ||
                    null;
                  const downloadingOriginal = Boolean(
                    mediaDownloading[entry.id],
                  );
                  return (
                    <View
                      key={entry.id}
                      style={{
                        width: screenWidth,
                        height: "100%",
                        alignItems: "center",
                        justifyContent: "center",
                        paddingTop: 60,
                        paddingBottom: 40,
                      }}
                    >
                      {index === mediaAlbumIndex ? (
                        fullMediaUri ? (
                          entry.messageType === "video" ? (
                            <FullScreenRoomVideo uri={fullMediaUri} autoPlay />
                          ) : (
                            <Image
                              source={{
                                uri: fullMediaUri,
                                cache: "force-cache",
                              }}
                              style={{ width: "100%", height: "85%" }}
                              resizeMode="contain"
                              fadeDuration={0}
                            />
                          )
                        ) : (
                          <View
                            style={{
                              width: "100%",
                              height: "80%",
                              alignItems: "center",
                              justifyContent: "center",
                            }}
                          >
                            {previewUri ? (
                              <Image
                                source={{
                                  uri: previewUri,
                                  cache: "force-cache",
                                }}
                                style={{
                                  width: "100%",
                                  height: "100%",
                                  opacity: 0.7,
                                }}
                                blurRadius={3}
                                resizeMode="contain"
                              />
                            ) : (
                              <View
                                style={{
                                  width: 180,
                                  height: 180,
                                  alignItems: "center",
                                  justifyContent: "center",
                                  borderRadius: 18,
                                  backgroundColor: "#26344B",
                                }}
                              >
                                <Ionicons
                                  name={
                                    entry.messageType === "video"
                                      ? "videocam-outline"
                                      : "image-outline"
                                  }
                                  size={48}
                                  color="#FFFFFF"
                                />
                              </View>
                            )}
                            <View
                              pointerEvents="none"
                              style={{
                                position: "absolute",
                                alignItems: "center",
                                justifyContent: "center",
                                paddingHorizontal: 18,
                                paddingVertical: 14,
                                borderRadius: 14,
                                backgroundColor: "rgba(15,23,42,.78)",
                              }}
                            >
                              {downloadingOriginal ? (
                                <ActivityIndicator
                                  size="large"
                                  color="#FFFFFF"
                                />
                              ) : (
                                <Ionicons
                                  name="download-outline"
                                  size={25}
                                  color="#FFFFFF"
                                />
                              )}
                              <Text
                                style={{
                                  color: "#FFFFFF",
                                  fontSize: 12,
                                  fontWeight: "700",
                                  marginTop: 8,
                                }}
                              >
                                {downloadingOriginal
                                  ? "Downloading original…"
                                  : "Preparing original…"}
                              </Text>
                            </View>
                          </View>
                        )
                      ) : null}
                    </View>
                  );
                })}
              </ScrollView>
            </>
          ) : null}
        </View>
      </Modal>

      <Modal
        visible={!!viewerUrl}
        transparent
        animationType="fade"
        statusBarTranslucent
        onRequestClose={() => {
          setViewerUrl(null);
          setViewerIsVideo(false);
          setViewerMessage(null);
          setViewerVideoStartAt(0);
          setViewerVideoAutoPlay(false);
        }}
      >
        <View style={styles.viewer}>
          <TouchableOpacity
            activeOpacity={0.8}
            onPress={() => {
              setViewerUrl(null);
              setViewerIsVideo(false);
              setViewerMessage(null);
              setViewerVideoStartAt(0);
              setViewerVideoAutoPlay(false);
            }}
            style={[
              styles.viewerClose,
              {
                top: Math.max(insets.top, 18),
              },
            ]}
          >
            <Ionicons name="close" size={25} color="#FFFFFF" />
          </TouchableOpacity>

          {viewerMessage && !viewerMessage.viewOnce ? (
            <TouchableOpacity
              activeOpacity={0.8}
              disabled={
                Boolean(mediaDownloading[viewerMessage.id]) ||
                Boolean(downloadedRoomMediaUris[viewerMessage.id]) ||
                isRoomMediaLocalUri(viewerMessage.mediaUrl)
              }
              onPress={() => void downloadCurrentViewerMedia()}
              style={{
                position: "absolute",
                top: Math.max(insets.top, 18) + 48,
                right: 18,
                minWidth: 42,
                height: 42,
                borderRadius: 21,
                alignItems: "center",
                justifyContent: "center",
                backgroundColor: "rgba(15,23,42,.82)",
                zIndex: 5,
              }}
              accessibilityRole="button"
              accessibilityLabel="Download this media"
            >
              {mediaDownloading[viewerMessage.id] ? (
                <ActivityIndicator size="small" color="#FFFFFF" />
              ) : (
                <Ionicons
                  name={
                    downloadedRoomMediaUris[viewerMessage.id] ||
                    isRoomMediaLocalUri(viewerMessage.mediaUrl)
                      ? "checkmark"
                      : "download-outline"
                  }
                  size={21}
                  color="#FFFFFF"
                />
              )}
            </TouchableOpacity>
          ) : null}

          {viewerUrl ? (
            viewerIsVideo ? (
              <FullScreenRoomVideo
                uri={viewerUrl}
                startAtSeconds={viewerVideoStartAt}
                autoPlay={viewerVideoAutoPlay}
              />
            ) : (
              <Image
                source={{ uri: viewerUrl, cache: "force-cache" }}
                style={styles.viewerImage}
                resizeMode="contain"
                fadeDuration={0}
              />
            )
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
    minHeight: "50%",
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

  roomFixedBackdrop: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
  },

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
    zIndex: 30,
    elevation: 20,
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

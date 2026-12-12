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
  BackHandler,
  Keyboard,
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
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as Crypto from "expo-crypto";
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
import {
  cacheRecord,
  getCachedRecord,
  getCachedRecords,
  getFeedPosition,
  getOfflinePreference,
  getOfflineNetworkState,
  getStoredMedia,
  getSyncCheckpoint,
  runOfflineSyncCycle,
  enqueueOfflineOperation,
  persistMediaForOffline,
  saveFeedPosition,
  saveSyncCheckpoint,
  setOfflinePreference,
  subscribeToOfflineNetwork,
} from "@/lib/offline";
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

type ForwardedConversationIdentity = {
  type: "private" | "room";
  chatId?: string | null;
  chatName?: string | null;
  roomId?: string | null;
  roomName?: string | null;
  senderId?: string | null;
  senderName?: string | null;
  [key: string]: any;
};

type PrivateMeta = {
  replyToId?: string | null;
  replyToSnapshot?: {
    id?: string;
    senderName: string;
    body: string;
    type: string;
    viewOnce?: boolean;
  } | null;
  reactions?: Record<string, string[]>;
  forwarded?: boolean;
  forwardedFrom?: ForwardedConversationIdentity | null;
  forwardedVia?: Record<string, any> | null;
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
  deliveryStatus?: "sending" | "queued" | "failed" | "sent";
  deliveryError?: string | null;
  view_once?: boolean;
  // Keep the View Once state normalized so every message has concrete booleans.
  viewedByMe: boolean;
  openedByRecipient: boolean;
  mediaSizeBytes?: number;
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
  | { kind: "unread"; id: string }
  | { kind: "message"; id: string; message: Message }
  | { kind: "mediaGroup"; id: string; messages: Message[] };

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
type MediaGroupInfo = { id: string; index: number; count: number };

const STORAGE_BUCKET = "private-chat-media";
const SIGNED_URL_SECONDS = 60 * 60;
const MAX_MESSAGES = 300;
const CACHE_LIMIT = 20;
const PRIVATE_CHAT_CACHE_PREFIX = "1go:private-chat-cache:v2:";
const PRIVATE_MEDIA_CACHE_PREFIX = "1go:private-chat-media:v1:";
const PRIVATE_PREVIEW_CACHE_PREFIX = "1go:private-chat-preview:v1:";
const META_MARKER = "\u20631GO_PRIVATE_META:";
const META_SEPARATOR = "\u2063";
const PROFILE_STORAGE_BUCKET = "profile-media";
const PROFILE_SIGNED_URL_SECONDS = 60 * 60;

const SHARED_POST_MESSAGE_PREFIX = "\u20631GO_SHARED_POST:";
const SHARED_ROOM_MESSAGE_PREFIX = "\u20631GO_SHARED_ROOM:";

type SharedRoomSnapshot = {
  id: string;
  name: string;
  description?: string | null;
  imageUrl?: string | null;
  people?: number;
};

function parseSharedRoomMessage(message: Message): SharedRoomSnapshot | null {
  const body = message.body || "";
  if (!body.startsWith(SHARED_ROOM_MESSAGE_PREFIX)) return null;
  try {
    const parsed = JSON.parse(body.slice(SHARED_ROOM_MESSAGE_PREFIX.length));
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

function isSharedRoomMessage(message: Message): boolean {
  return Boolean(message.body?.startsWith(SHARED_ROOM_MESSAGE_PREFIX));
}

function isSharedPostMessage(message: Message): boolean {
  return (
    message.message_type === "post" ||
    Boolean(message.media_url?.startsWith(SHARED_POST_MESSAGE_PREFIX)) ||
    Boolean(message.rawBody?.startsWith(SHARED_POST_MESSAGE_PREFIX)) ||
    Boolean(message.body?.startsWith(SHARED_POST_MESSAGE_PREFIX))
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
  viewCount?: number;
  likes?: number;
  comments?: number;
  shares?: number;
  likedByMe?: boolean;
  isReshared?: boolean;
  originalPost?: SharedPostOriginalSnapshot | null;
  forwardedFrom?: ForwardedConversationIdentity | null;
  forwardedVia?: Record<string, any> | null;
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

function parseSharedPostMessage(message: Message): SharedPostSnapshot | null {
  return (
    parseSharedPostMessageBody(message.media_url) ||
    parseSharedPostMessageBody(message.rawBody) ||
    parseSharedPostMessageBody(message.body)
  );
}

function normalizeSharedPostMediaPath(value: string): string | null {
  const markers = [
    `/storage/v1/object/public/${PROFILE_STORAGE_BUCKET}/`,
    `/storage/v1/object/sign/${PROFILE_STORAGE_BUCKET}/`,
    `/storage/v1/object/authenticated/${PROFILE_STORAGE_BUCKET}/`,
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
  if (path.startsWith(`${PROFILE_STORAGE_BUCKET}/`)) {
    path = path.slice(PROFILE_STORAGE_BUCKET.length + 1);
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
  colors: MessageBubbleColors;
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
              .from(PROFILE_STORAGE_BUCKET)
              .createSignedUrl(path, PROFILE_SIGNED_URL_SECONDS);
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
        "[1Go Private Chat] Shared post media could not be refreshed:",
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
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          paddingHorizontal: 12,
          paddingTop: 12,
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
                          <AudioBubble
                            uri={uri}
                            own={false}
                            colors={colors}
                            fallbackDuration={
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
                      <AudioBubble
                        uri={uri}
                        own={false}
                        colors={colors}
                        fallbackDuration={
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

function displayBody(message: Message, revealViewOnce = false) {
  if (message.meta.deleted) return "This message was deleted";
  if (isSharedRoomMessage(message)) return "Shared room";
  // View Once content must remain hidden everywhere except the dedicated
  // one-time viewer that the recipient explicitly opens.
  if (message.view_once && !revealViewOnce) return "View once";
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

function getPrivateMediaGroupId(message: Message): string | null {
  if (message.view_once || message.meta.deleted) return null;
  if (message.message_type !== "image" && message.message_type !== "video")
    return null;
  const value = message.meta.payload?.mediaGroupId;
  return typeof value === "string" && value.trim() ? value.trim() : null;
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

function isPrivateNetworkFailure(error: unknown): boolean {
  const message = String((error as any)?.message || error || "");
  return /network request failed|fetch failed|offline|timed? out|connection lost|failed to fetch/i.test(
    message,
  );
}

function formatPrivateMediaSize(value: unknown): string {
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
    optimistic: Boolean(row.optimistic),
    deliveryStatus: row.deliveryStatus,
    deliveryError: row.deliveryError ?? null,
    view_once: Boolean(row.view_once),
    viewedByMe: Boolean(row.viewed_by_me),
    openedByRecipient: Boolean(row.opened_by_recipient),
    mediaSizeBytes:
      Number(
        row.media_size_bytes ||
          decoded.meta?.payload?.sizeBytes ||
          decoded.meta?.payload?.size ||
          0,
      ) || undefined,
  };
}

function makeOptimisticMessage(params: {
  chatId: string;
  senderId: string;
  type: string;
  body: string | null;
  mediaUrl?: string | null;
  id?: string;
  sender: Profile | null;
  replyTo?: {
    id: string;
    senderName: string;
    body: string;
    type: string;
    viewOnce?: boolean;
  } | null;
}) {
  const tempId =
    params.id ||
    `optimistic-${Date.now()}-${Math.random().toString(36).slice(2)}`;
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

async function signMedia(
  value: string | null,
  expiresInSeconds = SIGNED_URL_SECONDS,
) {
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
    .createSignedUrl(objectPath, expiresInSeconds);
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
  onPlaybackStart,
}: {
  uri: string;
  own: boolean;
  colors: MessageBubbleColors;
  fallbackDuration?: number;
  onPlaybackStart?: () => void;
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
      onPlaybackStart?.();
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
  }, [
    currentTime,
    duration,
    onPlaybackStart,
    player,
    status.didJustFinish,
    status.playing,
  ]);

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
        disabled={!uri}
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
                      ? own
                        ? "#FFFFFF"
                        : colors.primary
                      : own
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

function PrivateDownloadPreview({
  label,
  sizeBytes,
  colors,
  own,
  onPress,
  downloading = false,
  icon = "download-outline",
  previewUri,
}: {
  label: string;
  sizeBytes?: number | null;
  colors: MessageBubbleColors;
  own: boolean;
  onPress: () => void;
  downloading?: boolean;
  icon?: any;
  previewUri?: string | null;
}) {
  const foreground = "#FFFFFF";
  return (
    <Pressable
      onPress={onPress}
      disabled={downloading}
      accessibilityRole="button"
      accessibilityLabel={`${downloading ? "Downloading" : "Download"} ${label}, ${formatPrivateMediaSize(sizeBytes)}`}
      style={{
        width: 250,
        minHeight: 122,
        borderRadius: 13,
        overflow: "hidden",
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: own ? "rgba(255,255,255,.28)" : colors.border,
        backgroundColor: own ? colors.primary : colors.disabledBackground,
        alignItems: "center",
        justifyContent: "center",
        padding: 14,
      }}
    >
      {previewUri ? (
        <Image
          source={{ uri: previewUri, cache: "force-cache" }}
          blurRadius={2}
          resizeMode="cover"
          style={{
            position: "absolute",
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            width: 250,
            height: 140,
            opacity: 0.96,
          }}
        />
      ) : null}
      <View
        pointerEvents="none"
        style={{
          position: "absolute",
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          backgroundColor: "#0B1220",
          opacity: previewUri ? 0.16 : 0.25,
        }}
      />
      <View
        style={{
          width: 36,
          height: 36,
          borderRadius: 18,
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: "rgba(15,23,42,.58)",
          marginBottom: 7,
        }}
      >
        {downloading ? (
          <ActivityIndicator size="small" color={foreground} />
        ) : (
          <Ionicons name={icon} size={19} color={foreground} />
        )}
      </View>
      <Text
        style={{
          color: foreground,
          fontSize: 12,
          fontWeight: "800",
          textShadowColor: "rgba(0,0,0,.75)",
          textShadowOffset: { width: 0, height: 1 },
          textShadowRadius: 3,
        }}
      >
        {downloading ? "Downloading…" : label}
      </Text>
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
        {downloading ? (
          <ActivityIndicator size="small" color="#FFFFFF" />
        ) : (
          <Ionicons name="download-outline" size={12} color="#FFFFFF" />
        )}
        <Text style={{ color: "#FFFFFF", fontSize: 11, fontWeight: "800" }}>
          {downloading ? "…" : formatPrivateMediaSize(sizeBytes)}
        </Text>
      </View>
    </Pressable>
  );
}

function VideoBubble({
  uri,
  own,
  colors,
  onExpand,
  onLongPress,
}: {
  uri: string;
  own: boolean;
  colors: MessageBubbleColors;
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
          backgroundColor: own ? colors.primary : colors.surface,
          borderColor: colors.border,
        },
      ]}
    >
      <VideoView
        player={player}
        style={styles.videoView}
        contentFit="contain"
        nativeControls
        surfaceType="textureView"
      />
      {/* This transparent canvas receives long presses on the video itself. The native seek row remains accessible. */}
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

type PrivateCropRatio = "Original" | "1:1" | "4:3" | "16:9";
type CropRect = { x: number; y: number; width: number; height: number };
type PrivateImageCropModalProps = {
  visible: boolean;
  media: PendingMedia | null;
  colors: MessageBubbleColors;
  onCancel: () => void;
  onApply: (result: {
    uri: string;
    width: number;
    height: number;
    mimeType: string;
  }) => void;
};

function PrivateImageCropModal({
  visible,
  media,
  colors,
  onCancel,
  onApply,
}: PrivateImageCropModalProps) {
  const [viewport, setViewport] = useState({ width: 0, height: 0 });
  const [sourceSize, setSourceSize] = useState({ width: 0, height: 0 });
  const [ratio, setRatio] = useState<PrivateCropRatio>("Original");
  const [cropBox, setCropBox] = useState<CropRect | null>(null);
  const [processing, setProcessing] = useState(false);
  const dragOriginRef = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    if (!visible || !media || media.kind !== "image") return;
    setRatio("Original");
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
            "Crop unavailable",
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

  const createInitialCropBox = useCallback(
    (
      rect: NonNullable<typeof imageRect>,
      selectedRatio: PrivateCropRatio,
    ): CropRect => {
      const ratioValue =
        selectedRatio === "Original"
          ? sourceSize.width / sourceSize.height
          : selectedRatio === "1:1"
            ? 1
            : selectedRatio === "4:3"
              ? 4 / 3
              : 16 / 9;
      const maxWidth = rect.width * 0.82;
      const maxHeight = rect.height * 0.82;
      const width = Math.max(24, Math.min(maxWidth, maxHeight * ratioValue));
      const height = Math.max(24, width / ratioValue);
      return {
        x: rect.x + (rect.width - width) / 2,
        y: rect.y + (rect.height - height) / 2,
        width,
        height,
      };
    },
    [sourceSize],
  );

  useEffect(() => {
    if (!visible || !imageRect) return;
    setCropBox(createInitialCropBox(imageRect, ratio));
  }, [visible, imageRect, ratio, createInitialCropBox]);

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderGrant: () => {
          if (cropBox) dragOriginRef.current = { x: cropBox.x, y: cropBox.y };
        },
        onPanResponderMove: (_event, gesture) => {
          const origin = dragOriginRef.current;
          if (!origin || !imageRect || !cropBox) return;
          const minX = imageRect.x;
          const minY = imageRect.y;
          const maxX = imageRect.x + imageRect.width - cropBox.width;
          const maxY = imageRect.y + imageRect.height - cropBox.height;
          setCropBox((current) =>
            current
              ? {
                  ...current,
                  x: Math.max(minX, Math.min(maxX, origin.x + gesture.dx)),
                  y: Math.max(minY, Math.min(maxY, origin.y + gesture.dy)),
                }
              : current,
          );
        },
        onPanResponderRelease: () => {
          dragOriginRef.current = null;
        },
        onPanResponderTerminate: () => {
          dragOriginRef.current = null;
        },
      }),
    [cropBox, imageRect],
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
        "Crop failed",
        error?.message ||
          "The image could not be cropped. Your original image is unchanged.",
      );
    } finally {
      setProcessing(false);
    }
  }, [cropBox, imageRect, media, onApply, processing, sourceSize]);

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
              paddingHorizontal: 16,
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
            }}
          >
            <Pressable onPress={onCancel} disabled={processing} hitSlop={10}>
              <Text
                style={{ color: "#FFFFFF", fontSize: 15, fontWeight: "600" }}
              >
                Cancel
              </Text>
            </Pressable>
            <Text style={{ color: "#FFFFFF", fontSize: 16, fontWeight: "800" }}>
              Crop image
            </Text>
            <Pressable
              onPress={() => void applyCrop()}
              disabled={!cropBox || processing}
              hitSlop={10}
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
                  Apply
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
                resizeMode="stretch"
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
                  {...panResponder.panHandlers}
                  style={{
                    position: "absolute",
                    left: cropBox.x,
                    top: cropBox.y,
                    width: cropBox.width,
                    height: cropBox.height,
                    borderWidth: 2,
                    borderColor: "#FFFFFF",
                    backgroundColor: "rgba(255,255,255,0.025)",
                  }}
                >
                  <View
                    pointerEvents="none"
                    style={{
                      position: "absolute",
                      left: "33.333%",
                      top: 0,
                      bottom: 0,
                      width: 1,
                      backgroundColor: "rgba(255,255,255,0.48)",
                    }}
                  />
                  <View
                    pointerEvents="none"
                    style={{
                      position: "absolute",
                      left: "66.666%",
                      top: 0,
                      bottom: 0,
                      width: 1,
                      backgroundColor: "rgba(255,255,255,0.48)",
                    }}
                  />
                  <View
                    pointerEvents="none"
                    style={{
                      position: "absolute",
                      top: "33.333%",
                      left: 0,
                      right: 0,
                      height: 1,
                      backgroundColor: "rgba(255,255,255,0.48)",
                    }}
                  />
                  <View
                    pointerEvents="none"
                    style={{
                      position: "absolute",
                      top: "66.666%",
                      left: 0,
                      right: 0,
                      height: 1,
                      backgroundColor: "rgba(255,255,255,0.48)",
                    }}
                  />
                  {[
                    { left: -3, top: -3 },
                    { right: -3, top: -3 },
                    { left: -3, bottom: -3 },
                    { right: -3, bottom: -3 },
                  ].map((position, index) => (
                    <View
                      key={index}
                      pointerEvents="none"
                      style={[
                        {
                          position: "absolute",
                          width: 10,
                          height: 10,
                          backgroundColor: "#FFFFFF",
                          borderRadius: 2,
                        },
                        position,
                      ]}
                    />
                  ))}
                </View>
              </>
            ) : null}
          </View>

          <View style={{ paddingHorizontal: 16, paddingBottom: 14 }}>
            <Text
              style={{
                color: "rgba(255,255,255,0.72)",
                fontSize: 12,
                textAlign: "center",
                marginBottom: 12,
              }}
            >
              Drag the frame to choose what stays in the image.
            </Text>
            <View
              style={{ flexDirection: "row", justifyContent: "center", gap: 9 }}
            >
              {(["Original", "1:1", "4:3", "16:9"] as PrivateCropRatio[]).map(
                (value) => {
                  const selected = ratio === value;
                  return (
                    <Pressable
                      key={value}
                      onPress={() => setRatio(value)}
                      disabled={processing || !imageRect}
                      style={{
                        paddingHorizontal: 14,
                        paddingVertical: 9,
                        borderRadius: 18,
                        borderWidth: 1,
                        borderColor: selected
                          ? colors.primary
                          : "rgba(255,255,255,0.28)",
                        backgroundColor: selected
                          ? colors.primary
                          : "transparent",
                      }}
                    >
                      <Text
                        style={{
                          color: "#FFFFFF",
                          fontSize: 12,
                          fontWeight: "700",
                        }}
                      >
                        {value}
                      </Text>
                    </Pressable>
                  );
                },
              )}
            </View>
          </View>
        </SafeAreaView>
      </View>
    </Modal>
  );
}

function PreviewVideo({
  uri,
  startAtSeconds = 0,
  autoPlay = false,
}: {
  uri: string;
  startAtSeconds?: number;
  autoPlay?: boolean;
}) {
  const player = useVideoPlayer(uri, (instance) => {
    instance.loop = false;
  });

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
      style={styles.previewVideo}
      contentFit="contain"
      nativeControls
      surfaceType="textureView"
    />
  );
}

const PrivateSharedRoomCard = memo(function PrivateSharedRoomCard({
  room,
  colors,
  onOpen,
}: {
  room: SharedRoomSnapshot;
  colors: MessageBubbleColors;
  onOpen: (roomId: string) => void;
}) {
  return (
    <Pressable
      onPress={() => onOpen(room.id)}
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
        {room.description ? (
          <Text
            numberOfLines={2}
            style={{
              color: colors.textSecondary,
              fontSize: 11.5,
              lineHeight: 16,
            }}
          >
            {room.description}
          </Text>
        ) : null}
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            marginTop: 3,
          }}
        >
          <Text style={{ color: colors.textSecondary, fontSize: 10.5 }}>
            {Number(room.people || 0).toLocaleString()}{" "}
            {Number(room.people || 0) === 1 ? "member" : "members"}
          </Text>
          <Text
            style={{ color: colors.primary, fontSize: 11, fontWeight: "800" }}
          >
            View room
          </Text>
        </View>
      </View>
    </Pressable>
  );
});

const PrivateMediaAlbumGrid = memo(function PrivateMediaAlbumGrid({
  items,
  own,
  width,
  mediaUrls,
  previewUrls,
  downloading,
  onOpen,
  onLongPress,
  onDownload,
}: {
  items: Message[];
  own: boolean;
  width: number;
  mediaUrls: Record<string, string>;
  previewUrls: Record<string, string>;
  downloading: Record<string, boolean>;
  onOpen: (items: Message[], index: number) => void;
  onLongPress: (item: Message) => void;
  onDownload: (item: Message) => void;
}) {
  const count = items.length;
  const tileWidth = count === 2 ? (width - 3) / 2 : (width - 3) / 2;
  const tileHeight = count === 2 ? 148 : 116;
  return (
    <View style={{ width, gap: 3 }}>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 3 }}>
        {items.slice(0, 4).map((item, index) => {
          const preview = previewUrls[item.id] || null;
          const full = mediaUrls[item.id] || null;
          const imageUri =
            item.message_type === "image" ? full || preview : preview;
          const overflow = index === 3 && count > 4;
          const size =
            item.mediaSizeBytes ||
            item.meta.payload?.sizeBytes ||
            item.meta.payload?.size;
          return (
            <Pressable
              key={item.id}
              onPress={() => onOpen(items, index)}
              onLongPress={() => onLongPress(item)}
              delayLongPress={420}
              style={{
                width: tileWidth,
                height: tileHeight,
                borderRadius: 10,
                overflow: "hidden",
                backgroundColor: "#172033",
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              {imageUri ? (
                <Image
                  source={{ uri: imageUri, cache: "force-cache" }}
                  style={{ width: "100%", height: "100%" }}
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
                    name={
                      item.message_type === "video"
                        ? "videocam"
                        : "image-outline"
                    }
                    size={30}
                    color="#FFFFFF"
                  />
                </View>
              )}
              {item.message_type === "video" ? (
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
              {!full && !overflow ? (
                <Pressable
                  onPress={(event) => {
                    event.stopPropagation?.();
                    onDownload(item);
                  }}
                  style={{
                    position: "absolute",
                    top: 6,
                    right: 6,
                    borderRadius: 12,
                    paddingHorizontal: 7,
                    paddingVertical: 5,
                    backgroundColor: "rgba(15,23,42,.88)",
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 4,
                  }}
                >
                  {downloading[item.id] ? (
                    <ActivityIndicator size="small" color="#FFFFFF" />
                  ) : (
                    <Ionicons
                      name="download-outline"
                      size={11}
                      color="#FFFFFF"
                    />
                  )}
                  <Text
                    style={{
                      color: "#FFFFFF",
                      fontSize: 10,
                      fontWeight: "800",
                    }}
                  >
                    {downloading[item.id] ? "…" : formatPrivateMediaSize(size)}
                  </Text>
                </Pressable>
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
      {items[0]?.body?.trim() ? (
        <Text
          style={{
            color: own ? "#FFFFFF" : "#E5E7EB",
            fontSize: 12,
            paddingHorizontal: 3,
            paddingTop: 4,
          }}
        >
          {items[0].body.trim()}
        </Text>
      ) : null}
    </View>
  );
});

const MessageBubble = memo(function MessageBubble({
  item,
  own,
  colors,
  themePrimaryColor,
  viewOncePrimaryColor,
  timeFormat,
  mediaUrl,
  replyToViewOnce = false,
  onLongPress,
  onReply,
  onImage,
  onLocation,
  onDocument,
  onOpenPost,
  onOpenAuthor,
  onOpenRoom,
  onOpenViewOnce,
  onDownload,
  onOpenVideo,
  onRetrySend,
  onAudioPlaybackStart,
  downloadingMedia = false,
  mediaPreviewUri,
}: {
  item: Message;
  own: boolean;
  colors: MessageBubbleColors;
  themePrimaryColor: string;
  viewOncePrimaryColor: string;
  timeFormat: TimeFormatPreference;
  mediaUrl: string | null;
  replyToViewOnce?: boolean;
  onLongPress: (item: Message) => void;
  onReply: (item: Message) => void;
  onImage: (item: Message, url: string) => void;
  onLocation: (url: string, latitude?: unknown, longitude?: unknown) => void;
  onDocument: (item: Message) => void;
  onOpenPost: (postId: string, mediaIndex?: number, autoPlay?: boolean) => void;
  onOpenAuthor: (
    authorType: "person" | "organization",
    authorId: string,
  ) => void;
  onOpenRoom: (roomId: string) => void;
  onOpenViewOnce: (message: Message) => void;
  onDownload: (message: Message) => void;
  onOpenVideo: (url: string, currentTime: number, wasPlaying: boolean) => void;
  onRetrySend: (message: Message) => void;
  onAudioPlaybackStart?: () => void;
  downloadingMedia?: boolean;
  mediaPreviewUri?: string | null;
}) {
  const gestureStart = useRef({ x: 0, y: 0 });
  const replyTriggered = useRef(false);
  const body = displayBody(item);
  const [bodyExpanded, setBodyExpanded] = useState(false);
  const [bodyHasMore, setBodyHasMore] = useState(false);
  useEffect(() => {
    setBodyExpanded(false);
    setBodyHasMore(false);
  }, [item.id, body]);
  const sharedPostMessage = isSharedPostMessage(item);
  const sharedPost = sharedPostMessage ? parseSharedPostMessage(item) : null;
  const sharedRoom = isSharedRoomMessage(item)
    ? parseSharedRoomMessage(item)
    : null;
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
  // View Once cards are standalone, matching the Room Chat presentation.
  const standaloneMedia =
    !item.meta.deleted &&
    (item.view_once ||
      ["image", "audio", "video"].includes(item.message_type) ||
      sharedPostMessage);
  const emoji =
    item.message_type === "text" && !item.meta.deleted && isEmojiOnly(body);
  const reactions = item.meta.reactions || {};
  const reply = item.meta.replyToSnapshot;
  const replySourceIsViewOnce = Boolean(reply?.viewOnce || replyToViewOnce);
  const activity =
    item.message_type === "text" && item.meta.kind ? item.meta : null;

  // A deliberate rightward swipe on a message selects it as the reply target.
  const responder = useMemo(
    () => ({
      onStartShouldSetResponder: () => false,
      onMoveShouldSetResponder: (e: any) => {
        const dx = e.nativeEvent.pageX - gestureStart.current.x;
        const dy = e.nativeEvent.pageY - gestureStart.current.y;
        return dx > 16 && Math.abs(dx) > Math.abs(dy) * 1.2;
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
        if (dx > 55 && !replyTriggered.current) {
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
        {item.meta.forwarded ? (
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
              color={own ? "rgba(255,255,255,.72)" : colors.textSecondary}
            />
            <Text
              style={{
                color: own ? "rgba(255,255,255,.72)" : colors.textSecondary,
                fontSize: 10.5,
                fontStyle: "italic",
                marginLeft: 4,
              }}
            >
              Forwarded
              {item.meta.payload?.forwardedFromRoomName
                ? " from "
                : item.meta.payload?.forwardedFromName
                  ? " from "
                  : ""}
              {item.meta.payload?.forwardedFromRoomName ? (
                <Text
                  onPress={() => {
                    const roomId = String(
                      item.meta.forwardedFrom?.roomId ||
                        item.meta.payload?.forwardedFromRoomId ||
                        item.meta.payload?.forwardedFrom?.roomId ||
                        "",
                    );
                    if (roomId) onOpenRoom(roomId);
                  }}
                  style={{ textDecorationLine: "underline" }}
                >
                  {String(item.meta.payload.forwardedFromRoomName)}
                </Text>
              ) : item.meta.payload?.forwardedFromName ? (
                String(item.meta.payload.forwardedFromName)
              ) : null}
            </Text>
          </View>
        ) : null}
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
              {replySourceIsViewOnce ? "View once" : reply.body}
            </Text>
          </View>
        ) : null}

        {sharedPostMessage && sharedPost?.forwardedFrom ? (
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
              color={own ? "rgba(255,255,255,.72)" : colors.textSecondary}
            />
            <Text
              style={{
                color: own ? "rgba(255,255,255,.72)" : colors.textSecondary,
                fontSize: 10.5,
                fontStyle: "italic",
                marginLeft: 4,
              }}
            >
              Forwarded
              {sharedPost.forwardedFrom.roomName
                ? " from "
                : sharedPost.forwardedFrom.chatName
                  ? ` from ${sharedPost.forwardedFrom.chatName}`
                  : sharedPost.forwardedFrom.senderName
                    ? ` from ${sharedPost.forwardedFrom.senderName}`
                    : ""}
              {sharedPost.forwardedFrom.roomName ? (
                <Text
                  onPress={() =>
                    sharedPost.forwardedFrom?.roomId &&
                    onOpenRoom(String(sharedPost.forwardedFrom.roomId))
                  }
                  style={{ textDecorationLine: "underline" }}
                >
                  {sharedPost.forwardedFrom.roomName}
                </Text>
              ) : null}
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
        ) : item.view_once ? (
          <TouchableOpacity
            activeOpacity={0.8}
            disabled={own || Boolean(item.viewedByMe)}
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
              backgroundColor: own ? "rgba(255,255,255,.12)" : colors.surface,
              borderWidth: StyleSheet.hairlineWidth,
              borderColor: own ? "rgba(255,255,255,.22)" : colors.border,
            }}
          >
            <View
              style={{
                width: 36,
                height: 36,
                borderRadius: 18,
                alignItems: "center",
                justifyContent: "center",
                backgroundColor: own
                  ? "rgba(255,255,255,.16)"
                  : colors.disabledBackground,
              }}
            >
              <Ionicons
                name={item.viewedByMe ? "eye-off-outline" : "eye-outline"}
                size={19}
                color={own ? "#fff" : viewOncePrimaryColor}
              />
            </View>
            <View style={{ flex: 1, marginLeft: 10 }}>
              <Text
                style={{
                  color: own ? "#fff" : colors.textPrimary,
                  fontSize: 13,
                  fontWeight: "800",
                }}
              >
                {own
                  ? item.openedByRecipient
                    ? "Opened by recipient"
                    : "View once sent"
                  : item.viewedByMe
                    ? "Opened"
                    : "View once"}
              </Text>
              <Text
                style={{
                  color: own ? "rgba(255,255,255,.75)" : colors.textSecondary,
                  fontSize: 11,
                  marginTop: 2,
                }}
              >
                {own
                  ? item.openedByRecipient
                    ? "The recipient has viewed this item"
                    : "The recipient can open this once"
                  : item.viewedByMe
                    ? "You have already viewed this"
                    : "Tap to open once"}
              </Text>
            </View>
            {!own && !item.viewedByMe ? (
              <Ionicons
                name="chevron-forward"
                size={17}
                color={colors.textSecondary}
              />
            ) : null}
          </TouchableOpacity>
        ) : sharedPostMessage ? (
          sharedPost ? (
            <SharedPostPreview
              post={sharedPost}
              colors={colors}
              screenWidth={viewportWidth}
              onOpenPost={onOpenPost}
              onOpenAuthor={onOpenAuthor}
              onOpenRoom={onOpenRoom}
            />
          ) : (
            <View
              style={{
                width: Math.min(viewportWidth * 0.72, 370),
                padding: 14,
                borderRadius: 14,
                borderWidth: StyleSheet.hairlineWidth,
                borderColor: colors.border,
                backgroundColor: colors.surface,
              }}
            >
              <Text style={{ color: colors.textSecondary, fontSize: 13 }}>
                Shared post unavailable
              </Text>
            </View>
          )
        ) : sharedRoom ? (
          <PrivateSharedRoomCard
            room={sharedRoom}
            colors={colors}
            onOpen={onOpenRoom}
          />
        ) : item.message_type === "image" ? (
          <Pressable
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
              <PrivateDownloadPreview
                label="Photo"
                sizeBytes={
                  item.mediaSizeBytes ||
                  item.meta.payload?.sizeBytes ||
                  item.meta.payload?.size
                }
                colors={colors}
                own={own}
                downloading={downloadingMedia}
                icon="image-outline"
                previewUri={
                  mediaPreviewUri || item.meta.payload?.thumbnailUrl || null
                }
                onPress={() => onDownload(item)}
              />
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
          <AudioBubble
            uri={mediaUrl || ""}
            own={own}
            colors={colors}
            fallbackDuration={Number(
              item.meta.payload?.audioDurationSeconds ??
                item.meta.payload?.durationSeconds ??
                item.meta.payload?.duration ??
                0,
            )}
            onPlaybackStart={onAudioPlaybackStart}
          />
        ) : item.message_type === "video" ? (
          mediaUrl ? (
            <VideoBubble
              uri={mediaUrl}
              own={own}
              colors={colors}
              onLongPress={() => onLongPress(item)}
              onExpand={(currentTime, wasPlaying) =>
                onOpenVideo(mediaUrl, currentTime, wasPlaying)
              }
            />
          ) : (
            <PrivateDownloadPreview
              label="Video"
              sizeBytes={
                item.mediaSizeBytes ||
                item.meta.payload?.sizeBytes ||
                item.meta.payload?.size
              }
              colors={colors}
              own={own}
              downloading={downloadingMedia}
              icon="videocam-outline"
              onPress={() => onDownload(item)}
            />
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
            style={[
              styles.locationCard,
              { position: "relative", paddingRight: 100 },
            ]}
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
                  mediaUrl?.startsWith("file://") ||
                  mediaUrl?.startsWith("content://")
                    ? "folder-open-outline"
                    : "download-outline"
                }
                size={12}
                color="#FFFFFF"
              />
              <Text
                style={{ color: "#FFFFFF", fontSize: 11, fontWeight: "800" }}
              >
                {formatPrivateMediaSize(
                  item.mediaSizeBytes ||
                    activity.payload?.sizeBytes ||
                    activity.payload?.size,
                )}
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
          <View>
            <Text
              numberOfLines={bodyExpanded ? undefined : 6}
              onTextLayout={(event) => {
                if (!bodyExpanded)
                  setBodyHasMore(event.nativeEvent.lines.length >= 6);
              }}
              style={[
                styles.bodyText,
                { color: own ? "#fff" : colors.textPrimary },
              ]}
            >
              {body}
            </Text>
            {bodyHasMore ? (
              <Pressable
                onPress={() => setBodyExpanded((value) => !value)}
                hitSlop={6}
              >
                <Text
                  style={{
                    color: own ? "rgba(255,255,255,.88)" : colors.primary,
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
          {own && item.deliveryStatus === "queued" ? (
            <Text
              style={{
                color: colors.textSecondary,
                fontSize: 10.5,
                fontWeight: "600",
              }}
            >
              Waiting to send
            </Text>
          ) : own && item.deliveryStatus === "sending" ? (
            <Text
              style={{
                color: colors.textSecondary,
                fontSize: 10.5,
                fontWeight: "600",
              }}
            >
              Sending…
            </Text>
          ) : own && item.deliveryStatus !== "failed" ? (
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
      </Pressable>
      {own && !item.view_once && item.deliveryStatus === "failed" ? (
        <Pressable
          onPress={() => onRetrySend(item)}
          accessibilityRole="button"
          accessibilityLabel="Message not sent. Tap to retry."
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
          <Text style={{ color: "#DC2626", fontSize: 10.5, fontWeight: "700" }}>
            Message not sent · Tap to retry
          </Text>
        </Pressable>
      ) : null}
      {item.meta.editedAt ? (
        <Text
          style={[
            styles.editedText,
            {
              color: colors.textSecondary,
              alignSelf: own ? "flex-end" : "flex-start",
            },
          ]}
        >
          Edited
        </Text>
      ) : null}
      {reactionPills.length ? (
        <View
          style={[
            styles.reactionSummary,
            { alignSelf: own ? "flex-end" : "flex-start" },
          ]}
        >
          {reactionPills.map(([emojiValue, users]) => (
            <View
              key={emojiValue}
              style={[
                styles.reactionPill,
                {
                  backgroundColor: colors.surface,
                  borderColor: colors.border,
                },
              ]}
            >
              <Text style={styles.reactionEmoji}>{emojiValue}</Text>
              <Text
                style={[styles.reactionCount, { color: colors.textSecondary }]}
              >
                {users.length}
              </Text>
            </View>
          ))}
        </View>
      ) : null}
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
  const messagesRef = useRef<Message[]>([]);
  messagesRef.current = messages;
  const liveMessageSyncInFlightRef = useRef(false);
  const [viewOnceNext, setViewOnceNext] = useState(false);
  const [viewOncePersistent, setViewOncePersistent] = useState(false);
  const [viewOncePreview, setViewOncePreview] = useState<Message | null>(null);
  const [loading, setLoading] = useState(true);
  const [messageText, setMessageText] = useState("");
  const draftLoadedKeyRef = useRef<string | null>(null);

  useEffect(() => {
    if (!chatId || !currentUserId) return;
    const key = `1GO_PRIVATE_DRAFT:${currentUserId}:${chatId}`;
    let active = true;
    draftLoadedKeyRef.current = null;
    void (async () => {
      try {
        const localDraft = await getOfflinePreference<string | null>(
          currentUserId,
          `private_draft:${chatId}`,
          null,
        ).catch(() => null);
        const legacyDraft =
          localDraft === null ? await AsyncStorage.getItem(key) : null;
        if (!active) return;
        setMessageText(localDraft ?? legacyDraft ?? "");
        draftLoadedKeyRef.current = key;
        if (localDraft === null && legacyDraft) {
          void setOfflinePreference(
            currentUserId,
            `private_draft:${chatId}`,
            legacyDraft,
          ).catch(() => undefined);
        }
      } catch (error) {
        console.warn("[1Go] Could not restore private-chat draft:", error);
        if (active) draftLoadedKeyRef.current = key;
      }
    })();
    return () => {
      active = false;
    };
  }, [chatId, currentUserId]);

  useEffect(() => {
    if (!chatId || !currentUserId) return;
    const key = `1GO_PRIVATE_DRAFT:${currentUserId}:${chatId}`;
    if (draftLoadedKeyRef.current !== key) return;
    const value = messageText;
    if (value.trim()) {
      void Promise.all([
        AsyncStorage.setItem(key, value),
        setOfflinePreference(currentUserId, `private_draft:${chatId}`, value),
      ]).catch((error) =>
        console.warn("[1Go] Could not save private-chat draft:", error),
      );
    } else {
      void Promise.all([
        AsyncStorage.removeItem(key),
        setOfflinePreference(currentUserId, `private_draft:${chatId}`, ""),
      ]).catch(() => undefined);
    }
  }, [chatId, currentUserId, messageText]);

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
  const [mediaAlbumViewer, setMediaAlbumViewer] = useState<{
    items: Message[];
    index: number;
  } | null>(null);
  const [mediaAlbumIndex, setMediaAlbumIndex] = useState(0);
  const mediaAlbumScrollRef = useRef<ScrollView | null>(null);
  const [videoPreview, setVideoPreview] = useState<{
    uri: string;
    currentTime: number;
    autoPlay: boolean;
  } | null>(null);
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
  const keyboardVisibleRef = useRef(false);
  const pendingAttachmentOpenRef = useRef(false);
  const attachmentSheetOpenTimerRef = useRef<ReturnType<
    typeof setTimeout
  > | null>(null);
  useEffect(() => {
    const showSubscription = Keyboard.addListener("keyboardDidShow", () => {
      keyboardVisibleRef.current = true;
    });
    const hideSubscription = Keyboard.addListener("keyboardDidHide", () => {
      keyboardVisibleRef.current = false;
      if (pendingAttachmentOpenRef.current) {
        pendingAttachmentOpenRef.current = false;
        if (attachmentSheetOpenTimerRef.current) {
          clearTimeout(attachmentSheetOpenTimerRef.current);
          attachmentSheetOpenTimerRef.current = null;
        }
        requestAnimationFrame(() => {
          requestAnimationFrame(() => setAttachmentVisible(true));
        });
      }
    });
    return () => {
      showSubscription.remove();
      hideSubscription.remove();
      pendingAttachmentOpenRef.current = false;
      if (attachmentSheetOpenTimerRef.current) {
        clearTimeout(attachmentSheetOpenTimerRef.current);
        attachmentSheetOpenTimerRef.current = null;
      }
    };
  }, []);
  const openAttachmentSheet = useCallback(() => {
    if (!keyboardVisibleRef.current) {
      setAttachmentVisible(true);
      return;
    }
    pendingAttachmentOpenRef.current = true;
    Keyboard.dismiss();
    if (attachmentSheetOpenTimerRef.current) {
      clearTimeout(attachmentSheetOpenTimerRef.current);
    }
    // Fallback for Android versions that do not dispatch keyboardDidHide.
    attachmentSheetOpenTimerRef.current = setTimeout(
      () => {
        attachmentSheetOpenTimerRef.current = null;
        if (pendingAttachmentOpenRef.current) {
          pendingAttachmentOpenRef.current = false;
          setAttachmentVisible(true);
        }
      },
      Platform.OS === "android" ? 900 : 500,
    );
  }, []);
  const toggleViewOnceMode = useCallback(() => {
    setViewOnceNext((current) => {
      const next = !current;
      if (!next) setViewOncePersistent(false);
      return next;
    });
  }, []);
  const askToKeepViewOnceEnabled = useCallback(() => {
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
  const consumeViewOnceMode = useCallback(() => {
    if (!viewOncePersistent) setViewOnceNext(false);
  }, [viewOncePersistent]);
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
  const [mediaPreviewUrls, setMediaPreviewUrls] = useState<
    Record<string, string>
  >({});
  const [mediaDownloading, setMediaDownloading] = useState<
    Record<string, boolean>
  >({});
  const [unreadMessageId, setUnreadMessageId] = useState<string | null>(null);
  const initialScrollDoneRef = useRef(false);
  const [pendingMedia, setPendingMedia] = useState<PendingMedia[] | null>(null);
  const [cropTargetIndex, setCropTargetIndex] = useState<number | null>(null);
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
  const [chatWallpaperStoragePath, setChatWallpaperStoragePath] = useState<
    string | null
  >(null);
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
  const offlineCacheSignaturesRef = useRef<Map<string, string>>(new Map());
  const restoredChatScrollOffsetRef = useRef<number | null>(null);
  const chatScrollRestoreAppliedRef = useRef(false);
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
    if (!chatId || !currentUserId || !messages.length) return;
    const key = `${PRIVATE_CHAT_CACHE_PREFIX}${currentUserId}:${chatId}`;
    void AsyncStorage.setItem(
      key,
      JSON.stringify({
        chat,
        otherPerson,
        otherAvatarUrl,
        messages: messages
          .filter((message) => !message.view_once)
          .slice(-MAX_MESSAGES),
        savedAt: Date.now(),
      }),
    ).catch((error) =>
      console.warn("[1Go] Private chat snapshot write failed:", error),
    );
  }, [chatId, currentUserId, chat, otherPerson, otherAvatarUrl, messages]);

  // SQLite is the durable primary cache. AsyncStorage remains as a migration
  // fallback for snapshots created by earlier 1Go versions.
  useEffect(() => {
    if (!chatId || !currentUserId) return;
    let active = true;
    const namespace = `private_messages:${chatId}`;
    void (async () => {
      try {
        await cacheRecord(
          currentUserId,
          `private_chat_meta:${chatId}`,
          "meta",
          {
            chat,
            otherPerson,
            otherAvatarUrl,
          },
        );
        for (const message of messages.slice(-MAX_MESSAGES)) {
          if (!active || message.view_once) continue;
          const signature = JSON.stringify(message);
          const signatureKey = `${namespace}:${message.id}`;
          if (offlineCacheSignaturesRef.current.get(signatureKey) === signature)
            continue;
          await cacheRecord(currentUserId, namespace, message.id, message, {
            serverUpdatedAt: message.created_at,
            syncState: message.optimistic ? "pending" : "synced",
          });
          offlineCacheSignaturesRef.current.set(signatureKey, signature);
        }
      } catch (error) {
        console.warn("[1Go Offline] Private chat cache write skipped:", error);
      }
    })();
    return () => {
      active = false;
    };
  }, [chatId, currentUserId, chat, otherPerson, otherAvatarUrl, messages]);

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
      updateMessagesAndCache((current: Message[]) => {
        const map = new Map<string, Message>(
          current.map((item: Message): [string, Message] => [item.id, item]),
        );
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

  const previewAttemptedRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    let active = true;
    const pending = messages.filter(
      (message) =>
        message.message_type === "image" &&
        !message.view_once &&
        !mediaUrls[message.id] &&
        Boolean(message.media_url) &&
        !previewAttemptedRef.current.has(message.id),
    );
    pending.forEach((message) => previewAttemptedRef.current.add(message.id));
    const authenticatedUserId = currentUserRef.current;
    if (!pending.length || !chatId || !authenticatedUserId) {
      return () => {
        active = false;
      };
    }
    void (async () => {
      const cacheKey = `${PRIVATE_PREVIEW_CACHE_PREFIX}${authenticatedUserId}:${chatId}`;
      let stored: Record<string, string> = {};
      try {
        const rawCache = await AsyncStorage.getItem(cacheKey);
        stored = rawCache
          ? (JSON.parse(rawCache) as Record<string, string>)
          : {};
      } catch {
        stored = {};
      }
      const updates: Record<string, string> = {};
      for (const message of pending) {
        try {
          const existingPreview = stored[message.id];
          if (existingPreview) {
            const existingInfo = await FileSystem.getInfoAsync(existingPreview);
            if (existingInfo.exists) {
              updates[message.id] = existingPreview;
              continue;
            }
            delete stored[message.id];
          }
          const objectPath = storagePathFromValue(
            String(message.media_url || ""),
            STORAGE_BUCKET,
          );
          if (!objectPath || /^https?:\/\//i.test(objectPath)) continue;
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
          if (error || !data?.signedUrl) continue;
          if (FileSystem.documentDirectory) {
            const folder = `${FileSystem.documentDirectory}1go-chat-thumbnails/private/${chatId}/`;
            await FileSystem.makeDirectoryAsync(folder, {
              intermediates: true,
            });
            const destination = `${folder}${message.id}.jpg`;
            const oldInfo = await FileSystem.getInfoAsync(destination);
            if (!oldInfo.exists)
              await FileSystem.downloadAsync(data.signedUrl, destination);
            const localInfo = await FileSystem.getInfoAsync(destination);
            if (localInfo.exists) {
              stored[message.id] = destination;
              updates[message.id] = destination;
              continue;
            }
          }
          // Fallback for platforms without persistent document storage.
          updates[message.id] = data.signedUrl;
        } catch {
          // Preview transforms are optional; the download card remains usable.
        }
      }
      try {
        await AsyncStorage.setItem(cacheKey, JSON.stringify(stored));
      } catch {
        // Local previews still display for this session if index persistence fails.
      }
      if (active && Object.keys(updates).length) {
        setMediaPreviewUrls((current) => ({ ...current, ...updates }));
      }
    })();
    return () => {
      active = false;
    };
  }, [messages, mediaUrls, chatId]);

  const hydrateMedia = useCallback(
    async (items: Message[]) => {
      if (!currentUserRef.current || !chatId || !items.length) return;
      try {
        const userId = currentUserRef.current;
        const durableRestored: Record<string, string> = {};
        await Promise.all(
          items
            .filter((item) => !item.view_once)
            .map(async (item) => {
              try {
                const stored = await getStoredMedia(
                  userId,
                  `private:${chatId}:${item.id}`,
                );
                if (stored) durableRestored[item.id] = stored.localUri;
              } catch {
                // SQLite may not yet be available in Expo Go or before the native rebuild.
              }
            }),
        );
        if (Object.keys(durableRestored).length) {
          setMediaUrls((current) => ({ ...current, ...durableRestored }));
        }
        const key = `${PRIVATE_MEDIA_CACHE_PREFIX}${userId}:${chatId}`;
        const raw = await AsyncStorage.getItem(key);
        const stored = raw ? (JSON.parse(raw) as Record<string, string>) : {};
        const restored: Record<string, string> = {};
        await Promise.all(
          Object.entries(stored).map(async ([messageId, uri]) => {
            if (!items.some((item: Message) => item.id === messageId)) return;
            const info = await FileSystem.getInfoAsync(uri);
            if (info.exists) restored[messageId] = uri;
          }),
        );
        if (Object.keys(restored).length)
          setMediaUrls((current) => ({ ...current, ...restored }));
      } catch (error) {
        console.warn(
          "[1Go] Private downloaded-media cache restore failed:",
          error,
        );
      }
    },
    [chatId],
  );

  const cachePrivateVoiceNoteOffline = useCallback(
    async (item: Message) => {
      const userId = currentUserRef.current;
      if (!userId || !chatId || item.view_once || !item.media_url) return;
      try {
        const existing = await getStoredMedia(
          userId,
          `private:${chatId}:${item.id}`,
        );
        if (existing) {
          setMediaUrls((current) => ({
            ...current,
            [item.id]: existing.localUri,
          }));
          return;
        }
        const uri =
          mediaUrls[item.id] ||
          (await signMedia(item.media_url, SIGNED_URL_SECONDS));
        if (!uri) return;
        const stored = await persistMediaForOffline(userId, {
          mediaKey: `private:${chatId}:${item.id}`,
          uri,
          mimeType: String(item.meta?.payload?.mimeType || "audio/mp4"),
          pinned: false,
        });
        setMediaUrls((current) => ({ ...current, [item.id]: stored.localUri }));
      } catch (error) {
        console.warn(
          "[1Go Offline] Private voice note could not be cached:",
          error,
        );
      }
    },
    [chatId, mediaUrls],
  );

  const audioUrlAttemptedRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    let active = true;
    const pendingAudio = messages.filter(
      (message) =>
        message.message_type === "audio" &&
        !message.view_once &&
        Boolean(message.media_url) &&
        !mediaUrls[message.id] &&
        !audioUrlAttemptedRef.current.has(message.id),
    );
    pendingAudio.forEach((message) =>
      audioUrlAttemptedRef.current.add(message.id),
    );
    if (!pendingAudio.length || !chatId || !currentUserRef.current) {
      return () => {
        active = false;
      };
    }
    void (async () => {
      const resolved: Record<string, string> = {};
      await Promise.all(
        pendingAudio.map(async (message) => {
          try {
            const url = await signMedia(message.media_url, SIGNED_URL_SECONDS);
            if (url) resolved[message.id] = url;
          } catch (error) {
            console.warn(
              "[1Go] Could not prepare voice message playback:",
              error,
            );
          }
        }),
      );
      if (active && Object.keys(resolved).length) {
        setMediaUrls((current) => {
          const next = { ...current };
          for (const [messageId, url] of Object.entries(resolved)) {
            if (!next[messageId]) next[messageId] = url;
          }
          return next;
        });
      }
    })();
    return () => {
      active = false;
    };
  }, [messages, mediaUrls, chatId]);

  const openViewOnce = useCallback(
    async (message: Message) => {
      if (
        !message.view_once ||
        message.viewedByMe ||
        !currentUserId ||
        message.sender_id === currentUserId
      )
        return;
      try {
        let resolvedMediaUrl: string | null = null;
        if (
          ["image", "video", "audio"].includes(message.message_type) ||
          message.meta.kind === "document"
        ) {
          resolvedMediaUrl = await signMedia(message.media_url, 5 * 60);
          if (!resolvedMediaUrl)
            throw new Error(
              "The attachment is not ready to open. Please try again.",
            );
        }
        const { error } = await (supabase as any)
          .from("private_message_view_once_opens")
          .upsert(
            { message_id: message.id, viewer_id: currentUserId },
            { onConflict: "message_id,viewer_id", ignoreDuplicates: true },
          );
        if (error) throw error;
        if (resolvedMediaUrl)
          setMediaUrls((current) => ({
            ...current,
            [message.id]: resolvedMediaUrl!,
          }));
        const openedMessage = { ...message, viewedByMe: true };
        updateMessagesAndCache((current) =>
          current.map((item: Message) =>
            item.id === message.id ? openedMessage : item,
          ),
        );
        setViewOncePreview(openedMessage);
      } catch (error: any) {
        showNotice(
          "Unable to open",
          error?.message || "This one-time message could not be opened.",
          "danger",
        );
      }
    },
    [currentUserId, showNotice, updateMessagesAndCache],
  );

  const loadChat = useCallback(
    async (background = false) => {
      if (!chatId) return;
      initialMessagesLoadedRef.current = false;
      initialScrollDoneRef.current = false;
      chatScrollRestoreAppliedRef.current = false;
      messageEventsDuringLoadRef.current.clear();
      const cached = cache.get(chatId);
      let hasLocalChatData = Boolean(cached);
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

        let persistedMessages: Message[] = [];
        const messageNamespace = `private_messages:${chatId}`;
        try {
          const [sqliteMessages, sqliteMeta, savedPosition] = await Promise.all(
            [
              getCachedRecords<Message>(
                authenticatedUserId,
                messageNamespace,
                MAX_MESSAGES,
              ),
              getCachedRecord<{
                chat?: Chat;
                otherPerson?: Profile;
                otherAvatarUrl?: string | null;
              }>(authenticatedUserId, `private_chat_meta:${chatId}`, "meta"),
              getFeedPosition(authenticatedUserId, `private_chat:${chatId}`),
            ],
          );
          persistedMessages = sqliteMessages
            .map((entry) => entry.data)
            .filter((item) => item && !item.view_once)
            .sort((a, b) => a.created_at.localeCompare(b.created_at));
          if (sqliteMeta?.data.chat) setChat(sqliteMeta.data.chat);
          if (sqliteMeta?.data.otherPerson)
            setOtherPerson(sqliteMeta.data.otherPerson);
          if (sqliteMeta?.data.otherAvatarUrl)
            setOtherAvatarUrl(sqliteMeta.data.otherAvatarUrl);
          if (savedPosition)
            restoredChatScrollOffsetRef.current = savedPosition.offsetY;
          if (persistedMessages.length || sqliteMeta) {
            hasLocalChatData = true;
            updateMessagesAndCache(() => persistedMessages);
            void hydrateMedia(persistedMessages);
            setLoading(false);
          }
        } catch (sqliteCacheError) {
          console.warn(
            "[1Go Offline] SQLite private chat restore unavailable:",
            sqliteCacheError,
          );
        }
        try {
          const snapshotRaw = await AsyncStorage.getItem(
            `${PRIVATE_CHAT_CACHE_PREFIX}${authenticatedUserId}:${chatId}`,
          );
          const snapshot = snapshotRaw ? JSON.parse(snapshotRaw) : null;
          if (snapshot && Array.isArray(snapshot.messages)) {
            const merged = new Map<string, Message>(
              persistedMessages.map((item) => [item.id, item]),
            );
            for (const item of snapshot.messages as Message[]) {
              if (item && !item.view_once && !merged.has(item.id))
                merged.set(item.id, item);
            }
            persistedMessages = [...merged.values()]
              .sort((a, b) => a.created_at.localeCompare(b.created_at))
              .slice(-MAX_MESSAGES);
            if (snapshot.chat) setChat(snapshot.chat as Chat);
            if (snapshot.otherPerson)
              setOtherPerson(snapshot.otherPerson as Profile);
            if (snapshot.otherAvatarUrl)
              setOtherAvatarUrl(snapshot.otherAvatarUrl);
            hasLocalChatData = true;
            updateMessagesAndCache(() => persistedMessages);
            void hydrateMedia(persistedMessages);
            setLoading(false);
            for (const item of persistedMessages) {
              if (!item.view_once) {
                void cacheRecord(
                  authenticatedUserId,
                  messageNamespace,
                  item.id,
                  item,
                  {
                    serverUpdatedAt: item.created_at,
                    syncState: item.optimistic ? "pending" : "synced",
                  },
                ).catch(() => undefined);
              }
            }
          }
        } catch (cacheError) {
          console.warn(
            "[1Go] Private chat snapshot restore failed:",
            cacheError,
          );
        }
        const networkState = await getOfflineNetworkState();
        if (!networkState.isOnline) {
          if (hasLocalChatData || persistedMessages.length) {
            setLoading(false);
            return;
          }
          throw new Error(
            "This conversation has not been saved on this device yet. Connect to the internet to load it for offline use.",
          );
        }
        const checkpoint = await getSyncCheckpoint(
          authenticatedUserId,
          messageNamespace,
        ).catch(() => null);
        const lastSyncedCachedAt = [...persistedMessages]
          .reverse()
          .find((item) => !item.optimistic)?.created_at;
        const latestCachedAt = checkpoint?.cursor || lastSyncedCachedAt;
        let messageQuery: any = supabase
          .from("private_messages")
          .select(
            "id, chat_id, sender_id, message_type, message_body, media_url, created_at, read_at, delivered_at, view_once",
          )
          .eq("chat_id", chatId);
        if (latestCachedAt)
          messageQuery = messageQuery.gte("created_at", latestCachedAt);
        messageQuery = messageQuery
          .order("created_at", { ascending: true })
          .limit(MAX_MESSAGES);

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
          messageQuery,
        ]);

        if (chatError) throw chatError;
        if (memberError) throw memberError;
        if (messageError) throw messageError;

        const chatValue = chatData as Chat;
        const oneTimeMessageIds = (messageRows ?? [])
          .filter((row: any) => Boolean(row.view_once))
          .map((row: any) => String(row.id || ""))
          .filter(Boolean);
        let openedOneTimeIds = new Set<string>();
        let openedByRecipientIds = new Set<string>();
        if (oneTimeMessageIds.length) {
          const { data: openedRows, error: openedError } = await (
            supabase as any
          )
            .from("private_message_view_once_opens")
            .select("message_id,viewer_id")
            .in("message_id", oneTimeMessageIds);
          if (openedError)
            console.warn(
              "[1Go] View-once history could not be loaded:",
              openedError.message,
            );
          else {
            openedOneTimeIds = new Set(
              (openedRows || [])
                .filter(
                  (row: any) => String(row.viewer_id) === authenticatedUserId,
                )
                .map((row: any) => String(row.message_id)),
            );
            openedByRecipientIds = new Set(
              (openedRows || [])
                .filter((row: any) => {
                  const source = (messageRows ?? []).find(
                    (message: any) =>
                      String(message.id) === String(row.message_id),
                  );
                  return (
                    source && String(row.viewer_id) !== String(source.sender_id)
                  );
                })
                .map((row: any) => String(row.message_id)),
            );
          }
        }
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

        const normalizedNew: Message[] = (messageRows ?? [])
          .map((row: any) => {
            const sender =
              memberProfiles.find((profile) => profile.id === row.sender_id) ??
              null;
            return {
              ...normalizeMessage(row, sender),
              viewedByMe: openedOneTimeIds.has(String(row.id)),
              openedByRecipient: openedByRecipientIds.has(String(row.id)),
            };
          })
          .filter((item: Message) => !hiddenForMeRef.current.has(item.id));
        const normalized: Message[] = [
          ...persistedMessages,
          ...normalizedNew,
        ].filter((item: Message) => !hiddenForMeRef.current.has(item.id));

        const mergedById = new Map<string, Message>(
          normalized.map((item: Message): [string, Message] => [item.id, item]),
        );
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
          .filter((item: Message) => !hiddenForMeRef.current.has(item.id))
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
        void cacheRecord(
          authenticatedUserId,
          `private_chat_meta:${chatId}`,
          "meta",
          {
            chat: chatValue,
            otherPerson: other,
            otherAvatarUrl: resolvedOtherAvatar,
          },
        ).catch(() => undefined);
        const latestServerMessageAt = (messageRows || []).reduce(
          (latest: string | null, row: any) => {
            const value =
              typeof row.created_at === "string" ? row.created_at : null;
            return value && (!latest || value > latest) ? value : latest;
          },
          checkpoint?.cursor || null,
        );
        if (latestServerMessageAt) {
          void saveSyncCheckpoint(
            authenticatedUserId,
            messageNamespace,
            latestServerMessageAt,
          ).catch(() => undefined);
        }
        setLoading(false);
        void (async () => {
          if (!other) return;
          const signed = await resolveProfileImage(profileAvatar(other));
          if (signed) setOtherAvatarUrl(signed);
        })();
        void hydrateMedia(visibleMessages);
        void (async () => {
          try {
            const messageIds = visibleMessages.map((item: Message) => item.id);
            if (!messageIds.length) return;
            const { data: reactionRows } = await (supabase as any)
              .from("private_message_reactions")
              .select("message_id, user_id, emoji")
              .eq("chat_id", chatId)
              .in("message_id", messageIds);
            const reactionMap: ReactionMap = {};
            // Normalize any legacy duplicate reactions to one emoji per user/message.
            const oneReactionPerUser = new Map<string, ReactionRow>();
            for (const row of (reactionRows || []) as ReactionRow[]) {
              oneReactionPerUser.set(`${row.message_id}:${row.user_id}`, row);
            }
            for (const row of oneReactionPerUser.values()) {
              reactionMap[row.message_id] ||= {};
              reactionMap[row.message_id][row.emoji] ||= [];
              reactionMap[row.message_id][row.emoji].push(row.user_id);
            }
            setMessageReactions(reactionMap);
            // The database is the source of truth. Replace cached reaction metadata
            // instead of merging it, otherwise old emoji can remain visible after a
            // reaction has been changed or removed.
            updateMessagesAndCache((current) =>
              current.map((item: Message) => ({
                ...item,
                meta: {
                  ...item.meta,
                  reactions: reactionMap[item.id] || {},
                },
              })),
            );
          } catch {
            // Reaction history is secondary data; the chat stays usable if unavailable.
          }
        })();

        const unreadIds = visibleMessages
          .filter(
            (item: Message) =>
              item.sender_id !== authenticatedUserId && !item.read_at,
          )
          .map((item: Message) => item.id);
        setUnreadMessageId(unreadIds[0] || null);
        initialScrollDoneRef.current = false;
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
              updateMessagesAndCache((current: Message[]) =>
                current.map((item: Message) =>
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
        if (!hasLocalChatData)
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
    if (!chatId) return;
    return subscribeToOfflineNetwork((state) => {
      if (!state.isOnline) return;
      const activeUserId = currentUserRef.current;
      if (!activeUserId) {
        void loadChat(true);
        return;
      }
      void runOfflineSyncCycle(activeUserId)
        .catch((syncError) =>
          console.warn(
            "[1Go Offline] Private chat outbox retry deferred:",
            syncError,
          ),
        )
        .finally(() => {
          void loadChat(true);
        });
    });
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
        setChatWallpaperStoragePath(data.wallpaper_url || null);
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

  const reconcileLiveMessages = useCallback(
    async (specificMessageId?: string) => {
      const userId = currentUserRef.current;
      if (
        !chatId ||
        !userId ||
        !chatScreenFocusedRef.current ||
        !initialMessagesLoadedRef.current ||
        liveMessageSyncInFlightRef.current
      ) {
        return;
      }

      const networkState = await getOfflineNetworkState().catch(() => ({
        isOnline: false,
      }));
      if (!networkState.isOnline) return;

      liveMessageSyncInFlightRef.current = true;
      try {
        const localMessages = messagesRef.current;
        const newestServerCreatedAt = localMessages
          .filter(
            (message) =>
              !message.optimistic && !message.id.startsWith("optimistic-"),
          )
          .reduce<string | null>((latest, message) => {
            const createdAt = message.created_at;
            return createdAt && (!latest || createdAt > latest)
              ? createdAt
              : latest;
          }, null);

        let incomingQuery: any = (supabase as any)
          .from("private_messages")
          .select(
            "id, chat_id, sender_id, message_type, message_body, media_url, created_at, delivered_at, read_at, view_once",
          )
          .eq("chat_id", chatId);

        if (specificMessageId) {
          incomingQuery = incomingQuery.eq("id", specificMessageId);
        } else if (newestServerCreatedAt) {
          // Include the latest known timestamp so rows with identical
          // created_at values are not skipped. IDs are merged below.
          incomingQuery = incomingQuery.gte(
            "created_at",
            newestServerCreatedAt,
          );
        }

        incomingQuery = specificMessageId
          ? incomingQuery.limit(1)
          : incomingQuery
              .order("created_at", {
                ascending: Boolean(newestServerCreatedAt),
              })
              .limit(newestServerCreatedAt ? 100 : MAX_MESSAGES);

        const ownMessageIds = localMessages
          .filter(
            (message) =>
              !message.optimistic &&
              !message.id.startsWith("optimistic-") &&
              message.sender_id === userId,
          )
          .slice(-MAX_MESSAGES)
          .map((message) => message.id);

        const reactionMessageIds = localMessages
          .filter((message) => !message.id.startsWith("optimistic-"))
          .slice(-MAX_MESSAGES)
          .map((message) => message.id);

        const [incomingResult, receiptResult, unreadResult, reactionResult] =
          await Promise.all([
            incomingQuery,
            ownMessageIds.length
              ? (supabase as any)
                  .from("private_messages")
                  .select("id, delivered_at, read_at")
                  .eq("chat_id", chatId)
                  .in("id", ownMessageIds)
              : Promise.resolve({ data: [], error: null }),
            (supabase as any)
              .from("private_messages")
              .select(
                "id, chat_id, sender_id, message_type, message_body, media_url, created_at, delivered_at, read_at, view_once",
              )
              .eq("chat_id", chatId)
              .neq("sender_id", userId)
              .is("read_at", null)
              .order("created_at", { ascending: true })
              .limit(100),
            reactionMessageIds.length
              ? (supabase as any)
                  .from("private_message_reactions")
                  .select("message_id, user_id, emoji")
                  .eq("chat_id", chatId)
                  .in("message_id", reactionMessageIds)
              : Promise.resolve({ data: [], error: null }),
          ]);

        if (incomingResult.error) throw incomingResult.error;
        if (receiptResult.error) throw receiptResult.error;
        if (unreadResult.error) throw unreadResult.error;

        const serverRowsById = new Map<string, any>();
        for (const row of [
          ...(incomingResult.data || []),
          ...(unreadResult.data || []),
        ]) {
          if (row?.id) serverRowsById.set(String(row.id), row);
        }
        const serverRows = [...serverRowsById.values()] as any[];
        const receiptRows = (receiptResult.data || []) as Array<{
          id: string;
          delivered_at: string | null;
          read_at: string | null;
        }>;
        // Poll reactions alongside message/read receipts as a fallback for
        // devices or sessions where Postgres Changes delivery is delayed.
        if (!reactionResult.error) {
          const reactionMap: ReactionMap = {};
          const oneReactionPerUser = new Map<string, ReactionRow>();
          for (const row of (reactionResult.data || []) as ReactionRow[]) {
            oneReactionPerUser.set(`${row.message_id}:${row.user_id}`, row);
          }
          for (const row of oneReactionPerUser.values()) {
            reactionMap[row.message_id] ||= {};
            reactionMap[row.message_id][row.emoji] ||= [];
            if (!reactionMap[row.message_id][row.emoji].includes(row.user_id)) {
              reactionMap[row.message_id][row.emoji].push(row.user_id);
            }
          }
          for (const messageReactionMap of Object.values(reactionMap)) {
            for (const users of Object.values(messageReactionMap)) users.sort();
          }
          const reactionsChanged = localMessages.some(
            (message) =>
              JSON.stringify(message.meta.reactions || {}) !==
              JSON.stringify(reactionMap[message.id] || {}),
          );
          if (reactionsChanged) {
            setMessageReactions(reactionMap);
            updateMessagesAndCache((current) =>
              current.map((item) => ({
                ...item,
                meta: {
                  ...item.meta,
                  reactions: reactionMap[item.id] || {},
                },
              })),
            );
          }
        }
        const newMediaMessages: Message[] = [];
        const newlyAddedMessages: Message[] = [];
        const unreadIncomingIds = serverRows
          .filter(
            (row) =>
              row.sender_id !== userId &&
              !row.read_at &&
              !hiddenForMeRef.current.has(String(row.id)),
          )
          .map((row) => String(row.id));

        updateMessagesAndCache((current) => {
          const byId = new Map<string, Message>(
            current.map((message) => [message.id, message]),
          );
          let changed = false;

          for (const row of serverRows) {
            const id = String(row?.id || "");
            if (!id || hiddenForMeRef.current.has(id)) continue;

            const normalized = normalizeMessage(
              row,
              row.sender_id === userId ? currentProfile : otherPerson,
            );
            const previous = byId.get(id);
            if (!previous) {
              byId.set(id, normalized);
              newlyAddedMessages.push(normalized);
              if (
                normalized.message_type === "image" ||
                normalized.message_type === "video" ||
                normalized.message_type === "audio" ||
                normalized.meta.kind === "document"
              ) {
                newMediaMessages.push(normalized);
              }
              changed = true;
              continue;
            }

            const merged: Message = {
              ...previous,
              ...normalized,
              sender: normalized.sender ?? previous.sender,
              meta: {
                ...normalized.meta,
                ...(previous.meta.reactions
                  ? { reactions: previous.meta.reactions }
                  : {}),
              },
              viewedByMe: previous.viewedByMe || normalized.viewedByMe,
              openedByRecipient:
                previous.openedByRecipient || normalized.openedByRecipient,
              optimistic: false,
              deliveryStatus: undefined,
              deliveryError: null,
            };
            if (
              previous.rawBody !== merged.rawBody ||
              previous.media_url !== merged.media_url ||
              previous.created_at !== merged.created_at ||
              previous.delivered_at !== merged.delivered_at ||
              previous.read_at !== merged.read_at ||
              previous.optimistic ||
              previous.deliveryStatus !== undefined ||
              previous.deliveryError !== null
            ) {
              byId.set(id, merged);
              changed = true;
              if (
                previous.media_url !== merged.media_url &&
                (merged.message_type === "image" ||
                  merged.message_type === "video" ||
                  merged.message_type === "audio" ||
                  merged.meta.kind === "document")
              ) {
                newMediaMessages.push(merged);
              }
            }
          }

          for (const receipt of receiptRows) {
            const previous = byId.get(receipt.id);
            if (!previous) continue;
            const deliveredAt = receipt.delivered_at || previous.delivered_at;
            const readAt = receipt.read_at || previous.read_at;
            if (
              deliveredAt !== previous.delivered_at ||
              readAt !== previous.read_at
            ) {
              byId.set(receipt.id, {
                ...previous,
                delivered_at: deliveredAt,
                read_at: readAt,
              });
              changed = true;
            }
          }

          if (!changed) return current;
          return [...byId.values()]
            .sort(
              (a, b) =>
                new Date(a.created_at).getTime() -
                new Date(b.created_at).getTime(),
            )
            .slice(-MAX_MESSAGES);
        });

        if (newMediaMessages.length) void hydrateMedia(newMediaMessages);

        // If a message arrived while this screen remained open, mark it read
        // without waiting for the user to leave and reopen the conversation.
        if (unreadIncomingIds.length && chatScreenFocusedRef.current) {
          const { error: markReadError } = await (supabase as any).rpc(
            "mark_private_messages_read",
            { p_chat_id: chatId },
          );
          if (markReadError) throw markReadError;

          const readAt = new Date().toISOString();
          updateMessagesAndCache((current) =>
            current.map((message) =>
              unreadIncomingIds.includes(message.id)
                ? {
                    ...message,
                    delivered_at: message.delivered_at || readAt,
                    read_at: message.read_at || readAt,
                  }
                : message,
            ),
          );
          publishPrivateReadReceipt(unreadIncomingIds, readAt);
        }

        if (newlyAddedMessages.length) {
          requestAnimationFrame(() =>
            listRef.current?.scrollToEnd({ animated: true }),
          );
        }
      } finally {
        liveMessageSyncInFlightRef.current = false;
      }
    },
    [
      chatId,
      currentProfile,
      hydrateMedia,
      otherPerson,
      publishPrivateReadReceipt,
      updateMessagesAndCache,
    ],
  );

  useEffect(() => {
    if (!chatId) return;

    // Supabase normally reconnects its WebSocket automatically. However, a
    // channel can remain in CHANNEL_ERROR after a transport failure. Rebuild
    // the chat channel in that case, and reconcile missed rows after it joins.
    let cancelled = false;
    let channel: any = null;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    let stableConnectionTimer: ReturnType<typeof setTimeout> | null = null;
    let retryAttempt = 0;
    let isConnected = false;
    let hasConnectedBefore = false;
    let wasOffline = false;

    let connectChannel: () => void = () => undefined;

    const clearRetryTimer = () => {
      if (retryTimer) {
        clearTimeout(retryTimer);
        retryTimer = null;
      }
    };

    const replaceChannel = (reason: string, immediate = false) => {
      if (cancelled) return;

      const previousChannel = channel;
      channel = null;
      isConnected = false;
      if (previousChannel) {
        if (channelRef.current === previousChannel) channelRef.current = null;
        void supabase
          .removeChannel(previousChannel)
          .catch((removeError: unknown) => {
            console.warn(
              "[1Go] Could not remove failed private chat channel:",
              removeError,
            );
          });
      }

      clearRetryTimer();
      const delay = immediate
        ? 250
        : Math.min(1000 * 2 ** Math.min(retryAttempt, 5), 30000);
      retryAttempt = Math.min(retryAttempt + 1, 6);
      console.warn(
        `[1Go] Private chat realtime reconnect scheduled (${reason}) in ${delay}ms: ${chatId}`,
      );
      retryTimer = setTimeout(() => {
        retryTimer = null;
        if (!cancelled) connectChannel();
      }, delay);
    };

    connectChannel = () => {
      if (cancelled || channel) return;

      const nextChannel = supabase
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
          "broadcast",
          { event: "private_message_created" },
          ({ payload }: { payload?: any }) => {
            const messageId =
              typeof payload?.message_id === "string"
                ? payload.message_id
                : null;
            const senderId = payload?.sender_id;
            if (
              !messageId ||
              senderId === currentUserRef.current ||
              (senderId && otherPerson?.id && senderId !== otherPerson.id)
            ) {
              return;
            }
            void reconcileLiveMessages(messageId).catch((syncError: unknown) =>
              console.warn(
                "[1Go] Private message broadcast reconciliation failed:",
                syncError,
              ),
            );
          },
        )
        .on(
          "broadcast",
          { event: "private_message_reaction_changed" },
          ({ payload }: { payload?: any }) => {
            const messageId =
              typeof payload?.message_id === "string"
                ? payload.message_id
                : null;
            const userId =
              typeof payload?.user_id === "string" ? payload.user_id : null;
            const emoji =
              typeof payload?.emoji === "string" && payload.emoji
                ? payload.emoji
                : null;
            if (!messageId || !userId) return;

            setMessageReactions((current: ReactionMap): ReactionMap => {
              const nextEmojiMap: Record<string, string[]> = {
                ...(current[messageId] || {}),
              };
              // A person can have only one reaction per message. Remove their
              // prior emoji first, then apply the new one (or leave it removed).
              for (const key of Object.keys(nextEmojiMap)) {
                nextEmojiMap[key] = nextEmojiMap[key].filter(
                  (id) => id !== userId,
                );
                if (!nextEmojiMap[key].length) delete nextEmojiMap[key];
              }
              if (emoji) {
                nextEmojiMap[emoji] = [
                  ...new Set([...(nextEmojiMap[emoji] || []), userId]),
                ];
              }
              updateMessagesAndCache((items) =>
                items.map((item) =>
                  item.id === messageId
                    ? {
                        ...item,
                        meta: { ...item.meta, reactions: nextEmojiMap },
                      }
                    : item,
                ),
              );
              return { ...current, [messageId]: nextEmojiMap };
            });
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
                  const { error: readReceiptError } = await (
                    supabase as any
                  ).rpc("mark_private_messages_read", { p_chat_id: chatId });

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
              const nextEmojiMap: Record<string, string[]> = {
                ...(current[row.message_id] || {}),
              };
              for (const key of Object.keys(nextEmojiMap)) {
                nextEmojiMap[key] = nextEmojiMap[key].filter(
                  (userId: string) => userId !== row.user_id,
                );
                if (!nextEmojiMap[key].length) delete nextEmojiMap[key];
              }
              nextEmojiMap[row.emoji] = [
                ...new Set([...(nextEmojiMap[row.emoji] || []), row.user_id]),
              ];
              const next: ReactionMap = {
                ...current,
                [row.message_id]: nextEmojiMap,
              };
              updateMessagesAndCache((items) =>
                items.map((item: Message) =>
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
                items.map((item: Message) =>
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
            event: "UPDATE",
            schema: "public",
            table: "private_message_reactions",
            filter: `chat_id=eq.${chatId}`,
          },
          (payload) => {
            const row = payload.new as ReactionRow;
            setMessageReactions((current: ReactionMap): ReactionMap => {
              const nextEmojiMap: Record<string, string[]> = {
                ...(current[row.message_id] || {}),
              };
              // A user's new reaction replaces their previous reaction on this message.
              for (const key of Object.keys(nextEmojiMap)) {
                nextEmojiMap[key] = nextEmojiMap[key].filter(
                  (userId: string) => userId !== row.user_id,
                );
                if (!nextEmojiMap[key].length) delete nextEmojiMap[key];
              }
              nextEmojiMap[row.emoji] = [
                ...new Set([...(nextEmojiMap[row.emoji] || []), row.user_id]),
              ];
              const next: ReactionMap = {
                ...current,
                [row.message_id]: nextEmojiMap,
              };
              updateMessagesAndCache((items) =>
                items.map((item: Message) =>
                  item.id === row.message_id
                    ? {
                        ...item,
                        meta: { ...item.meta, reactions: nextEmojiMap },
                      }
                    : item,
                ),
              );
              return next;
            });
          },
        );

      channel = nextChannel;
      channelRef.current = nextChannel;
      nextChannel.subscribe((status, error) => {
        if (cancelled || channel !== nextChannel) return;

        if (status === "SUBSCRIBED") {
          const isReconnection = hasConnectedBefore;
          isConnected = true;
          hasConnectedBefore = true;
          if (stableConnectionTimer) clearTimeout(stableConnectionTimer);
          stableConnectionTimer = setTimeout(() => {
            retryAttempt = 0;
            stableConnectionTimer = null;
          }, 30000);

          console.log(`[1Go] Private chat realtime connected: ${chatId}`);
          // Reconcile after the initial join as well as every reconnect. This
          // catches rows created while this device was joining the channel.
          void reconcileLiveMessages().catch((refreshError: unknown) => {
            console.warn(
              "[1Go] Private chat reconciliation after subscribe failed:",
              refreshError,
            );
          });
          if (isReconnection) {
            viewAnnouncementSentForFocusRef.current = false;
            void loadChat(true).catch((refreshError: unknown) => {
              console.warn(
                "[1Go] Private chat refresh after reconnect failed:",
                refreshError,
              );
            });
          }
          publishChatViewed();
          return;
        }

        if (
          status === "CHANNEL_ERROR" ||
          status === "TIMED_OUT" ||
          status === "CLOSED"
        ) {
          console.error(
            `[1Go] Private chat realtime ${String(status).toLowerCase()}: ${chatId}`,
            error,
          );
          replaceChannel(String(status).toLowerCase());
        }
      });
    };

    connectChannel();

    // Realtime is the primary transport, but the foreground chat keeps a
    // lightweight server reconciliation as a safety net. This prevents a
    // stalled WebSocket or missing Postgres Changes delivery from freezing
    // incoming messages and read receipts until the user reopens the screen.
    const reconciliationTimer = setInterval(() => {
      if (chatScreenFocusedRef.current && AppState.currentState === "active") {
        void reconcileLiveMessages().catch((syncError: unknown) =>
          console.warn(
            "[1Go] Private chat live reconciliation deferred:",
            syncError,
          ),
        );
      }
    }, 4000);

    const unsubscribeNetwork = subscribeToOfflineNetwork((state) => {
      if (!state.isOnline) {
        wasOffline = true;
        return;
      }
      if (wasOffline) {
        wasOffline = false;
        // Force a fresh channel after connectivity returns. This covers cases
        // where the native socket did not emit a useful close/error event.
        replaceChannel("network restored", true);
      }
    });

    const appStateSubscription = AppState.addEventListener(
      "change",
      (state) => {
        if (state !== "active") return;
        const channelState = channel?.state;
        if (
          !isConnected ||
          channelState === "errored" ||
          channelState === "closed" ||
          channelState === "leaving"
        ) {
          replaceChannel("app returned to foreground", true);
        }
      },
    );

    return () => {
      cancelled = true;
      clearRetryTimer();
      clearInterval(reconciliationTimer);
      if (stableConnectionTimer) {
        clearTimeout(stableConnectionTimer);
        stableConnectionTimer = null;
      }
      unsubscribeNetwork?.();
      appStateSubscription.remove();
      const activeChannel = channel;
      channel = null;
      if (activeChannel) {
        if (channelRef.current === activeChannel) channelRef.current = null;
        void supabase
          .removeChannel(activeChannel)
          .catch((removeError: unknown) => {
            console.warn(
              "[1Go] Private chat channel cleanup failed:",
              removeError,
            );
          });
      }
    };
  }, [
    chatId,
    currentProfile,
    hydrateMedia,
    loadChat,
    otherPerson,
    publishChatViewed,
    publishPrivateReadReceipt,
    reconcileLiveMessages,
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
    for (let index = 0; index < messages.length; index += 1) {
      const message = messages[index];
      const groupId = getPrivateMediaGroupId(message);
      const grouped: Message[] = [message];
      if (groupId) {
        let nextIndex = index + 1;
        while (
          nextIndex < messages.length &&
          getPrivateMediaGroupId(messages[nextIndex]) === groupId
        ) {
          grouped.push(messages[nextIndex]);
          nextIndex += 1;
        }
      }
      if (
        unreadMessageId &&
        grouped.some((entry) => entry.id === unreadMessageId)
      ) {
        result.push({ kind: "unread", id: `unread-${unreadMessageId}` });
      }
      const key = dateKey(message.created_at);
      if (key !== lastKey) {
        result.push({
          kind: "date",
          id: `date-${key}`,
          label: dateLabel(message.created_at),
        });
        lastKey = key;
      }
      if (grouped.length > 1 && groupId) {
        grouped.sort(
          (a, b) =>
            Number(a.meta.payload?.mediaGroupIndex || 0) -
            Number(b.meta.payload?.mediaGroupIndex || 0),
        );
        result.push({
          kind: "mediaGroup",
          id: `media-group-${groupId}`,
          messages: grouped,
        });
        index += grouped.length - 1;
      } else {
        result.push({ kind: "message", id: message.id, message });
      }
    }
    return result;
  }, [messages, unreadMessageId]);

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
        (item: ListItem) => item.kind === "message" && item.id === messageId,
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
      messageId?: string;
      viewOnce?: boolean;
    }) => {
      if (!chatId || !currentUserId) throw new Error("Chat is not ready.");
      setUnreadMessageId(null);
      const storedBody = encodeBody(params.body || "", params.meta || {});
      const { data, error } = await supabase
        .from("private_messages")
        .insert({
          ...(params.messageId ? { id: params.messageId } : {}),
          chat_id: chatId,
          sender_id: currentUserId,
          message_type: params.type,
          message_body: storedBody,
          media_url: params.mediaUrl ?? null,
          view_once: Boolean(params.viewOnce),
        })
        .select(
          "id, chat_id, sender_id, message_type, message_body, media_url, created_at, delivered_at, read_at, view_once",
        )
        .single();
      if (error) throw error;
      const item = normalizeMessage(data, currentProfile);
      const liveChannel = channelRef.current;
      if (liveChannel && item.id) {
        void liveChannel
          .send({
            type: "broadcast",
            event: "private_message_created",
            payload: {
              message_id: item.id,
              sender_id: item.sender_id,
              sent_at: Date.now(),
            },
          })
          .then((result: unknown) => {
            if (result === "error" || result === "timed out") {
              console.warn(
                "[1Go] Private message-created broadcast failed:",
                result,
              );
            }
          })
          .catch((broadcastError: unknown) =>
            console.warn(
              "[1Go] Private message-created broadcast failed:",
              broadcastError,
            ),
          );
      }
      updateMessagesAndCache((current) => {
        const withoutOptimistic = current.filter(
          (message) =>
            message.id !== params.optimisticId && message.id !== item.id,
        );
        return [...withoutOptimistic, item]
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

  const queuePrivateAttachment = useCallback(
    async (params: {
      message: Message;
      messageType: string;
      body: string | null;
      meta: PrivateMeta;
      localUri: string;
      storagePath: string;
      contentType: string;
      retry?: boolean;
    }) => {
      const userId = currentUserRef.current;
      if (!userId || !chatId) throw new Error("Chat is not ready.");
      if (params.message.view_once) {
        throw new Error(
          "View Once attachments require an internet connection and cannot be queued.",
        );
      }

      const initialMessage: Message = {
        ...params.message,
        rawBody: encodeBody(params.body || "", params.meta || {}),
        body: params.body,
        meta: params.meta,
        media_url: params.storagePath,
        optimistic: true,
        deliveryStatus: "sending",
        deliveryError: null,
      };
      updateMessagesAndCache((current) => {
        const exists = current.some((item) => item.id === params.message.id);
        return exists
          ? current.map((item) =>
              item.id === params.message.id ? initialMessage : item,
            )
          : [...current, initialMessage]
              .sort((a, b) => a.created_at.localeCompare(b.created_at))
              .slice(-MAX_MESSAGES);
      });
      setMediaUrls((current) => ({
        ...current,
        [params.message.id]: params.localUri,
      }));

      try {
        const stored = await persistMediaForOffline(userId, {
          mediaKey: `private:${chatId}:${params.message.id}`,
          uri: params.localUri,
          mimeType: params.contentType,
          pinned: true,
        });
        const row = {
          id: params.message.id,
          chat_id: chatId,
          sender_id: userId,
          message_type: params.messageType,
          message_body: encodeBody(params.body || "", params.meta || {}),
          media_url: params.storagePath,
          view_once: false,
          created_at: params.message.created_at,
        };
        const network = await getOfflineNetworkState();
        const queuedMessage: Message = {
          ...initialMessage,
          mediaSizeBytes:
            Number(
              params.meta.payload?.sizeBytes ||
                params.meta.payload?.size ||
                stored.sizeBytes ||
                0,
            ) || undefined,
          deliveryStatus: network.isOnline ? "sending" : "queued",
        };

        await enqueueOfflineOperation(userId, {
          operation: "private_attachment.send",
          entityType: "private_attachment",
          entityId: params.message.id,
          idempotencyId: params.retry
            ? `private-attachment-retry:${params.message.id}:${Date.now()}`
            : `private-attachment:${params.message.id}`,
          payload: {
            row,
            bucket: "private-chat-media",
            localUri: stored.localUri,
            contentType: params.contentType,
            cachedMessage: queuedMessage,
          },
        });
        await cacheRecord(
          userId,
          `private_messages:${chatId}`,
          params.message.id,
          queuedMessage,
          {
            serverUpdatedAt: params.message.created_at,
            syncState: "pending",
          },
        );
        updateMessagesAndCache((current) => {
          const exists = current.some((item) => item.id === params.message.id);
          const next = exists
            ? current.map((item) =>
                item.id === params.message.id ? queuedMessage : item,
              )
            : [...current, queuedMessage];
          return next
            .sort((a, b) => a.created_at.localeCompare(b.created_at))
            .slice(-MAX_MESSAGES);
        });
        setMediaUrls((current) => ({
          ...current,
          [params.message.id]: stored.localUri,
        }));
        setUnreadMessageId(null);
        setReplyingTo(null);

        if (network.isOnline) {
          void runOfflineSyncCycle(userId)
            .then(() => loadChat(true))
            .catch((syncError) =>
              console.warn(
                "[1Go Offline] Private attachment sync will retry:",
                syncError,
              ),
            );
        }
      } catch (error: any) {
        const failureMessage = String(
          error?.message || error || "Attachment could not be queued.",
        );
        const failedMessage: Message = {
          ...initialMessage,
          deliveryStatus: "failed",
          deliveryError: failureMessage,
        };
        updateMessagesAndCache((current) =>
          current.map((item) =>
            item.id === params.message.id ? failedMessage : item,
          ),
        );
        await cacheRecord(
          userId,
          `private_messages:${chatId}`,
          params.message.id,
          failedMessage,
          {
            serverUpdatedAt: params.message.created_at,
            syncState: "pending",
          },
        ).catch((cacheError) =>
          console.warn(
            "[1Go Offline] Could not cache failed private attachment:",
            cacheError,
          ),
        );
        // Retain the source URI for an immediate retry in this session even if the
        // persistent copy could not be completed. Successful queueing always uses
        // the durable copy above, never the picker/cache URI.
        setMediaUrls((current) => ({
          ...current,
          [params.message.id]: params.localUri,
        }));
        throw error;
      }
    },
    [chatId, loadChat, updateMessagesAndCache],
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
          viewOnce: Boolean(replyingTo.view_once),
        }
      : null;
    const messageId = Crypto.randomUUID();
    const optimistic: Message = {
      ...makeOptimisticMessage({
        id: messageId,
        chatId,
        senderId: currentUserId,
        type: "text",
        body,
        sender: currentProfile,
        replyTo: replySnapshot,
      }),
      view_once: viewOnceNext,
      optimistic: true,
      deliveryStatus: "sending",
      deliveryError: null,
    };
    const messageMeta = replySnapshot
      ? { replyToId: replySnapshot.id, replyToSnapshot: replySnapshot }
      : {};
    const storedBody = encodeBody(body, messageMeta);
    const queuedRow = {
      id: messageId,
      chat_id: chatId,
      sender_id: currentUserId,
      message_type: "text",
      message_body: storedBody,
      media_url: null,
      view_once: false,
      created_at: optimistic.created_at,
    };

    updateMessagesAndCache((current) =>
      [...current, optimistic].slice(-MAX_MESSAGES),
    );
    setReplyingTo(null);
    requestAnimationFrame(() =>
      listRef.current?.scrollToEnd({ animated: true }),
    );

    const queueMessage = async () => {
      if (viewOnceNext) {
        throw new Error(
          "View Once messages require an internet connection and cannot be queued offline.",
        );
      }
      const queuedMessage: Message = {
        ...optimistic,
        view_once: false,
        optimistic: true,
        deliveryStatus: "queued",
        deliveryError: null,
      };
      await enqueueOfflineOperation(currentUserId, {
        operation: "private_message.send",
        entityType: "private_message",
        entityId: messageId,
        idempotencyId: messageId,
        payload: {
          row: queuedRow,
          cachedMessage: queuedMessage,
        },
      });
      updateMessagesAndCache((current) =>
        current.map((message) =>
          message.id === messageId ? queuedMessage : message,
        ),
      );
      consumeViewOnceMode();
      void runOfflineSyncCycle(currentUserId)
        .then(() => loadChat(true))
        .catch((syncError) =>
          console.warn(
            "[1Go Offline] Private message sync will retry:",
            syncError,
          ),
        );
    };

    try {
      const network = await getOfflineNetworkState();
      if (!network.isOnline) {
        await queueMessage();
        return;
      }
      await persistMessage({
        type: "text",
        body,
        meta: messageMeta,
        optimisticId: optimistic.id,
        messageId,
        viewOnce: viewOnceNext,
      });
      consumeViewOnceMode();
    } catch (error: any) {
      const network = await getOfflineNetworkState();
      const isNetworkFailure =
        !network.isOnline || isPrivateNetworkFailure(error);

      if (isNetworkFailure && !viewOnceNext) {
        try {
          await queueMessage();
          return;
        } catch (queueError: any) {
          error = queueError;
          console.error("[1Go] Could not queue private message:", queueError);
        }
      }

      if (viewOnceNext) {
        // View Once content must not be retained in durable or retryable caches.
        updateMessagesAndCache((current) =>
          current.filter((message) => message.id !== optimistic.id),
        );
        setMessageText(body);
        showNotice(
          "Message not sent",
          "View Once messages need an internet connection.",
          "danger",
        );
      } else {
        const failureMessage = String(
          error?.message || error || "Message could not be sent.",
        );
        updateMessagesAndCache((current) =>
          current.map((message) =>
            message.id === optimistic.id
              ? {
                  ...message,
                  optimistic: true,
                  deliveryStatus: "failed",
                  deliveryError: failureMessage,
                }
              : message,
          ),
        );
        showNotice(
          "Message not sent",
          "Your message is still here. Tap the red retry notice to send it again.",
          "warning",
        );
      }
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
    viewOnceNext,
    consumeViewOnceMode,
    loadChat,
  ]);

  const retryPrivateTextMessage = useCallback(
    async (message: Message) => {
      const isDocument = message.meta?.kind === "document";
      const isAttachment =
        isDocument ||
        ["image", "video", "audio"].includes(message.message_type);
      if (isAttachment) {
        if (
          !currentUserId ||
          !chatId ||
          message.view_once ||
          message.deliveryStatus !== "failed"
        )
          return;
        const stored = await getStoredMedia(
          currentUserId,
          `private:${chatId}:${message.id}`,
        ).catch(() => null);
        const localUri = stored?.localUri || mediaUrls[message.id];
        if (!localUri || !message.media_url) {
          updateMessagesAndCache((current) =>
            current.map((item) =>
              item.id === message.id
                ? {
                    ...item,
                    deliveryStatus: "failed",
                    deliveryError:
                      "The saved attachment is no longer available on this device.",
                  }
                : item,
            ),
          );
          return;
        }
        const messageType = isDocument ? "text" : message.message_type;
        try {
          await queuePrivateAttachment({
            message,
            messageType,
            body:
              message.body ||
              (isDocument ? String(message.meta.payload?.name || "File") : ""),
            meta: message.meta || {},
            localUri,
            storagePath: message.media_url,
            contentType: String(
              message.meta?.payload?.mimeType ||
                (messageType === "image"
                  ? "image/jpeg"
                  : messageType === "video"
                    ? "video/mp4"
                    : messageType === "audio"
                      ? "audio/mp4"
                      : "application/octet-stream"),
            ),
            retry: true,
          });
        } catch (error: any) {
          updateMessagesAndCache((current) =>
            current.map((item) =>
              item.id === message.id
                ? {
                    ...item,
                    deliveryStatus: "failed",
                    deliveryError: String(
                      error?.message || error || "Attachment retry failed.",
                    ),
                  }
                : item,
            ),
          );
        }
        return;
      }
      if (
        !currentUserId ||
        !chatId ||
        message.sender_id !== currentUserId ||
        message.message_type !== "text" ||
        message.view_once ||
        message.deliveryStatus !== "failed"
      ) {
        return;
      }

      const row = {
        id: message.id,
        chat_id: chatId,
        sender_id: currentUserId,
        message_type: "text",
        message_body:
          message.rawBody || encodeBody(message.body || "", message.meta || {}),
        media_url: null,
        view_once: false,
        created_at: message.created_at,
      };
      const queuedMessage: Message = {
        ...message,
        optimistic: true,
        view_once: false,
        deliveryStatus: "queued",
        deliveryError: null,
      };

      updateMessagesAndCache((current) =>
        current.map((item) =>
          item.id === message.id
            ? {
                ...item,
                optimistic: true,
                deliveryStatus: "sending",
                deliveryError: null,
              }
            : item,
        ),
      );

      try {
        const network = await getOfflineNetworkState();
        if (!network.isOnline) {
          await enqueueOfflineOperation(currentUserId, {
            operation: "private_message.send",
            entityType: "private_message",
            entityId: message.id,
            idempotencyId: `private-message-retry:${message.id}:${Date.now()}`,
            payload: { row, cachedMessage: queuedMessage },
          });
          updateMessagesAndCache((current) =>
            current.map((item) =>
              item.id === message.id ? queuedMessage : item,
            ),
          );
          void runOfflineSyncCycle(currentUserId)
            .then(() => loadChat(true))
            .catch((syncError) =>
              console.warn(
                "[1Go Offline] Retried private message sync will retry:",
                syncError,
              ),
            );
          return;
        }

        let result: any = await (supabase as any)
          .from("private_messages")
          .insert(row)
          .select(
            "id, chat_id, sender_id, message_type, message_body, media_url, created_at, delivered_at, read_at, view_once",
          )
          .single();

        if (result.error?.code === "23505") {
          result = await (supabase as any)
            .from("private_messages")
            .select(
              "id, chat_id, sender_id, message_type, message_body, media_url, created_at, delivered_at, read_at, view_once",
            )
            .eq("id", message.id)
            .eq("sender_id", currentUserId)
            .maybeSingle();
        }
        if (result.error) throw result.error;
        if (!result.data)
          throw new Error("The message was not returned after retry.");

        const authoritative = normalizeMessage(result.data, currentProfile);
        updateMessagesAndCache((current) =>
          current.map((item) =>
            item.id === message.id
              ? {
                  ...authoritative,
                  optimistic: false,
                  deliveryStatus: "sent",
                  deliveryError: null,
                }
              : item,
          ),
        );
      } catch (error: any) {
        const networkAfterFailure = await getOfflineNetworkState();
        if (!networkAfterFailure.isOnline || isPrivateNetworkFailure(error)) {
          try {
            await enqueueOfflineOperation(currentUserId, {
              operation: "private_message.send",
              entityType: "private_message",
              entityId: message.id,
              idempotencyId: `private-message-retry:${message.id}:${Date.now()}`,
              payload: { row, cachedMessage: queuedMessage },
            });
            updateMessagesAndCache((current) =>
              current.map((item) =>
                item.id === message.id ? queuedMessage : item,
              ),
            );
            void runOfflineSyncCycle(currentUserId)
              .then(() => loadChat(true))
              .catch((syncError) =>
                console.warn(
                  "[1Go Offline] Retried private message sync will retry:",
                  syncError,
                ),
              );
            return;
          } catch (queueError) {
            error = queueError;
          }
        }

        const failureMessage = String(
          error?.message || error || "Message could not be sent.",
        );
        updateMessagesAndCache((current) =>
          current.map((item) =>
            item.id === message.id
              ? {
                  ...item,
                  optimistic: true,
                  deliveryStatus: "failed",
                  deliveryError: failureMessage,
                }
              : item,
          ),
        );
      }
    },
    [
      chatId,
      currentUserId,
      currentProfile,
      updateMessagesAndCache,
      loadChat,
      mediaUrls,
      queuePrivateAttachment,
    ],
  );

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

        const replySnapshot = replyingTo
          ? {
              id: replyingTo.id,
              senderName: profileName(replyingTo.sender),
              body: displayBody(replyingTo),
              type: replyingTo.message_type,
              viewOnce: Boolean(replyingTo.view_once),
            }
          : null;
        const audioMeta: PrivateMeta = {
          replyToId: replySnapshot?.id ?? null,
          replyToSnapshot: replySnapshot,
          payload: {
            audioDurationSeconds: durationSeconds,
            audioDurationMs: durationSeconds * 1000,
            sizeBytes: Number(new File(uri).size || 0),
            mimeType: "audio/mp4",
          },
        };
        const audioMessageId = Crypto.randomUUID();
        const optimisticBase = makeOptimisticMessage({
          id: audioMessageId,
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
          view_once: viewOnceNext,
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

        const path = `${chatId}/${senderId}/audio-${optimistic.id}.m4a`;
        if (!viewOnceNext) {
          await queuePrivateAttachment({
            message: optimistic,
            messageType: "audio",
            body: null,
            meta: audioMeta,
            localUri: uri,
            storagePath: path,
            contentType: "audio/mp4",
          });
          consumeViewOnceMode();
          setReplyingTo(null);
          return;
        }

        const arrayBuffer = await localFile.arrayBuffer();
        if (arrayBuffer.byteLength < 1000) {
          throw new Error(
            `The recorded audio data is incomplete (${arrayBuffer.byteLength} bytes). Please record again.`,
          );
        }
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
          messageId: optimistic.id,
          viewOnce: viewOnceNext,
        });
        consumeViewOnceMode();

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
          if (viewOnceNext) {
            updateMessagesAndCache((current) =>
              current.filter((message) => message.id !== optimisticId),
            );
            setMediaUrls((current) => {
              const next = { ...current };
              delete next[optimisticId!];
              return next;
            });
          } else {
            const failureMessage = String(
              error?.message || error || "Voice message could not be sent.",
            );
            updateMessagesAndCache((current) =>
              current.map((message) =>
                message.id === optimisticId
                  ? {
                      ...message,
                      optimistic: true,
                      deliveryStatus: "failed",
                      deliveryError: failureMessage,
                    }
                  : message,
              ),
            );
          }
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
      viewOnceNext,
      consumeViewOnceMode,
      queuePrivateAttachment,
    ],
  );

  const sendImageAsset = useCallback(
    async (asset: MediaAsset, caption = "", mediaGroup?: MediaGroupInfo) => {
      const senderId = currentUserRef.current;
      if (!senderId || !chatId) throw new Error("Chat is not ready.");

      const replySnapshot = replyingTo
        ? {
            id: replyingTo.id,
            senderName: profileName(replyingTo.sender),
            body: displayBody(replyingTo),
            type: replyingTo.message_type,
            viewOnce: Boolean(replyingTo.view_once),
          }
        : null;

      const optimistic = {
        ...makeOptimisticMessage({
          id: Crypto.randomUUID(),
          chatId,
          senderId,
          type: "image",
          body: caption || null,
          mediaUrl: asset.uri,
          sender: currentProfile,
          replyTo: replySnapshot,
        }),
        view_once: viewOnceNext,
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

        const path = `${chatId}/${senderId}/image-${optimistic.id}.${ext}`;
        const sizeBytes = Number(new File(optimizedAsset.uri).size || 0);
        const imageMeta: PrivateMeta = {
          ...(replySnapshot
            ? {
                replyToId: replySnapshot.id,
                replyToSnapshot: {
                  id: replySnapshot.id,
                  senderName: replySnapshot.senderName,
                  body: replySnapshot.body,
                  type: replySnapshot.type,
                  viewOnce: Boolean(replySnapshot.viewOnce),
                },
              }
            : {}),
          payload: {
            sizeBytes,
            mimeType: imageMimeType,
            ...(mediaGroup
              ? {
                  mediaGroupId: mediaGroup.id,
                  mediaGroupIndex: mediaGroup.index,
                  mediaGroupCount: mediaGroup.count,
                }
              : {}),
          },
        };
        if (!viewOnceNext) {
          await queuePrivateAttachment({
            message: optimistic,
            messageType: "image",
            body: caption || "",
            meta: imageMeta,
            localUri: optimizedAsset.uri,
            storagePath: path,
            contentType: imageMimeType,
          });
          if (!mediaGroup) consumeViewOnceMode();
          return;
        }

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
          meta: imageMeta,
          optimisticId: optimistic.id,
          messageId: optimistic.id,
          viewOnce: viewOnceNext,
        });
        if (!mediaGroup) consumeViewOnceMode();

        updateMessagesAndCache((current) =>
          current.filter((message) => message.id !== optimistic.id),
        );

        let senderLocalUri = optimizedAsset.uri;
        if (!item.view_once) {
          try {
            const senderCopy = await persistMediaForOffline(senderId, {
              mediaKey: `private:${chatId}:${item.id}`,
              uri: optimizedAsset.uri,
              mimeType: imageMimeType,
              pinned: true,
            });
            senderLocalUri = senderCopy.localUri;
          } catch (cacheError) {
            // Sending already succeeded. Keep the in-session source available
            // and let the normal download action recover a durable copy later.
            console.warn(
              "[1Go Offline] Could not retain the sender's image locally:",
              cacheError,
            );
          }
        }

        setMediaUrls((current) => ({
          ...current,
          [item.id]: senderLocalUri,
        }));

        void hydrateMedia([item]);

        setReplyingTo(null);
        requestAnimationFrame(() =>
          listRef.current?.scrollToEnd({ animated: true }),
        );
      } catch (error: any) {
        if (viewOnceNext) {
          updateMessagesAndCache((current) =>
            current.filter((message) => message.id !== optimistic.id),
          );
        } else {
          const failureMessage = String(
            error?.message || error || "Attachment could not be sent.",
          );
          updateMessagesAndCache((current) =>
            current.map((message) =>
              message.id === optimistic.id
                ? {
                    ...message,
                    optimistic: true,
                    deliveryStatus: "failed",
                    deliveryError: failureMessage,
                  }
                : message,
            ),
          );
        }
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
      viewOnceNext,
      consumeViewOnceMode,
      queuePrivateAttachment,
    ],
  );

  const sendVideoAsset = useCallback(
    async (asset: PendingMedia, caption = "", mediaGroup?: MediaGroupInfo) => {
      const senderId = currentUserRef.current;
      if (!senderId || !chatId) throw new Error("Chat is not ready.");

      const replySnapshot = replyingTo
        ? {
            id: replyingTo.id,
            senderName: profileName(replyingTo.sender),
            body: displayBody(replyingTo),
            type: replyingTo.message_type,
            viewOnce: Boolean(replyingTo.view_once),
          }
        : null;

      const optimistic = {
        ...makeOptimisticMessage({
          id: Crypto.randomUUID(),
          chatId,
          senderId,
          type: "video",
          body: caption || null,
          mediaUrl: asset.uri,
          sender: currentProfile,
          replyTo: replySnapshot,
        }),
        view_once: viewOnceNext,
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

        const path = `${chatId}/${senderId}/video-${optimistic.id}.${ext}`;
        const sizeBytes = Number(new File(optimizedVideo.uri).size || 0);
        const videoMeta: PrivateMeta = {
          ...(replySnapshot
            ? {
                replyToId: replySnapshot.id,
                replyToSnapshot: {
                  id: replySnapshot.id,
                  senderName: replySnapshot.senderName,
                  body: replySnapshot.body,
                  type: replySnapshot.type,
                  viewOnce: Boolean(replySnapshot.viewOnce),
                },
              }
            : {}),
          payload: {
            sizeBytes,
            mimeType: contentType,
            ...(mediaGroup
              ? {
                  mediaGroupId: mediaGroup.id,
                  mediaGroupIndex: mediaGroup.index,
                  mediaGroupCount: mediaGroup.count,
                }
              : {}),
          },
        };
        if (!viewOnceNext) {
          await queuePrivateAttachment({
            message: optimistic,
            messageType: "video",
            body: caption || "",
            meta: videoMeta,
            localUri: optimizedVideo.uri,
            storagePath: path,
            contentType,
          });
          if (!mediaGroup) consumeViewOnceMode();
          return;
        }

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
          meta: videoMeta,
          optimisticId: optimistic.id,
          messageId: optimistic.id,
          viewOnce: viewOnceNext,
        });
        if (!mediaGroup) consumeViewOnceMode();

        updateMessagesAndCache((current) =>
          current.filter((message) => message.id !== optimistic.id),
        );

        let senderLocalUri = optimizedVideo.uri;
        if (!item.view_once) {
          try {
            const senderCopy = await persistMediaForOffline(senderId, {
              mediaKey: `private:${chatId}:${item.id}`,
              uri: optimizedVideo.uri,
              mimeType: contentType,
              pinned: true,
            });
            senderLocalUri = senderCopy.localUri;
          } catch (cacheError) {
            console.warn(
              "[1Go Offline] Could not retain the sender's video locally:",
              cacheError,
            );
          }
        }

        setMediaUrls((current) => ({
          ...current,
          [item.id]: senderLocalUri,
        }));

        void hydrateMedia([item]);

        setReplyingTo(null);
        requestAnimationFrame(() =>
          listRef.current?.scrollToEnd({ animated: true }),
        );
      } catch (error: any) {
        if (viewOnceNext) {
          updateMessagesAndCache((current) =>
            current.filter((message) => message.id !== optimistic.id),
          );
        } else {
          const failureMessage = String(
            error?.message || error || "Attachment could not be sent.",
          );
          updateMessagesAndCache((current) =>
            current.map((message) =>
              message.id === optimistic.id
                ? {
                    ...message,
                    optimistic: true,
                    deliveryStatus: "failed",
                    deliveryError: failureMessage,
                  }
                : message,
            ),
          );
        }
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
      viewOnceNext,
      consumeViewOnceMode,
      queuePrivateAttachment,
    ],
  );

  const sendPendingMedia = useCallback(async () => {
    const items = pendingMedia || [];
    if (!items.length || sending) return;
    setSending(true);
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
        const caption = index === 0 ? mediaCaption.trim() : "";
        if (item.kind === "image") {
          await sendImageAsset(
            {
              uri: item.uri,
              mimeType: item.mimeType,
              width: item.width,
              height: item.height,
            },
            caption,
            group,
          );
        } else {
          await sendVideoAsset(item, caption, group);
        }
      }
      // A multi-item selection is one composer action. Consume View Once only
      // after all files have been sent so every selected attachment has the
      // same one-time policy.
      if (groupId) consumeViewOnceMode();
      setPendingMedia(null);
      setMediaCaption("");
    } catch (error: any) {
      showNotice(
        "Media not sent",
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
    consumeViewOnceMode,
  ]);

  const openCropForPendingMedia = useCallback(
    (index: number) => {
      const target = pendingMedia?.[index];
      if (!target || target.kind !== "image" || sending) return;
      setCropTargetIndex(index);
    },
    [pendingMedia, sending],
  );

  const applyPendingImageCrop = useCallback(
    (result: {
      uri: string;
      width: number;
      height: number;
      mimeType: string;
    }) => {
      const targetIndex = cropTargetIndex;
      if (targetIndex === null) return;
      setPendingMedia((current) =>
        current
          ? current.map((item, index) =>
              index === targetIndex && item.kind === "image"
                ? { ...item, ...result }
                : item,
            )
          : current,
      );
      setCropTargetIndex(null);
    },
    [cropTargetIndex],
  );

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
        allowsMultipleSelection: true,
        selectionLimit: 10,
      });

      if (result.canceled || !result.assets?.length) return;
      const selected = result.assets.slice(0, 10).map((asset) => {
        const isVideo =
          asset.type === "video" || (asset.mimeType || "").startsWith("video/");
        return {
          kind: isVideo ? ("video" as const) : ("image" as const),
          uri: asset.uri,
          mimeType: asset.mimeType,
          width: asset.width,
          height: asset.height,
          duration: asset.duration ?? undefined,
        };
      });
      setMediaCaption("");
      setPendingMedia(selected);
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
      setPendingMedia([
        {
          kind: "image",
          uri: photo.uri,
          mimeType: "image/jpeg",
          width: photo.width ?? undefined,
          height: photo.height ?? undefined,
        },
      ]);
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
      setPendingMedia([
        {
          kind: "video",
          uri: result.uri,
          mimeType: "video/mp4",
          duration,
        },
      ]);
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
        const audioMessageId = Crypto.randomUUID();
        const path = `${chatId}/${senderId}/audio-${audioMessageId}-${safeName}`;
        const replySnapshot = replyingTo
          ? {
              id: replyingTo.id,
              senderName: profileName(replyingTo.sender),
              body: displayBody(replyingTo),
              type: replyingTo.message_type,
              viewOnce: Boolean(replyingTo.view_once),
            }
          : null;
        const audioMeta: PrivateMeta = {
          replyToId: replySnapshot?.id ?? null,
          replyToSnapshot: replySnapshot,
          payload: { mimeType: mime },
        };
        const optimisticBase = makeOptimisticMessage({
          id: audioMessageId,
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

        if (!viewOnceNext) {
          await queuePrivateAttachment({
            message: optimistic,
            messageType: "audio",
            body: null,
            meta: audioMeta,
            localUri: file.uri,
            storagePath: path,
            contentType: mime,
          });
          consumeViewOnceMode();
          setReplyingTo(null);
          return;
        }

        let stored: string | null = null;
        try {
          stored = await uploadBinary(file.uri, path, mime, 1000);
          const saved = await persistMessage({
            type: "audio",
            body: null,
            mediaUrl: stored,
            meta: audioMeta,
            optimisticId: optimistic.id,
            messageId: optimistic.id,
            viewOnce: viewOnceNext,
          });
          consumeViewOnceMode();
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
      const documentMessageId = Crypto.randomUUID();
      const path = `${chatId}/${senderId}/files/${documentMessageId}-${safeName}`;
      const replySnapshot = replyingTo
        ? {
            id: replyingTo.id,
            senderName: profileName(replyingTo.sender),
            body: displayBody(replyingTo),
            type: replyingTo.message_type,
            viewOnce: Boolean(replyingTo.view_once),
          }
        : null;
      const documentMeta: PrivateMeta = {
        kind: "document",
        payload: {
          name: fileName,
          mimeType: mime,
          size: file.size ?? null,
        },
        replyToId: replySnapshot?.id ?? null,
        replyToSnapshot: replySnapshot,
      };
      if (!viewOnceNext) {
        const optimistic = {
          ...makeOptimisticMessage({
            id: documentMessageId,
            chatId,
            senderId,
            type: "text",
            body: fileName,
            mediaUrl: path,
            sender: currentProfile,
            replyTo: replySnapshot,
          }),
          rawBody: encodeBody(fileName, documentMeta),
          meta: documentMeta,
          optimistic: true,
          deliveryStatus: "sending" as const,
          deliveryError: null,
        };
        await queuePrivateAttachment({
          message: optimistic,
          messageType: "text",
          body: fileName,
          meta: documentMeta,
          localUri: file.uri,
          storagePath: path,
          contentType: mime,
        });
        consumeViewOnceMode();
        return;
      }
      const stored = await uploadBinary(file.uri, path, mime);
      const signed = await signMedia(stored);
      try {
        await persistMessage({
          type: "text",
          body: fileName,
          mediaUrl: stored,
          meta: {
            ...documentMeta,
            payload: { ...documentMeta.payload, url: signed },
          },
          messageId: documentMessageId,
          viewOnce: viewOnceNext,
        });
        consumeViewOnceMode();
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
    viewOnceNext,
    consumeViewOnceMode,
    queuePrivateAttachment,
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
        viewOnce: viewOnceNext,
      });
      consumeViewOnceMode();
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
  }, [persistMessage, showNotice, viewOnceNext, consumeViewOnceMode]);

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

      if (
        message.sender_id !== currentUserId ||
        message.meta.deleted ||
        message.view_once
      ) {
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

    if (
      !message ||
      !body ||
      message.meta.deleted ||
      message.view_once ||
      !currentUserId
    )
      return;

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
      const nextMessages = messages.map((item: Message) =>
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
        current.filter((item: Message) => item.id !== message.id),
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
          current.map((item: Message) =>
            item.id === updated.id ? updated : item,
          ),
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
        const { data: existingRows, error: existingError } = await table
          .select("id,emoji")
          .eq("message_id", message.id)
          .eq("user_id", currentUserId)
          .eq("chat_id", chatId);
        if (existingError) throw existingError;

        const existing = (existingRows || []) as Array<{
          id: string;
          emoji: string;
        }>;
        const currentEmoji = existing[0]?.emoji || null;
        const isTogglingOff = currentEmoji === emoji;

        if (isTogglingOff) {
          // Tapping the current reaction removes it.
          const { error } = await table
            .delete()
            .eq("message_id", message.id)
            .eq("user_id", currentUserId)
            .eq("chat_id", chatId);
          if (error) throw error;
        } else {
          // A unique (message_id, user_id) index plus upsert makes replacement
          // atomic, including when the same account reacts from another device.
          const { error } = await table.upsert(
            {
              message_id: message.id,
              chat_id: chatId,
              user_id: currentUserId,
              emoji,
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
              event: "private_message_reaction_changed",
              payload: {
                chat_id: chatId,
                message_id: message.id,
                user_id: currentUserId,
                emoji: isTogglingOff ? null : emoji,
                sent_at: Date.now(),
              },
            })
            .then((result: unknown) => {
              if (result === "error" || result === "timed out") {
                console.warn(
                  "[1Go] Private message reaction broadcast failed:",
                  result,
                );
              }
            })
            .catch((broadcastError: unknown) => {
              console.warn(
                "[1Go] Private message reaction broadcast failed:",
                broadcastError,
              );
            });
        }

        setMessageReactions((current: ReactionMap): ReactionMap => {
          const nextEmojiMap: Record<string, string[]> = {
            ...(current[message.id] || {}),
          };
          for (const key of Object.keys(nextEmojiMap)) {
            nextEmojiMap[key] = nextEmojiMap[key].filter(
              (userId: string) => userId !== currentUserId,
            );
            if (!nextEmojiMap[key].length) delete nextEmojiMap[key];
          }
          if (!isTogglingOff) {
            nextEmojiMap[emoji] = [
              ...new Set([...(nextEmojiMap[emoji] || []), currentUserId]),
            ];
          }
          const next: ReactionMap = { ...current, [message.id]: nextEmojiMap };
          updateMessagesAndCache((items) =>
            items.map((item: Message) =>
              item.id === message.id
                ? { ...item, meta: { ...item.meta, reactions: nextEmojiMap } }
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
      if (message.view_once) return;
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
    if (message.view_once) return;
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
      if (message.view_once) {
        showNotice(
          "Can't forward this item",
          "View Once messages cannot be forwarded.",
          "warning",
        );
        return;
      }
      try {
        const sourceIdentity: ForwardedConversationIdentity = message.meta
          .forwardedFrom
          ? {
              ...message.meta.forwardedFrom,
              type:
                message.meta.forwardedFrom.type === "room" ? "room" : "private",
            }
          : {
              type: "private",
              chatId,
              chatName:
                chat?.name ||
                (otherPerson ? profileName(otherPerson) : "Private chat"),
              senderId: message.sender_id,
              senderName: profileName(message.sender),
            };
        const forwardedFrom: ForwardedConversationIdentity = sourceIdentity;
        let forwardedMediaPath: string | null = null;
        if (message.media_url && !isSharedPostMessage(message)) {
          const sourcePath = storagePathFromValue(
            message.media_url,
            STORAGE_BUCKET,
          );
          const isExternalUrl = /^https?:\/\//i.test(sourcePath);
          const extension =
            (sourcePath.split("?")[0].split(".").pop() || "bin")
              .toLowerCase()
              .replace(/[^a-z0-9]/g, "") || "bin";
          const destinationPath = `${target.chatId}/${currentUserId}/forward-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${extension}`;
          let bytes: ArrayBuffer | null = null;
          let contentType = "";
          if (!isExternalUrl) {
            const { error: copyError } = await supabase.storage
              .from(STORAGE_BUCKET)
              .copy(sourcePath, destinationPath);
            if (!copyError) {
              forwardedMediaPath = destinationPath;
            } else {
              const { data: signed, error: signedError } =
                await supabase.storage
                  .from(STORAGE_BUCKET)
                  .createSignedUrl(sourcePath, 10 * 60);
              if (signedError || !signed?.signedUrl)
                throw signedError || copyError;
              const response = await fetch(signed.signedUrl);
              if (!response.ok)
                throw new Error(
                  "The attachment could not be downloaded for forwarding.",
                );
              bytes = await response.arrayBuffer();
              contentType = response.headers.get("content-type") || "";
            }
          } else {
            const response = await fetch(sourcePath);
            if (!response.ok)
              throw new Error(
                "The attachment could not be downloaded for forwarding.",
              );
            bytes = await response.arrayBuffer();
            contentType = response.headers.get("content-type") || "";
          }
          if (!forwardedMediaPath) {
            if (!bytes?.byteLength)
              throw new Error("The original attachment is empty.");
            const extensionTypes: Record<string, string> = {
              m4a: "audio/mp4",
              mp3: "audio/mpeg",
              wav: "audio/wav",
              aac: "audio/aac",
              ogg: "audio/ogg",
              mp4: "video/mp4",
              mov: "video/quicktime",
              webm: "video/webm",
              jpg: "image/jpeg",
              jpeg: "image/jpeg",
              png: "image/png",
              webp: "image/webp",
              gif: "image/gif",
              pdf: "application/pdf",
              doc: "application/msword",
              docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            };
            const headerType = contentType.split(";")[0].trim();
            const finalType =
              headerType &&
              headerType.toLowerCase() !== "application/octet-stream"
                ? headerType
                : extensionTypes[extension] ||
                  headerType ||
                  "application/octet-stream";
            const { error: uploadError } = await supabase.storage
              .from(STORAGE_BUCKET)
              .upload(destinationPath, bytes, {
                contentType: finalType,
                cacheControl: "3600",
                upsert: false,
              });
            if (uploadError) throw uploadError;
            forwardedMediaPath = destinationPath;
          }
        }

        const sharedPost = parseSharedPostMessage(message);
        const forwardedMeta: PrivateMeta = {
          ...message.meta,
          forwarded: true,
          forwardedFrom,
          payload: {
            ...(message.meta.payload || {}),
            forwardedFromChatId:
              forwardedFrom.type === "private"
                ? forwardedFrom.chatId || null
                : null,
            forwardedFromChatName: forwardedFrom.chatName || null,
            forwardedFromRoomId:
              forwardedFrom.type === "room"
                ? forwardedFrom.roomId || null
                : null,
            forwardedFromRoomName:
              forwardedFrom.type === "room"
                ? forwardedFrom.roomName || null
                : null,
            forwardedFromMessageId: message.id,
            forwardedFromName:
              forwardedFrom.roomName ||
              forwardedFrom.chatName ||
              forwardedFrom.senderName ||
              "another conversation",
            forwardedFromSenderId: forwardedFrom.senderId || null,
            forwardedFromSenderName: forwardedFrom.senderName || null,
          },
        };
        const forwardedVisibleBody =
          message.body ?? decodeBody(message.rawBody).body ?? "";
        const forwardedBody = sharedPost
          ? `${SHARED_POST_MESSAGE_PREFIX}${JSON.stringify({ ...sharedPost, forwardedFrom })}`
          : encodeBody(forwardedVisibleBody, forwardedMeta);
        const { error } = await supabase.from("private_messages").insert({
          chat_id: target.chatId,
          sender_id: currentUserId,
          message_type: sharedPost ? "post" : message.message_type,
          message_body: forwardedBody,
          media_url: sharedPost ? forwardedBody : forwardedMediaPath,
          view_once: false,
        } as any);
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
    [
      chatId,
      chat?.name,
      currentUserId,
      forwardMessageTarget,
      otherPerson,
      showNotice,
    ],
  );

  const forwardMessage = useCallback(
    (message: Message) => {
      setSelectedMessage(null);
      const payload = encodeURIComponent(
        JSON.stringify({
          id: message.id,
          roomId: chatId,
          messageType: message.message_type,
          messageBody: message.rawBody ?? message.body,
          mediaPath: message.media_url,
          sourceType: "private",
          sourceBucket: STORAGE_BUCKET,
          sourceRoomId: null,
          sourceRoomName: null,
          sourceChatId: chatId,
          sourceChatName:
            chat?.name ||
            (otherPerson ? profileName(otherPerson) : "Private chat"),
          sourceSenderId: message.sender_id,
          sourceSenderName: profileName(message.sender),
          attachmentKind:
            message.meta.kind === "document" || message.meta.kind === "location"
              ? message.meta.kind
              : null,
          attachmentMetadata: message.meta.payload || null,
          messageMeta: message.meta as Record<string, any>,
          audioDurationMs: Number.isFinite(
            Number(message.meta.payload?.audioDurationMs),
          )
            ? Number(message.meta.payload?.audioDurationMs)
            : Number.isFinite(
                  Number(message.meta.payload?.audioDurationSeconds),
                )
              ? Number(message.meta.payload?.audioDurationSeconds) * 1000
              : null,
          isAnonymous: false,
          viewOnce: Boolean(message.view_once),
        }),
      );
      router.push({
        pathname: "/(app)/(tabs)/messages",
        params: { tab: "all", forward: payload },
      });
    },
    [chatId, chat?.name, otherPerson, router],
  );

  const setChatBackground = useCallback(
    async (background: string) => {
      if (!chatId || !currentUserId) return;
      try {
        setChatBackgroundColor(background);
        setChatWallpaperUrl(null);
        setChatWallpaperStoragePath(null);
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

  const removeChatWallpaper = useCallback(async () => {
    if (!chatId || !currentUserId) return;
    const storagePath = chatWallpaperStoragePath;
    try {
      const { error } = await (supabase as any)
        .from("conversation_preferences")
        .upsert(
          {
            user_id: currentUserId,
            conversation_type: "message",
            conversation_id: chatId,
            wallpaper_url: null,
            wallpaper_color: null,
          },
          { onConflict: "user_id,conversation_type,conversation_id" },
        );
      if (error) throw error;
      setChatWallpaperUrl(null);
      setChatWallpaperStoragePath(null);
      setChatBackgroundColor(null);
      if (storagePath) {
        const { error: removeError } = await supabase.storage
          .from(STORAGE_BUCKET)
          .remove([storagePath]);
        if (removeError)
          console.warn(
            "[1Go Private Chat] Old wallpaper could not be deleted:",
            removeError.message,
          );
      }
      setThemeVisible(false);
      showNotice(
        "Wallpaper removed",
        "Your chat is back to its default background.",
        "success",
      );
    } catch (error: any) {
      showNotice(
        "Could not remove wallpaper",
        error?.message || "Please try again.",
        "danger",
      );
    }
  }, [chatId, chatWallpaperStoragePath, currentUserId, showNotice]);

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
      setChatWallpaperStoragePath(stored);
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

  const downloadPrivateMedia = useCallback(
    async (item: Message): Promise<string | null> => {
      if (!chatId || !currentUserRef.current || mediaDownloading[item.id])
        return null;
      setMediaDownloading((current) => ({ ...current, [item.id]: true }));
      try {
        const userId = currentUserRef.current;
        if (!userId || item.view_once) return null;
        try {
          const durable = await getStoredMedia(
            userId,
            `private:${chatId}:${item.id}`,
          );
          if (durable) {
            setMediaUrls((current) => ({
              ...current,
              [item.id]: durable.localUri,
            }));
            return durable.localUri;
          }
        } catch {
          // Fall through to the existing per-chat media cache.
        }
        const existing = mediaUrls[item.id];
        if (
          existing &&
          (existing.startsWith("file://") || existing.startsWith("content://"))
        ) {
          const info = await FileSystem.getInfoAsync(existing);
          if (info.exists) {
            const fileName = String(
              item.meta.payload?.name || `${item.message_type}-${item.id}`,
            );
            const mimeType = getAttachmentMimeType(
              fileName,
              item.meta.payload?.mimeType,
            );
            const durable = await persistMediaForOffline(userId, {
              mediaKey: `private:${chatId}:${item.id}`,
              uri: existing,
              mimeType,
              pinned: true,
            });
            return durable.localUri;
          }
        }
        const remoteUrl = await signMedia(
          item.media_url || item.meta.payload?.url || null,
        );
        if (!remoteUrl)
          throw new Error("The media could not be prepared for download.");
        const baseDirectory = FileSystem.documentDirectory;
        if (!baseDirectory)
          throw new Error("This device does not provide persistent storage.");
        const folder = `${baseDirectory}1go-chat-media/private/${chatId}/`;
        await FileSystem.makeDirectoryAsync(folder, { intermediates: true });
        const storedFileName =
          String(item.media_url || "")
            .split("?")[0]
            .split("/")
            .pop() || "";
        const fileName = String(
          item.meta.payload?.name ||
            (/\.[a-z0-9]{1,10}$/i.test(storedFileName)
              ? storedFileName
              : `${item.message_type}-${item.id}`),
        );
        const mimeType = getAttachmentMimeType(
          fileName,
          item.meta.payload?.mimeType,
        );
        const safeName = getSafeAttachmentName(fileName, mimeType);
        const extension = safeName.split(".").pop() || "bin";
        const destination = `${folder}${item.id}.${extension}`;
        const previous = await FileSystem.getInfoAsync(destination);
        let localUri = destination;
        if (!previous.exists) {
          const downloaded = await FileSystem.downloadAsync(
            remoteUrl,
            destination,
          );
          if (!downloaded?.uri)
            throw new Error("The media download did not complete.");
          localUri = downloaded.uri;
        }
        const info = await FileSystem.getInfoAsync(localUri);
        // Expo FileInfo is a discriminated union: `size` is only present when
        // the file exists. Narrow the shape before reading it.
        const downloadedSizeBytes =
          "size" in info && typeof info.size === "number" ? info.size : 0;
        const durable = await persistMediaForOffline(userId, {
          mediaKey: `private:${chatId}:${item.id}`,
          uri: localUri,
          mimeType,
          pinned: true,
        });
        localUri = durable.localUri;
        setMediaUrls((current) => ({ ...current, [item.id]: localUri }));
        updateMessagesAndCache((current: Message[]) =>
          current.map((message: Message) =>
            message.id === item.id
              ? {
                  ...message,
                  mediaSizeBytes:
                    downloadedSizeBytes || message.mediaSizeBytes || undefined,
                }
              : message,
          ),
        );
        const key = `${PRIVATE_MEDIA_CACHE_PREFIX}${currentUserRef.current}:${chatId}`;
        const raw = await AsyncStorage.getItem(key);
        const stored = raw ? JSON.parse(raw) : {};
        stored[item.id] = localUri;
        await AsyncStorage.setItem(key, JSON.stringify(stored));
        return localUri;
      } catch (error: any) {
        showNotice(
          "Download failed",
          error?.message || "Unable to download this attachment.",
          "danger",
        );
        return null;
      } finally {
        setMediaDownloading((current) => ({ ...current, [item.id]: false }));
      }
    },
    [chatId, mediaDownloading, mediaUrls, showNotice, updateMessagesAndCache],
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
        const safeName = getSafeAttachmentName(fileName, mimeType);
        // The download helper can return null when the transfer fails or is
        // already in progress, so include null in the local variable's type.
        let localUri: string | null | undefined = mediaUrls[item.id];
        if (!localUri || !(await FileSystem.getInfoAsync(localUri)).exists) {
          localUri = await downloadPrivateMedia(item);
        }
        if (!localUri || !localUri.trim()) {
          throw new Error("The attachment could not be downloaded.");
        }
        const resolvedLocalUri: string = localUri;
        const downloaded = { uri: resolvedLocalUri };

        if (Platform.OS === "android") {
          try {
            const contentUri = await FileSystem.getContentUriAsync(
              downloaded.uri,
            );
            if (typeof contentUri !== "string" || !contentUri) {
              throw new Error("The attachment URI could not be opened.");
            }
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
    [chatId, downloadPrivateMedia, mediaUrls, showNotice],
  );

  const renderItem = useCallback(
    ({ item }: { item: ListItem }) => {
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
      if (item.kind === "mediaGroup") {
        const first = item.messages[0];
        const own = first.sender_id === currentUserId;
        return (
          <View
            style={{
              width: "100%",
              alignItems: own ? "flex-end" : "flex-start",
              paddingHorizontal: 8,
              marginVertical: 3,
            }}
          >
            <PrivateMediaAlbumGrid
              items={item.messages}
              own={own}
              width={Math.min(screenWidth * 0.72, 300)}
              mediaUrls={mediaUrls}
              previewUrls={mediaPreviewUrls}
              downloading={mediaDownloading}
              onOpen={(items, index) => {
                setMediaAlbumIndex(index);
                setMediaAlbumViewer({ items, index });
              }}
              onLongPress={(selected) => setSelectedMessage(selected)}
              onDownload={(selected) => void downloadPrivateMedia(selected)}
            />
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
          viewOncePrimaryColor={colors.primary}
          timeFormat={timeFormat}
          mediaUrl={mediaUrls[message.id] || null}
          replyToViewOnce={Boolean(
            message.meta.replyToSnapshot?.viewOnce ||
            messages.some(
              (candidate) =>
                candidate.id ===
                  (message.meta.replyToId ||
                    message.meta.replyToSnapshot?.id) && candidate.view_once,
            ),
          )}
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
            } else if (authorId === currentUserId) {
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
          onDownload={(selected) => void downloadPrivateMedia(selected)}
          onRetrySend={(selected) => void retryPrivateTextMessage(selected)}
          downloadingMedia={Boolean(mediaDownloading[message.id])}
          mediaPreviewUri={mediaPreviewUrls[message.id] || null}
          onOpenVideo={(url, currentTime, wasPlaying) =>
            setVideoPreview({ uri: url, currentTime, autoPlay: wasPlaying })
          }
          onAudioPlaybackStart={() =>
            void cachePrivateVoiceNoteOffline(message)
          }
        />
      );
    },
    [
      messageColors,
      currentUserId,
      messages,
      timeFormat,
      mediaUrls,
      openSharedLocation,
      openSharedDocument,
      openViewOnce,
      downloadPrivateMedia,
      retryPrivateTextMessage,
      mediaDownloading,
      mediaPreviewUrls,
      cachePrivateVoiceNoteOffline,
      screenWidth,
    ],
  );

  const persistPrivateScrollPosition = useCallback(
    (event: any) => {
      if (!chatId || !currentUserRef.current) return;
      const offsetY = Number(event?.nativeEvent?.contentOffset?.y ?? 0);
      void saveFeedPosition(currentUserRef.current, `private_chat:${chatId}`, {
        itemId: null,
        offsetY: Math.max(0, offsetY),
      }).catch(() => undefined);
    },
    [chatId],
  );

  const onScroll = useCallback(
    (e: any) => {
      const { contentOffset, layoutMeasurement, contentSize } = e.nativeEvent;
      const distanceFromEnd =
        contentSize.height - (contentOffset.y + layoutMeasurement.height);
      setShowJump(distanceFromEnd > 220);
      const centerY = contentOffset.y + layoutMeasurement.height / 2;
      const index = listItems.findIndex(
        (item: ListItem) => item.kind === "message",
      );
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
                    // Animated.View's style type requires a concrete color string.
                    // Keep the indicator safe even if a custom theme returns null.
                    backgroundColor: String(colors.primary ?? "#2563EB"),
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
            keyExtractor={(item: ListItem) => item.id}
            renderItem={renderItem}
            onScroll={onScroll}
            onScrollEndDrag={persistPrivateScrollPosition}
            onMomentumScrollEnd={persistPrivateScrollPosition}
            onScrollBeginDrag={() => setUnreadMessageId(null)}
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
              if (!initialScrollDoneRef.current && listItems.length) {
                initialScrollDoneRef.current = true;
                requestAnimationFrame(() => {
                  const unreadIndex = unreadMessageId
                    ? listItems.findIndex((entry) => entry.kind === "unread")
                    : -1;
                  if (unreadIndex >= 0) {
                    listRef.current?.scrollToIndex({
                      index: unreadIndex,
                      animated: false,
                      viewPosition: 0.12,
                    });
                  } else if (
                    restoredChatScrollOffsetRef.current !== null &&
                    !chatScrollRestoreAppliedRef.current
                  ) {
                    chatScrollRestoreAppliedRef.current = true;
                    listRef.current?.scrollToOffset({
                      offset: Math.max(0, restoredChatScrollOffsetRef.current),
                      animated: false,
                    });
                    restoredChatScrollOffsetRef.current = null;
                  } else {
                    listRef.current?.scrollToEnd({ animated: false });
                  }
                });
              }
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
          <>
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
                onPress={openAttachmentSheet}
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
                onLongPress={
                  !canSend && !recording ? startRecording : undefined
                }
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
          </>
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
                {pendingMedia?.length && pendingMedia.length > 1
                  ? `${pendingMedia.length} media selected`
                  : pendingMedia?.[0]?.kind === "video"
                    ? "Video preview"
                    : "Photo preview"}
              </Text>

              {pendingMedia?.length === 1 &&
              pendingMedia[0].kind === "image" ? (
                <Pressable
                  onPress={() => openCropForPendingMedia(0)}
                  disabled={sending}
                  style={{
                    minWidth: 58,
                    height: 38,
                    borderRadius: 19,
                    paddingHorizontal: 10,
                    flexDirection: "row",
                    alignItems: "center",
                    justifyContent: "center",
                    gap: 5,
                    backgroundColor: colors.surface,
                    borderWidth: 1,
                    borderColor: colors.border,
                  }}
                >
                  <Ionicons
                    name="crop-outline"
                    size={17}
                    color={colors.textPrimary}
                  />
                  <Text
                    style={{
                      color: colors.textPrimary,
                      fontSize: 12,
                      fontWeight: "700",
                    }}
                  >
                    Crop
                  </Text>
                </Pressable>
              ) : (
                <View style={styles.cameraCircle} />
              )}
            </View>

            <View style={styles.mediaPreviewContent}>
              {pendingMedia?.length === 1 &&
              pendingMedia[0].kind === "image" ? (
                <Image
                  source={{ uri: pendingMedia[0].uri }}
                  style={styles.mediaPreviewImage}
                  resizeMode="contain"
                />
              ) : pendingMedia?.length === 1 &&
                pendingMedia[0].kind === "video" ? (
                <PreviewVideo uri={pendingMedia[0].uri} />
              ) : pendingMedia && pendingMedia.length > 1 ? (
                <ScrollView
                  contentContainerStyle={{
                    padding: 12,
                    flexDirection: "row",
                    flexWrap: "wrap",
                    gap: 8,
                    justifyContent: "center",
                  }}
                >
                  {pendingMedia.map((entry, index) => (
                    <View
                      key={`${entry.uri}-${index}`}
                      style={{
                        width: (screenWidth - 44) / 2,
                        height: 150,
                        borderRadius: 12,
                        overflow: "hidden",
                        backgroundColor: colors.surface,
                        alignItems: "center",
                        justifyContent: "center",
                      }}
                    >
                      {entry.kind === "image" ? (
                        <>
                          <Image
                            source={{ uri: entry.uri }}
                            style={{ width: "100%", height: "100%" }}
                            resizeMode="cover"
                          />
                          <Pressable
                            onPress={() => openCropForPendingMedia(index)}
                            disabled={sending}
                            style={{
                              position: "absolute",
                              right: 7,
                              bottom: 7,
                              flexDirection: "row",
                              alignItems: "center",
                              gap: 5,
                              borderRadius: 15,
                              paddingHorizontal: 10,
                              paddingVertical: 7,
                              backgroundColor: "rgba(11,18,32,0.88)",
                              borderWidth: 1,
                              borderColor: "rgba(255,255,255,0.22)",
                            }}
                          >
                            <Ionicons
                              name="crop-outline"
                              size={14}
                              color="#FFFFFF"
                            />
                            <Text
                              style={{
                                color: "#FFFFFF",
                                fontSize: 11,
                                fontWeight: "700",
                              }}
                            >
                              Crop
                            </Text>
                          </Pressable>
                        </>
                      ) : (
                        <Ionicons
                          name="videocam"
                          size={32}
                          color={colors.textSecondary}
                        />
                      )}
                    </View>
                  ))}
                </ScrollView>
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

      <PrivateImageCropModal
        visible={
          cropTargetIndex !== null && Boolean(pendingMedia?.[cropTargetIndex])
        }
        media={
          cropTargetIndex !== null
            ? (pendingMedia?.[cropTargetIndex] ?? null)
            : null
        }
        colors={messageColors}
        onCancel={() => setCropTargetIndex(null)}
        onApply={applyPendingImageCrop}
      />

      <Modal
        visible={attachmentVisible}
        transparent
        animationType="slide"
        statusBarTranslucent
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
                minHeight: "50%",
                maxHeight: "78%",
                paddingHorizontal: 18,
                paddingTop: 8,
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
            <Pressable
              onPress={toggleViewOnceMode}
              onLongPress={askToKeepViewOnceEnabled}
              delayLongPress={550}
              disabled={recording || sending}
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
                    : "The recipient can open this item once"}
                </Text>
              </View>
              <Ionicons
                name={viewOnceNext ? "checkmark-circle" : "ellipse-outline"}
                size={21}
                color={viewOnceNext ? colors.primary : colors.textSecondary}
              />
            </Pressable>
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
                      (
                        messageReactions[selectedMessage.id]?.[emoji] || []
                      ).includes(currentUserId),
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
            !selectedMessage.view_once &&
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
            {!selectedMessage?.view_once ? (
              <ActionRow
                icon="copy-outline"
                label="Copy"
                colors={colors}
                onPress={() => selectedMessage && copyMessage(selectedMessage)}
              />
            ) : null}
            {!selectedMessage?.view_once ? (
              <ActionRow
                icon="share-outline"
                label="Forward"
                colors={colors}
                onPress={() =>
                  selectedMessage && forwardMessage(selectedMessage)
                }
              />
            ) : null}
            {!selectedMessage?.view_once ? (
              <ActionRow
                icon="share-social-outline"
                label="Share text"
                colors={colors}
                onPress={() => selectedMessage && shareMessage(selectedMessage)}
              />
            ) : null}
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
                Chat options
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
        visible={Boolean(videoPreview)}
        transparent
        animationType="fade"
        statusBarTranslucent
        onRequestClose={() => setVideoPreview(null)}
      >
        <View style={styles.viewer}>
          <TouchableOpacity
            activeOpacity={0.8}
            onPress={() => setVideoPreview(null)}
            style={[styles.viewerClose, { top: Math.max(insets.top, 18) }]}
          >
            <Ionicons name="close" size={25} color="#FFFFFF" />
          </TouchableOpacity>
          {videoPreview ? (
            <PreviewVideo
              uri={videoPreview.uri}
              startAtSeconds={videoPreview.currentTime}
              autoPlay={videoPreview.autoPlay}
            />
          ) : null}
        </View>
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
                onMomentumScrollEnd={(event) =>
                  setMediaAlbumIndex(
                    Math.round(event.nativeEvent.contentOffset.x / screenWidth),
                  )
                }
                style={{ flex: 1, width: screenWidth }}
              >
                {mediaAlbumViewer.items.map((entry, index) => (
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
                      entry.message_type === "video" ? (
                        mediaUrls[entry.id] ? (
                          <PreviewVideo uri={mediaUrls[entry.id]} autoPlay />
                        ) : (
                          <Image
                            source={{ uri: mediaPreviewUrls[entry.id] || "" }}
                            style={{ width: "100%", height: "80%" }}
                            resizeMode="contain"
                          />
                        )
                      ) : (
                        <Image
                          source={{
                            uri:
                              mediaUrls[entry.id] ||
                              mediaPreviewUrls[entry.id] ||
                              "",
                          }}
                          style={{ width: "100%", height: "85%" }}
                          resizeMode="contain"
                          fadeDuration={0}
                        />
                      )
                    ) : null}
                  </View>
                ))}
              </ScrollView>
              {mediaAlbumViewer.items[mediaAlbumIndex] ? (
                <TouchableOpacity
                  activeOpacity={0.8}
                  onPress={() =>
                    void downloadPrivateMedia(
                      mediaAlbumViewer.items[mediaAlbumIndex],
                    )
                  }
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
                  }}
                  accessibilityRole="button"
                  accessibilityLabel="Download this media"
                >
                  <Ionicons name="download-outline" size={21} color="#FFFFFF" />
                </TouchableOpacity>
              ) : null}
            </>
          ) : null}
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
        visible={Boolean(viewOncePreview)}
        transparent
        animationType="fade"
        statusBarTranslucent
        onRequestClose={() => {
          const openedId = viewOncePreview?.id;
          setViewOncePreview(null);
          if (openedId)
            setMediaUrls((current) => {
              const next = { ...current };
              delete next[openedId];
              return next;
            });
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
                setMediaUrls((current) => {
                  const next = { ...current };
                  delete next[openedId];
                  return next;
                });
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
              {viewOncePreview.message_type === "image" ? (
                <Image
                  source={{ uri: mediaUrls[viewOncePreview.id] || "" }}
                  style={{ width: "100%", height: "78%" }}
                  resizeMode="contain"
                />
              ) : null}
              {viewOncePreview.message_type === "video" ? (
                <VideoBubble
                  uri={mediaUrls[viewOncePreview.id] || ""}
                  own={false}
                  colors={messageColors}
                />
              ) : null}
              {viewOncePreview.message_type === "audio" ? (
                <AudioBubble
                  uri={mediaUrls[viewOncePreview.id] || ""}
                  own={false}
                  colors={messageColors}
                  fallbackDuration={Number(
                    viewOncePreview.meta.payload?.audioDurationSeconds || 0,
                  )}
                />
              ) : null}
              {viewOncePreview.message_type === "text" &&
              viewOncePreview.meta.kind !== "document" &&
              viewOncePreview.meta.kind !== "location" ? (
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
                    {displayBody(viewOncePreview, true)}
                  </Text>
                </ScrollView>
              ) : null}
              {viewOncePreview.meta.kind === "document" ? (
                <Pressable
                  onPress={() => void openSharedDocument(viewOncePreview)}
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
                      {viewOncePreview.meta.payload?.name || "Document"}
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
              {viewOncePreview.meta.kind === "location" ? (
                <Pressable
                  onPress={() => {
                    const payload = viewOncePreview.meta.payload || {};
                    const url =
                      createMapsUrl(payload.latitude, payload.longitude) ||
                      payload.url;
                    if (typeof url === "string")
                      void openSharedLocation(
                        url,
                        payload.latitude,
                        payload.longitude,
                      );
                  }}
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
                      {viewOncePreview.meta.payload?.label ||
                        "Tap to open once"}
                    </Text>
                  </View>
                </Pressable>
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
            {chatWallpaperUrl ||
            chatWallpaperStoragePath ||
            chatBackgroundColor ? (
              <Pressable
                onPress={() => void removeChatWallpaper()}
                style={[
                  styles.wallpaperButton,
                  { borderColor: colors.border, marginTop: 9 },
                ]}
              >
                <Ionicons name="trash-outline" size={19} color={"#DC2626"} />
                <View style={{ flex: 1 }}>
                  <Text style={[styles.actionRowText, { color: "#DC2626" }]}>
                    Remove custom background
                  </Text>
                  <Text
                    style={[
                      styles.wallpaperSubtext,
                      { color: colors.textSecondary },
                    ]}
                  >
                    Restore the default chat appearance
                  </Text>
                </View>
              </Pressable>
            ) : null}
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
    <Pressable
      onPress={onPress}
      style={[styles.actionRow, { minHeight: 54, paddingVertical: 7 }]}
    >
      <View
        style={{
          width: 36,
          height: 36,
          borderRadius: 11,
          backgroundColor: colors.disabledBackground,
          alignItems: "center",
          justifyContent: "center",
          marginRight: 12,
        }}
      >
        <Ionicons
          name={icon}
          size={19}
          color={danger ? "#dc2626" : colors.textSecondary}
        />
      </View>
      <Text
        style={[
          styles.actionRowText,
          { color: danger ? "#dc2626" : colors.textPrimary, flex: 1 },
        ]}
      >
        {label}
      </Text>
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
  viewer: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#000000",
  },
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
  sheet: {
    width: "100%",
    minHeight: "50%",
    maxHeight: "78%",
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    padding: 18,
  },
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

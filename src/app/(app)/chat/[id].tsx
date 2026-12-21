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
  bootstrapPrivateChatFromServer,
  isPrivateChatBootstrapped,
  readPrivateChatDeletedMessageIds,
  readPrivateChatLocalMessages,
  readPrivateChatLocalMessagesBefore,
  migrateLegacyPrivateChatMessages,
  savePrivateChatHistoryPage,
  readPrivateChatLocalReactionsForMessages,
  readPrivateChatLocalMessage,
  readPrivateChatLocalReactions,
  readPrivateChatLocalReactionsForMessage,
  replacePrivateChatLocalReactionsForMessage,
  savePrivateChatLocalMessage,
  savePrivateChatLocalPreference,
  readPrivateChatLocalPreference,
  recoverPrivateChatFromServer,
  syncPrivateChatChanges,
  purgeExpiredPrivateChatLocalMessages,
  savePrivateChatLocalActivity,
} from "@/lib/offline/private-chat-sequence";
import { removeStoredMedia } from "@/lib/offline/media-storage";
import { getActiveThemeName, themes, type ThemeColors } from "@/theme/colors";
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

type PrivateChatPresence = {
  is_visible: boolean;
  is_online: boolean;
  last_seen_at: string | null;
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
  systemActivity?: Record<string, any> | null;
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
  expires_at?: string | null;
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
const MAX_MESSAGES = 1000;
const INITIAL_BOOTSTRAP_LIMIT = 300;
const OLDER_HISTORY_PAGE_SIZE = 100;
const CACHE_LIMIT = 20;
const privatePendingCancellationKey = (messageId: string) =>
  `private_message_cancelled:${messageId}`;
const PRIVATE_MEDIA_CACHE_PREFIX = "1go:private-chat-media:v1:";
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
  /** Optional note written by the person sharing this embedded post. */
  commentary?: string | null;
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
        const { data: memberRows, error: memberError } = await supabase
          .from("room_members")
          .select("room_id,status,left_at")
          .eq("user_id", userId)
          .in("room_id", roomIds);
        if (memberError) throw memberError;
        const joined = new Set(
          (memberRows ?? [])
            .filter((row: any) => {
              const status = String(row?.status ?? "").toLowerCase();
              return (
                row?.left_at == null &&
                (row?.status == null ||
                  status === "active" ||
                  status === "muted")
              );
            })
            .map((row: any) => String(row.room_id)),
        );
        // The room creator is an authorized room participant even when an
        // older room has no explicit creator row in room_members.
        const { data: roomRows, error: roomError } = await supabase
          .from("rooms")
          .select("id,creator_id")
          .in("id", roomIds);
        if (roomError) throw roomError;
        for (const roomRow of roomRows ?? []) {
          if (String((roomRow as any).creator_id ?? "") === userId) {
            joined.add(String((roomRow as any).id));
          }
        }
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
    currentProfile?: Profile | null;
    mediaUrls?: Record<string, string>;
    mediaPreviewUrls?: Record<string, string>;
    messages: Message[];
    savedAt: number;
  }
>();

type PrivateChatAppearance = {
  wallpaper_url: string | null;
  wallpaper_color: string | null;
  wallpaper_uri: string | null;
  wallpaper_media_key?: string | null;
  accent_color: string | null;
  doodle_mode?: "neutral" | "theme" | null;
};

const chatAppearanceCache = new Map<string, PrivateChatAppearance>();
const privateChatScrollPositionCache = new Map<string, number>();
// Preserve the last known peer presence during short chat navigation hops.
// The durable fallback is also stored in the existing encrypted SQLite preferences.
const privateChatPresenceCache = new Map<string, PrivateChatPresence>();
let activePrivateChatCacheUserId: string | null = null;

const privateChatCacheKey = (userId: string, chatId: string) =>
  `${userId}:${chatId}`;
const privateChatAppearanceKey = (userId: string, chatId: string) =>
  `${userId}:${chatId}`;

// Do not allow warm in-memory chat data from one signed-in account to be shown
// after an account switch. Durable records remain in their account-scoped DB.
void supabase.auth.onAuthStateChange((_event, session) => {
  const nextUserId = session?.user?.id ?? null;
  if (
    activePrivateChatCacheUserId &&
    nextUserId !== activePrivateChatCacheUserId
  ) {
    cache.clear();
    chatAppearanceCache.clear();
    privateChatScrollPositionCache.clear();
    privateChatPresenceCache.clear();
  }
  activePrivateChatCacheUserId = nextUserId;
});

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

function disappearingDurationLabel(seconds: number | null | undefined): string {
  const value = Number(seconds ?? 0);
  if (value === 86400) return "24 hours";
  if (value === 604800) return "7 days";
  if (value === 2592000) return "30 days";
  return "Off";
}

function disappearingActivityText(
  activity: Record<string, any>,
  actorName: string,
): string {
  const actor = actorName || "A participant";
  if (!activity.is_overridden) {
    return `${actor} reset the disappearing-message timer to each person's general default.`;
  }
  const nextDuration = Number(activity.duration_seconds ?? 0);
  const previousDuration = Number(activity.previous_duration_seconds ?? 0);
  const wasOverridden = Boolean(activity.previous_is_overridden);
  if (nextDuration === 0) {
    return `${actor} turned off disappearing messages.`;
  }
  if (!wasOverridden || previousDuration === 0) {
    return `${actor} turned on disappearing messages. New messages will disappear after ${disappearingDurationLabel(nextDuration)}.`;
  }
  return `${actor} changed the disappearing message duration to ${disappearingDurationLabel(nextDuration)}.`;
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

/** Read-receipt tint rules requested for the five 1Go themes.
 * Sent and delivered states continue to use the neutral grey receipt tint.
 */
function privateChatReadReceiptColor(themeName: string): string {
  switch (themeName) {
    case "electricAzure":
    case "royalViolet":
      return "#059669";
    case "deepTeal":
    case "coralEnergy":
    case "emeraldCurrent":
      return "#2563EB";
    default:
      return "#059669";
  }
}

function formatMessageDetailTimestamp(
  value: string | null | undefined,
  timeFormat: TimeFormatPreference,
): string {
  if (!value) return "--";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "--";
  return date.toLocaleString([], {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hour12: timeFormat === "12h",
  });
}

function extractSharedLinks(value: string): string[] {
  const matches = value.match(/(?:https?:\/\/|www\.)[^\s<>"']+/gi) ?? [];
  return matches
    .map((candidate) => candidate.replace(/[),.!?;:]+$/g, ""))
    .filter(Boolean)
    .map((candidate) =>
      /^https?:\/\//i.test(candidate) ? candidate : `https://${candidate}`,
    );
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
    meta: {
      ...decoded.meta,
      ...(row.local_meta && typeof row.local_meta === "object"
        ? row.local_meta
        : {}),
      ...(row.system_activity && typeof row.system_activity === "object"
        ? { systemActivity: row.system_activity }
        : {}),
    },
    expires_at: row.expires_at ?? null,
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
  icon = "play-circle-outline",
  previewUri,
}: {
  label: string;
  sizeBytes?: number | null;
  colors: MessageBubbleColors;
  own: boolean;
  onPress: () => void;
  icon?: any;
  previewUri?: string | null;
}) {
  const foreground = "#FFFFFF";
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`Open ${label}, ${formatPrivateMediaSize(sizeBytes)}`}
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
          source={{ uri: previewUri }}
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
        <Ionicons name={icon} size={19} color={foreground} />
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
        {`Tap to view ${label.toLowerCase()}`}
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
        <Text style={{ color: "#FFFFFF", fontSize: 11, fontWeight: "800" }}>
          {formatPrivateMediaSize(sizeBytes)}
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

type CropRect = { x: number; y: number; width: number; height: number };
type PrivateImageCropModalProps = {
  visible: boolean;
  media: PendingMedia | null;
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

function PrivateImageCropModal({
  visible,
  media,
  onCancel,
  onApply,
}: PrivateImageCropModalProps) {
  const [viewport, setViewport] = useState({ width: 0, height: 0 });
  const [sourceSize, setSourceSize] = useState({ width: 0, height: 0 });
  const [cropBox, setCropBox] = useState<CropRect | null>(null);
  const cropBoxRef = useRef<CropRect | null>(null);
  cropBoxRef.current = cropBox;
  const [processing, setProcessing] = useState(false);
  const dragOriginRef = useRef<{
    x: number;
    y: number;
    crop: CropRect;
    mode: CropDragMode;
  } | null>(null);

  useEffect(() => {
    if (!visible || !media || media.kind !== "image") return;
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
          let next: CropRect = { ...start };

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
  const [membershipState, setMembershipState] = useState<
    "checking" | "member" | "not_member" | "pending"
  >("checking");
  const [actionBusy, setActionBusy] = useState(false);

  const checkMembership = useCallback(async () => {
    const { data: authData, error: authError } = await supabase.auth.getUser();
    if (authError) throw authError;
    const userId = authData.user?.id;
    if (!userId) return "not_member" as const;

    const { data: member, error: memberError } = await supabase
      .from("room_members")
      .select("status,left_at")
      .eq("room_id", room.id)
      .eq("user_id", userId)
      .maybeSingle();
    if (memberError) throw memberError;

    const memberStatus = String(member?.status || "").toLowerCase();
    if (
      member &&
      member.left_at == null &&
      (member.status == null || ["active", "muted"].includes(memberStatus))
    ) {
      return "member" as const;
    }

    const { data: roomRecord, error: roomRecordError } = await supabase
      .from("rooms")
      .select("creator_id")
      .eq("id", room.id)
      .maybeSingle();
    if (roomRecordError) throw roomRecordError;
    if (String((roomRecord as any)?.creator_id ?? "") === userId) {
      return "member" as const;
    }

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
            "[1Go Private Chat] Shared-room membership check failed:",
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

      setMembershipState("member");
      // The room-membership activation trigger publishes the join event.
      // Avoid a client insert here so it cannot create a duplicate event.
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
          source={{ uri: room.imageUrl }}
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

const PrivateMediaAlbumGrid = memo(function PrivateMediaAlbumGrid({
  items,
  own,
  width,
  mediaUrls,
  previewUrls,
  onOpen,
  onLongPress,
  onReply,
}: {
  items: Message[];
  own: boolean;
  width: number;
  mediaUrls: Record<string, string>;
  previewUrls: Record<string, string>;
  onOpen: (items: Message[], index: number) => void;
  onLongPress: (item: Message) => void;
  onReply: (item: Message) => void;
}) {
  const count = items.length;
  const swipeStart = useRef({ x: 0, y: 0 });
  const swipeDistance = useRef(new Animated.Value(0)).current;
  const swipeReplyTriggered = useRef(false);
  const replyProgress = swipeDistance.interpolate({
    inputRange: [0, 6, 30],
    outputRange: [0, 0.5, 1],
    extrapolate: "clamp",
  });
  const mediaSwipeTranslation = swipeDistance.interpolate({
    inputRange: [0, 78],
    outputRange: [0, 44],
    extrapolate: "clamp",
  });
  const resetMediaSwipe = () => {
    Animated.spring(swipeDistance, {
      toValue: 0,
      useNativeDriver: false,
      tension: 170,
      friction: 19,
    }).start();
  };
  const swipeResponder = {
    onStartShouldSetResponderCapture: (event: any) => {
      swipeStart.current = {
        x: event.nativeEvent.pageX,
        y: event.nativeEvent.pageY,
      };
      return false;
    },
    onMoveShouldSetResponderCapture: (event: any) => {
      const dx = event.nativeEvent.pageX - swipeStart.current.x;
      const dy = event.nativeEvent.pageY - swipeStart.current.y;
      return dx > 8 && Math.abs(dx) > Math.abs(dy) * 1.15;
    },
    onResponderGrant: () => {
      swipeDistance.stopAnimation();
      swipeReplyTriggered.current = false;
      swipeDistance.setValue(0);
    },
    onResponderMove: (event: any) => {
      const dx = event.nativeEvent.pageX - swipeStart.current.x;
      const distance = Math.max(0, Math.min(78, dx));
      swipeDistance.setValue(distance);
      if (distance >= 18 && !swipeReplyTriggered.current) {
        swipeReplyTriggered.current = true;
        onReply(items[0]);
      }
    },
    onResponderRelease: () => {
      swipeReplyTriggered.current = false;
      resetMediaSwipe();
    },
    onResponderTerminate: () => {
      swipeReplyTriggered.current = false;
      resetMediaSwipe();
    },
  };
  const tileWidth = count === 2 ? (width - 3) / 2 : (width - 3) / 2;
  const tileHeight = count === 2 ? 148 : 116;
  return (
    <View {...swipeResponder} style={{ width, gap: 3, position: "relative" }}>
      <Animated.View
        style={{ transform: [{ translateX: mediaSwipeTranslation }] }}
      >
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 3 }}>
          {items.slice(0, 4).map((item, index) => {
            const preview = previewUrls[item.id] || null;
            const full = mediaUrls[item.id] || null;
            const imageUri =
              item.message_type === "image" ? full || preview : preview;
            const overflow = index === 3 && count > 4;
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
                    source={{ uri: imageUri }}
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
      </Animated.View>
      <Animated.View
        pointerEvents="none"
        style={{
          position: "absolute",
          left: 2,
          top: 0,
          bottom: 0,
          justifyContent: "center",
          alignItems: "center",
          opacity: replyProgress,
          transform: [
            {
              translateX: swipeDistance.interpolate({
                inputRange: [0, 78],
                outputRange: [18, 0],
                extrapolate: "clamp",
              }),
            },
          ],
        }}
      >
        <Ionicons
          name="arrow-undo"
          size={19}
          color={own ? "#FFFFFF" : "#D0D5DD"}
        />
        <Text
          style={{
            color: own ? "#FFFFFF" : "#D0D5DD",
            fontSize: 9,
            fontWeight: "700",
            marginTop: 1,
          }}
        >
          Reply
        </Text>
      </Animated.View>
    </View>
  );
});

function ReplyMediaThumbnail({
  uri,
  type,
  own,
  colors,
  size = 34,
}: {
  uri: string | null;
  type: string;
  own: boolean;
  colors: MessageBubbleColors;
  size?: number;
}) {
  const isVideo = type === "video";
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
        backgroundColor: own
          ? "rgba(255,255,255,.14)"
          : colors.disabledBackground,
      }}
    >
      {uri ? (
        <Image
          source={{ uri }}
          style={StyleSheet.absoluteFill}
          resizeMode="cover"
          fadeDuration={0}
        />
      ) : (
        <Ionicons
          name={isVideo ? "videocam-outline" : "image-outline"}
          size={Math.max(16, size * 0.52)}
          color={own ? "#FFFFFF" : colors.textSecondary}
        />
      )}
      {isVideo ? (
        <View
          pointerEvents="none"
          style={{
            position: "absolute",
            width: 17,
            height: 17,
            borderRadius: 9,
            backgroundColor: "rgba(0,0,0,.62)",
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <Ionicons name="play" size={9} color="#FFFFFF" />
        </View>
      ) : null}
    </View>
  );
}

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
  onOpenReply,
  highlightedReplyTarget = false,
  onImage,
  onLocation,
  onDocument,
  onOpenPost,
  onOpenAuthor,
  onOpenRoom,
  onOpenViewOnce,
  onOpenMedia,
  onOpenVideo,
  onRetrySend,
  onAudioPlaybackStart,
  mediaPreviewUri,
  replyPreviewUri,
  replyPreviewType,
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
  onOpenReply: (messageId: string) => void;
  highlightedReplyTarget?: boolean;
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
  onOpenMedia: (message: Message) => void;
  onOpenVideo: (
    item: Message,
    url: string,
    currentTime: number,
    wasPlaying: boolean,
  ) => void;
  onRetrySend: (message: Message) => void;
  onAudioPlaybackStart?: () => void;
  mediaPreviewUri?: string | null;
  replyPreviewUri?: string | null;
  replyPreviewType?: string | null;
}) {
  const gestureStart = useRef({ x: 0, y: 0 });
  const replyTriggered = useRef(false);
  const swipeDistance = useRef(new Animated.Value(0)).current;
  const replySwipeProgress = swipeDistance.interpolate({
    inputRange: [0, 6, 30],
    outputRange: [0, 0.5, 1],
    extrapolate: "clamp",
  });
  const replySwipeTranslation = swipeDistance.interpolate({
    inputRange: [0, 78],
    outputRange: [0, 44],
    extrapolate: "clamp",
  });
  const resetReplySwipe = useCallback(() => {
    Animated.spring(swipeDistance, {
      toValue: 0,
      useNativeDriver: false,
      tension: 170,
      friction: 19,
    }).start();
  }, [swipeDistance]);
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
  // The sender stores the source dimensions in message metadata. Use them on
  // the very first render so the row has its final geometry before the image
  // bytes arrive. Do not resize a visible row from Image.onLoad: doing so
  // changes the inverted FlatList content height and moves the reader's anchor.
  const imageSourceWidth = Number(item.meta?.payload?.width) || 0;
  const imageSourceHeight = Number(item.meta?.payload?.height) || 0;
  const imageFrame = useMemo(() => {
    const maxWidth = Math.min(viewportWidth * 0.72, 300);
    const maxHeight = 420;
    if (!imageSourceWidth || !imageSourceHeight) {
      // Older messages without dimension metadata retain one stable frame.
      // resizeMode="contain" still shows the complete image without cropping.
      return { width: maxWidth, height: 220 };
    }
    const ratio = imageSourceWidth / imageSourceHeight;
    let width = maxWidth;
    let height = width / ratio;
    if (height > maxHeight) {
      height = maxHeight;
      width = height * ratio;
    }
    return { width: Math.max(1, width), height: Math.max(1, height) };
  }, [imageSourceWidth, imageSourceHeight, viewportWidth]);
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
  const replyTargetMessageId = String(reply?.id || item.meta.replyToId || "");
  const replySourceIsViewOnce = Boolean(reply?.viewOnce || replyToViewOnce);
  const activity =
    item.message_type === "text" && item.meta.kind ? item.meta : null;

  // A short rightward swipe immediately reveals the reply affordance and
  // selects the target as soon as the gesture is intentional.
  const responder = useMemo(
    () => ({
      onStartShouldSetResponderCapture: (e: any) => {
        gestureStart.current = {
          x: e.nativeEvent.pageX,
          y: e.nativeEvent.pageY,
        };
        replyTriggered.current = false;
        return false;
      },
      onMoveShouldSetResponderCapture: (e: any) => {
        const dx = e.nativeEvent.pageX - gestureStart.current.x;
        const dy = e.nativeEvent.pageY - gestureStart.current.y;
        return dx > 8 && Math.abs(dx) > Math.abs(dy) * 1.15;
      },
      onResponderGrant: () => {
        swipeDistance.stopAnimation();
        replyTriggered.current = false;
        swipeDistance.setValue(0);
      },
      onResponderMove: (e: any) => {
        const dx = e.nativeEvent.pageX - gestureStart.current.x;
        const distance = Math.max(0, Math.min(78, dx));
        swipeDistance.setValue(distance);
        if (distance >= 18 && !replyTriggered.current) {
          replyTriggered.current = true;
          onReply(item);
        }
      },
      onResponderRelease: () => {
        replyTriggered.current = false;
        resetReplySwipe();
      },
      onResponderTerminate: () => {
        replyTriggered.current = false;
        resetReplySwipe();
      },
    }),
    [item, onReply, resetReplySwipe, swipeDistance],
  );

  const reactionPills = Object.entries(reactions).filter(
    ([, users]) => Array.isArray(users) && users.length,
  );

  return (
    <View
      {...responder}
      style={[
        styles.messageRow,
        own ? styles.rowOwn : styles.rowOther,
        { position: "relative" },
      ]}
    >
      <Animated.View
        style={{
          width: "100%",
          alignItems: own ? "flex-end" : "flex-start",
          transform: [{ translateX: replySwipeTranslation }],
        }}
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
          {item.meta.forwarded && !sharedPostMessage ? (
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
            <Pressable
              disabled={!replyTargetMessageId}
              onPress={() => {
                if (replyTargetMessageId) onOpenReply(replyTargetMessageId);
              }}
              accessibilityRole="button"
              accessibilityLabel={`Go to replied message from ${reply.senderName || "this conversation"}`}
              style={[
                styles.replyPreview,
                {
                  borderLeftColor: own
                    ? "rgba(255,255,255,.75)"
                    : colors.primary,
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
              {replySourceIsViewOnce ? (
                <Text
                  style={[
                    styles.replyBody,
                    {
                      color: own
                        ? "rgba(255,255,255,.78)"
                        : colors.textSecondary,
                    },
                  ]}
                  numberOfLines={1}
                >
                  View once
                </Text>
              ) : replyPreviewType === "image" ||
                replyPreviewType === "video" ? (
                <View
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 6,
                    marginTop: 3,
                  }}
                >
                  <ReplyMediaThumbnail
                    uri={replyPreviewUri || null}
                    type={replyPreviewType}
                    own={own}
                    colors={colors}
                    size={30}
                  />
                  {reply.body &&
                  reply.body !== "Photo" &&
                  reply.body !== "Video" ? (
                    <Text
                      style={[
                        styles.replyBody,
                        {
                          color: own
                            ? "rgba(255,255,255,.78)"
                            : colors.textSecondary,
                          marginTop: 0,
                          flexShrink: 1,
                        },
                      ]}
                      numberOfLines={1}
                    >
                      {reply.body}
                    </Text>
                  ) : null}
                </View>
              ) : (
                <Text
                  style={[
                    styles.replyBody,
                    {
                      color: own
                        ? "rgba(255,255,255,.78)"
                        : colors.textSecondary,
                    },
                  ]}
                  numberOfLines={1}
                >
                  {reply.body}
                </Text>
              )}
            </Pressable>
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
                  source={{ uri: mediaUrl }}
                  style={[styles.imageMessage, imageFrame]}
                  resizeMode="contain"
                  fadeDuration={0}
                />
              ) : (
                <Pressable
                  onPress={() => onOpenMedia(item)}
                  style={[
                    styles.imagePlaceholder,
                    imageFrame,
                    {
                      backgroundColor: own
                        ? "rgba(37,99,235,.14)"
                        : colors.disabledBackground,
                    },
                  ]}
                  accessibilityRole="button"
                  accessibilityLabel="Open photo"
                >
                  {mediaPreviewUri || item.meta.payload?.thumbnailUrl ? (
                    <Image
                      source={{
                        uri: mediaPreviewUri || item.meta.payload?.thumbnailUrl,
                      }}
                      style={[StyleSheet.absoluteFill, imageFrame]}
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
                </Pressable>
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
                  onOpenVideo(item, mediaUrl, currentTime, wasPlaying)
                }
              />
            ) : (
              <Pressable
                onPress={() => onOpenMedia(item)}
                style={[
                  styles.videoBubble,
                  {
                    backgroundColor: own
                      ? colors.primary
                      : colors.disabledBackground,
                    alignItems: "center",
                    justifyContent: "center",
                  },
                ]}
                accessibilityRole="button"
                accessibilityLabel="Open video"
              >
                <Ionicons name="videocam-outline" size={32} color="#FFFFFF" />
                <ActivityIndicator
                  size="small"
                  color="#FFFFFF"
                  style={{ marginTop: 9 }}
                />
              </Pressable>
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
                      color: own
                        ? "rgba(255,255,255,.75)"
                        : colors.textSecondary,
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
                      color: own
                        ? "rgba(255,255,255,.75)"
                        : colors.textSecondary,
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
                      : "document-outline"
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
                      color: own
                        ? "rgba(255,255,255,.75)"
                        : colors.textSecondary,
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
                      color: own
                        ? "rgba(255,255,255,.75)"
                        : colors.textSecondary,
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
            <Text
              style={{ color: "#DC2626", fontSize: 10.5, fontWeight: "700" }}
            >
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
                  style={[
                    styles.reactionCount,
                    { color: colors.textSecondary },
                  ]}
                >
                  {users.length}
                </Text>
              </View>
            ))}
          </View>
        ) : null}
      </Animated.View>
      <Animated.View
        pointerEvents="none"
        style={{
          position: "absolute",
          left: 3,
          top: 0,
          bottom: 0,
          justifyContent: "center",
          alignItems: "center",
          opacity: replySwipeProgress,
          transform: [
            {
              translateX: swipeDistance.interpolate({
                inputRange: [0, 78],
                outputRange: [18, 0],
                extrapolate: "clamp",
              }),
            },
          ],
        }}
      >
        <Ionicons name="arrow-undo" size={19} color={colors.primary} />
        <Text
          style={{
            color: colors.primary,
            fontSize: 9,
            fontWeight: "700",
            marginTop: 1,
          }}
        >
          Reply
        </Text>
      </Animated.View>
      {highlightedReplyTarget ? (
        <View
          pointerEvents="none"
          style={{
            position: "absolute",
            left: -8,
            right: -8,
            top: -3,
            bottom: -3,
            borderRadius: 14,
            borderWidth: 1,
            borderColor: `${colors.primary}70`,
            backgroundColor: `${colors.primary}18`,
          }}
        />
      ) : null}
    </View>
  );
});

function formatPrivateLastSeen(
  value: string,
  timeFormat: TimeFormatPreference,
): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Last seen recently";

  const now = new Date();
  const isSameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  const isYesterday =
    date.getFullYear() === yesterday.getFullYear() &&
    date.getMonth() === yesterday.getMonth() &&
    date.getDate() === yesterday.getDate();
  const time = date.toLocaleTimeString([], {
    hour: "numeric",
    minute: "2-digit",
    hour12: timeFormat === "12h",
  });

  if (isSameDay) return `Last seen today at ${time}`;
  if (isYesterday) return `Last seen yesterday at ${time}`;
  return `Last seen ${date.toLocaleDateString([], {
    month: "short",
    day: "numeric",
  })} at ${time}`;
}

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

export default function PrivateChatScreen() {
  const scheme = useColorScheme();
  const colors: ThemeColors =
    scheme === "dark" ? themes.electricAzure.dark : themes.electricAzure.light;
  const insets = useSafeAreaInsets();
  const { width: screenWidth, height: screenHeight } = useWindowDimensions();
  const routeParams = useLocalSearchParams<{
    id: string;
    userId?: string;
    peerId?: string;
    peerName?: string;
    peerUsername?: string;
    peerPhoto?: string;
    chatName?: string;
    chatCreatedAt?: string;
    hasMessages?: string;
  }>();
  const getRouteValue = (value: string | string[] | undefined) =>
    Array.isArray(value) ? (value[0] ?? "") : (value ?? "");
  const chatId = getRouteValue(routeParams.id);
  const routeUserId = getRouteValue(routeParams.userId);
  const routePeerId = getRouteValue(routeParams.peerId);
  const routePeerName = getRouteValue(routeParams.peerName);
  const routePeerUsername = getRouteValue(routeParams.peerUsername);
  const routePeerPhoto = getRouteValue(routeParams.peerPhoto);
  const routeChatName = getRouteValue(routeParams.chatName);
  const routeChatCreatedAt = getRouteValue(routeParams.chatCreatedAt);
  const routeHasMessages = getRouteValue(routeParams.hasMessages) === "1";
  const cacheUserId = routeUserId || activePrivateChatCacheUserId;
  const initialWarmCache =
    chatId && cacheUserId
      ? cache.get(privateChatCacheKey(cacheUserId, chatId))
      : undefined;
  const initialWarmAppearance =
    chatId && cacheUserId
      ? chatAppearanceCache.get(privateChatAppearanceKey(cacheUserId, chatId))
      : undefined;
  // Navigation from Messages carries the identity already visible in the
  // inbox. This gives the screen a real conversation header on its first
  // render; SQLite then supplies the locally stored message rows immediately.
  const cachedRoutePeer = initialWarmCache?.otherPerson ?? null;
  const hasRoutePeerIdentity = Boolean(
    routePeerId ||
    routePeerName ||
    routePeerUsername ||
    routePeerPhoto ||
    cachedRoutePeer?.id,
  );
  const routeProfile: Profile | null = hasRoutePeerIdentity
    ? {
        ...(cachedRoutePeer ?? {}),
        id: routePeerId || cachedRoutePeer?.id || "",
        display_name:
          routePeerName ||
          cachedRoutePeer?.display_name ||
          routePeerUsername ||
          cachedRoutePeer?.username ||
          "1Go User",
        username: routePeerUsername || cachedRoutePeer?.username || null,
        profile_photo_url:
          routePeerPhoto || cachedRoutePeer?.profile_photo_url || null,
      }
    : null;
  const initialPresenceCacheKey =
    cacheUserId && chatId ? privateChatCacheKey(cacheUserId, chatId) : null;
  const routeChat: Chat | null = chatId
    ? {
        id: chatId,
        chat_type: "private",
        name: routeChatName || null,
        image_url: null,
        created_by: null,
        created_at: routeChatCreatedAt || "",
      }
    : null;
  const [timeFormat, setTimeFormat] = useState<TimeFormatPreference>("12h");

  const [chat, setChat] = useState<Chat | null>(
    () => initialWarmCache?.chat ?? routeChat,
  );
  const [chatResolutionStatus, setChatResolutionStatus] = useState<
    "pending" | "found" | "not_found" | "error"
  >(() => (initialWarmCache?.chat || routeChat ? "found" : "pending"));
  const [otherPerson, setOtherPerson] = useState<Profile | null>(
    () => initialWarmCache?.otherPerson ?? routeProfile,
  );
  const [otherAvatarUrl, setOtherAvatarUrl] = useState<string | null>(
    () => initialWarmCache?.otherAvatarUrl ?? (routePeerPhoto || null),
  );
  const [currentUserId, setCurrentUserId] = useState<string | null>(
    () => routeUserId || null,
  );
  const displayCurrentUserId = routeUserId || currentUserId;
  const [authAccountEpoch, setAuthAccountEpoch] = useState(0);
  const hasReceivedAuthStateRef = useRef(false);
  const accountCacheKey =
    currentUserId && chatId ? privateChatCacheKey(currentUserId, chatId) : null;
  const [currentProfile, setCurrentProfile] = useState<Profile | null>(
    () => initialWarmCache?.currentProfile ?? null,
  );
  const [messages, setMessages] = useState<Message[]>(
    () => initialWarmCache?.messages ?? [],
  );
  const [localMessagesReady, setLocalMessagesReady] = useState<boolean>(() =>
    Boolean(initialWarmCache),
  );
  const [loadingOlderMessages, setLoadingOlderMessages] = useState(false);
  const [hasMoreHistory, setHasMoreHistory] = useState(
    (initialWarmCache?.messages.length ?? 0) >= INITIAL_BOOTSTRAP_LIMIT,
  );
  const olderHistoryInFlightRef = useRef(false);
  const olderHistoryCursorRef = useRef<{
    created_at: string;
    id: string;
  } | null>(null);
  const messagesRef = useRef<Message[]>([]);
  messagesRef.current = messages;
  const liveMessageSyncInFlightRef = useRef(false);
  const privateChatSyncRequestedRef = useRef(false);
  const pendingSequenceWakeRef = useRef(false);
  const reconcileLiveMessagesRef = useRef<(() => Promise<void>) | null>(null);
  const [viewOnceNext, setViewOnceNext] = useState(false);
  const [viewOncePersistent, setViewOncePersistent] = useState(false);
  const [viewOncePreview, setViewOncePreview] = useState<Message | null>(null);
  // Opening a conversation is navigation, not a loading state. Local SQLite
  // hydration and network reconciliation run behind the already-rendered chat.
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
        if (localDraft === null && legacyDraft !== null) {
          await setOfflinePreference(
            currentUserId,
            `private_draft:${chatId}`,
            legacyDraft,
          ).catch(() => undefined);
          await AsyncStorage.removeItem(key).catch(() => undefined);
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
    void setOfflinePreference(
      currentUserId,
      `private_draft:${chatId}`,
      value.trim() ? value : "",
    ).catch((error) =>
      console.warn("[1Go] Could not save private-chat draft:", error),
    );
  }, [chatId, currentUserId, messageText]);

  const [otherActivity, setOtherActivity] = useState<
    "typing" | "recording" | null
  >(null);
  const [otherPresence, setOtherPresence] =
    useState<PrivateChatPresence | null>(() =>
      initialPresenceCacheKey
        ? (privateChatPresenceCache.get(initialPresenceCacheKey) ?? null)
        : null,
    );
  const [localNetworkOnline, setLocalNetworkOnline] = useState(false);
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
  const [voiceDraft, setVoiceDraft] = useState<{
    uri: string;
    durationSeconds: number;
  } | null>(null);
  const [sendingVoiceDraft, setSendingVoiceDraft] = useState(false);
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
  const [highlightedReplyMessageId, setHighlightedReplyMessageId] = useState<
    string | null
  >(null);
  const replyHighlightTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );
  const pendingReplyNavigationIdRef = useRef<string | null>(null);
  const replyNavigationInProgressRef = useRef(false);
  const replyNavigationRetryRef = useRef(false);
  const [imagePreview, setImagePreview] = useState<string | null>(null);
  const [imagePreviewMessage, setImagePreviewMessage] =
    useState<Message | null>(null);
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
    message: Message;
  } | null>(null);
  const [searchVisible, setSearchVisible] = useState(false);
  const [searchText, setSearchText] = useState("");
  const [searchIndex, setSearchIndex] = useState(0);
  const [menuVisible, setMenuVisible] = useState(false);
  const [callPickerVisible, setCallPickerVisible] = useState(false);
  const [sharedContentVisible, setSharedContentVisible] = useState(false);
  const [sharedContentTab, setSharedContentTab] = useState<
    "media" | "links" | "documents"
  >("media");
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
  const [mediaUrls, setMediaUrls] = useState<Record<string, string>>(
    () => initialWarmCache?.mediaUrls ?? {},
  );
  const mediaUrlsRef = useRef(mediaUrls);
  mediaUrlsRef.current = mediaUrls;
  const mediaUrlCacheChatIdRef = useRef(
    currentUserId && chatId ? privateChatCacheKey(currentUserId, chatId) : null,
  );
  const [mediaPreviewUrls, setMediaPreviewUrls] = useState<
    Record<string, string>
  >(() => initialWarmCache?.mediaPreviewUrls ?? {});
  const mediaPreviewUrlsRef = useRef(mediaPreviewUrls);
  mediaPreviewUrlsRef.current = mediaPreviewUrls;
  const [mediaDownloading, setMediaDownloading] = useState<
    Record<string, boolean>
  >({});
  const [mediaDownloaded, setMediaDownloaded] = useState<
    Record<string, boolean>
  >({});
  const [unreadMessageId, setUnreadMessageId] = useState<string | null>(null);
  // Keep a per-account, per-chat position in memory so a quick reopen in the
  // same app session can resume immediately without waiting for a SQLite read.
  const initialScrollCacheKey =
    cacheUserId && chatId ? privateChatCacheKey(cacheUserId, chatId) : null;
  const initialWarmScrollOffset = initialScrollCacheKey
    ? privateChatScrollPositionCache.get(initialScrollCacheKey)
    : undefined;
  const initialScrollHasSavedPosition = initialWarmScrollOffset !== undefined;
  const initialScrollDoneRef = useRef(false);
  const hasSavedScrollPositionRef = useRef(initialScrollHasSavedPosition);
  const hasUserScrolledRef = useRef(false);
  const userScrollGestureActiveRef = useRef(false);
  // Keep the manual-scroll lock briefly after finger-up so async chat updates
  // cannot issue a competing scroll before Android starts momentum callbacks.
  const scrollGestureReleaseTimerRef = useRef<ReturnType<
    typeof setTimeout
  > | null>(null);
  const isAtLatestRef = useRef(
    initialWarmScrollOffset === undefined || initialWarmScrollOffset <= 40,
  );
  const [scrollPreferenceReady, setScrollPreferenceReady] = useState(
    initialScrollHasSavedPosition,
  );
  const [initialPositionReady, setInitialPositionReady] = useState(false);
  const savedScrollOffsetRef = useRef(initialWarmScrollOffset ?? 0);
  const scrollOffsetRef = useRef(initialWarmScrollOffset ?? 0);
  const scrollContentHeightRef = useRef(0);
  const scrollViewportHeightRef = useRef(0);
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
  const [disappearingMessagesVisible, setDisappearingMessagesVisible] =
    useState(false);
  const [savingDisappearingMessages, setSavingDisappearingMessages] =
    useState(false);
  const [disappearingMessagesReady, setDisappearingMessagesReady] =
    useState(false);
  const [globalDisappearingDuration, setGlobalDisappearingDuration] =
    useState(0);
  const [chatDisappearingSetting, setChatDisappearingSetting] = useState<{
    is_overridden: boolean;
    duration_seconds: number | null;
    changed_by?: string | null;
    updated_at?: string | null;
  }>({ is_overridden: false, duration_seconds: null });
  const [chatAccent, setChatAccent] = useState<string | null>(
    initialWarmAppearance?.accent_color ?? null,
  );
  const messageColors = useMemo<MessageBubbleColors>(
    () =>
      ({
        ...colors,
        primary: chatAccent ?? colors.primary,
      }) as MessageBubbleColors,
    [colors, chatAccent],
  );
  const [chatBackgroundColor, setChatBackgroundColor] = useState<string | null>(
    initialWarmAppearance?.wallpaper_color ?? null,
  );
  const [globalChatBackgroundColor, setGlobalChatBackgroundColor] =
    useState("auto");
  const [globalChatDoodleMode, setGlobalChatDoodleMode] = useState<
    "neutral" | "theme"
  >("neutral");
  const [chatDoodleMode, setChatDoodleMode] = useState<
    "neutral" | "theme" | null
  >(initialWarmAppearance?.doodle_mode ?? null);
  const effectiveChatDoodleMode = chatDoodleMode ?? globalChatDoodleMode;
  const effectiveChatBackgroundColor =
    chatBackgroundColor ??
    (globalChatBackgroundColor === "auto"
      ? scheme === "dark"
        ? "#202B3C"
        : "#F2F4F7"
      : globalChatBackgroundColor);
  const chatDoodleAppearanceMode = useMemo<"light" | "dark">(() => {
    const hex = /^#([0-9a-f]{6})$/i.exec(effectiveChatBackgroundColor || "");
    if (!hex) return scheme === "dark" ? "dark" : "light";
    const value = Number.parseInt(hex[1], 16);
    const red = (value >> 16) & 255;
    const green = (value >> 8) & 255;
    const blue = value & 255;
    const brightness = (0.2126 * red + 0.7152 * green + 0.0722 * blue) / 255;
    return brightness < 0.46 ? "dark" : "light";
  }, [effectiveChatBackgroundColor, scheme]);
  const [chatWallpaperUrl, setChatWallpaperUrl] = useState<string | null>(
    initialWarmAppearance?.wallpaper_uri ?? null,
  );
  const [chatWallpaperStoragePath, setChatWallpaperStoragePath] = useState<
    string | null
  >(initialWarmAppearance?.wallpaper_url ?? null);
  const [chatAppearanceReady, setChatAppearanceReady] = useState(
    Boolean(initialWarmAppearance),
  );
  const [notice, setNotice] = useState<NoticeState | null>(null);
  const noticeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [confirmDialog, setConfirmDialog] = useState<ConfirmState | null>(null);
  const [forwardVisible, setForwardVisible] = useState(false);
  const [forwardMessageTarget, setForwardMessageTarget] =
    useState<Message | null>(null);
  const [forwardTargets, setForwardTargets] = useState<ForwardTarget[]>([]);
  const [forwardSearch, setForwardSearch] = useState("");
  const [forwardLoading, setForwardLoading] = useState(false);
  const [messageReactions, setMessageReactions] = useState<ReactionMap>(() => {
    const initial: ReactionMap = {};
    for (const item of initialWarmCache?.messages ?? []) {
      if (item.meta?.reactions) initial[item.id] = item.meta.reactions;
    }
    return initial;
  });
  const reactionDataReadyRef = useRef(false);
  const persistedReactionSignaturesRef = useRef(new Map<string, string>());
  const localMessageWriteQueueRef = useRef<Promise<void>>(Promise.resolve());
  const localReactionWriteQueueRef = useRef<Promise<void>>(Promise.resolve());

  const listRef = useRef<FlatList<ListItem> | null>(null);
  useEffect(
    () => () => {
      if (scrollGestureReleaseTimerRef.current) {
        clearTimeout(scrollGestureReleaseTimerRef.current);
        scrollGestureReleaseTimerRef.current = null;
      }
    },
    [],
  );
  // The list is inverted: offset 0 is the newest message at the bottom.
  // Automatic callers may only follow the latest message when the reader is
  // already there and is not actively controlling the list. Explicit controls
  // (the down-arrow and Play chat) pass force=true.
  const scrollToLatest = useCallback((animated = true, force = false) => {
    if (
      !force &&
      (!initialScrollDoneRef.current ||
        userScrollGestureActiveRef.current ||
        !isAtLatestRef.current)
    ) {
      if (initialScrollDoneRef.current && !isAtLatestRef.current)
        setShowJump(true);
      return;
    }
    listRef.current?.scrollToOffset({ offset: 0, animated });
  }, []);
  const offlineCacheSignaturesRef = useRef<Map<string, string>>(new Map());
  const offlineCacheMessageRefsRef = useRef<Map<string, Message>>(new Map());
  const cameraRef = useRef<CameraView | null>(null);
  const audioRecorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);
  const [cameraPermission, requestCameraPermission] = useCameraPermissions();
  const [microphonePermission, requestMicrophonePermission] =
    useMicrophonePermissions();

  const currentUserRef = useRef<string | null>(routeUserId || null);

  useEffect(() => {
    const { data } = supabase.auth.onAuthStateChange((event, session) => {
      const nextUserId = session?.user?.id ?? null;
      // The Messages route already supplied the authenticated account ID. Some
      // Supabase client startups briefly emit INITIAL_SESSION with no session
      // while storage hydration finishes. Treating that transient null as a
      // sign-out cleared currentUserId for one render, so every existing message
      // was briefly classified as incoming/left-aligned. Only a real SIGNED_OUT
      // event may clear the route-provided identity.
      if (!nextUserId && routeUserId && event !== "SIGNED_OUT") return;
      const previousUserId = currentUserRef.current;
      const hasPriorAuthEvent = hasReceivedAuthStateRef.current;
      hasReceivedAuthStateRef.current = true;
      if (previousUserId !== nextUserId) {
        if (hasPriorAuthEvent) setAuthAccountEpoch((value) => value + 1);
        cache.clear();
        chatAppearanceCache.clear();
        privateChatScrollPositionCache.clear();
        privateChatPresenceCache.clear();
        currentUserRef.current = nextUserId;
        initialMessagesLoadedRef.current = false;
        initialScrollDoneRef.current = false;
        hasSavedScrollPositionRef.current = false;
        hasUserScrolledRef.current = false;
        userScrollGestureActiveRef.current = false;
        isAtLatestRef.current = false;
        if (scrollGestureReleaseTimerRef.current) {
          clearTimeout(scrollGestureReleaseTimerRef.current);
          scrollGestureReleaseTimerRef.current = null;
        }
        scrollOffsetRef.current = 0;
        savedScrollOffsetRef.current = 0;
        scrollContentHeightRef.current = 0;
        scrollViewportHeightRef.current = 0;
        setCurrentUserId(nextUserId);
        setChat(null);
        setOtherPerson(null);
        setOtherAvatarUrl(null);
        setCurrentProfile(null);
        setMessages([]);
        setMessageText("");
        setViewOnceNext(false);
        setViewOncePersistent(false);
        setViewOncePreview(null);
        setSelectedMessage(null);
        setReplyingTo(null);
        setEditingMessage(null);
        setEditVisible(false);
        setMessageReactions({});
        reactionDataReadyRef.current = false;
        persistedReactionSignaturesRef.current.clear();
        setPendingMedia(null);
        setCropTargetIndex(null);
        setMediaCaption("");
        setForwardVisible(false);
        setForwardMessageTarget(null);
        setForwardTargets([]);
        setActiveCall(null);
        setIncomingCall(null);
        setMediaUrls({});
        setMediaPreviewUrls({});
        setMediaDownloading({});
        setMediaDownloaded({});
        setUnreadMessageId(null);
        setChatAccent(null);
        setChatBackgroundColor(null);
        setChatDoodleMode(null);
        setChatWallpaperUrl(null);
        setChatWallpaperStoragePath(null);
        setChatAppearanceReady(false);
        setScrollPreferenceReady(false);
        setInitialPositionReady(false);
      }
    });
    return () => data.subscription.unsubscribe();
  }, [routeUserId]);
  const initialMessagesLoadedRef = useRef(false);
  const cancelledPendingMessageIdsRef = useRef<Set<string>>(new Set());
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

  useEffect(() => {
    if (!chatId || !currentUserId || !accountCacheKey) return;
    if (mediaUrlCacheChatIdRef.current !== accountCacheKey) {
      mediaUrlCacheChatIdRef.current = accountCacheKey;
      const nextCache = cache.get(accountCacheKey);
      setMediaUrls(nextCache?.mediaUrls ?? {});
      setMediaPreviewUrls(nextCache?.mediaPreviewUrls ?? {});
      return;
    }
    const existing = cache.get(accountCacheKey);
    if (!existing) return;
    cache.set(accountCacheKey, {
      ...existing,
      mediaUrls,
      mediaPreviewUrls,
      savedAt: Date.now(),
    });
  }, [chatId, currentUserId, accountCacheKey, mediaUrls, mediaPreviewUrls]);

  const updateMessagesAndCache = useCallback(
    (updater: (current: Message[]) => Message[]) => {
      setMessages((current) => {
        const refUserId = currentUserRef.current;
        if (currentUserId && refUserId && refUserId !== currentUserId) {
          return current;
        }
        const next = updater(current);
        const activeUserId = refUserId ?? currentUserId;
        if (chatId && activeUserId) {
          const key = privateChatCacheKey(activeUserId, chatId);
          const cached = cache.get(key);
          if (cached) {
            cache.set(key, {
              ...cached,
              messages: next,
              savedAt: Date.now(),
            });
          }
        }
        return next;
      });
    },
    [chatId, currentUserId],
  );

  // Persist only local pending rows here. Server-confirmed messages and every
  // later server mutation are written by the ordered-sync repository itself.
  // This makes an offline outgoing message survive process termination without
  // rewriting the rest of the conversation on every render.
  useEffect(() => {
    if (!chatId || !currentUserId || !initialMessagesLoadedRef.current) return;
    const pending = messages.filter(
      (item) =>
        !item.view_once &&
        (item.optimistic || Boolean(item.deliveryStatus) || item.meta?.deleted),
    );
    if (!pending.length) return;
    localMessageWriteQueueRef.current = localMessageWriteQueueRef.current
      .catch(() => undefined)
      .then(async () => {
        for (const message of pending) {
          await savePrivateChatLocalMessage(currentUserId, chatId, message);
        }
      })
      .catch((error) =>
        console.warn(
          "[1Go Offline] Pending private message could not be persisted:",
          error,
        ),
      );
  }, [chatId, currentUserId, messages]);

  // Reactions are persisted by message ID. Only a changed message's reaction
  // rows are replaced; other messages and the message history are untouched.
  useEffect(() => {
    if (!chatId || !currentUserId || !reactionDataReadyRef.current) return;
    const entries = Object.entries(messageReactions);
    for (const [messageId, emojiMap] of entries) {
      const rows = Object.entries(emojiMap || {}).flatMap(([emoji, users]) =>
        (users || []).map((user_id) => ({ user_id, emoji })),
      );
      const signature = JSON.stringify(rows);
      if (persistedReactionSignaturesRef.current.get(messageId) === signature)
        continue;
      localReactionWriteQueueRef.current = localReactionWriteQueueRef.current
        .catch(() => undefined)
        .then(async () => {
          await replacePrivateChatLocalReactionsForMessage(
            currentUserId,
            chatId,
            messageId,
            rows,
          );
          persistedReactionSignaturesRef.current.set(messageId, signature);
        })
        .catch((error) =>
          console.warn(
            "[1Go Offline] Private reaction persistence failed:",
            error,
          ),
        );
    }
  }, [chatId, currentUserId, messageReactions]);

  // SQLite is the durable primary cache. AsyncStorage remains as a migration
  // fallback for snapshots created by earlier 1Go versions.
  useEffect(() => {
    if (!chatId || !currentUserId) return;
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
            currentProfile,
          },
        );
      } catch (error) {
        console.warn("[1Go Offline] Private chat cache write skipped:", error);
      }
    })();
  }, [
    chatId,
    currentUserId,
    chat,
    otherPerson,
    otherAvatarUrl,
    currentProfile,
  ]);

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

  const expireVisibleMessages = useCallback(async () => {
    const userId = currentUserRef.current || currentUserId || routeUserId;
    if (!chatId || !userId) return;
    const now = Date.now();
    const expired = messagesRef.current.filter(
      (message) =>
        Boolean(message.expires_at) &&
        Number.isFinite(Date.parse(String(message.expires_at))) &&
        Date.parse(String(message.expires_at)) <= now &&
        !message.view_once,
    );
    if (!expired.length) return;
    const expiredIds = new Set(expired.map((message) => message.id));
    // Hide content immediately, then tombstone the durable local rows and
    // remove their downloaded offline copies.
    updateMessagesAndCache((current) =>
      current.filter((message) => !expiredIds.has(message.id)),
    );
    setMediaUrls((current) => {
      const next = { ...current };
      for (const id of expiredIds) delete next[id];
      return next;
    });
    setMediaDownloaded((current) => {
      const next = { ...current };
      for (const id of expiredIds) delete next[id];
      return next;
    });
    await purgeExpiredPrivateChatLocalMessages(userId, chatId).catch((error) =>
      console.warn(
        "[1Go] Expired private messages could not be purged from local storage:",
        error,
      ),
    );
    await Promise.all(
      expired.map((message) =>
        removeStoredMedia(userId, `private:${chatId}:${message.id}`).catch(
          () => undefined,
        ),
      ),
    );
    const network = await getOfflineNetworkState().catch(() => ({
      isOnline: false,
    }));
    if (network.isOnline) {
      // Server-side cleanup appends ordered tombstones before returning changes.
      void syncPrivateChatChanges(userId, chatId).catch((error) =>
        console.warn(
          "[1Go] Expiry tombstones could not be synchronized yet:",
          error,
        ),
      );
    }
  }, [chatId, currentUserId, routeUserId, updateMessagesAndCache]);

  useEffect(() => {
    void expireVisibleMessages();
    const pendingExpiryTimes = messages
      .filter((message) => message.expires_at && !message.view_once)
      .map((message) => Date.parse(String(message.expires_at)))
      .filter((value) => Number.isFinite(value) && value > Date.now());
    if (!pendingExpiryTimes.length) return;
    const nextExpiry = Math.min(...pendingExpiryTimes);
    const delay = Math.max(
      0,
      Math.min(nextExpiry - Date.now() + 50, 2_147_000_000),
    );
    const timeout = setTimeout(() => void expireVisibleMessages(), delay);
    return () => clearTimeout(timeout);
  }, [messages, expireVisibleMessages]);

  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") void expireVisibleMessages();
    });
    return () => subscription.remove();
  }, [expireVisibleMessages]);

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

  useEffect(() => {
    const userId = currentUserId || routeUserId;
    if (!chatId || !userId) return;
    let active = true;
    setDisappearingMessagesReady(false);

    const load = async () => {
      let cachedGlobal: number | null = null;
      let cachedChat: any = null;
      try {
        const [localGlobal, localChat, settingsSnapshot] = await Promise.all([
          readPrivateChatLocalPreference<number>(
            userId,
            chatId,
            "disappearing_messages_global_default",
          ).catch(() => null),
          readPrivateChatLocalPreference<any>(
            userId,
            chatId,
            "disappearing_messages_setting",
          ).catch(() => null),
          getCachedRecord<any>(
            userId,
            "settings_detail_v1",
            "user-settings",
          ).catch(() => null),
        ]);
        const snapshotSettings = settingsSnapshot?.data ?? null;
        // The settings snapshot is refreshed immediately when the general
        // default changes. Prefer it over the per-chat fallback cache so an
        // older value saved by this conversation cannot mask a newer default.
        cachedGlobal = Number(
          snapshotSettings?.disappearing_messages_duration_seconds ??
            localGlobal ??
            0,
        );
        cachedChat = localChat;
        if (active) {
          setGlobalDisappearingDuration(cachedGlobal);
          if (cachedChat)
            setChatDisappearingSetting({
              is_overridden: Boolean(cachedChat.is_overridden),
              duration_seconds:
                cachedChat.duration_seconds == null
                  ? null
                  : Number(cachedChat.duration_seconds),
              changed_by: cachedChat.changed_by ?? null,
              updated_at: cachedChat.updated_at ?? null,
            });
        }
      } catch (error) {
        console.warn(
          "[1Go] Local disappearing-message settings could not be read:",
          error,
        );
      }

      const network = await getOfflineNetworkState().catch(() => ({
        isOnline: false,
      }));
      if (!active) return;
      if (!network.isOnline) {
        setDisappearingMessagesReady(true);
        return;
      }

      try {
        const [globalResult, chatResult] = await Promise.all([
          (supabase as any)
            .from("user_settings")
            .select("disappearing_messages_duration_seconds")
            .eq("user_id", userId)
            .maybeSingle(),
          (supabase as any)
            .from("private_chat_disappearing_settings")
            .select("is_overridden,duration_seconds,changed_by,updated_at")
            .eq("chat_id", chatId)
            .maybeSingle(),
        ]);
        if (globalResult.error) throw globalResult.error;
        if (chatResult.error) throw chatResult.error;
        if (!active) return;
        const globalDuration = Number(
          globalResult.data?.disappearing_messages_duration_seconds ?? 0,
        );
        const chatSetting = chatResult.data
          ? {
              is_overridden: Boolean(chatResult.data.is_overridden),
              duration_seconds:
                chatResult.data.duration_seconds == null
                  ? null
                  : Number(chatResult.data.duration_seconds),
              changed_by: chatResult.data.changed_by ?? null,
              updated_at: chatResult.data.updated_at ?? null,
            }
          : {
              is_overridden: false,
              duration_seconds: null,
              changed_by: null,
              updated_at: null,
            };
        setGlobalDisappearingDuration(globalDuration);
        setChatDisappearingSetting(chatSetting);
        await Promise.all([
          savePrivateChatLocalPreference(
            userId,
            chatId,
            "disappearing_messages_global_default",
            globalDuration,
          ),
          savePrivateChatLocalPreference(
            userId,
            chatId,
            "disappearing_messages_setting",
            chatSetting,
          ),
        ]);
      } catch (error) {
        console.warn(
          "[1Go] Server disappearing-message settings could not be refreshed:",
          error,
        );
      } finally {
        if (active) setDisappearingMessagesReady(true);
      }
    };

    void load();
    return () => {
      active = false;
    };
  }, [chatId, currentUserId, routeUserId]);

  const changeDisappearingMessagesSetting = useCallback(
    async (durationSeconds: number | null) => {
      const userId = currentUserRef.current || currentUserId;
      if (!chatId || !userId || savingDisappearingMessages) return;
      const network = await getOfflineNetworkState().catch(() => ({
        isOnline: false,
      }));
      if (!network.isOnline) {
        showNotice(
          "Internet connection required",
          "Reconnect before changing the shared timer so both people receive the same setting.",
          "warning",
        );
        return;
      }

      setSavingDisappearingMessages(true);
      try {
        const { data, error } = await (supabase as any).rpc(
          "set_private_chat_disappearing_setting",
          { p_chat_id: chatId, p_duration_seconds: durationSeconds },
        );
        if (error) throw error;
        if (!data || typeof data !== "object") {
          throw new Error("The server did not return the updated chat timer.");
        }

        const nextSetting = {
          is_overridden: Boolean(data.is_overridden),
          duration_seconds:
            data.duration_seconds == null
              ? null
              : Number(data.duration_seconds),
          changed_by: data.changed_by ?? userId,
          updated_at: data.updated_at ?? new Date().toISOString(),
        };
        setChatDisappearingSetting(nextSetting);
        await savePrivateChatLocalPreference(
          userId,
          chatId,
          "disappearing_messages_setting",
          nextSetting,
        );

        // The RPC commits the timer and its ordered activity event atomically.
        // Save the returned event locally first so the notice is visible even
        // when sequence catch-up needs to recover; ordered sync later replaces
        // the same stable activity ID rather than creating a duplicate.
        if (data.activity && typeof data.activity === "object") {
          await savePrivateChatLocalActivity(
            userId,
            chatId,
            data.activity,
          ).catch((localError) => {
            console.warn(
              "[1Go] The timer changed, but its activity could not be cached locally yet:",
              localError,
            );
          });
        }

        let syncRecovered = true;
        try {
          await syncPrivateChatChanges(userId, chatId);
        } catch (syncError) {
          syncRecovered = false;
          console.warn(
            "[1Go] Timer change committed; ordered activity sync will retry:",
            syncError,
          );
        }

        const localRows = await readPrivateChatLocalMessages(
          userId,
          chatId,
          MAX_MESSAGES,
        );
        const activityMessages = localRows
          .filter((row) => row?.message_type === "system_activity")
          .map((row) =>
            normalizeMessage(
              row,
              row.system_activity?.actor_id === userId
                ? currentProfile
                : otherPerson,
            ),
          );
        updateMessagesAndCache((current) => {
          const byId = new Map<string, Message>(
            current
              .filter((item) => item.message_type !== "system_activity")
              .map((item) => [item.id, item]),
          );
          for (const activity of activityMessages)
            byId.set(activity.id, activity);
          return [...byId.values()].sort(
            (a, b) =>
              a.created_at.localeCompare(b.created_at) ||
              a.id.localeCompare(b.id),
          );
        });
        setDisappearingMessagesVisible(false);
        if (!syncRecovered) {
          showNotice(
            "Timer updated",
            "The shared setting has been saved. Its chat activity will finish syncing when chat synchronization recovers.",
            "warning",
          );
        }
      } catch (error) {
        showNotice(
          "Could not change disappearing messages",
          error instanceof Error ? error.message : "Please try again.",
          "danger",
        );
      } finally {
        setSavingDisappearingMessages(false);
      }
    },
    [
      chatId,
      currentProfile,
      currentUserId,
      otherPerson,
      savingDisappearingMessages,
      showNotice,
      updateMessagesAndCache,
    ],
  );

  const showConfirm = useCallback(
    (state: ConfirmState) => setConfirmDialog(state),
    [],
  );

  const openOtherProfile = useCallback(async () => {
    let peerId = String(
      otherPerson?.id || routePeerId || initialWarmCache?.otherPerson?.id || "",
    ).trim();

    if (!peerId && chatId) {
      const activeUserId =
        currentUserRef.current || currentUserId || routeUserId;
      if (activeUserId) {
        try {
          const localMeta = await getCachedRecord<{ otherPerson?: Profile }>(
            activeUserId,
            `private_chat_meta:${chatId}`,
            "meta",
          );
          peerId = String(localMeta?.data?.otherPerson?.id || "").trim();
        } catch {
          // Continue to the membership lookup when local metadata is unavailable.
        }

        if (!peerId) {
          try {
            const localMessages = await readPrivateChatLocalMessages(
              activeUserId,
              chatId,
              MAX_MESSAGES,
            );
            peerId = String(
              localMessages.find(
                (message: any) =>
                  message.sender_id && message.sender_id !== activeUserId,
              )?.sender_id || "",
            ).trim();
          } catch {
            // A chat with no locally stored messages may still need the server lookup.
          }
        }

        if (!peerId) {
          try {
            const network = await getOfflineNetworkState();
            if (network.isOnline) {
              const { data, error } = await (supabase as any)
                .from("private_chat_members")
                .select("user_id")
                .eq("chat_id", chatId)
                .neq("user_id", activeUserId)
                .limit(1)
                .maybeSingle();
              if (error) throw error;
              peerId = String(data?.user_id || "").trim();
            }
          } catch (error) {
            console.warn(
              "[1Go] Could not resolve the private-chat profile:",
              error,
            );
          }
        }
      }
    }

    if (!peerId) {
      showNotice(
        "Profile unavailable",
        "This person's profile is not saved on this device yet.",
        "info",
      );
      return;
    }

    setMenuVisible(false);
    router.push(`/(app)/profile/${peerId}` as any);
  }, [
    otherPerson?.id,
    routePeerId,
    initialWarmCache?.otherPerson?.id,
    chatId,
    currentUserId,
    routeUserId,
    showNotice,
  ]);

  const openPeerAvatar = useCallback(async () => {
    const candidates = [
      profileAvatar(otherPerson),
      routePeerPhoto,
      otherAvatarUrl,
    ].filter((value): value is string => Boolean(value));
    let imageUri: string | null = null;

    for (const candidate of candidates) {
      if (/^(https?:|file:|content:|data:)/i.test(candidate)) {
        imageUri = candidate;
        break;
      }
      imageUri = await resolveProfileImage(candidate).catch(() => null);
      if (imageUri) break;
    }

    if (!imageUri) {
      showNotice(
        "Photo unavailable",
        "This profile photo could not be opened.",
        "info",
      );
      return;
    }

    setOtherAvatarUrl(imageUri);
    setImagePreviewMessage(null);
    setImagePreview(imageUri);
  }, [
    otherPerson?.profile_photo_url,
    routePeerPhoto,
    otherAvatarUrl,
    showNotice,
  ]);

  useFocusEffect(
    useCallback(() => {
      let active = true;
      chatScreenFocusedRef.current = true;
      viewAnnouncementSentForFocusRef.current = false;
      publishChatViewed();
      void reconcileLiveMessagesRef.current?.();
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

  useEffect(() => {
    if (!chatId || !currentUserId) {
      setOtherPresence(null);
      return;
    }
    const peerId = String(otherPerson?.id || routePeerId || "").trim();
    const presenceKey = privateChatCacheKey(currentUserId, chatId);
    if (!peerId) {
      setOtherPresence(privateChatPresenceCache.get(presenceKey) ?? null);
      return;
    }

    let active = true;
    let timer: ReturnType<typeof setInterval> | null = null;
    const durablePreferenceKey = `private_chat_presence:${chatId}`;

    const applyPresence = (nextPresence: PrivateChatPresence) => {
      const previous = privateChatPresenceCache.get(presenceKey);
      const unchanged = Boolean(
        previous &&
        previous.is_visible === nextPresence.is_visible &&
        previous.is_online === nextPresence.is_online &&
        previous.last_seen_at === nextPresence.last_seen_at,
      );
      if (unchanged) return;

      privateChatPresenceCache.set(presenceKey, nextPresence);
      setOtherPresence(nextPresence);
      // Keep only privacy-approved presence metadata in the existing encrypted
      // SQLite preference store. Never persist a stale "online" state, and do
      // not write again on every unchanged 30-second heartbeat.
      void setOfflinePreference(currentUserId, durablePreferenceKey, {
        is_visible: nextPresence.is_visible,
        last_seen_at: nextPresence.last_seen_at,
      }).catch((error) =>
        console.warn(
          "[1Go Presence] Could not save last-seen preference:",
          error,
        ),
      );
    };

    // Warm the header from the encrypted local preference before asking Supabase.
    const warmPresence = privateChatPresenceCache.get(presenceKey);
    if (warmPresence) {
      setOtherPresence(warmPresence);
    } else {
      void getOfflinePreference<{
        is_visible?: boolean;
        last_seen_at?: string | null;
      } | null>(currentUserId, durablePreferenceKey, null)
        .then((saved) => {
          if (!active || !saved) return;
          const restored: PrivateChatPresence = {
            is_visible: Boolean(saved.is_visible),
            is_online: false,
            last_seen_at:
              typeof saved.last_seen_at === "string"
                ? saved.last_seen_at
                : null,
          };
          privateChatPresenceCache.set(presenceKey, restored);
          setOtherPresence((current) => current ?? restored);
        })
        .catch(() => undefined);
    }

    const refreshPresence = async () => {
      if (!active || AppState.currentState !== "active") return;
      const network = await getOfflineNetworkState().catch(() => ({
        isOnline: false,
      }));
      if (!network.isOnline) return;
      try {
        const { data, error } = await (supabase as any).rpc(
          "get_private_chat_presence",
          {
            p_chat_id: chatId,
            p_target_user_id: peerId,
          },
        );
        if (error) throw error;
        const row = Array.isArray(data) ? data[0] : data;
        if (!active) return;
        if (!row) {
          applyPresence({
            is_visible: false,
            is_online: false,
            last_seen_at: null,
          });
          return;
        }

        const previous = privateChatPresenceCache.get(presenceKey);
        const nextPresence: PrivateChatPresence = {
          is_visible: Boolean(row.is_visible),
          is_online: Boolean(row.is_online),
          // Preserve the last recorded time while the peer is online; the UI
          // shows "Online" and can still fall back to this value offline.
          last_seen_at: row.is_online
            ? (previous?.last_seen_at ?? null)
            : typeof row.last_seen_at === "string"
              ? row.last_seen_at
              : null,
        };
        applyPresence(nextPresence);
      } catch (error) {
        if (active) {
          console.warn(
            "[1Go Presence] Could not load private chat presence:",
            error,
          );
        }
      }
    };

    const stop = () => {
      if (timer) clearInterval(timer);
      timer = null;
    };
    const start = async () => {
      stop();
      const network = await getOfflineNetworkState().catch(() => ({
        isOnline: false,
      }));
      if (!active || !network.isOnline || AppState.currentState !== "active")
        return;
      void refreshPresence();
      timer = setInterval(() => void refreshPresence(), 30_000);
    };

    const appStateSubscription = AppState.addEventListener(
      "change",
      (state) => {
        if (state === "active") void start();
        else stop();
      },
    );
    const networkSubscription = subscribeToOfflineNetwork((state) => {
      if (state.isOnline) void start();
      else stop();
    });

    if (AppState.currentState === "active") void start();

    return () => {
      active = false;
      stop();
      appStateSubscription.remove();
      networkSubscription();
    };
  }, [chatId, currentUserId, routePeerId, otherPerson?.id]);

  useEffect(() => {
    if (otherAvatarUrl || routePeerPhoto) return;
    const source = profileAvatar(otherPerson);
    if (!source) return;
    let active = true;
    void resolveProfileImage(source)
      .then((resolved) => {
        if (active && resolved) setOtherAvatarUrl(resolved);
      })
      .catch((error) => {
        console.warn(
          "[1Go] Could not resolve the chat header profile photo:",
          error,
        );
      });
    return () => {
      active = false;
    };
  }, [
    otherPerson?.id,
    otherPerson?.profile_photo_url,
    otherAvatarUrl,
    routePeerPhoto,
  ]);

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
    setMediaDownloaded({});
    previewAttemptedRef.current.clear();
  }, [chatId, currentUserId]);

  useEffect(() => {
    let active = true;
    const pending = messages.filter(
      (message) =>
        message.message_type === "image" &&
        !message.view_once &&
        !mediaUrls[message.id] &&
        !mediaPreviewUrls[message.id] &&
        Boolean(message.media_url) &&
        !previewAttemptedRef.current.has(message.id),
    );
    pending.forEach((message) => previewAttemptedRef.current.add(message.id));
    if (!pending.length || !chatId || !currentUserRef.current) {
      return () => {
        active = false;
      };
    }

    void (async () => {
      const updates: Record<string, string> = {};
      await Promise.all(
        pending.map(async (message) => {
          try {
            const objectPath = storagePathFromValue(
              String(message.media_url || ""),
              STORAGE_BUCKET,
            );
            if (!objectPath || /^https?:\/\//i.test(objectPath)) return;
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
            if (!error && data?.signedUrl) {
              updates[message.id] = data.signedUrl;
            }
          } catch {
            // A preview is optional; the full attachment remains user-downloadable.
          }
        }),
      );
      if (active && Object.keys(updates).length) {
        setMediaPreviewUrls((current) => ({ ...current, ...updates }));
      }
    })();

    return () => {
      active = false;
    };
  }, [messages, mediaUrls, mediaPreviewUrls, chatId]);

  const hydrateMedia = useCallback(
    async (items: Message[]) => {
      if (!currentUserRef.current || !chatId || !items.length) return;
      try {
        const userId = currentUserRef.current;
        const durableRestored: Record<string, string> = {};
        const pendingSenderRestored: Record<string, string> = {};
        await Promise.all(
          items
            .filter((item) => !item.view_once)
            .map(async (item) => {
              try {
                const durable = await getStoredMedia(
                  userId,
                  `private:${chatId}:${item.id}`,
                );
                if (durable) {
                  durableRestored[item.id] = durable.localUri;
                  return;
                }

                // A sender's own attachment may still be waiting in the outbox.
                // Restore that retained source immediately; the sync handler
                // promotes it to the permanent private:<chat>:<message> key once
                // the server insert succeeds.
                if (String(item.sender_id) === userId) {
                  const pending = await getStoredMedia(
                    userId,
                    `private-pending-upload:${chatId}:${item.id}`,
                  );
                  if (pending)
                    pendingSenderRestored[item.id] = pending.localUri;
                }
              } catch {
                // SQLite may not yet be available in Expo Go or before the native rebuild.
              }
            }),
        );
        if (Object.keys(durableRestored).length) {
          setMediaUrls((current) => ({ ...current, ...durableRestored }));
          setMediaDownloaded((current) => ({
            ...current,
            ...Object.fromEntries(
              Object.keys(durableRestored).map((id) => [id, true]),
            ),
          }));
        }
        if (Object.keys(pendingSenderRestored).length) {
          setMediaUrls((current) => ({ ...current, ...pendingSenderRestored }));
        }
        if (
          currentUserRef.current !== userId ||
          activePrivateChatCacheUserId !== userId
        )
          return;
        const key = `${PRIVATE_MEDIA_CACHE_PREFIX}${userId}:${chatId}`;
        const raw = await AsyncStorage.getItem(key);
        const stored = raw ? (JSON.parse(raw) as Record<string, string>) : {};
        const restored: Record<string, string> = {};
        await Promise.all(
          Object.entries(stored).map(async ([messageId, uri]) => {
            if (!items.some((item: Message) => item.id === messageId)) return;
            if (durableRestored[messageId] || pendingSenderRestored[messageId])
              return;
            const info = await FileSystem.getInfoAsync(uri);
            if (info.exists) restored[messageId] = uri;
          }),
        );
        if (
          currentUserRef.current !== userId ||
          activePrivateChatCacheUserId !== userId
        )
          return;
        if (Object.keys(restored).length) {
          setMediaUrls((current) => ({ ...current, ...restored }));
          setMediaDownloaded((current) => ({
            ...current,
            ...Object.fromEntries(
              Object.keys(restored).map((id) => [id, true]),
            ),
          }));
        }
      } catch (error) {
        console.warn(
          "[1Go] Private downloaded-media cache restore failed:",
          error,
        );
      }
    },
    [chatId],
  );

  useEffect(() => {
    if (!chatId || !currentUserId) return;
    const localEntries = Object.entries(mediaUrls).filter(
      ([, uri]) =>
        uri.startsWith("file://") && uri.includes("/1go-offline-media/"),
    );
    if (!localEntries.length) return;
    let active = true;
    void Promise.all(
      localEntries.map(async ([messageId, uri]) => {
        const info = await FileSystem.getInfoAsync(uri).catch(
          () => ({ exists: false }) as any,
        );
        if (info.exists) return null;
        const [downloaded, pending] = await Promise.all([
          getStoredMedia(currentUserId, `private:${chatId}:${messageId}`).catch(
            () => null,
          ),
          getStoredMedia(
            currentUserId,
            `private-pending-upload:${chatId}:${messageId}`,
          ).catch(() => null),
        ]);
        if (downloaded?.localUri)
          return {
            messageId,
            previousUri: uri,
            nextUri: downloaded.localUri,
            downloaded: true,
          };
        if (pending?.localUri)
          return {
            messageId,
            previousUri: uri,
            nextUri: pending.localUri,
            downloaded: false,
          };
        return {
          messageId,
          previousUri: uri,
          nextUri: null,
          downloaded: false,
        };
      }),
    )
      .then((changes) => {
        if (!active) return;
        type ReconciledMediaPath = {
          messageId: string;
          previousUri: string;
          nextUri: string | null;
          downloaded: boolean;
        };
        const relevant = changes.filter(
          (item): item is ReconciledMediaPath =>
            item !== null && item.nextUri !== item.previousUri,
        );
        if (!relevant.length) return;
        setMediaUrls((current) => {
          const next = { ...current };
          for (const change of relevant) {
            if (next[change.messageId] !== change.previousUri) continue;
            if (change.nextUri) next[change.messageId] = change.nextUri;
            else delete next[change.messageId];
          }
          return next;
        });
        setMediaDownloaded((current) => {
          const next = { ...current };
          for (const change of relevant) {
            if (change.downloaded) next[change.messageId] = true;
            else delete next[change.messageId];
          }
          return next;
        });
      })
      .catch((error) => {
        console.warn(
          "[1Go Offline] Missing local attachment paths could not be reconciled:",
          error,
        );
      });
    return () => {
      active = false;
    };
  }, [chatId, currentUserId, mediaUrls, messages]);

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
          setMediaDownloaded((current) => ({ ...current, [item.id]: true }));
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
        if (currentUserRef.current !== userId) return;
        setMediaUrls((current) => ({ ...current, [item.id]: stored.localUri }));
        setMediaDownloaded((current) => ({ ...current, [item.id]: true }));
      } catch (error) {
        console.warn(
          "[1Go Offline] Private voice note could not be cached:",
          error,
        );
      }
    },
    [chatId, mediaUrls],
  );

  const fullMediaUrlAttemptedRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    fullMediaUrlAttemptedRef.current.clear();
  }, [chatId, currentUserId]);

  useEffect(() => {
    let active = true;
    const userId = currentUserRef.current;
    if (!chatId || !userId || !localNetworkOnline) {
      return () => {
        active = false;
      };
    }
    const pending = messages.filter(
      (message) =>
        !message.view_once &&
        (message.message_type === "image" ||
          message.message_type === "video") &&
        Boolean(message.media_url) &&
        !mediaUrls[message.id] &&
        !fullMediaUrlAttemptedRef.current.has(message.id),
    );
    pending.forEach((message) =>
      fullMediaUrlAttemptedRef.current.add(message.id),
    );
    if (!pending.length)
      return () => {
        active = false;
      };

    void Promise.all(
      pending.map(async (message) => {
        try {
          const uri = await signMedia(message.media_url, SIGNED_URL_SECONDS);
          return uri ? { id: message.id, uri } : null;
        } catch (error) {
          console.warn("[1Go] Could not prepare chat media URL:", error);
          return null;
        }
      }),
    )
      .then((resolved) => {
        if (!active || currentUserRef.current !== userId) return;
        const ready = resolved.filter(
          (entry): entry is { id: string; uri: string } => Boolean(entry),
        );
        if (ready.length) {
          setMediaUrls((current) => {
            const next = { ...current };
            for (const entry of ready) {
              // A locally stored full-size copy that arrived meanwhile wins.
              if (!next[entry.id]) next[entry.id] = entry.uri;
            }
            return next;
          });
        }
        // Allow a future network-restoration/focus cycle to retry failed paths.
        for (const message of pending) {
          if (!ready.some((entry) => entry.id === message.id)) {
            fullMediaUrlAttemptedRef.current.delete(message.id);
          }
        }
      })
      .catch((error) => {
        console.warn("[1Go] Chat media URL resolution failed:", error);
        for (const message of pending)
          fullMediaUrlAttemptedRef.current.delete(message.id);
      });

    return () => {
      active = false;
    };
  }, [messages, mediaUrls, chatId, currentUserId, localNetworkOnline]);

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
      // A recovery/bootstrap can run after the conversation is already visible.
      // Preserve the current viewport in that case; only a genuinely first open
      // is allowed to initialise the saved/unread position from scratch.
      const preserveExistingViewport =
        background || initialMessagesLoadedRef.current;
      initialMessagesLoadedRef.current = false;
      olderHistoryCursorRef.current = null;
      olderHistoryInFlightRef.current = false;
      setLoadingOlderMessages(false);
      setHasMoreHistory(true);
      reactionDataReadyRef.current = false;
      persistedReactionSignaturesRef.current.clear();
      if (!preserveExistingViewport) {
        initialScrollDoneRef.current = false;
        hasUserScrolledRef.current = false;
        userScrollGestureActiveRef.current = false;
        if (scrollGestureReleaseTimerRef.current) {
          clearTimeout(scrollGestureReleaseTimerRef.current);
          scrollGestureReleaseTimerRef.current = null;
        }
        setInitialPositionReady(false);
        const scrollKey = cacheUserId
          ? privateChatCacheKey(cacheUserId, chatId)
          : null;
        const retainedOffset = scrollKey
          ? privateChatScrollPositionCache.get(scrollKey)
          : undefined;
        const hasRetainedPosition = retainedOffset !== undefined;
        hasSavedScrollPositionRef.current = hasRetainedPosition;
        setScrollPreferenceReady(hasRetainedPosition);
        savedScrollOffsetRef.current = retainedOffset ?? 0;
        scrollOffsetRef.current = retainedOffset ?? 0;
        scrollContentHeightRef.current = 0;
        scrollViewportHeightRef.current = 0;
        // Wait for the saved disk position before treating offset 0 as the latest end.
        isAtLatestRef.current = hasRetainedPosition
          ? (retainedOffset ?? 0) <= 40
          : false;
      }
      let cached = cacheUserId
        ? cache.get(privateChatCacheKey(cacheUserId, chatId))
        : undefined;
      const hadWarmCache = Boolean(cached);
      let hasLocalChatData = Boolean(cached);
      setLocalMessagesReady(Boolean(cached));
      // Start local restoration before session validation or any Supabase
      // request. Messages passes the authenticated account id with navigation,
      // so an already-downloaded conversation can be rendered from SQLCipher
      // immediately and is never blocked by network reconciliation.
      const localRestorePromise: Promise<{ rows: any[]; meta: any }> | null =
        !cached && routeUserId
          ? Promise.all([
              readPrivateChatLocalMessages(routeUserId, chatId, MAX_MESSAGES),
              getCachedRecord<{
                chat?: Chat;
                otherPerson?: Profile;
                otherAvatarUrl?: string | null;
                currentProfile?: Profile | null;
              }>(routeUserId, `private_chat_meta:${chatId}`, "meta"),
            ]).then(async ([rows, meta]) => {
              let localRows = rows;
              const migratedCount = await migrateLegacyPrivateChatMessages(
                routeUserId,
                chatId,
              );
              if (migratedCount > 0) {
                localRows = await readPrivateChatLocalMessages(
                  routeUserId,
                  chatId,
                  MAX_MESSAGES,
                );
              }
              return { rows: localRows, meta };
            })
          : null;
      if (localRestorePromise) {
        void localRestorePromise
          .then(({ rows, meta }) => {
            // A screen can only apply the result to the account that launched it.
            if (
              currentUserRef.current &&
              currentUserRef.current !== routeUserId
            )
              return;
            const restoredMessages = rows
              .filter((item) => item && !item.view_once)
              .map((item) =>
                normalizeMessage(
                  item,
                  item.sender_id === routeUserId
                    ? (meta?.data.currentProfile ?? null)
                    : (meta?.data.otherPerson ?? routeProfile),
                ),
              )
              .sort((a, b) => a.created_at.localeCompare(b.created_at));
            const restoredChat = meta?.data.chat ?? routeChat;
            const restoredPeer = meta?.data.otherPerson ?? routeProfile;
            const restoredAvatar =
              meta?.data.otherAvatarUrl ?? routePeerPhoto ?? null;
            if (restoredChat) setChat(restoredChat);
            if (restoredPeer) setOtherPerson(restoredPeer);
            setOtherAvatarUrl(restoredAvatar);
            if (meta?.data.currentProfile)
              setCurrentProfile(meta.data.currentProfile);
            const restoredCache = {
              chat: restoredChat,
              otherPerson: restoredPeer,
              otherAvatarUrl: restoredAvatar,
              currentProfile: meta?.data.currentProfile ?? null,
              mediaUrls: {},
              mediaPreviewUrls: {},
              messages: restoredMessages,
              savedAt: Date.now(),
            };
            if (routeUserId && restoredChat && restoredPeer) {
              cache.set(
                privateChatCacheKey(routeUserId, chatId),
                restoredCache,
              );
              cached = restoredCache;
            }
            hasLocalChatData = Boolean(restoredMessages.length || meta);
            updateMessagesAndCache(() => restoredMessages);
            const restoredHistoryMessages = restoredMessages.filter(
              (item) => item.message_type !== "system_activity",
            );
            setHasMoreHistory(
              restoredHistoryMessages.length >= INITIAL_BOOTSTRAP_LIMIT,
            );
            olderHistoryCursorRef.current = restoredHistoryMessages.length
              ? {
                  created_at: restoredHistoryMessages[0].created_at,
                  id: restoredHistoryMessages[0].id,
                }
              : null;
            const unreadIds = restoredMessages
              .filter((item) => item.sender_id !== routeUserId && !item.read_at)
              .map((item) => item.id);
            setUnreadMessageId(unreadIds[0] || null);
            initialMessagesLoadedRef.current = true;
            setLocalMessagesReady(true);
            setInitialPositionReady(true);
          })
          .catch((localRestoreError) => {
            console.warn(
              "[1Go Offline] Immediate private chat read failed:",
              localRestoreError,
            );
            // Keep the already-rendered conversation header. A background server
            // bootstrap may still recover this device's first local copy.
          });
      }
      setChatResolutionStatus(cached?.chat || routeChat ? "found" : "pending");
      if (cached) {
        setChat(cached.chat);
        setOtherPerson(cached.otherPerson);
        setOtherAvatarUrl(cached.otherAvatarUrl);
        if (cached.currentProfile) setCurrentProfile(cached.currentProfile);
        setMediaUrls(cached.mediaUrls ?? {});
        setMediaPreviewUrls(cached.mediaPreviewUrls ?? {});
        const warmCachedMessages = cached.messages;
        updateMessagesAndCache(() => warmCachedMessages);
      } else if (!background) {
        // Keep the identity passed by Messages visible. The local message read
        // below fills the conversation body; neither storage nor network work
        // is allowed to replace the already-rendered conversation screen.
        setChatResolutionStatus(chatId ? "found" : "pending");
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
        if (
          activePrivateChatCacheUserId &&
          activePrivateChatCacheUserId !== authenticatedUserId
        ) {
          cache.clear();
          chatAppearanceCache.clear();
          privateChatScrollPositionCache.clear();
          // All in-app chat links are opened inside the authenticated session.
          // Older share entry points did not pass userId; do not discard their
          // valid chat route solely because that optional parameter is absent.
          const routeBelongsToAuthenticatedAccount =
            !routeUserId || routeUserId === authenticatedUserId;
          setChat(routeBelongsToAuthenticatedAccount ? routeChat : null);
          setChatResolutionStatus(
            routeBelongsToAuthenticatedAccount && routeChat
              ? "found"
              : "pending",
          );
          setOtherPerson(
            routeBelongsToAuthenticatedAccount ? routeProfile : null,
          );
          setOtherAvatarUrl(
            routeBelongsToAuthenticatedAccount ? routePeerPhoto || null : null,
          );
          setCurrentProfile(null);
          setMessages([]);
          setMediaUrls({});
          setMediaPreviewUrls({});
          setMediaDownloaded({});
          setChatAccent(null);
          setChatBackgroundColor(null);
          setChatDoodleMode(null);
          setChatWallpaperUrl(null);
          setChatWallpaperStoragePath(null);
          setChatAppearanceReady(false);

          hasLocalChatData = false;
        }
        activePrivateChatCacheUserId = authenticatedUserId;
        currentUserRef.current = authenticatedUserId;
        setCurrentUserId(authenticatedUserId);
        const authenticatedCacheKey = privateChatCacheKey(
          authenticatedUserId,
          chatId,
        );
        if (!cached) {
          cached = cache.get(authenticatedCacheKey);
          if (cached) {
            hasLocalChatData = true;
            setChatResolutionStatus("found");
            setChat(cached.chat);
            setOtherPerson(cached.otherPerson);
            setOtherAvatarUrl(cached.otherAvatarUrl);
            if (cached.currentProfile) setCurrentProfile(cached.currentProfile);
            setMediaUrls(cached.mediaUrls ?? {});
            setMediaPreviewUrls(cached.mediaPreviewUrls ?? {});
            updateMessagesAndCache(() => cached!.messages);
          }
        }

        let persistedMessages: Message[] = cached?.messages ?? [];
        if (cached) {
          // Re-entry uses the exact rendered message objects already in memory.
          // There is no second history read from SQLite or AsyncStorage.
          hasLocalChatData = true;
          setLocalMessagesReady(true);
        } else {
          try {
            let sqliteMessages: any[];
            let sqliteMeta: any;
            if (localRestorePromise) {
              const restored = await localRestorePromise;
              sqliteMessages = restored.rows;
              sqliteMeta = restored.meta;
            } else {
              [sqliteMessages, sqliteMeta] = await Promise.all([
                readPrivateChatLocalMessages(
                  authenticatedUserId,
                  chatId,
                  MAX_MESSAGES,
                ),
                getCachedRecord<{
                  chat?: Chat;
                  otherPerson?: Profile;
                  otherAvatarUrl?: string | null;
                  currentProfile?: Profile | null;
                }>(authenticatedUserId, `private_chat_meta:${chatId}`, "meta"),
              ]);
              const migratedCount = await migrateLegacyPrivateChatMessages(
                authenticatedUserId,
                chatId,
              );
              if (migratedCount > 0) {
                sqliteMessages = await readPrivateChatLocalMessages(
                  authenticatedUserId,
                  chatId,
                  MAX_MESSAGES,
                );
              }
            }
            persistedMessages = sqliteMessages
              .filter((item) => item && !item.view_once)
              .map((item) =>
                normalizeMessage(
                  item,
                  item.sender_id === authenticatedUserId
                    ? (sqliteMeta?.data.currentProfile ?? null)
                    : (sqliteMeta?.data.otherPerson ?? routeProfile),
                ),
              )
              .sort((a, b) => a.created_at.localeCompare(b.created_at));
            const restoredChat = sqliteMeta?.data.chat ?? routeChat;
            const restoredPeer = sqliteMeta?.data.otherPerson ?? routeProfile;
            const restoredAvatar =
              sqliteMeta?.data.otherAvatarUrl ?? routePeerPhoto ?? null;
            if (restoredChat) {
              setChat(restoredChat);
              setChatResolutionStatus("found");
            }
            if (restoredPeer) setOtherPerson(restoredPeer);
            setOtherAvatarUrl(restoredAvatar);
            if (sqliteMeta?.data.currentProfile)
              setCurrentProfile(sqliteMeta.data.currentProfile);
            if (restoredChat && restoredPeer) {
              cached = {
                chat: restoredChat,
                otherPerson: restoredPeer,
                otherAvatarUrl: restoredAvatar,
                currentProfile: sqliteMeta?.data.currentProfile ?? null,
                mediaUrls: {},
                mediaPreviewUrls: {},
                messages: persistedMessages,
                savedAt: Date.now(),
              };
              cache.set(authenticatedCacheKey, cached);
            }
            hasLocalChatData = Boolean(persistedMessages.length || sqliteMeta);
            updateMessagesAndCache(() => persistedMessages);
            setLocalMessagesReady(true);
            initialMessagesLoadedRef.current = true;
            const persistedHistoryMessages = persistedMessages.filter(
              (item) => item.message_type !== "system_activity",
            );
            setHasMoreHistory(
              persistedHistoryMessages.length >= INITIAL_BOOTSTRAP_LIMIT,
            );
            olderHistoryCursorRef.current = persistedHistoryMessages.length
              ? {
                  created_at: persistedHistoryMessages[0].created_at,
                  id: persistedHistoryMessages[0].id,
                }
              : null;
            const unreadIds = persistedMessages
              .filter(
                (item) =>
                  item.sender_id !== authenticatedUserId && !item.read_at,
              )
              .map((item) => item.id);
            setUnreadMessageId(unreadIds[0] || null);
          } catch (sqliteCacheError) {
            setLocalMessagesReady(true);
            console.warn(
              "[1Go Offline] SQLite private chat restore unavailable:",
              sqliteCacheError,
            );
          }
        }
        const networkState = await getOfflineNetworkState();
        if (!networkState.isOnline) {
          if (hasLocalChatData || persistedMessages.length) {
            if (!hadWarmCache) {
              const mediaToRestore = persistedMessages.filter(
                (item) => item.media_url && !item.view_once,
              );
              if (mediaToRestore.length) void hydrateMedia(mediaToRestore);
            }

            return;
          }
          throw new Error(
            "This conversation has not been saved on this device yet. Connect to the internet to load it for offline use.",
          );
        }
        // Private chat uses a per-chat ordered sequence, never a timestamp cursor.
        const localBootstrapped = await isPrivateChatBootstrapped(
          authenticatedUserId,
          chatId,
        );
        let messageRows: any[] = [];
        if (!localBootstrapped) {
          const pendingLocalMessages = persistedMessages.filter(
            (message: any) =>
              Boolean(message.optimistic) ||
              message.deliveryStatus === "queued" ||
              message.deliveryStatus === "sending" ||
              message.deliveryStatus === "failed" ||
              Boolean(message.meta?.deleted),
          );
          const initial = await bootstrapPrivateChatFromServer(
            authenticatedUserId,
            chatId,
            INITIAL_BOOTSTRAP_LIMIT,
          );
          // This is the one-time upgrade/bootstrap boundary: confirmed older
          // Stage-2 cache rows are replaced by a fresh server snapshot, while
          // unsent local messages remain visible until their outbox operation
          // is reconciled. Older confirmed history is fetched on demand.
          persistedMessages = pendingLocalMessages;
          // The bootstrap also installs durable timer-change activities in the
          // local store. Read back through that store so notices are included.
          messageRows = await readPrivateChatLocalMessages(
            authenticatedUserId,
            chatId,
            MAX_MESSAGES,
          );
        } else {
          await syncPrivateChatChanges(authenticatedUserId, chatId);
          messageRows = await readPrivateChatLocalMessages(
            authenticatedUserId,
            chatId,
            MAX_MESSAGES,
          );
        }
        // View Once messages are intentionally ephemeral: fetch them separately
        // for the active session and never insert them into the durable local DB.
        const { data: ephemeralRows, error: ephemeralError } = await (
          supabase as any
        )
          .from("private_messages")
          .select(
            "id, chat_id, sender_id, message_type, message_body, media_url, created_at, read_at, delivered_at, view_once",
          )
          .eq("chat_id", chatId)
          .eq("view_once", true)
          .order("created_at", { ascending: false })
          .limit(50);
        if (ephemeralError) throw ephemeralError;
        messageRows = [...messageRows, ...(ephemeralRows ?? [])].sort((a, b) =>
          String(a.created_at).localeCompare(String(b.created_at)),
        );
        const deletedLocalIds = new Set(
          await readPrivateChatDeletedMessageIds(authenticatedUserId, chatId),
        );
        persistedMessages = persistedMessages.filter(
          (message) => !deletedLocalIds.has(message.id),
        );

        const [chatResult, memberResult] = await Promise.all([
          cached
            ? Promise.resolve({ data: cached.chat, error: null })
            : supabase
                .from("private_chats")
                .select(
                  "id, chat_type, name, image_url, created_by, created_at",
                )
                .eq("id", chatId)
                .single(),
          cached
            ? Promise.resolve({
                data: [
                  { user_id: authenticatedUserId },
                  ...(cached.otherPerson?.id
                    ? [{ user_id: cached.otherPerson.id }]
                    : []),
                ],
                error: null,
              })
            : supabase
                .from("private_chat_members")
                .select("user_id")
                .eq("chat_id", chatId),
        ]);

        const chatData = chatResult.data;
        const memberRows = memberResult.data;
        if (chatResult.error) {
          // PostgREST PGRST116 means the single-row lookup returned no visible
          // conversation. Only this confirmed result may show "not found".
          if (chatResult.error.code === "PGRST116") {
            setChatResolutionStatus("not_found");
          }
          throw chatResult.error;
        }
        if (memberResult.error) throw memberResult.error;
        if (!chatData) {
          setChatResolutionStatus("not_found");
          throw new Error(
            "The conversation record does not exist or is not accessible.",
          );
        }

        const chatValue = chatData as Chat;
        setChatResolutionStatus("found");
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
        if (cached) {
          memberProfiles = [cached.currentProfile, cached.otherPerson].filter(
            (profile): profile is Profile => Boolean(profile?.id),
          );
        } else if (memberIds.length) {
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
          cached?.otherPerson?.id ??
          memberIds.find((id: string) => id !== authenticatedUserId) ??
          null;
        const other =
          cached?.otherPerson ??
          memberProfiles.find((profile) => profile.id === otherId) ??
          null;
        const me =
          cached?.currentProfile ??
          memberProfiles.find(
            (profile) => profile.id === authenticatedUserId,
          ) ??
          null;
        const resolvedOtherAvatar = cached?.otherAvatarUrl ?? null;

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
        const mergedById = new Map<string, Message>(
          persistedMessages
            .filter((item: Message) => !hiddenForMeRef.current.has(item.id))
            .map((item: Message): [string, Message] => [item.id, item]),
        );
        for (const serverMessage of normalizedNew) {
          const previous = mergedById.get(serverMessage.id);
          if (!previous) {
            mergedById.set(serverMessage.id, serverMessage);
            continue;
          }

          const merged: Message = {
            ...previous,
            ...serverMessage,
            sender: serverMessage.sender ?? previous.sender,
            meta: {
              ...serverMessage.meta,
              ...(previous.meta.reactions
                ? { reactions: previous.meta.reactions }
                : {}),
            },
            viewedByMe: previous.viewedByMe || serverMessage.viewedByMe,
            openedByRecipient:
              previous.openedByRecipient || serverMessage.openedByRecipient,
            optimistic: false,
            deliveryStatus: undefined,
            deliveryError: null,
          };
          const changed =
            previous.rawBody !== merged.rawBody ||
            previous.media_url !== merged.media_url ||
            previous.delivered_at !== merged.delivered_at ||
            previous.read_at !== merged.read_at ||
            previous.view_once !== merged.view_once ||
            previous.optimistic ||
            previous.deliveryStatus !== undefined ||
            previous.deliveryError !== null;
          if (changed) mergedById.set(serverMessage.id, merged);
        }
        initialMessagesLoadedRef.current = true;
        const visibleMessages = [...mergedById.values()]
          .filter((item: Message) => !hiddenForMeRef.current.has(item.id))
          .sort(
            (a, b) =>
              new Date(a.created_at).getTime() -
              new Date(b.created_at).getTime(),
          )
          .slice(-MAX_MESSAGES);
        const visibleHistoryMessages = visibleMessages.filter(
          (item) => item.message_type !== "system_activity",
        );
        setHasMoreHistory(
          visibleHistoryMessages.length >= INITIAL_BOOTSTRAP_LIMIT,
        );
        olderHistoryCursorRef.current = visibleHistoryMessages.length
          ? {
              created_at: visibleHistoryMessages[0].created_at,
              id: visibleHistoryMessages[0].id,
            }
          : null;

        const visibleCache = {
          chat: chatValue,
          otherPerson: other,
          otherAvatarUrl: resolvedOtherAvatar,
          currentProfile: me,
          mediaUrls: mediaUrlsRef.current,
          mediaPreviewUrls: mediaPreviewUrlsRef.current,
          messages: visibleMessages,
          savedAt: Date.now(),
        };
        cache.set(authenticatedCacheKey, visibleCache);
        while (cache.size > CACHE_LIMIT)
          cache.delete(cache.keys().next().value as string);

        setChat(chatValue);
        setChatResolutionStatus("found");
        setOtherPerson(other);
        setOtherAvatarUrl(resolvedOtherAvatar);
        setCurrentProfile(me);
        const renderedMessages = messagesRef.current;
        const sameRenderedMessages =
          renderedMessages.length === visibleMessages.length &&
          visibleMessages.every(
            (item, index) => item === renderedMessages[index],
          );
        if (!sameRenderedMessages)
          updateMessagesAndCache(() => visibleMessages);
        void cacheRecord(
          authenticatedUserId,
          `private_chat_meta:${chatId}`,
          "meta",
          {
            chat: chatValue,
            otherPerson: other,
            otherAvatarUrl: resolvedOtherAvatar,
            currentProfile: me,
          },
        ).catch(() => undefined);

        void (async () => {
          if (!other || resolvedOtherAvatar) return;
          const signed = await resolveProfileImage(profileAvatar(other));
          if (!signed) return;
          setOtherAvatarUrl(signed);
          const existingCache = cache.get(authenticatedCacheKey);
          if (existingCache) {
            cache.set(authenticatedCacheKey, {
              ...existingCache,
              otherAvatarUrl: signed,
              savedAt: Date.now(),
            });
          }
        })();
        if (!hadWarmCache) {
          const mediaToRestore = visibleMessages.filter(
            (item) =>
              item.media_url &&
              !item.view_once &&
              !mediaUrlsRef.current[item.id],
          );
          if (mediaToRestore.length) void hydrateMedia(mediaToRestore);
        }
        void (async () => {
          try {
            const messageIds = visibleMessages.map((item: Message) => item.id);
            if (!messageIds.length) return;
            const reactionRows = await readPrivateChatLocalReactions(
              authenticatedUserId,
              chatId,
            );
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
            for (const [messageId, emojiMap] of Object.entries(reactionMap)) {
              persistedReactionSignaturesRef.current.set(
                messageId,
                JSON.stringify(
                  Object.entries(emojiMap).flatMap(([emoji, users]) =>
                    users.map((user_id) => ({ user_id, emoji })),
                  ),
                ),
              );
            }
            reactionDataReadyRef.current = true;
            setMessageReactions((current) => {
              const same =
                Object.keys(current).length ===
                  Object.keys(reactionMap).length &&
                Object.keys(reactionMap).every(
                  (id) =>
                    JSON.stringify(current[id] || {}) ===
                    JSON.stringify(reactionMap[id] || {}),
                );
              return same ? current : reactionMap;
            });
            updateMessagesAndCache((current) => {
              let changed = false;
              const next = current.map((item: Message) => {
                const reactions = reactionMap[item.id] || {};
                if (
                  JSON.stringify(item.meta.reactions || {}) ===
                  JSON.stringify(reactions)
                )
                  return item;
                changed = true;
                return { ...item, meta: { ...item.meta, reactions } };
              });
              return changed ? next : current;
            });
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
        // Initial position is chosen after the local saved offset is available.
        // Unread positioning takes priority; background refreshes never jump.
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
              // This broadcast is only a wake-up for peers; message receipt
              // state is applied from ordered SQLite change events.
              publishPrivateReadReceipt(unreadIds, readAt);
              void reconcileLiveMessagesRef.current?.();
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
        setChatResolutionStatus((current) =>
          current === "not_found" ? current : "error",
        );
        // A valid Messages route already identifies the conversation. Keep the
        // screen open if offline bootstrap is unavailable; do not present a
        // transient network/storage failure as a missing conversation.
        if (!hasLocalChatData && !chat && !routeChat)
          showNotice(
            "Unable to open chat",
            "This conversation could not be loaded.",
            "danger",
            { label: "Back to Messages", onPress: handleBack },
          );
      } finally {
        initialMessagesLoadedRef.current = true;
        if (pendingSequenceWakeRef.current) {
          pendingSequenceWakeRef.current = false;
          Promise.resolve().then(() => reconcileLiveMessagesRef.current?.());
        }
        if (!background) setInitialPositionReady(true);
      }
    },
    [
      chatId,
      routeUserId,
      cacheUserId,
      handleBack,
      hydrateMedia,
      publishPrivateReadReceipt,
      showNotice,
      updateMessagesAndCache,
    ],
  );

  useEffect(() => {
    if (!chatId || !currentUserId) return;
    let active = true;
    const key = privateChatCacheKey(currentUserId, chatId);
    const preferenceKey = `private_chat_scroll:${chatId}`;
    const warmOffset = privateChatScrollPositionCache.get(key);
    const hasWarmOffset = warmOffset !== undefined;

    // The in-memory value is the fastest path for leaving and reopening a chat
    // during the same app session. Do not show the chat at offset 0 while the
    // encrypted preference read is still in flight.
    if (hasWarmOffset) {
      savedScrollOffsetRef.current = warmOffset;
      scrollOffsetRef.current = warmOffset;
      hasSavedScrollPositionRef.current = true;
      isAtLatestRef.current = warmOffset <= 40;
      setScrollPreferenceReady(true);
    } else {
      savedScrollOffsetRef.current = 0;
      scrollOffsetRef.current = 0;
      hasSavedScrollPositionRef.current = false;
      // Offset zero is provisional until the encrypted saved-position read finishes.
      isAtLatestRef.current = false;
      setScrollPreferenceReady(false);
    }

    void getOfflinePreference<number | null>(currentUserId, preferenceKey, null)
      .then((saved) => {
        if (!active) return;
        // A user scroll or a warm-session position is newer than this disk read.
        const latestWarmOffset = privateChatScrollPositionCache.get(key);
        if (latestWarmOffset !== undefined) {
          savedScrollOffsetRef.current = latestWarmOffset;
          scrollOffsetRef.current = latestWarmOffset;
          hasSavedScrollPositionRef.current = true;
          setScrollPreferenceReady(true);
          return;
        }
        const hasDiskPosition =
          saved !== null &&
          saved !== undefined &&
          Number.isFinite(Number(saved));
        const next = hasDiskPosition ? Math.max(0, Number(saved)) : 0;
        savedScrollOffsetRef.current = next;
        scrollOffsetRef.current = next;
        isAtLatestRef.current = hasDiskPosition ? next <= 40 : true;
        hasSavedScrollPositionRef.current = hasDiskPosition;
        if (hasDiskPosition) privateChatScrollPositionCache.set(key, next);
        setScrollPreferenceReady(true);
      })
      .catch(() => {
        if (active) {
          if (!hasSavedScrollPositionRef.current) isAtLatestRef.current = true;
          setScrollPreferenceReady(true);
        }
      });
    return () => {
      active = false;
    };
  }, [chatId, currentUserId, authAccountEpoch]);

  useEffect(() => {
    if (!chatId) return;
    void loadChat(false);
  }, [chatId, routeUserId, loadChat, authAccountEpoch]);

  useEffect(() => {
    if (!chatId) {
      setLocalNetworkOnline(false);
      return;
    }
    let active = true;
    void getOfflineNetworkState()
      .then((state) => {
        if (active) setLocalNetworkOnline(Boolean(state.isOnline));
      })
      .catch(() => {
        if (active) setLocalNetworkOnline(false);
      });
    const unsubscribe = subscribeToOfflineNetwork((state) => {
      setLocalNetworkOnline(Boolean(state.isOnline));
      if (!state.isOnline) return;
      const activeUserId = currentUserRef.current;
      if (!activeUserId) return;
      void runOfflineSyncCycle(activeUserId)
        .catch((syncError) =>
          console.warn(
            "[1Go Offline] Private chat outbox retry deferred:",
            syncError,
          ),
        )
        .finally(() => {
          void reconcileLiveMessagesRef.current?.();
        });
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, [chatId]);

  const persistChatAppearanceLocally = useCallback(
    async (appearance: PrivateChatAppearance) => {
      if (!chatId || !currentUserId) return;
      const key = privateChatAppearanceKey(currentUserId, chatId);
      const nextAppearance: PrivateChatAppearance = {
        ...appearance,
        // A null accent is an intentional reset to the app's default accent.
        accent_color: appearance.accent_color,
      };
      chatAppearanceCache.set(key, nextAppearance);
      setChatAccent(nextAppearance.accent_color);
      setChatBackgroundColor(nextAppearance.wallpaper_color);
      setChatDoodleMode(nextAppearance.doodle_mode ?? null);
      setChatWallpaperStoragePath(nextAppearance.wallpaper_url);
      setChatWallpaperUrl(nextAppearance.wallpaper_uri);
      setChatAppearanceReady(true);
      await savePrivateChatLocalPreference(
        currentUserId,
        chatId,
        "appearance",
        nextAppearance,
      ).catch((error) =>
        console.warn(
          "[1Go] Could not persist chat appearance in SQLite:",
          error,
        ),
      );
    },
    [chatId, currentUserId, chatAccent],
  );

  useFocusEffect(
    useCallback(() => {
      if (!currentUserId) return undefined;
      let cancelled = false;
      void (async () => {
        // Apply the existing encrypted Settings snapshot first so general chat
        // appearance is available immediately while offline or before refresh.
        const cached = await getCachedRecord<any>(
          currentUserId,
          "settings_detail_v1",
          "user-settings",
        ).catch(() => null);
        const cachedSettings = cached?.data ?? null;
        if (cancelled) return;
        if (typeof cachedSettings?.chat_background_color === "string") {
          setGlobalChatBackgroundColor(cachedSettings.chat_background_color);
        }
        if (
          cachedSettings?.chat_doodle_mode === "neutral" ||
          cachedSettings?.chat_doodle_mode === "theme"
        ) {
          setGlobalChatDoodleMode(cachedSettings.chat_doodle_mode);
        }

        const network = await getOfflineNetworkState().catch(() => ({
          isOnline: false,
        }));
        if (cancelled || !network.isOnline) return;
        const { data, error } = await (supabase as any)
          .from("user_settings")
          .select("chat_background_color, chat_doodle_mode")
          .eq("user_id", currentUserId)
          .maybeSingle();
        if (cancelled) return;
        if (error) {
          console.warn(
            "[1Go Private Chat] Global chat appearance settings unavailable:",
            error.message,
          );
          return;
        }
        if (typeof data?.chat_background_color === "string")
          setGlobalChatBackgroundColor(data.chat_background_color);
        setGlobalChatDoodleMode(
          data?.chat_doodle_mode === "theme" ? "theme" : "neutral",
        );
      })();
      return () => {
        cancelled = true;
      };
    }, [currentUserId]),
  );

  useEffect(() => {
    if (!chatId || !currentUserId) return;
    let cancelled = false;
    const cacheKey = privateChatAppearanceKey(currentUserId, chatId);
    const legacyKey = `1GO_PRIVATE_WALLPAPER:${currentUserId}:${chatId}`;
    const applyAppearance = (value: any, keepCachedUri: boolean) => {
      const previous = chatAppearanceCache.get(cacheKey);
      const appearance: PrivateChatAppearance = {
        wallpaper_url:
          typeof value?.wallpaper_url === "string" ? value.wallpaper_url : null,
        wallpaper_color:
          typeof value?.wallpaper_color === "string"
            ? value.wallpaper_color
            : null,
        wallpaper_uri:
          keepCachedUri && typeof value?.wallpaper_uri === "string"
            ? value.wallpaper_uri
            : null,
        wallpaper_media_key:
          typeof value?.wallpaper_media_key === "string"
            ? value.wallpaper_media_key
            : previous?.wallpaper_url ===
                (typeof value?.wallpaper_url === "string"
                  ? value.wallpaper_url
                  : null)
              ? (previous?.wallpaper_media_key ?? null)
              : null,
        // The accent stays device-local because the existing preference table
        // has no accent column. A server wallpaper refresh must not erase it.
        accent_color:
          typeof value?.accent_color === "string"
            ? value.accent_color
            : (previous?.accent_color ?? null),
        doodle_mode: Object.prototype.hasOwnProperty.call(
          value ?? {},
          "doodle_mode",
        )
          ? value?.doodle_mode === "neutral" || value?.doodle_mode === "theme"
            ? value.doodle_mode
            : null
          : (previous?.doodle_mode ?? null),
      };
      chatAppearanceCache.set(cacheKey, appearance);
      setChatAccent(appearance.accent_color);
      setChatBackgroundColor(appearance.wallpaper_color);
      setChatDoodleMode(appearance.doodle_mode ?? null);
      setChatWallpaperStoragePath(appearance.wallpaper_url);
      setChatWallpaperUrl(appearance.wallpaper_uri);
      setChatAppearanceReady(true);
      return appearance;
    };

    const warmAppearance = chatAppearanceCache.get(cacheKey);
    if (warmAppearance) {
      applyAppearance(warmAppearance, true);
    } else {
      setChatAppearanceReady(false);
      setChatAccent(null);
      setChatBackgroundColor(null);
      setChatWallpaperStoragePath(null);
      setChatWallpaperUrl(null);
    }

    const run = async () => {
      let localAppearance: PrivateChatAppearance | null =
        chatAppearanceCache.get(cacheKey) || null;
      if (!localAppearance) {
        try {
          const [sqliteAppearance, legacyPreference, cachedJson] =
            await Promise.all([
              readPrivateChatLocalPreference<PrivateChatAppearance>(
                currentUserId,
                chatId,
                "appearance",
              ).catch(() => null),
              getOfflinePreference<PrivateChatAppearance | null>(
                currentUserId,
                `private_chat_appearance:${chatId}`,
                null,
              ).catch(() => null),
              AsyncStorage.getItem(legacyKey),
            ]);
          if (cancelled) return;
          const snapshot =
            sqliteAppearance ||
            legacyPreference ||
            (cachedJson ? JSON.parse(cachedJson) : null);
          if (snapshot) {
            localAppearance = applyAppearance(snapshot, true);
            if (!sqliteAppearance) {
              await savePrivateChatLocalPreference(
                currentUserId,
                chatId,
                "appearance",
                snapshot,
              ).catch(() => undefined);
              // The old AsyncStorage value is a migration source only. Remove it
              // after the durable SQLite copy has been saved.
              await AsyncStorage.removeItem(legacyKey).catch(() => undefined);
            }
          }
        } catch (error) {
          console.warn(
            "[1Go] Cached private chat wallpaper could not be read:",
            error,
          );
        }
      } else {
        applyAppearance(localAppearance, true);
      }
      if (!localAppearance) setChatAppearanceReady(false);
      const previousWallpaperMediaKey =
        localAppearance?.wallpaper_media_key ?? null;

      const network = await getOfflineNetworkState().catch(() => ({
        isOnline: false,
      }));
      if (!network.isOnline) {
        if (!localAppearance) setChatAppearanceReady(true);
        return;
      }
      try {
        const { data, error } = await (supabase as any)
          .from("conversation_preferences")
          .select("wallpaper_url, wallpaper_color, doodle_mode")
          .eq("user_id", currentUserId)
          .eq("conversation_type", "message")
          .eq("conversation_id", chatId)
          .maybeSingle();
        if (error) throw error;
        if (cancelled) return;
        const serverWallpaperUrl =
          typeof data?.wallpaper_url === "string" ? data.wallpaper_url : null;
        const canKeepLocalWallpaper = Boolean(
          localAppearance?.wallpaper_uri &&
          localAppearance.wallpaper_url === serverWallpaperUrl,
        );
        const serverAppearance = applyAppearance(
          {
            ...(data || {}),
            ...(canKeepLocalWallpaper
              ? {
                  wallpaper_uri: localAppearance?.wallpaper_uri,
                  wallpaper_media_key: localAppearance?.wallpaper_media_key,
                }
              : {}),
          },
          true,
        );
        if (
          serverAppearance.wallpaper_url &&
          canKeepLocalWallpaper &&
          serverAppearance.wallpaper_uri
        ) {
          // The local file is already displayed. A matching server row only
          // refreshes metadata; do not clear, re-sign, or re-download it.
          chatAppearanceCache.set(cacheKey, serverAppearance);
          await savePrivateChatLocalPreference(
            currentUserId,
            chatId,
            "appearance",
            serverAppearance,
          ).catch(() => undefined);
        } else if (serverAppearance.wallpaper_url) {
          const signed = await signMedia(serverAppearance.wallpaper_url);
          if (cancelled) return;
          let localUri = signed || null;
          let mediaKey =
            serverAppearance.wallpaper_media_key ||
            `private-chat-wallpaper:${chatId}:${serverAppearance.wallpaper_url}`;
          if (signed) {
            try {
              const storedWallpaper = await persistMediaForOffline(
                currentUserId,
                {
                  mediaKey,
                  uri: signed,
                  mimeType: "image/jpeg",
                  pinned: true,
                },
              );
              localUri = storedWallpaper.localUri;
            } catch (storageError) {
              console.warn(
                "[1Go] Selected chat wallpaper could not be copied to offline media storage:",
                storageError,
              );
            }
          }
          if (cancelled) return;
          const next = {
            ...serverAppearance,
            wallpaper_uri: localUri,
            wallpaper_media_key: mediaKey,
          };
          chatAppearanceCache.set(cacheKey, next);
          setChatWallpaperUrl(next.wallpaper_uri);
          await savePrivateChatLocalPreference(
            currentUserId,
            chatId,
            "appearance",
            next,
          ).catch(() => undefined);
          if (
            previousWallpaperMediaKey &&
            previousWallpaperMediaKey !== mediaKey
          ) {
            await removeStoredMedia(
              currentUserId,
              previousWallpaperMediaKey,
            ).catch(() => undefined);
          }
        } else {
          await savePrivateChatLocalPreference(
            currentUserId,
            chatId,
            "appearance",
            serverAppearance,
          ).catch(() => undefined);
          if (previousWallpaperMediaKey) {
            await removeStoredMedia(
              currentUserId,
              previousWallpaperMediaKey,
            ).catch(() => undefined);
          }
        }
      } catch {
        if (!localAppearance) setChatAppearanceReady(true);
      }
    };
    void run();
    return () => {
      cancelled = true;
    };
  }, [chatId, currentUserId]);

  const reconcileLiveMessages = useCallback(
    async (_specificMessageId?: string) => {
      const userId = currentUserRef.current;
      if (!chatId || !userId || !chatScreenFocusedRef.current) return;
      if (!initialMessagesLoadedRef.current) {
        pendingSequenceWakeRef.current = true;
        return;
      }
      if (liveMessageSyncInFlightRef.current) {
        // Coalesce Realtime wakes that arrive during an active pull. One more
        // ordered pull runs after the current transaction batch completes.
        privateChatSyncRequestedRef.current = true;
        return;
      }
      const networkState = await getOfflineNetworkState().catch(() => ({
        isOnline: false,
      }));
      if (!networkState.isOnline) return;
      // A first load may have failed while this device was offline. Bootstrap
      // once when connectivity returns; never run an incremental pull against
      // an uninitialised local sequence.
      if (!(await isPrivateChatBootstrapped(userId, chatId))) {
        await loadChat(true);
        return;
      }

      liveMessageSyncInFlightRef.current = true;
      try {
        let result: Awaited<ReturnType<typeof syncPrivateChatChanges>>;
        try {
          result = await syncPrivateChatChanges(userId, chatId);
        } catch (syncError) {
          const message =
            syncError instanceof Error ? syncError.message : String(syncError);
          if (!message.startsWith("PRIVATE_CHAT_SEQUENCE_GAP:"))
            throw syncError;

          // A genuine gap is the only normal-sync condition that permits a
          // bounded snapshot recovery. Reinstall the authoritative snapshot
          // and matching checkpoint atomically, then refresh the visible list.
          await recoverPrivateChatFromServer(
            userId,
            chatId,
            INITIAL_BOOTSTRAP_LIMIT,
          );
          const [rows, deletedIds, reactionRows] = await Promise.all([
            readPrivateChatLocalMessages(userId, chatId, MAX_MESSAGES),
            readPrivateChatDeletedMessageIds(userId, chatId),
            readPrivateChatLocalReactions(userId, chatId),
          ]);
          const deleted = new Set(deletedIds);
          const recoveredMessages = rows
            .filter(
              (row) =>
                row?.id &&
                !deleted.has(String(row.id)) &&
                !hiddenForMeRef.current.has(String(row.id)),
            )
            .map((row) =>
              normalizeMessage(
                row,
                row.sender_id === userId ? currentProfile : otherPerson,
              ),
            );
          const recoveredHistoryMessages = recoveredMessages.filter(
            (item) => item.message_type !== "system_activity",
          );
          setHasMoreHistory(
            recoveredHistoryMessages.length >= INITIAL_BOOTSTRAP_LIMIT,
          );
          olderHistoryCursorRef.current = recoveredHistoryMessages.length
            ? {
                created_at: recoveredHistoryMessages[0].created_at,
                id: recoveredHistoryMessages[0].id,
              }
            : null;
          updateMessagesAndCache((current) => {
            const ephemeral = current.filter(
              (item) => item.view_once || item.optimistic,
            );
            const nextById = new Map<string, Message>();
            for (const item of ephemeral)
              if (!deleted.has(item.id)) nextById.set(item.id, item);
            for (const item of recoveredMessages) {
              const previous = current.find(
                (candidate) => candidate.id === item.id,
              );
              nextById.set(
                item.id,
                previous
                  ? {
                      ...previous,
                      ...item,
                      sender: item.sender ?? previous.sender,
                      optimistic: false,
                      deliveryStatus: undefined,
                      deliveryError: null,
                    }
                  : item,
              );
            }
            return [...nextById.values()]
              .sort((a, b) => a.created_at.localeCompare(b.created_at))
              .slice(-MAX_MESSAGES);
          });
          const recoveredReactionMap: ReactionMap = {};
          const oneReactionPerUser = new Map<string, any>();
          for (const row of reactionRows as any[])
            oneReactionPerUser.set(`${row.message_id}:${row.user_id}`, row);
          for (const row of oneReactionPerUser.values()) {
            recoveredReactionMap[row.message_id] ||= {};
            recoveredReactionMap[row.message_id][row.emoji] ||= [];
            recoveredReactionMap[row.message_id][row.emoji].push(row.user_id);
          }
          for (const [messageId, emojiMap] of Object.entries(
            recoveredReactionMap,
          )) {
            persistedReactionSignaturesRef.current.set(
              messageId,
              JSON.stringify(
                Object.entries(emojiMap).flatMap(([emoji, users]) =>
                  users.map((user_id) => ({ user_id, emoji })),
                ),
              ),
            );
          }
          reactionDataReadyRef.current = true;
          setMessageReactions(recoveredReactionMap);
          return;
        }

        const applyCommittedChanges = async (
          changes: typeof result.changes,
        ) => {
          const changedMessageIds = [
            ...new Set(
              changes
                .filter((change) => change.entity_type === "message")
                .map((change) =>
                  String(change.entity_id || change.payload?.id || ""),
                )
                .filter(Boolean),
            ),
          ];
          const changedReactionMessageIds = [
            ...new Set(
              changes
                .filter((change) => change.entity_type === "reaction")
                .map((change) => String(change.payload?.message_id || ""))
                .filter(Boolean),
            ),
          ];
          const newlyAdded: Message[] = [];
          const mediaToHydrate: Message[] = [];

          // Read only the message rows touched by this batch. Existing message
          // objects are retained; just the affected ID gets replaced/removed.
          for (const messageId of changedMessageIds) {
            const local = await readPrivateChatLocalMessage(
              userId,
              chatId,
              messageId,
            );
            const existing = messagesRef.current.find(
              (item) => item.id === messageId,
            );
            if (local.deleted || local.row?.deleted === true) {
              updateMessagesAndCache((current) => {
                const index = current.findIndex(
                  (item) => item.id === messageId,
                );
                if (index < 0) return current;
                const next = current.slice();
                next.splice(index, 1);
                return next;
              });
              setMediaUrls((current) => {
                if (!(messageId in current)) return current;
                const next = { ...current };
                delete next[messageId];
                return next;
              });
              setMediaPreviewUrls((current) => {
                if (!(messageId in current)) return current;
                const next = { ...current };
                delete next[messageId];
                return next;
              });
              continue;
            }
            if (!local.row || hiddenForMeRef.current.has(messageId)) continue;
            const normalized = normalizeMessage(
              local.row,
              local.row.sender_id === userId ? currentProfile : otherPerson,
            );
            const nextMessage: Message = existing
              ? {
                  ...existing,
                  ...normalized,
                  sender: normalized.sender ?? existing.sender,
                  meta: {
                    ...normalized.meta,
                    ...(existing.meta.reactions
                      ? { reactions: existing.meta.reactions }
                      : {}),
                  },
                  viewedByMe: existing.viewedByMe || normalized.viewedByMe,
                  openedByRecipient:
                    existing.openedByRecipient || normalized.openedByRecipient,
                  optimistic: false,
                  deliveryStatus: undefined,
                  deliveryError: null,
                }
              : normalized;
            const wasAlreadyVisible = messagesRef.current.some(
              (item) => item.id === messageId,
            );
            if (!wasAlreadyVisible) newlyAdded.push(nextMessage);
            updateMessagesAndCache((current) => {
              const index = current.findIndex((item) => item.id === messageId);
              if (index >= 0) {
                if (current[index] === nextMessage) return current;
                const next = current.slice();
                next[index] = nextMessage;
                return next;
              }
              return [...current, nextMessage]
                .sort((a, b) => a.created_at.localeCompare(b.created_at))
                .slice(-MAX_MESSAGES);
            });
            if (
              nextMessage.media_url &&
              !nextMessage.view_once &&
              (!existing || existing.media_url !== nextMessage.media_url)
            ) {
              mediaToHydrate.push(nextMessage);
            }
          }

          // Reaction reads are scoped to each affected message, not all IDs in
          // the conversation. The corresponding message bubble alone changes.
          for (const messageId of changedReactionMessageIds) {
            const rows = await readPrivateChatLocalReactionsForMessage(
              userId,
              chatId,
              messageId,
            );
            const emojiMap: Record<string, string[]> = {};
            const onePerUser = new Map<string, any>();
            for (const row of rows as any[])
              onePerUser.set(String(row.user_id), row);
            for (const row of onePerUser.values()) {
              if (!row.user_id || !row.emoji) continue;
              emojiMap[row.emoji] ||= [];
              if (!emojiMap[row.emoji].includes(String(row.user_id)))
                emojiMap[row.emoji].push(String(row.user_id));
            }
            reactionDataReadyRef.current = true;
            persistedReactionSignaturesRef.current.set(
              messageId,
              JSON.stringify(
                Object.entries(emojiMap).flatMap(([emoji, users]) =>
                  users.map((user_id) => ({ user_id, emoji })),
                ),
              ),
            );
            setMessageReactions((current) => ({
              ...current,
              [messageId]: emojiMap,
            }));
            updateMessagesAndCache((current) => {
              const index = current.findIndex((item) => item.id === messageId);
              if (index < 0) return current;
              if (
                JSON.stringify(current[index].meta.reactions || {}) ===
                JSON.stringify(emojiMap)
              )
                return current;
              const next = current.slice();
              next[index] = {
                ...current[index],
                meta: { ...current[index].meta, reactions: emojiMap },
              };
              return next;
            });
          }

          if (mediaToHydrate.length) void hydrateMedia(mediaToHydrate);
          if (
            newlyAdded.length &&
            initialScrollDoneRef.current &&
            isAtLatestRef.current &&
            !userScrollGestureActiveRef.current
          ) {
            requestAnimationFrame(() => scrollToLatest(true));
          } else if (newlyAdded.length) {
            setShowJump(true);
          }
          return newlyAdded;
        };

        let incomingCreated = result.changes.some(
          (change) =>
            change.entity_type === "message" &&
            change.change_type === "message.created" &&
            change.payload?.sender_id &&
            change.payload.sender_id !== userId,
        );
        await applyCommittedChanges(result.changes);

        if (
          result.changes.some(
            (change) =>
              change.entity_type === "chat_setting" &&
              change.change_type === "disappearing_messages.updated",
          )
        ) {
          const localRows = await readPrivateChatLocalMessages(
            userId,
            chatId,
            MAX_MESSAGES,
          );
          const activityMessages = localRows
            .filter((row) => row?.message_type === "system_activity")
            .map((row) =>
              normalizeMessage(
                row,
                row.system_activity?.actor_id === userId
                  ? currentProfile
                  : otherPerson,
              ),
            );
          updateMessagesAndCache((current) => {
            const byId = new Map<string, Message>(
              current.map((item) => [item.id, item]),
            );
            for (const activity of activityMessages)
              byId.set(activity.id, activity);
            return [...byId.values()].sort(
              (a, b) =>
                a.created_at.localeCompare(b.created_at) ||
                a.id.localeCompare(b.id),
            );
          });
          const savedSetting = await readPrivateChatLocalPreference<any>(
            userId,
            chatId,
            "disappearing_messages_setting",
          ).catch(() => null);
          if (savedSetting) setChatDisappearingSetting(savedSetting);
        }

        // Preserve the existing read-on-open behaviour. Marking read is itself
        // a server mutation; its receipt events are then applied through the
        // same sequence mechanism below.
        if (incomingCreated) {
          const { error } = await (supabase as any).rpc(
            "mark_private_messages_read",
            { p_chat_id: chatId },
          );
          if (!error) {
            const receiptResult = await syncPrivateChatChanges(userId, chatId);
            if (receiptResult.changes.length)
              await applyCommittedChanges(receiptResult.changes);
          }
        }
      } finally {
        liveMessageSyncInFlightRef.current = false;
        if (
          privateChatSyncRequestedRef.current &&
          chatScreenFocusedRef.current
        ) {
          privateChatSyncRequestedRef.current = false;
          Promise.resolve().then(() => reconcileLiveMessagesRef.current?.());
        }
      }
    },
    [
      chatId,
      currentProfile,
      hydrateMedia,
      loadChat,
      otherPerson,
      scrollToLatest,
      updateMessagesAndCache,
    ],
  );

  reconcileLiveMessagesRef.current = async () => {
    await reconcileLiveMessages();
  };

  useEffect(() => {
    if (!initialMessagesLoadedRef.current || !pendingSequenceWakeRef.current)
      return;
    pendingSequenceWakeRef.current = false;
    void reconcileLiveMessages();
  }, [messages, reconcileLiveMessages]);

  const loadOlderMessages = useCallback(async () => {
    const userId = currentUserRef.current;
    if (
      !chatId ||
      !userId ||
      !hasMoreHistory ||
      olderHistoryInFlightRef.current
    )
      return;
    const cursor =
      olderHistoryCursorRef.current ||
      (() => {
        const oldest = messagesRef.current.find(
          (message) => !message.view_once,
        );
        return oldest ? { created_at: oldest.created_at, id: oldest.id } : null;
      })();
    if (!cursor) {
      setHasMoreHistory(false);
      return;
    }

    olderHistoryInFlightRef.current = true;
    setLoadingOlderMessages(true);
    try {
      // Reopen/pagination first consumes older rows already stored locally.
      // Only when that local range is exhausted do we ask Supabase for a page.
      let fetchedFromServer = false;
      let pageRows = await readPrivateChatLocalMessagesBefore(
        userId,
        chatId,
        cursor.created_at,
        cursor.id,
        OLDER_HISTORY_PAGE_SIZE,
      );
      if (!pageRows.length) {
        const { data, error } = await (supabase as any)
          .from("private_messages")
          .select("*")
          .eq("chat_id", chatId)
          .or(
            `created_at.lt.${cursor.created_at},and(created_at.eq.${cursor.created_at},id.lt.${cursor.id})`,
          )
          .order("created_at", { ascending: false })
          .order("id", { ascending: false })
          .limit(OLDER_HISTORY_PAGE_SIZE);
        if (error) throw error;
        const serverRows = (data ?? []) as any[];
        if (!serverRows.length) {
          setHasMoreHistory(false);
          return;
        }
        fetchedFromServer = true;
        const messageIds = serverRows
          .filter((row) => !row.view_once)
          .map((row) => String(row.id));
        let reactionRows: any[] = [];
        if (messageIds.length) {
          const { data: reactions, error: reactionError } = await (
            supabase as any
          )
            .from("private_message_reactions")
            .select("id,chat_id,message_id,user_id,emoji")
            .in("message_id", messageIds);
          if (reactionError) throw reactionError;
          reactionRows = reactions ?? [];
        }
        await savePrivateChatHistoryPage(
          userId,
          chatId,
          serverRows,
          reactionRows,
        );
        // UI history is chronological; Supabase returns this keyset page newest-first.
        pageRows = serverRows.slice().reverse();
        setHasMoreHistory(serverRows.length === OLDER_HISTORY_PAGE_SIZE);
      }

      if (!pageRows.length) return;
      // Move the keyset cursor even when some returned rows are hidden locally,
      // preventing a hidden page from being requested repeatedly.
      const oldestInPage = pageRows[0];
      olderHistoryCursorRef.current = {
        created_at: String(oldestInPage.created_at),
        id: String(oldestInPage.id),
      };
      const visiblePageRows = pageRows.filter(
        (row) =>
          row?.id &&
          (row.view_once || !hiddenForMeRef.current.has(String(row.id))),
      );
      const pageMessages = visiblePageRows.map((row) =>
        normalizeMessage(
          row,
          row.sender_id === userId ? currentProfile : otherPerson,
        ),
      );

      const pageReactionRows = await readPrivateChatLocalReactionsForMessages(
        userId,
        chatId,
        pageMessages
          .filter((message) => !message.view_once)
          .map((message) => message.id),
      );
      const pageReactionMap: ReactionMap = {};
      const pageOnePerUser = new Map<string, any>();
      for (const row of pageReactionRows as any[]) {
        pageOnePerUser.set(`${row.message_id}:${row.user_id}`, row);
      }
      for (const row of pageOnePerUser.values()) {
        pageReactionMap[row.message_id] ||= {};
        pageReactionMap[row.message_id][row.emoji] ||= [];
        pageReactionMap[row.message_id][row.emoji].push(row.user_id);
      }
      for (const [messageId, emojiMap] of Object.entries(pageReactionMap)) {
        persistedReactionSignaturesRef.current.set(
          messageId,
          JSON.stringify(
            Object.entries(emojiMap).flatMap(([emoji, users]) =>
              users.map((user_id) => ({ user_id, emoji })),
            ),
          ),
        );
      }

      if (pageMessages.length) {
        updateMessagesAndCache((current) => {
          const byId = new Map(current.map((message) => [message.id, message]));
          for (const message of pageMessages) {
            if (byId.has(message.id)) continue;
            byId.set(message.id, {
              ...message,
              meta: {
                ...message.meta,
                ...(pageReactionMap[message.id]
                  ? { reactions: pageReactionMap[message.id] }
                  : {}),
              },
            });
          }
          return [...byId.values()].sort((a, b) =>
            a.created_at.localeCompare(b.created_at),
          );
        });
        if (Object.keys(pageReactionMap).length) {
          setMessageReactions((current) => ({
            ...current,
            ...pageReactionMap,
          }));
        }
        void hydrateMedia(pageMessages);
      }
      if (!fetchedFromServer && pageRows.length > 0) {
        // Local pages may be followed by another local page or by an uncached
        // server page. Keep the sentinel open for that next keyset request.
        setHasMoreHistory(true);
      }
    } catch (error) {
      // Do not keep auto-paginating a reply jump after a history page failed.
      // The existing history warning is shown below; the user can retry later.
      if (pendingReplyNavigationIdRef.current) {
        pendingReplyNavigationIdRef.current = null;
      }
      console.warn(
        "[1Go] Older private-chat history could not be loaded:",
        error,
      );
      showNotice(
        "History unavailable",
        "Older messages could not be loaded. Please try again.",
        "warning",
      );
    } finally {
      olderHistoryInFlightRef.current = false;
      setLoadingOlderMessages(false);
    }
  }, [
    chatId,
    currentProfile,
    hasMoreHistory,
    hydrateMedia,
    otherPerson,
    showNotice,
    updateMessagesAndCache,
  ]);

  useEffect(() => {
    if (!chatId) return;

    // Supabase normally reconnects its WebSocket automatically. However, a
    // channel can remain in CHANNEL_ERROR after a transport failure. Rebuild
    // the chat channel in that case, and reconcile missed rows after it joins.
    let cancelled = false;
    let channel: any = null;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    let stableConnectionTimer: ReturnType<typeof setTimeout> | null = null;
    let fallbackSyncTimer: ReturnType<typeof setTimeout> | null = null;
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

    const clearFallbackSyncTimer = () => {
      if (fallbackSyncTimer) {
        clearTimeout(fallbackSyncTimer);
        fallbackSyncTimer = null;
      }
    };

    // Realtime is only a wake-up signal; the ordered change log remains the
    // source of truth. While the socket is down, pull only changes after the
    // saved sequence so messages and receipts continue to arrive without a
    // full conversation reload.
    const scheduleDisconnectedSync = () => {
      if (cancelled || isConnected || fallbackSyncTimer) return;
      fallbackSyncTimer = setTimeout(async () => {
        fallbackSyncTimer = null;
        if (cancelled || isConnected) return;
        try {
          const network = await getOfflineNetworkState();
          if (network.isOnline) await reconcileLiveMessages();
        } catch (syncError) {
          console.warn(
            "[1Go] Private chat disconnected catch-up failed:",
            syncError,
          );
        }
        scheduleDisconnectedSync();
      }, 15000);
    };

    const replaceChannel = (reason: string, immediate = false) => {
      if (cancelled) return;

      const previousChannel = channel;
      channel = null;
      isConnected = false;
      scheduleDisconnectedSync();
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
          "postgres_changes",
          {
            event: "INSERT",
            schema: "public",
            table: "private_chat_changes",
            filter: `chat_id=eq.${chatId}`,
          },
          () => {
            void reconcileLiveMessages().catch((syncError: unknown) =>
              console.warn(
                "[1Go] Ordered private-chat sync failed:",
                syncError,
              ),
            );
          },
        )
        .on(
          "broadcast",
          { event: "private_chat_viewed" },
          ({ payload }: { payload?: any }) => {
            const senderId = payload?.user_id;
            if (
              !senderId ||
              senderId === currentUserRef.current ||
              (otherPerson?.id && senderId !== otherPerson.id)
            )
              return;
            // The broadcast controls only the transient eye indicator. Read
            // receipts themselves must arrive through the ordered change log.
            showPeerViewedEye();
          },
        )
        .on("broadcast", { event: "private_message_read_receipt" }, () => {
          void reconcileLiveMessages();
        })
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
            )
              return;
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
            )
              return;
            // Ordinary messages are obtained from the ordered log. View Once
            // is intentionally outside permanent storage and gets one targeted
            // read so its existing ephemeral behaviour remains intact.
            void (async () => {
              try {
                if (payload?.view_once === true) {
                  const { data, error } = await (supabase as any)
                    .from("private_messages")
                    .select(
                      "id,chat_id,sender_id,message_type,message_body,media_url,created_at,delivered_at,read_at,view_once",
                    )
                    .eq("id", messageId)
                    .eq("chat_id", chatId)
                    .eq("view_once", true)
                    .maybeSingle();
                  if (error) throw error;
                  if (data?.view_once) {
                    const item = normalizeMessage(data, otherPerson);
                    updateMessagesAndCache((current) =>
                      current.some((row) => row.id === item.id)
                        ? current.map((row) =>
                            row.id === item.id ? { ...row, ...item } : row,
                          )
                        : [...current, item]
                            .sort((a, b) =>
                              a.created_at.localeCompare(b.created_at),
                            )
                            .slice(-MAX_MESSAGES),
                    );
                  }
                }
                await reconcileLiveMessages();
              } catch (error) {
                console.warn("[1Go] Private message wake-up failed:", error);
              }
            })();
          },
        )
        .on("broadcast", { event: "private_message_reaction_changed" }, () => {
          // Broadcast is a wake-up only; reaction rows are read from SQLite
          // after their ordered event has been committed.
          void reconcileLiveMessages();
        });

      channel = nextChannel;
      channelRef.current = nextChannel;
      nextChannel.subscribe((status, error) => {
        if (cancelled || channel !== nextChannel) return;

        if (status === "SUBSCRIBED") {
          const isReconnection = hasConnectedBefore;
          isConnected = true;
          clearFallbackSyncTimer();
          hasConnectedBefore = true;
          if (stableConnectionTimer) clearTimeout(stableConnectionTimer);
          stableConnectionTimer = setTimeout(() => {
            retryAttempt = 0;
            stableConnectionTimer = null;
          }, 30000);

          console.log(`[1Go] Private chat realtime connected: ${chatId}`);
          // Reconcile after the initial join as well as every reconnect. This
          // catches rows created while this device was joining the channel.
          if (isReconnection) {
            viewAnnouncementSentForFocusRef.current = false;
            void reconcileLiveMessages().catch((refreshError: unknown) => {
              console.warn(
                "[1Go] Private chat sequence catch-up failed:",
                refreshError,
              );
            });
          } else {
            void reconcileLiveMessages().catch((refreshError: unknown) => {
              console.warn(
                "[1Go] Private chat reconciliation after subscribe failed:",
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
          console.warn(
            `[1Go] Private chat realtime ${String(status).toLowerCase()}; reconnecting: ${chatId}`,
            error instanceof Error
              ? error.message
              : (error ?? "transport unavailable"),
          );
          replaceChannel(String(status).toLowerCase());
        }
      });
    };

    connectChannel();

    // Realtime is primary. While its socket is disconnected, a bounded
    // 15-second sequence-only catch-up runs; it never reloads full history.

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
        } else {
          void reconcileLiveMessages().catch((refreshError: unknown) => {
            console.warn(
              "[1Go] Private chat foreground catch-up failed:",
              refreshError,
            );
          });
        }
      },
    );

    return () => {
      cancelled = true;
      clearRetryTimer();
      clearFallbackSyncTimer();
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
    otherPerson,
    publishChatViewed,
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

  const invertedListItems = useMemo<ListItem[]>(
    () => listItems.slice().reverse(),
    [listItems],
  );

  const searchMatches = useMemo(() => {
    const query = searchText.trim().toLowerCase();
    if (!query) return [];
    return messages.filter((message) =>
      displayBody(message).toLowerCase().includes(query),
    );
  }, [messages, searchText]);

  const scrollToMessage = useCallback(
    (messageId: string) => {
      const index = invertedListItems.findIndex(
        (item: ListItem) => item.kind === "message" && item.id === messageId,
      );
      if (index >= 0)
        listRef.current?.scrollToIndex({
          index,
          animated: true,
          viewPosition: 0.45,
        });
    },
    [invertedListItems],
  );

  const findMessageListIndex = useCallback(
    (messageId: string) =>
      invertedListItems.findIndex((entry: ListItem) =>
        entry.kind === "message"
          ? entry.message.id === messageId
          : entry.kind === "mediaGroup"
            ? entry.messages.some(
                (groupMessage) => groupMessage.id === messageId,
              )
            : false,
      ),
    [invertedListItems],
  );

  const highlightAndNavigateToReplyTarget = useCallback(
    (messageId: string, index: number) => {
      pendingReplyNavigationIdRef.current = null;
      if (replyHighlightTimeoutRef.current) {
        clearTimeout(replyHighlightTimeoutRef.current);
        replyHighlightTimeoutRef.current = null;
      }
      replyNavigationInProgressRef.current = true;
      replyNavigationRetryRef.current = false;
      setHighlightedReplyMessageId(messageId);
      replyHighlightTimeoutRef.current = setTimeout(() => {
        setHighlightedReplyMessageId((current) =>
          current === messageId ? null : current,
        );
        replyNavigationInProgressRef.current = false;
        replyNavigationRetryRef.current = false;
        replyHighlightTimeoutRef.current = null;
      }, 1900);
      requestAnimationFrame(() => {
        listRef.current?.scrollToIndex({
          index,
          animated: true,
          viewPosition: 0.45,
        });
      });
    },
    [],
  );

  const openRepliedMessage = useCallback(
    (messageId: string) => {
      if (!messageId) return;
      const index = findMessageListIndex(messageId);
      if (index >= 0) {
        highlightAndNavigateToReplyTarget(messageId, index);
        return;
      }

      // The referenced message may be in an older, not-yet-loaded page.
      // Keep the target pending while the existing local-first history pager
      // loads pages; the effect below navigates as soon as it appears.
      pendingReplyNavigationIdRef.current = messageId;
      if (
        !loadingOlderMessages &&
        hasMoreHistory &&
        !olderHistoryInFlightRef.current
      ) {
        void loadOlderMessages();
      } else if (!loadingOlderMessages && !hasMoreHistory) {
        pendingReplyNavigationIdRef.current = null;
        showNotice(
          "Message unavailable",
          "The original message is no longer available in this conversation history.",
          "info",
        );
      }
    },
    [
      findMessageListIndex,
      hasMoreHistory,
      highlightAndNavigateToReplyTarget,
      loadOlderMessages,
      loadingOlderMessages,
      showNotice,
    ],
  );

  useEffect(() => {
    const messageId = pendingReplyNavigationIdRef.current;
    if (!messageId) return;
    const index = findMessageListIndex(messageId);
    if (index >= 0) {
      highlightAndNavigateToReplyTarget(messageId, index);
      return;
    }
    if (loadingOlderMessages || olderHistoryInFlightRef.current) return;
    if (hasMoreHistory) {
      void loadOlderMessages();
      return;
    }
    pendingReplyNavigationIdRef.current = null;
    showNotice(
      "Message unavailable",
      "The original message is no longer available in this conversation history.",
      "info",
    );
  }, [
    findMessageListIndex,
    hasMoreHistory,
    highlightAndNavigateToReplyTarget,
    loadOlderMessages,
    loadingOlderMessages,
    showNotice,
  ]);

  useEffect(
    () => () => {
      if (replyHighlightTimeoutRef.current) {
        clearTimeout(replyHighlightTimeoutRef.current);
        replyHighlightTimeoutRef.current = null;
      }
    },
    [],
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
      const pendingId = params.messageId || params.optimisticId || null;
      const readCancellation = async () =>
        pendingId
          ? await getOfflinePreference<any>(
              currentUserId,
              privatePendingCancellationKey(pendingId),
              null,
            ).catch(() => null)
          : null;
      const cancelledBeforeInsert =
        Boolean(
          pendingId && cancelledPendingMessageIdsRef.current.has(pendingId),
        ) || Boolean((await readCancellation())?.message_body);
      if (cancelledBeforeInsert && pendingId) {
        if (params.mediaUrl && !/^https?:\/\//i.test(params.mediaUrl)) {
          const cancelledPath = storagePathFromValue(
            params.mediaUrl,
            STORAGE_BUCKET,
          );
          if (cancelledPath) {
            await supabase.storage
              .from(STORAGE_BUCKET)
              .remove([cancelledPath])
              .catch(() => undefined);
          }
        }
        const marker = await readCancellation();
        const existing = messagesRef.current.find(
          (message) => message.id === pendingId,
        );
        const cancelledRawBody = String(
          marker?.message_body ||
            encodeBody("This message was deleted", {
              ...(existing?.meta || params.meta || {}),
              deleted: true,
              editedAt: null,
              payload: {
                ...((existing?.meta || params.meta || {}).payload || {}),
                deletedAt: new Date().toISOString(),
              },
            }),
        );
        const cancelledMeta = {
          ...(existing?.meta || params.meta || {}),
          deleted: true,
          editedAt: null,
          payload: {
            ...((existing?.meta || params.meta || {}).payload || {}),
            deletedAt: new Date().toISOString(),
          },
        } as PrivateMeta;
        const cancelledMessage: Message = {
          ...(existing ||
            makeOptimisticMessage({
              id: pendingId,
              chatId,
              senderId: currentUserId,
              type: params.type,
              body: "This message was deleted",
              sender: currentProfile,
            })),
          id: pendingId,
          chat_id: chatId,
          sender_id: currentUserId,
          message_type: params.type,
          rawBody: cancelledRawBody,
          body: "This message was deleted",
          media_url: null,
          meta: cancelledMeta,
          optimistic: false,
          deliveryStatus: "sent",
          deliveryError: null,
        };
        updateMessagesAndCache((current) => {
          const found = current.some((message) => message.id === pendingId);
          return found
            ? current.map((message) =>
                message.id === pendingId ? cancelledMessage : message,
              )
            : [...current, cancelledMessage]
                .sort((a, b) => a.created_at.localeCompare(b.created_at))
                .slice(-MAX_MESSAGES);
        });

        return cancelledMessage;
      }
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
      if (!params.viewOnce && data) {
        await savePrivateChatLocalMessage(currentUserId, chatId, data);
      }
      let item = normalizeMessage(data, currentProfile);
      const cancellationMarker = pendingId
        ? await getOfflinePreference<any>(
            currentUserId,
            privatePendingCancellationKey(pendingId),
            null,
          ).catch(() => null)
        : null;
      if (
        pendingId &&
        (cancelledPendingMessageIdsRef.current.has(pendingId) ||
          cancellationMarker?.message_body)
      ) {
        const markerBody = String(
          cancellationMarker?.message_body ||
            encodeBody("This message was deleted", {
              ...item.meta,
              deleted: true,
              editedAt: null,
              payload: {
                ...(item.meta.payload || {}),
                deletedAt: new Date().toISOString(),
              },
            }),
        );
        const { data: deletedRow, error: deleteError } = await (supabase as any)
          .from("private_messages")
          .update({ message_body: markerBody, media_url: null })
          .eq("id", pendingId)
          .eq("sender_id", currentUserId)
          .select(
            "id, chat_id, sender_id, message_type, message_body, media_url, created_at, delivered_at, read_at, view_once",
          )
          .maybeSingle();
        if (deleteError) {
          console.warn(
            "[1Go] Could not finalize a cancelled message on the server:",
            deleteError.message || deleteError,
          );
        }
        if (params.mediaUrl && !/^https?:\/\//i.test(params.mediaUrl)) {
          const cancelledPath = storagePathFromValue(
            params.mediaUrl,
            STORAGE_BUCKET,
          );
          if (cancelledPath) {
            await supabase.storage
              .from(STORAGE_BUCKET)
              .remove([cancelledPath])
              .catch(() => undefined);
          }
        }
        if (deletedRow) {
          item = normalizeMessage(deletedRow, currentProfile);
        } else {
          const deletedMeta: PrivateMeta = {
            ...item.meta,
            deleted: true,
            editedAt: null,
            payload: {
              ...(item.meta.payload || {}),
              deletedAt: new Date().toISOString(),
            },
          };
          item = {
            ...item,
            rawBody: markerBody,
            body: "This message was deleted",
            media_url: null,
            meta: deletedMeta,
            optimistic: false,
            deliveryStatus: "sent",
            deliveryError: null,
          };
        }
        updateMessagesAndCache((current) =>
          current.map((message) => (message.id === pendingId ? item : message)),
        );
        if (!item.view_once)
          await savePrivateChatLocalMessage(
            currentUserId,
            chatId,
            deletedRow || item,
          ).catch(() => undefined);

        return item;
      }
      const liveChannel = channelRef.current;
      if (liveChannel && item.id) {
        void liveChannel
          .send({
            type: "broadcast",
            event: "private_message_created",
            payload: {
              message_id: item.id,
              sender_id: item.sender_id,
              view_once: Boolean(item.view_once),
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
          mediaKey: `private-pending-upload:${chatId}:${params.message.id}`,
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
        const cancellationMarker = await getOfflinePreference<any>(
          userId,
          privatePendingCancellationKey(params.message.id),
          null,
        ).catch(() => null);
        if (
          cancelledPendingMessageIdsRef.current.has(params.message.id) ||
          cancellationMarker?.message_body
        ) {
          await removeStoredMedia(
            userId,
            `private-pending-upload:${chatId}:${params.message.id}`,
          ).catch(() => undefined);
          return;
        }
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
        if (cancelledPendingMessageIdsRef.current.has(params.message.id)) {
          await removeStoredMedia(
            userId,
            `private-pending-upload:${chatId}:${params.message.id}`,
          ).catch(() => undefined);
          return;
        }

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
            .then(() => reconcileLiveMessages())
            .catch((syncError) =>
              console.warn(
                "[1Go Offline] Private attachment sync will retry:",
                syncError,
              ),
            );
        }
      } catch (error: any) {
        const cancellationMarker = await getOfflinePreference<any>(
          userId,
          privatePendingCancellationKey(params.message.id),
          null,
        ).catch(() => null);
        if (
          cancelledPendingMessageIdsRef.current.has(params.message.id) ||
          cancellationMarker?.message_body
        ) {
          await removeStoredMedia(
            userId,
            `private-pending-upload:${chatId}:${params.message.id}`,
          ).catch(() => undefined);
          return;
        }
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
    [chatId, reconcileLiveMessages, updateMessagesAndCache],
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
    requestAnimationFrame(() => scrollToLatest(true));

    const queueMessage = async () => {
      if (viewOnceNext) {
        throw new Error(
          "View Once messages require an internet connection and cannot be queued offline.",
        );
      }
      const cancellationMarker = await getOfflinePreference<any>(
        currentUserId,
        privatePendingCancellationKey(messageId),
        null,
      ).catch(() => null);
      if (
        cancelledPendingMessageIdsRef.current.has(messageId) ||
        cancellationMarker?.message_body
      ) {
        return;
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
      if (cancelledPendingMessageIdsRef.current.has(messageId)) return;
      updateMessagesAndCache((current) =>
        current.map((message) =>
          message.id === messageId ? queuedMessage : message,
        ),
      );
      consumeViewOnceMode();
      void runOfflineSyncCycle(currentUserId)
        .then(() => reconcileLiveMessages())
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
    reconcileLiveMessages,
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
          `private-pending-upload:${chatId}:${message.id}`,
        ).catch(() => null);
        const downloaded =
          stored ||
          (await getStoredMedia(
            currentUserId,
            `private:${chatId}:${message.id}`,
          ).catch(() => null));
        const localUri = downloaded?.localUri || mediaUrls[message.id];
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
            .then(() => reconcileLiveMessages())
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
              .then(() => reconcileLiveMessages())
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
    if (recorderActionInProgress.current || recording || voiceDraft) return;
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
  }, [audioRecorder, recording, voiceDraft, publishChatActivity, showNotice]);

  const stopRecording = useCallback(async () => {
    if (!recording || recorderActionInProgress.current) return;
    recorderActionInProgress.current = true;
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
      if (!uri)
        throw new Error("The recorded voice note file could not be found.");
      const localFile = new File(uri);
      const fileSize = Number(localFile.size || 0);
      if (!fileSize || fileSize < 1000) {
        throw new Error(
          `The recorded audio file is empty or incomplete (${fileSize} bytes). Please record again.`,
        );
      }
      setVoiceDraft({ uri, durationSeconds });
    } catch (error: any) {
      console.error("[1Go] Stop recording failed:", error);
      showNotice(
        "Recording unavailable",
        error?.message || "The recorded voice note could not be prepared.",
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
  }, [
    audioRecorder,
    recording,
    recordingSeconds,
    publishChatActivity,
    showNotice,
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
    if (!voiceDraft || sendingVoiceDraft || recorderActionInProgress.current)
      return;
    recorderActionInProgress.current = true;
    setSendingVoiceDraft(true);
    let uploadedPath: string | null = null;
    let optimisticId: string | null = null;
    try {
      const { uri, durationSeconds } = voiceDraft;
      const senderId = currentUserRef.current;
      if (!senderId || !chatId)
        throw new Error("Your account session is not ready.");
      const localFile = new File(uri);
      const fileSize = Number(localFile.size || 0);
      if (!fileSize || fileSize < 1000)
        throw new Error(
          "The recorded audio file is empty or incomplete. Please record again.",
        );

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
          sizeBytes: fileSize,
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
      requestAnimationFrame(() => scrollToLatest(true));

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
        setVoiceDraft(null);
        return;
      }

      const arrayBuffer = await localFile.arrayBuffer();
      if (arrayBuffer.byteLength < 1000)
        throw new Error(
          "The recorded audio data is incomplete. Please record again.",
        );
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
      if (saved?.meta.deleted) {
        uploadedPath = null;
        setReplyingTo(null);
        setVoiceDraft(null);
        return;
      }
      uploadedPath = null;
      updateMessagesAndCache((current) =>
        current.filter((message) => message.id !== optimisticId),
      );
      setReplyingTo(null);
      setVoiceDraft(null);
      if (saved?.id) {
        setMediaUrls((current) => {
          const next = { ...current };
          if (optimisticId) delete next[optimisticId];
          next[saved.id] = uri;
          return next;
        });
        void hydrateMedia([saved]);
      }
      requestAnimationFrame(() => scrollToLatest(true));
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
          setVoiceDraft(null);
        }
      }
      if (uploadedPath)
        await supabase.storage
          .from(STORAGE_BUCKET)
          .remove([uploadedPath])
          .catch(() => undefined);
      console.error("[1Go] Send audio failed:", error);
      showNotice(
        "Voice message failed",
        error?.message || "Please try again.",
        "danger",
      );
    } finally {
      setSendingVoiceDraft(false);
      recorderActionInProgress.current = false;
      await setAudioModeAsync({
        playsInSilentMode: true,
        allowsRecording: false,
      }).catch(() => undefined);
    }
  }, [
    voiceDraft,
    sendingVoiceDraft,
    chatId,
    currentProfile,
    replyingTo,
    viewOnceNext,
    updateMessagesAndCache,
    queuePrivateAttachment,
    consumeViewOnceMode,
    persistMessage,
    hydrateMedia,
    scrollToLatest,
    showNotice,
  ]);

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
      requestAnimationFrame(() => scrollToLatest(true));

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
            ...(Number(asset.width) > 0 ? { width: Number(asset.width) } : {}),
            ...(Number(asset.height) > 0
              ? { height: Number(asset.height) }
              : {}),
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
        if (item.meta.deleted) {
          setReplyingTo(null);
          return;
        }

        updateMessagesAndCache((current) =>
          current.filter((message) => message.id !== optimistic.id),
        );

        setMediaUrls((current) => ({
          ...current,
          [item.id]: optimizedAsset.uri,
        }));

        void hydrateMedia([item]);

        setReplyingTo(null);
        requestAnimationFrame(() => scrollToLatest(true));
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
      requestAnimationFrame(() => scrollToLatest(true));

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
            ...(Number(asset.width) > 0 ? { width: Number(asset.width) } : {}),
            ...(Number(asset.height) > 0
              ? { height: Number(asset.height) }
              : {}),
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
        if (item.meta.deleted) {
          setReplyingTo(null);
          return;
        }

        updateMessagesAndCache((current) =>
          current.filter((message) => message.id !== optimistic.id),
        );

        setMediaUrls((current) => ({
          ...current,
          [item.id]: optimizedVideo.uri,
        }));

        void hydrateMedia([item]);

        setReplyingTo(null);
        requestAnimationFrame(() => scrollToLatest(true));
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

  const nextImageCropIndex = useCallback(
    (items: PendingMedia[] | null, currentIndex: number) => {
      if (!items) return null;
      const nextIndex = items.findIndex(
        (item, index) => index > currentIndex && item.kind === "image",
      );
      return nextIndex >= 0 ? nextIndex : null;
    },
    [],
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
      setCropTargetIndex((current) =>
        current === null ? null : nextImageCropIndex(pendingMedia, current),
      );
    },
    [cropTargetIndex, nextImageCropIndex, pendingMedia],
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
      const firstImageIndex = selected.findIndex(
        (item) => item.kind === "image",
      );
      setCropTargetIndex(firstImageIndex >= 0 ? firstImageIndex : null);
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
      setCropTargetIndex(0);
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
        requestAnimationFrame(() => scrollToLatest(true));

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
          if (saved?.meta.deleted) {
            setReplyingTo(null);
            return;
          }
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
        const savedDocument = await persistMessage({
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
        if (savedDocument?.meta.deleted) {
          await supabase.storage
            .from(STORAGE_BUCKET)
            .remove([stored])
            .catch(() => undefined);
          return;
        }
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
      requestAnimationFrame(() => scrollToLatest(true));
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
      requestAnimationFrame(() => scrollToLatest(true));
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
        message.view_once ||
        message.optimistic ||
        (message.deliveryStatus !== undefined &&
          message.deliveryStatus !== "sent")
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
      message.optimistic ||
      (message.deliveryStatus !== undefined &&
        message.deliveryStatus !== "sent") ||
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

  const cancelPendingPrivateMessage = useCallback(
    async (message: Message) => {
      if (!currentUserId || message.sender_id !== currentUserId) return;
      cancelledPendingMessageIdsRef.current.add(message.id);
      const deletedAt = new Date().toISOString();
      const deletedMeta: PrivateMeta = {
        ...message.meta,
        deleted: true,
        editedAt: null,
        payload: { ...(message.meta.payload || {}), deletedAt },
      };
      const deletedBody = encodeBody("This message was deleted", deletedMeta);
      const tombstone: Message = {
        ...message,
        rawBody: deletedBody,
        body: "This message was deleted",
        media_url: null,
        meta: deletedMeta,
        optimistic: false,
        deliveryStatus: "sent",
        deliveryError: null,
      };

      setSelectedMessage(null);
      setDeleteChoiceMessage(null);
      setReplyingTo((current) => (current?.id === message.id ? null : current));
      updateMessagesAndCache((current) =>
        current.map((item) => (item.id === message.id ? tombstone : item)),
      );
      setMediaUrls((current) => {
        const next = { ...current };
        delete next[message.id];
        return next;
      });
      if (chatId) {
        void removeStoredMedia(
          currentUserId,
          `private-pending-upload:${chatId}:${message.id}`,
        ).catch(() => undefined);
      }

      try {
        await setOfflinePreference(
          currentUserId,
          privatePendingCancellationKey(message.id),
          {
            message_body: deletedBody,
            cachedMessage: tombstone,
            cancelledAt: deletedAt,
          },
        );
      } catch (storageError: any) {
        console.warn(
          "[1Go Offline] Could not persist pending-message cancellation:",
          storageError?.message || storageError,
        );
      }

      // The row may already have been accepted by Supabase even though the
      // client still says Sending. Soft-delete it when it exists; no error is
      // shown when it has not reached the server yet.
      try {
        const { data, error } = await (supabase as any)
          .from("private_messages")
          .update({ message_body: deletedBody, media_url: null })
          .eq("id", message.id)
          .eq("sender_id", currentUserId)
          .select(
            "id, chat_id, sender_id, message_type, message_body, media_url, created_at, delivered_at, read_at, view_once",
          )
          .maybeSingle();
        if (error) {
          console.warn(
            "[1Go] Pending message cancellation will finish locally/on sync:",
            error.message || error,
          );
        } else if (data) {
          const saved = normalizeMessage(data, currentProfile);
          updateMessagesAndCache((current) =>
            current.map((item) => (item.id === message.id ? saved : item)),
          );
        }
      } catch (serverError: any) {
        console.warn(
          "[1Go] Pending message cancellation will finish on sync:",
          serverError?.message || serverError,
        );
      }
      showNotice(
        "Message deleted",
        "The message was cancelled and deleted.",
        "success",
      );
    },
    [chatId, currentProfile, currentUserId, showNotice, updateMessagesAndCache],
  );

  const deleteForEveryone = useCallback(
    async (message: Message) => {
      if (
        message.optimistic ||
        message.deliveryStatus === "sending" ||
        message.deliveryStatus === "queued" ||
        message.deliveryStatus === "failed"
      ) {
        await cancelPendingPrivateMessage(message);
        return;
      }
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
        if (chatId && currentUserId) {
          void removeStoredMedia(
            currentUserId,
            `private:${chatId}:${message.id}`,
          ).catch(() => undefined);
        }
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
    [
      cancelPendingPrivateMessage,
      currentProfile,
      currentUserId,
      showNotice,
      updateMessagesAndCache,
    ],
  );

  const deleteMessage = useCallback(
    (message: Message) => {
      if (message.sender_id !== currentUserId || message.meta.deleted) {
        return;
      }

      setSelectedMessage(null);
      if (
        message.optimistic ||
        message.deliveryStatus === "sending" ||
        message.deliveryStatus === "queued" ||
        message.deliveryStatus === "failed"
      ) {
        void cancelPendingPrivateMessage(message);
        return;
      }
      setDeleteChoiceMessage(message);
    },
    [cancelPendingPrivateMessage, currentUserId],
  );

  const reactToMessage = useCallback(
    async (message: Message, emoji: string) => {
      if (!currentUserId || message.meta.deleted || message.view_once) return;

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
      const previousStoragePath = chatWallpaperStoragePath;
      const previousLocalMediaKey =
        chatAppearanceCache.get(privateChatAppearanceKey(currentUserId, chatId))
          ?.wallpaper_media_key ?? null;
      try {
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
        await persistChatAppearanceLocally({
          wallpaper_color: background,
          wallpaper_url: null,
          wallpaper_uri: null,
          wallpaper_media_key: null,
          accent_color: chatAccent,
          doodle_mode: chatDoodleMode,
        });
        if (previousLocalMediaKey) {
          await removeStoredMedia(currentUserId, previousLocalMediaKey).catch(
            () => undefined,
          );
        }
        if (previousStoragePath) {
          const { error: removeError } = await supabase.storage
            .from(STORAGE_BUCKET)
            .remove([previousStoragePath]);
          if (removeError) {
            console.warn(
              "[1Go Private Chat] Previous wallpaper cleanup failed:",
              removeError.message,
            );
          }
        }
        setThemeVisible(false);
      } catch (error: any) {
        showNotice(
          "Theme not saved",
          error?.message || "Please try again.",
          "danger",
        );
      }
    },
    [
      chatId,
      chatAccent,
      chatDoodleMode,
      chatWallpaperStoragePath,
      currentUserId,
      persistChatAppearanceLocally,
      showNotice,
    ],
  );

  const saveChatDoodleMode = useCallback(
    async (mode: "neutral" | "theme" | null) => {
      if (!chatId || !currentUserId) return;
      const previous = chatDoodleMode;
      setChatDoodleMode(mode);
      try {
        const { error } = await (supabase as any)
          .from("conversation_preferences")
          .upsert(
            {
              user_id: currentUserId,
              conversation_type: "message",
              conversation_id: chatId,
              doodle_mode: mode,
            },
            { onConflict: "user_id,conversation_type,conversation_id" },
          );
        if (error) throw error;
        const appearance = chatAppearanceCache.get(
          privateChatAppearanceKey(currentUserId, chatId),
        );
        await persistChatAppearanceLocally({
          wallpaper_color: appearance?.wallpaper_color ?? chatBackgroundColor,
          wallpaper_url: appearance?.wallpaper_url ?? chatWallpaperStoragePath,
          wallpaper_uri: appearance?.wallpaper_uri ?? chatWallpaperUrl,
          wallpaper_media_key: appearance?.wallpaper_media_key ?? null,
          accent_color: chatAccent,
          doodle_mode: mode,
        });
      } catch (error: any) {
        setChatDoodleMode(previous);
        showNotice(
          "Doodle setting not saved",
          error?.message || "Please try again.",
          "danger",
        );
      }
    },
    [
      chatAccent,
      chatBackgroundColor,
      chatDoodleMode,
      chatId,
      chatWallpaperStoragePath,
      chatWallpaperUrl,
      currentUserId,
      persistChatAppearanceLocally,
      showNotice,
    ],
  );

  const removeChatWallpaper = useCallback(async () => {
    if (!chatId || !currentUserId) return;
    const storagePath = chatWallpaperStoragePath;
    const oldAppearance = chatAppearanceCache.get(
      privateChatAppearanceKey(currentUserId, chatId),
    );
    const wallpaperMediaKey =
      oldAppearance?.wallpaper_media_key ||
      (storagePath ? `private-chat-wallpaper:${chatId}:${storagePath}` : null);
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
            doodle_mode: null,
          },
          { onConflict: "user_id,conversation_type,conversation_id" },
        );
      if (error) throw error;
      await persistChatAppearanceLocally({
        wallpaper_color: null,
        wallpaper_url: null,
        wallpaper_uri: null,
        wallpaper_media_key: null,
        accent_color: chatAccent,
        doodle_mode: null,
      });
      if (wallpaperMediaKey) {
        await removeStoredMedia(currentUserId, wallpaperMediaKey).catch(
          () => undefined,
        );
      }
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
      setChatDoodleMode(null);
      setThemeVisible(false);
      showNotice(
        "Chat appearance reset",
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
  }, [
    chatId,
    chatAccent,
    chatDoodleMode,
    chatWallpaperStoragePath,
    currentUserId,
    persistChatAppearanceLocally,
    showNotice,
  ]);

  const pickChatWallpaper = useCallback(async () => {
    if (!chatId || !currentUserId) return;
    let uploadedWallpaperPath: string | null = null;
    let uploadedWallpaperMediaKey: string | null = null;
    const previousStoragePath = chatWallpaperStoragePath;
    const previousWallpaperMediaKey =
      chatAppearanceCache.get(privateChatAppearanceKey(currentUserId, chatId))
        ?.wallpaper_media_key ?? null;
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
      uploadedWallpaperPath = stored;
      const signed = await signMedia(stored);
      if (!signed) throw new Error("The wallpaper could not be prepared.");
      const wallpaperMediaKey = `private-chat-wallpaper:${chatId}:${stored}`;
      uploadedWallpaperMediaKey = wallpaperMediaKey;
      const persistedWallpaper = await persistMediaForOffline(currentUserId, {
        mediaKey: wallpaperMediaKey,
        uri: signed,
        mimeType: imageMimeType,
        pinned: true,
      });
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
      await persistChatAppearanceLocally({
        wallpaper_color: null,
        wallpaper_url: stored,
        wallpaper_uri: persistedWallpaper.localUri,
        wallpaper_media_key: wallpaperMediaKey,
        accent_color: chatAccent,
        doodle_mode: chatDoodleMode,
      });
      uploadedWallpaperMediaKey = null;
      if (
        previousWallpaperMediaKey &&
        previousWallpaperMediaKey !== wallpaperMediaKey
      ) {
        await removeStoredMedia(currentUserId, previousWallpaperMediaKey).catch(
          () => undefined,
        );
      }
      uploadedWallpaperPath = null;
      if (previousStoragePath && previousStoragePath !== stored) {
        const { error: removeError } = await supabase.storage
          .from(STORAGE_BUCKET)
          .remove([previousStoragePath]);
        if (removeError) {
          console.warn(
            "[1Go Private Chat] Previous wallpaper cleanup failed:",
            removeError.message,
          );
        }
      }
      setThemeVisible(false);
      showNotice(
        "Wallpaper saved",
        "Your chat background has been updated.",
        "success",
      );
    } catch (error: any) {
      if (uploadedWallpaperPath) {
        await supabase.storage
          .from(STORAGE_BUCKET)
          .remove([uploadedWallpaperPath])
          .catch(() => undefined);
      }
      if (uploadedWallpaperMediaKey) {
        await removeStoredMedia(currentUserId, uploadedWallpaperMediaKey).catch(
          () => undefined,
        );
      }
      showNotice(
        "Wallpaper failed",
        error?.message || "Please try again.",
        "danger",
      );
    }
  }, [
    chatId,
    chatAccent,
    chatWallpaperStoragePath,
    currentUserId,
    persistChatAppearanceLocally,
    showNotice,
  ]);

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
      const userId = currentUserRef.current;
      if (!chatId || !userId || mediaDownloading[item.id] || item.view_once)
        return null;

      setMediaDownloading((current) => ({ ...current, [item.id]: true }));
      try {
        const mediaKey = `private:${chatId}:${item.id}`;
        const fileName = String(
          item.meta.payload?.name ||
            `${item.message_type}-${item.id}.${item.message_type === "image" ? "jpg" : item.message_type === "video" ? "mp4" : "bin"}`,
        );
        const mimeType = getAttachmentMimeType(
          fileName,
          item.meta.payload?.mimeType,
        );

        const alreadyStored = await getStoredMedia(userId, mediaKey).catch(
          () => null,
        );
        if (alreadyStored) {
          setMediaUrls((current) => ({
            ...current,
            [item.id]: alreadyStored.localUri,
          }));
          setMediaDownloaded((current) => ({ ...current, [item.id]: true }));
          return alreadyStored.localUri;
        }

        let sourceUri: string | null = null;
        const existing = mediaUrls[item.id];
        if (
          existing &&
          (existing.startsWith("file://") || existing.startsWith("content://"))
        ) {
          const info = await FileSystem.getInfoAsync(existing);
          if (info.exists && !info.isDirectory) sourceUri = existing;
        }

        if (!sourceUri) {
          sourceUri = await signMedia(
            item.media_url || item.meta.payload?.url || null,
          );
        }
        if (!sourceUri) {
          throw new Error("The media could not be prepared for download.");
        }

        // persistMediaForOffline downloads/copies straight into the single
        // account-scoped media location. Do not create a second chat-media copy.
        const durable = await persistMediaForOffline(userId, {
          mediaKey,
          uri: sourceUri,
          mimeType,
          pinned: true,
        });
        if (currentUserRef.current !== userId) return null;
        const localUri = durable.localUri;
        setMediaUrls((current) => ({ ...current, [item.id]: localUri }));
        setMediaDownloaded((current) => ({ ...current, [item.id]: true }));

        updateMessagesAndCache((current: Message[]) =>
          current.map((message: Message) =>
            message.id === item.id
              ? {
                  ...message,
                  mediaSizeBytes:
                    durable.sizeBytes || message.mediaSizeBytes || undefined,
                }
              : message,
          ),
        );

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

  const savePrivateDocumentOffline = useCallback(
    async (item: Message) => {
      if (item.view_once || (!item.media_url && !item.meta.payload?.url))
        return;
      const savedUri = await downloadPrivateMedia(item);
      if (savedUri) {
        showNotice(
          "File saved",
          "This document is now available offline on this device.",
          "success",
        );
      }
    },
    [downloadPrivateMedia, showNotice],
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
      const safeName = getSafeAttachmentName(fileName, mimeType);

      try {
        // Opening a regular attachment makes it available offline on this
        // device. Reuse the single durable media-store copy on later opens.
        let localUri: string | null = await downloadPrivateMedia(item);
        if (!localUri) {
          localUri = mediaUrls[item.id] || null;
          if (localUri) {
            const info = await FileSystem.getInfoAsync(localUri).catch(
              () => ({ exists: false }) as any,
            );
            if (!info.exists || info.isDirectory) localUri = null;
          }
        }
        if (!localUri) {
          throw new Error(
            "The attachment could not be saved on this device. Check your connection and try again.",
          );
        }
        const downloaded = { uri: localUri };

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
                flags: 1,
                type: mimeType,
              },
            );
            return;
          } catch (intentError) {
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

  const openPrivateMediaPreview = useCallback(
    async (item: Message) => {
      if (!item.media_url || item.view_once) return;
      try {
        // A full image/video view is also a download decision: persist it once
        // so reopening this chat after an app restart uses the local file.
        const localUri = await downloadPrivateMedia(item);
        const uri =
          localUri ||
          mediaUrls[item.id] ||
          (await signMedia(item.media_url, SIGNED_URL_SECONDS)) ||
          mediaPreviewUrls[item.id] ||
          null;
        if (!uri)
          throw new Error("This attachment is not available right now.");
        if (item.message_type === "image") {
          setImagePreviewMessage(item);
          setImagePreview(uri);
        } else if (item.message_type === "video") {
          setVideoPreview({
            uri,
            currentTime: 0,
            autoPlay: true,
            message: item,
          });
        }
      } catch (error: any) {
        showNotice(
          "Media unavailable",
          error?.message || "Could not open this attachment.",
          "warning",
        );
      }
    },
    [downloadPrivateMedia, mediaUrls, mediaPreviewUrls, showNotice],
  );

  const openPrivateSharedRoom = useCallback(
    async (roomId: string) => {
      const userId = currentUserRef.current;
      if (!roomId || !userId) return;
      try {
        const { data, error } = await (supabase as any)
          .from("room_members")
          .select("room_id,status,left_at")
          .eq("room_id", roomId)
          .eq("user_id", userId)
          .maybeSingle();
        if (currentUserRef.current !== userId) return;
        if (error) throw error;
        const status = String(data?.status || "").toLowerCase();
        const activeMembership = Boolean(
          data &&
          data.left_at == null &&
          (data.status == null || status === "active" || status === "muted"),
        );
        if (activeMembership) {
          router.push(`/(app)/room-chat/${roomId}` as never);
          return;
        }
        const { data: roomRecord, error: roomError } = await (supabase as any)
          .from("rooms")
          .select("creator_id")
          .eq("id", roomId)
          .maybeSingle();
        if (currentUserRef.current !== userId) return;
        if (roomError) throw roomError;
        if (String(roomRecord?.creator_id || "") === userId) {
          router.push(`/(app)/room-chat/${roomId}` as never);
          return;
        }
        showNotice(
          "Room access",
          "You are not currently a member of this room. Open its details to continue.",
          "info",
          {
            label: "Open room",
            onPress: () => router.push(`/(app)/room-info/${roomId}` as never),
          },
        );
      } catch (error: any) {
        console.warn("[1Go] Could not check forwarded room membership:", error);
        if (currentUserRef.current !== userId) return;
        showNotice(
          "Room unavailable",
          "Your room access could not be checked. Open the room details to continue.",
          "warning",
          {
            label: "Room details",
            onPress: () => router.push(`/(app)/room-info/${roomId}` as never),
          },
        );
      }
    },
    [showNotice],
  );

  useEffect(() => {
    const item = mediaAlbumViewer?.items?.[mediaAlbumIndex];
    if (!item || item.view_once || !item.media_url || mediaUrls[item.id])
      return;
    let active = true;
    void signMedia(item.media_url, SIGNED_URL_SECONDS)
      .then((uri) => {
        if (active && uri) {
          setMediaUrls((current) =>
            current[item.id] ? current : { ...current, [item.id]: uri },
          );
        }
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [mediaAlbumViewer, mediaAlbumIndex, mediaUrls]);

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
        const own = first.sender_id === displayCurrentUserId;
        const groupIsReplyTarget = item.messages.some(
          (groupMessage) => groupMessage.id === highlightedReplyMessageId,
        );
        return (
          <View
            style={{
              width: "100%",
              alignItems: own ? "flex-end" : "flex-start",
              paddingHorizontal: 8,
              marginVertical: 3,
              position: "relative",
            }}
          >
            <PrivateMediaAlbumGrid
              items={item.messages}
              own={own}
              width={Math.min(screenWidth * 0.72, 300)}
              mediaUrls={mediaUrls}
              previewUrls={mediaPreviewUrls}
              onOpen={(items, index) => {
                setMediaAlbumIndex(index);
                setMediaAlbumViewer({ items, index });
              }}
              onLongPress={(selected) => setSelectedMessage(selected)}
              onReply={(selected) => setReplyingTo(selected)}
            />
            {groupIsReplyTarget ? (
              <View
                pointerEvents="none"
                style={{
                  position: "absolute",
                  left: -4,
                  right: -4,
                  top: -3,
                  bottom: -3,
                  borderRadius: 14,
                  borderWidth: 1,
                  borderColor: `${colors.primary}70`,
                  backgroundColor: `${colors.primary}18`,
                }}
              />
            ) : null}
          </View>
        );
      }
      const message = item.message;
      if (message.message_type === "system_activity") {
        const activity = message.meta.systemActivity ?? {};
        const actorId = String(activity.actor_id ?? message.sender_id ?? "");
        const actorProfile =
          actorId === displayCurrentUserId ? currentProfile : otherPerson;
        const actorName = String(
          activity.actor_name ?? profileName(actorProfile),
        );
        const text = disappearingActivityText(activity, actorName);
        return (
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
              {text}
            </Text>
          </View>
        );
      }
      const replyTargetId = String(
        message.meta.replyToId || message.meta.replyToSnapshot?.id || "",
      );
      const replyTargetMessage = replyTargetId
        ? messages.find((candidate) => candidate.id === replyTargetId) || null
        : null;
      const replyPreviewType =
        replyTargetMessage?.message_type ||
        message.meta.replyToSnapshot?.type ||
        null;
      const replyPreviewUri = replyTargetMessage
        ? replyTargetMessage.message_type === "image"
          ? mediaPreviewUrls[replyTargetMessage.id] ||
            mediaUrls[replyTargetMessage.id] ||
            (typeof replyTargetMessage.meta.payload?.thumbnailUrl === "string"
              ? replyTargetMessage.meta.payload.thumbnailUrl
              : null)
          : typeof replyTargetMessage.meta.payload?.thumbnailUrl === "string"
            ? replyTargetMessage.meta.payload.thumbnailUrl
            : null
        : null;
      return (
        <MessageBubble
          item={message}
          own={message.sender_id === displayCurrentUserId}
          colors={messageColors}
          themePrimaryColor={privateChatReadReceiptColor(getActiveThemeName())}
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
          }}
          onOpenReply={openRepliedMessage}
          highlightedReplyTarget={message.id === highlightedReplyMessageId}
          onImage={(selected, url) => {
            void downloadPrivateMedia(selected).then((localUri) => {
              setImagePreviewMessage(selected);
              setImagePreview(localUri || url);
            });
          }}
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
            } else if (authorId === displayCurrentUserId) {
              router.push("/(app)/(tabs)/profile" as never);
            } else {
              router.push({
                pathname: "/(app)/profile/[id]",
                params: { id: authorId },
              } as never);
            }
          }}
          onOpenRoom={(attachedRoomId) =>
            void openPrivateSharedRoom(String(attachedRoomId))
          }
          onOpenViewOnce={(selected) => void openViewOnce(selected)}
          onOpenMedia={(selected) => void openPrivateMediaPreview(selected)}
          onRetrySend={(selected) => void retryPrivateTextMessage(selected)}
          mediaPreviewUri={mediaPreviewUrls[message.id] || null}
          replyPreviewUri={replyPreviewUri}
          replyPreviewType={
            message.meta.replyToSnapshot?.viewOnce ? null : replyPreviewType
          }
          onOpenVideo={(selected, url, currentTime, wasPlaying) => {
            void downloadPrivateMedia(selected).then((localUri) =>
              setVideoPreview({
                uri: localUri || url,
                currentTime,
                autoPlay: wasPlaying,
                message: selected,
              }),
            );
          }}
          onAudioPlaybackStart={() =>
            void cachePrivateVoiceNoteOffline(message)
          }
        />
      );
    },
    [
      messageColors,
      displayCurrentUserId,
      messages,
      currentProfile,
      otherPerson,
      timeFormat,
      mediaUrls,
      openSharedLocation,
      openSharedDocument,
      openViewOnce,
      openPrivateMediaPreview,
      downloadPrivateMedia,
      openPrivateSharedRoom,
      retryPrivateTextMessage,
      mediaPreviewUrls,
      cachePrivateVoiceNoteOffline,
      screenWidth,
      scrollToLatest,
      openRepliedMessage,
      highlightedReplyMessageId,
    ],
  );

  const persistPrivateScrollPosition = useCallback(
    (event?: any) => {
      const nextOffset = Number(
        event?.nativeEvent?.contentOffset?.y ?? savedScrollOffsetRef.current,
      );
      const activeUserId = currentUserRef.current ?? currentUserId;
      if (
        !Number.isFinite(nextOffset) ||
        nextOffset < 0 ||
        !chatId ||
        !activeUserId
      )
        return;
      scrollOffsetRef.current = nextOffset;
      savedScrollOffsetRef.current = nextOffset;
      hasSavedScrollPositionRef.current = true;
      privateChatScrollPositionCache.set(
        privateChatCacheKey(activeUserId, chatId),
        nextOffset,
      );
      void setOfflinePreference(
        activeUserId,
        `private_chat_scroll:${chatId}`,
        nextOffset,
      ).catch((error) =>
        console.warn(
          "[1Go Offline] Private chat position could not be saved:",
          error,
        ),
      );
    },
    [chatId, currentUserId],
  );

  useFocusEffect(
    useCallback(() => {
      return () => {
        // Save on navigation blur as well as drag-end/unmount. This covers a
        // quick back-and-reopen flow where the screen remains mounted in the
        // navigation stack.
        persistPrivateScrollPosition();
      };
    }, [persistPrivateScrollPosition]),
  );

  const restoreInitialListPosition = useCallback(() => {
    if (initialScrollDoneRef.current) return;
    // A delayed local-preference/layout callback must never move the list after
    // the reader has taken control of scrolling.
    if (hasUserScrolledRef.current) {
      initialScrollDoneRef.current = true;
      return;
    }
    if (
      !initialMessagesLoadedRef.current ||
      !initialPositionReady ||
      !scrollPreferenceReady ||
      !invertedListItems.length ||
      scrollContentHeightRef.current <= 0 ||
      scrollViewportHeightRef.current <= 0
    )
      return;
    initialScrollDoneRef.current = true;
    requestAnimationFrame(() => {
      if (hasUserScrolledRef.current || userScrollGestureActiveRef.current)
        return;
      const unreadIndex =
        !hasSavedScrollPositionRef.current && unreadMessageId
          ? invertedListItems.findIndex((entry) => entry.kind === "unread")
          : -1;
      if (unreadIndex >= 0) {
        isAtLatestRef.current = false;
        listRef.current?.scrollToIndex({
          index: unreadIndex,
          animated: false,
          viewPosition: 0.12,
        });
        return;
      }
      const maximumOffset = Math.max(
        0,
        scrollContentHeightRef.current - scrollViewportHeightRef.current,
      );
      const targetOffset = Math.max(
        0,
        Math.min(savedScrollOffsetRef.current, maximumOffset),
      );
      isAtLatestRef.current = targetOffset <= 40;
      if (targetOffset > 0) {
        listRef.current?.scrollToOffset({
          offset: targetOffset,
          animated: false,
        });
      } else {
        scrollToLatest(false);
      }
    });
  }, [
    initialPositionReady,
    scrollPreferenceReady,
    invertedListItems,
    unreadMessageId,
    scrollToLatest,
  ]);

  useEffect(() => {
    restoreInitialListPosition();
  }, [restoreInitialListPosition]);

  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      if (state !== "active") persistPrivateScrollPosition();
    });
    return () => {
      persistPrivateScrollPosition();
      subscription.remove();
    };
  }, [persistPrivateScrollPosition]);

  const isSharedContentAvailable = useCallback((message: Message) => {
    if (message.meta.deleted || message.view_once) return false;
    if (message.expires_at) {
      const expiry = new Date(message.expires_at).getTime();
      if (Number.isFinite(expiry) && expiry <= Date.now()) return false;
    }
    return true;
  }, []);

  const sharedMediaMessages = useMemo(
    () =>
      messages
        .filter(
          (message) =>
            isSharedContentAvailable(message) &&
            ["image", "video", "audio"].includes(message.message_type),
        )
        .sort(
          (a, b) =>
            new Date(b.created_at).getTime() - new Date(a.created_at).getTime(),
        ),
    [messages, isSharedContentAvailable],
  );

  const sharedDocumentMessages = useMemo(
    () =>
      messages
        .filter(
          (message) =>
            isSharedContentAvailable(message) &&
            (message.meta.kind === "document" ||
              message.message_type === "document"),
        )
        .sort(
          (a, b) =>
            new Date(b.created_at).getTime() - new Date(a.created_at).getTime(),
        ),
    [messages, isSharedContentAvailable],
  );

  const sharedLinkItems = useMemo(() => {
    const entries: { message: Message; url: string }[] = [];
    for (const message of messages) {
      if (
        !isSharedContentAvailable(message) ||
        message.message_type === "system_activity"
      )
        continue;
      for (const url of extractSharedLinks(displayBody(message))) {
        entries.push({ message, url });
      }
    }
    return entries.sort(
      (a, b) =>
        new Date(b.message.created_at).getTime() -
        new Date(a.message.created_at).getTime(),
    );
  }, [messages, isSharedContentAvailable]);

  const onScroll = useCallback(
    (e: any) => {
      const { contentOffset, layoutMeasurement } = e.nativeEvent;
      const distanceFromLatest = Math.max(0, Number(contentOffset.y || 0));
      scrollOffsetRef.current = distanceFromLatest;
      // Before the saved position has been restored, the initial native offset
      // (usually zero) is provisional. Once restoration or a real gesture owns
      // the list, keep this flag synchronized with the actual viewport.
      if (initialScrollDoneRef.current || userScrollGestureActiveRef.current) {
        isAtLatestRef.current = distanceFromLatest <= 40;
      }
      if (userScrollGestureActiveRef.current) {
        const activeUserId = currentUserRef.current ?? currentUserId;
        if (activeUserId && chatId) {
          const key = privateChatCacheKey(activeUserId, chatId);
          privateChatScrollPositionCache.set(key, distanceFromLatest);
          savedScrollOffsetRef.current = distanceFromLatest;
          hasSavedScrollPositionRef.current = true;
        }
      }
      scrollContentHeightRef.current = Math.max(
        0,
        Number(
          e.nativeEvent.contentSize?.height || scrollContentHeightRef.current,
        ),
      );
      scrollViewportHeightRef.current = Math.max(
        0,
        Number(layoutMeasurement?.height || scrollViewportHeightRef.current),
      );
      setShowJump(distanceFromLatest > 220);
      const centerY = distanceFromLatest + layoutMeasurement.height / 2;
      const firstMessageIndex = invertedListItems.findIndex(
        (item: ListItem) => item.kind === "message",
      );
      if (firstMessageIndex >= 0) {
        const roughIndex = Math.max(
          0,
          Math.min(invertedListItems.length - 1, Math.floor(centerY / 90)),
        );
        const candidate = invertedListItems[roughIndex];
        if (candidate?.kind === "message")
          setFloatingDate(dateLabel(candidate.message.created_at));
      }
    },
    [chatId, currentUserId, invertedListItems],
  );

  if (!chat) {
    const confirmedNotFound = chatResolutionStatus === "not_found";
    return (
      <SafeAreaView
        style={[styles.safeArea, { backgroundColor: colors.background }]}
      >
        <View style={styles.loadingWrap}>
          <Text style={[styles.emptyTitle, { color: colors.textPrimary }]}>
            {confirmedNotFound
              ? "Conversation not found"
              : "Conversation unavailable"}
          </Text>
          {!confirmedNotFound ? (
            <Text
              style={{
                color: colors.textSecondary,
                textAlign: "center",
                marginTop: 8,
              }}
            >
              Your conversation has not been confirmed missing. Check your
              connection and try again.
            </Text>
          ) : null}
          {!confirmedNotFound ? (
            <Pressable
              onPress={() => void loadChat(false)}
              style={[
                styles.primaryButton,
                { backgroundColor: colors.primary, marginTop: 16 },
              ]}
            >
              <Text style={styles.primaryButtonText}>Try Again</Text>
            </Pressable>
          ) : null}
          <Pressable
            onPress={handleBack}
            style={[
              styles.primaryButton,
              { backgroundColor: colors.primary, marginTop: 10 },
            ]}
          >
            <Text style={styles.primaryButtonText}>Back to Messages</Text>
          </Pressable>
        </View>
      </SafeAreaView>
    );
  }

  const displayName =
    profileName(otherPerson) !== "User" ? profileName(otherPerson) : "1Go User";
  const avatar =
    otherAvatarUrl ||
    routePeerPhoto ||
    (/^https?:\/\//i.test(profileAvatar(otherPerson) || "")
      ? profileAvatar(otherPerson)
      : null);
  const hasPeerAvatar = Boolean(avatar || profileAvatar(otherPerson));
  const canSend = Boolean(messageText.trim()) && !sending;

  return (
    <SafeAreaView
      style={[styles.safeArea, { backgroundColor: colors.background }]}
    >
      <View
        pointerEvents="none"
        style={[
          styles.chatFixedBackdrop,
          // Keep the wallpaper inside the app's safe content area. The root
          // SafeAreaView's solid theme background remains visible behind the
          // Android status bar and navigation bar.
          { top: insets.top, bottom: insets.bottom },
        ]}
      >
        <View
          style={[
            StyleSheet.absoluteFill,
            {
              backgroundColor:
                effectiveChatBackgroundColor || colors.background,
            },
          ]}
        />
        {chatAppearanceReady && !chatWallpaperUrl ? (
          <ChatWallpaper
            colors={colors}
            mode={chatDoodleAppearanceMode}
            doodleMode={effectiveChatDoodleMode}
            backgroundColor={effectiveChatBackgroundColor}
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
      </View>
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
          <View style={styles.headerIdentity}>
            <Pressable
              disabled={!hasPeerAvatar}
              accessibilityRole="button"
              accessibilityLabel="View profile photo"
              onPress={() => void openPeerAvatar()}
            >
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
            </Pressable>
            <Pressable
              onPress={openOtherProfile}
              style={{ flex: 1, minWidth: 0 }}
            >
              <Text
                numberOfLines={1}
                style={[styles.headerName, { color: colors.textPrimary }]}
              >
                {displayName}
              </Text>
              {localNetworkOnline && otherActivity ? (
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
              ) : localNetworkOnline &&
                otherPresence?.is_visible &&
                otherPresence.is_online ? (
                <Text
                  numberOfLines={1}
                  style={[
                    styles.headerStatus,
                    { color: "#22C55E", fontWeight: "700" },
                  ]}
                >
                  Online
                </Text>
              ) : localNetworkOnline &&
                otherPresence?.is_visible &&
                otherPresence.last_seen_at ? (
                <Text
                  numberOfLines={1}
                  style={[styles.headerStatus, { color: colors.textSecondary }]}
                >
                  {formatPrivateLastSeen(
                    otherPresence.last_seen_at,
                    timeFormat,
                  )}
                </Text>
              ) : profileUsername(otherPerson) ? (
                <Text
                  numberOfLines={1}
                  style={[styles.headerStatus, { color: colors.textSecondary }]}
                >
                  @{profileUsername(otherPerson)}
                </Text>
              ) : null}
            </Pressable>
          </View>
          <Pressable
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
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel="Start voice call"
            style={styles.headerIcon}
          >
            <Ionicons
              name="call-outline"
              size={21}
              color={colors.textPrimary}
            />
          </Pressable>
          <Pressable
            onPress={() => setCallPickerVisible(true)}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel="Choose call type"
            style={[styles.headerIcon, { width: 26 }]}
          >
            <Ionicons
              name="chevron-down"
              size={17}
              color={colors.textSecondary}
            />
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

        <View style={[styles.listWrap, { backgroundColor: "transparent" }]}>
          <FlatList
            ref={listRef}
            inverted
            maintainVisibleContentPosition={{ minIndexForVisible: 1 }}
            contentOffset={{ x: 0, y: initialWarmScrollOffset ?? 0 }}
            data={invertedListItems}
            extraData={`${displayCurrentUserId}:${highlightedReplyMessageId || ""}`}
            keyExtractor={(item: ListItem) => item.id}
            renderItem={renderItem}
            onEndReached={() => {
              // In an inverted chat, older history is the list end. Native
              // onEndReached can fire again after content-size changes; only
              // paginate while the reader is scrolling or explicit reply
              // navigation is searching older history.
              if (
                userScrollGestureActiveRef.current ||
                replyNavigationInProgressRef.current
              ) {
                void loadOlderMessages();
              }
            }}
            onEndReachedThreshold={0.2}
            ListFooterComponent={
              loadingOlderMessages ? (
                <View style={{ paddingVertical: 14, alignItems: "center" }}>
                  <ActivityIndicator size="small" color={colors.primary} />
                </View>
              ) : null
            }
            onScroll={onScroll}
            onLayout={(event) => {
              scrollViewportHeightRef.current = Math.max(
                0,
                event.nativeEvent.layout.height,
              );
              restoreInitialListPosition();
            }}
            onScrollEndDrag={(event) => {
              const offset = Math.max(
                0,
                Number(event.nativeEvent.contentOffset?.y || 0),
              );
              scrollOffsetRef.current = offset;
              isAtLatestRef.current = offset <= 40;
              persistPrivateScrollPosition(event);
              if (scrollGestureReleaseTimerRef.current) {
                clearTimeout(scrollGestureReleaseTimerRef.current);
              }
              scrollGestureReleaseTimerRef.current = setTimeout(() => {
                scrollGestureReleaseTimerRef.current = null;
                userScrollGestureActiveRef.current = false;
              }, 220);
            }}
            onMomentumScrollBegin={() => {
              if (scrollGestureReleaseTimerRef.current) {
                clearTimeout(scrollGestureReleaseTimerRef.current);
                scrollGestureReleaseTimerRef.current = null;
              }
              userScrollGestureActiveRef.current = true;
              isAtLatestRef.current = false;
            }}
            onMomentumScrollEnd={(event) => {
              userScrollGestureActiveRef.current = false;
              const offset = Math.max(
                0,
                Number(event.nativeEvent.contentOffset?.y || 0),
              );
              scrollOffsetRef.current = offset;
              isAtLatestRef.current = offset <= 40;
              persistPrivateScrollPosition(event);
            }}
            onScrollBeginDrag={() => {
              if (scrollGestureReleaseTimerRef.current) {
                clearTimeout(scrollGestureReleaseTimerRef.current);
                scrollGestureReleaseTimerRef.current = null;
              }
              userScrollGestureActiveRef.current = true;
              hasUserScrolledRef.current = true;
              isAtLatestRef.current = false;
              setUnreadMessageId(null);
            }}
            onScrollToIndexFailed={({ index, averageItemLength }) => {
              // Keep the existing protection against background callbacks
              // fighting the reader. An explicit tap on a quoted reply is the
              // one intentional exception: move near the target, then retry
              // once after FlatList has measured the surrounding rows.
              const isReplyNavigation = replyNavigationInProgressRef.current;
              if (hasUserScrolledRef.current && !isReplyNavigation) return;
              const offset = Math.max(0, averageItemLength * index);
              listRef.current?.scrollToOffset({ offset, animated: false });
              if (isReplyNavigation && !replyNavigationRetryRef.current) {
                replyNavigationRetryRef.current = true;
                requestAnimationFrame(() => {
                  requestAnimationFrame(() => {
                    listRef.current?.scrollToIndex({
                      index,
                      animated: true,
                      viewPosition: 0.45,
                    });
                  });
                });
              } else if (isReplyNavigation) {
                replyNavigationInProgressRef.current = false;
              }
            }}
            scrollEventThrottle={80}
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            style={{ backgroundColor: "transparent", zIndex: 1 }}
            contentContainerStyle={[
              styles.messagesContent,
              { backgroundColor: "transparent" },
            ]}
            removeClippedSubviews={false}
            initialNumToRender={18}
            maxToRenderPerBatch={10}
            updateCellsBatchingPeriod={40}
            windowSize={9}
            onContentSizeChange={(_width, height) => {
              scrollContentHeightRef.current = Math.max(0, Number(height || 0));
              restoreInitialListPosition();
            }}
            ListEmptyComponent={
              localMessagesReady && !routeHasMessages ? (
                <View style={styles.emptyChat}>
                  <Ionicons
                    name="chatbubble-ellipses-outline"
                    size={44}
                    color={colors.textSecondary}
                  />
                  <Text
                    style={[
                      styles.emptyChatTitle,
                      { color: colors.textPrimary },
                    ]}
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
              ) : null
            }
            ListHeaderComponent={<View style={{ height: 8 }} />}
          />
          {showJump ? (
            <Pressable
              onPress={() => scrollToLatest(true, true)}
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
              {!replyingTo.view_once &&
              !replyingTo.meta.deleted &&
              (replyingTo.message_type === "image" ||
                replyingTo.message_type === "video") ? (
                <View
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 7,
                    marginTop: 3,
                  }}
                >
                  <ReplyMediaThumbnail
                    uri={
                      replyingTo.message_type === "image"
                        ? mediaPreviewUrls[replyingTo.id] ||
                          mediaUrls[replyingTo.id] ||
                          (typeof replyingTo.meta.payload?.thumbnailUrl ===
                          "string"
                            ? replyingTo.meta.payload.thumbnailUrl
                            : null)
                        : typeof replyingTo.meta.payload?.thumbnailUrl ===
                            "string"
                          ? replyingTo.meta.payload.thumbnailUrl
                          : null
                    }
                    type={replyingTo.message_type}
                    own={replyingTo.sender_id === displayCurrentUserId}
                    colors={messageColors}
                    size={32}
                  />
                  {replyingTo.body?.trim() &&
                  replyingTo.body.trim() !== "Photo" &&
                  replyingTo.body.trim() !== "Video" ? (
                    <Text
                      style={[
                        styles.replyComposerText,
                        { color: colors.textSecondary, flexShrink: 1 },
                      ]}
                      numberOfLines={1}
                    >
                      {replyingTo.body.trim()}
                    </Text>
                  ) : null}
                </View>
              ) : (
                <Text
                  style={[
                    styles.replyComposerText,
                    { color: colors.textSecondary },
                  ]}
                  numberOfLines={1}
                >
                  {displayBody(replyingTo)}
                </Text>
              )}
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
                disabled={recording || Boolean(voiceDraft)}
                style={[
                  styles.composerIcon,
                  (recording || voiceDraft) && { opacity: 0.45 },
                ]}
                hitSlop={5}
              >
                <Ionicons
                  name="add-circle-outline"
                  size={24}
                  color={colors.primary}
                />
              </Pressable>
              {voiceDraft ? (
                <VoiceNoteDraftPreview
                  uri={voiceDraft.uri}
                  durationSeconds={voiceDraft.durationSeconds}
                  onDelete={() => void deleteVoiceDraft()}
                  onSend={() => void sendVoiceDraft()}
                  sending={sendingVoiceDraft}
                  backgroundColor={colors.background}
                  textColor={colors.textPrimary}
                  mutedColor={colors.textSecondary}
                  accentColor={chatAccent || colors.primary}
                  borderColor={colors.inputBorder}
                />
              ) : (
                <>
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
                    placeholder={
                      recording ? "Recording voice message…" : "Message"
                    }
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
                    style={[
                      styles.composerIcon,
                      recording && { opacity: 0.45 },
                    ]}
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
                    style={[
                      styles.composerIcon,
                      recording && { opacity: 0.45 },
                    ]}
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
                        void stopRecording();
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
                </>
              )}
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
          setCropTargetIndex(null);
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
                  setCropTargetIndex(null);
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

              <View style={styles.cameraCircle} />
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
        visible={sharedContentVisible}
        transparent
        animationType="slide"
        onRequestClose={() => setSharedContentVisible(false)}
      >
        <Pressable
          style={styles.modalBackdrop}
          onPress={() => setSharedContentVisible(false)}
        >
          <Pressable
            style={[
              styles.actionSheet,
              {
                backgroundColor: colors.surface,
                paddingBottom: Math.max(14, insets.bottom + 8),
                maxHeight: "82%",
              },
            ]}
            onPress={(event) => event.stopPropagation()}
          >
            <View
              style={[styles.sheetHandle, { backgroundColor: colors.border }]}
            />
            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "space-between",
                marginBottom: 12,
              }}
            >
              <Text
                style={[
                  styles.actionTitle,
                  { color: colors.textPrimary, marginBottom: 0 },
                ]}
              >
                Shared content
              </Text>
              <Pressable
                onPress={() => setSharedContentVisible(false)}
                hitSlop={8}
              >
                <Ionicons name="close" size={22} color={colors.textSecondary} />
              </Pressable>
            </View>
            <View style={{ flexDirection: "row", gap: 7, marginBottom: 12 }}>
              {(
                [
                  [
                    "media",
                    `Media${sharedMediaMessages.length ? ` · ${sharedMediaMessages.length}` : ""}`,
                  ],
                  [
                    "links",
                    `Links${sharedLinkItems.length ? ` · ${sharedLinkItems.length}` : ""}`,
                  ],
                  [
                    "documents",
                    `Documents${sharedDocumentMessages.length ? ` · ${sharedDocumentMessages.length}` : ""}`,
                  ],
                ] as const
              ).map(([tab, label]) => (
                <Pressable
                  key={tab}
                  onPress={() => setSharedContentTab(tab)}
                  style={{
                    flex: 1,
                    minHeight: 39,
                    borderRadius: 12,
                    alignItems: "center",
                    justifyContent: "center",
                    borderWidth: 1,
                    borderColor:
                      sharedContentTab === tab ? colors.primary : colors.border,
                    backgroundColor:
                      sharedContentTab === tab
                        ? `${colors.primary}16`
                        : colors.background,
                    paddingHorizontal: 5,
                  }}
                >
                  <Text
                    numberOfLines={1}
                    style={{
                      color:
                        sharedContentTab === tab
                          ? colors.primary
                          : colors.textSecondary,
                      fontSize: 11,
                      fontWeight: "800",
                    }}
                  >
                    {label}
                  </Text>
                </Pressable>
              ))}
            </View>
            <ScrollView
              showsVerticalScrollIndicator={false}
              contentContainerStyle={{ paddingBottom: 8 }}
            >
              {sharedContentTab === "media" ? (
                sharedMediaMessages.length ? (
                  <>
                    {sharedMediaMessages.some(
                      (item) => item.message_type !== "audio",
                    ) ? (
                      <View
                        style={{
                          flexDirection: "row",
                          flexWrap: "wrap",
                          gap: 7,
                        }}
                      >
                        {sharedMediaMessages
                          .filter((item) => item.message_type !== "audio")
                          .map((item) => {
                            const preview =
                              mediaPreviewUrls[item.id] ||
                              mediaUrls[item.id] ||
                              item.meta.payload?.thumbnailUrl ||
                              null;
                            return (
                              <Pressable
                                key={item.id}
                                onPress={() => {
                                  setSharedContentVisible(false);
                                  requestAnimationFrame(
                                    () => void openPrivateMediaPreview(item),
                                  );
                                }}
                                style={{
                                  width: "31.5%",
                                  aspectRatio: 0.92,
                                  borderRadius: 11,
                                  overflow: "hidden",
                                  backgroundColor: colors.disabledBackground,
                                  alignItems: "center",
                                  justifyContent: "center",
                                }}
                              >
                                {preview ? (
                                  <Image
                                    source={{ uri: preview }}
                                    style={{ width: "100%", height: "100%" }}
                                    resizeMode="cover"
                                    fadeDuration={0}
                                  />
                                ) : (
                                  <Ionicons
                                    name={
                                      item.message_type === "video"
                                        ? "videocam-outline"
                                        : "image-outline"
                                    }
                                    size={26}
                                    color={colors.textSecondary}
                                  />
                                )}
                                {item.message_type === "video" ? (
                                  <View
                                    pointerEvents="none"
                                    style={{
                                      position: "absolute",
                                      width: 30,
                                      height: 30,
                                      borderRadius: 15,
                                      backgroundColor: "rgba(0,0,0,.56)",
                                      alignItems: "center",
                                      justifyContent: "center",
                                    }}
                                  >
                                    <Ionicons
                                      name="play"
                                      size={15}
                                      color="#FFFFFF"
                                    />
                                  </View>
                                ) : null}
                                <View
                                  pointerEvents="none"
                                  style={{
                                    position: "absolute",
                                    left: 0,
                                    right: 0,
                                    bottom: 0,
                                    backgroundColor: "rgba(0,0,0,.52)",
                                    paddingHorizontal: 5,
                                    paddingVertical: 4,
                                  }}
                                >
                                  <Text
                                    style={{
                                      color: "#FFFFFF",
                                      fontSize: 9.5,
                                      fontWeight: "700",
                                    }}
                                  >
                                    {formatDate(item.created_at)}
                                  </Text>
                                </View>
                              </Pressable>
                            );
                          })}
                      </View>
                    ) : null}
                    {sharedMediaMessages
                      .filter((item) => item.message_type === "audio")
                      .map((item) => (
                        <Pressable
                          key={item.id}
                          onPress={() => {
                            setSharedContentVisible(false);
                            const targetIndex = invertedListItems.findIndex(
                              (entry) =>
                                entry.kind === "message"
                                  ? entry.message.id === item.id
                                  : entry.kind === "mediaGroup" &&
                                    entry.messages.some(
                                      (groupItem) => groupItem.id === item.id,
                                    ),
                            );
                            requestAnimationFrame(() => {
                              if (targetIndex >= 0)
                                listRef.current?.scrollToIndex({
                                  index: targetIndex,
                                  animated: true,
                                  viewPosition: 0.5,
                                });
                            });
                          }}
                          style={{
                            paddingVertical: 12,
                            borderBottomWidth: StyleSheet.hairlineWidth,
                            borderBottomColor: colors.divider,
                            flexDirection: "row",
                            alignItems: "center",
                            gap: 10,
                          }}
                        >
                          <View
                            style={{
                              width: 36,
                              height: 36,
                              borderRadius: 10,
                              backgroundColor: colors.disabledBackground,
                              alignItems: "center",
                              justifyContent: "center",
                            }}
                          >
                            <Ionicons
                              name="musical-notes-outline"
                              size={18}
                              color={colors.primary}
                            />
                          </View>
                          <View style={{ flex: 1, minWidth: 0 }}>
                            <Text
                              style={{
                                color: colors.textPrimary,
                                fontSize: 12,
                                fontWeight: "700",
                              }}
                            >
                              Voice message
                            </Text>
                            <Text
                              style={{
                                color: colors.textSecondary,
                                fontSize: 10,
                                marginTop: 3,
                              }}
                            >
                              {formatDate(item.created_at)} ·{" "}
                              {item.sender_id === currentUserId
                                ? "You"
                                : displayName}
                            </Text>
                          </View>
                          <Ionicons
                            name="chevron-forward"
                            size={16}
                            color={colors.textSecondary}
                          />
                        </Pressable>
                      ))}
                  </>
                ) : (
                  <Text
                    style={{
                      color: colors.textSecondary,
                      fontSize: 12,
                      textAlign: "center",
                      paddingVertical: 30,
                    }}
                  >
                    No shared media in the loaded conversation history.
                  </Text>
                )
              ) : sharedContentTab === "links" ? (
                sharedLinkItems.length ? (
                  sharedLinkItems.map((entry, index) => (
                    <Pressable
                      key={`${entry.message.id}:${entry.url}:${index}`}
                      onPress={() => {
                        void Linking.openURL(entry.url).catch((error) =>
                          showNotice(
                            "Unable to open link",
                            String(
                              error?.message ||
                                "This link could not be opened.",
                            ),
                            "warning",
                          ),
                        );
                      }}
                      style={{
                        paddingVertical: 12,
                        borderBottomWidth: StyleSheet.hairlineWidth,
                        borderBottomColor: colors.divider,
                        flexDirection: "row",
                        alignItems: "center",
                        gap: 10,
                      }}
                    >
                      <View
                        style={{
                          width: 34,
                          height: 34,
                          borderRadius: 10,
                          alignItems: "center",
                          justifyContent: "center",
                          backgroundColor: colors.disabledBackground,
                        }}
                      >
                        <Ionicons
                          name="link-outline"
                          size={17}
                          color={colors.primary}
                        />
                      </View>
                      <View style={{ flex: 1, minWidth: 0 }}>
                        <Text
                          numberOfLines={2}
                          style={{
                            color: colors.primary,
                            fontSize: 12,
                            fontWeight: "700",
                          }}
                        >
                          {entry.url}
                        </Text>
                        <Text
                          style={{
                            color: colors.textSecondary,
                            fontSize: 10,
                            marginTop: 3,
                          }}
                        >
                          {formatDate(entry.message.created_at)} ·{" "}
                          {entry.message.sender_id === currentUserId
                            ? "You"
                            : displayName}
                        </Text>
                      </View>
                      <Ionicons
                        name="open-outline"
                        size={16}
                        color={colors.textSecondary}
                      />
                    </Pressable>
                  ))
                ) : (
                  <Text
                    style={{
                      color: colors.textSecondary,
                      fontSize: 12,
                      textAlign: "center",
                      paddingVertical: 30,
                    }}
                  >
                    No shared links in the loaded conversation history.
                  </Text>
                )
              ) : sharedDocumentMessages.length ? (
                sharedDocumentMessages.map((item) => (
                  <Pressable
                    key={item.id}
                    onPress={() => {
                      setSharedContentVisible(false);
                      requestAnimationFrame(
                        () => void openSharedDocument(item),
                      );
                    }}
                    style={{
                      paddingVertical: 12,
                      borderBottomWidth: StyleSheet.hairlineWidth,
                      borderBottomColor: colors.divider,
                      flexDirection: "row",
                      alignItems: "center",
                      gap: 10,
                    }}
                  >
                    <View
                      style={{
                        width: 36,
                        height: 36,
                        borderRadius: 10,
                        alignItems: "center",
                        justifyContent: "center",
                        backgroundColor: colors.disabledBackground,
                      }}
                    >
                      <Ionicons
                        name="document-text-outline"
                        size={19}
                        color={colors.primary}
                      />
                    </View>
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Text
                        numberOfLines={1}
                        style={{
                          color: colors.textPrimary,
                          fontSize: 12,
                          fontWeight: "700",
                        }}
                      >
                        {item.meta.payload?.name ||
                          displayBody(item) ||
                          "Document"}
                      </Text>
                      <Text
                        style={{
                          color: colors.textSecondary,
                          fontSize: 10,
                          marginTop: 3,
                        }}
                      >
                        {formatDate(item.created_at)} ·{" "}
                        {item.sender_id === currentUserId ? "You" : displayName}
                      </Text>
                    </View>
                    <Ionicons
                      name="chevron-forward"
                      size={16}
                      color={colors.textSecondary}
                    />
                  </Pressable>
                ))
              ) : (
                <Text
                  style={{
                    color: colors.textSecondary,
                    fontSize: 12,
                    textAlign: "center",
                    paddingVertical: 30,
                  }}
                >
                  No shared documents in the loaded conversation history.
                </Text>
              )}
            </ScrollView>
          </Pressable>
        </Pressable>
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
            {selectedMessage &&
            selectedMessage.sender_id === currentUserId &&
            !selectedMessage.view_once ? (
              <View
                style={{
                  marginBottom: 12,
                  padding: 12,
                  borderRadius: 13,
                  backgroundColor: colors.background,
                  borderWidth: StyleSheet.hairlineWidth,
                  borderColor: colors.border,
                  gap: 8,
                }}
              >
                <Text
                  style={{
                    color: colors.textPrimary,
                    fontSize: 12,
                    fontWeight: "800",
                  }}
                >
                  Message information
                </Text>
                {(
                  [
                    ["Sent", selectedMessage.created_at],
                    ["Delivered", selectedMessage.delivered_at],
                    ["Read", selectedMessage.read_at],
                  ] as const
                ).map(([label, value]) => (
                  <View
                    key={label}
                    style={{
                      flexDirection: "row",
                      justifyContent: "space-between",
                      alignItems: "center",
                    }}
                  >
                    <Text
                      style={{ color: colors.textSecondary, fontSize: 11.5 }}
                    >
                      {label}
                    </Text>
                    <Text
                      style={{
                        color: colors.textPrimary,
                        fontSize: 11.5,
                        fontWeight: "700",
                        textAlign: "right",
                        flexShrink: 1,
                        marginLeft: 12,
                      }}
                    >
                      {label === "Sent" || value
                        ? formatMessageDetailTimestamp(value, timeFormat)
                        : "--"}
                    </Text>
                  </View>
                ))}
              </View>
            ) : null}
            {selectedMessage &&
            !selectedMessage.meta.deleted &&
            !selectedMessage.view_once ? (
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
            !selectedMessage.meta.deleted &&
            !selectedMessage.view_once &&
            (selectedMessage.meta.kind === "document" ||
              selectedMessage.message_type === "document") ? (
              <ActionRow
                icon="cloud-download-outline"
                label={
                  mediaDownloaded[selectedMessage.id]
                    ? "Available offline"
                    : "Keep file available offline"
                }
                colors={colors}
                onPress={() => {
                  const value = selectedMessage;
                  setSelectedMessage(null);
                  if (value && !mediaDownloaded[value.id]) {
                    void savePrivateDocumentOffline(value);
                  }
                }}
              />
            ) : null}
            {selectedMessage &&
            selectedMessage.sender_id === currentUserId &&
            !selectedMessage.meta.deleted &&
            !selectedMessage.view_once &&
            !selectedMessage.optimistic &&
            (selectedMessage.deliveryStatus === undefined ||
              selectedMessage.deliveryStatus === "sent") &&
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
        visible={callPickerVisible}
        transparent
        animationType="slide"
        onRequestClose={() => setCallPickerVisible(false)}
      >
        <Pressable
          style={styles.modalBackdrop}
          onPress={() => setCallPickerVisible(false)}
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
            <Text style={[styles.actionTitle, { color: colors.textPrimary }]}>
              Choose call type
            </Text>
            <ActionRow
              icon="call-outline"
              label="Voice call"
              colors={colors}
              onPress={() => {
                setCallPickerVisible(false);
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
              label="Video call"
              colors={colors}
              onPress={() => {
                setCallPickerVisible(false);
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
              label="Phone call"
              colors={colors}
              onPress={() => {
                setCallPickerVisible(false);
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
          </Pressable>
        </Pressable>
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
                icon="images-outline"
                label="Media, links and documents"
                colors={colors}
                onPress={() => {
                  setMenuVisible(false);
                  setSharedContentTab("media");
                  setSharedContentVisible(true);
                }}
              />
              <ActionRow
                icon="person-outline"
                label="View profile"
                colors={colors}
                onPress={openOtherProfile}
              />
              <ActionRow
                icon="timer-outline"
                label={`Disappearing messages · ${disappearingDurationLabel(
                  chatDisappearingSetting.is_overridden
                    ? chatDisappearingSetting.duration_seconds
                    : globalDisappearingDuration,
                )}`}
                colors={colors}
                onPress={() => {
                  setMenuVisible(false);
                  setDisappearingMessagesVisible(true);
                }}
              />
              <ActionRow
                icon="play-outline"
                label="Play chat"
                colors={colors}
                onPress={() => {
                  setMenuVisible(false);
                  requestAnimationFrame(() => scrollToLatest(false, true));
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

      <Modal
        visible={disappearingMessagesVisible}
        transparent
        animationType="slide"
        onRequestClose={() => setDisappearingMessagesVisible(false)}
      >
        <Pressable
          style={styles.modalBackdrop}
          onPress={() => setDisappearingMessagesVisible(false)}
        >
          <Pressable
            style={[
              styles.sheet,
              {
                backgroundColor: colors.surface,
                paddingBottom: Math.max(18, insets.bottom + 14),
                minHeight: 0,
              },
            ]}
            onPress={(event) => event.stopPropagation()}
          >
            <View
              style={[styles.sheetHandle, { backgroundColor: colors.border }]}
            />
            <Text style={[styles.sheetTitle, { color: colors.textPrimary }]}>
              Disappearing messages
            </Text>
            <Text
              style={{
                color: colors.textSecondary,
                fontSize: 13,
                lineHeight: 19,
                marginBottom: 13,
              }}
            >
              This timer is shared by both people in this conversation and
              applies to new messages only. Either person can change it or turn
              it off. It does not change either person’s general default or
              other chats. Existing messages keep their current expiry.
            </Text>
            {!disappearingMessagesReady ? (
              <Text
                style={{
                  color: colors.textSecondary,
                  fontSize: 13,
                  paddingVertical: 12,
                }}
              >
                Loading current setting…
              </Text>
            ) : (
              <>
                {[
                  {
                    value: null as number | null,
                    title: "Use general setting",
                    description:
                      "Each person’s new messages follow their own general default.",
                    selected: !chatDisappearingSetting.is_overridden,
                  },
                  {
                    value: 0,
                    title: "Off",
                    description:
                      "New messages in this conversation will not disappear.",
                    selected:
                      chatDisappearingSetting.is_overridden &&
                      Number(chatDisappearingSetting.duration_seconds ?? 0) ===
                        0,
                  },
                  {
                    value: 86400,
                    title: "24 hours",
                    description: "New messages disappear after 24 hours.",
                    selected:
                      chatDisappearingSetting.is_overridden &&
                      Number(chatDisappearingSetting.duration_seconds ?? 0) ===
                        86400,
                  },
                  {
                    value: 604800,
                    title: "7 days",
                    description: "New messages disappear after 7 days.",
                    selected:
                      chatDisappearingSetting.is_overridden &&
                      Number(chatDisappearingSetting.duration_seconds ?? 0) ===
                        604800,
                  },
                  {
                    value: 2592000,
                    title: "30 days",
                    description: "New messages disappear after 30 days.",
                    selected:
                      chatDisappearingSetting.is_overridden &&
                      Number(chatDisappearingSetting.duration_seconds ?? 0) ===
                        2592000,
                  },
                ].map((option) => (
                  <Pressable
                    key={String(option.value)}
                    disabled={
                      savingDisappearingMessages || !disappearingMessagesReady
                    }
                    onPress={() =>
                      void changeDisappearingMessagesSetting(option.value)
                    }
                    style={{
                      minHeight: 60,
                      paddingVertical: 10,
                      paddingHorizontal: 9,
                      borderBottomWidth: 1,
                      borderBottomColor: colors.border,
                      flexDirection: "row",
                      alignItems: "center",
                      opacity: savingDisappearingMessages ? 0.55 : 1,
                    }}
                  >
                    <View style={{ flex: 1, paddingRight: 12 }}>
                      <Text
                        style={{
                          color: colors.textPrimary,
                          fontSize: 14,
                          fontWeight: "700",
                        }}
                      >
                        {option.title}
                      </Text>
                      <Text
                        style={{
                          color: colors.textSecondary,
                          fontSize: 12,
                          lineHeight: 17,
                          marginTop: 2,
                        }}
                      >
                        {option.description}
                      </Text>
                    </View>
                    <Ionicons
                      name={
                        option.selected ? "checkmark-circle" : "ellipse-outline"
                      }
                      size={21}
                      color={
                        option.selected ? colors.primary : colors.textSecondary
                      }
                    />
                  </Pressable>
                ))}
                {savingDisappearingMessages ? (
                  <Text
                    style={{
                      color: colors.textSecondary,
                      fontSize: 12,
                      paddingTop: 12,
                    }}
                  >
                    Saving shared setting…
                  </Text>
                ) : null}
              </>
            )}
          </Pressable>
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
          {videoPreview?.message && !videoPreview.message.view_once ? (
            <TouchableOpacity
              activeOpacity={0.8}
              disabled={
                Boolean(mediaDownloading[videoPreview.message.id]) ||
                Boolean(mediaDownloaded[videoPreview.message.id])
              }
              onPress={() => void downloadPrivateMedia(videoPreview.message)}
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
              accessibilityLabel="Download this video"
            >
              {mediaDownloading[videoPreview.message.id] ? (
                <ActivityIndicator size="small" color="#FFFFFF" />
              ) : (
                <Ionicons
                  name={
                    mediaDownloaded[videoPreview.message.id]
                      ? "checkmark"
                      : "download-outline"
                  }
                  size={21}
                  color="#FFFFFF"
                />
              )}
            </TouchableOpacity>
          ) : null}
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
              {mediaAlbumViewer.items[mediaAlbumIndex] &&
              !mediaAlbumViewer.items[mediaAlbumIndex].view_once ? (
                <TouchableOpacity
                  activeOpacity={0.8}
                  disabled={
                    Boolean(
                      mediaDownloading[
                        mediaAlbumViewer.items[mediaAlbumIndex].id
                      ],
                    ) ||
                    Boolean(
                      mediaDownloaded[
                        mediaAlbumViewer.items[mediaAlbumIndex].id
                      ],
                    )
                  }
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
                  {mediaDownloading[
                    mediaAlbumViewer.items[mediaAlbumIndex].id
                  ] ? (
                    <ActivityIndicator size="small" color="#FFFFFF" />
                  ) : (
                    <Ionicons
                      name={
                        mediaDownloaded[
                          mediaAlbumViewer.items[mediaAlbumIndex].id
                        ]
                          ? "checkmark"
                          : "download-outline"
                      }
                      size={21}
                      color="#FFFFFF"
                    />
                  )}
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
        onRequestClose={() => {
          setImagePreview(null);
          setImagePreviewMessage(null);
        }}
      >
        <Pressable
          style={styles.imageViewer}
          onPress={() => {
            setImagePreview(null);
            setImagePreviewMessage(null);
          }}
        >
          {imagePreview ? (
            <Image
              source={{ uri: imagePreview }}
              style={styles.fullImage}
              resizeMode="contain"
            />
          ) : null}
          {imagePreviewMessage && !imagePreviewMessage.view_once ? (
            <Pressable
              onPress={(event) => {
                event.stopPropagation();
                void downloadPrivateMedia(imagePreviewMessage);
              }}
              disabled={
                Boolean(mediaDownloading[imagePreviewMessage.id]) ||
                Boolean(mediaDownloaded[imagePreviewMessage.id])
              }
              style={{
                position: "absolute",
                top: Math.max(insets.top, 18) + 48,
                right: 18,
                width: 42,
                height: 42,
                borderRadius: 21,
                alignItems: "center",
                justifyContent: "center",
                backgroundColor: "rgba(15,23,42,.82)",
              }}
              accessibilityRole="button"
              accessibilityLabel="Download this image"
            >
              {mediaDownloading[imagePreviewMessage.id] ? (
                <ActivityIndicator size="small" color="#FFFFFF" />
              ) : (
                <Ionicons
                  name={
                    mediaDownloaded[imagePreviewMessage.id]
                      ? "checkmark"
                      : "download-outline"
                  }
                  size={21}
                  color="#FFFFFF"
                />
              )}
            </Pressable>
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
            <ScrollView
              style={{ maxHeight: Math.min(screenHeight * 0.72, 520) }}
              contentContainerStyle={{ paddingBottom: 6 }}
              showsVerticalScrollIndicator={false}
              nestedScrollEnabled
              keyboardShouldPersistTaps="handled"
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
                style={[
                  styles.themeSectionTitle,
                  { color: colors.textPrimary },
                ]}
              >
                Accent
              </Text>
              {[colors.primary, "#7C3AED", "#DB2777", "#059669"].map(
                (accent) => (
                  <Pressable
                    key={accent}
                    onPress={() => {
                      const appearance =
                        chatId && currentUserId
                          ? chatAppearanceCache.get(
                              privateChatAppearanceKey(currentUserId, chatId),
                            )
                          : null;
                      void persistChatAppearanceLocally({
                        wallpaper_url:
                          appearance?.wallpaper_url ?? chatWallpaperStoragePath,
                        wallpaper_color:
                          appearance?.wallpaper_color ?? chatBackgroundColor,
                        wallpaper_uri:
                          appearance?.wallpaper_uri ?? chatWallpaperUrl,
                        accent_color: accent === colors.primary ? null : accent,
                        doodle_mode: appearance?.doodle_mode ?? chatDoodleMode,
                      });
                      setThemeVisible(false);
                    }}
                    style={styles.themeChoice}
                  >
                    <View
                      style={[styles.themeSwatch, { backgroundColor: accent }]}
                    />
                    <Text
                      style={[
                        styles.actionRowText,
                        { color: colors.textPrimary },
                      ]}
                    >
                      {accent === colors.primary
                        ? "Electric Azure"
                        : "Custom accent"}
                    </Text>
                    {chatAccent === accent ? (
                      <Ionicons name="checkmark" size={18} color={accent} />
                    ) : null}
                  </Pressable>
                ),
              )}
              <Text
                style={[
                  styles.themeSectionTitle,
                  { color: colors.textPrimary },
                ]}
              >
                Background
              </Text>
              <Text
                style={[
                  styles.wallpaperSubtext,
                  { color: colors.textSecondary },
                ]}
              >
                These plain colours do not change your 1Go theme or message
                bubbles.
              </Text>
              <View style={styles.backgroundSwatchRow}>
                {["#F2F4F7", "#202B3C", "#FFFFFF", "#000000"].map(
                  (background) => (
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
                            background === "#F2F4F7" || background === "#FFFFFF"
                              ? "#111827"
                              : "#fff"
                          }
                        />
                      ) : null}
                    </Pressable>
                  ),
                )}
              </View>
              <Text
                style={[
                  styles.themeSectionTitle,
                  { color: colors.textPrimary, marginTop: 16 },
                ]}
              >
                Doodle colour
              </Text>
              <Text
                style={[
                  styles.wallpaperSubtext,
                  { color: colors.textSecondary },
                ]}
              >
                This chat can use its own doodle setting or inherit your global
                Settings choice.
              </Text>
              <Pressable
                onPress={() => void saveChatDoodleMode(null)}
                style={styles.themeChoice}
              >
                <View
                  style={[
                    styles.themeSwatch,
                    {
                      backgroundColor:
                        globalChatDoodleMode === "theme"
                          ? colors.primary
                          : scheme === "dark"
                            ? "#FFFFFF"
                            : "#667085",
                    },
                  ]}
                />
                <Text
                  style={[styles.actionRowText, { color: colors.textPrimary }]}
                >
                  Use general setting (
                  {globalChatDoodleMode === "theme"
                    ? "Theme colour"
                    : "Neutral grey / white"}
                  )
                </Text>
                {chatDoodleMode === null ? (
                  <Ionicons name="checkmark" size={18} color={colors.primary} />
                ) : null}
              </Pressable>
              <Pressable
                onPress={() => void saveChatDoodleMode("neutral")}
                style={styles.themeChoice}
              >
                <View
                  style={[
                    styles.themeSwatch,
                    {
                      backgroundColor:
                        scheme === "dark" ? "#FFFFFF" : "#667085",
                    },
                  ]}
                />
                <Text
                  style={[styles.actionRowText, { color: colors.textPrimary }]}
                >
                  Neutral grey / white
                </Text>
                {chatDoodleMode === "neutral" ? (
                  <Ionicons name="checkmark" size={18} color={colors.primary} />
                ) : null}
              </Pressable>
              <Pressable
                onPress={() => void saveChatDoodleMode("theme")}
                style={styles.themeChoice}
              >
                <View
                  style={[
                    styles.themeSwatch,
                    { backgroundColor: colors.primary },
                  ]}
                />
                <Text
                  style={[styles.actionRowText, { color: colors.textPrimary }]}
                >
                  Use theme colour
                </Text>
                {chatDoodleMode === "theme" ? (
                  <Ionicons name="checkmark" size={18} color={colors.primary} />
                ) : null}
              </Pressable>
              <Pressable
                onPress={() => void pickChatWallpaper()}
                style={[styles.wallpaperButton, { borderColor: colors.border }]}
              >
                <Ionicons
                  name="image-outline"
                  size={20}
                  color={colors.primary}
                />
                <View style={{ flex: 1 }}>
                  <Text
                    style={[
                      styles.actionRowText,
                      { color: colors.textPrimary },
                    ]}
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
              chatBackgroundColor ||
              chatDoodleMode !== null ? (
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
                      Restore the general background and doodle settings
                    </Text>
                  </View>
                </Pressable>
              ) : null}
            </ScrollView>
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
  chatFixedBackdrop: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
  },
  listWrap: { flex: 1, position: "relative", overflow: "hidden" },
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
    // Keep the jump-to-latest control above the FlatList and its media rows.
    zIndex: 30,
    elevation: 20,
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
    height: 44,
    minHeight: 44,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 16,
    flex: 1,
  },
  noticePrimaryText: { color: "#fff", fontSize: 12.5, fontWeight: "800" },
  noticeSecondaryButton: {
    height: 44,
    minHeight: 44,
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
  themeDialog: {
    marginHorizontal: 26,
    borderRadius: 20,
    padding: 20,
    maxWidth: 440,
    overflow: "hidden",
  },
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

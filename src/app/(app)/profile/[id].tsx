import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  ActivityIndicator,
  BackHandler,
  Alert,
  Image,
  Keyboard,
  KeyboardAvoidingView,
  LayoutAnimation,
  Modal,
  Pressable,
  Platform,
  PanResponder,
  RefreshControl,
  ScrollView,
  Share,
  StyleSheet,
  TextInput,
  Text,
  useColorScheme,
  useWindowDimensions,
  View,
} from "react-native";
import {
  SafeAreaView,
  useSafeAreaInsets,
} from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import Constants from "expo-constants";
import * as Clipboard from "expo-clipboard";
import * as ExpoLinking from "expo-linking";
import * as WebBrowser from "expo-web-browser";
import {
  router,
  useFocusEffect,
  useLocalSearchParams,
  useNavigation,
} from "expo-router";
import { useVideoPlayer, VideoView } from "expo-video";
import * as ImagePicker from "expo-image-picker";
import * as ImageManipulator from "expo-image-manipulator";
import * as Crypto from "expo-crypto";
import { File, Paths } from "expo-file-system";
import * as FileSystem from "expo-file-system/legacy";
import {
  AudioModule,
  RecordingPresets,
  setAudioModeAsync,
  useAudioRecorder,
  useAudioPlayer,
  useAudioPlayerStatus,
  useAudioSampleListener,
} from "expo-audio";

import { themes, type ThemeColors } from "@/theme/colors";
import { useAuth } from "@/features/auth/AuthProvider";
import { supabase } from "@/lib/supabase";
import {
  cacheRecord,
  getCachedRecord,
  getCachedRecords,
  getFeedPosition,
  removeCachedRecord,
  saveFeedPosition,
} from "@/lib/offline/cache-manager";
import {
  getStoredMedia,
  persistMediaForOffline,
} from "@/lib/offline/media-storage";
import {
  getOfflineNetworkState,
  subscribeToOfflineNetwork,
} from "@/lib/offline/network";
import { enqueueOfflineOperation } from "@/lib/offline/sync-queue";
import { runOfflineSyncCycle } from "@/lib/offline/sync-engine";
import { savePrivateChatLocalMessage } from "@/lib/offline/private-chat-sequence";

type ProfileRecord = Record<string, any>;

type PostMediaItem = {
  id: string;
  url: string;
  path: string | null;
  mediaType: string | null;
  sortOrder: number;
  durationMs?: number | null;
  offlineUnavailable?: boolean;
};

type LikePerson = {
  id: string;
  name: string;
  username: string | null;
  avatarUrl: string | null;
};

type TaggedPostPerson = {
  userId: string;
  displayName: string;
  username: string | null;
};

type EmbeddedOriginalPost = {
  id: string;
  authorType: "person" | "organization";
  authorId: string;
  name: string;
  username: string | null;
  avatarUrl: string | null;
  verified: boolean;
  allowVideoDownloads?: boolean;
  time: string;
  createdAt: string;
  updatedAt?: string | null;
  text: string;
  mediaItems: PostMediaItem[];
  taggedPeople: TaggedPostPerson[];
  room: RoomItem | null;
  topicName: string | null;
};

type PostItem = {
  id: string;
  body: string;
  authorId?: string;
  authorType?: "person" | "organization";
  authorName?: string;
  authorUsername?: string | null;
  authorAvatarUrl?: string | null;
  verified?: boolean;
  allowVideoDownloads?: boolean;
  updatedAt?: string | null;
  time?: string;
  taggedPeople?: TaggedPostPerson[];
  topicName?: string | null;
  room?: RoomItem | null;
  originalPost?: EmbeddedOriginalPost | null;
  roomId: string | null;
  roomIsMember: boolean;
  roomStatus: RoomItem["status"] | null;
  topicId: string | null;
  visibility: string;
  createdAt: string;
  mediaUrl: string | null;
  mediaPath: string | null;
  mediaType: string | null;
  mediaItems: PostMediaItem[];
  viewCount: number;
  savedByMe: boolean;
  likes: number;
  comments: number;
  shares: number;
  likedByMe: boolean;
  isReshared?: boolean;
  reactionCounts?: ReactionCounts;
  myReaction?: ReactionType | null;
};

type OrganizationItem = {
  id: string;
  name: string;
  username: string | null;
  description: string | null;
  logoUrl: string | null;
  city: string | null;
  websiteUrl: string | null;
  verified: boolean;
};

type RoomItem = {
  id: string;
  name: string;
  description: string | null;
  imageUrl: string | null;
  people: number;
  status: "Live now" | "Upcoming" | "Active";
  isMember: boolean;
  visibility?: string;
};

type CommentItem = {
  id: string;
  postId: string;
  authorId: string;
  body: string;
  createdAt: string;
  updatedAt?: string | null;
  isEdited?: boolean;
  authorName: string;
  authorUsername: string | null;
  avatarUrl: string | null;
  parentCommentId: string | null;
  likes: number;
  likedByMe: boolean;
  reactionCounts?: ReactionCounts;
  myReaction?: ReactionType | null;
  mediaItems?: CommentMediaItem[];
  deliveryStatus?: "queued" | "sending" | "sent" | "failed";
  deliveryError?: string | null;
};

type CommentNode = CommentItem & {
  children: CommentNode[];
};

type ReactionType = "like" | "love" | "laugh" | "wow" | "sad" | "angry";
type ReactionCounts = Record<ReactionType, number>;
type CommentMediaItem = {
  id: string;
  url: string;
  path: string | null;
  mediaType: "image" | "audio";
  mimeType: string | null;
  durationMs: number | null;
  sortOrder: number;
};
type CommentMediaDraft = {
  uri: string;
  mimeType: string;
  mediaType: "image" | "audio";
  durationMs?: number | null;
  width?: number;
  height?: number;
};
type ReactionPerson = {
  id: string;
  name: string;
  username: string | null;
  avatarUrl: string | null;
  reactionType: ReactionType;
};

type ShareDestinationMode = "menu" | "reshare" | "room" | "message";

type InAppDialogButton = {
  text: string;
  onPress?: () => void;
  style?: "default" | "cancel" | "destructive";
};

type InAppDialogState = {
  title: string;
  message: string;
  buttons: InAppDialogButton[];
} | null;

type ProfileActionSheetState =
  | { kind: "post-options"; post: PostItem }
  | { kind: "delete-post-confirm"; post: PostItem }
  | { kind: "comment-options"; comment: CommentItem }
  | { kind: "delete-comment-confirm"; comment: CommentItem }
  | { kind: "report-post"; post: PostItem }
  | { kind: "report-comment"; comment: CommentItem }
  | null;

type DirectShareTarget = {
  chatId: string;
  chatCreatedAt: string | null;
  userId: string;
  name: string;
  username: string | null;
  avatarUrl: string | null;
};

type PersonItem = {
  id: string;
  name: string;
  username: string | null;
  avatarUrl: string | null;
};

const PROFILE_BUCKET = "profile-media";
const ROOM_BUCKET = "room-media";
const SIGNED_URL_SECONDS = 60 * 60;
const MAX_COMMENT_IMAGES = 4;
const MAX_COMMENT_ATTACHMENTS = 8;
const FALLBACK_AVATAR = require("@/assets/images/icon.png");

const OTHER_PROFILE_OFFLINE_NAMESPACE = "other_profile_view";
const OTHER_PROFILE_OFFLINE_MAX_POST_IMAGES = 12;
const OTHER_PROFILE_OFFLINE_MAX_ROOM_IMAGES = 8;
const OTHER_PROFILE_OFFLINE_MAX_ORGANIZATION_LOGOS = 8;

type OtherProfileOfflineSnapshot = {
  profileId: string;
  profile: ProfileRecord;
  avatarUrl: string | null;
  coverUrl: string | null;
  followers: number;
  following: number;
  postCount: number;
  isFollowing: boolean;
  posts: PostItem[];
  rooms: RoomItem[];
  organizations: OrganizationItem[];
  interests: string[];
};

function isExpoGoRuntime(): boolean {
  return Constants.appOwnership === "expo";
}

function isOfflineCommentNetworkError(error: unknown): boolean {
  const value = String(
    (error as any)?.message || (error as any)?.details || error || "",
  );
  const rawStatus = (error as any)?.status ?? (error as any)?.statusCode;
  const status = rawStatus == null ? null : Number(rawStatus);
  return (
    (status !== null && (status === 0 || status >= 500)) ||
    /network request failed|failed to fetch|fetch failed|load failed|offline|timed? out|connection (?:lost|reset|closed)|econn|enetunreach|etimedout|transport failure/i.test(
      value,
    )
  );
}

function otherProfileCacheRecordId(targetParam: string): string {
  return targetParam.trim().replace(/^@+/, "").toLowerCase();
}

function otherProfileMediaKey(kind: string, id: string): string {
  return `other-profile:${kind}:${id}`;
}

function isOfflineImageMedia(item: PostMediaItem): boolean {
  const value = String(item.mediaType ?? "").toLowerCase();
  return (
    value.includes("image") ||
    value.includes("photo") ||
    /\\.(jpe?g|png|webp|gif)(?:[?#]|$)/i.test(item.url)
  );
}

async function persistOtherProfileImage(
  userId: string,
  mediaKey: string,
  uri: string | null | undefined,
): Promise<string | null> {
  if (!uri) return null;
  try {
    const stored = await persistMediaForOffline(userId, {
      mediaKey,
      uri,
      mimeType: "image/jpeg",
      pinned: false,
    });
    return stored.localUri;
  } catch (error) {
    console.warn("[1Go Offline] Other-profile image cache skipped:", error);
    return null;
  }
}

/**
 * Stores a privacy-checked public profile snapshot. Images are cached in a
 * bounded amount; videos/audio are only referenced when they were already
 * saved by the For You offline-media service. Remote signed URLs are removed
 * from the durable snapshot because they can expire.
 */
async function buildOtherProfileOfflineSnapshot(
  userId: string,
  source: OtherProfileOfflineSnapshot,
): Promise<OtherProfileOfflineSnapshot> {
  const [avatarUrl, coverUrl] = await Promise.all([
    persistOtherProfileImage(
      userId,
      otherProfileMediaKey("avatar", source.profileId),
      source.avatarUrl,
    ),
    persistOtherProfileImage(
      userId,
      otherProfileMediaKey("cover", source.profileId),
      source.coverUrl,
    ),
  ]);

  let cachedPostImages = 0;

  const cachePostMediaItems = async (
    ownerPostId: string,
    items: PostMediaItem[],
  ): Promise<PostMediaItem[]> =>
    Promise.all(
      (items ?? []).map(async (item) => {
        const sharedFeedKey = `for-you-post:${ownerPostId}:media:${item.id}`;
        try {
          const alreadyStored = await getStoredMedia(userId, sharedFeedKey);
          if (alreadyStored) return { ...item, url: alreadyStored.localUri };

          if (
            isOfflineImageMedia(item) &&
            item.url &&
            cachedPostImages < OTHER_PROFILE_OFFLINE_MAX_POST_IMAGES
          ) {
            cachedPostImages += 1;
            const stored = await persistMediaForOffline(userId, {
              mediaKey: sharedFeedKey,
              uri: item.url,
              mimeType: item.mediaType,
              pinned: false,
            });
            return { ...item, url: stored.localUri };
          }
        } catch (error) {
          console.warn(
            "[1Go Offline] Other-profile post media cache skipped:",
            error,
          );
        }
        return { ...item, url: "" };
      }),
    );

  const posts = await Promise.all(
    source.posts.map(async (post) => {
      const sourceItems = post.mediaItems?.length
        ? post.mediaItems
        : post.mediaUrl
          ? [
              {
                id: post.id,
                url: post.mediaUrl,
                path: post.mediaPath,
                mediaType: post.mediaType,
                sortOrder: 0,
              },
            ]
          : [];
      const mediaItems = await cachePostMediaItems(post.id, sourceItems);
      const firstMedia = mediaItems[0] ?? null;

      let originalPost = post.originalPost;
      if (originalPost) {
        const originalAvatar = await persistOtherProfileImage(
          userId,
          otherProfileMediaKey("original-avatar", originalPost.authorId),
          originalPost.avatarUrl,
        );
        const originalMediaItems = await cachePostMediaItems(
          originalPost.id,
          originalPost.mediaItems ?? [],
        );
        originalPost = {
          ...originalPost,
          avatarUrl: originalAvatar,
          mediaItems: originalMediaItems,
        };
      }

      return {
        ...post,
        authorAvatarUrl: avatarUrl,
        mediaItems,
        mediaUrl: firstMedia?.url || null,
        originalPost,
        room: post.room
          ? {
              ...post.room,
              imageUrl: await persistOtherProfileImage(
                userId,
                otherProfileMediaKey("post-room", post.room.id),
                post.room.imageUrl,
              ),
            }
          : post.room,
      };
    }),
  );

  const rooms = await Promise.all(
    source.rooms.map(async (room, index) => ({
      ...room,
      imageUrl:
        index < OTHER_PROFILE_OFFLINE_MAX_ROOM_IMAGES
          ? await persistOtherProfileImage(
              userId,
              otherProfileMediaKey("room", room.id),
              room.imageUrl,
            )
          : null,
    })),
  );

  const organizations = await Promise.all(
    source.organizations.map(async (organization, index) => ({
      ...organization,
      logoUrl:
        index < OTHER_PROFILE_OFFLINE_MAX_ORGANIZATION_LOGOS
          ? await persistOtherProfileImage(
              userId,
              otherProfileMediaKey("organization", organization.id),
              organization.logoUrl,
            )
          : null,
    })),
  );

  return {
    ...source,
    avatarUrl,
    coverUrl,
    posts,
    rooms,
    organizations,
  };
}

const SHARED_POST_MESSAGE_PREFIX = "\u20631GO_SHARED_POST:";

function normalizeUsername(value: string | null | undefined): string {
  return String(value ?? "")
    .trim()
    .replace(/^@+/, "");
}

function parseTaggedPeople(rows: any): TaggedPostPerson[] {
  let value = rows;
  if (typeof value === "string") {
    try {
      value = JSON.parse(value);
    } catch {
      value = [];
    }
  }
  if (!Array.isArray(value)) return [];
  return value
    .map((person: any) => ({
      userId: String(person.user_id ?? person.userId ?? ""),
      displayName: String(
        person.display_name ??
          person.displayName ??
          person.username ??
          "1Go User",
      ),
      username: normalizeUsername(person.username) || null,
    }))
    .filter((person: TaggedPostPerson) => Boolean(person.userId));
}

async function loadRoomPeopleCounts(
  roomIds: string[],
): Promise<Map<string, number>> {
  const uniqueRoomIds = [...new Set(roomIds.filter(Boolean))];
  const results = await Promise.all(
    uniqueRoomIds.map(async (roomId) => {
      const { count, error } = await supabase
        .from("room_members")
        .select("user_id", { count: "exact", head: true })
        .eq("room_id", roomId)
        .eq("status", "active");
      if (error) {
        console.warn(
          "[1Go Other Profile] Active room participant count unavailable:",
          roomId,
          error.message,
        );
        return null;
      }
      return typeof count === "number" ? { roomId, count } : null;
    }),
  );
  const counts = new Map<string, number>();
  results.forEach((result) => {
    if (result) counts.set(result.roomId, result.count);
  });
  return counts;
}

function buildSharedPostSnapshot(post: PostItem) {
  const mediaItems = post.mediaItems?.length
    ? post.mediaItems
    : post.mediaUrl
      ? [
          {
            id: post.id,
            url: post.mediaUrl,
            path: post.mediaPath,
            mediaType: post.mediaType,
            sortOrder: 0,
          },
        ]
      : [];
  return {
    id: post.id,
    authorType: post.authorType ?? "person",
    authorId: post.authorId ?? "",
    name: post.authorName ?? "1Go User",
    username: normalizeUsername(post.authorUsername),
    avatarUrl: post.authorAvatarUrl ?? null,
    verified: Boolean(post.verified),
    allowVideoDownloads: post.allowVideoDownloads !== false,
    time: post.time ?? formatRelativeTime(post.createdAt),
    createdAt: post.createdAt,
    updatedAt: post.updatedAt ?? null,
    text: post.body,
    taggedPeople: post.taggedPeople ?? [],
    mediaItems: mediaItems.map((item) => ({
      id: item.id,
      url: item.url,
      path: item.path,
      mediaType: item.mediaType,
      sortOrder: item.sortOrder,
      durationMs: item.durationMs ?? null,
    })),
    room: post.room
      ? {
          id: post.room.id,
          name: post.room.name,
          description: post.room.description,
          imageUrl: post.room.imageUrl,
          people: post.room.people,
          status: post.room.status,
          visibility: post.room.visibility ?? "public",
          isMember: post.room.isMember,
        }
      : null,
    topicName: post.topicName ?? null,
    viewCount: post.viewCount,
    likes: post.likes,
    comments: post.comments,
    shares: post.shares,
    likedByMe: post.likedByMe,
    isReshared: Boolean(post.isReshared),
    originalPost: post.originalPost ?? null,
  };
}

function buildSharedPostMessageBody(post: PostItem): string {
  return `${SHARED_POST_MESSAGE_PREFIX}${JSON.stringify(buildSharedPostSnapshot(post))}`;
}

const signedUrlCache = new Map<
  string,
  { url: string | null; expiresAt: number }
>();

const REACTION_OPTIONS: { type: ReactionType; label: string }[] = [
  { type: "like", label: "Like" },
  { type: "love", label: "Love" },
  { type: "laugh", label: "Laugh" },
  { type: "wow", label: "Wow" },
  { type: "sad", label: "Sad" },
  { type: "angry", label: "Angry" },
];

// Microsoft Fluent 3D emoji artwork, delivered through jsDelivr.
// The Unicode glyphs are used as a graceful fallback if the CDN is unavailable.
const REACTION_3D_ASSETS: Record<ReactionType, string> = {
  like: "https://cdn.jsdelivr.net/gh/microsoft/fluentui-emoji@main/assets/Thumbs%20up/3D/thumbs_up_3d.png",
  love: "https://cdn.jsdelivr.net/gh/microsoft/fluentui-emoji@main/assets/Red%20heart/3D/red_heart_3d.png",
  laugh:
    "https://cdn.jsdelivr.net/gh/microsoft/fluentui-emoji@main/assets/Grinning%20squinting%20face/3D/grinning_squinting_face_3d.png",
  wow: "https://cdn.jsdelivr.net/gh/microsoft/fluentui-emoji@main/assets/Face%20with%20open%20mouth/3D/face_with_open_mouth_3d.png",
  sad: "https://cdn.jsdelivr.net/gh/microsoft/fluentui-emoji@main/assets/Crying%20face/3D/crying_face_3d.png",
  angry:
    "https://cdn.jsdelivr.net/gh/microsoft/fluentui-emoji@main/assets/Angry%20face/3D/angry_face_3d.png",
};

const REACTION_FALLBACK_GLYPHS: Record<ReactionType, string> = {
  like: "👍",
  love: "❤️",
  laugh: "😆",
  wow: "😮",
  sad: "😢",
  angry: "😡",
};

function ReactionEmoji({
  type,
  size = 22,
}: {
  type: ReactionType;
  size?: number;
}) {
  const [imageFailed, setImageFailed] = useState(false);

  useEffect(() => {
    setImageFailed(false);
  }, [type]);

  if (imageFailed) {
    return (
      <Text
        accessible={false}
        style={{
          fontSize: size * 0.88,
          lineHeight: size + 2,
          textAlign: "center",
        }}
      >
        {REACTION_FALLBACK_GLYPHS[type]}
      </Text>
    );
  }

  return (
    <Image
      source={{ uri: REACTION_3D_ASSETS[type] }}
      style={{ width: size, height: size }}
      resizeMode="contain"
      fadeDuration={0}
      onError={() => setImageFailed(true)}
      accessible={false}
    />
  );
}

function emptyReactionCounts(): ReactionCounts {
  return { like: 0, love: 0, laugh: 0, wow: 0, sad: 0, angry: 0 };
}

function asReactionType(value: unknown): ReactionType | null {
  if (value === null || value === undefined) return null;
  const normalized = String(value).trim().toLowerCase();
  if (!normalized) return null;
  return REACTION_OPTIONS.some((option) => option.type === normalized)
    ? (normalized as ReactionType)
    : null;
}

function isTrueFlag(value: unknown): boolean {
  return (
    value === true ||
    value === 1 ||
    value === "1" ||
    (typeof value === "string" && value.trim().toLowerCase() === "true")
  );
}

function parseReactionCounts(value: unknown): ReactionCounts {
  const counts = emptyReactionCounts();
  if (value && typeof value === "object") {
    REACTION_OPTIONS.forEach(({ type }) => {
      counts[type] = Math.max(0, Number((value as any)[type] ?? 0));
    });
  }
  return counts;
}

function totalReactionCount(counts?: ReactionCounts | null) {
  if (!counts) return 0;
  return REACTION_OPTIONS.reduce(
    (total, option) => total + (counts[option.type] || 0),
    0,
  );
}

function ReactionPicker({
  colors,
  onSelect,
}: {
  colors: ThemeColors;
  onSelect: (type: ReactionType) => void;
}) {
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "space-around",
        paddingHorizontal: 8,
        paddingVertical: 7,
        borderRadius: 24,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: colors.border,
        backgroundColor: colors.surface,
        elevation: 8,
        shadowColor: "#000",
        shadowOpacity: 0.16,
        shadowRadius: 9,
        shadowOffset: { width: 0, height: 4 },
      }}
    >
      {REACTION_OPTIONS.map((option) => (
        <Pressable
          key={option.type}
          accessibilityRole="button"
          accessibilityLabel={option.label}
          onPress={() => onSelect(option.type)}
          hitSlop={5}
          style={{
            width: 36,
            height: 36,
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <ReactionEmoji type={option.type} size={25} />
        </Pressable>
      ))}
    </View>
  );
}

function ReactionSummary({
  counts,
  colors,
  iconSize = 11,
  badgeSize = 18,
}: {
  counts?: ReactionCounts | null;
  colors: ThemeColors;
  iconSize?: number;
  badgeSize?: number;
}) {
  const visible = REACTION_OPTIONS.filter(
    (option) => Number(counts?.[option.type] ?? 0) > 0,
  )
    .sort(
      (a, b) => Number(counts?.[b.type] ?? 0) - Number(counts?.[a.type] ?? 0),
    )
    .slice(0, 3);
  if (!visible.length) return null;
  return (
    <View
      style={{ flexDirection: "row", alignItems: "center", height: badgeSize }}
    >
      {visible.map((option, index) => (
        <View
          key={option.type}
          style={{
            width: badgeSize,
            height: badgeSize,
            borderRadius: badgeSize / 2,
            borderWidth: 1,
            borderColor: colors.surface,
            backgroundColor: colors.surface,
            alignItems: "center",
            justifyContent: "center",
            marginLeft: index === 0 ? 0 : -4,
            zIndex: visible.length - index,
          }}
        >
          <ReactionEmoji
            type={option.type}
            size={Math.max(iconSize + 3, badgeSize - 4)}
          />
        </View>
      ))}
    </View>
  );
}

function formatVoiceTime(secondsValue: number) {
  const seconds = Math.max(0, Math.floor(secondsValue || 0));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

function AudioSampleCapture({
  player,
  onSample,
}: {
  player: any;
  onSample: (sample: any) => void;
}) {
  const handleSample = useCallback(
    (sample: any) => onSample(sample),
    [onSample],
  );
  useAudioSampleListener(player, handleSample);
  return null;
}

function AudioClipPlayer({
  uri,
  colors,
  compact = false,
  isOnline = true,
}: {
  uri: string;
  colors: ThemeColors;
  compact?: boolean;
  isOnline?: boolean;
}) {
  // A single player component is shared by post voice notes and comment voice notes.
  // A 100ms status interval keeps the progress indicator responsive while playing.
  const player = useAudioPlayer(uri, { updateInterval: 100 });
  const status = useAudioPlayerStatus(player);
  const duration = Number(status.duration ?? 0);
  const currentTime = Number(status.currentTime ?? 0);
  const barCount = compact ? 28 : 42;
  // Start with a quiet neutral waveform. Real bar heights are filled from the
  // decoded PCM samples while this voice note is playing; no URI-seeded
  // pseudo-random waveform is presented as if it were the recording.
  const [waveformHeights, setWaveformHeights] = useState<number[]>(() =>
    Array.from({ length: barCount }, () => 4),
  );
  const [audioSamplingAllowed, setAudioSamplingAllowed] = useState(
    Platform.OS !== "android",
  );
  const [isScrubbing, setIsScrubbing] = useState(false);
  const [scrubTime, setScrubTime] = useState(0);
  const railRef = useRef<View | null>(null);
  const railPageX = useRef(0);
  const railWidth = useRef(0);
  const durationRef = useRef(duration);
  const currentTimeRef = useRef(currentTime);
  const playingRef = useRef(Boolean(status.playing));
  const scrubTimeRef = useRef(0);
  const wasPlayingBeforeScrub = useRef(false);

  durationRef.current = duration;
  currentTimeRef.current = currentTime;
  playingRef.current = Boolean(status.playing);
  scrubTimeRef.current = scrubTime;

  useEffect(() => {
    let active = true;
    if (Platform.OS !== "android") {
      setAudioSamplingAllowed(true);
      return () => {
        active = false;
      };
    }

    // Audio sampling on Android requires RECORD_AUDIO. Check the existing
    // permission without prompting; playback must never trigger a microphone
    // permission dialog. Voice playback itself continues if permission is off.
    void AudioModule.getRecordingPermissionsAsync()
      .then((permission) => {
        if (active) setAudioSamplingAllowed(Boolean(permission.granted));
      })
      .catch(() => {
        if (active) setAudioSamplingAllowed(false);
      });

    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    setWaveformHeights(Array.from({ length: barCount }, () => 4));
  }, [barCount, uri]);

  const captureWaveformSample = useCallback(
    (sample: any) => {
      const channels = Array.isArray(sample?.channels) ? sample.channels : [];
      let sumSquares = 0;
      let peak = 0;
      let frameCount = 0;

      for (const channel of channels) {
        const frames = channel?.frames;
        if (!frames || typeof frames.length !== "number") continue;
        for (let frameIndex = 0; frameIndex < frames.length; frameIndex += 1) {
          const value = Number(frames[frameIndex]) || 0;
          const absolute = Math.abs(value);
          sumSquares += value * value;
          if (absolute > peak) peak = absolute;
          frameCount += 1;
        }
      }

      if (!frameCount) return;
      const rms = Math.sqrt(sumSquares / frameCount);
      // PCM frames are normalized from -1 to 1. RMS reflects average loudness;
      // peak preserves short, clear transients without making every bar tall.
      const level = Math.max(0, Math.min(1, rms * 3.4 + peak * 0.12));
      const barHeight = Math.round(4 + level * 22);
      const timestamp = Math.max(
        0,
        Number(sample?.timestamp ?? currentTimeRef.current) || 0,
      );
      const totalDuration = durationRef.current;
      if (totalDuration <= 0) return;
      const barIndex = Math.max(
        0,
        Math.min(
          barCount - 1,
          Math.floor((timestamp / totalDuration) * barCount),
        ),
      );

      setWaveformHeights((current) => {
        if (barHeight <= (current[barIndex] ?? 4)) return current;
        const next = current.slice();
        next[barIndex] = barHeight;
        return next;
      });
    },
    [barCount],
  );

  const displayedTime = isScrubbing ? scrubTime : currentTime;
  const progress =
    duration > 0 ? Math.max(0, Math.min(1, displayedTime / duration)) : 0;
  const progressedBars = Math.round(progress * waveformHeights.length);

  const getTimeFromPageX = useCallback((pageX: number) => {
    const width = railWidth.current;
    const totalDuration = durationRef.current;
    if (width <= 0 || totalDuration <= 0) return 0;
    const relativeX = Math.max(0, Math.min(width, pageX - railPageX.current));
    return (relativeX / width) * totalDuration;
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
          // Seeking does not change the user's play/pause intention.
          if (wasPlayingBeforeScrub.current) player.play();
        })
        .catch((error) => {
          console.warn("[1Go Audio] Could not seek voice note:", error);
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
          railRef.current?.measureInWindow((x, _y, width) => {
            railPageX.current = x;
            railWidth.current = width;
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

      // Expo Audio leaves the playhead at the end after completion. Explicitly
      // seek to zero before playing again so the play button always replays.
      const hasFinished =
        Boolean(status.didJustFinish) ||
        (duration > 0 && currentTime >= duration - 0.15);
      if (hasFinished) await player.seekTo(0);
      player.play();
    } catch (error) {
      console.warn("[1Go Audio] Could not start voice-note playback:", error);
    }
  }, [currentTime, duration, player, status.didJustFinish, status.playing]);

  return (
    <View
      style={{
        minHeight: compact ? 48 : 62,
        paddingHorizontal: compact ? 9 : 12,
        paddingVertical: compact ? 7 : 10,
        borderRadius: 13,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: colors.border,
        backgroundColor: colors.surface,
        flexDirection: "row",
        alignItems: "center",
        marginTop: compact ? 5 : 8,
      }}
    >
      {status.playing &&
      audioSamplingAllowed &&
      player.isAudioSamplingSupported ? (
        <AudioSampleCapture player={player} onSample={captureWaveformSample} />
      ) : null}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={
          status.playing ? "Pause voice note" : "Play voice note"
        }
        onPress={togglePlayback}
        style={{
          width: 34,
          height: 34,
          borderRadius: 17,
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: colors.primary,
          marginRight: 10,
        }}
      >
        <Ionicons
          name={status.playing ? "pause" : "play"}
          size={17}
          color="#FFFFFF"
        />
      </Pressable>

      <View style={{ flex: 1, minWidth: 0 }}>
        <Text
          style={{ color: colors.textPrimary, fontSize: 12, fontWeight: "700" }}
        >
          Voice note
        </Text>
        {!isOnline ? (
          <Text
            style={{ color: colors.textSecondary, fontSize: 10, marginTop: 2 }}
          >
            Waiting for connection…
          </Text>
        ) : null}
        <View
          ref={railRef}
          onLayout={(event) => {
            railWidth.current = event.nativeEvent.layout.width;
            railRef.current?.measureInWindow((x, _y, width) => {
              railPageX.current = x;
              railWidth.current = width;
            });
          }}
          {...seekResponder.panHandlers}
          accessibilityRole="adjustable"
          accessibilityLabel="Voice note waveform and playback position"
          accessibilityValue={{
            min: 0,
            max: Math.round(duration),
            now: Math.round(displayedTime),
            text: `${formatVoiceTime(displayedTime)} of ${formatVoiceTime(duration)}`,
          }}
          style={{
            height: 30,
            marginTop: 1,
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
          }}
        >
          {waveformHeights.map((barHeight, index) => (
            <View
              key={`${index}-${barHeight}`}
              pointerEvents="none"
              style={{
                width: compact ? 2 : 2.4,
                height: barHeight,
                borderRadius: 2,
                backgroundColor:
                  index < progressedBars ? colors.primary : colors.border,
                opacity: index < progressedBars ? 1 : 0.92,
              }}
            />
          ))}
        </View>
      </View>

      <Text
        style={{
          marginLeft: 9,
          minWidth: compact ? 68 : 76,
          textAlign: "right",
          color: colors.textSecondary,
          fontSize: 11,
          fontVariant: ["tabular-nums"],
        }}
      >
        {formatVoiceTime(displayedTime)}
        {duration > 0 ? ` / ${formatVoiceTime(duration)}` : ""}
      </Text>
    </View>
  );
}

function CommentVoiceDraftPreview({
  uri,
  durationMs,
  colors,
  sending,
  canSend,
  onDelete,
  onSend,
}: {
  uri: string;
  durationMs?: number | null;
  colors: ThemeColors;
  sending: boolean;
  canSend: boolean;
  onDelete: () => void;
  onSend: () => void;
}) {
  const player = useAudioPlayer(uri, { updateInterval: 100 });
  const status = useAudioPlayerStatus(player);
  const totalDuration = Math.max(
    0,
    Number(status.duration || 0),
    Number(durationMs || 0) / 1000,
  );
  const currentTime = Math.min(
    Math.max(0, Number(status.currentTime || 0)),
    totalDuration || Number.MAX_SAFE_INTEGER,
  );
  const progress =
    totalDuration > 0
      ? Math.max(0, Math.min(1, currentTime / totalDuration))
      : 0;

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
      console.warn("[1Go Audio] Could not preview comment voice note:", error);
    }
  }, [
    currentTime,
    player,
    status.didJustFinish,
    status.playing,
    totalDuration,
  ]);

  const deleteDraft = useCallback(() => {
    try {
      player.pause();
    } catch {
      // The player may already have been released.
    }
    onDelete();
    void FileSystem.deleteAsync(uri, { idempotent: true }).catch((error) => {
      console.warn(
        "[1Go Audio] Could not delete comment voice draft file:",
        error,
      );
    });
  }, [onDelete, player, uri]);

  useEffect(
    () => () => {
      try {
        player.pause();
      } catch {
        // The player may already have been released.
      }
    },
    [player],
  );

  const formatTime = (value: number) => {
    const safe = Math.max(0, Math.floor(Number(value) || 0));
    return `${Math.floor(safe / 60)}:${String(safe % 60).padStart(2, "0")}`;
  };

  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        paddingHorizontal: 8,
        paddingVertical: 5,
        minHeight: 62,
        borderRadius: 14,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: colors.border,
        backgroundColor: colors.background,
        gap: 9,
      }}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Delete recorded voice note"
        disabled={sending}
        onPress={deleteDraft}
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
          width: 36,
          height: 36,
          borderRadius: 18,
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: colors.primary,
        }}
      >
        <Ionicons
          name={status.playing ? "pause" : "play"}
          size={18}
          color="#FFFFFF"
        />
      </Pressable>
      <View style={{ flex: 1, minWidth: 0, gap: 5 }}>
        <Text
          numberOfLines={1}
          style={{ color: colors.textPrimary, fontSize: 12, fontWeight: "600" }}
        >
          Voice note preview
        </Text>
        <View
          style={{
            height: 4,
            borderRadius: 2,
            overflow: "hidden",
            backgroundColor: colors.border,
          }}
        >
          <View
            style={{
              width: `${progress * 100}%`,
              height: 4,
              borderRadius: 2,
              backgroundColor: colors.primary,
            }}
          />
        </View>
        <Text
          style={{
            color: colors.textSecondary,
            fontSize: 10,
            fontVariant: ["tabular-nums"],
          }}
        >
          {formatTime(currentTime)} / {formatTime(totalDuration)}
        </Text>
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Send comment with voice note"
        disabled={!canSend || sending}
        onPress={onSend}
        hitSlop={7}
        style={{
          width: 40,
          height: 40,
          borderRadius: 20,
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: colors.primary,
          opacity: !canSend || sending ? 0.5 : 1,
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

function buildCommentTree(rows: CommentItem[]) {
  const byId = new Map<string, CommentNode>();
  const roots: CommentNode[] = [];

  rows.forEach((row) => {
    byId.set(row.id, { ...row, children: [] });
  });

  rows.forEach((row) => {
    const node = byId.get(row.id);
    if (!node) return;

    if (row.parentCommentId && byId.has(row.parentCommentId)) {
      byId.get(row.parentCommentId)!.children.push(node);
    } else {
      roots.push(node);
    }
  });

  return roots;
}

function firstString(
  row: ProfileRecord | null | undefined,
  keys: string[],
  fallback = "",
) {
  if (!row) return fallback;
  for (const key of keys) {
    const value = row[key];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return fallback;
}

function firstBoolean(row: ProfileRecord | null | undefined, keys: string[]) {
  if (!row) return false;
  for (const key of keys) {
    const value = row[key];
    if (typeof value === "boolean") return value;
    if (typeof value === "string") {
      if (value.toLowerCase() === "true") return true;
      if (value.toLowerCase() === "false") return false;
    }
  }
  return false;
}

function parseDate(value: unknown) {
  if (typeof value !== "string") return 0;
  const timestamp = Date.parse(value);
  return Number.isNaN(timestamp) ? 0 : timestamp;
}

function formatRelativeTime(value: string) {
  const timestamp = parseDate(value);
  if (!timestamp) return "";
  const diff = Math.max(0, Date.now() - timestamp);
  const seconds = Math.floor(diff / 1000);
  const minutes = Math.floor(seconds / 60);
  const hours = Math.floor(minutes / 60);
  const days = Math.floor(hours / 24);
  if (seconds < 45) return "now";
  if (minutes < 60) return `${minutes}m`;
  if (hours < 24) return `${hours}h`;
  if (days < 7) return `${days}d`;
  return new Date(timestamp).toLocaleDateString([], {
    day: "numeric",
    month: "short",
  });
}

function formatCommentTime(value: string) {
  const timestamp = parseDate(value);
  if (!timestamp) return "";

  const diff = Math.max(0, Date.now() - timestamp);
  const minutes = Math.floor(diff / 60_000);

  if (minutes < 1) return "Just now";
  if (minutes < 60)
    return `${minutes} ${minutes === 1 ? "minute" : "minutes"} ago`;

  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} ${hours === 1 ? "hour" : "hours"} ago`;

  const date = new Date(timestamp);
  const now = new Date();
  return date.toLocaleDateString([], {
    day: "numeric",
    month: "short",
    ...(date.getFullYear() !== now.getFullYear() ? { year: "numeric" } : {}),
  });
}

function roomStatus(room: ProfileRecord): RoomItem["status"] {
  const now = Date.now();
  const start = parseDate(room.start_time);
  const expires = parseDate(room.expires_at);

  if (start && start > now) return "Upcoming";
  if (!expires || expires > now) return "Live now";
  return "Active";
}

function isEligibleForDiscoverLive(room: ProfileRecord) {
  if (room.status !== "active" || room.visibility !== "public") return false;
  if (
    !room.start_time ||
    new Date(String(room.start_time)).getTime() > Date.now()
  ) {
    return false;
  }
  if (room.room_type === "permanent") return true;
  if (!room.expires_at) return true;
  return new Date(String(room.expires_at)).getTime() > Date.now();
}

/**
 * Use Discover's server-side activity check. A room is Live Now only when it
 * has >=8 non-deleted messages in 5 minutes, >=3 distinct senders in that
 * window, and >=2 messages in the last minute.
 */
async function getStrictLiveRoomIds(roomIds: string[]): Promise<Set<string>> {
  if (!roomIds.length) return new Set();

  const { data, error } = await (supabase as any).rpc(
    "get_discover_live_rooms",
    {
      p_room_ids: roomIds,
    },
  );

  if (error) {
    console.warn(
      "[1Go Other Profile] Strict live-room activity unavailable:",
      error,
    );
    return new Set();
  }

  return new Set(
    ((data ?? []) as Array<Record<string, unknown>>)
      .map((row) => String(row.room_id ?? row.id ?? ""))
      .filter(Boolean),
  );
}

async function getDiscoverRoomParticipantCounts(): Promise<
  Map<string, number>
> {
  const participantCounts = new Map<string, number>();

  try {
    const { data, error } = await (supabase as any).rpc("get_discover_rooms", {
      p_limit: 30,
    });

    if (error) {
      console.warn(
        "[1Go Other Profile] Discover room-count lookup failed:",
        error,
      );
      return participantCounts;
    }

    for (const row of (data ?? []) as Array<Record<string, unknown>>) {
      const roomId = String(row.id ?? row.room_id ?? "");
      const rawCount = row.current_participants ?? row.participants;
      const count = Number(rawCount);

      if (
        roomId &&
        rawCount !== null &&
        rawCount !== undefined &&
        Number.isFinite(count)
      ) {
        participantCounts.set(roomId, count);
      }
    }
  } catch (error) {
    console.warn(
      "[1Go Other Profile] Discover room-count lookup failed:",
      error,
    );
  }

  return participantCounts;
}

function discoverRoomStatus(
  room: ProfileRecord,
  strictLiveRoomIds: Set<string>,
): RoomItem["status"] {
  const start = parseDate(String(room.start_time ?? ""));

  if (start && start > Date.now()) return "Upcoming";

  return isEligibleForDiscoverLive(room) &&
    strictLiveRoomIds.has(String(room.id))
    ? "Live now"
    : "Active";
}

function storagePathFromValue(value: string, bucket = PROFILE_BUCKET) {
  if (!value) return "";

  const publicMarker = `/storage/v1/object/public/${bucket}/`;
  const signMarker = `/storage/v1/object/sign/${bucket}/`;

  if (value.includes(publicMarker)) {
    return decodeURIComponent(value.split(publicMarker)[1] || "");
  }

  if (value.includes(signMarker)) {
    return decodeURIComponent(value.split(signMarker)[1]?.split("?")[0] || "");
  }

  return value;
}

async function resolvePrivateUrl(bucket: string, value: string | null) {
  if (!value) return null;
  if (/^https?:\/\//i.test(value)) return value;

  const path = storagePathFromValue(value, bucket);
  if (!path) return null;

  const cacheKey = `${bucket}:${path}`;
  const cached = signedUrlCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now() + 60_000) {
    return cached.url;
  }

  const { data, error } = await supabase.storage
    .from(bucket)
    .createSignedUrl(path, SIGNED_URL_SECONDS);

  const url = error || !data?.signedUrl ? null : data.signedUrl;
  signedUrlCache.set(cacheKey, {
    url,
    expiresAt: Date.now() + SIGNED_URL_SECONDS * 1000,
  });
  return url;
}

async function hydrateOtherProfilePostFromLocalMedia(
  userId: string,
  post: PostItem,
  isOnline: boolean,
): Promise<PostItem> {
  const hydrateItems = async (ownerPostId: string, items: PostMediaItem[]) =>
    Promise.all(
      (items ?? []).map(async (item) => {
        const mediaKey = `for-you-post:${ownerPostId}:media:${item.id}`;
        try {
          const stored = await getStoredMedia(userId, mediaKey);
          if (stored) {
            return { ...item, url: stored.localUri, offlineUnavailable: false };
          }
        } catch {
          // Keep any URL already in the visible post if local lookup fails.
        }

        if (isOnline && item.path) {
          const refreshedUrl = await resolvePrivateUrl(
            PROFILE_BUCKET,
            item.path,
          ).catch(() => null);
          if (refreshedUrl) {
            return { ...item, url: refreshedUrl, offlineUnavailable: false };
          }
        }

        const currentUrl = item.url || "";
        return {
          ...item,
          url: currentUrl,
          offlineUnavailable: !currentUrl,
        };
      }),
    );

  const sourceItems = post.mediaItems?.length
    ? post.mediaItems
    : post.mediaUrl
      ? [
          {
            id: post.id,
            url: post.mediaUrl,
            path: post.mediaPath,
            mediaType: post.mediaType,
            sortOrder: 0,
          },
        ]
      : [];
  const mediaItems = await hydrateItems(post.id, sourceItems);
  const originalPost = post.originalPost
    ? {
        ...post.originalPost,
        mediaItems: await hydrateItems(
          post.originalPost.id,
          post.originalPost.mediaItems ?? [],
        ),
      }
    : post.originalPost;
  const primary = mediaItems[0] ?? null;
  return {
    ...post,
    mediaItems,
    mediaUrl: primary?.url ?? null,
    mediaPath: primary?.path ?? null,
    mediaType: primary?.mediaType ?? null,
    originalPost,
  };
}

function profileAvatarValue(profile: ProfileRecord | null | undefined) {
  return firstString(profile, [
    "profile_photo_url",
    "avatar_url",
    "photo_url",
    "profile_image_url",
  ]);
}

function getRoomImageValue(room: ProfileRecord | null | undefined) {
  return firstString(room, [
    "image_url",
    "room_image_url",
    "thumbnail_url",
    "photo_url",
    "cover_image_url",
  ]);
}

async function resolveRoomImage(value: string | null) {
  if (!value) return null;
  if (/^https?:\/\//i.test(value)) return value;

  return resolvePrivateUrl(ROOM_BUCKET, value);
}

function displayName(profile: ProfileRecord | null | undefined) {
  return firstString(
    profile,
    ["display_name", "full_name", "name", "username"],
    "1Go User",
  );
}

function username(profile: ProfileRecord | null | undefined) {
  const value = firstString(profile, ["username", "user_name"]);
  return value ? `@${value.replace(/^@+/, "")}` : "@user";
}

function interestName(row: ProfileRecord | null | undefined) {
  return firstString(row, [
    "interest_name",
    "name",
    "title",
    "interest",
    "label",
  ]);
}

function safeText(value: string | null | undefined) {
  return value?.trim() || "";
}

function formatCompactCount(value: number) {
  if (!Number.isFinite(value) || value <= 0) return "0";
  if (value >= 1_000_000)
    return `${(value / 1_000_000).toFixed(value >= 10_000_000 ? 0 : 1).replace(/\.0$/, "")}M`;
  if (value >= 1_000)
    return `${(value / 1_000).toFixed(value >= 10_000 ? 0 : 1).replace(/\.0$/, "")}K`;
  return value.toLocaleString();
}

/** Open https links in a browser Custom Tab instead of a random app URL handler. */
async function openExternalUrl(rawUrl: string, source: string) {
  const cleanUrl = rawUrl.trim().replace(/[.,!?;:)}\]]+$/, "");
  if (!cleanUrl) return;
  const url = /^https?:\/\//i.test(cleanUrl) ? cleanUrl : `https://${cleanUrl}`;

  try {
    if (Platform.OS === "android") {
      const tabs = await WebBrowser.getCustomTabsSupportingBrowsersAsync();
      const browserPackage = tabs.browserPackages.includes("com.android.chrome")
        ? "com.android.chrome"
        : tabs.preferredBrowserPackage || undefined;
      await WebBrowser.openBrowserAsync(
        url,
        browserPackage ? { browserPackage } : undefined,
      );
      return;
    }
    await WebBrowser.openBrowserAsync(url);
  } catch (error) {
    console.warn(`${source} external link could not be opened:`, error);
    Alert.alert(
      "Unable to open link",
      "No supported browser could open this website. Please check that a browser is installed and try again.",
    );
  }
}

function ProfileRichText({
  value,
  style,
  colors,
  onHashtagPress,
  numberOfLines,
  onTextLayout,
}: {
  value: string;
  style: any;
  colors: ThemeColors;
  onHashtagPress?: (tag: string) => void;
  numberOfLines?: number;
  onTextLayout?: (event: any) => void;
}) {
  const tokens =
    value.match(
      /https?:\/\/[^\s<>]+|www\.[^\s<>]+|(?:[A-Za-z0-9-]+\.)+[A-Za-z]{2,}(?:\/[^\s<>]*)?|#[A-Za-z0-9_]+|@[A-Za-z0-9_]{2,30}/gi,
    ) ?? [];
  if (!tokens.length)
    return (
      <Text
        style={style}
        numberOfLines={numberOfLines}
        onTextLayout={onTextLayout}
      >
        {value}
      </Text>
    );
  const children: React.ReactNode[] = [];
  let cursor = 0;
  tokens.forEach((token, index) => {
    const position = value.indexOf(token, cursor);
    if (position < 0) return;
    if (position > cursor) children.push(value.slice(cursor, position));
    const isUrl =
      /^https?:\/\//i.test(token) ||
      /^www\./i.test(token) ||
      /^(?:[A-Za-z0-9-]+\.)+[A-Za-z]{2,}/i.test(token);
    const isMention =
      /^@[A-Za-z0-9_]{2,30}$/.test(token) &&
      (position === 0 || !/[A-Za-z0-9._%+-]/.test(value[position - 1]));
    const isHashtag = /^#[A-Za-z0-9_]+$/.test(token);
    const trailing = isUrl ? (token.match(/[.,!?;:)]*$/)?.[0] ?? "") : "";
    const visibleToken = trailing ? token.slice(0, -trailing.length) : token;
    if (isMention) {
      children.push(
        <Text
          key={`${index}-${position}`}
          style={{ color: colors.primary, fontWeight: "700" }}
        >
          {token}
        </Text>,
      );
    } else if (isHashtag) {
      children.push(
        <Text
          key={`${index}-${position}`}
          style={{ color: colors.primary, textDecorationLine: "underline" }}
          onPress={() => onHashtagPress?.(token.slice(1))}
        >
          {token}
        </Text>,
      );
    } else if (isUrl) {
      children.push(
        <Text
          key={`${index}-${position}`}
          style={{ color: colors.primary, textDecorationLine: "underline" }}
          onPress={() => {
            const url = /^https?:\/\//i.test(visibleToken)
              ? visibleToken
              : `https://${visibleToken}`;
            void openExternalUrl(url, "[1Go Other Profile]");
          }}
        >
          {visibleToken}
        </Text>,
      );
    } else {
      children.push(token);
    }
    if (trailing) children.push(trailing);
    cursor = position + token.length;
  });
  if (cursor < value.length) children.push(value.slice(cursor));
  return (
    <Text
      style={style}
      numberOfLines={numberOfLines}
      onTextLayout={onTextLayout}
    >
      {children}
    </Text>
  );
}

function ExpandableProfileCommentText({
  comment,
  colors,
  onHashtagPress,
}: {
  comment: CommentItem;
  colors: ThemeColors;
  onHashtagPress: (tag: string) => void;
}) {
  const [visibleLines, setVisibleLines] = useState(4);
  const [totalLines, setTotalLines] = useState(0);
  const [textWidth, setTextWidth] = useState(0);

  useEffect(() => {
    setVisibleLines(4);
    setTotalLines(0);
  }, [comment.id, comment.body]);

  const textStyle = [styles.commentBody, { color: colors.textPrimary }];
  const canExpand = totalLines > 4;
  const isFullyExpanded = totalLines > 0 && visibleLines >= totalLines;

  return (
    <View
      onLayout={(event) => setTextWidth(event.nativeEvent.layout.width)}
      style={{ position: "relative" }}
    >
      <ProfileRichText
        value={comment.body}
        colors={colors}
        onHashtagPress={onHashtagPress}
        style={textStyle}
        numberOfLines={isFullyExpanded ? undefined : visibleLines}
      />
      {textWidth > 0 ? (
        <Text
          accessible={false}
          pointerEvents="none"
          onTextLayout={(event) => {
            const nextCount = event.nativeEvent.lines?.length ?? 0;
            if (nextCount > 0) {
              setTotalLines((current) =>
                current === nextCount ? current : nextCount,
              );
            }
          }}
          style={[
            styles.commentBody,
            {
              position: "absolute",
              left: 0,
              top: 0,
              width: textWidth,
              opacity: 0,
            },
          ]}
        >
          {comment.body}
        </Text>
      ) : null}
      {canExpand ? (
        <Pressable
          accessibilityRole="button"
          onPress={() => {
            LayoutAnimation.configureNext(
              LayoutAnimation.Presets.easeInEaseOut,
            );
            setVisibleLines((current) =>
              current >= totalLines ? 4 : Math.min(totalLines, current + 4),
            );
          }}
          hitSlop={5}
          style={{ alignSelf: "flex-start", paddingTop: 3, paddingBottom: 1 }}
        >
          <Text
            style={{
              color: colors.primary,
              fontSize: 12,
              lineHeight: 16,
              fontWeight: "700",
            }}
          >
            {isFullyExpanded ? "See less" : "See more"}
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}

async function optimizeCommentImage(asset: any): Promise<CommentMediaDraft> {
  const uri = String(asset?.uri ?? "");
  const mimeType = String(asset?.mimeType ?? "image/jpeg").toLowerCase();
  if (mimeType.includes("gif")) {
    return {
      uri,
      mimeType,
      mediaType: "image",
      width: Number(asset?.width ?? 0),
      height: Number(asset?.height ?? 0),
    };
  }
  const width = Number(asset?.width ?? 0);
  const height = Number(asset?.height ?? 0);
  const actions: ImageManipulator.Action[] = [];
  const maxDimension = 1600;
  if (Math.max(width, height) > maxDimension) {
    if (width >= height) actions.push({ resize: { width: maxDimension } });
    else actions.push({ resize: { height: maxDimension } });
  }
  const format = mimeType.includes("png")
    ? ImageManipulator.SaveFormat.PNG
    : mimeType.includes("webp")
      ? ImageManipulator.SaveFormat.WEBP
      : ImageManipulator.SaveFormat.JPEG;
  try {
    const optimized = await ImageManipulator.manipulateAsync(uri, actions, {
      format,
      // PNG remains lossless to preserve transparency; JPEG/WebP are compressed
      // more aggressively to reduce upload, storage and download size.
      compress: format === ImageManipulator.SaveFormat.PNG ? 1 : 0.8,
    });
    return {
      uri: optimized.uri,
      mimeType:
        format === ImageManipulator.SaveFormat.PNG
          ? "image/png"
          : format === ImageManipulator.SaveFormat.WEBP
            ? "image/webp"
            : "image/jpeg",
      mediaType: "image",
      width: optimized.width,
      height: optimized.height,
    };
  } catch (error) {
    console.warn(
      "[1Go Comment Media] Image optimization skipped; using original:",
      error,
    );
    return {
      uri,
      mimeType: String(asset?.mimeType ?? "image/jpeg"),
      mediaType: "image",
      width,
      height,
    };
  }
}

function mediaFileExtension(mimeType: string, mediaType: "image" | "audio") {
  const mime = mimeType.toLowerCase();
  if (mime.includes("png")) return "png";
  if (mime.includes("webp")) return "webp";
  if (mime.includes("gif")) return "gif";
  if (
    mime.includes("m4a") ||
    mime.includes("mp4") ||
    mime.includes("audio/mp4")
  )
    return "m4a";
  if (mime.includes("wav")) return "wav";
  if (mime.includes("ogg")) return "ogg";
  if (mime.includes("webm")) return "webm";
  return mediaType === "audio" ? "m4a" : "jpg";
}

async function uploadCommentMediaAttachments(
  bucket: string,
  commentId: string,
  userId: string,
  drafts: CommentMediaDraft[],
) {
  if (!drafts.length) return;
  const uploadedPaths: string[] = [];
  try {
    for (let index = 0; index < drafts.length; index += 1) {
      const draft = drafts[index];
      const file = new File(draft.uri);
      const body = await file.arrayBuffer();
      if (!body.byteLength)
        throw new Error("A selected comment attachment is empty.");
      const extension = mediaFileExtension(draft.mimeType, draft.mediaType);
      const path = `comments/${userId}/${commentId}/${Date.now()}-${index}.${extension}`;
      const { error: uploadError } = await supabase.storage
        .from(bucket)
        .upload(path, body, {
          contentType:
            draft.mimeType ||
            (draft.mediaType === "audio" ? "audio/mp4" : "image/jpeg"),
          cacheControl: "3600",
          upsert: false,
        });
      if (uploadError) throw uploadError;
      uploadedPaths.push(path);
      const { error: rowError } = await (supabase as any)
        .from("comment_media")
        .insert({
          comment_id: commentId,
          uploaded_by: userId,
          media_url: path,
          media_type: draft.mediaType,
          mime_type: draft.mimeType,
          duration_ms: draft.durationMs ?? null,
          sort_order: index,
        });
      if (rowError) throw rowError;
    }
  } catch (error) {
    if (uploadedPaths.length) {
      // Remove any attachment metadata rows created before a later upload failed,
      // then remove their storage objects so retries do not leave orphaned files.
      try {
        await (supabase as any)
          .from("comment_media")
          .delete()
          .eq("uploaded_by", userId)
          .in("media_url", uploadedPaths);
      } catch {
        // Preserve the original upload error; storage cleanup is still attempted.
      }
      await supabase.storage
        .from(bucket)
        .remove(uploadedPaths)
        .catch(() => undefined);
    }
    throw error;
  }
}

function ReactionPeopleSheet({
  visible,
  kind,
  targetId,
  reactionCounts,
  colors,
  bottomInset,
  onClose,
  onOpenProfile,
  onViewAvatar,
  isBlocked,
  resolveAvatar,
}: {
  visible: boolean;
  kind: "post" | "comment";
  targetId: string | null;
  reactionCounts: ReactionCounts;
  colors: ThemeColors;
  bottomInset: number;
  onClose: () => void;
  onOpenProfile: (userId: string) => void;
  onViewAvatar: (uri: string, name: string) => void;
  isBlocked: (userId: string) => boolean;
  resolveAvatar: (path: string | null) => Promise<string | null>;
}) {
  const [activeTab, setActiveTab] = useState<"all" | ReactionType>("all");
  const [people, setPeople] = useState<ReactionPerson[]>([]);
  const [offset, setOffset] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const resolverRef = useRef(resolveAvatar);
  resolverRef.current = resolveAvatar;
  const loadingRef = useRef(false);
  const requestVersionRef = useRef(0);
  const total = totalReactionCount(reactionCounts);

  const loadPage = useCallback(
    async (reset = false) => {
      if (!targetId) return;
      if (reset) {
        requestVersionRef.current += 1;
        loadingRef.current = false;
      } else if (loadingRef.current) {
        return;
      }
      const requestVersion = requestVersionRef.current;
      if (loadingRef.current) return;
      loadingRef.current = true;
      setLoading(true);
      const pageOffset = reset ? 0 : offset;
      try {
        const rpcName =
          kind === "post"
            ? "get_post_reaction_people"
            : "get_comment_reaction_people";
        const args =
          kind === "post"
            ? {
                p_post_id: targetId,
                p_reaction_type: activeTab === "all" ? null : activeTab,
                p_offset: pageOffset,
                p_limit: 25,
              }
            : {
                p_comment_id: targetId,
                p_reaction_type: activeTab === "all" ? null : activeTab,
                p_offset: pageOffset,
                p_limit: 25,
              };
        const { data, error } = await (supabase as any).rpc(rpcName, args);
        if (error) throw error;
        const rows = (data ?? []).filter(
          (row: any) => !isBlocked(String(row.user_id)),
        );
        const prepared = await Promise.all(
          rows.map(
            async (row: any) =>
              ({
                id: String(row.user_id),
                name:
                  String(
                    row.display_name ?? row.username ?? "1Go User",
                  ).trim() || "1Go User",
                username:
                  String(row.username ?? "")
                    .replace(/^@+/, "")
                    .trim() || null,
                avatarUrl: await resolverRef.current(
                  String(row.profile_photo_url ?? "").trim() || null,
                ),
                reactionType: asReactionType(row.reaction_type) ?? "like",
              }) as ReactionPerson,
          ),
        );
        if (requestVersion !== requestVersionRef.current) return;
        setPeople((current) => {
          const base = reset ? [] : current;
          const seen = new Set(base.map((person) => person.id));
          return [
            ...base,
            ...prepared.filter((person) => !seen.has(person.id)),
          ];
        });
        setOffset(pageOffset + (data?.length ?? 0));
        setHasMore((data?.length ?? 0) === 25);
      } catch (error) {
        if (requestVersion === requestVersionRef.current) {
          Alert.alert(
            "Could not load reactions",
            error instanceof Error ? error.message : "Please try again.",
          );
        }
      } finally {
        if (requestVersion === requestVersionRef.current) {
          loadingRef.current = false;
          setLoading(false);
        }
      }
    },
    [activeTab, isBlocked, kind, offset, targetId],
  );

  useEffect(() => {
    if (!visible || !targetId) {
      requestVersionRef.current += 1;
      loadingRef.current = false;
      setLoading(false);
      setPeople([]);
      setOffset(0);
      setHasMore(false);
      setActiveTab("all");
      return;
    }
    setPeople([]);
    setOffset(0);
    setHasMore(total > 0);
    void loadPage(true);
  }, [visible, targetId, activeTab, kind]);

  const visibleReactionOptions = REACTION_OPTIONS.filter(
    (option) => Number(reactionCounts[option.type] ?? 0) > 0,
  );

  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      onRequestClose={onClose}
      statusBarTranslucent
    >
      <View style={styles.modalRoot}>
        <Pressable style={styles.modalBackdrop} onPress={onClose} />
        <View
          style={[
            styles.likesSheet,
            {
              backgroundColor: colors.surface,
              paddingBottom: Math.max(bottomInset, 10),
            },
          ]}
        >
          <View
            style={[
              styles.commentSheetHandle,
              { backgroundColor: colors.border },
            ]}
          />

          <View
            style={[
              styles.likesSheetHeader,
              { borderBottomColor: colors.divider },
            ]}
          >
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text
                style={[styles.likesSheetTitle, { color: colors.textPrimary }]}
              >
                Reactions
              </Text>
              <Text
                style={[
                  styles.likesSheetSubtitle,
                  { color: colors.textSecondary },
                ]}
              >
                {formatCompactCount(total)}{" "}
                {total === 1 ? "reaction" : "reactions"}
              </Text>
            </View>
            <Pressable
              onPress={onClose}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel="Close reactions"
              style={[
                styles.reactionSheetClose,
                { backgroundColor: colors.background },
              ]}
            >
              <Ionicons name="close" size={19} color={colors.textSecondary} />
            </Pressable>
          </View>

          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.reactionFilterList}
          >
            <Pressable
              onPress={() => setActiveTab("all")}
              accessibilityRole="button"
              accessibilityLabel={`All reactions, ${total}`}
              style={[
                styles.reactionFilterChip,
                {
                  backgroundColor:
                    activeTab === "all" ? colors.primary : colors.background,
                  borderColor:
                    activeTab === "all" ? colors.primary : colors.border,
                },
              ]}
            >
              <Text
                style={[
                  styles.reactionFilterAllText,
                  {
                    color: activeTab === "all" ? "#FFFFFF" : colors.textPrimary,
                  },
                ]}
              >
                All
              </Text>
              <Text
                style={[
                  styles.reactionFilterCount,
                  {
                    color:
                      activeTab === "all" ? "#FFFFFF" : colors.textSecondary,
                  },
                ]}
              >
                {formatCompactCount(total)}
              </Text>
            </Pressable>

            {visibleReactionOptions.map((option) => {
              const selected = activeTab === option.type;
              return (
                <Pressable
                  key={option.type}
                  onPress={() => setActiveTab(option.type)}
                  accessibilityRole="button"
                  accessibilityLabel={`${option.label}, ${reactionCounts[option.type] ?? 0}`}
                  style={[
                    styles.reactionFilterChip,
                    {
                      backgroundColor: selected
                        ? colors.primary
                        : colors.background,
                      borderColor: selected ? colors.primary : colors.border,
                    },
                  ]}
                >
                  <ReactionEmoji type={option.type} size={19} />
                  <Text
                    style={[
                      styles.reactionFilterCount,
                      { color: selected ? "#FFFFFF" : colors.textPrimary },
                    ]}
                  >
                    {formatCompactCount(reactionCounts[option.type] ?? 0)}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>

          <ScrollView
            style={{ flex: 1 }}
            contentContainerStyle={styles.likesListContent}
            showsVerticalScrollIndicator={false}
            onScroll={(event) => {
              const { layoutMeasurement, contentOffset, contentSize } =
                event.nativeEvent;
              if (
                layoutMeasurement.height + contentOffset.y >=
                  contentSize.height - 110 &&
                hasMore &&
                !loading
              ) {
                void loadPage(false);
              }
            }}
            scrollEventThrottle={250}
          >
            {people.map((person) => {
              const reactionLabel =
                REACTION_OPTIONS.find(
                  (option) => option.type === person.reactionType,
                )?.label ?? "Like";
              return (
                <View
                  key={person.id}
                  style={[
                    styles.likesPersonRow,
                    { borderBottomColor: colors.divider },
                  ]}
                >
                  {person.avatarUrl ? (
                    <Pressable
                      disabled={isBlocked(person.id)}
                      onPress={() =>
                        onViewAvatar(
                          person.avatarUrl as string,
                          `${person.name}'s profile picture`,
                        )
                      }
                      accessibilityRole="button"
                      accessibilityLabel={`View ${person.name}'s profile picture`}
                      hitSlop={5}
                    >
                      <Image
                        source={{ uri: person.avatarUrl }}
                        style={styles.likesPersonAvatar}
                        resizeMode="cover"
                        fadeDuration={0}
                      />
                    </Pressable>
                  ) : (
                    <View
                      style={[
                        styles.likesPersonAvatar,
                        styles.defaultCommentAvatar,
                        { backgroundColor: colors.background },
                      ]}
                      accessibilityLabel={`${person.name}'s profile picture unavailable`}
                    >
                      <Ionicons
                        name="person-outline"
                        size={18}
                        color={colors.textSecondary}
                      />
                    </View>
                  )}
                  <Pressable
                    disabled={isBlocked(person.id)}
                    onPress={() => {
                      onClose();
                      onOpenProfile(person.id);
                    }}
                    accessibilityRole="button"
                    accessibilityLabel={`${person.name}, reacted ${reactionLabel}. Open profile`}
                    style={{ flex: 1, minWidth: 0, paddingVertical: 6 }}
                  >
                    <Text
                      numberOfLines={1}
                      style={[
                        styles.likesPersonName,
                        { color: colors.textPrimary },
                      ]}
                    >
                      {person.name}
                    </Text>
                    {person.username ? (
                      <Text
                        numberOfLines={1}
                        style={[
                          styles.likesPersonUsername,
                          { color: colors.textSecondary },
                        ]}
                      >
                        @{person.username.replace(/^@+/, "")}
                      </Text>
                    ) : null}
                  </Pressable>
                  <View
                    style={[
                      styles.reactionPersonBadge,
                      { backgroundColor: colors.background },
                    ]}
                  >
                    <ReactionEmoji type={person.reactionType} size={22} />
                  </View>
                </View>
              );
            })}

            {loading ? (
              <View style={styles.likesLoadingState}>
                <ActivityIndicator color={colors.primary} />
                <Text
                  style={[
                    styles.commentStateText,
                    { color: colors.textSecondary },
                  ]}
                >
                  Loading reactions…
                </Text>
              </View>
            ) : null}

            {!loading && people.length === 0 ? (
              <View style={styles.likesEmptyState}>
                <Ionicons
                  name="people-outline"
                  size={27}
                  color={colors.textSecondary}
                />
                <Text
                  style={[
                    styles.likesEmptyText,
                    { color: colors.textSecondary },
                  ]}
                >
                  {total > 0
                    ? "Some people keep their reactions private, so not every name or picture is shown here."
                    : "No reactions yet."}
                </Text>
              </View>
            ) : null}

            {!loading && hasMore ? (
              <Pressable
                style={styles.likesLoadMore}
                onPress={() => void loadPage(false)}
              >
                <Text
                  style={[styles.likesLoadMoreText, { color: colors.primary }]}
                >
                  Load more
                </Text>
              </Pressable>
            ) : null}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}
function CommentLikersSheet({
  visible,
  commentId,
  likesCount,
  colors,
  bottomInset,
  onClose,
  onOpenProfile,
  onViewAvatar,
  isBlocked,
  resolveAvatar,
}: {
  visible: boolean;
  commentId: string | null;
  likesCount: number;
  colors: ThemeColors;
  bottomInset: number;
  onClose: () => void;
  onOpenProfile: (userId: string) => void;
  onViewAvatar: (uri: string, name: string) => void;
  isBlocked: (userId: string) => boolean;
  resolveAvatar: (path: string | null) => Promise<string | null>;
}) {
  const [people, setPeople] = useState<LikePerson[]>([]);
  const [offset, setOffset] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const loadingRef = useRef(false);
  const resolverRef = useRef(resolveAvatar);
  resolverRef.current = resolveAvatar;

  const loadPage = useCallback(
    async (reset = false) => {
      if (!commentId || loadingRef.current) return;
      loadingRef.current = true;
      setLoading(true);
      const pageOffset = reset ? 0 : offset;
      try {
        const { data, error } = await (supabase as any).rpc(
          "get_comment_likers",
          {
            p_comment_id: commentId,
            p_offset: pageOffset,
            p_limit: 25,
          },
        );
        if (error) throw error;
        const rows = (data ?? []).filter(
          (row: any) => !isBlocked(String(row.user_id)),
        );
        const prepared = await Promise.all(
          rows.map(async (row: any) => ({
            id: String(row.user_id),
            name:
              String(row.display_name ?? row.username ?? "1Go User").trim() ||
              "1Go User",
            username:
              String(row.username ?? "")
                .replace(/^@+/, "")
                .trim() || null,
            avatarUrl: await resolverRef.current(
              String(row.profile_photo_url ?? "").trim() || null,
            ),
          })),
        );
        setPeople((current) => {
          const base = reset ? [] : current;
          const seen = new Set(base.map((person) => person.id));
          return [
            ...base,
            ...prepared.filter((person) => !seen.has(person.id)),
          ];
        });
        setOffset(pageOffset + (data?.length ?? 0));
        setHasMore((data?.length ?? 0) === 25);
      } catch (error) {
        Alert.alert(
          "Could not load comment likes",
          error instanceof Error ? error.message : "Please try again.",
        );
      } finally {
        loadingRef.current = false;
        setLoading(false);
      }
    },
    [commentId, offset, isBlocked],
  );

  useEffect(() => {
    if (visible && commentId) {
      setPeople([]);
      setOffset(0);
      setHasMore(likesCount > 0);
      void loadPage(true);
    } else {
      setPeople([]);
      setOffset(0);
      setHasMore(false);
    }
  }, [visible, commentId]);

  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      onRequestClose={onClose}
    >
      <View style={styles.modalRoot}>
        <Pressable style={styles.modalBackdrop} onPress={onClose} />
        <View
          style={[
            styles.likesSheet,
            {
              backgroundColor: colors.surface,
              paddingBottom: Math.max(bottomInset, 10),
            },
          ]}
        >
          <View
            style={[
              styles.commentSheetHandle,
              { backgroundColor: colors.border },
            ]}
          />
          <View
            style={[
              styles.likesSheetHeader,
              { borderBottomColor: colors.divider },
            ]}
          >
            <View style={{ flex: 1 }}>
              <Text
                style={[styles.likesSheetTitle, { color: colors.textPrimary }]}
              >
                People who liked this comment
              </Text>
              <Text
                style={[
                  styles.likesSheetSubtitle,
                  { color: colors.textSecondary },
                ]}
              >
                {formatCompactCount(likesCount)} likes
              </Text>
            </View>
            <Pressable onPress={onClose} hitSlop={10}>
              <Ionicons name="close" size={24} color={colors.textSecondary} />
            </Pressable>
          </View>
          <ScrollView
            style={{ flex: 1 }}
            contentContainerStyle={styles.likesListContent}
            showsVerticalScrollIndicator={false}
            onScroll={(event) => {
              const { layoutMeasurement, contentOffset, contentSize } =
                event.nativeEvent;
              if (
                layoutMeasurement.height + contentOffset.y >=
                  contentSize.height - 100 &&
                hasMore &&
                !loading
              )
                void loadPage(false);
            }}
            scrollEventThrottle={250}
          >
            {people.map((person) => (
              <View key={person.id} style={styles.likesPersonRow}>
                {person.avatarUrl ? (
                  <Pressable
                    disabled={isBlocked(person.id)}
                    onPress={() =>
                      onViewAvatar(
                        person.avatarUrl as string,
                        `${person.name}'s profile picture`,
                      )
                    }
                    accessibilityRole="button"
                    accessibilityLabel={`View ${person.name}'s profile picture`}
                  >
                    <Image
                      source={{ uri: person.avatarUrl }}
                      style={styles.likesPersonAvatar}
                      resizeMode="cover"
                    />
                  </Pressable>
                ) : (
                  <Pressable
                    disabled={isBlocked(person.id)}
                    onPress={() => {
                      onClose();
                      onOpenProfile(person.id);
                    }}
                    style={[
                      styles.likesPersonAvatar,
                      styles.defaultCommentAvatar,
                      { backgroundColor: colors.background },
                    ]}
                    accessibilityRole="button"
                    accessibilityLabel={`Open ${person.name}'s profile`}
                  >
                    <Ionicons
                      name="person-outline"
                      size={20}
                      color={colors.textSecondary}
                    />
                  </Pressable>
                )}
                <Pressable
                  disabled={isBlocked(person.id)}
                  onPress={() => {
                    onClose();
                    onOpenProfile(person.id);
                  }}
                  style={{ flex: 1, minWidth: 0 }}
                  accessibilityRole="button"
                  accessibilityLabel={`Open ${person.name}'s profile`}
                >
                  <Text
                    numberOfLines={1}
                    style={[
                      styles.likesPersonName,
                      { color: colors.textPrimary },
                    ]}
                  >
                    {person.name}
                  </Text>
                  {person.username ? (
                    <Text
                      numberOfLines={1}
                      style={[
                        styles.likesPersonUsername,
                        { color: colors.textSecondary },
                      ]}
                    >
                      @{person.username}
                    </Text>
                  ) : null}
                </Pressable>
                <Ionicons name="heart" size={17} color={colors.primary} />
              </View>
            ))}
            {loading ? (
              <View style={styles.likesLoadingState}>
                <ActivityIndicator color={colors.primary} />
                <Text
                  style={[
                    styles.commentStateText,
                    { color: colors.textSecondary },
                  ]}
                >
                  Loading people…
                </Text>
              </View>
            ) : null}
            {!loading && people.length === 0 ? (
              <View style={styles.likesEmptyState}>
                <Ionicons
                  name="heart-outline"
                  size={28}
                  color={colors.textSecondary}
                />
                <Text
                  style={[
                    styles.likesEmptyText,
                    { color: colors.textSecondary },
                  ]}
                >
                  {likesCount > 0
                    ? "Some people keep their likes private, so their names and pictures are not shown here."
                    : "No likes yet."}
                </Text>
              </View>
            ) : null}
            {!loading && hasMore ? (
              <Pressable
                style={styles.likesLoadMore}
                onPress={() => void loadPage(false)}
              >
                <Text
                  style={[styles.likesLoadMoreText, { color: colors.primary }]}
                >
                  Load more
                </Text>
              </Pressable>
            ) : null}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

export default function OtherUserProfileScreen() {
  const colorScheme = useColorScheme();
  const { width } = useWindowDimensions();
  const postHorizontalPadding = Math.max(16, Math.min(22, width * 0.055));
  const insets = useSafeAreaInsets();
  const { session } = useAuth();
  const { id: routeId } = useLocalSearchParams<{
    id?: string | string[];
    post?: string | string[];
  }>();

  const targetParam = Array.isArray(routeId) ? routeId[0] : routeId;

  const colors: ThemeColors =
    colorScheme === "dark"
      ? themes.electricAzure.dark
      : themes.electricAzure.light;

  const isDark = colorScheme === "dark";

  const [profile, setProfile] = useState<ProfileRecord | null>(null);
  const [profileId, setProfileId] = useState<string | null>(null);
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null);
  const [coverUrl, setCoverUrl] = useState<string | null>(null);

  const [posts, setPosts] = useState<PostItem[]>([]);
  const [rooms, setRooms] = useState<RoomItem[]>([]);
  const [organizations, setOrganizations] = useState<OrganizationItem[]>([]);
  const [interests, setInterests] = useState<string[]>([]);

  const [followers, setFollowers] = useState(0);
  const [following, setFollowing] = useState(0);
  const [postCount, setPostCount] = useState(0);
  const [isFollowing, setIsFollowing] = useState(false);

  const [activeTab, setActiveTab] = useState<
    "Posts" | "Rooms" | "Organizations" | "About"
  >("Posts");

  const [commentModalPostId, setCommentModalPostId] = useState<string | null>(
    null,
  );
  const activeCommentPostIdRef = useRef<string | null>(null);
  const loadPostCommentsRef = useRef<
    ((postId: string) => Promise<void>) | null
  >(null);
  const [commentText, setCommentText] = useState("");
  const [commentLoading, setCommentLoading] = useState(false);
  const [commentSubmitting, setCommentSubmitting] = useState(false);
  const [postComments, setPostComments] = useState<CommentItem[]>([]);
  const [replyTarget, setReplyTarget] = useState<CommentItem | null>(null);
  const [editingCommentId, setEditingCommentId] = useState<string | null>(null);
  const [commentKeyboardVisible, setCommentKeyboardVisible] = useState(false);
  const [commentLikersId, setCommentLikersId] = useState<string | null>(null);
  const [reactionTarget, setReactionTarget] = useState<{
    kind: "post" | "comment";
    id: string;
  } | null>(null);
  const [commentPreviewMedia, setCommentPreviewMedia] =
    useState<CommentMediaItem | null>(null);
  const [savingCommentPreviewImage, setSavingCommentPreviewImage] =
    useState(false);
  const [commentAttachmentDrafts, setCommentAttachmentDrafts] = useState<
    CommentMediaDraft[]
  >([]);
  const [commentAttachmentBusy, setCommentAttachmentBusy] = useState(false);
  const [commentRecording, setCommentRecording] = useState(false);
  const [commentRecordingSeconds, setCommentRecordingSeconds] = useState(0);
  const commentRecordingStartedAtRef = useRef<number | null>(null);
  const commentRecorderActionInProgressRef = useRef(false);
  const commentRecorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);
  const commentInputRef = useRef<TextInput>(null);

  const [shareModalPostId, setShareModalPostId] = useState<string | null>(null);
  const [shareMode, setShareMode] = useState<ShareDestinationMode>("menu");
  const [shareRooms, setShareRooms] = useState<RoomItem[]>([]);
  const [directShareTargets, setDirectShareTargets] = useState<
    DirectShareTarget[]
  >([]);
  const [directShareLoading, setDirectShareLoading] = useState(false);
  const [shareSubmitting, setShareSubmitting] = useState(false);
  const [blockedByMe, setBlockedByMe] = useState(false);
  const [blockedAccess, setBlockedAccess] = useState(false);
  const [canMessageProfile, setCanMessageProfile] = useState(false);
  const [messageRestrictedByMe, setMessageRestrictedByMe] = useState(false);
  const [isOnline, setIsOnline] = useState(true);
  const [mediaRetryVersion, setMediaRetryVersion] = useState(0);
  const [connectivityNotice, setConnectivityNotice] = useState<{
    kind: "offline" | "online";
    message: string;
  } | null>(null);
  const connectivityNoticeTimerRef = useRef<ReturnType<
    typeof setTimeout
  > | null>(null);
  const networkOnlineRef = useRef<boolean | null>(null);
  const blockedUserIdsRef = useRef<Set<string>>(new Set());

  const showConnectivityNotice = useCallback((online: boolean) => {
    if (connectivityNoticeTimerRef.current) {
      clearTimeout(connectivityNoticeTimerRef.current);
      connectivityNoticeTimerRef.current = null;
    }
    setConnectivityNotice({
      kind: online ? "online" : "offline",
      message: online
        ? "Connection restored. Profile posts and media are updating."
        : "You're disconnected. Reconnect to load remaining posts and media.",
    });
    connectivityNoticeTimerRef.current = setTimeout(() => {
      setConnectivityNotice(null);
      connectivityNoticeTimerRef.current = null;
    }, 3600);
  }, []);

  useEffect(
    () => () => {
      if (connectivityNoticeTimerRef.current) {
        clearTimeout(connectivityNoticeTimerRef.current);
        connectivityNoticeTimerRef.current = null;
      }
    },
    [],
  );

  const [likesModalPostId, setLikesModalPostId] = useState<string | null>(null);
  const [likePeople, setLikePeople] = useState<LikePerson[]>([]);
  const [likesLoading, setLikesLoading] = useState(false);
  const [likesOffset, setLikesOffset] = useState(0);
  const [likesHasMore, setLikesHasMore] = useState(false);
  const likesLoadingRef = useRef(false);
  const [mediaViewer, setMediaViewer] = useState<{
    postId: string;
    index: number;
    autoPlay?: boolean;
  } | null>(null);
  const [mediaViewerPostOverride, setMediaViewerPostOverride] =
    useState<PostItem | null>(null);
  const [activeVisibleVideoPostId, setActiveVisibleVideoPostId] = useState<
    string | null
  >(null);
  const [avatarViewer, setAvatarViewer] = useState<{
    uri: string;
    name: string;
  } | null>(null);

  const postLayoutsRef = useRef(
    new Map<string, { y: number; height: number }>(),
  );
  const profileScrollRef = useRef<ScrollView | null>(null);
  const profilePositionSaveTimerRef = useRef<ReturnType<
    typeof setTimeout
  > | null>(null);
  const pendingProfileRestoreOffsetRef = useRef<number | null>(null);
  const restoredProfilePositionsRef = useRef(new Set<string>());
  const postListTopRef = useRef(0);
  const viewTimersRef = useRef(
    new Map<string, ReturnType<typeof setTimeout>>(),
  );
  const viewedInSessionRef = useRef(new Set<string>());
  const scrollOffsetRef = useRef(0);
  const scrollViewportHeightRef = useRef(0);

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [messageLoading, setMessageLoading] = useState(false);

  const [peopleModal, setPeopleModal] = useState<
    "followers" | "following" | null
  >(null);
  const [people, setPeople] = useState<PersonItem[]>([]);
  const [peopleLoading, setPeopleLoading] = useState(false);

  const [moreVisible, setMoreVisible] = useState(false);
  const [inAppDialog, setInAppDialog] = useState<InAppDialogState>(null);
  const [profileActionSheet, setProfileActionSheet] =
    useState<ProfileActionSheetState>(null);
  const showInAppDialog = useCallback(
    (title: string, message?: string, buttons?: InAppDialogButton[]) => {
      setInAppDialog({
        title,
        message: message ?? "",
        buttons: buttons?.length ? buttons : [{ text: "OK" }],
      });
    },
    [],
  );
  const closeInAppDialog = useCallback(() => setInAppDialog(null), []);

  const currentUserId = session?.userId ?? null;
  const horizontalPadding = Math.max(18, Math.min(28, width * 0.06));

  useEffect(() => {
    const showEvent =
      Platform.OS === "ios" ? "keyboardWillShow" : "keyboardDidShow";
    const hideEvent =
      Platform.OS === "ios" ? "keyboardWillHide" : "keyboardDidHide";
    const showSubscription = Keyboard.addListener(showEvent, () =>
      setCommentKeyboardVisible(true),
    );
    const hideSubscription = Keyboard.addListener(hideEvent, () =>
      setCommentKeyboardVisible(false),
    );

    return () => {
      showSubscription.remove();
      hideSubscription.remove();
    };
  }, []);

  const focusCommentComposer = useCallback(() => {
    requestAnimationFrame(() => commentInputRef.current?.focus());
  }, []);

  useEffect(() => {
    if (!commentRecording) {
      setCommentRecordingSeconds(0);
      return;
    }
    const startedAt = commentRecordingStartedAtRef.current || Date.now();
    const timer = setInterval(() => {
      setCommentRecordingSeconds(
        Math.max(0, Math.floor((Date.now() - startedAt) / 1000)),
      );
    }, 500);
    return () => clearInterval(timer);
  }, [commentRecording]);

  useEffect(() => {
    if (commentModalPostId !== null) return;
    const liveStatus = commentRecorder.getStatus();
    const recordingAtClose =
      liveStatus && typeof liveStatus.isRecording === "boolean"
        ? liveStatus.isRecording
        : commentRecording;
    if (recordingAtClose && !commentRecorderActionInProgressRef.current) {
      commentRecorderActionInProgressRef.current = true;
      void commentRecorder
        .stop()
        .catch((error) =>
          console.warn(
            "[1Go Other Profile] Could not stop comment recording:",
            error,
          ),
        )
        .finally(() => {
          commentRecorderActionInProgressRef.current = false;
          commentRecordingStartedAtRef.current = null;
          setCommentRecording(false);
          setCommentRecordingSeconds(0);
        });
      void setAudioModeAsync({
        playsInSilentMode: true,
        allowsRecording: false,
      }).catch(() => undefined);
    }
    setCommentAttachmentDrafts([]);
    setCommentAttachmentBusy(false);
  }, [commentModalPostId, commentRecorder, commentRecording]);

  const commentImageAttachmentCount = commentAttachmentDrafts.filter(
    (item) => item.mediaType === "image",
  ).length;

  const pickCommentImages = useCallback(async () => {
    if (
      commentAttachmentBusy ||
      commentImageAttachmentCount >= MAX_COMMENT_IMAGES ||
      commentAttachmentDrafts.length >= MAX_COMMENT_ATTACHMENTS ||
      commentSubmitting
    )
      return;
    setCommentAttachmentBusy(true);
    try {
      const permission =
        await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!permission.granted) {
        Alert.alert(
          "Photo access needed",
          "Allow 1Go to access your photos so you can attach pictures to comments.",
        );
        return;
      }
      const remainingImages = MAX_COMMENT_IMAGES - commentImageAttachmentCount;
      const remainingSlots =
        MAX_COMMENT_ATTACHMENTS - commentAttachmentDrafts.length;
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ["images"],
        allowsMultipleSelection: true,
        selectionLimit: Math.max(1, Math.min(remainingImages, remainingSlots)),
        quality: 1,
      });
      if (result.canceled) return;
      const optimized = await Promise.all(
        result.assets
          .slice(0, Math.min(remainingImages, remainingSlots))
          .map(optimizeCommentImage),
      );
      setCommentAttachmentDrafts((current) =>
        [...current, ...optimized].slice(0, MAX_COMMENT_ATTACHMENTS),
      );
    } catch (error) {
      Alert.alert(
        "Could not add pictures",
        error instanceof Error ? error.message : "Please try again.",
      );
    } finally {
      setCommentAttachmentBusy(false);
    }
  }, [
    commentAttachmentBusy,
    commentAttachmentDrafts.length,
    commentImageAttachmentCount,
    commentSubmitting,
  ]);

  const toggleCommentVoiceRecording = useCallback(async () => {
    if (
      commentAttachmentBusy ||
      commentSubmitting ||
      commentRecorderActionInProgressRef.current
    )
      return;
    commentRecorderActionInProgressRef.current = true;
    try {
      const liveStatus = commentRecorder.getStatus();
      const isCurrentlyRecording =
        liveStatus && typeof liveStatus.isRecording === "boolean"
          ? liveStatus.isRecording
          : commentRecording;

      if (isCurrentlyRecording) {
        const durationMs = Math.max(
          0,
          commentRecordingStartedAtRef.current
            ? Date.now() - commentRecordingStartedAtRef.current
            : commentRecordingSeconds * 1000,
        );
        await commentRecorder.stop();
        const uri = commentRecorder.uri;
        await setAudioModeAsync({
          playsInSilentMode: true,
          allowsRecording: false,
        });
        commentRecordingStartedAtRef.current = null;
        setCommentRecording(false);
        setCommentRecordingSeconds(0);
        if (uri) {
          setCommentAttachmentDrafts((current) => {
            if (current.length >= MAX_COMMENT_ATTACHMENTS) {
              Alert.alert(
                "Attachment limit reached",
                "A comment can contain up to 8 pictures and voice notes in total.",
              );
              return current;
            }
            return [
              ...current,
              {
                uri,
                mimeType: "audio/mp4",
                mediaType: "audio",
                durationMs,
              },
            ];
          });
        } else {
          Alert.alert(
            "Recording unavailable",
            "1Go could not find the recorded voice note. Please record it again.",
          );
        }
        return;
      }

      if (commentAttachmentDrafts.length >= MAX_COMMENT_ATTACHMENTS) {
        Alert.alert(
          "Attachment limit reached",
          "A comment can contain up to 8 pictures and voice notes in total.",
        );
        return;
      }
      const permission = await AudioModule.requestRecordingPermissionsAsync();
      if (!permission.granted) {
        Alert.alert(
          "Microphone access needed",
          "Allow 1Go to use your microphone to record a voice note.",
        );
        return;
      }
      await setAudioModeAsync({
        playsInSilentMode: true,
        allowsRecording: true,
      });
      const statusBeforePrepare = commentRecorder.getStatus();
      if (!statusBeforePrepare?.canRecord) {
        try {
          await commentRecorder.prepareToRecordAsync();
        } catch (prepareError) {
          const statusAfterPrepareError = commentRecorder.getStatus();
          if (!statusAfterPrepareError?.canRecord) throw prepareError;
        }
      }
      commentRecorder.record();
      commentRecordingStartedAtRef.current = Date.now();
      setCommentRecordingSeconds(0);
      setCommentRecording(true);
    } catch (error) {
      console.error(
        "[1Go Other Profile] Comment voice recording failed:",
        error,
      );
      commentRecordingStartedAtRef.current = null;
      setCommentRecording(false);
      setCommentRecordingSeconds(0);
      Alert.alert(
        "Could not record voice note",
        error instanceof Error ? error.message : "Please try again.",
      );
      await setAudioModeAsync({
        playsInSilentMode: true,
        allowsRecording: false,
      }).catch(() => undefined);
    } finally {
      commentRecorderActionInProgressRef.current = false;
    }
  }, [
    commentAttachmentBusy,
    commentAttachmentDrafts.length,
    commentRecorder,
    commentRecording,
    commentRecordingSeconds,
    commentSubmitting,
  ]);

  const handleSaveCommentPreviewImage = useCallback(async () => {
    if (!commentPreviewMedia || savingCommentPreviewImage) return;
    setSavingCommentPreviewImage(true);
    try {
      // Load only the legacy entry point on demand; do not eagerly load the
      // package root native module when this profile route is registered.
      const MediaLibrary = await import("expo-media-library/legacy");
      const permission = await MediaLibrary.requestPermissionsAsync(true, [
        "photo",
      ]);
      if (!permission.granted) {
        Alert.alert(
          "Photo access needed",
          "Allow 1Go to save this image to your phone's photo gallery.",
        );
        return;
      }
      const extension = (commentPreviewMedia.mimeType ?? "image/jpeg")
        .toLowerCase()
        .includes("png")
        ? "png"
        : (commentPreviewMedia.mimeType ?? "").toLowerCase().includes("webp")
          ? "webp"
          : "jpg";
      const safeId =
        commentPreviewMedia.id.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 48) ||
        "image";
      const destination = new File(
        Paths.cache,
        `1go-comment-${safeId}-${Date.now()}.${extension}`,
      );
      const downloaded = await File.downloadFileAsync(
        commentPreviewMedia.url,
        destination,
      );
      await MediaLibrary.createAssetAsync(downloaded.uri);
      Alert.alert(
        "Image saved",
        "The image has been saved to your photo gallery.",
      );
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Please try again.";
      if (
        /native module|ExpoMediaLibrary|ExponentMediaLibrary/i.test(message)
      ) {
        Alert.alert(
          "App update required",
          "Your installed app runtime does not include the photo-library native module. The image preview remains available, but gallery saving requires a compatible Expo runtime.",
        );
      } else {
        Alert.alert("Could not download image", message);
      }
      console.error(
        "[1Go Other Profile] Comment image download failed:",
        error,
      );
    } finally {
      setSavingCommentPreviewImage(false);
    }
  }, [commentPreviewMedia, savingCommentPreviewImage]);

  const navigation = useNavigation();

  const handleBack = useCallback(() => {
    // Use a normal stack pop rather than replacing the route. Expo Router keeps
    // the previous screen mounted underneath this profile, so its exact scroll
    // offset and in-memory state are restored when this route is popped.
    if (navigation.canGoBack?.()) {
      navigation.goBack();
      return;
    }

    // Some app layouts place the profile route inside a nested stack. Walk up
    // the parent navigators and pop the first one that has a previous entry.
    let parent = navigation.getParent?.();
    while (parent) {
      if (parent.canGoBack?.()) {
        parent.goBack();
        return;
      }
      parent = parent.getParent?.();
    }

    // Also honour Expo Router's root history before using the safe fallback.
    if (router.canGoBack()) {
      router.back();
      return;
    }

    router.replace("/(app)/(tabs)/profile");
  }, [navigation]);

  useFocusEffect(
    useCallback(() => {
      if (Platform.OS !== "android") return undefined;

      const subscription = BackHandler.addEventListener(
        "hardwareBackPress",
        () => {
          handleBack();
          return true;
        },
      );

      return () => subscription.remove();
    }, [handleBack]),
  );

  const loadProfile = useCallback(
    async (showRefresh = false) => {
      if (!targetParam || !currentUserId) {
        setLoading(false);
        return;
      }

      const cacheRecordId = otherProfileCacheRecordId(targetParam);
      let hasCachedProfile = false;

      try {
        // Restore this previously viewed profile before making any network
        // request. The cache is scoped to the currently signed-in viewer.
        if (!isExpoGoRuntime()) {
          try {
            const cached = await getCachedRecord<OtherProfileOfflineSnapshot>(
              currentUserId,
              OTHER_PROFILE_OFFLINE_NAMESPACE,
              cacheRecordId,
            );
            if (cached?.data?.profileId && cached.data.profile?.id) {
              const snapshot = cached.data;
              hasCachedProfile = true;
              setProfile(snapshot.profile);
              setProfileId(snapshot.profileId);
              setAvatarUrl(snapshot.avatarUrl);
              setCoverUrl(snapshot.coverUrl);
              setFollowers(snapshot.followers);
              setFollowing(snapshot.following);
              setPostCount(snapshot.postCount);
              setIsFollowing(snapshot.isFollowing);
              const cachedPosts = snapshot.posts ?? [];
              setPosts(cachedPosts);
              // Keep the cached profile visible immediately. Resolve local media
              // copies and refresh expired signed URLs in the background.
              void getOfflineNetworkState()
                .then((network) =>
                  Promise.all(
                    cachedPosts.map((post) =>
                      hydrateOtherProfilePostFromLocalMedia(
                        currentUserId,
                        post,
                        network.isOnline,
                      ),
                    ),
                  ),
                )
                .then((hydratedPosts) => {
                  setPosts((current) =>
                    current === cachedPosts ? hydratedPosts : current,
                  );
                })
                .catch((mediaError) =>
                  console.warn(
                    "[1Go Offline] Other-profile media hydration deferred:",
                    mediaError,
                  ),
                );
              setRooms(snapshot.rooms ?? []);
              setOrganizations(snapshot.organizations ?? []);
              setInterests(snapshot.interests ?? []);
              setBlockedAccess(false);
              setLoading(false);
            }
          } catch (cacheError) {
            console.warn(
              "[1Go Offline] Other-profile cache read skipped:",
              cacheError,
            );
          }
        }

        const networkState = await getOfflineNetworkState();
        setIsOnline(networkState.isOnline);
        if (!networkState.isOnline) {
          showConnectivityNotice(false);
          if (!hasCachedProfile) {
            setProfile(null);
            setProfileId(null);
          }
          setLoading(false);
          setRefreshing(false);
          return;
        }

        if (showRefresh) setRefreshing(true);
        else if (!hasCachedProfile) setLoading(true);

        // Resolve only the profile ID first. Do not fetch the full profile until
        // the reciprocal block check has confirmed that this profile is visible.
        let profileLookupResult = await supabase
          .from("profiles")
          .select("id, username")
          .eq("id", targetParam)
          .maybeSingle();

        if (!profileLookupResult.data && !profileLookupResult.error) {
          profileLookupResult = await supabase
            .from("profiles")
            .select("id, username")
            .eq("username", targetParam.replace(/^@+/, ""))
            .maybeSingle();
        }

        if (profileLookupResult.error) throw profileLookupResult.error;

        const targetLookup = profileLookupResult.data as ProfileRecord | null;
        if (!targetLookup?.id) {
          setProfile(null);
          setProfileId(null);
          setBlockedAccess(false);
          if (!isExpoGoRuntime()) {
            await removeCachedRecord(
              currentUserId,
              OTHER_PROFILE_OFFLINE_NAMESPACE,
              cacheRecordId,
            ).catch(() => undefined);
          }
          return;
        }

        const targetId = String(targetLookup.id);
        if (targetId === currentUserId) {
          router.replace("/(app)/(tabs)/profile");
          return;
        }

        const [blockRowsResult, blockCheckResult] = await Promise.all([
          supabase
            .from("user_blocks")
            .select("blocker_id, blocked_id")
            .or(
              `blocker_id.eq.${currentUserId},blocked_id.eq.${currentUserId}`,
            ),
          (supabase as any).rpc("is_user_blocked", {
            p_other_user_id: targetId,
          }),
        ]);
        if (blockRowsResult.error) throw blockRowsResult.error;
        if (blockCheckResult.error) {
          if (blockCheckResult.error.code === "PGRST202") {
            throw new Error(
              "The profile safety check is missing from your Supabase database. Apply the 20261116_profile_feed_issue_fixes.sql migration, then refresh the app.",
            );
          }
          throw blockCheckResult.error;
        }

        const blockRows = blockRowsResult.data ?? [];
        const blockedIds = new Set<string>();
        blockRows.forEach((row: any) => {
          const blockerId = String(row.blocker_id ?? "");
          const blockedId = String(row.blocked_id ?? "");
          if (blockerId === currentUserId && blockedId)
            blockedIds.add(blockedId);
          if (blockedId === currentUserId && blockerId)
            blockedIds.add(blockerId);
        });
        blockedUserIdsRef.current = blockedIds;
        const viewerBlockedTarget = blockRows.some(
          (row: any) =>
            String(row.blocker_id) === currentUserId &&
            String(row.blocked_id) === targetId,
        );
        setBlockedByMe(viewerBlockedTarget);

        if (Boolean(blockCheckResult.data) || blockedIds.has(targetId)) {
          setBlockedAccess(true);
          setProfile(null);
          setProfileId(targetId);
          setPosts([]);
          setRooms([]);
          setOrganizations([]);
          if (!isExpoGoRuntime()) {
            await removeCachedRecord(
              currentUserId,
              OTHER_PROFILE_OFFLINE_NAMESPACE,
              cacheRecordId,
            ).catch(() => undefined);
          }
          return;
        }
        setBlockedAccess(false);
        setCanMessageProfile(false);
        setMessageRestrictedByMe(false);

        // Message-only restrictions are separate from blocking. The server
        // decides whether the viewer can send a DM; public profile/follow/post
        // access remains unchanged.
        const [messagePermissionResult, myRestrictionResult] =
          await Promise.all([
            (supabase as any).rpc("can_open_private_message_action", {
              p_recipient_id: targetId,
            }),
            (supabase as any)
              .from("private_message_restrictions")
              .select("restricted_user_id")
              .eq("restrictor_id", currentUserId)
              .eq("restricted_user_id", targetId)
              .maybeSingle(),
          ]);
        if (messagePermissionResult.error) {
          console.warn(
            "[1Go Other Profile] Message permission check failed:",
            messagePermissionResult.error,
          );
          setCanMessageProfile(false);
        } else {
          setCanMessageProfile(messagePermissionResult.data === true);
        }
        if (myRestrictionResult.error) {
          console.warn(
            "[1Go Other Profile] Own message restriction lookup failed:",
            myRestrictionResult.error,
          );
          setMessageRestrictedByMe(false);
        } else {
          setMessageRestrictedByMe(Boolean(myRestrictionResult.data));
        }

        const { data: targetProfile, error: targetProfileError } =
          await supabase
            .from("profiles")
            .select("*")
            .eq("id", targetId)
            .maybeSingle();
        if (targetProfileError) throw targetProfileError;
        if (!targetProfile?.id) {
          setProfile(null);
          setProfileId(null);
          return;
        }

        const targetProfileRecord = targetProfile as ProfileRecord;
        setProfile(targetProfileRecord);
        setProfileId(targetId);

        const rawAvatar = profileAvatarValue(targetProfileRecord);
        const rawCover = firstString(targetProfileRecord, [
          "cover_image_url",
          "cover_url",
          "cover_photo_url",
        ]);

        const [resolvedAvatar, resolvedCover] = await Promise.all([
          resolvePrivateUrl(PROFILE_BUCKET, rawAvatar || null),
          resolvePrivateUrl(PROFILE_BUCKET, rawCover || null),
        ]);

        setAvatarUrl(resolvedAvatar);
        setCoverUrl(resolvedCover);

        const [
          followerCountResult,
          followingCountResult,
          followStateResult,
          postsResult,
          roomMembershipResult,
          interestsResult,
          organizationResult,
          hiddenPostsResult,
        ] = await Promise.all([
          supabase
            .from("user_follows")
            .select("follower_id", { count: "exact", head: true })
            .eq("followed_user_id", targetId),

          supabase
            .from("user_follows")
            .select("followed_user_id", { count: "exact", head: true })
            .eq("follower_id", targetId),

          supabase
            .from("user_follows")
            .select("follower_id")
            .eq("follower_id", currentUserId)
            .eq("followed_user_id", targetId)
            .maybeSingle(),

          supabase
            .from("posts")
            .select(
              "id, author_user_id, body, created_at, updated_at, visibility, room_id, topic_id",
              { count: "exact" },
            )
            .eq("author_user_id", targetId)
            .eq("visibility", "public")
            .order("created_at", { ascending: false })
            .limit(60),

          (supabase as any).rpc("get_common_rooms_for_profile", {
            p_target_user_id: targetId,
          }),

          supabase.from("user_interests").select("*").eq("user_id", targetId),

          supabase
            .from("organizations")
            .select("*")
            .eq("owner_id", targetId)
            .eq("status", "active")
            .order("created_at", { ascending: false }),

          supabase
            .from("post_hides")
            .select("post_id")
            .eq("user_id", currentUserId),
        ]);

        if (followerCountResult.error) throw followerCountResult.error;
        if (followingCountResult.error) throw followingCountResult.error;
        if (
          followStateResult.error &&
          followStateResult.error.code !== "PGRST116"
        ) {
          throw followStateResult.error;
        }
        if (postsResult.error) throw postsResult.error;
        if (roomMembershipResult.error) throw roomMembershipResult.error;
        if (organizationResult.error) throw organizationResult.error;
        if (hiddenPostsResult.error) throw hiddenPostsResult.error;

        setFollowers(followerCountResult.count ?? 0);
        setFollowing(followingCountResult.count ?? 0);
        setPostCount(postsResult.count ?? postsResult.data?.length ?? 0);
        setIsFollowing(Boolean(followStateResult.data));

        const interestValues = (interestsResult.data ?? [])
          .map((item: ProfileRecord) => interestName(item))
          .filter(Boolean);

        setInterests([...new Set(interestValues)]);

        const hiddenPostIds = new Set(
          (hiddenPostsResult.data ?? []).map((row: any) => String(row.post_id)),
        );
        const postRows = (postsResult.data ?? []).filter(
          (item: any) => !hiddenPostIds.has(String(item.id)),
        );
        const postIds = postRows.map((item: any) => String(item.id));

        // Follow the same post_reshares relationship used by For You. If the
        // optional migration is absent, ordinary posts continue to load.
        const postResharesResult = postIds.length
          ? await (supabase as any)
              .from("post_reshares")
              .select("post_id, original_post_id")
              .in("post_id", postIds)
          : { data: [], error: null };
        if (postResharesResult.error) {
          console.warn(
            "[1Go Other Profile] Original-post reshares unavailable:",
            postResharesResult.error.message,
          );
        }
        const postReshareRows = postResharesResult.error
          ? []
          : (postResharesResult.data ?? []);
        const originalPostIds = [
          ...new Set(
            postReshareRows
              .map((row: any) => String(row.original_post_id ?? ""))
              .filter(Boolean),
          ),
        ];
        const originalPostsResult = originalPostIds.length
          ? await supabase
              .from("posts")
              .select(
                "id, author_user_id, author_organization_id, body, created_at, updated_at, visibility, room_id, topic_id",
              )
              .in("id", originalPostIds)
              .eq("visibility", "public")
          : { data: [], error: null };
        if (originalPostsResult.error) {
          console.warn(
            "[1Go Other Profile] Original posts could not be loaded:",
            originalPostsResult.error.message,
          );
        }
        const originalPostRows = originalPostsResult.error
          ? []
          : (originalPostsResult.data ?? []);
        const originalPostRowMap = new Map<string, any>(
          originalPostRows.map((row: any) => [String(row.id), row]),
        );
        const reshareByPostId = new Map<string, string>(
          postReshareRows.map((row: any) => [
            String(row.post_id),
            String(row.original_post_id),
          ]),
        );
        const allRelatedPostRows = [...postRows, ...originalPostRows];
        const allRelatedPostIds = [
          ...new Set(allRelatedPostRows.map((row: any) => String(row.id))),
        ];
        const postRoomIds = [
          ...new Set(
            allRelatedPostRows
              .map((item: any) => (item.room_id ? String(item.room_id) : ""))
              .filter(Boolean),
          ),
        ];
        const originalAuthorUserIds = [
          ...new Set(
            originalPostRows
              .map((row: any) => String(row.author_user_id ?? ""))
              .filter(Boolean),
          ),
        ];
        const originalAuthorOrganizationIds = [
          ...new Set(
            originalPostRows
              .map((row: any) => String(row.author_organization_id ?? ""))
              .filter(Boolean),
          ),
        ];
        const [
          originalProfilesResult,
          originalOrganizationsResult,
          originalTopicsResult,
          tagSummariesResult,
        ] = await Promise.all([
          originalAuthorUserIds.length
            ? (supabase as any)
                .from("profiles")
                .select(
                  "id, display_name, username, profile_photo_url, status, allow_video_downloads",
                )
                .in("id", originalAuthorUserIds)
            : Promise.resolve({ data: [], error: null }),
          originalAuthorOrganizationIds.length
            ? (supabase as any)
                .from("organizations")
                .select(
                  "id, name, username, logo_url, is_verified, status, allow_video_downloads",
                )
                .in("id", originalAuthorOrganizationIds)
            : Promise.resolve({ data: [], error: null }),
          (() => {
            const topicIds = [
              ...new Set(
                originalPostRows
                  .map((row: any) => String(row.topic_id ?? ""))
                  .filter(Boolean),
              ),
            ];
            return topicIds.length
              ? supabase.from("interests").select("id, name").in("id", topicIds)
              : Promise.resolve({ data: [], error: null });
          })(),
          (supabase as any).rpc("get_post_tag_summaries", {
            p_post_ids: allRelatedPostIds,
          }),
        ]);
        if (originalProfilesResult.error) {
          console.warn(
            "[1Go Other Profile] Original post authors unavailable:",
            originalProfilesResult.error.message,
          );
        }
        if (originalOrganizationsResult.error) {
          console.warn(
            "[1Go Other Profile] Original organizations unavailable:",
            originalOrganizationsResult.error.message,
          );
        }
        if (originalTopicsResult.error) {
          console.warn(
            "[1Go Other Profile] Original post topics unavailable:",
            originalTopicsResult.error.message,
          );
        }
        if (tagSummariesResult.error) {
          console.warn(
            "[1Go Other Profile] Post tags unavailable:",
            tagSummariesResult.error.message,
          );
        }
        const originalProfileMap = new Map<string, any>(
          (originalProfilesResult.data ?? []).map((row: any) => [
            String(row.id),
            row,
          ]),
        );
        const originalOrganizationMap = new Map<string, any>(
          (originalOrganizationsResult.data ?? []).map((row: any) => [
            String(row.id),
            row,
          ]),
        );
        const originalTopicNameMap = new Map<string, string>(
          (originalTopicsResult.data ?? []).map((row: any) => [
            String(row.id),
            String(row.name ?? ""),
          ]),
        );
        const taggedPeopleMap = new Map<string, TaggedPostPerson[]>();
        (tagSummariesResult.error
          ? []
          : (tagSummariesResult.data ?? [])
        ).forEach((row: any) => {
          taggedPeopleMap.set(
            String(row.post_id),
            parseTaggedPeople(row.tagged_people),
          );
        });
        const postRoomStatusById = new Map<string, RoomItem["status"]>();
        const viewerMemberRoomIds = new Set<string>();
        let postRoomRows: any[] = [];

        let commentRows: any[] = [];
        let mediaRows: any[] = [];
        let shareRows: any[] = [];
        let reactionSummaryRows: any[] = [];
        let myPostReactionRows: any[] = [];
        let savedPostIds = new Set<string>();
        let viewCountMap = new Map<string, number>();

        if (postIds.length) {
          const [
            reactionSummaryResult,
            myPostReactionsResult,
            commentResult,
            mediaResult,
            shareResult,
            postRoomsResult,
            postRoomMembershipResult,
            savedPostsResult,
            viewCountsResult,
          ] = await Promise.all([
            (supabase as any).rpc("get_post_reaction_summaries_v2", {
              p_post_ids: postIds,
            }),
            (supabase as any)
              .from("post_reactions")
              .select("post_id, reaction_type")
              .eq("user_id", currentUserId)
              .in("post_id", postIds),
            supabase.from("comments").select("post_id").in("post_id", postIds),
            supabase
              .from("post_media")
              .select(
                "id, post_id, media_url, media_type, sort_order, duration_ms",
              )
              .in("post_id", allRelatedPostIds)
              .order("sort_order", { ascending: true }),
            supabase
              .from("post_shares")
              .select("post_id, user_id")
              .in("post_id", postIds),
            postRoomIds.length
              ? supabase
                  .from("rooms")
                  .select(
                    "id, name, description, image_url, status, visibility, start_time, expires_at, current_participants",
                  )
                  .in("id", postRoomIds)
              : Promise.resolve({ data: [], error: null }),
            postRoomIds.length
              ? supabase
                  .from("room_members")
                  .select("room_id, status")
                  .eq("user_id", currentUserId)
                  .in("room_id", postRoomIds)
              : Promise.resolve({ data: [], error: null }),
            (supabase as any)
              .from("saved_posts")
              .select("post_id")
              .eq("user_id", currentUserId)
              .in("post_id", postIds),
            (supabase as any).rpc("get_post_view_counts", {
              p_post_ids: postIds,
            }),
          ]);

          if (postRoomsResult.error) {
            console.error(
              "[1Go Other Profile] Post room status load failed:",
              postRoomsResult.error,
            );
          } else {
            postRoomRows = postRoomsResult.data ?? [];
            (postRoomsResult.data ?? []).forEach((room: ProfileRecord) => {
              postRoomStatusById.set(String(room.id), roomStatus(room));
            });
          }

          if (postRoomMembershipResult.error) {
            console.error(
              "[1Go Other Profile] Post room membership load failed:",
              postRoomMembershipResult.error,
            );
          } else {
            (postRoomMembershipResult.data ?? []).forEach((membership: any) => {
              if (String(membership.status ?? "active") === "active") {
                viewerMemberRoomIds.add(String(membership.room_id));
              }
            });
          }

          if (reactionSummaryResult.error) {
            console.warn(
              "[1Go Other Profile] V2 reaction summaries unavailable; trying legacy summary:",
              reactionSummaryResult.error.message,
            );
            const legacyReactionSummary = await (supabase as any).rpc(
              "get_post_reaction_summaries",
              { p_post_ids: postIds },
            );
            if (legacyReactionSummary.error) {
              console.warn(
                "[1Go Other Profile] Legacy reaction summaries unavailable:",
                legacyReactionSummary.error.message,
              );
            } else {
              reactionSummaryRows = legacyReactionSummary.data ?? [];
            }
          } else reactionSummaryRows = reactionSummaryResult.data ?? [];
          if (myPostReactionsResult.error) {
            console.warn(
              "[1Go Other Profile] Viewer reaction lookup unavailable:",
              myPostReactionsResult.error.message,
            );
          } else myPostReactionRows = myPostReactionsResult.data ?? [];
          if (commentResult.error)
            console.error(
              "[1Go Other Profile] Comments count load failed:",
              commentResult.error,
            );
          else commentRows = commentResult.data ?? [];
          if (mediaResult.error)
            console.error(
              "[1Go Other Profile] Media load failed:",
              mediaResult.error,
            );
          else mediaRows = mediaResult.data ?? [];
          if (shareResult.error)
            console.error(
              "[1Go Other Profile] Shares load failed:",
              shareResult.error,
            );
          else shareRows = shareResult.data ?? [];
          if (savedPostsResult.error)
            console.warn(
              "[1Go Other Profile] Saved-post state unavailable:",
              savedPostsResult.error.message,
            );
          else
            savedPostIds = new Set(
              (savedPostsResult.data ?? []).map((row: any) =>
                String(row.post_id),
              ),
            );
          if (viewCountsResult.error)
            console.warn(
              "[1Go Other Profile] View counts unavailable:",
              viewCountsResult.error.message,
            );
          else
            viewCountMap = new Map(
              (viewCountsResult.data ?? []).map((row: any) => [
                String(row.post_id),
                Number(row.view_count ?? 0),
              ]),
            );
        }

        const reactionCountsByPost = new Map<string, ReactionCounts>();
        const myReactionByPost = new Map<string, ReactionType>();
        reactionSummaryRows.forEach((row: any) => {
          const id = String(row.post_id);
          const counts = parseReactionCounts(row.reaction_counts);
          if (!row.reaction_counts) {
            const legacyLikes = Number(row.like_count ?? row.likes ?? 0);
            if (legacyLikes > 0) counts.like = legacyLikes;
          }
          reactionCountsByPost.set(id, counts);
          const myType =
            asReactionType(row.my_reaction) ??
            (isTrueFlag(row.liked_by_me) ? "like" : null);
          if (myType) myReactionByPost.set(id, myType);
        });
        myPostReactionRows.forEach((row: any) => {
          const id = String(row.post_id);
          if (myReactionByPost.has(id)) return;
          const type = asReactionType(row.reaction_type);
          if (type) myReactionByPost.set(id, type);
        });
        const mediaByPost = new Map<string, any[]>();
        mediaRows.forEach((media) => {
          const postId = String(media.post_id);
          const existing = mediaByPost.get(postId) ?? [];
          existing.push(media);
          mediaByPost.set(postId, existing);
        });

        const postRoomPeopleCounts = await loadRoomPeopleCounts(postRoomIds);
        const postRoomRowsById = new Map<string, any>(
          postRoomRows.map((room: any) => [String(room.id), room]),
        );
        const postTopicIds = [
          ...new Set(
            allRelatedPostRows
              .map((row: any) => String(row.topic_id ?? ""))
              .filter(Boolean),
          ),
        ];
        const parentTopicRowsResult = postTopicIds.length
          ? await supabase
              .from("interests")
              .select("id, name")
              .in("id", postTopicIds)
          : { data: [], error: null };
        if (parentTopicRowsResult.error) {
          console.warn(
            "[1Go Other Profile] Post topics unavailable:",
            parentTopicRowsResult.error.message,
          );
        }
        const postTopicNameMap = new Map<string, string>(
          (parentTopicRowsResult.data ?? []).map((row: any) => [
            String(row.id),
            String(row.name ?? ""),
          ]),
        );
        const buildAttachedRoom = async (roomId: string | null) => {
          if (!roomId) return null;
          const rawRoom = postRoomRowsById.get(roomId);
          if (!rawRoom) return null;
          const imagePath = getRoomImageValue(rawRoom);
          const imageUrl = imagePath
            ? await resolvePrivateUrl(ROOM_BUCKET, imagePath)
            : null;
          const count = postRoomPeopleCounts.get(roomId);
          return {
            id: roomId,
            name: firstString(rawRoom, ["name"], "Room"),
            description: firstString(rawRoom, ["description"]) || null,
            imageUrl,
            people: count ?? Number(rawRoom.current_participants ?? 0),
            status: roomStatus(rawRoom),
            visibility: String(rawRoom.visibility ?? "public"),
            isMember: viewerMemberRoomIds.has(roomId),
          } satisfies RoomItem;
        };

        const buildOriginalPost = async (
          originalPostId: string | undefined,
        ): Promise<EmbeddedOriginalPost | null> => {
          if (!originalPostId) return null;
          const row = originalPostRowMap.get(originalPostId);
          if (!row || String(row.visibility ?? "public") !== "public")
            return null;
          const authorUserId = String(row.author_user_id ?? "");
          if (authorUserId && blockedUserIdsRef.current.has(authorUserId))
            return null;
          const authorOrganizationId = String(row.author_organization_id ?? "");
          const organization = authorOrganizationId
            ? originalOrganizationMap.get(authorOrganizationId)
            : null;
          const authorProfile = authorUserId
            ? originalProfileMap.get(authorUserId)
            : null;
          if (!organization && !authorProfile) return null;
          const authorType: EmbeddedOriginalPost["authorType"] =
            authorOrganizationId ? "organization" : "person";
          const authorId = authorOrganizationId || authorUserId;
          const name = organization
            ? firstString(organization, ["name"], "Organization")
            : firstString(
                authorProfile,
                ["display_name", "username"],
                "1Go User",
              );
          const usernameValue = organization
            ? firstString(organization, ["username"])
            : firstString(authorProfile, ["username"]);
          const avatarPath = organization
            ? firstString(organization, ["logo_url"])
            : profileAvatarValue(authorProfile);
          const originalAvatarUrl = avatarPath
            ? await resolvePrivateUrl(PROFILE_BUCKET, avatarPath)
            : null;
          const originalMediaRows = mediaByPost.get(originalPostId) ?? [];
          const originalMedia = await Promise.all(
            originalMediaRows.map(async (media: any, index: number) => ({
              id: String(media.id ?? `${originalPostId}-media-${index}`),
              url:
                (await resolvePrivateUrl(
                  PROFILE_BUCKET,
                  media.media_url ? String(media.media_url) : null,
                )) ?? "",
              path: media.media_url ? String(media.media_url) : null,
              mediaType: media.media_type ? String(media.media_type) : null,
              sortOrder: Number(media.sort_order ?? index),
              durationMs:
                media.duration_ms == null ? null : Number(media.duration_ms),
            })),
          );
          const createdAt = String(row.created_at ?? new Date().toISOString());
          const originalRoom = await buildAttachedRoom(
            row.room_id ? String(row.room_id) : null,
          );
          return {
            id: originalPostId,
            authorType,
            authorId,
            name,
            username: normalizeUsername(usernameValue) || null,
            avatarUrl: originalAvatarUrl,
            verified:
              authorType === "organization"
                ? Boolean(organization?.is_verified)
                : false,
            allowVideoDownloads:
              authorType === "organization"
                ? organization?.allow_video_downloads !== false
                : authorProfile?.allow_video_downloads !== false,
            time: formatRelativeTime(createdAt),
            createdAt,
            updatedAt: row.updated_at ? String(row.updated_at) : null,
            text: safeText(row.body),
            mediaItems: originalMedia.filter((item) => Boolean(item.url)),
            taggedPeople: taggedPeopleMap.get(originalPostId) ?? [],
            room: originalRoom,
            topicName: row.topic_id
              ? (postTopicNameMap.get(String(row.topic_id)) ??
                originalTopicNameMap.get(String(row.topic_id)) ??
                null)
              : null,
          };
        };

        const postItems: PostItem[] = await Promise.all(
          postRows.map(async (post: any) => {
            const postMediaRows = mediaByPost.get(String(post.id)) ?? [];
            const mediaItems = await Promise.all(
              postMediaRows.map(async (media, index) => ({
                id: String(media.id ?? `${post.id}-media-${index}`),
                url:
                  (await resolvePrivateUrl(
                    PROFILE_BUCKET,
                    media.media_url ? String(media.media_url) : null,
                  )) ?? "",
                path: media.media_url ? String(media.media_url) : null,
                mediaType: media.media_type ? String(media.media_type) : null,
                sortOrder: Number(media.sort_order ?? index),
                durationMs:
                  media.duration_ms == null ? null : Number(media.duration_ms),
              })),
            );
            const usableMediaItems = mediaItems.filter((item) =>
              Boolean(item.url),
            );
            const primaryMedia = usableMediaItems[0] ?? null;
            const reactionCounts =
              reactionCountsByPost.get(String(post.id)) ??
              emptyReactionCounts();
            const myReaction = myReactionByPost.get(String(post.id)) ?? null;

            const postId = String(post.id);
            const createdAt = String(post.created_at);
            const postRoom = await buildAttachedRoom(
              post.room_id ? String(post.room_id) : null,
            );
            const originalPost = await buildOriginalPost(
              reshareByPostId.get(postId),
            );
            const topicId = post.topic_id ? String(post.topic_id) : null;
            const taggedPeople = taggedPeopleMap.get(postId) ?? [];
            return {
              id: postId,
              body: safeText(post.body),
              authorId: targetId,
              authorType: "person" as const,
              authorName: displayName(targetProfileRecord),
              authorUsername:
                normalizeUsername(username(targetProfileRecord)) || null,
              authorAvatarUrl: resolvedAvatar,
              verified: false,
              allowVideoDownloads:
                targetProfileRecord.allow_video_downloads !== false,
              updatedAt: post.updated_at ? String(post.updated_at) : null,
              time: formatRelativeTime(createdAt),
              taggedPeople,
              topicName: topicId
                ? (postTopicNameMap.get(topicId) ?? null)
                : null,
              room: postRoom,
              originalPost,
              roomId: post.room_id ? String(post.room_id) : null,
              roomIsMember: post.room_id
                ? viewerMemberRoomIds.has(String(post.room_id))
                : false,
              roomStatus: post.room_id
                ? (postRoomStatusById.get(String(post.room_id)) ?? null)
                : null,
              topicId,
              visibility: String(post.visibility || "public"),
              createdAt,
              mediaUrl: primaryMedia?.url ?? null,
              mediaPath: primaryMedia?.path ?? null,
              mediaType: primaryMedia?.mediaType ?? null,
              mediaItems: usableMediaItems,
              viewCount: viewCountMap.get(postId) ?? 0,
              savedByMe: savedPostIds.has(postId),
              likes: totalReactionCount(reactionCounts),
              comments: commentRows.filter(
                (comment) => String(comment.post_id) === postId,
              ).length,
              shares: shareRows.filter(
                (share) => String(share.post_id) === postId,
              ).length,
              isReshared:
                Boolean(originalPost) ||
                shareRows.some(
                  (share) =>
                    String(share.post_id) === postId &&
                    String(share.user_id) === String(post.author_user_id),
                ),
              likedByMe: myReaction !== null,
              reactionCounts,
              myReaction,
            };
          }),
        );

        setPosts(postItems);

        const organizationsList: OrganizationItem[] = await Promise.all(
          ((organizationResult.data ?? []) as ProfileRecord[]).map(
            async (organization) => ({
              id: String(organization.id),
              name: firstString(organization, ["name"], "Organization"),
              username: firstString(organization, ["username"]) || null,
              description: firstString(organization, ["description"]) || null,
              logoUrl: await resolvePrivateUrl(
                PROFILE_BUCKET,
                firstString(organization, ["logo_url"]) || null,
              ),
              city: firstString(organization, ["city"]) || null,
              websiteUrl: firstString(organization, ["website_url"]) || null,
              verified: firstBoolean(organization, ["is_verified"]),
            }),
          ),
        );
        setOrganizations(organizationsList);

        let roomItemsForOfflineCache: RoomItem[] = [];
        const roomRows = (roomMembershipResult.data ?? []) as ProfileRecord[];
        const targetRoomIds = roomRows
          .map((room: any) => String(room.id ?? ""))
          .filter(Boolean);

        if (targetRoomIds.length) {
          const eligibleRoomIds = roomRows
            .filter(isEligibleForDiscoverLive)
            .map((room) => String(room.id ?? ""))
            .filter(Boolean);

          // The RPC returns only rooms where both accounts are active members
          // and applies the profile owner's Everyone/Followers/Nobody choice.
          // Because the viewer is confirmed as a member server-side, every
          // returned card is an actual shared room, including invite-only rooms.
          const [discoverParticipantCounts, strictLiveRoomIds] =
            await Promise.all([
              getDiscoverRoomParticipantCounts(),
              getStrictLiveRoomIds(eligibleRoomIds),
            ]);

          const roomItems = await Promise.all(
            roomRows.map(async (room: ProfileRecord) => {
              const roomId = String(room.id);
              const rawCanonicalCount =
                room.current_participants ?? room.participants;
              const canonicalCount = Number(rawCanonicalCount);
              const participantCount = discoverParticipantCounts.has(roomId)
                ? discoverParticipantCounts.get(roomId)!
                : rawCanonicalCount !== null &&
                    rawCanonicalCount !== undefined &&
                    Number.isFinite(canonicalCount)
                  ? canonicalCount
                  : 0;
              return {
                id: roomId,
                name: firstString(room, ["name", "title", "room_name"], "Room"),
                description:
                  firstString(room, ["description", "summary"]) || null,
                imageUrl: await resolveRoomImage(
                  getRoomImageValue(room) || null,
                ),
                people: participantCount,
                status: discoverRoomStatus(room, strictLiveRoomIds),
                isMember: true,
              } satisfies RoomItem;
            }),
          );
          roomItemsForOfflineCache = roomItems;
          setRooms(roomItems);
        } else {
          roomItemsForOfflineCache = [];
          setRooms([]);
        }

        // Persist only after the reciprocal block check has passed and the
        // public profile content has been fully assembled.
        if (!isExpoGoRuntime()) {
          try {
            const onlineSnapshot: OtherProfileOfflineSnapshot = {
              profileId: targetId,
              profile: targetProfileRecord,
              avatarUrl: resolvedAvatar,
              coverUrl: resolvedCover,
              followers: followerCountResult.count ?? 0,
              following: followingCountResult.count ?? 0,
              postCount: postsResult.count ?? postsResult.data?.length ?? 0,
              isFollowing: Boolean(followStateResult.data),
              posts: postItems,
              rooms: roomItemsForOfflineCache,
              organizations: organizationsList,
              interests: [...new Set(interestValues)],
            };
            const offlineSnapshot = await buildOtherProfileOfflineSnapshot(
              currentUserId,
              onlineSnapshot,
            );
            await cacheRecord(
              currentUserId,
              OTHER_PROFILE_OFFLINE_NAMESPACE,
              cacheRecordId,
              offlineSnapshot,
              {
                serverUpdatedAt:
                  firstString(targetProfileRecord, ["updated_at"]) || null,
              },
            );
          } catch (cacheError) {
            console.warn(
              "[1Go Offline] Other-profile cache write skipped:",
              cacheError,
            );
          }
        }
      } catch (error) {
        // Keep the profile screen in place with its loading placeholders.
        // A transient lookup/network failure must not replace the route with
        // a misleading "Profile not found" screen or a blocking dialog.
        console.warn(
          "[1Go Other Profile] Profile details are still unavailable:",
          error,
        );
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [currentUserId, targetParam, showConnectivityNotice],
  );

  useFocusEffect(
    useCallback(() => {
      void loadProfile(false);
      return undefined;
    }, [loadProfile]),
  );

  useEffect(() => {
    if (!currentUserId || isExpoGoRuntime()) return undefined;
    let active = true;

    void getOfflineNetworkState()
      .then((state) => {
        if (!active) return;
        networkOnlineRef.current = state.isOnline;
        setIsOnline(state.isOnline);
        if (!state.isOnline) showConnectivityNotice(false);
      })
      .catch(() => undefined);

    const unsubscribe = subscribeToOfflineNetwork((state) => {
      setIsOnline(state.isOnline);
      const previous = networkOnlineRef.current;
      networkOnlineRef.current = state.isOnline;

      if (previous === null) {
        if (!state.isOnline) showConnectivityNotice(false);
        return;
      }
      if (previous === state.isOnline) return;

      showConnectivityNotice(state.isOnline);
      if (!state.isOnline) return;

      setMediaRetryVersion((value) => value + 1);
      void runOfflineSyncCycle(currentUserId)
        .catch((syncError) =>
          console.warn(
            "[1Go Offline] Other-profile sync cycle skipped:",
            syncError,
          ),
        )
        .finally(() => {
          // Refresh the profile data and signed URLs without closing the
          // currently visible post or media viewer.
          setMediaRetryVersion((value) => value + 1);
          void loadProfile(false);
          const activePostId = activeCommentPostIdRef.current;
          if (activePostId) {
            void loadPostCommentsRef.current?.(activePostId);
          }
          if (mediaViewerPostOverride) {
            void hydrateOtherProfilePostFromLocalMedia(
              currentUserId,
              mediaViewerPostOverride,
              true,
            )
              .then(setMediaViewerPostOverride)
              .catch((mediaError) =>
                console.warn(
                  "[1Go Offline] Open profile media refresh deferred:",
                  mediaError,
                ),
              );
          }
        });
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, [
    currentUserId,
    loadProfile,
    mediaViewerPostOverride,
    showConnectivityNotice,
  ]);

  // Restore the last position for this visitor/profile/tab after cached
  // profile content has been rendered.
  useEffect(() => {
    if (!currentUserId || isExpoGoRuntime() || !profileId || !profile) return;
    let cancelled = false;
    const screenKey = `other-profile:${profileId}:${activeTab}`;
    if (restoredProfilePositionsRef.current.has(screenKey)) return undefined;
    restoredProfilePositionsRef.current.add(screenKey);
    void getFeedPosition(currentUserId, screenKey)
      .then((savedPosition) => {
        if (cancelled || !savedPosition) return;
        pendingProfileRestoreOffsetRef.current = Math.max(
          0,
          savedPosition.offsetY,
        );
        requestAnimationFrame(() => {
          requestAnimationFrame(() => {
            if (cancelled) return;
            const offset = pendingProfileRestoreOffsetRef.current;
            if (offset === null) return;
            profileScrollRef.current?.scrollTo({ y: offset, animated: false });
            scrollOffsetRef.current = offset;
            pendingProfileRestoreOffsetRef.current = null;
          });
        });
      })
      .catch((error) => {
        console.warn(
          "[1Go Offline] Other-profile position restore skipped:",
          error,
        );
      });
    return () => {
      cancelled = true;
    };
  }, [activeTab, currentUserId, profile, profileId]);

  useEffect(() => {
    return () => {
      if (profilePositionSaveTimerRef.current) {
        clearTimeout(profilePositionSaveTimerRef.current);
        profilePositionSaveTimerRef.current = null;
      }
      if (currentUserId && profileId && !isExpoGoRuntime()) {
        void saveFeedPosition(
          currentUserId,
          `other-profile:${profileId}:${activeTab}`,
          { itemId: null, offsetY: Math.max(0, scrollOffsetRef.current) },
        ).catch((error) => {
          console.warn(
            "[1Go Offline] Other-profile position save skipped:",
            error,
          );
        });
      }
    };
  }, [activeTab, currentUserId, profileId]);

  const openAvatarViewer = useCallback(
    (uri: string | null | undefined, name: string) => {
      if (!uri) return;
      setAvatarViewer({ uri, name });
    },
    [],
  );

  const loadPeople = useCallback(
    async (kind: "followers" | "following") => {
      if (!profileId) return;

      setPeopleLoading(true);

      try {
        const column =
          kind === "followers" ? "followed_user_id" : "follower_id";

        const idColumn =
          kind === "followers" ? "follower_id" : "followed_user_id";

        const followRows: any[] = [];
        const pageSize = 500;
        let offset = 0;
        while (true) {
          const { data: pageRows, error: followError } = await supabase
            .from("user_follows")
            .select("follower_id, followed_user_id, created_at")
            .eq(column, profileId)
            .order("created_at", { ascending: false })
            .range(offset, offset + pageSize - 1);
          if (followError) throw followError;
          const page = pageRows ?? [];
          followRows.push(...page);
          if (page.length < pageSize) break;
          offset += pageSize;
        }

        const ids = followRows
          .map((row: any) => String(row[idColumn] ?? ""))
          .filter(
            (value: string) =>
              Boolean(value) && !blockedUserIdsRef.current.has(value),
          );

        if (!ids.length) {
          setPeople([]);
          return;
        }

        const profileRows: any[] = [];
        for (let start = 0; start < ids.length; start += 300) {
          const batchIds = ids.slice(start, start + 300);
          const { data: batch, error: profilesError } = await supabase
            .from("profiles")
            .select("id, display_name, username, profile_photo_url")
            .in("id", batchIds);
          if (profilesError) throw profilesError;
          profileRows.push(...(batch ?? []));
        }

        const byId = new Map(
          profileRows.map((row: any) => [String(row.id), row]),
        );

        const rows = await Promise.all(
          ids.map(async (id) => {
            const row = byId.get(id) as ProfileRecord | undefined;
            if (!row) return null;

            return {
              id,
              name: firstString(row, ["display_name", "username"], "1Go User"),
              username:
                firstString(row, ["username"]).replace(/^@+/, "") || null,
              avatarUrl: await resolvePrivateUrl(
                PROFILE_BUCKET,
                profileAvatarValue(row) || null,
              ),
            } satisfies PersonItem;
          }),
        );

        setPeople(rows.filter(Boolean) as PersonItem[]);
      } catch (error) {
        console.error("[1Go Other Profile] Failed to load people:", error);
        showInAppDialog(
          "Unable to load list",
          error instanceof Error ? error.message : "Please try again.",
        );
      } finally {
        setPeopleLoading(false);
      }
    },
    [profileId, showInAppDialog],
  );

  const openPeople = (kind: "followers" | "following") => {
    setPeopleModal(kind);
    setPeople([]);
    void loadPeople(kind);
  };

  const handleFollow = async () => {
    if (
      !currentUserId ||
      !profileId ||
      blockedAccess ||
      blockedUserIdsRef.current.has(profileId)
    )
      return;

    const next = !isFollowing;

    setIsFollowing(next);
    setFollowers((current) => Math.max(0, current + (next ? 1 : -1)));

    try {
      if (next) {
        const { error } = await supabase.from("user_follows").insert({
          follower_id: currentUserId,
          followed_user_id: profileId,
        });

        if (error && error.code !== "23505") throw error;
      } else {
        const { error } = await supabase
          .from("user_follows")
          .delete()
          .eq("follower_id", currentUserId)
          .eq("followed_user_id", profileId);

        if (error) throw error;
      }
    } catch (error) {
      setIsFollowing(!next);
      setFollowers((current) => Math.max(0, current + (next ? -1 : 1)));

      showInAppDialog(
        next ? "Unable to follow" : "Unable to unfollow",
        error instanceof Error ? error.message : "Please try again.",
      );
    }
  };

  const toggleMessageRestriction = useCallback(async () => {
    if (!currentUserId || !profileId || blockedAccess) return;
    const wasRestricted = messageRestrictedByMe;
    setMessageRestrictedByMe(!wasRestricted);
    try {
      if (wasRestricted) {
        const { error } = await (supabase as any)
          .from("private_message_restrictions")
          .delete()
          .eq("restrictor_id", currentUserId)
          .eq("restricted_user_id", profileId);
        if (error) throw error;
        showInAppDialog(
          "Messages allowed",
          "This person can send you private messages again. Your profile, follows and posts were never blocked.",
        );
      } else {
        const { error } = await (supabase as any)
          .from("private_message_restrictions")
          .insert({
            restrictor_id: currentUserId,
            restricted_user_id: profileId,
          });
        if (error && error.code !== "23505") throw error;
        showInAppDialog(
          "Messages restricted",
          "This person can no longer start or send private messages to you. They can still view your public profile and follow you.",
        );
      }
      setMoreVisible(false);
    } catch (error) {
      setMessageRestrictedByMe(wasRestricted);
      showInAppDialog(
        "Could not update message restriction",
        error instanceof Error ? error.message : "Please try again.",
      );
    }
  }, [
    blockedAccess,
    currentUserId,
    messageRestrictedByMe,
    profileId,
    showInAppDialog,
  ]);

  const handleMessage = async () => {
    if (
      !profileId ||
      !currentUserId ||
      messageLoading ||
      blockedAccess ||
      !canMessageProfile ||
      blockedUserIdsRef.current.has(profileId)
    )
      return;

    setMessageLoading(true);

    try {
      const { data, error } = await supabase.rpc("get_or_create_direct_chat", {
        target_user_id: profileId,
      });

      if (error) throw error;

      const chatId =
        typeof data === "string"
          ? data
          : data && typeof data.id === "string"
            ? data.id
            : null;

      if (!chatId) {
        throw new Error("No private conversation was returned.");
      }

      router.push({
        pathname: "/(app)/chat/[id]",
        params: { id: chatId },
      });
    } catch (error) {
      console.error("[1Go Other Profile] Failed to open message:", error);
      showInAppDialog(
        "Unable to open conversation",
        error instanceof Error ? error.message : "Please try again.",
      );
    } finally {
      setMessageLoading(false);
    }
  };

  const updatePost = useCallback(
    (postId: string, updater: (post: PostItem) => PostItem) => {
      setPosts((current) =>
        current.map((post) => (post.id === postId ? updater(post) : post)),
      );
    },
    [],
  );

  const togglePostLike = useCallback(
    async (post: PostItem, selectedType: ReactionType = "like") => {
      if (!currentUserId) return;
      const previousType = post.myReaction ?? (post.likedByMe ? "like" : null);
      const nextType =
        selectedType === "like" && previousType === "like"
          ? null
          : selectedType;
      try {
        if (nextType) {
          const { error } = await (supabase as any)
            .from("post_reactions")
            .upsert(
              {
                post_id: post.id,
                user_id: currentUserId,
                reaction_type: nextType,
              },
              { onConflict: "post_id,user_id" },
            );
          if (error) throw error;
        } else {
          const { error } = await supabase
            .from("post_reactions")
            .delete()
            .eq("post_id", post.id)
            .eq("user_id", currentUserId);
          if (error) throw error;
        }
        updatePost(post.id, (current) => {
          const counts = {
            ...(current.reactionCounts ?? emptyReactionCounts()),
          };
          if (previousType)
            counts[previousType] = Math.max(0, counts[previousType] - 1);
          if (nextType) counts[nextType] = (counts[nextType] ?? 0) + 1;
          return {
            ...current,
            reactionCounts: counts,
            likes: totalReactionCount(counts),
            likedByMe: nextType !== null,
            myReaction: nextType,
          };
        });
      } catch (error) {
        console.error("[1Go Other Profile] Reaction update failed:", error);
        showInAppDialog(
          "Could not update reaction",
          error instanceof Error ? error.message : "Please try again.",
        );
      }
    },
    [currentUserId, updatePost, showInAppDialog],
  );

  const isBlockedUser = useCallback(
    (userId: string) => blockedUserIdsRef.current.has(userId),
    [],
  );

  const isCommentLikerBlocked = useCallback(
    (userId: string) => blockedUserIdsRef.current.has(userId),
    [],
  );

  const openPersonProfile = useCallback(
    (userId: string) => {
      if (!userId || blockedUserIdsRef.current.has(userId)) return;
      if (userId === currentUserId) {
        router.push("/(app)/(tabs)/profile" as any);
        return;
      }
      router.push({
        pathname: "/(app)/profile/[id]",
        params: { id: userId },
      } as any);
    },
    [currentUserId],
  );

  const openProfileHashtag = useCallback((tag: string) => {
    const normalized = tag.trim().replace(/^#/, "");
    if (!normalized) return;
    router.push({
      pathname: "/(app)/discover",
      params: { hashtag: normalized },
    } as any);
  }, []);

  const toggleSavedPost = useCallback(
    async (post: PostItem) => {
      if (!currentUserId) return;
      try {
        if (post.savedByMe) {
          const { error } = await (supabase as any)
            .from("saved_posts")
            .delete()
            .eq("user_id", currentUserId)
            .eq("post_id", post.id);
          if (error) throw error;
          updatePost(post.id, (current) => ({ ...current, savedByMe: false }));
          return;
        }
        const { error } = await (supabase as any)
          .from("saved_posts")
          .upsert(
            { user_id: currentUserId, post_id: post.id },
            { onConflict: "user_id,post_id", ignoreDuplicates: true },
          );
        if (error) throw error;
        updatePost(post.id, (current) => ({ ...current, savedByMe: true }));
      } catch (error) {
        showInAppDialog(
          "Could not save post",
          error instanceof Error ? error.message : "Please try again.",
        );
      }
    },
    [currentUserId, updatePost, showInAppDialog],
  );

  const loadPostLikesPage = useCallback(
    async (postId: string, offset: number, reset = false) => {
      if (!currentUserId || likesLoadingRef.current) return;
      likesLoadingRef.current = true;
      setLikesLoading(true);
      try {
        const { data: rows, error } = await (supabase as any).rpc(
          "get_post_likers",
          { p_post_id: postId, p_offset: offset, p_limit: 25 },
        );
        if (error) throw error;
        const eligibleRows = (rows ?? []).filter(
          (row: any) => !blockedUserIdsRef.current.has(String(row.user_id)),
        );
        const peopleRows = await Promise.all(
          eligibleRows.map(async (row: any) => ({
            id: String(row.user_id),
            name: firstString(row, ["display_name", "username"], "1Go User"),
            username: firstString(row, ["username"]).replace(/^@+/, "") || null,
            avatarUrl: await resolvePrivateUrl(
              PROFILE_BUCKET,
              firstString(row, ["profile_photo_url"]) || null,
            ),
          })),
        );
        setLikePeople((current) => {
          const base = reset ? [] : current;
          const seen = new Set(base.map((person) => person.id));
          return [
            ...base,
            ...peopleRows.filter((person) => !seen.has(person.id)),
          ];
        });
        setLikesOffset(offset + (rows?.length ?? 0));
        setLikesHasMore((rows?.length ?? 0) === 25);
      } catch (error) {
        showInAppDialog(
          "Could not load likes",
          error instanceof Error ? error.message : "Please try again.",
        );
      } finally {
        likesLoadingRef.current = false;
        setLikesLoading(false);
      }
    },
    [currentUserId, showInAppDialog],
  );

  const openPostLikes = useCallback(
    (post: PostItem) => {
      setLikesModalPostId(post.id);
      setLikePeople([]);
      setLikesOffset(0);
      setLikesHasMore(post.likes > 0);
      void loadPostLikesPage(post.id, 0, true);
    },
    [loadPostLikesPage],
  );

  const sharePostMedia = useCallback(
    async (
      uri: string,
      mediaType: string | null,
      storagePath: string | null,
    ) => {
      try {
        const sourceUri = storagePath
          ? (await resolvePrivateUrl(PROFILE_BUCKET, storagePath)) || uri
          : uri;
        const isVideo = Boolean(mediaType?.toLowerCase().includes("video"));
        const label = isVideo ? "Video" : "Picture";
        await Share.share({
          message: `${label} shared from 1Go

${sourceUri}`,
          url: sourceUri,
          title: `Share ${label.toLowerCase()}`,
        });
      } catch (error) {
        showInAppDialog(
          "Could not share media",
          error instanceof Error ? error.message : "Please try again.",
        );
      }
    },
    [showInAppDialog],
  );

  const loadPostComments = useCallback(
    async (postId: string) => {
      if (!currentUserId) return;
      setCommentLoading(true);
      const cacheNamespace = `post_comments:${postId}`;
      let cachedComments: CommentItem[] = [];
      if (!isExpoGoRuntime()) {
        try {
          cachedComments = (
            await getCachedRecords<CommentItem>(
              currentUserId,
              cacheNamespace,
              250,
            )
          )
            .map((entry) => entry.data)
            .filter((item): item is CommentItem =>
              Boolean(item?.id && item.postId === postId),
            )
            .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
        } catch (cacheError) {
          console.warn(
            "[1Go Offline] Other-profile comment cache restore skipped:",
            cacheError,
          );
        }
      }

      let networkOnline = false;
      try {
        networkOnline = (await getOfflineNetworkState()).isOnline;
      } catch {
        networkOnline = false;
      }
      if (!networkOnline) {
        setPostComments(
          cachedComments.filter(
            (comment) => !blockedUserIdsRef.current.has(comment.authorId),
          ),
        );
        setCommentLoading(false);
        return;
      }

      try {
        const { data: commentRows, error: commentError } = await supabase
          .from("comments")
          .select(
            "id, post_id, author_id, body, parent_comment_id, created_at, updated_at",
          )
          .eq("post_id", postId)
          .order("created_at", { ascending: true });
        if (commentError) throw commentError;

        const rows = commentRows ?? [];
        const commentIds = rows
          .map((row: any) => String(row.id))
          .filter(Boolean);
        let reactionRows: any[] = [];
        if (commentIds.length) {
          const v2 = await (supabase as any).rpc(
            "get_comment_reaction_summaries_v2",
            {
              p_comment_ids: commentIds,
            },
          );
          if (v2.error) {
            console.warn(
              "[1Go Other Profile] V2 comment reactions unavailable; trying legacy summary:",
              v2.error.message,
            );
            const legacy = await (supabase as any).rpc(
              "get_comment_reaction_summaries",
              {
                p_comment_ids: commentIds,
              },
            );
            if (legacy.error)
              console.warn(
                "[1Go Other Profile] Legacy comment reactions unavailable:",
                legacy.error.message,
              );
            else reactionRows = legacy.data ?? [];
          } else reactionRows = v2.data ?? [];
        }

        const reactionCountsByComment = new Map<string, ReactionCounts>();
        const myReactionByComment = new Map<string, ReactionType>();
        reactionRows.forEach((summary: any) => {
          const id = String(summary.comment_id);
          const counts = parseReactionCounts(summary.reaction_counts);
          if (!summary.reaction_counts) {
            const legacyLikes = Number(summary.likes ?? 0);
            if (legacyLikes > 0) counts.like = legacyLikes;
          }
          reactionCountsByComment.set(id, counts);
          const type =
            asReactionType(summary.my_reaction) ??
            (isTrueFlag(summary.liked_by_me) ? "like" : null);
          if (type) myReactionByComment.set(id, type);
        });

        const { data: commentMediaRows, error: commentMediaError } =
          commentIds.length
            ? await (supabase as any)
                .from("comment_media")
                .select(
                  "id, comment_id, media_url, media_type, mime_type, duration_ms, sort_order",
                )
                .in("comment_id", commentIds)
                .order("sort_order", { ascending: true })
            : { data: [], error: null };
        if (commentMediaError) {
          console.warn(
            "[1Go Other Profile] Comment attachments unavailable:",
            commentMediaError.message,
          );
        }
        const mediaByComment = new Map<string, any[]>();
        (commentMediaError ? [] : (commentMediaRows ?? [])).forEach(
          (media: any) => {
            const id = String(media.comment_id);
            const list = mediaByComment.get(id) ?? [];
            list.push(media);
            mediaByComment.set(id, list);
          },
        );

        const authorIds = [
          ...new Set(
            rows
              .map((row: any) => row.author_id)
              .filter(
                (value: unknown): value is string =>
                  typeof value === "string" &&
                  !blockedUserIdsRef.current.has(value),
              ),
          ),
        ];
        let authorRows: ProfileRecord[] = [];
        if (authorIds.length) {
          const { data, error } = await supabase
            .from("profiles")
            .select("id, display_name, username, profile_photo_url")
            .in("id", authorIds);
          if (error) throw error;
          authorRows = (data ?? []) as ProfileRecord[];
        }
        const authorMap = new Map(
          authorRows.map((row) => [String(row.id), row]),
        );

        const prepared: CommentItem[] = await Promise.all(
          rows.map(async (row: any) => {
            const id = String(row.id);
            const author = authorMap.get(String(row.author_id));
            const reactionCounts =
              reactionCountsByComment.get(id) ?? emptyReactionCounts();
            const myReaction = myReactionByComment.get(id) ?? null;
            const mediaItems = await Promise.all(
              (mediaByComment.get(id) ?? []).map(
                async (media: any, index: number) => ({
                  id: String(media.id ?? `${id}-comment-media-${index}`),
                  url:
                    (await resolvePrivateUrl(
                      PROFILE_BUCKET,
                      String(media.media_url ?? "") || null,
                    )) ?? "",
                  path: String(media.media_url ?? "") || null,
                  mediaType: (String(media.media_type ?? "image")
                    .toLowerCase()
                    .includes("audio")
                    ? "audio"
                    : "image") as "image" | "audio",
                  mimeType: String(media.mime_type ?? "") || null,
                  durationMs:
                    media.duration_ms == null
                      ? null
                      : Number(media.duration_ms),
                  sortOrder: Number(media.sort_order ?? index),
                }),
              ),
            );
            return {
              id,
              postId: String(row.post_id),
              authorId: String(row.author_id),
              body: String(row.body ?? ""),
              createdAt: String(row.created_at ?? ""),
              updatedAt: row.updated_at ? String(row.updated_at) : null,
              isEdited: Boolean(
                row.updated_at &&
                row.created_at &&
                Date.parse(String(row.updated_at)) >
                  Date.parse(String(row.created_at)) + 1000,
              ),
              authorName: blockedUserIdsRef.current.has(String(row.author_id))
                ? "Unavailable user"
                : firstString(author, ["display_name", "username"], "1Go User"),
              authorUsername: blockedUserIdsRef.current.has(
                String(row.author_id),
              )
                ? null
                : firstString(author, ["username"]).replace(/^@+/, "") || null,
              avatarUrl: await resolvePrivateUrl(
                PROFILE_BUCKET,
                author ? profileAvatarValue(author) || null : null,
              ),
              parentCommentId: row.parent_comment_id
                ? String(row.parent_comment_id)
                : null,
              likes: totalReactionCount(reactionCounts),
              likedByMe: myReaction !== null,
              reactionCounts,
              myReaction,
              mediaItems: mediaItems.filter((media: CommentMediaItem) =>
                Boolean(media.url),
              ),
            } satisfies CommentItem;
          }),
        );
        let cachedCommentMediaCount = 0;
        let cachedCommentAvatarCount = 0;
        const offlinePrepared: CommentItem[] = await Promise.all(
          prepared.map(async (comment) => {
            if (isExpoGoRuntime()) return comment;

            let cachedAvatarUrl: string | null = null;
            if (comment.avatarUrl && cachedCommentAvatarCount < 24) {
              cachedCommentAvatarCount += 1;
              cachedAvatarUrl = await persistOtherProfileImage(
                currentUserId,
                otherProfileMediaKey("comment-avatar", comment.authorId),
                comment.avatarUrl,
              );
            }

            const cachedMediaItems = await Promise.all(
              (comment.mediaItems ?? []).map(async (media) => {
                const mediaKey = `other-profile:comment:${comment.id}:media:${media.id}`;
                try {
                  const existing = await getStoredMedia(
                    currentUserId,
                    mediaKey,
                  );
                  if (existing) return { ...media, url: existing.localUri };
                  if (!media.url || cachedCommentMediaCount >= 36) return media;
                  cachedCommentMediaCount += 1;
                  const stored = await persistMediaForOffline(currentUserId, {
                    mediaKey,
                    uri: media.url,
                    mimeType:
                      media.mimeType ||
                      (media.mediaType === "audio"
                        ? "audio/mp4"
                        : "image/jpeg"),
                    pinned: false,
                  });
                  return { ...media, url: stored.localUri };
                } catch (mediaCacheError) {
                  console.warn(
                    "[1Go Offline] Other-profile comment media cache skipped:",
                    mediaCacheError,
                  );
                  return media;
                }
              }),
            );

            return {
              ...comment,
              avatarUrl: cachedAvatarUrl || comment.avatarUrl,
              mediaItems: cachedMediaItems,
              deliveryStatus: comment.deliveryStatus || "sent",
              deliveryError: null,
            };
          }),
        );

        const serverCommentIds = new Set(
          offlinePrepared.map((item) => item.id),
        );
        const pendingLocalComments = cachedComments.filter(
          (comment) =>
            comment.deliveryStatus &&
            comment.deliveryStatus !== "sent" &&
            !serverCommentIds.has(comment.id) &&
            !blockedUserIdsRef.current.has(comment.authorId),
        );
        const visibleComments = [
          ...offlinePrepared,
          ...pendingLocalComments,
        ].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
        setPostComments(visibleComments);

        if (!isExpoGoRuntime()) {
          await Promise.all(
            offlinePrepared.map((comment) =>
              cacheRecord(currentUserId, cacheNamespace, comment.id, comment, {
                serverUpdatedAt: comment.createdAt,
                syncState:
                  comment.deliveryStatus === "sent" ? "synced" : "pending",
              }).catch((cacheError) =>
                console.warn(
                  "[1Go Offline] Other-profile comment cache write skipped:",
                  cacheError,
                ),
              ),
            ),
          );
        }
      } catch (error) {
        console.error("[1Go Other Profile] Comments load failed:", error);
        if (cachedComments.length) {
          setPostComments(
            cachedComments.filter(
              (comment) => !blockedUserIdsRef.current.has(comment.authorId),
            ),
          );
        } else {
          showInAppDialog(
            "Could not load comments",
            error instanceof Error ? error.message : "Please try again.",
          );
        }
      } finally {
        setCommentLoading(false);
      }
    },
    [currentUserId, showInAppDialog],
  );
  loadPostCommentsRef.current = loadPostComments;

  const openComments = useCallback(
    (postId: string) => {
      activeCommentPostIdRef.current = postId;
      setCommentModalPostId(postId);
      setCommentText("");
      setReplyTarget(null);
      setEditingCommentId(null);
      setCommentAttachmentDrafts([]);
      setPostComments([]);
      void loadPostComments(postId);
    },
    [loadPostComments],
  );

  const closeComments = useCallback(() => {
    Keyboard.dismiss();
    activeCommentPostIdRef.current = null;
    setCommentModalPostId(null);
    setCommentText("");
    setReplyTarget(null);
    setEditingCommentId(null);
    setCommentAttachmentDrafts([]);
    setCommentKeyboardVisible(false);
  }, []);

  const submitComment = useCallback(
    async (mediaDrafts: CommentMediaDraft[] = []): Promise<boolean> => {
      if (!currentUserId || !commentModalPostId || commentSubmitting)
        return false;
      const body = commentText.trim();
      if (!body && !mediaDrafts.length) return false;
      setCommentSubmitting(true);
      try {
        let networkOnline = false;
        try {
          networkOnline = (await getOfflineNetworkState()).isOnline;
        } catch {
          networkOnline = false;
        }

        if (editingCommentId) {
          if (!networkOnline) {
            showInAppDialog(
              "Internet connection required",
              "You need to be online to edit an existing comment.",
            );
            return false;
          }
          const { error } = await supabase
            .from("comments")
            .update({ body, updated_at: new Date().toISOString() })
            .eq("id", editingCommentId)
            .eq("author_id", currentUserId);
          if (error) throw error;
          if (mediaDrafts.length) {
            await uploadCommentMediaAttachments(
              PROFILE_BUCKET,
              editingCommentId,
              currentUserId,
              mediaDrafts,
            );
          }
          setEditingCommentId(null);
          setCommentText("");
          setReplyTarget(null);
          setCommentAttachmentDrafts([]);
          await loadPostComments(commentModalPostId);
          return true;
        }

        if (!networkOnline && mediaDrafts.length) {
          showInAppDialog(
            "Internet connection required",
            "Text comments and replies can wait to send offline. Comment photos and voice notes need an internet connection.",
          );
          return false;
        }

        const commentId = Crypto.randomUUID();
        const createdAt = new Date().toISOString();
        const insertPayload: Record<string, string> = {
          id: commentId,
          post_id: commentModalPostId,
          author_id: currentUserId,
          body,
          created_at: createdAt,
        };
        if (replyTarget?.id) insertPayload.parent_comment_id = replyTarget.id;

        const queuedComment: CommentItem = {
          id: commentId,
          postId: commentModalPostId,
          authorId: currentUserId,
          body,
          createdAt,
          updatedAt: null,
          isEdited: false,
          authorName: "You",
          authorUsername: null,
          avatarUrl: null,
          parentCommentId: replyTarget?.id ?? null,
          likes: 0,
          likedByMe: false,
          reactionCounts: emptyReactionCounts(),
          myReaction: null,
          mediaItems: [],
          deliveryStatus: "queued",
          deliveryError: null,
        };

        const queueTextComment = async (): Promise<boolean> => {
          if (isExpoGoRuntime()) {
            showInAppDialog(
              "Development build required",
              "Offline comment sending requires the 1Go development build with encrypted offline storage.",
            );
            return false;
          }
          await enqueueOfflineOperation(currentUserId, {
            operation: "post_comment.send",
            entityType: "post_comment",
            entityId: commentId,
            idempotencyId: commentId,
            payload: { row: insertPayload, cachedComment: queuedComment },
          });
          await cacheRecord(
            currentUserId,
            `post_comments:${commentModalPostId}`,
            commentId,
            queuedComment,
            { serverUpdatedAt: createdAt, syncState: "pending" },
          ).catch((cacheError) =>
            console.warn(
              "[1Go Offline] Other-profile queued comment cache skipped:",
              cacheError,
            ),
          );
          setPostComments((items) =>
            [
              ...items.filter((item) => item.id !== commentId),
              queuedComment,
            ].sort((a, b) => a.createdAt.localeCompare(b.createdAt)),
          );
          updatePost(commentModalPostId, (current) => ({
            ...current,
            comments: current.comments + 1,
          }));
          setCommentText("");
          setReplyTarget(null);
          setCommentAttachmentDrafts([]);
          return true;
        };

        if (!networkOnline) return await queueTextComment();

        try {
          const { error } = await (supabase as any)
            .from("comments")
            .insert(insertPayload)
            .select("id")
            .single();
          if (error) throw error;
          if (mediaDrafts.length) {
            await uploadCommentMediaAttachments(
              PROFILE_BUCKET,
              commentId,
              currentUserId,
              mediaDrafts,
            );
          }
          const sentComment: CommentItem = {
            ...queuedComment,
            deliveryStatus: "sent",
            deliveryError: null,
          };
          setPostComments((items) =>
            [
              ...items.filter((item) => item.id !== commentId),
              sentComment,
            ].sort((a, b) => a.createdAt.localeCompare(b.createdAt)),
          );
          updatePost(commentModalPostId, (current) => ({
            ...current,
            comments: current.comments + 1,
          }));
          if (!isExpoGoRuntime()) {
            await cacheRecord(
              currentUserId,
              `post_comments:${commentModalPostId}`,
              commentId,
              sentComment,
              { serverUpdatedAt: createdAt, syncState: "synced" },
            ).catch((cacheError) =>
              console.warn(
                "[1Go Offline] Other-profile sent comment cache skipped:",
                cacheError,
              ),
            );
          }
          setCommentText("");
          setReplyTarget(null);
          setCommentAttachmentDrafts([]);
          await loadPostComments(commentModalPostId);
          return true;
        } catch (error) {
          if (!mediaDrafts.length && isOfflineCommentNetworkError(error)) {
            return await queueTextComment();
          }
          throw error;
        }
      } catch (error) {
        console.error("[1Go Other Profile] Comment save failed:", error);
        showInAppDialog(
          "Could not save comment",
          error instanceof Error ? error.message : "Please try again.",
        );
        return false;
      } finally {
        setCommentSubmitting(false);
      }
    },
    [
      commentModalPostId,
      commentSubmitting,
      commentText,
      currentUserId,
      editingCommentId,
      loadPostComments,
      replyTarget,
      updatePost,
      showInAppDialog,
    ],
  );

  const toggleCommentLike = useCallback(
    async (comment: CommentItem, selectedType: ReactionType = "like") => {
      if (!currentUserId) return;
      const previousType =
        comment.myReaction ?? (comment.likedByMe ? "like" : null);
      const nextType =
        selectedType === "like" && previousType === "like"
          ? null
          : selectedType;
      try {
        if (nextType) {
          const { error } = await (supabase as any)
            .from("comment_reactions")
            .upsert(
              {
                comment_id: comment.id,
                user_id: currentUserId,
                reaction_type: nextType,
              },
              { onConflict: "comment_id,user_id" },
            );
          if (error) throw error;
        } else {
          const { error } = await supabase
            .from("comment_reactions")
            .delete()
            .eq("comment_id", comment.id)
            .eq("user_id", currentUserId);
          if (error) throw error;
        }
        setPostComments((items) =>
          items.map((item) => {
            if (item.id !== comment.id) return item;
            const counts = {
              ...(item.reactionCounts ?? emptyReactionCounts()),
            };
            if (previousType)
              counts[previousType] = Math.max(0, counts[previousType] - 1);
            if (nextType) counts[nextType] = (counts[nextType] ?? 0) + 1;
            return {
              ...item,
              reactionCounts: counts,
              likes: totalReactionCount(counts),
              likedByMe: nextType !== null,
              myReaction: nextType,
            };
          }),
        );
      } catch (error) {
        console.error("[1Go Other Profile] Comment reaction failed:", error);
        showInAppDialog(
          "Comment reaction unavailable",
          error instanceof Error ? error.message : "Please try again.",
        );
      }
    },
    [currentUserId, showInAppDialog],
  );

  const editComment = useCallback(
    (comment: CommentItem) => {
      if (comment.authorId !== currentUserId) return;
      setEditingCommentId(comment.id);
      setReplyTarget(null);
      setCommentAttachmentDrafts([]);
      setCommentText(comment.body);
      focusCommentComposer();
    },
    [currentUserId, focusCommentComposer],
  );

  const performDeleteComment = useCallback(
    async (comment: CommentItem) => {
      if (!currentUserId || comment.authorId !== currentUserId) return;
      try {
        const { error } = await supabase
          .from("comments")
          .delete()
          .eq("id", comment.id)
          .eq("author_id", currentUserId);
        if (error) throw error;
        setPostComments((items) =>
          items.filter((item) => item.id !== comment.id),
        );
        setPosts((items) =>
          items.map((post) =>
            post.id === comment.postId
              ? { ...post, comments: Math.max(0, post.comments - 1) }
              : post,
          ),
        );
        if (commentModalPostId) await loadPostComments(commentModalPostId);
      } catch (error) {
        showInAppDialog(
          "Could not delete comment",
          error instanceof Error ? error.message : "Please try again.",
        );
      }
    },
    [commentModalPostId, currentUserId, loadPostComments, showInAppDialog],
  );

  const deleteComment = useCallback(
    (comment: CommentItem) => {
      if (comment.authorId !== currentUserId) return;
      setProfileActionSheet({ kind: "delete-comment-confirm", comment });
    },
    [currentUserId],
  );

  const reportComment = useCallback(
    (comment: CommentItem) => {
      if (!currentUserId) return;
      setProfileActionSheet({ kind: "report-comment", comment });
    },
    [currentUserId],
  );

  const commentOptions = useCallback((comment: CommentItem) => {
    setProfileActionSheet({ kind: "comment-options", comment });
  }, []);

  const reportPost = useCallback(
    (post: PostItem) => {
      if (!currentUserId) return;
      setProfileActionSheet({ kind: "report-post", post });
    },
    [currentUserId],
  );

  const hidePost = useCallback(
    async (post: PostItem) => {
      if (!currentUserId) return;
      try {
        const { error } = await supabase
          .from("post_hides")
          .insert({ post_id: post.id, user_id: currentUserId });
        if (error && error.code !== "23505") throw error;
        setPosts((items) => items.filter((item) => item.id !== post.id));
      } catch (error) {
        showInAppDialog(
          "Could not hide post",
          error instanceof Error ? error.message : "Please try again.",
        );
      }
    },
    [currentUserId, showInAppDialog],
  );

  const performDeletePost = useCallback(
    async (post: PostItem) => {
      if (!currentUserId || profileId !== currentUserId) return;
      try {
        const { error } = await supabase
          .from("posts")
          .delete()
          .eq("id", post.id)
          .eq("author_user_id", currentUserId);
        if (error) throw error;
        setPosts((items) => items.filter((item) => item.id !== post.id));
        setPostCount((count) => Math.max(0, count - 1));
      } catch (error) {
        showInAppDialog(
          "Could not delete post",
          error instanceof Error ? error.message : "Please try again.",
        );
      }
    },
    [currentUserId, profileId, showInAppDialog],
  );

  const postOptions = useCallback((post: PostItem) => {
    setProfileActionSheet({ kind: "post-options", post });
  }, []);

  const submitActionSheetReportReason = useCallback(
    async (reason: string) => {
      const target = profileActionSheet;
      if (!currentUserId || !target) return;
      if (target.kind !== "report-post" && target.kind !== "report-comment")
        return;
      setProfileActionSheet(null);
      try {
        if (target.kind === "report-post") {
          const { error } = await supabase.from("reports").insert({
            reporter_id: currentUserId,
            reported_user_id:
              target.post.authorType === "person" ? target.post.authorId : null,
            post_id: target.post.id,
            reason,
          });
          if (error) throw error;
        } else {
          const { error } = await supabase.from("reports").insert({
            reporter_id: currentUserId,
            reported_user_id: target.comment.authorId,
            comment_id: target.comment.id,
            reason,
          });
          if (error) throw error;
        }
      } catch (error) {
        showInAppDialog(
          "Could not submit report",
          error instanceof Error ? error.message : "Please try again.",
        );
      }
    },
    [currentUserId, profileActionSheet, profileId, showInAppDialog],
  );

  const commentTree = useMemo(
    () => buildCommentTree(postComments),
    [postComments],
  );

  const profileActionSheetTitle =
    profileActionSheet?.kind === "delete-post-confirm"
      ? "Delete this post?"
      : profileActionSheet?.kind === "delete-comment-confirm"
        ? "Delete this comment?"
        : profileActionSheet?.kind === "post-options"
          ? "Post options"
          : profileActionSheet?.kind === "comment-options"
            ? "Comment options"
            : profileActionSheet?.kind === "report-post"
              ? "Report post"
              : profileActionSheet?.kind === "report-comment"
                ? "Report comment"
                : "";

  const profileActionSheetSubtitle =
    profileActionSheet?.kind === "delete-post-confirm"
      ? "This action cannot be undone."
      : profileActionSheet?.kind === "delete-comment-confirm"
        ? "Your comment and its replies will be removed."
        : profileActionSheet?.kind === "post-options"
          ? "Choose what you would like to do with this post."
          : profileActionSheet?.kind === "comment-options"
            ? profileActionSheet.comment.authorId === currentUserId
              ? "Manage your comment."
              : "Let us know if this comment breaks our rules."
            : profileActionSheet?.kind === "report-post"
              ? "Why are you reporting this post?"
              : profileActionSheet?.kind === "report-comment"
                ? "Choose the reason that best describes the issue."
                : "";

  const profileReportReasons: Array<{
    label: string;
    description: string;
    icon: React.ComponentProps<typeof Ionicons>["name"];
  }> = [
    {
      label: "Spam",
      description: "Repeated, misleading, or unwanted content.",
      icon: "mail-unread-outline",
    },
    {
      label: "Harassment or bullying",
      description: "Targeted abuse or intimidation.",
      icon: "hand-left-outline",
    },
    {
      label: "Hate speech",
      description: "Attacks against a person or group.",
      icon: "people-outline",
    },
    {
      label: "Violence or threats",
      description: "Threats or promotion of harm.",
      icon: "warning-outline",
    },
    {
      label: "Inappropriate content",
      description: "Content that violates community rules.",
      icon: "flag-outline",
    },
    {
      label: "Other",
      description: "Another concern not listed above.",
      icon: "ellipsis-horizontal-circle-outline",
    },
  ];

  const closeShareModal = useCallback(() => {
    setShareModalPostId(null);
    setShareMode("menu");
    setShareRooms([]);
    setDirectShareTargets([]);
    setDirectShareLoading(false);
    setShareSubmitting(false);
  }, []);

  const sharePost = useCallback((post: PostItem) => {
    setShareModalPostId(post.id);
    setShareMode("menu");
    setShareRooms([]);
    setDirectShareTargets([]);
    setDirectShareLoading(false);
    setShareSubmitting(false);
  }, []);

  const getShareLink = useCallback(
    (post: PostItem) =>
      ExpoLinking.createURL(
        `profile/${encodeURIComponent(profileId || "")}?post=${encodeURIComponent(post.id)}`,
      ),
    [profileId],
  );

  const recordPostShare = useCallback(
    async (postId: string) => {
      if (!currentUserId) return;
      const { error } = await supabase.from("post_shares").insert({
        post_id: postId,
        user_id: currentUserId,
      });
      if (error) throw error;
      updatePost(postId, (current) => ({
        ...current,
        shares: current.shares + 1,
      }));
    },
    [currentUserId, updatePost],
  );

  const shareAsPost = useCallback(
    (post: PostItem) => {
      closeShareModal();
      router.push({
        pathname: "/(app)/create-post",
        params: {
          resharePostId: post.id,
          reshareTaggedPeople: JSON.stringify(post.taggedPeople ?? []),
        },
      } as never);
    },
    [closeShareModal],
  );

  const shareAsOriginalPost = useCallback(
    (post: PostItem) => {
      closeShareModal();
      router.push({
        pathname: "/(app)/create-post",
        params: {
          resharePostId: post.id,
          reshareMode: "original",
        },
      } as never);
    },
    [closeShareModal],
  );

  const loadShareRooms = useCallback(async () => {
    if (!currentUserId || shareSubmitting) return;
    setDirectShareLoading(true);
    try {
      const { data: memberRows, error: memberError } = await supabase
        .from("room_members")
        .select("room_id, status")
        .eq("user_id", currentUserId)
        .in("status", ["active", "muted"]);
      if (memberError) throw memberError;

      const roomIds = [
        ...new Set(
          (memberRows ?? [])
            .map((row: any) => String(row.room_id))
            .filter(Boolean),
        ),
      ];
      if (!roomIds.length) {
        setShareRooms([]);
        return;
      }

      const { data, error } = await supabase
        .from("rooms")
        .select(
          "id, name, description, image_url, status, current_participants, start_time, expires_at, updated_at",
        )
        .in("id", roomIds)
        .order("updated_at", { ascending: false });
      if (error) throw error;

      const activePeopleCounts = await loadRoomPeopleCounts(
        (data ?? []).map((room: ProfileRecord) => String(room.id)),
      );
      const nextRooms = await Promise.all(
        (data ?? []).map(async (room: ProfileRecord) => {
          const id = String(room.id);
          return {
            id,
            name: firstString(room, ["name"], "Room"),
            description: firstString(room, ["description"]) || null,
            imageUrl: await resolveRoomImage(getRoomImageValue(room) || null),
            people:
              activePeopleCounts.get(id) ??
              Number(room.current_participants || 0),
            status: roomStatus(room),
            isMember: true,
            visibility: String(room.visibility ?? "public"),
          } satisfies RoomItem;
        }),
      );
      setShareRooms(nextRooms);
    } catch (error) {
      console.error("[1Go Other Profile] Share rooms failed:", error);
      showInAppDialog(
        "Unable to load rooms",
        error instanceof Error ? error.message : "Please try again.",
      );
    } finally {
      setDirectShareLoading(false);
    }
  }, [currentUserId, shareSubmitting, showInAppDialog]);

  const loadDirectShareTargets = useCallback(async () => {
    if (!currentUserId || directShareLoading || shareSubmitting) return;
    setDirectShareLoading(true);
    try {
      const { data: memberRows, error: memberError } = await supabase
        .from("private_chat_members")
        .select("chat_id, user_id")
        .eq("user_id", currentUserId);
      if (memberError) throw memberError;

      const chatIds = [
        ...new Set(
          (memberRows ?? [])
            .map((row: any) => String(row.chat_id))
            .filter(Boolean),
        ),
      ];
      if (!chatIds.length) {
        setDirectShareTargets([]);
        return;
      }

      const [chatResult, membersResult] = await Promise.all([
        supabase
          .from("private_chats")
          .select("id, chat_type, created_at")
          .in("id", chatIds)
          .eq("chat_type", "direct"),
        supabase
          .from("private_chat_members")
          .select("chat_id, user_id")
          .in("chat_id", chatIds),
      ]);
      if (chatResult.error) throw chatResult.error;
      if (membersResult.error) throw membersResult.error;

      const directChatIds = new Set(
        (chatResult.data ?? []).map((chat: any) => String(chat.id)),
      );
      const directChatCreatedAt = new Map(
        (chatResult.data ?? []).map((chat: any) => [
          String(chat.id),
          chat.created_at ? String(chat.created_at) : null,
        ]),
      );
      const otherUserIds = [
        ...new Set(
          (membersResult.data ?? [])
            .filter(
              (row: any) =>
                directChatIds.has(String(row.chat_id)) &&
                String(row.user_id) !== currentUserId,
            )
            .map((row: any) => String(row.user_id))
            .filter((userId: string) => !blockedUserIdsRef.current.has(userId)),
        ),
      ];
      if (!otherUserIds.length) {
        setDirectShareTargets([]);
        return;
      }

      const { data: profileRows, error: profileError } = await supabase
        .from("profiles")
        .select("id, display_name, username, profile_photo_url")
        .in("id", otherUserIds);
      if (profileError) throw profileError;

      const profileMap = new Map(
        (profileRows ?? []).map((row: any) => [String(row.id), row]),
      );
      const targetsByUser = new Map<string, DirectShareTarget>();
      (membersResult.data ?? []).forEach((row: any) => {
        const chatId = String(row.chat_id);
        const userId = String(row.user_id);
        if (!directChatIds.has(chatId) || userId === currentUserId) return;
        const profileRow = profileMap.get(userId);
        if (!profileRow) return;
        targetsByUser.set(userId, {
          chatId,
          chatCreatedAt: directChatCreatedAt.get(chatId) ?? null,
          userId,
          name: firstString(
            profileRow,
            ["display_name", "username"],
            "1Go User",
          ),
          username:
            firstString(profileRow, ["username"]).replace(/^@+/, "") || null,
          avatarUrl: null,
        });
      });

      const resolvedTargets = await Promise.all(
        [...targetsByUser.values()].map(async (target) => {
          const profileRow = profileMap.get(target.userId);
          return {
            ...target,
            avatarUrl: await resolvePrivateUrl(
              PROFILE_BUCKET,
              profileRow ? profileAvatarValue(profileRow) || null : null,
            ),
          } satisfies DirectShareTarget;
        }),
      );

      setDirectShareTargets(
        resolvedTargets.sort((a, b) => a.name.localeCompare(b.name)),
      );
    } catch (error) {
      console.error("[1Go Other Profile] Direct share targets failed:", error);
      showInAppDialog(
        "Unable to load messages",
        error instanceof Error ? error.message : "Please try again.",
      );
    } finally {
      setDirectShareLoading(false);
    }
  }, [currentUserId, directShareLoading, shareSubmitting, showInAppDialog]);

  const shareToRoom = useCallback(
    async (post: PostItem, roomId: string) => {
      if (!currentUserId || shareSubmitting) return;
      setShareSubmitting(true);
      try {
        const { error } = await supabase.from("room_messages").insert({
          room_id: roomId,
          sender_id: currentUserId,
          message_type: "text",
          message_body: buildSharedPostMessageBody(post),
          media_url: null,
        });
        if (error) throw error;
        try {
          await recordPostShare(post.id);
        } catch (countError) {
          console.warn(
            "[1Go Other Profile] Room share was delivered but its share count could not be updated:",
            countError,
          );
        }
        closeShareModal();
        router.push({
          pathname: "/(app)/room-chat/[id]",
          params: { id: roomId },
        } as never);
      } catch (error) {
        console.error("[1Go Other Profile] Share to room failed:", error);
        showInAppDialog(
          "Could not share to room",
          error instanceof Error ? error.message : "Please try again.",
        );
      } finally {
        setShareSubmitting(false);
      }
    },
    [
      closeShareModal,
      currentUserId,
      recordPostShare,
      shareSubmitting,
      showInAppDialog,
    ],
  );

  const shareToMessage = useCallback(
    async (post: PostItem, target: DirectShareTarget) => {
      if (
        !currentUserId ||
        shareSubmitting ||
        blockedUserIdsRef.current.has(target.userId)
      )
        return;
      setShareSubmitting(true);
      try {
        // Use one stable client-generated ID for the server row and its local
        // SQLite copy. The destination can therefore render the shared post
        // immediately without waiting for the realtime channel to catch up.
        const sharedMessageRow = {
          id: Crypto.randomUUID(),
          chat_id: target.chatId,
          sender_id: currentUserId,
          message_type: "text",
          message_body: "Shared a post",
          media_url: buildSharedPostMessageBody(post),
          created_at: new Date().toISOString(),
          view_once: false,
        };
        const { error } = await supabase
          .from("private_messages")
          .insert(sharedMessageRow);
        if (error) throw error;
        try {
          await savePrivateChatLocalMessage(
            currentUserId,
            target.chatId,
            sharedMessageRow,
          );
        } catch (localWriteError) {
          // Expo Go has no SQLCipher DB; online delivery and navigation still
          // continue, and the chat screen will reconcile the server event.
          console.warn(
            "[1Go Other Profile] Shared post local-first write skipped:",
            localWriteError,
          );
        }
        // Open the destination immediately after the message insert succeeds.
        // Share-count analytics must not hold the conversation screen behind
        // an unrelated request.
        closeShareModal();
        router.push({
          pathname: "/(app)/chat/[id]",
          params: {
            id: target.chatId,
            userId: currentUserId,
            peerId: target.userId,
            peerName: target.name || "1Go User",
            peerUsername: target.username || "",
            peerPhoto: target.avatarUrl || "",
            chatName: "",
            chatCreatedAt: target.chatCreatedAt || "",
            hasMessages: "1",
          },
        } as never);
        void recordPostShare(post.id).catch((countError) => {
          console.warn(
            "[1Go Other Profile] Private share was delivered but its share count could not be updated:",
            countError,
          );
        });
      } catch (error) {
        console.error("[1Go Other Profile] Share to message failed:", error);
        showInAppDialog(
          "Could not share to message",
          error instanceof Error ? error.message : "Please try again.",
        );
      } finally {
        setShareSubmitting(false);
      }
    },
    [
      closeShareModal,
      currentUserId,
      recordPostShare,
      shareSubmitting,
      showInAppDialog,
    ],
  );

  const copyPostLink = useCallback(
    async (post: PostItem) => {
      try {
        const link = getShareLink(post);
        await Clipboard.setStringAsync(link);
        closeShareModal();
        showInAppDialog("Link copied", "The post link is ready to share.");
      } catch (error) {
        console.error("[1Go Other Profile] Copy link failed:", error);
        showInAppDialog(
          "Could not copy link",
          error instanceof Error ? error.message : "Please try again.",
        );
      }
    },
    [closeShareModal, getShareLink, showInAppDialog],
  );

  const shareMore = useCallback(
    async (post: PostItem) => {
      try {
        const link = getShareLink(post);
        const message = [post.body?.trim(), link].filter(Boolean).join("\n\n");
        const result = await Share.share({ message });
        if (Platform.OS !== "ios" || result.action !== Share.sharedAction)
          return;
        const activityType = (result as any).activityType;
        if (
          !activityType ||
          activityType === "com.apple.UIKit.activity.CopyToPasteboard"
        )
          return;
        try {
          await recordPostShare(post.id);
        } catch (countError) {
          console.warn(
            "[1Go Other Profile] External share completed but its share count could not be updated:",
            countError,
          );
        }
        closeShareModal();
      } catch (error) {
        console.error("[1Go Other Profile] More share failed:", error);
        showInAppDialog(
          "Could not share post",
          error instanceof Error ? error.message : "Please try again.",
        );
      }
    },
    [closeShareModal, getShareLink, recordPostShare, showInAppDialog],
  );

  const handleRoomPress = (roomId: string) => {
    router.push({
      pathname: "/(app)/room-chat/[id]",
      params: { id: roomId },
    });
  };

  const handleJoinRoom = async (roomId: string) => {
    if (!currentUserId) return;
    const { error } = await supabase.from("room_members").insert({
      room_id: roomId,
      user_id: currentUserId,
    });
    if (error && error.code !== "23505") {
      showInAppDialog(
        "Unable to join room",
        error.message || "Please try again.",
      );
      return;
    }
    setRooms((current) =>
      current.map((room) =>
        room.id === roomId ? { ...room, isMember: true } : room,
      ),
    );
    router.push({
      pathname: "/(app)/room-chat/[id]",
      params: { id: roomId },
    });
  };

  const reportProfile = useCallback(
    (reason: string) => {
      if (!currentUserId || !profileId) return;
      void (async () => {
        try {
          const { error } = await supabase.from("reports").insert({
            reporter_id: currentUserId,
            reported_user_id: profileId,
            reason,
            description: `Profile reported from ${displayName(profile)}.`,
          });
          if (error) throw error;
          setMoreVisible(false);
          showInAppDialog("Report sent", "Thank you. We recorded your report.");
        } catch (error) {
          showInAppDialog(
            "Report failed",
            error instanceof Error ? error.message : "Please try again.",
          );
        }
      })();
    },
    [currentUserId, profileId, showInAppDialog],
  );

  const blockProfile = useCallback(() => {
    if (!currentUserId || !profileId || blockedByMe || blockedAccess) return;
    showInAppDialog(
      "Block this person?",
      "You will no longer be able to view each other's profiles or posts, and both accounts will be unfollowed. Existing chat history will remain available but messaging will be restricted.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Block",
          style: "destructive",
          onPress: () => {
            void (async () => {
              try {
                const { error: blockError } = await supabase
                  .from("user_blocks")
                  .insert({
                    blocker_id: currentUserId,
                    blocked_id: profileId,
                  });
                if (blockError && blockError.code !== "23505") throw blockError;

                // The user_blocks_unfollow_both_sides database trigger removes
                // both follow directions atomically. Do not try deleting the
                // other person's follow row from the client, where RLS may deny it.
                blockedUserIdsRef.current = new Set([
                  ...blockedUserIdsRef.current,
                  profileId,
                ]);
                setBlockedByMe(true);
                setBlockedAccess(true);
                setIsFollowing(false);
                setMoreVisible(false);
                setProfile(null);
                setPosts([]);
                setRooms([]);
                setOrganizations([]);
                setPeople([]);
                showInAppDialog(
                  "User blocked",
                  "This profile is no longer available. You can manage blocked accounts in Settings.",
                );
              } catch (error) {
                showInAppDialog(
                  "Block failed",
                  error instanceof Error ? error.message : "Please try again.",
                );
              }
            })();
          },
        },
      ],
    );
  }, [blockedAccess, blockedByMe, currentUserId, profileId, showInAppDialog]);

  const copyProfileLink = useCallback(async () => {
    if (!profileId) return;
    try {
      const link = ExpoLinking.createURL(
        `profile/${encodeURIComponent(profileId)}`,
      );
      await Clipboard.setStringAsync(link);
      setMoreVisible(false);
      showInAppDialog("Link copied", "The profile link is ready to share.");
    } catch (error) {
      showInAppDialog(
        "Could not copy link",
        error instanceof Error ? error.message : "Please try again.",
      );
    }
  }, [profileId, showInAppDialog]);

  const shareProfile = useCallback(async () => {
    if (!profileId) return;
    try {
      const link = ExpoLinking.createURL(
        `profile/${encodeURIComponent(profileId)}`,
      );
      const result = await Share.share({
        message: `Check out ${displayName(profile)} on 1Go.\n\n${link}`,
      });
      if (result.action === Share.sharedAction) {
        setMoreVisible(false);
      }
    } catch (error) {
      showInAppDialog(
        "Could not share profile",
        error instanceof Error ? error.message : "Please try again.",
      );
    }
  }, [profileId, profile, showInAppDialog]);

  const checkVisiblePosts = useCallback(() => {
    if (activeTab !== "Posts" || blockedAccess) return;
    const viewportHeight = scrollViewportHeightRef.current;
    const scrollOffset = scrollOffsetRef.current;
    if (!viewportHeight) return;

    let mostVisiblePostId: string | null = null;
    let mostVisibleRatio = 0;
    postLayoutsRef.current.forEach((layout, postId) => {
      const top = postListTopRef.current + layout.y;
      const intersectionTop = Math.max(top, scrollOffset);
      const intersectionBottom = Math.min(
        top + layout.height,
        scrollOffset + viewportHeight,
      );
      const visibleHeight = Math.max(0, intersectionBottom - intersectionTop);
      const denominator = Math.min(layout.height, viewportHeight);
      const visibleRatio = denominator > 0 ? visibleHeight / denominator : 0;
      const qualifies = visibleRatio >= 0.5;
      if (visibleRatio > mostVisibleRatio) {
        mostVisibleRatio = visibleRatio;
        mostVisiblePostId = postId;
      }

      if (!qualifies || viewedInSessionRef.current.has(postId)) {
        const pending = viewTimersRef.current.get(postId);
        if (pending) clearTimeout(pending);
        viewTimersRef.current.delete(postId);
        return;
      }
      if (viewTimersRef.current.has(postId)) return;

      const timer = setTimeout(async () => {
        viewTimersRef.current.delete(postId);
        if (
          viewedInSessionRef.current.has(postId) ||
          activeTab !== "Posts" ||
          blockedAccess ||
          !navigation.isFocused?.()
        )
          return;
        viewedInSessionRef.current.add(postId);
        const { data, error } = await (supabase as any).rpc(
          "record_post_view",
          {
            p_post_id: postId,
          },
        );
        if (error) {
          viewedInSessionRef.current.delete(postId);
          console.warn(
            "[1Go Other Profile] Post view could not be recorded:",
            error.message,
          );
          return;
        }
        const viewCount = Number(data ?? 0);
        updatePost(postId, (current) => ({ ...current, viewCount }));
      }, 250);
      viewTimersRef.current.set(postId, timer);
    });
    setActiveVisibleVideoPostId(
      mostVisibleRatio >= 0.5 ? mostVisiblePostId : null,
    );
  }, [activeTab, blockedAccess, navigation, updatePost]);

  useFocusEffect(
    useCallback(() => {
      const frame = requestAnimationFrame(() => checkVisiblePosts());
      return () => cancelAnimationFrame(frame);
    }, [checkVisiblePosts]),
  );

  // A post-view timer must not fire after the visitor switches away from the
  // Posts tab or after the profile becomes blocked/unavailable.
  useEffect(() => {
    if (activeTab === "Posts" && !blockedAccess) return;
    viewTimersRef.current.forEach((timer) => clearTimeout(timer));
    viewTimersRef.current.clear();
  }, [activeTab, blockedAccess]);

  const recordPostLayout = useCallback(
    (postId: string, y: number, height: number) => {
      postLayoutsRef.current.set(postId, { y, height });
      checkVisiblePosts();
    },
    [checkVisiblePosts],
  );

  useEffect(() => {
    return () => {
      viewTimersRef.current.forEach((timer) => clearTimeout(timer));
      viewTimersRef.current.clear();
    };
  }, []);

  const mediaViewerPost = useMemo(
    () =>
      mediaViewerPostOverride?.id === mediaViewer?.postId
        ? mediaViewerPostOverride
        : (posts.find((post) => post.id === mediaViewer?.postId) ?? null),
    [mediaViewer?.postId, mediaViewerPostOverride, posts],
  );
  const openOriginalPostMedia = useCallback(
    (originalPost: EmbeddedOriginalPost, index: number) => {
      const firstMedia = originalPost.mediaItems[0] ?? null;
      const viewerPost: PostItem = {
        id: originalPost.id,
        body: originalPost.text,
        authorId: originalPost.authorId,
        authorType: originalPost.authorType,
        authorName: originalPost.name,
        authorUsername: originalPost.username,
        authorAvatarUrl: originalPost.avatarUrl,
        verified: originalPost.verified,
        allowVideoDownloads: originalPost.allowVideoDownloads !== false,
        createdAt: originalPost.createdAt,
        updatedAt: originalPost.updatedAt ?? null,
        time: originalPost.time,
        taggedPeople: originalPost.taggedPeople,
        topicName: originalPost.topicName,
        room: originalPost.room,
        roomId: originalPost.room?.id ?? null,
        roomIsMember: originalPost.room?.isMember ?? false,
        roomStatus: originalPost.room?.status ?? null,
        topicId: null,
        visibility: "public",
        mediaUrl: firstMedia?.url ?? null,
        mediaPath: firstMedia?.path ?? null,
        mediaType: firstMedia?.mediaType ?? null,
        mediaItems: originalPost.mediaItems,
        viewCount: 0,
        savedByMe: false,
        likes: 0,
        comments: 0,
        shares: 0,
        likedByMe: false,
        isReshared: false,
      };
      setMediaViewerPostOverride(viewerPost);
      setMediaViewer({ postId: originalPost.id, index, autoPlay: false });
    },
    [],
  );
  const likesModalPost = useMemo(
    () => posts.find((post) => post.id === likesModalPostId) ?? null,
    [likesModalPostId, posts],
  );

  const activeRoom = useMemo(
    () => rooms.find((room) => room.status === "Live now") ?? rooms[0] ?? null,
    [rooms],
  );

  const bio = firstString(profile, ["bio"]);
  const quote = firstString(profile, ["quote"]);
  const city = firstString(profile, ["city"]);
  const country = firstString(profile, ["country"]);
  const language = firstString(profile, ["language"]);
  const joinedAt = firstString(profile, ["created_at"]);
  const verified = firstBoolean(profile, ["is_verified", "verified"]);

  if (blockedAccess) {
    return (
      <SafeAreaView
        style={[styles.safeArea, { backgroundColor: colors.background }]}
        edges={["top", "bottom"]}
      >
        <View style={styles.loadingScreen}>
          <Ionicons
            name="lock-closed-outline"
            size={48}
            color={colors.textSecondary}
          />
          <Text style={[styles.loadingTitle, { color: colors.textPrimary }]}>
            Profile unavailable
          </Text>
          <Text
            style={[
              styles.emptyDescription,
              {
                color: colors.textSecondary,
                textAlign: "center",
                marginTop: 8,
              },
            ]}
          >
            This profile is not available.
          </Text>
          <Pressable
            onPress={handleBack}
            style={[
              styles.primaryButton,
              { backgroundColor: colors.primary, marginTop: 18 },
            ]}
          >
            <Text style={styles.primaryButtonText}>Back</Text>
          </Pressable>
        </View>
      </SafeAreaView>
    );
  }

  if (!profile || !profileId) {
    const skeletonColor = colors.disabledBackground;
    return (
      <SafeAreaView
        style={[styles.safeArea, { backgroundColor: colors.background }]}
        edges={["top", "bottom"]}
      >
        <ScrollView
          showsVerticalScrollIndicator={false}
          contentContainerStyle={{ paddingBottom: 28 }}
        >
          <View style={styles.coverContainer}>
            <View
              style={[
                styles.coverContent,
                styles.coverPlaceholder,
                {
                  backgroundColor: isDark
                    ? colors.surface
                    : colors.disabledBackground,
                },
              ]}
            >
              <Ionicons
                name="person-outline"
                size={30}
                color={colors.textSecondary}
              />
            </View>
            <Pressable
              onPress={handleBack}
              hitSlop={10}
              style={[
                styles.overlayButton,
                styles.backButton,
                {
                  backgroundColor: isDark
                    ? "rgba(20,26,45,0.88)"
                    : "rgba(255,255,255,0.92)",
                },
              ]}
            >
              <Ionicons
                name="chevron-back"
                size={25}
                color={colors.textPrimary}
              />
            </Pressable>
          </View>

          <View
            style={[styles.summary, { paddingHorizontal: horizontalPadding }]}
          >
            <View
              style={[
                styles.avatarRing,
                { backgroundColor: colors.background },
              ]}
            >
              <View
                style={[
                  styles.avatar,
                  {
                    backgroundColor: skeletonColor,
                    alignItems: "center",
                    justifyContent: "center",
                  },
                ]}
              >
                <Ionicons
                  name="person-outline"
                  size={42}
                  color={colors.textSecondary}
                />
              </View>
            </View>
            <View style={[styles.identity, { flex: 1 }]}>
              <View
                style={{
                  width: "58%",
                  height: 17,
                  borderRadius: 6,
                  backgroundColor: skeletonColor,
                }}
              />
              <View
                style={{
                  width: "38%",
                  height: 11,
                  borderRadius: 5,
                  backgroundColor: skeletonColor,
                  marginTop: 9,
                }}
              />
            </View>
          </View>

          <View
            style={{
              flexDirection: "row",
              justifyContent: "space-around",
              paddingHorizontal: horizontalPadding,
              paddingVertical: 18,
            }}
          >
            {[0, 1, 2].map((item) => (
              <View key={item} style={{ alignItems: "center", gap: 7 }}>
                <View
                  style={{
                    width: 34,
                    height: 15,
                    borderRadius: 5,
                    backgroundColor: skeletonColor,
                  }}
                />
                <View
                  style={{
                    width: 54,
                    height: 10,
                    borderRadius: 5,
                    backgroundColor: skeletonColor,
                  }}
                />
              </View>
            ))}
          </View>

          <View
            style={{
              flexDirection: "row",
              gap: 10,
              paddingHorizontal: horizontalPadding,
              paddingBottom: 20,
            }}
          >
            <View
              style={{
                flex: 1,
                height: 42,
                borderRadius: 12,
                backgroundColor: skeletonColor,
              }}
            />
            <View
              style={{
                flex: 1,
                height: 42,
                borderRadius: 12,
                backgroundColor: skeletonColor,
              }}
            />
          </View>

          <View style={[styles.tabs, { borderBottomColor: colors.divider }]}>
            {(["Posts", "Rooms", "About"] as const).map((tab) => (
              <View key={tab} style={[styles.tab, { alignItems: "center" }]}>
                <View
                  style={{
                    width: tab === "Posts" ? 38 : 34,
                    height: 11,
                    borderRadius: 5,
                    backgroundColor: skeletonColor,
                  }}
                />
              </View>
            ))}
          </View>

          <View
            style={{
              paddingHorizontal: horizontalPadding,
              paddingTop: 22,
              gap: 14,
            }}
          >
            {[0, 1, 2].map((item) => (
              <View
                key={item}
                style={{
                  height: 108,
                  borderRadius: 14,
                  borderWidth: 1,
                  borderColor: colors.border,
                  backgroundColor: colors.surface,
                  padding: 14,
                  justifyContent: "space-between",
                }}
              >
                <View
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 10,
                  }}
                >
                  <View
                    style={{
                      width: 34,
                      height: 34,
                      borderRadius: 17,
                      backgroundColor: skeletonColor,
                    }}
                  />
                  <View style={{ flex: 1, gap: 7 }}>
                    <View
                      style={{
                        width: "42%",
                        height: 10,
                        borderRadius: 5,
                        backgroundColor: skeletonColor,
                      }}
                    />
                    <View
                      style={{
                        width: "26%",
                        height: 8,
                        borderRadius: 4,
                        backgroundColor: skeletonColor,
                      }}
                    />
                  </View>
                </View>
                <View
                  style={{
                    width: "82%",
                    height: 9,
                    borderRadius: 4,
                    backgroundColor: skeletonColor,
                  }}
                />
              </View>
            ))}
          </View>
        </ScrollView>
        {!isOnline ? (
          <View style={styles.profileWaitingForConnection}>
            <ActivityIndicator size="small" color={colors.primary} />
            <Text style={styles.profileWaitingForConnectionText}>
              Waiting for connection to load this profile.
            </Text>
          </View>
        ) : null}
        {connectivityNotice ? (
          <ConnectivityNoticeView
            notice={connectivityNotice}
            bottomOffset={Math.max(12, insets.bottom + 62)}
          />
        ) : null}
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView
      style={[styles.safeArea, { backgroundColor: colors.background }]}
      edges={["top", "bottom"]}
    >
      <ScrollView
        ref={profileScrollRef}
        showsVerticalScrollIndicator={false}
        onLayout={(event) => {
          scrollViewportHeightRef.current = event.nativeEvent.layout.height;
          checkVisiblePosts();
        }}
        onScroll={(event) => {
          scrollOffsetRef.current = event.nativeEvent.contentOffset.y;
          if (currentUserId && profileId && !isExpoGoRuntime()) {
            if (profilePositionSaveTimerRef.current) {
              clearTimeout(profilePositionSaveTimerRef.current);
            }
            const offsetY = Math.max(0, event.nativeEvent.contentOffset.y);
            const screenKey = `other-profile:${profileId}:${activeTab}`;
            profilePositionSaveTimerRef.current = setTimeout(() => {
              void saveFeedPosition(currentUserId, screenKey, {
                itemId: null,
                offsetY,
              }).catch((error) => {
                console.warn(
                  "[1Go Offline] Other-profile position save skipped:",
                  error,
                );
              });
              profilePositionSaveTimerRef.current = null;
            }, 450);
          }
          checkVisiblePosts();
        }}
        scrollEventThrottle={150}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => void loadProfile(true)}
            tintColor={colors.primary}
          />
        }
        contentContainerStyle={{ paddingBottom: 28 }}
      >
        <View style={styles.coverContainer}>
          <View style={styles.coverContent}>
            {coverUrl ? (
              <Image source={{ uri: coverUrl }} style={styles.coverImage} />
            ) : (
              <View
                style={[
                  styles.coverPlaceholder,
                  {
                    backgroundColor: isDark
                      ? colors.surface
                      : colors.disabledBackground,
                  },
                ]}
              >
                <Ionicons
                  name="person-outline"
                  size={30}
                  color={colors.textSecondary}
                />
              </View>
            )}
          </View>

          <Pressable
            onPress={handleBack}
            hitSlop={10}
            style={[
              styles.overlayButton,
              styles.backButton,
              {
                backgroundColor: isDark
                  ? "rgba(20,26,45,0.88)"
                  : "rgba(255,255,255,0.92)",
              },
            ]}
          >
            <Ionicons
              name="chevron-back"
              size={25}
              color={colors.textPrimary}
            />
          </Pressable>

          <Pressable
            onPress={() => setMoreVisible(true)}
            hitSlop={10}
            style={[
              styles.overlayButton,
              styles.moreButton,
              {
                backgroundColor: isDark
                  ? "rgba(20,26,45,0.88)"
                  : "rgba(255,255,255,0.92)",
              },
            ]}
          >
            <Ionicons
              name="ellipsis-horizontal"
              size={22}
              color={colors.textPrimary}
            />
          </Pressable>
        </View>

        <View
          style={[styles.summary, { paddingHorizontal: horizontalPadding }]}
        >
          <Pressable
            disabled={!avatarUrl}
            onPress={() => {
              if (avatarUrl) {
                openAvatarViewer(
                  avatarUrl,
                  `${displayName(profile)}'s profile picture`,
                );
              }
            }}
            accessibilityRole="button"
            accessibilityLabel={`View ${displayName(profile)}'s profile picture`}
            style={[styles.avatarRing, { backgroundColor: colors.background }]}
          >
            {avatarUrl ? (
              <Image source={{ uri: avatarUrl }} style={styles.avatar} />
            ) : (
              <View
                style={[
                  styles.avatar,
                  {
                    backgroundColor: colors.disabledBackground,
                    alignItems: "center",
                    justifyContent: "center",
                  },
                ]}
              >
                <Ionicons
                  name="person-outline"
                  size={42}
                  color={colors.textSecondary}
                />
              </View>
            )}
          </Pressable>

          <View style={styles.identity}>
            <View style={styles.nameRow}>
              <Text style={[styles.name, { color: colors.textPrimary }]}>
                {displayName(profile)}
              </Text>

              {verified ? (
                <View
                  style={[styles.verified, { backgroundColor: colors.primary }]}
                >
                  <Ionicons name="checkmark" size={11} color="#FFFFFF" />
                </View>
              ) : null}
            </View>

            <Text style={[styles.username, { color: colors.textSecondary }]}>
              {username(profile)}
            </Text>

            {bio ? (
              <ProfileRichText
                value={bio}
                colors={colors}
                onHashtagPress={openProfileHashtag}
                style={[styles.bio, { color: colors.textPrimary }]}
              />
            ) : null}

            {quote ? (
              <ProfileRichText
                value={quote}
                colors={colors}
                onHashtagPress={openProfileHashtag}
                style={[styles.quote, { color: colors.textSecondary }]}
              />
            ) : null}
          </View>

          <View style={styles.statsRow}>
            <Stat
              value={String(followers)}
              label="Followers"
              colors={colors}
              onPress={() => openPeople("followers")}
            />
            <Stat
              value={String(following)}
              label="Following"
              colors={colors}
              onPress={() => openPeople("following")}
            />
            <Stat value={String(postCount)} label="Posts" colors={colors} />
          </View>

          <View style={styles.actionsRow}>
            <Pressable
              onPress={() => void handleFollow()}
              style={[
                styles.followButton,
                {
                  backgroundColor: isFollowing
                    ? colors.disabledBackground
                    : colors.primary,
                  borderColor: isFollowing ? colors.border : colors.primary,
                },
              ]}
            >
              <Ionicons
                name={isFollowing ? "checkmark" : "person-add-outline"}
                size={17}
                color={isFollowing ? colors.textPrimary : "#FFFFFF"}
              />
              <Text
                style={[
                  styles.actionText,
                  {
                    color: isFollowing ? colors.textPrimary : "#FFFFFF",
                  },
                ]}
              >
                {isFollowing ? "Following" : "Follow"}
              </Text>
            </Pressable>

            {canMessageProfile ? (
              <Pressable
                onPress={() => void handleMessage()}
                disabled={messageLoading}
                style={[
                  styles.messageButton,
                  {
                    backgroundColor: colors.surface,
                    borderColor: colors.primary,
                  },
                ]}
              >
                {messageLoading ? (
                  <ActivityIndicator size="small" color={colors.primary} />
                ) : (
                  <Ionicons
                    name="chatbubble-outline"
                    size={17}
                    color={colors.primary}
                  />
                )}
                <Text
                  style={[styles.messageText, { color: colors.textPrimary }]}
                >
                  Message
                </Text>
              </Pressable>
            ) : null}
          </View>

          {activeRoom ? (
            <View style={styles.currentRoomSection}>
              <Text
                style={[styles.sectionTitle, { color: colors.textPrimary }]}
              >
                Currently in
              </Text>

              <View
                style={[
                  styles.currentRoomCard,
                  {
                    backgroundColor: colors.surface,
                    borderColor: colors.border,
                  },
                ]}
              >
                <Pressable
                  onPress={() => handleRoomPress(activeRoom.id)}
                  style={styles.currentRoomMain}
                >
                  <RoomAvatar
                    uri={activeRoom.imageUrl}
                    size={46}
                    radius={23}
                    color={colors.textSecondary}
                    backgroundColor={colors.disabledBackground}
                  />

                  <View style={styles.roomText}>
                    <Text
                      numberOfLines={1}
                      style={[styles.roomName, { color: colors.textPrimary }]}
                    >
                      {activeRoom.name}
                    </Text>
                    <Text
                      style={[styles.roomMeta, { color: colors.textSecondary }]}
                    >
                      {activeRoom.people}{" "}
                      {activeRoom.people === 1 ? "person" : "people"} •{" "}
                      {activeRoom.status}
                    </Text>
                  </View>
                </Pressable>

                <Pressable
                  onPress={() =>
                    activeRoom.isMember
                      ? handleRoomPress(activeRoom.id)
                      : void handleJoinRoom(activeRoom.id)
                  }
                  style={[
                    styles.joinButton,
                    {
                      backgroundColor: activeRoom.isMember
                        ? colors.surface
                        : colors.primary,
                      borderColor: colors.primary,
                      borderWidth: activeRoom.isMember ? 1 : 0,
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.joinButtonText,
                      activeRoom.isMember ? { color: colors.primary } : null,
                    ]}
                  >
                    {activeRoom.isMember ? "Open" : "Join"}
                  </Text>
                </Pressable>
              </View>
            </View>
          ) : null}
        </View>

        <View style={[styles.tabs, { borderBottomColor: colors.divider }]}>
          {(
            [
              "Posts",
              "Rooms",
              ...(organizations.length ? (["Organizations"] as const) : []),
              "About",
            ] as const
          ).map((tab) => {
            const active = activeTab === tab;

            return (
              <Pressable
                key={tab}
                onPress={() => setActiveTab(tab)}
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
                  {tab === "Organizations" ? "ORG" : tab}
                </Text>

                {active ? (
                  <View
                    style={[
                      styles.tabIndicator,
                      { backgroundColor: colors.primary },
                    ]}
                  />
                ) : null}
              </Pressable>
            );
          })}
        </View>

        {activeTab === "Posts" ? (
          posts.length ? (
            <View
              onLayout={(event) => {
                postListTopRef.current = event.nativeEvent.layout.y;
                checkVisiblePosts();
              }}
            >
              {posts.map((post) => (
                <PostCard
                  key={post.id}
                  post={post}
                  profile={profile}
                  avatarUrl={avatarUrl}
                  horizontalPadding={postHorizontalPadding}
                  onOpenProfile={(userId) => openPersonProfile(userId)}
                  onViewAvatar={(uri, name) => openAvatarViewer(uri, name)}
                  onOpenOriginalMedia={openOriginalPostMedia}
                  isActiveForVideo={activeVisibleVideoPostId === post.id}
                  colors={colors}
                  isOnline={isOnline}
                  mediaRetryVersion={mediaRetryVersion}
                  onLike={(type) => void togglePostLike(post, type ?? "like")}
                  onShowLikes={() =>
                    setReactionTarget({ kind: "post", id: post.id })
                  }
                  onComment={() => openComments(post.id)}
                  onShare={() => void sharePost(post)}
                  onOptions={() => postOptions(post)}
                  onOpenMedia={(index, autoPlay = false) => {
                    setMediaViewerPostOverride(null);
                    setMediaViewer({ postId: post.id, index, autoPlay });
                  }}
                  onPostLayout={(y, height) =>
                    recordPostLayout(post.id, y, height)
                  }
                  onHashtagPress={openProfileHashtag}
                />
              ))}
            </View>
          ) : (
            <EmptyState
              icon="document-text-outline"
              title="No public posts yet"
              text="Public posts from this person will appear here."
              colors={colors}
            />
          )
        ) : null}

        {activeTab === "Rooms" ? (
          rooms.length ? (
            <View
              style={[
                styles.roomsSection,
                { paddingHorizontal: horizontalPadding },
              ]}
            >
              {rooms.map((room) => (
                <View
                  key={room.id}
                  style={[
                    styles.roomCard,
                    {
                      backgroundColor: colors.surface,
                      borderColor: colors.border,
                    },
                  ]}
                >
                  <View
                    style={[
                      styles.roomIconLarge,
                      { backgroundColor: colors.disabledBackground },
                    ]}
                  >
                    <RoomAvatar
                      uri={room.imageUrl}
                      size={55}
                      radius={14}
                      color={colors.textSecondary}
                      backgroundColor={colors.disabledBackground}
                    />
                  </View>

                  <View style={styles.roomCardText}>
                    <Text
                      numberOfLines={1}
                      style={[
                        styles.roomCardName,
                        { color: colors.textPrimary },
                      ]}
                    >
                      {room.name}
                    </Text>
                    {room.description ? (
                      <Text
                        numberOfLines={2}
                        style={[
                          styles.roomCardDescription,
                          { color: colors.textSecondary },
                        ]}
                      >
                        {room.description}
                      </Text>
                    ) : null}
                    <Text
                      style={[
                        styles.roomCardMeta,
                        {
                          color:
                            room.status === "Live now"
                              ? colors.online
                              : colors.textSecondary,
                        },
                      ]}
                    >
                      {room.status} • {room.people}{" "}
                      {room.people === 1 ? "person" : "people"}
                    </Text>
                  </View>

                  <Pressable
                    onPress={() =>
                      room.isMember
                        ? handleRoomPress(room.id)
                        : void handleJoinRoom(room.id)
                    }
                    style={[
                      styles.joinButton,
                      {
                        backgroundColor: room.isMember
                          ? colors.surface
                          : colors.primary,
                        borderColor: colors.primary,
                        borderWidth: room.isMember ? 1 : 0,
                      },
                    ]}
                  >
                    <Text
                      style={[
                        styles.joinButtonText,
                        room.isMember ? { color: colors.primary } : null,
                      ]}
                    >
                      {room.isMember ? "Open" : "Join"}
                    </Text>
                  </Pressable>
                </View>
              ))}
            </View>
          ) : (
            <EmptyState
              icon="people-outline"
              title="No rooms in common"
              text="Rooms that you and this person are both members of will appear here."
              colors={colors}
            />
          )
        ) : null}

        {activeTab === "Organizations" ? (
          organizations.length ? (
            <View
              style={[
                styles.organizationsSection,
                { paddingHorizontal: horizontalPadding },
              ]}
            >
              {organizations.map((organization) => (
                <View
                  key={organization.id}
                  style={[
                    styles.organizationCard,
                    {
                      backgroundColor: colors.surface,
                      borderColor: colors.border,
                    },
                  ]}
                >
                  <Pressable
                    onPress={() =>
                      router.push({
                        pathname: "/(app)/organization-profile",
                        params: { id: organization.id },
                      })
                    }
                    style={styles.organizationTapArea}
                  >
                    <View style={styles.organizationHeader}>
                      {organization.logoUrl ? (
                        <Image
                          source={{ uri: organization.logoUrl }}
                          style={styles.organizationLogo}
                        />
                      ) : (
                        <View
                          style={[
                            styles.organizationLogoPlaceholder,
                            { backgroundColor: colors.disabledBackground },
                          ]}
                        >
                          <Ionicons
                            name="business-outline"
                            size={25}
                            color={colors.textSecondary}
                          />
                        </View>
                      )}
                      <View style={styles.organizationIdentity}>
                        <View style={styles.organizationNameRow}>
                          <Text
                            numberOfLines={1}
                            style={[
                              styles.organizationName,
                              { color: colors.textPrimary },
                            ]}
                          >
                            {organization.name}
                          </Text>
                          {organization.verified ? (
                            <Ionicons
                              name="checkmark-circle"
                              size={17}
                              color={colors.primary}
                            />
                          ) : null}
                        </View>
                        {organization.username ? (
                          <Text
                            numberOfLines={1}
                            style={[
                              styles.organizationUsername,
                              { color: colors.textSecondary },
                            ]}
                          >
                            @{organization.username}
                          </Text>
                        ) : null}
                        {organization.city ? (
                          <Text
                            numberOfLines={1}
                            style={[
                              styles.organizationCity,
                              { color: colors.textSecondary },
                            ]}
                          >
                            {organization.city}
                          </Text>
                        ) : null}
                      </View>
                    </View>

                    {organization.description ? (
                      <Text
                        style={[
                          styles.organizationDescription,
                          { color: colors.textSecondary },
                        ]}
                      >
                        {organization.description}
                      </Text>
                    ) : null}
                  </Pressable>

                  {organization.websiteUrl ? (
                    <Pressable
                      onPress={() => {
                        const url = /^https?:\/\//i.test(
                          organization.websiteUrl!,
                        )
                          ? organization.websiteUrl!
                          : `https://${organization.websiteUrl}`;
                        void openExternalUrl(url, "[1Go Other Profile]");
                      }}
                      style={[
                        styles.organizationWebsite,
                        {
                          backgroundColor: colors.background,
                          borderColor: colors.border,
                        },
                      ]}
                    >
                      <Ionicons
                        name="globe-outline"
                        size={18}
                        color={colors.primary}
                      />
                      <Text
                        numberOfLines={1}
                        style={[
                          styles.organizationWebsiteText,
                          { color: colors.primary },
                        ]}
                      >
                        {organization.websiteUrl}
                      </Text>
                      <Ionicons
                        name="open-outline"
                        size={16}
                        color={colors.primary}
                      />
                    </Pressable>
                  ) : null}
                </View>
              ))}
            </View>
          ) : null
        ) : null}

        {activeTab === "About" ? (
          <View
            style={[
              styles.aboutSection,
              { paddingHorizontal: horizontalPadding },
            ]}
          >
            {/* ABOUT ME CARD */}
            <View
              style={[
                styles.aboutCard,
                {
                  backgroundColor: colors.surface,
                  borderColor: colors.border,
                },
              ]}
            >
              <View style={styles.aboutCardHeader}>
                <View style={styles.aboutCardHeaderLeft}>
                  <Ionicons name="person" size={22} color={colors.primary} />
                  <Text
                    style={[
                      styles.aboutCardTitle,
                      { color: colors.textPrimary },
                    ]}
                  >
                    About Me
                  </Text>
                </View>
              </View>

              {bio ? (
                <ProfileRichText
                  value={bio}
                  colors={colors}
                  onHashtagPress={openProfileHashtag}
                  style={[
                    styles.aboutCardDescription,
                    { color: colors.textSecondary },
                  ]}
                />
              ) : (
                <Text
                  style={[
                    styles.aboutCardDescription,
                    { color: colors.textSecondary },
                  ]}
                >
                  No introduction added yet.
                </Text>
              )}

              {quote ? (
                <ProfileRichText
                  value={quote}
                  colors={colors}
                  onHashtagPress={openProfileHashtag}
                  style={[
                    styles.aboutCardQuote,
                    {
                      color: colors.textSecondary,
                      borderLeftColor: colors.primary,
                    },
                  ]}
                />
              ) : null}
            </View>

            {/* DETAILS CARD */}
            <View
              style={[
                styles.aboutCard,
                {
                  backgroundColor: colors.surface,
                  borderColor: colors.border,
                },
              ]}
            >
              <View style={styles.aboutCardHeader}>
                <View style={styles.aboutCardHeaderLeft}>
                  <Ionicons
                    name="information-circle"
                    size={22}
                    color={colors.primary}
                  />
                  <Text
                    style={[
                      styles.aboutCardTitle,
                      { color: colors.textPrimary },
                    ]}
                  >
                    Details
                  </Text>
                </View>
              </View>

              <AboutRow
                icon="location"
                title="Location"
                value={[city, country].filter(Boolean).join(", ") || "Not set"}
                colors={colors}
              />
              <AboutRow
                icon="language"
                title="Language"
                value={language || "Not set"}
                colors={colors}
              />
              <AboutRow
                icon="calendar"
                title="Joined 1Go"
                value={
                  joinedAt
                    ? new Date(joinedAt).toLocaleDateString([], {
                        day: "numeric",
                        month: "long",
                        year: "numeric",
                      })
                    : "Not available"
                }
                colors={colors}
              />
            </View>

            {/* INTERESTS CARD */}
            <View
              style={[
                styles.aboutCard,
                {
                  backgroundColor: colors.surface,
                  borderColor: colors.border,
                },
              ]}
            >
              <View style={styles.aboutCardHeader}>
                <View style={styles.aboutCardHeaderLeft}>
                  <Ionicons name="pricetag" size={22} color={colors.primary} />
                  <Text
                    style={[
                      styles.aboutCardTitle,
                      { color: colors.textPrimary },
                    ]}
                  >
                    Interests
                  </Text>
                </View>
              </View>

              {interests.length ? (
                <View style={styles.aboutInterestsRow}>
                  {interests.map((interest, index) => (
                    <View
                      key={`${interest}-${index}`}
                      style={[
                        styles.aboutInterestPill,
                        {
                          backgroundColor: colors.disabledBackground,
                          borderColor: colors.border,
                        },
                      ]}
                    >
                      <Text
                        style={[
                          styles.aboutInterestText,
                          { color: colors.textPrimary },
                        ]}
                      >
                        {interest}
                      </Text>
                    </View>
                  ))}
                </View>
              ) : (
                <Text
                  style={[
                    styles.aboutCardDescription,
                    { color: colors.textSecondary },
                  ]}
                >
                  No interests added yet.
                </Text>
              )}
            </View>
          </View>
        ) : null}
        {!isOnline && posts.length > 0 ? (
          <View style={styles.profileWaitingForConnection}>
            <ActivityIndicator size="small" color={colors.primary} />
            <Text style={styles.profileWaitingForConnectionText}>
              Reconnect to load remaining posts and media.
            </Text>
          </View>
        ) : null}
      </ScrollView>

      <Modal
        visible={commentModalPostId !== null}
        animationType="slide"
        transparent
        statusBarTranslucent={Platform.OS === "android"}
        navigationBarTranslucent={Platform.OS === "android"}
        onRequestClose={closeComments}
      >
        <KeyboardAvoidingView
          style={styles.commentModalRoot}
          // Keep the composer above the keyboard on both platforms while the
          // bottom sheet remains anchored to the keyboard's top edge.
          behavior={Platform.OS === "ios" ? "padding" : "height"}
          keyboardVerticalOffset={0}
        >
          <Pressable
            style={styles.modalBackdropAbsolute}
            onPress={closeComments}
          />

          <View
            style={[
              styles.commentSheet,
              {
                backgroundColor: colors.surface,
                // Preserve the original partial-height sheet at the top while
                // keeping its lower edge flush with the modal/keyboard.
                minHeight: 0,
                paddingBottom: commentKeyboardVisible
                  ? 4
                  : Math.max(insets.bottom, 8),
              },
            ]}
          >
            <View
              style={[styles.sheetHandle, { backgroundColor: colors.border }]}
            />

            <View
              style={[
                styles.sheetHeader,
                { borderBottomColor: colors.divider },
              ]}
            >
              <View>
                <Text
                  style={[styles.sheetTitle, { color: colors.textPrimary }]}
                >
                  Comments
                </Text>
                <Text
                  style={[
                    styles.sheetSubtitle,
                    { color: colors.textSecondary },
                  ]}
                >
                  Continue the conversation
                </Text>
              </View>
              <Pressable onPress={closeComments} hitSlop={10}>
                <Ionicons name="close" size={24} color={colors.textSecondary} />
              </Pressable>
            </View>

            {commentLoading ? (
              <View style={styles.commentLoadingState}>
                <ActivityIndicator color={colors.primary} />
                <Text
                  style={[
                    styles.commentStateText,
                    { color: colors.textSecondary },
                  ]}
                >
                  Loading comments…
                </Text>
              </View>
            ) : commentTree.length ? (
              <ScrollView
                style={styles.commentsList}
                contentContainerStyle={styles.commentListContent}
                showsVerticalScrollIndicator={false}
                keyboardShouldPersistTaps="handled"
              >
                {commentTree.map((node) => (
                  <CommentNodeView
                    key={node.id}
                    node={node}
                    depth={0}
                    colors={colors}
                    currentUserId={currentUserId}
                    onReply={(comment) => {
                      setEditingCommentId(null);
                      setReplyTarget(comment);
                      setCommentText("");
                      focusCommentComposer();
                    }}
                    onLike={(comment, type) =>
                      void toggleCommentLike(comment, type ?? "like")
                    }
                    onShowLikes={(comment) =>
                      setReactionTarget({ kind: "comment", id: comment.id })
                    }
                    onPreviewImage={setCommentPreviewMedia}
                    onOptions={commentOptions}
                    onOpenProfile={openPersonProfile}
                    onViewAvatar={(uri, name) => openAvatarViewer(uri, name)}
                    isBlocked={isBlockedUser}
                    onHashtagPress={openProfileHashtag}
                  />
                ))}
              </ScrollView>
            ) : (
              <View style={styles.commentsEmpty}>
                <Ionicons
                  name="chatbubble-ellipses-outline"
                  size={38}
                  color={colors.textSecondary}
                />
                <Text
                  style={[styles.emptyTitle, { color: colors.textPrimary }]}
                >
                  No comments yet
                </Text>
                <Text
                  style={[
                    styles.emptyDescription,
                    { color: colors.textSecondary },
                  ]}
                >
                  Start the conversation.
                </Text>
              </View>
            )}

            {editingCommentId ? (
              <View
                style={[
                  styles.replyingBar,
                  {
                    backgroundColor: colors.background,
                    borderTopColor: colors.divider,
                  },
                ]}
              >
                <View style={styles.replyingBarTextWrap}>
                  <Ionicons
                    name="create-outline"
                    size={15}
                    color={colors.primary}
                  />
                  <Text
                    numberOfLines={1}
                    style={[
                      styles.replyingBarText,
                      { color: colors.textSecondary },
                    ]}
                  >
                    Editing your comment
                  </Text>
                </View>
                <Pressable
                  onPress={() => {
                    setEditingCommentId(null);
                    setCommentText("");
                  }}
                  hitSlop={8}
                >
                  <Ionicons
                    name="close-circle-outline"
                    size={20}
                    color={colors.textSecondary}
                  />
                </Pressable>
              </View>
            ) : null}
            {!editingCommentId && replyTarget ? (
              <View
                style={[
                  styles.replyingBar,
                  {
                    backgroundColor: colors.background,
                    borderTopColor: colors.divider,
                  },
                ]}
              >
                <View style={styles.replyingBarTextWrap}>
                  <Ionicons
                    name="return-down-forward-outline"
                    size={15}
                    color={colors.primary}
                  />
                  <Text
                    numberOfLines={1}
                    style={[
                      styles.replyingBarText,
                      { color: colors.textSecondary },
                    ]}
                  >
                    Replying to {replyTarget.authorName}
                  </Text>
                </View>
                <Pressable onPress={() => setReplyTarget(null)} hitSlop={8}>
                  <Ionicons
                    name="close-circle-outline"
                    size={20}
                    color={colors.textSecondary}
                  />
                </Pressable>
              </View>
            ) : null}

            {commentAttachmentDrafts.length > 0 || commentRecording ? (
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={{
                  paddingHorizontal: 14,
                  paddingVertical: 8,
                  gap: 8,
                  alignItems: "center",
                }}
                style={{ maxHeight: 82, backgroundColor: colors.surface }}
              >
                {commentAttachmentDrafts.map((attachment, index) =>
                  attachment.mediaType === "audio" ? (
                    <View
                      key={`${attachment.uri}-${index}`}
                      style={{ width: 292 }}
                    >
                      <CommentVoiceDraftPreview
                        uri={attachment.uri}
                        durationMs={attachment.durationMs}
                        colors={colors}
                        sending={commentSubmitting}
                        canSend={
                          (Boolean(commentText.trim()) ||
                            commentAttachmentDrafts.length > 0) &&
                          !commentSubmitting &&
                          !commentAttachmentBusy &&
                          !commentRecording
                        }
                        onDelete={() =>
                          setCommentAttachmentDrafts((current) =>
                            current.filter(
                              (_, itemIndex) => itemIndex !== index,
                            ),
                          )
                        }
                        onSend={() =>
                          void submitComment(commentAttachmentDrafts)
                        }
                      />
                    </View>
                  ) : (
                    <View
                      key={`${attachment.uri}-${index}`}
                      style={{
                        width: 58,
                        height: 58,
                        borderRadius: 9,
                        overflow: "hidden",
                        backgroundColor: colors.disabledBackground,
                        justifyContent: "center",
                      }}
                    >
                      <Image
                        source={{ uri: attachment.uri }}
                        style={{ width: 58, height: 58 }}
                        resizeMode="cover"
                      />
                      <Pressable
                        onPress={() =>
                          setCommentAttachmentDrafts((current) =>
                            current.filter(
                              (_, itemIndex) => itemIndex !== index,
                            ),
                          )
                        }
                        style={{
                          position: "absolute",
                          right: 3,
                          top: 3,
                          width: 20,
                          height: 20,
                          borderRadius: 10,
                          alignItems: "center",
                          justifyContent: "center",
                          backgroundColor: "rgba(0,0,0,0.68)",
                        }}
                        accessibilityRole="button"
                        accessibilityLabel={`Remove attachment ${index + 1}`}
                      >
                        <Ionicons name="close" size={13} color="#FFFFFF" />
                      </Pressable>
                      <View
                        style={{
                          position: "absolute",
                          left: 4,
                          bottom: 3,
                          paddingHorizontal: 4,
                          paddingVertical: 1,
                          borderRadius: 6,
                          backgroundColor: "rgba(0,0,0,0.62)",
                        }}
                      >
                        <Text
                          style={{
                            color: "#FFFFFF",
                            fontSize: 9,
                            fontWeight: "700",
                          }}
                        >
                          {index + 1}
                        </Text>
                      </View>
                    </View>
                  ),
                )}
                {commentRecording ? (
                  <View
                    style={{
                      flexDirection: "row",
                      alignItems: "center",
                      paddingHorizontal: 10,
                      paddingVertical: 8,
                      borderRadius: 20,
                      backgroundColor: "#FDE8E7",
                      gap: 7,
                    }}
                  >
                    <View
                      style={{
                        width: 8,
                        height: 8,
                        borderRadius: 4,
                        backgroundColor: "#E53935",
                      }}
                    />
                    <Text
                      style={{
                        color: "#D32F2F",
                        fontSize: 12,
                        fontWeight: "700",
                      }}
                    >
                      Recording {formatVoiceTime(commentRecordingSeconds)}
                    </Text>
                  </View>
                ) : null}
              </ScrollView>
            ) : null}

            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                paddingHorizontal: 14,
                paddingTop: 8,
                paddingBottom: 5,
                gap: 9,
                backgroundColor: colors.surface,
              }}
            >
              <Pressable
                onPress={() => void pickCommentImages()}
                disabled={
                  commentAttachmentBusy ||
                  commentImageAttachmentCount >= MAX_COMMENT_IMAGES ||
                  commentAttachmentDrafts.length >= MAX_COMMENT_ATTACHMENTS ||
                  commentSubmitting
                }
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 5,
                  paddingHorizontal: 11,
                  paddingVertical: 8,
                  borderRadius: 18,
                  backgroundColor: colors.background,
                  opacity:
                    commentAttachmentBusy ||
                    commentImageAttachmentCount >= MAX_COMMENT_IMAGES ||
                    commentAttachmentDrafts.length >= MAX_COMMENT_ATTACHMENTS
                      ? 0.45
                      : 1,
                }}
              >
                {commentAttachmentBusy ? (
                  <ActivityIndicator color={colors.primary} size="small" />
                ) : (
                  <Ionicons
                    name="image-outline"
                    size={17}
                    color={colors.primary}
                  />
                )}
                <Text
                  style={{
                    color: colors.textPrimary,
                    fontSize: 12,
                    fontWeight: "700",
                  }}
                >
                  Photo
                </Text>
              </Pressable>
              <Pressable
                onPress={() => void toggleCommentVoiceRecording()}
                disabled={commentSubmitting || commentAttachmentBusy}
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 5,
                  paddingHorizontal: 11,
                  paddingVertical: 8,
                  borderRadius: 18,
                  backgroundColor: commentRecording
                    ? "#FDE8E7"
                    : colors.background,
                }}
              >
                <Ionicons
                  name={commentRecording ? "stop-circle" : "mic-outline"}
                  size={17}
                  color={commentRecording ? "#D32F2F" : colors.primary}
                />
                <Text
                  style={{
                    color: commentRecording ? "#D32F2F" : colors.textPrimary,
                    fontSize: 12,
                    fontWeight: "700",
                  }}
                >
                  {commentRecording ? "Stop" : "Voice note"}
                </Text>
              </Pressable>
              <Text
                style={{
                  marginLeft: "auto",
                  color: colors.textSecondary,
                  fontSize: 11,
                }}
              >
                4 photos · 8 items max
              </Text>
            </View>

            <View
              style={[
                styles.commentComposer,
                {
                  backgroundColor: colors.background,
                  borderColor: colors.border,
                },
              ]}
            >
              <TextInput
                ref={commentInputRef}
                value={commentText}
                onChangeText={setCommentText}
                placeholder={
                  editingCommentId
                    ? "Edit your comment…"
                    : replyTarget
                      ? "Write a reply…"
                      : "Write a comment…"
                }
                placeholderTextColor={colors.textSecondary}
                multiline
                blurOnSubmit={false}
                returnKeyType="default"
                textAlignVertical="top"
                maxLength={1000}
                style={[styles.commentInput, { color: colors.textPrimary }]}
              />
              <Pressable
                disabled={
                  (!commentText.trim() &&
                    commentAttachmentDrafts.length === 0) ||
                  commentSubmitting ||
                  commentRecording
                }
                onPress={() => void submitComment(commentAttachmentDrafts)}
                style={[
                  styles.commentSend,
                  {
                    backgroundColor:
                      (commentText.trim() ||
                        commentAttachmentDrafts.length > 0) &&
                      !commentSubmitting &&
                      !commentRecording
                        ? colors.primary
                        : colors.disabledBackground,
                  },
                ]}
              >
                {commentSubmitting ? (
                  <ActivityIndicator color="#FFFFFF" size="small" />
                ) : (
                  <Ionicons
                    name={editingCommentId ? "checkmark" : "send"}
                    size={18}
                    color={
                      commentText.trim() || commentAttachmentDrafts.length > 0
                        ? "#FFFFFF"
                        : colors.disabledText
                    }
                  />
                )}
              </Pressable>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      <ReactionPeopleSheet
        visible={reactionTarget !== null}
        kind={reactionTarget?.kind ?? "post"}
        targetId={reactionTarget?.id ?? null}
        reactionCounts={
          reactionTarget?.kind === "comment"
            ? (postComments.find((comment) => comment.id === reactionTarget.id)
                ?.reactionCounts ?? emptyReactionCounts())
            : (posts.find((post) => post.id === reactionTarget?.id)
                ?.reactionCounts ?? emptyReactionCounts())
        }
        colors={colors}
        bottomInset={insets.bottom}
        onClose={() => setReactionTarget(null)}
        onOpenProfile={openPersonProfile}
        onViewAvatar={(uri, name) => openAvatarViewer(uri, name)}
        isBlocked={isBlockedUser}
        resolveAvatar={(path) => resolvePrivateUrl(PROFILE_BUCKET, path)}
      />

      {commentPreviewMedia ? (
        <Modal
          visible={Boolean(commentPreviewMedia)}
          animationType="fade"
          presentationStyle="fullScreen"
          statusBarTranslucent
          onRequestClose={() => setCommentPreviewMedia(null)}
        >
          <View
            style={{
              flex: 1,
              backgroundColor: "rgba(0,0,0,0.97)",
              alignItems: "center",
              justifyContent: "center",
              paddingHorizontal: 12,
              paddingTop: Platform.OS === "ios" ? 48 : 30,
              paddingBottom: 34,
            }}
          >
            <Image
              source={{ uri: commentPreviewMedia.url }}
              resizeMode="contain"
              style={{ width: "100%", height: "78%" }}
              accessibilityLabel="Full-size comment image preview"
            />
            <Pressable
              onPress={() => setCommentPreviewMedia(null)}
              hitSlop={12}
              accessibilityRole="button"
              accessibilityLabel="Close image preview"
              style={{
                position: "absolute",
                top: Platform.OS === "ios" ? 48 : 30,
                right: 20,
                width: 42,
                height: 42,
                borderRadius: 22,
                alignItems: "center",
                justifyContent: "center",
                backgroundColor: "rgba(255,255,255,0.16)",
              }}
            >
              <Ionicons name="close" size={25} color="#FFFFFF" />
            </Pressable>
            <View
              style={{
                position: "absolute",
                left: 18,
                right: 18,
                bottom: 40,
                flexDirection: "row",
                justifyContent: "center",
                gap: 12,
              }}
            >
              <Pressable
                onPress={() => void handleSaveCommentPreviewImage()}
                disabled={savingCommentPreviewImage}
                accessibilityRole="button"
                accessibilityLabel="Download image to photo gallery"
                style={{
                  minHeight: 44,
                  paddingHorizontal: 20,
                  borderRadius: 23,
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: 8,
                  backgroundColor: "#FFFFFF",
                  opacity: savingCommentPreviewImage ? 0.7 : 1,
                }}
              >
                {savingCommentPreviewImage ? (
                  <ActivityIndicator color="#111827" size="small" />
                ) : (
                  <Ionicons name="download-outline" size={18} color="#111827" />
                )}
                <Text
                  style={{ color: "#111827", fontSize: 13, fontWeight: "800" }}
                >
                  {savingCommentPreviewImage ? "Saving…" : "Download"}
                </Text>
              </Pressable>
              <Pressable
                onPress={() => setCommentPreviewMedia(null)}
                accessibilityRole="button"
                accessibilityLabel="Cancel image preview"
                style={{
                  minHeight: 44,
                  paddingHorizontal: 20,
                  borderRadius: 23,
                  alignItems: "center",
                  justifyContent: "center",
                  backgroundColor: "rgba(255,255,255,0.16)",
                  borderWidth: 1,
                  borderColor: "rgba(255,255,255,0.4)",
                }}
              >
                <Text
                  style={{ color: "#FFFFFF", fontSize: 13, fontWeight: "800" }}
                >
                  Cancel
                </Text>
              </Pressable>
            </View>
          </View>
        </Modal>
      ) : null}

      <Modal
        visible={likesModalPostId !== null}
        animationType="slide"
        transparent
        statusBarTranslucent
        onRequestClose={() => setLikesModalPostId(null)}
      >
        <View style={styles.modalRoot}>
          <Pressable
            style={styles.modalBackdropAbsolute}
            onPress={() => setLikesModalPostId(null)}
          />
          <View
            style={[
              styles.peopleSheet,
              {
                backgroundColor: colors.surface,
                paddingBottom: Math.max(insets.bottom, 10),
              },
            ]}
          >
            <View
              style={[styles.sheetHandle, { backgroundColor: colors.border }]}
            />
            <View
              style={[
                styles.sheetHeader,
                { borderBottomColor: colors.divider, borderBottomWidth: 1 },
              ]}
            >
              <View>
                <Text
                  style={[styles.sheetTitle, { color: colors.textPrimary }]}
                >
                  People who liked this post
                </Text>
                <Text
                  style={[
                    styles.sheetSubtitle,
                    { color: colors.textSecondary },
                  ]}
                >
                  {formatCompactCount(likesModalPost?.likes ?? 0)} likes
                </Text>
              </View>
              <Pressable onPress={() => setLikesModalPostId(null)} hitSlop={10}>
                <Ionicons name="close" size={24} color={colors.textSecondary} />
              </Pressable>
            </View>
            <ScrollView
              style={{ flexGrow: 0, maxHeight: "75%" }}
              showsVerticalScrollIndicator={false}
              contentContainerStyle={{ paddingBottom: 16 }}
              onScroll={(event) => {
                const { contentOffset, contentSize, layoutMeasurement } =
                  event.nativeEvent;
                const nearBottom =
                  contentOffset.y + layoutMeasurement.height >=
                  contentSize.height - 100;
                if (
                  nearBottom &&
                  likesHasMore &&
                  !likesLoading &&
                  likesModalPostId
                ) {
                  void loadPostLikesPage(likesModalPostId, likesOffset, false);
                }
              }}
              scrollEventThrottle={250}
            >
              {likePeople.map((person) => (
                <View
                  key={person.id}
                  style={[
                    styles.personRow,
                    {
                      borderBottomColor: colors.divider,
                      opacity: isBlockedUser(person.id) ? 0.5 : 1,
                    },
                  ]}
                >
                  {person.avatarUrl ? (
                    <Pressable
                      disabled={isBlockedUser(person.id)}
                      onPress={() =>
                        openAvatarViewer(
                          person.avatarUrl,
                          person.name + "'s profile picture",
                        )
                      }
                      accessibilityRole="button"
                      accessibilityLabel={
                        "View " + person.name + "'s profile picture"
                      }
                    >
                      <Image
                        source={{ uri: person.avatarUrl }}
                        style={styles.personAvatar}
                        resizeMode="cover"
                      />
                    </Pressable>
                  ) : (
                    <Pressable
                      disabled={isBlockedUser(person.id)}
                      onPress={() => {
                        setLikesModalPostId(null);
                        openPersonProfile(person.id);
                      }}
                      style={[
                        styles.personAvatar,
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
                    </Pressable>
                  )}
                  <Pressable
                    disabled={isBlockedUser(person.id)}
                    onPress={() => {
                      setLikesModalPostId(null);
                      openPersonProfile(person.id);
                    }}
                    style={styles.personInfo}
                    accessibilityRole="button"
                    accessibilityLabel={"Open " + person.name + "'s profile"}
                  >
                    <Text
                      numberOfLines={1}
                      style={[styles.personName, { color: colors.textPrimary }]}
                    >
                      {person.name}
                    </Text>
                    {person.username ? (
                      <Text
                        numberOfLines={1}
                        style={[
                          styles.personUsername,
                          { color: colors.textSecondary },
                        ]}
                      >
                        @{person.username}
                      </Text>
                    ) : null}
                  </Pressable>
                  <Ionicons name="heart" size={18} color="#E05272" />
                </View>
              ))}
              {likesLoading ? (
                <View style={styles.peopleLoading}>
                  <ActivityIndicator color={colors.primary} />
                </View>
              ) : null}
              {!likesLoading && likePeople.length === 0 ? (
                <View style={styles.peopleEmpty}>
                  <Ionicons
                    name="heart-outline"
                    size={40}
                    color={colors.textSecondary}
                  />
                  <Text
                    style={[styles.emptyTitle, { color: colors.textPrimary }]}
                  >
                    No public likes to show
                  </Text>
                  <Text
                    style={[
                      styles.emptyDescription,
                      { color: colors.textSecondary },
                    ]}
                  >
                    The total likes count includes people who chose not to show
                    their identity.
                  </Text>
                </View>
              ) : null}
              {!likesLoading && likesHasMore ? (
                <Pressable
                  onPress={() =>
                    likesModalPostId &&
                    void loadPostLikesPage(likesModalPostId, likesOffset, false)
                  }
                  style={{ paddingVertical: 14, alignItems: "center" }}
                >
                  <Text style={{ color: colors.primary, fontWeight: "700" }}>
                    Load more
                  </Text>
                </Pressable>
              ) : null}
            </ScrollView>
          </View>
        </View>
      </Modal>

      {connectivityNotice && !mediaViewer ? (
        <ConnectivityNoticeView
          notice={connectivityNotice}
          bottomOffset={Math.max(12, insets.bottom + 62)}
        />
      ) : null}

      <CommentLikersSheet
        visible={commentLikersId !== null}
        commentId={commentLikersId}
        likesCount={
          postComments.find((comment) => comment.id === commentLikersId)
            ?.likes ?? 0
        }
        colors={colors}
        bottomInset={insets.bottom}
        onClose={() => setCommentLikersId(null)}
        onOpenProfile={openPersonProfile}
        onViewAvatar={(uri, name) => openAvatarViewer(uri, name)}
        isBlocked={isCommentLikerBlocked}
        resolveAvatar={(path) => resolvePrivateUrl(PROFILE_BUCKET, path)}
      />

      <PostMediaViewer
        visible={mediaViewer !== null && Boolean(mediaViewerPost)}
        post={mediaViewerPost}
        initialIndex={mediaViewer?.index ?? 0}
        autoPlay={Boolean(mediaViewer?.autoPlay)}
        colors={colors}
        isOnline={isOnline}
        retryVersion={mediaRetryVersion}
        connectivityNotice={connectivityNotice}
        onClose={() => {
          setMediaViewer(null);
          setMediaViewerPostOverride(null);
        }}
        onShareMedia={(uri, mediaType, path) =>
          void sharePostMedia(uri, mediaType, path)
        }
      />

      <Modal
        visible={avatarViewer !== null}
        transparent
        animationType="fade"
        onRequestClose={() => setAvatarViewer(null)}
        statusBarTranslucent
      >
        <View
          style={{
            flex: 1,
            backgroundColor: "#08090C",
            alignItems: "center",
            justifyContent: "center",
            paddingHorizontal: 12,
            paddingVertical: 28,
          }}
        >
          {avatarViewer ? (
            <Image
              source={{ uri: avatarViewer.uri }}
              resizeMode="contain"
              style={{ width: "100%", height: "82%" }}
              accessibilityLabel={avatarViewer.name}
              fadeDuration={0}
            />
          ) : null}
          <Pressable
            onPress={() => setAvatarViewer(null)}
            hitSlop={12}
            accessibilityRole="button"
            accessibilityLabel="Close profile picture"
            style={{
              position: "absolute",
              top: Platform.OS === "ios" ? 54 : 26,
              right: 18,
              width: 42,
              height: 42,
              borderRadius: 22,
              alignItems: "center",
              justifyContent: "center",
              backgroundColor: "rgba(255,255,255,0.16)",
            }}
          >
            <Ionicons name="close" size={25} color="#FFFFFF" />
          </Pressable>
        </View>
      </Modal>

      <Modal
        visible={shareModalPostId !== null}
        animationType="slide"
        transparent
        onRequestClose={closeShareModal}
      >
        <View style={styles.shareModalRoot}>
          <Pressable
            style={styles.shareModalBackdrop}
            onPress={closeShareModal}
          />
          <View
            style={[styles.shareSheet, { backgroundColor: colors.surface }]}
          >
            <View style={styles.sheetHeader}>
              <View style={styles.shareSheetTitleWrap}>
                {shareMode !== "menu" ? (
                  <Pressable
                    onPress={() => setShareMode("menu")}
                    hitSlop={8}
                    style={styles.shareBackButton}
                  >
                    <Ionicons
                      name="chevron-back"
                      size={22}
                      color={colors.textPrimary}
                    />
                  </Pressable>
                ) : null}
                <View style={styles.shareSheetTitleTextWrap}>
                  <Text
                    style={[styles.sheetTitle, { color: colors.textPrimary }]}
                  >
                    {shareMode === "menu"
                      ? "Share"
                      : shareMode === "reshare"
                        ? "Reshare post"
                        : shareMode === "room"
                          ? "Share to a room"
                          : "Share as a message"}
                  </Text>
                  <Text
                    numberOfLines={1}
                    style={[
                      styles.shareSheetSubtitle,
                      { color: colors.textSecondary },
                    ]}
                  >
                    {shareMode === "menu"
                      ? "Choose how you want to share this post"
                      : shareMode === "reshare"
                        ? "Choose how to reshare this post"
                        : shareMode === "room"
                          ? "Select a room you are currently in"
                          : "Select a person from your direct messages"}
                  </Text>
                </View>
              </View>
              <Pressable onPress={closeShareModal} hitSlop={10}>
                <Ionicons name="close" size={24} color={colors.textSecondary} />
              </Pressable>
            </View>

            {shareMode === "menu" ? (
              <View style={styles.shareOptionList}>
                <ShareOption
                  icon="create-outline"
                  title="Share as a post"
                  description="Publish the post to your profile with its content and media."
                  colors={colors}
                  disabled={shareSubmitting}
                  onPress={() => setShareMode("reshare")}
                />
                <ShareOption
                  icon="radio-outline"
                  title="Share to a room"
                  description="Send the post, image or video into a room you joined."
                  colors={colors}
                  disabled={shareSubmitting}
                  onPress={() => {
                    setShareMode("room");
                    void loadShareRooms();
                  }}
                />
                <ShareOption
                  icon="chatbubble-ellipses-outline"
                  title="Share as a message"
                  description="Send it privately to someone in your direct messages."
                  colors={colors}
                  disabled={shareSubmitting}
                  onPress={() => {
                    setShareMode("message");
                    void loadDirectShareTargets();
                  }}
                />
                <ShareOption
                  icon="link-outline"
                  title="Copy link"
                  description="Copy a direct 1Go app link to this post."
                  colors={colors}
                  disabled={shareSubmitting}
                  onPress={() => {
                    const post = posts.find(
                      (item) => item.id === shareModalPostId,
                    );
                    if (post) void copyPostLink(post);
                  }}
                />
                <ShareOption
                  icon="ellipsis-horizontal-circle-outline"
                  title="More"
                  description="Use your device sharing options."
                  colors={colors}
                  disabled={shareSubmitting}
                  onPress={() => {
                    const post = posts.find(
                      (item) => item.id === shareModalPostId,
                    );
                    if (post) void shareMore(post);
                  }}
                />
              </View>
            ) : shareMode === "reshare" ? (
              <View style={styles.shareOptionList}>
                <ShareOption
                  icon="create-outline"
                  title="Share as a new post"
                  description="Edit a copy before publishing."
                  colors={colors}
                  disabled={shareSubmitting}
                  onPress={() => {
                    const post = posts.find(
                      (item) => item.id === shareModalPostId,
                    );
                    if (post) shareAsPost(post);
                  }}
                />
                <ShareOption
                  icon="repeat-outline"
                  title="Share original post"
                  description="Share the original post with optional commentary."
                  colors={colors}
                  disabled={shareSubmitting}
                  onPress={() => {
                    const post = posts.find(
                      (item) => item.id === shareModalPostId,
                    );
                    if (post) shareAsOriginalPost(post);
                  }}
                />
              </View>
            ) : shareMode === "room" ? (
              <ScrollView
                style={styles.shareDestinationList}
                showsVerticalScrollIndicator={false}
              >
                {directShareLoading ? (
                  <View style={styles.shareLoadingState}>
                    <ActivityIndicator color={colors.primary} />
                    <Text
                      style={[
                        styles.shareLoadingText,
                        { color: colors.textSecondary },
                      ]}
                    >
                      Loading your rooms…
                    </Text>
                  </View>
                ) : shareRooms.length ? (
                  shareRooms.map((room) => (
                    <Pressable
                      key={room.id}
                      disabled={shareSubmitting}
                      onPress={() => {
                        const post = posts.find(
                          (item) => item.id === shareModalPostId,
                        );
                        if (post) void shareToRoom(post, room.id);
                      }}
                      style={[
                        styles.shareDestinationRow,
                        { borderBottomColor: colors.divider },
                      ]}
                    >
                      <Image
                        source={
                          room.imageUrl
                            ? { uri: room.imageUrl }
                            : FALLBACK_AVATAR
                        }
                        style={styles.shareDestinationAvatar}
                        fadeDuration={0}
                      />
                      <View style={styles.shareDestinationTextWrap}>
                        <Text
                          numberOfLines={1}
                          style={[
                            styles.shareDestinationName,
                            { color: colors.textPrimary },
                          ]}
                        >
                          {room.name}
                        </Text>
                        <Text
                          numberOfLines={1}
                          style={[
                            styles.shareDestinationMeta,
                            { color: colors.textSecondary },
                          ]}
                        >
                          {room.people}{" "}
                          {room.people === 1 ? "person" : "people"}
                        </Text>
                      </View>
                      <Ionicons
                        name="send-outline"
                        size={20}
                        color={colors.primary}
                      />
                    </Pressable>
                  ))
                ) : (
                  <ShareEmptyState
                    icon="radio-outline"
                    title="No rooms yet"
                    text="Join a room before sharing a post there."
                    colors={colors}
                  />
                )}
              </ScrollView>
            ) : (
              <ScrollView
                style={styles.shareDestinationList}
                showsVerticalScrollIndicator={false}
              >
                {directShareLoading ? (
                  <View style={styles.shareLoadingState}>
                    <ActivityIndicator color={colors.primary} />
                    <Text
                      style={[
                        styles.shareLoadingText,
                        { color: colors.textSecondary },
                      ]}
                    >
                      Loading your messages…
                    </Text>
                  </View>
                ) : directShareTargets.length ? (
                  directShareTargets.map((target) => (
                    <Pressable
                      key={target.userId}
                      disabled={shareSubmitting}
                      onPress={() => {
                        const post = posts.find(
                          (item) => item.id === shareModalPostId,
                        );
                        if (post) void shareToMessage(post, target);
                      }}
                      style={[
                        styles.shareDestinationRow,
                        { borderBottomColor: colors.divider },
                      ]}
                    >
                      <Image
                        source={
                          target.avatarUrl
                            ? { uri: target.avatarUrl }
                            : FALLBACK_AVATAR
                        }
                        style={styles.shareDestinationAvatar}
                        fadeDuration={0}
                      />
                      <View style={styles.shareDestinationTextWrap}>
                        <Text
                          numberOfLines={1}
                          style={[
                            styles.shareDestinationName,
                            { color: colors.textPrimary },
                          ]}
                        >
                          {target.name}
                        </Text>
                        <Text
                          numberOfLines={1}
                          style={[
                            styles.shareDestinationMeta,
                            { color: colors.textSecondary },
                          ]}
                        >
                          {target.username
                            ? `@${target.username}`
                            : "Direct message"}
                        </Text>
                      </View>
                      <Ionicons
                        name="send-outline"
                        size={20}
                        color={colors.primary}
                      />
                    </Pressable>
                  ))
                ) : (
                  <ShareEmptyState
                    icon="chatbubble-ellipses-outline"
                    title="No direct messages"
                    text="Start a direct conversation before sharing a post privately."
                    colors={colors}
                  />
                )}
              </ScrollView>
            )}
          </View>
        </View>
      </Modal>

      <Modal
        visible={peopleModal !== null}
        transparent
        animationType="slide"
        onRequestClose={() => setPeopleModal(null)}
      >
        <View style={styles.modalRoot}>
          <Pressable
            style={styles.modalBackdrop}
            onPress={() => setPeopleModal(null)}
          />

          <View
            style={[
              styles.profilePeopleSheet,
              {
                backgroundColor: colors.surface,
                height: "78%",
                minHeight: "42%",
                maxHeight: "82%",
                paddingBottom: Math.max(insets.bottom, 10),
                flexDirection: "column",
              },
            ]}
          >
            <View style={[styles.sheetHeader, { paddingBottom: 10 }]}>
              <View>
                <Text
                  style={[styles.sheetTitle, { color: colors.textPrimary }]}
                >
                  {peopleModal === "followers" ? "Followers" : "Following"}
                </Text>
                <Text
                  style={[
                    styles.peopleCountHint,
                    { color: colors.textSecondary },
                  ]}
                >
                  {people.length} people
                </Text>
              </View>

              <Pressable onPress={() => setPeopleModal(null)} hitSlop={10}>
                <Ionicons name="close" size={24} color={colors.textSecondary} />
              </Pressable>
            </View>

            {peopleLoading ? (
              <View style={styles.peopleLoading}>
                <ActivityIndicator size="small" color={colors.primary} />
                <Text
                  style={[
                    styles.profilePeopleLoadingText,
                    { color: colors.textSecondary },
                  ]}
                >
                  Loading…
                </Text>
              </View>
            ) : people.length ? (
              <ScrollView
                style={{ flex: 1, minHeight: 0 }}
                contentContainerStyle={{ paddingBottom: 22, flexGrow: 1 }}
                nestedScrollEnabled
                keyboardShouldPersistTaps="handled"
                showsVerticalScrollIndicator={false}
              >
                {people.map((person) => {
                  const blocked = isBlockedUser(person.id);
                  return (
                    <View
                      key={person.id}
                      style={[
                        styles.personRow,
                        {
                          borderBottomColor: colors.divider,
                          opacity: blocked ? 0.5 : 1,
                          minHeight: 70,
                        },
                      ]}
                    >
                      <Pressable
                        disabled={blocked || !person.avatarUrl}
                        onPress={() => {
                          if (!person.avatarUrl) return;
                          setPeopleModal(null);
                          openAvatarViewer(
                            person.avatarUrl,
                            `${person.name}'s profile picture`,
                          );
                        }}
                        accessibilityRole="button"
                        accessibilityLabel={`View ${person.name}'s profile picture`}
                        hitSlop={4}
                      >
                        {person.avatarUrl ? (
                          <Image
                            source={{ uri: person.avatarUrl }}
                            style={styles.personAvatar}
                            resizeMode="cover"
                            fadeDuration={0}
                          />
                        ) : (
                          <View
                            style={[
                              styles.personAvatar,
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
                        disabled={blocked}
                        onPress={() => {
                          setPeopleModal(null);
                          openPersonProfile(person.id);
                        }}
                        style={[
                          styles.personInfo,
                          { flex: 1, minWidth: 0, paddingVertical: 5 },
                        ]}
                        accessibilityRole="button"
                        accessibilityLabel={`Open ${person.name}'s profile`}
                      >
                        <Text
                          numberOfLines={1}
                          style={[
                            styles.personName,
                            { color: colors.textPrimary },
                          ]}
                        >
                          {person.name}
                        </Text>
                        {person.username ? (
                          <Text
                            numberOfLines={1}
                            style={[
                              styles.personUsername,
                              { color: colors.textSecondary },
                            ]}
                          >
                            @{normalizeUsername(person.username)}
                          </Text>
                        ) : null}
                      </Pressable>
                      <Pressable
                        disabled={blocked}
                        onPress={() => {
                          setPeopleModal(null);
                          openPersonProfile(person.id);
                        }}
                        style={{
                          minWidth: 32,
                          minHeight: 44,
                          alignItems: "center",
                          justifyContent: "center",
                        }}
                        accessibilityRole="button"
                        accessibilityLabel={`Open ${person.name}'s profile`}
                      >
                        <Ionicons
                          name="chevron-forward"
                          size={19}
                          color={colors.textSecondary}
                        />
                      </Pressable>
                    </View>
                  );
                })}
              </ScrollView>
            ) : (
              <View style={[styles.peopleEmpty, { minHeight: 240 }]}>
                <Ionicons
                  name="people-outline"
                  size={40}
                  color={colors.textSecondary}
                />
                <Text
                  style={[styles.emptyTitle, { color: colors.textPrimary }]}
                >
                  {peopleModal === "followers"
                    ? "No followers yet"
                    : "Not following anyone yet"}
                </Text>
                <Text
                  style={[
                    styles.emptyDescription,
                    { color: colors.textSecondary },
                  ]}
                >
                  {peopleModal === "followers"
                    ? "People who follow this person will appear here."
                    : "People this person follows will appear here."}
                </Text>
              </View>
            )}
          </View>
        </View>
      </Modal>

      <Modal
        visible={moreVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setMoreVisible(false)}
      >
        <Pressable
          style={styles.moreBackdrop}
          onPress={() => setMoreVisible(false)}
        >
          <View
            style={[
              styles.moreMenu,
              { backgroundColor: colors.surface, borderColor: colors.border },
            ]}
          >
            <Pressable
              onPress={() => {
                setMoreVisible(false);
                showInAppDialog("Username", username(profile));
              }}
              style={styles.moreItem}
            >
              <Ionicons
                name="at-outline"
                size={20}
                color={colors.textPrimary}
              />
              <Text
                style={[styles.moreItemText, { color: colors.textPrimary }]}
              >
                View username
              </Text>
            </Pressable>
            <Pressable
              onPress={() => void shareProfile()}
              style={styles.moreItem}
            >
              <Ionicons
                name="share-social-outline"
                size={20}
                color={colors.textPrimary}
              />
              <Text
                style={[styles.moreItemText, { color: colors.textPrimary }]}
              >
                Share profile
              </Text>
            </Pressable>
            <Pressable
              onPress={() => void copyProfileLink()}
              style={styles.moreItem}
            >
              <Ionicons
                name="link-outline"
                size={20}
                color={colors.textPrimary}
              />
              <Text
                style={[styles.moreItemText, { color: colors.textPrimary }]}
              >
                Copy profile link
              </Text>
            </Pressable>
            <Pressable
              onPress={() => void toggleMessageRestriction()}
              style={styles.moreItem}
            >
              <Ionicons
                name="chatbubble-ellipses-outline"
                size={20}
                color={
                  messageRestrictedByMe ? colors.primary : colors.textPrimary
                }
              />
              <Text
                style={[styles.moreItemText, { color: colors.textPrimary }]}
              >
                {messageRestrictedByMe ? "Allow messages" : "Restrict messages"}
              </Text>
            </Pressable>
            <Pressable
              onPress={() =>
                showInAppDialog(
                  "Report profile",
                  "Why are you reporting this profile?",
                  [
                    { text: "Spam", onPress: () => reportProfile("Spam") },
                    {
                      text: "Harassment or bullying",
                      onPress: () => reportProfile("Harassment or bullying"),
                    },
                    {
                      text: "Inappropriate content",
                      onPress: () => reportProfile("Inappropriate content"),
                    },
                    { text: "Other", onPress: () => reportProfile("Other") },
                    { text: "Cancel", style: "cancel" },
                  ],
                )
              }
              style={styles.moreItem}
            >
              <Ionicons
                name="flag-outline"
                size={20}
                color={colors.textPrimary}
              />
              <Text
                style={[styles.moreItemText, { color: colors.textPrimary }]}
              >
                Report
              </Text>
            </Pressable>
            <Pressable onPress={blockProfile} style={styles.moreItem}>
              <Ionicons name="ban-outline" size={20} color="#dc2626" />
              <Text style={[styles.moreItemText, { color: "#dc2626" }]}>
                {blockedByMe ? "Blocked" : "Block"}
              </Text>
            </Pressable>
          </View>
        </Pressable>
      </Modal>

      <Modal
        visible={inAppDialog !== null}
        transparent
        animationType="slide"
        statusBarTranslucent={Platform.OS === "android"}
        navigationBarTranslucent={Platform.OS === "android"}
        onRequestClose={closeInAppDialog}
      >
        <View style={styles.inAppDialogRoot}>
          <Pressable
            style={styles.inAppDialogBackdrop}
            onPress={closeInAppDialog}
            accessibilityRole="button"
            accessibilityLabel="Close notification"
          />
          <View
            style={[
              styles.inAppDialogSheet,
              {
                backgroundColor: colors.surface,
                borderColor: colors.border,
                paddingBottom: Math.max(insets.bottom, 16),
              },
            ]}
          >
            <View
              style={[
                styles.inAppDialogHandle,
                { backgroundColor: colors.border },
              ]}
            />
            <View style={styles.inAppDialogHeader}>
              <View
                style={[
                  styles.inAppDialogLeadIcon,
                  { backgroundColor: colors.disabledBackground },
                ]}
              >
                <Ionicons
                  name={
                    inAppDialog?.title.toLowerCase().includes("report")
                      ? "flag-outline"
                      : inAppDialog?.title.toLowerCase().includes("block")
                        ? "shield-checkmark-outline"
                        : inAppDialog?.title.toLowerCase().includes("fail") ||
                            inAppDialog?.title
                              .toLowerCase()
                              .includes("unable") ||
                            inAppDialog?.title
                              .toLowerCase()
                              .includes("could not")
                          ? "alert-circle-outline"
                          : "information-circle-outline"
                  }
                  size={23}
                  color={colors.primary}
                />
              </View>
              <View style={styles.inAppDialogHeadingWrap}>
                <Text
                  style={[
                    styles.inAppDialogTitle,
                    { color: colors.textPrimary },
                  ]}
                >
                  {inAppDialog?.title ?? ""}
                </Text>
                {inAppDialog?.message ? (
                  <Text
                    style={[
                      styles.inAppDialogMessage,
                      { color: colors.textSecondary },
                    ]}
                  >
                    {inAppDialog.message}
                  </Text>
                ) : null}
              </View>
              <Pressable
                onPress={closeInAppDialog}
                hitSlop={10}
                style={[
                  styles.inAppDialogClose,
                  { backgroundColor: colors.background },
                ]}
                accessibilityRole="button"
                accessibilityLabel="Close"
              >
                <Ionicons name="close" size={18} color={colors.textSecondary} />
              </Pressable>
            </View>

            <View style={styles.inAppDialogActions}>
              {inAppDialog?.buttons.map((button, index) => {
                const destructive = button.style === "destructive";
                const cancel = button.style === "cancel";
                const singleButton = inAppDialog.buttons.length === 1;

                return (
                  <Pressable
                    key={`${button.text}-${index}`}
                    onPress={() => {
                      closeInAppDialog();
                      button.onPress?.();
                    }}
                    style={({ pressed }) => [
                      singleButton
                        ? styles.inAppDialogPrimaryButton
                        : styles.inAppDialogAction,
                      singleButton
                        ? { backgroundColor: colors.primary }
                        : {
                            backgroundColor: colors.background,
                            borderColor: colors.border,
                          },
                      pressed ? { opacity: 0.78 } : null,
                    ]}
                    accessibilityRole="button"
                  >
                    {singleButton ? (
                      <Text style={styles.inAppDialogPrimaryButtonText}>
                        {button.text}
                      </Text>
                    ) : (
                      <>
                        <View
                          style={[
                            styles.inAppDialogActionIcon,
                            {
                              backgroundColor: destructive
                                ? "rgba(220,38,38,0.10)"
                                : colors.disabledBackground,
                            },
                          ]}
                        >
                          <Ionicons
                            name={
                              destructive
                                ? "trash-outline"
                                : cancel
                                  ? "close-circle-outline"
                                  : button.text.toLowerCase().includes("report")
                                    ? "flag-outline"
                                    : "chevron-forward-circle-outline"
                            }
                            size={20}
                            color={destructive ? "#DC2626" : colors.primary}
                          />
                        </View>
                        <Text
                          style={[
                            styles.inAppDialogActionText,
                            {
                              color: destructive
                                ? "#DC2626"
                                : colors.textPrimary,
                            },
                          ]}
                        >
                          {button.text}
                        </Text>
                        <Ionicons
                          name="chevron-forward"
                          size={16}
                          color={colors.textSecondary}
                        />
                      </>
                    )}
                  </Pressable>
                );
              })}
            </View>
          </View>
        </View>
      </Modal>

      <Modal
        visible={profileActionSheet !== null}
        animationType="slide"
        transparent
        statusBarTranslucent={Platform.OS === "android"}
        navigationBarTranslucent={Platform.OS === "android"}
        onRequestClose={() => setProfileActionSheet(null)}
      >
        <View style={styles.profileActionModalRoot}>
          <Pressable
            style={styles.profileActionModalBackdrop}
            onPress={() => setProfileActionSheet(null)}
            accessibilityRole="button"
            accessibilityLabel="Close action menu"
          />
          <View
            style={[
              styles.profileActionSheet,
              {
                backgroundColor: colors.surface,
                borderColor: colors.border,
                paddingBottom: Math.max(insets.bottom, 16),
              },
            ]}
          >
            <View
              style={[
                styles.profileActionSheetHandle,
                { backgroundColor: colors.border },
              ]}
            />
            <View style={styles.profileActionSheetHeader}>
              <View style={styles.profileActionSheetHeadingWrap}>
                <Text
                  style={[
                    styles.profileActionSheetTitle,
                    { color: colors.textPrimary },
                  ]}
                >
                  {profileActionSheetTitle}
                </Text>
                <Text
                  style={[
                    styles.profileActionSheetSubtitle,
                    { color: colors.textSecondary },
                  ]}
                >
                  {profileActionSheetSubtitle}
                </Text>
              </View>
              <Pressable
                onPress={() => setProfileActionSheet(null)}
                hitSlop={10}
                style={[
                  styles.profileActionSheetClose,
                  { backgroundColor: colors.background },
                ]}
                accessibilityRole="button"
                accessibilityLabel="Close"
              >
                <Ionicons name="close" size={19} color={colors.textSecondary} />
              </Pressable>
            </View>

            {profileActionSheet?.kind === "post-options" ? (
              <View style={styles.profileActionSheetOptions}>
                {profileId === currentUserId ? (
                  <>
                    <ProfileActionOption
                      icon="eye-off-outline"
                      title="Hide post"
                      description="Remove this post from your view."
                      colors={colors}
                      onPress={() => {
                        const post = profileActionSheet.post;
                        setProfileActionSheet(null);
                        void hidePost(post);
                      }}
                    />
                    <ProfileActionOption
                      icon="trash-outline"
                      title="Delete post"
                      description="Permanently remove this post."
                      danger
                      colors={colors}
                      onPress={() =>
                        setProfileActionSheet({
                          kind: "delete-post-confirm",
                          post: profileActionSheet.post,
                        })
                      }
                    />
                  </>
                ) : (
                  <>
                    <ProfileActionOption
                      icon={
                        profileActionSheet.post.savedByMe
                          ? "bookmark"
                          : "bookmark-outline"
                      }
                      title={
                        profileActionSheet.post.savedByMe
                          ? "Remove saved post"
                          : "Save post"
                      }
                      description="Keep this post in your private saved collection."
                      colors={colors}
                      onPress={() => {
                        const post = profileActionSheet.post;
                        setProfileActionSheet(null);
                        void toggleSavedPost(post);
                      }}
                    />
                    <ProfileActionOption
                      icon="flag-outline"
                      title="Report post"
                      description="Tell us about content that breaks our rules."
                      colors={colors}
                      onPress={() => reportPost(profileActionSheet.post)}
                    />
                    <ProfileActionOption
                      icon="eye-off-outline"
                      title="Hide post"
                      description="Remove this post from your view."
                      colors={colors}
                      onPress={() => {
                        const post = profileActionSheet.post;
                        setProfileActionSheet(null);
                        void hidePost(post);
                      }}
                    />
                  </>
                )}
                <ProfileActionOption
                  icon="close-circle-outline"
                  title="Cancel"
                  description="Return to the feed."
                  colors={colors}
                  onPress={() => setProfileActionSheet(null)}
                />
              </View>
            ) : profileActionSheet?.kind === "delete-post-confirm" ? (
              <View style={styles.profileActionSheetOptions}>
                <ProfileActionOption
                  icon="arrow-back-circle-outline"
                  title="Cancel"
                  description="Keep this post."
                  colors={colors}
                  onPress={() =>
                    setProfileActionSheet({
                      kind: "post-options",
                      post: profileActionSheet.post,
                    })
                  }
                />
                <ProfileActionOption
                  icon="trash-outline"
                  title="Delete post"
                  description="This cannot be undone."
                  danger
                  colors={colors}
                  onPress={() => {
                    const post = profileActionSheet.post;
                    setProfileActionSheet(null);
                    void performDeletePost(post);
                  }}
                />
              </View>
            ) : profileActionSheet?.kind === "comment-options" ? (
              <View style={styles.profileActionSheetOptions}>
                {profileActionSheet.comment.authorId === currentUserId ? (
                  <>
                    <ProfileActionOption
                      icon="create-outline"
                      title="Edit comment"
                      description="Update the text you posted."
                      colors={colors}
                      onPress={() => {
                        const comment = profileActionSheet.comment;
                        setProfileActionSheet(null);
                        editComment(comment);
                      }}
                    />
                    <ProfileActionOption
                      icon="trash-outline"
                      title="Delete comment"
                      description="Remove your comment and its replies."
                      danger
                      colors={colors}
                      onPress={() => deleteComment(profileActionSheet.comment)}
                    />
                  </>
                ) : (
                  <ProfileActionOption
                    icon="flag-outline"
                    title="Report comment"
                    description="Let us know about a problem with this comment."
                    colors={colors}
                    onPress={() => reportComment(profileActionSheet.comment)}
                  />
                )}
                <ProfileActionOption
                  icon="close-circle-outline"
                  title="Cancel"
                  description="Return to the conversation."
                  colors={colors}
                  onPress={() => setProfileActionSheet(null)}
                />
              </View>
            ) : profileActionSheet?.kind === "delete-comment-confirm" ? (
              <View style={styles.profileActionSheetOptions}>
                <ProfileActionOption
                  icon="arrow-back-circle-outline"
                  title="Cancel"
                  description="Keep your comment."
                  colors={colors}
                  onPress={() =>
                    setProfileActionSheet({
                      kind: "comment-options",
                      comment: profileActionSheet.comment,
                    })
                  }
                />
                <ProfileActionOption
                  icon="trash-outline"
                  title="Delete comment"
                  description="This cannot be undone."
                  danger
                  colors={colors}
                  onPress={() => {
                    const comment = profileActionSheet.comment;
                    setProfileActionSheet(null);
                    void performDeleteComment(comment);
                  }}
                />
              </View>
            ) : profileActionSheet?.kind === "report-post" ||
              profileActionSheet?.kind === "report-comment" ? (
              <ScrollView
                style={styles.reportPostOptionsScroll}
                showsVerticalScrollIndicator={false}
                nestedScrollEnabled
                contentContainerStyle={styles.profileActionSheetOptions}
              >
                {profileReportReasons.map((item) => (
                  <ProfileActionOption
                    key={item.label}
                    icon={item.icon}
                    title={item.label}
                    description={item.description}
                    colors={colors}
                    onPress={() =>
                      void submitActionSheetReportReason(item.label)
                    }
                  />
                ))}
                <ProfileActionOption
                  icon="close-circle-outline"
                  title="Cancel"
                  description="Return without reporting."
                  colors={colors}
                  onPress={() => setProfileActionSheet(null)}
                />
              </ScrollView>
            ) : null}
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

function ProfileActionOption({
  icon,
  title,
  description,
  colors,
  danger = false,
  onPress,
}: {
  icon: React.ComponentProps<typeof Ionicons>["name"];
  title: string;
  description: string;
  colors: ThemeColors;
  danger?: boolean;
  onPress: () => void;
}) {
  const dangerColor = "#DC2626";
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      style={({ pressed }) => [
        styles.profileActionOption,
        {
          backgroundColor: pressed
            ? colors.disabledBackground
            : colors.background,
          borderColor: colors.border,
          opacity: pressed ? 0.88 : 1,
        },
      ]}
    >
      <View
        style={[
          styles.profileActionOptionIcon,
          { backgroundColor: danger ? "rgba(220,38,38,0.10)" : colors.surface },
        ]}
      >
        <Ionicons
          name={icon}
          size={20}
          color={danger ? dangerColor : colors.primary}
        />
      </View>
      <View style={styles.profileActionOptionTextWrap}>
        <Text
          style={[
            styles.profileActionOptionTitle,
            { color: danger ? dangerColor : colors.textPrimary },
          ]}
        >
          {title}
        </Text>
        <Text
          style={[
            styles.profileActionOptionDescription,
            { color: colors.textSecondary },
          ]}
        >
          {description}
        </Text>
      </View>
      <Ionicons name="chevron-forward" size={17} color={colors.textSecondary} />
    </Pressable>
  );
}

function RoomAvatar({
  uri,
  size,
  radius,
  color,
  backgroundColor,
}: {
  uri: string | null;
  size: number;
  radius: number;
  color: string;
  backgroundColor: string;
}) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [uri]);

  if (uri && !failed) {
    return (
      <Image
        source={{ uri }}
        style={{ width: size, height: size, borderRadius: radius }}
        resizeMode="cover"
        fadeDuration={0}
        onError={() => setFailed(true)}
      />
    );
  }

  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: radius,
        overflow: "hidden",
        alignItems: "center",
        justifyContent: "center",
        backgroundColor,
      }}
    >
      <Ionicons
        name="people-outline"
        size={Math.max(20, Math.round(size * 0.5))}
        color={color}
      />
    </View>
  );
}

function CommentNodeView({
  node,
  depth,
  colors,
  currentUserId,
  onReply,
  onLike,
  onShowLikes,
  onPreviewImage,
  onOptions,
  onOpenProfile,
  onViewAvatar,
  isBlocked,
  onHashtagPress,
}: {
  node: CommentNode;
  depth: number;
  colors: ThemeColors;
  currentUserId: string | null;
  onReply: (comment: CommentItem) => void;
  onLike: (comment: CommentItem, selectedType?: ReactionType) => void;
  onShowLikes: (comment: CommentItem) => void;
  onPreviewImage: (media: CommentMediaItem) => void;
  onOptions: (comment: CommentItem) => void;
  onOpenProfile: (userId: string) => void;
  onViewAvatar: (uri: string, name: string) => void;
  isBlocked: (userId: string) => boolean;
  onHashtagPress: (tag: string) => void;
}) {
  const indentation = Math.min(72, depth * 18);
  const profileBlocked = isBlocked(node.authorId);
  const [reactionPickerVisible, setReactionPickerVisible] = useState(false);
  return (
    <View
      style={{ paddingLeft: indentation, paddingRight: 2, marginBottom: 14 }}
    >
      <View style={styles.commentRow}>
        <Pressable
          disabled={profileBlocked}
          onPress={() => {
            if (node.avatarUrl) {
              onViewAvatar(
                node.avatarUrl,
                `${node.authorName}'s profile picture`,
              );
            } else {
              onOpenProfile(node.authorId);
            }
          }}
          accessibilityRole="button"
          accessibilityLabel={
            node.avatarUrl
              ? `View ${node.authorName}'s profile picture`
              : `Open ${node.authorName}'s profile`
          }
        >
          {node.avatarUrl ? (
            <Image
              source={{ uri: node.avatarUrl }}
              style={styles.commentAvatar}
              resizeMode="cover"
              fadeDuration={0}
            />
          ) : (
            <View
              style={[
                styles.commentAvatar,
                styles.defaultCommentAvatar,
                { backgroundColor: colors.background },
              ]}
            >
              <Ionicons
                name="person-outline"
                size={18}
                color={colors.textSecondary}
              />
            </View>
          )}
        </Pressable>
        <View
          style={[
            styles.commentBubble,
            { backgroundColor: colors.background, borderColor: colors.border },
          ]}
        >
          <View style={styles.commentAuthorRow}>
            <Pressable
              disabled={profileBlocked}
              onPress={() => onOpenProfile(node.authorId)}
              accessibilityRole="button"
            >
              <Text
                numberOfLines={1}
                style={[
                  styles.commentAuthor,
                  {
                    color: colors.textPrimary,
                    opacity: profileBlocked ? 0.6 : 1,
                  },
                ]}
              >
                {node.authorName}
              </Text>
            </Pressable>
            {node.authorUsername ? (
              <Text
                numberOfLines={1}
                style={[
                  styles.commentUsername,
                  { color: colors.textSecondary },
                ]}
              >
                @{normalizeUsername(node.authorUsername)}
              </Text>
            ) : null}
          </View>
          <ExpandableProfileCommentText
            comment={node}
            colors={colors}
            onHashtagPress={onHashtagPress}
          />
          {node.mediaItems?.length ? (
            <View style={{ marginTop: 8, gap: 7 }}>
              {node.mediaItems.map((media) =>
                media.mediaType === "audio" ? (
                  <AudioClipPlayer
                    key={media.id}
                    uri={media.url}
                    colors={colors}
                    compact
                  />
                ) : (
                  <Pressable
                    key={media.id}
                    onPress={() => onPreviewImage(media)}
                    accessibilityRole="button"
                    accessibilityLabel="Preview comment image"
                    style={{
                      width: 190,
                      height: 150,
                      borderRadius: 10,
                      overflow: "hidden",
                      backgroundColor: colors.disabledBackground,
                    }}
                  >
                    <Image
                      source={{ uri: media.url }}
                      style={{ width: "100%", height: "100%" }}
                      resizeMode="cover"
                      fadeDuration={0}
                    />
                    <View
                      pointerEvents="none"
                      style={{
                        position: "absolute",
                        right: 7,
                        bottom: 7,
                        width: 27,
                        height: 27,
                        borderRadius: 14,
                        alignItems: "center",
                        justifyContent: "center",
                        backgroundColor: "rgba(0,0,0,0.55)",
                      }}
                    >
                      <Ionicons
                        name="expand-outline"
                        size={15}
                        color="#FFFFFF"
                      />
                    </View>
                  </Pressable>
                ),
              )}
            </View>
          ) : null}
          {reactionPickerVisible ? (
            <View
              style={{ alignSelf: "flex-end", marginTop: 7, maxWidth: "100%" }}
            >
              <ReactionPicker
                colors={colors}
                onSelect={(type) => {
                  setReactionPickerVisible(false);
                  onLike(node, type);
                }}
              />
            </View>
          ) : null}
          <View
            style={[
              styles.commentBottomRow,
              { alignItems: "flex-start", justifyContent: "space-between" },
            ]}
          >
            <View
              style={{ flexDirection: "row", alignItems: "center", gap: 5 }}
            >
              <Text
                style={[styles.commentTime, { color: colors.textSecondary }]}
              >
                {formatCommentTime(node.createdAt)}
              </Text>
              {node.isEdited ? (
                <Text
                  style={{
                    color: colors.textSecondary,
                    fontSize: 10,
                    fontWeight: "700",
                  }}
                >
                  Edited
                </Text>
              ) : null}
              {node.authorId === currentUserId &&
              node.deliveryStatus &&
              node.deliveryStatus !== "sent" ? (
                <Text
                  style={{
                    color:
                      node.deliveryStatus === "failed"
                        ? "#DC2626"
                        : colors.textSecondary,
                    fontSize: 10,
                    fontWeight: "700",
                  }}
                >
                  {node.deliveryStatus === "failed"
                    ? "Not sent"
                    : node.deliveryStatus === "sending"
                      ? "Sending…"
                      : "Waiting to send"}
                </Text>
              ) : null}
            </View>
            <View style={{ flex: 1 }} />
            <View
              style={{
                flexDirection: "column",
                alignItems: "center",
                marginRight: 10,
                alignSelf: "flex-start",
              }}
            >
              <View
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  height: 18,
                }}
              >
                <Pressable
                  onPress={() => onLike(node, "like")}
                  onLongPress={() => setReactionPickerVisible(true)}
                  delayLongPress={260}
                  hitSlop={6}
                  accessibilityRole="button"
                  accessibilityLabel="React to comment; hold for more reactions"
                >
                  <Ionicons
                    name={node.likedByMe ? "heart" : "heart-outline"}
                    size={17}
                    color={
                      node.likedByMe ? colors.primary : colors.textSecondary
                    }
                  />
                </Pressable>
                <Pressable
                  onPress={() => onShowLikes(node)}
                  disabled={node.likes <= 0}
                  hitSlop={6}
                  accessibilityRole="button"
                  accessibilityLabel={`${node.likes} people reacted to this comment. View reactions`}
                >
                  <Text
                    style={{
                      marginLeft: 5,
                      fontSize: 12,
                      color:
                        node.likes > 0
                          ? colors.textSecondary
                          : colors.disabledText,
                    }}
                  >
                    {node.likes}
                  </Text>
                </Pressable>
              </View>
              {node.likes > 0 ? (
                <View style={{ width: 17, alignItems: "center", marginTop: 3 }}>
                  <ReactionSummary
                    counts={node.reactionCounts}
                    colors={colors}
                    iconSize={9}
                    badgeSize={15}
                  />
                </View>
              ) : null}
            </View>
            <Pressable
              onPress={() => onReply(node)}
              hitSlop={6}
              style={styles.commentReplyButton}
            >
              <Ionicons
                name="return-down-forward-outline"
                size={14}
                color={colors.primary}
              />
              <Text
                style={[styles.commentReplyText, { color: colors.primary }]}
              >
                Reply
              </Text>
            </Pressable>
            <Pressable
              onPress={() => onOptions(node)}
              hitSlop={8}
              style={{ marginLeft: 8, padding: 2 }}
            >
              <Ionicons
                name="ellipsis-horizontal"
                size={16}
                color={colors.textSecondary}
              />
            </Pressable>
          </View>
        </View>
      </View>
      {node.children.map((child) => (
        <CommentNodeView
          key={child.id}
          node={child}
          depth={depth + 1}
          colors={colors}
          currentUserId={currentUserId}
          onReply={onReply}
          onLike={onLike}
          onShowLikes={onShowLikes}
          onPreviewImage={onPreviewImage}
          onOptions={onOptions}
          onOpenProfile={onOpenProfile}
          onViewAvatar={onViewAvatar}
          isBlocked={isBlocked}
          onHashtagPress={onHashtagPress}
        />
      ))}
    </View>
  );
}

function ShareOption({
  icon,
  title,
  description,
  colors,
  disabled,
  onPress,
}: {
  icon: React.ComponentProps<typeof Ionicons>["name"];
  title: string;
  description: string;
  colors: ThemeColors;
  disabled?: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.shareOption,
        {
          backgroundColor: pressed ? colors.background : colors.surface,
          borderColor: colors.border,
          opacity: disabled ? 0.55 : 1,
        },
      ]}
    >
      <View
        style={[styles.shareOptionIcon, { backgroundColor: colors.background }]}
      >
        <Ionicons name={icon} size={21} color={colors.primary} />
      </View>
      <View style={styles.shareOptionTextWrap}>
        <Text style={[styles.shareOptionTitle, { color: colors.textPrimary }]}>
          {title}
        </Text>
        <Text
          style={[
            styles.shareOptionDescription,
            { color: colors.textSecondary },
          ]}
        >
          {description}
        </Text>
      </View>
      <Ionicons name="chevron-forward" size={18} color={colors.textSecondary} />
    </Pressable>
  );
}

function ShareEmptyState({
  icon,
  title,
  text,
  colors,
}: {
  icon: React.ComponentProps<typeof Ionicons>["name"];
  title: string;
  text: string;
  colors: ThemeColors;
}) {
  return (
    <View style={styles.shareEmptyState}>
      <View
        style={[styles.shareEmptyIcon, { backgroundColor: colors.background }]}
      >
        <Ionicons name={icon} size={25} color={colors.textSecondary} />
      </View>
      <Text style={[styles.shareEmptyTitle, { color: colors.textPrimary }]}>
        {title}
      </Text>
      <Text style={[styles.shareEmptyText, { color: colors.textSecondary }]}>
        {text}
      </Text>
    </View>
  );
}

function Stat({
  value,
  label,
  colors,
  onPress,
}: {
  value: string;
  label: string;
  colors: ThemeColors;
  onPress?: () => void;
}) {
  const content = (
    <>
      <Text style={[styles.statValue, { color: colors.textPrimary }]}>
        {value}
      </Text>
      <Text style={[styles.statLabel, { color: colors.textSecondary }]}>
        {label}
      </Text>
    </>
  );

  if (!onPress) return <View style={styles.stat}>{content}</View>;

  return (
    <Pressable onPress={onPress} style={styles.stat}>
      {content}
    </Pressable>
  );
}

function PostVideo({
  uri,
  colors,
  onExpand,
  isActive,
  isOnline = true,
  retryVersion = 0,
}: {
  uri: string;
  colors: ThemeColors;
  onExpand?: (wasPlaying: boolean) => void;
  isActive: boolean;
  isOnline?: boolean;
  retryVersion?: number;
}) {
  const player = useVideoPlayer(uri);
  const { width: windowWidth } = useWindowDimensions();
  const [playerStatus, setPlayerStatus] = useState(player.status);
  const [isPlaying, setIsPlaying] = useState(Boolean(player.playing));
  const [aspectRatio, setAspectRatio] = useState(16 / 9);
  const [containerWidth, setContainerWidth] = useState(windowWidth);
  const [firstFrameRendered, setFirstFrameRendered] = useState(false);
  const [retryingAfterReconnect, setRetryingAfterReconnect] = useState(false);
  const retryAttemptVersionRef = useRef(-1);
  const pendingPlaybackRestoreRef = useRef<{
    currentTime: number;
    shouldResume: boolean;
  } | null>(null);
  const playbackBeforeDisconnectRef = useRef<{
    currentTime: number;
    shouldResume: boolean;
  } | null>(null);
  const previousOnlineRef = useRef(isOnline);

  useEffect(() => {
    if (previousOnlineRef.current && !isOnline) {
      playbackBeforeDisconnectRef.current = {
        currentTime: Math.max(0, Number(player.currentTime) || 0),
        shouldResume: Boolean(isPlaying),
      };
    } else if (
      !previousOnlineRef.current &&
      isOnline &&
      playbackBeforeDisconnectRef.current
    ) {
      pendingPlaybackRestoreRef.current = playbackBeforeDisconnectRef.current;
    }
    previousOnlineRef.current = isOnline;
  }, [isOnline, isPlaying, player]);

  useEffect(() => {
    const updateAspectRatio = (track: any) => {
      const width = Number(track?.size?.width ?? 0);
      const height = Number(track?.size?.height ?? 0);
      if (width > 0 && height > 0) {
        setAspectRatio(Math.max(0.25, Math.min(3.5, width / height)));
      }
    };
    const statusSubscription = player.addListener("statusChange", (event) => {
      setPlayerStatus(event.status);
      if (event.status === "readyToPlay") {
        setRetryingAfterReconnect(false);
        const pendingRestore = pendingPlaybackRestoreRef.current;
        if (pendingRestore) {
          pendingPlaybackRestoreRef.current = null;
          playbackBeforeDisconnectRef.current = null;
          requestAnimationFrame(() => {
            try {
              player.currentTime = pendingRestore.currentTime;
              if (pendingRestore.shouldResume) player.play();
            } catch (restoreError) {
              console.warn(
                "[1Go Other Profile] Video position restore deferred:",
                restoreError,
              );
            }
          });
        }
      } else if (event.status === "error") {
        setRetryingAfterReconnect(false);
      }
    });
    const trackSubscription = player.addListener(
      "videoTrackChange",
      (event) => {
        updateAspectRatio(event.videoTrack);
      },
    );
    const playbackSubscription = player.addListener(
      "playingChange",
      (event) => {
        setIsPlaying(Boolean(event.isPlaying));
      },
    );
    updateAspectRatio(player.videoTrack);
    setPlayerStatus(player.status);
    setIsPlaying(Boolean(player.playing));
    return () => {
      statusSubscription.remove();
      trackSubscription.remove();
      playbackSubscription.remove();
    };
  }, [player]);

  useEffect(() => {
    if (
      !isOnline ||
      playerStatus !== "error" ||
      retryAttemptVersionRef.current === retryVersion
    ) {
      return;
    }
    retryAttemptVersionRef.current = retryVersion;
    pendingPlaybackRestoreRef.current = playbackBeforeDisconnectRef.current ?? {
      currentTime: Math.max(0, Number(player.currentTime) || 0),
      shouldResume: Boolean(isPlaying),
    };
    setFirstFrameRendered(false);
    setRetryingAfterReconnect(true);
    void (player as any).replaceAsync(uri).catch((retryError: any) => {
      console.warn(
        "[1Go Other Profile] Video retry after reconnect failed:",
        retryError,
      );
      setRetryingAfterReconnect(false);
    });
  }, [isOnline, isPlaying, player, playerStatus, retryVersion, uri]);

  useEffect(() => {
    if (!isActive) player.pause();
  }, [isActive, player]);

  // The outer section uses the full post width; this inner frame is sized to
  // the video's aspect ratio and centered without stretching the video view.
  const availableWidth = Math.max(1, containerWidth || windowWidth);
  const frameHeight = Math.min(440, availableWidth / aspectRatio);
  const frameWidth = Math.min(availableWidth, frameHeight * aspectRatio);

  const renderPlayButton = () => (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Play video"
      onPress={() => player.play()}
      style={styles.videoPlayOverlay}
      hitSlop={8}
    >
      <Ionicons name="play-circle" size={60} color="#FFFFFF" />
    </Pressable>
  );

  return (
    <View
      onLayout={(event) => {
        const measuredWidth = event.nativeEvent.layout.width;
        if (measuredWidth > 0) {
          setContainerWidth((currentWidth) =>
            Math.abs(currentWidth - measuredWidth) > 0.5
              ? measuredWidth
              : currentWidth,
          );
        }
      }}
      style={{
        width: "100%",
        alignSelf: "stretch",
        height: frameHeight,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: colors.disabledBackground,
        overflow: "hidden",
      }}
    >
      <View
        style={{
          width: frameWidth,
          height: frameHeight,
          maxWidth: "100%",
          alignSelf: "center",
          position: "relative",
          overflow: "hidden",
          backgroundColor: colors.disabledBackground,
        }}
      >
        <VideoView
          player={player}
          style={styles.postVideo}
          contentFit="contain"
          surfaceType={
            Platform.OS === "android" ? "textureView" : "surfaceView"
          }
          nativeControls
          onFirstFrameRender={() => setFirstFrameRendered(true)}
        />
        {playerStatus === "error" && isOnline && !retryingAfterReconnect ? (
          <View pointerEvents="none" style={styles.videoLoadingOverlay}>
            <Ionicons name="alert-circle-outline" size={30} color="#FFFFFF" />
          </View>
        ) : playerStatus === "readyToPlay" && !isPlaying ? (
          renderPlayButton()
        ) : !firstFrameRendered || !isOnline || retryingAfterReconnect ? (
          <View pointerEvents="none" style={styles.videoLoadingOverlay}>
            <ActivityIndicator size="small" color="#FFFFFF" />
          </View>
        ) : !isPlaying ? (
          renderPlayButton()
        ) : null}
        {onExpand ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Open video preview"
            onPress={() => onExpand(isPlaying)}
            style={styles.videoExpandButton}
            hitSlop={8}
          >
            <Ionicons name="expand-outline" size={18} color="#FFFFFF" />
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

function VideoThumbnailTile({
  uri,
  isOnline = true,
  retryVersion = 0,
}: {
  uri: string;
  isOnline?: boolean;
  retryVersion?: number;
}) {
  const player = useVideoPlayer(uri);
  const [playerStatus, setPlayerStatus] = useState(player.status);
  const [firstFrameRendered, setFirstFrameRendered] = useState(false);
  const [retryingAfterReconnect, setRetryingAfterReconnect] = useState(false);
  const retryAttemptVersionRef = useRef(-1);

  useEffect(() => {
    // useVideoPlayer creates this preview player in a paused state. It also
    // releases the native player automatically when this tile unmounts, so
    // do not call pause() here or during cleanup: cleanup may run after the
    // native shared player has already been released.
    player.muted = true;
    const statusSubscription = player.addListener("statusChange", (event) => {
      setPlayerStatus(event.status);
      if (event.status === "readyToPlay") setRetryingAfterReconnect(false);
      if (event.status === "error") setRetryingAfterReconnect(false);
    });
    setPlayerStatus(player.status);
    return () => {
      statusSubscription.remove();
    };
  }, [player]);

  useEffect(() => {
    if (
      !isOnline ||
      playerStatus !== "error" ||
      retryAttemptVersionRef.current === retryVersion
    )
      return;
    retryAttemptVersionRef.current = retryVersion;
    setFirstFrameRendered(false);
    setRetryingAfterReconnect(true);
    void (player as any).replaceAsync(uri).catch((retryError: any) => {
      console.warn(
        "[1Go Other Profile] Video thumbnail retry failed:",
        retryError,
      );
      setRetryingAfterReconnect(false);
    });
  }, [isOnline, player, playerStatus, retryVersion, uri]);

  return (
    <View
      pointerEvents="none"
      style={{
        width: "100%",
        maxWidth: "100%",
        height: "100%",
        alignSelf: "stretch",
        alignItems: "center",
        justifyContent: "center",
        position: "relative",
        overflow: "hidden",
        backgroundColor: "#17191E",
      }}
    >
      <VideoView
        player={player}
        style={styles.postVideo}
        contentFit="cover"
        surfaceType={Platform.OS === "android" ? "textureView" : "surfaceView"}
        nativeControls={false}
        onFirstFrameRender={() => setFirstFrameRendered(true)}
      />
      {playerStatus === "error" && isOnline && !retryingAfterReconnect ? (
        <View pointerEvents="none" style={styles.videoLoadingOverlay}>
          <Ionicons name="alert-circle-outline" size={27} color="#FFFFFF" />
        </View>
      ) : !firstFrameRendered || !isOnline || retryingAfterReconnect ? (
        <View pointerEvents="none" style={styles.videoLoadingOverlay}>
          <ActivityIndicator size="small" color="#FFFFFF" />
        </View>
      ) : (
        <View pointerEvents="none" style={styles.videoThumbnailPlayOverlay}>
          <Ionicons name="play-circle" size={40} color="#FFFFFF" />
        </View>
      )}
    </View>
  );
}

function ViewerVideo({
  uri,
  autoPlay = false,
  isOnline = true,
  retryVersion = 0,
}: {
  uri: string;
  autoPlay?: boolean;
  isOnline?: boolean;
  retryVersion?: number;
}) {
  const player = useVideoPlayer(uri);
  const [playerStatus, setPlayerStatus] = useState(player.status);
  const [isPlaying, setIsPlaying] = useState(Boolean(player.playing));
  const [firstFrameRendered, setFirstFrameRendered] = useState(false);
  const [retryingAfterReconnect, setRetryingAfterReconnect] = useState(false);
  const autoPlayAttemptedRef = useRef(false);
  const retryAttemptVersionRef = useRef(-1);
  const pendingPlaybackRestoreRef = useRef<{
    currentTime: number;
    shouldResume: boolean;
  } | null>(null);
  const playbackBeforeDisconnectRef = useRef<{
    currentTime: number;
    shouldResume: boolean;
  } | null>(null);
  const previousOnlineRef = useRef(isOnline);

  useEffect(() => {
    if (previousOnlineRef.current && !isOnline) {
      playbackBeforeDisconnectRef.current = {
        currentTime: Math.max(0, Number(player.currentTime) || 0),
        shouldResume: Boolean(isPlaying),
      };
    } else if (
      !previousOnlineRef.current &&
      isOnline &&
      playbackBeforeDisconnectRef.current
    ) {
      pendingPlaybackRestoreRef.current = playbackBeforeDisconnectRef.current;
    }
    previousOnlineRef.current = isOnline;
  }, [isOnline, isPlaying, player]);

  useEffect(() => {
    const startPlaybackWhenReady = (status: string) => {
      if (
        autoPlay &&
        status === "readyToPlay" &&
        !autoPlayAttemptedRef.current
      ) {
        autoPlayAttemptedRef.current = true;
        player.play();
      }
    };

    const statusSubscription = player.addListener("statusChange", (event) => {
      setPlayerStatus(event.status);
      startPlaybackWhenReady(event.status);
      if (event.status === "readyToPlay") {
        setRetryingAfterReconnect(false);
        const pendingRestore = pendingPlaybackRestoreRef.current;
        if (pendingRestore) {
          pendingPlaybackRestoreRef.current = null;
          playbackBeforeDisconnectRef.current = null;
          requestAnimationFrame(() => {
            try {
              player.currentTime = pendingRestore.currentTime;
              if (pendingRestore.shouldResume) player.play();
            } catch (restoreError) {
              console.warn(
                "[1Go Other Profile] Viewer video position restore deferred:",
                restoreError,
              );
            }
          });
        }
      } else if (event.status === "error") {
        setRetryingAfterReconnect(false);
      }
    });
    const playbackSubscription = player.addListener(
      "playingChange",
      (event) => {
        setIsPlaying(Boolean(event.isPlaying));
      },
    );

    setPlayerStatus(player.status);
    setIsPlaying(Boolean(player.playing));
    startPlaybackWhenReady(player.status);

    return () => {
      statusSubscription.remove();
      playbackSubscription.remove();
    };
  }, [player, autoPlay]);

  useEffect(() => {
    if (
      !isOnline ||
      playerStatus !== "error" ||
      retryAttemptVersionRef.current === retryVersion
    )
      return;
    retryAttemptVersionRef.current = retryVersion;
    pendingPlaybackRestoreRef.current = playbackBeforeDisconnectRef.current ?? {
      currentTime: Math.max(0, Number(player.currentTime) || 0),
      shouldResume: Boolean(isPlaying),
    };
    setFirstFrameRendered(false);
    setRetryingAfterReconnect(true);
    void (player as any).replaceAsync(uri).catch((retryError: any) => {
      console.warn(
        "[1Go Other Profile] Viewer video retry failed:",
        retryError,
      );
      setRetryingAfterReconnect(false);
    });
  }, [isOnline, isPlaying, player, playerStatus, retryVersion, uri]);

  return (
    <View style={styles.viewerVideoFrame}>
      <VideoView
        player={player}
        style={styles.viewerMedia}
        contentFit="contain"
        surfaceType={Platform.OS === "android" ? "textureView" : "surfaceView"}
        nativeControls
        onFirstFrameRender={() => setFirstFrameRendered(true)}
      />
      {playerStatus === "error" && isOnline && !retryingAfterReconnect ? (
        <View pointerEvents="none" style={styles.videoLoadingOverlay}>
          <Ionicons name="alert-circle-outline" size={30} color="#FFFFFF" />
        </View>
      ) : playerStatus === "readyToPlay" && !isPlaying ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Play video"
          onPress={() => player.play()}
          style={styles.videoPlayOverlay}
          hitSlop={8}
        >
          <Ionicons name="play-circle" size={68} color="#FFFFFF" />
        </Pressable>
      ) : (!firstFrameRendered && !isPlaying) ||
        !isOnline ||
        retryingAfterReconnect ? (
        <View pointerEvents="none" style={styles.videoLoadingOverlay}>
          <ActivityIndicator size="small" color="#FFFFFF" />
        </View>
      ) : null}
    </View>
  );
}

function OfflineMediaPlaceholder({
  colors,
  style,
  isOnline = true,
}: {
  colors: ThemeColors;
  style?: any;
  isOnline?: boolean;
}) {
  return (
    <View
      style={[
        {
          flex: 1,
          minHeight: 140,
          width: "100%",
          alignItems: "center",
          justifyContent: "center",
          paddingHorizontal: 16,
          backgroundColor: colors.disabledBackground,
        },
        style,
      ]}
    >
      <ActivityIndicator size="small" color={colors.primary} />
      <Text
        style={{
          color: colors.textSecondary,
          fontSize: 12,
          fontWeight: "600",
          textAlign: "center",
          marginTop: 9,
        }}
      >
        {isOnline ? "Loading media…" : "Waiting for connection…"}
      </Text>
    </View>
  );
}

function FeedMediaImage({
  uri,
  colors,
  isOnline,
  retryVersion,
  style,
  resizeMode = "cover",
  onLoad,
}: {
  uri: string;
  colors: ThemeColors;
  isOnline: boolean;
  retryVersion: number;
  style: any;
  resizeMode?: "cover" | "contain" | "stretch" | "center";
  onLoad?: (event: any) => void;
}) {
  const [loading, setLoading] = useState(true);
  const [imageRequestVersion, setImageRequestVersion] = useState(0);
  const failedRequestRef = useRef(false);
  const lastRetryVersionRef = useRef(retryVersion);

  useEffect(() => {
    setLoading(true);
    failedRequestRef.current = false;
    setImageRequestVersion(0);
    lastRetryVersionRef.current = retryVersion;
  }, [uri]);

  useEffect(() => {
    if (lastRetryVersionRef.current === retryVersion) return;
    lastRetryVersionRef.current = retryVersion;
    // Only re-request images that failed. Successfully rendered images remain
    // mounted and visible while the feed refreshes after reconnecting.
    if (failedRequestRef.current) {
      failedRequestRef.current = false;
      setLoading(true);
      setImageRequestVersion((value) => value + 1);
    }
  }, [retryVersion]);

  if (!uri) {
    return (
      <OfflineMediaPlaceholder
        colors={colors}
        style={style}
        isOnline={isOnline}
      />
    );
  }

  return (
    <View style={[style, { overflow: "hidden", position: "relative" }]}>
      <Image
        key={`${uri}:${imageRequestVersion}`}
        source={{ uri }}
        style={StyleSheet.absoluteFill}
        resizeMode={resizeMode}
        fadeDuration={0}
        onLoad={(event) => {
          setLoading(false);
          onLoad?.(event);
        }}
        onError={() => {
          // Keep the media slot and its post in place. A reconnect increments
          // retryVersion, causing only this failed image to be requested again.
          failedRequestRef.current = true;
          setLoading(true);
        }}
      />
      {loading ? (
        <View
          pointerEvents="none"
          style={[
            StyleSheet.absoluteFill,
            {
              alignItems: "center",
              justifyContent: "center",
              backgroundColor: colors.disabledBackground,
            },
          ]}
        >
          <ActivityIndicator size="small" color={colors.primary} />
          <Text
            style={{
              color: colors.textSecondary,
              fontSize: 11,
              fontWeight: "600",
              marginTop: 8,
            }}
          >
            {isOnline ? "Loading media…" : "Waiting for connection…"}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

function AdaptivePostMediaTile({
  item,
  index,
  total,
  colors,
  onPress,
  moreCount = 0,
  isOnline = true,
  retryVersion = 0,
}: {
  item: PostMediaItem;
  index: number;
  total: number;
  colors: ThemeColors;
  onPress: (index: number) => void;
  moreCount?: number;
  isOnline?: boolean;
  retryVersion?: number;
}) {
  const isVideo = Boolean(item.mediaType?.toLowerCase().includes("video"));
  const isAudio = Boolean(item.mediaType?.toLowerCase().includes("audio"));
  const mediaUnavailable = !item.url && !item.path;
  const isMultiMedia = total > 1;
  const [aspectRatio, setAspectRatio] = useState(
    isMultiMedia ? 1 : isAudio ? 2.35 : isVideo ? 16 / 9 : 4 / 5,
  );
  return (
    <Pressable
      disabled={mediaUnavailable}
      onPress={() => onPress(index)}
      accessibilityRole="button"
      accessibilityLabel={
        !item.url
          ? `Load media ${index + 1}`
          : isAudio
            ? `Play voice note ${index + 1}`
            : isVideo
              ? `Play video ${index + 1}`
              : `Preview photo ${index + 1}`
      }
      style={{
        width: isMultiMedia ? "49.7%" : "100%",
        aspectRatio,
        maxHeight: isMultiMedia ? 230 : 390,
        minHeight: isMultiMedia ? 90 : 140,
        position: "relative",
        overflow: "hidden",
        backgroundColor: isAudio ? colors.surface : "#17191E",
        borderColor: isAudio ? colors.border : "transparent",
        borderWidth: isAudio ? StyleSheet.hairlineWidth : 0,
      }}
    >
      {!item.url ? (
        <OfflineMediaPlaceholder colors={colors} isOnline={isOnline} />
      ) : isVideo ? (
        <VideoThumbnailTile
          uri={item.url}
          isOnline={isOnline}
          retryVersion={retryVersion}
        />
      ) : isAudio ? (
        <View
          style={{
            flex: 1,
            alignItems: "center",
            justifyContent: "center",
            paddingHorizontal: 8,
          }}
        >
          <View
            style={{
              width: 34,
              height: 34,
              borderRadius: 17,
              backgroundColor: colors.primary,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Ionicons name="mic" size={18} color="#FFFFFF" />
          </View>
          <Text
            numberOfLines={1}
            style={{
              color: colors.textPrimary,
              fontSize: 11,
              fontWeight: "700",
              marginTop: 5,
            }}
          >
            Voice note
          </Text>
        </View>
      ) : (
        <FeedMediaImage
          uri={item.url}
          colors={colors}
          isOnline={isOnline}
          retryVersion={retryVersion}
          style={{ width: "100%", height: "100%" }}
          resizeMode={isMultiMedia ? "cover" : "contain"}
          onLoad={(event) => {
            if (isMultiMedia) return;
            const imageWidth = event.nativeEvent.source?.width ?? 0;
            const imageHeight = event.nativeEvent.source?.height ?? 0;
            if (imageWidth > 0 && imageHeight > 0)
              setAspectRatio(
                Math.max(0.55, Math.min(2.1, imageWidth / imageHeight)),
              );
          }}
        />
      )}
      {moreCount > 0 ? (
        <View style={styles.moreMediaOverlay}>
          <Text style={styles.moreMediaText}>+{moreCount}</Text>
        </View>
      ) : null}
    </Pressable>
  );
}

function PostMediaGrid({
  items,
  colors,
  onPress,
  isOnline = true,
  retryVersion = 0,
}: {
  items: PostMediaItem[];
  colors: ThemeColors;
  onPress: (index: number) => void;
  isOnline?: boolean;
  retryVersion?: number;
}) {
  if (!items.length) return null;
  const visibleItems = items.slice(0, 4);
  return (
    <View
      style={{
        width: "100%",
        marginTop: 10,
        flexDirection: "row",
        flexWrap: "wrap",
        justifyContent: "space-between",
        rowGap: 2,
        backgroundColor: colors.background,
      }}
    >
      {visibleItems.map((item, index) => (
        <AdaptivePostMediaTile
          key={item.id || `${item.path}-${index}`}
          item={item}
          index={index}
          total={items.length}
          colors={colors}
          onPress={onPress}
          isOnline={isOnline}
          retryVersion={retryVersion}
          moreCount={index === 3 ? Math.max(0, items.length - 4) : 0}
        />
      ))}
    </View>
  );
}

function ConnectivityNoticeView({
  notice,
  bottomOffset = 12,
}: {
  notice: { kind: "offline" | "online"; message: string };
  bottomOffset?: number;
}) {
  const online = notice.kind === "online";
  return (
    <View
      pointerEvents="none"
      style={[
        styles.connectivityNotice,
        {
          bottom: bottomOffset,
          backgroundColor: online ? "#123B32" : "#263342",
        },
      ]}
    >
      {online ? (
        <Ionicons name="checkmark-circle" size={19} color="#7DE2B8" />
      ) : (
        <ActivityIndicator size="small" color="#FFFFFF" />
      )}
      <Text style={styles.connectivityNoticeText}>{notice.message}</Text>
    </View>
  );
}

function PostMediaViewer({
  visible,
  post,
  initialIndex,
  autoPlay = false,
  colors,
  isOnline = true,
  retryVersion = 0,
  connectivityNotice = null,
  onClose,
  onShareMedia,
}: {
  visible: boolean;
  post: PostItem | null;
  initialIndex: number;
  autoPlay?: boolean;
  colors: ThemeColors;
  isOnline?: boolean;
  retryVersion?: number;
  connectivityNotice?: { kind: "offline" | "online"; message: string } | null;
  onClose: () => void;
  onShareMedia: (
    uri: string,
    kind: "photo" | "video",
    storagePath: string | null,
  ) => void;
}) {
  const { width, height } = useWindowDimensions();
  const scrollRef = useRef<ScrollView | null>(null);
  const [activeIndex, setActiveIndex] = useState(initialIndex);
  const [menuVisible, setMenuVisible] = useState(false);
  const media = post?.mediaItems?.length
    ? post.mediaItems
    : post?.mediaUrl
      ? [
          {
            id: post.id,
            url: post.mediaUrl,
            path: post.mediaPath,
            mediaType: post.mediaType,
            sortOrder: 0,
          },
        ]
      : [];
  const activeMedia = media[activeIndex] ?? null;
  const isVideo = Boolean(
    activeMedia?.mediaType?.toLowerCase().includes("video"),
  );
  const isAudio = Boolean(
    activeMedia?.mediaType?.toLowerCase().includes("audio"),
  );

  useEffect(() => {
    if (!visible) return;
    setActiveIndex(initialIndex);
    setMenuVisible(false);
    requestAnimationFrame(() => {
      scrollRef.current?.scrollTo({ x: width * initialIndex, animated: false });
    });
  }, [visible, initialIndex, width, post?.id]);

  if (!post || !visible) return null;
  return (
    <Modal
      visible={visible}
      animationType="fade"
      presentationStyle="fullScreen"
      onRequestClose={onClose}
      statusBarTranslucent
    >
      <View style={styles.mediaViewerRoot}>
        <View style={styles.mediaViewerHeader}>
          <Pressable
            onPress={onClose}
            hitSlop={10}
            style={styles.viewerHeaderButton}
          >
            <Ionicons name="close" size={27} color="#FFFFFF" />
          </Pressable>
          <Text style={styles.mediaViewerCounter}>
            {activeIndex + 1} / {media.length}
          </Text>
          {!activeMedia?.url || activeMedia.offlineUnavailable ? (
            <View style={styles.viewerHeaderButton} />
          ) : isVideo ? (
            <Pressable
              onPress={() => setMenuVisible(true)}
              hitSlop={10}
              style={styles.viewerHeaderButton}
              accessibilityLabel="Video options"
            >
              <Ionicons name="ellipsis-vertical" size={24} color="#FFFFFF" />
            </Pressable>
          ) : isAudio ? (
            <View style={styles.viewerHeaderButton} />
          ) : (
            <View style={{ flexDirection: "row", alignItems: "center" }}>
              <Pressable
                onPress={() => {}}
                hitSlop={10}
                style={styles.viewerHeaderButton}
                accessibilityLabel="Download image (not available yet)"
              >
                <Ionicons name="download-outline" size={22} color="#FFFFFF" />
              </Pressable>
              <Pressable
                onPress={() =>
                  activeMedia &&
                  onShareMedia(activeMedia.url, "photo", activeMedia.path)
                }
                hitSlop={10}
                style={styles.viewerHeaderButton}
                accessibilityLabel="Share picture"
              >
                <Ionicons name="share-outline" size={23} color="#FFFFFF" />
              </Pressable>
            </View>
          )}
        </View>
        <ScrollView
          ref={scrollRef}
          horizontal
          pagingEnabled
          showsHorizontalScrollIndicator={false}
          onMomentumScrollEnd={(event) => {
            const next = Math.round(event.nativeEvent.contentOffset.x / width);
            setActiveIndex(Math.max(0, Math.min(media.length - 1, next)));
          }}
          style={{ flex: 1 }}
        >
          {media.map((item, index) => (
            <View
              key={item.id || `${item.path}-${index}`}
              style={{
                width,
                height: height - 130,
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              {!item.url ? (
                <OfflineMediaPlaceholder
                  colors={colors}
                  isOnline={isOnline}
                  style={{ width, height: height - 150 }}
                />
              ) : item.mediaType?.toLowerCase().includes("video") ? (
                index === activeIndex ? (
                  <ViewerVideo
                    uri={item.url}
                    autoPlay={autoPlay && index === initialIndex}
                    isOnline={isOnline}
                    retryVersion={retryVersion}
                  />
                ) : (
                  <View style={styles.viewerInactiveVideo}>
                    <Ionicons
                      name="play-circle-outline"
                      size={52}
                      color="#FFFFFF"
                    />
                  </View>
                )
              ) : item.mediaType?.toLowerCase().includes("audio") ? (
                index === activeIndex ? (
                  <View
                    style={{
                      width: Math.max(280, width - 40),
                      paddingHorizontal: 8,
                    }}
                  >
                    <AudioClipPlayer
                      key={`${item.url}:${retryVersion}`}
                      uri={item.url}
                      colors={colors}
                      isOnline={isOnline}
                    />
                  </View>
                ) : (
                  <Ionicons
                    name="mic-circle-outline"
                    size={64}
                    color="#FFFFFF"
                  />
                )
              ) : (
                <FeedMediaImage
                  uri={item.url}
                  colors={colors}
                  isOnline={isOnline}
                  retryVersion={retryVersion}
                  style={{ width, height: height - 150 }}
                  resizeMode="contain"
                />
              )}
            </View>
          ))}
        </ScrollView>
        <View style={styles.mediaViewerFooter}>
          <Text numberOfLines={2} style={styles.mediaViewerAuthor}>
            {post.authorName || "1Go User"}
          </Text>
        </View>
        {connectivityNotice ? (
          <ConnectivityNoticeView
            notice={connectivityNotice}
            bottomOffset={18}
          />
        ) : null}
        {menuVisible ? (
          <View style={styles.viewerMenuRoot}>
            <Pressable
              style={styles.viewerMenuBackdrop}
              onPress={() => setMenuVisible(false)}
            />
            <View
              style={[
                styles.viewerMenuSheet,
                { backgroundColor: colors.surface },
              ]}
            >
              <View style={styles.viewerMenuHandle} />
              <Text
                style={[styles.viewerMenuTitle, { color: colors.textPrimary }]}
              >
                Video options
              </Text>
              <Pressable
                style={styles.viewerMenuOption}
                onPress={() => {
                  const mediaItem = activeMedia;
                  setMenuVisible(false);
                  if (mediaItem)
                    onShareMedia(mediaItem.url, "video", mediaItem.path);
                }}
              >
                <Ionicons
                  name="share-outline"
                  size={21}
                  color={colors.textPrimary}
                />
                <Text
                  style={[
                    styles.viewerMenuOptionText,
                    { color: colors.textPrimary },
                  ]}
                >
                  Share video
                </Text>
              </Pressable>
              <Pressable
                style={styles.viewerMenuOption}
                onPress={() => {
                  const uri = activeMedia?.url;
                  setMenuVisible(false);
                  if (uri) void Clipboard.setStringAsync(uri);
                  Alert.alert("Link copied", "The video link has been copied.");
                }}
              >
                <Ionicons
                  name="copy-outline"
                  size={21}
                  color={colors.textPrimary}
                />
                <Text
                  style={[
                    styles.viewerMenuOptionText,
                    { color: colors.textPrimary },
                  ]}
                >
                  Copy video link
                </Text>
              </Pressable>
            </View>
          </View>
        ) : null}
      </View>
    </Modal>
  );
}

function TaggedPeopleLine({
  taggedPeople,
  colors,
}: {
  taggedPeople?: TaggedPostPerson[];
  colors: ThemeColors;
}) {
  if (!taggedPeople?.length) return null;
  const first = taggedPeople[0];
  const others = taggedPeople.length - 1;
  return (
    <Text
      style={{
        color: colors.textSecondary,
        fontSize: 11.5,
        lineHeight: 15,
        marginTop: 1,
      }}
    >
      with{" "}
      <Text style={{ color: colors.textPrimary, fontWeight: "700" }}>
        {first.displayName}
      </Text>
      {others > 0 ? ` and ${others} ${others === 1 ? "other" : "others"}` : ""}
    </Text>
  );
}

function PostCard({
  post,
  profile,
  avatarUrl,
  horizontalPadding,
  onOpenProfile,
  onViewAvatar,
  onOpenOriginalMedia,
  isActiveForVideo,
  colors,
  isOnline,
  mediaRetryVersion,
  onLike,
  onShowLikes,
  onComment,
  onShare,
  onOptions,
  onOpenMedia,
  onPostLayout,
  onHashtagPress,
}: {
  post: PostItem;
  profile: ProfileRecord | null;
  avatarUrl: string | null;
  horizontalPadding: number;
  onOpenProfile: (userId: string) => void;
  onViewAvatar: (uri: string, name: string) => void;
  onOpenOriginalMedia: (
    originalPost: EmbeddedOriginalPost,
    index: number,
  ) => void;
  isActiveForVideo: boolean;
  colors: ThemeColors;
  isOnline: boolean;
  mediaRetryVersion: number;
  onLike: (selectedType?: ReactionType) => void;
  onShowLikes: () => void;
  onComment: () => void;
  onShare: () => void;
  onOptions: () => void;
  onOpenMedia: (index: number, autoPlay?: boolean) => void;
  onPostLayout: (y: number, height: number) => void;
  onHashtagPress: (tag: string) => void;
}) {
  const [postBodyExpanded, setPostBodyExpanded] = useState(false);
  const [reactionPickerVisible, setReactionPickerVisible] = useState(false);
  const showPostTextToggle =
    post.body.trim().length > 70 || post.body.includes("\n");
  useEffect(() => {
    setPostBodyExpanded(false);
  }, [post.id, post.body]);
  const togglePostTextExpanded = () => {
    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    setPostBodyExpanded((expanded) => !expanded);
  };
  const mediaItems = post.mediaItems?.length
    ? post.mediaItems
    : post.mediaUrl
      ? [
          {
            id: post.id,
            url: post.mediaUrl,
            path: post.mediaPath,
            mediaType: post.mediaType,
            sortOrder: 0,
          },
        ]
      : [];
  const singleAudio =
    mediaItems.length === 1 &&
    mediaItems[0].mediaType?.toLowerCase().includes("audio");
  const singleVideo =
    mediaItems.length === 1 &&
    mediaItems[0].mediaType?.toLowerCase().includes("video");
  return (
    <View
      onLayout={(event) =>
        onPostLayout(
          event.nativeEvent.layout.y,
          event.nativeEvent.layout.height,
        )
      }
      style={[
        styles.feedPost,
        { backgroundColor: colors.surface, borderBottomColor: colors.divider },
      ]}
    >
      <View
        style={[styles.postHeader, { paddingHorizontal: horizontalPadding }]}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={
            avatarUrl
              ? `View ${displayName(profile)}'s profile picture`
              : `Open ${displayName(profile)}'s profile`
          }
          onPress={() => {
            if (avatarUrl)
              onViewAvatar(
                avatarUrl,
                `${displayName(profile)}'s profile picture`,
              );
            else onOpenProfile(String(profile?.id || ""));
          }}
          style={[
            styles.postAvatar,
            {
              backgroundColor: colors.disabledBackground,
              borderColor: colors.border,
              alignItems: "center",
              justifyContent: "center",
              overflow: "hidden",
            },
          ]}
        >
          {avatarUrl ? (
            <Image
              source={{ uri: avatarUrl }}
              style={styles.postAvatarImage}
              resizeMode="cover"
            />
          ) : (
            <Ionicons
              name="person-outline"
              size={22}
              color={colors.textSecondary}
            />
          )}
        </Pressable>
        <Pressable
          onPress={() => onOpenProfile(String(profile?.id || ""))}
          style={styles.feedPostIdentity}
          accessibilityRole="button"
          accessibilityLabel={`Open ${displayName(profile)}`}
        >
          <View style={{ flexDirection: "row", alignItems: "center" }}>
            <Text style={[styles.feedPostName, { color: colors.textPrimary }]}>
              {displayName(profile)}
            </Text>
            {post.verified ? (
              <View
                style={{
                  width: 15,
                  height: 15,
                  borderRadius: 8,
                  backgroundColor: colors.primary,
                  alignItems: "center",
                  justifyContent: "center",
                  marginLeft: 4,
                }}
              >
                <Ionicons name="checkmark" size={9} color="#FFFFFF" />
              </View>
            ) : null}
          </View>
          <Text style={[styles.feedPostMeta, { color: colors.textSecondary }]}>
            @{normalizeUsername(username(profile)) || "1go"} ·{" "}
            {post.time ?? formatRelativeTime(post.createdAt)}
          </Text>
          {post.updatedAt &&
          Date.parse(post.updatedAt) > Date.parse(post.createdAt) ? (
            <Text
              style={{
                color: colors.textSecondary,
                fontSize: 10,
                fontWeight: "700",
                marginTop: 2,
              }}
            >
              Edited
            </Text>
          ) : null}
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
                  fontSize: 11,
                  marginLeft: 4,
                  fontWeight: "600",
                }}
              >
                Reshared
              </Text>
            </View>
          ) : null}
          <TaggedPeopleLine taggedPeople={post.taggedPeople} colors={colors} />
          {post.topicName ? (
            <Text
              style={{
                color: colors.textSecondary,
                fontSize: 11.5,
                marginTop: 3,
              }}
            >
              {post.topicName}
            </Text>
          ) : null}
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Post options"
          onPress={onOptions}
          hitSlop={10}
          style={styles.feedPostMenu}
        >
          <Ionicons
            name="ellipsis-horizontal"
            size={20}
            color={colors.textSecondary}
          />
        </Pressable>
      </View>

      {post.body ? (
        <View
          style={{ paddingHorizontal: horizontalPadding, position: "relative" }}
        >
          <ProfileRichText
            value={post.body}
            colors={colors}
            onHashtagPress={onHashtagPress}
            numberOfLines={postBodyExpanded ? undefined : 2}
            style={[styles.feedPostText, { color: colors.textPrimary }]}
          />
          {showPostTextToggle ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={
                postBodyExpanded ? "Show less post text" : "Read more post text"
              }
              onPress={togglePostTextExpanded}
              hitSlop={8}
              style={{
                alignSelf: "flex-start",
                marginTop: -2,
                marginBottom: 8,
                paddingVertical: 6,
                paddingHorizontal: 2,
                minHeight: 30,
                justifyContent: "center",
                position: "relative",
                zIndex: 5,
                elevation: 2,
              }}
            >
              <Text
                style={{
                  color: colors.primary,
                  fontSize: 12.5,
                  lineHeight: 17,
                  fontWeight: "700",
                }}
              >
                {postBodyExpanded ? "See less" : "Read more"}
              </Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}

      {post.originalPost ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Open shared original post"
          onPress={() =>
            router.push({
              pathname: "/(app)/(tabs)/for-you",
              params: { postId: post.originalPost!.id },
            } as never)
          }
          style={{
            marginHorizontal: horizontalPadding,
            marginTop: 10,
            marginBottom: 2,
            borderWidth: StyleSheet.hairlineWidth,
            borderColor: colors.border,
            borderRadius: 14,
            backgroundColor: colors.background,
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
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`View ${post.originalPost.name}'s profile picture`}
              onPress={() => {
                const original = post.originalPost;
                if (!original) return;
                if (original.avatarUrl) {
                  onViewAvatar(
                    original.avatarUrl,
                    `${original.name}'s profile picture`,
                  );
                } else if (original.authorType === "organization") {
                  router.push({
                    pathname: "/(app)/organization-profile",
                    params: { id: original.authorId },
                  });
                } else {
                  onOpenProfile(original.authorId);
                }
              }}
              style={{
                width: 36,
                height: 36,
                borderRadius: 18,
                overflow: "hidden",
                alignItems: "center",
                justifyContent: "center",
                backgroundColor: colors.disabledBackground,
                borderWidth: StyleSheet.hairlineWidth,
                borderColor: colors.border,
              }}
            >
              {post.originalPost.avatarUrl ? (
                <Image
                  source={{ uri: post.originalPost.avatarUrl }}
                  style={{ width: "100%", height: "100%" }}
                  resizeMode="cover"
                  fadeDuration={0}
                />
              ) : (
                <Ionicons
                  name={
                    post.originalPost.authorType === "organization"
                      ? "business-outline"
                      : "person-outline"
                  }
                  size={18}
                  color={colors.textSecondary}
                />
              )}
            </Pressable>
            <Pressable
              onPress={() => {
                if (!post.originalPost) return;
                if (post.originalPost.authorType === "organization") {
                  router.push({
                    pathname: "/(app)/organization-profile",
                    params: { id: post.originalPost.authorId },
                  });
                } else {
                  onOpenProfile(post.originalPost.authorId);
                }
              }}
              style={{ flex: 1, marginLeft: 9 }}
            >
              <View style={{ flexDirection: "row", alignItems: "center" }}>
                <Text
                  numberOfLines={1}
                  style={{
                    color: colors.textPrimary,
                    fontSize: 13,
                    fontWeight: "700",
                    flexShrink: 1,
                  }}
                >
                  {post.originalPost.name}
                </Text>
                {post.originalPost.verified ? (
                  <View
                    style={{
                      width: 15,
                      height: 15,
                      borderRadius: 8,
                      backgroundColor: colors.primary,
                      alignItems: "center",
                      justifyContent: "center",
                      marginLeft: 4,
                    }}
                  >
                    <Ionicons name="checkmark" size={9} color="#FFFFFF" />
                  </View>
                ) : null}
              </View>
              <Text
                numberOfLines={1}
                style={{
                  color: colors.textSecondary,
                  fontSize: 11,
                  marginTop: 2,
                }}
              >
                {normalizeUsername(post.originalPost.username)
                  ? `@${normalizeUsername(post.originalPost.username)} · ${post.originalPost.time}`
                  : post.originalPost.time}
              </Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Open original post"
              onPress={() =>
                router.push({
                  pathname: "/(app)/(tabs)/for-you",
                  params: { postId: post.originalPost!.id },
                } as never)
              }
              hitSlop={8}
            >
              <Ionicons
                name="open-outline"
                size={17}
                color={colors.textSecondary}
              />
            </Pressable>
          </View>
          {post.originalPost.taggedPeople.length ? (
            <View style={{ paddingHorizontal: 12, paddingBottom: 7 }}>
              <TaggedPeopleLine
                taggedPeople={post.originalPost.taggedPeople}
                colors={colors}
              />
            </View>
          ) : null}
          {post.originalPost.topicName ? (
            <Text
              style={{
                paddingHorizontal: 12,
                paddingBottom: 8,
                color: colors.textSecondary,
                fontSize: 11.5,
              }}
            >
              {post.originalPost.topicName}
            </Text>
          ) : null}
          {post.originalPost.text ? (
            <View
              style={{
                paddingHorizontal: 12,
                paddingBottom: post.originalPost.mediaItems.length ? 8 : 12,
              }}
            >
              <ProfileRichText
                value={post.originalPost.text}
                colors={colors}
                onHashtagPress={onHashtagPress}
                style={{
                  color: colors.textPrimary,
                  fontSize: 13,
                  lineHeight: 19,
                }}
              />
            </View>
          ) : null}
          {post.originalPost.mediaItems.length === 1 &&
          post.originalPost.mediaItems[0].mediaType
            ?.toLowerCase()
            .includes("audio") ? (
            <View style={{ paddingHorizontal: 10, paddingBottom: 10 }}>
              {post.originalPost.mediaItems[0].url ? (
                <AudioClipPlayer
                  key={`${post.originalPost.mediaItems[0].url}:${mediaRetryVersion}`}
                  uri={post.originalPost.mediaItems[0].url}
                  colors={colors}
                  compact
                  isOnline={isOnline}
                />
              ) : (
                <OfflineMediaPlaceholder colors={colors} isOnline={isOnline} />
              )}
            </View>
          ) : post.originalPost.mediaItems.length === 1 &&
            post.originalPost.mediaItems[0].mediaType
              ?.toLowerCase()
              .includes("video") ? (
            post.originalPost.mediaItems[0].url ? (
              <PostVideo
                uri={post.originalPost.mediaItems[0].url}
                colors={colors}
                isActive={isActiveForVideo}
                isOnline={isOnline}
                retryVersion={mediaRetryVersion}
                onExpand={(wasPlaying) =>
                  onOpenOriginalMedia(post.originalPost!, 0)
                }
              />
            ) : (
              <OfflineMediaPlaceholder colors={colors} isOnline={isOnline} />
            )
          ) : post.originalPost.mediaItems.length ? (
            <PostMediaGrid
              items={post.originalPost.mediaItems}
              colors={colors}
              isOnline={isOnline}
              retryVersion={mediaRetryVersion}
              onPress={(index) =>
                onOpenOriginalMedia(post.originalPost!, index)
              }
            />
          ) : null}
          {post.originalPost.room ? (
            <View
              style={{
                paddingHorizontal: 12,
                paddingTop: 10,
                paddingBottom: 12,
              }}
            >
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Open ${post.originalPost.room.name}`}
                onPress={() =>
                  router.push(`/(app)/room-chat/${post.originalPost!.room!.id}`)
                }
                style={({ pressed }) => [
                  styles.roomAction,
                  {
                    backgroundColor: colors.primary,
                    opacity: pressed ? 0.9 : 1,
                  },
                ]}
              >
                <Ionicons
                  name="chatbubbles-outline"
                  size={17}
                  color="#FFFFFF"
                />
                <Text style={styles.roomActionText}>
                  {post.originalPost.room.isMember ||
                  post.originalPost.room.status !== "Live now"
                    ? "Open Room"
                    : "Join Room"}
                </Text>
              </Pressable>
            </View>
          ) : null}
        </Pressable>
      ) : null}
      {singleAudio ? (
        <View style={{ paddingHorizontal: horizontalPadding, paddingTop: 10 }}>
          {mediaItems[0].url ? (
            <AudioClipPlayer
              key={`${mediaItems[0].url}:${mediaRetryVersion}`}
              uri={mediaItems[0].url}
              colors={colors}
              isOnline={isOnline}
            />
          ) : (
            <OfflineMediaPlaceholder colors={colors} isOnline={isOnline} />
          )}
        </View>
      ) : singleVideo ? (
        mediaItems[0].url ? (
          <PostVideo
            uri={mediaItems[0].url}
            colors={colors}
            isActive={isActiveForVideo}
            isOnline={isOnline}
            retryVersion={mediaRetryVersion}
            onExpand={(wasPlaying) => onOpenMedia(0, wasPlaying)}
          />
        ) : (
          <OfflineMediaPlaceholder colors={colors} isOnline={isOnline} />
        )
      ) : mediaItems.length ? (
        <PostMediaGrid
          items={mediaItems}
          colors={colors}
          isOnline={isOnline}
          retryVersion={mediaRetryVersion}
          onPress={(index) => onOpenMedia(index, false)}
        />
      ) : null}

      {post.room ? (
        <View style={{ paddingHorizontal: horizontalPadding, paddingTop: 11 }}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Open ${post.room.name}`}
            onPress={() => router.push(`/(app)/room-chat/${post.room!.id}`)}
            style={({ pressed }) => [
              styles.roomAction,
              { backgroundColor: colors.primary, opacity: pressed ? 0.9 : 1 },
            ]}
          >
            <Ionicons name="chatbubbles-outline" size={17} color="#FFFFFF" />
            <Text style={styles.roomActionText}>
              {post.room.isMember || post.room.status !== "Live now"
                ? "Open Room"
                : "Join Room"}
            </Text>
          </Pressable>
        </View>
      ) : post.roomId ? (
        <View style={{ paddingHorizontal: horizontalPadding, paddingTop: 11 }}>
          <Pressable
            onPress={() => router.push(`/(app)/room-chat/${post.roomId}`)}
            style={({ pressed }) => [
              styles.roomAction,
              { backgroundColor: colors.primary, opacity: pressed ? 0.9 : 1 },
            ]}
          >
            <Ionicons name="chatbubbles-outline" size={17} color="#FFFFFF" />
            <Text style={styles.roomActionText}>Open Room</Text>
          </Pressable>
        </View>
      ) : null}

      <View
        style={[
          styles.postEngagementContainer,
          { paddingHorizontal: horizontalPadding },
        ]}
      >
        {reactionPickerVisible ? (
          <View style={styles.postReactionPicker}>
            <ReactionPicker
              colors={colors}
              onSelect={(type) => {
                setReactionPickerVisible(false);
                onLike(type);
              }}
            />
          </View>
        ) : null}

        <View style={styles.engagementActionsRow}>
          <View style={styles.engagementActionGroup}>
            <View style={styles.engagementActionItem}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Like post; hold for more reactions"
                onPress={() => onLike("like")}
                onLongPress={() => setReactionPickerVisible(true)}
                delayLongPress={260}
                hitSlop={6}
                style={({ pressed }) => [
                  styles.engagementActionButton,
                  { opacity: pressed ? 0.6 : 1 },
                ]}
              >
                <Ionicons
                  name={post.likedByMe ? "heart" : "heart-outline"}
                  size={20}
                  color={post.likedByMe ? colors.primary : colors.textSecondary}
                />
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`View all ${post.likes} reactions`}
                onPress={onShowLikes}
                hitSlop={6}
                style={styles.engagementActionCountButton}
              >
                <Text
                  style={[
                    styles.engagementActionCount,
                    { color: colors.textSecondary },
                  ]}
                >
                  {formatCompactCount(post.likes)}
                </Text>
              </Pressable>
            </View>

            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Comments${post.comments ? `, ${post.comments}` : ""}`}
              onPress={onComment}
              hitSlop={6}
              style={({ pressed }) => [
                styles.engagementActionButton,
                { opacity: pressed ? 0.6 : 1 },
              ]}
            >
              <Ionicons
                name="chatbubble-outline"
                size={19}
                color={colors.textSecondary}
              />
              <Text
                style={[
                  styles.engagementActionCount,
                  { color: colors.textSecondary },
                ]}
              >
                {formatCompactCount(post.comments)}
              </Text>
            </Pressable>

            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Share post${post.shares ? `, ${post.shares}` : ""}`}
              onPress={onShare}
              hitSlop={6}
              style={({ pressed }) => [
                styles.engagementActionButton,
                { opacity: pressed ? 0.6 : 1 },
              ]}
            >
              <Ionicons
                name="share-social-outline"
                size={19}
                color={colors.textSecondary}
              />
              <Text
                style={[
                  styles.engagementActionCount,
                  { color: colors.textSecondary },
                ]}
              >
                {formatCompactCount(post.shares)}
              </Text>
            </Pressable>
          </View>

          <View style={styles.postViews}>
            <Ionicons
              name="eye-outline"
              size={15}
              color={colors.textSecondary}
            />
            <Text
              style={[styles.postViewCount, { color: colors.textSecondary }]}
            >
              {formatCompactCount(post.viewCount)}
            </Text>
          </View>
        </View>

        {post.likes > 0 ? (
          <View style={styles.engagementMetaRow}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`View all ${post.likes} reactions`}
              onPress={onShowLikes}
              hitSlop={6}
              style={styles.postReactionSummaryButton}
            >
              <View style={styles.postReactionSummarySlot}>
                <ReactionSummary counts={post.reactionCounts} colors={colors} />
              </View>
            </Pressable>
          </View>
        ) : null}
      </View>
    </View>
  );
}

function AboutRow({
  icon,
  title,
  value,
  colors,
}: {
  icon: React.ComponentProps<typeof Ionicons>["name"];
  title: string;
  value: string;
  colors: ThemeColors;
}) {
  return (
    <View style={[styles.aboutRow, { borderBottomColor: colors.divider }]}>
      <Ionicons name={icon} size={20} color={colors.textSecondary} />
      <View style={styles.aboutText}>
        <Text style={[styles.aboutTitle, { color: colors.textSecondary }]}>
          {title}
        </Text>
      </View>
      <Text style={[styles.aboutValue, { color: colors.textPrimary }]}>
        {value}
      </Text>
    </View>
  );
}

function EmptyState({
  icon,
  title,
  text,
  colors,
}: {
  icon: React.ComponentProps<typeof Ionicons>["name"];
  title: string;
  text: string;
  colors: ThemeColors;
}) {
  return (
    <View style={styles.emptyState}>
      <View
        style={[
          styles.emptyIcon,
          { backgroundColor: colors.disabledBackground },
        ]}
      >
        <Ionicons name={icon} size={25} color={colors.textSecondary} />
      </View>
      <Text style={[styles.emptyTitle, { color: colors.textPrimary }]}>
        {title}
      </Text>
      <Text style={[styles.emptyText, { color: colors.textSecondary }]}>
        {text}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  feedPost: {
    width: "100%",
    alignSelf: "stretch",
    borderBottomWidth: 1,
    paddingTop: 14,
    paddingBottom: 3,
  },
  postAvatarImage: { width: "100%", height: "100%" },
  feedPostIdentity: { flex: 1, minWidth: 0, marginLeft: 10 },
  feedPostName: {
    flexShrink: 1,
    fontSize: 14.5,
    lineHeight: 20,
    fontWeight: "800",
  },
  feedPostMeta: {
    marginTop: 1,
    fontSize: 12,
    lineHeight: 17,
    fontWeight: "500",
  },
  feedPostMenu: {
    width: 36,
    height: 36,
    alignItems: "center",
    justifyContent: "center",
  },
  feedPostText: {
    marginTop: 11,
    marginBottom: 11,
    fontSize: 15,
    lineHeight: 21,
    fontWeight: "600",
  },
  feedPostRoomAction: {
    height: 43,
    alignSelf: "flex-start",
    paddingHorizontal: 17,
    borderRadius: 22,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
  },
  likesSheet: {
    maxHeight: "78%",
    minHeight: 320,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    paddingHorizontal: 16,
    paddingTop: 9,
    overflow: "hidden",
    borderWidth: StyleSheet.hairlineWidth,
    borderBottomWidth: 0,
    borderColor: "rgba(128,128,128,0.18)",
  },
  likesSheetHeader: {
    minHeight: 58,
    flexDirection: "row",
    alignItems: "center",
    borderBottomWidth: StyleSheet.hairlineWidth,
    paddingBottom: 9,
  },
  likesSheetTitle: { fontSize: 16, lineHeight: 21, fontWeight: "800" },
  likesSheetSubtitle: {
    marginTop: 2,
    fontSize: 11.5,
    lineHeight: 15,
    fontWeight: "500",
  },
  reactionSheetClose: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: "center",
    justifyContent: "center",
    marginLeft: 10,
  },
  reactionFilterList: {
    alignItems: "center",
    gap: 7,
    paddingTop: 11,
    paddingBottom: 11,
    paddingRight: 3,
  },
  reactionFilterChip: {
    height: 34,
    minWidth: 48,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 5,
    paddingHorizontal: 10,
    borderRadius: 17,
    borderWidth: StyleSheet.hairlineWidth,
  },
  reactionFilterAllText: { fontSize: 11.5, lineHeight: 15, fontWeight: "800" },
  reactionFilterCount: { fontSize: 11.5, lineHeight: 15, fontWeight: "700" },
  likesListContent: { paddingTop: 2, paddingBottom: 12 },
  likesPersonRow: {
    minHeight: 58,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 2,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  likesPersonAvatar: { width: 38, height: 38, borderRadius: 19 },
  likesPersonName: { fontSize: 13, lineHeight: 17, fontWeight: "700" },
  likesPersonUsername: {
    marginTop: 1,
    fontSize: 11,
    lineHeight: 14,
    fontWeight: "500",
  },
  reactionPersonBadge: {
    width: 31,
    height: 31,
    borderRadius: 16,
    alignItems: "center",
    justifyContent: "center",
    marginLeft: 4,
  },
  likesLoadingState: {
    minHeight: 72,
    alignItems: "center",
    justifyContent: "center",
  },
  likesEmptyState: {
    minHeight: 170,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 28,
    gap: 9,
  },
  likesEmptyText: {
    textAlign: "center",
    fontSize: 12.5,
    lineHeight: 19,
    fontWeight: "500",
  },
  likesLoadMore: {
    minHeight: 42,
    alignItems: "center",
    justifyContent: "center",
  },
  likesLoadMoreText: { fontSize: 13, fontWeight: "800" },
  safeArea: { flex: 1 },
  loadingScreen: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 28,
  },
  loadingTitle: {
    marginTop: 12,
    fontSize: 17,
    fontWeight: "800",
  },

  coverContainer: {
    height: 190,
    position: "relative",
  },
  coverContent: {
    flex: 1,
  },
  coverImage: {
    width: "100%",
    height: "100%",
  },
  coverPlaceholder: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  overlayButton: {
    position: "absolute",
    top: 14,
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: "center",
    justifyContent: "center",
  },
  backButton: { left: 16 },
  moreButton: { right: 16 },

  summary: {
    paddingTop: 24,
  },
  avatarRing: {
    width: 106,
    height: 106,
    borderRadius: 53,
    padding: 4,
    alignItems: "center",
    justifyContent: "center",
    marginTop: -72,
  },
  avatar: {
    width: 98,
    height: 98,
    borderRadius: 49,
  },

  identity: {
    marginTop: 12,
  },
  nameRow: {
    flexDirection: "row",
    alignItems: "center",
  },
  name: {
    fontSize: 25,
    lineHeight: 31,
    fontWeight: "900",
  },
  username: {
    marginTop: 2,
    fontSize: 14,
    fontWeight: "500",
  },
  verified: {
    width: 19,
    height: 19,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
    marginLeft: 7,
  },
  bio: {
    marginTop: 9,
    fontSize: 14,
    lineHeight: 20,
    fontWeight: "500",
  },
  quote: {
    marginTop: 8,
    fontSize: 13.5,
    lineHeight: 19,
    fontStyle: "italic",
  },

  statsRow: {
    flexDirection: "row",
    justifyContent: "space-around",
    marginTop: 20,
    paddingBottom: 18,
  },
  stat: {
    minWidth: 80,
    alignItems: "center",
  },
  statValue: {
    fontSize: 18,
    lineHeight: 24,
    fontWeight: "900",
  },
  statLabel: {
    marginTop: 2,
    fontSize: 12.5,
    lineHeight: 17,
    fontWeight: "500",
  },

  actionsRow: {
    flexDirection: "row",
    gap: 10,
  },
  followButton: {
    flex: 1,
    minHeight: 48,
    borderRadius: 24,
    borderWidth: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 7,
  },
  messageButton: {
    flex: 1,
    minHeight: 48,
    borderRadius: 24,
    borderWidth: 1.5,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 7,
  },
  actionText: {
    fontSize: 15,
    lineHeight: 20,
    fontWeight: "800",
  },
  messageText: {
    fontSize: 15,
    lineHeight: 20,
    fontWeight: "800",
  },

  currentRoomSection: {
    marginTop: 19,
  },
  sectionTitle: {
    fontSize: 16,
    lineHeight: 22,
    fontWeight: "900",
    marginBottom: 9,
  },
  currentRoomCard: {
    minHeight: 72,
    borderRadius: 16,
    borderWidth: 1,
    paddingHorizontal: 11,
    flexDirection: "row",
    alignItems: "center",
  },
  currentRoomMain: {
    flex: 1,
    minWidth: 0,
    flexDirection: "row",
    alignItems: "center",
  },
  roomIcon: {
    width: 46,
    height: 46,
    borderRadius: 23,
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
  },
  roomText: {
    flex: 1,
    minWidth: 0,
    marginLeft: 11,
  },
  roomName: {
    fontSize: 14.5,
    fontWeight: "800",
  },
  roomMeta: {
    marginTop: 2,
    fontSize: 11.5,
  },
  joinButton: {
    height: 38,
    minWidth: 68,
    paddingHorizontal: 14,
    borderRadius: 19,
    alignItems: "center",
    justifyContent: "center",
    marginLeft: 10,
  },
  joinButtonText: {
    color: "#FFFFFF",
    fontSize: 13,
    fontWeight: "900",
  },

  tabs: {
    height: 56,
    borderBottomWidth: 1,
    flexDirection: "row",
    marginTop: 20,
  },
  tab: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    position: "relative",
  },
  tabText: {
    fontSize: 15,
    fontWeight: "800",
  },
  tabIndicator: {
    position: "absolute",
    bottom: -1,
    left: 18,
    right: 18,
    height: 3,
    borderRadius: 3,
  },

  postCard: {
    paddingHorizontal: 18,
    paddingTop: 16,
    paddingBottom: 8,
    borderBottomWidth: 1,
  },
  postHeader: {
    flexDirection: "row",
    alignItems: "center",
  },
  postAvatar: {
    width: 45,
    height: 45,
    borderRadius: 22.5,
    borderWidth: 1,
    overflow: "hidden",
    alignItems: "center",
    justifyContent: "center",
  },
  postHeaderInfo: {
    flex: 1,
    minWidth: 0,
    marginLeft: 10,
  },
  postHeaderOptions: {
    width: 36,
    height: 36,
    marginLeft: 6,
    alignItems: "center",
    justifyContent: "center",
  },
  postName: {
    flexShrink: 1,
    fontSize: 14.5,
    lineHeight: 20,
    fontWeight: "800",
  },
  postMeta: { marginTop: 1, fontSize: 12, lineHeight: 17, fontWeight: "500" },
  postBody: {
    marginTop: 11,
    marginBottom: 11,
    fontSize: 15,
    lineHeight: 21,
    fontWeight: "600",
  },
  postRoomAction: {
    height: 43,
    alignSelf: "flex-start",
    paddingHorizontal: 17,
    borderRadius: 22,
    marginTop: 11,
    marginBottom: 8,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
  },
  postRoomActionText: {
    marginLeft: 7,
    color: "#FFFFFF",
    fontSize: 13,
    lineHeight: 18,
    fontWeight: "800",
  },
  moreMediaOverlay: {
    ...StyleSheet.absoluteFill,
    backgroundColor: "rgba(0,0,0,0.58)",
    alignItems: "center",
    justifyContent: "center",
  },
  moreMediaText: {
    color: "#FFFFFF",
    fontSize: 26,
    lineHeight: 32,
    fontWeight: "900",
  },
  postMedia: {
    width: "100%",
    height: 300,
    borderRadius: 0,
    overflow: "hidden",
    borderWidth: 0,
    borderColor: "rgba(0,0,0,0.04)",
    marginHorizontal: 0,
  },
  postFooter: {
    minHeight: 46,
    flexDirection: "row",
    alignItems: "center",
    gap: 18,
  },
  postMetric: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
  },
  postMetricText: {
    fontSize: 12.5,
    fontWeight: "600",
  },

  roomsSection: {
    paddingTop: 15,
  },
  roomCard: {
    minHeight: 82,
    borderRadius: 16,
    borderWidth: 1,
    padding: 12,
    marginBottom: 10,
    flexDirection: "row",
    alignItems: "center",
  },
  roomIconLarge: {
    width: 55,
    height: 55,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
  },
  roomCardText: {
    flex: 1,
    minWidth: 0,
    marginLeft: 12,
  },
  roomCardName: {
    fontSize: 15,
    fontWeight: "800",
  },
  roomCardDescription: {
    marginTop: 3,
    fontSize: 12.5,
    lineHeight: 18,
  },
  roomCardMeta: {
    marginTop: 5,
    fontSize: 11.5,
    fontWeight: "700",
  },
  roomCardAction: {
    flexShrink: 0,
    minWidth: 66,
    height: 36,
    marginLeft: 8,
  },

  postAction: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
  },

  videoPlayOverlay: {
    position: "absolute",
    top: "50%",
    left: "50%",
    width: 68,
    height: 68,
    marginLeft: -34,
    marginTop: -34,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 34,
    backgroundColor: "rgba(0,0,0,0.20)",
  },
  videoThumbnailPlayOverlay: {
    ...StyleSheet.absoluteFill,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(0,0,0,0.12)",
  },
  videoLoadingOverlay: {
    ...StyleSheet.absoluteFill,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(0,0,0,0.18)",
  },
  mediaDownloadButton: {
    position: "absolute",
    top: 8,
    right: 8,
    width: 31,
    height: 31,
    borderRadius: 16,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(0,0,0,0.58)",
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: "rgba(255,255,255,0.35)",
    zIndex: 4,
  },
  viewerMedia: { ...StyleSheet.absoluteFill },
  viewerVideoFrame: {
    width: "100%",
    height: "100%",
    backgroundColor: "#000000",
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
    position: "relative",
  },
  viewerInactiveVideo: {
    width: "100%",
    height: "100%",
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#111111",
  },
  postVideo: {
    width: "100%",
    height: "100%",
    alignSelf: "center",
  },

  organizationsSection: {
    paddingTop: 14,
    gap: 12,
  },
  organizationCard: {
    borderWidth: 1,
    borderRadius: 18,
    padding: 14,
  },
  organizationTapArea: {
    borderRadius: 14,
  },
  organizationHeader: {
    flexDirection: "row",
    alignItems: "center",
  },
  organizationLogo: {
    width: 58,
    height: 58,
    borderRadius: 15,
  },
  organizationLogoPlaceholder: {
    width: 58,
    height: 58,
    borderRadius: 15,
    alignItems: "center",
    justifyContent: "center",
  },
  organizationIdentity: {
    flex: 1,
    paddingLeft: 12,
    minWidth: 0,
  },
  organizationNameRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
  },
  organizationName: {
    flexShrink: 1,
    fontSize: 17,
    fontWeight: "900",
  },
  organizationUsername: {
    marginTop: 2,
    fontSize: 13,
    fontWeight: "600",
  },
  organizationCity: {
    marginTop: 3,
    fontSize: 12.5,
  },
  organizationDescription: {
    marginTop: 12,
    fontSize: 13.5,
    lineHeight: 19,
  },
  organizationWebsite: {
    marginTop: 12,
    minHeight: 44,
    borderWidth: 1,
    borderRadius: 13,
    paddingHorizontal: 11,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  organizationWebsiteText: {
    flex: 1,
    fontSize: 13,
    fontWeight: "700",
  },
  editSheet: {
    maxHeight: "88%",
    marginTop: "auto",
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    paddingHorizontal: 18,
    paddingTop: 15,
  },

  commentsList: {
    flex: 1,
    minHeight: 0,
  },
  commentListContent: {
    flexGrow: 1,
    paddingHorizontal: 14,
    paddingTop: 10,
    paddingBottom: 12,
  },
  commentModalRoot: {
    flex: 1,
    justifyContent: "flex-end",
  },
  commentSheet: {
    flex: 1,
    maxHeight: "88%",
    minHeight: 240,
    width: "100%",
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    overflow: "hidden",
  },
  sheetHandle: {
    width: 42,
    height: 4,
    borderRadius: 2,
    alignSelf: "center",
    marginBottom: 10,
  },
  commentSheetHandle: {
    width: 42,
    height: 4,
    borderRadius: 2,
    alignSelf: "center",
    marginTop: 9,
    marginBottom: 5,
  },
  defaultCommentAvatar: { alignItems: "center", justifyContent: "center" },
  commentLoadingState: {
    minHeight: 190,
    alignItems: "center",
    justifyContent: "center",
  },
  commentStateText: {
    marginTop: 5,
    fontSize: 12,
    lineHeight: 17,
    fontWeight: "500",
    textAlign: "center",
  },
  replyingBar: {
    minHeight: 40,
    paddingHorizontal: 16,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    borderTopWidth: 1,
  },
  replyingBarTextWrap: {
    flex: 1,
    minWidth: 0,
    marginRight: 10,
    flexDirection: "row",
    alignItems: "center",
  },
  replyingBarText: {
    marginLeft: 6,
    fontSize: 11.5,
    lineHeight: 16,
    fontWeight: "700",
  },
  commentBottomRow: {
    marginTop: 7,
    flexDirection: "row",
    alignItems: "flex-start",
    justifyContent: "space-between",
  },
  commentBubble: {
    flex: 1,
    minWidth: 0,
    marginLeft: 9,
    borderWidth: 1,
    borderRadius: 14,
    paddingHorizontal: 11,
    paddingTop: 9,
    paddingBottom: 8,
  },
  commentReplyButton: { flexDirection: "row", alignItems: "center" },
  commentReplyText: {
    marginLeft: 4,
    fontSize: 11.5,
    lineHeight: 16,
    fontWeight: "800",
  },

  commentsEmpty: {
    flex: 1,
    minHeight: 100,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 24,
  },

  commentRow: { flexDirection: "row", alignItems: "flex-start" },

  commentAvatar: {
    width: 34,
    height: 34,
    borderRadius: 17,
    borderWidth: 1,
    borderColor: "rgba(148,163,184,0.22)",
    marginTop: 1,
  },

  commentContent: {
    flex: 1,
    paddingLeft: 10,
  },

  commentAuthorRow: {
    flexDirection: "row",
    alignItems: "center",
    minWidth: 0,
  },

  commentAuthor: {
    flexShrink: 1,
    fontSize: 12.5,
    lineHeight: 17,
    fontWeight: "800",
  },

  commentUsername: {
    flexShrink: 1,
    marginLeft: 6,
    fontSize: 11.5,
    lineHeight: 16,
    fontWeight: "500",
  },

  commentBody: {
    marginTop: 4,
    fontSize: 13.5,
    lineHeight: 19,
    fontWeight: "500",
  },

  commentTime: { fontSize: 10.8, lineHeight: 15, fontWeight: "500" },

  commentComposer: {
    minHeight: 74,
    paddingHorizontal: 12,
    paddingTop: 9,
    paddingBottom: 11,
    borderTopWidth: 1,
    flexDirection: "row",
    alignItems: "flex-end",
  },

  commentInput: {
    flex: 1,
    minHeight: 44,
    maxHeight: 100,
    borderWidth: 1,
    borderRadius: 22,
    paddingHorizontal: 15,
    paddingVertical: 10,
    fontSize: 13.5,
    lineHeight: 19,
    fontWeight: "500",
  },

  commentSend: {
    width: 44,
    height: 44,
    marginLeft: 8,
    borderRadius: 22,
    alignItems: "center",
    justifyContent: "center",
  },
  shareModalRoot: { flex: 1, justifyContent: "flex-end" },
  shareModalBackdrop: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: "rgba(0,0,0,0.45)",
  },
  shareSheet: {
    maxHeight: "88%",
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    paddingHorizontal: 18,
    paddingTop: 15,
    overflow: "hidden",
  },
  shareSheetTitleWrap: {
    flex: 1,
    minWidth: 0,
    flexDirection: "row",
    alignItems: "center",
    marginRight: 14,
  },
  shareBackButton: {
    width: 32,
    height: 32,
    alignItems: "center",
    justifyContent: "center",
    marginRight: 4,
  },
  shareSheetTitleTextWrap: { flex: 1, minWidth: 0 },
  shareSheetSubtitle: {
    marginTop: 2,
    fontSize: 11.5,
    lineHeight: 16,
    fontWeight: "500",
  },
  shareOptionList: { paddingBottom: 10, gap: 9 },
  shareOption: {
    minHeight: 70,
    borderWidth: 1,
    borderRadius: 16,
    paddingHorizontal: 12,
    paddingVertical: 10,
    flexDirection: "row",
    alignItems: "center",
  },
  shareOptionIcon: {
    width: 44,
    height: 44,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
  },
  shareOptionTextWrap: { flex: 1, minWidth: 0, marginLeft: 12, marginRight: 8 },
  shareOptionTitle: { fontSize: 14, lineHeight: 19, fontWeight: "800" },
  shareOptionDescription: {
    marginTop: 2,
    fontSize: 11.5,
    lineHeight: 16,
    fontWeight: "500",
  },
  shareDestinationList: { maxHeight: 430 },
  shareDestinationRow: {
    minHeight: 68,
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: 9,
    borderBottomWidth: 1,
  },
  shareDestinationAvatar: { width: 46, height: 46, borderRadius: 14 },
  shareDestinationTextWrap: {
    flex: 1,
    minWidth: 0,
    marginLeft: 12,
    marginRight: 10,
  },
  shareDestinationName: { fontSize: 14, lineHeight: 19, fontWeight: "800" },
  shareDestinationMeta: {
    marginTop: 2,
    fontSize: 11.5,
    lineHeight: 16,
    fontWeight: "500",
  },
  shareLoadingState: {
    minHeight: 170,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 22,
  },
  shareLoadingText: {
    marginTop: 8,
    fontSize: 12.5,
    lineHeight: 18,
    fontWeight: "500",
  },
  shareEmptyState: {
    minHeight: 230,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 25,
  },
  shareEmptyIcon: {
    width: 54,
    height: 54,
    borderRadius: 18,
    alignItems: "center",
    justifyContent: "center",
  },
  shareEmptyTitle: {
    marginTop: 11,
    fontSize: 15,
    lineHeight: 21,
    fontWeight: "800",
    textAlign: "center",
  },
  shareEmptyText: {
    marginTop: 5,
    fontSize: 12.5,
    lineHeight: 19,
    fontWeight: "500",
    textAlign: "center",
  },

  aboutSection: {
    paddingTop: 5,
    paddingBottom: 10,
  },
  aboutCard: {
    width: "100%",
    marginTop: 14,
    paddingHorizontal: 16,
    paddingVertical: 15,
    borderWidth: 1,
    borderRadius: 16,
  },
  aboutCardHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  aboutCardHeaderLeft: {
    flexDirection: "row",
    alignItems: "center",
  },
  aboutCardTitle: {
    marginLeft: 11,
    fontSize: 16,
    lineHeight: 22,
    fontWeight: "800",
  },
  aboutCardDescription: {
    marginTop: 13,
    fontSize: 14,
    lineHeight: 21,
    fontWeight: "500",
  },
  aboutCardQuote: {
    marginTop: 12,
    paddingLeft: 11,
    borderLeftWidth: 3,
    fontSize: 13,
    lineHeight: 20,
    fontStyle: "italic",
  },
  aboutRow: {
    minHeight: 48,
    borderBottomWidth: 1,
    flexDirection: "row",
    alignItems: "center",
  },
  aboutText: {
    flex: 1,
    marginLeft: 13,
  },
  aboutTitle: {
    fontSize: 12,
    fontWeight: "600",
  },
  aboutValue: {
    marginTop: 3,
    fontSize: 14,
    lineHeight: 20,
    fontWeight: "700",
    textAlign: "right",
  },
  aboutInterestsRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    marginTop: 15,
  },
  aboutInterestPill: {
    minHeight: 32,
    marginRight: 7,
    marginBottom: 7,
    paddingHorizontal: 13,
    borderWidth: 1,
    borderRadius: 17,
    alignItems: "center",
    justifyContent: "center",
  },
  aboutInterestText: {
    fontSize: 12.5,
    lineHeight: 17,
    fontWeight: "700",
  },

  emptyState: {
    minHeight: 310,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 30,
    paddingTop: 36,
    paddingBottom: 36,
  },
  emptyIcon: {
    width: 58,
    height: 58,
    borderRadius: 29,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  emptyTitle: {
    marginTop: 14,
    fontSize: 17,
    lineHeight: 23,
    fontWeight: "800",
    textAlign: "center",
  },
  emptyText: {
    marginTop: 7,
    maxWidth: 330,
    fontSize: 13.5,
    lineHeight: 20,
    fontWeight: "500",
    textAlign: "center",
  },
  emptyDescription: {
    marginTop: 7,
    maxWidth: 330,
    fontSize: 13.5,
    lineHeight: 20,
    fontWeight: "500",
    textAlign: "center",
  },
  primaryButton: {
    marginTop: 18,
    height: 45,
    paddingHorizontal: 20,
    borderRadius: 23,
    alignItems: "center",
    justifyContent: "center",
  },
  primaryButtonText: {
    color: "#FFFFFF",
    fontSize: 14,
    fontWeight: "800",
  },

  modalRoot: { flex: 1, justifyContent: "flex-end" },
  modalBackdrop: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: "rgba(0,0,0,0.45)",
  },
  modalBackdropAbsolute: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: "rgba(0,0,0,0.48)",
  },
  // Use the same full-height modal root as My Profile. The native Modal
  // already covers the available screen; no hidden tab-bar offset is needed.
  profilePeopleModalRoot: {
    flex: 1,
    justifyContent: "flex-end",
  },
  profilePeopleModalBackdrop: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: "rgba(0,0,0,0.48)",
  },
  profilePeopleSheet: {
    maxHeight: "88%",
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    paddingHorizontal: 18,
    paddingTop: 15,
  },
  profilePeopleLoadingText: {
    marginTop: 8,
    fontSize: 13,
  },

  peopleSheet: {
    maxHeight: "82%",
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    paddingHorizontal: 18,
    paddingTop: 16,
  },
  sheetHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingBottom: 10,
  },
  sheetTitle: {
    fontSize: 19,
    fontWeight: "900",
  },
  peopleCountHint: {
    marginTop: 2,
    fontSize: 11.5,
    fontWeight: "600",
  },
  sheetSubtitle: {
    marginTop: 2,
    fontSize: 12,
  },
  peopleLoading: {
    minHeight: 180,
    alignItems: "center",
    justifyContent: "center",
  },
  personRow: {
    minHeight: 68,
    flexDirection: "row",
    alignItems: "center",
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  personAvatar: {
    width: 44,
    height: 44,
    borderRadius: 22,
  },
  personInfo: {
    flex: 1,
    minWidth: 0,
    marginLeft: 11,
  },
  personName: {
    fontSize: 14.5,
    fontWeight: "800",
  },
  personUsername: {
    marginTop: 2,
    fontSize: 11.5,
  },
  peopleEmpty: {
    minHeight: 220,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 26,
  },

  inAppDialogRoot: {
    flex: 1,
    justifyContent: "flex-end",
  },
  inAppDialogBackdrop: {
    ...StyleSheet.absoluteFill,
    backgroundColor: "rgba(0,0,0,0.48)",
  },
  inAppDialogSheet: {
    width: "100%",
    maxHeight: "82%",
    borderTopLeftRadius: 26,
    borderTopRightRadius: 26,
    borderWidth: StyleSheet.hairlineWidth,
    borderBottomWidth: 0,
    paddingHorizontal: 18,
    paddingTop: 9,
    overflow: "hidden",
  },
  inAppDialogHandle: {
    width: 42,
    height: 4,
    borderRadius: 2,
    alignSelf: "center",
    marginBottom: 14,
  },
  inAppDialogHeader: {
    flexDirection: "row",
    alignItems: "flex-start",
    paddingBottom: 16,
    gap: 11,
  },
  inAppDialogLeadIcon: {
    width: 42,
    height: 42,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
  },
  inAppDialogHeadingWrap: {
    flex: 1,
    minWidth: 0,
    paddingTop: 1,
  },
  inAppDialogTitle: {
    fontSize: 17.5,
    lineHeight: 23,
    fontWeight: "900",
  },
  inAppDialogMessage: {
    marginTop: 4,
    fontSize: 12.5,
    lineHeight: 18,
    fontWeight: "500",
  },
  inAppDialogClose: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: "center",
    justifyContent: "center",
    marginLeft: 2,
  },
  inAppDialogActions: {
    paddingBottom: 3,
    gap: 9,
  },
  inAppDialogAction: {
    minHeight: 58,
    borderRadius: 15,
    borderWidth: 1,
    paddingHorizontal: 11,
    paddingVertical: 8,
    flexDirection: "row",
    alignItems: "center",
    gap: 11,
  },
  inAppDialogActionIcon: {
    width: 40,
    height: 40,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
  },
  inAppDialogActionText: {
    flex: 1,
    minWidth: 0,
    fontSize: 14,
    fontWeight: "800",
  },
  inAppDialogPrimaryButton: {
    minHeight: 46,
    borderRadius: 15,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 16,
    marginTop: 2,
  },
  inAppDialogPrimaryButtonText: {
    color: "#FFFFFF",
    fontSize: 14,
    fontWeight: "900",
  },

  profileActionModalRoot: {
    flex: 1,
    justifyContent: "flex-end",
  },
  profileActionModalBackdrop: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: "rgba(0,0,0,0.45)",
  },
  profileActionSheet: {
    width: "100%",
    maxHeight: "78%",
    borderTopLeftRadius: 26,
    borderTopRightRadius: 26,
    paddingHorizontal: 18,
    paddingTop: 9,
    overflow: "hidden",
    borderWidth: StyleSheet.hairlineWidth,
    borderBottomWidth: 0,
  },
  profileActionSheetHandle: {
    width: 42,
    height: 4,
    borderRadius: 2,
    alignSelf: "center",
    marginBottom: 13,
  },
  profileActionSheetHeader: {
    flexDirection: "row",
    alignItems: "center",
    paddingBottom: 14,
  },
  profileActionSheetHeadingWrap: {
    flex: 1,
    minWidth: 0,
    paddingRight: 10,
  },
  profileActionSheetTitle: {
    fontSize: 18,
    lineHeight: 24,
    fontWeight: "900",
  },
  profileActionSheetSubtitle: {
    marginTop: 3,
    fontSize: 12,
    lineHeight: 17,
    fontWeight: "500",
  },
  profileActionSheetClose: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: "center",
    justifyContent: "center",
  },
  profileActionSheetOptions: {
    paddingBottom: 3,
    gap: 9,
  },
  profileActionOption: {
    minHeight: 66,
    borderRadius: 16,
    borderWidth: 1,
    paddingHorizontal: 11,
    paddingVertical: 9,
    flexDirection: "row",
    alignItems: "center",
  },
  profileActionOptionIcon: {
    width: 42,
    height: 42,
    borderRadius: 13,
    alignItems: "center",
    justifyContent: "center",
  },
  profileActionOptionTextWrap: {
    flex: 1,
    minWidth: 0,
    marginLeft: 11,
    marginRight: 8,
  },
  profileActionOptionTitle: {
    fontSize: 13.5,
    lineHeight: 18,
    fontWeight: "800",
  },
  profileActionOptionDescription: {
    marginTop: 2,
    fontSize: 11.5,
    lineHeight: 15,
    fontWeight: "500",
  },

  moreBackdrop: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.35)",
    alignItems: "flex-end",
    paddingTop: 66,
    paddingRight: 14,
  },
  moreMenu: {
    minWidth: 180,
    borderRadius: 16,
    borderWidth: 1,
    overflow: "hidden",
  },
  moreItem: {
    minHeight: 52,
    paddingHorizontal: 16,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  moreItemText: {
    fontSize: 14,
    fontWeight: "700",
  },

  videoExpandButton: {
    position: "absolute",
    right: 12,
    top: 12,
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: "rgba(0,0,0,0.58)",
    alignItems: "center",
    justifyContent: "center",
  },
  profileWaitingForConnection: {
    minHeight: 58,
    paddingHorizontal: 22,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
  },
  profileWaitingForConnectionText: {
    color: "#8B929E",
    fontSize: 12,
    fontWeight: "600",
    marginLeft: 9,
  },
  connectivityNotice: {
    position: "absolute",
    left: 16,
    right: 16,
    minHeight: 48,
    borderRadius: 15,
    paddingHorizontal: 15,
    paddingVertical: 11,
    flexDirection: "row",
    alignItems: "center",
    zIndex: 1000,
    elevation: 10,
    shadowColor: "#000000",
    shadowOpacity: 0.18,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 5 },
  },
  connectivityNoticeText: {
    flex: 1,
    color: "#FFFFFF",
    fontSize: 12.5,
    lineHeight: 17,
    fontWeight: "700",
    marginLeft: 10,
  },

  mediaViewerRoot: { flex: 1, backgroundColor: "#000000" },
  mediaViewerHeader: {
    height: 58,
    paddingHorizontal: 14,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  viewerHeaderButton: {
    width: 42,
    height: 42,
    alignItems: "center",
    justifyContent: "center",
  },
  mediaViewerCounter: { color: "#FFFFFF", fontSize: 13, fontWeight: "700" },
  mediaViewerFooter: {
    minHeight: 58,
    paddingHorizontal: 18,
    paddingVertical: 12,
    justifyContent: "center",
  },
  mediaViewerAuthor: { color: "#FFFFFF", fontSize: 13, fontWeight: "600" },
  viewerMenuRoot: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    justifyContent: "flex-end",
  },
  viewerMenuBackdrop: {
    ...StyleSheet.absoluteFill,
    backgroundColor: "rgba(0,0,0,0.50)",
  },
  viewerMenuSheet: {
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    paddingHorizontal: 18,
    paddingTop: 10,
    paddingBottom: 24,
  },
  viewerMenuHandle: {
    width: 42,
    height: 4,
    borderRadius: 2,
    alignSelf: "center",
    backgroundColor: "#9CA3AF",
    marginBottom: 15,
  },
  viewerMenuTitle: {
    fontSize: 17,
    lineHeight: 23,
    fontWeight: "900",
    marginBottom: 10,
  },
  viewerMenuOption: {
    minHeight: 52,
    flexDirection: "row",
    alignItems: "center",
    gap: 13,
  },
  viewerMenuOptionText: {
    flex: 1,
    fontSize: 14,
    lineHeight: 19,
    fontWeight: "600",
  },
  postViews: { flexDirection: "row", alignItems: "center", columnGap: 5 },
  postViewCount: {
    fontSize: 12.5,
    fontWeight: "600",
  },
  postEngagementContainer: {
    paddingTop: 2,
    paddingBottom: 7,
    position: "relative",
  },
  postReactionPicker: {
    position: "absolute",
    left: 0,
    bottom: 52,
    zIndex: 30,
    maxWidth: "96%",
  },
  engagementActionsRow: {
    minHeight: 46,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  engagementActionGroup: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "flex-start",
    columnGap: 18,
  },
  engagementActionItem: {
    flexDirection: "row",
    alignItems: "center",
    columnGap: 5,
  },
  engagementActionButton: {
    height: 42,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "flex-start",
    columnGap: 5,
  },
  engagementActionCountButton: {
    height: 42,
    justifyContent: "center",
  },
  engagementActionCount: {
    fontSize: 12.5,
    fontWeight: "600",
  },
  engagementMetaRow: {
    minHeight: 20,
    flexDirection: "row",
    alignItems: "center",
    paddingTop: 1,
    paddingLeft: 1,
  },
  postReactionSummaryButton: {
    flexDirection: "row",
    alignItems: "center",
    minHeight: 20,
  },
  postReactionSummarySlot: {
    width: 48,
    minHeight: 20,
    alignItems: "center",
    justifyContent: "center",
  },
  roomAction: {
    height: 43,
    alignSelf: "flex-start",
    paddingHorizontal: 17,
    borderRadius: 22,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
  },
  roomActionText: {
    marginLeft: 7,
    color: "#FFFFFF",
    fontSize: 13,
    lineHeight: 18,
    fontWeight: "800",
  },
  reportPostOptionsScroll: { flexShrink: 1, maxHeight: "70%" },
});

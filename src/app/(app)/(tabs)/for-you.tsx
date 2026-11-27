import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  ActivityIndicator,
  Alert,
  BackHandler,
  Image,
  Keyboard,
  KeyboardAvoidingView,
  LayoutAnimation,
  Modal,
  Platform,
  PanResponder,
  Pressable,
  RefreshControl,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TextInput,
  ToastAndroid,
  UIManager,
  useColorScheme,
  useWindowDimensions,
  View,
} from "react-native";
import {
  SafeAreaView,
  useSafeAreaInsets,
} from "react-native-safe-area-context";
import * as Clipboard from "expo-clipboard";
import * as ExpoLinking from "expo-linking";
import * as WebBrowser from "expo-web-browser";
import { Ionicons } from "@expo/vector-icons";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { useVideoPlayer, VideoView } from "expo-video";
import * as ImagePicker from "expo-image-picker";
import * as ImageManipulator from "expo-image-manipulator";
import { File, Paths } from "expo-file-system";
import {
  AudioModule,
  RecordingPresets,
  setAudioModeAsync,
  useAudioRecorder,
  useAudioPlayer,
  useAudioPlayerStatus,
} from "expo-audio";

import { useAuth } from "@/features/auth/AuthProvider";
import { supabase } from "@/lib/supabase";
import { themes, type ThemeColors } from "@/theme/colors";

// Enable smooth expand/collapse layout transitions on Android.
if (Platform.OS === "android") {
  (UIManager as any).setLayoutAnimationEnabledExperimental?.(true);
}

const FALLBACK_AVATAR = require("@/assets/images/icon.png");
const PROFILE_BUCKET = "profile-media";
const ROOM_BUCKET = "room-media";
const SIGNED_URL_SECONDS = 60 * 60;
const MAX_FEED_POSTS = 60;
const MAX_FEED_CANDIDATES = 180;

// A room is shown in Live Now only when its messages meet the same
// activity thresholds used by the Messages screen.
const LIVE_WINDOW_MS = 5 * 60 * 1000;
const LIVE_RECENT_WINDOW_MS = 60 * 1000;
const LIVE_MIN_MESSAGES_5M = 8;
const LIVE_MIN_UNIQUE_USERS_5M = 3;
const LIVE_MIN_MESSAGES_1M = 2;

type FeedTab = "forYou" | "following";

type Room = {
  id: string;
  name: string;
  description: string | null;
  imageUrl: string | null;
  people: number;
  status: string;
  visibility: string;
  isMember?: boolean;
};

type PostMediaItem = {
  id: string;
  url: string;
  path: string | null;
  mediaType: string | null;
  sortOrder: number;
  durationMs?: number | null;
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

type Post = {
  id: string;
  authorType: "person" | "organization";
  authorId: string;
  name: string;
  username: string | null;
  avatarUrl: string | null;
  verified: boolean;
  time: string;
  createdAt: string;
  text: string;
  mediaUrl: string | null;
  mediaPath: string | null;
  mediaType: string | null;
  mediaItems: PostMediaItem[];
  taggedPeople?: TaggedPostPerson[];
  viewCount: number;
  savedByMe: boolean;
  likes: number;
  comments: number;
  shares: number;
  likedByMe: boolean;
  reactionCounts?: ReactionCounts;
  myReaction?: ReactionType | null;
  room: Room | null;
  roomId: string | null;
  topicId: string | null;
  score: number;
};

type CommentItem = {
  id: string;
  postId: string;
  authorId: string;
  authorName: string;
  authorUsername: string | null;
  avatarUrl: string | null;
  body: string;
  createdAt: string;
  parentCommentId: string | null;
  likes: number;
  likedByMe: boolean;
  reactionCounts?: ReactionCounts;
  myReaction?: ReactionType | null;
  mediaItems?: CommentMediaItem[];
};

type CommentNode = CommentItem & { children: CommentNode[] };

type ReactionType = "like" | "love" | "laugh" | "wow" | "sad" | "angry";
type ReactionCounts = Record<ReactionType, number>;
type CommentMediaDraft = {
  uri: string;
  mimeType: string;
  mediaType: "image" | "audio";
  durationMs?: number | null;
  width?: number;
  height?: number;
};
type CommentMediaItem = {
  id: string;
  url: string;
  path: string | null;
  mediaType: "image" | "audio";
  mimeType: string | null;
  durationMs: number | null;
  sortOrder: number;
};
type ReactionPerson = {
  id: string;
  name: string;
  username: string | null;
  avatarUrl: string | null;
  reactionType: ReactionType;
};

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

function AudioClipPlayer({
  uri,
  colors,
  compact = false,
}: {
  uri: string;
  colors: ThemeColors;
  compact?: boolean;
}) {
  // A single player component is shared by post voice notes and comment voice notes.
  // A 100ms status interval keeps the progress indicator responsive while playing.
  const player = useAudioPlayer(uri, { updateInterval: 100 });
  const status = useAudioPlayerStatus(player);
  const duration = Number(status.duration ?? 0);
  const currentTime = Number(status.currentTime ?? 0);
  const [isScrubbing, setIsScrubbing] = useState(false);
  const [scrubTime, setScrubTime] = useState(0);
  const railRef = useRef<View | null>(null);
  const railPageX = useRef(0);
  const railWidth = useRef(0);
  const durationRef = useRef(duration);
  const playingRef = useRef(Boolean(status.playing));
  const scrubTimeRef = useRef(0);
  const wasPlayingBeforeScrub = useRef(false);

  durationRef.current = duration;
  playingRef.current = Boolean(status.playing);
  scrubTimeRef.current = scrubTime;

  const displayedTime = isScrubbing ? scrubTime : currentTime;
  const progress =
    duration > 0 ? Math.max(0, Math.min(1, displayedTime / duration)) : 0;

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
          accessibilityLabel="Voice note playback position"
          accessibilityValue={{
            min: 0,
            max: Math.round(duration),
            now: Math.round(displayedTime),
            text: `${formatVoiceTime(displayedTime)} of ${formatVoiceTime(duration)}`,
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
              backgroundColor: colors.border,
              overflow: "visible",
            }}
          >
            <View
              style={{
                width: `${progress * 100}%`,
                height: 4,
                borderRadius: 4,
                backgroundColor: colors.primary,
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
              backgroundColor: colors.primary,
              borderWidth: 2,
              borderColor: colors.surface,
            }}
          />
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
                <Pressable
                  key={person.id}
                  disabled={isBlocked(person.id)}
                  onPress={() => {
                    onClose();
                    onOpenProfile(person.id);
                  }}
                  accessibilityRole="button"
                  accessibilityLabel={`${person.name}, reacted ${reactionLabel}`}
                  style={[
                    styles.likesPersonRow,
                    { borderBottomColor: colors.divider },
                  ]}
                >
                  {person.avatarUrl ? (
                    <Image
                      source={{ uri: person.avatarUrl }}
                      style={styles.likesPersonAvatar}
                      resizeMode="cover"
                      fadeDuration={0}
                    />
                  ) : (
                    <View
                      style={[
                        styles.likesPersonAvatar,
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
                  <View style={{ flex: 1, minWidth: 0 }}>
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
                  </View>
                  <View
                    style={[
                      styles.reactionPersonBadge,
                      { backgroundColor: colors.background },
                    ]}
                  >
                    <ReactionEmoji type={person.reactionType} size={22} />
                  </View>
                </Pressable>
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
type ShareDestinationMode = "menu" | "room" | "message";
type DirectShareTarget = {
  chatId: string;
  userId: string;
  name: string;
  username: string | null;
  avatarUrl: string | null;
};

type ForYouActionSheetState =
  | { kind: "post-options"; post: Post }
  | { kind: "delete-post-confirm"; post: Post }
  | { kind: "comment-options"; comment: CommentItem }
  | { kind: "delete-comment-confirm"; comment: CommentItem }
  | { kind: "report-post"; post: Post }
  | { kind: "report-comment"; comment: CommentItem }
  | null;

const forYouCache = new Map<
  string,
  {
    posts: Post[];
    avatarUrl: string | null;
    liveRooms: Room[];
    cachedAt: number;
  }
>();

type ProfileRow = {
  id: string;
  display_name: string | null;
  username: string | null;
  profile_photo_url: string | null;
  status?: string | null;
  show_likes_publicly?: boolean | null;
};

type OrganizationRow = {
  id: string;
  name: string;
  username: string | null;
  logo_url: string | null;
  is_verified: boolean | null;
  status?: string | null;
};

type RawRoom = Record<string, any>;
type RawPost = Record<string, any>;

function safeString(value: unknown, fallback = "") {
  return typeof value === "string" ? value.trim() : fallback;
}

/**
 * Open ordinary website links in a real browser Custom Tab. On Android this
 * avoids handing https links to unrelated apps that register broken web-link
 * handlers (for example, an embedded webview activity that is not exported).
 */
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

function RichText({
  value,
  style,
  colors,
  onHashtagPress,
  numberOfLines,
}: {
  value: string;
  style: any;
  colors: ThemeColors;
  onHashtagPress?: (tag: string) => void;
  numberOfLines?: number;
}) {
  const tokens =
    value.match(
      /https?:\/\/[^\s<>]+|www\.[^\s<>]+|(?:[A-Za-z0-9-]+\.)+[A-Za-z]{2,}(?:\/[^\s<>]*)?|#[A-Za-z0-9_]+|@[A-Za-z0-9_]{2,30}/gi,
    ) ?? [];
  if (!tokens.length)
    return (
      <Text style={style} numberOfLines={numberOfLines}>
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
            void openExternalUrl(url, "[1Go For You]");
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
    <Text style={style} numberOfLines={numberOfLines}>
      {children}
    </Text>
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
      userId: String(person.user_id ?? ""),
      displayName: String(person.display_name ?? person.username ?? "1Go User"),
      username: String(person.username ?? "").replace(/^@+/, "") || null,
    }))
    .filter((person: TaggedPostPerson) => Boolean(person.userId));
}

function feedSessionVariation(seed: string, postId: string) {
  // Refresh-specific variety is strong enough to rotate similarly relevant
  // candidates while leaving the relevance score as the primary signal.
  let hash = 2166136261;
  const input = `${seed}:${postId}`;
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return ((hash >>> 0) / 0xffffffff) * 12;
}

function parseDate(value: unknown) {
  const text = safeString(value);
  if (!text) return 0;
  const parsed = Date.parse(text);
  return Number.isNaN(parsed) ? 0 : parsed;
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

async function loadRoomLiveMetrics(
  roomIds: string[],
): Promise<Map<string, boolean>> {
  const result = new Map<string, boolean>();
  if (roomIds.length === 0) return result;

  const now = Date.now();
  const fiveMinuteCutoff = new Date(now - LIVE_WINDOW_MS).toISOString();

  const { data, error } = await supabase
    .from("room_messages")
    .select("room_id, sender_id, created_at")
    .in("room_id", roomIds)
    .gte("created_at", fiveMinuteCutoff)
    .is("deleted_at", null)
    .order("created_at", { ascending: false })
    .limit(Math.min(Math.max(roomIds.length * 60, 500), 5000));

  if (error) {
    console.warn("[1Go For You] Room live metrics unavailable:", error);
    return result;
  }

  const byRoom = new Map<
    string,
    { timestamps: number[]; senders: Set<string> }
  >();

  for (const row of data ?? []) {
    const roomId = safeString(row.room_id);
    const senderId = safeString(row.sender_id);
    const createdAt = parseDate(row.created_at);
    if (!roomId || !createdAt) continue;

    const bucket = byRoom.get(roomId) ?? {
      timestamps: [],
      senders: new Set<string>(),
    };
    bucket.timestamps.push(createdAt);
    if (senderId) bucket.senders.add(senderId);
    byRoom.set(roomId, bucket);
  }

  for (const roomId of roomIds) {
    const bucket = byRoom.get(roomId);
    if (!bucket) {
      result.set(roomId, false);
      continue;
    }

    const recentCutoff = now - LIVE_RECENT_WINDOW_MS;
    const messagesLastMinute = bucket.timestamps.filter(
      (timestamp) => timestamp >= recentCutoff,
    ).length;
    const messagesLastFive = bucket.timestamps.length;
    const uniqueUsersLastFive = bucket.senders.size;

    result.set(
      roomId,
      messagesLastFive >= LIVE_MIN_MESSAGES_5M &&
        uniqueUsersLastFive >= LIVE_MIN_UNIQUE_USERS_5M &&
        messagesLastMinute >= LIVE_MIN_MESSAGES_1M,
    );
  }

  return result;
}

function formatCompactCount(value: number) {
  if (value < 1000) return String(Math.max(0, value));
  return new Intl.NumberFormat(undefined, {
    notation: "compact",
    maximumFractionDigits: 1,
  }).format(value);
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

function getProfileName(profile?: ProfileRow | null) {
  return (
    safeString(profile?.display_name) ||
    safeString(profile?.username) ||
    "1Go User"
  );
}

function getUsername(value?: string | null) {
  const username = safeString(value).replace(/^@+/, "");
  return username ? `@${username}` : null;
}

function normalizeStoragePath(bucket: string, value: string) {
  if (!value) return "";
  const publicMarker = `/storage/v1/object/public/${bucket}/`;
  const signMarker = `/storage/v1/object/sign/${bucket}/`;
  if (value.includes(publicMarker))
    return decodeURIComponent(value.split(publicMarker)[1] || "");
  if (value.includes(signMarker))
    return decodeURIComponent(value.split(signMarker)[1]?.split("?")[0] || "");
  return value.replace(/^\/+/, "");
}

async function resolvePrivateUrl(
  bucket: string,
  value: string | null | undefined,
) {
  if (!value) return null;
  if (/^https?:\/\//i.test(value)) return value;
  const path = normalizeStoragePath(bucket, value);
  if (!path) return null;
  const { data, error } = await supabase.storage
    .from(bucket)
    .createSignedUrl(path, SIGNED_URL_SECONDS);
  if (error || !data?.signedUrl) return null;
  return data.signedUrl;
}

function roomFromRow(
  row: RawRoom | null | undefined,
  imageUrl: string | null,
): Room | null {
  if (!row?.id) return null;
  return {
    id: String(row.id),
    name: safeString(row.name, "Room"),
    description: safeString(row.description) || null,
    imageUrl,
    people: Number(row.current_participants ?? 0) || 0,
    status: safeString(row.status, "active"),
    visibility: safeString(row.visibility, "public"),
  };
}

function buildCommentTree(rows: CommentItem[]) {
  const byId = new Map<string, CommentNode>();
  const roots: CommentNode[] = [];
  rows.forEach((row) => byId.set(row.id, { ...row, children: [] }));
  rows.forEach((row) => {
    const node = byId.get(row.id);
    if (!node) return;
    if (row.parentCommentId && byId.has(row.parentCommentId))
      byId.get(row.parentCommentId)!.children.push(node);
    else roots.push(node);
  });
  return roots;
}

function PostVideo({
  uri,
  colors,
  onExpand,
  isActive,
}: {
  uri: string;
  colors: ThemeColors;
  onExpand?: () => void;
  isActive: boolean;
}) {
  const player = useVideoPlayer(uri);
  useEffect(() => {
    if (!isActive) player.pause();
  }, [isActive, player]);
  return (
    <View
      style={{
        width: "100%",
        aspectRatio: 16 / 9,
        maxHeight: 390,
        backgroundColor: colors.disabledBackground,
        overflow: "hidden",
      }}
    >
      <VideoView
        player={player}
        style={styles.postVideo}
        contentFit="contain"
        nativeControls
      />
      {onExpand ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Open video preview"
          onPress={onExpand}
          style={styles.videoExpandButton}
          hitSlop={8}
        >
          <Ionicons name="expand-outline" size={18} color="#FFFFFF" />
        </Pressable>
      ) : null}
    </View>
  );
}

function ViewerVideo({ uri }: { uri: string }) {
  const player = useVideoPlayer(uri);
  return (
    <VideoView
      player={player}
      style={styles.viewerMedia}
      contentFit="contain"
      nativeControls
    />
  );
}

function AdaptivePostMediaTile({
  item,
  index,
  total,
  colors,
  onPress,
  moreCount = 0,
}: {
  item: PostMediaItem;
  index: number;
  total: number;
  colors: ThemeColors;
  onPress: (index: number) => void;
  moreCount?: number;
}) {
  const isVideo = Boolean(item.mediaType?.toLowerCase().includes("video"));
  const isAudio = Boolean(item.mediaType?.toLowerCase().includes("audio"));
  const [aspectRatio, setAspectRatio] = useState(
    isAudio ? 2.35 : isVideo ? 16 / 9 : 4 / 5,
  );
  return (
    <Pressable
      onPress={() => onPress(index)}
      accessibilityRole="button"
      accessibilityLabel={
        isAudio
          ? `Play voice note ${index + 1}`
          : isVideo
            ? `Play video ${index + 1}`
            : `Preview photo ${index + 1}`
      }
      style={{
        width: total === 1 || (total === 3 && index === 2) ? "100%" : "49.7%",
        aspectRatio,
        maxHeight: total === 1 || (total === 3 && index === 2) ? 390 : 230,
        minHeight: total === 1 ? 140 : 90,
        position: "relative",
        overflow: "hidden",
        backgroundColor: isAudio ? colors.surface : "#17191E",
        borderColor: isAudio ? colors.border : "transparent",
        borderWidth: isAudio ? StyleSheet.hairlineWidth : 0,
      }}
    >
      {isVideo ? (
        <View
          style={{
            flex: 1,
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: "#17191E",
          }}
        >
          <Ionicons name="play-circle" size={38} color="#FFFFFF" />
        </View>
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
        <Image
          source={{ uri: item.url }}
          style={{ width: "100%", height: "100%" }}
          resizeMode="contain"
          fadeDuration={0}
          onLoad={(event) => {
            const width = event.nativeEvent.source?.width ?? 0;
            const height = event.nativeEvent.source?.height ?? 0;
            if (width > 0 && height > 0)
              setAspectRatio(Math.max(0.55, Math.min(2.1, width / height)));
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
}: {
  items: PostMediaItem[];
  colors: ThemeColors;
  onPress: (index: number) => void;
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
          moreCount={index === 3 ? Math.max(0, items.length - 4) : 0}
        />
      ))}
    </View>
  );
}

function PostMediaViewer({
  visible,
  post,
  initialIndex,
  colors,
  onClose,
  onShareMedia,
}: {
  visible: boolean;
  post: Post | null;
  initialIndex: number;
  colors: ThemeColors;
  onClose: () => void;
  onShareMedia: (
    uri: string,
    kind: "photo" | "video",
    storagePath?: string | null,
  ) => void;
}) {
  const { width, height } = useWindowDimensions();
  const scrollRef = useRef<ScrollView | null>(null);
  const [activeIndex, setActiveIndex] = useState(initialIndex);
  const [menuVisible, setMenuVisible] = useState(false);
  const media = post?.mediaItems ?? [];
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
          {isVideo ? (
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
              {item.mediaType?.toLowerCase().includes("video") ? (
                index === activeIndex ? (
                  <ViewerVideo uri={item.url} />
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
                    <AudioClipPlayer uri={item.url} colors={colors} />
                  </View>
                ) : (
                  <Ionicons
                    name="mic-circle-outline"
                    size={64}
                    color="#FFFFFF"
                  />
                )
              ) : (
                <Image
                  source={{ uri: item.url }}
                  style={{ width, height: height - 150 }}
                  resizeMode="contain"
                  fadeDuration={0}
                />
              )}
            </View>
          ))}
        </ScrollView>
        <View style={styles.mediaViewerFooter}>
          <Text numberOfLines={2} style={styles.mediaViewerAuthor}>
            {post.name}
          </Text>
        </View>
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

function RoomThumbnail({
  uri,
  style,
  color,
  backgroundColor,
  iconSize = 22,
}: {
  uri: string | null;
  style: any;
  color: string;
  backgroundColor: string;
  iconSize?: number;
}) {
  const [imageFailed, setImageFailed] = useState(false);
  useEffect(() => setImageFailed(false), [uri]);

  if (uri && !imageFailed) {
    return (
      <Image
        source={{ uri }}
        style={style}
        resizeMode="cover"
        fadeDuration={0}
        onError={() => setImageFailed(true)}
      />
    );
  }

  return (
    <View
      style={[
        style,
        {
          backgroundColor,
          alignItems: "center",
          justifyContent: "center",
        },
      ]}
    >
      <Ionicons name="people-outline" size={iconSize} color={color} />
    </View>
  );
}

function LiveRoomCard({ room, colors }: { room: Room; colors: ThemeColors }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Open ${room.name}`}
      onPress={() => router.push(`/(app)/room-chat/${room.id}`)}
      style={({ pressed }) => [
        styles.liveRoomCard,
        {
          backgroundColor: colors.surface,
          borderColor: colors.border,
          opacity: pressed ? 0.88 : 1,
        },
      ]}
    >
      <RoomThumbnail
        uri={room.imageUrl}
        style={styles.liveRoomImage}
        color={colors.textSecondary}
        backgroundColor={colors.disabledBackground}
        iconSize={25}
      />
      <View style={styles.liveRoomOverlay} />
      <View style={styles.liveRoomText}>
        <Text numberOfLines={1} style={styles.liveRoomName}>
          {room.name}
        </Text>
        <Text style={styles.liveRoomPeople}>
          {room.people} {room.people === 1 ? "person" : "people"}
        </Text>
      </View>
    </Pressable>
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

function PostCard({
  post,
  colors,
  horizontalPadding,
  onLike,
  onShowLikes,
  onComment,
  onShare,
  onOptions,
  onOpenMedia,
  onPostLayout,
  onHashtagPress,
  isAuthorBlocked,
  currentUserId,
  isActiveForVideo,
}: {
  post: Post;
  colors: ThemeColors;
  horizontalPadding: number;
  onLike: (selectedType?: ReactionType) => void;
  onShowLikes: () => void;
  onComment: () => void;
  onShare: () => void;
  onOptions: () => void;
  onOpenMedia: (index: number) => void;
  onPostLayout: (y: number, height: number) => void;
  onHashtagPress: (tag: string) => void;
  isAuthorBlocked: boolean;
  currentUserId: string | null;
  isActiveForVideo: boolean;
}) {
  const [postTextExpanded, setPostTextExpanded] = useState(false);
  const [reactionPickerVisible, setReactionPickerVisible] = useState(false);
  // Keep the expand control independent of a second, invisible measuring Text.
  // On Android that overlapping measurement view can interfere with hit testing
  // for inline-only posts. A conservative length/newline check keeps the control
  // available for long text while avoiding a second Text layer over the button.
  const showPostTextToggle =
    post.text.trim().length > 70 || post.text.includes("\n");

  // Reset the expansion state when a virtualized card is reused for another post.
  useEffect(() => {
    setPostTextExpanded(false);
  }, [post.id, post.text]);

  const togglePostTextExpanded = () => {
    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    setPostTextExpanded((expanded) => !expanded);
  };

  const openAuthor = () => {
    if (isAuthorBlocked) return;
    if (post.authorType === "person" && post.authorId === currentUserId) {
      router.push("/(app)/(tabs)/profile" as any);
      return;
    }
    if (post.authorType === "organization") {
      router.push({
        pathname: "/(app)/organization-profile",
        params: { id: post.authorId },
      });
      return;
    }
    router.push({
      pathname: "/(app)/profile/[id]",
      params: { id: post.authorId },
    });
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
  const firstIsVideo = Boolean(
    mediaItems[0]?.mediaType?.toLowerCase().includes("video"),
  );
  const firstIsAudio = Boolean(
    mediaItems[0]?.mediaType?.toLowerCase().includes("audio"),
  );
  return (
    <View
      onLayout={(event) =>
        onPostLayout(
          event.nativeEvent.layout.y,
          event.nativeEvent.layout.height,
        )
      }
      style={[
        styles.post,
        { backgroundColor: colors.surface, borderBottomColor: colors.divider },
      ]}
    >
      <View
        style={[styles.postHeader, { paddingHorizontal: horizontalPadding }]}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Open ${post.name}`}
          disabled={isAuthorBlocked}
          onPress={openAuthor}
          style={[
            styles.postAvatar,
            { backgroundColor: colors.background, borderColor: colors.border },
          ]}
        >
          {post.avatarUrl ? (
            <Image
              source={{ uri: post.avatarUrl }}
              style={styles.postAvatarImage}
              resizeMode="cover"
              fadeDuration={0}
            />
          ) : (
            <Ionicons
              name={
                post.authorType === "organization"
                  ? "business-outline"
                  : "person-outline"
              }
              size={22}
              color={colors.textSecondary}
            />
          )}
        </Pressable>
        <Pressable
          onPress={openAuthor}
          disabled={isAuthorBlocked}
          style={styles.postIdentity}
        >
          <View style={styles.postNameRow}>
            <Text
              numberOfLines={1}
              style={[styles.postName, { color: colors.textPrimary }]}
            >
              {post.name}
            </Text>
            {post.verified ? (
              <View
                style={[
                  styles.verifiedCircle,
                  { backgroundColor: colors.primary },
                ]}
              >
                <Ionicons name="checkmark" size={10} color="#FFFFFF" />
              </View>
            ) : null}
          </View>
          <Text style={[styles.postMeta, { color: colors.textSecondary }]}>
            {post.username || "1Go"} · {post.time}
          </Text>
          <TaggedPeopleLine taggedPeople={post.taggedPeople} colors={colors} />
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Post options"
          hitSlop={10}
          style={styles.postMenu}
          onPress={onOptions}
        >
          <Ionicons
            name="ellipsis-horizontal"
            size={20}
            color={colors.textSecondary}
          />
        </Pressable>
      </View>
      {post.text ? (
        <View
          style={{ paddingHorizontal: horizontalPadding, position: "relative" }}
        >
          <RichText
            value={post.text}
            colors={colors}
            onHashtagPress={onHashtagPress}
            numberOfLines={postTextExpanded ? undefined : 2}
            style={[styles.postText, { color: colors.textPrimary }]}
          />
          {showPostTextToggle ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={
                postTextExpanded ? "Show less post text" : "Read more post text"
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
                {postTextExpanded ? "See less" : "Read more"}
              </Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}
      {mediaItems.length ? (
        firstIsAudio && mediaItems.length === 1 ? (
          <View
            style={{ paddingHorizontal: horizontalPadding, paddingTop: 10 }}
          >
            <AudioClipPlayer uri={mediaItems[0].url} colors={colors} />
          </View>
        ) : firstIsVideo && mediaItems.length === 1 ? (
          <PostVideo
            uri={mediaItems[0].url}
            colors={colors}
            onExpand={() => onOpenMedia(0)}
            isActive={isActiveForVideo}
          />
        ) : (
          <PostMediaGrid
            items={mediaItems}
            colors={colors}
            onPress={onOpenMedia}
          />
        )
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
              {post.room.isMember || post.room.status !== "active"
                ? "Open Room"
                : "Join Room"}
            </Text>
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

function CommentNodeView({
  node,
  depth,
  ancestorTop,
  targetCommentId,
  onTargetCommentLayout,
  colors,
  currentUserId,
  onReply,
  onLike,
  onShowLikes,
  onPreviewImage,
  onOptions,
  onOpenProfile,
  isBlocked,
  onHashtagPress,
}: {
  node: CommentNode;
  depth: number;
  ancestorTop: number;
  targetCommentId: string | null;
  onTargetCommentLayout: (commentId: string, y: number) => void;
  colors: ThemeColors;
  currentUserId: string | null;
  onReply: (comment: CommentItem) => void;
  onLike: (comment: CommentItem, selectedType?: ReactionType) => void;
  onShowLikes: (comment: CommentItem) => void;
  onPreviewImage: (media: CommentMediaItem) => void;
  onOptions: (comment: CommentItem) => void;
  onOpenProfile: (userId: string) => void;
  isBlocked: (userId: string) => boolean;
  onHashtagPress: (tag: string) => void;
}) {
  const indentation = Math.min(72, depth * 18);
  const profileBlocked = isBlocked(node.authorId);
  const [reactionPickerVisible, setReactionPickerVisible] = useState(false);
  const localTopRef = useRef(0);
  const hasLocalLayoutRef = useRef(false);
  const [absoluteTop, setAbsoluteTop] = useState(ancestorTop);

  useEffect(() => {
    const nextTop = ancestorTop + localTopRef.current;
    setAbsoluteTop(nextTop);
    if (hasLocalLayoutRef.current && node.id === targetCommentId) {
      onTargetCommentLayout(node.id, nextTop);
    }
  }, [ancestorTop, node.id, onTargetCommentLayout, targetCommentId]);

  return (
    <View
      onLayout={(event) => {
        localTopRef.current = event.nativeEvent.layout.y;
        hasLocalLayoutRef.current = true;
        const nextTop = ancestorTop + localTopRef.current;
        setAbsoluteTop(nextTop);
        if (node.id === targetCommentId) {
          onTargetCommentLayout(node.id, nextTop);
        }
      }}
      style={{ paddingLeft: indentation, paddingRight: 2, marginBottom: 14 }}
    >
      <Pressable style={styles.commentRow}>
        <Pressable
          disabled={profileBlocked}
          onPress={() => onOpenProfile(node.authorId)}
          accessibilityRole="button"
          accessibilityLabel={`Open ${node.authorName}'s profile`}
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
                style={[styles.commentAuthor, { color: colors.textPrimary }]}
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
                @{node.authorUsername}
              </Text>
            ) : null}
          </View>
          <RichText
            value={node.body}
            colors={colors}
            onHashtagPress={onHashtagPress}
            style={[styles.commentBody, { color: colors.textPrimary }]}
          />
          {node.mediaItems?.length ? (
            <View style={{ marginTop: 7, gap: 6 }}>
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
          <View style={styles.commentBottomRow}>
            <Text style={[styles.commentTime, { color: colors.textSecondary }]}>
              {formatCommentTime(node.createdAt)}
            </Text>
            <View style={{ flex: 1 }} />
            <View
              style={{
                flexDirection: "column",
                alignItems: "center",
                marginRight: 10,
              }}
            >
              <View style={{ flexDirection: "row", alignItems: "center" }}>
                <View style={{ width: 17, alignItems: "center" }}>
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
                </View>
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
                <View
                  style={{
                    width: 17,
                    alignItems: "center",
                    marginTop: 3,
                  }}
                >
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
      </Pressable>
      {node.children.map((child) => (
        <CommentNodeView
          key={child.id}
          node={child}
          depth={depth + 1}
          ancestorTop={absoluteTop}
          targetCommentId={targetCommentId}
          onTargetCommentLayout={onTargetCommentLayout}
          colors={colors}
          currentUserId={currentUserId}
          onReply={onReply}
          onLike={onLike}
          onShowLikes={onShowLikes}
          onPreviewImage={onPreviewImage}
          onOptions={onOptions}
          onOpenProfile={onOpenProfile}
          isBlocked={isBlocked}
          onHashtagPress={onHashtagPress}
        />
      ))}
    </View>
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

function CommentSheet({
  visible,
  post,
  comments,
  loading,
  submitting,
  commentText,
  replyTarget,
  editingCommentId,
  currentUserId,
  colors,
  commentKeyboardVisible,
  bottomInset,
  inputRef,
  onClose,
  onChangeText,
  onSubmit,
  onReply,
  onCancelReply,
  onLike,
  onShowLikes,
  onOptions,
  onOpenProfile,
  isBlocked,
  onHashtagPress,
  targetCommentId,
  onTargetCommentHandled,
}: {
  visible: boolean;
  post: Post | null;
  comments: CommentItem[];
  targetCommentId: string | null;
  onTargetCommentHandled: () => void;
  loading: boolean;
  submitting: boolean;
  commentText: string;
  replyTarget: CommentItem | null;
  editingCommentId: string | null;
  currentUserId: string | null;
  colors: ThemeColors;
  commentKeyboardVisible: boolean;
  bottomInset: number;
  inputRef: React.RefObject<TextInput | null>;
  onClose: () => void;
  onChangeText: (value: string) => void;
  onSubmit: (
    attachments: CommentMediaDraft[],
  ) => Promise<boolean | void> | boolean | void;
  onReply: (comment: CommentItem) => void;
  onCancelReply: () => void;
  onLike: (comment: CommentItem, selectedType?: ReactionType) => void;
  onShowLikes: (comment: CommentItem) => void;
  onOptions: (comment: CommentItem) => void;
  onOpenProfile: (userId: string) => void;
  isBlocked: (userId: string) => boolean;
  onHashtagPress: (tag: string) => void;
}) {
  const tree = useMemo(() => buildCommentTree(comments), [comments]);

  const commentScrollRef = useRef<ScrollView | null>(null);
  const targetScrollHandledRef = useRef(false);

  useEffect(() => {
    targetScrollHandledRef.current = false;
  }, [visible, targetCommentId]);

  const handleTargetCommentLayout = useCallback(
    (commentId: string, y: number) => {
      if (
        !visible ||
        !targetCommentId ||
        commentId !== targetCommentId ||
        targetScrollHandledRef.current
      ) {
        return;
      }
      targetScrollHandledRef.current = true;
      onTargetCommentHandled();
      requestAnimationFrame(() => {
        commentScrollRef.current?.scrollTo({
          y: Math.max(0, y - 18),
          animated: true,
        });
      });
    },
    [onTargetCommentHandled, targetCommentId, visible],
  );
  const [attachmentDrafts, setAttachmentDrafts] = useState<CommentMediaDraft[]>(
    [],
  );
  const [attachmentBusy, setAttachmentBusy] = useState(false);
  const [previewImage, setPreviewImage] = useState<CommentMediaItem | null>(
    null,
  );
  const [savingPreviewImage, setSavingPreviewImage] = useState(false);
  const [recording, setRecording] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const recordingStartedAtRef = useRef<number | null>(null);
  const recorderActionInProgressRef = useRef(false);
  const recorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);

  // Match the working room-message recorder: keep the timer in React state
  // while the native recorder itself handles the audio capture.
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
    if (!visible) {
      const liveStatus = recorder.getStatus();
      const isRecordingAtClose =
        liveStatus && typeof liveStatus.isRecording === "boolean"
          ? liveStatus.isRecording
          : recording;
      if (isRecordingAtClose) {
        recorderActionInProgressRef.current = true;
        void recorder
          .stop()
          .catch((error) =>
            console.warn("[1Go] Could not stop comment recording:", error),
          )
          .finally(() => {
            recorderActionInProgressRef.current = false;
            recordingStartedAtRef.current = null;
            setRecording(false);
            setRecordingSeconds(0);
          });
        void setAudioModeAsync({
          playsInSilentMode: true,
          allowsRecording: false,
        }).catch(() => undefined);
      }
      setAttachmentDrafts([]);
      setAttachmentBusy(false);
      setPreviewImage(null);
    }
  }, [visible, recorder, recording]);

  const MAX_COMMENT_IMAGES = 4;
  const MAX_COMMENT_ATTACHMENTS = 8;
  const imageAttachmentCount = attachmentDrafts.filter(
    (item) => item.mediaType === "image",
  ).length;

  const pickCommentImages = useCallback(async () => {
    if (
      attachmentBusy ||
      imageAttachmentCount >= MAX_COMMENT_IMAGES ||
      attachmentDrafts.length >= MAX_COMMENT_ATTACHMENTS
    )
      return;
    setAttachmentBusy(true);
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
      const remainingImages = MAX_COMMENT_IMAGES - imageAttachmentCount;
      const remainingSlots = MAX_COMMENT_ATTACHMENTS - attachmentDrafts.length;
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
      // Appending preserves the exact mixed-media order: images are inserted
      // where the user selected them relative to previously added voice notes.
      setAttachmentDrafts((current) =>
        [...current, ...optimized].slice(0, MAX_COMMENT_ATTACHMENTS),
      );
    } catch (error) {
      Alert.alert(
        "Could not add pictures",
        error instanceof Error ? error.message : "Please try again.",
      );
    } finally {
      setAttachmentBusy(false);
    }
  }, [attachmentBusy, attachmentDrafts.length, imageAttachmentCount]);

  const toggleCommentVoiceRecording = useCallback(async () => {
    if (attachmentBusy || recorderActionInProgressRef.current) return;
    recorderActionInProgressRef.current = true;

    try {
      const liveStatus = recorder.getStatus();
      const isCurrentlyRecording =
        liveStatus && typeof liveStatus.isRecording === "boolean"
          ? liveStatus.isRecording
          : recording;

      if (isCurrentlyRecording) {
        const durationMs = Math.max(
          0,
          recordingStartedAtRef.current
            ? Date.now() - recordingStartedAtRef.current
            : recordingSeconds * 1000,
        );

        // This is the same stop-and-read sequence used by the working
        // recorder in [id].tsx.
        await recorder.stop();
        const uri = recorder.uri;
        await setAudioModeAsync({
          playsInSilentMode: true,
          allowsRecording: false,
        });

        recordingStartedAtRef.current = null;
        setRecording(false);
        setRecordingSeconds(0);

        if (uri) {
          setAttachmentDrafts((current) => {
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

      if (attachmentDrafts.length >= MAX_COMMENT_ATTACHMENTS) {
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

      // Mirror the known-working [id].tsx implementation. Check native
      // status first so a prepared recorder is not prepared a second time.
      const statusBeforePrepare = recorder.getStatus();
      if (!statusBeforePrepare?.canRecord) {
        try {
          await recorder.prepareToRecordAsync();
        } catch (prepareError) {
          // Some native builds report an already-prepared session as an
          // error. Continue only when native status confirms it is ready.
          const statusAfterPrepareError = recorder.getStatus();
          if (!statusAfterPrepareError?.canRecord) throw prepareError;
        }
      }

      recorder.record();
      recordingStartedAtRef.current = Date.now();
      setRecordingSeconds(0);
      setRecording(true);
    } catch (error) {
      console.error("[1Go] Comment voice recording failed:", error);
      recordingStartedAtRef.current = null;
      setRecording(false);
      setRecordingSeconds(0);
      Alert.alert(
        "Could not record voice note",
        error instanceof Error ? error.message : "Please try again.",
      );
      await setAudioModeAsync({
        playsInSilentMode: true,
        allowsRecording: false,
      }).catch(() => undefined);
    } finally {
      recorderActionInProgressRef.current = false;
    }
  }, [
    attachmentBusy,
    attachmentDrafts.length,
    recorder,
    recording,
    recordingSeconds,
  ]);

  const handleSavePreviewImage = useCallback(async () => {
    if (!previewImage || savingPreviewImage) return;
    setSavingPreviewImage(true);
    try {
      // Load the legacy API on demand. Importing the package root eagerly
      // initializes ExpoMediaLibraryNext and can crash route registration when
      // the installed Expo runtime does not contain that native module.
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
      const extension = mediaFileExtension(
        previewImage.mimeType || "image/jpeg",
        "image",
      );
      const safeId =
        previewImage.id.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 48) || "image";
      const destination = new File(
        Paths.cache,
        `1go-comment-${safeId}-${Date.now()}.${extension}`,
      );
      const downloaded = await File.downloadFileAsync(
        previewImage.url,
        destination,
      );
      await MediaLibrary.createAssetAsync(downloaded.uri);
      Alert.alert(
        "Image saved",
        "The image has been saved to your photo gallery.",
      );
    } catch (error) {
      console.error("[1Go] Comment image download failed:", error);
      const message =
        error instanceof Error ? error.message : "Please try again.";
      if (
        /native module|ExpoMediaLibrary|ExponentMediaLibrary/i.test(message)
      ) {
        Alert.alert(
          "App update required",
          "The installed app runtime does not include the photo-library native module. The screen will remain usable, but saving to the gallery requires a compatible Expo Go version or a rebuilt development APK.",
        );
      } else {
        Alert.alert("Could not download image", message);
      }
    } finally {
      setSavingPreviewImage(false);
    }
  }, [previewImage, savingPreviewImage]);

  const canSubmit =
    (Boolean(commentText.trim()) || attachmentDrafts.length > 0) &&
    !submitting &&
    !attachmentBusy &&
    !recording;

  const handleSubmitWithAttachments = useCallback(async () => {
    if (!canSubmit) return;
    try {
      const success = await onSubmit(attachmentDrafts);
      if (success !== false) setAttachmentDrafts([]);
    } catch (error) {
      Alert.alert(
        "Could not save comment",
        error instanceof Error ? error.message : "Please try again.",
      );
    }
  }, [canSubmit, onSubmit, attachmentDrafts]);

  return (
    <Modal
      visible={visible}
      animationType="slide"
      transparent
      statusBarTranslucent={Platform.OS === "android"}
      navigationBarTranslucent={Platform.OS === "android"}
      onRequestClose={() => {
        if (previewImage) setPreviewImage(null);
        else onClose();
      }}
    >
      <KeyboardAvoidingView
        style={styles.commentModalRoot}
        behavior={Platform.OS === "ios" ? "padding" : "height"}
        keyboardVerticalOffset={0}
      >
        <Pressable style={styles.commentModalBackdrop} onPress={onClose} />
        <View
          style={[
            styles.commentSheet,
            {
              backgroundColor: colors.surface,
              minHeight: 0,
              paddingBottom: commentKeyboardVisible
                ? 4
                : Math.max(bottomInset, 8),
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
              styles.commentSheetHeader,
              { borderBottomColor: colors.divider },
            ]}
          >
            <View style={styles.commentSheetTitleWrap}>
              <Text
                style={[
                  styles.commentSheetTitle,
                  { color: colors.textPrimary },
                ]}
              >
                Comments
              </Text>
              <Text
                numberOfLines={1}
                style={[
                  styles.commentSheetSubtitle,
                  { color: colors.textSecondary },
                ]}
              >
                {post ? post.name : "Continue the conversation"}
              </Text>
            </View>
            <Pressable
              onPress={onClose}
              hitSlop={10}
              accessibilityRole="button"
              accessibilityLabel="Close comments"
            >
              <Ionicons name="close" size={24} color={colors.textSecondary} />
            </Pressable>
          </View>
          <ScrollView
            ref={commentScrollRef}
            style={styles.commentList}
            contentContainerStyle={styles.commentListContent}
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode={
              Platform.OS === "ios" ? "interactive" : "on-drag"
            }
          >
            {loading ? (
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
            ) : tree.length ? (
              tree.map((node) => (
                <CommentNodeView
                  key={node.id}
                  node={node}
                  depth={0}
                  ancestorTop={0}
                  targetCommentId={targetCommentId}
                  onTargetCommentLayout={handleTargetCommentLayout}
                  colors={colors}
                  currentUserId={currentUserId}
                  onReply={onReply}
                  onLike={onLike}
                  onShowLikes={onShowLikes}
                  onPreviewImage={setPreviewImage}
                  onOptions={onOptions}
                  onOpenProfile={onOpenProfile}
                  isBlocked={isBlocked}
                  onHashtagPress={onHashtagPress}
                />
              ))
            ) : (
              <View style={styles.commentEmptyState}>
                <View
                  style={[
                    styles.commentEmptyIcon,
                    { backgroundColor: colors.background },
                  ]}
                >
                  <Ionicons
                    name="chatbubble-ellipses-outline"
                    size={25}
                    color={colors.textSecondary}
                  />
                </View>
                <Text
                  style={[
                    styles.commentEmptyTitle,
                    { color: colors.textPrimary },
                  ]}
                >
                  No comments yet
                </Text>
                <Text
                  style={[
                    styles.commentStateText,
                    { color: colors.textSecondary },
                  ]}
                >
                  Start the conversation.
                </Text>
              </View>
            )}
          </ScrollView>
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
              <Pressable onPress={onCancelReply} hitSlop={8}>
                <Ionicons
                  name="close-circle-outline"
                  size={20}
                  color={colors.textSecondary}
                />
              </Pressable>
            </View>
          ) : replyTarget ? (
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
              <Pressable onPress={onCancelReply} hitSlop={8}>
                <Ionicons
                  name="close-circle-outline"
                  size={20}
                  color={colors.textSecondary}
                />
              </Pressable>
            </View>
          ) : null}
          {attachmentDrafts.length > 0 || recording ? (
            <View
              style={{
                paddingHorizontal: 14,
                paddingTop: 8,
                paddingBottom: 5,
                backgroundColor: colors.surface,
              }}
            >
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={{ alignItems: "center", gap: 8 }}
              >
                {attachmentDrafts.map((attachment, index) => (
                  <View
                    key={`${attachment.uri}-${index}`}
                    style={{
                      position: "relative",
                      width: attachment.mediaType === "audio" ? 190 : 58,
                      height: 58,
                      borderRadius: 10,
                      overflow: "hidden",
                      backgroundColor: colors.background,
                      justifyContent: "center",
                    }}
                  >
                    {attachment.mediaType === "audio" ? (
                      <View
                        style={{
                          flexDirection: "row",
                          alignItems: "center",
                          paddingRight: 22,
                          paddingLeft: 4,
                        }}
                      >
                        <View style={{ flex: 1 }}>
                          <AudioClipPlayer
                            uri={attachment.uri}
                            colors={colors}
                            compact
                          />
                        </View>
                      </View>
                    ) : (
                      <Image
                        source={{ uri: attachment.uri }}
                        style={{ width: 58, height: 58 }}
                        resizeMode="cover"
                      />
                    )}
                    <Pressable
                      onPress={() =>
                        setAttachmentDrafts((current) =>
                          current.filter((_, itemIndex) => itemIndex !== index),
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
                ))}
                {recording ? (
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
                      Recording {formatVoiceTime(recordingSeconds)}
                    </Text>
                  </View>
                ) : null}
              </ScrollView>
            </View>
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
                attachmentBusy ||
                imageAttachmentCount >= MAX_COMMENT_IMAGES ||
                attachmentDrafts.length >= MAX_COMMENT_ATTACHMENTS ||
                submitting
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
                  attachmentBusy ||
                  imageAttachmentCount >= MAX_COMMENT_IMAGES ||
                  attachmentDrafts.length >= MAX_COMMENT_ATTACHMENTS
                    ? 0.45
                    : 1,
              }}
            >
              {attachmentBusy ? (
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
              disabled={submitting}
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 5,
                paddingHorizontal: 11,
                paddingVertical: 8,
                borderRadius: 18,
                backgroundColor: recording ? "#FDE8E7" : colors.background,
              }}
            >
              <Ionicons
                name={recording ? "stop-circle" : "mic-outline"}
                size={17}
                color={recording ? "#D32F2F" : colors.primary}
              />
              <Text
                style={{
                  color: recording ? "#D32F2F" : colors.textPrimary,
                  fontSize: 12,
                  fontWeight: "700",
                }}
              >
                {recording ? "Stop" : "Voice note"}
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
                backgroundColor: colors.surface,
                borderTopColor: colors.divider,
              },
            ]}
          >
            <TextInput
              ref={inputRef}
              value={commentText}
              onChangeText={onChangeText}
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
              style={[
                styles.commentInput,
                {
                  color: colors.textPrimary,
                  backgroundColor: colors.background,
                  borderColor: colors.border,
                },
              ]}
            />
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={
                editingCommentId
                  ? "Save comment edit"
                  : replyTarget
                    ? "Send reply"
                    : "Send comment"
              }
              disabled={!canSubmit}
              onPress={() => void handleSubmitWithAttachments()}
              style={[
                styles.commentSend,
                {
                  backgroundColor: canSubmit
                    ? colors.primary
                    : colors.disabledBackground,
                },
              ]}
            >
              {submitting ? (
                <ActivityIndicator color="#FFFFFF" size="small" />
              ) : (
                <Ionicons
                  name={editingCommentId ? "checkmark" : "send"}
                  size={17}
                  color={canSubmit ? "#FFFFFF" : colors.textSecondary}
                />
              )}
            </Pressable>
          </View>
        </View>
        {previewImage ? (
          <View
            style={{
              ...StyleSheet.absoluteFill,
              zIndex: 1000,
              elevation: 30,
              backgroundColor: "rgba(0,0,0,0.97)",
              alignItems: "center",
              justifyContent: "center",
              paddingHorizontal: 12,
              paddingTop: Platform.OS === "ios" ? 48 : 30,
              paddingBottom: 34,
            }}
          >
            <Image
              source={{ uri: previewImage.url }}
              resizeMode="contain"
              style={{ width: "100%", height: "78%" }}
              accessibilityLabel="Full-size comment image preview"
            />
            <Pressable
              onPress={() => setPreviewImage(null)}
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
                onPress={() => void handleSavePreviewImage()}
                disabled={savingPreviewImage}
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
                  opacity: savingPreviewImage ? 0.7 : 1,
                }}
              >
                {savingPreviewImage ? (
                  <ActivityIndicator color="#111827" size="small" />
                ) : (
                  <Ionicons name="download-outline" size={18} color="#111827" />
                )}
                <Text
                  style={{ color: "#111827", fontSize: 13, fontWeight: "800" }}
                >
                  {savingPreviewImage ? "Saving…" : "Download"}
                </Text>
              </Pressable>
              <Pressable
                onPress={() => setPreviewImage(null)}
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
        ) : null}
      </KeyboardAvoidingView>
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
              <Pressable
                key={person.id}
                disabled={isBlocked(person.id)}
                onPress={() => {
                  onClose();
                  onOpenProfile(person.id);
                }}
                style={styles.likesPersonRow}
              >
                {person.avatarUrl ? (
                  <Image
                    source={{ uri: person.avatarUrl }}
                    style={styles.likesPersonAvatar}
                    resizeMode="cover"
                  />
                ) : (
                  <View
                    style={[
                      styles.likesPersonAvatar,
                      styles.defaultCommentAvatar,
                      { backgroundColor: colors.background },
                    ]}
                  >
                    <Ionicons
                      name="person-outline"
                      size={20}
                      color={colors.textSecondary}
                    />
                  </View>
                )}
                <View style={{ flex: 1, minWidth: 0 }}>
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
                </View>
                <Ionicons name="heart" size={17} color={colors.primary} />
              </Pressable>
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

export default function ForYouScreen() {
  const colorScheme = useColorScheme();
  const { width } = useWindowDimensions();
  const { session } = useAuth();
  const routeParams = useLocalSearchParams<{
    postId?: string | string[];
    commentId?: string | string[];
  }>();
  const requestedPostId = Array.isArray(routeParams.postId)
    ? routeParams.postId[0]
    : routeParams.postId;
  const requestedCommentId = Array.isArray(routeParams.commentId)
    ? routeParams.commentId[0]
    : routeParams.commentId;
  const insets = useSafeAreaInsets();
  const colors: ThemeColors =
    colorScheme === "dark"
      ? themes.electricAzure.dark
      : themes.electricAzure.light;
  const currentUserId = session?.userId ?? null;
  const horizontalPadding = Math.max(16, Math.min(22, width * 0.055));
  const liveColor = colorScheme === "dark" ? "#EF4444" : "#DC2626";

  const [activeFeed, setActiveFeed] = useState<FeedTab>("forYou");
  const [posts, setPosts] = useState<Post[]>([]);
  const [liveRooms, setLiveRooms] = useState<Room[]>([]);
  const liveRoomCandidatesRef = useRef<Room[]>([]);
  const [currentAvatarUrl, setCurrentAvatarUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [commentModalPostId, setCommentModalPostId] = useState<string | null>(
    null,
  );
  const [commentJumpTargetId, setCommentJumpTargetId] = useState<string | null>(
    null,
  );
  const [commentText, setCommentText] = useState("");
  const [commentLoading, setCommentLoading] = useState(false);
  const [commentSubmitting, setCommentSubmitting] = useState(false);
  const [comments, setComments] = useState<CommentItem[]>([]);
  const [replyTarget, setReplyTarget] = useState<CommentItem | null>(null);
  const [shareModalPostId, setShareModalPostId] = useState<string | null>(null);
  const [shareMode, setShareMode] = useState<ShareDestinationMode>("menu");
  const [shareRooms, setShareRooms] = useState<Room[]>([]);
  const [shareRoomsLoading, setShareRoomsLoading] = useState(false);
  const [directShareTargets, setDirectShareTargets] = useState<
    DirectShareTarget[]
  >([]);
  const [directShareLoading, setDirectShareLoading] = useState(false);
  const [shareSubmitting, setShareSubmitting] = useState(false);
  const [editingCommentId, setEditingCommentId] = useState<string | null>(null);
  const [actionSheet, setActionSheet] = useState<ForYouActionSheetState>(null);
  const [commentKeyboardVisible, setCommentKeyboardVisible] = useState(false);
  const commentInputRef = useRef<TextInput | null>(null);
  const blockedUserIdsRef = useRef<Set<string>>(new Set());
  const feedSessionSeedRef = useRef(String(Date.now()));
  const previouslyShownPostIdsRef = useRef<Set<string>>(new Set());
  const [unreadNotificationCount, setUnreadNotificationCount] = useState(0);
  const [likesModalPostId, setLikesModalPostId] = useState<string | null>(null);
  const [reactionTarget, setReactionTarget] = useState<{
    kind: "post" | "comment";
    id: string;
  } | null>(null);

  const [likePeople, setLikePeople] = useState<LikePerson[]>([]);
  const [likesLoading, setLikesLoading] = useState(false);
  const likesLoadingRef = useRef(false);
  const [likesOffset, setLikesOffset] = useState(0);
  const [likesHasMore, setLikesHasMore] = useState(false);
  const [commentLikersId, setCommentLikersId] = useState<string | null>(null);
  const [mediaViewer, setMediaViewer] = useState<{
    postId: string;
    index: number;
  } | null>(null);
  const [activeVisiblePostId, setActiveVisiblePostId] = useState<string | null>(
    null,
  );
  const viewLayoutsRef = useRef(
    new Map<string, { y: number; height: number }>(),
  );
  const viewTimersRef = useRef(
    new Map<string, ReturnType<typeof setTimeout>>(),
  );
  const viewedInSessionRef = useRef(new Set<string>());
  const scrollOffsetRef = useRef(0);
  const scrollViewportHeightRef = useRef(0);
  const feedScrollRef = useRef<ScrollView | null>(null);
  const [routePostLayoutVersion, setRoutePostLayoutVersion] = useState(0);
  const handledNotificationTargetRef = useRef<string | null>(null);

  const commentPost = useMemo(
    () => posts.find((post) => post.id === commentModalPostId) ?? null,
    [commentModalPostId, posts],
  );
  const likesModalPost = useMemo(
    () => posts.find((post) => post.id === likesModalPostId) ?? null,
    [likesModalPostId, posts],
  );
  const mediaViewerPost = useMemo(
    () => posts.find((post) => post.id === mediaViewer?.postId) ?? null,
    [mediaViewer?.postId, posts],
  );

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

  const updatePost = useCallback(
    (postId: string, updater: (post: Post) => Post) => {
      setPosts((current) =>
        current.map((post) => (post.id === postId ? updater(post) : post)),
      );
    },
    [],
  );

  const isBlockedUser = useCallback(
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
      router.push({ pathname: "/(app)/profile/[id]", params: { id: userId } });
    },
    [currentUserId],
  );

  const openHashtag = useCallback((tag: string) => {
    const normalized = tag.trim().replace(/^#/, "");
    if (!normalized) return;
    // Discover is the existing 1Go discovery area. The query is passed through
    // without changing the current feed or adding a new bottom-navigation item.
    router.push({
      pathname: "/(app)/discover",
      params: { hashtag: normalized },
    } as any);
  }, []);

  const loadUnreadNotificationCount = useCallback(async () => {
    if (!currentUserId) {
      setUnreadNotificationCount(0);
      return;
    }
    const [legacyNotifications, postActivityNotifications] = await Promise.all([
      (supabase as any)
        .from("notifications")
        .select("id", { count: "exact", head: true })
        .eq("user_id", currentUserId)
        .is("read_at", null),
      (supabase as any)
        .from("post_activity_notifications")
        .select("id", { count: "exact", head: true })
        .eq("recipient_id", currentUserId)
        .is("read_at", null),
    ]);
    if (legacyNotifications.error) {
      console.warn(
        "[1Go For You] Legacy unread notification count unavailable:",
        legacyNotifications.error.message,
      );
    }
    if (postActivityNotifications.error) {
      console.warn(
        "[1Go For You] Mention/tag notification count unavailable:",
        postActivityNotifications.error.message,
      );
    }
    setUnreadNotificationCount(
      (legacyNotifications.count ?? 0) + (postActivityNotifications.count ?? 0),
    );
  }, [currentUserId]);

  useEffect(() => {
    if (!currentUserId) {
      setUnreadNotificationCount(0);
      return;
    }
    void loadUnreadNotificationCount();
    const channel = supabase
      .channel(`for-you-notifications-${currentUserId}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "notifications",
          filter: `user_id=eq.${currentUserId}`,
        },
        () => void loadUnreadNotificationCount(),
      )
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "post_activity_notifications",
          filter: `recipient_id=eq.${currentUserId}`,
        },
        () => void loadUnreadNotificationCount(),
      )
      .subscribe();
    const fallbackPoll = setInterval(() => {
      void loadUnreadNotificationCount();
    }, 45000);
    return () => {
      clearInterval(fallbackPoll);
      void supabase.removeChannel(channel);
    };
  }, [currentUserId, loadUnreadNotificationCount]);

  const checkVisiblePosts = useCallback(() => {
    const viewportHeight = scrollViewportHeightRef.current;
    const scrollOffset = scrollOffsetRef.current;
    if (!viewportHeight) return;
    let mostVisiblePostId: string | null = null;
    let bestVisibleRatio = 0;

    viewLayoutsRef.current.forEach((layout, postId) => {
      const intersectionTop = Math.max(layout.y, scrollOffset);
      const intersectionBottom = Math.min(
        layout.y + layout.height,
        scrollOffset + viewportHeight,
      );
      const visibleHeight = Math.max(0, intersectionBottom - intersectionTop);
      const measurementHeight = Math.min(layout.height, viewportHeight);
      const visibleRatio =
        measurementHeight > 0 ? visibleHeight / measurementHeight : 0;
      const qualifies = visibleRatio >= 0.5;
      if (qualifies && visibleRatio > bestVisibleRatio) {
        bestVisibleRatio = visibleRatio;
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
        if (viewedInSessionRef.current.has(postId)) return;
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
            "[1Go For You] Post view could not be recorded:",
            error.message,
          );
          return;
        }
        const viewCount = Number(data ?? 0);
        updatePost(postId, (current) => ({ ...current, viewCount }));
      }, 250);
      viewTimersRef.current.set(postId, timer);
    });
    setActiveVisiblePostId((current) =>
      current === mostVisiblePostId ? current : mostVisiblePostId,
    );
  }, [updatePost]);

  useEffect(() => {
    return () => {
      viewTimersRef.current.forEach((timer) => clearTimeout(timer));
      viewTimersRef.current.clear();
    };
  }, []);

  const recordPostLayout = useCallback(
    (postId: string, y: number, height: number) => {
      viewLayoutsRef.current.set(postId, { y, height });
      if (requestedPostId && postId === requestedPostId) {
        setRoutePostLayoutVersion((current) => current + 1);
      }
      checkVisiblePosts();
    },
    [checkVisiblePosts, requestedPostId],
  );

  const onFeedScroll = useCallback(
    (event: any) => {
      scrollOffsetRef.current = event.nativeEvent.contentOffset.y;
      checkVisiblePosts();
    },
    [checkVisiblePosts],
  );

  const onFeedViewportLayout = useCallback(
    (event: any) => {
      scrollViewportHeightRef.current = event.nativeEvent.layout.height;
      checkVisiblePosts();
    },
    [checkVisiblePosts],
  );

  const loadLikesPage = useCallback(
    async (postId: string, offset: number, reset = false) => {
      if (!currentUserId || likesLoadingRef.current) return;
      likesLoadingRef.current = true;
      setLikesLoading(true);
      try {
        const pageSize = 25;
        const { data: likerRows, error: likerError } = await (
          supabase as any
        ).rpc("get_post_likers", {
          p_post_id: postId,
          p_offset: offset,
          p_limit: pageSize,
        });
        if (likerError) throw likerError;
        const visibleRows = (likerRows ?? []).filter(
          (row: any) => !blockedUserIdsRef.current.has(String(row.user_id)),
        );
        setLikesOffset(offset + (likerRows?.length ?? 0));
        setLikesHasMore((likerRows?.length ?? 0) === pageSize);
        if (!visibleRows.length) {
          if (reset) setLikePeople([]);
          return;
        }

        const preparedPeople = await Promise.all(
          visibleRows.map(async (person: any) => ({
            id: String(person.user_id),
            name: safeString(person.display_name, "1Go user"),
            username: getUsername(person.username),
            avatarUrl: await resolvePrivateUrl(
              PROFILE_BUCKET,
              safeString(person.profile_photo_url) || null,
            ),
          })),
        );
        setLikePeople((current) => {
          const base = reset ? [] : current;
          const existing = new Set(base.map((person) => person.id));
          return [
            ...base,
            ...preparedPeople.filter((person) => !existing.has(person.id)),
          ];
        });
      } catch (error) {
        console.error("[1Go For You] Likes list failed:", error);
        Alert.alert(
          "Could not load likes",
          error instanceof Error ? error.message : "Please try again.",
        );
      } finally {
        likesLoadingRef.current = false;
        setLikesLoading(false);
      }
    },
    [currentUserId],
  );

  const openLikes = useCallback((post: Post) => {
    setReactionTarget({ kind: "post", id: post.id });
  }, []);

  const openMediaViewer = useCallback((post: Post, index: number) => {
    setActiveVisiblePostId(null);
    setMediaViewer({ postId: post.id, index });
  }, []);

  const shareMedia = useCallback(
    async (
      uri: string,
      kind: "photo" | "video",
      storagePath?: string | null,
    ) => {
      try {
        const shareUri = storagePath
          ? (await resolvePrivateUrl(PROFILE_BUCKET, storagePath)) || uri
          : uri;
        const label = kind === "photo" ? "Picture" : "Video";
        await Share.share({
          message: `${label} shared from 1Go

${shareUri}`,
          url: shareUri,
          title: `Share ${label.toLowerCase()}`,
        });
      } catch (error) {
        Alert.alert(
          "Could not share media",
          error instanceof Error ? error.message : "Please try again.",
        );
      }
    },
    [],
  );

  useFocusEffect(
    useCallback(() => {
      if (Platform.OS !== "android") return undefined;
      let lastBackAt = 0;
      const subscription = BackHandler.addEventListener(
        "hardwareBackPress",
        () => {
          const now = Date.now();
          if (now - lastBackAt < 2000) {
            BackHandler.exitApp();
            return true;
          }
          lastBackAt = now;
          ToastAndroid.show("Press back again to exit 1Go", ToastAndroid.SHORT);
          return true;
        },
      );
      return () => subscription.remove();
    }, []),
  );

  const loadLiveRooms = useCallback(async () => {
    try {
      const { data, error } = await supabase.rpc("get_discover_rooms", {
        p_limit: 8,
      });
      if (error) throw error;
      const roomRows = (data ?? []) as RawRoom[];
      const resolved = await Promise.all(
        roomRows.map(async (row) => {
          const imageUrl = await resolvePrivateUrl(
            ROOM_BUCKET,
            safeString(row.image_url) || null,
          );
          return roomFromRow(row, imageUrl);
        }),
      );
      const candidates = resolved.filter((room): room is Room => Boolean(room));
      liveRoomCandidatesRef.current = candidates;

      const liveMetrics = await loadRoomLiveMetrics(
        candidates.map((room) => room.id),
      );
      setLiveRooms(
        candidates.filter((room) => liveMetrics.get(room.id) === true),
      );
    } catch (error) {
      console.error("[1Go For You] Live rooms load failed:", error);
      liveRoomCandidatesRef.current = [];
      setLiveRooms([]);
    }
  }, []);

  const refreshLiveRoomMetrics = useCallback(async () => {
    const candidates = liveRoomCandidatesRef.current;
    if (candidates.length === 0) {
      setLiveRooms([]);
      return;
    }

    const liveMetrics = await loadRoomLiveMetrics(
      candidates.map((room) => room.id),
    );
    setLiveRooms(
      candidates.filter((room) => liveMetrics.get(room.id) === true),
    );
  }, []);

  useEffect(() => {
    // Recheck activity every 30 seconds so rooms stop appearing live when
    // they no longer meet the shared 5-minute/1-minute activity thresholds.
    const interval = setInterval(() => {
      void refreshLiveRoomMetrics();
    }, 30 * 1000);

    // Recalculate immediately when a new room message arrives.
    const channel = supabase
      .channel(`for-you-live-rooms-${currentUserId ?? "guest"}`)
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "room_messages",
        },
        () => {
          void refreshLiveRoomMetrics();
        },
      )
      .subscribe();

    return () => {
      clearInterval(interval);
      void supabase.removeChannel(channel);
    };
  }, [currentUserId, refreshLiveRoomMetrics]);

  const loadFeed = useCallback(async () => {
    if (!currentUserId) {
      setPosts([]);
      setCurrentAvatarUrl(null);
      setLoading(false);
      return;
    }
    try {
      setErrorText(null);
      const [
        profileResult,
        followResult,
        interestResult,
        blockResult,
        hiddenResult,
      ] = await Promise.all([
        supabase
          .from("profiles")
          .select("display_name, username, profile_photo_url, status")
          .eq("id", currentUserId)
          .maybeSingle(),
        supabase
          .from("user_follows")
          .select("follower_id, followed_user_id, followed_organization_id")
          .eq("follower_id", currentUserId),
        supabase
          .from("user_interests")
          .select("interest_id")
          .eq("user_id", currentUserId),
        supabase
          .from("user_blocks")
          .select("blocker_id, blocked_id")
          .or(`blocker_id.eq.${currentUserId},blocked_id.eq.${currentUserId}`),
        supabase
          .from("post_hides")
          .select("post_id")
          .eq("user_id", currentUserId),
      ]);
      if (profileResult.error) throw profileResult.error;
      if (followResult.error) throw followResult.error;
      if (interestResult.error) throw interestResult.error;
      if (blockResult.error) throw blockResult.error;
      if (hiddenResult.error) throw hiddenResult.error;
      const hiddenPostIds = new Set(
        (hiddenResult.data ?? []).map((row: any) => String(row.post_id)),
      );
      const avatar = await resolvePrivateUrl(
        PROFILE_BUCKET,
        safeString(profileResult.data?.profile_photo_url) || null,
      );
      setCurrentAvatarUrl(avatar);
      const followedUserIds = new Set(
        (followResult.data ?? [])
          .map((row: any) => row.followed_user_id)
          .filter(Boolean)
          .map(String),
      );
      const followedOrganizationIds = new Set(
        (followResult.data ?? [])
          .map((row: any) => row.followed_organization_id)
          .filter(Boolean)
          .map(String),
      );
      const interestIds = new Set(
        (interestResult.data ?? [])
          .map((row: any) => row.interest_id)
          .filter(Boolean)
          .map(String),
      );
      const blockedUserIds = new Set<string>();
      (blockResult.data ?? []).forEach((row: any) => {
        const blocker = safeString(row.blocker_id);
        const blocked = safeString(row.blocked_id);
        if (blocker === currentUserId && blocked) blockedUserIds.add(blocked);
        if (blocked === currentUserId && blocker) blockedUserIds.add(blocker);
      });
      blockedUserIdsRef.current = blockedUserIds;
      let rawPostRows: RawPost[] = [];
      if (activeFeed === "following") {
        const [followedUsersResult, followedOrganizationsResult] =
          await Promise.all([
            followedUserIds.size
              ? supabase
                  .from("posts")
                  .select(
                    "id, author_user_id, author_organization_id, room_id, topic_id, body, visibility, created_at, updated_at",
                  )
                  .eq("visibility", "public")
                  .in("author_user_id", [...followedUserIds])
                  .order("created_at", { ascending: false })
                  .limit(MAX_FEED_POSTS)
              : Promise.resolve({ data: [], error: null }),
            followedOrganizationIds.size
              ? supabase
                  .from("posts")
                  .select(
                    "id, author_user_id, author_organization_id, room_id, topic_id, body, visibility, created_at, updated_at",
                  )
                  .eq("visibility", "public")
                  .in("author_organization_id", [...followedOrganizationIds])
                  .order("created_at", { ascending: false })
                  .limit(MAX_FEED_POSTS)
              : Promise.resolve({ data: [], error: null }),
          ]);
        if (followedUsersResult.error) throw followedUsersResult.error;
        if (followedOrganizationsResult.error)
          throw followedOrganizationsResult.error;
        const merged = new Map<string, RawPost>();
        [
          ...(followedUsersResult.data ?? []),
          ...(followedOrganizationsResult.data ?? []),
        ].forEach((row) => merged.set(String(row.id), row as RawPost));
        rawPostRows = [...merged.values()];
      } else {
        const { data, error } = await supabase
          .from("posts")
          .select(
            "id, author_user_id, author_organization_id, room_id, topic_id, body, visibility, created_at, updated_at",
          )
          .eq("visibility", "public")
          .order("created_at", { ascending: false })
          .limit(MAX_FEED_CANDIDATES);
        if (error) throw error;
        rawPostRows = (data ?? []) as RawPost[];
      }
      if (
        requestedPostId &&
        !rawPostRows.some((row) => String(row.id) === requestedPostId)
      ) {
        const { data: notificationPost, error: notificationPostError } =
          await supabase
            .from("posts")
            .select(
              "id, author_user_id, author_organization_id, room_id, topic_id, body, visibility, created_at, updated_at",
            )
            .eq("id", requestedPostId)
            .maybeSingle();
        if (notificationPostError) {
          console.warn(
            "[1Go For You] Notification post could not be loaded:",
            notificationPostError.message,
          );
        } else if (notificationPost) {
          rawPostRows = [notificationPost as RawPost, ...rawPostRows];
        }
      }

      rawPostRows = rawPostRows.filter((row) => {
        const authorUserId = safeString(row.author_user_id);
        if (authorUserId && blockedUserIds.has(authorUserId)) return false;
        if (hiddenPostIds.has(String(row.id))) return false;
        return Boolean(row.id);
      });
      if (!rawPostRows.length) {
        setPosts([]);
        return;
      }
      const postIds = rawPostRows.map((row) => String(row.id));
      let savedPostIds = new Set<string>();
      const savedPostsResult = await (supabase as any)
        .from("saved_posts")
        .select("post_id")
        .eq("user_id", currentUserId)
        .in("post_id", postIds);
      if (savedPostsResult.error) {
        console.warn(
          "[1Go For You] Saved-post state unavailable:",
          savedPostsResult.error.message,
        );
      } else {
        savedPostIds = new Set(
          (savedPostsResult.data ?? []).map((row: any) => String(row.post_id)),
        );
      }
      const viewCountMap = new Map<string, number>();
      const viewCountResult = await (supabase as any).rpc(
        "get_post_view_counts",
        {
          p_post_ids: postIds,
        },
      );
      if (viewCountResult.error) {
        console.warn(
          "[1Go For You] View counts unavailable:",
          viewCountResult.error.message,
        );
      } else {
        (viewCountResult.data ?? []).forEach((row: any) => {
          viewCountMap.set(String(row.post_id), Number(row.view_count ?? 0));
        });
      }
      const authorUserIds = [
        ...new Set(
          rawPostRows
            .map((row) => safeString(row.author_user_id))
            .filter(Boolean),
        ),
      ];
      const authorOrganizationIds = [
        ...new Set(
          rawPostRows
            .map((row) => safeString(row.author_organization_id))
            .filter(Boolean),
        ),
      ];
      const roomIds = [
        ...new Set(
          rawPostRows.map((row) => safeString(row.room_id)).filter(Boolean),
        ),
      ];
      const topicIds = [
        ...new Set(
          rawPostRows.map((row) => safeString(row.topic_id)).filter(Boolean),
        ),
      ];
      const [
        profilesResult,
        organizationsResult,
        roomsResult,
        roomMembershipsResult,
        mediaResult,
        reactionsResult,
        myReactionsResult,
        commentsResult,
        sharesResult,
        interestsResult,
        tagSummariesResult,
      ] = await Promise.all([
        authorUserIds.length
          ? (supabase as any)
              .from("profiles")
              .select("id, display_name, username, profile_photo_url, status")
              .in("id", authorUserIds)
          : Promise.resolve({ data: [], error: null }),
        authorOrganizationIds.length
          ? (supabase as any)
              .from("organizations")
              .select("id, name, username, logo_url, is_verified, status")
              .in("id", authorOrganizationIds)
          : Promise.resolve({ data: [], error: null }),
        roomIds.length
          ? supabase
              .from("rooms")
              .select(
                "id, name, description, image_url, status, visibility, start_time, expires_at, current_participants",
              )
              .in("id", roomIds)
          : Promise.resolve({ data: [], error: null }),
        roomIds.length
          ? supabase
              .from("room_members")
              .select("room_id")
              .eq("user_id", currentUserId)
              .eq("status", "active")
              .in("room_id", roomIds)
          : Promise.resolve({ data: [], error: null }),
        supabase
          .from("post_media")
          .select("id, post_id, media_url, media_type, sort_order, duration_ms")
          .in("post_id", postIds)
          .order("sort_order", { ascending: true }),
        (supabase as any).rpc("get_post_reaction_summaries_v2", {
          p_post_ids: postIds,
        }),
        supabase
          .from("post_reactions")
          .select("post_id, reaction_type")
          .eq("user_id", currentUserId)
          .in("post_id", postIds),
        supabase.from("comments").select("post_id").in("post_id", postIds),
        supabase.from("post_shares").select("post_id").in("post_id", postIds),
        topicIds.length
          ? supabase.from("interests").select("id, name").in("id", topicIds)
          : Promise.resolve({ data: [], error: null }),
        (supabase as any).rpc("get_post_tag_summaries", {
          p_post_ids: postIds,
        }),
      ]);
      if (profilesResult.error) throw profilesResult.error;
      if (organizationsResult.error) throw organizationsResult.error;
      if (roomsResult.error) throw roomsResult.error;
      if (roomMembershipsResult.error) throw roomMembershipsResult.error;
      if (mediaResult.error) throw mediaResult.error;
      if (reactionsResult.error) throw reactionsResult.error;
      if (myReactionsResult.error) throw myReactionsResult.error;
      if (commentsResult.error) throw commentsResult.error;
      if (sharesResult.error) throw sharesResult.error;
      if (interestsResult.error) throw interestsResult.error;
      if (tagSummariesResult.error)
        console.warn(
          "[1Go For You] Post tags unavailable:",
          tagSummariesResult.error.message,
        );
      const taggedPeopleMap = new Map<string, TaggedPostPerson[]>();
      (tagSummariesResult.error ? [] : (tagSummariesResult.data ?? [])).forEach(
        (row: any) => {
          taggedPeopleMap.set(
            String(row.post_id),
            parseTaggedPeople(row.tagged_people),
          );
        },
      );
      const profileMap = new Map<string, ProfileRow>(
        ((profilesResult.data ?? []) as ProfileRow[]).map((row) => [
          String(row.id),
          row,
        ]),
      );
      const organizationMap = new Map<string, OrganizationRow>(
        ((organizationsResult.data ?? []) as OrganizationRow[]).map((row) => [
          String(row.id),
          row,
        ]),
      );
      const topicNameMap = new Map<string, string>(
        ((interestsResult.data ?? []) as any[]).map((row) => [
          String(row.id),
          safeString(row.name),
        ]),
      );
      const roomMap = new Map<string, RawRoom>(
        ((roomsResult.data ?? []) as RawRoom[]).map((row) => [
          String(row.id),
          row,
        ]),
      );
      const joinedRoomIds = new Set<string>(
        ((roomMembershipsResult.data ?? []) as any[]).map((row) =>
          String(row.room_id),
        ),
      );
      const mediaMap = new Map<string, RawPost[]>();
      ((mediaResult.data ?? []) as any[]).forEach((media) => {
        const postId = String(media.post_id);
        const existing = mediaMap.get(postId) ?? [];
        existing.push(media);
        mediaMap.set(postId, existing);
      });
      const reactionCountsMap = new Map<string, ReactionCounts>();
      const myReactionMap = new Map<string, ReactionType>();
      ((reactionsResult.data ?? []) as any[]).forEach((summary) => {
        const postId = String(summary.post_id);
        reactionCountsMap.set(
          postId,
          parseReactionCounts(summary.reaction_counts),
        );
        const myType =
          asReactionType(summary.my_reaction) ??
          (isTrueFlag(summary.liked_by_me) ? "like" : null);
        if (myType) myReactionMap.set(postId, myType);
      });
      ((myReactionsResult.data ?? []) as any[]).forEach((reaction) => {
        const postId = String(reaction.post_id);
        if (myReactionMap.has(postId)) return;
        const type = asReactionType(reaction.reaction_type);
        if (type) myReactionMap.set(postId, type);
      });
      const commentCountMap = new Map<string, number>();
      ((commentsResult.data ?? []) as any[]).forEach((comment) => {
        const postId = String(comment.post_id);
        commentCountMap.set(postId, (commentCountMap.get(postId) ?? 0) + 1);
      });
      const shareCountMap = new Map<string, number>();
      ((sharesResult.data ?? []) as any[]).forEach((share) => {
        const postId = String(share.post_id);
        shareCountMap.set(postId, (shareCountMap.get(postId) ?? 0) + 1);
      });
      const prepared = await Promise.all(
        rawPostRows.map(async (row) => {
          const id = String(row.id);
          const authorUserId = safeString(row.author_user_id);
          const authorOrganizationId = safeString(row.author_organization_id);
          const authorProfile = authorUserId
            ? profileMap.get(authorUserId)
            : null;
          const authorOrganization = authorOrganizationId
            ? organizationMap.get(authorOrganizationId)
            : null;
          if (!authorProfile && !authorOrganization) return null;
          const authorType: Post["authorType"] = authorOrganizationId
            ? "organization"
            : "person";
          const authorId = authorOrganizationId || authorUserId;
          const avatarUrl = await resolvePrivateUrl(
            PROFILE_BUCKET,
            authorType === "organization"
              ? safeString(authorOrganization?.logo_url) || null
              : safeString(authorProfile?.profile_photo_url) || null,
          );
          const postMediaRows = mediaMap.get(id) ?? [];
          const mediaItems = await Promise.all(
            postMediaRows.map(async (media, index) => ({
              id: safeString(media.id) || `${id}-media-${index}`,
              url:
                (await resolvePrivateUrl(
                  PROFILE_BUCKET,
                  safeString(media.media_url) || null,
                )) || "",
              path: safeString(media.media_url) || null,
              mediaType: safeString(media.media_type) || null,
              sortOrder: Number(media.sort_order ?? index),
              durationMs:
                media.duration_ms == null ? null : Number(media.duration_ms),
            })),
          );
          const usableMediaItems = mediaItems.filter((item) =>
            Boolean(item.url),
          );
          const primaryMedia = usableMediaItems[0] ?? null;
          const mediaUrl = primaryMedia?.url ?? null;
          const rawRoom = roomMap.get(safeString(row.room_id));
          const roomImageUrl = await resolvePrivateUrl(
            ROOM_BUCKET,
            safeString(rawRoom?.image_url) || null,
          );
          const room = roomFromRow(rawRoom, roomImageUrl);
          if (room) {
            room.isMember = joinedRoomIds.has(room.id);
            const startsAt = parseDate(rawRoom?.start_time);
            const expiresAt = parseDate(rawRoom?.expires_at);
            const now = Date.now();
            if (startsAt && startsAt > now) room.status = "upcoming";
            else if (expiresAt && expiresAt <= now) room.status = "active";
            else room.status = safeString(rawRoom?.status, "active");
          }
          const createdAt =
            safeString(row.created_at) || new Date().toISOString();
          const reactionCounts =
            reactionCountsMap.get(id) ?? emptyReactionCounts();
          const likes = totalReactionCount(reactionCounts);
          const myReaction = myReactionMap.get(id) ?? null;
          const commentCount = commentCountMap.get(id) ?? 0;
          const shares = shareCountMap.get(id) ?? 0;
          const topicId = safeString(row.topic_id);
          const ageHours = Math.max(
            0,
            (Date.now() - parseDate(createdAt)) / 3_600_000,
          );
          const recencyScore = Math.max(0, 18 - Math.min(18, ageHours));
          const engagementScore =
            likes * 0.35 + commentCount * 1.25 + shares * 0.9;
          const followScore =
            authorUserId && followedUserIds.has(authorUserId)
              ? 30
              : authorOrganizationId &&
                  followedOrganizationIds.has(authorOrganizationId)
                ? 28
                : 0;
          const interestScore = topicId && interestIds.has(topicId) ? 12 : 0;
          const liveRoomScore = room?.status === "active" ? 16 : 0;
          const authorPenalty =
            activeFeed === "forYou" && authorUserId === currentUserId ? 1 : 0;
          const score =
            recencyScore +
            engagementScore +
            followScore +
            interestScore +
            liveRoomScore -
            authorPenalty;
          const displayName =
            authorType === "organization"
              ? safeString(authorOrganization?.name, "Organization")
              : getProfileName(authorProfile);
          const username =
            authorType === "organization"
              ? getUsername(authorOrganization?.username)
              : getUsername(authorProfile?.username);
          return {
            id,
            authorType,
            authorId,
            name: displayName,
            username,
            avatarUrl,
            verified:
              authorType === "organization"
                ? Boolean(authorOrganization?.is_verified)
                : false,
            time: formatRelativeTime(createdAt),
            createdAt,
            text: safeString(row.body),
            mediaUrl,
            mediaPath: primaryMedia?.path ?? null,
            mediaType: primaryMedia?.mediaType ?? null,
            mediaItems: usableMediaItems,
            taggedPeople: taggedPeopleMap.get(id) ?? [],
            viewCount: viewCountMap.get(id) ?? 0,
            savedByMe: savedPostIds.has(id),
            likes,
            comments: commentCount,
            shares,
            likedByMe: myReaction !== null,
            myReaction,
            reactionCounts,
            room,
            roomId: safeString(row.room_id) || null,
            topicId: topicId || null,
            score,
            topicName: topicNameMap.get(topicId) || null,
          } as Post & { topicName: string | null };
        }),
      );
      const rankedPosts = prepared
        .filter((post): post is Post & { topicName: string | null } =>
          Boolean(post),
        )
        .sort((a, b) => {
          if (activeFeed === "following") {
            return parseDate(b.createdAt) - parseDate(a.createdAt);
          }
          const rankingScore = (post: Post) =>
            post.score +
            feedSessionVariation(feedSessionSeedRef.current, post.id) -
            (previouslyShownPostIdsRef.current.has(post.id) ? 12 : 0);
          return rankingScore(b) - rankingScore(a);
        });
      const requestedPost = requestedPostId
        ? rankedPosts.find((post) => post.id === requestedPostId)
        : undefined;
      const orderedPosts = requestedPost
        ? [
            requestedPost,
            ...rankedPosts.filter((post) => post.id !== requestedPostId),
          ]
        : rankedPosts;
      const finalPosts = orderedPosts.slice(0, MAX_FEED_POSTS).map((post) => {
        const { topicName: _topicName, ...cleanPost } = post;
        return cleanPost;
      });
      setPosts(finalPosts);
      forYouCache.set(`${currentUserId}:${activeFeed}`, {
        posts: finalPosts,
        avatarUrl: avatar,
        liveRooms,
        cachedAt: Date.now(),
      });
    } catch (error) {
      console.error("[1Go For You] Feed load failed:", error);
      setErrorText(
        error instanceof Error
          ? error.message
          : "We couldn't load your feed right now.",
      );
      setPosts([]);
    }
  }, [activeFeed, currentUserId, requestedPostId]);

  const refreshAll = useCallback(async () => {
    setRefreshing(true);
    if (activeFeed === "forYou") {
      previouslyShownPostIdsRef.current = new Set(posts.map((post) => post.id));
      feedSessionSeedRef.current = String(Date.now());
    }
    try {
      await Promise.all([loadFeed(), loadLiveRooms()]);
    } finally {
      setRefreshing(false);
    }
  }, [activeFeed, loadFeed, loadLiveRooms, posts]);

  useEffect(() => {
    let cancelled = false;
    const cacheKey = `${currentUserId}:${activeFeed}`;
    const cached = currentUserId ? forYouCache.get(cacheKey) : undefined;
    const run = async () => {
      if (cached && Date.now() - cached.cachedAt < 30000) {
        setPosts(cached.posts);
        setCurrentAvatarUrl(cached.avatarUrl);
        setLiveRooms(cached.liveRooms);
        setLoading(false);
        await Promise.all([loadFeed(), loadLiveRooms()]);
        return;
      }
      setLoading(true);
      await Promise.all([loadFeed(), loadLiveRooms()]);
      if (!cancelled) setLoading(false);
    };
    void run();
    return () => {
      cancelled = true;
    };
  }, [loadFeed, loadLiveRooms]);

  const togglePostLike = useCallback(
    async (post: Post, selectedType: ReactionType = "like") => {
      if (!currentUserId) return;
      const previousType = post.myReaction ?? (post.likedByMe ? "like" : null);
      const nextType =
        selectedType === "like" && previousType === "like"
          ? null
          : selectedType;
      try {
        if (nextType) {
          const { error } = await supabase.from("post_reactions").upsert(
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
        console.error("[1Go For You] Reaction update failed:", error);
        Alert.alert(
          "Could not update reaction",
          error instanceof Error ? error.message : "Please try again.",
        );
      }
    },
    [currentUserId, updatePost],
  );

  const toggleSavedPost = useCallback(
    async (post: Post) => {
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
          Alert.alert(
            "Removed from Saved",
            "This post was removed from your saved items.",
          );
        } else {
          const { error } = await (supabase as any)
            .from("saved_posts")
            .upsert(
              { user_id: currentUserId, post_id: post.id },
              { onConflict: "user_id,post_id", ignoreDuplicates: true },
            );
          if (error) throw error;
          updatePost(post.id, (current) => ({ ...current, savedByMe: true }));
          Alert.alert(
            "Post saved",
            "You can find this post in your Saved items.",
          );
        }
      } catch (error) {
        console.error("[1Go For You] Save post failed:", error);
        Alert.alert(
          "Could not save post",
          error instanceof Error ? error.message : "Please try again.",
        );
      }
    },
    [currentUserId, updatePost],
  );

  const loadComments = useCallback(
    async (postId: string) => {
      if (!currentUserId) return;
      setCommentLoading(true);
      try {
        const { data: commentRows, error: commentsError } = await supabase
          .from("comments")
          .select(
            "id, post_id, author_id, body, parent_comment_id, created_at, updated_at",
          )
          .eq("post_id", postId)
          .order("created_at", { ascending: true });
        if (commentsError) throw commentsError;
        const commentIds = [
          ...new Set(
            (commentRows ?? [])
              .map((row: any) => String(row.id))
              .filter(Boolean),
          ),
        ];
        const { data: reactionSummaries, error: reactionSummaryError } =
          commentIds.length
            ? await (supabase as any).rpc("get_comment_reaction_summaries_v2", {
                p_comment_ids: commentIds,
              })
            : { data: [], error: null };
        if (reactionSummaryError) {
          console.warn(
            "[1Go] Comment reaction summaries unavailable; comments will still load:",
            reactionSummaryError.message,
          );
        }
        const commentReactionCountsMap = new Map<string, ReactionCounts>();
        const commentMyReactionMap = new Map<string, ReactionType>();
        (reactionSummaryError ? [] : (reactionSummaries ?? [])).forEach(
          (summary: any) => {
            const id = String(summary.comment_id);
            const counts = parseReactionCounts(summary.reaction_counts);
            if (!summary.reaction_counts && Number(summary.likes ?? 0) > 0)
              counts.like = Number(summary.likes);
            commentReactionCountsMap.set(id, counts);
            const myReaction =
              asReactionType(summary.my_reaction) ??
              (isTrueFlag(summary.liked_by_me) ? "like" : null);
            if (myReaction) commentMyReactionMap.set(id, myReaction);
          },
        );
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
        if (commentMediaError)
          console.warn(
            "[1Go] Comment attachments unavailable:",
            commentMediaError.message,
          );
        const commentMediaMap = new Map<string, any[]>();
        (commentMediaError ? [] : (commentMediaRows ?? [])).forEach(
          (media: any) => {
            const id = String(media.comment_id);
            const current = commentMediaMap.get(id) ?? [];
            current.push(media);
            commentMediaMap.set(id, current);
          },
        );
        const authorIds = [
          ...new Set(
            (commentRows ?? [])
              .map((row: any) => safeString(row.author_id))
              .filter(Boolean),
          ),
        ];
        let authors: ProfileRow[] = [];
        if (authorIds.length) {
          const { data, error } = await supabase
            .from("profiles")
            .select("id, display_name, username, profile_photo_url, status")
            .in("id", authorIds);
          if (error) throw error;
          authors = (data ?? []) as ProfileRow[];
        }
        const authorMap = new Map<string, ProfileRow>(
          authors.map((author) => [String(author.id), author]),
        );
        const prepared = await Promise.all(
          (commentRows ?? []).map(async (row: any) => {
            const author = authorMap.get(String(row.author_id));
            const avatarUrl = await resolvePrivateUrl(
              PROFILE_BUCKET,
              safeString(author?.profile_photo_url) || null,
            );
            return {
              id: String(row.id),
              postId: String(row.post_id),
              authorId: String(row.author_id),
              authorName: getProfileName(author),
              authorUsername: getUsername(author?.username),
              avatarUrl,
              body: safeString(row.body),
              createdAt: safeString(row.created_at),
              parentCommentId: safeString(row.parent_comment_id) || null,
              reactionCounts:
                commentReactionCountsMap.get(String(row.id)) ??
                emptyReactionCounts(),
              myReaction: commentMyReactionMap.get(String(row.id)) ?? null,
              likes: totalReactionCount(
                commentReactionCountsMap.get(String(row.id)) ??
                  emptyReactionCounts(),
              ),
              likedByMe: commentMyReactionMap.has(String(row.id)),
              mediaItems: (
                await Promise.all(
                  (commentMediaMap.get(String(row.id)) ?? []).map(
                    async (media: any, index: number) => ({
                      id: String(
                        media.id ?? `${row.id}-comment-media-${index}`,
                      ),
                      url:
                        (await resolvePrivateUrl(
                          PROFILE_BUCKET,
                          String(media.media_url ?? "") || null,
                        )) ?? "",
                      path: String(media.media_url ?? "") || null,
                      mediaType: String(media.media_type ?? "image") as
                        "image" | "audio",
                      mimeType: String(media.mime_type ?? "") || null,
                      durationMs:
                        media.duration_ms == null
                          ? null
                          : Number(media.duration_ms),
                      sortOrder: Number(media.sort_order ?? index),
                    }),
                  ),
                )
              ).filter((media: CommentMediaItem) => Boolean(media.url)),
            } satisfies CommentItem;
          }),
        );
        setComments(prepared);
        updatePost(postId, (current) => ({
          ...current,
          comments: prepared.length,
        }));
      } catch (error) {
        console.error("[1Go For You] Comments load failed:", error);
        Alert.alert(
          "Could not load comments",
          error instanceof Error ? error.message : "Please try again.",
        );
      } finally {
        setCommentLoading(false);
      }
    },
    [currentUserId, updatePost],
  );

  const openComments = useCallback(
    (post: Post, targetCommentId?: string | null) => {
      setCommentModalPostId(post.id);
      setCommentJumpTargetId(targetCommentId ?? null);
      setComments([]);
      setCommentText("");
      setReplyTarget(null);
      setEditingCommentId(null);
      void loadComments(post.id);
    },
    [loadComments],
  );

  useEffect(() => {
    if (!requestedPostId) {
      handledNotificationTargetRef.current = null;
      return;
    }
    if (!posts.some((post) => post.id === requestedPostId)) return;
    const targetKey = `${requestedPostId}:${requestedCommentId ?? ""}`;
    if (handledNotificationTargetRef.current === targetKey) return;
    const layout = viewLayoutsRef.current.get(requestedPostId);
    if (!layout) return;

    handledNotificationTargetRef.current = targetKey;
    requestAnimationFrame(() => {
      feedScrollRef.current?.scrollTo({
        y: Math.max(0, layout.y - 8),
        animated: true,
      });
      if (requestedCommentId) {
        setTimeout(() => {
          const targetPost = posts.find((post) => post.id === requestedPostId);
          if (targetPost) openComments(targetPost, requestedCommentId);
        }, 420);
      }
    });
  }, [
    openComments,
    posts,
    requestedCommentId,
    requestedPostId,
    routePostLayoutVersion,
  ]);

  const submitComment = useCallback(
    async (mediaDrafts: CommentMediaDraft[] = []): Promise<boolean> => {
      if (!currentUserId || !commentModalPostId || commentSubmitting)
        return false;
      const body = commentText.trim();
      if (!body && !mediaDrafts.length) return false;
      setCommentSubmitting(true);
      try {
        if (editingCommentId) {
          const { error } = await supabase
            .from("comments")
            .update({ body })
            .eq("id", editingCommentId)
            .eq("author_id", currentUserId);
          if (error) throw error;
          if (mediaDrafts.length)
            await uploadCommentMediaAttachments(
              PROFILE_BUCKET,
              editingCommentId,
              currentUserId,
              mediaDrafts,
            );
          setEditingCommentId(null);
          setCommentText("");
          await loadComments(commentModalPostId);
          return true;
        }
        const insertPayload: Record<string, string> = {
          post_id: commentModalPostId,
          author_id: currentUserId,
          body,
        };
        if (replyTarget?.id) insertPayload.parent_comment_id = replyTarget.id;
        // Comment/reply notifications are created by the Supabase database trigger on comments.
        const { data: insertedComment, error } = await supabase
          .from("comments")
          .insert(insertPayload)
          .select("id")
          .single();
        if (error) throw error;
        const newCommentId = String((insertedComment as any)?.id ?? "");
        if (mediaDrafts.length) {
          if (!newCommentId)
            throw new Error(
              "The new comment ID was not returned, so its attachments could not be saved.",
            );
          await uploadCommentMediaAttachments(
            PROFILE_BUCKET,
            newCommentId,
            currentUserId,
            mediaDrafts,
          );
        }
        setCommentText("");
        setReplyTarget(null);
        await loadComments(commentModalPostId);
        return true;
      } catch (error) {
        Alert.alert(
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
      loadComments,
      replyTarget,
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
        setComments((items) =>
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
        console.error("[1Go] Comment reaction update failed:", error);
        Alert.alert(
          "Could not update comment reaction",
          error instanceof Error ? error.message : "Please try again.",
        );
      }
    },
    [currentUserId],
  );

  const editComment = useCallback(
    (comment: CommentItem) => {
      if (comment.authorId !== currentUserId) return;
      setEditingCommentId(comment.id);
      setReplyTarget(null);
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
        if (commentModalPostId) await loadComments(commentModalPostId);
      } catch (error) {
        Alert.alert(
          "Could not delete comment",
          error instanceof Error ? error.message : "Please try again.",
        );
      }
    },
    [commentModalPostId, currentUserId, loadComments],
  );

  const reportComment = useCallback(
    (comment: CommentItem) => {
      if (!currentUserId) return;
      setActionSheet({ kind: "report-comment", comment });
    },
    [currentUserId],
  );

  const commentOptions = useCallback((comment: CommentItem) => {
    setActionSheet({ kind: "comment-options", comment });
  }, []);

  const closeShareModal = useCallback(() => {
    setShareModalPostId(null);
    setShareMode("menu");
    setShareRooms([]);
    setShareRoomsLoading(false);
    setDirectShareTargets([]);
    setDirectShareLoading(false);
    setShareSubmitting(false);
  }, []);

  const openShareModal = useCallback((post: Post) => {
    setShareModalPostId(post.id);
    setShareMode("menu");
    setShareRooms([]);
    setShareRoomsLoading(false);
    setDirectShareTargets([]);
    setDirectShareLoading(false);
    setShareSubmitting(false);
  }, []);

  const getShareLink = useCallback(
    (post: Post) =>
      ExpoLinking.createURL(`profile?post=${encodeURIComponent(post.id)}`),
    [],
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

  const extensionForMedia = useCallback((post: Post) => {
    const source = post.mediaPath || "";
    const name = source.split("?")[0].split("/").pop() || "";
    const extension = name.includes(".")
      ? name.split(".").pop()?.toLowerCase() || ""
      : "";
    if (extension) return extension;
    if (post.mediaType?.toLowerCase().includes("video")) return "mp4";
    if (post.mediaType?.toLowerCase().includes("png")) return "png";
    return "jpg";
  }, []);

  const copyPostMedia = useCallback(
    async (post: Post, destinationBucket: string, destinationPath: string) => {
      if (!post.mediaPath) return null;

      let arrayBuffer: ArrayBuffer;
      const sourceUrl =
        post.mediaUrl && /^https?:\/\//i.test(post.mediaUrl)
          ? post.mediaUrl
          : /^https?:\/\//i.test(post.mediaPath)
            ? post.mediaPath
            : null;

      if (sourceUrl) {
        const response = await fetch(sourceUrl);
        if (!response.ok) {
          throw new Error("The post media could not be downloaded.");
        }
        arrayBuffer = await response.arrayBuffer();
      } else {
        const { data, error } = await supabase.storage
          .from(PROFILE_BUCKET)
          .download(normalizeStoragePath(PROFILE_BUCKET, post.mediaPath));
        if (error || !data) {
          throw error || new Error("The post media could not be read.");
        }
        arrayBuffer = await data.arrayBuffer();
      }

      const { error: uploadError } = await supabase.storage
        .from(destinationBucket)
        .upload(destinationPath, arrayBuffer, {
          contentType:
            post.mediaType ||
            (post.mediaType?.toLowerCase().includes("video")
              ? "video/mp4"
              : "image/jpeg"),
          cacheControl: "3600",
          upsert: false,
        });

      if (uploadError) throw uploadError;
      return destinationPath;
    },
    [],
  );

  const loadShareRooms = useCallback(async () => {
    if (!currentUserId) {
      setShareRooms([]);
      setShareRoomsLoading(false);
      return;
    }

    setShareRoomsLoading(true);
    try {
      const { data: members, error: memberError } = await supabase
        .from("room_members")
        .select("room_id")
        .eq("user_id", currentUserId)
        .eq("status", "active");
      if (memberError) throw memberError;

      const ids = [
        ...new Set(
          (members ?? [])
            .map((row: any) => String(row.room_id))
            .filter(Boolean),
        ),
      ];

      if (!ids.length) {
        setShareRooms([]);
        return;
      }

      const { data: roomRows, error } = await supabase
        .from("rooms")
        .select(
          "id,name,description,image_url,status,visibility,current_participants",
        )
        .in("id", ids);
      if (error) throw error;

      const resolvedRooms = await Promise.all(
        (roomRows ?? []).map(async (row: any) =>
          roomFromRow(
            row,
            await resolvePrivateUrl(
              ROOM_BUCKET,
              safeString(row.image_url) || null,
            ),
          ),
        ),
      );
      setShareRooms(
        resolvedRooms.filter((room): room is Room => Boolean(room)),
      );
    } catch (error) {
      console.error("[1Go For You] Share rooms failed:", error);
      setShareRooms([]);
      Alert.alert(
        "Unable to load rooms",
        error instanceof Error ? error.message : "Please try again.",
      );
    } finally {
      setShareRoomsLoading(false);
    }
  }, [currentUserId]);

  const loadDirectShareTargets = useCallback(async () => {
    if (!currentUserId || directShareLoading) return;
    setDirectShareLoading(true);

    try {
      const { data: memberRows, error: memberError } = await supabase
        .from("private_chat_members")
        .select("chat_id,user_id")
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
          .select("id,chat_type,created_at")
          .in("id", chatIds)
          .eq("chat_type", "direct"),
        supabase
          .from("private_chat_members")
          .select("chat_id,user_id")
          .in("chat_id", chatIds),
      ]);
      if (chatResult.error) throw chatResult.error;
      if (membersResult.error) throw membersResult.error;

      const directChatIds = new Set(
        (chatResult.data ?? []).map((chat: any) => String(chat.id)),
      );
      const otherUserIds = new Set<string>();
      (membersResult.data ?? []).forEach((row: any) => {
        const chatId = String(row.chat_id);
        const userId = String(row.user_id);
        if (
          directChatIds.has(chatId) &&
          userId !== currentUserId &&
          !blockedUserIdsRef.current.has(userId)
        ) {
          otherUserIds.add(userId);
        }
      });

      if (!otherUserIds.size) {
        setDirectShareTargets([]);
        return;
      }

      const { data: profiles, error: profileError } = await supabase
        .from("profiles")
        .select("id,display_name,username,profile_photo_url")
        .in("id", [...otherUserIds]);
      if (profileError) throw profileError;

      const profileMap = new Map<string, any>(
        (profiles ?? []).map((profile: any) => [String(profile.id), profile]),
      );
      const candidates = (membersResult.data ?? [])
        .map((row: any) => ({
          chatId: String(row.chat_id),
          userId: String(row.user_id),
        }))
        .filter(
          (row) =>
            directChatIds.has(row.chatId) &&
            row.userId !== currentUserId &&
            !blockedUserIdsRef.current.has(row.userId),
        );

      const resolvedTargets = await Promise.all(
        candidates.map(async ({ chatId, userId }) => {
          const profile = profileMap.get(userId);
          if (!profile) return null;
          return {
            chatId,
            userId,
            name:
              safeString(profile.display_name) ||
              safeString(profile.username) ||
              "1Go User",
            username: safeString(profile.username).replace(/^@+/, "") || null,
            avatarUrl: await resolvePrivateUrl(
              PROFILE_BUCKET,
              safeString(profile.profile_photo_url) || null,
            ),
          } satisfies DirectShareTarget;
        }),
      );

      const uniqueTargets = new Map<string, DirectShareTarget>();
      resolvedTargets.forEach((target) => {
        if (target && !uniqueTargets.has(target.userId)) {
          uniqueTargets.set(target.userId, target);
        }
      });
      setDirectShareTargets(
        [...uniqueTargets.values()].sort((a, b) =>
          a.name.localeCompare(b.name),
        ),
      );
    } catch (error) {
      console.error("[1Go For You] Direct share targets failed:", error);
      setDirectShareTargets([]);
      Alert.alert(
        "Unable to load messages",
        error instanceof Error ? error.message : "Please try again.",
      );
    } finally {
      setDirectShareLoading(false);
    }
  }, [currentUserId, directShareLoading]);

  const shareAsPost = useCallback(
    async (post: Post) => {
      if (!currentUserId || shareSubmitting) return;
      setShareSubmitting(true);

      try {
        const { data: inserted, error } = await supabase
          .from("posts")
          .insert({
            author_user_id: currentUserId,
            room_id: post.roomId ?? post.room?.id ?? null,
            topic_id: post.topicId,
            body: post.text,
            visibility: "public",
          })
          .select("id")
          .single();
        if (error) throw error;
        if (!inserted?.id) throw new Error("The new post was not created.");

        if (post.mediaPath) {
          let sharedMediaPath: string | null = null;
          try {
            sharedMediaPath = await copyPostMedia(
              post,
              PROFILE_BUCKET,
              `posts/${currentUserId}/shared-${Date.now()}-${Math.random()
                .toString(36)
                .slice(2, 8)}.${extensionForMedia(post)}`,
            );
            const { error: mediaError } = await supabase
              .from("post_media")
              .insert({
                post_id: inserted.id,
                media_url: sharedMediaPath,
                media_type: post.mediaType || null,
                sort_order: 0,
              });
            if (mediaError) throw mediaError;
          } catch (mediaError) {
            await supabase.from("posts").delete().eq("id", inserted.id);
            if (sharedMediaPath) {
              await supabase.storage
                .from(PROFILE_BUCKET)
                .remove([sharedMediaPath]);
            }
            throw mediaError;
          }
        }

        await recordPostShare(post.id);
        closeShareModal();
        void loadFeed();
        Alert.alert("Post shared", "The post has been added to your feed.");
      } catch (error) {
        console.error("[1Go For You] Share as post failed:", error);
        Alert.alert(
          "Could not share as post",
          error instanceof Error ? error.message : "Please try again.",
        );
      } finally {
        setShareSubmitting(false);
      }
    },
    [
      closeShareModal,
      copyPostMedia,
      currentUserId,
      extensionForMedia,
      loadFeed,
      recordPostShare,
      shareSubmitting,
    ],
  );

  const shareToRoom = useCallback(
    async (post: Post, roomId: string) => {
      if (!currentUserId || shareSubmitting) return;
      setShareSubmitting(true);

      try {
        let mediaPath: string | null = null;
        const messageType = post.mediaPath
          ? post.mediaType?.toLowerCase().startsWith("video")
            ? "video"
            : "image"
          : "text";

        if (post.mediaPath) {
          mediaPath = await copyPostMedia(
            post,
            ROOM_BUCKET,
            `${roomId}/${currentUserId}/shared-${Date.now()}-${Math.random()
              .toString(36)
              .slice(2, 8)}.${extensionForMedia(post)}`,
          );
        }

        const { error } = await supabase.from("room_messages").insert({
          room_id: roomId,
          sender_id: currentUserId,
          message_type: messageType,
          message_body: post.text || null,
          media_url: mediaPath,
        });
        if (error) throw error;

        await recordPostShare(post.id);
        closeShareModal();
        Alert.alert("Shared to room", "The post was sent to the room.");
      } catch (error) {
        console.error("[1Go For You] Share to room failed:", error);
        Alert.alert(
          "Could not share to room",
          error instanceof Error ? error.message : "Please try again.",
        );
      } finally {
        setShareSubmitting(false);
      }
    },
    [
      closeShareModal,
      copyPostMedia,
      currentUserId,
      extensionForMedia,
      recordPostShare,
      shareSubmitting,
    ],
  );

  const shareToMessage = useCallback(
    async (post: Post, target: DirectShareTarget) => {
      if (!currentUserId || shareSubmitting) return;
      if (blockedUserIdsRef.current.has(target.userId)) {
        Alert.alert(
          "Sharing unavailable",
          "You cannot share with this account because a block is active.",
        );
        return;
      }
      setShareSubmitting(true);

      try {
        let mediaPath: string | null = null;
        const messageType = post.mediaPath
          ? post.mediaType?.toLowerCase().startsWith("video")
            ? "video"
            : "image"
          : "text";

        if (post.mediaPath) {
          mediaPath = await copyPostMedia(
            post,
            "private-chat-media",
            `${target.chatId}/${currentUserId}/shared-${Date.now()}-${Math.random()
              .toString(36)
              .slice(2, 8)}.${extensionForMedia(post)}`,
          );
        }

        const { error } = await supabase.from("private_messages").insert({
          chat_id: target.chatId,
          sender_id: currentUserId,
          message_type: messageType,
          message_body: post.text || null,
          media_url: mediaPath,
        });
        if (error) throw error;

        await recordPostShare(post.id);
        closeShareModal();
        Alert.alert("Message sent", `Shared with ${target.name}.`);
      } catch (error) {
        console.error("[1Go For You] Share to message failed:", error);
        Alert.alert(
          "Could not share to message",
          error instanceof Error ? error.message : "Please try again.",
        );
      } finally {
        setShareSubmitting(false);
      }
    },
    [
      closeShareModal,
      copyPostMedia,
      currentUserId,
      extensionForMedia,
      recordPostShare,
      shareSubmitting,
    ],
  );

  const copyPostLink = useCallback(
    async (post: Post) => {
      try {
        await Clipboard.setStringAsync(getShareLink(post));
        await recordPostShare(post.id);
        closeShareModal();
        Alert.alert("Link copied", "The post link is ready to share.");
      } catch (error) {
        console.error("[1Go For You] Copy link failed:", error);
        Alert.alert(
          "Could not copy link",
          error instanceof Error ? error.message : "Please try again.",
        );
      }
    },
    [closeShareModal, getShareLink, recordPostShare],
  );

  const shareMore = useCallback(
    async (post: Post) => {
      try {
        const link = getShareLink(post);
        const message = [post.text?.trim(), link].filter(Boolean).join("\n\n");
        const result = await Share.share({ message });
        if (result.action !== Share.sharedAction) return;

        await recordPostShare(post.id);
        closeShareModal();
      } catch (error) {
        console.error("[1Go For You] More share failed:", error);
        Alert.alert(
          "Could not share post",
          error instanceof Error ? error.message : "Please try again.",
        );
      }
    },
    [closeShareModal, getShareLink, recordPostShare],
  );

  const reportPost = useCallback(
    (post: Post) => {
      if (!currentUserId) return;
      setActionSheet({ kind: "report-post", post });
    },
    [currentUserId],
  );

  const submitReportReason = useCallback(
    async (reason: string) => {
      if (!currentUserId || !actionSheet) return;
      const target = actionSheet;
      setActionSheet(null);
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
        } else if (target.kind === "report-comment") {
          const { error } = await supabase.from("reports").insert({
            reporter_id: currentUserId,
            reported_user_id: target.comment.authorId,
            comment_id: target.comment.id,
            reason,
          });
          if (error) throw error;
        }
      } catch (error) {
        Alert.alert(
          "Could not submit report",
          error instanceof Error ? error.message : "Please try again.",
        );
      }
    },
    [actionSheet, currentUserId],
  );

  const hidePost = useCallback(
    async (post: Post) => {
      if (!currentUserId) return;
      const { error } = await supabase
        .from("post_hides")
        .insert({ post_id: post.id, user_id: currentUserId });
      if (error) {
        Alert.alert("Could not hide post", error.message);
        return;
      }
      setPosts((items) => items.filter((item) => item.id !== post.id));
    },
    [currentUserId],
  );

  const performDeletePost = useCallback(
    async (post: Post) => {
      if (!currentUserId) return;
      try {
        const { error } = await supabase
          .from("posts")
          .delete()
          .eq("id", post.id)
          .eq("author_user_id", currentUserId);
        if (error) throw error;
        setPosts((items) => items.filter((item) => item.id !== post.id));
      } catch (error) {
        Alert.alert(
          "Could not delete post",
          error instanceof Error ? error.message : "Please try again.",
        );
      }
    },
    [currentUserId],
  );

  const postOptions = useCallback((post: Post) => {
    setActionSheet({ kind: "post-options", post });
  }, []);

  const closeComments = useCallback(() => {
    setCommentModalPostId(null);
    setCommentJumpTargetId(null);
    setCommentText("");
    setComments([]);
    setReplyTarget(null);
    setEditingCommentId(null);
    setCommentLoading(false);
    setCommentSubmitting(false);
    setCommentKeyboardVisible(false);
    Keyboard.dismiss();
  }, []);

  const actionSheetTitle =
    actionSheet?.kind === "delete-post-confirm"
      ? "Delete this post?"
      : actionSheet?.kind === "delete-comment-confirm"
        ? "Delete this comment?"
        : actionSheet?.kind === "post-options"
          ? "Post options"
          : actionSheet?.kind === "comment-options"
            ? "Comment options"
            : actionSheet?.kind === "report-post"
              ? "Report post"
              : actionSheet?.kind === "report-comment"
                ? "Report comment"
                : "";
  const actionSheetSubtitle =
    actionSheet?.kind === "delete-post-confirm"
      ? "This action cannot be undone."
      : actionSheet?.kind === "delete-comment-confirm"
        ? "Your comment and its replies will be removed."
        : actionSheet?.kind === "post-options"
          ? "Choose what you would like to do with this post."
          : actionSheet?.kind === "comment-options"
            ? actionSheet.comment.authorId === currentUserId
              ? "Manage your comment."
              : "Let us know if this comment breaks our rules."
            : actionSheet?.kind === "report-post"
              ? "Why are you reporting this post?"
              : actionSheet?.kind === "report-comment"
                ? "Choose the reason that best describes the issue."
                : "";

  const reportReasons = [
    {
      label: "Spam",
      description: "Repeated, misleading, or unwanted content.",
      icon: "mail-unread-outline" as const,
    },
    {
      label: "Harassment or bullying",
      description: "Targeted abuse or intimidation.",
      icon: "hand-left-outline" as const,
    },
    {
      label: "Hate speech",
      description: "Attacks against a person or group.",
      icon: "people-outline" as const,
    },
    {
      label: "Violence or threats",
      description: "Threats or promotion of harm.",
      icon: "warning-outline" as const,
    },
    {
      label: "Inappropriate content",
      description: "Content that violates community rules.",
      icon: "flag-outline" as const,
    },
    {
      label: "Other",
      description: "Another concern not listed above.",
      icon: "ellipsis-horizontal-circle-outline" as const,
    },
  ];

  return (
    <SafeAreaView
      style={[styles.safeArea, { backgroundColor: colors.background }]}
      edges={["top"]}
    >
      <View style={styles.container}>
        <View style={[styles.header, { paddingHorizontal: horizontalPadding }]}>
          <View style={styles.logo}>
            <Text style={[styles.logoOne, { color: colors.primary }]}>1</Text>
            <View style={styles.logoGoWrapper}>
              <Text style={[styles.logoGo, { color: colors.textPrimary }]}>
                Go
              </Text>
              <View
                style={[
                  styles.logoAccentLine,
                  { backgroundColor: colors.accent },
                ]}
              />
            </View>
          </View>
          <View style={styles.headerActions}>
            {/* NOTIFICATIONS: opens src/app/(app)/notification.tsx (singular). */}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`${unreadNotificationCount} unread notifications`}
              hitSlop={10}
              onPress={() => router.push("/(app)/notification" as any)}
              style={styles.headerIconButton}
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
            <View
              style={[
                styles.headerAvatar,
                { backgroundColor: colors.surface, borderColor: colors.border },
              ]}
            >
              {currentAvatarUrl ? (
                <Image
                  source={{ uri: currentAvatarUrl }}
                  style={styles.headerAvatarImage}
                  resizeMode="cover"
                  fadeDuration={0}
                />
              ) : (
                <Ionicons
                  name="person-outline"
                  size={21}
                  color={colors.textSecondary}
                />
              )}
            </View>
          </View>
        </View>

        <View style={[styles.feedTabs, { borderBottomColor: colors.divider }]}>
          <Pressable
            accessibilityRole="tab"
            accessibilityState={{ selected: activeFeed === "forYou" }}
            onPress={() => setActiveFeed("forYou")}
            style={styles.feedTab}
          >
            <Text
              style={[
                styles.feedTabText,
                {
                  color:
                    activeFeed === "forYou"
                      ? colors.primary
                      : colors.textSecondary,
                },
              ]}
            >
              For You
            </Text>
            {activeFeed === "forYou" ? (
              <View
                style={[
                  styles.feedTabActive,
                  { backgroundColor: colors.primary },
                ]}
              />
            ) : null}
          </Pressable>
          <Pressable
            accessibilityRole="tab"
            accessibilityState={{ selected: activeFeed === "following" }}
            onPress={() => setActiveFeed("following")}
            style={styles.feedTab}
          >
            <Text
              style={[
                styles.feedTabText,
                {
                  color:
                    activeFeed === "following"
                      ? colors.primary
                      : colors.textSecondary,
                },
              ]}
            >
              Following
            </Text>
            {activeFeed === "following" ? (
              <View
                style={[
                  styles.feedTabActive,
                  { backgroundColor: colors.primary },
                ]}
              />
            ) : null}
          </Pressable>
        </View>

        <ScrollView
          ref={feedScrollRef}
          style={styles.feedScroll}
          contentContainerStyle={styles.feedContent}
          showsVerticalScrollIndicator={false}
          onLayout={onFeedViewportLayout}
          onScroll={onFeedScroll}
          scrollEventThrottle={150}
          keyboardShouldPersistTaps="handled"
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => void refreshAll()}
              tintColor={colors.primary}
            />
          }
        >
          {liveRooms.length ? (
            <View
              style={[
                styles.liveSection,
                { borderBottomColor: colors.divider },
              ]}
            >
              <View
                style={[
                  styles.liveHeading,
                  { paddingHorizontal: horizontalPadding },
                ]}
              >
                <View
                  style={[styles.liveIndicator, { backgroundColor: liveColor }]}
                />
                <Text
                  style={[
                    styles.liveHeadingText,
                    { color: colors.textPrimary },
                  ]}
                >
                  LIVE NOW
                </Text>
              </View>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={[
                  styles.liveRoomsContent,
                  {
                    paddingLeft: horizontalPadding,
                    paddingRight: horizontalPadding,
                  },
                ]}
              >
                {liveRooms.map((room) => (
                  <LiveRoomCard key={room.id} room={room} colors={colors} />
                ))}
              </ScrollView>
            </View>
          ) : null}
          {loading ? (
            <View style={styles.loadingState}>
              <ActivityIndicator size="large" color={colors.primary} />
              <Text
                style={[styles.loadingText, { color: colors.textSecondary }]}
              >
                Loading your feed…
              </Text>
            </View>
          ) : errorText ? (
            <View style={styles.emptyState}>
              <View
                style={[
                  styles.emptyIcon,
                  {
                    backgroundColor: colors.surface,
                    borderColor: colors.border,
                  },
                ]}
              >
                <Ionicons
                  name="cloud-offline-outline"
                  size={26}
                  color={colors.textSecondary}
                />
              </View>
              <Text style={[styles.emptyTitle, { color: colors.textPrimary }]}>
                Feed unavailable
              </Text>
              <Text
                style={[
                  styles.emptyDescription,
                  { color: colors.textSecondary },
                ]}
              >
                {errorText}
              </Text>
              <Pressable
                onPress={() => void refreshAll()}
                style={[
                  styles.retryButton,
                  { backgroundColor: colors.primary },
                ]}
              >
                <Text style={styles.retryButtonText}>Try again</Text>
              </Pressable>
            </View>
          ) : posts.length ? (
            posts.map((post) => (
              <PostCard
                key={post.id}
                post={post}
                colors={colors}
                horizontalPadding={horizontalPadding}
                onLike={(type) => void togglePostLike(post, type ?? "like")}
                onShowLikes={() => openLikes(post)}
                onComment={() => openComments(post)}
                onShare={() => openShareModal(post)}
                onOptions={() => postOptions(post)}
                onOpenMedia={(index) => openMediaViewer(post, index)}
                onPostLayout={(y, height) =>
                  recordPostLayout(post.id, y, height)
                }
                onHashtagPress={openHashtag}
                isAuthorBlocked={
                  post.authorType === "person" && isBlockedUser(post.authorId)
                }
                currentUserId={currentUserId}
                isActiveForVideo={activeVisiblePostId === post.id}
              />
            ))
          ) : (
            <View style={styles.emptyState}>
              <View
                style={[
                  styles.emptyIcon,
                  {
                    backgroundColor: colors.surface,
                    borderColor: colors.border,
                  },
                ]}
              >
                <Ionicons
                  name="newspaper-outline"
                  size={27}
                  color={colors.textSecondary}
                />
              </View>
              <Text style={[styles.emptyTitle, { color: colors.textPrimary }]}>
                {activeFeed === "following"
                  ? "No posts from people you follow"
                  : "Nothing to show yet"}
              </Text>
              <Text
                style={[
                  styles.emptyDescription,
                  { color: colors.textSecondary },
                ]}
              >
                {activeFeed === "following"
                  ? "Follow people or organizations to build your personal feed."
                  : "Posts will appear here as your 1Go community becomes active."}
              </Text>
            </View>
          )}
        </ScrollView>
      </View>

      <CommentSheet
        visible={Boolean(commentModalPostId)}
        post={commentPost}
        comments={comments}
        targetCommentId={commentJumpTargetId}
        onTargetCommentHandled={() => setCommentJumpTargetId(null)}
        loading={commentLoading}
        submitting={commentSubmitting}
        commentText={commentText}
        replyTarget={replyTarget}
        editingCommentId={editingCommentId}
        currentUserId={currentUserId}
        colors={colors}
        commentKeyboardVisible={commentKeyboardVisible}
        bottomInset={insets.bottom}
        inputRef={commentInputRef}
        onClose={closeComments}
        onChangeText={setCommentText}
        onSubmit={(attachments) => submitComment(attachments)}
        onReply={(comment) => {
          setEditingCommentId(null);
          setReplyTarget(comment);
          setCommentText("");
          focusCommentComposer();
        }}
        onCancelReply={() => {
          setReplyTarget(null);
          setEditingCommentId(null);
          setCommentText("");
        }}
        onLike={(comment, type) =>
          void toggleCommentLike(comment, type ?? "like")
        }
        onShowLikes={(comment) =>
          setReactionTarget({ kind: "comment", id: comment.id })
        }
        onOptions={commentOptions}
        onOpenProfile={openPersonProfile}
        isBlocked={isBlockedUser}
        onHashtagPress={openHashtag}
      />

      <ReactionPeopleSheet
        visible={reactionTarget !== null}
        kind={reactionTarget?.kind ?? "post"}
        targetId={reactionTarget?.id ?? null}
        reactionCounts={
          reactionTarget?.kind === "comment"
            ? (comments.find((comment) => comment.id === reactionTarget.id)
                ?.reactionCounts ?? emptyReactionCounts())
            : (posts.find((post) => post.id === reactionTarget?.id)
                ?.reactionCounts ?? emptyReactionCounts())
        }
        colors={colors}
        bottomInset={insets.bottom}
        onClose={() => setReactionTarget(null)}
        onOpenProfile={openPersonProfile}
        isBlocked={isBlockedUser}
        resolveAvatar={(path) => resolvePrivateUrl(PROFILE_BUCKET, path)}
      />

      <Modal
        visible={likesModalPostId !== null}
        animationType="slide"
        transparent
        onRequestClose={() => setLikesModalPostId(null)}
      >
        <View style={styles.modalRoot}>
          <Pressable
            style={styles.modalBackdrop}
            onPress={() => setLikesModalPostId(null)}
          />
          <View
            style={[
              styles.likesSheet,
              {
                backgroundColor: colors.surface,
                paddingBottom: Math.max(insets.bottom, 10),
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
                  style={[
                    styles.likesSheetTitle,
                    { color: colors.textPrimary },
                  ]}
                >
                  People who liked this post
                </Text>
                <Text
                  style={[
                    styles.likesSheetSubtitle,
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
              style={{ flex: 1 }}
              contentContainerStyle={styles.likesListContent}
              showsVerticalScrollIndicator={false}
              onScroll={(event) => {
                const { layoutMeasurement, contentOffset, contentSize } =
                  event.nativeEvent;
                if (
                  layoutMeasurement.height + contentOffset.y >=
                    contentSize.height - 100 &&
                  likesHasMore &&
                  !likesLoading &&
                  likesModalPostId
                ) {
                  void loadLikesPage(likesModalPostId, likesOffset, false);
                }
              }}
              scrollEventThrottle={250}
            >
              {likePeople.map((person) => (
                <Pressable
                  key={person.id}
                  disabled={isBlockedUser(person.id)}
                  onPress={() => {
                    setLikesModalPostId(null);
                    openPersonProfile(person.id);
                  }}
                  style={styles.likesPersonRow}
                >
                  {person.avatarUrl ? (
                    <Image
                      source={{ uri: person.avatarUrl }}
                      style={styles.likesPersonAvatar}
                      resizeMode="cover"
                    />
                  ) : (
                    <View
                      style={[
                        styles.likesPersonAvatar,
                        styles.defaultCommentAvatar,
                        { backgroundColor: colors.background },
                      ]}
                    >
                      <Ionicons
                        name="person-outline"
                        size={20}
                        color={colors.textSecondary}
                      />
                    </View>
                  )}
                  <View style={{ flex: 1, minWidth: 0 }}>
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
                  </View>
                  <Ionicons name="heart" size={17} color={colors.primary} />
                </Pressable>
              ))}
              {likesLoading ? (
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
              {!likesLoading && likePeople.length === 0 ? (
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
                    {likesModalPost?.likes
                      ? "Some people keep their likes private, so their names and pictures are not shown here."
                      : "No likes yet."}
                  </Text>
                </View>
              ) : null}
              {!likesLoading && likesHasMore ? (
                <Pressable
                  style={styles.likesLoadMore}
                  onPress={() =>
                    likesModalPostId &&
                    void loadLikesPage(likesModalPostId, likesOffset, false)
                  }
                >
                  <Text
                    style={[
                      styles.likesLoadMoreText,
                      { color: colors.primary },
                    ]}
                  >
                    Load more
                  </Text>
                </Pressable>
              ) : null}
            </ScrollView>
          </View>
        </View>
      </Modal>

      <CommentLikersSheet
        visible={commentLikersId !== null}
        commentId={commentLikersId}
        likesCount={
          comments.find((comment) => comment.id === commentLikersId)?.likes ?? 0
        }
        colors={colors}
        bottomInset={insets.bottom}
        onClose={() => setCommentLikersId(null)}
        onOpenProfile={openPersonProfile}
        isBlocked={isBlockedUser}
        resolveAvatar={(path) => resolvePrivateUrl(PROFILE_BUCKET, path)}
      />

      <CommentLikersSheet
        visible={commentLikersId !== null}
        commentId={commentLikersId}
        likesCount={
          comments.find((comment) => comment.id === commentLikersId)?.likes ?? 0
        }
        colors={colors}
        bottomInset={insets.bottom}
        onClose={() => setCommentLikersId(null)}
        onOpenProfile={openPersonProfile}
        isBlocked={isBlockedUser}
        resolveAvatar={(path) => resolvePrivateUrl(PROFILE_BUCKET, path)}
      />

      <PostMediaViewer
        visible={mediaViewer !== null && Boolean(mediaViewerPost)}
        post={mediaViewerPost}
        initialIndex={mediaViewer?.index ?? 0}
        colors={colors}
        onClose={() => {
          setMediaViewer(null);
          requestAnimationFrame(checkVisiblePosts);
        }}
        onShareMedia={(uri, kind, storagePath) =>
          void shareMedia(uri, kind, storagePath)
        }
      />

      <Modal
        visible={actionSheet !== null}
        animationType="slide"
        transparent
        statusBarTranslucent={Platform.OS === "android"}
        navigationBarTranslucent={Platform.OS === "android"}
        onRequestClose={() => setActionSheet(null)}
      >
        <View style={styles.modalRoot}>
          <Pressable
            style={styles.modalBackdrop}
            onPress={() => setActionSheet(null)}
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
                  {actionSheetTitle}
                </Text>
                <Text
                  style={[
                    styles.profileActionSheetSubtitle,
                    { color: colors.textSecondary },
                  ]}
                >
                  {actionSheetSubtitle}
                </Text>
              </View>
              <Pressable
                onPress={() => setActionSheet(null)}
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

            {actionSheet?.kind === "post-options" ? (
              <View style={styles.profileActionSheetOptions}>
                <ProfileActionOption
                  icon={
                    actionSheet.post.savedByMe ? "bookmark" : "bookmark-outline"
                  }
                  title={
                    actionSheet.post.savedByMe
                      ? "Remove from Saved"
                      : "Save post"
                  }
                  description={
                    actionSheet.post.savedByMe
                      ? "Remove this post from your saved items."
                      : "Keep this post in your private Saved items."
                  }
                  colors={colors}
                  onPress={() => {
                    const post = actionSheet.post;
                    setActionSheet(null);
                    void toggleSavedPost(post);
                  }}
                />
                {actionSheet.post.authorType === "person" &&
                actionSheet.post.authorId === currentUserId ? (
                  <>
                    <ProfileActionOption
                      icon="eye-off-outline"
                      title="Hide post"
                      description="Remove this post from your view."
                      colors={colors}
                      onPress={() => {
                        const post = actionSheet.post;
                        setActionSheet(null);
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
                        setActionSheet({
                          kind: "delete-post-confirm",
                          post: actionSheet.post,
                        })
                      }
                    />
                  </>
                ) : (
                  <>
                    <ProfileActionOption
                      icon="flag-outline"
                      title="Report post"
                      description="Tell us about content that breaks our rules."
                      colors={colors}
                      onPress={() =>
                        setActionSheet({
                          kind: "report-post",
                          post: actionSheet.post,
                        })
                      }
                    />
                    <ProfileActionOption
                      icon="eye-off-outline"
                      title="Hide post"
                      description="Remove this post from your view."
                      colors={colors}
                      onPress={() => {
                        const post = actionSheet.post;
                        setActionSheet(null);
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
                  onPress={() => setActionSheet(null)}
                />
              </View>
            ) : actionSheet?.kind === "delete-post-confirm" ? (
              <View style={styles.profileActionSheetOptions}>
                <ProfileActionOption
                  icon="arrow-back-circle-outline"
                  title="Cancel"
                  description="Keep this post."
                  colors={colors}
                  onPress={() =>
                    setActionSheet({
                      kind: "post-options",
                      post: actionSheet.post,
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
                    const post = actionSheet.post;
                    setActionSheet(null);
                    void performDeletePost(post);
                  }}
                />
              </View>
            ) : actionSheet?.kind === "comment-options" ? (
              <View style={styles.profileActionSheetOptions}>
                {actionSheet.comment.authorId === currentUserId ? (
                  <>
                    <ProfileActionOption
                      icon="create-outline"
                      title="Edit comment"
                      description="Update the text you posted."
                      colors={colors}
                      onPress={() => {
                        const comment = actionSheet.comment;
                        setActionSheet(null);
                        editComment(comment);
                      }}
                    />
                    <ProfileActionOption
                      icon="trash-outline"
                      title="Delete comment"
                      description="Remove your comment and its replies."
                      danger
                      colors={colors}
                      onPress={() =>
                        setActionSheet({
                          kind: "delete-comment-confirm",
                          comment: actionSheet.comment,
                        })
                      }
                    />
                  </>
                ) : (
                  <ProfileActionOption
                    icon="flag-outline"
                    title="Report comment"
                    description="Let us know about a problem with this comment."
                    colors={colors}
                    onPress={() => reportComment(actionSheet.comment)}
                  />
                )}
                <ProfileActionOption
                  icon="close-circle-outline"
                  title="Cancel"
                  description="Return to the conversation."
                  colors={colors}
                  onPress={() => setActionSheet(null)}
                />
              </View>
            ) : actionSheet?.kind === "delete-comment-confirm" ? (
              <View style={styles.profileActionSheetOptions}>
                <ProfileActionOption
                  icon="arrow-back-circle-outline"
                  title="Cancel"
                  description="Keep your comment."
                  colors={colors}
                  onPress={() =>
                    setActionSheet({
                      kind: "comment-options",
                      comment: actionSheet.comment,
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
                    const comment = actionSheet.comment;
                    setActionSheet(null);
                    void performDeleteComment(comment);
                  }}
                />
              </View>
            ) : actionSheet?.kind === "report-post" ||
              actionSheet?.kind === "report-comment" ? (
              <View style={styles.profileActionSheetOptions}>
                {reportReasons.map((item) => (
                  <ProfileActionOption
                    key={item.label}
                    icon={item.icon}
                    title={item.label}
                    description={item.description}
                    colors={colors}
                    onPress={() => void submitReportReason(item.label)}
                  />
                ))}
                <ProfileActionOption
                  icon="close-circle-outline"
                  title="Cancel"
                  description="Return without reporting."
                  colors={colors}
                  onPress={() => setActionSheet(null)}
                />
              </View>
            ) : null}
          </View>
        </View>
      </Modal>

      <Modal
        visible={shareModalPostId !== null}
        animationType="slide"
        transparent
        onRequestClose={closeShareModal}
      >
        <View style={styles.modalRoot}>
          <Pressable style={styles.modalBackdrop} onPress={closeShareModal} />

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
                  onPress={() => {
                    const post = posts.find(
                      (item) => item.id === shareModalPostId,
                    );
                    if (post) void shareAsPost(post);
                  }}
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
            ) : shareMode === "room" ? (
              <ScrollView
                style={styles.shareDestinationList}
                showsVerticalScrollIndicator={false}
              >
                {shareRoomsLoading ? (
                  <View style={styles.shareLoadingState}>
                    <ActivityIndicator color={colors.primary} />
                    <Text
                      style={[
                        styles.shareLoadingText,
                        { color: colors.textSecondary },
                      ]}
                    >
                      Loading rooms…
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
                        {
                          borderBottomColor: colors.divider,
                          opacity: shareSubmitting ? 0.55 : 1,
                        },
                      ]}
                    >
                      <RoomThumbnail
                        uri={room.imageUrl}
                        style={styles.shareDestinationAvatar}
                        color={colors.textSecondary}
                        backgroundColor={colors.disabledBackground}
                        iconSize={21}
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
                        {
                          borderBottomColor: colors.divider,
                          opacity: shareSubmitting ? 0.55 : 1,
                        },
                      ]}
                    >
                      {target.avatarUrl ? (
                        <Image
                          source={{ uri: target.avatarUrl }}
                          style={styles.shareDestinationAvatar}
                          resizeMode="cover"
                          fadeDuration={0}
                        />
                      ) : (
                        <View
                          style={[
                            styles.shareDestinationAvatar,
                            styles.defaultCommentAvatar,
                            { backgroundColor: colors.background },
                          ]}
                        >
                          <Ionicons
                            name="person-outline"
                            size={20}
                            color={colors.textSecondary}
                          />
                        </View>
                      )}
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
                    title="No direct messages yet"
                    text="Start a private conversation before sharing a post here."
                    colors={colors}
                  />
                )}
              </ScrollView>
            )}

            {shareSubmitting ? (
              <View
                style={[
                  styles.shareBusyBar,
                  {
                    backgroundColor: colors.background,
                    borderTopColor: colors.divider,
                  },
                ]}
              >
                <ActivityIndicator size="small" color={colors.primary} />
                <Text
                  style={[
                    styles.shareBusyText,
                    { color: colors.textSecondary },
                  ]}
                >
                  Sharing…
                </Text>
              </View>
            ) : null}
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1 },
  container: { flex: 1 },
  header: {
    minHeight: 64,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  logo: { flexDirection: "row", alignItems: "flex-end" },
  logoOne: {
    fontSize: 40,
    lineHeight: 43,
    fontWeight: "900",
    fontStyle: "italic",
    letterSpacing: -4,
  },
  logoGoWrapper: { position: "relative", marginLeft: 1, paddingBottom: 3 },
  logoGo: {
    fontSize: 40,
    lineHeight: 43,
    fontWeight: "900",
    letterSpacing: -3,
  },
  logoAccentLine: {
    position: "absolute",
    left: 2,
    right: 2,
    bottom: 0,
    height: 2.5,
    borderRadius: 2,
  },
  headerActions: { flexDirection: "row", alignItems: "center" },
  headerIconButton: {
    width: 42,
    height: 42,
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
  headerAvatar: {
    width: 39,
    height: 39,
    marginLeft: 7,
    borderRadius: 19.5,
    borderWidth: 1,
    overflow: "hidden",
    alignItems: "center",
    justifyContent: "center",
  },
  headerAvatarImage: { width: "100%", height: "100%" },
  feedTabs: { height: 53, flexDirection: "row", borderBottomWidth: 1 },
  feedTab: {
    width: 118,
    height: 53,
    alignItems: "center",
    justifyContent: "center",
    position: "relative",
  },
  feedTabText: { fontSize: 16, lineHeight: 21, fontWeight: "700" },
  feedTabActive: {
    position: "absolute",
    left: 17,
    right: 17,
    bottom: 0,
    height: 3,
    borderRadius: 3,
  },
  feedScroll: { flex: 1 },
  feedContent: { paddingBottom: 20 },
  liveSection: { paddingTop: 14, paddingBottom: 15, borderBottomWidth: 1 },
  liveHeading: { flexDirection: "row", alignItems: "center", marginBottom: 10 },
  liveIndicator: { width: 9, height: 9, borderRadius: 4.5, marginRight: 7 },
  liveHeadingText: {
    fontSize: 15,
    lineHeight: 20,
    fontWeight: "900",
    letterSpacing: -0.1,
  },
  liveRoomsContent: { gap: 10 },
  liveRoomCard: {
    width: 174,
    height: 112,
    borderRadius: 14,
    borderWidth: 1,
    overflow: "hidden",
    position: "relative",
  },
  liveRoomImage: { width: "100%", height: "100%" },
  liveRoomOverlay: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: "rgba(15, 23, 42, 0.58)",
  },
  liveRoomText: { position: "absolute", left: 12, right: 10, bottom: 10 },
  liveRoomName: {
    color: "#FFFFFF",
    fontSize: 14,
    lineHeight: 19,
    fontWeight: "900",
    textShadowColor: "rgba(0,0,0,0.45)",
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 2,
  },
  liveRoomPeople: {
    marginTop: 2,
    color: "#FFFFFF",
    fontSize: 11.5,
    lineHeight: 16,
    fontWeight: "600",
  },
  post: { borderBottomWidth: 1, paddingTop: 14, paddingBottom: 3 },
  postHeader: { flexDirection: "row", alignItems: "center" },
  postAvatar: {
    width: 45,
    height: 45,
    borderRadius: 22.5,
    borderWidth: 1,
    overflow: "hidden",
    alignItems: "center",
    justifyContent: "center",
  },
  postAvatarImage: { width: "100%", height: "100%" },
  postIdentity: { flex: 1, minWidth: 0, marginLeft: 10 },
  postNameRow: { flexDirection: "row", alignItems: "center" },
  postName: {
    flexShrink: 1,
    fontSize: 14.5,
    lineHeight: 20,
    fontWeight: "800",
  },
  verifiedCircle: {
    width: 15,
    height: 15,
    borderRadius: 7.5,
    marginLeft: 5,
    alignItems: "center",
    justifyContent: "center",
  },
  postMeta: { marginTop: 1, fontSize: 12, lineHeight: 17, fontWeight: "500" },
  postMenu: {
    width: 36,
    height: 36,
    alignItems: "center",
    justifyContent: "center",
  },
  postText: {
    marginTop: 11,
    marginBottom: 11,
    fontSize: 15,
    lineHeight: 21,
    fontWeight: "600",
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
  postVideo: { width: "100%", height: "100%" },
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
  singleMediaPressable: { width: "100%", backgroundColor: "#080808" },
  singlePostImage: { width: "100%", height: 360, backgroundColor: "#080808" },
  mediaGridThree: { width: "100%", height: 360, flexDirection: "row", gap: 2 },
  mediaGridThreeLarge: {
    width: "49.75%",
    height: "100%",
    position: "relative",
    backgroundColor: "#20242B",
  },
  mediaGridThreeRight: { flex: 1, height: "100%", gap: 2 },
  mediaGridThreeSmall: {
    flex: 1,
    width: "100%",
    position: "relative",
    backgroundColor: "#20242B",
  },
  mediaGrid: {
    width: "100%",
    flexDirection: "row",
    flexWrap: "wrap",
    backgroundColor: "#080808",
    gap: 2,
  },
  mediaGridCell: {
    width: "49.75%",
    aspectRatio: 1,
    position: "relative",
    backgroundColor: "#20242B",
  },
  mediaGridImage: { width: "100%", height: "100%" },
  mediaGridVideo: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#20242B",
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
  postReactionCount: {
    marginLeft: 5,
    fontSize: 11.5,
    lineHeight: 15,
    fontWeight: "600",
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
  loadingState: {
    minHeight: 220,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 30,
  },
  loadingText: {
    marginTop: 12,
    fontSize: 13.5,
    lineHeight: 19,
    fontWeight: "600",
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
  emptyDescription: {
    marginTop: 7,
    maxWidth: 330,
    fontSize: 13.5,
    lineHeight: 20,
    fontWeight: "500",
    textAlign: "center",
  },
  retryButton: {
    marginTop: 16,
    minHeight: 42,
    paddingHorizontal: 20,
    borderRadius: 21,
    alignItems: "center",
    justifyContent: "center",
  },
  retryButtonText: {
    color: "#FFFFFF",
    fontSize: 13.5,
    lineHeight: 18,
    fontWeight: "800",
  },
  commentModalRoot: { flex: 1, justifyContent: "flex-end" },
  commentModalBackdrop: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: "rgba(0,0,0,0.42)",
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
  commentSheetHandle: {
    width: 42,
    height: 4,
    borderRadius: 2,
    alignSelf: "center",
    marginTop: 9,
    marginBottom: 5,
  },
  commentSheetHeader: {
    minHeight: 62,
    paddingHorizontal: 18,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    borderBottomWidth: 1,
  },
  commentSheetTitleWrap: { flex: 1, minWidth: 0, marginRight: 14 },
  commentSheetTitle: { fontSize: 18, lineHeight: 24, fontWeight: "900" },
  commentSheetSubtitle: {
    marginTop: 2,
    fontSize: 12,
    lineHeight: 17,
    fontWeight: "500",
  },
  commentList: { flex: 1, minHeight: 0 },
  commentListContent: {
    flexGrow: 1,
    paddingHorizontal: 14,
    paddingTop: 10,
    paddingBottom: 12,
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
  defaultCommentAvatar: { alignItems: "center", justifyContent: "center" },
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
  commentAuthorRow: { flexDirection: "row", alignItems: "center", minWidth: 0 },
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
  commentBottomRow: {
    marginTop: 7,
    flexDirection: "row",
    alignItems: "flex-start",
    justifyContent: "space-between",
  },
  commentTime: { fontSize: 10.8, lineHeight: 15, fontWeight: "500" },
  commentReplyButton: { flexDirection: "row", alignItems: "center" },
  commentReplyText: {
    marginLeft: 4,
    fontSize: 11.5,
    lineHeight: 16,
    fontWeight: "800",
  },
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
  commentEmptyState: {
    minHeight: 190,
    alignItems: "center",
    justifyContent: "center",
  },
  commentEmptyIcon: {
    width: 52,
    height: 52,
    borderRadius: 26,
    alignItems: "center",
    justifyContent: "center",
  },
  commentEmptyTitle: {
    marginTop: 10,
    fontSize: 15,
    lineHeight: 20,
    fontWeight: "800",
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
  viewerMedia: { width: "100%", height: "100%" },
  viewerInactiveVideo: {
    width: "100%",
    height: "100%",
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#111111",
  },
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
  modalRoot: { flex: 1, justifyContent: "flex-end" },
  modalBackdrop: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: "rgba(0,0,0,0.45)",
  },
  sheetHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingBottom: 10,
  },
  sheetTitle: { fontSize: 19, fontWeight: "900" },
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
  shareBusyBar: {
    minHeight: 44,
    paddingHorizontal: 14,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    borderTopWidth: StyleSheet.hairlineWidth,
    marginTop: 8,
    borderRadius: 12,
  },
  shareBusyText: {
    marginLeft: 8,
    fontSize: 12,
    lineHeight: 17,
    fontWeight: "600",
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
  profileActionSheetHeadingWrap: { flex: 1, minWidth: 0, paddingRight: 10 },
  profileActionSheetTitle: { fontSize: 18, lineHeight: 24, fontWeight: "900" },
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
  profileActionSheetOptions: { paddingBottom: 3, gap: 9 },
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
});

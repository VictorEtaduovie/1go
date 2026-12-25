import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  ActivityIndicator,
  AppState,
  BackHandler,
  Alert,
  Image,
  Keyboard,
  KeyboardAvoidingView,
  LayoutAnimation,
  Modal,
  PanResponder,
  Pressable,
  Platform,
  RefreshControl,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TextInput,
  ToastAndroid,
  useColorScheme,
  useWindowDimensions,
  View,
} from "react-native";
import {
  SafeAreaView,
  useSafeAreaInsets,
} from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import * as ImagePicker from "expo-image-picker";
import * as ImageManipulator from "expo-image-manipulator";
import DateTimePicker from "@react-native-community/datetimepicker";
import { File, Paths } from "expo-file-system";
import * as FileSystem from "expo-file-system/legacy";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import * as Clipboard from "expo-clipboard";
import * as Crypto from "expo-crypto";
import * as ExpoLinking from "expo-linking";
import * as WebBrowser from "expo-web-browser";
import { useVideoPlayer, VideoView } from "expo-video";
import Constants from "expo-constants";
import {
  AudioModule,
  RecordingPresets,
  setAudioModeAsync,
  useAudioRecorder,
  useAudioPlayer,
  useAudioPlayerStatus,
  useAudioSampleListener,
} from "expo-audio";

import { useAuth } from "@/features/auth/AuthProvider";
import { supabase } from "@/lib/supabase";
import { themes, type ThemeColors } from "@/theme/colors";
import {
  cacheRecord,
  getCachedRecord,
  getCachedRecords,
  getFeedPosition,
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

const STORAGE_BUCKET = "profile-media";
const ROOM_BUCKET = "room-media";
const SIGNED_URL_SECONDS = 60 * 60;
const PEOPLE_PAGE_SIZE = 40;

const LANGUAGE_OPTIONS = [
  "English",
  "French",
  "Spanish",
  "Portuguese",
  "Arabic",
  "German",
  "Italian",
  "Dutch",
  "Hindi",
  "Urdu",
  "Yoruba",
  "Igbo",
  "Hausa",
] as const;

/**
 * Open external post links in a browser Custom Tab where possible.
 * This is shared by profile text and other in-profile link actions.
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

type ProfileRecord = Record<string, any>;

type PeopleListItem = {
  id: string;
  name: string;
  username: string | null;
  avatarUrl: string | null;
};

type ProfilePostMediaItem = {
  id: string;
  url: string;
  path: string | null;
  mediaType: string | null;
  sortOrder: number;
  durationMs?: number | null;
};

type TaggedPostPerson = {
  userId: string;
  displayName: string;
  username: string | null;
};

type PostItem = {
  id: string;
  body: string;
  roomId: string | null;
  isRoomMember?: boolean;
  topicId: string | null;
  visibility: string;
  createdAt: string;
  updatedAt?: string | null;
  mediaUrl: string | null;
  mediaPath: string | null;
  mediaType: string | null;
  mediaItems: ProfilePostMediaItem[];
  taggedPeople?: TaggedPostPerson[];
  isReshared?: boolean;
  topicLabel?: string | null;
  attachedRoom?: ProfileAttachedRoom | null;
  originalPost?: ProfileEmbeddedOriginalPost | null;
  likes: number;
  comments: number;
  shares: number;
  viewCount: number;
  savedByMe: boolean;
  likedByMe: boolean;
  reactionCounts?: ReactionCounts;
  myReaction?: ReactionType | null;
};

type ProfileAttachedRoom = {
  id: string;
  name: string;
  description: string | null;
  imageUrl: string | null;
  people: number;
  status: string;
  visibility: string;
  isMember: boolean;
};

type ProfileEmbeddedOriginalPost = {
  id: string;
  authorType: "person" | "organization";
  authorId: string;
  name: string;
  username: string | null;
  avatarUrl: string | null;
  verified: boolean;
  allowVideoDownloads: boolean;
  time: string;
  createdAt?: string | null;
  updatedAt?: string | null;
  text: string;
  mediaItems: ProfilePostMediaItem[];
  taggedPeople: TaggedPostPerson[];
  room: ProfileAttachedRoom | null;
  topicName: string | null;
};

const SHARED_POST_MESSAGE_PREFIX = "\u20631GO_SHARED_POST:";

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
  status: "Live now" | "Upcoming" | "Active";
  people: number;
  isMember: boolean;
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
  updatedAt?: string | null;
  isEdited?: boolean;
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

const REACTION_OPTIONS: { type: ReactionType; label: string; emoji: string }[] =
  [
    { type: "like", label: "Like", emoji: "👍" },
    { type: "love", label: "Love", emoji: "❤️" },
    { type: "laugh", label: "Laugh", emoji: "😂" },
    { type: "wow", label: "Wow", emoji: "😮" },
    { type: "sad", label: "Sad", emoji: "😢" },
    { type: "angry", label: "Angry", emoji: "😡" },
  ];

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
        {status.isBuffering || (!isOnline && !(status as any).isLoaded) ? (
          <Text
            style={{
              color: colors.textSecondary,
              fontSize: 10.5,
              fontWeight: "600",
              marginTop: 2,
            }}
          >
            {isOnline ? "Loading audio…" : "Waiting for connection…"}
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
type ShareDestinationMode = "menu" | "reshare" | "room" | "message";

type DirectShareTarget = {
  chatId: string;
  userId: string;
  name: string;
  username: string | null;
  avatarUrl: string | null;
};

type ProfileActionSheetState =
  | { kind: "post-options"; post: PostItem }
  | { kind: "delete-post-confirm"; post: PostItem }
  | { kind: "comment-options"; comment: CommentItem }
  | { kind: "report-comment-options"; comment: CommentItem }
  | null;

const profileCache = new Map<
  string,
  { data: ProfileViewData; cachedAt: number }
>();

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

type ProfileCollectionItem = {
  id: string;
  body: string;
  createdAt: string;
  authorName: string;
  username: string | null;
  avatarUrl: string | null;
  mediaUrl: string | null;
  mediaType: string | null;
};

type ProfileViewData = {
  profile: ProfileRecord;
  avatarUrl: string | null;
  coverUrl: string | null;
  followers: number;
  following: number;
  postsCount: number;
  posts: PostItem[];
  rooms: RoomItem[];
  organizations: OrganizationItem[];
  interests: string[];
};

const PROFILE_OFFLINE_NAMESPACE = "profile_view";
const PROFILE_OFFLINE_RECORD_ID = "self";
const PROFILE_OFFLINE_MAX_POST_IMAGES = 12;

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

function profileOfflineMediaKey(kind: string, id: string): string {
  return `profile:${kind}:${id}`;
}

function isImageMedia(item: ProfilePostMediaItem): boolean {
  const value = String(item.mediaType ?? "").toLowerCase();
  return (
    value.includes("image") ||
    value.includes("photo") ||
    /\.(jpe?g|png|webp|gif)(?:[?#]|$)/i.test(item.url)
  );
}

async function persistProfileImage(
  userId: string,
  mediaKey: string,
  uri: string | null,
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
    console.warn("[1Go Offline] Profile image could not be cached:", error);
    return null;
  }
}

/**
 * Builds a durable profile snapshot. It stores a small set of profile imagery
 * and the first twelve post images, while reusing videos/media already saved
 * by the For You feed. Un-downloaded videos are represented by empty local
 * URLs so an expired Supabase signed URL is never mistaken for offline media.
 */
async function buildOfflineProfileSnapshot(
  userId: string,
  source: ProfileViewData,
): Promise<ProfileViewData> {
  const [avatarUrl, coverUrl] = await Promise.all([
    persistProfileImage(
      userId,
      profileOfflineMediaKey("avatar", userId),
      source.avatarUrl,
    ),
    persistProfileImage(
      userId,
      profileOfflineMediaKey("cover", userId),
      source.coverUrl,
    ),
  ]);

  const roomImageMap = new Map<string, string | null>();
  for (const room of source.rooms.slice(0, 8)) {
    roomImageMap.set(
      room.id,
      await persistProfileImage(
        userId,
        profileOfflineMediaKey("room", room.id),
        room.imageUrl,
      ),
    );
  }
  const organizationLogoMap = new Map<string, string | null>();
  for (const organization of source.organizations.slice(0, 8)) {
    organizationLogoMap.set(
      organization.id,
      await persistProfileImage(
        userId,
        profileOfflineMediaKey("organization", organization.id),
        organization.logoUrl,
      ),
    );
  }

  let cachedPostImages = 0;
  let cachedOriginalAvatars = 0;
  const allowedRoomImageIds = new Set(
    source.rooms.slice(0, 8).map((room) => room.id),
  );
  const cachePostMedia = async (
    ownerPostId: string,
    items: ProfilePostMediaItem[],
  ): Promise<ProfilePostMediaItem[]> =>
    Promise.all(
      (items ?? []).map(async (item) => {
        const shouldCacheImage =
          isImageMedia(item) &&
          cachedPostImages < PROFILE_OFFLINE_MAX_POST_IMAGES;
        if (shouldCacheImage) cachedPostImages += 1;

        const feedMediaKey = `for-you-post:${ownerPostId}:media:${item.id}`;
        try {
          const alreadySaved = await getStoredMedia(userId, feedMediaKey);
          if (alreadySaved) return { ...item, url: alreadySaved.localUri };
        } catch {
          // Continue to profile-image cache rules below.
        }

        if (!shouldCacheImage) return { ...item, url: "" };
        const localUri = await persistProfileImage(
          userId,
          profileOfflineMediaKey("post-media", `${ownerPostId}-${item.id}`),
          item.url,
        );
        return { ...item, url: localUri ?? "" };
      }),
    );

  const posts = await Promise.all(
    source.posts.map(async (post) => {
      const mediaItems = await cachePostMedia(post.id, post.mediaItems ?? []);
      const originalPost = post.originalPost
        ? {
            ...post.originalPost,
            avatarUrl:
              cachedOriginalAvatars < 8
                ? (((cachedOriginalAvatars += 1),
                  await persistProfileImage(
                    userId,
                    profileOfflineMediaKey(
                      "post-author",
                      `${post.originalPost.authorType}-${post.originalPost.authorId}`,
                    ),
                    post.originalPost.avatarUrl,
                  )) ?? null)
                : null,
            mediaItems: await cachePostMedia(
              post.originalPost.id,
              post.originalPost.mediaItems ?? [],
            ),
            room: post.originalPost.room
              ? {
                  ...post.originalPost.room,
                  imageUrl: allowedRoomImageIds.has(post.originalPost.room.id)
                    ? (roomImageMap.get(post.originalPost.room.id) ?? null)
                    : null,
                }
              : null,
          }
        : null;
      const attachedRoom = post.attachedRoom
        ? {
            ...post.attachedRoom,
            imageUrl: allowedRoomImageIds.has(post.attachedRoom.id)
              ? (roomImageMap.get(post.attachedRoom.id) ?? null)
              : null,
          }
        : null;
      return {
        ...post,
        mediaItems,
        mediaUrl: mediaItems[0]?.url || null,
        originalPost,
        attachedRoom,
      };
    }),
  );

  return {
    ...source,
    avatarUrl,
    coverUrl,
    posts,
    rooms: source.rooms.map((room) => ({
      ...room,
      imageUrl: roomImageMap.has(room.id)
        ? (roomImageMap.get(room.id) ?? null)
        : null,
    })),
    organizations: source.organizations.map((organization) => ({
      ...organization,
      logoUrl: organizationLogoMap.has(organization.id)
        ? (organizationLogoMap.get(organization.id) ?? null)
        : null,
    })),
  };
}

function pickString(
  record: ProfileRecord | null | undefined,
  keys: string[],
  fallback = "",
): string {
  if (!record) return fallback;

  for (const key of keys) {
    const value = record[key];
    if (typeof value === "string" && value.trim()) {
      return value.trim();
    }
  }

  return fallback;
}

function pickNumber(
  record: ProfileRecord | null | undefined,
  keys: string[],
  fallback = 0,
): number {
  if (!record) return fallback;

  for (const key of keys) {
    const value = record[key];

    if (typeof value === "number" && Number.isFinite(value)) {
      return value;
    }

    if (typeof value === "string" && value.trim()) {
      const parsed = Number(value);
      if (Number.isFinite(parsed)) return parsed;
    }
  }

  return fallback;
}

function pickBoolean(
  record: ProfileRecord | null | undefined,
  keys: string[],
): boolean {
  if (!record) return false;

  for (const key of keys) {
    const value = record[key];

    if (typeof value === "boolean") return value;

    if (typeof value === "string") {
      if (value.toLowerCase() === "true") return true;
      if (value.toLowerCase() === "false") return false;
    }
  }

  return false;
}

function parseDate(value: string | null | undefined) {
  if (!value) return 0;

  const parsed = Date.parse(value);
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

function formatPostTime(value: string) {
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

function formatCompactCount(value: number) {
  if (!Number.isFinite(value) || value <= 0) return "0";
  if (value >= 1_000_000) {
    return `${(value / 1_000_000).toFixed(value >= 10_000_000 ? 0 : 1).replace(/\.0$/, "")}M`;
  }
  if (value >= 1_000) {
    return `${(value / 1_000).toFixed(value >= 10_000 ? 0 : 1).replace(/\.0$/, "")}K`;
  }
  return value.toLocaleString();
}

function formatProfileDate(value: string) {
  const timestamp = parseDate(value);

  if (!timestamp) return "Not available";

  return new Date(timestamp).toLocaleDateString([], {
    day: "numeric",
    month: "long",
    year: "numeric",
  });
}

function isEligibleForLiveRoom(room: ProfileRecord) {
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
 * Use the same server-side activity check as Discover. Room-message RLS can
 * hide messages from non-members, so the SECURITY DEFINER RPC is authoritative.
 * Discover marks a room live only after >=8 non-deleted messages in 5 minutes,
 * >=3 distinct senders in that window, and >=2 messages in the last minute.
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
    console.warn("[1Go Profile] Strict live-room activity unavailable:", error);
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
      console.warn("[1Go Profile] Discover room-count lookup failed:", error);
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
    console.warn("[1Go Profile] Discover room-count lookup failed:", error);
  }

  return participantCounts;
}

function roomStatus(
  room: ProfileRecord,
  strictLiveRoomIds: Set<string>,
): RoomItem["status"] {
  const start = parseDate(String(room.start_time ?? ""));

  if (start && start > Date.now()) return "Upcoming";

  return isEligibleForLiveRoom(room) && strictLiveRoomIds.has(String(room.id))
    ? "Live now"
    : "Active";
}

function getStorageExtension(mimeType?: string | null) {
  const value = String(mimeType ?? "").toLowerCase();

  if (value.includes("png")) return "png";
  if (value.includes("webp")) return "webp";
  if (value.includes("heic")) return "heic";
  if (value.includes("heif")) return "heif";

  return "jpg";
}

function normalizeStoragePath(value: string) {
  if (!value) return "";

  const publicMarker = `/storage/v1/object/public/${STORAGE_BUCKET}/`;
  const signedMarker = `/storage/v1/object/sign/${STORAGE_BUCKET}/`;

  if (value.includes(publicMarker)) {
    return decodeURIComponent(value.split(publicMarker)[1] || "");
  }

  if (value.includes(signedMarker)) {
    return decodeURIComponent(
      value.split(signedMarker)[1]?.split("?")[0] || "",
    );
  }

  return value.replace(/^\/+/, "");
}

async function resolvePrivateUrl(bucket: string, value: string | null) {
  if (!value) return null;

  if (/^https?:\/\//i.test(value)) {
    return value;
  }

  const path = normalizeStoragePath(value);

  if (!path) return null;

  const { data, error } = await supabase.storage
    .from(bucket)
    .createSignedUrl(path, SIGNED_URL_SECONDS);

  if (error || !data?.signedUrl) {
    return null;
  }

  return data.signedUrl;
}

async function loadProfileRoomPeopleCounts(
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
          "[1Go Profile] Room participant count unavailable:",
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

async function loadProfileAttachedRooms(
  roomIds: string[],
  currentUserId: string,
): Promise<Map<string, ProfileAttachedRoom>> {
  const ids = [...new Set(roomIds.filter(Boolean))];
  const result = new Map<string, ProfileAttachedRoom>();
  if (!ids.length) return result;

  const [roomsResult, membershipsResult, participantCounts] = await Promise.all(
    [
      supabase
        .from("rooms")
        .select(
          "id, name, description, image_url, status, visibility, current_participants",
        )
        .in("id", ids),
      supabase
        .from("room_members")
        .select("room_id")
        .eq("user_id", currentUserId)
        .eq("status", "active")
        .in("room_id", ids),
      loadProfileRoomPeopleCounts(ids),
    ],
  );

  if (roomsResult.error) {
    console.warn(
      "[1Go Profile] Attached room details unavailable:",
      roomsResult.error.message,
    );
    return result;
  }
  if (membershipsResult.error) {
    console.warn(
      "[1Go Profile] Attached room membership unavailable:",
      membershipsResult.error.message,
    );
  }

  const joinedIds = new Set<string>(
    (membershipsResult.data ?? []).map((membership: any) =>
      String(membership.room_id ?? ""),
    ),
  );

  await Promise.all(
    (roomsResult.data ?? []).map(async (room: any) => {
      const id = String(room.id ?? "");
      if (!id) return;
      const fallbackCount = Number(room.current_participants ?? 0);
      const exactCount = participantCounts.get(id);
      result.set(id, {
        id,
        name: String(room.name ?? room.title ?? "Room"),
        description: String(room.description ?? "") || null,
        imageUrl: await resolvePrivateUrl(ROOM_BUCKET, room.image_url ?? null),
        people:
          exactCount ?? (Number.isFinite(fallbackCount) ? fallbackCount : 0),
        status: String(room.status ?? "active"),
        visibility: String(room.visibility ?? "public"),
        isMember: joinedIds.has(id),
      });
    }),
  );
  return result;
}

async function loadProfileOriginalPostSnapshots(
  resharedPostIds: string[],
  currentUserId: string,
): Promise<Map<string, ProfileEmbeddedOriginalPost>> {
  const result = new Map<string, ProfileEmbeddedOriginalPost>();
  if (!resharedPostIds.length) return result;

  const linksResult = await (supabase as any)
    .from("post_reshares")
    .select("post_id, original_post_id")
    .in("post_id", resharedPostIds);
  if (linksResult.error) {
    console.warn(
      "[1Go Profile] Embedded original posts unavailable:",
      linksResult.error.message,
    );
    return result;
  }

  const links = (linksResult.data ?? []) as Array<{
    post_id: string;
    original_post_id: string;
  }>;
  const originalIds = [
    ...new Set(
      links.map((row) => String(row.original_post_id)).filter(Boolean),
    ),
  ];
  if (!originalIds.length) return result;

  const originalRowsResult = await supabase
    .from("posts")
    .select(
      "id, author_user_id, author_organization_id, room_id, topic_id, body, created_at, updated_at",
    )
    .in("id", originalIds);
  if (originalRowsResult.error) {
    console.warn(
      "[1Go Profile] Original post records unavailable:",
      originalRowsResult.error.message,
    );
    return result;
  }
  const rows = (originalRowsResult.data ?? []) as ProfileRecord[];
  if (!rows.length) return result;

  const authorIds = [
    ...new Set(
      rows.map((row) => pickString(row, ["author_user_id"])).filter(Boolean),
    ),
  ];
  const organizationIds = [
    ...new Set(
      rows
        .map((row) => pickString(row, ["author_organization_id"]))
        .filter(Boolean),
    ),
  ];
  const mediaIds = rows.map((row) => pickString(row, ["id"])).filter(Boolean);
  const roomIds = rows
    .map((row) => pickString(row, ["room_id"]))
    .filter(Boolean);
  const topicIds = rows
    .map((row) => pickString(row, ["topic_id"]))
    .filter(Boolean);

  const [
    profilesResult,
    organizationsResult,
    mediaResult,
    tagsResult,
    topicsResult,
    roomsMap,
  ] = await Promise.all([
    authorIds.length
      ? supabase
          .from("profiles")
          .select(
            "id, display_name, username, profile_photo_url, allow_video_downloads",
          )
          .in("id", authorIds)
      : Promise.resolve({ data: [], error: null }),
    organizationIds.length
      ? supabase
          .from("organizations")
          .select(
            "id, name, username, logo_url, is_verified, allow_video_downloads",
          )
          .in("id", organizationIds)
      : Promise.resolve({ data: [], error: null }),
    supabase
      .from("post_media")
      .select("id, post_id, media_url, media_type, sort_order, duration_ms")
      .in("post_id", mediaIds)
      .order("sort_order", { ascending: true }),
    (supabase as any).rpc("get_post_tag_summaries", { p_post_ids: mediaIds }),
    topicIds.length
      ? supabase.from("interests").select("id, name").in("id", topicIds)
      : Promise.resolve({ data: [], error: null }),
    loadProfileAttachedRooms(roomIds, currentUserId),
  ]);

  if (profilesResult.error)
    console.warn(
      "[1Go Profile] Original post authors unavailable:",
      profilesResult.error.message,
    );
  if (organizationsResult.error)
    console.warn(
      "[1Go Profile] Original organizations unavailable:",
      organizationsResult.error.message,
    );
  if (mediaResult.error)
    console.warn(
      "[1Go Profile] Original post media unavailable:",
      mediaResult.error.message,
    );
  if (tagsResult.error)
    console.warn(
      "[1Go Profile] Original post tags unavailable:",
      tagsResult.error.message,
    );
  if (topicsResult.error)
    console.warn(
      "[1Go Profile] Original post topics unavailable:",
      topicsResult.error.message,
    );

  const profilesById = new Map<string, ProfileRecord>(
    ((profilesResult.data ?? []) as ProfileRecord[]).map((row) => [
      String(row.id),
      row,
    ]),
  );
  const organizationsById = new Map<string, ProfileRecord>(
    ((organizationsResult.data ?? []) as ProfileRecord[]).map((row) => [
      String(row.id),
      row,
    ]),
  );
  const mediaByPostId = new Map<string, ProfileRecord[]>();
  ((mediaResult.data ?? []) as ProfileRecord[]).forEach((media) => {
    const id = pickString(media, ["post_id"]);
    const current = mediaByPostId.get(id) ?? [];
    current.push(media);
    mediaByPostId.set(id, current);
  });
  const taggedByPostId = new Map<string, TaggedPostPerson[]>();
  (tagsResult.error ? [] : (tagsResult.data ?? [])).forEach((row: any) => {
    taggedByPostId.set(
      String(row.post_id),
      parseTaggedPeople(row.tagged_people),
    );
  });
  const topicsById = new Map<string, string>(
    ((topicsResult.data ?? []) as ProfileRecord[]).map((row) => [
      String(row.id),
      pickString(row, ["name"]),
    ]),
  );

  const originalById = new Map<string, ProfileEmbeddedOriginalPost>();
  await Promise.all(
    rows.map(async (row) => {
      const id = pickString(row, ["id"]);
      const authorUserId = pickString(row, ["author_user_id"]);
      const authorOrganizationId = pickString(row, ["author_organization_id"]);
      const authorType: "person" | "organization" = authorOrganizationId
        ? "organization"
        : "person";
      const author =
        authorType === "organization"
          ? organizationsById.get(authorOrganizationId)
          : profilesById.get(authorUserId);
      if (!author) return;
      const avatarSource =
        authorType === "organization"
          ? pickString(author, ["logo_url"]) || null
          : getProfileImageValue(author) || null;
      const avatarUrl = await resolvePrivateUrl(STORAGE_BUCKET, avatarSource);
      const mediaRows = mediaByPostId.get(id) ?? [];
      const mediaItems = (
        await Promise.all(
          mediaRows.map(async (media, index) => ({
            id: pickString(media, ["id"]) || `${id}-media-${index}`,
            url:
              (await resolvePrivateUrl(
                STORAGE_BUCKET,
                pickString(media, ["media_url"]) || null,
              )) ?? "",
            path: pickString(media, ["media_url"]) || null,
            mediaType: pickString(media, ["media_type"]) || null,
            sortOrder: pickNumber(media, ["sort_order"], index),
            durationMs:
              media.duration_ms == null ? null : Number(media.duration_ms),
          })),
        )
      ).filter((media) => Boolean(media.url || media.path));
      const roomId = pickString(row, ["room_id"]);
      const room = roomsMap.get(roomId) ?? null;
      const topicId = pickString(row, ["topic_id"]);
      originalById.set(id, {
        id,
        authorType,
        authorId: authorOrganizationId || authorUserId,
        name:
          authorType === "organization"
            ? pickString(author, ["name"], "Organization")
            : getProfileDisplayName(author ?? null),
        username: pickString(author, ["username"]).replace(/^@+/, "") || null,
        avatarUrl,
        verified:
          authorType === "organization"
            ? pickBoolean(author, ["is_verified"])
            : false,
        allowVideoDownloads: author?.allow_video_downloads !== false,
        time: formatPostTime(
          pickString(row, ["created_at"]) || new Date().toISOString(),
        ),
        createdAt: pickString(row, ["created_at"]) || null,
        updatedAt: pickString(row, ["updated_at"]) || null,
        text: pickString(row, ["body"]),
        mediaItems,
        taggedPeople: taggedByPostId.get(id) ?? [],
        room,
        topicName: topicsById.get(topicId) || null,
      });
    }),
  );

  links.forEach((link) => {
    const original = originalById.get(String(link.original_post_id));
    if (original) result.set(String(link.post_id), original);
  });
  return result;
}

function getProfileImageValue(profile: ProfileRecord | null | undefined) {
  return pickString(profile, [
    "profile_photo_url",
    "avatar_url",
    "photo_url",
    "profile_image_url",
  ]);
}

function getProfileDisplayName(profile: ProfileRecord | null) {
  return pickString(
    profile,
    ["display_name", "full_name", "name", "username"],
    "Your Profile",
  );
}

function getUsername(profile: ProfileRecord | null) {
  const value = pickString(profile, ["username", "user_name"]);

  return value.replace(/^@+/, "");
}

function getRoomImage(room: ProfileRecord) {
  return pickString(room, [
    "image_url",
    "room_image_url",
    "thumbnail_url",
    "photo_url",
    "cover_image_url",
  ]);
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

function getInterestName(row: ProfileRecord) {
  return pickString(row, ["name", "title", "label", "display_name"]);
}

function dateForInput(value: string) {
  if (!value) return "";

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    return "";
  }

  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");

  return `${year}-${month}-${day}`;
}

function languageValues(value: string) {
  return value
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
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
        style={[styles.commentBody, { color: colors.textPrimary }]}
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

function CommentSheet({
  visible,
  subtitle,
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
  onViewAvatar,
  isBlocked,
  onHashtagPress,
  targetCommentId,
  onTargetCommentHandled,
}: {
  visible: boolean;
  subtitle: string | null;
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
  onViewAvatar: (uri: string, name: string) => void;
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

  // Keep the comment recorder lifecycle identical to the working For You
  // implementation: maintain a stable timer and serialize native operations.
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

      // Use the same native readiness guard as the working For You screen.
      // In particular, never call prepareToRecordAsync on an already prepared
      // Android AudioRecorder session.
      const statusBeforePrepare = recorder.getStatus();
      if (!statusBeforePrepare?.canRecord) {
        try {
          await recorder.prepareToRecordAsync();
        } catch (prepareError) {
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
      // Load the legacy entry point only when the user taps Download. This avoids
      // eagerly importing a native module that may be absent from an older runtime.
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
                {subtitle || "Continue the conversation"}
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
                  onViewAvatar={onViewAvatar}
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
                {attachmentDrafts.map((attachment, index) =>
                  attachment.mediaType === "audio" ? (
                    <View
                      key={`${attachment.uri}-${index}`}
                      style={{ width: 292 }}
                    >
                      <CommentVoiceDraftPreview
                        uri={attachment.uri}
                        durationMs={attachment.durationMs}
                        colors={colors}
                        sending={submitting}
                        canSend={canSubmit}
                        onDelete={() =>
                          setAttachmentDrafts((current) =>
                            current.filter(
                              (_, itemIndex) => itemIndex !== index,
                            ),
                          )
                        }
                        onSend={() => void handleSubmitWithAttachments()}
                      />
                    </View>
                  ) : (
                    <View
                      key={`${attachment.uri}-${index}`}
                      style={{
                        position: "relative",
                        width: 58,
                        height: 58,
                        borderRadius: 10,
                        overflow: "hidden",
                        backgroundColor: colors.background,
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
                          setAttachmentDrafts((current) =>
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

function ProfileConnectivityNoticeView({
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
      style={{
        position: "absolute",
        left: 16,
        right: 16,
        bottom: bottomOffset,
        minHeight: 46,
        paddingHorizontal: 14,
        paddingVertical: 10,
        borderRadius: 14,
        flexDirection: "row",
        alignItems: "center",
        gap: 10,
        backgroundColor: online ? "#123B32" : "#263342",
        zIndex: 100,
        elevation: 12,
        shadowColor: "#000000",
        shadowOpacity: 0.2,
        shadowRadius: 10,
        shadowOffset: { width: 0, height: 4 },
      }}
    >
      {online ? (
        <Ionicons name="checkmark-circle" size={19} color="#7DE2B8" />
      ) : (
        <ActivityIndicator size="small" color="#FFFFFF" />
      )}
      <Text
        style={{
          flex: 1,
          color: "#FFFFFF",
          fontSize: 12,
          fontWeight: "600",
        }}
      >
        {notice.message}
      </Text>
    </View>
  );
}

export default function ProfileScreen() {
  const colorScheme = useColorScheme();
  const { width } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const { session } = useAuth();
  const {
    tab: requestedTab,
    post: requestedPostId,
    commentId: requestedCommentId,
  } = useLocalSearchParams<{
    tab?: string;
    post?: string;
    commentId?: string | string[];
  }>();
  const notificationCommentId = Array.isArray(requestedCommentId)
    ? requestedCommentId[0]
    : requestedCommentId;

  const colors: ThemeColors =
    colorScheme === "dark"
      ? themes.electricAzure.dark
      : themes.electricAzure.light;

  const [activeTab, setActiveTab] = useState<
    "Posts" | "Rooms" | "Organizations" | "About"
  >("Posts");

  useEffect(() => {
    if (requestedTab === "Organizations") {
      setActiveTab("Organizations");
    } else if (requestedTab === "Rooms") {
      setActiveTab("Rooms");
    } else if (requestedTab === "About") {
      setActiveTab("About");
    } else if (requestedTab === "Posts") {
      setActiveTab("Posts");
    }

    if (requestedPostId) {
      setActiveTab("Posts");
    }
  }, [requestedPostId, requestedTab]);

  const [data, setData] = useState<ProfileViewData | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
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
  const showConnectivityNotice = useCallback((online: boolean) => {
    if (connectivityNoticeTimerRef.current) {
      clearTimeout(connectivityNoticeTimerRef.current);
      connectivityNoticeTimerRef.current = null;
    }
    setConnectivityNotice({
      kind: online ? "online" : "offline",
      message: online
        ? "Connection restored. Profile posts and media are refreshing."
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

  useEffect(() => {
    if (
      activeTab === "Organizations" &&
      data &&
      data.organizations.length === 0
    ) {
      setActiveTab("Posts");
    }
  }, [activeTab, data]);

  const [editVisible, setEditVisible] = useState(false);
  const [saving, setSaving] = useState(false);

  const [editName, setEditName] = useState("");
  const [editUsername, setEditUsername] = useState("");
  const [editBio, setEditBio] = useState("");
  const [editQuote, setEditQuote] = useState("");
  const [editDob, setEditDob] = useState("");
  const [editCountry] = useState("");
  const [editLanguage, setEditLanguage] = useState("");

  const [showDatePicker, setShowDatePicker] = useState(false);
  const [languageModalVisible, setLanguageModalVisible] = useState(false);

  const [checkingUsername, setCheckingUsername] = useState(false);
  const [usernameAvailable, setUsernameAvailable] = useState<boolean | null>(
    null,
  );

  const [peopleModal, setPeopleModal] = useState<
    "followers" | "following" | null
  >(null);
  const [peopleLoading, setPeopleLoading] = useState(false);
  const [peopleLoadingMore, setPeopleLoadingMore] = useState(false);
  const [peopleList, setPeopleList] = useState<PeopleListItem[]>([]);
  const [peopleHasMore, setPeopleHasMore] = useState(false);
  const [peopleNextOffset, setPeopleNextOffset] = useState(0);
  const peopleRequestInProgressRef = useRef(false);

  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [uploadingCover, setUploadingCover] = useState(false);

  const [commentModalPostId, setCommentModalPostId] = useState<string | null>(
    null,
  );
  const [commentJumpTargetId, setCommentJumpTargetId] = useState<string | null>(
    null,
  );
  const [routePostLayoutVersion, setRoutePostLayoutVersion] = useState(0);
  const handledNotificationTargetRef = useRef<string | null>(null);
  const [commentText, setCommentText] = useState("");
  const [commentLoading, setCommentLoading] = useState(false);
  const [commentSubmitting, setCommentSubmitting] = useState(false);
  const [postComments, setPostComments] = useState<CommentItem[]>([]);
  const [replyTarget, setReplyTarget] = useState<CommentItem | null>(null);
  const [editingCommentId, setEditingCommentId] = useState<string | null>(null);
  const [commentKeyboardVisible, setCommentKeyboardVisible] = useState(false);
  const [reactionTarget, setReactionTarget] = useState<{
    kind: "post" | "comment";
    id: string;
  } | null>(null);

  const commentInputRef = useRef<TextInput | null>(null);

  const [actionSheet, setActionSheet] = useState<ProfileActionSheetState>(null);
  const [mediaViewer, setMediaViewer] = useState<{
    postId: string;
    index: number;
    autoPlay?: boolean;
  } | null>(null);
  const [activeVideoPostId, setActiveVideoPostId] = useState<string | null>(
    null,
  );
  const [avatarViewer, setAvatarViewer] = useState<{
    uri: string;
    label: string;
  } | null>(null);
  const [collectionModal, setCollectionModal] = useState<
    "saved" | "hidden" | null
  >(null);
  const [collectionLoading, setCollectionLoading] = useState(false);
  const [collectionRows, setCollectionRows] = useState<ProfileCollectionItem[]>(
    [],
  );
  const [likesModalPostId, setLikesModalPostId] = useState<string | null>(null);
  const [profileLikePeople, setProfileLikePeople] = useState<PeopleListItem[]>(
    [],
  );
  const [profileLikesLoading, setProfileLikesLoading] = useState(false);
  const [profileLikesOffset, setProfileLikesOffset] = useState(0);
  const [profileLikesHasMore, setProfileLikesHasMore] = useState(false);
  const profileLikesLoadingRef = useRef(false);
  const blockedUserIdsRef = useRef<Set<string>>(new Set());

  const [shareModalPostId, setShareModalPostId] = useState<string | null>(null);
  const [shareMode, setShareMode] = useState<ShareDestinationMode>("menu");
  const [directShareTargets, setDirectShareTargets] = useState<
    DirectShareTarget[]
  >([]);
  const [directShareLoading, setDirectShareLoading] = useState(false);
  const [shareSubmitting, setShareSubmitting] = useState(false);

  const currentUserId = session?.userId ?? null;
  const openOwnProfile = useCallback(() => {
    if (!currentUserId) return;
    router.push("/(app)/(tabs)/profile" as any);
  }, [currentUserId]);
  const openAvatarViewer = useCallback((uri: string, label: string) => {
    if (!uri) return;
    setAvatarViewer({ uri, label });
  }, []);
  const scrollViewRef = useRef<ScrollView | null>(null);
  const postLayoutsRef = useRef(
    new Map<string, { y: number; height: number }>(),
  );
  const viewTimersRef = useRef(
    new Map<string, ReturnType<typeof setTimeout>>(),
  );
  const viewedInSessionRef = useRef(new Set<string>());
  const postListTopRef = useRef(0);
  const scrollViewportHeightRef = useRef(0);
  const scrollOffsetRef = useRef(0);
  const screenFocusedRef = useRef(false);
  const pendingProfileRestoreOffsetRef = useRef<number | null>(null);
  const profilePositionSaveTimerRef = useRef<ReturnType<
    typeof setTimeout
  > | null>(null);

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

  const loadProfile = useCallback(
    async (showSpinner = true) => {
      if (!currentUserId) {
        setData(null);
        setLoading(false);
        return;
      }

      let hasCachedProfile = false;
      try {
        if (showSpinner) setLoading(true);

        let networkState: { isOnline: boolean } = { isOnline: false };
        try {
          networkState = await getOfflineNetworkState();
        } catch (networkError) {
          console.warn(
            "[1Go Offline] Profile network check failed; using local data:",
            networkError,
          );
        }
        const memoryCached = profileCache.get(currentUserId);
        if (memoryCached) {
          hasCachedProfile = true;
          setData(memoryCached.data);
          setLoading(false);
        }

        // SQLCipher is available in the custom 1Go build, but not Expo Go.
        // When offline, prefer the durable snapshot because it contains local
        // file URIs instead of short-lived Supabase signed URLs in memory.
        if (!isExpoGoRuntime() && (!memoryCached || !networkState.isOnline)) {
          try {
            const persistentCached = await getCachedRecord<ProfileViewData>(
              currentUserId,
              PROFILE_OFFLINE_NAMESPACE,
              PROFILE_OFFLINE_RECORD_ID,
            );
            if (persistentCached?.data) {
              hasCachedProfile = true;
              profileCache.set(currentUserId, {
                data: persistentCached.data,
                cachedAt: persistentCached.updatedAt,
              });
              setData(persistentCached.data);
              setLoading(false);
            }
          } catch (cacheError) {
            console.warn(
              "[1Go Offline] Profile cache read skipped:",
              cacheError,
            );
          }
        }

        if (!networkState.isOnline) {
          if (!hasCachedProfile) setData(null);
          setLoading(false);
          setRefreshing(false);
          return;
        }

        const [
          profileResult,
          followerResult,
          followingResult,
          postResult,
          roomMemberResult,
          userInterestResult,
          organizationResult,
          hiddenPostsResult,
          blockResult,
        ] = await Promise.all([
          supabase
            .from("profiles")
            .select("*")
            .eq("id", currentUserId)
            .maybeSingle(),
          supabase
            .from("user_follows")
            .select("id", { count: "exact", head: true })
            .eq("followed_user_id", currentUserId),
          supabase
            .from("user_follows")
            .select("id", { count: "exact", head: true })
            .eq("follower_id", currentUserId),
          supabase
            .from("posts")
            .select(
              "id, body, room_id, topic_id, visibility, created_at, updated_at",
              { count: "exact" },
            )
            .eq("author_user_id", currentUserId)
            .order("created_at", { ascending: false })
            .limit(50),
          supabase
            .from("room_members")
            .select("room_id, status, joined_at")
            .eq("user_id", currentUserId)
            .in("status", ["active", "muted"]),
          supabase
            .from("user_interests")
            .select("interest_id")
            .eq("user_id", currentUserId),
          supabase
            .from("organizations")
            .select(
              "id, name, username, description, logo_url, city, website_url, is_verified, status, owner_id",
            )
            .eq("owner_id", currentUserId)
            .eq("status", "active")
            .order("created_at", { ascending: false }),
          supabase
            .from("post_hides")
            .select("post_id")
            .eq("user_id", currentUserId),
          supabase
            .from("user_blocks")
            .select("blocker_id, blocked_id")
            .eq("blocker_id", currentUserId),
        ]);

        const { data: profile, error: profileError } = profileResult;

        if (profileError) throw profileError;

        if (!profile) {
          throw new Error("Your profile could not be found.");
        }

        const [avatarUrl, coverUrl] = await Promise.all([
          resolvePrivateUrl(STORAGE_BUCKET, getProfileImageValue(profile)),
          resolvePrivateUrl(
            STORAGE_BUCKET,
            pickString(profile, [
              "cover_image_url",
              "cover_url",
              "cover_photo_url",
            ]) || null,
          ),
        ]);

        if (followerResult.error) throw followerResult.error;
        if (followingResult.error) throw followingResult.error;
        if (postResult.error) throw postResult.error;
        if (roomMemberResult.error) throw roomMemberResult.error;
        if (organizationResult.error) throw organizationResult.error;
        if (hiddenPostsResult.error) throw hiddenPostsResult.error;
        if (blockResult.error) throw blockResult.error;
        const blockedIds = new Set<string>();
        (blockResult.data ?? []).forEach((row: any) => {
          const blockerId = String(row.blocker_id ?? "");
          const blockedId = String(row.blocked_id ?? "");
          if (blockerId === currentUserId && blockedId)
            blockedIds.add(blockedId);
          if (blockedId === currentUserId && blockerId)
            blockedIds.add(blockerId);
        });
        blockedUserIdsRef.current = blockedIds;

        const hiddenPostIds = new Set(
          (hiddenPostsResult.data ?? []).map((row: any) => String(row.post_id)),
        );
        const loadedPostRows = [
          ...((postResult.data ?? []) as ProfileRecord[]),
        ];
        if (
          requestedPostId &&
          !loadedPostRows.some((post) => String(post.id) === requestedPostId)
        ) {
          const { data: notificationPost, error: notificationPostError } =
            await supabase
              .from("posts")
              .select(
                "id, body, room_id, topic_id, visibility, created_at, updated_at",
              )
              .eq("id", requestedPostId)
              .eq("author_user_id", currentUserId)
              .maybeSingle();
          if (notificationPostError) throw notificationPostError;
          if (notificationPost)
            loadedPostRows.unshift(notificationPost as ProfileRecord);
        }
        const postRows = loadedPostRows.filter(
          (post) => !hiddenPostIds.has(String(post.id)),
        );
        const postIds = postRows.map((post) => String(post.id)).filter(Boolean);
        const postTopicIds = [
          ...new Set(
            postRows
              .map((post) => pickString(post, ["topic_id"]))
              .filter(Boolean),
          ),
        ];
        const postTopicsResult = postTopicIds.length
          ? await supabase
              .from("interests")
              .select("id, name")
              .in("id", postTopicIds)
          : { data: [], error: null };
        if (postTopicsResult.error) {
          console.warn(
            "[1Go Profile] Post topic labels unavailable:",
            postTopicsResult.error.message,
          );
        }
        const postTopicNameMap = new Map<string, string>(
          ((postTopicsResult.data ?? []) as ProfileRecord[]).map((row) => [
            String(row.id),
            pickString(row, ["name"]),
          ]),
        );

        const roomIds = (roomMemberResult.data ?? [])
          .map((row: any) => row.room_id)
          .filter(
            (value: unknown): value is string => typeof value === "string",
          );

        const interestIds = (userInterestResult.data ?? [])
          .map((row: any) => row.interest_id)
          .filter(
            (value: unknown): value is string => typeof value === "string",
          );

        const [
          postMediaResult,
          reactionsResult,
          myReactionsResult,
          commentsResult,
          sharesResult,
          roomsResult,
          interestsResult,
          savedPostsResult,
          viewCountsResult,
          postTagSummariesResult,
        ] = await Promise.all([
          postIds.length
            ? supabase
                .from("post_media")
                .select(
                  "id, post_id, media_url, media_type, sort_order, duration_ms",
                )
                .in("post_id", postIds)
                .order("sort_order", { ascending: true })
            : Promise.resolve({ data: [], error: null }),

          postIds.length
            ? (supabase as any).rpc("get_post_reaction_summaries_v2", {
                p_post_ids: postIds,
              })
            : Promise.resolve({ data: [], error: null }),

          postIds.length
            ? supabase
                .from("post_reactions")
                .select("post_id, reaction_type")
                .eq("user_id", currentUserId)
                .in("post_id", postIds)
            : Promise.resolve({ data: [], error: null }),

          postIds.length
            ? supabase.from("comments").select("post_id").in("post_id", postIds)
            : Promise.resolve({ data: [], error: null }),

          postIds.length
            ? supabase
                .from("post_shares")
                .select("post_id,user_id")
                .in("post_id", postIds)
            : Promise.resolve({ data: [], error: null }),

          roomIds.length
            ? supabase
                .from("rooms")
                .select(
                  "id, name, description, image_url, status, visibility, room_type, start_time, expires_at, current_participants, created_at",
                )
                .in("id", roomIds)
                .order("created_at", { ascending: false })
            : Promise.resolve({ data: [], error: null }),

          interestIds.length
            ? supabase.from("interests").select("*").in("id", interestIds)
            : Promise.resolve({ data: [], error: null }),
          postIds.length
            ? (supabase as any)
                .from("saved_posts")
                .select("post_id")
                .eq("user_id", currentUserId)
                .in("post_id", postIds)
            : Promise.resolve({ data: [], error: null }),
          postIds.length
            ? (supabase as any).rpc("get_post_view_counts", {
                p_post_ids: postIds,
              })
            : Promise.resolve({ data: [], error: null }),
          postIds.length
            ? (supabase as any).rpc("get_post_tag_summaries", {
                p_post_ids: postIds,
              })
            : Promise.resolve({ data: [], error: null }),
        ]);

        if (reactionsResult.error) throw reactionsResult.error;
        if (myReactionsResult.error) throw myReactionsResult.error;
        const mediaRows = postMediaResult.data ?? [];
        const reactionRows = reactionsResult.data ?? [];
        const myReactionRows = myReactionsResult.data ?? [];
        const commentRows = commentsResult.data ?? [];
        const savedPostIds = new Set(
          (savedPostsResult.data ?? []).map((row: any) => String(row.post_id)),
        );
        const viewCountMap = new Map<string, number>(
          (viewCountsResult.data ?? []).map((row: any) => [
            String(row.post_id),
            Number(row.view_count ?? 0),
          ]),
        );
        if (postTagSummariesResult.error)
          console.warn(
            "[1Go Profile] Post tags unavailable:",
            postTagSummariesResult.error.message,
          );
        const taggedPeopleMap = new Map<string, TaggedPostPerson[]>();
        (postTagSummariesResult.error
          ? []
          : (postTagSummariesResult.data ?? [])
        ).forEach((row: any) => {
          taggedPeopleMap.set(
            String(row.post_id),
            parseTaggedPeople(row.tagged_people),
          );
        });
        const reactionCountsMap = new Map<string, ReactionCounts>();
        const myReactionMap = new Map<string, ReactionType>();
        (reactionRows as any[]).forEach((summary) => {
          const postId = String(summary.post_id);
          reactionCountsMap.set(
            postId,
            parseReactionCounts(summary.reaction_counts),
          );
          const myType = asReactionType(summary.my_reaction);
          if (myType) myReactionMap.set(postId, myType);
        });
        (myReactionRows as any[]).forEach((reaction) => {
          const postId = String(reaction.post_id);
          if (myReactionMap.has(postId)) return;
          const type = asReactionType(reaction.reaction_type);
          if (type) myReactionMap.set(postId, type);
        });
        const shareRows = sharesResult.data ?? [];
        const memberRoomIds = new Set(
          (roomMemberResult.data ?? [])
            .filter(
              (membership: any) =>
                String(membership.status ?? "active") === "active" ||
                String(membership.status ?? "active") === "muted",
            )
            .map((membership: any) => String(membership.room_id)),
        );

        const mediaByPost = new Map<string, any[]>();
        (mediaRows as any[]).forEach((media) => {
          const postId = String(media.post_id);
          const existing = mediaByPost.get(postId) ?? [];
          existing.push(media);
          mediaByPost.set(postId, existing);
        });

        const posts: PostItem[] = await Promise.all(
          postRows.map(async (post) => {
            const postMediaItems = mediaByPost.get(String(post.id)) ?? [];
            const mediaItems = await Promise.all(
              postMediaItems.map(async (media, index) => ({
                id: String(media.id ?? `${post.id}-media-${index}`),
                url:
                  (await resolvePrivateUrl(
                    STORAGE_BUCKET,
                    media.media_url ? String(media.media_url) : null,
                  )) ?? "",
                path: media.media_url ? String(media.media_url) : null,
                mediaType: media.media_type ? String(media.media_type) : null,
                sortOrder: Number(media.sort_order ?? index),
                durationMs:
                  media.duration_ms == null ? null : Number(media.duration_ms),
              })),
            );
            // Keep media rows with a storage path even when URL resolution fails.
            // The UI can show a waiting state and resolve a fresh signed URL after reconnect.
            const usableMedia = mediaItems.filter((item) =>
              Boolean(item.url || item.path),
            );
            const primaryMedia = usableMedia[0] ?? null;
            const roomId = pickString(post, ["room_id"]) || null;

            return {
              id: String(post.id),
              body: pickString(post, ["body", "content", "text"]),
              roomId,
              isRoomMember: roomId ? memberRoomIds.has(roomId) : false,
              topicId: pickString(post, ["topic_id"]) || null,
              topicLabel:
                postTopicNameMap.get(pickString(post, ["topic_id"])) || null,
              visibility:
                pickString(post, ["visibility"], "public") || "public",
              createdAt:
                pickString(post, ["created_at"]) || new Date().toISOString(),
              updatedAt: pickString(post, ["updated_at"]) || null,
              mediaUrl: primaryMedia?.url ?? null,
              mediaPath: primaryMedia?.path ?? null,
              mediaType: primaryMedia?.mediaType ?? null,
              mediaItems: usableMedia,
              taggedPeople: taggedPeopleMap.get(String(post.id)) ?? [],
              isReshared: (shareRows as any[]).some(
                (share) =>
                  String(share.post_id) === String(post.id) &&
                  String(share.user_id) ===
                    String(post.author_user_id ?? currentUserId),
              ),
              likes: totalReactionCount(
                reactionCountsMap.get(String(post.id)) ?? emptyReactionCounts(),
              ),
              reactionCounts:
                reactionCountsMap.get(String(post.id)) ?? emptyReactionCounts(),
              myReaction: myReactionMap.get(String(post.id)) ?? null,
              comments: (commentRows as any[]).filter(
                (comment) => comment.post_id === post.id,
              ).length,
              shares: (shareRows as any[]).filter(
                (share) =>
                  String(share.post_id) === String(post.id) &&
                  String(share.user_id) !==
                    String(post.author_user_id ?? currentUserId),
              ).length,
              viewCount: viewCountMap.get(String(post.id)) ?? 0,
              savedByMe: savedPostIds.has(String(post.id)),
              likedByMe: myReactionMap.has(String(post.id)),
            };
          }),
        );

        const postAttachedRoomIds = [
          ...new Set(
            postRows
              .map((post) => pickString(post, ["room_id"]))
              .filter(Boolean),
          ),
        ];
        const [postAttachedRooms, embeddedOriginalPosts] = await Promise.all([
          loadProfileAttachedRooms(postAttachedRoomIds, currentUserId),
          loadProfileOriginalPostSnapshots(postIds, currentUserId),
        ]);
        const hydratedPosts: PostItem[] = posts.map((post) => {
          const originalPost = embeddedOriginalPosts.get(post.id) ?? null;
          return {
            ...post,
            attachedRoom: post.roomId
              ? (postAttachedRooms.get(post.roomId) ?? null)
              : null,
            originalPost,
            isReshared: Boolean(post.isReshared || originalPost),
          };
        });

        const roomRows = (roomsResult.data ?? []) as ProfileRecord[];
        const eligibleRoomIds = roomRows
          .filter(isEligibleForLiveRoom)
          .map((room) => String(room.id ?? ""))
          .filter(Boolean);

        // Use the same participant-count source as Discover. The joined-room
        // rows remain the source of the profile list; this RPC only enriches
        // their counts and never changes the list or its ordering.
        const [discoverParticipantCounts, strictLiveRoomIds] =
          await Promise.all([
            getDiscoverRoomParticipantCounts(),
            getStrictLiveRoomIds(eligibleRoomIds),
          ]);

        const rooms: RoomItem[] = (
          await Promise.all(
            roomRows.map(async (room) => {
              const roomId = String(room.id);
              const canonicalParticipantCount = pickNumber(
                room,
                ["current_participants", "participants"],
                Number.NaN,
              );
              const participantCount = discoverParticipantCounts.has(roomId)
                ? discoverParticipantCounts.get(roomId)!
                : Number.isFinite(canonicalParticipantCount)
                  ? canonicalParticipantCount
                  : 0;

              return {
                id: roomId,
                name:
                  pickString(room, ["name", "title", "room_name"]) || "Room",
                description:
                  pickString(room, [
                    "description",
                    "room_description",
                    "summary",
                  ]) || null,
                imageUrl: await resolvePrivateUrl(
                  ROOM_BUCKET,
                  getRoomImage(room) || null,
                ),
                status: roomStatus(room, strictLiveRoomIds),
                people: participantCount,
                isMember: memberRoomIds.has(roomId),
              };
            }),
          )
        ).filter((room) => Boolean(room.id));

        const interestNames = ((interestsResult.data ?? []) as ProfileRecord[])
          .map(getInterestName)
          .filter((value): value is string => Boolean(value));

        const organizations: OrganizationItem[] = await Promise.all(
          ((organizationResult.data ?? []) as ProfileRecord[]).map(
            async (organization) => ({
              id: String(organization.id),
              name: pickString(organization, ["name"]) || "Organization",
              username: pickString(organization, ["username"]) || null,
              description: pickString(organization, ["description"]) || null,
              logoUrl: await resolvePrivateUrl(
                STORAGE_BUCKET,
                pickString(organization, ["logo_url"]) || null,
              ),
              city: pickString(organization, ["city"]) || null,
              websiteUrl: pickString(organization, ["website_url"]) || null,
              verified: pickBoolean(organization, ["is_verified"]),
            }),
          ),
        );

        const nextData: ProfileViewData = {
          profile,
          avatarUrl,
          coverUrl,
          followers: followerResult.count ?? 0,
          following: followingResult.count ?? 0,
          postsCount: postResult.count ?? postRows.length,
          posts: hydratedPosts,
          rooms,
          organizations,
          interests: [...new Set(interestNames)],
        };

        profileCache.set(currentUserId, {
          data: nextData,
          cachedAt: Date.now(),
        });
        setData(nextData);

        if (!isExpoGoRuntime()) {
          try {
            const offlineSnapshot = await buildOfflineProfileSnapshot(
              currentUserId,
              nextData,
            );
            await cacheRecord(
              currentUserId,
              PROFILE_OFFLINE_NAMESPACE,
              PROFILE_OFFLINE_RECORD_ID,
              offlineSnapshot,
              { serverUpdatedAt: pickString(profile, ["updated_at"]) || null },
            );
          } catch (cacheError) {
            console.warn(
              "[1Go Offline] Profile cache write skipped:",
              cacheError,
            );
          }
        }
      } catch (error) {
        console.error("[1Go Profile] Failed to load profile:", error);

        // Do not interrupt the cached profile with an alert when the refresh
        // failed. The last locally saved profile remains visible.
        if (!hasCachedProfile) {
          Alert.alert(
            "Unable to load profile",
            error instanceof Error
              ? error.message
              : "We couldn't load your profile right now.",
          );
        }
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [currentUserId, requestedPostId],
  );

  useEffect(() => {
    if (
      !currentUserId ||
      isExpoGoRuntime() ||
      notificationCommentId ||
      requestedPostId
    ) {
      return undefined;
    }
    let cancelled = false;
    void getFeedPosition(currentUserId, `profile:${activeTab}`)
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
            scrollViewRef.current?.scrollTo({ y: offset, animated: false });
            scrollOffsetRef.current = offset;
            pendingProfileRestoreOffsetRef.current = null;
          });
        });
      })
      .catch((error) => {
        console.warn("[1Go Offline] Profile position restore skipped:", error);
      });
    return () => {
      cancelled = true;
    };
  }, [
    activeTab,
    currentUserId,
    notificationCommentId,
    requestedPostId,
    Boolean(data),
  ]);

  useEffect(() => {
    return () => {
      if (profilePositionSaveTimerRef.current) {
        clearTimeout(profilePositionSaveTimerRef.current);
        profilePositionSaveTimerRef.current = null;
      }
      if (currentUserId && !isExpoGoRuntime()) {
        void saveFeedPosition(currentUserId, `profile:${activeTab}`, {
          itemId: null,
          offsetY: Math.max(0, scrollOffsetRef.current),
        }).catch((error) => {
          console.warn("[1Go Offline] Profile position save skipped:", error);
        });
      }
    };
  }, [activeTab, currentUserId]);

  useFocusEffect(
    useCallback(() => {
      void loadProfile(false);
      return undefined;
    }, [loadProfile]),
  );

  // Keep the currently displayed profile/posts mounted while offline. When the
  // connection returns, refresh signed media URLs and retry only failed media.
  useEffect(() => {
    let active = true;
    const reconcileNetwork = (online: boolean) => {
      const previous = networkOnlineRef.current;
      networkOnlineRef.current = online;
      setIsOnline(online);
      if (previous === null) {
        if (!online) showConnectivityNotice(false);
        return;
      }
      if (previous === online) return;
      showConnectivityNotice(online);
      if (online) {
        setMediaRetryVersion((value) => value + 1);
        if (screenFocusedRef.current) void loadProfile(false);
      }
    };

    void getOfflineNetworkState()
      .then((network) => {
        if (active) reconcileNetwork(Boolean(network.isOnline));
      })
      .catch(() => {
        // The live subscription remains available if the initial status read fails.
      });

    const unsubscribeNetwork = subscribeToOfflineNetwork((network) => {
      if (active) reconcileNetwork(Boolean(network.isOnline));
    });
    const appStateSubscription = AppState.addEventListener(
      "change",
      (state) => {
        if (state !== "active" || !screenFocusedRef.current) return;
        void getOfflineNetworkState()
          .then((network) => {
            if (!active) return;
            const wasOnline = networkOnlineRef.current;
            reconcileNetwork(Boolean(network.isOnline));
            if (network.isOnline && wasOnline !== false) {
              setMediaRetryVersion((value) => value + 1);
              void loadProfile(false);
            }
          })
          .catch((error) => {
            console.warn(
              "[1Go Offline] Profile foreground network check skipped:",
              error,
            );
          });
      },
    );

    return () => {
      active = false;
      unsubscribeNetwork();
      appStateSubscription.remove();
    };
  }, [loadProfile, showConnectivityNotice]);

  const openEditor = useCallback(() => {
    if (!data) return;

    const profile = data.profile;

    setEditName(pickString(profile, ["display_name", "full_name", "name"]));
    setEditUsername(pickString(profile, ["username"]));
    setEditBio(pickString(profile, ["bio"]));
    setEditQuote(pickString(profile, ["quote"]));
    setEditDob(dateForInput(pickString(profile, ["date_of_birth"])));
    setEditLanguage(pickString(profile, ["language", "preferred_language"]));

    const current = pickString(profile, ["username"]).toLowerCase();
    setUsernameAvailable(current ? true : null);
    setCheckingUsername(false);

    setEditVisible(true);
  }, [data]);

  useEffect(() => {
    if (!editVisible || !currentUserId) return;

    const normalized = editUsername.trim().toLowerCase().replace(/^@+/, "");

    const currentUsername = pickString(data?.profile, [
      "username",
    ]).toLowerCase();

    if (!/^[a-z0-9_]{3,30}$/.test(normalized)) {
      setUsernameAvailable(null);
      setCheckingUsername(false);
      return;
    }

    if (normalized === currentUsername) {
      setUsernameAvailable(true);
      setCheckingUsername(false);
      return;
    }

    setCheckingUsername(true);

    const timeout = setTimeout(async () => {
      try {
        const { data: matchRows, error } = await supabase
          .from("profiles")
          .select("id")
          .eq("username", normalized)
          .neq("id", currentUserId)
          .limit(1);

        if (error) throw error;

        setUsernameAvailable(!matchRows?.length);
      } catch (error) {
        console.error("[1Go Profile] Username check failed:", error);
        setUsernameAvailable(null);
      } finally {
        setCheckingUsername(false);
      }
    }, 350);

    return () => clearTimeout(timeout);
  }, [currentUserId, data?.profile, editUsername, editVisible]);

  const loadPeopleList = useCallback(
    async (kind: "followers" | "following", offset = 0, replace = true) => {
      if (!currentUserId || peopleRequestInProgressRef.current) return;

      peopleRequestInProgressRef.current = true;
      if (replace) setPeopleLoading(true);
      else setPeopleLoadingMore(true);

      try {
        const followColumn =
          kind === "followers" ? "followed_user_id" : "follower_id";
        const personColumn =
          kind === "followers" ? "follower_id" : "followed_user_id";

        const { data: followRows, error: followError } = await supabase
          .from("user_follows")
          .select("follower_id, followed_user_id, created_at")
          .eq(followColumn, currentUserId)
          .order("created_at", { ascending: false })
          .range(offset, offset + PEOPLE_PAGE_SIZE - 1);

        if (followError) throw followError;

        const ids = (followRows ?? [])
          .map((row: any) => row[personColumn])
          .filter(
            (value: unknown): value is string =>
              typeof value === "string" &&
              !blockedUserIdsRef.current.has(value),
          );

        let result: PeopleListItem[] = [];
        if (ids.length) {
          const { data: profileRows, error: profileError } = await supabase
            .from("profiles")
            .select("id, display_name, username, profile_photo_url")
            .in("id", ids);

          if (profileError) throw profileError;

          const profileMap = new Map<string, ProfileRecord>(
            (profileRows ?? []).map((row: any) => [String(row.id), row]),
          );

          const resolved = await Promise.all(
            ids.map(async (id) => {
              const row = profileMap.get(id);
              if (!row) return null;
              return {
                id,
                name:
                  pickString(row, ["display_name", "username"]) || "1Go User",
                username:
                  pickString(row, ["username"]).replace(/^@+/, "") || null,
                avatarUrl: await resolvePrivateUrl(
                  STORAGE_BUCKET,
                  getProfileImageValue(row) || null,
                ),
              } satisfies PeopleListItem;
            }),
          );
          result = resolved.filter((item): item is PeopleListItem =>
            Boolean(item),
          );
        }

        setPeopleList((current) => {
          if (replace) return result;
          const seen = new Set(current.map((person) => person.id));
          return [
            ...current,
            ...result.filter((person) => !seen.has(person.id)),
          ];
        });

        const received = followRows?.length ?? 0;
        setPeopleHasMore(received === PEOPLE_PAGE_SIZE);
        setPeopleNextOffset(offset + received);
      } catch (error) {
        console.error(`[1Go Profile] Failed to load ${kind}:`, error);
        Alert.alert(
          `Unable to load ${kind}`,
          error instanceof Error ? error.message : "Please try again.",
        );
      } finally {
        peopleRequestInProgressRef.current = false;
        if (replace) setPeopleLoading(false);
        else setPeopleLoadingMore(false);
      }
    },
    [currentUserId],
  );

  const loadMorePeople = useCallback(() => {
    if (!peopleModal || !peopleHasMore || peopleRequestInProgressRef.current) {
      return;
    }
    void loadPeopleList(peopleModal, peopleNextOffset, false);
  }, [loadPeopleList, peopleHasMore, peopleModal, peopleNextOffset]);

  const saveProfile = async () => {
    if (!currentUserId || !data || saving) return;

    const name = editName.trim();
    const normalizedUsername = editUsername
      .trim()
      .toLowerCase()
      .replace(/^@+/, "");

    if (!name) {
      Alert.alert("Name required", "Please enter your display name.");
      return;
    }

    if (!/^[a-z0-9_]{3,30}$/.test(normalizedUsername)) {
      Alert.alert("Username", "Use 3–30 letters, numbers, or underscores.");
      return;
    }

    if (usernameAvailable === false || checkingUsername) {
      Alert.alert(
        "Username unavailable",
        "Please choose an available username before saving.",
      );
      return;
    }

    setSaving(true);

    try {
      const update: Record<string, string | null> = {
        display_name: name,
        username: normalizedUsername,
        bio: editBio.trim() || null,
        date_of_birth: editDob || null,
        language: editLanguage.trim() || null,
      };

      if (Object.prototype.hasOwnProperty.call(data.profile, "quote")) {
        update.quote = editQuote.trim() || null;
      }

      if (Object.prototype.hasOwnProperty.call(data.profile, "city")) {
        // City remains editable.
        update.city = pickString(data.profile, ["city"]) || null;
      }

      // Country deliberately omitted: it is read-only here.

      const { data: savedProfile, error } = await supabase
        .from("profiles")
        .update(update)
        .eq("id", currentUserId)
        .select("*")
        .single();

      if (error) {
        if (error.code === "23505") {
          Alert.alert(
            "Username unavailable",
            "That username is already in use.",
          );
          return;
        }

        throw error;
      }

      setData((current) =>
        current
          ? {
              ...current,
              profile: savedProfile,
            }
          : current,
      );

      setEditVisible(false);
      await loadProfile(false);
    } catch (error) {
      console.error("[1Go Profile] Failed to save profile:", error);

      Alert.alert(
        "Unable to save profile",
        error instanceof Error ? error.message : "Please try again.",
      );
    } finally {
      setSaving(false);
    }
  };

  const uploadProfileImage = async (kind: "avatar" | "cover") => {
    if (!currentUserId) return;

    if (kind === "avatar" && uploadingPhoto) {
      return;
    }

    if (kind === "cover" && uploadingCover) {
      return;
    }

    const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();

    if (!permission.granted) {
      Alert.alert(
        "Photo access",
        "Allow photo access to choose a profile image.",
      );
      return;
    }

    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ["images"],
      allowsEditing: true,
      aspect: kind === "avatar" ? [1, 1] : [16, 7],
      quality: 0.9,
    });

    if (result.canceled || !result.assets?.[0]) {
      return;
    }

    if (kind === "avatar") {
      setUploadingPhoto(true);
    } else {
      setUploadingCover(true);
    }

    try {
      const asset = result.assets[0];
      const file = new File(asset.uri);
      const arrayBuffer = await file.arrayBuffer();

      if (arrayBuffer.byteLength < 1000) {
        throw new Error("The selected image could not be read correctly.");
      }

      const folder = kind === "avatar" ? "avatars" : "covers";

      const extension = getStorageExtension(asset.mimeType);

      const storagePath = `${folder}/${currentUserId}/${Date.now()}.${extension}`;

      const { error: uploadError } = await supabase.storage
        .from(STORAGE_BUCKET)
        .upload(storagePath, arrayBuffer, {
          contentType: asset.mimeType || "image/jpeg",
          cacheControl: "3600",
          upsert: false,
        });

      if (uploadError) throw uploadError;

      const column =
        kind === "avatar" ? "profile_photo_url" : "cover_image_url";

      if (
        kind === "cover" &&
        !Object.prototype.hasOwnProperty.call(
          data?.profile ?? {},
          "cover_image_url",
        )
      ) {
        throw new Error(
          "The profile database does not have cover_image_url yet. Run the small Profile additions SQL first.",
        );
      }

      const { error: updateError } = await supabase
        .from("profiles")
        .update({
          [column]: storagePath,
        })
        .eq("id", currentUserId);

      if (updateError) throw updateError;

      await loadProfile(false);
    } catch (error) {
      console.error(`[1Go Profile] Failed to upload ${kind}:`, error);

      Alert.alert(
        "Image not saved",
        error instanceof Error ? error.message : "Please try again.",
      );
    } finally {
      if (kind === "avatar") {
        setUploadingPhoto(false);
      } else {
        setUploadingCover(false);
      }
    }
  };

  const openPeopleList = (kind: "followers" | "following") => {
    setPeopleModal(kind);
    setPeopleList([]);
    setPeopleHasMore(false);
    setPeopleNextOffset(0);
    void loadPeopleList(kind, 0, true);
  };

  const toggleLanguage = (language: string) => {
    setEditLanguage((current) => {
      const currentValues = languageValues(current);

      const existingIndex = currentValues.findIndex(
        (item) => item.toLowerCase() === language.toLowerCase(),
      );

      if (existingIndex >= 0) {
        currentValues.splice(existingIndex, 1);
      } else {
        currentValues.push(language);
      }

      return currentValues.join(", ");
    });
  };

  const selectedDate = useMemo(() => {
    if (!editDob) {
      return new Date(2000, 0, 1);
    }

    const date = new Date(`${editDob}T00:00:00`);

    return Number.isNaN(date.getTime()) ? new Date(2000, 0, 1) : date;
  }, [editDob]);

  const updatePost = useCallback(
    (postId: string, updater: (post: PostItem) => PostItem) => {
      setData((current) => {
        if (!current) return current;

        const next = {
          ...current,
          posts: current.posts.map((post) =>
            post.id === postId ? updater(post) : post,
          ),
        };

        if (currentUserId) {
          profileCache.set(currentUserId, {
            data: next,
            cachedAt: Date.now(),
          });
        }

        return next;
      });
    },
    [currentUserId],
  );

  const checkVisiblePosts = useCallback(() => {
    if (activeTab !== "Posts" || !screenFocusedRef.current) {
      viewTimersRef.current.forEach((timer) => clearTimeout(timer));
      viewTimersRef.current.clear();
      setActiveVideoPostId(null);
      return;
    }

    const viewportHeight = scrollViewportHeightRef.current;
    const scrollOffset = scrollOffsetRef.current;
    if (!viewportHeight) return;

    let mostVisiblePostId: string | null = null;
    let greatestVisibleRatio = 0.5;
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
      if (visibleRatio > greatestVisibleRatio) {
        greatestVisibleRatio = visibleRatio;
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
          !screenFocusedRef.current ||
          activeTab !== "Posts"
        )
          return;

        viewedInSessionRef.current.add(postId);
        const { data: recordedCount, error } = await (supabase as any).rpc(
          "record_post_view",
          { p_post_id: postId },
        );
        if (error) {
          viewedInSessionRef.current.delete(postId);
          console.warn(
            "[1Go Profile] Post view could not be recorded:",
            error.message,
          );
          return;
        }
        updatePost(postId, (current) => ({
          ...current,
          viewCount: Number(recordedCount ?? 0),
        }));
      }, 250);
      viewTimersRef.current.set(postId, timer);
    });
    setActiveVideoPostId((current) =>
      current === mostVisiblePostId ? current : mostVisiblePostId,
    );
  }, [activeTab, updatePost]);

  const recordPostLayout = useCallback(
    (postId: string, y: number, height: number) => {
      postLayoutsRef.current.set(postId, { y, height });
      if (requestedPostId && postId === requestedPostId) {
        setRoutePostLayoutVersion((current) => current + 1);
      }
      checkVisiblePosts();
    },
    [checkVisiblePosts, requestedPostId],
  );

  useEffect(() => {
    if (activeTab === "Posts") {
      const frame = requestAnimationFrame(() => checkVisiblePosts());
      return () => cancelAnimationFrame(frame);
    }
    viewTimersRef.current.forEach((timer) => clearTimeout(timer));
    viewTimersRef.current.clear();
    return undefined;
  }, [activeTab, checkVisiblePosts]);

  useFocusEffect(
    useCallback(() => {
      screenFocusedRef.current = true;
      const frame = requestAnimationFrame(() => checkVisiblePosts());
      return () => {
        screenFocusedRef.current = false;
        cancelAnimationFrame(frame);
        viewTimersRef.current.forEach((timer) => clearTimeout(timer));
        viewTimersRef.current.clear();
      };
    }, [checkVisiblePosts]),
  );

  useEffect(
    () => () => {
      viewTimersRef.current.forEach((timer) => clearTimeout(timer));
      viewTimersRef.current.clear();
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
        console.error("[1Go Profile] Reaction update failed:", error);
        Alert.alert(
          "Could not update reaction",
          error instanceof Error ? error.message : "Please try again.",
        );
      }
    },
    [currentUserId, updatePost],
  );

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
        Alert.alert(
          "Could not save post",
          error instanceof Error ? error.message : "Please try again.",
        );
      }
    },
    [currentUserId, updatePost],
  );

  const loadProfileLikesPage = useCallback(
    async (postId: string, offset: number, reset = false) => {
      if (!currentUserId || profileLikesLoadingRef.current) return;
      profileLikesLoadingRef.current = true;
      setProfileLikesLoading(true);
      try {
        const { data: rows, error } = await (supabase as any).rpc(
          "get_post_likers",
          { p_post_id: postId, p_offset: offset, p_limit: 25 },
        );
        if (error) throw error;
        const visibleRows = (rows ?? []).filter(
          (row: any) => !blockedUserIdsRef.current.has(String(row.user_id)),
        );
        const prepared = await Promise.all(
          visibleRows.map(async (row: any) => ({
            id: String(row.user_id),
            name: pickString(row, ["display_name", "username"], "1Go User"),
            username: pickString(row, ["username"]).replace(/^@+/, "") || null,
            avatarUrl: await resolvePrivateUrl(
              STORAGE_BUCKET,
              pickString(row, ["profile_photo_url"]) || null,
            ),
          })),
        );
        setProfileLikePeople((current) => {
          const base = reset ? [] : current;
          const existing = new Set(base.map((person) => person.id));
          return [
            ...base,
            ...prepared.filter((person) => !existing.has(person.id)),
          ];
        });
        setProfileLikesOffset(offset + (rows?.length ?? 0));
        setProfileLikesHasMore((rows?.length ?? 0) === 25);
      } catch (error) {
        Alert.alert(
          "Could not load likes",
          error instanceof Error ? error.message : "Please try again.",
        );
      } finally {
        profileLikesLoadingRef.current = false;
        setProfileLikesLoading(false);
      }
    },
    [currentUserId],
  );

  const openProfileLikes = useCallback((post: PostItem) => {
    setReactionTarget({ kind: "post", id: post.id });
  }, []);

  const openCommentAuthorProfile = useCallback(
    (userId: string) => {
      if (
        !userId ||
        userId === currentUserId ||
        blockedUserIdsRef.current.has(userId)
      )
        return;
      router.push({
        pathname: "/(app)/profile/[id]",
        params: { id: userId },
      } as any);
    },
    [currentUserId],
  );

  const isCommentLikerBlocked = useCallback(
    (userId: string) => blockedUserIdsRef.current.has(userId),
    [],
  );

  const openProfileHashtag = useCallback((tag: string) => {
    const normalized = tag.trim().replace(/^#/, "");
    if (!normalized) return;
    router.push({
      pathname: "/(app)/discover",
      params: { hashtag: normalized },
    } as any);
  }, []);

  const downloadProfileMedia = useCallback(
    async (uri: string, mediaType: string | null, path: string | null) => {
      try {
        const MediaLibrary = await import("expo-media-library/legacy");
        const permission = await MediaLibrary.requestPermissionsAsync(true, [
          "photo",
        ]);
        if (!permission.granted) {
          Alert.alert(
            "Photo access needed",
            "Allow 1Go to save this media to your phone's gallery.",
          );
          return;
        }
        const isVideo = Boolean(mediaType?.toLowerCase().includes("video"));
        const pathExtension = String(path ?? "")
          .split("?")[0]
          .split(".")
          .pop()
          ?.toLowerCase();
        const extension =
          pathExtension && pathExtension.length <= 5
            ? pathExtension
            : isVideo
              ? "mp4"
              : mediaFileExtension(mediaType || "image/jpeg", "image");
        const destination = new File(
          Paths.cache,
          `1go-profile-${Date.now()}.${extension}`,
        );
        const downloaded = await File.downloadFileAsync(uri, destination);
        await MediaLibrary.createAssetAsync(downloaded.uri);
        Alert.alert("Saved", "The media has been saved to your photo gallery.");
      } catch (error) {
        console.error("[1Go Profile] Media download failed:", error);
        Alert.alert(
          "Could not save media",
          error instanceof Error ? error.message : "Please try again.",
        );
      }
    },
    [],
  );

  const shareProfileMedia = useCallback(
    async (uri: string, mediaType: string | null, path: string | null) => {
      try {
        const sourceUri = path
          ? (await resolvePrivateUrl(STORAGE_BUCKET, path)) || uri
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
        Alert.alert(
          "Could not share media",
          error instanceof Error ? error.message : "Please try again.",
        );
      }
    },
    [],
  );

  const hidePost = useCallback(
    async (post: PostItem) => {
      if (!currentUserId) return;
      const { error } = await supabase
        .from("post_hides")
        .insert({ post_id: post.id, user_id: currentUserId });
      if (error) {
        Alert.alert("Could not hide post", error.message);
        return;
      }
      setData((current) => {
        if (!current) return current;
        const next = {
          ...current,
          posts: current.posts.filter((item) => item.id !== post.id),
          postsCount: Math.max(0, current.postsCount - 1),
        };
        profileCache.set(currentUserId, { data: next, cachedAt: Date.now() });
        return next;
      });
    },
    [currentUserId],
  );

  const deletePost = useCallback(
    async (post: PostItem) => {
      if (!currentUserId) return;
      try {
        const { error } = await supabase
          .from("posts")
          .delete()
          .eq("id", post.id)
          .eq("author_user_id", currentUserId);
        if (error) throw error;
        setData((current) => {
          if (!current) return current;
          const next = {
            ...current,
            posts: current.posts.filter((item) => item.id !== post.id),
            postsCount: Math.max(0, current.postsCount - 1),
          };
          profileCache.set(currentUserId, { data: next, cachedAt: Date.now() });
          return next;
        });
      } catch (error) {
        Alert.alert(
          "Could not delete post",
          error instanceof Error ? error.message : "Please try again.",
        );
      }
    },
    [currentUserId],
  );

  const postOptions = useCallback((post: PostItem) => {
    setActionSheet({ kind: "post-options", post });
  }, []);

  const openPostCollection = useCallback(
    async (kind: "saved" | "hidden") => {
      if (!currentUserId) return;
      setCollectionModal(kind);
      setCollectionLoading(true);
      setCollectionRows([]);

      let networkOnline = false;
      try {
        networkOnline = (await getOfflineNetworkState()).isOnline;
      } catch {
        networkOnline = false;
      }

      if (!networkOnline) {
        if (!isExpoGoRuntime()) {
          try {
            const cached = await getCachedRecord<ProfileCollectionItem[]>(
              currentUserId,
              "profile_collections",
              kind,
            );
            setCollectionRows(Array.isArray(cached?.data) ? cached.data : []);
          } catch (cacheError) {
            console.warn(
              `[1Go Offline] ${kind} collection restore skipped:`,
              cacheError,
            );
          }
        }
        setCollectionLoading(false);
        return;
      }

      try {
        const relationTable = kind === "saved" ? "saved_posts" : "post_hides";
        const { data: relationRows, error: relationError } = await (
          supabase as any
        )
          .from(relationTable)
          .select("post_id")
          .eq("user_id", currentUserId);
        if (relationError) throw relationError;
        const ids: string[] = [
          ...new Set<string>(
            (relationRows ?? [])
              .map((row: any) => String(row.post_id ?? ""))
              .filter((id: string) => Boolean(id)),
          ),
        ];
        if (!ids.length) {
          setCollectionRows([]);
          if (!isExpoGoRuntime()) {
            await cacheRecord(currentUserId, "profile_collections", kind, [], {
              syncState: "synced",
            }).catch(() => undefined);
          }
          return;
        }

        const { data: postRows, error: postError } = await supabase
          .from("posts")
          .select("id, body, author_user_id, created_at")
          .in("id", ids);
        if (postError) throw postError;
        const rows = (postRows ?? []) as ProfileRecord[];
        const authorIds = [
          ...new Set(
            rows
              .map((row) => pickString(row, ["author_user_id"]))
              .filter(Boolean),
          ),
        ];
        const postIds = rows
          .map((row) => pickString(row, ["id"]))
          .filter(Boolean);
        const [authorsResult, mediaResult] = await Promise.all([
          authorIds.length
            ? supabase
                .from("profiles")
                .select("id, display_name, username, profile_photo_url")
                .in("id", authorIds)
            : Promise.resolve({ data: [], error: null }),
          postIds.length
            ? supabase
                .from("post_media")
                .select("id, post_id, media_url, media_type, sort_order")
                .in("post_id", postIds)
                .order("sort_order", { ascending: true })
            : Promise.resolve({ data: [], error: null }),
        ]);
        if (authorsResult.error) throw authorsResult.error;
        if (mediaResult.error) throw mediaResult.error;
        const authorMap = new Map<string, ProfileRecord>(
          ((authorsResult.data ?? []) as ProfileRecord[]).map((row) => [
            String(row.id),
            row,
          ]),
        );
        const firstMediaByPost = new Map<string, ProfileRecord>();
        ((mediaResult.data ?? []) as ProfileRecord[]).forEach((media) => {
          const postId = pickString(media, ["post_id"]);
          if (!firstMediaByPost.has(postId))
            firstMediaByPost.set(postId, media);
        });
        const prepared = await Promise.all(
          rows.map(async (row) => {
            const id = pickString(row, ["id"]);
            const author = authorMap.get(pickString(row, ["author_user_id"]));
            const media = firstMediaByPost.get(id);
            return {
              id,
              body: pickString(row, ["body"]),
              createdAt: pickString(row, ["created_at"]),
              authorName: getProfileDisplayName(author ?? null),
              username:
                pickString(author, ["username"]).replace(/^@+/, "") || null,
              avatarUrl: await resolvePrivateUrl(
                STORAGE_BUCKET,
                getProfileImageValue(author) || null,
              ),
              mediaUrl: media
                ? await resolvePrivateUrl(
                    STORAGE_BUCKET,
                    pickString(media, ["media_url"]) || null,
                  )
                : null,
              mediaType: pickString(media, ["media_type"]) || null,
            } satisfies ProfileCollectionItem;
          }),
        );
        const preparedById = new Map<string, ProfileCollectionItem>(
          prepared.map((row) => [row.id, row] as const),
        );
        const orderedRows = ids
          .map((id) => preparedById.get(id))
          .filter((row): row is ProfileCollectionItem => Boolean(row));
        setCollectionRows(orderedRows);

        if (!isExpoGoRuntime()) {
          const offlineRows = await Promise.all(
            orderedRows.slice(0, 60).map(async (row) => {
              let avatarUrl: string | null = null;
              let mediaUrl: string | null = null;
              if (row.avatarUrl) {
                try {
                  const stored = await persistMediaForOffline(currentUserId, {
                    mediaKey: profileOfflineMediaKey(
                      "collection-avatar",
                      row.username || row.authorName,
                    ),
                    uri: row.avatarUrl,
                    mimeType: "image/jpeg",
                    pinned: false,
                  });
                  avatarUrl = stored.localUri;
                } catch {
                  avatarUrl = null;
                }
              }
              if (row.mediaUrl) {
                try {
                  const stored = await persistMediaForOffline(currentUserId, {
                    mediaKey: profileOfflineMediaKey(
                      "collection-media",
                      row.id,
                    ),
                    uri: row.mediaUrl,
                    mimeType: String(row.mediaType ?? "")
                      .toLowerCase()
                      .includes("video")
                      ? "video/mp4"
                      : "image/jpeg",
                    pinned: false,
                  });
                  mediaUrl = stored.localUri;
                } catch {
                  mediaUrl = null;
                }
              }
              return { ...row, avatarUrl, mediaUrl };
            }),
          );
          await cacheRecord(
            currentUserId,
            "profile_collections",
            kind,
            offlineRows,
            { syncState: "synced" },
          ).catch((cacheError) =>
            console.warn(
              `[1Go Offline] ${kind} collection cache write skipped:`,
              cacheError,
            ),
          );
        }
      } catch (error) {
        console.error(
          `[1Go Profile] ${kind} posts could not be loaded:`,
          error,
        );
        if (!isOfflineCommentNetworkError(error)) {
          Alert.alert(
            kind === "saved"
              ? "Could not load saved posts"
              : "Could not load hidden posts",
            error instanceof Error ? error.message : "Please try again.",
          );
        } else if (!isExpoGoRuntime()) {
          const cached = await getCachedRecord<ProfileCollectionItem[]>(
            currentUserId,
            "profile_collections",
            kind,
          ).catch(() => null);
          setCollectionRows(Array.isArray(cached?.data) ? cached.data : []);
        }
      } finally {
        setCollectionLoading(false);
      }
    },
    [currentUserId],
  );

  const removePostFromCollection = useCallback(
    async (kind: "saved" | "hidden", postId: string): Promise<boolean> => {
      if (!currentUserId) return false;
      const relationTable = kind === "saved" ? "saved_posts" : "post_hides";
      const { error } = await (supabase as any)
        .from(relationTable)
        .delete()
        .eq("user_id", currentUserId)
        .eq("post_id", postId);
      if (error) {
        Alert.alert(
          kind === "saved"
            ? "Could not remove saved post"
            : "Could not unhide post",
          error.message,
        );
        return false;
      }
      setCollectionRows((current) => {
        const next = current.filter((row) => row.id !== postId);
        if (!isExpoGoRuntime()) {
          void cacheRecord(currentUserId, "profile_collections", kind, next, {
            syncState: "synced",
          }).catch((cacheError) =>
            console.warn(
              "[1Go Offline] Profile collection cache update skipped:",
              cacheError,
            ),
          );
        }
        return next;
      });
      if (kind === "hidden") void loadProfile(false);
      if (kind === "saved") {
        updatePost(postId, (post) => ({ ...post, savedByMe: false }));
      }
      return true;
    },
    [currentUserId, loadProfile, updatePost],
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
            "[1Go Offline] Profile comment cache restore skipped:",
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
        const visibleCachedComments = cachedComments.filter(
          (comment) => !blockedUserIdsRef.current.has(comment.authorId),
        );
        setPostComments(visibleCachedComments);
        updatePost(postId, (current) => ({
          ...current,
          comments: Math.max(current.comments, cachedComments.length),
        }));
        setCommentLoading(false);
        return;
      }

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
            "[1Go Profile] Comment reaction summaries unavailable; comments will still load:",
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
              (summary.liked_by_me ? "like" : null);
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
              .map((row: any) => row.author_id)
              .filter(
                (value: unknown): value is string => typeof value === "string",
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
        const prepared = await Promise.all(
          (commentRows ?? []).map(async (row: any) => {
            const author = authorMap.get(String(row.author_id));
            return {
              id: String(row.id),
              postId: String(row.post_id),
              authorId: String(row.author_id),
              body: String(row.body ?? ""),
              createdAt: String(row.created_at ?? ""),
              updatedAt: String(row.updated_at ?? "") || null,
              isEdited: Boolean(
                row.updated_at &&
                row.created_at &&
                new Date(String(row.updated_at)).getTime() >
                  new Date(String(row.created_at)).getTime() + 1000,
              ),
              authorName:
                pickString(author, ["display_name", "username"]) || "1Go User",
              authorUsername:
                pickString(author, ["username"]).replace(/^@+/, "") || null,
              avatarUrl: await resolvePrivateUrl(
                STORAGE_BUCKET,
                getProfileImageValue(author) || null,
              ),
              parentCommentId: row.parent_comment_id
                ? String(row.parent_comment_id)
                : null,
              reactionCounts:
                commentReactionCountsMap.get(String(row.id)) ??
                emptyReactionCounts(),
              myReaction: commentMyReactionMap.get(String(row.id)) ?? null,
              likes: totalReactionCount(
                commentReactionCountsMap.get(String(row.id)) ??
                  emptyReactionCounts(),
              ),
              likedByMe: commentMyReactionMap.has(String(row.id)),
              deliveryStatus: "sent" as const,
              deliveryError: null,
              mediaItems: (
                await Promise.all(
                  (commentMediaMap.get(String(row.id)) ?? []).map(
                    async (media: any, index: number) => ({
                      id: String(
                        media.id ?? `${row.id}-comment-media-${index}`,
                      ),
                      url:
                        (await resolvePrivateUrl(
                          STORAGE_BUCKET,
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

        const serverIds = new Set(prepared.map((comment) => comment.id));
        const pendingLocalComments = cachedComments.filter(
          (comment) =>
            comment.deliveryStatus !== "sent" &&
            !serverIds.has(comment.id) &&
            !blockedUserIdsRef.current.has(comment.authorId),
        );
        const visibleComments = prepared.filter(
          (comment) => !blockedUserIdsRef.current.has(comment.authorId),
        );
        const combinedComments = [
          ...visibleComments,
          ...pendingLocalComments,
        ].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
        setPostComments(combinedComments);
        updatePost(postId, (current) => ({
          ...current,
          comments: prepared.length + pendingLocalComments.length,
        }));

        // Store comment text and a bounded amount of media locally. Signed URLs
        // are replaced in the offline copy with durable app-private file URIs.
        if (!isExpoGoRuntime()) {
          let cachedAvatarCount = 0;
          let cachedMediaCount = 0;
          const avatarPromises = new Map<string, Promise<string | null>>();
          const offlineAvatarFor = (comment: CommentItem) => {
            const existing = avatarPromises.get(comment.authorId);
            if (existing) return existing;
            if (!comment.avatarUrl || cachedAvatarCount >= 30) {
              const empty = Promise.resolve(null);
              avatarPromises.set(comment.authorId, empty);
              return empty;
            }
            cachedAvatarCount += 1;
            const pending = persistMediaForOffline(currentUserId, {
              mediaKey: profileOfflineMediaKey(
                "comment-avatar",
                comment.authorId,
              ),
              uri: comment.avatarUrl,
              mimeType: "image/jpeg",
              pinned: false,
            })
              .then((stored) => stored.localUri)
              .catch(() => null);
            avatarPromises.set(comment.authorId, pending);
            return pending;
          };
          const offlineSnapshots = await Promise.all(
            prepared.slice(-250).map(async (comment) => {
              const offlineAvatarUrl = await offlineAvatarFor(comment);
              const offlineMediaItems = await Promise.all(
                (comment.mediaItems ?? []).map(async (media) => {
                  if (cachedMediaCount >= 40) return { ...media, url: "" };
                  cachedMediaCount += 1;
                  try {
                    const stored = await persistMediaForOffline(currentUserId, {
                      mediaKey: profileOfflineMediaKey(
                        "comment-media",
                        `${comment.id}-${media.id}`,
                      ),
                      uri: media.url,
                      mimeType:
                        media.mimeType ||
                        (media.mediaType === "audio"
                          ? "audio/mp4"
                          : "image/jpeg"),
                      pinned: false,
                    });
                    return { ...media, url: stored.localUri };
                  } catch {
                    return { ...media, url: "" };
                  }
                }),
              );
              return {
                ...comment,
                avatarUrl: offlineAvatarUrl,
                mediaItems: offlineMediaItems,
                deliveryStatus: "sent" as const,
                deliveryError: null,
              };
            }),
          );
          await Promise.all(
            offlineSnapshots.map((comment) =>
              cacheRecord(currentUserId, cacheNamespace, comment.id, comment, {
                serverUpdatedAt: comment.createdAt,
                syncState: "synced",
              }).catch((cacheError) =>
                console.warn(
                  "[1Go Offline] Profile comment cache write skipped:",
                  cacheError,
                ),
              ),
            ),
          );
        }
      } catch (error) {
        console.error("[1Go Profile] Comments load failed:", error);
        if (cachedComments.length && isOfflineCommentNetworkError(error)) {
          const visibleCachedComments = cachedComments.filter(
            (comment) => !blockedUserIdsRef.current.has(comment.authorId),
          );
          setPostComments(visibleCachedComments);
          updatePost(postId, (current) => ({
            ...current,
            comments: Math.max(current.comments, cachedComments.length),
          }));
        } else {
          Alert.alert(
            "Could not load comments",
            error instanceof Error ? error.message : "Please try again.",
          );
        }
      } finally {
        setCommentLoading(false);
      }
    },
    [currentUserId, updatePost],
  );

  const openComments = useCallback(
    (postId: string, targetCommentId?: string | null) => {
      setCommentModalPostId(postId);
      setCommentJumpTargetId(targetCommentId ?? null);
      setCommentText("");
      setReplyTarget(null);
      setEditingCommentId(null);
      setCommentKeyboardVisible(false);
      setPostComments([]);
      void loadPostComments(postId);
    },
    [loadPostComments],
  );

  useEffect(() => {
    if (!currentUserId || !commentModalPostId) return undefined;
    const postId = commentModalPostId;
    let active = true;
    const unsubscribe = subscribeToOfflineNetwork((state) => {
      if (!state.isOnline) return;
      void runOfflineSyncCycle(currentUserId)
        .catch((error) =>
          console.warn("[1Go Offline] Profile comment sync deferred:", error),
        )
        .finally(() => {
          if (active) void loadPostComments(postId);
        });
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, [commentModalPostId, currentUserId, loadPostComments]);

  useEffect(() => {
    if (!requestedPostId) {
      handledNotificationTargetRef.current = null;
      return;
    }
    if (!data?.posts.some((post) => post.id === requestedPostId)) return;

    const targetKey = `${requestedPostId}:${notificationCommentId ?? ""}`;
    if (handledNotificationTargetRef.current === targetKey) return;
    const layout = postLayoutsRef.current.get(requestedPostId);
    if (!layout) return;

    handledNotificationTargetRef.current = targetKey;
    requestAnimationFrame(() => {
      scrollViewRef.current?.scrollTo({
        y: Math.max(0, postListTopRef.current + layout.y - 8),
        animated: true,
      });
      if (notificationCommentId) {
        setTimeout(() => {
          if (data.posts.some((post) => post.id === requestedPostId)) {
            openComments(requestedPostId, notificationCommentId);
          }
        }, 420);
      }
    });
  }, [
    data,
    notificationCommentId,
    openComments,
    requestedPostId,
    routePostLayoutVersion,
  ]);

  const closeComments = useCallback(() => {
    Keyboard.dismiss();
    setCommentModalPostId(null);
    setCommentJumpTargetId(null);
    setCommentText("");
    setReplyTarget(null);
    setEditingCommentId(null);
    setCommentKeyboardVisible(false);
  }, []);

  const submitComment = useCallback(
    async (mediaDrafts: CommentMediaDraft[] = []): Promise<boolean> => {
      if (!currentUserId || !commentModalPostId || commentSubmitting)
        return false;

      const body = commentText.trim().replace(/(^|\s)@{2,}/g, "$1@");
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
            Alert.alert(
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
          if (mediaDrafts.length)
            await uploadCommentMediaAttachments(
              STORAGE_BUCKET,
              editingCommentId,
              currentUserId,
              mediaDrafts,
            );
          setEditingCommentId(null);
          setCommentText("");
          await loadPostComments(commentModalPostId);
          return true;
        }

        // Comment images and voice-note attachments still upload directly.
        // Keep their drafts intact and explain that they need internet access.
        if (!networkOnline && mediaDrafts.length) {
          Alert.alert(
            "Internet connection required",
            "Text comments and replies can wait to send offline. Comment photos and voice notes need an internet connection.",
          );
          return false;
        }

        const commentId = Crypto.randomUUID();
        const createdAt = new Date().toISOString();
        const row: Record<string, string> = {
          id: commentId,
          post_id: commentModalPostId,
          author_id: currentUserId,
          body,
          created_at: createdAt,
        };
        if (replyTarget?.id) row.parent_comment_id = replyTarget.id;

        const profile = data?.profile ?? null;
        const queuedComment: CommentItem = {
          id: commentId,
          postId: commentModalPostId,
          authorId: currentUserId,
          authorName:
            pickString(profile, ["display_name", "full_name", "name"]) || "You",
          authorUsername:
            pickString(profile, ["username"]).replace(/^@+/, "") || null,
          avatarUrl: data?.avatarUrl ?? null,
          body,
          createdAt,
          updatedAt: null,
          isEdited: false,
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
          await enqueueOfflineOperation(currentUserId, {
            operation: "post_comment.send",
            entityType: "post_comment",
            entityId: commentId,
            idempotencyId: commentId,
            payload: { row, cachedComment: queuedComment },
          });
          if (!isExpoGoRuntime()) {
            await cacheRecord(
              currentUserId,
              `post_comments:${commentModalPostId}`,
              commentId,
              queuedComment,
              { serverUpdatedAt: createdAt, syncState: "pending" },
            ).catch((cacheError) =>
              console.warn(
                "[1Go Offline] Queued profile comment cache write skipped:",
                cacheError,
              ),
            );
          }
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
          return true;
        };

        if (!networkOnline) return await queueTextComment();

        try {
          const { error } = await (supabase as any)
            .from("comments")
            .insert(row)
            .select("id")
            .single();
          if (error) throw error;
          if (mediaDrafts.length) {
            await uploadCommentMediaAttachments(
              STORAGE_BUCKET,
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
                "[1Go Offline] Sent profile comment cache write skipped:",
                cacheError,
              ),
            );
          }
          setCommentText("");
          setReplyTarget(null);
          await loadPostComments(commentModalPostId);
          return true;
        } catch (error) {
          if (!mediaDrafts.length && isOfflineCommentNetworkError(error)) {
            return await queueTextComment();
          }
          throw error;
        }
      } catch (error) {
        console.error("[1Go Profile] Comment save failed:", error);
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
      data,
      editingCommentId,
      loadPostComments,
      replyTarget,
      updatePost,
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
        console.error("[1Go Profile] Comment reaction update failed:", error);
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

  const deleteComment = useCallback(
    (comment: CommentItem) => {
      if (comment.authorId !== currentUserId) return;
      Alert.alert(
        "Delete comment?",
        "This will remove your comment and its replies.",
        [
          { text: "Cancel", style: "cancel" },
          {
            text: "Delete",
            style: "destructive",
            onPress: async () => {
              try {
                const { error } = await supabase
                  .from("comments")
                  .delete()
                  .eq("id", comment.id)
                  .eq("author_id", currentUserId);
                if (error) throw error;
                if (commentModalPostId)
                  await loadPostComments(commentModalPostId);
              } catch (error) {
                Alert.alert(
                  "Could not delete comment",
                  error instanceof Error ? error.message : "Please try again.",
                );
              }
            },
          },
        ],
      );
    },
    [commentModalPostId, currentUserId, loadPostComments],
  );

  const reportComment = useCallback(
    (comment: CommentItem) => {
      if (!currentUserId || comment.authorId === currentUserId) return;

      const submitReport = async (reason: string) => {
        try {
          const { error } = await supabase.from("reports").insert({
            reporter_id: currentUserId,
            reported_user_id: comment.authorId,
            comment_id: comment.id,
            reason,
          });
          if (error) throw error;
          Alert.alert(
            "Report submitted",
            "Thank you. Your report has been received.",
          );
        } catch (error) {
          console.error("[1Go Profile] Comment report failed:", error);
          Alert.alert(
            "Could not submit report",
            error instanceof Error ? error.message : "Please try again.",
          );
        }
      };

      Alert.alert("Report comment", "Choose a reason", [
        { text: "Spam", onPress: () => void submitReport("Spam") },
        {
          text: "Harassment or bullying",
          onPress: () => void submitReport("Harassment or bullying"),
        },
        {
          text: "Inappropriate content",
          onPress: () => void submitReport("Inappropriate content"),
        },
        { text: "Other", onPress: () => void submitReport("Other") },
        { text: "Cancel", style: "cancel" },
      ]);
    },
    [currentUserId],
  );

  const commentOptions = useCallback(
    (comment: CommentItem) => {
      setActionSheet({
        kind:
          comment.authorId === currentUserId
            ? "comment-options"
            : "report-comment-options",
        comment,
      });
    },
    [currentUserId],
  );

  const closeShareModal = useCallback(() => {
    setShareModalPostId(null);
    setShareMode("menu");
    setDirectShareTargets([]);
    setDirectShareLoading(false);
    setShareSubmitting(false);
  }, []);

  const sharePost = useCallback((post: PostItem) => {
    setShareModalPostId(post.id);
    setShareMode("menu");
    setDirectShareTargets([]);
    setDirectShareLoading(false);
    setShareSubmitting(false);
  }, []);

  const getShareLink = useCallback((post: PostItem) => {
    return ExpoLinking.createURL(`profile?post=${encodeURIComponent(post.id)}`);
  }, []);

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

  const buildSharedPostMessageBody = useCallback(
    (post: PostItem) => {
      const profile = data?.profile ?? null;
      const room = post.attachedRoom;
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
      const snapshot = {
        id: post.id,
        authorType: "person",
        authorId: currentUserId,
        name: getProfileDisplayName(profile),
        username: getUsername(profile),
        avatarUrl: data?.avatarUrl ?? null,
        verified: pickBoolean(profile, ["is_verified", "verified"]),
        allowVideoDownloads: profile?.allow_video_downloads !== false,
        time: formatPostTime(post.createdAt),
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
        room: room
          ? {
              id: room.id,
              name: room.name,
              description: room.description,
              imageUrl: room.imageUrl,
              people: room.people,
              status: room.status,
              visibility: room.visibility,
              isMember: room.isMember,
            }
          : null,
        topicName: post.topicLabel ?? null,
        viewCount: post.viewCount,
        likes: post.likes,
        comments: post.comments,
        shares: post.shares,
        likedByMe: post.likedByMe,
        isReshared: Boolean(post.isReshared || post.originalPost),
        originalPost: post.originalPost ?? null,
      };
      return `${SHARED_POST_MESSAGE_PREFIX}${JSON.stringify(snapshot)}`;
    },
    [currentUserId, data?.avatarUrl, data?.profile],
  );

  const shareAsPost = useCallback(
    (post: PostItem) => {
      if (shareSubmitting) return;

      closeShareModal();
      router.push({
        pathname: "/(app)/create-post",
        params: {
          resharePostId: post.id,
          reshareTaggedPeople: JSON.stringify(post.taggedPeople ?? []),
        },
      } as never);
    },
    [closeShareModal, shareSubmitting],
  );

  const shareAsOriginalPost = useCallback(
    (post: PostItem) => {
      if (shareSubmitting) return;
      closeShareModal();
      router.push({
        pathname: "/(app)/create-post",
        params: {
          resharePostId: post.id,
          reshareMode: "original",
        },
      } as never);
    },
    [closeShareModal, shareSubmitting],
  );

  const loadDirectShareTargets = useCallback(async () => {
    if (!currentUserId || directShareLoading) return;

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

      const targetsByUser = new Map<string, DirectShareTarget>();
      const otherUserIds = new Set<string>();

      (membersResult.data ?? []).forEach((row: any) => {
        const chatId = String(row.chat_id);
        const userId = String(row.user_id);
        if (!directChatIds.has(chatId) || userId === currentUserId) return;
        otherUserIds.add(userId);
      });

      if (!otherUserIds.size) {
        setDirectShareTargets([]);
        return;
      }

      const { data: profileRows, error: profileError } = await supabase
        .from("profiles")
        .select("id, display_name, username, profile_photo_url")
        .in("id", [...otherUserIds]);

      if (profileError) throw profileError;

      const profileMap = new Map(
        (profileRows ?? []).map((row: any) => [String(row.id), row]),
      );

      const candidateTargets = (membersResult.data ?? [])
        .map((row: any) => ({
          chatId: String(row.chat_id),
          userId: String(row.user_id),
        }))
        .filter(
          (row) =>
            directChatIds.has(row.chatId) && row.userId !== currentUserId,
        );

      const resolvedTargets = await Promise.all(
        candidateTargets.map(async ({ chatId, userId }) => {
          const profile = profileMap.get(userId);
          if (!profile) return null;

          return {
            chatId,
            userId,
            name:
              pickString(profile, ["display_name", "username"]) || "1Go User",
            username:
              pickString(profile, ["username"]).replace(/^@+/, "") || null,
            avatarUrl: await resolvePrivateUrl(
              STORAGE_BUCKET,
              getProfileImageValue(profile) || null,
            ),
          } satisfies DirectShareTarget;
        }),
      );

      resolvedTargets.forEach((target) => {
        if (target && !targetsByUser.has(target.userId)) {
          targetsByUser.set(target.userId, target);
        }
      });

      setDirectShareTargets(
        [...targetsByUser.values()].sort((a, b) =>
          a.name.localeCompare(b.name),
        ),
      );
    } catch (error) {
      console.error("[1Go Profile] Direct share targets failed:", error);
      Alert.alert(
        "Unable to load messages",
        error instanceof Error ? error.message : "Please try again.",
      );
    } finally {
      setDirectShareLoading(false);
    }
  }, [currentUserId, directShareLoading]);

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

        // Delivery is complete: navigate immediately. Share counting is
        // best-effort and must not hold up entry to the selected room.
        closeShareModal();
        router.push({
          pathname: "/(app)/room-chat/[id]",
          params: { id: roomId },
        } as never);
        void recordPostShare(post.id).catch((shareCountError) => {
          console.warn(
            "[1Go Profile] Room post delivered, but share count could not be updated:",
            shareCountError,
          );
        });
      } catch (error) {
        console.error("[1Go Profile] Share to room failed:", error);
        Alert.alert(
          "Could not share to room",
          error instanceof Error ? error.message : "Please try again.",
        );
      } finally {
        setShareSubmitting(false);
      }
    },
    [
      buildSharedPostMessageBody,
      closeShareModal,
      currentUserId,
      recordPostShare,
      shareSubmitting,
    ],
  );

  const shareToMessage = useCallback(
    async (post: PostItem, target: DirectShareTarget) => {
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
        const { error } = await supabase.from("private_messages").insert({
          chat_id: target.chatId,
          sender_id: currentUserId,
          message_type: "text",
          message_body: "Shared a post",
          media_url: buildSharedPostMessageBody(post),
        });
        if (error) throw error;

        closeShareModal();
        router.push({
          pathname: "/(app)/chat/[id]",
          params: { id: target.chatId },
        } as never);
        void recordPostShare(post.id).catch((shareCountError) => {
          console.warn(
            "[1Go Profile] Post delivered, but share count could not be updated:",
            shareCountError,
          );
        });
      } catch (error) {
        console.error("[1Go Profile] Share to message failed:", error);
        Alert.alert(
          "Could not share to message",
          error instanceof Error ? error.message : "Please try again.",
        );
      } finally {
        setShareSubmitting(false);
      }
    },
    [
      buildSharedPostMessageBody,
      closeShareModal,
      currentUserId,
      recordPostShare,
      shareSubmitting,
    ],
  );

  const copyPostLink = useCallback(
    async (post: PostItem) => {
      try {
        const link = getShareLink(post);
        await Clipboard.setStringAsync(link);
        closeShareModal();
        Alert.alert("Link copied", "The post link is ready to share.");
      } catch (error) {
        console.error("[1Go Profile] Copy link failed:", error);
        Alert.alert(
          "Could not copy link",
          error instanceof Error ? error.message : "Please try again.",
        );
      }
    },
    [closeShareModal, getShareLink],
  );

  const shareMore = useCallback(
    async (post: PostItem) => {
      try {
        const link = getShareLink(post);
        const message = [post.body?.trim(), link].filter(Boolean).join("\n\n");
        const result = await Share.share({ message });

        const copiedOnIOS =
          result.activityType === "com.apple.UIKit.activity.CopyToPasteboard";
        const confirmedExternalShare =
          Platform.OS === "ios" &&
          result.action === Share.sharedAction &&
          Boolean(result.activityType) &&
          !copiedOnIOS;
        if (confirmedExternalShare) {
          try {
            await recordPostShare(post.id);
          } catch (shareCountError) {
            console.warn(
              "[1Go Profile] External share completed but count update failed:",
              shareCountError,
            );
          }
        }
        if (Platform.OS === "ios" && result.action === Share.dismissedAction) {
          return;
        }
        closeShareModal();
      } catch (error) {
        console.error("[1Go Profile] More share failed:", error);
        Alert.alert(
          "Could not share post",
          error instanceof Error ? error.message : "Please try again.",
        );
      }
    },
    [closeShareModal, getShareLink, recordPostShare],
  );

  const displayName = getProfileDisplayName(data?.profile ?? null);

  const username = getUsername(data?.profile ?? null);

  const handleRoomPress = (roomId: string) => {
    router.push({
      pathname: "/(app)/room-chat/[id]",
      params: { id: roomId },
    } as any);
  };

  const handleJoinRoom = async (roomId: string) => {
    if (!currentUserId) return;

    const { error } = await supabase.from("room_members").insert({
      room_id: roomId,
      user_id: currentUserId,
    });

    if (error && error.code !== "23505") {
      Alert.alert("Unable to join room", error.message || "Please try again.");
      return;
    }

    setData((current) =>
      current
        ? {
            ...current,
            rooms: current.rooms.map((room) =>
              room.id === roomId ? { ...room, isMember: true } : room,
            ),
          }
        : current,
    );

    router.push({
      pathname: "/(app)/room-chat/[id]",
      params: { id: roomId },
    } as any);
  };

  const bio = pickString(data?.profile, ["bio"]);

  const quote = pickString(data?.profile, ["quote"]);

  const country = pickString(data?.profile, ["country"]);

  const city = pickString(data?.profile, ["city"]);

  const language = pickString(data?.profile, ["language"]);

  const dob = pickString(data?.profile, ["date_of_birth"]);

  const createdAt = pickString(data?.profile, ["created_at"]);

  const verified = pickBoolean(data?.profile, ["is_verified", "verified"]);

  if (loading && !data) {
    return (
      <SafeAreaView
        style={[styles.safeArea, { backgroundColor: colors.background }]}
      >
        <View style={styles.loadingState}>
          <ActivityIndicator size="large" color={colors.primary} />
          <Text style={[styles.loadingText, { color: colors.textSecondary }]}>
            Loading your profile…
          </Text>
        </View>
      </SafeAreaView>
    );
  }

  if (!data || !currentUserId) {
    return (
      <SafeAreaView
        style={[styles.safeArea, { backgroundColor: colors.background }]}
      >
        <View style={styles.loadingState}>
          <Ionicons
            name="person-circle-outline"
            size={52}
            color={colors.textSecondary}
          />
          <Text style={[styles.emptyTitle, { color: colors.textPrimary }]}>
            Profile unavailable
          </Text>
          <Pressable
            onPress={() => router.replace("/(app)/(tabs)/for-you")}
            style={[styles.primaryButton, { backgroundColor: colors.primary }]}
          >
            <Text style={styles.primaryButtonText}>Go to For You</Text>
          </Pressable>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView
      edges={["top"]}
      style={[styles.safeArea, { backgroundColor: colors.background }]}
    >
      <ScrollView
        ref={scrollViewRef}
        style={styles.flex}
        onLayout={(event) => {
          scrollViewportHeightRef.current = event.nativeEvent.layout.height;
          checkVisiblePosts();
        }}
        onContentSizeChange={() => {
          const pendingOffset = pendingProfileRestoreOffsetRef.current;
          if (
            pendingOffset !== null &&
            !requestedPostId &&
            !notificationCommentId
          ) {
            requestAnimationFrame(() => {
              scrollViewRef.current?.scrollTo({
                y: pendingOffset,
                animated: false,
              });
              scrollOffsetRef.current = pendingOffset;
              pendingProfileRestoreOffsetRef.current = null;
            });
          }
          checkVisiblePosts();
        }}
        onScroll={(event) => {
          const nextOffset = Math.max(0, event.nativeEvent.contentOffset.y);
          scrollOffsetRef.current = nextOffset;
          checkVisiblePosts();
          if (currentUserId && !isExpoGoRuntime()) {
            if (profilePositionSaveTimerRef.current) {
              clearTimeout(profilePositionSaveTimerRef.current);
            }
            profilePositionSaveTimerRef.current = setTimeout(() => {
              profilePositionSaveTimerRef.current = null;
              void saveFeedPosition(currentUserId, `profile:${activeTab}`, {
                itemId: null,
                offsetY: nextOffset,
              }).catch((error) => {
                console.warn(
                  "[1Go Offline] Profile position save skipped:",
                  error,
                );
              });
            }, 500);
          }
        }}
        scrollEventThrottle={120}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={async () => {
              setRefreshing(true);
              await loadProfile(false);
              setRefreshing(false);
            }}
            tintColor={colors.primary}
          />
        }
        contentContainerStyle={{
          paddingBottom: 28,
        }}
      >
        <View style={styles.topBar}>
          <View style={styles.topBarSideSpacer} />

          <Text style={[styles.screenTitle, { color: colors.textPrimary }]}>
            Profile
          </Text>

          <Pressable
            onPress={openEditor}
            hitSlop={10}
            style={[
              styles.editButton,
              {
                backgroundColor: colors.surface,
                borderColor: colors.border,
              },
            ]}
          >
            <Ionicons
              name="create-outline"
              size={18}
              color={colors.textPrimary}
            />
            <Text
              style={[styles.editButtonText, { color: colors.textPrimary }]}
            >
              Edit
            </Text>
          </Pressable>
        </View>

        <View style={styles.coverContainer}>
          <Pressable
            onPress={() => void uploadProfileImage("cover")}
            style={styles.coverPressable}
            disabled={uploadingCover}
          >
            {data.coverUrl ? (
              <Image
                source={{ uri: data.coverUrl }}
                style={styles.coverImage}
                resizeMode="cover"
              />
            ) : (
              <View
                style={[
                  styles.coverPlaceholder,
                  {
                    backgroundColor: colors.disabledBackground,
                  },
                ]}
              >
                <Ionicons
                  name="image-outline"
                  size={30}
                  color={colors.textSecondary}
                />
                <Text
                  style={[styles.coverHint, { color: colors.textSecondary }]}
                >
                  Add cover
                </Text>
              </View>
            )}

            <View
              style={[
                styles.coverCamera,
                {
                  backgroundColor: colors.surface,
                },
              ]}
            >
              {uploadingCover ? (
                <ActivityIndicator size="small" color={colors.primary} />
              ) : (
                <Ionicons
                  name="camera-outline"
                  size={17}
                  color={colors.textPrimary}
                />
              )}
            </View>
          </Pressable>
        </View>

        <View
          style={[styles.summary, { paddingHorizontal: horizontalPadding }]}
        >
          <View
            style={[
              styles.avatarRing,
              {
                backgroundColor: colors.background,
              },
            ]}
          >
            <Pressable
              disabled={!data.avatarUrl}
              onPress={() =>
                data.avatarUrl &&
                openAvatarViewer(
                  data.avatarUrl,
                  `${displayName}'s profile picture`,
                )
              }
              accessibilityRole="button"
              accessibilityLabel={`View ${displayName}'s profile picture`}
            >
              {data.avatarUrl ? (
                <Image source={{ uri: data.avatarUrl }} style={styles.avatar} />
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
            <Pressable
              onPress={() => void uploadProfileImage("avatar")}
              disabled={uploadingPhoto}
              accessibilityRole="button"
              accessibilityLabel="Change profile picture"
              style={[
                styles.avatarCamera,
                {
                  backgroundColor: colors.primary,
                  borderColor: colors.background,
                },
              ]}
            >
              {uploadingPhoto ? (
                <ActivityIndicator size="small" color="#FFFFFF" />
              ) : (
                <Ionicons name="camera" size={15} color="#FFFFFF" />
              )}
            </Pressable>
          </View>

          <View style={styles.identity}>
            <View style={styles.nameRow}>
              <Text style={[styles.profileName, { color: colors.textPrimary }]}>
                {displayName}
              </Text>

              {verified ? (
                <View
                  style={[
                    styles.verifiedBadge,
                    {
                      backgroundColor: colors.primary,
                    },
                  ]}
                >
                  <Ionicons name="checkmark" size={11} color="#FFFFFF" />
                </View>
              ) : null}
            </View>

            <Text style={[styles.username, { color: colors.textSecondary }]}>
              @{username || "username"}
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
              <Text style={[styles.quote, { color: colors.textSecondary }]}>
                “{quote}”
              </Text>
            ) : null}
          </View>

          <View style={styles.statsRow}>
            <Stat
              value={String(data.followers)}
              label="Followers"
              colors={colors}
              onPress={() => openPeopleList("followers")}
            />
            <Stat
              value={String(data.following)}
              label="Following"
              colors={colors}
              onPress={() => openPeopleList("following")}
            />
            <Stat
              value={String(data.postsCount)}
              label="Posts"
              colors={colors}
            />
          </View>
        </View>

        <View
          style={[
            styles.tabs,
            {
              borderBottomColor: colors.divider,
            },
          ]}
        >
          {(
            [
              "Posts",
              "Rooms",
              ...(data?.organizations.length ? ["Organizations" as const] : []),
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
                      {
                        backgroundColor: colors.primary,
                      },
                    ]}
                  />
                ) : null}
              </Pressable>
            );
          })}
        </View>

        {activeTab === "Posts" ? (
          <>
            <View
              style={{
                flexDirection: "row",
                paddingHorizontal: horizontalPadding,
                paddingVertical: 12,
                gap: 10,
              }}
            >
              <Pressable
                onPress={() => void openPostCollection("saved")}
                style={{
                  flex: 1,
                  minHeight: 42,
                  paddingHorizontal: 12,
                  borderRadius: 11,
                  borderWidth: StyleSheet.hairlineWidth,
                  borderColor: colors.border,
                  backgroundColor: colors.surface,
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: 7,
                }}
              >
                <Ionicons
                  name="bookmark-outline"
                  size={16}
                  color={colors.primary}
                />
                <Text
                  style={{
                    color: colors.textPrimary,
                    fontSize: 12,
                    fontWeight: "700",
                  }}
                >
                  Saved Posts
                </Text>
              </Pressable>
              <Pressable
                onPress={() => void openPostCollection("hidden")}
                style={{
                  flex: 1,
                  minHeight: 42,
                  paddingHorizontal: 12,
                  borderRadius: 11,
                  borderWidth: StyleSheet.hairlineWidth,
                  borderColor: colors.border,
                  backgroundColor: colors.surface,
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: 7,
                }}
              >
                <Ionicons
                  name="eye-off-outline"
                  size={16}
                  color={colors.primary}
                />
                <Text
                  style={{
                    color: colors.textPrimary,
                    fontSize: 12,
                    fontWeight: "700",
                  }}
                >
                  Hidden Posts
                </Text>
              </Pressable>
            </View>
            {data.posts.length ? (
              <View
                onLayout={(event) => {
                  postListTopRef.current = event.nativeEvent.layout.y;
                  checkVisiblePosts();
                }}
              >
                {data.posts.map((post) => (
                  <PostCard
                    key={post.id}
                    post={post}
                    profile={data.profile}
                    avatarUrl={data.avatarUrl}
                    onOpenProfile={openOwnProfile}
                    onViewAvatar={openAvatarViewer}
                    colors={colors}
                    onLike={(type) => void togglePostLike(post, type ?? "like")}
                    onShowLikes={() => openProfileLikes(post)}
                    onComment={() => openComments(post.id)}
                    onShare={() => void sharePost(post)}
                    onOptions={() => postOptions(post)}
                    onOpenMedia={(index, autoPlay) =>
                      setMediaViewer({ postId: post.id, index, autoPlay })
                    }
                    isActiveForVideo={activeVideoPostId === post.id}
                    isOnline={isOnline}
                    retryVersion={mediaRetryVersion}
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
                title="No posts yet"
                text="Posts you create on 1Go will appear here."
                colors={colors}
              />
            )}
          </>
        ) : null}

        {activeTab === "Rooms" ? (
          data.rooms.length ? (
            <View
              style={[
                styles.roomsSection,
                {
                  paddingHorizontal: horizontalPadding,
                },
              ]}
            >
              {data.rooms.map((room) => (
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
                      styles.roomImage,
                      { backgroundColor: colors.disabledBackground },
                    ]}
                  >
                    <RoomThumbnail
                      uri={room.imageUrl}
                      style={styles.roomImage}
                      color={colors.textSecondary}
                      backgroundColor={colors.disabledBackground}
                      iconSize={23}
                    />
                  </View>

                  <View style={styles.roomContent}>
                    <Text
                      numberOfLines={1}
                      style={[
                        styles.roomName,
                        {
                          color: colors.textPrimary,
                        },
                      ]}
                    >
                      {room.name}
                    </Text>

                    {room.description ? (
                      <Text
                        numberOfLines={2}
                        style={[
                          styles.roomDescription,
                          {
                            color: colors.textSecondary,
                          },
                        ]}
                      >
                        {room.description}
                      </Text>
                    ) : null}

                    <Text
                      style={[
                        styles.roomMeta,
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
              title="No joined rooms"
              text="Rooms you join will appear here."
              colors={colors}
            />
          )
        ) : null}

        {activeTab === "Organizations" ? (
          data.organizations.length ? (
            <View
              style={[
                styles.organizationsSection,
                {
                  paddingHorizontal: horizontalPadding,
                },
              ]}
            >
              {data.organizations.map((organization) => (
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

                        void openExternalUrl(url, "[1Go Profile]");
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
          ) : (
            <EmptyState
              icon="business-outline"
              title="No organizations yet"
              text="Organizations you create will appear here."
              colors={colors}
            />
          )
        ) : null}

        {activeTab === "About" ? (
          <View
            style={[
              styles.aboutSection,
              {
                paddingHorizontal: horizontalPadding,
              },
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
                <View
                  style={[
                    styles.aboutCardQuoteWrap,
                    { borderTopColor: colors.divider },
                  ]}
                >
                  <Text
                    style={[
                      styles.aboutCardQuote,
                      { color: colors.textSecondary },
                    ]}
                  >
                    “{quote}”
                  </Text>
                </View>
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
              <View style={styles.aboutCardHeaderLeft}>
                <Ionicons
                  name="information-circle"
                  size={22}
                  color={colors.primary}
                />
                <Text
                  style={[styles.aboutCardTitle, { color: colors.textPrimary }]}
                >
                  Details
                </Text>
              </View>

              <View style={styles.aboutDetailsList}>
                <AboutDetailRow
                  icon="person-outline"
                  title="Username"
                  value={username ? `@${username}` : "Not set"}
                  colors={colors}
                />

                {pickString(data.profile, [
                  "phone_number",
                  "phone",
                  "mobile_number",
                  "mobile",
                ]) ? (
                  <AboutDetailRow
                    icon="call-outline"
                    title="Phone Number"
                    value={pickString(data.profile, [
                      "phone_number",
                      "phone",
                      "mobile_number",
                      "mobile",
                    ])}
                    colors={colors}
                  />
                ) : null}

                <AboutDetailRow
                  icon="language-outline"
                  title="Languages"
                  value={language || "Not set"}
                  colors={colors}
                />

                <AboutDetailRow
                  icon="location-outline"
                  title="Country"
                  value={country || "Not set"}
                  colors={colors}
                />

                <AboutDetailRow
                  icon="location-outline"
                  title="City"
                  value={city || "Not set"}
                  colors={colors}
                />

                <AboutDetailRow
                  icon="calendar-outline"
                  title="Date of birth"
                  value={dob || "Not set"}
                  colors={colors}
                />

                <AboutDetailRow
                  icon="calendar-number-outline"
                  title="Joined 1Go"
                  value={formatProfileDate(createdAt)}
                  colors={colors}
                  showDivider={false}
                />
              </View>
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
              <View style={styles.aboutCardHeaderLeft}>
                <Ionicons name="pricetag" size={22} color={colors.primary} />
                <Text
                  style={[styles.aboutCardTitle, { color: colors.textPrimary }]}
                >
                  Interests
                </Text>
              </View>

              {data.interests.length ? (
                <View style={styles.aboutInterestsRow}>
                  {data.interests.map((interest, index) => (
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
                          { color: colors.primary },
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

            <HelpSupportRow
              colors={colors}
              onPress={() => router.push("/(app)/help-support" as any)}
            />

            <SettingsRow
              colors={colors}
              onPress={() => router.push("/(app)/settings" as any)}
            />
          </View>
        ) : null}
      </ScrollView>

      {connectivityNotice && !mediaViewer ? (
        <ProfileConnectivityNoticeView
          notice={connectivityNotice}
          bottomOffset={Math.max(12, insets.bottom + 62)}
        />
      ) : null}

      <CommentSheet
        visible={commentModalPostId !== null}
        subtitle={data ? getProfileDisplayName(data.profile) : null}
        comments={postComments}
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
          setEditingCommentId(null);
          setReplyTarget(null);
          setCommentText("");
        }}
        onLike={(comment, type) =>
          void toggleCommentLike(comment, type ?? "like")
        }
        onShowLikes={(comment) =>
          setReactionTarget({ kind: "comment", id: comment.id })
        }
        onOptions={commentOptions}
        onOpenProfile={openCommentAuthorProfile}
        onViewAvatar={openAvatarViewer}
        isBlocked={isCommentLikerBlocked}
        onHashtagPress={openProfileHashtag}
      />

      <ReactionPeopleSheet
        visible={reactionTarget !== null}
        kind={reactionTarget?.kind ?? "post"}
        targetId={reactionTarget?.id ?? null}
        reactionCounts={
          reactionTarget?.kind === "comment"
            ? (postComments.find((comment) => comment.id === reactionTarget.id)
                ?.reactionCounts ?? emptyReactionCounts())
            : ((data?.posts ?? []).find(
                (post) => post.id === reactionTarget?.id,
              )?.reactionCounts ?? emptyReactionCounts())
        }
        colors={colors}
        bottomInset={insets.bottom}
        onClose={() => setReactionTarget(null)}
        onOpenProfile={openCommentAuthorProfile}
        isBlocked={isCommentLikerBlocked}
        resolveAvatar={(path) => resolvePrivateUrl(STORAGE_BUCKET, path)}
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
                  {actionSheet?.kind === "delete-post-confirm"
                    ? "Delete this post?"
                    : actionSheet?.kind === "post-options"
                      ? "Post options"
                      : actionSheet?.kind === "comment-options"
                        ? "Comment options"
                        : "Comment actions"}
                </Text>
                <Text
                  style={[
                    styles.profileActionSheetSubtitle,
                    { color: colors.textSecondary },
                  ]}
                >
                  {actionSheet?.kind === "delete-post-confirm"
                    ? "This action cannot be undone."
                    : actionSheet?.kind === "post-options"
                      ? "Choose what you would like to do with this post."
                      : actionSheet?.kind === "comment-options"
                        ? "Manage your comment."
                        : "You can report a comment that concerns you."}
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
                      ? "Remove saved post"
                      : "Save post"
                  }
                  description={
                    actionSheet.post.savedByMe
                      ? "Remove this post from your saved items."
                      : "Keep this post in your private saved items."
                  }
                  colors={colors}
                  onPress={() => {
                    const post = actionSheet.post;
                    setActionSheet(null);
                    void toggleSavedPost(post);
                  }}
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
                {String(data?.profile?.id ?? "") ===
                String(currentUserId ?? "") ? (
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
                ) : null}
                <ProfileActionOption
                  icon="close-circle-outline"
                  title="Cancel"
                  description="Return to the profile."
                  colors={colors}
                  onPress={() => setActionSheet(null)}
                />
              </View>
            ) : actionSheet?.kind === "delete-post-confirm" ? (
              <View style={styles.profileActionSheetOptions}>
                <ProfileActionOption
                  icon="arrow-back-circle-outline"
                  title="Keep post"
                  description="Go back without deleting."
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
                    void deletePost(post);
                  }}
                />
              </View>
            ) : actionSheet?.kind === "comment-options" ? (
              <View style={styles.profileActionSheetOptions}>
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
                  onPress={() => {
                    const comment = actionSheet.comment;
                    setActionSheet(null);
                    deleteComment(comment);
                  }}
                />
                <ProfileActionOption
                  icon="close-circle-outline"
                  title="Cancel"
                  description="Return to the conversation."
                  colors={colors}
                  onPress={() => setActionSheet(null)}
                />
              </View>
            ) : actionSheet?.kind === "report-comment-options" ? (
              <View style={styles.profileActionSheetOptions}>
                <ProfileActionOption
                  icon="flag-outline"
                  title="Report comment"
                  description="Let us know about a problem with this comment."
                  colors={colors}
                  onPress={() => {
                    const comment = actionSheet.comment;
                    setActionSheet(null);
                    reportComment(comment);
                  }}
                />
                <ProfileActionOption
                  icon="close-circle-outline"
                  title="Cancel"
                  description="Return to the conversation."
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
            style={[
              styles.shareSheet,
              {
                backgroundColor: colors.surface,
              },
            ]}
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
                        ? "Share post"
                        : shareMode === "room"
                          ? "Share to a room"
                          : "Share to messages"}
                  </Text>
                  {shareMode !== "reshare" ? (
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
                  ) : null}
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
                  description="Edit the content and media before publishing to your profile."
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
                  onPress={() => setShareMode("room")}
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
                    const post = data.posts.find(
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
                    const post = data.posts.find(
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
                  description=""
                  colors={colors}
                  disabled={shareSubmitting}
                  onPress={() => {
                    const post = data.posts.find(
                      (item) => item.id === shareModalPostId,
                    );
                    if (post) void shareAsPost(post);
                  }}
                />
                <ShareOption
                  icon="repeat-outline"
                  title="Share original post"
                  description=""
                  colors={colors}
                  disabled={shareSubmitting}
                  onPress={() => {
                    const post = data.posts.find(
                      (item) => item.id === shareModalPostId,
                    );
                    if (post) void shareAsOriginalPost(post);
                  }}
                />
              </View>
            ) : shareMode === "room" ? (
              <ScrollView
                style={styles.shareDestinationList}
                showsVerticalScrollIndicator={false}
              >
                {data.rooms.length ? (
                  data.rooms.map((room) => (
                    <Pressable
                      key={room.id}
                      disabled={shareSubmitting}
                      onPress={() => {
                        const post = data.posts.find(
                          (item) => item.id === shareModalPostId,
                        );
                        if (post) void shareToRoom(post, room.id);
                      }}
                      style={[
                        styles.shareDestinationRow,
                        { borderBottomColor: colors.divider },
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
                        const post = data.posts.find(
                          (item) => item.id === shareModalPostId,
                        );
                        if (post) void shareToMessage(post, target);
                      }}
                      style={[
                        styles.shareDestinationRow,
                        { borderBottomColor: colors.divider },
                      ]}
                    >
                      {target.avatarUrl ? (
                        <Image
                          source={{ uri: target.avatarUrl }}
                          style={styles.shareDestinationAvatar}
                          fadeDuration={0}
                        />
                      ) : (
                        <View
                          style={[
                            styles.shareDestinationAvatar,
                            {
                              backgroundColor: colors.disabledBackground,
                              alignItems: "center",
                              justifyContent: "center",
                              borderRadius: 999,
                            },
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

      <Modal
        visible={editVisible}
        transparent
        animationType="slide"
        onRequestClose={() => !saving && setEditVisible(false)}
      >
        <View style={styles.modalRoot}>
          <Pressable
            style={styles.modalBackdrop}
            onPress={() => !saving && setEditVisible(false)}
          />

          <View
            style={[
              styles.editSheet,
              {
                backgroundColor: colors.surface,
              },
            ]}
          >
            <View style={styles.sheetHeader}>
              <Text style={[styles.sheetTitle, { color: colors.textPrimary }]}>
                Edit profile
              </Text>

              <Pressable
                onPress={() => !saving && setEditVisible(false)}
                hitSlop={10}
              >
                <Ionicons name="close" size={24} color={colors.textSecondary} />
              </Pressable>
            </View>

            <ScrollView
              showsVerticalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
              contentContainerStyle={{
                paddingBottom: 20,
              }}
            >
              <View style={styles.editField}>
                <Text
                  style={[
                    styles.fieldLabel,
                    {
                      color: colors.textSecondary,
                    },
                  ]}
                >
                  Full name
                </Text>

                <TextInput
                  value={editName}
                  onChangeText={setEditName}
                  placeholder="Your name"
                  placeholderTextColor={colors.disabledText}
                  style={[
                    styles.fieldInput,
                    {
                      color: colors.textPrimary,
                      backgroundColor: colors.background,
                      borderColor: colors.inputBorder,
                    },
                  ]}
                />
              </View>

              <View style={styles.editField}>
                <Text
                  style={[
                    styles.fieldLabel,
                    {
                      color: colors.textSecondary,
                    },
                  ]}
                >
                  Username
                </Text>

                <View
                  style={[
                    styles.usernameRow,
                    {
                      backgroundColor: colors.background,
                      borderColor:
                        usernameAvailable === false
                          ? colors.warning
                          : usernameAvailable === true
                            ? colors.online
                            : colors.inputBorder,
                    },
                  ]}
                >
                  <TextInput
                    value={editUsername}
                    onChangeText={setEditUsername}
                    autoCapitalize="none"
                    autoCorrect={false}
                    placeholder="username"
                    placeholderTextColor={colors.disabledText}
                    style={[
                      styles.usernameInput,
                      {
                        color: colors.textPrimary,
                      },
                    ]}
                  />

                  {checkingUsername ? (
                    <ActivityIndicator size="small" color={colors.primary} />
                  ) : usernameAvailable === true ? (
                    <Ionicons
                      name="checkmark-circle"
                      size={21}
                      color={colors.online}
                    />
                  ) : usernameAvailable === false ? (
                    <Ionicons
                      name="close-circle"
                      size={21}
                      color={colors.warning}
                    />
                  ) : null}
                </View>

                <Text
                  style={[
                    styles.usernameHint,
                    {
                      color:
                        usernameAvailable === false
                          ? colors.warning
                          : usernameAvailable === true
                            ? colors.online
                            : colors.textSecondary,
                    },
                  ]}
                >
                  {checkingUsername
                    ? "Checking username…"
                    : usernameAvailable === false
                      ? "Username is already in use"
                      : usernameAvailable === true
                        ? "Username is available"
                        : "Use 3–30 letters, numbers, or underscores"}
                </Text>
              </View>

              <View style={styles.editField}>
                <Text
                  style={[
                    styles.fieldLabel,
                    {
                      color: colors.textSecondary,
                    },
                  ]}
                >
                  Bio
                </Text>

                <TextInput
                  value={editBio}
                  onChangeText={setEditBio}
                  multiline
                  placeholder="Tell people about yourself"
                  placeholderTextColor={colors.disabledText}
                  style={[
                    styles.fieldInput,
                    styles.multilineInput,
                    {
                      color: colors.textPrimary,
                      backgroundColor: colors.background,
                      borderColor: colors.inputBorder,
                    },
                  ]}
                />
              </View>

              <View style={styles.editField}>
                <Text
                  style={[
                    styles.fieldLabel,
                    {
                      color: colors.textSecondary,
                    },
                  ]}
                >
                  Quote
                </Text>

                <TextInput
                  value={editQuote}
                  onChangeText={setEditQuote}
                  multiline
                  placeholder="A short quote"
                  placeholderTextColor={colors.disabledText}
                  style={[
                    styles.fieldInput,
                    styles.multilineInput,
                    {
                      color: colors.textPrimary,
                      backgroundColor: colors.background,
                      borderColor: colors.inputBorder,
                    },
                  ]}
                />
              </View>

              <View style={styles.editField}>
                <Text
                  style={[
                    styles.fieldLabel,
                    {
                      color: colors.textSecondary,
                    },
                  ]}
                >
                  Date of birth
                </Text>

                <Pressable
                  onPress={() => setShowDatePicker(true)}
                  style={[
                    styles.fieldBox,
                    {
                      backgroundColor: colors.background,
                      borderColor: colors.inputBorder,
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.fieldText,
                      {
                        color: editDob
                          ? colors.textPrimary
                          : colors.textSecondary,
                      },
                    ]}
                  >
                    {editDob || "Select date"}
                  </Text>

                  <Ionicons
                    name="calendar-outline"
                    size={18}
                    color={colors.textSecondary}
                  />
                </Pressable>
              </View>

              <View style={styles.editField}>
                <Text
                  style={[
                    styles.fieldLabel,
                    {
                      color: colors.textSecondary,
                    },
                  ]}
                >
                  Country / region
                </Text>

                <View
                  style={[
                    styles.fieldBox,
                    styles.readOnlyBox,
                    {
                      backgroundColor: colors.disabledBackground,
                      borderColor: colors.border,
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.fieldText,
                      {
                        color: colors.textSecondary,
                      },
                    ]}
                  >
                    {country || "Not set"}
                  </Text>

                  <Ionicons
                    name="lock-closed-outline"
                    size={17}
                    color={colors.textSecondary}
                  />
                </View>

                <Text
                  style={[
                    styles.readOnlyHint,
                    {
                      color: colors.textSecondary,
                    },
                  ]}
                >
                  Country is set from your onboarding information.
                </Text>
              </View>

              <View style={styles.editField}>
                <Text
                  style={[
                    styles.fieldLabel,
                    {
                      color: colors.textSecondary,
                    },
                  ]}
                >
                  Languages
                </Text>

                <Pressable
                  onPress={() => setLanguageModalVisible(true)}
                  style={[
                    styles.fieldBox,
                    {
                      backgroundColor: colors.background,
                      borderColor: colors.inputBorder,
                    },
                  ]}
                >
                  <Text
                    numberOfLines={2}
                    style={[
                      styles.fieldText,
                      {
                        color: editLanguage
                          ? colors.textPrimary
                          : colors.textSecondary,
                      },
                    ]}
                  >
                    {editLanguage || "Select languages"}
                  </Text>

                  <Ionicons
                    name="chevron-forward"
                    size={18}
                    color={colors.textSecondary}
                  />
                </Pressable>
              </View>

              <Pressable
                onPress={saveProfile}
                disabled={
                  saving || checkingUsername || usernameAvailable === false
                }
                style={[
                  styles.saveButton,
                  {
                    backgroundColor:
                      saving || checkingUsername || usernameAvailable === false
                        ? colors.disabledBackground
                        : colors.primary,
                  },
                ]}
              >
                {saving ? (
                  <ActivityIndicator color="#FFFFFF" />
                ) : (
                  <Text
                    style={[
                      styles.saveButtonText,
                      {
                        color:
                          saving ||
                          checkingUsername ||
                          usernameAvailable === false
                            ? colors.disabledText
                            : "#FFFFFF",
                      },
                    ]}
                  >
                    Save changes
                  </Text>
                )}
              </Pressable>
            </ScrollView>
          </View>
        </View>
      </Modal>

      {showDatePicker ? (
        <DateTimePicker
          value={selectedDate}
          mode="date"
          maximumDate={new Date()}
          onChange={(event, date) => {
            if (Platform.OS === "android") {
              setShowDatePicker(false);
            }

            if (event.type === "dismissed" || !date) {
              return;
            }

            const year = date.getFullYear();
            const month = String(date.getMonth() + 1).padStart(2, "0");
            const day = String(date.getDate()).padStart(2, "0");

            setEditDob(`${year}-${month}-${day}`);
          }}
        />
      ) : null}

      <Modal
        visible={languageModalVisible}
        transparent
        animationType="slide"
        onRequestClose={() => setLanguageModalVisible(false)}
      >
        <View style={styles.modalRoot}>
          <Pressable
            style={styles.modalBackdrop}
            onPress={() => setLanguageModalVisible(false)}
          />

          <View
            style={[
              styles.editSheet,
              {
                backgroundColor: colors.surface,
                maxHeight: "72%",
              },
            ]}
          >
            <View style={styles.sheetHeader}>
              <View>
                <Text
                  style={[
                    styles.sheetTitle,
                    {
                      color: colors.textPrimary,
                    },
                  ]}
                >
                  Select languages
                </Text>

                <Text
                  style={[
                    styles.peopleCountHint,
                    {
                      color: colors.textSecondary,
                    },
                  ]}
                >
                  You can choose more than one.
                </Text>
              </View>

              <Pressable
                onPress={() => setLanguageModalVisible(false)}
                hitSlop={10}
              >
                <Ionicons name="close" size={24} color={colors.textSecondary} />
              </Pressable>
            </View>

            <ScrollView
              showsVerticalScrollIndicator={false}
              contentContainerStyle={{
                paddingBottom: 18,
              }}
            >
              {LANGUAGE_OPTIONS.map((option) => {
                const selected = languageValues(editLanguage).some(
                  (value) => value.toLowerCase() === option.toLowerCase(),
                );

                return (
                  <Pressable
                    key={option}
                    onPress={() => toggleLanguage(option)}
                    style={[
                      styles.languageOption,
                      {
                        borderBottomColor: colors.divider,
                      },
                    ]}
                  >
                    <Text
                      style={[
                        styles.languageOptionText,
                        {
                          color: colors.textPrimary,
                        },
                      ]}
                    >
                      {option}
                    </Text>

                    <Ionicons
                      name={selected ? "checkbox" : "square-outline"}
                      size={23}
                      color={selected ? colors.primary : colors.textSecondary}
                    />
                  </Pressable>
                );
              })}
            </ScrollView>

            <Pressable
              onPress={() => setLanguageModalVisible(false)}
              style={[
                styles.saveButton,
                {
                  backgroundColor: colors.primary,
                },
              ]}
            >
              <Text style={styles.saveButtonText}>Done</Text>
            </Pressable>
          </View>
        </View>
      </Modal>

      <Modal
        visible={avatarViewer !== null}
        animationType="fade"
        presentationStyle="fullScreen"
        onRequestClose={() => setAvatarViewer(null)}
        statusBarTranslucent
      >
        <View
          style={{
            flex: 1,
            backgroundColor: "#08090C",
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          {avatarViewer ? (
            <Image
              source={{ uri: avatarViewer.uri }}
              style={{ width: "100%", height: "100%" }}
              resizeMode="contain"
            />
          ) : null}
          <Pressable
            onPress={() => setAvatarViewer(null)}
            hitSlop={12}
            accessibilityRole="button"
            accessibilityLabel="Close profile picture"
            style={{
              position: "absolute",
              top: insets.top + 10,
              right: 18,
              width: 42,
              height: 42,
              borderRadius: 22,
              alignItems: "center",
              justifyContent: "center",
              backgroundColor: "rgba(0,0,0,0.55)",
            }}
          >
            <Ionicons name="close" size={25} color="#FFFFFF" />
          </Pressable>
          {avatarViewer?.label ? (
            <Text
              numberOfLines={1}
              style={{
                position: "absolute",
                bottom: insets.bottom + 18,
                color: "#FFFFFF",
                fontSize: 12,
                fontWeight: "700",
              }}
            >
              {avatarViewer.label}
            </Text>
          ) : null}
        </View>
      </Modal>

      <Modal
        visible={collectionModal !== null}
        transparent
        animationType="slide"
        onRequestClose={() => setCollectionModal(null)}
      >
        <View style={styles.modalRoot}>
          <Pressable
            style={styles.modalBackdrop}
            onPress={() => setCollectionModal(null)}
            accessibilityRole="button"
            accessibilityLabel="Close saved and hidden posts"
          />
          <View
            style={{
              position: "absolute",
              left: 0,
              right: 0,
              bottom: 0,
              maxHeight: "84%",
              minHeight: "42%",
              backgroundColor: colors.surface,
              borderTopLeftRadius: 22,
              borderTopRightRadius: 22,
              borderWidth: StyleSheet.hairlineWidth,
              borderColor: colors.border,
              paddingBottom: Math.max(insets.bottom, 12),
            }}
          >
            <View
              style={{
                width: 38,
                height: 4,
                borderRadius: 3,
                backgroundColor: colors.border,
                alignSelf: "center",
                marginTop: 10,
                marginBottom: 14,
              }}
            />
            <View
              style={{
                paddingHorizontal: 18,
                paddingBottom: 12,
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "space-between",
                borderBottomWidth: StyleSheet.hairlineWidth,
                borderBottomColor: colors.divider,
              }}
            >
              <View>
                <Text
                  style={{
                    color: colors.textPrimary,
                    fontSize: 17,
                    fontWeight: "800",
                  }}
                >
                  {collectionModal === "saved" ? "Saved Posts" : "Hidden Posts"}
                </Text>
                <Text
                  style={{
                    color: colors.textSecondary,
                    fontSize: 11.5,
                    marginTop: 3,
                  }}
                >
                  {collectionModal === "saved"
                    ? "Posts you have saved"
                    : "Posts hidden from your profile feed"}
                </Text>
              </View>
              <Pressable onPress={() => setCollectionModal(null)} hitSlop={10}>
                <Ionicons name="close" size={23} color={colors.textSecondary} />
              </Pressable>
            </View>
            <View
              style={{
                flexDirection: "row",
                marginHorizontal: 16,
                marginTop: 12,
                marginBottom: 4,
                padding: 3,
                borderRadius: 11,
                backgroundColor: colors.background,
                gap: 4,
              }}
            >
              {(["saved", "hidden"] as const).map((kind) => {
                const selected = collectionModal === kind;
                return (
                  <Pressable
                    key={kind}
                    accessibilityRole="tab"
                    accessibilityState={{ selected }}
                    onPress={() => void openPostCollection(kind)}
                    style={{
                      flex: 1,
                      minHeight: 36,
                      borderRadius: 8,
                      alignItems: "center",
                      justifyContent: "center",
                      backgroundColor: selected
                        ? colors.surface
                        : "transparent",
                    }}
                  >
                    <Text
                      style={{
                        color: selected
                          ? colors.textPrimary
                          : colors.textSecondary,
                        fontSize: 12,
                        fontWeight: selected ? "800" : "600",
                      }}
                    >
                      {kind === "saved" ? "Saved" : "Hidden"}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
            {collectionLoading ? (
              <View style={{ padding: 30, alignItems: "center", gap: 8 }}>
                <ActivityIndicator color={colors.primary} />
                <Text style={{ color: colors.textSecondary, fontSize: 12 }}>
                  Loading posts…
                </Text>
              </View>
            ) : collectionRows.length ? (
              <ScrollView
                style={{ flex: 1, minHeight: 0 }}
                nestedScrollEnabled
                showsVerticalScrollIndicator
                keyboardShouldPersistTaps="handled"
                contentContainerStyle={{
                  paddingHorizontal: 16,
                  paddingTop: 8,
                  paddingBottom: 22,
                }}
              >
                {collectionRows.map((row) => (
                  <View
                    key={row.id}
                    style={{
                      flexDirection: "row",
                      alignItems: "center",
                      paddingVertical: 12,
                      borderBottomWidth: StyleSheet.hairlineWidth,
                      borderBottomColor: colors.divider,
                      gap: 10,
                    }}
                  >
                    <Pressable
                      onPress={() => {
                        const openPost = () => {
                          setCollectionModal(null);
                          router.push({
                            pathname: "/(app)/(tabs)/for-you",
                            params: { postId: row.id },
                          } as never);
                        };
                        if (collectionModal === "hidden") {
                          Alert.alert(
                            "This post is hidden",
                            "Unhide this post before opening it in the feed?",
                            [
                              { text: "Cancel", style: "cancel" },
                              {
                                text: "Unhide and open",
                                onPress: () => {
                                  void removePostFromCollection(
                                    "hidden",
                                    row.id,
                                  ).then((removed) => {
                                    if (removed) openPost();
                                  });
                                },
                              },
                            ],
                          );
                        } else {
                          openPost();
                        }
                      }}
                      style={{
                        flex: 1,
                        minWidth: 0,
                        flexDirection: "row",
                        alignItems: "center",
                        gap: 10,
                      }}
                    >
                      {row.avatarUrl ? (
                        <Image
                          source={{ uri: row.avatarUrl }}
                          style={{
                            width: 38,
                            height: 38,
                            borderRadius: 19,
                            backgroundColor: colors.disabledBackground,
                          }}
                        />
                      ) : (
                        <View
                          style={{
                            width: 38,
                            height: 38,
                            borderRadius: 19,
                            backgroundColor: colors.disabledBackground,
                            alignItems: "center",
                            justifyContent: "center",
                          }}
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
                          style={{
                            color: colors.textPrimary,
                            fontSize: 12.5,
                            fontWeight: "700",
                          }}
                        >
                          {row.authorName}
                          {row.username ? ` · @${row.username}` : ""}
                        </Text>
                        <Text
                          numberOfLines={2}
                          style={{
                            color: colors.textSecondary,
                            fontSize: 11.5,
                            lineHeight: 16,
                            marginTop: 3,
                          }}
                        >
                          {row.body ||
                            (row.mediaType?.includes("video")
                              ? "Video post"
                              : row.mediaType?.includes("audio")
                                ? "Voice post"
                                : "Post")}
                        </Text>
                      </View>
                      {row.mediaUrl ? (
                        row.mediaType?.toLowerCase().includes("video") ? (
                          <View
                            style={{
                              width: 48,
                              height: 48,
                              borderRadius: 7,
                              backgroundColor: colors.disabledBackground,
                              alignItems: "center",
                              justifyContent: "center",
                            }}
                          >
                            <Ionicons
                              name="play-circle"
                              size={23}
                              color={colors.textSecondary}
                            />
                          </View>
                        ) : row.mediaType?.toLowerCase().includes("audio") ? (
                          <View
                            style={{
                              width: 48,
                              height: 48,
                              borderRadius: 7,
                              backgroundColor: colors.disabledBackground,
                              alignItems: "center",
                              justifyContent: "center",
                            }}
                          >
                            <Ionicons
                              name="mic-outline"
                              size={21}
                              color={colors.textSecondary}
                            />
                          </View>
                        ) : (
                          <Image
                            source={{ uri: row.mediaUrl }}
                            style={{
                              width: 48,
                              height: 48,
                              borderRadius: 7,
                              backgroundColor: colors.disabledBackground,
                            }}
                            resizeMode="cover"
                          />
                        )
                      ) : null}
                    </Pressable>
                    <Pressable
                      onPress={() =>
                        collectionModal &&
                        void removePostFromCollection(collectionModal, row.id)
                      }
                      hitSlop={8}
                      accessibilityRole="button"
                      accessibilityLabel={
                        collectionModal === "saved"
                          ? "Remove saved post"
                          : "Unhide post"
                      }
                      style={{
                        width: 34,
                        height: 34,
                        alignItems: "center",
                        justifyContent: "center",
                        borderRadius: 17,
                        backgroundColor: colors.background,
                      }}
                    >
                      <Ionicons
                        name={
                          collectionModal === "saved"
                            ? "bookmark"
                            : "eye-outline"
                        }
                        size={17}
                        color={colors.primary}
                      />
                    </Pressable>
                  </View>
                ))}
              </ScrollView>
            ) : (
              <View style={{ padding: 28, alignItems: "center", gap: 8 }}>
                <Ionicons
                  name={
                    collectionModal === "saved"
                      ? "bookmark-outline"
                      : "eye-off-outline"
                  }
                  size={30}
                  color={colors.textSecondary}
                />
                <Text
                  style={{
                    color: colors.textPrimary,
                    fontSize: 13,
                    fontWeight: "700",
                  }}
                >
                  {collectionModal === "saved"
                    ? "No saved posts"
                    : "No hidden posts"}
                </Text>
                <Text
                  style={{
                    color: colors.textSecondary,
                    fontSize: 11.5,
                    textAlign: "center",
                  }}
                >
                  {collectionModal === "saved"
                    ? "Posts you save will appear here."
                    : "Posts you hide will appear here, where you can restore them."}
                </Text>
              </View>
            )}
          </View>
        </View>
      </Modal>

      <ProfilePostMediaViewer
        visible={mediaViewer !== null}
        post={
          data.posts.find((post) => post.id === mediaViewer?.postId) ?? null
        }
        initialIndex={mediaViewer?.index ?? 0}
        autoPlay={mediaViewer?.autoPlay ?? false}
        colors={colors}
        onClose={() => setMediaViewer(null)}
        onShareMedia={shareProfileMedia}
        onDownloadMedia={downloadProfileMedia}
        allowVideoDownload={data.profile.allow_video_downloads !== false}
        isOnline={isOnline}
        retryVersion={mediaRetryVersion}
        connectivityNotice={connectivityNotice}
        onVideoOptions={(item) => {
          Alert.alert(
            "Video options",
            "Choose what you want to do with this video.",
            [
              {
                text: "Share video",
                onPress: () =>
                  void shareProfileMedia(item.url, item.mediaType, item.path),
              },
              {
                text: "Copy video link",
                onPress: () => {
                  void Clipboard.setStringAsync(item.url).then(() =>
                    Alert.alert(
                      "Link copied",
                      "The video link has been copied.",
                    ),
                  );
                },
              },
              { text: "Cancel", style: "cancel" },
            ],
          );
        }}
      />

      <Modal
        visible={likesModalPostId !== null}
        transparent
        animationType="slide"
        onRequestClose={() => setLikesModalPostId(null)}
      >
        <View style={styles.modalRoot}>
          <Pressable
            style={styles.modalBackdrop}
            onPress={() => setLikesModalPostId(null)}
            accessibilityRole="button"
            accessibilityLabel="Close likes list"
          />
          <View
            style={[
              styles.editSheet,
              { backgroundColor: colors.surface, maxHeight: "82%" },
            ]}
          >
            <View style={styles.sheetHeader}>
              <View>
                <Text
                  style={[styles.sheetTitle, { color: colors.textPrimary }]}
                >
                  People who liked this post
                </Text>
                <Text
                  style={[
                    styles.peopleCountHint,
                    { color: colors.textSecondary },
                  ]}
                >
                  {(
                    data.posts.find((post) => post.id === likesModalPostId)
                      ?.likes ?? 0
                  ).toLocaleString()}{" "}
                  likes
                </Text>
              </View>
              <Pressable onPress={() => setLikesModalPostId(null)} hitSlop={10}>
                <Ionicons name="close" size={24} color={colors.textSecondary} />
              </Pressable>
            </View>
            {profileLikePeople.length ? (
              <ScrollView
                showsVerticalScrollIndicator={false}
                contentContainerStyle={{ paddingBottom: 18 }}
                onScroll={(event) => {
                  const { contentOffset, contentSize, layoutMeasurement } =
                    event.nativeEvent;
                  const nearBottom =
                    contentOffset.y + layoutMeasurement.height >=
                    contentSize.height - 100;
                  if (
                    nearBottom &&
                    profileLikesHasMore &&
                    !profileLikesLoading &&
                    likesModalPostId
                  ) {
                    void loadProfileLikesPage(
                      likesModalPostId,
                      profileLikesOffset,
                    );
                  }
                }}
                scrollEventThrottle={250}
              >
                {profileLikePeople.map((person) => (
                  <Pressable
                    key={person.id}
                    disabled={blockedUserIdsRef.current.has(person.id)}
                    onPress={() => {
                      setLikesModalPostId(null);
                      openCommentAuthorProfile(person.id);
                    }}
                    style={[
                      styles.personRow,
                      { borderBottomColor: colors.divider },
                    ]}
                  >
                    <Pressable
                      disabled={
                        !person.avatarUrl ||
                        blockedUserIdsRef.current.has(person.id)
                      }
                      onPress={(event) => {
                        event.stopPropagation();
                        if (person.avatarUrl) {
                          openAvatarViewer(
                            person.avatarUrl,
                            `${person.name}'s profile picture`,
                          );
                        }
                      }}
                      accessibilityRole="button"
                      accessibilityLabel={`View ${person.name}'s profile picture`}
                      style={({ pressed }) => ({ opacity: pressed ? 0.82 : 1 })}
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
                    <View style={styles.personInfo}>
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
                          @{person.username}
                        </Text>
                      ) : null}
                    </View>
                    <Ionicons name="heart" size={18} color="#E05272" />
                  </Pressable>
                ))}
                {profileLikesLoading ? (
                  <View style={styles.peopleLoading}>
                    <ActivityIndicator color={colors.primary} />
                  </View>
                ) : profileLikesHasMore ? (
                  <Pressable
                    onPress={() =>
                      likesModalPostId &&
                      void loadProfileLikesPage(
                        likesModalPostId,
                        profileLikesOffset,
                      )
                    }
                    style={{ paddingVertical: 15, alignItems: "center" }}
                  >
                    <Text style={{ color: colors.primary, fontWeight: "700" }}>
                      Load more
                    </Text>
                  </Pressable>
                ) : null}
              </ScrollView>
            ) : profileLikesLoading ? (
              <View style={styles.peopleLoading}>
                <ActivityIndicator color={colors.primary} />
                <Text
                  style={[
                    styles.peopleLoadingText,
                    { color: colors.textSecondary },
                  ]}
                >
                  Loading likes…
                </Text>
              </View>
            ) : (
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
              styles.editSheet,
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
            <View style={styles.sheetHeader}>
              <View>
                <Text
                  style={[
                    styles.sheetTitle,
                    {
                      color: colors.textPrimary,
                    },
                  ]}
                >
                  {peopleModal === "followers" ? "Followers" : "Following"}
                </Text>

                <Text
                  style={[
                    styles.peopleCountHint,
                    {
                      color: colors.textSecondary,
                    },
                  ]}
                >
                  {peopleList.length}
                  {peopleHasMore ? "+" : ""} people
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
                    styles.peopleLoadingText,
                    {
                      color: colors.textSecondary,
                    },
                  ]}
                >
                  Loading…
                </Text>
              </View>
            ) : peopleList.length ? (
              <ScrollView
                style={{ flex: 1, minHeight: 0 }}
                nestedScrollEnabled
                keyboardShouldPersistTaps="handled"
                showsVerticalScrollIndicator
                contentContainerStyle={{
                  paddingBottom: 22,
                  flexGrow: 1,
                }}
              >
                {peopleList.map((person) => (
                  <Pressable
                    key={person.id}
                    disabled={blockedUserIdsRef.current.has(person.id)}
                    accessibilityRole="button"
                    accessibilityLabel={`Open ${person.name}'s profile`}
                    onPress={() => {
                      setPeopleModal(null);
                      openCommentAuthorProfile(person.id);
                    }}
                    style={[
                      styles.personRow,
                      {
                        borderBottomColor: colors.divider,
                      },
                    ]}
                  >
                    <Pressable
                      disabled={
                        !person.avatarUrl ||
                        blockedUserIdsRef.current.has(person.id)
                      }
                      onPress={(event) => {
                        event.stopPropagation();
                        if (person.avatarUrl) {
                          openAvatarViewer(
                            person.avatarUrl,
                            `${person.name}'s profile picture`,
                          );
                        }
                      }}
                      accessibilityRole="button"
                      accessibilityLabel={`View ${person.name}'s profile picture`}
                      style={({ pressed }) => ({ opacity: pressed ? 0.82 : 1 })}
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

                    <View style={styles.personInfo}>
                      <Text
                        numberOfLines={1}
                        style={[
                          styles.personName,
                          {
                            color: colors.textPrimary,
                          },
                        ]}
                      >
                        {person.name}
                      </Text>

                      {person.username ? (
                        <Text
                          numberOfLines={1}
                          style={[
                            styles.personUsername,
                            {
                              color: colors.textSecondary,
                            },
                          ]}
                        >
                          @{person.username}
                        </Text>
                      ) : null}
                    </View>

                    <Ionicons
                      name="chevron-forward"
                      size={19}
                      color={colors.textSecondary}
                    />
                  </Pressable>
                ))}
                {peopleHasMore ? (
                  <Pressable
                    disabled={peopleLoadingMore}
                    onPress={loadMorePeople}
                    accessibilityRole="button"
                    accessibilityLabel="Load more people"
                    style={{
                      minHeight: 48,
                      marginTop: 8,
                      alignItems: "center",
                      justifyContent: "center",
                      flexDirection: "row",
                      gap: 8,
                    }}
                  >
                    {peopleLoadingMore ? (
                      <ActivityIndicator size="small" color={colors.primary} />
                    ) : null}
                    <Text
                      style={{
                        color: colors.primary,
                        fontSize: 12.5,
                        fontWeight: "700",
                      }}
                    >
                      {peopleLoadingMore ? "Loading…" : "Load more"}
                    </Text>
                  </Pressable>
                ) : null}
              </ScrollView>
            ) : (
              <View style={styles.peopleEmpty}>
                <Ionicons
                  name="people-outline"
                  size={40}
                  color={colors.textSecondary}
                />

                <Text
                  style={[
                    styles.emptyTitle,
                    {
                      color: colors.textPrimary,
                    },
                  ]}
                >
                  {peopleModal === "followers"
                    ? "No followers yet"
                    : "Not following anyone yet"}
                </Text>

                <Text
                  style={[
                    styles.emptyDescription,
                    {
                      color: colors.textSecondary,
                    },
                  ]}
                >
                  {peopleModal === "followers"
                    ? "People who follow you will appear here."
                    : "People you follow will appear here."}
                </Text>
                {peopleHasMore ? (
                  <Pressable
                    onPress={loadMorePeople}
                    disabled={peopleLoadingMore}
                    style={{
                      minHeight: 42,
                      flexDirection: "row",
                      alignItems: "center",
                      gap: 8,
                      paddingHorizontal: 14,
                    }}
                  >
                    {peopleLoadingMore ? (
                      <ActivityIndicator color={colors.primary} size="small" />
                    ) : null}
                    <Text
                      style={{
                        color: colors.primary,
                        fontSize: 12,
                        fontWeight: "700",
                      }}
                    >
                      {peopleLoadingMore ? "Loading…" : "Load more"}
                    </Text>
                  </Pressable>
                ) : null}
              </View>
            )}
          </View>
        </View>
      </Modal>
    </SafeAreaView>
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

  if (!onPress) {
    return <View style={styles.stat}>{content}</View>;
  }

  return (
    <Pressable onPress={onPress} style={styles.stat}>
      {content}
    </Pressable>
  );
}

function PostVideo({ uri, colors }: { uri: string; colors: ThemeColors }) {
  const player = useVideoPlayer(uri);

  return (
    <View
      style={[
        styles.postMedia,
        {
          backgroundColor: colors.disabledBackground,
        },
      ]}
    >
      <VideoView
        player={player}
        style={styles.postVideo}
        contentFit="cover"
        nativeControls
      />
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
  onViewAvatar,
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
  onViewAvatar: (uri: string, name: string) => void;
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
                @{node.authorUsername.replace(/^@+/, "")}
              </Text>
            ) : null}
          </View>

          <ExpandableProfileCommentText
            comment={node}
            colors={colors}
            onHashtagPress={onHashtagPress}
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

          <View style={styles.commentBottomRow}>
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
                    fontSize: 10.5,
                    fontWeight: "600",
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
                    fontSize: 10.5,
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

            {/* Keep Like + count + Reply + menu on one baseline. Reaction stack sits below Like. */}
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
                    {formatCompactCount(node.likes)}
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
          onViewAvatar={onViewAvatar}
          isBlocked={isBlocked}
          onHashtagPress={onHashtagPress}
        />
      ))}
    </View>
  );
}

function ProfileRichText({
  value,
  style,
  colors,
  onHashtagPress,
  numberOfLines,
}: {
  value: string;
  style: any;
  colors: ThemeColors;
  onHashtagPress: (tag: string) => void;
  numberOfLines?: number;
}) {
  const pattern =
    /(https?:\/\/[^\s<>]+|www\.[^\s<>]+|(?:[A-Za-z0-9-]+\.)+[A-Za-z]{2,}(?:\/[^\s<>]*)?|#[A-Za-z0-9_]+|@[A-Za-z0-9_]{2,30})/gi;
  const parts = value.split(pattern);
  let partCursor = 0;
  return (
    <Text style={style} numberOfLines={numberOfLines}>
      {parts.map((part, index) => {
        if (!part) return null;
        const partPosition = value.indexOf(part, partCursor);
        partCursor =
          partPosition >= 0 ? partPosition + part.length : partCursor;
        if (/^@[A-Za-z0-9_]{2,30}$/.test(part)) {
          const previous = partPosition > 0 ? value[partPosition - 1] : "";
          if (/[A-Za-z0-9._%+-]/.test(previous))
            return <Text key={`${index}-plain`}>{part}</Text>;
          return (
            <Text
              key={`${index}-${part}`}
              style={{ color: colors.primary, fontWeight: "700" }}
            >
              {part}
            </Text>
          );
        }
        if (/^#[A-Za-z0-9_]+$/.test(part)) {
          return (
            <Text
              key={`${index}-${part}`}
              style={{ color: colors.primary, textDecorationLine: "underline" }}
              onPress={() => onHashtagPress(part.slice(1))}
            >
              {part}
            </Text>
          );
        }
        if (
          /^(https?:\/\/|www\.)/i.test(part) ||
          /^(?:[A-Za-z0-9-]+\.)+[A-Za-z]{2,}/i.test(part)
        ) {
          const trailing = part.match(/[.,!?;:)]*$/)?.[0] ?? "";
          const visible = trailing ? part.slice(0, -trailing.length) : part;
          return (
            <Text key={`${index}-${part}`}>
              <Text
                style={{
                  color: colors.primary,
                  textDecorationLine: "underline",
                }}
                onPress={() => {
                  const url = /^https?:\/\//i.test(visible)
                    ? visible
                    : `https://${visible}`;
                  void openExternalUrl(url, "[1Go Profile]");
                }}
              >
                {visible}
              </Text>
              {trailing}
            </Text>
          );
        }
        return <Text key={`${index}-text`}>{part}</Text>;
      })}
    </Text>
  );
}

function ProfileMediaWaitingPlaceholder({
  colors,
  isOnline,
  style,
  dark = false,
}: {
  colors: ThemeColors;
  isOnline: boolean;
  style?: any;
  dark?: boolean;
}) {
  return (
    <View
      style={[
        {
          minHeight: 140,
          width: "100%",
          flex: 1,
          alignItems: "center",
          justifyContent: "center",
          paddingHorizontal: 16,
          backgroundColor: dark ? "#17191E" : colors.disabledBackground,
        },
        style,
      ]}
    >
      <ActivityIndicator
        size="small"
        color={dark ? "#FFFFFF" : colors.primary}
      />
      <Text
        style={{
          color: dark ? "#FFFFFF" : colors.textSecondary,
          fontSize: 11,
          fontWeight: "600",
          textAlign: "center",
          marginTop: 8,
        }}
      >
        {isOnline ? "Loading media…" : "Waiting for connection…"}
      </Text>
    </View>
  );
}

function ProfileMediaImage({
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
  const [requestVersion, setRequestVersion] = useState(0);
  const failedRequestRef = useRef(false);
  const lastRetryVersionRef = useRef(retryVersion);

  useEffect(() => {
    setLoading(true);
    failedRequestRef.current = false;
    setRequestVersion(0);
    lastRetryVersionRef.current = retryVersion;
  }, [uri]);

  useEffect(() => {
    if (lastRetryVersionRef.current === retryVersion) return;
    lastRetryVersionRef.current = retryVersion;
    if (failedRequestRef.current && uri) {
      failedRequestRef.current = false;
      setLoading(true);
      setRequestVersion((value) => value + 1);
    }
  }, [retryVersion, uri]);

  if (!uri) {
    return (
      <ProfileMediaWaitingPlaceholder
        colors={colors}
        isOnline={isOnline}
        style={style}
      />
    );
  }

  return (
    <View style={[style, { overflow: "hidden", position: "relative" }]}>
      <Image
        key={`${uri}:${requestVersion}`}
        source={{ uri }}
        style={StyleSheet.absoluteFill}
        resizeMode={resizeMode}
        fadeDuration={0}
        onLoad={(event) => {
          setLoading(false);
          failedRequestRef.current = false;
          onLoad?.(event);
        }}
        onError={() => {
          // Keep the media slot in place. Reconnection refreshes signed URLs and
          // increments retryVersion so only failed images are requested again.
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

function ProfilePostVideo({
  uri,
  colors,
  isActive,
  onExpand,
  isOnline = true,
  retryVersion = 0,
}: {
  uri: string;
  colors: ThemeColors;
  isActive: boolean;
  onExpand: (wasPlaying: boolean) => void;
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
    setFirstFrameRendered(false);
    setRetryingAfterReconnect(false);
    retryAttemptVersionRef.current = -1;
  }, [uri]);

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
                "[1Go Profile] Video position restore deferred:",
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
        "[1Go Profile] Video retry after reconnect failed:",
        retryError,
      );
      setRetryingAfterReconnect(false);
    });
  }, [isOnline, isPlaying, player, playerStatus, retryVersion, uri]);

  useEffect(() => {
    if (!isActive) player.pause();
  }, [isActive, player]);

  const availableWidth = Math.max(1, containerWidth || windowWidth);
  const frameHeight = Math.min(440, availableWidth / aspectRatio);
  const frameWidth = Math.min(availableWidth, frameHeight * aspectRatio);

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
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Play video"
            onPress={() => player.play()}
            style={styles.videoPlayOverlay}
            hitSlop={8}
          >
            <Ionicons name="play-circle" size={60} color="#FFFFFF" />
          </Pressable>
        ) : !firstFrameRendered || !isOnline || retryingAfterReconnect ? (
          <View pointerEvents="none" style={styles.videoLoadingOverlay}>
            <ActivityIndicator size="small" color="#FFFFFF" />
          </View>
        ) : !isPlaying ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Play video"
            onPress={() => player.play()}
            style={styles.videoPlayOverlay}
            hitSlop={8}
          >
            <Ionicons name="play-circle" size={60} color="#FFFFFF" />
          </Pressable>
        ) : null}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Open video preview"
          onPress={() => onExpand(isPlaying)}
          style={styles.videoExpandButton}
          hitSlop={8}
        >
          <Ionicons name="expand-outline" size={18} color="#FFFFFF" />
        </Pressable>
      </View>
    </View>
  );
}

function ProfileVideoThumbnailTile({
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
    setFirstFrameRendered(false);
    setRetryingAfterReconnect(false);
    retryAttemptVersionRef.current = -1;
  }, [uri]);

  useEffect(() => {
    player.muted = true;
    const statusSubscription = player.addListener("statusChange", (event) => {
      setPlayerStatus(event.status);
      if (event.status === "readyToPlay") setRetryingAfterReconnect(false);
      if (event.status === "error") setRetryingAfterReconnect(false);
    });
    setPlayerStatus(player.status);
    return () => statusSubscription.remove();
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
      console.warn("[1Go Profile] Video thumbnail retry failed:", retryError);
      setRetryingAfterReconnect(false);
    });
  }, [isOnline, player, playerStatus, retryVersion, uri]);

  return (
    <View
      pointerEvents="none"
      style={{
        width: "100%",
        height: "100%",
        alignItems: "center",
        justifyContent: "center",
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

function AdaptiveProfileMediaTile({
  item,
  index,
  total,
  colors,
  onPress,
  moreCount = 0,
  isOnline = true,
  retryVersion = 0,
}: {
  item: ProfilePostMediaItem;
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
  const isMultiMedia = total > 1;
  const [aspectRatio, setAspectRatio] = useState(
    isMultiMedia ? 1 : isAudio ? 2.35 : isVideo ? 16 / 9 : 4 / 5,
  );
  useEffect(() => {
    setAspectRatio(
      isMultiMedia ? 1 : isAudio ? 2.35 : isVideo ? 16 / 9 : 4 / 5,
    );
  }, [isAudio, isMultiMedia, isVideo, item.url]);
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
      {isVideo ? (
        item.url ? (
          <ProfileVideoThumbnailTile
            uri={item.url}
            isOnline={isOnline}
            retryVersion={retryVersion}
          />
        ) : (
          <ProfileMediaWaitingPlaceholder
            colors={colors}
            isOnline={isOnline}
            dark
          />
        )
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
        <ProfileMediaImage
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
            if (imageWidth > 0 && imageHeight > 0) {
              setAspectRatio(
                Math.max(0.55, Math.min(2.1, imageWidth / imageHeight)),
              );
            }
          }}
        />
      )}
      {moreCount > 0 ? (
        <View
          pointerEvents="none"
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          style={[styles.moreMediaOverlay, { zIndex: 3, elevation: 3 }]}
        >
          <Text style={styles.moreMediaText}>+{moreCount}</Text>
        </View>
      ) : null}
    </Pressable>
  );
}

function ProfilePostMediaGrid({
  items,
  colors,
  onPress,
  isOnline = true,
  retryVersion = 0,
}: {
  items: ProfilePostMediaItem[];
  colors: ThemeColors;
  onPress: (index: number) => void;
  isOnline?: boolean;
  retryVersion?: number;
}) {
  if (!items.length) return null;
  const visibleItems = items.slice(0, 4);
  const hiddenItemCount = Math.max(0, items.length - visibleItems.length);
  const lastVisibleIndex = visibleItems.length - 1;
  return (
    <View
      style={{
        marginTop: 10,
        width: "100%",
        flexDirection: "row",
        flexWrap: "wrap",
        justifyContent: "space-between",
        rowGap: 2,
        backgroundColor: colors.background,
      }}
    >
      {visibleItems.map((item, index) => (
        <AdaptiveProfileMediaTile
          key={item.id || `${item.path}-${index}`}
          item={item}
          index={index}
          total={items.length}
          colors={colors}
          onPress={onPress}
          isOnline={isOnline}
          retryVersion={retryVersion}
          moreCount={index === lastVisibleIndex ? hiddenItemCount : 0}
        />
      ))}
    </View>
  );
}

function ProfileViewerVideo({
  uri,
  autoPlay = false,
  onPlayingChange,
  isOnline = true,
  retryVersion = 0,
}: {
  uri: string;
  autoPlay?: boolean;
  onPlayingChange: (playing: boolean) => void;
  isOnline?: boolean;
  retryVersion?: number;
}) {
  const player = useVideoPlayer(uri);
  const autoPlayAttemptedRef = useRef(false);
  const [playerStatus, setPlayerStatus] = useState(player.status);
  const [isPlaying, setIsPlaying] = useState(Boolean(player.playing));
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
    setFirstFrameRendered(false);
    setRetryingAfterReconnect(false);
    retryAttemptVersionRef.current = -1;
  }, [uri]);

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
                "[1Go Profile] Viewer video position restore deferred:",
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
        const nextPlaying = Boolean(event.isPlaying);
        setIsPlaying(nextPlaying);
        onPlayingChange(nextPlaying);
      },
    );
    setPlayerStatus(player.status);
    setIsPlaying(Boolean(player.playing));
    onPlayingChange(Boolean(player.playing));
    startPlaybackWhenReady(player.status);
    return () => {
      statusSubscription.remove();
      playbackSubscription.remove();
    };
  }, [player, autoPlay, onPlayingChange]);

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
      console.warn("[1Go Profile] Viewer video retry failed:", retryError);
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

function ProfilePostMediaViewer({
  visible,
  post,
  initialIndex,
  autoPlay = false,
  colors,
  onClose,
  onShareMedia,
  onDownloadMedia,
  allowVideoDownload,
  onVideoOptions,
  isOnline = true,
  retryVersion = 0,
  connectivityNotice = null,
}: {
  visible: boolean;
  post: PostItem | null;
  initialIndex: number;
  autoPlay?: boolean;
  colors: ThemeColors;
  onClose: () => void;
  onShareMedia: (
    uri: string,
    mediaType: string | null,
    path: string | null,
  ) => void;
  onDownloadMedia: (
    uri: string,
    mediaType: string | null,
    path: string | null,
  ) => void;
  allowVideoDownload: boolean;
  onVideoOptions: (item: ProfilePostMediaItem) => void;
  isOnline?: boolean;
  retryVersion?: number;
  connectivityNotice?: { kind: "offline" | "online"; message: string } | null;
}) {
  const { width, height } = useWindowDimensions();
  const scrollRef = useRef<ScrollView | null>(null);
  const [activeIndex, setActiveIndex] = useState(initialIndex);
  const [activeVideoPlaying, setActiveVideoPlaying] = useState(false);
  const media = post?.mediaItems ?? [];
  const active = media[activeIndex] ?? null;
  useEffect(() => {
    if (!visible) return;
    setActiveIndex(initialIndex);
    setActiveVideoPlaying(false);
    requestAnimationFrame(() =>
      scrollRef.current?.scrollTo({ x: width * initialIndex, animated: false }),
    );
  }, [visible, initialIndex, post?.id, width]);
  if (!visible || !post) return null;
  return (
    <Modal
      visible={visible}
      animationType="fade"
      presentationStyle="fullScreen"
      onRequestClose={onClose}
      statusBarTranslucent
    >
      <View style={{ flex: 1, backgroundColor: "#08090C" }}>
        <View
          style={{
            height: 58,
            paddingHorizontal: 16,
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
          }}
        >
          <Pressable onPress={onClose} hitSlop={10}>
            <Ionicons name="close" size={27} color="#FFFFFF" />
          </Pressable>
          <Text style={{ color: "#FFFFFF", fontWeight: "700" }}>
            {activeIndex + 1} / {media.length}
          </Text>
          {active?.mediaType?.toLowerCase().includes("video") ? (
            <View
              style={{ flexDirection: "row", alignItems: "center", gap: 18 }}
            >
              {allowVideoDownload && activeVideoPlaying ? (
                <Pressable
                  onPress={() =>
                    onDownloadMedia(active.url, active.mediaType, active.path)
                  }
                  hitSlop={10}
                  accessibilityRole="button"
                  accessibilityLabel="Download playing video"
                >
                  <Ionicons name="download-outline" size={23} color="#FFFFFF" />
                </Pressable>
              ) : null}
              <Pressable
                onPress={() => onVideoOptions(active)}
                hitSlop={10}
                accessibilityLabel="Video options"
              >
                <Ionicons name="ellipsis-vertical" size={24} color="#FFFFFF" />
              </Pressable>
            </View>
          ) : active?.mediaType?.toLowerCase().includes("audio") ? (
            <View style={{ width: 28, height: 28 }} />
          ) : (
            <View
              style={{ flexDirection: "row", alignItems: "center", gap: 18 }}
            >
              <Pressable
                onPress={() =>
                  active &&
                  onDownloadMedia(active.url, active.mediaType, active.path)
                }
                hitSlop={10}
                accessibilityRole="button"
                accessibilityLabel="Download picture"
              >
                <Ionicons name="download-outline" size={23} color="#FFFFFF" />
              </Pressable>
              <Pressable
                onPress={() =>
                  active &&
                  onShareMedia(active.url, active.mediaType, active.path)
                }
                hitSlop={10}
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
          onMomentumScrollEnd={(event) =>
            setActiveIndex(
              Math.max(
                0,
                Math.min(
                  media.length - 1,
                  Math.round(event.nativeEvent.contentOffset.x / width),
                ),
              ),
            )
          }
          style={{ flex: 1 }}
        >
          {media.map((item, index) => (
            <View
              key={item.id}
              style={{
                width,
                height: height - 110,
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              {item.mediaType?.toLowerCase().includes("video") ? (
                index === activeIndex ? (
                  item.url ? (
                    <ProfileViewerVideo
                      uri={item.url}
                      autoPlay={autoPlay && index === activeIndex}
                      onPlayingChange={setActiveVideoPlaying}
                      isOnline={isOnline}
                      retryVersion={retryVersion}
                    />
                  ) : (
                    <ProfileMediaWaitingPlaceholder
                      colors={colors}
                      isOnline={isOnline}
                      dark
                      style={{ height: "100%" }}
                    />
                  )
                ) : (
                  <Ionicons
                    name="play-circle-outline"
                    size={54}
                    color="#FFFFFF"
                  />
                )
              ) : item.mediaType?.toLowerCase().includes("audio") ? (
                index === activeIndex ? (
                  <View
                    style={{
                      width: Math.max(280, width - 40),
                      paddingHorizontal: 8,
                    }}
                  >
                    {item.url ? (
                      <AudioClipPlayer
                        uri={item.url}
                        colors={colors}
                        isOnline={isOnline}
                      />
                    ) : (
                      <ProfileMediaWaitingPlaceholder
                        colors={colors}
                        isOnline={isOnline}
                        dark
                      />
                    )}
                  </View>
                ) : (
                  <Ionicons
                    name="mic-circle-outline"
                    size={64}
                    color="#FFFFFF"
                  />
                )
              ) : (
                <ProfileMediaImage
                  uri={item.url}
                  colors={colors}
                  isOnline={isOnline}
                  retryVersion={retryVersion}
                  style={{ width, height: height - 130 }}
                  resizeMode="contain"
                />
              )}
            </View>
          ))}
        </ScrollView>
        <View style={{ padding: 14, alignItems: "center" }}>
          <Text
            numberOfLines={1}
            style={{ color: "#FFFFFF", fontWeight: "700" }}
          >
            {post.body || "Post media"}
          </Text>
        </View>
        {connectivityNotice ? (
          <ProfileConnectivityNoticeView
            notice={connectivityNotice}
            bottomOffset={22}
          />
        ) : null}
      </View>
    </Modal>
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
  profile,
  avatarUrl,
  onOpenProfile,
  onViewAvatar,
  colors,
  onLike,
  onShowLikes,
  onComment,
  onShare,
  onOptions,
  onOpenMedia,
  isActiveForVideo,
  onPostLayout,
  onHashtagPress,
  isOnline = true,
  retryVersion = 0,
}: {
  post: PostItem;
  profile: ProfileRecord;
  avatarUrl: string | null;
  onOpenProfile: () => void;
  onViewAvatar: (uri: string, name: string) => void;
  colors: ThemeColors;
  onLike: (selectedType?: ReactionType) => void;
  onShowLikes: () => void;
  onComment: () => void;
  onShare: () => void;
  onOptions: () => void;
  onOpenMedia: (index: number, autoPlay?: boolean) => void;
  isActiveForVideo: boolean;
  onPostLayout: (y: number, height: number) => void;
  onHashtagPress: (tag: string) => void;
  isOnline?: boolean;
  retryVersion?: number;
}) {
  const [postTextExpanded, setPostTextExpanded] = useState(false);
  const [reactionPickerVisible, setReactionPickerVisible] = useState(false);
  const showPostTextToggle =
    post.body.trim().length > 70 || post.body.includes("\n");

  useEffect(() => {
    setPostTextExpanded(false);
  }, [post.id, post.body]);

  const togglePostTextExpanded = () => {
    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    setPostTextExpanded((expanded) => !expanded);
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
        styles.postCard,
        {
          backgroundColor: colors.surface,
          borderBottomColor: colors.divider,
        },
      ]}
    >
      <View style={[styles.postHeader, { paddingHorizontal: 14 }]}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Open ${getProfileDisplayName(profile)}`}
          onPress={() =>
            avatarUrl
              ? onViewAvatar(
                  avatarUrl,
                  `${getProfileDisplayName(profile)}'s profile picture`,
                )
              : onOpenProfile()
          }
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
              style={{ width: "100%", height: "100%" }}
              resizeMode="cover"
              fadeDuration={0}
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
          onPress={onOpenProfile}
          style={styles.postHeaderInfo}
          accessibilityRole="button"
          accessibilityLabel={`Open ${getProfileDisplayName(profile)}`}
        >
          <View
            style={{ flexDirection: "row", alignItems: "center", minWidth: 0 }}
          >
            <Text
              numberOfLines={1}
              style={[
                styles.postName,
                { color: colors.textPrimary, flexShrink: 1 },
              ]}
            >
              {getProfileDisplayName(profile)}
            </Text>
            {pickBoolean(profile, ["is_verified", "verified"]) ? (
              <View
                style={{
                  width: 15,
                  height: 15,
                  borderRadius: 8,
                  backgroundColor: colors.primary,
                  alignItems: "center",
                  justifyContent: "center",
                  marginLeft: 5,
                }}
              >
                <Ionicons name="checkmark" size={10} color="#FFFFFF" />
              </View>
            ) : null}
          </View>
          <Text style={[styles.postMeta, { color: colors.textSecondary }]}>
            @{getUsername(profile)} · {formatPostTime(post.createdAt)}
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
        </Pressable>

        {/* Keep the profile's existing post-options menu and its own action sheet. */}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Post options"
          onPress={onOptions}
          hitSlop={10}
          style={styles.postMenu}
        >
          <Ionicons
            name="ellipsis-horizontal"
            size={20}
            color={colors.textSecondary}
          />
        </Pressable>
      </View>

      {post.body ? (
        <View style={{ paddingHorizontal: 14, position: "relative" }}>
          <ProfileRichText
            value={post.body}
            colors={colors}
            onHashtagPress={onHashtagPress}
            numberOfLines={postTextExpanded ? undefined : 2}
            style={[styles.postBody, { color: colors.textPrimary }]}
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

      {post.topicLabel ? (
        <View style={{ paddingHorizontal: 14, paddingBottom: 5 }}>
          <Text
            style={{
              color: colors.textSecondary,
              fontSize: 11.5,
              fontWeight: "600",
            }}
          >
            {post.topicLabel}
          </Text>
        </View>
      ) : null}

      {post.originalPost ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Open original post"
          onPress={() =>
            router.push({
              pathname: "/(app)/(tabs)/for-you",
              params: { postId: post.originalPost!.id },
            } as never)
          }
          style={{
            marginHorizontal: 14,
            marginTop: 7,
            marginBottom: 5,
            borderWidth: StyleSheet.hairlineWidth,
            borderColor: colors.border,
            borderRadius: 13,
            overflow: "hidden",
            backgroundColor: colors.background,
          }}
        >
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              padding: 11,
              gap: 9,
            }}
          >
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`View ${post.originalPost.name}'s profile picture`}
              onPress={(event) => {
                event.stopPropagation();
                if (post.originalPost?.avatarUrl) {
                  onViewAvatar(
                    post.originalPost.avatarUrl,
                    `${post.originalPost.name}'s profile picture`,
                  );
                  return;
                }
                if (post.originalPost?.authorType === "organization") {
                  router.push({
                    pathname: "/(app)/organization-profile",
                    params: { id: post.originalPost.authorId },
                  } as never);
                } else if (post.originalPost?.authorId === String(profile.id)) {
                  onOpenProfile();
                } else if (post.originalPost?.authorId) {
                  router.push({
                    pathname: "/(app)/profile/[id]",
                    params: { id: post.originalPost.authorId },
                  } as never);
                }
              }}
            >
              {post.originalPost.avatarUrl ? (
                <Image
                  source={{ uri: post.originalPost.avatarUrl }}
                  style={{ width: 34, height: 34, borderRadius: 17 }}
                  fadeDuration={0}
                />
              ) : (
                <View
                  style={{
                    width: 34,
                    height: 34,
                    borderRadius: 17,
                    backgroundColor: colors.disabledBackground,
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <Ionicons
                    name={
                      post.originalPost.authorType === "organization"
                        ? "business-outline"
                        : "person-outline"
                    }
                    size={17}
                    color={colors.textSecondary}
                  />
                </View>
              )}
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Open ${post.originalPost.name}'s profile`}
              onPress={(event) => {
                event.stopPropagation();
                if (post.originalPost?.authorType === "organization") {
                  router.push({
                    pathname: "/(app)/organization-profile",
                    params: { id: post.originalPost.authorId },
                  } as never);
                } else if (post.originalPost?.authorId === String(profile.id)) {
                  onOpenProfile();
                } else if (post.originalPost?.authorId) {
                  router.push({
                    pathname: "/(app)/profile/[id]",
                    params: { id: post.originalPost.authorId },
                  } as never);
                }
              }}
              style={{ flex: 1, minWidth: 0 }}
            >
              <View style={{ flexDirection: "row", alignItems: "center" }}>
                <Text
                  numberOfLines={1}
                  style={{
                    color: colors.textPrimary,
                    fontSize: 12.5,
                    fontWeight: "700",
                    flexShrink: 1,
                  }}
                >
                  {post.originalPost.name}
                </Text>
                {post.originalPost.verified ? (
                  <View
                    style={{
                      width: 13,
                      height: 13,
                      borderRadius: 7,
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
                  fontSize: 10.5,
                  marginTop: 2,
                }}
              >
                {post.originalPost.username
                  ? `@${post.originalPost.username.replace(/^@+/, "")} · `
                  : ""}
                {post.originalPost.time}
              </Text>
            </Pressable>
            <Ionicons
              name="open-outline"
              size={16}
              color={colors.textSecondary}
            />
          </View>
          {post.originalPost.taggedPeople?.length ? (
            <View style={{ paddingHorizontal: 11, paddingBottom: 5 }}>
              <TaggedPeopleLine
                taggedPeople={post.originalPost.taggedPeople}
                colors={colors}
              />
            </View>
          ) : null}
          {post.originalPost.topicName ? (
            <Text
              style={{
                color: colors.textSecondary,
                fontSize: 11,
                paddingHorizontal: 11,
                paddingBottom: 5,
              }}
            >
              {post.originalPost.topicName}
            </Text>
          ) : null}
          {post.originalPost.text ? (
            <View
              style={{
                paddingHorizontal: 11,
                paddingBottom: post.originalPost.mediaItems.length ? 8 : 11,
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
          {post.originalPost.mediaItems.length ? (
            post.originalPost.mediaItems.length === 1 &&
            post.originalPost.mediaItems[0].mediaType
              ?.toLowerCase()
              .includes("audio") ? (
              <View style={{ paddingHorizontal: 10, paddingBottom: 10 }}>
                {post.originalPost.mediaItems[0].url ? (
                  <AudioClipPlayer
                    uri={post.originalPost.mediaItems[0].url}
                    colors={colors}
                    compact
                    isOnline={isOnline}
                  />
                ) : (
                  <ProfileMediaWaitingPlaceholder
                    colors={colors}
                    isOnline={isOnline}
                  />
                )}
              </View>
            ) : post.originalPost.mediaItems.length === 1 &&
              post.originalPost.mediaItems[0].mediaType
                ?.toLowerCase()
                .includes("video") ? (
              post.originalPost.mediaItems[0].url ? (
                <ProfilePostVideo
                  uri={post.originalPost.mediaItems[0].url}
                  colors={colors}
                  isActive={isActiveForVideo}
                  isOnline={isOnline}
                  retryVersion={retryVersion}
                  onExpand={(wasPlaying) =>
                    router.push({
                      pathname: "/(app)/(tabs)/for-you",
                      params: {
                        postId: post.originalPost!.id,
                        mediaIndex: "0",
                        autoPlay: wasPlaying ? "true" : "false",
                      },
                    } as never)
                  }
                />
              ) : (
                <ProfileMediaWaitingPlaceholder
                  colors={colors}
                  isOnline={isOnline}
                />
              )
            ) : (
              <ProfilePostMediaGrid
                items={post.originalPost.mediaItems}
                colors={colors}
                isOnline={isOnline}
                retryVersion={retryVersion}
                onPress={(index) =>
                  router.push({
                    pathname: "/(app)/(tabs)/for-you",
                    params: {
                      postId: post.originalPost!.id,
                      mediaIndex: String(index),
                      autoPlay: post
                        .originalPost!.mediaItems[
                          index
                        ]?.mediaType?.toLowerCase()
                        .includes("video")
                        ? "true"
                        : "false",
                    },
                  } as never)
                }
              />
            )
          ) : null}
          {post.originalPost.room ? (
            <View
              style={{
                paddingHorizontal: 11,
                paddingTop: 9,
                paddingBottom: 11,
              }}
            >
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Open room ${post.originalPost.room.name}`}
                onPress={(event) => {
                  event.stopPropagation();
                  router.push(
                    `/(app)/room-chat/${post.originalPost!.room!.id}` as never,
                  );
                }}
                style={{ flexDirection: "row", alignItems: "center", gap: 9 }}
              >
                <RoomThumbnail
                  uri={post.originalPost.room.imageUrl}
                  style={{ width: 36, height: 36, borderRadius: 9 }}
                  color={colors.textSecondary}
                  backgroundColor={colors.disabledBackground}
                  iconSize={17}
                />
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text
                    numberOfLines={1}
                    style={{
                      color: colors.textPrimary,
                      fontSize: 12,
                      fontWeight: "700",
                    }}
                  >
                    {post.originalPost.room.name}
                  </Text>
                  <Text
                    numberOfLines={1}
                    style={{
                      color: colors.textSecondary,
                      fontSize: 10.5,
                      marginTop: 2,
                    }}
                  >
                    {post.originalPost.room.description ||
                      `${post.originalPost.room.people.toLocaleString()} ${post.originalPost.room.people === 1 ? "person" : "people"} · Attached room`}
                  </Text>
                </View>
                <Ionicons
                  name="chevron-forward"
                  size={16}
                  color={colors.textSecondary}
                />
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={
                  post.originalPost.room.isMember ||
                  post.originalPost.room.status !== "active"
                    ? "Open attached room"
                    : "Join attached room"
                }
                onPress={(event) => {
                  event.stopPropagation();
                  router.push(
                    `/(app)/room-chat/${post.originalPost!.room!.id}` as never,
                  );
                }}
                style={({ pressed }) => ({
                  minHeight: 36,
                  marginTop: 9,
                  borderRadius: 9,
                  backgroundColor: colors.primary,
                  alignItems: "center",
                  justifyContent: "center",
                  flexDirection: "row",
                  gap: 7,
                  opacity: pressed ? 0.88 : 1,
                })}
              >
                <Ionicons
                  name="chatbubbles-outline"
                  size={15}
                  color="#FFFFFF"
                />
                <Text
                  style={{
                    color: "#FFFFFF",
                    fontSize: 11.5,
                    fontWeight: "700",
                  }}
                >
                  {post.originalPost.room.isMember ||
                  post.originalPost.room.status !== "active"
                    ? "Open Room"
                    : "Join Room"}
                </Text>
              </Pressable>
            </View>
          ) : null}
        </Pressable>
      ) : null}

      {mediaItems.length === 1 && firstIsAudio ? (
        <View style={{ paddingHorizontal: 14, paddingTop: 10 }}>
          {mediaItems[0].url ? (
            <AudioClipPlayer
              uri={mediaItems[0].url}
              colors={colors}
              isOnline={isOnline}
            />
          ) : (
            <ProfileMediaWaitingPlaceholder
              colors={colors}
              isOnline={isOnline}
            />
          )}
        </View>
      ) : mediaItems.length === 1 &&
        mediaItems[0]?.mediaType?.toLowerCase().includes("video") ? (
        mediaItems[0].url ? (
          <ProfilePostVideo
            uri={mediaItems[0].url}
            colors={colors}
            isActive={isActiveForVideo}
            isOnline={isOnline}
            retryVersion={retryVersion}
            onExpand={(wasPlaying) => onOpenMedia(0, wasPlaying)}
          />
        ) : (
          <ProfileMediaWaitingPlaceholder
            colors={colors}
            isOnline={isOnline}
            dark
          />
        )
      ) : (
        <ProfilePostMediaGrid
          items={mediaItems}
          colors={colors}
          isOnline={isOnline}
          retryVersion={retryVersion}
          onPress={onOpenMedia}
        />
      )}

      {post.roomId ? (
        <View style={{ paddingHorizontal: 14, paddingTop: 11 }}>
          {post.attachedRoom ? (
            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                marginBottom: 7,
                gap: 7,
              }}
            >
              <RoomThumbnail
                uri={post.attachedRoom.imageUrl}
                style={{ width: 28, height: 28, borderRadius: 8 }}
                color={colors.textSecondary}
                backgroundColor={colors.disabledBackground}
                iconSize={15}
              />
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text
                  numberOfLines={1}
                  style={{
                    color: colors.textPrimary,
                    fontSize: 12,
                    fontWeight: "700",
                  }}
                >
                  {post.attachedRoom.name}
                </Text>
                <Text style={{ color: colors.textSecondary, fontSize: 10.5 }}>
                  {post.attachedRoom.people}{" "}
                  {post.attachedRoom.people === 1 ? "person" : "people"}
                </Text>
              </View>
            </View>
          ) : null}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={
              post.isRoomMember
                ? "Open room associated with this post"
                : "Join room associated with this post"
            }
            onPress={() => router.push(`/(app)/room-chat/${post.roomId}`)}
            style={({ pressed }) => [
              styles.postRoomAction,
              { backgroundColor: colors.primary, opacity: pressed ? 0.9 : 1 },
            ]}
          >
            <Ionicons name="chatbubbles-outline" size={17} color="#FFFFFF" />
            <Text style={styles.postRoomActionText}>
              {post.isRoomMember ? "Open Room" : "Join Room"}
            </Text>
          </Pressable>
        </View>
      ) : null}

      <View style={[styles.postEngagementContainer, { paddingHorizontal: 14 }]}>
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
                accessibilityLabel="React to post; hold for more reactions"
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

function HelpSupportRow({
  colors,
  onPress,
}: {
  colors: ThemeColors;
  onPress: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      style={[
        styles.settingsRow,
        {
          borderBottomColor: colors.divider,
        },
      ]}
    >
      <View
        style={[
          styles.settingsIcon,
          { backgroundColor: colors.disabledBackground },
        ]}
      >
        <Ionicons name="help-circle-outline" size={20} color={colors.primary} />
      </View>
      <View style={styles.settingsTextWrap}>
        <Text style={[styles.settingsTitle, { color: colors.textPrimary }]}>
          Help & Support
        </Text>
        <Text
          style={[styles.settingsDescription, { color: colors.textSecondary }]}
        >
          Help articles, FAQs and contact support
        </Text>
      </View>
      <Ionicons name="chevron-forward" size={19} color={colors.textSecondary} />
    </Pressable>
  );
}

function SettingsRow({
  colors,
  onPress,
}: {
  colors: ThemeColors;
  onPress: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      style={[
        styles.settingsRow,
        {
          borderBottomColor: colors.divider,
        },
      ]}
    >
      <View
        style={[
          styles.settingsIcon,
          { backgroundColor: colors.disabledBackground },
        ]}
      >
        <Ionicons name="settings-outline" size={20} color={colors.primary} />
      </View>
      <View style={styles.settingsTextWrap}>
        <Text style={[styles.settingsTitle, { color: colors.textPrimary }]}>
          Settings
        </Text>
        <Text
          style={[styles.settingsDescription, { color: colors.textSecondary }]}
        >
          Account, privacy, notifications and preferences
        </Text>
      </View>
      <Ionicons name="chevron-forward" size={19} color={colors.textSecondary} />
    </Pressable>
  );
}

function AboutDetailRow({
  icon,
  title,
  value,
  colors,
  showDivider = true,
}: {
  icon: React.ComponentProps<typeof Ionicons>["name"];
  title: string;
  value: string;
  colors: ThemeColors;
  showDivider?: boolean;
}) {
  return (
    <>
      <View style={styles.aboutDetailRow}>
        <View style={styles.aboutDetailLeft}>
          <Ionicons name={icon} size={20} color={colors.primary} />
          <Text
            style={[styles.aboutDetailLabel, { color: colors.textSecondary }]}
          >
            {title}
          </Text>
        </View>

        <Text style={[styles.aboutDetailValue, { color: colors.textPrimary }]}>
          {value}
        </Text>
      </View>

      {showDivider ? (
        <View
          style={[
            styles.aboutDetailDivider,
            { backgroundColor: colors.divider },
          ]}
        />
      ) : null}
    </>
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
          {
            backgroundColor: colors.disabledBackground,
          },
        ]}
      >
        <Ionicons name={icon} size={25} color={colors.textSecondary} />
      </View>

      <Text
        style={[
          styles.emptyTitle,
          {
            color: colors.textPrimary,
          },
        ]}
      >
        {title}
      </Text>

      <Text
        style={[
          styles.emptyDescription,
          {
            color: colors.textSecondary,
          },
        ]}
      >
        {text}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
  },

  flex: {
    flex: 1,
  },

  loadingState: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
  },

  loadingText: {
    marginTop: 12,
    fontSize: 15,
    fontWeight: "600",
  },

  topBar: {
    height: 58,
    paddingHorizontal: 18,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },

  topBarSideSpacer: {
    width: 76,
    height: 40,
  },

  screenTitle: {
    flex: 1,
    textAlign: "center",
    fontSize: 21,
    fontWeight: "900",
  },

  editButton: {
    minHeight: 38,
    minWidth: 76,
    borderRadius: 19,
    borderWidth: 1,
    paddingHorizontal: 12,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
  },

  editButtonText: {
    fontSize: 13,
    fontWeight: "800",
  },

  coverContainer: {
    height: 190,
  },

  coverPressable: {
    flex: 1,
    position: "relative",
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

  coverHint: {
    marginTop: 5,
    fontSize: 12,
    fontWeight: "700",
  },

  coverCamera: {
    position: "absolute",
    right: 15,
    bottom: 15,
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: "center",
    justifyContent: "center",
    elevation: 3,
  },

  summary: {
    paddingTop: 24,
  },

  avatarRing: {
    width: 106,
    height: 106,
    borderRadius: 53,
    padding: 4,
    marginTop: -72,
    alignItems: "center",
    justifyContent: "center",
  },

  avatar: {
    width: 98,
    height: 98,
    borderRadius: 49,
  },

  avatarCamera: {
    position: "absolute",
    right: -1,
    bottom: -1,
    width: 35,
    height: 35,
    borderRadius: 18,
    borderWidth: 3,
    alignItems: "center",
    justifyContent: "center",
  },

  identity: {
    marginTop: 12,
  },

  nameRow: {
    flexDirection: "row",
    alignItems: "center",
  },

  profileName: {
    fontSize: 25,
    lineHeight: 31,
    fontWeight: "900",
  },

  verifiedBadge: {
    width: 19,
    height: 19,
    borderRadius: 10,
    marginLeft: 7,
    alignItems: "center",
    justifyContent: "center",
  },

  username: {
    marginTop: 2,
    fontSize: 14,
    lineHeight: 19,
    fontWeight: "500",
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

  tabs: {
    height: 56,
    flexDirection: "row",
    borderBottomWidth: 1,
    marginTop: 3,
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
    left: 18,
    right: 18,
    bottom: -1,
    height: 3,
    borderRadius: 3,
  },

  postCard: {
    paddingTop: 14,
    paddingBottom: 3,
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
  },

  postHeaderInfo: {
    flex: 1,
    minWidth: 0,
    marginLeft: 10,
  },

  postName: {
    fontSize: 14,
    fontWeight: "800",
  },

  postMeta: {
    marginTop: 1,
    fontSize: 12,
    lineHeight: 17,
    fontWeight: "500",
  },

  postMenu: {
    width: 36,
    height: 36,
    alignItems: "center",
    justifyContent: "center",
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
  postViews: { flexDirection: "row", alignItems: "center", columnGap: 5 },
  postViewCount: { fontSize: 12.5, fontWeight: "600" },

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
  viewerVideoFrame: {
    width: "100%",
    height: "100%",
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#08090C",
    overflow: "hidden",
  },
  viewerMedia: {
    width: "100%",
    height: "100%",
  },
  videoLoadingOverlay: {
    ...StyleSheet.absoluteFill,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(0,0,0,0.18)",
  },
  videoThumbnailPlayOverlay: {
    ...StyleSheet.absoluteFill,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(0,0,0,0.10)",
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

  postMedia: {
    width: "100%",
    height: 230,
    marginTop: 12,
    borderRadius: 15,
    overflow: "hidden",
  },

  postVideo: {
    width: "100%",
    height: "100%",
  },

  postAction: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    minHeight: 40,
    paddingHorizontal: 8,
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

  organizationHeader: {
    flexDirection: "row",
    alignItems: "center",
  },

  organizationTapArea: {
    flex: 1,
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
    alignItems: "center",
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
  likesLoadMoreText: { fontSize: 12.5, lineHeight: 17, fontWeight: "800" },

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

  roomImage: {
    width: 55,
    height: 55,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
  },

  roomContent: {
    flex: 1,
    minWidth: 0,
    marginLeft: 12,
  },

  roomName: {
    fontSize: 15,
    fontWeight: "800",
  },

  roomDescription: {
    marginTop: 3,
    fontSize: 12.5,
    lineHeight: 18,
  },

  roomMeta: {
    marginTop: 5,
    fontSize: 11.5,
    fontWeight: "700",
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

  aboutSection: {
    paddingTop: 5,
    paddingBottom: 12,
  },

  aboutCard: {
    width: "100%",
    borderWidth: 1,
    borderRadius: 16,
    marginTop: 15,
    padding: 16,
  },

  aboutCardHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },

  aboutCardHeaderLeft: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },

  aboutCardTitle: {
    fontSize: 17,
    fontWeight: "800",
  },

  aboutCardDescription: {
    fontSize: 14,
    lineHeight: 21,
    fontWeight: "500",
    marginTop: 13,
  },

  aboutCardQuoteWrap: {
    marginTop: 12,
    paddingTop: 10,
    borderTopWidth: 1,
  },

  aboutCardQuote: {
    fontSize: 13,
    lineHeight: 19,
    fontWeight: "500",
    fontStyle: "italic",
  },

  aboutDetailsList: {
    marginTop: 13,
  },

  aboutDetailRow: {
    minHeight: 39,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },

  aboutDetailLeft: {
    flexDirection: "row",
    alignItems: "center",
    flex: 1,
    gap: 11,
  },

  aboutDetailLabel: {
    fontSize: 13.5,
    fontWeight: "600",
  },

  aboutDetailValue: {
    maxWidth: "58%",
    flexShrink: 1,
    textAlign: "right",
    fontSize: 13.5,
    fontWeight: "600",
  },

  aboutDetailDivider: {
    height: 1,
    marginVertical: 5,
  },

  aboutInterestsRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    marginTop: 15,
  },

  aboutInterestPill: {
    minHeight: 32,
    borderWidth: 1,
    borderRadius: 17,
    paddingHorizontal: 13,
    alignItems: "center",
    justifyContent: "center",
    marginRight: 7,
    marginBottom: 7,
  },

  aboutInterestText: {
    fontSize: 13,
    fontWeight: "700",
  },

  aboutRow: {
    minHeight: 74,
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
    fontSize: 14.5,
    lineHeight: 20,
    fontWeight: "700",
  },

  emptyState: {
    minHeight: 250,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 30,
  },

  emptyIcon: {
    width: 56,
    height: 56,
    borderRadius: 18,
    alignItems: "center",
    justifyContent: "center",
  },

  emptyTitle: {
    marginTop: 14,
    fontSize: 17,
    fontWeight: "800",
    textAlign: "center",
  },

  emptyDescription: {
    marginTop: 6,
    maxWidth: 320,
    fontSize: 13,
    lineHeight: 19,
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

  modalRoot: {
    flex: 1,
    justifyContent: "flex-end",
  },

  modalBackdrop: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: "rgba(0,0,0,0.48)",
  },

  editSheet: {
    maxHeight: "88%",
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    paddingHorizontal: 18,
    paddingTop: 15,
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

  shareSheet: {
    maxHeight: "88%",
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    paddingHorizontal: 18,
    paddingTop: 15,
    overflow: "hidden",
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

  shareSheetTitleTextWrap: {
    flex: 1,
    minWidth: 0,
  },

  shareSheetSubtitle: {
    marginTop: 2,
    fontSize: 11.5,
    lineHeight: 16,
    fontWeight: "500",
  },

  shareOptionList: {
    paddingBottom: 10,
    gap: 9,
  },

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

  shareOptionTextWrap: {
    flex: 1,
    minWidth: 0,
    marginLeft: 12,
    marginRight: 8,
  },

  shareOptionTitle: {
    fontSize: 14,
    lineHeight: 19,
    fontWeight: "800",
  },

  shareOptionDescription: {
    marginTop: 2,
    fontSize: 11.5,
    lineHeight: 16,
    fontWeight: "500",
  },

  shareDestinationList: {
    maxHeight: 430,
  },

  shareDestinationRow: {
    minHeight: 68,
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: 9,
    borderBottomWidth: 1,
  },

  shareDestinationAvatar: {
    width: 46,
    height: 46,
    borderRadius: 14,
  },

  shareDestinationTextWrap: {
    flex: 1,
    minWidth: 0,
    marginLeft: 12,
    marginRight: 10,
  },

  shareDestinationName: {
    fontSize: 14,
    lineHeight: 19,
    fontWeight: "800",
  },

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
    fontSize: 16,
    lineHeight: 21,
    fontWeight: "800",
    textAlign: "center",
  },

  shareEmptyText: {
    marginTop: 5,
    maxWidth: 310,
    fontSize: 12.5,
    lineHeight: 18,
    fontWeight: "500",
    textAlign: "center",
  },

  shareLoadingState: {
    minHeight: 220,
    alignItems: "center",
    justifyContent: "center",
  },

  shareLoadingText: {
    marginTop: 8,
    fontSize: 12.5,
    fontWeight: "600",
  },

  shareBusyBar: {
    minHeight: 46,
    marginHorizontal: -18,
    paddingHorizontal: 18,
    borderTopWidth: 1,
    flexDirection: "row",
    alignItems: "center",
  },

  shareBusyText: {
    marginLeft: 8,
    fontSize: 12.5,
    fontWeight: "700",
  },

  settingsRow: {
    minHeight: 82,
    borderBottomWidth: 1,
    flexDirection: "row",
    alignItems: "center",
  },

  settingsIcon: {
    width: 42,
    height: 42,
    borderRadius: 13,
    alignItems: "center",
    justifyContent: "center",
  },

  settingsTextWrap: {
    flex: 1,
    minWidth: 0,
    marginLeft: 13,
    marginRight: 10,
  },

  settingsTitle: {
    fontSize: 14,
    lineHeight: 19,
    fontWeight: "800",
  },

  settingsDescription: {
    marginTop: 3,
    fontSize: 11.5,
    lineHeight: 16,
  },

  editField: {
    marginTop: 12,
  },

  fieldLabel: {
    marginBottom: 6,
    fontSize: 12,
    fontWeight: "700",
  },

  fieldInput: {
    minHeight: 50,
    borderRadius: 13,
    borderWidth: 1,
    paddingHorizontal: 13,
    paddingVertical: 10,
    fontSize: 14.5,
    fontWeight: "500",
  },

  multilineInput: {
    minHeight: 84,
    textAlignVertical: "top",
  },

  usernameRow: {
    minHeight: 50,
    borderRadius: 13,
    borderWidth: 1,
    paddingHorizontal: 13,
    flexDirection: "row",
    alignItems: "center",
  },

  usernameInput: {
    flex: 1,
    paddingVertical: 10,
    fontSize: 14.5,
    fontWeight: "500",
  },

  usernameHint: {
    marginTop: 5,
    fontSize: 11.5,
    lineHeight: 16,
    fontWeight: "600",
  },

  fieldBox: {
    minHeight: 50,
    borderRadius: 13,
    borderWidth: 1,
    paddingHorizontal: 13,
    flexDirection: "row",
    alignItems: "center",
  },

  fieldText: {
    flex: 1,
    fontSize: 14.5,
    fontWeight: "500",
  },

  readOnlyBox: {
    opacity: 0.94,
  },

  readOnlyHint: {
    marginTop: 5,
    fontSize: 11.5,
    lineHeight: 16,
  },

  languageOption: {
    minHeight: 56,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    borderBottomWidth: StyleSheet.hairlineWidth,
  },

  languageOptionText: {
    fontSize: 14.5,
    fontWeight: "700",
  },

  peopleCountHint: {
    marginTop: 2,
    fontSize: 11.5,
    fontWeight: "600",
  },

  peopleLoading: {
    minHeight: 180,
    alignItems: "center",
    justifyContent: "center",
  },

  peopleLoadingText: {
    marginTop: 8,
    fontSize: 13,
  },

  personRow: {
    minHeight: 68,
    paddingVertical: 8,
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
    minHeight: 240,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 26,
  },

  saveButton: {
    minHeight: 52,
    borderRadius: 26,
    marginTop: 18,
    alignItems: "center",
    justifyContent: "center",
  },

  saveButtonText: {
    fontSize: 15.5,
    fontWeight: "800",
  },
});

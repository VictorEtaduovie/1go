import { Ionicons } from "@expo/vector-icons";
import {
  AudioModule,
  RecordingPresets,
  setAudioModeAsync,
  useAudioPlayer,
  useAudioPlayerStatus,
  useAudioRecorder,
} from "expo-audio";
import { File, Paths } from "expo-file-system";
import * as ImageManipulator from "expo-image-manipulator";
import * as ImagePicker from "expo-image-picker";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { VideoView, useVideoPlayer } from "expo-video";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  BackHandler,
  Image,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  ToastAndroid,
  useWindowDimensions,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { useAppTheme } from "@/features/auth/AuthProvider";
import { supabase } from "@/lib/supabase";
const STORAGE_BUCKET = "profile-media";
const ROOM_BUCKET = "room-media";
const MAX_FILE_SIZE = 25 * 1024 * 1024;

/**
 * Optimizes a picked image once before it is uploaded. Photos are resized only
 * when their longest edge exceeds maxDimension. PNGs and GIFs retain their
 * original lossless/animated format; ordinary photos use high-quality JPEG.
 * If a device cannot process a particular image format, the original is kept.
 */
async function optimizeImageForUpload(
  uri: string,
  mimeType: string,
  width: number,
  height: number,
  maxDimension: number,
  quality: number,
): Promise<{ uri: string; mimeType: string }> {
  const normalizedMime = mimeType.toLowerCase();

  // Do not flatten animated GIFs into a still image.
  if (normalizedMime.includes("gif")) {
    return { uri, mimeType };
  }

  const actions: ImageManipulator.Action[] = [];
  const longestEdge = Math.max(width || 0, height || 0);
  if (longestEdge > maxDimension) {
    if (width >= height) {
      actions.push({ resize: { width: maxDimension } });
    } else {
      actions.push({ resize: { height: maxDimension } });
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
      // PNG remains lossless; JPEG/WebP use high-quality compression.
      compress: format === ImageManipulator.SaveFormat.PNG ? 1 : quality,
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
      "[1Go Media] Image optimization skipped; using original:",
      error,
    );
    return { uri, mimeType };
  }
}

type MediaDraft = {
  uri: string;
  mimeType: string;
  mediaType: "image" | "video" | "audio";
  name: string;
  durationMs?: number | null;
  storagePath?: string | null;
  postMediaId?: string | null;
};

type OriginalPostPreview = {
  id: string;
  authorUserId: string | null;
  authorOrganizationId: string | null;
  authorName: string;
  authorUsername: string | null;
  authorAvatarUrl: string | null;
  postedAt: string | null;
  text: string;
  taggedPeople: Array<{
    userId: string;
    displayName: string;
    username: string | null;
  }>;
  roomName: string | null;
  topicName: string | null;
  media: Array<{
    id: string;
    uri: string;
    mediaType: MediaDraft["mediaType"];
    durationMs?: number | null;
  }>;
};

type ProfileSuggestion = {
  user_id: string;
  display_name: string | null;
  username: string | null;
  profile_photo_url: string | null;
  relationship_group?: "following" | "follower";
};

type Option = {
  id: string;
  label: string;
  imageUrl?: string | null;
};

function normalizeUsername(value: string | null | undefined): string {
  return String(value ?? "")
    .trim()
    .replace(/^@+/, "");
}

function labelFromRecord(record: Record<string, unknown>, fallback: string) {
  const candidates = [
    "name",
    "title",
    "label",
    "display_name",
    "interest_name",
    "category_name",
  ];
  for (const key of candidates) {
    const value = record[key];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return fallback;
}

function extensionForMime(mimeType: string, fallback: string) {
  const normalized = mimeType.toLowerCase();
  if (normalized.includes("png")) return "png";
  if (normalized.includes("webp")) return "webp";
  if (normalized.includes("heic")) return "heic";
  if (normalized.includes("gif")) return "gif";
  if (normalized.includes("quicktime")) return "mov";
  if (normalized.includes("3gpp") || normalized.includes("3gp")) return "3gp";
  if (normalized.includes("webm")) return "webm";
  if (normalized.includes("wav")) return "wav";
  if (normalized.includes("ogg")) return "ogg";
  if (normalized.includes("aac")) return "aac";
  if (normalized.includes("audio/mp4") || normalized.includes("m4a"))
    return "m4a";
  if (normalized.includes("mpeg")) return "mpeg";
  if (normalized.includes("mp4")) return "mp4";
  return fallback;
}

function normalizePostMediaPath(value: string): string {
  const publicMarker = `/storage/v1/object/public/${STORAGE_BUCKET}/`;
  const signedMarker = `/storage/v1/object/sign/${STORAGE_BUCKET}/`;
  const authenticatedMarker = `/storage/v1/object/authenticated/${STORAGE_BUCKET}/`;
  if (value.includes(publicMarker))
    return decodeURIComponent(value.split(publicMarker)[1] || "");
  if (value.includes(signedMarker))
    return decodeURIComponent(
      value.split(signedMarker)[1]?.split("?")[0] || "",
    );
  if (value.includes(authenticatedMarker))
    return decodeURIComponent(
      value.split(authenticatedMarker)[1]?.split("?")[0] || "",
    );
  return value.replace(/^\/+/, "");
}

const MAX_HASHTAGS = 10;

function normalizeHashtagInput(value: string): string[] {
  const matches = value.match(/#?[A-Za-z0-9_]{1,50}/g) ?? [];
  const seen = new Set<string>();
  const tags: string[] = [];

  for (const match of matches) {
    const tag = match.replace(/^#+/, "").trim();
    const key = tag.toLowerCase();
    if (!tag || seen.has(key)) continue;
    seen.add(key);
    tags.push(tag);
    if (tags.length >= MAX_HASHTAGS) break;
  }

  return tags;
}

function appendHashtagsToText(
  text: string,
  selectedHashtags: string[],
): string {
  const baseText = text.trim();
  const existing = new Set(
    Array.from(baseText.matchAll(/(?:^|\s)#([A-Za-z0-9_]{1,50})/g), (match) =>
      match[1].toLowerCase(),
    ),
  );
  const additionalTags = selectedHashtags.filter(
    (tag) => !existing.has(tag.toLowerCase()),
  );
  const hashtagLine = additionalTags.map((tag) => `#${tag}`).join(" ");
  return [baseText, hashtagLine].filter(Boolean).join("\n\n");
}

function formatAudioTime(milliseconds: number): string {
  const totalSeconds = Math.max(0, Math.floor(milliseconds / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

function getAudioMimeType(uri: string): string {
  const cleanUri = uri.toLowerCase().split("?")[0];
  if (cleanUri.endsWith(".3gp")) return "audio/3gpp";
  if (cleanUri.endsWith(".webm")) return "audio/webm";
  if (cleanUri.endsWith(".wav")) return "audio/wav";
  if (cleanUri.endsWith(".ogg")) return "audio/ogg";
  if (cleanUri.endsWith(".aac")) return "audio/aac";
  return "audio/mp4";
}

function getRoomImageValue(
  record: Record<string, unknown> | null | undefined,
): string | null {
  if (!record) return null;
  const candidates = [
    "image_url",
    "room_image_url",
    "thumbnail_url",
    "photo_url",
    "cover_image_url",
  ];
  for (const key of candidates) {
    const value = record[key];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return null;
}

function roomStoragePathFromValue(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;

  const markers = [
    `/storage/v1/object/public/${ROOM_BUCKET}/`,
    `/storage/v1/object/sign/${ROOM_BUCKET}/`,
    `/storage/v1/object/authenticated/${ROOM_BUCKET}/`,
  ];
  for (const marker of markers) {
    const markerIndex = trimmed.indexOf(marker);
    if (markerIndex >= 0) {
      const rawPath = trimmed.slice(markerIndex + marker.length).split("?")[0];
      try {
        return decodeURIComponent(rawPath).replace(/^\/+/, "") || null;
      } catch {
        return rawPath.replace(/^\/+/, "") || null;
      }
    }
  }

  // A normal external URL is already displayable; do not treat it as a
  // Storage object key. Relative values are room-media object paths.
  if (/^https?:\/\//i.test(trimmed)) return null;

  let path = trimmed.replace(/^\/+/, "");
  if (path.startsWith(`${ROOM_BUCKET}/`)) {
    path = path.slice(ROOM_BUCKET.length + 1);
  }
  return path || null;
}

async function resolveRoomImageUrl(
  value: string | null,
): Promise<string | null> {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;

  const storagePath = roomStoragePathFromValue(trimmed);
  if (!storagePath) {
    return /^https?:\/\//i.test(trimmed) ? trimmed : null;
  }

  try {
    const { data, error } = await supabase.storage
      .from(ROOM_BUCKET)
      .createSignedUrl(storagePath, 60 * 60);
    if (error || !data?.signedUrl) {
      console.warn(
        "[1Go Create Post] Room image could not be resolved:",
        error?.message,
      );
      return null;
    }
    return data.signedUrl;
  } catch (error) {
    console.warn("[1Go Create Post] Room image could not be resolved:", error);
    return null;
  }
}

function hasMentionToken(text: string, username: string): boolean {
  if (!username) return false;
  const escaped = username.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(
    `(^|[\\s(\\[{,;.!?:)])@${escaped}(?=$|[\\s.,!?;:,)\\]}])`,
    "i",
  ).test(text);
}

function SuggestionAvatar({
  photoPath,
  colors,
}: {
  photoPath: string | null;
  colors: ReturnType<typeof useAppTheme>["colors"];
}) {
  const [uri, setUri] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const resolve = async () => {
      if (!photoPath) {
        if (active) setUri(null);
        return;
      }
      if (/^https?:\/\//i.test(photoPath)) {
        if (active) setUri(photoPath);
        return;
      }
      const publicMarker = `/storage/v1/object/public/${STORAGE_BUCKET}/`;
      const signedMarker = `/storage/v1/object/sign/${STORAGE_BUCKET}/`;
      let path = photoPath;
      if (path.includes(publicMarker))
        path = decodeURIComponent(path.split(publicMarker)[1] || "");
      else if (path.includes(signedMarker))
        path = decodeURIComponent(
          path.split(signedMarker)[1]?.split("?")[0] || "",
        );
      path = path.replace(/^\/+/, "");
      const { data, error } = await supabase.storage
        .from(STORAGE_BUCKET)
        .createSignedUrl(path, 60 * 60);
      if (active) setUri(!error && data?.signedUrl ? data.signedUrl : null);
    };
    void resolve().catch((error) => {
      console.warn(
        "[1Go Create Post] Could not resolve suggestion avatar:",
        error,
      );
      if (active) setUri(null);
    });
    return () => {
      active = false;
    };
  }, [photoPath]);

  if (uri) {
    return <Image source={{ uri }} style={styles.suggestionAvatar} />;
  }
  return (
    <View
      style={[
        styles.suggestionAvatar,
        styles.suggestionAvatarFallback,
        { backgroundColor: colors.disabledBackground },
      ]}
    >
      <Ionicons name="person-outline" size={17} color={colors.textSecondary} />
    </View>
  );
}

function RoomOptionThumbnail({
  uri,
  selected,
  colors,
}: {
  uri: string | null;
  selected: boolean;
  colors: ReturnType<typeof useAppTheme>["colors"];
}) {
  const [imageFailed, setImageFailed] = useState(false);
  useEffect(() => setImageFailed(false), [uri]);

  if (uri && !imageFailed) {
    return (
      <Image
        source={{ uri }}
        style={styles.roomChipAvatar}
        resizeMode="cover"
        fadeDuration={0}
        onError={() => setImageFailed(true)}
      />
    );
  }

  return (
    <View
      style={[
        styles.roomChipAvatar,
        styles.roomChipAvatarFallback,
        {
          backgroundColor: selected
            ? "rgba(255,255,255,0.16)"
            : colors.disabledBackground,
        },
      ]}
    >
      <Ionicons
        name="people-outline"
        size={17}
        color={selected ? "#FFFFFF" : colors.textSecondary}
      />
    </View>
  );
}

function OriginalVideoAttachment({ uri }: { uri: string }) {
  const player = useVideoPlayer(uri);
  return (
    <View
      style={{
        width: "100%",
        aspectRatio: 16 / 9,
        maxHeight: 320,
        overflow: "hidden",
        backgroundColor: "#111827",
        borderRadius: 10,
      }}
    >
      <VideoView
        player={player}
        style={{ width: "100%", height: "100%" }}
        contentFit="contain"
        nativeControls
      />
    </View>
  );
}

function AudioAttachmentPreview({
  uri,
  durationMs,
  colors,
}: {
  uri: string;
  durationMs?: number | null;
  colors: ReturnType<typeof useAppTheme>["colors"];
}) {
  const player = useAudioPlayer(uri);
  const status = useAudioPlayerStatus(player);
  const duration =
    status.duration > 0 ? Math.round(status.duration * 1000) : durationMs || 0;

  const togglePlayback = () => {
    if (status.playing) {
      player.pause();
      return;
    }
    void setAudioModeAsync({ playsInSilentMode: true, allowsRecording: false })
      .then(() => {
        if (status.didJustFinish) void player.seekTo(0);
        player.play();
      })
      .catch((error) =>
        console.warn("[1Go Create Post] Preview playback failed:", error),
      );
  };

  return (
    <Pressable onPress={togglePlayback} style={styles.audioPreviewInner}>
      <View
        style={[styles.audioPlayButton, { backgroundColor: colors.primary }]}
      >
        <Ionicons
          name={status.playing ? "pause" : "play"}
          size={20}
          color="#FFFFFF"
        />
      </View>
      <View style={styles.audioPreviewText}>
        <Text style={[styles.audioPreviewTitle, { color: colors.textPrimary }]}>
          Voice note
        </Text>
        <Text
          style={[styles.audioPreviewSubtitle, { color: colors.textSecondary }]}
        >
          {status.isBuffering ? "Loading audio…" : formatAudioTime(duration)}
        </Text>
      </View>
      <Ionicons
        name="volume-medium-outline"
        size={18}
        color={colors.textSecondary}
      />
    </Pressable>
  );
}

/**
 * expo-audio's useAudioRecorderState polls getStatus() on an interval. On some
 * Android builds, a final interval tick can race the recorder's native release
 * during navigation and call getStatus() on an already-released shared object.
 * Keep the same UI state, but own and cancel the polling interval safely.
 */
function useSafeAudioRecorderState(
  recorder: ReturnType<typeof useAudioRecorder>,
  intervalMs = 250,
) {
  type RecorderState = ReturnType<typeof recorder.getStatus>;

  const [state, setState] = useState<RecorderState>(() => {
    try {
      return recorder.getStatus();
    } catch {
      return {
        canRecord: false,
        durationMillis: 0,
        fileSize: 0,
        isRecording: false,
        mediaServicesDidReset: false,
        url: null,
      } as RecorderState;
    }
  });

  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setInterval> | null = null;

    const pollRecorder = () => {
      if (!active) return;
      try {
        const nextState = recorder.getStatus();
        if (active) setState(nextState);
      } catch {
        // The native recorder has already been released. Stop polling it.
        active = false;
        if (timer !== null) clearInterval(timer);
        setState((current) => ({
          ...current,
          canRecord: false,
          isRecording: false,
        }));
      }
    };

    timer = setInterval(pollRecorder, intervalMs);

    return () => {
      active = false;
      if (timer !== null) clearInterval(timer);
    };
  }, [recorder, intervalMs]);

  return state;
}

export default function CreatePostScreen() {
  const { colors } = useAppTheme();
  const { width } = useWindowDimensions();
  const routeParams = useLocalSearchParams();
  const returnToParam = Array.isArray(routeParams.returnTo)
    ? routeParams.returnTo[0]
    : routeParams.returnTo;
  const resharePostId = Array.isArray(routeParams.resharePostId)
    ? routeParams.resharePostId[0]
    : routeParams.resharePostId;
  const editPostId = Array.isArray(routeParams.editPostId)
    ? routeParams.editPostId[0]
    : routeParams.editPostId;
  const isEditingPost = Boolean(editPostId);
  const reshareMode = Array.isArray(routeParams.reshareMode)
    ? routeParams.reshareMode[0]
    : routeParams.reshareMode;
  const isOriginalReshare = reshareMode === "original";
  const reshareTaggedPeople = Array.isArray(routeParams.reshareTaggedPeople)
    ? routeParams.reshareTaggedPeople[0]
    : routeParams.reshareTaggedPeople;
  const lastBackPressAtRef = useRef(0);

  const handleBack = useCallback(() => {
    const leaveCreatePost = () => {
      // Keep the original navigator entry whenever it exists. React Navigation
      // retains the previous screen instance, including its exact scroll offset.
      if (router.canGoBack()) {
        router.back();
        return;
      }

      // A caller may provide an explicit in-app return route when opening this
      // screen from a flow that does not push onto the navigation stack.
      const safeReturnTo =
        typeof returnToParam === "string" &&
        returnToParam.startsWith("/(app)/") &&
        !returnToParam.includes("..")
          ? returnToParam
          : "/(app)/(tabs)";
      router.replace(safeReturnTo as never);
    };

    // Avoid losing a draft when Android Back is pressed accidentally. A second
    // press within two seconds confirms leaving the Create Post screen.
    if (Platform.OS === "android") {
      const now = Date.now();
      if (now - lastBackPressAtRef.current < 2000) {
        lastBackPressAtRef.current = 0;
        leaveCreatePost();
        return;
      }
      lastBackPressAtRef.current = now;
      ToastAndroid.show(
        "Press back again to leave Create Post",
        ToastAndroid.SHORT,
      );
      return;
    }

    Alert.alert("Leave Create Post?", "Your current changes will be lost.", [
      { text: "Stay", style: "cancel" },
      { text: "Leave", style: "destructive", onPress: leaveCreatePost },
    ]);
  }, [returnToParam]);

  useFocusEffect(
    useCallback(() => {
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

  const horizontalPadding = Math.max(18, Math.min(28, width * 0.06));
  // Use the same Expo high-quality M4A preset as the existing 1Go comment and
  // reply voice-note recorder, so the post audio follows the existing player format.
  const audioRecorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);
  const recorderState = useSafeAudioRecorderState(audioRecorder, 250);
  const mentionRequestId = useRef(0);
  const tagRequestId = useRef(0);
  const tagFollowRequestId = useRef(0);

  const [postText, setPostText] = useState("");
  const [postTextCursor, setPostTextCursor] = useState(0);
  const [mentionSuggestions, setMentionSuggestions] = useState<
    ProfileSuggestion[]
  >([]);
  const [mentionLoading, setMentionLoading] = useState(false);
  const [selectedMentions, setSelectedMentions] = useState<ProfileSuggestion[]>(
    [],
  );
  const [tagSearch, setTagSearch] = useState("");
  const [tagSuggestions, setTagSuggestions] = useState<ProfileSuggestion[]>([]);
  const [tagFollowSuggestions, setTagFollowSuggestions] = useState<
    ProfileSuggestion[]
  >([]);
  const [tagFollowLoadingMore, setTagFollowLoadingMore] = useState(false);
  const [tagFollowHasMore, setTagFollowHasMore] = useState(false);
  const [tagFollowOffset, setTagFollowOffset] = useState(0);
  const [tagLoading, setTagLoading] = useState(false);
  const [tagSearchError, setTagSearchError] = useState(false);
  const [selectedTags, setSelectedTags] = useState<ProfileSuggestion[]>([]);
  const [recordingBusy, setRecordingBusy] = useState(false);
  const hashtagRequestId = useRef(0);
  const [hashtagSearch, setHashtagSearch] = useState("");
  const [hashtagInputValue, setHashtagInputValue] = useState("");
  const [selectedHashtags, setSelectedHashtags] = useState<string[]>([]);
  const [hashtagSuggestions, setHashtagSuggestions] = useState<string[]>([]);
  const [hashtagLoading, setHashtagLoading] = useState(false);
  const [audience, setAudience] = useState<"public" | "private">("public");
  const [showAudienceMenu, setShowAudienceMenu] = useState(false);
  const [selectedTopic, setSelectedTopic] = useState<Option | null>(null);
  const [selectedRoom, setSelectedRoom] = useState<Option | null>(null);
  const [topics, setTopics] = useState<Option[]>([]);
  const [rooms, setRooms] = useState<Option[]>([]);
  const [media, setMedia] = useState<MediaDraft[]>([]);
  const [loadingOptions, setLoadingOptions] = useState(true);
  const [reshareLoading, setReshareLoading] = useState(
    Boolean(resharePostId || editPostId),
  );
  const [originalPostPreview, setOriginalPostPreview] =
    useState<OriginalPostPreview | null>(null);
  const [markAsReshared, setMarkAsReshared] = useState(true);
  const [posting, setPosting] = useState(false);

  const canPost =
    (isOriginalReshare
      ? Boolean(resharePostId && originalPostPreview)
      : postText.trim().length > 0 || media.length > 0) &&
    !recorderState.isRecording &&
    !audioRecorder.isRecording &&
    !recordingBusy &&
    !reshareLoading;

  const activeMention = useMemo(() => {
    const cursor = Math.min(Math.max(postTextCursor, 0), postText.length);
    const beforeCursor = postText.slice(0, cursor);
    const match = beforeCursor.match(
      /(?:^|[\s(\[{,;.!?:)])@([A-Za-z0-9_.]{0,30})$/,
    );
    if (!match) return null;
    const query = match[1] || "";
    const start = cursor - query.length - 1;
    return { query, start, end: cursor };
  }, [postText, postTextCursor]);

  const activeHashtag = useMemo(() => {
    const cursor = Math.min(Math.max(postTextCursor, 0), postText.length);
    const beforeCursor = postText.slice(0, cursor);
    const match = beforeCursor.match(
      /(?:^|[\s(\[{,;.!?:)])#([A-Za-z0-9_]{0,50})$/,
    );
    if (!match) return null;
    const query = match[1] || "";
    const start = cursor - query.length - 1;
    return { query, start, end: cursor };
  }, [postText, postTextCursor]);

  useEffect(() => {
    if (!activeMention) {
      mentionRequestId.current += 1;
      setMentionSuggestions([]);
      setMentionLoading(false);
      return;
    }

    const requestId = ++mentionRequestId.current;
    const timeout = setTimeout(async () => {
      setMentionLoading(true);
      try {
        // This RPC filters privacy preferences and reciprocal blocks in SQL.
        const { data, error } = await (supabase as any).rpc(
          "search_mentionable_profiles",
          {
            p_query: activeMention.query,
            p_limit: 12,
          },
        );
        if (error) throw error;
        if (requestId === mentionRequestId.current) {
          setMentionSuggestions(
            ((data ?? []) as ProfileSuggestion[]).filter(
              (person) =>
                typeof person.username === "string" &&
                person.username.trim().length > 0,
            ),
          );
        }
      } catch (error) {
        console.warn(
          "[1Go Create Post] Mention suggestions unavailable:",
          error,
        );
        if (requestId === mentionRequestId.current) setMentionSuggestions([]);
      } finally {
        if (requestId === mentionRequestId.current) setMentionLoading(false);
      }
    }, 180);

    return () => clearTimeout(timeout);
  }, [activeMention]);

  useEffect(() => {
    const rawQuery = tagSearch.trim();
    const query = rawQuery.replace(/^@+/, "").trim();
    const showRelationshipSuggestions = /^@+$/.test(rawQuery);

    if (!query && !showRelationshipSuggestions) {
      tagRequestId.current += 1;
      tagFollowRequestId.current += 1;
      setTagSuggestions([]);
      setTagFollowSuggestions([]);
      setTagFollowLoadingMore(false);
      setTagFollowHasMore(false);
      setTagFollowOffset(0);
      setTagLoading(false);
      setTagSearchError(false);
      return;
    }

    if (showRelationshipSuggestions) {
      tagRequestId.current += 1;
      const requestId = ++tagFollowRequestId.current;
      setTagSuggestions([]);
      setTagFollowSuggestions([]);
      setTagFollowLoadingMore(false);
      setTagFollowHasMore(false);
      setTagFollowOffset(0);
      setTagLoading(true);
      setTagSearchError(false);

      const timeout = setTimeout(async () => {
        try {
          const { data, error } = await (supabase as any).rpc(
            "get_taggable_follow_suggestions",
            { p_limit: 50, p_offset: 0 },
          );
          if (error) throw error;

          const rows: Record<string, any>[] = Array.isArray(data) ? data : [];
          const selectedIds = new Set(
            selectedTags.map((person) => String(person.user_id)),
          );
          const normalized = rows
            .map((row): ProfileSuggestion | null => {
              const userId = String(
                row.user_id ?? row.profile_id ?? row.id ?? "",
              ).trim();
              if (!userId) return null;
              return {
                user_id: userId,
                display_name:
                  String(
                    row.display_name ?? row.name ?? row.username ?? "1Go User",
                  ).trim() || "1Go User",
                username: normalizeUsername(String(row.username ?? "")) || null,
                profile_photo_url:
                  row.profile_photo_url ??
                  row.avatar_url ??
                  row.photo_url ??
                  null,
                relationship_group:
                  row.relationship_group === "follower"
                    ? "follower"
                    : "following",
              };
            })
            .filter(
              (person): person is ProfileSuggestion =>
                person !== null && !selectedIds.has(person.user_id),
            );
          const unique = [
            ...new Map(
              normalized.map((person) => [person.user_id, person]),
            ).values(),
          ];

          if (requestId === tagFollowRequestId.current) {
            setTagFollowSuggestions(unique);
            setTagFollowOffset(rows.length);
            setTagFollowHasMore(rows.length === 50);
          }
        } catch (error) {
          console.warn(
            "[1Go Create Post] Follow-based tag suggestions unavailable:",
            error,
          );
          if (requestId === tagFollowRequestId.current) {
            setTagFollowSuggestions([]);
            setTagSearchError(true);
          }
        } finally {
          if (requestId === tagFollowRequestId.current) setTagLoading(false);
        }
      }, 120);

      return () => {
        clearTimeout(timeout);
        if (requestId === tagFollowRequestId.current) {
          tagFollowRequestId.current += 1;
        }
      };
    }

    // Once the user types after @ (or types a name directly), search all
    // eligible profiles across 1Go rather than limiting results to relationships.
    tagFollowRequestId.current += 1;
    setTagFollowSuggestions([]);
    setTagFollowHasMore(false);
    setTagFollowOffset(0);

    const requestId = ++tagRequestId.current;
    setTagLoading(true);
    setTagSearchError(false);
    setTagSuggestions([]);

    const timeout = setTimeout(async () => {
      try {
        // The RPC is the eligibility gate. It applies the recipient's tag
        // preferences and both-direction block rules before returning anyone.
        const { data, error } = await (supabase as any).rpc(
          "search_taggable_profiles",
          {
            p_query: query,
            p_limit: 12,
          },
        );
        if (error) throw error;

        const rpcRows: Record<string, any>[] = Array.isArray(data)
          ? data
          : data &&
              typeof data === "object" &&
              Array.isArray((data as any).data)
            ? (data as any).data
            : data &&
                typeof data === "object" &&
                Array.isArray((data as any).results)
              ? (data as any).results
              : data && typeof data === "object"
                ? [data as Record<string, any>]
                : [];

        const rowIds = rpcRows
          .map((row) =>
            String(
              row.user_id ??
                row.profile_id ??
                row.profileId ??
                row.userId ??
                row.tagged_user_id ??
                row.taggedUserId ??
                row.target_user_id ??
                row.targetUserId ??
                row.id ??
                "",
            ).trim(),
          )
          .filter(Boolean);
        const handles = rpcRows
          .map((row) =>
            String(
              row.username ??
                row.user_name ??
                row.handle ??
                row.userName ??
                row.tagged_username ??
                "",
            )
              .trim()
              .replace(/^@+/, ""),
          )
          .filter(Boolean);

        const profileRows: any[] = [];
        const uniqueIds = [...new Set(rowIds)];
        for (let start = 0; start < uniqueIds.length; start += 300) {
          const batch = uniqueIds.slice(start, start + 300);
          const profileResult = await supabase
            .from("profiles")
            .select("id,display_name,username,profile_photo_url")
            .in("id", batch);
          if (profileResult.error) {
            console.warn(
              "[1Go Create Post] Profile names could not be hydrated by ID:",
              profileResult.error.message,
            );
            break;
          }
          profileRows.push(...(profileResult.data ?? []));
        }

        const hydratedHandles = new Set(
          profileRows.map((profile: any) =>
            String(profile.username || "")
              .trim()
              .toLowerCase(),
          ),
        );
        const missingHandles = [
          ...new Set(
            handles.filter(
              (handle) => !hydratedHandles.has(handle.toLowerCase()),
            ),
          ),
        ];
        for (let start = 0; start < missingHandles.length; start += 300) {
          const batch = missingHandles.slice(start, start + 300);
          const profileResult = await supabase
            .from("profiles")
            .select("id,display_name,username,profile_photo_url")
            .in("username", batch);
          if (profileResult.error) {
            console.warn(
              "[1Go Create Post] Profile names could not be hydrated by username:",
              profileResult.error.message,
            );
            break;
          }
          profileRows.push(...(profileResult.data ?? []));
        }

        const profileMap = new Map<string, any>(
          profileRows.map((profile: any) => [String(profile.id), profile]),
        );
        const profileByHandle = new Map<string, any>(
          profileRows.map((profile: any) => [
            String(profile.username || "")
              .trim()
              .toLowerCase(),
            profile,
          ]),
        );
        const selectedIds = new Set(
          selectedTags.map((item) => String(item.user_id)),
        );

        const normalized: ProfileSuggestion[] = rpcRows
          .map((row): ProfileSuggestion | null => {
            const rowId = String(
              row.user_id ??
                row.profile_id ??
                row.profileId ??
                row.userId ??
                row.tagged_user_id ??
                row.taggedUserId ??
                row.target_user_id ??
                row.targetUserId ??
                row.id ??
                "",
            ).trim();
            const rowHandle = String(
              row.username ??
                row.user_name ??
                row.handle ??
                row.userName ??
                row.tagged_username ??
                "",
            )
              .trim()
              .replace(/^@+/, "");

            const profile =
              (rowId ? profileMap.get(rowId) : undefined) ??
              (rowHandle
                ? profileByHandle.get(rowHandle.toLowerCase())
                : undefined);
            const userId = String(profile?.id ?? rowId).trim();
            if (!userId) return null;

            const username = String(profile?.username ?? rowHandle ?? "")
              .trim()
              .replace(/^@+/, "");
            const displayName = String(
              profile?.display_name ??
                row.display_name ??
                row.full_name ??
                row.name ??
                username ??
                "",
            ).trim();

            return {
              user_id: userId,
              display_name: displayName || username || "1Go User",
              username: username || null,
              profile_photo_url:
                profile?.profile_photo_url ??
                row.profile_photo_url ??
                row.avatar_url ??
                row.photo_url ??
                null,
            };
          })
          .filter(
            (person): person is ProfileSuggestion =>
              person !== null && !selectedIds.has(person.user_id),
          );

        const uniqueSuggestions = [
          ...new Map(
            normalized.map((person) => [person.user_id, person]),
          ).values(),
        ];
        if (requestId === tagRequestId.current) {
          setTagSuggestions(uniqueSuggestions);
        }
      } catch (error) {
        console.warn("[1Go Create Post] Tag suggestions unavailable:", error);
        if (requestId === tagRequestId.current) {
          setTagSuggestions([]);
          setTagSearchError(true);
        }
      } finally {
        if (requestId === tagRequestId.current) setTagLoading(false);
      }
    }, 180);

    return () => clearTimeout(timeout);
  }, [tagSearch, selectedTags]);

  useEffect(() => {
    const query = hashtagSearch
      .trim()
      .replace(/^#+/, "")
      .replace(/[^A-Za-z0-9_]/g, "")
      .toLowerCase();
    if (!query) {
      hashtagRequestId.current += 1;
      setHashtagSuggestions([]);
      setHashtagLoading(false);
      return;
    }

    const requestId = ++hashtagRequestId.current;
    const timeout = setTimeout(async () => {
      setHashtagLoading(true);
      try {
        // Suggestions are optional. Any syntactically valid hashtag can still
        // be published without selecting a result from this list.
        const { data, error } = await (supabase as any).rpc("search_hashtags", {
          p_query: query,
          p_limit: 10,
        });
        if (error) throw error;
        const suggestions = (Array.isArray(data) ? data : [])
          .map((row: any) =>
            String(row?.tag ?? row?.hashtag ?? "")
              .replace(/^#+/, "")
              .trim(),
          )
          .filter((tag: string) => /^[A-Za-z0-9_]{1,50}$/.test(tag));
        const selected = new Set(
          selectedHashtags.map((tag) => tag.toLowerCase()),
        );
        const unique = [
          ...new Map(
            suggestions.map((tag: string) => [tag.toLowerCase(), tag]),
          ).values(),
        ].filter((tag) => !selected.has(tag.toLowerCase()));
        if (requestId === hashtagRequestId.current)
          setHashtagSuggestions(unique);
      } catch (error) {
        console.warn(
          "[1Go Create Post] Hashtag suggestions unavailable:",
          error,
        );
        if (requestId === hashtagRequestId.current) setHashtagSuggestions([]);
      } finally {
        if (requestId === hashtagRequestId.current) setHashtagLoading(false);
      }
    }, 180);

    return () => clearTimeout(timeout);
  }, [hashtagSearch, selectedHashtags]);

  useEffect(() => {
    // Keep suggestions synchronized with the hashtag token at the current
    // cursor, not only the end of the text. This also works when editing an
    // existing hashtag in the middle of the post body.
    const nextQuery = activeHashtag?.query ?? "";
    setHashtagSearch((current) =>
      current === nextQuery ? current : nextQuery,
    );
  }, [activeHashtag?.query, activeHashtag?.start, activeHashtag?.end]);

  const commitHashtagInput = () => {
    const tag = hashtagInputValue
      .trim()
      .replace(/^#+/, "")
      .replace(/[^A-Za-z0-9_]/g, "")
      .slice(0, 50);
    if (!tag) return;
    setSelectedHashtags((current) =>
      current.length >= MAX_HASHTAGS ||
      current.some((item) => item.toLowerCase() === tag.toLowerCase())
        ? current
        : [...current, tag],
    );
    setHashtagInputValue("");
    setHashtagSearch("");
    setHashtagSuggestions([]);
  };

  const handlePostTextChange = (value: string) => {
    setPostText(value);
    setPostTextCursor(value.length);
    const hashtagMatch = value.match(
      /(?:^|[\s(\[{,;.!?:)])#([A-Za-z0-9_]{0,50})$/,
    );
    setHashtagSearch(hashtagMatch ? hashtagMatch[1] : "");
    setSelectedMentions((current) =>
      current.filter((mention) =>
        hasMentionToken(value, String(mention.username || "")),
      ),
    );
  };

  const selectHashtag = (tag: string) => {
    if (!activeHashtag) return;
    const token = `#${tag} `;
    const nextText =
      postText.slice(0, activeHashtag.start) +
      token +
      postText.slice(activeHashtag.end);
    const nextCursor = activeHashtag.start + token.length;
    setPostText(nextText);
    setPostTextCursor(nextCursor);
    setSelectedHashtags((current) =>
      current.some((item) => item.toLowerCase() === tag.toLowerCase())
        ? current
        : [...current, tag],
    );
    setHashtagSearch("");
    setHashtagSuggestions([]);
  };

  const selectMention = (suggestion: ProfileSuggestion) => {
    if (!activeMention || !suggestion.username) return;
    const token = `@${suggestion.username} `;
    const nextText =
      postText.slice(0, activeMention.start) +
      token +
      postText.slice(activeMention.end);
    const nextCursor = activeMention.start + token.length;
    setPostText(nextText);
    setPostTextCursor(nextCursor);
    setSelectedMentions((current) =>
      current.some((item) => item.user_id === suggestion.user_id)
        ? current
        : [...current, suggestion],
    );
    setMentionSuggestions([]);
  };

  const loadMoreTagFollowSuggestions = async () => {
    if (
      !/^@+$/.test(tagSearch.trim()) ||
      tagFollowLoadingMore ||
      !tagFollowHasMore
    )
      return;

    setTagFollowLoadingMore(true);
    try {
      const { data, error } = await (supabase as any).rpc(
        "get_taggable_follow_suggestions",
        { p_limit: 50, p_offset: tagFollowOffset },
      );
      if (error) throw error;

      const rows: Record<string, any>[] = Array.isArray(data) ? data : [];
      const selectedIds = new Set(
        selectedTags.map((person) => String(person.user_id)),
      );
      const existingIds = new Set(
        tagFollowSuggestions.map((person) => person.user_id),
      );
      const next = rows
        .map((row): ProfileSuggestion | null => {
          const userId = String(
            row.user_id ?? row.profile_id ?? row.id ?? "",
          ).trim();
          if (!userId) return null;
          return {
            user_id: userId,
            display_name:
              String(
                row.display_name ?? row.name ?? row.username ?? "1Go User",
              ).trim() || "1Go User",
            username: normalizeUsername(String(row.username ?? "")) || null,
            profile_photo_url:
              row.profile_photo_url ?? row.avatar_url ?? row.photo_url ?? null,
            relationship_group:
              row.relationship_group === "follower" ? "follower" : "following",
          };
        })
        .filter(
          (person): person is ProfileSuggestion =>
            person !== null &&
            !selectedIds.has(person.user_id) &&
            !existingIds.has(person.user_id),
        );

      setTagFollowSuggestions((current) => [...current, ...next]);
      setTagFollowOffset((current) => current + rows.length);
      setTagFollowHasMore(rows.length === 50);
    } catch (error) {
      console.warn(
        "[1Go Create Post] More follow-based tag suggestions unavailable:",
        error,
      );
      Alert.alert(
        "Unable to load more people",
        error instanceof Error ? error.message : "Please try again.",
      );
    } finally {
      setTagFollowLoadingMore(false);
    }
  };

  const addTag = (suggestion: ProfileSuggestion) => {
    setSelectedTags((current) =>
      current.some((item) => item.user_id === suggestion.user_id)
        ? current
        : [...current, suggestion],
    );
    setTagSearch("");
    setTagSuggestions([]);
  };

  const startVoiceRecording = async () => {
    if (
      posting ||
      recordingBusy ||
      recorderState.isRecording ||
      audioRecorder.isRecording
    )
      return;
    try {
      setRecordingBusy(true);
      const permission = await AudioModule.requestRecordingPermissionsAsync();
      if (!permission.granted) {
        Alert.alert(
          "Microphone permission",
          "Allow microphone access in your device settings to record a voice note.",
        );
        return;
      }
      await setAudioModeAsync({
        playsInSilentMode: true,
        allowsRecording: true,
      });
      await audioRecorder.prepareToRecordAsync();
      audioRecorder.record();
    } catch (error: any) {
      console.error(
        "[1Go Create Post] Voice recording could not start:",
        error,
      );
      Alert.alert(
        "Unable to record",
        error?.message || "We couldn't start the voice recording.",
      );
      try {
        await setAudioModeAsync({
          playsInSilentMode: true,
          allowsRecording: false,
        });
      } catch {}
    } finally {
      setRecordingBusy(false);
    }
  };

  const finishVoiceRecording = async (saveRecording: boolean) => {
    if (!audioRecorder.isRecording && !recorderState.isRecording) return;
    setRecordingBusy(true);
    const durationMs = Math.max(
      recorderState.durationMillis || 0,
      Math.round((audioRecorder.currentTime || 0) * 1000),
    );
    try {
      await audioRecorder.stop();
      const uri = audioRecorder.uri;
      await setAudioModeAsync({
        playsInSilentMode: true,
        allowsRecording: false,
      });
      if (saveRecording && uri) {
        const mimeType = getAudioMimeType(uri);
        const extension = extensionForMime(mimeType, "m4a");
        setMedia((current) => [
          ...current,
          {
            uri,
            mimeType,
            mediaType: "audio",
            durationMs,
            name: `voice-note-${Date.now()}.${extension}`,
          },
        ]);
      }
    } catch (error: any) {
      console.error(
        "[1Go Create Post] Voice recording could not be saved:",
        error,
      );
      Alert.alert(
        "Recording unavailable",
        error?.message || "We couldn't finish that voice note.",
      );
    } finally {
      setRecordingBusy(false);
    }
  };

  // useAudioRecorder owns and releases its native recorder on unmount. Do not
  // access audioRecorder.isRecording/stop() from a second unmount cleanup: the
  // native shared object may already have been released by the hook.

  const loadOptions = useCallback(async () => {
    setLoadingOptions(true);
    try {
      const {
        data: { user },
        error: userError,
      } = await supabase.auth.getUser();

      if (userError) throw userError;
      if (!user) throw new Error("You must be signed in to create a post.");

      const interestResult = await supabase
        .from("interests")
        .select("*")
        .limit(100);
      if (interestResult.error) throw interestResult.error;

      const interestOptions: Option[] = (interestResult.data ?? [])
        .map((row: Record<string, unknown>) => {
          const id = typeof row.id === "string" ? row.id : "";
          return id
            ? { id, label: labelFromRecord(row, id.slice(0, 8)) }
            : null;
        })
        .filter(Boolean) as Option[];

      // Only show rooms the current user belongs to. During a reshare, the
      // original post's room is added separately from the selected source post
      // so it remains available even when the user is not a member of it.
      let roomOptions: Option[] = [];
      const membershipResult = await supabase
        .from("room_members")
        .select("room_id")
        .eq("user_id", user.id)
        .eq("status", "active");
      if (membershipResult.error) throw membershipResult.error;

      const roomIds = (membershipResult.data ?? [])
        .map((row: { room_id: string | null }) => row.room_id)
        .filter(Boolean) as string[];

      if (roomIds.length) {
        const roomsResult = await supabase
          .from("rooms")
          .select("*")
          .in("id", roomIds)
          .in("status", ["active", "locked"])
          .order("created_at", { ascending: false });

        if (roomsResult.error) throw roomsResult.error;

        roomOptions = await Promise.all(
          (roomsResult.data ?? []).map(
            async (row: Record<string, unknown>) => ({
              id: String(row.id),
              label: typeof row.name === "string" ? row.name : String(row.id),
              imageUrl: await resolveRoomImageUrl(getRoomImageValue(row)),
            }),
          ),
        );
      }

      setTopics(interestOptions);
      setRooms(roomOptions);
    } catch (error: any) {
      Alert.alert(
        "Unable to load post options",
        error?.message || "We could not load your topics and rooms.",
      );
    } finally {
      setLoadingOptions(false);
    }
  }, [resharePostId]);

  useEffect(() => {
    if (isOriginalReshare) {
      setLoadingOptions(false);
      return;
    }
    void loadOptions();
  }, [isOriginalReshare, loadOptions]);

  useEffect(() => {
    const sourcePostId = editPostId || resharePostId;
    if (!sourcePostId) {
      setReshareLoading(false);
      return;
    }

    let active = true;
    const loadReshareDraft = async () => {
      setReshareLoading(true);
      try {
        const { data: sourcePost, error: sourcePostError } = await supabase
          .from("posts")
          .select(
            "id,author_user_id,author_organization_id,room_id,topic_id,body,visibility,created_at,updated_at",
          )
          .eq("id", String(sourcePostId))
          .maybeSingle();
        if (sourcePostError) throw sourcePostError;
        if (!sourcePost) throw new Error("This post is no longer available.");
        if (isEditingPost) {
          const { data: authData, error: authError } =
            await supabase.auth.getUser();
          if (authError) throw authError;
          if (
            !authData.user ||
            sourcePost.author_user_id !== authData.user.id
          ) {
            throw new Error("You can only edit posts that you created.");
          }
        }
        if (isOriginalReshare && sourcePost.visibility !== "public") {
          throw new Error(
            "Only public posts can be reshared as an original post.",
          );
        }

        const [mediaResult, tagResult, mentionResult] = await Promise.all([
          supabase
            .from("post_media")
            .select("id,media_url,media_type,sort_order,duration_ms")
            .eq("post_id", String(sourcePostId))
            .order("sort_order", { ascending: true }),
          supabase
            .from("post_tags")
            .select("tagged_user_id")
            .eq("post_id", String(sourcePostId)),
          supabase
            .from("post_mentions")
            .select("mentioned_user_id,username_at_mention")
            .eq("post_id", String(sourcePostId)),
        ]);
        if (mediaResult.error) throw mediaResult.error;

        const mediaRows = mediaResult.data ?? [];
        const mediaDrafts: MediaDraft[] = await Promise.all(
          (mediaRows ?? []).map(async (row: Record<string, unknown>, index) => {
            const source = String(row.media_url ?? "");
            if (!source)
              throw new Error("A media attachment could not be read.");

            const storagePath = /^https?:\/\//i.test(source)
              ? null
              : normalizePostMediaPath(source);
            let uri = source;
            if (storagePath) {
              const { data: signedUrl, error: signedUrlError } =
                await supabase.storage
                  .from(STORAGE_BUCKET)
                  .createSignedUrl(storagePath, 60 * 60);
              if (signedUrlError || !signedUrl?.signedUrl) {
                throw (
                  signedUrlError ||
                  new Error("A media attachment could not be opened.")
                );
              }
              uri = signedUrl.signedUrl;
            }

            const rawType = String(row.media_type ?? "image").toLowerCase();
            const mediaType: MediaDraft["mediaType"] = rawType.includes("video")
              ? "video"
              : rawType.includes("audio")
                ? "audio"
                : "image";
            const sourceExtension = source
              .split("?")[0]
              .split(".")
              .pop()
              ?.toLowerCase();
            const inferredMimeType: Record<string, string> = {
              png: "image/png",
              webp: "image/webp",
              gif: "image/gif",
              heic: "image/heic",
              jpg: "image/jpeg",
              jpeg: "image/jpeg",
              mov: "video/quicktime",
              mp4: "video/mp4",
              webm: "video/webm",
              m4a: "audio/mp4",
              mp3: "audio/mpeg",
              wav: "audio/wav",
              ogg: "audio/ogg",
              aac: "audio/aac",
              "3gp": "audio/3gpp",
            };
            const mimeType = rawType.includes("/")
              ? rawType
              : inferredMimeType[sourceExtension || ""] ||
                (mediaType === "video"
                  ? "video/mp4"
                  : mediaType === "audio"
                    ? "audio/mp4"
                    : "image/jpeg");
            const extension = extensionForMime(
              mimeType,
              mediaType === "video"
                ? "mp4"
                : mediaType === "audio"
                  ? "m4a"
                  : "jpg",
            );

            return {
              uri,
              storagePath,
              mimeType,
              mediaType,
              name: `reshared-${index + 1}.${extension}`,
              durationMs:
                row.duration_ms == null ? null : Number(row.duration_ms),
              postMediaId: String(row.id || "") || null,
            };
          }),
        );

        const tagRows = tagResult.error ? [] : (tagResult.data ?? []);
        const mentionRows = mentionResult.error
          ? []
          : (mentionResult.data ?? []);
        let routeTaggedPeople: Array<{
          userId: string;
          displayName: string;
          username: string | null;
        }> = [];
        if (typeof reshareTaggedPeople === "string") {
          try {
            const parsed = JSON.parse(reshareTaggedPeople);
            if (Array.isArray(parsed)) {
              routeTaggedPeople = parsed
                .map((person: any) => ({
                  userId: String(person.userId ?? ""),
                  displayName: String(person.displayName ?? "1Go User"),
                  username: person.username ? String(person.username) : null,
                }))
                .filter((person) => Boolean(person.userId));
            }
          } catch {
            routeTaggedPeople = [];
          }
        }
        const taggedIds = [
          ...new Set([
            ...routeTaggedPeople.map((person) => person.userId),
            ...tagRows
              .map((row: { tagged_user_id: string }) => row.tagged_user_id)
              .filter(Boolean),
          ]),
        ];
        const mentionedIds = mentionRows
          .map((row: { mentioned_user_id: string }) => row.mentioned_user_id)
          .filter(Boolean);
        const profileIds = [...new Set([...taggedIds, ...mentionedIds])];
        let profileMap = new Map<string, ProfileSuggestion>();
        if (profileIds.length) {
          const { data: profileRows, error: profileError } = await supabase
            .from("profiles")
            .select("id,display_name,username,profile_photo_url")
            .in("id", profileIds);
          if (profileError) {
            console.warn(
              "[1Go Create Post] Could not restore reshare tags and mentions:",
              profileError,
            );
          } else {
            profileMap = new Map(
              (profileRows ?? []).map((row: any) => [
                String(row.id),
                {
                  user_id: String(row.id),
                  display_name: row.display_name ?? null,
                  username: row.username ?? null,
                  profile_photo_url: row.profile_photo_url ?? null,
                } satisfies ProfileSuggestion,
              ]),
            );
          }
        }

        const routeTagMap = new Map(
          routeTaggedPeople.map((person) => [person.userId, person]),
        );
        const restoredTags = taggedIds
          .map((id: string) => {
            const routeTag = routeTagMap.get(id);
            const profile = profileMap.get(id);
            if (!routeTag && !profile) return null;
            return {
              user_id: id,
              display_name:
                routeTag?.displayName || profile?.display_name || null,
              username: routeTag?.username || profile?.username || null,
              profile_photo_url: profile?.profile_photo_url || null,
            };
          })
          .filter(Boolean) as ProfileSuggestion[];
        const restoredMentions = mentionRows
          .map(
            (row: {
              mentioned_user_id: string;
              username_at_mention: string | null;
            }) => {
              const profile = profileMap.get(row.mentioned_user_id);
              if (!profile) return null;
              return {
                ...profile,
                username: row.username_at_mention || profile.username,
              };
            },
          )
          .filter(Boolean) as ProfileSuggestion[];

        let roomOption: Option | null = null;
        const roomId =
          typeof sourcePost.room_id === "string" ? sourcePost.room_id : null;
        if (roomId) {
          const { data: roomRow, error: roomError } = await supabase
            .from("rooms")
            .select("*")
            .eq("id", roomId)
            .maybeSingle();
          if (roomError) {
            console.warn(
              "[1Go Create Post] Original post room could not be loaded:",
              roomError.message,
            );
          }
          if (typeof roomRow?.name === "string" && roomRow.name.trim()) {
            roomOption = {
              id: roomId,
              label: roomRow.name.trim(),
              imageUrl: await resolveRoomImageUrl(
                getRoomImageValue(roomRow as Record<string, unknown>),
              ),
            };
          } else if (!isOriginalReshare) {
            // Keep the existing editable-copy reshare option's fallback unchanged.
            roomOption = {
              id: roomId,
              label: "Original room",
              imageUrl: await resolveRoomImageUrl(
                getRoomImageValue(roomRow as Record<string, unknown> | null),
              ),
            };
          }
        }

        let originalTopicName: string | null = null;
        const originalTopicId =
          typeof sourcePost.topic_id === "string" ? sourcePost.topic_id : null;
        if ((isOriginalReshare || isEditingPost) && originalTopicId) {
          const { data: topicRow, error: topicError } = await supabase
            .from("interests")
            .select("name")
            .eq("id", originalTopicId)
            .maybeSingle();
          if (topicError) {
            console.warn(
              "[1Go Create Post] Original post topic could not be loaded:",
              topicError.message,
            );
          } else {
            originalTopicName = topicRow?.name || null;
          }
        }

        if (!active) return;

        if (isOriginalReshare) {
          const authorUserId =
            typeof sourcePost.author_user_id === "string"
              ? sourcePost.author_user_id
              : null;
          const authorOrganizationId =
            typeof sourcePost.author_organization_id === "string"
              ? sourcePost.author_organization_id
              : null;
          let authorName = "1Go User";
          let authorUsername: string | null = null;
          let authorAvatarPath: string | null = null;

          if (authorOrganizationId) {
            const { data: organization, error: organizationError } =
              await supabase
                .from("organizations")
                .select("name,username,logo_url")
                .eq("id", authorOrganizationId)
                .maybeSingle();
            if (organizationError) throw organizationError;
            authorName = organization?.name || "Organization";
            authorUsername = organization?.username || null;
            authorAvatarPath = organization?.logo_url || null;
          } else if (authorUserId) {
            const { data: profile, error: profileError } = await supabase
              .from("profiles")
              .select("display_name,username,profile_photo_url")
              .eq("id", authorUserId)
              .maybeSingle();
            if (profileError) throw profileError;
            authorName =
              profile?.display_name || profile?.username || "1Go User";
            authorUsername = profile?.username || null;
            authorAvatarPath = profile?.profile_photo_url || null;
          }

          let authorAvatarUrl: string | null = null;
          if (authorAvatarPath) {
            if (
              /^https?:\/\//i.test(authorAvatarPath) &&
              !authorAvatarPath.includes("/storage/v1/object/")
            ) {
              authorAvatarUrl = authorAvatarPath;
            } else {
              const avatarPath = normalizePostMediaPath(authorAvatarPath);
              const { data: avatarData } = await supabase.storage
                .from(STORAGE_BUCKET)
                .createSignedUrl(avatarPath, 60 * 60);
              authorAvatarUrl = avatarData?.signedUrl || null;
            }
          }

          setOriginalPostPreview({
            id: String(sourcePost.id),
            authorUserId,
            authorOrganizationId,
            authorName,
            authorUsername,
            authorAvatarUrl,
            postedAt:
              typeof sourcePost.created_at === "string"
                ? sourcePost.created_at
                : null,
            text: String(sourcePost.body ?? ""),
            taggedPeople: restoredTags.map((person) => ({
              userId: person.user_id,
              displayName: person.display_name || person.username || "1Go User",
              username: normalizeUsername(person.username) || null,
            })),
            roomName: roomOption?.label || null,
            topicName: originalTopicName,
            media: mediaDrafts.map((item, index) => ({
              id: `${String(sourcePost.id)}-original-${index}`,
              uri: item.uri,
              mediaType: item.mediaType,
              durationMs: item.durationMs,
            })),
          });
          setPostText("");
          setMedia([]);
        } else {
          setPostText(String(sourcePost.body ?? ""));
          setMedia(mediaDrafts);
          setSelectedHashtags(
            normalizeHashtagInput(String(sourcePost.body ?? "")),
          );
        }
        setSelectedTopic(
          typeof sourcePost.topic_id === "string" && sourcePost.topic_id
            ? {
                id: sourcePost.topic_id,
                label: originalTopicName || sourcePost.topic_id,
              }
            : null,
        );
        setSelectedRoom(roomOption);
        setMedia(mediaDrafts);
        setSelectedTags(restoredTags);
        setSelectedMentions(restoredMentions);
        setAudience(
          isEditingPost && sourcePost.visibility === "private"
            ? "private"
            : "public",
        );
      } catch (error: any) {
        console.error("[1Go Create Post] Could not prepare reshare:", error);
        if (active) {
          Alert.alert(
            "Could not open post for editing",
            error?.message || "We couldn't prepare this post for sharing.",
          );
        }
      } finally {
        if (active) setReshareLoading(false);
      }
    };

    void loadReshareDraft();
    return () => {
      active = false;
    };
  }, [
    resharePostId,
    editPostId,
    reshareTaggedPeople,
    isOriginalReshare,
    isEditingPost,
  ]);

  const pickMedia = async (kind: "image" | "video") => {
    try {
      const permission =
        await ImagePicker.requestMediaLibraryPermissionsAsync();

      if (!permission.granted) {
        Alert.alert(
          "Photos permission",
          "Allow photo access to choose media for your post.",
        );
        return;
      }

      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: kind === "image" ? ["images"] : ["videos"],
        allowsMultipleSelection: true,
        selectionLimit: 0,
        // Keep the picker output untouched; the shared optimizer below applies
        // one controlled image-compression pass rather than compressing twice.
        quality: 1,
        // Expo's built-in video export preset is supported on iOS. Android
        // requires a backend/native transcoder for equivalent video compression.
        ...(kind === "video" && Platform.OS === "ios"
          ? {
              videoExportPreset: ImagePicker.VideoExportPreset.H264_1280x720,
            }
          : {}),
      });

      if (result.canceled || !result.assets?.length) return;

      // Keep every asset returned by the native multi-select picker. Images
      // are optimized before they enter the upload queue; videos retain their
      // selected URI (iOS applies the 720p H.264 export preset above).
      const drafts: MediaDraft[] = await Promise.all(
        result.assets.map(async (asset) => {
          const originalMimeType =
            asset.mimeType || (kind === "image" ? "image/jpeg" : "video/mp4");
          let uri = asset.uri;
          let mimeType = originalMimeType;

          if (kind === "image") {
            const optimized = await optimizeImageForUpload(
              asset.uri,
              originalMimeType,
              asset.width,
              asset.height,
              2048,
              0.88,
            );
            uri = optimized.uri;
            mimeType = optimized.mimeType;
          }

          const generatedName = `${kind}-${Date.now()}-${Math.random()
            .toString(36)
            .slice(2)}.${extensionForMime(
            mimeType,
            kind === "image" ? "jpg" : "mp4",
          )}`;
          const originalBaseName = asset.fileName?.replace(/\.[^.]+$/, "");

          return {
            uri,
            mimeType,
            mediaType: kind,
            name: originalBaseName
              ? `${originalBaseName}.${extensionForMime(
                  mimeType,
                  kind === "image" ? "jpg" : "mp4",
                )}`
              : generatedName,
          };
        }),
      );

      setMedia((current) => [...current, ...drafts]);
    } catch (error) {
      console.error("[1Go Create Post] Media picker failed:", error);
      Alert.alert("Media unavailable", "We couldn't select that media.");
    }
  };

  const uploadMedia = async (
    userId: string,
    item: MediaDraft,
    index: number,
  ) => {
    let arrayBuffer: ArrayBuffer | null = null;
    let downloadedFile: File | null = null;

    try {
      if (item.storagePath) {
        // Read a saved post attachment through Expo's native file downloader.
        // Supabase Storage download() creates a React Native Blob here, which
        // is slower and can fail while converting the Blob back to bytes.
        const { data, error } = await supabase.storage
          .from(STORAGE_BUCKET)
          .createSignedUrl(item.storagePath, 10 * 60);
        if (error || !data?.signedUrl) {
          throw (
            error || new Error(`Media item ${index + 1} could not be read.`)
          );
        }
        const destination = new File(
          Paths.cache,
          `1go-reshare-${Date.now()}-${index}-${Math.random()
            .toString(36)
            .slice(2, 8)}.${extensionForMime(
            item.mimeType,
            item.mediaType === "image"
              ? "jpg"
              : item.mediaType === "audio"
                ? "m4a"
                : "mp4",
          )}`,
        );
        downloadedFile = await File.downloadFileAsync(
          data.signedUrl,
          destination,
        );
        arrayBuffer = await downloadedFile.arrayBuffer();
      } else if (/^https?:\/\//i.test(item.uri)) {
        const destination = new File(
          Paths.cache,
          `1go-reshare-${Date.now()}-${index}-${Math.random()
            .toString(36)
            .slice(2, 8)}.${extensionForMime(
            item.mimeType,
            item.mediaType === "image"
              ? "jpg"
              : item.mediaType === "audio"
                ? "m4a"
                : "mp4",
          )}`,
        );
        downloadedFile = await File.downloadFileAsync(item.uri, destination);
        arrayBuffer = await downloadedFile.arrayBuffer();
      } else {
        const file = new File(item.uri);
        arrayBuffer = await file.arrayBuffer();
      }
    } finally {
      try {
        await downloadedFile?.delete();
      } catch {
        // Preserve the read/upload error if the temporary cache file is stale.
      }
    }

    if (!arrayBuffer || !arrayBuffer.byteLength) {
      throw new Error(`The selected ${item.mediaType} could not be read.`);
    }

    if (arrayBuffer.byteLength > MAX_FILE_SIZE) {
      throw new Error(
        `Media item ${index + 1} is larger than the 25 MB upload limit.`,
      );
    }

    const extension = extensionForMime(
      item.mimeType,
      item.mediaType === "image"
        ? "jpg"
        : item.mediaType === "audio"
          ? "m4a"
          : "mp4",
    );

    const path = `posts/${userId}/${Date.now()}-${index}-${Math.random()
      .toString(36)
      .slice(2)}.${extension}`;

    const { error } = await supabase.storage
      .from(STORAGE_BUCKET)
      .upload(path, arrayBuffer, {
        contentType: item.mimeType,
        cacheControl: "3600",
        upsert: false,
      });

    if (error) throw error;

    return {
      path,
      mediaType: item.mediaType,
      durationMs: item.durationMs ?? null,
    };
  };

  const handlePost = async () => {
    if (
      !canPost ||
      posting ||
      reshareLoading ||
      recorderState.isRecording ||
      audioRecorder.isRecording ||
      recordingBusy
    )
      return;

    setPosting(true);
    const uploadedPaths: string[] = [];
    let createdPostId: string | null = null;

    try {
      const {
        data: { user },
        error: userError,
      } = await supabase.auth.getUser();

      if (userError) throw userError;
      if (!user) throw new Error("You must be signed in to create a post.");

      if (isOriginalReshare) {
        if (!resharePostId || !originalPostPreview) {
          throw new Error("The original post could not be loaded.");
        }

        // A native reshare is a new feed post containing only the sharer's
        // commentary. Its source is linked separately, so the original author,
        // text and media remain untouched and are rendered as an embedded post.
        const { data: resharePost, error: resharePostError } = await supabase
          .from("posts")
          .insert({
            author_user_id: user.id,
            room_id: null,
            topic_id: null,
            body: postText.trim(),
            visibility: "public",
          })
          .select("id")
          .single();
        if (resharePostError) throw resharePostError;
        createdPostId = String(resharePost.id);

        const { error: relationError } = await (supabase as any)
          .from("post_reshares")
          .insert({
            post_id: createdPostId,
            original_post_id: String(resharePostId),
          });
        if (relationError) throw relationError;

        const { error: shareError } = await supabase
          .from("post_shares")
          .insert({
            post_id: String(resharePostId),
            user_id: user.id,
          });
        if (shareError) throw shareError;

        Alert.alert("Shared", "Your post is now on your profile.", [
          {
            text: "Done",
            onPress: () =>
              router.replace({ pathname: "/(app)/(tabs)/profile" } as never),
          },
        ]);
        return;
      }

      const uploaded: Array<{
        path: string;
        mediaType: "image" | "video" | "audio";
        durationMs: number | null;
      }> = [];
      // Upload sequentially so the storage and post_media sort_order exactly
      // match the order in which the author added pictures, videos and audio.
      for (let index = 0; index < media.length; index += 1) {
        const item = media[index];
        if (isEditingPost && item.postMediaId && item.storagePath) {
          uploaded.push({
            path: item.storagePath,
            mediaType: item.mediaType,
            durationMs: item.durationMs ?? null,
          });
          continue;
        }
        const result = await uploadMedia(user.id, item, index);
        uploaded.push(result);
        uploadedPaths.push(result.path);
      }

      const typedHashtag = hashtagInputValue
        .trim()
        .replace(/^#+/, "")
        .replace(/[^A-Za-z0-9_]/g, "")
        .slice(0, 50);
      const hashtagsToAppend = typedHashtag
        ? [...selectedHashtags, typedHashtag]
        : selectedHashtags;
      // Do not strip hashtags typed directly into the caption. Suggestions are
      // discovery helpers, not an approval gate.
      const body = appendHashtagsToText(postText, hashtagsToAppend);
      const mentionsToSave = selectedMentions.filter((mention) =>
        hasMentionToken(body, String(mention.username || "")),
      );
      const uniqueMentions = Array.from(
        new Map(mentionsToSave.map((item) => [item.user_id, item])).values(),
      );
      const uniqueTags = Array.from(
        new Map(selectedTags.map((item) => [item.user_id, item])).values(),
      );

      let postId: string;
      let previousMediaRows: Array<{ id: string; media_url: string }> = [];
      if (isEditingPost && editPostId) {
        const { data: oldMediaRows, error: oldMediaError } = await supabase
          .from("post_media")
          .select("id,media_url")
          .eq("post_id", editPostId);
        if (oldMediaError) throw oldMediaError;
        previousMediaRows = (oldMediaRows ?? []) as Array<{
          id: string;
          media_url: string;
        }>;

        const { data: updatedPost, error: postUpdateError } = await supabase
          .from("posts")
          .update({
            room_id: selectedRoom?.id ?? null,
            topic_id: selectedTopic?.id ?? null,
            body,
            visibility: audience,
            updated_at: new Date().toISOString(),
          })
          .eq("id", editPostId)
          .eq("author_user_id", user.id)
          .select("id")
          .maybeSingle();
        if (postUpdateError) throw postUpdateError;
        if (!updatedPost?.id)
          throw new Error(
            "This post could not be updated. Check that you still own it.",
          );
        postId = String(updatedPost.id);

        const retainedMediaIds = new Set(
          media.map((item) => String(item.postMediaId || "")).filter(Boolean),
        );
        const removedMediaRows = previousMediaRows.filter(
          (row) => !retainedMediaIds.has(row.id),
        );
        if (removedMediaRows.length) {
          const { error: deleteMediaError } = await supabase
            .from("post_media")
            .delete()
            .in(
              "id",
              removedMediaRows.map((row) => row.id),
            );
          if (deleteMediaError) throw deleteMediaError;
        }

        const newMediaRows: Array<{
          post_id: string;
          media_url: string;
          media_type: "image" | "video" | "audio";
          duration_ms: number | null;
          sort_order: number;
        }> = [];
        for (let index = 0; index < uploaded.length; index += 1) {
          const row = {
            post_id: postId,
            media_url: uploaded[index].path,
            media_type: uploaded[index].mediaType,
            duration_ms: uploaded[index].durationMs,
            sort_order: index,
          };
          const existingMediaId = media[index]?.postMediaId;
          if (existingMediaId) {
            const { error: updateMediaError } = await supabase
              .from("post_media")
              .update({
                media_url: row.media_url,
                media_type: row.media_type,
                duration_ms: row.duration_ms,
                sort_order: row.sort_order,
              })
              .eq("id", existingMediaId)
              .eq("post_id", postId);
            if (updateMediaError) throw updateMediaError;
          } else {
            newMediaRows.push(row);
          }
        }
        if (newMediaRows.length) {
          const { error: insertMediaError } = await supabase
            .from("post_media")
            .insert(newMediaRows);
          if (insertMediaError) throw insertMediaError;
        }
      } else {
        const { data: post, error: postError } = await supabase
          .from("posts")
          .insert({
            author_user_id: user.id,
            room_id: selectedRoom?.id ?? null,
            topic_id: selectedTopic?.id ?? null,
            body,
            visibility: audience,
          })
          .select("id")
          .single();

        if (postError) throw postError;
        postId = String(post.id);
        createdPostId = postId;

        if (uploaded.length) {
          const { error: mediaError } = await supabase
            .from("post_media")
            .insert(
              uploaded.map((item, index) => ({
                post_id: postId,
                media_url: item.path,
                media_type: item.mediaType,
                duration_ms: item.durationMs,
                sort_order: index,
              })),
            );
          if (mediaError) throw mediaError;
        }
      }

      if (isEditingPost) {
        const { error: deleteMentionsError } = await supabase
          .from("post_mentions")
          .delete()
          .eq("post_id", postId);
        if (deleteMentionsError) throw deleteMentionsError;
        const { error: deleteTagsError } = await supabase
          .from("post_tags")
          .delete()
          .eq("post_id", postId);
        if (deleteTagsError) throw deleteTagsError;
      }

      // Persist only suggestions the author explicitly selected. The matching
      // RLS policies re-check privacy and block rules when rows are inserted.
      if (uniqueMentions.length) {
        const { error: mentionError } = await supabase
          .from("post_mentions")
          .insert(
            uniqueMentions.map((mention) => ({
              post_id: postId,
              mentioned_user_id: mention.user_id,
              created_by: user.id,
              username_at_mention: mention.username,
            })),
          );
        if (mentionError) throw mentionError;
      }

      if (uniqueTags.length) {
        const { error: tagError } = await supabase.from("post_tags").insert(
          uniqueTags.map((tag) => ({
            post_id: postId,
            tagged_user_id: tag.user_id,
            tagged_by: user.id,
          })),
        );
        if (tagError) throw tagError;
      }

      if (resharePostId) {
        const { error: shareError } = await supabase
          .from("post_shares")
          .insert({
            post_id: String(resharePostId),
            user_id: user.id,
          });
        if (shareError) throw shareError;

        if (markAsReshared) {
          const { error: markerError } = await supabase
            .from("post_shares")
            .insert({
              post_id: postId,
              user_id: user.id,
            });
          if (markerError) throw markerError;
        }
      }

      if (isEditingPost) {
        const retainedPaths = new Set(uploaded.map((item) => item.path));
        const removedPaths = previousMediaRows
          .map((row) => normalizePostMediaPath(String(row.media_url || "")))
          .filter(
            (path) =>
              Boolean(path) &&
              !/^https?:\/\//i.test(path) &&
              !retainedPaths.has(path),
          );
        if (removedPaths.length) {
          const { error: cleanupOldMediaError } = await supabase.storage
            .from(STORAGE_BUCKET)
            .remove(removedPaths);
          if (cleanupOldMediaError)
            console.warn(
              "[1Go Create Post] Old edited-post media could not be removed:",
              cleanupOldMediaError.message,
            );
        }
        Alert.alert("Post updated", "Your changes have been saved.", [
          { text: "Done", onPress: () => router.back() },
        ]);
      } else {
        Alert.alert("Posted", "Your post has been published.", [
          {
            text: "Done",
            onPress: () =>
              router.replace({
                pathname: "/(app)/(tabs)/profile",
              } as never),
          },
        ]);
      }
    } catch (error: any) {
      // If any post_media/mention/tag insert fails, remove the incomplete post
      // as well as its uploaded objects. The database triggers then cascade
      // cleanly and do not leave a half-published post behind.
      if (createdPostId && !isEditingPost) {
        const { error: rollbackError } = await supabase
          .from("posts")
          .delete()
          .eq("id", createdPostId);
        if (rollbackError) {
          console.warn(
            "[1Go Create Post] Failed to roll back incomplete post:",
            rollbackError,
          );
        }
      }
      if (uploadedPaths.length) {
        const { error: cleanupError } = await supabase.storage
          .from(STORAGE_BUCKET)
          .remove(uploadedPaths);
        if (cleanupError) {
          console.warn(
            "[1Go Create Post] Failed to remove orphaned media:",
            cleanupError,
          );
        }
      }

      Alert.alert(
        "Could not create post",
        error?.message || "Something went wrong while creating your post.",
      );
    } finally {
      setPosting(false);
    }
  };

  const audienceLabel = audience === "public" ? "Public" : "Private";
  const visibleRooms =
    selectedRoom && !rooms.some((room) => room.id === selectedRoom.id)
      ? [selectedRoom, ...rooms]
      : rooms;

  return (
    <SafeAreaView
      edges={["top", "bottom"]}
      style={[styles.safeArea, { backgroundColor: colors.background }]}
    >
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        <View
          style={[
            styles.header,
            {
              borderBottomColor: colors.divider,
              paddingHorizontal: horizontalPadding,
            },
          ]}
        >
          <Pressable onPress={handleBack} style={styles.headerButton}>
            <Ionicons
              name="chevron-back"
              size={28}
              color={colors.textPrimary}
            />
          </Pressable>

          <Text style={[styles.headerTitle, { color: colors.textPrimary }]}>
            {isOriginalReshare
              ? "Share post"
              : isEditingPost
                ? "Edit Post"
                : "Create Post"}
          </Text>

          <Pressable
            disabled={
              !canPost ||
              posting ||
              reshareLoading ||
              audioRecorder.isRecording ||
              recorderState.isRecording ||
              recordingBusy
            }
            onPress={handlePost}
            style={[
              styles.postButton,
              {
                backgroundColor: canPost
                  ? colors.primary
                  : colors.disabledBackground,
              },
            ]}
          >
            {posting ? (
              <ActivityIndicator
                size="small"
                color={canPost ? "#FFFFFF" : colors.disabledText}
              />
            ) : (
              <Text
                style={[
                  styles.postButtonText,
                  { color: canPost ? "#FFFFFF" : colors.disabledText },
                ]}
              >
                {isOriginalReshare
                  ? "Reshare"
                  : isEditingPost
                    ? "Save changes"
                    : "Post"}
              </Text>
            )}
          </Pressable>
        </View>

        <ScrollView
          style={styles.flex}
          contentContainerStyle={[
            styles.scrollContent,
            { paddingHorizontal: horizontalPadding },
          ]}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          {reshareLoading ? (
            <View style={styles.loader}>
              <ActivityIndicator color={colors.primary} />
            </View>
          ) : null}
          {!isOriginalReshare ? (
            <View style={styles.identityRow}>
              <View
                style={[
                  styles.avatar,
                  {
                    backgroundColor: colors.disabledBackground,
                    borderColor: colors.border,
                  },
                ]}
              >
                <Ionicons
                  name="person-outline"
                  size={25}
                  color={colors.textSecondary}
                />
              </View>

              <View style={styles.identityText}>
                <Text
                  style={[styles.identityName, { color: colors.textPrimary }]}
                >
                  Your post
                </Text>
                <Text
                  style={[
                    styles.identityHandle,
                    { color: colors.textSecondary },
                  ]}
                >
                  Published from your 1Go profile
                </Text>
              </View>

              <View style={styles.audienceWrap}>
                <Pressable
                  onPress={() => setShowAudienceMenu((value) => !value)}
                  style={[
                    styles.audienceButton,
                    {
                      backgroundColor: colors.surface,
                      borderColor: colors.border,
                    },
                  ]}
                >
                  <Ionicons
                    name={
                      audience === "public"
                        ? "globe-outline"
                        : "lock-closed-outline"
                    }
                    size={16}
                    color={colors.textSecondary}
                  />
                  <Text
                    style={[
                      styles.audienceText,
                      { color: colors.textSecondary },
                    ]}
                  >
                    {audienceLabel}
                  </Text>
                  <Ionicons
                    name={showAudienceMenu ? "chevron-up" : "chevron-down"}
                    size={14}
                    color={colors.textSecondary}
                  />
                </Pressable>

                {showAudienceMenu && (
                  <View
                    style={[
                      styles.audienceMenu,
                      {
                        backgroundColor: colors.surface,
                        borderColor: colors.border,
                      },
                    ]}
                  >
                    {(["public", "private"] as const).map((value) => (
                      <Pressable
                        key={value}
                        onPress={() => {
                          setAudience(value);
                          setShowAudienceMenu(false);
                        }}
                        style={styles.menuRow}
                      >
                        <Ionicons
                          name={
                            value === "public"
                              ? "globe-outline"
                              : "lock-closed-outline"
                          }
                          size={18}
                          color={colors.primary}
                        />
                        <View style={styles.menuText}>
                          <Text
                            style={[
                              styles.menuTitle,
                              { color: colors.textPrimary },
                            ]}
                          >
                            {value === "public" ? "Public" : "Private"}
                          </Text>
                          <Text
                            style={[
                              styles.menuDescription,
                              { color: colors.textSecondary },
                            ]}
                          >
                            {value === "public"
                              ? "Visible in the public feed."
                              : "Not included in the public feed."}
                          </Text>
                        </View>
                        {audience === value && (
                          <Ionicons
                            name="checkmark"
                            size={20}
                            color={colors.primary}
                          />
                        )}
                      </Pressable>
                    ))}
                  </View>
                )}
              </View>
            </View>
          ) : (
            <View style={[styles.identityRow, { paddingBottom: 12 }]}>
              <View
                style={[
                  styles.avatar,
                  {
                    backgroundColor: colors.disabledBackground,
                    borderColor: colors.border,
                  },
                ]}
              >
                <Ionicons
                  name="repeat-outline"
                  size={23}
                  color={colors.primary}
                />
              </View>
              <View style={styles.identityText}>
                <Text
                  style={[styles.identityName, { color: colors.textPrimary }]}
                >
                  Resharing to your profile
                </Text>
                <Text
                  style={[
                    styles.identityHandle,
                    { color: colors.textSecondary },
                  ]}
                >
                  The original author and content will remain attached.
                </Text>
              </View>
            </View>
          )}

          {resharePostId && !isOriginalReshare ? (
            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "space-between",
                paddingVertical: 12,
                borderBottomWidth: StyleSheet.hairlineWidth,
                borderBottomColor: colors.divider,
              }}
            >
              <View style={{ flex: 1, paddingRight: 12 }}>
                <Text
                  style={{
                    color: colors.textPrimary,
                    fontSize: 14,
                    fontWeight: "600",
                  }}
                >
                  Mark as reshared
                </Text>
                <Text
                  style={{
                    color: colors.textSecondary,
                    fontSize: 12,
                    marginTop: 3,
                  }}
                >
                  Show a small Reshared label on your post.
                </Text>
              </View>
              <Switch
                value={markAsReshared}
                onValueChange={setMarkAsReshared}
                trackColor={{ false: colors.border, true: colors.primary }}
                thumbColor={markAsReshared ? "#FFFFFF" : colors.surface}
                accessibilityRole="switch"
                accessibilityLabel="Mark this post as reshared"
              />
            </View>
          ) : null}

          <View
            style={[
              styles.composerContainer,
              { borderBottomColor: colors.divider },
            ]}
          >
            <TextInput
              autoFocus
              multiline
              value={postText}
              onChangeText={handlePostTextChange}
              onSelectionChange={(event) =>
                setPostTextCursor(event.nativeEvent.selection.end)
              }
              placeholder={
                isOriginalReshare
                  ? "Say something about this…"
                  : "What's on your mind?"
              }
              placeholderTextColor={colors.textSecondary}
              textAlignVertical="top"
              style={[styles.composer, { color: colors.textPrimary }]}
            />
          </View>

          {!isOriginalReshare && activeHashtag ? (
            <View
              style={[
                styles.suggestionPanel,
                {
                  backgroundColor: colors.surface,
                  borderColor: colors.border,
                  marginTop: 8,
                },
              ]}
            >
              <View style={styles.suggestionHeader}>
                <Text
                  style={[
                    styles.suggestionHeaderText,
                    { color: colors.textSecondary },
                  ]}
                >
                  Hashtag suggestions
                </Text>
                {hashtagLoading ? (
                  <ActivityIndicator size="small" color={colors.primary} />
                ) : null}
              </View>
              {!hashtagLoading && hashtagSuggestions.length === 0 ? (
                <Text
                  style={[
                    styles.helperText,
                    { color: colors.textSecondary, margin: 12 },
                  ]}
                >
                  No matches yet. You can still use any hashtag you type.
                </Text>
              ) : (
                hashtagSuggestions.map((tag) => (
                  <Pressable
                    key={`body-hashtag-${tag}`}
                    onPress={() => selectHashtag(tag)}
                    style={styles.suggestionRow}
                  >
                    <View
                      style={[
                        styles.smallPersonChip,
                        {
                          backgroundColor: colors.disabledBackground,
                          borderColor: colors.border,
                        },
                      ]}
                    >
                      <Text
                        style={[
                          styles.smallPersonChipText,
                          { color: colors.primary },
                        ]}
                      >
                        #{tag}
                      </Text>
                    </View>
                    <View style={{ flex: 1 }} />
                    <Ionicons
                      name="add-circle-outline"
                      size={19}
                      color={colors.primary}
                    />
                  </Pressable>
                ))
              )}
            </View>
          ) : null}

          {isOriginalReshare && originalPostPreview ? (
            <View
              style={{
                marginTop: 16,
                marginBottom: 18,
                borderWidth: StyleSheet.hairlineWidth,
                borderColor: colors.border,
                borderRadius: 14,
                backgroundColor: colors.surface,
                overflow: "hidden",
              }}
            >
              <View
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  paddingHorizontal: 13,
                  paddingTop: 13,
                  paddingBottom: 10,
                }}
              >
                {originalPostPreview.authorAvatarUrl ? (
                  <Image
                    source={{ uri: originalPostPreview.authorAvatarUrl }}
                    style={{ width: 38, height: 38, borderRadius: 19 }}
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
                      size={19}
                      color={colors.textSecondary}
                    />
                  </View>
                )}
                <View style={{ flex: 1, marginLeft: 10 }}>
                  <Text
                    numberOfLines={1}
                    style={{
                      color: colors.textPrimary,
                      fontSize: 14,
                      fontWeight: "700",
                    }}
                  >
                    {originalPostPreview.authorName}
                  </Text>
                  {normalizeUsername(originalPostPreview.authorUsername) ||
                  originalPostPreview.postedAt ? (
                    <Text
                      numberOfLines={1}
                      style={{
                        color: colors.textSecondary,
                        fontSize: 12,
                        marginTop: 2,
                      }}
                    >
                      {normalizeUsername(originalPostPreview.authorUsername)
                        ? `@${normalizeUsername(originalPostPreview.authorUsername)}`
                        : ""}
                      {normalizeUsername(originalPostPreview.authorUsername) &&
                      originalPostPreview.postedAt
                        ? " · "
                        : ""}
                      {originalPostPreview.postedAt
                        ? new Date(
                            originalPostPreview.postedAt,
                          ).toLocaleDateString([], {
                            day: "numeric",
                            month: "short",
                          })
                        : ""}
                    </Text>
                  ) : null}
                </View>
              </View>

              {originalPostPreview.taggedPeople.length ||
              originalPostPreview.roomName ||
              originalPostPreview.topicName ? (
                <View
                  style={{
                    paddingHorizontal: 13,
                    paddingBottom: 9,
                    flexDirection: "row",
                    flexWrap: "wrap",
                    alignItems: "center",
                    columnGap: 10,
                    rowGap: 5,
                  }}
                >
                  {originalPostPreview.taggedPeople.length ? (
                    <Text
                      style={{ color: colors.textSecondary, fontSize: 11.5 }}
                    >
                      with {originalPostPreview.taggedPeople[0].displayName}
                      {originalPostPreview.taggedPeople.length > 1
                        ? ` and ${originalPostPreview.taggedPeople.length - 1} ${originalPostPreview.taggedPeople.length - 1 === 1 ? "other" : "others"}`
                        : ""}
                    </Text>
                  ) : null}
                  {originalPostPreview.roomName ? (
                    <View
                      style={{ flexDirection: "row", alignItems: "center" }}
                    >
                      <Ionicons
                        name="chatbubbles-outline"
                        size={12}
                        color={colors.textSecondary}
                      />
                      <Text
                        numberOfLines={1}
                        style={{
                          color: colors.textSecondary,
                          fontSize: 11.5,
                          marginLeft: 4,
                        }}
                      >
                        {originalPostPreview.roomName}
                      </Text>
                    </View>
                  ) : null}
                  {originalPostPreview.topicName ? (
                    <Text
                      numberOfLines={1}
                      style={{ color: colors.textSecondary, fontSize: 11.5 }}
                    >
                      {originalPostPreview.topicName}
                    </Text>
                  ) : null}
                </View>
              ) : null}

              {originalPostPreview.text ? (
                <Text
                  style={{
                    color: colors.textPrimary,
                    fontSize: 14,
                    lineHeight: 21,
                    paddingHorizontal: 13,
                    paddingBottom: originalPostPreview.media.length ? 10 : 13,
                  }}
                >
                  {originalPostPreview.text}
                </Text>
              ) : null}
              {originalPostPreview.media.map((item, index) => (
                <View
                  key={item.id}
                  style={{
                    marginBottom:
                      index === originalPostPreview.media.length - 1 ? 0 : 2,
                  }}
                >
                  {item.mediaType === "image" ? (
                    <Image
                      source={{ uri: item.uri }}
                      style={{
                        width: "100%",
                        height: 245,
                        backgroundColor: colors.disabledBackground,
                      }}
                      resizeMode="contain"
                    />
                  ) : item.mediaType === "video" ? (
                    <OriginalVideoAttachment uri={item.uri} />
                  ) : (
                    <View
                      style={{ paddingHorizontal: 12, paddingVertical: 10 }}
                    >
                      <AudioAttachmentPreview
                        uri={item.uri}
                        durationMs={item.durationMs}
                        colors={colors}
                      />
                    </View>
                  )}
                </View>
              ))}
            </View>
          ) : null}

          {!isOriginalReshare && activeMention && (
            <View
              style={[
                styles.suggestionPanel,
                { backgroundColor: colors.surface, borderColor: colors.border },
              ]}
            >
              <View style={styles.suggestionHeader}>
                <Text
                  style={[
                    styles.suggestionHeaderText,
                    { color: colors.textSecondary },
                  ]}
                >
                  Mention someone
                </Text>
                {mentionLoading && (
                  <ActivityIndicator size="small" color={colors.primary} />
                )}
              </View>
              {!mentionLoading && mentionSuggestions.length === 0 ? (
                <Text
                  style={[
                    styles.helperText,
                    { color: colors.textSecondary, margin: 12 },
                  ]}
                >
                  No eligible people found. Account mention preferences are
                  respected.
                </Text>
              ) : (
                mentionSuggestions.map((person) => (
                  <Pressable
                    key={person.user_id}
                    onPress={() => selectMention(person)}
                    style={styles.suggestionRow}
                  >
                    <SuggestionAvatar
                      photoPath={person.profile_photo_url}
                      colors={colors}
                    />
                    <View style={styles.suggestionPersonText}>
                      <Text
                        numberOfLines={1}
                        style={[
                          styles.suggestionName,
                          { color: colors.textPrimary },
                        ]}
                      >
                        {person.display_name || person.username || "1Go User"}
                      </Text>
                      <Text
                        numberOfLines={1}
                        style={[
                          styles.suggestionUsername,
                          { color: colors.textSecondary },
                        ]}
                      >
                        @{person.username || "user"}
                      </Text>
                    </View>
                    <Ionicons
                      name="at-outline"
                      size={18}
                      color={colors.primary}
                    />
                  </Pressable>
                ))
              )}
            </View>
          )}

          {!isOriginalReshare && selectedMentions.length > 0 && (
            <View style={styles.selectedPeopleLine}>
              <Text
                style={[
                  styles.helperText,
                  { color: colors.textSecondary, marginTop: 0 },
                ]}
              >
                Mentioning
              </Text>
              {selectedMentions.map((person) => (
                <View
                  key={person.user_id}
                  style={[
                    styles.smallPersonChip,
                    {
                      backgroundColor: colors.disabledBackground,
                      borderColor: colors.border,
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.smallPersonChipText,
                      { color: colors.primary },
                    ]}
                  >
                    @{person.username}
                  </Text>
                </View>
              ))}
            </View>
          )}

          {!isOriginalReshare ? (
            <View style={styles.section}>
              <Text
                style={[styles.sectionTitle, { color: colors.textPrimary }]}
              >
                Hashtags
              </Text>
              {selectedHashtags.length > 0 ? (
                <View style={styles.hashtagPreview}>
                  {selectedHashtags.map((tag) => (
                    <Pressable
                      key={tag.toLowerCase()}
                      onPress={() =>
                        setSelectedHashtags((current) =>
                          current.filter(
                            (item) => item.toLowerCase() !== tag.toLowerCase(),
                          ),
                        )
                      }
                      style={[
                        styles.chip,
                        {
                          backgroundColor: colors.disabledBackground,
                          borderColor: colors.border,
                        },
                      ]}
                    >
                      <Text
                        style={[styles.chipText, { color: colors.primary }]}
                      >
                        #{tag}
                      </Text>
                      <Ionicons
                        name="close-circle"
                        size={14}
                        color={colors.textSecondary}
                        style={{ marginLeft: 4 }}
                      />
                    </Pressable>
                  ))}
                </View>
              ) : null}
              <TextInput
                value={hashtagInputValue}
                onChangeText={(value) => {
                  setHashtagInputValue(value);
                  setHashtagSearch(value);
                }}
                onSubmitEditing={commitHashtagInput}
                returnKeyType="done"
                autoCapitalize="none"
                autoCorrect={false}
                placeholder="Type a hashtag (optional)"
                placeholderTextColor={colors.textSecondary}
                editable={selectedHashtags.length < MAX_HASHTAGS}
                style={[
                  styles.hashtagInput,
                  {
                    backgroundColor: colors.surface,
                    borderColor: colors.border,
                    color: colors.textPrimary,
                  },
                ]}
              />
              <Text
                style={[styles.helperText, { color: colors.textSecondary }]}
              >
                Type any hashtag you want. Suggestions are optional; press Done
                to add it here, or include hashtags directly in your caption.
              </Text>
              {hashtagSearch.trim().length > 0 ? (
                <View
                  style={[
                    styles.suggestionPanel,
                    {
                      backgroundColor: colors.surface,
                      borderColor: colors.border,
                      marginTop: 8,
                    },
                  ]}
                >
                  <View style={styles.suggestionHeader}>
                    <Text
                      style={[
                        styles.suggestionHeaderText,
                        { color: colors.textSecondary },
                      ]}
                    >
                      Hashtag suggestions
                    </Text>
                    {hashtagLoading ? (
                      <ActivityIndicator size="small" color={colors.primary} />
                    ) : null}
                  </View>
                  {!hashtagLoading && hashtagSuggestions.length === 0 ? (
                    <Text
                      style={[
                        styles.helperText,
                        { color: colors.textSecondary, margin: 12 },
                      ]}
                    >
                      No matching hashtag suggestions. You can still use the
                      hashtag you typed.
                    </Text>
                  ) : (
                    hashtagSuggestions.map((tag) => (
                      <Pressable
                        key={tag}
                        onPress={() => {
                          setSelectedHashtags((current) =>
                            current.length >= MAX_HASHTAGS ||
                            current.some(
                              (item) =>
                                item.toLowerCase() === tag.toLowerCase(),
                            )
                              ? current
                              : [...current, tag],
                          );
                          setHashtagInputValue("");
                          setHashtagSearch("");
                          setHashtagSuggestions([]);
                        }}
                        style={styles.suggestionRow}
                      >
                        <View
                          style={[
                            styles.smallPersonChip,
                            {
                              backgroundColor: colors.disabledBackground,
                              borderColor: colors.border,
                            },
                          ]}
                        >
                          <Text
                            style={[
                              styles.smallPersonChipText,
                              { color: colors.primary },
                            ]}
                          >
                            #{tag}
                          </Text>
                        </View>
                        <View style={{ flex: 1 }} />
                        <Ionicons
                          name="add-circle-outline"
                          size={19}
                          color={colors.primary}
                        />
                      </Pressable>
                    ))
                  )}
                </View>
              ) : null}
            </View>
          ) : null}

          {!isOriginalReshare ? (
            <>
              <View style={styles.section}>
                <Text
                  style={[styles.sectionTitle, { color: colors.textPrimary }]}
                >
                  Tag people
                </Text>
                <Text
                  style={[styles.helperText, { color: colors.textSecondary }]}
                >
                  Add people who appear in or are part of this post. Their
                  account settings control who can tag them.
                </Text>
                {selectedTags.length > 0 && (
                  <View style={styles.selectedPeopleLine}>
                    {selectedTags.map((person) => (
                      <Pressable
                        key={person.user_id}
                        onPress={() =>
                          setSelectedTags((current) =>
                            current.filter(
                              (item) => item.user_id !== person.user_id,
                            ),
                          )
                        }
                        style={[
                          styles.smallPersonChip,
                          {
                            backgroundColor: colors.disabledBackground,
                            borderColor: colors.border,
                          },
                        ]}
                      >
                        <Text
                          style={[
                            styles.smallPersonChipText,
                            { color: colors.primary },
                          ]}
                        >
                          {person.display_name || person.username || "1Go User"}
                        </Text>
                        <Ionicons
                          name="close-circle"
                          size={15}
                          color={colors.textSecondary}
                        />
                      </Pressable>
                    ))}
                  </View>
                )}
                <TextInput
                  value={tagSearch}
                  onChangeText={setTagSearch}
                  autoCapitalize="none"
                  autoCorrect={false}
                  placeholder="Search people to tag"
                  placeholderTextColor={colors.textSecondary}
                  style={[
                    styles.hashtagInput,
                    {
                      backgroundColor: colors.surface,
                      borderColor: colors.border,
                      color: colors.textPrimary,
                    },
                  ]}
                />
                {tagSearch.trim().length > 0 && (
                  <View
                    style={[
                      styles.suggestionPanel,
                      {
                        backgroundColor: colors.surface,
                        borderColor: colors.border,
                        marginTop: 8,
                      },
                    ]}
                  >
                    <View style={styles.suggestionHeader}>
                      <Text
                        style={[
                          styles.suggestionHeaderText,
                          { color: colors.textSecondary },
                        ]}
                      >
                        {/^@+$/.test(tagSearch.trim())
                          ? "People connected to you"
                          : "People you can tag"}
                      </Text>
                      {tagLoading && (
                        <ActivityIndicator
                          size="small"
                          color={colors.primary}
                        />
                      )}
                    </View>

                    {!tagLoading && tagSearchError ? (
                      <Text
                        style={[
                          styles.helperText,
                          { color: colors.textSecondary, margin: 12 },
                        ]}
                      >
                        People suggestions could not be loaded. Check your
                        connection and try again.
                      </Text>
                    ) : /^@+$/.test(tagSearch.trim()) ? (
                      tagFollowSuggestions.length === 0 && !tagLoading ? (
                        <Text
                          style={[
                            styles.helperText,
                            { color: colors.textSecondary, margin: 12 },
                          ]}
                        >
                          No eligible followers or followed people found. Type a
                          name or username after @ to search across 1Go.
                        </Text>
                      ) : (
                        <>
                          {tagFollowSuggestions.some(
                            (person) =>
                              person.relationship_group === "following",
                          ) ? (
                            <>
                              <Text
                                style={[
                                  styles.tagSuggestionGroupTitle,
                                  { color: colors.textSecondary },
                                ]}
                              >
                                People you follow
                              </Text>
                              {tagFollowSuggestions
                                .filter(
                                  (person) =>
                                    person.relationship_group === "following",
                                )
                                .map((person) => (
                                  <Pressable
                                    key={person.user_id}
                                    onPress={() => addTag(person)}
                                    style={styles.suggestionRow}
                                  >
                                    <SuggestionAvatar
                                      photoPath={person.profile_photo_url}
                                      colors={colors}
                                    />
                                    <View style={styles.suggestionPersonText}>
                                      <Text
                                        numberOfLines={1}
                                        style={[
                                          styles.suggestionName,
                                          { color: colors.textPrimary },
                                        ]}
                                      >
                                        {person.display_name ||
                                          person.username ||
                                          "1Go User"}
                                      </Text>
                                      <Text
                                        numberOfLines={1}
                                        style={[
                                          styles.suggestionUsername,
                                          { color: colors.textSecondary },
                                        ]}
                                      >
                                        @{person.username || "user"}
                                      </Text>
                                    </View>
                                    <Ionicons
                                      name="person-add-outline"
                                      size={18}
                                      color={colors.primary}
                                    />
                                  </Pressable>
                                ))}
                            </>
                          ) : null}
                          {tagFollowSuggestions.some(
                            (person) =>
                              person.relationship_group === "follower",
                          ) ? (
                            <>
                              <Text
                                style={[
                                  styles.tagSuggestionGroupTitle,
                                  { color: colors.textSecondary },
                                ]}
                              >
                                People following you
                              </Text>
                              {tagFollowSuggestions
                                .filter(
                                  (person) =>
                                    person.relationship_group === "follower",
                                )
                                .map((person) => (
                                  <Pressable
                                    key={person.user_id}
                                    onPress={() => addTag(person)}
                                    style={styles.suggestionRow}
                                  >
                                    <SuggestionAvatar
                                      photoPath={person.profile_photo_url}
                                      colors={colors}
                                    />
                                    <View style={styles.suggestionPersonText}>
                                      <Text
                                        numberOfLines={1}
                                        style={[
                                          styles.suggestionName,
                                          { color: colors.textPrimary },
                                        ]}
                                      >
                                        {person.display_name ||
                                          person.username ||
                                          "1Go User"}
                                      </Text>
                                      <Text
                                        numberOfLines={1}
                                        style={[
                                          styles.suggestionUsername,
                                          { color: colors.textSecondary },
                                        ]}
                                      >
                                        @{person.username || "user"}
                                      </Text>
                                    </View>
                                    <Ionicons
                                      name="person-add-outline"
                                      size={18}
                                      color={colors.primary}
                                    />
                                  </Pressable>
                                ))}
                            </>
                          ) : null}
                          {tagFollowHasMore ? (
                            <Pressable
                              onPress={loadMoreTagFollowSuggestions}
                              disabled={tagFollowLoadingMore}
                              style={styles.tagLoadMoreButton}
                            >
                              {tagFollowLoadingMore ? (
                                <ActivityIndicator
                                  size="small"
                                  color={colors.primary}
                                />
                              ) : (
                                <Text
                                  style={[
                                    styles.tagLoadMoreText,
                                    { color: colors.primary },
                                  ]}
                                >
                                  Load more
                                </Text>
                              )}
                            </Pressable>
                          ) : null}
                        </>
                      )
                    ) : !tagLoading && tagSuggestions.length === 0 ? (
                      <Text
                        style={[
                          styles.helperText,
                          { color: colors.textSecondary, margin: 12 },
                        ]}
                      >
                        No eligible people found. Tag preferences are respected.
                      </Text>
                    ) : (
                      tagSuggestions.map((person) => (
                        <Pressable
                          key={person.user_id}
                          onPress={() => addTag(person)}
                          style={styles.suggestionRow}
                        >
                          <SuggestionAvatar
                            photoPath={person.profile_photo_url}
                            colors={colors}
                          />
                          <View style={styles.suggestionPersonText}>
                            <Text
                              numberOfLines={1}
                              style={[
                                styles.suggestionName,
                                { color: colors.textPrimary },
                              ]}
                            >
                              {person.display_name ||
                                person.username ||
                                "1Go User"}
                            </Text>
                            <Text
                              numberOfLines={1}
                              style={[
                                styles.suggestionUsername,
                                { color: colors.textSecondary },
                              ]}
                            >
                              @{person.username || "user"}
                            </Text>
                          </View>
                          <Ionicons
                            name="person-add-outline"
                            size={18}
                            color={colors.primary}
                          />
                        </Pressable>
                      ))
                    )}
                  </View>
                )}
              </View>

              <View style={styles.section}>
                <Text
                  style={[styles.sectionTitle, { color: colors.textPrimary }]}
                >
                  Photos, videos and voice notes
                </Text>
                <Text
                  style={[styles.helperText, { color: colors.textSecondary }]}
                >
                  Add pictures, videos and voice notes in any order. You can
                  publish a voice note on its own or combine it with pictures
                  and videos.
                </Text>

                <View style={styles.mediaButtons}>
                  <Pressable
                    onPress={() => pickMedia("image")}
                    disabled={
                      posting ||
                      recorderState.isRecording ||
                      audioRecorder.isRecording ||
                      recordingBusy
                    }
                    style={[
                      styles.mediaActionButton,
                      {
                        backgroundColor: colors.disabledBackground,
                        borderColor: colors.border,
                      },
                    ]}
                  >
                    <Ionicons
                      name="image-outline"
                      size={21}
                      color={colors.primary}
                    />
                    <Text
                      style={[
                        styles.mediaActionText,
                        { color: colors.textPrimary },
                      ]}
                    >
                      Photos
                    </Text>
                  </Pressable>

                  <Pressable
                    onPress={() => pickMedia("video")}
                    disabled={
                      posting ||
                      recorderState.isRecording ||
                      audioRecorder.isRecording ||
                      recordingBusy
                    }
                    style={[
                      styles.mediaActionButton,
                      {
                        backgroundColor: colors.disabledBackground,
                        borderColor: colors.border,
                      },
                    ]}
                  >
                    <Ionicons
                      name="videocam-outline"
                      size={21}
                      color={colors.primary}
                    />
                    <Text
                      style={[
                        styles.mediaActionText,
                        { color: colors.textPrimary },
                      ]}
                    >
                      Videos
                    </Text>
                  </Pressable>

                  <Pressable
                    onPress={startVoiceRecording}
                    disabled={
                      posting ||
                      recordingBusy ||
                      recorderState.isRecording ||
                      audioRecorder.isRecording
                    }
                    style={[
                      styles.mediaActionButton,
                      {
                        backgroundColor: colors.disabledBackground,
                        borderColor: colors.border,
                      },
                    ]}
                  >
                    {recordingBusy && !recorderState.isRecording ? (
                      <ActivityIndicator size="small" color={colors.primary} />
                    ) : (
                      <Ionicons
                        name="mic-outline"
                        size={21}
                        color={colors.primary}
                      />
                    )}
                    <Text
                      style={[
                        styles.mediaActionText,
                        { color: colors.textPrimary },
                      ]}
                    >
                      Voice note
                    </Text>
                  </Pressable>
                </View>

                {recorderState.isRecording && (
                  <View
                    style={[
                      styles.recordingBar,
                      {
                        backgroundColor: colors.surface,
                        borderColor: colors.border,
                      },
                    ]}
                  >
                    <View style={styles.recordingIndicator} />
                    <View style={styles.recordingTextWrap}>
                      <Text
                        style={[
                          styles.recordingTitle,
                          { color: colors.textPrimary },
                        ]}
                      >
                        Recording voice note
                      </Text>
                      <Text
                        style={[
                          styles.recordingDuration,
                          { color: colors.textSecondary },
                        ]}
                      >
                        {formatAudioTime(recorderState.durationMillis)}
                      </Text>
                    </View>
                    <Pressable
                      onPress={() => void finishVoiceRecording(false)}
                      disabled={recordingBusy}
                      style={[
                        styles.recordingAction,
                        { backgroundColor: colors.disabledBackground },
                      ]}
                    >
                      <Text
                        style={[
                          styles.recordingActionText,
                          { color: colors.textSecondary },
                        ]}
                      >
                        Discard
                      </Text>
                    </Pressable>
                    <Pressable
                      onPress={() => void finishVoiceRecording(true)}
                      disabled={recordingBusy}
                      style={[
                        styles.recordingAction,
                        { backgroundColor: colors.primary },
                      ]}
                    >
                      <Text
                        style={[
                          styles.recordingActionText,
                          { color: "#FFFFFF" },
                        ]}
                      >
                        Done
                      </Text>
                    </Pressable>
                  </View>
                )}

                {media.length > 0 && (
                  <View style={styles.previewGrid}>
                    {media.map((item, index) => (
                      <View
                        key={`${item.uri}-${index}`}
                        style={[
                          styles.previewItem,
                          item.mediaType === "audio" && {
                            width: Math.min(width - horizontalPadding * 2, 270),
                            height: 82,
                            backgroundColor: colors.surface,
                            borderColor: colors.border,
                            borderWidth: 1,
                          },
                        ]}
                      >
                        {item.mediaType === "image" ? (
                          <Image
                            source={{ uri: item.uri }}
                            style={styles.previewImage}
                          />
                        ) : item.mediaType === "video" ? (
                          <View style={styles.videoPreview}>
                            <Ionicons
                              name="play-circle"
                              size={34}
                              color="#FFFFFF"
                            />
                            <Text style={styles.videoPreviewText}>Video</Text>
                          </View>
                        ) : (
                          <AudioAttachmentPreview
                            uri={item.uri}
                            durationMs={item.durationMs}
                            colors={colors}
                          />
                        )}
                        <View style={styles.orderBadge}>
                          <Text style={styles.orderBadgeText}>{index + 1}</Text>
                        </View>
                        <Pressable
                          onPress={() =>
                            setMedia((current) =>
                              current.filter(
                                (_, mediaIndex) => mediaIndex !== index,
                              ),
                            )
                          }
                          style={styles.removeMedia}
                        >
                          <Ionicons name="close" size={17} color="#FFFFFF" />
                        </Pressable>
                      </View>
                    ))}
                  </View>
                )}
              </View>

              <View style={styles.section}>
                <Text
                  style={[styles.sectionTitle, { color: colors.textPrimary }]}
                >
                  Add a topic
                </Text>

                {loadingOptions ? (
                  <ActivityIndicator
                    color={colors.primary}
                    style={styles.loader}
                  />
                ) : topics.length ? (
                  <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    contentContainerStyle={styles.horizontalOptions}
                  >
                    {topics.map((topic) => {
                      const selected = selectedTopic?.id === topic.id;
                      return (
                        <Pressable
                          key={topic.id}
                          onPress={() =>
                            setSelectedTopic(selected ? null : topic)
                          }
                          style={[
                            styles.chip,
                            {
                              backgroundColor: selected
                                ? colors.primary
                                : colors.disabledBackground,
                              borderColor: selected
                                ? colors.primary
                                : colors.border,
                            },
                          ]}
                        >
                          <Text
                            style={[
                              styles.chipText,
                              {
                                color: selected
                                  ? "#FFFFFF"
                                  : colors.textSecondary,
                              },
                            ]}
                          >
                            {topic.label}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </ScrollView>
                ) : (
                  <Text
                    style={[styles.helperText, { color: colors.textSecondary }]}
                  >
                    No topics are available yet.
                  </Text>
                )}
              </View>

              <View style={styles.section}>
                <Text
                  style={[styles.sectionTitle, { color: colors.textPrimary }]}
                >
                  Connect to a room
                </Text>

                {loadingOptions ? (
                  <ActivityIndicator
                    color={colors.primary}
                    style={styles.loader}
                  />
                ) : visibleRooms.length || resharePostId ? (
                  <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    contentContainerStyle={styles.horizontalOptions}
                  >
                    {resharePostId ? (
                      <Pressable
                        onPress={() => setSelectedRoom(null)}
                        style={[
                          styles.roomChip,
                          {
                            backgroundColor: !selectedRoom
                              ? colors.primary
                              : colors.surface,
                            borderColor: !selectedRoom
                              ? colors.primary
                              : colors.border,
                          },
                        ]}
                      >
                        <Ionicons
                          name="close-circle-outline"
                          size={17}
                          color={
                            !selectedRoom ? "#FFFFFF" : colors.textSecondary
                          }
                        />
                        <Text
                          style={[
                            styles.roomChipText,
                            {
                              color: !selectedRoom
                                ? "#FFFFFF"
                                : colors.textPrimary,
                            },
                          ]}
                        >
                          No room
                        </Text>
                      </Pressable>
                    ) : null}
                    {visibleRooms.map((room) => {
                      const selected = selectedRoom?.id === room.id;
                      return (
                        <Pressable
                          key={room.id}
                          onPress={() =>
                            setSelectedRoom(selected ? null : room)
                          }
                          style={[
                            styles.roomChip,
                            {
                              backgroundColor: selected
                                ? colors.primary
                                : colors.surface,
                              borderColor: selected
                                ? colors.primary
                                : colors.border,
                            },
                          ]}
                        >
                          <RoomOptionThumbnail
                            uri={room.imageUrl ?? null}
                            selected={selected}
                            colors={colors}
                          />
                          <Text
                            numberOfLines={1}
                            style={[
                              styles.roomChipText,
                              {
                                color: selected
                                  ? "#FFFFFF"
                                  : colors.textPrimary,
                              },
                            ]}
                          >
                            {room.label}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </ScrollView>
                ) : (
                  <Text
                    style={[styles.helperText, { color: colors.textSecondary }]}
                  >
                    Join a room first to attach a post to one.
                  </Text>
                )}
              </View>
            </>
          ) : null}
          <View style={{ height: 24 }} />
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1 },
  flex: { flex: 1 },
  header: {
    minHeight: 64,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  headerButton: {
    width: 42,
    height: 42,
    alignItems: "flex-start",
    justifyContent: "center",
  },
  headerTitle: {
    flex: 1,
    textAlign: "center",
    fontSize: 18,
    lineHeight: 23,
    fontWeight: "900",
  },
  postButton: {
    minWidth: 68,
    height: 40,
    borderRadius: 14,
    paddingHorizontal: 15,
    alignItems: "center",
    justifyContent: "center",
  },
  postButtonText: { fontSize: 15, fontWeight: "800" },
  scrollContent: { flexGrow: 1, paddingTop: 14, paddingBottom: 28 },
  identityRow: {
    minHeight: 62,
    flexDirection: "row",
    alignItems: "center",
    position: "relative",
    zIndex: 30,
  },
  avatar: {
    width: 50,
    height: 50,
    borderRadius: 25,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  identityText: { flex: 1, paddingLeft: 12, paddingRight: 8 },
  identityName: { fontSize: 15.5, fontWeight: "800" },
  identityHandle: { marginTop: 2, fontSize: 12.5 },
  audienceWrap: { position: "relative" },
  audienceButton: {
    minHeight: 36,
    borderRadius: 18,
    borderWidth: 1,
    paddingHorizontal: 10,
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
  },
  audienceText: { fontSize: 13, fontWeight: "700" },
  audienceMenu: {
    position: "absolute",
    top: 43,
    right: 0,
    width: 245,
    borderWidth: 1,
    borderRadius: 16,
    overflow: "hidden",
    zIndex: 40,
    elevation: 40,
  },
  menuRow: {
    minHeight: 70,
    paddingHorizontal: 13,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  menuText: { flex: 1 },
  menuTitle: { fontSize: 14.5, fontWeight: "800" },
  menuDescription: { marginTop: 2, fontSize: 11.5, lineHeight: 16 },
  composerContainer: {
    minHeight: 165,
    paddingTop: 24,
    paddingBottom: 20,
    borderBottomWidth: 1,
  },
  composer: {
    minHeight: 140,
    fontSize: 17,
    lineHeight: 25,
    padding: 0,
  },
  hashtagInput: {
    minHeight: 50,
    borderRadius: 14,
    borderWidth: 1,
    paddingHorizontal: 13,
    fontSize: 14.5,
    marginTop: 10,
  },
  hashtagPreview: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    marginTop: 10,
  },
  section: { paddingVertical: 17 },
  sectionTitle: { fontSize: 15.5, fontWeight: "800" },
  tagSuggestionGroupTitle: {
    paddingHorizontal: 12,
    paddingTop: 10,
    paddingBottom: 5,
    fontSize: 11.5,
    fontWeight: "800",
  },
  tagLoadMoreButton: {
    minHeight: 42,
    alignItems: "center",
    justifyContent: "center",
  },
  tagLoadMoreText: { fontSize: 12.5, fontWeight: "800" },
  mediaButtons: {
    flexDirection: "row",
    gap: 12,
    marginTop: 12,
  },
  mediaButton: {
    width: 72,
    height: 64,
    borderRadius: 14,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  previewGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 10,
    marginTop: 12,
  },
  previewItem: {
    width: 96,
    height: 96,
    borderRadius: 14,
    overflow: "hidden",
    backgroundColor: "#111827",
    position: "relative",
  },
  previewImage: { width: "100%", height: "100%" },
  videoOverlay: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    alignItems: "center",
    justifyContent: "center",
  },
  removeMedia: {
    position: "absolute",
    top: 6,
    right: 6,
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: "rgba(0,0,0,0.6)",
    alignItems: "center",
    justifyContent: "center",
  },
  suggestionPanel: {
    borderWidth: 1,
    borderRadius: 14,
    overflow: "hidden",
    marginTop: 9,
  },
  suggestionHeader: {
    minHeight: 34,
    paddingHorizontal: 12,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  suggestionHeaderText: {
    fontSize: 11.5,
    fontWeight: "800",
    textTransform: "uppercase",
    letterSpacing: 0.4,
  },
  suggestionRow: {
    minHeight: 58,
    paddingHorizontal: 12,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  suggestionAvatar: { width: 36, height: 36, borderRadius: 18 },
  suggestionAvatarFallback: { alignItems: "center", justifyContent: "center" },
  suggestionPersonText: { flex: 1 },
  suggestionName: { fontSize: 13.5, fontWeight: "800" },
  suggestionUsername: { fontSize: 11.5, marginTop: 2 },
  selectedPeopleLine: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    gap: 7,
    marginTop: 10,
  },
  smallPersonChip: {
    minHeight: 28,
    borderRadius: 14,
    borderWidth: 1,
    paddingHorizontal: 9,
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
  },
  smallPersonChipText: { fontSize: 11.5, fontWeight: "700" },
  mediaActionButton: {
    minWidth: 88,
    minHeight: 62,
    borderRadius: 14,
    borderWidth: 1,
    paddingHorizontal: 10,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
  },
  mediaActionText: { fontSize: 12.5, fontWeight: "700" },
  recordingBar: {
    marginTop: 12,
    minHeight: 68,
    borderRadius: 15,
    borderWidth: 1,
    paddingHorizontal: 11,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  recordingIndicator: {
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: "#E53935",
  },
  recordingTextWrap: { flex: 1 },
  recordingTitle: { fontSize: 12.5, fontWeight: "800" },
  recordingDuration: {
    fontSize: 12,
    marginTop: 2,
    fontVariant: ["tabular-nums"],
  },
  recordingAction: {
    borderRadius: 10,
    minHeight: 34,
    paddingHorizontal: 10,
    alignItems: "center",
    justifyContent: "center",
  },
  recordingActionText: { fontSize: 11.5, fontWeight: "800" },
  audioPreviewInner: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 12,
    gap: 10,
  },
  audioPlayButton: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: "center",
    justifyContent: "center",
  },
  audioPreviewText: { flex: 1 },
  audioPreviewTitle: { fontSize: 12.5, fontWeight: "800" },
  audioPreviewSubtitle: {
    fontSize: 11.5,
    marginTop: 3,
    fontVariant: ["tabular-nums"],
  },
  videoPreview: {
    flex: 1,
    backgroundColor: "#111827",
    alignItems: "center",
    justifyContent: "center",
    gap: 3,
  },
  videoPreviewText: { color: "#FFFFFF", fontSize: 11, fontWeight: "700" },
  orderBadge: {
    position: "absolute",
    left: 6,
    top: 6,
    minWidth: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: "rgba(0,0,0,0.65)",
    alignItems: "center",
    justifyContent: "center",
  },
  orderBadgeText: { color: "#FFFFFF", fontSize: 11, fontWeight: "900" },
  horizontalOptions: {
    gap: 9,
    paddingTop: 12,
    paddingBottom: 2,
  },
  chip: {
    minHeight: 40,
    paddingHorizontal: 14,
    borderRadius: 20,
    borderWidth: 1,
    justifyContent: "center",
  },
  chipText: { fontSize: 13.5, fontWeight: "700" },
  roomChip: {
    minHeight: 46,
    maxWidth: 230,
    paddingHorizontal: 13,
    borderRadius: 15,
    borderWidth: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
  },
  roomChipAvatar: {
    width: 28,
    height: 28,
    borderRadius: 8,
    overflow: "hidden",
  },
  roomChipAvatarFallback: {
    alignItems: "center",
    justifyContent: "center",
  },
  roomChipText: { fontSize: 13.5, fontWeight: "700", flexShrink: 1 },
  helperText: { marginTop: 10, fontSize: 13, lineHeight: 18 },
  loader: { marginTop: 16, alignSelf: "flex-start" },
});

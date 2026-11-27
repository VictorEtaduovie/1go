import { Ionicons } from "@expo/vector-icons";
import {
  AudioModule,
  RecordingPresets,
  setAudioModeAsync,
  useAudioPlayer,
  useAudioPlayerStatus,
  useAudioRecorder,
} from "expo-audio";
import { File } from "expo-file-system";
import * as ImageManipulator from "expo-image-manipulator";
import * as ImagePicker from "expo-image-picker";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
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
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { useAppTheme } from "@/features/auth/AuthProvider";
import { supabase } from "@/lib/supabase";
const STORAGE_BUCKET = "profile-media";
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
};

type ProfileSuggestion = {
  user_id: string;
  display_name: string | null;
  username: string | null;
  profile_photo_url: string | null;
};

type Option = {
  id: string;
  label: string;
};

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

function appendHashtagsToText(text: string, hashtagInput: string): string {
  const baseText = text.trim();
  const existing = new Set(
    Array.from(baseText.matchAll(/(?:^|\s)#([A-Za-z0-9_]{1,50})/g), (match) =>
      match[1].toLowerCase(),
    ),
  );
  const additionalTags = normalizeHashtagInput(hashtagInput).filter(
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

  const handleBack = useCallback(() => {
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
  const [tagLoading, setTagLoading] = useState(false);
  const [selectedTags, setSelectedTags] = useState<ProfileSuggestion[]>([]);
  const [recordingBusy, setRecordingBusy] = useState(false);
  const [hashtagInput, setHashtagInput] = useState("");
  const [audience, setAudience] = useState<"public" | "private">("public");
  const [showAudienceMenu, setShowAudienceMenu] = useState(false);
  const [selectedTopic, setSelectedTopic] = useState<Option | null>(null);
  const [selectedRoom, setSelectedRoom] = useState<Option | null>(null);
  const [topics, setTopics] = useState<Option[]>([]);
  const [rooms, setRooms] = useState<Option[]>([]);
  const [media, setMedia] = useState<MediaDraft[]>([]);
  const [loadingOptions, setLoadingOptions] = useState(true);
  const [posting, setPosting] = useState(false);

  const canPost =
    (postText.trim().length > 0 || media.length > 0) &&
    !recorderState.isRecording &&
    !audioRecorder.isRecording &&
    !recordingBusy;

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
    const query = tagSearch.trim();
    if (!query) {
      tagRequestId.current += 1;
      setTagSuggestions([]);
      setTagLoading(false);
      return;
    }

    const requestId = ++tagRequestId.current;
    const timeout = setTimeout(async () => {
      setTagLoading(true);
      try {
        // The tag RPC enforces allow_tags_from and block rules before returning.
        const { data, error } = await (supabase as any).rpc(
          "search_taggable_profiles",
          {
            p_query: query,
            p_limit: 12,
          },
        );
        if (error) throw error;
        if (requestId === tagRequestId.current) {
          const selectedIds = new Set(selectedTags.map((item) => item.user_id));
          setTagSuggestions(
            ((data ?? []) as ProfileSuggestion[]).filter(
              (item) => !selectedIds.has(item.user_id),
            ),
          );
        }
      } catch (error) {
        console.warn("[1Go Create Post] Tag suggestions unavailable:", error);
        if (requestId === tagRequestId.current) setTagSuggestions([]);
      } finally {
        if (requestId === tagRequestId.current) setTagLoading(false);
      }
    }, 180);

    return () => clearTimeout(timeout);
  }, [tagSearch, selectedTags]);

  const handlePostTextChange = (value: string) => {
    setPostText(value);
    setPostTextCursor(value.length);
    setSelectedMentions((current) =>
      current.filter((mention) =>
        hasMentionToken(value, String(mention.username || "")),
      ),
    );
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

      const [interestResult, membershipResult] = await Promise.all([
        supabase.from("interests").select("*").limit(100),
        supabase
          .from("room_members")
          .select("room_id")
          .eq("user_id", user.id)
          .eq("status", "active"),
      ]);

      if (interestResult.error) throw interestResult.error;
      if (membershipResult.error) throw membershipResult.error;

      const interestOptions: Option[] = (interestResult.data ?? [])
        .map((row: Record<string, unknown>) => {
          const id = typeof row.id === "string" ? row.id : "";
          return id
            ? { id, label: labelFromRecord(row, id.slice(0, 8)) }
            : null;
        })
        .filter(Boolean) as Option[];

      const roomIds = (membershipResult.data ?? [])
        .map((row: { room_id: string | null }) => row.room_id)
        .filter(Boolean) as string[];

      let roomOptions: Option[] = [];
      if (roomIds.length) {
        const roomsResult = await supabase
          .from("rooms")
          .select("*")
          .in("id", roomIds)
          .in("status", ["active", "locked"])
          .order("created_at", { ascending: false });

        if (roomsResult.error) throw roomsResult.error;

        roomOptions = (roomsResult.data ?? []).map(
          (row: Record<string, unknown>) => ({
            id: String(row.id),
            label: typeof row.name === "string" ? row.name : String(row.id),
          }),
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
  }, []);

  useEffect(() => {
    void loadOptions();
  }, [loadOptions]);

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
    const file = new File(item.uri);
    const size = file.size;
    const arrayBuffer = await file.arrayBuffer();

    if (!size || !arrayBuffer.byteLength) {
      throw new Error(`The selected ${item.mediaType} could not be read.`);
    }

    if (size > MAX_FILE_SIZE || arrayBuffer.byteLength > MAX_FILE_SIZE) {
      throw new Error(
        `Media item ${index + 1} is larger than the 25 MB upload limit.`,
      );
    }

    const extension = extensionForMime(
      item.mimeType,
      item.mediaType === "image" ? "jpg" : "mp4",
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
      durationMs: item.mediaType === "audio" ? (item.durationMs ?? null) : null,
    };
  };

  const handlePost = async () => {
    if (
      !canPost ||
      posting ||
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

      const uploaded: Array<{
        path: string;
        mediaType: "image" | "video" | "audio";
        durationMs: number | null;
      }> = [];
      // Upload sequentially so the storage and post_media sort_order exactly
      // match the order in which the author added pictures, videos and audio.
      for (let index = 0; index < media.length; index += 1) {
        const result = await uploadMedia(user.id, media[index], index);
        uploaded.push(result);
        uploadedPaths.push(result.path);
      }

      const body = appendHashtagsToText(postText, hashtagInput);
      const mentionsToSave = selectedMentions.filter((mention) =>
        hasMentionToken(body, String(mention.username || "")),
      );
      const uniqueMentions = Array.from(
        new Map(mentionsToSave.map((item) => [item.user_id, item])).values(),
      );
      const uniqueTags = Array.from(
        new Map(selectedTags.map((item) => [item.user_id, item])).values(),
      );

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
      createdPostId = post.id;

      if (uploaded.length) {
        const { error: mediaError } = await supabase.from("post_media").insert(
          uploaded.map((item, index) => ({
            post_id: post.id,
            media_url: item.path,
            media_type: item.mediaType,
            duration_ms: item.durationMs,
            sort_order: index,
          })),
        );
        if (mediaError) throw mediaError;
      }

      // Persist only suggestions the author explicitly selected. The matching
      // RLS policies re-check privacy and block rules when rows are inserted.
      if (uniqueMentions.length) {
        const { error: mentionError } = await supabase
          .from("post_mentions")
          .insert(
            uniqueMentions.map((mention) => ({
              post_id: post.id,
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
            post_id: post.id,
            tagged_user_id: tag.user_id,
            tagged_by: user.id,
          })),
        );
        if (tagError) throw tagError;
      }

      Alert.alert("Posted", "Your post has been published.", [
        {
          text: "Done",
          onPress: () =>
            router.replace({
              pathname: "/(app)/(tabs)/profile",
            } as never),
        },
      ]);
    } catch (error: any) {
      // If any post_media/mention/tag insert fails, remove the incomplete post
      // as well as its uploaded objects. The database triggers then cascade
      // cleanly and do not leave a half-published post behind.
      if (createdPostId) {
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
            Create Post
          </Text>

          <Pressable
            disabled={
              !canPost ||
              posting ||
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
                Post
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
                style={[styles.identityHandle, { color: colors.textSecondary }]}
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
                  style={[styles.audienceText, { color: colors.textSecondary }]}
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
              placeholder="What's on your mind?"
              placeholderTextColor={colors.textSecondary}
              textAlignVertical="top"
              style={[styles.composer, { color: colors.textPrimary }]}
            />
          </View>

          {activeMention && (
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

          {selectedMentions.length > 0 && (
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

          <View style={styles.section}>
            <Text style={[styles.sectionTitle, { color: colors.textPrimary }]}>
              Hashtags
            </Text>
            <TextInput
              value={hashtagInput}
              onChangeText={setHashtagInput}
              autoCapitalize="none"
              autoCorrect={false}
              placeholder="#Technology #Music #Football"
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
            <Text style={[styles.helperText, { color: colors.textSecondary }]}>
              Add up to 10 hashtags. People can tap them to discover public
              posts using the same hashtag.
            </Text>
            {normalizeHashtagInput(hashtagInput).length > 0 && (
              <View style={styles.hashtagPreview}>
                {normalizeHashtagInput(hashtagInput).map((tag) => (
                  <View
                    key={tag.toLowerCase()}
                    style={[
                      styles.chip,
                      {
                        backgroundColor: colors.disabledBackground,
                        borderColor: colors.border,
                      },
                    ]}
                  >
                    <Text style={[styles.chipText, { color: colors.primary }]}>
                      #{tag}
                    </Text>
                  </View>
                ))}
              </View>
            )}
          </View>

          <View style={styles.section}>
            <Text style={[styles.sectionTitle, { color: colors.textPrimary }]}>
              Tag people
            </Text>
            <Text style={[styles.helperText, { color: colors.textSecondary }]}>
              Add people who appear in or are part of this post. Their account
              settings control who can tag them.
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
                    People you can tag
                  </Text>
                  {tagLoading && (
                    <ActivityIndicator size="small" color={colors.primary} />
                  )}
                </View>
                {!tagLoading && tagSuggestions.length === 0 ? (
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
            <Text style={[styles.sectionTitle, { color: colors.textPrimary }]}>
              Photos, videos and voice notes
            </Text>
            <Text style={[styles.helperText, { color: colors.textSecondary }]}>
              Add pictures, videos and voice notes in any order. You can publish
              a voice note on its own or combine it with pictures and videos.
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
                    style={[styles.recordingActionText, { color: "#FFFFFF" }]}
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
            <Text style={[styles.sectionTitle, { color: colors.textPrimary }]}>
              Add a topic
            </Text>

            {loadingOptions ? (
              <ActivityIndicator color={colors.primary} style={styles.loader} />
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
                      onPress={() => setSelectedTopic(selected ? null : topic)}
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
                            color: selected ? "#FFFFFF" : colors.textSecondary,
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
            <Text style={[styles.sectionTitle, { color: colors.textPrimary }]}>
              Connect to a room
            </Text>

            {loadingOptions ? (
              <ActivityIndicator color={colors.primary} style={styles.loader} />
            ) : rooms.length ? (
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.horizontalOptions}
              >
                {rooms.map((room) => {
                  const selected = selectedRoom?.id === room.id;
                  return (
                    <Pressable
                      key={room.id}
                      onPress={() => setSelectedRoom(selected ? null : room)}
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
                      <Ionicons
                        name="radio-outline"
                        size={17}
                        color={selected ? "#FFFFFF" : colors.primary}
                      />
                      <Text
                        numberOfLines={1}
                        style={[
                          styles.roomChipText,
                          {
                            color: selected ? "#FFFFFF" : colors.textPrimary,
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
  roomChipText: { fontSize: 13.5, fontWeight: "700", flexShrink: 1 },
  helperText: { marginTop: 10, fontSize: 13, lineHeight: 18 },
  loader: { marginTop: 16, alignSelf: "flex-start" },
});

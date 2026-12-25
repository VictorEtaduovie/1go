import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Image,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  useColorScheme,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { router, useLocalSearchParams } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import * as ImagePicker from "expo-image-picker";

import { themes, type ThemeColors } from "@/theme/colors";
import { supabase } from "@/lib/supabase";
import { saveRoomChatLocalMessages } from "@/lib/offline/room-chat-sequence";
import { RoomMessageRateLimitField } from "@/components/rooms/RoomCreationSettingsFields";

const ROOM_BUCKET = "room-media";
const SIGNED_URL_SECONDS = 60 * 60;
const FALLBACK_ROOM_IMAGE = require("@/assets/images/icon.png");

type RawRecord = Record<string, unknown>;

type HistoryVisibility = "full" | "last_30_days" | "none";
type TransferCandidate = { id: string; name: string; username: string | null };

type Room = {
  id: string;
  name: string;
  category: string | null;
  description: string | null;
  imageUrl: string | null;
  imagePath: string | null;
  status: string;
  participants: number;
  onlineParticipants: number;
  historyVisibility: HistoryVisibility;
  maxParticipants: number;
  creatorId: string | null;
  roomOrigin: "general" | "individual";
  joinApprovalRequired: boolean;
  adminsOnlyMessaging: boolean;
  allowLinks: boolean;
  allowVoiceCalls: boolean;
  allowVideoCalls: boolean;
  allowPolls: boolean;
  allowEvents: boolean;
  allowPhotos: boolean;
  allowVideos: boolean;
  allowDocuments: boolean;
  allowLocations: boolean;
  allowVoiceMessages: boolean;
  messagesPerMinute: number | null;
  spamWarningsBeforeRemoval: number;
  spamWindowMinutes: number;
  disappearingMessagesDurationSeconds: number;
};

function isRecord(value: unknown): value is RawRecord {
  return typeof value === "object" && value !== null;
}

function getString(record: RawRecord, keys: string[]): string | null {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return null;
}

function getNumber(record: RawRecord, keys: string[]): number {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "number" && Number.isFinite(value)) return value;
    if (typeof value === "string") {
      const parsed = Number(value);
      if (Number.isFinite(parsed)) return parsed;
    }
  }
  return 0;
}

type RoomInfoNavigationSeed = {
  room: Room;
  currentUserId: string | null;
  isMember: boolean;
  isRoomAdmin: boolean;
};

function parseRoomInfoNavigationSeed(
  value: unknown,
  roomId: string | undefined,
): RoomInfoNavigationSeed | null {
  if (typeof value !== "string" || !value.trim() || !roomId) return null;
  try {
    const parsed = JSON.parse(value) as Record<string, any>;
    const raw = parsed?.room;
    if (!isRecord(raw) || String(raw.id || "") !== roomId) return null;
    const history = String(raw.historyVisibility || "full");
    const room: Room = {
      id: roomId,
      name: String(raw.name || "Room"),
      category: typeof raw.category === "string" ? raw.category : null,
      description: typeof raw.description === "string" ? raw.description : null,
      imageUrl: typeof raw.imageUrl === "string" ? raw.imageUrl : null,
      imagePath: typeof raw.imagePath === "string" ? raw.imagePath : null,
      status: String(raw.status || "active"),
      participants: Number(raw.participants || 0),
      onlineParticipants: Number(raw.onlineParticipants || 0),
      historyVisibility: (["full", "last_30_days", "none"].includes(history)
        ? history
        : "full") as HistoryVisibility,
      maxParticipants: Number(raw.maxParticipants || 0),
      creatorId: typeof raw.creatorId === "string" ? raw.creatorId : null,
      roomOrigin: raw.roomOrigin === "general" ? "general" : "individual",
      joinApprovalRequired: Boolean(raw.joinApprovalRequired),
      adminsOnlyMessaging: Boolean(raw.adminsOnlyMessaging),
      allowLinks: raw.allowLinks !== false,
      allowVoiceCalls: raw.allowVoiceCalls !== false,
      allowVideoCalls: raw.allowVideoCalls === true,
      allowPolls: raw.allowPolls !== false,
      allowEvents: raw.allowEvents !== false,
      allowPhotos: raw.allowPhotos !== false,
      allowVideos: raw.allowVideos !== false,
      allowDocuments: raw.allowDocuments !== false,
      allowLocations: raw.allowLocations !== false,
      allowVoiceMessages: raw.allowVoiceMessages !== false,
      messagesPerMinute:
        raw.messagesPerMinute == null ? null : Number(raw.messagesPerMinute),
      spamWarningsBeforeRemoval: Number(raw.spamWarningsBeforeRemoval || 2),
      spamWindowMinutes: Number(raw.spamWindowMinutes || 10),
      disappearingMessagesDurationSeconds: Number(
        raw.disappearingMessagesDurationSeconds || 0,
      ),
    };
    return {
      room,
      currentUserId:
        typeof parsed.currentUserId === "string" ? parsed.currentUserId : null,
      isMember: parsed.isMember === true,
      isRoomAdmin: parsed.isRoomAdmin === true,
    };
  } catch {
    return null;
  }
}

function buildRoomDisappearingActivityMessage(
  roomId: string,
  activity: any,
  fallback: {
    scope: "room" | "member";
    durationSeconds: number;
    isOverridden?: boolean;
    actorId: string | null;
  },
): Record<string, any> {
  const payload =
    activity?.payload && typeof activity.payload === "object"
      ? activity.payload
      : activity && typeof activity === "object"
        ? activity
        : {};
  const nested =
    payload.systemActivity ||
    payload.system_activity ||
    activity?.systemActivity ||
    activity?.system_activity ||
    {};
  const source = { ...payload, ...nested };
  const entityType = String(activity?.entity_type || "").toLowerCase();
  const inferredScope = entityType.includes("member") ? "member" : "room";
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
    fallback.durationSeconds;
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
      fallback.actorId ??
      "",
  );
  const createdAt = String(
    activity?.created_at ??
      activity?.createdAt ??
      source.changed_at ??
      source.updated_at ??
      new Date().toISOString(),
  );
  const sequence = Number(
    activity?.sequence ?? activity?.change_sequence ?? source.sequence ?? 0,
  );
  const suppliedId = String(
    activity?.activity_id ??
      activity?.entity_id ??
      activity?.id ??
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
  const actorName = source.actor_name ?? source.actorName;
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

function broadcastRoomDisappearingActivity(
  roomId: string,
  message: Record<string, any>,
): void {
  const channel = supabase.channel(`room-chat-${roomId}`);
  let finished = false;
  const finish = () => {
    if (finished) return;
    finished = true;
    clearTimeout(timeout);
    void supabase.removeChannel(channel);
  };
  const timeout = setTimeout(finish, 4500);
  channel.subscribe((status) => {
    if (status === "SUBSCRIBED") {
      void channel
        .send({
          type: "broadcast",
          event: "room_disappearing_settings_changed",
          payload: { room_id: roomId, message },
        })
        .finally(finish);
    } else if (["CHANNEL_ERROR", "TIMED_OUT", "CLOSED"].includes(status)) {
      finish();
    }
  });
}

function normalizeRoomImagePath(value: string | null | undefined): {
  path: string;
  isRoomStorageUrl: boolean;
} {
  const rawValue = value?.trim() ?? "";
  let path = rawValue;
  let isRoomStorageUrl = false;

  const markers = [
    `/storage/v1/object/public/${ROOM_BUCKET}/`,
    `/storage/v1/object/sign/${ROOM_BUCKET}/`,
    `/storage/v1/object/authenticated/${ROOM_BUCKET}/`,
  ];

  for (const marker of markers) {
    const markerIndex = rawValue.indexOf(marker);
    if (markerIndex >= 0) {
      path = rawValue.slice(markerIndex + marker.length).split("?")[0];
      isRoomStorageUrl = true;
      break;
    }
  }

  try {
    path = decodeURIComponent(path);
  } catch {
    // Use the stored path unchanged if it is not URI-encoded.
  }

  if (path.startsWith(`${ROOM_BUCKET}/`)) {
    path = path.slice(ROOM_BUCKET.length + 1);
  }

  return { path, isRoomStorageUrl };
}

async function resolveRoomImage(value: string | null | undefined) {
  if (!value?.trim()) return null;

  const rawValue = value.trim();
  const normalized = normalizeRoomImagePath(rawValue);
  if (/^https?:\/\//i.test(rawValue) && !normalized.isRoomStorageUrl) {
    return rawValue;
  }
  if (!normalized.path) return null;

  const { data, error } = await supabase.storage
    .from(ROOM_BUCKET)
    .createSignedUrl(normalized.path, SIGNED_URL_SECONDS);

  if (error || !data?.signedUrl) {
    console.warn("[1Go] Unable to resolve room image:", error?.message);
    return null;
  }

  return data.signedUrl;
}

async function removeRoomMediaFolder(roomId: string) {
  const bucket = supabase.storage.from(ROOM_BUCKET);
  const pageSize = 500;

  // Read every page before removing files, then recurse into nested folders.
  // This avoids leaving older objects behind when a room has many uploads.
  const collectPaths = async (folder: string): Promise<string[]> => {
    const entries: any[] = [];
    let offset = 0;
    while (true) {
      const { data, error } = await bucket.list(folder, {
        limit: pageSize,
        offset,
        sortBy: { column: "name", order: "asc" },
      } as any);
      if (error) throw error;
      const page = data ?? [];
      entries.push(...page);
      if (page.length < pageSize) break;
      offset += page.length;
    }

    const paths: string[] = [];
    for (const item of entries) {
      const itemPath = `${folder}/${item.name}`;
      if (item.id || item.metadata) paths.push(itemPath);
      else paths.push(...(await collectPaths(itemPath)));
    }
    return paths;
  };

  const paths = await collectPaths(roomId);
  for (let index = 0; index < paths.length; index += 100) {
    const { error } = await bucket.remove(paths.slice(index, index + 100));
    if (error) throw error;
  }
}

function base64ToArrayBuffer(base64: string): ArrayBuffer {
  const alphabet =
    "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  const cleaned = base64.replace(/[^A-Za-z0-9+/=]/g, "");
  const padding = cleaned.endsWith("==") ? 2 : cleaned.endsWith("=") ? 1 : 0;
  const outputLength = Math.max(
    0,
    Math.floor((cleaned.length * 3) / 4) - padding,
  );
  const bytes = new Uint8Array(outputLength);
  let buffer = 0;
  let bits = 0;
  let index = 0;

  for (const character of cleaned) {
    if (character === "=") break;
    const value = alphabet.indexOf(character);
    if (value < 0) continue;
    buffer = (buffer << 6) | value;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      if (index < bytes.length) bytes[index++] = (buffer >> bits) & 0xff;
    }
  }

  return bytes.buffer;
}

function disappearingDurationLabel(seconds: number | null | undefined): string {
  const value = Number(seconds ?? 0);
  if (value === 86400) return "24 hours";
  if (value === 604800) return "7 days";
  if (value === 2592000) return "30 days";
  return "Off";
}

function imageExtension(mimeType?: string | null, fileName?: string | null) {
  const fileExtension = fileName?.split(".").pop()?.toLowerCase();
  if (fileExtension && /^[a-z0-9]{2,5}$/.test(fileExtension)) {
    return fileExtension;
  }
  if (mimeType?.toLowerCase().includes("png")) return "png";
  if (mimeType?.toLowerCase().includes("webp")) return "webp";
  if (mimeType?.toLowerCase().includes("heic")) return "heic";
  return "jpg";
}

export default function RoomInfoScreen() {
  const colorScheme = useColorScheme();
  const colors: ThemeColors =
    colorScheme === "dark"
      ? themes.electricAzure.dark
      : themes.electricAzure.light;

  const { id, seed } = useLocalSearchParams<{ id: string; seed?: string }>();
  const roomId = Array.isArray(id) ? id[0] : id;
  const seedValue = Array.isArray(seed) ? seed[0] : seed;
  const navigationSeed = parseRoomInfoNavigationSeed(seedValue, roomId);

  const [room, setRoom] = useState<Room | null>(
    () => navigationSeed?.room ?? null,
  );
  const roomContentAvailableRef = useRef(Boolean(navigationSeed?.room));
  const [currentUserId, setCurrentUserId] = useState<string | null>(
    () => navigationSeed?.currentUserId ?? null,
  );
  const [isMember, setIsMember] = useState(
    () => navigationSeed?.isMember ?? false,
  );
  const [isRoomAdmin, setIsRoomAdmin] = useState(
    () => navigationSeed?.isRoomAdmin ?? false,
  );
  const [isGlobalAdmin, setIsGlobalAdmin] = useState(false);
  const [joinRequestPending, setJoinRequestPending] = useState(false);
  const [joinRequestRejected, setJoinRequestRejected] = useState(false);
  const [settingsSaving, setSettingsSaving] = useState(false);
  const [settingsDirty, setSettingsDirty] = useState(false);
  const persistedRoomDisappearingDurationRef = useRef<number | null>(
    navigationSeed?.room.disappearingMessagesDurationSeconds ?? null,
  );
  const [notificationsMuted, setNotificationsMuted] = useState(false);
  const [loading, setLoading] = useState(() => !navigationSeed?.room);
  const [saving, setSaving] = useState(false);
  const [uploadingImage, setUploadingImage] = useState(false);
  const [deletingRoom, setDeletingRoom] = useState(false);
  const [imageFailed, setImageFailed] = useState(false);
  const [editModalVisible, setEditModalVisible] = useState(false);
  const [editName, setEditName] = useState("");
  const [editDescription, setEditDescription] = useState("");
  const [editMaxParticipants, setEditMaxParticipants] = useState("");
  const [leaveModalMode, setLeaveModalMode] = useState<
    "confirm" | "error" | null
  >(null);
  const [leaveErrorMessage, setLeaveErrorMessage] = useState("");
  const [transferModalVisible, setTransferModalVisible] = useState(false);
  const [transferCandidates, setTransferCandidates] = useState<
    TransferCandidate[]
  >([]);
  const [transferLoading, setTransferLoading] = useState(false);
  const [transferSaving, setTransferSaving] = useState(false);
  const [myDisappearingSaving, setMyDisappearingSaving] = useState(false);
  const [myDisappearingSetting, setMyDisappearingSetting] = useState<{
    isOverridden: boolean;
    durationSeconds: number | null;
  }>({ isOverridden: false, durationSeconds: null });

  const isOwner = Boolean(
    room?.creatorId && currentUserId && room.creatorId === currentUserId,
  );
  const canManageRoom = isOwner || isRoomAdmin;

  const handleBack = useCallback(() => {
    if (router.canGoBack()) {
      router.back();
      return;
    }
    if (roomId) {
      router.replace({
        pathname: "/(app)/room-chat/[id]",
        params: { id: roomId },
      });
    }
  }, [roomId]);

  const loadRoomInfo = useCallback(async () => {
    if (!roomId) {
      setLoading(false);
      setRoom(null);
      return;
    }

    if (!roomContentAvailableRef.current) setLoading(true);
    try {
      const {
        data: { user },
        error: userError,
      } = await supabase.auth.getUser();
      if (userError)
        console.warn("[1Go] Unable to read current user:", userError.message);
      const userId = user?.id ?? null;
      setCurrentUserId(userId);
      if (userId) {
        const { data: appAdminResult, error: appAdminError } = await (
          supabase as any
        ).rpc("is_admin");
        setIsGlobalAdmin(!appAdminError && Boolean(appAdminResult));
      } else {
        setIsGlobalAdmin(false);
      }

      const { data, error } = await supabase
        .from("rooms")
        .select("*")
        .eq("id", roomId)
        .single();
      if (error) throw error;
      if (!isRecord(data)) {
        if (!roomContentAvailableRef.current) setRoom(null);
        return;
      }

      const storedImage = getString(data, [
        "image_url",
        "cover_image_url",
        "thumbnail_url",
        "image",
        "photo_url",
        "cover_url",
        "cover_image",
        "room_image_url",
        "room_image",
      ]);

      const [resolvedImage, membershipResult, participantMetricsResult] =
        await Promise.all([
          resolveRoomImage(storedImage),
          userId
            ? supabase
                .from("room_members")
                .select(
                  "user_id,status,role,joined_at,left_at,history_access_mode",
                )
                .eq("room_id", roomId)
                .eq("user_id", userId)
                .or("status.is.null,status.in.(active,muted)")
                .is("left_at", null)
                .maybeSingle()
            : Promise.resolve({ data: null, error: null }),
          (supabase as any).rpc("get_room_participant_metrics", {
            p_room_ids: [roomId],
          }),
        ]);

      if (membershipResult.error) throw membershipResult.error;
      const metricsRows = Array.isArray(participantMetricsResult.data)
        ? participantMetricsResult.data
        : [];
      const metricsRow =
        metricsRows.find(
          (row: any) => String(row?.room_id) === String(roomId),
        ) ?? metricsRows[0];
      const participantCountValue = participantMetricsResult.error
        ? Number.NaN
        : Number(metricsRow?.member_count ?? Number.NaN);
      const onlineParticipantCount = Math.max(
        0,
        Number(metricsRow?.online_count ?? 0),
      );
      if (participantMetricsResult.error) {
        console.warn(
          "[1Go] Aggregate room metrics unavailable:",
          participantMetricsResult.error.message,
        );
      }

      const loadedRoomDisappearingDuration = [
        0, 86400, 604800, 2592000,
      ].includes(getNumber(data, ["disappearing_messages_duration_seconds"]))
        ? getNumber(data, ["disappearing_messages_duration_seconds"])
        : 0;
      persistedRoomDisappearingDurationRef.current =
        loadedRoomDisappearingDuration;

      setImageFailed(false);
      setSettingsDirty(false);
      setRoom({
        id: String(data.id ?? roomId),
        name:
          getString(data, ["name", "title", "room_name", "roomName"]) ?? "Room",
        category: getString(data, ["category", "category_name"]),
        description: getString(data, [
          "description",
          "room_description",
          "summary",
        ]),
        imageUrl: resolvedImage,
        imagePath: storedImage,
        status: getString(data, ["status"]) ?? "active",
        participants: Number.isFinite(participantCountValue)
          ? Math.max(0, participantCountValue)
          : getNumber(data, [
              "current_participants",
              "participant_count",
              "participants",
            ]),
        onlineParticipants: onlineParticipantCount,
        historyVisibility: (String(
          data.new_member_history_visibility ||
            (data.show_history_to_new_members === false ? "none" : "full"),
        ) === "last_30_days" ||
        String(
          data.new_member_history_visibility ||
            (data.show_history_to_new_members === false ? "none" : "full"),
        ) === "none"
          ? String(
              data.new_member_history_visibility ||
                (data.show_history_to_new_members === false ? "none" : "full"),
            )
          : "full") as HistoryVisibility,
        maxParticipants: getNumber(data, [
          "max_participants",
          "participant_limit",
          "max_members",
        ]),
        creatorId: getString(data, ["creator_id"]),
        roomOrigin:
          getString(data, ["room_origin"]) === "general"
            ? "general"
            : "individual",
        joinApprovalRequired: Boolean(data.join_approval_required),
        adminsOnlyMessaging: Boolean(data.admins_only_messaging),
        allowLinks: data.allow_links !== false,
        allowVoiceCalls: data.allow_voice_calls !== false,
        allowVideoCalls: data.allow_video_calls === true,
        allowPolls: data.allow_polls !== false,
        allowEvents: data.allow_events !== false,
        allowPhotos: data.allow_photos !== false,
        allowVideos: data.allow_videos !== false,
        allowDocuments: data.allow_documents !== false,
        allowLocations: data.allow_locations !== false,
        allowVoiceMessages: data.allow_voice_messages !== false,
        messagesPerMinute:
          data.messages_per_minute == null
            ? null
            : Math.max(
                1,
                Math.min(120, getNumber(data, ["messages_per_minute"]) || 20),
              ),
        spamWarningsBeforeRemoval:
          getNumber(data, ["spam_warnings_before_removal"]) || 2,
        spamWindowMinutes: getNumber(data, ["spam_window_minutes"]) || 10,
        disappearingMessagesDurationSeconds: loadedRoomDisappearingDuration,
      });
      roomContentAvailableRef.current = true;
      const membershipIsAdmin = ["admin", "moderator", "owner"].includes(
        String((membershipResult.data as any)?.role || ""),
      );
      setIsRoomAdmin(
        membershipIsAdmin || String(data.creator_id ?? "") === userId,
      );
      setIsMember(
        Boolean(membershipResult.data) ||
          String(data.creator_id ?? "") === userId,
      );
      if (userId) {
        const [requestResult, preferenceResult, disappearingSettingResult] =
          await Promise.all([
            (supabase as any)
              .from("room_join_requests")
              .select("id,status")
              .eq("room_id", roomId)
              .eq("user_id", userId)
              .order("requested_at", { ascending: false })
              .limit(1)
              .maybeSingle(),
            (supabase as any)
              .from("room_notification_preferences")
              .select("is_muted")
              .eq("room_id", roomId)
              .eq("user_id", userId)
              .maybeSingle(),
            (supabase as any)
              .from("room_member_disappearing_settings")
              .select("is_overridden,duration_seconds")
              .eq("room_id", roomId)
              .eq("user_id", userId)
              .maybeSingle(),
          ]);
        setJoinRequestPending(requestResult.data?.status === "pending");
        setJoinRequestRejected(requestResult.data?.status === "rejected");
        setNotificationsMuted(Boolean(preferenceResult.data?.is_muted));
        if (disappearingSettingResult.error) {
          console.warn(
            "[1Go Room Info] Personal disappearing-message setting unavailable:",
            disappearingSettingResult.error.message,
          );
          setMyDisappearingSetting({
            isOverridden: false,
            durationSeconds: null,
          });
        } else {
          setMyDisappearingSetting({
            isOverridden: Boolean(
              disappearingSettingResult.data?.is_overridden,
            ),
            durationSeconds: disappearingSettingResult.data?.is_overridden
              ? Number(disappearingSettingResult.data?.duration_seconds ?? 0)
              : null,
          });
        }
      }
    } catch (error) {
      console.error("[1Go] Failed to load room info:", error);
      if (!roomContentAvailableRef.current) setRoom(null);
    } finally {
      setLoading(false);
    }
  }, [roomId]);

  useEffect(() => {
    void loadRoomInfo();
  }, [loadRoomInfo]);

  const openEditDetails = useCallback(() => {
    if (!room || !isOwner) return;
    setEditName(room.name);
    setEditDescription(room.description ?? "");
    setEditMaxParticipants(
      room.maxParticipants > 0 ? String(room.maxParticipants) : "",
    );
    setEditModalVisible(true);
  }, [isOwner, room]);

  const saveRoomDetails = useCallback(async () => {
    if (!room || !roomId || !currentUserId || !isOwner || saving) return;
    const name = editName.trim();
    const description = editDescription.trim();
    if (!name) {
      Alert.alert("Room name required", "Enter a name for your room.");
      return;
    }
    if (name.length > 80) {
      Alert.alert("Room name too long", "Use 80 characters or fewer.");
      return;
    }
    if (description.length > 500) {
      Alert.alert("Description too long", "Use 500 characters or fewer.");
      return;
    }

    const maxText = editMaxParticipants.trim();
    const parsedMaxParticipants = maxText ? Number(maxText) : null;
    if (
      parsedMaxParticipants !== null &&
      (!Number.isInteger(parsedMaxParticipants) || parsedMaxParticipants < 1)
    ) {
      Alert.alert(
        "Invalid room limit",
        "Enter a whole number greater than zero, or leave it blank for no limit.",
      );
      return;
    }
    if (
      parsedMaxParticipants !== null &&
      parsedMaxParticipants < room.participants
    ) {
      Alert.alert(
        "Room limit too low",
        `This room already has ${room.participants} members. The limit cannot be lower than the current member count.`,
      );
      return;
    }

    setSaving(true);
    try {
      const { data: updatedRoom, error } = await supabase
        .from("rooms")
        .update({
          name,
          description: description || null,
          max_participants: parsedMaxParticipants,
        })
        .eq("id", roomId)
        .eq("creator_id", currentUserId)
        .select("id")
        .maybeSingle();
      if (error) throw error;
      if (!updatedRoom) {
        throw new Error(
          "Room details could not be saved. Check the room update permissions.",
        );
      }
      setRoom((current) =>
        current
          ? {
              ...current,
              name,
              description: description || null,
              maxParticipants: parsedMaxParticipants ?? 0,
            }
          : current,
      );
      setEditModalVisible(false);
    } catch (error) {
      Alert.alert(
        "Could not update room",
        error instanceof Error ? error.message : "Please try again.",
      );
    } finally {
      setSaving(false);
    }
  }, [
    currentUserId,
    editDescription,
    editMaxParticipants,
    editName,
    isOwner,
    room,
    roomId,
    saving,
  ]);

  const changeRoomPhoto = useCallback(async () => {
    if (!room || !roomId || !currentUserId || !isOwner || uploadingImage)
      return;

    try {
      const permission =
        await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!permission.granted) {
        Alert.alert(
          "Photo access",
          "Allow photo access to choose a room picture.",
        );
        return;
      }

      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ["images"],
        allowsEditing: true,
        aspect: [1, 1],
        quality: 0.9,
        base64: true,
      });
      if (result.canceled || !result.assets?.[0]) return;

      setUploadingImage(true);
      const asset = result.assets[0];
      const extension = imageExtension(asset.mimeType, asset.fileName);
      const storagePath = `${roomId}/${currentUserId}/cover-${Date.now()}.${extension}`;
      // Use the base64 data returned by Expo ImagePicker. Reading the local
      // asset URI with fetch can report a false non-OK status on Android.
      if (!asset.base64) {
        throw new Error(
          "The selected image data is unavailable. Please choose the image again.",
        );
      }
      const arrayBuffer = base64ToArrayBuffer(asset.base64);
      if (!arrayBuffer.byteLength)
        throw new Error("The selected image is empty.");

      const { error: uploadError } = await supabase.storage
        .from(ROOM_BUCKET)
        .upload(storagePath, arrayBuffer, {
          contentType: asset.mimeType || "image/jpeg",
          cacheControl: "3600",
          upsert: false,
        });
      if (uploadError) throw uploadError;

      const { data: updatedRoom, error: updateError } = await supabase
        .from("rooms")
        .update({ image_url: storagePath })
        .eq("id", roomId)
        .eq("creator_id", currentUserId)
        .select("id")
        .maybeSingle();
      if (updateError || !updatedRoom) {
        await supabase.storage
          .from(ROOM_BUCKET)
          .remove([storagePath])
          .catch(() => undefined);
        throw (
          updateError ||
          new Error(
            "Room picture could not be saved. Check the room update permissions.",
          )
        );
      }

      const previousImagePath = room.imagePath;
      const imageUrl = await resolveRoomImage(storagePath);
      setImageFailed(false);
      setRoom((current) =>
        current ? { ...current, imageUrl, imagePath: storagePath } : current,
      );

      // The room row now references the new image. Clean up only the previous
      // object when it belongs to this room's own room-media folder.
      if (previousImagePath) {
        const previousStored = normalizeRoomImagePath(previousImagePath);
        if (
          previousStored.path.startsWith(`${roomId}/`) &&
          previousStored.path !== storagePath
        ) {
          const { error: cleanupError } = await supabase.storage
            .from(ROOM_BUCKET)
            .remove([previousStored.path]);
          if (cleanupError) {
            console.warn(
              "[1Go Room Info] New room picture saved, but the previous image could not be cleaned up:",
              cleanupError.message,
            );
          }
        }
      }
    } catch (error) {
      Alert.alert(
        "Could not change room picture",
        error instanceof Error ? error.message : "Please try again.",
      );
    } finally {
      setUploadingImage(false);
    }
  }, [currentUserId, isOwner, room, roomId, uploadingImage]);

  const removeRoomPhoto = useCallback(() => {
    if (
      !room ||
      !roomId ||
      !currentUserId ||
      !isOwner ||
      uploadingImage ||
      !room.imagePath
    )
      return;

    Alert.alert(
      "Remove room picture?",
      "The room will return to its default picture. You can add another picture later.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Remove picture",
          style: "destructive",
          onPress: async () => {
            setUploadingImage(true);
            try {
              const { data: updatedRoom, error } = await supabase
                .from("rooms")
                .update({ image_url: null })
                .eq("id", roomId)
                .eq("creator_id", currentUserId)
                .select("id")
                .maybeSingle();
              if (error) throw error;
              if (!updatedRoom) {
                throw new Error(
                  "Room picture could not be removed. Check the room update permissions.",
                );
              }

              // Delete only this room's own stored image object. Never delete an
              // external URL or an object outside this room's storage folder.
              const stored = normalizeRoomImagePath(room.imagePath);
              if (stored.path.startsWith(`${roomId}/`)) {
                const { error: storageError } = await supabase.storage
                  .from(ROOM_BUCKET)
                  .remove([stored.path]);
                if (storageError) {
                  console.warn(
                    "[1Go Room Info] Room image reference cleared, but storage cleanup failed:",
                    storageError.message,
                  );
                }
              }

              setImageFailed(false);
              setRoom((current) =>
                current
                  ? { ...current, imageUrl: null, imagePath: null }
                  : current,
              );
            } catch (error) {
              Alert.alert(
                "Could not remove room picture",
                error instanceof Error ? error.message : "Please try again.",
              );
            } finally {
              setUploadingImage(false);
            }
          },
        },
      ],
    );
  }, [currentUserId, isOwner, room, roomId, uploadingImage]);

  const deleteRoomPermanently = useCallback(() => {
    if (!roomId || !isOwner || deletingRoom) return;
    Alert.alert(
      "Delete room permanently?",
      `This permanently deletes ${room?.name || "this room"} and its shared room data. This cannot be undone.`,
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Delete room",
          style: "destructive",
          onPress: async () => {
            setDeletingRoom(true);
            try {
              const { error } = await (supabase as any).rpc("delete_room", {
                p_room_id: roomId,
              });
              if (error) throw error;

              // Use the Storage API (not direct SQL deletion from storage.objects)
              // for media cleanup. Database deletion succeeds independently; a
              // cleanup failure is logged so it does not misreport room deletion.
              try {
                await removeRoomMediaFolder(roomId);
                const { error: authorizationError } = await (
                  supabase as any
                ).rpc("complete_room_media_cleanup", { p_room_id: roomId });
                if (authorizationError) throw authorizationError;
              } catch (storageError) {
                // The database deletion is already complete. Leave the
                // short-lived authorization in place so the creator can retry
                // cleanup during its validity window rather than falsely
                // reporting that the room deletion itself failed.
                console.warn(
                  "[1Go Room Info] Room deleted, but some room media cleanup remains pending:",
                  storageError,
                );
              }
              router.replace("/(app)/(tabs)/messages" as any);
            } catch (error) {
              Alert.alert(
                "Could not delete room",
                error instanceof Error ? error.message : "Please try again.",
              );
            } finally {
              setDeletingRoom(false);
            }
          },
        },
      ],
    );
  }, [deletingRoom, isOwner, room?.name, roomId]);

  const openParticipants = useCallback(() => {
    if (!roomId) return;
    router.push({
      pathname: "/(app)/room-participants/[id]",
      params: { id: roomId },
    });
  }, [roomId]);

  const shareRoom = useCallback(() => {
    if (!room) return;
    const payload = {
      id: room.id,
      name: room.name,
      description: room.description || "",
      imageUrl: room.imageUrl,
      people: room.participants,
    };
    router.push({
      pathname: "/(app)/(tabs)/messages",
      params: { shareRoom: encodeURIComponent(JSON.stringify(payload)) },
    } as any);
  }, [room]);

  const joinRoom = useCallback(async () => {
    if (!roomId || !currentUserId || saving) return;
    setSaving(true);
    try {
      const { data, error } = await (supabase as any).rpc("request_room_join", {
        p_room_id: roomId,
      });
      if (error) throw error;
      if (data === "request_pending") {
        setJoinRequestPending(true);
        setJoinRequestRejected(false);
        Alert.alert(
          "Request sent",
          "An admin must approve your request before you can participate.",
        );
      } else if (data === "already_member") {
        setIsMember(true);
        setJoinRequestPending(false);
        setJoinRequestRejected(false);
      } else {
        setIsMember(true);
        setJoinRequestPending(false);
        setJoinRequestRejected(false);
        // The database publishes the join event atomically with membership
        // activation. This also covers approvals and prevents duplicate rows.
        Alert.alert("Joined room", `You joined ${room?.name ?? "the room"}.`);
      }
      if (data !== "request_pending") {
        // Refresh from the lifecycle trigger so rejoining restores the actual
        // membership role, join-history snapshot and aggregate member/online
        // counts without requiring a message to be sent.
        const [membershipRefresh, metricsRefresh] = await Promise.all([
          (supabase as any)
            .from("room_members")
            .select("user_id,status,role,left_at,joined_at,history_access_mode")
            .eq("room_id", roomId)
            .eq("user_id", currentUserId)
            .or("status.is.null,status.in.(active,muted)")
            .is("left_at", null)
            .maybeSingle(),
          (supabase as any).rpc("get_room_participant_metrics", {
            p_room_ids: [roomId],
          }),
        ]);
        if (membershipRefresh.error) {
          console.warn(
            "[1Go Room Info] Joined membership refresh failed:",
            membershipRefresh.error.message,
          );
        } else {
          const memberRow = membershipRefresh.data as any;
          const currentIsOwner =
            String(room?.creatorId || "") === currentUserId;
          setIsMember(Boolean(memberRow) || currentIsOwner);
          setIsRoomAdmin(
            currentIsOwner ||
              ["owner", "admin", "moderator"].includes(
                String(memberRow?.role || "").toLowerCase(),
              ),
          );
        }
        if (!metricsRefresh.error && Array.isArray(metricsRefresh.data)) {
          const metricsRow = metricsRefresh.data.find(
            (row: any) => String(row?.room_id) === String(roomId),
          );
          if (metricsRow) {
            setRoom((current) =>
              current
                ? {
                    ...current,
                    participants: Math.max(
                      0,
                      Number(metricsRow.member_count) || 0,
                    ),
                    onlineParticipants: Math.max(
                      0,
                      Number(metricsRow.online_count) || 0,
                    ),
                  }
                : current,
            );
          }
        } else if (metricsRefresh.error) {
          console.warn(
            "[1Go Room Info] Joined room metrics refresh failed:",
            metricsRefresh.error.message,
          );
        }
      }
    } catch (error) {
      Alert.alert(
        "Could not join room",
        error instanceof Error ? error.message : "Please try again.",
      );
    } finally {
      setSaving(false);
    }
  }, [currentUserId, room?.creatorId, room?.name, roomId, saving]);

  const openTransferOwnership = useCallback(async () => {
    if (!roomId || !isOwner || transferLoading) return;
    setTransferLoading(true);
    try {
      const { data: members, error } = await (supabase as any)
        .from("room_members")
        .select("user_id,role,status,left_at")
        .eq("room_id", roomId)
        .or("status.is.null,status.in.(active,muted)")
        .is("left_at", null);
      if (error) throw error;
      const candidateIds: string[] = Array.from(
        new Set<string>(
          (members || [])
            .map((row: any): string => String(row.user_id || ""))
            .filter((id: string) => Boolean(id) && id !== currentUserId),
        ),
      );
      if (!candidateIds.length) {
        Alert.alert(
          "No eligible members",
          "There are no other active room members to transfer ownership to.",
        );
        return;
      }
      const { data: profiles, error: profileError } = await supabase
        .from("profiles")
        .select("*")
        .in("id", candidateIds);
      if (profileError) throw profileError;
      const profileMap = new Map<string, any>(
        (profiles || []).map((profile: any): [string, any] => [
          String(profile.id),
          profile,
        ]),
      );
      setTransferCandidates(
        candidateIds.map((candidateId) => {
          const profile = profileMap.get(candidateId) as any;
          return {
            id: candidateId,
            name: String(
              profile?.display_name ||
                profile?.name ||
                profile?.username ||
                "Room member",
            ),
            username: profile?.username ? String(profile.username) : null,
          };
        }),
      );
      setTransferModalVisible(true);
    } catch (error) {
      Alert.alert(
        "Could not load members",
        error instanceof Error ? error.message : "Please try again.",
      );
    } finally {
      setTransferLoading(false);
    }
  }, [currentUserId, isOwner, roomId, transferLoading]);

  const transferOwnership = useCallback(
    (candidate: TransferCandidate) => {
      if (!roomId || !isOwner || transferSaving) return;
      Alert.alert(
        "Transfer room ownership?",
        `${candidate.name} will become the room owner. You will remain a room admin.`,
        [
          { text: "Cancel", style: "cancel" },
          {
            text: "Transfer ownership",
            onPress: () => {
              void (async () => {
                setTransferSaving(true);
                try {
                  const { error } = await (supabase as any).rpc(
                    "transfer_room_ownership",
                    {
                      p_room_id: roomId,
                      p_new_owner_id: candidate.id,
                    },
                  );
                  if (error) throw error;
                  setTransferModalVisible(false);
                  await loadRoomInfo();
                  Alert.alert(
                    "Ownership transferred",
                    `${candidate.name} is now the room owner. You remain a room admin.`,
                  );
                } catch (error) {
                  Alert.alert(
                    "Could not transfer ownership",
                    error instanceof Error
                      ? error.message
                      : "Please try again.",
                  );
                } finally {
                  setTransferSaving(false);
                }
              })();
            },
          },
        ],
      );
    },
    [isOwner, loadRoomInfo, roomId, transferSaving],
  );

  const updateMyDisappearingSetting = useCallback(
    async (next: { isOverridden: boolean; durationSeconds: number | null }) => {
      if (!roomId || !currentUserId || !isMember || myDisappearingSaving)
        return;
      if (
        next.isOverridden &&
        ![0, 86400, 604800, 2592000].includes(Number(next.durationSeconds))
      )
        return;
      setMyDisappearingSaving(true);
      const previous = myDisappearingSetting;
      setMyDisappearingSetting(next);
      try {
        const { data, error } = await (supabase as any).rpc(
          "set_room_member_disappearing_setting",
          {
            p_room_id: roomId,
            p_is_overridden: next.isOverridden,
            p_duration_seconds: next.isOverridden
              ? Number(next.durationSeconds ?? 0)
              : null,
          },
        );
        if (error) throw error;
        const confirmedSetting = {
          isOverridden: Boolean(data?.is_overridden ?? next.isOverridden),
          durationSeconds:
            (data?.is_overridden ?? next.isOverridden)
              ? Number(data?.duration_seconds ?? next.durationSeconds ?? 0)
              : null,
        };
        setMyDisappearingSetting(confirmedSetting);
        const roomDefaultIsEnabled =
          Number(room?.disappearingMessagesDurationSeconds ?? 0) > 0;
        if (roomDefaultIsEnabled) {
          const returnedActivity = data?.activity ?? data?.change ?? data;
          const activityMessage = buildRoomDisappearingActivityMessage(
            roomId,
            returnedActivity,
            {
              scope: "member",
              durationSeconds: Number(confirmedSetting.durationSeconds ?? 0),
              isOverridden: confirmedSetting.isOverridden,
              actorId: currentUserId,
            },
          );
          await saveRoomChatLocalMessages(currentUserId, roomId, [
            activityMessage,
          ]).catch((localError) =>
            console.warn(
              "[1Go Room Info] Personal timer updated, but its local room notice will reconcile later:",
              localError,
            ),
          );
          broadcastRoomDisappearingActivity(roomId, activityMessage);
        }
      } catch (error) {
        setMyDisappearingSetting(previous);
        Alert.alert(
          "Could not update your timer",
          error instanceof Error ? error.message : "Please try again.",
        );
      } finally {
        setMyDisappearingSaving(false);
      }
    },
    [
      currentUserId,
      isMember,
      myDisappearingSaving,
      myDisappearingSetting,
      room,
      roomId,
    ],
  );

  const saveModerationSettings = useCallback(async () => {
    if (!roomId || !room || !canManageRoom || settingsSaving) return;
    setSettingsSaving(true);
    try {
      const { error } = await (supabase as any).rpc(
        "update_room_settings_with_attachments",
        {
          p_room_id: roomId,
          p_settings: {
            join_approval_required: room.joinApprovalRequired,
            admins_only_messaging: room.adminsOnlyMessaging,
            allow_links:
              room.roomOrigin === "general" ? false : room.allowLinks,
            allow_voice_calls: room.allowVoiceCalls,
            allow_video_calls:
              room.roomOrigin === "general" ? false : room.allowVideoCalls,
            allow_polls: room.allowPolls,
            allow_events: room.allowEvents,
            allow_photos: room.allowPhotos,
            allow_videos: room.allowVideos,
            allow_documents: room.allowDocuments,
            allow_locations: room.allowLocations,
            allow_voice_messages: room.allowVoiceMessages,
            messages_per_minute: room.messagesPerMinute,
            spam_warnings_before_removal: room.spamWarningsBeforeRemoval,
            spam_window_minutes: room.spamWindowMinutes,
          },
        },
      );
      if (error) throw error;

      const { error: rateLimitError } = await (supabase as any).rpc(
        "set_room_message_rate_limit",
        {
          p_room_id: roomId,
          p_messages_per_minute: room.messagesPerMinute,
        },
      );
      if (rateLimitError) throw rateLimitError;

      const { error: historySettingError } = await (supabase as any).rpc(
        "set_room_history_visibility",
        {
          p_room_id: roomId,
          p_visibility: room.historyVisibility,
        },
      );
      if (historySettingError) throw historySettingError;

      // The room-wide disappearing timer is part of this same staged settings
      // form. Do not persist it merely because an option was tapped; save it
      // alongside the other room settings when the fixed Save button is used.
      const nextRoomDisappearingDuration = Number(
        room.disappearingMessagesDurationSeconds ?? 0,
      );
      const previousRoomDisappearingDuration =
        persistedRoomDisappearingDurationRef.current ?? 0;
      if (nextRoomDisappearingDuration !== previousRoomDisappearingDuration) {
        const { data: disappearingData, error: disappearingError } = await (
          supabase as any
        ).rpc("set_room_disappearing_default", {
          p_room_id: roomId,
          p_duration_seconds: nextRoomDisappearingDuration,
        });
        if (disappearingError) throw disappearingError;

        const returnedActivity =
          disappearingData?.activity ??
          disappearingData?.change ??
          disappearingData;
        const activityMessage = buildRoomDisappearingActivityMessage(
          roomId,
          returnedActivity,
          {
            scope: "room",
            durationSeconds: nextRoomDisappearingDuration,
            isOverridden: false,
            actorId: currentUserId,
          },
        );
        if (currentUserId) {
          await saveRoomChatLocalMessages(currentUserId, roomId, [
            activityMessage,
          ]).catch((localError) =>
            console.warn(
              "[1Go Room Info] Timer updated, but its local room notice will reconcile later:",
              localError,
            ),
          );
        }
        broadcastRoomDisappearingActivity(roomId, activityMessage);
      }

      persistedRoomDisappearingDurationRef.current =
        nextRoomDisappearingDuration;
      setSettingsDirty(false);
      Alert.alert("Settings saved", "Room settings have been updated.");
    } catch (error) {
      // Keep the user's staged values visible so a transient failure can be
      // corrected and retried without silently discarding their edits.
      Alert.alert(
        "Could not save settings",
        error instanceof Error ? error.message : "Please try again.",
      );
    } finally {
      setSettingsSaving(false);
    }
  }, [canManageRoom, currentUserId, room, roomId, settingsSaving]);

  const saveNotificationPreference = useCallback(
    async (nextMuted: boolean) => {
      if (!roomId || !currentUserId) return;
      setNotificationsMuted(nextMuted);
      const { error } = await (supabase as any)
        .from("room_notification_preferences")
        .upsert(
          {
            room_id: roomId,
            user_id: currentUserId,
            is_muted: nextMuted,
            updated_at: new Date().toISOString(),
          },
          { onConflict: "room_id,user_id" },
        );
      if (error) {
        setNotificationsMuted(!nextMuted);
        Alert.alert(
          "Notification setting not saved",
          error.message || "Please try again.",
        );
      }
    },
    [currentUserId, roomId],
  );

  const openPolls = useCallback(() => {
    if (roomId)
      router.push({
        pathname: "/(app)/room-polls/[id]",
        params: { id: roomId },
      } as any);
  }, [roomId]);

  const openEvents = useCallback(() => {
    if (roomId)
      router.push({
        pathname: "/(app)/room-events/[id]",
        params: { id: roomId },
      } as any);
  }, [roomId]);

  const openModeration = useCallback(() => {
    if (roomId)
      router.push({
        pathname: "/(app)/room-moderation/[id]",
        params: { id: roomId },
      } as any);
  }, [roomId]);

  const changeRoomOrigin = useCallback(async () => {
    if (!roomId || !room || !isGlobalAdmin || settingsSaving) return;
    if (settingsDirty) {
      Alert.alert(
        "Save room settings first",
        "Save or discard your pending moderation changes before changing the room type.",
      );
      return;
    }
    const nextOrigin = room.roomOrigin === "general" ? "individual" : "general";
    Alert.alert(
      nextOrigin === "general"
        ? "Mark as General Room?"
        : "Mark as Individual Room?",
      nextOrigin === "general"
        ? "General Rooms always block links and do not support video calls. This setting is reserved for the app administrator."
        : "This room will use individual-room link and video-call settings.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Confirm",
          onPress: async () => {
            setSettingsSaving(true);
            try {
              const { error } = await (supabase as any).rpc("set_room_origin", {
                p_room_id: roomId,
                p_origin: nextOrigin,
              });
              if (error) throw error;
              await loadRoomInfo();
            } catch (error) {
              Alert.alert(
                "Room type not changed",
                error instanceof Error ? error.message : "Please try again.",
              );
            } finally {
              setSettingsSaving(false);
            }
          },
        },
      ],
    );
  }, [
    isGlobalAdmin,
    loadRoomInfo,
    room,
    roomId,
    settingsDirty,
    settingsSaving,
  ]);

  const leaveRoom = useCallback(() => {
    if (!roomId || !currentUserId || !room || isOwner || saving) return;
    setLeaveErrorMessage("");
    setLeaveModalMode("confirm");
  }, [currentUserId, isOwner, room, roomId, saving]);

  const confirmLeaveRoom = useCallback(async () => {
    if (!roomId || !currentUserId || !room || isOwner || saving) return;
    setSaving(true);
    try {
      const { error } = await supabase.rpc("leave_room", {
        p_room_id: roomId,
      });
      if (error) throw error;
      setLeaveModalMode(null);
      await loadRoomInfo();
      Alert.alert(
        "You left the room",
        "The room remains in your Messages list. You can rejoin unless you have been banned.",
      );
    } catch (error) {
      setLeaveErrorMessage(
        error instanceof Error ? error.message : "Please try again.",
      );
      setLeaveModalMode("error");
    } finally {
      setSaving(false);
    }
  }, [currentUserId, isOwner, loadRoomInfo, room, roomId, saving]);

  const showFallbackImage = !room?.imageUrl || imageFailed;

  return (
    <SafeAreaView
      style={[styles.safeArea, { backgroundColor: colors.background }]}
      edges={["top", "bottom"]}
    >
      <View
        style={[
          styles.header,
          {
            backgroundColor: colors.surface,
            borderBottomColor: colors.divider,
          },
        ]}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Go back"
          onPress={handleBack}
          style={styles.backButton}
        >
          <Ionicons name="arrow-back" size={23} color={colors.textPrimary} />
        </Pressable>
        <Text style={[styles.headerTitle, { color: colors.textPrimary }]}>
          Room info
        </Text>
      </View>

      {loading ? (
        <View style={styles.loading}>
          <ActivityIndicator color={colors.primary} />
        </View>
      ) : !room ? (
        <View style={styles.loading}>
          <Ionicons
            name="alert-circle-outline"
            size={28}
            color={colors.textSecondary}
          />
          <Text style={{ marginTop: 8, color: colors.textSecondary }}>
            Room information is unavailable.
          </Text>
          <Pressable
            onPress={() => void loadRoomInfo()}
            style={[styles.secondaryButton, { borderColor: colors.border }]}
          >
            <Text
              style={[
                styles.secondaryButtonText,
                { color: colors.textPrimary },
              ]}
            >
              Try again
            </Text>
          </Pressable>
        </View>
      ) : (
        <ScrollView
          showsVerticalScrollIndicator={false}
          contentContainerStyle={[
            styles.content,
            { paddingBottom: canManageRoom ? 116 : 32 },
          ]}
        >
          <View style={styles.roomImageWrap}>
            {showFallbackImage ? (
              <Image
                source={FALLBACK_ROOM_IMAGE}
                style={styles.roomImage}
                resizeMode="cover"
              />
            ) : (
              <Image
                key={room.imageUrl}
                source={{ uri: room.imageUrl! }}
                style={styles.roomImage}
                resizeMode="cover"
                onError={() => setImageFailed(true)}
                fadeDuration={0}
              />
            )}
            {isOwner ? (
              <>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Change room picture"
                  disabled={uploadingImage}
                  onPress={() => void changeRoomPhoto()}
                  style={[
                    styles.editPhotoButton,
                    { backgroundColor: colors.primary },
                  ]}
                >
                  {uploadingImage ? (
                    <ActivityIndicator size="small" color="#FFFFFF" />
                  ) : (
                    <Ionicons name="camera-outline" size={18} color="#FFFFFF" />
                  )}
                </Pressable>
                {room.imagePath || room.imageUrl ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Remove room picture"
                    disabled={uploadingImage}
                    onPress={removeRoomPhoto}
                    style={[
                      styles.removePhotoButton,
                      { opacity: uploadingImage ? 0.65 : 1 },
                    ]}
                  >
                    <Ionicons name="trash-outline" size={16} color="#FFFFFF" />
                  </Pressable>
                ) : null}
              </>
            ) : null}
          </View>

          <View style={styles.titleRow}>
            <Text style={[styles.roomName, { color: colors.textPrimary }]}>
              {room.name}
            </Text>
            {room.category ? (
              <Text style={[styles.category, { color: colors.primary }]}>
                {room.category}
              </Text>
            ) : null}
            {isOwner ? (
              <View
                style={[
                  styles.ownerBadge,
                  { backgroundColor: colors.primary + "18" },
                ]}
              >
                <Ionicons
                  name="shield-checkmark"
                  size={13}
                  color={colors.primary}
                />
                <Text
                  style={[styles.ownerBadgeText, { color: colors.primary }]}
                >
                  ROOM OWNER
                </Text>
              </View>
            ) : null}
          </View>

          <View
            style={[
              styles.statusPill,
              {
                backgroundColor:
                  room.status.toLowerCase() === "active"
                    ? colors.online
                    : colors.disabledBackground,
              },
            ]}
          >
            <View
              style={[
                styles.statusDot,
                {
                  backgroundColor:
                    room.status.toLowerCase() === "active"
                      ? "#FFFFFF"
                      : colors.textSecondary,
                },
              ]}
            />
            <Text
              style={[
                styles.statusText,
                {
                  color:
                    room.status.toLowerCase() === "active"
                      ? "#FFFFFF"
                      : colors.textSecondary,
                },
              ]}
            >
              {room.status.toLowerCase() === "active"
                ? "LIVE"
                : room.status.toUpperCase()}
            </Text>
          </View>

          {!isMember && !isOwner ? (
            <View
              style={{
                flexDirection: "row",
                alignItems: "flex-start",
                gap: 10,
                marginTop: 14,
                padding: 14,
                borderRadius: 14,
                borderWidth: 1,
                borderColor: colors.border,
                backgroundColor: colors.background,
              }}
            >
              <Ionicons
                name="information-circle-outline"
                size={20}
                color={colors.primary}
              />
              <Text
                style={{
                  flex: 1,
                  color: colors.textSecondary,
                  fontSize: 13,
                  lineHeight: 19,
                }}
              >
                {joinRequestPending
                  ? "Your request is pending. A room admin must approve it before you can participate."
                  : joinRequestRejected
                    ? "Your previous request was declined. You can send another request to join this room."
                    : room.joinApprovalRequired
                      ? "This room requires admin approval. Send a request and wait for an admin to approve it."
                      : "You're not currently a participant of this room. Join to participate."}
              </Text>
            </View>
          ) : null}

          <View
            style={[
              styles.statsCard,
              { backgroundColor: colors.surface, borderColor: colors.divider },
            ]}
          >
            <View style={styles.stat}>
              <Text style={[styles.statValue, { color: colors.textPrimary }]}>
                {room.participants}
              </Text>
              <Text style={[styles.statLabel, { color: colors.textSecondary }]}>
                Members
              </Text>
            </View>
            <View
              style={[styles.statDivider, { backgroundColor: colors.divider }]}
            />
            <View style={styles.stat}>
              <Text style={[styles.statValue, { color: colors.online }]}>
                {room.onlineParticipants}
              </Text>
              <Text style={[styles.statLabel, { color: colors.textSecondary }]}>
                Online now
              </Text>
            </View>
            <View
              style={[styles.statDivider, { backgroundColor: colors.divider }]}
            />
            <View style={styles.stat}>
              <Text style={[styles.statValue, { color: colors.textPrimary }]}>
                {room.maxParticipants || "—"}
              </Text>
              <Text style={[styles.statLabel, { color: colors.textSecondary }]}>
                Room limit
              </Text>
            </View>
          </View>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Share ${room.name}`}
            onPress={shareRoom}
            style={({ pressed }) => ({
              marginTop: 12,
              minHeight: 62,
              borderRadius: 15,
              paddingHorizontal: 14,
              paddingVertical: 11,
              flexDirection: "row",
              alignItems: "center",
              backgroundColor: pressed ? colors.primary + "14" : colors.surface,
              borderWidth: 1,
              borderColor: colors.divider,
            })}
          >
            <View
              style={{
                width: 38,
                height: 38,
                borderRadius: 12,
                alignItems: "center",
                justifyContent: "center",
                backgroundColor: colors.primary + "18",
              }}
            >
              <Ionicons
                name="share-social-outline"
                size={19}
                color={colors.primary}
              />
            </View>
            <View style={{ flex: 1, marginLeft: 11 }}>
              <Text
                style={{
                  color: colors.textPrimary,
                  fontSize: 13.5,
                  fontWeight: "700",
                }}
              >
                Share room
              </Text>
              <Text
                style={{
                  color: colors.textSecondary,
                  fontSize: 11.5,
                  marginTop: 2,
                }}
              >
                Send this room to a chat or another room
              </Text>
            </View>
            <Ionicons
              name="chevron-forward"
              size={18}
              color={colors.textSecondary}
            />
          </Pressable>

          <View
            style={[
              styles.infoCard,
              { backgroundColor: colors.surface, borderColor: colors.divider },
            ]}
          >
            <Text style={[styles.sectionTitle, { color: colors.textPrimary }]}>
              About this room
            </Text>
            <Text style={[styles.description, { color: colors.textSecondary }]}>
              {room.description || "No room description has been added yet."}
            </Text>
          </View>

          {canManageRoom ? (
            <View
              style={[
                styles.infoCard,
                {
                  backgroundColor: colors.surface,
                  borderColor: colors.divider,
                },
              ]}
            >
              <Text
                style={[styles.sectionTitle, { color: colors.textPrimary }]}
              >
                Manage room
              </Text>
              <Text
                style={[styles.helperText, { color: colors.textSecondary }]}
              >
                {isOwner
                  ? "You created this room. You can update its details and moderation settings."
                  : "You are a room admin and can manage moderation settings."}
              </Text>
              <ManagementRow
                colors={colors}
                icon="create-outline"
                title="Edit room details"
                subtitle="Change the name, description, and member limit"
                onPress={openEditDetails}
              />
              <ManagementRow
                colors={colors}
                icon="people-outline"
                title="Manage participants"
                subtitle="Promote members, manage admins and review the participant list"
                onPress={openParticipants}
              />
              <ManagementRow
                colors={colors}
                icon="shield-checkmark-outline"
                title="Moderation centre"
                subtitle="Review reports, join requests and admin action history"
                onPress={openModeration}
              />
              {isOwner ? (
                <ManagementRow
                  colors={colors}
                  icon="swap-horizontal-outline"
                  title="Transfer room ownership"
                  subtitle="Make an active room member the new owner"
                  loading={transferLoading || transferSaving}
                  onPress={() => void openTransferOwnership()}
                />
              ) : null}
              {isOwner ? (
                <ManagementRow
                  colors={colors}
                  icon="trash-outline"
                  title="Delete room"
                  subtitle="Permanently delete this room and its shared data"
                  loading={deletingRoom}
                  danger
                  onPress={deleteRoomPermanently}
                />
              ) : null}
              {isGlobalAdmin ? (
                <ManagementRow
                  colors={colors}
                  icon="settings-outline"
                  title={
                    room.roomOrigin === "general"
                      ? "Change to Individual Room"
                      : "Mark as General Room"
                  }
                  subtitle={
                    room.roomOrigin === "general"
                      ? "Allow Individual Room settings for links and video calls"
                      : "Apply General Room restrictions: links and video calls stay disabled"
                  }
                  loading={settingsSaving}
                  onPress={() => void changeRoomOrigin()}
                />
              ) : null}
              <RoomSettingRow
                colors={colors}
                title="Require admin approval"
                description="New members must be approved before joining."
                value={room.joinApprovalRequired}
                disabled={settingsSaving}
                onValueChange={(value) => {
                  setRoom((current) =>
                    current
                      ? { ...current, joinApprovalRequired: value }
                      : current,
                  );
                  setSettingsDirty(true);
                }}
              />
              <View
                style={{
                  paddingTop: 14,
                  marginTop: 4,
                  borderTopWidth: StyleSheet.hairlineWidth,
                  borderTopColor: colors.divider,
                }}
              >
                <Text
                  style={[
                    styles.sectionTitle,
                    { color: colors.textPrimary, fontSize: 13 },
                  ]}
                >
                  New-member chat history
                </Text>
                <Text
                  style={[
                    styles.helperText,
                    { color: colors.textSecondary, marginBottom: 10 },
                  ]}
                >
                  Choose what people can read when they join. Existing members
                  keep their saved history access.
                </Text>
                <View style={{ flexDirection: "row", gap: 7 }}>
                  {(
                    [
                      ["full", "All history"],
                      ["last_30_days", "Last 30 days"],
                      ["none", "From joining"],
                    ] as const
                  ).map(([value, label]) => {
                    const active = room.historyVisibility === value;
                    return (
                      <Pressable
                        key={value}
                        disabled={settingsSaving}
                        onPress={() => {
                          setRoom((current) =>
                            current
                              ? { ...current, historyVisibility: value }
                              : current,
                          );
                          setSettingsDirty(true);
                        }}
                        style={{
                          flex: 1,
                          minHeight: 40,
                          paddingHorizontal: 7,
                          borderRadius: 10,
                          borderWidth: 1,
                          borderColor: active ? colors.primary : colors.border,
                          backgroundColor: active
                            ? colors.primary + "14"
                            : colors.background,
                          alignItems: "center",
                          justifyContent: "center",
                        }}
                      >
                        <Text
                          style={{
                            fontSize: 11,
                            lineHeight: 15,
                            fontWeight: "700",
                            textAlign: "center",
                            color: active
                              ? colors.primary
                              : colors.textSecondary,
                          }}
                        >
                          {label}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              </View>
              <View
                style={{
                  paddingTop: 14,
                  marginTop: 4,
                  borderTopWidth: StyleSheet.hairlineWidth,
                  borderTopColor: colors.divider,
                }}
              >
                <Text
                  style={[
                    styles.sectionTitle,
                    { color: colors.textPrimary, fontSize: 13 },
                  ]}
                >
                  Disappearing messages
                </Text>
                <Text
                  style={[
                    styles.helperText,
                    { color: colors.textSecondary, marginBottom: 10 },
                  ]}
                >
                  The room timer sets the default for new messages. Each member
                  can choose a personal timer for their own copy.
                </Text>
                {isRoomAdmin ? (
                  <View style={{ marginBottom: 12 }}>
                    <Text
                      style={{
                        color: colors.textPrimary,
                        fontSize: 12,
                        fontWeight: "700",
                        marginBottom: 7,
                      }}
                    >
                      Room default · all members
                    </Text>
                    <View
                      style={{ flexDirection: "row", flexWrap: "wrap", gap: 7 }}
                    >
                      {(
                        [
                          [0, "Off"],
                          [86400, "24 hours"],
                          [604800, "7 days"],
                          [2592000, "30 days"],
                        ] as const
                      ).map(([value, label]) => {
                        const active =
                          room.disappearingMessagesDurationSeconds === value;
                        return (
                          <Pressable
                            key={`room-timer-${value}`}
                            disabled={settingsSaving}
                            onPress={() => {
                              if (
                                settingsSaving ||
                                room.disappearingMessagesDurationSeconds ===
                                  value
                              ) {
                                return;
                              }
                              setRoom((current) =>
                                current
                                  ? {
                                      ...current,
                                      disappearingMessagesDurationSeconds:
                                        value,
                                    }
                                  : current,
                              );
                              setSettingsDirty(true);
                            }}
                            style={{
                              minWidth: 68,
                              flexGrow: 1,
                              minHeight: 38,
                              paddingHorizontal: 11,
                              borderRadius: 10,
                              borderWidth: 1,
                              borderColor: active
                                ? colors.primary
                                : colors.border,
                              backgroundColor: active
                                ? colors.primary + "14"
                                : colors.background,
                              alignItems: "center",
                              justifyContent: "center",
                              opacity: settingsSaving ? 0.6 : 1,
                            }}
                          >
                            <Text
                              style={{
                                fontSize: 11,
                                fontWeight: "700",
                                color: active
                                  ? colors.primary
                                  : colors.textSecondary,
                              }}
                            >
                              {label}
                            </Text>
                          </Pressable>
                        );
                      })}
                    </View>
                    <Text
                      style={[
                        styles.helperText,
                        { color: colors.textSecondary, marginTop: 6 },
                      ]}
                    >
                      Changes to the room default appear as a system notice in
                      the conversation after you save room settings.
                    </Text>
                  </View>
                ) : null}
                {isMember ? (
                  <View>
                    <Text
                      style={{
                        color: colors.textPrimary,
                        fontSize: 12,
                        fontWeight: "700",
                        marginBottom: 7,
                      }}
                    >
                      Your timer
                    </Text>
                    <View
                      style={{ flexDirection: "row", flexWrap: "wrap", gap: 7 }}
                    >
                      {(
                        [
                          ["default", "Use room default", false, null],
                          ["off", "Off", true, 0],
                          ["24h", "24 hours", true, 86400],
                          ["7d", "7 days", true, 604800],
                          ["30d", "30 days", true, 2592000],
                        ] as const
                      ).map(([key, label, isOverridden, duration]) => {
                        const active =
                          myDisappearingSetting.isOverridden === isOverridden &&
                          (isOverridden
                            ? Number(
                                myDisappearingSetting.durationSeconds ?? 0,
                              ) === Number(duration)
                            : true);
                        return (
                          <Pressable
                            key={`my-timer-${key}`}
                            disabled={myDisappearingSaving}
                            onPress={() =>
                              void updateMyDisappearingSetting({
                                isOverridden,
                                durationSeconds: isOverridden
                                  ? Number(duration)
                                  : null,
                              })
                            }
                            style={{
                              minWidth: 68,
                              flexGrow: 1,
                              minHeight: 38,
                              paddingHorizontal: 10,
                              borderRadius: 10,
                              borderWidth: 1,
                              borderColor: active
                                ? colors.primary
                                : colors.border,
                              backgroundColor: active
                                ? colors.primary + "14"
                                : colors.background,
                              alignItems: "center",
                              justifyContent: "center",
                              opacity: myDisappearingSaving ? 0.6 : 1,
                            }}
                          >
                            <Text
                              style={{
                                fontSize: 11,
                                fontWeight: "700",
                                textAlign: "center",
                                color: active
                                  ? colors.primary
                                  : colors.textSecondary,
                              }}
                            >
                              {label}
                            </Text>
                          </Pressable>
                        );
                      })}
                    </View>
                    <Text
                      style={[
                        styles.helperText,
                        { color: colors.textSecondary, marginTop: 6 },
                      ]}
                    >
                      Your choice affects only your copy of new messages. When
                      the room timer is on, other members see that you changed
                      your personal timer. When the room timer is off, your
                      change stays private.
                    </Text>
                  </View>
                ) : null}
              </View>
              <RoomSettingRow
                colors={colors}
                title="Admins only can send messages"
                description="Temporarily restrict normal members from posting."
                value={room.adminsOnlyMessaging}
                disabled={settingsSaving}
                onValueChange={(value) => {
                  setRoom((current) =>
                    current
                      ? { ...current, adminsOnlyMessaging: value }
                      : current,
                  );
                  setSettingsDirty(true);
                }}
              />
              <RoomSettingRow
                colors={colors}
                title="Allow links"
                description={
                  room.roomOrigin === "general"
                    ? "General Rooms always block links."
                    : "Allow links and URLs in this Individual Room."
                }
                value={room.roomOrigin === "general" ? false : room.allowLinks}
                disabled={settingsSaving || room.roomOrigin === "general"}
                onValueChange={(value) => {
                  setRoom((current) =>
                    current ? { ...current, allowLinks: value } : current,
                  );
                  setSettingsDirty(true);
                }}
              />
              <RoomSettingRow
                colors={colors}
                title="Allow voice calls"
                description="Allow members to request room voice calls."
                value={room.allowVoiceCalls}
                disabled={settingsSaving}
                onValueChange={(value) => {
                  setRoom((current) =>
                    current ? { ...current, allowVoiceCalls: value } : current,
                  );
                  setSettingsDirty(true);
                }}
              />
              <RoomSettingRow
                colors={colors}
                title="Allow video calls"
                description={
                  room.roomOrigin === "general"
                    ? "Video calls are disabled for General Rooms."
                    : "Allow members to request room video calls."
                }
                value={
                  room.roomOrigin === "general" ? false : room.allowVideoCalls
                }
                disabled={settingsSaving || room.roomOrigin === "general"}
                onValueChange={(value) => {
                  setRoom((current) =>
                    current ? { ...current, allowVideoCalls: value } : current,
                  );
                  setSettingsDirty(true);
                }}
              />
              <RoomSettingRow
                colors={colors}
                title="Allow polls"
                description="Allow room admins to publish polls."
                value={room.allowPolls}
                disabled={settingsSaving}
                onValueChange={(value) => {
                  setRoom((current) =>
                    current ? { ...current, allowPolls: value } : current,
                  );
                  setSettingsDirty(true);
                }}
              />
              <RoomSettingRow
                colors={colors}
                title="Allow room events"
                description="Allow admins to schedule events and collect RSVPs."
                value={room.allowEvents}
                disabled={settingsSaving}
                onValueChange={(value) => {
                  setRoom((current) =>
                    current ? { ...current, allowEvents: value } : current,
                  );
                  setSettingsDirty(true);
                }}
              />
              <Text
                style={[
                  styles.sectionTitle,
                  { color: colors.textPrimary, marginTop: 18, marginBottom: 4 },
                ]}
              >
                Message attachments
              </Text>
              <Text
                style={[
                  styles.helperText,
                  { color: colors.textSecondary, marginBottom: 5 },
                ]}
              >
                Choose which attachment types participants can send. These
                restrictions also apply to room admins.
              </Text>
              <RoomSettingRow
                colors={colors}
                title="Photos and images"
                description="Allow members to attach photos from their gallery or camera."
                value={room.allowPhotos}
                disabled={settingsSaving}
                onValueChange={(value) => {
                  setRoom((current) =>
                    current ? { ...current, allowPhotos: value } : current,
                  );
                  setSettingsDirty(true);
                }}
              />
              <RoomSettingRow
                colors={colors}
                title="Videos"
                description="Allow members to attach or record videos."
                value={room.allowVideos}
                disabled={settingsSaving}
                onValueChange={(value) => {
                  setRoom((current) =>
                    current ? { ...current, allowVideos: value } : current,
                  );
                  setSettingsDirty(true);
                }}
              />
              <RoomSettingRow
                colors={colors}
                title="Documents and files"
                description="Allow members to select and share documents and other files."
                value={room.allowDocuments}
                disabled={settingsSaving}
                onValueChange={(value) => {
                  setRoom((current) =>
                    current ? { ...current, allowDocuments: value } : current,
                  );
                  setSettingsDirty(true);
                }}
              />
              <RoomSettingRow
                colors={colors}
                title="Location sharing"
                description="Allow members to share their current location."
                value={room.allowLocations}
                disabled={settingsSaving}
                onValueChange={(value) => {
                  setRoom((current) =>
                    current ? { ...current, allowLocations: value } : current,
                  );
                  setSettingsDirty(true);
                }}
              />
              <RoomSettingRow
                colors={colors}
                title="Voice messages"
                description="Allow members to record and send voice messages."
                value={room.allowVoiceMessages}
                disabled={settingsSaving}
                onValueChange={(value) => {
                  setRoom((current) =>
                    current
                      ? { ...current, allowVoiceMessages: value }
                      : current,
                  );
                  setSettingsDirty(true);
                }}
              />
              <RoomMessageRateLimitField
                colors={colors}
                value={room.messagesPerMinute}
                onChange={(value) => {
                  setSettingsDirty(true);
                  setRoom((current) =>
                    current
                      ? { ...current, messagesPerMinute: value }
                      : current,
                  );
                }}
              />
              <Text style={[styles.inputLabel, { color: colors.textPrimary }]}>
                Repeated-message warnings before removal
              </Text>
              <TextInput
                keyboardType="number-pad"
                value={String(room.spamWarningsBeforeRemoval)}
                onChangeText={(value: string) => {
                  setSettingsDirty(true);
                  setRoom((current) =>
                    current
                      ? {
                          ...current,
                          spamWarningsBeforeRemoval: Math.max(
                            1,
                            Math.min(
                              5,
                              Number(value.replace(/[^0-9]/g, "")) || 1,
                            ),
                          ),
                        }
                      : current,
                  );
                }}
                style={[
                  styles.editInput,
                  {
                    backgroundColor: colors.background,
                    borderColor: colors.border,
                    color: colors.textPrimary,
                  },
                ]}
              />
              <Text style={[styles.inputLabel, { color: colors.textPrimary }]}>
                Repeated-message detection window (minutes)
              </Text>
              <TextInput
                keyboardType="number-pad"
                value={String(room.spamWindowMinutes)}
                onChangeText={(value) => {
                  setSettingsDirty(true);
                  setRoom((current) =>
                    current
                      ? {
                          ...current,
                          spamWindowMinutes: Math.max(
                            1,
                            Math.min(
                              1440,
                              Number(value.replace(/[^0-9]/g, "")) || 1,
                            ),
                          ),
                        }
                      : current,
                  );
                }}
                style={[
                  styles.editInput,
                  {
                    backgroundColor: colors.background,
                    borderColor: colors.border,
                    color: colors.textPrimary,
                  },
                ]}
              />
              {settingsDirty ? (
                <Text
                  style={[
                    styles.helperText,
                    { color: colors.warning, marginTop: 8 },
                  ]}
                >
                  You have unsaved room settings. Save changes to apply them.
                </Text>
              ) : null}
            </View>
          ) : (
            <View
              style={[
                styles.infoCard,
                {
                  backgroundColor: colors.surface,
                  borderColor: colors.divider,
                },
              ]}
            >
              <Text
                style={[styles.sectionTitle, { color: colors.textPrimary }]}
              >
                Room members
              </Text>
              <Text
                style={[styles.helperText, { color: colors.textSecondary }]}
              >
                See who is part of this conversation.
              </Text>
              <ManagementRow
                colors={colors}
                icon="people-outline"
                title="View participants"
                subtitle={`${room.participants} ${room.participants === 1 ? "member" : "members"}`}
                onPress={openParticipants}
                last
              />
            </View>
          )}

          {isGlobalAdmin && !canManageRoom ? (
            <View
              style={[
                styles.infoCard,
                {
                  backgroundColor: colors.surface,
                  borderColor: colors.divider,
                },
              ]}
            >
              <Text
                style={[styles.sectionTitle, { color: colors.textPrimary }]}
              >
                App administration
              </Text>
              <Text
                style={[styles.helperText, { color: colors.textSecondary }]}
              >
                Classify app-created rooms as General Rooms. General Rooms
                always block links and video calls.
              </Text>
              <ManagementRow
                colors={colors}
                icon="settings-outline"
                title={
                  room.roomOrigin === "general"
                    ? "Change to Individual Room"
                    : "Mark as General Room"
                }
                subtitle={
                  room.roomOrigin === "general"
                    ? "Use individual-room link and video settings"
                    : "Apply General Room restrictions"
                }
                loading={settingsSaving}
                onPress={() => void changeRoomOrigin()}
                last
              />
            </View>
          ) : null}

          {isMember && (room.allowPolls || room.allowEvents) ? (
            <View
              style={[
                styles.infoCard,
                {
                  backgroundColor: colors.surface,
                  borderColor: colors.divider,
                },
              ]}
            >
              <Text
                style={[styles.sectionTitle, { color: colors.textPrimary }]}
              >
                Room activities
              </Text>
              {room.allowPolls ? (
                <ManagementRow
                  colors={colors}
                  icon="bar-chart-outline"
                  title="Polls and voting"
                  subtitle="Create polls or vote in current polls"
                  onPress={openPolls}
                  last={!room.allowEvents}
                />
              ) : null}
              {room.allowEvents ? (
                <ManagementRow
                  colors={colors}
                  icon="calendar-outline"
                  title="Room events"
                  subtitle="View events, vote/RSVP and set reminders"
                  onPress={openEvents}
                  last
                />
              ) : null}
            </View>
          ) : null}

          {isMember ? (
            <View
              style={[
                styles.infoCard,
                {
                  backgroundColor: colors.surface,
                  borderColor: colors.divider,
                },
              ]}
            >
              <RoomSettingRow
                colors={colors}
                title="Mute room notifications"
                description="Stop room activity alerts on this account."
                value={notificationsMuted}
                disabled={false}
                onValueChange={(value) =>
                  void saveNotificationPreference(value)
                }
              />
            </View>
          ) : null}

          {!isOwner ? (
            <View style={styles.bottomActions}>
              {isMember ? (
                <Pressable
                  accessibilityRole="button"
                  disabled={saving}
                  onPress={leaveRoom}
                  style={[
                    styles.leaveButton,
                    { borderColor: colors.border, opacity: saving ? 0.65 : 1 },
                  ]}
                >
                  {saving ? (
                    <ActivityIndicator color={colors.textPrimary} />
                  ) : (
                    <Ionicons
                      name="exit-outline"
                      size={18}
                      color={colors.textPrimary}
                    />
                  )}
                  <Text
                    style={[
                      styles.leaveButtonText,
                      { color: colors.textPrimary },
                    ]}
                  >
                    Leave room
                  </Text>
                </Pressable>
              ) : (
                <Pressable
                  accessibilityRole="button"
                  disabled={saving || joinRequestPending}
                  onPress={() => void joinRoom()}
                  style={[
                    styles.primaryButton,
                    {
                      backgroundColor: colors.primary,
                      opacity: saving || joinRequestPending ? 0.65 : 1,
                    },
                  ]}
                >
                  {saving ? (
                    <ActivityIndicator color="#FFFFFF" />
                  ) : (
                    <Ionicons
                      name={
                        joinRequestPending
                          ? "time-outline"
                          : "add-circle-outline"
                      }
                      size={19}
                      color="#FFFFFF"
                    />
                  )}
                  <Text style={styles.primaryButtonText}>
                    {joinRequestPending
                      ? "Request Pending"
                      : room.joinApprovalRequired
                        ? joinRequestRejected
                          ? "Request to Join Again"
                          : "Request to Join"
                        : "Join Room"}
                  </Text>
                </Pressable>
              )}
            </View>
          ) : null}
        </ScrollView>
      )}

      {!loading && room && canManageRoom ? (
        <View
          style={[
            styles.floatingSaveBar,
            {
              backgroundColor: colors.surface,
              borderTopColor: colors.divider,
            },
          ]}
        >
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Save room settings"
            onPress={() => void saveModerationSettings()}
            disabled={settingsSaving || !settingsDirty}
            style={[
              styles.primaryButton,
              {
                backgroundColor: colors.primary,
                opacity: settingsSaving || !settingsDirty ? 0.58 : 1,
              },
            ]}
          >
            {settingsSaving ? (
              <ActivityIndicator color="#FFFFFF" />
            ) : (
              <Ionicons name="save-outline" size={18} color="#FFFFFF" />
            )}
            <Text style={styles.primaryButtonText}>Save room settings</Text>
          </Pressable>
        </View>
      ) : null}

      <Modal
        visible={editModalVisible}
        transparent
        animationType="slide"
        onRequestClose={() => setEditModalVisible(false)}
      >
        <View style={styles.modalRoot}>
          <Pressable
            style={styles.modalBackdrop}
            onPress={() => setEditModalVisible(false)}
          />
          <View style={[styles.editSheet, { backgroundColor: colors.surface }]}>
            <View
              style={[styles.sheetHandle, { backgroundColor: colors.border }]}
            />
            <View
              style={[
                styles.sheetHeader,
                { borderBottomColor: colors.divider },
              ]}
            >
              <View style={{ flex: 1 }}>
                <Text
                  style={[styles.sheetTitle, { color: colors.textPrimary }]}
                >
                  Edit room details
                </Text>
                <Text
                  style={[
                    styles.sheetSubtitle,
                    { color: colors.textSecondary },
                  ]}
                >
                  Update what members see about this room.
                </Text>
              </View>
              <Pressable
                onPress={() => setEditModalVisible(false)}
                hitSlop={10}
              >
                <Ionicons name="close" size={24} color={colors.textSecondary} />
              </Pressable>
            </View>

            <Text style={[styles.inputLabel, { color: colors.textPrimary }]}>
              Room name
            </Text>
            <TextInput
              value={editName}
              onChangeText={setEditName}
              placeholder="Enter room name"
              placeholderTextColor={colors.textSecondary}
              maxLength={80}
              returnKeyType="done"
              style={[
                styles.editInput,
                {
                  backgroundColor: colors.background,
                  borderColor: colors.border,
                  color: colors.textPrimary,
                },
              ]}
            />

            <Text style={[styles.inputLabel, { color: colors.textPrimary }]}>
              Room limit
            </Text>
            <TextInput
              value={editMaxParticipants}
              onChangeText={(value) =>
                setEditMaxParticipants(value.replace(/[^0-9]/g, ""))
              }
              placeholder="No limit"
              placeholderTextColor={colors.textSecondary}
              keyboardType="number-pad"
              maxLength={5}
              returnKeyType="done"
              style={[
                styles.editInput,
                {
                  backgroundColor: colors.background,
                  borderColor: colors.border,
                  color: colors.textPrimary,
                },
              ]}
            />
            <Text style={[styles.fieldHint, { color: colors.textSecondary }]}>
              Leave blank for no room limit. The limit cannot be lower than the
              current number of members.
            </Text>

            <Text style={[styles.inputLabel, { color: colors.textPrimary }]}>
              Description
            </Text>
            <TextInput
              value={editDescription}
              onChangeText={setEditDescription}
              placeholder="Describe what this room is about"
              placeholderTextColor={colors.textSecondary}
              maxLength={500}
              multiline
              textAlignVertical="top"
              style={[
                styles.editInput,
                styles.descriptionInput,
                {
                  backgroundColor: colors.background,
                  borderColor: colors.border,
                  color: colors.textPrimary,
                },
              ]}
            />
            <Text
              style={[styles.characterCount, { color: colors.textSecondary }]}
            >
              {editDescription.length}/500
            </Text>

            <View style={styles.sheetActions}>
              <Pressable
                onPress={() => setEditModalVisible(false)}
                disabled={saving}
                style={[styles.cancelButton, { borderColor: colors.border }]}
              >
                <Text
                  style={[
                    styles.cancelButtonText,
                    { color: colors.textPrimary },
                  ]}
                >
                  Cancel
                </Text>
              </Pressable>
              <Pressable
                onPress={() => void saveRoomDetails()}
                disabled={saving}
                style={[
                  styles.saveButton,
                  {
                    backgroundColor: colors.primary,
                    opacity: saving ? 0.65 : 1,
                  },
                ]}
              >
                {saving ? (
                  <ActivityIndicator color="#FFFFFF" />
                ) : (
                  <Ionicons name="checkmark" size={18} color="#FFFFFF" />
                )}
                <Text style={styles.saveButtonText}>Save changes</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>

      <Modal
        visible={transferModalVisible}
        transparent
        animationType="slide"
        onRequestClose={() => {
          if (!transferSaving) setTransferModalVisible(false);
        }}
      >
        <View style={styles.modalRoot}>
          <Pressable
            style={styles.modalBackdrop}
            onPress={() => {
              if (!transferSaving) setTransferModalVisible(false);
            }}
          />
          <View
            style={[
              styles.editSheet,
              { backgroundColor: colors.surface, maxHeight: "78%" },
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
              <View style={{ flex: 1 }}>
                <Text
                  style={[styles.sheetTitle, { color: colors.textPrimary }]}
                >
                  Transfer room ownership
                </Text>
                <Text
                  style={[
                    styles.sheetSubtitle,
                    { color: colors.textSecondary },
                  ]}
                >
                  Choose an active room member to become the new owner.
                </Text>
              </View>
              <Pressable
                onPress={() => setTransferModalVisible(false)}
                disabled={transferSaving}
                hitSlop={9}
              >
                <Ionicons name="close" size={22} color={colors.textSecondary} />
              </Pressable>
            </View>
            <ScrollView showsVerticalScrollIndicator={false}>
              {transferCandidates.map((candidate) => (
                <Pressable
                  key={candidate.id}
                  disabled={transferSaving}
                  onPress={() => transferOwnership(candidate)}
                  style={{
                    minHeight: 62,
                    flexDirection: "row",
                    alignItems: "center",
                    borderBottomWidth: StyleSheet.hairlineWidth,
                    borderBottomColor: colors.divider,
                    paddingVertical: 10,
                  }}
                >
                  <View
                    style={{
                      width: 40,
                      height: 40,
                      borderRadius: 20,
                      backgroundColor: colors.background,
                      alignItems: "center",
                      justifyContent: "center",
                      marginRight: 11,
                    }}
                  >
                    <Ionicons
                      name="person-outline"
                      size={19}
                      color={colors.textSecondary}
                    />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text
                      style={{
                        color: colors.textPrimary,
                        fontSize: 13,
                        fontWeight: "700",
                      }}
                    >
                      {candidate.name}
                    </Text>
                    {candidate.username ? (
                      <Text
                        style={{
                          color: colors.textSecondary,
                          fontSize: 11,
                          marginTop: 2,
                        }}
                      >
                        @{candidate.username}
                      </Text>
                    ) : null}
                  </View>
                  <Ionicons
                    name="chevron-forward"
                    size={17}
                    color={colors.textSecondary}
                  />
                </Pressable>
              ))}
              {transferCandidates.length === 0 ? (
                <Text
                  style={{
                    color: colors.textSecondary,
                    textAlign: "center",
                    padding: 25,
                  }}
                >
                  No other active members are available.
                </Text>
              ) : null}
            </ScrollView>
            {transferSaving ? (
              <View
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "center",
                  paddingVertical: 12,
                  gap: 8,
                }}
              >
                <ActivityIndicator color={colors.primary} />
                <Text style={{ color: colors.textSecondary, fontSize: 12 }}>
                  Transferring ownership…
                </Text>
              </View>
            ) : null}
          </View>
        </View>
      </Modal>

      <Modal
        visible={leaveModalMode !== null}
        transparent
        animationType="fade"
        statusBarTranslucent
        onRequestClose={() => {
          if (!saving) setLeaveModalMode(null);
        }}
      >
        <View style={styles.modalRoot}>
          <Pressable
            style={styles.modalBackdrop}
            onPress={() => {
              if (!saving) setLeaveModalMode(null);
            }}
          />
          <View
            style={[
              styles.leaveSheet,
              { backgroundColor: colors.surface, borderColor: colors.border },
            ]}
          >
            <View
              style={[styles.sheetHandle, { backgroundColor: colors.border }]}
            />
            <View
              style={[
                styles.leaveIconWrap,
                { backgroundColor: colors.disabledBackground },
              ]}
            >
              <Ionicons
                name={
                  leaveModalMode === "confirm"
                    ? "exit-outline"
                    : "alert-circle-outline"
                }
                size={24}
                color={
                  leaveModalMode === "confirm"
                    ? colors.primary
                    : colors.textSecondary
                }
              />
            </View>
            <Text
              style={[styles.leaveSheetTitle, { color: colors.textPrimary }]}
            >
              {leaveModalMode === "confirm"
                ? `Leave ${room?.name ?? "this room"}?`
                : "Could not leave room"}
            </Text>
            <Text
              style={[styles.leaveSheetBody, { color: colors.textSecondary }]}
            >
              {leaveModalMode === "confirm"
                ? `You will no longer be a participant. The room and its messages will remain available to other members. You can rejoin unless the room creator has banned you.`
                : leaveErrorMessage}
            </Text>
            <View style={styles.sheetActions}>
              {leaveModalMode === "confirm" ? (
                <>
                  <Pressable
                    onPress={() => setLeaveModalMode(null)}
                    disabled={saving}
                    style={[
                      styles.cancelButton,
                      {
                        borderColor: colors.border,
                        opacity: saving ? 0.65 : 1,
                      },
                    ]}
                  >
                    <Text
                      style={[
                        styles.cancelButtonText,
                        { color: colors.textPrimary },
                      ]}
                    >
                      Cancel
                    </Text>
                  </Pressable>
                  <Pressable
                    onPress={() => void confirmLeaveRoom()}
                    disabled={saving}
                    style={[
                      styles.saveButton,
                      {
                        backgroundColor: colors.primary,
                        opacity: saving ? 0.65 : 1,
                      },
                    ]}
                  >
                    {saving ? (
                      <ActivityIndicator color="#FFFFFF" />
                    ) : (
                      <Ionicons name="exit-outline" size={17} color="#FFFFFF" />
                    )}
                    <Text style={styles.saveButtonText}>Leave room</Text>
                  </Pressable>
                </>
              ) : (
                <Pressable
                  onPress={() => setLeaveModalMode(null)}
                  style={[
                    styles.saveButton,
                    { flex: 1, backgroundColor: colors.primary },
                  ]}
                >
                  <Text style={styles.saveButtonText}>Okay</Text>
                </Pressable>
              )}
            </View>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

function RoomSettingRow({
  colors,
  title,
  description,
  value,
  disabled,
  onValueChange,
}: {
  colors: ThemeColors;
  title: string;
  description: string;
  value: boolean;
  disabled: boolean;
  onValueChange: (value: boolean) => void;
}) {
  return (
    <View
      style={[styles.roomSettingRow, { borderBottomColor: colors.divider }]}
    >
      <View style={styles.roomSettingText}>
        <Text style={[styles.managementTitle, { color: colors.textPrimary }]}>
          {title}
        </Text>
        <Text
          style={[styles.managementSubtitle, { color: colors.textSecondary }]}
        >
          {description}
        </Text>
      </View>
      <Switch
        value={value}
        disabled={disabled}
        onValueChange={onValueChange}
        trackColor={{ false: colors.border, true: colors.primary }}
      />
    </View>
  );
}

function ManagementRow({
  colors,
  icon,
  title,
  subtitle,
  onPress,
  loading = false,
  last = false,
  danger = false,
}: {
  colors: ThemeColors;
  icon: React.ComponentProps<typeof Ionicons>["name"];
  title: string;
  subtitle: string;
  onPress: () => void;
  loading?: boolean;
  last?: boolean;
  danger?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      disabled={loading}
      onPress={onPress}
      style={({ pressed }) => [
        styles.managementRow,
        !last && {
          borderBottomWidth: StyleSheet.hairlineWidth,
          borderBottomColor: colors.divider,
        },
        { opacity: loading ? 0.65 : pressed ? 0.75 : 1 },
      ]}
    >
      <View
        style={[styles.managementIcon, { backgroundColor: colors.background }]}
      >
        {loading ? (
          <ActivityIndicator color={colors.primary} size="small" />
        ) : (
          <Ionicons
            name={icon}
            size={20}
            color={danger ? "#B42318" : colors.primary}
          />
        )}
      </View>
      <View style={styles.managementTextWrap}>
        <Text
          style={[
            styles.managementTitle,
            { color: danger ? "#B42318" : colors.textPrimary },
          ]}
        >
          {title}
        </Text>
        <Text
          style={[styles.managementSubtitle, { color: colors.textSecondary }]}
        >
          {subtitle}
        </Text>
      </View>
      <Ionicons name="chevron-forward" size={18} color={colors.textSecondary} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1 },
  header: {
    minHeight: 64,
    paddingHorizontal: 10,
    flexDirection: "row",
    alignItems: "center",
    borderBottomWidth: 1,
  },
  backButton: {
    width: 42,
    height: 42,
    alignItems: "center",
    justifyContent: "center",
  },
  headerTitle: { flex: 1, fontSize: 18, fontWeight: "800", marginLeft: 3 },
  loading: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: 24,
  },
  content: { padding: 18, paddingBottom: 32 },
  floatingSaveBar: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 24,
    zIndex: 20,
    paddingHorizontal: 18,
    paddingTop: 10,
    paddingBottom: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
    elevation: 12,
    shadowColor: "#000000",
    shadowOffset: { width: 0, height: -3 },
    shadowOpacity: 0.1,
    shadowRadius: 8,
  },
  roomImageWrap: {
    width: 112,
    height: 112,
    alignSelf: "center",
    marginTop: 10,
  },
  roomImage: {
    width: "100%",
    height: "100%",
    borderRadius: 24,
    backgroundColor: "#E8ECF2",
  },
  editPhotoButton: {
    position: "absolute",
    right: -5,
    bottom: -5,
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 3,
    borderColor: "#FFFFFF",
  },
  removePhotoButton: {
    position: "absolute",
    left: -5,
    bottom: -5,
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 3,
    borderColor: "#FFFFFF",
    backgroundColor: "#B42318",
  },
  titleRow: { width: "100%", marginTop: 17, alignItems: "center" },
  roomName: {
    width: "100%",
    fontSize: 23,
    fontWeight: "800",
    textAlign: "center",
  },
  category: {
    marginTop: 6,
    fontSize: 11,
    fontWeight: "800",
    textTransform: "uppercase",
    textAlign: "center",
  },
  ownerBadge: {
    alignSelf: "center",
    marginTop: 10,
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 10,
  },
  ownerBadgeText: {
    marginLeft: 4,
    fontSize: 9,
    fontWeight: "900",
    letterSpacing: 0.4,
  },
  statusPill: {
    marginTop: 12,
    minHeight: 24,
    borderRadius: 12,
    paddingHorizontal: 10,
    alignSelf: "center",
    flexDirection: "row",
    alignItems: "center",
  },
  statusDot: { width: 6, height: 6, borderRadius: 3, marginRight: 5 },
  statusText: { fontSize: 9, fontWeight: "800" },
  statsCard: {
    width: "100%",
    minHeight: 88,
    borderWidth: 1,
    borderRadius: 17,
    marginTop: 20,
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 14,
  },
  stat: { flex: 1, alignItems: "center" },
  statValue: { fontSize: 20, fontWeight: "800" },
  statLabel: { fontSize: 11, marginTop: 3 },
  statDivider: { width: 1, height: 42 },
  infoCard: {
    width: "100%",
    borderWidth: 1,
    borderRadius: 17,
    padding: 16,
    marginTop: 12,
  },
  sectionHeadingRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  sectionTitle: { fontSize: 15, fontWeight: "800" },
  inlineEditButton: {
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: 4,
    paddingLeft: 8,
  },
  inlineEditText: { marginLeft: 4, fontSize: 12, fontWeight: "800" },
  description: { marginTop: 8, fontSize: 13, lineHeight: 20 },
  helperText: { marginTop: 5, fontSize: 12, lineHeight: 18 },
  roomSettingRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
    gap: 10,
  },
  roomSettingText: { flex: 1, minWidth: 0 },
  managementRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: 13,
  },
  managementIcon: {
    width: 40,
    height: 40,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
    marginRight: 12,
  },
  managementTextWrap: { flex: 1, minWidth: 0, marginRight: 8 },
  managementTitle: { fontSize: 13.5, lineHeight: 18, fontWeight: "800" },
  managementSubtitle: { marginTop: 3, fontSize: 11.5, lineHeight: 16 },
  bottomActions: { marginTop: 16, marginBottom: 5 },
  primaryButton: {
    minHeight: 48,
    borderRadius: 15,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 18,
  },
  primaryButtonText: {
    color: "#FFFFFF",
    marginLeft: 8,
    fontSize: 14,
    fontWeight: "800",
  },
  leaveButton: {
    minHeight: 48,
    borderRadius: 15,
    borderWidth: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 18,
  },
  leaveButtonText: { marginLeft: 8, fontSize: 14, fontWeight: "800" },
  secondaryButton: {
    marginTop: 16,
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 18,
    paddingVertical: 10,
  },
  secondaryButtonText: { fontSize: 13, fontWeight: "800" },
  modalRoot: { flex: 1, justifyContent: "flex-end" },
  modalBackdrop: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: "rgba(0,0,0,0.48)",
  },
  editSheet: {
    paddingHorizontal: 20,
    paddingTop: 10,
    paddingBottom: 26,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
  },
  leaveSheet: {
    paddingHorizontal: 20,
    paddingTop: 12,
    paddingBottom: 26,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderWidth: StyleSheet.hairlineWidth,
  },
  leaveIconWrap: {
    width: 48,
    height: 48,
    borderRadius: 16,
    alignItems: "center",
    justifyContent: "center",
    alignSelf: "center",
    marginTop: 8,
    marginBottom: 12,
  },
  leaveSheetTitle: {
    fontSize: 19,
    lineHeight: 25,
    fontWeight: "900",
    textAlign: "center",
  },
  leaveSheetBody: {
    marginTop: 8,
    fontSize: 13.5,
    lineHeight: 20,
    textAlign: "center",
  },
  sheetHandle: {
    width: 42,
    height: 4,
    borderRadius: 2,
    alignSelf: "center",
    marginBottom: 8,
  },
  sheetHeader: {
    flexDirection: "row",
    alignItems: "center",
    paddingBottom: 15,
    marginBottom: 16,
    borderBottomWidth: 1,
  },
  sheetTitle: { fontSize: 18, fontWeight: "900" },
  sheetSubtitle: { marginTop: 4, fontSize: 12, lineHeight: 17 },
  inputLabel: {
    marginBottom: 7,
    marginTop: 2,
    fontSize: 12,
    fontWeight: "800",
  },
  fieldHint: { marginTop: -10, marginBottom: 14, fontSize: 11, lineHeight: 16 },
  editInput: {
    minHeight: 46,
    paddingHorizontal: 13,
    borderRadius: 12,
    borderWidth: 1,
    fontSize: 14,
    marginBottom: 15,
  },
  descriptionInput: { minHeight: 94, paddingTop: 12, paddingBottom: 12 },
  characterCount: {
    marginTop: -10,
    marginBottom: 14,
    fontSize: 11,
    textAlign: "right",
  },
  sheetActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    marginTop: 3,
  },
  cancelButton: {
    flex: 1,
    minHeight: 46,
    borderWidth: 1,
    borderRadius: 13,
    alignItems: "center",
    justifyContent: "center",
  },
  cancelButtonText: { fontSize: 13, fontWeight: "800" },
  saveButton: {
    flex: 1.3,
    minHeight: 46,
    borderRadius: 13,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
  },
  saveButtonText: {
    color: "#FFFFFF",
    marginLeft: 6,
    fontSize: 13,
    fontWeight: "800",
  },
});

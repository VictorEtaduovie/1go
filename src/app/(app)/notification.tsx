import React, { useCallback, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  AppState,
  Image,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  useColorScheme,
  useWindowDimensions,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { router, useFocusEffect } from "expo-router";
import { themes, type ThemeColors } from "@/theme/colors";
import { useAuth } from "@/features/auth/AuthProvider";
import { supabase } from "@/lib/supabase";

type NotificationTab = "All" | "Mentions" | "Tags" | "Follows" | "Rooms";
type FollowState = "following" | "requested";
type NotificationRecord = {
  id: string;
  user_id: string;
  type: string;
  title: string;
  body: string | null;
  reference_id: string | null;
  actor_id?: string | null;
  entity_type?: string | null;
  post_id?: string | null;
  comment_id?: string | null;
  room_id?: string | null;
  room_message_id?: string | null;
  read_at: string | null;
  created_at: string;
  sourceTable?: "notifications" | "post_activity_notifications";
  sourceRecordId?: string;
};
type ProfileRecord = {
  id: string;
  display_name?: string | null;
  username?: string | null;
  profile_photo_url?: string | null;
};
type NotificationItem = {
  id: string;
  type: string;
  title: string;
  body: string;
  name: string;
  message: string;
  secondary: string | null;
  time: string;
  referenceId: string | null;
  actorId: string | null;
  entityType: string | null;
  postId: string | null;
  commentId: string | null;
  roomId: string | null;
  roomMessageId: string | null;
  avatarUrl: string | null;
  initials: string;
  readAt: string | null;
  createdAt: string;
  isRoomActivity: boolean;
};

const PROFILE_BUCKET = "profile-media";
const POLL_INTERVAL_MS = 45_000;
const SIGNED_URL_SECONDS = 60 * 60;
const signedAvatarCache = new Map<
  string,
  { url: string | null; expiresAt: number }
>();

function firstString(
  row: Record<string, unknown> | null | undefined,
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

function initialsFor(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "1G";
  return parts.length === 1
    ? parts[0].slice(0, 2).toUpperCase()
    : `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

function actorAndMessage(title: string, type: string) {
  const safeTitle = title.trim() || "New activity";
  const suffixes = [
    " started following you",
    " liked your post",
    " liked your comment",
    " commented on your post",
    " replied to your comment",
    " replied to your message",
    " sent you a message",
    " mentioned you in a room",
    " mentioned you",
    " tagged you",
  ];
  const matched = suffixes.find((suffix) =>
    safeTitle.toLowerCase().endsWith(suffix),
  );
  if (matched) {
    const actor = safeTitle.slice(0, -matched.length).trim();
    if (actor) return { name: actor, message: matched.trim() };
  }

  const fallbackMessage: Record<string, string> = {
    like: "liked your post",
    comment: "commented on your post",
    reply: "replied to you",
    follow: "started following you",
    mention: "mentioned you",
    tag: "tagged you",
    message: "sent you a message",
  };
  return { name: "1Go member", message: fallbackMessage[type] || safeTitle };
}

function secondaryText(body: string | null, title: string, actorName: string) {
  if (!body?.trim() || body.trim() === title.trim()) return null;
  let text = body.trim();
  const actorPrefix = `${actorName} `;
  if (text.toLowerCase().startsWith(actorPrefix.toLowerCase())) {
    text = text.slice(actorPrefix.length).trim();
  }
  const commentMatch = text.match(/^commented:\s*(.+)$/i);
  if (commentMatch?.[1]) return `“${commentMatch[1].trim()}”`;
  if (/^replied to your message in\s+/i.test(text)) {
    return text.replace(/^replied to your message in\s+/i, "In ");
  }
  if (/^mentioned you in\s+/i.test(text)) {
    return text.replace(/^mentioned you in\s+/i, "In ");
  }
  if (text === title.trim()) return null;
  return text;
}

function relativeTime(value: string) {
  const timestamp = new Date(value).getTime();
  if (!Number.isFinite(timestamp)) return "";
  const seconds = Math.max(0, Math.floor((Date.now() - timestamp) / 1000));
  if (seconds < 45) return "Just now";
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h`;
  if (seconds < 7 * 86400) return `${Math.floor(seconds / 86400)}d`;
  return new Date(value).toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
  });
}

function isRoomRecord(row: NotificationRecord) {
  if (row.entity_type?.toLowerCase() === "room" || row.room_id) return true;
  const type = row.type.toLowerCase();
  const text = `${row.title} ${row.body ?? ""}`.toLowerCase();
  return (type === "reply" || type === "mention") && /\bin\s+[^.]+$/.test(text);
}

function isPrivateMessageNotification(row: NotificationRecord) {
  const type = String(row.type ?? "")
    .trim()
    .toLowerCase();
  const entityType = String(row.entity_type ?? "")
    .trim()
    .toLowerCase();
  const isDirectMessageReply =
    type === "reply" &&
    /replied to your message/i.test(`${row.title} ${row.body ?? ""}`) &&
    !isRoomRecord(row);

  return (
    [
      "message",
      "private_message",
      "direct_message",
      "dm",
      "new_message",
    ].includes(type) ||
    ["private_message", "direct_message", "dm"].includes(entityType) ||
    isDirectMessageReply
  );
}

function storagePathFromValue(value: string) {
  const publicMarker = `/storage/v1/object/public/${PROFILE_BUCKET}/`;
  const signedMarker = `/storage/v1/object/sign/${PROFILE_BUCKET}/`;
  try {
    if (value.includes(publicMarker))
      return decodeURIComponent(value.split(publicMarker)[1] || "");
    if (value.includes(signedMarker))
      return decodeURIComponent(
        value.split(signedMarker)[1]?.split("?")[0] || "",
      );
  } catch {
    return value;
  }
  return value;
}

async function resolveAvatarUrl(value: string | null | undefined) {
  if (!value) return null;
  if (/^https?:\/\//i.test(value)) {
    if (value.includes(`/storage/v1/object/public/${PROFILE_BUCKET}/`))
      return value;
    if (!value.includes(`/storage/v1/object/`)) return value;
  }

  const path = storagePathFromValue(value);
  if (!path) return null;
  const key = `${PROFILE_BUCKET}:${path}`;
  const cached = signedAvatarCache.get(key);
  if (cached && cached.expiresAt > Date.now() + 60_000) return cached.url;

  const { data, error } = await supabase.storage
    .from(PROFILE_BUCKET)
    .createSignedUrl(path, SIGNED_URL_SECONDS);
  const url = error || !data?.signedUrl ? null : data.signedUrl;
  signedAvatarCache.set(key, {
    url,
    expiresAt: Date.now() + SIGNED_URL_SECONDS * 1000,
  });
  return url;
}

function mapNotification(
  row: NotificationRecord,
  profile?: ProfileRecord,
): NotificationItem {
  const parsed = actorAndMessage(row.title, row.type);
  const name = firstString(
    profile as Record<string, unknown> | undefined,
    ["display_name", "username"],
    parsed.name,
  );
  const roomActivity = isRoomRecord(row);
  const entityType =
    row.entity_type ||
    (roomActivity ? "room" : row.type === "follow" ? "profile" : null);
  const isCommentLike =
    row.type.toLowerCase() === "like" && /comment/i.test(row.title);
  const isPostLike = row.type.toLowerCase() === "like" && !isCommentLike;
  const postId =
    row.post_id ||
    (entityType === "post" || isPostLike ? row.reference_id : null);
  const commentId =
    row.comment_id ||
    (entityType === "comment" ||
    row.type.toLowerCase() === "comment" ||
    (row.type.toLowerCase() === "reply" && !roomActivity) ||
    isCommentLike
      ? row.reference_id
      : null);
  const roomId =
    row.room_id || (entityType === "room" ? row.reference_id : null);

  return {
    id: row.id,
    type: row.type.toLowerCase(),
    title: row.title,
    body: row.body || "",
    name,
    message: parsed.message,
    secondary: secondaryText(row.body, row.title, parsed.name),
    time: relativeTime(row.created_at),
    referenceId: row.reference_id,
    actorId: row.actor_id || null,
    entityType,
    postId,
    commentId,
    roomId,
    roomMessageId: row.room_message_id || null,
    avatarUrl: profile?.profile_photo_url ? null : null,
    initials: initialsFor(name),
    readAt: row.read_at,
    createdAt: row.created_at,
    isRoomActivity: roomActivity,
  };
}

function eventIcon(
  type: string,
): React.ComponentProps<typeof Ionicons>["name"] {
  if (type === "like") return "heart";
  if (type === "follow") return "person-add";
  if (type === "message") return "chatbubble-ellipses";
  if (type === "mention") return "at";
  if (type === "tag") return "pricetag";
  if (type === "reply" || type === "comment") return "chatbubble";
  return "notifications";
}

export default function NotificationsScreen() {
  const colorScheme = useColorScheme();
  const { width } = useWindowDimensions();
  const { session } = useAuth();
  const currentUserId = session?.userId ?? null;
  const colors: ThemeColors =
    colorScheme === "dark"
      ? themes.electricAzure.dark
      : themes.electricAzure.light;
  const isDark = colorScheme === "dark";
  const [activeTab, setActiveTab] = useState<NotificationTab>("All");
  const [records, setRecords] = useState<NotificationRecord[]>([]);
  const [profiles, setProfiles] = useState<Record<string, ProfileRecord>>({});
  const [avatarUrls, setAvatarUrls] = useState<Record<string, string | null>>(
    {},
  );
  const [followStates, setFollowStates] = useState<Record<string, FollowState>>(
    {},
  );
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [busyFollowId, setBusyFollowId] = useState<string | null>(null);
  const [markingAllRead, setMarkingAllRead] = useState(false);
  const horizontalPadding = Math.max(18, Math.min(28, width * 0.06));

  const loadNotifications = useCallback(
    async (silent = false) => {
      if (!currentUserId) {
        setRecords([]);
        setProfiles({});
        setAvatarUrls({});
        setLoading(false);
        setRefreshing(false);
        return;
      }

      if (!silent) setLoading(true);
      try {
        const extendedSelect =
          "id, user_id, type, title, body, reference_id, actor_id, entity_type, post_id, comment_id, room_id, room_message_id, read_at, created_at";
        let legacyRows: NotificationRecord[] = [];
        const extendedResult = await (supabase as any)
          .from("notifications")
          .select(extendedSelect)
          .eq("user_id", currentUserId)
          .order("created_at", { ascending: false })
          .limit(100);

        if (extendedResult.error) {
          const message = String(
            extendedResult.error.message || "",
          ).toLowerCase();
          const missingMetadataColumn = [
            "actor_id",
            "entity_type",
            "post_id",
            "comment_id",
            "room_id",
            "room_message_id",
          ].some((column) => message.includes(column));
          if (!missingMetadataColumn) throw extendedResult.error;

          const basicResult = await supabase
            .from("notifications")
            .select(
              "id, user_id, type, title, body, reference_id, read_at, created_at",
            )
            .eq("user_id", currentUserId)
            .order("created_at", { ascending: false })
            .limit(100);
          if (basicResult.error) throw basicResult.error;
          legacyRows = (basicResult.data ?? []) as NotificationRecord[];
        } else {
          legacyRows = (extendedResult.data ?? []) as NotificationRecord[];
        }

        // Direct-message activity belongs in Messages, not Notifications.
        // Filter historical rows too, so they do not affect the unread count.
        legacyRows = legacyRows.filter(
          (row) => !isPrivateMessageNotification(row),
        );

        // Post mentions and tags are generated in post_activity_notifications.
        // Room @mentions are stored in notifications with entity_type="room"
        // and room_id, so they are handled by the main notification query above.
        // Read post activity separately so older schemas cannot hide new events.
        let activityRows: any[] = [];
        const activityResult = await (supabase as any)
          .from("post_activity_notifications")
          .select(
            "id, recipient_id, actor_id, post_id, activity_type, read_at, created_at",
          )
          .eq("recipient_id", currentUserId)
          .order("created_at", { ascending: false })
          .limit(100);

        if (activityResult.error) {
          console.warn(
            "[1Go Notifications] Mention/tag activity unavailable; apply 1go-notification-activity-migration.sql:",
            activityResult.error.message,
          );
        } else {
          activityRows = activityResult.data ?? [];
        }

        const normalizedLegacyRows: NotificationRecord[] = legacyRows.map(
          (row) => ({
            ...row,
            sourceTable: "notifications",
            sourceRecordId: String(row.id),
          }),
        );

        const normalizedActivityRows: NotificationRecord[] = activityRows.map(
          (row) => {
            const isTag = row.activity_type === "post_tag";
            const id = String(row.id);
            return {
              id: `post-activity:${id}`,
              user_id: String(row.recipient_id),
              type: isTag ? "tag" : "mention",
              title: isTag
                ? "1Go member tagged you"
                : "1Go member mentioned you",
              body: null,
              reference_id: String(row.post_id),
              actor_id: String(row.actor_id),
              entity_type: "post",
              post_id: String(row.post_id),
              comment_id: null,
              room_id: null,
              read_at: row.read_at ?? null,
              created_at: String(row.created_at),
              sourceTable: "post_activity_notifications",
              sourceRecordId: id,
            };
          },
        );

        const mergedRows = [...normalizedLegacyRows, ...normalizedActivityRows]
          .sort(
            (a, b) =>
              new Date(b.created_at).getTime() -
              new Date(a.created_at).getTime(),
          )
          .slice(0, 100);

        setRecords(mergedRows);
        const actorIds = Array.from(
          new Set(
            mergedRows
              .map((row) => row.actor_id)
              .filter((id): id is string => Boolean(id)),
          ),
        );

        if (actorIds.length) {
          const { data: profileRows, error: profileError } = await (
            supabase as any
          )
            .from("profiles")
            .select("id, display_name, username, profile_photo_url")
            .in("id", actorIds);
          if (profileError) throw profileError;

          const profileMap: Record<string, ProfileRecord> = {};
          (profileRows ?? []).forEach((profile: ProfileRecord) => {
            profileMap[String(profile.id)] = profile;
          });
          setProfiles(profileMap);

          const avatarEntries = await Promise.all(
            Object.values(profileMap).map(
              async (profile) =>
                [
                  profile.id,
                  await resolveAvatarUrl(profile.profile_photo_url),
                ] as const,
            ),
          );
          setAvatarUrls(Object.fromEntries(avatarEntries));

          const { data: follows, error: followsError } = await supabase
            .from("user_follows")
            .select("followed_user_id")
            .eq("follower_id", currentUserId)
            .in("followed_user_id", actorIds);
          if (followsError) throw followsError;

          const nextFollowStates: Record<string, FollowState> = {};
          (follows ?? []).forEach((follow: { followed_user_id: string }) => {
            nextFollowStates[follow.followed_user_id] = "following";
          });
          setFollowStates((current) => ({ ...current, ...nextFollowStates }));
        } else {
          setProfiles({});
          setAvatarUrls({});
          setFollowStates({});
        }
      } catch (error) {
        console.error(
          "[1Go Notifications] Failed to load notifications:",
          error,
        );
        if (!silent) {
          Alert.alert(
            "Unable to load notifications",
            error instanceof Error
              ? error.message
              : "Please check your connection and try again.",
          );
        }
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [currentUserId],
  );

  useFocusEffect(
    useCallback(() => {
      let focused = true;
      void loadNotifications();

      const channel = currentUserId
        ? supabase
            .channel(`notifications-${currentUserId}`)
            .on(
              "postgres_changes",
              {
                event: "*",
                schema: "public",
                table: "notifications",
                filter: `user_id=eq.${currentUserId}`,
              },
              () => {
                if (focused) void loadNotifications(true);
              },
            )
            .on(
              "postgres_changes",
              {
                event: "*",
                schema: "public",
                table: "post_activity_notifications",
                filter: `recipient_id=eq.${currentUserId}`,
              },
              () => {
                if (focused) void loadNotifications(true);
              },
            )
            .subscribe((status) => {
              if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
                console.warn(
                  "[1Go Notifications] Realtime is unavailable; periodic refresh remains active.",
                );
              }
            })
        : null;

      const interval = setInterval(() => {
        if (focused && AppState.currentState === "active") {
          void loadNotifications(true);
        }
      }, POLL_INTERVAL_MS);

      return () => {
        focused = false;
        clearInterval(interval);
        if (channel) void supabase.removeChannel(channel);
      };
    }, [currentUserId, loadNotifications]),
  );

  const items = useMemo(
    () =>
      records.map((row) => {
        const item = mapNotification(
          row,
          row.actor_id ? profiles[row.actor_id] : undefined,
        );
        return {
          ...item,
          avatarUrl: item.actorId ? (avatarUrls[item.actorId] ?? null) : null,
        };
      }),
    [records, profiles, avatarUrls],
  );

  const unreadCount = useMemo(
    () => records.filter((row) => !row.read_at).length,
    [records],
  );

  const filteredNotifications = useMemo(() => {
    if (activeTab === "All") return items;
    if (activeTab === "Follows")
      return items.filter((item) => item.type === "follow");
    if (activeTab === "Tags")
      return items.filter((item) => item.type === "tag");
    if (activeTab === "Rooms")
      return items.filter((item) => item.isRoomActivity);
    // Room @mentions are room activity and are intentionally visible in both
    // the Mentions tab and the Rooms tab, matching their message-level @ badge.
    return items.filter(
      (item) =>
        item.type === "mention" ||
        (item.type === "reply" && !item.isRoomActivity),
    );
  }, [activeTab, items]);

  const markAsRead = useCallback(
    async (notificationId: string) => {
      const existing = records.find((row) => row.id === notificationId);
      if (!existing || existing.read_at || !currentUserId) return;
      const readAt = new Date().toISOString();
      setRecords((current) =>
        current.map((row) =>
          row.id === notificationId ? { ...row, read_at: readAt } : row,
        ),
      );

      const isPostActivity =
        existing.sourceTable === "post_activity_notifications";
      try {
        const updateResult = isPostActivity
          ? await (supabase as any).rpc(
              "mark_post_activity_notification_read",
              {
                p_notification_id:
                  existing.sourceRecordId ||
                  existing.id.replace("post-activity:", ""),
              },
            )
          : await supabase
              .from("notifications")
              .update({ read_at: readAt })
              .eq("id", existing.sourceRecordId || existing.id)
              .eq("user_id", currentUserId);

        const updateFailed =
          Boolean(updateResult.error) ||
          (isPostActivity && updateResult.data !== true);
        if (updateFailed) {
          setRecords((current) =>
            current.map((row) =>
              row.id === notificationId ? { ...row, read_at: null } : row,
            ),
          );
          console.warn(
            "[1Go Notifications] Could not mark notification as read:",
            updateResult.error ||
              "The notification was not updated for this account.",
          );
        }
      } catch (error) {
        console.warn("[1Go Notifications] Mark-read request failed:", error);
        // A failed response may still have reached the database. Reload instead
        // of assuming the optimistic state or restoring a potentially stale one.
        await loadNotifications(true);
      }
    },
    [currentUserId, loadNotifications, records],
  );

  const markAllAsRead = useCallback(async () => {
    if (!currentUserId || unreadCount === 0 || markingAllRead) return;
    setMarkingAllRead(true);
    const readAt = new Date().toISOString();
    const previous = records;
    setRecords((current) =>
      current.map((row) => (row.read_at ? row : { ...row, read_at: readAt })),
    );

    try {
      const [legacyResult, activityResult] = await Promise.all([
        supabase
          .from("notifications")
          .update({ read_at: readAt })
          .eq("user_id", currentUserId)
          .is("read_at", null),
        (supabase as any).rpc("mark_all_post_activity_notifications_read"),
      ]);

      const legacyError = legacyResult.error;
      const activityError = activityResult.error;
      if (legacyError || activityError) {
        // Keep the local read state aligned with whichever backing table did
        // succeed rather than rolling back rows that were already marked read.
        setRecords(
          previous.map((row) => {
            if (row.read_at) return row;
            const failed =
              row.sourceTable === "post_activity_notifications"
                ? activityError
                : legacyError;
            return failed ? row : { ...row, read_at: readAt };
          }),
        );
        Alert.alert(
          "Some notifications could not be updated",
          [legacyError?.message, activityError?.message]
            .filter(Boolean)
            .join("\n") || "Please try again.",
        );
      }
    } catch (error) {
      console.warn("[1Go Notifications] Mark-all-read request failed:", error);
      Alert.alert(
        "Could not update notifications",
        error instanceof Error ? error.message : "Please try again.",
      );
      await loadNotifications(true);
    } finally {
      setMarkingAllRead(false);
    }
  }, [currentUserId, loadNotifications, markingAllRead, records, unreadCount]);

  const handleFollowBack = useCallback(
    async (item: NotificationItem) => {
      if (!item.actorId || !currentUserId || busyFollowId) return;
      setBusyFollowId(item.id);
      try {
        const { data, error } = await (supabase as any).rpc(
          "request_profile_follow",
          {
            p_target_user_id: item.actorId,
          },
        );
        if (error) throw error;
        const status = String(data ?? "following");
        setFollowStates((current) => ({
          ...current,
          [item.actorId as string]:
            status === "requested" ? "requested" : "following",
        }));
      } catch (error) {
        Alert.alert(
          "Unable to follow",
          error instanceof Error ? error.message : "Please try again.",
        );
      } finally {
        setBusyFollowId(null);
      }
    },
    [busyFollowId, currentUserId],
  );

  const openNotification = useCallback(
    async (item: NotificationItem) => {
      // Direct messages are surfaced by the Messages screen, never here.
      if (
        [
          "message",
          "private_message",
          "direct_message",
          "dm",
          "new_message",
        ].includes(item.type)
      ) {
        return;
      }

      await markAsRead(item.id);

      if (item.entityType === "room" || item.roomId || item.isRoomActivity) {
        const roomId = item.roomId || item.referenceId;
        if (roomId) {
          router.push({
            pathname: "/(app)/room-chat/[id]",
            params: {
              id: roomId,
              ...(item.roomMessageId ? { messageId: item.roomMessageId } : {}),
            },
          } as any);
          return;
        }
      }

      if (item.type === "follow") {
        if (item.actorId) {
          router.push({
            pathname: "/(app)/profile/[id]",
            params: { id: item.actorId },
          } as any);
        }
        return;
      }

      if (
        item.type === "like" ||
        item.type === "comment" ||
        item.type === "reply" ||
        item.type === "mention" ||
        item.type === "tag"
      ) {
        let postId = item.postId;
        let commentId = item.commentId;
        if (
          !postId &&
          (item.entityType === "comment" ||
            item.type === "comment" ||
            item.type === "reply" ||
            (item.type === "like" && /comment/i.test(item.title)))
        ) {
          commentId = commentId || item.referenceId;
          if (commentId) {
            const { data, error } = await supabase
              .from("comments")
              .select("post_id")
              .eq("id", commentId)
              .maybeSingle();
            if (!error && data?.post_id) postId = String(data.post_id);
          }
        }
        if (!postId && item.entityType === "post") postId = item.referenceId;
        if (postId) {
          let isOwnPost = false;
          if (currentUserId) {
            const { data: postOwner, error: postOwnerError } = await supabase
              .from("posts")
              .select("id, author_user_id")
              .eq("id", postId)
              .maybeSingle();

            if (!postOwnerError && postOwner?.author_user_id) {
              isOwnPost = String(postOwner.author_user_id) === currentUserId;
            }
          }

          if (isOwnPost) {
            router.push({
              pathname: "/(app)/(tabs)/profile",
              params: {
                tab: "Posts",
                post: postId,
                ...(commentId ? { commentId } : {}),
              },
            } as any);
          } else {
            router.push({
              pathname: "/(app)/(tabs)/for-you",
              params: { postId, ...(commentId ? { commentId } : {}) },
            } as any);
          }
        }
      }
    },
    [currentUserId, markAsRead],
  );

  return (
    <SafeAreaView
      edges={["top", "bottom"]}
      style={[styles.safeArea, { backgroundColor: colors.background }]}
    >
      <View style={styles.flex}>
        <ScrollView
          style={styles.flex}
          showsVerticalScrollIndicator={false}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => {
                setRefreshing(true);
                void loadNotifications(true);
              }}
              tintColor={colors.primary}
              colors={[colors.primary]}
            />
          }
          contentContainerStyle={[styles.scrollContent, { paddingBottom: 28 }]}
        >
          <View
            style={[styles.header, { paddingHorizontal: horizontalPadding }]}
          >
            <TouchableOpacity
              accessibilityRole="button"
              accessibilityLabel="Go back"
              activeOpacity={0.75}
              onPress={() => router.back()}
              style={[
                styles.headerBackButton,
                { backgroundColor: colors.surface, borderColor: colors.border },
              ]}
            >
              <Ionicons
                name="chevron-back"
                size={22}
                color={colors.textPrimary}
              />
            </TouchableOpacity>

            <View style={styles.headerTextWrap}>
              <Text style={[styles.headerTitle, { color: colors.textPrimary }]}>
                Notifications
              </Text>
            </View>
            {unreadCount > 0 ? (
              <TouchableOpacity
                accessibilityRole="button"
                accessibilityLabel="Mark all notifications as read"
                activeOpacity={0.75}
                disabled={markingAllRead}
                onPress={() => void markAllAsRead()}
                style={styles.markAllButton}
              >
                {markingAllRead ? (
                  <ActivityIndicator size="small" color={colors.primary} />
                ) : (
                  <Text style={[styles.markAllText, { color: colors.primary }]}>
                    Mark all read
                  </Text>
                )}
              </TouchableOpacity>
            ) : null}
          </View>

          <View
            style={[
              styles.tabsContainer,
              {
                paddingHorizontal: horizontalPadding,
                borderBottomColor: colors.divider,
              },
            ]}
          >
            {(
              [
                "All",
                "Mentions",
                "Tags",
                "Follows",
                "Rooms",
              ] as NotificationTab[]
            ).map((tab) => {
              const active = activeTab === tab;
              return (
                <TouchableOpacity
                  key={tab}
                  activeOpacity={0.8}
                  onPress={() => setActiveTab(tab)}
                  style={styles.tab}
                >
                  <View
                    style={[
                      styles.tabInner,
                      {
                        backgroundColor: active
                          ? colors.primary
                          : "transparent",
                        borderRadius: 999,
                      },
                    ]}
                  >
                    <Text
                      numberOfLines={1}
                      adjustsFontSizeToFit
                      minimumFontScale={0.82}
                      style={[
                        styles.tabText,
                        { color: active ? "#FFFFFF" : colors.textSecondary },
                      ]}
                    >
                      {tab}
                    </Text>
                  </View>
                </TouchableOpacity>
              );
            })}
          </View>

          <View style={styles.notificationList}>
            {loading && records.length === 0 ? (
              <View style={styles.loadingState}>
                <ActivityIndicator size="large" color={colors.primary} />
                <Text
                  style={[styles.loadingText, { color: colors.textSecondary }]}
                >
                  Loading notifications…
                </Text>
              </View>
            ) : (
              filteredNotifications.map((notification) => (
                <NotificationRow
                  key={notification.id}
                  item={notification}
                  colors={colors}
                  isDark={isDark}
                  followState={
                    notification.actorId
                      ? followStates[notification.actorId]
                      : undefined
                  }
                  followBusy={busyFollowId === notification.id}
                  onPress={() => void openNotification(notification)}
                  onFollowPress={() => void handleFollowBack(notification)}
                />
              ))
            )}

            {!loading && filteredNotifications.length === 0 ? (
              <View style={styles.emptyState}>
                <View
                  style={[
                    styles.emptyIconWrap,
                    { backgroundColor: colors.disabledBackground },
                  ]}
                >
                  <Ionicons
                    name="notifications-outline"
                    size={28}
                    color={colors.textSecondary}
                  />
                </View>
                <Text
                  style={[styles.emptyTitle, { color: colors.textPrimary }]}
                >
                  No notifications yet
                </Text>
                <Text
                  style={[styles.emptyText, { color: colors.textSecondary }]}
                >
                  New activity will appear here.
                </Text>
              </View>
            ) : null}
          </View>
        </ScrollView>
      </View>
    </SafeAreaView>
  );
}

function NotificationRow({
  item,
  colors,
  isDark,
  followState,
  followBusy,
  onPress,
  onFollowPress,
}: {
  item: NotificationItem;
  colors: ThemeColors;
  isDark: boolean;
  followState?: FollowState;
  followBusy: boolean;
  onPress: () => void;
  onFollowPress: () => void;
}) {
  const unread = !item.readAt;
  const canFollowBack = item.type === "follow" && Boolean(item.actorId);
  const followLabel =
    followState === "following"
      ? "Following"
      : followState === "requested"
        ? "Requested"
        : "Follow back";

  return (
    <View
      style={[
        styles.notificationRow,
        {
          borderBottomColor: colors.divider,
          backgroundColor: unread
            ? isDark
              ? "#121D32"
              : "#F5F8FF"
            : colors.background,
        },
      ]}
    >
      <TouchableOpacity
        activeOpacity={0.8}
        onPress={onPress}
        style={styles.notificationMain}
      >
        <View style={styles.avatarWrap}>
          {item.avatarUrl ? (
            <Image
              source={{ uri: item.avatarUrl }}
              style={styles.notificationAvatar}
            />
          ) : (
            <View
              style={[
                styles.notificationAvatar,
                styles.avatarFallback,
                {
                  backgroundColor: isDark ? "#24324B" : "#E9EFFB",
                  borderColor: colors.border,
                },
              ]}
            >
              <Ionicons
                name="person-outline"
                size={22}
                color={colors.primary}
              />
            </View>
          )}
          <View
            style={[
              styles.eventBadge,
              {
                backgroundColor: colors.surface,
                borderColor: colors.background,
              },
            ]}
          >
            <Ionicons
              name={eventIcon(item.type)}
              size={12}
              color={item.type === "like" ? "#E11D48" : colors.primary}
            />
          </View>
        </View>

        <View style={styles.notificationContent}>
          <Text
            style={[styles.notificationText, { color: colors.textPrimary }]}
            numberOfLines={2}
          >
            <Text style={styles.notificationName}>{item.name}</Text>{" "}
            {item.message}
          </Text>
          {item.secondary ? (
            <Text
              numberOfLines={2}
              style={[
                styles.notificationSecondary,
                { color: colors.textSecondary },
              ]}
            >
              {item.secondary}
            </Text>
          ) : null}
          <Text
            style={[styles.notificationTime, { color: colors.textSecondary }]}
          >
            {item.time}
          </Text>
        </View>
        {unread ? (
          <View
            style={[styles.unreadDot, { backgroundColor: colors.primary }]}
          />
        ) : null}
      </TouchableOpacity>

      {canFollowBack ? (
        <TouchableOpacity
          activeOpacity={0.85}
          disabled={
            followBusy ||
            followState === "following" ||
            followState === "requested"
          }
          onPress={onFollowPress}
          style={[
            styles.notificationAction,
            {
              backgroundColor: followState
                ? colors.disabledBackground
                : colors.primary,
              borderColor: followState ? colors.border : colors.primary,
            },
          ]}
        >
          {followBusy ? (
            <ActivityIndicator
              size="small"
              color={followState ? colors.textPrimary : "#FFFFFF"}
            />
          ) : (
            <Text
              style={[
                styles.notificationActionText,
                { color: followState ? colors.textPrimary : "#FFFFFF" },
              ]}
            >
              {followLabel}
            </Text>
          )}
        </TouchableOpacity>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1 },
  flex: { flex: 1 },
  scrollContent: { paddingBottom: 24 },
  header: {
    paddingTop: 10,
    paddingBottom: 12,
    flexDirection: "row",
    alignItems: "center",
    minHeight: 62,
  },
  headerBackButton: {
    width: 42,
    height: 42,
    borderRadius: 14,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
    marginRight: 12,
  },
  headerTextWrap: { flex: 1, minWidth: 0 },
  headerTitle: {
    fontSize: 25,
    lineHeight: 31,
    fontWeight: "900",
    letterSpacing: -0.45,
  },
  markAllButton: { minHeight: 36, justifyContent: "center", paddingLeft: 10 },
  markAllText: { fontSize: 12.5, lineHeight: 17, fontWeight: "800" },
  tabsContainer: { height: 59, flexDirection: "row", borderBottomWidth: 1 },
  tab: {
    flex: 1,
    minWidth: 0,
    alignItems: "center",
    justifyContent: "center",
  },
  tabInner: {
    width: "100%",
    minWidth: 0,
    height: 36,
    paddingHorizontal: 4,
    borderRadius: 999,
    overflow: "hidden",
    alignItems: "center",
    justifyContent: "center",
  },
  tabText: {
    flexShrink: 1,
    textAlign: "center",
    fontSize: 12,
    lineHeight: 16,
    fontWeight: "800",
    letterSpacing: -0.1,
  },
  notificationList: { width: "100%" },
  notificationRow: {
    minHeight: 86,
    paddingHorizontal: 18,
    paddingVertical: 13,
    borderBottomWidth: StyleSheet.hairlineWidth,
    flexDirection: "row",
    alignItems: "center",
  },
  notificationMain: {
    flex: 1,
    minWidth: 0,
    flexDirection: "row",
    alignItems: "center",
  },
  avatarWrap: { width: 50, height: 50, flexShrink: 0, position: "relative" },
  notificationAvatar: { width: 50, height: 50, borderRadius: 25 },
  avatarFallback: {
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  avatarInitials: { fontSize: 15, lineHeight: 19, fontWeight: "900" },
  eventBadge: {
    position: "absolute",
    right: -3,
    bottom: -2,
    width: 21,
    height: 21,
    borderRadius: 11,
    borderWidth: 2,
    alignItems: "center",
    justifyContent: "center",
  },
  notificationContent: {
    flex: 1,
    minWidth: 0,
    marginLeft: 12,
    paddingRight: 7,
  },
  notificationText: { fontSize: 14, lineHeight: 19, fontWeight: "500" },
  notificationName: { fontWeight: "900" },
  notificationSecondary: {
    marginTop: 3,
    fontSize: 12.5,
    lineHeight: 17,
    fontWeight: "500",
  },
  notificationTime: {
    marginTop: 4,
    fontSize: 11.5,
    lineHeight: 15,
    fontWeight: "600",
  },
  unreadDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
    marginRight: 1,
    marginLeft: 2,
  },
  notificationAction: {
    minWidth: 88,
    height: 35,
    borderRadius: 18,
    borderWidth: 1,
    paddingHorizontal: 11,
    alignItems: "center",
    justifyContent: "center",
    marginLeft: 7,
  },
  notificationActionText: { fontSize: 11.5, lineHeight: 15, fontWeight: "800" },
  loadingState: {
    minHeight: 280,
    alignItems: "center",
    justifyContent: "center",
  },
  loadingText: { marginTop: 10, fontSize: 13, fontWeight: "600" },
  emptyState: {
    minHeight: 300,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 30,
  },
  emptyIconWrap: {
    width: 58,
    height: 58,
    borderRadius: 29,
    alignItems: "center",
    justifyContent: "center",
  },
  emptyTitle: {
    marginTop: 14,
    fontSize: 17,
    lineHeight: 22,
    fontWeight: "800",
  },
  emptyText: {
    marginTop: 5,
    fontSize: 13,
    lineHeight: 18,
    fontWeight: "500",
    textAlign: "center",
  },
});

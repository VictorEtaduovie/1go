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
  Image,
  Keyboard,
  KeyboardAvoidingView,
  Linking,
  Modal,
  Pressable,
  Platform,
  RefreshControl,
  ScrollView,
  Share,
  StyleSheet,
  TextInput,
  Text,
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
import * as Clipboard from "expo-clipboard";
import * as ExpoLinking from "expo-linking";
import {
  router,
  useFocusEffect,
  useLocalSearchParams,
  useNavigation,
} from "expo-router";
import { useVideoPlayer, VideoView } from "expo-video";

import { themes, type ThemeColors } from "@/theme/colors";
import { useAuth } from "@/features/auth/AuthProvider";
import { supabase } from "@/lib/supabase";

type ProfileRecord = Record<string, any>;

type PostItem = {
  id: string;
  body: string;
  roomId: string | null;
  roomIsMember: boolean;
  roomStatus: RoomItem["status"] | null;
  topicId: string | null;
  visibility: string;
  createdAt: string;
  mediaUrl: string | null;
  mediaPath: string | null;
  mediaType: string | null;
  likes: number;
  comments: number;
  shares: number;
  likedByMe: boolean;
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
};

type CommentItem = {
  id: string;
  postId: string;
  authorId: string;
  body: string;
  createdAt: string;
  authorName: string;
  authorUsername: string | null;
  avatarUrl: string | null;
  parentCommentId: string | null;
  likes: number;
  likedByMe: boolean;
};

type CommentNode = CommentItem & {
  children: CommentNode[];
};

type ShareDestinationMode = "menu" | "room" | "message";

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
const FALLBACK_AVATAR = require("@/assets/images/icon.png");

const signedUrlCache = new Map<
  string,
  { url: string | null; expiresAt: number }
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
  const minute = 60_000;
  const hour = 60 * minute;
  const day = 24 * hour;

  if (diff < minute) return "now";
  if (diff < hour) return `${Math.floor(diff / minute)}m`;
  if (diff < day) return `${Math.floor(diff / hour)}h`;

  const date = new Date(timestamp);
  const sameYear = date.getFullYear() === new Date().getFullYear();

  return date.toLocaleDateString([], {
    day: "numeric",
    month: "short",
    ...(sameYear ? {} : { year: "numeric" }),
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

function profileAvatarValue(profile: ProfileRecord | null | undefined) {
  return firstString(profile, [
    "profile_photo_url",
    "avatar_url",
    "photo_url",
    "profile_image_url",
  ]);
}

function getRoomImageValue(room: ProfileRecord | null | undefined) {
  return firstString(room, ["image_url"]);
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

export default function OtherUserProfileScreen() {
  const colorScheme = useColorScheme();
  const { width } = useWindowDimensions();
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
  const [commentText, setCommentText] = useState("");
  const [commentLoading, setCommentLoading] = useState(false);
  const [commentSubmitting, setCommentSubmitting] = useState(false);
  const [postComments, setPostComments] = useState<CommentItem[]>([]);
  const [replyTarget, setReplyTarget] = useState<CommentItem | null>(null);
  const [editingCommentId, setEditingCommentId] = useState<string | null>(null);
  const [commentKeyboardVisible, setCommentKeyboardVisible] = useState(false);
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

  const navigation = useNavigation();

  const handleBack = useCallback(() => {
    // Pop this screen from its own stack first. A root-level router.back()
    // can target a stale nested tab route and leave the app on a blank screen.
    const currentState = navigation.getState?.();
    if (currentState?.type === "stack" && currentState.index > 0) {
      navigation.goBack();
      return;
    }

    // If this screen is the first item in its local stack, look for the nearest
    // parent stack that still has a previous screen and pop that stack once.
    let parent = navigation.getParent?.();
    while (parent) {
      const parentState = parent.getState?.();
      if (parentState?.type === "stack" && parentState.index > 0) {
        parent.goBack();
        return;
      }
      parent = parent.getParent?.();
    }

    // There is no previous stack entry (for example, the profile was opened
    // directly). Use a real tab route rather than leaving a blank stack view.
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

      if (showRefresh) setRefreshing(true);
      else setLoading(true);

      try {
        let profileResult = await supabase
          .from("profiles")
          .select("*")
          .eq("id", targetParam)
          .maybeSingle();

        if (!profileResult.data && !profileResult.error) {
          profileResult = await supabase
            .from("profiles")
            .select("*")
            .eq("username", targetParam.replace(/^@+/, ""))
            .maybeSingle();
        }

        if (profileResult.error) throw profileResult.error;

        const targetProfile = profileResult.data as ProfileRecord | null;

        if (!targetProfile?.id) {
          setProfile(null);
          setProfileId(null);
          setLoading(false);
          setRefreshing(false);
          return;
        }

        const targetId = String(targetProfile.id);

        if (targetId === currentUserId) {
          router.replace("/(app)/(tabs)/profile");
          return;
        }

        setProfile(targetProfile);
        setProfileId(targetId);

        const rawAvatar = profileAvatarValue(targetProfile);
        const rawCover = firstString(targetProfile, [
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
          blockStateResult,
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
            )
            .eq("author_user_id", targetId)
            .eq("visibility", "public")
            .order("created_at", { ascending: false })
            .limit(50),

          supabase
            .from("room_members")
            .select("room_id, status")
            .eq("user_id", targetId),

          supabase.from("user_interests").select("*").eq("user_id", targetId),

          supabase
            .from("organizations")
            .select("*")
            .eq("owner_id", targetId)
            .eq("status", "active")
            .order("created_at", { ascending: false }),

          supabase
            .from("user_blocks")
            .select("id")
            .eq("blocker_id", currentUserId)
            .eq("blocked_id", targetId)
            .maybeSingle(),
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
        if (
          blockStateResult.error &&
          blockStateResult.error.code !== "PGRST116"
        ) {
          throw blockStateResult.error;
        }

        setFollowers(followerCountResult.count ?? 0);
        setFollowing(followingCountResult.count ?? 0);
        setPostCount(postsResult.count ?? postsResult.data?.length ?? 0);
        setIsFollowing(Boolean(followStateResult.data));
        setBlockedByMe(Boolean(blockStateResult.data));

        const interestValues = (interestsResult.data ?? [])
          .map((item: ProfileRecord) => interestName(item))
          .filter(Boolean);

        setInterests([...new Set(interestValues)]);

        const postRows = postsResult.data ?? [];
        const postIds = postRows.map((item: any) => String(item.id));
        const postRoomIds = [
          ...new Set(
            postRows
              .map((item: any) => (item.room_id ? String(item.room_id) : ""))
              .filter(Boolean),
          ),
        ];
        const postRoomStatusById = new Map<string, RoomItem["status"]>();
        const viewerMemberRoomIds = new Set<string>();

        let reactionRows: any[] = [];
        let commentRows: any[] = [];
        let mediaRows: any[] = [];
        let shareRows: any[] = [];

        if (postIds.length) {
          const [
            reactionResult,
            commentResult,
            mediaResult,
            shareResult,
            postRoomsResult,
            postRoomMembershipResult,
          ] = await Promise.all([
            supabase
              .from("post_reactions")
              .select("post_id, user_id, reaction_type")
              .in("post_id", postIds),
            supabase.from("comments").select("post_id").in("post_id", postIds),
            supabase
              .from("post_media")
              .select("post_id, media_url, media_type, sort_order")
              .in("post_id", postIds)
              .order("sort_order", { ascending: true }),
            supabase
              .from("post_shares")
              .select("post_id")
              .in("post_id", postIds),
            postRoomIds.length
              ? supabase
                  .from("rooms")
                  .select("id, start_time, expires_at")
                  .in("id", postRoomIds)
              : Promise.resolve({ data: [], error: null }),
            postRoomIds.length
              ? supabase
                  .from("room_members")
                  .select("room_id, status")
                  .eq("user_id", currentUserId)
                  .in("room_id", postRoomIds)
              : Promise.resolve({ data: [], error: null }),
          ]);

          if (postRoomsResult.error) {
            console.error(
              "[1Go Other Profile] Post room status load failed:",
              postRoomsResult.error,
            );
          } else {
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

          if (reactionResult.error)
            console.error(
              "[1Go Other Profile] Reactions load failed:",
              reactionResult.error,
            );
          else reactionRows = reactionResult.data ?? [];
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
        }

        const mediaByPost = new Map<string, any>();
        for (const media of mediaRows) {
          const postId = String(media.post_id);
          if (!mediaByPost.has(postId)) mediaByPost.set(postId, media);
        }

        const postItems: PostItem[] = await Promise.all(
          postRows.map(async (post: any) => {
            const postMedia = mediaByPost.get(String(post.id));
            const mediaUrl = postMedia?.media_url
              ? await resolvePrivateUrl(
                  PROFILE_BUCKET,
                  String(postMedia.media_url),
                )
              : null;

            const likes = reactionRows.filter(
              (reaction) =>
                reaction.post_id === post.id &&
                String(reaction.reaction_type || "like") === "like",
            );

            return {
              id: String(post.id),
              body: safeText(post.body),
              roomId: post.room_id ? String(post.room_id) : null,
              roomIsMember: post.room_id
                ? viewerMemberRoomIds.has(String(post.room_id))
                : false,
              roomStatus: post.room_id
                ? (postRoomStatusById.get(String(post.room_id)) ?? null)
                : null,
              topicId: post.topic_id ? String(post.topic_id) : null,
              visibility: String(post.visibility || "public"),
              createdAt: String(post.created_at),
              mediaUrl,
              mediaPath: postMedia?.media_url
                ? String(postMedia.media_url)
                : null,
              mediaType: postMedia?.media_type
                ? String(postMedia.media_type)
                : null,
              likes: likes.length,
              comments: commentRows.filter(
                (comment) => comment.post_id === post.id,
              ).length,
              shares: shareRows.filter((share) => share.post_id === post.id)
                .length,
              likedByMe: likes.some((like) => like.user_id === currentUserId),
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

        const targetRoomIds = (roomMembershipResult.data ?? [])
          .map((item: any) => item.room_id)
          .filter(
            (value: unknown): value is string => typeof value === "string",
          );

        if (targetRoomIds.length) {
          const [roomResult, viewerMembershipResult] = await Promise.all([
            supabase
              .from("rooms")
              .select(
                "id, name, description, image_url, status, visibility, room_type, current_participants, start_time, expires_at, updated_at, created_at",
              )
              .in("id", targetRoomIds)
              .order("updated_at", { ascending: false }),
            supabase
              .from("room_members")
              .select("room_id, status")
              .eq("user_id", currentUserId)
              .in("room_id", targetRoomIds),
          ]);

          if (roomResult.error) throw roomResult.error;
          if (viewerMembershipResult.error) throw viewerMembershipResult.error;

          const viewerMemberRoomIds = new Set(
            (viewerMembershipResult.data ?? [])
              .filter(
                (membership: any) =>
                  String(membership.status ?? "active") === "active",
              )
              .map((membership: any) => String(membership.room_id)),
          );

          const roomRows = (roomResult.data ?? []) as ProfileRecord[];
          const eligibleRoomIds = roomRows
            .filter(isEligibleForDiscoverLive)
            .map((room) => String(room.id ?? ""))
            .filter(Boolean);

          // Keep the other profile's existing joined-room list and ordering.
          // Only enrich its participant counts and strict Live Now status using
          // the same RPCs and eligibility rules as Discover.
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
                // Room images must come from the room record / room-media bucket only.
                imageUrl: await resolveRoomImage(
                  firstString(room, ["image_url"]) || null,
                ),
                people: participantCount,
                status: discoverRoomStatus(room, strictLiveRoomIds),
                isMember: viewerMemberRoomIds.has(roomId),
              } satisfies RoomItem;
            }),
          );

          setRooms(roomItems);
        } else {
          setRooms([]);
        }
      } catch (error) {
        console.error("[1Go Other Profile] Failed to load:", error);
        showInAppDialog(
          "Unable to load profile",
          error instanceof Error
            ? error.message
            : "We couldn't load this profile right now.",
        );
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [currentUserId, targetParam, showInAppDialog],
  );

  useEffect(() => {
    void loadProfile();
  }, [loadProfile]);

  const loadPeople = useCallback(
    async (kind: "followers" | "following") => {
      if (!profileId) return;

      setPeopleLoading(true);

      try {
        const column =
          kind === "followers" ? "followed_user_id" : "follower_id";

        const idColumn =
          kind === "followers" ? "follower_id" : "followed_user_id";

        const { data: followRows, error: followError } = await supabase
          .from("user_follows")
          .select("follower_id, followed_user_id, created_at")
          .eq(column, profileId)
          .order("created_at", { ascending: false });

        if (followError) throw followError;

        const ids = (followRows ?? [])
          .map((row: any) => row[idColumn])
          .filter(
            (value: unknown): value is string => typeof value === "string",
          );

        if (!ids.length) {
          setPeople([]);
          return;
        }

        const { data: profiles, error: profilesError } = await supabase
          .from("profiles")
          .select("id, display_name, username, profile_photo_url")
          .in("id", ids);

        if (profilesError) throw profilesError;

        const byId = new Map(
          (profiles ?? []).map((row: any) => [String(row.id), row]),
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
    if (!currentUserId || !profileId) return;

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

  const handleMessage = async () => {
    if (!profileId || !currentUserId || messageLoading) return;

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
    async (post: PostItem) => {
      if (!currentUserId) return;
      try {
        if (post.likedByMe) {
          const { error } = await supabase
            .from("post_reactions")
            .delete()
            .eq("post_id", post.id)
            .eq("user_id", currentUserId)
            .eq("reaction_type", "like");
          if (error) throw error;
          updatePost(post.id, (current) => ({
            ...current,
            likedByMe: false,
            likes: Math.max(0, current.likes - 1),
          }));
        } else {
          const { data: existing, error: existingError } = await supabase
            .from("post_reactions")
            .select("post_id, user_id, reaction_type")
            .eq("post_id", post.id)
            .eq("user_id", currentUserId)
            .eq("reaction_type", "like")
            .limit(1);
          if (existingError) throw existingError;
          if (!existing?.length) {
            const { error } = await supabase.from("post_reactions").insert({
              post_id: post.id,
              user_id: currentUserId,
              reaction_type: "like",
            });
            if (error) throw error;
            updatePost(post.id, (current) => ({
              ...current,
              likedByMe: true,
              likes: current.likes + 1,
            }));
          }
        }
      } catch (error) {
        console.error("[1Go Other Profile] Like toggle failed:", error);
        showInAppDialog(
          "Could not update like",
          error instanceof Error ? error.message : "Please try again.",
        );
      }
    },
    [currentUserId, updatePost, showInAppDialog],
  );

  const loadPostComments = useCallback(
    async (postId: string) => {
      if (!currentUserId) return;
      setCommentLoading(true);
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
          const { data, error } = await supabase
            .from("comment_reactions")
            .select("comment_id, user_id, reaction_type")
            .in("comment_id", commentIds);
          // Comment content must remain usable even if the optional reaction table/policy is unavailable.
          if (!error) reactionRows = data ?? [];
          else
            console.warn(
              "[1Go Other Profile] Comment reactions unavailable:",
              error.message,
            );
        }

        const commentLikeCounts = new Map<string, number>();
        const commentLikedByMe = new Set<string>();
        reactionRows.forEach((reaction: any) => {
          if (String(reaction.reaction_type || "like") !== "like") return;
          const id = String(reaction.comment_id);
          commentLikeCounts.set(id, (commentLikeCounts.get(id) ?? 0) + 1);
          if (String(reaction.user_id) === currentUserId)
            commentLikedByMe.add(id);
        });

        const authorIds = [
          ...new Set(
            rows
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
          rows.map(async (row: any) => {
            const author = authorMap.get(String(row.author_id));
            return {
              id: String(row.id),
              postId: String(row.post_id),
              authorId: String(row.author_id),
              body: String(row.body ?? ""),
              createdAt: String(row.created_at ?? ""),
              authorName: firstString(
                author,
                ["display_name", "username"],
                "1Go User",
              ),
              authorUsername:
                firstString(author, ["username"]).replace(/^@+/, "") || null,
              avatarUrl: await resolvePrivateUrl(
                PROFILE_BUCKET,
                author ? profileAvatarValue(author) || null : null,
              ),
              parentCommentId: row.parent_comment_id
                ? String(row.parent_comment_id)
                : null,
              likes: commentLikeCounts.get(String(row.id)) ?? 0,
              likedByMe: commentLikedByMe.has(String(row.id)),
            } satisfies CommentItem;
          }),
        );
        setPostComments(prepared);
      } catch (error) {
        console.error("[1Go Other Profile] Comments load failed:", error);
        showInAppDialog(
          "Could not load comments",
          error instanceof Error ? error.message : "Please try again.",
        );
      } finally {
        setCommentLoading(false);
      }
    },
    [currentUserId, showInAppDialog],
  );

  const openComments = useCallback(
    (postId: string) => {
      setCommentModalPostId(postId);
      setCommentText("");
      setReplyTarget(null);
      setEditingCommentId(null);
      setPostComments([]);
      void loadPostComments(postId);
    },
    [loadPostComments],
  );

  const closeComments = useCallback(() => {
    Keyboard.dismiss();
    setCommentModalPostId(null);
    setCommentText("");
    setReplyTarget(null);
    setEditingCommentId(null);
    setCommentKeyboardVisible(false);
  }, []);

  const submitComment = useCallback(async () => {
    if (!currentUserId || !commentModalPostId) return;
    const body = commentText.trim();
    if (!body || commentSubmitting) return;
    setCommentSubmitting(true);
    try {
      if (editingCommentId) {
        const { error } = await supabase
          .from("comments")
          .update({ body, updated_at: new Date().toISOString() })
          .eq("id", editingCommentId)
          .eq("author_id", currentUserId);
        if (error) throw error;
        setEditingCommentId(null);
        setCommentText("");
        await loadPostComments(commentModalPostId);
        return;
      }

      const insertPayload: Record<string, string> = {
        post_id: commentModalPostId,
        author_id: currentUserId,
        body,
      };
      if (replyTarget?.id) insertPayload.parent_comment_id = replyTarget.id;

      const { error } = await supabase.from("comments").insert(insertPayload);
      if (error) throw error;

      setCommentText("");
      setReplyTarget(null);
      updatePost(commentModalPostId, (current) => ({
        ...current,
        comments: current.comments + 1,
      }));
      await loadPostComments(commentModalPostId);
    } catch (error) {
      console.error("[1Go Other Profile] Comment save failed:", error);
      showInAppDialog(
        "Could not save comment",
        error instanceof Error ? error.message : "Please try again.",
      );
    } finally {
      setCommentSubmitting(false);
    }
  }, [
    commentModalPostId,
    commentSubmitting,
    commentText,
    currentUserId,
    editingCommentId,
    loadPostComments,
    replyTarget,
    updatePost,
    ,
    showInAppDialog,
  ]);

  const toggleCommentLike = useCallback(
    async (comment: CommentItem) => {
      if (!currentUserId) return;
      try {
        if (comment.likedByMe) {
          const { error } = await supabase
            .from("comment_reactions")
            .delete()
            .eq("comment_id", comment.id)
            .eq("user_id", currentUserId);
          if (error) throw error;
          setPostComments((items) =>
            items.map((item) =>
              item.id === comment.id
                ? {
                    ...item,
                    likedByMe: false,
                    likes: Math.max(0, item.likes - 1),
                  }
                : item,
            ),
          );
        } else {
          const { error } = await supabase.from("comment_reactions").insert({
            comment_id: comment.id,
            user_id: currentUserId,
            reaction_type: "like",
          });
          if (error) throw error;
          setPostComments((items) =>
            items.map((item) =>
              item.id === comment.id
                ? { ...item, likedByMe: true, likes: item.likes + 1 }
                : item,
            ),
          );
        }
      } catch (error) {
        console.error("[1Go Other Profile] Comment reaction failed:", error);
        showInAppDialog(
          "Comment reaction unavailable",
          "Comment likes are not available until the comment reaction table is enabled in your database.",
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

  const reportPost = useCallback((post: PostItem) => {
    setProfileActionSheet({ kind: "report-post", post });
  }, []);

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
            reported_user_id: profileId,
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

  const extensionForMedia = useCallback((post: PostItem) => {
    const source = post.mediaPath || "";
    const fromPath = source.split("?")[0].split("/").pop() || "";
    const pathExtension = fromPath.includes(".")
      ? fromPath.split(".").pop()?.toLowerCase() || "bin"
      : "";
    if (pathExtension) return pathExtension;
    if (post.mediaType?.toLowerCase().includes("video")) return "mp4";
    if (post.mediaType?.toLowerCase().includes("png")) return "png";
    return "jpg";
  }, []);

  const copyPostMedia = useCallback(
    async (
      post: PostItem,
      destinationBucket: string,
      destinationPath: string,
    ) => {
      if (!post.mediaPath) return null;
      let arrayBuffer: ArrayBuffer;

      if (post.mediaUrl && /^https?:\/\//i.test(post.mediaUrl)) {
        const response = await fetch(post.mediaUrl);
        if (!response.ok)
          throw new Error("The post media could not be downloaded.");
        arrayBuffer = await response.arrayBuffer();
      } else if (/^https?:\/\//i.test(post.mediaPath)) {
        const response = await fetch(post.mediaPath);
        if (!response.ok)
          throw new Error("The post media could not be downloaded.");
        arrayBuffer = await response.arrayBuffer();
      } else {
        const { data, error } = await supabase.storage
          .from(PROFILE_BUCKET)
          .download(storagePathFromValue(post.mediaPath, PROFILE_BUCKET));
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

  const shareAsPost = useCallback(
    async (post: PostItem) => {
      if (!currentUserId || shareSubmitting) return;
      setShareSubmitting(true);
      try {
        const { data: insertedPost, error: postError } = await supabase
          .from("posts")
          .insert({
            author_user_id: currentUserId,
            room_id: post.roomId,
            topic_id: post.topicId,
            body: post.body,
            visibility: post.visibility || "public",
          })
          .select("id, created_at")
          .single();
        if (postError) throw postError;
        if (!insertedPost) throw new Error("The new post was not created.");

        if (post.mediaPath) {
          const sharedMediaPath = await copyPostMedia(
            post,
            PROFILE_BUCKET,
            `posts/${currentUserId}/shared-${Date.now()}-${Math.random()
              .toString(36)
              .slice(2, 8)}.${extensionForMedia(post)}`,
          );
          const { error: mediaError } = await supabase
            .from("post_media")
            .insert({
              post_id: insertedPost.id,
              media_url: sharedMediaPath,
              media_type: post.mediaType || null,
              sort_order: 0,
            });
          if (mediaError) {
            await supabase.from("posts").delete().eq("id", insertedPost.id);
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
        showInAppDialog(
          "Post shared",
          "The post has been added to your profile.",
        );
      } catch (error) {
        console.error("[1Go Other Profile] Share as post failed:", error);
        showInAppDialog(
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
      recordPostShare,
      shareSubmitting,
      ,
      showInAppDialog,
    ],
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

      const nextRooms = await Promise.all(
        (data ?? []).map(
          async (room: ProfileRecord) =>
            ({
              id: String(room.id),
              name: firstString(room, ["name"], "Room"),
              description: firstString(room, ["description"]) || null,
              imageUrl: await resolveRoomImage(
                firstString(room, ["image_url"]) || null,
              ),
              people: Number(room.current_participants || 0),
              status: roomStatus(room),
              isMember: true,
            }) satisfies RoomItem,
        ),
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
          .select("id, chat_type")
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
      const otherUserIds = [
        ...new Set(
          (membersResult.data ?? [])
            .filter(
              (row: any) =>
                directChatIds.has(String(row.chat_id)) &&
                String(row.user_id) !== currentUserId,
            )
            .map((row: any) => String(row.user_id)),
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
          message_body: post.body || null,
          media_url: mediaPath,
        });
        if (error) throw error;
        await recordPostShare(post.id);
        closeShareModal();
        showInAppDialog("Shared to room", "The post was sent to the room.");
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
      copyPostMedia,
      currentUserId,
      extensionForMedia,
      recordPostShare,
      shareSubmitting,
      ,
      showInAppDialog,
    ],
  );

  const shareToMessage = useCallback(
    async (post: PostItem, target: DirectShareTarget) => {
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
          message_body: post.body || null,
          media_url: mediaPath,
        });
        if (error) throw error;
        await recordPostShare(post.id);
        closeShareModal();
        showInAppDialog("Message sent", `Shared with ${target.name}.`);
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
      copyPostMedia,
      currentUserId,
      extensionForMedia,
      recordPostShare,
      shareSubmitting,
      ,
      showInAppDialog,
    ],
  );

  const copyPostLink = useCallback(
    async (post: PostItem) => {
      try {
        const link = getShareLink(post);
        await Clipboard.setStringAsync(link);
        await recordPostShare(post.id);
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
    [closeShareModal, getShareLink, recordPostShare, showInAppDialog],
  );

  const shareMore = useCallback(
    async (post: PostItem) => {
      try {
        const link = getShareLink(post);
        const message = [post.body?.trim(), link].filter(Boolean).join("\n\n");
        const result = await Share.share({ message });
        if (result.action !== Share.sharedAction) return;
        await recordPostShare(post.id);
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
    if (!currentUserId || !profileId || blockedByMe) return;
    showInAppDialog(
      "Block this person?",
      "They will no longer be able to start a private conversation with you.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Block",
          style: "destructive",
          onPress: () => {
            void (async () => {
              try {
                const { error } = await supabase.from("user_blocks").insert({
                  blocker_id: currentUserId,
                  blocked_id: profileId,
                });
                if (error && error.code !== "23505") throw error;
                setBlockedByMe(true);
                setMoreVisible(false);
                showInAppDialog(
                  "User blocked",
                  "This person has been blocked.",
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
  }, [blockedByMe, currentUserId, profileId, showInAppDialog]);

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

  if (loading && !profile) {
    return (
      <SafeAreaView
        style={[styles.safeArea, { backgroundColor: colors.background }]}
        edges={["top", "bottom"]}
      >
        <View style={styles.loadingScreen}>
          <ActivityIndicator size="large" color={colors.primary} />
          <Text style={[styles.loadingTitle, { color: colors.textPrimary }]}>
            Loading profile
          </Text>
        </View>
      </SafeAreaView>
    );
  }

  if (!profile || !profileId) {
    return (
      <SafeAreaView
        style={[styles.safeArea, { backgroundColor: colors.background }]}
        edges={["top", "bottom"]}
      >
        <View style={styles.loadingScreen}>
          <Ionicons
            name="person-circle-outline"
            size={54}
            color={colors.textSecondary}
          />
          <Text style={[styles.loadingTitle, { color: colors.textPrimary }]}>
            Profile not found
          </Text>
          <Pressable
            onPress={handleBack}
            style={[styles.primaryButton, { backgroundColor: colors.primary }]}
          >
            <Text style={styles.primaryButtonText}>Back</Text>
          </Pressable>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView
      style={[styles.safeArea, { backgroundColor: colors.background }]}
      edges={["top", "bottom"]}
    >
      <ScrollView
        showsVerticalScrollIndicator={false}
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
          <View
            style={[styles.avatarRing, { backgroundColor: colors.background }]}
          >
            {avatarUrl ? (
              <Image source={{ uri: avatarUrl }} style={styles.avatar} />
            ) : (
              <Image source={FALLBACK_AVATAR} style={styles.avatar} />
            )}
          </View>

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
              <Text style={[styles.bio, { color: colors.textPrimary }]}>
                {bio}
              </Text>
            ) : null}

            {quote ? (
              <Text style={[styles.quote, { color: colors.textSecondary }]}>
                “{quote}”
              </Text>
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
              <Text style={[styles.messageText, { color: colors.textPrimary }]}>
                Message
              </Text>
            </Pressable>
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
                  <Image
                    source={
                      activeRoom.imageUrl
                        ? { uri: activeRoom.imageUrl }
                        : FALLBACK_AVATAR
                    }
                    style={styles.roomIcon}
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
            <View>
              {posts.map((post) => (
                <PostCard
                  key={post.id}
                  post={post}
                  profile={profile}
                  avatarUrl={avatarUrl}
                  colors={colors}
                  onLike={() => void togglePostLike(post)}
                  onComment={() => openComments(post.id)}
                  onShare={() => void sharePost(post)}
                  onOptions={() => postOptions(post)}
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
                    <Image
                      source={
                        room.imageUrl ? { uri: room.imageUrl } : FALLBACK_AVATAR
                      }
                      style={styles.roomIconLarge}
                      resizeMode="cover"
                      fadeDuration={0}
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
              title="No public rooms"
              text="Rooms this person is currently connected to are not available here."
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
                        void Linking.openURL(url);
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

              <Text
                style={[
                  styles.aboutCardDescription,
                  { color: colors.textSecondary },
                ]}
              >
                {bio || "No introduction added yet."}
              </Text>

              {quote ? (
                <Text
                  style={[
                    styles.aboutCardQuote,
                    {
                      color: colors.textSecondary,
                      borderLeftColor: colors.primary,
                    },
                  ]}
                >
                  “{quote}”
                </Text>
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
                    onLike={(comment) => void toggleCommentLike(comment)}
                    onOptions={commentOptions}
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
                disabled={!commentText.trim() || commentSubmitting}
                onPress={() => void submitComment()}
                style={[
                  styles.commentSend,
                  {
                    backgroundColor:
                      commentText.trim() && !commentSubmitting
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
                    color={commentText.trim() ? "#FFFFFF" : colors.disabledText}
                  />
                )}
              </Pressable>
            </View>
          </View>
        </KeyboardAvoidingView>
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
        <View style={styles.modalBackdrop}>
          <View
            style={[styles.peopleSheet, { backgroundColor: colors.surface }]}
          >
            <View style={styles.sheetHeader}>
              <View>
                <Text
                  style={[styles.sheetTitle, { color: colors.textPrimary }]}
                >
                  {peopleModal === "followers" ? "Followers" : "Following"}
                </Text>
                <Text
                  style={[
                    styles.sheetSubtitle,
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
              </View>
            ) : people.length ? (
              <ScrollView
                showsVerticalScrollIndicator={false}
                contentContainerStyle={{ paddingBottom: 20 }}
              >
                {people.map((person) => (
                  <Pressable
                    key={person.id}
                    onPress={() => {
                      setPeopleModal(null);
                      router.push({
                        pathname: "/(app)/profile/[id]",
                        params: { id: person.id },
                      });
                    }}
                    style={[
                      styles.personRow,
                      { borderBottomColor: colors.divider },
                    ]}
                  >
                    <Image
                      source={
                        person.avatarUrl
                          ? { uri: person.avatarUrl }
                          : FALLBACK_AVATAR
                      }
                      style={styles.personAvatar}
                    />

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

                    <Ionicons
                      name="chevron-forward"
                      size={19}
                      color={colors.textSecondary}
                    />
                  </Pressable>
                ))}
              </ScrollView>
            ) : (
              <View style={styles.peopleEmpty}>
                <Ionicons
                  name="people-outline"
                  size={42}
                  color={colors.textSecondary}
                />
                <Text
                  style={[styles.emptyTitle, { color: colors.textPrimary }]}
                >
                  No {peopleModal}
                </Text>
                <Text
                  style={[styles.emptyText, { color: colors.textSecondary }]}
                >
                  This list is empty right now.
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
              <View style={styles.profileActionSheetOptions}>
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
              </View>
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

function CommentNodeView({
  node,
  depth,
  colors,
  currentUserId,
  onReply,
  onLike,
  onOptions,
}: {
  node: CommentNode;
  depth: number;
  colors: ThemeColors;
  currentUserId: string | null;
  onReply: (comment: CommentItem) => void;
  onLike: (comment: CommentItem) => void;
  onOptions: (comment: CommentItem) => void;
}) {
  const indentation = Math.min(72, depth * 18);

  return (
    <View
      style={{ paddingLeft: indentation, paddingRight: 2, marginBottom: 14 }}
    >
      <Pressable
        onLongPress={() => onLike(node)}
        delayLongPress={350}
        style={styles.commentRow}
      >
        <Image
          source={node.avatarUrl ? { uri: node.avatarUrl } : FALLBACK_AVATAR}
          style={styles.commentAvatar}
          resizeMode="cover"
          fadeDuration={0}
        />
        <View
          style={[
            styles.commentBubble,
            { backgroundColor: colors.background, borderColor: colors.border },
          ]}
        >
          <View style={styles.commentAuthorRow}>
            <Text
              numberOfLines={1}
              style={[styles.commentAuthor, { color: colors.textPrimary }]}
            >
              {node.authorName}
            </Text>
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

          <Text style={[styles.commentBody, { color: colors.textPrimary }]}>
            {node.body}
          </Text>

          <View style={styles.commentBottomRow}>
            <Text style={[styles.commentTime, { color: colors.textSecondary }]}>
              {new Date(node.createdAt).toLocaleDateString([], {
                day: "numeric",
                month: "short",
              })}
            </Text>
            <View style={{ flex: 1 }} />
            <Pressable
              onPress={() => onLike(node)}
              hitSlop={6}
              style={{
                flexDirection: "row",
                alignItems: "center",
                marginRight: 10,
              }}
            >
              <Ionicons
                name={node.likedByMe ? "heart" : "heart-outline"}
                size={14}
                color={node.likedByMe ? colors.primary : colors.textSecondary}
              />
              <Text
                style={{
                  marginLeft: 4,
                  fontSize: 12,
                  color: node.likedByMe ? colors.primary : colors.textSecondary,
                }}
              >
                {node.likes}
              </Text>
            </Pressable>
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
          colors={colors}
          currentUserId={currentUserId}
          onReply={onReply}
          onLike={onLike}
          onOptions={onOptions}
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

function PostVideo({ uri, colors }: { uri: string; colors: ThemeColors }) {
  const player = useVideoPlayer(uri);
  return (
    <View
      style={[styles.postMedia, { backgroundColor: colors.disabledBackground }]}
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

function PostCard({
  post,
  profile,
  avatarUrl,
  colors,
  onLike,
  onComment,
  onShare,
  onOptions,
}: {
  post: PostItem;
  profile: ProfileRecord | null;
  avatarUrl: string | null;
  colors: ThemeColors;
  onLike: () => void;
  onComment: () => void;
  onShare: () => void;
  onOptions: () => void;
}) {
  return (
    <View
      style={[
        styles.postCard,
        {
          backgroundColor: colors.background,
          borderBottomColor: colors.divider,
        },
      ]}
    >
      <View style={styles.postHeader}>
        <Image
          source={avatarUrl ? { uri: avatarUrl } : FALLBACK_AVATAR}
          style={styles.postAvatar}
        />
        <View style={styles.postHeaderInfo}>
          <Text style={[styles.postName, { color: colors.textPrimary }]}>
            {displayName(profile)}
          </Text>
          <Text style={[styles.postMeta, { color: colors.textSecondary }]}>
            {username(profile)} • {formatRelativeTime(post.createdAt)}
          </Text>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Post options"
          onPress={onOptions}
          hitSlop={10}
          style={styles.postHeaderOptions}
        >
          <Ionicons
            name="ellipsis-horizontal"
            size={20}
            color={colors.textSecondary}
          />
        </Pressable>
      </View>

      {post.mediaUrl && post.mediaType?.toLowerCase().startsWith("video") ? (
        <PostVideo uri={post.mediaUrl} colors={colors} />
      ) : post.mediaUrl ? (
        <Image
          source={{ uri: post.mediaUrl }}
          style={styles.postMedia}
          resizeMode="cover"
        />
      ) : null}

      {post.body ? (
        <Text style={[styles.postBody, { color: colors.textPrimary }]}>
          {post.body}
        </Text>
      ) : null}

      {post.roomId ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={
            post.roomIsMember || post.roomStatus !== "Live now"
              ? "Open room associated with this post"
              : "Join room associated with this post"
          }
          onPress={() => router.push(`/(app)/room-chat/${post.roomId}`)}
          style={({ pressed }) => [
            styles.postRoomAction,
            {
              backgroundColor: colors.primary,
              opacity: pressed ? 0.9 : 1,
            },
          ]}
        >
          <Ionicons name="chatbubbles-outline" size={17} color="#FFFFFF" />
          <Text style={styles.postRoomActionText}>
            {post.roomIsMember || post.roomStatus !== "Live now"
              ? "Open Room"
              : "Join Room"}
          </Text>
        </Pressable>
      ) : null}

      <View style={styles.postFooter}>
        <Pressable onPress={onLike} style={styles.postAction} hitSlop={6}>
          <Ionicons
            name={post.likedByMe ? "heart" : "heart-outline"}
            size={20}
            color={post.likedByMe ? colors.primary : colors.textSecondary}
          />
          <Text
            style={[styles.postMetricText, { color: colors.textSecondary }]}
          >
            {post.likes}
          </Text>
        </Pressable>
        <Pressable onPress={onComment} style={styles.postAction} hitSlop={6}>
          <Ionicons
            name="chatbubble-outline"
            size={19}
            color={colors.textSecondary}
          />
          <Text
            style={[styles.postMetricText, { color: colors.textSecondary }]}
          >
            {post.comments}
          </Text>
        </Pressable>
        <Pressable onPress={onShare} style={styles.postAction} hitSlop={6}>
          <Ionicons
            name="share-social-outline"
            size={19}
            color={colors.textSecondary}
          />
          <Text
            style={[styles.postMetricText, { color: colors.textSecondary }]}
          >
            {post.shares}
          </Text>
        </Pressable>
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
    width: 40,
    height: 40,
    borderRadius: 20,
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
    fontSize: 14,
    fontWeight: "800",
  },
  postMeta: {
    marginTop: 2,
    fontSize: 11.5,
  },
  postBody: {
    marginTop: 12,
    fontSize: 15,
    lineHeight: 21,
    fontWeight: "500",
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
  postMedia: {
    width: "100%",
    height: 210,
    marginTop: 12,
    borderRadius: 15,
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

  postVideo: {
    width: "100%",
    height: "100%",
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
    paddingHorizontal: 14,
    paddingTop: 2,
    paddingBottom: 8,
  },
  commentModalRoot: {
    flex: 1,
    justifyContent: "flex-end",
  },
  commentSheet: {
    flex: 1,
    maxHeight: "88%",
    minHeight: 0,
    width: "100%",
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    paddingHorizontal: 14,
    paddingTop: 10,
    overflow: "hidden",
  },
  sheetHandle: {
    width: 42,
    height: 4,
    borderRadius: 2,
    alignSelf: "center",
    marginBottom: 10,
  },
  commentLoadingState: {
    flex: 1,
    minHeight: 100,
    alignItems: "center",
    justifyContent: "center",
  },
  commentStateText: {
    marginTop: 8,
    fontSize: 12.5,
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
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginTop: 4,
  },
  commentBubble: {
    flex: 1,
    marginLeft: 10,
    borderWidth: 1,
    borderRadius: 15,
    paddingHorizontal: 11,
    paddingVertical: 9,
  },
  commentReplyButton: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 2,
  },
  commentReplyText: {
    fontSize: 11.5,
    fontWeight: "800",
  },

  commentsEmpty: {
    flex: 1,
    minHeight: 100,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 24,
  },

  commentRow: {
    flexDirection: "row",
    paddingVertical: 11,
  },

  commentAvatar: {
    width: 38,
    height: 38,
    borderRadius: 19,
  },

  commentContent: {
    flex: 1,
    paddingLeft: 10,
  },

  commentAuthorRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
  },

  commentAuthor: {
    fontSize: 13.5,
    fontWeight: "800",
  },

  commentUsername: {
    fontSize: 12,
  },

  commentBody: {
    marginTop: 4,
    fontSize: 13.5,
    lineHeight: 19,
  },

  commentTime: {
    marginTop: 4,
    fontSize: 11.5,
  },

  commentComposer: {
    minHeight: 52,
    maxHeight: 110,
    marginTop: 8,
    marginBottom: 0,
    borderWidth: 1,
    borderRadius: 16,
    paddingLeft: 12,
    paddingRight: 7,
    flexDirection: "row",
    alignItems: "flex-end",
  },

  commentInput: {
    flex: 1,
    minHeight: 42,
    maxHeight: 92,
    paddingTop: 10,
    paddingBottom: 10,
    fontSize: 14,
    lineHeight: 19,
  },

  commentSend: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 4,
    borderWidth: 0,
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
  emptyText: {
    marginTop: 6,
    maxWidth: 320,
    fontSize: 13,
    lineHeight: 19,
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
  },
  modalBackdrop: {
    flex: 1,
    justifyContent: "flex-end",
    backgroundColor: "rgba(0,0,0,0.48)",
  },
  modalBackdropAbsolute: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: "rgba(0,0,0,0.48)",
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
    paddingBottom: 12,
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
});

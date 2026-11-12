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
  Modal,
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
import DateTimePicker from "@react-native-community/datetimepicker";
import { File } from "expo-file-system";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import * as Clipboard from "expo-clipboard";
import * as ExpoLinking from "expo-linking";
import { Linking } from "react-native";
import { useVideoPlayer, VideoView } from "expo-video";

import { useAuth } from "@/features/auth/AuthProvider";
import { supabase } from "@/lib/supabase";
import { themes, type ThemeColors } from "@/theme/colors";

const STORAGE_BUCKET = "profile-media";
const ROOM_BUCKET = "room-media";
const SIGNED_URL_SECONDS = 60 * 60;

const FALLBACK_AVATAR = require("@/assets/images/icon.png");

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

type ProfileRecord = Record<string, any>;

type PeopleListItem = {
  id: string;
  name: string;
  username: string | null;
  avatarUrl: string | null;
};

type PostItem = {
  id: string;
  body: string;
  roomId: string | null;
  isRoomMember?: boolean;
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
  parentCommentId: string | null;
  likes: number;
  likedByMe: boolean;
};

type CommentNode = CommentItem & {
  children: CommentNode[];
};

type ShareDestinationMode = "menu" | "room" | "message";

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

function formatPostTime(value: string) {
  const timestamp = parseDate(value);

  if (!timestamp) return "";

  const date = new Date(timestamp);
  const now = new Date();

  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();

  if (sameDay) {
    return date.toLocaleTimeString([], {
      hour: "numeric",
      minute: "2-digit",
    });
  }

  return date.toLocaleDateString([], {
    day: "numeric",
    month: "short",
  });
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

export default function ProfileScreen() {
  const colorScheme = useColorScheme();
  const { width } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const { session } = useAuth();
  const { tab: requestedTab, post: requestedPostId } = useLocalSearchParams<{
    tab?: string;
    post?: string;
  }>();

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
  const [peopleList, setPeopleList] = useState<PeopleListItem[]>([]);

  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [uploadingCover, setUploadingCover] = useState(false);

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
  const commentInputRef = useRef<TextInput | null>(null);

  const [actionSheet, setActionSheet] = useState<ProfileActionSheetState>(null);

  const [shareModalPostId, setShareModalPostId] = useState<string | null>(null);
  const [shareMode, setShareMode] = useState<ShareDestinationMode>("menu");
  const [directShareTargets, setDirectShareTargets] = useState<
    DirectShareTarget[]
  >([]);
  const [directShareLoading, setDirectShareLoading] = useState(false);
  const [shareSubmitting, setShareSubmitting] = useState(false);

  const scrollViewRef = useRef<ScrollView | null>(null);

  const horizontalPadding = Math.max(18, Math.min(28, width * 0.06));

  const currentUserId = session?.userId ?? null;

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

      try {
        const cached = profileCache.get(currentUserId);

        if (cached) {
          setData(cached.data);
          setLoading(false);
        } else if (showSpinner) {
          setLoading(true);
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

        const hiddenPostIds = new Set(
          (hiddenPostsResult.data ?? []).map((row: any) => String(row.post_id)),
        );
        const postRows = ((postResult.data ?? []) as ProfileRecord[]).filter(
          (post) => !hiddenPostIds.has(String(post.id)),
        );
        const postIds = postRows.map((post) => String(post.id)).filter(Boolean);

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
          commentsResult,
          sharesResult,
          roomsResult,
          interestsResult,
        ] = await Promise.all([
          postIds.length
            ? supabase
                .from("post_media")
                .select("post_id, media_url, media_type, sort_order")
                .in("post_id", postIds)
                .order("sort_order", { ascending: true })
            : Promise.resolve({ data: [], error: null }),

          postIds.length
            ? supabase
                .from("post_reactions")
                .select("post_id, user_id, reaction_type")
                .in("post_id", postIds)
            : Promise.resolve({ data: [], error: null }),

          postIds.length
            ? supabase.from("comments").select("post_id").in("post_id", postIds)
            : Promise.resolve({ data: [], error: null }),

          postIds.length
            ? supabase
                .from("post_shares")
                .select("post_id")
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
        ]);

        const mediaRows = postMediaResult.data ?? [];
        const reactionRows = reactionsResult.data ?? [];
        const commentRows = commentsResult.data ?? [];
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

        const posts: PostItem[] = await Promise.all(
          postRows.map(async (post) => {
            const postMedia = (mediaRows as any[]).find(
              (media) => media.post_id === post.id,
            );

            let mediaUrl: string | null = null;

            if (postMedia?.media_url) {
              const raw = String(postMedia.media_url);

              if (/^https?:\/\//i.test(raw)) {
                mediaUrl = raw;
              } else {
                const postMediaUrl = await resolvePrivateUrl(
                  STORAGE_BUCKET,
                  raw,
                );
                mediaUrl = postMediaUrl;
              }
            }

            const likes = (reactionRows as any[]).filter(
              (reaction) =>
                reaction.post_id === post.id &&
                String(reaction.reaction_type || "like") === "like",
            );

            const roomId = pickString(post, ["room_id"]) || null;

            return {
              id: String(post.id),
              body: pickString(post, ["body", "content", "text"]),
              roomId,
              isRoomMember: roomId ? memberRoomIds.has(roomId) : false,
              topicId: pickString(post, ["topic_id"]) || null,
              visibility:
                pickString(post, ["visibility"], "public") || "public",
              createdAt:
                pickString(post, ["created_at"]) || new Date().toISOString(),
              mediaUrl,
              mediaPath: postMedia?.media_url
                ? String(postMedia.media_url)
                : null,
              mediaType: postMedia?.media_type
                ? String(postMedia.media_type)
                : null,
              likes: likes.length,
              comments: (commentRows as any[]).filter(
                (comment) => comment.post_id === post.id,
              ).length,
              shares: (shareRows as any[]).filter(
                (share) => share.post_id === post.id,
              ).length,
              likedByMe: likes.some((like) => like.user_id === currentUserId),
            };
          }),
        );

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
          posts,
          rooms,
          organizations,
          interests: [...new Set(interestNames)],
        };

        profileCache.set(currentUserId, {
          data: nextData,
          cachedAt: Date.now(),
        });
        setData(nextData);
      } catch (error) {
        console.error("[1Go Profile] Failed to load profile:", error);

        Alert.alert(
          "Unable to load profile",
          error instanceof Error
            ? error.message
            : "We couldn't load your profile right now.",
        );
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [currentUserId],
  );

  useEffect(() => {
    void loadProfile();
  }, [loadProfile]);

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
    async (kind: "followers" | "following") => {
      if (!currentUserId) return;

      setPeopleLoading(true);

      try {
        const followColumn =
          kind === "followers" ? "followed_user_id" : "follower_id";

        const personColumn =
          kind === "followers" ? "follower_id" : "followed_user_id";

        const { data: followRows, error: followError } = await supabase
          .from("user_follows")
          .select("follower_id, followed_user_id, created_at")
          .eq(followColumn, currentUserId)
          .order("created_at", { ascending: false });

        if (followError) throw followError;

        const ids = (followRows ?? [])
          .map((row: any) => row[personColumn])
          .filter(
            (value: unknown): value is string => typeof value === "string",
          );

        if (!ids.length) {
          setPeopleList([]);
          return;
        }

        const { data: profileRows, error: profileError } = await supabase
          .from("profiles")
          .select("id, display_name, username, profile_photo_url")
          .in("id", ids);

        if (profileError) throw profileError;

        const profileMap = new Map<string, ProfileRecord>(
          (profileRows ?? []).map((row: any) => [String(row.id), row]),
        );

        const result = await Promise.all(
          ids.map(async (id) => {
            const row = profileMap.get(id);

            if (!row) return null;

            return {
              id,
              name: pickString(row, ["display_name", "username"]) || "1Go User",
              username:
                pickString(row, ["username"]).replace(/^@+/, "") || null,
              avatarUrl: await resolvePrivateUrl(
                STORAGE_BUCKET,
                getProfileImageValue(row) || null,
              ),
            } satisfies PeopleListItem;
          }),
        );

        setPeopleList(
          result.filter((item): item is PeopleListItem => Boolean(item)),
        );
      } catch (error) {
        console.error(`[1Go Profile] Failed to load ${kind}:`, error);

        Alert.alert(
          `Unable to load ${kind}`,
          error instanceof Error ? error.message : "Please try again.",
        );
      } finally {
        setPeopleLoading(false);
      }
    },
    [currentUserId],
  );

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
    void loadPeopleList(kind);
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
        console.error("[1Go Profile] Like toggle failed:", error);
        Alert.alert(
          "Could not update like",
          error instanceof Error ? error.message : "Please try again.",
        );
      }
    },
    [currentUserId, updatePost],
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

  const loadPostComments = useCallback(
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
        const { data: reactionRows, error: reactionError } = commentIds.length
          ? await supabase
              .from("comment_reactions")
              .select("comment_id, user_id, reaction_type")
              .in("comment_id", commentIds)
          : { data: [], error: null };
        if (reactionError) {
          console.warn(
            "[1Go Profile] Comment reactions unavailable; comments will still load:",
            reactionError.message,
          );
        }

        const safeReactionRows = reactionError ? [] : (reactionRows ?? []);
        const commentLikeCounts = new Map<string, number>();
        const commentLikedByMe = new Set<string>();
        (safeReactionRows as any[]).forEach((reaction) => {
          if (String(reaction.reaction_type || "like") !== "like") return;
          const commentId = String(reaction.comment_id);
          commentLikeCounts.set(
            commentId,
            (commentLikeCounts.get(commentId) ?? 0) + 1,
          );
          if (String(reaction.user_id) === currentUserId)
            commentLikedByMe.add(commentId);
        });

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
              likes: commentLikeCounts.get(String(row.id)) ?? 0,
              likedByMe: commentLikedByMe.has(String(row.id)),
            } satisfies CommentItem;
          }),
        );

        setPostComments(prepared);
      } catch (error) {
        console.error("[1Go Profile] Comments load failed:", error);
        Alert.alert(
          "Could not load comments",
          error instanceof Error ? error.message : "Please try again.",
        );
      } finally {
        setCommentLoading(false);
      }
    },
    [currentUserId],
  );

  const openComments = useCallback(
    (postId: string) => {
      setCommentModalPostId(postId);
      setCommentText("");
      setReplyTarget(null);
      setEditingCommentId(null);
      setCommentKeyboardVisible(false);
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
          .update({ body })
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
      await loadPostComments(commentModalPostId);
    } catch (error) {
      console.error("[1Go Profile] Comment save failed:", error);
      Alert.alert(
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
        console.error("[1Go Profile] Comment like failed:", error);
        Alert.alert(
          "Could not update comment like",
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
      if (!currentUserId) return;
      Alert.alert("Report comment", "Choose a reason", [
        {
          text: "Spam",
          onPress: () =>
            void supabase.from("reports").insert({
              reporter_id: currentUserId,
              reported_user_id: comment.authorId,
              comment_id: comment.id,
              reason: "Spam",
            }),
        },
        {
          text: "Harassment or bullying",
          onPress: () =>
            void supabase.from("reports").insert({
              reporter_id: currentUserId,
              reported_user_id: comment.authorId,
              comment_id: comment.id,
              reason: "Harassment or bullying",
            }),
        },
        {
          text: "Inappropriate content",
          onPress: () =>
            void supabase.from("reports").insert({
              reporter_id: currentUserId,
              reported_user_id: comment.authorId,
              comment_id: comment.id,
              reason: "Inappropriate content",
            }),
        },
        {
          text: "Other",
          onPress: () =>
            void supabase.from("reports").insert({
              reporter_id: currentUserId,
              reported_user_id: comment.authorId,
              comment_id: comment.id,
              reason: "Other",
            }),
        },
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

  const commentTree = useMemo(
    () => buildCommentTree(postComments),
    [postComments],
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
        if (!response.ok) {
          throw new Error("The post media could not be downloaded.");
        }
        arrayBuffer = await response.arrayBuffer();
      } else if (/^https?:\/\//i.test(post.mediaPath)) {
        const response = await fetch(post.mediaPath);
        if (!response.ok) {
          throw new Error("The post media could not be downloaded.");
        }
        arrayBuffer = await response.arrayBuffer();
      } else {
        const { data, error } = await supabase.storage
          .from(STORAGE_BUCKET)
          .download(normalizeStoragePath(post.mediaPath));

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
          .select(
            "id, body, room_id, topic_id, visibility, created_at, updated_at",
          )
          .single();

        if (postError) throw postError;
        if (!insertedPost) throw new Error("The new post was not created.");

        let sharedMediaPath: string | null = null;
        let sharedMediaUrl: string | null = null;

        if (post.mediaPath) {
          sharedMediaPath = await copyPostMedia(
            post,
            STORAGE_BUCKET,
            `posts/${currentUserId}/shared-${Date.now()}-${Math.random()
              .toString(36)
              .slice(2, 8)}.${extensionForMedia(post)}`,
          );
          sharedMediaUrl = await resolvePrivateUrl(
            STORAGE_BUCKET,
            sharedMediaPath,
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
                .from(STORAGE_BUCKET)
                .remove([sharedMediaPath]);
            }
            throw mediaError;
          }
        }

        const clonedPost: PostItem = {
          ...post,
          id: String(insertedPost.id),
          roomId: insertedPost.room_id ? String(insertedPost.room_id) : null,
          topicId: insertedPost.topic_id ? String(insertedPost.topic_id) : null,
          visibility: String(insertedPost.visibility || "public"),
          createdAt: String(insertedPost.created_at),
          // Keep the local copy aligned with the media row saved for the new post.
          mediaPath: sharedMediaPath,
          mediaUrl: sharedMediaUrl,
          mediaType: sharedMediaPath ? post.mediaType : null,
          likedByMe: false,
          likes: 0,
          comments: 0,
          shares: 0,
        };

        setData((current) => {
          if (!current) return current;
          const next = {
            ...current,
            postsCount: current.postsCount + 1,
            posts: [clonedPost, ...current.posts],
          };
          profileCache.set(currentUserId, {
            data: next,
            cachedAt: Date.now(),
          });
          return next;
        });

        await recordPostShare(post.id);
        closeShareModal();
        Alert.alert("Post shared", "The post has been added to your profile.");
      } catch (error) {
        console.error("[1Go Profile] Share as post failed:", error);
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
      recordPostShare,
      shareSubmitting,
    ],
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
        Alert.alert("Shared to room", "The post was sent to the room.");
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
      closeShareModal,
      copyPostMedia,
      currentUserId,
      extensionForMedia,
      recordPostShare,
      shareSubmitting,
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
        Alert.alert("Message sent", `Shared with ${target.name}.`);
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
      closeShareModal,
      copyPostMedia,
      currentUserId,
      extensionForMedia,
      recordPostShare,
      shareSubmitting,
    ],
  );

  const copyPostLink = useCallback(
    async (post: PostItem) => {
      try {
        const link = getShareLink(post);
        await Clipboard.setStringAsync(link);
        await recordPostShare(post.id);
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
    [closeShareModal, getShareLink, recordPostShare],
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
          <Pressable
            onPress={() => void uploadProfileImage("avatar")}
            disabled={uploadingPhoto}
            style={[
              styles.avatarRing,
              {
                backgroundColor: colors.background,
              },
            ]}
          >
            {data.avatarUrl ? (
              <Image source={{ uri: data.avatarUrl }} style={styles.avatar} />
            ) : (
              <Image source={FALLBACK_AVATAR} style={styles.avatar} />
            )}

            <View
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
            </View>
          </Pressable>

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
          data.posts.length ? (
            <View>
              {data.posts.map((post) => (
                <PostCard
                  key={post.id}
                  post={post}
                  profile={data.profile}
                  avatarUrl={data.avatarUrl}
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
              title="No posts yet"
              text="Posts you create on 1Go will appear here."
              colors={colors}
            />
          )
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
                    <Image
                      source={
                        room.imageUrl ? { uri: room.imageUrl } : FALLBACK_AVATAR
                      }
                      style={styles.roomImage}
                      resizeMode="cover"
                      fadeDuration={0}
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

              <Text
                style={[
                  styles.aboutCardDescription,
                  { color: colors.textSecondary },
                ]}
              >
                {bio || "No introduction added yet."}
              </Text>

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
          behavior={Platform.OS === "ios" ? "padding" : "height"}
          keyboardVerticalOffset={0}
        >
          <Pressable
            style={styles.commentModalBackdrop}
            onPress={closeComments}
          />

          <View
            style={[
              styles.commentSheet,
              {
                backgroundColor: colors.surface,
                // Allow the sheet to shrink with the available space when the
                // keyboard opens, without moving its original top limit.
                minHeight: 0,
                paddingBottom: commentKeyboardVisible
                  ? 4
                  : Math.max(insets.bottom, 8),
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
                  style={[
                    styles.commentSheetSubtitle,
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

            <ScrollView
              style={styles.commentList}
              contentContainerStyle={styles.commentListContent}
              showsVerticalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
              keyboardDismissMode={
                Platform.OS === "ios" ? "interactive" : "on-drag"
              }
            >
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
                commentTree.map((node) => (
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
                  backgroundColor: colors.surface,
                  borderTopColor: colors.divider,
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
                    const post = data.posts.find(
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
                      <Image
                        source={
                          room.imageUrl
                            ? { uri: room.imageUrl }
                            : FALLBACK_AVATAR
                        }
                        style={styles.shareDestinationAvatar}
                        resizeMode="cover"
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
                maxHeight: "82%",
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
                  {peopleList.length} people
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
                showsVerticalScrollIndicator={false}
                contentContainerStyle={{
                  paddingBottom: 20,
                }}
              >
                {peopleList.map((person) => (
                  <Pressable
                    key={person.id}
                    onPress={() => {
                      setPeopleModal(null);

                      router.push({
                        pathname: "/(app)/profile/[id]",
                        params: {
                          id: person.id,
                        },
                      } as any);
                    }}
                    style={[
                      styles.personRow,
                      {
                        borderBottomColor: colors.divider,
                      },
                    ]}
                  >
                    <Image
                      source={
                        person.avatarUrl
                          ? {
                              uri: person.avatarUrl,
                            }
                          : FALLBACK_AVATAR
                      }
                      style={styles.personAvatar}
                    />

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
      <Pressable onLongPress={() => onLike(node)} style={styles.commentRow}>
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
  colors,
  onLike,
  onComment,
  onShare,
  onOptions,
}: {
  post: PostItem;
  profile: ProfileRecord;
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
            {getProfileDisplayName(profile)}
          </Text>

          <Text style={[styles.postMeta, { color: colors.textSecondary }]}>
            @{getUsername(profile)} • {formatPostTime(post.createdAt)}
          </Text>
        </View>
        <Pressable onPress={onOptions} hitSlop={10} style={{ padding: 4 }}>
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
            post.isRoomMember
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
            {post.isRoomMember ? "Open Room" : "Join Room"}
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
    paddingHorizontal: 18,
    paddingTop: 16,
    paddingBottom: 9,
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
    height: 260,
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

  commentModalRoot: {
    flex: 1,
    justifyContent: "flex-end",
  },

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

  commentSheetTitleWrap: {
    flex: 1,
    minWidth: 0,
    marginRight: 14,
  },

  commentSheetTitle: {
    fontSize: 18,
    lineHeight: 24,
    fontWeight: "900",
  },

  commentSheetSubtitle: {
    marginTop: 2,
    fontSize: 12,
    lineHeight: 17,
    fontWeight: "500",
  },

  commentList: {
    flex: 1,
    minHeight: 0,
  },

  commentListContent: {
    flexGrow: 1,
    paddingHorizontal: 14,
    paddingTop: 10,
    paddingBottom: 12,
  },

  commentRow: {
    flexDirection: "row",
    alignItems: "flex-start",
  },

  commentAvatar: {
    width: 34,
    height: 34,
    borderRadius: 17,
    borderWidth: 1,
    borderColor: "rgba(148,163,184,0.22)",
    marginTop: 1,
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

  commentBottomRow: {
    marginTop: 7,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },

  commentTime: {
    fontSize: 10.8,
    lineHeight: 15,
    fontWeight: "500",
  },

  commentReplyButton: {
    flexDirection: "row",
    alignItems: "center",
  },

  commentReplyText: {
    marginLeft: 4,
    fontSize: 11.5,
    lineHeight: 16,
    fontWeight: "800",
  },

  commentLoadingState: {
    flex: 1,
    minHeight: 140,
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
    flex: 1,
    minHeight: 140,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 20,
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
    minHeight: 60,
    paddingHorizontal: 12,
    paddingTop: 8,
    paddingBottom: 8,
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

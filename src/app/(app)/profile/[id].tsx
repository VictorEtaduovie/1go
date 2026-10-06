import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Image,
  Linking,
  Modal,
  Pressable,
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
import { router, useLocalSearchParams } from "expo-router";
import { useVideoPlayer, VideoView } from "expo-video";

import { themes, type ThemeColors } from "@/theme/colors";
import { useAuth } from "@/features/auth/AuthProvider";
import { supabase } from "@/lib/supabase";

type ProfileRecord = Record<string, any>;

type PostItem = {
  id: string;
  body: string;
  createdAt: string;
  mediaUrl: string | null;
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
  body: string;
  createdAt: string;
  authorName: string;
  authorUsername: string | null;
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

  const { data, error } = await supabase.storage
    .from(bucket)
    .createSignedUrl(path, SIGNED_URL_SECONDS);

  if (error || !data?.signedUrl) return null;
  return data.signedUrl;
}

function profileAvatarValue(profile: ProfileRecord) {
  return firstString(profile, [
    "profile_photo_url",
    "avatar_url",
    "photo_url",
    "profile_image_url",
  ]);
}

function getRoomImageValue(room: ProfileRecord) {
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

function displayName(profile: ProfileRecord) {
  return firstString(
    profile,
    ["display_name", "full_name", "name", "username"],
    "1Go User",
  );
}

function username(profile: ProfileRecord) {
  const value = firstString(profile, ["username", "user_name"]);
  return value ? `@${value.replace(/^@+/, "")}` : "@user";
}

function interestName(row: ProfileRecord) {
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
  const { id: routeId } = useLocalSearchParams<{ id?: string | string[] }>();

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

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [messageLoading, setMessageLoading] = useState(false);

  const [peopleModal, setPeopleModal] = useState<
    "followers" | "following" | null
  >(null);
  const [people, setPeople] = useState<PersonItem[]>([]);
  const [peopleLoading, setPeopleLoading] = useState(false);

  const [moreVisible, setMoreVisible] = useState(false);

  const currentUserId = session?.userId ?? null;
  const horizontalPadding = Math.max(18, Math.min(28, width * 0.06));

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
              "id, author_user_id, body, created_at, updated_at, visibility, room_id",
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

        setFollowers(followerCountResult.count ?? 0);
        setFollowing(followingCountResult.count ?? 0);
        setPostCount(postsResult.count ?? postsResult.data?.length ?? 0);
        setIsFollowing(Boolean(followStateResult.data));

        const interestValues = (interestsResult.data ?? [])
          .map((item: ProfileRecord) => interestName(item))
          .filter(Boolean);

        setInterests([...new Set(interestValues)]);

        const postRows = postsResult.data ?? [];
        const postIds = postRows.map((item: any) => String(item.id));

        let reactionRows: any[] = [];
        let commentRows: any[] = [];
        let mediaRows: any[] = [];
        let shareRows: any[] = [];

        if (postIds.length) {
          const [reactionResult, commentResult, mediaResult, shareResult] =
            await Promise.all([
              supabase
                .from("post_reactions")
                .select("post_id, user_id, reaction_type")
                .in("post_id", postIds),
              supabase
                .from("comments")
                .select("post_id")
                .in("post_id", postIds),
              supabase
                .from("post_media")
                .select("post_id, media_url, media_type, sort_order")
                .in("post_id", postIds)
                .order("sort_order", { ascending: true }),
              supabase
                .from("post_shares")
                .select("post_id")
                .in("post_id", postIds),
            ]);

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
              createdAt: String(post.created_at),
              mediaUrl,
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
              .select("*")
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

          const roomItems = await Promise.all(
            (roomResult.data ?? []).map(
              async (room: ProfileRecord) =>
                ({
                  id: String(room.id),
                  name: firstString(
                    room,
                    ["name", "title", "room_name"],
                    "Room",
                  ),
                  description:
                    firstString(room, ["description", "summary"]) || null,
                  // Room images must come from the room record / room-media bucket only.
                  imageUrl: await resolveRoomImage(
                    getRoomImageValue(room) || null,
                  ),
                  people:
                    typeof room.current_participants === "number"
                      ? room.current_participants
                      : Number(room.current_participants || 0),
                  status: roomStatus(room),
                  isMember: viewerMemberRoomIds.has(String(room.id)),
                }) satisfies RoomItem,
            ),
          );

          setRooms(roomItems);
        } else {
          setRooms([]);
        }
      } catch (error) {
        console.error("[1Go Other Profile] Failed to load:", error);
        Alert.alert(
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
    [currentUserId, targetParam],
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
        Alert.alert(
          "Unable to load list",
          error instanceof Error ? error.message : "Please try again.",
        );
      } finally {
        setPeopleLoading(false);
      }
    },
    [profileId],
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

      Alert.alert(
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
      Alert.alert(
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
        Alert.alert(
          "Could not update like",
          error instanceof Error ? error.message : "Please try again.",
        );
      }
    },
    [currentUserId, updatePost],
  );

  const loadPostComments = useCallback(
    async (postId: string) => {
      if (!currentUserId) return;
      setCommentLoading(true);
      try {
        const { data: commentRows, error: commentError } = await supabase
          .from("comments")
          .select("id, author_id, body, created_at")
          .eq("post_id", postId)
          .order("created_at", { ascending: true });
        if (commentError) throw commentError;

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
            } satisfies CommentItem;
          }),
        );
        setPostComments(prepared);
      } catch (error) {
        console.error("[1Go Other Profile] Comments load failed:", error);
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
      setPostComments([]);
      void loadPostComments(postId);
    },
    [loadPostComments],
  );

  const submitComment = useCallback(async () => {
    if (!currentUserId || !commentModalPostId) return;
    const body = commentText.trim();
    if (!body || commentSubmitting) return;
    setCommentSubmitting(true);
    try {
      const { error } = await supabase.from("comments").insert({
        post_id: commentModalPostId,
        author_id: currentUserId,
        body,
      });
      if (error) throw error;
      setCommentText("");
      updatePost(commentModalPostId, (current) => ({
        ...current,
        comments: current.comments + 1,
      }));
      await loadPostComments(commentModalPostId);
    } catch (error) {
      console.error("[1Go Other Profile] Comment insert failed:", error);
      Alert.alert(
        "Could not add comment",
        error instanceof Error ? error.message : "Please try again.",
      );
    } finally {
      setCommentSubmitting(false);
    }
  }, [
    commentModalPostId,
    commentText,
    commentSubmitting,
    currentUserId,
    loadPostComments,
    updatePost,
  ]);

  const sharePost = useCallback(
    async (post: PostItem) => {
      if (!currentUserId) return;
      try {
        const result = await Share.share({
          message: post.body
            ? `Check out this post on 1Go:\n\n${post.body}`
            : "Check out this post on 1Go.",
        });
        if (result.action !== Share.sharedAction) return;
        const { error } = await supabase.from("post_shares").insert({
          post_id: post.id,
          user_id: currentUserId,
        });
        if (error) throw error;
        updatePost(post.id, (current) => ({
          ...current,
          shares: current.shares + 1,
        }));
      } catch (error) {
        console.error("[1Go Other Profile] Share failed:", error);
        Alert.alert(
          "Could not share post",
          error instanceof Error ? error.message : "Please try again.",
        );
      }
    },
    [currentUserId, updatePost],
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
      Alert.alert("Unable to join room", error.message || "Please try again.");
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

  const handleBack = () => {
    if (router.canGoBack()) {
      router.back();
      return;
    }
    router.replace("/(app)/(tabs)/profile");
  };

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
                  {activeRoom.imageUrl ? (
                    <Image
                      source={{ uri: activeRoom.imageUrl }}
                      style={styles.roomIcon}
                    />
                  ) : (
                    <View
                      style={[
                        styles.roomIcon,
                        { backgroundColor: colors.disabledBackground },
                      ]}
                    >
                      <Ionicons
                        name="radio-outline"
                        size={22}
                        color={colors.primary}
                      />
                    </View>
                  )}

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
                  {room.imageUrl ? (
                    <Image
                      source={{ uri: room.imageUrl }}
                      style={styles.roomIconLarge}
                    />
                  ) : (
                    <View
                      style={[
                        styles.roomIconLarge,
                        { backgroundColor: colors.disabledBackground },
                      ]}
                    >
                      <Ionicons
                        name="radio-outline"
                        size={24}
                        color={colors.primary}
                      />
                    </View>
                  )}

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
                      styles.roomCardAction,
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
            <AboutRow
              icon="location-outline"
              title="Location"
              value={[city, country].filter(Boolean).join(", ") || "Not set"}
              colors={colors}
            />
            <AboutRow
              icon="language-outline"
              title="Language"
              value={language || "Not set"}
              colors={colors}
            />
            <AboutRow
              icon="sparkles-outline"
              title="Interests"
              value={
                interests.length
                  ? interests.join(", ")
                  : "No interests added yet"
              }
              colors={colors}
            />
            <AboutRow
              icon="calendar-outline"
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
        ) : null}
      </ScrollView>

      <Modal
        visible={commentModalPostId !== null}
        transparent
        animationType="slide"
        onRequestClose={() => setCommentModalPostId(null)}
      >
        <View style={styles.modalRoot}>
          <Pressable
            style={styles.modalBackdropAbsolute}
            onPress={() => setCommentModalPostId(null)}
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
                  style={[styles.sheetTitle, { color: colors.textPrimary }]}
                >
                  Comments
                </Text>
                <Text
                  style={[
                    styles.peopleCountHint,
                    { color: colors.textSecondary },
                  ]}
                >
                  Join the conversation
                </Text>
              </View>

              <Pressable
                onPress={() => setCommentModalPostId(null)}
                hitSlop={10}
              >
                <Ionicons name="close" size={24} color={colors.textSecondary} />
              </Pressable>
            </View>

            {commentLoading ? (
              <View style={styles.peopleLoading}>
                <ActivityIndicator size="small" color={colors.primary} />
              </View>
            ) : postComments.length ? (
              <ScrollView
                style={styles.commentsList}
                showsVerticalScrollIndicator={false}
                keyboardShouldPersistTaps="handled"
              >
                {postComments.map((comment) => (
                  <View key={comment.id} style={styles.commentRow}>
                    <Image
                      source={
                        comment.avatarUrl
                          ? { uri: comment.avatarUrl }
                          : FALLBACK_AVATAR
                      }
                      style={styles.commentAvatar}
                    />
                    <View style={styles.commentContent}>
                      <View style={styles.commentAuthorRow}>
                        <Text
                          style={[
                            styles.commentAuthor,
                            { color: colors.textPrimary },
                          ]}
                        >
                          {comment.authorName}
                        </Text>
                        {comment.authorUsername ? (
                          <Text
                            style={[
                              styles.commentUsername,
                              { color: colors.textSecondary },
                            ]}
                          >
                            @{comment.authorUsername}
                          </Text>
                        ) : null}
                      </View>
                      <Text
                        style={[
                          styles.commentBody,
                          { color: colors.textPrimary },
                        ]}
                      >
                        {comment.body}
                      </Text>
                      <Text
                        style={[
                          styles.commentTime,
                          { color: colors.textSecondary },
                        ]}
                      >
                        {formatRelativeTime(comment.createdAt)}
                      </Text>
                    </View>
                  </View>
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
                  Be the first person to comment.
                </Text>
              </View>
            )}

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
                value={commentText}
                onChangeText={setCommentText}
                placeholder="Write a comment…"
                placeholderTextColor={colors.textSecondary}
                multiline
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
                    name="send"
                    size={18}
                    color={commentText.trim() ? "#FFFFFF" : colors.disabledText}
                  />
                )}
              </Pressable>
            </View>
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
              {
                backgroundColor: colors.surface,
                borderColor: colors.border,
              },
            ]}
          >
            <Pressable
              onPress={() => {
                setMoreVisible(false);
                Alert.alert("Username", username(profile));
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
          </View>
        </Pressable>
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
}: {
  post: PostItem;
  profile: ProfileRecord;
  avatarUrl: string | null;
  colors: ThemeColors;
  onLike: () => void;
  onComment: () => void;
  onShare: () => void;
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
      <Ionicons name={icon} size={21} color={colors.textSecondary} />
      <View style={styles.aboutText}>
        <Text style={[styles.aboutTitle, { color: colors.textSecondary }]}>
          {title}
        </Text>
        <Text style={[styles.aboutValue, { color: colors.textPrimary }]}>
          {value}
        </Text>
      </View>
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
    borderRadius: 16,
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
    flexGrow: 0,
    maxHeight: 420,
  },

  commentsEmpty: {
    minHeight: 220,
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
    marginTop: 10,
    marginBottom: 4,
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

  aboutSection: {
    paddingTop: 5,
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

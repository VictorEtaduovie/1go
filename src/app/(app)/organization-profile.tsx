import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  BackHandler,
  Image,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TextInput,
  useColorScheme,
  useWindowDimensions,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import * as Clipboard from "expo-clipboard";
import * as ImagePicker from "expo-image-picker";
import { File } from "expo-file-system";
import * as ExpoLinking from "expo-linking";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { themes, type ThemeColors } from "@/theme/colors";
import { useAuth } from "@/features/auth/AuthProvider";
import { supabase } from "@/lib/supabase";

const PROFILE_BUCKET = "profile-media";
const ROOM_BUCKET = "room-media";
const PRIVATE_CHAT_BUCKET = "private-chat-media";
const SIGNED_URL_SECONDS = 60 * 60;
const FALLBACK_AVATAR = require("@/assets/images/icon.png");

const imageCache = new Map<string, { url: string | null; expiresAt: number }>();
const organizationCache = new Map<
  string,
  { value: OrganizationView; savedAt: number }
>();

type Organization = {
  id: string;
  name: string;
  username: string | null;
  description: string | null;
  logoUrl: string | null;
  city: string | null;
  websiteUrl: string | null;
  verified: boolean;
  ownerId: string;
  status: string;
};

type OrganizationView = {
  organization: Organization;
  logoUrl: string | null;
  followers: number;
  posts: PostItem[];
  rooms: RoomItem[];
};

type PostItem = {
  id: string;
  body: string;
  roomId: string | null;
  topicId: string | null;
  visibility: string;
  createdAt: string;
  mediaUrl: string | null;
  mediaPath: string | null;
  mediaType: string | null;
  likes: number;
  likedByMe: boolean;
  comments: number;
  shares: number;
};

type RoomItem = {
  id: string;
  name: string;
  description: string | null;
  imageUrl: string | null;
  people: number;
  maxParticipants: number | null;
  status: "Live now" | "Upcoming" | "Active";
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

type CommentNode = CommentItem & { children: CommentNode[] };

type ShareDestinationMode = "menu" | "room" | "message";

type DirectShareTarget = {
  chatId: string;
  userId: string;
  name: string;
  username: string | null;
  avatarUrl: string | null;
};

type OrganizationProfileTab = "Posts" | "Rooms" | "About";

function safeString(value: unknown, fallback = "") {
  return typeof value === "string" && value.trim() ? value.trim() : fallback;
}

function parseDate(value: unknown) {
  if (typeof value !== "string") return 0;
  const ts = Date.parse(value);
  return Number.isNaN(ts) ? 0 : ts;
}

function relativeTime(value: string) {
  const ts = parseDate(value);
  if (!ts) return "";
  const diff = Math.max(0, Date.now() - ts);
  const minute = 60_000;
  const hour = 60 * minute;
  const day = 24 * hour;
  if (diff < minute) return "now";
  if (diff < hour) return `${Math.floor(diff / minute)}m`;
  if (diff < day) return `${Math.floor(diff / hour)}h`;
  return new Date(ts).toLocaleDateString([], {
    day: "numeric",
    month: "short",
  });
}

function roomStatus(row: any): RoomItem["status"] {
  const start = parseDate(row.start_time);
  if (start && start > Date.now()) return "Upcoming";
  // The LIVE status is assigned separately, and only after the strict
  // Discovery activity + visibility + schedule + capacity checks succeed.
  return "Active";
}

function isEligibleForOrganizationLive(row: any, currentParticipants: number) {
  const now = Date.now();
  if (row.status !== "active") return false;
  if (row.visibility !== "public") return false;
  const start = parseDate(row.start_time);
  if (!start || start > now) return false;
  const expires = parseDate(row.expires_at);
  if (row.room_type !== "permanent" && expires && expires <= now) {
    return false;
  }
  const maximum = Number(row.max_participants ?? 0);
  if (
    Number.isFinite(maximum) &&
    maximum > 0 &&
    currentParticipants >= maximum
  ) {
    return false;
  }
  return true;
}

function formatRoomOccupancy(
  current: number,
  maximum: number | null | undefined,
) {
  const count = Math.max(0, Number(current || 0));
  const limit = Number(maximum ?? 0);
  return `${Math.floor(count)}/${Number.isFinite(limit) && limit > 0 ? Math.floor(limit) : "∞"}`;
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

function storagePathFromValue(value: string, bucket: string) {
  if (!value) return "";
  const publicMarker = `/storage/v1/object/public/${bucket}/`;
  const signMarker = `/storage/v1/object/sign/${bucket}/`;
  if (value.includes(publicMarker))
    return decodeURIComponent(value.split(publicMarker)[1] || "");
  if (value.includes(signMarker))
    return decodeURIComponent(value.split(signMarker)[1]?.split("?")[0] || "");
  return value;
}

async function resolvePrivateUrl(bucket: string, rawValue: string | null) {
  if (!rawValue) return null;
  const clean = storagePathFromValue(rawValue, bucket);
  if (/^https?:\/\//i.test(clean)) return clean;
  const cacheKey = `${bucket}:${clean}`;
  const cached = imageCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now() + 30_000) return cached.url;
  const { data, error } = await supabase.storage
    .from(bucket)
    .createSignedUrl(clean, SIGNED_URL_SECONDS);
  const url = error ? null : data?.signedUrl || null;
  imageCache.set(cacheKey, {
    url,
    expiresAt: Date.now() + SIGNED_URL_SECONDS * 1000,
  });
  return url;
}

async function uploadLocalFile(
  bucket: string,
  path: string,
  uri: string,
  contentType: string,
) {
  const file = new File(uri);
  const arrayBuffer = await file.arrayBuffer();
  const { error } = await supabase.storage
    .from(bucket)
    .upload(path, arrayBuffer, {
      contentType,
      upsert: false,
      cacheControl: "3600",
    });
  if (error) throw error;
  return path;
}

function mediaExtension(path: string | null, type: string | null) {
  const p = (path || "").split("?")[0].split("/").pop() || "";
  const ext = p.includes(".") ? p.split(".").pop() : "";
  if (ext) return ext.toLowerCase();
  if (type?.toLowerCase().includes("video")) return "mp4";
  if (type?.toLowerCase().includes("png")) return "png";
  return "jpg";
}

async function copyMediaToStorage(
  sourceUrl: string | null,
  sourcePath: string | null,
  sourceBucket: string,
  destinationBucket: string,
  destinationPath: string,
  contentType: string | null,
) {
  let arrayBuffer: ArrayBuffer;
  const candidate = sourceUrl || sourcePath || "";
  if (/^https?:\/\//i.test(candidate)) {
    const response = await fetch(candidate);
    if (!response.ok) throw new Error("The media could not be downloaded.");
    arrayBuffer = await response.arrayBuffer();
  } else {
    const { data, error } = await supabase.storage
      .from(sourceBucket)
      .download(storagePathFromValue(candidate, sourceBucket));
    if (error || !data)
      throw error || new Error("The media could not be read.");
    arrayBuffer = await data.arrayBuffer();
  }
  const { error } = await supabase.storage
    .from(destinationBucket)
    .upload(destinationPath, arrayBuffer, {
      contentType: contentType || "application/octet-stream",
      upsert: false,
      cacheControl: "3600",
    });
  if (error) throw error;
  return destinationPath;
}

export default function OrganizationProfileScreen() {
  const { session } = useAuth();
  const colorScheme = useColorScheme();
  const { width } = useWindowDimensions();
  const params = useLocalSearchParams<{ id?: string | string[] }>();
  const organizationId = Array.isArray(params.id) ? params.id[0] : params.id;
  const colors: ThemeColors =
    colorScheme === "dark"
      ? themes.electricAzure.dark
      : themes.electricAzure.light;
  const isDark = colorScheme === "dark";
  const currentUserId = session?.userId ?? null;
  const horizontalPadding = Math.max(18, Math.min(28, width * 0.06));

  const [organization, setOrganization] = useState<Organization | null>(null);
  const [logoUrl, setLogoUrl] = useState<string | null>(null);
  const [followers, setFollowers] = useState(0);
  const [posts, setPosts] = useState<PostItem[]>([]);
  const [rooms, setRooms] = useState<RoomItem[]>([]);
  const [isFollowing, setIsFollowing] = useState(false);
  const [isOwner, setIsOwner] = useState(false);
  const [activeTab, setActiveTab] = useState<OrganizationProfileTab>("Posts");
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const [commentModalPostId, setCommentModalPostId] = useState<string | null>(
    null,
  );
  const [commentText, setCommentText] = useState("");
  const [commentLoading, setCommentLoading] = useState(false);
  const [commentSubmitting, setCommentSubmitting] = useState(false);
  const [postComments, setPostComments] = useState<CommentItem[]>([]);
  const [replyTarget, setReplyTarget] = useState<CommentItem | null>(null);
  const [editingCommentId, setEditingCommentId] = useState<string | null>(null);

  const [shareModalPostId, setShareModalPostId] = useState<string | null>(null);
  const [shareMode, setShareMode] = useState<ShareDestinationMode>("menu");
  const [shareRooms, setShareRooms] = useState<RoomItem[]>([]);
  const [directShareTargets, setDirectShareTargets] = useState<
    DirectShareTarget[]
  >([]);
  const [shareDestinationLoading, setShareDestinationLoading] = useState(false);
  const [shareSubmitting, setShareSubmitting] = useState(false);

  const [moreVisible, setMoreVisible] = useState(false);
  const [postMenuId, setPostMenuId] = useState<string | null>(null);
  const [messageLoading, setMessageLoading] = useState(false);

  const [editVisible, setEditVisible] = useState(false);
  const [editName, setEditName] = useState("");
  const [editUsername, setEditUsername] = useState("");
  const [editDescription, setEditDescription] = useState("");
  const [editCity, setEditCity] = useState("");
  const [editWebsite, setEditWebsite] = useState("");
  const [editLogoUri, setEditLogoUri] = useState<string | null>(null);
  const [editSaving, setEditSaving] = useState(false);

  const [addPostVisible, setAddPostVisible] = useState(false);
  const [newPostText, setNewPostText] = useState("");
  const [newPostImage, setNewPostImage] = useState<{
    uri: string;
    mimeType: string;
  } | null>(null);
  const [addingPost, setAddingPost] = useState(false);

  const navigateBack = useCallback(() => {
    if (router.canGoBack()) router.back();
    else router.replace("/(app)/(tabs)/for-you");
  }, []);

  useFocusEffect(
    useCallback(() => {
      if (Platform.OS !== "android") return undefined;
      const subscription = BackHandler.addEventListener(
        "hardwareBackPress",
        () => {
          navigateBack();
          return true;
        },
      );
      return () => subscription.remove();
    }, [navigateBack]),
  );

  const loadProfile = useCallback(
    async (showRefresh = false) => {
      if (!organizationId || !currentUserId) {
        setLoading(false);
        return;
      }
      const cached = organizationCache.get(organizationId);
      if (cached) {
        setOrganization(cached.value.organization);
        setLogoUrl(cached.value.logoUrl);
        setFollowers(cached.value.followers);
        setPosts(cached.value.posts);
        setRooms(cached.value.rooms);
        setIsOwner(cached.value.organization.ownerId === currentUserId);
        setLoading(false);
      } else if (!showRefresh) {
        setLoading(true);
      }
      if (showRefresh) setRefreshing(true);

      try {
        const { data: orgRow, error: orgError } = await supabase
          .from("organizations")
          .select(
            "id,name,username,description,logo_url,city,website_url,is_verified,owner_id,status",
          )
          .eq("id", organizationId)
          .eq("status", "active")
          .maybeSingle();
        if (orgError) throw orgError;
        if (!orgRow) throw new Error("Organization not found.");

        const org: Organization = {
          id: String(orgRow.id),
          name: safeString(orgRow.name, "Organization"),
          username: orgRow.username ? String(orgRow.username) : null,
          description: orgRow.description ? String(orgRow.description) : null,
          logoUrl: orgRow.logo_url ? String(orgRow.logo_url) : null,
          city: orgRow.city ? String(orgRow.city) : null,
          websiteUrl: orgRow.website_url ? String(orgRow.website_url) : null,
          verified: Boolean(orgRow.is_verified),
          ownerId: String(orgRow.owner_id),
          status: String(orgRow.status),
        };
        setOrganization(org);
        setIsOwner(org.ownerId === currentUserId);

        const [
          logo,
          followerCount,
          followState,
          postsResult,
          membershipResult,
        ] = await Promise.all([
          resolvePrivateUrl(PROFILE_BUCKET, org.logoUrl),
          supabase
            .from("user_follows")
            .select("id", { count: "exact", head: true })
            .eq("followed_organization_id", org.id),
          supabase
            .from("user_follows")
            .select("id")
            .eq("follower_id", currentUserId)
            .eq("followed_organization_id", org.id)
            .maybeSingle(),
          supabase
            .from("posts")
            .select(
              "id,author_user_id,author_organization_id,room_id,topic_id,body,visibility,created_at,updated_at",
              { count: "exact" },
            )
            .eq("author_organization_id", org.id)
            .eq("visibility", "public")
            .order("created_at", { ascending: false })
            .limit(30),
          supabase
            .from("organization_members")
            .select("user_id,role")
            .eq("organization_id", org.id)
            .eq("user_id", currentUserId)
            .maybeSingle(),
        ]);
        setLogoUrl(logo);
        setFollowers(followerCount.count ?? 0);
        setIsFollowing(Boolean(followState.data));
        setIsOwner(String(org.ownerId) === currentUserId);

        if (postsResult.error) throw postsResult.error;
        const postRows = (postsResult.data ?? []) as any[];
        const postIds = postRows.map((row) => String(row.id));
        const hiddenResult = await supabase
          .from("post_hides")
          .select("post_id")
          .eq("user_id", currentUserId);
        const hiddenIds = new Set(
          (hiddenResult.data ?? []).map((row: any) => String(row.post_id)),
        );

        const [reactionRows, commentCountRows, shareCountRows, mediaRows] =
          postIds.length
            ? await Promise.all([
                supabase
                  .from("post_reactions")
                  .select("post_id,user_id,reaction_type")
                  .in("post_id", postIds),
                supabase
                  .from("comments")
                  .select("id,post_id")
                  .in("post_id", postIds),
                supabase
                  .from("post_shares")
                  .select("post_id")
                  .in("post_id", postIds),
                supabase
                  .from("post_media")
                  .select("post_id,media_url,media_type,sort_order")
                  .in("post_id", postIds)
                  .order("sort_order", { ascending: true }),
              ])
            : [{ data: [] }, { data: [] }, { data: [] }, { data: [] }];

        const likes = new Map<string, number>();
        const liked = new Set<string>();
        (reactionRows.data ?? []).forEach((row: any) => {
          if (String(row.reaction_type) !== "like") return;
          const id = String(row.post_id);
          likes.set(id, (likes.get(id) ?? 0) + 1);
          if (String(row.user_id) === currentUserId) liked.add(id);
        });
        const comments = new Map<string, number>();
        (commentCountRows.data ?? []).forEach((row: any) => {
          const id = String(row.post_id);
          comments.set(id, (comments.get(id) ?? 0) + 1);
        });
        const shares = new Map<string, number>();
        (shareCountRows.data ?? []).forEach((row: any) => {
          const id = String(row.post_id);
          shares.set(id, (shares.get(id) ?? 0) + 1);
        });
        const mediaMap = new Map<string, any>();
        (mediaRows.data ?? []).forEach((row: any) => {
          if (!mediaMap.has(String(row.post_id)))
            mediaMap.set(String(row.post_id), row);
        });

        const visiblePosts = postRows.filter(
          (row) => !hiddenIds.has(String(row.id)),
        );
        const postItems: PostItem[] = await Promise.all(
          visiblePosts.map(async (row) => {
            const media = mediaMap.get(String(row.id));
            return {
              id: String(row.id),
              body: safeString(row.body),
              roomId: row.room_id ? String(row.room_id) : null,
              topicId: row.topic_id ? String(row.topic_id) : null,
              visibility: safeString(row.visibility, "public"),
              createdAt: String(row.created_at),
              mediaPath: media?.media_url ? String(media.media_url) : null,
              mediaType: media?.media_type ? String(media.media_type) : null,
              mediaUrl: media?.media_url
                ? await resolvePrivateUrl(
                    PROFILE_BUCKET,
                    String(media.media_url),
                  )
                : null,
              likes: likes.get(String(row.id)) ?? 0,
              likedByMe: liked.has(String(row.id)),
              comments: comments.get(String(row.id)) ?? 0,
              shares: shares.get(String(row.id)) ?? 0,
            };
          }),
        );

        const linkedRoomIds = Array.from(
          new Set(
            postItems.map((post) => post.roomId).filter(Boolean) as string[],
          ),
        );
        const [ownerRoomsResult, linkedRoomsResult, membershipRows] =
          await Promise.all([
            supabase
              .from("rooms")
              .select(
                "id,name,description,image_url,status,visibility,room_type,start_time,expires_at,current_participants,max_participants,creator_id",
              )
              .eq("creator_id", org.ownerId)
              .order("created_at", { ascending: false })
              .limit(20),
            linkedRoomIds.length
              ? supabase
                  .from("rooms")
                  .select(
                    "id,name,description,image_url,status,visibility,room_type,start_time,expires_at,current_participants,max_participants,creator_id",
                  )
                  .in("id", linkedRoomIds)
              : Promise.resolve({ data: [], error: null } as any),
            supabase
              .from("room_members")
              .select("room_id,status")
              .eq("user_id", currentUserId),
          ]);
        if (ownerRoomsResult.error) throw ownerRoomsResult.error;
        if (linkedRoomsResult.error) throw linkedRoomsResult.error;
        const memberMap = new Map<string, string>();
        (membershipRows.data ?? []).forEach((row: any) =>
          memberMap.set(String(row.room_id), String(row.status || "active")),
        );
        const roomRows = new Map<string, any>();
        [
          ...(ownerRoomsResult.data ?? []),
          ...(linkedRoomsResult.data ?? []),
        ].forEach((row: any) => roomRows.set(String(row.id), row));
        const roomIds = Array.from(roomRows.keys());
        const roomMemberCountsResult = roomIds.length
          ? await supabase
              .from("room_members")
              .select("room_id,user_id,status")
              .in("room_id", roomIds)
          : ({ data: [], error: null } as any);
        if (roomMemberCountsResult.error) throw roomMemberCountsResult.error;
        const roomPeople = new Map<string, number>();
        (roomMemberCountsResult.data ?? []).forEach((row: any) => {
          if (String(row.status || "active") !== "active") return;
          const id = String(row.room_id);
          roomPeople.set(id, (roomPeople.get(id) ?? 0) + 1);
        });
        const roomRowsArray = Array.from(roomRows.values());
        const participantCountByRoom = new Map<string, number>();
        await Promise.all(
          roomIds.map(async (roomId) => {
            try {
              const { data, error } = await (supabase as any).rpc(
                "get_room_participant_count",
                { p_room_id: roomId },
              );
              if (!error && Number.isFinite(Number(data))) {
                participantCountByRoom.set(roomId, Number(data));
              }
            } catch {
              // Use the already-loaded active room_members count below for
              // display; limited rooms fail closed for LIVE when RPC is absent.
            }
          }),
        );
        const getCurrentRoomPeople = (row: any) => {
          const id = String(row.id);
          return (
            participantCountByRoom.get(id) ??
            roomPeople.get(id) ??
            Number(row.current_participants || 0)
          );
        };
        const liveCandidateIds = roomRowsArray
          .filter((row: any) =>
            isEligibleForOrganizationLive(row, getCurrentRoomPeople(row)),
          )
          .map((row: any) => String(row.id))
          .filter(Boolean);
        let strictLiveIds = new Set<string>();
        if (liveCandidateIds.length) {
          try {
            const { data, error } = await (supabase as any).rpc(
              "get_discover_live_rooms",
              { p_room_ids: liveCandidateIds },
            );
            if (error) {
              console.warn(
                "[1Go Organization Profile] Strict live-room check unavailable:",
                error.message,
              );
            } else {
              strictLiveIds = new Set(
                ((data ?? []) as Array<Record<string, unknown>>)
                  .map((row) => String(row.room_id ?? row.id ?? ""))
                  .filter(Boolean),
              );
            }
          } catch (liveError) {
            console.warn(
              "[1Go Organization Profile] Strict live-room check failed:",
              liveError,
            );
          }
        }
        const roomItems: RoomItem[] = await Promise.all(
          roomRowsArray.map(async (row: any) => {
            const id = String(row.id);
            const people = getCurrentRoomPeople(row);
            const maxValue = Number(row.max_participants ?? 0);
            const maxParticipants =
              Number.isFinite(maxValue) && maxValue > 0 ? maxValue : null;
            const hasVerifiedCapacity =
              maxParticipants === null || participantCountByRoom.has(id);
            const hasCapacity =
              maxParticipants === null ||
              (hasVerifiedCapacity && people < maxParticipants);
            const isStrictlyLive =
              strictLiveIds.has(id) &&
              hasCapacity &&
              isEligibleForOrganizationLive(row, people);
            return {
              id,
              name: safeString(row.name, "Room"),
              description: row.description ? String(row.description) : null,
              imageUrl: row.image_url
                ? await resolvePrivateUrl(ROOM_BUCKET, String(row.image_url))
                : null,
              people,
              maxParticipants,
              status: isStrictlyLive ? "Live now" : roomStatus(row),
              isMember: memberMap.get(id) === "active",
            };
          }),
        );

        const value = {
          organization: org,
          logoUrl: logo,
          followers: followerCount.count ?? 0,
          posts: postItems,
          rooms: roomItems,
        };
        organizationCache.set(org.id, { value, savedAt: Date.now() });
        setPosts(postItems);
        setRooms(roomItems);
        if (membershipResult.data?.user_id && org.ownerId !== currentUserId) {
          // The organization owner is the only person who receives management controls.
          // A secondary/member profile remains interaction-only by product rule.
        }
      } catch (error: any) {
        console.error("[1Go Organization Profile] Load failed:", error);
        if (!organizationId || !organizationCache.has(organizationId))
          Alert.alert(
            "Could not load organization",
            error?.message || "Please try again.",
          );
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [currentUserId, organizationId],
  );

  useEffect(() => {
    void loadProfile();
  }, [loadProfile]);

  const refresh = useCallback(() => void loadProfile(true), [loadProfile]);

  const updatePost = useCallback(
    (postId: string, updater: (current: PostItem) => PostItem) => {
      setPosts((current) =>
        current.map((post) => (post.id === postId ? updater(post) : post)),
      );
      if (!organizationId) return;
      const cached = organizationCache.get(organizationId);
      if (cached)
        organizationCache.set(organizationId, {
          value: {
            ...cached.value,
            posts: cached.value.posts.map((post) =>
              post.id === postId ? updater(post) : post,
            ),
          },
          savedAt: Date.now(),
        });
    },
    [organizationId],
  );

  const toggleFollow = useCallback(async () => {
    if (!currentUserId || !organization) return;
    const next = !isFollowing;
    setIsFollowing(next);
    setFollowers((value) => Math.max(0, value + (next ? 1 : -1)));
    try {
      if (next) {
        const { error } = await supabase.from("user_follows").insert({
          follower_id: currentUserId,
          followed_organization_id: organization.id,
        });
        if (error) throw error;
      } else {
        const { error } = await supabase
          .from("user_follows")
          .delete()
          .eq("follower_id", currentUserId)
          .eq("followed_organization_id", organization.id);
        if (error) throw error;
      }
    } catch (error: any) {
      setIsFollowing(!next);
      setFollowers((value) => Math.max(0, value + (next ? -1 : 1)));
      Alert.alert(
        "Could not update follow",
        error?.message || "Please try again.",
      );
    }
  }, [currentUserId, isFollowing, organization]);

  const messageOrganization = useCallback(async () => {
    if (
      !organization?.ownerId ||
      !currentUserId ||
      organization.ownerId === currentUserId ||
      messageLoading
    )
      return;
    setMessageLoading(true);
    try {
      const { data, error } = await supabase.rpc("get_or_create_direct_chat", {
        target_user_id: organization.ownerId,
      });
      if (error) throw error;

      const chatId =
        typeof data === "string"
          ? data.trim()
          : data && typeof data.id === "string"
            ? data.id.trim()
            : null;

      if (!chatId)
        throw new Error("No private chat ID was returned by the database.");

      router.push({
        pathname: "/(app)/chat/[id]",
        params: { id: chatId },
      });
    } catch (error) {
      console.error(
        "[1Go Organization Profile] Failed to open message:",
        error,
      );
      Alert.alert(
        "Unable to open conversation",
        error instanceof Error ? error.message : "Please try again.",
      );
    } finally {
      setMessageLoading(false);
    }
  }, [currentUserId, messageLoading, organization]);

  const openComments = useCallback(
    async (postId: string) => {
      if (!currentUserId) return;
      setCommentModalPostId(postId);
      setReplyTarget(null);
      setEditingCommentId(null);
      setCommentText("");
      setPostComments([]);
      setCommentLoading(true);
      try {
        const { data: commentRows, error: commentError } = await supabase
          .from("comments")
          .select(
            "id,post_id,author_id,body,parent_comment_id,created_at,updated_at",
          )
          .eq("post_id", postId)
          .order("created_at", { ascending: true });
        if (commentError) throw commentError;

        const rows = commentRows ?? [];
        const authorIds = Array.from(
          new Set(rows.map((row: any) => String(row.author_id))),
        );

        let profiles: any[] = [];
        if (authorIds.length) {
          const { data, error } = await supabase
            .from("profiles")
            .select("id,display_name,username,profile_photo_url")
            .in("id", authorIds);
          if (!error) profiles = data ?? [];
        }

        // Comment likes are optional here. A missing/out-of-date reaction table
        // must never prevent the comment sheet itself from opening.
        let reactionRows: any[] = [];
        if (rows.length) {
          const { data, error } = await supabase
            .from("comment_reactions")
            .select("comment_id,user_id,reaction_type")
            .in(
              "comment_id",
              rows.map((row: any) => String(row.id)),
            );
          if (!error) reactionRows = data ?? [];
        }

        const profileMap = new Map(
          profiles.map((row: any) => [String(row.id), row]),
        );
        const likeCounts = new Map<string, number>();
        const likedByMe = new Set<string>();
        reactionRows.forEach((row: any) => {
          if (String(row.reaction_type) !== "like") return;
          const id = String(row.comment_id);
          likeCounts.set(id, (likeCounts.get(id) ?? 0) + 1);
          if (String(row.user_id) === currentUserId) likedByMe.add(id);
        });

        const resolved = await Promise.all(
          rows.map(async (row: any) => {
            const author = profileMap.get(String(row.author_id));
            const rawAvatar = author?.profile_photo_url
              ? String(author.profile_photo_url)
              : null;
            return {
              id: String(row.id),
              postId: String(row.post_id),
              authorId: String(row.author_id),
              authorName: safeString(author?.display_name, "User"),
              authorUsername: author?.username ? String(author.username) : null,
              avatarUrl: rawAvatar
                ? await resolvePrivateUrl(PROFILE_BUCKET, rawAvatar)
                : null,
              body: safeString(row.body),
              createdAt: String(row.created_at),
              parentCommentId: row.parent_comment_id
                ? String(row.parent_comment_id)
                : null,
              likes: likeCounts.get(String(row.id)) ?? 0,
              likedByMe: likedByMe.has(String(row.id)),
            } satisfies CommentItem;
          }),
        );

        setPostComments(resolved);
      } catch (error) {
        console.error("[1Go Organization Profile] Comments failed:", error);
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
      } else {
        const { error } = await supabase.from("comments").insert({
          post_id: commentModalPostId,
          author_id: currentUserId,
          body,
          parent_comment_id: replyTarget?.id ?? null,
        });
        if (error) throw error;
        updatePost(commentModalPostId, (post) => ({
          ...post,
          comments: post.comments + 1,
        }));
      }
      setCommentText("");
      setReplyTarget(null);
      setEditingCommentId(null);
      await openComments(commentModalPostId);
    } catch (error: any) {
      Alert.alert(
        "Comment action failed",
        error?.message || "Please try again.",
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
    openComments,
    replyTarget?.id,
    updatePost,
  ]);

  const toggleCommentLike = useCallback(
    async (comment: CommentItem) => {
      if (!currentUserId) return;
      const nextLiked = !comment.likedByMe;
      setPostComments((current) =>
        current.map((item) =>
          item.id === comment.id
            ? {
                ...item,
                likedByMe: nextLiked,
                likes: Math.max(0, item.likes + (nextLiked ? 1 : -1)),
              }
            : item,
        ),
      );
      try {
        if (nextLiked) {
          const { error } = await supabase.from("comment_reactions").insert({
            comment_id: comment.id,
            user_id: currentUserId,
            reaction_type: "like",
          });
          if (error) throw error;
        } else {
          const { error } = await supabase
            .from("comment_reactions")
            .delete()
            .eq("comment_id", comment.id)
            .eq("user_id", currentUserId);
          if (error) throw error;
        }
      } catch (error: any) {
        setPostComments((current) =>
          current.map((item) =>
            item.id === comment.id
              ? { ...item, likedByMe: comment.likedByMe, likes: comment.likes }
              : item,
          ),
        );
        Alert.alert(
          "Could not update like",
          error?.message || "Please try again.",
        );
      }
    },
    [currentUserId],
  );

  const reportComment = useCallback(
    async (comment: CommentItem) => {
      if (!currentUserId) return;
      const reasons = [
        "Spam",
        "Harassment or bullying",
        "Inappropriate content",
        "Other",
      ];
      Alert.alert("Report comment", "Why are you reporting this comment?", [
        ...reasons.map((reason) => ({
          text: reason,
          onPress: async () => {
            const { error } = await supabase.from("reports").insert({
              reporter_id: currentUserId,
              comment_id: comment.id,
              reason,
            });
            if (error) Alert.alert("Report failed", error.message);
            else Alert.alert("Report submitted", "Thanks. We will review it.");
          },
        })),
        { text: "Cancel", style: "cancel" },
      ]);
    },
    [currentUserId],
  );

  const editComment = useCallback((comment: CommentItem) => {
    setEditingCommentId(comment.id);
    setReplyTarget(null);
    setCommentText(comment.body);
  }, []);

  const deleteComment = useCallback(
    (comment: CommentItem) => {
      Alert.alert(
        "Delete comment?",
        "This comment will be removed from the conversation.",
        [
          { text: "Cancel", style: "cancel" },
          {
            text: "Delete",
            style: "destructive",
            onPress: async () => {
              const { error } = await supabase
                .from("comments")
                .delete()
                .eq("id", comment.id)
                .eq("author_id", currentUserId ?? "");
              if (error) Alert.alert("Could not delete comment", error.message);
              else if (commentModalPostId) {
                updatePost(commentModalPostId, (post) => ({
                  ...post,
                  comments: Math.max(0, post.comments - 1),
                }));
                await openComments(commentModalPostId);
              }
            },
          },
        ],
      );
    },
    [commentModalPostId, currentUserId, openComments, updatePost],
  );

  const commentActions = useCallback(
    (comment: CommentItem) => {
      const own = comment.authorId === currentUserId;
      const buttons: any[] = [
        {
          text: "Reply",
          onPress: () => {
            setReplyTarget(comment);
            setEditingCommentId(null);
          },
        },
        {
          text: comment.likedByMe ? "Unlike" : "Like",
          onPress: () => void toggleCommentLike(comment),
        },
      ];
      if (own) {
        buttons.push({ text: "Edit", onPress: () => editComment(comment) });
        buttons.push({
          text: "Delete",
          style: "destructive",
          onPress: () => deleteComment(comment),
        });
      } else {
        buttons.push({
          text: "Report",
          onPress: () => void reportComment(comment),
        });
      }
      buttons.push({ text: "Cancel", style: "cancel" });
      Alert.alert("Comment options", undefined, buttons);
    },
    [
      currentUserId,
      deleteComment,
      editComment,
      reportComment,
      toggleCommentLike,
    ],
  );

  const commentTree = useMemo(
    () => buildCommentTree(postComments),
    [postComments],
  );

  const togglePostLike = useCallback(
    async (post: PostItem) => {
      if (!currentUserId) return;
      const next = !post.likedByMe;
      updatePost(post.id, (current) => ({
        ...current,
        likedByMe: next,
        likes: Math.max(0, current.likes + (next ? 1 : -1)),
      }));
      try {
        if (next) {
          const { error } = await supabase.from("post_reactions").insert({
            post_id: post.id,
            user_id: currentUserId,
            reaction_type: "like",
          });
          if (error) throw error;
        } else {
          const { error } = await supabase
            .from("post_reactions")
            .delete()
            .eq("post_id", post.id)
            .eq("user_id", currentUserId);
          if (error) throw error;
        }
      } catch (error: any) {
        updatePost(post.id, (current) => ({
          ...current,
          likedByMe: post.likedByMe,
          likes: post.likes,
        }));
        Alert.alert(
          "Could not update like",
          error?.message || "Please try again.",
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
      if (error) Alert.alert("Could not hide post", error.message);
      else setPosts((current) => current.filter((item) => item.id !== post.id));
    },
    [currentUserId],
  );

  const reportPost = useCallback(
    (post: PostItem) => {
      if (!currentUserId) return;
      Alert.alert("Report post", "Why are you reporting this post?", [
        ...[
          "Spam",
          "Harassment or bullying",
          "Inappropriate content",
          "Other",
        ].map((reason) => ({
          text: reason,
          onPress: async () => {
            const { error } = await supabase
              .from("reports")
              .insert({ reporter_id: currentUserId, post_id: post.id, reason });
            if (error) Alert.alert("Report failed", error.message);
            else Alert.alert("Report submitted", "Thanks. We will review it.");
          },
        })),
        { text: "Cancel", style: "cancel" },
      ]);
    },
    [currentUserId],
  );

  const deletePost = useCallback(
    (post: PostItem) => {
      Alert.alert(
        "Delete post?",
        "This organization post will be permanently removed.",
        [
          { text: "Cancel", style: "cancel" },
          {
            text: "Delete",
            style: "destructive",
            onPress: async () => {
              if (!organization) return;
              const { error } = await supabase
                .from("posts")
                .delete()
                .eq("id", post.id)
                .eq("author_organization_id", organization.id);
              if (error) Alert.alert("Could not delete post", error.message);
              else
                setPosts((current) =>
                  current.filter((item) => item.id !== post.id),
                );
            },
          },
        ],
      );
    },
    [organization],
  );

  const postOptions = useCallback(
    (post: PostItem) => {
      const own = isOwner;
      Alert.alert("Post options", undefined, [
        own
          ? {
              text: "Delete post",
              style: "destructive",
              onPress: () => deletePost(post),
            }
          : { text: "Report post", onPress: () => reportPost(post) },
        { text: "Hide post", onPress: () => void hidePost(post) },
        { text: "Cancel", style: "cancel" },
      ]);
    },
    [deletePost, hidePost, isOwner, reportPost],
  );

  const openShare = useCallback((post: PostItem) => {
    setShareModalPostId(post.id);
    setShareMode("menu");
    setShareRooms([]);
    setDirectShareTargets([]);
  }, []);

  const closeShare = useCallback(() => {
    setShareModalPostId(null);
    setShareMode("menu");
    setShareRooms([]);
    setDirectShareTargets([]);
    setShareSubmitting(false);
  }, []);

  const recordShare = useCallback(
    async (postId: string) => {
      if (!currentUserId) return;
      const { error } = await supabase
        .from("post_shares")
        .insert({ post_id: postId, user_id: currentUserId });
      if (!error)
        updatePost(postId, (post) => ({ ...post, shares: post.shares + 1 }));
    },
    [currentUserId, updatePost],
  );

  const getPostLink = useCallback(
    (postId: string) => {
      const base = ExpoLinking.createURL("/organization-profile");
      return `${base}?id=${encodeURIComponent(organizationId || "")}&post=${encodeURIComponent(postId)}`;
    },
    [organizationId],
  );

  const shareAsPost = useCallback(
    async (post: PostItem) => {
      if (!currentUserId || shareSubmitting || !post) return;
      setShareSubmitting(true);
      try {
        const { data: inserted, error } = await supabase
          .from("posts")
          .insert({
            author_user_id: currentUserId,
            body: post.body,
            room_id: post.roomId,
            topic_id: post.topicId,
            visibility: "public",
          })
          .select("id")
          .single();
        if (error) throw error;
        if (post.mediaPath) {
          const ext = mediaExtension(post.mediaPath, post.mediaType);
          const newPath = `posts/${currentUserId}/shared-org-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
          const copied = await copyMediaToStorage(
            post.mediaUrl,
            post.mediaPath,
            PROFILE_BUCKET,
            PROFILE_BUCKET,
            newPath,
            post.mediaType,
          );
          const { error: mediaError } = await supabase
            .from("post_media")
            .insert({
              post_id: inserted.id,
              media_url: copied,
              media_type: post.mediaType || "image",
              sort_order: 0,
            });
          if (mediaError) throw mediaError;
        }
        await recordShare(post.id);
        closeShare();
        Alert.alert("Shared", "The post was added to your profile.");
      } catch (error: any) {
        Alert.alert(
          "Could not share post",
          error?.message || "Please try again.",
        );
      } finally {
        setShareSubmitting(false);
      }
    },
    [closeShare, currentUserId, recordShare, shareSubmitting],
  );

  const loadShareRooms = useCallback(async () => {
    if (!currentUserId) return;
    setShareDestinationLoading(true);
    try {
      const { data: memberships, error: memberError } = await supabase
        .from("room_members")
        .select("room_id,status")
        .eq("user_id", currentUserId);
      if (memberError) throw memberError;
      const ids = (memberships ?? [])
        .filter((row: any) => String(row.status ?? "active") === "active")
        .map((row: any) => String(row.room_id));
      if (!ids.length) {
        setShareRooms([]);
        return;
      }
      const { data, error } = await supabase
        .from("rooms")
        .select(
          "id,name,description,image_url,status,visibility,room_type,start_time,expires_at,current_participants,max_participants",
        )
        .in("id", ids)
        .order("current_participants", { ascending: false });
      if (error) throw error;
      const list: RoomItem[] = await Promise.all(
        (data ?? []).map(async (row: any) => ({
          id: String(row.id),
          name: safeString(row.name, "Room"),
          description: row.description ? String(row.description) : null,
          imageUrl: row.image_url
            ? await resolvePrivateUrl(ROOM_BUCKET, String(row.image_url))
            : null,
          people: Number(row.current_participants || 0),
          maxParticipants: Number(row.max_participants || 0) || null,
          status: roomStatus(row),
          isMember: true,
        })),
      );
      setShareRooms(list);
    } catch (error: any) {
      Alert.alert(
        "Could not load rooms",
        error?.message || "Please try again.",
      );
    } finally {
      setShareDestinationLoading(false);
    }
  }, [currentUserId]);

  const loadShareMessages = useCallback(async () => {
    if (!currentUserId) return;
    setShareDestinationLoading(true);
    try {
      const { data: memberships, error: memberError } = await supabase
        .from("private_chat_members")
        .select("chat_id")
        .eq("user_id", currentUserId);
      if (memberError) throw memberError;
      const chatIds = (memberships ?? []).map((row: any) =>
        String(row.chat_id),
      );
      if (!chatIds.length) {
        setDirectShareTargets([]);
        return;
      }
      const { data: participantRows, error: participantError } = await supabase
        .from("private_chat_members")
        .select("chat_id,user_id")
        .in("chat_id", chatIds);
      if (participantError) throw participantError;
      const otherUserIds = Array.from(
        new Set(
          (participantRows ?? [])
            .map((row: any) => String(row.user_id))
            .filter((id) => id !== currentUserId),
        ),
      );
      if (!otherUserIds.length) {
        setDirectShareTargets([]);
        return;
      }
      const { data: profiles, error: profileError } = await supabase
        .from("profiles")
        .select("id,display_name,username,profile_photo_url")
        .in("id", otherUserIds);
      if (profileError) throw profileError;
      const profileMap = new Map(
        (profiles ?? []).map((row: any) => [String(row.id), row]),
      );
      const targetByUser = new Map<string, DirectShareTarget>();
      (participantRows ?? []).forEach((row: any) => {
        const userId = String(row.user_id);
        if (userId === currentUserId || targetByUser.has(userId)) return;
        const person = profileMap.get(userId);
        if (!person) return;
        targetByUser.set(userId, {
          chatId: String(row.chat_id),
          userId,
          name: safeString(person.display_name, "User"),
          username: person.username ? String(person.username) : null,
          avatarUrl: person.profile_photo_url
            ? awaitableSigned(PROFILE_BUCKET, String(person.profile_photo_url))
            : null,
        });
      });
      const values = await Promise.all(
        Array.from(targetByUser.values()).map(async (target) => ({
          ...target,
          avatarUrl: target.avatarUrl
            ? await resolvePrivateUrl(PROFILE_BUCKET, target.avatarUrl)
            : null,
        })),
      );
      setDirectShareTargets(values);
    } catch (error: any) {
      Alert.alert(
        "Could not load messages",
        error?.message || "Please try again.",
      );
    } finally {
      setShareDestinationLoading(false);
    }
  }, [currentUserId]);

  const shareToRoom = useCallback(
    async (post: PostItem, room: RoomItem) => {
      if (!currentUserId || shareSubmitting) return;
      setShareSubmitting(true);
      try {
        let mediaUrl: string | null = null;
        let messageType = "text";
        if (post.mediaPath) {
          const ext = mediaExtension(post.mediaPath, post.mediaType);
          const newPath = `${room.id}/${currentUserId}/share-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
          mediaUrl = await copyMediaToStorage(
            post.mediaUrl,
            post.mediaPath,
            PROFILE_BUCKET,
            ROOM_BUCKET,
            newPath,
            post.mediaType,
          );
          messageType = post.mediaType?.toLowerCase().includes("video")
            ? "video"
            : "image";
        }
        const body = post.body || "Shared post";
        const { error } = await supabase.from("room_messages").insert({
          room_id: room.id,
          sender_id: currentUserId,
          message_type: messageType,
          message_body: body,
          media_url: mediaUrl,
        });
        if (error) throw error;
        await recordShare(post.id);
        closeShare();
        Alert.alert("Shared to room", `Sent to ${room.name}.`);
      } catch (error: any) {
        Alert.alert(
          "Could not share to room",
          error?.message || "Please try again.",
        );
      } finally {
        setShareSubmitting(false);
      }
    },
    [closeShare, currentUserId, recordShare, shareSubmitting],
  );

  const shareToMessage = useCallback(
    async (post: PostItem, target: DirectShareTarget) => {
      if (!currentUserId || shareSubmitting) return;
      setShareSubmitting(true);
      try {
        let mediaUrl: string | null = null;
        let messageType = "text";
        if (post.mediaPath) {
          const ext = mediaExtension(post.mediaPath, post.mediaType);
          const newPath = `${target.chatId}/${currentUserId}/share-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
          mediaUrl = await copyMediaToStorage(
            post.mediaUrl,
            post.mediaPath,
            PROFILE_BUCKET,
            PRIVATE_CHAT_BUCKET,
            newPath,
            post.mediaType,
          );
          messageType = post.mediaType?.toLowerCase().includes("video")
            ? "video"
            : "image";
        }
        const { error } = await supabase.from("private_messages").insert({
          chat_id: target.chatId,
          sender_id: currentUserId,
          message_type: messageType,
          message_body: post.body || "Shared post",
          media_url: mediaUrl,
        });
        if (error) throw error;
        await recordShare(post.id);
        closeShare();
        Alert.alert("Message sent", `Shared with ${target.name}.`);
      } catch (error: any) {
        Alert.alert(
          "Could not share to message",
          error?.message || "Please try again.",
        );
      } finally {
        setShareSubmitting(false);
      }
    },
    [closeShare, currentUserId, recordShare, shareSubmitting],
  );

  const copyPostLink = useCallback(
    async (post: PostItem) => {
      await Clipboard.setStringAsync(getPostLink(post.id));
      await recordShare(post.id);
      closeShare();
      Alert.alert("Link copied", "The post link is ready to share.");
    },
    [closeShare, getPostLink, recordShare],
  );

  const shareMore = useCallback(
    async (post: PostItem) => {
      try {
        const link = getPostLink(post.id);
        const result = await Share.share({
          message: `${post.body || "Shared post"}\n\n${link}`,
        });
        if (result.action !== Share.sharedAction) return;
        await recordShare(post.id);
        closeShare();
      } catch (error: any) {
        Alert.alert(
          "Could not share post",
          error?.message || "Please try again.",
        );
      }
    },
    [closeShare, getPostLink, recordShare],
  );

  const selectLogo = useCallback(async () => {
    const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!permission.granted) {
      Alert.alert(
        "Photos permission",
        "Photo access is required to select an organization logo.",
      );
      return;
    }
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ["images"] as any,
      allowsEditing: true,
      quality: 0.92,
    });
    if (!result.canceled && result.assets?.[0]?.uri)
      setEditLogoUri(result.assets[0].uri);
  }, []);

  const openEditOrganization = useCallback(() => {
    if (!organization || !isOwner) return;
    setEditName(organization.name);
    setEditUsername(organization.username ?? "");
    setEditDescription(organization.description ?? "");
    setEditCity(organization.city ?? "");
    setEditWebsite(organization.websiteUrl ?? "");
    setEditLogoUri(null);
    setEditVisible(true);
  }, [isOwner, organization]);

  const saveOrganization = useCallback(async () => {
    if (!organization || !currentUserId || !isOwner || editSaving) return;
    if (!editName.trim()) {
      Alert.alert("Name required", "Enter an organization name.");
      return;
    }
    setEditSaving(true);
    try {
      let logoPath = organization.logoUrl;
      if (editLogoUri) {
        logoPath = await uploadLocalFile(
          PROFILE_BUCKET,
          `organizations/${currentUserId}/logo-${Date.now()}.jpg`,
          editLogoUri,
          "image/jpeg",
        );
      }
      const { data, error } = await supabase
        .from("organizations")
        .update({
          name: editName.trim(),
          username: editUsername.trim() || null,
          description: editDescription.trim() || null,
          city: editCity.trim() || null,
          website_url: editWebsite.trim() || null,
          logo_url: logoPath,
          updated_at: new Date().toISOString(),
        })
        .eq("id", organization.id)
        .eq("owner_id", currentUserId)
        .select(
          "id,name,username,description,logo_url,city,website_url,is_verified,owner_id,status",
        )
        .single();
      if (error) throw error;
      const nextOrg: Organization = {
        id: String(data.id),
        name: safeString(data.name, "Organization"),
        username: data.username ? String(data.username) : null,
        description: data.description ? String(data.description) : null,
        logoUrl: data.logo_url ? String(data.logo_url) : null,
        city: data.city ? String(data.city) : null,
        websiteUrl: data.website_url ? String(data.website_url) : null,
        verified: Boolean(data.is_verified),
        ownerId: String(data.owner_id),
        status: String(data.status),
      };
      const resolvedLogo = await resolvePrivateUrl(
        PROFILE_BUCKET,
        nextOrg.logoUrl,
      );
      setOrganization(nextOrg);
      setLogoUrl(resolvedLogo);
      setEditVisible(false);
      Alert.alert(
        "Organization updated",
        "Your organization profile was updated successfully.",
      );
      organizationCache.delete(nextOrg.id);
      await loadProfile(true);
    } catch (error: any) {
      Alert.alert(
        "Could not save organization",
        error?.message || "Please try again.",
      );
    } finally {
      setEditSaving(false);
    }
  }, [
    currentUserId,
    editCity,
    editDescription,
    editLogoUri,
    editName,
    editSaving,
    editUsername,
    editWebsite,
    isOwner,
    loadProfile,
    organization,
  ]);

  const selectPostImage = useCallback(async () => {
    const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!permission.granted) {
      Alert.alert(
        "Photos permission",
        "Photo access is required to attach an image.",
      );
      return;
    }
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ["images"] as any,
      allowsEditing: false,
      quality: 0.92,
    });
    if (!result.canceled && result.assets?.[0]?.uri)
      setNewPostImage({
        uri: result.assets[0].uri,
        mimeType: result.assets[0].mimeType || "image/jpeg",
      });
  }, []);

  const publishOrganizationPost = useCallback(async () => {
    if (!organization || !currentUserId || !isOwner || addingPost) return;
    const body = newPostText.trim();
    if (!body && !newPostImage) {
      Alert.alert(
        "Add something first",
        "Write something or attach an image before publishing.",
      );
      return;
    }
    setAddingPost(true);
    try {
      const { data: inserted, error } = await supabase
        .from("posts")
        .insert({
          author_organization_id: organization.id,
          body: body || "",
          visibility: "public",
        })
        .select(
          "id,author_organization_id,room_id,topic_id,body,visibility,created_at,updated_at",
        )
        .single();
      if (error) throw error;
      if (newPostImage) {
        const ext = newPostImage.mimeType.includes("png") ? "png" : "jpg";
        const path = `posts/${currentUserId}/org-${organization.id}-${Date.now()}.${ext}`;
        const uploaded = await uploadLocalFile(
          PROFILE_BUCKET,
          path,
          newPostImage.uri,
          newPostImage.mimeType,
        );
        const { error: mediaError } = await supabase.from("post_media").insert({
          post_id: inserted.id,
          media_url: uploaded,
          media_type: newPostImage.mimeType,
          sort_order: 0,
        });
        if (mediaError) throw mediaError;
      }
      setNewPostText("");
      setNewPostImage(null);
      setAddPostVisible(false);
      organizationCache.delete(organization.id);
      await loadProfile(true);
      Alert.alert("Post published", "Your organization post is now live.");
    } catch (error: any) {
      Alert.alert(
        "Could not publish post",
        error?.message || "Please try again.",
      );
    } finally {
      setAddingPost(false);
    }
  }, [
    addingPost,
    currentUserId,
    isOwner,
    loadProfile,
    newPostImage,
    newPostText,
    organization,
  ]);

  const openOrganizationOptions = useCallback(() => {
    if (!organization) return;
    const options: any[] = [
      {
        text: "Share organization",
        onPress: async () => {
          const link = ExpoLinkingCreate(organization.id);
          const result = await Share.share({
            message: `${organization.name}\n${link}`,
          });
          if (result.action === Share.sharedAction)
            Alert.alert("Shared", "Organization profile shared.");
        },
      },
      {
        text: "Copy organization link",
        onPress: async () => {
          await Clipboard.setStringAsync(ExpoLinkingCreate(organization.id));
          Alert.alert(
            "Link copied",
            "The organization link is ready to share.",
          );
        },
      },
    ];
    if (!isOwner) {
      options.push({
        text: "Report organization",
        onPress: () => reportOrganization(),
      });
    } else {
      options.push({
        text: "Edit organization",
        onPress: openEditOrganization,
      });
      options.push({
        text: "Add post",
        onPress: () => setAddPostVisible(true),
      });
    }
    options.push({ text: "Cancel", style: "cancel" });
    Alert.alert("Organization options", undefined, options);
  }, [isOwner, openEditOrganization, organization]);

  const reportOrganization = useCallback(() => {
    if (!currentUserId || !organization) return;
    Alert.alert(
      "Report organization",
      "Why are you reporting this organization?",
      [
        ...[
          "Spam",
          "Harassment or bullying",
          "Inappropriate content",
          "Impersonation",
          "Other",
        ].map((reason) => ({
          text: reason,
          onPress: async () => {
            const { error } = await supabase.from("reports").insert({
              reporter_id: currentUserId,
              reason,
              description: `Organization:${organization.id}`,
            });
            if (error) Alert.alert("Report failed", error.message);
            else Alert.alert("Report submitted", "Thanks. We will review it.");
          },
        })),
        { text: "Cancel", style: "cancel" },
      ],
    );
  }, [currentUserId, organization]);

  const tabs: OrganizationProfileTab[] = ["Posts", "Rooms", "About"];

  const liveRooms = rooms.filter((room) => room.status === "Live now");
  const currentRoom = liveRooms[0] ?? null;

  if (loading && !organization) {
    return (
      <SafeAreaView
        style={[styles.safeArea, { backgroundColor: colors.background }]}
        edges={["top", "bottom"]}
      >
        <View style={styles.initialLoading}>
          <ActivityIndicator color={colors.primary} />
          <Text
            style={[styles.initialLoadingText, { color: colors.textSecondary }]}
          >
            Loading organization…
          </Text>
        </View>
      </SafeAreaView>
    );
  }

  if (!organization) {
    return (
      <SafeAreaView
        style={[styles.safeArea, { backgroundColor: colors.background }]}
        edges={["top", "bottom"]}
      >
        <View style={styles.initialLoading}>
          <Ionicons
            name="business-outline"
            size={46}
            color={colors.textSecondary}
          />
          <Text style={[styles.emptyTitle, { color: colors.textPrimary }]}>
            Organization unavailable
          </Text>
          <Pressable
            onPress={navigateBack}
            style={[styles.primaryButton, { backgroundColor: colors.primary }]}
          >
            <Text style={styles.primaryButtonText}>Go Back</Text>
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
      <View style={styles.flex}>
        <ScrollView
          style={styles.flex}
          showsVerticalScrollIndicator={false}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={refresh}
              tintColor={colors.primary}
            />
          }
          contentContainerStyle={{ paddingBottom: 105 }}
        >
          <View style={styles.coverContainer}>
            <View
              style={[
                styles.coverImage,
                {
                  backgroundColor: isDark
                    ? colors.surface
                    : colors.disabledBackground,
                },
              ]}
            >
              <View
                style={[
                  styles.coverGlowLarge,
                  {
                    backgroundColor: isDark
                      ? "rgba(0,153,255,0.12)"
                      : "rgba(0,153,255,0.08)",
                  },
                ]}
              />
              <View
                style={[
                  styles.coverGlowSmall,
                  {
                    backgroundColor: isDark
                      ? "rgba(0,204,153,0.12)"
                      : "rgba(0,204,153,0.08)",
                  },
                ]}
              />
              <Ionicons
                name="business-outline"
                size={34}
                color={colors.textSecondary}
              />
            </View>
            <Pressable
              onPress={navigateBack}
              style={[
                styles.coverBackButton,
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
              onPress={openOrganizationOptions}
              style={[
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
            style={[
              styles.profileSummary,
              { paddingHorizontal: horizontalPadding },
            ]}
          >
            <View
              style={[styles.logoOuter, { backgroundColor: colors.background }]}
            >
              {logoUrl ? (
                <Image
                  source={{ uri: logoUrl }}
                  style={styles.logo}
                  fadeDuration={0}
                />
              ) : (
                <View
                  style={[
                    styles.logo,
                    {
                      backgroundColor: colors.primary,
                      borderColor: colors.border,
                    },
                  ]}
                >
                  <Ionicons name="business-outline" size={42} color="#FFFFFF" />
                </View>
              )}
            </View>
            <View style={styles.identityBlock}>
              <View style={styles.nameRow}>
                <Text
                  style={[styles.profileName, { color: colors.textPrimary }]}
                >
                  {organization.name}
                </Text>
                {organization.verified ? (
                  <View
                    style={[
                      styles.verifiedBadge,
                      { backgroundColor: colors.primary },
                    ]}
                  >
                    <Ionicons name="checkmark" size={11} color="#FFFFFF" />
                  </View>
                ) : null}
              </View>
              {organization.username ? (
                <Text style={[styles.handle, { color: colors.textSecondary }]}>
                  @{organization.username}
                </Text>
              ) : null}
              {organization.description ? (
                <Text style={[styles.bio, { color: colors.textPrimary }]}>
                  {organization.description}
                </Text>
              ) : null}
              {organization.city ? (
                <Text
                  style={[styles.metaLine, { color: colors.textSecondary }]}
                >
                  <Ionicons
                    name="location-outline"
                    size={14}
                    color={colors.textSecondary}
                  />{" "}
                  {organization.city}
                </Text>
              ) : null}
              <Text style={[styles.followers, { color: colors.textPrimary }]}>
                {followers.toLocaleString()} Followers
              </Text>
            </View>

            <View style={styles.profileActions}>
              {isOwner ? (
                <>
                  <Pressable
                    onPress={openEditOrganization}
                    style={[
                      styles.messageButton,
                      {
                        backgroundColor: colors.surface,
                        borderColor: colors.primary,
                      },
                    ]}
                  >
                    <Ionicons
                      name="create-outline"
                      size={17}
                      color={colors.primary}
                    />
                    <Text
                      style={[
                        styles.messageButtonText,
                        { color: colors.textPrimary },
                      ]}
                    >
                      Edit
                    </Text>
                  </Pressable>
                  <Pressable
                    onPress={() => setAddPostVisible(true)}
                    style={[
                      styles.followButton,
                      {
                        backgroundColor: colors.primary,
                        borderColor: colors.primary,
                      },
                    ]}
                  >
                    <Ionicons name="add" size={18} color="#FFFFFF" />
                    <Text
                      style={[styles.followButtonText, { color: "#FFFFFF" }]}
                    >
                      Add Post
                    </Text>
                  </Pressable>
                </>
              ) : (
                <>
                  <Pressable
                    onPress={() => void toggleFollow()}
                    style={[
                      styles.followButton,
                      {
                        backgroundColor: isFollowing
                          ? colors.disabledBackground
                          : colors.primary,
                        borderColor: isFollowing
                          ? colors.border
                          : colors.primary,
                      },
                    ]}
                  >
                    <Text
                      style={[
                        styles.followButtonText,
                        { color: isFollowing ? colors.textPrimary : "#FFFFFF" },
                      ]}
                    >
                      {isFollowing ? "Following" : "Follow"}
                    </Text>
                  </Pressable>
                  <Pressable
                    disabled={messageLoading}
                    onPress={() => void messageOrganization()}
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
                      style={[
                        styles.messageButtonText,
                        { color: colors.textPrimary },
                      ]}
                    >
                      Message
                    </Text>
                  </Pressable>
                </>
              )}
            </View>

            <View
              style={[
                styles.profileTabs,
                { borderBottomColor: colors.divider },
              ]}
            >
              {tabs.map((tab) => {
                const active = activeTab === tab;
                return (
                  <Pressable
                    key={tab}
                    onPress={() => setActiveTab(tab)}
                    style={styles.profileTab}
                  >
                    <Text
                      style={[
                        styles.profileTabText,
                        {
                          color: active ? colors.primary : colors.textSecondary,
                        },
                      ]}
                    >
                      {tab}
                    </Text>
                    {active ? (
                      <View
                        style={[
                          styles.profileTabIndicator,
                          { backgroundColor: colors.primary },
                        ]}
                      />
                    ) : null}
                  </Pressable>
                );
              })}
            </View>
          </View>

          {activeTab === "Posts" && (
            <View
              style={[
                styles.postsContainer,
                { paddingHorizontal: horizontalPadding },
              ]}
            >
              {currentRoom ? (
                <>
                  <Text
                    style={[styles.sectionTitle, { color: colors.textPrimary }]}
                  >
                    LIVE NOW
                  </Text>
                  <Pressable
                    onPress={() =>
                      router.push({
                        pathname: "/(app)/room-chat/[id]",
                        params: { id: currentRoom.id },
                      } as any)
                    }
                    style={[
                      styles.currentRoomCard,
                      {
                        backgroundColor: colors.surface,
                        borderColor: colors.border,
                      },
                    ]}
                  >
                    <View style={styles.currentRoomMain}>
                      {currentRoom.imageUrl ? (
                        <Image
                          source={{ uri: currentRoom.imageUrl }}
                          style={styles.currentRoomImage}
                          fadeDuration={0}
                        />
                      ) : (
                        <View
                          style={[
                            styles.currentRoomImage,
                            {
                              backgroundColor: colors.disabledBackground,
                              alignItems: "center",
                              justifyContent: "center",
                            },
                          ]}
                        >
                          <Ionicons
                            name="radio-outline"
                            size={25}
                            color={colors.primary}
                          />
                        </View>
                      )}
                      <View style={styles.currentRoomContent}>
                        <View style={styles.currentRoomTitleRow}>
                          <View
                            style={[
                              styles.liveDot,
                              { backgroundColor: colors.online },
                            ]}
                          />
                          <Text
                            style={[styles.liveText, { color: colors.online }]}
                          >
                            {currentRoom.status.toUpperCase()}
                          </Text>
                        </View>
                        <Text
                          numberOfLines={1}
                          style={[
                            styles.currentRoomName,
                            { color: colors.textPrimary },
                          ]}
                        >
                          {currentRoom.name}
                        </Text>
                        <Text
                          style={[
                            styles.currentRoomPeople,
                            { color: colors.textSecondary },
                          ]}
                        >
                          {formatRoomOccupancy(
                            currentRoom.people,
                            currentRoom.maxParticipants,
                          )}
                        </Text>
                      </View>
                    </View>
                    <Text
                      style={[styles.openRoomText, { color: colors.primary }]}
                    >
                      {currentRoom.isMember ? "Open Room" : "Join Room"}
                    </Text>
                  </Pressable>
                </>
              ) : null}

              <Text
                style={[styles.latestPostTitle, { color: colors.textPrimary }]}
              >
                Latest Posts
              </Text>
              {posts.length ? (
                posts.map((post) => (
                  <OrganizationPostCard
                    key={post.id}
                    post={post}
                    colors={colors}
                    isDark={isDark}
                    logoUrl={logoUrl}
                    onLike={() => void togglePostLike(post)}
                    onComment={() => void openComments(post.id)}
                    onShare={() => openShare(post)}
                    onOptions={() => postOptions(post)}
                    organizationName={organization.name}
                  />
                ))
              ) : (
                <EmptyPosts
                  colors={colors}
                  owner={isOwner}
                  onAddPost={() => setAddPostVisible(true)}
                />
              )}
            </View>
          )}

          {activeTab === "Rooms" && (
            <View
              style={[
                styles.roomsContainer,
                { paddingHorizontal: horizontalPadding },
              ]}
            >
              {rooms.length ? (
                rooms.map((room) => (
                  <OrganizationRoomCard
                    key={room.id}
                    room={room}
                    colors={colors}
                    onPress={() =>
                      router.push({
                        pathname: "/(app)/room-chat/[id]",
                        params: { id: room.id },
                      } as any)
                    }
                  />
                ))
              ) : (
                <EmptyRooms colors={colors} />
              )}
            </View>
          )}

          {activeTab === "About" && (
            <View
              style={[
                styles.aboutContainer,
                { paddingHorizontal: horizontalPadding },
              ]}
            >
              <AboutRow
                icon="business-outline"
                title="Organization"
                value={organization.name}
                colors={colors}
              />
              {organization.username ? (
                <AboutRow
                  icon="at-outline"
                  title="Username"
                  value={`@${organization.username}`}
                  colors={colors}
                />
              ) : null}
              {organization.city ? (
                <AboutRow
                  icon="location-outline"
                  title="City"
                  value={organization.city}
                  colors={colors}
                />
              ) : null}
              {organization.websiteUrl ? (
                <AboutRow
                  icon="globe-outline"
                  title="Website"
                  value={organization.websiteUrl.replace(/^https?:\/\//, "")}
                  colors={colors}
                />
              ) : null}
              <AboutRow
                icon="shield-checkmark-outline"
                title="Account type"
                value={isOwner ? "Owned by you" : "Organization profile"}
                colors={colors}
              />
            </View>
          )}
        </ScrollView>
      </View>

      <Modal
        visible={commentModalPostId !== null}
        transparent
        animationType="slide"
        onRequestClose={() => setCommentModalPostId(null)}
      >
        <KeyboardAvoidingView
          behavior={Platform.OS === "ios" ? "padding" : "height"}
          style={styles.modalRoot}
        >
          <Pressable
            style={styles.modalBackdrop}
            onPress={() => setCommentModalPostId(null)}
          />
          <View
            style={[styles.commentSheet, { backgroundColor: colors.surface }]}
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
                    styles.sheetSubtitle,
                    { color: colors.textSecondary },
                  ]}
                >
                  {postComments.length} comments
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
              <View style={styles.commentLoading}>
                <ActivityIndicator color={colors.primary} />
              </View>
            ) : (
              <ScrollView
                showsVerticalScrollIndicator={false}
                contentContainerStyle={{ paddingBottom: 12 }}
              >
                {commentTree.map((node) => (
                  <CommentNodeView
                    key={node.id}
                    node={node}
                    depth={0}
                    colors={colors}
                    currentUserId={currentUserId}
                    onReply={(comment) => {
                      setReplyTarget(comment);
                      setEditingCommentId(null);
                    }}
                    onLike={(comment) => void toggleCommentLike(comment)}
                    onOptions={commentActions}
                  />
                ))}
              </ScrollView>
            )}
            {replyTarget ? (
              <View
                style={[
                  styles.replyBanner,
                  {
                    backgroundColor: colors.background,
                    borderColor: colors.border,
                  },
                ]}
              >
                <Text
                  style={[
                    styles.replyBannerText,
                    { color: colors.textSecondary },
                  ]}
                >
                  Replying to {replyTarget.authorName}
                </Text>
                <Pressable onPress={() => setReplyTarget(null)}>
                  <Ionicons
                    name="close-circle-outline"
                    size={18}
                    color={colors.textSecondary}
                  />
                </Pressable>
              </View>
            ) : null}
            {editingCommentId ? (
              <View
                style={[
                  styles.replyBanner,
                  {
                    backgroundColor: colors.background,
                    borderColor: colors.border,
                  },
                ]}
              >
                <Text
                  style={[
                    styles.replyBannerText,
                    { color: colors.textSecondary },
                  ]}
                >
                  Editing your comment
                </Text>
                <Pressable
                  onPress={() => {
                    setEditingCommentId(null);
                    setCommentText("");
                  }}
                >
                  <Ionicons
                    name="close-circle-outline"
                    size={18}
                    color={colors.textSecondary}
                  />
                </Pressable>
              </View>
            ) : null}
            <View
              style={[
                styles.commentComposer,
                {
                  borderColor: colors.border,
                  backgroundColor: colors.background,
                },
              ]}
            >
              <TextInput
                value={commentText}
                onChangeText={setCommentText}
                placeholder={
                  replyTarget
                    ? "Write a reply…"
                    : editingCommentId
                      ? "Edit your comment…"
                      : "Add a comment…"
                }
                placeholderTextColor={colors.textSecondary}
                multiline
                style={[styles.commentInput, { color: colors.textPrimary }]}
              />
              <Pressable
                disabled={commentSubmitting || !commentText.trim()}
                onPress={() => void submitComment()}
                style={[
                  styles.sendButton,
                  {
                    backgroundColor: commentText.trim()
                      ? colors.primary
                      : colors.disabledBackground,
                  },
                ]}
              >
                <Ionicons
                  name={editingCommentId ? "checkmark" : "send"}
                  size={18}
                  color={commentText.trim() ? "#FFFFFF" : colors.textSecondary}
                />
              </Pressable>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      <Modal
        visible={shareModalPostId !== null}
        transparent
        animationType="slide"
        onRequestClose={closeShare}
      >
        <View style={styles.modalRoot}>
          <Pressable style={styles.modalBackdrop} onPress={closeShare} />
          <View
            style={[styles.shareSheet, { backgroundColor: colors.surface }]}
          >
            <View style={styles.sheetHeader}>
              <View>
                <Text
                  style={[styles.sheetTitle, { color: colors.textPrimary }]}
                >
                  Share
                </Text>
                <Text
                  style={[
                    styles.sheetSubtitle,
                    { color: colors.textSecondary },
                  ]}
                >
                  {shareMode === "menu"
                    ? "Choose how you want to share this post"
                    : shareMode === "room"
                      ? "Choose a room you are currently in"
                      : "Choose a direct message"}
                </Text>
              </View>
              <Pressable onPress={closeShare}>
                <Ionicons name="close" size={24} color={colors.textSecondary} />
              </Pressable>
            </View>
            {shareMode === "menu" ? (
              <View style={styles.shareOptionList}>
                <ShareOption
                  icon="create-outline"
                  title="Share as a post"
                  description="Publish this post to your profile with its content and media."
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
                  description="Send it privately to someone in your messages."
                  colors={colors}
                  disabled={shareSubmitting}
                  onPress={() => {
                    setShareMode("message");
                    void loadShareMessages();
                  }}
                />
                <ShareOption
                  icon="link-outline"
                  title="Copy link"
                  description="Copy a direct 1Go link to this organization post."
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
            ) : (
              <ScrollView
                showsVerticalScrollIndicator={false}
                style={styles.shareDestinationList}
              >
                {shareDestinationLoading ? (
                  <View style={styles.shareLoadingState}>
                    <ActivityIndicator color={colors.primary} />
                    <Text
                      style={[
                        styles.shareLoadingText,
                        { color: colors.textSecondary },
                      ]}
                    >
                      Loading…
                    </Text>
                  </View>
                ) : shareMode === "room" ? (
                  shareRooms.length ? (
                    shareRooms.map((room) => (
                      <Pressable
                        key={room.id}
                        disabled={shareSubmitting}
                        onPress={() => {
                          const post = posts.find(
                            (item) => item.id === shareModalPostId,
                          );
                          if (post) void shareToRoom(post, room);
                        }}
                        style={[
                          styles.shareDestinationRow,
                          { borderBottomColor: colors.divider },
                        ]}
                      >
                        {room.imageUrl ? (
                          <Image
                            source={{ uri: room.imageUrl }}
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
                              },
                            ]}
                          >
                            <Ionicons
                              name="radio-outline"
                              size={20}
                              color={colors.primary}
                            />
                          </View>
                        )}
                        <View style={styles.shareDestinationTextWrap}>
                          <Text
                            style={[
                              styles.shareDestinationName,
                              { color: colors.textPrimary },
                            ]}
                          >
                            {room.name}
                          </Text>
                          <Text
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
                  )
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
                          style={[
                            styles.shareDestinationName,
                            { color: colors.textPrimary },
                          ]}
                        >
                          {target.name}
                        </Text>
                        <Text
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
                    text="Start a direct conversation before sharing privately."
                    colors={colors}
                  />
                )}
              </ScrollView>
            )}
          </View>
        </View>
      </Modal>

      <Modal
        visible={editVisible}
        transparent
        animationType="slide"
        onRequestClose={() => setEditVisible(false)}
      >
        <KeyboardAvoidingView
          behavior={Platform.OS === "ios" ? "padding" : "height"}
          style={styles.modalRoot}
        >
          <Pressable
            style={styles.modalBackdrop}
            onPress={() => setEditVisible(false)}
          />
          <View style={[styles.editSheet, { backgroundColor: colors.surface }]}>
            <View style={styles.sheetHeader}>
              <View>
                <Text
                  style={[styles.sheetTitle, { color: colors.textPrimary }]}
                >
                  Edit Organization
                </Text>
                <Text
                  style={[
                    styles.sheetSubtitle,
                    { color: colors.textSecondary },
                  ]}
                >
                  Update your organization identity
                </Text>
              </View>
              <Pressable onPress={() => setEditVisible(false)}>
                <Ionicons name="close" size={24} color={colors.textSecondary} />
              </Pressable>
            </View>
            <ScrollView
              showsVerticalScrollIndicator={false}
              contentContainerStyle={{ paddingBottom: 24 }}
            >
              <Pressable onPress={selectLogo} style={styles.editLogoPicker}>
                {editLogoUri ? (
                  <Image
                    source={{ uri: editLogoUri }}
                    style={styles.editLogoImage}
                  />
                ) : logoUrl ? (
                  <Image
                    source={{ uri: logoUrl }}
                    style={styles.editLogoImage}
                    fadeDuration={0}
                  />
                ) : (
                  <View
                    style={[
                      styles.editLogoImage,
                      {
                        backgroundColor: colors.disabledBackground,
                        alignItems: "center",
                        justifyContent: "center",
                      },
                    ]}
                  >
                    <Ionicons
                      name="business-outline"
                      size={30}
                      color={colors.primary}
                    />
                  </View>
                )}
                <Text style={[styles.editLogoText, { color: colors.primary }]}>
                  Change logo
                </Text>
              </Pressable>
              <EditField
                label="Name"
                value={editName}
                onChangeText={setEditName}
                colors={colors}
              />
              <EditField
                label="Username"
                value={editUsername}
                onChangeText={setEditUsername}
                colors={colors}
                autoCapitalize="none"
              />
              <EditField
                label="Description"
                value={editDescription}
                onChangeText={setEditDescription}
                colors={colors}
                multiline
              />
              <EditField
                label="City"
                value={editCity}
                onChangeText={setEditCity}
                colors={colors}
              />
              <EditField
                label="Website"
                value={editWebsite}
                onChangeText={setEditWebsite}
                colors={colors}
                autoCapitalize="none"
              />
              <Pressable
                disabled={editSaving}
                onPress={() => void saveOrganization()}
                style={[
                  styles.primaryButton,
                  { backgroundColor: colors.primary },
                ]}
              >
                {editSaving ? (
                  <ActivityIndicator color="#FFFFFF" />
                ) : (
                  <Text style={styles.primaryButtonText}>Save Changes</Text>
                )}
              </Pressable>
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      <Modal
        visible={addPostVisible}
        transparent
        animationType="slide"
        onRequestClose={() => setAddPostVisible(false)}
      >
        <KeyboardAvoidingView
          behavior={Platform.OS === "ios" ? "padding" : "height"}
          style={styles.modalRoot}
        >
          <Pressable
            style={styles.modalBackdrop}
            onPress={() => setAddPostVisible(false)}
          />
          <View
            style={[styles.addPostSheet, { backgroundColor: colors.surface }]}
          >
            <View style={styles.sheetHeader}>
              <View>
                <Text
                  style={[styles.sheetTitle, { color: colors.textPrimary }]}
                >
                  Create Organization Post
                </Text>
                <Text
                  style={[
                    styles.sheetSubtitle,
                    { color: colors.textSecondary },
                  ]}
                >
                  Publish as {organization.name}
                </Text>
              </View>
              <Pressable onPress={() => setAddPostVisible(false)}>
                <Ionicons name="close" size={24} color={colors.textSecondary} />
              </Pressable>
            </View>
            <TextInput
              value={newPostText}
              onChangeText={setNewPostText}
              placeholder="What should your organization share?"
              placeholderTextColor={colors.textSecondary}
              multiline
              style={[
                styles.addPostInput,
                {
                  backgroundColor: colors.background,
                  borderColor: colors.border,
                  color: colors.textPrimary,
                },
              ]}
            />
            {newPostImage ? (
              <View style={styles.addPostPreviewWrap}>
                <Image
                  source={{ uri: newPostImage.uri }}
                  style={styles.addPostPreview}
                />
                <Pressable
                  onPress={() => setNewPostImage(null)}
                  style={styles.removeMediaButton}
                >
                  <Ionicons name="close" size={16} color="#FFFFFF" />
                </Pressable>
              </View>
            ) : null}
            <View style={styles.addPostActions}>
              <Pressable
                onPress={selectPostImage}
                style={[
                  styles.secondaryAction,
                  {
                    borderColor: colors.border,
                    backgroundColor: colors.background,
                  },
                ]}
              >
                <Ionicons
                  name="image-outline"
                  size={19}
                  color={colors.primary}
                />
                <Text
                  style={[
                    styles.secondaryActionText,
                    { color: colors.textPrimary },
                  ]}
                >
                  Add photo
                </Text>
              </Pressable>
              <Pressable
                disabled={addingPost}
                onPress={() => void publishOrganizationPost()}
                style={[
                  styles.primaryButton,
                  { backgroundColor: colors.primary, flex: 1 },
                ]}
              >
                {addingPost ? (
                  <ActivityIndicator color="#FFFFFF" />
                ) : (
                  <Text style={styles.primaryButtonText}>Publish</Text>
                )}
              </Pressable>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </SafeAreaView>
  );
}

function awaitableSigned(_bucket: string, raw: string) {
  return raw;
}
function ExpoLinkingCreate(id: string) {
  return `${ExpoLinking.createURL("/organization-profile")}?id=${encodeURIComponent(id)}`;
}

function OrganizationPostCard({
  post,
  colors,
  isDark,
  logoUrl,
  organizationName,
  onLike,
  onComment,
  onShare,
  onOptions,
}: {
  post: PostItem;
  colors: ThemeColors;
  isDark: boolean;
  logoUrl: string | null;
  organizationName: string;
  onLike: () => void;
  onComment: () => void;
  onShare: () => void;
  onOptions: () => void;
}) {
  return (
    <View
      style={[
        styles.postCard,
        { backgroundColor: colors.background, borderColor: colors.divider },
      ]}
    >
      <View style={styles.postHeader}>
        {logoUrl ? (
          <Image
            source={{ uri: logoUrl }}
            style={styles.postAvatar}
            fadeDuration={0}
          />
        ) : (
          <View
            style={[
              styles.postAvatar,
              { backgroundColor: colors.disabledBackground },
            ]}
          >
            <Ionicons
              name="business-outline"
              size={21}
              color={colors.primary}
            />
          </View>
        )}
        <View style={styles.postIdentity}>
          <Text
            numberOfLines={1}
            style={[styles.postName, { color: colors.textPrimary }]}
          >
            {organizationName}
          </Text>
          <Text style={[styles.postMeta, { color: colors.textSecondary }]}>
            {relativeTime(post.createdAt)}
          </Text>
        </View>
        <Pressable onPress={onOptions} style={styles.postMoreButton}>
          <Ionicons
            name="ellipsis-horizontal"
            size={21}
            color={colors.textSecondary}
          />
        </Pressable>
      </View>
      {!!post.body && (
        <Text style={[styles.postText, { color: colors.textPrimary }]}>
          {post.body}
        </Text>
      )}
      {post.mediaUrl ? (
        <View
          style={[
            styles.postMedia,
            {
              backgroundColor: isDark
                ? colors.surface
                : colors.disabledBackground,
              borderColor: colors.border,
            },
          ]}
        >
          <Image
            source={{ uri: post.mediaUrl }}
            style={styles.postMediaImage}
            resizeMode="cover"
            fadeDuration={0}
          />
          {post.mediaType?.toLowerCase().includes("video") ? (
            <View style={styles.mediaPlay}>
              <Ionicons name="play" size={16} color="#FFFFFF" />
            </View>
          ) : null}
        </View>
      ) : null}
      <View style={styles.postActions}>
        <Pressable onPress={onLike} style={styles.postAction}>
          <Ionicons
            name={post.likedByMe ? "heart" : "heart-outline"}
            size={21}
            color={post.likedByMe ? colors.primary : colors.textSecondary}
          />
          <Text
            style={[styles.postActionValue, { color: colors.textSecondary }]}
          >
            {post.likes}
          </Text>
        </Pressable>
        <Pressable onPress={onComment} style={styles.postAction}>
          <Ionicons
            name="chatbubble-outline"
            size={21}
            color={colors.textSecondary}
          />
          <Text
            style={[styles.postActionValue, { color: colors.textSecondary }]}
          >
            {post.comments}
          </Text>
        </Pressable>
        <Pressable onPress={onShare} style={styles.postAction}>
          <Ionicons
            name="share-social-outline"
            size={21}
            color={colors.textSecondary}
          />
          <Text
            style={[styles.postActionValue, { color: colors.textSecondary }]}
          >
            {post.shares}
          </Text>
        </Pressable>
        <View style={{ flex: 1 }} />
        <Pressable style={styles.postAction}>
          <Ionicons
            name="bookmark-outline"
            size={21}
            color={colors.textSecondary}
          />
        </Pressable>
      </View>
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
      style={{ paddingLeft: indentation, paddingRight: 2, marginBottom: 12 }}
    >
      <Pressable onLongPress={() => onOptions(node)} style={styles.commentRow}>
        <Image
          source={node.avatarUrl ? { uri: node.avatarUrl } : FALLBACK_AVATAR}
          style={styles.commentAvatar}
          fadeDuration={0}
        />
        <View
          style={[
            styles.commentBubble,
            { backgroundColor: colors.background, borderColor: colors.border },
          ]}
        >
          <View style={styles.commentAuthorRow}>
            <Text style={[styles.commentAuthor, { color: colors.textPrimary }]}>
              {node.authorName}
            </Text>
            {node.authorUsername ? (
              <Text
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
              {relativeTime(node.createdAt)}
            </Text>
            <Pressable
              onPress={() => onReply(node)}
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
              onPress={() => onLike(node)}
              style={styles.commentLikeButton}
            >
              <Ionicons
                name={node.likedByMe ? "heart" : "heart-outline"}
                size={14}
                color={node.likedByMe ? colors.primary : colors.textSecondary}
              />
              <Text
                style={[
                  styles.commentLikeText,
                  { color: colors.textSecondary },
                ]}
              >
                {node.likes}
              </Text>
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
      style={[
        styles.shareOption,
        { borderBottomColor: colors.divider, opacity: disabled ? 0.55 : 1 },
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
      <Ionicons name={icon} size={35} color={colors.textSecondary} />
      <Text style={[styles.emptyTitle, { color: colors.textPrimary }]}>
        {title}
      </Text>
      <Text style={[styles.emptyText, { color: colors.textSecondary }]}>
        {text}
      </Text>
    </View>
  );
}
function EditField({
  label,
  value,
  onChangeText,
  colors,
  multiline = false,
  autoCapitalize = "sentences",
}: {
  label: string;
  value: string;
  onChangeText: (value: string) => void;
  colors: ThemeColors;
  multiline?: boolean;
  autoCapitalize?: "none" | "sentences";
}) {
  return (
    <View style={styles.editField}>
      <Text style={[styles.editLabel, { color: colors.textSecondary }]}>
        {label}
      </Text>
      <TextInput
        value={value}
        onChangeText={onChangeText}
        autoCapitalize={autoCapitalize}
        multiline={multiline}
        style={[
          styles.editInput,
          {
            color: colors.textPrimary,
            backgroundColor: colors.background,
            borderColor: colors.border,
            minHeight: multiline ? 86 : 48,
          },
        ]}
        placeholderTextColor={colors.textSecondary}
      />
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
      <View style={styles.aboutContent}>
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
function OrganizationRoomCard({
  room,
  colors,
  onPress,
}: {
  room: RoomItem;
  colors: ThemeColors;
  onPress: () => void;
}) {
  const live = room.status === "Live now";
  return (
    <Pressable
      onPress={onPress}
      style={[
        styles.organizationRoomCard,
        { backgroundColor: colors.surface, borderColor: colors.border },
      ]}
    >
      {room.imageUrl ? (
        <Image
          source={{ uri: room.imageUrl }}
          style={styles.organizationRoomIcon}
          fadeDuration={0}
        />
      ) : (
        <View
          style={[
            styles.organizationRoomIcon,
            { backgroundColor: colors.disabledBackground },
          ]}
        >
          <Ionicons name="radio-outline" size={24} color={colors.primary} />
        </View>
      )}
      <View style={styles.organizationRoomContent}>
        <Text
          numberOfLines={1}
          style={[styles.organizationRoomName, { color: colors.textPrimary }]}
        >
          {room.name}
        </Text>
        <View style={styles.organizationRoomMeta}>
          <View
            style={[
              styles.organizationRoomStatusDot,
              { backgroundColor: live ? colors.online : colors.textSecondary },
            ]}
          />
          <Text
            style={[
              styles.organizationRoomStatus,
              { color: live ? colors.online : colors.textSecondary },
            ]}
          >
            {room.status}
          </Text>
          <Text
            style={[
              styles.organizationRoomPeople,
              { color: colors.textSecondary },
            ]}
          >
            {formatRoomOccupancy(room.people, room.maxParticipants)}
          </Text>
        </View>
      </View>
      {room.isMember ? (
        <Text style={[styles.roomOpenText, { color: colors.primary }]}>
          Open
        </Text>
      ) : (
        <Ionicons
          name="chevron-forward"
          size={20}
          color={colors.textSecondary}
        />
      )}
    </Pressable>
  );
}
function EmptyPosts({
  colors,
  owner,
  onAddPost,
}: {
  colors: ThemeColors;
  owner: boolean;
  onAddPost: () => void;
}) {
  return (
    <View style={styles.emptyState}>
      <Ionicons
        name="document-text-outline"
        size={42}
        color={colors.textSecondary}
      />
      <Text style={[styles.emptyTitle, { color: colors.textPrimary }]}>
        No posts yet
      </Text>
      <Text style={[styles.emptyText, { color: colors.textSecondary }]}>
        {owner
          ? "Publish the first post for your organization."
          : "This organization has not published yet."}
      </Text>
      {owner ? (
        <Pressable
          onPress={onAddPost}
          style={[styles.primaryButton, { backgroundColor: colors.primary }]}
        >
          <Text style={styles.primaryButtonText}>Add Post</Text>
        </Pressable>
      ) : null}
    </View>
  );
}
function EmptyRooms({ colors }: { colors: ThemeColors }) {
  return (
    <View style={styles.emptyState}>
      <Ionicons name="radio-outline" size={42} color={colors.textSecondary} />
      <Text style={[styles.emptyTitle, { color: colors.textPrimary }]}>
        No rooms yet
      </Text>
      <Text style={[styles.emptyText, { color: colors.textSecondary }]}>
        No rooms are currently associated with this organization.
      </Text>
    </View>
  );
}
function BottomNavItem({
  icon,
  label,
  active,
  colors,
  onPress,
}: {
  icon: React.ComponentProps<typeof Ionicons>["name"];
  label: string;
  active: boolean;
  colors: ThemeColors;
  onPress: () => void;
}) {
  return (
    <Pressable onPress={onPress} style={styles.navItem}>
      <Ionicons
        name={icon}
        size={27}
        color={active ? colors.primary : colors.textPrimary}
      />
      <Text
        style={[
          styles.navLabel,
          { color: active ? colors.primary : colors.textPrimary },
        ]}
      >
        {label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1 },
  flex: { flex: 1 },
  initialLoading: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    gap: 10,
  },
  initialLoadingText: { fontSize: 14, fontWeight: "600" },
  coverContainer: { height: 195, position: "relative" },
  coverImage: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
  },
  coverGlowLarge: {
    position: "absolute",
    width: 250,
    height: 250,
    borderRadius: 125,
    right: -70,
    top: -80,
  },
  coverGlowSmall: {
    position: "absolute",
    width: 190,
    height: 190,
    borderRadius: 95,
    left: -60,
    bottom: -90,
  },
  coverBackButton: {
    position: "absolute",
    top: 14,
    left: 16,
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: "center",
    justifyContent: "center",
  },
  moreButton: {
    position: "absolute",
    top: 14,
    right: 16,
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: "center",
    justifyContent: "center",
  },
  profileSummary: { paddingTop: 25 },
  logoOuter: {
    width: 104,
    height: 104,
    borderRadius: 52,
    padding: 4,
    alignItems: "center",
    justifyContent: "center",
    marginTop: -72,
  },
  logo: {
    width: 96,
    height: 96,
    borderRadius: 48,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
  },
  identityBlock: { marginTop: 12 },
  nameRow: { flexDirection: "row", alignItems: "center" },
  profileName: { fontSize: 25, lineHeight: 31, fontWeight: "900" },
  verifiedBadge: {
    width: 19,
    height: 19,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
    marginLeft: 7,
  },
  handle: { marginTop: 2, fontSize: 14, lineHeight: 19, fontWeight: "500" },
  bio: { marginTop: 9, fontSize: 14, lineHeight: 20, fontWeight: "500" },
  metaLine: { marginTop: 6, fontSize: 13, lineHeight: 18, fontWeight: "600" },
  followers: { marginTop: 7, fontSize: 14, lineHeight: 19, fontWeight: "700" },
  profileActions: { flexDirection: "row", gap: 10, marginTop: 17 },
  followButton: {
    flex: 1,
    minHeight: 48,
    borderRadius: 24,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
    flexDirection: "row",
    gap: 6,
  },
  followButtonText: { fontSize: 15, lineHeight: 20, fontWeight: "800" },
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
  messageButtonText: { fontSize: 15, lineHeight: 20, fontWeight: "800" },
  profileTabs: {
    height: 57,
    flexDirection: "row",
    borderBottomWidth: 1,
    marginTop: 18,
  },
  profileTab: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    position: "relative",
  },
  profileTabText: { fontSize: 15, lineHeight: 20, fontWeight: "800" },
  profileTabIndicator: {
    position: "absolute",
    left: 12,
    right: 12,
    bottom: -1,
    height: 3,
    borderRadius: 3,
  },
  postsContainer: { paddingTop: 4 },
  sectionTitle: {
    marginTop: 15,
    marginBottom: 9,
    fontSize: 15,
    lineHeight: 20,
    fontWeight: "900",
  },
  currentRoomCard: {
    minHeight: 92,
    borderRadius: 16,
    borderWidth: 1,
    paddingHorizontal: 11,
    paddingVertical: 10,
    flexDirection: "row",
    alignItems: "center",
  },

  currentRoomMain: {
    flex: 1,
    minWidth: 0,
    flexDirection: "row",
    alignItems: "center",
  },
  currentRoomImage: {
    width: 62,
    height: 62,
    borderRadius: 13,
    resizeMode: "cover",
  },
  currentRoomContent: { flex: 1, minWidth: 0, marginLeft: 11 },
  currentRoomTitleRow: {
    flexDirection: "row",
    alignItems: "center",
    marginBottom: 3,
  },
  liveDot: { width: 7, height: 7, borderRadius: 4, marginRight: 5 },
  liveText: { fontSize: 10, lineHeight: 14, fontWeight: "900" },
  currentRoomName: { fontSize: 14.5, lineHeight: 20, fontWeight: "800" },
  currentRoomPeople: {
    marginTop: 2,
    fontSize: 12,
    lineHeight: 17,
    fontWeight: "500",
  },
  openRoomText: { marginLeft: 10, fontSize: 13, fontWeight: "900" },
  latestPostTitle: {
    marginTop: 21,
    marginBottom: 9,
    fontSize: 16,
    lineHeight: 22,
    fontWeight: "900",
  },
  postCard: {
    borderWidth: 1,
    borderRadius: 16,
    paddingHorizontal: 13,
    paddingTop: 13,
    paddingBottom: 4,
    marginBottom: 12,
  },
  postHeader: { flexDirection: "row", alignItems: "center" },
  postAvatar: { width: 42, height: 42, borderRadius: 21 },
  postIdentity: { flex: 1, minWidth: 0, marginLeft: 10 },
  postName: { fontSize: 14.5, lineHeight: 19, fontWeight: "800" },
  postMeta: { marginTop: 1, fontSize: 11.5, lineHeight: 16, fontWeight: "500" },
  postMoreButton: {
    width: 36,
    height: 36,
    alignItems: "center",
    justifyContent: "center",
  },
  postText: { marginTop: 11, fontSize: 15, lineHeight: 21, fontWeight: "500" },
  postMedia: {
    width: "100%",
    height: 210,
    marginTop: 12,
    borderRadius: 15,
    borderWidth: 1,
    overflow: "hidden",
    position: "relative",
  },
  postMediaImage: { width: "100%", height: "100%" },
  mediaPlay: {
    position: "absolute",
    right: 12,
    bottom: 12,
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: "rgba(0,0,0,0.68)",
    alignItems: "center",
    justifyContent: "center",
  },
  postActions: { minHeight: 49, flexDirection: "row", alignItems: "center" },
  postAction: {
    minWidth: 60,
    height: 42,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  postActionValue: { fontSize: 12.5, lineHeight: 17, fontWeight: "600" },
  roomsContainer: { paddingTop: 15 },
  organizationRoomCard: {
    minHeight: 78,
    borderRadius: 16,
    borderWidth: 1,
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 13,
    marginBottom: 10,
  },
  organizationRoomIcon: {
    width: 48,
    height: 48,
    borderRadius: 24,
    resizeMode: "cover",
    alignItems: "center",
    justifyContent: "center",
  },
  organizationRoomContent: { flex: 1, minWidth: 0, marginLeft: 12 },
  organizationRoomName: { fontSize: 15, lineHeight: 20, fontWeight: "800" },
  organizationRoomMeta: {
    marginTop: 4,
    flexDirection: "row",
    alignItems: "center",
  },
  organizationRoomStatusDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    marginRight: 5,
  },
  organizationRoomStatus: { fontSize: 11.5, lineHeight: 16, fontWeight: "700" },
  organizationRoomPeople: {
    marginLeft: 9,
    fontSize: 11.5,
    lineHeight: 16,
    fontWeight: "500",
  },
  roomOpenText: { fontSize: 12, fontWeight: "800" },
  aboutContainer: { paddingTop: 5 },
  aboutRow: {
    minHeight: 74,
    borderBottomWidth: 1,
    flexDirection: "row",
    alignItems: "center",
  },
  aboutContent: { flex: 1, marginLeft: 13 },
  aboutTitle: { fontSize: 12, lineHeight: 17, fontWeight: "600" },
  aboutValue: {
    marginTop: 3,
    fontSize: 14.5,
    lineHeight: 20,
    fontWeight: "700",
  },
  bottomNav: {
    minHeight: 78,
    borderTopWidth: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-around",
    paddingHorizontal: 5,
  },
  navItem: {
    flex: 1,
    height: 70,
    alignItems: "center",
    justifyContent: "center",
  },
  navLabel: { marginTop: 4, fontSize: 10.5, lineHeight: 14, fontWeight: "700" },
  plusNavSlot: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    height: 78,
  },
  plusButton: {
    width: 54,
    height: 54,
    borderRadius: 27,
    alignItems: "center",
    justifyContent: "center",
  },
  modalRoot: { flex: 1, justifyContent: "flex-end" },
  modalBackdrop: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: "rgba(0,0,0,0.46)",
  },
  sheetHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 18,
    paddingTop: 18,
    paddingBottom: 10,
  },
  sheetTitle: { fontSize: 19, fontWeight: "900" },
  sheetSubtitle: { marginTop: 3, fontSize: 12.5, fontWeight: "500" },
  commentSheet: {
    maxHeight: "86%",
    minHeight: "48%",
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    overflow: "hidden",
    paddingBottom: Platform.OS === "ios" ? 14 : 8,
  },
  commentLoading: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    minHeight: 280,
  },
  commentRow: { flexDirection: "row", alignItems: "flex-start" },
  commentAvatar: { width: 34, height: 34, borderRadius: 17, marginRight: 8 },
  commentBubble: {
    flex: 1,
    borderWidth: 1,
    borderRadius: 14,
    paddingHorizontal: 11,
    paddingVertical: 9,
  },
  commentAuthorRow: { flexDirection: "row", alignItems: "center", gap: 7 },
  commentAuthor: { fontSize: 12.5, fontWeight: "800" },
  commentUsername: { fontSize: 11, fontWeight: "500" },
  commentBody: {
    marginTop: 4,
    fontSize: 13,
    lineHeight: 18,
    fontWeight: "500",
  },
  commentBottomRow: {
    marginTop: 7,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  commentTime: { fontSize: 10.5, fontWeight: "500" },
  commentReplyButton: { flexDirection: "row", alignItems: "center", gap: 4 },
  commentReplyText: { fontSize: 11, fontWeight: "800" },
  commentLikeButton: { flexDirection: "row", alignItems: "center", gap: 4 },
  commentLikeText: { fontSize: 10.5, fontWeight: "700" },
  commentComposer: {
    marginHorizontal: 12,
    borderWidth: 1,
    borderRadius: 18,
    minHeight: 52,
    flexDirection: "row",
    alignItems: "flex-end",
    padding: 7,
  },
  commentInput: {
    flex: 1,
    maxHeight: 110,
    paddingHorizontal: 8,
    paddingVertical: 6,
    fontSize: 14,
    lineHeight: 19,
  },
  sendButton: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: "center",
    justifyContent: "center",
  },
  replyBanner: {
    marginHorizontal: 12,
    marginBottom: 7,
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 11,
    paddingVertical: 8,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  replyBannerText: { fontSize: 11.5, fontWeight: "600" },
  shareSheet: {
    maxHeight: "78%",
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    paddingBottom: 15,
  },
  shareOptionList: { paddingHorizontal: 12 },
  shareOption: {
    minHeight: 74,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    borderBottomWidth: 1,
    paddingHorizontal: 7,
  },
  shareOptionIcon: {
    width: 42,
    height: 42,
    borderRadius: 21,
    alignItems: "center",
    justifyContent: "center",
  },
  shareOptionTextWrap: { flex: 1 },
  shareOptionTitle: { fontSize: 14.5, fontWeight: "800" },
  shareOptionDescription: {
    marginTop: 3,
    fontSize: 11.5,
    lineHeight: 16,
    fontWeight: "500",
  },
  shareDestinationList: { paddingHorizontal: 12, maxHeight: 450 },
  shareDestinationRow: {
    minHeight: 66,
    flexDirection: "row",
    alignItems: "center",
    borderBottomWidth: 1,
    gap: 10,
    paddingHorizontal: 7,
  },
  shareDestinationAvatar: { width: 42, height: 42, borderRadius: 21 },
  shareDestinationName: { fontSize: 14, fontWeight: "800" },
  shareDestinationMeta: { marginTop: 2, fontSize: 11.5, fontWeight: "500" },
  shareLoadingState: {
    minHeight: 240,
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
  },
  shareEmptyState: {
    minHeight: 240,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 28,
    gap: 7,
  },
  editSheet: {
    maxHeight: "88%",
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    paddingBottom: 14,
  },
  editField: { paddingHorizontal: 18, marginTop: 12 },
  editLabel: { fontSize: 11.5, fontWeight: "700", marginBottom: 6 },
  editInput: {
    borderWidth: 1,
    borderRadius: 13,
    paddingHorizontal: 12,
    paddingVertical: 11,
    fontSize: 14,
    fontWeight: "500",
  },
  editLogoPicker: { alignItems: "center", marginTop: 8 },
  editLogoImage: { width: 84, height: 84, borderRadius: 42 },
  editLogoText: { marginTop: 8, fontSize: 12.5, fontWeight: "800" },
  primaryButton: {
    minHeight: 46,
    borderRadius: 23,
    alignItems: "center",
    justifyContent: "center",
    marginHorizontal: 18,
    marginTop: 16,
  },
  primaryButtonText: { color: "#FFFFFF", fontSize: 14.5, fontWeight: "900" },
  addPostSheet: {
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    paddingBottom: 18,
  },
  addPostInput: {
    marginHorizontal: 18,
    marginTop: 12,
    minHeight: 150,
    borderRadius: 15,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 12,
    fontSize: 15,
    lineHeight: 21,
    textAlignVertical: "top",
  },
  addPostPreviewWrap: {
    marginHorizontal: 18,
    marginTop: 12,
    position: "relative",
  },
  addPostPreview: { width: "100%", height: 170, borderRadius: 14 },
  removeMediaButton: {
    position: "absolute",
    right: 10,
    top: 10,
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: "rgba(0,0,0,0.68)",
    alignItems: "center",
    justifyContent: "center",
  },
  addPostActions: {
    flexDirection: "row",
    gap: 10,
    paddingHorizontal: 18,
    marginTop: 13,
    alignItems: "center",
  },
  secondaryAction: {
    minHeight: 46,
    borderRadius: 23,
    borderWidth: 1,
    paddingHorizontal: 15,
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
  },
  secondaryActionText: { fontSize: 13.5, fontWeight: "800" },
  emptyState: {
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 60,
    paddingHorizontal: 25,
  },
  emptyTitle: {
    marginTop: 9,
    fontSize: 16,
    fontWeight: "900",
    textAlign: "center",
  },
  emptyText: {
    marginTop: 5,
    fontSize: 13,
    lineHeight: 18,
    textAlign: "center",
    maxWidth: 300,
  },
  shareLoadingText: {
    marginTop: 6,
    fontSize: 12.5,
    fontWeight: "600",
    textAlign: "center",
  },
  shareDestinationTextWrap: {
    flex: 1,
    minWidth: 0,
  },
});

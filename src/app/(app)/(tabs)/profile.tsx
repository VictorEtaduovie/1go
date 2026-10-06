import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Image,
  Modal,
  Pressable,
  Platform,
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
import * as ImagePicker from "expo-image-picker";
import DateTimePicker from "@react-native-community/datetimepicker";
import { File } from "expo-file-system";
import { router, useLocalSearchParams } from "expo-router";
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
  status: "Live now" | "Upcoming" | "Active";
  people: number;
  isMember: boolean;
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

function roomStatus(room: ProfileRecord): RoomItem["status"] {
  const now = Date.now();
  const start = parseDate(String(room.start_time ?? ""));
  const expires = parseDate(String(room.expires_at ?? ""));

  if (start && start > now) return "Upcoming";
  if (!expires || expires > now) return "Live now";

  return "Active";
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
  const { session } = useAuth();
  const { tab: requestedTab } = useLocalSearchParams<{
    tab?: string;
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
  }, [requestedTab]);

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
  const [postComments, setPostComments] = useState<
    {
      id: string;
      body: string;
      createdAt: string;
      authorName: string;
      authorUsername: string | null;
      avatarUrl: string | null;
    }[]
  >([]);

  const horizontalPadding = Math.max(18, Math.min(28, width * 0.06));

  const currentUserId = session?.userId ?? null;

  const loadProfile = useCallback(
    async (showSpinner = true) => {
      if (!currentUserId) {
        setData(null);
        setLoading(false);
        return;
      }

      try {
        if (showSpinner) {
          setLoading(true);
        }

        const { data: profile, error: profileError } = await supabase
          .from("profiles")
          .select("*")
          .eq("id", currentUserId)
          .maybeSingle();

        if (profileError) throw profileError;

        if (!profile) {
          throw new Error("Your profile could not be found.");
        }

        const [
          avatarUrl,
          coverUrl,
          followerResult,
          followingResult,
          postResult,
          roomMemberResult,
          userInterestResult,
          organizationResult,
        ] = await Promise.all([
          resolvePrivateUrl(STORAGE_BUCKET, getProfileImageValue(profile)),
          resolvePrivateUrl(
            STORAGE_BUCKET,
            pickString(profile, [
              "cover_image_url",
              "cover_url",
              "cover_photo_url",
            ]) || null,
          ),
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
            .select("id, body, created_at, updated_at", {
              count: "exact",
            })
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
        ]);

        if (followerResult.error) throw followerResult.error;
        if (followingResult.error) throw followingResult.error;
        if (postResult.error) throw postResult.error;
        if (roomMemberResult.error) throw roomMemberResult.error;
        if (organizationResult.error) throw organizationResult.error;

        const postRows = (postResult.data ?? []) as ProfileRecord[];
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
                .select("*")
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

            return {
              id: String(post.id),
              body: pickString(post, ["body", "content", "text"]),
              createdAt:
                pickString(post, ["created_at"]) || new Date().toISOString(),
              mediaUrl,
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

        const memberRoomIds = new Set(
          (roomMemberResult.data ?? [])
            .filter(
              (membership: any) =>
                String(membership.status ?? "active") === "active" ||
                String(membership.status ?? "active") === "muted",
            )
            .map((membership: any) => String(membership.room_id)),
        );

        const rooms: RoomItem[] = ((roomsResult.data ?? []) as ProfileRecord[])
          .map((room) => ({
            id: String(room.id),
            name: pickString(room, ["name", "title", "room_name"]) || "Room",
            description:
              pickString(room, [
                "description",
                "room_description",
                "summary",
              ]) || null,
            imageUrl: getRoomImage(room) || null,
            status: roomStatus(room),
            people: pickNumber(
              room,
              ["current_participants", "participants"],
              0,
            ),
            isMember: memberRoomIds.has(String(room.id)),
          }))
          .filter((room) => Boolean(room.id));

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

        setData({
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
        });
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

  const handleBack = () => {
    if (router.canGoBack()) {
      router.back();
      return;
    }

    router.replace("/(app)/(tabs)/for-you");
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

        return {
          ...current,
          posts: current.posts.map((post) =>
            post.id === postId ? updater(post) : post,
          ),
        };
      });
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
        console.error("[1Go Profile] Like toggle failed:", error);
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
              authorName:
                pickString(author, ["display_name", "username"]) || "1Go User",
              authorUsername:
                pickString(author, ["username"]).replace(/^@+/, "") || null,
              avatarUrl: await resolvePrivateUrl(
                STORAGE_BUCKET,
                getProfileImageValue(author) || null,
              ),
            };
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
      console.error("[1Go Profile] Comment insert failed:", error);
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
        const shareMessage = post.body
          ? `Check out this post on 1Go:\n\n${post.body}`
          : "Check out this post on 1Go.";

        const result = await Share.share({
          message: shareMessage,
        });

        if (result.action !== Share.sharedAction) {
          return;
        }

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
        console.error("[1Go Profile] Share failed:", error);
        Alert.alert(
          "Could not share post",
          error instanceof Error ? error.message : "Please try again.",
        );
      }
    },
    [currentUserId, updatePost],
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
      edges={["top"]}
      style={[styles.safeArea, { backgroundColor: colors.background }]}
    >
      <ScrollView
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
          <Pressable
            onPress={handleBack}
            hitSlop={10}
            style={styles.topBackButton}
          >
            <Ionicons
              name="chevron-back"
              size={24}
              color={colors.textPrimary}
            />
          </Pressable>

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
                  {room.imageUrl ? (
                    <View
                      style={[
                        styles.roomImage,
                        {
                          backgroundColor: colors.disabledBackground,
                        },
                      ]}
                    >
                      <Image
                        source={{ uri: room.imageUrl }}
                        style={styles.roomImage}
                      />
                    </View>
                  ) : (
                    <View
                      style={[
                        styles.roomImage,
                        {
                          backgroundColor: colors.disabledBackground,
                        },
                      ]}
                    >
                      <Ionicons
                        name="radio-outline"
                        size={24}
                        color={colors.primary}
                      />
                    </View>
                  )}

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
            <AboutRow
              icon="person-outline"
              title="Username"
              value={username ? `@${username}` : "Not set"}
              colors={colors}
            />

            <AboutRow
              icon="sparkles-outline"
              title="Conversation interests"
              value={
                data.interests.length
                  ? data.interests.join(", ")
                  : "No interests added yet"
              }
              colors={colors}
            />

            <AboutRow
              icon="language-outline"
              title="Languages"
              value={language || "Not set"}
              colors={colors}
            />

            <AboutRow
              icon="location-outline"
              title="Country"
              value={country || "Not set"}
              colors={colors}
            />

            <AboutRow
              icon="location-outline"
              title="City"
              value={city || "Not set"}
              colors={colors}
            />

            <AboutRow
              icon="calendar-outline"
              title="Date of birth"
              value={dob || "Not set"}
              colors={colors}
            />

            <AboutRow
              icon="chatbubble-ellipses-outline"
              title="Quote"
              value={quote || "Add a quote"}
              colors={colors}
            />

            <AboutRow
              icon="calendar-number-outline"
              title="Joined 1Go"
              value={formatProfileDate(createdAt)}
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
            style={styles.modalBackdrop}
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
                        {formatPostTime(comment.createdAt)}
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
            {getProfileDisplayName(profile)}
          </Text>

          <Text style={[styles.postMeta, { color: colors.textSecondary }]}>
            @{getUsername(profile)} • {formatPostTime(post.createdAt)}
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
    <View
      style={[
        styles.aboutRow,
        {
          borderBottomColor: colors.divider,
        },
      ]}
    >
      <Ionicons name={icon} size={21} color={colors.textSecondary} />

      <View style={styles.aboutText}>
        <Text
          style={[
            styles.aboutTitle,
            {
              color: colors.textSecondary,
            },
          ]}
        >
          {title}
        </Text>

        <Text
          style={[
            styles.aboutValue,
            {
              color: colors.textPrimary,
            },
          ]}
        >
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

  topBackButton: {
    width: 40,
    height: 40,
    alignItems: "flex-start",
    justifyContent: "center",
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
    marginBottom: 6,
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

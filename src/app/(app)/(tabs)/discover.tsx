import { Ionicons } from "@expo/vector-icons";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import Constants from "expo-constants";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  AppState,
  Alert,
  Image,
  ImageStyle,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  StyleProp,
  Text,
  TextInput,
  useColorScheme,
  useWindowDimensions,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { supabase } from "@/lib/supabase";
import { themes, type ThemeColors } from "@/theme/colors";
import { useAuth } from "@/features/auth/AuthProvider";
import {
  getOfflineNetworkState,
  subscribeToOfflineNetwork,
} from "@/lib/offline/network";
import {
  cacheRecord,
  getCachedRecord,
  getFeedPosition,
  saveFeedPosition,
  getOfflinePreference,
  setOfflinePreference,
} from "@/lib/offline/cache-manager";
import {
  getStoredMedia,
  persistMediaForOffline,
} from "@/lib/offline/media-storage";

const ROOM_BUCKET = "room-media";
const PROFILE_BUCKET = "profile-media";
const SIGNED_URL_SECONDS = 60 * 60;

const roomImageCache = new Map<string, string>();
const avatarImageCache = new Map<string, string>();
const organizationImageCache = new Map<string, string>();

type DiscoveryCategory =
  "all" | "live" | "rooms" | "people" | "organizations" | "topics";

type DiscoverRoom = {
  id: string;
  name: string;
  description: string | null;
  image_url: string | null;
  category_id: string | null;
  category_name: string | null;
  room_type: string | null;
  visibility: string | null;
  status: string | null;
  start_time: string | null;
  expires_at: string | null;
  max_participants: number | null;
  current_participants: number | null;
  trending_score: number | null;
  matched_interests: number | null;
  resolvedImageUrl?: string | null;
};

type Person = {
  id: string;
  display_name: string | null;
  username: string | null;
  profile_photo_url: string | null;
  city: string | null;
  last_seen_at: string | null;
  follower_count: number;
  shared_interests: number;
  shared_rooms: number;
  recommendation_score: number;
  resolvedImageUrl?: string | null;
};

type Organization = {
  id: string;
  name: string | null;
  username: string | null;
  description: string | null;
  logo_url: string | null;
  city: string | null;
  is_verified: boolean;
  follower_count: number;
  matched_interests: number;
  recent_posts: number;
  recommendation_score: number;
  resolvedImageUrl?: string | null;
};

type Topic = {
  id: string;
  name: string;
  slug: string | null;
  active_rooms: number;
  recent_posts: number;
  recent_activity: number;
  trend_score: number;
};

type SearchResults = {
  rooms: DiscoverRoom[];
  people: Person[];
  organizations: Organization[];
  topics: Topic[];
};

type CachedDiscoverSearchResults = {
  results: SearchResults;
  roomParticipantCounts: Array<[string, number]>;
};

type CachedDiscoverSnapshot = {
  rooms: DiscoverRoom[];
  people: Person[];
  organizations: Organization[];
  topics: Topic[];
  joinedRoomIds: string[];
  joinedRoomsCheckFailed: boolean;
  roomParticipantCounts: Array<[string, number]>;
  roomCategoryAffinity: Array<[string, number]>;
  followedPeople: string[];
  followedOrganizations: string[];
  cachedAt: number;
};

function isExpoGoRuntime() {
  return Constants.appOwnership === "expo";
}

function isDiscoveryCategory(value: unknown): value is DiscoveryCategory {
  return categoryItems.some((item) => item.id === value);
}

function discoveryImageKey(
  kind: "room" | "person" | "organization",
  id: string,
) {
  return `discover-${kind}:${id}`;
}

type HashtagPost = {
  post_id: string;
  body: string | null;
  created_at: string;
  author_type: "person" | "organization";
  author_id: string;
  author_name: string;
  author_username: string | null;
  avatar_url: string | null;
  resolvedAvatarUrl?: string | null;
};

type SearchRoomRow = {
  id: string;
  name: string;
  description: string | null;
  image_url: string | null;
  category_id: string | null;
  room_type: string | null;
  visibility: string | null;
  status: string | null;
  start_time: string | null;
  expires_at: string | null;
  max_participants: number | null;
  current_participants: number | null;
  trending_score: number | null;
};

type SearchProfileRow = {
  id: string;
  display_name: string | null;
  username: string | null;
  profile_photo_url: string | null;
  city: string | null;
  last_seen_at: string | null;
};

type SearchOrganizationRow = {
  id: string;
  name: string | null;
  username: string | null;
  description: string | null;
  logo_url: string | null;
  city: string | null;
  is_verified: boolean;
};

type SearchTopicRow = {
  id: string;
  name: string;
  slug: string | null;
  status: string;
};

const categoryItems: {
  id: DiscoveryCategory;
  label: string;
  icon: keyof typeof Ionicons.glyphMap;
}[] = [
  { id: "all", label: "All", icon: "sparkles-outline" },
  { id: "live", label: "Live", icon: "radio-outline" },
  { id: "rooms", label: "Rooms", icon: "chatbubbles-outline" },
  { id: "people", label: "People", icon: "people-outline" },
  { id: "organizations", label: "Organizations", icon: "business-outline" },
  { id: "topics", label: "Topics", icon: "pricetags-outline" },
];

function firstNonEmpty(...values: Array<string | null | undefined>) {
  return values.find((value) => Boolean(value && value.trim()))?.trim() || "";
}

function formatCount(value: number | null | undefined) {
  const count = Number(value || 0);
  if (count >= 1000000)
    return `${(count / 1000000).toFixed(count % 1000000 === 0 ? 0 : 1)}M`;
  if (count >= 1000)
    return `${(count / 1000).toFixed(count % 1000 === 0 ? 0 : 1)}K`;
  return String(count);
}

function formatFollowerLabel(value: number | null | undefined) {
  return `${formatCount(value)} follower${Number(value || 0) === 1 ? "" : "s"}`;
}

function formatPeople(
  value: number | null | undefined,
  maximum?: number | null,
) {
  const currentNumber = Math.max(0, Number(value ?? 0));
  const max = Number(maximum ?? 0);
  const current = Number.isFinite(currentNumber)
    ? String(Math.floor(currentNumber))
    : "0";
  return `${current}/${Number.isFinite(max) && max > 0 ? String(Math.floor(max)) : "∞"}`;
}

function isHttpUrl(value: string | null | undefined) {
  return Boolean(value && /^https?:\/\//i.test(value));
}

async function resolveStorageUrl(
  bucket: string,
  value: string | null | undefined,
  cache: Map<string, string>,
) {
  const raw = String(value || "").trim();
  if (!raw) return null;
  if (isHttpUrl(raw)) return raw;

  const cacheKey = `${bucket}:${raw}`;
  const cached = cache.get(cacheKey);
  if (cached) return cached;

  const { data, error } = await supabase.storage
    .from(bucket)
    .createSignedUrl(raw, SIGNED_URL_SECONDS);

  if (error || !data?.signedUrl) {
    return null;
  }

  cache.set(cacheKey, data.signedUrl);
  return data.signedUrl;
}

function isEligibleForLive(room: DiscoverRoom) {
  if (room.status !== "active" || room.visibility !== "public") return false;
  if (!room.start_time || new Date(room.start_time).getTime() > Date.now()) {
    return false;
  }
  if (room.room_type === "permanent") return true;
  if (!room.expires_at) return true;
  return new Date(room.expires_at).getTime() > Date.now();
}

/** A room with a configured limit is joinable only when its live member
 * count can be verified and is below that limit. A missing/failed count fails
 * closed so a full room is never advertised as LIVE or recommended. */
function hasRoomCapacity(
  room: DiscoverRoom,
  participantCounts: Map<string, number>,
) {
  const maximum = Number(room.max_participants ?? 0);
  if (!Number.isFinite(maximum) || maximum <= 0) return true;
  const current = participantCounts.get(room.id);
  return (
    typeof current === "number" && Number.isFinite(current) && current < maximum
  );
}

async function getRoomParticipantCounts(roomIds: string[]) {
  const counts = new Map<string, number>();
  const ids = Array.from(new Set(roomIds.filter(Boolean)));
  for (let offset = 0; offset < ids.length; offset += 8) {
    const batch = ids.slice(offset, offset + 8);
    const results = await Promise.all(
      batch.map(async (roomId) => {
        try {
          const { data, error } = await (supabase as any).rpc(
            "get_room_participant_count",
            { p_room_id: roomId },
          );
          return [roomId, error ? Number.NaN : Number(data)] as const;
        } catch {
          return [roomId, Number.NaN] as const;
        }
      }),
    );
    results.forEach(([roomId, count]) => counts.set(roomId, count));
  }
  return counts;
}

/**
 * Public-room activity is calculated by a SECURITY DEFINER RPC because room
 * message RLS can prevent non-members from reading message rows directly.
 * A room is Live Now only when it has >=8 non-deleted messages in 5 minutes,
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
    console.warn(
      "[1Go Discover] Strict live-room activity unavailable:",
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

function uniqueById<T extends { id: string }>(items: T[]) {
  const map = new Map<string, T>();
  items.forEach((item) => map.set(item.id, item));
  return [...map.values()];
}

/** A stable 0..1 value for an item during one recommendation refresh. */
function recommendationVariation(id: string, seed: number) {
  const value = `${id}:${seed}`;
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0) / 4294967295;
}

function nextRecommendationSeed() {
  return Date.now() + Math.floor(Math.random() * 1_000_000);
}

function SkeletonBar({
  colors,
  width = "100%" as const,
  height = 14,
}: {
  colors: ThemeColors;
  width?: number | `${number}%`;
  height?: number;
}) {
  return (
    <View
      style={{
        width,
        height,
        borderRadius: 7,
        backgroundColor: colors.disabledBackground,
      }}
    />
  );
}

function SectionEmpty({
  colors,
  icon,
  title,
  description,
}: {
  colors: ThemeColors;
  icon: keyof typeof Ionicons.glyphMap;
  title: string;
  description: string;
}) {
  return (
    <View
      style={[
        styles.sectionEmpty,
        {
          backgroundColor: colors.surface,
          borderColor: colors.border,
        },
      ]}
    >
      <View
        style={[
          styles.emptyIcon,
          { backgroundColor: colors.disabledBackground },
        ]}
      >
        <Ionicons name={icon} size={22} color={colors.primary} />
      </View>
      <View style={styles.emptyTextBlock}>
        <Text style={[styles.emptyTitle, { color: colors.textPrimary }]}>
          {title}
        </Text>
        <Text
          style={[styles.emptyDescription, { color: colors.textSecondary }]}
        >
          {description}
        </Text>
      </View>
    </View>
  );
}

export default function DiscoverScreen() {
  const colorScheme = useColorScheme();
  const { height, width } = useWindowDimensions();
  const { session } = useAuth();
  const currentUserId = session?.userId ?? null;
  const routeParams = useLocalSearchParams<{ hashtag?: string | string[] }>();
  const rawHashtag = Array.isArray(routeParams.hashtag)
    ? routeParams.hashtag[0]
    : routeParams.hashtag;
  const requestedHashtag = String(rawHashtag ?? "")
    .trim()
    .replace(/^#+/, "")
    .replace(/[^a-zA-Z0-9_]/g, "")
    .slice(0, 50)
    .toLowerCase();
  const colors: ThemeColors =
    colorScheme === "dark"
      ? themes.electricAzure.dark
      : themes.electricAzure.light;

  const [search, setSearch] = useState("");
  const [activeCategory, setActiveCategory] =
    useState<DiscoveryCategory>("all");
  const [rooms, setRooms] = useState<DiscoverRoom[]>([]);
  const [people, setPeople] = useState<Person[]>([]);
  const [organizations, setOrganizations] = useState<Organization[]>([]);
  const [topics, setTopics] = useState<Topic[]>([]);
  const [liveRoomIds, setLiveRoomIds] = useState<Set<string>>(new Set());
  const [roomParticipantCounts, setRoomParticipantCounts] = useState<
    Map<string, number>
  >(new Map());
  const [joinedRoomIds, setJoinedRoomIds] = useState<Set<string>>(new Set());
  const [joinedRoomsCheckFailed, setJoinedRoomsCheckFailed] = useState(false);
  const [categoryScrollOffset, setCategoryScrollOffset] = useState(0);
  const [categoryContentWidth, setCategoryContentWidth] = useState(0);
  const [categoryViewportWidth, setCategoryViewportWidth] = useState(0);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshingRooms, setRefreshingRooms] = useState(false);
  const [refreshingPeople, setRefreshingPeople] = useState(false);
  const [roomRecommendationSeed, setRoomRecommendationSeed] = useState(1);
  const [peopleRecommendationSeed, setPeopleRecommendationSeed] = useState(1);
  const [roomCategoryAffinity, setRoomCategoryAffinity] = useState<
    Map<string, number>
  >(new Map());
  const [errorMessage, setErrorMessage] = useState("");
  const [searchLoading, setSearchLoading] = useState(false);
  const [activeHashtag, setActiveHashtag] = useState("");
  const [hashtagPosts, setHashtagPosts] = useState<HashtagPost[]>([]);
  const [hashtagLoading, setHashtagLoading] = useState(false);
  const [hashtagError, setHashtagError] = useState("");
  const [searchResults, setSearchResults] = useState<SearchResults>({
    rooms: [],
    people: [],
    organizations: [],
    topics: [],
  });
  const [followedPeople, setFollowedPeople] = useState<Set<string>>(new Set());
  const [followedOrganizations, setFollowedOrganizations] = useState<
    Set<string>
  >(new Set());
  const [pendingFollowIds, setPendingFollowIds] = useState<Set<string>>(
    new Set(),
  );

  const scrollRef = useRef<ScrollView>(null);
  const categoryScrollRef = useRef<ScrollView>(null);
  const searchRequestRef = useRef(0);
  const hashtagRequestRef = useRef(0);
  const recentlyShownRoomIdsRef = useRef<string[]>([]);
  const recentlyShownPeopleIdsRef = useRef<string[]>([]);
  const cachedSnapshotRef = useRef<CachedDiscoverSnapshot | null>(null);
  const discoveryScrollOffsetRef = useRef(0);
  const scrollSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cacheHydratedRef = useRef(false);

  const isSmallScreen = height < 700;
  const isVerySmallScreen = height < 640;
  const horizontalPadding = Math.max(18, Math.min(24, width * 0.055));

  const liveRooms = useMemo(
    () =>
      rooms
        .filter(
          (room) =>
            isEligibleForLive(room) &&
            hasRoomCapacity(room, roomParticipantCounts) &&
            liveRoomIds.has(room.id),
        )
        .slice(0, 5),
    [rooms, liveRoomIds, roomParticipantCounts],
  );

  const roomsForYou = useMemo(() => {
    // Fail closed if membership status could not be verified: never risk showing
    // a room the user may already have joined in this recommendation section.
    if (joinedRoomsCheckFailed) return [];

    const liveIds = new Set(liveRooms.map((room) => room.id));
    const availableRooms = rooms.filter(
      (room) =>
        !joinedRoomIds.has(room.id) &&
        hasRoomCapacity(room, roomParticipantCounts),
    );
    const nonLiveRooms = availableRooms.filter((room) => !liveIds.has(room.id));
    const candidates = nonLiveRooms.length ? nonLiveRooms : availableRooms;
    const recentlyShown = new Set(recentlyShownRoomIdsRef.current);

    return candidates
      .map((room, index) => {
        const categoryAffinity = room.category_id
          ? (roomCategoryAffinity.get(room.category_id) ?? 0)
          : 0;
        const interestMatch = Number(room.matched_interests ?? 0);
        const trending = Math.max(0, Number(room.trending_score ?? 0));
        const recencyPenalty = recentlyShown.has(room.id) ? 34 : 0;
        const serverOrderBoost = Math.max(0, candidates.length - index) * 0.18;
        const refreshVariation =
          recommendationVariation(room.id, roomRecommendationSeed) * 8;

        const score =
          interestMatch * 15 +
          categoryAffinity * 11 +
          Math.log1p(trending) * 2 +
          serverOrderBoost +
          refreshVariation -
          recencyPenalty;

        return { room, score };
      })
      .sort((a, b) => b.score - a.score)
      .slice(0, 8)
      .map(({ room }) => room);
  }, [
    rooms,
    liveRooms,
    joinedRoomIds,
    joinedRoomsCheckFailed,
    roomCategoryAffinity,
    roomRecommendationSeed,
    roomParticipantCounts,
  ]);

  const peopleToMeet = useMemo(() => {
    const recentlyShown = new Set(recentlyShownPeopleIdsRef.current);

    return people
      .filter((person) => person.id && !followedPeople.has(person.id))
      .map((person, index) => {
        const sharedInterests = Number(person.shared_interests ?? 0);
        const sharedRooms = Number(person.shared_rooms ?? 0);
        const recommendationScore = Math.max(
          0,
          Number(person.recommendation_score ?? 0),
        );
        const recencyPenalty = recentlyShown.has(person.id) ? 38 : 0;
        const serverOrderBoost = Math.max(0, people.length - index) * 0.15;
        const refreshVariation =
          recommendationVariation(person.id, peopleRecommendationSeed) * 9;

        const score =
          sharedInterests * 15 +
          sharedRooms * 17 +
          Math.log1p(recommendationScore) * 2 +
          serverOrderBoost +
          refreshVariation -
          recencyPenalty;

        return { person, score };
      })
      .sort((a, b) => b.score - a.score)
      .map(({ person }) => person);
  }, [people, followedPeople, peopleRecommendationSeed]);

  const runRpc = useCallback(
    async <T,>(fn: string, args: Record<string, unknown>) => {
      const { data, error } = await (supabase as any).rpc(fn, args);
      if (error) throw error;
      return (data || []) as T[];
    },
    [],
  );

  const resolveRoomImages = useCallback(async (items: DiscoverRoom[]) => {
    return Promise.all(
      items.map(async (room) => ({
        ...room,
        resolvedImageUrl: await resolveStorageUrl(
          ROOM_BUCKET,
          room.image_url,
          roomImageCache,
        ),
      })),
    );
  }, []);

  const resolvePeopleImages = useCallback(async (items: Person[]) => {
    return Promise.all(
      items.map(async (person) => ({
        ...person,
        resolvedImageUrl: await resolveStorageUrl(
          PROFILE_BUCKET,
          person.profile_photo_url,
          avatarImageCache,
        ),
      })),
    );
  }, []);

  const resolveOrganizationImages = useCallback(
    async (items: Organization[]) => {
      return Promise.all(
        items.map(async (organization) => ({
          ...organization,
          resolvedImageUrl: await resolveStorageUrl(
            PROFILE_BUCKET,
            organization.logo_url,
            organizationImageCache,
          ),
        })),
      );
    },
    [],
  );

  const loadHashtagPosts = useCallback(async (tag: string) => {
    const normalized = tag
      .trim()
      .replace(/^#+/, "")
      .replace(/[^a-zA-Z0-9_]/g, "")
      .toLowerCase()
      .slice(0, 50);
    const requestId = ++hashtagRequestRef.current;
    if (!normalized) {
      setHashtagPosts([]);
      setHashtagLoading(false);
      setHashtagError("");
      return;
    }

    setHashtagLoading(true);
    setHashtagError("");
    try {
      const network = await getOfflineNetworkState();
      if (!network.isOnline) {
        if (currentUserId && !isExpoGoRuntime()) {
          const cached = await getCachedRecord<HashtagPost[]>(
            currentUserId,
            "discover_hashtag",
            normalized,
          );
          if (requestId !== hashtagRequestRef.current) return;
          setHashtagPosts(
            (cached?.data ?? []).map((post) => ({
              ...post,
              resolvedAvatarUrl: null,
            })),
          );
          setHashtagError(
            cached ? "" : "This hashtag has not been loaded on this device yet.",
          );
        } else {
          setHashtagPosts([]);
          setHashtagError("Connect to the internet to load hashtag posts.");
        }
        return;
      }

      const { data, error } = await (supabase as any).rpc(
        "get_discover_hashtag_posts",
        { p_hashtag: normalized, p_limit: 50 },
      );
      if (error) throw error;
      if (requestId !== hashtagRequestRef.current) return;

      const rows = (data ?? []) as HashtagPost[];
      const prepared = await Promise.all(
        rows.map(async (post) => ({
          ...post,
          resolvedAvatarUrl: await resolveStorageUrl(
            PROFILE_BUCKET,
            post.avatar_url,
            avatarImageCache,
          ),
        })),
      );
      if (requestId === hashtagRequestRef.current) {
        setHashtagPosts(prepared);
        if (currentUserId && !isExpoGoRuntime()) {
          try {
            await cacheRecord(
              currentUserId,
              "discover_hashtag",
              normalized,
              rows,
              { serverUpdatedAt: new Date().toISOString() },
            );
          } catch {
            // Keep Discover usable if encrypted local storage is unavailable.
          }
        }
      }
    } catch (error) {
      if (requestId !== hashtagRequestRef.current) return;
      console.error("[1Go Discover] Hashtag search failed:", error);
      setHashtagError(
        error instanceof Error
          ? error.message
          : "Hashtag posts could not be loaded.",
      );
    } finally {
      if (requestId === hashtagRequestRef.current) setHashtagLoading(false);
    }
  }, [currentUserId]);

  useEffect(() => {
    if (!requestedHashtag) return;
    setActiveHashtag(requestedHashtag);
    setSearch(`#${requestedHashtag}`);
    setActiveCategory("topics");
    requestAnimationFrame(() =>
      scrollRef.current?.scrollTo({ y: 0, animated: false }),
    );
  }, [requestedHashtag]);

  useEffect(() => {
    if (activeHashtag) {
      searchRequestRef.current += 1;
      setSearchLoading(false);
      void loadHashtagPosts(activeHashtag);
      return;
    }
    hashtagRequestRef.current += 1;
    setHashtagPosts([]);
    setHashtagLoading(false);
    setHashtagError("");
  }, [activeHashtag, loadHashtagPosts]);

  const loadDiscovery = useCallback(async () => {
    setErrorMessage("");

    // Each section loads independently so a single unavailable recommendation
    // RPC does not blank the rest of Discover.
    const results = await Promise.allSettled([
      runRpc<DiscoverRoom>("get_discover_rooms", { p_limit: 100 }),
      runRpc<Person>("get_people_to_meet", { p_limit: 80 }),
      runRpc<Organization>("get_discover_organizations", { p_limit: 12 }),
      runRpc<Topic>("get_trending_discovery_topics", { p_limit: 8 }),
    ]);

    const [roomResult, peopleResult, organizationResult, topicResult] = results;
    const roomRows = roomResult.status === "fulfilled" ? roomResult.value : [];
    const peopleRows =
      peopleResult.status === "fulfilled" ? peopleResult.value : [];
    const organizationRows =
      organizationResult.status === "fulfilled" ? organizationResult.value : [];
    const topicRows =
      topicResult.status === "fulfilled" ? topicResult.value : [];

    results.forEach((result, index) => {
      if (result.status === "rejected") {
        console.warn(
          "[1Go Discover] Section load failed:",
          ["rooms", "people", "organizations", "topics"][index],
          result.reason,
        );
      }
    });

    const [resolvedRooms, resolvedPeople, resolvedOrganizations] =
      await Promise.all([
        resolveRoomImages(roomRows),
        resolvePeopleImages(peopleRows),
        resolveOrganizationImages(organizationRows),
      ]);

    const participantCounts = await getRoomParticipantCounts(
      resolvedRooms
        .filter((room) => Number(room.max_participants ?? 0) > 0)
        .map((room) => room.id),
    );
    const roomsWithCounts = resolvedRooms.map((room) => ({
      ...room,
      current_participants:
        participantCounts.get(room.id) !== undefined &&
        Number.isFinite(participantCounts.get(room.id))
          ? participantCounts.get(room.id)!
          : room.current_participants,
    }));
    const eligibleRoomIds = roomsWithCounts
      .filter(
        (room) =>
          isEligibleForLive(room) && hasRoomCapacity(room, participantCounts),
      )
      .map((room) => room.id);
    const strictLiveIds = await getStrictLiveRoomIds(eligibleRoomIds);

    let joinedIds = new Set<string>();
    let membershipHistoryIds = new Set<string>();
    let membershipCheckFailed = false;
    let loadedUserId: string | null = null;
    try {
      const { data: authData, error: authError } =
        await supabase.auth.getUser();
      if (authError) throw authError;
      loadedUserId = authData.user?.id ?? null;

      if (loadedUserId) {
        const membershipRpc = await (supabase as any).rpc(
          "get_discover_joined_room_ids",
        );

        if (!membershipRpc.error && Array.isArray(membershipRpc.data)) {
          joinedIds = new Set(
            membershipRpc.data
              .map((row: any) => String(row.room_id ?? row.id ?? ""))
              .filter(Boolean),
          );
        } else {
          if (membershipRpc.error) {
            console.warn(
              "[1Go Discover] Joined-room RPC unavailable; using membership query:",
              membershipRpc.error,
            );
          }
          const membershipResult = await supabase
            .from("room_members")
            .select("room_id, status")
            .eq("user_id", loadedUserId);

          if (membershipResult.error) throw membershipResult.error;
          joinedIds = new Set(
            (membershipResult.data ?? [])
              .filter(
                (row: any) => row.status === "active" || row.status === "muted",
              )
              .map((row: any) => String(row.room_id ?? ""))
              .filter(Boolean),
          );
        }
      }
    } catch (membershipError) {
      membershipCheckFailed = true;
      console.warn(
        "[1Go Discover] Unable to verify joined rooms; hiding Rooms For You until it succeeds:",
        membershipError,
      );
    }

    // Learn the categories the user has joined before, not only their currently
    // active memberships. This query is deliberately best-effort: it must not
    // prevent Discover from loading if historical rows are unavailable.
    const nextCategoryAffinity = new Map<string, number>();
    if (loadedUserId) {
      try {
        const historyResult = await supabase
          .from("room_members")
          .select("room_id, status")
          .eq("user_id", loadedUserId)
          .limit(500);

        if (!historyResult.error) {
          membershipHistoryIds = new Set(
            (historyResult.data ?? [])
              .filter((row: any) => {
                const status = String(row.status ?? "").toLowerCase();
                return !["removed", "banned", "rejected"].includes(status);
              })
              .map((row: any) => String(row.room_id ?? ""))
              .filter(Boolean),
          );
        } else {
          console.warn(
            "[1Go Discover] Room history unavailable for recommendations:",
            historyResult.error,
          );
        }

        const historyRoomIds = [
          ...new Set([...joinedIds, ...membershipHistoryIds]),
        ].slice(0, 500);
        if (historyRoomIds.length) {
          const categoryResult = await supabase
            .from("rooms")
            .select("id, category_id")
            .in("id", historyRoomIds);

          if (!categoryResult.error) {
            (categoryResult.data ?? []).forEach((row: any) => {
              const categoryId = String(row.category_id ?? "");
              if (categoryId) {
                nextCategoryAffinity.set(
                  categoryId,
                  (nextCategoryAffinity.get(categoryId) ?? 0) + 1,
                );
              }
            });
          } else {
            console.warn(
              "[1Go Discover] Room-category history unavailable:",
              categoryResult.error,
            );
          }
        }
      } catch (historyError) {
        console.warn(
          "[1Go Discover] Could not calculate room-category preferences:",
          historyError,
        );
      }
    }

    if (roomResult.status === "fulfilled") {
      setRooms(roomsWithCounts);
      setRoomParticipantCounts(participantCounts);
      setLiveRoomIds(strictLiveIds);
    }
    if (peopleResult.status === "fulfilled") {
      setPeople(
        resolvedPeople
          .filter((person) => person.id)
          .sort(
            (a, b) =>
              (b.shared_interests ?? 0) - (a.shared_interests ?? 0) ||
              (b.shared_rooms ?? 0) - (a.shared_rooms ?? 0) ||
              (b.recommendation_score ?? 0) - (a.recommendation_score ?? 0),
          ),
      );
    }
    if (organizationResult.status === "fulfilled") {
      setOrganizations(resolvedOrganizations);
    }
    if (topicResult.status === "fulfilled") {
      setTopics(topicRows);
    }
    setRoomCategoryAffinity(nextCategoryAffinity);
    if (!membershipCheckFailed) {
      setJoinedRoomIds(joinedIds);
      setJoinedRoomsCheckFailed(false);
    } else {
      setJoinedRoomsCheckFailed(true);
    }

    const successfulSections = results.filter(
      (result) => result.status === "fulfilled",
    ).length;
    if (successfulSections === 0) {
      throw new Error(
        "Discover recommendations could not be loaded. Please try again.",
      );
    }

    return {
      rooms: roomResult.status === "fulfilled" ? roomsWithCounts : null,
      people:
        peopleResult.status === "fulfilled"
          ? resolvedPeople
              .filter((person) => person.id)
              .sort(
                (a, b) =>
                  (b.shared_interests ?? 0) - (a.shared_interests ?? 0) ||
                  (b.shared_rooms ?? 0) - (a.shared_rooms ?? 0) ||
                  (b.recommendation_score ?? 0) - (a.recommendation_score ?? 0),
              )
          : null,
      organizations:
        organizationResult.status === "fulfilled" ? resolvedOrganizations : null,
      topics: topicResult.status === "fulfilled" ? topicRows : null,
      joinedRoomIds: membershipCheckFailed ? null : Array.from(joinedIds),
      joinedRoomsCheckFailed: membershipCheckFailed,
      roomParticipantCounts:
        roomResult.status === "fulfilled"
          ? Array.from(participantCounts.entries())
          : null,
      roomCategoryAffinity: Array.from(nextCategoryAffinity.entries()),
    };
  }, [
    currentUserId,
    resolveOrganizationImages,
    resolvePeopleImages,
    resolveRoomImages,
    runRpc,
  ]);

  const loadInitialFollowState = useCallback(
    async (peopleIds: string[], organizationIds: string[]) => {
      const { data: authData, error: authError } =
        await supabase.auth.getUser();
      if (authError) throw authError;
      const userId = authData.user?.id;
      if (!userId) {
        const emptyPeople = new Set<string>();
        const emptyOrganizations = new Set<string>();
        setFollowedPeople(emptyPeople);
        setFollowedOrganizations(emptyOrganizations);
        return {
          followedPeople: emptyPeople,
          followedOrganizations: emptyOrganizations,
        };
      }

      // These queries must be scoped to the current user. Without follower_id,
      // Discover incorrectly treats anyone followed by any user as followed by me.
      const [peopleResult, organizationsResult] = await Promise.all([
        peopleIds.length
          ? supabase
              .from("user_follows")
              .select("followed_user_id")
              .eq("follower_id", userId)
              .in("followed_user_id", peopleIds)
          : Promise.resolve({ data: [], error: null }),
        organizationIds.length
          ? supabase
              .from("user_follows")
              .select("followed_organization_id")
              .eq("follower_id", userId)
              .in("followed_organization_id", organizationIds)
          : Promise.resolve({ data: [], error: null }),
      ]);

      const nextFollowedPeople = peopleResult.error
        ? null
        : new Set(
            (peopleResult.data || [])
              .map((row: any) => String(row.followed_user_id ?? ""))
              .filter(Boolean),
          );
      const nextFollowedOrganizations = organizationsResult.error
        ? null
        : new Set(
            (organizationsResult.data || [])
              .map((row: any) => String(row.followed_organization_id ?? ""))
              .filter(Boolean),
          );

      if (nextFollowedPeople) setFollowedPeople(nextFollowedPeople);
      if (nextFollowedOrganizations)
        setFollowedOrganizations(nextFollowedOrganizations);

      return {
        followedPeople: nextFollowedPeople,
        followedOrganizations: nextFollowedOrganizations,
      };
    },
    [],
  );

  const restoreCachedDiscovery = useCallback(async () => {
    if (!currentUserId || isExpoGoRuntime()) return false;

    try {
      const cached = await getCachedRecord<CachedDiscoverSnapshot>(
        currentUserId,
        "discover_home",
        "main",
      );
      if (!cached?.data) return false;

      const snapshot = cached.data;
      const hydrateImages = async <T extends { id: string }>(
        items: T[],
        kind: "room" | "person" | "organization",
      ): Promise<Array<T & { resolvedImageUrl?: string | null }>> =>
        Promise.all(
          (items ?? []).map(async (item) => {
            try {
              const stored = await getStoredMedia(
                currentUserId,
                discoveryImageKey(kind, item.id),
              );
              return { ...item, resolvedImageUrl: stored?.localUri ?? null };
            } catch {
              return { ...item, resolvedImageUrl: null };
            }
          }),
        );

      const [cachedRooms, cachedPeople, cachedOrganizations] =
        await Promise.all([
          hydrateImages(snapshot.rooms ?? [], "room"),
          hydrateImages(snapshot.people ?? [], "person"),
          hydrateImages(snapshot.organizations ?? [], "organization"),
        ]);

      const hydratedSnapshot: CachedDiscoverSnapshot = {
        ...snapshot,
        rooms: cachedRooms as DiscoverRoom[],
        people: cachedPeople as Person[],
        organizations: cachedOrganizations as Organization[],
      };
      cachedSnapshotRef.current = hydratedSnapshot;

      setRooms(hydratedSnapshot.rooms);
      setPeople(hydratedSnapshot.people);
      setOrganizations(hydratedSnapshot.organizations);
      setTopics(hydratedSnapshot.topics ?? []);
      setJoinedRoomIds(new Set(hydratedSnapshot.joinedRoomIds ?? []));
      setJoinedRoomsCheckFailed(
        hydratedSnapshot.joinedRoomsCheckFailed === true,
      );
      setRoomParticipantCounts(
        new Map(hydratedSnapshot.roomParticipantCounts ?? []),
      );
      setRoomCategoryAffinity(
        new Map(hydratedSnapshot.roomCategoryAffinity ?? []),
      );
      setFollowedPeople(new Set(hydratedSnapshot.followedPeople ?? []));
      setFollowedOrganizations(
        new Set(hydratedSnapshot.followedOrganizations ?? []),
      );

      // Live state is time-sensitive and is intentionally not restored offline.
      setLiveRoomIds(new Set());

      const savedCategory = await getOfflinePreference<unknown>(
        currentUserId,
        "discover.activeCategory",
        "all",
      );
      if (isDiscoveryCategory(savedCategory)) {
        setActiveCategory(savedCategory);
      }

      const savedPosition = await getFeedPosition(
        currentUserId,
        "discover:main",
      );
      if (savedPosition) {
        discoveryScrollOffsetRef.current = savedPosition.offsetY;
        requestAnimationFrame(() => {
          requestAnimationFrame(() => {
            scrollRef.current?.scrollTo({
              y: Math.max(0, savedPosition.offsetY),
              animated: false,
            });
          });
        });
      }

      cacheHydratedRef.current = true;
      setErrorMessage("");
      setLoading(false);
      return true;
    } catch {
      // Keep the existing online path available when local storage is absent.
      return false;
    }
  }, [currentUserId]);

  const persistDiscoverySnapshot = useCallback(
    async (snapshot: CachedDiscoverSnapshot) => {
      if (!currentUserId || isExpoGoRuntime()) return;
      try {
        const persistPreviewImages = async <T extends {
          id: string;
          resolvedImageUrl?: string | null;
        }>(
          items: T[],
          kind: "room" | "person" | "organization",
          cacheLimit: number,
        ): Promise<T[]> =>
          Promise.all(
            (items ?? []).map(async (item, index) => {
              if (index >= cacheLimit || !item.resolvedImageUrl) {
                return { ...item, resolvedImageUrl: null };
              }
              try {
                const stored = await persistMediaForOffline(currentUserId, {
                  mediaKey: discoveryImageKey(kind, item.id),
                  uri: item.resolvedImageUrl,
                  mimeType: "image/jpeg",
                  pinned: false,
                });
                return { ...item, resolvedImageUrl: stored.localUri };
              } catch {
                return { ...item, resolvedImageUrl: null };
              }
            }),
          );

        // Store thumbnails for the initial recommendation cards only, limiting
        // background data use while keeping the most immediately visible content.
        const [cachedRooms, cachedPeople, cachedOrganizations] =
          await Promise.all([
            persistPreviewImages(snapshot.rooms, "room", 8),
            persistPreviewImages(snapshot.people, "person", 10),
            persistPreviewImages(snapshot.organizations, "organization", 10),
          ]);

        const persistedSnapshot: CachedDiscoverSnapshot = {
          ...snapshot,
          rooms: cachedRooms as DiscoverRoom[],
          people: cachedPeople as Person[],
          organizations: cachedOrganizations as Organization[],
          cachedAt: Date.now(),
        };
        await cacheRecord(
          currentUserId,
          "discover_home",
          "main",
          persistedSnapshot,
          { serverUpdatedAt: new Date().toISOString() },
        );
        cachedSnapshotRef.current = persistedSnapshot;
        cacheHydratedRef.current = true;
      } catch {
        // Do not block Discover if encrypted local storage is unavailable.
      }
    },
    [currentUserId],
  );

  const loadEverything = useCallback(
    async (showFullLoader = true) => {
      let restoredFromCache = false;
      if (currentUserId && !isExpoGoRuntime()) {
        restoredFromCache = await restoreCachedDiscovery();
      }

      if (showFullLoader && !restoredFromCache) setLoading(true);

      const network = await getOfflineNetworkState();
      if (!network.isOnline) {
        setLiveRoomIds(new Set());
        setErrorMessage(
          restoredFromCache
            ? ""
            : "Connect to the internet to load Discovery. Previously loaded Discovery content will appear here after it has been cached on this device.",
        );
        setLoading(false);
        return;
      }

      try {
        setErrorMessage("");
        const discoveryData = await loadDiscovery();
        const previous = cachedSnapshotRef.current;
        const followState = await loadInitialFollowState(
          (discoveryData.people ?? previous?.people ?? []).map(
            (person) => person.id,
          ),
          (discoveryData.organizations ?? previous?.organizations ?? []).map(
            (organization) => organization.id,
          ),
        );

        const snapshot: CachedDiscoverSnapshot = {
          rooms: discoveryData.rooms ?? previous?.rooms ?? [],
          people: discoveryData.people ?? previous?.people ?? [],
          organizations:
            discoveryData.organizations ?? previous?.organizations ?? [],
          topics: discoveryData.topics ?? previous?.topics ?? [],
          joinedRoomIds:
            discoveryData.joinedRoomIds ?? previous?.joinedRoomIds ?? [],
          joinedRoomsCheckFailed: discoveryData.joinedRoomsCheckFailed === true,
          roomParticipantCounts:
            discoveryData.roomParticipantCounts ??
            previous?.roomParticipantCounts ??
            [],
          roomCategoryAffinity:
            discoveryData.roomCategoryAffinity ??
            previous?.roomCategoryAffinity ??
            [],
          followedPeople: Array.from(
            followState.followedPeople ??
              new Set(previous?.followedPeople ?? []),
          ),
          followedOrganizations: Array.from(
            followState.followedOrganizations ??
              new Set(previous?.followedOrganizations ?? []),
          ),
          cachedAt: Date.now(),
        };
        await persistDiscoverySnapshot(snapshot);
      } catch (error: any) {
        console.error("[1Go Discover] Load failed:", error);
        if (!restoredFromCache) {
          setErrorMessage(error?.message || "Discover could not be loaded.");
        } else {
          setErrorMessage("");
        }
      } finally {
        setLoading(false);
      }
    },
    [
      currentUserId,
      loadDiscovery,
      loadInitialFollowState,
      persistDiscoverySnapshot,
      restoreCachedDiscovery,
    ],
  );

  useEffect(() => {
    if (!currentUserId || isExpoGoRuntime() || !cacheHydratedRef.current) return;
    void setOfflinePreference(
      currentUserId,
      "discover.activeCategory",
      activeCategory,
    ).catch(() => undefined);
  }, [activeCategory, currentUserId]);

  useFocusEffect(
    useCallback(() => {
      setCategoryScrollOffset(0);
      categoryScrollRef.current?.scrollTo({ x: 0, animated: false });
      void loadEverything(true);

      const unsubscribeNetwork = subscribeToOfflineNetwork((state) => {
        if (state.isOnline) void loadEverything(false);
      });
      const appStateSubscription = AppState.addEventListener(
        "change",
        (state) => {
          if (state === "active") void loadEverything(false);
        },
      );

      return () => {
        unsubscribeNetwork();
        appStateSubscription.remove();
        if (scrollSaveTimerRef.current) {
          clearTimeout(scrollSaveTimerRef.current);
          scrollSaveTimerRef.current = null;
        }
        if (currentUserId && !isExpoGoRuntime()) {
          void saveFeedPosition(currentUserId, "discover:main", {
            itemId: null,
            offsetY: discoveryScrollOffsetRef.current,
          }).catch(() => undefined);
        }
      };
    }, [currentUserId, loadEverything]),
  );

  const handleRefresh = useCallback(async () => {
    setRefreshing(true);
    setRoomRecommendationSeed(nextRecommendationSeed());
    setPeopleRecommendationSeed(nextRecommendationSeed());
    try {
      await loadEverything(false);
    } finally {
      setRefreshing(false);
    }
  }, [loadEverything]);

  const refreshRoomSuggestions = useCallback(async () => {
    if (refreshingRooms) return;
    setRefreshingRooms(true);
    setRoomRecommendationSeed(nextRecommendationSeed());
    try {
      const rows = await runRpc<DiscoverRoom>("get_discover_rooms", {
        p_limit: 100,
      });
      const resolved = await resolveRoomImages(rows);
      const participantCounts = await getRoomParticipantCounts(
        resolved
          .filter((room) => Number(room.max_participants ?? 0) > 0)
          .map((room) => room.id),
      );
      const resolvedWithCounts = resolved.map((room) => ({
        ...room,
        current_participants:
          participantCounts.get(room.id) !== undefined &&
          Number.isFinite(participantCounts.get(room.id))
            ? participantCounts.get(room.id)!
            : room.current_participants,
      }));
      const refreshedLiveIds = await getStrictLiveRoomIds(
        resolvedWithCounts
          .filter(
            (room) =>
              isEligibleForLive(room) &&
              hasRoomCapacity(room, participantCounts),
          )
          .map((room) => room.id),
      );
      setLiveRoomIds(refreshedLiveIds);
      setRoomParticipantCounts(participantCounts);
      setRooms(resolvedWithCounts);
    } catch (error: any) {
      console.error("[1Go Discover] Room suggestions refresh failed:", error);
      Alert.alert(
        "Couldn't refresh rooms",
        error?.message || "Please try again.",
      );
    } finally {
      setRefreshingRooms(false);
    }
  }, [refreshingRooms, resolveRoomImages, runRpc]);

  const refreshPeopleSuggestions = useCallback(async () => {
    if (refreshingPeople) return;
    setRefreshingPeople(true);
    setPeopleRecommendationSeed(nextRecommendationSeed());
    try {
      const rows = await runRpc<Person>("get_people_to_meet", {
        p_limit: 80,
      });
      const resolved = await resolvePeopleImages(
        rows.filter((person) => person.id),
      );
      setPeople(resolved);

      // Refresh follow state for the newly returned people without touching
      // organization follow state or any other Discover section.
      const userId = (await supabase.auth.getUser()).data.user?.id;
      const personIds = resolved.map((person) => person.id);
      if (userId && personIds.length) {
        const followResult = await supabase
          .from("user_follows")
          .select("followed_user_id")
          .eq("follower_id", userId)
          .in("followed_user_id", personIds);
        if (!followResult.error) {
          const refreshedFollowedIds = new Set(
            (followResult.data ?? [])
              .map((row: any) => String(row.followed_user_id ?? ""))
              .filter(Boolean),
          );
          setFollowedPeople((current) => {
            const next = new Set(current);
            personIds.forEach((id) => next.delete(id));
            refreshedFollowedIds.forEach((id) => next.add(id));
            return next;
          });
        }
      }
    } catch (error: any) {
      console.error("[1Go Discover] People suggestions refresh failed:", error);
      Alert.alert(
        "Couldn't refresh people",
        error?.message || "Please try again.",
      );
    } finally {
      setRefreshingPeople(false);
    }
  }, [refreshingPeople, resolvePeopleImages, runRpc]);

  const runSearch = useCallback(
    async (value: string) => {
      const query = value.trim();
      const requestId = ++searchRequestRef.current;

      if (query.length < 2) {
        setSearchResults({
          rooms: [],
          people: [],
          organizations: [],
          topics: [],
        });
        setSearchLoading(false);
        return;
      }

      setSearchLoading(true);

      try {
        const network = await getOfflineNetworkState();
        const cacheKey = query.toLowerCase().replace(/\s+/g, " ").slice(0, 120);
        if (!network.isOnline) {
          if (currentUserId && !isExpoGoRuntime()) {
            const cached = await getCachedRecord<CachedDiscoverSearchResults>(
              currentUserId,
              "discover_search",
              cacheKey,
            );
            if (requestId !== searchRequestRef.current) return;
            if (cached?.data?.results) {
              setSearchResults(cached.data.results);
              setRoomParticipantCounts((current) =>
                new Map([
                  ...current.entries(),
                  ...(cached.data.roomParticipantCounts ?? []),
                ]),
              );
            } else {
              setSearchResults({
                rooms: [],
                people: [],
                organizations: [],
                topics: [],
              });
            }
          } else {
            setSearchResults({
              rooms: [],
              people: [],
              organizations: [],
              topics: [],
            });
          }
          return;
        }

        const pattern = `%${query}%`;

        const [
          roomNameResult,
          roomDescriptionResult,
          profileNameResult,
          profileUsernameResult,
          orgNameResult,
          orgUsernameResult,
          orgDescriptionResult,
          topicNameResult,
          topicSlugResult,
        ] = await Promise.all([
          supabase
            .from("rooms")
            .select(
              "id, name, description, image_url, category_id, room_type, visibility, status, start_time, expires_at, max_participants, current_participants, trending_score",
            )
            .eq("visibility", "public")
            .eq("status", "active")
            .ilike("name", pattern)
            .order("trending_score", { ascending: false })
            .limit(10),
          supabase
            .from("rooms")
            .select(
              "id, name, description, image_url, category_id, room_type, visibility, status, start_time, expires_at, max_participants, current_participants, trending_score",
            )
            .eq("visibility", "public")
            .eq("status", "active")
            .ilike("description", pattern)
            .order("trending_score", { ascending: false })
            .limit(10),
          supabase
            .from("profiles")
            .select(
              "id, display_name, username, profile_photo_url, city, last_seen_at",
            )
            .eq("status", "active")
            .neq("id", currentUserId || "00000000-0000-0000-0000-000000000000")
            .ilike("display_name", pattern)
            .limit(10),
          supabase
            .from("profiles")
            .select(
              "id, display_name, username, profile_photo_url, city, last_seen_at",
            )
            .eq("status", "active")
            .neq("id", currentUserId || "00000000-0000-0000-0000-000000000000")
            .ilike("username", pattern)
            .limit(10),
          supabase
            .from("organizations")
            .select(
              "id, name, username, description, logo_url, city, is_verified",
            )
            .eq("status", "active")
            .ilike("name", pattern)
            .limit(10),
          supabase
            .from("organizations")
            .select(
              "id, name, username, description, logo_url, city, is_verified",
            )
            .eq("status", "active")
            .ilike("username", pattern)
            .limit(10),
          supabase
            .from("organizations")
            .select(
              "id, name, username, description, logo_url, city, is_verified",
            )
            .eq("status", "active")
            .ilike("description", pattern)
            .limit(10),
          supabase
            .from("interests")
            .select("id, name, slug, status")
            .eq("status", "active")
            .ilike("name", pattern)
            .limit(10),
          supabase
            .from("interests")
            .select("id, name, slug, status")
            .eq("status", "active")
            .ilike("slug", pattern)
            .limit(10),
        ]);

        if (requestId !== searchRequestRef.current) return;

        const roomRows = uniqueById([
          ...((roomNameResult.data || []) as SearchRoomRow[]),
          ...((roomDescriptionResult.data || []) as SearchRoomRow[]),
        ]).map((row) => ({
          ...row,
          category_name: null,
          matched_interests: 0,
          resolvedImageUrl: null,
        }));

        const profileRows = uniqueById([
          ...((profileNameResult.data || []) as SearchProfileRow[]),
          ...((profileUsernameResult.data || []) as SearchProfileRow[]),
        ]);

        const organizationRows = uniqueById([
          ...((orgNameResult.data || []) as SearchOrganizationRow[]),
          ...((orgUsernameResult.data || []) as SearchOrganizationRow[]),
          ...((orgDescriptionResult.data || []) as SearchOrganizationRow[]),
        ]);

        const topicRows = uniqueById([
          ...((topicNameResult.data || []) as SearchTopicRow[]),
          ...((topicSlugResult.data || []) as SearchTopicRow[]),
        ]).map((row) => ({
          id: row.id,
          name: row.name,
          slug: row.slug,
          active_rooms: 0,
          recent_posts: 0,
          recent_activity: 0,
          trend_score: 0,
        }));

        const [resolvedRooms, resolvedPeople, resolvedOrganizations] =
          await Promise.all([
            resolveRoomImages(roomRows),
            resolvePeopleImages(
              profileRows.map((row) => ({
                ...row,
                follower_count: 0,
                shared_interests: 0,
                shared_rooms: 0,
                recommendation_score: 0,
                resolvedImageUrl: null,
              })),
            ),
            resolveOrganizationImages(
              organizationRows.map((row) => ({
                ...row,
                follower_count: 0,
                matched_interests: 0,
                recent_posts: 0,
                recommendation_score: 0,
                resolvedImageUrl: null,
              })),
            ),
          ]);

        const searchParticipantCounts = await getRoomParticipantCounts(
          resolvedRooms
            .filter((room) => Number(room.max_participants ?? 0) > 0)
            .map((room) => room.id),
        );
        const searchRoomsWithCounts = resolvedRooms.map((room) => ({
          ...room,
          current_participants:
            searchParticipantCounts.get(room.id) !== undefined &&
            Number.isFinite(searchParticipantCounts.get(room.id))
              ? searchParticipantCounts.get(room.id)!
              : room.current_participants,
        }));
        const searchLiveIds = await getStrictLiveRoomIds(
          searchRoomsWithCounts
            .filter(
              (room) =>
                isEligibleForLive(room) &&
                hasRoomCapacity(room, searchParticipantCounts),
            )
            .map((room) => room.id),
        );
        setLiveRoomIds((current) => new Set([...current, ...searchLiveIds]));
        setRoomParticipantCounts(
          (current) => new Map([...current, ...searchParticipantCounts]),
        );

        const nextSearchResults: SearchResults = {
          rooms: searchRoomsWithCounts,
          people: resolvedPeople,
          organizations: resolvedOrganizations,
          topics: topicRows,
        };
        setSearchResults(nextSearchResults);
        if (currentUserId && !isExpoGoRuntime()) {
          try {
            const serializableResults: SearchResults = {
              rooms: searchRoomsWithCounts.map((room) => ({
                ...room,
                resolvedImageUrl: null,
              })),
              people: resolvedPeople.map((person) => ({
                ...person,
                resolvedImageUrl: null,
              })),
              organizations: resolvedOrganizations.map((organization) => ({
                ...organization,
                resolvedImageUrl: null,
              })),
              topics: topicRows,
            };
            await cacheRecord(
              currentUserId,
              "discover_search",
              query.toLowerCase().replace(/\s+/g, " ").slice(0, 120),
              {
                results: serializableResults,
                roomParticipantCounts: Array.from(searchParticipantCounts.entries()),
              } satisfies CachedDiscoverSearchResults,
              { serverUpdatedAt: new Date().toISOString() },
            );
          } catch {
            // Search remains usable if encrypted local storage is unavailable.
          }
        }
      } catch (error: any) {
        if (requestId !== searchRequestRef.current) return;
        console.error("[1Go Discover] Search failed:", error);
        setSearchResults({
          rooms: [],
          people: [],
          organizations: [],
          topics: [],
        });
      } finally {
        if (requestId === searchRequestRef.current) setSearchLoading(false);
      }
    },
    [
      currentUserId,
      resolveOrganizationImages,
      resolvePeopleImages,
      resolveRoomImages,
    ],
  );

  useEffect(() => {
    if (activeHashtag) {
      searchRequestRef.current += 1;
      setSearchLoading(false);
      return;
    }
    const timer = setTimeout(() => {
      void runSearch(search);
    }, 280);
    return () => clearTimeout(timer);
  }, [activeHashtag, runSearch, search]);

  const isSearching = !activeHashtag && search.trim().length >= 2;

  const scopedSearchResults = useMemo<SearchResults>(() => {
    const roomsForCategory =
      activeCategory === "live"
        ? searchResults.rooms.filter(
            (room) =>
              isEligibleForLive(room) &&
              hasRoomCapacity(room, roomParticipantCounts) &&
              liveRoomIds.has(room.id),
          )
        : activeCategory === "all" || activeCategory === "rooms"
          ? searchResults.rooms.filter((room) =>
              hasRoomCapacity(room, roomParticipantCounts),
            )
          : [];

    return {
      rooms: roomsForCategory,
      people:
        activeCategory === "all" || activeCategory === "people"
          ? searchResults.people.filter(
              (person) => !followedPeople.has(person.id),
            )
          : [],
      organizations:
        activeCategory === "all" || activeCategory === "organizations"
          ? searchResults.organizations
          : [],
      topics:
        activeCategory === "all" || activeCategory === "topics"
          ? searchResults.topics
          : [],
    };
  }, [
    activeCategory,
    followedPeople,
    liveRoomIds,
    roomParticipantCounts,
    searchResults,
  ]);

  const searchTotal =
    scopedSearchResults.rooms.length +
    scopedSearchResults.people.length +
    scopedSearchResults.organizations.length +
    scopedSearchResults.topics.length;

  const toggleFollowPerson = useCallback(
    async (person: Person) => {
      const id = person.id;
      if (pendingFollowIds.has(id)) return;

      const nextFollow = !followedPeople.has(id);
      setPendingFollowIds((current) => new Set(current).add(id));
      setFollowedPeople((current) => {
        const next = new Set(current);
        if (nextFollow) next.add(id);
        else next.delete(id);
        return next;
      });

      try {
        const { data: authData, error: authError } =
          await supabase.auth.getUser();
        if (authError) throw authError;
        const userId = authData.user?.id;
        if (!userId) throw new Error("You must be signed in to follow people.");

        if (nextFollow) {
          const { error } = await supabase.from("user_follows").insert({
            follower_id: userId,
            followed_user_id: id,
          });
          if (error && error.code !== "23505") throw error;
          // Follow notifications are inserted by the existing database trigger.
        } else {
          const { error } = await supabase
            .from("user_follows")
            .delete()
            .eq("follower_id", userId)
            .eq("followed_user_id", id);
          if (error) throw error;
        }
      } catch (error: any) {
        setFollowedPeople((current) => {
          const next = new Set(current);
          if (nextFollow) next.delete(id);
          else next.add(id);
          return next;
        });
        Alert.alert(
          nextFollow ? "Unable to follow" : "Unable to unfollow",
          error?.message || "Please try again.",
        );
      } finally {
        setPendingFollowIds((current) => {
          const next = new Set(current);
          next.delete(id);
          return next;
        });
      }
    },
    [followedPeople, pendingFollowIds],
  );

  const toggleFollowOrganization = useCallback(
    async (organization: Organization) => {
      const id = organization.id;
      const pendingKey = `org:${id}`;
      if (pendingFollowIds.has(pendingKey)) return;

      const nextFollow = !followedOrganizations.has(id);
      setPendingFollowIds((current) => new Set(current).add(pendingKey));
      setFollowedOrganizations((current) => {
        const next = new Set(current);
        if (nextFollow) next.add(id);
        else next.delete(id);
        return next;
      });

      try {
        const userId = (await supabase.auth.getUser()).data.user?.id;
        if (!userId)
          throw new Error("You must be signed in to follow an organization.");

        if (nextFollow) {
          const { error } = await supabase.from("user_follows").insert({
            follower_id: userId,
            followed_organization_id: id,
          });
          if (error && error.code !== "23505") throw error;
        } else {
          const { error } = await supabase
            .from("user_follows")
            .delete()
            .eq("follower_id", userId)
            .eq("followed_organization_id", id);
          if (error) throw error;
        }
      } catch (error: any) {
        setFollowedOrganizations((current) => {
          const next = new Set(current);
          if (nextFollow) next.delete(id);
          else next.add(id);
          return next;
        });
        Alert.alert(
          nextFollow ? "Unable to follow" : "Unable to unfollow",
          error?.message || "Please try again.",
        );
      } finally {
        setPendingFollowIds((current) => {
          const next = new Set(current);
          next.delete(pendingKey);
          return next;
        });
      }
    },
    [followedOrganizations, pendingFollowIds],
  );

  useEffect(() => {
    const visibleLimit = activeCategory === "rooms" ? 8 : 5;
    const visibleIds = roomsForYou
      .slice(0, visibleLimit)
      .map((room) => room.id);
    if (visibleIds.length) {
      recentlyShownRoomIdsRef.current = [
        ...new Set([...recentlyShownRoomIdsRef.current, ...visibleIds]),
      ].slice(-40);
    }
  }, [roomsForYou, activeCategory]);

  useEffect(() => {
    const visibleLimit = activeCategory === "people" ? 10 : 4;
    const visibleIds = peopleToMeet
      .slice(0, visibleLimit)
      .map((person) => person.id);
    if (visibleIds.length) {
      recentlyShownPeopleIdsRef.current = [
        ...new Set([...recentlyShownPeopleIdsRef.current, ...visibleIds]),
      ].slice(-40);
    }
  }, [peopleToMeet, activeCategory]);

  const handleDiscoverScroll = useCallback(
    (offsetY: number) => {
      discoveryScrollOffsetRef.current = Math.max(0, offsetY);
      if (!currentUserId || isExpoGoRuntime()) return;
      if (scrollSaveTimerRef.current) clearTimeout(scrollSaveTimerRef.current);
      scrollSaveTimerRef.current = setTimeout(() => {
        void saveFeedPosition(currentUserId, "discover:main", {
          itemId: null,
          offsetY: discoveryScrollOffsetRef.current,
        }).catch(() => undefined);
      }, 350);
    },
    [currentUserId],
  );

  const handleRoomPress = useCallback((roomId: string) => {
    router.push({
      pathname: "/(app)/room-chat/[id]",
      params: { id: roomId },
    } as any);
  }, []);

  const handlePersonPress = useCallback((profileId: string) => {
    router.push({
      pathname: "/(app)/profile/[id]",
      params: { id: profileId },
    } as any);
  }, []);

  const handleOrganizationPress = useCallback((organizationId: string) => {
    router.push({
      pathname: "/(app)/organization-profile",
      params: { id: organizationId },
    } as any);
  }, []);

  const handleTopicPress = useCallback((topic: Topic) => {
    router.push({
      pathname: "/(app)/topic/[id]",
      params: { id: topic.id, name: topic.name },
    } as any);
  }, []);

  const scrollCategories = useCallback(
    (direction: "left" | "right") => {
      const offset = direction === "left" ? -170 : 170;
      categoryScrollRef.current?.scrollTo({
        x: Math.max(0, categoryScrollOffset + offset),
        animated: true,
      });
    },
    [categoryScrollOffset],
  );

  const categoryCanScrollLeft = categoryScrollOffset > 6;
  const categoryCanScrollRight =
    categoryContentWidth > categoryViewportWidth + 6 &&
    categoryScrollOffset + categoryViewportWidth < categoryContentWidth - 6;

  const handleCategoryPress = useCallback((category: DiscoveryCategory) => {
    setActiveCategory(category);
    requestAnimationFrame(() => {
      scrollRef.current?.scrollTo({ y: 0, animated: true });
    });
  }, []);

  const showLive = activeCategory === "all" || activeCategory === "live";
  const showRooms = activeCategory === "all" || activeCategory === "rooms";
  const showPeople = activeCategory === "all" || activeCategory === "people";
  const showOrganizations =
    activeCategory === "all" || activeCategory === "organizations";
  const showTopics = activeCategory === "all" || activeCategory === "topics";

  return (
    <SafeAreaView
      edges={["top"]}
      style={[styles.safeArea, { backgroundColor: colors.background }]}
    >
      <ScrollView
        ref={scrollRef}
        style={styles.scrollView}
        contentContainerStyle={[
          styles.scrollContent,
          {
            paddingHorizontal: horizontalPadding,
            paddingBottom: isVerySmallScreen ? 8 : 12,
          },
        ]}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        onScroll={(event) =>
          handleDiscoverScroll(event.nativeEvent.contentOffset.y)
        }
        scrollEventThrottle={250}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={handleRefresh}
            tintColor={colors.primary}
          />
        }
      >
        <View style={styles.headerRow}>
          <View style={styles.headerCopy}>
            <Text
              style={[
                styles.title,
                {
                  color: colors.textPrimary,
                  fontSize: isVerySmallScreen ? 29 : isSmallScreen ? 31 : 33,
                },
              ]}
            >
              Discover
            </Text>
            <Text style={[styles.subtitle, { color: colors.textSecondary }]}>
              Find rooms, people, organizations and topics worth exploring.
            </Text>
          </View>
        </View>

        <View
          style={[
            styles.searchContainer,
            { backgroundColor: colors.surface, borderColor: colors.border },
          ]}
        >
          <Ionicons
            name="search-outline"
            size={21}
            color={colors.textSecondary}
          />
          <TextInput
            value={search}
            onChangeText={(value) => {
              const trimmed = value.trim();
              const typedHashtag = trimmed.startsWith("#")
                ? trimmed.slice(1).replace(/^#+/, "")
                : "";
              if (/^[a-zA-Z0-9_]{1,50}$/.test(typedHashtag)) {
                const normalized = typedHashtag.toLowerCase();
                setActiveHashtag(normalized);
                router.setParams({ hashtag: normalized } as any);
              } else if (activeHashtag) {
                setActiveHashtag("");
                router.setParams({ hashtag: undefined } as any);
              }
              setSearch(value);
            }}
            placeholder="Search people, rooms, organizations..."
            placeholderTextColor={colors.disabledText}
            autoCapitalize="none"
            autoCorrect={false}
            returnKeyType="search"
            style={[styles.searchInput, { color: colors.textPrimary }]}
          />
          {searchLoading ? (
            <ActivityIndicator size="small" color={colors.primary} />
          ) : search.length > 0 ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Clear search"
              hitSlop={8}
              onPress={() => {
                setActiveHashtag("");
                setSearch("");
                router.setParams({ hashtag: undefined } as any);
              }}
              style={styles.clearButton}
            >
              <Ionicons
                name="close-circle"
                size={18}
                color={colors.textSecondary}
              />
            </Pressable>
          ) : null}
        </View>

        <View style={styles.categoryScrollerWrapper}>
          {categoryCanScrollLeft ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Scroll categories left"
              onPress={() => scrollCategories("left")}
              style={[
                styles.categoryScrollArrow,
                styles.categoryScrollArrowLeft,
                { backgroundColor: colors.surface, borderColor: colors.border },
              ]}
            >
              <Ionicons
                name="chevron-back"
                size={16}
                color={colors.textPrimary}
              />
            </Pressable>
          ) : null}
          <ScrollView
            ref={categoryScrollRef}
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.categoriesContent}
            onLayout={(event) =>
              setCategoryViewportWidth(event.nativeEvent.layout.width)
            }
            onContentSizeChange={(contentWidth) =>
              setCategoryContentWidth(contentWidth)
            }
            onScroll={(event) =>
              setCategoryScrollOffset(
                Math.max(0, event.nativeEvent.contentOffset.x),
              )
            }
            scrollEventThrottle={16}
          >
            {categoryItems.map((item) => {
              const selected = activeCategory === item.id;
              return (
                <Pressable
                  key={item.id}
                  accessibilityRole="button"
                  accessibilityLabel={item.label}
                  accessibilityState={{ selected }}
                  onPress={() => handleCategoryPress(item.id)}
                  style={({ pressed }) => [
                    styles.categoryItem,
                    { opacity: pressed ? 0.78 : 1 },
                  ]}
                >
                  <View
                    style={[
                      styles.categoryIcon,
                      {
                        backgroundColor: selected
                          ? colors.primary
                          : colors.surface,
                        borderColor: selected ? colors.primary : colors.border,
                      },
                    ]}
                  >
                    <Ionicons
                      name={item.icon}
                      size={22}
                      color={selected ? "#FFFFFF" : colors.textSecondary}
                    />
                  </View>
                  <Text
                    style={[
                      styles.categoryLabel,
                      { color: selected ? colors.primary : colors.textPrimary },
                    ]}
                  >
                    {item.label}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>
          {categoryCanScrollRight ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Scroll categories right"
              onPress={() => scrollCategories("right")}
              style={[
                styles.categoryScrollArrow,
                styles.categoryScrollArrowRight,
                { backgroundColor: colors.surface, borderColor: colors.border },
              ]}
            >
              <Ionicons
                name="chevron-forward"
                size={16}
                color={colors.textPrimary}
              />
            </Pressable>
          ) : null}
        </View>

        {activeHashtag ? (
          <View style={styles.section}>
            <View style={styles.sectionHeader}>
              <View style={{ flex: 1 }}>
                <Text
                  style={[styles.sectionTitle, { color: colors.textPrimary }]}
                >
                  #{activeHashtag}
                </Text>
                <Text
                  style={[
                    styles.resultCount,
                    { color: colors.textSecondary, marginTop: 3 },
                  ]}
                >
                  {hashtagLoading
                    ? "Finding posts…"
                    : `${hashtagPosts.length} post${hashtagPosts.length === 1 ? "" : "s"}`}
                </Text>
              </View>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Clear hashtag filter"
                onPress={() => {
                  setActiveHashtag("");
                  setSearch("");
                  router.setParams({ hashtag: undefined } as any);
                }}
                hitSlop={8}
              >
                <Ionicons
                  name="close-circle-outline"
                  size={22}
                  color={colors.textSecondary}
                />
              </Pressable>
            </View>
            {hashtagLoading ? (
              <View style={styles.hashtagLoading}>
                <ActivityIndicator size="large" color={colors.primary} />
                <Text style={{ color: colors.textSecondary }}>
                  Loading hashtag posts…
                </Text>
              </View>
            ) : hashtagError ? (
              <View style={styles.errorWrap}>
                <SectionEmpty
                  colors={colors}
                  icon="cloud-offline-outline"
                  title="Hashtag posts are unavailable"
                  description={hashtagError}
                />
                <Pressable
                  onPress={() => void loadHashtagPosts(activeHashtag)}
                  style={[
                    styles.retryButton,
                    { backgroundColor: colors.primary },
                  ]}
                >
                  <Text style={styles.retryButtonText}>Try again</Text>
                </Pressable>
              </View>
            ) : hashtagPosts.length ? (
              hashtagPosts.map((post) => (
                <HashtagPostCard
                  key={post.post_id}
                  colors={colors}
                  post={post}
                  onAuthorPress={() =>
                    post.author_type === "organization"
                      ? handleOrganizationPress(post.author_id)
                      : handlePersonPress(post.author_id)
                  }
                  onOpenPost={() =>
                    router.push({
                      pathname: "/(app)/for-you",
                      params: { postId: post.post_id },
                    } as any)
                  }
                />
              ))
            ) : (
              <SectionEmpty
                colors={colors}
                icon="pricetags-outline"
                title={`No posts found for #${activeHashtag}`}
                description="Public posts using this hashtag will appear here."
              />
            )}
          </View>
        ) : isSearching ? (
          <View style={styles.section}>
            <View style={styles.sectionHeader}>
              <Text
                style={[styles.sectionTitle, { color: colors.textPrimary }]}
              >
                SEARCH RESULTS
              </Text>
              <Text
                style={[styles.resultCount, { color: colors.textSecondary }]}
              >
                {searchLoading
                  ? "Searching…"
                  : `${searchTotal} result${searchTotal === 1 ? "" : "s"}`}
              </Text>
            </View>

            {!searchLoading && searchTotal === 0 ? (
              <SectionEmpty
                colors={colors}
                icon="search-outline"
                title={`No results for “${search.trim()}”`}
                description="Try another name, room, organization or topic."
              />
            ) : (
              <>
                {scopedSearchResults.rooms.length > 0 && (
                  <SearchRoomSection
                    colors={colors}
                    rooms={scopedSearchResults.rooms}
                    onPress={handleRoomPress}
                  />
                )}
                {scopedSearchResults.people.length > 0 && (
                  <SearchPeopleSection
                    colors={colors}
                    people={scopedSearchResults.people}
                    followedPeople={followedPeople}
                    pendingFollowIds={pendingFollowIds}
                    onFollow={toggleFollowPerson}
                    onPress={handlePersonPress}
                  />
                )}
                {scopedSearchResults.organizations.length > 0 && (
                  <SearchOrganizationsSection
                    colors={colors}
                    organizations={scopedSearchResults.organizations}
                    followedOrganizations={followedOrganizations}
                    pendingFollowIds={pendingFollowIds}
                    onFollow={toggleFollowOrganization}
                    onPress={handleOrganizationPress}
                  />
                )}
                {scopedSearchResults.topics.length > 0 && (
                  <TopicSection
                    colors={colors}
                    topics={scopedSearchResults.topics}
                    onPress={handleTopicPress}
                  />
                )}
              </>
            )}
          </View>
        ) : loading ? (
          <LoadingDiscover colors={colors} />
        ) : errorMessage ? (
          <View style={styles.errorWrap}>
            <SectionEmpty
              colors={colors}
              icon="cloud-offline-outline"
              title="Discover is unavailable"
              description={errorMessage}
            />
            <Pressable
              onPress={() => void loadEverything(true)}
              style={({ pressed }) => [
                styles.retryButton,
                {
                  backgroundColor: colors.primary,
                  opacity: pressed ? 0.84 : 1,
                },
              ]}
            >
              <Text style={styles.retryButtonText}>Try again</Text>
            </Pressable>
          </View>
        ) : (
          <>
            {showLive && (
              <View
                style={[
                  styles.section,
                  { marginTop: isVerySmallScreen ? 19 : 23 },
                ]}
              >
                <SectionHeader
                  title="LIVE NOW"
                  colors={colors}
                  live
                  onPress={() => setActiveCategory("live")}
                />
                {liveRooms.length ? (
                  <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    contentContainerStyle={styles.horizontalSection}
                  >
                    {liveRooms.map((room) => (
                      <LiveRoomCard
                        key={room.id}
                        colors={colors}
                        room={room}
                        onPress={handleRoomPress}
                      />
                    ))}
                  </ScrollView>
                ) : (
                  <SectionEmpty
                    colors={colors}
                    icon="radio-outline"
                    title="No public rooms are live right now"
                    description="New conversations will appear here as people start talking."
                  />
                )}
              </View>
            )}

            {showRooms && (
              <View
                style={[
                  styles.section,
                  { marginTop: isVerySmallScreen ? 21 : 25 },
                ]}
              >
                <SectionHeader
                  title="ROOMS FOR YOU"
                  colors={colors}
                  onPress={() => setActiveCategory("rooms")}
                  onRefresh={() => void refreshRoomSuggestions()}
                  refreshing={refreshingRooms}
                />
                {roomsForYou.length ? (
                  <View style={styles.roomsList}>
                    {roomsForYou
                      .slice(0, activeCategory === "rooms" ? 8 : 5)
                      .map((room) => (
                        <RoomRow
                          key={room.id}
                          colors={colors}
                          room={room}
                          onPress={handleRoomPress}
                        />
                      ))}
                  </View>
                ) : (
                  <SectionEmpty
                    colors={colors}
                    icon="chatbubbles-outline"
                    title="No room recommendations yet"
                    description={
                      joinedRoomsCheckFailed
                        ? "We couldn't confirm which rooms you're already in. Pull to refresh and try again."
                        : "Join rooms and set interests to improve your recommendations."
                    }
                  />
                )}
              </View>
            )}

            {showTopics && (
              <View
                style={[
                  styles.section,
                  { marginTop: isVerySmallScreen ? 20 : 25 },
                ]}
              >
                <SectionHeader title="TRENDING TOPICS" colors={colors} />
                {topics.length ? (
                  <TopicSection
                    colors={colors}
                    topics={topics}
                    onPress={handleTopicPress}
                  />
                ) : (
                  <SectionEmpty
                    colors={colors}
                    icon="pricetags-outline"
                    title="No trending topics yet"
                    description="Topic trends will appear as the community becomes active."
                  />
                )}
              </View>
            )}

            {showPeople && (
              <View
                style={[
                  styles.section,
                  { marginTop: isVerySmallScreen ? 22 : 27 },
                ]}
              >
                <SectionHeader
                  title="PEOPLE TO MEET"
                  colors={colors}
                  onPress={() => setActiveCategory("people")}
                  onRefresh={() => void refreshPeopleSuggestions()}
                  refreshing={refreshingPeople}
                />
                {peopleToMeet.length ? (
                  <View style={styles.peopleList}>
                    {peopleToMeet
                      .slice(0, activeCategory === "people" ? 10 : 4)
                      .map((person) => (
                        <PersonRow
                          key={person.id}
                          colors={colors}
                          person={person}
                          followed={followedPeople.has(person.id)}
                          pending={pendingFollowIds.has(person.id)}
                          onPress={() => handlePersonPress(person.id)}
                          onFollow={() => void toggleFollowPerson(person)}
                        />
                      ))}
                  </View>
                ) : (
                  <SectionEmpty
                    colors={colors}
                    icon="people-outline"
                    title="No strong matches yet"
                    description="Join more rooms and add interests so Discover can find better people for you."
                  />
                )}
              </View>
            )}

            {showOrganizations && (
              <View
                style={[
                  styles.section,
                  { marginTop: isVerySmallScreen ? 22 : 27 },
                ]}
              >
                <SectionHeader
                  title="ORGANIZATIONS"
                  colors={colors}
                  onPress={() => setActiveCategory("organizations")}
                />
                {organizations.length ? (
                  <View style={styles.peopleList}>
                    {organizations
                      .slice(0, activeCategory === "organizations" ? 10 : 4)
                      .map((organization) => (
                        <OrganizationRow
                          key={organization.id}
                          colors={colors}
                          organization={organization}
                          followed={followedOrganizations.has(organization.id)}
                          pending={pendingFollowIds.has(
                            `org:${organization.id}`,
                          )}
                          onPress={() =>
                            handleOrganizationPress(organization.id)
                          }
                          onFollow={() =>
                            void toggleFollowOrganization(organization)
                          }
                        />
                      ))}
                  </View>
                ) : (
                  <SectionEmpty
                    colors={colors}
                    icon="business-outline"
                    title="No organizations to discover yet"
                    description="Organizations will appear here as relevant identities join 1Go."
                  />
                )}
              </View>
            )}
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

function SectionHeader({
  colors,
  title,
  onPress,
  onRefresh,
  refreshing = false,
  live = false,
}: {
  colors: ThemeColors;
  title: string;
  onPress?: () => void;
  onRefresh?: () => void;
  refreshing?: boolean;
  live?: boolean;
}) {
  return (
    <View style={styles.sectionHeader}>
      <View style={styles.sectionTitleGroup}>
        {live ? (
          <View style={[styles.liveDot, { backgroundColor: "#DC2626" }]} />
        ) : null}
        <Text style={[styles.sectionTitle, { color: colors.textPrimary }]}>
          {title}
        </Text>
      </View>
      <View style={styles.sectionHeaderActions}>
        {onRefresh ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Refresh ${title.toLowerCase()}`}
            accessibilityState={{ disabled: refreshing }}
            disabled={refreshing}
            onPress={onRefresh}
            hitSlop={9}
            style={({ pressed }) => [
              styles.sectionRefreshButton,
              { opacity: pressed || refreshing ? 0.65 : 1 },
            ]}
          >
            {refreshing ? (
              <ActivityIndicator size="small" color={colors.primary} />
            ) : (
              <Ionicons
                name="refresh-outline"
                size={17}
                color={colors.primary}
              />
            )}
          </Pressable>
        ) : null}
        {onPress ? (
          <Pressable
            onPress={onPress}
            hitSlop={8}
            style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1 })}
          >
            <Text style={[styles.viewAll, { color: colors.primary }]}>
              View all
            </Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

function RoomImage({
  uri,
  colors,
  style,
  iconSize = 23,
}: {
  uri?: string | null;
  colors: ThemeColors;
  style: StyleProp<ImageStyle>;
  iconSize?: number;
}) {
  const [imageFailed, setImageFailed] = useState(false);

  useEffect(() => {
    setImageFailed(false);
  }, [uri]);

  if (uri && !imageFailed) {
    return (
      <Image
        source={{ uri }}
        style={style}
        resizeMode="cover"
        onError={() => setImageFailed(true)}
      />
    );
  }

  return (
    <View
      style={[
        style,
        {
          backgroundColor: colors.disabledBackground,
          alignItems: "center",
          justifyContent: "center",
        },
      ]}
    >
      <Ionicons
        name="people-outline"
        size={iconSize}
        color={colors.textSecondary}
      />
    </View>
  );
}

function LiveRoomCard({
  colors,
  room,
  onPress,
}: {
  colors: ThemeColors;
  room: DiscoverRoom;
  onPress: (id: string) => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Open ${room.name}`}
      onPress={() => onPress(room.id)}
      style={({ pressed }) => [
        styles.liveRoomCard,
        {
          backgroundColor: colors.surface,
          borderColor: colors.border,
          opacity: pressed ? 0.88 : 1,
        },
      ]}
    >
      <RoomImage
        uri={room.resolvedImageUrl}
        colors={colors}
        style={styles.liveRoomImage}
        iconSize={28}
      />
      <View style={styles.liveRoomInfo}>
        <Text
          numberOfLines={2}
          style={[styles.liveRoomName, { color: colors.textPrimary }]}
        >
          {room.name}
        </Text>
        <Text
          numberOfLines={1}
          style={[styles.liveRoomDescription, { color: colors.textSecondary }]}
        >
          {firstNonEmpty(
            room.description,
            room.category_name,
            "Live conversation",
          )}
        </Text>
        <View style={styles.roomMeta}>
          <View style={styles.liveBadge}>
            <View style={styles.liveBadgeDot} />
            <Text style={styles.liveBadgeText}>LIVE</Text>
          </View>
          <Ionicons
            name="people-outline"
            size={14}
            color={colors.textSecondary}
            style={styles.peopleIcon}
          />
          <Text style={[styles.roomPeople, { color: colors.textSecondary }]}>
            {" "}
            {formatPeople(room.current_participants, room.max_participants)}
          </Text>
        </View>
      </View>
    </Pressable>
  );
}

function RoomRow({
  colors,
  room,
  onPress,
}: {
  colors: ThemeColors;
  room: DiscoverRoom;
  onPress: (id: string) => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Open ${room.name}`}
      onPress={() => onPress(room.id)}
      style={({ pressed }) => [styles.roomRow, { opacity: pressed ? 0.82 : 1 }]}
    >
      <RoomImage
        uri={room.resolvedImageUrl}
        colors={colors}
        style={styles.roomThumbnail}
        iconSize={23}
      />
      <View style={styles.roomRowInfo}>
        <View style={styles.roomNameLine}>
          <Text
            numberOfLines={1}
            style={[styles.roomRowName, { color: colors.textPrimary }]}
          >
            {room.name}
          </Text>
        </View>
        <Text
          numberOfLines={1}
          style={[styles.roomRowDescription, { color: colors.textSecondary }]}
        >
          {firstNonEmpty(room.description, "Conversation room")}
        </Text>
        <View style={styles.roomRowMetaLine}>
          <Text style={[styles.roomRowPeople, { color: colors.textSecondary }]}>
            {formatPeople(room.current_participants, room.max_participants)}
          </Text>
        </View>
      </View>
      <Ionicons name="chevron-forward" size={18} color={colors.textSecondary} />
    </Pressable>
  );
}

function TopicSection({
  colors,
  topics,
  onPress,
}: {
  colors: ThemeColors;
  topics: Topic[];
  onPress: (topic: Topic) => void;
}) {
  return (
    <View style={styles.topicContainer}>
      {topics.map((topic) => (
        <Pressable
          key={topic.id}
          accessibilityRole="button"
          accessibilityLabel={`Explore ${topic.name}`}
          onPress={() => onPress(topic)}
          style={({ pressed }) => [
            styles.topicChip,
            {
              backgroundColor: colorSchemeBackground(colors),
              borderColor: colors.border,
              opacity: pressed ? 0.78 : 1,
            },
          ]}
        >
          <Text style={[styles.topicText, { color: colors.textPrimary }]}>
            {topic.name}
          </Text>
          {topic.active_rooms > 0 ? (
            <Text style={[styles.topicCount, { color: colors.textSecondary }]}>
              {topic.active_rooms}
            </Text>
          ) : null}
        </Pressable>
      ))}
    </View>
  );
}

function colorSchemeBackground(colors: ThemeColors) {
  return colors.surface === "#FFFFFF"
    ? colors.disabledBackground
    : colors.surface;
}

function PersonRow({
  colors,
  person,
  followed,
  pending,
  onPress,
  onFollow,
}: {
  colors: ThemeColors;
  person: Person;
  followed: boolean;
  pending: boolean;
  onPress: () => void;
  onFollow: () => void;
}) {
  return (
    <View style={styles.personRow}>
      <Pressable onPress={onPress} style={styles.identityPressable}>
        {person.resolvedImageUrl ? (
          <Image
            source={{ uri: person.resolvedImageUrl }}
            style={styles.personAvatar}
            resizeMode="cover"
          />
        ) : (
          <View
            style={[
              styles.personAvatar,
              styles.personAvatarFallback,
              { backgroundColor: colors.disabledBackground },
            ]}
          >
            <Ionicons
              name="person-outline"
              size={22}
              color={colors.textSecondary}
            />
          </View>
        )}
        <View style={styles.personInfo}>
          <Text
            numberOfLines={1}
            style={[styles.personName, { color: colors.textPrimary }]}
          >
            {firstNonEmpty(person.display_name, person.username, "1Go User")}
          </Text>
          <Text
            numberOfLines={1}
            style={[styles.personMeta, { color: colors.textSecondary }]}
          >
            {person.username
              ? `@${person.username.replace(/^@+/, "")}`
              : "1Go member"}{" "}
            · {formatFollowerLabel(person.follower_count)}
          </Text>
          {person.shared_interests > 0 ? (
            <Text
              numberOfLines={1}
              style={[styles.personMatchReason, { color: colors.primary }]}
            >
              You share {person.shared_interests} interest
              {person.shared_interests === 1 ? "" : "s"}
            </Text>
          ) : person.shared_rooms > 0 ? (
            <Text
              numberOfLines={1}
              style={[styles.personMatchReason, { color: colors.primary }]}
            >
              In {person.shared_rooms} room
              {person.shared_rooms === 1 ? "" : "s"} with you
            </Text>
          ) : null}
        </View>
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={
          followed
            ? `Unfollow ${firstNonEmpty(person.display_name, person.username)}`
            : `Follow ${firstNonEmpty(person.display_name, person.username)}`
        }
        disabled={pending}
        onPress={onFollow}
        style={({ pressed }) => [
          styles.followButton,
          {
            backgroundColor: followed ? colors.surface : colors.primary,
            borderColor: colors.primary,
            opacity: pressed || pending ? 0.78 : 1,
          },
        ]}
      >
        {pending ? (
          <ActivityIndicator
            size="small"
            color={followed ? colors.primary : "#FFFFFF"}
          />
        ) : (
          <Text
            style={[
              styles.followButtonText,
              { color: followed ? colors.primary : "#FFFFFF" },
            ]}
          >
            {followed ? "Following" : "Follow"}
          </Text>
        )}
      </Pressable>
    </View>
  );
}

function OrganizationRow({
  colors,
  organization,
  followed,
  pending,
  onPress,
  onFollow,
}: {
  colors: ThemeColors;
  organization: Organization;
  followed: boolean;
  pending: boolean;
  onPress: () => void;
  onFollow: () => void;
}) {
  return (
    <View style={styles.personRow}>
      <Pressable onPress={onPress} style={styles.identityPressable}>
        <View
          style={[
            styles.organizationAvatar,
            { backgroundColor: colors.surface, borderColor: colors.border },
          ]}
        >
          {organization.resolvedImageUrl ? (
            <Image
              source={{ uri: organization.resolvedImageUrl }}
              style={styles.organizationImage}
              resizeMode="contain"
            />
          ) : (
            <Ionicons
              name="business-outline"
              size={23}
              color={colors.textSecondary}
            />
          )}
        </View>
        <View style={styles.personInfo}>
          <View style={styles.orgNameRow}>
            <Text
              numberOfLines={1}
              style={[styles.personName, { color: colors.textPrimary }]}
            >
              {firstNonEmpty(
                organization.name,
                organization.username,
                "Organization",
              )}
            </Text>
            {organization.is_verified ? (
              <Ionicons
                name="checkmark-circle"
                size={15}
                color={colors.primary}
              />
            ) : null}
          </View>
          <Text
            numberOfLines={1}
            style={[styles.personMeta, { color: colors.textSecondary }]}
          >
            {organization.username
              ? `@${organization.username.replace(/^@+/, "")}`
              : "Organization"}{" "}
            · {formatFollowerLabel(organization.follower_count)}
          </Text>
        </View>
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={
          followed
            ? `Unfollow ${firstNonEmpty(organization.name, organization.username)}`
            : `Follow ${firstNonEmpty(organization.name, organization.username)}`
        }
        disabled={pending}
        onPress={onFollow}
        style={({ pressed }) => [
          styles.followButton,
          {
            backgroundColor: followed ? colors.surface : colors.primary,
            borderColor: colors.primary,
            opacity: pressed || pending ? 0.78 : 1,
          },
        ]}
      >
        {pending ? (
          <ActivityIndicator
            size="small"
            color={followed ? colors.primary : "#FFFFFF"}
          />
        ) : (
          <Text
            style={[
              styles.followButtonText,
              { color: followed ? colors.primary : "#FFFFFF" },
            ]}
          >
            {followed ? "Following" : "Follow"}
          </Text>
        )}
      </Pressable>
    </View>
  );
}

function HashtagPostCard({
  colors,
  post,
  onAuthorPress,
  onOpenPost,
}: {
  colors: ThemeColors;
  post: HashtagPost;
  onAuthorPress: () => void;
  onOpenPost: () => void;
}) {
  const createdAt = new Date(post.created_at);
  const timeLabel = Number.isFinite(createdAt.getTime())
    ? createdAt.toLocaleDateString(undefined, {
        day: "numeric",
        month: "short",
        year:
          createdAt.getFullYear() !== new Date().getFullYear()
            ? "numeric"
            : undefined,
      })
    : "";
  return (
    <View
      style={[
        styles.hashtagPostCard,
        { backgroundColor: colors.surface, borderColor: colors.border },
      ]}
    >
      <View style={styles.hashtagPostHeader}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Open ${post.author_name}'s profile`}
          onPress={onAuthorPress}
          style={styles.hashtagAuthorPressable}
        >
          {post.resolvedAvatarUrl ? (
            <Image
              source={{ uri: post.resolvedAvatarUrl }}
              style={styles.hashtagAvatar}
            />
          ) : (
            <View
              style={[
                styles.hashtagAvatar,
                styles.hashtagAvatarFallback,
                { backgroundColor: colors.disabledBackground },
              ]}
            >
              <Ionicons
                name={
                  post.author_type === "organization"
                    ? "business-outline"
                    : "person-outline"
                }
                size={19}
                color={colors.textSecondary}
              />
            </View>
          )}
          <View style={styles.hashtagAuthorCopy}>
            <Text
              numberOfLines={1}
              style={[styles.hashtagAuthorName, { color: colors.textPrimary }]}
            >
              {post.author_name || "1Go member"}
            </Text>
            <Text
              numberOfLines={1}
              style={[
                styles.hashtagAuthorMeta,
                { color: colors.textSecondary },
              ]}
            >
              {post.author_username
                ? `@${post.author_username.replace(/^@+/, "")}`
                : post.author_type === "organization"
                  ? "Organization"
                  : "1Go member"}
              {timeLabel ? ` · ${timeLabel}` : ""}
            </Text>
          </View>
        </Pressable>
        <Ionicons name="pricetag-outline" size={17} color={colors.primary} />
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Open post in For You"
        onPress={onOpenPost}
        style={styles.hashtagPostBodyPressable}
      >
        <Text
          numberOfLines={7}
          style={[styles.hashtagPostBody, { color: colors.textPrimary }]}
        >
          {post.body?.trim() || "Open this post to view its media."}
        </Text>
        <Text style={[styles.hashtagOpenPost, { color: colors.primary }]}>
          View post
        </Text>
      </Pressable>
    </View>
  );
}

function SearchRoomSection({
  colors,
  rooms,
  onPress,
}: {
  colors: ThemeColors;
  rooms: DiscoverRoom[];
  onPress: (id: string) => void;
}) {
  return (
    <View style={styles.searchGroup}>
      <Text style={[styles.searchGroupTitle, { color: colors.textSecondary }]}>
        ROOMS
      </Text>
      {rooms.slice(0, 6).map((room) => (
        <RoomRow key={room.id} colors={colors} room={room} onPress={onPress} />
      ))}
    </View>
  );
}

function SearchPeopleSection({
  colors,
  people,
  followedPeople,
  pendingFollowIds,
  onFollow,
  onPress,
}: {
  colors: ThemeColors;
  people: Person[];
  followedPeople: Set<string>;
  pendingFollowIds: Set<string>;
  onFollow: (person: Person) => void;
  onPress: (id: string) => void;
}) {
  return (
    <View style={styles.searchGroup}>
      <Text style={[styles.searchGroupTitle, { color: colors.textSecondary }]}>
        PEOPLE
      </Text>
      {people.slice(0, 6).map((person) => (
        <PersonRow
          key={person.id}
          colors={colors}
          person={person}
          followed={followedPeople.has(person.id)}
          pending={pendingFollowIds.has(person.id)}
          onFollow={() => onFollow(person)}
          onPress={() => onPress(person.id)}
        />
      ))}
    </View>
  );
}

function SearchOrganizationsSection({
  colors,
  organizations,
  followedOrganizations,
  pendingFollowIds,
  onFollow,
  onPress,
}: {
  colors: ThemeColors;
  organizations: Organization[];
  followedOrganizations: Set<string>;
  pendingFollowIds: Set<string>;
  onFollow: (organization: Organization) => void;
  onPress: (id: string) => void;
}) {
  return (
    <View style={styles.searchGroup}>
      <Text style={[styles.searchGroupTitle, { color: colors.textSecondary }]}>
        ORGANIZATIONS
      </Text>
      {organizations.slice(0, 6).map((organization) => (
        <OrganizationRow
          key={organization.id}
          colors={colors}
          organization={organization}
          followed={followedOrganizations.has(organization.id)}
          pending={pendingFollowIds.has(`org:${organization.id}`)}
          onFollow={() => onFollow(organization)}
          onPress={() => onPress(organization.id)}
        />
      ))}
    </View>
  );
}

function LoadingDiscover({ colors }: { colors: ThemeColors }) {
  return (
    <View style={styles.loadingWrap}>
      <View style={styles.section}>
        <View style={styles.sectionHeader}>
          <SkeletonBar colors={colors} width={110} height={16} />
          <SkeletonBar colors={colors} width={50} height={14} />
        </View>
        <View style={styles.horizontalSection}>
          {[0, 1].map((item) => (
            <View
              key={item}
              style={[
                styles.liveRoomCard,
                { backgroundColor: colors.surface, borderColor: colors.border },
              ]}
            >
              <View
                style={[
                  styles.liveRoomImage,
                  { backgroundColor: colors.disabledBackground },
                ]}
              />
              <View style={styles.liveRoomInfo}>
                <SkeletonBar colors={colors} width="85%" />
                <View style={{ height: 7 }} />
                <SkeletonBar colors={colors} width="70%" height={11} />
                <View style={{ height: 9 }} />
                <SkeletonBar colors={colors} width={70} height={20} />
              </View>
            </View>
          ))}
        </View>
      </View>
      <View style={[styles.section, { marginTop: 25 }]}>
        <SkeletonBar colors={colors} width={130} height={16} />
        <View style={{ height: 13 }} />
        {[0, 1, 2].map((item) => (
          <View key={item} style={styles.skeletonRow}>
            <View
              style={[
                styles.roomThumbnail,
                { backgroundColor: colors.disabledBackground },
              ]}
            />
            <View style={styles.roomRowInfo}>
              <SkeletonBar colors={colors} width="70%" />
              <View style={{ height: 7 }} />
              <SkeletonBar colors={colors} width="92%" height={11} />
              <View style={{ height: 6 }} />
              <SkeletonBar colors={colors} width={70} height={10} />
            </View>
          </View>
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1 },
  scrollView: { flex: 1 },
  scrollContent: { paddingTop: 8 },
  headerRow: { flexDirection: "row", alignItems: "flex-start" },
  headerCopy: { flex: 1 },
  title: { fontWeight: "900", lineHeight: 40, letterSpacing: -0.8 },
  subtitle: {
    marginTop: 2,
    maxWidth: 335,
    fontSize: 12.5,
    lineHeight: 18,
    fontWeight: "500",
  },
  searchContainer: {
    minHeight: 49,
    marginTop: 13,
    borderRadius: 25,
    borderWidth: 1,
    paddingHorizontal: 15,
    flexDirection: "row",
    alignItems: "center",
  },
  searchInput: {
    flex: 1,
    paddingVertical: 0,
    marginLeft: 9,
    fontSize: 14,
    lineHeight: 20,
    fontWeight: "500",
  },
  clearButton: {
    width: 28,
    height: 28,
    alignItems: "center",
    justifyContent: "center",
  },
  categoryScrollerWrapper: {
    position: "relative",
  },
  categoryScrollArrow: {
    position: "absolute",
    zIndex: 2,
    top: 27,
    width: 27,
    height: 27,
    borderRadius: 14,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
    elevation: 2,
  },
  categoryScrollArrowLeft: { left: 0 },
  categoryScrollArrowRight: { right: 0 },
  categoriesContent: {
    paddingTop: 16,
    paddingBottom: 2,
    paddingLeft: 0,
    paddingRight: 31,
    gap: 14,
  },
  categoryItem: { width: 68, alignItems: "center" },
  categoryIcon: {
    width: 46,
    height: 46,
    borderRadius: 23,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  categoryLabel: {
    marginTop: 6,
    textAlign: "center",
    fontSize: 10.5,
    lineHeight: 15,
    fontWeight: "700",
  },
  section: { width: "100%" },
  sectionHeader: {
    minHeight: 25,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 9,
  },
  sectionTitleGroup: { flexDirection: "row", alignItems: "center" },
  sectionHeaderActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 13,
  },
  sectionRefreshButton: {
    width: 27,
    height: 27,
    alignItems: "center",
    justifyContent: "center",
  },
  sectionTitle: {
    fontSize: 14,
    lineHeight: 19,
    fontWeight: "900",
    letterSpacing: 0.1,
  },
  viewAll: { fontSize: 12.5, lineHeight: 17, fontWeight: "800" },
  resultCount: { fontSize: 11.5, fontWeight: "600" },
  liveDot: { width: 8, height: 8, borderRadius: 4, marginRight: 6 },
  horizontalSection: { flexDirection: "row", gap: 12 },
  liveRoomCard: {
    width: 278,
    minHeight: 96,
    padding: 7,
    borderRadius: 15,
    borderWidth: 1,
    flexDirection: "row",
    alignItems: "center",
  },
  liveRoomImage: { width: 84, height: 84, borderRadius: 14 },
  liveRoomInfo: { flex: 1, minWidth: 0, marginLeft: 11 },
  liveRoomName: { fontSize: 13.5, lineHeight: 18, fontWeight: "800" },
  liveRoomDescription: {
    marginTop: 2,
    fontSize: 11.5,
    lineHeight: 16,
    fontWeight: "500",
  },
  roomMeta: { marginTop: 6, flexDirection: "row", alignItems: "center" },
  liveBadge: {
    height: 22,
    paddingHorizontal: 7,
    borderRadius: 7,
    backgroundColor: "#DC2626",
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
  },
  liveBadgeDot: {
    width: 4,
    height: 4,
    borderRadius: 2,
    backgroundColor: "#FFFFFF",
    marginRight: 4,
  },
  liveBadgeText: {
    color: "#FFFFFF",
    fontSize: 9.5,
    lineHeight: 13,
    fontWeight: "900",
  },
  peopleIcon: { marginLeft: 7 },
  roomPeople: {
    marginLeft: 3,
    fontSize: 11.5,
    lineHeight: 16,
    fontWeight: "600",
  },
  roomsList: { width: "100%" },
  roomRow: {
    width: "100%",
    minHeight: 67,
    flexDirection: "row",
    alignItems: "center",
    marginBottom: 9,
  },
  roomThumbnail: { width: 59, height: 59, borderRadius: 11 },
  roomRowInfo: { flex: 1, minWidth: 0, marginLeft: 12, marginRight: 8 },
  roomNameLine: { flexDirection: "row", alignItems: "center", minWidth: 0 },
  roomRowName: {
    flexShrink: 1,
    fontSize: 13.5,
    lineHeight: 18,
    fontWeight: "800",
  },
  matchBadge: {
    width: 20,
    height: 20,
    marginLeft: 7,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
  },
  roomRowDescription: {
    marginTop: 2,
    fontSize: 11.5,
    lineHeight: 16,
    fontWeight: "500",
  },
  roomRowMetaLine: { marginTop: 3, flexDirection: "row", alignItems: "center" },
  roomRowPeople: { fontSize: 10.8, lineHeight: 15, fontWeight: "600" },
  metaDot: { width: 3, height: 3, borderRadius: 2, marginHorizontal: 6 },
  topicContainer: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    marginTop: 1,
  },
  topicChip: {
    minHeight: 37,
    paddingHorizontal: 14,
    borderRadius: 19,
    borderWidth: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
  },
  topicText: { fontSize: 12, lineHeight: 16, fontWeight: "700" },
  topicCount: { marginLeft: 6, fontSize: 10.5, fontWeight: "700" },
  peopleList: { width: "100%" },
  personRow: {
    width: "100%",
    minHeight: 65,
    flexDirection: "row",
    alignItems: "center",
    marginBottom: 8,
  },
  identityPressable: {
    flex: 1,
    minWidth: 0,
    flexDirection: "row",
    alignItems: "center",
    marginRight: 10,
  },
  personAvatar: { width: 49, height: 49, borderRadius: 24.5 },
  personInfo: { flex: 1, minWidth: 0, marginLeft: 11 },
  personName: { fontSize: 13.5, lineHeight: 18, fontWeight: "800" },
  personMeta: { marginTop: 2, fontSize: 11, lineHeight: 15, fontWeight: "500" },
  personMatchReason: {
    marginTop: 2,
    fontSize: 10.5,
    lineHeight: 14,
    fontWeight: "800",
  },
  followButton: {
    minWidth: 78,
    height: 35,
    paddingHorizontal: 12,
    borderRadius: 18,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  followButtonText: { fontSize: 11.5, lineHeight: 16, fontWeight: "800" },
  organizationAvatar: {
    width: 49,
    height: 49,
    borderRadius: 13,
    borderWidth: 1,
    overflow: "hidden",
    alignItems: "center",
    justifyContent: "center",
  },
  organizationImage: { width: 34, height: 34 },
  orgNameRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    minWidth: 0,
  },
  sectionEmpty: {
    minHeight: 82,
    borderWidth: 1,
    borderRadius: 16,
    padding: 13,
    flexDirection: "row",
    alignItems: "center",
  },
  emptyIcon: {
    width: 42,
    height: 42,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
  },
  emptyTextBlock: { flex: 1, marginLeft: 11 },
  emptyTitle: { fontSize: 13.5, lineHeight: 18, fontWeight: "800" },
  emptyDescription: {
    marginTop: 3,
    fontSize: 11.5,
    lineHeight: 16,
    fontWeight: "500",
  },
  errorWrap: { marginTop: 18 },
  retryButton: {
    alignSelf: "center",
    height: 42,
    marginTop: 13,
    paddingHorizontal: 20,
    borderRadius: 21,
    alignItems: "center",
    justifyContent: "center",
  },
  retryButtonText: { color: "#FFFFFF", fontSize: 13, fontWeight: "800" },
  loadingWrap: { paddingTop: 22 },
  skeletonRow: {
    width: "100%",
    minHeight: 67,
    flexDirection: "row",
    alignItems: "center",
    marginBottom: 9,
  },
  searchGroup: { marginTop: 12, paddingTop: 2 },
  personAvatarFallback: { alignItems: "center", justifyContent: "center" },
  hashtagPostCard: {
    borderWidth: 1,
    borderRadius: 16,
    padding: 13,
    marginBottom: 10,
  },
  hashtagPostHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
  },
  hashtagAuthorPressable: {
    flex: 1,
    minWidth: 0,
    flexDirection: "row",
    alignItems: "center",
  },
  hashtagAvatar: { width: 42, height: 42, borderRadius: 21 },
  hashtagAvatarFallback: { alignItems: "center", justifyContent: "center" },
  hashtagAuthorCopy: { flex: 1, minWidth: 0, marginLeft: 10 },
  hashtagAuthorName: { fontSize: 13, lineHeight: 17, fontWeight: "800" },
  hashtagAuthorMeta: {
    marginTop: 2,
    fontSize: 10.5,
    lineHeight: 14,
    fontWeight: "500",
  },
  hashtagPostBodyPressable: { marginTop: 12 },
  hashtagPostBody: { fontSize: 13, lineHeight: 19 },
  hashtagOpenPost: {
    marginTop: 9,
    fontSize: 11.5,
    lineHeight: 16,
    fontWeight: "800",
  },
  hashtagLoading: {
    minHeight: 180,
    alignItems: "center",
    justifyContent: "center",
    gap: 10,
  },
  searchGroupTitle: {
    fontSize: 10.5,
    lineHeight: 14,
    letterSpacing: 0.8,
    fontWeight: "900",
    marginBottom: 7,
  },
});

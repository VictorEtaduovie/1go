import { Ionicons } from "@expo/vector-icons";
import { router, useFocusEffect } from "expo-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Image,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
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

const FALLBACK_AVATAR = require("@/assets/images/icon.png");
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

function formatPeople(value: number | null | undefined) {
  return `${formatCount(value)} ${Number(value || 0) === 1 ? "person" : "people"}`;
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
  useAuth();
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
  const [joinedRoomIds, setJoinedRoomIds] = useState<Set<string>>(new Set());
  const [joinedRoomsCheckFailed, setJoinedRoomsCheckFailed] = useState(false);
  const [categoryScrollOffset, setCategoryScrollOffset] = useState(0);
  const [categoryContentWidth, setCategoryContentWidth] = useState(0);
  const [categoryViewportWidth, setCategoryViewportWidth] = useState(0);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const [searchLoading, setSearchLoading] = useState(false);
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

  const isSmallScreen = height < 700;
  const isVerySmallScreen = height < 640;
  const horizontalPadding = Math.max(18, Math.min(24, width * 0.055));

  const liveRooms = useMemo(
    () =>
      rooms
        .filter((room) => isEligibleForLive(room) && liveRoomIds.has(room.id))
        .slice(0, 5),
    [rooms, liveRoomIds],
  );

  const roomsForYou = useMemo(() => {
    // Fail closed if membership status could not be verified: never risk showing
    // a room the user may already have joined in this recommendation section.
    if (joinedRoomsCheckFailed) return [];

    const liveIds = new Set(liveRooms.map((room) => room.id));
    const availableRooms = rooms.filter((room) => !joinedRoomIds.has(room.id));
    const nonLiveRooms = availableRooms.filter((room) => !liveIds.has(room.id));
    return (nonLiveRooms.length ? nonLiveRooms : availableRooms).slice(0, 8);
  }, [rooms, liveRooms, joinedRoomIds, joinedRoomsCheckFailed]);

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

  const loadDiscovery = useCallback(async () => {
    setErrorMessage("");

    // Each section loads independently so a single unavailable recommendation
    // RPC does not blank the rest of Discover.
    const results = await Promise.allSettled([
      runRpc<DiscoverRoom>("get_discover_rooms", { p_limit: 30 }),
      runRpc<Person>("get_people_to_meet", { p_limit: 30 }),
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

    const eligibleRoomIds = resolvedRooms
      .filter(isEligibleForLive)
      .map((room) => room.id);
    const strictLiveIds = await getStrictLiveRoomIds(eligibleRoomIds);

    let joinedIds = new Set<string>();
    let membershipCheckFailed = false;
    try {
      const { data: authData, error: authError } =
        await supabase.auth.getUser();
      if (authError) throw authError;
      const currentUserId = authData.user?.id;

      if (currentUserId) {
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
            .eq("user_id", currentUserId);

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

    setJoinedRoomIds(joinedIds);
    setJoinedRoomsCheckFailed(membershipCheckFailed);
    setRooms(resolvedRooms);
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
    setOrganizations(resolvedOrganizations);
    setTopics(topicRows);
    setLiveRoomIds(strictLiveIds);

    const successfulSections = results.filter(
      (result) => result.status === "fulfilled",
    ).length;
    if (successfulSections === 0) {
      throw new Error(
        "Discover recommendations could not be loaded. Please try again.",
      );
    }

    return {
      people: resolvedPeople,
      organizations: resolvedOrganizations,
    };
  }, [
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
        setFollowedPeople(new Set());
        setFollowedOrganizations(new Set());
        return;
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

      if (!peopleResult.error) {
        setFollowedPeople(
          new Set(
            (peopleResult.data || [])
              .map((row: any) => row.followed_user_id)
              .filter(Boolean),
          ),
        );
      }

      if (!organizationsResult.error) {
        setFollowedOrganizations(
          new Set(
            (organizationsResult.data || [])
              .map((row: any) => row.followed_organization_id)
              .filter(Boolean),
          ),
        );
      }
    },
    [],
  );

  const loadEverything = useCallback(
    async (showFullLoader = true) => {
      if (showFullLoader) setLoading(true);
      try {
        const discoveryData = await loadDiscovery();
        await loadInitialFollowState(
          discoveryData.people.map((person) => person.id),
          discoveryData.organizations.map((organization) => organization.id),
        );
      } catch (error: any) {
        console.error("[1Go Discover] Load failed:", error);
        setErrorMessage(error?.message || "Discover could not be loaded.");
      } finally {
        if (showFullLoader) setLoading(false);
      }
    },
    [loadDiscovery, loadInitialFollowState],
  );

  useFocusEffect(
    useCallback(() => {
      setCategoryScrollOffset(0);
      categoryScrollRef.current?.scrollTo({ x: 0, animated: false });
      void loadEverything(true);
    }, [loadEverything]),
  );

  const handleRefresh = useCallback(async () => {
    setRefreshing(true);
    await loadEverything(false);
    setRefreshing(false);
  }, [loadEverything]);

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
        const pattern = `%${query}%`;

        const currentUserId =
          (await supabase.auth.getUser()).data.user?.id || null;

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

        const searchLiveIds = await getStrictLiveRoomIds(
          resolvedRooms.filter(isEligibleForLive).map((room) => room.id),
        );
        setLiveRoomIds((current) => new Set([...current, ...searchLiveIds]));

        setSearchResults({
          rooms: resolvedRooms,
          people: resolvedPeople,
          organizations: resolvedOrganizations,
          topics: topicRows,
        });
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
    [resolveOrganizationImages, resolvePeopleImages, resolveRoomImages],
  );

  useEffect(() => {
    const timer = setTimeout(() => {
      void runSearch(search);
    }, 280);
    return () => clearTimeout(timer);
  }, [runSearch, search]);

  const isSearching = search.trim().length >= 2;

  const scopedSearchResults = useMemo<SearchResults>(() => {
    const roomsForCategory =
      activeCategory === "live"
        ? searchResults.rooms.filter(
            (room) => isEligibleForLive(room) && liveRoomIds.has(room.id),
          )
        : activeCategory === "all" || activeCategory === "rooms"
          ? searchResults.rooms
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
  }, [activeCategory, followedPeople, liveRoomIds, searchResults]);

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
            onChangeText={setSearch}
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
              onPress={() => setSearch("")}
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

        {isSearching ? (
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
                />
                {people.length ? (
                  <View style={styles.peopleList}>
                    {people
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
  live = false,
}: {
  colors: ThemeColors;
  title: string;
  onPress?: () => void;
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
      <Image
        source={
          room.resolvedImageUrl
            ? { uri: room.resolvedImageUrl }
            : FALLBACK_AVATAR
        }
        style={styles.liveRoomImage}
        resizeMode="cover"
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
            {formatPeople(room.current_participants)}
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
      <Image
        source={
          room.resolvedImageUrl
            ? { uri: room.resolvedImageUrl }
            : FALLBACK_AVATAR
        }
        style={styles.roomThumbnail}
        resizeMode="cover"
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
            {formatPeople(room.current_participants)}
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
        <Image
          source={
            person.resolvedImageUrl
              ? { uri: person.resolvedImageUrl }
              : FALLBACK_AVATAR
          }
          style={styles.personAvatar}
          resizeMode="cover"
        />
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
          <Image
            source={
              organization.resolvedImageUrl
                ? { uri: organization.resolvedImageUrl }
                : FALLBACK_AVATAR
            }
            style={styles.organizationImage}
            resizeMode="contain"
          />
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
  searchGroupTitle: {
    fontSize: 10.5,
    lineHeight: 14,
    letterSpacing: 0.8,
    fontWeight: "900",
    marginBottom: 7,
  },
});

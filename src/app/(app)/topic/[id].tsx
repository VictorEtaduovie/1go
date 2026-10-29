import React, { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Image,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  useColorScheme,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { router, useLocalSearchParams } from "expo-router";

import { supabase } from "@/lib/supabase";
import { themes, type ThemeColors } from "@/theme/colors";

const electricAzure = themes.electricAzure;
const ROOM_BUCKET = "room-media";
const PROFILE_BUCKET = "profile-media";
const FALLBACK_AVATAR = require("@/assets/images/icon.png");

type DbRow = Record<string, any>;
type TopicRoom = {
  id: string;
  name: string;
  description: string | null;
  image_url: string | null;
  visibility: string | null;
  status: string | null;
  room_type: string | null;
  start_time: string | null;
  expires_at: string | null;
  current_participants: number | null;
  matched_interests?: number | null;
  resolvedImageUrl?: string | null;
  isLive: boolean;
};
type TopicEvent = {
  id: string;
  room_id: string;
  room_name: string;
  title: string;
  description: string | null;
  starts_at: string;
  ends_at: string | null;
};
type TopicPost = {
  id: string;
  body: string | null;
  room_id: string | null;
  topic_id: string | null;
  created_at: string;
  author_user_id: string;
  author_display_name: string | null;
  author_username: string | null;
  author_profile_photo_url: string | null;
  resolvedAuthorPhotoUrl?: string | null;
};
type TopicPerson = {
  id: string;
  display_name: string | null;
  username: string | null;
  profile_photo_url: string | null;
  city: string | null;
  last_seen_at: string | null;
  follower_count: number | null;
  shared_interests: number | null;
  shared_rooms: number | null;
  recommendation_score: number | null;
  resolvedImageUrl?: string | null;
};

function toId(value: string | string[] | undefined): string {
  return Array.isArray(value) ? value[0] || "" : value || "";
}

function asText(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function formatDate(value: string | null | undefined): string {
  if (!value) return "Date to be confirmed";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Date to be confirmed";
  return `${date.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" })} · ${date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}`;
}

function roomIsOpen(room: DbRow): boolean {
  if (room.status !== "active" || room.visibility !== "public") return false;
  const start = room.start_time ? Date.parse(String(room.start_time)) : NaN;
  if (!Number.isFinite(start) || start > Date.now()) return false;
  if (room.room_type === "permanent" || !room.expires_at) return true;
  const expiry = Date.parse(String(room.expires_at));
  return Number.isFinite(expiry) && expiry > Date.now();
}

async function resolveMediaUrl(
  bucket: string,
  value: unknown,
): Promise<string | null> {
  const raw = asText(value);
  if (!raw) return null;
  if (/^https?:\/\//i.test(raw)) return raw;
  const { data, error } = await supabase.storage
    .from(bucket)
    .createSignedUrl(raw, 3600);
  if (error || !data?.signedUrl) return null;
  return data.signedUrl;
}

async function strictLiveRoomIds(roomIds: string[]): Promise<Set<string>> {
  if (!roomIds.length) return new Set();
  const { data, error } = await (supabase as any).rpc(
    "get_discover_live_rooms",
    { p_room_ids: roomIds },
  );
  if (error) {
    console.warn("[1Go Topic] Strict live-room lookup failed:", error);
    return new Set();
  }
  return new Set(
    ((data ?? []) as DbRow[])
      .map((row) => String(row.room_id ?? row.id ?? ""))
      .filter(Boolean),
  );
}

function SectionHeading({
  title,
  subtitle,
  count,
  colors,
}: {
  title: string;
  subtitle: string;
  count?: number;
  colors: ThemeColors;
}) {
  return (
    <View style={styles.sectionHeading}>
      <View style={styles.sectionHeadingText}>
        <Text style={[styles.sectionTitle, { color: colors.textPrimary }]}>
          {title}
        </Text>
        <Text style={[styles.sectionSubtitle, { color: colors.textSecondary }]}>
          {subtitle}
        </Text>
      </View>
      {typeof count === "number" ? (
        <Text style={[styles.sectionCount, { color: colors.textSecondary }]}>
          {count}
        </Text>
      ) : null}
    </View>
  );
}

function EmptySection({ text, colors }: { text: string; colors: ThemeColors }) {
  return (
    <View
      style={[
        styles.emptySection,
        { borderColor: colors.border, backgroundColor: colors.surface },
      ]}
    >
      <Text style={[styles.emptyText, { color: colors.textSecondary }]}>
        {text}
      </Text>
    </View>
  );
}

export default function DiscoveryTopicScreen() {
  const params = useLocalSearchParams<{
    id?: string | string[];
    name?: string | string[];
  }>();
  const topicId = toId(params.id);
  const routeName = toId(params.name);
  const scheme = useColorScheme();
  const colors: ThemeColors =
    scheme === "dark" ? electricAzure.dark : electricAzure.light;

  const [topicName, setTopicName] = useState(routeName || "Topic");
  const [rooms, setRooms] = useState<TopicRoom[]>([]);
  const [liveIds, setLiveIds] = useState<Set<string>>(new Set());
  const [events, setEvents] = useState<TopicEvent[]>([]);
  const [posts, setPosts] = useState<TopicPost[]>([]);
  const [people, setPeople] = useState<TopicPerson[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [followPending, setFollowPending] = useState<Set<string>>(new Set());

  const load = useCallback(async () => {
    if (!topicId) {
      setLoading(false);
      return;
    }
    try {
      const [topicResult, roomInterestResult] = await Promise.all([
        (supabase as any)
          .from("interests")
          .select("*")
          .eq("id", topicId)
          .eq("status", "active")
          .maybeSingle(),
        (supabase as any)
          .from("room_interests")
          .select("room_id")
          .eq("interest_id", topicId),
      ]);
      if (topicResult.error) throw topicResult.error;
      if (roomInterestResult.error) throw roomInterestResult.error;
      if (!topicResult.data)
        throw new Error("This topic is not available anymore.");
      setTopicName(asText(topicResult.data.name) || routeName || "Topic");

      const roomIds = Array.from(
        new Set(
          ((roomInterestResult.data ?? []) as DbRow[])
            .map((row) => String(row.room_id ?? ""))
            .filter(Boolean),
        ),
      );
      const sectionResults = await Promise.allSettled([
        (supabase as any).rpc("get_discovery_topic_events", {
          p_interest_id: topicId,
          p_limit: 12,
        }),
        (supabase as any).rpc("get_discovery_topic_posts", {
          p_interest_id: topicId,
          p_limit: 15,
        }),
        (supabase as any).rpc("get_discovery_topic_people", {
          p_interest_id: topicId,
          p_limit: 18,
        }),
      ]);
      const [eventResult, postResult, peopleResult] = sectionResults;
      setEvents(
        eventResult.status === "fulfilled" && !eventResult.value.error
          ? ((eventResult.value.data ?? []) as TopicEvent[])
          : [],
      );
      const postRows =
        postResult.status === "fulfilled" && !postResult.value.error
          ? ((postResult.value.data ?? []) as TopicPost[])
          : [];
      const postsWithImages = await Promise.all(
        postRows.map(async (post) => ({
          ...post,
          resolvedAuthorPhotoUrl: await resolveMediaUrl(
            PROFILE_BUCKET,
            post.author_profile_photo_url,
          ),
        })),
      );
      setPosts(postsWithImages);
      const peopleRows =
        peopleResult.status === "fulfilled" && !peopleResult.value.error
          ? ((peopleResult.value.data ?? []) as TopicPerson[])
          : [];
      if (
        eventResult.status === "rejected" ||
        (eventResult.status === "fulfilled" && eventResult.value.error)
      )
        console.warn(
          "[1Go Topic] Event recommendations unavailable:",
          eventResult.status === "rejected"
            ? eventResult.reason
            : eventResult.value.error,
        );
      if (
        postResult.status === "rejected" ||
        (postResult.status === "fulfilled" && postResult.value.error)
      )
        console.warn(
          "[1Go Topic] Discussion recommendations unavailable:",
          postResult.status === "rejected"
            ? postResult.reason
            : postResult.value.error,
        );
      if (
        peopleResult.status === "rejected" ||
        (peopleResult.status === "fulfilled" && peopleResult.value.error)
      )
        console.warn(
          "[1Go Topic] People recommendations unavailable:",
          peopleResult.status === "rejected"
            ? peopleResult.reason
            : peopleResult.value.error,
        );

      let roomRows: DbRow[] = [];
      if (roomIds.length) {
        const { data, error } = await (supabase as any)
          .from("rooms")
          .select(
            "id,name,description,image_url,visibility,status,room_type,start_time,expires_at,current_participants",
          )
          .in("id", roomIds)
          .eq("visibility", "public")
          .eq("status", "active");
        if (error) throw error;
        roomRows = ((data ?? []) as DbRow[]).filter(roomIsOpen);
      }
      const activityIds = await strictLiveRoomIds(
        roomRows.map((room) => String(room.id)),
      );
      const roomsWithImages = await Promise.all(
        roomRows.map(
          async (room) =>
            ({
              id: String(room.id),
              name: String(room.name || "Room"),
              description: asText(room.description),
              image_url: asText(room.image_url),
              visibility: asText(room.visibility),
              status: asText(room.status),
              room_type: asText(room.room_type),
              start_time: asText(room.start_time),
              expires_at: asText(room.expires_at),
              current_participants:
                typeof room.current_participants === "number"
                  ? room.current_participants
                  : Number(room.current_participants || 0),
              resolvedImageUrl: await resolveMediaUrl(
                ROOM_BUCKET,
                room.image_url,
              ),
              isLive: activityIds.has(String(room.id)),
            }) as TopicRoom,
        ),
      );
      roomsWithImages.sort(
        (a, b) =>
          Number(b.isLive) - Number(a.isLive) ||
          (b.current_participants ?? 0) - (a.current_participants ?? 0),
      );

      const peopleWithImages = await Promise.all(
        peopleRows.map(async (person) => ({
          ...person,
          resolvedImageUrl: await resolveMediaUrl(
            PROFILE_BUCKET,
            person.profile_photo_url,
          ),
        })),
      );

      setRooms(roomsWithImages);
      setLiveIds(activityIds);
      setPeople(peopleWithImages);
    } catch (error: any) {
      console.error("[1Go Topic] Could not load topic page:", error);
      Alert.alert(
        "Topic unavailable",
        error?.message || "This topic could not be loaded.",
        [{ text: "Go back", onPress: () => router.back() }],
      );
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [routeName, topicId]);

  useEffect(() => {
    setLoading(true);
    void load();
  }, [load]);

  const handleFollow = useCallback(
    async (person: TopicPerson) => {
      if (followPending.has(person.id)) return;
      setFollowPending((current) => new Set(current).add(person.id));
      try {
        const { data: authData, error: authError } =
          await supabase.auth.getUser();
        if (authError) throw authError;
        const userId = authData.user?.id;
        if (!userId) throw new Error("You must be signed in to follow people.");
        if (userId === person.id) return;
        const { error } = await supabase
          .from("user_follows")
          .insert({ follower_id: userId, followed_user_id: person.id });
        if (error && error.code !== "23505") throw error;
        // The existing user_follows database trigger creates the follow notification.
        setPeople((current) => current.filter((item) => item.id !== person.id));
      } catch (error: any) {
        Alert.alert("Unable to follow", error?.message || "Please try again.");
      } finally {
        setFollowPending((current) => {
          const next = new Set(current);
          next.delete(person.id);
          return next;
        });
      }
    },
    [followPending],
  );

  const openRoom = useCallback((roomId: string) => {
    router.push({
      pathname: "/(app)/room-chat/[id]",
      params: { id: roomId },
    } as any);
  }, []);

  const openProfile = useCallback((profileId: string) => {
    router.push({
      pathname: "/(app)/profile/[id]",
      params: { id: profileId },
    } as any);
  }, []);

  const handleRefresh = useCallback(() => {
    setRefreshing(true);
    void load();
  }, [load]);

  const liveRooms = rooms.filter((room) => liveIds.has(room.id));

  return (
    <SafeAreaView
      edges={["top"]}
      style={[styles.safe, { backgroundColor: colors.background }]}
    >
      <View style={[styles.header, { borderBottomColor: colors.divider }]}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Go back"
          onPress={() => router.back()}
          style={styles.backButton}
        >
          <Ionicons name="chevron-back" size={25} color={colors.textPrimary} />
        </Pressable>
        <View style={styles.headerCopy}>
          <Text
            numberOfLines={1}
            style={[styles.headerTitle, { color: colors.textPrimary }]}
          >
            {topicName}
          </Text>
          <Text
            style={[styles.headerSubtitle, { color: colors.textSecondary }]}
          >
            People, rooms and discussions around this interest
          </Text>
        </View>
      </View>

      {loading ? (
        <View style={styles.loadingState}>
          <ActivityIndicator color={colors.primary} size="large" />
          <Text style={[styles.loadingText, { color: colors.textSecondary }]}>
            Finding conversations about {topicName}…
          </Text>
        </View>
      ) : (
        <ScrollView
          style={styles.flex}
          contentContainerStyle={styles.content}
          showsVerticalScrollIndicator={false}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={handleRefresh}
              tintColor={colors.primary}
            />
          }
        >
          <View
            style={[
              styles.topicIntro,
              { backgroundColor: colors.surface, borderColor: colors.border },
            ]}
          >
            <View
              style={[
                styles.topicIcon,
                { backgroundColor: colors.disabledBackground },
              ]}
            >
              <Ionicons
                name="pricetag-outline"
                size={24}
                color={colors.primary}
              />
            </View>
            <View style={styles.topicIntroText}>
              <Text
                style={[styles.topicIntroTitle, { color: colors.textPrimary }]}
              >
                {topicName}
              </Text>
              <Text
                style={[
                  styles.topicIntroDescription,
                  { color: colors.textSecondary },
                ]}
              >
                Explore live conversations, upcoming events, recent discussions
                and people who share this interest.
              </Text>
            </View>
          </View>

          <SectionHeading
            title="Live now"
            subtitle="Rooms with recent, multi-person activity"
            count={liveRooms.length}
            colors={colors}
          />
          {liveRooms.length ? (
            liveRooms.map((room) => (
              <Pressable
                key={room.id}
                onPress={() => openRoom(room.id)}
                style={({ pressed }) => [
                  styles.roomCard,
                  {
                    backgroundColor: colors.surface,
                    borderColor: colors.border,
                    opacity: pressed ? 0.78 : 1,
                  },
                ]}
              >
                <Image
                  source={
                    room.resolvedImageUrl
                      ? { uri: room.resolvedImageUrl }
                      : FALLBACK_AVATAR
                  }
                  style={styles.roomImage}
                  resizeMode="cover"
                />
                <View style={styles.roomText}>
                  <View style={styles.roomTitleRow}>
                    <Text
                      numberOfLines={1}
                      style={[
                        styles.cardTitle,
                        styles.flex,
                        { color: colors.textPrimary },
                      ]}
                    >
                      {room.name}
                    </Text>
                    <View
                      style={[
                        styles.liveBadge,
                        { backgroundColor: colors.online + "18" },
                      ]}
                    >
                      <View
                        style={[
                          styles.liveDot,
                          { backgroundColor: colors.online },
                        ]}
                      />
                      <Text
                        style={[styles.liveBadgeText, { color: colors.online }]}
                      >
                        LIVE
                      </Text>
                    </View>
                  </View>
                  <Text
                    numberOfLines={2}
                    style={[
                      styles.cardDescription,
                      { color: colors.textSecondary },
                    ]}
                  >
                    {room.description || "Join this conversation."}
                  </Text>
                  <Text
                    style={[styles.cardMeta, { color: colors.textSecondary }]}
                  >
                    {Number(room.current_participants || 0)} participants · Join
                    conversation
                  </Text>
                </View>
              </Pressable>
            ))
          ) : (
            <EmptySection
              colors={colors}
              text="No rooms about this topic meet the live-activity threshold right now. Check back as conversations become active."
            />
          )}

          <SectionHeading
            title="Rooms for this topic"
            subtitle="Public rooms linked to this interest"
            count={rooms.length}
            colors={colors}
          />
          {rooms.length ? (
            rooms.map((room) => (
              <Pressable
                key={room.id}
                onPress={() => openRoom(room.id)}
                style={({ pressed }) => [
                  styles.roomCard,
                  {
                    backgroundColor: colors.surface,
                    borderColor: colors.border,
                    opacity: pressed ? 0.78 : 1,
                  },
                ]}
              >
                <Image
                  source={
                    room.resolvedImageUrl
                      ? { uri: room.resolvedImageUrl }
                      : FALLBACK_AVATAR
                  }
                  style={styles.roomImage}
                  resizeMode="cover"
                />
                <View style={styles.roomText}>
                  <Text
                    numberOfLines={1}
                    style={[styles.cardTitle, { color: colors.textPrimary }]}
                  >
                    {room.name}
                  </Text>
                  <Text
                    numberOfLines={2}
                    style={[
                      styles.cardDescription,
                      { color: colors.textSecondary },
                    ]}
                  >
                    {room.description || "A public room for this topic."}
                  </Text>
                  <Text
                    style={[
                      styles.cardMeta,
                      {
                        color: room.isLive
                          ? colors.online
                          : colors.textSecondary,
                      },
                    ]}
                  >
                    {room.isLive ? "Live conversation" : "Open room"} ·{" "}
                    {Number(room.current_participants || 0)} participants
                  </Text>
                </View>
                <Ionicons
                  name="chevron-forward"
                  size={19}
                  color={colors.textSecondary}
                />
              </Pressable>
            ))
          ) : (
            <EmptySection
              colors={colors}
              text="No public rooms have been tagged with this interest yet."
            />
          )}

          <SectionHeading
            title="Upcoming events"
            subtitle="Events scheduled in rooms about this topic"
            count={events.length}
            colors={colors}
          />
          {events.length ? (
            events.map((event) => (
              <Pressable
                key={event.id}
                onPress={() => openRoom(event.room_id)}
                style={({ pressed }) => [
                  styles.eventCard,
                  {
                    backgroundColor: colors.surface,
                    borderColor: colors.border,
                    opacity: pressed ? 0.78 : 1,
                  },
                ]}
              >
                <View
                  style={[
                    styles.eventIcon,
                    { backgroundColor: colors.disabledBackground },
                  ]}
                >
                  <Ionicons
                    name="calendar-outline"
                    size={23}
                    color={colors.primary}
                  />
                </View>
                <View style={styles.eventText}>
                  <Text
                    numberOfLines={2}
                    style={[styles.cardTitle, { color: colors.textPrimary }]}
                  >
                    {event.title}
                  </Text>
                  <Text style={[styles.cardMeta, { color: colors.primary }]}>
                    {formatDate(event.starts_at)}
                  </Text>
                  {event.description ? (
                    <Text
                      numberOfLines={2}
                      style={[
                        styles.cardDescription,
                        { color: colors.textSecondary },
                      ]}
                    >
                      {event.description}
                    </Text>
                  ) : null}
                  <Text
                    numberOfLines={1}
                    style={[styles.cardMeta, { color: colors.textSecondary }]}
                  >
                    {event.room_name} · Open room
                  </Text>
                </View>
                <Ionicons
                  name="chevron-forward"
                  size={19}
                  color={colors.textSecondary}
                />
              </Pressable>
            ))
          ) : (
            <EmptySection
              colors={colors}
              text="No upcoming events are linked to this topic yet."
            />
          )}

          <SectionHeading
            title="Recent discussions"
            subtitle="Public posts connected to this topic"
            count={posts.length}
            colors={colors}
          />
          {posts.length ? (
            posts.map((post) => (
              <View
                key={post.id}
                style={[
                  styles.postCard,
                  {
                    backgroundColor: colors.surface,
                    borderColor: colors.border,
                  },
                ]}
              >
                <Pressable
                  onPress={() => openProfile(post.author_user_id)}
                  style={styles.postAuthorRow}
                >
                  <Image
                    source={
                      post.resolvedAuthorPhotoUrl
                        ? { uri: post.resolvedAuthorPhotoUrl }
                        : FALLBACK_AVATAR
                    }
                    style={styles.postAvatar}
                  />
                  <View style={styles.flex}>
                    <Text
                      numberOfLines={1}
                      style={[styles.postAuthor, { color: colors.textPrimary }]}
                    >
                      {post.author_display_name ||
                        post.author_username ||
                        "1Go member"}
                    </Text>
                    <Text
                      style={[styles.postMeta, { color: colors.textSecondary }]}
                    >
                      {post.created_at
                        ? new Date(post.created_at).toLocaleDateString()
                        : "Recent"}
                    </Text>
                  </View>
                </Pressable>
                {post.body ? (
                  <Text
                    style={[styles.postBody, { color: colors.textPrimary }]}
                  >
                    {post.body}
                  </Text>
                ) : null}
                {post.room_id ? (
                  <Pressable
                    onPress={() => openRoom(String(post.room_id))}
                    style={[styles.postAction, { borderColor: colors.border }]}
                  >
                    <Ionicons
                      name="chatbubbles-outline"
                      size={16}
                      color={colors.primary}
                    />
                    <Text
                      style={[styles.postActionText, { color: colors.primary }]}
                    >
                      Open related room
                    </Text>
                  </Pressable>
                ) : null}
              </View>
            ))
          ) : (
            <EmptySection
              colors={colors}
              text="No recent public discussions have been tagged with this topic yet."
            />
          )}

          <SectionHeading
            title="People with this interest"
            subtitle="People who selected this topic, ranked by shared interests"
            count={people.length}
            colors={colors}
          />
          {people.length ? (
            people.map((person) => (
              <View
                key={person.id}
                style={[
                  styles.personCard,
                  {
                    backgroundColor: colors.surface,
                    borderColor: colors.border,
                  },
                ]}
              >
                <Pressable
                  onPress={() => openProfile(person.id)}
                  style={styles.personIdentity}
                >
                  <Image
                    source={
                      person.resolvedImageUrl
                        ? { uri: person.resolvedImageUrl }
                        : FALLBACK_AVATAR
                    }
                    style={styles.personAvatar}
                  />
                  <View style={styles.personText}>
                    <Text
                      numberOfLines={1}
                      style={[styles.cardTitle, { color: colors.textPrimary }]}
                    >
                      {person.display_name || person.username || "1Go member"}
                    </Text>
                    {person.username ? (
                      <Text
                        numberOfLines={1}
                        style={[
                          styles.cardMeta,
                          { color: colors.textSecondary },
                        ]}
                      >
                        @{person.username}
                      </Text>
                    ) : null}
                    <Text
                      numberOfLines={2}
                      style={[styles.cardMeta, { color: colors.primary }]}
                    >
                      {person.shared_interests
                        ? `You share ${person.shared_interests} interest${person.shared_interests === 1 ? "" : "s"}`
                        : "Also interested in this topic"}
                      {person.shared_rooms
                        ? ` · ${person.shared_rooms} shared room${person.shared_rooms === 1 ? "" : "s"}`
                        : ""}
                    </Text>
                  </View>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Follow ${person.display_name || person.username || "person"}`}
                  disabled={followPending.has(person.id)}
                  onPress={() => void handleFollow(person)}
                  style={[
                    styles.followButton,
                    {
                      backgroundColor: colors.primary,
                      opacity: followPending.has(person.id) ? 0.6 : 1,
                    },
                  ]}
                >
                  {followPending.has(person.id) ? (
                    <ActivityIndicator color="#FFFFFF" size="small" />
                  ) : (
                    <>
                      <Ionicons
                        name="person-add-outline"
                        size={15}
                        color="#FFFFFF"
                      />
                      <Text style={styles.followButtonText}>Follow</Text>
                    </>
                  )}
                </Pressable>
              </View>
            ))
          ) : (
            <EmptySection
              colors={colors}
              text="No new people with this interest are available to recommend right now."
            />
          )}
          <View style={{ height: 10 }} />
        </ScrollView>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  flex: { flex: 1, minWidth: 0 },
  header: {
    minHeight: 66,
    paddingHorizontal: 15,
    flexDirection: "row",
    alignItems: "center",
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  backButton: {
    width: 40,
    height: 44,
    alignItems: "flex-start",
    justifyContent: "center",
  },
  headerCopy: { flex: 1, minWidth: 0, paddingVertical: 10 },
  headerTitle: { fontSize: 19, lineHeight: 24, fontWeight: "900" },
  headerSubtitle: { marginTop: 2, fontSize: 11, lineHeight: 15 },
  content: { paddingHorizontal: 18, paddingTop: 14, paddingBottom: 10 },
  topicIntro: {
    borderWidth: 1,
    borderRadius: 16,
    padding: 14,
    flexDirection: "row",
    alignItems: "center",
    marginBottom: 8,
  },
  topicIcon: {
    width: 48,
    height: 48,
    borderRadius: 15,
    alignItems: "center",
    justifyContent: "center",
    marginRight: 12,
  },
  topicIntroText: { flex: 1, minWidth: 0 },
  topicIntroTitle: { fontSize: 17, lineHeight: 22, fontWeight: "900" },
  topicIntroDescription: { marginTop: 3, fontSize: 12, lineHeight: 17 },
  sectionHeading: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginTop: 23,
    marginBottom: 10,
  },
  sectionHeadingText: { flex: 1, minWidth: 0, marginRight: 10 },
  sectionTitle: { fontSize: 17, lineHeight: 22, fontWeight: "900" },
  sectionSubtitle: { marginTop: 2, fontSize: 11.5, lineHeight: 16 },
  sectionCount: { fontSize: 12, fontWeight: "800" },
  emptySection: {
    borderWidth: 1,
    borderRadius: 13,
    paddingHorizontal: 13,
    paddingVertical: 14,
  },
  emptyText: { fontSize: 12, lineHeight: 18 },
  roomCard: {
    borderWidth: 1,
    borderRadius: 15,
    padding: 10,
    flexDirection: "row",
    alignItems: "center",
    marginBottom: 9,
  },
  roomImage: { width: 52, height: 52, borderRadius: 13, marginRight: 11 },
  roomText: { flex: 1, minWidth: 0 },
  roomTitleRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  cardTitle: { fontSize: 13.5, lineHeight: 18, fontWeight: "800" },
  cardDescription: { marginTop: 4, fontSize: 11.5, lineHeight: 16 },
  cardMeta: { marginTop: 5, fontSize: 10.5, lineHeight: 14, fontWeight: "600" },
  liveBadge: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 7,
    paddingVertical: 4,
    borderRadius: 8,
  },
  liveDot: { width: 5, height: 5, borderRadius: 3, marginRight: 4 },
  liveBadgeText: { fontSize: 9, fontWeight: "900" },
  eventCard: {
    borderWidth: 1,
    borderRadius: 15,
    padding: 12,
    flexDirection: "row",
    alignItems: "center",
    marginBottom: 9,
  },
  eventIcon: {
    width: 45,
    height: 45,
    borderRadius: 13,
    alignItems: "center",
    justifyContent: "center",
    marginRight: 10,
  },
  eventText: { flex: 1, minWidth: 0 },
  postCard: { borderWidth: 1, borderRadius: 15, padding: 12, marginBottom: 9 },
  postAuthorRow: { flexDirection: "row", alignItems: "center" },
  postAvatar: { width: 35, height: 35, borderRadius: 18, marginRight: 9 },
  postAuthor: { fontSize: 12.5, lineHeight: 17, fontWeight: "800" },
  postMeta: { marginTop: 1, fontSize: 10, lineHeight: 14 },
  postBody: { marginTop: 10, fontSize: 13, lineHeight: 19 },
  postAction: {
    alignSelf: "flex-start",
    marginTop: 11,
    minHeight: 34,
    borderWidth: 1,
    borderRadius: 17,
    paddingHorizontal: 11,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  postActionText: { fontSize: 11, fontWeight: "800" },
  personCard: {
    borderWidth: 1,
    borderRadius: 15,
    padding: 10,
    flexDirection: "row",
    alignItems: "center",
    marginBottom: 9,
  },
  personIdentity: {
    flex: 1,
    minWidth: 0,
    flexDirection: "row",
    alignItems: "center",
  },
  personAvatar: { width: 46, height: 46, borderRadius: 23, marginRight: 10 },
  personText: { flex: 1, minWidth: 0 },
  followButton: {
    minWidth: 88,
    minHeight: 36,
    borderRadius: 18,
    paddingHorizontal: 10,
    marginLeft: 8,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 5,
  },
  followButtonText: { color: "#FFFFFF", fontSize: 11.5, fontWeight: "800" },
  loadingState: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: 28,
  },
  loadingText: { marginTop: 12, fontSize: 12, textAlign: "center" },
});

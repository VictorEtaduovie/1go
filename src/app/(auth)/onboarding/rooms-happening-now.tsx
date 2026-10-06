import React, { useCallback, useEffect, useMemo, useState } from "react";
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
  useWindowDimensions,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { router } from "expo-router";

import { themes, type ThemeColors } from "@/theme/colors";
import { useAuth } from "@/features/auth/AuthProvider";
import { supabase } from "@/lib/supabase";

const electricAzure = themes.electricAzure;

const FALLBACK_ROOM_IMAGE = require("@/assets/images/icon.png");

type LiveRoom = {
  id: string;
  name: string;
  description: string | null;
  current_participants: number;
  max_participants: number;
  start_time: string;
  expires_at: string | null;
  created_at?: string | null;
};

function normalizeNumber(value: unknown, fallback = 0): number {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }

  if (typeof value === "string" && value.trim()) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : fallback;
  }

  return fallback;
}

export default function RoomsHappeningNowScreen() {
  const colorScheme = useColorScheme();
  const { height, width } = useWindowDimensions();

  const colors: ThemeColors =
    colorScheme === "dark" ? electricAzure.dark : electricAzure.light;

  const isDark = colorScheme === "dark";
  const { session, setOnboardingStep, refreshSession } = useAuth();

  const [rooms, setRooms] = useState<LiveRoom[]>([]);
  const [joinedRoomIds, setJoinedRoomIds] = useState<Set<string>>(new Set());
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [joiningRoomId, setJoiningRoomId] = useState<string | null>(null);
  const [isFinishing, setIsFinishing] = useState(false);

  const isSmallScreen = height < 700;
  const isVerySmallScreen = height < 640;
  const horizontalPadding = Math.max(22, Math.min(30, width * 0.075));
  const liveColor = isDark ? "#EF4444" : "#DC2626";

  const joinedCount = joinedRoomIds.size;

  /* ============================================================
     LOAD LIVE ROOMS + ACTUAL MEMBERSHIP
  ============================================================ */
  const loadRooms = useCallback(
    async (refresh = false) => {
      if (!session?.userId) {
        setRooms([]);
        setJoinedRoomIds(new Set());
        setIsLoading(false);
        setIsRefreshing(false);
        return;
      }

      try {
        if (refresh) {
          setIsRefreshing(true);
        } else {
          setIsLoading(true);
        }

        const now = new Date().toISOString();

        const [roomsResult, membershipResult] = await Promise.all([
          supabase
            .from("rooms")
            .select(
              [
                "id",
                "name",
                "description",
                "current_participants",
                "max_participants",
                "start_time",
                "expires_at",
                "created_at",
              ].join(", "),
            )
            .eq("status", "active")
            .eq("visibility", "public")
            .lte("start_time", now)
            .or(`expires_at.is.null,expires_at.gt.${now}`)
            .order("current_participants", { ascending: false })
            .order("created_at", { ascending: false })
            .limit(20),

          supabase
            .from("room_members")
            .select("room_id")
            .eq("user_id", session.userId),
        ]);

        if (roomsResult.error) {
          throw roomsResult.error;
        }

        if (membershipResult.error) {
          console.warn(
            "[1Go Rooms] Could not load existing memberships:",
            membershipResult.error.message,
          );
        }

        const rawRooms = (roomsResult.data ?? []) as unknown as LiveRoom[];
        const memberships = membershipResult.data ?? [];

        const joinedIds = new Set(
          memberships
            .map((row) => row.room_id)
            .filter((value): value is string => typeof value === "string"),
        );

        setJoinedRoomIds(joinedIds);

        /*
         * Get the real member counts for the rooms currently displayed.
         * This avoids showing a stale rooms.current_participants value after
         * the user joins during onboarding.
         */
        let roomsWithAccurateCounts = rawRooms;

        if (rawRooms.length) {
          const roomIds = rawRooms.map((room) => room.id);

          const membersResult = await supabase
            .from("room_members")
            .select("room_id")
            .in("room_id", roomIds);

          if (!membersResult.error) {
            const counts = new Map<string, number>();

            for (const member of membersResult.data ?? []) {
              if (typeof member.room_id !== "string") {
                continue;
              }

              counts.set(member.room_id, (counts.get(member.room_id) ?? 0) + 1);
            }

            roomsWithAccurateCounts = rawRooms.map((room) => ({
              ...room,
              current_participants:
                counts.get(room.id) ??
                normalizeNumber(room.current_participants, 0),
            }));
          }
        }

        setRooms(roomsWithAccurateCounts);
      } catch (error) {
        console.error(
          "[1Go Rooms Happening Now] Failed to load live rooms:",
          error,
        );

        Alert.alert(
          "Unable to load rooms",
          error instanceof Error
            ? error.message
            : "We couldn't load live rooms right now. Please try again.",
        );
      } finally {
        setIsLoading(false);
        setIsRefreshing(false);
      }
    },
    [session?.userId],
  );

  useEffect(() => {
    void loadRooms();
  }, [loadRooms]);

  /* ============================================================
     JOIN ROOM
  ============================================================ */
  const joinRoom = useCallback(
    async (room: LiveRoom) => {
      if (!session?.userId || joiningRoomId) {
        return;
      }

      if (joinedRoomIds.has(room.id)) {
        return;
      }

      const currentParticipants = normalizeNumber(room.current_participants);
      const maxParticipants = normalizeNumber(room.max_participants);

      if (maxParticipants > 0 && currentParticipants >= maxParticipants) {
        Alert.alert(
          "Room is full",
          "This room has reached its participant limit. Try another live room.",
        );
        return;
      }

      setJoiningRoomId(room.id);

      try {
        /*
         * Check again immediately before inserting. This keeps the screen
         * correct even if the user taps quickly or membership state changed
         * while the page was open.
         */
        const { data: existingMembership, error: membershipCheckError } =
          await supabase
            .from("room_members")
            .select("room_id")
            .eq("room_id", room.id)
            .eq("user_id", session.userId)
            .maybeSingle();

        if (membershipCheckError) {
          throw membershipCheckError;
        }

        if (existingMembership) {
          setJoinedRoomIds((current) => {
            const next = new Set(current);
            next.add(room.id);
            return next;
          });
          return;
        }

        const { error: insertError } = await supabase
          .from("room_members")
          .insert({
            room_id: room.id,
            user_id: session.userId,
          });

        if (insertError) {
          /* PostgreSQL unique-constraint violation: already joined. */
          if (insertError.code === "23505") {
            setJoinedRoomIds((current) => {
              const next = new Set(current);
              next.add(room.id);
              return next;
            });
            return;
          }

          throw insertError;
        }

        setJoinedRoomIds((current) => {
          const next = new Set(current);
          next.add(room.id);
          return next;
        });

        /*
         * Refresh the exact count for this room. The app does not depend on
         * rooms.current_participants being manually incremented here.
         */
        const { count, error: countError } = await supabase
          .from("room_members")
          .select("room_id", { count: "exact", head: true })
          .eq("room_id", room.id);

        if (!countError && typeof count === "number") {
          setRooms((current) =>
            current.map((item) =>
              item.id === room.id
                ? { ...item, current_participants: count }
                : item,
            ),
          );
        } else {
          setRooms((current) =>
            current.map((item) =>
              item.id === room.id
                ? {
                    ...item,
                    current_participants:
                      normalizeNumber(item.current_participants) + 1,
                  }
                : item,
            ),
          );
        }
      } catch (error) {
        console.error("[1Go Rooms] Failed to join room:", error);

        Alert.alert(
          "Unable to join room",
          error instanceof Error
            ? error.message
            : "We couldn't join this room. Please try again.",
        );
      } finally {
        setJoiningRoomId(null);
      }
    },
    [joinedRoomIds, joiningRoomId, session?.userId],
  );

  const handleRoomPress = (room: LiveRoom) => {
    if (joinedRoomIds.has(room.id)) {
      return;
    }

    void joinRoom(room);
  };

  /* ============================================================
     MOVE TO COMPLETION SCREEN
  ============================================================ */
  const goToCompletionScreen = async () => {
    if (isFinishing) {
      return;
    }

    if (!session?.userId) {
      Alert.alert(
        "Session unavailable",
        "Your account session could not be found. Please try again.",
      );
      return;
    }

    setIsFinishing(true);

    try {
      await setOnboardingStep("rooms");
      await refreshSession();
      router.replace("/(auth)/onboarding/complete");
    } catch (error) {
      console.error("[1Go Rooms Happening Now] Failed to continue:", error);

      Alert.alert(
        "Unable to continue",
        error instanceof Error
          ? error.message
          : "We couldn't continue to the next step. Please try again.",
      );
    } finally {
      setIsFinishing(false);
    }
  };

  const handleFinish = () => {
    void goToCompletionScreen();
  };

  const handleSkip = () => {
    void goToCompletionScreen();
  };

  const joinedRoomSet = useMemo(() => joinedRoomIds, [joinedRoomIds]);

  /* ============================================================
     LOADING STATE
  ============================================================ */
  if (isLoading) {
    return (
      <SafeAreaView
        style={[
          styles.safeArea,
          {
            backgroundColor: colors.background,
          },
        ]}
      >
        <View style={styles.loadingState}>
          <Ionicons name="radio-outline" size={30} color={colors.primary} />

          <Text
            style={[
              styles.loadingTitle,
              {
                color: colors.textPrimary,
              },
            ]}
          >
            Finding live rooms
          </Text>

          <Text
            style={[
              styles.loadingDescription,
              {
                color: colors.textSecondary,
              },
            ]}
          >
            Looking for conversations happening right now…
          </Text>
        </View>
      </SafeAreaView>
    );
  }

  /* ============================================================
     SCREEN
  ============================================================ */
  return (
    <SafeAreaView
      style={[
        styles.safeArea,
        {
          backgroundColor: colors.background,
        },
      ]}
      edges={["top", "bottom"]}
    >
      <View style={styles.container}>
        <View
          style={[
            styles.header,
            {
              paddingHorizontal: horizontalPadding,
              paddingTop: isVerySmallScreen ? 7 : 12,
            },
          ]}
        >
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Go back"
            hitSlop={10}
            onPress={() => router.back()}
            disabled={isFinishing}
            style={styles.backButton}
          >
            <Ionicons
              name="chevron-back"
              size={28}
              color={colors.textSecondary}
            />
          </Pressable>

          <View style={styles.progressRow}>
            <View
              style={[
                styles.progressTrack,
                {
                  backgroundColor: isDark ? "#25304A" : "#DCE3EF",
                },
              ]}
            >
              <View
                style={[
                  styles.progressFill,
                  {
                    backgroundColor: colors.primary,
                  },
                ]}
              />
            </View>

            <Text
              style={[
                styles.progressText,
                {
                  color: colors.primary,
                },
              ]}
            >
              4 of 4
            </Text>
          </View>

          <Text
            style={[
              styles.title,
              {
                color: colors.textPrimary,
                fontSize: isVerySmallScreen ? 26 : isSmallScreen ? 28 : 30,
              },
            ]}
          >
            Rooms happening now
          </Text>

          <Text
            style={[
              styles.subtitle,
              {
                color: colors.textSecondary,
              },
            ]}
          >
            Join a live conversation and meet new people.
          </Text>

          {joinedCount > 0 && (
            <View
              style={[
                styles.joinedSummary,
                {
                  backgroundColor: isDark ? "#102A1A" : "#ECFDF3",
                  borderColor: isDark ? "#1E6B3A" : "#BBE7CB",
                },
              ]}
            >
              <Ionicons name="checkmark-circle" size={17} color="#16A34A" />
              <Text
                style={[
                  styles.joinedSummaryText,
                  {
                    color: isDark ? "#86EFAC" : "#15803D",
                  },
                ]}
              >
                {joinedCount} {joinedCount === 1 ? "room" : "rooms"} joined
              </Text>
            </View>
          )}
        </View>

        <ScrollView
          style={styles.roomScroll}
          contentContainerStyle={[
            styles.roomContent,
            {
              paddingHorizontal: horizontalPadding,
              paddingTop: isVerySmallScreen ? 18 : 22,
              paddingBottom: 20,
            },
          ]}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          refreshControl={
            <RefreshControl
              refreshing={isRefreshing}
              onRefresh={() => void loadRooms(true)}
              tintColor={colors.primary}
            />
          }
        >
          {rooms.length > 0 ? (
            rooms.map((room) => {
              const isJoined = joinedRoomSet.has(room.id);
              const isJoining = joiningRoomId === room.id;
              const currentParticipants = normalizeNumber(
                room.current_participants,
              );
              const maxParticipants = normalizeNumber(room.max_participants);
              const isFull =
                maxParticipants > 0 && currentParticipants >= maxParticipants;

              return (
                <View
                  key={room.id}
                  style={[
                    styles.roomCard,
                    {
                      backgroundColor: colors.surface,
                      borderColor: isJoined ? colors.primary : colors.border,
                    },
                  ]}
                >
                  <View style={styles.roomTopRow}>
                    <View
                      style={[
                        styles.roomImageWrapper,
                        {
                          backgroundColor: colors.background,
                          borderColor: colors.border,
                        },
                      ]}
                    >
                      <Image
                        source={FALLBACK_ROOM_IMAGE}
                        style={styles.roomImage}
                        resizeMode="cover"
                      />
                    </View>

                    <View style={styles.roomInfo}>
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

                      <Text
                        numberOfLines={2}
                        style={[
                          styles.roomDescription,
                          {
                            color: colors.textSecondary,
                          },
                        ]}
                      >
                        {room.description ||
                          "Join the conversation and meet new people."}
                      </Text>

                      <View style={styles.roomMeta}>
                        <View
                          style={[
                            styles.liveBadge,
                            {
                              backgroundColor: liveColor,
                            },
                          ]}
                        >
                          <View style={styles.liveDot} />
                          <Text style={styles.liveText}>LIVE</Text>
                        </View>

                        <View style={styles.peopleCount}>
                          <Ionicons
                            name="people-outline"
                            size={16}
                            color={colors.textSecondary}
                          />

                          <Text
                            style={[
                              styles.peopleText,
                              {
                                color: colors.textSecondary,
                              },
                            ]}
                          >
                            {currentParticipants}{" "}
                            {currentParticipants === 1 ? "person" : "people"}
                            {maxParticipants > 0 ? ` / ${maxParticipants}` : ""}
                          </Text>
                        </View>
                      </View>
                    </View>
                  </View>

                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={
                      isJoined
                        ? `${room.name} joined`
                        : isFull
                          ? `${room.name} is full`
                          : `Join ${room.name}`
                    }
                    accessibilityState={{
                      disabled: isJoined || isFull || isJoining || isFinishing,
                    }}
                    disabled={isJoined || isFull || isJoining || isFinishing}
                    onPress={() => handleRoomPress(room)}
                    style={({ pressed }) => [
                      styles.joinButton,
                      {
                        backgroundColor: isJoined
                          ? isDark
                            ? "#102A1A"
                            : "#ECFDF3"
                          : isFull
                            ? colors.disabledBackground
                            : pressed
                              ? colors.primaryPressed
                              : colors.primary,
                        borderColor: isJoined
                          ? isDark
                            ? "#1E6B3A"
                            : "#BBE7CB"
                          : "transparent",
                        opacity: isJoining ? 0.7 : 1,
                      },
                    ]}
                  >
                    {isJoining ? (
                      <ActivityIndicator size="small" color={colors.primary} />
                    ) : (
                      <Ionicons
                        name={
                          isJoined
                            ? "checkmark"
                            : isFull
                              ? "lock-closed"
                              : "add"
                        }
                        size={17}
                        color={
                          isJoined
                            ? "#16A34A"
                            : isFull
                              ? colors.textSecondary
                              : "#FFFFFF"
                        }
                      />
                    )}

                    <Text
                      style={[
                        styles.joinButtonText,
                        {
                          color: isJoined
                            ? isDark
                              ? "#86EFAC"
                              : "#15803D"
                            : isFull
                              ? colors.textSecondary
                              : "#FFFFFF",
                        },
                      ]}
                    >
                      {isJoining
                        ? "Joining..."
                        : isJoined
                          ? "Joined"
                          : isFull
                            ? "Full"
                            : "Join room"}
                    </Text>
                  </Pressable>
                </View>
              );
            })
          ) : (
            <View style={styles.emptyState}>
              <View
                style={[
                  styles.emptyIcon,
                  {
                    backgroundColor: colors.disabledBackground,
                  },
                ]}
              >
                <Ionicons
                  name="radio-outline"
                  size={25}
                  color={colors.textSecondary}
                />
              </View>

              <Text
                style={[
                  styles.emptyTitle,
                  {
                    color: colors.textPrimary,
                  },
                ]}
              >
                No rooms happening right now
              </Text>

              <Text
                style={[
                  styles.emptyDescription,
                  {
                    color: colors.textSecondary,
                  },
                ]}
              >
                New conversations will appear here as people start chatting.
              </Text>

              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Refresh rooms"
                onPress={() => void loadRooms(true)}
                style={({ pressed }) => [
                  styles.refreshButton,
                  {
                    backgroundColor: pressed
                      ? colors.primaryPressed
                      : colors.primary,
                    opacity: pressed ? 0.94 : 1,
                  },
                ]}
              >
                <Ionicons name="refresh-outline" size={17} color="#FFFFFF" />
                <Text style={styles.refreshText}>Refresh</Text>
              </Pressable>
            </View>
          )}
        </ScrollView>

        <View
          style={[
            styles.bottomSection,
            {
              paddingHorizontal: horizontalPadding,
              paddingBottom: isVerySmallScreen ? 7 : 12,
              backgroundColor: colors.background,
              borderTopColor: colors.divider,
            },
          ]}
        >
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Continue to completion"
            accessibilityState={{
              disabled: isFinishing || joiningRoomId !== null,
            }}
            disabled={isFinishing || joiningRoomId !== null}
            onPress={handleFinish}
            style={({ pressed }) => [
              styles.finishButton,
              {
                backgroundColor: pressed
                  ? colors.primaryPressed
                  : colors.primary,
                opacity:
                  isFinishing || joiningRoomId !== null
                    ? 0.65
                    : pressed
                      ? 0.94
                      : 1,
              },
            ]}
          >
            <Text style={styles.finishText}>
              {isFinishing ? "Opening..." : "Continue"}
            </Text>

            {!isFinishing && (
              <Ionicons name="arrow-forward" size={19} color="#FFFFFF" />
            )}
          </Pressable>

          <Text
            style={[
              styles.joinedHint,
              {
                color: colors.textSecondary,
              },
            ]}
          >
            {joinedCount > 0
              ? "Your joined rooms will appear in Messages."
              : "Join rooms now, or continue and discover more later."}
          </Text>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Skip live rooms"
            accessibilityState={{
              disabled: isFinishing || joiningRoomId !== null,
            }}
            disabled={isFinishing || joiningRoomId !== null}
            onPress={handleSkip}
            hitSlop={8}
            style={({ pressed }) => [
              styles.skipButton,
              {
                opacity:
                  isFinishing || joiningRoomId !== null
                    ? 0.4
                    : pressed
                      ? 0.55
                      : 1,
              },
            ]}
          >
            <Text
              style={[
                styles.skipText,
                {
                  color: colors.textSecondary,
                },
              ]}
            >
              Skip
            </Text>
          </Pressable>
        </View>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
  },

  container: {
    flex: 1,
  },

  header: {
    width: "100%",
  },

  backButton: {
    width: 42,
    height: 42,
    alignItems: "flex-start",
    justifyContent: "center",
    marginBottom: 4,
  },

  progressRow: {
    width: "100%",
    flexDirection: "row",
    alignItems: "center",
    marginBottom: 16,
  },

  progressTrack: {
    flex: 1,
    height: 6,
    borderRadius: 3,
    overflow: "hidden",
    marginRight: 10,
  },

  progressFill: {
    width: "100%",
    height: "100%",
    borderRadius: 3,
  },

  progressText: {
    fontSize: 11,
    lineHeight: 15,
    fontWeight: "700",
  },

  title: {
    fontWeight: "900",
    lineHeight: 36,
    letterSpacing: -0.7,
  },

  subtitle: {
    marginTop: 5,
    fontSize: 14.5,
    lineHeight: 21,
    fontWeight: "500",
  },

  joinedSummary: {
    alignSelf: "flex-start",
    marginTop: 11,
    minHeight: 31,
    paddingHorizontal: 10,
    borderWidth: 1,
    borderRadius: 9,
    flexDirection: "row",
    alignItems: "center",
  },

  joinedSummaryText: {
    marginLeft: 6,
    fontSize: 12,
    fontWeight: "800",
  },

  roomScroll: {
    flex: 1,
  },

  roomContent: {
    paddingBottom: 18,
  },

  roomCard: {
    width: "100%",
    padding: 13,
    borderRadius: 18,
    borderWidth: 1,
    marginBottom: 12,
  },

  roomTopRow: {
    width: "100%",
    flexDirection: "row",
    alignItems: "center",
  },

  roomImageWrapper: {
    width: 82,
    height: 82,
    borderRadius: 17,
    borderWidth: 1,
    overflow: "hidden",
    alignItems: "center",
    justifyContent: "center",
  },

  roomImage: {
    width: "100%",
    height: "100%",
  },

  roomInfo: {
    flex: 1,
    minWidth: 0,
    marginLeft: 13,
  },

  roomName: {
    fontSize: 15.5,
    lineHeight: 21,
    fontWeight: "800",
  },

  roomDescription: {
    marginTop: 3,
    fontSize: 13,
    lineHeight: 19,
    fontWeight: "500",
  },

  roomMeta: {
    marginTop: 7,
    flexDirection: "row",
    alignItems: "center",
  },

  liveBadge: {
    height: 25,
    paddingHorizontal: 9,
    borderRadius: 7,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
  },

  liveDot: {
    width: 5,
    height: 5,
    borderRadius: 2.5,
    backgroundColor: "#FFFFFF",
    marginRight: 5,
  },

  liveText: {
    color: "#FFFFFF",
    fontSize: 10.5,
    lineHeight: 14,
    fontWeight: "900",
    letterSpacing: 0.2,
  },

  peopleCount: {
    marginLeft: 9,
    flexDirection: "row",
    alignItems: "center",
  },

  peopleText: {
    marginLeft: 4,
    fontSize: 12,
    lineHeight: 17,
    fontWeight: "500",
  },

  joinButton: {
    width: "100%",
    minHeight: 42,
    marginTop: 12,
    borderRadius: 12,
    borderWidth: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 7,
  },

  joinButtonText: {
    fontSize: 13,
    fontWeight: "800",
  },

  emptyState: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 30,
    paddingVertical: 55,
  },

  emptyIcon: {
    width: 56,
    height: 56,
    borderRadius: 18,
    alignItems: "center",
    justifyContent: "center",
  },

  emptyTitle: {
    marginTop: 15,
    fontSize: 17,
    lineHeight: 22,
    fontWeight: "800",
    textAlign: "center",
  },

  emptyDescription: {
    marginTop: 6,
    maxWidth: 320,
    fontSize: 12.5,
    lineHeight: 19,
    fontWeight: "500",
    textAlign: "center",
  },

  refreshButton: {
    marginTop: 18,
    height: 43,
    paddingHorizontal: 18,
    borderRadius: 22,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
  },

  refreshText: {
    marginLeft: 7,
    color: "#FFFFFF",
    fontSize: 13,
    fontWeight: "800",
  },

  bottomSection: {
    paddingTop: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
  },

  finishButton: {
    width: "100%",
    height: 61,
    borderRadius: 31,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
  },

  finishText: {
    color: "#FFFFFF",
    fontSize: 16,
    fontWeight: "800",
  },

  joinedHint: {
    marginTop: 7,
    fontSize: 11.5,
    lineHeight: 17,
    fontWeight: "500",
    textAlign: "center",
  },

  skipButton: {
    height: 34,
    marginTop: 2,
    alignItems: "center",
    justifyContent: "center",
  },

  skipText: {
    fontSize: 13,
    lineHeight: 18,
    fontWeight: "700",
  },

  loadingState: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 30,
  },

  loadingTitle: {
    marginTop: 14,
    fontSize: 17,
    lineHeight: 22,
    fontWeight: "800",
    textAlign: "center",
  },

  loadingDescription: {
    marginTop: 6,
    maxWidth: 310,
    fontSize: 12.5,
    lineHeight: 19,
    fontWeight: "500",
    textAlign: "center",
  },
});

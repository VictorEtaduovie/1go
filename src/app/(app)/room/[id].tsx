import React, { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useColorScheme,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { router, useLocalSearchParams } from "expo-router";

import { themes, type ThemeColors } from "@/theme/colors";
import { supabase } from "@/lib/supabase";

type Room = {
  id: string;
  name: string;
  description: string | null;
  current_participants: number;
  max_participants: number;
  status: string;
  start_time: string | null;
  expires_at: string | null;
  image_url: string | null;
  created_at: string | null;
};

type RawRecord = Record<string, unknown>;

function isRecord(value: unknown): value is RawRecord {
  return typeof value === "object" && value !== null;
}

function getString(record: RawRecord, key: string): string | null {
  const value = record[key];

  return typeof value === "string" ? value : null;
}

function getNumber(record: RawRecord, key: string): number {
  const value = record[key];

  if (typeof value === "number") {
    return value;
  }

  if (typeof value === "string") {
    const parsed = Number(value);

    return Number.isFinite(parsed) ? parsed : 0;
  }

  return 0;
}

function normalizeRoom(value: unknown): Room | null {
  if (!isRecord(value)) {
    return null;
  }

  const id = getString(value, "id");
  const name = getString(value, "name");

  if (!id || !name) {
    return null;
  }

  return {
    id,
    name,
    description: getString(value, "description"),
    current_participants: getNumber(value, "current_participants"),
    max_participants: getNumber(value, "max_participants"),
    status: getString(value, "status") ?? "active",
    start_time: getString(value, "start_time"),
    expires_at: getString(value, "expires_at"),
    image_url: getString(value, "image_url"),
    created_at: getString(value, "created_at"),
  };
}

export default function RoomDetailsScreen() {
  const colorScheme = useColorScheme();

  const colors: ThemeColors =
    colorScheme === "dark"
      ? themes.electricAzure.dark
      : themes.electricAzure.light;

  const { id } = useLocalSearchParams<{
    id: string;
  }>();

  const [room, setRoom] = useState<Room | null>(null);

  const [loading, setLoading] = useState(true);

  const [joining, setJoining] = useState(false);

  const [isMember, setIsMember] = useState(false);

  const openRoomChat = () => {
    if (!id) {
      return;
    }

    router.replace({
      pathname: "/(app)/room-chat/[id]",
      params: {
        id,
      },
    });
  };

  const loadRoom = useCallback(async () => {
    if (!id) {
      setLoading(false);
      return;
    }

    setLoading(true);

    try {
      const {
        data: { user: currentUser },
        error: authError,
      } = await supabase.auth.getUser();

      if (authError) {
        throw authError;
      }

      if (!currentUser) {
        throw new Error("No authenticated user.");
      }

      const { data: roomData, error: roomError } = await supabase
        .from("rooms")
        .select("*")
        .eq("id", id)
        .single();

      if (roomError) {
        throw roomError;
      }

      const normalizedRoom = normalizeRoom(roomData);

      if (!normalizedRoom) {
        throw new Error("The room data is invalid.");
      }

      setRoom(normalizedRoom);

      const { data: membership, error: membershipError } = await supabase
        .from("room_members")
        .select("id")
        .eq("room_id", id)
        .eq("user_id", currentUser.id)
        .maybeSingle();

      if (membershipError) {
        console.warn("[1Go] Membership check failed:", membershipError.message);

        setIsMember(false);
      } else {
        setIsMember(Boolean(membership));
      }
    } catch (error) {
      console.error("[1Go] Failed to load room:", error);

      Alert.alert(
        "Unable to open room",
        "This room could not be loaded right now.",
        [
          {
            text: "Back to Messages",
            onPress: () => router.replace("/(app)/(tabs)/messages"),
          },
        ],
      );
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    loadRoom();
  }, [loadRoom]);

  const handleJoinRoom = async () => {
    if (!id || !room || joining) {
      return;
    }

    if (room.current_participants >= room.max_participants) {
      Alert.alert("Room full", "This room has reached its participant limit.");
      return;
    }

    const {
      data: { user: currentUser },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !currentUser) {
      Alert.alert("Not signed in", "Please sign in before joining a room.");
      return;
    }

    setJoining(true);

    try {
      const { error } = await supabase.from("room_members").insert({
        room_id: id,
        user_id: currentUser.id,
      });

      if (error) {
        if (error.code === "23505") {
          setIsMember(true);

          setTimeout(openRoomChat, 250);

          return;
        }

        throw error;
      }

      setIsMember(true);

      setRoom((current) =>
        current
          ? {
              ...current,
              current_participants: current.current_participants + 1,
            }
          : current,
      );

      /*
       * Briefly show "Joined", then enter
       * the actual room.
       */
      setTimeout(openRoomChat, 350);
    } catch (error) {
      console.error("[1Go] Failed to join room:", error);

      Alert.alert("Could not join room", "Please try again.");
    } finally {
      setJoining(false);
    }
  };

  if (loading) {
    return (
      <SafeAreaView
        style={[
          styles.safeArea,
          {
            backgroundColor: colors.background,
          },
        ]}
      >
        <View style={styles.loadingContainer}>
          <ActivityIndicator size="large" color={colors.primary} />

          <Text
            style={[
              styles.loadingText,
              {
                color: colors.textSecondary,
              },
            ]}
          >
            Loading room...
          </Text>
        </View>
      </SafeAreaView>
    );
  }

  if (!room) {
    return (
      <SafeAreaView
        style={[
          styles.safeArea,
          {
            backgroundColor: colors.background,
          },
        ]}
      >
        <View style={styles.loadingContainer}>
          <Text
            style={[
              styles.emptyTitle,
              {
                color: colors.textPrimary,
              },
            ]}
          >
            Room not found
          </Text>

          <Pressable
            onPress={() => router.replace("/(app)/(tabs)/messages")}
            style={[
              styles.backButton,
              {
                backgroundColor: colors.primary,
              },
            ]}
          >
            <Text style={styles.backButtonText}>Back to Messages</Text>
          </Pressable>
        </View>
      </SafeAreaView>
    );
  }

  const isFull = room.current_participants >= room.max_participants;

  const statusLabel =
    room.status === "active"
      ? "Live now"
      : room.status === "scheduled"
        ? "Starting soon"
        : room.status;

  return (
    <SafeAreaView
      style={[
        styles.safeArea,
        {
          backgroundColor: colors.background,
        },
      ]}
    >
      <View style={styles.header}>
        <Pressable
          onPress={() => router.back()}
          hitSlop={10}
          style={styles.headerButton}
        >
          <Ionicons name="arrow-back" size={22} color={colors.textPrimary} />
        </Pressable>

        <Text
          numberOfLines={1}
          style={[
            styles.headerTitle,
            {
              color: colors.textPrimary,
            },
          ]}
        >
          Room
        </Text>

        <View style={styles.headerButton} />
      </View>

      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={styles.content}
      >
        <View
          style={[
            styles.hero,
            {
              backgroundColor: colors.surface,
            },
          ]}
        >
          {room.image_url ? (
            <Image
              source={{
                uri: room.image_url,
              }}
              style={styles.roomImage}
              resizeMode="cover"
            />
          ) : (
            <Image
              source={require("@/assets/images/icon.png")}
              style={styles.roomImage}
              resizeMode="cover"
            />
          )}

          <View style={styles.heroBody}>
            <View style={styles.statusRow}>
              <View
                style={[
                  styles.statusDot,
                  {
                    backgroundColor:
                      room.status === "active" ? colors.online : colors.warning,
                  },
                ]}
              />

              <Text
                style={[
                  styles.statusText,
                  {
                    color: colors.textSecondary,
                  },
                ]}
              >
                {statusLabel}
              </Text>
            </View>

            <Text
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
              style={[
                styles.roomDescription,
                {
                  color: colors.textSecondary,
                },
              ]}
            >
              {room.description || "No description for this room yet."}
            </Text>

            <View style={styles.statsRow}>
              <View style={styles.statItem}>
                <Ionicons
                  name="people-outline"
                  size={17}
                  color={colors.textSecondary}
                />

                <Text
                  style={[
                    styles.statText,
                    {
                      color: colors.textSecondary,
                    },
                  ]}
                >
                  {room.current_participants}/{room.max_participants} people
                </Text>
              </View>

              <View style={styles.statItem}>
                <Ionicons
                  name="chatbubble-ellipses-outline"
                  size={17}
                  color={colors.textSecondary}
                />

                <Text
                  style={[
                    styles.statText,
                    {
                      color: colors.textSecondary,
                    },
                  ]}
                >
                  Conversation room
                </Text>
              </View>
            </View>
          </View>
        </View>

        <View
          style={[
            styles.section,
            {
              backgroundColor: colors.surface,
            },
          ]}
        >
          <Text
            style={[
              styles.sectionTitle,
              {
                color: colors.textPrimary,
              },
            ]}
          >
            About this room
          </Text>

          <Text
            style={[
              styles.sectionText,
              {
                color: colors.textSecondary,
              },
            ]}
          >
            Join the conversation and interact with people currently
            participating in this room.
          </Text>
        </View>

        {isMember ? (
          <Pressable
            onPress={openRoomChat}
            style={[
              styles.primaryButton,
              {
                backgroundColor: colors.primary,
              },
            ]}
          >
            <Ionicons name="chatbubbles-outline" size={19} color="#FFFFFF" />

            <Text style={styles.primaryButtonText}>Open Room</Text>
          </Pressable>
        ) : (
          <Pressable
            disabled={joining || isFull}
            onPress={handleJoinRoom}
            style={[
              styles.primaryButton,
              {
                backgroundColor:
                  joining || isFull
                    ? colors.disabledBackground
                    : colors.primary,
              },
            ]}
          >
            {joining ? (
              <ActivityIndicator size="small" color="#FFFFFF" />
            ) : (
              <Ionicons
                name="enter-outline"
                size={19}
                color={isFull ? colors.textSecondary : "#FFFFFF"}
              />
            )}

            <Text
              style={[
                styles.primaryButtonText,
                {
                  color: joining || isFull ? colors.textSecondary : "#FFFFFF",
                },
              ]}
            >
              {joining ? "Joining..." : isFull ? "Room Full" : "Join Room"}
            </Text>
          </Pressable>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
  },

  header: {
    minHeight: 54,
    paddingHorizontal: 16,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },

  headerButton: {
    width: 38,
    height: 38,
    alignItems: "center",
    justifyContent: "center",
  },

  headerTitle: {
    flex: 1,
    marginHorizontal: 10,
    textAlign: "center",
    fontSize: 16,
    fontWeight: "700",
  },

  content: {
    padding: 16,
    paddingBottom: 28,
  },

  hero: {
    borderRadius: 18,
    overflow: "hidden",
    marginBottom: 14,
  },

  roomImage: {
    width: "100%",
    height: 220,
  },

  heroBody: {
    padding: 16,
  },

  statusRow: {
    flexDirection: "row",
    alignItems: "center",
    marginBottom: 8,
  },

  statusDot: {
    width: 8,
    height: 8,
    borderRadius: 999,
    marginRight: 7,
  },

  statusText: {
    fontSize: 12,
    fontWeight: "600",
  },

  roomName: {
    fontSize: 23,
    lineHeight: 29,
    fontWeight: "800",
    marginBottom: 8,
  },

  roomDescription: {
    fontSize: 14,
    lineHeight: 21,
  },

  statsRow: {
    marginTop: 16,
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 14,
  },

  statItem: {
    flexDirection: "row",
    alignItems: "center",
  },

  statText: {
    marginLeft: 6,
    fontSize: 12,
    fontWeight: "600",
  },

  section: {
    padding: 16,
    borderRadius: 18,
    marginBottom: 14,
  },

  sectionTitle: {
    fontSize: 15,
    fontWeight: "800",
    marginBottom: 8,
  },

  sectionText: {
    fontSize: 13,
    lineHeight: 20,
  },

  primaryButton: {
    minHeight: 52,
    borderRadius: 15,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
  },

  primaryButtonText: {
    fontSize: 15,
    fontWeight: "800",
    color: "#FFFFFF",
  },

  loadingContainer: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: 24,
  },

  loadingText: {
    marginTop: 12,
    fontSize: 13,
  },

  emptyTitle: {
    fontSize: 18,
    fontWeight: "800",
    marginBottom: 18,
  },

  backButton: {
    paddingHorizontal: 20,
    paddingVertical: 12,
    borderRadius: 12,
  },

  backButtonText: {
    color: "#FFFFFF",
    fontSize: 14,
    fontWeight: "700",
  },
});

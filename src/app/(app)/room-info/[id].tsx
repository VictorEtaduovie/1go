import React, { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useColorScheme,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { router, useLocalSearchParams } from "expo-router";
import { Ionicons } from "@expo/vector-icons";

import { themes, type ThemeColors } from "@/theme/colors";
import { supabase } from "@/lib/supabase";

type RawRecord = Record<string, unknown>;

type Room = {
  name: string;
  category: string | null;
  description: string | null;
  imageUrl: string | null;
  status: string;
  participants: number;
  maxParticipants: number;
};

function isRecord(value: unknown): value is RawRecord {
  return typeof value === "object" && value !== null;
}

function getString(record: RawRecord, keys: string[]): string | null {
  for (const key of keys) {
    const value = record[key];

    if (typeof value === "string" && value.trim()) {
      return value;
    }
  }

  return null;
}

function getNumber(record: RawRecord, keys: string[]): number {
  for (const key of keys) {
    const value = record[key];

    if (typeof value === "number") {
      return value;
    }

    if (typeof value === "string") {
      const parsed = Number(value);

      if (Number.isFinite(parsed)) {
        return parsed;
      }
    }
  }

  return 0;
}

export default function RoomInfoScreen() {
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

  const handleBack = useCallback(() => {
    if (router.canGoBack()) {
      router.back();
      return;
    }

    if (id) {
      router.replace({
        pathname: "/(app)/room-chat/[id]",
        params: { id },
      });
    }
  }, [id]);

  useEffect(() => {
    const load = async () => {
      if (!id) {
        setLoading(false);
        return;
      }

      try {
        const { data, error } = await supabase
          .from("rooms")
          .select("*")
          .eq("id", id)
          .single();

        if (error) {
          throw error;
        }

        if (!isRecord(data)) {
          return;
        }

        setRoom({
          name: getString(data, ["name"]) ?? "Room",

          category: getString(data, ["category", "category_name"]),

          description: getString(data, ["description"]),

          imageUrl: getString(data, [
            "image_url",
            "cover_image_url",
            "photo_url",
          ]),

          status: getString(data, ["status"]) ?? "active",

          participants: getNumber(data, [
            "current_participants",
            "participant_count",
            "participants",
          ]),

          maxParticipants: getNumber(data, [
            "max_participants",
            "participant_limit",
            "max_members",
          ]),
        });
      } catch (error) {
        console.error("[1Go] Failed to load room info:", error);
      } finally {
        setLoading(false);
      }
    };

    load();
  }, [id]);

  return (
    <SafeAreaView
      style={[
        styles.safeArea,
        {
          backgroundColor: colors.background,
        },
      ]}
    >
      <View
        style={[
          styles.header,
          {
            backgroundColor: colors.surface,
            borderBottomColor: colors.divider,
          },
        ]}
      >
        <Pressable onPress={handleBack} style={styles.backButton}>
          <Ionicons name="arrow-back" size={23} color={colors.textPrimary} />
        </Pressable>

        <Text
          style={[
            styles.headerTitle,
            {
              color: colors.textPrimary,
            },
          ]}
        >
          Room info
        </Text>
      </View>

      {loading ? (
        <View style={styles.loading}>
          <ActivityIndicator color={colors.primary} />
        </View>
      ) : !room ? (
        <View style={styles.loading}>
          <Text
            style={{
              color: colors.textSecondary,
            }}
          >
            Room information is unavailable.
          </Text>
        </View>
      ) : (
        <ScrollView
          showsVerticalScrollIndicator={false}
          contentContainerStyle={styles.content}
        >
          {room.imageUrl ? (
            <Image
              source={{
                uri: room.imageUrl,
              }}
              style={styles.roomImage}
            />
          ) : (
            <View
              style={[
                styles.roomImage,
                styles.roomImageFallback,
                {
                  backgroundColor: colors.disabledBackground,
                },
              ]}
            >
              <Ionicons
                name="chatbubbles-outline"
                size={48}
                color={colors.primary}
              />
            </View>
          )}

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

          {room.category && (
            <Text
              style={[
                styles.category,
                {
                  color: colors.primary,
                },
              ]}
            >
              {room.category}
            </Text>
          )}

          <View
            style={[
              styles.statusPill,
              {
                backgroundColor:
                  room.status === "active"
                    ? colors.online
                    : colors.disabledBackground,
              },
            ]}
          >
            <View
              style={[
                styles.statusDot,
                {
                  backgroundColor:
                    room.status === "active" ? "#FFFFFF" : colors.textSecondary,
                },
              ]}
            />

            <Text
              style={[
                styles.statusText,
                {
                  color:
                    room.status === "active" ? "#FFFFFF" : colors.textSecondary,
                },
              ]}
            >
              {room.status === "active" ? "LIVE" : room.status.toUpperCase()}
            </Text>
          </View>

          <View
            style={[
              styles.infoCard,
              {
                backgroundColor: colors.surface,
                borderColor: colors.divider,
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
                styles.description,
                {
                  color: colors.textSecondary,
                },
              ]}
            >
              {room.description || "No room description has been added yet."}
            </Text>
          </View>

          <View
            style={[
              styles.statsCard,
              {
                backgroundColor: colors.surface,
                borderColor: colors.divider,
              },
            ]}
          >
            <View style={styles.stat}>
              <Text
                style={[
                  styles.statValue,
                  {
                    color: colors.textPrimary,
                  },
                ]}
              >
                {room.participants}
              </Text>

              <Text
                style={[
                  styles.statLabel,
                  {
                    color: colors.textSecondary,
                  },
                ]}
              >
                People here
              </Text>
            </View>

            <View
              style={[
                styles.statDivider,
                {
                  backgroundColor: colors.divider,
                },
              ]}
            />

            <View style={styles.stat}>
              <Text
                style={[
                  styles.statValue,
                  {
                    color: colors.textPrimary,
                  },
                ]}
              >
                {room.maxParticipants || "—"}
              </Text>

              <Text
                style={[
                  styles.statLabel,
                  {
                    color: colors.textSecondary,
                  },
                ]}
              >
                Room limit
              </Text>
            </View>
          </View>
        </ScrollView>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
  },

  header: {
    minHeight: 72,
    paddingHorizontal: 10,
    flexDirection: "row",
    alignItems: "center",
    borderBottomWidth: 1,
  },

  backButton: {
    width: 42,
    height: 42,
    alignItems: "center",
    justifyContent: "center",
  },

  headerTitle: {
    fontSize: 18,
    fontWeight: "800",
  },

  loading: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
  },

  content: {
    padding: 18,
    paddingBottom: 32,
    alignItems: "center",
  },

  roomImage: {
    width: 112,
    height: 112,
    borderRadius: 24,
    marginTop: 10,
  },

  roomImageFallback: {
    alignItems: "center",
    justifyContent: "center",
  },

  roomName: {
    marginTop: 17,
    fontSize: 23,
    fontWeight: "800",
    textAlign: "center",
  },

  category: {
    marginTop: 6,
    fontSize: 11,
    fontWeight: "800",
    textTransform: "uppercase",
  },

  statusPill: {
    marginTop: 12,
    minHeight: 24,
    borderRadius: 12,
    paddingHorizontal: 10,
    flexDirection: "row",
    alignItems: "center",
  },

  statusDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    marginRight: 5,
  },

  statusText: {
    fontSize: 9,
    fontWeight: "800",
  },

  infoCard: {
    width: "100%",
    borderWidth: 1,
    borderRadius: 17,
    padding: 16,
    marginTop: 22,
  },

  sectionTitle: {
    fontSize: 15,
    fontWeight: "800",
  },

  description: {
    marginTop: 8,
    fontSize: 13,
    lineHeight: 20,
  },

  statsCard: {
    width: "100%",
    minHeight: 88,
    borderWidth: 1,
    borderRadius: 17,
    marginTop: 10,
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 14,
  },

  stat: {
    flex: 1,
    alignItems: "center",
  },

  statValue: {
    fontSize: 20,
    fontWeight: "800",
  },

  statLabel: {
    fontSize: 10,
    marginTop: 3,
  },

  statDivider: {
    width: 1,
    height: 42,
  },
});

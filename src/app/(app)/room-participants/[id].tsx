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

type Participant = {
  id: string;
  name: string;
  username: string | null;
  avatarUrl: string | null;
  role: string;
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

function getDisplayName(row: RawRecord): string {
  return (
    (getString(row, ["display_name", "name", "username"]) ??
      [getString(row, ["first_name"]), getString(row, ["last_name"])]
        .filter(Boolean)
        .join(" ")
        .trim()) ||
    "1Go User"
  );
}

function getAvatarUrl(row: RawRecord): string | null {
  return getString(row, [
    "avatar_url",
    "photo_url",
    "profile_photo",
    "profile_image",
    "image_url",
    "avatar",
  ]);
}

export default function RoomParticipantsScreen() {
  const colorScheme = useColorScheme();

  const colors: ThemeColors =
    colorScheme === "dark"
      ? themes.electricAzure.dark
      : themes.electricAzure.light;

  const { id } = useLocalSearchParams<{
    id: string;
  }>();

  const [roomName, setRoomName] = useState("Participants");

  const [participants, setParticipants] = useState<Participant[]>([]);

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
        const { data: room, error: roomError } = await supabase
          .from("rooms")
          .select("name")
          .eq("id", id)
          .single();

        if (roomError) {
          throw roomError;
        }

        if (isRecord(room)) {
          setRoomName(getString(room, ["name"]) ?? "Participants");
        }

        const { data: members, error: membersError } = await supabase
          .from("room_members")
          .select("*")
          .eq("room_id", id);

        if (membersError) {
          throw membersError;
        }

        const rows = (members ?? []).filter(isRecord);

        const ids = rows
          .map((row) => getString(row, ["user_id"]))
          .filter((value): value is string => Boolean(value));

        const profiles = new Map<string, RawRecord>();

        if (ids.length) {
          const { data: profileRows, error: profileError } = await supabase
            .from("profiles")
            .select("*")
            .in("id", ids);

          if (profileError) {
            throw profileError;
          }

          for (const row of profileRows ?? []) {
            if (!isRecord(row)) {
              continue;
            }

            const profileId = getString(row, ["id"]);

            if (profileId) {
              profiles.set(profileId, row);
            }
          }
        }

        setParticipants(
          rows
            .map((member) => {
              const userId = getString(member, ["user_id"]);

              if (!userId) {
                return null;
              }

              const profile = profiles.get(userId) ?? {};

              return {
                id: userId,
                name: getDisplayName(profile),
                username: getString(profile, ["username"]),
                avatarUrl: getAvatarUrl(profile),
                role: getString(member, ["role", "member_role"]) ?? "Member",
              };
            })
            .filter((value): value is Participant => Boolean(value)),
        );
      } catch (error) {
        console.error("[1Go] Failed to load participants:", error);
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

        <View style={styles.headerTitleWrap}>
          <Text
            style={[
              styles.title,
              {
                color: colors.textPrimary,
              },
            ]}
          >
            Participants
          </Text>

          <Text
            style={[
              styles.subtitle,
              {
                color: colors.textSecondary,
              },
            ]}
            numberOfLines={1}
          >
            {roomName}
          </Text>
        </View>
      </View>

      {loading ? (
        <View style={styles.loading}>
          <ActivityIndicator color={colors.primary} />
        </View>
      ) : (
        <ScrollView
          showsVerticalScrollIndicator={false}
          contentContainerStyle={styles.content}
        >
          <Text
            style={[
              styles.count,
              {
                color: colors.textSecondary,
              },
            ]}
          >
            {participants.length}{" "}
            {participants.length === 1 ? "person" : "people"} in this room
          </Text>

          {participants.map((participant) => (
            <View
              key={participant.id}
              style={[
                styles.row,
                {
                  backgroundColor: colors.surface,
                  borderColor: colors.divider,
                },
              ]}
            >
              {participant.avatarUrl ? (
                <Image
                  source={{
                    uri: participant.avatarUrl,
                  }}
                  style={styles.avatar}
                />
              ) : (
                <Image
                  source={require("@/assets/images/icon.png")}
                  style={styles.avatar}
                />
              )}

              <View style={styles.identity}>
                <Text
                  style={[
                    styles.name,
                    {
                      color: colors.textPrimary,
                    },
                  ]}
                >
                  {participant.name}
                </Text>

                {participant.username && (
                  <Text
                    style={[
                      styles.username,
                      {
                        color: colors.textSecondary,
                      },
                    ]}
                  >
                    @{participant.username}
                  </Text>
                )}
              </View>

              <View
                style={[
                  styles.rolePill,
                  {
                    backgroundColor: colors.disabledBackground,
                  },
                ]}
              >
                <Text
                  style={[
                    styles.roleText,
                    {
                      color: colors.textSecondary,
                    },
                  ]}
                >
                  {participant.role}
                </Text>
              </View>
            </View>
          ))}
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

  headerTitleWrap: {
    flex: 1,
    marginLeft: 4,
  },

  title: {
    fontSize: 18,
    fontWeight: "800",
  },

  subtitle: {
    fontSize: 11,
    marginTop: 2,
  },

  loading: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
  },

  content: {
    padding: 16,
    paddingBottom: 28,
  },

  count: {
    fontSize: 12,
    marginBottom: 12,
  },

  row: {
    minHeight: 66,
    borderRadius: 15,
    borderWidth: 1,
    paddingHorizontal: 12,
    marginBottom: 9,
    flexDirection: "row",
    alignItems: "center",
  },

  avatar: {
    width: 42,
    height: 42,
    borderRadius: 21,
  },

  identity: {
    flex: 1,
    marginLeft: 11,
  },

  name: {
    fontSize: 14,
    fontWeight: "700",
  },

  username: {
    fontSize: 11,
    marginTop: 3,
  },

  rolePill: {
    borderRadius: 10,
    paddingHorizontal: 8,
    paddingVertical: 5,
  },

  roleText: {
    fontSize: 9,
    fontWeight: "700",
    textTransform: "uppercase",
  },
});

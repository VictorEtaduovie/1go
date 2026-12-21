import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Image,
  Modal,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  TextInput,
  useColorScheme,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import {
  SafeAreaView,
  useSafeAreaInsets,
} from "react-native-safe-area-context";
import { useLocalSearchParams, useRouter } from "expo-router";

import { supabase } from "@/lib/supabase";
import { themes, type ThemeColors } from "@/theme/colors";

type DatabaseRow = Record<string, any>;

type Participant = {
  id: string;
  name: string;
  username: string | null;
  avatarUrl: string | null;
  avatarSource: string | null;
  isAdmin: boolean;
  isCreator: boolean;
};

const PROFILE_MEDIA_BUCKET = "profile-media";
const PROFILE_MEDIA_SIGNED_SECONDS = 60 * 60;
const FALLBACK_AVATAR = require("@/assets/images/icon.png");

function pickString(
  value: DatabaseRow | null | undefined,
  keys: string[],
  fallback = "",
): string {
  if (!value) return fallback;

  for (const key of keys) {
    const candidate = value[key];
    if (typeof candidate === "string" && candidate.trim()) {
      return candidate.trim();
    }
  }

  return fallback;
}

function getDisplayName(profile: DatabaseRow | undefined): string {
  const displayName = pickString(
    profile,
    ["display_name", "name", "full_name"],
    "",
  );
  if (displayName) return displayName;

  const firstName = pickString(profile, ["first_name"], "");
  const lastName = pickString(profile, ["last_name"], "");
  const combinedName = `${firstName} ${lastName}`.trim();
  return combinedName || getUsername(profile) || "User";
}

function getUsername(profile: DatabaseRow | undefined): string | null {
  const username = pickString(profile, ["username", "user_name", "handle"], "");
  return username ? username.replace(/^@+/, "") : null;
}

function getProfileAvatar(profile: DatabaseRow | undefined): string | null {
  const value = pickString(
    profile,
    [
      "profile_photo_url",
      "avatar_url",
      "photo_url",
      "profile_photo",
      "profile_image",
      "image_url",
      "avatar",
    ],
    "",
  );

  return value || null;
}

function getRoomTitle(room: DatabaseRow | null | undefined): string {
  return pickString(
    room,
    ["name", "title", "room_name", "display_name"],
    "Room",
  );
}

function isCurrentMember(row: DatabaseRow): boolean {
  const status = String(row?.status ?? "")
    .trim()
    .toLowerCase();
  // Older rows or schemas without a status value remain visible. In schemas
  // with membership statuses, only people who are still in the room are shown.
  return !status || status === "active" || status === "muted";
}

async function resolveProfileImage(
  rawValue: string | null,
): Promise<string | null> {
  if (!rawValue?.trim()) return null;

  const raw = rawValue.trim();
  const storagePathMatch = raw.match(
    /\/storage\/v1\/object\/(?:public|sign|authenticated)\/profile-media\/([^?]+)/i,
  );

  // Remote profile images outside this Supabase bucket can be used as-is.
  if (/^https?:\/\//i.test(raw) && !storagePathMatch) {
    return raw;
  }

  let objectPath = storagePathMatch?.[1] || raw;
  try {
    objectPath = decodeURIComponent(objectPath);
  } catch {
    // Leave the object key untouched if it is not URI-encoded.
  }

  if (objectPath.startsWith(`${PROFILE_MEDIA_BUCKET}/`)) {
    objectPath = objectPath.slice(PROFILE_MEDIA_BUCKET.length + 1);
  }

  if (!objectPath) return null;

  const { data, error } = await supabase.storage
    .from(PROFILE_MEDIA_BUCKET)
    .createSignedUrl(objectPath, PROFILE_MEDIA_SIGNED_SECONDS);

  if (error || !data?.signedUrl) {
    console.warn(
      "Unable to load participant profile image:",
      error?.message || objectPath,
    );
    return null;
  }

  void Image.prefetch(data.signedUrl).catch(() => undefined);
  return data.signedUrl;
}

export default function RoomParticipantsScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ id?: string | string[] }>();
  const insets = useSafeAreaInsets();
  const colorScheme = useColorScheme();
  const colors: ThemeColors =
    colorScheme === "dark"
      ? themes.electricAzure.dark
      : themes.electricAzure.light;

  const roomId = Array.isArray(params.id)
    ? params.id[0] || ""
    : params.id || "";

  const [roomName, setRoomName] = useState("Room");
  const [currentUserId, setCurrentUserId] = useState<string | null>(null);
  const [roomCreatorId, setRoomCreatorId] = useState<string | null>(null);
  const [removingParticipantId, setRemovingParticipantId] = useState<
    string | null
  >(null);
  const [selectedParticipantForActions, setSelectedParticipantForActions] =
    useState<Participant | null>(null);
  const [participantActionStep, setParticipantActionStep] = useState<
    "menu" | "removeConfirm" | "banConfirm"
  >("menu");
  const [isRoomAdmin, setIsRoomAdmin] = useState(false);
  const [participants, setParticipants] = useState<Participant[]>([]);
  const [searchQuery, setSearchQuery] = useState("");
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const [accessDenied, setAccessDenied] = useState(false);
  const [brokenAvatarIds, setBrokenAvatarIds] = useState<Set<string>>(
    () => new Set(),
  );
  const mountedRef = useRef(true);
  const fetchInProgressRef = useRef(false);

  const isRoomOwner = Boolean(
    currentUserId && roomCreatorId && currentUserId === roomCreatorId,
  );

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const loadParticipants = useCallback(
    async (silent = false) => {
      if (!roomId) {
        setErrorMessage("This room could not be identified.");
        setLoading(false);
        setRefreshing(false);
        return;
      }

      if (fetchInProgressRef.current) return;
      fetchInProgressRef.current = true;
      if (silent) setRefreshing(true);
      else setLoading(true);
      setErrorMessage("");

      try {
        // Verify the signed-in account and room first. Do not query the full
        // participant list until membership (or room ownership) is confirmed.
        const authResult = await supabase.auth.getUser();
        if (authResult.error) throw authResult.error;
        const nextCurrentUserId = authResult.data.user?.id ?? null;

        const roomResult = await supabase
          .from("rooms")
          .select("*")
          .eq("id", roomId)
          .maybeSingle();
        if (roomResult.error) throw roomResult.error;
        if (!roomResult.data) throw new Error("This room could not be found.");

        const room = roomResult.data as DatabaseRow;
        const nextRoomName = getRoomTitle(room);
        const nextCreatorId = room?.creator_id ? String(room.creator_id) : null;
        const isCreator = Boolean(
          nextCurrentUserId && nextCreatorId === nextCurrentUserId,
        );

        let currentMembership: DatabaseRow | null = null;
        if (nextCurrentUserId) {
          const membershipResult = await supabase
            .from("room_members")
            .select("user_id,role,status")
            .eq("room_id", roomId)
            .eq("user_id", nextCurrentUserId)
            .or("status.is.null,status.in.(active,muted)")
            .is("left_at", null)
            .maybeSingle();
          if (membershipResult.error) throw membershipResult.error;
          currentMembership = (membershipResult.data ||
            null) as DatabaseRow | null;
        }

        const hasParticipantAccess =
          isCreator ||
          Boolean(currentMembership && isCurrentMember(currentMembership));

        setCurrentUserId(nextCurrentUserId);
        setRoomCreatorId(nextCreatorId);
        setRoomName(nextRoomName);

        if (!hasParticipantAccess) {
          // Clear any previously rendered rows before showing the restricted state.
          setParticipants([]);
          setSearchQuery("");
          setIsRoomAdmin(false);
          setAccessDenied(true);
          setErrorMessage("Join this room to view its participants.");
          setLoading(false);
          setRefreshing(false);
          return;
        }

        setAccessDenied(false);
        setErrorMessage("");
        setIsRoomAdmin(
          isCreator ||
            ["admin", "moderator", "owner"].includes(
              String(currentMembership?.role || ""),
            ),
        );

        // This query runs only after the current user has passed the membership gate.
        const membersResult = await supabase
          .from("room_members")
          .select("*")
          .eq("room_id", roomId);
        if (membersResult.error) throw membersResult.error;

        const memberRows = ((membersResult.data || []) as DatabaseRow[]).filter(
          isCurrentMember,
        );
        const userIds = [
          ...new Set(
            memberRows.map((row) => String(row.user_id || "")).filter(Boolean),
          ),
        ];

        let profiles: DatabaseRow[] = [];
        if (userIds.length) {
          const profilesResult = await supabase
            .from("profiles")
            .select("*")
            .in("id", userIds);

          if (profilesResult.error) {
            console.warn(
              "Unable to load participant profiles:",
              profilesResult.error.message,
            );
          } else {
            profiles = (profilesResult.data || []) as DatabaseRow[];
          }
        }

        const profilesById: Record<string, DatabaseRow> = {};
        for (const profile of profiles) {
          if (profile?.id) profilesById[String(profile.id)] = profile;
        }

        const nextParticipants: Participant[] = memberRows
          .map((row): Participant | null => {
            const id = String(row.user_id || "");
            if (!id) return null;
            const profile = profilesById[id];
            return {
              id,
              name: getDisplayName(profile),
              username: getUsername(profile),
              avatarUrl: null,
              avatarSource: getProfileAvatar(profile),
              isAdmin: Boolean(
                (nextCreatorId && id === nextCreatorId) ||
                ["admin", "moderator", "owner"].includes(
                  String(row.role || ""),
                ),
              ),
              isCreator: Boolean(nextCreatorId && id === nextCreatorId),
            };
          })
          .filter(
            (participant): participant is Participant => participant !== null,
          )
          .sort((a, b) => {
            if (a.isAdmin !== b.isAdmin) return a.isAdmin ? -1 : 1;
            return a.name.localeCompare(b.name, undefined, {
              sensitivity: "base",
            });
          });

        if (!mountedRef.current) return;
        setRoomName(nextRoomName);
        setParticipants(nextParticipants);
        setBrokenAvatarIds(new Set());
        setLoading(false);
        setRefreshing(false);

        // Let the participant list render first. Private Supabase Storage paths
        // are resolved in parallel afterward so image signing doesn't block UI.
        void Promise.all(
          nextParticipants.map(async (participant) => ({
            id: participant.id,
            url: await resolveProfileImage(participant.avatarSource),
          })),
        ).then((resolvedImages) => {
          if (!mountedRef.current) return;
          const urlsById = new Map(
            resolvedImages.map((entry) => [entry.id, entry.url]),
          );
          setParticipants((current) =>
            current.map((participant) => ({
              ...participant,
              avatarUrl: urlsById.get(participant.id) || participant.avatarUrl,
            })),
          );
        });
      } catch (error) {
        console.warn("Unable to load room participants:", error);
        if (mountedRef.current) {
          // Never leave a previously loaded participant list visible after an
          // access check or refresh fails.
          setParticipants([]);
          setErrorMessage(
            "We couldn’t load the participants. Please try again.",
          );
          setAccessDenied(false);
          setLoading(false);
          setRefreshing(false);
        }
      } finally {
        fetchInProgressRef.current = false;
      }
    },
    [roomId],
  );

  useEffect(() => {
    void loadParticipants(false);

    if (!roomId) return undefined;
    const channel = supabase
      .channel(`room-participants:${roomId}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "room_members",
          filter: `room_id=eq.${roomId}`,
        },
        () => {
          void loadParticipants(true);
        },
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [loadParticipants, roomId]);

  const filteredParticipants = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    if (!query) return participants;

    return participants.filter((participant) => {
      const name = participant.name.toLowerCase();
      const username = (participant.username || "").toLowerCase();
      return name.includes(query) || username.includes(query);
    });
  }, [participants, searchQuery]);

  const openProfile = useCallback(
    (profileId: string) => {
      router.push({
        pathname: "/(app)/profile/[id]",
        params: { id: profileId },
      } as any);
    },
    [router],
  );

  const markAvatarBroken = useCallback((profileId: string) => {
    setBrokenAvatarIds((previous) => {
      if (previous.has(profileId)) return previous;
      const next = new Set(previous);
      next.add(profileId);
      return next;
    });
  }, []);

  const openParticipantActions = useCallback(
    (participant: Participant) => {
      if (
        !roomId ||
        !currentUserId ||
        participant.id === currentUserId ||
        removingParticipantId
      ) {
        return;
      }

      setSelectedParticipantForActions(participant);
      setParticipantActionStep("menu");
    },
    [currentUserId, removingParticipantId, roomId],
  );

  const closeParticipantActions = useCallback(() => {
    if (removingParticipantId) return;
    setSelectedParticipantForActions(null);
    setParticipantActionStep("menu");
  }, [removingParticipantId]);

  const reportParticipant = useCallback(
    async (participant: Participant, reason: string) => {
      if (!roomId || !currentUserId || participant.id === currentUserId) return;
      try {
        const { error } = await (supabase as any).rpc("report_room_content", {
          p_room_id: roomId,
          p_message_id: null,
          p_reported_user_id: participant.id,
          p_reason: reason,
          p_details: null,
        });
        if (error) throw error;
        Alert.alert("Report submitted", "Room admins can review this report.");
      } catch (error) {
        Alert.alert(
          "Could not submit report",
          error instanceof Error ? error.message : "Please try again.",
        );
      }
    },
    [currentUserId, roomId],
  );

  const executeParticipantAction = useCallback(
    async (action: "remove" | "ban" | "promote" | "demote") => {
      const participant = selectedParticipantForActions;
      const isRoleAction = action === "promote" || action === "demote";
      if (
        !roomId ||
        !currentUserId ||
        !isRoomAdmin ||
        !participant ||
        participant.isCreator ||
        participant.id === currentUserId ||
        removingParticipantId
      )
        return;
      // Ordinary room admins can manage regular members and promote members.
      // Only the room creator/current owner can demote or remove another admin.
      if (action === "demote" && !isRoomOwner) return;
      if (
        !isRoleAction &&
        (!isRoomAdmin || (participant.isAdmin && !isRoomOwner))
      )
        return;

      setRemovingParticipantId(participant.id);
      try {
        if (isRoleAction) {
          const { error } = await (supabase as any).rpc(
            "set_room_member_role",
            {
              p_room_id: roomId,
              p_user_id: participant.id,
              p_role: action === "promote" ? "admin" : "member",
            },
          );
          if (error) throw error;
          setParticipants((current) =>
            current.map((item) =>
              item.id === participant.id
                ? { ...item, isAdmin: action === "promote" }
                : item,
            ),
          );
        } else {
          const rpcName =
            action === "ban"
              ? "ban_room_participant"
              : "remove_room_participant";
          const rpcArgs: Record<string, string> = {
            p_room_id: roomId,
            p_user_id: participant.id,
          };
          if (action === "ban")
            rpcArgs.p_reason = "Removed and banned by room admin";
          const { error } = await (supabase as any).rpc(rpcName, rpcArgs);
          if (error) throw error;
          setParticipants((current) =>
            current.filter((item) => item.id !== participant.id),
          );
        }
        setSelectedParticipantForActions(null);
        setParticipantActionStep("menu");
      } catch (error) {
        const actionLabel =
          action === "ban"
            ? "remove and ban participant"
            : action === "remove"
              ? "remove participant"
              : action === "promote"
                ? "promote participant"
                : "remove admin privileges";
        Alert.alert(
          `Could not ${actionLabel}`,
          error instanceof Error ? error.message : "Please try again.",
        );
      } finally {
        setRemovingParticipantId(null);
      }
    },
    [
      currentUserId,
      isRoomAdmin,
      isRoomOwner,
      removingParticipantId,
      roomId,
      selectedParticipantForActions,
    ],
  );

  const renderParticipant = useCallback(
    ({ item }: { item: Participant }) => {
      const avatarUri = brokenAvatarIds.has(item.id) ? null : item.avatarUrl;
      const isManaging = removingParticipantId === item.id;

      return (
        <View style={styles.participantRow}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Open ${item.name}'s profile${item.isAdmin ? ", room admin" : ""}`}
            onPress={() => openProfile(item.id)}
            style={({ pressed }) => [
              styles.participantProfile,
              { backgroundColor: pressed ? colors.surface : "transparent" },
            ]}
          >
            <Image
              source={avatarUri ? { uri: avatarUri } : FALLBACK_AVATAR}
              onError={avatarUri ? () => markAvatarBroken(item.id) : undefined}
              style={[styles.avatar, { backgroundColor: colors.surface }]}
              resizeMode="cover"
            />

            <View style={styles.participantDetails}>
              <View style={styles.nameAndBadge}>
                <Text
                  style={[
                    styles.participantName,
                    { color: colors.textPrimary },
                  ]}
                  numberOfLines={1}
                >
                  {item.name}
                </Text>
                {item.isAdmin ? (
                  <View
                    style={[
                      styles.adminBadge,
                      { backgroundColor: colors.primary },
                    ]}
                  >
                    <Ionicons
                      name="shield-checkmark"
                      size={11}
                      color="#FFFFFF"
                    />
                    <Text style={styles.adminBadgeText}>
                      {item.isCreator ? "Creator" : "Admin"}
                    </Text>
                  </View>
                ) : null}
              </View>
              <Text
                style={[styles.username, { color: colors.textSecondary }]}
                numberOfLines={1}
              >
                {item.isCreator
                  ? "Room creator · primary admin"
                  : item.username
                    ? `@${item.username}`
                    : item.isAdmin
                      ? "Room admin"
                      : "Participant"}
              </Text>
            </View>
            {!isRoomOwner ? (
              <Ionicons
                name="chevron-forward"
                size={18}
                color={colors.textSecondary}
              />
            ) : null}
          </Pressable>

          {item.id !== currentUserId ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Manage ${item.name} in room`}
              disabled={Boolean(removingParticipantId)}
              onPress={() => openParticipantActions(item)}
              hitSlop={8}
              style={({ pressed }) => [
                styles.manageParticipantButton,
                {
                  backgroundColor: pressed
                    ? colors.disabledBackground
                    : "transparent",
                  opacity: removingParticipantId && !isManaging ? 0.45 : 1,
                },
              ]}
            >
              {isManaging ? (
                <ActivityIndicator size="small" color={colors.primary} />
              ) : (
                <Ionicons
                  name="ellipsis-horizontal"
                  size={20}
                  color={colors.textSecondary}
                />
              )}
            </Pressable>
          ) : null}
        </View>
      );
    },
    [
      brokenAvatarIds,
      colors,
      currentUserId,
      isRoomAdmin,
      isRoomOwner,
      markAvatarBroken,
      openProfile,
      openParticipantActions,
      removingParticipantId,
      reportParticipant,
    ],
  );

  const renderEmptyState = () => {
    if (loading) {
      return (
        <View style={styles.centerState}>
          <ActivityIndicator size="large" color={colors.primary} />
          <Text style={[styles.stateTitle, { color: colors.textPrimary }]}>
            Loading participants
          </Text>
          <Text style={[styles.stateCaption, { color: colors.textSecondary }]}>
            This should only take a moment.
          </Text>
        </View>
      );
    }

    if (errorMessage) {
      return (
        <View style={styles.centerState}>
          <View
            style={[styles.stateIconWrap, { backgroundColor: colors.surface }]}
          >
            <Ionicons
              name="cloud-offline-outline"
              size={26}
              color={colors.textSecondary}
            />
          </View>
          <Text style={[styles.stateTitle, { color: colors.textPrimary }]}>
            {accessDenied
              ? "Participants are for room members"
              : "Couldn’t load participants"}
          </Text>
          <Text style={[styles.stateCaption, { color: colors.textSecondary }]}>
            {errorMessage}
          </Text>
          <Pressable
            accessibilityRole="button"
            onPress={() =>
              accessDenied ? router.back() : void loadParticipants(false)
            }
            style={({ pressed }) => [
              styles.retryButton,
              { backgroundColor: colors.primary, opacity: pressed ? 0.86 : 1 },
            ]}
          >
            <Text style={styles.retryButtonText}>
              {accessDenied ? "Back to room" : "Try again"}
            </Text>
          </Pressable>
        </View>
      );
    }

    if (searchQuery.trim()) {
      return (
        <View style={styles.centerState}>
          <View
            style={[styles.stateIconWrap, { backgroundColor: colors.surface }]}
          >
            <Ionicons
              name="search-outline"
              size={25}
              color={colors.textSecondary}
            />
          </View>
          <Text style={[styles.stateTitle, { color: colors.textPrimary }]}>
            No results found
          </Text>
          <Text style={[styles.stateCaption, { color: colors.textSecondary }]}>
            Try a different name or username.
          </Text>
        </View>
      );
    }

    return (
      <View style={styles.centerState}>
        <View
          style={[styles.stateIconWrap, { backgroundColor: colors.surface }]}
        >
          <Ionicons
            name="people-outline"
            size={26}
            color={colors.textSecondary}
          />
        </View>
        <Text style={[styles.stateTitle, { color: colors.textPrimary }]}>
          No participants yet
        </Text>
        <Text style={[styles.stateCaption, { color: colors.textSecondary }]}>
          Participants will appear here when they join this room.
        </Text>
      </View>
    );
  };

  return (
    <SafeAreaView
      style={[styles.safeArea, { backgroundColor: colors.background }]}
      edges={["top", "left", "right"]}
    >
      <View style={styles.header}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Go back to room"
          onPress={() => router.back()}
          hitSlop={10}
          style={({ pressed }) => [
            styles.headerButton,
            {
              backgroundColor: pressed ? colors.surface : "transparent",
              borderColor: colors.border,
            },
          ]}
        >
          <Ionicons name="arrow-back" size={21} color={colors.textPrimary} />
        </Pressable>

        <View style={styles.headerTitles}>
          <Text style={[styles.headerTitle, { color: colors.textPrimary }]}>
            Participants
          </Text>
          <Text
            style={[styles.headerSubtitle, { color: colors.textSecondary }]}
            numberOfLines={1}
          >
            {roomName}
          </Text>
        </View>

        <View
          style={[
            styles.countBadge,
            { backgroundColor: colors.surface, borderColor: colors.border },
          ]}
        >
          <Ionicons
            name="people-outline"
            size={15}
            color={colors.textSecondary}
          />
          <Text style={[styles.countText, { color: colors.textPrimary }]}>
            {participants.length}
          </Text>
        </View>
      </View>

      <View
        style={[
          styles.searchContainer,
          {
            backgroundColor: colors.surface,
            borderColor: colors.inputBorder,
          },
        ]}
      >
        <Ionicons
          name="search-outline"
          size={19}
          color={colors.textSecondary}
        />
        <TextInput
          value={searchQuery}
          onChangeText={setSearchQuery}
          placeholder="Search participants"
          placeholderTextColor={colors.textSecondary}
          returnKeyType="search"
          autoCapitalize="none"
          autoCorrect={false}
          clearButtonMode="while-editing"
          style={[styles.searchInput, { color: colors.textPrimary }]}
          accessibilityLabel="Search participants"
        />
        {searchQuery.length > 0 ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Clear search"
            onPress={() => setSearchQuery("")}
            hitSlop={8}
          >
            <Ionicons
              name="close-circle"
              size={19}
              color={colors.textSecondary}
            />
          </Pressable>
        ) : null}
      </View>

      <View style={styles.listHeading}>
        <Text style={[styles.sectionTitle, { color: colors.textPrimary }]}>
          IN THIS ROOM
        </Text>
        <Text style={[styles.sectionMeta, { color: colors.textSecondary }]}>
          {searchQuery.trim()
            ? `${filteredParticipants.length} found`
            : `${participants.length} ${participants.length === 1 ? "person" : "people"}`}
        </Text>
      </View>
      {isRoomAdmin ? (
        <Text
          style={{
            color: colors.textSecondary,
            fontSize: 11,
            lineHeight: 16,
            marginBottom: 10,
          }}
        >
          The room creator is the primary admin. Admins can promote members and
          manage regular participants; only the creator can dismiss, remove or
          ban another admin.
        </Text>
      ) : null}

      <FlatList
        data={filteredParticipants}
        keyExtractor={(item) => item.id}
        renderItem={renderParticipant}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        contentContainerStyle={[
          styles.listContent,
          filteredParticipants.length === 0 ? styles.emptyListContent : null,
          { paddingBottom: Math.max(insets.bottom, 18) + 12 },
        ]}
        ItemSeparatorComponent={() => (
          <View
            style={[styles.separator, { backgroundColor: colors.divider }]}
          />
        )}
        ListEmptyComponent={renderEmptyState}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => void loadParticipants(true)}
            tintColor={colors.primary}
            colors={[colors.primary]}
          />
        }
      />

      <Modal
        visible={Boolean(selectedParticipantForActions)}
        transparent
        animationType="slide"
        onRequestClose={closeParticipantActions}
        statusBarTranslucent
      >
        <View style={styles.actionModalRoot}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Close participant actions"
            style={styles.actionModalBackdrop}
            onPress={closeParticipantActions}
          />
          <View
            style={[
              styles.actionSheet,
              {
                backgroundColor: colors.surface,
                borderColor: colors.border,
                paddingBottom: Math.max(insets.bottom, 16),
              },
            ]}
          >
            <View
              style={[
                styles.actionSheetHandle,
                { backgroundColor: colors.border },
              ]}
            />
            <View
              style={[
                styles.actionSheetHeader,
                { borderBottomColor: colors.divider },
              ]}
            >
              <View style={styles.actionSheetHeaderText}>
                <Text
                  style={[
                    styles.actionSheetTitle,
                    { color: colors.textPrimary },
                  ]}
                >
                  {participantActionStep === "menu"
                    ? "Manage participant"
                    : participantActionStep === "removeConfirm"
                      ? "Remove participant?"
                      : "Remove and ban?"}
                </Text>
                <Text
                  style={[
                    styles.actionSheetSubtitle,
                    { color: colors.textSecondary },
                  ]}
                  numberOfLines={2}
                >
                  {selectedParticipantForActions?.name || "Participant"}
                  {participantActionStep === "menu"
                    ? ` · ${roomName}`
                    : participantActionStep === "removeConfirm"
                      ? " will be able to join this room again."
                      : " will not be able to join this room again."}
                </Text>
              </View>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Close"
                hitSlop={10}
                disabled={Boolean(removingParticipantId)}
                onPress={closeParticipantActions}
                style={styles.actionCloseButton}
              >
                <Ionicons name="close" size={22} color={colors.textSecondary} />
              </Pressable>
            </View>

            {participantActionStep === "menu" ? (
              <View style={styles.actionOptionsList}>
                {isRoomAdmin && !selectedParticipantForActions?.isAdmin ? (
                  <Pressable
                    accessibilityRole="button"
                    disabled={Boolean(removingParticipantId)}
                    onPress={() =>
                      Alert.alert(
                        "Make room admin?",
                        `Give ${selectedParticipantForActions?.name || "this participant"} admin controls for this room?`,
                        [
                          { text: "Cancel", style: "cancel" },
                          {
                            text: "Promote",
                            onPress: () =>
                              void executeParticipantAction("promote"),
                          },
                        ],
                      )
                    }
                    style={({ pressed }) => [
                      styles.actionOption,
                      {
                        backgroundColor: pressed
                          ? colors.background
                          : colors.surface,
                        borderColor: colors.border,
                      },
                    ]}
                  >
                    <View
                      style={[
                        styles.actionOptionIcon,
                        { backgroundColor: colors.background },
                      ]}
                    >
                      <Ionicons
                        name="shield-checkmark-outline"
                        size={20}
                        color={colors.primary}
                      />
                    </View>
                    <View style={styles.actionOptionTextWrap}>
                      <Text
                        style={[
                          styles.actionOptionTitle,
                          { color: colors.textPrimary },
                        ]}
                      >
                        Make room admin
                      </Text>
                      <Text
                        style={[
                          styles.actionOptionDescription,
                          { color: colors.textSecondary },
                        ]}
                      >
                        They can help manage members and room activity. Only the
                        room creator can remove an admin.
                      </Text>
                    </View>
                    <Ionicons
                      name="chevron-forward"
                      size={18}
                      color={colors.textSecondary}
                    />
                  </Pressable>
                ) : null}
                {isRoomOwner &&
                selectedParticipantForActions?.isAdmin &&
                !selectedParticipantForActions?.isCreator ? (
                  <Pressable
                    accessibilityRole="button"
                    disabled={Boolean(removingParticipantId)}
                    onPress={() =>
                      Alert.alert(
                        "Dismiss this admin?",
                        `${selectedParticipantForActions?.name || "This participant"} will become a regular member. Only the room creator can do this.`,
                        [
                          { text: "Cancel", style: "cancel" },
                          {
                            text: "Remove privileges",
                            style: "destructive",
                            onPress: () =>
                              void executeParticipantAction("demote"),
                          },
                        ],
                      )
                    }
                    style={({ pressed }) => [
                      styles.actionOption,
                      {
                        backgroundColor: pressed
                          ? colors.background
                          : colors.surface,
                        borderColor: colors.border,
                      },
                    ]}
                  >
                    <View
                      style={[
                        styles.actionOptionIcon,
                        { backgroundColor: colors.background },
                      ]}
                    >
                      <Ionicons
                        name="shield-outline"
                        size={20}
                        color={colors.textPrimary}
                      />
                    </View>
                    <View style={styles.actionOptionTextWrap}>
                      <Text
                        style={[
                          styles.actionOptionTitle,
                          { color: colors.textPrimary },
                        ]}
                      >
                        Dismiss as admin
                      </Text>
                      <Text
                        style={[
                          styles.actionOptionDescription,
                          { color: colors.textSecondary },
                        ]}
                      >
                        The room creator can return this admin to member status.
                      </Text>
                    </View>
                    <Ionicons
                      name="chevron-forward"
                      size={18}
                      color={colors.textSecondary}
                    />
                  </Pressable>
                ) : null}
                {selectedParticipantForActions &&
                selectedParticipantForActions.id !== currentUserId ? (
                  <Pressable
                    accessibilityRole="button"
                    disabled={Boolean(removingParticipantId)}
                    onPress={() =>
                      Alert.alert(
                        "Report member",
                        `Choose why you are reporting ${selectedParticipantForActions?.name || "this member"}.`,
                        [
                          {
                            text: "Spam",
                            onPress: () =>
                              void reportParticipant(
                                selectedParticipantForActions,
                                "spam",
                              ),
                          },
                          {
                            text: "Harassment",
                            onPress: () =>
                              void reportParticipant(
                                selectedParticipantForActions,
                                "harassment",
                              ),
                          },
                          {
                            text: "Scam or harmful links",
                            onPress: () =>
                              void reportParticipant(
                                selectedParticipantForActions,
                                "scam_or_link",
                              ),
                          },
                          {
                            text: "Other",
                            onPress: () =>
                              void reportParticipant(
                                selectedParticipantForActions,
                                "other",
                              ),
                          },
                          { text: "Cancel", style: "cancel" },
                        ],
                      )
                    }
                    style={({ pressed }) => [
                      styles.actionOption,
                      {
                        backgroundColor: pressed
                          ? colors.background
                          : colors.surface,
                        borderColor: colors.border,
                      },
                    ]}
                  >
                    <View
                      style={[
                        styles.actionOptionIcon,
                        { backgroundColor: colors.background },
                      ]}
                    >
                      <Ionicons
                        name="flag-outline"
                        size={20}
                        color={colors.textPrimary}
                      />
                    </View>
                    <View style={styles.actionOptionTextWrap}>
                      <Text
                        style={[
                          styles.actionOptionTitle,
                          { color: colors.textPrimary },
                        ]}
                      >
                        Report member
                      </Text>
                      <Text
                        style={[
                          styles.actionOptionDescription,
                          { color: colors.textSecondary },
                        ]}
                      >
                        Send this member to the moderation queue.
                      </Text>
                    </View>
                    <Ionicons
                      name="chevron-forward"
                      size={18}
                      color={colors.textSecondary}
                    />
                  </Pressable>
                ) : null}
                {isRoomAdmin &&
                (!selectedParticipantForActions?.isAdmin || isRoomOwner) &&
                !selectedParticipantForActions?.isCreator ? (
                  <>
                    <Pressable
                      accessibilityRole="button"
                      disabled={Boolean(removingParticipantId)}
                      onPress={() => setParticipantActionStep("removeConfirm")}
                      style={({ pressed }) => [
                        styles.actionOption,
                        {
                          backgroundColor: pressed
                            ? colors.background
                            : colors.surface,
                          borderColor: colors.border,
                        },
                      ]}
                    >
                      <View
                        style={[
                          styles.actionOptionIcon,
                          { backgroundColor: colors.background },
                        ]}
                      >
                        <Ionicons
                          name="person-remove-outline"
                          size={20}
                          color={colors.textPrimary}
                        />
                      </View>
                      <View style={styles.actionOptionTextWrap}>
                        <Text
                          style={[
                            styles.actionOptionTitle,
                            { color: colors.textPrimary },
                          ]}
                        >
                          Remove from room
                        </Text>
                        <Text
                          style={[
                            styles.actionOptionDescription,
                            { color: colors.textSecondary },
                          ]}
                        >
                          {selectedParticipantForActions?.isAdmin
                            ? "Only the room creator can remove another admin."
                            : "They can join again later."}
                        </Text>
                      </View>
                      <Ionicons
                        name="chevron-forward"
                        size={18}
                        color={colors.textSecondary}
                      />
                    </Pressable>
                    <Pressable
                      accessibilityRole="button"
                      disabled={Boolean(removingParticipantId)}
                      onPress={() => setParticipantActionStep("banConfirm")}
                      style={({ pressed }) => [
                        styles.actionOption,
                        {
                          backgroundColor: pressed
                            ? colors.background
                            : colors.surface,
                          borderColor: colors.border,
                        },
                      ]}
                    >
                      <View
                        style={[
                          styles.actionOptionIcon,
                          { backgroundColor: "rgba(220,38,38,0.10)" },
                        ]}
                      >
                        <Ionicons
                          name="ban-outline"
                          size={20}
                          color="#DC2626"
                        />
                      </View>
                      <View style={styles.actionOptionTextWrap}>
                        <Text
                          style={[
                            styles.actionOptionTitle,
                            { color: "#DC2626" },
                          ]}
                        >
                          Remove and ban
                        </Text>
                        <Text
                          style={[
                            styles.actionOptionDescription,
                            { color: colors.textSecondary },
                          ]}
                        >
                          They cannot rejoin this room.
                        </Text>
                      </View>
                      <Ionicons
                        name="chevron-forward"
                        size={18}
                        color={colors.textSecondary}
                      />
                    </Pressable>
                  </>
                ) : null}
              </View>
            ) : (
              <View style={styles.actionConfirmContent}>
                <View
                  style={[
                    styles.actionConfirmIcon,
                    {
                      backgroundColor:
                        participantActionStep === "banConfirm"
                          ? "rgba(220,38,38,0.10)"
                          : colors.background,
                    },
                  ]}
                >
                  <Ionicons
                    name={
                      participantActionStep === "banConfirm"
                        ? "ban-outline"
                        : "person-remove-outline"
                    }
                    size={26}
                    color={
                      participantActionStep === "banConfirm"
                        ? "#DC2626"
                        : colors.textPrimary
                    }
                  />
                </View>
                <Text
                  style={[
                    styles.actionConfirmDescription,
                    { color: colors.textSecondary },
                  ]}
                >
                  {participantActionStep === "removeConfirm"
                    ? `${selectedParticipantForActions?.name || "This participant"} will be removed from ${roomName} and may join again later.`
                    : `${selectedParticipantForActions?.name || "This participant"} will be removed from ${roomName} and blocked from joining again.`}
                </Text>
                <View style={styles.actionConfirmButtons}>
                  <Pressable
                    accessibilityRole="button"
                    disabled={Boolean(removingParticipantId)}
                    onPress={() => setParticipantActionStep("menu")}
                    style={({ pressed }) => [
                      styles.actionSecondaryButton,
                      {
                        borderColor: colors.border,
                        backgroundColor: pressed
                          ? colors.background
                          : colors.surface,
                      },
                    ]}
                  >
                    <Text
                      style={[
                        styles.actionSecondaryButtonText,
                        { color: colors.textPrimary },
                      ]}
                    >
                      Back
                    </Text>
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    disabled={Boolean(removingParticipantId)}
                    onPress={() =>
                      void executeParticipantAction(
                        participantActionStep === "banConfirm"
                          ? "ban"
                          : "remove",
                      )
                    }
                    style={({ pressed }) => [
                      styles.actionDestructiveButton,
                      {
                        backgroundColor: "#DC2626",
                        opacity: pressed || removingParticipantId ? 0.75 : 1,
                      },
                    ]}
                  >
                    {removingParticipantId ? (
                      <ActivityIndicator color="#FFFFFF" size="small" />
                    ) : (
                      <Text style={styles.actionDestructiveButtonText}>
                        {participantActionStep === "banConfirm"
                          ? "Remove and ban"
                          : "Remove"}
                      </Text>
                    )}
                  </Pressable>
                </View>
              </View>
            )}

            {participantActionStep === "menu" ? (
              <Pressable
                accessibilityRole="button"
                disabled={Boolean(removingParticipantId)}
                onPress={closeParticipantActions}
                style={({ pressed }) => [
                  styles.actionCancelButton,
                  {
                    backgroundColor: pressed
                      ? colors.background
                      : colors.surface,
                    borderColor: colors.border,
                  },
                ]}
              >
                <Text
                  style={[
                    styles.actionCancelButtonText,
                    { color: colors.textPrimary },
                  ]}
                >
                  Cancel
                </Text>
              </Pressable>
            ) : null}
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
  },
  header: {
    minHeight: 74,
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 18,
    paddingVertical: 12,
    gap: 12,
  },
  headerButton: {
    width: 42,
    height: 42,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: "center",
    justifyContent: "center",
  },
  headerTitles: {
    flex: 1,
    minWidth: 0,
  },
  headerTitle: {
    fontSize: 20,
    lineHeight: 25,
    fontWeight: "700",
    letterSpacing: -0.35,
  },
  headerSubtitle: {
    marginTop: 2,
    fontSize: 12,
    lineHeight: 16,
  },
  countBadge: {
    minHeight: 34,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    paddingHorizontal: 10,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
  },
  countText: {
    fontSize: 13,
    fontWeight: "700",
    fontVariant: ["tabular-nums"],
  },
  searchContainer: {
    marginHorizontal: 18,
    marginTop: 5,
    marginBottom: 22,
    height: 48,
    borderWidth: 1,
    borderRadius: 15,
    paddingHorizontal: 14,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  searchInput: {
    flex: 1,
    minWidth: 0,
    paddingVertical: 0,
    fontSize: 15,
  },
  listHeading: {
    paddingHorizontal: 20,
    marginBottom: 8,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  sectionTitle: {
    fontSize: 11,
    fontWeight: "800",
    letterSpacing: 1.15,
  },
  sectionMeta: {
    fontSize: 12,
    fontWeight: "500",
  },
  listContent: {
    paddingHorizontal: 16,
  },
  emptyListContent: {
    flexGrow: 1,
  },
  participantRow: {
    minHeight: 78,
    borderRadius: 16,
    paddingHorizontal: 8,
    paddingVertical: 10,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  participantProfile: {
    flex: 1,
    minWidth: 0,
    minHeight: 58,
    borderRadius: 13,
    paddingHorizontal: 4,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  manageParticipantButton: {
    width: 40,
    height: 40,
    borderRadius: 12,
    marginLeft: 4,
    alignItems: "center",
    justifyContent: "center",
  },
  actionModalRoot: {
    flex: 1,
    justifyContent: "flex-end",
  },
  actionModalBackdrop: {
    ...StyleSheet.absoluteFill,
    backgroundColor: "rgba(0,0,0,0.48)",
  },
  actionSheet: {
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 18,
    paddingTop: 9,
    overflow: "hidden",
  },
  actionSheetHandle: {
    width: 42,
    height: 4,
    borderRadius: 2,
    alignSelf: "center",
    marginBottom: 8,
  },
  actionSheetHeader: {
    minHeight: 58,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    borderBottomWidth: StyleSheet.hairlineWidth,
    paddingBottom: 13,
  },
  actionSheetHeaderText: {
    flex: 1,
    minWidth: 0,
    marginRight: 14,
  },
  actionSheetTitle: {
    fontSize: 18,
    lineHeight: 24,
    fontWeight: "800",
  },
  actionSheetSubtitle: {
    marginTop: 3,
    fontSize: 12,
    lineHeight: 17,
  },
  actionCloseButton: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: "center",
    justifyContent: "center",
  },
  actionOptionsList: {
    paddingTop: 14,
  },
  actionOption: {
    minHeight: 76,
    flexDirection: "row",
    alignItems: "center",
    borderWidth: 1,
    borderRadius: 16,
    paddingHorizontal: 12,
    paddingVertical: 12,
    marginBottom: 10,
  },
  actionOptionIcon: {
    width: 42,
    height: 42,
    borderRadius: 13,
    alignItems: "center",
    justifyContent: "center",
    marginRight: 12,
  },
  actionOptionTextWrap: {
    flex: 1,
    minWidth: 0,
  },
  actionOptionTitle: {
    fontSize: 14,
    lineHeight: 19,
    fontWeight: "800",
  },
  actionOptionDescription: {
    marginTop: 3,
    fontSize: 12,
    lineHeight: 17,
  },
  actionCancelButton: {
    minHeight: 46,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderRadius: 15,
    marginTop: 2,
    marginBottom: 8,
  },
  actionCancelButtonText: {
    fontSize: 14,
    fontWeight: "800",
  },
  actionConfirmContent: {
    alignItems: "center",
    paddingTop: 20,
  },
  actionConfirmIcon: {
    width: 60,
    height: 60,
    borderRadius: 20,
    alignItems: "center",
    justifyContent: "center",
  },
  actionConfirmDescription: {
    maxWidth: 300,
    marginTop: 14,
    fontSize: 13,
    lineHeight: 20,
    textAlign: "center",
  },
  actionConfirmButtons: {
    width: "100%",
    flexDirection: "row",
    gap: 10,
    marginTop: 22,
    marginBottom: 10,
  },
  actionSecondaryButton: {
    flex: 1,
    minHeight: 46,
    borderWidth: 1,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
  },
  actionSecondaryButtonText: {
    fontSize: 14,
    fontWeight: "700",
  },
  actionDestructiveButton: {
    flex: 1.35,
    minHeight: 46,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
  },
  actionDestructiveButtonText: {
    color: "#FFFFFF",
    fontSize: 14,
    fontWeight: "800",
  },
  avatar: {
    width: 50,
    height: 50,
    borderRadius: 25,
  },
  participantDetails: {
    flex: 1,
    minWidth: 0,
    justifyContent: "center",
  },
  nameAndBadge: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    gap: 7,
  },
  participantName: {
    maxWidth: "100%",
    fontSize: 15,
    lineHeight: 20,
    fontWeight: "600",
    flexShrink: 1,
  },
  adminBadge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 7,
  },
  adminBadgeText: {
    color: "#FFFFFF",
    fontSize: 10,
    fontWeight: "800",
    letterSpacing: 0.1,
  },
  username: {
    marginTop: 3,
    fontSize: 12,
    lineHeight: 16,
  },
  separator: {
    height: StyleSheet.hairlineWidth,
    marginLeft: 70,
    marginRight: 8,
  },
  centerState: {
    flexGrow: 1,
    minHeight: 260,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 28,
    paddingVertical: 32,
  },
  stateIconWrap: {
    width: 58,
    height: 58,
    borderRadius: 20,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 16,
  },
  stateTitle: {
    fontSize: 16,
    fontWeight: "700",
    textAlign: "center",
  },
  stateCaption: {
    marginTop: 7,
    maxWidth: 280,
    fontSize: 13,
    lineHeight: 19,
    textAlign: "center",
  },
  retryButton: {
    marginTop: 18,
    minHeight: 42,
    paddingHorizontal: 20,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
  },
  retryButtonText: {
    color: "#FFFFFF",
    fontSize: 14,
    fontWeight: "700",
  },
});

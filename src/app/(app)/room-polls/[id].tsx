import React, { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  useColorScheme,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { supabase } from "@/lib/supabase";
import { themes, type ThemeColors } from "@/theme/colors";
import {
  RoomPollCard,
  type RoomPollData,
} from "@/components/rooms/RoomEngagementCards";

type Row = Record<string, any>;
type PollView = RoomPollData;

export default function RoomPollsScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ id?: string | string[] }>();
  const roomId = Array.isArray(params.id)
    ? params.id[0] || ""
    : params.id || "";
  const scheme = useColorScheme();
  const colors: ThemeColors =
    scheme === "dark" ? themes.electricAzure.dark : themes.electricAzure.light;
  const [roomName, setRoomName] = useState("Room polls");
  const [allowPolls, setAllowPolls] = useState(false);
  const [isAdmin, setIsAdmin] = useState(false);
  const [canViewRoom, setCanViewRoom] = useState(false);
  const [userId, setUserId] = useState<string | null>(null);
  const [polls, setPolls] = useState<PollView[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [modalVisible, setModalVisible] = useState(false);
  const [question, setQuestion] = useState("");
  const [optionInputs, setOptionInputs] = useState<string[]>(["Yes", "No"]);
  const [allowMultiple, setAllowMultiple] = useState(false);

  const load = useCallback(async () => {
    if (!roomId) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const { data: authData } = await supabase.auth.getUser();
      const currentUserId = authData.user?.id ?? null;
      setUserId(currentUserId);
      const [
        { data: room, error: roomError },
        { data: membership, error: membershipError },
      ] = await Promise.all([
        supabase
          .from("rooms")
          .select("name,creator_id,allow_polls")
          .eq("id", roomId)
          .maybeSingle(),
        currentUserId
          ? supabase
              .from("room_members")
              .select("role,status,left_at")
              .eq("room_id", roomId)
              .eq("user_id", currentUserId)
              .maybeSingle()
          : Promise.resolve({ data: null, error: null } as any),
      ]);
      if (roomError) throw roomError;
      if (membershipError) throw membershipError;
      setRoomName(String((room as any)?.name || "Room polls"));
      const membershipStatus = (membership as any)?.status;
      const activeMember =
        Boolean(membership) &&
        !Boolean((membership as any)?.left_at) &&
        (membershipStatus == null ||
          ["active", "muted"].includes(String(membershipStatus)));
      const isCreator = Boolean(
        currentUserId && String((room as any)?.creator_id) === currentUserId,
      );
      setCanViewRoom(activeMember || isCreator);
      setAllowPolls((room as any)?.allow_polls === true);
      setIsAdmin(
        Boolean(
          isCreator ||
          (activeMember &&
            ["admin", "moderator", "owner"].includes(
              String((membership as any)?.role || ""),
            )),
        ),
      );
      if (!activeMember && !isCreator) {
        setPolls([]);
        return;
      }
      const { data: pollRows, error: pollError } = await (supabase as any)
        .from("room_polls")
        .select("*")
        .eq("room_id", roomId)
        .order("created_at", { ascending: false })
        .limit(100);
      if (pollError) throw pollError;
      const ids = (pollRows || []).map((row: Row) => row.id);
      let optionRows: Row[] = [];
      let voteRows: Row[] = [];
      if (ids.length) {
        const [optionsResult, votesResult] = await Promise.all([
          (supabase as any)
            .from("room_poll_options")
            .select("*")
            .in("poll_id", ids)
            .order("sort_order", { ascending: true }),
          (supabase as any)
            .from("room_poll_votes")
            .select("poll_id,option_id,user_id")
            .in("poll_id", ids),
        ]);
        if (optionsResult.error) throw optionsResult.error;
        if (votesResult.error) throw votesResult.error;
        optionRows = optionsResult.data || [];
        voteRows = votesResult.data || [];
      }
      setPolls(
        (pollRows || []).map((poll: Row) => ({
          ...poll,
          options: optionRows.filter((option) => option.poll_id === poll.id),
          votes: voteRows.filter((vote) => vote.poll_id === poll.id),
        })),
      );
    } catch (error) {
      Alert.alert(
        "Could not load polls",
        error instanceof Error ? error.message : "Please try again.",
      );
    } finally {
      setLoading(false);
    }
  }, [roomId]);
  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );
  useEffect(() => {
    if (!roomId) return;
    const channel = supabase
      .channel(`room-poll-settings-${roomId}`)
      .on(
        "postgres_changes",
        {
          event: "UPDATE",
          schema: "public",
          table: "rooms",
          filter: `id=eq.${roomId}`,
        },
        () => {
          void load();
        },
      )
      .subscribe();
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [load, roomId]);
  useEffect(() => {
    if (!allowPolls) setModalVisible(false);
  }, [allowPolls]);
  useEffect(() => {
    const refreshInterval = setInterval(() => {
      void load();
    }, 15000);
    return () => clearInterval(refreshInterval);
  }, [load]);

  const createPoll = useCallback(async () => {
    if (!canViewRoom || !isAdmin || !allowPolls) {
      Alert.alert(
        "Polls unavailable",
        "You need room-admin access and polls must be enabled to create a poll.",
      );
      return;
    }
    const trimmedQuestion = question.trim();
    const options = optionInputs
      .map((value) => value.trim())
      .filter(Boolean)
      .slice(0, 8);
    if (!trimmedQuestion || options.length < 2) {
      Alert.alert(
        "Poll details needed",
        "Enter a question and at least two answer options.",
      );
      return;
    }
    setSaving(true);
    try {
      const { error } = await (supabase as any).rpc("create_room_poll", {
        p_room_id: roomId,
        p_question: trimmedQuestion,
        p_options: options,
        p_allow_multiple: allowMultiple,
        p_ends_at: null,
      });
      if (error) throw error;
      setModalVisible(false);
      setQuestion("");
      setOptionInputs(["Yes", "No"]);
      setAllowMultiple(false);
      await load();
    } catch (error) {
      Alert.alert(
        "Poll not created",
        error instanceof Error ? error.message : "Please try again.",
      );
    } finally {
      setSaving(false);
    }
  }, [
    allowMultiple,
    allowPolls,
    canViewRoom,
    isAdmin,
    load,
    optionInputs,
    question,
    roomId,
  ]);

  const vote = useCallback(
    async (poll: PollView, option: Row) => {
      if (!canViewRoom || !allowPolls) {
        Alert.alert(
          "Voting unavailable",
          "Polls are disabled in this room or you are no longer a participant.",
        );
        return;
      }
      if (!userId) {
        Alert.alert("Sign in required", "Sign in to vote in this poll.");
        return;
      }
      setSaving(true);
      try {
        const { error } = await (supabase as any).rpc("cast_room_poll_vote", {
          p_poll_id: poll.id,
          p_option_id: option.id,
        });
        if (error) throw error;
        await load();
      } catch (error) {
        Alert.alert(
          "Vote not saved",
          error instanceof Error ? error.message : "Please try again.",
        );
      } finally {
        setSaving(false);
      }
    },
    [allowPolls, canViewRoom, load, userId],
  );

  const closePoll = useCallback(
    async (poll: PollView) => {
      if (!canViewRoom || !isAdmin) {
        Alert.alert(
          "Admin access required",
          "Only room admins can close polls.",
        );
        return;
      }
      Alert.alert("Close poll?", "Members will no longer be able to vote.", [
        { text: "Cancel", style: "cancel" },
        {
          text: "Close poll",
          style: "destructive",
          onPress: async () => {
            setSaving(true);
            try {
              const { error } = await (supabase as any).rpc("close_room_poll", {
                p_poll_id: poll.id,
              });
              if (error) throw error;
              await load();
            } catch (error) {
              Alert.alert(
                "Poll not closed",
                error instanceof Error ? error.message : "Please try again.",
              );
            } finally {
              setSaving(false);
            }
          },
        },
      ]);
    },
    [canViewRoom, isAdmin, load],
  );

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: colors.background }]}>
      <View style={[styles.header, { borderBottomColor: colors.divider }]}>
        <Pressable onPress={() => router.back()} style={styles.iconButton}>
          <Ionicons name="chevron-back" size={24} color={colors.textPrimary} />
        </Pressable>
        <View style={{ flex: 1 }}>
          <Text style={[styles.title, { color: colors.textPrimary }]}>
            Polls and voting
          </Text>
          <Text
            style={[styles.meta, { color: colors.textSecondary }]}
            numberOfLines={1}
          >
            {roomName}
          </Text>
        </View>
        {isAdmin && allowPolls ? (
          <Pressable
            onPress={() => setModalVisible(true)}
            style={[styles.createButton, { backgroundColor: colors.primary }]}
          >
            <Ionicons name="add" size={19} color="#FFFFFF" />
            <Text style={styles.createButtonText}>Create</Text>
          </Pressable>
        ) : null}
      </View>
      {loading ? (
        <View style={styles.center}>
          <ActivityIndicator color={colors.primary} />
        </View>
      ) : !canViewRoom ? (
        <Empty text="Join this room to view its polls." colors={colors} />
      ) : !allowPolls ? (
        <Empty text="Polls are disabled in this room." colors={colors} />
      ) : polls.length ? (
        <ScrollView contentContainerStyle={styles.list}>
          {polls.map((poll) => (
            <RoomPollCard
              key={poll.id}
              poll={poll}
              colors={colors}
              userId={userId}
              isAdmin={isAdmin}
              disabled={saving}
              onVote={(selectedPoll, option) => void vote(selectedPoll, option)}
              onClose={(selectedPoll) => void closePoll(selectedPoll)}
            />
          ))}
        </ScrollView>
      ) : (
        <Empty text="No polls yet." colors={colors} />
      )}
      <Modal
        visible={modalVisible}
        transparent
        animationType="slide"
        onRequestClose={() => setModalVisible(false)}
      >
        <View style={styles.modalRoot}>
          <Pressable
            style={styles.backdrop}
            onPress={() => setModalVisible(false)}
          />
          <View style={[styles.sheet, { backgroundColor: colors.surface }]}>
            <ScrollView
              contentContainerStyle={styles.sheetContent}
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}
            >
              <View style={styles.sheetTop}>
                <Text
                  style={[styles.sheetTitle, { color: colors.textPrimary }]}
                >
                  Create a poll
                </Text>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Close create poll"
                  onPress={() => setModalVisible(false)}
                >
                  <Ionicons
                    name="close"
                    size={22}
                    color={colors.textSecondary}
                  />
                </Pressable>
              </View>
              <Text style={[styles.label, { color: colors.textPrimary }]}>
                Question
              </Text>
              <TextInput
                value={question}
                onChangeText={setQuestion}
                maxLength={300}
                placeholder="What should we discuss next?"
                placeholderTextColor={colors.textSecondary}
                style={[
                  styles.input,
                  {
                    backgroundColor: colors.background,
                    borderColor: colors.border,
                    color: colors.textPrimary,
                  },
                ]}
              />
              <Text style={[styles.label, { color: colors.textPrimary }]}>
                Answer options (2–8)
              </Text>
              <Text
                style={[styles.helperText, { color: colors.textSecondary }]}
              >
                Enter each choice in its own field. You do not need to separate
                choices with commas.
              </Text>
              <View style={styles.optionInputsList}>
                {optionInputs.map((option, index) => (
                  <View
                    key={`poll-option-${index}`}
                    style={styles.optionInputRow}
                  >
                    <TextInput
                      value={option}
                      onChangeText={(value) =>
                        setOptionInputs((current) =>
                          current.map((item, itemIndex) =>
                            itemIndex === index ? value : item,
                          ),
                        )
                      }
                      maxLength={120}
                      placeholder={`Option ${index + 1}`}
                      placeholderTextColor={colors.textSecondary}
                      returnKeyType={
                        index === optionInputs.length - 1 ? "done" : "next"
                      }
                      style={[
                        styles.input,
                        styles.optionInput,
                        {
                          backgroundColor: colors.background,
                          borderColor: colors.border,
                          color: colors.textPrimary,
                        },
                      ]}
                    />
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`Remove option ${index + 1}`}
                      disabled={optionInputs.length <= 2}
                      onPress={() =>
                        setOptionInputs((current) =>
                          current.filter((_, itemIndex) => itemIndex !== index),
                        )
                      }
                      style={[
                        styles.removeOptionButton,
                        {
                          borderColor: colors.border,
                          opacity: optionInputs.length <= 2 ? 0.35 : 1,
                        },
                      ]}
                    >
                      <Ionicons
                        name="close"
                        size={18}
                        color={colors.textSecondary}
                      />
                    </Pressable>
                  </View>
                ))}
                {optionInputs.length < 8 ? (
                  <Pressable
                    accessibilityRole="button"
                    onPress={() =>
                      setOptionInputs((current) => [...current, ""])
                    }
                    style={[
                      styles.addOptionButton,
                      { borderColor: colors.border },
                    ]}
                  >
                    <Ionicons name="add" size={17} color={colors.primary} />
                    <Text
                      style={[styles.addOptionText, { color: colors.primary }]}
                    >
                      Add option
                    </Text>
                  </Pressable>
                ) : null}
              </View>
              <View style={styles.switchRow}>
                <Text
                  style={[
                    styles.optionText,
                    { color: colors.textPrimary, flex: 1 },
                  ]}
                >
                  Allow multiple choices
                </Text>
                <Switch
                  value={allowMultiple}
                  onValueChange={setAllowMultiple}
                  trackColor={{ false: colors.border, true: colors.primary }}
                />
              </View>
              <Pressable
                disabled={saving}
                onPress={() => void createPoll()}
                style={[
                  styles.primaryButton,
                  {
                    backgroundColor: colors.primary,
                    opacity: saving ? 0.6 : 1,
                  },
                ]}
              >
                {saving ? (
                  <ActivityIndicator color="#FFFFFF" />
                ) : (
                  <Ionicons name="checkmark" size={18} color="#FFFFFF" />
                )}
                <Text style={styles.primaryText}>Publish poll</Text>
              </Pressable>
            </ScrollView>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

function Empty({ text, colors }: { text: string; colors: ThemeColors }) {
  return (
    <View style={styles.center}>
      <Ionicons
        name="bar-chart-outline"
        size={32}
        color={colors.textSecondary}
      />
      <Text style={[styles.emptyText, { color: colors.textSecondary }]}>
        {text}
      </Text>
    </View>
  );
}
const styles = StyleSheet.create({
  safe: { flex: 1 },
  header: {
    minHeight: 64,
    paddingHorizontal: 12,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  iconButton: {
    width: 38,
    height: 40,
    justifyContent: "center",
    alignItems: "center",
  },
  title: { fontSize: 18, fontWeight: "700" },
  meta: { fontSize: 12, marginTop: 3 },
  createButton: {
    flexDirection: "row",
    alignItems: "center",
    gap: 3,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 10,
  },
  createButtonText: { color: "#FFFFFF", fontSize: 13, fontWeight: "700" },
  list: { padding: 14, gap: 12, paddingBottom: 30 },
  card: { borderWidth: 1, borderRadius: 16, padding: 14, gap: 10 },
  cardHeader: { flexDirection: "row", alignItems: "flex-start", gap: 8 },
  question: { fontSize: 16, fontWeight: "700", flex: 1, lineHeight: 22 },
  pill: { paddingHorizontal: 8, paddingVertical: 4, borderRadius: 6 },
  pillText: { fontSize: 10, fontWeight: "700" },
  option: { borderWidth: 1, borderRadius: 11, padding: 11, marginTop: 1 },
  optionTitleRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    gap: 8,
  },
  optionText: { fontSize: 13, fontWeight: "600" },
  voteCount: { fontSize: 11, fontWeight: "600" },
  progressTrack: { height: 4, borderRadius: 4, overflow: "hidden" },
  progress: { height: 4, borderRadius: 4 },
  secondaryButton: {
    minHeight: 38,
    borderWidth: 1,
    borderRadius: 10,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 7,
  },
  secondaryButtonText: { fontSize: 12, fontWeight: "700" },
  time: { fontSize: 11 },
  center: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: 30,
    gap: 12,
  },
  emptyText: { fontSize: 14, textAlign: "center" },
  modalRoot: { flex: 1, justifyContent: "flex-end" },
  backdrop: {
    ...StyleSheet.absoluteFill,
    backgroundColor: "rgba(0,0,0,0.48)",
  },
  sheet: {
    paddingHorizontal: 20,
    paddingTop: 20,
    paddingBottom: 4,
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    maxHeight: "92%",
  },
  sheetContent: { paddingBottom: 24, gap: 10 },
  helperText: { fontSize: 11, lineHeight: 16, marginTop: -5 },
  sheetTop: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 6,
  },
  sheetTitle: { fontSize: 18, fontWeight: "700" },
  label: { fontSize: 13, fontWeight: "600", marginTop: 5 },
  input: {
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 11,
    fontSize: 14,
  },
  multiline: { minHeight: 100, textAlignVertical: "top" },
  optionInputsList: { gap: 8 },
  optionInputRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  optionInput: { flex: 1 },
  removeOptionButton: {
    width: 40,
    height: 44,
    borderWidth: 1,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
  },
  addOptionButton: {
    minHeight: 40,
    borderWidth: 1,
    borderStyle: "dashed",
    borderRadius: 10,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
  },
  addOptionText: { fontSize: 12, fontWeight: "700" },
  switchRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    minHeight: 42,
    marginTop: 3,
  },
  primaryButton: {
    minHeight: 46,
    borderRadius: 11,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    marginTop: 8,
  },
  primaryText: { fontSize: 14, fontWeight: "700", color: "#FFFFFF" },
});

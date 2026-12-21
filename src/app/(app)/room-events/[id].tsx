import React, { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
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
  RoomEventCard,
  type RoomEventData,
} from "@/components/rooms/RoomEngagementCards";

type Row = Record<string, any>;
type EventView = RoomEventData;
const localDateTimeDefault = () => {
  const date = new Date(Date.now() + 60 * 60 * 1000);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
};

export default function RoomEventsScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ id?: string | string[] }>();
  const roomId = Array.isArray(params.id)
    ? params.id[0] || ""
    : params.id || "";
  const scheme = useColorScheme();
  const colors: ThemeColors =
    scheme === "dark" ? themes.electricAzure.dark : themes.electricAzure.light;
  const [roomName, setRoomName] = useState("Room events");
  const [allowEvents, setAllowEvents] = useState(false);
  const [isAdmin, setIsAdmin] = useState(false);
  const [canViewRoom, setCanViewRoom] = useState(false);
  const [userId, setUserId] = useState<string | null>(null);
  const [events, setEvents] = useState<EventView[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [modalVisible, setModalVisible] = useState(false);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [startsAt, setStartsAt] = useState(localDateTimeDefault());
  const [reminderMinutes, setReminderMinutes] = useState(15);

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
        { data: member, error: memberError },
      ] = await Promise.all([
        supabase
          .from("rooms")
          .select("name,creator_id,allow_events")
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
      if (memberError) throw memberError;
      setRoomName(String((room as any)?.name || "Room events"));
      const membershipStatus = (member as any)?.status;
      const activeMember =
        Boolean(member) &&
        !Boolean((member as any)?.left_at) &&
        (membershipStatus == null ||
          ["active", "muted"].includes(String(membershipStatus)));
      const isCreator = Boolean(
        currentUserId && String((room as any)?.creator_id) === currentUserId,
      );
      setCanViewRoom(activeMember || isCreator);
      setAllowEvents((room as any)?.allow_events === true);
      setIsAdmin(
        Boolean(
          isCreator ||
          (activeMember &&
            ["admin", "moderator", "owner"].includes(
              String((member as any)?.role || ""),
            )),
        ),
      );
      if (!activeMember && !isCreator) {
        setEvents([]);
        return;
      }
      const { data: eventRows, error: eventError } = await (supabase as any)
        .from("room_events")
        .select("*")
        .eq("room_id", roomId)
        .order("starts_at", { ascending: true })
        .limit(100);
      if (eventError) throw eventError;
      const ids = (eventRows || []).map((event: Row) => event.id);
      let rsvpRows: Row[] = [];
      if (ids.length) {
        const { data, error } = await (supabase as any)
          .from("room_event_rsvps")
          .select("event_id,user_id,response")
          .in("event_id", ids);
        if (error) throw error;
        rsvpRows = data || [];
      }
      setEvents(
        (eventRows || []).map((event: Row) => {
          const rsvps = rsvpRows.filter((rsvp) => rsvp.event_id === event.id);
          return {
            ...event,
            rsvps,
            myResponse:
              rsvps.find((rsvp) => rsvp.user_id === currentUserId)?.response ??
              null,
          };
        }),
      );
    } catch (error) {
      Alert.alert(
        "Could not load room events",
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
      .channel(`room-event-settings-${roomId}`)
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
    if (!allowEvents) setModalVisible(false);
  }, [allowEvents]);
  useEffect(() => {
    const refreshInterval = setInterval(() => {
      void load();
    }, 15000);
    return () => clearInterval(refreshInterval);
  }, [load]);

  const createEvent = useCallback(async () => {
    if (!canViewRoom || !isAdmin || !allowEvents) {
      Alert.alert(
        "Events unavailable",
        "You need room-admin access and room events must be enabled to schedule an event.",
      );
      return;
    }
    const trimmedTitle = title.trim();
    const parsedStart = new Date(startsAt.replace(" ", "T"));
    if (!trimmedTitle) {
      Alert.alert("Event title required", "Enter a title for your room event.");
      return;
    }
    if (
      Number.isNaN(parsedStart.getTime()) ||
      parsedStart.getTime() <= Date.now()
    ) {
      Alert.alert(
        "Choose a future date",
        "Enter a valid local date and time in YYYY-MM-DD HH:mm format, later than now.",
      );
      return;
    }
    setSaving(true);
    try {
      const { error } = await (supabase as any).rpc("create_room_event", {
        p_room_id: roomId,
        p_title: trimmedTitle,
        p_description: description.trim() || null,
        p_starts_at: parsedStart.toISOString(),
        p_ends_at: null,
        p_reminder_minutes: reminderMinutes,
      });
      if (error) throw error;
      setModalVisible(false);
      setTitle("");
      setDescription("");
      setStartsAt(localDateTimeDefault());
      await load();
      Alert.alert(
        "Event created",
        reminderMinutes === 0
          ? "The event is saved. No reminder was requested."
          : `The event and a ${reminderMinutes}-minute reminder preference are saved. Scheduled device/push delivery still requires notification integration.`,
      );
    } catch (error) {
      Alert.alert(
        "Event not created",
        error instanceof Error ? error.message : "Please try again.",
      );
    } finally {
      setSaving(false);
    }
  }, [
    allowEvents,
    canViewRoom,
    description,
    isAdmin,
    load,
    reminderMinutes,
    roomId,
    startsAt,
    title,
  ]);

  const updateRsvp = useCallback(
    async (event: EventView, response: "going" | "maybe" | "not_going") => {
      if (!canViewRoom || !allowEvents) {
        Alert.alert(
          "RSVP unavailable",
          "Room events are disabled or you are no longer a participant.",
        );
        return;
      }
      setSaving(true);
      try {
        const { error } = await (supabase as any).rpc("set_room_event_rsvp", {
          p_event_id: event.id,
          p_response: response,
        });
        if (error) throw error;
        await load();
      } catch (error) {
        Alert.alert(
          "RSVP not saved",
          error instanceof Error ? error.message : "Please try again.",
        );
      } finally {
        setSaving(false);
      }
    },
    [allowEvents, canViewRoom, load],
  );

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: colors.background }]}>
      <View style={[styles.header, { borderBottomColor: colors.divider }]}>
        <Pressable onPress={() => router.back()} style={styles.iconButton}>
          <Ionicons name="chevron-back" size={24} color={colors.textPrimary} />
        </Pressable>
        <View style={{ flex: 1 }}>
          <Text style={[styles.title, { color: colors.textPrimary }]}>
            Room events
          </Text>
          <Text
            style={[styles.meta, { color: colors.textSecondary }]}
            numberOfLines={1}
          >
            {roomName}
          </Text>
        </View>
        {isAdmin && allowEvents ? (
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
        <Empty text="Join this room to view its events." colors={colors} />
      ) : !allowEvents ? (
        <Empty text="Room events are disabled in this room." colors={colors} />
      ) : events.length ? (
        <ScrollView contentContainerStyle={styles.list}>
          {events.map((event) => (
            <RoomEventCard
              key={event.id}
              event={event}
              colors={colors}
              disabled={saving}
              onRsvp={(selectedEvent, response) =>
                void updateRsvp(selectedEvent, response)
              }
            />
          ))}
        </ScrollView>
      ) : (
        <Empty text="No upcoming room events yet." colors={colors} />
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
            <View style={styles.sheetTop}>
              <Text style={[styles.sheetTitle, { color: colors.textPrimary }]}>
                Schedule a room event
              </Text>
              <Pressable onPress={() => setModalVisible(false)}>
                <Ionicons name="close" size={22} color={colors.textSecondary} />
              </Pressable>
            </View>
            <Text style={[styles.label, { color: colors.textPrimary }]}>
              Event title
            </Text>
            <TextInput
              value={title}
              onChangeText={setTitle}
              maxLength={160}
              placeholder="Community Q&A"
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
              Description (optional)
            </Text>
            <TextInput
              multiline
              value={description}
              onChangeText={setDescription}
              maxLength={1000}
              placeholder="What should attendees know?"
              placeholderTextColor={colors.textSecondary}
              style={[
                styles.input,
                styles.descriptionInput,
                {
                  backgroundColor: colors.background,
                  borderColor: colors.border,
                  color: colors.textPrimary,
                },
              ]}
            />
            <Text style={[styles.label, { color: colors.textPrimary }]}>
              Start date and time (your device's local time)
            </Text>
            <TextInput
              value={startsAt}
              onChangeText={setStartsAt}
              placeholder="YYYY-MM-DD HH:mm"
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
              Reminder preference
            </Text>
            <View style={styles.reminderChoices}>
              {[
                [0, "Off"],
                [5, "5 min"],
                [15, "15 min"],
                [30, "30 min"],
                [60, "1 hour"],
                [1440, "1 day"],
              ].map(([value, label]) => (
                <Pressable
                  key={String(value)}
                  onPress={() => setReminderMinutes(Number(value))}
                  style={[
                    styles.reminderChoice,
                    {
                      borderColor:
                        reminderMinutes === Number(value)
                          ? colors.primary
                          : colors.border,
                      backgroundColor:
                        reminderMinutes === Number(value)
                          ? `${colors.primary}18`
                          : colors.background,
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.reminderChoiceText,
                      {
                        color:
                          reminderMinutes === Number(value)
                            ? colors.primary
                            : colors.textSecondary,
                      },
                    ]}
                  >
                    {label}
                  </Text>
                </Pressable>
              ))}
            </View>
            <Text style={[styles.disclaimer, { color: colors.textSecondary }]}>
              This saves the reminder preference with the event. Actual
              scheduled local/push reminders require notification delivery
              integration.
            </Text>
            <Pressable
              disabled={saving}
              onPress={() => void createEvent()}
              style={[
                styles.primaryButton,
                { backgroundColor: colors.primary, opacity: saving ? 0.6 : 1 },
              ]}
            >
              {saving ? (
                <ActivityIndicator color="#FFFFFF" />
              ) : (
                <Ionicons name="calendar-outline" size={18} color="#FFFFFF" />
              )}
              <Text style={styles.primaryText}>Create event</Text>
            </Pressable>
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
        name="calendar-outline"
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
  meta: { fontSize: 12, marginTop: 3, lineHeight: 17 },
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
  dateBlock: { flexDirection: "row", alignItems: "center", gap: 7 },
  dateText: { fontSize: 12, fontWeight: "700" },
  dateTime: { marginLeft: "auto", fontSize: 12 },
  eventTitle: { fontSize: 16, fontWeight: "700" },
  description: { fontSize: 13, lineHeight: 19 },
  reminder: { flexDirection: "row", alignItems: "center", gap: 6 },
  rsvpRow: { flexDirection: "row", flexWrap: "wrap", gap: 7, marginTop: 3 },
  rsvpButton: {
    minHeight: 35,
    borderWidth: 1,
    borderRadius: 9,
    justifyContent: "center",
    paddingHorizontal: 10,
  },
  rsvpText: { fontSize: 11, fontWeight: "700" },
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
    padding: 20,
    paddingBottom: 30,
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    gap: 9,
    maxHeight: "92%",
  },
  sheetTop: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 6,
  },
  sheetTitle: { fontSize: 18, fontWeight: "700" },
  label: { fontSize: 13, fontWeight: "600", marginTop: 4 },
  input: {
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 11,
    fontSize: 14,
  },
  descriptionInput: { minHeight: 65, textAlignVertical: "top" },
  reminderChoices: { flexDirection: "row", flexWrap: "wrap", gap: 7 },
  reminderChoice: {
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderWidth: 1,
    borderRadius: 8,
  },
  reminderChoiceText: { fontSize: 11, fontWeight: "700" },
  disclaimer: { fontSize: 11, lineHeight: 16 },
  primaryButton: {
    minHeight: 46,
    borderRadius: 11,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    marginTop: 6,
  },
  primaryText: { fontSize: 14, fontWeight: "700", color: "#FFFFFF" },
});

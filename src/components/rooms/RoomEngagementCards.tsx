import React from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import type { ThemeColors } from "@/theme/colors";

type Row = Record<string, any>;

export type RoomPollData = Row & {
  id: string;
  question: string;
  created_at: string;
  ends_at?: string | null;
  is_closed?: boolean;
  allow_multiple?: boolean;
  options: Row[];
  votes: Row[];
};

export type RoomEventData = Row & {
  id: string;
  title: string;
  description?: string | null;
  starts_at: string;
  ends_at?: string | null;
  reminder_minutes?: number;
  status: string;
  rsvps: Row[];
  myResponse: string | null;
};

export function RoomPollCard({
  poll,
  colors,
  userId,
  isAdmin = false,
  disabled = false,
  onVote,
  onClose,
}: {
  poll: RoomPollData;
  colors: ThemeColors;
  userId: string | null;
  isAdmin?: boolean;
  disabled?: boolean;
  onVote: (poll: RoomPollData, option: Row) => void;
  onClose?: (poll: RoomPollData) => void;
}) {
  const totalVotes = poll.votes.length;
  const isClosed =
    Boolean(poll.is_closed) ||
    Boolean(poll.ends_at && new Date(poll.ends_at).getTime() <= Date.now());
  const myVotes = poll.votes
    .filter((vote) => vote.user_id === userId)
    .map((vote) => vote.option_id);

  return (
    <View
      style={[
        styles.card,
        { backgroundColor: colors.surface, borderColor: colors.divider },
      ]}
    >
      <View style={styles.cardHeader}>
        <View style={styles.kindHeading}>
          <Ionicons name="bar-chart-outline" size={17} color={colors.primary} />
          <Text style={[styles.kindLabel, { color: colors.primary }]}>
            POLL
          </Text>
        </View>
        <View
          style={[
            styles.pill,
            {
              backgroundColor: isClosed
                ? colors.background
                : `${colors.primary}18`,
            },
          ]}
        >
          <Text
            style={[
              styles.pillText,
              { color: isClosed ? colors.textSecondary : colors.primary },
            ]}
          >
            {isClosed ? "Closed" : "Open"}
          </Text>
        </View>
      </View>
      <Text style={[styles.question, { color: colors.textPrimary }]}>
        {poll.question}
      </Text>
      <Text style={[styles.meta, { color: colors.textSecondary }]}>
        {totalVotes} {totalVotes === 1 ? "vote" : "votes"} ·{" "}
        {poll.allow_multiple ? "Multiple choices allowed" : "Choose one"}
      </Text>
      {poll.options.map((option) => {
        const count = poll.votes.filter(
          (vote) => vote.option_id === option.id,
        ).length;
        const percent = totalVotes ? Math.round((count / totalVotes) * 100) : 0;
        const selected = myVotes.includes(option.id);
        return (
          <Pressable
            key={option.id}
            accessibilityRole="button"
            disabled={
              disabled ||
              isClosed ||
              Boolean(myVotes.length && !poll.allow_multiple && selected)
            }
            onPress={() => onVote(poll, option)}
            style={[
              styles.option,
              {
                borderColor: colors.border,
                backgroundColor: selected
                  ? `${colors.primary}12`
                  : colors.background,
                opacity: disabled || isClosed ? 0.7 : 1,
              },
            ]}
          >
            <View style={{ flex: 1, gap: 7 }}>
              <View style={styles.optionTitleRow}>
                <Text
                  style={[
                    styles.optionText,
                    { color: colors.textPrimary, flex: 1 },
                  ]}
                >
                  {selected ? "✓ " : ""}
                  {option.option_text}
                </Text>
                <Text
                  style={[styles.voteCount, { color: colors.textSecondary }]}
                >
                  {count} · {percent}%
                </Text>
              </View>
              <View
                style={[
                  styles.progressTrack,
                  { backgroundColor: colors.border },
                ]}
              >
                <View
                  style={[
                    styles.progress,
                    { width: `${percent}%`, backgroundColor: colors.primary },
                  ]}
                />
              </View>
            </View>
          </Pressable>
        );
      })}
      {isAdmin && !isClosed && onClose ? (
        <Pressable
          disabled={disabled}
          onPress={() => onClose(poll)}
          style={[
            styles.secondaryButton,
            { borderColor: colors.border, opacity: disabled ? 0.6 : 1 },
          ]}
        >
          <Ionicons
            name="lock-closed-outline"
            size={16}
            color={colors.textPrimary}
          />
          <Text
            style={[styles.secondaryButtonText, { color: colors.textPrimary }]}
          >
            Close poll
          </Text>
        </Pressable>
      ) : null}
      <Text style={[styles.time, { color: colors.textSecondary }]}>
        Created {new Date(poll.created_at).toLocaleString()}
      </Text>
    </View>
  );
}

export function RoomEventCard({
  event,
  colors,
  disabled = false,
  onRsvp,
}: {
  event: RoomEventData;
  colors: ThemeColors;
  disabled?: boolean;
  onRsvp: (
    event: RoomEventData,
    response: "going" | "maybe" | "not_going",
  ) => void;
}) {
  const date = new Date(event.starts_at);
  const isPast = date.getTime() <= Date.now() || event.status !== "scheduled";
  const rsvps = event.rsvps || [];
  const counts = {
    going: rsvps.filter((item) => item.response === "going").length,
    maybe: rsvps.filter((item) => item.response === "maybe").length,
    notGoing: rsvps.filter((item) => item.response === "not_going").length,
  };

  return (
    <View
      style={[
        styles.card,
        { backgroundColor: colors.surface, borderColor: colors.divider },
      ]}
    >
      <View style={styles.cardHeader}>
        <View style={styles.kindHeading}>
          <Ionicons name="calendar-outline" size={17} color={colors.primary} />
          <Text style={[styles.kindLabel, { color: colors.primary }]}>
            EVENT
          </Text>
        </View>
        <View
          style={[
            styles.pill,
            {
              backgroundColor: isPast
                ? colors.background
                : `${colors.primary}18`,
            },
          ]}
        >
          <Text
            style={[
              styles.pillText,
              { color: isPast ? colors.textSecondary : colors.primary },
            ]}
          >
            {event.status === "cancelled"
              ? "Cancelled"
              : isPast
                ? "Past event"
                : "Upcoming"}
          </Text>
        </View>
      </View>
      <View style={styles.dateBlock}>
        <Ionicons name="calendar-outline" size={21} color={colors.primary} />
        <Text style={[styles.dateText, { color: colors.primary }]}>
          {Number.isNaN(date.getTime())
            ? "Date pending"
            : date.toLocaleDateString([], {
                weekday: "short",
                month: "short",
                day: "numeric",
              })}
        </Text>
        <Text style={[styles.dateTime, { color: colors.textSecondary }]}>
          {Number.isNaN(date.getTime())
            ? ""
            : date.toLocaleTimeString([], {
                hour: "2-digit",
                minute: "2-digit",
              })}
        </Text>
      </View>
      <Text style={[styles.eventTitle, { color: colors.textPrimary }]}>
        {event.title}
      </Text>
      {event.description ? (
        <Text style={[styles.description, { color: colors.textSecondary }]}>
          {event.description}
        </Text>
      ) : null}
      {(event.reminder_minutes ?? 0) > 0 ? (
        <View style={styles.reminder}>
          <Ionicons
            name="notifications-outline"
            size={14}
            color={colors.textSecondary}
          />
          <Text style={[styles.meta, { color: colors.textSecondary }]}>
            {event.reminder_minutes === 1440
              ? "Reminder preference: 1 day before"
              : `Reminder preference: ${event.reminder_minutes} minutes before`}
          </Text>
        </View>
      ) : null}
      <Text style={[styles.meta, { color: colors.textSecondary }]}>
        {counts.going} going · {counts.maybe} maybe · {counts.notGoing} not
        going
      </Text>
      {!isPast ? (
        <View style={styles.rsvpRow}>
          <RsvpButton
            label={event.myResponse === "going" ? "✓ Going" : "Going"}
            selected={event.myResponse === "going"}
            color={colors.primary}
            colors={colors}
            disabled={disabled}
            onPress={() => onRsvp(event, "going")}
          />
          <RsvpButton
            label={event.myResponse === "maybe" ? "✓ Maybe" : "Maybe"}
            selected={event.myResponse === "maybe"}
            color={colors.primary}
            colors={colors}
            disabled={disabled}
            onPress={() => onRsvp(event, "maybe")}
          />
          <RsvpButton
            label={event.myResponse === "not_going" ? "✓ Can't go" : "Can't go"}
            selected={event.myResponse === "not_going"}
            color={colors.textSecondary}
            colors={colors}
            disabled={disabled}
            onPress={() => onRsvp(event, "not_going")}
          />
        </View>
      ) : (
        <Text style={[styles.meta, { color: colors.textSecondary }]}>
          {event.status === "cancelled" ? "Cancelled" : "Event time has passed"}
        </Text>
      )}
    </View>
  );
}

function RsvpButton({
  label,
  selected,
  onPress,
  disabled,
  color,
  colors,
}: {
  label: string;
  selected: boolean;
  onPress: () => void;
  disabled: boolean;
  color: string;
  colors: ThemeColors;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled}
      onPress={onPress}
      style={[
        styles.rsvpButton,
        {
          borderColor: selected ? color : colors.border,
          backgroundColor: selected ? `${color}15` : "transparent",
          opacity: disabled ? 0.5 : 1,
        },
      ]}
    >
      <Text
        style={[
          styles.rsvpText,
          { color: selected ? color : colors.textSecondary },
        ]}
      >
        {label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: {
    borderWidth: 1,
    borderRadius: 16,
    padding: 14,
    gap: 10,
    marginVertical: 4,
  },
  cardHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  kindHeading: { flexDirection: "row", alignItems: "center", gap: 6 },
  kindLabel: { fontSize: 10, fontWeight: "900", letterSpacing: 0.8 },
  question: { fontSize: 16, fontWeight: "800", lineHeight: 22 },
  pill: { paddingHorizontal: 8, paddingVertical: 4, borderRadius: 6 },
  pillText: { fontSize: 10, fontWeight: "700" },
  meta: { fontSize: 12, lineHeight: 17 },
  option: { borderWidth: 1, borderRadius: 11, padding: 11, marginTop: 1 },
  optionTitleRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    gap: 8,
    alignItems: "center",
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
  dateBlock: { flexDirection: "row", alignItems: "center", gap: 7 },
  dateText: { fontSize: 12, fontWeight: "700" },
  dateTime: { marginLeft: "auto", fontSize: 12 },
  eventTitle: { fontSize: 16, fontWeight: "800", lineHeight: 22 },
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
});

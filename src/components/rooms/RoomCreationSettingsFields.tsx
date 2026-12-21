import React from "react";
import {
  Pressable,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from "react-native";
import { themes, type ThemeColors } from "@/theme/colors";

type RoomOrigin = "general" | "individual";
export type RoomCreationSettings = {
  roomOrigin: RoomOrigin;
  joinApprovalRequired: boolean;
  adminsOnlyMessaging: boolean;
  allowLinks: boolean;
  allowVoiceCalls: boolean;
  allowVideoCalls: boolean;
  allowPolls: boolean;
  allowEvents: boolean;
  messagesPerMinute: number | null;
  spamWarningsBeforeRemoval: number;
  spamWindowMinutes: number;
};

export const DEFAULT_ROOM_CREATION_SETTINGS: RoomCreationSettings = {
  roomOrigin: "individual",
  joinApprovalRequired: false,
  adminsOnlyMessaging: false,
  allowLinks: true,
  allowVoiceCalls: true,
  allowVideoCalls: false,
  allowPolls: true,
  allowEvents: true,
  messagesPerMinute: 20,
  spamWarningsBeforeRemoval: 2,
  spamWindowMinutes: 10,
};

/** Use this object when inserting into public.rooms during room creation. */
export function buildRoomCreationSettingsInsert(
  settings: RoomCreationSettings,
  appAdminCanCreateGeneralRoom: boolean,
) {
  const origin: RoomOrigin =
    appAdminCanCreateGeneralRoom && settings.roomOrigin === "general"
      ? "general"
      : "individual";
  return {
    room_origin: origin,
    join_approval_required: settings.joinApprovalRequired,
    admins_only_messaging: settings.adminsOnlyMessaging,
    allow_links: origin === "general" ? false : settings.allowLinks,
    allow_voice_calls: settings.allowVoiceCalls,
    allow_video_calls: origin === "general" ? false : settings.allowVideoCalls,
    allow_polls: settings.allowPolls,
    allow_events: settings.allowEvents,
    messages_per_minute:
      settings.messagesPerMinute === null
        ? null
        : Math.max(
            1,
            Math.min(120, Math.round(settings.messagesPerMinute || 20)),
          ),
    spam_warnings_before_removal: Math.max(
      1,
      Math.min(5, Math.round(settings.spamWarningsBeforeRemoval || 2)),
    ),
    spam_window_minutes: Math.max(
      1,
      Math.min(1440, Math.round(settings.spamWindowMinutes || 10)),
    ),
  };
}

export default function RoomCreationSettingsFields({
  values,
  onChange,
  isAppAdmin = false,
  colors,
}: {
  values: RoomCreationSettings;
  onChange: (next: RoomCreationSettings) => void;
  isAppAdmin?: boolean;
  colors?: ThemeColors;
}) {
  const palette = colors ?? themes.electricAzure.light;
  const set = <K extends keyof RoomCreationSettings>(
    key: K,
    value: RoomCreationSettings[K],
  ) => onChange({ ...values, [key]: value });
  const isGeneral = isAppAdmin && values.roomOrigin === "general";
  const numeric = (
    key:
      "messagesPerMinute" | "spamWarningsBeforeRemoval" | "spamWindowMinutes",
    value: string,
  ) => {
    const limits =
      key === "messagesPerMinute"
        ? [1, 120, 20]
        : key === "spamWarningsBeforeRemoval"
          ? [1, 5, 2]
          : [1, 1440, 10];
    const next = value.replace(/[^0-9]/g, "");
    set(
      key,
      Math.max(limits[0], Math.min(limits[1], Number(next) || limits[2])),
    );
  };

  return (
    <View
      style={[
        styles.card,
        { backgroundColor: palette.surface, borderColor: palette.divider },
      ]}
    >
      <Text style={[styles.heading, { color: palette.textPrimary }]}>
        Room settings
      </Text>
      <Text style={[styles.help, { color: palette.textSecondary }]}>
        Choose how members join, send messages and use room features.
      </Text>
      {isAppAdmin ? (
        <SettingRow
          colors={palette}
          title="Create as General Room"
          description="App-owned default rooms. Links and video calls are always disabled."
          value={isGeneral}
          onChange={(value) =>
            onChange({
              ...values,
              roomOrigin: value ? "general" : "individual",
              allowLinks: value ? false : values.allowLinks,
              allowVideoCalls: value ? false : values.allowVideoCalls,
            })
          }
        />
      ) : null}
      <SettingRow
        colors={palette}
        title="Require admin approval"
        description="New members must be approved before joining."
        value={values.joinApprovalRequired}
        onChange={(value) => set("joinApprovalRequired", value)}
      />
      <SettingRow
        colors={palette}
        title="Admins only can send messages"
        description="Restrict posting to room admins."
        value={values.adminsOnlyMessaging}
        onChange={(value) => set("adminsOnlyMessaging", value)}
      />
      <SettingRow
        colors={palette}
        title="Allow links"
        description={
          isGeneral
            ? "Always disabled for General Rooms."
            : "Let members share URLs in this Individual Room."
        }
        value={!isGeneral && values.allowLinks}
        disabled={isGeneral}
        onChange={(value) => set("allowLinks", value)}
      />
      <SettingRow
        colors={palette}
        title="Allow voice calls"
        description="Let members request a voice call."
        value={values.allowVoiceCalls}
        onChange={(value) => set("allowVoiceCalls", value)}
      />
      <SettingRow
        colors={palette}
        title="Allow video calls"
        description={
          isGeneral
            ? "Always disabled for General Rooms."
            : "Let members request a video call."
        }
        value={!isGeneral && values.allowVideoCalls}
        disabled={isGeneral}
        onChange={(value) => set("allowVideoCalls", value)}
      />
      <SettingRow
        colors={palette}
        title="Allow polls"
        description="Allow admins to publish polls and voting."
        value={values.allowPolls}
        onChange={(value) => set("allowPolls", value)}
      />
      <SettingRow
        colors={palette}
        title="Allow room events"
        description="Allow admins to schedule room events."
        value={values.allowEvents}
        onChange={(value) => set("allowEvents", value)}
      />
      <RoomMessageRateLimitField
        colors={palette}
        value={values.messagesPerMinute}
        onChange={(value) => set("messagesPerMinute", value)}
      />
      <NumberField
        colors={palette}
        label="Repeated-message warnings before removal"
        value={values.spamWarningsBeforeRemoval}
        onChange={(value) => numeric("spamWarningsBeforeRemoval", value)}
      />
      <NumberField
        colors={palette}
        label="Repeated-message detection window (minutes)"
        value={values.spamWindowMinutes}
        onChange={(value) => numeric("spamWindowMinutes", value)}
      />
    </View>
  );
}

export function RoomMessageRateLimitField({
  colors,
  value,
  onChange,
  label = "Messages per member per minute",
}: {
  colors: ThemeColors;
  value: number | null;
  onChange: (value: number | null) => void;
  label?: string;
}) {
  const unlimited = value === null;
  const [inputValue, setInputValue] = React.useState(String(value ?? 20));
  React.useEffect(() => {
    if (value !== null) setInputValue(String(value));
  }, [value]);
  return (
    <View style={styles.rateField}>
      <Text style={[styles.label, { color: colors.textPrimary }]}>{label}</Text>
      <View style={styles.rateOptions}>
        {[
          { value: "limited", label: "Set limit" },
          { value: "unlimited", label: "Unlimited" },
        ].map((option) => {
          const selected =
            option.value === (unlimited ? "unlimited" : "limited");
          return (
            <Pressable
              key={option.value}
              accessibilityRole="button"
              accessibilityState={{ selected }}
              onPress={() =>
                onChange(option.value === "unlimited" ? null : (value ?? 20))
              }
              style={[
                styles.rateOption,
                {
                  backgroundColor: selected
                    ? colors.primary
                    : colors.background,
                  borderColor: selected ? colors.primary : colors.border,
                },
              ]}
            >
              <Text
                style={[
                  styles.rateOptionText,
                  { color: selected ? "#FFFFFF" : colors.textSecondary },
                ]}
              >
                {option.label}
              </Text>
            </Pressable>
          );
        })}
      </View>
      {unlimited ? (
        <Text style={[styles.help, { color: colors.textSecondary }]}>
          Members can send messages without a per-minute limit.
        </Text>
      ) : (
        <TextInput
          keyboardType="number-pad"
          value={inputValue}
          onChangeText={(text) => {
            const digits = text.replace(/[^0-9]/g, "");
            setInputValue(digits);
            if (digits)
              onChange(Math.max(1, Math.min(120, Number(digits) || 1)));
          }}
          onBlur={() => {
            if (!inputValue) {
              setInputValue("1");
              onChange(1);
            }
          }}
          style={[
            styles.input,
            {
              backgroundColor: colors.background,
              borderColor: colors.border,
              color: colors.textPrimary,
            },
          ]}
        />
      )}
    </View>
  );
}

function SettingRow({
  colors,
  title,
  description,
  value,
  onChange,
  disabled = false,
}: {
  colors: ThemeColors;
  title: string;
  description: string;
  value: boolean;
  onChange: (value: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <View style={[styles.settingRow, { borderBottomColor: colors.divider }]}>
      <View style={styles.settingText}>
        <Text style={[styles.label, { color: colors.textPrimary }]}>
          {title}
        </Text>
        <Text style={[styles.help, { color: colors.textSecondary }]}>
          {description}
        </Text>
      </View>
      <Switch
        value={value}
        disabled={disabled}
        onValueChange={onChange}
        trackColor={{ false: colors.border, true: colors.primary }}
      />
    </View>
  );
}
function NumberField({
  colors,
  label,
  value,
  onChange,
}: {
  colors: ThemeColors;
  label: string;
  value: number;
  onChange: (value: string) => void;
}) {
  return (
    <View style={styles.numberField}>
      <Text style={[styles.label, { color: colors.textPrimary }]}>{label}</Text>
      <TextInput
        keyboardType="number-pad"
        value={String(value)}
        onChangeText={onChange}
        style={[
          styles.input,
          {
            backgroundColor: colors.background,
            borderColor: colors.border,
            color: colors.textPrimary,
          },
        ]}
      />
    </View>
  );
}
const styles = StyleSheet.create({
  card: { borderWidth: 1, borderRadius: 15, padding: 14, gap: 10 },
  heading: { fontSize: 16, fontWeight: "700" },
  help: { fontSize: 12, lineHeight: 18 },
  settingRow: {
    minHeight: 58,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingVertical: 7,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  settingText: { flex: 1, gap: 3 },
  label: { fontSize: 13, fontWeight: "600" },
  rateField: { gap: 7, marginTop: 4 },
  rateOptions: { flexDirection: "row", gap: 8 },
  rateOption: {
    minHeight: 38,
    paddingHorizontal: 14,
    borderRadius: 9,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  rateOptionText: { fontSize: 12, fontWeight: "700" },
  numberField: { gap: 7, marginTop: 4 },
  input: {
    borderWidth: 1,
    borderRadius: 9,
    minHeight: 42,
    paddingHorizontal: 11,
    paddingVertical: 8,
    fontSize: 14,
  },
});

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Constants from "expo-constants";
import {
  ActivityIndicator,
  Alert,
  Image,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Switch,
  TextInput,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { router, useLocalSearchParams } from "expo-router";

import { useAuth } from "@/features/auth/AuthProvider";
import {
  changeCurrentAccountPassword,
  sendPasswordRecoveryCode,
  verifyRecoveryCodeAndSetPassword,
  validatePasswordPair,
} from "@/features/auth/accountSecurity";
import { supabase } from "@/lib/supabase";
import {
  cacheRecord,
  getCachedRecord,
  getOfflinePreference,
  setOfflinePreference,
} from "@/lib/offline/cache-manager";
import {
  getOfflineNetworkState,
  subscribeToOfflineNetwork,
} from "@/lib/offline/network";
import { enqueueOfflineOperation } from "@/lib/offline/sync-queue";
import {
  registerOfflineSyncHandler,
  runOfflineSyncCycle,
} from "@/lib/offline/sync-engine";
import {
  getStoredMedia,
  persistMediaForOffline,
} from "@/lib/offline/media-storage";
import {
  THEME_OPTIONS,
  getThemeColors,
  type ThemeColors,
  type ColorMode,
} from "@/theme/colors";
import {
  getOrCreateUserSettings,
  updateUserSettings,
  type UserSettings,
  type UserSettingsPatch,
  type VisibilityMode,
} from "@/features/settings/userSettings";

type BlockedAccount = {
  id: string;
  name: string;
  username: string;
  avatar: string | null;
};
type FollowRequest = {
  id: string;
  requester_id: string;
  created_at: string;
  name: string;
  username: string;
  avatar: string | null;
};
type Interest = { id: string; name: string; description?: string | null };
type ManagedOrganizationPrivacy = {
  id: string;
  name: string;
  allow_video_downloads: boolean;
};
type MentionTagPrivacyMode = "anyone" | "followers" | "nobody";
type MessagePrivacyMode = "everyone" | "followers" | "following";
type TimeFormatPreference = "12h" | "24h";

type ContentPrivacySnapshot = {
  showLikesPublicly: boolean;
  allowVideoDownloads: boolean;
  allowMentionsFrom: MentionTagPrivacyMode;
  allowTagsFrom: MentionTagPrivacyMode;
  messagePrivacy: MessagePrivacyMode;
  managedOrganizations: ManagedOrganizationPrivacy[];
};

type InterestsSnapshot = {
  interests: Interest[];
  selectedInterestIds: string[];
};

const SETTINGS_DETAIL_NAMESPACE = "settings_detail_v1";
const SETTINGS_DETAIL_KEYS = {
  settings: "user-settings",
  contentPrivacy: "content-privacy",
  messagePrivacy: "message-privacy",
  blocked: "blocked-accounts",
  requests: "follow-requests",
  interests: "content-preferences",
  reports: "my-reports",
} as const;

function isExpoGoRuntime(): boolean {
  return Constants.appOwnership === "expo";
}

async function readSettingsSnapshot<T>(
  userId: string,
  key: string,
): Promise<T | null> {
  if (isExpoGoRuntime()) return null;
  try {
    const record = await getCachedRecord<T>(
      userId,
      SETTINGS_DETAIL_NAMESPACE,
      key,
    );
    return record?.data ?? null;
  } catch (error) {
    console.warn(
      "[1Go Settings] Could not read offline settings snapshot:",
      error,
    );
    return null;
  }
}

async function writeSettingsSnapshot<T>(
  userId: string,
  key: string,
  value: T,
): Promise<void> {
  if (isExpoGoRuntime()) return;
  try {
    await cacheRecord(userId, SETTINGS_DETAIL_NAMESPACE, key, value);
  } catch (error) {
    console.warn(
      "[1Go Settings] Could not persist offline settings snapshot:",
      error,
    );
  }
}

let settingsOperationSequence = 0;
async function queueSettingsOperation(
  userId: string,
  operation: string,
  entityId: string,
  payload: Record<string, unknown>,
): Promise<void> {
  if (isExpoGoRuntime()) {
    throw new Error(
      "Offline changes to Settings require the SQLCipher-enabled 1Go app build. Expo Go cannot store these changes securely.",
    );
  }
  settingsOperationSequence += 1;
  await enqueueOfflineOperation(userId, {
    operation,
    entityType: "setting",
    entityId,
    idempotencyId: `${operation}:${entityId}:${Date.now()}:${settingsOperationSequence}`,
    payload,
  });
}

async function assertOfflineSettingsAccount(userId: string): Promise<void> {
  const { data, error } = await supabase.auth.getSession();
  if (error) throw error;
  if (!data.session?.user?.id || data.session.user.id !== userId) {
    throw new Error(
      "The active account changed before this setting could synchronize.",
    );
  }
}

const PROFILE_SETTINGS_FIELDS = new Set([
  "allow_mentions_from",
  "allow_tags_from",
  "message_privacy",
  "message_privacy_migrated",
  "show_likes_publicly",
  "allow_video_downloads",
]);

let settingsSyncHandlersRegistered = false;
function registerSettingsSyncHandlers(): void {
  if (settingsSyncHandlersRegistered) return;
  settingsSyncHandlersRegistered = true;

  registerOfflineSyncHandler(
    "settings.user-settings.patch",
    async ({ userId, operation }) => {
      await assertOfflineSettingsAccount(userId);
      const payload = operation.payload as { patch?: UserSettingsPatch };
      if (!payload?.patch || typeof payload.patch !== "object")
        throw new Error("Invalid queued settings update.");
      await updateUserSettings(userId, payload.patch);
    },
  );

  registerOfflineSyncHandler(
    "settings.profile.patch",
    async ({ userId, operation }) => {
      await assertOfflineSettingsAccount(userId);
      const payload = operation.payload as { patch?: Record<string, unknown> };
      const patch = payload?.patch ?? {};
      const safePatch = Object.fromEntries(
        Object.entries(patch).filter(([key]) =>
          PROFILE_SETTINGS_FIELDS.has(key),
        ),
      );
      if (!Object.keys(safePatch).length)
        throw new Error("The queued profile setting is not supported.");
      const { error } = await (supabase as any)
        .from("profiles")
        .update(safePatch)
        .eq("id", userId);
      if (error) throw error;
      if (typeof safePatch.message_privacy === "string") {
        try {
          await updateUserSettings(userId, {
            message_privacy: safePatch.message_privacy,
          } as UserSettingsPatch);
        } catch (error) {
          console.warn(
            "[1Go Settings] Message privacy mirror could not be synchronized:",
            error,
          );
        }
      }
    },
  );

  registerOfflineSyncHandler(
    "settings.organization-video.patch",
    async ({ userId, operation }) => {
      await assertOfflineSettingsAccount(userId);
      const payload = operation.payload as {
        organizationId?: string;
        value?: boolean;
      };
      if (!payload.organizationId || typeof payload.value !== "boolean")
        throw new Error("Invalid organization privacy update.");
      const { error } = await (supabase as any)
        .from("organizations")
        .update({ allow_video_downloads: payload.value })
        .eq("id", payload.organizationId)
        .eq("owner_id", userId);
      if (error) throw error;
    },
  );

  registerOfflineSyncHandler(
    "settings.time-format.patch",
    async ({ userId, operation }) => {
      await assertOfflineSettingsAccount(userId);
      const payload = operation.payload as { value?: TimeFormatPreference };
      if (payload.value !== "12h" && payload.value !== "24h")
        throw new Error("Invalid time format preference.");
      const { data, error: userError } = await supabase.auth.getUser();
      if (userError) throw userError;
      const { error } = await supabase.auth.updateUser({
        data: {
          ...(data.user?.user_metadata ?? {}),
          time_format: payload.value,
        },
      });
      if (error) throw error;
    },
  );

  registerOfflineSyncHandler(
    "settings.interest.set",
    async ({ userId, operation }) => {
      await assertOfflineSettingsAccount(userId);
      const payload = operation.payload as {
        interestId?: string;
        selected?: boolean;
      };
      if (!payload.interestId || typeof payload.selected !== "boolean")
        throw new Error("Invalid interest update.");
      if (payload.selected) {
        const existing = await supabase
          .from("user_interests")
          .select("interest_id")
          .eq("user_id", userId)
          .eq("interest_id", payload.interestId)
          .maybeSingle();
        if (existing.error) throw existing.error;
        if (!existing.data) {
          const inserted = await supabase
            .from("user_interests")
            .insert({ user_id: userId, interest_id: payload.interestId });
          if (inserted.error && inserted.error.code !== "23505")
            throw inserted.error;
        }
      } else {
        const deleted = await supabase
          .from("user_interests")
          .delete()
          .eq("user_id", userId)
          .eq("interest_id", payload.interestId);
        if (deleted.error) throw deleted.error;
      }
    },
  );
}

registerSettingsSyncHandlers();

async function persistSettingsAvatars<
  T extends { id: string; avatar: string | null },
>(userId: string, kind: string, items: T[]): Promise<T[]> {
  if (isExpoGoRuntime()) return items;
  return Promise.all(
    items.map(async (item, index) => {
      if (index >= 30 || !item.avatar || !/^https?:\/\//i.test(item.avatar))
        return item;
      try {
        const existing = await getStoredMedia(
          userId,
          `settings:${kind}:${item.id}`,
        );
        const stored =
          existing ??
          (await persistMediaForOffline(userId, {
            mediaKey: `settings:${kind}:${item.id}`,
            uri: item.avatar,
            mimeType: "image/jpeg",
          }));
        return { ...item, avatar: stored.localUri };
      } catch {
        return item;
      }
    }),
  );
}

const mentionTagPrivacyOptions: {
  value: MentionTagPrivacyMode;
  label: string;
  description: string;
}[] = [
  {
    value: "anyone",
    label: "Everyone",
    description: "Anyone on 1Go can mention or tag you.",
  },
  {
    value: "followers",
    label: "People who follow me",
    description: "Only accounts that follow you can mention or tag you.",
  },
  {
    value: "nobody",
    label: "Nobody",
    description: "Other accounts cannot mention or tag you.",
  },
];

const visibilityOptions: {
  value: VisibilityMode;
  label: string;
  description: string;
}[] = [
  {
    value: "everyone",
    label: "Everyone",
    description: "Anyone on 1Go can see this information.",
  },
  {
    value: "followers",
    label: "Followers",
    description: "Only people who follow you can see it.",
  },
  {
    value: "only_me",
    label: "Only me",
    description: "Keep this information visible only to you.",
  },
];

function titleFor(section: string) {
  const titles: Record<string, string> = {
    "profile-visibility": "Profile visibility",
    "messages-privacy": "Messages privacy",
    "last-seen-online": "Last seen & online",
    "blocked-accounts": "Blocked accounts",
    "follow-requests": "Follow requests",
    "notification-preferences": "Notification preferences",
    "safety-center": "Safety center",
    "my-reports": "My reports",
    "content-preferences": "Content preferences",
    "email-sign-in": "Login & security",
    appearance: "Appearance",
    "time-format": "Time format",
    "data-export": "Download your information",
    "account-actions": "Account status",
    terms: "Terms of Service",
    "privacy-policy": "Privacy Policy",
    about: "About 1Go",
  };
  return titles[section] || "Settings";
}

function OptionRow({
  title,
  description,
  selected,
  onPress,
  colors,
}: {
  title: string;
  description: string;
  selected: boolean;
  onPress: () => void;
  colors: ThemeColors;
}) {
  return (
    <TouchableOpacity
      activeOpacity={0.72}
      onPress={onPress}
      style={[
        styles.optionRow,
        {
          backgroundColor: colors.surface,
          borderColor: selected ? colors.primary : colors.divider,
        },
      ]}
    >
      <View style={styles.optionText}>
        <Text style={[styles.optionTitle, { color: colors.textPrimary }]}>
          {title}
        </Text>
        <Text
          style={[styles.optionDescription, { color: colors.textSecondary }]}
        >
          {description}
        </Text>
      </View>
      <Ionicons
        name={selected ? "radio-button-on" : "radio-button-off"}
        size={21}
        color={selected ? colors.primary : colors.textSecondary}
      />
    </TouchableOpacity>
  );
}

function SwitchRow({
  title,
  subtitle,
  value,
  onChange,
  colors,
}: {
  title: string;
  subtitle: string;
  value: boolean;
  onChange: (value: boolean) => void;
  colors: ThemeColors;
}) {
  return (
    <View
      style={[
        styles.switchRow,
        { backgroundColor: colors.surface, borderColor: colors.divider },
      ]}
    >
      <View style={styles.optionText}>
        <Text style={[styles.optionTitle, { color: colors.textPrimary }]}>
          {title}
        </Text>
        <Text
          style={[styles.optionDescription, { color: colors.textSecondary }]}
        >
          {subtitle}
        </Text>
      </View>
      <Switch
        value={value}
        onValueChange={onChange}
        trackColor={{ false: colors.disabledBackground, true: colors.primary }}
        thumbColor="#FFFFFF"
      />
    </View>
  );
}

function InfoCard({
  children,
  colors,
}: {
  children: React.ReactNode;
  colors: ThemeColors;
}) {
  return (
    <View
      style={[
        styles.infoCard,
        { backgroundColor: colors.surface, borderColor: colors.divider },
      ]}
    >
      {children}
    </View>
  );
}

function PrimaryAction({
  label,
  loading,
  disabled,
  onPress,
  colors,
}: {
  label: string;
  loading: boolean;
  disabled?: boolean;
  onPress: () => void;
  colors: ThemeColors;
}) {
  return (
    <TouchableOpacity
      activeOpacity={0.82}
      disabled={disabled || loading}
      onPress={onPress}
      style={[
        styles.primaryAction,
        {
          backgroundColor: colors.primary,
          opacity: disabled || loading ? 0.58 : 1,
        },
      ]}
    >
      {loading ? (
        <ActivityIndicator color="#FFFFFF" size="small" />
      ) : (
        <Text style={styles.primaryActionLabel}>{label}</Text>
      )}
    </TouchableOpacity>
  );
}

export default function SettingsDetailScreen() {
  const params = useLocalSearchParams<{ section?: string | string[] }>();
  const sectionValue = Array.isArray(params.section)
    ? params.section[0]
    : params.section;
  const section = sectionValue || "";
  const {
    session,
    colors,
    themeName,
    themeMode,
    setThemePreferences,
    refreshSession,
  } = useAuth();
  const userId = session?.userId ?? null;

  const [settings, setSettings] = useState<UserSettings | null>(null);
  const [timeFormat, setTimeFormat] = useState<TimeFormatPreference>("12h");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [isOnline, setIsOnline] = useState(true);
  const [hasContentPrivacySnapshot, setHasContentPrivacySnapshot] =
    useState(false);
  const [hasMessagePrivacySnapshot, setHasMessagePrivacySnapshot] =
    useState(false);
  const [hasBlockedSnapshot, setHasBlockedSnapshot] = useState(false);
  const [hasRequestsSnapshot, setHasRequestsSnapshot] = useState(false);
  const [hasInterestsSnapshot, setHasInterestsSnapshot] = useState(false);
  const [hasReportsSnapshot, setHasReportsSnapshot] = useState(false);
  const [blocked, setBlocked] = useState<BlockedAccount[]>([]);
  const [requests, setRequests] = useState<FollowRequest[]>([]);
  const [interests, setInterests] = useState<Interest[]>([]);
  const [selectedInterests, setSelectedInterests] = useState<Set<string>>(
    new Set(),
  );
  const [reports, setReports] = useState<any[]>([]);
  const [actionBusyId, setActionBusyId] = useState<string | null>(null);
  // These privacy controls are stored on profiles so the feed, profile pages,
  // post composer and server-side permission checks all read one source of truth.
  const [showLikesPublicly, setShowLikesPublicly] = useState(true);
  const [allowVideoDownloads, setAllowVideoDownloads] = useState(true);
  const [allowMentionsFrom, setAllowMentionsFrom] =
    useState<MentionTagPrivacyMode>("anyone");
  const [allowTagsFrom, setAllowTagsFrom] =
    useState<MentionTagPrivacyMode>("anyone");
  const [messagePrivacy, setMessagePrivacy] =
    useState<MessagePrivacyMode>("everyone");
  const [managedOrganizations, setManagedOrganizations] = useState<
    ManagedOrganizationPrivacy[]
  >([]);

  // Password changes are separate from registration and first-time password
  // creation. The current password is verified by Supabase Auth.
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmNewPassword, setConfirmNewPassword] = useState("");
  const [recoveryMode, setRecoveryMode] = useState(false);
  const [recoveryOtp, setRecoveryOtp] = useState("");
  const [recoveryPassword, setRecoveryPassword] = useState("");
  const [recoveryPasswordConfirm, setRecoveryPasswordConfirm] = useState("");
  const [securityBusy, setSecurityBusy] = useState(false);

  const loadSettings = useCallback(async () => {
    if (!userId) {
      setLoading(false);
      return;
    }
    const cached = await readSettingsSnapshot<UserSettings>(
      userId,
      SETTINGS_DETAIL_KEYS.settings,
    );
    if (cached) setSettings(cached);

    const network = await getOfflineNetworkState();
    setIsOnline(network.isOnline);
    if (!network.isOnline) return;

    try {
      const value = await getOrCreateUserSettings(userId);
      setSettings(value);
      await writeSettingsSnapshot(userId, SETTINGS_DETAIL_KEYS.settings, value);
    } catch (error) {
      if (cached) {
        console.warn(
          "[1Go Settings] Using cached settings after refresh failed:",
          error,
        );
        return;
      }
      console.error(
        "[1Go Settings] No previously cached detail settings are available:",
        error,
      );
      setSettings(null);
    }
  }, [userId]);

  const loadTimeFormat = useCallback(async () => {
    if (!userId) return;
    if (!isExpoGoRuntime()) {
      const cached = await getOfflinePreference<TimeFormatPreference>(
        userId,
        "settings.timeFormat",
        "12h",
      );
      setTimeFormat(cached === "24h" ? "24h" : "12h");
    }
    const network = await getOfflineNetworkState();
    setIsOnline(network.isOnline);
    if (!network.isOnline) return;

    const { data, error } = await supabase.auth.getUser();
    if (error) throw error;
    const value: TimeFormatPreference =
      data.user?.user_metadata?.time_format === "24h" ? "24h" : "12h";
    setTimeFormat(value);
    if (!isExpoGoRuntime())
      await setOfflinePreference(userId, "settings.timeFormat", value);
  }, [userId]);

  const applyContentPrivacySnapshot = useCallback(
    (snapshot: ContentPrivacySnapshot) => {
      setShowLikesPublicly(snapshot.showLikesPublicly !== false);
      setAllowVideoDownloads(snapshot.allowVideoDownloads !== false);
      setAllowMentionsFrom(snapshot.allowMentionsFrom || "anyone");
      setAllowTagsFrom(snapshot.allowTagsFrom || "anyone");
      setMessagePrivacy(snapshot.messagePrivacy || "everyone");
      setManagedOrganizations(snapshot.managedOrganizations ?? []);
    },
    [],
  );

  const loadContentPrivacy = useCallback(async () => {
    if (!userId) return;
    const cached = await readSettingsSnapshot<ContentPrivacySnapshot>(
      userId,
      SETTINGS_DETAIL_KEYS.contentPrivacy,
    );
    if (cached) {
      applyContentPrivacySnapshot(cached);
      setHasContentPrivacySnapshot(true);
    }

    const network = await getOfflineNetworkState();
    setIsOnline(network.isOnline);
    if (!network.isOnline) return;

    const [profileResult, organizationResult] = await Promise.all([
      (supabase as any)
        .from("profiles")
        .select(
          "show_likes_publicly, allow_video_downloads, allow_mentions_from, allow_tags_from, message_privacy",
        )
        .eq("id", userId)
        .maybeSingle(),
      (supabase as any)
        .from("organizations")
        .select("id, name, allow_video_downloads")
        .eq("owner_id", userId)
        .order("name", { ascending: true }),
    ]);

    if (profileResult.error || organizationResult.error) {
      const error = profileResult.error || organizationResult.error;
      if (cached) {
        console.warn(
          "[1Go Settings] Using cached privacy controls after refresh failed:",
          error,
        );
        return;
      }
      throw error;
    }

    const profile = profileResult.data ?? {};
    const snapshot: ContentPrivacySnapshot = {
      showLikesPublicly: profile.show_likes_publicly !== false,
      allowVideoDownloads: profile.allow_video_downloads !== false,
      allowMentionsFrom:
        profile.allow_mentions_from === "followers" ||
        profile.allow_mentions_from === "nobody"
          ? profile.allow_mentions_from
          : "anyone",
      allowTagsFrom:
        profile.allow_tags_from === "followers" ||
        profile.allow_tags_from === "nobody"
          ? profile.allow_tags_from
          : "anyone",
      messagePrivacy:
        profile.message_privacy === "followers" ||
        profile.message_privacy === "following"
          ? profile.message_privacy
          : "everyone",
      managedOrganizations: ((organizationResult.data ?? []) as any[]).map(
        (organization) => ({
          id: String(organization.id),
          name: String(organization.name || "Organization"),
          allow_video_downloads: organization.allow_video_downloads !== false,
        }),
      ),
    };
    applyContentPrivacySnapshot(snapshot);
    setHasContentPrivacySnapshot(true);
    await writeSettingsSnapshot(
      userId,
      SETTINGS_DETAIL_KEYS.contentPrivacy,
      snapshot,
    );
  }, [applyContentPrivacySnapshot, userId]);

  const persistContentPrivacyPatch = useCallback(
    async (patch: Partial<ContentPrivacySnapshot>) => {
      if (!userId) return;
      const current = await readSettingsSnapshot<ContentPrivacySnapshot>(
        userId,
        SETTINGS_DETAIL_KEYS.contentPrivacy,
      );
      const base: ContentPrivacySnapshot = current ?? {
        showLikesPublicly,
        allowVideoDownloads,
        allowMentionsFrom,
        allowTagsFrom,
        messagePrivacy,
        managedOrganizations,
      };
      await writeSettingsSnapshot(userId, SETTINGS_DETAIL_KEYS.contentPrivacy, {
        ...base,
        ...patch,
      });
    },
    [
      allowMentionsFrom,
      allowTagsFrom,
      allowVideoDownloads,
      managedOrganizations,
      messagePrivacy,
      showLikesPublicly,
      userId,
    ],
  );

  const updateProfileInteractionPrivacy = useCallback(
    async (
      field: "allow_mentions_from" | "allow_tags_from",
      value: MentionTagPrivacyMode,
    ) => {
      if (!userId) return;
      const previous =
        field === "allow_mentions_from" ? allowMentionsFrom : allowTagsFrom;
      if (field === "allow_mentions_from") setAllowMentionsFrom(value);
      else setAllowTagsFrom(value);
      setSaving(true);
      try {
        const network = await getOfflineNetworkState();
        setIsOnline(network.isOnline);
        if (network.isOnline) {
          const { error } = await (supabase as any)
            .from("profiles")
            .update({ [field]: value })
            .eq("id", userId);
          if (error) throw error;
        } else {
          await queueSettingsOperation(
            userId,
            "settings.profile.patch",
            field,
            { patch: { [field]: value } },
          );
        }
        await persistContentPrivacyPatch(
          field === "allow_mentions_from"
            ? { allowMentionsFrom: value }
            : { allowTagsFrom: value },
        );
      } catch (error) {
        if (field === "allow_mentions_from") setAllowMentionsFrom(previous);
        else setAllowTagsFrom(previous);
        Alert.alert(
          "Could not save privacy setting",
          error instanceof Error ? error.message : "Please try again.",
        );
      } finally {
        setSaving(false);
      }
    },
    [allowMentionsFrom, allowTagsFrom, persistContentPrivacyPatch, userId],
  );

  const loadMessagePrivacy = useCallback(async () => {
    if (!userId) return;
    const cached = await readSettingsSnapshot<{
      messagePrivacy: MessagePrivacyMode;
      migrated?: boolean;
    }>(userId, SETTINGS_DETAIL_KEYS.messagePrivacy);
    if (cached?.messagePrivacy) {
      setMessagePrivacy(cached.messagePrivacy);
      setHasMessagePrivacySnapshot(true);
    }

    const network = await getOfflineNetworkState();
    setIsOnline(network.isOnline);
    if (!network.isOnline) {
      if (!cached) {
        const legacy = await readSettingsSnapshot<UserSettings>(
          userId,
          SETTINGS_DETAIL_KEYS.settings,
        );
        if (legacy?.message_privacy) {
          setMessagePrivacy(legacy.message_privacy);
          setHasMessagePrivacySnapshot(true);
        }
      }
      return;
    }

    const [profileResult, legacySettings] = await Promise.all([
      (supabase as any)
        .from("profiles")
        .select("message_privacy, message_privacy_migrated")
        .eq("id", userId)
        .maybeSingle(),
      getOrCreateUserSettings(userId).catch((error) => {
        console.warn(
          "[1Go Settings] Could not read legacy message privacy preference:",
          error,
        );
        return null;
      }),
    ]);
    if (profileResult.error) {
      if (cached) return;
      throw profileResult.error;
    }

    const storedValue = profileResult.data?.message_privacy;
    const isValidStoredValue =
      storedValue === "everyone" ||
      storedValue === "followers" ||
      storedValue === "following";
    let nextValue: MessagePrivacyMode = isValidStoredValue
      ? storedValue
      : "everyone";
    if (profileResult.data?.message_privacy_migrated !== true) {
      const legacyValue = legacySettings?.message_privacy;
      const importedValue: MessagePrivacyMode =
        legacyValue === "followers" ||
        legacyValue === "following" ||
        legacyValue === "everyone"
          ? legacyValue
          : nextValue;
      const { error } = await (supabase as any)
        .from("profiles")
        .update({
          message_privacy: importedValue,
          message_privacy_migrated: true,
        })
        .eq("id", userId);
      if (error) throw error;
      nextValue = importedValue;
    }
    setMessagePrivacy(nextValue);
    setHasMessagePrivacySnapshot(true);
    await writeSettingsSnapshot(userId, SETTINGS_DETAIL_KEYS.messagePrivacy, {
      messagePrivacy: nextValue,
      migrated: true,
    });
  }, [userId]);

  const updateMessagePrivacy = useCallback(
    async (value: MessagePrivacyMode) => {
      if (!userId) return;
      const previous = messagePrivacy;
      setMessagePrivacy(value);
      setSaving(true);
      try {
        const network = await getOfflineNetworkState();
        setIsOnline(network.isOnline);
        if (network.isOnline) {
          const { error } = await (supabase as any)
            .from("profiles")
            .update({ message_privacy: value, message_privacy_migrated: true })
            .eq("id", userId);
          if (error) throw error;
          try {
            const saved = await updateUserSettings(userId, {
              message_privacy: value,
            } as UserSettingsPatch);
            setSettings(saved);
            await writeSettingsSnapshot(
              userId,
              SETTINGS_DETAIL_KEYS.settings,
              saved,
            );
          } catch (legacyError) {
            console.warn(
              "[1Go Settings] Legacy message privacy mirror could not be updated:",
              legacyError,
            );
          }
        } else {
          await queueSettingsOperation(
            userId,
            "settings.profile.patch",
            "message_privacy",
            {
              patch: { message_privacy: value, message_privacy_migrated: true },
            },
          );
          if (settings) {
            const nextSettings = { ...settings, message_privacy: value };
            setSettings(nextSettings);
            await writeSettingsSnapshot(
              userId,
              SETTINGS_DETAIL_KEYS.settings,
              nextSettings,
            );
          }
        }
        await writeSettingsSnapshot(
          userId,
          SETTINGS_DETAIL_KEYS.messagePrivacy,
          { messagePrivacy: value, migrated: true },
        );
        await persistContentPrivacyPatch({ messagePrivacy: value });
      } catch (error) {
        setMessagePrivacy(previous);
        Alert.alert(
          "Could not save message privacy",
          error instanceof Error ? error.message : "Please try again.",
        );
      } finally {
        setSaving(false);
      }
    },
    [messagePrivacy, persistContentPrivacyPatch, settings, userId],
  );

  const updateContentPrivacy = useCallback(
    async (
      field: "show_likes_publicly" | "allow_video_downloads",
      value: boolean,
    ) => {
      if (!userId) return;
      const previous =
        field === "show_likes_publicly"
          ? showLikesPublicly
          : allowVideoDownloads;
      if (field === "show_likes_publicly") setShowLikesPublicly(value);
      else setAllowVideoDownloads(value);
      setSaving(true);
      try {
        const network = await getOfflineNetworkState();
        setIsOnline(network.isOnline);
        if (network.isOnline) {
          const { error } = await (supabase as any)
            .from("profiles")
            .update({ [field]: value })
            .eq("id", userId);
          if (error) throw error;
        } else {
          await queueSettingsOperation(
            userId,
            "settings.profile.patch",
            field,
            { patch: { [field]: value } },
          );
        }
        await persistContentPrivacyPatch(
          field === "show_likes_publicly"
            ? { showLikesPublicly: value }
            : { allowVideoDownloads: value },
        );
      } catch (error) {
        if (field === "show_likes_publicly") setShowLikesPublicly(previous);
        else setAllowVideoDownloads(previous);
        Alert.alert(
          "Could not save privacy setting",
          error instanceof Error ? error.message : "Please try again.",
        );
      } finally {
        setSaving(false);
      }
    },
    [
      allowVideoDownloads,
      persistContentPrivacyPatch,
      showLikesPublicly,
      userId,
    ],
  );

  const updateOrganizationVideoPrivacy = useCallback(
    async (organizationId: string, value: boolean) => {
      if (!userId) return;
      const previous = managedOrganizations;
      const next = managedOrganizations.map((organization) =>
        organization.id === organizationId
          ? { ...organization, allow_video_downloads: value }
          : organization,
      );
      setManagedOrganizations(next);
      setSaving(true);
      try {
        const network = await getOfflineNetworkState();
        setIsOnline(network.isOnline);
        if (network.isOnline) {
          const { error } = await (supabase as any)
            .from("organizations")
            .update({ allow_video_downloads: value })
            .eq("id", organizationId)
            .eq("owner_id", userId);
          if (error) throw error;
        } else {
          await queueSettingsOperation(
            userId,
            "settings.organization-video.patch",
            organizationId,
            { organizationId, value },
          );
        }
        await persistContentPrivacyPatch({ managedOrganizations: next });
      } catch (error) {
        setManagedOrganizations(previous);
        Alert.alert(
          "Could not save organization setting",
          error instanceof Error ? error.message : "Please try again.",
        );
      } finally {
        setSaving(false);
      }
    },
    [managedOrganizations, persistContentPrivacyPatch, userId],
  );

  const loadBlocked = useCallback(async () => {
    if (!userId) return;
    const cached = await readSettingsSnapshot<BlockedAccount[]>(
      userId,
      SETTINGS_DETAIL_KEYS.blocked,
    );
    if (cached) {
      setBlocked(cached);
      setHasBlockedSnapshot(true);
    }
    const network = await getOfflineNetworkState();
    setIsOnline(network.isOnline);
    if (!network.isOnline) return;

    const { data: rows, error } = await supabase
      .from("user_blocks")
      .select("id, blocked_id, created_at")
      .eq("blocker_id", userId)
      .order("created_at", { ascending: false });
    if (error) {
      if (cached) return;
      throw error;
    }
    const ids = (rows ?? [])
      .map((row: any) => String(row.blocked_id))
      .filter(Boolean);
    if (!ids.length) {
      setBlocked([]);
      setHasBlockedSnapshot(true);
      await writeSettingsSnapshot(userId, SETTINGS_DETAIL_KEYS.blocked, []);
      return;
    }
    const profileResults = await Promise.all(
      ids.map((id) =>
        (supabase as any).rpc("get_profile_for_viewer", {
          p_target_identifier: id,
        }),
      ),
    );
    const profileError = profileResults.find(
      (result: any) => result.error,
    )?.error;
    if (profileError) {
      if (cached) return;
      throw profileError;
    }
    const profileMap = new Map(
      profileResults
        .map((result: any) => result.data)
        .filter(Boolean)
        .map((profile: any) => [String(profile.id), profile] as const),
    );
    const mapped: BlockedAccount[] = ids.map((id) => {
      const profile: any = profileMap.get(id) || {};
      return {
        id,
        name: String(profile.display_name || profile.username || "1Go member"),
        username: profile.username
          ? `@${String(profile.username).replace(/^@+/, "")}`
          : "",
        avatar:
          typeof profile.profile_photo_url === "string" &&
          /^https?:\/\//i.test(profile.profile_photo_url)
            ? profile.profile_photo_url
            : null,
      };
    });
    const withAvatars = await persistSettingsAvatars(userId, "blocked", mapped);
    setBlocked(withAvatars);
    setHasBlockedSnapshot(true);
    await writeSettingsSnapshot(
      userId,
      SETTINGS_DETAIL_KEYS.blocked,
      withAvatars,
    );
  }, [userId]);

  const loadRequests = useCallback(async () => {
    if (!userId) return;
    const cached = await readSettingsSnapshot<FollowRequest[]>(
      userId,
      SETTINGS_DETAIL_KEYS.requests,
    );
    if (cached) {
      setRequests(cached);
      setHasRequestsSnapshot(true);
    }
    const network = await getOfflineNetworkState();
    setIsOnline(network.isOnline);
    if (!network.isOnline) return;

    const { data: rows, error } = await (supabase as any)
      .from("profile_follow_requests")
      .select("id, requester_id, created_at")
      .eq("target_user_id", userId)
      .eq("status", "pending")
      .order("created_at", { ascending: false });
    if (error) {
      if (cached) return;
      throw error;
    }
    const ids = (rows ?? [])
      .map((row: any) => String(row.requester_id))
      .filter(Boolean);
    if (!ids.length) {
      setRequests([]);
      setHasRequestsSnapshot(true);
      await writeSettingsSnapshot(userId, SETTINGS_DETAIL_KEYS.requests, []);
      return;
    }
    const profileResults = await Promise.all(
      ids.map((id: any) =>
        (supabase as any).rpc("get_profile_for_viewer", {
          p_target_identifier: id,
        }),
      ),
    );
    const profileError = profileResults.find(
      (result: any) => result.error,
    )?.error;
    if (profileError) {
      if (cached) return;
      throw profileError;
    }
    const profileMap = new Map(
      profileResults
        .map((result: any) => result.data)
        .filter(Boolean)
        .map((profile: any) => [String(profile.id), profile] as const),
    );
    const mapped: FollowRequest[] = (rows ?? []).map((row: any) => {
      const profile: any = profileMap.get(String(row.requester_id)) || {};
      return {
        id: String(row.id),
        requester_id: String(row.requester_id),
        created_at: String(row.created_at || ""),
        name: String(profile.display_name || profile.username || "1Go member"),
        username: profile.username
          ? `@${String(profile.username).replace(/^@+/, "")}`
          : "",
        avatar:
          typeof profile.profile_photo_url === "string" &&
          /^https?:\/\//i.test(profile.profile_photo_url)
            ? profile.profile_photo_url
            : null,
      };
    });
    const withAvatars = await persistSettingsAvatars(
      userId,
      "requests",
      mapped,
    );
    setRequests(withAvatars);
    setHasRequestsSnapshot(true);
    await writeSettingsSnapshot(
      userId,
      SETTINGS_DETAIL_KEYS.requests,
      withAvatars,
    );
  }, [userId]);

  const loadInterests = useCallback(async () => {
    if (!userId) return;
    const cached = await readSettingsSnapshot<InterestsSnapshot>(
      userId,
      SETTINGS_DETAIL_KEYS.interests,
    );
    if (cached) {
      setInterests(cached.interests ?? []);
      setSelectedInterests(new Set(cached.selectedInterestIds ?? []));
      setHasInterestsSnapshot(true);
    }
    const network = await getOfflineNetworkState();
    setIsOnline(network.isOnline);
    if (!network.isOnline) return;

    const [catalogResult, selectedResult] = await Promise.all([
      supabase.from("interests").select("*"),
      supabase
        .from("user_interests")
        .select("interest_id")
        .eq("user_id", userId),
    ]);
    if (catalogResult.error || selectedResult.error) {
      const error = catalogResult.error || selectedResult.error;
      if (cached) return;
      throw error;
    }
    const nextInterests = (catalogResult.data ?? [])
      .filter((item: any) => !item.status || String(item.status) === "active")
      .map((item: any) => ({
        id: String(item.id),
        name: String(item.name || item.title || item.label || "Interest"),
        description: item.description ? String(item.description) : null,
      }))
      .sort((a: Interest, b: Interest) => a.name.localeCompare(b.name));
    const selectedIds = (selectedResult.data ?? []).map((item: any) =>
      String(item.interest_id),
    );
    setInterests(nextInterests);
    setSelectedInterests(new Set(selectedIds));
    setHasInterestsSnapshot(true);
    await writeSettingsSnapshot(userId, SETTINGS_DETAIL_KEYS.interests, {
      interests: nextInterests,
      selectedInterestIds: selectedIds,
    });
  }, [userId]);

  const loadReports = useCallback(async () => {
    if (!userId) return;
    const cached = await readSettingsSnapshot<any[]>(
      userId,
      SETTINGS_DETAIL_KEYS.reports,
    );
    if (cached) {
      setReports(cached);
      setHasReportsSnapshot(true);
    }
    const network = await getOfflineNetworkState();
    setIsOnline(network.isOnline);
    if (!network.isOnline) return;

    const { data, error } = await supabase
      .from("reports")
      .select("*")
      .eq("reporter_id", userId)
      .order("created_at", { ascending: false })
      .limit(50);
    if (error) {
      if (cached) return;
      throw error;
    }
    setReports(data ?? []);
    setHasReportsSnapshot(true);
    await writeSettingsSnapshot(
      userId,
      SETTINGS_DETAIL_KEYS.reports,
      data ?? [],
    );
  }, [userId]);

  const handleChangePassword = async () => {
    setSecurityBusy(true);
    try {
      validatePasswordPair(newPassword, confirmNewPassword);
      await changeCurrentAccountPassword(currentPassword, newPassword);
      setCurrentPassword("");
      setNewPassword("");
      setConfirmNewPassword("");
      Alert.alert(
        "Password changed",
        "Your password has been updated successfully.",
      );
    } catch (error) {
      Alert.alert(
        "Could not change password",
        error instanceof Error
          ? error.message
          : "Please check your details and try again.",
      );
    } finally {
      setSecurityBusy(false);
    }
  };

  const handleSendRecoveryCode = async () => {
    const email = session?.email;
    if (!email) {
      Alert.alert(
        "Email required",
        "A verified email address must be linked to your account before password recovery is available.",
      );
      return;
    }
    setSecurityBusy(true);
    try {
      await sendPasswordRecoveryCode(email);
      setRecoveryMode(true);
      Alert.alert(
        "Recovery code sent",
        `Enter the six-digit password recovery code sent to ${email}.`,
      );
    } catch (error) {
      Alert.alert(
        "Could not send recovery code",
        error instanceof Error ? error.message : "Please try again.",
      );
    } finally {
      setSecurityBusy(false);
    }
  };

  const handleResendRecoveryCode = async () => {
    const email = session?.email;
    if (!email) return;
    setSecurityBusy(true);
    try {
      await sendPasswordRecoveryCode(email);
      Alert.alert(
        "Recovery code sent again",
        `A new code was sent to ${email}.`,
      );
    } catch (error) {
      Alert.alert(
        "Could not resend recovery code",
        error instanceof Error ? error.message : "Please try again.",
      );
    } finally {
      setSecurityBusy(false);
    }
  };

  const handleCompleteRecovery = async () => {
    const email = session?.email;
    if (!email) return;
    setSecurityBusy(true);
    try {
      validatePasswordPair(recoveryPassword, recoveryPasswordConfirm);
      await verifyRecoveryCodeAndSetPassword(
        email,
        recoveryOtp,
        recoveryPassword,
      );
      await refreshSession();
      setRecoveryMode(false);
      setRecoveryOtp("");
      setRecoveryPassword("");
      setRecoveryPasswordConfirm("");
      Alert.alert("Password reset", "Your new password is now active.");
    } catch (error) {
      Alert.alert(
        "Password recovery failed",
        error instanceof Error
          ? error.message
          : "Check the code and try again.",
      );
    } finally {
      setSecurityBusy(false);
    }
  };

  const loadActiveSection = useCallback(
    async (showSpinner: boolean) => {
      if (showSpinner) setLoading(true);
      try {
        await loadSettings();
        if (section === "time-format") await loadTimeFormat();
        if (section === "profile-visibility") await loadContentPrivacy();
        if (section === "messages-privacy") await loadMessagePrivacy();
        if (section === "blocked-accounts") await loadBlocked();
        if (section === "follow-requests") await loadRequests();
        if (section === "content-preferences") await loadInterests();
        if (section === "my-reports") await loadReports();
      } catch (error) {
        console.error("[1Go Settings] Section load failed:", error);
        const network = await getOfflineNetworkState();
        setIsOnline(network.isOnline);
        if (network.isOnline) {
          Alert.alert(
            "Unable to load this section",
            error instanceof Error ? error.message : "Please try again.",
          );
        }
      } finally {
        if (showSpinner) setLoading(false);
      }
    },
    [
      section,
      loadSettings,
      loadTimeFormat,
      loadContentPrivacy,
      loadMessagePrivacy,
      loadBlocked,
      loadRequests,
      loadInterests,
      loadReports,
    ],
  );

  useEffect(() => {
    void loadActiveSection(true);
  }, [loadActiveSection]);

  useEffect(() => {
    if (!userId || isExpoGoRuntime()) return;
    let active = true;
    const refreshAfterSync = () => {
      void runOfflineSyncCycle(userId)
        .catch((error) =>
          console.warn(
            "[1Go Settings] Pending settings sync did not complete:",
            error,
          ),
        )
        .finally(() => {
          if (active) void loadActiveSection(false);
        });
    };
    const unsubscribe = subscribeToOfflineNetwork((network) => {
      setIsOnline(network.isOnline);
      if (network.isOnline && active) refreshAfterSync();
    });
    // The route may be opened after the root runtime's first startup sync.
    // Retry now that this module's settings-specific handlers are registered.
    void runOfflineSyncCycle(userId)
      .then((result) => {
        if (active && result.processed > 0) void loadActiveSection(false);
      })
      .catch((error) => {
        console.warn(
          "[1Go Settings] Initial pending settings sync did not complete:",
          error,
        );
      });
    return () => {
      active = false;
      unsubscribe();
    };
  }, [loadActiveSection, userId]);

  const saveSettings = useCallback(
    async (patch: UserSettingsPatch) => {
      if (!userId || !settings) return;
      const previous = settings;
      const nextSettings = { ...settings, ...patch };
      setSettings(nextSettings);
      setSaving(true);
      try {
        const network = await getOfflineNetworkState();
        setIsOnline(network.isOnline);
        if (network.isOnline) {
          const saved = await updateUserSettings(userId, patch);
          setSettings(saved);
          await writeSettingsSnapshot(
            userId,
            SETTINGS_DETAIL_KEYS.settings,
            saved,
          );
        } else {
          await queueSettingsOperation(
            userId,
            "settings.user-settings.patch",
            "user-settings",
            { patch },
          );
          await writeSettingsSnapshot(
            userId,
            SETTINGS_DETAIL_KEYS.settings,
            nextSettings,
          );
        }
      } catch (error) {
        setSettings(previous);
        Alert.alert(
          "Could not save setting",
          error instanceof Error ? error.message : "Please try again.",
        );
      } finally {
        setSaving(false);
      }
    },
    [settings, userId],
  );

  const updateTimeFormat = useCallback(
    async (value: TimeFormatPreference) => {
      if (!userId) return;
      const previous = timeFormat;
      setTimeFormat(value);
      setSaving(true);
      try {
        const network = await getOfflineNetworkState();
        setIsOnline(network.isOnline);
        if (network.isOnline) {
          const { data, error: userError } = await supabase.auth.getUser();
          if (userError) throw userError;
          const { error } = await supabase.auth.updateUser({
            data: { ...(data.user?.user_metadata ?? {}), time_format: value },
          });
          if (error) throw error;
        } else {
          await queueSettingsOperation(
            userId,
            "settings.time-format.patch",
            "time-format",
            { value },
          );
        }
        if (!isExpoGoRuntime())
          await setOfflinePreference(userId, "settings.timeFormat", value);
      } catch (error) {
        setTimeFormat(previous);
        Alert.alert(
          "Could not save time format",
          error instanceof Error ? error.message : "Please try again.",
        );
      } finally {
        setSaving(false);
      }
    },
    [timeFormat, userId],
  );

  const unblock = async (targetId: string) => {
    if (!userId) return;
    const network = await getOfflineNetworkState();
    setIsOnline(network.isOnline);
    if (!network.isOnline) {
      Alert.alert(
        "Internet connection required",
        "Connect to the internet to unblock this account.",
      );
      return;
    }
    setActionBusyId(targetId);
    try {
      const { error } = await supabase
        .from("user_blocks")
        .delete()
        .eq("blocker_id", userId)
        .eq("blocked_id", targetId);
      if (error) throw error;
      setBlocked((current) => current.filter((item) => item.id !== targetId));
    } catch (error) {
      Alert.alert(
        "Unable to unblock account",
        error instanceof Error ? error.message : "Please try again.",
      );
    } finally {
      setActionBusyId(null);
    }
  };

  const respondToRequest = async (requestId: string, approve: boolean) => {
    if (!userId) return;
    const network = await getOfflineNetworkState();
    setIsOnline(network.isOnline);
    if (!network.isOnline) {
      Alert.alert(
        "Internet connection required",
        "Connect to the internet to respond to follow requests.",
      );
      return;
    }
    setActionBusyId(requestId);
    try {
      const { error } = await (supabase as any).rpc(
        "respond_to_profile_follow_request",
        {
          p_request_id: requestId,
          p_approve: approve,
        },
      );
      if (error) throw error;
      setRequests((current) => current.filter((item) => item.id !== requestId));
    } catch (error) {
      Alert.alert(
        "Unable to update request",
        error instanceof Error ? error.message : "Please try again.",
      );
    } finally {
      setActionBusyId(null);
    }
  };

  const toggleInterest = async (interestId: string) => {
    if (!userId) return;
    const wasSelected = selectedInterests.has(interestId);
    const next = new Set(selectedInterests);
    if (wasSelected) next.delete(interestId);
    else next.add(interestId);
    setSelectedInterests(next);
    setActionBusyId(interestId);
    try {
      const network = await getOfflineNetworkState();
      setIsOnline(network.isOnline);
      if (network.isOnline) {
        const result = wasSelected
          ? await supabase
              .from("user_interests")
              .delete()
              .eq("user_id", userId)
              .eq("interest_id", interestId)
          : await supabase
              .from("user_interests")
              .insert({ user_id: userId, interest_id: interestId });
        if (result.error) throw result.error;
      } else {
        await queueSettingsOperation(
          userId,
          "settings.interest.set",
          interestId,
          { interestId, selected: !wasSelected },
        );
      }
      setHasInterestsSnapshot(true);
      await writeSettingsSnapshot(userId, SETTINGS_DETAIL_KEYS.interests, {
        interests,
        selectedInterestIds: Array.from(next),
      });
    } catch (error) {
      setSelectedInterests(selectedInterests);
      Alert.alert(
        "Could not update interests",
        error instanceof Error ? error.message : "Please try again.",
      );
    } finally {
      setActionBusyId(null);
    }
  };

  const changeAppearance = useCallback(
    async (nextThemeName: typeof themeName, nextThemeMode: ColorMode) => {
      const network = await getOfflineNetworkState();
      setIsOnline(network.isOnline);
      if (!network.isOnline) {
        Alert.alert(
          "Internet connection required",
          "Reconnect before changing your colour theme or appearance mode.",
        );
        return;
      }
      setSaving(true);
      try {
        await setThemePreferences({
          themeName: nextThemeName,
          themeMode: nextThemeMode,
        });
      } catch (error) {
        Alert.alert(
          "Could not save appearance",
          error instanceof Error ? error.message : "Please try again.",
        );
      } finally {
        setSaving(false);
      }
    },
    [setThemePreferences],
  );

  const subtitle = useMemo(() => {
    if (section === "profile-visibility")
      return "Set a separate audience for each profile detail. Your username remains visible for account discovery.";
    if (section === "messages-privacy")
      return "This controls who can start a new private conversation with you. Existing conversations remain available.";
    if (section === "last-seen-online")
      return "Choose separately who can see your last seen and when you are currently online. Your own visibility settings also affect which status details you can see.";
    return "";
  }, [section]);

  const renderVisibility = (label: string, settingKey: keyof UserSettings) => {
    if (!settings) return null;
    const currentValue = settings[settingKey] as VisibilityMode;
    return (
      <View style={styles.settingBlock} key={String(settingKey)}>
        <Text style={[styles.fieldTitle, { color: colors.textPrimary }]}>
          {label}
        </Text>
        <View style={styles.optionGroup}>
          {visibilityOptions.map((option) => (
            <OptionRow
              key={option.value}
              title={option.label}
              description={option.description}
              selected={currentValue === option.value}
              onPress={() =>
                void saveSettings({
                  [settingKey]: option.value,
                } as UserSettingsPatch)
              }
              colors={colors}
            />
          ))}
        </View>
      </View>
    );
  };

  const renderProfileInteractionPrivacy = (
    title: string,
    field: "allow_mentions_from" | "allow_tags_from",
    value: MentionTagPrivacyMode,
  ) => (
    <View style={styles.settingBlock} key={field}>
      <Text style={[styles.fieldTitle, { color: colors.textPrimary }]}>
        {title}
      </Text>
      <View style={styles.optionGroup}>
        {mentionTagPrivacyOptions.map((option) => (
          <OptionRow
            key={option.value}
            title={option.label}
            description={option.description}
            selected={value === option.value}
            onPress={() =>
              void updateProfileInteractionPrivacy(field, option.value)
            }
            colors={colors}
          />
        ))}
      </View>
    </View>
  );

  const renderContent = () => {
    if (
      (section === "profile-visibility" ||
        section === "messages-privacy" ||
        section === "last-seen-online") &&
      !settings
    ) {
      return (
        <InfoCard colors={colors}>
          <Text style={[styles.infoText, { color: colors.textSecondary }]}>
            These preferences have not been cached on this device yet. Connect
            to the internet once to load them for offline access.
          </Text>
        </InfoCard>
      );
    }
    if (section === "profile-visibility" && !hasContentPrivacySnapshot) {
      return (
        <InfoCard colors={colors}>
          <Text style={[styles.infoText, { color: colors.textSecondary }]}>
            Your content privacy preferences have not been cached on this device
            yet. Connect to the internet once to load them for offline access.
          </Text>
        </InfoCard>
      );
    }
    if (section === "messages-privacy" && !hasMessagePrivacySnapshot) {
      return (
        <InfoCard colors={colors}>
          <Text style={[styles.infoText, { color: colors.textSecondary }]}>
            Your message privacy preference has not been cached on this device
            yet. Connect to the internet once to load it for offline access.
          </Text>
        </InfoCard>
      );
    }

    if (section === "appearance") {
      return (
        <>
          <InfoCard colors={colors}>
            <Text style={[styles.infoText, { color: colors.textSecondary }]}>
              Choose any of the five 1Go colour themes, then select Light or
              Dark mode. Your choices are saved to your account and apply across
              screens using the central 1Go theme tokens.
            </Text>
          </InfoCard>
          <Text
            style={[
              styles.fieldTitle,
              { color: colors.textPrimary, marginTop: 4 },
            ]}
          >
            COLOUR THEME
          </Text>
          <View style={styles.optionGroup}>
            {THEME_OPTIONS.map((option) => {
              const preview = getThemeColors(option.name, themeMode);
              const selected = themeName === option.name;
              return (
                <TouchableOpacity
                  key={option.name}
                  activeOpacity={0.76}
                  onPress={() => void changeAppearance(option.name, themeMode)}
                  style={[
                    styles.themeOption,
                    {
                      backgroundColor: preview.surface,
                      borderColor: selected ? preview.primary : colors.divider,
                    },
                  ]}
                >
                  <View style={styles.themeSwatches}>
                    <View
                      style={[
                        styles.themeSwatch,
                        { backgroundColor: option.primary },
                      ]}
                    />
                    <View
                      style={[
                        styles.themeSwatch,
                        { backgroundColor: option.accent },
                      ]}
                    />
                    <View
                      style={[
                        styles.themeSwatch,
                        {
                          backgroundColor: preview.background,
                          borderColor: preview.border,
                          borderWidth: 1,
                        },
                      ]}
                    />
                  </View>
                  <View style={styles.optionText}>
                    <Text
                      style={[
                        styles.optionTitle,
                        { color: preview.textPrimary },
                      ]}
                    >
                      {option.label}
                    </Text>
                    <Text
                      style={[
                        styles.optionDescription,
                        { color: preview.textSecondary },
                      ]}
                    >
                      {option.primary} · {option.accent}
                    </Text>
                  </View>
                  <Ionicons
                    name={selected ? "checkmark-circle" : "ellipse-outline"}
                    size={22}
                    color={selected ? preview.primary : preview.textSecondary}
                  />
                </TouchableOpacity>
              );
            })}
          </View>
          <Text
            style={[
              styles.fieldTitle,
              { color: colors.textPrimary, marginTop: 16 },
            ]}
          >
            APPEARANCE MODE
          </Text>
          <View style={styles.optionGroup}>
            {(
              [
                {
                  value: "light",
                  label: "Light",
                  description:
                    "Use the light version of the selected colour theme.",
                },
                {
                  value: "dark",
                  label: "Dark",
                  description:
                    "Use the dark version of the selected colour theme.",
                },
              ] as { value: ColorMode; label: string; description: string }[]
            ).map((option) => (
              <OptionRow
                key={option.value}
                title={option.label}
                description={option.description}
                selected={themeMode === option.value}
                onPress={() => void changeAppearance(themeName, option.value)}
                colors={colors}
              />
            ))}
          </View>
          <Text style={[styles.fieldTitle, { color: colors.textPrimary, marginTop: 18 }]}>CHAT BACKGROUND</Text>
          <Text style={[styles.infoText, { color: colors.textSecondary, marginBottom: 8 }]}>This plain background is independent of your 1Go colour theme. Individual chats can override it.</Text>
          <View style={styles.optionGroup}>
            {([
              { value: "auto", label: "Automatic neutral", description: "Soft Mist in Light mode and Deep Slate in Dark mode." },
              { value: "#F2F4F7", label: "Soft Mist", description: "Always use the light neutral background." },
              { value: "#202B3C", label: "Deep Slate", description: "Always use the dark neutral background." },
            ] as const).map((option) => (
              <OptionRow key={option.value} title={option.label} description={option.description}
                selected={(settings?.chat_background_color ?? "auto") === option.value}
                onPress={() => void saveSettings({ chat_background_color: option.value })} colors={colors} />
            ))}
          </View>
          <Text style={[styles.fieldTitle, { color: colors.textPrimary, marginTop: 16 }]}>CHAT DOODLE COLOUR</Text>
          <Text style={[styles.infoText, { color: colors.textSecondary, marginBottom: 8 }]}>Neutral is the default: grey line art on light backgrounds and white on dark backgrounds. Theme colour uses your active 1Go palette.</Text>
          <View style={styles.optionGroup}>
            <OptionRow title="Neutral grey / white" description="Subtle neutral doodles; white line art on dark backgrounds."
              selected={(settings?.chat_doodle_mode ?? "neutral") === "neutral"}
              onPress={() => void saveSettings({ chat_doodle_mode: "neutral" })} colors={colors} />
            <OptionRow title="Use theme colour" description="Tint the doodles with your active 1Go theme."
              selected={(settings?.chat_doodle_mode ?? "neutral") === "theme"}
              onPress={() => void saveSettings({ chat_doodle_mode: "theme" })} colors={colors} />
          </View>
        </>
      );
    }

    if (section === "time-format") {
      return (
        <>
          <InfoCard colors={colors}>
            <Text style={[styles.infoText, { color: colors.textSecondary }]}>
              Choose how times are displayed throughout 1Go.
            </Text>
          </InfoCard>
          <Text
            style={[
              styles.fieldTitle,
              { color: colors.textPrimary, marginTop: 4 },
            ]}
          >
            TIME FORMAT
          </Text>
          <View style={styles.optionGroup}>
            <OptionRow
              title="12-hour"
              description="Display times like 2:45 PM."
              selected={timeFormat === "12h"}
              onPress={() => void updateTimeFormat("12h")}
              colors={colors}
            />
            <OptionRow
              title="24-hour"
              description="Display times like 14:45."
              selected={timeFormat === "24h"}
              onPress={() => void updateTimeFormat("24h")}
              colors={colors}
            />
          </View>
        </>
      );
    }

    if (section === "last-seen-online") {
      const lastSeenOptions = [
        {
          value: "everyone",
          label: "Everyone",
          description: "Anyone on 1Go can see your last seen.",
        },
        {
          value: "followers",
          label: "Followers",
          description: "Only people who follow you can see your last seen.",
        },
        {
          value: "only_me",
          label: "Nobody",
          description: "Hide your last seen from everyone.",
        },
      ] as const;
      const onlineOptions = [
        {
          value: "everyone",
          label: "Everyone",
          description: "Anyone who is allowed to view your status can see when you are online.",
        },
        {
          value: "same_as_last_seen",
          label: "Same as Last Seen",
          description: "Use the same audience selected above.",
        },
      ] as const;

      return (
        <>
          <InfoCard colors={colors}>
            <Text style={[styles.infoText, { color: colors.textSecondary }]}>
              {subtitle}
            </Text>
          </InfoCard>
          <Text style={[styles.fieldTitle, { color: colors.textPrimary }]}>
            LAST SEEN
          </Text>
          <View style={styles.optionGroup}>
            {lastSeenOptions.map((option) => (
              <OptionRow
                key={option.value}
                title={option.label}
                description={option.description}
                selected={settings?.last_seen_visibility === option.value}
                onPress={() =>
                  void saveSettings({ last_seen_visibility: option.value })
                }
                colors={colors}
              />
            ))}
          </View>
          <Text
            style={[
              styles.fieldTitle,
              { color: colors.textPrimary, marginTop: 16 },
            ]}
          >
            ONLINE
          </Text>
          <View style={styles.optionGroup}>
            {onlineOptions.map((option) => (
              <OptionRow
                key={option.value}
                title={option.label}
                description={option.description}
                selected={settings?.online_visibility === option.value}
                onPress={() =>
                  void saveSettings({ online_visibility: option.value })
                }
                colors={colors}
              />
            ))}
          </View>
        </>
      );
    }

    if (section === "profile-visibility") {
      return (
        <>
          <InfoCard colors={colors}>
            <Text style={[styles.infoText, { color: colors.textSecondary }]}>
              {subtitle}
            </Text>
          </InfoCard>
          {renderVisibility("Display name", "display_name_visibility")}
          {renderVisibility("Bio and quote", "bio_visibility")}
          {renderVisibility("Profile photo", "profile_photo_visibility")}
          {renderVisibility("Phone number", "phone_visibility")}
          {renderVisibility("Location", "location_visibility")}
          {renderVisibility("Interests", "interests_visibility")}
          <View style={styles.settingBlock}>
            <Text style={[styles.fieldTitle, { color: colors.textPrimary }]}>Groups in common</Text>
            <Text style={[styles.infoText, { color: colors.textSecondary, marginBottom: 6 }]}>Choose who can see rooms you share with them. A room is shown only when both accounts are active members.</Text>
            <View style={styles.optionGroup}>
              {([
                { value: "everyone", label: "Everyone", description: "Anyone who can view your profile may see rooms you share." },
                { value: "followers", label: "Followers", description: "Only people who follow you may see rooms you share." },
                { value: "nobody", label: "Nobody", description: "Keep your shared-room list private." },
              ] as const).map((option) => (
                <OptionRow key={option.value} title={option.label} description={option.description}
                  selected={(settings?.common_rooms_visibility ?? "everyone") === option.value}
                  onPress={() => void saveSettings({ common_rooms_visibility: option.value })} colors={colors} />
              ))}
            </View>
          </View>
          <Text
            style={[
              styles.fieldTitle,
              { color: colors.textPrimary, marginTop: 8 },
            ]}
          >
            CONTENT PRIVACY
          </Text>
          <SwitchRow
            title="Show my likes publicly"
            subtitle="When on, people who can view a post can see your name and profile picture in its likes list. When off, your likes still count, but your identity is hidden."
            value={showLikesPublicly}
            onChange={(value) =>
              void updateContentPrivacy("show_likes_publicly", value)
            }
            colors={colors}
          />
          <SwitchRow
            title="Allow people to download my videos"
            subtitle="Enabled by default. Turn this off to prevent people from downloading videos you publish. Pictures remain downloadable."
            value={allowVideoDownloads}
            onChange={(value) =>
              void updateContentPrivacy("allow_video_downloads", value)
            }
            colors={colors}
          />
          <Text
            style={[
              styles.fieldTitle,
              { color: colors.textPrimary, marginTop: 10 },
            ]}
          >
            MENTIONS & TAGS
          </Text>
          {renderProfileInteractionPrivacy(
            "Who can mention you?",
            "allow_mentions_from",
            allowMentionsFrom,
          )}
          {renderProfileInteractionPrivacy(
            "Who can tag you in posts?",
            "allow_tags_from",
            allowTagsFrom,
          )}
          {managedOrganizations.length ? (
            <>
              <Text
                style={[
                  styles.fieldTitle,
                  { color: colors.textPrimary, marginTop: 8 },
                ]}
              >
                ORGANIZATION VIDEO PRIVACY
              </Text>
              {managedOrganizations.map((organization) => (
                <SwitchRow
                  key={organization.id}
                  title={`Allow downloads — ${organization.name}`}
                  subtitle="Controls whether people can download videos published by this organization. Enabled by default."
                  value={organization.allow_video_downloads}
                  onChange={(value) =>
                    void updateOrganizationVideoPrivacy(organization.id, value)
                  }
                  colors={colors}
                />
              ))}
            </>
          ) : null}
          <InfoCard colors={colors}>
            <Text style={[styles.infoText, { color: colors.textSecondary }]}>
              Phone number is not currently part of the verified sign-in
              process. This preference is saved for when a phone number field is
              added to your profile. Your email address is not displayed on
              public profiles.
            </Text>
          </InfoCard>
        </>
      );
    }

    if (section === "messages-privacy") {
      const options = [
        {
          value: "everyone",
          label: "Everyone",
          description: "Anyone can start a new private conversation.",
        },
        {
          value: "followers",
          label: "People who follow me",
          description: "Only your followers can start a new conversation.",
        },
        {
          value: "following",
          label: "People I follow",
          description: "Only accounts you follow can start a new conversation.",
        },
      ] as const;
      return (
        <>
          <InfoCard colors={colors}>
            <Text style={[styles.infoText, { color: colors.textSecondary }]}>
              {subtitle}
            </Text>
          </InfoCard>
          <View style={styles.optionGroup}>
            {options.map((option) => (
              <OptionRow
                key={option.value}
                title={option.label}
                description={option.description}
                selected={messagePrivacy === option.value}
                onPress={() => void updateMessagePrivacy(option.value)}
                colors={colors}
              />
            ))}
          </View>

          <View style={[styles.settingBlock, { marginTop: 22 }]}>
            <Text style={[styles.fieldTitle, { color: colors.textPrimary }]}>
              DISAPPEARING MESSAGES DEFAULT
            </Text>
            <Text
              style={[styles.infoText, { color: colors.textSecondary, marginBottom: 10 }]}
            >
              This is your default for new private messages across conversations. A timer selected inside a specific chat overrides this default for both people in that chat. Changing your default does not change the other person’s default or any chat-specific timer. Rooms are not affected.
            </Text>
            <View style={styles.optionGroup}>
              {[
                { value: 0, label: "Off", description: "Your new private messages will not have a timer by default." },
                { value: 86400, label: "24 hours", description: "Your new private messages expire after 24 hours." },
                { value: 604800, label: "7 days", description: "Your new private messages expire after 7 days." },
                { value: 2592000, label: "30 days", description: "Your new private messages expire after 30 days." },
              ].map((option) => (
                <OptionRow
                  key={option.value}
                  title={option.label}
                  description={option.description}
                  selected={Number(settings?.disappearing_messages_duration_seconds ?? 0) === option.value}
                  onPress={() => void saveSettings({ disappearing_messages_duration_seconds: option.value })}
                  colors={colors}
                />
              ))}
            </View>
          </View>
        </>
      );
    }

    if (section === "blocked-accounts") {
      if (!hasBlockedSnapshot)
        return (
          <InfoCard colors={colors}>
            <Text style={[styles.infoText, { color: colors.textSecondary }]}>
              Connect to the internet once to load your blocked accounts for
              offline access.
            </Text>
          </InfoCard>
        );
      return blocked.length ? (
        blocked.map((item) => (
          <View
            key={item.id}
            style={[
              styles.personRow,
              { backgroundColor: colors.surface, borderColor: colors.divider },
            ]}
          >
            {item.avatar ? (
              <Image source={{ uri: item.avatar }} style={styles.avatar} />
            ) : (
              <View
                style={[
                  styles.avatar,
                  {
                    backgroundColor: colors.disabledBackground,
                    alignItems: "center",
                    justifyContent: "center",
                  },
                ]}
              >
                <Ionicons
                  name="person-outline"
                  size={19}
                  color={colors.textSecondary}
                />
              </View>
            )}
            <View style={styles.personText}>
              <Text
                numberOfLines={1}
                style={[styles.personName, { color: colors.textPrimary }]}
              >
                {item.name}
              </Text>
              <Text
                numberOfLines={1}
                style={[styles.personUsername, { color: colors.textSecondary }]}
              >
                {item.username}
              </Text>
            </View>
            <TouchableOpacity
              activeOpacity={0.75}
              disabled={actionBusyId === item.id}
              onPress={() => void unblock(item.id)}
              style={[styles.smallAction, { borderColor: colors.border }]}
            >
              {actionBusyId === item.id ? (
                <ActivityIndicator size="small" color={colors.primary} />
              ) : (
                <Text
                  style={[styles.smallActionText, { color: colors.primary }]}
                >
                  Unblock
                </Text>
              )}
            </TouchableOpacity>
          </View>
        ))
      ) : (
        <InfoCard colors={colors}>
          <Text style={[styles.infoText, { color: colors.textSecondary }]}>
            You have not blocked any accounts.
          </Text>
        </InfoCard>
      );
    }

    if (section === "follow-requests") {
      if (!hasRequestsSnapshot)
        return (
          <InfoCard colors={colors}>
            <Text style={[styles.infoText, { color: colors.textSecondary }]}>
              Connect to the internet once to load follow requests for offline
              access.
            </Text>
          </InfoCard>
        );
      return requests.length ? (
        requests.map((item) => (
          <View
            key={item.id}
            style={[
              styles.personRow,
              { backgroundColor: colors.surface, borderColor: colors.divider },
            ]}
          >
            {item.avatar ? (
              <Image source={{ uri: item.avatar }} style={styles.avatar} />
            ) : (
              <View
                style={[
                  styles.avatar,
                  {
                    backgroundColor: colors.disabledBackground,
                    alignItems: "center",
                    justifyContent: "center",
                  },
                ]}
              >
                <Ionicons
                  name="person-outline"
                  size={19}
                  color={colors.textSecondary}
                />
              </View>
            )}
            <View style={styles.personText}>
              <Text
                numberOfLines={1}
                style={[styles.personName, { color: colors.textPrimary }]}
              >
                {item.name}
              </Text>
              <Text
                numberOfLines={1}
                style={[styles.personUsername, { color: colors.textSecondary }]}
              >
                {item.username || "Wants to follow you"}
              </Text>
            </View>
            <View style={styles.requestActions}>
              <TouchableOpacity
                activeOpacity={0.75}
                disabled={actionBusyId === item.id}
                onPress={() => void respondToRequest(item.id, true)}
                style={[
                  styles.smallAction,
                  {
                    backgroundColor: colors.primary,
                    borderColor: colors.primary,
                  },
                ]}
              >
                <Text style={[styles.smallActionText, { color: "#FFFFFF" }]}>
                  Approve
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                activeOpacity={0.75}
                disabled={actionBusyId === item.id}
                onPress={() => void respondToRequest(item.id, false)}
                style={[styles.smallAction, { borderColor: colors.border }]}
              >
                <Text
                  style={[
                    styles.smallActionText,
                    { color: colors.textSecondary },
                  ]}
                >
                  Decline
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        ))
      ) : (
        <InfoCard colors={colors}>
          <Text style={[styles.infoText, { color: colors.textSecondary }]}>
            You have no pending follow requests.
          </Text>
        </InfoCard>
      );
    }

    if (section === "notification-preferences") {
      return (
        <InfoCard colors={colors}>
          <Text style={[styles.infoText, { color: colors.textSecondary }]}>
            Mention and tag activity is saved in the shared post activity
            notification stream and appears in the Notifications screen. This
            detail page is informational; it does not change per-category
            notification delivery preferences. Device push delivery is a
            separate service and is not configured here.
          </Text>
        </InfoCard>
      );
    }

    if (section === "content-preferences") {
      if (!hasInterestsSnapshot)
        return (
          <InfoCard colors={colors}>
            <Text style={[styles.infoText, { color: colors.textSecondary }]}>
              Connect to the internet once to load content preferences for
              offline access.
            </Text>
          </InfoCard>
        );
      return interests.length ? (
        <View style={styles.interestWrap}>
          {interests.map((item) => {
            const selected = selectedInterests.has(item.id);
            return (
              <TouchableOpacity
                key={item.id}
                onPress={() => void toggleInterest(item.id)}
                activeOpacity={0.75}
                style={[
                  styles.interestChip,
                  {
                    backgroundColor: selected ? colors.primary : colors.surface,
                    borderColor: selected ? colors.primary : colors.border,
                  },
                ]}
              >
                <Text
                  style={[
                    styles.interestText,
                    { color: selected ? "#FFFFFF" : colors.textPrimary },
                  ]}
                >
                  {item.name}
                </Text>
                <Ionicons
                  name={selected ? "checkmark-circle" : "add-circle-outline"}
                  size={17}
                  color={selected ? "#FFFFFF" : colors.textSecondary}
                />
              </TouchableOpacity>
            );
          })}
        </View>
      ) : (
        <InfoCard colors={colors}>
          <Text style={[styles.infoText, { color: colors.textSecondary }]}>
            There are no active interests available right now.
          </Text>
        </InfoCard>
      );
    }

    if (section === "my-reports") {
      if (!hasReportsSnapshot)
        return (
          <InfoCard colors={colors}>
            <Text style={[styles.infoText, { color: colors.textSecondary }]}>
              Connect to the internet once to load your reports for offline
              access.
            </Text>
          </InfoCard>
        );
      return reports.length ? (
        reports.map((report, index) => (
          <InfoCard key={String(report.id || index)} colors={colors}>
            <Text style={[styles.personName, { color: colors.textPrimary }]}>
              {String(report.description || report.reason || "Safety report")}
            </Text>
            <Text style={[styles.reportMeta, { color: colors.textSecondary }]}>
              {String(report.status || "Submitted")} ·{" "}
              {report.created_at
                ? new Date(report.created_at).toLocaleDateString()
                : "Date unavailable"}
            </Text>
          </InfoCard>
        ))
      ) : (
        <InfoCard colors={colors}>
          <Text style={[styles.infoText, { color: colors.textSecondary }]}>
            You have not submitted any reports.
          </Text>
        </InfoCard>
      );
    }

    if (section === "email-sign-in") {
      const isLinkedAccount = Boolean(session?.email && !session?.isAnonymous);
      return (
        <>
          <InfoCard colors={colors}>
            <Text style={[styles.fieldTitle, { color: colors.textPrimary }]}>
              1Go account
            </Text>
            <Text style={[styles.infoText, { color: colors.textSecondary }]}>
              {session?.email || "No verified email is linked to this account."}
            </Text>
            <Text
              style={[
                styles.infoText,
                { color: colors.textSecondary, marginTop: 9 },
              ]}
            >
              {isLinkedAccount
                ? "Your password is managed securely by Supabase Auth. Changing it here requires your current password."
                : "This development account is currently anonymous. Password creation belongs in the registration and onboarding flow, not Settings. Once email-and-password sign-in is connected, you will be able to change your password here."}
            </Text>
          </InfoCard>

          {isLinkedAccount && !recoveryMode ? (
            <InfoCard colors={colors}>
              <Text style={[styles.fieldTitle, { color: colors.textPrimary }]}>
                Change password
              </Text>
              <Text
                style={[
                  styles.infoText,
                  { color: colors.textSecondary, marginBottom: 12 },
                ]}
              >
                Enter your current password, then choose and confirm a new
                password.
              </Text>
              <TextInput
                value={currentPassword}
                onChangeText={setCurrentPassword}
                editable={!securityBusy}
                secureTextEntry
                autoCapitalize="none"
                autoCorrect={false}
                textContentType="password"
                autoComplete="current-password"
                placeholder="Current password"
                placeholderTextColor={colors.disabledText}
                style={[
                  styles.textField,
                  {
                    color: colors.textPrimary,
                    backgroundColor: colors.inputBackground,
                    borderColor: colors.inputBorder,
                  },
                ]}
              />
              <TextInput
                value={newPassword}
                onChangeText={setNewPassword}
                editable={!securityBusy}
                secureTextEntry
                autoCapitalize="none"
                autoCorrect={false}
                textContentType="newPassword"
                autoComplete="new-password"
                placeholder="New password"
                placeholderTextColor={colors.disabledText}
                style={[
                  styles.textField,
                  {
                    color: colors.textPrimary,
                    backgroundColor: colors.inputBackground,
                    borderColor: colors.inputBorder,
                  },
                ]}
              />
              <TextInput
                value={confirmNewPassword}
                onChangeText={setConfirmNewPassword}
                editable={!securityBusy}
                secureTextEntry
                autoCapitalize="none"
                autoCorrect={false}
                textContentType="newPassword"
                autoComplete="new-password"
                placeholder="Confirm new password"
                placeholderTextColor={colors.disabledText}
                style={[
                  styles.textField,
                  {
                    color: colors.textPrimary,
                    backgroundColor: colors.inputBackground,
                    borderColor: colors.inputBorder,
                  },
                ]}
              />
              <Text
                style={[styles.helperText, { color: colors.textSecondary }]}
              >
                Use at least 8 characters, including at least one letter and one
                number. Your new password must be different from your current
                password.
              </Text>
              <PrimaryAction
                label="Update password"
                loading={securityBusy}
                disabled={
                  !currentPassword || !newPassword || !confirmNewPassword
                }
                onPress={() => void handleChangePassword()}
                colors={colors}
              />
              <TouchableOpacity
                disabled={securityBusy}
                onPress={() => void handleSendRecoveryCode()}
                style={styles.textAction}
              >
                <Text
                  style={[styles.textActionLabel, { color: colors.primary }]}
                >
                  Forgot your password?
                </Text>
              </TouchableOpacity>
            </InfoCard>
          ) : null}

          {isLinkedAccount && recoveryMode ? (
            <InfoCard colors={colors}>
              <Text style={[styles.fieldTitle, { color: colors.textPrimary }]}>
                Reset password with email code
              </Text>
              <Text
                style={[
                  styles.infoText,
                  { color: colors.textSecondary, marginBottom: 12 },
                ]}
              >
                Enter the six-digit recovery code sent to {session?.email} and
                choose a new password.
              </Text>
              <TextInput
                value={recoveryOtp}
                onChangeText={(value) =>
                  setRecoveryOtp(value.replace(/\D/g, "").slice(0, 6))
                }
                editable={!securityBusy}
                keyboardType="number-pad"
                maxLength={6}
                placeholder="Recovery code"
                placeholderTextColor={colors.disabledText}
                style={[
                  styles.textField,
                  styles.otpField,
                  {
                    color: colors.textPrimary,
                    backgroundColor: colors.inputBackground,
                    borderColor: colors.inputBorder,
                  },
                ]}
              />
              <TextInput
                value={recoveryPassword}
                onChangeText={setRecoveryPassword}
                editable={!securityBusy}
                secureTextEntry
                autoCapitalize="none"
                placeholder="New password"
                placeholderTextColor={colors.disabledText}
                style={[
                  styles.textField,
                  {
                    color: colors.textPrimary,
                    backgroundColor: colors.inputBackground,
                    borderColor: colors.inputBorder,
                  },
                ]}
              />
              <TextInput
                value={recoveryPasswordConfirm}
                onChangeText={setRecoveryPasswordConfirm}
                editable={!securityBusy}
                secureTextEntry
                autoCapitalize="none"
                placeholder="Confirm new password"
                placeholderTextColor={colors.disabledText}
                style={[
                  styles.textField,
                  {
                    color: colors.textPrimary,
                    backgroundColor: colors.inputBackground,
                    borderColor: colors.inputBorder,
                  },
                ]}
              />
              <PrimaryAction
                label="Verify code and reset password"
                loading={securityBusy}
                disabled={
                  recoveryOtp.length !== 6 ||
                  !recoveryPassword ||
                  !recoveryPasswordConfirm
                }
                onPress={() => void handleCompleteRecovery()}
                colors={colors}
              />
              <TouchableOpacity
                disabled={securityBusy}
                onPress={() => void handleResendRecoveryCode()}
                style={styles.textAction}
              >
                <Text
                  style={[styles.textActionLabel, { color: colors.primary }]}
                >
                  Resend recovery code
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                disabled={securityBusy}
                onPress={() => {
                  setRecoveryMode(false);
                  setRecoveryOtp("");
                }}
                style={styles.textAction}
              >
                <Text
                  style={[styles.textActionLabel, { color: colors.primary }]}
                >
                  Cancel password recovery
                </Text>
              </TouchableOpacity>
            </InfoCard>
          ) : null}
        </>
      );
    }

    if (section === "safety-center") {
      return (
        <InfoCard colors={colors}>
          <Text style={[styles.fieldTitle, { color: colors.textPrimary }]}>
            Stay in control on 1Go
          </Text>
          <Text style={[styles.infoText, { color: colors.textSecondary }]}>
            Block accounts you do not want to interact with. Report profiles or
            content that concern you. Keep private information out of public
            posts. Review your profile visibility and message privacy settings
            regularly.
          </Text>
          <Text
            style={[
              styles.fieldTitle,
              { color: colors.textPrimary, marginTop: 18 },
            ]}
          >
            Private account
          </Text>
          <Text style={[styles.infoText, { color: colors.textSecondary }]}>
            When enabled, new followers must request approval before they can
            see the private profile content supported by 1Go.
          </Text>
        </InfoCard>
      );
    }

    if (section === "data-export") {
      return (
        <InfoCard colors={colors}>
          <Text style={[styles.fieldTitle, { color: colors.textPrimary }]}>
            Your account information
          </Text>
          <Text style={[styles.infoText, { color: colors.textSecondary }]}>
            A complete download needs a secure server-side export function so
            private messages, account records and related content are collected
            safely. That export service is not included in the current app
            files, so this screen does not create an incomplete or misleading
            download.
          </Text>
        </InfoCard>
      );
    }

    if (section === "account-actions") {
      return (
        <InfoCard colors={colors}>
          <Text style={[styles.fieldTitle, { color: colors.textPrimary }]}>
            Account deactivation and deletion
          </Text>
          <Text style={[styles.infoText, { color: colors.textSecondary }]}>
            These actions need a secure Supabase Edge Function and a recoverable
            account sign-in method. Your current development account is
            anonymous, so permanently deleting it could make it impossible to
            sign back into the same account. These actions remain unavailable
            until email account linking and the server-side account-management
            function are connected.
          </Text>
        </InfoCard>
      );
    }

    if (section === "terms" || section === "privacy-policy") {
      return (
        <InfoCard colors={colors}>
          <Text style={[styles.infoText, { color: colors.textSecondary }]}>
            {section === "terms"
              ? "The approved 1Go Terms of Service document or published URL has not been supplied in the project files yet."
              : "The approved 1Go Privacy Policy document or published URL has not been supplied in the project files yet."}
          </Text>
        </InfoCard>
      );
    }

    if (section === "about") {
      return (
        <InfoCard colors={colors}>
          <Text style={[styles.fieldTitle, { color: colors.textPrimary }]}>
            1Go
          </Text>
          <Text style={[styles.infoText, { color: colors.textSecondary }]}>
            Real People. Live Conversations. New Connections.
          </Text>
          <Text
            style={[
              styles.infoText,
              { color: colors.textSecondary, marginTop: 10 },
            ]}
          >
            Version 1.0.0
          </Text>
        </InfoCard>
      );
    }

    return (
      <InfoCard colors={colors}>
        <Text style={[styles.infoText, { color: colors.textSecondary }]}>
          This settings section is not available.
        </Text>
      </InfoCard>
    );
  };

  return (
    <SafeAreaView
      edges={["top", "bottom"]}
      style={[styles.safeArea, { backgroundColor: colors.background }]}
    >
      <View style={[styles.header, { borderBottomColor: colors.divider }]}>
        <TouchableOpacity
          activeOpacity={0.7}
          onPress={() => router.back()}
          style={styles.backButton}
        >
          <Ionicons name="arrow-back" size={23} color={colors.textPrimary} />
        </TouchableOpacity>
        <Text style={[styles.headerTitle, { color: colors.textPrimary }]}>
          {titleFor(section)}
        </Text>
        <View style={styles.backSpacer} />
      </View>
      <KeyboardAvoidingView
        style={styles.keyboardAvoiding}
        behavior={Platform.OS === "ios" ? "padding" : "height"}
        keyboardVerticalOffset={0}
      >
        <ScrollView
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode={
            Platform.OS === "ios" ? "interactive" : "on-drag"
          }
          contentContainerStyle={styles.content}
        >
          {loading ? (
            <View style={styles.loading}>
              <ActivityIndicator color={colors.primary} size="large" />
              <Text style={[styles.infoText, { color: colors.textSecondary }]}>
                Loading…
              </Text>
            </View>
          ) : (
            renderContent()
          )}
          {!isOnline && !loading ? (
            <Text style={[styles.savingText, { color: colors.textSecondary }]}>
              Offline · Showing the last saved settings. Supported changes will
              sync when you reconnect.
            </Text>
          ) : null}
          {saving ? (
            <Text style={[styles.savingText, { color: colors.textSecondary }]}>
              Saving…
            </Text>
          ) : null}
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1 },
  keyboardAvoiding: { flex: 1 },
  header: {
    minHeight: 62,
    borderBottomWidth: 1,
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 18,
  },
  backButton: {
    width: 42,
    height: 42,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 21,
  },
  headerTitle: {
    flex: 1,
    textAlign: "center",
    fontSize: 18,
    fontWeight: "700",
  },
  backSpacer: { width: 42, height: 42 },
  content: {
    paddingHorizontal: 18,
    paddingTop: 18,
    paddingBottom: 36,
    gap: 10,
  },
  infoCard: { borderWidth: 1, borderRadius: 16, padding: 16 },
  infoText: { fontSize: 13, lineHeight: 20 },
  fieldTitle: { fontSize: 15, fontWeight: "700", marginBottom: 8 },
  settingBlock: { marginBottom: 12, gap: 8 },
  optionGroup: { gap: 8 },
  optionRow: {
    minHeight: 66,
    borderWidth: 1,
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 11,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  optionText: { flex: 1 },
  optionTitle: { fontSize: 14, fontWeight: "600" },
  optionDescription: { fontSize: 11, lineHeight: 16, marginTop: 3 },
  switchRow: {
    minHeight: 68,
    borderRadius: 15,
    borderWidth: 1,
    paddingHorizontal: 13,
    paddingVertical: 10,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  personRow: {
    minHeight: 68,
    borderWidth: 1,
    borderRadius: 15,
    paddingHorizontal: 11,
    paddingVertical: 9,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  avatar: { width: 42, height: 42, borderRadius: 21 },
  personText: { flex: 1 },
  personName: { fontSize: 14, fontWeight: "600" },
  personUsername: { fontSize: 11, marginTop: 3 },
  smallAction: {
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 11,
    paddingVertical: 8,
    minWidth: 64,
    alignItems: "center",
    justifyContent: "center",
  },
  smallActionText: { fontSize: 11, fontWeight: "700" },
  requestActions: { gap: 6 },
  interestWrap: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  interestChip: {
    minHeight: 39,
    borderWidth: 1,
    borderRadius: 20,
    paddingHorizontal: 13,
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
  },
  interestText: { fontSize: 12, fontWeight: "600" },
  reportMeta: { fontSize: 11, marginTop: 6 },
  themeOption: {
    minHeight: 74,
    borderWidth: 1.5,
    borderRadius: 15,
    paddingHorizontal: 13,
    paddingVertical: 11,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  themeSwatches: { flexDirection: "row", gap: 4 },
  themeSwatch: { width: 14, height: 34, borderRadius: 6 },
  textField: {
    minHeight: 48,
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 13,
    fontSize: 14,
    marginBottom: 10,
  },
  otpField: { letterSpacing: 4, textAlign: "center", fontWeight: "700" },
  primaryAction: {
    minHeight: 46,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 16,
    marginTop: 4,
  },
  primaryActionLabel: { color: "#FFFFFF", fontSize: 13, fontWeight: "700" },
  textAction: {
    alignSelf: "center",
    paddingHorizontal: 12,
    paddingVertical: 12,
  },
  textActionLabel: { fontSize: 12, fontWeight: "700" },
  helperText: { fontSize: 11, lineHeight: 17, marginTop: 3, marginBottom: 10 },
  loading: {
    minHeight: 180,
    alignItems: "center",
    justifyContent: "center",
    gap: 10,
  },
  savingText: { textAlign: "center", fontSize: 11, marginTop: 6 },
});

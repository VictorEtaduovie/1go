import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TouchableOpacity,
  useWindowDimensions,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { router } from "expo-router";

import { useAuth } from "../../features/auth/AuthProvider";
import { THEME_OPTIONS, ThemeColors } from "../../theme/colors";
import Constants from "expo-constants";

import {
  getOrCreateUserSettings,
  updateUserSettings,
  type UserSettings,
  type UserSettingsPatch,
} from "../../features/settings/userSettings";
import {
  cacheRecord,
  enqueueOfflineOperation,
  getCachedRecord,
  getOfflineNetworkState,
  getPendingOfflineOperations,
  registerOfflineSyncHandler,
  runOfflineSyncCycle,
  subscribeToOfflineNetwork,
} from "@/lib/offline";

const SETTINGS_OFFLINE_NAMESPACE = "user_settings";
const SETTINGS_OFFLINE_RECORD_ID = "current";
const SETTINGS_SYNC_OPERATION = "user_settings.update";

type QueuedSettingsPatch = {
  patch: UserSettingsPatch;
};

function isExpoGoRuntime(): boolean {
  return Constants.appOwnership === "expo";
}

async function cacheSettingsSnapshot(
  userId: string,
  settings: UserSettings,
  syncState: "synced" | "pending",
): Promise<void> {
  if (isExpoGoRuntime()) return;
  await cacheRecord(
    userId,
    SETTINGS_OFFLINE_NAMESPACE,
    SETTINGS_OFFLINE_RECORD_ID,
    settings,
    {
      serverUpdatedAt: settings.updated_at ?? null,
      syncState,
    },
  );
}

async function cacheSettingsSnapshotSafely(
  userId: string,
  settings: UserSettings,
  syncState: "synced" | "pending",
): Promise<void> {
  try {
    await cacheSettingsSnapshot(userId, settings, syncState);
  } catch (error) {
    console.warn("[1Go Settings] Could not cache settings locally:", error);
  }
}

// Register the settings writer with the shared outbox. Once this screen's
// module has loaded, queued setting changes can sync through OfflineRuntime.
registerOfflineSyncHandler(
  SETTINGS_SYNC_OPERATION,
  async ({ userId: accountId, operation }) => {
    const payload = operation.payload as QueuedSettingsPatch;
    if (!payload?.patch || typeof payload.patch !== "object") {
      throw new Error("The queued settings update is invalid.");
    }
    await updateUserSettings(accountId, payload.patch);
  },
);

type SettingRowProps = {
  icon: keyof typeof Ionicons.glyphMap;
  title: string;
  subtitle?: string;
  onPress?: () => void;
  rightText?: string;
  colors: ThemeColors;
};

function SettingRow({
  icon,
  title,
  subtitle,
  onPress,
  rightText,
  colors,
}: SettingRowProps) {
  return (
    <TouchableOpacity
      activeOpacity={0.72}
      onPress={onPress}
      disabled={!onPress}
      style={[
        styles.settingRow,
        { backgroundColor: colors.surface, borderColor: colors.divider },
      ]}
    >
      <View
        style={[
          styles.settingIconContainer,
          { backgroundColor: colors.disabledBackground },
        ]}
      >
        <Ionicons name={icon} size={20} color={colors.textPrimary} />
      </View>
      <View style={styles.settingTextContainer}>
        <Text
          numberOfLines={1}
          ellipsizeMode="tail"
          style={[styles.settingTitle, { color: colors.textPrimary }]}
        >
          {title}
        </Text>
        {subtitle ? (
          <Text
            numberOfLines={2}
            ellipsizeMode="tail"
            style={[styles.settingSubtitle, { color: colors.textSecondary }]}
          >
            {subtitle}
          </Text>
        ) : null}
      </View>
      {rightText ? (
        <Text
          numberOfLines={1}
          ellipsizeMode="tail"
          style={[styles.rightText, { color: colors.textSecondary }]}
        >
          {rightText}
        </Text>
      ) : (
        <Ionicons
          name="chevron-forward"
          size={19}
          color={colors.textSecondary}
        />
      )}
    </TouchableOpacity>
  );
}

type SwitchRowProps = {
  icon: keyof typeof Ionicons.glyphMap;
  title: string;
  subtitle: string;
  value: boolean;
  onValueChange: (value: boolean) => void;
  colors: ThemeColors;
  disabled?: boolean;
};

function SwitchRow({
  icon,
  title,
  subtitle,
  value,
  onValueChange,
  colors,
  disabled,
}: SwitchRowProps) {
  return (
    <View
      style={[
        styles.settingRow,
        { backgroundColor: colors.surface, borderColor: colors.divider },
      ]}
    >
      <View
        style={[
          styles.settingIconContainer,
          { backgroundColor: colors.disabledBackground },
        ]}
      >
        <Ionicons name={icon} size={20} color={colors.textPrimary} />
      </View>
      <View style={styles.settingTextContainer}>
        <Text style={[styles.settingTitle, { color: colors.textPrimary }]}>
          {title}
        </Text>
        <Text
          numberOfLines={2}
          style={[styles.settingSubtitle, { color: colors.textSecondary }]}
        >
          {subtitle}
        </Text>
      </View>
      <Switch
        value={value}
        disabled={disabled}
        onValueChange={onValueChange}
        trackColor={{ false: colors.disabledBackground, true: colors.primary }}
        thumbColor="#FFFFFF"
      />
    </View>
  );
}

export default function SettingsScreen() {
  const { width } = useWindowDimensions();
  const { session, signOut, themeName, themeMode, colors } = useAuth();
  const horizontalPadding = Math.max(18, Math.min(28, width * 0.06));
  const userId = session?.userId ?? null;

  const [settings, setSettings] = useState<UserSettings | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState<string | null>(null);
  const [loadError, setLoadError] = useState(false);

  const loadSettings = useCallback(async () => {
    if (!userId) {
      setSettings(null);
      setLoading(false);
      return;
    }

    setLoading(true);
    let cachedSettings: UserSettings | null = null;

    // Restore this account's last settings snapshot before contacting Supabase.
    if (!isExpoGoRuntime()) {
      try {
        const cached = await getCachedRecord<UserSettings>(
          userId,
          SETTINGS_OFFLINE_NAMESPACE,
          SETTINGS_OFFLINE_RECORD_ID,
        );
        if (cached?.data?.user_id === userId) {
          cachedSettings = cached.data;
          setSettings(cached.data);
          setLoadError(false);
          setLoading(false);
        }
      } catch (error) {
        console.warn(
          "[1Go Settings] Local settings restore was unavailable:",
          error,
        );
      }
    }

    const network = await getOfflineNetworkState();
    if (!network.isOnline) {
      setLoadError(!cachedSettings);
      setLoading(false);
      return;
    }

    try {
      // Process pending changes first so a stale server snapshot cannot
      // overwrite a preference the user changed while offline.
      await runOfflineSyncCycle(userId);
      const pending = isExpoGoRuntime()
        ? []
        : await getPendingOfflineOperations(userId, 200);
      const pendingSettings = pending.filter(
        (item) => item.operation === SETTINGS_SYNC_OPERATION,
      );

      if (pendingSettings.length > 0) {
        let displaySettings = cachedSettings;
        if (!displaySettings) {
          displaySettings = await getOrCreateUserSettings(userId);
        }
        for (const item of pendingSettings) {
          const payload = item.payload as QueuedSettingsPatch;
          if (payload?.patch && typeof payload.patch === "object") {
            displaySettings = { ...displaySettings, ...payload.patch };
          }
        }
        setSettings(displaySettings);
        setLoadError(false);
        await cacheSettingsSnapshotSafely(userId, displaySettings, "pending");
        return;
      }

      const saved = await getOrCreateUserSettings(userId);
      setSettings(saved);
      setLoadError(false);
      await cacheSettingsSnapshotSafely(userId, saved, "synced");
    } catch (error) {
      console.error("[1Go Settings] Could not load settings:", error);
      setLoadError(!cachedSettings);
    } finally {
      setLoading(false);
    }
  }, [userId]);

  useEffect(() => {
    void loadSettings();
  }, [loadSettings]);

  // If the device reconnects while Settings is open, flush queued changes and
  // replace the pending snapshot with the latest server copy when fully synced.
  useEffect(() => {
    if (!userId || isExpoGoRuntime()) return;

    let active = true;
    let syncing = false;

    const refreshAfterReconnect = async () => {
      if (syncing) return;
      syncing = true;
      try {
        const network = await getOfflineNetworkState();
        if (!network.isOnline) return;

        await runOfflineSyncCycle(userId);
        const pending = await getPendingOfflineOperations(userId, 200);
        const hasPendingSettings = pending.some(
          (item) => item.operation === SETTINGS_SYNC_OPERATION,
        );
        if (hasPendingSettings) return;

        const saved = await getOrCreateUserSettings(userId);
        if (!active) return;
        setSettings(saved);
        setLoadError(false);
        await cacheSettingsSnapshotSafely(userId, saved, "synced");
      } catch (error) {
        console.warn("[1Go Settings] Reconnect sync did not finish:", error);
      } finally {
        syncing = false;
      }
    };

    const unsubscribe = subscribeToOfflineNetwork((state) => {
      if (state.isOnline) void refreshAfterReconnect();
    });

    return () => {
      active = false;
      unsubscribe();
    };
  }, [userId]);

  const saveSetting = useCallback(
    async (key: string, patch: UserSettingsPatch) => {
      if (!userId || !settings) return;
      const previous = settings;
      const optimistic = { ...settings, ...patch };
      setSettings(optimistic);
      setSaving(key);

      const queueOfflineChange = async () => {
        if (isExpoGoRuntime()) {
          throw new Error(
            "Offline settings storage is available in the installed 1Go build, not Expo Go.",
          );
        }
        await cacheSettingsSnapshot(userId, optimistic, "pending");
        await enqueueOfflineOperation(userId, {
          operation: SETTINGS_SYNC_OPERATION,
          entityType: "user_settings",
          entityId: userId,
          payload: { patch } satisfies QueuedSettingsPatch,
        });
      };

      try {
        const network = await getOfflineNetworkState();
        if (!network.isOnline) {
          await queueOfflineChange();
          return;
        }

        const saved = await updateUserSettings(userId, patch);
        setSettings(saved);
        await cacheSettingsSnapshotSafely(userId, saved, "synced");
      } catch (error) {
        const networkAfterFailure = await getOfflineNetworkState();
        if (!networkAfterFailure.isOnline && !isExpoGoRuntime()) {
          try {
            await queueOfflineChange();
            return;
          } catch (queueError) {
            error = queueError;
          }
        }

        setSettings(previous);
        await cacheSettingsSnapshotSafely(userId, previous, "synced");
        console.error("[1Go Settings] Could not save preference:", error);
        Alert.alert(
          "Could not save setting",
          error instanceof Error ? error.message : "Please try again.",
        );
      } finally {
        setSaving(null);
      }
    },
    [settings, userId],
  );

  const openSection = (section: string) => {
    router.push({ pathname: "/(app)/settings/[section]", params: { section } });
  };

  const openAppearance = () => openSection("appearance");

  const handleLogout = () => {
    Alert.alert(
      "Log Out",
      session?.isAnonymous
        ? "This development account has no verified email linked to it. Logging out may permanently remove your access to this account and its data. Continue only if you are sure."
        : "Are you sure you want to log out of 1Go on this device?",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Log Out",
          style: "destructive",
          onPress: () => {
            void (async () => {
              try {
                await signOut();
                router.replace("/(auth)/welcome");
              } catch (error) {
                Alert.alert(
                  "Log out failed",
                  error instanceof Error ? error.message : "Please try again.",
                );
              }
            })();
          },
        },
      ],
    );
  };

  const accountLabel = useMemo(() => {
    if (session?.email) return session.email;
    return session?.isAnonymous ? "Development account" : "Not linked";
  }, [session?.email, session?.isAnonymous]);

  const themeLabel =
    THEME_OPTIONS.find((item) => item.name === themeName)?.label ??
    "Electric Azure";
  const appearanceLabel = themeMode === "dark" ? "Dark" : "Light";

  if (loading) {
    return (
      <SafeAreaView
        edges={["top", "bottom"]}
        style={[styles.safeArea, { backgroundColor: colors.background }]}
      >
        <View style={styles.loadingWrap}>
          <ActivityIndicator color={colors.primary} size="large" />
          <Text style={[styles.loadingText, { color: colors.textSecondary }]}>
            Loading settings…
          </Text>
        </View>
      </SafeAreaView>
    );
  }

  if (!settings) {
    return (
      <SafeAreaView
        edges={["top", "bottom"]}
        style={[styles.safeArea, { backgroundColor: colors.background }]}
      >
        <View style={styles.loadingWrap}>
          <Ionicons
            name="cloud-offline-outline"
            size={28}
            color={colors.textSecondary}
          />
          <Text style={[styles.loadingText, { color: colors.textSecondary }]}>
            {loadError
              ? "Settings could not be loaded."
              : "Settings are unavailable for this account."}
          </Text>
          <TouchableOpacity
            onPress={() => void loadSettings()}
            style={[styles.retryButton, { backgroundColor: colors.primary }]}
          >
            <Text style={styles.retryText}>Try again</Text>
          </TouchableOpacity>
          <TouchableOpacity onPress={() => router.back()}>
            <Text style={[styles.loadingText, { color: colors.textSecondary }]}>
              Go back
            </Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView
      edges={["top", "bottom"]}
      style={[styles.safeArea, { backgroundColor: colors.background }]}
    >
      <View style={styles.screen}>
        <View
          style={[
            styles.header,
            {
              paddingHorizontal: horizontalPadding,
              borderBottomColor: colors.divider,
            },
          ]}
        >
          <TouchableOpacity
            activeOpacity={0.7}
            onPress={() => router.back()}
            style={styles.headerButton}
          >
            <Ionicons name="arrow-back" size={23} color={colors.textPrimary} />
          </TouchableOpacity>
          <Text style={[styles.headerTitle, { color: colors.textPrimary }]}>
            Settings & Privacy
          </Text>
          <View style={styles.headerSpacer} />
        </View>

        <ScrollView
          showsVerticalScrollIndicator={false}
          style={styles.scrollView}
          contentContainerStyle={[
            styles.contentContainer,
            { paddingHorizontal: horizontalPadding },
          ]}
        >
          <Text style={[styles.sectionTitle, { color: colors.textSecondary }]}>
            ACCOUNT
          </Text>
          <View style={styles.sectionGroup}>
            <SettingRow
              icon="mail-outline"
              title="Login & security"
              subtitle={
                session?.email
                  ? "Manage your password and account recovery."
                  : "Link and verify an email, then create your password."
              }
              rightText={accountLabel}
              onPress={() => openSection("email-sign-in")}
              colors={colors}
            />
          </View>

          <Text style={[styles.sectionTitle, { color: colors.textSecondary }]}>
            PRIVACY
          </Text>
          <View style={styles.sectionGroup}>
            <SwitchRow
              icon="eye-outline"
              title="Private account"
              subtitle="Approve follow requests before people can see your private profile content."
              value={settings.private_account}
              onValueChange={(value) =>
                void saveSetting("private_account", { private_account: value })
              }
              colors={colors}
              disabled={saving === "private_account"}
            />
            <SettingRow
              icon="person-circle-outline"
              title="Profile information visibility"
              subtitle="Choose who can see your name, bio, photo and phone number."
              onPress={() => openSection("profile-visibility")}
              colors={colors}
            />
            {settings.private_account ? (
              <SettingRow
                icon="people-outline"
                title="Follow requests"
                subtitle="Review people who have requested to follow you."
                onPress={() => openSection("follow-requests")}
                colors={colors}
              />
            ) : null}
            <SettingRow
              icon="time-outline"
              title="Last seen & online"
              subtitle="Control who can see when you were last active."
              onPress={() => openSection("last-seen-online")}
              colors={colors}
            />
            <SettingRow
              icon="chatbubble-ellipses-outline"
              title="Messages privacy"
              subtitle="Choose who can start a private conversation with you."
              onPress={() => openSection("messages-privacy")}
              colors={colors}
            />
            <SettingRow
              icon="ban-outline"
              title="Blocked accounts"
              subtitle="View and unblock accounts you have blocked."
              onPress={() => openSection("blocked-accounts")}
              colors={colors}
            />
          </View>

          <Text style={[styles.sectionTitle, { color: colors.textSecondary }]}>
            NOTIFICATIONS
          </Text>
          <View style={styles.sectionGroup}>
            <SwitchRow
              icon="chatbubble-outline"
              title="Messages"
              subtitle="New direct messages and message requests."
              value={settings.message_notifications}
              onValueChange={(value) =>
                void saveSetting("message_notifications", {
                  message_notifications: value,
                })
              }
              colors={colors}
              disabled={saving === "message_notifications"}
            />
            <SwitchRow
              icon="radio-outline"
              title="Room activity"
              subtitle="Activity from rooms you participate in."
              value={settings.room_notifications}
              onValueChange={(value) =>
                void saveSetting("room_notifications", {
                  room_notifications: value,
                })
              }
              colors={colors}
              disabled={saving === "room_notifications"}
            />
            <SwitchRow
              icon="person-add-outline"
              title="New followers"
              subtitle="Notifications when someone follows you or requests to follow."
              value={settings.follow_notifications}
              onValueChange={(value) =>
                void saveSetting("follow_notifications", {
                  follow_notifications: value,
                })
              }
              colors={colors}
              disabled={saving === "follow_notifications"}
            />
            <SwitchRow
              icon="at-outline"
              title="Mentions & replies"
              subtitle="Notifications when someone mentions or replies to you."
              value={settings.mention_notifications}
              onValueChange={(value) =>
                void saveSetting("mention_notifications", {
                  mention_notifications: value,
                })
              }
              colors={colors}
              disabled={saving === "mention_notifications"}
            />
            <SettingRow
              icon="notifications-outline"
              title="Notification preferences"
              subtitle="Understand how your notification choices are applied."
              onPress={() => openSection("notification-preferences")}
              colors={colors}
            />
          </View>

          <Text style={[styles.sectionTitle, { color: colors.textSecondary }]}>
            SAFETY
          </Text>
          <View style={styles.sectionGroup}>
            <SettingRow
              icon="shield-checkmark-outline"
              title="Safety center"
              subtitle="Learn about blocking, reporting and account safety."
              onPress={() => openSection("safety-center")}
              colors={colors}
            />
            <SettingRow
              icon="flag-outline"
              title="My reports"
              subtitle="Review reports you have submitted."
              onPress={() => openSection("my-reports")}
              colors={colors}
            />
          </View>

          <Text style={[styles.sectionTitle, { color: colors.textSecondary }]}>
            DATE & TIME
          </Text>
          <View style={styles.sectionGroup}>
            <SettingRow
              icon="time-outline"
              title="Time format"
              subtitle="Choose between 12-hour and 24-hour time display."
              onPress={() => openSection("time-format")}
              colors={colors}
            />
          </View>

          <Text style={[styles.sectionTitle, { color: colors.textSecondary }]}>
            APPEARANCE
          </Text>
          <View style={styles.sectionGroup}>
            <SettingRow
              icon="color-palette-outline"
              title="Colour theme"
              subtitle="Choose one of the five 1Go colour palettes."
              rightText={themeLabel}
              onPress={openAppearance}
              colors={colors}
            />
            <SettingRow
              icon="contrast-outline"
              title="Appearance"
              subtitle="Choose Light or Dark mode for your selected colour theme."
              rightText={appearanceLabel}
              onPress={openAppearance}
              colors={colors}
            />
          </View>

          <Text style={[styles.sectionTitle, { color: colors.textSecondary }]}>
            DATA & CONTENT
          </Text>
          <View style={styles.sectionGroup}>
            <SettingRow
              icon="options-outline"
              title="Content preferences"
              subtitle="Manage the interests and topics connected to your profile."
              onPress={() => openSection("content-preferences")}
              colors={colors}
            />
            <SettingRow
              icon="download-outline"
              title="Download your information"
              subtitle="Review how to request a copy of your account information."
              onPress={() => openSection("data-export")}
              colors={colors}
            />
            <SettingRow
              icon="trash-outline"
              title="Delete or deactivate account"
              subtitle="Review the account closure options available for this build."
              onPress={() => openSection("account-actions")}
              colors={colors}
            />
          </View>

          <Text style={[styles.sectionTitle, { color: colors.textSecondary }]}>
            ABOUT 1GO
          </Text>
          <View style={styles.sectionGroup}>
            <SettingRow
              icon="document-text-outline"
              title="Terms of Service"
              onPress={() => openSection("terms")}
              colors={colors}
            />
            <SettingRow
              icon="shield-outline"
              title="Privacy Policy"
              onPress={() => openSection("privacy-policy")}
              colors={colors}
            />
            <SettingRow
              icon="information-circle-outline"
              title="About 1Go"
              subtitle="App information and version details."
              rightText="1.0.0"
              onPress={() => openSection("about")}
              colors={colors}
            />
          </View>

          <View style={styles.logoutSection}>
            <View
              style={[
                styles.sectionDivider,
                { backgroundColor: colors.divider },
              ]}
            />
            <TouchableOpacity
              activeOpacity={0.72}
              onPress={handleLogout}
              style={[
                styles.logoutButton,
                {
                  backgroundColor: colors.surface,
                  borderColor: colors.divider,
                },
              ]}
            >
              <View
                style={[
                  styles.logoutIconContainer,
                  { backgroundColor: colors.disabledBackground },
                ]}
              >
                <Ionicons name="log-out-outline" size={20} color="#DC2626" />
              </View>
              <Text style={[styles.logoutText, { color: "#DC2626" }]}>
                Log Out
              </Text>
            </TouchableOpacity>
          </View>

          <View style={styles.footer}>
            <Text style={[styles.footerBrand, { color: colors.disabledText }]}>
              1Go
            </Text>
            <Text style={[styles.footerText, { color: colors.disabledText }]}>
              Version 1.0.0
            </Text>
          </View>
        </ScrollView>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1 },
  screen: { flex: 1 },
  header: {
    minHeight: 62,
    flexDirection: "row",
    alignItems: "center",
    borderBottomWidth: 1,
  },
  headerButton: {
    width: 42,
    height: 42,
    borderRadius: 21,
    alignItems: "center",
    justifyContent: "center",
  },
  headerTitle: {
    flex: 1,
    textAlign: "center",
    fontSize: 18,
    fontWeight: "700",
  },
  headerSpacer: { width: 42, height: 42 },
  scrollView: { flex: 1 },
  contentContainer: { paddingTop: 20, paddingBottom: 40 },
  sectionTitle: {
    fontSize: 11,
    fontWeight: "700",
    letterSpacing: 0.7,
    marginTop: 17,
    marginBottom: 9,
    marginLeft: 3,
  },
  sectionGroup: { gap: 9 },
  settingRow: {
    minHeight: 64,
    borderRadius: 16,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 9,
    flexDirection: "row",
    alignItems: "center",
  },
  settingIconContainer: {
    width: 40,
    height: 40,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
  },
  settingTextContainer: { flex: 1, marginLeft: 13, marginRight: 8 },
  settingTitle: { fontSize: 15, lineHeight: 20, fontWeight: "600" },
  settingSubtitle: { fontSize: 11, lineHeight: 16, marginTop: 2 },
  rightText: { maxWidth: 110, fontSize: 12, fontWeight: "600", marginLeft: 4 },
  logoutSection: { marginTop: 30 },
  sectionDivider: { width: "100%", height: 1, marginBottom: 16 },
  logoutButton: {
    minHeight: 64,
    borderRadius: 16,
    borderWidth: 1,
    paddingHorizontal: 12,
    flexDirection: "row",
    alignItems: "center",
  },
  logoutIconContainer: {
    width: 40,
    height: 40,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
  },
  logoutText: { fontSize: 15, fontWeight: "600", marginLeft: 13 },
  footer: { alignItems: "center", marginTop: 28 },
  footerBrand: { fontSize: 12, fontWeight: "700" },
  footerText: { fontSize: 10, marginTop: 3 },
  loadingWrap: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    gap: 10,
  },
  loadingText: { fontSize: 13, textAlign: "center" },
  retryButton: {
    minHeight: 42,
    borderRadius: 12,
    paddingHorizontal: 18,
    alignItems: "center",
    justifyContent: "center",
  },
  retryText: { color: "#FFFFFF", fontSize: 13, fontWeight: "700" },
});

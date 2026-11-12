import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Image,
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
    "blocked-accounts": "Blocked accounts",
    "follow-requests": "Follow requests",
    "notification-preferences": "Notification preferences",
    "safety-center": "Safety center",
    "my-reports": "My reports",
    "content-preferences": "Content preferences",
    "email-sign-in": "Login & security",
    appearance: "Appearance",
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
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [blocked, setBlocked] = useState<BlockedAccount[]>([]);
  const [requests, setRequests] = useState<FollowRequest[]>([]);
  const [interests, setInterests] = useState<Interest[]>([]);
  const [selectedInterests, setSelectedInterests] = useState<Set<string>>(
    new Set(),
  );
  const [reports, setReports] = useState<any[]>([]);
  const [actionBusyId, setActionBusyId] = useState<string | null>(null);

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
    try {
      const value = await getOrCreateUserSettings(userId);
      setSettings(value);
    } catch (error) {
      console.error("[1Go Settings] Detail preferences load failed:", error);
      Alert.alert(
        "Unable to load settings",
        error instanceof Error ? error.message : "Please try again.",
      );
    }
  }, [userId]);

  const loadBlocked = useCallback(async () => {
    if (!userId) return;
    const { data: rows, error } = await supabase
      .from("user_blocks")
      .select("id, blocked_id, created_at")
      .eq("blocker_id", userId)
      .order("created_at", { ascending: false });
    if (error) throw error;

    const ids = (rows ?? [])
      .map((row: any) => String(row.blocked_id))
      .filter(Boolean);
    if (!ids.length) {
      setBlocked([]);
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
    if (profileError) throw profileError;
    const profileMap = new Map(
      profileResults
        .map((result: any) => result.data)
        .filter(Boolean)
        .map((profile: any) => [String(profile.id), profile] as const),
    );
    setBlocked(
      ids.map((id) => {
        const profile: any = profileMap.get(id) || {};
        return {
          id,
          name: String(
            profile.display_name || profile.username || "1Go member",
          ),
          username: profile.username
            ? `@${String(profile.username).replace(/^@+/, "")}`
            : "",
          avatar:
            typeof profile.profile_photo_url === "string" &&
            /^https?:\/\//i.test(profile.profile_photo_url)
              ? profile.profile_photo_url
              : null,
        };
      }),
    );
  }, [userId]);

  const loadRequests = useCallback(async () => {
    if (!userId) return;
    const { data: rows, error } = await (supabase as any)
      .from("profile_follow_requests")
      .select("id, requester_id, created_at")
      .eq("target_user_id", userId)
      .eq("status", "pending")
      .order("created_at", { ascending: false });
    if (error) throw error;
    const ids = (rows ?? [])
      .map((row: any) => String(row.requester_id))
      .filter(Boolean);
    if (!ids.length) {
      setRequests([]);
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
    if (profileError) throw profileError;
    const profileMap = new Map(
      profileResults
        .map((result: any) => result.data)
        .filter(Boolean)
        .map((profile: any) => [String(profile.id), profile] as const),
    );
    setRequests(
      (rows ?? []).map((row: any) => {
        const profile: any = profileMap.get(String(row.requester_id)) || {};
        return {
          id: String(row.id),
          requester_id: String(row.requester_id),
          created_at: String(row.created_at || ""),
          name: String(
            profile.display_name || profile.username || "1Go member",
          ),
          username: profile.username
            ? `@${String(profile.username).replace(/^@+/, "")}`
            : "",
          avatar:
            typeof profile.profile_photo_url === "string" &&
            /^https?:\/\//i.test(profile.profile_photo_url)
              ? profile.profile_photo_url
              : null,
        };
      }),
    );
  }, [userId]);

  const loadInterests = useCallback(async () => {
    if (!userId) return;
    const [catalogResult, selectedResult] = await Promise.all([
      supabase.from("interests").select("*"),
      supabase
        .from("user_interests")
        .select("interest_id")
        .eq("user_id", userId),
    ]);
    if (catalogResult.error) throw catalogResult.error;
    if (selectedResult.error) throw selectedResult.error;
    setInterests(
      (catalogResult.data ?? [])
        .filter((item: any) => !item.status || String(item.status) === "active")
        .map((item: any) => ({
          id: String(item.id),
          name: String(item.name || item.title || item.label || "Interest"),
          description: item.description ? String(item.description) : null,
        }))
        .sort((a: Interest, b: Interest) => a.name.localeCompare(b.name)),
    );
    setSelectedInterests(
      new Set(
        (selectedResult.data ?? []).map((item: any) =>
          String(item.interest_id),
        ),
      ),
    );
  }, [userId]);

  const loadReports = useCallback(async () => {
    if (!userId) return;
    const { data, error } = await supabase
      .from("reports")
      .select("*")
      .eq("reporter_id", userId)
      .order("created_at", { ascending: false })
      .limit(50);
    if (error) throw error;
    setReports(data ?? []);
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

  useEffect(() => {
    let active = true;
    (async () => {
      setLoading(true);
      try {
        await loadSettings();
        if (section === "blocked-accounts") await loadBlocked();
        if (section === "follow-requests") await loadRequests();
        if (section === "content-preferences") await loadInterests();
        if (section === "my-reports") await loadReports();
      } catch (error) {
        console.error("[1Go Settings] Section load failed:", error);
        if (active)
          Alert.alert(
            "Unable to load this section",
            error instanceof Error ? error.message : "Please try again.",
          );
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [
    section,
    loadSettings,
    loadBlocked,
    loadRequests,
    loadInterests,
    loadReports,
  ]);

  const saveSettings = useCallback(
    async (patch: UserSettingsPatch) => {
      if (!userId || !settings) return;
      const previous = settings;
      setSettings({ ...settings, ...patch });
      setSaving(true);
      try {
        const saved = await updateUserSettings(userId, patch);
        setSettings(saved);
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

  const unblock = async (targetId: string) => {
    if (!userId) return;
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

  const subtitle = useMemo(() => {
    if (section === "profile-visibility")
      return "Set a separate audience for each profile detail. Your username remains visible for account discovery.";
    if (section === "messages-privacy")
      return "This controls who can start a new private conversation with you. Existing conversations remain available.";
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

  const renderContent = () => {
    if (!settings) return null;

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
                  onPress={() => {
                    setSaving(true);
                    void setThemePreferences({
                      themeName: option.name,
                      themeMode,
                    })
                      .catch((error) =>
                        Alert.alert(
                          "Could not change colour theme",
                          error instanceof Error
                            ? error.message
                            : "Please try again.",
                        ),
                      )
                      .finally(() => setSaving(false));
                  }}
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
                onPress={() => {
                  setSaving(true);
                  void setThemePreferences({
                    themeName,
                    themeMode: option.value,
                  })
                    .catch((error) =>
                      Alert.alert(
                        "Could not change appearance",
                        error instanceof Error
                          ? error.message
                          : "Please try again.",
                      ),
                    )
                    .finally(() => setSaving(false));
                }}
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
                selected={settings.message_privacy === option.value}
                onPress={() =>
                  void saveSettings({ message_privacy: option.value })
                }
                colors={colors}
              />
            ))}
          </View>
        </>
      );
    }

    if (section === "blocked-accounts") {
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
                  name="person"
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
                  name="person"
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
            The four switches on the main Settings screen control in-app
            notifications for messages, room activity, new followers, and
            mentions or replies. The database migration applies those choices
            when notification records are created. Device push delivery is a
            separate service and is not configured by these switches yet.
          </Text>
        </InfoCard>
      );
    }

    if (section === "content-preferences") {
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
      <ScrollView
        showsVerticalScrollIndicator={false}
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
        {saving ? (
          <Text style={[styles.savingText, { color: colors.textSecondary }]}>
            Saving…
          </Text>
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1 },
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

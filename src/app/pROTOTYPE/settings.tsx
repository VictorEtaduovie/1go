import React, { useState } from "react";
import {
  Alert,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TouchableOpacity,
  useColorScheme,
  useWindowDimensions,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { router } from "expo-router";

import { themes, type ThemeColors } from "@/theme/colors";

type SettingRowProps = {
  icon: keyof typeof Ionicons.glyphMap;
  title: string;
  subtitle?: string;
  onPress?: () => void;
  rightText?: string;
};

const SettingRow = ({
  icon,
  title,
  subtitle,
  onPress,
  rightText,
}: SettingRowProps) => {
  const colorScheme = useColorScheme();

  const colors: ThemeColors =
    colorScheme === "dark"
      ? themes.electricAzure.dark
      : themes.electricAzure.light;

  return (
    <TouchableOpacity
      activeOpacity={0.72}
      onPress={onPress}
      style={[
        styles.settingRow,
        {
          backgroundColor: colors.surface,
          borderColor: colors.divider,
        },
      ]}
    >
      <View
        style={[
          styles.settingIconContainer,
          {
            backgroundColor: colors.disabledBackground,
          },
        ]}
      >
        <Ionicons name={icon} size={20} color={colors.textPrimary} />
      </View>

      <View style={styles.settingTextContainer}>
        <Text
          numberOfLines={1}
          ellipsizeMode="tail"
          style={[
            styles.settingTitle,
            {
              color: colors.textPrimary,
            },
          ]}
        >
          {title}
        </Text>

        {subtitle ? (
          <Text
            numberOfLines={2}
            ellipsizeMode="tail"
            style={[
              styles.settingSubtitle,
              {
                color: colors.textSecondary,
              },
            ]}
          >
            {subtitle}
          </Text>
        ) : null}
      </View>

      {rightText ? (
        <Text
          numberOfLines={1}
          ellipsizeMode="tail"
          style={[
            styles.rightText,
            {
              color: colors.textSecondary,
            },
          ]}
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
};

export default function SettingsScreen() {
  const colorScheme = useColorScheme();
  const { width } = useWindowDimensions();

  const colors: ThemeColors =
    colorScheme === "dark"
      ? themes.electricAzure.dark
      : themes.electricAzure.light;

  const horizontalPadding = Math.max(18, Math.min(28, width * 0.06));

  const [privateAccount, setPrivateAccount] = useState(false);

  const [messageNotifications, setMessageNotifications] = useState(true);

  const [roomNotifications, setRoomNotifications] = useState(true);

  const [followNotifications, setFollowNotifications] = useState(true);

  const [mentionNotifications, setMentionNotifications] = useState(true);

  const handleComingSoon = (title: string) => {
    Alert.alert(title, "This section will be connected soon.");
  };

  return (
    <SafeAreaView
      edges={["top", "bottom"]}
      style={[
        styles.safeArea,
        {
          backgroundColor: colors.background,
        },
      ]}
    >
      <View style={styles.screen}>
        {/* HEADER */}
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

          <Text
            style={[
              styles.headerTitle,
              {
                color: colors.textPrimary,
              },
            ]}
          >
            Settings & Privacy
          </Text>

          <View style={styles.headerSpacer} />
        </View>

        <ScrollView
          showsVerticalScrollIndicator={false}
          style={styles.scrollView}
          contentContainerStyle={[
            styles.contentContainer,
            {
              paddingHorizontal: horizontalPadding,
            },
          ]}
        >
          {/* ACCOUNT */}
          <Text
            style={[
              styles.sectionTitle,
              {
                color: colors.textSecondary,
              },
            ]}
          >
            ACCOUNT
          </Text>

          <View style={styles.sectionGroup}>
            <SettingRow
              icon="person-outline"
              title="Personal information"
              subtitle="Manage your name, username and contact information."
              onPress={() => handleComingSoon("Personal information")}
            />

            <SettingRow
              icon="mail-outline"
              title="Email & phone"
              subtitle="Manage the email addresses and phone numbers connected to your account."
              onPress={() => handleComingSoon("Email & phone")}
            />

            <SettingRow
              icon="lock-closed-outline"
              title="Password & security"
              subtitle="Change your password and manage account security."
              onPress={() => handleComingSoon("Password & security")}
            />
          </View>

          {/* PRIVACY */}
          <Text
            style={[
              styles.sectionTitle,
              {
                color: colors.textSecondary,
              },
            ]}
          >
            PRIVACY
          </Text>

          <View style={styles.sectionGroup}>
            <View
              style={[
                styles.settingRow,
                {
                  backgroundColor: colors.surface,
                  borderColor: colors.divider,
                },
              ]}
            >
              <View
                style={[
                  styles.settingIconContainer,
                  {
                    backgroundColor: colors.disabledBackground,
                  },
                ]}
              >
                <Ionicons
                  name="eye-outline"
                  size={20}
                  color={colors.textPrimary}
                />
              </View>

              <View style={styles.settingTextContainer}>
                <Text
                  style={[
                    styles.settingTitle,
                    {
                      color: colors.textPrimary,
                    },
                  ]}
                >
                  Private account
                </Text>

                <Text
                  numberOfLines={2}
                  ellipsizeMode="tail"
                  style={[
                    styles.settingSubtitle,
                    {
                      color: colors.textSecondary,
                    },
                  ]}
                >
                  Control who can follow you and see your content.
                </Text>
              </View>

              <Switch
                value={privateAccount}
                onValueChange={setPrivateAccount}
                trackColor={{
                  false: colors.disabledBackground,
                  true: colors.primary,
                }}
                thumbColor="#FFFFFF"
              />
            </View>

            <SettingRow
              icon="chatbubble-ellipses-outline"
              title="Messages"
              subtitle="Choose who can message you and how message requests work."
              onPress={() => handleComingSoon("Messages privacy")}
            />

            <SettingRow
              icon="ban-outline"
              title="Blocked accounts"
              subtitle="Manage people you have blocked."
              onPress={() => handleComingSoon("Blocked accounts")}
            />
          </View>

          {/* NOTIFICATIONS */}
          <Text
            style={[
              styles.sectionTitle,
              {
                color: colors.textSecondary,
              },
            ]}
          >
            NOTIFICATIONS
          </Text>

          <View style={styles.sectionGroup}>
            <View
              style={[
                styles.settingRow,
                {
                  backgroundColor: colors.surface,
                  borderColor: colors.divider,
                },
              ]}
            >
              <View
                style={[
                  styles.settingIconContainer,
                  {
                    backgroundColor: colors.disabledBackground,
                  },
                ]}
              >
                <Ionicons
                  name="chatbubble-outline"
                  size={20}
                  color={colors.textPrimary}
                />
              </View>

              <View style={styles.settingTextContainer}>
                <Text
                  style={[
                    styles.settingTitle,
                    {
                      color: colors.textPrimary,
                    },
                  ]}
                >
                  Messages
                </Text>

                <Text
                  style={[
                    styles.settingSubtitle,
                    {
                      color: colors.textSecondary,
                    },
                  ]}
                >
                  New direct messages and message requests.
                </Text>
              </View>

              <Switch
                value={messageNotifications}
                onValueChange={setMessageNotifications}
                trackColor={{
                  false: colors.disabledBackground,
                  true: colors.primary,
                }}
                thumbColor="#FFFFFF"
              />
            </View>

            <View
              style={[
                styles.settingRow,
                {
                  backgroundColor: colors.surface,
                  borderColor: colors.divider,
                },
              ]}
            >
              <View
                style={[
                  styles.settingIconContainer,
                  {
                    backgroundColor: colors.disabledBackground,
                  },
                ]}
              >
                <Ionicons
                  name="radio-outline"
                  size={20}
                  color={colors.textPrimary}
                />
              </View>

              <View style={styles.settingTextContainer}>
                <Text
                  style={[
                    styles.settingTitle,
                    {
                      color: colors.textPrimary,
                    },
                  ]}
                >
                  Room activity
                </Text>

                <Text
                  style={[
                    styles.settingSubtitle,
                    {
                      color: colors.textSecondary,
                    },
                  ]}
                >
                  Activity from rooms you participate in.
                </Text>
              </View>

              <Switch
                value={roomNotifications}
                onValueChange={setRoomNotifications}
                trackColor={{
                  false: colors.disabledBackground,
                  true: colors.primary,
                }}
                thumbColor="#FFFFFF"
              />
            </View>

            <View
              style={[
                styles.settingRow,
                {
                  backgroundColor: colors.surface,
                  borderColor: colors.divider,
                },
              ]}
            >
              <View
                style={[
                  styles.settingIconContainer,
                  {
                    backgroundColor: colors.disabledBackground,
                  },
                ]}
              >
                <Ionicons
                  name="person-add-outline"
                  size={20}
                  color={colors.textPrimary}
                />
              </View>

              <View style={styles.settingTextContainer}>
                <Text
                  style={[
                    styles.settingTitle,
                    {
                      color: colors.textPrimary,
                    },
                  ]}
                >
                  New followers
                </Text>

                <Text
                  style={[
                    styles.settingSubtitle,
                    {
                      color: colors.textSecondary,
                    },
                  ]}
                >
                  Notifications when someone follows you.
                </Text>
              </View>

              <Switch
                value={followNotifications}
                onValueChange={setFollowNotifications}
                trackColor={{
                  false: colors.disabledBackground,
                  true: colors.primary,
                }}
                thumbColor="#FFFFFF"
              />
            </View>

            <View
              style={[
                styles.settingRow,
                {
                  backgroundColor: colors.surface,
                  borderColor: colors.divider,
                },
              ]}
            >
              <View
                style={[
                  styles.settingIconContainer,
                  {
                    backgroundColor: colors.disabledBackground,
                  },
                ]}
              >
                <Ionicons
                  name="at-outline"
                  size={20}
                  color={colors.textPrimary}
                />
              </View>

              <View style={styles.settingTextContainer}>
                <Text
                  style={[
                    styles.settingTitle,
                    {
                      color: colors.textPrimary,
                    },
                  ]}
                >
                  Mentions & replies
                </Text>

                <Text
                  style={[
                    styles.settingSubtitle,
                    {
                      color: colors.textSecondary,
                    },
                  ]}
                >
                  Notifications for mentions and replies to your posts.
                </Text>
              </View>

              <Switch
                value={mentionNotifications}
                onValueChange={setMentionNotifications}
                trackColor={{
                  false: colors.disabledBackground,
                  true: colors.primary,
                }}
                thumbColor="#FFFFFF"
              />
            </View>

            <SettingRow
              icon="notifications-outline"
              title="Notification preferences"
              subtitle="Manage your full notification preferences."
              onPress={() => handleComingSoon("Notification preferences")}
            />
          </View>

          {/* SAFETY */}
          <Text
            style={[
              styles.sectionTitle,
              {
                color: colors.textSecondary,
              },
            ]}
          >
            SAFETY
          </Text>

          <View style={styles.sectionGroup}>
            <SettingRow
              icon="shield-checkmark-outline"
              title="Safety center"
              subtitle="Learn about safety features and account protection."
              onPress={() => handleComingSoon("Safety center")}
            />

            <SettingRow
              icon="flag-outline"
              title="Reports"
              subtitle="Manage reports and safety-related actions."
              onPress={() => handleComingSoon("Reports")}
            />
          </View>

          {/* APPEARANCE */}
          <Text
            style={[
              styles.sectionTitle,
              {
                color: colors.textSecondary,
              },
            ]}
          >
            APPEARANCE
          </Text>

          <View style={styles.sectionGroup}>
            <SettingRow
              icon="contrast-outline"
              title="Theme"
              subtitle="Choose how 1Go appears on your device."
              rightText={colorScheme === "dark" ? "Dark" : "Light"}
              onPress={() => handleComingSoon("Theme")}
            />
          </View>

          {/* DATA & CONTENT */}
          <Text
            style={[
              styles.sectionTitle,
              {
                color: colors.textSecondary,
              },
            ]}
          >
            DATA & CONTENT
          </Text>

          <View style={styles.sectionGroup}>
            <SettingRow
              icon="options-outline"
              title="Content preferences"
              subtitle="Manage the content and topics you see on 1Go."
              onPress={() => handleComingSoon("Content preferences")}
            />

            <SettingRow
              icon="download-outline"
              title="Download your information"
              subtitle="Request a copy of your 1Go account information."
              onPress={() => handleComingSoon("Download your information")}
            />

            <SettingRow
              icon="trash-outline"
              title="Delete or deactivate account"
              subtitle="Temporarily deactivate or permanently delete your account."
              onPress={() => handleComingSoon("Delete or deactivate account")}
            />
          </View>

          {/* LEGAL */}
          <Text
            style={[
              styles.sectionTitle,
              {
                color: colors.textSecondary,
              },
            ]}
          >
            ABOUT 1GO
          </Text>

          <View style={styles.sectionGroup}>
            <SettingRow
              icon="document-text-outline"
              title="Terms of Service"
              onPress={() => handleComingSoon("Terms of Service")}
            />

            <SettingRow
              icon="shield-outline"
              title="Privacy Policy"
              onPress={() => handleComingSoon("Privacy Policy")}
            />

            <SettingRow
              icon="information-circle-outline"
              title="About 1Go"
              subtitle="App information and version details."
              rightText="1.0.0"
              onPress={() => handleComingSoon("About 1Go")}
            />
          </View>

          {/* LOG OUT */}
          <View style={styles.logoutSection}>
            <View
              style={[
                styles.sectionDivider,
                {
                  backgroundColor: colors.divider,
                },
              ]}
            />

            <TouchableOpacity
              activeOpacity={0.72}
              onPress={() => {
                Alert.alert("Log Out", "Are you sure you want to log out?", [
                  {
                    text: "Cancel",
                    style: "cancel",
                  },
                  {
                    text: "Log Out",
                    style: "destructive",
                    onPress: () => {
                      // Connect logout logic later.
                    },
                  },
                ]);
              }}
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
                  {
                    backgroundColor: colors.disabledBackground,
                  },
                ]}
              >
                <Ionicons
                  name="log-out-outline"
                  size={20}
                  color={colors.warning}
                />
              </View>

              <Text
                style={[
                  styles.logoutText,
                  {
                    color: colors.warning,
                  },
                ]}
              >
                Log Out
              </Text>
            </TouchableOpacity>
          </View>

          <View style={styles.footer}>
            <Text
              style={[
                styles.footerBrand,
                {
                  color: colors.disabledText,
                },
              ]}
            >
              1Go
            </Text>

            <Text
              style={[
                styles.footerText,
                {
                  color: colors.disabledText,
                },
              ]}
            >
              Version 1.0.0
            </Text>
          </View>
        </ScrollView>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
  },

  screen: {
    flex: 1,
  },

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

  headerSpacer: {
    width: 42,
    height: 42,
  },

  scrollView: {
    flex: 1,
  },

  contentContainer: {
    paddingTop: 20,
    paddingBottom: 40,
  },

  sectionTitle: {
    fontSize: 11,
    fontWeight: "700",
    letterSpacing: 0.7,
    marginTop: 17,
    marginBottom: 9,
    marginLeft: 3,
  },

  sectionGroup: {
    gap: 9,
  },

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

  settingTextContainer: {
    flex: 1,
    marginLeft: 13,
    marginRight: 8,
  },

  settingTitle: {
    fontSize: 15,
    lineHeight: 20,
    fontWeight: "600",
  },

  settingSubtitle: {
    fontSize: 11,
    lineHeight: 16,
    marginTop: 2,
  },

  rightText: {
    maxWidth: 76,
    fontSize: 12,
    fontWeight: "600",
    marginLeft: 4,
  },

  logoutSection: {
    marginTop: 30,
  },

  sectionDivider: {
    width: "100%",
    height: 1,
    marginBottom: 16,
  },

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

  logoutText: {
    fontSize: 15,
    fontWeight: "600",
    marginLeft: 13,
  },

  footer: {
    alignItems: "center",
    marginTop: 28,
  },

  footerBrand: {
    fontSize: 12,
    fontWeight: "700",
  },

  footerText: {
    fontSize: 10,
    marginTop: 3,
  },
});

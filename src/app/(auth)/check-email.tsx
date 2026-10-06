import React from "react";
import {
  Pressable,
  StyleSheet,
  Text,
  useColorScheme,
  useWindowDimensions,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { router, useLocalSearchParams } from "expo-router";

import { themes } from "@/theme/colors";

const electricAzure = themes.electricAzure;

export default function CheckEmailScreen() {
  const colorScheme = useColorScheme();
  const { width, height } = useWindowDimensions();

  const colors =
    colorScheme === "dark" ? electricAzure.dark : electricAzure.light;

  const params = useLocalSearchParams<{ email?: string }>();

  const email =
    typeof params.email === "string" ? params.email : "your email address";

  const isVerySmallScreen = height < 640;

  const horizontalPadding = Math.max(22, Math.min(30, width * 0.075));

  return (
    <SafeAreaView
      style={[
        styles.safeArea,
        {
          backgroundColor: colors.background,
        },
      ]}
      edges={["top", "bottom"]}
    >
      <View style={styles.container}>
        {/* TOP BAR */}
        <View
          style={[
            styles.topBar,
            {
              height: isVerySmallScreen ? 50 : 56,
            },
          ]}
        >
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Go back"
            hitSlop={10}
            onPress={() => router.back()}
            style={styles.backButton}
          >
            <Ionicons
              name="chevron-back"
              size={25}
              color={colors.textSecondary}
            />
          </Pressable>

          <View style={styles.logo}>
            <Text
              style={[
                styles.logoOne,
                {
                  color: colors.primary,
                  fontSize: isVerySmallScreen ? 35 : 39,
                },
              ]}
            >
              1
            </Text>

            <View style={styles.logoGoWrapper}>
              <Text
                style={[
                  styles.logoGo,
                  {
                    color: colors.textPrimary,
                    fontSize: isVerySmallScreen ? 35 : 39,
                  },
                ]}
              >
                Go
              </Text>

              <View
                style={[
                  styles.logoAccentLine,
                  {
                    backgroundColor: colors.accent,
                  },
                ]}
              />
            </View>
          </View>

          <View style={styles.topBarSpacer} />
        </View>

        {/* CONTENT */}
        <View
          style={[
            styles.content,
            {
              paddingHorizontal: horizontalPadding,
            },
          ]}
        >
          <View
            style={[
              styles.iconCircle,
              {
                backgroundColor: colors.primary,
              },
            ]}
          >
            <Ionicons name="mail-outline" size={34} color="#FFFFFF" />
          </View>

          <Text
            style={[
              styles.title,
              {
                color: colors.textPrimary,
              },
            ]}
          >
            Check your email
          </Text>

          <Text
            style={[
              styles.subtitle,
              {
                color: colors.textSecondary,
              },
            ]}
          >
            We sent a secure sign-in link to:
          </Text>

          <Text
            numberOfLines={1}
            ellipsizeMode="middle"
            style={[
              styles.email,
              {
                color: colors.textPrimary,
              },
            ]}
          >
            {email}
          </Text>

          <View
            style={[
              styles.card,
              {
                backgroundColor: colors.surface,
                borderColor: colors.border,
              },
            ]}
          >
            <Text
              style={[
                styles.cardTitle,
                {
                  color: colors.textPrimary,
                },
              ]}
            >
              Almost there
            </Text>

            <Text
              style={[
                styles.cardText,
                {
                  color: colors.textSecondary,
                },
              ]}
            >
              Open the email from 1Go and tap the sign-in link. Your app will
              continue automatically.
            </Text>
          </View>

          <Text
            style={[
              styles.helpText,
              {
                color: colors.textSecondary,
              },
            ]}
          >
            Didn't receive it? Check your spam or promotions folder.
          </Text>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Use a different email"
            onPress={() => router.back()}
            style={styles.changeEmailButton}
          >
            <Text
              style={[
                styles.changeEmailText,
                {
                  color: colors.primary,
                },
              ]}
            >
              Use a different email
            </Text>
          </Pressable>
        </View>

        {/* FOOTER */}
        <View style={styles.footer}>
          <Text
            style={[
              styles.tagline,
              {
                color: colors.textSecondary,
              },
            ]}
          >
            <Text style={{ color: colors.textPrimary }}>1Go</Text>
            {"  •  "}
            Real People. Live Conversations. New Connections.
          </Text>
        </View>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
  },

  container: {
    flex: 1,
    paddingTop: 6,
    paddingBottom: 6,
  },

  topBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
  },

  backButton: {
    width: 42,
    height: 42,
    alignItems: "center",
    justifyContent: "center",
  },

  topBarSpacer: {
    width: 42,
    height: 42,
  },

  logo: {
    flexDirection: "row",
    alignItems: "flex-end",
    justifyContent: "center",
  },

  logoOne: {
    lineHeight: 42,
    fontWeight: "900",
    fontStyle: "italic",
    letterSpacing: -4,
  },

  logoGoWrapper: {
    position: "relative",
    marginLeft: 1,
    paddingBottom: 3,
  },

  logoGo: {
    lineHeight: 42,
    fontWeight: "900",
    letterSpacing: -3,
  },

  logoAccentLine: {
    position: "absolute",
    left: 2,
    right: 2,
    bottom: 0,
    height: 2.5,
    borderRadius: 2,
  },

  content: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
  },

  iconCircle: {
    width: 72,
    height: 72,
    borderRadius: 36,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 24,
  },

  title: {
    textAlign: "center",
    fontSize: 28,
    lineHeight: 34,
    fontWeight: "900",
    letterSpacing: -0.7,
  },

  subtitle: {
    marginTop: 10,
    textAlign: "center",
    fontSize: 14.5,
    lineHeight: 21,
    fontWeight: "500",
  },

  email: {
    marginTop: 4,
    textAlign: "center",
    fontSize: 15,
    lineHeight: 21,
    fontWeight: "800",
  },

  card: {
    width: "100%",
    borderWidth: 1.5,
    borderRadius: 19,
    paddingHorizontal: 19,
    paddingVertical: 18,
    marginTop: 32,
  },

  cardTitle: {
    fontSize: 15,
    lineHeight: 21,
    fontWeight: "800",
  },

  cardText: {
    marginTop: 7,
    fontSize: 13,
    lineHeight: 19,
    fontWeight: "500",
  },

  helpText: {
    marginTop: 24,
    textAlign: "center",
    fontSize: 13,
    lineHeight: 20,
    fontWeight: "500",
  },

  changeEmailButton: {
    marginTop: 18,
    paddingVertical: 5,
  },

  changeEmailText: {
    fontSize: 13.5,
    lineHeight: 20,
    fontWeight: "700",
  },

  footer: {
    alignItems: "center",
  },

  tagline: {
    textAlign: "center",
    fontSize: 10,
    lineHeight: 15,
    fontWeight: "500",
  },
});

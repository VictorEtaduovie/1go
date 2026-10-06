import React, { useState } from "react";
import { Alert } from "react-native";

import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useColorScheme,
  useWindowDimensions,
  View,
} from "react-native";

import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { router } from "expo-router";

import { themes } from "@/theme/colors";

const electricAzure = themes.electricAzure;

/*
 * ============================================================
 * 1GO AUTHENTICATION — CURRENT DEVELOPMENT STATE
 * ============================================================
 *
 * CURRENT TEMPORARY FLOW:
 *
 * Welcome
 *    ↓
 * Email
 *    ↓
 * Verify Email
 *    ↓
 * Temporary code: 123456
 *    ↓
 * Name
 *    ↓
 * Interests
 *    ↓
 * For You
 *
 *
 * REAL EMAIL OTP — PAUSED
 * -----------------------
 * Supabase project:
 *     READY
 *
 * Supabase client:
 *     READY
 *
 * signInWithOtp():
 *     PREPARED
 *
 * verifyOtp():
 *     PREPARED ON VERIFY SCREEN
 *
 * Remaining:
 *     Custom SMTP / editable auth email template
 *     Change {{ .ConfirmationURL }} → {{ .Token }}
 *
 *
 * REAL GOOGLE SIGN-IN — PAUSED
 * ----------------------------
 * Package installed:
 *     @react-native-google-signin/google-signin
 *
 * Expo config plugin:
 *     ADDED
 *
 * Expo prebuild:
 *     COMPLETED
 *
 * Android package:
 *     com.victoretaduovie.onego
 *
 * Google Cloud project:
 *     CREATED
 *
 * Google Web OAuth client:
 *     CREATED
 *
 * Supabase Google provider:
 *     CONFIGURED
 *
 * Remaining:
 *     JDK 17 / Java environment
 *     Android SHA-1
 *     Android OAuth client
 *     Native development build
 *     Connect Google ID token to Supabase
 *
 * DO NOT DELETE THESE NOTES.
 * We will resume the real authentication setup later.
 * ============================================================
 */

export default function EmailScreen() {
  const colorScheme = useColorScheme();
  const { height, width } = useWindowDimensions();

  const colors =
    colorScheme === "dark" ? electricAzure.dark : electricAzure.light;

  const [email, setEmail] = useState("");
  const [isSending, setIsSending] = useState(false);
  const [isGoogleLoading, setIsGoogleLoading] = useState(false);

  const isSmallScreen = height < 700;
  const isVerySmallScreen = height < 640;

  const horizontalPadding = Math.max(22, Math.min(30, width * 0.075));

  const headerTopMargin = isVerySmallScreen ? 18 : isSmallScreen ? 26 : 36;

  const contentTopMargin = isVerySmallScreen ? 28 : isSmallScreen ? 38 : 50;

  const footerMarginTop = isVerySmallScreen ? 18 : isSmallScreen ? 24 : 32;

  const buttonHeight = isVerySmallScreen ? 54 : isSmallScreen ? 58 : 62;

  const trimmedEmail = email.trim();

  const isValidEmail =
    trimmedEmail.length > 0 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail);

  /* ============================================================
     TEMPORARY EMAIL FLOW
     ============================================================ */

  const handleContinue = async () => {
    if (!isValidEmail || isSending || isGoogleLoading) return;

    setIsSending(true);

    try {
      /*
       * ==========================================================
       * TEMPORARY DEVELOPMENT EMAIL FLOW
       * ==========================================================
       *
       * Real Supabase Email OTP is temporarily paused.
       *
       * The entered email is passed to Verify Email.
       *
       * Temporary flow:
       *
       * Email
       *   ↓
       * Verify Email
       *   ↓
       * 123456
       *   ↓
       * Name
       *
       * ----------------------------------------------------------
       * REAL SUPABASE OTP — KEEP FOR LATER
       * ----------------------------------------------------------
       *
       * import { supabase } from "@/lib/supabase";
       *
       * const { error } = await supabase.auth.signInWithOtp({
       *   email: trimmedEmail,
       *   options: {
       *     shouldCreateUser: true,
       *   },
       * });
       *
       * if (error) {
       *   throw error;
       * }
       *
       * Restore this when real Email OTP is configured.
       * ==========================================================
       */

      router.push({
        pathname: "/(auth)/verify-email",
        params: {
          email: trimmedEmail,
        },
      });
    } catch (error) {
      Alert.alert(
        "Unable to continue",
        error instanceof Error
          ? error.message
          : "We couldn't continue. Please try again.",
      );
    } finally {
      setIsSending(false);
    }
  };

  /* ============================================================
     GOOGLE SIGN-IN
     ============================================================ */

  const handleGoogleSignIn = async () => {
    if (isGoogleLoading || isSending) return;

    setIsGoogleLoading(true);

    try {
      /*
       * ==========================================================
       * GOOGLE SIGN-IN — PAUSED
       * ==========================================================
       *
       * Package:
       *     @react-native-google-signin/google-signin
       *
       * Already completed:
       *     Google Cloud project
       *     Google Web OAuth client
       *     Supabase Google provider
       *     Expo config plugin
       *     Expo prebuild
       *     Android package
       *
       * Remaining:
       *     JDK 17
       *     Android SHA-1
       *     Android OAuth client
       *     Native development build
       *     Google ID token → Supabase
       *
       * We will resume here later.
       * ==========================================================
       */

      Alert.alert(
        "Google Sign-In",
        "Google Sign-In will be connected after the native authentication setup is completed.",
      );
    } catch (error) {
      Alert.alert(
        "Unable to continue",
        error instanceof Error
          ? error.message
          : "Google Sign-In could not be completed. Please try again.",
      );
    } finally {
      setIsGoogleLoading(false);
    }
  };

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
      <KeyboardAvoidingView
        style={styles.keyboardContainer}
        behavior={Platform.OS === "ios" ? "padding" : "height"}
        keyboardVerticalOffset={Platform.OS === "ios" ? 0 : 12}
      >
        <View style={styles.container}>
          {/* =====================================================
              TOP BAR
          ===================================================== */}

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

            {/* 1GO LOGO */}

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

          {/* =====================================================
              SCROLLABLE AUTH CONTENT
          ===================================================== */}

          <ScrollView
            style={styles.scrollView}
            contentContainerStyle={[
              styles.scrollContent,
              {
                paddingBottom: 28,
              },
            ]}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode={
              Platform.OS === "ios" ? "interactive" : "on-drag"
            }
            showsVerticalScrollIndicator={false}
            bounces={false}
          >
            {/* =================================================
                HEADER
            ================================================= */}

            <View
              style={[
                styles.header,
                {
                  marginTop: headerTopMargin,
                  paddingHorizontal: horizontalPadding,
                },
              ]}
            >
              <Text
                style={[
                  styles.title,
                  {
                    color: colors.textPrimary,
                    fontSize: isVerySmallScreen ? 25 : 28,
                  },
                ]}
              >
                Sign in to 1Go
              </Text>

              <Text
                style={[
                  styles.subtitle,
                  {
                    color: colors.textSecondary,
                  },
                ]}
              >
                Continue with Google or use your email to receive a verification
                code.
              </Text>
            </View>

            {/* =================================================
                MAIN CONTENT
            ================================================= */}

            <View
              style={[
                styles.content,
                {
                  paddingHorizontal: horizontalPadding,
                  marginTop: contentTopMargin,
                },
              ]}
            >
              {/* =================================================
                  GOOGLE BUTTON
              ================================================= */}

              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Continue with Google"
                disabled={isGoogleLoading || isSending}
                onPress={handleGoogleSignIn}
                style={({ pressed }) => [
                  styles.googleButton,
                  {
                    height: buttonHeight,
                    backgroundColor: colors.surface,
                    borderColor: colors.border,
                    opacity: pressed ? 0.9 : 1,
                  },
                ]}
              >
                <Ionicons
                  name="logo-google"
                  size={20}
                  color="#4285F4"
                  style={styles.googleIcon}
                />

                <Text
                  style={[
                    styles.googleButtonText,
                    {
                      color: colors.textPrimary,
                    },
                  ]}
                >
                  {isGoogleLoading ? "Connecting..." : "Continue with Google"}
                </Text>
              </Pressable>

              {/* =================================================
                  DIVIDER
              ================================================= */}

              <View style={styles.dividerRow}>
                <View
                  style={[
                    styles.divider,
                    {
                      backgroundColor: colors.border,
                    },
                  ]}
                />

                <Text
                  style={[
                    styles.dividerText,
                    {
                      color: colors.textSecondary,
                    },
                  ]}
                >
                  OR
                </Text>

                <View
                  style={[
                    styles.divider,
                    {
                      backgroundColor: colors.border,
                    },
                  ]}
                />
              </View>

              {/* =================================================
                  EMAIL INPUT
              ================================================= */}

              <View
                style={[
                  styles.inputContainer,
                  {
                    backgroundColor: colors.surface,
                    borderColor: email ? colors.primary : colors.border,
                  },
                ]}
              >
                <Text
                  style={[
                    styles.inputLabel,
                    {
                      color: colors.textSecondary,
                    },
                  ]}
                >
                  Email address
                </Text>

                <TextInput
                  value={email}
                  onChangeText={setEmail}
                  placeholder="you@example.com"
                  placeholderTextColor={colors.disabledText}
                  keyboardType="email-address"
                  autoCapitalize="none"
                  autoCorrect={false}
                  autoComplete="email"
                  textContentType="emailAddress"
                  returnKeyType="done"
                  style={[
                    styles.input,
                    {
                      color: colors.textPrimary,
                    },
                  ]}
                />
              </View>

              {/* =================================================
                  EMAIL CONTINUE BUTTON
              ================================================= */}

              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Continue with email"
                disabled={!isValidEmail || isSending || isGoogleLoading}
                onPress={handleContinue}
                style={({ pressed }) => [
                  styles.continueButton,
                  {
                    height: buttonHeight,
                    backgroundColor: isValidEmail
                      ? pressed
                        ? colors.primaryPressed
                        : colors.primary
                      : colors.disabledBackground,
                    opacity: pressed && isValidEmail ? 0.94 : 1,
                  },
                ]}
              >
                <Text
                  style={[
                    styles.continueButtonText,
                    {
                      color: isValidEmail ? "#FFFFFF" : colors.disabledText,
                    },
                  ]}
                >
                  {isSending ? "Continuing..." : "Continue with Email"}
                </Text>
              </Pressable>

              {/* =================================================
                  SECURITY NOTE
              ================================================= */}

              <Text
                style={[
                  styles.securityText,
                  {
                    color: colors.textSecondary,
                  },
                ]}
              >
                We'll use your email to help secure your 1Go account.
              </Text>
            </View>

            {/* =================================================
                FOOTER
            ================================================= */}

            <View
              style={[
                styles.footer,
                {
                  paddingHorizontal: horizontalPadding,
                  paddingTop: footerMarginTop,
                },
              ]}
            >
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
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
  },

  keyboardContainer: {
    flex: 1,
  },

  container: {
    flex: 1,
    paddingTop: 6,
  },

  scrollView: {
    flex: 1,
  },

  scrollContent: {
    flexGrow: 1,
  },

  /* ============================================================
      TOP BAR
  ============================================================ */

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

  /* ============================================================
      LOGO
  ============================================================ */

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

  /* ============================================================
      HEADER
  ============================================================ */

  header: {
    alignItems: "flex-start",
  },

  title: {
    lineHeight: 34,
    fontWeight: "900",
    letterSpacing: -0.7,
  },

  subtitle: {
    marginTop: 7,
    fontSize: 14.5,
    lineHeight: 21,
    fontWeight: "500",
  },

  /* ============================================================
      CONTENT
  ============================================================ */

  content: {
    width: "100%",
  },

  /* ============================================================
      GOOGLE BUTTON
  ============================================================ */

  googleButton: {
    borderRadius: 17,
    borderWidth: 1.5,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 18,
  },

  googleIcon: {
    marginRight: 10,
  },

  googleButtonText: {
    fontSize: 15.5,
    fontWeight: "800",
  },

  /* ============================================================
      DIVIDER
  ============================================================ */

  dividerRow: {
    flexDirection: "row",
    alignItems: "center",
    marginVertical: 20,
  },

  divider: {
    flex: 1,
    height: 1,
  },

  dividerText: {
    marginHorizontal: 12,
    fontSize: 11,
    fontWeight: "700",
    letterSpacing: 0.8,
  },

  /* ============================================================
      EMAIL INPUT
  ============================================================ */

  inputContainer: {
    minHeight: 70,
    borderRadius: 17,
    borderWidth: 1.5,
    paddingHorizontal: 19,
    paddingTop: 10,
    justifyContent: "center",
  },

  inputLabel: {
    fontSize: 11.5,
    lineHeight: 16,
    fontWeight: "500",
  },

  input: {
    padding: 0,
    marginTop: 1,
    fontSize: 15.5,
    lineHeight: 21,
    fontWeight: "600",
  },

  /* ============================================================
      EMAIL BUTTON
  ============================================================ */

  continueButton: {
    marginTop: 16,
    borderRadius: 32,
    alignItems: "center",
    justifyContent: "center",
  },

  continueButtonText: {
    fontSize: 16,
    fontWeight: "800",
  },

  /* ============================================================
      SECURITY TEXT
  ============================================================ */

  securityText: {
    marginTop: 12,
    textAlign: "center",
    fontSize: 11.5,
    lineHeight: 17,
    fontWeight: "500",
  },

  /* ============================================================
      FOOTER
  ============================================================ */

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

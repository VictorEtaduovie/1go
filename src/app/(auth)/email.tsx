import React, { useState } from "react";
import { Alert, Pressable, StyleSheet, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { router } from "expo-router";

import { useAppTheme } from "@/features/auth/AuthProvider";
import { prepareEmailAccess } from "../../features/auth/authFlow";
import {
  AuthButton,
  AuthInput,
  AuthScreenLayout,
} from "../../components/auth/AuthScreenLayout";

export default function EmailScreen() {
  const { colors } = useAppTheme();
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const isValidEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());

  const handleContinue = async () => {
    if (!isValidEmail || busy) return;
    setBusy(true);
    setError("");

    try {
      const result = await prepareEmailAccess(email);

      if (result.switchingFromAnonymousSession) {
        const shouldSwitch = await new Promise<boolean>((resolve) => {
          Alert.alert(
            "Switch account?",
            "This device currently has a temporary development account. Continuing with this email will switch to the email account. Data saved only to the temporary account will remain attached to that temporary account.",
            [
              {
                text: "Stay here",
                style: "cancel",
                onPress: () => resolve(false),
              },
              { text: "Continue", onPress: () => resolve(true) },
            ],
            { cancelable: true, onDismiss: () => resolve(false) },
          );
        });
        if (!shouldSwitch) return;
      }

      if (result.registered) {
        router.push({
          pathname: "/(auth)/signin",
          params: { email: result.normalizedEmail },
        });
        return;
      }

      router.push({
        pathname: "/(auth)/verify-email",
        params: {
          email: result.normalizedEmail,
          linkAnonymousAccount: result.linkAnonymousAccount ? "true" : "false",
          pendingPassword: result.pendingPassword ? "true" : "false",
          otpType: result.otpType,
        },
      });
    } catch (caught) {
      const message =
        caught instanceof Error
          ? caught.message
          : "We couldn't continue. Please try again.";
      setError(message);
    } finally {
      setBusy(false);
    }
  };

  /*
   * GOOGLE SIGN-IN — PAUSED
   *
   * Keep the existing setup notes from the original 1Go email screen:
   * - @react-native-google-signin/google-signin package is installed.
   * - Expo config plugin and prebuild were completed.
   * - Android package: com.victoretaduovie.onego.
   * - Google Cloud project, Web OAuth client and Supabase Google provider
   *   were configured.
   * - Remaining native work: JDK 17, Android SHA-1, Android OAuth client,
   *   native development build and Google ID token -> Supabase connection.
   *
   * The button stays visible, but Google authentication remains paused.
   */
  const handleGoogle = () => {
    Alert.alert(
      "Google Sign-In",
      "Google Sign-In will be connected after the native authentication setup is completed.",
    );
  };

  return (
    <AuthScreenLayout
      title="Sign in to 1Go"
      subtitle="Enter your email address. We'll check your account and take you to the right next step."
    >
      <Pressable
        accessibilityRole="button"
        onPress={handleGoogle}
        style={({ pressed }) => [
          styles.googleButton,
          {
            backgroundColor: colors.surface,
            borderColor: colors.border,
            opacity: pressed ? 0.9 : 1,
          },
        ]}
      >
        <Ionicons name="logo-google" size={20} color="#4285F4" />
        <Text style={[styles.googleText, { color: colors.textPrimary }]}>
          Continue with Google
        </Text>
      </Pressable>

      <View style={styles.dividerRow}>
        <View style={[styles.divider, { backgroundColor: colors.border }]} />
        <Text style={[styles.dividerText, { color: colors.textSecondary }]}>
          OR
        </Text>
        <View style={[styles.divider, { backgroundColor: colors.border }]} />
      </View>

      <AuthInput
        label="Email address"
        value={email}
        onChangeText={(value) => {
          setEmail(value);
          if (error) setError("");
        }}
        placeholder="you@example.com"
        keyboardType="email-address"
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete="email"
        textContentType="emailAddress"
        returnKeyType="go"
        onSubmitEditing={() => void handleContinue()}
        colors={colors}
        error={error}
      />

      <AuthButton
        label="Continue with Email"
        busyLabel="Checking email..."
        busy={busy}
        disabled={!isValidEmail}
        onPress={() => void handleContinue()}
        colors={colors}
      />

      <Text style={[styles.securityText, { color: colors.textSecondary }]}>
        Your email is used to identify your 1Go account and protect your
        sign-in.
      </Text>
    </AuthScreenLayout>
  );
}

const styles = StyleSheet.create({
  googleButton: {
    height: 59,
    borderRadius: 16,
    borderWidth: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 11,
  },
  googleText: { fontSize: 14, lineHeight: 20, fontWeight: "700" },
  dividerRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    marginVertical: 3,
  },
  divider: { flex: 1, height: 1 },
  dividerText: { fontSize: 11, fontWeight: "800", letterSpacing: 0.7 },
  securityText: {
    textAlign: "center",
    fontSize: 11.5,
    lineHeight: 17,
    marginTop: 2,
  },
});

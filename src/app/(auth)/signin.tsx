import { Ionicons } from "@expo/vector-icons";
import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useColorScheme,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { useAuth } from "@/features/auth/AuthProvider";
import { supabase } from "@/lib/supabase";
import { themes } from "@/theme/colors";

export default function SignInScreen() {
  const colorScheme = useColorScheme();
  const colors =
    colorScheme === "dark"
      ? themes.electricAzure.dark
      : themes.electricAzure.light;

  const params = useLocalSearchParams<{ email?: string }>();
  const email = (params.email ?? "").trim().toLowerCase();

  const { refreshSession } = useAuth();

  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");

  const handleSignIn = async () => {
    setErrorMessage("");

    if (!email) {
      setErrorMessage(
        "Your email address is missing. Please return and enter your email again.",
      );
      return;
    }

    if (!password.trim()) {
      setErrorMessage("Please enter your password.");
      return;
    }

    try {
      setLoading(true);

      const { error } = await supabase.auth.signInWithPassword({
        email,
        password,
      });

      if (error) {
        const message = error.message.toLowerCase();

        if (
          message.includes("invalid login credentials") ||
          message.includes("invalid_credentials")
        ) {
          setErrorMessage("Incorrect email or password. Please try again.");
        } else if (
          message.includes("email not confirmed") ||
          message.includes("email_not_confirmed")
        ) {
          setErrorMessage(
            "Please verify your email address before signing in.",
          );
        } else {
          setErrorMessage(error.message);
        }

        return;
      }

      // Refresh the application session after Supabase signs the user in.
      // The existing auth layout should handle onboarding-aware routing.
      await refreshSession();
    } catch (error) {
      console.error("[1Go Sign In]", error);
      setErrorMessage(
        "We couldn't sign you in. Please check your connection and try again.",
      );
    } finally {
      setLoading(false);
    }
  };

  const handleForgotPassword = () => {
    setErrorMessage("");

    if (!email) {
      setErrorMessage(
        "Your email address is missing. Please return and enter it again.",
      );
      return;
    }

    router.push({
      pathname: "/(auth)/forgot-password",
      params: { email },
    });
  };

  return (
    <SafeAreaView
      style={[styles.safeArea, { backgroundColor: colors.background }]}
      edges={["top", "bottom"]}
    >
      <KeyboardAvoidingView
        style={styles.keyboardContainer}
        behavior={Platform.OS === "ios" ? "padding" : "height"}
      >
        <ScrollView
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <View style={styles.container}>
            <Pressable
              onPress={() => router.back()}
              hitSlop={10}
              style={styles.backButton}
            >
              <Ionicons
                name="chevron-back"
                size={25}
                color={colors.textPrimary}
              />
            </Pressable>

            <View style={styles.heading}>
              <Text style={[styles.title, { color: colors.textPrimary }]}>
                Welcome back
              </Text>

              <Text style={[styles.subtitle, { color: colors.textSecondary }]}>
                Sign in to continue your conversations on 1Go.
              </Text>
            </View>

            <View style={styles.form}>
              <Text style={[styles.label, { color: colors.textPrimary }]}>
                Email address
              </Text>

              <View
                style={[
                  styles.inputContainer,
                  {
                    backgroundColor: colors.disabledBackground,
                    borderColor: colors.divider,
                  },
                ]}
              >
                <Ionicons
                  name="mail-outline"
                  size={19}
                  color={colors.textSecondary}
                />

                <TextInput
                  value={email}
                  editable={false}
                  selectTextOnFocus={false}
                  style={[styles.input, { color: colors.textSecondary }]}
                  accessibilityLabel="Registered email address"
                />
                <Ionicons
                  name="lock-closed-outline"
                  size={17}
                  color={colors.textSecondary}
                />
              </View>

              <Text style={[styles.label, { color: colors.textPrimary }]}>
                Password
              </Text>

              <View
                style={[
                  styles.inputContainer,
                  {
                    backgroundColor: colors.inputBackground,
                    borderColor: errorMessage
                      ? colors.warning
                      : colors.inputBorder,
                  },
                ]}
              >
                <Ionicons
                  name="lock-closed-outline"
                  size={19}
                  color={colors.textSecondary}
                />

                <TextInput
                  value={password}
                  onChangeText={(value) => {
                    setPassword(value);
                    if (errorMessage) setErrorMessage("");
                  }}
                  placeholder="Enter your password"
                  placeholderTextColor={colors.disabledText}
                  secureTextEntry={!showPassword}
                  autoCapitalize="none"
                  autoCorrect={false}
                  returnKeyType="done"
                  onSubmitEditing={handleSignIn}
                  style={[styles.input, { color: colors.textPrimary }]}
                  editable={!loading}
                />

                <Pressable
                  onPress={() => setShowPassword((current) => !current)}
                  hitSlop={10}
                  accessibilityRole="button"
                  accessibilityLabel={
                    showPassword ? "Hide password" : "Show password"
                  }
                >
                  <Ionicons
                    name={showPassword ? "eye-off-outline" : "eye-outline"}
                    size={20}
                    color={colors.textSecondary}
                  />
                </Pressable>
              </View>

              <Pressable
                onPress={handleForgotPassword}
                style={styles.forgotPassword}
                disabled={loading}
              >
                <Text style={[styles.forgotText, { color: colors.primary }]}>
                  Forgot password?
                </Text>
              </Pressable>

              {errorMessage ? (
                <View
                  style={[
                    styles.errorContainer,
                    { backgroundColor: colors.disabledBackground },
                  ]}
                >
                  <Ionicons
                    name="alert-circle-outline"
                    size={18}
                    color={colors.warning}
                  />
                  <Text
                    style={[styles.errorText, { color: colors.textPrimary }]}
                  >
                    {errorMessage}
                  </Text>
                </View>
              ) : null}

              <Pressable
                onPress={handleSignIn}
                disabled={loading || !email || !password.trim()}
                style={[
                  styles.signInButton,
                  {
                    backgroundColor: colors.primary,
                    opacity: loading || !email || !password.trim() ? 0.55 : 1,
                  },
                ]}
              >
                {loading ? (
                  <ActivityIndicator color="#FFFFFF" />
                ) : (
                  <Text style={styles.signInButtonText}>Sign In</Text>
                )}
              </Pressable>
            </View>
          </View>
        </ScrollView>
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
  scrollContent: {
    flexGrow: 1,
  },
  container: {
    flex: 1,
    paddingHorizontal: 22,
    paddingTop: 12,
    paddingBottom: 35,
  },
  backButton: {
    width: 44,
    height: 44,
    alignItems: "center",
    justifyContent: "center",
  },
  heading: {
    marginTop: 48,
    marginBottom: 38,
  },
  title: {
    fontSize: 29,
    fontWeight: "800",
    letterSpacing: -0.7,
  },
  subtitle: {
    fontSize: 14,
    lineHeight: 21,
    marginTop: 10,
  },
  form: {
    width: "100%",
  },
  label: {
    fontSize: 13,
    fontWeight: "600",
    marginBottom: 9,
  },
  inputContainer: {
    minHeight: 56,
    borderWidth: 1,
    borderRadius: 13,
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 15,
    marginBottom: 23,
  },
  input: {
    flex: 1,
    minWidth: 0,
    fontSize: 15,
    paddingVertical: 13,
    marginLeft: 11,
  },
  forgotPassword: {
    alignSelf: "flex-end",
    marginTop: -7,
    marginBottom: 25,
    paddingVertical: 5,
  },
  forgotText: {
    fontSize: 13,
    fontWeight: "600",
  },
  errorContainer: {
    flexDirection: "row",
    alignItems: "center",
    padding: 12,
    borderRadius: 11,
    marginBottom: 18,
    gap: 9,
  },
  errorText: {
    flex: 1,
    fontSize: 12,
    lineHeight: 18,
  },
  signInButton: {
    minHeight: 54,
    borderRadius: 13,
    alignItems: "center",
    justifyContent: "center",
    marginTop: 5,
  },
  signInButtonText: {
    color: "#FFFFFF",
    fontSize: 15,
    fontWeight: "700",
  },
});

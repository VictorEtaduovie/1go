import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { Text } from "react-native";

import {
  AuthButton,
  AuthInput,
  AuthScreenLayout,
  PasswordVisibilityButton,
} from "../../components/auth/AuthScreenLayout";
import { useAppTheme, useAuth } from "@/features/auth/AuthProvider";
import {
  completeEmailRegistration,
  getRouteAfterAuthentication,
} from "../../features/auth/authFlow";

export default function SetPasswordScreen() {
  const params = useLocalSearchParams<{
    email?: string | string[];
    linkAnonymousAccount?: string | string[];
    pendingPassword?: string | string[];
  }>();
  const emailValue = Array.isArray(params.email)
    ? params.email[0]
    : params.email;
  const linkValue = Array.isArray(params.linkAnonymousAccount)
    ? params.linkAnonymousAccount[0]
    : params.linkAnonymousAccount;
  const pendingValue = Array.isArray(params.pendingPassword)
    ? params.pendingPassword[0]
    : params.pendingPassword;
  const email = (emailValue || "").trim().toLowerCase();
  const linkAnonymousAccount = linkValue === "true";
  const pendingPassword = pendingValue === "true";

  const { colors } = useAppTheme();
  const { refreshSession } = useAuth();
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmation, setShowConfirmation] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const handleCreatePassword = async () => {
    if (!email || busy) return;
    setBusy(true);
    setError("");

    try {
      const hasSession = await completeEmailRegistration(
        email,
        password,
        confirmation,
        linkAnonymousAccount,
        pendingPassword,
      );
      if (!hasSession) {
        router.replace({ pathname: "/(auth)/signin", params: { email } });
        return;
      }
      await refreshSession();
      const destination = await getRouteAfterAuthentication(null);
      router.replace(destination as never);
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : "We couldn't finish creating your account. Please try again.",
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthScreenLayout
      title="Create your password"
      subtitle="Your email has been verified. Create a password to secure your 1Go account."
      email={email}
    >
      <AuthInput
        label="New password"
        value={password}
        onChangeText={(value: string) => {
          setPassword(value);
          if (error) setError("");
        }}
        placeholder="Create a password"
        secureTextEntry={!showPassword}
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete="new-password"
        textContentType="newPassword"
        returnKeyType="next"
        colors={colors}
        trailing={
          <PasswordVisibilityButton
            visible={showPassword}
            onPress={() => setShowPassword((value) => !value)}
            colors={colors}
          />
        }
      />

      <AuthInput
        label="Confirm password"
        value={confirmation}
        onChangeText={(value) => {
          setConfirmation(value);
          if (error) setError("");
        }}
        placeholder="Enter your password again"
        secureTextEntry={!showConfirmation}
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete="new-password"
        textContentType="newPassword"
        returnKeyType="done"
        onSubmitEditing={() => void handleCreatePassword()}
        colors={colors}
        trailing={
          <PasswordVisibilityButton
            visible={showConfirmation}
            onPress={() => setShowConfirmation((value) => !value)}
            colors={colors}
          />
        }
      />

      <Text
        style={{ color: colors.textSecondary, fontSize: 11.5, lineHeight: 17 }}
      >
        Use at least 8 characters, including at least one letter and one number.
      </Text>

      {error ? (
        <Text style={{ color: colors.warning, fontSize: 12, lineHeight: 17 }}>
          {error}
        </Text>
      ) : null}

      <AuthButton
        label="Create account"
        busyLabel="Securing your account..."
        busy={busy}
        disabled={!email || !password || !confirmation}
        onPress={() => void handleCreatePassword()}
        colors={colors}
      />
    </AuthScreenLayout>
  );
}

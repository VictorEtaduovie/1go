import React, { useState } from "react";
import { Alert, Text } from "react-native";
import { router, useLocalSearchParams } from "expo-router";

import { useAppTheme } from "@/features/auth/AuthProvider";
import {
  completeAuthPasswordRecovery,
  DEV_AUTH_OTP_ENABLED,
  sendAuthPasswordRecovery,
} from "../../features/auth/authFlow";
import {
  AuthButton,
  AuthInput,
  AuthScreenLayout,
  AuthTextAction,
  PasswordVisibilityButton,
} from "../../components/auth/AuthScreenLayout";

export default function ForgotPasswordScreen() {
  const params = useLocalSearchParams<{ email?: string | string[] }>();
  const emailValue = Array.isArray(params.email)
    ? params.email[0]
    : params.email;
  const email = (emailValue || "").trim().toLowerCase();

  const { colors } = useAppTheme();
  const [codeSent, setCodeSent] = useState(false);
  const [code, setCode] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const handleSendCode = async () => {
    if (!email || busy) return;
    setBusy(true);
    setError("");
    try {
      await sendAuthPasswordRecovery(email);
      setCodeSent(true);
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : "We couldn't request a recovery code.",
      );
    } finally {
      setBusy(false);
    }
  };

  const handleResetPassword = async () => {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await completeAuthPasswordRecovery(
        email,
        code,
        newPassword,
        confirmPassword,
      );
      Alert.alert(
        "Password updated",
        "Your password has been reset. You can now sign in with your new password.",
        [
          {
            text: "Continue",
            onPress: () =>
              router.replace({ pathname: "/(auth)/signin", params: { email } }),
          },
        ],
      );
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : "We couldn't reset your password. Please try again.",
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthScreenLayout
      title="Reset your password"
      subtitle="We'll help you verify your email and choose a new password."
      email={email}
    >
      {!email ? (
        <Text style={{ color: colors.warning, fontSize: 13, lineHeight: 19 }}>
          No email address was provided. Return to sign-in and enter your email
          again.
        </Text>
      ) : null}

      {!codeSent ? (
        <>
          <Text
            style={{
              color: colors.textSecondary,
              fontSize: 12.5,
              lineHeight: 19,
            }}
          >
            We'll send a six-digit recovery code to the email address shown
            above.
          </Text>
          <AuthButton
            label="Send recovery code"
            busyLabel="Preparing code..."
            busy={busy}
            disabled={!email}
            onPress={() => void handleSendCode()}
            colors={colors}
          />
        </>
      ) : (
        <>
          {DEV_AUTH_OTP_ENABLED ? (
            <Text
              style={{
                color: colors.textSecondary,
                fontSize: 12,
                lineHeight: 18,
              }}
            >
              Development mode is enabled. Use the temporary code 123456. No
              email has been sent.
            </Text>
          ) : (
            <Text
              style={{
                color: colors.textSecondary,
                fontSize: 12,
                lineHeight: 18,
              }}
            >
              Enter the six-digit code sent to your email address.
            </Text>
          )}

          <AuthInput
            label="Six-digit recovery code"
            value={code}
            onChangeText={(value) =>
              setCode(value.replace(/\D/g, "").slice(0, 6))
            }
            placeholder="123456"
            keyboardType="number-pad"
            inputMode="numeric"
            maxLength={6}
            autoCapitalize="none"
            colors={colors}
          />

          <AuthInput
            label="New password"
            value={newPassword}
            onChangeText={setNewPassword}
            placeholder="Create a new password"
            secureTextEntry={!showPassword}
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="new-password"
            textContentType="newPassword"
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
            label="Confirm new password"
            value={confirmPassword}
            onChangeText={setConfirmPassword}
            placeholder="Enter the new password again"
            secureTextEntry={!showConfirmPassword}
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="new-password"
            textContentType="newPassword"
            colors={colors}
            trailing={
              <PasswordVisibilityButton
                visible={showConfirmPassword}
                onPress={() => setShowConfirmPassword((value) => !value)}
                colors={colors}
              />
            }
          />

          <Text
            style={{
              color: colors.textSecondary,
              fontSize: 11.5,
              lineHeight: 17,
            }}
          >
            Use at least 8 characters, including at least one letter and one
            number.
          </Text>

          {error ? (
            <Text
              style={{ color: colors.warning, fontSize: 12, lineHeight: 17 }}
            >
              {error}
            </Text>
          ) : null}

          <AuthButton
            label="Reset password"
            busyLabel="Updating password..."
            busy={busy}
            disabled={code.length !== 6 || !newPassword || !confirmPassword}
            onPress={() => void handleResetPassword()}
            colors={colors}
          />

          <AuthTextAction
            label="Resend recovery code"
            colors={colors}
            disabled={busy}
            onPress={() => {
              setCodeSent(false);
              setCode("");
              setNewPassword("");
              setConfirmPassword("");
            }}
          />
        </>
      )}

      {error && !codeSent ? (
        <Text style={{ color: colors.warning, fontSize: 12, lineHeight: 17 }}>
          {error}
        </Text>
      ) : null}

      <AuthTextAction
        label="Back to login"
        colors={colors}
        disabled={busy}
        onPress={() =>
          router.replace({ pathname: "/(auth)/signin", params: { email } })
        }
      />
    </AuthScreenLayout>
  );
}

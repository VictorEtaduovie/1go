import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useRef, useState } from "react";
import {
  Alert,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";

import { useAppTheme } from "@/features/auth/AuthProvider";
import {
  AuthButton,
  AuthScreenLayout,
} from "../../components/auth/AuthScreenLayout";
import {
  DEVELOPMENT_EMAIL_OTP,
  DEV_AUTH_OTP_ENABLED,
  resendRegistrationCode,
  verifyRegistrationCode,
  type RegistrationOtpType,
} from "../../features/auth/authFlow";

export default function VerifyEmailScreen() {
  const params = useLocalSearchParams<{
    email?: string | string[];
    linkAnonymousAccount?: string | string[];
    otpType?: string | string[];
    pendingPassword?: string | string[];
  }>();

  const emailValue = Array.isArray(params.email)
    ? params.email[0]
    : params.email;
  const linkValue = Array.isArray(params.linkAnonymousAccount)
    ? params.linkAnonymousAccount[0]
    : params.linkAnonymousAccount;
  const otpTypeValue = Array.isArray(params.otpType)
    ? params.otpType[0]
    : params.otpType;
  const pendingValue = Array.isArray(params.pendingPassword)
    ? params.pendingPassword[0]
    : params.pendingPassword;

  const email = (emailValue || "").trim().toLowerCase();
  const linkAnonymousAccount = linkValue === "true";
  const pendingPassword = pendingValue === "true";
  const otpType: RegistrationOtpType =
    otpTypeValue === "email_change" ? "email_change" : "email";

  const { colors } = useAppTheme();
  const [code, setCode] = useState(["", "", "", "", "", ""]);
  const [focusedIndex, setFocusedIndex] = useState<number | null>(null);
  const [secondsLeft, setSecondsLeft] = useState(42);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const inputRefs = useRef<Array<TextInput | null>>([]);

  const enteredCode = code.join("");
  const complete = enteredCode.length === 6;

  useEffect(() => {
    if (secondsLeft <= 0) return;
    const timer = setTimeout(
      () => setSecondsLeft((current) => Math.max(0, current - 1)),
      1000,
    );
    return () => clearTimeout(timer);
  }, [secondsLeft]);

  const handleCodeChange = (value: string, index: number) => {
    const digits = value.replace(/\D/g, "");
    if (digits.length > 1) {
      const pasted = digits.slice(0, 6).split("");
      const next = ["", "", "", "", "", ""];
      pasted.forEach((digit, pastedIndex) => {
        next[pastedIndex] = digit;
      });
      setCode(next);
      setError("");
      inputRefs.current[Math.min(pasted.length - 1, 5)]?.focus();
      return;
    }
    const next = [...code];
    next[index] = digits;
    setCode(next);
    setError("");
    if (digits && index < 5) inputRefs.current[index + 1]?.focus();
  };

  const handleKeyPress = (event: any, index: number) => {
    if (event.nativeEvent.key === "Backspace" && !code[index] && index > 0) {
      inputRefs.current[index - 1]?.focus();
    }
  };

  const handleResend = async () => {
    if (secondsLeft > 0 || busy || !email) return;
    setBusy(true);
    setError("");
    try {
      await resendRegistrationCode(
        email,
        linkAnonymousAccount,
        pendingPassword,
      );
      setCode(["", "", "", "", "", ""]);
      setSecondsLeft(42);
      inputRefs.current[0]?.focus();
      if (DEV_AUTH_OTP_ENABLED) {
        Alert.alert(
          "Development code",
          `Use ${DEVELOPMENT_EMAIL_OTP} to continue. No email has been sent.`,
        );
      } else {
        Alert.alert(
          "Code sent",
          "A new verification code has been sent to your email address.",
        );
      }
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : "We couldn't resend the code.",
      );
    } finally {
      setBusy(false);
    }
  };

  const handleVerify = async () => {
    if (!complete || busy || !email) return;
    setBusy(true);
    setError("");
    try {
      await verifyRegistrationCode(email, enteredCode, otpType);
      router.replace({
        pathname: "/(auth)/set-password" as any,
        params: {
          email,
          linkAnonymousAccount: linkAnonymousAccount ? "true" : "false",
          pendingPassword: pendingPassword ? "true" : "false",
        },
      });
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : "We couldn't verify your email. Please try again.",
      );
    } finally {
      setBusy(false);
    }
  };

  const timerLabel = `00:${String(secondsLeft).padStart(2, "0")}`;

  return (
    <AuthScreenLayout
      title="Verify your email"
      subtitle="Enter the six-digit verification code to continue."
      email={email}
    >
      {DEV_AUTH_OTP_ENABLED ? (
        <Text style={[styles.note, { color: colors.textSecondary }]}>
          Development mode is enabled. Use the temporary code 123456. No email
          has been sent.
        </Text>
      ) : (
        <Text style={[styles.note, { color: colors.textSecondary }]}>
          Check your inbox and enter the code we sent you.
        </Text>
      )}

      <View style={styles.codeRow}>
        {code.map((digit, index) => (
          <TextInput
            key={index}
            ref={(ref) => {
              inputRefs.current[index] = ref;
            }}
            value={digit}
            onChangeText={(value) => handleCodeChange(value, index)}
            onFocus={() => setFocusedIndex(index)}
            onBlur={() => setFocusedIndex(null)}
            onKeyPress={(event) => handleKeyPress(event, index)}
            keyboardType="number-pad"
            inputMode="numeric"
            maxLength={6}
            selectTextOnFocus
            textAlign="center"
            editable={!busy}
            style={[
              styles.codeInput,
              {
                backgroundColor: colors.surface,
                borderColor:
                  focusedIndex === index ? colors.primary : colors.border,
                color: colors.textPrimary,
              },
            ]}
          />
        ))}
      </View>

      {error ? (
        <Text style={[styles.error, { color: colors.warning }]}>{error}</Text>
      ) : null}

      <AuthButton
        label="Verify email"
        busyLabel="Verifying..."
        busy={busy}
        disabled={!email || !complete}
        onPress={() => void handleVerify()}
        colors={colors}
      />

      <View style={styles.resendRow}>
        {secondsLeft > 0 ? (
          <Text style={[styles.resendText, { color: colors.textSecondary }]}>
            Resend code in{" "}
            <Text style={{ color: colors.textPrimary, fontWeight: "800" }}>
              {timerLabel}
            </Text>
          </Text>
        ) : (
          <Pressable
            onPress={() => void handleResend()}
            disabled={busy}
            hitSlop={8}
          >
            <Text style={[styles.resendLink, { color: colors.primary }]}>
              Resend code
            </Text>
          </Pressable>
        )}
      </View>

      <Pressable
        onPress={() => router.replace("/(auth)/email")}
        disabled={busy}
        hitSlop={8}
        style={styles.changeEmail}
      >
        <Text style={[styles.changeEmailText, { color: colors.primary }]}>
          Use a different email
        </Text>
      </Pressable>
    </AuthScreenLayout>
  );
}

const styles = StyleSheet.create({
  note: { fontSize: 12.5, lineHeight: 19, textAlign: "center" },
  codeRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    gap: 6,
  },
  codeInput: {
    flex: 1,
    minWidth: 0,
    height: 53,
    borderRadius: 13,
    borderWidth: 1.5,
    padding: 0,
    fontSize: 18,
    fontWeight: "800",
  },
  error: {
    fontSize: 12,
    lineHeight: 17,
    fontWeight: "600",
    textAlign: "center",
  },
  resendRow: { minHeight: 27, alignItems: "center", justifyContent: "center" },
  resendText: { fontSize: 12, lineHeight: 18 },
  resendLink: { fontSize: 13, lineHeight: 19, fontWeight: "800" },
  changeEmail: { alignSelf: "center", paddingVertical: 6 },
  changeEmailText: { fontSize: 13, lineHeight: 19, fontWeight: "700" },
});

import React, { type ReactNode } from "react";
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  type TextInputProps,
  View,
  useWindowDimensions,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { router } from "expo-router";

import { useAppTheme } from "@/features/auth/AuthProvider";
import type { ThemeColors } from "@/theme/colors";

type AuthScreenLayoutProps = {
  title: string;
  subtitle: string;
  email?: string;
  children: ReactNode;
  backTo?: string;
};

export function AuthScreenLayout({
  title,
  subtitle,
  email,
  children,
  backTo,
}: AuthScreenLayoutProps) {
  const { colors } = useAppTheme();
  const { height, width } = useWindowDimensions();
  const small = height < 700;
  const verySmall = height < 640;
  const horizontalPadding = Math.max(22, Math.min(30, width * 0.075));

  const goBack = () => {
    if (backTo) router.replace(backTo as never);
    else router.back();
  };

  return (
    <SafeAreaView
      edges={["top", "bottom"]}
      style={[styles.safeArea, { backgroundColor: colors.background }]}
    >
      <KeyboardAvoidingView
        style={styles.keyboard}
        behavior={Platform.OS === "ios" ? "padding" : "height"}
        keyboardVerticalOffset={Platform.OS === "ios" ? 0 : 10}
      >
        <ScrollView
          style={styles.scroll}
          contentContainerStyle={[
            styles.content,
            {
              paddingHorizontal: horizontalPadding,
              paddingBottom: verySmall ? 20 : 28,
            },
          ]}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode={
            Platform.OS === "ios" ? "interactive" : "on-drag"
          }
          automaticallyAdjustKeyboardInsets={Platform.OS === "ios"}
          showsVerticalScrollIndicator={false}
          bounces={false}
        >
          <View style={[styles.topBar, { height: verySmall ? 50 : 56 }]}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Go back"
              hitSlop={10}
              onPress={goBack}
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
                  { color: colors.primary, fontSize: verySmall ? 35 : 39 },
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
                      fontSize: verySmall ? 35 : 39,
                    },
                  ]}
                >
                  Go
                </Text>
                <View
                  style={[
                    styles.logoAccentLine,
                    { backgroundColor: colors.accent },
                  ]}
                />
              </View>
            </View>

            <View style={styles.topBarSpacer} />
          </View>

          <View
            style={[
              styles.header,
              { marginTop: verySmall ? 25 : small ? 32 : 42 },
            ]}
          >
            <Text
              style={[
                styles.title,
                { color: colors.textPrimary, fontSize: verySmall ? 25 : 28 },
              ]}
            >
              {title}
            </Text>
            <Text style={[styles.subtitle, { color: colors.textSecondary }]}>
              {subtitle}
            </Text>
            {email ? (
              <Text
                numberOfLines={1}
                ellipsizeMode="middle"
                style={[styles.email, { color: colors.textPrimary }]}
              >
                {email}
              </Text>
            ) : null}
          </View>

          <View
            style={[
              styles.body,
              { marginTop: verySmall ? 28 : small ? 36 : 44 },
            ]}
          >
            {children}
          </View>

          <View style={styles.footer}>
            <Text style={[styles.footerText, { color: colors.textSecondary }]}>
              <Text style={{ color: colors.textPrimary, fontWeight: "800" }}>
                1Go
              </Text>
              {"  •  "}Real People. Live Conversations. New Connections.
            </Text>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

type AuthInputProps = TextInputProps & {
  label: string;
  colors: ThemeColors;
  trailing?: ReactNode;
  error?: string;
  helper?: string;
};

export function AuthInput({
  label,
  colors,
  trailing,
  error,
  helper,
  style,
  ...inputProps
}: AuthInputProps) {
  return (
    <View style={styles.inputBlock}>
      <View
        style={[
          styles.inputContainer,
          {
            backgroundColor: colors.surface,
            borderColor: error ? colors.warning : colors.border,
          },
        ]}
      >
        <Text style={[styles.inputLabel, { color: colors.textSecondary }]}>
          {label}
        </Text>
        <View style={styles.inputLine}>
          <TextInput
            {...inputProps}
            style={[styles.input, { color: colors.textPrimary }, style]}
            placeholderTextColor={colors.disabledText}
          />
          {trailing}
        </View>
      </View>
      {error ? (
        <Text style={[styles.errorText, { color: colors.warning }]}>
          {error}
        </Text>
      ) : null}
      {helper ? (
        <Text style={[styles.helperText, { color: colors.textSecondary }]}>
          {helper}
        </Text>
      ) : null}
    </View>
  );
}

type AuthButtonProps = {
  label: string;
  busyLabel?: string;
  busy?: boolean;
  disabled?: boolean;
  onPress: () => void;
  colors: ThemeColors;
};

export function AuthButton({
  label,
  busyLabel = "Please wait...",
  busy = false,
  disabled = false,
  onPress,
  colors,
}: AuthButtonProps) {
  const unavailable = disabled || busy;
  return (
    <Pressable
      accessibilityRole="button"
      disabled={unavailable}
      onPress={onPress}
      style={({ pressed }) => [
        styles.primaryButton,
        {
          backgroundColor: unavailable
            ? colors.disabledBackground
            : pressed
              ? colors.primaryPressed
              : colors.primary,
          opacity: pressed && !unavailable ? 0.94 : 1,
        },
      ]}
    >
      <Text
        style={[
          styles.primaryButtonText,
          { color: unavailable ? colors.disabledText : "#FFFFFF" },
        ]}
      >
        {busy ? busyLabel : label}
      </Text>
    </Pressable>
  );
}

export function AuthTextAction({
  label,
  onPress,
  colors,
  disabled = false,
}: {
  label: string;
  onPress: () => void;
  colors: ThemeColors;
  disabled?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled}
      onPress={onPress}
      hitSlop={8}
      style={styles.textAction}
    >
      <Text
        style={[
          styles.textActionText,
          { color: colors.primary, opacity: disabled ? 0.5 : 1 },
        ]}
      >
        {label}
      </Text>
    </Pressable>
  );
}

export function PasswordVisibilityButton({
  visible,
  onPress,
  colors,
}: {
  visible: boolean;
  onPress: () => void;
  colors: ThemeColors;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={visible ? "Hide password" : "Show password"}
      onPress={onPress}
      hitSlop={8}
      style={styles.visibilityButton}
    >
      <Ionicons
        name={visible ? "eye-off-outline" : "eye-outline"}
        size={20}
        color={colors.textSecondary}
      />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1 },
  keyboard: { flex: 1 },
  scroll: { flex: 1 },
  content: { flexGrow: 1, paddingTop: 6 },
  topBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  backButton: {
    width: 42,
    height: 42,
    alignItems: "center",
    justifyContent: "center",
  },
  topBarSpacer: { width: 42, height: 42 },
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
  logoGoWrapper: { position: "relative", marginLeft: 1, paddingBottom: 3 },
  logoGo: { lineHeight: 42, fontWeight: "900", letterSpacing: -3 },
  logoAccentLine: {
    position: "absolute",
    left: 2,
    right: 2,
    bottom: 0,
    height: 2.5,
    borderRadius: 2,
  },
  header: { alignItems: "flex-start" },
  title: { lineHeight: 34, fontWeight: "900", letterSpacing: -0.7 },
  subtitle: { marginTop: 8, fontSize: 14.5, lineHeight: 21, fontWeight: "500" },
  email: { marginTop: 5, fontSize: 15, lineHeight: 21, fontWeight: "800" },
  body: { width: "100%", gap: 14 },
  inputBlock: { width: "100%" },
  inputContainer: {
    minHeight: 70,
    borderRadius: 15,
    borderWidth: 1.2,
    paddingHorizontal: 15,
    paddingVertical: 9,
    justifyContent: "center",
  },
  inputLabel: {
    fontSize: 11,
    lineHeight: 15,
    fontWeight: "600",
    marginBottom: 2,
  },
  inputLine: { minHeight: 28, flexDirection: "row", alignItems: "center" },
  input: {
    flex: 1,
    minWidth: 0,
    padding: 0,
    fontSize: 15,
    lineHeight: 21,
    fontWeight: "600",
  },
  visibilityButton: {
    width: 34,
    height: 32,
    alignItems: "center",
    justifyContent: "center",
    marginLeft: 6,
  },
  errorText: { marginTop: 6, fontSize: 12, lineHeight: 17, fontWeight: "600" },
  helperText: {
    marginTop: 6,
    fontSize: 11.5,
    lineHeight: 17,
    fontWeight: "500",
  },
  primaryButton: {
    width: "100%",
    height: 59,
    borderRadius: 16,
    alignItems: "center",
    justifyContent: "center",
    marginTop: 4,
  },
  primaryButtonText: { fontSize: 15, lineHeight: 20, fontWeight: "800" },
  textAction: { alignSelf: "center", paddingVertical: 7, paddingHorizontal: 8 },
  textActionText: { fontSize: 13, lineHeight: 19, fontWeight: "700" },
  footer: { marginTop: "auto", paddingTop: 38, alignItems: "center" },
  footerText: {
    textAlign: "center",
    fontSize: 10.5,
    lineHeight: 16,
    fontWeight: "500",
  },
});

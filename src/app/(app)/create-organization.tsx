import React, { useCallback, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  BackHandler,
  Image,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import * as ImagePicker from "expo-image-picker";
import * as ImageManipulator from "expo-image-manipulator";
import { File } from "expo-file-system";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";

import { supabase } from "@/lib/supabase";
import { useAppTheme } from "@/features/auth/AuthProvider";
const STORAGE_BUCKET = "profile-media";

/**
 * Optimizes a picked image once before it is uploaded. Photos are resized only
 * when their longest edge exceeds maxDimension. PNGs and GIFs retain their
 * original lossless/animated format; ordinary photos use high-quality JPEG.
 * If a device cannot process a particular image format, the original is kept.
 */
async function optimizeImageForUpload(
  uri: string,
  mimeType: string,
  width: number,
  height: number,
  maxDimension: number,
  quality: number,
): Promise<{ uri: string; mimeType: string }> {
  const normalizedMime = mimeType.toLowerCase();

  // Do not flatten animated GIFs into a still image.
  if (normalizedMime.includes("gif")) {
    return { uri, mimeType };
  }

  const actions: ImageManipulator.Action[] = [];
  const longestEdge = Math.max(width || 0, height || 0);
  if (longestEdge > maxDimension) {
    if (width >= height) {
      actions.push({ resize: { width: maxDimension } });
    } else {
      actions.push({ resize: { height: maxDimension } });
    }
  }

  const format = normalizedMime.includes("png")
    ? ImageManipulator.SaveFormat.PNG
    : normalizedMime.includes("webp")
      ? ImageManipulator.SaveFormat.WEBP
      : ImageManipulator.SaveFormat.JPEG;

  try {
    const optimized = await ImageManipulator.manipulateAsync(uri, actions, {
      format,
      // PNG remains lossless; JPEG/WebP use high-quality compression.
      compress: format === ImageManipulator.SaveFormat.PNG ? 1 : quality,
    });

    const optimizedMimeType =
      format === ImageManipulator.SaveFormat.PNG
        ? "image/png"
        : format === ImageManipulator.SaveFormat.WEBP
          ? "image/webp"
          : "image/jpeg";

    return { uri: optimized.uri, mimeType: optimizedMimeType };
  } catch (error) {
    console.warn(
      "[1Go Media] Image optimization skipped; using original:",
      error,
    );
    return { uri, mimeType };
  }
}

function extensionForMime(mimeType: string) {
  const normalized = mimeType.toLowerCase();
  if (normalized.includes("png")) return "png";
  if (normalized.includes("webp")) return "webp";
  if (normalized.includes("heic")) return "heic";
  return "jpg";
}

function slugify(value: string) {
  return value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 30);
}

const MAX_HASHTAGS = 10;

function normalizeHashtagInput(value: string): string[] {
  const matches = value.match(/#?[A-Za-z0-9_]{1,50}/g) ?? [];
  const seen = new Set<string>();
  const tags: string[] = [];

  for (const match of matches) {
    const tag = match.replace(/^#+/, "").trim();
    const key = tag.toLowerCase();
    if (!tag || seen.has(key)) continue;
    seen.add(key);
    tags.push(tag);
    if (tags.length >= MAX_HASHTAGS) break;
  }

  return tags;
}

function appendHashtagsToText(text: string, hashtagInput: string): string {
  const baseText = text.trim();
  const existing = new Set(
    Array.from(baseText.matchAll(/(?:^|\s)#([A-Za-z0-9_]{1,50})/g), (match) =>
      match[1].toLowerCase(),
    ),
  );
  const additionalTags = normalizeHashtagInput(hashtagInput).filter(
    (tag) => !existing.has(tag.toLowerCase()),
  );
  const hashtagLine = additionalTags.map((tag) => `#${tag}`).join(" ");
  return [baseText, hashtagLine].filter(Boolean).join("\n\n");
}

export default function CreateOrganizationScreen() {
  const { colors } = useAppTheme();
  const { width } = useWindowDimensions();
  const routeParams = useLocalSearchParams();
  const returnToParam = Array.isArray(routeParams.returnTo)
    ? routeParams.returnTo[0]
    : routeParams.returnTo;

  const handleBack = useCallback(() => {
    if (router.canGoBack()) {
      router.back();
      return;
    }

    const safeReturnTo =
      typeof returnToParam === "string" &&
      returnToParam.startsWith("/(app)/") &&
      !returnToParam.includes("..")
        ? returnToParam
        : "/(app)/(tabs)";
    router.replace(safeReturnTo as never);
  }, [returnToParam]);

  useFocusEffect(
    useCallback(() => {
      const subscription = BackHandler.addEventListener(
        "hardwareBackPress",
        () => {
          handleBack();
          return true;
        },
      );
      return () => subscription.remove();
    }, [handleBack]),
  );

  const horizontalPadding = Math.max(18, Math.min(28, width * 0.06));

  const [name, setName] = useState("");
  const [username, setUsername] = useState("");
  const [description, setDescription] = useState("");
  const [hashtagInput, setHashtagInput] = useState("");
  const [city, setCity] = useState("");
  const [website, setWebsite] = useState("");
  const [logoUri, setLogoUri] = useState<string | null>(null);
  const [logoMimeType, setLogoMimeType] = useState("image/jpeg");
  const [saving, setSaving] = useState(false);

  const pickLogo = async () => {
    try {
      const permission =
        await ImagePicker.requestMediaLibraryPermissionsAsync();

      if (!permission.granted) {
        Alert.alert(
          "Photos permission",
          "Allow photo access to choose an organization logo.",
        );
        return;
      }

      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ["images"],
        allowsEditing: true,
        aspect: [1, 1],
        // Let the image optimizer perform the single controlled compression pass.
        quality: 1,
      });

      if (result.canceled || !result.assets?.[0]) return;

      const asset = result.assets[0];
      const optimized = await optimizeImageForUpload(
        asset.uri,
        asset.mimeType || "image/jpeg",
        asset.width,
        asset.height,
        1024,
        0.9,
      );
      setLogoUri(optimized.uri);
      setLogoMimeType(optimized.mimeType);
    } catch (error) {
      console.error("[1Go Create Organization] Logo picker failed:", error);
      Alert.alert("Logo unavailable", "We couldn't select that image.");
    }
  };

  const handleNameChange = (value: string) => {
    setName(value);
    if (!username.trim()) {
      setUsername(slugify(value));
    }
  };

  const uploadLogo = async (userId: string) => {
    if (!logoUri) return null;

    const file = new File(logoUri);
    const size = file.size;
    const arrayBuffer = await file.arrayBuffer();

    if (!size || !arrayBuffer.byteLength) {
      throw new Error("The selected organization logo could not be read.");
    }

    const extension = extensionForMime(logoMimeType);
    const path = `organizations/${userId}/${Date.now()}-logo.${extension}`;

    const { error } = await supabase.storage
      .from(STORAGE_BUCKET)
      .upload(path, arrayBuffer, {
        contentType: logoMimeType,
        cacheControl: "3600",
        upsert: false,
      });

    if (error) throw error;

    return path;
  };

  const createOrganization = async () => {
    if (saving) return;

    const trimmedName = name.trim();
    const trimmedUsername = slugify(username);
    const trimmedDescription = appendHashtagsToText(description, hashtagInput);
    const trimmedCity = city.trim();
    const trimmedWebsite = website.trim();

    if (!trimmedName) {
      Alert.alert(
        "Organization name required",
        "Enter your organization name.",
      );
      return;
    }

    if (!trimmedUsername) {
      Alert.alert(
        "Organization username required",
        "Enter a short username for your organization.",
      );
      return;
    }

    setSaving(true);
    let logoPath: string | null = null;

    try {
      const {
        data: { user },
        error: userError,
      } = await supabase.auth.getUser();

      if (userError) throw userError;
      if (!user) {
        throw new Error("You must be signed in to create an organization.");
      }

      logoPath = await uploadLogo(user.id);

      const { data: organizationId, error } = await supabase.rpc(
        "create_organization_with_owner",
        {
          p_name: trimmedName,
          p_username: trimmedUsername,
          p_description: trimmedDescription || null,
          p_logo_url: logoPath,
          p_city: trimmedCity || null,
          p_website_url: trimmedWebsite || null,
        },
      );

      if (error) throw error;

      if (typeof organizationId !== "string") {
        throw new Error(
          "The organization was created but no organization ID was returned.",
        );
      }

      Alert.alert("Organization created", "Your organization is ready.", [
        {
          text: "Done",
          onPress: () =>
            router.replace({
              pathname: "/(app)/(tabs)/profile",
              params: { tab: "Organizations" },
            } as never),
        },
      ]);
    } catch (error: any) {
      if (logoPath) {
        await supabase.storage.from(STORAGE_BUCKET).remove([logoPath]);
      }

      Alert.alert(
        "Could not create organization",
        error?.message ||
          "Something went wrong while creating the organization.",
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <SafeAreaView
      edges={["top", "bottom"]}
      style={[styles.safeArea, { backgroundColor: colors.background }]}
    >
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        <View
          style={[
            styles.header,
            {
              paddingHorizontal: horizontalPadding,
              borderBottomColor: colors.divider,
            },
          ]}
        >
          <Pressable onPress={handleBack} style={styles.headerButton}>
            <Ionicons
              name="chevron-back"
              size={28}
              color={colors.textPrimary}
            />
          </Pressable>

          <Text style={[styles.headerTitle, { color: colors.textPrimary }]}>
            Create Organization
          </Text>

          <View style={styles.headerSpacer} />
        </View>

        <ScrollView
          style={styles.flex}
          contentContainerStyle={[
            styles.content,
            { paddingHorizontal: horizontalPadding },
          ]}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <View style={styles.section}>
            <Text style={[styles.label, { color: colors.textPrimary }]}>
              Organization logo
            </Text>

            <Pressable
              onPress={pickLogo}
              style={[
                styles.logoButton,
                {
                  backgroundColor: colors.disabledBackground,
                  borderColor: colors.primary,
                },
              ]}
            >
              {logoUri ? (
                <Image source={{ uri: logoUri }} style={styles.logoImage} />
              ) : (
                <Ionicons
                  name="business-outline"
                  size={35}
                  color={colors.textSecondary}
                />
              )}
            </Pressable>

            <Text style={[styles.helperText, { color: colors.textSecondary }]}>
              Tap to choose a square logo.
            </Text>
          </View>

          <View style={styles.section}>
            <Text style={[styles.label, { color: colors.textPrimary }]}>
              Organization name
            </Text>
            <TextInput
              value={name}
              onChangeText={handleNameChange}
              placeholder="e.g. SmartTech"
              placeholderTextColor={colors.textSecondary}
              style={[
                styles.input,
                {
                  backgroundColor: colors.surface,
                  borderColor: colors.inputBorder,
                  color: colors.textPrimary,
                },
              ]}
            />
          </View>

          <View style={styles.section}>
            <Text style={[styles.label, { color: colors.textPrimary }]}>
              Organization username
            </Text>
            <TextInput
              value={username}
              onChangeText={setUsername}
              autoCapitalize="none"
              autoCorrect={false}
              placeholder="e.g. smarttech"
              placeholderTextColor={colors.textSecondary}
              style={[
                styles.input,
                {
                  backgroundColor: colors.surface,
                  borderColor: colors.inputBorder,
                  color: colors.textPrimary,
                },
              ]}
            />
            <Text style={[styles.helperText, { color: colors.textSecondary }]}>
              Stored in the organization username field.
            </Text>
          </View>

          <View style={styles.section}>
            <Text style={[styles.label, { color: colors.textPrimary }]}>
              Description
            </Text>
            <TextInput
              value={description}
              onChangeText={setDescription}
              placeholder="Tell people about your organization..."
              placeholderTextColor={colors.textSecondary}
              multiline
              textAlignVertical="top"
              style={[
                styles.descriptionInput,
                {
                  backgroundColor: colors.surface,
                  borderColor: colors.inputBorder,
                  color: colors.textPrimary,
                },
              ]}
            />
          </View>

          <View style={styles.section}>
            <Text style={[styles.label, { color: colors.textPrimary }]}>
              Hashtags
            </Text>
            <TextInput
              value={hashtagInput}
              onChangeText={setHashtagInput}
              autoCapitalize="none"
              autoCorrect={false}
              placeholder="#Technology #Education #Business"
              placeholderTextColor={colors.textSecondary}
              style={[
                styles.input,
                {
                  backgroundColor: colors.surface,
                  borderColor: colors.inputBorder,
                  color: colors.textPrimary,
                },
              ]}
            />
            <Text style={[styles.helperText, { color: colors.textSecondary }]}>
              Add up to 10 searchable hashtags to help people discover your
              organization.
            </Text>
            {normalizeHashtagInput(hashtagInput).length > 0 && (
              <View style={styles.hashtagPreview}>
                {normalizeHashtagInput(hashtagInput).map((tag) => (
                  <View
                    key={tag.toLowerCase()}
                    style={[
                      styles.hashtagChip,
                      {
                        backgroundColor: colors.disabledBackground,
                        borderColor: colors.border,
                      },
                    ]}
                  >
                    <Text
                      style={[
                        styles.hashtagChipText,
                        { color: colors.primary },
                      ]}
                    >
                      #{tag}
                    </Text>
                  </View>
                ))}
              </View>
            )}
          </View>

          <View style={styles.section}>
            <Text style={[styles.label, { color: colors.textPrimary }]}>
              Website
            </Text>

            <TextInput
              value={website}
              onChangeText={setWebsite}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="url"
              placeholder="https://example.com"
              placeholderTextColor={colors.textSecondary}
              style={[
                styles.input,
                {
                  backgroundColor: colors.surface,
                  borderColor: colors.inputBorder,
                  color: colors.textPrimary,
                },
              ]}
            />

            <Text style={[styles.helperText, { color: colors.textSecondary }]}>
              Enter the organization's website. It will be saved as a clickable
              external link.
            </Text>
          </View>

          <View style={styles.section}>
            <Text style={[styles.label, { color: colors.textPrimary }]}>
              City
            </Text>
            <TextInput
              value={city}
              onChangeText={setCity}
              placeholder="e.g. Warri"
              placeholderTextColor={colors.textSecondary}
              style={[
                styles.input,
                {
                  backgroundColor: colors.surface,
                  borderColor: colors.inputBorder,
                  color: colors.textPrimary,
                },
              ]}
            />
          </View>

          <Pressable
            disabled={saving}
            onPress={createOrganization}
            style={[styles.createButton, { backgroundColor: colors.primary }]}
          >
            {saving ? (
              <ActivityIndicator color="#FFFFFF" />
            ) : (
              <Text style={styles.createButtonText}>Create Organization</Text>
            )}
          </Pressable>

          <View style={{ height: 30 }} />
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1 },
  flex: { flex: 1 },
  header: {
    minHeight: 64,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  headerButton: {
    width: 42,
    height: 42,
    alignItems: "flex-start",
    justifyContent: "center",
  },
  headerTitle: {
    flex: 1,
    textAlign: "center",
    fontSize: 18,
    fontWeight: "900",
  },
  headerSpacer: { width: 42 },
  content: { paddingTop: 14, paddingBottom: 30 },
  section: { marginBottom: 22 },
  label: { fontSize: 15.5, fontWeight: "800", marginBottom: 10 },
  input: {
    minHeight: 58,
    borderRadius: 15,
    borderWidth: 1.5,
    paddingHorizontal: 15,
    fontSize: 15,
  },
  descriptionInput: {
    minHeight: 120,
    borderRadius: 15,
    borderWidth: 1.5,
    paddingHorizontal: 15,
    paddingTop: 14,
    fontSize: 15,
    lineHeight: 21,
  },
  logoButton: {
    width: 112,
    height: 112,
    borderRadius: 30,
    borderWidth: 1.5,
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
  },
  logoImage: { width: "100%", height: "100%" },
  helperText: { marginTop: 7, fontSize: 12.5, lineHeight: 18 },
  hashtagPreview: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    marginTop: 10,
  },
  hashtagChip: {
    minHeight: 34,
    paddingHorizontal: 12,
    borderRadius: 17,
    borderWidth: 1,
    justifyContent: "center",
  },
  hashtagChipText: { fontSize: 12.5, fontWeight: "700" },
  createButton: {
    minHeight: 58,
    borderRadius: 29,
    alignItems: "center",
    justifyContent: "center",
  },
  createButtonText: {
    color: "#FFFFFF",
    fontSize: 16,
    fontWeight: "900",
  },
});

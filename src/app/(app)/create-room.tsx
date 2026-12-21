import React, { useCallback, useEffect, useState } from "react";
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
import * as ImagePicker from "expo-image-picker";
import * as ImageManipulator from "expo-image-manipulator";
import * as FileSystem from "expo-file-system/legacy";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { decode } from "base64-arraybuffer";

import { supabase } from "@/lib/supabase";
import { useAppTheme } from "@/features/auth/AuthProvider";
import RoomCreationSettingsFields, {
  DEFAULT_ROOM_CREATION_SETTINGS,
  buildRoomCreationSettingsInsert,
  type RoomCreationSettings,
} from "@/components/rooms/RoomCreationSettingsFields";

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

type Option = { id: string; label: string };

function labelFromRecord(record: Record<string, unknown>, fallback: string) {
  for (const key of ["name", "title", "label", "category_name"]) {
    const value = record[key];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return fallback;
}

const EXPIRY_OPTIONS = [
  { label: "1 hour", hours: 1 },
  { label: "6 hours", hours: 6 },
  { label: "24 hours", hours: 24 },
  { label: "3 days", hours: 72 },
];

function getImageExtension(mimeType: string | null | undefined) {
  switch (mimeType) {
    case "image/png":
      return "png";
    case "image/webp":
      return "webp";
    default:
      return "jpg";
  }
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

export default function CreateRoomScreen() {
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
  const [description, setDescription] = useState("");
  const [hashtagInput, setHashtagInput] = useState("");
  const [category, setCategory] = useState<Option | null>(null);
  const [categories, setCategories] = useState<Option[]>([]);
  const [availableInterests, setAvailableInterests] = useState<Option[]>([]);
  const [selectedInterestIds, setSelectedInterestIds] = useState<Set<string>>(
    new Set(),
  );
  const [showInterestPicker, setShowInterestPicker] = useState(false);
  const [interestSearch, setInterestSearch] = useState("");
  const [roomType, setRoomType] = useState<"temporary" | "permanent">(
    "temporary",
  );
  const [visibility, setVisibility] = useState<"public" | "private">("public");
  const [expiryHours, setExpiryHours] = useState(24);
  const [maxParticipants, setMaxParticipants] = useState("50");
  const [roomSettings, setRoomSettings] = useState<RoomCreationSettings>(
    DEFAULT_ROOM_CREATION_SETTINGS,
  );
  const [isAppAdmin, setIsAppAdmin] = useState(false);
  const [roomImageUri, setRoomImageUri] = useState<string | null>(null);
  const [roomImageMimeType, setRoomImageMimeType] = useState<string | null>(
    null,
  );
  const [showCategories, setShowCategories] = useState(false);
  const [showExpiry, setShowExpiry] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadingCategories, setLoadingCategories] = useState(true);
  const [loadingInterests, setLoadingInterests] = useState(true);

  const loadCategories = useCallback(async () => {
    setLoadingCategories(true);
    try {
      const { data, error } = await supabase
        .from("room_categories")
        .select("*")
        .limit(100);

      if (error) throw error;

      setCategories(
        (data ?? []).map((row: Record<string, unknown>) => ({
          id: String(row.id),
          label: labelFromRecord(row, String(row.id).slice(0, 8)),
        })),
      );
    } catch (error: any) {
      Alert.alert(
        "Unable to load categories",
        error?.message || "Room categories could not be loaded.",
      );
    } finally {
      setLoadingCategories(false);
    }
  }, []);

  const loadInterests = useCallback(async () => {
    setLoadingInterests(true);
    try {
      // The interests table is the shared catalogue used by Interests and Discover.
      const { data, error } = await (supabase as any)
        .from("interests")
        .select("id, name, status")
        .eq("status", "active")
        .order("name", { ascending: true })
        .limit(300);
      if (error) throw error;
      setAvailableInterests(
        ((data ?? []) as Array<Record<string, unknown>>)
          .filter(
            (row) => typeof row.id === "string" && typeof row.name === "string",
          )
          .map((row) => ({ id: String(row.id), label: String(row.name) })),
      );
    } catch (error: any) {
      console.warn("[1Go Create Room] Could not load topic interests:", error);
      // Room creation and its top-level category remain usable if the shared
      // interest catalogue is temporarily unavailable.
      setAvailableInterests([]);
    } finally {
      setLoadingInterests(false);
    }
  }, []);

  useEffect(() => {
    void loadCategories();
    void loadInterests();
  }, [loadCategories, loadInterests]);

  // Only app administrators can create app-owned General Rooms.
  useEffect(() => {
    let active = true;

    const checkAppAdmin = async () => {
      try {
        const {
          data: { user },
          error: userError,
        } = await supabase.auth.getUser();
        if (userError) throw userError;
        if (!user) {
          if (active) setIsAppAdmin(false);
          return;
        }

        const { data, error } = await (supabase as any).rpc("is_admin");
        if (error) throw error;
        if (active) setIsAppAdmin(Boolean(data));
      } catch (error) {
        console.warn(
          "[1Go Create Room] Could not verify app-admin status:",
          error,
        );
        if (active) setIsAppAdmin(false);
      }
    };

    void checkAppAdmin();
    return () => {
      active = false;
    };
  }, []);

  const pickRoomImage = async () => {
    try {
      const permission =
        await ImagePicker.requestMediaLibraryPermissionsAsync();

      if (!permission.granted) {
        Alert.alert(
          "Photo access required",
          "Allow photo access to choose a room image.",
        );
        return;
      }

      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ["images"],
        allowsEditing: true,
        aspect: [16, 9],
        // Let the image optimizer perform the single controlled compression pass.
        quality: 1,
      });

      if (result.canceled || !result.assets?.[0]) return;

      const asset = result.assets[0];
      const optimized = await optimizeImageForUpload(
        asset.uri,
        asset.mimeType ?? "image/jpeg",
        asset.width,
        asset.height,
        2048,
        0.9,
      );
      setRoomImageUri(optimized.uri);
      setRoomImageMimeType(optimized.mimeType);
    } catch (error: any) {
      Alert.alert(
        "Could not choose image",
        error?.message || "Please try again.",
      );
    }
  };

  const uploadRoomImage = async (
    roomId: string,
    userId: string,
    localUri: string,
    mimeType: string | null,
  ) => {
    const extension = getImageExtension(mimeType);
    // room-media policies expect: <room_id>/<user_id>/<filename>
    const imagePath = `${roomId}/${userId}/cover.${extension}`;

    const base64 = await FileSystem.readAsStringAsync(localUri, {
      encoding: FileSystem.EncodingType.Base64,
    });

    if (!base64) {
      throw new Error("The selected image could not be read.");
    }

    const imageBuffer = decode(base64);

    const { error: uploadError } = await supabase.storage
      .from("room-media")
      .upload(imagePath, imageBuffer, {
        contentType: mimeType ?? "image/jpeg",
        cacheControl: "3600",
        upsert: true,
      });

    if (uploadError) {
      throw new Error(`Room image upload failed: ${uploadError.message}`);
    }

    const { error: roomImageUpdateError } = await supabase
      .from("rooms")
      .update({ image_url: imagePath })
      .eq("id", roomId)
      .eq("creator_id", userId);

    if (roomImageUpdateError) {
      await supabase.storage.from("room-media").remove([imagePath]);
      throw new Error(
        `Room image record could not be saved: ${roomImageUpdateError.message}`,
      );
    }

    console.log("[1Go Create Room] Room image saved successfully:", imagePath);
    return imagePath;
  };

  const saveRoomCreationSettings = async (roomId: string) => {
    // Re-check privilege at creation time; the server remains authoritative.
    const { data: appAdminResult, error: appAdminError } = await (
      supabase as any
    ).rpc("is_admin");
    if (appAdminError) throw appAdminError;
    const canCreateGeneralRoom = Boolean(appAdminResult);

    if (roomSettings.roomOrigin === "general" && !canCreateGeneralRoom) {
      throw new Error(
        "Only an app administrator can create a General Room. The room was created, but its selected settings could not be applied.",
      );
    }

    const insertSettings = buildRoomCreationSettingsInsert(
      roomSettings,
      canCreateGeneralRoom,
    );
    const { room_origin: roomOrigin, ...moderationSettings } = insertSettings;

    if (roomOrigin === "general") {
      const { error: originError } = await (supabase as any).rpc(
        "set_room_origin",
        { p_room_id: roomId, p_origin: roomOrigin },
      );
      if (originError) throw originError;
    }

    const { error: settingsError } = await (supabase as any).rpc(
      "update_room_moderation_settings",
      {
        p_room_id: roomId,
        p_settings: moderationSettings,
      },
    );
    if (settingsError) throw settingsError;

    // Null represents Unlimited. Keep this write explicit so a JSON null is not
    // replaced by a default inside the legacy moderation-settings RPC.
    const { error: rateLimitError } = await (supabase as any).rpc(
      "set_room_message_rate_limit",
      {
        p_room_id: roomId,
        p_messages_per_minute: roomSettings.messagesPerMinute,
      },
    );
    if (rateLimitError) throw rateLimitError;
  };

  const createRoom = async () => {
    if (loading) return;

    const trimmedName = name.trim();
    const trimmedDescription = appendHashtagsToText(description, hashtagInput);
    const participantLimit = Number.parseInt(maxParticipants, 10);

    if (!trimmedName) {
      Alert.alert("Room name required", "Enter a name for your room.");
      return;
    }

    if (!Number.isInteger(participantLimit) || participantLimit < 2) {
      Alert.alert(
        "Participant limit",
        "Choose a participant limit of at least 2.",
      );
      return;
    }

    if (participantLimit > 1000) {
      Alert.alert(
        "Participant limit",
        "Choose a participant limit of 1000 or less.",
      );
      return;
    }

    setLoading(true);

    try {
      const {
        data: { user },
        error: userError,
      } = await supabase.auth.getUser();

      if (userError) throw userError;
      if (!user) {
        throw new Error("You must be signed in to create a room.");
      }

      const expiresAt =
        roomType === "temporary"
          ? new Date(Date.now() + expiryHours * 60 * 60 * 1000).toISOString()
          : null;

      const { data: roomId, error: rpcError } = await supabase.rpc(
        "create_room_with_owner",
        {
          p_name: trimmedName,
          p_description: trimmedDescription || null,
          p_category_id: category?.id ?? null,
          p_room_type: roomType,
          p_visibility: visibility,
          p_expires_at: expiresAt,
          p_max_participants: participantLimit,
        },
      );

      if (rpcError) throw rpcError;

      if (typeof roomId !== "string") {
        throw new Error("The room was created but no room ID was returned.");
      }

      const postCreateWarnings: string[] = [];

      try {
        await saveRoomCreationSettings(roomId);
      } catch (error: any) {
        console.error(
          "[1Go Create Room] Room settings could not be saved:",
          error,
        );
        postCreateWarnings.push(
          `The room was created, but its settings could not be saved: ${error?.message || "Please check that the 1Go room governance migration has been applied."}`,
        );
      }

      if (selectedInterestIds.size > 0) {
        try {
          const { error: interestError } = await (supabase as any).rpc(
            "set_room_interests",
            {
              p_room_id: roomId,
              p_interest_ids: Array.from(selectedInterestIds),
            },
          );
          if (interestError) throw interestError;
        } catch (error: any) {
          console.error(
            "[1Go Create Room] Room topic interests could not be saved:",
            error,
          );
          postCreateWarnings.push(
            `The room was created, but its topic tags could not be saved: ${error?.message || "Apply the 1Go discovery interests SQL migration and try again."}`,
          );
        }
      }

      if (roomImageUri) {
        try {
          await uploadRoomImage(
            roomId,
            user.id,
            roomImageUri,
            roomImageMimeType,
          );
        } catch (error: any) {
          console.error("[1Go Create Room] Room image save failed:", error);
          postCreateWarnings.push(
            error?.message ||
              "The room was created, but the image could not be saved.",
          );
        }
      }

      const roomPath = `/(app)/room-chat/${roomId}` as never;
      if (postCreateWarnings.length > 0) {
        Alert.alert(
          "Room created",
          postCreateWarnings.join("\n\n"),
          [{ text: "Continue", onPress: () => router.replace(roomPath) }],
          { cancelable: false },
        );
        return;
      }

      router.replace(roomPath);
    } catch (error: any) {
      console.error("[1Go Create Room] Room creation failed:", error);
      Alert.alert(
        "Could not create room",
        error?.message || "Something went wrong while creating the room.",
      );
    } finally {
      setLoading(false);
    }
  };

  return (
    <SafeAreaView
      edges={["top", "bottom"]}
      style={[styles.safeArea, { backgroundColor: colors.background }]}
    >
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === "ios" ? "padding" : "height"}
      >
        <View
          style={[
            styles.header,
            {
              borderBottomColor: colors.divider,
              paddingHorizontal: horizontalPadding,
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
            Create Room
          </Text>

          <Pressable
            disabled={loading}
            onPress={createRoom}
            style={styles.headerAction}
          >
            {loading ? (
              <ActivityIndicator size="small" color={colors.primary} />
            ) : (
              <Text
                style={[styles.headerActionText, { color: colors.primary }]}
              >
                Create
              </Text>
            )}
          </Pressable>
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
              Room name
            </Text>
            <TextInput
              value={name}
              onChangeText={setName}
              placeholder="e.g. Late Night Conversations"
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
              Description
            </Text>
            <TextInput
              value={description}
              onChangeText={setDescription}
              placeholder="What is this room about?"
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
              placeholder="#Technology #Music #Community"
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
            <Text
              style={[styles.interestHint, { color: colors.textSecondary }]}
            >
              Add up to 10 searchable hashtags so people can discover your room.
            </Text>
            {normalizeHashtagInput(hashtagInput).length > 0 && (
              <View style={styles.hashtagPreview}>
                {normalizeHashtagInput(hashtagInput).map((tag) => (
                  <View
                    key={tag.toLowerCase()}
                    style={[
                      styles.hashtagChip,
                      {
                        backgroundColor: colors.surface,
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
              Room image
            </Text>

            <Pressable
              onPress={pickRoomImage}
              style={[
                styles.imagePicker,
                {
                  backgroundColor: colors.surface,
                  borderColor: colors.border,
                },
              ]}
            >
              {roomImageUri ? (
                <>
                  <Image
                    source={{ uri: roomImageUri }}
                    style={styles.imagePreview}
                    resizeMode="cover"
                  />
                  <View style={styles.imageOverlay}>
                    <View style={styles.imageOverlayButton}>
                      <Ionicons
                        name="image-outline"
                        size={16}
                        color="#FFFFFF"
                      />
                      <Text style={styles.imageOverlayText}>Change image</Text>
                    </View>
                  </View>
                </>
              ) : (
                <View style={styles.imageEmpty}>
                  <Ionicons
                    name="image-outline"
                    size={28}
                    color={colors.textSecondary}
                  />
                  <Text
                    style={[
                      styles.imageEmptyTitle,
                      { color: colors.textPrimary },
                    ]}
                  >
                    Add room image
                  </Text>
                  <Text
                    style={[
                      styles.imageEmptyHint,
                      { color: colors.textSecondary },
                    ]}
                  >
                    Optional
                  </Text>
                </View>
              )}
            </Pressable>
            {roomImageUri ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Remove selected room image"
                onPress={() => {
                  setRoomImageUri(null);
                  setRoomImageMimeType(null);
                }}
                style={styles.removeImageAction}
              >
                <Ionicons name="trash-outline" size={16} color="#B42318" />
                <Text style={[styles.removeImageActionText, { color: "#B42318" }]}>
                  Remove image
                </Text>
              </Pressable>
            ) : null}
          </View>

          <View style={styles.section}>
            <Text style={[styles.label, { color: colors.textPrimary }]}>
              Category
            </Text>

            <Pressable
              onPress={() => setShowCategories((value) => !value)}
              style={[
                styles.selector,
                {
                  backgroundColor: colors.surface,
                  borderColor: colors.border,
                },
              ]}
            >
              <Text
                style={[
                  styles.selectorText,
                  {
                    color: category ? colors.textPrimary : colors.textSecondary,
                  },
                ]}
              >
                {category?.label || "Select a category"}
              </Text>
              <Ionicons
                name={showCategories ? "chevron-up" : "chevron-down"}
                size={20}
                color={colors.textSecondary}
              />
            </Pressable>

            {showCategories && (
              <View
                style={[
                  styles.dropdown,
                  {
                    backgroundColor: colors.surface,
                    borderColor: colors.border,
                  },
                ]}
              >
                {loadingCategories ? (
                  <ActivityIndicator
                    color={colors.primary}
                    style={styles.pad}
                  />
                ) : categories.length ? (
                  categories.map((item) => {
                    const selected = category?.id === item.id;
                    return (
                      <Pressable
                        key={item.id}
                        onPress={() => {
                          setCategory(selected ? null : item);
                          setShowCategories(false);
                        }}
                        style={styles.dropdownRow}
                      >
                        <Text
                          style={[
                            styles.dropdownText,
                            { color: colors.textPrimary },
                          ]}
                        >
                          {item.label}
                        </Text>
                        {selected && (
                          <Ionicons
                            name="checkmark"
                            size={20}
                            color={colors.primary}
                          />
                        )}
                      </Pressable>
                    );
                  })
                ) : (
                  <Text
                    style={[styles.emptyText, { color: colors.textSecondary }]}
                  >
                    No room categories are available.
                  </Text>
                )}
              </View>
            )}
          </View>

          <View style={styles.section}>
            <Text style={[styles.label, { color: colors.textPrimary }]}>
              Topics & interests
            </Text>
            <Text
              style={[styles.interestHint, { color: colors.textSecondary }]}
            >
              Choose up to 5 topics so people with similar interests can
              discover your room.
            </Text>
            <Pressable
              onPress={() => setShowInterestPicker((value) => !value)}
              style={[
                styles.selector,
                { backgroundColor: colors.surface, borderColor: colors.border },
              ]}
            >
              <Text
                style={[
                  styles.selectorText,
                  {
                    color: selectedInterestIds.size
                      ? colors.textPrimary
                      : colors.textSecondary,
                  },
                ]}
              >
                {selectedInterestIds.size
                  ? `${selectedInterestIds.size} topic${selectedInterestIds.size === 1 ? "" : "s"} selected`
                  : "Add topics (optional)"}
              </Text>
              <Ionicons
                name={showInterestPicker ? "chevron-up" : "chevron-down"}
                size={20}
                color={colors.textSecondary}
              />
            </Pressable>
            {selectedInterestIds.size > 0 ? (
              <View style={styles.selectedInterestChips}>
                {availableInterests
                  .filter((item) => selectedInterestIds.has(item.id))
                  .map((item) => (
                    <Pressable
                      key={item.id}
                      onPress={() =>
                        setSelectedInterestIds((current) => {
                          const next = new Set(current);
                          next.delete(item.id);
                          return next;
                        })
                      }
                      style={[
                        styles.selectedInterestChip,
                        {
                          backgroundColor: colors.disabledBackground,
                          borderColor: colors.border,
                        },
                      ]}
                    >
                      <Text
                        style={[
                          styles.selectedInterestText,
                          { color: colors.textPrimary },
                        ]}
                      >
                        {item.label}
                      </Text>
                      <Ionicons
                        name="close-circle"
                        size={15}
                        color={colors.textSecondary}
                      />
                    </Pressable>
                  ))}
              </View>
            ) : null}
            {showInterestPicker ? (
              <View
                style={[
                  styles.interestPicker,
                  {
                    backgroundColor: colors.surface,
                    borderColor: colors.border,
                  },
                ]}
              >
                <TextInput
                  value={interestSearch}
                  onChangeText={setInterestSearch}
                  placeholder="Search topics"
                  placeholderTextColor={colors.textSecondary}
                  autoCapitalize="none"
                  autoCorrect={false}
                  style={[
                    styles.interestSearch,
                    { color: colors.textPrimary, borderColor: colors.border },
                  ]}
                />
                {loadingInterests ? (
                  <ActivityIndicator
                    color={colors.primary}
                    style={styles.pad}
                  />
                ) : availableInterests.length ? (
                  <ScrollView
                    nestedScrollEnabled
                    keyboardShouldPersistTaps="handled"
                    style={styles.interestOptionsList}
                  >
                    {availableInterests
                      .filter((item) =>
                        item.label
                          .toLowerCase()
                          .includes(interestSearch.trim().toLowerCase()),
                      )
                      .map((item) => {
                        const selected = selectedInterestIds.has(item.id);
                        const disabled =
                          !selected && selectedInterestIds.size >= 5;
                        return (
                          <Pressable
                            key={item.id}
                            disabled={disabled}
                            onPress={() =>
                              setSelectedInterestIds((current) => {
                                const next = new Set(current);
                                if (next.has(item.id)) next.delete(item.id);
                                else if (next.size < 5) next.add(item.id);
                                return next;
                              })
                            }
                            style={[
                              styles.interestOptionRow,
                              {
                                opacity: disabled ? 0.45 : 1,
                                borderBottomColor: colors.divider,
                              },
                            ]}
                          >
                            <Text
                              style={[
                                styles.dropdownText,
                                { color: colors.textPrimary },
                              ]}
                            >
                              {item.label}
                            </Text>
                            <Ionicons
                              name={selected ? "checkbox" : "square-outline"}
                              size={20}
                              color={
                                selected ? colors.primary : colors.textSecondary
                              }
                            />
                          </Pressable>
                        );
                      })}
                  </ScrollView>
                ) : (
                  <Text
                    style={[styles.emptyText, { color: colors.textSecondary }]}
                  >
                    No active interests are available yet.
                  </Text>
                )}
                <Pressable
                  onPress={() => setShowInterestPicker(false)}
                  style={[
                    styles.doneInterestPicker,
                    { backgroundColor: colors.primary },
                  ]}
                >
                  <Text style={styles.createButtonText}>Done</Text>
                </Pressable>
              </View>
            ) : null}
          </View>

          <View style={styles.section}>
            <Text style={[styles.label, { color: colors.textPrimary }]}>
              Room type
            </Text>
            <View style={styles.segmentRow}>
              {(["temporary", "permanent"] as const).map((value) => {
                const selected = roomType === value;
                return (
                  <Pressable
                    key={value}
                    onPress={() => setRoomType(value)}
                    style={[
                      styles.segment,
                      {
                        backgroundColor: selected
                          ? colors.primary
                          : colors.surface,
                        borderColor: selected ? colors.primary : colors.border,
                      },
                    ]}
                  >
                    <Text
                      style={[
                        styles.segmentText,
                        { color: selected ? "#FFFFFF" : colors.textSecondary },
                      ]}
                    >
                      {value === "temporary" ? "Temporary" : "Permanent"}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>

          {roomType === "temporary" && (
            <View style={styles.section}>
              <Text style={[styles.label, { color: colors.textPrimary }]}>
                Expires after
              </Text>
              <Pressable
                onPress={() => setShowExpiry((value) => !value)}
                style={[
                  styles.selector,
                  {
                    backgroundColor: colors.surface,
                    borderColor: colors.border,
                  },
                ]}
              >
                <Text
                  style={[styles.selectorText, { color: colors.textPrimary }]}
                >
                  {
                    EXPIRY_OPTIONS.find((item) => item.hours === expiryHours)
                      ?.label
                  }
                </Text>
                <Ionicons
                  name={showExpiry ? "chevron-up" : "chevron-down"}
                  size={20}
                  color={colors.textSecondary}
                />
              </Pressable>

              {showExpiry && (
                <View
                  style={[
                    styles.dropdown,
                    {
                      backgroundColor: colors.surface,
                      borderColor: colors.border,
                    },
                  ]}
                >
                  {EXPIRY_OPTIONS.map((item) => {
                    const selected = expiryHours === item.hours;
                    return (
                      <Pressable
                        key={item.hours}
                        onPress={() => {
                          setExpiryHours(item.hours);
                          setShowExpiry(false);
                        }}
                        style={styles.dropdownRow}
                      >
                        <Text
                          style={[
                            styles.dropdownText,
                            { color: colors.textPrimary },
                          ]}
                        >
                          {item.label}
                        </Text>
                        {selected && (
                          <Ionicons
                            name="checkmark"
                            size={20}
                            color={colors.primary}
                          />
                        )}
                      </Pressable>
                    );
                  })}
                </View>
              )}
            </View>
          )}

          <View style={styles.section}>
            <Text style={[styles.label, { color: colors.textPrimary }]}>
              Visibility
            </Text>
            <View style={styles.segmentRow}>
              {(["public", "private"] as const).map((value) => {
                const selected = visibility === value;
                return (
                  <Pressable
                    key={value}
                    onPress={() => setVisibility(value)}
                    style={[
                      styles.segment,
                      {
                        backgroundColor: selected
                          ? colors.primary
                          : colors.surface,
                        borderColor: selected ? colors.primary : colors.border,
                      },
                    ]}
                  >
                    <Ionicons
                      name={
                        value === "public"
                          ? "globe-outline"
                          : "lock-closed-outline"
                      }
                      size={17}
                      color={selected ? "#FFFFFF" : colors.textSecondary}
                    />
                    <Text
                      style={[
                        styles.segmentText,
                        { color: selected ? "#FFFFFF" : colors.textSecondary },
                      ]}
                    >
                      {value === "public" ? "Public" : "Private"}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>

          <View style={styles.section}>
            <Text style={[styles.label, { color: colors.textPrimary }]}>
              Maximum participants
            </Text>
            <TextInput
              value={maxParticipants}
              onChangeText={(value) =>
                setMaxParticipants(value.replace(/[^0-9]/g, ""))
              }
              keyboardType="number-pad"
              placeholder="50"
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
            <RoomCreationSettingsFields
              values={roomSettings}
              onChange={setRoomSettings}
              isAppAdmin={isAppAdmin}
              colors={colors}
            />
          </View>

          <Pressable
            disabled={loading}
            onPress={createRoom}
            style={[styles.createButton, { backgroundColor: colors.primary }]}
          >
            {loading ? (
              <ActivityIndicator color="#FFFFFF" />
            ) : (
              <Text style={styles.createButtonText}>Create Room</Text>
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
    justifyContent: "center",
    alignItems: "flex-start",
  },
  headerTitle: {
    flex: 1,
    textAlign: "center",
    fontSize: 18,
    fontWeight: "900",
  },
  headerAction: {
    minWidth: 62,
    height: 42,
    alignItems: "flex-end",
    justifyContent: "center",
  },
  headerActionText: { fontSize: 15, fontWeight: "800" },
  content: { paddingTop: 14, paddingBottom: 30 },
  section: { marginBottom: 20 },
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
  imagePicker: {
    minHeight: 150,
    borderRadius: 15,
    borderWidth: 1.5,
    overflow: "hidden",
  },
  imagePreview: { width: "100%", height: 180 },
  removeImageAction: {
    alignSelf: "flex-start",
    minHeight: 38,
    marginTop: 8,
    paddingHorizontal: 4,
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
  },
  removeImageActionText: { fontSize: 13, fontWeight: "700" },
  imageOverlay: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    justifyContent: "flex-end",
    alignItems: "center",
    paddingBottom: 12,
  },
  imageOverlayButton: {
    minHeight: 36,
    paddingHorizontal: 13,
    borderRadius: 18,
    backgroundColor: "rgba(0,0,0,0.58)",
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  imageOverlayText: { color: "#FFFFFF", fontSize: 13, fontWeight: "800" },
  imageEmpty: {
    flex: 1,
    minHeight: 150,
    alignItems: "center",
    justifyContent: "center",
    gap: 5,
  },
  imageEmptyTitle: { fontSize: 14, fontWeight: "800" },
  imageEmptyHint: { fontSize: 12.5, fontWeight: "600" },
  selector: {
    minHeight: 58,
    borderRadius: 15,
    borderWidth: 1.5,
    paddingHorizontal: 15,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  selectorText: { flex: 1, fontSize: 15, fontWeight: "600" },
  dropdown: {
    marginTop: 8,
    maxHeight: 300,
    borderRadius: 15,
    borderWidth: 1,
    overflow: "hidden",
  },
  dropdownRow: {
    minHeight: 52,
    paddingHorizontal: 15,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  dropdownText: { fontSize: 14.5, fontWeight: "600" },
  emptyText: { padding: 16, fontSize: 13 },
  pad: { padding: 16 },
  interestHint: {
    marginTop: -4,
    marginBottom: 9,
    fontSize: 12,
    lineHeight: 17,
  },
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
  selectedInterestChips: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 7,
    marginTop: 9,
  },
  selectedInterestChip: {
    minHeight: 32,
    borderWidth: 1,
    borderRadius: 16,
    paddingHorizontal: 10,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  selectedInterestText: { fontSize: 11.5, fontWeight: "700" },
  interestPicker: {
    marginTop: 8,
    borderWidth: 1,
    borderRadius: 15,
    overflow: "hidden",
    padding: 8,
  },
  interestSearch: {
    minHeight: 42,
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 11,
    fontSize: 13,
    marginBottom: 5,
  },
  interestOptionsList: { maxHeight: 245 },
  interestOptionRow: {
    minHeight: 44,
    paddingHorizontal: 7,
    borderBottomWidth: StyleSheet.hairlineWidth,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  doneInterestPicker: {
    minHeight: 40,
    marginTop: 8,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
  },
  segmentRow: { flexDirection: "row", gap: 10 },
  segment: {
    flex: 1,
    minHeight: 52,
    borderWidth: 1,
    borderRadius: 15,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 7,
    paddingHorizontal: 10,
  },
  segmentText: { fontSize: 14, fontWeight: "800" },
  createButton: {
    minHeight: 58,
    borderRadius: 29,
    alignItems: "center",
    justifyContent: "center",
  },
  createButtonText: { color: "#FFFFFF", fontSize: 16, fontWeight: "900" },
});

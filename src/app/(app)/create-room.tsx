import React, { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Image,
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
import * as ImagePicker from "expo-image-picker";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { router } from "expo-router";

import { supabase } from "@/lib/supabase";
import { themes, type ThemeColors } from "@/theme/colors";

const electricAzure = themes.electricAzure;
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

export default function CreateRoomScreen() {
  const colorScheme = useColorScheme();
  const { width } = useWindowDimensions();
  const colors: ThemeColors =
    colorScheme === "dark" ? electricAzure.dark : electricAzure.light;
  const horizontalPadding = Math.max(18, Math.min(28, width * 0.06));

  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [category, setCategory] = useState<Option | null>(null);
  const [categories, setCategories] = useState<Option[]>([]);
  const [roomType, setRoomType] = useState<"temporary" | "permanent">(
    "temporary",
  );
  const [visibility, setVisibility] = useState<"public" | "private">("public");
  const [expiryHours, setExpiryHours] = useState(24);
  const [maxParticipants, setMaxParticipants] = useState("50");
  const [roomImageUri, setRoomImageUri] = useState<string | null>(null);
  const [roomImageMimeType, setRoomImageMimeType] = useState<string | null>(
    null,
  );
  const [showCategories, setShowCategories] = useState(false);
  const [showExpiry, setShowExpiry] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadingCategories, setLoadingCategories] = useState(true);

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

  useEffect(() => {
    void loadCategories();
  }, [loadCategories]);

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
        mediaTypes: ImagePicker.MediaTypeOptions.Images,
        allowsEditing: true,
        aspect: [16, 9],
        quality: 0.8,
      });
      if (result.canceled || !result.assets?.[0]) return;
      const asset = result.assets[0];
      setRoomImageUri(asset.uri);
      setRoomImageMimeType(asset.mimeType ?? "image/jpeg");
    } catch (error: any) {
      Alert.alert(
        "Could not choose image",
        error?.message || "Please try again.",
      );
    }
  };

  const createRoom = async () => {
    if (loading) return;
    const trimmedName = name.trim();
    const trimmedDescription = description.trim();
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
      if (!user) throw new Error("You must be signed in to create a room.");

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
      if (typeof roomId !== "string")
        throw new Error("The room was created but no room ID was returned.");

      let imageSaveError: string | null = null;
      if (roomImageUri) {
        const imagePath = `${roomId}/${user.id}/cover-${Date.now()}.${getImageExtension(roomImageMimeType)}`;
        try {
          const response = await fetch(roomImageUri);
          if (!response.ok)
            throw new Error("The selected image could not be read.");
          const imageBuffer = await response.arrayBuffer();
          const { error: uploadError } = await supabase.storage
            .from("room-media")
            .upload(imagePath, imageBuffer, {
              contentType: roomImageMimeType ?? "image/jpeg",
              cacheControl: "3600",
              upsert: false,
            });
          if (uploadError) throw uploadError;
          const { error: roomImageUpdateError } = await supabase
            .from("rooms")
            .update({ image_url: imagePath })
            .eq("id", roomId)
            .eq("creator_id", user.id);
          if (roomImageUpdateError) {
            await supabase.storage.from("room-media").remove([imagePath]);
            throw roomImageUpdateError;
          }
        } catch (error: any) {
          console.error("[1Go Create Room] Room image save failed:", error);
          imageSaveError =
            error?.message ||
            "The room was created, but the image could not be saved.";
        }
      }

      if (imageSaveError) Alert.alert("Room created", imageSaveError);
      router.replace(`/(app)/room-chat/${roomId}` as never);
    } catch (error: any) {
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
          <Pressable onPress={() => router.back()} style={styles.headerButton}>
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
              Room image
            </Text>
            <Pressable
              onPress={pickRoomImage}
              style={[
                styles.imagePicker,
                { backgroundColor: colors.surface, borderColor: colors.border },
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
          </View>

          <View style={styles.section}>
            <Text style={[styles.label, { color: colors.textPrimary }]}>
              Category
            </Text>
            <Pressable
              onPress={() => setShowCategories((value) => !value)}
              style={[
                styles.selector,
                { backgroundColor: colors.surface, borderColor: colors.border },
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

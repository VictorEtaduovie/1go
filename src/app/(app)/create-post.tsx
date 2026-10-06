import React, { useCallback, useEffect, useMemo, useState } from "react";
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
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import * as ImagePicker from "expo-image-picker";
import { File } from "expo-file-system";
import { router } from "expo-router";

import { supabase } from "@/lib/supabase";
import { themes, type ThemeColors } from "@/theme/colors";

const electricAzure = themes.electricAzure;
const STORAGE_BUCKET = "profile-media";
const MAX_MEDIA = 6;
const MAX_FILE_SIZE = 25 * 1024 * 1024;

type MediaDraft = {
  uri: string;
  mimeType: string;
  mediaType: "image" | "video";
  name: string;
};

type Option = {
  id: string;
  label: string;
};

function labelFromRecord(record: Record<string, unknown>, fallback: string) {
  const candidates = [
    "name",
    "title",
    "label",
    "display_name",
    "interest_name",
    "category_name",
  ];
  for (const key of candidates) {
    const value = record[key];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return fallback;
}

function extensionForMime(mimeType: string, fallback: string) {
  const normalized = mimeType.toLowerCase();
  if (normalized.includes("png")) return "png";
  if (normalized.includes("webp")) return "webp";
  if (normalized.includes("heic")) return "heic";
  if (normalized.includes("gif")) return "gif";
  if (normalized.includes("quicktime")) return "mov";
  if (normalized.includes("webm")) return "webm";
  if (normalized.includes("mpeg")) return "mpeg";
  if (normalized.includes("mp4")) return "mp4";
  return fallback;
}

export default function CreatePostScreen() {
  const colorScheme = useColorScheme();
  const { width } = useWindowDimensions();
  const colors: ThemeColors =
    colorScheme === "dark" ? electricAzure.dark : electricAzure.light;

  const horizontalPadding = Math.max(18, Math.min(28, width * 0.06));

  const [postText, setPostText] = useState("");
  const [audience, setAudience] = useState<"public" | "private">("public");
  const [showAudienceMenu, setShowAudienceMenu] = useState(false);
  const [selectedTopic, setSelectedTopic] = useState<Option | null>(null);
  const [selectedRoom, setSelectedRoom] = useState<Option | null>(null);
  const [topics, setTopics] = useState<Option[]>([]);
  const [rooms, setRooms] = useState<Option[]>([]);
  const [media, setMedia] = useState<MediaDraft[]>([]);
  const [loadingOptions, setLoadingOptions] = useState(true);
  const [posting, setPosting] = useState(false);

  const canPost = postText.trim().length > 0 || media.length > 0;

  const loadOptions = useCallback(async () => {
    setLoadingOptions(true);
    try {
      const {
        data: { user },
        error: userError,
      } = await supabase.auth.getUser();

      if (userError) throw userError;
      if (!user) throw new Error("You must be signed in to create a post.");

      const [interestResult, membershipResult] = await Promise.all([
        supabase.from("interests").select("*").limit(100),
        supabase
          .from("room_members")
          .select("room_id")
          .eq("user_id", user.id)
          .eq("status", "active"),
      ]);

      if (interestResult.error) throw interestResult.error;
      if (membershipResult.error) throw membershipResult.error;

      const interestOptions: Option[] = (interestResult.data ?? [])
        .map((row: Record<string, unknown>) => {
          const id = typeof row.id === "string" ? row.id : "";
          return id
            ? { id, label: labelFromRecord(row, id.slice(0, 8)) }
            : null;
        })
        .filter(Boolean) as Option[];

      const roomIds = (membershipResult.data ?? [])
        .map((row: { room_id: string | null }) => row.room_id)
        .filter(Boolean) as string[];

      let roomOptions: Option[] = [];
      if (roomIds.length) {
        const roomsResult = await supabase
          .from("rooms")
          .select("*")
          .in("id", roomIds)
          .in("status", ["active", "locked"])
          .order("created_at", { ascending: false });

        if (roomsResult.error) throw roomsResult.error;

        roomOptions = (roomsResult.data ?? []).map(
          (row: Record<string, unknown>) => ({
            id: String(row.id),
            label: typeof row.name === "string" ? row.name : String(row.id),
          }),
        );
      }

      setTopics(interestOptions);
      setRooms(roomOptions);
    } catch (error: any) {
      Alert.alert(
        "Unable to load post options",
        error?.message || "We could not load your topics and rooms.",
      );
    } finally {
      setLoadingOptions(false);
    }
  }, []);

  useEffect(() => {
    void loadOptions();
  }, [loadOptions]);

  const pickMedia = async (kind: "image" | "video") => {
    if (media.length >= MAX_MEDIA) {
      Alert.alert("Media limit", `You can attach up to ${MAX_MEDIA} items.`);
      return;
    }

    try {
      const permission =
        await ImagePicker.requestMediaLibraryPermissionsAsync();

      if (!permission.granted) {
        Alert.alert(
          "Photos permission",
          "Allow photo access to choose media for your post.",
        );
        return;
      }

      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: kind === "image" ? ["images"] : ["videos"],
        allowsMultipleSelection: true,
        quality: 0.88,
      });

      if (result.canceled || !result.assets?.length) return;

      const remaining = MAX_MEDIA - media.length;
      const selected = result.assets.slice(0, remaining);

      const drafts: MediaDraft[] = selected.map((asset) => {
        const mimeType =
          asset.mimeType || (kind === "image" ? "image/jpeg" : "video/mp4");

        return {
          uri: asset.uri,
          mimeType,
          mediaType: kind,
          name:
            asset.fileName ||
            `${kind}-${Date.now()}-${Math.random().toString(36).slice(2)}.${extensionForMime(
              mimeType,
              kind === "image" ? "jpg" : "mp4",
            )}`,
        };
      });

      setMedia((current) => [...current, ...drafts]);
    } catch (error) {
      console.error("[1Go Create Post] Media picker failed:", error);
      Alert.alert("Media unavailable", "We couldn't select that media.");
    }
  };

  const uploadMedia = async (
    userId: string,
    item: MediaDraft,
    index: number,
  ) => {
    const file = new File(item.uri);
    const size = file.size;
    const arrayBuffer = await file.arrayBuffer();

    if (!size || !arrayBuffer.byteLength) {
      throw new Error(`The selected ${item.mediaType} could not be read.`);
    }

    if (size > MAX_FILE_SIZE || arrayBuffer.byteLength > MAX_FILE_SIZE) {
      throw new Error(
        `Media item ${index + 1} is larger than the 25 MB upload limit.`,
      );
    }

    const extension = extensionForMime(
      item.mimeType,
      item.mediaType === "image" ? "jpg" : "mp4",
    );

    const path = `posts/${userId}/${Date.now()}-${index}-${Math.random()
      .toString(36)
      .slice(2)}.${extension}`;

    const { error } = await supabase.storage
      .from(STORAGE_BUCKET)
      .upload(path, arrayBuffer, {
        contentType: item.mimeType,
        cacheControl: "3600",
        upsert: false,
      });

    if (error) throw error;

    return {
      path,
      mediaType: item.mediaType,
    };
  };

  const handlePost = async () => {
    if (!canPost || posting) return;

    setPosting(true);
    const uploadedPaths: string[] = [];

    try {
      const {
        data: { user },
        error: userError,
      } = await supabase.auth.getUser();

      if (userError) throw userError;
      if (!user) throw new Error("You must be signed in to create a post.");

      const uploaded = [];
      for (let index = 0; index < media.length; index += 1) {
        const result = await uploadMedia(user.id, media[index], index);
        uploaded.push(result);
        uploadedPaths.push(result.path);
      }

      const { data: post, error: postError } = await supabase
        .from("posts")
        .insert({
          author_user_id: user.id,
          room_id: selectedRoom?.id ?? null,
          topic_id: selectedTopic?.id ?? null,
          body: postText.trim(),
          visibility: audience,
        })
        .select("id")
        .single();

      if (postError) throw postError;

      if (uploaded.length) {
        const { error: mediaError } = await supabase.from("post_media").insert(
          uploaded.map((item, index) => ({
            post_id: post.id,
            media_url: item.path,
            media_type: item.mediaType,
            sort_order: index,
          })),
        );

        if (mediaError) throw mediaError;
      }

      Alert.alert("Posted", "Your post has been published.", [
        {
          text: "Done",
          onPress: () =>
            router.replace({
              pathname: "/(app)/(tabs)/profile",
            } as never),
        },
      ]);
    } catch (error: any) {
      if (uploadedPaths.length) {
        await supabase.storage.from(STORAGE_BUCKET).remove(uploadedPaths);
      }

      Alert.alert(
        "Could not create post",
        error?.message || "Something went wrong while creating your post.",
      );
    } finally {
      setPosting(false);
    }
  };

  const audienceLabel = audience === "public" ? "Public" : "Private";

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
            Create Post
          </Text>

          <Pressable
            disabled={!canPost || posting}
            onPress={handlePost}
            style={[
              styles.postButton,
              {
                backgroundColor: canPost
                  ? colors.primary
                  : colors.disabledBackground,
              },
            ]}
          >
            {posting ? (
              <ActivityIndicator
                size="small"
                color={canPost ? "#FFFFFF" : colors.disabledText}
              />
            ) : (
              <Text
                style={[
                  styles.postButtonText,
                  { color: canPost ? "#FFFFFF" : colors.disabledText },
                ]}
              >
                Post
              </Text>
            )}
          </Pressable>
        </View>

        <ScrollView
          style={styles.flex}
          contentContainerStyle={[
            styles.scrollContent,
            { paddingHorizontal: horizontalPadding },
          ]}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <View style={styles.identityRow}>
            <View
              style={[
                styles.avatar,
                {
                  backgroundColor: colors.disabledBackground,
                  borderColor: colors.border,
                },
              ]}
            >
              <Ionicons
                name="person-outline"
                size={25}
                color={colors.textSecondary}
              />
            </View>

            <View style={styles.identityText}>
              <Text
                style={[styles.identityName, { color: colors.textPrimary }]}
              >
                Your post
              </Text>
              <Text
                style={[styles.identityHandle, { color: colors.textSecondary }]}
              >
                Published from your 1Go profile
              </Text>
            </View>

            <View style={styles.audienceWrap}>
              <Pressable
                onPress={() => setShowAudienceMenu((value) => !value)}
                style={[
                  styles.audienceButton,
                  {
                    backgroundColor: colors.surface,
                    borderColor: colors.border,
                  },
                ]}
              >
                <Ionicons
                  name={
                    audience === "public"
                      ? "globe-outline"
                      : "lock-closed-outline"
                  }
                  size={16}
                  color={colors.textSecondary}
                />
                <Text
                  style={[styles.audienceText, { color: colors.textSecondary }]}
                >
                  {audienceLabel}
                </Text>
                <Ionicons
                  name={showAudienceMenu ? "chevron-up" : "chevron-down"}
                  size={14}
                  color={colors.textSecondary}
                />
              </Pressable>

              {showAudienceMenu && (
                <View
                  style={[
                    styles.audienceMenu,
                    {
                      backgroundColor: colors.surface,
                      borderColor: colors.border,
                    },
                  ]}
                >
                  {(["public", "private"] as const).map((value) => (
                    <Pressable
                      key={value}
                      onPress={() => {
                        setAudience(value);
                        setShowAudienceMenu(false);
                      }}
                      style={styles.menuRow}
                    >
                      <Ionicons
                        name={
                          value === "public"
                            ? "globe-outline"
                            : "lock-closed-outline"
                        }
                        size={18}
                        color={colors.primary}
                      />
                      <View style={styles.menuText}>
                        <Text
                          style={[
                            styles.menuTitle,
                            { color: colors.textPrimary },
                          ]}
                        >
                          {value === "public" ? "Public" : "Private"}
                        </Text>
                        <Text
                          style={[
                            styles.menuDescription,
                            { color: colors.textSecondary },
                          ]}
                        >
                          {value === "public"
                            ? "Visible in the public feed."
                            : "Not included in the public feed."}
                        </Text>
                      </View>
                      {audience === value && (
                        <Ionicons
                          name="checkmark"
                          size={20}
                          color={colors.primary}
                        />
                      )}
                    </Pressable>
                  ))}
                </View>
              )}
            </View>
          </View>

          <View
            style={[
              styles.composerContainer,
              { borderBottomColor: colors.divider },
            ]}
          >
            <TextInput
              autoFocus
              multiline
              value={postText}
              onChangeText={setPostText}
              placeholder="What's on your mind?"
              placeholderTextColor={colors.textSecondary}
              textAlignVertical="top"
              style={[styles.composer, { color: colors.textPrimary }]}
            />
          </View>

          <View style={styles.section}>
            <Text style={[styles.sectionTitle, { color: colors.textPrimary }]}>
              Photos and videos
            </Text>

            <View style={styles.mediaButtons}>
              <Pressable
                onPress={() => pickMedia("image")}
                style={[
                  styles.mediaButton,
                  {
                    backgroundColor: colors.disabledBackground,
                    borderColor: colors.border,
                  },
                ]}
              >
                <Ionicons
                  name="image-outline"
                  size={24}
                  color={colors.primary}
                />
              </Pressable>

              <Pressable
                onPress={() => pickMedia("video")}
                style={[
                  styles.mediaButton,
                  {
                    backgroundColor: colors.disabledBackground,
                    borderColor: colors.border,
                  },
                ]}
              >
                <Ionicons
                  name="videocam-outline"
                  size={24}
                  color={colors.primary}
                />
              </Pressable>
            </View>

            {media.length > 0 && (
              <View style={styles.previewGrid}>
                {media.map((item, index) => (
                  <View key={`${item.uri}-${index}`} style={styles.previewItem}>
                    <Image
                      source={
                        item.mediaType === "image"
                          ? { uri: item.uri }
                          : undefined
                      }
                      style={styles.previewImage}
                    />
                    {item.mediaType === "video" && (
                      <View style={styles.videoOverlay}>
                        <Ionicons name="play" size={24} color="#FFFFFF" />
                      </View>
                    )}
                    <Pressable
                      onPress={() =>
                        setMedia((current) =>
                          current.filter(
                            (_, mediaIndex) => mediaIndex !== index,
                          ),
                        )
                      }
                      style={styles.removeMedia}
                    >
                      <Ionicons name="close" size={17} color="#FFFFFF" />
                    </Pressable>
                  </View>
                ))}
              </View>
            )}
          </View>

          <View style={styles.section}>
            <Text style={[styles.sectionTitle, { color: colors.textPrimary }]}>
              Add a topic
            </Text>

            {loadingOptions ? (
              <ActivityIndicator color={colors.primary} style={styles.loader} />
            ) : topics.length ? (
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.horizontalOptions}
              >
                {topics.map((topic) => {
                  const selected = selectedTopic?.id === topic.id;
                  return (
                    <Pressable
                      key={topic.id}
                      onPress={() => setSelectedTopic(selected ? null : topic)}
                      style={[
                        styles.chip,
                        {
                          backgroundColor: selected
                            ? colors.primary
                            : colors.disabledBackground,
                          borderColor: selected
                            ? colors.primary
                            : colors.border,
                        },
                      ]}
                    >
                      <Text
                        style={[
                          styles.chipText,
                          {
                            color: selected ? "#FFFFFF" : colors.textSecondary,
                          },
                        ]}
                      >
                        {topic.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </ScrollView>
            ) : (
              <Text
                style={[styles.helperText, { color: colors.textSecondary }]}
              >
                No topics are available yet.
              </Text>
            )}
          </View>

          <View style={styles.section}>
            <Text style={[styles.sectionTitle, { color: colors.textPrimary }]}>
              Connect to a room
            </Text>

            {loadingOptions ? (
              <ActivityIndicator color={colors.primary} style={styles.loader} />
            ) : rooms.length ? (
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.horizontalOptions}
              >
                {rooms.map((room) => {
                  const selected = selectedRoom?.id === room.id;
                  return (
                    <Pressable
                      key={room.id}
                      onPress={() => setSelectedRoom(selected ? null : room)}
                      style={[
                        styles.roomChip,
                        {
                          backgroundColor: selected
                            ? colors.primary
                            : colors.surface,
                          borderColor: selected
                            ? colors.primary
                            : colors.border,
                        },
                      ]}
                    >
                      <Ionicons
                        name="radio-outline"
                        size={17}
                        color={selected ? "#FFFFFF" : colors.primary}
                      />
                      <Text
                        numberOfLines={1}
                        style={[
                          styles.roomChipText,
                          {
                            color: selected ? "#FFFFFF" : colors.textPrimary,
                          },
                        ]}
                      >
                        {room.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </ScrollView>
            ) : (
              <Text
                style={[styles.helperText, { color: colors.textSecondary }]}
              >
                Join a room first to attach a post to one.
              </Text>
            )}
          </View>

          <View style={{ height: 24 }} />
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
    lineHeight: 23,
    fontWeight: "900",
  },
  postButton: {
    minWidth: 68,
    height: 40,
    borderRadius: 14,
    paddingHorizontal: 15,
    alignItems: "center",
    justifyContent: "center",
  },
  postButtonText: { fontSize: 15, fontWeight: "800" },
  scrollContent: { flexGrow: 1, paddingTop: 14, paddingBottom: 28 },
  identityRow: {
    minHeight: 62,
    flexDirection: "row",
    alignItems: "center",
    position: "relative",
    zIndex: 30,
  },
  avatar: {
    width: 50,
    height: 50,
    borderRadius: 25,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  identityText: { flex: 1, paddingLeft: 12, paddingRight: 8 },
  identityName: { fontSize: 15.5, fontWeight: "800" },
  identityHandle: { marginTop: 2, fontSize: 12.5 },
  audienceWrap: { position: "relative" },
  audienceButton: {
    minHeight: 36,
    borderRadius: 18,
    borderWidth: 1,
    paddingHorizontal: 10,
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
  },
  audienceText: { fontSize: 13, fontWeight: "700" },
  audienceMenu: {
    position: "absolute",
    top: 43,
    right: 0,
    width: 245,
    borderWidth: 1,
    borderRadius: 16,
    overflow: "hidden",
    zIndex: 40,
    elevation: 40,
  },
  menuRow: {
    minHeight: 70,
    paddingHorizontal: 13,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  menuText: { flex: 1 },
  menuTitle: { fontSize: 14.5, fontWeight: "800" },
  menuDescription: { marginTop: 2, fontSize: 11.5, lineHeight: 16 },
  composerContainer: {
    minHeight: 165,
    paddingTop: 24,
    paddingBottom: 20,
    borderBottomWidth: 1,
  },
  composer: {
    minHeight: 140,
    fontSize: 17,
    lineHeight: 25,
    padding: 0,
  },
  section: { paddingVertical: 17 },
  sectionTitle: { fontSize: 15.5, fontWeight: "800" },
  mediaButtons: {
    flexDirection: "row",
    gap: 12,
    marginTop: 12,
  },
  mediaButton: {
    width: 72,
    height: 64,
    borderRadius: 14,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  previewGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 10,
    marginTop: 12,
  },
  previewItem: {
    width: 96,
    height: 96,
    borderRadius: 14,
    overflow: "hidden",
    backgroundColor: "#111827",
    position: "relative",
  },
  previewImage: { width: "100%", height: "100%" },
  videoOverlay: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    alignItems: "center",
    justifyContent: "center",
  },
  removeMedia: {
    position: "absolute",
    top: 6,
    right: 6,
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: "rgba(0,0,0,0.6)",
    alignItems: "center",
    justifyContent: "center",
  },
  horizontalOptions: {
    gap: 9,
    paddingTop: 12,
    paddingBottom: 2,
  },
  chip: {
    minHeight: 40,
    paddingHorizontal: 14,
    borderRadius: 20,
    borderWidth: 1,
    justifyContent: "center",
  },
  chipText: { fontSize: 13.5, fontWeight: "700" },
  roomChip: {
    minHeight: 46,
    maxWidth: 230,
    paddingHorizontal: 13,
    borderRadius: 15,
    borderWidth: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
  },
  roomChipText: { fontSize: 13.5, fontWeight: "700", flexShrink: 1 },
  helperText: { marginTop: 10, fontSize: 13, lineHeight: 18 },
  loader: { marginTop: 16, alignSelf: "flex-start" },
});

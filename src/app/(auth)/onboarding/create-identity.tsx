import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Image,
  KeyboardAvoidingView,
  Modal,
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
import * as ImageManipulator from "expo-image-manipulator";
import { File } from "expo-file-system";
import DateTimePicker from "@react-native-community/datetimepicker";
import { router } from "expo-router";

import { useAuth } from "@/features/auth/AuthProvider";
import { supabase } from "@/lib/supabase";
import { themes, type ThemeColors } from "@/theme/colors";

const electricAzure = themes.electricAzure;
const PROFILE_STORAGE_BUCKET = "profile-media";
const PROFILE_AVATAR_FOLDER = "avatars";

const COUNTRIES = [
  "Nigeria",
  "Ghana",
  "Kenya",
  "South Africa",
  "United Kingdom",
  "United States",
  "Canada",
  "Germany",
  "France",
  "Italy",
  "Spain",
  "Netherlands",
  "Australia",
  "United Arab Emirates",
  "India",
  "Pakistan",
  "Other",
] as const;

const LANGUAGES = [
  "English",
  "French",
  "Spanish",
  "Portuguese",
  "Arabic",
  "German",
  "Italian",
  "Dutch",
  "Hindi",
  "Urdu",
  "Yoruba",
  "Igbo",
  "Hausa",
  "Other",
] as const;

type PickerMode = "country" | "language" | null;

type ProfileRecord = Record<string, unknown>;

function firstExistingKey(
  record: ProfileRecord,
  candidates: string[],
): string | null {
  for (const candidate of candidates) {
    if (Object.prototype.hasOwnProperty.call(record, candidate)) {
      return candidate;
    }
  }
  return null;
}

function normalizeUsername(value: string) {
  return value.trim().toLowerCase();
}

function validUsername(value: string) {
  return value.length >= 3 && /^[a-z0-9_]+$/.test(value);
}

function validDateString(value: string) {
  if (!/^\d{2}\/\d{2}\/\d{4}$/.test(value)) return false;
  const [dd, mm, yyyy] = value.split("/").map(Number);
  const date = new Date(yyyy, mm - 1, dd);
  if (
    date.getFullYear() !== yyyy ||
    date.getMonth() !== mm - 1 ||
    date.getDate() !== dd
  ) {
    return false;
  }
  const now = new Date();
  if (date > now) return false;
  const age =
    now.getFullYear() -
    yyyy -
    ((now.getMonth() + 1) * 100 + now.getDate() < mm * 100 + dd ? 1 : 0);
  return age >= 13 && age <= 120;
}

function formatDateInput(value: Date) {
  const day = String(value.getDate()).padStart(2, "0");
  const month = String(value.getMonth() + 1).padStart(2, "0");
  return `${day}/${month}/${value.getFullYear()}`;
}

function toStorageExtension(mimeType?: string | null) {
  if (!mimeType) return "jpg";
  if (mimeType.includes("png")) return "png";
  if (mimeType.includes("webp")) return "webp";
  return "jpg";
}

/**
 * Optimizes the selected profile photo before it is uploaded.
 * The longest edge is capped at 1024px; PNG stays lossless, while ordinary
 * photos are exported as high-quality JPEG. Animated GIFs are left untouched.
 * If processing a device-specific format fails, the original photo is retained.
 */
async function optimizeProfilePhoto(
  uri: string,
  mimeType: string,
  width: number,
  height: number,
): Promise<{ uri: string; mimeType: string }> {
  const normalizedMime = mimeType.toLowerCase();

  if (normalizedMime.includes("gif")) {
    return { uri, mimeType };
  }

  const actions: ImageManipulator.Action[] = [];
  const longestEdge = Math.max(width || 0, height || 0);
  const maxDimension = 1024;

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
      compress: format === ImageManipulator.SaveFormat.PNG ? 1 : 0.9,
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
      "[1Go Create Identity] Photo optimization skipped; using original:",
      error,
    );
    return { uri, mimeType };
  }
}

export default function CreateIdentityScreen() {
  const colorScheme = useColorScheme();
  const { height, width } = useWindowDimensions();
  const colors: ThemeColors =
    colorScheme === "dark" ? electricAzure.dark : electricAzure.light;
  const { session, refreshSession } = useAuth();

  const [fullName, setFullName] = useState("");
  const [username, setUsername] = useState("");
  const [bio, setBio] = useState("");
  const [dateOfBirth, setDateOfBirth] = useState("");
  const [country, setCountry] = useState("");
  const [language, setLanguage] = useState("");
  const [photoUri, setPhotoUri] = useState<string | null>(null);
  const [photoMimeType, setPhotoMimeType] = useState<string | null>(null);
  const [existingPhotoUrl, setExistingPhotoUrl] = useState<string | null>(null);
  const [profileRecord, setProfileRecord] = useState<ProfileRecord | null>(
    null,
  );
  const [isLoadingProfile, setIsLoadingProfile] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [isCheckingUsername, setIsCheckingUsername] = useState(false);
  const [usernameAvailable, setUsernameAvailable] = useState<boolean | null>(
    null,
  );
  const [pickerMode, setPickerMode] = useState<PickerMode>(null);
  const [showDatePicker, setShowDatePicker] = useState(false);
  const [datePickerDate, setDatePickerDate] = useState(new Date(2000, 0, 1));

  const isSmallScreen = height < 700;
  const isVerySmallScreen = height < 640;
  const horizontalPadding = Math.max(22, Math.min(30, width * 0.075));

  const normalizedUsername = normalizeUsername(username);
  const usernameLooksValid = validUsername(normalizedUsername);

  const loadProfile = useCallback(async () => {
    if (!session?.userId) {
      setIsLoadingProfile(false);
      return;
    }

    try {
      const { data, error } = await supabase
        .from("profiles")
        .select("*")
        .eq("id", session.userId)
        .maybeSingle();

      if (error) throw error;

      const profile = (data ?? {}) as ProfileRecord;
      setProfileRecord(profile);

      const nameKey = firstExistingKey(profile, [
        "display_name",
        "full_name",
        "name",
      ]);
      const usernameKey = firstExistingKey(profile, [
        "username",
        "user_name",
        "handle",
      ]);
      const bioKey = firstExistingKey(profile, ["bio", "about", "description"]);
      const dobKey = firstExistingKey(profile, [
        "date_of_birth",
        "dob",
        "birth_date",
      ]);
      const countryKey = firstExistingKey(profile, [
        "country",
        "country_code",
        "region",
      ]);
      const languageKey = firstExistingKey(profile, [
        "language",
        "preferred_language",
        "locale",
      ]);
      const photoKey = firstExistingKey(profile, [
        "avatar_url",
        "profile_photo_url",
        "photo_url",
        "profile_image",
        "image_url",
      ]);

      if (nameKey && typeof profile[nameKey] === "string")
        setFullName(String(profile[nameKey]));
      if (usernameKey && typeof profile[usernameKey] === "string")
        setUsername(String(profile[usernameKey]));
      if (bioKey && typeof profile[bioKey] === "string")
        setBio(String(profile[bioKey]));
      if (dobKey && typeof profile[dobKey] === "string") {
        const raw = String(profile[dobKey]);
        const match = raw.match(/^(\d{4})-(\d{2})-(\d{2})/);
        setDateOfBirth(match ? `${match[3]}/${match[2]}/${match[1]}` : raw);
      }
      if (countryKey && typeof profile[countryKey] === "string")
        setCountry(String(profile[countryKey]));
      if (languageKey && typeof profile[languageKey] === "string")
        setLanguage(String(profile[languageKey]));
      if (photoKey && typeof profile[photoKey] === "string") {
        const savedPhoto = String(profile[photoKey]);
        if (/^https?:\/\//i.test(savedPhoto)) {
          setExistingPhotoUrl(savedPhoto);
        } else if (savedPhoto) {
          const { data: signedPhoto, error: signedPhotoError } =
            await supabase.storage
              .from(PROFILE_STORAGE_BUCKET)
              .createSignedUrl(savedPhoto, 60 * 60);

          if (!signedPhotoError && signedPhoto?.signedUrl) {
            setExistingPhotoUrl(signedPhoto.signedUrl);
          }
        }
      }
    } catch (error) {
      console.error("[1Go Create Identity] Failed to load profile:", error);
      Alert.alert(
        "Unable to load profile",
        "We couldn't load your saved profile details.",
      );
    } finally {
      setIsLoadingProfile(false);
    }
  }, [session?.userId]);

  useEffect(() => {
    void loadProfile();
  }, [loadProfile]);

  const checkUsername = useCallback(async () => {
    if (!usernameLooksValid || !session?.userId) {
      setUsernameAvailable(null);
      return;
    }

    setIsCheckingUsername(true);
    try {
      const { data, error } = await supabase
        .from("profiles")
        .select("id")
        .eq("username", normalizedUsername)
        .neq("id", session.userId)
        .limit(1);

      if (error) throw error;
      setUsernameAvailable(!data?.length);
    } catch (error) {
      console.error("[1Go Create Identity] Username check failed:", error);
      setUsernameAvailable(null);
    } finally {
      setIsCheckingUsername(false);
    }
  }, [normalizedUsername, session?.userId, usernameLooksValid]);

  useEffect(() => {
    if (!usernameLooksValid) {
      setUsernameAvailable(null);
      return;
    }

    const timeout = setTimeout(() => void checkUsername(), 350);
    return () => clearTimeout(timeout);
  }, [checkUsername, usernameLooksValid]);

  const handlePhotoPress = async () => {
    try {
      const permission =
        await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!permission.granted) {
        Alert.alert(
          "Photos permission",
          "Allow photo access to choose a profile picture.",
        );
        return;
      }

      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ["images"],
        allowsEditing: true,
        aspect: [1, 1],
        // Keep the picker output intact; optimize it once below before upload.
        quality: 1,
      });

      if (result.canceled || !result.assets?.[0]) return;
      const asset = result.assets[0];
      const optimized = await optimizeProfilePhoto(
        asset.uri,
        asset.mimeType || "image/jpeg",
        asset.width,
        asset.height,
      );
      setPhotoUri(optimized.uri);
      setPhotoMimeType(optimized.mimeType);
    } catch (error) {
      console.error("[1Go Create Identity] Photo picker failed:", error);
      Alert.alert("Photo unavailable", "We couldn't select that image.");
    }
  };

  const handleDatePress = () => {
    if (dateOfBirth && validDateString(dateOfBirth)) {
      const [day, month, year] = dateOfBirth.split("/").map(Number);
      setDatePickerDate(new Date(year, month - 1, day));
    } else {
      const fallback = new Date();
      fallback.setFullYear(fallback.getFullYear() - 20);
      setDatePickerDate(fallback);
    }
    setShowDatePicker(true);
  };

  const handleCountryPress = () => setPickerMode("country");
  const handleLanguagePress = () => setPickerMode("language");

  const persistPhoto = async (userId: string) => {
    if (!photoUri) return existingPhotoUrl;

    const localFile = new File(photoUri);
    const fileSize = localFile.size;
    const arrayBuffer = await localFile.arrayBuffer();

    if (!fileSize || fileSize < 1000 || arrayBuffer.byteLength < 1000) {
      throw new Error(
        "The selected profile photo could not be read correctly.",
      );
    }

    const extension = toStorageExtension(photoMimeType);
    const storagePath = `${PROFILE_AVATAR_FOLDER}/${userId}/avatar-${Date.now()}.${extension}`;

    const { error: uploadError } = await supabase.storage
      .from(PROFILE_STORAGE_BUCKET)
      .upload(storagePath, arrayBuffer, {
        contentType: photoMimeType || "image/jpeg",
        cacheControl: "3600",
        upsert: true,
      });

    if (uploadError) throw uploadError;
    return storagePath;
  };

  const handleContinue = async () => {
    if (isSaving) return;

    const trimmedName = fullName.trim();
    const trimmedBio = bio.trim();
    const trimmedCountry = country.trim();
    const trimmedLanguage = language.trim();

    if (!trimmedName) {
      Alert.alert("Name required", "Please enter your full name to continue.");
      return;
    }

    if (!usernameLooksValid) {
      Alert.alert(
        "Username required",
        "Use at least 3 characters with letters, numbers, or underscores.",
      );
      return;
    }

    if (usernameAvailable === false) {
      Alert.alert(
        "Username unavailable",
        "That username is already being used. Choose another one.",
      );
      return;
    }

    if (dateOfBirth && !validDateString(dateOfBirth)) {
      Alert.alert(
        "Invalid date",
        "Please choose a valid date of birth. You must be at least 13 years old.",
      );
      return;
    }

    if (!session?.userId) {
      Alert.alert(
        "Session unavailable",
        "Your account session could not be found. Please sign in again.",
      );
      return;
    }

    setIsSaving(true);
    try {
      const profile = profileRecord ?? {};
      const updates: Record<string, unknown> = {};

      const setIfExists = (candidates: string[], value: unknown) => {
        const key = firstExistingKey(profile, candidates);
        if (key) updates[key] = value;
      };

      setIfExists(["display_name", "full_name", "name"], trimmedName);
      setIfExists(["username", "user_name", "handle"], normalizedUsername);
      setIfExists(["bio", "about", "description"], trimmedBio || null);

      if (dateOfBirth) {
        const [day, month, year] = dateOfBirth.split("/");
        setIfExists(
          ["date_of_birth", "dob", "birth_date"],
          `${year}-${month}-${day}`,
        );
      } else {
        setIfExists(["date_of_birth", "dob", "birth_date"], null);
      }

      setIfExists(
        ["country", "country_code", "region"],
        trimmedCountry || null,
      );
      setIfExists(
        ["language", "preferred_language", "locale"],
        trimmedLanguage || null,
      );

      const photoPath = await persistPhoto(session.userId);
      if (photoPath) {
        setIfExists(
          [
            "avatar_url",
            "profile_photo_url",
            "photo_url",
            "profile_image",
            "image_url",
          ],
          photoPath,
        );
      }

      setIfExists(["onboarding_step"], "interests");
      setIfExists(["onboarding_completed_at"], null);

      if (Object.keys(updates).length === 0) {
        throw new Error(
          "No matching profile fields were found in the profiles table.",
        );
      }

      const { error } = await supabase
        .from("profiles")
        .update(updates)
        .eq("id", session.userId);

      if (error) {
        if (error.code === "23505") {
          Alert.alert(
            "Username unavailable",
            "That username is already being used. Please choose another one.",
          );
          return;
        }
        throw error;
      }

      await refreshSession();
      router.replace("/(auth)/onboarding/interests");
    } catch (error) {
      console.error("[1Go Create Identity] Save failed:", error);
      Alert.alert(
        "Unable to save your profile",
        error instanceof Error
          ? error.message
          : "We couldn't save your profile. Please try again.",
      );
    } finally {
      setIsSaving(false);
    }
  };

  const photoSource = useMemo(() => {
    if (photoUri) return { uri: photoUri };
    if (existingPhotoUrl) {
      return { uri: existingPhotoUrl };
    }
    return null;
  }, [existingPhotoUrl, photoUri]);

  const pickerItems = pickerMode === "country" ? COUNTRIES : LANGUAGES;
  const pickerTitle =
    pickerMode === "country" ? "Country / region" : "Language";

  if (isLoadingProfile) {
    return (
      <SafeAreaView
        style={[styles.safeArea, { backgroundColor: colors.background }]}
      >
        <View style={styles.loadingState}>
          <ActivityIndicator size="small" color={colors.primary} />
          <Text style={[styles.loadingText, { color: colors.textSecondary }]}>
            Loading your profile…
          </Text>
        </View>
      </SafeAreaView>
    );
  }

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
          style={styles.scrollView}
          contentContainerStyle={[
            styles.scrollContent,
            {
              paddingHorizontal: horizontalPadding,
              paddingBottom: isVerySmallScreen ? 20 : 28,
            },
          ]}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <View style={styles.topBar}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Go back"
              hitSlop={10}
              onPress={() => router.back()}
              style={styles.backButton}
            >
              <Ionicons
                name="chevron-back"
                size={25}
                color={colors.textSecondary}
              />
            </Pressable>
            <Text style={[styles.topTitle, { color: colors.textPrimary }]}>
              Create Your 1Go Identity
            </Text>
            <View style={styles.topBarSpacer} />
          </View>

          <View style={{ marginTop: isVerySmallScreen ? 14 : 19 }}>
            <View
              style={[
                styles.progressTrack,
                {
                  backgroundColor:
                    colorScheme === "dark" ? "#25304A" : "#DCE3EF",
                },
              ]}
            >
              <View
                style={[
                  styles.progressFill,
                  { backgroundColor: colors.primary },
                ]}
              />
            </View>
            <View style={styles.progressLabels}>
              <Text
                style={[styles.progressText, { color: colors.textSecondary }]}
              >
                Step 1 of 2
              </Text>
              <Text style={[styles.progressText, { color: colors.primary }]}>
                50%
              </Text>
            </View>
          </View>

          <View style={{ marginTop: isVerySmallScreen ? 28 : 38 }}>
            <Text
              style={[
                styles.mainHeading,
                {
                  color: colors.textPrimary,
                  fontSize: isVerySmallScreen ? 24 : 27,
                },
              ]}
            >
              This is who you are on 1Go.
            </Text>
          </View>

          <View
            style={[
              styles.photoSection,
              { marginTop: isVerySmallScreen ? 28 : 36 },
            ]}
          >
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Choose profile photo"
              onPress={handlePhotoPress}
              style={styles.photoButton}
            >
              <View
                style={[
                  styles.photoCircle,
                  {
                    backgroundColor: colors.surface,
                    borderColor: colors.border,
                  },
                ]}
              >
                {photoSource ? (
                  <Image
                    source={photoSource}
                    style={styles.photoImage}
                    resizeMode="cover"
                  />
                ) : (
                  <Ionicons
                    name="camera-outline"
                    size={38}
                    color={colors.disabledText}
                  />
                )}
              </View>
              <View
                style={[
                  styles.photoAddButton,
                  {
                    backgroundColor: colors.primary,
                    borderColor: colors.background,
                  },
                ]}
              >
                <Ionicons
                  name={photoSource ? "pencil" : "add"}
                  size={22}
                  color="#FFFFFF"
                />
              </View>
            </Pressable>
          </View>

          <View style={styles.field}>
            <Text style={[styles.label, { color: colors.textSecondary }]}>
              Full name
            </Text>
            <View
              style={[
                styles.inputContainer,
                { backgroundColor: colors.surface, borderColor: colors.border },
              ]}
            >
              <TextInput
                value={fullName}
                onChangeText={setFullName}
                placeholder="Enter your full name"
                placeholderTextColor={colors.disabledText}
                autoCapitalize="words"
                autoCorrect={false}
                style={[styles.input, { color: colors.textPrimary }]}
              />
            </View>
          </View>

          <View style={styles.field}>
            <Text style={[styles.label, { color: colors.textSecondary }]}>
              Username
            </Text>
            <View
              style={[
                styles.inputContainer,
                {
                  backgroundColor: colors.surface,
                  borderColor:
                    usernameAvailable === false
                      ? colors.warning
                      : usernameAvailable === true
                        ? colors.online
                        : colors.border,
                },
              ]}
            >
              <TextInput
                value={username}
                onChangeText={(value) => setUsername(normalizeUsername(value))}
                placeholder="Choose a username"
                placeholderTextColor={colors.disabledText}
                autoCapitalize="none"
                autoCorrect={false}
                style={[styles.input, { color: colors.textPrimary }]}
              />
              {isCheckingUsername ? (
                <ActivityIndicator size="small" color={colors.primary} />
              ) : usernameAvailable === true ? (
                <Ionicons
                  name="checkmark-circle"
                  size={22}
                  color={colors.online}
                />
              ) : usernameAvailable === false ? (
                <Ionicons
                  name="close-circle"
                  size={22}
                  color={colors.warning}
                />
              ) : null}
            </View>
            {usernameAvailable === true && (
              <Text style={[styles.helperText, { color: colors.online }]}>
                Username is available
              </Text>
            )}
            {usernameAvailable === false && (
              <Text style={[styles.helperText, { color: colors.warning }]}>
                Username is already in use
              </Text>
            )}
          </View>

          <View style={styles.field}>
            <Text style={[styles.label, { color: colors.textSecondary }]}>
              Bio (optional)
            </Text>
            <View
              style={[
                styles.inputContainer,
                styles.bioContainer,
                { backgroundColor: colors.surface, borderColor: colors.border },
              ]}
            >
              <TextInput
                value={bio}
                onChangeText={setBio}
                placeholder="Tell others a little about yourself..."
                placeholderTextColor={colors.disabledText}
                multiline
                textAlignVertical="top"
                maxLength={160}
                style={[styles.bioInput, { color: colors.textPrimary }]}
              />
            </View>
          </View>

          <View style={styles.field}>
            <Text style={[styles.label, { color: colors.textSecondary }]}>
              Date of birth (optional)
            </Text>
            <Pressable
              onPress={handleDatePress}
              style={[
                styles.selectContainer,
                { backgroundColor: colors.surface, borderColor: colors.border },
              ]}
            >
              <Text
                style={[
                  styles.selectText,
                  {
                    color: dateOfBirth
                      ? colors.textPrimary
                      : colors.textSecondary,
                  },
                ]}
              >
                {dateOfBirth || "Select date"}
              </Text>
              <Ionicons
                name="calendar-outline"
                size={18}
                color={colors.textSecondary}
              />
            </Pressable>
          </View>

          <View style={styles.field}>
            <Text style={[styles.label, { color: colors.textSecondary }]}>
              Country / region
            </Text>
            <Pressable
              onPress={handleCountryPress}
              style={[
                styles.selectContainer,
                { backgroundColor: colors.surface, borderColor: colors.border },
              ]}
            >
              <Text
                style={[
                  styles.selectText,
                  {
                    color: country ? colors.textPrimary : colors.textSecondary,
                  },
                ]}
              >
                {country || "Select country or region"}
              </Text>
              <Ionicons
                name="chevron-down"
                size={17}
                color={colors.textSecondary}
              />
            </Pressable>
          </View>

          <View style={styles.field}>
            <Text style={[styles.label, { color: colors.textSecondary }]}>
              Language
            </Text>
            <Pressable
              onPress={handleLanguagePress}
              style={[
                styles.selectContainer,
                { backgroundColor: colors.surface, borderColor: colors.border },
              ]}
            >
              <Text
                style={[
                  styles.selectText,
                  {
                    color: language ? colors.textPrimary : colors.textSecondary,
                  },
                ]}
              >
                {language || "Select language"}
              </Text>
              <Ionicons
                name="chevron-down"
                size={17}
                color={colors.textSecondary}
              />
            </Pressable>
          </View>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Continue"
            disabled={
              !fullName.trim() ||
              !usernameLooksValid ||
              usernameAvailable === false ||
              isSaving
            }
            onPress={handleContinue}
            style={({ pressed }) => [
              styles.continueButton,
              {
                backgroundColor:
                  fullName.trim() &&
                  usernameLooksValid &&
                  usernameAvailable !== false
                    ? pressed
                      ? colors.primaryPressed
                      : colors.primary
                    : colors.disabledBackground,
                opacity: isSaving ? 0.65 : 1,
              },
            ]}
          >
            {isSaving ? (
              <ActivityIndicator color="#FFFFFF" />
            ) : (
              <Text
                style={[
                  styles.continueText,
                  {
                    color:
                      fullName.trim() &&
                      usernameLooksValid &&
                      usernameAvailable !== false
                        ? "#FFFFFF"
                        : colors.disabledText,
                  },
                ]}
              >
                Continue
              </Text>
            )}
          </Pressable>

          <View style={styles.footer}>
            <Text style={[styles.tagline, { color: colors.textSecondary }]}>
              <Text style={{ color: colors.textPrimary }}>1Go</Text>
              {"  •  "}Real People. Live Conversations. New Connections.
            </Text>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>

      <Modal
        visible={pickerMode !== null}
        transparent
        animationType="slide"
        onRequestClose={() => setPickerMode(null)}
      >
        <Pressable
          style={styles.modalOverlay}
          onPress={() => setPickerMode(null)}
        >
          <Pressable
            style={[styles.modalCard, { backgroundColor: colors.surface }]}
            onPress={(event) => event.stopPropagation()}
          >
            <Text style={[styles.modalTitle, { color: colors.textPrimary }]}>
              {pickerTitle}
            </Text>
            <ScrollView
              style={{ maxHeight: 360 }}
              showsVerticalScrollIndicator={false}
            >
              {pickerItems.map((item) => {
                const selected =
                  (pickerMode === "country" ? country : language) === item;
                return (
                  <Pressable
                    key={item}
                    onPress={() => {
                      if (pickerMode === "country") setCountry(item);
                      else setLanguage(item);
                      setPickerMode(null);
                    }}
                    style={[
                      styles.modalRow,
                      { borderBottomColor: colors.divider },
                    ]}
                  >
                    <Text
                      style={[
                        styles.modalRowText,
                        { color: colors.textPrimary },
                      ]}
                    >
                      {item}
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
            </ScrollView>
          </Pressable>
        </Pressable>
      </Modal>

      {Platform.OS === "ios" && showDatePicker ? (
        <Modal
          visible
          transparent
          animationType="fade"
          onRequestClose={() => setShowDatePicker(false)}
        >
          <View style={styles.modalOverlay}>
            <View
              style={[styles.dateModal, { backgroundColor: colors.surface }]}
            >
              <Text style={[styles.modalTitle, { color: colors.textPrimary }]}>
                Date of birth
              </Text>
              <DateTimePicker
                value={datePickerDate}
                mode="date"
                maximumDate={
                  new Date(
                    new Date().setFullYear(new Date().getFullYear() - 13),
                  )
                }
                display="spinner"
                onChange={(_, date) => {
                  if (date) setDatePickerDate(date);
                }}
              />
              <Pressable
                style={[
                  styles.dateDoneButton,
                  { backgroundColor: colors.primary },
                ]}
                onPress={() => {
                  setDateOfBirth(formatDateInput(datePickerDate));
                  setShowDatePicker(false);
                }}
              >
                <Text style={styles.dateDoneText}>Done</Text>
              </Pressable>
            </View>
          </View>
        </Modal>
      ) : null}

      {Platform.OS === "android" && showDatePicker ? (
        <DateTimePicker
          value={datePickerDate}
          mode="date"
          maximumDate={
            new Date(new Date().setFullYear(new Date().getFullYear() - 13))
          }
          display="default"
          onChange={(_, date) => {
            setShowDatePicker(false);
            if (date) setDateOfBirth(formatDateInput(date));
          }}
        />
      ) : null}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1 },
  keyboardContainer: { flex: 1 },
  scrollView: { flex: 1 },
  scrollContent: { paddingTop: 5 },
  loadingState: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    gap: 10,
  },
  loadingText: { fontSize: 13 },
  topBar: {
    minHeight: 44,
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
  topTitle: {
    flex: 1,
    textAlign: "center",
    fontSize: 17,
    lineHeight: 22,
    fontWeight: "800",
  },
  progressTrack: {
    width: "100%",
    height: 7,
    borderRadius: 5,
    overflow: "hidden",
  },
  progressFill: { width: "50%", height: "100%", borderRadius: 5 },
  progressLabels: {
    marginTop: 8,
    flexDirection: "row",
    justifyContent: "space-between",
  },
  progressText: { fontSize: 11.5, lineHeight: 16, fontWeight: "600" },
  mainHeading: {
    textAlign: "center",
    lineHeight: 33,
    fontWeight: "900",
    letterSpacing: -0.7,
  },
  photoSection: { alignItems: "center" },
  photoButton: {
    width: 126,
    height: 126,
    alignItems: "center",
    justifyContent: "center",
    position: "relative",
  },
  photoCircle: {
    width: 116,
    height: 116,
    borderRadius: 58,
    borderWidth: 1.5,
    overflow: "hidden",
    alignItems: "center",
    justifyContent: "center",
  },
  photoImage: { width: "100%", height: "100%" },
  photoAddButton: {
    position: "absolute",
    right: -2,
    bottom: -1,
    width: 48,
    height: 48,
    borderRadius: 24,
    borderWidth: 3,
    alignItems: "center",
    justifyContent: "center",
  },
  field: { marginTop: 17 },
  label: { marginBottom: 6, fontSize: 12, lineHeight: 17, fontWeight: "600" },
  inputContainer: {
    minHeight: 61,
    borderRadius: 16,
    borderWidth: 1.5,
    paddingHorizontal: 16,
    flexDirection: "row",
    alignItems: "center",
  },
  input: {
    flex: 1,
    paddingVertical: 0,
    fontSize: 15,
    lineHeight: 21,
    fontWeight: "600",
  },
  bioContainer: {
    minHeight: 76,
    paddingVertical: 13,
    alignItems: "flex-start",
  },
  bioInput: {
    width: "100%",
    minHeight: 48,
    padding: 0,
    fontSize: 14,
    lineHeight: 20,
    fontWeight: "500",
  },
  helperText: {
    marginTop: 5,
    fontSize: 11.5,
    lineHeight: 16,
    fontWeight: "600",
  },
  selectContainer: {
    minHeight: 61,
    borderRadius: 16,
    borderWidth: 1.5,
    paddingHorizontal: 16,
    flexDirection: "row",
    alignItems: "center",
  },
  selectText: { flex: 1, fontSize: 15, lineHeight: 21, fontWeight: "600" },
  continueButton: {
    height: 61,
    borderRadius: 31,
    marginTop: 25,
    alignItems: "center",
    justifyContent: "center",
  },
  continueText: { fontSize: 16, fontWeight: "800" },
  footer: { alignItems: "center", marginTop: 21 },
  tagline: {
    textAlign: "center",
    fontSize: 10,
    lineHeight: 15,
    fontWeight: "500",
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.45)",
    justifyContent: "flex-end",
  },
  modalCard: {
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    paddingHorizontal: 18,
    paddingTop: 18,
    paddingBottom: Platform.OS === "ios" ? 28 : 18,
  },
  modalTitle: { fontSize: 17, fontWeight: "800", marginBottom: 12 },
  modalRow: {
    minHeight: 52,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  modalRowText: { fontSize: 14.5, fontWeight: "600" },
  dateModal: {
    marginHorizontal: 22,
    borderRadius: 20,
    padding: 18,
    alignItems: "stretch",
  },
  dateDoneButton: {
    height: 46,
    borderRadius: 23,
    alignItems: "center",
    justifyContent: "center",
    marginTop: 10,
  },
  dateDoneText: { color: "#FFFFFF", fontSize: 15, fontWeight: "800" },
});

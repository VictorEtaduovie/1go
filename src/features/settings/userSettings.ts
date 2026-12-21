import { supabase } from "@/lib/supabase";
import type { ThemeName, ColorMode } from "@/theme/colors";

// Cast only the new settings table until the generated Supabase Database
// type is regenerated after migrations 20261112_0001 and 0002 are applied.
const settingsDb = supabase as any;

export type VisibilityMode = "everyone" | "followers" | "only_me";
export type MessagePrivacyMode = "everyone" | "followers" | "following";
export type ThemeMode = ColorMode;
export type CommonRoomsVisibility = "everyone" | "followers" | "nobody";
export type ChatDoodleMode = "neutral" | "theme";

export type UserSettings = {
  user_id: string;
  private_account: boolean;
  display_name_visibility: VisibilityMode;
  bio_visibility: VisibilityMode;
  profile_photo_visibility: VisibilityMode;
  phone_visibility: VisibilityMode;
  location_visibility: VisibilityMode;
  interests_visibility: VisibilityMode;
  common_rooms_visibility: CommonRoomsVisibility;
  chat_background_color: string;
  chat_doodle_mode: ChatDoodleMode;
  message_privacy: MessagePrivacyMode;
  // Seconds: 0 = Off, 86,400 = 24 hours, 604,800 = 7 days, 2,592,000 = 30 days.
  // This is each account's private-message default; a shared per-chat override takes precedence.
  disappearing_messages_duration_seconds: number;
  message_notifications: boolean;
  room_notifications: boolean;
  follow_notifications: boolean;
  mention_notifications: boolean;
  theme_name: ThemeName;
  theme_mode: ThemeMode;
  created_at?: string;
  updated_at?: string;
};

export type UserSettingsPatch = Partial<
  Omit<UserSettings, "user_id" | "created_at" | "updated_at">
>;

export const DEFAULT_USER_SETTINGS: Omit<UserSettings, "user_id"> = {
  private_account: false,
  display_name_visibility: "everyone",
  bio_visibility: "everyone",
  profile_photo_visibility: "everyone",
  phone_visibility: "only_me",
  location_visibility: "everyone",
  interests_visibility: "everyone",
  common_rooms_visibility: "everyone",
  chat_background_color: "auto",
  chat_doodle_mode: "neutral",
  message_privacy: "everyone",
  disappearing_messages_duration_seconds: 0,
  message_notifications: true,
  room_notifications: true,
  follow_notifications: true,
  mention_notifications: true,
  theme_name: "electricAzure",
  theme_mode: "light",
};

export async function getOrCreateUserSettings(
  userId: string,
): Promise<UserSettings> {
  const { data, error } = await settingsDb
    .from("user_settings")
    .select("*")
    .eq("user_id", userId)
    .maybeSingle();

  if (error) throw error;
  if (data) {
    return {
      ...DEFAULT_USER_SETTINGS,
      ...(data as Partial<UserSettings>),
      user_id: userId,
    };
  }

  const { data: created, error: createError } = await settingsDb
    .from("user_settings")
    .upsert(
      { user_id: userId, ...DEFAULT_USER_SETTINGS },
      { onConflict: "user_id" },
    )
    .select("*")
    .single();

  if (createError) throw createError;
  return {
    ...DEFAULT_USER_SETTINGS,
    ...(created as Partial<UserSettings>),
    user_id: userId,
  };
}

export async function updateUserSettings(
  userId: string,
  patch: UserSettingsPatch,
): Promise<UserSettings> {
  const { data, error } = await settingsDb
    .from("user_settings")
    .upsert({ user_id: userId, ...patch }, { onConflict: "user_id" })
    .select("*")
    .single();

  if (error) throw error;
  return {
    ...DEFAULT_USER_SETTINGS,
    ...(data as Partial<UserSettings>),
    user_id: userId,
  };
}

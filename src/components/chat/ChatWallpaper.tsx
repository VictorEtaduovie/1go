import React from "react";
import { Image, StyleSheet, View } from "react-native";
import type { ColorMode, ThemeColors } from "@/theme/colors";

type WallpaperColors = Pick<ThemeColors, "background" | "primary" | "accent">;

type ChatWallpaperProps = {
  /** The active palette returned by 1Go's existing theme provider. */
  colors: WallpaperColors;
  /** The active appearance mode returned by the same theme provider. */
  mode: ColorMode;
  doodleMode?: "neutral" | "theme";
  backgroundColor?: string;
};

/**
 * 1Go's illustrated chat wallpaper.
 *
 * The artwork is split into two transparent image masks. React Native tints
 * those masks with the active palette, so the same artwork follows all five
 * 1Go themes without shipping five duplicated wallpaper sets.
 *
 * Mount this as the first child of the message-area container. Keep the
 * message list and composer above it and their backgrounds transparent wherever
 * the wallpaper should remain visible.
 */
export default function ChatWallpaper({
  colors,
  mode,
  doodleMode = "neutral",
  backgroundColor,
}: ChatWallpaperProps) {
  const isDark = mode === "dark";
  // Neutral mode is the default: restrained grey on light backgrounds and
  // white line art on dark backgrounds. Theme mode follows the active palette.
  const primaryTint =
    doodleMode === "theme" ? colors.primary : isDark ? "#FFFFFF" : "#667085";
  const accentTint =
    doodleMode === "theme" ? colors.accent : isDark ? "#D0D5DD" : "#98A2B3";
  const primaryOpacity = isDark ? 0.22 : 0.24;
  const accentOpacity = isDark ? 0.18 : 0.2;

  return (
    <View
      pointerEvents="none"
      accessible={false}
      style={[
        StyleSheet.absoluteFill,
        {
          width: "100%",
          height: "100%",
          backgroundColor: backgroundColor || colors.background,
          zIndex: 0,
        },
      ]}
    >
      <Image
        source={require("../../assets/chat-wallpapers/doodle-primary-mask.png")}
        resizeMode="repeat"
        accessible={false}
        style={[
          StyleSheet.absoluteFill,
          {
            width: "100%",
            height: "100%",
            tintColor: primaryTint,
            opacity: primaryOpacity,
          },
        ]}
      />

      <Image
        source={require("../../assets/chat-wallpapers/doodle-accent-mask.png")}
        resizeMode="repeat"
        accessible={false}
        style={[
          StyleSheet.absoluteFill,
          {
            width: "100%",
            height: "100%",
            tintColor: accentTint,
            opacity: accentOpacity,
          },
        ]}
      />
    </View>
  );
}

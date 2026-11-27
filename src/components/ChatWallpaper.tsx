import React from 'react';
import { Image, StyleSheet, View } from 'react-native';
import type { ColorMode, ThemeColors } from '@/theme/colors';

type WallpaperColors = Pick<ThemeColors, 'background' | 'primary' | 'accent'>;

type ChatWallpaperProps = {
  /** The active palette returned by 1Go's existing theme provider. */
  colors: WallpaperColors;
  /** The active appearance mode returned by the same theme provider. */
  mode: ColorMode;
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
}: ChatWallpaperProps) {
  const isDark = mode === 'dark';

  // The light treatment is slightly stronger so the line art remains visible
  // on pale surfaces. Dark mode is subdued to preserve message readability.
  const primaryOpacity = isDark ? 0.225 : 0.235;
  const accentOpacity = isDark ? 0.265 : 0.275;

  return (
    <View
      pointerEvents="none"
      accessible={false}
      style={[StyleSheet.absoluteFillObject, { backgroundColor: colors.background }]}
    >
      <Image
        source={require('../../assets/chat-wallpapers/doodle-primary-mask.png')}
        resizeMode="cover"
        accessible={false}
        style={[
          StyleSheet.absoluteFillObject,
          { tintColor: colors.primary, opacity: primaryOpacity },
        ]}
      />

      <Image
        source={require('../../assets/chat-wallpapers/doodle-accent-mask.png')}
        resizeMode="cover"
        accessible={false}
        style={[
          StyleSheet.absoluteFillObject,
          { tintColor: colors.accent, opacity: accentOpacity },
        ]}
      />
    </View>
  );
}

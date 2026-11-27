import React, { useState } from "react";
import { Image, StyleSheet, View, type LayoutChangeEvent } from "react-native";
import type { ColorMode, ThemeColors } from "@/theme/colors";

type WallpaperColors = Pick<ThemeColors, "background" | "primary" | "accent">;

type ChatWallpaperProps = {
  /** The active palette returned by 1Go's existing theme provider. */
  colors: WallpaperColors;
  /** The active appearance mode returned by the same theme provider. */
  mode: ColorMode;
};

// Keep the existing 300 x 600 dp tile size. Only the coverage strategy changes:
// explicit neighbouring tiles guarantee that Android fills the far-right edge.
const TILE_WIDTH = 300;
const TILE_HEIGHT = 600;

/**
 * 1Go's illustrated chat wallpaper.
 *
 * The original zoom-corrected artwork and tint values are unchanged. Instead
 * of relying on Android's Image resizeMode="repeat" (which can leave an
 * uncovered strip on some layouts), this component places enough fixed-size
 * copies to cover the measured message area in both directions.
 */
export default function ChatWallpaper({ colors, mode }: ChatWallpaperProps) {
  const isDark = mode === "dark";
  const [area, setArea] = useState({ width: 0, height: 0 });

  const handleLayout = (event: LayoutChangeEvent) => {
    const { width, height } = event.nativeEvent.layout;
    setArea((previous) =>
      previous.width === width && previous.height === height
        ? previous
        : { width, height },
    );
  };

  const primaryOpacity = isDark ? 0.225 : 0.235;
  const accentOpacity = isDark ? 0.265 : 0.275;

  // Add one extra tile beyond each measured edge to prevent rounding gaps.
  const columns = area.width > 0 ? Math.ceil(area.width / TILE_WIDTH) + 1 : 0;
  const rows = area.height > 0 ? Math.ceil(area.height / TILE_HEIGHT) + 1 : 0;
  const tiles = Array.from({ length: columns * rows }, (_, index) => ({
    key: index,
    left: (index % columns) * TILE_WIDTH,
    top: Math.floor(index / columns) * TILE_HEIGHT,
  }));

  return (
    <View
      pointerEvents="none"
      accessible={false}
      onLayout={handleLayout}
      style={[
        StyleSheet.absoluteFill,
        styles.container,
        { backgroundColor: colors.background },
      ]}
    >
      {tiles.map((tile) => (
        <React.Fragment key={tile.key}>
          <Image
            source={require("../../assets/chat-wallpapers/doodle-primary-mask.png")}
            resizeMode="stretch"
            accessible={false}
            fadeDuration={0}
            style={[
              styles.tile,
              {
                left: tile.left,
                top: tile.top,
                tintColor: colors.primary,
                opacity: primaryOpacity,
              },
            ]}
          />
          <Image
            source={require("../../assets/chat-wallpapers/doodle-accent-mask.png")}
            resizeMode="stretch"
            accessible={false}
            fadeDuration={0}
            style={[
              styles.tile,
              {
                left: tile.left,
                top: tile.top,
                tintColor: colors.accent,
                opacity: accentOpacity,
              },
            ]}
          />
        </React.Fragment>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    overflow: "hidden",
  },
  tile: {
    position: "absolute",
    width: TILE_WIDTH,
    height: TILE_HEIGHT,
  },
});

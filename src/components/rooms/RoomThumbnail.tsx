import React from "react";
import { Image, StyleSheet, View } from "react-native";

import type { ThemeColors } from "@/theme/colors";

type RoomThumbnailProps = {
  imageUrl?: string | null;
  colors: ThemeColors;
  size?: number;
  borderRadius?: number;
  showLiveDot?: boolean;
};

export default function RoomThumbnail({
  imageUrl,
  colors,
  size = 59,
  borderRadius = 11,
  showLiveDot = false,
}: RoomThumbnailProps) {
  return (
    <View
      style={[
        styles.container,
        {
          width: size,
          height: size,
          borderRadius,
          backgroundColor: colors.disabledBackground,
          borderColor: colors.border,
        },
      ]}
    >
      {imageUrl ? (
        <Image
          source={{
            uri: imageUrl,
          }}
          style={{
            width: size,
            height: size,
            borderRadius,
          }}
          resizeMode="cover"
        />
      ) : null}

      {showLiveDot && (
        <View
          style={[
            styles.liveDot,
            {
              backgroundColor: colors.online,
              borderColor: colors.surface,
            },
          ]}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    overflow: "hidden",
    borderWidth: 1,
    position: "relative",
  },

  liveDot: {
    position: "absolute",
    right: -1,
    bottom: -1,
    width: 10,
    height: 10,
    borderRadius: 5,
    borderWidth: 2,
  },
});

import React from "react";
import { StyleSheet, View } from "react-native";
import { Slot } from "expo-router";

import AppBottomNav, {
  BottomNavProvider,
} from "@/components/navigation/AppBottomNav";

export default function TabsLayout() {
  return (
    <BottomNavProvider>
      <View style={styles.container}>
        <View style={styles.content}>
          <Slot />
        </View>

        <AppBottomNav />
      </View>
    </BottomNavProvider>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },

  content: {
    flex: 1,
  },
});

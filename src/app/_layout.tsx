import React from "react";
import { Slot } from "expo-router";

import { AuthProvider } from "@/features/auth/AuthProvider";
import OfflineRuntime from "@/features/offline/OfflineRuntime";

export default function RootLayout() {
  return (
    <AuthProvider>
      <OfflineRuntime />
      <Slot />
    </AuthProvider>
  );
}

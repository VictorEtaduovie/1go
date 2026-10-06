import { Redirect } from "expo-router";

import { useAuth } from "@/features/auth/AuthProvider";

export default function Index() {
  const { isReady, status, session } = useAuth();

  if (!isReady) {
    return null;
  }

  /*
   * ============================================================
   * SIGNED OUT
   * ============================================================
   */

  if (status === "signed_out") {
    return <Redirect href="/welcome" />;
  }

  /*
   * ============================================================
   * ONBOARDING
   * ============================================================
   *
   * Resume the user at the exact onboarding step stored
   * in the Supabase profiles table.
   */

  if (status === "onboarding") {
    switch (session?.onboardingStep) {
      case "identity":
        return <Redirect href="/onboarding/create-identity" />;

      case "interests":
        return <Redirect href="/onboarding/interests" />;

      case "people":
        return <Redirect href="/onboarding/people-organizations" />;

      case "rooms":
        return <Redirect href="/onboarding/rooms-happening-now" />;

      case "complete":
        return <Redirect href="/(app)/(tabs)/messages" />;

      default:
        return <Redirect href="/onboarding/create-identity" />;
    }
  }

  /*
   * ============================================================
   * COMPLETED AUTHENTICATED USER
   * ============================================================
   */

  return <Redirect href="/(app)/(tabs)/messages" />;
}

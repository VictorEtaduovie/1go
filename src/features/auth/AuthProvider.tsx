import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type PropsWithChildren,
} from "react";
import { Appearance } from "react-native";
import type { Session } from "@supabase/supabase-js";

import { supabase } from "@/lib/supabase";
import { getOfflineNetworkState } from "@/lib/offline/network";
import {
  forgetActiveAccount,
  getCachedAuthBootstrap,
  saveCachedAuthBootstrap,
} from "@/lib/offline/account-storage";
import {
  getThemeColors,
  setActiveThemeName,
  type ColorMode,
  type ThemeColors,
  type ThemeName,
} from "@/theme/colors";

export type OnboardingStep =
  "identity" | "interests" | "people" | "rooms" | "complete";
export type AuthStatus = "signed_out" | "onboarding" | "authenticated";

export interface AuthSession {
  accessToken: string;
  userId: string;
  email: string | null;
  onboardingStep: OnboardingStep;
  onboardingComplete: boolean;
  isAnonymous: boolean;
  themeName: ThemeName;
  themeMode: ColorMode;
}

type ThemePreferenceUpdate = { themeName: ThemeName; themeMode: ColorMode };

interface AuthContextValue {
  status: AuthStatus;
  isReady: boolean;
  isAuthenticated: boolean;
  hasSession: boolean;
  session: AuthSession | null;
  themeName: ThemeName;
  themeMode: ColorMode;
  colors: ThemeColors;
  setThemePreferences: (preferences: ThemePreferenceUpdate) => Promise<void>;
  startDevelopmentSession: (email?: string) => Promise<AuthSession>;
  refreshSession: () => Promise<void>;
  setOnboardingStep: (step: OnboardingStep) => Promise<void>;
  completeOnboarding: () => Promise<void>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

const DEFAULT_THEME_NAME: ThemeName = "electricAzure";
const DEFAULT_THEME_MODE: ColorMode = "light";

function normalizeOnboardingStep(value: unknown): OnboardingStep {
  if (value === "complete") return "complete";
  if (value === "rooms") return "rooms";
  if (value === "people") return "people";
  if (value === "interests") return "interests";
  return "identity";
}

function normalizeThemeName(value: unknown): ThemeName {
  if (
    value === "electricAzure" ||
    value === "deepTeal" ||
    value === "royalViolet" ||
    value === "coralEnergy" ||
    value === "emeraldCurrent"
  )
    return value;
  return DEFAULT_THEME_NAME;
}

function normalizeThemeMode(value: unknown): ColorMode {
  return value === "dark" ? "dark" : "light";
}

function isNetworkUnavailable(error: unknown): boolean {
  const value = error as { name?: string; message?: string; cause?: unknown } | null;
  const description = `${value?.name ?? ""} ${value?.message ?? ""} ${String(value?.cause ?? "")}`;
  return /network request failed|failed to fetch|fetch failed|networkerror|offline|internet connection|timed?\s*out|connection refused|unable to resolve host|network is unreachable|econnreset|econnrefused|eai_again|authretryablefetcherror/i.test(description);
}

function createAppSession(
  supabaseSession: Session,
  onboardingStep: OnboardingStep,
  themeName: ThemeName,
  themeMode: ColorMode,
): AuthSession {
  return {
    accessToken: supabaseSession.access_token,
    userId: supabaseSession.user.id,
    email: supabaseSession.user.email ?? null,
    onboardingStep,
    onboardingComplete: onboardingStep === "complete",
    isAnonymous: supabaseSession.user.is_anonymous === true,
    themeName,
    themeMode,
  };
}

export function AuthProvider({ children }: PropsWithChildren) {
  const [isReady, setIsReady] = useState(false);
  const [session, setSessionState] = useState<AuthSession | null>(null);

  const applyTheme = useCallback(
    (themeName: ThemeName, themeMode: ColorMode) => {
      setActiveThemeName(themeName);
      Appearance.setColorScheme(themeMode);
    },
    [],
  );

  const loadApplicationSession = useCallback(
    async (supabaseSession: Session): Promise<AuthSession> => {
      const userId = supabaseSession.user.id;
      const cachedBootstrap = await getCachedAuthBootstrap(userId);

      // A restored Supabase session plus a previously saved bootstrap is enough
      // to enter the app shell while offline. Do not block cold launch on a
      // profile/settings fetch that cannot succeed without connectivity.
      const networkState = await getOfflineNetworkState();
      if (!networkState.isOnline && cachedBootstrap) {
        const cachedThemeName = normalizeThemeName(cachedBootstrap.themeName);
        const cachedThemeMode = normalizeThemeMode(cachedBootstrap.themeMode);
        applyTheme(cachedThemeName, cachedThemeMode);
        return createAppSession(
          supabaseSession,
          normalizeOnboardingStep(cachedBootstrap.onboardingStep),
          cachedThemeName,
          cachedThemeMode,
        );
      }

      const { data: profile, error: profileError } = await supabase
        .from("profiles")
        .select("onboarding_step")
        .eq("id", userId)
        .maybeSingle();

      if (profileError) {
        if (cachedBootstrap && isNetworkUnavailable(profileError)) {
          const cachedThemeName = normalizeThemeName(cachedBootstrap.themeName);
          const cachedThemeMode = normalizeThemeMode(cachedBootstrap.themeMode);
          applyTheme(cachedThemeName, cachedThemeMode);
          return createAppSession(
            supabaseSession,
            normalizeOnboardingStep(cachedBootstrap.onboardingStep),
            cachedThemeName,
            cachedThemeMode,
          );
        }
        console.error("[1Go Auth] Failed to load profile:", profileError);
        throw profileError;
      }

      let themeName: ThemeName = DEFAULT_THEME_NAME;
      let themeMode: ColorMode = DEFAULT_THEME_MODE;

      // Backward-compatible fallback: theme_mode existed in the first settings
      // migration; theme_name is added by the follow-up colour-theme migration.
      const { data: savedTheme, error: themeError } = await (supabase as any)
        .from("user_settings")
        .select("theme_name, theme_mode")
        .eq("user_id", userId)
        .maybeSingle();

      if (!themeError && savedTheme) {
        themeName = normalizeThemeName(savedTheme.theme_name);
        themeMode = normalizeThemeMode(savedTheme.theme_mode);
      } else if (themeError && isNetworkUnavailable(themeError) && cachedBootstrap) {
        themeName = normalizeThemeName(cachedBootstrap.themeName);
        themeMode = normalizeThemeMode(cachedBootstrap.themeMode);
      } else if (themeError) {
        const { data: legacyTheme, error: legacyError } = await (
          supabase as any
        )
          .from("user_settings")
          .select("theme_mode")
          .eq("user_id", userId)
          .maybeSingle();
        if (!legacyError && legacyTheme) {
          themeMode = normalizeThemeMode(legacyTheme.theme_mode);
        } else if (legacyError && isNetworkUnavailable(legacyError) && cachedBootstrap) {
          themeName = normalizeThemeName(cachedBootstrap.themeName);
          themeMode = normalizeThemeMode(cachedBootstrap.themeMode);
        } else if (themeError.code !== "42P01") {
          console.warn(
            "[1Go Auth] Saved theme unavailable; using default:",
            themeError.message,
          );
        }
      } else if (cachedBootstrap) {
        // Missing settings row: retain a previously selected local appearance.
        themeName = normalizeThemeName(cachedBootstrap.themeName);
        themeMode = normalizeThemeMode(cachedBootstrap.themeMode);
      }

      const onboardingStep = normalizeOnboardingStep(profile?.onboarding_step);
      applyTheme(themeName, themeMode);
      try {
        await saveCachedAuthBootstrap(userId, {
          onboardingStep,
          themeName,
          themeMode,
        });
      } catch (cacheError) {
        console.warn("[1Go Auth] Could not save offline account bootstrap:", cacheError);
      }
      return createAppSession(
        supabaseSession,
        onboardingStep,
        themeName,
        themeMode,
      );
    },
    [applyTheme],
  );

  const refreshSession = useCallback(async () => {
    try {
      const {
        data: { session: supabaseSession },
        error,
      } = await supabase.auth.getSession();
      if (error) throw error;
      if (!supabaseSession) {
        setSessionState(null);
        applyTheme(DEFAULT_THEME_NAME, DEFAULT_THEME_MODE);
        return;
      }
      const applicationSession = await loadApplicationSession(supabaseSession);
      setSessionState(applicationSession);
    } catch (error) {
      console.error("[1Go Auth] Failed to refresh session:", error);
      throw error;
    }
  }, [applyTheme, loadApplicationSession]);

  useEffect(() => {
    let mounted = true;

    const restoreSession = async () => {
      try {
        const {
          data: { session: supabaseSession },
          error,
        } = await supabase.auth.getSession();
        if (error) throw error;
        if (!mounted) return;

        if (!supabaseSession) {
          setSessionState(null);
          applyTheme(DEFAULT_THEME_NAME, DEFAULT_THEME_MODE);
          setIsReady(true);
          return;
        }

        const applicationSession =
          await loadApplicationSession(supabaseSession);
        if (!mounted) return;
        setSessionState(applicationSession);
      } catch (error) {
        console.error("[1Go Auth] Failed to restore session:", error);
        if (mounted) {
          setSessionState(null);
          applyTheme(DEFAULT_THEME_NAME, DEFAULT_THEME_MODE);
        }
      } finally {
        if (mounted) setIsReady(true);
      }
    };

    void restoreSession();

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, supabaseSession) => {
      if (!mounted) return;
      // Keep Supabase reads outside the auth listener callback.
      setTimeout(() => {
        if (!mounted) return;
        if (!supabaseSession) {
          setSessionState(null);
          applyTheme(DEFAULT_THEME_NAME, DEFAULT_THEME_MODE);
          return;
        }
        void loadApplicationSession(supabaseSession)
          .then((applicationSession) => {
            if (mounted) setSessionState(applicationSession);
          })
          .catch((error) => {
            console.error("[1Go Auth] Failed to hydrate auth state:", error);
            if (mounted) setSessionState(null);
          });
      }, 0);
    });

    return () => {
      mounted = false;
      subscription.unsubscribe();
    };
  }, [applyTheme, loadApplicationSession]);

  const startDevelopmentSession = useCallback(
    async (pendingEmail?: string): Promise<AuthSession> => {
      const {
        data: { session: existingSession },
        error: existingSessionError,
      } = await supabase.auth.getSession();
      if (existingSessionError) throw existingSessionError;

      if (existingSession) {
        const applicationSession =
          await loadApplicationSession(existingSession);
        setSessionState(applicationSession);
        return applicationSession;
      }

      const { data, error } = await supabase.auth.signInAnonymously({
        options: { data: { auth_mode: "development" } },
      });
      if (error) throw error;
      if (!data.session)
        throw new Error("Supabase did not return a development session.");

      const applicationSession = await loadApplicationSession(data.session);
      setSessionState(applicationSession);
      // The development welcome-screen email remains unverified and is not saved.
      void pendingEmail;
      return applicationSession;
    },
    [loadApplicationSession],
  );

  const setThemePreferences = useCallback(
    async ({ themeName, themeMode }: ThemePreferenceUpdate) => {
      if (!session?.userId)
        throw new Error("Sign in before changing appearance settings.");

      const safeThemeName = normalizeThemeName(themeName);
      const safeThemeMode = normalizeThemeMode(themeMode);
      const { error } = await (supabase as any).from("user_settings").upsert(
        {
          user_id: session.userId,
          theme_name: safeThemeName,
          theme_mode: safeThemeMode,
        },
        { onConflict: "user_id" },
      );

      if (error) throw error;
      applyTheme(safeThemeName, safeThemeMode);
      try {
        await saveCachedAuthBootstrap(session.userId, {
          onboardingStep: session.onboardingStep,
          themeName: safeThemeName,
          themeMode: safeThemeMode,
        });
      } catch (cacheError) {
        console.warn("[1Go Auth] Could not update offline account bootstrap:", cacheError);
      }
      setSessionState((current) =>
        current
          ? { ...current, themeName: safeThemeName, themeMode: safeThemeMode }
          : current,
      );
    },
    [applyTheme, session?.userId],
  );

  const setOnboardingStep = useCallback(
    async (step: OnboardingStep) => {
      const {
        data: { session: supabaseSession },
        error: sessionError,
      } = await supabase.auth.getSession();
      if (sessionError) throw sessionError;
      if (!supabaseSession)
        throw new Error("Cannot update onboarding without an active session.");

      const updatePayload =
        step === "complete"
          ? {
              onboarding_step: step,
              onboarding_completed_at: new Date().toISOString(),
            }
          : { onboarding_step: step, onboarding_completed_at: null };

      const { error } = await supabase
        .from("profiles")
        .update(updatePayload)
        .eq("id", supabaseSession.user.id);
      if (error) throw error;

      const updatedSession = await loadApplicationSession(supabaseSession);
      setSessionState(updatedSession);
    },
    [loadApplicationSession],
  );

  const completeOnboarding = useCallback(async () => {
    await setOnboardingStep("complete");
  }, [setOnboardingStep]);

  const signOut = useCallback(async () => {
    // Log out this device only. Other active sessions are not revoked.
    const { error } = await supabase.auth.signOut({ scope: "local" });
    if (error) throw error;
    setSessionState(null);
    await forgetActiveAccount();
    applyTheme(DEFAULT_THEME_NAME, DEFAULT_THEME_MODE);
  }, [applyTheme]);

  const status: AuthStatus = !session
    ? "signed_out"
    : session.onboardingComplete
      ? "authenticated"
      : "onboarding";
  const themeName = session?.themeName ?? DEFAULT_THEME_NAME;
  const themeMode = session?.themeMode ?? DEFAULT_THEME_MODE;
  const colors = getThemeColors(themeName, themeMode);
  const hasSession = session !== null;

  const value = useMemo<AuthContextValue>(
    () => ({
      status,
      isReady,
      isAuthenticated: status === "authenticated",
      hasSession,
      session,
      themeName,
      themeMode,
      colors,
      setThemePreferences,
      startDevelopmentSession,
      refreshSession,
      setOnboardingStep,
      completeOnboarding,
      signOut,
    }),
    [
      status,
      isReady,
      hasSession,
      session,
      themeName,
      themeMode,
      colors,
      setThemePreferences,
      startDevelopmentSession,
      refreshSession,
      setOnboardingStep,
      completeOnboarding,
      signOut,
    ],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) throw new Error("useAuth must be used inside AuthProvider.");
  return context;
}

/** Use this hook in screens to make palette and mode changes reactive. */
export function useAppTheme() {
  const { themeName, themeMode, colors, setThemePreferences } = useAuth();
  return { themeName, themeMode, colors, setThemePreferences };
}

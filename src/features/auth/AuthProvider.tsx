import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type PropsWithChildren,
} from "react";

import type { Session } from "@supabase/supabase-js";

import { supabase } from "@/lib/supabase";

/*
 * ============================================================
 * 1GO AUTHENTICATION / ONBOARDING
 * ============================================================
 *
 * REAL DATA ARCHITECTURE
 *
 * Supabase Auth
 *      ↓
 * authenticated user.id
 *      ↓
 * public.profiles.id
 *      ↓
 * profiles.onboarding_step
 *
 * ONBOARDING FLOW
 *
 *   "identity"
 *        ↓
 *   "interests"
 *        ↓
 *   "people"
 *        ↓
 *   "rooms"
 *        ↓
 *   "complete"
 *
 *
 * CURRENT DEVELOPMENT AUTHENTICATION
 *
 * We are temporarily using:
 *
 *   Email entered
 *        ↓
 *   123456
 *        ↓
 *   supabase.auth.signInAnonymously()
 *
 * This creates a REAL Supabase authenticated session.
 *
 * Later:
 *
 *   Email OTP
 *        ↓
 *   link/convert the existing identity
 *
 * OR
 *
 *   Google
 *        ↓
 *   link Google identity
 *
 * The user's application records remain attached to
 * the same Supabase user ID.
 *
 * IMPORTANT:
 *
 * Anonymous authentication is currently a development
 * authentication mechanism. Before production launch,
 * the real Email OTP / Google identity flow must replace
 * the temporary development sign-in.
 * ============================================================
 */

export type OnboardingStep =
  | "identity"
  | "interests"
  | "people"
  | "rooms"
  | "complete";

export type AuthStatus = "signed_out" | "onboarding" | "authenticated";

export interface AuthSession {
  accessToken: string;
  userId: string;
  email: string | null;
  onboardingStep: OnboardingStep;
  onboardingComplete: boolean;
  isAnonymous: boolean;
}

interface AuthContextValue {
  status: AuthStatus;

  /**
   * True once the initial Supabase session
   * has been restored.
   */
  isReady: boolean;

  /**
   * True only when authentication exists AND
   * onboarding has been completed.
   */
  isAuthenticated: boolean;

  /**
   * Whether a Supabase session currently exists,
   * including an onboarding/anonymous session.
   */
  hasSession: boolean;

  session: AuthSession | null;

  /**
   * Temporary development authentication.
   *
   * Creates a real Supabase anonymous session when
   * one does not already exist.
   */
  startDevelopmentSession: (email?: string) => Promise<AuthSession>;

  /**
   * Refreshes the current authentication/profile state.
   */
  refreshSession: () => Promise<void>;

  /**
   * Changes the onboarding step in the real profiles table.
   */
  setOnboardingStep: (step: OnboardingStep) => Promise<void>;

  /**
   * Marks onboarding as complete.
   */
  completeOnboarding: () => Promise<void>;

  /**
   * Signs out of Supabase and clears the current state.
   */
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

/*
 * ============================================================
 * NORMALIZE ONBOARDING STEP
 * ============================================================
 *
 * The database is the source of truth.
 *
 * If an unexpected value is ever returned, we safely
 * fall back to the first onboarding step.
 */

function normalizeOnboardingStep(value: unknown): OnboardingStep {
  if (value === "complete") {
    return "complete";
  }

  if (value === "rooms") {
    return "rooms";
  }

  if (value === "people") {
    return "people";
  }

  if (value === "interests") {
    return "interests";
  }

  return "identity";
}

/*
 * ============================================================
 * BUILD APPLICATION SESSION
 * ============================================================
 */

function createAppSession(
  supabaseSession: Session,
  onboardingStep: OnboardingStep,
): AuthSession {
  return {
    accessToken: supabaseSession.access_token,

    userId: supabaseSession.user.id,

    email: supabaseSession.user.email ?? null,

    onboardingStep,

    onboardingComplete: onboardingStep === "complete",

    isAnonymous: supabaseSession.user.is_anonymous === true,
  };
}

/*
 * ============================================================
 * PROVIDER
 * ============================================================
 */

export function AuthProvider({ children }: PropsWithChildren) {
  const [isReady, setIsReady] = useState(false);

  const [session, setSessionState] = useState<AuthSession | null>(null);

  /*
   * ==========================================================
   * LOAD APPLICATION SESSION
   * ==========================================================
   *
   * Reads onboarding state directly from:
   *
   * public.profiles.onboarding_step
   */

  const loadApplicationSession = useCallback(
    async (supabaseSession: Session): Promise<AuthSession> => {
      const { data: profile, error } = await supabase
        .from("profiles")
        .select("onboarding_step")
        .eq("id", supabaseSession.user.id)
        .maybeSingle();

      if (error) {
        console.error("[1Go Auth] Failed to load profile:", error);

        throw error;
      }

      /*
       * The database trigger should create a profile
       * automatically whenever an auth user is created.
       *
       * If no profile exists yet, safely begin from
       * the first onboarding step.
       */
      const onboardingStep = normalizeOnboardingStep(profile?.onboarding_step);

      return createAppSession(supabaseSession, onboardingStep);
    },
    [],
  );

  /*
   * ==========================================================
   * REFRESH CURRENT SESSION
   * ==========================================================
   */

  const refreshSession = useCallback(async () => {
    try {
      const {
        data: { session: supabaseSession },
        error,
      } = await supabase.auth.getSession();

      if (error) {
        throw error;
      }

      if (!supabaseSession) {
        setSessionState(null);
        return;
      }

      const applicationSession = await loadApplicationSession(supabaseSession);

      setSessionState(applicationSession);
    } catch (error) {
      console.error("[1Go Auth] Failed to refresh session:", error);

      /*
       * Do not invent an authenticated state if
       * the current session cannot be hydrated.
       */
      setSessionState(null);
    }
  }, [loadApplicationSession]);

  /*
   * ==========================================================
   * INITIAL SESSION RESTORATION
   * ==========================================================
   */

  useEffect(() => {
    let mounted = true;

    const restoreSession = async () => {
      try {
        const {
          data: { session: supabaseSession },
          error,
        } = await supabase.auth.getSession();

        if (error) {
          throw error;
        }

        if (!mounted) {
          return;
        }

        if (!supabaseSession) {
          setSessionState(null);
          setIsReady(true);
          return;
        }

        const applicationSession =
          await loadApplicationSession(supabaseSession);

        if (!mounted) {
          return;
        }

        setSessionState(applicationSession);
      } catch (error) {
        console.error("[1Go Auth] Failed to restore session:", error);

        if (mounted) {
          setSessionState(null);
        }
      } finally {
        if (mounted) {
          setIsReady(true);
        }
      }
    };

    void restoreSession();

    /*
     * ========================================================
     * SUPABASE AUTH LISTENER
     * ========================================================
     */

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, supabaseSession) => {
      if (!mounted) {
        return;
      }

      /*
       * Defer profile access outside the
       * auth callback.
       */
      setTimeout(() => {
        if (!mounted) {
          return;
        }

        if (!supabaseSession) {
          setSessionState(null);
          return;
        }

        void loadApplicationSession(supabaseSession)
          .then((applicationSession) => {
            if (!mounted) {
              return;
            }

            setSessionState(applicationSession);
          })
          .catch((error) => {
            console.error("[1Go Auth] Failed to hydrate auth state:", error);

            if (mounted) {
              setSessionState(null);
            }
          });
      }, 0);
    });

    return () => {
      mounted = false;
      subscription.unsubscribe();
    };
  }, [loadApplicationSession]);

  /*
   * ============================================================
   * TEMPORARY DEVELOPMENT AUTHENTICATION
   * ============================================================
   *
   * Creates a REAL Supabase anonymous authenticated user.
   *
   * There is no fake:
   *
   *   dev-access-token
   *   dev-user-id
   *
   * anymore.
   */

  const startDevelopmentSession = useCallback(
    async (pendingEmail?: string): Promise<AuthSession> => {
      /*
       * Reuse an existing Supabase session
       * whenever possible.
       *
       * This is what allows the current development
       * account to survive app reloads.
       */
      const {
        data: { session: existingSession },
        error: existingSessionError,
      } = await supabase.auth.getSession();

      if (existingSessionError) {
        throw existingSessionError;
      }

      if (existingSession) {
        const applicationSession =
          await loadApplicationSession(existingSession);

        setSessionState(applicationSession);

        return applicationSession;
      }

      /*
       * Create the REAL temporary Supabase user.
       */
      const { data, error } = await supabase.auth.signInAnonymously({
        options: {
          data: {
            auth_mode: "development",
          },
        },
      });

      if (error) {
        throw error;
      }

      if (!data.session) {
        throw new Error("Supabase did not return a development session.");
      }

      const applicationSession = await loadApplicationSession(data.session);

      setSessionState(applicationSession);

      /*
       * The entered email is NOT written as a verified
       * Supabase email because it has not actually gone
       * through Email OTP yet.
       *
       * Real Email OTP / Google authentication will be
       * connected later.
       */
      void pendingEmail;

      return applicationSession;
    },
    [loadApplicationSession],
  );

  /*
   * ============================================================
   * UPDATE ONBOARDING STEP
   * ============================================================
   *
   * Writes to:
   *
   * public.profiles.onboarding_step
   *
   * This is persistent database state.
   */

  const setOnboardingStep = useCallback(
    async (step: OnboardingStep) => {
      const {
        data: { session: supabaseSession },
      } = await supabase.auth.getSession();

      if (!supabaseSession) {
        throw new Error("Cannot update onboarding without an active session.");
      }

      const updatePayload =
        step === "complete"
          ? {
              onboarding_step: step,
              onboarding_completed_at: new Date().toISOString(),
            }
          : {
              onboarding_step: step,
              onboarding_completed_at: null,
            };

      const { error } = await supabase
        .from("profiles")
        .update(updatePayload)
        .eq("id", supabaseSession.user.id);

      if (error) {
        throw error;
      }

      /*
       * Rebuild the in-memory session from
       * the database after every change.
       */
      const updatedSession = await loadApplicationSession(supabaseSession);

      setSessionState(updatedSession);
    },
    [loadApplicationSession],
  );

  /*
   * ============================================================
   * COMPLETE ONBOARDING
   * ============================================================
   */

  const completeOnboarding = useCallback(async () => {
    await setOnboardingStep("complete");
  }, [setOnboardingStep]);

  /*
   * ============================================================
   * SIGN OUT
   * ============================================================
   */

  const signOut = useCallback(async () => {
    const { error } = await supabase.auth.signOut();

    if (error) {
      throw error;
    }

    setSessionState(null);
  }, []);

  /*
   * ============================================================
   * AUTH STATUS
   * ============================================================
   *
   * signed_out:
   *     No Supabase session.
   *
   * onboarding:
   *     Real Supabase session exists, but onboarding
   *     is not complete.
   *
   * authenticated:
   *     Real Supabase session exists and onboarding
   *     is complete.
   */

  const status: AuthStatus = !session
    ? "signed_out"
    : session.onboardingComplete
      ? "authenticated"
      : "onboarding";

  const hasSession = session !== null;

  /*
   * ============================================================
   * CONTEXT VALUE
   * ============================================================
   */

  const value = useMemo<AuthContextValue>(
    () => ({
      status,
      isReady,
      isAuthenticated: status === "authenticated",
      hasSession,
      session,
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
      startDevelopmentSession,
      refreshSession,
      setOnboardingStep,
      completeOnboarding,
      signOut,
    ],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

/*
 * ============================================================
 * useAuth
 * ============================================================
 */

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);

  if (!context) {
    throw new Error("useAuth must be used inside AuthProvider.");
  }

  return context;
}

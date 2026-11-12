import { supabase } from "@/lib/supabase";
import {
  resendAccountEmailLinkCode,
  sendAccountEmailLinkCode,
  sendPasswordRecoveryCode,
  verifyAccountEmailLinkCode,
  verifyRecoveryCodeAndSetPassword,
} from "@/features/auth/accountSecurity";
import type { AuthSession, OnboardingStep } from "@/features/auth/AuthProvider";

export const DEVELOPMENT_EMAIL_OTP = "123456";

/**
 * The fixed code is deliberately opt-in. Set EXPO_PUBLIC_DEV_AUTH_OTP=true
 * in a development/preview build. Set it to false/remove it before production.
 */
export const DEV_AUTH_OTP_ENABLED =
  process.env.EXPO_PUBLIC_DEV_AUTH_OTP === "true" ||
  (__DEV__ && process.env.EXPO_PUBLIC_DEV_AUTH_OTP !== "false");

export type RegistrationOtpType = "email" | "email_change";

type EmailAccountStatus = {
  registered: boolean;
  pendingPassword: boolean;
  emailConfirmed: boolean;
};

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function normalizeEmail(email: string): string {
  const normalized = email.trim().toLowerCase();
  if (!EMAIL_PATTERN.test(normalized))
    throw new Error("Enter a valid email address.");
  return normalized;
}

export function validateNewPassword(
  password: string,
  confirmation: string,
): void {
  if (password.length < 8)
    throw new Error("Your password must contain at least 8 characters.");
  if (!/[A-Za-z]/.test(password) || !/\d/.test(password)) {
    throw new Error("Use at least one letter and one number in your password.");
  }
  if (password !== confirmation)
    throw new Error("Your passwords do not match.");
}

/**
 * The Edge Function checks auth.users server-side. It distinguishes a fully
 * registered email/password account from an email-verified account that has
 * not finished choosing its first password yet.
 */
export async function checkRegisteredEmail(
  email: string,
): Promise<EmailAccountStatus> {
  const normalized = normalizeEmail(email);
  const { data, error } = await supabase.functions.invoke(
    "check-account-email",
    {
      body: { email: normalized },
    },
  );

  if (error) {
    throw new Error(
      `${error.message || "The account-check service could not be reached."} Make sure the check-account-email Supabase Edge Function is deployed.`,
    );
  }

  if (
    !data ||
    typeof data.registered !== "boolean" ||
    typeof data.pendingPassword !== "boolean" ||
    typeof data.emailConfirmed !== "boolean"
  ) {
    throw new Error(
      "The account-check service returned an invalid response. Please try again.",
    );
  }

  return {
    registered: data.registered,
    pendingPassword: data.pendingPassword,
    emailConfirmed: data.emailConfirmed,
  };
}

export async function prepareEmailAccess(email: string): Promise<{
  registered: boolean;
  pendingPassword: boolean;
  normalizedEmail: string;
  linkAnonymousAccount: boolean;
  switchingFromAnonymousSession: boolean;
  otpType: RegistrationOtpType;
}> {
  const normalizedEmail = normalizeEmail(email);
  const account = await checkRegisteredEmail(normalizedEmail);
  const {
    data: { session },
    error: sessionError,
  } = await supabase.auth.getSession();
  if (sessionError) throw sessionError;
  const switchingFromAnonymousSession = session?.user.is_anonymous === true;

  if (account.registered) {
    return {
      registered: true,
      pendingPassword: false,
      normalizedEmail,
      linkAnonymousAccount: false,
      switchingFromAnonymousSession,
      otpType: "email",
    };
  }

  // An email already present in auth.users (but without a password) must be
  // verified as that same account. Never try to attach it to another anon user.
  const linkAnonymousAccount =
    !account.pendingPassword && switchingFromAnonymousSession;
  const otpType: RegistrationOtpType = linkAnonymousAccount
    ? "email_change"
    : "email";

  if (!DEV_AUTH_OTP_ENABLED) {
    if (linkAnonymousAccount) {
      await sendAccountEmailLinkCode(normalizedEmail);
    } else {
      const { error } = await supabase.auth.signInWithOtp({
        email: normalizedEmail,
        options: { shouldCreateUser: !account.pendingPassword },
      });
      if (error) throw error;
    }
  }

  return {
    registered: false,
    pendingPassword: account.pendingPassword,
    normalizedEmail,
    linkAnonymousAccount,
    switchingFromAnonymousSession:
      account.pendingPassword && switchingFromAnonymousSession,
    otpType,
  };
}

export async function resendRegistrationCode(
  email: string,
  linkAnonymousAccount: boolean,
  pendingPassword: boolean,
): Promise<void> {
  const normalized = normalizeEmail(email);
  if (DEV_AUTH_OTP_ENABLED) return;

  if (linkAnonymousAccount) {
    await resendAccountEmailLinkCode(normalized);
    return;
  }

  const { error } = await supabase.auth.signInWithOtp({
    email: normalized,
    options: { shouldCreateUser: !pendingPassword },
  });
  if (error) throw error;
}

export async function verifyRegistrationCode(
  email: string,
  token: string,
  otpType: RegistrationOtpType,
): Promise<void> {
  const normalized = normalizeEmail(email);
  const code = token.replace(/\s/g, "");
  if (!/^\d{6}$/.test(code))
    throw new Error("Enter the six-digit verification code.");

  if (DEV_AUTH_OTP_ENABLED) {
    if (code !== DEVELOPMENT_EMAIL_OTP) {
      throw new Error("For development, enter the temporary code 123456.");
    }
    return;
  }

  if (otpType === "email_change") {
    await verifyAccountEmailLinkCode(normalized, code);
    return;
  }

  const { data, error } = await supabase.auth.verifyOtp({
    email: normalized,
    token: code,
    type: "email",
  });
  if (error) throw error;
  if (!data.user || !data.session) {
    throw new Error(
      "Email verification did not create a sign-in session. Please request a new code.",
    );
  }
}

/**
 * Completes first-time password setup through Supabase Auth. Returns false
 * only for an unfinished passwordless Auth account completed by the temporary
 * admin development endpoint; that user must then sign in normally.
 */
export async function completeEmailRegistration(
  email: string,
  password: string,
  confirmation: string,
  linkAnonymousAccount: boolean,
  pendingPassword: boolean,
): Promise<boolean> {
  const normalized = normalizeEmail(email);
  validateNewPassword(password, confirmation);

  const {
    data: { session },
    error: sessionError,
  } = await supabase.auth.getSession();
  if (sessionError) throw sessionError;

  if (DEV_AUTH_OTP_ENABLED) {
    if (pendingPassword && !session?.user.email) {
      const { data, error } = await supabase.functions.invoke(
        "dev-reset-password",
        {
          body: {
            mode: "finish-registration",
            email: normalized,
            token: DEVELOPMENT_EMAIL_OTP,
            password,
          },
        },
      );
      if (error) {
        throw new Error(
          `${error.message || "The account could not be completed."} Make sure dev-reset-password is deployed and development OTP is enabled only in your development Supabase project.`,
        );
      }
      if (!data?.ok || !data?.requiresLogin) {
        throw new Error(
          "The account could not be completed. Please return to the email step and try again.",
        );
      }
      return false;
    }

    if (linkAnonymousAccount && session?.user.is_anonymous) {
      const { error } = await supabase.auth.updateUser({
        email: normalized,
        password,
      });
      if (error) throw error;

      const { data: refreshed, error: refreshedError } =
        await supabase.auth.getUser();
      if (refreshedError) throw refreshedError;
      if (
        !refreshed.user ||
        refreshed.user.is_anonymous ||
        refreshed.user.email?.toLowerCase() !== normalized ||
        !refreshed.user.email_confirmed_at
      ) {
        throw new Error(
          "The email was not linked. For the temporary 123456 development flow, turn off Confirm email in Supabase Auth. Then try again.",
        );
      }
      return true;
    }

    if (
      session?.user.email?.toLowerCase() === normalized &&
      !session.user.is_anonymous
    ) {
      const { error } = await supabase.auth.updateUser({ password });
      if (error) throw error;
      return true;
    }

    const { data, error } = await supabase.auth.signUp({
      email: normalized,
      password,
      options: { data: { auth_mode: "email_password" } },
    });
    if (error) throw error;
    if (!data.session) {
      throw new Error(
        "Supabase did not create a session. In fixed-code development mode, disable Confirm email in Supabase Auth. For production, turn off the fixed-code mode and use real email OTP.",
      );
    }
    return true;
  }

  const { data: userData, error: userError } = await supabase.auth.getUser();
  if (userError) throw userError;
  const user = userData.user;

  if (
    !user ||
    user.is_anonymous ||
    user.email?.toLowerCase() !== normalized ||
    !user.email_confirmed_at
  ) {
    throw new Error("Verify this email address before setting its password.");
  }

  const { error } = await supabase.auth.updateUser({ password });
  if (error) throw error;
  return true;
}

export async function signInWithEmailPassword(
  email: string,
  password: string,
): Promise<void> {
  const normalized = normalizeEmail(email);
  if (!password) throw new Error("Enter your password.");
  const { error } = await supabase.auth.signInWithPassword({
    email: normalized,
    password,
  });
  if (error)
    throw new Error(
      "The email address or password is incorrect. Please try again.",
    );
}

export async function sendAuthPasswordRecovery(email: string): Promise<void> {
  const normalized = normalizeEmail(email);
  if (DEV_AUTH_OTP_ENABLED) return;
  await sendPasswordRecoveryCode(normalized);
}

export async function completeAuthPasswordRecovery(
  email: string,
  token: string,
  password: string,
  confirmation: string,
): Promise<void> {
  const normalized = normalizeEmail(email);
  const code = token.replace(/\s/g, "");
  if (!/^\d{6}$/.test(code))
    throw new Error("Enter the six-digit recovery code.");
  validateNewPassword(password, confirmation);

  if (DEV_AUTH_OTP_ENABLED) {
    const { data, error } = await supabase.functions.invoke(
      "dev-reset-password",
      {
        body: { mode: "recovery", email: normalized, token: code, password },
      },
    );
    if (error) {
      throw new Error(
        `${error.message || "Development password recovery failed."} Make sure dev-reset-password is deployed and DEV_AUTH_OTP_ENABLED is enabled only in your development Supabase project.`,
      );
    }
    if (!data?.ok)
      throw new Error(
        "The password could not be reset. Please request a new code.",
      );
    return;
  }

  await verifyRecoveryCodeAndSetPassword(normalized, code, password);
}

export async function getRouteAfterAuthentication(
  session: AuthSession | null,
): Promise<string> {
  let step: OnboardingStep = session?.onboardingStep ?? "identity";

  const {
    data: { user },
    error: userError,
  } = await supabase.auth.getUser();
  if (userError) throw userError;
  if (user) {
    const { data: profile, error } = await supabase
      .from("profiles")
      .select("onboarding_step")
      .eq("id", user.id)
      .maybeSingle();
    if (error) throw error;
    const value = profile?.onboarding_step;
    if (
      value === "complete" ||
      value === "identity" ||
      value === "interests" ||
      value === "people" ||
      value === "rooms"
    ) {
      step = value;
    }
  }

  switch (step) {
    case "interests":
      return "/(auth)/interests";
    case "people":
      return "/(auth)/people";
    case "rooms":
      return "/(auth)/rooms";
    case "complete":
      return "/(app)/(tabs)/discover";
    case "identity":
    default:
      return "/(auth)/onboarding/create-identity";
  }
}

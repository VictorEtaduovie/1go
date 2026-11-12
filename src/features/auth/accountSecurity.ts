import { supabase } from "@/lib/supabase";

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function requireValidEmail(email: string) {
  const normalized = email.trim().toLowerCase();
  if (!EMAIL_PATTERN.test(normalized)) {
    throw new Error("Enter a valid email address.");
  }
  return normalized;
}

function requireValidOtp(token: string) {
  const normalized = token.replace(/\s/g, "");
  if (!/^\d{6}$/.test(normalized)) {
    throw new Error("Enter the six-digit code sent to your email.");
  }
  return normalized;
}

function requireValidPassword(password: string) {
  if (password.length < 8) {
    throw new Error("Your password must contain at least 8 characters.");
  }
  if (!/[A-Za-z]/.test(password) || !/\d/.test(password)) {
    throw new Error("Use at least one letter and one number in your password.");
  }
}

/**
 * Convert the current anonymous development account to an email identity.
 * Supabase preserves the existing user ID when an identity is linked.
 * Manual identity linking must be enabled in Supabase Auth settings.
 */
export async function sendAccountEmailLinkCode(email: string) {
  const normalized = requireValidEmail(email);
  const {
    data: { user },
    error: userError,
  } = await supabase.auth.getUser();
  if (userError) throw userError;
  if (!user) throw new Error("You must be signed in to link an email address.");
  if (!user.is_anonymous)
    throw new Error("This account already has an email identity.");

  const { error } = await supabase.auth.updateUser({ email: normalized });
  if (error) throw error;
  return normalized;
}

/** Resend the pending email-change OTP while the current account is anonymous. */
export async function resendAccountEmailLinkCode(email: string) {
  const normalized = requireValidEmail(email);
  const {
    data: { user },
    error: userError,
  } = await supabase.auth.getUser();
  if (userError) throw userError;
  if (!user?.is_anonymous)
    throw new Error(
      "There is no anonymous account waiting for email verification.",
    );
  const { error } = await supabase.auth.resend({
    type: "email_change",
    email: normalized,
  });
  if (error) throw error;
}

/** Verify the email-change OTP used to link an email to an anonymous account. */
export async function verifyAccountEmailLinkCode(email: string, token: string) {
  const normalized = requireValidEmail(email);
  const otp = requireValidOtp(token);
  const { data, error } = await supabase.auth.verifyOtp({
    email: normalized,
    token: otp,
    type: "email_change",
  });
  if (error) throw error;
  if (!data.user || data.user.is_anonymous || !data.user.email) {
    throw new Error(
      "The email was not linked to this account. Please verify the code and try again.",
    );
  }
  return data;
}

/** Set or change the password for a signed-in, email-linked account. */
export async function setCurrentAccountPassword(password: string) {
  requireValidPassword(password);
  const {
    data: { user },
    error: userError,
  } = await supabase.auth.getUser();
  if (userError) throw userError;
  if (!user || user.is_anonymous || !user.email) {
    throw new Error(
      "Verify an email address on this account before setting a password.",
    );
  }
  if (!user.email_confirmed_at) {
    throw new Error(
      "Your email address must be verified before setting a password.",
    );
  }
  const { error } = await supabase.auth.updateUser({ password });
  if (error) throw error;
}

/**
 * Change an existing password from Settings. The current password is verified
 * by Supabase Auth in the same update request; it is never checked or stored by
 * the public 1Go database. Requires supabase-js v2.102.0+ and the Supabase Auth
 * "Require current password when changing password" security option.
 */
export async function changeCurrentAccountPassword(
  currentPassword: string,
  newPassword: string,
) {
  if (!currentPassword) {
    throw new Error("Enter your current password.");
  }

  requireValidPassword(newPassword);

  if (currentPassword === newPassword) {
    throw new Error(
      "Your new password must be different from your current password.",
    );
  }

  const {
    data: { user },
    error: userError,
  } = await supabase.auth.getUser();
  if (userError) throw userError;
  if (!user || user.is_anonymous || !user.email || !user.email_confirmed_at) {
    throw new Error(
      "A verified email and password account is required before changing your password.",
    );
  }

  // current_password is supported by supabase-js v2.102.0+. The cast keeps
  // older generated client typings from hiding the current API field, but the
  // installed runtime dependency must still meet the documented minimum.
  const { error } = await (supabase.auth.updateUser as any)({
    password: newPassword,
    current_password: currentPassword,
  });

  if (error) {
    const message = String(error.message || "").toLowerCase();
    if (
      message.includes("current password") ||
      message.includes("password mismatch")
    ) {
      throw new Error(
        "Your current password is incorrect. Check it and try again.",
      );
    }
    throw error;
  }
}

/** Send Supabase's password-recovery email. The Reset Password template must show {{ .Token }}. */
export async function sendPasswordRecoveryCode(email: string) {
  const normalized = requireValidEmail(email);
  const { error } = await supabase.auth.resetPasswordForEmail(normalized);
  if (error) throw error;
  return normalized;
}

/** Verify a recovery OTP and set the new password in one operation. */
export async function verifyRecoveryCodeAndSetPassword(
  email: string,
  token: string,
  password: string,
) {
  const normalized = requireValidEmail(email);
  const otp = requireValidOtp(token);
  requireValidPassword(password);

  const { data, error } = await supabase.auth.verifyOtp({
    email: normalized,
    token: otp,
    type: "recovery",
  });
  if (error) throw error;
  if (!data.user)
    throw new Error(
      "Password recovery could not be verified. Please request a new code.",
    );

  const { error: passwordError } = await supabase.auth.updateUser({ password });
  if (passwordError) throw passwordError;
}

export function validatePasswordPair(password: string, confirmation: string) {
  requireValidPassword(password);
  if (password !== confirmation) {
    throw new Error("The passwords do not match.");
  }
}

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.102.0";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function jsonResponse(body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

async function hashIp(ip: string, secret: string): Promise<string> {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign("HMAC", key, encoder.encode(ip));
  return Array.from(new Uint8Array(signature))
    .map((value) => value.toString(16).padStart(2, "0"))
    .join("");
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS")
    return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST")
    return jsonResponse({ error: "Method not allowed." }, 405);

  // This endpoint exists only for the temporary development OTP flow.
  // Disable it in the production Supabase project.
  if (Deno.env.get("DEV_AUTH_OTP_ENABLED") !== "true") {
    return jsonResponse(
      { error: "Development password recovery is disabled." },
      404,
    );
  }

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    const hashSecret = Deno.env.get("AUTH_LOOKUP_HMAC_SECRET");
    const expectedOtp = Deno.env.get("DEV_AUTH_OTP");

    if (
      !supabaseUrl ||
      !serviceRoleKey ||
      !hashSecret ||
      hashSecret.length < 32 ||
      !expectedOtp
    ) {
      return jsonResponse(
        { error: "Development recovery is not configured." },
        503,
      );
    }

    const payload = await request.json();
    const email = String(payload?.email ?? "")
      .trim()
      .toLowerCase();
    const token = String(payload?.token ?? "").trim();
    const password = String(payload?.password ?? "");
    const mode = String(payload?.mode ?? "recovery");
    if (mode !== "recovery" && mode !== "finish-registration") {
      return jsonResponse(
        { error: "Unsupported development recovery action." },
        400,
      );
    }

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 320) {
      return jsonResponse({ error: "Enter a valid email address." }, 400);
    }
    if (token !== expectedOtp)
      return jsonResponse({ error: "The recovery code is incorrect." }, 400);
    if (
      password.length < 8 ||
      !/[A-Za-z]/.test(password) ||
      !/\d/.test(password)
    ) {
      return jsonResponse(
        {
          error: "Use at least 8 characters, including a letter and a number.",
        },
        400,
      );
    }

    const forwarded = request.headers
      .get("x-forwarded-for")
      ?.split(",")[0]
      ?.trim();
    const ip =
      request.headers.get("cf-connecting-ip") ||
      forwarded ||
      "unknown-client-ip";
    const ipHash = await hashIp(ip, hashSecret);

    const admin = createClient(supabaseUrl, serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    const { data: accountData, error: lookupError } = await admin.rpc(
      "_1go_lookup_auth_email",
      {
        p_email: email,
        p_ip_hash: ipHash,
      },
    );
    const account =
      accountData && typeof accountData === "object"
        ? (accountData as Record<string, unknown>)
        : {};
    const userId = typeof account.user_id === "string" ? account.user_id : null;

    if (lookupError) {
      if (String(lookupError.message).includes("AUTH_LOOKUP_RATE_LIMIT")) {
        return jsonResponse(
          { error: "Too many attempts. Please wait and try again." },
          429,
        );
      }
      console.error(
        "[1Go dev-reset-password] Lookup failed:",
        lookupError.message,
      );
      return jsonResponse(
        { error: "Password recovery is temporarily unavailable." },
        500,
      );
    }

    // Do not disclose whether an account exists during a normal recovery request.
    if (!userId) {
      if (mode === "finish-registration") {
        return jsonResponse(
          {
            error:
              "The pending account could not be found. Return to the email step and try again.",
          },
          404,
        );
      }
      return jsonResponse({ ok: true });
    }

    if (
      mode === "finish-registration" &&
      account.has_password === true &&
      account.email_confirmed === true
    ) {
      return jsonResponse(
        {
          error:
            "This account is already registered. Please sign in or use Forgot password.",
        },
        409,
      );
    }

    const updateAttributes =
      mode === "finish-registration"
        ? { password, email_confirm: true }
        : { password };
    const { error: updateError } = await admin.auth.admin.updateUserById(
      userId,
      updateAttributes,
    );
    if (updateError) {
      console.error(
        "[1Go dev-reset-password] Password update failed:",
        updateError.message,
      );
      return jsonResponse({ error: "The password could not be updated." }, 500);
    }

    return jsonResponse({
      ok: true,
      requiresLogin: mode === "finish-registration",
    });
  } catch (error) {
    console.error("[1Go dev-reset-password] Unexpected error:", error);
    return jsonResponse(
      { error: "Password recovery is temporarily unavailable." },
      500,
    );
  }
});

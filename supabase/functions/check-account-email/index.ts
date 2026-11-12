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

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    const hashSecret = Deno.env.get("AUTH_LOOKUP_HMAC_SECRET");

    if (
      !supabaseUrl ||
      !serviceRoleKey ||
      !hashSecret ||
      hashSecret.length < 32
    ) {
      return jsonResponse(
        { error: "The account-check service is not configured." },
        503,
      );
    }

    const payload = await request.json();
    const email = String(payload?.email ?? "")
      .trim()
      .toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 320) {
      return jsonResponse({ error: "Enter a valid email address." }, 400);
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

    const { data: userId, error } = await admin.rpc("_1go_lookup_auth_email", {
      p_email: email,
      p_ip_hash: ipHash,
    });

    if (error) {
      if (String(error.message).includes("AUTH_LOOKUP_RATE_LIMIT")) {
        return jsonResponse(
          {
            error: "Too many email checks. Please wait a little and try again.",
          },
          429,
        );
      }
      console.error("[1Go check-account-email] Lookup failed:", error.message);
      return jsonResponse(
        { error: "We couldn't check this email right now." },
        500,
      );
    }

    const account =
      userId && typeof userId === "object"
        ? (userId as Record<string, unknown>)
        : {};
    const hasAccount = typeof account.user_id === "string";
    const hasPassword = account.has_password === true;

    return jsonResponse({
      registered: hasAccount && hasPassword && account.email_confirmed === true,
      pendingPassword:
        hasAccount && (!hasPassword || account.email_confirmed !== true),
      emailConfirmed: account.email_confirmed === true,
    });
  } catch (error) {
    console.error("[1Go check-account-email] Unexpected error:", error);
    return jsonResponse(
      { error: "We couldn't check this email right now." },
      500,
    );
  }
});

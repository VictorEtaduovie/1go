import { createClient } from "npm:@supabase/supabase-js@2";

const supabaseUrl = Deno.env.get("SUPABASE_URL");

// New Supabase projects expose secret API keys through SUPABASE_SECRET_KEYS.
// Keep the legacy service-role variable as a fallback for older projects.
let configuredSecretKey = "";
const secretKeysRaw = Deno.env.get("SUPABASE_SECRET_KEYS");
if (secretKeysRaw) {
  try {
    const secretKeys = JSON.parse(secretKeysRaw) as Record<string, unknown>;
    configuredSecretKey = typeof secretKeys.default === "string" ? secretKeys.default : "";
  } catch (error) {
    console.error("SUPABASE_SECRET_KEYS is not valid JSON:", error);
  }
}
const serviceRoleKey = configuredSecretKey || Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
const cleanupSecret = Deno.env.get("PRIVATE_CHAT_MEDIA_CLEANUP_SECRET");

if (!supabaseUrl || !serviceRoleKey || !cleanupSecret) {
  throw new Error(
    "SUPABASE_URL, a Supabase server secret key, and PRIVATE_CHAT_MEDIA_CLEANUP_SECRET must be configured.",
  );
}

const admin = createClient(supabaseUrl, serviceRoleKey, {
  auth: { persistSession: false, autoRefreshToken: false },
});

Deno.serve(async (request: Request) => {
  if (request.method === "OPTIONS") {
    return new Response("ok", {
      headers: {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-private-chat-cleanup-secret",
        "Access-Control-Allow-Methods": "POST, OPTIONS",
      },
    });
  }

  if (request.method !== "POST") {
    return Response.json({ error: "Method not allowed" }, { status: 405 });
  }

  const suppliedSecret = request.headers.get("x-private-chat-cleanup-secret");
  if (!suppliedSecret || suppliedSecret !== cleanupSecret) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { data: queued, error: selectError } = await admin
    .from("private_chat_expired_media_queue")
    .select("id,bucket_id,object_path,attempts")
    .is("processed_at", null)
    .order("queued_at", { ascending: true })
    .limit(100);

  if (selectError) {
    console.error("Could not read expired private-media queue:", selectError);
    return Response.json({ error: "Could not read cleanup queue" }, { status: 500 });
  }

  let removed = 0;
  let failed = 0;

  for (const item of queued ?? []) {
    const { error: removeError } = await admin.storage
      .from(String(item.bucket_id))
      .remove([String(item.object_path)]);

    const nextAttempts = Number(item.attempts ?? 0) + 1;
    if (removeError) {
      failed += 1;
      await admin
        .from("private_chat_expired_media_queue")
        .update({
          attempts: nextAttempts,
          last_error: String(removeError.message ?? removeError).slice(0, 1000),
        })
        .eq("id", item.id);
      console.error("Could not remove expired private-chat media:", item.id, removeError);
      continue;
    }

    const { error: updateError } = await admin
      .from("private_chat_expired_media_queue")
      .update({
        attempts: nextAttempts,
        processed_at: new Date().toISOString(),
        last_error: null,
      })
      .eq("id", item.id);

    if (updateError) {
      failed += 1;
      console.error("Removed media but could not mark queue item processed:", item.id, updateError);
      continue;
    }
    removed += 1;
  }

  return Response.json({ queued: queued?.length ?? 0, removed, failed });
});

# 1Go Offline Architecture — Stage 1 (SQLCipher-enabled)

This package prepares the shared local persistence foundation for the Expo SDK 57 app. It does **not** yet make every screen fully offline: feature screens must be migrated to read from the local cache and enqueue supported writes.

## Included

- Expo SQLite with SQLCipher enabled through the Expo config plugin.
- A separate encrypted SQLite database for each authenticated Supabase account.
- A fresh 256-bit random database key per account, stored in Android Keystore / iOS Keychain through `expo-secure-store`.
- SQLCipher availability verification (`PRAGMA cipher_version`) before any app data is written; the app fails closed rather than silently using plaintext SQLite.
- Additive local schema migrations for cached records, sync checkpoints, outbox, media metadata, feed positions and local preferences.
- Persistent media-file storage under the app document directory, with a database index. Media files are in the app's private sandbox but are **not individually encrypted** by SQLCipher; file-level encryption is a separate follow-up decision.
- Network state monitoring and a serial, handler-based outbox processor with retry backoff.
- Root `OfflineRuntime` that opens the signed-in user's database and retries registered operations on network regain and app foreground.
- Cached authentication bootstrap so an already-authenticated user can restore their previous app state offline after their first successful online launch with this code.

## Project compatibility

The supplied project uses Expo SDK `~57.0.24`, React Native `0.86.3`, and strict TypeScript. This package retains the supplied `tsconfig.json` and existing Supabase client. It adds SDK 57-compatible `expo-sqlite`, `expo-network`, and `expo-crypto` dependencies.

## Install

1. Merge this package into the project root, preserving paths.
2. Install dependencies:

```bash
npm install
npx expo install --check
```

3. Build a custom development client / preview APK. SQLCipher is **not included in Expo Go**; changing the plugin requires a native rebuild. For the existing EAS development profile:

```bash
eas build --profile development --platform android
```

If you manage native projects locally with CNG, `npx expo prebuild` is run as part of the native build workflow. Do not run destructive prebuild commands over manually maintained native folders without checking them first.

## File placement

```text
app.json
package.json
tsconfig.json
src/app/_layout.tsx
src/features/auth/AuthProvider.tsx
src/features/offline/OfflineRuntime.tsx
src/lib/supabase.ts
src/lib/offline/account-storage.ts
src/lib/offline/cache-manager.ts
src/lib/offline/database-key.ts
src/lib/offline/database.ts
src/lib/offline/index.ts
src/lib/offline/media-storage.ts
src/lib/offline/migrations.ts
src/lib/offline/network.ts
src/lib/offline/schema.ts
src/lib/offline/sync-engine.ts
src/lib/offline/sync-queue.ts
```

## Existing Stage 1 database note

This package uses a new `1go-offline-secure-v1-<account>.db` filename. Any prior Stage 1 prototype database named `1go-offline-<account>.db` is left untouched because it may be plaintext; it is not opened as an encrypted database. Since the previous Stage 1 did not integrate feature records yet, the new database starts clean. Do not manually rename the old database file.

## Current API for later screen migrations

```ts
import {
  cacheRecord,
  getCachedRecord,
  getCachedRecords,
  saveFeedPosition,
  getFeedPosition,
} from "@/lib/offline/cache-manager";

await cacheRecord(userId, "private_messages", message.id, message, {
  serverUpdatedAt: message.updated_at,
});
const cached = await getCachedRecord(userId, "private_messages", messageId);
const messages = await getCachedRecords(userId, "private_messages", 300);

await saveFeedPosition(userId, "for_you", {
  itemId: lastVisiblePostId,
  offsetY: scrollOffset,
  pageCursor: nextPageCursor,
});
const position = await getFeedPosition(userId, "for_you");
```

```ts
import { persistMediaForOffline, getStoredMedia } from "@/lib/offline/media-storage";

await persistMediaForOffline(userId, {
  mediaKey: `message:${messageId}:attachment:${attachmentId}`,
  uri: remoteUrl,
  mimeType: "image/jpeg",
});
const local = await getStoredMedia(userId, `message:${messageId}:attachment:${attachmentId}`);
```

```ts
import { enqueueOfflineOperation } from "@/lib/offline/sync-queue";
import { registerOfflineSyncHandler } from "@/lib/offline/sync-engine";

await enqueueOfflineOperation(userId, {
  operation: "private_message.send",
  entityType: "private_message",
  entityId: localMessageId,
  idempotencyId: clientGeneratedMessageId,
  payload: messagePayload,
});

const unregister = registerOfflineSyncHandler("private_message.send", async ({ operation }) => {
  // Feature stage must implement the table, attachment, RLS and idempotency logic.
  void operation;
});
```

## Important boundaries

1. Stage 1 is infrastructure only. A screen is not offline-first until it reads local records before network requests, caches successful responses, persists screen position/media and enqueues supported mutations.
2. Outbox handlers are feature-specific; no generic table writer bypasses Supabase RLS.
3. Realtime subscriptions remain feature-level. Reconnect must trigger incremental pulls from saved checkpoints to fill missed events.
4. SQLCipher encrypts the local SQLite database. Media files are currently stored in the app-private document sandbox but are not separately AES-encrypted.
5. View Once content must never be stored in permanent message/media caches.
6. Expo BackgroundTask is not included yet. Sync is attempted on app foreground and network regain; mobile operating systems do not guarantee immediate background execution.
7. Database keys remain in SecureStore when a user signs out so that user's cache can be restored on the next sign-in. A future account setting should allow explicit deletion of offline data and its key.
8. A previously signed-in account must have completed at least one online launch with this bootstrap-caching code before offline cold-start restore is available.

## Next integration order

1. Private chat and room chat: cache reads, incremental sync, offline drafts/sends, attachment persistence, pending-operation reconciliation.
2. Messages tab: cached conversation list, unread state and drafts.
3. For You: cached post pages, downloaded-preview policy, cursor and exact scroll restoration.
4. Discovery, profiles, saved posts and notifications.
5. Test on an actual SQLCipher-enabled development build: airplane-mode cold launch, close/reopen, account switching, retries/deduplication, storage pressure and signed URL expiry.

import * as FileSystem from "expo-file-system/legacy";
import { openOfflineDatabase } from "./database";

function safeSegment(value: string): string {
  return value.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 120) || "asset";
}

function extensionFromUri(uri: string, mimeType?: string | null): string {
  const path = uri.split("?")[0].split("#")[0];
  const match = path.match(/\.([a-zA-Z0-9]{2,5})$/);
  if (match) return `.${match[1].toLowerCase()}`;
  const mime = (mimeType || "").toLowerCase();
  if (mime.includes("jpeg")) return ".jpg";
  if (mime.includes("png")) return ".png";
  if (mime.includes("webp")) return ".webp";
  if (mime.includes("mp4")) return ".mp4";
  if (mime.includes("quicktime")) return ".mov";
  if (mime.includes("pdf")) return ".pdf";
  if (mime.includes("audio")) return ".m4a";
  return ".bin";
}

async function ensureDirectory(uri: string): Promise<void> {
  const info = await FileSystem.getInfoAsync(uri);
  if (info.exists && info.isDirectory) return;
  await FileSystem.makeDirectoryAsync(uri, { intermediates: true });
}

function accountMediaDirectory(userId: string): string {
  const root = FileSystem.documentDirectory;
  if (!root) throw new Error("Persistent document storage is unavailable on this platform.");
  return `${root}1go-offline-media/${safeSegment(userId)}/`;
}

export interface StoredMediaAsset {
  mediaKey: string;
  remoteUri: string | null;
  localUri: string;
  mimeType: string | null;
  sizeBytes: number | null;
  pinned: boolean;
}

export async function getStoredMedia(
  userId: string,
  mediaKey: string,
): Promise<StoredMediaAsset | null> {
  const db = await openOfflineDatabase(userId);
  const row = await db.getFirstAsync<{
    media_key: string;
    remote_uri: string | null;
    local_uri: string;
    mime_type: string | null;
    size_bytes: number | null;
    pinned: number;
  }>(
    `SELECT media_key, remote_uri, local_uri, mime_type, size_bytes, pinned
     FROM offline_media_assets WHERE media_key = ?`,
    mediaKey,
  );
  if (!row) return null;
  const info = await FileSystem.getInfoAsync(row.local_uri);
  if (!info.exists || info.isDirectory) {
    await db.runAsync("DELETE FROM offline_media_assets WHERE media_key = ?", mediaKey);
    return null;
  }
  await db.runAsync(
    "UPDATE offline_media_assets SET last_accessed_at = ? WHERE media_key = ?",
    Date.now(),
    mediaKey,
  );
  return {
    mediaKey: row.media_key,
    remoteUri: row.remote_uri,
    localUri: row.local_uri,
    mimeType: row.mime_type,
    sizeBytes: row.size_bytes,
    pinned: row.pinned === 1,
  };
}

/**
 * Copies an already-downloaded local file or downloads a remote file into the
 * persistent document directory. Calling again with the same mediaKey reuses
 * the previously stored file instead of downloading it again.
 */
export async function persistMediaForOffline(
  userId: string,
  input: {
    mediaKey: string;
    uri: string;
    mimeType?: string | null;
    headers?: Record<string, string>;
    pinned?: boolean;
  },
): Promise<StoredMediaAsset> {
  if (!input.mediaKey.trim() || !input.uri.trim()) {
    throw new Error("A media key and URI are required.");
  }

  const existing = await getStoredMedia(userId, input.mediaKey);
  if (existing) return existing;

  const directory = accountMediaDirectory(userId);
  await ensureDirectory(directory);
  const extension = extensionFromUri(input.uri, input.mimeType);
  const destination = `${directory}${safeSegment(input.mediaKey)}${extension}`;
  const sourceIsLocal = input.uri.startsWith("file://") || input.uri.startsWith("content://");
  const destinationInfo = await FileSystem.getInfoAsync(destination);

  if (!destinationInfo.exists) {
    if (sourceIsLocal) {
      await FileSystem.copyAsync({ from: input.uri, to: destination });
    } else if (/^https?:\/\//i.test(input.uri)) {
      const result = await FileSystem.downloadAsync(input.uri, destination, {
        headers: input.headers,
      });
      if (result.status < 200 || result.status >= 300) {
        throw new Error(`Media download failed with HTTP ${result.status}.`);
      }
    } else {
      throw new Error("Unsupported media URI. Expected an HTTP(S) or local file URI.");
    }
  }

  const info = await FileSystem.getInfoAsync(destination);
  if (!info.exists || info.isDirectory) {
    throw new Error("The media file was not saved to persistent storage.");
  }

  const db = await openOfflineDatabase(userId);
  const stored: StoredMediaAsset = {
    mediaKey: input.mediaKey,
    remoteUri: sourceIsLocal ? null : input.uri,
    localUri: destination,
    mimeType: input.mimeType ?? null,
    sizeBytes: typeof (info as { size?: number }).size === "number"
      ? (info as { size: number }).size
      : null,
    pinned: input.pinned === true,
  };
  const now = Date.now();
  await db.runAsync(
    `INSERT INTO offline_media_assets
      (media_key, remote_uri, local_uri, mime_type, size_bytes, created_at, last_accessed_at, pinned)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(media_key) DO UPDATE SET
       remote_uri = excluded.remote_uri,
       local_uri = excluded.local_uri,
       mime_type = excluded.mime_type,
       size_bytes = excluded.size_bytes,
       last_accessed_at = excluded.last_accessed_at,
       pinned = excluded.pinned`,
    stored.mediaKey,
    stored.remoteUri,
    stored.localUri,
    stored.mimeType,
    stored.sizeBytes,
    now,
    now,
    stored.pinned ? 1 : 0,
  );
  return stored;
}

export async function removeStoredMedia(
  userId: string,
  mediaKey: string,
): Promise<void> {
  const existing = await getStoredMedia(userId, mediaKey);
  const db = await openOfflineDatabase(userId);
  await db.runAsync("DELETE FROM offline_media_assets WHERE media_key = ?", mediaKey);
  if (existing) {
    try {
      await FileSystem.deleteAsync(existing.localUri, { idempotent: true });
    } catch (error) {
      console.warn("[1Go Offline] Could not delete cached media file:", error);
    }
  }
}

export async function listStoredMedia(
  userId: string,
  limit = 100,
): Promise<StoredMediaAsset[]> {
  const db = await openOfflineDatabase(userId);
  const safeLimit = Math.max(1, Math.min(500, Math.floor(limit)));
  const rows = await db.getAllAsync<{
    media_key: string;
    remote_uri: string | null;
    local_uri: string;
    mime_type: string | null;
    size_bytes: number | null;
    pinned: number;
  }>(
    `SELECT media_key, remote_uri, local_uri, mime_type, size_bytes, pinned
     FROM offline_media_assets ORDER BY pinned DESC, last_accessed_at DESC LIMIT ${safeLimit}`,
  );
  const results: StoredMediaAsset[] = [];
  for (const row of rows) {
    const info = await FileSystem.getInfoAsync(row.local_uri);
    if (!info.exists || info.isDirectory) continue;
    results.push({
      mediaKey: row.media_key,
      remoteUri: row.remote_uri,
      localUri: row.local_uri,
      mimeType: row.mime_type,
      sizeBytes: row.size_bytes,
      pinned: row.pinned === 1,
    });
  }
  return results;
}

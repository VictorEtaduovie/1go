/**
 * Local-first persistence schema for 1Go.
 * Keep migrations additive: never drop cached user content during an upgrade.
 */
export interface OfflineMigration {
  version: number;
  name: string;
  sql: string;
}

export const OFFLINE_MIGRATIONS: OfflineMigration[] = [
  {
    version: 1,
    name: "initial_offline_core",
    sql: `
      CREATE TABLE IF NOT EXISTS offline_records (
        namespace TEXT NOT NULL,
        record_id TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        updated_at INTEGER NOT NULL,
        server_updated_at TEXT,
        sync_state TEXT NOT NULL DEFAULT 'synced',
        PRIMARY KEY (namespace, record_id)
      );

      CREATE INDEX IF NOT EXISTS idx_offline_records_namespace_updated
        ON offline_records(namespace, updated_at DESC);

      CREATE TABLE IF NOT EXISTS offline_sync_checkpoints (
        namespace TEXT PRIMARY KEY NOT NULL,
        cursor TEXT,
        last_success_at INTEGER,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS offline_outbox (
        id TEXT PRIMARY KEY NOT NULL,
        operation TEXT NOT NULL,
        entity_type TEXT NOT NULL,
        entity_id TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        attempts INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'pending',
        next_attempt_at INTEGER NOT NULL DEFAULT 0,
        last_error TEXT
      );

      CREATE INDEX IF NOT EXISTS idx_offline_outbox_ready
        ON offline_outbox(status, next_attempt_at, created_at);

      CREATE TABLE IF NOT EXISTS offline_media_assets (
        media_key TEXT PRIMARY KEY NOT NULL,
        remote_uri TEXT,
        local_uri TEXT NOT NULL,
        mime_type TEXT,
        size_bytes INTEGER,
        created_at INTEGER NOT NULL,
        last_accessed_at INTEGER NOT NULL,
        pinned INTEGER NOT NULL DEFAULT 0
      );

      CREATE INDEX IF NOT EXISTS idx_offline_media_recent
        ON offline_media_assets(pinned, last_accessed_at DESC);

      CREATE TABLE IF NOT EXISTS offline_feed_positions (
        screen_key TEXT PRIMARY KEY NOT NULL,
        item_id TEXT,
        offset_y REAL NOT NULL DEFAULT 0,
        page_cursor TEXT,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS offline_local_preferences (
        preference_key TEXT PRIMARY KEY NOT NULL,
        value_json TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );
    `,
  },
];

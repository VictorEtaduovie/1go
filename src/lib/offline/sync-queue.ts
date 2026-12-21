import * as Crypto from "expo-crypto";
import { openOfflineDatabase } from "./database";

export interface OfflineOperation<T = unknown> {
  id: string;
  operation: string;
  entityType: string;
  entityId: string;
  payload: T;
  createdAt: number;
  attempts: number;
}

function createOperationId(): string {
  return `op_${Crypto.randomUUID()}`;
}

function safeJson(value: unknown): string {
  const raw = JSON.stringify(value);
  if (raw === undefined)
    throw new Error("Queued operation payload must be JSON serializable.");
  return raw;
}

export async function enqueueOfflineOperation<T>(
  userId: string,
  input: {
    operation: string;
    entityType: string;
    entityId: string;
    payload: T;
    idempotencyId?: string;
  },
): Promise<string> {
  const db = await openOfflineDatabase(userId);
  const id = input.idempotencyId?.trim() || createOperationId();
  await db.runAsync(
    `INSERT OR IGNORE INTO offline_outbox
      (id, operation, entity_type, entity_id, payload_json, created_at, attempts, status, next_attempt_at)
     VALUES (?, ?, ?, ?, ?, ?, 0, 'pending', 0)`,
    id,
    input.operation,
    input.entityType,
    input.entityId,
    safeJson(input.payload),
    Date.now(),
  );
  return id;
}

export async function getPendingOfflineOperations(
  userId: string,
  limit = 50,
): Promise<OfflineOperation[]> {
  const db = await openOfflineDatabase(userId);
  const safeLimit = Math.max(1, Math.min(200, Math.floor(limit)));
  const rows = await db.getAllAsync<{
    id: string;
    operation: string;
    entity_type: string;
    entity_id: string;
    payload_json: string;
    created_at: number;
    attempts: number;
  }>(
    `SELECT id, operation, entity_type, entity_id, payload_json, created_at, attempts
     FROM offline_outbox
     WHERE status = 'pending' AND next_attempt_at <= ?
     ORDER BY created_at ASC LIMIT ${safeLimit}`,
    Date.now(),
  );
  return rows.flatMap((row) => {
    try {
      return [
        {
          id: row.id,
          operation: row.operation,
          entityType: row.entity_type,
          entityId: row.entity_id,
          payload: JSON.parse(row.payload_json),
          createdAt: row.created_at,
          attempts: row.attempts,
        },
      ];
    } catch {
      return [];
    }
  });
}

export async function markOfflineOperationAttempt(
  userId: string,
  operationId: string,
): Promise<number> {
  const db = await openOfflineDatabase(userId);
  await db.runAsync(
    "UPDATE offline_outbox SET attempts = attempts + 1, last_error = NULL WHERE id = ?",
    operationId,
  );
  const row = await db.getFirstAsync<{ attempts: number }>(
    "SELECT attempts FROM offline_outbox WHERE id = ?",
    operationId,
  );
  return row?.attempts ?? 0;
}

export async function markOfflineOperationComplete(
  userId: string,
  operationId: string,
): Promise<void> {
  const db = await openOfflineDatabase(userId);
  await db.runAsync(
    "UPDATE offline_outbox SET status = 'synced', last_error = NULL WHERE id = ?",
    operationId,
  );
}

export async function markOfflineOperationFailed(
  userId: string,
  operationId: string,
  error: unknown,
  attempts: number,
): Promise<void> {
  const db = await openOfflineDatabase(userId);
  const delayMs = Math.min(5 * 60 * 1000, 1000 * 2 ** Math.min(attempts, 8));
  const message = error instanceof Error ? error.message : String(error);
  await db.runAsync(
    `UPDATE offline_outbox
     SET status = 'pending', last_error = ?, next_attempt_at = ?
     WHERE id = ?`,
    message.slice(0, 1000),
    Date.now() + delayMs,
    operationId,
  );
}

/**
 * Permanently stops retrying an operation that cannot succeed without user
 * action (for example, an attachment that violates server policy). The
 * outbox schema stores status as TEXT, so `failed` is a supported terminal
 * state without a database migration.
 */
export async function markOfflineOperationTerminalFailure(
  userId: string,
  operationId: string,
  error: unknown,
): Promise<void> {
  const db = await openOfflineDatabase(userId);
  const message = error instanceof Error ? error.message : String(error);
  await db.runAsync(
    `UPDATE offline_outbox
     SET status = 'failed', last_error = ?, next_attempt_at = 0
     WHERE id = ?`,
    message.slice(0, 1000),
    operationId,
  );
}

export async function countPendingOfflineOperations(
  userId: string,
): Promise<number> {
  const db = await openOfflineDatabase(userId);
  const row = await db.getFirstAsync<{ total: number }>(
    "SELECT COUNT(*) AS total FROM offline_outbox WHERE status = 'pending'",
  );
  return row?.total ?? 0;
}

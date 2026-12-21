import { getOfflineNetworkState } from "./network";
import {
  getPendingOfflineOperations,
  markOfflineOperationAttempt,
  markOfflineOperationComplete,
  markOfflineOperationFailed,
  markOfflineOperationTerminalFailure,
  type OfflineOperation,
} from "./sync-queue";

export class OfflineSyncPermanentError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "OfflineSyncPermanentError";
  }
}

export interface OfflineSyncContext {
  userId: string;
  operation: OfflineOperation;
}

export type OfflineSyncHandler = (context: OfflineSyncContext) => Promise<void>;

const handlers = new Map<string, OfflineSyncHandler>();
const activeCycles = new Map<
  string,
  Promise<{ processed: number; remaining: number }>
>();

/** Register an operation processor from the relevant feature module. */
export function registerOfflineSyncHandler(
  operation: string,
  handler: OfflineSyncHandler,
): () => void {
  handlers.set(operation, handler);
  return () => {
    if (handlers.get(operation) === handler) handlers.delete(operation);
  };
}

/**
 * Processes queued work serially for one account. Unknown operation types are
 * left queued until their owning feature registers a handler.
 */
export async function runOfflineSyncCycle(
  userId: string,
  limit = 50,
): Promise<{ processed: number; remaining: number }> {
  const existing = activeCycles.get(userId);
  if (existing) return existing;

  const cycle = (async () => {
    const network = await getOfflineNetworkState();
    if (!network.isOnline) return { processed: 0, remaining: 0 };

    const pending = await getPendingOfflineOperations(userId, limit);
    let processed = 0;
    for (const operation of pending) {
      const handler = handlers.get(operation.operation);
      if (!handler) continue;
      const attempts = await markOfflineOperationAttempt(userId, operation.id);
      try {
        await handler({ userId, operation });
        await markOfflineOperationComplete(userId, operation.id);
        processed += 1;
      } catch (error) {
        if (error instanceof OfflineSyncPermanentError) {
          await markOfflineOperationTerminalFailure(
            userId,
            operation.id,
            error,
          );
        } else {
          await markOfflineOperationFailed(
            userId,
            operation.id,
            error,
            attempts,
          );
        }
        // Preserve ordering for message-like operations: stop on first failure.
        break;
      }
    }
    const stillPending = await getPendingOfflineOperations(userId, 200);
    return { processed, remaining: stillPending.length };
  })();

  activeCycles.set(userId, cycle);
  try {
    return await cycle;
  } finally {
    if (activeCycles.get(userId) === cycle) activeCycles.delete(userId);
  }
}

export function hasOfflineSyncHandler(operation: string): boolean {
  return handlers.has(operation);
}

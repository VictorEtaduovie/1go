import { useEffect } from "react";
import { AppState } from "react-native";
import Constants from "expo-constants";

import { supabase } from "@/lib/supabase";
import { useAuth } from "@/features/auth/AuthProvider";
import { openOfflineDatabase } from "@/lib/offline/database";
import {
  forgetActiveAccount,
  setActiveOfflineAccount,
} from "@/lib/offline/account-storage";
import {
  getOfflineNetworkState,
  subscribeToOfflineNetwork,
} from "@/lib/offline/network";
import { runOfflineSyncCycle } from "@/lib/offline/sync-engine";
import { registerCoreChatOfflineHandlers } from "@/lib/offline/chat-sync-handlers";

/**
 * Mount once beneath AuthProvider. It prepares the account's local database
 * and retries registered outbox handlers when connectivity/app foregrounds.
 */
export default function OfflineRuntime() {
  const { isReady, session } = useAuth();
  const userId = session?.userId ?? null;

  // App-wide presence is independent of SQLCipher startup. A signed-in user
  // remains online while 1Go is active, not only while a chat screen is open.
  useEffect(() => {
    if (!isReady || !userId) return;

    let active = true;
    let heartbeat: ReturnType<typeof setInterval> | null = null;
    let presenceRequestInFlight = false;

    const touchPresence = async () => {
      if (!active || presenceRequestInFlight) return;
      presenceRequestInFlight = true;
      try {
        const { error } = await (supabase as any).rpc("touch_user_presence");
        if (error && active) {
          console.warn(
            "[1Go Presence] Could not update online status:",
            error.message,
          );
        }
      } catch (error) {
        if (active) console.warn("[1Go Presence] Heartbeat failed:", error);
      } finally {
        presenceRequestInFlight = false;
      }
    };

    const clearPresence = () => {
      void (supabase as any)
        .rpc("clear_user_presence")
        .then(({ error }: any) => {
          if (error && active) {
            console.warn(
              "[1Go Presence] Could not clear online status:",
              error.message,
            );
          }
        })
        .catch((error: unknown) => {
          if (active)
            console.warn(
              "[1Go Presence] Could not clear online status:",
              error,
            );
        });
    };

    const setPresenceForAppState = (state: string) => {
      if (state === "active") {
        void touchPresence();
        if (!heartbeat)
          heartbeat = setInterval(() => void touchPresence(), 30_000);
      } else {
        if (heartbeat) {
          clearInterval(heartbeat);
          heartbeat = null;
        }
        clearPresence();
      }
    };

    if (AppState.currentState === "active") {
      setPresenceForAppState("active");
    }
    const appStateSubscription = AppState.addEventListener(
      "change",
      setPresenceForAppState,
    );

    return () => {
      active = false;
      if (heartbeat) clearInterval(heartbeat);
      appStateSubscription.remove();
      // Best effort; an unclean shutdown is also handled by the 90-second expiry.
      void (supabase as any).rpc("clear_user_presence").catch(() => undefined);
    };
  }, [isReady, userId]);

  useEffect(() => {
    if (!isReady) return;

    // Expo Go includes standard SQLite but not SQLCipher. Do not initialize an
    // unencrypted database or attempt to create an encryption key in that host.
    // The chat screens continue to use their existing AsyncStorage snapshots
    // while the custom SQLCipher-enabled 1Go development build is being built.
    if (Constants.appOwnership === "expo") {
      console.info(
        "[1Go Offline] SQLCipher storage is paused in Expo Go. Use the custom 1Go development build to test encrypted offline storage.",
      );
      return;
    }

    const unregisterChatHandlers = registerCoreChatOfflineHandlers();
    let disposed = false;
    let databaseReady = false;

    const syncIfPossible = async () => {
      if (!userId || !databaseReady || disposed) return;
      const network = await getOfflineNetworkState();
      if (network.isOnline && !disposed) {
        try {
          await runOfflineSyncCycle(userId);
        } catch (error) {
          console.warn("[1Go Offline] Sync cycle did not complete:", error);
        }
      }
    };

    if (!userId) {
      void forgetActiveAccount();
      return () => {
        disposed = true;
        unregisterChatHandlers();
      };
    }

    void (async () => {
      try {
        await openOfflineDatabase(userId);
        if (disposed) return;
        await setActiveOfflineAccount(userId);
        databaseReady = true;
        await syncIfPossible();
      } catch (error) {
        console.error(
          "[1Go Offline] Local database initialization failed:",
          error,
        );
      }
    })();

    const unsubscribeNetwork = subscribeToOfflineNetwork((state) => {
      if (state.isOnline) void syncIfPossible();
    });
    const appStateSubscription = AppState.addEventListener(
      "change",
      (state) => {
        if (state === "active") void syncIfPossible();
      },
    );

    return () => {
      disposed = true;
      unregisterChatHandlers();
      unsubscribeNetwork();
      appStateSubscription.remove();
    };
  }, [isReady, userId]);

  return null;
}

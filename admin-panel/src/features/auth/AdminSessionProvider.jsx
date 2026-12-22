"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { loginAdmin, logoutAdmin, restoreAdminSession } from "@/lib/api/admin-auth";
import { clearAccessToken } from "@/lib/auth/token-store";
import { onSessionEnded, sessionEndReasonFor } from "@/lib/auth/session-events";

/**
 * Session states:
 *  - "restoring"       checking the refresh cookie after a page load
 *  - "authenticated"   `profile` holds the admin returned by the backend
 *  - "unauthenticated" no session (or it ended: see `endReason`)
 *  - "error"           the check could not finish (server unreachable, rate limited)
 *
 * @typedef {"restoring" | "authenticated" | "unauthenticated" | "error"} SessionStatus
 */

const AdminSessionContext = createContext(null);

const BROADCAST_CHANNEL = "pbs-admin-session";

function openChannel() {
  return typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel(BROADCAST_CHANNEL);
}

/**
 * Holds the signed-in admin for the whole app. Everything about the admin
 * (roles, permissions, isSuperAdmin) comes from the backend; nothing is invented
 * or cached in browser storage.
 */
export function AdminSessionProvider({ children }) {
  const queryClient = useQueryClient();
  const [state, setState] = useState({ status: "restoring", profile: null, error: null, endReason: null });
  const statusRef = useRef(state.status);
  useEffect(() => {
    statusRef.current = state.status;
  }, [state.status]);
  const channelRef = useRef(null);

  const endLocally = useCallback(
    (endReason) => {
      clearAccessToken();
      queryClient.clear();
      setState({ status: "unauthenticated", profile: null, error: null, endReason });
    },
    [queryClient]
  );

  const restore = useCallback(async () => {
    setState((s) => ({ ...s, status: "restoring", error: null }));
    try {
      const profile = await restoreAdminSession();
      setState({ status: "authenticated", profile, error: null, endReason: null });
    } catch (err) {
      const reason = sessionEndReasonFor(err);
      if (reason) {
        // No valid cookie (never signed in, expired, revoked...): show the login page.
        clearAccessToken();
        setState({ status: "unauthenticated", profile: null, error: null, endReason: reason === "access-removed" ? reason : null });
      } else {
        setState({ status: "error", profile: null, error: err, endReason: null });
      }
    }
  }, []);

  // Restore once on first load (a ref keeps React Strict Mode from doing it twice).
  const restoredRef = useRef(false);
  useEffect(() => {
    if (restoredRef.current) return;
    restoredRef.current = true;
    restore();
  }, [restore]);

  // The API client reports sessions that end while the admin is working.
  useEffect(
    () =>
      onSessionEnded((reason) => {
        if (statusRef.current === "authenticated") endLocally(reason);
      }),
    [endLocally]
  );

  // Signing out in one tab signs out every tab.
  useEffect(() => {
    const channel = openChannel();
    channelRef.current = channel;
    if (!channel) return undefined;
    channel.onmessage = (event) => {
      if (event.data === "signed-out" && statusRef.current === "authenticated") endLocally("signed-out");
    };
    return () => channel.close();
  }, [endLocally]);

  const login = useCallback(
    async (credentials) => {
      const profile = await loginAdmin(credentials);
      queryClient.clear();
      setState({ status: "authenticated", profile, error: null, endReason: null });
      return profile;
    },
    [queryClient]
  );

  const logout = useCallback(async () => {
    try {
      await logoutAdmin();
    } catch {
      // The local session is cleared regardless; the server session expires on its own.
    }
    channelRef.current?.postMessage("signed-out");
    endLocally("signed-out");
  }, [endLocally]);

  const value = useMemo(
    () => ({
      status: state.status,
      profile: state.profile,
      error: state.error,
      endReason: state.endReason,
      login,
      logout,
      retry: restore,
    }),
    [state, login, logout, restore]
  );

  return <AdminSessionContext.Provider value={value}>{children}</AdminSessionContext.Provider>;
}

/**
 * @returns {{
 *   status: SessionStatus,
 *   profile: import("@/lib/api/admin-auth").AdminProfile | null,
 *   error: any,
 *   endReason: import("@/lib/auth/session-events").SessionEndReason | null,
 *   login: (c: { email: string, password: string }) => Promise<any>,
 *   logout: () => Promise<void>,
 *   retry: () => Promise<void>,
 * }}
 */
export function useAdminSession() {
  const ctx = useContext(AdminSessionContext);
  if (!ctx) throw new Error("useAdminSession must be used inside <AdminSessionProvider>");
  return ctx;
}

/**
 * The permissions view used by navigation and guards.
 * @returns {{ permissions: string[], isSuperAdmin: boolean } | null}
 */
export function useAdminAccess() {
  const { status, profile } = useAdminSession();
  return useMemo(() => {
    if (status !== "authenticated" || !profile) return null;
    return { permissions: profile.admin?.permissions ?? [], isSuperAdmin: profile.admin?.isSuperAdmin === true };
  }, [status, profile]);
}

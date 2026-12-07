"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { ReactNode } from "react";
import { apiRequest } from "@/lib/api";

export type AuthSessionStatus =
  | "checking"
  | "signed-out"
  | "signed-in"
  | "unavailable";

export type AuthSessionUser = {
  email?: string;
};

type AuthSessionResponse = {
  meta?: {
    is_authenticated?: boolean;
  };
  data?: {
    user?: AuthSessionUser;
  };
};

type AuthSessionValue = {
  status: AuthSessionStatus;
  user: AuthSessionUser | null;
};

type AuthSessionActions = {
  setSignedIn: (user: AuthSessionUser | null) => void;
  setSignedOut: () => void;
};

const AuthSessionContext = createContext<AuthSessionValue | null>(null);
const AuthSessionActionsContext = createContext<AuthSessionActions | null>(null);

export function AuthSessionProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<AuthSessionValue>({
    status: "checking",
    user: null,
  });
  const sessionChanges = useRef(0);

  const setSignedIn = useCallback((user: AuthSessionUser | null) => {
    sessionChanges.current += 1;
    setSession({ status: "signed-in", user });
  }, []);

  const setSignedOut = useCallback(() => {
    sessionChanges.current += 1;
    setSession({ status: "signed-out", user: null });
  }, []);

  const actions = useMemo(
    () => ({ setSignedIn, setSignedOut }),
    [setSignedIn, setSignedOut],
  );

  useEffect(() => {
    let active = true;
    const requestVersion = sessionChanges.current;
    apiRequest<AuthSessionResponse>("/api/auth/browser/v1/auth/session", {
      acceptedStatuses: [401],
    })
      .then(({ status: responseStatus, body }) => {
        if (active && requestVersion === sessionChanges.current) {
          const signedIn =
            responseStatus === 200 && body.meta?.is_authenticated === true;
          setSession({
            status: signedIn ? "signed-in" : "signed-out",
            user: signedIn ? body.data?.user ?? null : null,
          });
        }
      })
      .catch(() => {
        if (active && requestVersion === sessionChanges.current) {
          setSession({ status: "unavailable", user: null });
        }
      });

    return () => {
      active = false;
    };
  }, []);

  return (
    <AuthSessionContext.Provider value={session}>
      <AuthSessionActionsContext.Provider value={actions}>
        {children}
      </AuthSessionActionsContext.Provider>
    </AuthSessionContext.Provider>
  );
}

export function useAuthSession(): AuthSessionStatus {
  const context = useContext(AuthSessionContext);
  if (!context) {
    throw new Error("useAuthSession must be used within AuthSessionProvider.");
  }
  return context.status;
}

export function useAuthSessionUser(): AuthSessionUser | null {
  const context = useContext(AuthSessionContext);
  if (!context) {
    throw new Error("useAuthSessionUser must be used within AuthSessionProvider.");
  }
  return context.user;
}

export function useAuthSessionActions(): AuthSessionActions {
  const context = useContext(AuthSessionActionsContext);
  if (!context) {
    throw new Error(
      "useAuthSessionActions must be used within AuthSessionProvider.",
    );
  }
  return context;
}

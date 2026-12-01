"use client";

import { createContext, useContext, useEffect, useState } from "react";
import type { ReactNode } from "react";
import { apiRequest } from "@/lib/api";

export type AuthSessionStatus =
  | "checking"
  | "signed-out"
  | "signed-in"
  | "unavailable";

type AuthSessionResponse = {
  meta?: {
    is_authenticated?: boolean;
  };
};

const AuthSessionContext = createContext<AuthSessionStatus>("checking");

export function AuthSessionProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<AuthSessionStatus>("checking");

  useEffect(() => {
    let active = true;
    apiRequest<AuthSessionResponse>("/api/auth/browser/v1/auth/session", {
      acceptedStatuses: [401],
    })
      .then(({ status: responseStatus, body }) => {
        if (active) {
          setStatus(
            responseStatus === 200 && body.meta?.is_authenticated === true
              ? "signed-in"
              : "signed-out",
          );
        }
      })
      .catch(() => {
        if (active) {
          setStatus("unavailable");
        }
      });

    return () => {
      active = false;
    };
  }, []);

  return (
    <AuthSessionContext.Provider value={status}>
      {children}
    </AuthSessionContext.Provider>
  );
}

export function useAuthSession(): AuthSessionStatus {
  return useContext(AuthSessionContext);
}

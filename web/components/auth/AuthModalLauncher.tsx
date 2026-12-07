"use client";

import { useEffect, useRef } from "react";
import { useAuthModal, type AuthModalMode } from "./AuthModalContext";
import { useAuthSession } from "./AuthSessionProvider";

export default function AuthModalLauncher({
  mode,
}: {
  mode: AuthModalMode;
}) {
  const status = useAuthSession();
  const { openAuth } = useAuthModal();
  const launched = useRef(false);

  useEffect(() => {
    if (
      !launched.current &&
      (status === "signed-out" || status === "unavailable")
    ) {
      launched.current = true;
      openAuth(mode, null);
    }
  }, [mode, openAuth, status]);

  return null;
}

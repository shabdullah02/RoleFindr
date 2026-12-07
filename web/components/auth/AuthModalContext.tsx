"use client";

import { createContext, useCallback, useContext, useRef, useState } from "react";
import type { ReactNode } from "react";
import AuthModal from "./AuthModal";

export type AuthModalMode = "login" | "signup";

export type AuthModalOriginRect = {
  x: number;
  y: number;
  width: number;
  height: number;
};

type ModalState = {
  mode: AuthModalMode;
  originRect: AuthModalOriginRect;
  closeRect: AuthModalOriginRect;
  closing: boolean;
};

type AuthModalContextValue = {
  openAuth: (mode: AuthModalMode, trigger: HTMLElement | null) => void;
};

const AuthModalContext = createContext<AuthModalContextValue | null>(null);

function rectFor(element: HTMLElement): AuthModalOriginRect {
  const rect = element.getBoundingClientRect();
  return {
    x: rect.left,
    y: rect.top,
    width: rect.width,
    height: rect.height,
  };
}

function centerOrigin(): AuthModalOriginRect {
  return {
    x: window.innerWidth / 2,
    y: window.innerHeight / 2,
    width: 0,
    height: 0,
  };
}

export function AuthModalProvider({ children }: { children: ReactNode }) {
  const [modal, setModal] = useState<ModalState | null>(null);
  const triggerRef = useRef<HTMLElement | null>(null);

  const openAuth = useCallback(
    (mode: AuthModalMode, trigger: HTMLElement | null) => {
      triggerRef.current = trigger;
      const originRect = trigger ? rectFor(trigger) : centerOrigin();
      setModal({
        mode,
        originRect,
        closeRect: originRect,
        closing: false,
      });
    },
    [],
  );

  const switchMode = useCallback((mode: AuthModalMode) => {
    setModal((current) =>
      current ? { ...current, mode } : current,
    );
  }, []);

  const requestClose = useCallback(() => {
    const trigger = triggerRef.current;
    const closeRect =
      trigger?.isConnected ? rectFor(trigger) : undefined;
    setModal((current) =>
      current && !current.closing
        ? {
            ...current,
            closeRect: closeRect ?? current.originRect,
            closing: true,
          }
        : current,
    );
  }, []);

  const finishClose = useCallback(() => {
    const trigger = triggerRef.current;
    triggerRef.current = null;
    setModal(null);
    if (trigger?.isConnected) {
      const restoreFocus = () => {
        if (trigger.isConnected) {
          trigger.focus();
        }
      };
      if (typeof window.requestAnimationFrame === "function") {
        window.requestAnimationFrame(restoreFocus);
      } else {
        restoreFocus();
      }
    }
  }, []);

  return (
    <AuthModalContext.Provider value={{ openAuth }}>
      {children}
      {modal ? (
        <AuthModal
          closing={modal.closing}
          closeRect={modal.closeRect}
          mode={modal.mode}
          onClosed={finishClose}
          onRequestClose={requestClose}
          onSwitchMode={switchMode}
          originRect={modal.originRect}
        />
      ) : null}
    </AuthModalContext.Provider>
  );
}

export function useAuthModal(): AuthModalContextValue {
  const context = useContext(AuthModalContext);
  if (!context) {
    throw new Error("useAuthModal must be used within AuthModalProvider.");
  }
  return context;
}

"use client";

/**
 * Presents auth forms in a viewport overlay that animates from the opening CTA.
 */
import { createPortal } from "react-dom";
import { useEffect, useRef, useState } from "react";
import type { FormEvent, MouseEvent } from "react";
import { BRAND_NAME } from "@/lib/brand";
import { ApiError, apiRequest } from "@/lib/api";
import {
  useAuthSessionActions,
  type AuthSessionUser,
} from "./AuthSessionProvider";
import type { AuthModalMode, AuthModalOriginRect } from "./AuthModalContext";
import styles from "./AuthModal.module.css";

const AUTH_BASE = "/api/auth/browser/v1/auth";
const EASE_OUT_EXPO = "cubic-bezier(0.22, 1, 0.36, 1)";
const FOCUSABLE_SELECTOR =
  'a[href], button:not(:disabled), input:not(:disabled), [tabindex]:not([tabindex="-1"])';

type AuthResponse = {
  data?: {
    user?: AuthSessionUser;
  };
  meta?: {
    is_authenticated?: boolean;
  };
};

type Props = {
  closing: boolean;
  closeRect: AuthModalOriginRect;
  mode: AuthModalMode;
  onClosed: () => void;
  onRequestClose: () => void;
  onSwitchMode: (mode: AuthModalMode) => void;
  originRect: AuthModalOriginRect;
};

function messageFrom(reason: unknown): string {
  if (reason instanceof ApiError && reason.status === 401) {
    return "Check your email to finish account verification, then sign in.";
  }
  return reason instanceof Error ? reason.message : "Something went wrong.";
}

function transformFromRect(
  origin: AuthModalOriginRect,
  card: DOMRect,
): string {
  const originCenterX = origin.x + origin.width / 2;
  const originCenterY = origin.y + origin.height / 2;
  const cardCenterX = card.left + card.width / 2;
  const cardCenterY = card.top + card.height / 2;
  return `translate(${originCenterX - cardCenterX}px, ${originCenterY - cardCenterY}px) scale(0.6)`;
}

function GoogleMark() {
  return (
    <svg aria-hidden="true" className={styles.googleMark} viewBox="0 0 24 24">
      <text
        fill="var(--color-google-blue)"
        fontFamily="Arial, sans-serif"
        fontSize="21"
        fontWeight="700"
        x="2"
        y="20"
      >
        G
      </text>
      <path
        d="M18 5h4M19 11h4M18 17h4"
        fill="none"
        stroke="var(--color-google-red)"
        strokeLinecap="round"
        strokeWidth="2"
      />
      <path
        d="M19 8h3"
        fill="none"
        stroke="var(--color-google-yellow)"
        strokeLinecap="round"
        strokeWidth="2"
      />
      <path
        d="M19 14h3"
        fill="none"
        stroke="var(--color-google-green)"
        strokeLinecap="round"
        strokeWidth="2"
      />
    </svg>
  );
}

function AppleMark() {
  return (
    <svg
      aria-hidden="true"
      className={styles.appleMark}
      fill="var(--color-ink)"
      viewBox="0 0 24 24"
    >
      <path d="M15.7 12.6c0-2 1.6-3 1.7-3.1a3.7 3.7 0 0 0-2.9-1.6c-1.2-.1-2.3.7-2.9.7-.6 0-1.5-.7-2.5-.7-1.3 0-2.5.8-3.2 1.9-1.4 2.4-.4 6 1 8 .7 1 1.4 2 2.4 2 1 0 1.4-.6 2.6-.6 1.2 0 1.6.6 2.6.6s1.7-1 2.3-2a9 9 0 0 0 1.1-2.2 3.4 3.4 0 0 1-2.2-3Zm-1.9-6a3.5 3.5 0 0 0 .8-2.5 3.6 3.6 0 0 0-2.3 1.2 3.3 3.3 0 0 0-.8 2.4 3 3 0 0 0 2.3-1.1Z" />
    </svg>
  );
}

function EyeMark({ hidden }: { hidden: boolean }) {
  return (
    <svg
      aria-hidden="true"
      className={styles.eyeMark}
      fill="none"
      viewBox="0 0 24 24"
    >
      <path
        d="M2.5 12s3.3-6 9.5-6 9.5 6 9.5 6-3.3 6-9.5 6-9.5-6-9.5-6Z"
        stroke="currentColor"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth="1.7"
      />
      <circle
        cx="12"
        cy="12"
        r="2.5"
        stroke="currentColor"
        strokeWidth="1.7"
      />
      {hidden ? (
        <path
          d="m4 4 16 16"
          stroke="currentColor"
          strokeLinecap="round"
          strokeWidth="1.7"
        />
      ) : null}
    </svg>
  );
}

export default function AuthModal({
  closing,
  closeRect,
  mode,
  onClosed,
  onRequestClose,
  onSwitchMode,
  originRect,
}: Props) {
  const backdropRef = useRef<HTMLDivElement>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const { setSignedIn } = useAuthSessionActions();

  useEffect(() => {
    setError("");
    setNotice("");
    setPassword("");
  }, [mode]);

  useEffect(() => {
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    const focusFirstElement = () => {
      const firstFocusable =
        cardRef.current?.querySelector<HTMLElement>(FOCUSABLE_SELECTOR);
      firstFocusable?.focus();
    };
    const focusFrame =
      typeof window.requestAnimationFrame === "function"
        ? window.requestAnimationFrame(focusFirstElement)
        : null;
    if (focusFrame === null) {
      focusFirstElement();
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onRequestClose();
        return;
      }

      if (event.key !== "Tab") {
        return;
      }

      const focusable = Array.from(
        cardRef.current?.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR) ??
          [],
      );
      if (focusable.length === 0) {
        event.preventDefault();
        cardRef.current?.focus();
        return;
      }

      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last?.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first?.focus();
      }
    };

    document.addEventListener("keydown", handleKeyDown);
    return () => {
      if (
        focusFrame !== null &&
        typeof window.cancelAnimationFrame === "function"
      ) {
        window.cancelAnimationFrame(focusFrame);
      }
      document.removeEventListener("keydown", handleKeyDown);
      document.body.style.overflow = previousOverflow;
    };
  }, [onRequestClose]);

  useEffect(() => {
    const backdrop = backdropRef.current;
    const card = cardRef.current;
    if (!backdrop || !card) {
      return;
    }

    const reducedMotion =
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const canAnimate =
      typeof backdrop.animate === "function" &&
      typeof card.animate === "function";

    if (!canAnimate) {
      if (closing) {
        onClosed();
      }
      return;
    }

    const backdropAnimation = backdrop.animate(
      closing
        ? [{ opacity: 1 }, { opacity: 0 }]
        : [{ opacity: 0 }, { opacity: 1 }],
      {
        duration: 250,
        easing: EASE_OUT_EXPO,
        fill: "forwards",
      },
    );

    if (closing) {
      if (reducedMotion) {
        backdropAnimation.onfinish = onClosed;
        return () => backdropAnimation.cancel();
      }

      const cardRect = card.getBoundingClientRect();
      const cardAnimation = card.animate(
        [
          { transform: "translate(0, 0) scale(1)" },
          { transform: transformFromRect(closeRect, cardRect) },
        ],
        {
          duration: 330,
          easing: EASE_OUT_EXPO,
          fill: "forwards",
        },
      );
      cardAnimation.onfinish = onClosed;
      return () => {
        backdropAnimation.cancel();
        cardAnimation.cancel();
      };
    }

    let cardAnimation: Animation | null = null;
    if (!reducedMotion) {
      const cardRect = card.getBoundingClientRect();
      cardAnimation = card.animate(
        [
          { transform: transformFromRect(originRect, cardRect), opacity: 0.75 },
          { transform: "translate(0, 0) scale(1)", opacity: 1 },
        ],
        {
          duration: 330,
          easing: EASE_OUT_EXPO,
          fill: "forwards",
        },
      );
    }

    return () => {
      backdropAnimation.cancel();
      cardAnimation?.cancel();
    };
  }, [closing, closeRect, onClosed, originRect]);

  async function submitAuth(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const { status, body } = await apiRequest<AuthResponse>(
        `${AUTH_BASE}/${mode}`,
        {
          method: "POST",
          body: JSON.stringify({ email, password }),
          acceptedStatuses: [401],
        },
      );
      if (status === 200 && body.meta?.is_authenticated === true) {
        setSignedIn(body.data?.user ?? { email });
        setPassword("");
        onRequestClose();
        return;
      }
      setError(
        mode === "signup"
          ? "Your account may need email verification. Check your inbox, then sign in."
          : "Authentication requires another step. Check your credentials and account status.",
      );
    } catch (reason: unknown) {
      setError(messageFrom(reason));
    } finally {
      setBusy(false);
    }
  }

  function showUnavailableMessage(label: string) {
    setNotice(`${label} isn't available yet.`);
  }

  function handleBackdropClick(event: MouseEvent<HTMLDivElement>) {
    if (event.target === event.currentTarget) {
      onRequestClose();
    }
  }

  if (typeof document === "undefined") {
    return null;
  }

  return createPortal(
    <div
      className={styles.backdrop}
      onClick={handleBackdropClick}
      ref={backdropRef}
    >
      <div
        aria-labelledby="auth-modal-title"
        aria-modal="true"
        className={styles.card}
        ref={cardRef}
        role="dialog"
        tabIndex={-1}
      >
        <button
          aria-label="Close"
          className={styles.closeButton}
          onClick={onRequestClose}
          type="button"
        >
          <svg
            aria-hidden="true"
            fill="none"
            viewBox="0 0 24 24"
          >
            <path
              d="m6 6 12 12M18 6 6 18"
              stroke="currentColor"
              strokeLinecap="round"
              strokeWidth="1.8"
            />
          </svg>
        </button>

        <h2 className={styles.title} id="auth-modal-title">
          {mode === "signup" ? "Welcome to " : "Welcome back to "}
          <strong>{BRAND_NAME}</strong>
        </h2>

        <div className={styles.socialButtons}>
          <button
            className={styles.socialButton}
            onClick={() => showUnavailableMessage("Google sign-in")}
            type="button"
          >
            <GoogleMark />
            {mode === "signup" ? "Sign up with Google" : "Sign in with Google"}
          </button>
          {mode === "login" ? (
            <button
              className={styles.socialButton}
              onClick={() => showUnavailableMessage("Apple sign-in")}
              type="button"
            >
              <AppleMark />
              Sign in with Apple
            </button>
          ) : null}
        </div>

        <div aria-hidden="true" className={styles.divider}>
          <span>or</span>
        </div>

        <form className={styles.form} onSubmit={submitAuth}>
          <label className={styles.label} htmlFor="auth-email">
            Email
          </label>
          <input
            autoComplete="email"
            className={styles.input}
            id="auth-email"
            onChange={(event) => setEmail(event.target.value)}
            required
            type="email"
            value={email}
          />

          <label className={styles.label} htmlFor="auth-password">
            Password
          </label>
          <div className={styles.passwordField}>
            <input
              autoComplete={
                mode === "signup" ? "new-password" : "current-password"
              }
              className={styles.input}
              id="auth-password"
              onChange={(event) => setPassword(event.target.value)}
              required
              type={showPassword ? "text" : "password"}
              value={password}
            />
            <button
              aria-label={showPassword ? "Hide password" : "Show password"}
              aria-pressed={showPassword}
              className={styles.passwordToggle}
              onClick={() => setShowPassword((shown) => !shown)}
              type="button"
            >
              <EyeMark hidden={!showPassword} />
            </button>
          </div>

          {mode === "signup" ? (
            <label className={styles.updatesLabel}>
              <input
                className={styles.checkbox}
                defaultChecked
                type="checkbox"
              />
              <span>I want to receive updates about latest job offers</span>
            </label>
          ) : null}

          <button className={styles.submitButton} disabled={busy} type="submit">
            {busy ? "PLEASE WAIT…" : mode === "signup" ? "SIGN UP" : "SIGN IN"}
          </button>
        </form>

        {mode === "login" ? (
          <a
            className={styles.inlineLink}
            href="#forgot-password"
            onClick={(event) => {
              event.preventDefault();
              showUnavailableMessage("Password recovery");
            }}
          >
            Forgot Password?
          </a>
        ) : (
          <p className={styles.terms}>
            By continuing, you agree to the{" "}
            <a
              href="#terms"
              onClick={(event) => {
                event.preventDefault();
                showUnavailableMessage("Terms of Service");
              }}
            >
              Terms of Service
            </a>{" "}
            and the{" "}
            <a
              href="#privacy"
              onClick={(event) => {
                event.preventDefault();
                showUnavailableMessage("Privacy Policy");
              }}
            >
              Privacy Policy
            </a>
          </p>
        )}

        {error ? (
          <p className={styles.error} role="alert">
            {error}
          </p>
        ) : null}
        {notice ? (
          <p className={styles.notice} role="status">
            {notice}
          </p>
        ) : null}

        <div aria-hidden="true" className={styles.lowerDivider} />
        <p className={styles.switchMode}>
          {mode === "signup" ? "Already a member? " : "Not a member? "}
          <button
            className={styles.inlineLink}
            onClick={() =>
              onSwitchMode(mode === "signup" ? "login" : "signup")
            }
            type="button"
          >
            {mode === "signup" ? "Sign in now" : "Sign up now"}
          </button>
        </p>
      </div>
    </div>,
    document.body,
  );
}

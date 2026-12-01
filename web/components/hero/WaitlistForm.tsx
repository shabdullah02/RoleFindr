"use client";

import { FormEvent, useEffect, useRef, useState } from "react";
import { isValidEmail } from "@/lib/email";
import styles from "./WaitlistForm.module.css";

type FormStatus = "idle" | "loading" | "success" | "error";

const SUCCESS_MESSAGE = "You're on the waitlist.";
const ERROR_MESSAGE = "We couldn't add you right now. Please try again.";

export default function WaitlistForm() {
  const [email, setEmail] = useState("");
  const [status, setStatus] = useState<FormStatus>("idle");
  const [message, setMessage] = useState("");
  const resetTimeout = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (resetTimeout.current !== null) {
        window.clearTimeout(resetTimeout.current);
      }
    },
    [],
  );

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (status === "loading" || status === "success") {
      return;
    }

    if (resetTimeout.current !== null) {
      window.clearTimeout(resetTimeout.current);
      resetTimeout.current = null;
    }

    const normalizedEmail = email.trim();
    if (!isValidEmail(normalizedEmail)) {
      setStatus("error");
      setMessage("Please enter a valid email address.");
      return;
    }

    setStatus("loading");
    setMessage("");

    try {
      const response = await fetch("/api/waitlist", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: normalizedEmail }),
        credentials: "omit",
      });

      if (!response.ok) {
        setStatus("error");
        setMessage(ERROR_MESSAGE);
        return;
      }

      setEmail("");
      setStatus("success");
      setMessage(SUCCESS_MESSAGE);
      resetTimeout.current = window.setTimeout(() => {
        resetTimeout.current = null;
        setStatus("idle");
        setMessage("");
      }, 5000);
    } catch {
      setStatus("error");
      setMessage(ERROR_MESSAGE);
    }
  }

  function handleEmailChange(value: string) {
    setEmail(value);
    if (status === "error") {
      setStatus("idle");
      setMessage("");
    }
  }

  const isPending = status === "loading" || status === "success";

  return (
    <div className={styles.container}>
      <form className={styles.form} noValidate onSubmit={handleSubmit}>
        <label className={styles.visuallyHidden} htmlFor="waitlist-email">
          Email address
        </label>
        <input
          autoComplete="email"
          className={styles.input}
          disabled={isPending}
          id="waitlist-email"
          onChange={(event) => handleEmailChange(event.target.value)}
          placeholder="you@example.com"
          type="email"
          value={email}
        />
        <button
          className={styles.button}
          disabled={isPending}
          type="submit"
        >
          {status === "loading"
            ? "Joining…"
            : status === "success"
              ? "You're on the waitlist"
              : "Join the waitlist"}
        </button>
      </form>
      <p
        aria-live="polite"
        className={status === "error" ? styles.error : styles.status}
        role="status"
      >
        {status === "error" ? (
          <svg
            aria-hidden="true"
            className={styles.errorIcon}
            fill="none"
            focusable="false"
            stroke="currentColor"
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth="1.5"
            viewBox="0 0 16 16"
          >
            <circle cx="8" cy="8" r="6.25" />
            <path d="M8 4.5v4M8 11.5h.01" />
          </svg>
        ) : null}
        <span>{message}</span>
      </p>
    </div>
  );
}

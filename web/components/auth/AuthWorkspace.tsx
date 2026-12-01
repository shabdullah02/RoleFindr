"use client";

import { FormEvent, useEffect, useRef, useState } from "react";
import Link from "next/link";

import { apiRequest, ApiError } from "@/lib/api";
import styles from "./AuthWorkspace.module.css";

const AUTH_BASE = "/api/auth/browser/v1/auth";
const POLL_INTERVAL_MS = 1500;

type AuthUser = {
  email?: string;
};

type AuthResponse = {
  status: number;
  data?: {
    user?: AuthUser;
  };
  meta?: {
    is_authenticated?: boolean;
  };
};

type UploadResponse = {
  id: number;
  status: "pending" | "parsing" | "parsed" | "failed";
  error?: string;
  parsed_json?: Record<string, unknown>;
};

type MasterResponse = {
  version: number;
};

type Mode = "login" | "signup";
type UploadStatus = UploadResponse["status"] | "idle" | "saved";
type Props = {
  initialMode?: Mode;
  authOnly?: boolean;
};

function messageFrom(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 401) {
      return "Check your email to finish account verification, then log in.";
    }
    return error.message;
  }
  return error instanceof Error ? error.message : "Something went wrong.";
}

export default function AuthWorkspace({
  initialMode = "signup",
  authOnly = false,
}: Props) {
  const [authStatus, setAuthStatus] = useState<
    "checking" | "signed-out" | "signed-in"
  >("checking");
  const [user, setUser] = useState<AuthUser | null>(null);
  const [mode, setMode] = useState<Mode>(initialMode);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [uploadId, setUploadId] = useState<number | null>(null);
  const [uploadStatus, setUploadStatus] = useState<UploadStatus>("idle");
  const [draft, setDraft] = useState("");
  const [savedVersion, setSavedVersion] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const fileInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let active = true;
    apiRequest<AuthResponse>(`${AUTH_BASE}/session`, {
      acceptedStatuses: [401],
    })
      .then(({ status, body }) => {
        if (!active) {
          return;
        }
        const signedIn = status === 200 && body.meta?.is_authenticated === true;
        setUser(signedIn ? body.data?.user ?? null : null);
        setAuthStatus(signedIn ? "signed-in" : "signed-out");
      })
      .catch((reason: unknown) => {
        if (active) {
          setAuthStatus("signed-out");
          setError(messageFrom(reason));
        }
      });

    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (
      uploadId === null ||
      (uploadStatus !== "pending" && uploadStatus !== "parsing")
    ) {
      return;
    }

    let checking = false;
    const interval = window.setInterval(async () => {
      if (checking) {
        return;
      }
      checking = true;
      try {
        const { body } = await apiRequest<UploadResponse>(
          `/api/resume/upload/${uploadId}`,
        );
        setUploadStatus(body.status);
        if (body.status === "parsed") {
          setDraft(JSON.stringify(body.parsed_json ?? {}, null, 2));
          setError("");
        } else if (body.status === "failed") {
          setError(body.error || "Resume parsing failed. Please try another file.");
        }
      } catch (reason: unknown) {
        setError(messageFrom(reason));
      } finally {
        checking = false;
      }
    }, POLL_INTERVAL_MS);

    return () => window.clearInterval(interval);
  }, [uploadId, uploadStatus]);

  async function submitAuth(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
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
        setUser(body.data?.user ?? { email });
        setAuthStatus("signed-in");
        setPassword("");
        return;
      }
      setError(
        mode === "signup"
          ? "Your account may need email verification. Check your inbox, then log in."
          : "Authentication requires another step. Check your credentials and account status.",
      );
    } catch (reason: unknown) {
      setError(messageFrom(reason));
    } finally {
      setBusy(false);
    }
  }

  async function logout() {
    setBusy(true);
    setError("");
    try {
      await apiRequest<AuthResponse>(`${AUTH_BASE}/session`, {
        method: "DELETE",
        acceptedStatuses: [401],
      });
      setUser(null);
      setAuthStatus("signed-out");
      setUploadId(null);
      setUploadStatus("idle");
      setDraft("");
      setSavedVersion(null);
      setMode("login");
    } catch (reason: unknown) {
      setError(messageFrom(reason));
    } finally {
      setBusy(false);
    }
  }

  async function uploadResume(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const file = fileInput.current?.files?.[0];
    if (!file) {
      setError("Choose a PDF or DOCX resume first.");
      return;
    }

    setBusy(true);
    setError("");
    setDraft("");
    setSavedVersion(null);
    try {
      const formData = new FormData();
      formData.append("file", file);
      const { body } = await apiRequest<UploadResponse>("/api/resume/upload", {
        method: "POST",
        body: formData,
      });
      setUploadId(body.id);
      setUploadStatus(body.status);
    } catch (reason: unknown) {
      setError(messageFrom(reason));
    } finally {
      setBusy(false);
    }
  }

  async function saveReviewedResume(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (uploadId === null) {
      setError("Upload and review a resume before saving.");
      return;
    }

    let jsonResume: unknown;
    try {
      jsonResume = JSON.parse(draft);
    } catch {
      setError("The resume must be valid JSON. Correct it before saving.");
      return;
    }
    if (
      typeof jsonResume !== "object" ||
      jsonResume === null ||
      Array.isArray(jsonResume) ||
      typeof (jsonResume as Record<string, unknown>).basics !== "object"
    ) {
      setError("The resume must be a JSON object with a basics object.");
      return;
    }

    setBusy(true);
    setError("");
    try {
      const { body } = await apiRequest<MasterResponse>("/api/resume/master", {
        method: "PUT",
        body: JSON.stringify({
          json_resume: jsonResume,
          upload_id: uploadId,
        }),
      });
      setSavedVersion(body.version);
      setUploadStatus("saved");
    } catch (reason: unknown) {
      setError(messageFrom(reason));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section
      aria-label={authOnly ? "Account access" : "Account and resume"}
      className={styles.workspace}
    >
      {authStatus === "checking" ? (
        <p className={styles.status} role="status">
          Checking your session…
        </p>
      ) : null}

      {authStatus === "signed-out" ? (
        <div className={styles.authPanel}>
          <div className={styles.tabs} aria-label="Account action">
            <button
              aria-pressed={mode === "signup"}
              className={styles.tab}
              onClick={() => {
                setMode("signup");
                setError("");
              }}
              type="button"
            >
              Sign up
            </button>
            <button
              aria-pressed={mode === "login"}
              className={styles.tab}
              onClick={() => {
                setMode("login");
                setError("");
              }}
              type="button"
            >
              Log in
            </button>
          </div>
          <form className={styles.form} onSubmit={submitAuth}>
            <label className={styles.label} htmlFor="account-email">
              Email
            </label>
            <input
              autoComplete="email"
              className={styles.input}
              id="account-email"
              onChange={(event) => setEmail(event.target.value)}
              required
              type="email"
              value={email}
            />
            <label className={styles.label} htmlFor="account-password">
              Password
            </label>
            <input
              autoComplete={
                mode === "signup" ? "new-password" : "current-password"
              }
              className={styles.input}
              id="account-password"
              onChange={(event) => setPassword(event.target.value)}
              required
              type="password"
              value={password}
            />
            <button className={styles.primaryButton} disabled={busy} type="submit">
              {busy ? "Please wait…" : mode === "signup" ? "Create account" : "Log in"}
            </button>
          </form>
        </div>
      ) : null}

      {authStatus === "signed-in" ? (
        authOnly ? (
          <div className={styles.accountPanel}>
            <p className={styles.status}>You’re signed in.</p>
            <Link className={styles.primaryButton} href="/app">
              Open app
            </Link>
          </div>
        ) : (
          <div className={styles.accountPanel}>
            <div className={styles.accountHeader}>
              <p className={styles.accountIdentity}>
                {user?.email
                  ? `Signed in as ${user.email}`
                  : "You’re signed in"}
              </p>
              <button
                className={styles.secondaryButton}
                disabled={busy}
                onClick={logout}
                type="button"
              >
                Log out
              </button>
            </div>

            {uploadStatus === "idle" ||
            uploadStatus === "failed" ||
            uploadStatus === "saved" ? (
              <form className={styles.uploadForm} onSubmit={uploadResume}>
                <label className={styles.label} htmlFor="resume-file">
                  Resume (PDF or DOCX, up to 5 MB)
                </label>
                <input
                  accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                  className={styles.fileInput}
                  id="resume-file"
                  ref={fileInput}
                  required
                  type="file"
                />
                <button
                  className={styles.primaryButton}
                  disabled={busy}
                  type="submit"
                >
                  {busy ? "Uploading…" : "Upload resume"}
                </button>
              </form>
            ) : null}

            {uploadStatus === "pending" || uploadStatus === "parsing" ? (
              <p className={styles.status} role="status">
                {uploadStatus === "pending"
                  ? "Resume uploaded. Waiting to parse…"
                  : "Parsing your resume…"}
              </p>
            ) : null}

            {uploadStatus === "parsed" ? (
              <form className={styles.reviewForm} onSubmit={saveReviewedResume}>
                <label className={styles.label} htmlFor="resume-review">
                  Review and edit your parsed resume (JSON)
                </label>
                <textarea
                  className={styles.editor}
                  id="resume-review"
                  onChange={(event) => setDraft(event.target.value)}
                  spellCheck={false}
                  value={draft}
                />
                <button
                  className={styles.primaryButton}
                  disabled={busy}
                  type="submit"
                >
                  {busy ? "Saving…" : "Save reviewed resume"}
                </button>
              </form>
            ) : null}

            {uploadStatus === "saved" ? (
              <p className={styles.status} role="status">
                Reviewed resume saved as version {savedVersion}.
              </p>
            ) : null}
          </div>
        )
      ) : null}

      {error ? (
        <p className={styles.error} role="alert">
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
          <span>{error}</span>
        </p>
      ) : null}
    </section>
  );
}

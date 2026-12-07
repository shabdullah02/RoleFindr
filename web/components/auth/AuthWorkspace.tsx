"use client";

import { FormEvent, useEffect, useRef, useState } from "react";
import { apiRequest, ApiError } from "@/lib/api";
import JobWorkspace from "@/components/app/JobWorkspace";
import { useAuthModal } from "./AuthModalContext";
import {
  useAuthSession,
  useAuthSessionActions,
  useAuthSessionUser,
} from "./AuthSessionProvider";
import styles from "./AuthWorkspace.module.css";

const POLL_INTERVAL_MS = 1500;

type UploadResponse = {
  id: number;
  status: "pending" | "parsing" | "parsed" | "failed";
  error?: string;
  parsed_json?: Record<string, unknown>;
};

type MasterResponse = {
  version: number;
  json_resume: Record<string, unknown>;
};

type UploadStatus = UploadResponse["status"] | "idle" | "saved";
type ResumePart = Record<string, unknown>;
type ResumeDraft = {
  [key: string]: unknown;
  basics: ResumePart;
  work: ResumePart[];
  education: ResumePart[];
  skills: ResumePart[];
};

function recordValue(value: unknown): ResumePart {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return {};
  }
  return value as ResumePart;
}

function listValue(value: unknown): ResumePart[] {
  return Array.isArray(value)
    ? value.filter(
        (item): item is ResumePart =>
          typeof item === "object" && item !== null && !Array.isArray(item),
      )
    : [];
}

function resumeValue(value: unknown): ResumeDraft {
  const source = recordValue(value);
  return {
    ...source,
    basics: recordValue(source.basics),
    work: listValue(source.work),
    education: listValue(source.education),
    skills: listValue(source.skills),
  };
}

function textValue(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function listText(value: unknown): string {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string").join("\n")
    : "";
}

function messageFrom(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 401) {
      return "Check your email to finish account verification, then log in.";
    }
    return error.message;
  }
  return error instanceof Error ? error.message : "Something went wrong.";
}

export default function AuthWorkspace() {
  const authStatus = useAuthSession();
  const user = useAuthSessionUser();
  const { setSignedOut } = useAuthSessionActions();
  const { openAuth } = useAuthModal();
  const [uploadId, setUploadId] = useState<number | null>(null);
  const [uploadStatus, setUploadStatus] = useState<UploadStatus>("idle");
  const [reviewDraft, setReviewDraft] = useState<ResumeDraft | null>(null);
  const [advancedMode, setAdvancedMode] = useState(false);
  const [advancedDraft, setAdvancedDraft] = useState("");
  const [savedResume, setSavedResume] = useState<MasterResponse | null>(null);
  const [masterLoading, setMasterLoading] = useState(false);
  const [masterMissing, setMasterMissing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const fileInput = useRef<HTMLInputElement>(null);
  const promptedForAuth = useRef(false);

  useEffect(() => {
    if (authStatus !== "signed-in") {
      return;
    }

    let active = true;
    setMasterLoading(true);
    setMasterMissing(false);
    apiRequest<MasterResponse>("/api/resume/master", {
      acceptedStatuses: [404],
    })
      .then(({ status: responseStatus, body }) => {
        if (!active) {
          return;
        }
        if (responseStatus === 404) {
          setSavedResume(null);
          setMasterMissing(true);
          setUploadStatus("idle");
        } else {
          setSavedResume(body);
          setMasterMissing(false);
          setUploadStatus("saved");
        }
      })
      .catch((reason: unknown) => {
        if (active) {
          setError(messageFrom(reason));
        }
      })
      .finally(() => {
        if (active) {
          setMasterLoading(false);
        }
      });

    return () => {
      active = false;
    };
  }, [authStatus]);

  useEffect(() => {
    if (authStatus === "signed-out" && !promptedForAuth.current) {
      promptedForAuth.current = true;
      openAuth("login", null);
    } else if (authStatus === "signed-in") {
      promptedForAuth.current = false;
    }
  }, [authStatus, openAuth]);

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
          setReviewDraft(resumeValue(body.parsed_json));
          setAdvancedMode(false);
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

  async function logout() {
    setBusy(true);
    setError("");
    try {
      await apiRequest<unknown>("/api/auth/browser/v1/auth/session", {
        method: "DELETE",
        acceptedStatuses: [401],
      });
      setSignedOut();
      setUploadId(null);
      setUploadStatus("idle");
      setReviewDraft(null);
      setSavedResume(null);
      setMasterMissing(false);
      setAdvancedMode(false);
      setAdvancedDraft("");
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
    setReviewDraft(null);
    setSavedResume(null);
    setAdvancedMode(false);
    setAdvancedDraft("");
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

    let jsonResume: unknown = reviewDraft;
    if (advancedMode) {
      try {
        jsonResume = JSON.parse(advancedDraft);
      } catch {
        setError("The resume must be valid JSON. Correct it before saving.");
        return;
      }
    }
    if (
      typeof jsonResume !== "object" ||
      jsonResume === null ||
      Array.isArray(jsonResume) ||
      typeof (jsonResume as Record<string, unknown>).basics !== "object" ||
      (jsonResume as Record<string, unknown>).basics === null
    ) {
      setError("The resume must be a JSON object with a basics object.");
      return;
    }

    const reviewedResume = resumeValue(jsonResume);
    setBusy(true);
    setError("");
    try {
      const { body } = await apiRequest<MasterResponse>("/api/resume/master", {
        method: "PUT",
        body: JSON.stringify({
          json_resume: reviewedResume,
          upload_id: uploadId,
        }),
      });
      setSavedResume({ version: body.version, json_resume: reviewedResume });
      setUploadStatus("saved");
      setAdvancedMode(false);
    } catch (reason: unknown) {
      setError(messageFrom(reason));
    } finally {
      setBusy(false);
    }
  }

  function updateBasics(key: string, value: string) {
    setReviewDraft((current) =>
      current
        ? { ...current, basics: { ...current.basics, [key]: value } }
        : current,
    );
  }

  function updateEntry(
    section: "work" | "education" | "skills",
    index: number,
    key: string,
    value: string | string[],
  ) {
    setReviewDraft((current) => {
      if (!current) {
        return current;
      }
      const entries = current[section].map((entry, entryIndex) =>
        entryIndex === index ? { ...entry, [key]: value } : entry,
      );
      return { ...current, [section]: entries };
    });
  }

  function addEntry(section: "work" | "education" | "skills") {
    const emptyEntry: ResumePart =
      section === "work"
        ? { name: "", position: "", startDate: "", endDate: "", summary: "", highlights: [] }
        : section === "education"
          ? { institution: "", studyType: "", area: "", startDate: "", endDate: "", score: "" }
          : { name: "", level: "", keywords: [] };
    setReviewDraft((current) =>
      current ? { ...current, [section]: [...current[section], emptyEntry] } : current,
    );
  }

  function removeEntry(section: "work" | "education" | "skills", index: number) {
    setReviewDraft((current) =>
      current
        ? {
            ...current,
            [section]: current[section].filter((_, entryIndex) => entryIndex !== index),
          }
        : current,
    );
  }

  function toggleAdvanced() {
    if (!advancedMode && reviewDraft) {
      setAdvancedDraft(JSON.stringify(reviewDraft, null, 2));
      setAdvancedMode(true);
      return;
    }
    try {
      setReviewDraft(resumeValue(JSON.parse(advancedDraft)));
      setAdvancedMode(false);
      setError("");
    } catch {
      setError("The resume must be valid JSON before returning to the form.");
    }
  }

  return (
    <section
      aria-label="Account and resume"
      className={styles.workspace}
    >
      {authStatus === "checking" ? (
        <p className={styles.status} role="status">
          Checking your session…
        </p>
      ) : null}

      {authStatus === "unavailable" ? (
        <p className={styles.error} role="alert">
          Unable to check your session. Refresh the page and try again.
        </p>
      ) : null}

      {authStatus === "signed-out" ? (
        <div className={styles.accountPanel}>
          <p className={styles.status}>
            Sign in to access your account and resume workspace.
          </p>
          <button
            className={`${styles.primaryButton} rolefindr-cta`}
            onClick={(event) => openAuth("login", event.currentTarget)}
            type="button"
          >
            Sign in
          </button>
        </div>
      ) : null}

      {authStatus === "signed-in" ? (
        <div className={styles.accountPanel}>
          <div className={styles.accountHeader}>
            <p className={styles.accountIdentity}>
              {user?.email
                ? `Signed in as ${user.email}`
                : "You’re signed in"}
            </p>
            {!savedResume ? (
              <button
                className={styles.secondaryButton}
                disabled={busy}
                onClick={logout}
                type="button"
              >
                Log out
              </button>
            ) : null}
          </div>

          {masterLoading ? (
            <p className={styles.status} role="status">Loading your resume…</p>
          ) : null}

          {!masterLoading && savedResume ? (
            <JobWorkspace onLogout={() => void logout()} />
          ) : null}

          {!masterLoading && masterMissing && (uploadStatus === "idle" ||
          uploadStatus === "failed" ||
          uploadStatus === "saved") ? (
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

          {masterMissing && (uploadStatus === "pending" || uploadStatus === "parsing") ? (
            <p className={styles.status} role="status">
              {uploadStatus === "pending"
                ? "Resume uploaded. Waiting to parse…"
                : "Parsing your resume…"}
            </p>
          ) : null}

          {!masterLoading && masterMissing && uploadStatus === "parsed" && reviewDraft ? (
            <form className={styles.reviewForm} onSubmit={saveReviewedResume}>
              {!advancedMode ? (
                <>
                  <fieldset className={styles.reviewSection}>
                    <legend>Basics</legend>
                    {(["name", "label", "email", "phone"] as const).map((field) => (
                      <label className={styles.label} key={field}>
                        {field === "label" ? "Professional title" : field[0].toUpperCase() + field.slice(1)}
                        <input
                          className={styles.editor}
                          onChange={(event) => updateBasics(field, event.target.value)}
                          value={textValue(reviewDraft.basics[field])}
                        />
                      </label>
                    ))}
                    <label className={styles.label}>
                      Summary
                      <textarea
                        className={styles.editor}
                        onChange={(event) => updateBasics("summary", event.target.value)}
                        rows={4}
                        value={textValue(reviewDraft.basics.summary)}
                      />
                    </label>
                  </fieldset>

                  <fieldset className={styles.reviewSection}>
                    <legend>Work experience</legend>
                    {reviewDraft.work.map((entry, index) => (
                      <div className={styles.reviewEntry} key={`work-${index}`}>
                        {(["position", "name", "startDate", "endDate"] as const).map((field) => (
                          <label className={styles.label} key={field}>
                            {field === "name" ? "Employer" : field === "position" ? "Job title" : field === "startDate" ? "Start date" : "End date"}
                            <input
                              className={styles.editor}
                              onChange={(event) => updateEntry("work", index, field, event.target.value)}
                              value={textValue(entry[field])}
                            />
                          </label>
                        ))}
                        <label className={styles.label}>
                          Summary
                          <textarea
                            className={styles.editor}
                            onChange={(event) => updateEntry("work", index, "summary", event.target.value)}
                            rows={3}
                            value={textValue(entry.summary)}
                          />
                        </label>
                        <label className={styles.label}>
                          Highlights <span>One per line</span>
                          <textarea
                            className={styles.editor}
                            onChange={(event) => updateEntry("work", index, "highlights", event.target.value.split("\n").filter(Boolean))}
                            rows={3}
                            value={listText(entry.highlights)}
                          />
                        </label>
                        <button className={styles.secondaryButton} onClick={() => removeEntry("work", index)} type="button">
                          Remove work entry
                        </button>
                      </div>
                    ))}
                    <button className={styles.secondaryButton} onClick={() => addEntry("work")} type="button">
                      Add work experience
                    </button>
                  </fieldset>

                  <fieldset className={styles.reviewSection}>
                    <legend>Education</legend>
                    {reviewDraft.education.map((entry, index) => (
                      <div className={styles.reviewEntry} key={`education-${index}`}>
                        {(["institution", "studyType", "area", "startDate", "endDate", "score"] as const).map((field) => (
                          <label className={styles.label} key={field}>
                            {field === "studyType" ? "Degree" : field === "area" ? "Field of study" : field === "institution" ? "Institution" : field === "startDate" ? "Start date" : field === "endDate" ? "End date" : "Score"}
                            <input
                              className={styles.editor}
                              onChange={(event) => updateEntry("education", index, field, event.target.value)}
                              value={textValue(entry[field])}
                            />
                          </label>
                        ))}
                        <button className={styles.secondaryButton} onClick={() => removeEntry("education", index)} type="button">
                          Remove education entry
                        </button>
                      </div>
                    ))}
                    <button className={styles.secondaryButton} onClick={() => addEntry("education")} type="button">
                      Add education
                    </button>
                  </fieldset>

                  <fieldset className={styles.reviewSection}>
                    <legend>Skills</legend>
                    {reviewDraft.skills.map((entry, index) => (
                      <div className={styles.reviewEntry} key={`skill-${index}`}>
                        <label className={styles.label}>
                          Skill
                          <input
                            className={styles.editor}
                            onChange={(event) => updateEntry("skills", index, "name", event.target.value)}
                            value={textValue(entry.name)}
                          />
                        </label>
                        <label className={styles.label}>
                          Level
                          <input
                            className={styles.editor}
                            onChange={(event) => updateEntry("skills", index, "level", event.target.value)}
                            value={textValue(entry.level)}
                          />
                        </label>
                        <label className={styles.label}>
                          Keywords <span>One per line</span>
                          <textarea
                            className={styles.editor}
                            onChange={(event) => updateEntry("skills", index, "keywords", event.target.value.split("\n").filter(Boolean))}
                            rows={2}
                            value={listText(entry.keywords)}
                          />
                        </label>
                        <button className={styles.secondaryButton} onClick={() => removeEntry("skills", index)} type="button">
                          Remove skill
                        </button>
                      </div>
                    ))}
                    <button className={styles.secondaryButton} onClick={() => addEntry("skills")} type="button">
                      Add skill
                    </button>
                  </fieldset>
                </>
              ) : (
                <label className={styles.label} htmlFor="resume-review">
                  Advanced JSON
                  <textarea
                    className={styles.editor}
                    id="resume-review"
                    onChange={(event) => setAdvancedDraft(event.target.value)}
                    spellCheck={false}
                    value={advancedDraft}
                  />
                </label>
              )}
              <button
                className={styles.secondaryButton}
                onClick={toggleAdvanced}
                type="button"
              >
                {advancedMode ? "Return to form" : "Advanced JSON"}
              </button>
              <button
                className={styles.primaryButton}
                disabled={busy}
                type="submit"
              >
                {busy ? "Saving…" : "Save reviewed resume"}
              </button>
            </form>
          ) : null}

        </div>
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

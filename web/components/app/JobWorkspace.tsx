"use client";

import { FormEvent, useCallback, useEffect, useState } from "react";
import { ApiError, apiRequest } from "@/lib/api";
import styles from "./JobWorkspace.module.css";

type Preferences = {
  titles: string[];
  locations: string[];
  remote_pref: "any" | "remote_only" | "onsite_only";
  blocklist: string[];
  score_threshold: number;
  salary_floor?: number | null;
  work_auth?: string;
  notice_period?: string;
  links?: Record<string, unknown>;
};

type Job = {
  title: string;
  company_name: string;
  location: string;
  remote: boolean;
  url: string;
  apply_url: string;
  posted_at: string | null;
};

type Application = {
  id: number;
  status: string;
  job: Job;
  score: number | null;
  matched_skills: string[];
  gaps: string[];
  rationale: string;
  tailoring_status?: "none" | "running" | "done" | "failed";
  claims_check_flags?: string[];
};

type InboxResponse = {
  results: Application[];
};

type Search = {
  id: number;
  status: "pending" | "running" | "completed" | "failed";
  error?: string;
  result_job_ids?: number[];
};

type SearchRequest = {
  query: string;
  location: string;
  remote_pref: Preferences["remote_pref"];
  titles: string[];
  blocklist: string[];
};

const POLL_INTERVAL_MS = 1500;

function messageFrom(error: unknown): string {
  return error instanceof Error ? error.message : "Something went wrong.";
}

function lines(value: string): string[] {
  return value
    .split(/\n|,/)
    .map((item) => item.trim())
    .filter(Boolean);
}

function searchError(message: string): string {
  const normalized = message.toLowerCase();
  if (normalized.includes("linkedin blocked")) {
    return "LinkedIn is temporarily blocking job searches. Please try again later.";
  }
  if (normalized.includes("no matching") || normalized.includes("no results")) {
    return "The search completed, but no matching jobs were found.";
  }
  return message;
}

export default function JobWorkspace({
  onLogout,
}: {
  onLogout: () => void;
}) {
  const [tab, setTab] = useState<"Find jobs" | "Inbox" | "Preferences">(
    "Find jobs",
  );
  const [preferences, setPreferences] = useState<Preferences | null>(null);
  const [titles, setTitles] = useState("");
  const [locations, setLocations] = useState("");
  const [blocklist, setBlocklist] = useState("");
  const [remotePref, setRemotePref] =
    useState<Preferences["remote_pref"]>("any");
  const [scoreThreshold, setScoreThreshold] = useState(70);
  const [preferencesLoading, setPreferencesLoading] = useState(true);
  const [preferencesSaving, setPreferencesSaving] = useState(false);
  const [preferencesError, setPreferencesError] = useState("");
  const [preferencesMessage, setPreferencesMessage] = useState("");
  const [searchTitle, setSearchTitle] = useState("");
  const [searchLocation, setSearchLocation] = useState("");
  const [searchRemotePref, setSearchRemotePref] =
    useState<Preferences["remote_pref"]>("any");
  const [search, setSearch] = useState<Search | null>(null);
  const [searching, setSearching] = useState(false);
  const [searchErrorMessage, setSearchErrorMessage] = useState("");
  const [inbox, setInbox] = useState<Application[]>([]);
  const [approved, setApproved] = useState<Application[]>([]);
  const [inboxLoading, setInboxLoading] = useState(true);
  const [inboxError, setInboxError] = useState("");
  const [actionError, setActionError] = useState("");
  const [busyApplicationId, setBusyApplicationId] = useState<number | null>(
    null,
  );

  const refreshInbox = useCallback(async () => {
    setInboxLoading(true);
    setInboxError("");
    try {
      const { body } = await apiRequest<InboxResponse>("/api/inbox");
      setInbox(body.results);
    } catch (reason: unknown) {
      setInboxError(messageFrom(reason));
    } finally {
      setInboxLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    async function loadPreferences() {
      try {
        const { body } = await apiRequest<Preferences>("/api/preferences");
        if (!active) {
          return;
        }
        setPreferences(body);
        setTitles(body.titles.join("\n"));
        setLocations(body.locations.join("\n"));
        setBlocklist(body.blocklist.join("\n"));
        setRemotePref(body.remote_pref);
        setScoreThreshold(body.score_threshold);
        setSearchTitle(body.titles[0] ?? "");
        setSearchLocation(body.locations[0] ?? "");
        setSearchRemotePref(body.remote_pref);
      } catch (reason: unknown) {
        if (active) {
          setPreferencesError(messageFrom(reason));
        }
      } finally {
        if (active) {
          setPreferencesLoading(false);
        }
      }
    }

    void loadPreferences();
    void refreshInbox();
    return () => {
      active = false;
    };
  }, [refreshInbox]);

  useEffect(() => {
    if (!search || (search.status !== "pending" && search.status !== "running")) {
      return;
    }
    let active = true;
    let checking = false;
    const interval = window.setInterval(async () => {
      if (checking) {
        return;
      }
      checking = true;
      try {
        const { body } = await apiRequest<Search>(
          `/api/jobs/search/${search.id}`,
        );
        if (active) {
          setSearch(body);
          if (body.status === "completed" || body.status === "failed") {
            if (body.status === "completed") {
              void refreshInbox();
            }
          }
        }
      } catch (reason: unknown) {
        if (active) {
          setSearchErrorMessage(messageFrom(reason));
        }
      } finally {
        checking = false;
      }
    }, POLL_INTERVAL_MS);
    return () => {
      active = false;
      window.clearInterval(interval);
    };
  }, [refreshInbox, search]);

  useEffect(() => {
    const running = approved.filter(
      (application) => application.tailoring_status === "running",
    );
    if (running.length === 0) {
      return;
    }
    let active = true;
    const interval = window.setInterval(() => {
      for (const application of running) {
        void apiRequest<Application>(`/api/applications/${application.id}`)
          .then(({ body }) => {
            if (active) {
              setApproved((current) =>
                current.map((item) => (item.id === body.id ? body : item)),
              );
            }
          })
          .catch((reason: unknown) => {
            if (active) {
              setActionError(messageFrom(reason));
            }
          });
      }
    }, POLL_INTERVAL_MS);
    return () => {
      active = false;
      window.clearInterval(interval);
    };
  }, [approved]);

  async function savePreferences(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!preferences) {
      return;
    }
    setPreferencesSaving(true);
    setPreferencesError("");
    setPreferencesMessage("");
    try {
      const payload = {
        ...preferences,
        titles: lines(titles),
        locations: lines(locations),
        blocklist: lines(blocklist),
        remote_pref: remotePref,
        score_threshold: scoreThreshold,
      };
      const { body } = await apiRequest<Preferences>("/api/preferences", {
        method: "PUT",
        body: JSON.stringify(payload),
      });
      setPreferences(body);
      setPreferencesMessage("Preferences saved.");
      setSearchTitle(body.titles[0] ?? "");
      setSearchLocation(body.locations[0] ?? "");
      setSearchRemotePref(body.remote_pref);
    } catch (reason: unknown) {
      setPreferencesError(messageFrom(reason));
    } finally {
      setPreferencesSaving(false);
    }
  }

  async function startSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSearching(true);
    setSearchErrorMessage("");
    setSearch(null);
    const searchTitles = lines(searchTitle);
    const body: SearchRequest = {
      query: searchTitles[0] ?? "",
      location: searchLocation.trim(),
      remote_pref: searchRemotePref,
      titles: searchTitles,
      blocklist: lines(blocklist),
    };
    try {
      const { body: created } = await apiRequest<Search>("/api/jobs/search", {
        method: "POST",
        body: JSON.stringify(body),
      });
      setSearch(created);
    } catch (reason: unknown) {
      const message =
        reason instanceof ApiError
          ? searchError(reason.message)
          : messageFrom(reason);
      setSearchErrorMessage(message);
    } finally {
      setSearching(false);
    }
  }

  async function transitionApplication(
    application: Application,
    action: "approve" | "reject",
  ) {
    setBusyApplicationId(application.id);
    setActionError("");
    try {
      const { body } = await apiRequest<Application>(
        `/api/applications/${application.id}/${action}`,
        { method: "POST", body: JSON.stringify({}) },
      );
      setInbox((current) => current.filter((item) => item.id !== application.id));
      if (action === "approve") {
        const approvedApplication = {
          ...application,
          ...body,
          tailoring_status: "running" as const,
        };
        setApproved((current) => [approvedApplication, ...current]);
        const { body: detail } = await apiRequest<Application>(
          `/api/applications/${application.id}`,
        );
        setApproved((current) =>
          current.map((item) => (item.id === detail.id ? detail : item)),
        );
      }
    } catch (reason: unknown) {
      setActionError(messageFrom(reason));
    } finally {
      setBusyApplicationId(null);
    }
  }

  function renderApplication(application: Application, isApproved = false) {
    return (
      <article className={styles.jobCard} key={application.id}>
        <div className={styles.jobHeading}>
          <div>
            <h3>{application.job.title}</h3>
            <p className={styles.jobMeta}>
              {application.job.company_name}
              {application.job.location ? ` · ${application.job.location}` : ""}
              {application.job.remote ? " · Remote" : ""}
            </p>
          </div>
          <p className={styles.score}>
            {application.score === null ? "Not scored" : `${application.score}% match`}
          </p>
        </div>
        <a
          className={styles.jobLink}
          href={application.job.url}
          rel="noopener noreferrer"
          target="_blank"
        >
          View job
        </a>
        {application.matched_skills.length > 0 ? (
          <p className={styles.detail}>
            <strong>Matched skills:</strong> {application.matched_skills.join(", ")}
          </p>
        ) : null}
        {application.gaps.length > 0 ? (
          <p className={styles.detail}>
            <strong>Gaps:</strong> {application.gaps.join(", ")}
          </p>
        ) : null}
        {application.rationale ? (
          <p className={styles.rationale}>{application.rationale}</p>
        ) : null}
        {isApproved ? (
          <div className={styles.tailoringStatus} role="status">
            Tailoring status: {application.tailoring_status ?? "none"}
            {application.claims_check_flags?.length ? (
              <ul>
                {application.claims_check_flags.map((flag, index) => (
                  <li key={`${application.id}-flag-${index}`}>{flag}</li>
                ))}
              </ul>
            ) : null}
          </div>
        ) : (
          <div className={styles.actions}>
            <button
              className={`${styles.button} ${styles.primaryButton} rolefindr-cta`}
              disabled={busyApplicationId === application.id}
              onClick={() => void transitionApplication(application, "approve")}
              type="button"
            >
              Approve
            </button>
            <button
              className={`${styles.button} ${styles.secondaryButton}`}
              disabled={busyApplicationId === application.id}
              onClick={() => void transitionApplication(application, "reject")}
              type="button"
            >
              Reject
            </button>
          </div>
        )}
      </article>
    );
  }

  return (
    <section className={styles.workspace} aria-label="Job search workspace">
      <div className={styles.tabList} role="tablist" aria-label="Workspace sections">
        {(["Find jobs", "Inbox", "Preferences"] as const).map((label) => (
          <button
            aria-selected={tab === label}
            className={tab === label ? styles.activeTab : styles.tab}
            id={`tab-${label.toLowerCase().replace(" ", "-")}`}
            key={label}
            onClick={() => setTab(label)}
            role="tab"
            type="button"
          >
            {label}
          </button>
        ))}
      </div>

      {tab === "Find jobs" ? (
        <section
          aria-labelledby="tab-find-jobs"
          className={styles.panel}
          role="tabpanel"
        >
          <h2>Find jobs</h2>
          <p className={styles.intro}>
            Search roles using your saved preferences.
          </p>
          <form className={styles.form} onSubmit={startSearch}>
            <label>
              Job titles
              <textarea
                onChange={(event) => setSearchTitle(event.target.value)}
                required
                rows={2}
                value={searchTitle}
              />
            </label>
            <label>
              Location
              <input
                onChange={(event) => setSearchLocation(event.target.value)}
                value={searchLocation}
              />
            </label>
            <label>
              Remote preference
              <select
                onChange={(event) =>
                  setSearchRemotePref(
                    event.target.value as Preferences["remote_pref"],
                  )
                }
                value={searchRemotePref}
              >
                <option value="any">Any</option>
                <option value="remote_only">Remote only</option>
                <option value="onsite_only">On-site only</option>
              </select>
            </label>
            <button
              className={`${styles.button} ${styles.primaryButton} rolefindr-cta`}
              disabled={searching || !searchTitle.trim()}
              type="submit"
            >
              {searching ? "Starting search…" : "Find jobs"}
            </button>
          </form>
          {searchErrorMessage ? (
            <p className={styles.message} role="alert">
              {searchErrorMessage}
            </p>
          ) : null}
          {search ? (
            <div className={styles.searchStatus} role="status">
              <strong>Search {search.status}</strong>
              {search.status === "pending" || search.status === "running" ? (
                <p>
                  {search.status === "pending"
                    ? "Your search is queued."
                    : "Searching for matching jobs…"}
                </p>
              ) : null}
              {search.status === "completed" &&
              (search.result_job_ids?.length ?? 0) === 0 ? (
                <p>The search completed, but no matching jobs were found.</p>
              ) : null}
              {search.status === "completed" &&
              (search.result_job_ids?.length ?? 0) > 0 ? (
                <p>
                  Found {search.result_job_ids?.length} matching jobs. Check your inbox.
                </p>
              ) : null}
              {search.status === "failed" && search.error ? (
                <p>{searchError(search.error)}</p>
              ) : null}
            </div>
          ) : null}
        </section>
      ) : null}

      {tab === "Inbox" ? (
        <section
          aria-labelledby="tab-inbox"
          className={styles.panel}
          role="tabpanel"
        >
          <h2>Inbox</h2>
          {inboxError ? (
            <div>
              <p className={styles.message} role="alert">{inboxError}</p>
              <button
                className={`${styles.button} ${styles.secondaryButton}`}
                onClick={() => void refreshInbox()}
                type="button"
              >
                Try again
              </button>
            </div>
          ) : null}
          {actionError ? (
            <p className={styles.message} role="alert">{actionError}</p>
          ) : null}
          {inboxLoading ? <p role="status">Loading your inbox…</p> : null}
          {!inboxLoading && !inboxError && inbox.length === 0 ? (
            <p className={styles.empty}>No jobs in your inbox yet. Start a search to find matches.</p>
          ) : null}
          <div className={styles.jobList}>
            {inbox.map((application) => renderApplication(application))}
            {approved.map((application) =>
              renderApplication(application, true),
            )}
          </div>
        </section>
      ) : null}

      {tab === "Preferences" ? (
        <section
          aria-labelledby="tab-preferences"
          className={styles.panel}
          role="tabpanel"
        >
          <h2>Preferences</h2>
          {preferencesLoading ? <p role="status">Loading preferences…</p> : null}
          {preferencesError ? (
            <p className={styles.message} role="alert">{preferencesError}</p>
          ) : null}
          {!preferencesLoading && preferences ? (
            <form className={styles.form} onSubmit={savePreferences}>
              <label>
                Job titles <span>One per line</span>
                <textarea
                  onChange={(event) => setTitles(event.target.value)}
                  rows={3}
                  value={titles}
                />
              </label>
              <label>
                Locations <span>One per line</span>
                <textarea
                  onChange={(event) => setLocations(event.target.value)}
                  rows={3}
                  value={locations}
                />
              </label>
              <label>
                Remote preference
                <select
                  onChange={(event) =>
                    setRemotePref(event.target.value as Preferences["remote_pref"])
                  }
                  value={remotePref}
                >
                  <option value="any">Any</option>
                  <option value="remote_only">Remote only</option>
                  <option value="onsite_only">On-site only</option>
                </select>
              </label>
              <label>
                Blocklist <span>Company or keyword, one per line</span>
                <textarea
                  onChange={(event) => setBlocklist(event.target.value)}
                  rows={3}
                  value={blocklist}
                />
              </label>
              <label>
                Minimum match score
                <input
                  max={100}
                  min={0}
                  onChange={(event) =>
                    setScoreThreshold(Number(event.target.value))
                  }
                  type="number"
                  value={scoreThreshold}
                />
              </label>
              <button
                className={`${styles.button} ${styles.primaryButton} rolefindr-cta`}
                disabled={preferencesSaving}
                type="submit"
              >
                {preferencesSaving ? "Saving…" : "Save preferences"}
              </button>
              {preferencesMessage ? (
                <p className={styles.success} role="status">{preferencesMessage}</p>
              ) : null}
            </form>
          ) : null}
        </section>
      ) : null}

      <button
        className={`${styles.button} ${styles.secondaryButton} ${styles.logout}`}
        onClick={onLogout}
        type="button"
      >
        Log out
      </button>
    </section>
  );
}

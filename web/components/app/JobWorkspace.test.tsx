import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import JobWorkspace from "./JobWorkspace";

const fetchMock = vi.fn<
  [input: RequestInfo | URL, init?: RequestInit],
  Promise<Response>
>();

const preferences = {
  titles: ["Backend Engineer"],
  locations: ["Lahore"],
  remote_pref: "remote_only",
  blocklist: ["agency"],
  score_threshold: 70,
  salary_floor: null,
  work_auth: "",
  notice_period: "",
  links: {},
};

function response(status: number, body: unknown): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => JSON.stringify(body),
  } as Response;
}

function renderWorkspace() {
  return render(<JobWorkspace onLogout={vi.fn()} />);
}

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  document.cookie = "csrftoken=test-csrf; path=/";
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  document.cookie = "csrftoken=; max-age=0; path=/";
});

describe("JobWorkspace", () => {
  it("saves editable job preferences with the preferences endpoint", async () => {
    fetchMock.mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith("/api/preferences") && init?.method === "PUT") {
        return response(200, JSON.parse(String(init.body)));
      }
      if (url.endsWith("/api/preferences")) {
        return response(200, preferences);
      }
      if (url.endsWith("/api/inbox")) {
        return response(200, { count: 0, results: [] });
      }
      throw new Error(`Unexpected request: ${url}`);
    });

    renderWorkspace();
    fireEvent.click(screen.getByRole("tab", { name: "Preferences" }));
    fireEvent.change(await screen.findByLabelText(/Job titles/), {
      target: { value: "Staff Engineer\nPlatform Engineer" },
    });
    fireEvent.change(screen.getByLabelText(/Locations/), {
      target: { value: "Lahore\nRemote" },
    });
    fireEvent.change(screen.getByLabelText("Minimum match score"), {
      target: { value: "82" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save preferences" }));

    await screen.findByText("Preferences saved.");
    const putCall = fetchMock.mock.calls.find(
      ([url, init]) =>
        String(url).endsWith("/api/preferences") && init?.method === "PUT",
    );
    expect(putCall).toBeDefined();
    expect(JSON.parse(String(putCall?.[1]?.body))).toMatchObject({
      titles: ["Staff Engineer", "Platform Engineer"],
      locations: ["Lahore", "Remote"],
      remote_pref: "remote_only",
      blocklist: ["agency"],
      score_threshold: 82,
    });
  });

  it("prefills a search, polls its status, and explains when there are no results", async () => {
    fetchMock.mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith("/api/preferences")) {
        return response(200, preferences);
      }
      if (url.endsWith("/api/inbox")) {
        return response(200, { count: 0, results: [] });
      }
      if (url.endsWith("/api/jobs/search") && init?.method === "POST") {
        return response(202, { id: 11, status: "pending" });
      }
      if (url.endsWith("/api/jobs/search/11")) {
        return response(200, {
          id: 11,
          status: "completed",
          result_job_ids: [],
        });
      }
      throw new Error(`Unexpected request: ${url}`);
    });

    renderWorkspace();
    const titlesField = await screen.findByLabelText("Job titles");
    expect((titlesField as HTMLTextAreaElement).value).toBe("Backend Engineer");
    expect((screen.getByLabelText("Location") as HTMLInputElement).value).toBe(
      "Lahore",
    );
    fireEvent.click(screen.getByRole("button", { name: "Find jobs" }));

    await screen.findByText(
      "The search completed, but no matching jobs were found.",
      {},
      { timeout: 3500 },
    );
    const postCall = fetchMock.mock.calls.find(
      ([url, init]) =>
        String(url).endsWith("/api/jobs/search") && init?.method === "POST",
    );
    expect(JSON.parse(String(postCall?.[1]?.body))).toEqual({
      query: "Backend Engineer",
      location: "Lahore",
      remote_pref: "remote_only",
      titles: ["Backend Engineer"],
      blocklist: ["agency"],
    });
  });

  it("renders inbox details as text and shows tailoring status after approval", async () => {
    const item = {
      id: 8,
      status: "inbox",
      job: {
        title: "Platform Engineer",
        company_name: "Example Co",
        location: "Lahore",
        remote: true,
        url: "https://example.com/jobs/8",
        apply_url: "https://example.com/apply/8",
        posted_at: null,
      },
      score: 88,
      matched_skills: ["TypeScript"],
      gaps: ["AWS"],
      rationale: "<img src=x onerror=alert(1)>",
    };
    fetchMock.mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith("/api/preferences")) {
        return response(200, preferences);
      }
      if (url.endsWith("/api/inbox")) {
        return response(200, { count: 1, results: [item] });
      }
      if (url.endsWith("/api/applications/8/approve")) {
        return response(200, { ...item, status: "approved" });
      }
      if (url.endsWith("/api/applications/8")) {
        return response(200, {
          ...item,
          status: "approved",
          tailoring_status: "done",
          claims_check_flags: [],
        });
      }
      throw new Error(`Unexpected request: ${url}`);
    });

    renderWorkspace();
    fireEvent.click(screen.getByRole("tab", { name: "Inbox" }));

    const jobLink = await screen.findByRole("link", { name: "View job" });
    expect(jobLink.getAttribute("href")).toBe("https://example.com/jobs/8");
    expect(jobLink.getAttribute("rel")).toBe("noopener noreferrer");
    expect(screen.getByText("<img src=x onerror=alert(1)>")).toBeTruthy();
    expect(document.querySelector("img")).toBeNull();
    expect(screen.getByText("Matched skills:")).toBeTruthy();
    expect(screen.getByText("TypeScript")).toBeTruthy();
    expect(screen.getByText("Gaps:")).toBeTruthy();
    expect(screen.getByText("AWS")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    await waitFor(() =>
      expect(screen.getByText("Tailoring status: done")).toBeTruthy(),
    );
  });
});

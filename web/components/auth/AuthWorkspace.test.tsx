import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import AuthWorkspace from "./AuthWorkspace";

const fetchMock = vi.fn<typeof fetch>();

function response(status: number, body: unknown): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => JSON.stringify(body),
  } as Response;
}

function authenticated(email = "candidate@example.com") {
  return {
    status: 200,
    meta: { is_authenticated: true },
    data: { user: { email } },
  };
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

describe("AuthWorkspace", () => {
  it("uses browser allauth signup and cookie-based CSRF without storing tokens", async () => {
    fetchMock
      .mockResolvedValueOnce(
        response(401, {
          status: 401,
          data: { flows: [{ id: "login" }, { id: "signup" }] },
          meta: { is_authenticated: false },
        }),
      )
      .mockResolvedValueOnce(response(200, authenticated()));

    render(<AuthWorkspace />);
    await screen.findByLabelText("Email");
    fireEvent.change(screen.getByLabelText("Email"), {
      target: { value: "candidate@example.com" },
    });
    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "a-secure-password" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Create account" }));

    await screen.findByText("Signed in as candidate@example.com");
    expect(fetchMock.mock.calls[1]?.[0]).toBe(
      "http://localhost:8000/api/auth/browser/v1/auth/signup",
    );
    const request = fetchMock.mock.calls[1]?.[1] as RequestInit;
    expect(request.credentials).toBe("include");
    expect(new Headers(request.headers).get("X-CSRFToken")).toBe("test-csrf");
    expect(JSON.parse(String(request.body))).toEqual({
      email: "candidate@example.com",
      password: "a-secure-password",
    });
    expect(localStorage.length).toBe(0);
  });

  it("logs in via the installed browser route and logs out with DELETE session", async () => {
    fetchMock
      .mockResolvedValueOnce(
        response(401, {
          status: 401,
          data: { flows: [{ id: "login" }] },
          meta: { is_authenticated: false },
        }),
      )
      .mockResolvedValueOnce(response(200, authenticated()))
      .mockResolvedValueOnce(
        response(401, {
          status: 401,
          data: { flows: [{ id: "login" }, { id: "signup" }] },
          meta: { is_authenticated: false },
        }),
      );

    render(<AuthWorkspace />);
    await screen.findByLabelText("Email");
    fireEvent.click(screen.getAllByRole("button", { name: "Log in" })[0]!);
    fireEvent.change(screen.getByLabelText("Email"), {
      target: { value: "candidate@example.com" },
    });
    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "a-secure-password" },
    });
    fireEvent.click(screen.getAllByRole("button", { name: "Log in" })[1]!);

    await screen.findByText("Signed in as candidate@example.com");
    expect(fetchMock.mock.calls[1]?.[0]).toBe(
      "http://localhost:8000/api/auth/browser/v1/auth/login",
    );

    fireEvent.click(screen.getByRole("button", { name: "Log out" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
    expect(fetchMock.mock.calls[2]?.[0]).toBe(
      "http://localhost:8000/api/auth/browser/v1/auth/session",
    );
    expect(fetchMock.mock.calls[2]?.[1]?.method).toBe("DELETE");
  });

  it("uploads, polls, displays a plain-text JSON review, and saves it", async () => {
    fetchMock
      .mockResolvedValueOnce(response(200, authenticated()))
      .mockResolvedValueOnce(response(202, { id: 12, status: "pending" }))
      .mockResolvedValueOnce(
        response(200, {
          id: 12,
          status: "parsed",
          parsed_json: { basics: { name: "A Candidate" }, work: [] },
        }),
      )
      .mockResolvedValueOnce(response(201, { version: 1 }));

    render(<AuthWorkspace />);
    await screen.findByText("Signed in as candidate@example.com");
    const file = new File(["%PDF-1.4"], "resume.pdf", {
      type: "application/pdf",
    });
    fireEvent.change(screen.getByLabelText(/Resume \(PDF or DOCX/), {
      target: { files: [file] },
    });
    fireEvent.submit(
      screen.getByRole("button", { name: "Upload resume" }).closest("form")!,
    );

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    await screen.findByText("Resume uploaded. Waiting to parse…");
    const editor = await screen.findByLabelText(
      "Review and edit your parsed resume (JSON)",
      {},
      { timeout: 3000 },
    );
    expect((editor as HTMLTextAreaElement).value).toContain('"A Candidate"');
    expect(editor.tagName).toBe("TEXTAREA");

    fireEvent.click(screen.getByRole("button", { name: "Save reviewed resume" }));
    await screen.findByText("Reviewed resume saved as version 1.");
    expect(fetchMock.mock.calls[3]?.[0]).toBe(
      "http://localhost:8000/api/resume/master",
    );
    const saveRequest = fetchMock.mock.calls[3]?.[1] as RequestInit;
    expect(saveRequest.method).toBe("PUT");
    expect(JSON.parse(String(saveRequest.body))).toEqual({
      json_resume: { basics: { name: "A Candidate" }, work: [] },
      upload_id: 12,
    });
  });
});

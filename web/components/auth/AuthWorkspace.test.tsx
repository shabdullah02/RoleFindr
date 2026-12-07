import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import AuthWorkspace from "./AuthWorkspace";
import { AuthModalProvider } from "./AuthModalContext";
import { AuthSessionProvider } from "./AuthSessionProvider";

const fetchMock = vi.fn<
  [input: RequestInfo | URL, init?: RequestInit],
  Promise<Response>
>();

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

function renderWorkspace() {
  return render(
    <AuthSessionProvider>
      <AuthModalProvider>
        <AuthWorkspace />
      </AuthModalProvider>
    </AuthSessionProvider>,
  );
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
      .mockResolvedValueOnce(response(200, authenticated()))
      .mockResolvedValueOnce(response(404, { detail: "no master resume yet" }));

    renderWorkspace();
    await screen.findByLabelText("Email");
    fireEvent.click(screen.getByRole("button", { name: "Sign up now" }));
    fireEvent.change(screen.getByLabelText("Email"), {
      target: { value: "candidate@example.com" },
    });
    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "a-secure-password" },
    });
    fireEvent.click(screen.getByRole("button", { name: "SIGN UP" }));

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
        response(404, { detail: "no master resume yet" }),
      )
      .mockResolvedValueOnce(response(401, { detail: "not signed in" }));

    renderWorkspace();
    await screen.findByLabelText("Email");
    fireEvent.change(screen.getByLabelText("Email"), {
      target: { value: "candidate@example.com" },
    });
    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "a-secure-password" },
    });
    fireEvent.click(screen.getByRole("button", { name: "SIGN IN" }));

    await screen.findByText("Signed in as candidate@example.com");
    expect(fetchMock.mock.calls[1]?.[0]).toBe(
      "http://localhost:8000/api/auth/browser/v1/auth/login",
    );

    fireEvent.click(screen.getByRole("button", { name: "Log out" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(4));
    expect(fetchMock.mock.calls[3]?.[0]).toBe(
      "http://localhost:8000/api/auth/browser/v1/auth/session",
    );
    expect(fetchMock.mock.calls[3]?.[1]?.method).toBe("DELETE");
  });

  it("uploads, polls, reviews structured resume fields, and saves them", async () => {
    fetchMock
      .mockResolvedValueOnce(response(200, authenticated()))
      .mockResolvedValueOnce(response(404, { detail: "no master resume yet" }))
      .mockResolvedValueOnce(response(202, { id: 12, status: "pending" }))
      .mockResolvedValueOnce(
        response(200, {
          id: 12,
          status: "parsed",
          parsed_json: {
            basics: { name: "A Candidate" },
            work: [],
            education: [],
            skills: [],
          },
        }),
      )
      .mockResolvedValueOnce(response(201, { version: 1 }));

    renderWorkspace();
    await screen.findByText("Signed in as candidate@example.com");
    await screen.findByRole("button", { name: "Upload resume" });
    expect(screen.queryByRole("tab", { name: "Find jobs" })).toBeNull();
    const file = new File(["%PDF-1.4"], "resume.pdf", {
      type: "application/pdf",
    });
    fireEvent.change(screen.getByLabelText(/Resume \(PDF or DOCX/), {
      target: { files: [file] },
    });
    fireEvent.submit(
      screen.getByRole("button", { name: "Upload resume" }).closest("form")!,
    );

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
    await screen.findByText("Resume uploaded. Waiting to parse…");
    const nameField = await screen.findByLabelText("Name", {}, { timeout: 3000 });
    expect((nameField as HTMLInputElement).value).toBe("A Candidate");
    expect(screen.queryByLabelText("Advanced JSON")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Save reviewed resume" }));
    await screen.findByRole("tab", { name: "Find jobs" });
    expect(fetchMock.mock.calls[4]?.[0]).toBe(
      "http://localhost:8000/api/resume/master",
    );
    const saveRequest = fetchMock.mock.calls[4]?.[1] as RequestInit;
    expect(saveRequest.method).toBe("PUT");
    expect(JSON.parse(String(saveRequest.body))).toEqual({
      json_resume: {
        basics: { name: "A Candidate" },
        work: [],
        education: [],
        skills: [],
      },
      upload_id: 12,
    });
  });
});

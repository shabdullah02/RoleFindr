import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { AuthModalProvider } from "@/components/auth/AuthModalContext";
import { AuthSessionProvider } from "@/components/auth/AuthSessionProvider";
import Hero from "./Hero";
import WaitlistForm from "./WaitlistForm";

class MockIntersectionObserver implements IntersectionObserver {
  readonly root: Element | Document | null = null;
  readonly rootMargin = "0px";
  readonly thresholds: ReadonlyArray<number> = [];

  constructor(_callback: IntersectionObserverCallback) {}

  observe(_target: Element) {}

  unobserve(_target: Element) {}

  disconnect() {}

  takeRecords(): IntersectionObserverEntry[] {
    return [];
  }
}

class MockResizeObserver implements ResizeObserver {
  constructor(_callback: ResizeObserverCallback) {}

  observe(_target: Element) {}

  unobserve(_target: Element) {}

  disconnect() {}
}

beforeAll(() => {
  vi.stubGlobal("IntersectionObserver", MockIntersectionObserver);
  vi.stubGlobal("ResizeObserver", MockResizeObserver);
  vi.stubGlobal(
    "matchMedia",
    (media: string) =>
      Object.assign(new EventTarget(), {
        matches: media.includes("hover: hover"),
        media,
        onchange: null,
        addListener: () => undefined,
        removeListener: () => undefined,
      }),
  );
  Object.defineProperty(navigator, "maxTouchPoints", {
    configurable: true,
    value: 0,
  });
  Object.defineProperty(document, "fonts", {
    configurable: true,
    value: { ready: Promise.resolve() },
  });
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(
    () => null,
  );
});

afterAll(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

test("renders the hero headline with its accessible name", () => {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue({
      ok: false,
      status: 401,
      text: async () => JSON.stringify({ meta: { is_authenticated: false } }),
    }),
  );
  render(
    <AuthSessionProvider>
      <AuthModalProvider>
        <Hero />
      </AuthModalProvider>
    </AuthSessionProvider>,
  );

  expect(
    screen.getByRole("heading", {
      name: /the job market, watched for you/i,
    }),
  ).toBeTruthy();
});

test("validates an email and posts valid waitlist submissions", async () => {
  const fetchMock = vi.fn().mockResolvedValue({ ok: true });
  vi.stubGlobal("fetch", fetchMock);
  render(<WaitlistForm />);

  const emailInput = screen.getByRole("textbox", { name: "Email address" });
  const submitButton = screen.getByRole("button", {
    name: "Join the waitlist",
  });
  const status = screen.getByRole("status");

  expect(status.getAttribute("aria-live")).toBe("polite");

  fireEvent.change(emailInput, { target: { value: "not-an-email" } });
  fireEvent.click(submitButton);

  expect(status.textContent).toBe("Please enter a valid email address.");
  expect(fetchMock).not.toHaveBeenCalled();

  fireEvent.change(emailInput, { target: { value: "a@b.com" } });
  expect(status.textContent).toBe("");
  fireEvent.click(submitButton);

  await waitFor(() => {
    expect(fetchMock).toHaveBeenCalledWith("/api/waitlist", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "a@b.com" }),
      credentials: "omit",
    });
    expect(status.textContent).toBe("You're on the waitlist.");
  });
});

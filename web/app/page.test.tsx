import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { AuthModalProvider } from "@/components/auth/AuthModalContext";
import { AuthSessionProvider } from "@/components/auth/AuthSessionProvider";
import Home from "./page";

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

function renderHome() {
  return render(
    <AuthSessionProvider>
      <AuthModalProvider>
        <Home />
      </AuthModalProvider>
    </AuthSessionProvider>,
  );
}

beforeEach(() => {
  fetchMock.mockReset();
  fetchMock.mockResolvedValue(
    response(401, { meta: { is_authenticated: false } }),
  );
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  Object.defineProperty(window, "scrollY", { configurable: true, value: 0 });
});

test("renders the existing hero headline", () => {
  renderHome();
  expect(screen.getByText("RoleFindr")).toBeTruthy();

  const headline = screen.getByRole("heading", {
    name: /the job market, watched for you/i,
  });
  expect(headline.querySelectorAll('span[aria-hidden="true"]')).toHaveLength(
    27,
  );
});

test("opens and switches auth modes without changing the route", async () => {
  renderHome();

  const navigation = screen.getByRole("navigation", {
    name: "Primary navigation",
  });
  const links = within(navigation);

  expect(links.getByRole("link", { name: "Features" }).getAttribute("href")).toBe(
    "#features",
  );
  expect(links.getByRole("link", { name: "Pricing" }).getAttribute("href")).toBe(
    "#pricing",
  );
  expect(
    links.getByRole("link", { name: "ResumeIQ" }).getAttribute("href"),
  ).toBe("#resumeiq");
  expect(links.getByRole("link", { name: "FAQ" }).getAttribute("href")).toBe(
    "#faq",
  );
  for (const id of ["features", "pricing", "resumeiq", "faq"]) {
    const section = document.getElementById(id);
    expect(section).toBeTruthy();
    expect(section?.textContent).toContain("Coming soon.");
  }

  const signInButton = links.getByRole("button", { name: "Sign in" });
  expect(signInButton.classList.contains("rolefindr-cta")).toBe(true);
  expect(
    links
      .getByRole("button", { name: "Get Started" })
      .classList.contains("rolefindr-cta"),
  ).toBe(true);

  fireEvent.click(signInButton);
  const dialog = await screen.findByRole("dialog");
  expect(window.location.pathname).toBe("/");
  expect(screen.getByRole("heading", { name: "Welcome back to RoleFindr" })).toBeTruthy();
  expect(document.body.style.overflow).toBe("hidden");

  fireEvent.click(within(dialog).getByRole("button", { name: "Sign up now" }));
  expect(screen.getByRole("dialog")).toBe(dialog);
  expect(screen.getByRole("heading", { name: "Welcome to RoleFindr" })).toBeTruthy();
  expect(window.location.pathname).toBe("/");

  fireEvent.keyDown(document, { key: "Escape" });
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(document.body.style.overflow).toBe("");
  expect(document.activeElement).toBe(signInButton);
});

test("keeps every login form off the landing page", () => {
  const { container } = renderHome();

  expect(container.querySelector("form")).toBeNull();
});

test("closes auth modal from its close button and backdrop", async () => {
  renderHome();
  const hero = within(screen.getByRole("main"));
  const trigger = hero.getByRole("button", { name: "Get Started" });

  fireEvent.click(trigger);
  let dialog = await screen.findByRole("dialog");
  fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(document.body.style.overflow).toBe("");

  fireEvent.click(trigger);
  dialog = await screen.findByRole("dialog");
  const backdrop = dialog.parentElement;
  if (!backdrop) {
    throw new Error("Expected the auth modal to have a backdrop.");
  }
  fireEvent.click(backdrop);
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(document.body.style.overflow).toBe("");
});

test("replaces auth actions with app links for signed-in users", async () => {
  fetchMock.mockResolvedValueOnce(
    response(200, {
      meta: { is_authenticated: true },
      data: { user: { email: "candidate@example.com" } },
    }),
  );
  renderHome();

  await waitFor(() => {
    expect(screen.getAllByRole("link", { name: "Open app" })).toHaveLength(2);
  });
  expect(screen.queryByRole("link", { name: "Get Started" })).toBeNull();
  expect(screen.queryByRole("link", { name: "Sign in" })).toBeNull();
});

test("ramps the navbar background through three scroll stages without a shadow", () => {
  renderHome();
  const navbar = screen.getByRole("banner");
  const stages = [
    [100, "rolefindr-navbar--scroll-1", "rgb(248, 245, 238)"],
    [200, "rolefindr-navbar--scroll-2", "rgb(252, 251, 248)"],
    [300, "rolefindr-navbar--scroll-3", "rgb(255, 255, 255)"],
  ] as const;

  for (const [scrollY, className, backgroundColor] of stages) {
    Object.defineProperty(window, "scrollY", {
      configurable: true,
      value: scrollY,
    });
    fireEvent.scroll(window);
    expect(navbar.className).toContain(className);
    expect(getComputedStyle(navbar).backgroundColor).toBe(backgroundColor);
    expect(getComputedStyle(navbar).boxShadow).toBe("none");
  }
});

test("provides an accessible collapsible mobile navigation control", () => {
  const { container } = renderHome();
  const openButton = container.querySelector<HTMLButtonElement>(
    'button[aria-controls="mobile-navigation"]',
  );
  if (!openButton) {
    throw new Error("Expected the mobile navigation button to render.");
  }

  const mobileNavigation = container.querySelector("#mobile-navigation");
  expect(openButton.getAttribute("aria-expanded")).toBe("false");
  expect(openButton.getAttribute("aria-controls")).toBe("mobile-navigation");
  expect(mobileNavigation?.hasAttribute("hidden")).toBe(true);

  fireEvent.click(openButton);
  expect(openButton.getAttribute("aria-label")).toBe("Close navigation");
  expect(openButton.getAttribute("aria-expanded")).toBe("true");
  expect(mobileNavigation?.hasAttribute("hidden")).toBe(false);

  fireEvent.keyDown(window, { key: "Escape" });
  expect(openButton.getAttribute("aria-label")).toBe("Open navigation");
  expect(openButton.getAttribute("aria-expanded")).toBe("false");
  expect(mobileNavigation?.hasAttribute("hidden")).toBe(true);
});
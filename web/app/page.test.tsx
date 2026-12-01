import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import Home from "./page";

const fetchMock = vi.fn<typeof fetch>();

function response(status: number, body: unknown): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => JSON.stringify(body),
  } as Response;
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
  render(<Home />);
  expect(screen.getByText("RoleFindr")).toBeTruthy();

  const headline = screen.getByRole("heading", {
    name: /the job market, watched for you/i,
  });
  expect(headline.querySelectorAll('span[aria-hidden="true"]')).toHaveLength(
    27,
  );
});

test("renders the section links and routes auth actions", () => {
  render(<Home />);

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
  expect(
    screen.getAllByRole("link", { name: "Get Started" }).map((link) =>
      link.getAttribute("href"),
    ),
  ).toEqual(["/signup", "/signup"]);
  expect(
    links.getByRole("link", { name: "Sign in" }).getAttribute("href"),
  ).toBe("/login");
  expect(
    links.getByRole("link", { name: "Sign in" }).classList.contains("rolefindr-cta"),
  ).toBe(true);
  expect(
    screen
      .getAllByRole("link", { name: "Get Started" })
      .every((link) => link.classList.contains("rolefindr-cta")),
  ).toBe(true);
});

test("keeps every login form off the landing page", () => {
  const { container } = render(<Home />);

  expect(container.querySelector("form")).toBeNull();
});

test("replaces auth actions with app links for signed-in users", async () => {
  fetchMock.mockResolvedValueOnce(
    response(200, {
      meta: { is_authenticated: true },
      data: { user: { email: "candidate@example.com" } },
    }),
  );
  render(<Home />);

  await waitFor(() => {
    expect(screen.getAllByRole("link", { name: "Open app" })).toHaveLength(2);
  });
  expect(screen.queryByRole("link", { name: "Get Started" })).toBeNull();
  expect(screen.queryByRole("link", { name: "Sign in" })).toBeNull();
});

test("ramps the navbar background through three scroll stages without a shadow", () => {
  render(<Home />);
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
  const { container } = render(<Home />);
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
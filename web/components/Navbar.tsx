"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useAuthModal } from "@/components/auth/AuthModalContext";
import { BRAND_NAME } from "@/lib/brand";
import { useAuthSession } from "@/components/auth/AuthSessionProvider";

const sectionLinks = [
  { href: "#features", label: "Features" },
  { href: "#pricing", label: "Pricing" },
  { href: "#resumeiq", label: "ResumeIQ" },
  { href: "#faq", label: "FAQ" },
];

const SCROLL_STAGE_THRESHOLDS = [100, 200, 300] as const;
type ScrollStage = 0 | 1 | 2 | 3;

function getScrollStage(scrollY: number): ScrollStage {
  if (scrollY >= SCROLL_STAGE_THRESHOLDS[2]) {
    return 3;
  }
  if (scrollY >= SCROLL_STAGE_THRESHOLDS[1]) {
    return 2;
  }
  if (scrollY >= SCROLL_STAGE_THRESHOLDS[0]) {
    return 1;
  }
  return 0;
}

type LinkGroupProps = {
  className: string;
  onNavigate: () => void;
};

function LinkGroup({ className, onNavigate }: LinkGroupProps) {
  return (
    <div className={className}>
      {sectionLinks.map(({ href, label }) => (
        <a href={href} key={href} onClick={onNavigate}>
          {label}
        </a>
      ))}
    </div>
  );
}

function AuthActions({
  className,
  onNavigate,
  onOpenAuth,
}: {
  className: string;
  onNavigate: () => void;
  onOpenAuth: (
    mode: "login" | "signup",
    trigger: HTMLElement,
  ) => void;
}) {
  const status = useAuthSession();

  return (
    <div className={className}>
      {status === "signed-in" ? (
        <Link
          className="rolefindr-navbar__primary rolefindr-cta"
          href="/app"
          onClick={onNavigate}
        >
          Open app
        </Link>
      ) : (
        <>
          <button
            className="rolefindr-navbar__sign-in rolefindr-cta"
            onClick={(event) => onOpenAuth("login", event.currentTarget)}
            type="button"
          >
            Sign in
          </button>
          <button
            className="rolefindr-navbar__primary rolefindr-cta"
            onClick={(event) => onOpenAuth("signup", event.currentTarget)}
            type="button"
          >
            Get Started
          </button>
        </>
      )}
      {status === "unavailable" ? (
        <span className="rolefindr-navbar__status" role="status">
          Unable to check sign-in status.
        </span>
      ) : null}
    </div>
  );
}

export default function Navbar() {
  const { openAuth } = useAuthModal();
  const [menuOpen, setMenuOpen] = useState(false);
  const [scrollStage, setScrollStage] = useState<ScrollStage>(0);
  const menuButtonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const updateScrollState = () => setScrollStage(getScrollStage(window.scrollY));
    updateScrollState();
    window.addEventListener("scroll", updateScrollState, { passive: true });
    return () => window.removeEventListener("scroll", updateScrollState);
  }, []);

  useEffect(() => {
    if (!menuOpen) {
      return;
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setMenuOpen(false);
        menuButtonRef.current?.focus();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [menuOpen]);

  const closeMenu = () => setMenuOpen(false);

  return (
    <>
      <header
        className={`rolefindr-navbar${scrollStage ? ` rolefindr-navbar--scroll-${scrollStage}` : ""}`}
      >
        <div className="rolefindr-navbar__inner">
          <Link
            aria-label={`${BRAND_NAME} home`}
            className="rolefindr-navbar__brand"
            href="/"
            onClick={closeMenu}
          >
            <svg
              aria-hidden="true"
              className="rolefindr-navbar__logo"
              viewBox="0 0 34 34"
              xmlns="http://www.w3.org/2000/svg"
            >
              <rect width="34" height="34" rx="9" fill="var(--ink)" />
              <text
                x="17"
                y="22"
                textAnchor="middle"
                fontFamily="var(--font-sans)"
                fontSize="12"
                fontWeight="600"
                fill="var(--bg)"
              >
                co
              </text>
            </svg>
            <span className="rolefindr-navbar__wordmark">{BRAND_NAME}</span>
          </Link>

          <nav
            aria-label="Primary navigation"
            className="rolefindr-navbar__navigation"
          >
            <div className="rolefindr-navbar__desktop-links">
              <LinkGroup
                className="rolefindr-navbar__pill"
                onNavigate={closeMenu}
              />
            </div>
            <AuthActions
              className="rolefindr-navbar__desktop-actions"
              onNavigate={closeMenu}
              onOpenAuth={openAuth}
            />
          </nav>

          <button
            aria-controls="mobile-navigation"
            aria-expanded={menuOpen}
            aria-label={menuOpen ? "Close navigation" : "Open navigation"}
            className="rolefindr-navbar__menu-toggle"
            onClick={() => setMenuOpen((isOpen) => !isOpen)}
            ref={menuButtonRef}
            type="button"
          >
            <svg aria-hidden="true" viewBox="0 0 24 24">
              {menuOpen ? (
                <path d="m6 6 12 12M18 6 6 18" />
              ) : (
                <path d="M4 7h16M4 12h16M4 17h16" />
              )}
            </svg>
          </button>
        </div>

        <nav
          aria-hidden={!menuOpen}
          aria-label="Mobile navigation"
          className={`rolefindr-navbar__mobile-panel${menuOpen ? " rolefindr-navbar__mobile-panel--open" : ""}`}
          hidden={!menuOpen}
          id="mobile-navigation"
        >
          <LinkGroup
            className="rolefindr-navbar__mobile-links"
            onNavigate={closeMenu}
          />
          <AuthActions
            className="rolefindr-navbar__mobile-actions"
            onNavigate={closeMenu}
            onOpenAuth={openAuth}
          />
        </nav>
      </header>

      <style>{`
        .rolefindr-navbar {
          position: sticky;
          top: 0;
          z-index: 50;
          background-color: var(--bg);
          box-shadow: none;
          transition: background-color 200ms ease;
        }

        .rolefindr-navbar--scroll-1 {
          background-color: #F8F5EE;
        }

        .rolefindr-navbar--scroll-2 {
          background-color: #FCFBF8;
        }

        .rolefindr-navbar--scroll-3 {
          background-color: #fff;
        }

        .rolefindr-navbar__inner {
          box-sizing: border-box;
          display: grid;
          width: min(100%, 1200px);
          height: 72px;
          margin: 0 auto;
          padding: 0 24px;
          align-items: center;
          grid-template-columns: 1fr auto 1fr;
        }

        .rolefindr-navbar__brand {
          display: inline-flex;
          width: fit-content;
          align-items: center;
          gap: 10px;
          color: var(--ink);
          text-decoration: none;
        }

        .rolefindr-navbar__brand:focus-visible {
          outline: 2px solid var(--accent);
          outline-offset: 2px;
        }

        .rolefindr-navbar__logo {
          display: block;
          width: 34px;
          height: 34px;
          flex: none;
        }

        .rolefindr-navbar__wordmark {
          font-family: var(--font-serif);
          font-size: 22px;
          line-height: 1;
        }

        .rolefindr-navbar__desktop-links {
          display: flex;
          justify-content: center;
        }

        .rolefindr-navbar__navigation {
          display: contents;
        }

        .rolefindr-navbar__pill {
          display: flex;
          padding: 6px;
          align-items: center;
          border-radius: 999px;
          background: #fff;
          box-shadow:
            0 1px 2px rgba(0, 0, 0, 0.06),
            0 4px 16px rgba(0, 0, 0, 0.05);
        }

        .rolefindr-navbar__pill a {
          padding: 10px 18px;
          border-radius: 999px;
          color: rgba(17, 17, 17, 0.8);
          font-family: var(--font-sans);
          font-size: 15px;
          text-decoration: none;
          transition:
            background-color 150ms ease,
            color 150ms ease;
          white-space: nowrap;
        }

        .rolefindr-navbar__pill a:hover {
          background-color: rgba(17, 17, 17, 0.06);
          color: var(--ink);
        }

        .rolefindr-navbar__pill a:active,
        .rolefindr-navbar__pill a:focus-visible {
          outline: 2px solid var(--accent);
          outline-offset: 2px;
        }

        .rolefindr-navbar__desktop-actions {
          display: flex;
          align-items: center;
          justify-content: flex-end;
          gap: 12px;
        }

        .rolefindr-navbar__sign-in,
        .rolefindr-navbar__primary {
          display: inline-flex;
          height: 44px;
          padding: 0 22px;
          align-items: center;
          justify-content: center;
          border: 0;
          border-radius: 999px;
          font-family: var(--font-sans);
          font-size: 15px;
          text-decoration: none;
          white-space: nowrap;
        }

        .rolefindr-navbar__sign-in {
          background: rgba(17, 17, 17, 0.06);
          color: var(--ink);
          font-weight: 500;
        }

        .rolefindr-navbar__sign-in:hover {
          background: rgba(17, 17, 17, 0.1);
        }

        .rolefindr-navbar__primary {
          padding: 0 24px;
          background: #111;
          color: #fff;
          font-weight: 600;
        }

        .rolefindr-navbar__primary:hover {
          background: #000;
        }

        .rolefindr-navbar__sign-in:focus-visible,
        .rolefindr-navbar__primary:focus-visible {
          outline: 2px solid var(--accent);
          outline-offset: 2px;
        }

        .rolefindr-navbar__status {
          color: var(--ink);
          font-family: var(--font-sans);
          font-size: 12px;
        }

        .rolefindr-navbar__menu-toggle {
          display: none;
        }

        .rolefindr-navbar__mobile-panel {
          display: none;
        }

        @media (max-width: 899px) {
          .rolefindr-navbar__inner {
            display: flex;
            justify-content: space-between;
          }

          .rolefindr-navbar__desktop-links,
          .rolefindr-navbar__desktop-actions {
            display: none;
          }

          .rolefindr-navbar__menu-toggle {
            display: inline-flex;
            width: 44px;
            height: 44px;
            padding: 10px;
            align-items: center;
            justify-content: center;
            border: 0;
            border-radius: 999px;
            background: transparent;
            color: var(--ink);
            cursor: pointer;
          }

          .rolefindr-navbar__menu-toggle:hover {
            background: rgba(17, 17, 17, 0.06);
          }

          .rolefindr-navbar__menu-toggle:focus-visible {
            outline: 2px solid var(--accent);
            outline-offset: 2px;
          }

          .rolefindr-navbar__menu-toggle svg {
            width: 24px;
            height: 24px;
            fill: none;
            stroke: currentColor;
            stroke-linecap: round;
            stroke-width: 1.75;
          }

          .rolefindr-navbar__mobile-panel {
            position: absolute;
            top: 100%;
            right: 0;
            left: 0;
            display: flex;
            padding: 16px;
            flex-direction: column;
            gap: 12px;
            border-radius: 0 0 24px 24px;
            background: #fff;
            box-shadow: 0 8px 18px rgba(0, 0, 0, 0.08);
          }

          .rolefindr-navbar__mobile-panel[hidden] {
            display: none;
          }

          .rolefindr-navbar__mobile-links,
          .rolefindr-navbar__mobile-actions {
            display: flex;
            flex-direction: column;
          }

          .rolefindr-navbar__mobile-links a {
            display: flex;
            min-height: 48px;
            padding: 0 12px;
            align-items: center;
            border-radius: 999px;
            color: var(--ink);
            font-family: var(--font-sans);
            font-size: 15px;
            text-decoration: none;
          }

          .rolefindr-navbar__mobile-links a:hover {
            background: rgba(17, 17, 17, 0.06);
          }

          .rolefindr-navbar__mobile-links a:focus-visible {
            outline: 2px solid var(--accent);
            outline-offset: 2px;
          }

          .rolefindr-navbar__mobile-actions {
            gap: 12px;
          }

          .rolefindr-navbar__mobile-actions .rolefindr-navbar__sign-in,
          .rolefindr-navbar__mobile-actions .rolefindr-navbar__primary {
            width: 100%;
            box-sizing: border-box;
          }
        }
      `}</style>
    </>
  );
}

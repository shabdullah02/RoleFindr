# Technical Architecture (source of truth)

## Stack
- Frontend: Next.js 14 App Router, React 18, TypeScript (strict, no `any`)
- Tests: Vitest + Testing Library (vitest.config.mts already exists)
- Lint: next/core-web-vitals
- Backend: Django 5.2 (docker compose service `backend`, port 8000) — do NOT
  build frontend features that depend on unbuilt backend endpoints.
- Infra (docker compose): web (:3000), backend (:8000), db (pgvector/pg16),
  redis:7, minio, worker (celery), beat (celery beat)

## Backend endpoints used by the web app
- django-allauth browser client:
  - `/api/auth/browser/v1/auth/session` (GET current session, DELETE logout)
  - `/api/auth/browser/v1/auth/login` (POST `{ email, password }`)
  - `/api/auth/browser/v1/auth/signup` (POST `{ email, password }`)
- Resume flow:
  - `/api/resume/upload` (POST multipart field `file`)
  - `/api/resume/upload/{id}` (GET parse status and draft JSON)
  - `/api/resume/master` (GET/PUT reviewed master resume)
- `/api/jobs/` (on-demand job search)
- `/api/inbox`, `/api/applications/{id}/approve`, `/api/applications/{id}/reject`
- `/api/preferences` (GET/PUT)
- `/api/health`

The browser allauth client uses Django session cookies and CSRF. API requests
include credentials and send the `csrftoken` cookie as `X-CSRFToken`; tokens
must not be copied from auth responses into browser storage. Resume files are
never given a public URL. Set `NEXT_PUBLIC_API_BASE_URL` to the backend origin
(defaults to `http://localhost:8000`).

The approved waitlist UI copy is preserved in the hero, while account and
resume onboarding now replaces the placeholder form.

## Frontend conventions
- Brand name: single constant in web/lib/brand.ts — never hardcode it.
- Theming: ALL colors/fonts/radii as CSS variables in web/styles/tokens.css,
  imported in web/app/layout.tsx. Components reference only the variables.
- Palette: `--bg` and `--ink` in web/styles/tokens.css. Reserve one accent
  token for the hero CTA and the curved line beneath its headline.
- Fonts: next/font/google — Fraunces (serif: headline, wordmark, subcopy)
  and Inter (sans: badge, form, helper/footer microcopy). No new npm deps.
- Performance: one requestAnimationFrame loop per animated component,
  paused on visibilitychange + IntersectionObserver. Transforms only.
  prefers-reduced-motion disables all animation.
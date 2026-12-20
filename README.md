# MaxBird Web

Responsive, interactive web version of the MaxBird Android app.

## Safety rules

- This is a brand-new repository. It is not a fork of `MaxBirdN`.
- The Android repository is reference only and must not be modified from here.
- Live Supabase must not be changed destructively. Any database change needs
  explicit approval first.
- Never commit `.env`, keystores, `google-services.json`, service-role keys or
  other secrets.
- Android business logic, API fields, status checks and branch direction are
  ported exactly. Server enrolment/locked/purchase state is never rewritten
  on the client.

## Stack

- React + TypeScript + Vite + Tailwind CSS
- TanStack Query + Zustand
- Dexie/IndexedDB
- Cloudflare Pages + Pages Functions

## Cloudflare Pages variables

Server-side only:

```text
SUPABASE_URL
SUPABASE_ANON_KEY
LIBRARY_R2_BASE_URL
```

Do not prefix secrets with `VITE_`.

## Commands

```bash
npm install
npm run dev
npm run build
```

## Ported modules

- Phone / OTP / PIN / Set PIN auth with exact Android branches
- Home routine, continue learning, notices, course switcher, header wallpaper
- Courses, subjects, chapters, lessons and interactive HLS player
- Practice quiz, chapter exam, performance and solutions
- Smart Notes chapter/subject PDF resources
- Animated lessons playlist and player
- Course access request, free trial, installment and payment submission
- R2 library, HTML reader, PDF reader and browser voice reading
- Report card, performance trend and leaderboard
- Profile editing, school search, saved items, theme/language settings
- Syllabus change with server-side token refresh into HttpOnly cookies

## Still needs live verification

- Cloudflare Pages deployment URL and deployed commit
- Server variables: `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `LIBRARY_R2_BASE_URL`
- Real student login, course, video, quiz, exam, library, payment and report data
- Device activation web compatibility; no live Supabase SQL has been changed
- Live Class (`LiveClassPanel.tsx`), Model Test (`ModelTestPanel.tsx`), and OneSignal (`src/lib/onesignal.ts`) are implemented and ready for live verification
- Offline Downloads and QR session login are intentionally excluded
- Recent upgrades: bilingual React `ErrorBoundary`, lazy-loaded `HomePage`/`CoursesPage`, vendor chunk splitting in `vite.config.ts`, HSTS + report-only CSP headers, custom scrollbars, reduced-motion support, and GitHub Actions CI (`.github/workflows/ci.yml`)

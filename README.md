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

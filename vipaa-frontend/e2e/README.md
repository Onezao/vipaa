# Vipaa Frontend E2E Smoke Suite

Mobile-first (`390×812`) Playwright smoke tests covering auth redirects, auth routes, tab navigation, `/records`, and `/study/:taskId`.

## Prerequisites

`@playwright/test` is intentionally **not** added to `package.json` yet to avoid `package-lock.json` drift before approval.

Install it locally inside `vipaa-frontend`:

```bash
npm i -D @playwright/test
```

## Cached Browser

If Chromium (`chromium-1255`) is already cached at `/Users/shanzao/Library/Caches/ms-playwright`, reuse it without downloading browsers:

```bash
PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 npx playwright test
```

## Run Tests

1. Build the frontend bundle so `vite preview` serves the latest output:

```bash
npm run build --workspace=@topeetop/vipaa-frontend
```

2. Run the smoke suite from `vipaa-frontend/`:

```bash
cd vipaa-frontend
npx playwright test
```

The config starts `npm run preview -- --host 127.0.0.1 --port 5174` automatically (`reuseExistingServer: !process.env.CI`). All `/api/vipaa/v1/**` and auth token requests are mocked in each spec so no live backend is required.

## Included Specs

- `auth-and-navigation.spec.ts`: unauthenticated `/home` redirect & no `topee.top` text, `/auth/register` & `/auth/reset-password` navigation, empty/invalid login validation, authenticated 4-tab navigation (`home` → `library` → `create` → `me`), `/records`, and horizontal overflow checks.
- `study-flow.spec.ts`: authenticated `/study/tsk_e2e_001` load check, zero uncaught page errors, and no horizontal overflow at `390×812`.

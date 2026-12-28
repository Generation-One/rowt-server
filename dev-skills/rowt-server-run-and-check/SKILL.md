---
name: rowt-server-run-and-check
description:
  "Running, checking and proving a change in rowt-server (Local's link server): the settings a local
  run needs, the traps that make a healthy build look broken, what the tests do not cover, and how
  to show a change works. Triggers: run rowt-server locally, ROWT_DB_SSL, npm run lint, 429 on
  login, health stopped answering, prove a change, readHtmlFile, start:prod."
---

# Run and check rowt-server

The goal is a change you can say you proved. Commands are in [AGENTS.md](../../AGENTS.md) and
[docs/technical.md](../../docs/technical.md); this holds what they do not make obvious.

## Run

- **Start it from the repo root (or `/app` in the image).** `readHtmlFile` reads `src/pages/*.html`
  relative to the working directory, so a server started from `dist/` answers `/` and `/error` with a
  500. `npm run start:prod` runs `dist/main.js`: build first.
- **A local Postgres needs `ROWT_DB_SSL=false`.** The default is TLS on, and the failure looks like a
  connection error, not a settings one. Production's set-up (Radiate) also sets it false, because the
  database sits on the same Docker network.
- **A missing setting can stop the start.** No `ROWT_DATABASE_URL`: it stops with `TypeError: Invalid
  URL` (there is no localhost fallback). No `ROWT_JWT_SECRET`: it stops with "JwtStrategy requires a
  secret or key". Always set both `ROWT_ADMIN_EMAIL` and `ROWT_ADMIN_PASSWORD`: with no password it
  starts and nobody can sign in (a warning is logged if either is missing).
- **Set `ROWT_TENANT_MODE` in the environment**, not only in `.env`: `src/rowtconfig.ts` reads it
  before `.env` is loaded, so `/health` can report the `.env` value while the code that checks the
  mode does not use it (**ran**, in an independent check).
- The admin settings are made-up values for a local run. Use throwaway ones and a throwaway database;
  `docker rm -f` the Postgres container when you are done. Never point a local run at a shared or live
  database, and make no calls to the live server to compare behaviour.
- **Login is limited to 5 a minute per address.** A script that signs in many times gets 429s that
  look like a bug. Sign in once and reuse the token (1 hour).
- If `/health` stops answering during a probe, the process has exited: read the log tail first. An
  uncaught error outside a request's own `try`/`catch` ends a Node process, and the exit is quiet
  in a background shell.

## Check

- `npx tsc --noEmit`, `npm test` and `npm run build` pass on `main`. Lint does not (about 500 old
  errors): run `npx eslint "{src,apps,libs,test}/**/*.ts"` to look, and do not add to the count.
  **`npm run lint` rewrites files** (`--fix`), which turns a small change into a large diff.
- The unit tests cover the page a followed link returns (`AppController.getLink`), sign-in, refresh
  and sign-out (`src/auth/`), the link and project controllers, the link repository adapter, custom
  short codes, `parameterSubstitution` and the `.well-known` module. **None covers the clean-up
  job, or the project and user repositories.** A change there is proved by a test you add or by a
  local run with `curl`; say which in the pull request.
- Tests that touch an adapter mock TypeORM. They do not exercise `synchronize` or foreign keys; a
  change to an entity or a delete is only proved against a real Postgres.
- `npm run test:e2e` starts the whole server on a real PostgreSQL and covers sign-in, projects,
  links and `.well-known` files. It has no default database and stops with a message until
  `ROWT_E2E_DATABASE_URL` points at a throwaway one. CI runs it on every pull request; run it
  locally before you push.

## Prove a change

- A link change: create a project and a link as in technical.md, then `curl` `/<code>?k=..&e=..` with
  a desktop, an iPhone and an Android `User-Agent` and read the script in the page (`deepLink`,
  `directRedirectUrl`). The page is the output; there is no JSON.
- A clean-up change: insert old rows with `psql`, call `POST /cleanup/trigger` once (one call per 30
  minutes; restart the server to reset it), and look at the rows.
- A `.well-known` change: the public route reads the table on every request, so a saved change shows
  at once; `Cache-Control: max-age=3600` is only for browsers and proxies, which may keep an old copy
  for an hour. The signed-in route (`/well-known/getAll`) shows disabled files too; the public one
  serves only enabled files.

## Checklist

- Started from the repo root, `ROWT_DB_SSL=false`, throwaway database, container removed after.
- tsc, tests and build pass; lint count not higher; `npm run lint` not used.
- The pull request says what you ran by hand for the parts the tests do not reach.

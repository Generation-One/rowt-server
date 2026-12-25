# Rowt server: technical guide

The commands below were run on 8 December 2026 against `main` at `e254808`, on Linux (Ubuntu, Node
22.23, Docker 28) and on Ubuntu under WSL2 (Node 20.20). On 9 December the tests, type check and build
were re-run on `2def0fc` (same results; the section "Install, check and test" below is from the
Node 26 upgrade) and the server was run locally to trace identity and links
([data-paths.md](data-paths.md)); the starts with a missing setting and the template fill below
were re-run on the same commit. What was not run is marked **not run**.

**Read next:** [key-files.md](key-files.md) (about twenty files, grouped by job),
[data-paths.md](data-paths.md) (who may do what, how apps and hubs make and read links, with the
function behind each step), and the skills in [../dev-skills/](../dev-skills/).

## Stack

NestJS 12 on Express, TypeScript 6.0, TypeORM 1 with PostgreSQL (`pg`); SQLite is supported by
the code but its driver is not installed. Passport (local and JWT) for the admin sign-in, `bcrypt`
for passwords, `@nestjs/throttler` for rate limits, `@nestjs/schedule` for the nightly clean-up.
Jest 30 and `ts-jest` for tests (run with `--experimental-vm-modules`, because NestJS 12's packages are ES modules and Jest loads them through that). The package is still called `temp-rowt` (version 1.2.1).

It started as the upstream Rowt server ([Rowt-Deeplinks/create-rowt-server](https://github.com/Rowt-Deeplinks/create-rowt-server));
this repo is a copy, not a GitHub fork. Local added: parameterised links, custom short codes, link
edit and delete with the project's API key, a store-redirect flow for phones, `.well-known` files
served from the database, Docker and Traefik files.

## Layout

| Path | What is there |
|---|---|
| `src/main.ts` | Starts Nest on `PORT` (default 8080; Docker sets 3000), CORS open to any origin |
| `src/app.module.ts` | Wires everything: config from `.env`, TypeORM, a global rate limit, a global JWT guard (opt out with `@Public()`), `/static` files from `public/` |
| `src/rowtconfig.ts` | Fixed settings in code: tenant mode, clean-up schedule and ages, rate limit, token lifetimes, password rules |
| `src/app/` | The public routes: `GET /:shortCode` (follow a link), `/.well-known/:filename`, `/health`, `/`, `/error` |
| `src/links/` | Links and their visits ("interactions"): create, list, edit, delete |
| `src/projects/` | Projects: one per app or site, holding the API key, store ids and fallback address |
| `src/auth/` | Sign-in (`/auth/login`), refresh, logout, JWT and token blacklist |
| `src/users/` | User accounts (used in multi-tenant mode; single-tenant has one admin) |
| `src/well-known/` | `.well-known` files kept in the database, managed by `/well-known/*` |
| `src/cleanup/`, `src/tokenCleanup/` | The nightly clean-up job and a manual trigger |
| `src/database/` | TypeORM settings (`DatabaseFactoryConfig.ts`), a migration data source, and `migrations/uidFunction.ts` (a `generate_uid` SQL function that nothing runs) |
| `src/utils/` | Parameter substitution, user-agent and country parsing, HTML page loader, password rules |
| `src/pages/` | HTML pages served as-is: `help.html` (`GET /`), `error.html` (`/error`) and `rejectGet.html` (`GET /link`). The code reads them from `src/pages/` under the folder the server is started in (the image copies them there; the build also copies them to `dist/pages`, which nothing reads). `redirect.html` and `404.html` are not used by any code |
| `public/` | Favicons, served under `/static` |
| `init-db.sql` | Run by the Postgres container in `docker-compose.yml` on first start (extensions, helper functions) |
| `Dockerfile`, `docker-compose*.yml`, `deploy.*`, `start.*`, `validate-deployment.sh`, `test-standalone.sh` | Container build and the upstream fork's own deployment scripts (see Deploy) |
| `docs/archive/` | The previous README and root guides, kept word for word; some are out of date |

## How a link works

The data, in PostgreSQL (`src/**/*.entity.ts`, snake_case columns):

| Table | Holds |
|---|---|
| `projects` | `id`, `api_key`, `base_url`, `fallback_url`, `appstore_id`, `playstore_id`, `ios_scheme`, `android_scheme`, `user_id`, `name` |
| `links` | `id` (the short code, up to 12 characters: a custom code, or else the first 12 hex characters of a random UUID, `LinkEntity.generateCustomUid`), `project_id`, `url` (the target, may be a template), `title`, `description`, `image_url`, `fallback_url_override`, `is_parameterized`, `lifetime_clicks`, JSON `properties` and `additional_metadata`, `created_at` |
| `interactions` | one row per visit: `link_id`, `referer`, `country`, `device`, `os`, `browser`, `timestamp` |
| `well_known_files` | `filename` (unique), `content`, `content_type`, `enabled`, `user_id` |
| `users`, `refresh_tokens`, `blacklisted_tokens` | accounts and sign-in tokens |

Tables are created by TypeORM's `synchronize` (see Configuration), not by migrations.

**Following a link** (`AppController.getLink`, `src/app/app.controller.ts`): `GET /<code>?a=1&b=2`
finds the link by its code, logs a visit (in the background), and answers with a small HTML page
carrying Open Graph tags (title, description, image, for link previews) and a script:

- If the link's `url` is a template (`is_parameterized`), placeholders written `{{name}}` are filled
  from the query string (`src/utils/parameterSubstitution.ts`). Values over 150 characters or with
  `< > ' " & \` or control characters are refused, and every placeholder must be given; if
  substitution fails, the unfilled template is used.
- **`http(s)` target, on a phone, with a store id on the project:** go straight to the App Store
  (`appstore_id`) or Play Store (`playstore_id`). If the app is installed, the phone has already
  opened it before this point (Universal Links / App Links), so the page is only reached without
  the app.
- **Custom-scheme target** (`myapp://...`): try the app scheme (`ios_scheme` or `android_scheme`
  followed by the target without its first character), then after 1 to 2 seconds, if the page is
  still visible, go to the store, or to the target on a computer.
- **Anything else** (a computer, no store id): go to the target.
- Unknown code: a redirect to `/error`.

Local's links today are `http(s)` templates on one project, for example `/m` with target
`https://the-local.one?k={{k}}&e={{e}}&c={{c}}` and the Play Store id `one.generation.local`
(seen on the live server, 8 Dec 2026).

**The template needs every placeholder.** `substituteParameters`
(`src/utils/parameterSubstitution.ts:96`) fails when any `{{name}}` in the template is missing from
the query, and the page then carries the target unfilled. **Ran** (the function called with the `/m`
template above): an address with `k`, `e` and `c` filled it; one with only `k` and `e`, and one
with only `c` and `k`, gave "Missing required parameters". The links Local's own code builds carry
`k` and `e` (Merchant Hub's `DeepLinkService.CreateLink`, the customer app's
`generateMerchantDeepLink`) or `c` and `k` (the customer app's `generateInviteDeepLink`). So with
the template as quoted, a computer (or a phone whose project has no store id for it) that opens one
of them is sent to the target with `{{k}}`, `{{e}}` and `{{c}}` still in it. A phone whose project
has a store id goes to the store, which does not use the template. The `/nav-r` template is not quoted in any repo, and what the live
templates hold was not checked (no calls to live servers).

**The `.well-known` files** (`GET /.well-known/:filename`, `src/app/app.controller.ts` and
`src/well-known/`): served from the `well_known_files` table, read on every request
(`WellKnownService.getPublicFile`, only rows with `enabled = true`), with their stored content type
and `Cache-Control: public, max-age=3600`, which lets browsers and proxies keep a copy for an hour.
Live today: `apple-app-site-association` (paths `/m`, `/dev-m`, `/expo-m` for the customer app's
three builds and `/nav-r`, `/nav-dev-r`, `/nav-expo-r` for the courier app's)
and `assetlinks.json` (the same apps' Android packages and signing-certificate fingerprints). A
change to an app's bundle id, signing key or link path needs a matching change here, made in the
dashboard.

## The API

The OpenAPI-style list is not kept; the routes are in the controllers (`src/**/*.controller.ts`) and
old route notes are in [archive/API_ENDPOINTS.md](archive/API_ENDPOINTS.md) and
[archive/WELL_KNOWN_API.md](archive/WELL_KNOWN_API.md). Most routes are `POST` with a JSON body. Who
may call each route, and which function decides it, is in [data-paths.md](data-paths.md).

| Routes | Access | Called by |
|---|---|---|
| `GET /:shortCode` | public | Anyone who opens a link without the app; the phone's own browser after a QR scan |
| `GET /.well-known/:filename` | public | iOS and Android when they verify an app's link domain; the `apple-app-site-association` and `assetlinks.json` files |
| `GET /`, `/health`, `/error`, `/link` | public | People; Docker's health check (`/health`) |
| `POST /auth/login` (5 a minute), `/auth/refresh`, `/auth/logout` | public (they sign you in or out) | rowt-ui, through `rowt-console-sdk` (it calls `/auth/refresh` itself when a request answers 401) |
| `POST /auth/validate` | public | nothing in rowt-ui (its `validateUser` wrapper has no caller) |
| `POST /link` (create), `PUT /link/:id`, `DELETE /link/:id` | public route; the body carries the project's `projectId` and `apiKey` | rowt-ui (`api-client.ts`, with the project's key), or anyone holding a project's key. No Local backend or app calls it |
| `POST /link/byProjectId`, `/projects/getUserProjects`, `/projects/create`, `/projects/update`, `/well-known/getAll`, `/well-known/create`, `/well-known/update`, `/well-known/delete`, `GET /users/currentUser` | a signed-in user (`Authorization: Bearer <access token>`) | rowt-ui. Its Edit Project uses `POST /projects/update` (`project-manager.ts:524`, through `ApiClient.editProject` and `RowtSDKService.updateProject`) |
| `PUT /projects/:id`, `POST /projects/getById`, `/projects/generateApiKey`, `/well-known/getById`, `/users/byEmail`, `/users/byId`, `/users/delete`, `/users/usage`, `/users/tier`, `GET /auth/profile`, `POST /auth/updatepassword`, `POST /cleanup/trigger` | a signed-in user | nothing in rowt-ui (its wrappers for some of them have no caller) |
| `POST /users/create` | public (meant for multi-tenant sign-up) | nothing in Local |

Access tokens last an hour, refresh tokens seven days (`src/rowtconfig.ts`). `POST /link` answers
with the short URL as plain text (`https://<host>/<code>`; no `https://` when the host is
`localhost`). Errors from it come back as plain text with status 201, not as an HTTP error.

Rate limits count by the address the server sees (`ThrottlerGuard`'s default tracker is `req.ip`).
Behind a reverse proxy that is the proxy's address, because Express's `trust proxy` is not set, so
all visitors share one allowance (**read**). Requests a minute: 30 by default, 600 on
`GET /:shortCode` (high because it is shared), 100 on `/.well-known/*` and `/error`, 5 on
`/auth/login`.

## Background job

`CleanupScheduler` (`src/cleanup/`) runs at 02:00 every day (server time): it deletes visits older
than 90 days, and links older than 400 days with no visit in the last 32 days. The ages are fixed in
`src/rowtconfig.ts`. `POST /cleanup/trigger` runs it by hand (once per 30 minutes). Expired
blacklisted tokens are also cleared, at random, on about 1 in 100 requests (`JwtAuthGuard`).

## Configuration

Environment variables, or a `.env` file in the folder the server is started from (read by
`@nestjs/config`; a variable set in the environment wins over the file). `.env.example` is the
template; never commit a real `.env`. **One exception:** `ROWT_TENANT_MODE` is read when
`src/rowtconfig.ts` is first imported, before `.env` is loaded, so set it in the environment: from
a `.env` alone, `/health` reports that value but the code that checks the mode does not use it
(**ran** in an independent check: `/health` reported the `.env` value while the code ran in the other
mode; the cause is in `src/app.module.ts` and `src/rowtconfig.ts`).

| Variable | Meaning | If missing |
|---|---|---|
| `ROWT_DATABASE_URL` | `postgresql://user:password@host:port/db` (Postgres) | **the server stops at start** with `TypeError: Invalid URL` (`parsePostgresUrl('')` in `getDatabaseConfig`, `src/database/DatabaseFactoryConfig.ts`); there is no localhost fallback, and the `localhost`, `postgres` and `rowt` defaults written after it are never reached (**ran**) |
| `ROWT_DB_TYPE` | `postgres` or `sqlite` | `postgres` |
| `ROWT_DB_SSL` | `false` turns TLS to Postgres off | **TLS on**: a plain local Postgres then fails to connect |
| `ROWT_DB_SYNC` | `true` lets TypeORM create and alter tables at start | on anyway unless `NODE_ENV=production` |
| `ROWT_JWT_SECRET` | signs access and refresh tokens | **the server stops at start** with "JwtStrategy requires a secret or key" (`JwtStrategy`'s constructor; **ran**) |
| `ROWT_TENANT_MODE` | `single-tenant` (Local) or `multi-tenant`; set it in the environment, not only in `.env` (see above) | `single-tenant` |
| `ROWT_ADMIN_EMAIL`, `ROWT_ADMIN_PASSWORD`, `ROWT_ADMIN_UUID` | the one admin in single-tenant mode. Set both the email and the password. A password of 8 to 50 characters with upper, lower, digit and symbol is recommended: the rules in `src/rowtconfig.ts` are not applied to `ROWT_ADMIN_PASSWORD` | no password: nobody can sign in; a warning is logged when the email or the password is missing |
| `PORT` | listen port | 8080 |
| `NODE_ENV` | `production` switches off automatic table sync (unless `ROWT_DB_SYNC=true`) | development behaviour |

The variables `ROWT_FALLBACK_URL`, `ROWT_RATE_LIMIT`, `ROWT_LINK_EXPIRATION_DAYS` and
`ROWT_LINK_EXTENSION_DAYS` in `.env.example` are **not read by the code**; those settings are fixed
in `src/rowtconfig.ts`. `DOMAIN`, `TRAEFIK_NETWORK`, `ROWT_PORT` and `ACME_EMAIL` are only used by
the compose files.

## Install, check and test

Needs Node 26 (`.nvmrc`; the packages accept 20.19 and later) and npm. No private packages.

```sh
npm ci                 # about 955 packages; 15 s with a warm cache, about 5 min cold
npm run build          # nest build -> dist/ (6 to 40 s, depending on the machine)
npm run typecheck      # tsc --noEmit
npm test               # Jest, unit tests
npm run test:e2e       # the whole server against a PostgreSQL (see below)
npx eslint "{src,apps,libs,test}/**/*.ts"   # lint without changing files
```

| Command | Result on 9 Dec 2026 (Node 26.15.0) |
|---|---|
| `npm ci` | passes |
| `npm run build` | passes |
| `npm run typecheck` | passes |
| `npm test` | **passes: 7 suites, 71 tests**. Some tests print `console.error` lines for the error paths they check; that is expected |
| `npm run test:e2e` | **passes: 1 suite, 14 tests**, about 9 s, against PostgreSQL 17 |
| lint, as above | **fails: about 500 errors**, mostly Prettier formatting and unsafe-`any` rules; the count is about the same as before the upgrade |

`npm run lint` runs ESLint **with `--fix`**, so it rewrites files; use the command above to look
only. The unit tests cover the page a followed link returns, sign-in, refresh and sign-out, the
link and project controllers, the link repository, custom short codes, parameter substitution and
the `.well-known` module. The e2e suite (`test/api.e2e-spec.ts`)
starts the whole server on a real PostgreSQL and checks sign-in, projects, creating, following,
editing and deleting links (on a computer and on an Android phone), `.well-known` files and token
refresh. It fills and changes the database it is given, so it has no default: it stops with a
message until `ROWT_E2E_DATABASE_URL` points at a throwaway PostgreSQL (for example the one in
"Run it on your own computer": `ROWT_E2E_DATABASE_URL=postgresql://rowt@localhost:55432/rowt npm run test:e2e`).
Its secrets are made up fresh for every run.

**CI** (`.github/workflows/ci.yml`, GitHub-hosted runners) runs on every pull request and on `main`:
install, type check, build, unit tests, the e2e suite against a PostgreSQL service container, and
the migrations (see "Database changes").

## Run it on your own computer

1. Start a PostgreSQL (any 13+; checked with 17):
   ```sh
   docker run -d --rm --name rowt-pg -e POSTGRES_USER=rowt -e POSTGRES_HOST_AUTH_METHOD=trust \
     -e POSTGRES_DB=rowt -p 127.0.0.1:55432:5432 postgres:17-alpine
   ```
   (`trust` means the database asks for no password; it is only reachable from this computer.)
2. Build and start the server with local-only settings (the secrets are made up for this run):
   ```sh
   npm run build
   ROWT_DATABASE_URL=postgresql://rowt@localhost:55432/rowt ROWT_DB_SSL=false \
   ROWT_DB_SYNC=true ROWT_JWT_SECRET="$(openssl rand -hex 32)" \
   ROWT_ADMIN_EMAIL=admin@example.com ROWT_ADMIN_PASSWORD="$(openssl rand -hex 16)" \
   ROWT_ADMIN_UUID=00000000-0000-4000-8000-000000000001 PORT=3000 \
   npm run start:prod
   ```
   (or put the same values in a `.env` file and run `npm run start:dev` for watch mode; **not
   run**).
3. Check: `curl localhost:3000/health` answers `{"status":"ok",...}`.

Checked on 8 Dec 2026 with exactly these steps: health answered, the admin signed in, a project was
created with `POST /projects/create` (the body needs `userId` = the `userId` from
`GET /auth/profile`), a link was created with a custom code and an `http(s)` template, and following
it gave the filled-in address on a computer and the Play Store on an Android user agent.

To manage links in a browser, run [rowt-ui](https://github.com/Generation-One/rowt-ui) with
`ROWT_API_ENDPOINT=http://localhost:3000`.

Local's shared local setup ([local-platform](https://github.com/Generation-One/local-platform),
`./lp`) lists this repo but cannot run it yet.

## Build the image, and deploy

```sh
docker build --target production -t rowt-server .
```

Checked: builds (about 140 MB) and runs with the variables above passed as `-e`; `/health`
answered. The image runs `node dist/main.js` as a non-root user, listens on 3000, and has a Docker
health check on `/health`. It copies `.env.example` in as `.env`; real values must come from the
environment, which wins.

**How Local deploys it:** Radiate, Local's deployment tool (`G1.Radiate`, service definition
`Servers/DockerRowtServer.cs` in the `Pack1` deployments), clones this repo, checks out the highest
`v` tag without a hyphen, builds the `Dockerfile`, and runs it beside its own `postgres:17-alpine`
container behind Traefik on the public domain. Radiate sets `ROWT_TENANT_MODE=single-tenant`,
`ROWT_DB_TYPE=postgres`, `ROWT_DB_SSL=false`, `ROWT_DB_SYNC=true` and the admin email, password and
id from its settings for that service; the container listens on 3000 behind Traefik. **Merging to
`main` publishes nothing: a deploy builds the newest version tag.** Every container Radiate starts
gets the restart policy `unless-stopped` (`G1.Radiate`,
`src/G1.Radiate.Docker/DockerDeploy.cs:109`), so a server process that exits is started again by
Docker. A release is a new tag followed by a deploy, and live releases wait for Frank.

The compose files, `deploy.sh`/`deploy.bat`, `start.sh`/`start.bat`, `validate-deployment.sh` and
`test-standalone.sh` come from the upstream fork's own Docker set-up and are not how Local deploys.
`docker-compose.yml` expects an external `traefik` network and routes `localhost/rowt`; **not run**.
It takes `ROWT_JWT_SECRET` and `ROWT_ADMIN_PASSWORD` from the environment or `.env` and refuses to
start without them.

## Database changes

Tables follow the entities through `synchronize`; there are no committed migration files yet.
`npm run migration:generate|run|revert|show` use TypeORM 1's own command line with the data source
in `src/database/migrations/migration-datasource.ts` (it reads `ROWT_DATABASE_URL`); CI generates
a baseline from the entities on an empty database, runs it, checks that nothing is left to
generate, and reverts it. Adding a column to an entity therefore changes the live database on the
next start. Renaming or removing one can drop data:
plan it and say so in the pull request.

## Things to know

- The repo is **public** on GitHub. Keep secrets, real hostnames' credentials and `.env` files out
  of it.
- Single-tenant mode keeps the admin's password hash in memory and syncs it into the `users` table
  at start. **Changing `ROWT_ADMIN_EMAIL` starts a new admin row**, and the dashboard then lists no
  projects for it (the old ones stay in the database under the old row); the links keep working.
- An unhandled error outside a request's own `try`/`catch` ends the Node process (the default since Node 15).
  Docker then restarts the container (restart policy above), and requests in flight are lost. The
  tests do not cover this.
- The code still contains upstream's multi-tenant and Stripe subscription paths (`stripe`
  dependency, tier limits in `rowtconfig.ts`); they are switched off (`stripe_integration: false`)
  and unused by Local.
- `@neondatabase/serverless` is a dependency but not used.
- There is no `LICENSE` file; licence to be decided. The archived READMEs carry the upstream
  project's own licence text; it is not a decision for this copy.
- `rowt-server.code-workspace` is an editor file.

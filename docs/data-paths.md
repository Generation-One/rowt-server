# Data paths: identity, links, and how Local's apps and hubs make and read them

The server's main paths followed through the code on `main` at `2def0fc`, 9 December 2026, plus the
code in the other repos that produces and consumes its links. Each step names the function that does
it, with the file. Where the code has no check, this page says "no check". **Ran** means the step
was run against a local build of this commit (PostgreSQL 17 in Docker, throwaway settings, 9 Dec);
**read** means only read in the code. Nothing was run against Local's live servers. Backend and app
symbols are named in their repos, as of: G1.Merchant.Hub `d2e90f26`, G1.Platform.Core `9edc5e7`,
G1.Dsp `8c368af3`, G1.Radiate `895e5fd`, local-app `c5b03f6`, local-navigator-app `ce3bb60`,
merchant-operator `c3b7abb`.

This repo is public: the weaknesses found while tracing these paths are kept in the Local arc's
findings list, not here. This page says what the code does today, not what it should do; where a
step says what the code checks, that is all it says, so do not read it as a security statement.

The system-wide view is in
[trust.md](https://github.com/Generation-One/local-platform/blob/main/docs/system/trust.md) and
[journey 1](https://github.com/Generation-One/local-platform/blob/main/docs/system/journeys/01-customer-finds-food.md).

## 1. Identity: who the server thinks you are

Rowt has two ways of knowing who you are, and they do not meet: a **sign-in token** (for the
dashboard's routes) and a **project API key** (for creating, editing and deleting links). Following a
link needs neither. Local does not use Zitadel, Platform Core or the apps' signing keys here.

### The admin account (single-tenant, as Local runs it)

| Step | Function | Behaviour |
|---|---|---|
| Start-up | `AuthRepositoryAdapter.initializeSingleTenantPassword` (`src/auth/auth.repository.adapter.ts:39`, called from the constructor, line 33) | Hashes `ROWT_ADMIN_PASSWORD` (bcrypt, 10 rounds) into memory. Looks up a `users` row by `ROWT_ADMIN_EMAIL`: if there is one, overwrites its password hash; if not, `UsersService.createUser` makes one. **Ran:** the row's role is `user`: `UserRepositoryAdapter.createUser` (`src/users/users.repository.adapter.ts:72`) always writes `role: 'user'`, so the `role: 'admin'` passed from `auth.repository.adapter.ts:73` is not kept |
| Check the password | `validateCredentials` (line 85) | In single-tenant mode compares the supplied password with that in-memory hash (line 119). A wrong password gives 400. This is the whole sign-in check |
| Issue tokens | `login` (line 145) then `generateNewTokens` (line 257) | Signs `{ sub: <users row id>, email, role }` with `ROWT_JWT_SECRET`: access token 1 hour, refresh token 7 days (`src/rowtconfig.ts`). The refresh token is stored in `refresh_tokens`. **`ROWT_ADMIN_UUID` is never in a token:** it is only the `id` of a temporary object in `validateCredentials` (line 104); `sub` is the database row's own id (**ran:** the two differed) |
| Rate limit | `@Throttle` on `AuthController.login` (`src/auth/auth.controller.ts:28`) | 5 a minute per client address. **Ran:** further logins in the same minute are refused with 429 |
| Check on every other route | `JwtAuthGuard.canActivate` (`src/auth/tokens/jwt-auth.guard.ts:53`), registered as a global guard in `src/app.module.ts` | Routes marked `@Public()` (`src/auth/public.guard.ts:4`) pass. Others need `Authorization: Bearer <token>`; the token must not be in `blacklisted_tokens` (line 77); then Passport's JWT strategy (`JwtStrategy`, `src/auth/tokens/jwt.strategy.ts:15`) verifies signature and expiry against `ROWT_JWT_SECRET` |
| What `req.user` holds | `JwtStrategy.validate` (line 15) | Only `{ userId, username }`, and the token has no `username`. So the code that reads `req.user.email`, `req.user.role` or `req.user.id` gets `undefined`: `AuthController.getProfile` (`auth.controller.ts:154`, **ran:** `GET /auth/profile` returns only `userId`), `UsersController.deleteUser` (`users.controller.ts:67`, the one place a role is looked at) and `UsersController.getSignedInProfile` (line 43) |
| Sign out | `AuthRepositoryAdapter.logout` (line 189) | Deletes the refresh token row and writes the access token into `blacklisted_tokens` for an hour. **Ran:** the blacklisted access token is refused afterwards |
| Refresh | `AuthController.refresh` (line 76) then `validateRefreshToken` (line 237) | A refresh token present in `refresh_tokens` gets a new pair; the old row stays (refresh tokens are not rotated; **ran**) |
| Missing secret | `JwtStrategy` constructor | No `ROWT_JWT_SECRET`: the server does not start (**ran:** "JwtStrategy requires a secret or key") |

What this means in practice:

- In single-tenant mode **there is one kind of signed-in user**: whoever signed in with the admin
  password. No route checks a role.
- The password rules in `src/rowtconfig.ts` (`passwordRequirements`) are applied by
  `validatePassword` only inside `AuthService.updatePassword`, which single-tenant mode refuses.
  Nothing checks the strength of `ROWT_ADMIN_PASSWORD`.
- **Changing `ROWT_ADMIN_EMAIL` starts a new admin row.** Projects belong to a user id; the dashboard
  lists projects by the token's `sub` (`ProjectController.getUserProjects`,
  `src/projects/project.controller.ts:68`), so after the change the old projects are not listed
  (**ran:** an empty list). The links themselves keep working. Plan the change: nothing moves the
  old projects to the new row.
- Do not use `GET /users/currentUser` to find out who is signed in: it reads `req.user.id`, which
  `JwtStrategy.validate` never sets. The signed-in user id is `req.user.userId`.

### Project API keys

| Step | Function | Behaviour |
|---|---|---|
| Made | `ProjectEntity.generateApiKey` (`src/projects/project.entity.ts:53`, `@BeforeInsert`) | A random UUID when the project is inserted and none was supplied. `POST /projects/create` (`ProjectController.createProject`, line 119) stores the body as it comes (including the owner, `userId`) |
| Shown | `ProjectRepositoryAdapter.getUserProjects` (`project.repository.adapter.ts:132`) | The dashboard's project list returns each project's key in clear; the dashboard then puts it in every link request (rowt-ui `link-form-component.ts:1266` and `:1292`) |
| Replaced | `ProjectRepositoryAdapter.regenerateApiKey` (line 168, filtered by project and the token's user); `updateProject` (line 143, `POST /projects/update`) saves the body as it comes | Nothing in rowt-ui calls `regenerateApiKey`, so no dashboard action replaces a key. Edit Project does call `updateProject` (`project-manager.ts:524`), with the changed name, addresses, store ids and schemes and no key |
| Checked | `ProjectRepositoryAdapter.authorize` (line 125) | One query on the project id and the API key. It is the only check behind link create, edit and delete, and it does not look at who is calling |

### Who may do what, route by route (the routes that touch links, projects and `.well-known`)

A dash means the code does no further check.

| Route | Sign-in needed | Other check (function) | Notes |
|---|---|---|---|
| `GET /:shortCode` | no (`@Public` on `AppController.getLink`) | — | 600 a minute, shared by all visitors behind a reverse proxy (technical.md, "The API"). Logs a visit |
| `GET /.well-known/:filename` | no | serves only files with `enabled = true` (`findEnabledByFilename`, `well-known.repository.adapter.ts:53`) | 100 a minute |
| `POST /link` (create) | no (`@Public`, `link.controller.ts:23`) | `ProjectService.authorize(projectId, apiKey)` (line 34); reserved short codes refused (`LinkService.createLink`, `link.service.ts:27`) | Answers with the new link as plain text, and an error also as plain text with status 201 (line 56) |
| `PUT /link/:id`, `DELETE /link/:id` | no (`@Public`, lines 97 and 176) | the link is found by its code, then `authorize(<that link's project id>, <apiKey from the body>)` (lines 119 and 198) | A link's code is public (it is in the URL) |
| `POST /link/byProjectId` | yes | — | Returns every column of every link of the project asked for |
| `POST /projects/getById`, `/projects/update`, `/projects/create` | yes | — | The project (or owner) comes from the body |
| `POST /projects/getUserProjects`, `/projects/generateApiKey`, `PUT /projects/:id` | yes | filtered by the token's `sub` | |
| `POST /well-known/*` | yes | filtered by the token's `sub` (`well-known.repository.adapter.ts:36`, `:43`; `create` stores it) | The public route serves a file by name whoever owns it |
| `POST /users/*`, `POST /auth/updatepassword`, `POST /cleanup/trigger` | yes, except `POST /users/create` | — | `updatepassword` is refused in single-tenant mode |

Single-tenant mode has one real user.

**Making a link that works in Local needs no access to Rowt at all.** `https://r-api.the-local.one/m`
is a public address; the `k`, `e` and `c` in it are filled in from whatever the person puts in the
address (`substituteParameters`, `src/utils/parameterSubstitution.ts:96`: 150 characters at most, a
short list of refused characters, every placeholder present). Rowt does not know what a merchant key
or a hub address is. What the app does with the address is decided in the app (section 3).

## 2. Following a link (what the server does)

`AppController.getLink` (`src/app/app.controller.ts:110`), in order:

1. `AppService.findLinkByShortCode` loads the link with its project. No link: a redirect to
   `./error` (the code asks for 307, Express sends 302; **ran**).
2. The visit is written in the background (`logInteraction`, `app.repository.adapter.ts:206`; errors
   are swallowed): one `interactions` row (country, referer, browser, OS, device) and
   `lifetime_clicks + 1`. **No IP address is stored.** The country comes from the `timezone` or
   `x-timezone` header and `accept-language` (`getCountry`), not from the address.
3. `AppService.openAppOnUserDevice` fills `{{name}}` from the query (`app.service.ts:29`). If the
   link is a template and substitution fails, or the query is empty, the page still gets the
   **unfilled** template (**ran:** `{{k}}` appeared literally in the page when `/m` was opened with
   no query). Substitution fails when any placeholder is missing. The `/m` template has `k`, `e`
   and `c`; the hub's links carry `k` and `e` and the app's invitations `c` and `k`, so on a computer
   each reaches the unfilled target (**ran**, the function called with that template: "Missing
   required parameters"; the live template was not checked).
4. Store or target (`app.controller.ts`, `getLink`): an `http(s)` target on a phone whose project
   has the store id goes straight to the App Store or Play Store (**ran** for an iPhone and an
   Android user agent); anything else tries the app scheme, then falls back after 1 to 2 seconds.
   A project with no `ios_scheme` or `android_scheme` set turns a custom-scheme link into text
   starting `null` (**ran**). The Play Store address of a customer link also carries the restaurant
   and the invite code in `referrer` (`src/utils/playReferrer.ts`; **read**, the table and a worked
   example are in the `rowt-server-link-contract` skill). The server's log gets no request headers
   and no visitor's address (**read**).

Normally, opening a link with the app installed does not reach this code: the phone opens the app
itself because the app's declared domain and path match (section 3; **read**, not tried on a phone).
So **visits mostly count people without the app**, and the nightly clean-up (section 4) acts on those
counts.

## 3. How Local's apps and hubs make and read links

| Where | Function | What it does |
|---|---|---|
| Merchant Hub, the `/app-link` page | `AppLinkController.Index` (`G1.Merchant.Hub.Web/Controllers/Web/AppLinkController.cs`, route `app-link`, `[AllowAnonymous]`) | Takes the hub's own default seller key (`ISellerRepository.GetDefaultPublicKey`), asks `DeepLinkService.GetLink`, and answers `302` to the result. No code read here puts `/app-link` in a QR code (next row), and merchant-operator's generated client method `getAppLink` has no caller; what the printed QR codes encode is not recorded in any repo. **Read** |
| Merchant Hub, building the link | `DeepLinkService.CreateLink` (`Services/DeepLinkService.cs`) | Starts from `AppStoreConfig.MerchantRelayUrl` (`G1.Platform.Core`, `AppStoreConfig.cs:16`, default `https://r-api.the-local.one/m`; configuration section `AppStore`) and sets `k` = the seller's public key and `e` = the hub's own address without the scheme. The address is worked out from the request: `GetBaseUrlWithoutSuffix("app-link")` (`G1.Platform.Core`, `HttpRequestUrlHelper.cs`) reads `X-Forwarded-Proto`, `X-Forwarded-Host`, `X-Forwarded-Port` and `X-Forwarded-Prefix`, falling back to the request's own host. **Cached:** `GetLink` is `_cache.GetOrAdd(merchantKey, CreateLink)` (line 18) in a singleton, so the first request's address is what every later caller gets until the hub process restarts. **Read** |
| Merchant Hub, the link in the merchant's screens | The four `CompositeView*Endpoint.cs` endpoints under `Controllers/Sellers/Views/` | Put the same link in `deepLinkUri` of the seller view. Three of them are `AllowAnonymous` (by document id, by seller key, and the default); only the canonical query (`POST api/seller/composite/query`) needs `Admins`. merchant-operator draws its QR code from that field, so the QR encodes the Rowt link itself (`src/domains/sellers/ui/EditSeller/TabsContent/ShareContent.tsx:30`, `:155`). **Read** |
| DSP, the courier's link | `GetDiscoveryEndpoint` (`G1.Dsp.Web/Controllers/Api/Discovery/GetDiscoveryEndpoint.cs`, `GET api/discovery`, anonymous) | `RegistrationDeepLink = https://{DspLinkOptions.DeepLinkUri}?e={this DSP's address without the scheme}` (line 55). `DspLinkOptions.DeepLinkUri` defaults to `r-api.the-local.one/nav-r` (configuration section `Links`). dsp-operator shows it (`src/domains/settings/ui/DiscoveryPage.tsx`). **Read** |
| Customer app, making links | `DeepLinkService.generateMerchantDeepLink` (called from `MerchantDetailScreen.tsx:290`) and `generateInviteDeepLink` (`PublicKeyQRCode.tsx:54`) | `https://r-api.the-local.one/<path>?k=<key>&e=<address>` or `?c=invite&k=<key>`; the path is `/m`, `/dev-m` or `/expo-m` by build (`getPathForEnvironment`). **Read** |
| Customer app, opening | `DeepLinkService.parseDeepLink` (`src/domains/shared/services/DeepLinkService.ts:67`), called from `DeepLinkHandler.handleDeepLink` | Accepts only host `r-api.the-local.one` and the three paths. `c=invite` needs a Base58 key of 32 to 44 characters. A merchant link needs `k` and `e` (`ensureHttps` adds `https://` to a bare host) and `validateParams` (line 153): `k` Base58 characters, `e` a parseable URL. **Read** |
| Customer app, using it | `DeepLinkMerchantService.createPinnedMerchant` (`src/domains/shared/services/DeepLinkMerchantService.ts`) | Builds an API client for the link's `e`, asks it for the seller view by `k` (`getApiSellerComposite2`, line 84) and saves the result as a pinned merchant under the link's `k` (line 164). What local-app checks about the key and the address is in its own data-paths page. **Read** |
| Phone, the link opens the app | `app.config.ts` of each app | iOS `associatedDomains: ['applinks:r-api.the-local.one']`; Android intent filters for host `r-api.the-local.one` with `pathPrefix` = the build's path (`autoVerify: true`). The phone checks them against the `.well-known` files this server serves (section 1 of technical.md). **Read** |
| Courier app | `DeepLinkListener.parseFleetEndpoint` (`local-navigator-app/src/domains/ui/components/DeepLinkListener.tsx`) | Accepts host `r-api.the-local.one` with route `nav-r`, `nav-dev-r` or `nav-expo-r` (or the scheme `local-navigator://`), takes `e` (or `endpoint`), adds `https://`, and opens `JoinFleetWizard` with it as the fleet address (line 143). The fleet is then asked for its discovery record (journey 6). No signature or key is in this link. **Read** |

No Local code calls Rowt's own API (`/link`, `/projects`, `/auth`): **a search of the backend, app
and screen repos for the Rowt host, the `/nav-*` paths and "rowt" found only the places above**
(address building and reading, `app.config.ts`, and doc comments). Links are made by hand in the
dashboard or by code that talks to the API outside these repos. How the live links (`/m`, `/dev-m`,
`/expo-m`, `/nav-r`, `/nav-dev-r`, `/nav-expo-r`) were created is not recorded in any repo.

## 4. What the server keeps and deletes

- `CleanupScheduler.handleCleanup` (`src/cleanup/cleanup.scheduler.ts:13`) runs
  `CleanupService.cleanupExpiredDataOptimized` at 02:00 server time (`src/rowtconfig.ts`). It deletes
  `interactions` older than 90 days, then `links` created more than 400 days ago that have **no
  interaction in the last 32 days** (`src/cleanup/cleanup.service.ts:110`, `:122`). **Ran:** a
  400-day-old link with no visits was deleted; a new one was kept.
- **A printed link is not exempt.** Visits are counted when someone reaches the server (section 2),
  which people with the app mostly do not, so an old link used only by people who have the app can be
  deleted. Check the oldest links' `created_at` before relying on one.
- **Ran:** if an old link has visits that are between 32 and 90 days old, the link delete fails on
  the foreign key from `interactions` and the run stops with an error (the manual trigger answered
  500). The visits older than 90 days were deleted just before, in the same run, so only the links
  stay; such a link goes in a later run, once its last visit is older than 90 days.
- `POST /cleanup/trigger` runs the same job; one call per 30 minutes (`cleanup.controller.ts:10`).
- Expired sign-in tokens are removed every 12 hours (`TokenCleanupService`,
  `src/tokenCleanup/tokenCleanup.service.ts:20`) and at random on about 1 request in 100
  (`JwtAuthGuard.cleanupExpiredTokens`).

## 5. What is not in the code today

- Migrations: tables follow the entities (`synchronize`).
- Request validation: the validation pipe and the exception filter are commented out in
  `src/main.ts`, so the `class-validator` decorators in the DTOs do not run (**ran:** a project with
  a non-URL `baseUrl` was saved, and a 13-character short code reached the database and failed
  there). The checks that do run are in the services (short-code reserved words, `.well-known`
  content rules, template substitution).
- A comparison of a link's target with its project's `baseUrl` (stored, never compared).
- Any check on a link's `k` or `e` at the server: the apps decide what to trust.
- An audit log of who changed a link or a `.well-known` file.

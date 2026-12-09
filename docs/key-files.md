# Key files: read these first

About twenty files that explain how rowt-server works, grouped by what they do, one line each on why
they matter. Paths are from the repo root. The server is 85 source files (without tests); the rest
are DTOs, ports and adapters that these files use. A few files in other repos complete the picture (last
section).

## Start-up and configuration

1. `src/main.ts`: the entry. Listens on `0.0.0.0:PORT`, CORS open to any origin, and the global
   validation pipe and exception filter are commented out, so the decorators in `*.dto.ts` do not
   run (checks live in the services).
2. `src/app.module.ts`: wires every module and the two global guards: `ThrottlerGuard` (rate limit)
   and `JwtAuthGuard` (sign-in). Anything not marked `@Public()` needs a token.
3. `src/rowtconfig.ts`: the settings that are fixed in code: tenant mode, clean-up schedule and
   ages, default rate limit, token lifetimes, password rules, tier limits (unused).
4. `src/database/DatabaseFactoryConfig.ts`: how the database is reached: `ROWT_DATABASE_URL`, TLS
   unless `ROWT_DB_SSL=false`, and `synchronize` (tables follow the entities, no migrations).

## Following a link (public, no sign-in)

5. `src/app/app.controller.ts`: `getLink` (`GET /:shortCode`) is the heart of the server: finds the
   link, logs the visit, fills the template, picks store or target by device and writes the HTML
   page with the redirect script. `getWellKnownFile` serves the `.well-known` files.
6. `src/app/app.service.ts` and `src/app/app.repository.adapter.ts`: template substitution call,
   `logInteraction` (visit row and click count), `openAppOnUserDevice` (custom-scheme links).
7. `src/utils/parameterSubstitution.ts`: the `{{name}}` template rules: 150-character limit,
   refused characters, every placeholder required.

## Who may do what

8. `src/auth/tokens/jwt-auth.guard.ts`: the sign-in check for every non-`@Public()` route (Bearer
   header, token blacklist, then the JWT check). `src/auth/public.guard.ts` is the `@Public()`
   marker.
9. `src/auth/tokens/jwt.strategy.ts`: verifies the token with `ROWT_JWT_SECRET` and decides what
   `req.user` holds (`userId` only).
10. `src/auth/auth.repository.adapter.ts`: the admin account (single-tenant): password hashed at
    start, `validateCredentials`, `login`, token making (`generateNewTokens`), `logout`.
11. `src/projects/project.repository.adapter.ts`: `authorize` (project id and API key: the check
    behind link create, edit and delete); `updateProject` (`POST /projects/update`, what the
    dashboard's Edit Project calls, with no further check); `regenerateApiKey` and `editProject`
    (`POST /projects/generateApiKey` and `PUT /projects/:id`; they filter by the signed-in user, and
    nothing in rowt-ui calls them).
12. `src/links/link.controller.ts`: link create, list, edit and delete; the three public routes
    that call `authorize` themselves.

## Data

13. `src/links/link.entity.ts`, `src/links/interaction.entity.ts`, `src/projects/project.entity.ts`,
    `src/well-known/well-known.entity.ts`, `src/users/user.entity.ts`: the tables (see the data
    section of technical.md). Column and table names come from the entity plus the snake-case
    naming strategy.
14. `src/well-known/well-known.service.ts` and `well-known.repository.adapter.ts`: validation of
    the `.well-known` files (filename, size, a blocklist of script patterns) and the
    owner-filtered reads and writes.
15. `src/cleanup/cleanup.service.ts` (`cleanupExpiredDataOptimized`) and `cleanup.scheduler.ts`: the
    nightly delete of old visits and idle old links.

## Build and deploy

16. `Dockerfile`: the image Radiate builds (Node 26, non-root, health check, `.env.example` copied
    in as `.env`).
17. `package.json` and `nest-cli.json`: scripts. `lint` rewrites files; `migration:*` run TypeORM's
    command line against `src/database/migrations/migration-datasource.ts`; `start:prod` runs `dist/main.js`, so build first.
18. `.env.example`: the template. Four of its variables are not read (see technical.md).

## Pages

19. `src/pages/help.html`, `error.html`, `rejectGet.html`: the three HTML pages served as they are
    (`readHtmlFile` reads them relative to the working directory).
20. `src/utils/readHtmlFile.ts`: why the server must be started from the repo root or `/app`.

## Files in other repos that complete the picture

- `G1.Radiate`: `src/G1.Radiate.Deployments.Pack1/Servers/DockerRowtServer.cs` (how it is built,
  configured and restarted) and `DockerRowtUi.cs`; `src/G1.Radiate.Docker/DockerDeploy.cs` (the
  restart policy).
- `G1.Platform.Core`: `src/G1.Api.Common/Components/AppStore/AppStoreConfig.cs` (`MerchantRelayUrl`,
  the default `https://r-api.the-local.one/m`) and `HttpRequestUrlHelper.cs` (how a hub works out
  its own address for `e`).
- `G1.Merchant.Hub`: `src/G1.Merchant.Hub.Web/Controllers/Web/AppLinkController.cs` and
  `Services/DeepLinkService.cs` (builds the link), plus the four `CompositeView*Endpoint.cs`
  endpoints that put it in `deepLinkUri`.
- `G1.Dsp`: `src/G1.Dsp.Web/Controllers/Api/Discovery/GetDiscoveryEndpoint.cs` and
  `src/G1.Dsp.Primitives/Domains/Platform/Configurations/DspLinkOptions.cs` (the courier link).
- `local-app`: `app.config.ts` (associated domain, link path per build),
  `src/domains/shared/services/DeepLinkService.ts` and `DeepLinkMerchantService.ts` (parse and use
  the link).
- `local-navigator-app`: `app.config.ts` and
  `src/domains/ui/components/DeepLinkListener.tsx` (the courier side).
- `merchant-operator`: `src/domains/sellers/ui/EditSeller/TabsContent/ShareContent.tsx` (draws the
  QR code from `deepLinkUri`).
- `rowt-ui`: the dashboard that edits all of the above data
  ([repo](https://github.com/Generation-One/rowt-ui)).

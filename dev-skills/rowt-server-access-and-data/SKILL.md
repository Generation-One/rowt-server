---
name: rowt-server-access-and-data
description:
  "How rowt-server decides who may do what, and how to add or change a route, an entity or a table
  safely: the two kinds of identity, what req.user holds, owner filters, why validation lives in
  services, and what synchronize does to the live database. Triggers: add a route, @Public, req.user,
  JwtAuthGuard, project API key, authorize, owner check, add a column, synchronize, entity change,
  single-tenant admin."
---

# Access and data in rowt-server

Read [docs/data-paths.md](../../docs/data-paths.md) section 1 first: it lists, route by route, the
check that runs and the function that does it.

## Two kinds of identity

- **A signed-in user** (dashboard routes): `JwtAuthGuard` is global, so every route needs a token
  unless it carries `@Public()`. Single-tenant mode has one account, from the environment.
- **A project API key** (link create, edit, delete): those three routes are `@Public()` and call
  `ProjectService.authorize(projectId, apiKey)` themselves. A new route that works on links or
  projects without a token must do the same; `@Public()` is not a check.
- They do not meet: a token does not grant a project's key, and a key does not sign anyone in.

## Rules for a route

- **`req.user` is `{ userId, username }`**, set by `JwtStrategy.validate`, and the token has no
  `username`. Use `req.user.userId`. `req.user.email`, `.role` and `.id` are undefined today: code
  that reads them does not do what it looks like it does, and there is no role to check in
  single-tenant mode.
- **Filter by owner in the adapter's query** (`where: { id, userId }`), as `regenerateApiKey` and the
  `.well-known` repository do, not in the controller after the fact. A route that takes a project or
  link id from the body and does not filter by `userId` or call `authorize` is open to every
  signed-in user, and to anyone for `@Public()` routes.
- **Check a value is present before it goes into a `where`**, as the controllers' `if (!userId)`
  does. TypeORM 0.3 skips a key whose value is `undefined` or `null`, so a filter built from a
  missing value filters nothing.
- **Await the service call inside the `try`.** The global exception filter is off, so an error from
  an un-awaited promise is not turned into a response: it ends the process (Node 20), and Docker
  restarts it.
- **Validate in the service.** The validation pipe is commented out in `src/main.ts` (it needs
  testing and rewriting of the error handling), so the `class-validator` decorators in the DTOs are
  documentation. Existing checks: short-code reserved words (`LinkService.createLink`), `.well-known`
  rules (`WellKnownService`), the template rules in `parameterSubstitution`.
- **Do not log request bodies or headers** in new code; the redirect page and sign-in already log
  more than they should, and the log is where support looks first.

## Entities and tables

- **Tables follow the entities (`synchronize`), also in production** (Radiate sets `ROWT_DB_SYNC=true`).
  The next start after a deploy alters the live database: adding a nullable column is fine; renaming
  or dropping one, or adding a non-null column without a default, can lose data or stop the start.
  Say in the pull request what the change does to existing rows. `npm run migration:*` is broken
  (wrong data source path); there is no migration history to lean on.
- Column names are snake case through `SnakeNamingStrategy`; raw SQL in the adapters and the
  clean-up job uses those names.
- `links.id` is the short code (12 characters): the caller's custom code, or else the first 12 hex
  characters of a random UUID. `LinkEntity.generateCustomUid` (`@BeforeInsert`) tries Postgres
  `generate_uid(12)` through `this.manager`, but an entity has no `manager`, so it always throws and
  the UUID slice is used (**ran:** it logs "Error generating UID, using application fallback"). The
  SQL function exists only in `src/database/migrations/uidFunction.ts`, which nothing runs
  (`init-db.sql` makes `generate_short_id`). `interactions` belong to a link by a foreign key with
  no cascade: delete a link through
  `LinkRepositoryAdapter.deleteLink` (transaction, visits first), not a bare `DELETE FROM links`.
- Keep upstream's ports and adapters: data access in `*.repository.adapter.ts`, the interface in
  `*.repository.port.ts`.

## Checklist

- Every route either needs a token or checks a project key, and the query that follows is filtered
  by the owner or the project.
- Uses `req.user.userId`.
- Service calls awaited inside `try`.
- The pull request says what an entity change does to the live tables.

# AGENTS.md: rowt-server

## Read this first

- This file is for everyone who works on this repo: any agent, any tool, any developer. Keep it true
  for all of them.
- Keep local information out of it: nothing about one person's machine, paths, accounts or team
  setup.
- Do not assume a tool. Some agents reading this will not have the tools others have.

Local's short-link and deep-link server (a modified copy of the open-source Rowt server, NestJS and
PostgreSQL). It serves the links behind merchant QR codes and invitations, and the `.well-known`
files that let the Local apps open them. Read these before changing code:

| File | What it holds |
|---|---|
| [docs/overview.md](docs/overview.md) | what it is, who uses it, who makes and reads its links |
| [docs/technical.md](docs/technical.md) | structure, configuration, run, test and deploy |
| [docs/data-paths.md](docs/data-paths.md) | who may do what, route by route, with the function behind each check; how Local's hubs and apps make and read links |
| [docs/key-files.md](docs/key-files.md) | the twenty files to read first |
| [dev-skills/](dev-skills/) | how we run, change and prove it here, the link contract, and the access and data rules |

Read data-paths before touching sign-in, a route, or a link path.

## Commands

```sh
npm ci
npm run build                               # nest build -> dist/
npm run typecheck                           # tsc --noEmit; must pass
npm test                                    # Jest; must pass
npm run test:e2e                            # whole server; needs ROWT_E2E_DATABASE_URL = a throwaway PostgreSQL (docs/technical.md)
npx eslint "{src,apps,libs,test}/**/*.ts"   # lint, read-only; ~500 old errors today, don't add to them
npm run start:prod                          # needs a PostgreSQL and the variables in docs/technical.md
curl localhost:3000/health                  # with PORT=3000
```

`npm run lint` runs ESLint with `--fix` and rewrites files; don't use it for checking.
To run locally, follow "Run it on your own computer" in [docs/technical.md](docs/technical.md)
(PostgreSQL in Docker, `ROWT_DB_SSL=false`, made-up admin settings). Local's shared local setup,
[local-platform](https://github.com/Generation-One/local-platform) (`./lp setup`, `./lp run <repo>`),
lists this repo but does not run it yet.

## Rules

- **The live server is built from the highest `v` tag without a hyphen, not from `main`.** Merging
  publishes nothing; a new tag does, at the next deploy of Local's deployment tool. Work on a
  branch and open a pull request. Tags and deploys need the project's say-so.
- **CI** (`.github/workflows/ci.yml`, GitHub-hosted) runs on every pull request and on `main`: install,
  type check, build, unit tests, the e2e suite against a PostgreSQL service container, and the
  migrations. Run the same locally and say in the pull request what you ran. The redirect page,
  sign-in and clean-up have no unit tests (the e2e suite covers the main paths), so also say how
  you proved a change.
- **Tables follow the entities** (`synchronize` is on in production). Adding a column changes the
  live database at the next start; renaming or removing one can lose data. Say so in the pull
  request. The migration scripts (`npm run migration:*`) work, but no migration files are
  committed yet.
- **Links already in use must keep working.** The live paths `/m`, `/dev-m`, `/expo-m`, `/nav-r`,
  `/nav-dev-r`, `/nav-expo-r`, the `{{k}}`/`{{e}}`/`{{c}}` parameters and the `.well-known` routes
  are printed on QR codes and built into the apps.
- **Access checks:** a route that touches projects, links or files must check that the caller may
  act on that item (the project's API key, or that the signed-in user owns it). Being signed in,
  or reaching a `@Public()` route, is not enough on its own. Use `req.user.userId`: it is the only
  field `req.user` reliably holds.
- **Errors:** await service calls inside the route's `try`. The global exception filter is off, so an
  error outside it ends the process.
- **No secrets in the repo.** It is public. Never commit a `.env`, password, JWT secret, database
  URL with a password, or API key; configuration lives in the environment of the machine that runs
  it (`~/.local-platform/<service>` where local-platform sets one up), and commits never include
  `ks/`, `dp-keys/` or local config. If you find one committed, say so without repeating it.
- **Outside libraries** (NestJS, TypeORM, Passport, Express): check current docs via Context7
  rather than from memory. Local's own code is the source for Local's own APIs. Package tokens
  come only from the environment, never a command-line flag; this repo needs none.
- **Licence:** to be decided. Add no `LICENSE` file or header.
- **Live servers:** run and test against a local database. Make no calls to Local's live servers.
- Keep upstream Rowt's structure (ports and adapters per module: `*.repository.port.ts` and
  `*.repository.adapter.ts`); new data access goes in the adapter.

## Where things are

`src/app/` public routes (follow a link, `.well-known`, health); `src/links/`, `src/projects/`,
`src/well-known/` the managed data; `src/auth/`, `src/users/` sign-in; `src/cleanup/` the nightly
job; `src/rowtconfig.ts` fixed settings; `src/utils/parameterSubstitution.ts` link templates. The
dashboard that manages it is [rowt-ui](https://github.com/Generation-One/rowt-ui). Old guides:
`docs/archive/` (some out of date). The code that makes and reads Local's links is in other repos:
data-paths section 3 names each function.

## Fold refs

Pass these in `context_search` `sources` before reading the code: Fold first, then the clone.

- rowt-server (this repo): `fold-community://fold.generation.one/05ebc5d5-e6a0-4237-8ae5-98473c8d4502`
- rowt-ui (the dashboard): `fold-community://fold.generation.one/4f3b3f71-e936-47a9-8c98-01344a63f0ae`

## Skills for working here

Read the one that matches the task, in [dev-skills/](dev-skills/):

- `rowt-server-run-and-check`: running it locally, what the tests do not cover, how to prove a change.
- `rowt-server-link-contract`: the live link paths and parameters, and what must change together
  (`.well-known` files, link rows, app builds).
- `rowt-server-access-and-data`: adding a route, an entity or a column without opening access or
  losing data.

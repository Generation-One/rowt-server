# AGENTS.md: rowt-server

## Read this first

- This file is for everyone who works on this repo: any agent, any tool, any developer. Keep it true
  for all of them.
- Keep local information out of it: nothing about one person's machine, paths, accounts or team
  setup.
- Do not assume a tool. Some agents reading this will not have the tools others have.

Local's short-link and deep-link server (a modified copy of the open-source Rowt server, NestJS and
PostgreSQL). It serves the links behind merchant QR codes and invitations, and the `.well-known`
files that let the Local apps open them. What it is and who uses it:
[docs/overview.md](docs/overview.md). Structure, configuration, run and deploy:
[docs/technical.md](docs/technical.md). Read both before changing code.

## Commands

```sh
npm ci
npm run build                               # nest build -> dist/
npx tsc --noEmit                            # must pass
npm test                                    # Jest; must pass (71 tests today)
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

- **`main` is what production runs.** Local's deployment tool builds the live server straight from
  `main`. Work on a branch, open a pull request, and only merge what is ready to go live. Deploys
  need the project's say-so.
- **There is no CI.** Run the type check and the tests yourself and say in the pull request what
  you ran. The redirect page, sign-in and clean-up have no tests, so also say how you proved a
  change (a test you added, or a local run with `curl`).
- **Tables follow the entities** (`synchronize` is on in production). Adding a column changes the
  live database at the next start; renaming or removing one can lose data. Say so in the pull
  request.
- **Links already in use must keep working.** The live paths `/m`, `/dev-m`, `/expo-m`, `/nav-r`,
  `/nav-dev-r`, `/nav-expo-r`, the `{{k}}`/`{{e}}`/`{{c}}` parameters and the `.well-known` routes
  are printed on QR codes and built into the apps.
- **Access checks:** a route that touches projects, links or files must check that the caller may
  act on that item (the project's API key, or that the signed-in user owns it). Being signed in,
  or reaching a `@Public()` route, is not enough on its own.
- **No secrets in the repo.** It is public. Never commit a `.env`, password, JWT secret, database
  URL with a password, or API key; configuration lives in the environment of the machine that runs
  it (`~/.local-platform/<service>` where local-platform sets one up), and commits never include
  `ks/`, `dp-keys/` or local config. If you find one committed, say so without repeating it.
- **Outside libraries** (NestJS, TypeORM, Passport, Express): check current docs via Context7
  rather than from memory. Local's own code is the source for Local's own APIs.
- Keep upstream Rowt's structure (ports and adapters per module: `*.repository.port.ts` and
  `*.repository.adapter.ts`); new data access goes in the adapter.

## Where things are

`src/app/` public routes (follow a link, `.well-known`, health); `src/links/`, `src/projects/`,
`src/well-known/` the managed data; `src/auth/`, `src/users/` sign-in; `src/cleanup/` the nightly
job; `src/rowtconfig.ts` fixed settings; `src/utils/parameterSubstitution.ts` link templates. The
dashboard that manages it is [rowt-ui](https://github.com/Generation-One/rowt-ui). Old guides:
`docs/archive/` (some out of date).

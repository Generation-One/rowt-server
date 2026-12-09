# Rowt server (Local)

Local's short-link and deep-link server: the links behind merchant QR codes and invitations, and
the `.well-known` files that let the Local apps open them. A modified copy of the open-source
[Rowt](https://github.com/Rowt-Deeplinks/create-rowt-server) server, NestJS and PostgreSQL.

- **What it is and who uses it:** [docs/overview.md](docs/overview.md)
- **Structure, configuration, run, test and deploy:** [docs/technical.md](docs/technical.md)
- **The twenty files to read first:** [docs/key-files.md](docs/key-files.md)
- **Who may do what, and how Local's apps and hubs make and read links:**
  [docs/data-paths.md](docs/data-paths.md)
- **Working on the code (people and agents):** [AGENTS.md](AGENTS.md) and
  [dev-skills/](dev-skills/)
- **The dashboard that manages it:** [rowt-ui](https://github.com/Generation-One/rowt-ui)

Quick check (Node 26, see `.nvmrc`):

```sh
npm ci
npm run build
npm test
```

Running it needs a PostgreSQL and a few settings: see "Run it on your own computer" in
[docs/technical.md](docs/technical.md).

The previous README and the root guides (API notes, custom short codes, parameterised links,
deployment, mobile deep linking, `.well-known` API, upstream Rowt's README) are kept word for word in
[docs/archive/](docs/archive/); parts of them are out of date.

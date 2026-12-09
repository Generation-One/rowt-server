# Rowt server: overview

**What it is.** Local's short-link and deep-link server. It is a modified copy of the open-source
[Rowt](https://github.com/Rowt-Deeplinks/create-rowt-server) server (NestJS and PostgreSQL), run by
Local on its own host. In Local it answers at `r-api.the-local.one`.

**What it does.** A link like `https://r-api.the-local.one/m?k=<key>&e=<address>` is a Rowt link.
When someone opens it:

- **If the Local app is installed,** the phone opens the app straight away (iOS Universal Links and
  Android App Links). The app reads the link itself. Rowt's part here is to publish the two files
  the phones check first, `/.well-known/apple-app-site-association` and
  `/.well-known/assetlinks.json`, which say which apps may open which paths.
- **If the app is not installed** (or the link is opened on a computer), the browser reaches Rowt.
  Rowt records the visit, fills the link's template with the values from the address
  (`k`, `e`, ...), and sends the person on: to the Play Store or App Store on a phone, or to the
  link's web address on a computer.

**Who uses it.**

| Who | How |
|---|---|
| Customers | Scan a merchant's QR code or tap a shared link; land in the customer app on that merchant, or in the store to install it. Invitation links work the same way |
| The customer app (`local-app`) | Is opened by these links. It handles the paths `/m` (store app), `/dev-m` (test app) and `/expo-m` (development app) |
| Couriers and the courier app (`local-navigator-app`) | A fleet invites a courier with a link on `/nav-r` (`/nav-dev-r`, `/nav-expo-r` for test builds) carrying the fleet's address |
| Merchant Hub (`G1.Merchant.Hub`) | Its `/app-link` page (behind each merchant's QR code) redirects to the Rowt merchant link with that merchant's key and address |
| DSP (`G1.Dsp`) | Builds courier invitation links on the `/nav-r` link |
| Staff | Manage projects, links and the `.well-known` files in the dashboard, [`rowt-ui`](https://github.com/Generation-One/rowt-ui) |

**Who makes links, and who reads them (code, 9 Dec 2026).** Nothing in Local's backend or apps calls
Rowt's API. The hubs and apps only build or read addresses on `r-api.the-local.one`:
Merchant Hub's `/app-link` answers `302` to `https://r-api.the-local.one/m?k=<seller key>&e=<hub
address>`; a DSP's discovery record carries `https://r-api.the-local.one/nav-r?e=<fleet address>`;
the customer app builds `/m` (`/dev-m`, `/expo-m`) links for merchants and invitations and parses
them when opened; the courier app parses `/nav-r` links. The links themselves, and the `.well-known`
files, are made by staff in the dashboard. Step by step, with the function behind each:
[data-paths.md](data-paths.md).

**What breaks if it stops.** Merchant QR codes and shared links stop working for anyone without the
app, and new installs lose the link that brought them. Phones that cache the `.well-known` files
keep opening the app for a while, but new installs and updates cannot verify the domain, so the
links stop opening the app too.

**Where it runs.** One instance, with its own PostgreSQL, deployed by Local's deployment tool
(Radiate, in `G1.Radiate`) on one of Local's servers, behind Traefik. Radiate builds the Docker image
from this repo's `main` branch. There is no other environment: development and test builds of the
apps use the same server, with their own paths.

**State.** Live and in use. Local runs it in single-tenant mode (one admin account). The
multi-tenant and Stripe subscription parts of upstream Rowt are still in the code but unused.

**The whole system.** How Rowt fits with the rest of Local is in the `Generation-One/local-platform`
repository: the [system overview](https://github.com/Generation-One/local-platform/blob/main/docs/system/overview.md), the [trust model](https://github.com/Generation-One/local-platform/blob/main/docs/system/trust.md), the
journey where a customer finds a merchant through its QR code or link
([journey 1](https://github.com/Generation-One/local-platform/blob/main/docs/system/journeys/01-customer-finds-food.md)) and the one on how Local's services are
built and deployed ([journey 9](https://github.com/Generation-One/local-platform/blob/main/docs/system/journeys/09-build-release-deploy.md)).

**Where to go next.** [technical.md](technical.md) for how it is built, configured, run and
deployed; [key-files.md](key-files.md) for the twenty files to read first;
[data-paths.md](data-paths.md) for who may do what and how links are made and read;
[../AGENTS.md](../AGENTS.md) for the rules when changing it; [../dev-skills/](../dev-skills/) for
what we have learned working in it.

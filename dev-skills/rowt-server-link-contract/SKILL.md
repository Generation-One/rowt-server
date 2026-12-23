---
name: rowt-server-link-contract
description:
  "The contract between rowt-server and Local's apps and hubs: the live link paths and parameters,
  what must change together when an app id, signing key or path changes, and how the redirect page
  behaves. Triggers: change a link path, new app bundle id, apple-app-site-association, assetlinks,
  /m /dev-m /expo-m /nav-r, QR code link, app-link, MerchantRelayUrl, deep link not opening app,
  template placeholder, store redirect."
---

# The link contract

Local's QR codes, invitations and courier sign-ups are printed or shared as
`https://r-api.the-local.one/<path>?...`. The server, the hubs and the apps each hold one side of
that address, and nothing checks that the sides still match. [docs/data-paths.md](../../docs/data-paths.md)
section 3 has the functions on each side.

## What is live

- **Paths:** `/m`, `/dev-m`, `/expo-m` (customer app: store, test, development builds) and `/nav-r`,
  `/nav-dev-r`, `/nav-expo-r` (courier app). They are rows in `links` (the short code is the path
  without the slash) and each app declares its own in `app.config.ts` (`linkPathPrefix`).
- **Parameters:** `k` the merchant's public key, `e` the hub's or fleet's address without a scheme,
  `c=invite` for an invitation (`k` alone). `i` is an invite code and `s=1` marks a link shared with
  the app's own share button. The apps add `https://` themselves. The link's `url` is a
  template, `https://the-local.one?k={{k}}&e={{e}}&c={{c}}` on `/m`, filled by `substituteParameters`
  only when the address has every placeholder (see "How the page behaves").
- **Who makes the addresses:** Merchant Hub (`DeepLinkService`, from `AppStoreConfig.MerchantRelayUrl`,
  default `https://r-api.the-local.one/m`), the DSP (`DspLinkOptions.DeepLinkUri`), the customer app
  (`DeepLinkService.generate*`). Nothing in them calls Rowt's API.

## What the Play Store carries to the app

For someone without the app, on an Android phone, the store address of a customer link also has
Google's `referrer` parameter (`src/utils/playReferrer.ts`). The values are read from the link's own
address, not from the link's template, so no `links` row changes. The customer app is to read the
parameter once, at its first start. It is a query string of the values below, percent-encoded as a
whole:

| Name | What it is | Carried when it is |
|---|---|---|
| `k` | the restaurant's public key | 32 to 44 Base58 characters |
| `e` | its server's address | a host, with an optional scheme, port and path |
| `i` | the invite code | 5 letters or digits |
| `s` | the mark on a link shared with the app's own share button | `1` |

A link with only some of them carries what it has. A value in any other form, over 150 characters
or given twice is left out; the person still reaches the store. Nothing is carried for a link with
neither `k` nor `i` (courier links) or with `c` (an invite-ID link, where `k` is a customer's key).
iPhones and computers are as before: Apple passes nothing through its store. A new value needs a
line here, its form in `playReferrer.ts` and the app's reader.

**Worked example.** The link

```
https://r-api.the-local.one/m?k=2Ami773qpJj6jcPSDAELLZqjvwq489WkrBk1FcqqZbhR&e=hub.example.com/merchant
```

sends an Android phone without the app to

```
https://play.google.com/store/apps/details?id=one.generation.local&referrer=k%3D2Ami773qpJj6jcPSDAELLZqjvwq489WkrBk1FcqqZbhR%26e%3Dhub.example.com%252Fmerchant
```

and the app should be handed `k=2Ami773qpJj6jcPSDAELLZqjvwq489WkrBk1FcqqZbhR&e=hub.example.com%2Fmerchant`
(not tried on a phone): read it as a query string. A friend's invite, `.../m?i=Q7K2M`, sends the phone to
`...?id=one.generation.local&referrer=i%3DQ7K2M`.

## What must change together

- **A new bundle id, signing key or link path** needs, in this order: the `.well-known` files edited
  in rowt-ui (`apple-app-site-association` paths and app id; `assetlinks.json` package and
  certificate fingerprint), a `links` row for the new path, then the app build whose `app.config.ts`
  declares it. Phones cache the `.well-known` files and re-check at install or update, not at link
  time: a link that did not open the app yesterday may not today, either way.
- **A new parameter** is read by the apps' parsers (`parseDeepLink`, `parseFleetEndpoint`), which
  drop anything they do not know, and is put in by the code that builds the link. Add it to the
  template too, or the server will not forward it: only `{{name}}` placeholders are filled. A
  placeholder that a producer does not send breaks the fill for that producer, so change the
  template and every producer's link together.
- **An old path stays.** Printed QR codes outlive app versions. Remove a link row only after the last
  app build that uses it is gone.
- **The hubs cache their link** (`DeepLinkService.GetLink` keeps the first one per key until the hub
  restarts), and build `e` from the first request's forwarded headers. A wrong `e` is fixed by
  restarting the hub, not by editing a link.

## How the page behaves (what to expect when you test)

- With the app installed, the phone opens the app and the server is never reached. With no app, or on
  a computer, `AppController.getLink` runs: a phone whose project has a store id goes to the store;
  a computer goes to the target, filled only if the address carries every placeholder.
- **A missing placeholder leaves the whole template unfilled.** The `/m` template has `{{k}}`,
  `{{e}}` and `{{c}}`; the hub's links carry `k` and `e` and the app's invitations `c` and `k`, so
  both reach a computer with the placeholders still in the address (**ran**, the function called
  with that template: "Missing required parameters"). Decide whether that is intended before you
  change either side.
- A template with no matching query values is shown **unfilled** (`{{k}}` in the address). A value
  with a refused character (`< > ' " & \` or a control character) or over 150 characters fails the
  whole substitution, silently, with the same result.
- A project with no `ios_scheme` or `android_scheme` turns a custom-scheme link into text starting
  `null`. Local's links are `https` templates and do not use schemes.
- Short codes: up to 12 characters, letters, digits, `-` and `_` by the DTO (not enforced: the
  validation pipe is off); `api`, `admin`, `www`, `link`, `health`, `static` are refused; the
  database column is 12 characters and rejects more.

## Checklist

- The `.well-known` files, the `links` rows, the apps' `app.config.ts` and their parsers agree on the
  path and the parameter names.
- Old paths still resolve.
- Tried with all three user agents (desktop, iPhone, Android), and on a phone with the build installed
  if the change touches what opens the app.

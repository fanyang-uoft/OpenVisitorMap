# Data and maintenance

## What gets recorded

The widget records a page view on each eligible load, refresh or history restoration. A browser that blocks the script or signals Do Not Track or Global Privacy Control may produce no event. Automated browsers can count. The totals measure views, not unique people.

Cloudflare supplies an approximate IP location and network name. A VPN or a mobile network can move the apparent location. D1 stores times, city and country, network, browser and device families, navigation type, and a referring hostname or recognized source tag when available. A tag can travel with a forwarded link. The application omits the full referring URL, query string and raw user agent from visit records.

The public report includes approximate city totals and trends. A small count may reveal an individual visit. Only authenticated owners can request visit details. Opening an individual location in the dashboard loads tiles from OpenStreetMap, which receives tile coordinates and the dashboard viewer's network request. The map never includes the visitor's IP address in the tile URL.

Full IPs and per-visit coordinates are retained for the latest 10,000 visits. Each new visit beyond that limit clears those fields from the visit leaving the window, including when the incoming visit lacks an IP. This is a count limit. There is no time-based expiry. Other visit fields and totals remain until the owner removes them. Review the practices for your audience before collecting data.

## Deploy to Cloudflare

The [official button](https://developers.cloudflare.com/workers/platform/deploy-buttons/) copies the template into your Git account. Keep the suggested commands. If a project or database name is taken, choose an unused name. Use a new database for each map. The website address is an HTTPS origin such as `https://name.github.io`. Omit any page path, query or fragment.

Cloudflare provisions D1 and binds it to the Worker as `DB`. The first API request initializes the empty database and its migration ledger in one transaction using the three Worker secrets. The button deployment does not run remote SQL against a database selected in the dashboard. When a template has no assigned database ID, Wrangler can provision the binding at deploy time. Check the actual binding in the dashboard before any later schema changes.

Open the deployed URL and sign in to get the embed code. You can copy it again under **Settings**. Keep the password safe. Email recovery is unavailable.

## Keeping an installation working

- **Cloudflare button.** Push updates to the copy in your Git account. Keep the existing Worker name, D1 ID and secrets. The app reuses the existing data. For releases that add migrations, back up the database and apply pending migrations to that installation’s verified binding before deploying the update.
- **Fork.** Only a manual run on the fork's `main` creates a database. The workflow derives the Worker name from the repository ID and checks its marker and database binding before updating. If a first deployment fails after creating D1, check for an unused database before retrying. A missing Worker on a push never starts a new installation. [Sync your fork](https://docs.github.com/en/pull-requests/how-tos/work-with-forks/syncing-a-fork) only after reviewing changes, including workflows and dependencies. Use a dedicated account where possible. Revoking the account token stops future deployments and leaves the running app in place.
- **Credentials.** On the first request the Worker installs the owner from its three runtime secrets. No visitor can claim an uninitialized map from a public form. The website and email are saved during setup. To change the password, replace `ADMIN_PASSWORD` in your fork's Actions secrets and rerun **Deploy map**, or update the [Worker secret](https://developers.cloudflare.com/workers/configuration/secrets/#via-the-dashboard) for a button install. The password change invalidates previous sessions. A session lasts up to 30 days and Logout revokes it.
- **New account.** If Workers has never been used in the account, finish the Cloudflare onboarding for a workers.dev subdomain before running the fork workflow. The [token link](https://developers.cloudflare.com/fundamentals/api/how-to/account-owned-token-template/) preselects permissions. Review the selected account and permissions before creating it.

## Local development

Use Node.js 22.19 or later. Run `npm ci`, `npm run check` and `npm run smoke`. To preview, copy `.dev.vars.example` to `.dev.vars`, enter test values and run `npm run dev`. The preview uses local D1. Keep credentials out of Git.

## Credits

Application code is distributed under the [MIT license](../LICENSE). The build bundles Natural Earth data, fonts, flags and map libraries with their notices at `/credits.txt`. The owner location view includes attribution to OpenStreetMap contributors.

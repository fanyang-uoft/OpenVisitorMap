# Data and maintenance

## What gets recorded

The widget records a page view on each eligible load, refresh or history restoration. A browser that blocks the script or signals Do Not Track or Global Privacy Control may produce no event. Automated browsers can count. The totals measure views, not unique people.

Cloudflare supplies an approximate IP location and network name. A VPN or a mobile network can move the apparent location. D1 stores times, city and country, network, browser and device families, navigation type, and a referring hostname or recognized source tag when available. A tag can travel with a forwarded link. The application omits the full referring URL, query string and raw user agent from visit records.

The owner's Device column shows a recognized bot name or a generic Bot label for other detected bots. The app saves only a fixed label for this classification. It uses self-reported product names and Cloudflare's verified bot flag when available. Labels can be spoofed. Bots that never trigger the widget do not appear.

The public report includes approximate city totals and trends. A small count may reveal an individual visit. Only authenticated owners can request visit details. Opening an individual location in the dashboard loads tiles from OpenStreetMap, which receives tile coordinates and the dashboard viewer's network request. The map never includes the visitor's IP address in the tile URL.

On new installations, full IPs and per-visit coordinates are retained for the latest 10,000 visits. Each new visit beyond that limit clears those fields from the visit leaving the window, including when the incoming visit lacks an IP. This is a count limit. There is no time-based expiry. Other visit fields and totals remain until the owner removes them. Review the practices for your audience before collecting data.

## Updates and access

- Use a token scoped to one account. It can edit other Workers and databases there. Revoking it stops deployments and leaves the deployed map running.
- Only a manual workflow run creates a database. Updates check the fork ID and reuse its database. If a first run fails after creating D1, check for an unused database before retrying.
- The first request saves the configured website and email. To change your password, replace `ADMIN_PASSWORD` in Actions secrets and rerun **Deploy map**. This invalidates existing sessions. Sessions last up to 30 days. Email recovery is unavailable.
- Back up D1 before upgrading. An older installation may have a different IP retention policy. Keep its original binding and check pending migrations before applying them.

## Optional dashboard on your website

To display the dashboard at a path such as `/visitors/`, set the Worker variable `REPORT_PATH` to that path and serve an iframe pointing to `https://YOUR-WORKER/api/portal` there. The all-time widget will link to that path. The Worker permits framing only on the configured website origin. Choose an origin where you trust all the pages. The dashboard handles login inside the frame and never sends visit details to the parent page. Its 30-day session is independent of the standalone dashboard. If the browser blocks embedded sessions, use the standalone login.

When building the Pages example, set `OVM_PORTAL_ORIGIN` to the public HTTPS origin of the Worker to serve the real report at the project root. With no value, the root redirects to the demo. The example under `demo/` always uses sample data.

## Local development

Use Node.js 22.19 or later. Run `npm ci`, `npm run check` and `npm run smoke`. To preview, copy `.dev.vars.example` to `.dev.vars`, enter test values and run `npm run dev`. The preview uses local D1. Keep credentials out of Git.

## Credits

Application code is distributed under the [MIT license](../LICENSE). The build bundles Natural Earth data, fonts, flags and map libraries with their notices at `/credits.txt`. The owner location view includes attribution to OpenStreetMap contributors.

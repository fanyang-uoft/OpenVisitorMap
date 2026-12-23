# OpenVisitorMap

A self-hosted visitor map for a personal website. Visitors see a world map and a traffic chart. Sign in on the same page to see recent visits, referrers, countries and network details. Each installation runs in its owner's Cloudflare account.

[中文安装说明](docs/install.zh-CN.md) · [Data and maintenance](docs/maintenance.md) · [MIT license](LICENSE)

## Deploy from a fork

Use this option to review and sync future changes from this repository. You need a GitHub account and a Cloudflare account with Workers enabled. No local tools are required.

1. [Fork OpenVisitorMap](https://github.com/fanyang-uoft/OpenVisitorMap/fork). In your fork, open **Actions** and enable workflows if prompted.
2. [Create a Cloudflare token](https://dash.cloudflare.com/?to=/:account/api-tokens&permissionGroupKeys=%5B%7B%22key%22%3A%22workers_scripts%22%2C%22type%22%3A%22edit%22%7D%2C%7B%22key%22%3A%22d1%22%2C%22type%22%3A%22edit%22%7D%5D&name=OpenVisitorMap) in the account that will host the map. Review the two permissions, **Workers Scripts** and **D1** with Edit access. Copy the token.
3. In your fork, open **Settings → Secrets and variables → Actions**. Add each value below as a separate **New repository secret**.
4. Select **Actions → Deploy map → Run workflow** on `main`. Open the map link in the completed run summary.

| Repository secret | Value |
| --- | --- |
| `CLOUDFLARE_API_TOKEN` | The token from step 2 |
| `WEBSITE_URL` | Your website origin, e.g. `https://name.github.io` |
| `ADMIN_EMAIL` | Your private contact email |
| `ADMIN_PASSWORD` | A unique dashboard password |

The first run creates a Worker and a dedicated D1 database. Later pushes to your fork's `main` deploy automatically. Review changes before using **Sync fork**. The token can edit other Workers and D1 databases in the selected account. Keep it out of commits and issues.

## Alternative · Deploy to Cloudflare

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/fanyang-uoft/OpenVisitorMap)

For a new copy without a manual fork or API token, click the button, connect your Git account, enter the website URL, email and password, and keep the suggested commands. Cloudflare creates a separate copy. Choose one installation method per map.

## Add the map

Open the deployed URL, select **Login**, then **Copy embed code**. Paste the snippet where the map should appear on your site. Find it again under **Settings**. Keep your password safe. Email recovery is unavailable.

## Data and privacy

Each eligible page load counts separately. Dates follow the viewer's time zone. The public map shows approximate locations. A signed-in owner can see full IP addresses and individual coordinates for the latest **10,000 visits**. Older visits keep their city and other analytics. Review [what is collected](docs/maintenance.md) and tell your visitors before installing the widget.

## Local checks

Use Node.js 22.19 or later. Run `npm ci`, `npm run check` and `npm run smoke`. To preview locally, copy `.dev.vars.example` to `.dev.vars`, enter test values and run `npm run dev`. The preview uses local D1. Keep credentials out of Git.

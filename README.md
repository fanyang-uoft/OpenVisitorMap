# OpenVisitorMap

A self-hosted visitor map for static websites.

[**Live demo**](https://fanyang-uoft.github.io/OpenVisitorMap/demo/) · Click **Login** to explore the admin dashboard with sample data. No password is required.

## Map widget

Click the widget to open the full report.

<p align="center">
  <a href="https://fanyang-uoft.github.io/OpenVisitorMap/demo/">
    <img src="docs/demo-widget.png" width="512" alt="Visitor map widget with 1,639 pageviews. Open the live demo.">
  </a>
</p>

## Public map

[![World map showing visitor locations and a chart of daily visits](docs/demo-public.png)](https://fanyang-uoft.github.io/OpenVisitorMap/demo/)

## Admin dashboard

Admin adds country rankings, referrers and recent visits below the same map and chart.

[![Top countries, referrers and five recent visits in the Admin demo](docs/demo-admin.png)](https://fanyang-uoft.github.io/OpenVisitorMap/demo/?view=admin)

## Deploy your own

1. [Fork this repository](https://github.com/fanyang-uoft/OpenVisitorMap/fork) and enable **Actions** in your fork.
2. Set up `workers.dev` in Cloudflare and [create a token](https://dash.cloudflare.com/?to=/:account/api-tokens&permissionGroupKeys=%5B%7B%22key%22%3A%22workers_scripts%22%2C%22type%22%3A%22edit%22%7D%2C%7B%22key%22%3A%22d1%22%2C%22type%22%3A%22edit%22%7D%5D&name=OpenVisitorMap) with **Workers Scripts** and **D1** edit access for one account.
3. In your fork, open **Settings → Secrets and variables → Actions**. Add `CLOUDFLARE_API_TOKEN`, `WEBSITE_URL` (e.g. `https://name.github.io`), `ADMIN_EMAIL` and `ADMIN_PASSWORD` as repository secrets.
4. Run **Actions → Deploy map → Run workflow** on `main`. Open the map from the run summary, log in and paste the embed code into your site.

The workflow creates a Worker and D1 database in your account. Later pushes to `main` update the map. Review changes before syncing your fork.

New installations retain IP addresses and location estimates for the latest 10,000 views. [Data and maintenance](docs/maintenance.md) · [MIT license](LICENSE)

# OpenVisitorMap

A self-hosted visitor map for your website. Everyone sees the map and traffic trends. Sign in to see individual visits, referrers and country rankings.

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/fanyang-uoft/OpenVisitorMap)

1. Sign in to Cloudflare and connect your Git account. Keep **Create new** and **Automatic** for D1.
2. Enter your **website URL** (e.g. `https://name.github.io`), **admin email** and **password**. Click **Deploy**.
3. Open the map, select **Login**, then **Copy embed code**. Paste it into your website’s HTML.

Cloudflare creates the database in your account. Only the owner can see full IP addresses and individual location estimates for the latest 10,000 visits. [Review data collection](docs/maintenance.md) before embedding.

<details>
<summary>Advanced · Deploy from a GitHub fork</summary>

Use this option if you want to sync upstream changes. Choose one deployment method per map.

1. [Fork OpenVisitorMap](https://github.com/fanyang-uoft/OpenVisitorMap/fork) and enable **Actions** in your fork.
2. [Create a Cloudflare token](https://dash.cloudflare.com/?to=/:account/api-tokens&permissionGroupKeys=%5B%7B%22key%22%3A%22workers_scripts%22%2C%22type%22%3A%22edit%22%7D%2C%7B%22key%22%3A%22d1%22%2C%22type%22%3A%22edit%22%7D%5D&name=OpenVisitorMap) with **Workers Scripts** and **D1** edit permissions for one account. This allows changes to other Workers and databases in that account. Keep the token private.
3. Under **Settings → Secrets and variables → Actions**, add four repository secrets. Use `CLOUDFLARE_API_TOKEN` for the token, `WEBSITE_URL` for the HTTPS origin of your site, `ADMIN_EMAIL` for your email and `ADMIN_PASSWORD` for a unique password.
4. Run **Actions → Deploy map → Run workflow** on `main`. The run summary links to your map. Sign in and select **Copy embed code**.

Later pushes to your fork’s `main` deploy automatically. Review changes before selecting **Sync fork**.

</details>

[中文说明](docs/install.zh-CN.md) · [Maintenance](docs/maintenance.md) · [MIT license](LICENSE)

# 安装 OpenVisitorMap

访客可以查看地图和访问趋势。管理员登录后还可以查看访问明细、来源和国家排名。

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/fanyang-uoft/OpenVisitorMap)

1. 登录 Cloudflare，按提示连接 Git 账号。D1 数据库保留 **Create new**，区域保留 **Automatic**。
2. 填写**网站地址**（例如 `https://name.github.io`，不带路径）、**管理员邮箱**和**密码**，点击 **Deploy**。
3. 打开新地图，点 **Login** 登录，再点 **Copy embed code**，把代码粘贴到主页的 HTML 中。

Cloudflare 会在你的账号内自动创建数据库。最近 10,000 次访问的完整 IP 和单次定位坐标仅管理员可见。嵌入前请阅读[数据说明](maintenance.md)。

<details>
<summary>进阶选项 · 从 GitHub Fork 自动部署</summary>

如果想跟进上游更新，可以改用这个流程。两种方式选一种即可。

1. [Fork 仓库](https://github.com/fanyang-uoft/OpenVisitorMap/fork)，在自己的仓库中启用 **Actions**。
2. [创建 Cloudflare 令牌](https://dash.cloudflare.com/?to=/:account/api-tokens&permissionGroupKeys=%5B%7B%22key%22%3A%22workers_scripts%22%2C%22type%22%3A%22edit%22%7D%2C%7B%22key%22%3A%22d1%22%2C%22type%22%3A%22edit%22%7D%5D&name=OpenVisitorMap)，确认仅授权单个账号的 **Workers Scripts** 和 **D1** 编辑权限。令牌也能修改该账号下的其他 Worker 和数据库，请妥善保管。
3. 在 **Settings → Secrets and variables → Actions** 中逐项添加四个仓库密钥。令牌填入 `CLOUDFLARE_API_TOKEN`，网站地址填入 `WEBSITE_URL`，邮箱填入 `ADMIN_EMAIL`，独立密码填入 `ADMIN_PASSWORD`。
4. 选择 **Actions → Deploy map → Run workflow**，在 `main` 分支运行。完成后从运行摘要打开地图，登录后点 **Copy embed code**，把代码粘贴到主页。

今后向自己仓库的 `main` 推送代码就会自动部署。使用 **Sync fork** 前请先检查改动。

</details>

[English](../README.md) · [维护说明](maintenance.md) · [MIT 许可证](../LICENSE)

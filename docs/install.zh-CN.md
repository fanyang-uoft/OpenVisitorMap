# 安装 OpenVisitorMap

地图和数据库都在你自己的 Cloudflare 账号里。两种安装方式选一种即可，都不用在本地运行命令。

## 从 Fork 自动部署

1. [Fork 仓库](https://github.com/fanyang-uoft/OpenVisitorMap/fork)。打开自己仓库的 **Actions**，按提示启用工作流。
2. 在已启用 Workers 的账号中[创建 Cloudflare 令牌](https://dash.cloudflare.com/?to=/:account/api-tokens&permissionGroupKeys=%5B%7B%22key%22%3A%22workers_scripts%22%2C%22type%22%3A%22edit%22%7D%2C%7B%22key%22%3A%22d1%22%2C%22type%22%3A%22edit%22%7D%5D&name=OpenVisitorMap)。确认只有 **Workers Scripts** 和 **D1** 两项编辑权限，复制令牌。
3. 打开自己仓库的 **Settings → Secrets and variables → Actions**。点击 **New repository secret**，逐项保存下表的四个值。
4. 选择 **Actions → Deploy map → Run workflow**，在 `main` 分支上运行。完成后，在运行摘要里点击 **Open your map**。

| 名称 | 内容 |
| --- | --- |
| `CLOUDFLARE_API_TOKEN` | 上一步创建的令牌 |
| `WEBSITE_URL` | 主页的 HTTPS 域名，例如 `https://name.github.io`，不带路径 |
| `ADMIN_EMAIL` | 管理员邮箱 |
| `ADMIN_PASSWORD` | 独立的管理员密码 |

首次运行会创建 Worker 和专属 D1 数据库。之后自己的 `main` 有新提交时会自动部署。需要跟进上游时，先审查改动，再点 **Sync fork**。令牌也能修改所选账号中的其他 Worker 和 D1 数据库，请保管好，切勿写入代码或 Issue。

## 备选方式 · Cloudflare 一键部署

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/fanyang-uoft/OpenVisitorMap)

如果无需同步上游，可直接点击上面的按钮。登录 Cloudflare，按提示连接 Git 账号，填写网站地址、邮箱和密码，保留默认命令，点击 **Deploy**。Cloudflare 会复制一份仓库，无需事先 Fork 或手动创建令牌。

## 嵌入主页

打开新地图，点 **Login** 登录，再点 **Copy embed code**，把代码粘贴到主页。之后可以在 **Settings** 里再次复制。暂不支持邮件找回密码。

每次符合条件的页面加载单独计数，日期随查看者的浏览器时区变化。公开页面显示近似位置和访问趋势。最近 **10,000** 次访问的完整 IP 和单次定位坐标仅管理员可见。超过上限后，历史访问记录和城市统计仍保留。请先阅读[数据与维护说明](maintenance.md)，并在网站上向访客说明。

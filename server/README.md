# 藏书库服务端

`booklib-server` 是藏书库的 NAS 服务端模块。它将通过 `/api/v1` 为 Windows 客户端和后续的 Android App 提供书目、封面、书评及阅读记录。

Windows 登录 NAS 后使用现有书库界面。所有账号共用书目、封面和 Markdown 书评。已读状态、阅读起止日期、个人评分、时间线和统计按账号保存。新增、维护和删除书目由管理员分开授权。

## 在 Windows 上试用

启动 Docker Desktop 的 Linux 引擎。开发验收通过后会自动运行以下部署命令，手动更新时也可在仓库根目录执行。脚本用当前代码重建本机开发实例（默认端口 `18080`）。如果已有个人实例的数据卷，也会重建个人实例（端口 `18082`）。两个实例各自沿用原有的书库和配置卷，重建后分别核对健康状态和版本。

```powershell
node server/scripts/deploy-local.mjs
Invoke-RestMethod http://127.0.0.1:18080/healthz

$env:BOOKLIB_NAS_DEV_HTTP = '1'
Set-Location desktop
npm.cmd start
```

在浏览器打开 [本机账号首页](http://127.0.0.1:18080/)。第一次启动时完成设置向导，填写管理员的登录账号、昵称和密码，确认书库名称和默认展示。全新开发卷使用 `%LOCALAPPDATA%\booklib\docker\local.env` 的 `BOOKLIB_PASSWORD` 作为首次设置码。已有 v0.3.6 卷使用原管理员密码确认升级。向导保留原管理员身份，将原书库的阅读进度关联到该身份，并保留旧版其他账号的目录以供留档。

初始化完成后，网页首页提供登录。管理员在 `/admin` 创建读者、设置权限、停用或删除账号。读者在共享书库中从空白个人进度开始。密码以加盐摘要保存在配置卷，修改密码或权限会撤销受影响的登录会话。

在 Windows 顶栏打开「更多」，用首行的「连接账号」接入同一个服务地址，也可直接填 `127.0.0.1:18080`。登录后首行显示头像和昵称，账号子页提供资料、同步、切换和退出。头像可在网页或 Windows 更新。Windows 使用系统加密保存各地址和账号的密码，连接期间关闭程序后会尝试恢复连接。

先在 `desktop/` 执行 `npm.cmd run build`，再从仓库根目录运行 `node server/scripts/test-local.mjs`。测试在独立 Compose 项目、临时双数据卷和 Electron 配置上运行，最后移除本次测试资源。旧卷升级和双目录搬迁可在服务端构建后单独运行 `node server/scripts/smoke-upgrade.mjs`。

验证局域网时，在本机部署配置中将 `BOOKLIB_BIND` 改为 Windows 的局域网 IP，再运行部署命令。在同网段设备访问 `http://<Windows 内网 IP>:18080/healthz`。测试端口可通过 `BOOKLIB_HOST_PORT` 修改。局域网开发 HTTP 使用合成数据和临时密码。

从仓库根目录执行 `docker compose --project-name server --env-file "$env:LOCALAPPDATA\booklib\docker\local.env" -f server/compose.yaml down` 可停止本机开发容器，命名卷会保留。

## Windows 文件操作

封面和 Markdown 导入继续使用 Windows 文件选择器。导出、备份下载和迁移写入选定的 Windows 目录。打开 NAS 书评目录会在 Windows 生成可编辑的 Markdown 副本，保存后按版本校验回写。发生冲突时保留本地文件并显示提示。整库导出包含数据库、书评和封面。

## 本地和 NAS 同步

在 NAS 模式打开「更多 → 账号 → 同步」。首次同步以已有的本地书库为来源建立当前账号的独立副本，按相同书目 ID 同步个人阅读记录。

- 「自动同步」逐本比较上次成功同步后的改动。同一本书两端分别改成不同结果时保留两端，请用户选择手动方向。
- 「本地同步到 NAS」与「NAS 同步到本地」先显示当前账号和匹配书目的数量。被替换的个人记录备份到目标端的 `backups/reading/`。断线时可从账号页打开已经建立的本地副本。

全库备份、恢复和导出单独放在管理员的「备份与迁移」菜单。选「导出书库与配置」下载用于搬迁的一对目录。

## NAS 挂载与搬迁

开发 Compose 继续使用 `server_library` 保存书库，并使用 `server_config` 保存配置。NAS 在 Compose 的 `.env` 里设置以下两个宿主机路径，容器会分别挂载到 `/data` 和 `/config`。相对路径以 `./` 开头。容器以 `node` 用户运行，两个路径需可读写。

```dotenv
BOOKLIB_LIBRARY_DIR=./library
BOOKLIB_CONFIG_DIR=./config
```

`library` 保存书目库、个人阅读记录、封面、书评和共享书库的数据结构。已有书库可在首次设置前放入 `library.db`、`covers/` 和 `reviews/`。`config` 保存初始化状态、账号、权限、头像、共享皮肤及自动备份策略。管理员可管理共享视图、分类、字段、书评元数据策略和皮肤包。Windows 界面外观和 AI 接口属于各电脑的客户端配置。搬迁时成对恢复备份中的两个目录。

## 服务配置

| 变量 | 作用 |
| --- | --- |
| `BOOKLIB_SETUP_CODE` | 全新部署时输入浏览器向导的设置码，长度为 12 至 512 个字符。也接受现有部署脚本设置的 `BOOKLIB_PASSWORD`。旧版升级验证卷中存储的管理员密码。 |
| `BOOKLIB_DEMO` | 开发 Compose 默认初始化合成库。设为 `0` 时打开挂载的书库或创建空库。 |
| `BOOKLIB_DATA`、`BOOKLIB_CONFIG`、`BOOKLIB_PORT` | 容器内书库路径、配置路径与监听端口，默认是 `/data`、`/config` 和 `8080`。 |
| `BOOKLIB_NAME`、`BOOKLIB_TZ` | 可选的展示名称与容器时区，Compose 默认时区为 `Asia/Shanghai`。 |
| `BOOKLIB_BIND`、`BOOKLIB_HOST_PORT` | Compose 发布到宿主机的地址和端口，默认只绑定 `127.0.0.1:18080`。 |

部署到 NAS 时，按 NAS 用户权限挂载本地数据目录。反向代理负责 HTTPS 并保留浏览器请求的 `Host`，供网页登录和账号操作核对请求来源。Windows 正式连接使用可信 HTTPS 地址。配置值和测试凭据通过环境传入。

## HTTP 接口

`GET /healthz` 返回 `{"status":"ok"}`。`GET /api/v1` 返回接口协议号 `version` 和服务端发行版本 `serverVersion`，例如 `{"version":1,"serverVersion":"0.3.9"}`。`POST /api/v1/session` 接收 JSON 的 `username` 和 `password`，返回不透明的 `token` 及当前书库信息。下表的请求及 `DELETE /api/v1/session` 均使用 `Authorization: Bearer <token>`。

网页通过 `/web/setup` 完成首次设置，通过 `/web/session` 登录和退出并使用 HttpOnly 会话 Cookie。`/web/accounts` 和 `/web/accounts/:id` 供管理员创建、查看、更新和删除账号。

已登录客户端可通过 `/api/v1/account/profile` 更新资料，通过 `/api/v1/account/password` 改密。`GET /api/v1/reading` 返回当前账号记录及版本摘要，`POST /api/v1/reading` 在目标版本匹配时备份并替换该账号的记录。`/api/v1/skins` 提供皮肤列表和管理员上传入口。

v0.3.10 的 `GET /api/v1/reading` 还返回快照标识 `stamp`。下一次读取带 `?ifStamp=<stamp>` 时，如果同一账号的快照仍有效，服务端只返回 `unchanged`、`stamp` 和 `generation`。封面接口支持 `ETag` 和 `If-None-Match`，条件验证仍要求有效会话。

v0.3.11 的 Windows 客户端直接保存到 NAS。登录和 `GET /api/v1/events` 返回服务实例标识 `instance`、共享书目版本 `catalogGeneration` 和当前账号的个人阅读版本 `generation`。客户端用这些值判断是否刷新。短时断线时可继续查看当前页面，连接恢复后核对已经发送的保存请求。已有本地副本在「设置 → 备份与迁移 → 旧版同步工具」打开或迁移。

| GET 路径 | 用途 |
| --- | --- |
| `/api/v1/library`、`/api/v1/metadata` | 书库名称、只读状态、分类、分面、字段定义和已保存视图。 |
| `/api/v1/books`、`/api/v1/series` | 列表与搜索，支持 `q`、`media`、`category`、`view`、`offset`、`limit`。列表响应带 `total` 和 `rows`，默认 48 条，上限 120。 |
| `/api/v1/books/:id`、`/api/v1/series/:id` | 单册详情及关联书评、系列的卷册及总评。 |
| `/api/v1/reviews`、`/api/v1/reviews/:kind/:id` | 书评列表及 Markdown 正文，列表可传 `q` 搜索标题、作者、系列或正文。 |
| `/api/v1/timeline`、`/api/v1/stats` | 阅读记录与统计。 |
| `/api/v1/assets/:id` | 根据返回的图片资源 ID 取得封面或字段图片。 |

Windows 共用书库界面使用 `POST /api/v1/commands` 执行同一套书库命令。请求包含 `name`、`args`，写入另带操作编号 `key`。书目编辑可带 `bookVersion`，Markdown 编辑使用原有内容版本。操作编号用于重试去重。`GET /api/v1/events` 传回保存状态、分类变化和封面任务进度。

错误响应为 `{"error":"说明"}`。无效会话为 401，资源缺失为 404，版本冲突为 409，超过登录尝试限制为 429。

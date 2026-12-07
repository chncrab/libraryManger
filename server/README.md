# 藏书库服务端

`booklib-server` 是藏书库的 NAS 服务端模块。它将通过 `/api/v1` 为 Windows 客户端和后续的 Android App 提供书目、封面、书评及阅读记录。

Windows 登录 NAS 后使用同一个书库界面，可新增、编辑和删除书目，修改分类、视图和字段，上传封面并保存 Markdown 书评。顶栏提供「刷新」，以及「更多」右侧的账号图标。

## 在 Windows 上试用

启动 Docker Desktop 的 Linux 引擎。开发验收通过后会自动运行以下部署命令。手动更新时也可在仓库根目录执行。脚本先构建镜像，再移除旧容器并启动新容器，沿用现有 `server_library` 数据卷。

```powershell
node server/scripts/deploy-local.mjs
Invoke-RestMethod http://127.0.0.1:18080/healthz

$env:BOOKLIB_NAS_DEV_HTTP = '1'
Set-Location desktop
npm.cmd start
```

在浏览器打开 [本机账号首页](http://127.0.0.1:18080/)，可直接登录或注册。在 Windows 顶栏点「账号 → 连接账号」，输入同一个地址，也可直接输入 `127.0.0.1:18080`。浏览器账号管理和桌面端使用同一个端口，浏览器书库页面留待后续开发。

已有书库归初始管理员。默认账号为 `booklib`，首次本机部署会生成密码，保存在 `%LOCALAPPDATA%\booklib\docker\local.env` 的 `BOOKLIB_PASSWORD` 项。服务启动后在数据卷里保存加盐密码摘要。若用户通过客户端修改密码，后续以数据卷中保存的新密码为准。新注册账号是普通成员，各自从空书库开始。

管理员登录网页后进入「账号管理」，可以把其他账号设为管理员或普通成员、启用或停用登录权限，以及删除账号。初始管理员和当前登录的管理员账号在页面上受保护。权限变更或删除会撤销对应账号的网页和 Windows 会话。删除仅移除账号，书库文件留在原数据卷。重新注册同名账号会分配新的空书库。各容器的数据卷有各自的账号和权限。

账号图标可查看地址、修改密码、切换账号和退出。蓝环表示本地或断线状态，旋转表示正在同步，绿环表示已完成同步。Windows 使用系统加密保存各地址和账号的密码。连接期间关闭客户端后，下次启动会尝试恢复上一次连接。退出账号会停止自动登录，已保存的账号仍可手动选择。

先在 `desktop/` 执行 `npm.cmd run build`，再从仓库根目录运行 `node server/scripts/test-local.mjs`。测试每次新建独立的 Compose 项目、临时数据卷和 Electron 配置，用合成书库验证 Windows 客户端及网页账号管理。测试还会移除并重建一次容器，验证账号、角色、密码、书库和账号删除的持久化，最后移除本次测试资源。

验证局域网时，在本机部署配置中将 `BOOKLIB_BIND` 改为 Windows 的局域网 IP，再运行部署命令。在同网段设备访问 `http://<Windows 内网 IP>:18080/healthz`。测试端口可通过 `BOOKLIB_HOST_PORT` 修改。局域网开发 HTTP 使用合成数据和临时密码。

从仓库根目录执行 `docker compose --project-name server --env-file "$env:LOCALAPPDATA\booklib\docker\local.env" -f server/compose.yaml down` 可停止本机开发容器，命名卷会保留。

## Windows 文件操作

封面和 Markdown 导入继续使用 Windows 文件选择器。导出、备份下载和迁移写入选定的 Windows 目录。打开 NAS 书评目录会在 Windows 生成可编辑的 Markdown 副本，保存后按版本校验回写。发生冲突时保留本地文件并显示提示。整库导出包含数据库、书评和封面。

## 本地和 NAS 同步

在 NAS 模式打开「更多 → 同步」。

- 「自动同步（根据时间戳）」点击后运行一次。两边通过各自的版本时间戳和内容摘要与上次成功同步的版本比较。只有一边变化时同步另一边，双方都变化时保留双方，提示手动选择方向。两份已有书库首次同步，先手动选一次方向。
- 「本地同步到 NAS」与「NAS 同步到本地」先显示来源、目标和版本时间，再由用户确认覆盖。同步内容包括书目、封面、Markdown 书评、阅读记录、分类、自定义字段和视图。设备设置与账号信息留在各自设备。

单向覆盖会在目标书库的 `backups/` 留下 `.booklib-sync` 快照。Windows 可从本地模式的「更多 → 备份与迁移 → 从备份恢复」打开快照。NAS 侧的快照位于数据卷里对应账号的 `backups/` 目录。同步包目前上限为 1 GiB。

## 服务配置

| 变量 | 作用 |
| --- | --- |
| `BOOKLIB_USERNAME`、`BOOKLIB_PASSWORD` | 初始化已有书库的账号，账号默认为 `booklib`，初始密码须为 12 至 512 个字符。此后的账号变更写入数据卷。 |
| `BOOKLIB_REGISTRATION` | 本机与内网试用默认开放注册，设为 `0` 关闭注册。 |
| `BOOKLIB_DEMO` | 开发 Compose 默认初始化合成库。用 `0` 打开已有书库时，数据目录必须包含 `library.db` 与对应的 `reviews/`、`covers/`。 |
| `BOOKLIB_DATA`、`BOOKLIB_PORT` | 容器内数据路径与监听端口，镜像默认是 `/data` 和 `8080`。 |
| `BOOKLIB_NAME`、`BOOKLIB_TZ` | 可选的展示名称与容器时区，Compose 默认时区为 `Asia/Shanghai`。 |
| `BOOKLIB_BIND`、`BOOKLIB_HOST_PORT` | Compose 发布到宿主机的地址和端口，默认只绑定 `127.0.0.1:18080`。 |

部署到 NAS 时，按 NAS 用户权限挂载本地数据目录。反向代理负责 HTTPS 并保留浏览器请求的 `Host`，供网页登录和账号操作核对请求来源。Windows 正式连接使用可信 HTTPS 地址。配置值和测试凭据通过环境传入。

## HTTP 接口

`GET /healthz` 返回 `{"status":"ok"}`。`GET /api/v1` 返回 `{"version":1}`。`POST /api/v1/session` 接收 JSON 的 `username` 和 `password`，返回不透明的 `token` 及当前书库信息。下表的请求及 `DELETE /api/v1/session` 均使用 `Authorization: Bearer <token>`。

网页首页提供登录与注册，`/admin` 是账号管理入口。`POST /register` 创建账号。网页通过 `/web/session` 登录和退出，使用 HttpOnly 会话 Cookie。`/web/accounts` 和 `/web/accounts/:id` 供管理员查看、更新和删除账号。

已登录客户端可调用 `POST /api/v1/account/password`，传 `current` 和 `next` 更新密码。改密后当前设备会话继续使用，其他设备和网页会话失效。`POST /api/v1/sync/*` 提供本地与 NAS 的分块快照传输，各账号只可访问自己的书库和会话内创建的传输任务。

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

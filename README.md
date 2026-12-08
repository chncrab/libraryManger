# 藏书库

## 简要介绍

藏书库是一款面向个人收藏的 Windows 桌面应用，用于管理小说、漫画及其系列，整理书评与阅读记录。应用采用 Electron、React、TypeScript 和 SQLite。书目数据库、封面图片和 Markdown 书评统一保存在本地书库目录中。

## 功能

- **书目与系列管理。** 记录作者、原作名、系列卷次、出版信息及实体书与电子书的收藏状态。支持分类、自定义字段和表格编辑。
- **自定义书架与检索。** 同一书库可按单册或系列组织书架与表格。支持全文检索、多条件筛选、多字段排序，以及将常用筛选条件保存为视图。
- **Markdown 书评管理。** 支持单册书评和系列总评，可按书名与正文检索。书评正文以本地 Markdown 文件为准，应用会同步识别外部编辑。
- **阅读记录与统计。** 记录阅读起止日期和评分，通过横向或纵向时间线、月历和年历回顾阅读历史，查看按日期汇总的阅读统计。
- **封面维护与书库备份。** 支持封面搜索、批量补全和手动替换，可备份书目数据库及书评文件，也可复制完整书库用于迁移。
- **NAS 共享书库。** Docker 服务端提供共享书目、封面和书评，各账号分别保存自己的阅读记录。管理员通过浏览器设置书库和管理账号。

## 部署

### Windows 客户端

在 Windows x64 上运行安装包，或解压 ZIP 发行包后启动 `藏书库.exe`。首次启动时可新建书库或打开已有书库目录。

从源码部署时，在 Windows x64 环境准备 Node.js 22.12 或更高版本及 npm，然后在仓库根目录执行以下命令。

```powershell
cd desktop
npm.cmd install
npm.cmd start
```

如需按 Electron 的运行环境重建 `better-sqlite3`，请在 `desktop` 目录中执行 `node node_modules/@electron/rebuild/lib/cli.js --force --which-module better-sqlite3`。

在 `desktop` 目录执行 `npm.cmd run dist` 可生成 Windows x64 安装包和 ZIP 发行包，输出位于 `desktop/release/`。

### Docker Compose 部署 NAS 服务端

NAS 或测试电脑需要 Docker 的 Linux 容器引擎和 Docker Compose。先下载与设备 CPU 匹配的服务端镜像。Intel 和 AMD 64 位设备选 `amd64`，ARM 64 位设备选 `arm64`。Release 同时提供包含 `compose.yaml` 和 `.env.example` 的部署模板。 [v0.3.7 下载页](https://github.com/chncrab/libraryManger/releases/tag/v0.3.7)

#### 1. 导入镜像和准备目录

在部署目录中执行。ARM64 将文件名末尾的 `amd64` 改为 `arm64`。

```sh
docker load -i booklib-server-0.3.7-linux-amd64.tar.gz
mkdir -p library config
```

| 宿主机目录 | 容器路径 | 保存内容 |
| --- | --- | --- |
| `./library` | `/data` | 数据库、个人阅读记录、封面和 Markdown 书评 |
| `./config` | `/config` | 初始设置、账号、权限、头像、皮肤和外观偏好 |

两个目录都需要允许容器内的 `node` 用户（UID/GID 1000）读写。可用 NAS 的权限管理功能授权。已有书库可在首次启动前将 `library.db`、`covers/` 和 `reviews/` 放到书库目录。

#### 2. 配置 Compose

解压 Release 的模板并将 `.env.example` 复制为 `.env`，或在部署目录中创建下面两个文件。

`compose.yaml`

```yaml
services:
  booklib:
    image: ${BOOKLIB_IMAGE:-booklib-server:0.3.7-amd64}
    pull_policy: never
    environment:
      BOOKLIB_DEMO: "${BOOKLIB_DEMO:-0}"
      BOOKLIB_SETUP_CODE: "${BOOKLIB_SETUP_CODE:-}"
      BOOKLIB_NAME: "${BOOKLIB_NAME:-}"
      TZ: "${BOOKLIB_TZ:-Asia/Shanghai}"
    ports:
      - "${BOOKLIB_BIND:-127.0.0.1}:${BOOKLIB_HOST_PORT:-18080}:8080"
    volumes:
      - "${BOOKLIB_LIBRARY_DIR:-./library}:/data"
      - "${BOOKLIB_CONFIG_DIR:-./config}:/config"
    healthcheck:
      test: ["CMD", "node", "-e", "fetch('http://127.0.0.1:8080/healthz').then(r=>{if(!r.ok)process.exitCode=1}).catch(()=>{process.exitCode=1})"]
      interval: 5s
      timeout: 3s
      retries: 5
    restart: unless-stopped
```

`.env`

```dotenv
BOOKLIB_IMAGE=booklib-server:0.3.7-amd64
BOOKLIB_BIND=127.0.0.1
BOOKLIB_HOST_PORT=18080
BOOKLIB_LIBRARY_DIR=./library
BOOKLIB_CONFIG_DIR=./config
BOOKLIB_SETUP_CODE=
BOOKLIB_DEMO=0
BOOKLIB_TZ=Asia/Shanghai
```

- ARM64 将 `BOOKLIB_IMAGE` 改为 `booklib-server:0.3.7-arm64`。两个目录也可填写 NAS 上的绝对路径。
- 全新部署需将自己生成的随机设置码填入 `BOOKLIB_SETUP_CODE`，长度至少 12 个字符。首次设置向导会要求输入该码，并让你创建管理员密码。
- 默认只能从 Docker 宿主机访问，地址为 `http://127.0.0.1:18080/`。如果要从局域网电脑打开网页，将 `BOOKLIB_BIND` 改成 NAS 的局域网 IP，例如 `192.168.1.20`，并访问 `http://192.168.1.20:18080/`。

#### 3. 启动并完成首次设置

```sh
docker compose up -d --wait
docker compose ps
```

容器显示 `healthy` 后，打开浏览器完成管理员账号、昵称、密码和书库展示设置。之后可在网页后台添加读者和分配权限。Windows 客户端通过「更多 → 连接账号」填写同一个服务地址。正式客户端使用可信的 HTTPS，可由 NAS 反向代理提供，并保留原始 `Host`。局域网 HTTP 可用于浏览器测试。Windows 源码开发环境也可用 `BOOKLIB_NAS_DEV_HTTP=1` 测试内网 HTTP 连接。

从 v0.3.6 升级时，先备份数据，继续挂载原书库并新增配置目录，再用原管理员密码完成升级向导。更新镜像时，导入新镜像、修改 `BOOKLIB_IMAGE`，再运行 `docker compose up -d --wait`。迁移 NAS 时成对备份和恢复两个目录。 [服务端开发与部署细节](server/README.md)

## 许可证

本项目采用 GNU General Public License v3.0（GPL-3.0-only）。许可证全文见 [LICENSE](LICENSE)。

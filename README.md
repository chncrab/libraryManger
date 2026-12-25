# 藏书库（Booklib）

一款面向个人与家庭收藏的 **Windows 桌面藏书管理软件**（可选配 **Docker NAS 多账号服务端**），用于整理小说、漫画及其系列、藏本版本、阅读记录、摘录笔记与 Markdown 书评。

数据完全以开放格式保存在你的目录中（SQLite 数据库、本地封面图与纯文本 Markdown），不绑定云端，整目录复制即可完成备份与迁移。

> 最新版本与下载地址：[GitHub Releases](https://github.com/chncrab/libraryManger/releases/latest) · [更新日志](CHANGELOG.md) · [服务端开发细节](server/README.md)

---

## 核心功能

- **书目、系列与多藏本管理**：完整记录小说/漫画、作者与作者原名、系列卷次、初版信息及多藏本版本（分册 ISBN、豆瓣 Subject、独立封面）；支持实体、电子书、私印、预定中、购物车、发货等拥有状态，以及自定义字段、表格批量粘贴编辑与自定义筛选视图。
- **个人首页、阅读记录与统计**：可自定义排序与显隐的阅读首页（手边在读、本月阅读、最近想读、最近入藏、那年今日）；支持重读的横/纵向时间线、月历/年历与年度回顾；按年/月/自定义及多维度筛选的阅读统计与明细抽屉。
- **笔记与 Markdown 书评工作台**：统一管理单册/系列书评与个人摘录笔记。书评以本地 `.md` 文件为准并双向同步外部编辑；私人笔记按账号隔离，支持与书评双向跳转及 Markdown 导出。
- **作者独立页与作品归档**：自动汇总作者全部作品、四段分类作品表（小说/漫画 × 系列/非系列）、评分分布与关注列表。
- **AI 书目补全与封面维护**：接入 OpenAI 兼容接口并结合维基百科与豆瓣 ISBN 检索，提供「单本书 / 整个系列」统一 AI 录入工作台；封面支持按豆瓣 Subject/ISBN 直查与批量补全。
- **个性化外观与跨页设置**：分组式设置中心支持跨页搜索定位；内置多套浅色/深色主题、四档评分配色（烂作 / 良作 / 佳作 / 神作）、占位封面装帧与封面取色氛围，并支持 `.zip` 外置皮肤包扩展。
- **NAS 共享与账号隔离**：接入 Docker 服务端后，多账号共用书目、封面与书评，同时独立保存各自的阅读进度、评分与私人笔记，并支持本机离线浏览缓存。

---

## 快速使用（零编译）

### 方式一：本地单机使用（Windows x64）

1. 前往 [GitHub Releases](https://github.com/chncrab/libraryManger/releases/latest) 下载对应文件：
   - **安装版**：`booklib-<版本>-windows-x64-setup.exe`（标准安装，支持应用内更新）
   - **绿色便携版**：`booklib-<版本>-windows-x64.zip`（解压后直接运行 `藏书库.exe`）
2. 首次启动选择「新建书库」或指向已有书库文件夹即可开始使用。
3. 如需使用 AI 补全，在「设置 → AI 书目补全」填写模型接口地址与模型名即可；在「设置 → 快捷键与关于」可检查更新。

### 方式二：部署 NAS 服务端（Docker Compose）

适合在 NAS、家庭服务器或 Linux 主机上运行共享书库。镜像原生支持 **`linux/amd64`** 与 **`linux/arm64`** 双架构。

#### 1. 准备目录与镜像

在部署目录创建数据与配置目录（如迁移已有本地书库，启动前先将原 `library.db`、`covers/`、`reviews/` 放入 `library/`）：

```sh
mkdir -p library config
```

| 宿主机目录 | 容器路径 | 保存内容 |
| --- | --- | --- |
| `./library` | `/data` | 书目数据库、各账号阅读记录与笔记、封面、Markdown 书评与自动快照 |
| `./config` | `/config` | 初始配置、账号与权限、头像、共享皮肤包 |

- **在线拉取（推荐）**：直接从 Docker Hub 拉取多架构镜像 `chncrab/booklibrary-server:latest`（或指定版本号如 `:0.4.0`、开发版 `:dev`）。
- **离线导入**：在 Release 下载与设备架构匹配的 `booklib-server-<版本>-linux-amd64.tar.gz`（ARM64 选 `arm64`），执行：
  ```sh
  docker load -i booklib-server-<版本>-linux-amd64.tar.gz
  ```

#### 2. 配置 `compose.yaml` 与 `.env`

可直接解压 Release 中的 `booklib-server-<版本>-compose.zip` 并将 `.env.example` 复制为 `.env`，或手动创建以下两个文件：

`compose.yaml`

```yaml
services:
  booklib:
    image: ${BOOKLIB_IMAGE:-chncrab/booklibrary-server:latest}
    user: "${PUID:-1000}:${PGID:-1000}"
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
BOOKLIB_IMAGE=chncrab/booklibrary-server:latest
PUID=1000
PGID=1000
BOOKLIB_BIND=127.0.0.1
BOOKLIB_HOST_PORT=18080
BOOKLIB_LIBRARY_DIR=./library
BOOKLIB_CONFIG_DIR=./config
BOOKLIB_SETUP_CODE=请替换为至少12位随机设置码
BOOKLIB_DEMO=0
BOOKLIB_TZ=Asia/Shanghai
```

> **配置要点**：
> - `PUID` / `PGID` 设为对 `library`、`config` 目录有读写权限的宿主机用户 ID。
> - 全新部署必须填写至少 12 个字符的随机 `BOOKLIB_SETUP_CODE`，用于首次打开网页向导时验证身份。
> - 默认仅绑定 `127.0.0.1`（适合配合本机反代）；若需局域网直连，将 `BOOKLIB_BIND` 改为 NAS 内网 IP（如 `192.168.1.20`）。

#### 3. 启动、初始化与客户端连接

```sh
docker compose up -d --wait
docker compose ps
```

1. 容器显示 `healthy` 后，浏览器访问 `http://<绑定地址>:18080/`，按向导输入 `BOOKLIB_SETUP_CODE` 并创建管理员账号。
2. 初始化完成后，可在网页后台创建其他读者账号并分别授予阅读、新增、维护或管理权限。
3. 在 Windows 客户端点击顶栏右上角同步/账号入口连接服务端：
   - 正式版客户端要求通过可信 **HTTPS** 地址连接（建议由 NAS 反向代理提供，并保留原始 `Host` 头）。
   - 升级服务端时，更新 `.env` 中的 `BOOKLIB_IMAGE` 后执行 `docker compose pull && docker compose up -d --wait` 即可（迁移设备时请成对备份 `library` 与 `config`）。

---

## 从源码部署与本地开发

### 环境要求

- **客户端**：Windows x64 + Node.js `>= 22.12` + npm
- **服务端（可选）**：Docker Desktop（Linux 容器引擎）或 Linux Docker + Compose

### 本地运行与打包客户端

```powershell
cd desktop
npm.cmd install
npm.cmd start      # 编译并启动桌面端
# npm.cmd run dev  # 前端热重载开发模式
```

- 如需按当前 Electron ABI 重建原生 `better-sqlite3`：
  ```powershell
  node node_modules/@electron/rebuild/lib/cli.js --force --which-module better-sqlite3
  ```
- 打包 Windows 安装包与便携绿色版（输出至 `desktop/release/`）：
  ```powershell
  npm.cmd run dist
  ```

### 本机启动 Docker 服务端联调

在仓库根目录执行：

```powershell
# 重建并启动本机服务端容器（默认端口 18080）
node server/scripts/deploy-local.mjs
Invoke-RestMethod http://127.0.0.1:18080/healthz

# 允许桌面端在开发模式下连接本地/内网 HTTP 服务端
$env:BOOKLIB_NAS_DEV_HTTP = '1'
Set-Location desktop
npm.cmd start
```

更多服务端环境变量、HTTP 接口说明与端到端测试方式请查阅 [server/README.md](server/README.md)。

---

## 数据结构与目录说明

本地书库与服务端 `/data` 使用完全一致的目录结构，支持直接互迁：

```text
我的书库/
├── library.db    # 书目、系列、作者、藏本、分类、自定义字段、阅读历史与笔记索引（SQLite）
├── covers/       # 书目与藏本封面、作者头像及图片字段附件
├── reviews/      # 单册与系列 Markdown 书评（与外部编辑器双向同步）
└── backups/      # 启动自动备份与手动备份快照（含库与书评完整留底）
```

---

## 技术栈与许可证

- **技术栈**：Electron · React · TypeScript · Vite · SQLite（`better-sqlite3`）· Node.js · Docker
- **开源许可**：本项目采用 **GNU General Public License v3.0（GPL-3.0-only）**，详见 [LICENSE](LICENSE)。

# 藏书库 桌面版

Electron + React + TypeScript + Vite + SQLite（better-sqlite3）的正式实现。项目概览与功能清单见上一级 [README.md](../README.md)。

## 跑起来

```bash
npm install
npm run dev             # 起 Vite 再起 Electron，改界面热更新
```

首次启动是选择书库的页面。要导入数据，改 `scripts/import-demo-data.mjs` 的源路径后 `npm run import:demo`。

### ISBN 与库存藏本

在书目详情的「出版与系列」编辑「初版出版社」和「初版 ISBN」（支持行内直接编辑与跨书目重号提示），在「库存」模块管理单本或多藏本版本的出版日期、出版社、单册或多册分册 ISBN（支持自定义分册名称与同号折叠）、套装和书架位置。关闭侧栏或切换书目时保存已确认的改动。客户端按需查询 Open Library 和适用的日本国立国会图书馆目录，也可从客户端启动环境读取 `BOOKLIB_GOOGLE_BOOKS_API_KEY` 来启用 Google Books。

### AI 书目补全

在「设置 → AI 书目补全」填写兼容接口的 Base URL 和模型名称，按需填写 API Key，测试连接后保存。支持本机回环 HTTP，例如 `http://127.0.0.1:25754/v1`，也可以从启动进程成对读取 `OPENAI_BASE_URL` 和 `OPENAI_API_KEY`。表格和书柜都从「新增书目」打开抽屉，输入书名后点「AI 补全」，核对来源和草稿再保存。表格的「新增行」直接在表中插入一行。

维基百科检索默认开启，豆瓣查询可手动开启。自定义检索工具接收 `POST` JSON `{"query":"书名和作者"}`，返回 `{"results":[{"title":"条目标题","url":"https://example.org/book","text":"书目证据"}]}`。用户在 Windows 客户端设置这些工具，本地和 NAS 书库使用相同操作。

从「更多 → 批量补全系列」选择已有系列，使用 AI 查询有来源的缺卷，或手动补录。勾选并确认后才批量添加，已入库的卷会跳过。AI 的豆瓣请求串行，默认间隔 60 秒。可以在「设置 → AI 书目补全」调整请求间隔，每次系列补全最多按系列查一次，遇到限制后至少暂停 15 分钟。

「更多 → 版本与更新」与「设置 → 快捷键与关于」显示当前客户端的发行通道与包类型、GitHub 最新稳定版和开发版，以及服务端的当前版本和最新正式版。安装版校验 EXE 后打开安装向导。便携版校验 ZIP 后退出，由独立更新程序替换文件并重启。启动失败会保留或恢复旧版。服务端继续通过 Docker Compose 更新。

如果电脑在替换过程中关机，原程序目录暂时无法打开，可以在同级的 `.booklib-update-*` 目录中运行「恢复旧版.cmd」。

客户端通道由发行包内的 `package.json` 版本确定。稳定版使用 `X.Y.Z`，发布到正式 Release。开发版使用 `X.Y.Z-dev.N`，发布到 Pre-release。标签使用对应版本加 `v` 前缀。用 `npm run dist` 分别生成带包类型标记的 `booklib-<版本>-windows-x64-setup.exe` 和 `booklib-<版本>-windows-x64.zip`。旧便携版需先手动解压一份带标记的新版到独立程序目录。书库、皮肤和配置应位于程序目录之外。服务端最新正式版按同版号的 `booklib-server-<版本>-linux-amd64.tar.gz` 或 `arm64` 镜像附件识别。

### 发布版本清单

客户端从同一仓库的 GitHub Pages 读取 `updates.json`，在本机保存上次成功检查的时间和清单。页面不可访问时使用缓存，首次检查失败时使用客户端内附的 v0.3.11 发行记录。每个客户端通道可同时提供 `installer` 和 `portable` 产物。两种包都从固定的 GitHub Release 下载并校验文件大小和 SHA-256。

仅在获准打包上传且 Release 附件核验完成后发布清单。首次将 GitHub Pages 设置为发布 `gh-pages` 分支的根目录，清单放在该分支的 `updates.json`，可加 `.nojekyll`。以线上清单为合并基准，首次使用 `desktop/shared/releasedVersions.json`。从仓库根目录运行下列命令，替换标签和输入文件路径，输出到新的 `updates.json` 文件。

```powershell
gh api repos/chncrab/libraryManger/releases/tags/v0.3.12 | Set-Content -Encoding utf8 release.json
node desktop/scripts/prepare-update-manifest.mjs release.json previous-updates.json updates.json
```

生成清单前先构建桌面端。脚本只生成本地文件，开发版只更新开发通道。审核后把清单发布到 Pages，并核对 `https://chncrab.github.io/libraryManger/updates.json` 返回的内容。

生产形态：

```bash
npm run build
npx electron .
```

## 书库在哪

书库是一个独立文件夹，默认由启动时选择决定，路径记在 `%APPDATA%/booklib/config.json`。开发时可用环境变量直接指过去。

同一文件中的 `viewPreferences` 保存界面主题、按钮与标签样式、减少动画、删除确认、NAS 最近连接地址，以及列宽、列顺序、书架大小和各页面缩放。连接 NAS 时这些偏好也保存于当前电脑。本地书库和各 NAS 账号的上次使用视图分别记录。`bookAi` 保存 AI 接口、提示词和豆瓣间隔，API Key 使用 Windows 加密。旧浏览器偏好和旧 `book-ai.json` 可自动迁移。共享视图、账号权限、公共分类和字段、共享皮肤管理以及 NAS 备份设置由管理员调整。

NAS 浏览缓存在 `%APPDATA%/booklib/nas-browse-cache-v1`，本机缓存数据总上限 512 MB。启动时可先查看当前已保存登录的账号缓存，后台会重连核对。离线浏览保持只读。「设置 → 存储」可查看大小并清理当前账号缓存。

```bash
BOOKLIB_ROOT=/path/to/我的书库 npm run dev
```

启动顺序为 `BOOKLIB_ROOT`、配置文件、空目录出选择页。主进程的 `db` 与 `lib` 都可能是空值，没打开书库时只渲染选择页，handler 统一走 `requireDb()`。

## 目录

```
electron/
  main.ts               主进程：窗口、cover:// 协议、IPC 注册、书评目录监听
  preload.ts            contextBridge 暴露 window.api
  db/index.ts           连接、WAL、迁移执行
  db/schema.ts          v1 建表 SQL（改结构新增一段，不改旧的）
  services/libraryService  书库路径、结构补齐、整库复制、配置读写
  services/bookService     书目查询、分面
  services/editService     增删改、副本、回收站
  services/categoryService 两级分类树、调序
  services/seriesService   系列聚合、册序、系列作者
  services/reviewService   书评清单、命名、改绑
  services/reviewIo.ts     书评 Markdown 读写、映射、双向同步
  services/coverService    封面命名、替换、移除、改名
  services/backupService   库备份
  services/settingsService 设置项
shared/types.ts         主进程与界面共用的类型
src/                    React 界面
scripts/                导入、自测、冒烟、截图
```

服务层只吃数据库实例，不碰 Electron API。IPC 只在 `main.ts` 一层薄壳。

## 环境坑

GPU 进程崩溃（远程桌面或老显卡）导致窗口黑屏退出时，加 `--soft` 走软件渲染。

```bash
npm run dev -- --soft
```

跑服务层断言时，宿主注入的 `ELECTRON_RUN_AS_NODE=1` 会让 Electron 退化成纯 Node，`app` 为 undefined，要显式去掉。命令行里另有一层 `NODE_OPTIONS` 文件垫片，批量删文件会把进程挂住、`fs.cpSync` 直接让进程退出，同样要去掉。

```bash
env -u NODE_OPTIONS -u ELECTRON_RUN_AS_NODE ELECTRON_RUN_AS_NODE=1 \
  node_modules/electron/dist/electron.exe scripts/test-extra.mjs
```

纯 Node 跑不了这些断言，`better-sqlite3` 的 ABI 与 Electron 主进程对不上。

## 验证

```bash
npm run build:electron

ELECTRON_RUN_AS_NODE=1 node_modules/electron/dist/electron.exe scripts/test-edit.mjs    # 43 条
ELECTRON_RUN_AS_NODE=1 node_modules/electron/dist/electron.exe scripts/test-extra.mjs   # 74 条

# 交互冒烟，需应用已带 --remote-debugging-port=9334
BOOKLIB_ROOT=... node_modules/electron/dist/electron.exe . --remote-debugging-port=9334 --disable-gpu --in-process-gpu
CDP_PORT=9334 node scripts/smoke.mjs                                                    # 46 条
```

两组服务层断言以 `我的书库` 为样本，缺样本时自动跳过。冒烟要跑在副本书库上，别指真库。

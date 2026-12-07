# 藏书库服务端

`booklib-server` 是藏书库的 NAS 服务端模块。它将通过 `/api/v1` 为 Windows 客户端和后续的 Android App 提供书目、封面、书评及阅读记录。

目前已建立模块目录。首期会通过 Docker Compose 在 Windows 本机和局域网验收，随后部署到 NAS。域名、HTTPS 和反向代理配置为后续公网接入预留。

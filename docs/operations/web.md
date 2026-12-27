---
sidebarSort: 10
---

# Web 使用与部署

Rust 服务执行 JT/T 808 编解码、TCP/UDP 和场景。浏览器访问同源 HTTP/SSE；每个账号只管理自己的项目，所有账号功能相同，无角色或共享权限。目标 127.0.0.1 指服务器本身。

## 本机启动

```sh
mise install
pnpm install --frozen-lockfile
pnpm build
cargo build -p jt808-web --locked
# 开发环境允许自行注册
target/debug/jt808-simulator-web --bind 127.0.0.1 --port 3000 \
  --static-dir apps/web/dist --data-dir .local/web --registration-open \
  --public-origin http://127.0.0.1:3000
```

打开 http://127.0.0.1:3000 注册并登录。Web 默认关闭注册；已有账号正常登录，创建账号和忘记密码时使用本机维护命令，见 [accounts.md](accounts.md)。新部署不再需要共享密码；`--password-file` / `JT808_WEB_PASSWORD` 仅供旧工作区认领时验证原部署凭据。它不是任何用户的登录密码。

局域网部署使用 `--bind 0.0.0.0`，并将 `--public-origin` 设为实际访问地址，例如 `http://<server-address>:3000`（将占位符替换为服务器地址）。主机、协议和端口必须完全一致。LAN HTTP 下请求 ID 使用 crypto.getRandomValues，不依赖 HTTPS 才可用的 randomUUID。开发 Vite 1421 的 origin 需与 Rust 配置一致，API 代理到 3000。

## 项目与运行

Web/Desktop 共用真实项目树：概览、终端配置、场景资源、终端监控、运行历史和报文工作台。每个项目独立保存混合三版、TCP/UDP 分组和字符串号段；场景资源按原文保存精确数字。配置草稿与已保存修订、运行快照分开，运行中保存新修订不改变当前连接。

左侧可新建、复制、导入或多选项目。单独或成组预检/启动只使用已保存修订；任一接受前检查失败时整组不建立端点。接受成功后直接打开当前项目终端监控：左表分页列出终端，点击终端查看实时收发与 Hex/解析，历史报文按终端/时间分页。暂停只冻结显示，不停止模拟。不同项目可独立停止，累计指标不因历史清理而减少。

退出登录、关闭浏览器和会话过期均不停止项目。宿主重启后旧运行记为中断；仅当显式开启自动运行、持久意图仍为 running 且存在合法安全恢复入口时，创建关联的新运行段。默认关闭。持续运行不自动重放已结束的一次性步骤。详见 [projects.md](../workbench/projects.md)、[observations.md](../workbench/observations.md)。

导入导出使用项目交换格式，或导入旧 profile/scenario/report。导出项目不含 owner、会话、自动启动意图和秘密；导入成为当前账号的停止项目。旧 profile 导出附场景文件及兼容提示，持续模式明确要求 CLI `--continuous`。浏览器只能读取用户选择的文件，不能读取服务器任意路径。

## 认证、容量与存储

会话默认 8 小时，令牌摘要持久化，可跨正常服务重启（未过期且未撤销）。登录时勾选“保持登录（30 天）”会改用 30 天绝对有效期，并设置相同期限的持久 Cookie；未勾选时使用浏览器会话 Cookie。Cookie 为 HttpOnly/SameSite=Strict，HTTPS 添加 `--secure-cookie`。退出撤销当前会话并清除 Cookie，改密撤销本人全部旧会话，其他用户和运行不受影响。所有受保护资源、报告、下载和 SSE 验证会话；变更检查精确 Origin。详情见 [账号与会话](accounts.md)。

官方 Web 和默认构建的单个宿主最多同时运行 **100 台终端**，所有账号、活动项目及 TCP/UDP 分组共同使用额度。`--max-terminals` 只允许 1 至 100，例如 `--max-terminals 20`。升级前请检查启动参数，超出范围会导致服务拒绝启动。超额项目仍可保存和导出，预检、启动和自动恢复都会检查剩余额度。

默认最多 8 个活动项目、10 MiB 上传、每运行近期窗口 2000 事件。Web 可分别通过 `--max-active-tasks`、`--max-upload-bytes`、`--event-retention` 调整。所有用户统一预留目标/实际号码和容量，冲突不披露他人项目。树摘要有界；监控只加载当前运行/终端页，完整报文按点击加载。私有事件序号与重放按用户分离。

瞬时接入测试可在项目中将 `profile.rampUp` 设为 `0s`，让全部终端立即具备连接资格；设置正数时长则按计划渐进接入。实际建立连接的时机仍受运行时和操作系统调度影响。终端数量和接入节奏是独立配置，详见 [批量终端与统计](../workbench/load-testing.md)。

数据目录保存 workspace.sqlite3、WAL、滚动片段、异常证据与报告等，单宿主独占。SQLite 在独立线程提交控制事务，协议路径不等待写盘；报文和异常按有限预算清理。升级前自动生成一致备份，在线备份、恢复和回退见 [backup.md](backup.md)、[migration.md](migration.md)。恢复到新目录默认关闭自动运行并撤销会话，不覆盖原目录。

## Linux、容器与 HTTPS

在目标机构建前端与 `cargo build -p jt808-web --release --locked`。将可执行文件置于 /opt/jt808/jt808-simulator-web，前端置于 /opt/jt808/web。默认构建不依赖 Tauri 或 Java。

```sh
pnpm build
docker build -f deploy/Dockerfile -t jt808-simulator-web:local .
docker run --rm --name jt808-simulator-web -p 127.0.0.1:3000:3000 \
  -v jt808-data:/data jt808-simulator-web:local \
  --bind 0.0.0.0 --port 3000 --static-dir /opt/jt808/web --data-dir /data \
  --public-origin https://simulator.example.com --secure-cookie
```

当前提供 Dockerfile 自行构建，暂不发布预构建镜像。[Compose 示例](../../deploy/compose.yaml) 默认使用上一步构建的 `jt808-simulator-web:local`，只向本机映射 3000 端口。可用 JT808_IMAGE 指定本地镜像，JT808_PUBLIC_ORIGIN 指定浏览器地址。启用 HTTPS 时同步在 command 中添加 `--secure-cookie`。[Caddy 示例](../../deploy/Caddyfile.example) 需替换域名。

容器运行 UID/GID 10001，数据卷须可写。注册默认关闭，使用相同数据卷的维护工具预建账号，或者首次受控启动时临时使用 --registration-open。容器回环地址指容器自身。

systemd 示例见 [jt808-simulator-web.service](../../deploy/jt808-simulator-web.service)，数据位于 /var/lib/jt808。Nginx 示例见 [nginx.conf](../../deploy/nginx.conf)，替换证书和域名，保留 Origin、关闭 SSE 缓冲和缓存。Rust 只监听回环地址，外部 HTTPS Origin 与配置一致。

服务端只发起标准 JT/T 808 连接，不装配其他服务端的 HTTP/SSE 管理接口。HTTP/IPC 操作详见 [host-api.md](../development/host-api.md)。旧版截图及验证保留为历史证据；新的项目 UI 和长期验收单独记录，不把短跑当作 72 小时结果。

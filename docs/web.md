# Web 使用与部署

Web 服务在 Rust 进程中执行编解码、TCP/UDP 和场景；浏览器只访问模拟器自己的 HTTP/SSE。所有登录用户共享一个工作区、任务列表和控制权。配置目标为 `127.0.0.1` 时，连接的是服务器自身。CLI/Desktop 的工作区和连接独立。

## 本机启动

仓库使用 Node 26、pnpm 12 与 Rust stable。先构建共享前端和独立 Web 服务：

```sh
mise install
pnpm install --frozen-lockfile
pnpm build
cargo build -p jt808-web --locked
read -s JT808_WEB_PASSWORD
export JT808_WEB_PASSWORD
target/debug/jt808-web --bind 127.0.0.1 --port 3000 \
  --static-dir apps/web/dist --data-dir .local/web \
  --public-origin http://127.0.0.1:3000
```

在同一终端输入访问密码后打开 `http://127.0.0.1:3000`。密码也可用 `--password-file /path/to/password` 从文件读取，末尾换行会被移除；没有密码时进程拒绝启动。`--capabilities` 可离线查看能力，不要求密码或静态文件。

如需局域网直接访问，监听地址改为 `--bind 0.0.0.0`，`--public-origin` 必须填浏览器实际访问的 origin，例如 `http://192.168.1.20:3000`。origin 含协议、主机和非默认端口，不含路径或末尾 `/`。访问主机名不同也属于不同 origin；建议使用统一域名。正式远程部署使用下述 HTTPS 代理。

局域网 HTTP 支持启动和重试任务：浏览器使用 `crypto.getRandomValues` 生成请求 UUID，不依赖仅在安全上下文可用的 `crypto.randomUUID`。测试可通过 `JT808_LIVE_HOST=<本机局域网 IPv4> pnpm exec playwright test -c playwright.live.config.ts` 在独立 1422 端口覆盖真实 HTTP 浏览器行为。

`pnpm dev:web` 默认使用 Vite 1421；开发时 Web Rust 服务的 `--public-origin` 需设置为 `http://127.0.0.1:1421`，Vite 代理访问 Rust 3000。生产使用 Rust 自带的同源静态服务。

## 工作台与公共文件

终端页可导入 CLI profile、修改分组并检查计划。号码起止值为字符串，支持 20 位号码。自动场景会进行显式场景定义的注册、鉴权和位置交互；手动终端只连接，消息从报文页显式发送。活动任务以 Rust 的真实终端状态、指标和断言判定。

“分组目标覆盖”允许每组单独设置 TCP/UDP、地址和端口，留空逐字段继承公共目标；“恢复继承”清空该组覆盖。同一任务可连接多个目标、混合 TCP/UDP，统一停止并下载报告。组内的 `127.0.0.1` 也指服务器自身。

浏览器导入只读取用户选择的文件。profile 引用本地场景时，请在“执行端场景资源”中分别选择场景并保存到相应资源名。比如 `profile.json` 引用 `scenes/run.json`：根目录运行时上传为 `scenes/run.json`；配置放在 `profiles/demo` 时，将“配置资源目录”设为 `profiles/demo` 并上传为 `profiles/demo/scenes/run.json`。资源引用只接受工作区内相对 JSON 路径，拒绝绝对路径、`..`、反斜杠及符号链接。

资源 API 同样允许保存及读取完整 profile；下载后可按原目录布局交给 CLI/Desktop。浏览器主题存在自己的 localStorage 中，不会改变其他浏览器或 Desktop。任务启动时固定 profile 和场景；随后修改资源只影响新任务。导出配置保留未在表单中暴露的 limits/generation 字段。结束后下载版本化 JSON 报告，指标字段与 CLI 相同。

启动意图先保存完整请求和 requestId；响应丢失或刷新后再次启动，会重试原请求。放弃重试按钮只丢弃本地意图，已经接受的任务仍在服务器列表。相同 requestId 对应不同输入会报冲突；想再执行一次需要新的请求标识。

## 任务、恢复与容量

关闭页面、退出登录、会话过期或 SSE 断开均不会取消任务。其他登录浏览器可以选择并停止同一任务。断线时界面标出过期快照，重新附着后取执行端计数；逐步场景保持原步骤，必须显式点击下一步。

默认会话 8 小时，cookie 为 HttpOnly/SameSite=Strict；HTTPS 下添加 `--secure-cookie`。所有受保护数据、下载和 SSE 都校验会话，变更接口校验精确 Origin。服务重启使旧会话失效。不要把带真实凭据的浏览器请求记录作为报告。

默认上限：8 个活动任务、合计 1000 个终端、10 MiB 上传/启动输入、2000 条详细事件；可通过 `--max-active-tasks`、`--max-terminals`、`--max-upload-bytes`、`--event-retention` 修改。终端和任务分页，时间线虚拟化；详细历史淘汰不会减少累计指标。SSE 有界重放及慢订阅恢复，游标过期或代次变化会标出历史缺口。

同一实例对规范化的配置目标（传输、主机、端口）原子预留实际分配的逻辑号码，跨版本补零仍算相同号码。只重叠的未分配号段不会冲突。目标大小写、尾部 DNS 点及 IP 写法归一化；不解析 DNS 别名关系，也不检查其他 CLI/Desktop/Web 进程。一个数据目录同时只允许一个服务持有。

混合任务按每组最终目标分别预留，任一分组与其他活动任务冲突时整体拒绝；任务结束后统一释放。同一任务内号码仍须跨组唯一，不因传输或目标不同而放宽。

数据目录包含 `resources/`、`tasks/`、`preferences.json`、`workspace.lock`。接受任务前原子保存输入，运行中每秒保存部分摘要，结束时保存报告。SIGINT/SIGTERM 等待回收端点；异常退出后使用同一目录重启，原活动任务标为 `interrupted`，不会自动连接或重放业务。报告保留最后保存时间并标示缺口；内存里的详细时间线不保证跨进程保留。旧 requestId 返回原任务，重新执行需新请求。

## Linux 与 HTTPS

在目标 Linux 构建机执行前端构建和 `cargo build -p jt808-web --release --locked`，将 `target/release/jt808-web` 与 `apps/web/dist/` 分别放到 `/opt/jt808/jt808-web` 和 `/opt/jt808/web/`。默认构建不包含 Tauri、Java 或 xtream 适配器。

也可构建容器：

```sh
pnpm build
docker build -f deploy/Dockerfile -t jt808-simulator:web .
docker run --rm --name jt808-web -p 127.0.0.1:3000:3000 \
  -v jt808-data:/data -v /path/to/web-password:/run/secrets/web-password:ro \
  jt808-simulator:web --bind 0.0.0.0 --port 3000 \
  --static-dir /opt/jt808/web --data-dir /data \
  --password-file /run/secrets/web-password \
  --public-origin https://simulator.example.com --secure-cookie
```

容器以 UID/GID 10001 运行；挂载目录和密码文件须允许该用户读取，数据目录须可写。容器中的回环地址指容器自身；访问宿主机可按环境使用 `host.docker.internal` 或可路由地址。

原生 systemd 示例见 [`deploy/jt808-web.service`](../deploy/jt808-web.service)，要求 systemd 支持 LoadCredential。创建专用 `jt808` 用户、将共享密码放到 root 管理的 `/etc/jt808/web-password`，修改域名后安装服务。StateDirectory 自动创建 `/var/lib/jt808`。systemd 通过临时凭据目录传递密码，进程参数不包含密码值。

Nginx 示例见 [`deploy/nginx.conf`](../deploy/nginx.conf)：替换域名、证书路径和上游地址，运行 `nginx -t` 后重载。配置关闭代理缓冲和缓存、允许长时间 SSE；浏览器到代理保持 HTTPS，Rust 只监听回环地址。代理须保留原始 Origin，应用 `--public-origin` 与外部 HTTPS origin 完全一致。HTTP/1.1、空 Connection 请求头和 1 小时读取超时支持持续事件流；应用自身发送 keepalive。

更新前显式停止任务，停止服务并备份整个数据目录。升级或回退需确认格式版本兼容。不要用两个服务同时访问同一目录，也不要承诺进程重启后续跑。

## 可选参考与验收

`cargo build -p jt808-web --features xtream --release --locked` 编入适配器，通过 `--reference-config examples/integrations/xtream-reference.json` 或设置弹窗显式启用。配置地址参见 [集成说明](integrations/xtream-codec.md)。访问令牌只从服务器环境变量 `JT808_XTREAM_BEARER` 读取。时间线可为当前活动终端订阅参考 SSE 或查询参考会话；故障显示在观测状态中，不替代协议应答。每次启动服务需重新装配参考配置。

本机真实 HTTP、多浏览器、百终端及进程重启证据见 [verification.md](verification.md)。从其他物理电脑访问的部署验收单独记录，不能用同机的两个浏览器上下文冒充。

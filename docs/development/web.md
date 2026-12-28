---
sidebarSort: 17
---

# 从源码构建 Web

直接部署可下载[发行包](../operations/web.md)。以下步骤适合在仓库中修改或调试 Web 前端和 Rust 服务。

## 本机调试

在仓库根目录准备 [Node 与 pnpm](../../mise.toml) 和 [Rust](../../rust-toolchain.toml)，然后执行下列命令。

```sh
mise install
pnpm install --frozen-lockfile
pnpm build
cargo build -p jt808-web --locked
target/debug/jt808-simulator-web --bind 127.0.0.1 --port 3000 \
  --static-dir apps/web/dist --data-dir .local/web --registration-open \
  --public-origin http://127.0.0.1:3000
```

打开 `http://127.0.0.1:3000` 注册登录。若另开终端用 `pnpm --filter @jt808/web dev --host 127.0.0.1 --port 1421` 启动 Vite 开发服务器，按浏览器实际入口设置 `--public-origin`，例如 `http://127.0.0.1:1421`，并确认 API 代理到 3000。接口和订阅约定见[宿主接口](host-api.md)。

## 优化构建

执行 `cargo build -p jt808-web --release --locked`。可执行文件位于 `target/release/`，前端产物在 `apps/web/dist/`。Web 执行端无需启动 Tauri 或 Java。对外分发时按[多平台发行](release.md)生成完整包和第三方许可清单。

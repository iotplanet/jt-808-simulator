---
sidebarSort: 16
---

# 局域网与 HTTPS

网页能打开，登录或保存时却失败？先核对浏览器实际使用的**协议、主机名和端口**。这三项组成浏览器的来源（Origin），必须与 Web 服务配置的 `--public-origin` 一致。

| 浏览器地址 | 服务监听地址 | `--public-origin` | `--secure-cookie` |
| --- | --- | --- | --- |
| 本机 HTTP | `127.0.0.1:3000` | `http://127.0.0.1:3000` | 省略 |
| 局域网 HTTP | `192.0.2.10:3000` | `http://192.0.2.10:3000` | 省略 |
| 同机代理 HTTPS | `127.0.0.1:3000` | `https://simulator.example.com` | 添加 |

表中的 `192.0.2.10` 和域名仅作示例，请换成真实地址。每个实例配置一个来源，统一使用该入口。若外部使用非默认端口，例如 `https://simulator.example.com:8443`，记得带上端口。不要加路径、查询参数或账号信息。

## 局域网临时访问

先在本机[创建账号并关闭注册](web.md#本机启动)。停止原服务后，在原目录启动，将示例 IP **两处都替换**为本机的局域网 IP。

```sh
./jt808-simulator-web --static-dir web --data-dir ../jt808-data \
  --bind 192.0.2.10 --port 3000 --public-origin http://192.0.2.10:3000
```

另一台电脑使用这个地址访问。检查防火墙是否允许测试设备访问 TCP 3000。HTTP 不加密密码和报文，只用于可信隔离网络中的临时测试。多人使用或跨网络访问时请使用 HTTPS。

## 通过 HTTPS 访问

浏览器通过 HTTPS 连接反向代理，代理转发到同机的 Web 服务。无需对外开放 3000 端口。模拟器的 TCP / UDP 终端连接从执行端直接发往测试平台。

直接运行发行包时可使用下方命令。使用 [systemd](systemd.md) 或 [Compose](docker.md) 时，在对应配置里填入同样的来源与 Cookie 选项，只保留一个服务进程。

```sh
./jt808-simulator-web --static-dir web --data-dir ../jt808-data \
  --bind 127.0.0.1 --port 3000 \
  --public-origin https://simulator.example.com --secure-cookie
```

### Caddy

已安装 Caddy 且域名指向代理服务器时，把下方站点加入现有配置，替换域名。确保代理服务可以完成证书验证。检查配置并重新加载，详见 [Caddy 反向代理指南](https://caddyserver.com/docs/quick-starts/reverse-proxy)。

```text
simulator.example.com {
    reverse_proxy 127.0.0.1:3000
}
```

### Nginx

准备域名及证书，在 `http` 块中引入 [Nginx 配置示例](../../deploy/nginx.conf)。替换 `server_name`、证书与私钥路径，运行 `sudo nginx -t` 检查，成功后重新加载。

保留浏览器的 Origin，关闭代理缓冲和缓存，确保实时事件流（SSE）能够持续送达。示例中的上传上限为 10 MiB，调整时同步检查应用的 `--max-upload-bytes`。参见 [Nginx 代理模块](https://nginx.org/en/docs/http/ngx_http_proxy_module.html)。

## 验证远程访问

1. 用配置中的外部地址登录，创建一个测试项目并保存。若只有首页能打开，检查启动日志中的 `origin`，以及浏览器是否被重定向到其他域名或端口。
2. 打开[协议实验室](../guide/getting-started.md#解开第一帧)解码一帧，确认请求能往返。
3. 有授权测试平台时运行一台终端。若监控更新延迟，检查代理的 SSE 缓冲和超时。若终端无法上线，改从执行端核对[连接目标](../guide/first-terminal.md#准备平台和号码)。

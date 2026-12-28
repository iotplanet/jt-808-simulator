---
sidebarSort: 14
---

# Docker Compose 部署

目前项目提供 [Dockerfile](../../deploy/Dockerfile) 和 [Compose 示例](../../deploy/compose.yaml)，暂未发布预构建镜像。只想直接运行程序时，使用 [Web 发行包](web.md) 更简单。

## 构建本地镜像

准备项目源码、Node.js 26、pnpm 12、Docker 和 Compose。以下命令都在仓库根目录执行。

```sh
pnpm install --frozen-lockfile
pnpm build
docker build -f deploy/Dockerfile -t jt808-simulator-web:local .
docker compose -f deploy/compose.yaml config --quiet
```

镜像内进程使用 UID/GID `10001:10001`。示例将命名卷 `jt808-data` 挂到 `/data`。换成主机目录时，请提前确认该用户可写。

## 创建首个账号

首次启动前，在 Bash 中执行。命令把密码临时写入一次性容器的 `/tmp`，账号保存在工作台的数据卷中。命令结束后容器自动删除。已运行的实例要先停服，避免同时打开同一工作区。

```bash
read -r -s -p '新账号密码: ' password
printf '\n'
printf '%s' "$password" | docker compose -f deploy/compose.yaml run --rm -T --entrypoint sh simulator -ec '
  umask 077
  cat > /tmp/initial-password
  /opt/jt808/jt808-simulator-web --data-dir /data create-user --username alice --password-file /tmp/initial-password
'
unset password
```

确认返回 `"ok":true`。用户名 `alice` 可以自行替换。详见 [Compose 单次命令](https://docs.docker.com/reference/cli/docker/compose/run/)。

## 启动和停止

```sh
docker compose -f deploy/compose.yaml up -d
docker compose -f deploy/compose.yaml ps
docker compose -f deploy/compose.yaml logs --tail 30 simulator
```

在宿主机打开 `http://127.0.0.1:3000` 并登录。需要停服时执行 `docker compose -f deploy/compose.yaml stop`。保留原有卷和 Compose 项目名，以便下次读取相同的账号与项目。

> [!TIP]
> 容器中的 `127.0.0.1` 指向容器自身。若平台和模拟器在同一 Compose 网络，可以在「终端配置」中填写平台服务名和它在网络内的指令端口。

## 接入 HTTPS

示例仅向宿主机回环地址映射端口。外部访问请配置[同机反向代理](access.md#通过-https-访问)，然后做两处调整。

1. 设置 `JT808_PUBLIC_ORIGIN` 为实际浏览器来源，例如 `https://simulator.example.com`。
2. 在 `deploy/compose.yaml` 的 `command` 列表末尾添加一行 `- --secure-cookie`，缩进和 `- --public-origin` 相同。

重新执行 `docker compose -f deploy/compose.yaml up -d` 并从外部地址登录。使用其他镜像标签时，设置 `JT808_IMAGE` 指向已经构建好的镜像。

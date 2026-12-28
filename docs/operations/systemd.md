---
sidebarSort: 12
---

# Linux 开机自启

在使用 systemd 的 Linux 服务器上，把 Web 工作台作为系统服务运行。下面以 **Debian 系统上的首次安装**为例，使用独立用户 `jt808`、独立数据目录和 HTTPS 反向代理。已有工作区请先[备份并确认数据目录](backup.md)。

## 1. 放好程序和网页

解压 Linux Web 发行包，进入 `jt808-simulator-web` 目录，确认有 `deploy/jt808-simulator-web.service`。以下命令使用新的安装目录和账号，已有同名用户或目录时请先核对用途。

```sh
sudo useradd --system --user-group --home-dir /var/lib/jt808 --shell /usr/sbin/nologin jt808
sudo install -d /opt/jt808
sudo install -m 755 jt808-simulator-web /opt/jt808/
sudo cp -R web LICENSES LICENSE NOTICE THIRD_PARTY_NOTICES.md THIRD_PARTY_LICENSES.txt /opt/jt808/
sudo chmod -R a+rX /opt/jt808/web
sudo install -d -m 700 -o jt808 -g jt808 /var/lib/jt808
```

程序和网页放在 `/opt/jt808`。账号、项目和报文保存在 `/var/lib/jt808`。服务用户要能读取 `/opt/jt808/web` 下的文件，并能写入数据目录。

## 2. 预先创建账号

服务启动前执行。以下命令用 Bash 隐藏输入，用户名示例为 `alice`。根据提示输入至少 8 字节的密码并妥善保存。

```bash
read -r -s -p '新账号密码: ' password
printf '\n'
printf '%s' "$password" | sudo -u jt808 sh -ec '
  file=$(mktemp /var/lib/jt808/initial-password.XXXXXX)
  trap "rm -f -- $file" EXIT
  cat > "$file"
  /opt/jt808/jt808-simulator-web --data-dir /var/lib/jt808 create-user --username alice --password-file "$file"
'
unset password
```

确认返回 `"ok":true`。命令退出时会删除临时密码文件。已有账号可以跳过这一步。服务默认关闭注册。

## 3. 配置访问地址

```sh
sudo install -m 644 deploy/jt808-simulator-web.service /etc/systemd/system/
sudoedit /etc/systemd/system/jt808-simulator-web.service
```

检查 [service 示例](../../deploy/jt808-simulator-web.service) 的 `ExecStart`，按访问方式调整。

- **通过 HTTPS 访问**。把 `https://simulator.example.com` 换成实际访问地址，保留 `--secure-cookie` 和 `--bind 127.0.0.1`。按[反向代理示例](access.md#通过-https-访问)接入同机的 Caddy 或 Nginx。
- **只在服务器本机试用**。将 `--public-origin` 改为 `http://127.0.0.1:3000` 并移除 `--secure-cookie`。仍只监听回环地址。

## 4. 启动并检查

```sh
sudo systemctl daemon-reload
sudo systemctl enable --now jt808-simulator-web
sudo systemctl status jt808-simulator-web --no-pager
sudo journalctl -u jt808-simulator-web -n 30 --no-pager
```

检查状态为 `active (running)`，日志中的 `origin` 与浏览器地址一致。配置好代理后从浏览器登录，创建一个测试项目。

## 后续维护

- 修改 service 文件后执行 `sudo systemctl daemon-reload`，再在维护窗口执行 `sudo systemctl restart jt808-simulator-web`。
- 要停止并取消开机自启，执行 `sudo systemctl disable --now jt808-simulator-web`。数据目录保留。
- **服务自启和项目恢复分别设置**。机器重启后是否继续模拟，还取决于项目的[自动运行设置](project-soak.md)。

---
sidebarSort: 95
---

# 项目实时时钟长跑

本页供维护者执行长时间验收。日常使用请看[让项目持续运行](../operations/project-soak.md)。

脚本使用独立工作区、账号、100 个三版终端和 TCP/UDP 本机 mock，默认持续 259200 秒。mock 和客户端使用同一套 Rust codec，验证交互、资源和恢复；编解码正确性仍需通过独立预期字节或其他协议实现对照验证。

先构建当前二进制和生产前端，再短跑：

```sh
cargo build -p jt808-web --locked
cargo build -p jt808-scenario --example mock_platform --locked
pnpm build
python3 scripts/project-soak.py --smoke --sample-seconds 5 --output .local/project-soak-smoke-new
```

默认短跑为 100 秒，所有时间均来自实时时钟/单调时钟，不加速时间。只有短跑完整通过，才执行正式长跑：

```sh
python3 scripts/project-soak.py --output .local/project-soak-72h-new
```

目标仅绑定 `127.0.0.1`，端口由系统分配。四组各 25 个终端，共 50 TCP + 50 UDP；三版为 2011、2013 和 2019，2019 号码保持 20 位及前导零。五秒渐进接入，位置每秒、心跳每 30 秒。持续重连有 200 毫秒初始退避与 2 秒上限，恢复使用内置安全入口。

近期报文预算 16 MiB/600 秒，异常上下文 8 MiB，异常前后各五秒，指标桶十秒、保留两天，历史最多 20 段，宿主文件预算沿用 4 GiB。SQLite 元数据和操作系统缓存不属于报文文件预算，资源复查要分别看数据库及产物。达到边界会滚动清理并显示缺口，不能据此宣称全量报文保留。定期采样的 RSS 也不能代表瞬时峰值。

正式故障计划：第 60 秒终止 TCP/UDP mock，第 80 秒重开并等待百终端在线；第 180 秒启动真实浏览器，登录并关闭页面五秒，核对计数增长后重新打开；第 300 秒 SIGKILL Web 宿主并重开。核对旧段中断、新段关联旧段、原接受请求仍返回原结果。短跑使用 15/22/35/60 秒，其他行为一致。浏览器凭据只经 stdin 传给 Node，账号文件为 0600，日志不输出凭据。默认使用 Playwright Chromium，首次执行前运行 `pnpm exec playwright install chromium`；可用 `JT808_CHROME` 指定已安装浏览器的可执行文件路径。

输出目录必须不存在，脚本不会复用真实工作区或覆盖旧证据：

- `environment.json`：真实环境、二进制 SHA-256、端口、配置、预算和故障计划。
- `state.json`：原子更新的运行状态、监督进程 PID、当前项目和运行段、已完成检查点。
- `samples.jsonl`：每 30 秒 UTC/单调耗时、各子进程 CPU 时间差和 RSS、磁盘分区大小/文件数、SQLite 索引条数、累计指标、终端状态、丢弃和容量健康。CPU 百分比以一个核心为 100%。
- `events.jsonl`：立即落盘的故障起止及恢复链证据。
- `reopened-browser.png`：实际浏览器重开截图。
- `report-*.json`、`final-history.json`：结束时各段报告和停止意图。
- `result.json`：实际起止、真实耗时及结果。满 72 小时仅标记 `completed-awaiting-review`，仍需人工核对资源曲线和异常证据。

需要提前结束时，读取 `state.json` 中监督进程的 PID，对该 PID 发送 SIGTERM。脚本会先提交项目停止、等待端点释放、导出报告，再结束自己创建的子进程。不要只结束其中一个子进程，也不要使用按进程名批量终止。停止后状态为 `stopped-early`，不能记为 72 小时通过。

机器睡眠、系统重启或监督脚本退出会影响连续运行。最终以采样、事件和报告复核，不能只看日历时间差。实例地址、PID、启动时间和进度保存在本次输出目录；现场运维备注放入被 Git 忽略的 `.local/notes/`。

## 使用既有平台进行长跑

`--target-host` 模式直接连接已有 TCP/UDP 平台，不创建 mock、不启动浏览器、不终止或重启目标服务，也不执行默认故障注入。每次使用新的输出目录，独立保存模拟器工作区、账号及采样。默认仍为 72 小时；本模式以 60 秒指标桶保留七天，其他滚动报文及异常预算保持有界。模拟器宿主意外退出时，监督脚本重开自己的宿主并等待自动恢复，不操作目标服务。

```sh
python3 scripts/project-soak.py --target-host 127.0.0.1 --tcp-port 3927 --udp-port 3721 \
  --binary /opt/jt808-simulator/current/bin/jt808-simulator-web \
  --static-dir /opt/jt808-simulator/current/web \
  --project examples/projects/external-platform-soak.json \
  --web-port 3000 --output /path/to/new-soak-directory
```

示例使用独立测试号段，共四组各 25 个终端：2011 TCP `19911000001–19911000025`、2019 TCP `00000000019919000001–00000000019919000025`、2013 UDP `19913000001–19913000025`、2019 UDP `00000000019929000001–00000000019929000025`。这两个 2019 号段为 20 位字符串，保留前导零。可用 `--project` 指定另一份自包含项目，`--static-dir` 指定打包后的前端。`--web-port 0` 分配本机空闲端口；默认 HTTP 只监听回环地址。

正式运行前使用 `--smoke` 完成 100 秒真实平台试跑，确认百终端鉴权上线及交互计数增长。用 systemd 管理监督脚本可让 SSH 退出和操作电脑关机不影响远端任务。停止该任务时对所属 unit 执行 `systemctl stop`，设置 `KillMode=mixed` 和至少 60 秒的停止超时，给脚本提交停止、导出报告和回收自己的宿主留出时间。单纯试跑不等于已经完成至少 72 小时，也不覆盖 mock 模式的全部恢复故障矩阵。

公网与回环对照时，两台执行机使用同一份 Release 构建、相同消息频率和保留策略，但分配互不重叠的号码。平台所在机器连接 `127.0.0.1`；另一台机器连接平台公网地址。先确认实际注册、鉴权及位置应答，尤其 UDP 的发送成功不代表双向可达。每台 100 个终端可拆为六组：TCP 和 UDP 各包含 2011、2013 各 17 个及 2019 各 16 个，共 50 TCP + 50 UDP；该六组配置需通过 `--project` 提供，脚本不会自动改写默认示例的分组。

可通过下列参数覆盖脚本默认的五秒接入、两秒客户端超时及短退避；对照组应使用相同参数：

```sh
python3 scripts/project-soak.py --target-host 127.0.0.1 --tcp-port 3927 --udp-port 3721 \
  --ramp-up 15s --connect-timeout 5s --response-timeout 5s \
  --initial-backoff 1s --max-backoff 30s --online-timeout 90 \
  --project /path/to/isolated-project.json --output /path/to/new-soak-directory
```

`--online-timeout` 只控制百终端上线检查点的等待时间；内置场景单步等待仍为五秒，`--response-timeout` 不会改写场景中的等待步骤。连接持续重试由项目 `execution.reconnect` 决定。采样保存请求应答延迟直方图及生命周期累计值，结束时按当前分页接口读取运行历史并逐段导出报告，包含各传输与版本统计。日志与采样位于工作区文件预算之外，长跑时需另外检查增长并设置日志保留。若为本次长跑另行配置了日志清理定时任务，结束后同时停用对应任务，具体实例信息留在本地运维备注中。

复查当前或已结束的记录时执行：

```sh
python3 scripts/project-soak-review.py .local/project-soak-72h-new
```

复查工具流式生成 `resource-curves.csv`（可用标准绘图软件查看）和 `review.json`，汇总每个 PID 的平均 CPU、采样峰值 RSS、磁盘峰值、采样缺口、分段累计指标及计划故障事件。它对运行中的长跑只给阶段性汇总；即使满时长也不会代勾 OpenSpec。大于 120 秒的采样间隔会单列，需要核对机器睡眠、程序阻塞或执行中断。短跑结果应明确标注未达到 72 小时。

## 后续优化与排查

- [ ] **长跑压测模式**。评估为 Web 和 Desktop 增加可选模式，减少常规报文及索引写入，保留在线状态、累计业务指标、按需实时收发、异常上下文和最终报告。在相同负载下对比进程写入速率、磁盘占用、观测队列丢弃量和应答延迟，分别标明主动跳过的历史记录和采集溢出造成的缺口。
- [ ] **UDP 注册和持续交互超时**。对照回环与公网、集中与渐进接入，分开统计注册、鉴权和持续上报的超时。同步采样 Rust 客户端与服务端的套接字接收缓冲区、丢包计数和处理延迟，核对收发时间。Linux 的 `RcvbufErrors` 使用同一测试窗口的增量，结合套接字级证据定位。主机累计值和有限的异常样本不足以判定丢包位置或全部超时的原因。

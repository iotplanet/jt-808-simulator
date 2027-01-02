---
sidebarSort: 10
---

# 账号与项目宿主接口

Web 和 Desktop 的公共执行入口均为 `jt808-host::ProjectHost`。旧的共享 `HostRegistry` 只供旧格式测试和迁移读取，不接收 HTTP/IPC 调用。公开操作使用严格的 `ProjectCall` 枚举；未知操作、owner/userId 等额外字段被拒绝。调用身份由 cookie 或原生窗口会话产生，不能由请求 JSON 构造。

## 协议实验室 RPC

两端共用 `labLibrary`。例如 `{"action":"list","scope":"children","limit":50,"offset":0}` 分页返回 `{entries,total}`，不含正文。范围还可选 `search`、`favorites`、`recent`。用 `get` 和条目 ID 读取正文，已打开的文档用 `visit` 更新最近访问顺序，无需重读正文。创建目录用 `create` 和名称，创建报文再加 `source`（`format` 为 `hex` 或 `json`，`version` 为协议年份字符串，`text` 保存原文）。`save`、`rename`、`move`、`delete` 携带预期 `revision`，冲突时保留草稿。移动指定目标 `parent` 和可选的同级 `before`。另有 `copy` 与 `favorite`。目录深度上限 16，每页最多 100 条，最近打开保留 20 条。

`labInspect` 接收上述源对象，返回 `inspection` 和可空的 `derived` 文本。HEX 可另传 `physical: true` 来查看单个物理分包，或传 `group` 来重组一组分包。重组时 `text` 每行一帧，预先去掉标题、注释和空行。`group` 为目标帧在这些行中的零基下标，响应的 `rows` 按输入顺序列出命中行的零基下标。单份原文最多 1 MiB UTF-8，Web 请求含封装后还受上传上限约束。单次最多 256 帧、16,384 个字段和 4 MiB 结果，每个宿主最多并行两次检查。超限可缩小输入后重试，失败不覆盖输入。该接口不连接协议平台。

帧结构有效但校验码不匹配时，`labInspect` 保留原始帧并继续生成 `inspection`，返回 `checksumIssues` 数组。每项的 `frame` 是排序去重后在 `inspection.frames` 中的零基下标，单个物理分包固定为 0。`received` 和 `expected` 分别为实收和按原帧计算的校验码。此时 `derived` 为空，调用方须标注校验失败。单帧响应另含 `diagnosis` 诊断报告。

`labCheck` 接收 `{rows: LabSource[]}`，每项使用 `format: "hex"`、该行生效的 `version` 和去掉注释的 `text`。每次 1 至 256 行，合计最多 256 帧、1 MiB UTF-8 原文，与 `labInspect` 共享并发名额。返回与输入等长的数组，成功读出消息头时包含 `messageId`、`serial`、可空的 `packet` 和 `error`。校验失败时保留可读的包序和流水号，`error` 为 `invalidChecksum`。帧结构解析失败的行只返回 `error` 分类，后续行继续检查。单个物理分包仅检查帧，不跨行重组。该接口不返回原文或字段树。

`labPreviewBits` 接收 `{source,path,rawHex,recalculate}`，与 `labInspect` 共用输入限制和两个并发名额。宿主用原文和显式版本重新定位完整字段，不接受客户端指定的字节偏移。`rawHex` 是替换后的整个字段值，按大端顺序保留前导零，不带 `0x`。

| 字段路径示例 | 宽度 | 示例值 |
| --- | --- | --- |
| `frames[0].header.properties` | 16 位 | `403B` |
| `body.status`、`body.position.status`、`body.records[0].status` | 32 位 | `0000000F` |
| 同一位置记录的 `alarm` | 32 位 | `80000001` |

返回 `{hex,changes:[{frame,wire,checksum,expected}]}`。`hex` 是保留输入顺序和重复帧的完整副本，`changes` 只列出有修改的分包。`frame` 是从零开始的重组帧索引，与 `inspection.frames` 对应。`wire` 是修改后含帧界的单帧 HEX。`checksum` 和 `expected` 分别是实际写入和根据修改后内容计算的校验字节，均为整数。`recalculate` 为 `false` 时保留原校验码。预览不会修正报文结构、写入报文库或发送报文。

`labDiagnose` 接收 HEX 源对象，与 `labInspect` 共用并发名额。工作台只在严格检查遇到帧相关错误时补充调用。单帧上限为 4096 字节，空输入或中间出现帧界时返回 `null`。报告中的 `wire` 保留帧字节，`checks` 按边界、转义、消息头、长度和校验列出可确认的结果。每项包含 `kind`、`ok` 和原始帧中零起点、左闭右开的 `ranges`。

校验项的 `expected` 按收到的原始内容计算。`repair` 和 `repairedChecksum` 分别是修正长度后重新转义的完整帧和最终校验字节。无法确定修复方案时两者均为 `null`。候选帧通过严格的帧解码后才会返回，消息体语义仍需另行验证。报告不会替代严格检查的错误。

## 账号与会话

| 操作 | HTTP | Desktop `account_call` |
| --- | --- | --- |
| 初始化状态 | GET `/api/v1/initialization` | `initialization` |
| 当前会话 | GET `/api/v1/session` | `session` |
| 注册 | POST `/api/v1/account/register` | `register` |
| 登录 | POST `/api/v1/session` | `login` |
| 退出当前会话 | DELETE `/api/v1/session` | `logout` |
| 改密并撤销全部旧会话 | POST `/api/v1/account/password` | `changePassword` |

注册提交 `{username,password}`，登录提交 `{username,password,remember?:boolean}`，`remember` 默认 `false`，选择 `true` 时保持登录 30 天。改密提交 `{currentPassword,newPassword}`。HTTP 登录仅返回 `{authenticated:true,generation,session:{user,expiresAt}}`，随机令牌只放 HttpOnly cookie；generation 是不可用于认证的会话标识，RPC 以 X-JT808-Session 校验，SSE 以 generation 参数校验。另一个标签页替换 cookie 后，旧上下文在执行前被拒绝；Desktop 原生保存令牌摘要关联的认证上下文，只向本窗口返回 `{generation,session,notice?}`，可选 `notice` 提示已登录但未能保存本机登录状态。Desktop logout/changePassword 额外携带当前 generation，窗口标签由 Tauri 注入。Desktop session 在存在有效的本机保持登录凭据时自动建立窗口会话，不读取系统钥匙串。会话保存与撤销规则见 [账号文档](../operations/accounts.md)。

HTTP 所有非 GET/HEAD 请求必须携带精确的部署 Origin。注册关闭时返回明确配置错误；过期/撤销返回 authentication / HTTP 401。退出和改密不停止运行。初始化只给出注册开关和 `legacy: empty/claimRequired/inProgress/complete`，不公开旧项目名称、数量或路径。

## 项目 RPC

HTTP POST `/api/v1/rpc` 的 JSON 是 `{operation,input}`。Desktop `host_call` 使用 `{generation,request:{operation,input}}`。完整输入/结果类型见 `ProjectCall` 和 `packages/workbench/src/project-contracts.ts`。常用操作如下：

| 范围 | 操作 |
| --- | --- |
| 首页与工作区 | dashboard / dashboardActivity / snapshot |
| 项目 | projectList / projectGet / projectCreate / projectSave / projectCopy / projectDelete / projectMove |
| 策略与交换 | projectAutoRun / projectIntent / projectRetention / projectImport / projectExport / profileExport / projectResource |
| 控制 | projectsPreview / projectsStart / projectsStop / requestResult / runGroup |
| 运行 | runGet / runFrozen / runHistory / runMonitor / runReport |
| 有界观测 | runEvents / runEvent / runPackets / runPacket / runAnomalies / runAnomaly / runMetrics / runScenario |
| 通用交互 | runSend / runInteract / runAdvance |
| 协议工具 | capabilities / codecEncode / codecDecode |
| 旧数据认领 | legacyClaim / legacyReceipt / legacyResource / legacyTask / legacyReport / legacyRetry |

列表显式携带 offset/limit；上限由服务校验。projectSave 携带 expectedRevision。projectsStart 携带 `{controlEpoch,requestId,projects:[{projectId,revision}]}`；projectsStop 携带 `{controlEpoch,requestId,projectIds}`。从 projectRetention 取得当前 controlEpoch。结果未知必须原样重试，不得自动替换为当前代次/修订；历史幂等结果过期后旧代次拒绝产生新运行。

手动热度查询 `dashboardActivity` 的时间范围和资源限制见[首页采样与热度查询](project-runtime.md#首页采样与热度查询)。

`dashboard` 输入 `{}`，按当前认证用户返回 `collectedAt/projects/configuration/history/resources/live/recentProjects/runStarts`。总数与配置维度聚合本人全部项目的当前已保存修订；不受项目分页限制。`recentProjects` 最多 8 项，活动优先。`runStarts` 固定 7 个 UTC 日期及按创建日期统计的保留运行段数（含恢复与导入）；`history` 为保留历史，不承诺永久累计。`live` 只采样属于本人的活动执行器：`runIds`、终端规模、在线 / 重连 / 连接失败数，以及十进制字符串 `traffic` 计数。`runIds.length` 与 `projects.active` 不同时表示启动 / 收尾期间实时数据尚未齐全；运行结束后不再并入实时累计。接口不加载历史检查点、报文正文或场景内容，也不返回项目资源原文。前端仅在首页且页面可见时串行采样，并隔离退出首页 / 切换账号后的迟到结果。

projectList 可选 `sort`：`manual`、`createdAsc`（默认）、`createdDesc`、`updatedDesc`、`nameAsc`、`nameDesc`，排序后再分页。projectMove 接收 `{projectId,targetProjectId,placement:"before"|"after",fromSort}`，来源与目标必须均归当前认证用户。`fromSort` 为 `manual` 时调整已有手动顺序，其他排序时先以该排序重建顺序，再执行锚点移动；事务提交后返回 `null` 并发布本人工作区更新。调用不修改配置修订、项目修改时间或运行状态；相同锚点请求重复提交仍保持目标相邻关系。

`runInteract` 提交 `{runId,terminalId,body}` 或 `{runId,terminalId,rawHex}`，返回本次发送及匹配应答结果；返回的 `state` 区分 success / failed / timeout / cancelled / sent。HTTP 请求成功不等于协议应答成功。`runSend` 保留立即返回请求标识的通用接口。旧的 compare、referenceConfigure、referenceSessions、referenceObserve 以及 `/api/v1/codec/compare` 接口已移除。没有全局 start/stop 或全局资源写入口。所有 ID 查询都带归属，外用户 ID 与不存在 ID 均返回同一 NotFound / HTTP 404。

`runMonitor` 使用 `summaryOnly: true` 时，活动运行返回终端状态计数、场景失败次数、批量进度、累计协议及生命周期计数、近期观测和落盘状态。详细的分消息指标、延迟直方图、终端与场景快照使用完整查询。历史运行的摘要源于已保存的检查点。

## 文件能力

Web 保留本人 GET projects、projects/{id}、projects/{id}/resources/{relative-name}、projects/{id}/export 及 reports/{runId} 下载。对应项均先验证会话与归属；返回 attachment，绝对文件路径不是下载参数。上传受 max-upload-bytes 约束。资源相对路径拒绝越界。

Desktop 文件 dialog 仍由原生插件显示；取消返回 null，不创建项目或调用写操作。读取和保存通过 `local_file_read` / `local_file_save`，必须携带当前 generation，并通过原生 fs_scope 检查对话框授权的路径；JS 没有直接读写文件的插件权限。profile 的相对场景限定在所选目录内，拒绝绝对路径、父级跳转及符号链接逃逸。文件读取后再次核验会话，迟到内容不能进入新账号。

## 私有快照与事件

snapshot 返回 `{formatVersion:1,cursor,projects,totalProjects,projectPageLimit,updatedAt}`。树摘要最多 100 项，项目列表另行分页；运行详情、报文和场景历史按当前选择读取，不推送全量历史。

Web GET `/api/v1/events?cursor=...` 或 Last-Event-ID；Desktop `host_subscribe({generation,subscriptionId,cursor})`，事件名 `project-event`。订阅必须属于会话，Web 每轮检查过期、撤销和宿主关闭。Desktop 只向对应窗口 emit，并在替换、取消和销毁窗口时释放任务；事件额外携带 generation/subscriptionId。`host_unsubscribe` 只撤销同一窗口对应订阅。

事件为 `{cursor,type:snapshot|update|resync,snapshot,reason?}`。序号按用户产生，B 的变化不推进 A；跨用户、过期或旧进程游标只返回当前用户的 resync 快照。快照与游标来自同一用户状态边界。有界重放窗口默认 8 事件、2 MiB；慢消费者重新同步，不阻塞协议执行。

客户端适配器将异步结果、订阅与控制意图绑定执行端/用户/会话代次；切换后丢弃旧结果，原请求不能以新账号身份重试。主题可以留在设备 localStorage，私有项目草稿仅保留在当前会话内存。结果未知的控制意图存放于当前标签页 sessionStorage，键包含执行端/用户/会话代次，成功、退出或切换时清理。

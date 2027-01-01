# 从位域生成报文副本

## Why

验证一个位置标志时，手动修改 HEX 需要同时处理偏移、分包、转义和校验码。用户希望保留抓包原文，能看清改动，也能有意保留错误的校验码来复现异常。

## What Changes

- 在只读位域旁提供独立编辑入口，一次修改一个字段的多个位，支持逐组撤销和整体重置。
- 显示受影响的原始帧、校验码和逐字节差异，允许选择是否重算校验码。
- 从 HEX 解码或 JSON 编码结果生成未保存的 HEX 副本，保留输入标签。
- 对单帧 HEX 的严格解码失败提供补充诊断，定位异常字节，预览可确认的长度和校验码修复。

## Capabilities

### New Capabilities

- `protocol-lab-composer` 通过位域编辑预览和生成 HEX 副本。

### Modified Capabilities

无。

## Impact

Web 和 Desktop 共用工作台及认证后的 `labPreviewBits`、`labDiagnose` 接口。协议层复用 XOR 和转义逻辑，保留严格解码规则。无需数据库迁移，不涉及运行中的终端。

# JT808 Simulator 图标原稿

**A2b「藏帧」** 是正式图标。完整轮廓读作 `808`，两个 `8` 中的亮色笔画读作 `7E`，对应 JT/T 808 的帧定界符。

## 设计说明

「藏帧」由 IoTPlanet 设计。项目维护者负责确定设计方向、评审方案和最终定稿，并使用 OpenAI Codex 辅助完成图形构思、矢量绘制、方案迭代和多平台图标生成。

第一轮的 8 款方案分别从协议编号 `808` 和帧定界符 `0x7E` 取材。第二轮从 A2「车号」、B1「疾行」和 B4「字节」各衍生出两款设计。最终选定的 A2b 延续了「车号」的轮廓，把 `7` 和 `E` 融进了两个 `8` 的笔画里。

这里保留两轮共 14 款设计的彩色和单色 SVG。点击预览查看彩色原稿，单色稿保留透明背景。第二轮沿用的三张原稿收在第一轮目录中。

发行时使用[正式 SVG](../../apps/desktop/src-tauri/icons/app.svg)。更新图标时按[发行说明](../development/release.md)重新生成平台资源，保留这里的设计记录。

## 第二轮 · 精修

| 彩色原稿 | 编号 | 名称 | 设计思路 | 单色原稿 |
| --- | --- | --- | --- | --- |
| [<img src="./round-02/A2a.svg" width="64" height="64" alt="弯道">](round-02/A2a.svg) | A2a | 弯道 | 圆弧收腰，放大两个 8 的内孔，保留车号向前倾斜的姿态。 | [SVG](round-02/mono/A2a.svg) |
| [<img src="./round-02/A2b.svg" width="64" height="64" alt="藏帧">](round-02/A2b.svg) | A2b | 藏帧 | 两个 8 的亮色笔画分别拼出 7 和 E。去掉颜色后只剩 808。 | [SVG](round-02/mono/A2b.svg) |
| [<img src="./round-02/B1a.svg" width="64" height="64" alt="切线">](round-02/B1a.svg) | B1a | 切线 | 沿着 7 的斜边切出 E 的竖笔，让三条速度线收成一个完整的字母。 | [SVG](round-02/mono/B1a.svg) |
| [<img src="./round-02/B1b.svg" width="64" height="64" alt="闪送">](round-02/B1b.svg) | B1b | 闪送 | 7 的折角和 E 的横划之间留出一道闪电形的空隙。 | [SVG](round-02/mono/B1b.svg) |
| [<img src="./round-02/B4a.svg" width="64" height="64" alt="行尾">](round-02/B4a.svg) | B4a | 行尾 | 把琥珀色光标移到行尾，7 和 E 之间只留等宽间距。 | [SVG](round-02/mono/B4a.svg) |
| [<img src="./round-02/B4b.svg" width="64" height="64" alt="点阵">](round-02/B4b.svg) | B4b | 点阵 | 像素车号，中间的 0 留出一枚琥珀色的终端光标。 | [SVG](round-02/mono/B4b.svg) |

## 第一轮 · 初稿

| 彩色原稿 | 编号 | 名称 | 设计思路 | 单色原稿 |
| --- | --- | --- | --- | --- |
| [<img src="./round-01/A1.svg" width="64" height="64" alt="双环">](round-01/A1.svg) | A1 | 双环 | 两侧是镜像的 8，中间的菱形留白是 0。 | [SVG](round-01/mono/A1.svg) |
| [<img src="./round-01/A2.svg" width="64" height="64" alt="车号">](round-01/A2.svg) | A2 | 车号 | 压窄字宽并向前倾斜，让 808 像赛车编号。 | [SVG](round-01/mono/A2.svg) |
| [<img src="./round-01/A3.svg" width="64" height="64" alt="中继">](round-01/A3.svg) | A3 | 中继 | 两条回路上下呼应，橙色节点落在两条路径之间。 | [SVG](round-01/mono/A3.svg) |
| [<img src="./round-01/A4.svg" width="64" height="64" alt="折带">](round-01/A4.svg) | A4 | 折带 | 两段对折的带子相扣，把 808 压缩成一枚斜向的 8。 | [SVG](round-01/mono/A4.svg) |
| [<img src="./round-01/B1.svg" width="64" height="64" alt="疾行">](round-01/B1.svg) | B1 | 疾行 | 7 的斜边切出 E 的三笔，留白沿同一角度向前。 | [SVG](round-01/mono/B1.svg) |
| [<img src="./round-01/B2.svg" width="64" height="64" alt="帧块">](round-01/B2.svg) | B2 | 帧块 | 左侧的 7 与右侧的 E 组成一个立体数据包。 | [SVG](round-01/mono/B2.svg) |
| [<img src="./round-01/B3.svg" width="64" height="64" alt="波形">](round-01/B3.svg) | B3 | 波形 | 两枚翻转的 7 围住波浪号，取自 0x7E 对应的字符。 | [SVG](round-01/mono/B3.svg) |
| [<img src="./round-01/B4.svg" width="64" height="64" alt="字节">](round-01/B4.svg) | B4 | 字节 | 像素化的 7E 和一枚琥珀色光标，像终端里的十六进制。 | [SVG](round-01/mono/B4.svg) |

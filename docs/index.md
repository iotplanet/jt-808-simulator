---
layout: home
hero:
  name: JT808 Simulator
  text: JT/T 808 车载终端模拟器
  tagline: 从一帧 Hex 到多终端联调，支持 2011、2013、2019 版协议与 TCP / UDP 混合模拟。
  image:
    src: /app.svg
    alt: JT808 Simulator 藏帧标志
  actions:
    - theme: brand
      text: 快速开始
      link: /guide/getting-started
    - theme: alt
      text: 下载模拟器
      link: https://github.com/iotplanet/jt-808-simulator/releases
    - theme: alt
      text: 全部文档
      link: /README
features:
  - title: 连接第一台终端
    details: 已有平台可直接连接，也可以用 Xtream Codec 的 Dashboard 查看位置上报。
    link: /guide/first-terminal
    linkText: 跑通一次交互
  - title: 查看终端收发
    details: 找到一条位置上报和平台应答，手动发心跳，回看异常前后的报文。
    link: /workbench/observations
    linkText: 打开监控指南
  - title: 看懂首页仪表盘
    details: 用两个项目试一试，看看停止运行后，哪些数字会变。
    link: /workbench/dashboard
    linkText: 试用统计示例
  - title: 管理模拟项目
    details: 保存配置、同时运行多个项目，下载报告或恢复上次运行。
    link: /workbench/projects
    linkText: 查看项目操作
  - title: 编排自动化场景
    details: 从模板开始，让终端每 5 秒上报位置，每 30 秒发送心跳。
    link: /workbench/scenarios
    linkText: 打开场景指南
  - title: 查询协议消息
    details: 按消息 ID 或字段名搜索，点选字节，复制 JSON 和 Hex 示例。
    link: /protocol/messages
    linkText: 打开消息手册
  - title: 批量模拟终端
    details: 按版本与传输方式分配号段，预检配置并解读统计结果。
    link: /workbench/load-testing
    linkText: 查看混合模拟
  - title: 部署 Web 工作台
    details: 让服务器执行任务，在浏览器里管理项目和查看报文。
    link: /operations/web
    linkText: 查看部署步骤
  - title: 使用命令行
    details: 离线编解码、校验固定样本，或在脚本里运行场景。
    link: /workbench/cli
    linkText: 查询 CLI 命令
---

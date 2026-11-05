# 当前浏览器验收入口

账号和项目工作台的入口为 `tests/projects/workbench.spec.ts`。默认的 `playwright.config.ts`、真实交互的 `playwright.live.config.ts` 均执行该套用例；`playwright.performance.config.ts` 从中选择百终端响应、草稿隔离、延迟报文和万段历史分页用例。使用的是生产前端、本项目 TCP/UDP mock 和独立工作区。

```sh
cargo build -p jt808-web -p jt808-cli --locked
cargo build -p jt808-scenario --example mock_platform --locked
pnpm build
pnpm exec playwright install chromium
pnpm exec playwright test -c playwright.projects.config.ts
```

默认使用 Playwright Chromium，也可通过 `JT808_CHROME` 指定已有浏览器的可执行文件路径。

`tests/ui`、`tests/live`、`tests/performance` 中的旧文件保留作上一版共享工作区的历史验证源码。它们调用已被账号/项目接口替代的共享密码及全局 task API，当前配置不会收集它们；不要直接指定旧文件执行，也不要把旧记录的性能数字作为当前版本结果。相关新语义由当前项目浏览器用例、宿主/传输单测及真实进程测试覆盖。旧的其他物理电脑待验收项仍保持未完成。

当前原始证据输出到被 Git 忽略的 `artifacts/validation` 和 `artifacts/ui`，可复核的执行记录放在 `docs/validation/project-workbench.md`。实时时钟长跑使用 `scripts/project-soak.py`，详见 `docs/project-soak.md`。

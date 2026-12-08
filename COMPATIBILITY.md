# Compatibility

Paseo Skins 通过运行时 DOM 与 CDP target 能力判断兼容性，不只比较应用版本号。版本号用于记录证据和定位回归，不作为“应该能用”的替代证明。

| Paseo | Platform | Last checked | Evidence |
|---|---|---|---|
| 0.20.1 | Windows x64, fork `windows-support` at `a6c6487` (skin version 19) | 2026-12-09 | Live `doctor --json` and `status --json` passed over CDP `127.0.0.1:9224` (Chrome/152.0.7977.76, one renderer at `paseo://app/sessions`, Guardian watcher active, no problems) with the greenhouse theme. `verify --screenshot` passed: `#root` visible, overlay `pointer-events: none`, style present, no horizontal overflow; the screenshot was checked by eye. Live `reset` with the watcher still running restored the native renderer (no skin global, overlay or style; `#root` visible). A CDP `Page.reload` then let the watcher inject version 19 again and `verify` passed. Only these commands were run on this version: no renderer audit, Guardian restart or `npm run check` in this check. |
| 0.13.0 | Windows x64, fork `windows-support` at `4627e7c` (skin version 19) | 2026-10-26 | Live `doctor`/`status`/`verify --theme` passed with the greenhouse theme over the native ghostty theme. `audit:renderer --cold-inject` passed 21 pages and 5 hover checks; the user had hidden the Schedules sidebar entry (`sidebarNavItems` `visible: false`), so the audit reached `/schedules` through the Command Center and listed that hover as `hidden-by-preference`. After a normal Paseo restart, Guardian stopped the old watcher on CDP loss and started a new one that injected skin version 19. Live `reset` restored the native renderer (no skin global, style, overlay or important inline colors; `#root` visible); a renderer reload let the new watcher's reload hook inject version 19 again and `verify --theme` passed. Local `release:check` passed with 160 automated tests; [GitHub CI](https://github.com/turtleziv/paseo-skins/actions/runs/40281950681) passed all five jobs, including Windows Node 22/24. The audit needs a visible window: while Paseo was minimized, `requestAnimationFrame` did not fire and skin fixes never applied. |
| 0.10.3 | Windows x64, fork `windows-support` at `bc6dc7a` | 2026-10-06 | Isolated `doctor`/`status`/`inject`/`verify`/`reset`; Guardian restored the theme after Paseo restart and switched theme with one watcher; 21-page/5-hover renderer audit passed. After reboot, the hidden task started at user login with no Node window. Explorer launched Paseo, the watcher injected the greenhouse theme, and live `verify --theme` passed. After Paseo closed, Guardian stopped the watcher, stayed running, and its idle log grew by 0 bytes over 8 seconds. External termination of the production Guardian Node produced launcher exit -1 and a restart after 1 second; the new child under the same hidden launcher injected the greenhouse theme into isolated Paseo, and `verify --theme` passed. Isolated per-page cold injection passed 21 pages and 5 hover checks. After the CI-green commit was loaded, isolated Paseo again received the greenhouse theme with `verify --theme` passing, then closed with watcher inactive. Local `check` 129/129 and `release:check` passed; [GitHub CI](https://github.com/turtleziv/paseo-skins/actions/runs/37362302569) passed all five jobs, including Windows Node 22/24 and Node 24 `release:check`. |
| 0.5.0-beta.2 | macOS arm64 | 2026-08-20 | Live `status`, `verify`, 21-page/5-hover renderer audit, skin version 17, long diff counters with trailing workspace action, 101 automated tests |
| 0.3.0 | macOS arm64 | 2026-08-09 | Live `status` and `verify`, skin version 12, workspace/schedules/sessions/new SPA routes, workspace menu and hover-in/hover-out screenshots, 74 automated tests |

Windows WebP `create`／`inspect`、社区主题重复加载、`apply --persist`、Paseo 重开后自动恢复与配置还原，已在本地 `windows-support` 分支的 Windows x64 Paseo 0.10.3 隔离实例实测。fork commit [`73bf980`](https://github.com/turtleziv/paseo-skins/commit/73bf980f7a16232c364961d9a8ebcb7db64f114a) 的 [CI run 37476897961](https://github.com/turtleziv/paseo-skins/actions/runs/37476897961) 首轮 Windows Node 22 遇到既有 Guardian 测试的计时竞态，重跑失败 job 后五项 matrix 成功。该结果仅证明 fork commit；其他 Windows 电脑和新版本 Paseo 仍需单独验证。

此前 macOS 兼容审计使用本机 Paseo `0.5.0-beta.2` 与回环 CDP `127.0.0.1:9224`。新版 workspace 行使用 `sidebar-workspace-trailing-scrim`，主题隐藏该原生遮罩并为统计区预留 24px；真实 `+27.5k/-17.4k` 行在 hover 后与更多按钮的横向重叠为 0px，`auxiliaryLayerIssues` 与 `workspaceActionOverlaps` 均为空。renderer audit 覆盖 21 类页面和 5 类 hover，原路径与侧栏滚动位置完整恢复。

0.9.0 发布审计使用本机正在运行的 Paseo 0.3.0 与回环 CDP `127.0.0.1:9224`。真实 renderer 验证确认 `#root` 可见、overlay 不接收指针、无横向溢出、浅色主题使用 `color-scheme: light`；workspace、计划、历史、新建页分别同步到 `workspace`、`utility`、`utility`、`home`。非选中 workspace 行的背景在 hover 前后均为透明，hover 中为主题主色 10%，三种状态都没有残留内联背景。

## Runtime contract

- App bundle identifier：`sh.paseo.desktop`
- Renderer target：`paseo://app/`
- Required native root：`#root` 必须存在且保持可见
- Injection lifecycle：单一 scene overlay、单一 style、幂等更新和完整 `destroy`
- Theme marker：`window.__PASEO_STAGE_BLACK_GOLD_SKIN__`
- CDP：指定端口、page target、回环 WebSocket，拒绝凭据、query、fragment 和非 page endpoint
- Restore：注销 reload hook，再移除 observer、overlay、style 和动态内联样式

## After a Paseo update

1. 先运行 `paseo-skin doctor --json` 和 `paseo-skin status --json`。
2. 在独立窗口检查首页、普通 workspace、设置/搜索和弹窗。
3. 运行 `paseo-skin verify --screenshot <absolute-path>`。
4. 停止 watcher，运行 `paseo-skin reset`，确认原生 UI 恢复。
5. 只有上述证据全部通过，才更新本表的版本和日期。

Windows 真机证据仅适用于 `windows-support` 分支和 Paseo 0.10.3、0.13.0、0.20.1（0.13.0 与 0.20.1 只验了上表所列项目）。独立任务中，Task Scheduler 的 `RestartOnFailure` 设置没有在非零退出后触发重启；本分支改由隐藏启动器在 Node 非零退出后重试，并已在正式 Guardian Node 遭外部终止后验证。逐页冷注入已在隔离的双 workspace profile 上验证，详见 `docs/RENDERER_STYLE_SAFETY.md`。各 commit 的 GitHub Actions 结果须分别核对，本机测试不能代替云端收据。隐藏启动器或排程本身遭外部终止后的恢复未验证。本分支不向上游提交 PR：上游公开网站与上游 Agent Skill 不含 Windows 流程，Windows 使用者须依本分支 README 与 `skills/paseo-skins/SKILL.md` 中指向本 fork 的命令；Linux 和 Intel Mac 当前均未声明支持。

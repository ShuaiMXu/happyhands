<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="public/brand/happyhands-logo-paper.png">
    <img src="public/brand/happyhands-logo-ink.png" alt="HappyHands" width="340">
  </picture>
</p>

<h3 align="center">让编码 Agent 找出用户卡在哪一步</h3>

<p align="center">给出预览地址和一项任务，在本地审查界面。先看截图，再决定改哪里。</p>

<p align="center">
  <a href="https://happyhands.cc"><img alt="Website" src="https://img.shields.io/badge/website-happyhands.cc-202020?style=flat"></a>
  <a href="https://github.com/ShuaiMXu/happyhands/releases/tag/v1.1.2"><img alt="v1.1.2" src="https://img.shields.io/badge/release-v1.1.2-F79B60?style=flat"></a>
  <a href="https://github.com/ShuaiMXu/happyhands/stargazers"><img alt="GitHub stars" src="https://img.shields.io/github/stars/ShuaiMXu/happyhands?style=flat&amp;label=Stars&amp;color=202020"></a>
</p>

<p align="center">
  <a href="#安装">安装</a> · <a href="#第一次审查">第一次审查</a> · <a href="#接入你的编码-agent">接入 Agent</a> · <a href="README.md">English</a>
</p>

https://github.com/user-attachments/assets/19607c8f-3fb4-4db5-826e-ff664980dbce

<sub>37 秒看 HappyHands · 选取设计参考、预览深浅主题、检查手机布局。片中包含早期工作台画面。</sub>

**[官网接入页案例](https://github.com/ShuaiMXu/happyhands-site/pull/73)** · 用户填好项目目录后，页面仍提示目录缺失。修复后，旧报错会消失，按 Tab 键也能聚焦到下一步按钮。

## 安装

### 本地候选版 1.2.0-rc.5

**日常 UI 检查只需一个命令。** 在轻量包目录运行，换成本机预览地址和组件选择器。省略 `--target` 可查看当前页面。需要 Node.js 22.15+ 和 Chrome，使用 Edge 时加 `--browser msedge`。

```sh
npx --yes --package=./happyhands-ui-1.2.0-rc.5.tgz happyhands ui --url http://127.0.0.1:3000/ --target "#gallery"
```

打开返回的 `report.html` 看桌面和手机原图。需要验证弹窗时，把 `--target "#gallery"` 换为 `--trigger "#open-photo" --dialog "#reader" --image "figure img"`。只指定已确认安全的本地弹窗按钮，工具会分别测试 Esc 和关闭键，检查焦点、返回位置和图片裁切。

使用 shadcn/ui 时，追加 `--project ./app --component dialog` 可读取 `components.json`、UI 别名及本地组件候选。仅在可信项目中使用 `--component @shadcn/dialog`，未定位本地候选时会加载该项目已安装的[官方注册表 SDK](https://ui.shadcn.com/docs/registry/api-reference)，按样式和组件名在线查询。命令不会安装组件。请核对实际导入和主题文件，在报告里展开查看弹窗各部分与触发按钮的样式。

只问问题时看到证据即可结束。已授权修改时，按项目现有组件和样式做最小改动，沿用同一预览地址和参数，加 `--before 首次结果目录` 对照一次。命令只读取证据，不自动改源码、调用模型或代替人判断设计。

需要安装为 Skill 时，在压缩包目录运行 `npx --yes --package=./happyhands-ui-1.2.0-rc.5.tgz happyhands install --destination ./happyhands-ui`。涉及共享组件的多处使用、写入或独立复核时，使用[完整流程](docs/architecture.md)。原有完整包 `happyhands-lite` 和历史运行记录继续受支持。

<details><summary>完整包按需安装</summary>

```sh
npx --yes --package=./happyhands-lite-1.2.0-rc.5.tgz happyhands install --destination ./happyhands-full
```

</details>

### 已发布的稳定版 1.1.2

在要审查的项目目录里，用 Node.js 22.15+ 和 npm 安装轻量 Skill。默认安装到当前用户的 Codex 目录。

```sh
npx --yes --package=https://github.com/ShuaiMXu/happyhands/releases/download/v1.1.2/happyhands-lite-1.1.2.tgz happyhands install
```

升级时加 `--destination PATH` 安装到新目录，核对后再切换。旧版会保留。

[安装指南](docs/lightweight.md) · [从源码运行](#从源码运行) · [v1.1.2 发布说明](https://github.com/ShuaiMXu/happyhands/releases/tag/v1.1.2)

## 第一次审查

先启动你的产品预览，准备好 Git、Chrome 或 Edge，以及能读取截图的模型。v1.1.2 已移除旧工作台和本地服务，已有的审查记录仍保留在本机。

把下面的地址和任务换成你的实际场景，发给项目里的编码 Agent。

```text
用 $happyhands 审查 http://127.0.0.1:3000/ 的项目设置页。
只用键盘，留空项目目录并尝试继续，再填入有效目录。
此时报错是否消失？能否继续下一步？
在桌面和手机宽度下检查，列出操作步骤和没测到的状态。
给我原图和 report.html 的路径。先不要改代码。
```

用浏览器打开 `report.html`。如果确认旧报错仍在，可以把修改限定在这一处。

```text
只修复填入有效目录后仍显示旧报错的问题，复用现有表单组件。
在隔离的 Git 工作区里修改，重走相同步骤。
给我前后截图、测试结果和独立复核意见。
由我决定是否接受。不要提交、合并或发布。
```

<details>
<summary>已经安装轻量 Skill，如何查看进度和报告？</summary>

用安装输出中的 `command` 作为命令前缀。以下示例适用于 macOS 或 Linux 上的默认 Codex 路径。将 `RUN` 换成 Agent 返回的运行目录。

```sh
node ~/.codex/skills/happyhands/bin/happyhands.mjs next --run "RUN"
node ~/.codex/skills/happyhands/bin/happyhands.mjs report --run "RUN"
```

</details>

## 工作方式

- **判断是否要改。** 每个缺陷都要能复现，说明对任务的影响，并引用具体的评审依据。审美偏好和明确提出的新需求会与观察到的缺陷分开记录。没有证据支持的缺陷，也没有额外需求时，审查到报告为止。
- **按项目规范修改。** 确认范围后，Agent 使用项目自己的设计系统、组件和已批准的规则。可按需从[官网](https://happyhands.cc)选取 Design.md、设计系统或组件作为参考。选取参考不会安装组件。
- **对照结果。** 独立复核者检查同一操作在相同视口下的前后原图。报告保留失败记录和缺失证据。由你决定接受或拒绝，`judge` 记录这项决定。

[问题判定规则](docs/finding-admission-policy.md) · [导出前后对比](docs/harness.md#export-a-pixel-preserving-comparison) · [完整流程与命令](docs/harness.md)

## 接入你的编码 Agent

| 工具 | 安装与使用 |
| --- | --- |
| Codex CLI | 默认安装到 `~/.codex/skills/happyhands`，设置了 `CODEX_HOME` 时使用该目录下的 `skills/happyhands`。 |
| Claude Code | 安装时加 `--agent claude-code`。执行、诊断或复核时也可单独选择此适配器。 |
| DeepSeek Harness | 安装时加 `--agent dsh`。可用 `--agent self` 执行修改，截图复核另需视觉模型。见 [DSH 指南](docs/dsh.zh-CN.md)。 |
| Cursor、Kimi Code、WorkBuddy 等 | 有终端、仓库和浏览器权限时，按 `next` 提示操作。可用 `--agent self` 修改并用 `execute-finish` 记录结果，或[注册适配器](skills/happyhands/references/agent-adapters.md)。 |

截图诊断与复核可使用已登录的 Codex CLI、Claude Code 或[已配置的视觉模型 API](skills/happyhands/references/agent-adapters.md)。请在独立于修改者的会话里复核。

仅安装到当前项目时加 `--scope project`。Codex 和 DSH 使用 `.agents/skills/happyhands`，Claude Code 使用 `.claude/skills/happyhands`。如果 Agent 没找到 Skill，把安装输出中 `directory` 下的 `SKILL.md` 路径发给它。

## 范围与限制

**数据与费用** · 轻量版默认将记录保存在 `~/.happyhands/runs`，源码版使用 `.harness/runs`。模型步骤会把选中的截图和上下文发送给配置的服务，可能产生费用。报告可能包含原图，分享前请检查敏感信息。[本地运行与证据隐私](docs/local-workbench.md)

**减少重复调用** · 给 `model-review` 加上 `--preflight-only true`，就能在调用模型前检查图片和调用计划。诊断中断后，若原图、方法、任务和模型环境一致，可在同一次运行里[重试未完成的批次](docs/harness.md#task-specific-experience-orchestration)。

**验证范围** · v1.1.2 在 Windows、Ubuntu 和 macOS 上验证了安装。工程回归使用模拟响应，未测真实调用成本。手机宽度采集不能替代真机验证。未实际操作的页面和状态仍属未验证范围。[后续验证计划](docs/next-steps.md)

## 从源码运行

需要 Git、Node.js 22.15+ 和 pnpm 11.19.0。先启动目标项目的预览，再替换下方的仓库路径、地址和任务。

```sh
git clone https://github.com/ShuaiMXu/happyhands.git
cd happyhands
pnpm install --frozen-lockfile
pnpm harness quickstart --repo "/path/to/product" --url http://127.0.0.1:3000/ --task "找到项目目录输入框"
```

`quickstart` 只采集初始页面的桌面和手机视口。使用 Edge 时加 `--browser msedge`。确认输出中的 `capture.status` 为 `captured`，用 `run` 的实际路径替换下面的 `RUN`。

```sh
pnpm harness next --run "RUN"
pnpm harness report --run "RUN"
```

`next` 列出下一步，`report` 生成当前阶段的 HTML 报告。此时还没完成诊断。要验证第一次审查示例里的报错和恢复过程，请在[采集计划](docs/harness.md)里加入这些操作。

## 开发

```sh
pnpm design:check    # 校验设计方法与文档链接
pnpm test            # 单元与集成测试
pnpm test:browser    # 浏览器检查
pnpm regression      # 版本回归
pnpm build           # 构建轻量 Skill
```

[贡献指南](AGENTS.md) · [架构说明](docs/architecture.md) · [官网仓库](https://github.com/ShuaiMXu/happyhands-site) · [Issues](https://github.com/ShuaiMXu/happyhands/issues)

<details>
<summary>Star 增长</summary>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/readme/star-history-dark.svg">
  <img src="assets/readme/star-history-light.svg" width="100%" alt="HappyHands GitHub 累计 Star 增长、每周趋势与快照日期">
</picture>

GitHub Actions 每日刷新。图表按自然周汇总，实时数量见页首。

</details>

HappyHands 原始代码采用 [MIT 许可](LICENSE)。随包分发的第三方代码和依赖沿用各自许可，见[第三方声明](THIRD_PARTY_NOTICES.md)。

# 本地运行与证据隐私

HappyHands 现在通过 [CLI](harness.md) 和[轻量 Skill](lightweight.md) 运行。官网由 [happyhands-site](https://github.com/ShuaiMXu/happyhands-site) 独立维护。若需查阅旧工作台的设计与迁移记录，可查看[历史版本 b03a2ad](https://github.com/ShuaiMXu/happyhands/blob/b03a2ad5df192f4cddc0e7e7453a50dfddf7f555/docs/local-workbench.md)。

## 查看一次评审

在 [HappyHands 源码目录](../README.zh-CN.md#从源码运行)中，把 `RUN` 替换为创建评审时打印的实际目录。轻量 Skill 用户可将下方的 `pnpm harness` 换成 `node /实际安装目录/bin/happyhands.mjs`。

```sh
pnpm harness next --run RUN
pnpm harness report --run RUN
```

`next` 给出当前步骤和缺失证据。`report` 默认在运行目录生成 `report.html`，可直接用浏览器打开。诊断结束时如果没有需要修复的问题，报告会说明本次范围。涉及视觉修复时，需要在隔离工作区重新采集相同状态、执行适用检查、独立复核，再由你判断是否接受。

## 数据存在哪里

- 轻量 Skill 默认把运行记录写到 `~/.happyhands/runs`，源码版默认写到 `.harness/runs`。创建运行时可以用 `--out` 指定目录。原始截图、日志和运行记录应留在本地，避免提交到产品仓库。
- 模型诊断和独立复核可能把所选图片、代码和任务上下文发送到配置的模型服务。采集前检查页面是否包含个人信息、令牌或客户资料，确认回放操作不会触发未经授权的真实交易或消息。
- HTML 报告可能内嵌原图。`export` 只复制允许的文件，排除 Git 工作区和 Agent 事件日志。分享报告或导出物前仍需检查截图、路径、网址和文字内容。
- Git 工作区隔离修改，执行前后会检查原仓库。外部命令、网络请求和模型服务仍按各自权限运行。人工验收只记录你对结果的判断，发布与部署需要另行操作。

# design-md 工程接入

用户提供的官网安装命令返回 HTTP 429，官网安装包未取得。工程实际安装的是公开源码 [nolly-studio/agent-skills](https://github.com/nolly-studio/agent-skills/tree/2008e7f671eb9f55989b73f9e33cbe06e74c428a/skills/design-md) 的 design-md v1.0.0，MIT 许可，固定提交 `2008e7f671eb9f55989b73f9e33cbe06e74c428a`。这不是对官网当前包字节或版本一致性的声明。

完整 SKILL、两个参考模板、许可证及文件哈希保留在 `.agents/skills/design-md/`，没有删减原文。portable frontend-design 从该包模板生成，添加来源版本标记；它优先服从项目 DESIGN.md，没有覆盖用户全局同名 skill。

根 [DESIGN.md](../DESIGN.md) 说明离线报告与被审项目设计规范的边界。`pnpm design:check` 校验固定来源、哈希、portable skill 原文、许可证和根文档链接。`pnpm build` 在校验后生成轻量包。

目标项目的 DESIGN.md 可在采集时进入[设计系统提取](reusable-design-system-extraction.md)，作为制定计划和独立复核的依据。观察到的规则需经项目负责人确认后才能进入已批准的设计基础。

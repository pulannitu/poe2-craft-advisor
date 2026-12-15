# PoE2 Craft Advisor 协作约定

## 分支流程

- `test` 是日常开发的基准和集成分支。新功能、修复及其他开发工作均从已同步的 `test` 创建 `feature/*` 分支，例如 `git switch -c feature/example test`。
- 在功能分支完成开发和测试。合并前检查来源分支、目标分支、工作区和测试结果，向用户报告验证情况。经用户明确授权后，将功能分支合入 `test`。
- `master` 保留稳定版本。只有 `test` 验证通过且用户明确授权后，才能将 `test` 合入 `master`。不得将功能分支直接合入 `master`。
- 本地合并和远程推送分别授权。未经用户明确授权，不推送、不创建合并请求、不发布。

## 项目与验证

项目维护国际服 PoE2 打造顾问。进入 [Skill 目录](skills/poe2-craft-advisor/) 后运行命令。使用 Git 和 Node.js 24.19.0 至 24.x。

- [SKILL.md](skills/poe2-craft-advisor/SKILL.md) 是使用入口。脚本位于 `scripts/`，测试位于 `tests/`。运行 `node scripts/advisor.mjs` 从标准输入读取 UTF-8 JSON，也可传入文件路径，详见[调用参考](skills/poe2-craft-advisor/references/commands.md)。
- 首次开发运行 `npm ci` 和 `npm run setup`。脚本或数据变更运行 `npm run typecheck` 和 `npm test`。完整回归需要按[更新说明](skills/poe2-craft-advisor/references/updates.md)准备历史来源，跳过的用例单独报告。涉及输入兼容性时复测 macOS 和 Windows。
- 版本、引擎和快照证据必须匹配。变更接口或快照格式时，同步更新调用示例、迁移与回退说明。不要提交 `.runtime/` 或 `node_modules/`。
- 提交前在仓库根目录检查 `git diff --cached` 和 `git diff --cached --check`，文档变更核对链接和命令示例。方案和验收证据分别保存在 `.agents/notes/` 与 `.agents/acceptance/`。

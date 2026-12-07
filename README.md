# PoE2 工艺顾问

国际服中文 Codex Skill，复用 POE2HTC 做装备和碑牌的概率、路线、预算与半成品估值。当前附带可复现的 0.5.0 引擎基准。

Skill 入口为 [SKILL.md](skills/poe2-craft-advisor/SKILL.md)。使用 Node 24.19.0 和 Git，在 Skill 目录执行以下命令：

```sh
cd skills/poe2-craft-advisor
npm run setup
echo '{"action":"probability","base":"戒指","level":82,"targets":[{"mod":"火抗","tier":"T1"}]}' | node scripts/advisor.mjs
```

本仓库通过 `.agents/skills/poe2-craft-advisor` 指向同一份 Skill。进入项目后可显式调用 `$poe2-craft-advisor`，也可让当前会话直接读取入口。开发验收使用 `npm ci`、`npm run typecheck` 和 `npm test`。安装后的固定样本测试支持离线运行。

# PoE2 工艺顾问

国际服中文 Codex Skill，复用 POE2HTC 做装备和碑牌的概率、路线、预算与半成品估值。当前附带可复现的 0.5.0 引擎基准。

开发、验证和安装都使用 `skills/poe2-craft-advisor/`。验证时可让 agent 直接读取包内的 [SKILL.md](skills/poe2-craft-advisor/SKILL.md)。安装时向目标 agent 的安装器指定这个子目录，或将整个子目录复制到该 agent 支持的技能目录。

准备 Git 和 Node 24（至少 24.19.0），在仓库根目录执行以下命令。

```sh
cd skills/poe2-craft-advisor
npm run setup
```

将以下内容以 UTF-8 保存为当前 Skill 目录下的 `request.json`，然后执行 `node scripts/advisor.mjs request.json`。此用法适用于 Windows PowerShell、cmd.exe 和 macOS 终端。

```json
{"action":"probability","base":"戒指","level":82,"targets":[{"mod":"火抗","tier":"T1"}]}
```

在 Skill 目录执行 `npm ci`、`npm run typecheck` 和 `npm test` 可完成开发校验。安装引擎后，固定样本测试支持离线运行。

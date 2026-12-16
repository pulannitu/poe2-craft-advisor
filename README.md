<h1 align="center">PoE2 Craft Advisor</h1>

<p align="center"><strong>《流放之路 2》装备与碑牌打造顾问</strong></p>

<p align="center">
  <a href="skills/poe2-craft-advisor/SKILL.md"><img src="https://img.shields.io/badge/Agent-Skill-48576a" alt="Agent Skill"></a>
  <a href="skills/poe2-craft-advisor/references/updates.md"><img src="https://img.shields.io/badge/PoE2-0.5.0_baseline-8a632e" alt="PoE2 数据基准 0.5.0"></a>
  <a href="skills/poe2-craft-advisor/package.json"><img src="https://img.shields.io/badge/Node.js-24.x-417e38" alt="Node.js 24.x"></a>
</p>

<p align="center"><strong>简体中文</strong> · <a href="README.en.md" lang="en">English</a>　|　<a href="#快速开始">快速开始</a> · <a href="skills/poe2-craft-advisor/references/commands.md">调用参考</a></p>

## 国际服 1.0 支持范围

使用 `reference` 查询 PoE2DB 物品说明，核对简中、繁中和英文名称。使用 `quote` 直接查询 poe.ninja 的同联盟材料价格并汇总 D、E。两个动作只需 Node.js 和对应网站的网络访问，已有安装无需切换快照。首批支持凋零法杖及其打造材料，详见[调用示例和清单](skills/poe2-craft-advisor/references/commands.md)。

运行 `npm run setup` 后，新安装可直接指定 `"version":"1.0.0"`。已有 1.0 安装按[迁移与回退说明](skills/poe2-craft-advisor/references/updates.md)用候选摘要切换。无版本、无已知联盟时默认快照保持不变。

新版支持白底与已有物品的普通加词缀概率、受限路线、预算和同联盟估值。概率分为模型已核验、估算和暂不可算。可达分母存在未知权重时不给数值。精华、完美精华、亵渎、符文及三类碑牌只支持查询。详见[命令与示例](skills/poe2-craft-advisor/references/commands.md)。

## 历史 0.5.0 功能

PoE2 Craft Advisor 基于 [POE2HTC](https://github.com/Dboire9/POE2_HTC) 的打造引擎。POE2HTC 负责计算词缀命中率和搜索打造路线。你可以把游戏里复制的物品贴给 Agent，顾问会解析已有词缀，并结合你的目标、预算和联盟行情，比较下一步怎么做、预计要花多少通货。

- **装备打造**　查询底材在指定物等下可出的词缀与阶级，从白底或已有装备出发，比较单步命中率、期望通货消耗和预算内完成的概率。
- **碑牌打造**　为目标词缀组合比较打造策略，查看后续投入和停手条件。
- **半成品估值**　估算回本价，用同联盟的可比挂单或成交记录衡量继续加工的收益。成本统一折算为崇高石。

## 快速开始

需要 Git 和 Node.js 24（24.19.0 或更高的 24.x 版本）。

1. 将 [poe2-craft-advisor](skills/poe2-craft-advisor/) 整个目录安装到 Agent 的技能目录。使用安装器时，选择仓库中的这个子目录。
2. 在安装目录运行 `npm run setup` 下载并校验三个固定引擎。之后普通查询和单步概率可离线使用。
3. 向 Agent 提问。例如：

   > 用国际服 1.0 数据，物等 82 的白戒指，用一颗普通蜕变石点出 T1 火抗的概率是多少？

单次约 **0.64%（估算）**。分母包含参考社区和历史表确认的权重 1。已有装备可在游戏内按 `Ctrl+C` 复制物品并贴进对话。涉及价格时请一并给出国际服交易联盟。

## 命令行示例

也可以直接调用脚本。在仓库根目录执行：

```sh
cd skills/poe2-craft-advisor
npm run setup
```

将以下请求以 UTF-8 保存为当前目录的 `request.json`：

```json
{
  "action": "probability",
  "version": "1.0.0",
  "base": "戒指",
  "level": 82,
  "currency": "transmute",
  "targets": [{ "mod": "火抗", "tier": "T1" }]
}
```

```sh
node scripts/advisor.mjs request.json
```

返回的 `total` 约为 `0.00638549`，即上例的单次命中率。比较不同赛季的结果时，检查输出中的游戏数据版本、交易联盟和行情采样日期。游戏数据与行情分别更新，具体流程见[版本导入说明](skills/poe2-craft-advisor/references/updates.md)。

## 本地开发

在已完成引擎初始化的技能目录安装开发依赖，并运行类型检查与测试：

```sh
npm ci
npm run typecheck
npm test
```

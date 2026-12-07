# 调用参考

在 Skill 目录运行。Windows PowerShell 和 cmd.exe 用户可将下面的内容以 UTF-8 保存为 `request.json`，然后运行 `node scripts/advisor.mjs "request.json"`。文件名含空格时保留双引号。

```json
{"action":"lookup","base":"戒指","level":81,"mod":"火抗"}
```

以下是适用于 macOS 或 Linux 的 shell 管道示例，安装引擎后可离线复核。

```sh
echo '{"action":"lookup","base":"戒指","level":81,"mod":"火抗"}' | node scripts/advisor.mjs
echo '{"action":"probability","base":"戒指","level":82,"targets":[{"mod":"火抗","tier":"T1"}]}' | node scripts/advisor.mjs
echo '{"action":"plan","base":"戒指","level":82,"rarity":"magic","affixes":[{"mod":"生命","tier":"T1","fractured":true}],"targets":["生命","火抗"],"league":"Forbidden Rites","basePrice":3,"budget":25,"offline":true}' | node scripts/advisor.mjs
echo '{"action":"tablet","base":"祭祀碑牌","level":82,"targets":["怪群大小","祭祀贡品"],"league":"Forbidden Rites","basePrice":1,"offline":true}' | node scripts/advisor.mjs
```

`region` 默认为 `international`。`version` 省略时用当前已启用的游戏快照，初始为 0.5.0。`base` 接受池 ID、具体英文底材或常用中文别名。`level` 是物等。查询不传 `mod` 可列出整个池，输出的 `meetsLevel` 仅表示达到物等门槛，具体操作还受来源、互斥组和槽位影响。

`text` 接受完整的 Ctrl+C 或高级复制文本。中文解析覆盖常用头部、部分底材及属性行；不确定的输入会返回候选。也可以传 `rarity`（normal、magic、rare）和 `affixes`，每项含 `mod`、实际 `tier`，可附 `fractured` 和 `desecrated`。已有多阶词缀必须给实际阶级。`targets` 中的阶级表示该阶或更好，省略表示任意阶。单次加词缀概率可指定 `currency` 为 transmute、augment、regal 或 exalt，以及 `orbTier` 为 base、greater 或 perfect。

成本以崇高石等价表示。`league` 传具体交易联盟英文名，示例联盟仅对应固定测试快照。`exclude` 为不能使用的通货或预兆价格键数组。`maxMillis` 为单次求解的搜索预算，默认 2000 毫秒。预算概率只计通货；单次成功率、反复重试的期望通货成本、预算内完成概率有不同含义。`basePrice` 是每次重开取得相同起始物品的价格，包括已持有装备的同等替代品。缺少它时仅报告材料成本。自适应碑牌的 `remainingCost` 包含后续重开的成本，`breakEven` 另加第一张碑牌。固定路线与自适应策略分别计算。

如果玩家说“普通崇高按 1，强效崇高按 3 算”，传 `"overrides":{"prices":{"exalt":1,"exalt_greater":3}}`。按上游键区分 `prices`、`omens`、`bones`；单次覆盖不写回缓存。`offline:true` 优先使用同联盟缓存，再使用同联盟固定历史快照。上游行情的估算或沿用旧价说明见输出 `market.caveat`。

比较不同半成品时，将相同联盟、历史快照选项等放在外层。每份装备报价记录区服、联盟、崇高石单位、日期、来源及依据。以下是演示输入，其中的金额和报价均为示例。

```json
{
  "action": "compare",
  "league": "Forbidden Rites",
  "offline": true,
  "candidates": [
    {
      "name": "带生命的戒指",
      "base": "戒指", "level": 82, "targets": ["生命"], "basePrice": 1,
      "sale": {
        "region": "international", "league": "Forbidden Rites", "unit": "exalt-equivalent",
        "kind": "listing", "value": 25, "at": "2026-12-06", "source": "玩家提供的同条件挂单"
      }
    },
    {
      "name": "带火抗的戒指",
      "base": "戒指", "level": 82, "targets": ["火抗"], "basePrice": 1
    }
  ]
}
```

`kind:sale` 用于实际成交；只有同时提供观察期 `windowHours` 和成交笔数 `soldCount`，才返回样本成交频次。评估成交速度还应考虑观察范围、同类库存与样本量。目标组合剩余槽位上界见 `valuation.openSlotsUpper`。对比继续加工与立即卖出时，分别运行当前与下一阶段估值，结合实际售价差额、增量投入和成功率决定停手。

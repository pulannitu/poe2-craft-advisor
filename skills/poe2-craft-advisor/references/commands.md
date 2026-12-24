# 调用参考

在 Skill 目录运行。Windows PowerShell 和 cmd.exe 用户可将下面的内容以 UTF-8 保存为 `request.json`，然后运行 `node scripts/advisor.mjs "request.json"`。文件名含空格时保留双引号。

## 物品资料与材料询价

使用 Node.js 24.19.0 至 24.x，在 Skill 目录将以下任一 JSON 保存为 UTF-8 文件，执行 `node scripts/advisor.mjs "请求 示例.json"`。这两个动作无需安装 POE2HTC。

```json
{"action":"reference","version":"1.0.0","item":"君王铁锭","refresh":true}
```

查看 `pages.cn.name`、`pages.tw.name`、`pages.us.name`，分别为君王之铁、君王鐵錠、Sovereign Iron。每页包含来源、抓取时间、效果、物品属性及使用说明。顶层 `matched`、`partial`、`missing` 表示身份核对范围，时效按各页 `status` 判断。未收录的英文名可以尝试准确的编年史物品页名，未知中文名请补英文，歧义查看 `candidates`。

```json
{"action":"quote","version":"1.0.0","league":"Conquerors of Wraeclast","items":[{"item":"君王鐵錠","quantity":2},{"item":"Perfect Exalted Orb","quantity":2}],"refresh":true}
```

仅支持当前国际服联盟 `Conquerors of Wraeclast` 或 `HC Conquerors of Wraeclast`。每批 1 至 50 行，每行数量为正安全整数。首批可查高階巫術精髓、三档崇高石、右旋提升之兆、九种印记材料（铁锭、皮革、金锭各三档）、古老的顎骨、領主之兆、深淵迴響之兆、光明之兆、剥离石、巧匠石及女巫阿桑德拉的智慧符文。凋零法杖可查资料，装备挂单不在材料交易所内。

查看 `lines` 的单价 `unitDivine`、行金额 `divine` 和 `exalted`、汇率 `rate`（每 D 折合的 E）、`url` 与 `fetchedAt`。抓取时间使用 UTC，非成交时间。`subtotal` 汇总有据可查的金额，有缺价或换算异常时 `total` 为 null，核对 `missing` 和 `warning`。结果是价格估算，`historical:true` 表示包含历史兜底报价。新增动作不接受原打造流程的价格覆盖，详见[缓存与回退](updates.md)。

## 国际服 1.0

按[版本导入说明](updates.md)准备数据。每个代码块为一次请求。新版 `pin` 以 `ccbfed8` 开头。

```json
{"action":"lookup","version":"1.0","base":"Wands","level":60,"mod":"全部法术技能等级"}
```

查看 `mods[0].side` 和标为 T1 的阶级。法杖此项为前缀 +3。法杖有元素限定，先核对实际底材，`Wands` 表示无限定的池。旧 ID 和中文名可同时使用，例如 `力量盾牌` 或 `Shields_str` 对应 `Tower_Shields`。实物名有多个候选时不要代选。

```json
{"action":"probability","version":"1.0.0","base":"力量胸甲","level":82,"currency":"transmute","targets":[{"mod":"生命","tier":"T1"}]}
```

单次 `total` 约为 0.00803213，即 0.8032%。可用 `currency` 指定蜕变 `transmute`、增幅 `augment`、富豪 `regal` 或崇高 `exalt`，`orbTier` 可选 `base`、`greater`、`perfect`。普通添加单步只接受一个目标，物品状态须允许该操作。省略版本时，Conquerors of Wraeclast 对应 1.0.0，Forbidden Rites 对应 0.5.0。两者均未指定时读取默认快照。

### 第三阶段的熔炉印记和精华循环

先用 `lookup` 确认装备、完整词缀 ID 和实际阶级。以下三个示例针对 `ccbfed8`。单步用 `marks` 指定牺牲项，双标给出两个不同 ID 和两个不同目标，按任意成功顺序计一次联合概率。物品须为未破裂的稀有装备，不能标记亵渎词缀。基础档最高物等 64，高阶与完美最低词缀等级为 35 和 50。揭示可能跨侧、可能重新出现被替换家族，属于上游假设。即使失败也会破裂并失去再次标记机会。

```json
{"action":"probability","version":"1.0.0","base":"Boots_str","level":82,"rarity":"rare","affixes":[{"mod":"Boots_str/Strength","tier":"T1"},{"mod":"Boots_str/FireResistance","tier":"T1"}],"currency":"forgemark","orbTier":"greater","marks":["Boots_str/Strength"],"targets":[{"mod":"Boots_str/IncreasedLife","tier":"T1"}]}
```

查看 `total`、`coverage.branches`、`materials` 和 `onSuccess`。这里的高阶护甲印记只替换力量，目标为 T1 生命，模型估算约 1.753%。`onSuccess` 是按目标最低合格阶级构造的命中状态。实际揭示后重新输入实物。

```json
{"action":"plan","version":"1.0.0","league":"Conquerors of Wraeclast","base":"Boots_str","level":82,"rarity":"rare","affixes":[{"mod":"Boots_str/Strength","tier":"T1"},{"mod":"Boots_str/FireResistance","tier":"T1"}],"mechanisms":["forgemark"],"replaceable":["Boots_str/Strength"],"targets":[{"mod":"Boots_str/IncreasedLife","tier":"T1"}],"budget":500,"offline":true,"overrides":{"prices":{"exalt":1},"forgemarks":{"hide_greater":3}}}
```

规划的 `mechanisms` 默认空，只允许普通添加。用 `replaceable` 逐个列出可牺牲的现有词缀 ID，未列出的都保留。示例手动报价按崇高计，联网时删除 `offline` 和 `overrides`。武器及箭袋、护甲及腰带、项链及戒指分别用 `iron`、`hide`、`gold`，高阶加 `_greater`，完美加 `_perfect`。每个标记付一份价格。用 `exclude` 禁用对应的 `forgemark`、`forgemark_greater`、`forgemark_perfect`。缺价查看 `market.invalidForgemarks` 与 `rejected`，单步概率不依赖价格。白底固定步骤不使用印记。

```json
{"action":"plan","level":82,"rarity":"rare","base":"Amulets","affixes":[{"mod":"Amulets/IncreasedLife","tier":"T1","fractured":true},{"mod":"Amulets/IncreasedMana","tier":"T1","fractured":true},{"mod":"Amulets/FireResistance","tier":"T1","fractured":false},{"mod":"Amulets/ColdResistance","tier":"T1","fractured":false},{"mod":"Amulets/LightningResistance","tier":"T1","fractured":false}],"targets":[{"mod":"Amulets/BaseSpirit","tier":"T1"}],"mechanisms":["essenceCycle"],"budget":46,"basePrice":2,"overrides":{"bones":{"collarbone":10},"omens":{"OmenofSinistralNecromancy":5},"prices":{"essence:perfect:Amulets/PerfectEssence_RunicWardPercent":3}},"version":"1.0.0","league":"Conquerors of Wraeclast","offline":true}
```

上例是两条破裂前缀的项链，目标为 T1 精魂。只考虑同侧唯一未破裂槽、只缺一个普通目标、该侧破裂数更多的稀有装备。空槽可先用普通骨材，已有杂词须授权替换。已亵渎时用结构化 `affixes` 标记实际的 `desecrated:true`，授权后先用指定合金或完美精华移除，再用定向预兆和普通骨材。已有多条破裂词缀逐项填写 `fractured:true`。确认新一轮实际亵渎词缀后再操作。古老骨材、随机属性精华、深渊印记、任意移除及未确认的特殊状态不进入循环。

- `finish` 可取 `any` 或 `rare`。前者允许魔法终态，后者只保留达标的稀有终态。检查 `finalRarity` 和 `search`。
- `repurchase` 假设失败后重购相同半成品。仅在可重购时参考该期望。不能把印记失败当作可以在同件装备重复尝试。
- `same-item` 的 `probability`、`firstCost` 是首轮数据，`retryProbability`、`retryCost` 是后续每轮数据。底材只计一次，预算只计能完整支付的通货轮次。上例按手动价首轮 10，重试 18，预算 46 能付三轮。仅有 `single-round` 时只看首轮，不推算长期总额。
- 使用机制或显式终点时，查看各条 `plans[].coverage` 及 `groups`。估值查看 `valuations`，比较查看 `rankings` 中的分组，如 `estimated/same-item`。使用 `compare` 时，机制上限、终点、行情、预算放在外层，每件候选单独填写 `replaceable`，候选只能缩小机制范围。组间不作统一排名。

### 已有物品与白底

```json
{"action":"probability","version":"1.0","base":"力量胸甲","level":82,"rarity":"magic","affixes":[{"mod":"火抗","tier":"T1","fractured":true}],"currency":"augment","targets":[{"mod":"生命","tier":"T1"}]}
```

普通增幅仅抽前缀，`coverage.numerator/denominator` 为 1000/54000。已有词缀要传实际阶级和破裂标记，也可改传完整 `text`。返回 `needs-item-confirmation` 时先核对 `unresolved`。

```json
{"action":"plan","version":"1.0","league":"Conquerors of Wraeclast","offline":true,"overrides":{"prices":{"transmute":1,"regal":1}},"base":"力量胸甲","level":82,"targets":["生命","护甲"],"basePrice":2,"budget":10}
```

以上是手动示例价。需要严格限制为基础通货时，用 `exclude` 排除已有行情中的其他键，例如 `transmute_greater`、`transmute_perfect`。两个前缀需要用富豪升级，两个异侧目标可用增幅。检查 `searchCurrencies`、`excludedMechanisms` 和 `search`。搜索仅覆盖有价且合法的普通添加。截断时仅报告已找到的候选和可行成本上界，禁止称为全局最优。

### 估值与比较

```json
{"action":"value","version":"1.0.0","base":"力量胸甲","level":82,"rarity":"magic","affixes":[{"mod":"火抗","tier":"T1","fractured":true}],"targets":[{"mod":"生命","tier":"T1"}],"league":"Conquerors of Wraeclast","basePrice":2,"budget":10,"sale":{"version":"1.0.0","region":"international","league":"Conquerors of Wraeclast","kind":"listing","unit":"exalt-equivalent","source":"示例挂单","value":200,"at":"2026-12-15T09:00:00+08:00"}}
```

`sale` 填同版本、同联盟的可比装备样本。挂单差价不代表成交利润。失败后重新取得同等起始物品，期望总成本为 `expectedCurrency + expectedAttempts × basePrice`。没有重购价只报通货费用，预算上下界只计通货。无成功缓存且断网时，可用 `overrides.prices` 完整提供路线所需通货价。

```json
{"action":"compare","version":"1.0","league":"Conquerors of Wraeclast","offline":true,"overrides":{"prices":{"transmute":1}},"exclude":["transmute_greater","transmute_perfect"],"level":82,"targets":["火抗"],"basePrice":2,"candidates":[{"name":"戒指","base":"Rings","sale":{"version":"1.0","league":"Conquerors of Wraeclast","region":"international","unit":"exalt-equivalent","kind":"listing","source":"示例挂单","at":"2026-12-15","value":50}},{"name":"胸甲","base":"力量胸甲"}]}
```

版本、行情和预算放外层。候选按输入顺序返回，`rankings.verified` 与 `rankings.estimated` 分列，`index` 从 0 起。无差价、未定价或不可计算的项不排名。戒指施法速度权重 1 有社区和历史对应项，涉及该分母时标估算。82 级弓含四个未知阶级，普通蜕变只给原因。以实际 `coverage` 为准。

### 特殊来源查询

```json
{"action":"lookup","version":"1.0","level":82,"base":"Body_Armours_dex_int","rune":"medveds-tending","mod":"Rune_soul_BaseLocalDefencesAndLife"}
```

不传 `rune` 时可查 `availableRunes`、普通、精华、完美精华和亵渎词缀。指定符文仅列该组，`variant` 为原始序号。精华看 `essences` 的名称和等级，确定性权重 0 不代表成功率。碑牌可用 `base` 为“祭祀碑牌”“神庙碑牌”或“监督者碑牌”的 `lookup`。除上述受限循环外，特殊来源仅用于查询，碑牌计算仍未开放。

## 历史 0.5.0

以下是适用于 macOS 或 Linux 的 shell 管道示例，安装引擎后可离线复核。

```sh
echo '{"action":"lookup","version":"0.5.0","base":"戒指","level":81,"mod":"火抗"}' | node scripts/advisor.mjs
echo '{"action":"probability","version":"0.5.0","base":"戒指","level":82,"targets":[{"mod":"火抗","tier":"T1"}]}' | node scripts/advisor.mjs
echo '{"action":"plan","base":"戒指","level":82,"rarity":"magic","affixes":[{"mod":"生命","tier":"T1","fractured":true}],"targets":["生命","火抗"],"league":"Forbidden Rites","basePrice":3,"budget":25,"offline":true}' | node scripts/advisor.mjs
echo '{"action":"tablet","base":"祭祀碑牌","level":82,"targets":["怪群大小","祭祀贡品"],"league":"Forbidden Rites","basePrice":1,"offline":true}' | node scripts/advisor.mjs
```

`region` 默认为 `international`。初始默认快照为 0.5.0。`base` 接受池 ID、具体英文底材或常用中文别名。`level` 是物等。查询不传 `mod` 可列出整个池，输出的 `meetsLevel` 仅表示达到物等门槛，具体操作还受来源、互斥组和槽位影响。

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

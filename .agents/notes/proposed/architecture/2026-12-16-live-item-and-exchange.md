# 国际服物品资料、中文名称核对与交易所询价

2026-12-16 · 已实施，Windows 验收阻塞 · 关联[现有 1.0 能力边界](2026-12-15-poe2-1.0-phase-2.md)

## 背景与目标

玩家拿到英文材料名后需要能在对应客户端搜索，也要能从材料清单查到同联盟的 D、E 成本。让安装 Skill 的用户在有网络的 Node.js 环境下直接完成两件事，无须额外的 AI 搜索工具。中文核对作为资料查询的一部分，支持简中、繁中和英文。

保持 POE2HTC 固定提交、当前快照、概率模型和原有估值路径不变。不执行安装、导入、切换或回滚快照。不推导新打造规则、抽取概率或重试期望，不查询稀有装备挂单，不做全站镜像或全量词缀翻译。

## 现状与只读验证

- [advisor.mjs](../../../../skills/poe2-craft-advisor/scripts/advisor.mjs) 的 advise 先选快照和加载引擎，再检查动作范围。当前本地第一阶段 1.0 限制为 lookup 和受限 probability。现有 items.mjs 的常用别名只服务本地匹配。
- prepare-patch.mjs 的 PoE2DB 页面用于版本准备。market.mjs 读取 POE2HTC 的 prices.json，校验联盟和补丁并缓存一小时。两者都没有面向玩家的实时单品资料与完整材料询价入口。
- 12 月 16 日只读请求返回 HTTP 200。[简中](https://poe2db.tw/cn/Sovereign_Iron)与[繁中](https://poe2db.tw/tw/Sovereign_Iron)同为 Metadata/Items/Currency/ConquerorsReforgeWeaponHigh，BaseType 分别为“君王之铁”和“君王鐵錠”。简繁转换会让用户搜错。英文为 Sovereign Iron，“君王铁锭”只作为输入别名。
- [交易所样本](https://poe.ninja/poe2/api/economy/exchange/current/overview?league=Conquerors%20of%20Wraeclast&type=Forgemarks)返回 core、items、lines。两表通过 sovereign-iron 关联。采样时单价 3.35 D，1 D 兑 193 E。实时价格会变，固定数值只用于测试。

## 接口与实现

在 Skill 目录沿用 Node.js 24 和 UTF-8 JSON。以下请求通过原有命令入口调用。

```json
{"action":"reference","version":"1.0.0","item":"君王铁锭","refresh":true}
```

```json
{"action":"quote","version":"1.0.0","league":"Conquerors of Wraeclast","items":[{"item":"君王鐵錠","quantity":2},{"item":"Perfect Exalted Orb","quantity":2}],"refresh":true}
```

1. 在 advise 完成地区和请求校验后，单独分发 reference 和 quote，不调用 snapshot、loadEngine 或优化器。仅接受当前国际服 1.0，询价必须明确受支持的交易联盟，按 runtime.mjs 校验版本和联盟，区分普通与硬核。拒绝历史请求套用实时数据。其余动作维持原有校验和联网行为。
2. scripts/item-catalog.mjs 维护首批已核实的英文名、简繁名、别名、PoE2DB 路径和物品标识、交易所分类与 ID。以本次凋零法杖流程为验收范围，覆盖底材、高阶法术精华、三档崇高石、右旋提升之兆、三档铁锭、古老的颚骨、领主之兆、深渊回响之兆、光明之兆、剥离石、工匠石、+1 法术智慧符文。名称先做 Unicode、大小写和空白规范化，精确匹配，歧义列候选。未收录的英文物品可用受限单段页面名查资料并核验身份，未知中文名返回未匹配并提示提供英文名。禁止按近似名称自动报价。
3. scripts/poe2db.mjs 只读获取 poe2db.tw 的 cn、tw、us 物品页，提取物品标识、英文和当地 BaseType、能明确归属该物品的效果及使用限制。逐页比对身份，标记缺字段、冲突及来源链接、读取时间。无法核实的字段留空，别名和缓存注明来源。网页内容只当数据，禁止执行脚本或把整页交给模型。响应注明为当前网页资料，不能用作指定补丁的权重证据。
4. scripts/poe-ninja.mjs 按联盟和分类合并 GET 请求，固定路径 /poe2/api/economy/exchange/current/overview。首批核实 Currency、Essences、Ritual、Abyss、Forgemarks、Runes。通过 items.id 和 lines.id 唯一关联，核对分类、名称与主币种，验证正数有限报价和汇率。统一 D 计价，用同批汇率折 E，汇率不一致时标记并保留可核实的原币报价。每行返回名称、数量、单价、小计、来源和时间，来源未报采样时间时仅写抓取时间。按未舍入值汇总，最后展示时再舍入。无交易所报价的蓝底、缺价、数据异常分列原因，返回已知小计和缺项，总价留空。用户明确只问材料时只汇总材料，禁止当作整把装备造价。
5. scripts/live-source.mjs 统一使用 Node 原生 fetch，固定 HTTPS 主机、路径和枚举分类。禁用重定向，拦截外部 URL、路径穿越和非法数量。仅发公共物品页路径、联盟和分类，不发送账号、截图或装备原文。建议每次至多 50 行、每行正安全整数、并发 3、单次 8 秒、每响应 4 MiB 上限。收到限流后停止该来源后续请求，遵守 Retry-After。超限、超时、非预期页面和结构变化均明确报错。
6. 新缓存独立存于 .runtime/live/，按来源、结构版本、语言与物品或联盟与分类隔离。校验后原子写入，防止并发旧响应覆盖新记录。资料缓存 24 小时，行情 1 小时。refresh 强制重取，offline 禁止联网，两者同传拒绝。失败仅返回同键可验证缓存并标记历史时间和失败原因，不冒充实时价。无缓存返回缺失，不混用旧价格表。查价不强制联网查三种语言，资料源故障不影响已核实 ID 的询价。
7. SKILL.md 指导按需调用。玩家问材料名称或用途时查资料，问实时价格时用 quote 强刷。中文回答优先展示玩家客户端用名，简繁不同则同时列出，未指定时以简中说明并保留繁中可搜索名。来源冲突或无报价时明确指出，不自行翻译成正式名。原 lookup 等动作仍可独立离线运行。

## 取舍、风险与回退

- 直接覆盖引擎词缀表和原行情入口可以减少调用次数，但网页缺少补丁证明，交易所也无法直接承担原估值契约。选择独立动作，代价是现有 plan 等动作不会自动使用新价格。
- 全站采集会增加站点负担和维护成本，纯简繁转换会损失地区名称。采用小型映射加按需核对，首版不保证所有中文物品都能反查。优先解析已验证结构，若必须新增运行依赖或扩大范围，先修订方案再评审。
- 第三方站点可能限流或改版，线上询价只能作为估算。单源异常只影响相应行或字段。回退时撤回新增动作及入口文档，忽略独立缓存即可，无快照、数据库或旧缓存迁移。

## 开发清单

已确认按首批范围一并实施三项能力，保留行情一小时和物品资料二十四小时缓存。从同步的 test 建立 feature/live-item-and-exchange 分支。

- [x] 1. 在 tests/live.test.mjs 与测试样本定义输入输出和站点最小样本。完成时能复现简繁异名、类别关联与缺价场景。
- [x] 2. 在 scripts/live-source.mjs 和 item-catalog.mjs 实现受限请求、缓存和映射。完成时通过离线、并发、超时、歧义及输入边界检查。
- [x] 3. 在 scripts/poe2db.mjs 实现资料核对。完成时首批物品均有身份核对记录，错页和缺译不误报。
- [x] 4. 在 scripts/poe-ninja.mjs 实现分类询价与换算。完成时同类只取一次，缺价不报全价。
- [x] 5. 在 advisor.mjs 分发两个动作，更新 SKILL.md、references/commands.md、references/updates.md 和受影响的中英文 README。完成时示例可运行，旧动作不新增网络请求。
- [ ] 6. 执行下列验收，记录结果至 .agents/acceptance/2026-12-16-live-item-and-exchange.md。必验通过后按约定移入 implemented/architecture 并更新引用。

第 6 项已完成 macOS 回归和在线核对，详见[验收报告](../../../acceptance/2026-12-16-live-item-and-exchange.md)。仅余 Windows 输入验收及通过后的归档。

## 验收方法

使用 Git、Node.js 24.19.0 至 24.x 和已准备开发依赖、历史来源的独立测试环境。在 skills/poe2-craft-advisor 下执行 `node --test tests/live.test.mjs`、`npm run typecheck`、`npm test`。自动化使用模拟网络、固定时间和临时缓存，检查现有运行目录未变。另按上述请求通过 `node scripts/advisor.mjs` 手动联网冒烟，保留时间与字段截图或输出摘要。真实站点波动无法由固定样本证明，网络不可用或缺少平台时标记阻塞，逐项报告跳过项。

| 场景 | 操作与预期 |
|---|---|
| 名称和效果 | 分别输入三个地区名称和旧别名，应指向同一标识，简中显示君王之铁。交换页面标识或删除字段，拒绝错配并标记缺失。 |
| 材料清单 | 固定样本输入两枚君王铁锭，应得 6.70 D、1293.10 E。加入同类材料验证去重，再加入蓝底只返回已知小计和缺项。 |
| 数据异常 | 模拟重复 ID、未知主币、零价格、无汇率、跨联盟、错版本、失效页面、429 和超时，核对逐项错误与缓存隔离。 |
| 缓存边界 | 模拟过期、强刷、断网、损坏、并发乱序。离线零请求，旧响应不覆盖新数据，历史结果明确标记。 |
| 输入与安全 | 输入负数、非整数、超限数量、路径和外部 URL，模拟重定向或超大响应，确认拒绝且无不受信任请求。 |
| 回归和平台 | macOS 和 Windows 分别用 UTF-8 标准输入和中文路径文件运行示例。前后比较快照指针、lookup 的 pin 和原行情测试，结果应保持不变。 |

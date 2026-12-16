# 物品资料、中文名称与交易所询价验收

## 基本信息与前置条件

- 验收对象为 [Skill](../../skills/poe2-craft-advisor/SKILL.md) 的 reference、quote 和名称映射。对应[开发方案](../notes/proposed/architecture/2026-12-16-live-item-and-exchange.md)。
- feature/live-item-and-exchange 从本地与远程一致的 test 提交 05f9e02 创建。2026-12-16 16:09 至 16:13（北京时间）在 macOS 26.6 arm64、Node.js 24.19.0、Git、现有开发依赖和完整历史来源下验收。
- 自动化用[固定样本与模拟网络](../../skills/poe2-craft-advisor/tests/live.test.mjs)，每例临时缓存结束即清理。在线检查仅需公开 HTTPS 请求，无账号。现场调用保留正常的 .runtime/live/ 缓存，未提交缓存或抓取正文。未执行 setup、快照迁移或发布。

## 验收用例

| 编号 | 场景 | 操作步骤 | 预期结果 | 实际结果 | 状态 | 证据 |
|---|---|---|---|---|---|---|
| AT-01 | 三语资料 | 依次核对 16 个目录物品的 cn、tw、us 页 | 标识一致，效果对应卡片 | 48 个页面均匹配，均提取到效果 | 通过 | 在线记录 A |
| AT-02 | 别名与异常页面 | 输入旧别名、铁锭、缺译、标识错误和目录外英文页 | 返回核实名称、候选或明确缺失 | 简繁异名保留，铁锭给出 3 个候选，缺译 partial | 通过 | live.test.mjs 资料与缺译用例 |
| AT-03 | 材料与底材 | 运行[询价示例](../../skills/poe2-craft-advisor/references/commands.md)，再查 16 项 | 逐行有据，底材缺价时不报总额 | 15 种材料有价，底材在 missing，total 为 null | 通过 | 在线记录 B |
| AT-04 | 报价异常 | 重复 ID、错分类、无汇率、零价、跨分类汇率冲突 | 拒绝不可信整单换算 | 均无总价，冲突时保留 D 小计 | 通过 | live.test.mjs 交易所异常用例 |
| AT-05 | 缓存与并发 | 时钟推进至 1 小时和 24 小时，强刷、断网、离线、换联盟、损坏和旧请求迟到 | 到期重取，错误明确，数据隔离 | 过期重取、historical 兜底、硬核无普通缓存，较新价格保留 | 通过 | live.test.mjs 缓存及并发用例 |
| AT-06 | 访问边界 | 模拟超时、超限、跳转、429 和非法输入 | 限制来源与重试，非法请求零联网 | 所有断言通过 | 通过 | live.test.mjs 输入及限流用例 |
| AT-07 | macOS 输入 | 两个示例改为 offline，经带 BOM 标准输入与中文空格路径文件调用 | 两种输入等价 | 4 次调用结果逐对深比较相同 | 通过 | reference matched，quote 9.22 D |
| AT-08 | 快照与原功能 | 比较指针摘要与 lookup，执行全套回归 | 原选择和已有行为不变 | 摘要相同，旧版 pin 不变，41 项通过 | 通过 | 自动化记录 |
| AT-09 | Windows 输入 | Windows Node 24 的标准输入和带空格中文路径运行两个示例 | 与 macOS 同样正确解析 | 本机为 macOS，无已连接 Windows 环境，未执行 | 阻塞 | 需 Windows 节点与 Node 24.19.0 至 24.x |

## 在线记录

A. 以 [item-catalog.mjs](../../skills/poe2-craft-advisor/scripts/item-catalog.mjs) 遍历物品，用 reference 的页面解析器校验三语页面。再用文档示例从标准输入调用真实 CLI，君王铁锭在 08:09:39 UTC 返回 matched，标识 Metadata/Items/Currency/ConquerorsReforgeWeaponHigh。简中为君王之铁，繁中为君王鐵錠，英文为 Sovereign Iron。

B. 08:09 UTC 用 quote 强刷 Currency、Essences、Ritual、Abyss、Forgemarks、Runes。Conquerors of Wraeclast 抓取时汇率 193 E/D，君王之铁两枚 6.70 D、完美崇高石两枚 2.52 D，示例合计 9.22 D 或 1779.46 E。全部目录物品各一份的已知小计 18.163179 D，凋零法杖无材料价，整单总价留空。时间是抓取时间，数值为行情估算。

复用本次有效缓存，按玩家一次成功流程计入两份右旋提升、完美崇高石和君王铁锭，各一份高阶法术精华、古老的颚骨、领主之兆、深渊回响之兆、工匠石、智慧符文。9 行均为 cached，合计 14.064014 D，未计蓝底和重试。

## 自动化记录

在 skills/poe2-craft-advisor 运行以下检查。

| 命令 | 最终结果 |
|---|---|
| `npm run typecheck` | 通过，0 诊断 |
| `node --test tests/live.test.mjs` | 9 通过，0 失败，0 跳过 |
| `npm test` | 41 通过，0 失败，0 跳过，含原有 32 项 |
| `shasum -a 256 .runtime/snapshots/active.json` | 实施前后均为 1eace28615b3a6616545849180402f616f1becfc07a04e6e5ba4c15643da6c9d |

以 1.0.0、Withered Wand、82 级调用 lookup，pin 仍为 f2c3b1eff5a130fadd8ae1915a1d76f96a2211f6。早期分步检查发现目录外类型缺交易所字段和入口尚未分发新动作，已修正并重跑。

## 验收结论

**不通过。** macOS 上三项功能与本地回归通过。必验项 AT-09 因缺少 Windows 环境阻塞，保留提案，待完成跨平台验证后再更新结论。未合并、推送或发布。

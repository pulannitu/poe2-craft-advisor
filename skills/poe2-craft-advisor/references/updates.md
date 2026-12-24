# 游戏快照和行情更新

## 独立物品资料与交易所缓存

新增的 `reference` 与 `quote` 通过固定 HTTPS 来源读取 PoE2DB 物品页和 poe.ninja 的 PoE2 交易所分类。网络请求仅使用物品页名，或联盟和分类。必须能访问对应站点。仅支持当前国际服，网页字段不能充当历史版本证据。

`.runtime/live/` 独立保存核验数据，按结构版本、游戏版本和来源网址隔离。资料缓存 24 小时，行情缓存 1 小时。`refresh:true` 强制重新获取，但仍遵守限流。`offline:true` 只读已有缓存，两者不可同时开启。每项状态为 `fresh`（刚抓取）、`cached`（有效缓存）、`historical`（失败或离线时用旧值）、`missing`（缺失或不可信）。遇到错误检查对应来源的 `error` 和 `fetchedAt`。

沿用现有安装无需迁移。回退时停用这两个动作即可，原有快照和 `plan` 等使用的行情表保持独立。扩展名称时在 `scripts/item-catalog.mjs` 核对三语页面的 Metadata 和 BaseType，并核实交易所分类、名称及唯一 ID，再补充 `tests/live.test.mjs`。

在 Skill 目录使用 Git 和 Node.js 24.19.0 以上的 24.x。运行 `npm run setup` 校验并分别安装 [历史引擎](https://github.com/Dboire9/POE2_HTC/tree/743c79a3a614be06735ced430bbfde37cc30c1d0)、[第一阶段引擎](https://github.com/Dboire9/POE2_HTC/tree/f2c3b1eff5a130fadd8ae1915a1d76f96a2211f6) 、[第二阶段引擎](https://github.com/Dboire9/POE2_HTC/tree/1e0d0ba9a4275f0798fc9b8fad007483c557c152) 和 [第三阶段引擎](https://github.com/Dboire9/POE2_HTC/tree/ccbfed80ff82e2838b25d38e163915dc1c1dd833)。历史副本在 `.runtime/upstream`，其余副本按提交保存在 `.runtime/engines/`。引擎与原始数据仅在本地使用，授权信息见各自来源。

## 新装与已有安装

新装自动登记第三阶段显式 1.0 的 58 个上游池。无需抓取社区页面。没有版本和已知联盟的请求仍取原默认快照。重复安装或 `node scripts/prepare-patch.mjs --shipped` 会重新核对固定来源。输出的 `hash` 标识整份候选，`dataHash` 标识上游结构表。查看 `selected` 确认是否已选中，`supplement:true` 表示有可选的本地查询补充。

已有安装若显示 `selected:false`，请按以下顺序分别保存为 UTF-8 请求文件，使用 `node scripts/advisor.mjs "请求 示例.json"`。每次只提交一个对象。

1. 用 `{"action":"diff","version":"1.0.0"}` 对照历史基准，核对 `hash`，查看 `diff.tiers.variants` 的原始变体及范围。 另查 `diff.migration.before/after` 的提交、整份摘要、规则、池和实物名。
2. 确认切换时用 `{"action":"promote","version":"1.0.0","hash":"替换成此次输出的完整 hash"}`。不能使用 `dataHash`。切换前检查旧池与实物名覆盖。按[调用参考](commands.md)复查 `pin` 为 `ccbfed8` 开头。
3. 如需恢复，用 `{"action":"rollback","version":"1.0.0"}` 交换同版的当前与上一份选择。没有上一份时拒绝。无版本的 `rollback` 只操作默认指针。
4. `{"action":"disable","version":"1.0.0"}` 清除同版所有可达指针。重装只暂存，重新启用需明确选择。迁移前的指针备份位于 `.runtime/snapshots/pre-phase2.json`，请保留相应哈希文件。 首次从已有安装暂存第三阶段时另存 `pre-phase3.json`。保留旧引擎及备份引用的记录。若仅暂存则无需回退。已切换时优先同版回退，核对原 pin 及样例后再回退代码。没有上个选择时可停用并重新准备可信旧候选。

## 可选的历史普通池补充

需要原 71 池交叉验算、16 个独有池或 5 个旧实物名时，使用同构建来源。以下是 2026-12-13 采集示例，新采集请换成实际日期。复跑相同缓存时沿用原日期，省略 `--download`。生成后再次运行 setup 并使用新摘要选择快照。

```sh
npm run setup
node --use-env-proxy scripts/prepare-patch.mjs 2026-12-13 --download
npm run setup
```

1. `--download` 只补齐缺失的来源。固定验证 [RePoE](https://repoe-fork.github.io/poe2/) 构建 1.0.0.2.8 的四份 SHA-256。地址更新后若摘要不符会中止。可用同构建的已存档原文件恢复 `.runtime/sources/repoe_{mods,base_items,mods_by_base,tags}.json`，勿改哈希跳过验证。社区页按实际页名放在 `.runtime/sources/poe2db/<页名>.html`。无 `--download` 时只读缓存，不要求社区页齐全。
2. 查看生成目录内的 `coverage.json`。它列出本地生成的普通池、来源摘要及无法匹配的原因。只有构建、来源和结构摘要一致的本地表才能补充查询。补充数据不参与新版概率计算。
3. `verified.json` 是本地导入请求，包含生成时的绝对路径，换目录后请重新生成。只有与已核验底材和完整词缀池摘要相同，且逐阶独立求和与固定引擎误差不超过 1e-9 的池，才会进入 `review.scopes`。其余池仅可查询。若要全部只查，将命令中的 `verified.json` 换成 `lookup.json`。两种请求均暂存候选，不切换默认。实际结果以导入返回的 `dataHash` 和查询的 `coverage` 为准。
4. 仅在重建第一阶段候选时执行 `node scripts/advisor.mjs .runtime/patches/1.0.0.2.8/verified.json`。显式版本按同版选择、默认指针、旧候选、上一份默认的顺序匹配。旧候选不会覆盖已选新版。

## 维护者验算与恢复

- `diff` 和 `import` 接受 `directory`、`source` 及可选的 `review`。例如把 `lookup.json` 的副本改为 `"action":"diff"` 可只比较 0.5.0 基准。留意换槽、家族、物等、范围和权重。旧特殊池不在新表内，差异中的移除项不能直接当作游戏删词缀。请勿在固定引擎副本上运行上游刷新脚本。
- 验算绑定 `dataHash`、`engineCommit`、`region` 和 `version`。记录 `rulesEvidence`、`weightsEvidence`、`regressionEvidence`。历史全功能快照还需要 `tabletEvidence`。每次读取复核内容与绑定，证据失效后不可继续计算。新范围需核实来源、单独评审和回归，不能只改布尔值。
- 历史导入仍默认激活，指定 `activate:false` 则只暂存。1.0 默认暂存，未完成默认版本的完整验收时禁止声明 `review.defaultVerified` 或请求 `activate:true`。已激活时 `{"action":"rollback"}` 恢复上一份及对应引擎。写锁冲突请稍后重试，确认没有写进程后才能清理强制退出留下的空 `write.lock`。

## 交易行情

本机缓存一小时，`refresh:true` 强刷，`offline:true` 只用同版同联盟历史缓存或手动价。1.0 不使用 0.5.0 的固定价。报告 `quoteDate`、`checkedAt`、`priceConfidence`、`estimated`、`caveat` 和 `overrides`。有未区分的推算材料时整张行情标估算，手动价只用于当前请求。价格不会改变概率等级或验算摘要。 印记价格只取本联盟的 `forgemarks` 分组。旧表缺失该组时仍能计算普通路线。交易所印记分类单独更新缓存版本，首次使用需联网。

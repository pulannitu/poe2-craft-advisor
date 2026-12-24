import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, rmdirSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { advise } from '../scripts/advisor.mjs';
import { market } from '../scripts/market.mjs';
import { auditStep } from '../scripts/coverage.mjs';
import { extendIndex, itemContext, modFor, modIds } from '../scripts/items.mjs';
import { prepareShipped as prepareGeneration } from '../scripts/prepare-patch.mjs';

/** 在给定测试目录登记第二阶段快照，保留本文件的历史断言。 */
function prepareShipped(dir) {
  return prepareGeneration(dir, 2);
}
import { inspect, manage, snapshot } from '../scripts/snapshots.mjs';
import { baselineDir, engineFor, json, league, loadEngine, publish, release, releasePin, runtime,
  shippedPin, verifyEngine } from '../scripts/runtime.mjs';

// 将指针、行情及故障注入隔离到临时目录，整个测试文件只读取已安装的上游来源。
const root = mkdtempSync(join(tmpdir(), '第二阶段 验算-'));
after(() => rmSync(root, { recursive: true, force: true }));
const version = release;
const dir = engineFor(version, true).directory;
const local = join(runtime, 'patches', '1.0.0.2.8');
const legacy = join(local, 'verified.json');
const real = { skip: !existsSync(legacy) && '需生成第一阶段来源' };
const staged = prepareShipped(root);
const { table, supplement } = snapshot(version, root);
const [engine, optimizer, costs] = await loadEngine(version, true);
const data = engine.indexPatch(table.mods, table.bases);
const price = json(join(dir, 'data/patches', version, 'prices.json'));
const request = { version, level: 82, base: '力量胸甲', action: 'probability',
  targets: [{ mod: '生命', tier: 'T1' }] };
const plan = { action: 'plan', league, offline: true, basePrice: 2, budget: 10,
  overrides: { prices: { transmute: 1, regal: 1, augment: 1, exalt: 1 } } };
const magic = { rarity: 'magic', affixes: [{ mod: '火抗', tier: 'T1', fractured: true }] };

/** 在受控目录执行给定参数，返回真实顾问响应。 */
function ask(options, store = root) {
  return advise({ ...request, ...options }, join(root, 'market'), store);
}

/** 校验模型数值与手算值，失败时显示差异。 */
function close(actual, expected) {
  assert.ok(Math.abs(actual - expected) <= 1e-9, actual + ' 与 ' + expected + ' 不符');
}

/** 验证三个提交并存、错误提交拒绝及默认值不变。 */
test('P2-01 引擎隔离及新装显式选版', () => {
  verifyEngine();
  verifyEngine(release);
  verifyEngine(release, true);
  assert.throws(() => verifyEngine(release, true, engineFor(release).directory), /提交不匹配/);
  assert.ok(staged.selected);
  assert.equal(snapshot(undefined, root).table.mods.patch, '0.5.0');
  assert.equal(snapshot(version, root).review.engineCommit, shippedPin);
});

/** 验证主表计数与确定性，错槽和错版都必须拒绝。 */
test('P2-02 重复准备及结构校验', () => {
  assert.deepEqual(prepareShipped(root), staged);
  const tiers = table.mods.mods.flatMap((m) => m.tiers);
  assert.deepEqual([table.bases.items.length, table.mods.mods.length, tiers.length,
    table.essences.essences.length], [58, 3140, 9905, 38]);
  assert.deepEqual(['inferred:', 'placeholder:'].map((s) => tiers.filter((t) =>
    t.weightSource?.startsWith(s)).length), [1008, 124]);
  const bad = structuredClone(table);
  bad.bases.patch = '0.5.0';
  assert.throws(() => inspect(bad), /版本/);
  bad.bases.patch = version;
  bad.bases.items[0].pools.normal.suffixes.push(bad.bases.items[0].pools.normal.prefixes.pop());
  assert.throws(() => inspect(bad), /槽位/);
});

/** 逐条对比原始符文变体与差异报告，同时验证普通池依旧严格。 */
test('P2-03 符文同名同物等不覆盖普通池', async () => {
  const input = { action: 'diff', version };
  const first = manage(input, root);
  assert.deepEqual(first, manage(input, root));
  assert.equal(first.hash, staged.hash);
  const variants = first.diff.tiers.variants;
  const runes = table.mods.mods.filter((m) => m.rune);
  assert.equal(runes.length, 410);
  assert.equal(new Set(variants.map((v) => v.id)).size, variants.length);
  assert.deepEqual(variants.map((v) => v.ranges), runes.flatMap((m) => m.tiers.map((t) => t.ranges)));
  const mod = runes[0];
  const q = { action: 'lookup', base: mod.id.split('/')[0], mod: mod.id };
  const row = (await ask({ ...q, rune: mod.rune })).mods[0];
  assert.deepEqual(row.tiers.map((t) => [t.name, t.ilvl, t.variant]), [["Medved's", 65, 1], ["Medved's", 65, 2]]);
  await assert.rejects(ask(q), /未知或歧义/);
  const bad = structuredClone(table);
  bad.mods.mods.find((m) => m.rune).rune = 'wrong';
  assert.throws(() => inspect(bad), /符文/);
  const normal = bad.mods.mods.find((m) => !m.rune && m.tiers.length > 1);
  normal.tiers[1].name = normal.tiers[0].name;
  assert.throws(() => inspect(bad), /阶级重复/);
});

/** 验证新装与已有安装通用的别名、槽位和歧义行为。 */
test('P2-04 新旧剑盾、法杖与手套', async () => {
  for (const [from, to] of Object.entries({ ...table.bases.renamedBases,
    One_Hand_Swords: 'OneHand_Swords', Two_Hand_Swords: 'TwoHand_Swords',
    力量盾牌: 'Tower_Shields', 单手剑: 'OneHand_Swords', 金戒指: 'Rings' })) {
    const row = await ask({ action: 'lookup', base: from });
    assert.equal(row.base, to);
  }
  await assert.rejects(ask({ action: 'lookup', base: '手套' }), /手套.*候选.*Gloves/);
  const wand = await ask({ action: 'lookup', base: 'Wands', mod: '全部法术技能等级' });
  assert.equal(wand.mods[0].side, 'prefix');
  assert.deepEqual(wand.mods[0].tiers.at(-1).ranges, [[3, 3]]);
  const glove = await ask({ action: 'lookup', base: '力量手套', mod: '暴击率' });
  assert.match(glove.mods[0].text, /Critical Hit Chance/);
});

/** 遍历全部历史普通池和词缀，补充表仅允许查询。 */
test('P2-04 历史 71 池与 1631 组普通词缀逐一可达', real, async () => {
  const indexed = engine.indexPatch(table.mods, table.bases);
  extendIndex(indexed, supplement, table.essences);
  assert.equal(indexed.localIds.size, 16);
  assert.equal(indexed.localNames.size, 5);
  let count = 0;
  for (const old of supplement.items) {
    const { base } = itemContext(engine, indexed, { base: old.id, level: 82 });
    for (const name of old.bases) assert.ok(base.bases.includes(name));
    for (const id of modIds(old)) {
      assert.ok(modFor(indexed, base, id));
      count++;
    }
  }
  assert.equal(count, 1631);
  for (const base of ['Claws', 'Crossbows_cannon', 'Clasped Sceptre']) {
    assert.ok((await ask({ action: 'lookup', base })).lookupOnly);
    await assert.rejects(ask({ base }), /只提供普通查询/);
  }
});

/** 使用独立的原始社区行作为分母，对新引擎的两种物等边界逐阶验算。 */
test('P2-05 原 16 池 4338 次社区行独立复算', real, async () => {
  const { parsePoe2dbHtml } = await import(pathToFileURL(join(dir, 'tools/refresh/poe2db.mjs')).href);
  const report = json(join(local, 'coverage.json'));
  let count = 0;
  assert.equal(report.scopes.length, 16);
  for (const scope of report.scopes) {
    const base = data.bases.get(scope.base);
    const page = report.coverage[base.id].page;
    const rows = parsePoe2dbHtml(readFileSync(join(runtime, 'sources/poe2db', page + '.html'), 'utf8')).normal;
    for (const id of Object.values(base.pools.normal).flat()) {
      const mod = data.mods.get(id);
      for (const [i, tier] of mod.tiers.entries()) {
        for (const level of [tier.ilvl, 100]) {
          const valid = rows.filter((r) => r.ilvl <= level);
          const names = new Set(mod.tiers.slice(i).map((t) => t.name));
          const hit = valid.filter((r) => r.type === mod.type && r.family === mod.family && names.has(r.name));
          const step = { currency: 'transmute', add: id, minTierIndex: i };
          const start = engine.whiteItem(base, level);
          const result = engine.evaluatePlanFrom(data, start, [step]);
          close(result.total, hit.reduce((n, r) => n + r.weight, 0) / valid.reduce((n, r) => n + r.weight, 0));
          assert.equal(auditStep({ engine, data }, start, step, result.total).confidence, 'verified');
          count++;
        }
      }
    }
  }
  assert.equal(count, 4338);
});

/** 对照物等门槛、普通分母及三个等级的通货下限。 */
test('P2-05 力量胸甲与十二种普通加词缀组合', async () => {
  await assert.rejects(ask({ level: 79 }), /物等/);
  const top = (await ask({ level: 80, action: 'lookup', mod: '生命' })).mods[0].tiers.at(-1);
  assert.deepEqual(top.ranges, [[225, 250]]);
  assert.ok(top.meetsLevel);
  close((await ask({})).total, 1000 / 124500);
  for (const currency of ['transmute', 'augment', 'regal', 'exalt']) {
    for (const orbTier of ['base', 'greater', 'perfect']) {
      const existing = currency === 'transmute' ? {} : currency === 'exalt' ? { ...magic, rarity: 'rare' } : magic;
      const r = await ask({ ...existing, currency, orbTier });
      assert.equal(r.coverage.confidence, 'verified');
      close(r.total, 1000 / r.coverage.denominator);
    }
  }
});

/** 按类型、家族、物等和阶名分别重读历史表及 PoE2DB 实际行。 */
test('P2-06 六组共 22 个权重 1 必须有双来源', real, async () => {
  const { parsePoe2dbHtml } = await import(pathToFileURL(join(dir, 'tools/refresh/poe2db.mjs')).href);
  const old = engine.loadPatch(baselineDir);
  const report = json(join(local, 'coverage.json'));
  let count = 0;
  for (const mod of table.mods.mods.filter((x) => x.source === 'normal' && !x.rune)) {
    const ones = mod.tiers.filter((t) => t.weight === 1 && !t.weightSource);
    if (!ones.length) continue;
    const page = report.coverage[mod.id.split('/')[0]].page;
    const rows = parsePoe2dbHtml(readFileSync(join(runtime, 'sources/poe2db', page + '.html'), 'utf8')).normal;
    for (const tier of ones) {
      assert.equal(rows.filter((r) => r.type === mod.type && r.family === mod.family &&
        r.ilvl === tier.ilvl && r.name === tier.name && r.weight === 1).length, 1);
      assert.ok(old.mods.get(mod.id).tiers.some((t) => t.name === tier.name && t.ilvl === tier.ilvl && t.weight === 1));
      count++;
    }
  }
  assert.equal(count, 22);
});

/** 区分推算、未知与物等不可达的权重，未知分母不能返回数值。 */
test('P2-06/07 戒指、盾牌与弓的概率分级', async () => {
  const ring = await ask({ base: '戒指', targets: [{ mod: '火抗', tier: 'T1' }] });
  assert.equal(ring.coverage.confidence, 'estimated');
  assert.match(ring.coverage.weightSources.join(), /weight=1/);
  close(ring.total, 1000 / 156605);
  assert.equal((await ask({ base: '力量盾牌' })).coverage.confidence, 'estimated');
  const bow = { base: '弓', targets: ['LocalFireDamage'] };
  assert.equal((await ask({ ...bow, action: 'lookup' })).lookupOnly, true);
  await assert.rejects(ask({ exclude: ['transmute'] }), /已排除/);
  await assert.rejects(ask(bow), (err) => err.coverage.unknown.length === 4);
  await assert.rejects(ask({ ...plan, ...bow }), /未知权重/);
  assert.ok((await ask({ ...bow, level: 49 })).total > 0);
  await assert.rejects(ask({ targets: ['生命', '火抗'] }), /一个目标/);
});

/** 核验旧版冻结样本和新版同侧、异侧目标的合法第二步。 */
test('P2-08 冻结双前缀及 1.0 受限路线', async () => {
  const frozen = await import(pathToFileURL(join(dir, 'packages/optimizer/src/frozenPrices.ts')).href);
  const old = engine.loadPatch(join(dir, 'data/patches/0.5.0'));
  const targets = ['Bows/LocalFireDamage', 'Bows/LocalPhysicalDamagePercent'];
  const bow = old.bases.get('Bows');
  const [best] = optimizer.optimizePlan(old, bow, targets, { level: 82 });
  assert.deepEqual(best.steps.map((s) => s.currency), ['transmute', 'regal']);
  const result = optimizer.optimizePareto(old, frozen.loadFrozenPrices(), bow,
    targets.map((modId) => ({ modId, minTierIndex: 0 })), { level: 82 });
  assert.ok(result.frontier.length && result.frontier.every((p) => p.steps[1].currency !== 'augment'));
  for (const [a, b, second] of [['生命', '护甲', 'regal'], ['火抗', '力量', 'regal'], ['生命', '火抗', 'augment']]) {
    const r = await ask({ ...plan, targets: [a, b] });
    assert.deepEqual(r.plans[0].steps.map((s) => s.currency), ['transmute', second]);
    assert.equal(r.plans[0].coverage.steps.length, 2);
  }
  const missing = await ask({ ...plan, targets: ['生命', '护甲'], exclude: ['regal'] });
  assert.equal(missing.plans.length, 0);
  assert.equal(missing.coverage.confidence, 'unavailable');
});

/** 检查破裂物品、同族和满槽拦截，未知文本保留原行。 */
test('P2-09 已有物品逐步回放', async () => {
  close((await ask(magic)).total, 1000 / 54000);
  const next = await ask({ ...plan, ...magic });
  assert.equal(next.state.suffixes[0].fractured, true);
  assert.equal(next.plans[0].next.currency, 'augment');
  close(next.plans[0].probability, 1000 / 54000);
  await assert.rejects(ask({ ...magic, currency: 'regal', targets: ['火抗'] }), /不可达|互斥/);
  await assert.rejects(ask({ ...magic, currency: 'augment',
    affixes: [...magic.affixes, { mod: '护甲', tier: 'T1' }] }), /不可达|槽位/);
  const text = '稀有度：稀有\nAttuned Wand\n--------\n物品等级：82\n--------\n+3 全部法术技能等级\n未知工艺';
  const unresolved = await ask({ ...plan, base: undefined, text });
  assert.equal(unresolved.search, 'needs-item-confirmation');
  assert.deepEqual(unresolved.unresolved[0].lines, ['未知工艺']);
  // 固定 +2 与普通 +2 仍然存在实质歧义，不允许误选其中一条。
  const ambiguous = await ask({ action: 'lookup', base: undefined, text: text.replace('+3', '+2') });
  assert.equal(ambiguous.unresolved[0].candidates.length, 2);
  assert.equal(unresolved.market, undefined);
});

/** 模拟同联盟行情刷新、离线及错版，核实估算标志与覆写隔离。 */
test('P2-10 真实固定报价、过期和缺价', async () => {
  const cache = join(root, '行情');
  const req = { version, league };
  const now = Date.parse('2026-12-15T00:00:00Z');
  let calls = 0;
  // 每次模拟返回原表副本，变更调用次数用于断言缓存边界。
  const fetcher = async () => {
    calls++;
    return Response.json(price);
  };
  const first = await market(req, cache, now, fetcher);
  assert.equal(first.info.estimated, true);
  assert.equal((await market(req, cache, now + 3599000, fetcher)).info.status, 'cached');
  await market(req, cache, now + 3600000, fetcher);
  await market({ ...req, refresh: true }, cache, now + 3600001, fetcher);
  assert.equal(calls, 3);
  const offline = await market({ ...req, offline: true, overrides: { prices: { regal: 7 } } }, cache, now + 3600002);
  assert.equal(offline.info.status, 'historical');
  assert.equal(offline.sheet.prices.regal, 7);
  assert.equal((await market(req, cache, now + 3600003, fetcher)).info.priceHash, first.info.priceHash);
  for (const bad of [{ patch: '0.5.0' }, { region: 'cn' }, { league: 'Other' },
    { prices: { exalt: 0 } }, { unit: 'chaos' }, { updated: 'bad' }]) {
    const wrong = await market(req, join(root, '坏行情'), now, async () => Response.json({ ...price, ...bad }));
    assert.equal(wrong.info.status, 'missing');
  }
  const indexed = costs.indexPrices({ ...price, bones: { rib: 4 } });
  assert.equal(costs.pricesForBase(indexed, data.bases.get('Body_Armours_str')).currency.desecrate_ancient, undefined);
  await assert.rejects(ask({ ...plan, overrides: {} }), /缺少同版行情/);
  assert.equal((await ask({ ...plan, overrides: { prices: { transmute: 1 } },
    targets: ['生命', '护甲'] })).plans.length, 0);
});

/** 复核预算上下界、重购成本和分组比较，不把无报价项加入排名。 */
test('P2-11 挂单、成交、估算和候选隔离', async () => {
  const sale = { region: 'international', league, version, unit: 'exalt-equivalent', kind: 'listing',
    source: '受控样本', value: 500, at: '2026-12-15T01:00:00Z' };
  const listing = await ask({ ...plan, action: 'value', budget: 0, sale });
  close(listing.valuation.breakEven, 124.5 * 3);
  assert.equal(listing.plans[0].budgetProbability.upper, 0);
  assert.equal(listing.valuation.observedSalesPerHour, null);
  const sold = { ...sale, kind: 'sale', soldCount: 6, windowHours: 2 };
  const candidates = [{ name: '白底', sale }, { ...magic, name: '半成品', sale: sold },
    { name: '戒指', base: '戒指', targets: ['火抗'], sale }, { name: '缺重购价', basePrice: undefined, sale },
    { name: '未知池', base: '弓', targets: ['LocalFireDamage'], sale }, { name: '缺报价' }];
  const compare = await ask({ ...plan, action: 'compare', candidates });
  assert.deepEqual(compare.rankings.verified.map((x) => x.index), [1, 0]);
  assert.deepEqual(compare.rankings.estimated.map((x) => x.index), [2]);
  assert.equal(compare.candidates[1].valuation.observedSalesPerHour, 3);
  assert.equal(compare.candidates[3].valuation.breakEven, null);
  assert.match(compare.candidates[4].error, /未知权重/);
  assert.equal(compare.candidates[5].valuation.margin, null);
  const cdf = compare.candidates[0].plans[0].budgetProbability;
  const expected = 1 - (1 - 1000 / 124500) ** 10;
  assert.ok(cdf.lower <= expected + 1e-9 && expected <= cdf.upper + 1e-9 && cdf.upper <= 1);
  await assert.rejects(ask({ ...plan, action: 'value', sale: { ...sale, version: '0.5.0' } }), /不符|同版本/);
  await assert.rejects(ask({ ...plan, action: 'compare', candidates: [{ version }] }), /外层/);
  const none = await ask({ ...plan, action: 'compare', candidates: [candidates[4]] });
  assert.deepEqual(none.rankings, { verified: [], estimated: [] });
  assert.equal(none.market, undefined);
});

/** 仅查询特殊来源，即使给出低价也不能把这些操作送入优化器。 */
test('P2-12 精华、亵渎、预兆、符文及搜索截断', async () => {
  const base = data.bases.get('Body_Armours_str');
  for (const source of ['essence', 'perfect_essence', 'desecrated']) {
    const mod = modIds(base).find((id) => data.mods.get(id).source === source);
    const r = await ask({ action: 'lookup', mod });
    assert.equal(r.mods[0].source, source);
    assert.equal(r.coverage.confidence, 'unavailable');
    if (source !== 'desecrated') {
      assert.ok(r.mods[0].essences.length);
      assert.ok(r.mods[0].tiers.every((t) => t.weight === 0));
      assert.equal(r.mods[0].essences[0].level === 'PERFECT', source === 'perfect_essence');
    }
    await assert.rejects(ask({ ...plan, targets: [mod] }), /只支持来源查询/);
  }
  for (const extra of [{ rune: 'x' }, { omen: 'x' }, { bones: ['rib'] }, { essence: 'x' }])
    await assert.rejects(ask({ ...plan, ...extra }), /未核验/);
  const bad = { mod: '生命', tier: 'T1', desecrated: true };
  await assert.rejects(ask({ rarity: 'rare', affixes: [{ ...bad, fractured: true }] }), /不可破裂/);
  await assert.rejects(ask({ rarity: 'rare', affixes: [bad, { ...bad, mod: '火抗' }] }), /多个亵渎/);
  const r = await ask({ ...plan, overrides: { prices: price.prices, omens: price.omens, bones: price.bones },
    targets: ['生命', '护甲', '火抗', '力量', '冰抗', 'BaseSpirit'], maxMillis: 1 });
  assert.equal(r.search, 'truncated');
  assert.ok(r.searchCurrencies.every((k) => /^(transmute|augment|regal|exalt)(_greater|_perfect)?$/.test(k)));
  for (const p of r.plans) assert.equal(p.coverage.steps.length, p.steps.length);
});

/** 只做碑牌模型对照，旧样本不得授予新版实测资格。 */
test('P2-13 三类碑牌槽位、模型与旧样本限制', async () => {
  const samples = json(join(dir, 'data/tablets/morce-faster.json'));
  assert.equal(samples.read, '2026-09-21');
  for (const base of ['祭祀碑牌', '监督者碑牌', '神庙碑牌']) {
    const row = await ask({ base, action: 'lookup', mod: '怪群大小' });
    assert.deepEqual([row.limits.prefixes, row.limits.suffixes], [2, 2]);
    assert.equal(row.coverage.confidence, 'unavailable');
    await assert.rejects(ask({ ...plan, base, action: 'tablet', targets: ['怪群大小'] }), /碑牌缺少/);
    // 固定重开收取全部底材，自适应模型只在结果外加首张，内部承担后续重开。
    const item = data.bases.get(row.base), prices = costs.indexPrices(price);
    const target = [{ modId: row.mods[0].id, minTierIndex: 0 }];
    const fixed = optimizer.optimizePareto(data, prices, item, target, { level: 82 }).frontier[0];
    close(fixed.cost.expectedAttempts, 1 / fixed.probability);
    const adaptive = optimizer.markovFromItem(data, prices, engine.whiteItem(item, 82), target,
      { maxMillis: 2000, restartCost: 1, exactEvaluation: true });
    assert.ok(adaptive.feasible && adaptive.expectedCost > 0);
    assert.equal(adaptive.bound, 'exact');
  }
});

/** 复现旧指针升级、锁冲突、损坏快照和停用后重装，确保不能隐式复活。 */
test('P2-14 同版切换与回退', real, async () => {
  const store = join(root, '旧 安装');
  const old = manage(json(legacy), store);
  const previous = json(join(store, 'active.json'));
  const next = prepareShipped(store);
  assert.deepEqual(json(join(store, 'pre-phase2.json')), previous);
  assert.equal(next.selected, false);
  assert.equal((await ask({}, store)).pin, releasePin);
  const promote = { action: 'promote', version, hash: next.hash };
  assert.throws(() => manage({ ...promote, hash: old.hash }, store), /摘要/);
  mkdirSync(join(store, 'write.lock'));
  assert.throws(() => manage(promote, store), /EEXIST/);
  rmdirSync(join(store, 'write.lock'));
  manage(promote, store);
  assert.equal((await ask({}, store)).pin, shippedPin);
  assert.equal(snapshot(undefined, store).table.mods.patch, '0.5.0');
  const rollback = { action: 'rollback', version };
  assert.equal(manage(rollback, store).hash, old.hash);
  assert.equal((await ask({}, store)).pin, releasePin);
  assert.equal(prepareShipped(store).selected, false);
  assert.equal(manage(rollback, store).hash, next.hash);
  // 第一阶段的默认快照与同版显式选择可以同时存在。
  const state = json(join(store, 'active.json'));
  publish(store, 'active.json', { ...state, current: old.hash });
  assert.equal(snapshot(undefined, store).review.engineCommit, releasePin);
  assert.equal(snapshot(version, store).review.engineCommit, shippedPin);
  publish(store, 'active.json', state);
  const broken = json(join(store, next.hash + '.json'));
  broken.review.scope = 'all';
  publish(store, next.hash + '.json', broken);
  assert.throws(() => snapshot(version, store), /内容已变化/);
  // 即使修改指针使文件哈希匹配，也不得通过伪造的验算范围启用模型。
  const key = createHash('sha256').update(JSON.stringify(broken)).digest('hex');
  publish(store, key + '.json', broken);
  publish(store, 'active.json', { ...json(join(store, 'active.json')), selected: { [version]: key } });
  await assert.rejects(ask({}, store), /验算记录已失效/);
  manage({ action: 'disable', version }, store);
  prepareShipped(store);
  assert.throws(() => snapshot(version, store), /未安装/);
  assert.throws(() => manage(rollback, store), /没有同版/);
});

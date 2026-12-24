import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, mkdirSync, rmSync, rmdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { advise } from '../scripts/advisor.mjs';
import { auditStep, drawWeights } from '../scripts/coverage.mjs';
import { extendIndex } from '../scripts/items.mjs';
import { prepareShipped } from '../scripts/prepare-patch.mjs';
import { inspect, manage, snapshot } from '../scripts/snapshots.mjs';
import { engineFor, json, league, loadEngine, phase3Pin, publish, release as version, releasePin, runtime,
  shippedPin, verifyEngine } from '../scripts/runtime.mjs';

// 每次测试只在独立目录登记快照，磁盘上的用户选择保持不变。
const root = mkdtempSync(join(tmpdir(), '第三阶段 验算-'));
after(() => rmSync(root, { recursive: true, force: true }));
const staged = prepareShipped(root);
const { table, supplement } = snapshot(version, root);
const [engine, optimizer, costs, rules, removers] = await loadEngine(version, 3);
const data = engine.indexPatch(table.mods, table.bases);
const ctx = { phase3: true, engine, optimizer, costs, data, rules, removers };
const legacy = join(runtime, 'patches/1.0.0.2.8/verified.json');
const price = json(join(engineFor(version, 3).directory, 'data/patches/1.0.0/prices.json'));
const life = { mod: '生命', tier: 'T1' };

/** 使用指定请求覆盖公共样本，返回隔离环境下的完整响应。 */
function ask(input, dir = root) {
  return advise({ version, base: 'Boots_str', level: 82, action: 'probability', targets: [life],
    offline: true, ...input }, join(root, 'market'), dir);
}

/** 对照独立计算的预期值，拒绝无穷或越界误差。 */
function close(actual, expected) {
  assert.ok(Math.abs(actual - expected) <= 1e-9, actual + ' 与 ' + expected + ' 不符');
}

// 同时演练从两代已有安装升级，老来源缺失时仅跳过依赖它的测试。
for (const pin of [releasePin, shippedPin]) {
  test('AT-01 从 ' + pin.slice(0, 7) + ' 切换及回退', { skip: pin === releasePin && !existsSync(legacy) }, async () => {
    const dir = join(root, pin);
    const old = pin === releasePin ? manage(json(legacy), dir) : prepareShipped(dir, 2);
    const before = json(join(dir, 'active.json'));
    const next = prepareShipped(dir);
    assert.equal(next.selected, false);
    assert.deepEqual(json(join(dir, 'pre-phase3.json')), before);
    const change = manage({ action: 'diff', version }, dir).diff.migration;
    assert.equal(change.before.pin, pin);
    assert.equal(change.after.pin, phase3Pin);
    assert.ok(change.after.names.length);
    const promote = { action: 'promote', version, hash: next.hash };
    assert.throws(() => manage({ ...promote, hash: next.dataHash }, dir), /摘要/);
    mkdirSync(join(dir, 'write.lock'));
    assert.throws(() => manage(promote, dir), /EEXIST/);
    rmdirSync(join(dir, 'write.lock'));
    assert.equal((await ask({ action: 'lookup' }, dir)).pin, pin);
    assert.equal(manage(promote, dir).pin, phase3Pin);
    assert.equal(prepareShipped(dir).selected, true);
    assert.equal(manage({ action: 'rollback', version }, dir).hash, old.hash);
    assert.equal((await ask({ action: 'lookup' }, dir)).pin, pin);
    assert.equal(snapshot(undefined, dir).table.mods.patch, '0.5.0');
    manage({ action: 'disable', version }, dir);
    assert.equal(prepareShipped(dir).selected, false);
    assert.throws(() => snapshot(version, dir), /未安装/);
  });
}

/** 在隔离副本中注入损坏和重新签名的伪证据，验证拒绝和降级。 */
test('AT-02 快照与固定引擎绑定', () => {
  const dir = join(root, '损坏');
  const record = prepareShipped(dir);
  assert.deepEqual(prepareShipped(dir), record);
  assert.throws(() => verifyEngine(version, 3, engineFor(version, 2).directory), /提交/);
  for (const field of ['review', 'table', 'supplement']) {
    const broken = json(join(dir, record.hash + '.json'));
    broken[field] = { ...broken[field], forged: true };
    const hash = createHash('sha256').update(JSON.stringify(broken)).digest('hex');
    publish(dir, hash + '.json', broken);
    publish(dir, 'active.json', { selected: { [version]: hash } });
    if (field === 'review') assert.equal(snapshot(version, dir).modelled, false);
    else assert.throws(() => snapshot(version, dir), /摘要/);
  }
});

const boots = { ...{"action":"probability","version":"1.0.0","base":"Boots_str","level":82,"rarity":"rare","affixes":[{"mod":"Boots_str/Strength","tier":"T1"},{"mod":"Boots_str/FireResistance","tier":"T1"}],"currency":"forgemark","orbTier":"greater","marks":["Boots_str/Strength"],"targets":[{"mod":"Boots_str/IncreasedLife","tier":"T1"}]}, league };
const route = { ...{"action":"plan","version":"1.0.0","league":"Conquerors of Wraeclast","base":"Boots_str","level":82,"rarity":"rare","affixes":[{"mod":"Boots_str/Strength","tier":"T1"},{"mod":"Boots_str/FireResistance","tier":"T1"}],"mechanisms":["forgemark"],"replaceable":["Boots_str/Strength"],"targets":[{"mod":"Boots_str/IncreasedLife","tier":"T1"}],"budget":500}, overrides: { prices: { exalt: 1 }, forgemarks: { hide_greater: 3 } } };

/** 对照正式三表检查权限、档位边界和物品状态。 */
test('AT-06 只标记明确授权项，拒绝复用和错误档位', async () => {
  const odds = await ask(boots);
  assert.equal(odds.coverage.confidence, 'estimated');
  assert.equal(odds.materials[0].material, 'hide');
  assert.equal(odds.materials[0].names.cn, '无愈之皮');
  await assert.rejects(ask({ ...route, replaceble: [] }), /未知/);
  await assert.rejects(ask({ ...route, replaceable: null }), /词缀/);
  assert.deepEqual((await ask({ ...route, replaceable: [] })).markable, boots.affixes.map(x => x.mod));
  assert.equal(odds.onSuccess.prefixes[0].fractured, true);
  assert.equal(odds.onSuccess.suffixes[0].modId, 'Boots_str/FireResistance');
  const result = await ask(route);
  const forge = result.plans.find(p => p.next.currency === 'forgemark');
  close(forge.probability, odds.total);
  close(forge.expectedCurrency, 3 / odds.total);
  assert.equal(forge.materials.length, 1);
  assert.ok(result.plans.some(p => p.next.currency === 'exalt'));
  const low = { ...boots, level: 64, orbTier: 'base', affixes: [{ mod: boots.marks[0], tier: 'T3' }] };
  assert.ok((await ask(low)).total > 0);
  for (const args of [{ ...low, level: 65 }, { ...low, rarity: 'magic' }, { ...boots, marks: [...boots.marks, ...boots.marks] },
    { ...boots, affixes: boots.affixes.map(x => ({ ...x, fractured: true })) }, { ...boots, marks: ['未知'] },
    { ...boots, exclude: ['forgemark_greater'] }]) await assert.rejects(ask(args));
  for (const options of [{ mechanisms: [], replaceable: [] }, { replaceable: [] }, { exclude: ['forgemark_greater'] },
    { overrides: { prices: { exalt: 2 } } }]) {
    const answer = await ask({ ...route, ...options });
    assert.ok(answer.plans.length && answer.plans.every(p => p.steps.every(s => s.currency === 'exalt')));
  }
  const old = join(root, '旧版本权限');
  prepareShipped(old, 2);
  await assert.rejects(ask(route, old), /第三阶段/);
  // 满槽也能先牺牲一条前缀，再揭示目标。
  const full = { ...route, replaceable: ['Boots_str/LocalPhysicalDamageReductionRating'],
    affixes: [...route.affixes, { mod: 'Boots_str/ColdResistance', tier: 'T1' },
      ...['LocalPhysicalDamageReductionRating', 'LocalPhysicalDamageReductionRatingPercent', 'MovementVelocity']
        .map(m => ({ mod: 'Boots_str/' + m, tier: 'T1' }))] };
  assert.ok((await ask(full)).plans.some(p => p.next.currency === 'forgemark'));
});

/** 构造按十倍整数权重缩放的戒指小池，避免权重一被当成缺失证据。 */
test('AT-07 双标按成功顺序求和并逐份计价', async () => {
  const { markOdds, forgeRoutes } = await import('../scripts/forgemark.mjs');
  const base = { id: 'R', category: 'Rings', pools: { normal: { prefixes: ['A','J1','J2','J3'],
    suffixes: ['B','K1','K2','K3'] }, essence: { prefixes: [], suffixes: [] }, desecrated: { prefixes: [], suffixes: [] } } };
  const mods = new Map();
  for (const [side, ids] of Object.entries(base.pools.normal)) for (const id of ids)
    mods.set(id, { id, type: side.slice(0, -2), family: id, source: 'normal', tags: [],
      tiers: [{ name: id, ilvl: 1, weight: id === 'A' ? 40 : id === 'B' ? 10 : 60 }] });
  const fixture = { ...ctx, data: { mods, bases: new Map([['R', base]]) } };
  // 以词缀标识生成已放置状态，测试池中阶名与标识一致。
  const held = modId => ({ modId, tierName: modId });
  const start = { base, rarity: 'rare', level: 64, prefixes: ['J1','J2'].map(held), suffixes: ['K1','K2'].map(held) };
  const both = [{ modId: 'A', minTierIndex: 0 }, { modId: 'B', minTierIndex: 0 }];
  const replaceable = ['J1', 'K1'];
  const odds = markOdds(fixture, {}, start, both, replaceable);
  close(odds.total, 4 / 29 * 1 / 25 + 1 / 29 * 4 / 28);
  const one = { ...start, suffixes: ['B','K1'].map(held) };
  close(markOdds(fixture, {}, one, both.slice(0, 1), ['J1']).total, 4 / 28);
  const report = { reasons: new Set(), evaluated: 0 };
  const plans = forgeRoutes(fixture, { replaceable }, start, both,
    { sheet: { prices: {}, forgemarks: { gold: 1 } }, info: {} }, performance.now() + 2000, report);
  assert.equal(plans[0]?.materials[0].quantity, 2, [...report.reasons].join());
  assert.equal(plans[0].materials[0].id, 'vermilion-gold');
  close(plans[0].expectedCurrency, 2 / odds.total);
  assert.throws(() => markOdds(fixture, {}, { ...start, ...odds.onSuccess }, both, replaceable), /破裂/);
});

const amulet = { action: 'plan', league, rarity: 'rare', base: 'Amulets', mechanisms: ['essenceCycle'],
  affixes: ['IncreasedLife', 'IncreasedMana', 'FireResistance', 'ColdResistance', 'LightningResistance']
    .map((m, i) => ({ mod: 'Amulets/' + m, tier: 'T1', fractured: i < 2 })),
  targets: [{ mod: 'Amulets/BaseSpirit', tier: 'T1' }], budget: 46, basePrice: 2,
  overrides: { bones: { collarbone: 10 }, omens: { OmenofSinistralNecromancy: 5 },
    prices: { 'essence:perfect:Amulets/PerfectEssence_RunicWardPercent': 3 } } };

/** 在测试项链上填入一个可牺牲词缀，返回明确授权的输入。 */
function occupied(name, desecrated) {
  const mod = 'Amulets/' + name;
  return { ...amulet, replaceable: [mod], affixes: [...amulet.affixes, { mod, tier: 'T1', desecrated }] };
}

/** 从普通与亵渎池手工构造三选一分母，验证三个起点的重试成本。 */
test('AT-08 同件循环独立小池与固定表', async () => {
  const { essenceCycle } = await import('../scripts/essence-cycle.mjs');
  const key = 'Amulets/PerfectEssence_RunicWardPercent';
  const mods = new Map(data.mods);
  const base = structuredClone(data.bases.get('Amulets'));
  /** 将指定标识、分阶权重和来源加入隔离的前缀池，无返回值。 */
  const add = (id, weights, source) => {
    mods.set(id, { id, family: id, type: 'prefix', source, tags: [],
      tiers: weights.map((weight, i) => ({ weight, name: id + i, ilvl: 1 })) });
  };
  // 保留固定表中的真实移除材料，替换测试池的普通和亵渎权重。
  add('SP', [500, 400], 'normal');
  for (const id of ['L', 'M']) add(id, [2000], 'normal');
  for (const id of ['D1', 'D2', 'D3']) add(id, [1000], 'desecrated');
  base.pools.normal.prefixes = ['SP', 'L', 'M'];
  base.pools.desecrated.prefixes = ['D1', 'D2', 'D3'];
  base.pools.essence.prefixes = [key];
  const held = amulet.affixes.map(a => ({ modId: a.mod, tierName: mods.get(a.mod).tiers.at(-1).name, fractured: a.fractured }));
  const fixture = { ...ctx, data: { ...data, mods } };
  for (const [extra, first] of [[[], 10], [[{ modId: 'L' }], 15], [[{ modId: 'D1', desecrated: true }], 18]]) {
    const item = { level: 82, rarity: 'rare', base, prefixes: [...held.slice(0, 2), ...extra],
      suffixes: held.slice(2), desecrated: !!extra[0]?.desecrated };
    const plan = essenceCycle(fixture, { ...amulet, replaceable: ['L', 'D1'] }, item, [{ modId: 'SP', minTierIndex: 1 }],
      { sheet: amulet.overrides, info: {} }, performance.now() + 2000);
    const p = 1 - (1 - 400 / 7900) ** 3;
    close(plan.probability, p);
    close(plan.firstCost, first);
    close(plan.retryCost, 18);
    close(plan.expectedCurrency, first + (1 - p) * 18 / p);
  }
  // 固定三表上的分母不同，不能照搬上游测试池的结果。
  for (const [request, cost] of [[amulet, 10], [occupied('IncreasedAccuracy', false), 15],
    [occupied('Desecrated_RemnantEffect', true), 18]]) {
    const result = await ask(request);
    const plan = result.plans.find(p => p.retryMode === 'same-item');
    assert.equal(plan.firstCost, cost);
    close(plan.probability, 1 - (1 - 400 / 77700) ** 3);
    close(plan.expectedIncludingBases, plan.expectedCurrency + 2);
    assert.equal(plan.onSuccess.prefixes.filter(x => x.fractured).length, 2);
    assert.equal(plan.onSuccess.prefixes.filter(x => x.desecrated).length, 1);
  }
});

/** 对照方向、材料专价、物品状态及证据缺口，禁止伪造重试成本。 */
test('AT-09 失效分支不进入长期期望', async () => {
  for (const req of [{ ...amulet, exclude: ['OmenofSinistralNecromancy'] },
    { ...amulet, overrides: { ...amulet.overrides, prices: { perfect_essence: 1 } } },
    { ...amulet, overrides: { ...amulet.overrides, prices: { 'essence:perfect:Amulets/PerfectEssence_EssenceAbyss': 1 } } }]) {
    const plan = (await ask(req)).plans[0];
    assert.equal(plan.retryMode, 'single-round');
    assert.equal(plan.expectedCurrency, null);
    assert.equal(plan.budgetProbability, null);
  }
  // 实际表将工艺家族独立编码，不能按短名称误判与亵渎同族互斥。
  const valid = await ask({ ...amulet, overrides: { ...amulet.overrides,
    prices: { 'essence:perfect:Amulets/PerfectEssence_AllDefences': 1 } } });
  assert.equal(valid.plans[0].retryCost, 16);
  const wrong = occupied('Desecrated_RemnantEffect', true);
  const blocked = await ask({ ...wrong, replaceable: [] });
  assert.equal(blocked.plans.length, 0);
  const unconfirmed = await ask(occupied('Desecrated_RemnantEffect', false));
  assert.equal(unconfirmed.search, 'needs-item-confirmation');
  const twoLoose = await ask({ ...amulet, affixes: amulet.affixes.slice(1) });
  assert.equal(twoLoose.plans.length, 0);
  await assert.rejects(ask(occupied('PerfectEssence_RunicWardPercent', false)), /精华/);
  // 后缀陷阱等级权重未知时，不能用前缀的证据求后缀循环。
  const suffixes = amulet.affixes.slice(0, 4).map((a, i) => ({ ...a, fractured: i >= 2 }));
  const unknown = await ask({ ...amulet, affixes: suffixes, targets: ['LightningResistance'],
    overrides: { ...amulet.overrides, omens: { OmenofDextralNecromancy: 5 } } });
  assert.match(unknown.rejected.join(), /未知权重/);
});

/** 检查终点约束、预算整轮次数和独立比较排名。 */
test('AT-10 魔法终点、同件预算与候选隔离', async t => {
  const magic = { action: 'plan', league, rarity: 'magic', affixes: [boots.affixes[0]],
    overrides: { prices: { augment: 1, regal: 2 } } };
  assert.equal((await ask({ ...magic, finish: 'any' })).plans[0].finalRarity, 'magic');
  assert.equal((await ask({ ...magic, finish: 'rare' })).plans[0].finalRarity, 'rare');
  for (const [budget, rounds] of [[9, 0], [10, 1], [27, 1], [28, 2]]) {
    const plan = (await ask({ ...amulet, budget })).plans[0];
    assert.equal(plan.budgetProbability.rounds, rounds);
    close(plan.budgetProbability.lower, 1 - (1 - plan.probability) ** rounds);
  }
  const sale = { kind: 'listing', value: 5000, league, version, region: 'international', unit: 'exalt-equivalent',
    at: '2026-12-24T01:00:00Z', source: '受控挂单' };
  const compare = await ask({ ...amulet, action: 'compare', sale,
    candidates: [{ name: '半成品' }, { name: '禁止扩大权限', mechanisms: ['forgemark'] },
      { name: '缺底材价', basePrice: undefined }] });
  assert.deepEqual(compare.rankings['estimated/same-item'].map(r => r.index), [0]);
  assert.match(compare.candidates[1].error, /扩大/);
  // 固定推进单调时钟，稳定触发子搜索共享时间耗尽的分支。
  let tick = 0;
  t.mock.method(performance, 'now', () => ++tick * 10);
  const short = await ask({ ...route, maxMillis: 1 });
  assert.equal(short.search, 'truncated');
  await assert.rejects(ask({ ...route, maxMillis: 0 }), /搜索时间/);
});

/** 按固定结构逐阶交叉验证可开放的权重、物等和补充数据。 */
test('AT-03 逐阶复算和可达分母分布', t => {
  assert.equal(staged.dataHash, '3247b3d5c4d5e9787f39577cca1578a9fb8269d8a5689a7218ee4a1d81e3cdc2');
  const mods = table.mods.mods, tiers = mods.flatMap(m => m.tiers);
  assert.deepEqual([data.bases.size, mods.length, tiers.length, mods.filter(m => m.rune).length,
    inspect(table).missingWeights.length], [58, 3218, 9905, 488, 146]);
  assert.deepEqual(['placeholder:', 'inferred:'].map(s => tiers.filter(x => x.weightSource?.startsWith(s)).length), [124, 1008]);
  // 六组估算项须与已经双来源复算的第二代逐阶一致。
  const old = json(join(engineFor(version, 2).directory, 'data/patches/1.0.0/mods.json'));
  const ones = mods.filter(m => m.tiers.some(x => x.weight === 1 && !x.weightSource));
  assert.equal(ones.length, 6);
  for (const m of ones) assert.deepEqual(m.tiers, old.mods.find(x => x.id === m.id).tiers);
  const indexed = engine.indexPatch(table.mods, table.bases);
  extendIndex(indexed, supplement, table.essences);
  if (supplement) assert.deepEqual([indexed.localIds.size, indexed.localNames.size], [16, 5]);
  // 遍历所有主池，检查边界物等与两档常用物等，未知项不删除。
  let count = 0;
  for (const level of [82, 100]) {
    const counts = { verified: 0, estimated: 0, unavailable: 0 };
    for (const base of data.bases.values()) {
      if (base.category === 'Tablets') continue;
      const start = engine.whiteItem(base, level);
      const w = drawWeights(ctx, start, 0, undefined, { magic: true });
      counts[w.unknown.length ? 'unavailable' : w.sources.size === 1 && w.sources.has('PoE2DB:DropChance') ? 'verified' : 'estimated']++;
      for (const id of Object.values(base.pools.normal).flat()) {
        for (const [i, row] of data.mods.get(id).tiers.entries()) {
          for (const cap of level === 82 ? new Set([row.ilvl, level]) : [level]) {
            const item = engine.whiteItem(base, cap);
            const step = { currency: 'transmute', add: id, minTierIndex: i };
            const p = engine.evaluatePlanFrom(data, item, [step]).total;
            const pool = drawWeights(ctx, item, 0, step, { magic: true });
            if (!pool.unknown.length && pool.denominator) {
              close(p, pool.numerator / pool.denominator);
              count++;
            }
          }
        }
      }
    }
    t.diagnostic(JSON.stringify({ level, counts, count }));
    assert.equal(Object.values(counts).reduce((a, b) => a + b), 55);
  }
  assert.ok(count > 4000);
});

/** 校验同版跨代差异和所有普通通货的档位边界。 */
test('AT-04 完美蜕变及单词缀等级回退', async () => {
  const old = join(root, '第二代');
  prepareShipped(old, 2);
  const chest = { base: 'Body_Armours_str', orbTier: 'perfect' };
  close((await ask(chest, old)).total, 1000 / 21650);
  close((await ask(chest)).total, 1000 / 22550);
  close((await ask({ orbTier: 'perfect' })).total, 1000 / 20100);
  await assert.rejects(ask({ orbTier: 'perfect' }, old), /不可达/);
  const base = data.bases.get('Boots_str');
  for (const [currency, grades] of Object.entries(engine.CURRENCY_FLOOR)) {
    for (const [tier, floor] of Object.entries(grades)) {
      for (const level of floor ? [floor - 1, floor, floor + 1] : [1, 82]) {
        const start = engine.whiteItem(base, level);
        if (currency !== 'transmute') {
          start.rarity = currency === 'exalt' ? 'rare' : 'magic';
          start.suffixes = [{ modId: 'Boots_str/Strength', tierName: data.mods.get('Boots_str/Strength').tiers[0].name }];
        }
        const step = { currency, tier, add: 'Boots_str/IncreasedLife' };
        const p = engine.evaluatePlanFrom(data, start, [step]).total;
        if (level < floor) assert.throws(() => auditStep(ctx, start, step, p), /不可达/);
        else assert.equal(auditStep(ctx, start, step, p).confidence, 'verified');
      }
    }
  }
  await assert.rejects(ask({ base: '弓', targets: ['LocalFireDamage'] }), /未知权重/);
  assert.equal((await ask({ base: '戒指' })).coverage.confidence, 'estimated');
});

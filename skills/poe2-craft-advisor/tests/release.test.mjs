import test from 'node:test';
import assert from 'node:assert/strict';
import { advise } from '../scripts/advisor.mjs';
import { market } from '../scripts/market.mjs';
import { baselineDir, league, release, requestVersion, runtime, pin, releasePin, loadEngine, json, publish } from '../scripts/runtime.mjs';
import { manage, snapshot } from '../scripts/snapshots.mjs';
import { existsSync, mkdtempSync, mkdirSync, rmSync, rmdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** 验证版本选择规则及错配拒绝，测试框架负责收集异步断言。 */
test('AT-02 版本别名和联盟绑定先于缓存、离线回退与覆盖', async () => {
  assert.equal(requestVersion({ version: '1.0' }), release);
  assert.equal(requestVersion({ league }), release);
  assert.equal(requestVersion({ version: '1.0.0b' }), '1.0.0b');
  assert.throws(() => requestVersion({ version: release, league: 'Forbidden Rites' }), /不符/);
  for (const options of [{}, { offline: true }, { overrides: { prices: { exalt: 1 } } }]) {
    const request = { league, version: '0.5.0', ...options };
    await assert.rejects(market(request), /不符/);
    await assert.rejects(advise({ ...request, action: 'compare' }), /不符/);
  }
});

/** 模拟旧目录内的真实新联盟错标方式，验证只有本次输入能够用于估价。 */
test('AT-08 新联盟拒收 0.5.0 报价', async (t) => {
  const prices = { exalt: 1 };
  const old = { patch: '0.5.0', league, updated: '2026-12-13', unit: 'exalt-equivalent', prices };
  const req = { league, version: release, refresh: true, overrides: { prices: { regal: 2 } } };
  const result = await market(req, temporary(t), Date.now(), async () => Response.json(old));
  assert.equal(result.info.status, 'missing');
  assert.deepEqual(result.sheet.prices, { regal: 2 });
});

/** 为测试创建独立的缓存和指针目录，结束后清理，返回目录路径。 */
function temporary(t) {
  const dir = mkdtempSync(join(tmpdir(), '工艺验证 1.0-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** 以最小普通词缀池模拟缺权重、错槽和无证据的候选，不能将其当成真实游戏样本。 */
test('AT-03 仅查询候选、导入写锁和校验失败不影响默认', async (t) => {
  const dir = temporary(t), store = temporary(t);
  const meta = { patch: release, generated: '2026-12-13', sourceBuild: '1.0.0.2.8' };
  const tiers = [{ name: 'Prime', ilvl: 80, ranges: [[225, 250]], weight: null }];
  const mod = { id: 'Test/IncreasedLife', family: 'Life', type: 'prefix', source: 'normal', tiers };
  const normal = { prefixes: [mod.id], suffixes: [] };
  const empty = { prefixes: [], suffixes: [] };
  const base = { id: 'Test', name: 'Test', category: 'Body_Armours', pools: { normal, essence: empty, desecrated: empty } };
  publish(dir, 'base_items.json', { ...meta, items: [base] });
  publish(dir, 'mods.json', { ...meta, mods: [mod] });
  const input = { action: 'import', directory: dir, source: '受控测试' };
  const request = { action: 'lookup', version: '1.0', base: 'Test', level: 80, mod: '生命' };
  await assert.rejects(advise(request, undefined, store), /未安装对应版本 1.0.0/);
  const first = manage(input, store);
  assert.deepEqual(manage(input, store), first);
  assert.equal(first.modelled, false);
  assert.equal(first.diff.missingWeights.length, 1);
  assert.equal(snapshot(undefined, store).table.mods.patch, '0.5.0');
  assert.equal((await advise(request, undefined, store)).coverage.calculation, null);
  await assert.rejects(advise({ ...request, action: 'probability' }, undefined, store), /仅可查询/);
  assert.throws(() => manage({ ...input, activate: true }, store), /默认版本验收/);
  // 模拟另一个写入者和多种不合法的输入，校验原索引不会被替换。
  mkdirSync(join(store, 'write.lock'));
  assert.throws(() => manage(input, store), /EEXIST/);
  rmdirSync(join(store, 'write.lock'));
  for (const invalid of [[mod, mod], [{ ...mod, type: 'suffix' }], [{ ...mod, tiers: [...tiers, ...tiers] }]]) {
    publish(dir, 'mods.json', { ...meta, mods: invalid });
    assert.throws(() => manage(input, store), /重复|槽位/);
  }
  assert.equal(snapshot(release, store).table.mods.mods[0].type, 'prefix');
  assert.equal(manage({ action: 'disable', version: '1.0' }, store).version, '0.5.0');
  assert.throws(() => snapshot(release, store), /未安装/);
});

/** 对照同版受控价格和实际候选引擎，验证缺骨材、缓存与用户覆盖的边界。 */
test('AT-08 同版报价保留估算信息，缺少高级骨材时禁止回填通用价', async (t) => {
  const dir = temporary(t);
  const now = Date.parse('2026-12-13T06:00:00Z');
  const req = { league, version: release };
  const sheet = { ...req, patch: release, unit: 'exalt-equivalent', updated: '2026-12-13',
    estimated: true, omenQuotesAsOf: '2026-11-10', prices: { exalt: 1, desecrate_ancient: 1040 }, bones: { rib: 4 } };
  const result = await market(req, dir, now, async () => Response.json(sheet));
  assert.equal(result.info.estimated, true);
  assert.equal(result.info.omenQuotesAsOf, '2026-11-10');
  const cached = await market({ ...req, overrides: { prices: { exalt: 5 } } }, dir, now + 3599000);
  assert.equal(cached.info.status, 'cached');
  assert.equal(cached.sheet.prices.exalt, 5);
  const expired = await market(req, dir, now + 3600000, async () => Response.error());
  assert.equal(expired.info.status, 'historical');
  assert.equal(expired.sheet.prices.exalt, 1);
  const [, optimizer, costs] = await loadEngine(release);
  const price = costs.pricesForBase(optimizer.indexPrices(sheet), { category: 'Body_Armours' });
  assert.equal(price.currency.desecrate, 4);
  assert.equal(price.currency.desecrate_ancient, undefined);
});

// 单独标记真实来源缺失，保证离线安装时也可运行其余回归。
const path = join(runtime, 'patches', '1.0.0.2.8', 'verified.json');
const real = { skip: !existsSync(path) && '需先按版本导入说明生成 1.0 数据' };

/** 对比真实新旧词缀与阶级门槛，确认中文和复制文本都用新版前缀。 */
test('AT-04/05 三组换挡、手套暴击池和中文装备解析', real, async (t) => {
  const store = temporary(t);
  manage(json(path), store);
  for (const [base, mod, level, range] of [
    ['力量胸甲', '生命', 80, [225, 250]],
    ['Wands', '全部法术技能等级', 60, [3, 3]],
    ['箭袋', '投射物速度', 82, [36, 40]],
  ]) {
    for (const offset of [-1, 0]) {
      const req = { action: 'lookup', version: '1.0', level: level + offset, base, mod };
      const result = await advise(req, undefined, store);
      assert.equal(result.pin, releasePin);
      const top = result.mods[0].tiers.at(-1);
      assert.equal(result.mods[0].side, 'prefix');
      assert.deepEqual(top.ranges, [range]);
      assert.equal(top.meetsLevel, offset === 0);
    }
  }
  const gloves = await advise({ action: 'lookup', league, level: 82, base: '力量手套' }, undefined, store);
  assert.ok(gloves.mods.some((m) => m.text.includes('Critical Hit Chance')));
  assert.ok(!gloves.mods.some((m) => m.text.includes('Critical Damage Bonus')));
  const text = '稀有度：稀有\nAttuned Wand\n--------\n物品等级：82\n--------\n+3 全部法术技能等级';
  const wand = await advise({ action: 'lookup', league, text }, undefined, store);
  assert.equal(wand.state.prefixes[0].tierName, "Sorceror's");
  assert.equal(wand.state.suffixes.length, 0);
  const unknown = await advise({ action: 'lookup', league, text: text + '\n未知工艺' }, undefined, store);
  assert.deepEqual(unknown.unresolved[0].lines, ['未知工艺']);
  const invalid = { action: 'lookup', league, base: '力量胸甲', level: 82, rarity: 'rare',
    affixes: [{ mod: '生命', tier: 'T1', fractured: true, desecrated: true }] };
  await assert.rejects(advise(invalid, undefined, store), /不可破裂/);
});

/** 核对已知分母、作用范围、内容绑定及回退机制，模拟的切换只在临时目录发生。 */
test('AT-06/07/09 实际普通池验算、越权请求、回退与停用', real, async (t) => {
  const store = temporary(t);
  const input = json(path);
  const { review } = input;
  const result = manage(input, store);
  assert.equal(result.dataHash, review.dataHash);
  const req = { action: 'probability', league, base: '力量胸甲', level: 82, targets: [{ mod: '生命', tier: 'T1' }] };
  const r = await advise(req, undefined, store);
  assert.ok(Math.abs(r.total - 1000 / 124500) <= 1e-9);
  assert.equal(r.version, release);
  // 请求不能指定第二阶段执行路径，第一阶段候选也不能冒充新版暂存结果。
  assert.equal((await advise({ ...req, shipped: true, engineCommit: 'main' }, undefined, store)).pin, releasePin);
  assert.throws(() => manage({ action: 'promote', version: release, hash: result.hash }, store), /暂存摘要/);
  assert.throws(() => manage({ action: 'rollback', version: release }, store), /没有同版/);
  for (const invalid of [{ base: '戒指' }, { orbTier: 'greater' }, { omen: 'unknown' }, { rarity: 'magic' },
    { action: 'plan' }, { action: 'compare' }, { action: 'value' }, { action: 'tablet', base: '祭祀碑牌' }]) {
    await assert.rejects(advise({ ...req, ...invalid }, undefined, store), /未通过|尚未核验/);
  }
  for (const changes of [{ dataHash: '旧数据' }, { engineCommit: pin }, { region: 'cn' },
    { scopes: [{ ...review.scopes[0], base: 'Wands' }] }, { rulesEvidence: '' }]) {
    assert.throws(() => manage({ ...input, review: { ...review, ...changes } }, store), /不符|权重|证据/);
  }
  // 模拟获得切换许可，验证当前、上一份、候选指针和引擎选择彼此独立。
  manage({ ...input, activate: true, review: { ...review, defaultVerified: true } }, store);
  assert.equal(snapshot(undefined, store).table.mods.patch, release);
  assert.equal(manage({ action: 'rollback' }, store).version, '0.5.0');
  const legacy = await advise({ action: 'probability', level: 82, base: '戒指',
    targets: [{ mod: '火抗', tier: 'T1' }] }, undefined, store);
  assert.equal(legacy.pin, pin);
  assert.ok(Math.abs(legacy.total - 0.006385492161808372) <= 1e-9);
  manage({ action: 'disable', version: release }, store);
  assert.throws(() => snapshot(release, store), /未安装/);
  // 直接篡改已存记录不能继续得到概率。
  const { hash } = manage(input, store);
  const record = json(join(store, hash + '.json'));
  record.review.engineCommit = pin;
  publish(store, hash + '.json', record);
  await assert.rejects(advise(req, undefined, store), /内容已变化/);
});

/** 用受控价格核对新版求解器接口，历史碑牌仅作接口兼容检查。 */
test('AT-07 候选引擎白底、已有装备及旧碑牌接口兼容', real, async () => {
  const [engine, optimizer] = await loadEngine(release);
  const data = engine.loadPatch(json(path).directory);
  const base = data.bases.get('Body_Armours_str');
  const target = [{ modId: base.id + '/IncreasedLife', minTierIndex: 12 }];
  const prices = optimizer.indexPrices({ prices: { transmute: 1, augment: 1, regal: 1, exalt: 1 }, omens: {}, bones: {} });
  const white = optimizer.optimizePareto(data, prices, base, target, { level: 82, maxMillis: 1000 });
  assert.equal(white.frontier[0].steps[0].currency, 'transmute');
  assert.ok(Math.abs(white.frontier[0].probability - 1000 / 124500) < 1e-9);
  // 已占用魔法后缀时普通增幅只对前缀池归一化。
  const mod = data.mods.get(base.id + '/FireResistance');
  const magic = engine.withAffix(engine.whiteItem(base, 82), 'suffix',
    { modId: mod.id, tierName: mod.tiers[0].name, fractured: true }, 'magic');
  const next = optimizer.optimizeFromItem(data, prices, magic, target, { maxMillis: 1000 });
  assert.equal(next.frontier[0].steps[0].currency, 'augment');
  assert.ok(Math.abs(next.frontier[0].probability - 1000 / 54000) < 1e-9);
  // 旧数据只验证策略入口仍可调用，真实新版碑牌保持关闭。
  const old = engine.loadPatch(baselineDir);
  for (const id of ['Tablets_ritual', 'Tablets_overseer', 'Tablets_temple']) {
    const result = optimizer.markovFromItem(old, optimizer.loadPrices(baselineDir),
      engine.whiteItem(old.bases.get(id), 82), [{ modId: 'Tablets/MapPackSizeIncrease', minTierIndex: 0 }],
      { maxMillis: 1000, restartCost: 1, exactEvaluation: true });
    assert.ok(result.feasible);
    assert.equal(result.bound, 'exact');
  }
});

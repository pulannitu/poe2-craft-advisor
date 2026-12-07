import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { advise as runAdvisor } from '../scripts/advisor.mjs';
import { baselineDir, json, loadEngine, pin } from '../scripts/runtime.mjs';
import { manage, snapshot } from '../scripts/snapshots.mjs';
import { market } from '../scripts/market.mjs';

// 使用专属空缓存，保证开发者已有的行情不会改变固定样本回归。
const fixtureCache = mkdtempSync(join(tmpdir(), 'poe-advisor-market-'));
after(() => rmSync(fixtureCache, { recursive: true, force: true }));

/** 以隔离缓存执行单个请求，返回真实顾问结果。 */
function advise(req) {
  return runAdvisor(req, fixtureCache);
}

const ring = { version: '0.5.0', base: '戒指', level: 82 };
const historical = { league: 'Forbidden Rites', offline: true };
const sheet = json(join(baselineDir, 'prices.json'));

/** 为一个验收场景创建临时目录并注册清理，返回路径。 */
function temp(t) {
  const dir = mkdtempSync(join(tmpdir(), 'poe-advisor-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('AT-01 中文火抗门槛和无行情的下一颗蜕变', async () => {
  // 比较门槛两侧，在同一基准下核对引擎直接计算的概率。
  const [low, high] = await Promise.all(
    [81, 82].map((level) => advise({ ...ring, level, action: 'lookup', mod: '火抗' }))
  );
  assert.equal(low.mods[0].tiers.at(-1).meetsLevel, false);
  assert.equal(high.mods[0].tiers.at(-1).meetsLevel, true);
  const p = await advise({ ...ring, action: 'probability', targets: [{ mod: '火抗', tier: 'T1' }] });
  const [e] = await loadEngine();
  const d = e.loadPatch(baselineDir);
  assert.equal(p.total, e.evaluatePlan(d, d.bases.get('Rings'), [p.step], 82).total);
  assert.ok(p.total > 0 && p.total < 1);
  assert.ok(!('market' in p));
  await assert.rejects(advise({ ...ring, base: '手套', action: 'lookup' }), /Gloves_str/);
  assert.equal((await advise({ ...ring, base: '力量手套', action: 'lookup' })).base, 'Gloves_str');
});

test('AT-02 白底与复制来的破裂戒指对照上游', async () => {
  const [e, o] = await loadEngine();
  const d = e.loadPatch(baselineDir),
    b = d.bases.get('Rings'),
    prices = o.loadPrices(baselineDir);
  const targets = ['Rings/IncreasedLife', 'Rings/FireResistance'].map((modId) => ({
    modId,
    minTierIndex: 0,
  }));
  // 两条路径使用同一份离线价格，与独立上游函数逐路线比对。
  for (const text of [
    undefined,
    '稀有度：魔法\nGold Ring\n--------\n物品等级：82\n--------\n+110 最大生命 (破裂)',
  ]) {
    const r = await advise({
      ...ring,
      ...historical,
      text,
      action: 'plan',
      targets: ['生命', '火抗'],
      budget: 25,
    });
    const start = e.withAffix(
      e.whiteItem(b, 82),
      'prefix',
      { modId: targets[0].modId, tierName: 'Virile', fractured: true },
      'magic'
    );
    const upstream = text
      ? o.optimizeFromItem(d, prices, start, targets)
      : o.optimizePareto(d, prices, b, targets, { level: 82 });
    if (text) assert.equal(r.state.prefixes[0].fractured, true);
    assert.deepEqual(
      r.plans.map((p) => [p.probability, p.expectedCurrency]),
      upstream.frontier.map((p) => [p.probability, p.cost.expected])
    );
    for (const p of r.plans)
      assert.ok(p.budgetProbability.lower <= p.budgetProbability.upper && p.budgetProbability.upper <= 1);
  }
});

test('AT-03 缺价、未知原行、未知版本、区服冲突', async () => {
  const req = { ...ring, action: 'plan', league: '未知联盟', offline: true, targets: ['生命'] };
  const missing = await advise(req);
  assert.equal(missing.market.status, 'missing');
  assert.ok(
    missing.plans.length && missing.plans.every((p) => p.expectedCurrency === null && p.probability > 0)
  );
  const partial = await advise({ ...req, overrides: { prices: { transmute: 2 } } });
  assert.ok(partial.plans.some((p) => p.expectedCurrency > 0));
  const text = '稀有度：稀有\nGold Ring\n--------\n物品等级：82\n--------\n未收录的词缀';
  const unknown = await advise({ ...req, text });
  assert.equal(unknown.search, 'needs-item-confirmation');
  assert.deepEqual(unknown.unresolved[0].lines, ['未收录的词缀']);
  const carved = await advise({ ...ring, action:'lookup', mod:'生命', text:text.replace('未收录的词缀', '+110 最大生命 (亵渎)') });
  assert.deepEqual(carved.unresolved, []);
  assert.equal(carved.state.prefixes[0].desecrated, true);
  await assert.rejects(advise({ ...req, version: '99.0.0' }), /未安装/);
  await assert.rejects(advise({ ...req, region: 'cn' }), /国际服/);
});

test('AT-04 数据差异、证据绑定、幂等导入与失败后的回退', (t) => {
  const dir = temp(t),
    store = temp(t);
  const mods = json(join(baselineDir, 'mods.json')),
    bases = json(join(baselineDir, 'base_items.json'));
  // 生成带真实结构的受控版本，变更一个权重并增加一个底材。
  mods.patch = bases.patch = '9.9.9';
  mods.mods[0].tiers[0].weight += 3;
  bases.items.push({ ...bases.items[0], id: 'TestBase' });
  const save = () => {
    writeFileSync(join(dir, 'mods.json'), JSON.stringify(mods));
    writeFileSync(join(dir, 'base_items.json'), JSON.stringify(bases));
  };
  save();
  const input = { action: 'import', directory: dir, source: '受控测试' };
  const one = manage(input, store),
    two = manage(input, store);
  assert.deepEqual(one, two);
  assert.deepEqual(one.diff.bases.added, ['TestBase']);
  assert.ok(one.diff.tiers.changed.includes(mods.mods[0].id + '/' + mods.mods[0].tiers[0].name));
  assert.equal(snapshot(undefined, store).modelled, false);
  const review = {
    dataHash: one.dataHash,
    region: 'international',
    version: '9.9.9',
    engineCommit: pin,
    rulesEvidence: '受控规则样本',
    weightsEvidence: '受控权重样本',
    tabletEvidence: '受控碑牌样本',
    regressionEvidence: '受控回归样本',
  };
  assert.equal(manage({ ...input, review }, store).modelled, true);
  // 改动后的哈希不再接受旧验算；坏引用也不得替换已验证快照。
  delete mods.mods[0].tiers[0].weight;
  save();
  const diff = manage({ ...input, action: 'diff' }, store);
  assert.equal(diff.diff.missingWeights.length, 1);
  assert.throws(() => manage({ ...input, review }, store), /不符/);
  assert.throws(() => manage({ ...input, review: { ...review, dataHash: diff.dataHash } }, store), /缺权重/);
  bases.items[0].pools.normal.prefixes.push('missing');
  save();
  assert.throws(() => manage(input, store), /未匹配/);
  assert.equal(snapshot(undefined, store).modelled, true);
  assert.equal(manage({ action: 'rollback' }, store).version, '9.9.9');
  assert.equal(snapshot(undefined, store).modelled, false);
  const clean = temp(t);
  bases.items[0].pools.normal.prefixes.pop();
  save();
  manage(input, clean);
  assert.equal(manage({ action: 'rollback' }, clean).version, '0.5.0');
});

test('AT-05 三种碑牌、自适应成本界与槽位上限', async () => {
  for (const base of ['祭祀碑牌', '神庙碑牌', '监督者碑牌']) {
    const req = { ...ring, ...historical, base, action: 'tablet', targets: ['怪群大小'], basePrice: 1 };
    const result = await advise(req);
    assert.ok(result.plans.length && result.adaptive.feasible && result.weightEvidence.includes('Morce'));
    assert.ok(['exact', 'upper', 'lower'].includes(result.adaptive.bound));
    assert.equal(result.adaptive.breakEven, result.adaptive.remainingCost + 1);
    await assert.rejects(
      advise({ ...req, targets: ['怪群大小', '物品稀有度', 'Tablets/MapMonsterEffectiveness'] }),
      /槽位/
    );
  }
});

test('AT-06 半成品挂单、缺价、成交和重购底材', async () => {
  const quote = {
    ...historical,
    region: 'international',
    unit: 'exalt-equivalent',
    kind: 'listing',
    at: '2026-12-06',
    source: '样本',
    value: 100,
  };
  const candidate = { base: '戒指', level: 82, targets: ['生命'], basePrice: 1, sale: quote };
  const r = await advise({
    ...historical,
    version: '0.5.0',
    action: 'compare',
    candidates: [candidate, { ...candidate, sale: null }],
  });
  const [priced, missing] = r.candidates;
  assert.equal(
    priced.valuation.margin,
    100 - (priced.plans[0].expectedCurrency + priced.plans[0].expectedAttempts)
  );
  assert.equal(priced.valuation.observedSalesPerHour, null);
  assert.equal(priced.valuation.openSlotsUpper.prefixes, 2);
  assert.equal(missing.valuation.margin, null);
  const sold = await advise({
    ...candidate,
    ...historical,
    action: 'value',
    sale: { ...quote, kind: 'sale', soldCount: 4, windowHours: 2 },
  });
  assert.equal(sold.valuation.observedSalesPerHour, 2);
  await assert.rejects(
    advise({ ...candidate, ...historical, action: 'value', sale: { ...quote, league: '其他' } }),
    /同联盟/
  );
});

test('AT-07 真实 CLI 问法与有限时间搜索', async () => {
  // “82 物等戒指能洗 T1 火抗吗”经过真实标准输入，JSON 必须能直接供 Agent 读取。
  const out = execFileSync(process.execPath, ['scripts/advisor.mjs'], {
    encoding: 'utf8',
    input: JSON.stringify({ ...ring, action: 'lookup', mod: '火抗' }),
  });
  assert.equal(JSON.parse(out).mods[0].tiers.at(-1).ilvl, 82);
  const r = await advise({
    ...ring,
    ...historical,
    action: 'plan',
    maxMillis: 1,
    targets: ['生命', '最大魔力', '火抗', '冰抗', '电抗'],
  });
  assert.equal(r.search, 'truncated');
  assert.equal(r.region, 'international');
  assert.equal(r.version, '0.5.0');
  if (r.plans.length) assert.ok(r.bestKnownCostUpper >= 0);
});

// 使用临时请求文件和标准输入核对编码边界，断言真实 CLI 的结果和退出状态。
test('中文 JSON 文件和标准输入兼容 UTF-8 BOM', (t) => {
  const cli = 'scripts/advisor.mjs';
  const path = join(temp(t), '中文 请求.json');
  const request = JSON.stringify({ ...ring, action: 'lookup', mod: '火抗' });

  // 含空格的文件名与管道请求应得到完全相同的中文词缀查询结果。
  const expected = execFileSync(process.execPath, [cli], { input: request, encoding: 'utf8' });
  assert.equal(JSON.parse(expected).mods[0].tiers.at(-1).ilvl, 82);
  for (const input of [request, '\uFEFF' + request]) {
    writeFileSync(path, input);
    assert.equal(execFileSync(process.execPath, [cli, path], { encoding: 'utf8' }), expected);
    assert.equal(execFileSync(process.execPath, [cli], { input, encoding: 'utf8' }), expected);
  }

  // 空文档、多余的标记和损坏的 JSON 均需保留原有的结构化报错。
  for (const input of ['', '\uFEFF', '\uFEFF\uFEFF' + request, '{']) {
    const result = spawnSync(process.execPath, [cli], { input, encoding: 'utf8' });
    assert.equal(result.status, 1);
    assert.ok(JSON.parse(result.stderr).error);
  }

  // 字符串内部的标记属于用户数据，区服名被改变后应进入业务校验。
  const input = JSON.stringify({ ...JSON.parse(request), region: 'inter\uFEFFnational' });
  const result = spawnSync(process.execPath, [cli], { input, encoding: 'utf8' });
  assert.equal(result.status, 1);
  assert.equal(JSON.parse(result.stderr).error, '当前仅支持国际服');
});

test('AT-08 缓存一小时、强刷、上游未变、失败与新联盟', async (t) => {
  const dir = temp(t),
    now = Date.parse('2026-12-07T01:00:00Z');
  let calls = 0;
  const get = async () => {
    calls++;
    return Response.json(sheet);
  };
  const req = { version: '0.5.0', league: sheet.league };
  const first = await market(req, dir, now, get);
  assert.equal(first.info.status, 'checked');
  const cached = await market({ ...req, overrides: { prices: { exalt: 17 } } }, dir, now + 3599999, get);
  assert.equal(cached.sheet.prices.exalt, 17);
  assert.equal(calls, 1);
  const next = await market(req, dir, now + 3600000, get);
  assert.equal(calls, 2);
  assert.equal(next.info.quoteDate, first.info.quoteDate);
  assert.equal(next.sheet.prices.exalt, sheet.prices.exalt);
  await market({ ...req, refresh: true }, dir, now + 3600100, get);
  assert.equal(calls, 3);
  const failed = await market({ ...req, refresh: true }, dir, now + 3600200, async () => {
    throw new Error('模拟断网');
  });
  assert.equal(failed.info.status, 'historical');
  assert.equal(failed.info.quoteDate, first.info.quoteDate);
  const freshLeague = await market({ ...req, league: '未来联盟' }, dir, now, get);
  assert.equal(freshLeague.info.status, 'missing');
  assert.deepEqual(freshLeague.sheet.prices, {});
});

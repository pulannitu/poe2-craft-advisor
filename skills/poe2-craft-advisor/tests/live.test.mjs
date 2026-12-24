import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { advise } from '../scripts/advisor.mjs';
import { live } from '../scripts/live-source.mjs';

import { catalog, resolveItem } from '../scripts/item-catalog.mjs';
import { market } from '../scripts/market.mjs';

const version = '1.0.0';
const league = 'Conquerors of Wraeclast';
const ref = { action: 'reference', version, item: '君王铁锭' };
const order = { action: 'quote', version, league, items: [{ item: '君王鐵錠', quantity: 2 }] };
const id = 'sovereign-iron';
const metadata = 'Metadata/Items/Currency/ConquerorsReforgeWeaponHigh';

/** 核对三语名称、报价身份和异常分组，不依赖真实行情波动。 */
test('AT-05 九种印记与无效报价隔离', async t => {
  const dir = mkdtempSync(join(tmpdir(), '印记 行情-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const entries = catalog.filter(e => e.category === 'Forgemarks');
  assert.equal(new Set(entries.map(e => e.metadata)).size, 9);
  assert.equal(new Set(entries.map(e => e.id)).size, 9);
  for (const entry of entries) {
    for (const name of Object.values(entry.names)) assert.equal(resolveItem(name).entry.id, entry.id);
  }
  // 不同材料给定不同价格，换序返回，确认按唯一标识匹配。
  const feed = { core: { primary: 'divine', rates: { exalted: 100 } },
    items: entries.map(e => ({ name: e.names.us, category: e.category, id: e.id })),
    lines: entries.map((e, i) => ({ id: e.id, primaryValue: i + 1 })).reverse() };
  const q = await live({ ...order, items: entries.map(e => ({ item: e.names.tw, quantity: 2 })) },
    { dir, fetcher: async () => Response.json(feed) });
  assert.deepEqual(q.lines.map(x => x.unitDivine), [1, 2, 3, 4, 5, 6, 7, 8, 9]);
  // 整表定价不从交易所缓存回填，手动覆盖也不能修改下次请求。
  const req = { version, league };
  const raw = { patch: version, league, unit: 'exalt-equivalent', updated: '2026-12-24',
    prices: { regal: 1 }, forgemarks: { iron: 4, hide: 0, gold: -1, other: 5 } };
  const r = await market(req, dir, Date.now(), async () => Response.json(raw));
  assert.deepEqual(r.sheet.forgemarks, { iron: 4 });
  assert.deepEqual(r.info.invalidForgemarks, ['hide', 'gold', 'other']);
  const manual = await market({ ...req, overrides: { forgemarks: { hide_greater: 7 } } }, dir);
  assert.equal(manual.sheet.forgemarks.hide_greater, 7);
  assert.deepEqual((await market(req, dir)).sheet.forgemarks, { iron: 4 });
  await assert.rejects(market({ ...req, overrides: { forgemarks: { bogus: 7 } } }, dir), /无效印记/);
});

/** 按给定语言构造同一物品的最小页面，返回带嵌套标签和干扰信息的测试文本。 */
function page(lang) {
  // 故意让标题和其他物品效果不可信，确保只从指定区域提取数据。
  const name = { cn: '君王之铁', tw: '君王鐵錠', us: 'Sovereign Iron' }[lang];
  return `<title>错误标题</title><div class="itemHeader"><span class="lc">${name}</span></div>
    <div class="content"><div class="explicitMod">替换为<span>完美印记</span></div>
    <div class="default fst-italic">用于武器</div></div><div class="itemboximage"></div>
    <div class="name">BaseType <span></span></div><div class="value">Sovereign Iron</div>
    <div class="name">BaseType </div><div class="value">${name}</div>
    <div class="name">Metadata</div><div class="value">${metadata}</div>
    <div class="explicitMod">不可混入</div>`;
}

/** 以指定单价构造交易所样本，故意打乱两表顺序，返回全新对象。 */
function prices(value = 3.35) {
  return {
    core: { primary: 'divine', rates: { exalted: 193 } },
    items: [{ id, name: 'Sovereign Iron', category: 'Forgemarks' },
      { id: 'sanguine-iron', name: 'Sanguine Iron', category: 'Forgemarks' }],
    lines: [{ id: 'sanguine-iron', primaryValue: 0.7 }, { id, primaryValue: value }],
  };
}

/** 按测试上下文建立隔离缓存与可控网络，返回调用入口和请求记录。 */
function harness(t) {
  const dir = mkdtempSync(join(tmpdir(), '实时 查询-'));
  // 每例独占缓存，避免线上行情与并行测试互相影响。
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const calls = [];
  const env = {
    dir, now: Date.UTC(2026, 11, 16),
    reply: (url) => url.host === 'poe2db.tw'
      ? new Response(page(url.pathname.split('/')[1]), { headers: { 'Content-Type': 'text/html' } })
      : Response.json(prices()),
    // 记录所有请求，离线和输入校验用例验证这里的计数不变。
    fetcher: async (input, options) => {
      assert.equal(options.redirect, 'error');
      const url = new URL(input);
      calls.push(url);
      return env.reply(url);
    },
  };
  return { env, calls, run: (request = order) => live(request, env) };
}

// 简繁名称通过同一标识相认，别名不能当作页面译名输出。
test('资料核对三语、别名与效果边界，错页降级', async (t) => {
  const { run, calls, env } = harness(t);
  for (const item of ['君王之铁', '君王鐵錠', '君王铁锭', '  sovereign  IRON ']) {
    const result = await run({ ...ref, item });
    assert.equal(result.metadata, metadata);
    assert.equal(result.pages.cn.name, '君王之铁');
    assert.equal(result.pages.tw.name, '君王鐵錠');
    assert.equal(result.pages.us.name, 'Sovereign Iron');
    assert.deepEqual(result.pages.cn.effects, ['替换为完美印记']);
    assert.equal(result.pages.cn.usage, '用于武器');
  }
  assert.equal(calls.length, 3);
  // 错误标识不能污染原先的有效缓存。
  env.reply = () => new Response(page('cn').replace(metadata, metadata + 'X'), { headers: { 'Content-Type': 'text/html' } });
  assert.equal((await run({ ...ref, refresh: true })).pages.cn.status, 'historical');
  env.now += 86400000;
  await run(ref);
  assert.equal(calls.length, 9);
});

// 同分类按标识合并请求，装备与缺价不会隐式计零。
test('交易所按标识关联，保留部分小计和缺项', async (t) => {
  const { run, calls } = harness(t);
  const result = await run();
  assert.deepEqual(result.total, { divine: 6.7, exalted: 1293.1 });
  assert.equal(calls[0].searchParams.get('league'), league);
  assert.equal(calls[0].searchParams.get('type'), 'Forgemarks');
  const partial = await run({ ...order, refresh: true, items: [...order.items,
    { item: '血色之铁', quantity: 1 }, { item: '凋零法杖', quantity: 1 }] });
  assert.equal(calls.length, 2);
  assert.equal(partial.total, null);
  assert.equal(partial.subtotal.divine, 7.4);
  assert.equal(partial.missing.length, 1);
});

// 缓存复用至一小时边界，强刷、历史兜底和硬核联盟各自隔离。
test('时间、强刷、离线、缓存损坏与联盟隔离', async (t) => {
  const { run, calls, env } = harness(t);
  await run();
  env.now += 3599999;
  assert.equal((await run()).lines[0].status, 'cached');
  env.now++;
  await run();
  assert.equal(calls.length, 2);
  env.reply = () => { throw new Error('断网'); };
  assert.equal((await run({ ...order, refresh: true })).lines[0].status, 'historical');
  assert.equal((await run({ ...order, offline: true, league: 'HC ' + league })).total, null);
  writeFileSync(join(env.dir, readdirSync(env.dir)[0]), '{');
  assert.equal((await run({ ...order, offline: true })).total, null);
  assert.equal(calls.length, 3);
});

// 结构异常不输出总价，不把错误结果写入缓存。
test('不信任重复标识、币种变更、无汇率、零价和错分类', async (t) => {
  const { run, env } = harness(t);
  for (const change of [
    d => d.lines.push(d.lines[1]), d => d.items.push(d.items[0]), d => { d.core.primary = 'chaos'; },
    d => { d.lines[1].primaryValue = 0; }, d => { d.items[0].category = 'Currency'; },
    d => { d.core.rates.exalted = null; },
  ]) {
    const d = prices();
    change(d);
    env.reply = () => Response.json(d);
    assert.equal((await run({ ...order, refresh: true })).total, null);
  }
});

// 版本、联盟、路径与数量必须在发起请求前校验。
test('非法请求零联网，离线调用可独立于原引擎', async (t) => {
  const { run, calls } = harness(t);
  for (const req of [{ ...ref, version: '0.5.0' }, { ...order, league: 'Standard' },
    { ...order, offline: true, refresh: true }, { ...order, items: Array(51).fill(order.items[0]) },
    ...[0, -1, 0.01, Infinity].map(quantity => ({ ...order, items: [{ item: id, quantity }] })),
    ...['../x', 'https://example.com', '%2e%2e'].map(item => ({ ...ref, item }))]) {
    await assert.rejects(run(req));
  }
  assert.equal(calls.length, 0);
  const missing = await advise({ ...ref, item: '未知中文', offline: true });
  assert.equal(missing.status, 'missing');
});

// 先挂起旧请求，再让新请求先写入，确认最终读取的是更新价格。
test('并发乱序仍保留较新响应', async (t) => {
  const { run, env } = harness(t);
  const slow = Promise.withResolvers();
  env.reply = () => slow.promise;
  const first = run();
  env.now += 2;
  env.reply = () => Response.json(prices(4));
  await run();
  slow.resolve(Response.json(prices(2)));
  await first;
  assert.equal((await run()).total.divine, 8);
});

// 受限地址、状态码和流式大小均由公共来源层拦截，错误不会成为行情。
test('歧义、超时、响应上限、重定向与限流', async (t) => {
  const { run, env, calls } = harness(t);
  assert.equal((await run({ ...ref, item: '铁锭' })).candidates.length, 3);
  assert.equal(calls.length, 0);
  env.reply = () => { throw new DOMException('超过时限', 'TimeoutError'); };
  assert.equal((await run()).total, null);
  env.reply = () => new Response(' '.repeat(4194305), { headers: { 'Content-Type': 'application/json' } });
  assert.match((await run()).lines[0].error, /过大/);
  env.reply = () => Response.redirect('https://example.com');
  assert.equal((await run()).total, null);
  env.reply = () => new Response('', { status: 429, headers: { 'Retry-After': '60' } });
  await run();
  assert.equal((await run({ ...order, refresh: true })).total, null);
  assert.equal(calls.length, 4);
  env.now += 60000;
  env.reply = () => Response.json(prices());
  assert.equal((await run()).total.divine, 6.7);
});

// 不同分类可能采样于不同时间，禁止用其中一个汇率覆盖另一个。
test('跨分类汇率冲突保留 D，缺少整单换算时不报总价', async (t) => {
  const { run, env } = harness(t);
  env.reply = url => url.searchParams.get('type') === 'Currency' ? Response.json({
    core: { primary: 'divine', rates: { exalted: 200 } },
    items: [{ id: 'perfect-exalted-orb', category: 'Currency', name: 'Perfect Exalted Orb' }],
    lines: [{ id: 'perfect-exalted-orb', primaryValue: 1.26 }],
  }) : Response.json(prices());
  const result = await run({ ...order, items: [...order.items, { item: '完美崇高石', quantity: 2 }] });
  assert.equal(result.total, null);
  assert.deepEqual(result.subtotal, { divine: 9.22, exalted: null });
  assert.match(result.warning, /汇率/);
  await assert.rejects(run({ ...order, overrides: { prices: {} } }), /覆盖/);
});

// 某个语言页面缺失字段时，仍可单独使用其他已经核对的页面。
test('缺译、错页与目录外英文页面核对', async (t) => {
  const { run, env } = harness(t);
  env.reply = url => {
    const lang = url.pathname.split('/')[1];
    const html = page(lang).replace('君王之铁</div>', '</div>');
    return new Response(html, { headers: { 'Content-Type': 'text/html' } });
  };
  const result = await run(ref);
  assert.equal(result.status, 'partial');
  assert.equal(result.pages.cn.status, 'missing');
  assert.equal(result.pages.tw.name, '君王鐵錠');
  assert.equal((await run({ ...ref, item: 'Unknown Item' })).status, 'missing');
  // 同一英文物品在三种语言中须有相同标识，拼错路径不应误配其他名称。
  env.reply = url => new Response(page(url.pathname.split('/')[1])
    .replaceAll('Sovereign Iron', 'Example Orb').replace(metadata, 'Metadata/Items/Currency/Example'),
    { headers: { 'Content-Type': 'text/html' } });
  assert.equal((await run({ ...ref, item: 'Example Orb' })).status, 'matched');
});

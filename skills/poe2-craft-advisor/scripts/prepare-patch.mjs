import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { engineFor, json, league, loadEngine, publish, release, releasePin, requireValue, runtime, verifyEngine } from './runtime.mjs';
import { manage, verifiedPool } from './snapshots.mjs';
import { matches } from './market.mjs';

// 四张表取自同一客户端构建。浮动地址更新后禁止把新数据标成旧版本。
const build = '1.0.0.2.8';
const hashes = {
  mods: 'f07c3b90cecd2167eb282117fc8cff62a1745b2150fbe8bb452c120c921a0ef3',
  base_items: '8116f0177c49cf6bf657fc416bdabb3bba43ee2e34efdacf546ef2e247012475',
  mods_by_base: 'fdcab0eed044f0ff343cf81a01c85debe1aec417af578ee88c5c79b85945725d',
  tags: '3760ed3c9043633190452500891bb8df926e9563e8a9df0031bee43ce901ec4c',
};
const cache = join(runtime, 'sources');
const output = join(runtime, 'patches', build);
const armour = new Set(['Body_Armours', 'Gloves', 'Boots', 'Helmets']);
const shields = new Set(['Tower Shields', 'Targes', 'Crest Shields']);

/** 读取固定来源或本地缓存，核对摘要并将实际来源写入清单，返回原文。 */
async function source(file, url, expected, manifest, download) {
  const path = join(cache, file);
  const cached = existsSync(path);
  if (!cached && !download) {
    requireValue(!expected, '缺少来源 ' + file);
    return null;
  }
  // 社区页暂不可达时保留查询能力，绝不回填旧版权重。
  let bytes;
  if (cached) bytes = readFileSync(path);
  else {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(90000), redirect: 'error' });
      requireValue(response.ok, 'HTTP ' + response.status);
      bytes = Buffer.from(await response.arrayBuffer());
    } catch (error) {
      if (expected) throw error;
      console.error(file, error.message);
      return null;
    }
  }
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  requireValue(!expected || sha256 === expected, '来源构建或哈希不符 ' + file);
  if (!cached) {
    const temp = path + '.' + process.pid + '.tmp';
    writeFileSync(temp, bytes);
    renameSync(temp, path);
  }
  manifest[file] = { url, sha256 };
  return bytes.toString('utf8');
}

/** 根据类别和标签生成稳定的池标识，保留原有防具及元素池的命名。 */
function poolId(category, tags) {
  if (armour.has(category) || category === 'Shields') {
    const suffix = category === 'Shields' ? '_shield' : '_armour';
    const tag = tags.find((t) => /^(str|dex|int)(_dex|_int)*_(armour|shield)$/.test(t) && t.endsWith(suffix));
    return category + '_' + (tag ? tag.slice(0, -suffix.length) : 'other');
  }
  if (tags.includes('cannon')) return category + '_cannon';
  if (!tags.some((t) => /^no_.*_spell_mods$/.test(t))) return category;
  const allowed = ['cold', 'fire', 'lightning', 'chaos', 'physical'].filter((e) => !tags.includes('no_' + e + '_spell_mods'));
  requireValue(allowed.length === 1, '无法辨认元素限制 ' + category);
  return category + '_' + allowed[0];
}

/** 按实际普通池与标签归并可辨认的底材，返回分组和对应社区页名。 */
function groupBases(raw, categories) {
  const groups = new Map();
  const tags = new Set(raw.tags);
  // 保留明确支持的装备类，忽略未发布、占位及仅供传奇物品使用的底材。
  for (const [cls, variants] of Object.entries(raw.mods_by_base)) {
    const category = shields.has(cls) ? 'Shields' : categories.get(cls);
    if (!category) continue;
    for (const [signature, variant] of Object.entries(variants)) {
      const keys = signature.split(',');
      if (keys.includes('not_for_sale') || !variant.mods.prefix || !variant.mods.suffix) continue;
      const names = variant.bases.filter((path) => !path.includes('Unique'))
        .map((path) => raw.base_items[path])
        .filter((b) => b?.release_state === 'released' && b.name && !b.name.startsWith('[DNT'))
        .map((b) => b.name);
      if (!names.length) continue;
      requireValue(keys.every((k) => tags.has(k)), '底材标签未收录 ' + signature);
      const id = poolId(category, keys);
      const { prefix, suffix } = variant.mods;
      const pool = { prefix, suffix };
      const page = armour.has(category) ? id : cls.replaceAll(' ', '_');
      const group = groups.get(id) ?? { id, category, cls, page, pool, names: new Set(), variants: [] };
      // 若同名标识实际含不同普通池，拒绝静默取第一项。
      requireValue(JSON.stringify(group.pool) === JSON.stringify(pool), '同一标识存在不同词缀池 ' + id);
      group.variants.push(keys);
      for (const name of names) group.names.add(name);
      groups.set(id, group);
    }
  }
  return [...groups.values()].sort((a, b) => a.id.localeCompare(b.id, 'en'));
}

/** 用前后缀、家族、物等和阶名唯一配对，返回权重值与待核实原因。 */
function weightFor(rows, mod) {
  const matches = rows.filter((r) => r.type === mod.generation_type && r.family === mod.groups[0]
    && r.ilvl === mod.required_level && r.name === mod.name);
  if (matches.length !== 1) return { weight: null, issue: matches.length ? '歧义' : '未匹配' };
  const row = matches[0];
  if (row.weight === 1) return { weight: null, issue: '疑似占位' };
  if (row.weight < 0) return { weight: null, issue: '无效权重' };
  return { weight: row.weight };
}

/** 用原始社区行独立计算每阶达标概率，返回已通过的样本数，任何偏差立即停止发布。 */
function verifyOdds(engine, data, base, rows) {
  let checks = 0;
  const pool = base.pools.normal;
  for (const id of [...pool.prefixes, ...pool.suffixes]) {
    const mod = data.mods.get(id);
    // 每一阶在刚达到物等和全阶开放时各验算一次。
    for (const [i, tier] of mod.tiers.entries()) {
      for (const level of [tier.ilvl, 100]) {
        const available = rows.filter((r) => r.ilvl <= level);
        const denominator = available.reduce((n, r) => n + r.weight, 0);
        const names = new Set(mod.tiers.slice(i).map((t) => t.name));
        const numerator = available.filter((r) => r.type === mod.type && r.family === mod.family && names.has(r.name))
          .reduce((n, r) => n + r.weight, 0);
        const step = { currency: 'transmute', tier: 'base', add: id, minTierIndex: i };
        const result = engine.evaluatePlanFrom(data, engine.whiteItem(base, level), [step]);
        requireValue(Math.abs(result.total - numerator / denominator) <= 1e-9, '概率验算失败 ' + tier.code);
        checks++;
      }
    }
  }
  return checks;
}

/** 把一个原始词缀组转为由弱到强的阶级列表，返回可供引擎索引的普通词缀。 */
function buildMod(group, type, key, codes, raw, rows, helpers) {
  const id = group.id + '/' + key;
  const tiers = Object.keys(codes).map((code) => {
    const mod = raw.mods[code];
    requireValue(mod?.generation_type === type && mod.required_level === codes[code], '词缀引用错误 ' + code);
    // 标签仅用于确认词缀在该池可生成，不能把客户端的占位数当作概率权重。
    requireValue(group.variants.every((tags) => helpers.resolveWeight(mod, tags) > 0), '底材标签与词缀池不符 ' + code);
    return {
      code, name: mod.name || code, ilvl: mod.required_level,
      ...weightFor(rows, mod),
      ranges: mod.stats.map((s) => helpers.shownRange(s.id, [s.min, s.max])),
      stats: mod.stats.map((s) => s.id),
    };
  }).sort((a, b) => a.ilvl - b.ilvl);
  const first = raw.mods[tiers[0].code];
  return {
    id, group: key, field: key, type, source: 'normal', family: first.groups[0], families: first.groups,
    tags: first.implicit_tags, categories: tiers[0].stats, tiers,
    text: helpers.templateFixedRoll(helpers.cleanText(first.text), tiers),
  };
}

/** 根据固定采集日期和下载选项准备候选文件，返回可复核的来源与各池覆盖。 */
async function prepare(date, download) {
  requireValue(/^\d{4}-\d{2}-\d{2}$/.test(date) && new Date(date).toISOString().startsWith(date), '请提供采集日期 YYYY-MM-DD');
  verifyEngine(release);
  const root = engineFor(release).directory;
  const helpers = {};
  // 仅导入受信任固定提交中的纯转换函数，不执行带写入副作用的上游刷新脚本。
  for (const file of ['variants', 'displayUnits', 'modText', 'poe2db']) {
    Object.assign(helpers, await import(pathToFileURL(join(root, 'tools/refresh', file + '.mjs')).href));
  }
  mkdirSync(join(cache, 'poe2db'), { recursive: true });
  const files = {}, raw = {};
  for (const [name, hash] of Object.entries(hashes)) {
    const url = 'https://repoe-fork.github.io/poe2/' + name + '.json';
    raw[name] = JSON.parse(await source('repoe_' + name + '.json', url, hash, files, download));
  }
  const classes = new Map(Object.entries(helpers.CATEGORY_CLASS).map(([key, value]) => [value, key]));
  for (const cls of ['One Hand Swords', 'Two Hand Swords', 'One Hand Axes', 'Two Hand Axes',
    'Claws', 'Daggers', 'Flails', 'Traps', 'Talismans']) classes.set(cls, cls.replaceAll(' ', '_'));
  const groups = groupBases(raw, classes);
  const items = [], mods = [], coverage = {}, pages = new Map();
  // 同一类别的元素池共用来源页，分别检查自身的可生成词缀。
  for (const group of groups) {
    const { id, page, category, cls } = group;
    if (!pages.has(page)) {
      const html = await source('poe2db/' + page + '.html', 'https://poe2db.tw/us/' + page, null, files, download);
      pages.set(page, html ? helpers.parsePoe2dbHtml(html).normal ?? [] : []);
    }
    const rows = pages.get(page);
    const normal = { prefixes: [], suffixes: [] };
    const issues = [];
    let total = 0;
    for (const [type, entries] of Object.entries(group.pool)) {
      for (const [key, codes] of Object.entries(entries)) {
        const mod = buildMod(group, type, key, codes, raw, rows, helpers);
        mods.push(mod);
        normal[type + 'es'].push(mod.id);
        total += mod.tiers.length;
        for (const tier of mod.tiers) {
          if (tier.issue) issues.push({ mod: mod.id, code: tier.code, reason: tier.issue });
        }
      }
    }
    const pools = { normal, essence: { prefixes: [], suffixes: [] }, desecrated: { prefixes: [], suffixes: [] } };
    items.push({ id, name: id, category, class: cls, bases: [...group.names].sort(), pools });
    coverage[id] = { page, total, communityRows: rows.length, issues };
  }
  // 构建信息和输入摘要随表参与哈希；额外报告便于定位单个缺口。
  const metadata = { patch: release, sourceBuild: build, region: 'international', generated: date };
  const manifest = { ...metadata, engineCommit: releasePin, converter: 1, files };
  const report = { manifest, coverage, unsupported: ['essence', 'desecrated', 'rune', 'tablet', 'league'] };
  const bases = { ...metadata, items };
  const modTable = { ...metadata, manifest, weightsSource: 'PoE2DB DropChance（普通池，未核实项为 null）', mods };
  const [engine] = await loadEngine(release);
  const data = engine.indexPatch(modTable, bases);
  const scopes = [];
  let checks = 0;
  // 对已复核的完整池逐阶独立求和；社区页的分母无需依赖引擎的池计算。
  for (const base of items) {
    const summary = coverage[base.id];
    if (summary.issues.length || summary.total !== summary.communityRows || !verifiedPool(base, mods)) continue;
    const rows = pages.get(summary.page);
    checks += verifyOdds(engine, data, base, rows);
    scopes.push({ base: base.id, action: 'probability', currency: 'transmute', orbTier: 'base', rarity: 'normal' });
  }
  const dataHash = createHash('sha256').update(JSON.stringify({ bases, mods: modTable })).digest('hex');
  const request = { action: 'import', directory: output, activate: false, source: 'RePoE ' + build + ' + PoE2DB' };
  const review = scopes.length ? {
    dataHash, region: 'international', version: release, engineCommit: releasePin, scopes,
    rulesEvidence: '固定引擎 packages/engine/src/probability.ts 普通白底蜕变模型，前后缀合池',
    weightsEvidence: 'coverage.json 中对应 PoE2DB 普通池完整匹配，仅适用列出的底材',
    regressionEvidence: 'prepare-patch.mjs 逐阶核对 ' + checks + ' 次，数据摘要 ' + dataHash,
  } : undefined;
  publish(output, 'base_items.json', bases);
  publish(output, 'mods.json', modTable);
  publish(output, 'coverage.json', { ...report, dataHash, checks, scopes });
  publish(output, 'lookup.json', request);
  publish(output, 'verified.json', { ...request, review });
  return { output, dataHash, pools: items.length, mods: mods.length, checks, verified: scopes.map((s) => s.base) };
}

// 默认只读本地来源，显式请求时才联网补齐缓存。
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  console.log(JSON.stringify(process.argv[2] === '--shipped' ? prepareShipped() :
    await prepare(process.argv[2], process.argv.includes('--download'))));

/** 从固定检出目录准备新版四表，将已核对的结构表暂存到指定快照目录并返回摘要。 */
export function prepareShipped(snapshotDir = undefined, generation = 3) {
  // 旧代仅用于复现和回退，正常安装总是暂存当前代次。
  requireValue([2, 3].includes(generation), '未知发布代次');
  verifyEngine(release, generation);
  const { directory } = engineFor(release, generation);
  const dir = join(directory, 'data/patches', release);
  const bases = json(join(dir, 'base_items.json'));
  const mods = json(join(dir, 'mods.json'));
  const essences = json(join(dir, 'essences.json'));
  const prices = json(join(dir, 'prices.json'));
  // 生成报告和两张结构表必须独立指向相同客户端，行情只核对版本和报价。
  const report = readFileSync(join(directory, 'docs/refresh-1.0.0-diff.md'), 'utf8');
  requireValue(report.includes('RePoE client ' + build + ',') &&
    [bases, mods].every((t) => t.source.includes('client ' + build + ')')) &&
    [bases, mods, essences].every((t) => t.patch === release && t.generated === '2026-12-13'),
    '缺少同版构建和生成日期证据');
  requireValue(matches(prices, { version: release, league }), '发布报价不匹配');
  // 精华确定性词缀只参与来源查询，不把零权重带入普通分母。
  const lookup = new Map(mods.mods.map((m) => [m.id, m]));
  for (const essence of essences.essences) {
    for (const [tier, ids] of Object.entries(essence.tiers)) {
      const source = tier === 'PERFECT' ? 'perfect_essence' : 'essence';
      requireValue(ids.every((id) => lookup.get(id)?.source === source &&
        lookup.get(id).tiers.every((t) => t.weight === 0)), '精华映射错误 ' + essence.name);
    }
  }
  return manage({ action: 'stage', generation }, snapshotDir, {
    bases: { ...bases, sourceBuild: build }, mods: { ...mods, sourceBuild: build }, essences,
  });
}

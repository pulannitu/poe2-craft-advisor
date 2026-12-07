import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, rmdirSync } from 'node:fs';
import { join } from 'node:path';
import { baseline, baselineDir, json, pin, publish, requireValue, runtime } from './runtime.mjs';

const store = join(runtime, 'snapshots');

/** 从指定上游目录读取两张游戏表，行情独立更新。 */
function readTables(dir) {
  return { bases: json(join(dir, 'base_items.json')), mods: json(join(dir, 'mods.json')) };
}

/** 核对两个版本集合，返回新增、移除及内容变化的稳定键。 */
function changes(before, after, key) {
  const older = new Map(before.map((row) => [key(row), JSON.stringify(row)]));
  const newer = new Map(after.map((row) => [key(row), JSON.stringify(row)]));
  return {
    added: [...newer.keys()].filter((id) => !older.has(id)).sort(),
    removed: [...older.keys()].filter((id) => !newer.has(id)).sort(),
    changed: [...newer.keys()].filter((id) => older.has(id) && older.get(id) !== newer.get(id)).sort(),
  };
}

/** 将词缀各阶的权重、物等和区间展开，以便定位版本差异。 */
function tiers(table) {
  return table.mods.mods.flatMap((mod) =>
    mod.tiers.map((t) => ({ id: mod.id + '/' + t.name, ilvl: t.ilvl, weight: t.weight, ranges: t.ranges }))
  );
}

/** 校验新表内的结构和引用，返回缺失权重与新机制以限制计算范围。 */
function inspect(table) {
  const { bases, mods } = table;
  requireValue(
    mods.patch === bases.patch && /^\d+\.\d+\.\d+[a-z]?$/.test(mods.patch),
    '游戏表版本不一致或版本格式错误'
  );
  requireValue(
    [bases.region, mods.region].every((r) => r === undefined || r === 'international'),
    '候选表区服与国际服不符'
  );
  const lookup = new Map(mods.mods.map((m) => [m.id, m]));
  requireValue(lookup.size === mods.mods.length && lookup.size > 0, '词缀 ID 重复或为空');
  requireValue(
    bases.items.length && new Set(bases.items.map((b) => b.id)).size === bases.items.length,
    '底材 ID 重复或为空'
  );
  const missingWeights = [],
    mechanisms = new Set();
  // 零权重是明确的数值；缺失或负数才记为待核对。
  for (const mod of mods.mods) {
    requireValue(
      mod.id && mod.family && ['prefix', 'suffix'].includes(mod.type) && mod.tiers?.length,
      '词缀结构错误 ' + mod.id
    );
    if (!['normal', 'essence', 'desecrated', 'perfect_essence'].includes(mod.source))
      mechanisms.add(mod.source);
    for (const tier of mod.tiers) {
      requireValue(
        tier.name && Number.isInteger(tier.ilvl) && tier.ilvl >= 0 && Array.isArray(tier.ranges),
        '词缀阶级结构错误 ' + mod.id
      );
      if (!Number.isFinite(tier.weight) || tier.weight < 0) missingWeights.push(mod.id + '/' + tier.name);
    }
  }
  // 每个池中的引用必须存在，且前后缀必须对应正确槽位。
  for (const b of bases.items) {
    requireValue(
      b.id && b.name && b.category && b.pools.normal && b.pools.desecrated && b.pools.essence,
      '底材结构错误 ' + b.id
    );
    for (const [kind, group] of Object.entries(b.pools)) {
      if (!['normal', 'essence', 'desecrated', 'rune'].includes(kind)) {
        mechanisms.add(kind);
        continue;
      }
      for (const pool of kind === 'rune' ? Object.values(group) : [group]) {
        for (const [side, type] of [
          ['prefixes', 'prefix'],
          ['suffixes', 'suffix'],
        ]) {
          requireValue(Array.isArray(pool[side]), '缺少词缀池 ' + b.id);
          for (const id of pool[side])
            requireValue(lookup.get(id)?.type === type, '未匹配或槽位错误 ' + b.id + ' ' + id);
        }
      }
    }
  }
  return { missingWeights, mechanisms: [...mechanisms] };
}

/** 读取当前快照指针；未导入时返回固定基准版本。 */
function pointer(dir = store) {
  return existsSync(join(dir, 'active.json'))
    ? json(join(dir, 'active.json'))
    : { current: null, previous: null };
}

/** 读取指定版本或当前快照，返回表、来源和计算覆盖标志。 */
export function snapshot(version, dir = store) {
  const state = pointer(dir);
  for (const key of version ? [state.current, state.previous] : [state.current]) {
    if (!key) continue;
    const record = json(join(dir, key + '.json'));
    if (!version || record.table.mods.patch === version) return record;
  }
  requireValue(!version || version === baseline, '未安装对应版本 ' + version);
  return { table: readTables(baselineDir), ref: '固定引擎提交', modelled: true };
}

/** 对候选数据生成差异，按命令原子启用或回退，返回差异或切换结果。 */
export function manage(input, dir = store) {
  mkdirSync(dir, { recursive: true });
  // 锁仅保护短暂的导入/切换，读取方始终能看到完整旧版或新版。
  const lock = join(dir, 'write.lock');
  mkdirSync(lock);
  try {
    const state = pointer(dir);
    if (input.action === 'rollback') {
      requireValue(state.current !== null, '没有可回退的导入快照');
      publish(dir, 'active.json', { current: state.previous, previous: state.current });
      return { version: snapshot(undefined, dir).table.mods.patch };
    }
    const table = readTables(input.directory);
    const gaps = inspect(table);
    requireValue(
      typeof input.source === 'string' &&
        input.source.trim() &&
        table.mods.generated &&
        table.bases.generated,
      '需要来源与生成日期'
    );
    const reference = readTables(baselineDir);
    const key = (r) => r.id;
    const diff = {
      against: baseline,
      bases: changes(reference.bases.items, table.bases.items, key),
      mods: changes(reference.mods.mods, table.mods.mods, key),
      tiers: changes(tiers(reference), tiers(table), key),
      ...gaps,
    };
    const oldTiers = new Map(tiers(reference).map((t) => [t.id, t]));
    const newTiers = new Map(tiers(table).map((t) => [t.id, t]));
    Object.assign(diff.tiers, {
      details: diff.tiers.changed.map((id) => ({ id, before: oldTiers.get(id), after: newTiers.get(id) })),
    });
    // 只对已验证的机制启用概率；与基准不同的表仍可独立查询。
    const digest = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
    const dataHash = digest(table);
    const review = input.review;
    if (review) {
      requireValue(
        review.dataHash === dataHash &&
          review.engineCommit === pin &&
          review.region === 'international' &&
          review.version === table.mods.patch,
        '机制验算记录与当前数据、引擎或区服不符'
      );
      requireValue(
        ['rulesEvidence', 'weightsEvidence', 'tabletEvidence', 'regressionEvidence'].every(
          (k) => typeof review[k] === 'string' && review[k].trim()
        ),
        '需要规则、权重、碑牌及回归证据'
      );
      requireValue(!gaps.missingWeights.length && !gaps.mechanisms.length, '缺权重或未知机制，无法启用计算');
    }
    const modelled = dataHash === digest(reference) || !!review;
    const record = { table, ref: input.source, modelled, review };
    const hash = digest(record);
    if (input.action === 'import' && state.current !== hash) {
      publish(dir, hash + '.json', record);
      publish(dir, 'active.json', { current: hash, previous: state.current });
    }
    return { version: table.mods.patch, region: 'international', hash, dataHash, modelled, diff };
  } finally {
    rmdirSync(lock);
  }
}

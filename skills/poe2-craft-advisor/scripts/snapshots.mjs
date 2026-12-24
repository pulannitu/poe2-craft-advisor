import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, rmdirSync } from 'node:fs';
import { join } from 'node:path';
import { baseline, baselineDir, engineFor, shippedPin, phase3Pin, releasePin, json, release, requestVersion, publish, requireValue, runtime, verifyEngine } from './runtime.mjs';

const store = join(runtime, 'snapshots');

// 2026-12-13 交叉核验的完整普通池。任何底材、范围、词缀或权重变化都需重新核验。
const verified = {
  Body_Armours_dex: '1cad818b298c22396baa8530ff22615e9c275f37064a99c78bcf9375bd1af91b',
  Body_Armours_str: 'e38b4c4d5c22ff6e35e7f6f7dc9cdfc1cad796c350dac587fc1a7f47ccbc15da',
  Body_Armours_str_dex: '9ea1617be64621012388e17cb34c67d10d31f8b72fb987c4d9618be68d47b191',
  Boots_dex: 'b68be5f787abb22b9f742a19ac4d0c411fc712802922a173c3b0993332c877c3',
  Boots_dex_int: 'f40548c785cc711c05b249ef3a1ec18fca4672401ac6c9df16a8bb070a38c332',
  Boots_int: '93de94b2fc4983700739398a4cb1a8a2951a1fcaf02b84239485866572af7ba5',
  Boots_str: 'e1d862166180ff9b8111ddeb7005e5d87788f7e6bc43803ddeca5b952d1fa5e1',
  Boots_str_dex: '5a72a61bcfd99b03c661eb3e5ed1fcf78c03c4adc2170ed038d13f36c37e470a',
  Boots_str_int: 'b4f403534137f696e4c5a454be7f68794bf4ab3a508427f34489703460957c43',
  Bucklers: '62da137651de820f728cdfa02e4604b586c3df21510e09e70ccb49c66a0d1875',
  Helmets_dex: 'b6039a1b254cf2511c4e9d674d85c3b07ae068acae2a848228cdadca67fcf908',
  Helmets_dex_int: '7b5d251fef82e27f3f84423720941b73ec01ff2ad1c537b0e5254bf6ad045ab7',
  Helmets_int: '3d82c39315029b98392521a83a3c0a9f4feaa33ef7308d24f02bb93d01e60541',
  Helmets_str: '34c081c385b16b2aa78b947c65c5138f571348828892fe3a37f254ea602e724c',
  Helmets_str_dex: '66af51324d63c2590527c4b462cb8c05fbe63c38b97fe60ad0d8094ae95a18dd',
  Helmets_str_int: 'd57d579283335e4e64212b3cd10a196d97b51bdb94347734cf8169038c495d4f',
};

/** 根据底材和其全部普通词缀的内容摘要，判断是否与验算样本一致。 */
export function verifiedPool(base, mods) {
  const ids = new Set([...base.pools.normal.prefixes, ...base.pools.normal.suffixes]);
  return verified[base.id] === digest([base, mods.filter((mod) => ids.has(mod.id))]);
}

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
    mod.tiers.map((t, i) => ({
      // 符文变体的同名同物等并不表示同一条记录，顺序和统计项均参与标识。
      id: mod.rune ? JSON.stringify([mod.id, mod.rune, t.stats, t.ilvl, i]) : mod.id + '/' + t.name,
      rune: mod.rune, variant: mod.rune ? i + 1 : undefined, ilvl: t.ilvl, weight: t.weight, ranges: t.ranges,
      side: mod.type, family: mod.family, source: mod.source, issue: t.issue }))
  );
}

/** 校验新表内的结构和引用，返回缺失权重与新机制以限制计算范围。 */
export function inspect(table) {
  const { bases, mods } = table;
  requireValue(
    mods.patch === bases.patch && /^\d+\.\d+\.\d+[a-z]?$/.test(mods.patch),
    '游戏表版本不一致或版本格式错误'
  );
  requireValue(
    [bases.region, mods.region].every((r) => r === undefined || r === 'international'),
    '候选表区服与国际服不符'
  );
  if (mods.patch === release) {
    requireValue(mods.sourceBuild && mods.sourceBuild === bases.sourceBuild &&
      /^1\.0\.0(?:\.\d+)*$/.test(mods.sourceBuild) && mods.generated === bases.generated,
      '1.0 客户端构建或生成日期不一致');
  }
  const lookup = new Map(mods.mods.map((m) => [m.id, m]));
  requireValue(lookup.size === mods.mods.length && lookup.size > 0, '词缀 ID 重复或为空');
  requireValue(
    bases.items.length && new Set(bases.items.map((b) => b.id)).size === bases.items.length,
    '底材 ID 重复或为空'
  );
  const runes = new Set();
  const missingWeights = [],
    mechanisms = new Set();
  // 零权重保留原义，缺失、负数及新版疑似占位值需要核对。
  for (const mod of mods.mods) {
    requireValue(
      mod.id && mod.family && ['prefix', 'suffix'].includes(mod.type) && mod.tiers?.length,
      '词缀结构错误 ' + mod.id
    );
    if (!['normal', 'essence', 'desecrated', 'perfect_essence'].includes(mod.source))
      mechanisms.add(mod.source);
    if (mods.patch === release && !mod.rune) {
      requireValue(new Set(mod.tiers.map((t) => t.name)).size === mod.tiers.length &&
        mod.tiers.every((t, i) => !i || t.ilvl > mod.tiers[i - 1].ilvl), '阶级重复或顺序错误 ' + mod.id);
    }
    for (const tier of mod.tiers) {
      requireValue(
        tier.name && Number.isInteger(tier.ilvl) && tier.ilvl >= 0 && Array.isArray(tier.ranges),
        '词缀阶级结构错误 ' + mod.id
      );
      // 新客户端常以 1 代替真实权重，结构正确也不能直接参与计算。
      const suspect = mods.patch === release && (tier.issue || tier.weight === 1);
      if (!Number.isFinite(tier.weight) || tier.weight < 0 || suspect) missingWeights.push(mod.id + '/' + tier.name);
    }
  }
  // 每个池中的引用必须存在，且前后缀必须对应正确槽位。
  for (const b of bases.items) {
    requireValue(
      b.id && b.name && b.category && b.pools.normal && b.pools.desecrated && b.pools.essence,
      '底材结构错误 ' + b.id
    );
    if (mods.patch === release) {
      const ids = [...b.pools.normal.prefixes, ...b.pools.normal.suffixes];
      requireValue(new Set(ids).size === ids.length, '普通池引用重复 ' + b.id);
    }
    for (const [kind, group] of Object.entries(b.pools)) {
      if (!['normal', 'essence', 'desecrated', 'rune'].includes(kind)) {
        mechanisms.add(kind);
        continue;
      }
      for (const [rune, pool] of kind === 'rune' ? Object.entries(group) : [['', group]]) {
        for (const [side, type] of [
          ['prefixes', 'prefix'],
          ['suffixes', 'suffix'],
        ]) {
          requireValue(Array.isArray(pool[side]), '缺少词缀池 ' + b.id);
          for (const id of pool[side]) {
            const mod = lookup.get(id);
            requireValue(mod?.type === type, '未匹配或槽位错误 ' + b.id + ' ' + id);
            // 仅在真实引用的符文组内放宽阶名和物等顺序，不允许污染普通池。
            if (mods.patch !== release) continue;
            requireValue((mod.rune ?? '') === rune && (kind !== 'rune' || rune), '符文引用错误 ' + id);
            if (rune) runes.add(id);
            const source = kind === 'rune' ? 'normal' : kind;
            requireValue(mod.source === source || (kind === 'essence' && mod.source === 'perfect_essence'),
              '词缀来源错误 ' + id);
          }
        }
      }
    }
  }
  if (mods.patch === release)
    requireValue(mods.mods.every((m) => !m.rune || runes.has(m.id)), '存在未引用符文');
  return { missingWeights, mechanisms: [...mechanisms] };
}

/** 读取当前快照指针；未导入时返回固定基准版本。 */
function pointer(dir = store) {
  return existsSync(join(dir, 'active.json'))
    ? json(join(dir, 'active.json'))
    : { current: null, previous: null };
}

/** 为输入表和验算记录计算内容摘要，确保重跑结果可复核。 */
function digest(value) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

/** 按版本校验维护者提交的证据与声明范围，失败时拒绝启用。 */
function checkReview(table, review, gaps) {
  const version = table.mods.patch;
  requireValue(
    review.dataHash === digest(table) && review.engineCommit === engineFor(version).commit &&
    review.region === 'international' && review.version === version,
    '机制验算记录与当前数据、引擎或区服不符'
  );
  const fields = ['rulesEvidence', 'weightsEvidence', 'regressionEvidence'];
  if (version !== release) fields.push('tabletEvidence');
  requireValue(fields.every((k) => typeof review[k] === 'string' && review[k].trim()), '需要规则、权重及相应回归证据');
  requireValue(!gaps.mechanisms.length, '未知机制，无法启用计算');
  if (version !== release) {
    requireValue(!gaps.missingWeights.length, '缺权重，无法启用计算');
    return;
  }
  // 当前版本只支持白底普通蜕变。完整分母包括这个底材的全部可用前后缀。
  requireValue(Array.isArray(review.scopes) && review.scopes.length, '需声明已核验的普通池范围');
  const lookup = new Map(table.mods.mods.map((mod) => [mod.id, mod]));
  for (const scope of review.scopes) {
    const base = table.bases.items.find((b) => b.id === scope.base);
    requireValue(base && !base.id.startsWith('Tablets') && scope.action === 'probability' &&
      scope.currency === 'transmute' && scope.orbTier === 'base' && scope.rarity === 'normal',
      '当前只可核验白底普通蜕变');
    const { prefixes, suffixes } = base.pools.normal;
    const ids = [...prefixes, ...suffixes];
    requireValue(prefixes.length && suffixes.length && new Set(ids).size === ids.length, '普通池为空或重复');
    requireValue(ids.every((id) => {
      const mod = lookup.get(id);
      return mod.source === 'normal' && mod.tiers.every((t) =>
        !t.issue && Number.isFinite(t.weight) && t.weight >= 0 && t.weight !== 1);
    }), '缺权重、占位或歧义，无法核验 ' + base.id);
    requireValue(verifiedPool(base, table.mods.mods), '普通池与验算样本不符 ' + base.id);
  }
}

/** 从指定版本或当前快照读取数据，重新核对内容、引擎和证据后返回计算权限。 */
function readRecord(dir, key) {
  requireValue(/^[0-9a-f]{64}$/.test(key), '无效的快照指针');
  const record = json(join(dir, key + '.json'));
  requireValue(digest(record) === key, '快照内容已变化，请重新导入');
  return record;
}

// 固定摘要覆盖完整三表，价格更新不改变验算。补充表剥离全部权重，永不用于求解。
const shippedHash = 'e65ec9e8ea5d4cd210daf4d27290227b352cdaa09f1d486089d9678f2109c72f';
const extraHash = '0bc63fe126ae02a6f6eb8d73eba681bc69726ae60448570454f71b643faa51e4';

const phase3Hash = '3247b3d5c4d5e9787f39577cca1578a9fb8269d8a5689a7218ee4a1d81e3cdc2';

/** 只按完整结构摘要确定代次，拒绝未知三表伪装成历史两表。 */
function generationOf(table) {
  if (!table.essences) return table.mods.patch === release ? 1 : 0;
  const hash = digest(table);
  requireValue(hash === shippedHash || hash === phase3Hash, '上游表摘要不匹配');
  return hash === phase3Hash ? 3 : 2;
}

/** 根据已知表摘要生成固定范围的证据，返回内部记录，外部导入不走此路径。 */
function evidence(table) {
  // 独立绑定第三阶段证据，旧记录继续使用原先的字段与顺序。
  if (generationOf(table) === 3)
    return { region: 'international', version: release, engineCommit: phase3Pin, dataHash: phase3Hash,
      scope: 'ordinary-add-v2+forgemark+essence-cycle', rulesEvidence: '按单词缀最低等级与可达状态复算，印记和循环仅估算',
      regressionEvidence: 'tests/phase3.test.mjs' };
  requireValue(digest(table) === shippedHash, '上游表摘要不匹配');
  return { region: 'international', version: release, engineCommit: shippedPin, dataHash: shippedHash,
    scope: 'ordinary-add-v1', rulesEvidence: '普通装备四种加词缀操作，按可达分母逐步复算',
    regressionEvidence: 'tests/phase2.test.mjs P2-05 至 P2-12' };
}

/** 核对本地表的构建与转换来源，返回去除价格和权重的查询补充。 */
function supplementOf({ bases, mods }) {
  const manifest = mods.manifest;
  requireValue(bases.sourceBuild === '1.0.0.2.8' && mods.sourceBuild === bases.sourceBuild &&
    manifest?.engineCommit === releasePin && manifest.sourceBuild === bases.sourceBuild &&
    manifest.region === 'international' && manifest.converter === 1, '本地补充来源不匹配');
  const supplement = { items: bases.items, mods: mods.mods.map((m) => ({ ...m,
    tiers: m.tiers.map(({ weight, issue, ...tier }) => tier) })) };
  requireValue(digest(supplement) === extraHash, '本地补充结构摘要不匹配');
  return supplement;
}

/** 从给定索引依次挑选同版本快照，返回内容键或空值。 */
function selectedKey(dir, state, version) {
  return [state.selected?.[version], state.current, state.candidates?.[version], state.previous]
    .find((key) => key && readRecord(dir, key).table.mods.patch === version);
}

/** 在切换前逐池检查历史查询覆盖，返回前一份已选记录的键。 */
function checkMigration(dir, state, record) {
  const old = selectedKey(dir, state, release);
  if (!old) return null;
  const previous = readRecord(dir, old);
  const names = new Map();
  // 每个旧池分别核对，避免同名实物被错误分配到别的底材。
  const aliases = { ...record.table.bases.renamedBases, One_Hand_Swords: 'OneHand_Swords',
    Two_Hand_Swords: 'TwoHand_Swords' };
  for (const b of [...record.table.bases.items, ...record.supplement?.items ?? []]) {
    const id = aliases[b.id] ?? b.id;
    names.set(id, new Set([...(names.get(id) ?? []), ...b.bases ?? []]));
  }
  const missing = [];
  for (const b of [...previous.table.bases.items, ...previous.supplement?.items ?? []]) {
    const pool = names.get(aliases[b.id] ?? b.id);
    if (!pool) missing.push(b.id);
    else for (const name of b.bases ?? []) if (!pool.has(name)) missing.push(b.id + '/' + name);
  }
  requireValue(!missing.length, '旧查询覆盖缺失 ' + missing.join(', '));
  return old;
}

/** 从指定版本或当前快照读取数据，重新核对内容、引擎和证据后返回计算权限。 */
export function snapshot(version, dir = store) {
  const state = pointer(dir);
  const keys = version ? [state.selected?.[version], state.current, state.candidates?.[version], state.previous] : [state.current];
  for (const key of keys) {
    if (!key) continue;
    const record = readRecord(dir, key);
    const { table, review } = record;
    if (version && table.mods.patch !== version) continue;
    // 新旧引擎只按固定结构摘要选择，不能由请求或自签的验算范围指定。
    record.generation = generationOf(table);
    record.shipped = record.generation >= 2;
    if (record.shipped) {
      requireValue(!record.supplement || digest(record.supplement) === extraHash, '补充表摘要不符');
      record.modelled = !!review && digest(review) === digest(evidence(table));
      if (!record.modelled) {
        record.reason = '新版验算记录已失效，仅可查询';
        delete record.review;
      }
      return record;
    }
    // 历史验算失效时保留结构查询，不能继续信任磁盘上的布尔标记。
    const gaps = inspect(table);
    record.modelled = table.mods.patch === baseline && digest(table) === digest(readTables(baselineDir));
    if (review) {
      try {
        checkReview(table, review, gaps);
        record.modelled = true;
      } catch (error) {
        record.modelled = false;
        record.reason = error.message;
        delete record.review;
      }
    }
    return record;
  }
  const available = [baseline, ...Object.keys(state.candidates ?? {})].join(', ');
  requireValue(!version || version === baseline, '未安装对应版本 ' + version + '，固定基准及候选 ' + available);
  return { table: readTables(baselineDir), ref: '固定引擎提交', modelled: true };
}

/** 对候选数据生成差异，按命令原子启用或回退，返回差异或切换结果。 */
export function manage(input, dir = store, shippedTable = undefined) {
  mkdirSync(dir, { recursive: true });
  // 锁仅保护短暂的导入/切换，读取方始终能看到完整旧版或新版。
  const lock = join(dir, 'write.lock');
  mkdirSync(lock);
  try {
    const state = pointer(dir);
    // 首次迁移保留原指针。备份不作为可达候选，停用后不能自动恢复。
    if (existsSync(join(dir, 'active.json')) && !existsSync(join(dir, 'pre-phase2.json')) &&
        (shippedTable || ['promote', 'disable', 'rollback', 'import'].includes(input.action)))
      publish(dir, 'pre-phase2.json', state);
    if (shippedTable) {
      inspect(shippedTable);
      const review = evidence(shippedTable);
      const generation = generationOf(shippedTable);
      requireValue(input.generation === generation, '发布代次与表不匹配');
      // 在写锁内保存升级前的选择和暂存指针，已有备份不可覆盖。
      if (generation === 3 && existsSync(join(dir, 'active.json')) && !existsSync(join(dir, 'pre-phase3.json')))
        publish(dir, 'pre-phase3.json', state);
      const old = selectedKey(dir, state, release);
      const prior = old && readRecord(dir, old);
      const local = join(runtime, 'patches', '1.0.0.2.8');
      // 已有安装优先复用同一份历史结构，安装时无需重新联网抓取。
      const source = existsSync(join(local, 'mods.json')) ? readTables(local) :
        prior?.table.mods.manifest ? prior.table : null;
      const supplement = source ? supplementOf(source) : prior?.supplement;
      requireValue(!supplement || digest(supplement) === extraHash, '补充表摘要不符');
      const record = { table: shippedTable, review, ref: 'POE2_HTC@' + review.engineCommit, supplement };
      const hash = digest(record);
      const staged = { ...state.staged, [release]: hash };
      const selected = { ...state.selected };
      if (!old && !state.disabled?.[release]) selected[release] = hash;
      publish(dir, hash + '.json', record);
      publish(dir, 'active.json', { ...state, staged, selected });
      return { version: release, hash, dataHash: review.dataHash, selected: (old ?? selected[release]) === hash,
        supplement: !!supplement, pools: shippedTable.bases.items.length };
    }
    // 显式选择只切换同版本索引，不触碰默认版本及其回退指针。
    if (input.action === 'promote' || (input.action === 'rollback' && input.version !== undefined)) {
      const version = requestVersion(input);
      requireValue(input.version !== undefined && version === release, '需要明确的 1.0 版本');
      const promote = input.action === 'promote';
      const hash = promote ? state.staged?.[version] : state.prior?.[version];
      requireValue(hash && (!promote || input.hash === hash), promote ? '暂存摘要不匹配' : '没有同版回退记录');
      const record = readRecord(dir, hash);
      requireValue(record.table.mods.patch === version, '版本指针不匹配');
      inspect(record.table);
      if (promote || record.table.essences) {
        requireValue(record.review && digest(evidence(record.table)) === digest(record.review) &&
          (!record.supplement || digest(record.supplement) === extraHash), '暂存验算失效');
      }
      // 旧候选带验算时也需在写指针之前复核，避免回退到声称可用的失效记录。
      if (!promote && !record.table.essences && record.review)
        checkReview(record.table, record.review, inspect(record.table));
      const generation = generationOf(record.table);
      verifyEngine(version, generation);
      const old = promote ? checkMigration(dir, state, record) : selectedKey(dir, state, version);
      if (old !== hash) publish(dir, 'active.json', { ...state,
        selected: { ...state.selected, [version]: hash }, prior: { ...state.prior, [version]: old },
        disabled: { ...state.disabled, [version]: false } });
      return { version, hash, previous: old, pin: engineFor(version, generation).commit };
    }
    if (input.action === 'disable') {
      const version = requestVersion(input);
      const candidates = { ...state.candidates };
      requireValue(version && (candidates[version] || state.staged?.[version] || state.selected?.[version]), '未找到该候选版本');
      // 移除同版的所有可达指针，防止从上一份快照重新选中问题版本。
      /** 仅保留其他版本的有效记录键，空指针仍为空。 */
      const keep = (key) => {
        if (!key) return null;
        requireValue(/^[0-9a-f]{64}$/.test(key), '无效的快照指针');
        return json(join(dir, key + '.json')).table.mods.patch === version ? null : key;
      };
      const current = keep(state.current);
      const previous = keep(state.previous);
      delete candidates[version];
      for (const map of [state.selected, state.staged, state.prior]) if (map) delete map[version];
      publish(dir, 'active.json', { ...state, disabled: { ...state.disabled, [version]: true },
        current: state.current && !current ? previous : current,
        previous: state.current && !current ? null : previous, candidates });
      return { version: snapshot(undefined, dir).table.mods.patch };
    }
    if (input.action === 'rollback') {
      requireValue(state.current !== null, '没有可回退的导入快照');
      publish(dir, 'active.json', { ...state, current: state.previous, previous: state.current });
      return { version: snapshot(undefined, dir).table.mods.patch };
    }
    // 显式按版本查看本次暂存的规范化主表，避免让用户手改上游文件补构建号。
    const stagedDiff = input.action === 'diff' && !input.directory && requestVersion(input) === release;
    if (stagedDiff) requireValue(state.staged?.[release], '未找到新版暂存记录');
    const table = stagedDiff ? readRecord(dir, state.staged[release]).table : readTables(input.directory);
    if (stagedDiff) input = { ...input, source: 'POE2_HTC@' + evidence(table).engineCommit };
    const gaps = inspect(table);
    requireValue(
      typeof input.source === 'string' &&
        input.source.trim() &&
        table.mods.generated &&
        table.bases.generated,
      '需要来源与生成日期'
    );
    const reference = readTables(baselineDir);
    // 基准与候选的统计口径分开，避免把移出查询范围的特殊池误判为游戏删除。
    const weightSources = { before: reference.mods.weightsSource, after: table.mods.weightsSource };
    const key = (r) => r.id;
    const diff = {
      against: baseline, weightSources,
      bases: changes(reference.bases.items, table.bases.items, key),
      mods: changes(reference.mods.mods, table.mods.mods, key),
      tiers: changes(tiers(reference), tiers(table), key),
      ...gaps,
    };
    // 在保留历史基准的同时列出同补丁切换前后的信息，包含查询补充。
    if (stagedDiff) {
      const active = selectedKey(dir, state, release);
      /** 按记录摘要读取真实引擎、规则和完整名称清单，供迁移前后对照。 */
      const describe = (hash) => {
        const r = readRecord(dir, hash);
        const pools = [...r.table.bases.items, ...r.supplement?.items ?? []];
        return { hash, dataHash: digest(r.table), pin: engineFor(release, generationOf(r.table)).commit,
          rules: r.review?.scope ?? r.review?.scopes ?? null, pools: pools.map(b => b.id),
          names: pools.flatMap(b => (b.bases ?? []).map(name => b.id + '/' + name)) };
      };
      Object.assign(diff, { migration: { before: active ? describe(active) : null, after: describe(state.staged[release]) } });
    }
    const oldTiers = new Map(tiers(reference).map((t) => [t.id, t]));
    const newTiers = new Map(tiers(table).map((t) => [t.id, t]));
    Object.assign(diff.tiers, {
      variants: [...newTiers.values()].filter((t) => t.rune),
      details: diff.tiers.changed.map((id) => ({ id, before: oldTiers.get(id), after: newTiers.get(id) })),
    });
    // 只对已验证的机制启用概率；与基准不同的表仍可独立查询。
    const dataHash = digest(table);
    const review = stagedDiff ? evidence(table) : input.review;
    const version = table.mods.patch;
    if (review && !stagedDiff) checkReview(table, review, gaps);
    const modelled = dataHash === digest(reference) || !!review;
    const record = { table, ref: input.source, modelled, review };
    const hash = stagedDiff ? state.staged[release] : digest(record);
    const activate = input.activate ?? (version !== release);
    requireValue(typeof activate === 'boolean', 'activate 需要布尔值');
    if (input.action === 'import') {
      // 新版暂存不挤占当前与上次快照；显式切换还需要完整回归的确认。
      if (activate && version === release) {
        requireValue(modelled && review?.defaultVerified === true, '尚未完成默认版本验收');
      }
      const candidates = { ...state.candidates, [version]: hash };
      const next = activate && state.current !== hash
        ? { ...state, current: hash, previous: state.current, candidates }
        : { ...state, candidates };
      if (state.candidates?.[version] !== hash || state.current !== next.current) {
        publish(dir, hash + '.json', record);
        publish(dir, 'active.json', next);
      }
    }
    return { version, region: 'international', hash, dataHash, modelled, diff };
  } finally {
    rmdirSync(lock);
  }
}

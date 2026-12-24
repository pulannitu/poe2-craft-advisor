import { release, requireValue } from './runtime.mjs';

// 中文常用叫法对应上游稳定标识，其余名称通过当前版本数据查找。
const bases = {
  塔盾: 'Tower_Shields',
  轻盾: 'Bucklers',
  法器: 'Foci',
  匕首: 'Daggers',
  单手剑: 'One_Hand_Swords',
  双手剑: 'Two_Hand_Swords',
  戒指: 'Rings',
  金光戒指: 'Gold Ring',
  黄金戒指: 'Gold Ring',
  金戒指: 'Gold Ring',
  项链: 'Amulets',
  腰带: 'Belts',
  弓: 'Bows',
  箭袋: 'Quivers',
  弩: 'Crossbows',
  长矛: 'Spears',
  祭祀碑牌: 'Tablets_ritual',
  仪式碑牌: 'Tablets_ritual',
  监督者碑牌: 'Tablets_overseer',
  先驱者监督碑牌: 'Tablets_overseer',
  神庙碑牌: 'Tablets_temple',
};
// 防具按属性拆分词缀池；只给大类时列出所有候选，避免替玩家选错底材。
const equipment = {
  手套: 'Gloves',
  鞋子: 'Boots',
  长靴: 'Boots',
  头盔: 'Helmets',
  胸甲: 'Body_Armours',
  盾牌: 'Shields',
  法杖: 'Wands',
  长杖: 'Staves',
};
const attributes = {
  力量: 'str',
  敏捷: 'dex',
  智慧: 'int',
  力敏: 'str_dex',
  力智: 'str_int',
  敏智: 'dex_int',
};
const fields = {
  投射物速度: 'ProjectileSpeed',
  暴击率: 'CriticalStrikeChance',
  全部法术技能等级: '+# to Level of all Spell Skills',
  护甲: 'LocalPhysicalDamageReductionRating',
  生命: 'IncreasedLife',
  最大生命: 'IncreasedLife',
  最大魔力: 'IncreasedMana',
  火抗: 'FireResistance',
  冰抗: 'ColdResistance',
  电抗: 'LightningResistance',
  混沌抗: 'ChaosResistance',
  全抗: 'AllResistances',
  力量: 'Strength',
  敏捷: 'Dexterity',
  智慧: 'Intelligence',
  物品稀有度: 'MapDroppedItemRarityIncrease',
  怪群大小: 'MapPackSizeIncrease',
  祭祀贡品: 'RitualTributeIncrease',
};
const words = {
  物品类别: 'Item Class',
  物品种类: 'Item Class',
  稀有度: 'Rarity',
  物品等级: 'Item Level',
  普通: 'Normal',
  魔法: 'Magic',
  稀有: 'Rare',
  传奇: 'Unique',
  已腐化: 'Corrupted',
  已损毁: 'Corrupted',
  已复制: 'Mirrored',
  已污染: 'Corrupted',
  未鉴定: 'Unidentified',
  破裂物品: 'Fractured Item',
};
const stats = {
  投射物速度: ' increased Projectile Speed',
  全部法术技能等级: ' to Level of all Spell Skills',
  最大生命: ' to maximum Life',
  最大魔力: ' to maximum Mana',
  火焰抗性: ' to Fire Resistance',
  冰霜抗性: ' to Cold Resistance',
  闪电抗性: ' to Lightning Resistance',
  混沌抗性: ' to Chaos Resistance',
  力量: ' to Strength',
  敏捷: ' to Dexterity',
  智慧: ' to Intelligence',
};

/** 将一行中文物品文字转成解析器认识的格式，保留未知文本供反馈。 */
function translate(raw) {
  let line = raw
    .trim()
    .replace(/[:：]\s*/g, ': ')
    .replaceAll('（', '(')
    .replaceAll('）', ')');
  for (const [zh, en] of Object.entries(words)) line = line.replace(zh, en);
  line = line.replace(
    /\((破裂|锁定|亵渎|固定|基底|符文)\)/g,
    (_, flag) =>
      '(' +
      {
        破裂: 'fractured',
        锁定: 'fractured',
        亵渎: 'desecrated',
        固定: 'implicit',
        基底: 'implicit',
        符文: 'rune',
      }[flag] +
      ')'
  );
  for (const [zh, en] of Object.entries(stats))
    line = line.replace(new RegExp('([+]?[0-9]+%?)\\s*' + zh), '$1' + en);
  return bases[line] ?? line;
}

/** 按当前底材池列出可用词缀，返回去重后的标识。 */
export function modIds(base, rune = undefined) {
  if (rune !== undefined) {
    const pool = base.pools.rune?.[rune];
    requireValue(pool?.prefixes && pool?.suffixes, '该底材没有指定符文 ' + rune);
    return [...pool.prefixes, ...pool.suffixes];
  }
  return [
    ...new Set(
      ['normal', 'desecrated', 'essence'].flatMap((k) => [
        ...base.pools[k].prefixes,
        ...base.pools[k].suffixes,
      ])
    ),
  ];
}

/** 从底材限定的候选中解析标识或中英文简称，歧义时列出原文与候选。 */
export function modFor(data, base, input, rune = undefined) {
  requireValue(typeof input === 'string' && input.trim(), '需要词缀名称');
  const key = data.modAliases?.get(input) ?? fields[input] ?? input;
  const pool = modIds(base, rune);
  const ids = pool.includes(key) ? [key] : pool.filter(
    (id) =>
      id === key ||
      id.split('/').at(-1) === key ||
      data.mods.get(id).text?.toLowerCase() === key.toLowerCase()
  );
  requireValue(ids.length === 1, '未知或歧义词缀 ' + input + '。候选 ' + ids.join(', '));
  return data.mods.get(ids[0]);
}

/** 将 T1 等显示阶级转换为上游由弱到强的索引，省略阶级表示任意阶。 */
export function tierIndex(mod, tier) {
  if (tier === undefined) return 0;
  const n = /^T([1-9]\d*)$/i.exec(tier);
  const i = n ? mod.tiers.length - Number(n[1]) : mod.tiers.findIndex((t) => t.name === tier);
  requireValue(i >= 0 && i < mod.tiers.length, '未知阶级 ' + mod.id + ' ' + tier);
  return i;
}

/** 解析底材名称与完整物品，从有效池中定位实际状态并保留歧义原文。 */
export function itemContext(engine, data, req, allowCycle = false) {
  let parsed,
    rawLines = [],
    translated = [];
  if (req.text) {
    rawLines = req.text.split(/\r?\n/);
    translated = rawLines.map(translate);
    parsed = engine.parseItemText(translated.join('\n'));
    requireValue(parsed, '无法解析稀有度，请提供完整的复制文本');
    requireValue(
      !parsed.corrupted &&
        parsed.rarity !== 'unique' &&
        !translated.some((l) => /^(Mirrored|Unmodifiable|Unidentified)$/.test(l)),
      '物品状态不支持打造'
    );
    requireValue(req.affixes === undefined, '已有词缀请从文本或结构化字段中选一种输入');
  }
  // 先按完整底材名匹配，再使用上游规则处理魔法物品的组合名。
  const index = engine.baseNameIndex(data);
  const names = req.base ? [req.base] : [...(parsed?.nameLines ?? [])].reverse();
  let ids = [];
  // 精确名称可以属于多个池，保留所有候选，不降级成类名搜索。
  const resolve = (key) => data.bases.has(key) ? [key] : index.get(key.toLowerCase()) ??
    (data.renamedBases?.has(key) ? [data.renamedBases.get(key)] : engine.findBaseInName(index, key).ids);
  for (const name of names) {
    const key = bases[name] ?? name;
    ids = resolve(key);
    if (!ids.length) {
      for (const [zh, category] of Object.entries(equipment)) {
        if (name === zh)
          ids = [...data.bases.keys()].filter((id) => id === category || id.startsWith(category + '_') ||
            (category === 'Shields' && ['Tower_Shields', 'Targes', 'Crest_Shields'].includes(id)));
        for (const [attr, suffix] of Object.entries(attributes)) {
          const candidate = category + '_' + suffix;
          if (name === attr + zh) ids = resolve(candidate);
        }
      }
    }
    if (ids.length) break;
  }
  requireValue(ids.length === 1, '未知或歧义底材 ' + names.join(' / ') + '。候选 ' + ids.join(', ') +
    (data.supplementHint ? '。' + data.supplementHint : ''));
  const base = data.bases.get(ids[0]);
  if (parsed && req.base) {
    const claims = parsed.nameLines.flatMap((name) =>
      resolve(name)
    );
    requireValue(!claims.length || claims.includes(base.id), '指定底材与复制文本冲突');
  }
  const level = req.level ?? parsed?.itemLevel;
  requireValue(Number.isInteger(level) && level >= 1 && level <= 100, '需要 1 至 100 的物等');
  if (parsed?.itemLevel !== undefined) requireValue(parsed.itemLevel === level, '输入物等与物品文本冲突');
  const rarity = req.rarity ?? parsed?.rarity ?? 'normal';
  requireValue(
    ['normal', 'magic', 'rare'].includes(rarity) && (!parsed || rarity === parsed.rarity),
    '稀有度无效或冲突'
  );
  const start = { ...engine.whiteItem(base, level), rarity };
  const affixes = [...(req.affixes ?? [])];
  const unresolved = [];
  // 对文本按上游词缀组解析，数值跨阶或来源歧义时保留候选供用户确认。
  for (const group of parsed?.mods ?? []) {
    if (group.kind !== 'explicit') {
      if (group.kind === 'rune')
        unresolved.push({ lines: group.lines, reason: '需要确认符文是否改变词缀池' });
      continue;
    }
    const result = engine.resolveMods(data, base, group.lines, { level });
    const match = result.resolved[0];
    const options =
      match?.modIds.flatMap((id) =>
        (match.tiersOf.get(id) ?? [])
          // 上游对无区间的固定数字也会做模板匹配。仅排除同模板中明确冲突的固定值。
          .filter(() => {
            const text = data.mods.get(id).text;
            if (!data.essenceMap || !text || text.includes('#')) return true;
            const actual = group.lines.join('\n');
            const numbers = /\d+(?:\.\d+)?/g;
            return text.replace(numbers, '#') !== actual.replace(numbers, '#') || text === actual;
          })
          .filter((t) => !group.tierName || group.tierName === t)
          .filter(
            () =>
              (!group.side || data.mods.get(id).type === group.side) &&
              (!group.desecrated || ['normal', 'desecrated'].includes(data.mods.get(id).source))
          )
          .map((t) => ({ mod: id, tier: t }))
      ) ?? [];
    if (
      result.unresolved.length ||
      result.resolved.length !== 1 ||
      match?.alternative ||
      options.length !== 1
    ) {
      const lines = group.lines.map((l) => rawLines[translated.findIndex((t) => t.includes(l))] ?? l);
      unresolved.push({ lines, candidates: options });
    } else affixes.push({ ...options[0], fractured: group.fractured, desecrated: group.desecrated });
  }
  // 放置确认过的词缀，同时校验稀有度槽位、互斥组和实际物等。
  for (const a of affixes) {
    const m = modFor(data, base, a.mod);
    requireValue(a.tier !== undefined || m.tiers.length === 1, '已有词缀需要实际阶级 ' + m.id);
    const tier = m.tiers[tierIndex(m, a.tier)];
    requireValue(tier.ilvl <= level, '已有词缀超过物等 ' + m.id);
    // 亵渎也可放置普通池词缀，同一件物品只能保有一个这样的标记。
    const desecrated = a.desecrated || m.source === 'desecrated';
    requireValue(data.patch !== release || !desecrated || !a.fractured, '亵渎词缀不可破裂');
    requireValue(!desecrated || !start.desecrated, '已有多个亵渎词缀，请核对物品');
    start[m.type === 'prefix' ? 'prefixes' : 'suffixes'].push({
      modId: m.id,
      tierName: tier.name,
      fractured: !!a.fractured,
      desecrated: !!desecrated,
    });
    if (desecrated) start.desecrated = true;
  }
  if (parsed && !parsed.advanced) {
    // 普通复制文本可能把双行混合词缀拆开，交给上游复核整个连续词缀块。
    const lines = engine.linesOfKind(parsed, 'explicit');
    const joined = engine.resolveMods(data, base, lines, { level });
    if (joined.resolved.some((row) => row.lines.length > 1 || row.alternative)) {
      unresolved.push({
        lines: rawLines.filter((l) => lines.some((v) => translate(l).includes(v))),
        reason: '多行词缀分组需高级复制文本或逐条确认',
      });
    }
  }
  // 仅接受明确提供逐条状态的循环输入，普通复制文本无法证明亵渎来源。
  if (data.patch === release && start.desecrated && !(allowCycle && !parsed && req.affixes?.some(a => a.desecrated === true)))
    unresolved.push({ lines: rawLines, reason: '1.0 亵渎词缀尚未核验' });
  const limits = engine.limitsOf(base);
  for (const side of ['prefixes', 'suffixes'])
    requireValue(
      start[side].length <= (rarity === 'normal' ? 0 : rarity === 'magic' ? 1 : limits[side]),
      '已有词缀超过稀有度槽位'
    );
  requireValue(
    !engine.familyConflicts(
      data,
      [...start.prefixes, ...start.suffixes].map((m) => m.modId)
    ).length,
    '已有词缀家族互斥'
  );
  // 独有底材和仅在历史表出现的实物名都保留来源，避免沿用主池的计算权限。
  const lookupOnly = data.localIds?.has(base.id) || [...names, ...parsed?.nameLines ?? []].some((name) =>
    [...data.localNames ?? []].some((v) => name.toLowerCase().includes(v.toLowerCase())));
  return { base, start, unresolved, lookupOnly };
}

/** 提取单条词缀的结构，返回可直接对照的槽位、家族、文字和阶级。 */
function shape(mod) {
  // 新表将首阶固定数字改成占位符。仅对双数值词缀归一化文字，仍完整比对每阶范围。
  const text = mod.tiers.every(t => t.ranges.length === 2) ? mod.text.replace(/\d+/g, '#') : mod.text;
  return JSON.stringify([mod.type, mod.family, text, mod.tiers.map((t) => [t.name, t.ilvl, t.ranges])]);
}

/** 按记录扩展请求内的查询索引，原始主池和普通计算分母保持独立。 */
export function extendIndex(data, supplement, essences) {
  data.renamedBases.set('One_Hand_Swords', 'OneHand_Swords');
  data.renamedBases.set('Two_Hand_Swords', 'TwoHand_Swords');
  data.localIds = new Set();
  data.localNames = new Set();
  data.modAliases = new Map();
  data.essenceMap = new Map();
  // 从确定性映射反查可用精华及等级，不能用词缀文字猜测消耗。
  for (const { name, tiers } of essences.essences) {
    for (const [level, ids] of Object.entries(tiers)) {
      for (const id of ids) data.essenceMap.set(id, [...data.essenceMap.get(id) ?? [], { name, level }]);
    }
  }
  // 新安装仅接受同一已核对摘要的主表中的完整标识和已复核的旧池前缀。
  for (const [from, to] of data.renamedBases) {
    for (const id of Object.values(data.bases.get(to).pools.normal).flat())
      data.modAliases.set(from + '/' + id.split('/').at(-1), id);
  }
  if (!supplement) {
    data.supplementHint = '缺本地补充。准备旧来源后运行 node scripts/prepare-patch.mjs 2026-12-13 和 npm run setup，再按摘要切换';
    return;
  }
  const localMods = new Map(supplement.mods.map((m) => [m.id, m]));
  for (const old of supplement.items) {
    const main = data.bases.get(data.renamedBases.get(old.id) ?? old.id);
    if (!main) {
      // 独有池保留原始查询信息，显示未知权重，不向主池添加任何词缀。
      data.bases.set(old.id, old);
      data.localIds.add(old.id);
      for (const id of modIds(old)) {
        const mod = localMods.get(id);
        requireValue(!data.mods.has(id), '补充词缀冲突 ' + id);
        data.mods.set(id, { ...mod, tiers: mod.tiers.map((t) => ({ ...t, weight: null })) });
      }
      continue;
    }
    const extras = old.bases.filter((v) => !main.bases.includes(v));
    for (const name of extras) data.localNames.add(name);
    if (extras.length) data.bases.set(main.id, { ...main, bases: [...main.bases, ...extras] });
    // 法杖与长杖按所属池分别检查，只为唯一且结构一致的候选建立别名。
    for (const id of modIds(old)) {
      const matches = Object.values(main.pools.normal).flat().filter((next) =>
        next.split('/').at(-1) === id.split('/').at(-1) && shape(localMods.get(id)) === shape(data.mods.get(next)));
      requireValue(matches.length === 1, '历史词缀映射不唯一 ' + id);
      data.modAliases.set(id, matches[0]);
    }
  }
}

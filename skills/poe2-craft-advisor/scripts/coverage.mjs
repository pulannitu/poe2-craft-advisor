import { requireValue } from './runtime.mjs';

// 仅限固定三表摘要内逐阶复核的六组权重 1，保留社区值与历史类比的估算性质。
const ones = new Set([
  'Rings/IncreasedCastSpeed', 'Amulets/IncreasedCastSpeed', 'Quivers/AdditionalArrowChanceCanExceed100%',
  'Body_Armours_dex_int/EnergyShieldRegeneration', 'Body_Armours_int/EnergyShieldRegeneration',
  'Body_Armours_str_int/EnergyShieldRegeneration',
]);
const inferred = new Set(['inferred:0.5.0-same-base', 'inferred:0.5.0-shield', 'inferred:other-weapons',
  'inferred:other-weapons-inferred', 'inferred:0.5.0-other-side']);
const floors = { transmute: [0, 55, 70], augment: [0, 55, 70], regal: [0, 35, 50], exalt: [0, 35, 50] };
const strengths = ['base', 'greater', 'perfect'];
const actions = ['lookup', 'probability', 'plan', 'value', 'compare'];

/** 按给定原因生成不可计算的范围说明，保留可用的查询动作。 */
export function unavailable(reason) {
  return { confidence: 'unavailable', reasons: [reason], weightSources: [], allowedActions: ['lookup'] };
}

/** 携带范围与原始问题终止当前计算，供单条请求和比较候选分别处理。 */
export function refuse(reason, extra = {}) {
  throw Object.assign(new Error(reason), { coverage: { ...unavailable(reason), ...extra } });
}

/** 判断指定词缀单阶权重的来源，返回可复核标签或未知标记。 */
function weightSource(id, tier) {
  if (!Number.isFinite(tier.weight) || tier.weight < 0 || tier.issue) return null;
  if (tier.weightSource !== undefined) return inferred.has(tier.weightSource) ? tier.weightSource : null;
  if (tier.weight === 1) return ones.has(id) ? 'estimated:PoE2DB+0.5.0:weight=1' : null;
  return 'PoE2DB:DropChance';
}

/** 汇总本次可达来源，返回计算等级、适用动作和限制说明。 */
function summarize(sources) {
  const estimated = [...sources].some((s) => s !== 'PoE2DB:DropChance');
  return { confidence: estimated ? 'estimated' : 'verified',
    reasons: [estimated ? '可达分母含推算权重，概率、成本和预算均为估算' : '已核对模型与表内权重，非服务器实测'],
    weightSources: [...sources], allowedActions: actions };
}

/** 先检查实际物品、目标及用户限制，返回暂不能计算的具体原因或空值。 */
export function limitation(ctx, req, item, targets = []) {
  const { base, start, lookupOnly, unresolved } = item;
  if (!ctx.modelled) return '验算失效，仅可查询';
  if (lookupOnly) return '本地补充只提供普通查询，不能拼接上游分母';
  if (base.category === 'Tablets' || req.action === 'tablet')
    return '碑牌缺少 1.0 权重、随机条数和重开策略实证，现有样本为 2026-09-21';
  if (unresolved.length) return unresolved[0].reason ?? '复制文本有歧义，需确认原行';
  if (['rune', 'runes', 'omens', 'omen', 'bones', 'bone', 'essence', 'desecrated', 'crafted', 'alloy',
    'withRunes', 'corrupted', 'mirrored', 'locked'].some((k) => req[k] !== undefined))
    return '符文槽位、预兆、骨材、精华替换和特殊物品状态未核验';
  // 特殊来源既不能作为随机目标，也不能混入已有物品的家族排除。
  const placed = [...start.prefixes, ...start.suffixes];
  const cycle = ctx.phase3 && ['plan', 'value'].includes(req.action) &&
    Array.isArray(req.mechanisms) && req.mechanisms.includes('essenceCycle');
  if ((!cycle && start.desecrated) || [...placed, ...targets].some((x) => {
    const source = ctx.data.mods.get(x.modId)?.source;
    return source !== 'normal' && !(cycle && source === 'desecrated' && x.desecrated === true);
  }))
    return '精华、完美精华或亵渎只支持来源查询，尚未验证替换和消耗';
  if (req.affixes?.some((a) => Object.keys(a).some((k) => !['mod', 'tier', 'fractured', 'desecrated'].includes(k)) ||
      ['fractured', 'desecrated'].some((k) => a[k] !== undefined && typeof a[k] !== 'boolean')))
    return '已有词缀包含未核实的状态';
  if (req.action !== 'probability' && (req.currency !== undefined || req.orbTier !== undefined))
    return '指定单步通货请使用 probability，路线限制请使用 exclude';
  return null;
}

/** 枚举指定状态下能抽到的每个阶级，返回分子、分母、未知项和来源，绝不删除未知项后求值。 */
function reachable(ctx, item, currency, tier, target = undefined) {
  const { engine } = ctx;
  const floor = floors[currency]?.[strengths.indexOf(tier)];
  requireValue(floor !== undefined && floor === engine.CURRENCY_FLOOR[currency][tier], '通货门槛未经核验');
  const magic = currency === 'transmute' || currency === 'augment';
  return drawWeights(ctx, item, floor, target, { magic });
}

/** 按当前物品、门槛、目标和方向独立累加抽取权重，返回完整分母和缺失原因。 */
export function drawWeights(ctx, item, floor, target, { magic = false, bone = false, constrainTo = '' } = {}) {
  const { data, engine } = ctx;
  const occupied = engine.itemFamilies(data, item);
  const limits = engine.limitsOf(item.base);
  const sources = new Set(), unknown = [];
  let denominator = 0, numerator = 0;
  // 魔法物品每侧只有一个槽位。富豪与崇高使用稀有物品的实际上限。
  for (const side of ['prefixes', 'suffixes']) {
    if (item[side].length >= (magic ? 1 : limits[side])) continue;
    if (constrainTo && !side.startsWith(constrainTo)) continue;
    const ids = [...item.base.pools.normal[side], ...(bone ? item.base.pools.desecrated[side] : [])];
    for (const id of ids) {
      const mod = data.mods.get(id);
      if (engine.excluded(mod, occupied)) continue;
      // 第三代按单个词缀保留最高可用级。未知权重若可能改变回退等级也要拦截。
      let minimum = floor;
      if (ctx.phase3 && floor > 0 && floor <= item.level) {
        const eligible = mod.tiers.filter(t => t.ilvl <= item.level);
        const best = Math.max(-1, ...eligible.filter(t => t.weight > 0 && weightSource(id, t)).map(t => t.ilvl));
        minimum = Math.min(floor, Math.max(0, best));
      }
      for (const [i, row] of mod.tiers.entries()) {
        if (row.ilvl < minimum || row.ilvl > item.level) continue;
        const source = weightSource(id, row);
        if (!source) {
          unknown.push(id + '/' + row.name);
          continue;
        }
        if (row.weight > 0) sources.add(source);
        denominator += row.weight;
        if (id === target?.add && i >= (target.minTierIndex ?? 0)) numerator += row.weight;
      }
    }
  }
  return { sources, unknown, denominator, numerator };
}

/** 给定普通步骤和起始物品，核对可达分母及引擎结果并返回范围和独立求和证据。 */
export function auditStep(ctx, start, step, probability) {
  const { currency, tier = 'base' } = step;
  const allowed = { normal: ['transmute'], magic: ['augment', 'regal'], rare: ['exalt'] };
  if (!allowed[start.rarity].includes(currency) || !step.add ||
      Object.keys(step).some((k) => !['currency', 'tier', 'add', 'minTierIndex'].includes(k)))
    refuse('该状态不允许此操作或包含未经核验的机制');
  const { sources, unknown, denominator, numerator } = reachable(ctx, start, currency, tier, step);
  if (unknown.length) refuse('可达分母含未知权重 ' + unknown.join(', '), { unknown });
  if (!numerator || !denominator) refuse('目标不可达，请核对槽位、家族冲突、物等和通货下限');
  if (!Number.isFinite(probability) || Math.abs(numerator / denominator - probability) > 1e-9)
    refuse('独立求和与引擎概率不符');
  return { ...summarize(sources), numerator, denominator };
}

/** 按当前可达集合给出查询提示，实际计算仍逐步检查阶级门槛。 */
export function describe(ctx, req, item) {
  const { base, start } = item;
  const pools = ctx.data.localIds.has(base.id) ? ['normal'] : Object.keys(base.pools);
  const hint = ctx.engine.assumedWeightsFor(ctx.data, base.id);
  const reason = limitation(ctx, req, item);
  if (reason) return { ...unavailable(reason), pools, hint };
  const { sources, unknown } = reachable(ctx, start, 'exalt', 'base');
  const result = unknown.length ? unavailable('池中有未知权重，具体步骤需核对可达性') :
    sources.size ? summarize(sources) : unavailable('没有开放的普通槽位');
  return { ...result, pools, hint, missingWeights: unknown.length, unknown };
}

/** 计算搜索可用键。普通加词缀只会减少空槽和可用家族，稀有槽位作为后续步骤的上界。 */
export function searchKeys(ctx, req, start) {
  const keys = new Set(), unknown = new Set();
  requireValue(!req.exclude || (Array.isArray(req.exclude) && req.exclude.every((x) => typeof x === 'string')),
    'exclude 需要通货键数组');
  // 单步增幅按魔法上限，后续稀有步骤不能复用这一较小分母。
  for (const currency of Object.keys(floors)) {
    for (const tier of strengths) {
      const key = ctx.costs.currencyKey({ currency, tier });
      if (req.exclude?.includes(key)) continue;
      const pool = reachable(ctx, start, currency, tier);
      if (pool.unknown.length) for (const id of pool.unknown) unknown.add(id);
      else if (pool.denominator) keys.add(key);
    }
  }
  const opening = { normal: ['transmute'], magic: ['augment', 'regal'], rare: ['exalt'] }[start.rarity];
  if (![...keys].some((k) => opening.includes(k.split('_')[0])))
    refuse(unknown.size ? '可达分母含未知权重 ' + [...unknown].join(', ') : '没有可用的起始通货或槽位');
  return keys;
}

/** 逐步回放受限路线并核验费用键和概率，返回整条路线的最低可信等级及每步证据。 */
export function auditPlan(ctx, start, plan, prices, policy) {
  let item = start, total = 1;
  const sources = new Set(), steps = [];
  for (const [i, step] of plan.steps.entries()) {
    if (!ctx.costs.allowsStep(policy, step) || !ctx.costs.stepIsPriced(prices, step))
      refuse('路线含禁用或缺价操作');
    const evidence = auditStep(ctx, item, step, plan.result.steps[i].prob);
    steps.push(evidence);
    for (const source of evidence.weightSources) sources.add(source);
    total *= evidence.numerator / evidence.denominator;
    // 只回放已验证的普通添加，不覆盖已有破裂或锁定标记。
    const mod = ctx.data.mods.get(step.add);
    const rarity = ['transmute', 'augment'].includes(step.currency) ? 'magic' : 'rare';
    item = ctx.engine.withAffix(item, mod.type, { modId: mod.id, tierName: mod.tiers.at(-1).name }, rarity);
  }
  const replay = ctx.engine.evaluatePlanFrom(ctx.data, start, plan.steps);
  if (Math.abs(total - plan.probability) > 1e-9 || Math.abs(total - replay.total) > 1e-9)
    refuse('路线回放不一致');
  return { ...summarize(sources), steps };
}

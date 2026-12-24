import { auditStep, drawWeights, refuse } from './coverage.mjs';
import { requireValue } from './runtime.mjs';
import { tierIndex } from './items.mjs';
import { resolveItem } from './item-catalog.mjs';

// 价格键、物品目录和单步材料使用同一档位顺序，便于后续逐项询价。
const materialsByGrade = {
  iron: ['crimson-iron', 'sanguine-iron', 'sovereign-iron'],
  hide: ['scarlet-hide', 'incurable-hide', 'undying-hide'],
  gold: ['vermilion-gold', 'auric-gold', 'eternal-gold'],
};

/** 根据合法材料和档位返回目录内的三语名称、交易键和需求数量。 */
function materialLine(material, tier, quantity) {
  const id = materialsByGrade[material][['base', 'greater', 'perfect'].indexOf(tier)];
  const { entry } = resolveItem(id);
  requireValue(entry?.category === 'Forgemarks', '印记目录缺少唯一身份');
  return { material, tier, quantity, item: entry.names.us, names: entry.names, id };
}

// 明确列出三档最低词缀等级，基础档另有物品等级上限。
const floors = { base: 0, greater: 35, perfect: 50 };
const risk = '按上游模型估算，揭示可跨侧且被替换家族可再次出现。未命中也会永久破裂，不能再次标记。';

/** 核验请求的特殊机制和授权范围，返回允许替换的真实词缀标识。 */
export function permissions(ctx, req, start, targets) {
  const single = req.action === 'probability' && req.currency === 'forgemark';
  const planning = ['plan', 'value'].includes(req.action);
  const mechanisms = req.mechanisms === undefined ? [] : req.mechanisms;
  const ids = single ? req.marks : req.replaceable === undefined ? [] : req.replaceable;
  // 单步与路线的牺牲清单不可混用，禁止重复和伪造的状态标记。
  requireValue(single || req.marks === undefined, 'marks 仅用于印记单步');
  requireValue(planning || [req.replaceable, req.mechanisms, req.finish].every(x => x === undefined),
    '路线选项仅用于规划');
  requireValue(req.finish === undefined || ['any', 'rare'].includes(req.finish), '未知终点');
  requireValue(Array.isArray(mechanisms) && new Set(mechanisms).size === mechanisms.length &&
    mechanisms.every(m => ['forgemark', 'essenceCycle'].includes(m)), '未知或重复机制');
  requireValue(Array.isArray(ids) && new Set(ids).size === ids.length && ids.every(x => typeof x === 'string'),
    '请逐个提供不重复的已有词缀 ID');
  requireValue(single || !ids.length || mechanisms.length, '请指定允许替换的机制');
  requireValue(req.exclude === undefined || (Array.isArray(req.exclude) && req.exclude.every(x => typeof x === 'string')),
    'exclude 需要通货键数组');
  // 保留已达标、锁定以及未明确授权的现有词缀。
  for (const id of ids) {
    const placed = [...start.prefixes, ...start.suffixes].filter(x => x.modId === id);
    requireValue(placed.length === 1 && !placed[0].fractured, '不存在或已破裂的词缀 ' + id);
    const wanted = targets.find(t => t.modId === id);
    requireValue(!wanted || tierIndex(ctx.data.mods.get(id), placed[0].tierName) < wanted.minTierIndex,
      '不得替换已达标词缀 ' + id);
  }
  return ids;
}

/** 从给定状态移除指定词缀，返回重新计算亵渎标记的独立物品。 */
export function without(item, ids) {
  const prefixes = item.prefixes.filter(x => !ids.includes(x.modId));
  const suffixes = item.suffixes.filter(x => !ids.includes(x.modId));
  return { ...item, prefixes, suffixes, desecrated: [...prefixes, ...suffixes].some(x => x.desecrated) };
}

/** 按指定目标、阶级和状态标记放置命中结果，返回成功分支的物品。 */
export function landed(ctx, item, target, flags, rarity = 'rare') {
  const mod = ctx.data.mods.get(target.modId);
  const tierName = mod.tiers[target.minTierIndex ?? 0].name;
  return ctx.engine.withAffix(item, mod.type, { modId: mod.id, tierName, ...flags }, rarity);
}

/** 对照单步引擎逐序核验揭示概率，返回命中状态及独立分母。 */
export function reveal(ctx, start, step, allowed) {
  const { marks, adds, tier = 'base' } = step;
  const material = ctx.rules.forgemarkMaterialFor(start.base.category);
  const placed = [...start.prefixes, ...start.suffixes];
  // 先验证材料、档位和物品状态，满槽在移除标记后重新判定。
  requireValue(material && (!step.material || step.material === material), '底材不适用该印记');
  requireValue(start.rarity === 'rare' && !placed.some(x => x.fractured), '印记仅用于没有破裂词缀的稀有装备');
  requireValue(Object.hasOwn(floors, tier) && start.level >= floors[tier] && (tier !== 'base' || start.level <= 64),
    '印记档位不适用该物等，基础档最高 64');
  requireValue([1, 2].includes(marks.length) && new Set(marks).size === marks.length &&
    marks.length === adds.length && new Set(adds.map(t => t.modId)).size === adds.length, '印记和目标须为等量的一或两项');
  requireValue(marks.every(id => allowed.includes(id) && placed.some(x => x.modId === id && !x.desecrated)),
    '印记不能替换亵渎或未授权词缀');
  const cleared = without(start, marks);
  const sources = new Set(), branches = [];
  // 所有目标都要命中，仅需累加两种互斥的成功顺序。每次抽取都重建家族与槽位。
  let final, total = 0;
  for (const order of adds.length === 1 ? [adds] : [adds, [...adds].reverse()]) {
    let item = cleared, probability = 1;
    const draws = [];
    for (const target of order) {
      const w = drawWeights(ctx, item, floors[tier], { add: target.modId, minTierIndex: target.minTierIndex });
      if (w.unknown.length) refuse('揭示分母含未知权重 ' + w.unknown.join(', '), { unknown: w.unknown });
      if (!w.numerator || !w.denominator) { probability = 0; break; }
      for (const s of w.sources) sources.add(s);
      draws.push({ mod: target.modId, numerator: w.numerator, denominator: w.denominator });
      probability *= w.numerator / w.denominator;
      item = landed(ctx, item, target, { fractured: true });
    }
    if (probability) final = item;
    branches.push({ draws, probability });
    total += probability;
  }
  // 独立证据必须与固定引擎相符，物品只描述命中情形，绝不预设实物成功。
  requireValue(total > 0, '揭示目标不可达');
  requireValue(Math.abs(total - ctx.engine.stepProbability(ctx.data, start, step)) <= 1e-9, '揭示概率复算不符');
  return { total, final, coverage: { confidence: 'estimated', reasons: [risk], weightSources: [...sources],
    allowedActions: ['lookup', 'probability', 'plan', 'value', 'compare'], branches } };
}

/** 按玩家指定的印记和目标构造单步，无须行情即可返回概率和消耗。 */
export function markOdds(ctx, req, start, adds, marks) {
  const material = ctx.rules.forgemarkMaterialFor(start.base.category);
  const step = { currency: 'forgemark', material, marks, adds, tier: req.orbTier ?? 'base' };
  requireValue(ctx.costs.allowsStep({ excluded: new Set(req.exclude) }, step), '印记已排除');
  const { total, final, coverage } = reveal(ctx, start, step, marks);
  return { step, total, coverage, steps: [{ currency: 'forgemark', target: adds.map(t => t.modId).join('+'), prob: total }],
    materials: [materialLine(material, step.tier, marks.length)], onMiss: risk,
    onSuccess: { prefixes: final.prefixes, suffixes: final.suffixes } };
}

/** 核验给定印记路线每一步及总价，返回成功分支状态、材料和证据。 */
function checkRoute(ctx, start, plan, prices, policy, allowed) {
  const { costs, engine, data } = ctx;
  const evidence = [], materials = [], sources = new Set();
  let item = start, total = 1, cost = 0;
  for (const [i, step] of plan.steps.entries()) {
    requireValue(costs.stepAvailable(prices, policy, step), '印记路线缺价或已禁用');
    const parts = costs.stepPriceParts(prices, step);
    // 每个标记都要付费，不能将双标当作一次材料。
    if (step.currency === 'forgemark') {
      const draw = reveal(ctx, item, step, allowed);
      requireValue(parts.length === step.marks.length && Math.abs(plan.result.steps[i].prob - draw.total) <= 1e-9,
        '印记数量或概率不符');
      evidence.push(draw.coverage);
      item = draw.final;
    } else {
      evidence.push(auditStep(ctx, item, step, plan.result.steps[i].prob));
      item = landed(ctx, item, { modId: step.add, minTierIndex: step.minTierIndex }, {});
    }
    // 只有抵达本步才付费，失败后按整件重购模型从头开始。
    for (const source of evidence.at(-1).weightSources) sources.add(source);
    cost += total * parts.reduce((sum, p) => sum + p.price, 0);
    total *= plan.result.steps[i].prob;
    if (step.currency === 'forgemark') {
      const material = ctx.rules.forgemarkMaterialFor(start.base.category);
      materials.push({ ...parts[0], ...materialLine(material, step.tier ?? 'base', parts.length) });
    } else materials.push(...parts);
  }
  requireValue(Math.abs(engine.evaluatePlanFrom(data, start, plan.steps).total - total) <= 1e-9 &&
    Math.abs(plan.probability - total) <= 1e-9 && Math.abs(cost / total - plan.cost.expected) <= 1e-9,
    '印记路线回放不符');
  return { coverage: { confidence: 'estimated', reasons: [risk], steps: evidence, weightSources: [...sources] },
    final: item, materials };
}

/** 从许可清单枚举单标与双标，限定优化器的材料和目标，返回可复核的候选。 */
export function forgeRoutes(ctx, req, start, targets, pricing, deadline, report) {
  const { engine, costs, data, optimizer } = ctx;
  const held = [...start.prefixes, ...start.suffixes];
  const ids = req.replaceable ?? [];
  requireValue(start.rarity === 'rare' && !held.some(x => x.fractured) && !start.desecrated, '当前物品不可使用印记');
  requireValue(ids.length, '未授权可牺牲的词缀');
  // 价格只保留印记及普通崇高，阻断移除、预兆、精华和以等级回退的报价。
  const raw = pricing.sheet;
  const sheet = { prices: Object.fromEntries(Object.entries(raw.prices).filter(([k]) => /^exalt(_greater|_perfect)?$/.test(k))),
    forgemarks: raw.forgemarks };
  const prices = costs.pricesForBase(optimizer.indexPrices(sheet), start.base);
  const policy = { excluded: new Set(req.exclude) };
  requireValue(Object.keys(prices.currency).some(k => k.startsWith('forgemark') && !policy.excluded.has(k) &&
    (k !== 'forgemark' || start.level <= 64)), '适用的印记缺价或已排除');
  const groups = ids.flatMap((id, i) => [[id], ...ids.slice(i + 1).map(next => [id, next])]);
  const plans = [];
  for (const marks of groups) {
    const maxMillis = Math.floor(deadline - performance.now());
    if (maxMillis < 1) { report.truncated = true; break; }
    // 未选中的许可项仍然作为必保目标，不能让优化器擅自移除。
    const keep = held.filter(x => !marks.includes(x.modId) && !targets.some(t => t.modId === x.modId));
    const goal = [...targets, ...keep.map(x => ({ modId: x.modId, minTierIndex: tierIndex(data.mods.get(x.modId), x.tierName) }))];
    if (goal.length > 6 || engine.familyConflicts(data, goal.map(t => t.modId)).length) continue;
    try {
      const result = optimizer.optimizeFromItem(data, prices, start, goal, { maxMillis, policy });
      report.evaluated += result.plansEvaluated;
      report.truncated ||= !!result.truncated;
      for (const plan of result.frontier) {
        if (plan.steps.filter(s => s.currency === 'forgemark').length !== 1) continue;
        try {
          const { coverage, final, materials } = checkRoute(ctx, start, plan, prices, policy, marks);
          // 核对所有目标、实际阶级与保留项，防止低阶已有词缀误算成功。
          const end = [...final.prefixes, ...final.suffixes];
          requireValue(goal.every(t => end.some(x => x.modId === t.modId &&
            tierIndex(data.mods.get(x.modId), x.tierName) >= t.minTierIndex)), '印记终态不达标');
          plans.push({ coverage, priceConfidence: pricing.info.priceConfidence, steps: plan.steps,
            stepResults: plan.result.steps, next: plan.steps[0], probability: plan.probability,
            expectedAttempts: plan.cost.expectedAttempts, expectedCurrency: plan.cost.expected,
            expectedIncludingBases: req.basePrice === undefined ? null : plan.cost.expected + req.basePrice * plan.cost.expectedAttempts,
            budgetProbability: req.budget === undefined ? null : optimizer.planCostCdf(prices, plan.result, plan.steps, req.budget),
            retryMode: 'repurchase', finalRarity: final.rarity, materials, onMiss: risk + '期望按重购同等起始装备计算。',
            onSuccess: { prefixes: final.prefixes, suffixes: final.suffixes } });
        } catch (error) {
          report.reasons.add(error.message);
        }
      }
    } catch (error) {
      report.reasons.add(error.message);
    }
  }
  if (!plans.length) report.reasons.add('无可核验的印记路线');
  return plans;
}

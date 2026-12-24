import { drawWeights, refuse } from './coverage.mjs';
import { landed, without } from './forgemark.mjs';
import { tierIndex } from './items.mjs';
import { requireValue } from './runtime.mjs';

/** 从已核对的目标和物品中确定唯一循环侧、空位状态及可牺牲项。 */
function cycleSlot(ctx, req, start, targets) {
  const { data, engine } = ctx;
  const held = [...start.prefixes, ...start.suffixes];
  requireValue(start.rarity === 'rare' && start.level >= 65, '循环要求物等至少 65 的稀有装备');
  requireValue(held.every(x => !engine.isEssenceMod(data.mods.get(x.modId))), '已有工艺词缀，不可循环');
  const missing = targets.filter(t => !held.some(x => x.modId === t.modId &&
    tierIndex(data.mods.get(x.modId), x.tierName) >= t.minTierIndex));
  requireValue(missing.length === 1, '循环只支持缺少一个普通目标');
  const target = missing[0], mod = data.mods.get(target.modId);
  requireValue(mod.source === 'normal', '循环目标必须是普通词缀');
  const side = mod.type, key = side === 'prefix' ? 'prefixes' : 'suffixes';
  const other = key === 'prefixes' ? 'suffixes' : 'prefixes';
  const limits = engine.limitsOf(start.base);
  const locked = start[key].filter(x => x.fractured).length;
  requireValue(limits[key] - locked === 1 && locked > start[other].filter(x => x.fractured).length,
    '循环侧须仅余一个未破裂槽，且破裂数量多于另一侧');
  // 未经授权不得处理现有词缀，另一侧已有亵渎会使骨材失效。
  const loose = start[key].find(x => !x.fractured);
  requireValue(!loose || req.replaceable?.includes(loose.modId), '未授权替换循环槽位');
  requireValue(!start.desecrated || loose?.desecrated, '另一侧已有亵渎，不能使用骨材');
  requireValue(ctx.removers.removerSides(data, start, false)[side], '该侧不允许使用移除材料');
  const cleared = without(start, loose ? [loose.modId] : []);
  const constrained = !!loose || start[other].length < limits[other];
  return { target, side, key, loose, cleared, constrained };
}

/** 为当前侧枚举确定性移除材料，按专价从低到高返回合法项。 */
function removersFor(ctx, start, key, prices, policy) {
  const { data, engine, costs } = ctx;
  const pool = start.base.pools.essence;
  // 使用完整池检查同精华随机属性，不能仅保留可负担项后再判断确定性。
  const ids = pool[key].filter(id => {
    const mod = data.mods.get(id);
    const step = { currency: 'perfect-essence', add: id };
    return mod.source === 'perfect_essence' && mod.family !== 'EssenceAbyss' &&
      mod.tiers[0].ilvl <= start.level && !engine.essenceRivals(data, pool, mod).length &&
      prices.currency[costs.currencyKey(step)] > 0 && costs.stepAvailable(prices, policy, step);
  });
  return ids.sort((a, b) => prices.currency['essence:perfect:' + a] - prices.currency['essence:perfect:' + b]);
}

/** 逐个构造可能的未命中家族，返回需要重新移除的亵渎状态。 */
function misses(ctx, slot) {
  const { cleared, key, target } = slot;
  const { data, engine } = ctx;
  const pools = cleared.base.pools;
  const states = [];
  for (const id of [...pools.normal[key], ...pools.desecrated[key]]) {
    const mod = data.mods.get(id);
    if (!engine.familyAvailable(data, cleared, mod)) continue;
    // 不同阶级对移除没有影响，选一个合法失败阶级代表同族状态。
    const i = mod.tiers.findIndex((t, index) => t.weight > 0 && t.ilvl <= cleared.level &&
      (id !== target.modId || index < target.minTierIndex));
    if (i < 0) continue;
    const item = landed(ctx, cleared, { modId: id, minTierIndex: i }, { desecrated: true });
    states.push({ item: { ...item, desecrated: true }, id });
  }
  return states;
}

/** 核验移除及定向亵渎两步，返回指定失败状态下可确定重试的步骤。 */
function retry(ctx, slot, state, add, probability) {
  const { engine, data } = ctx;
  const removal = { currency: 'perfect-essence', add, remove: state.id };
  if (engine.stepProbability(data, state.item, removal) !== 1) return null;
  const bone = { currency: 'desecrate', add: slot.target.modId, minTierIndex: slot.target.minTierIndex,
    constrainTo: slot.side, remove: add };
  // 移除阶段必须必成，定向骨材只能替换刚刚生成的同侧工艺词缀。
  const steps = [removal, bone];
  const result = engine.evaluatePlanFrom(data, state.item, steps);
  return Math.abs(result.total - probability) <= 1e-9 ? steps : null;
}

/** 根据首轮、稳定轮成本与预算，返回只计完整轮次的成功率。 */
function budgetOdds(budget, firstCost, retryCost, probability) {
  if (budget === undefined || !retryCost) return null;
  const rounds = budget < firstCost ? 0 : 1 + Math.floor((budget - firstCost) / retryCost);
  const value = rounds ? 1 - (1 - probability) ** rounds : 0;
  return { lower: value, upper: value, exact: true, rounds };
}

/** 复算同件循环，返回首轮方案、稳定重试的证据与可证明的成本。 */
export function essenceCycle(ctx, req, start, targets, pricing, deadline) {
  const { engine, data, costs } = ctx;
  const slot = cycleSlot(ctx, req, start, targets);
  const { target, side, key, loose, cleared, constrained } = slot;
  // 固定步骤只用普通骨材，专价、预兆和排除策略均须齐全。
  const sheet = pricing.sheet;
  const prices = costs.pricesForBase(costs.indexPrices({ ...sheet, bones: sheet.bones ?? {}, forgemarks: {} }), start.base);
  const policy = { excluded: new Set(req.exclude) };
  const bone = { currency: 'desecrate', add: target.modId, minTierIndex: target.minTierIndex,
    ...(constrained ? { constrainTo: side } : {}), ...(loose ? { remove: loose.modId } : {}) };
  requireValue(costs.stepAvailable(prices, policy, bone), '骨材或所需方向预兆缺价或已禁用');
  const w = drawWeights(ctx, cleared, 0, { add: target.modId, minTierIndex: target.minTierIndex },
    { bone: true, constrainTo: side });
  if (w.unknown.length) refuse('亵渎分母含未知权重 ' + w.unknown.join(', '), { unknown: w.unknown });
  requireValue(w.numerator > 0 && w.denominator > 0, '亵渎目标不可达');
  const probability = 1 - (1 - w.numerator / w.denominator) ** 3;
  const candidates = removersFor(ctx, start, key, prices, policy);
  // 起点已经亵渎时，必须先确定能移除该词缀，不能直接再次使用骨材。
  let steps = [bone];
  if (loose?.desecrated) {
    const first = candidates.map(id => retry(ctx, slot, { item: start, id: loose.modId }, id, probability)).find(Boolean);
    requireValue(first, '已有亵渎，缺合法且有专价的移除材料');
    steps = first;
  }
  const result = engine.evaluatePlanFrom(data, start, steps);
  requireValue(Math.abs(result.total - probability) <= 1e-9, '亵渎首轮复算不符');
  // 找到对所有失败家族均成立的同一材料，不能用单次成功回放推断整条循环。
  const states = misses(ctx, slot);
  let retrySteps;
  for (const id of candidates) {
    requireValue(performance.now() < deadline, '循环搜索超时');
    const trials = states.map(state => retry(ctx, slot, state, id, probability));
    if (trials.length && trials.every(pair => pair && pair.every(s => costs.stepAvailable(prices, policy, s)))) {
      retrySteps = trials[0];
      break;
    }
  }
  // 缺乏等价重试证据时只给单轮。模板中移除项必须按新物品确认，禁止照抄示例家族。
  const materials = steps.flatMap(s => costs.stepPriceParts(prices, s));
  const retryMaterials = retrySteps?.flatMap(s => costs.stepPriceParts(prices, s)) ?? [];
  const firstCost = materials.reduce((sum, x) => sum + x.price, 0);
  const retryCost = retryMaterials.reduce((sum, x) => sum + x.price, 0) || null;
  const expected = probability === 1 ? firstCost : retryCost ? firstCost + (1 - probability) * retryCost / probability : null;
  const final = landed(ctx, cleared, target, { desecrated: true });
  const reasons = ['估算采用同侧唯一可移除槽、三次独立候选及定向替换假设，仅计普通骨材'];
  if (expected === null) reasons.push('缺少可覆盖全部失败分支的移除专价、预兆或合法重试，仅列首轮');
  return { steps, stepResults: result.steps, next: steps[0], probability, firstCost, retryCost,
    retryProbability: retryCost ? probability : null, retryMode: retryCost ? 'same-item' : 'single-round',
    retrySteps: retrySteps ? [{ ...retrySteps[0], remove: null, confirmDesecrated: true }, retrySteps[1]] : null,
    materials, retryMaterials, bone: engine.desecrationBoneFor(start.base.category),
    onSuccess: { prefixes: final.prefixes, suffixes: final.suffixes }, finalRarity: final.rarity,
    onMiss: retryCost ? '先确认本轮实际亵渎词缀，再用指定材料移除并定向亵渎' : '未验证重试，失败后停止并重新确认',
    coverage: { confidence: 'estimated', reasons, weightSources: [...w.sources], numerator: w.numerator,
      denominator: w.denominator, failureFamilies: states.length },
    expectedAttempts: expected === null ? null : 1 / probability, expectedCurrency: expected,
    expectedIncludingBases: expected === null || req.basePrice === undefined ? null : expected + req.basePrice,
    priceConfidence: pricing.info.priceConfidence, budgetProbability: budgetOdds(req.budget, firstCost, retryCost, probability) };
}

import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { baseline, baselineDir, requestVersion, engineFor, loadEngine, release, verifyEngine, requireValue } from './runtime.mjs';
import { join } from 'node:path';
import { manage, snapshot } from './snapshots.mjs';
import { market } from './market.mjs';
import { forgeRoutes, markOdds, permissions } from './forgemark.mjs';
import { essenceCycle } from './essence-cycle.mjs';
import { live } from './live-source.mjs';
import { auditPlan, auditStep, describe, limitation, refuse, searchKeys, unavailable } from './coverage.mjs';
import { extendIndex, itemContext, modFor, modIds, tierIndex } from './items.mjs';

/** 校验非负数值，返回原值用于费用或预算。 */
function amount(value, label) {
  requireValue(Number.isFinite(value) && value >= 0, '需要非负数值 ' + label);
  return value;
}

/** 整理一个底材上的目标池，拒绝互斥组合、超物等和超槽位。 */
function targetsFor(engine, data, base, start, input) {
  requireValue(Array.isArray(input) && input.length, '请指定目标词缀');
  const limits = engine.limitsOf(base);
  const count = { prefix: 0, suffix: 0 };
  const targets = input.map((t) => {
    const mod = modFor(data, base, typeof t === 'string' ? t : t.mod);
    const i = tierIndex(mod, t.tier);
    requireValue(
      mod.tiers.slice(i).some((v) => v.ilvl <= start.level),
      '目标阶级超出物等 ' + mod.id
    );
    count[mod.type]++;
    return { modId: mod.id, minTierIndex: i };
  });
  requireValue(count.prefix <= limits.prefixes && count.suffix <= limits.suffixes, '目标超出前缀或后缀槽位');
  requireValue(
    !engine.familyConflicts(
      data,
      targets.map((t) => t.modId)
    ).length,
    '目标词缀家族互斥'
  );
  return targets;
}

/** 展开确定路线，返回每一步概率、重试期望、预算概率以及底材成本。 */
function routes(context, req, base, start, targets, pricing, keys) {
  const { engine, optimizer, costs, data } = context;
  const basePrice = req.basePrice === undefined ? null : amount(req.basePrice, '底材价');
  const budget = req.budget === undefined ? null : amount(req.budget, '通货预算');
  const excluded = new Set(req.exclude ?? []);
  let sheet = pricing.sheet;
  if (keys) {
    // 搜索前移除未验算的材料及所有后备价，策略同时禁止按等级回退的精华。
    for (const key of [...Object.keys(sheet.prices), ...Object.keys(sheet.omens ?? {}),
      'essence', 'essence_lesser', 'essence_normal', 'essence_greater', 'perfect_essence',
      'desecrate', 'desecrate_ancient', 'annul', 'chaos', 'alchemy'])
      if (!keys.has(key)) excluded.add(key);
    sheet = { ...sheet, omens: {}, bones: {}, forgemarks: {},
      prices: Object.fromEntries(Object.entries(sheet.prices).filter(([id]) => keys.has(id))) };
  }
  const prices = costs.pricesForBase(optimizer.indexPrices(sheet), base);
  // 缺整张行情时只为枚举路线使用固定参考表；所有费用仍须有同联盟实价。
  const exploratory = !Object.keys(prices.currency).length;
  requireValue(!exploratory || data.patch === baseline, '缺少同版行情，无法按价格选择路线');
  const searchPrices = exploratory ? optimizer.loadPrices(baselineDir) : prices;
  const maxMillis = req.maxMillis ?? 2000;
  requireValue(
    Number.isSafeInteger(maxMillis) && maxMillis >= 1 && maxMillis <= 60000,
    '搜索时间为 1 至 60000 毫秒'
  );
  const options = { level: start.level, maxMillis, policy: { excluded } };
  const found =
    start.rarity === 'normal'
      ? optimizer.optimizePareto(data, searchPrices, base, targets, options)
      : optimizer.optimizeFromItem(data, searchPrices, start, targets, options);
  const plans = found.frontier.map((p) => {
    // 在原状态回放求解器给出的每一步，未通过检查的路线不得进入估值。
    const coverage = keys ? auditPlan(context, start, p, prices, options.policy) : undefined;
    const priced = p.steps.every((s) => costs.stepIsPriced(prices, s));
    const material = priced ? p.cost.expected : null;
    const total =
      material !== null && basePrice !== null ? material + p.cost.expectedAttempts * basePrice : null;
    return {
      ...(coverage ? { coverage, priceConfidence: pricing.info.priceConfidence } : {}),
      ...(context.phase3 ? { retryMode: 'repurchase', onMiss: '重新获取相同起始装备',
        finalRarity: p.steps.reduce((state, s) => ['transmute', 'augment'].includes(s.currency) ? 'magic' : 'rare', start.rarity),
        materials: p.steps.flatMap(s => costs.stepPriceParts(prices, s)) } : {}),
      steps: p.steps,
      stepResults: p.result.steps,
      next: p.steps[0] ?? null,
      probability: p.probability,
      expectedAttempts: p.cost.expectedAttempts,
      expectedCurrency: material,
      expectedIncludingBases: total,
      budgetProbability:
        priced && budget !== null ? optimizer.planCostCdf(prices, p.result, p.steps, budget) : null,
    };
  });
  // 一次成功概率低的路线可能消耗许多个底材，用总成本选择可出售的方案。
  plans.sort(
    (a, b) =>
      (Number(a.coverage?.confidence === 'estimated') - Number(b.coverage?.confidence === 'estimated')) ||
      (a.expectedIncludingBases ?? a.expectedCurrency ?? Infinity) -
      (b.expectedIncludingBases ?? b.expectedCurrency ?? Infinity)
  );
  const best = plans[0];
  return {
    plans,
    ...(keys ? { coverage: best?.coverage ?? unavailable(found.truncated ? '搜索已截断，暂无候选' :
      '允许的普通通货缺价、被排除或无合法路线'), searchCurrencies: Object.keys(prices.currency),
      excludedMechanisms: ['essence', 'perfect_essence', 'desecrated', 'rune', 'omen', 'remove', 'tablet'],
      searchScope: '仅限已核验且有价格的普通添加，保留已有词缀，候选成本为可行上界' } : {}),
    priceCoverage: exploratory ? '仅供概率参考，缺少匹配行情' : '按有报价的操作搜索',
    plansEvaluated: found.plansEvaluated,
    search: found.truncated ? 'truncated' : 'complete-in-model',
    bestKnownCostUpper: best?.expectedIncludingBases ?? best?.expectedCurrency ?? null,
    model: '每次失败后重新获取相同起始物品。预算概率只计通货。',
    limits: engine.limitsOf(base),
  };
}

/** 对一件半成品的外部报价估值，区分挂单差价与成交样本。 */
function sale(req, plan, start, targets) {
  const quote = req.sale;
  const breakEven = plan?.expectedIncludingBases ?? null;
  if (!quote) return { breakEven, margin: null, reason: '缺少装备报价' };
  requireValue(
    (!req.shipped || (quote.version !== undefined && requestVersion(quote) === release)) &&
      quote.league === req.league &&
      quote.region === 'international' &&
      quote.unit === 'exalt-equivalent' &&
      ['listing', 'sale'].includes(quote.kind) &&
      Number.isFinite(Date.parse(quote.at)) &&
      quote.source,
    '装备报价需要同版本、同区服、同联盟、同币种及带时间的来源'
  );
  const value = amount(quote.value, '装备报价');
  const margin = breakEven === null ? null : value - breakEven;
  const sample =
    quote.kind === 'sale' &&
    Number.isInteger(quote.soldCount) &&
    quote.soldCount > 0 &&
    quote.windowHours > 0 &&
    Number.isFinite(quote.windowHours);
  return {
    breakEven,
    margin,
    kind: quote.kind,
    source: quote.source,
    at: quote.at,
    observedSalesPerHour: sample ? quote.soldCount / quote.windowHours : null,
    stopAt: targets,
    startRarity: start.rarity,
    note:
      margin === null
        ? '缺少底材或通货价'
        : quote.kind === 'listing'
          ? '按挂单估算差价'
          : '按所给成交样本估算差价',
  };
}

/** 对当前请求执行查询或求解，复用外层提供的同一份行情。 */
async function craft(ctx, req, getPricing) {
  const { engine, optimizer, data } = ctx;
  // 第三代逐项校验输入，避免拼错权限或目标字段后静默改变计算。
  if (ctx.phase3 && req.action !== 'lookup') {
    const allowed = new Set(['action', 'name', 'version', 'region', 'league', 'base', 'level', 'rarity', 'text',
      'affixes', 'targets', 'currency', 'orbTier', 'mechanisms', 'marks', 'replaceable', 'finish', 'exclude',
      'budget', 'basePrice', 'maxMillis', 'refresh', 'offline', 'overrides', 'sale', 'candidates']);
    for (const key of Object.keys(req)) requireValue(allowed.has(key), '未知或尚未核验的参数 ' + key);
    requireValue(Array.isArray(req.targets) && req.targets.every(t => typeof t === 'string' ||
      (t && typeof t.mod === 'string' && Object.keys(t).every(k => ['mod', 'tier'].includes(k)))), '未知目标字段');
  }
  const cycle = ctx.phase3 && ['plan', 'value'].includes(req.action) &&
    Array.isArray(req.mechanisms) && req.mechanisms.includes('essenceCycle');
  const item = itemContext(engine, data, req, cycle);
  const { base, start, unresolved, lookupOnly } = item;
  const { base: unused, ...state } = start;
  const common = { base: base.id, state, unresolved, limits: engine.limitsOf(base) };
  // 按实际匹配的底材判断范围，不能用请求中的别名或其他池的验算代替。
  const scope = data.patch === release ? ctx.review?.scopes?.find((s) => s.base === base.id) : null;
  if (ctx.shipped) {
    // 查询明确列出来源，补充表、特殊机制与普通分母分别处理。
    Object.assign(common, { coverage: describe(ctx, req, item), localSupplement: lookupOnly,
      availableRunes: Object.keys(base.pools.rune ?? {}) });
  } else if (data.patch === release) {
    const missing = modIds(base).flatMap((id) => data.mods.get(id).tiers)
      .filter((t) => t.issue || !Number.isFinite(t.weight) || t.weight === 1).length;
    const note = missing
      ? '普通池有 ' + missing + ' 项权重待核实，即使目标权重已知也不能计算概率'
      : scope ? '仅核验了白底普通蜕变，结果为社区权重的模型估计' : '普通池仅可查询，尚无可用的概率验算';
    Object.assign(common, {
      coverage: { pools: ['normal'], missingWeights: missing, calculation: scope ?? null, note },
    });
  }
  if (req.action === 'lookup') {
    const mods = req.mod ? [modFor(data, base, req.mod, req.rune)] : modIds(base, req.rune).map((id) => data.mods.get(id));
    if (ctx.shipped && req.mod && mods[0].source !== 'normal')
      Object.assign(common, { coverage: unavailable('该特殊词缀仅限来源查询，不能按普通随机权重计算') });
    return {
      ...common,
      ...(ctx.shipped ? { lookupOnly: common['coverage'].confidence === 'unavailable' } : {}),
      mods: mods.map((m) => ({
        id: m.id,
        text: m.text,
        side: m.type,
        source: m.rune ? 'rune' : m.source,
        rune: m.rune,
        essences: data.essenceMap?.get(m.id),
        tiers: m.tiers.map((t, i) => ({
          ...(m.rune ? { variant: i + 1 } : { tier: 'T' + (m.tiers.length - i) }),
          ...t,
          meetsLevel: t.ilvl <= start.level,
        })),
      })),
    };
  }
  if (unresolved.length) return { ...common, search: 'needs-item-confirmation' };
  if (ctx.shipped) {
    const reason = limitation(ctx, req, item);
    if (reason) refuse(reason);
  }
  const targets = targetsFor(engine, data, base, start, req.targets);
  if (ctx.shipped) {
    const reason = limitation(ctx, req, item, targets);
    if (reason) refuse(reason);
  }
  // 单步印记不依赖定价，也不受普通添加的单目标和空槽条件限制。
  if (ctx.phase3) {
    const ids = permissions(ctx, req, start, targets);
    if (req.action === 'probability' && req.currency === 'forgemark')
      return { ...common, ...markOdds(ctx, req, start, targets, ids) };
  }
  // 指定的一次普通加词缀操作完全由引擎算概率，无需行情表。
  if (req.action === 'probability') {
    requireValue(targets.length === 1, '一次加词缀请指定一个目标');
    const defaultCurrency =
      start.rarity === 'normal'
        ? 'transmute'
        : start.rarity === 'rare'
          ? 'exalt'
          : start.prefixes.length + start.suffixes.length < 2
            ? 'augment'
            : 'regal';
    const allowed = { normal: ['transmute'], magic: ['augment', 'regal'], rare: ['exalt'] };
    const currency = req.currency ?? defaultCurrency;
    requireValue(allowed[start.rarity].includes(currency), '该稀有度不支持指定加词缀通货');
    const tier = req.orbTier ?? 'base';
    requireValue(['base', 'greater', 'perfect'].includes(tier), '未知通货强度');
    if (data.patch === release && !ctx.shipped) {
      requireValue(scope && scope.action === req.action && scope.currency === currency &&
        scope.orbTier === tier && scope.rarity === start.rarity &&
        !start.prefixes.length && !start.suffixes.length && !req.omen && !req.omens && !req.rune && !req.runes &&
        data.mods.get(targets[0].modId).source === 'normal', '此底材、物品状态或通货未通过 1.0 普通蜕变验算');
    }
    const step = { currency, tier, add: targets[0].modId, minTierIndex: targets[0].minTierIndex };
    if (ctx.shipped && req.exclude !== undefined) {
      requireValue(Array.isArray(req.exclude), 'exclude 需要通货键数组');
      requireValue(ctx.costs.allowsStep({ excluded: new Set(req.exclude) }, step), '该通货已排除');
    }
    const result = engine.evaluatePlanFrom(data, start, [step]);
    const coverage = ctx.shipped ? auditStep(ctx, start, step, result.total) : undefined;
    return { ...common, step, ...result, ...(coverage ? { coverage } : {}) };
  }
  if (req.action === 'tablet')
    requireValue(
      ['Tablets_ritual', 'Tablets_overseer', 'Tablets_temple'].includes(base.id),
      '请选择已建模的三类碑牌'
    );
  if (ctx.phase3 && (req.mechanisms?.length || req.finish !== undefined))
    return advanced(ctx, req, common, start, targets, getPricing);
  // 普通路线不能拆除现有词缀。把已保留项也交给优化器，避免它尝试无效的移除分支。
  let routeTargets = targets;
  if (ctx.shipped) {
    const kept = [];
    for (const placed of [...start.prefixes, ...start.suffixes]) {
      const requested = targets.find((t) => t.modId === placed.modId);
      const i = tierIndex(data.mods.get(placed.modId), placed.tierName);
      if (requested && i < requested.minTierIndex) refuse('普通添加无法替换已有低阶词缀');
      if (!requested) kept.push({ mod: placed.modId });
    }
    routeTargets = targetsFor(engine, data, base, start, [...req.targets, ...kept]);
  }
  const keys = ctx.shipped ? searchKeys(ctx, req, start) : null;
  const pricing = await getPricing();
  const result = routes(ctx, req, base, start, routeTargets, pricing, keys);
  const value = sale({ ...req, shipped: ctx.shipped }, result.plans[0], start, targets);
  // 目标组合占用的槽位决定继续加工空间的上界，已有杂词可能进一步占位。
  value.openSlotsUpper = { prefixes: common.limits.prefixes, suffixes: common.limits.suffixes };
  for (const target of routeTargets) {
    const key = data.mods.get(target.modId).type === 'prefix' ? 'prefixes' : 'suffixes';
    value.openSlotsUpper[key]--;
  }
  if (req.action === 'tablet') {
    // 自适应洗碑牌允许保留进度；首张底材需另计，重开成本由上游纳入策略。
    let adaptive = null;
    if (pricing.info.status !== 'missing' && req.basePrice !== undefined) {
      const policy = optimizer.markovFromItem(data, optimizer.indexPrices(pricing.sheet), start, targets, {
        exactEvaluation: true,
        maxMillis: req.maxMillis ?? 2000,
        restartCost: req.basePrice,
        policy: { excluded: new Set(req.exclude ?? []) },
      });
      adaptive = {
        feasible: policy.feasible,
        bound: policy.feasible ? policy.bound : null,
        stoppedEarly: !!policy.stoppedEarly,
        reason: policy.reason,
        remainingCost: policy.feasible ? policy.expectedCost : null,
        firstMove: policy.nodes[0] ?? null,
        stopAt: targets,
        breakEven: policy.feasible ? policy.expectedCost + req.basePrice : null,
      };
    }
    return {
      ...common,
      ...result,
      valuation: value,
      adaptive,
      weightEvidence:
        ctx.review?.tabletEvidence ??
        'Morce Faster 对三种碑牌的样本估计，见固定上游 data/tablets/morce-faster.json',
    };
  }
  return { ...common, ...result, ...(req.action === 'value' ? { valuation: value } : {}) };
}

/** 分别求解保留、印记与同件循环路线，按证据和重试方式返回独立可行解。 */
async function advanced(ctx, req, common, start, targets, getPricing) {
  const { engine, data } = ctx;
  const maxMillis = req.maxMillis ?? 2000;
  requireValue(Number.isSafeInteger(maxMillis) && maxMillis >= 1 && maxMillis <= 60000, '搜索时间为 1 至 60000 毫秒');
  if (req.basePrice !== undefined) amount(req.basePrice, '底材价');
  if (req.budget !== undefined) amount(req.budget, '通货预算');
  const pricing = await getPricing();
  const deadline = performance.now() + maxMillis;
  const report = { reasons: new Set(), truncated: false, evaluated: 0 };
  const plans = [];
  // 仅展示尚未获授权的候选项，不把清单传给求解器当作替换许可。
  const placed = [...start.prefixes, ...start.suffixes];
  const markable = req.mechanisms?.includes('forgemark') && start.rarity === 'rare' &&
    ctx.rules.forgemarkMaterialFor(start.base.category) && !placed.some(x => x.fractured || x.desecrated)
    ? placed.filter(x => !targets.some(t => t.modId === x.modId)).map(x => x.modId) : [];
  // 单独运行必保路线，特殊工艺失败时也不影响普通结果。
  try {
    requireValue(!start.desecrated, '已有亵渎词缀，仅评估同件循环');
    const held = [...start.prefixes, ...start.suffixes];
    const keep = [];
    for (const x of held) {
      const wanted = targets.find(t => t.modId === x.modId);
      if (!wanted) keep.push({ mod: x.modId });
      else requireValue(tierIndex(data.mods.get(x.modId), x.tierName) >= wanted.minTierIndex, '普通添加不能替换低阶目标');
    }
    const goal = targetsFor(engine, data, start.base, start, [...req.targets, ...keep]);
    const keys = searchKeys(ctx, req, start);
    // 只差一次添加时，先排除会停在魔法阶段的增幅，防止较便宜的魔法终态挤掉富豪。
    if (req.finish === 'rare' && start.rarity === 'magic' && goal.length === held.length + 1)
      for (const k of keys) if (k.startsWith('augment')) keys.delete(k);
    const ordinary = routes(ctx, req, start.base, start, goal, pricing, keys);
    report.evaluated += ordinary.plansEvaluated;
    report.truncated ||= ordinary.search === 'truncated';
    plans.push(...ordinary.plans.filter(p => req.finish !== 'rare' || p.finalRarity === 'rare'));
    if (!plans.length) report.reasons.add('无符合终点或报价要求的普通路线');
  } catch (error) {
    report.reasons.add(error.message);
  }
  // 每项机制都从原始物品出发，不假设上一步随机揭示已经成功。
  for (const mechanism of req.mechanisms ?? []) {
    if (performance.now() >= deadline) { report.truncated = true; break; }
    try {
      if (mechanism === 'forgemark') plans.push(...forgeRoutes(ctx, req, start, targets, pricing, deadline, report));
      if (mechanism === 'essenceCycle') {
        report.evaluated++;
        plans.push(essenceCycle(ctx, req, start, targets, pricing, deadline));
      }
    } catch (error) {
      if (performance.now() >= deadline) report.truncated = true;
      report.reasons.add(error.message);
    }
  }
  // 只在相同可信度和重试模型内比较价格，单独保留各组代表供估值。
  const groups = new Map();
  for (const plan of plans) {
    const key = plan.coverage.confidence + '/' + plan.retryMode;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(plan);
  }
  const ordered = [], byModel = {};
  for (const [key, group] of groups) {
    group.sort((a, b) => (a.expectedIncludingBases ?? a.expectedCurrency ?? Infinity) -
      (b.expectedIncludingBases ?? b.expectedCurrency ?? Infinity));
    ordered.push(...group);
    const best = group[0];
    const value = sale({ ...req, shipped: true }, best, start, targets);
    const remaining = { ...engine.limitsOf(start.base) };
    for (const side of ['prefixes', 'suffixes']) {
      remaining[side] -= best.onSuccess?.[side].length ?? new Set([...start[side].map(x => x.modId),
        ...targets.filter(t => data.mods.get(t.modId).type === side.slice(0, -2)).map(t => t.modId)]).size;
    }
    byModel[key] = { ...value, openSlotsUpper: { prefixes: remaining.prefixes, suffixes: remaining.suffixes } };
  }
  const best = ordered[0];
  const reasons = [...report.reasons];
  return { ...common, plans: ordered, groups: [...groups.keys()], markable, rejected: reasons, plansEvaluated: report.evaluated,
    search: report.truncated ? 'truncated' : 'complete-in-model',
    searchScope: '仅在相同证据和重试模型内比较，候选不保证全局最优',
    coverage: best?.coverage ?? unavailable(reasons.join('；') || '搜索截断或无合法路线'),
    ...(req.action === 'value' ? { valuations: byModel, valuation: Object.values(byModel)[0] ?? null } : {}) };
}

/** 加载并验证版本，按请求调用对应功能，返回可序列化结果。 */
export async function advise(req, marketDir = undefined, snapshotDir = undefined) {
  requireValue(req && (!req.region || req.region === 'international'), '当前仅支持国际服');
  // 物品核对和材料询价只读各自的数据源，不依赖引擎安装或快照选择。
  if (req.action === 'reference' || req.action === 'quote') return live(req);
  if (['diff', 'import', 'rollback', 'disable', 'promote'].includes(req.action)) {
    verifyEngine();
    return manage(req, snapshotDir);
  }
  requireValue(
    ['lookup', 'probability', 'plan', 'tablet', 'value', 'compare'].includes(req.action),
    '未知 action'
  );
  // 先选快照，再根据其补丁选择受信任的固定提交，禁止从请求加载任意源码。
  const { table, ref, modelled, review, reason, shipped, supplement, generation = 0 } = snapshot(requestVersion(req), snapshotDir);
  const [engine, optimizer, costs, rules, removers] = await loadEngine(table.mods.patch, generation);
  const data = engine.indexPatch(table.mods, table.bases);
  if (shipped) extendIndex(data, supplement, table.essences);
  const ctx = { shipped, phase3: generation === 3, engine, optimizer, costs, data, modelled, review, rules, removers };
  const header = {
    region: 'international',
    version: data.patch,
    pin: engineFor(data.patch, generation).commit,
    ...(generation === 1 || generation === 2 ? { historicalRules: '旧代规则，未包含第三阶段最低词缀等级修正' } : {}),
    sourceBuild: table.mods.sourceBuild,
    source: ref,
    warning: data.patch === baseline ? '历史版本 0.5.0，不能用于当前赛季' : undefined,
    generated: table.mods.generated,
    weights: data.patch === release ? table.mods.weightsSource ?? null : review?.weightsEvidence ?? table.mods.weightsSource ?? null,
    // 新版只返回本次验算依据，具体许可在底材匹配后的 coverage 中给出。
    review: data.patch === release && review
      ? { dataHash: review.dataHash, rulesEvidence: review.rulesEvidence, regressionEvidence: review.regressionEvidence }
      : review,
  };
  // 在分发前拦截旧代和查询动作不支持的选项，不能静默套用其他代次。
  if (req.action === 'lookup' || !ctx.phase3)
    requireValue(req.currency !== 'forgemark' && req.overrides?.forgemarks === undefined &&
      [req.marks, req.mechanisms, req.replaceable, req.finish].every(x => x === undefined),
      '此选项需要第三阶段概率或规划请求');
  // 只开放可严格限制的计算，避免优化器和比较子请求绕过范围检查。
  if (data.patch === release && !shipped) {
    requireValue(['lookup', 'probability'].includes(req.action),
      '1.0 尚未核验路线、估值和碑牌，当前仅支持普通池查询和已核验白底的普通蜕变');
  }
  if (shipped && !modelled && req.action !== 'lookup') refuse(reason);
  if (req.action !== 'lookup') requireValue(modelled, reason ?? '当前快照仅可查询，需验证权重和机制后才能计算');
  // 延迟到状态与能力检查通过后再取价。比较请求也只检查一次行情。
  /** @type {ReturnType<typeof market> | undefined} */
  let pricing;
  /** 首次调用时读取行情，后续调用返回同一份异步结果。 */
  const getPricing = () => pricing ??= market({ ...req, version: data.patch }, marketDir);
  /** 执行单个候选并为新版失败附加可用范围，旧版保持原有错误约定。 */
  const run = async (input) => {
    try {
      if (!ctx.phase3) requireValue(input.currency !== 'forgemark' && input.overrides?.forgemarks === undefined &&
        [input.marks, input.mechanisms, input.replaceable, input.finish].every(x => x === undefined),
        '此选项需要第三阶段快照');
      return await craft(ctx, input, getPricing);
    } catch (error) {
      if (shipped && !error.coverage) error.coverage = unavailable(error.message);
      throw error;
    }
  };
  // 一个比较请求只读取一次行情；候选的交易联盟、预算和币价沿用外层输入。
  if (req.action === 'compare') {
    requireValue(Array.isArray(req.candidates) && req.candidates.length, '需要半成品候选');
    requireValue(req.replaceable === undefined && req.marks === undefined, '替换权限需逐候选提供');
    const candidates = [];
    for (const c of req.candidates) {
      for (const key of ['region', 'version', 'league', 'overrides', 'refresh', 'offline', 'budget', 'market', 'pin', 'engineCommit'])
        requireValue(c[key] === undefined, '候选中的行情字段应放在外层 ' + key);
      try {
        requireValue(c.finish === undefined && (c.mechanisms === undefined || (Array.isArray(c.mechanisms) &&
          c.mechanisms.every(m => Array.isArray(req.mechanisms) && req.mechanisms.includes(m)))), '候选不能扩大机制或修改终点');
        const input = { ...req, ...c, action: 'value' };
        // 即使候选只选择普通路线，也要与其余候选使用同一种分组格式。
        if (ctx.phase3 && req.mechanisms?.length) input.finish ??= 'any';
        if (shipped) {
          requireValue([req.exclude, c.exclude].every((v) => v === undefined || Array.isArray(v)),
            'exclude 需要通货键数组');
          input.exclude = [...new Set([...(req.exclude ?? []), ...(c.exclude ?? [])])];
        }
        candidates.push({ name: c.name, ...await run(input) });
      } catch (error) {
        if (!shipped) throw error;
        candidates.push({ name: c.name, error: error.message, coverage: error.coverage ?? unavailable(error.message) });
      }
    }
    if (shipped) {
      // 按概率证据分组，只把有实价与重购成本的候选列入各自排名。
      const rankings = {};
      for (const confidence of ['verified', 'estimated']) {
        rankings[confidence] = candidates.flatMap((c, index) =>
          c.coverage?.confidence === confidence && Number.isFinite(c.valuation?.margin)
            ? [{ index, name: c.name, margin: c.valuation.margin }] : []).sort((a, b) => b.margin - a.margin);
      }
      // 扩展路线按重试模型单独排名，只有总成本和售价齐备的项才参与。
      if (ctx.phase3 && (req.mechanisms?.length || req.finish !== undefined)) {
        const byModel = {};
        for (const [index, row] of candidates.entries()) {
          for (const [key, value] of Object.entries(row.valuations ?? {})) {
            if (Number.isFinite(value.margin))
              (byModel[key] ??= []).push({ index, name: row.name, margin: value.margin });
          }
        }
        for (const rows of Object.values(byModel)) rows.sort((a, b) => b.margin - a.margin);
        return { ...header, market: (await pricing)?.info, candidates, rankings: byModel };
      }
      return { ...header, market: (await pricing)?.info, candidates, rankings };
    }
    candidates.sort((a, b) => (b.valuation?.margin ?? -Infinity) - (a.valuation?.margin ?? -Infinity));
    return { ...header, market: (await pricing)?.info, candidates };
  }
  const result = await run(req);
  return { ...header, ...(pricing ? { market: (await pricing).info } : {}), ...result };
}

// 从标准输入或参数指定的文件读取一次请求，失败时返回非零状态和结构化原因。
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    // 文件与标准输入统一按 UTF-8 解码，只移除编辑器可能写入的首个字节顺序标记。
    const input = readFileSync(process.argv[2] || 0, 'utf8');
    const req = JSON.parse(input.replace(/^\uFEFF/, ''));
    console.log(JSON.stringify(await advise(req), null, 2));
  } catch (error) {
    console.error(JSON.stringify({ error: error.message, coverage: error.coverage }));
    process.exitCode = 1;
  }
}

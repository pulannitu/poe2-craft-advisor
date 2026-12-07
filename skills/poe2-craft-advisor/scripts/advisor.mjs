import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { baselineDir, loadEngine, pin, requireValue } from './runtime.mjs';
import { join } from 'node:path';
import { manage, snapshot } from './snapshots.mjs';
import { market } from './market.mjs';
import { itemContext, modFor, modIds, tierIndex } from './items.mjs';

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
function routes(context, req, base, start, targets, pricing) {
  const { engine, optimizer, costs, data } = context;
  const basePrice = req.basePrice === undefined ? null : amount(req.basePrice, '底材价');
  const budget = req.budget === undefined ? null : amount(req.budget, '通货预算');
  const prices = costs.pricesForBase(optimizer.indexPrices(pricing.sheet), base);
  // 缺整张行情时只为枚举路线使用固定参考表；所有费用仍须有同联盟实价。
  const exploratory = !Object.keys(prices.currency).length;
  const searchPrices = exploratory ? optimizer.loadPrices(baselineDir) : prices;
  const maxMillis = req.maxMillis ?? 2000;
  requireValue(
    Number.isSafeInteger(maxMillis) && maxMillis >= 1 && maxMillis <= 60000,
    '搜索时间为 1 至 60000 毫秒'
  );
  const options = { level: start.level, maxMillis, policy: { excluded: new Set(req.exclude ?? []) } };
  const found =
    start.rarity === 'normal'
      ? optimizer.optimizePareto(data, searchPrices, base, targets, options)
      : optimizer.optimizeFromItem(data, searchPrices, start, targets, options);
  const plans = found.frontier.map((p) => {
    const priced = p.steps.every((s) => costs.stepIsPriced(prices, s));
    const material = priced ? p.cost.expected : null;
    const total =
      material !== null && basePrice !== null ? material + p.cost.expectedAttempts * basePrice : null;
    return {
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
      (a.expectedIncludingBases ?? a.expectedCurrency ?? Infinity) -
      (b.expectedIncludingBases ?? b.expectedCurrency ?? Infinity)
  );
  const best = plans[0];
  return {
    plans,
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
    quote.league === req.league &&
      quote.region === 'international' &&
      quote.unit === 'exalt-equivalent' &&
      ['listing', 'sale'].includes(quote.kind) &&
      Number.isFinite(Date.parse(quote.at)) &&
      quote.source,
    '装备报价需要同区服、同联盟、同币种及带时间的来源'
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
function craft(ctx, req, pricing) {
  const { engine, optimizer, data } = ctx;
  const { base, start, unresolved } = itemContext(engine, data, req);
  const { base: unused, ...state } = start;
  const common = { base: base.id, state, unresolved, limits: engine.limitsOf(base) };
  if (req.action === 'lookup') {
    const mods = req.mod ? [modFor(data, base, req.mod)] : modIds(base).map((id) => data.mods.get(id));
    return {
      ...common,
      mods: mods.map((m) => ({
        id: m.id,
        text: m.text,
        side: m.type,
        source: m.source,
        tiers: m.tiers.map((t, i) => ({
          tier: 'T' + (m.tiers.length - i),
          ...t,
          meetsLevel: t.ilvl <= start.level,
        })),
      })),
    };
  }
  if (unresolved.length) return { ...common, search: 'needs-item-confirmation' };
  const targets = targetsFor(engine, data, base, start, req.targets);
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
    const step = { currency, tier, add: targets[0].modId, minTierIndex: targets[0].minTierIndex };
    return { ...common, step, ...engine.evaluatePlanFrom(data, start, [step]) };
  }
  if (req.action === 'tablet')
    requireValue(
      ['Tablets_ritual', 'Tablets_overseer', 'Tablets_temple'].includes(base.id),
      '请选择已建模的三类碑牌'
    );
  const result = routes(ctx, req, base, start, targets, pricing);
  const value = sale(req, result.plans[0], start, targets);
  // 目标组合占用的槽位决定继续加工空间的上界，已有杂词可能进一步占位。
  value.openSlotsUpper = { prefixes: common.limits.prefixes, suffixes: common.limits.suffixes };
  for (const target of targets) {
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

/** 加载并验证版本，按请求调用对应功能，返回可序列化结果。 */
export async function advise(req, marketDir = undefined) {
  requireValue(req && (!req.region || req.region === 'international'), '当前仅支持国际服');
  const [engine, optimizer, costs] = await loadEngine();
  if (['diff', 'import', 'rollback'].includes(req.action)) return manage(req);
  requireValue(
    ['lookup', 'probability', 'plan', 'tablet', 'value', 'compare'].includes(req.action),
    '未知 action'
  );
  const { table, ref, modelled, review } = snapshot(req.version);
  const data = engine.indexPatch(table.mods, table.bases);
  const ctx = { engine, optimizer, costs, data, modelled, review };
  const header = {
    region: 'international',
    version: data.patch,
    pin,
    source: ref,
    generated: table.mods.generated,
    weights: review?.weightsEvidence ?? table.mods.weightsSource ?? null,
    review,
  };
  if (req.action !== 'lookup') requireValue(modelled, '当前快照仅可查询，需验证权重和机制后才能计算');
  const priced = !['lookup', 'probability'].includes(req.action);
  const pricing = priced ? await market({ ...req, version: data.patch }, marketDir) : null;
  // 一个比较请求只读取一次行情；候选的交易联盟、预算和币价沿用外层输入。
  if (req.action === 'compare') {
    requireValue(Array.isArray(req.candidates) && req.candidates.length, '需要半成品候选');
    const candidates = req.candidates.map((c) => {
      for (const key of ['region', 'version', 'league', 'overrides', 'refresh', 'offline'])
        requireValue(c[key] === undefined, '候选中的行情字段应放在外层 ' + key);
      return { name: c.name, ...craft(ctx, { ...req, ...c, action: 'value' }, pricing) };
    });
    candidates.sort((a, b) => (b.valuation?.margin ?? -Infinity) - (a.valuation?.margin ?? -Infinity));
    return { ...header, market: pricing.info, candidates };
  }
  return { ...header, ...(pricing ? { market: pricing.info } : {}), ...craft(ctx, req, pricing) };
}

// 从标准输入或参数指定的文件读取一次请求，失败时返回非零状态和结构化原因。
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    // 文件与标准输入统一按 UTF-8 解码，只移除编辑器可能写入的首个字节顺序标记。
    const input = readFileSync(process.argv[2] || 0, 'utf8');
    const req = JSON.parse(input.replace(/^\uFEFF/, ''));
    console.log(JSON.stringify(await advise(req), null, 2));
  } catch (error) {
    console.error(JSON.stringify({ error: error.message }));
    process.exitCode = 1;
  }
}

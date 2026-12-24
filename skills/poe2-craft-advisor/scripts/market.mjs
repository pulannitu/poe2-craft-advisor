import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, rmdirSync } from 'node:fs';
import { join } from 'node:path';
import { baseline, baselineDir, requestVersion, json, publish, requireValue, runtime } from './runtime.mjs';

const hour = 3600000;
const markKey = /^(iron|hide|gold)(?:_greater|_perfect)?$/;

/** 检查报价的联盟、版本、日期和正数价格，返回是否适用于本次估算。 */
export function matches(sheet, request) {
  return (
    !!sheet && (!sheet.region || sheet.region === 'international') &&
    sheet.league === request.league &&
    sheet.patch === request.version &&
    sheet.unit === 'exalt-equivalent' &&
    Number.isFinite(Date.parse(sheet.updated)) &&
    sheet.prices &&
    typeof sheet.prices === 'object' &&
    [sheet.prices, sheet.omens ?? {}, sheet.bones ?? {}].every((group) =>
      !!group && typeof group === 'object' && !Array.isArray(group) &&
      Object.values(group).every((n) => Number.isFinite(n) && n > 0)
    )
  );
}

/** 同步发布同一个联盟的成功检查，避免并发响应颠倒行情或检查时间。 */
function saveChecked(dir, key, request, sheet, now) {
  const incoming = { checkedAt: now, sheet };
  mkdirSync(dir, { recursive: true });
  const lock = join(dir, key + '.lock');
  try {
    mkdirSync(lock);
  } catch (error) {
    if (error.code === 'EEXIST') return incoming;
    throw error;
  }
  try {
    const path = join(dir, key);
    const latest = existsSync(path) ? json(path) : null;
    // 相同采样日期以最近一次检查为准，较老的采样始终保留在后面。
    if (latest && matches(latest.sheet, request)) {
      const delta = Date.parse(latest.sheet.updated) - Date.parse(sheet.updated);
      if (delta > 0 || (delta === 0 && latest.checkedAt > now)) incoming.sheet = latest.sheet;
      incoming.checkedAt = Math.max(now, latest.checkedAt);
    }
    publish(dir, key, incoming);
    return incoming;
  } finally {
    rmdirSync(lock);
  }
}

/** 读取同联盟行情；可注入时钟和网络以验证过期、强刷、断网和联盟隔离。 */
export async function market(request, dir = join(runtime, 'market'), now = Date.now(), fetcher = fetch) {
  requireValue(
    typeof request.league === 'string' && request.league.trim(),
    '成本查询需要国际服交易联盟英文名'
  );
  // 请求与联盟须在缓存命中、离线回退和手动覆盖之前通过同一校验。
  const version = requestVersion(request);
  requireValue(version, '行情需要明确游戏版本');
  request = { ...request, version, league: request.league.trim() };
  const key =
    createHash('sha256')
      .update(JSON.stringify(['international', request.version, request.league]))
      .digest('hex') + '.json';
  const path = join(dir, key);
  let cached = existsSync(path) ? json(path) : null;
  if (cached && !matches(cached.sheet, request)) cached = null;
  let status = 'cached',
    detail;
  // 离线时固定提交中的历史快照仅用作同版本、同联盟的后备价。
  if (request.offline || request.refresh || !cached || now - cached.checkedAt >= hour) {
    try {
      if (request.offline) throw new Error('离线模式');
      const url =
        'https://raw.githubusercontent.com/Dboire9/POE2_HTC/main/data/patches/' +
        encodeURIComponent(request.version) +
        '/prices.json';
      const response = await fetcher(url, { signal: AbortSignal.timeout(8000) });
      requireValue(response.ok, 'HTTP ' + response.status);
      const sheet = await response.json();
      requireValue(matches(sheet, request), '上游没有匹配该版本和联盟的有效行情');
      // 网络请求可能交错，较旧的行情不能覆盖较新的采样。
      cached = saveChecked(dir, key, request, sheet, now);
      status = 'checked';
    } catch (error) {
      const fallback = cached?.sheet ?? (version === baseline ? json(join(baselineDir, 'prices.json')) : null);
      cached = matches(fallback, request) ? { sheet: fallback, checkedAt: cached?.checkedAt ?? null } : null;
      status = cached ? 'historical' : 'missing';
      detail = error.message;
    }
  }
  // 用户输入只作用于当前计算，避免污染后续询价。
  const sheet = structuredClone(
    cached?.sheet ?? { prices: {}, omens: {}, bones: {}, league: request.league, patch: request.version }
  );
  // 旧行情允许没有印记组。逐项隔离异常值，避免一项错误阻断普通通货。
  const invalidForgemarks = [];
  if (sheet.forgemarks !== undefined) {
    const group = sheet.forgemarks;
    sheet.forgemarks = {};
    if (!group || typeof group !== 'object' || Array.isArray(group)) invalidForgemarks.push('forgemarks');
    else for (const [id, value] of Object.entries(group)) {
      if (markKey.test(id) && Number.isFinite(value) && value > 0) sheet.forgemarks[id] = value;
      else invalidForgemarks.push(id);
    }
  }
  const overrides = request.overrides ?? {};
  for (const [group, entries] of Object.entries(overrides)) {
    requireValue(
      ['prices', 'omens', 'bones', 'forgemarks'].includes(group) &&
        entries &&
        typeof entries === 'object' &&
        !Array.isArray(entries),
      '行情覆盖需按 prices、omens、bones 或 forgemarks 分组'
    );
    for (const [id, value] of Object.entries(entries)) {
      requireValue(
        id && !['__proto__', 'constructor', 'prototype'].includes(id) && Number.isFinite(value) && value > 0,
        '无效兑换价 ' + id
      );
      if (group === 'forgemarks') requireValue(markKey.test(id), '无效印记材料 ' + id);
      else requireValue(!id.startsWith('forgemark'), '印记必须按材料分组覆盖');
      (sheet[group] ??= {})[id] = value;
    }
  }
  return {
    sheet,
    info: {
      status,
      detail,
      league: request.league,
      quoteDate: sheet.updated ?? null,
      checkedAt: cached?.checkedAt ? new Date(cached.checkedAt).toISOString() : null,
      source: sheet.source ?? null,
      unit: 'exalt-equivalent',
      estimated: sheet.estimated === true,
      // 手动覆盖只标注本次来源，历史价或推算价均不能提升概率置信等级。
      priceConfidence: status === 'missing' ? (Object.keys(overrides).length ? 'manual' : 'missing') :
        status === 'historical' ? 'historical' : sheet.estimated ? 'estimated' : 'quoted',
      ...(invalidForgemarks.length ? { invalidForgemarks } : {}),
      priceHash: createHash('sha256').update(JSON.stringify(sheet)).digest('hex'),
      omenQuotesAsOf: sheet.omenQuotesAsOf ?? null,
      caveat: sheet.caveat,
      overrides,
    },
  };
}

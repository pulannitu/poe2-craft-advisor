import { createHash } from 'node:crypto';
import { mkdirSync, rmdirSync } from 'node:fs';
import { join } from 'node:path';
import { json, league, publish, release, requestVersion, requireValue, runtime } from './runtime.mjs';
import { reference } from './poe2db.mjs';
import { quote } from './poe-ninja.mjs';

const hour = 3600000;
const limit = 4 * 1024 * 1024;
const defaults = { dir: join(runtime, 'live'), fetcher: fetch, now: undefined };

/** 对缓存键或校验对象生成摘要，避免请求内容成为文件路径。 */
function digest(value) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

/** 按来源键和当前时间读取已核验记录，损坏、错键或未来记录视为未命中。 */
function cached(dir, key, now) {
  try {
    const { record, hash } = json(join(dir, key + '.json'));
    if (record.key === key && Number.isSafeInteger(record.at) && record.at > 0 && record.at <= now &&
        record.data && digest(record) === hash) return record;
  } catch {
    // 首次查询或缓存损坏允许重新联网，离线调用则明确返回缺失。
  }
  return null;
}

/** 在目录内原子发布本次记录，返回缓存写入警告或空值，不因写锁影响实际查询。 */
function save(dir, record) {
  const lock = join(dir, record.key + '.lock');
  try {
    mkdirSync(dir, { recursive: true });
    mkdirSync(lock);
    try {
      // 用请求开始时间判断先后，防止较早请求迟到覆盖新鲜数据。
      const latest = cached(dir, record.key, Number.MAX_SAFE_INTEGER);
      if (!latest || latest.at <= record.at)
        publish(dir, record.key + '.json', { record, hash: digest(record) });
    } finally {
      rmdirSync(lock);
    }
  } catch (error) {
    return '缓存未写入 ' + error.code;
  }
}

/** 从指定响应读取受限的 UTF-8 正文，按解压后的实际字节数限制内存。 */
async function body(response, mime) {
  if (!response.ok || response.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== mime ||
      Number(response.headers.get('content-length')) > limit || !response.body) {
    await response.body?.cancel();
    throw new Error(response.ok ? '来源类型或长度异常' : 'HTTP ' + response.status);
  }
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  // 无长度头或压缩传输也必须检查，超限后立即停止下载。
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > limit) {
      await reader.cancel();
      throw new Error('来源正文过大');
    }
    chunks.push(value);
  }
  return new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks));
}

/** 解析限流响应中的秒数或日期，返回该来源最早可重试的时间戳。 */
function retryTime(header, now) {
  const at = header && /^\d+$/.test(header) ? now + Number(header) * 1000 : Date.parse(header ?? '');
  return Number.isSafeInteger(at) && at > now && at < 8640000000000000 ? at : now + 60000;
}

/** 按请求创建同源缓存读取器，传入固定网址、解析函数后返回资料及来源状态。 */
function createReader(req, env) {
  const { dir, fetcher } = env;
  let limited = false;
  /** 读取指定来源网址，使用传入解析器验证正文，返回数据与缓存状态。 */
  return async (url, parse) => {
    // 两个调用方只构造固定主机的 HTTPS 链接，拒绝跳转到其他页面。
    const { origin } = new URL(url);
    const db = origin === 'https://poe2db.tw';
    requireValue(db || origin === 'https://poe.ninja', '未支持的资料来源');
    const now = env.now ?? Date.now();
    // 原印记分类缓存只包含铁锭，扩展目录后单独更新这个分类的缓存版本。
    const key = digest([url.endsWith('&type=Forgemarks') ? 2 : 1, release, url]);
    const throttle = digest(['retry', origin]);
    const old = cached(dir, key, now);
    const source = { url, fetchedAt: old ? new Date(old.at).toISOString() : null };
    if (!req.refresh && old && now - old.at < (db ? 24 : 1) * hour)
      return { ...source, status: 'cached', data: old.data };

    try {
      // 一旦限流就停止本次请求的后续批次，并为下次命令保存服务端指定的等待时间。
      requireValue(!req.offline, '离线模式');
      const until = cached(dir, throttle, now)?.data.until;
      requireValue(!limited && !(until > now), '来源限流，稍后重试');
      const response = await fetcher(url, { redirect: 'error', signal: AbortSignal.timeout(8000) });
      if (response.status === 429) {
        limited = true;
        const received = env.now ?? Date.now();
        const until = retryTime(response.headers.get('retry-after'), received);
        save(dir, { key: throttle, at: received, data: { until } });
      }
      // 仅保存解析核对过的结构，不持久化网页正文或执行网页代码。
      const data = parse(await body(response, db ? 'text/html' : 'application/json'));
      const warning = save(dir, { key, at: now, data });
      return { url, fetchedAt: new Date(now).toISOString(), status: 'fresh', data, warning };
    } catch (error) {
      return { ...source, status: old ? 'historical' : 'missing', data: old?.data, error: error.message };
    }
  };
}

/** 校验实时动作的版本和联盟，返回独立资料或询价结果；可注入隔离的测试环境。 */
export async function live(req, env = defaults) {
  // 显式处理实时来源的约束，禁止从历史快照推断当前价格。
  requireValue(req.overrides === undefined, '实时动作不接受价格覆盖');
  requireValue(requestVersion(req) === release, '实时资料仅支持国际服 1.0');
  requireValue([req.refresh, req.offline].every(v => v === undefined || typeof v === 'boolean') &&
    !(req.refresh && req.offline), 'refresh 与 offline 需要布尔值且不可同时启用');
  const name = typeof req.league === 'string' ? req.league.trim().replace(/\s+/g, ' ').toLowerCase() : '';
  const canonical = [league, 'HC ' + league].find(x => x.toLowerCase() === name);
  requireValue(canonical || (req.action === 'reference' && req.league === undefined), '需要当前国际服交易联盟');
  // 独立于打造模型，账号、装备原文和手动估值不会传递给第三方。
  const read = createReader(req, env);
  const result = req.action === 'reference' ? await reference(req.item, read) : await quote(req.items, canonical, read);
  return { action: req.action, version: release, region: 'international', ...result };
}

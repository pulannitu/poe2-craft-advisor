import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { randomUUID } from 'node:crypto';

export const pin = '743c79a3a614be06735ced430bbfde37cc30c1d0';
export const runtime = fileURLToPath(new URL('../.runtime/', import.meta.url));
export const upstream = join(runtime, 'upstream');
export const releasePin = 'f2c3b1eff5a130fadd8ae1915a1d76f96a2211f6';
export const shippedPin = '1e0d0ba9a4275f0798fc9b8fad007483c557c152';

/** 根据补丁选择受信任的固定提交和安装目录，旧快照保持原位。 */
export function engineFor(version, shipped = false) {
  // 两个 1.0 引擎共享补丁号，只有本地验证过的第二阶段记录使用新提交。
  if (version === release && shipped)
    return { commit: shippedPin, directory: join(runtime, 'engines', shippedPin) };
  return version === release
    ? { commit: releasePin, directory: join(runtime, 'engines', releasePin) }
    : { commit: pin, directory: upstream };
}
export const baseline = '0.5.0';
export const release = '1.0.0';
export const league = 'Conquerors of Wraeclast';

/** 根据请求版本及已知联盟返回精确补丁号，防止旧规则使用新联盟价格。 */
export function requestVersion(request) {
  const { version, league: name } = request;
  requireValue(version === undefined || (typeof version === 'string' && /^\d+\.\d+(?:\.\d+[a-z]?)?$/.test(version)), '版本格式错误');
  const patch = version === '1.0' ? release : version;
  // 对大小写和多余空白统一识别，避免离线或手动报价绕过校验。
  const normalized = typeof name === 'string' ? name.trim().replace(/\s+/g, ' ').toLowerCase() : '';
  const current = normalized === league.toLowerCase() || normalized === 'hc ' + league.toLowerCase();
  const historical = normalized === 'forbidden rites' || normalized === 'hc forbidden rites';
  const bound = current ? release : historical ? baseline : undefined;
  requireValue(!bound || !patch || patch === bound, '交易联盟与游戏版本不符，需要 ' + bound);
  return patch ?? bound;
}
export const baselineDir = join(upstream, 'data/patches', baseline);

/** 从指定路径读取并解析 UTF-8 JSON，返回原始数据。 */
export function json(path) {
  return JSON.parse(readFileSync(path, 'utf8'));
}

/** 把指定数据写入同目录临时文件，原子替换目标并返回。 */
export function publish(dir, filename, value) {
  mkdirSync(dir, { recursive: true });
  const staging = join(dir, randomUUID() + '.tmp');
  writeFileSync(staging, JSON.stringify(value));
  renameSync(staging, join(dir, filename));
}

/** 检查前置条件，失败时保留具体错误供命令行显示。 */
export function requireValue(condition, message) {
  if (!condition) throw new Error(message);
}

/** 用本地 Git 记录验证提交及源码完整性，成功时返回。 */
export function verifyEngine(version = baseline, shipped = false, staging = undefined) {
  const { commit, directory: installed } = engineFor(version, shipped);
  const directory = staging ?? installed;
  const git = (/** @type {string[]} */ args) =>
    execFileSync('git', ['-C', directory, ...args], { encoding: 'utf8' }).trim();
  requireValue(git(['rev-parse', 'HEAD']) === commit, '引擎提交不匹配，请检查 npm run setup');
  requireValue(
    !git(['status', '--porcelain', '--', 'packages', 'data/patches', 'data/tablets', 'data/found', 'tools/refresh', 'data/shipped-patch.json', 'docs/refresh-1.0.0-diff.md']),
    '引擎或基准数据有本地改动'
  );
  // 发布标记必须与数据版本一致，避免上游切换补丁后悄悄复用旧验算。
  if (commit === shippedPin)
    requireValue(json(join(directory, 'data/shipped-patch.json')).patch === release, '引擎发布补丁不匹配');
}

/** 动态导入已固定的源码模块，返回引擎、优化器及定价函数。 */
export async function loadEngine(version = baseline, shipped = false) {
  verifyEngine(version, shipped);
  const { directory } = engineFor(version, shipped);
  const load = (path) => import(pathToFileURL(join(directory, 'packages', path)).href);
  return Promise.all([
    load('engine/src/index.ts'),
    load('optimizer/src/index.ts'),
    load('optimizer/src/cost.ts'),
  ]);
}

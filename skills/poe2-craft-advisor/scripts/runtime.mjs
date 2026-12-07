import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { randomUUID } from 'node:crypto';

export const pin = '743c79a3a614be06735ced430bbfde37cc30c1d0';
export const runtime = fileURLToPath(new URL('../.runtime/', import.meta.url));
export const upstream = join(runtime, 'upstream');
export const baseline = '0.5.0';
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
export function verifyEngine() {
  const git = (/** @type {string[]} */ args) =>
    execFileSync('git', ['-C', upstream, ...args], { encoding: 'utf8' }).trim();
  requireValue(git(['rev-parse', 'HEAD']) === pin, '引擎提交不匹配，请检查 npm run setup');
  requireValue(
    !git(['status', '--porcelain', '--', 'packages', 'data/patches', 'data/tablets']),
    '引擎或基准数据有本地改动'
  );
}

/** 动态导入已固定的源码模块，返回引擎、优化器及定价函数。 */
export async function loadEngine() {
  verifyEngine();
  const load = (path) => import(pathToFileURL(join(upstream, 'packages', path)).href);
  return Promise.all([
    load('engine/src/index.ts'),
    load('optimizer/src/index.ts'),
    load('optimizer/src/cost.ts'),
  ]);
}

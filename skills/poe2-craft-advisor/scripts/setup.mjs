import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, renameSync, rmSync } from 'node:fs';
import { baseline, engineFor, release, verifyEngine } from './runtime.mjs';
import { prepareShipped } from './prepare-patch.mjs';
import { dirname, join } from 'node:path';

// 在临时目录检出固定提交，防止下载中断影响下次启动。
/** 安装指定版本的固定引擎，验证通过才发布，返回实际提交号。 */
function install(version, shipped = 0) {
  const { commit, directory } = engineFor(version, shipped);
  if (!existsSync(directory)) {
    const parent = dirname(directory);
    mkdirSync(parent, { recursive: true });
    const dir = mkdtempSync(join(parent, 'setup-'));
    try {
      execFileSync('git', ['init', '-q', dir]);
      execFileSync('git', ['-C', dir, 'fetch', '--depth=1', 'https://github.com/Dboire9/POE2_HTC.git', commit], {
        stdio: 'inherit',
      });
      execFileSync('git', ['-C', dir, 'checkout', '-q', '--detach', commit]);
      // 发布前先验证检出结果，不让中断或异常下载占用正式目录。
      verifyEngine(version, shipped, dir);
      // 并发安装只接受同一提交，失败不得覆盖已有副本。
      try {
        renameSync(dir, directory);
      } catch (error) {
        if (!existsSync(directory)) throw error;
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
  verifyEngine(version, shipped);
  return commit;
}
// 重复安装时也检查提交，以免本地修改悄悄改变概率。
for (const version of [baseline, release]) console.log(version + ' 已就绪 ' + install(version));
console.log('1.0.0 第二阶段引擎已就绪 ' + install(release, 2));
console.log('1.0.0 第三阶段引擎已就绪 ' + install(release, 3));
// 只登记显式版本，已有用户需按摘要主动切换。
console.log(JSON.stringify(prepareShipped()));

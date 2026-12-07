import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { pin, runtime, upstream, verifyEngine } from './runtime.mjs';

// 在临时目录检出固定提交，防止下载中断影响下次启动。
if (!existsSync(upstream)) {
  mkdirSync(runtime, { recursive: true });
  const dir = mkdtempSync(join(runtime, 'setup-'));
  try {
    execFileSync('git', ['init', '-q', dir]);
    execFileSync('git', ['-C', dir, 'fetch', '--depth=1', 'https://github.com/Dboire9/POE2_HTC.git', pin], {
      stdio: 'inherit',
    });
    execFileSync('git', ['-C', dir, 'checkout', '-q', '--detach', pin]);
    if (!existsSync(upstream)) renameSync(dir, upstream);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
// 重复安装时也检查提交，以免本地修改悄悄改变概率。
verifyEngine();
console.log('已就绪 ' + pin);

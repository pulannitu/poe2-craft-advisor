# Windows 中文请求输入验收

验收时间为 2026-12-07，分支为 `feature/windows-skill-compatibility`，对象为 [Skill 源码](../../skills/poe2-craft-advisor/SKILL.md)。[实施决策](../notes/implemented/architecture/2026-12-07-windows-skill-compatibility.md) 定义了CLI 编码与回归范围。

## 环境与前置条件

Windows，PowerShell 7.7、Windows PowerShell 5.1、cmd.exe、Git 和 Node v24.22.3。当前 PATH 首选 Node 22，验收进程显式选择已安装的 Node 24 并将其目录置于子进程 PATH 首位。首次安装使用网络获取锁定的 npm 依赖与固定 Git 提交，无须测试账号。测试临时请求文件及缓存由测试清理，开发依赖与引擎保存在包内忽略目录。

## 验收用例

| 编号 | 场景 | 操作 | 预期 | 实际 | 状态 | 证据 |
|---|---|---|---|---|---|---|
| AT-W01 | Windows 文件调用 | 在三种 shell 各执行两次 README 文件调用，使用含中文与空格的临时路径，分别编码为 UTF-8 有 BOM 和无 BOM | 六次概率一致 | 全部返回 Rings/FireResistance，total 为 0.006385492161808372 | 通过 | 已逐次核对目标和概率 |
| AT-W02 | 标准输入与错误 | 使用新增 CLI 回归测试对照文件和管道；传空输入、仅 BOM、双 BOM、损坏 JSON 和字符串内部的标记 | 有效请求结果一致，非法请求退出 1，内部标记保留 | 全部断言满足 | 通过 | [CLI 测试](../../skills/poe2-craft-advisor/tests/advisor.test.mjs) |
| AT-W03 | 开发回归 | 从包根目录安装依赖、固定引擎，运行类型检查及所有用例 | 各命令退出 0 | 全部成功 | 通过 | 下列命令摘要 |

## 自动化结果

- `npm ci` 安装 3 个包。`npm run setup` 就绪提交为 `743c79a3a614be06735ced430bbfde37cc30c1d0`。
- `npm run typecheck` 执行 `tsc --noEmit`，退出 0。
- `npm test` 共 9 项，通过 9，失败 0，跳过 0，取消 0。
- `python quick_validate.py skills/poe2-craft-advisor` 返回 `Skill is valid!`。`git diff --check` 通过。

## 验收结论

**通过**。本轮实际执行范围为 Windows 中文请求输入与回归。macOS 的既有结果见[原验收](2026-12-07-poe2-craft-advisor-skill.md)，本轮未在 macOS 复测。

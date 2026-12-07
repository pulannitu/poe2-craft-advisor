# Windows 中文请求输入

2026-12-07 用户确认。原决策见[工艺顾问架构](2026-12-07-poe2-craft-advisor-skill.md)。

## 目标与现状

PowerShell 5.1 默认的外部命令管道会损坏中文，cmd.exe 会保留 POSIX 示例的单引号。已有 CLI 的文件和标准输入分支分别解析 JSON，均会拒绝 UTF-8 BOM。原 8 个测试已在 Windows Node 24.22.3 通过。

## 决策与风险

CLI 文件参数和标准输入共用 UTF-8 解码与解析，仅移除开头一个 U+FEFF，保留原有错误输出和退出码。文档提供可保存的中文 JSON 及跨 shell 文件调用。回滚时可恢复原输入处理与对应文档，无数据迁移。

## 开发任务

- [x] 1. 在 scripts/advisor.mjs 统一处理请求输入并补 CLI 回归测试。文件及管道均接受有无 BOM 的中文请求，错误 JSON 返回非零退出码。
- [x] 2. 更新 README、包内命令参考及必要入口说明。Windows 用户可直接按示例运行。
- [x] 3. 从 master 创建本地 feature 分支，执行下述验证并记录证据。实际结果见[验收报告](../../../acceptance/2026-12-07-windows-skill-compatibility.md)。

## 测试与验收

1. 在 Windows 从真实目录运行 quick_validate.py，并从包内执行 npm ci、npm run setup、npm run typecheck、npm test。前置条件为 Git、可联网取得固定引擎和锁定依赖、Node >=24.19.0 <25。
2. 用 README 的 82 级戒指 T1 火抗请求，在 PowerShell 5.1、PowerShell 7、cmd.exe 读取含空格与中文路径的 UTF-8 文件，核对目标和总概率。验证文件与标准输入的有无 BOM 形式。
3. 校验空输入、仅 BOM、双 BOM 和非法 JSON 的错误及退出码，验证字符串内部 U+FEFF 保留。
4. macOS 以既有验收为历史基线，本机仅验证 Windows。

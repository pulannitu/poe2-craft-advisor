# 游戏快照和行情更新

游戏数据、打造引擎和行情分别版本化。安装脚本从 [POE2HTC](https://github.com/Dboire9/POE2_HTC/tree/743c79a3a614be06735ced430bbfde37cc30c1d0) 下载固定提交。游戏数据保留原始来源、生成时间和权重说明。上游引擎和数据仅保存在本地运行目录，授权信息见上游 LICENSE。游戏机制变更需更新对应实现或校验已有实现仍适用。

1. 在独立的上游工作副本中准备该版本的 `base_items.json` 和 `mods.json`。可使用上游 `tools/refresh/` 的 RePoE 转换、编年史权重和碑牌处理脚本，参考该版本的 `tools/refresh/run.sh` 确认所需缓存、补丁名及覆盖脚本。勿在 Skill 固定的引擎副本上刷新。
2. 传 `{"action":"diff","directory":"/绝对路径/patch","source":"实际版本与来源"}`。差异对比固定 0.5.0 基准，列出底材、词缀和各阶的新增、移除与变化。缺权重和新机制单独列出。版本不符、无法匹配的池引用和不合法槽位会报错。
3. 用同一输入改为 `"action":"import"`。哈希相同的重复导入保留同一条记录。完整快照写好后才切换当前指针，并保留上一份；失败后仍可查询先前快照。对于新表，默认只开放词缀查询。
4. 若已核对新机制、权重、碑牌来源并运行了对应版本的实际回归，重做导入时可传 `review`。其中 `dataHash` 取自 diff，`engineCommit` 为固定提交，`region` 为 international，`version` 为候选版本。`rulesEvidence`、`weightsEvidence`、`tabletEvidence`、`regressionEvidence` 分别记录实际可复核的来源或验算报告。脚本验证标识、结构和缺口；证据的实质由维护者核实。存在新操作或引擎语义变化，先适配并验证引擎再启用。没有对应实测时维持查询模式。
5. 回退使用 `{"action":"rollback"}`。命令仅影响本地 `.runtime/snapshots/`。导入期间写锁冲突时稍后重试。若进程被强制终止，确认没有导入操作运行后可清理残留的空目录 `write.lock`。

价格命令独立读取上游公开的对应版本 `prices.json` 并核对联盟。快照的市场采样日期与本地成功检查时间分别显示。数据源每天调度一次，开季可能暂时缺价。新联盟需获得匹配快照或玩家提供的本次兑换价。

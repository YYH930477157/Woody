# 行业专家包（Phase 4：Domain Expert Packs）

行业专家包（参考 Agency Agents 的结构化角色蓝图理念）将「总管角色 + 细分模块专家 + 验证员 + 默认护栏 + 共享文件」封装为可复用的 JSON 清单，便于把 Woody 在智能电表固件领域验证成熟的协作范式快速复制到其他垂直工程领域。

## 1. 清单格式（`schema_version: 1`）

类型与校验逻辑见 [expertPack.ts](../../../packages/desktop/src/common/types/team/expertPack.ts)：

```json
{
  "schema_version": 1,
  "id": "smart-meter-dlms",
  "name": "智能电表固件团队 (DLMS / RTOS)",
  "description": "C/C++ RTOS 智能电表研发蓝图",
  "domain": "embedded-meter",
  "dispatcher": { "role_name": "电表总管", "skills": ["woody-meter-business"] },
  "verifier": { "role_name": "固件验证员", "resource_locks": ["hardware:flash", "hardware:serial"] },
  "default_experts": [
    { "id": "alarm", "name": "告警专家", "summary": "...", "paths": ["src/alarm/"], "skills": ["woody-module-expert"] }
  ],
  "shared": ["src/task_table.c", "include/common.h"],
  "default_guardrails": {
    "enforce_write_scope": true,
    "max_rework_cycles": 2,
    "max_concurrent_workers": 3
  }
}
```

## 2. 发现优先级与存储安全

主进程实现见 [expertPacks.ts](../../../packages/desktop/src/process/services/codebaseMemory/expertPacks.ts)，优先级从高到低（同 `id` 高优先级覆盖低优先级）：

1. **项目级**：`<project>/.woody/pack.json`（随代码仓流转，导出时原子写入，拒绝符号链接逃逸与 > 64 KB 文件，兼容加密电脑 PowerShell 明文读取）。
2. **用户全局**：`<userData>/expert-packs/*.json`（企业或个人跨项目复用）。
3. **内置官方包**：`smart-meter-dlms`、`embedded-mcu-rtos`、`fullstack-service`。

## 3. 建团流程交互

- 新建「模块专家」团队时，顶部显示行业专家包选择器（`ExpertPackBar`），可一键应用内置或自定义包的专家模板与共享文件，也支持将当前项目调好的专家清单与护栏导出为 `.woody/pack.json`。
- 应用专家包不改变护栏：新团队的护栏始终来自「设置 → AI 核心 → 团队」，包里的 `default_guardrails` 只随导出保留，供以后参考。
- 未手动点击「应用模板」时，完全保留项目已有 `.woody/experts.json` 或代码记忆识别结果，不破坏既有工作流。

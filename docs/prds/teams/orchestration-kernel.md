# 团队确定性编排内核（Phase 3：原子交接、Convoy 批次与 Deacon 看门狗）

本文档定义 Woody 团队模式 Phase 3（Gas Town 编排思路）的协议契约、AionUI2 已落地能力以及 `YYH930477157/AionCore`（`woody` 分支）的实现规范。

## 1. 核心目标

把 [expertRules.ts](../../../packages/desktop/src/renderer/pages/team/WorkflowPresets/ModuleExperts/expertRules.ts) 与 [presets.ts](../../../packages/desktop/src/renderer/pages/team/WorkflowPresets/presets.ts) 中仍由 Prompt 软约束的流程规则下沉为引擎硬机制：

1. **原子化交接门禁（Gated Handoff）**：`team_submit_handoff` 在同一 SQLite 事务内提交结构化交接并完成任务，解除下游 `blocked_by` 依赖。模块专家团队仍用团队消息汇报，Woody 规则要求成员不调用 `team_submit_handoff`，避免总管收到两份报告。
   - 成员通过 `aioncore mcp-team-stdio` 调用团队工具：工具列表来自团队服务，调用参数却由这个桥自己的参数类型解析，没声明的参数会被丢掉。所以桥必须声明注册表里的每个工具和参数（`team_submit_handoff`、`team_task_create` 的 `requirement_key` / `batch_id` / `resource_locks`），由测试 `team_stdio_schemas_accept_every_registry_argument` 守住。
2. **Convoy 批次调度器**：以 `team_batches` / `team_requirements` 管理 `R1..Rn` 批量需求，强制 `max_concurrent_workers` 并发槽位池、按需求 Fan-in 触发验证及 `resource_locks` 独占硬件锁（如 `hardware:flash` / `hardware:serial`）。
   - 并发闸门按「位置」计数：专家或验证员通过闸门时就占一个位置，这一轮结束（或没能开始）时归还，总管不占位置。以前只数已经开始的轮次，总管一轮里派出多个任务时，被唤醒的成员都在任何一轮开始前检查，会一起通过。等位置期间成员在界面上仍显示「处理中」；因硬件锁等待时不占位置。
3. **Deacon 看门狗**：检测总管空转轮询，以及（在团队打开 `ping_pong_watchdog` 时）成员间无进展的来回消息，只推送 `team.watchdogAlert` 提醒，不暂停成员。看门狗不看一轮跑了多久，慢模型的长轮次不会被打断。
4. **引擎级 Onboarding Barrier**：把前端 `localStorage` 维护的“先专家熟悉、后总管业务梳理”下沉到后端依赖栅栏，前端仅负责展示进度与触发提前释放。

## 2. 已接入的 AionUI2 协议与接口

定义见 [orchestration.ts](../../../packages/desktop/src/common/types/team/orchestration.ts) 与 [ipcBridge.ts](../../../packages/desktop/src/common/adapter/ipcBridge.ts)：

| 通道 / 字段                                                                       | 用途                                                   |
| --------------------------------------------------------------------------------- | ------------------------------------------------------ |
| `GET /api/teams/:team_id/batches`                                                 | 拉取当前团队的 Convoy 批次与 `R1..Rn` 需求状态         |
| `WS team.batchChanged`                                                            | 实时同步批次与需求阶段变更到交付看板                   |
| `POST /api/teams/:team_id/onboarding/release`                                     | 用户点击「现在开始」时通知引擎提前释放 onboarding 栅栏 |
| `WS team.watchdogAlert`                                                           | 推送 `idle_polling` / `ping_pong` 看门狗提醒           |
| `ITeamTaskItem.handoff` / `resource_locks` / `requirement_key` / `delivery_stage` | 交付看板直读结构化交接证据、改动文件数与独占锁标签     |

## 3. 向后兼容（`aioncore v0.2.2-woody.22`）

- 当后端尚未实现 `/batches` 或 `team.watchdogAlert` 时：
  - 交付看板自动回退到 `[R1][R2]` 标题聚类与邮箱交接解析；
  - 团队打开 `ping_pong_watchdog` 时，前端 `useTeamGovernance` 运行本地 `detectPingPongMessages` 监控（2 分钟内 ≥ 4 条无任务推进的交替消息），只在顶部告警条与成员胶囊标示风险；
  - `leadOnboarding.ts` 保留 `localStorage` 兜底，同时在提前启动时尽力调用 `releaseOnboardingBarrier`。

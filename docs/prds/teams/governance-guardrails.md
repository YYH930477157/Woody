# 团队写权限与护栏（Governance & Guardrails）

本文档定义 Woody 团队模式 Phase 2（写权限硬拦截 + FinOps/执行护栏）的前后端契约、AionUI2 已落地能力，以及 `AionCore`（`woody` 分支）侧的对应实现规范。

## 1. 背景与目标

模块专家团队此前依赖 `expertRules.ts` 的纯 Prompt 约束来维持角色边界和防失控（见 [module-experts.md](module-experts.md#限制)）：

- 总管与验证员不改源码、专家只改名下文件、共享文件不并发覆盖；
- 单轮耗时、单轮工具步数、返工轮次与 Token 消耗没有引擎熔断。

本方案将这两类保障拆分为：

1. **写权限策略（`write_policy`）**：由 `.woody/experts.json` 自动派生，在建团时随成员配置下发给 AionCore。
2. **团队护栏（`guardrails`）**：团队级耗时 / 步数 / 返工 / Token 软硬阈值，前端实时监控单轮耗时并可自动暂停，后端可同步在工具/推理循环层强拦截。

## 2. 协议与数据契约（AionUI2 ↔ AionCore）

### 2.1 `POST /api/teams` 扩展字段（均可选，向后兼容）

- 每个 `agents[]` 条目可携带 `write_policy`：

```json
{
  "name": "告警专家",
  "role": "teammate",
  "model": "default",
  "assistant_id": "asst_xxx",
  "write_policy": {
    "mode": "scoped",
    "writable_paths": ["src/alarm/", "src/alarm_*.c"],
    "auxiliary_writable_paths": [".woody/", "E:/meter/.woody/会话文件/2026-12-01_Team/"],
    "protected_markers": [
      {
        "path": ".woody/features/*.md",
        "start": "<!-- woody:generated:start -->",
        "end": "<!-- woody:generated:end -->"
      }
    ]
  }
}
```

三类角色默认映射（`enforce_write_scope === true`）：

| 角色               | `mode`     | `writable_paths`              | `auxiliary_writable_paths`                                                |
| ------------------ | ---------- | ----------------------------- | ------------------------------------------------------------------------- |
| 总管（Dispatcher） | `scoped`   | 空（不拥有文件）              | 知识目录 + 团队共用文件夹 + 共享文件（卡片的 `woody:generated` 区受保护） |
| 验证员（Verifier） | `readonly` | —                             | 知识目录 + 团队共用文件夹                                                 |
| 模块专家（Expert） | `scoped`   | `experts.json` 中自身 `paths` | 知识目录 + 团队共用文件夹（所有功能卡片的 `woody:generated` 区受保护）    |

写保护只拦**验证员改项目文件**，让检查独立于被检查的代码。专家常顺手修几行别人模块里的小问题，总管也会补几行模块之间的胶水（任务表、公共头文件、构建文件），所以**专家或总管改专家名下的文件会放行，但会留记录**：AionCore 广播一条 `allowed: true` 的 `team.policyViolation`（同一成员同一文件每轮只记一次），团队页横幅显示「谁改了谁的文件」，规则要求专家把这类改动写进汇报，总管转告文件主人并放进验证任务。具体规则：

- 知识目录（共用工作区时是 `.woody/`）和团队共用文件夹对所有角色开放。专家按规则顺手改其他专家卡片和 `business.md` 里的旧值，总管维护 `business.md`，都不会被拦。
- 没有专家认领的文件（共享表、公共头文件、构建文件）专家和总管都可以写，由总管决定谁来改；验证员不能写。总管只做少量胶水改动、不编译，改动写进验证任务和汇报，模块内部逻辑仍交给专家。
- 文件归谁按发给成员的归属规则判断：最长的匹配条目胜出（`src/display/` 优先于 `src/`），这决定哪些改动算「改了别人的文件」。`experts.json` 里列出的共享文件放进每位专家的 `auxiliary_writable_paths`，即使落在某位专家的目录里，其他专家也能改。
- 独立工作区（git worktree）模式下，知识目录和团队文件夹留在原项目里、在 worktree 之外，所以以绝对路径下发。AionCore 对绝对路径的规则按绝对路径匹配（Windows 下不区分大小写，`\` 与 `/` 等同，先消去 `..`），工作区相对路径的规则仍按相对路径匹配。

- 请求体顶层可携带 `guardrails`：

```json
{
  "enforce_write_scope": true,
  "max_steps_per_turn": null,
  "token_budget": null,
  "max_rework_cycles": 2,
  "max_concurrent_workers": 3,
  "ping_pong_watchdog": false,
  "require_requirement_confirmation": true
}
```

- 新团队的这组值来自「设置 → AI 核心 → 团队」（客户端设置键 `team.defaults`，存于 AionCore），建团弹窗只显示摘要并提供「在设置中修改」链接。已有团队保留自己的值，在团队页「权限与护栏」里单独调整。
- **没有单轮时长上限。** 成员常用较慢的本地模型，一轮跑得久是正常的，引擎和前端都不会因为时长取消或暂停一轮，也不再有「停滞轮次」告警。旧版本保存的 `max_turn_duration_ms` 会被忽略。
- `max_steps_per_turn` 默认不限；用户设置后，到达上限会取消这一轮并暂停该成员。
- `ping_pong_watchdog` 默认关闭；打开后只提醒（2 分钟内两位成员互发 ≥ 4 条消息且任务无进展），从不暂停成员。
- `require_requirement_confirmation`（「需求确认后才开工」）新团队默认打开，只有显式 `true` 才生效，所以此前建的团队不受影响。规则见 3.4。
- 手动挑选成员的团队没有护栏，例外是以「电表总管」（`woody-meter-lead`）为总管的团队：它的规则本来就要确认需求，所以只带上设置 → 团队里的这一项和返工上限，写入范围等其它项仍然不管。

### 2.2 新增 HTTP 与 WebSocket 通道

| 方向                         | 通道 / 路由                                                          | 用途                                                      |
| ---------------------------- | -------------------------------------------------------------------- | --------------------------------------------------------- |
| HTTP `PATCH`                 | `/api/teams/:team_id/guardrails`                                     | 运行时更新团队护栏配置                                    |
| HTTP `POST`                  | `/api/teams/:team_id/agents/:slot_id/write-grants`                   | 为成员临时授权写入指定路径（body: `{ paths, task_id? }`） |
| HTTP `POST`                  | `/api/teams/:team_id/requirements/:key/review`                       | 用户验收需求（body: `{ decision, note? }`，见 3.4）       |
| WS `team.policyViolation`    | `ITeamPolicyViolationEvent`                                          | 工具层拦截越界写入后实时推送给前端告警条                  |
| WS `team.guardrailTriggered` | `ITeamGuardrailEvent`                                                | 步数/Token/返工触发 80% 预警或 100% 熔断时推送            |
| `ITeamSlotWork` 扩展字段     | `turn_step_count` / `session_input_tokens` / `session_output_tokens` | 实时展示步数与 Token 消耗                                 |

## 3. AionCore 后端实现规范（`YYH930477157/AionCore` `woody` 分支）

1. **持久化**：在 SQLite `teams` 表增加可选 `guardrails_json`，在 `team_agents` 增加可选 `write_policy_json`，并在 `GET /api/teams/:id` 与 `POST /api/teams` 响应中透传。
2. **`TeamWriteGuard` 工具层拦截**：
   - 在 `aionrs` 文件写类工具（`write_file`、`edit_file`、`apply_patch`、`delete_file`）执行前校验 `slot_id` 对应 `write_policy` 与任务级 `extra_writable_paths`（路径归一化、拒绝 `..` 逃逸、支持 `dir/` 与单段 `*`，与 `packages/desktop/src/common/types/team/governance.ts` 保持同一语义）。
   - 对 `protected_markers` 命中文件，若改动涉及 `start..end` 区间则返回 `reason: "protected_region"`。
   - 临时授权是单写锁：授权期间，除被授权成员和文件主人外，其他成员不能写这个路径。文件主人永远能写自己的文件。
   - 带 `task_id` 的授权在任务完成时释放；不带 `task_id` 的授权（告警条上的「临时授权此文件」）在被授权成员下一次结束一轮时释放。
   - 拦截时返回结构化工具错误（包含 `TEAM_WRITE_READONLY_ROLE` 等原因、`path`、`actual_owner` 及引导转交总管的 `hint`），同时广播 `allowed: false` 的 `team.policyViolation`。生成标记区和工作区外的路径对所有角色都拦。
3. **护栏硬熔断**：
   - 单轮工具步数达到 `max_steps_per_turn` 或累计 `UsageReport` Token 达到 `token_budget` 时，80% 广播 `level: "warning"`，100% 暂停当前槽位并广播 `level: "tripped", paused: true`，同时生成一条 `team_ask_user` 供用户决定追加额度或中止。
4. **需求确认与派任务闸门**（`require_requirement_confirmation`）：
   - 需求以编号 `R1`、`R2`… 标识，任务标题用 `[R3]` 前缀（或 `requirement_key`）归到需求上。用户只确认需求，改代码、测试和检查不再问用户，最后由用户验收。
   - 总管调用 `team_ask_user` 时带 `confirm_requirements: ["R3"]`，最后一问只能有一个选项（意为「确认，开始做」），不允许多选。引擎记录结果：选了这一项即确认；只写文字表示要修改，记为第 1 轮未确认；同一需求第二次确认无论怎么答都算确认；已确认的需求再要确认会被拒绝（没有第三轮）。用户点「不回答」或这一轮被停止时不计轮次。确认状态存在 `team_requirement_confirmations` 表（迁移 048），重启后仍在，为夜间值守做准备。
   - 打开闸门后，`team_task_create` / 改派 `owner` 给成员（不含总管）时，任务所属的每个需求必须已确认、没有全部完成、返工没有超过上限，否则工具返回错误、任务不建；错误里写明该做什么（先确认、改用下一个空闲编号，或向用户汇报）。不带需求编号的任务不受限，例如只问某个模块的问题。
   - 团队工具的 stdio 桥（aionrs 成员走这条路）出于安全会把错误原文换成通用的「local team tool returned an error」。闸门拒绝、成员不存在、`kind` 不对、确认问题写错这几类错误由引擎标成 `details.classification: "guidance"`，只有带这个标记的错误原文会传给模型，其它错误仍然隐藏。
   - 返工轮次从用户最近一次确认时算起；超过 `max_rework_cycles` 后，总管用 `confirm_requirements` 再问一次、只给一个「继续修改」选项，用户选了就再允许同样多轮。没开闸门时 `max_rework_cycles` 仍只提醒。
   - 写保护也按任务把关，有两条规则：
     - 成员手上没做完的任务全是评估任务时，引擎拒绝它改项目文件，原因是 `evaluation_only`。
     - 打开闸门后，成员（不含总管）手上没做完的任务里没有一个是带需求编号的改动任务（非评估）时，也不能改项目文件，原因是 `task_required`。所以改代码和返工都要通过带编号的任务；只发消息、或只有一个用来问问题的无编号任务，专家都改不了。

     这两条不管 `enforce_write_scope` 怎么设都生效，也不能用「临时授权此文件」放行。知识目录、成员的辅助可写路径和工作区外的文件不受影响。引擎在会话启动时读入任务，之后每建一个任务、改一次任务都同步更新。

   - `team_task_create` 新增 `kind: "evaluate"`：只读评估任务，不算返工；只有评估任务的需求处于「计划中」。任务响应带 `kind`，需求项带 `confirmed_at`，交付看板上已确认的需求显示「已确认」，确认问题在弹窗里显示「确认需求 R3」。
   - 引擎记下每一轮确认的原话：总管问了什么、用户怎么答（`record_json`，迁移 049）。给成员建任务或改派任务时，引擎在任务描述末尾附上「User-confirmed requirement R3」一段，逐轮写明问题和用户的回答，所以成员看到的是用户自己的话，而不是总管的转述。同一段不会重复附加。用户确认后不再问用户；理解偏差由验证员对照这段原话检查。
   - 验证员的结论是结构化的：消息以 `status: passed` 或 `status: changes_requested` 开头，通过时再写 `concerns:` 列表或 `concerns: none`；走 `team_submit_handoff` 的成员用 `concerns` 字段。「有顾虑的通过」在总览上单独显示，留给用户验收时判断。
   - 用户验收：`POST /api/teams/:team_id/requirements/:key/review`，`decision` 为 `accept`（验收）、`waive`（检查没通过仍然验收，需用户确认）或 `changes`（要修改，`note` 写要改什么）。前两种记 `accepted_at`（`waive` 另记 `accepted_waived`），需求算完成；`changes` 清掉验收、记 `reopened_at`，返工轮次从这时重新计算，并把用户的话作为系统消息发给总管，由总管建返工任务。用户写的修改意见也作为一轮（`kind: "review"`）记进确认记录，所以返工任务描述末尾那一段带着这句话；那一段写明后面一轮和前面不一致时以后面为准，成员不会按被推翻的旧确认去改。
   - 漏派提醒：总管一轮结束时，如果所有成员都空闲、总管也没有未读消息，而某个已确认、没验收的需求一个没做完的任务也没有（要么从没有改动任务，要么被要求修改后还没建新任务），引擎给总管发一条系统消息列出这些需求。同一需求在任务数没变时只提醒一次。没开闸门时不提醒。

## 4. 向后兼容（`aioncore v0.2.2-woody.22`）

- 老版本 AionCore 不认识 `write_policy`，见下方注意；
- AionUI2 将每个团队的配置快照保存在 `localStorage`（前缀 `team-governance-`，已接入 `pruneOrphanTeamStorage` 自动清理），用于步数/Token 提示和成员写权限视图。前端从不自行暂停成员。
- 注意：`woody.22` 的 `TeamAgentInput` 拒绝未知字段，新版 Woody 建专家团队时总会发送 `write_policy`，所以必须先发布带本功能的 AionCore 再升级 Woody。
- 同理，`woody.22` 的 `team_ask_user` 拒绝未知参数，而新版总管规则要求带 `confirm_requirements`；旧 AionCore 会忽略 `require_requirement_confirmation`，不会拦任务。需求确认要和带迁移 048、049 的 AionCore 一起发布；旧 AionCore 没有验收路由，总览上的验收按钮会报错。

## 5. Woody 团队总览

团队页有三个视图：**总览**（默认）、**成员对话**（单个成员全屏）和**详细消息**（消息与任务看板）。原来的成员并排视图已删除，存着「并排」偏好的团队打开时进入总览。

- **等你处理**：待回答的问题（确认需求的问题标出需求编号）和待验收的需求，按时间先后排；没有时提示团队在自己推进。
- **需求**：带编号的需求分六列：待确认、评估、实施、检查、待验收、已完成。卡片显示负责成员、改动文件数和返工轮次，等用户处理、检查没通过或「还没安排」（已确认但没人在做，和引擎的漏派提醒同一条件；总管正在工作时不加，那时它还在安排）时加标签。被用户要求修改、还没建返工任务的需求回到「实施」列。还没有任务的需求，卡片标题取自确认问题的第一句；有任务后取第一个实施任务；被用户要求修改过的，取那之后的第一个实施任务，免得标题还写着被改掉的值。没开闸门的团队没有确认这一步，需求按任务进度排列。
- **成员**：每个成员一行，写着现在做的任务（或「安排工作」）和状态，条形图显示最近 30 分钟在评估、实施、检查、安排工作还是等用户。轮次时间从页面打开后开始记录，更早的部分用任务的起止时间代替。
- **详情**：选中需求后显示确认记录（每轮问题和用户原话，验收时写的修改意见单独标出）、步骤（成员、评估只读、用时）、检查结论和顾虑（团队里没有检查员时写明跳过）、改动文件（项目在 Git 仓库里时可展开看相对上次提交的差异），以及验收按钮：「验收通过」「要修改」，检查没通过时还有「仍然验收」。
- 底部「给团队提需求」直接发给总管，总管先和用户确认理解。

# AGENTS.md — dsh-engineering-workflow-gate 维护说明

本文件面向 AI / 维护者；面向用户的安装与使用说明见 [README.md](README.md)。

## 目录结构

| 文件 | 职责 |
| --- | --- |
| `index.js` | Cordis 插件入口：`name`/`inject: [tools, sessionProjections]`/`apply`；`workflow_gate` 工具定义、`ask_user` 参数模板与结果组装 |
| `lib/state.js` | 纯状态机：`blankState`、`parseState`、`foldState`、`applyAction`、`describePhase`、`validateCardStructure` 与常量 |
| `lib/guard.js` | 纯守卫：`evaluateGuard(exec, readState)`、`extractPatchPaths(input)`、`validatePendingAskUser(exec, card)` |
| `lib/paths.js` | cwd 解析、topic 校验、路径规范化与工作流文档目录归属判断 |
| `lib/skill-install.js` | 随插件内附技能：`ensureWorkflowSkill` 检测用户技能根目录，缺失时把 `skill/SKILL.md` 写入 `$DSH_HOME/skills/engineering-workflow/SKILL.md`，已存在不覆盖 |
| `skill/SKILL.md` | 插件附带的 `engineering-workflow` 技能原文档（与 `/root/.dsh/skills/engineering-workflow/SKILL.md` 同步维护） |
| `LICENSE` | MIT 许可 |
| `cordis.patch.yml` | bundle patch：`- insert: - id: engineering-workflow-gate / name: dsh-engineering-workflow-gate` |
| `package.json` | `type: module`、`main: index.js`、`exports`（`.`/`./cordis.patch.yml`/`./package.json`）、`dsh.bundle.patch`、`scripts.test` |
| `tests/state.test.js` | 状态机：激活、动作、show/answered/unanswered/dismiss、revise 退回、旧卡回答不推进、完整流程 |
| `tests/guard.test.js` | 守卫：各阶段写入范围、apply_patch 路径、子代理/团队工具、嵌套调用、ask_user 参数校验、拒绝文案 |
| `tests/plugin.test.js` | 插件接线：假 ctx/假 session 验证 `apply` 注册、`workflow_gate` 执行、守卫分派、投影按会话隔离 |
| `tests/skill-install.test.js` | 技能自动安装：缺失时写入内附技能、已存在不覆盖、`~/.agents` 根检测、`apply` 触发安装 |

## 约束（不要违反）

- 零第三方依赖：只用 `node:` 内置模块（生产代码仅 `node:path`、`node:fs`、`node:os`、`node:url`；测试用 `node:test`、`node:assert/strict`）。
- 不导入任何 DSH 内部包（`@deepseek-ai/*`、`dsh-*`）：本地 link 插件在 profile 里解析不到官方模块。
- 工具定义必须是普通对象（不能 import `defineTool`），含 `name`、`resident: true`、`description`、`parameters`、`output: { schema, render }`、`execute`。
- 不修改 `/root/.dsh/skills/engineering-workflow/SKILL.md` 或 profile；安装由主代理经 `plugin_manager` 执行，不手工编辑 profile。
- 投影状态必须是纯 JSON，`foldState`/`applyAction` 同步且纯：不关心的事件必须 `return state`（同一引用，`Object.is`）。
- 守卫同步、只读内存状态，不做文件系统 I/O。
- 技能自动安装只在 `apply(ctx)` 启动时执行一次：检测 `$DSH_HOME/skills` 与 `$DSH_AGENTS_HOME/skills` 下的目录包 `engineering-workflow/SKILL.md` 或扁平 `engineering-workflow.md`；任一存在即返回 `exists`，不覆盖；都不存在才复制内附 `skill/SKILL.md` 到 `$DSH_HOME/skills/engineering-workflow/SKILL.md`；失败只 `logger.warn` 不阻断插件。
- 更新技能内容时同时更新 `/root/.dsh/skills/engineering-workflow/SKILL.md` 与插件内 `skill/SKILL.md`，保持两份一致；发版前用 `cmp` 校验。

## 命令

在 `/home/dsh/engineering-workflow-gate` 下：

- 测试：`node --test tests/*.test.js`（等价 `npm test`）。
- 语法检查：`node --check index.js lib/state.js lib/guard.js lib/paths.js lib/skill-install.js`。
- 安装（主代理执行）：`plugin_manager({ action: 'install_bundle', target: '/home/dsh/engineering-workflow-gate' })`。

## 关键不变量

### 投影（key `engineeringWorkflowGate`，stateVersion `1`）

- 状态结构：`{ v: 1, active, phase, topic, workflowSeq, cardSeq, pendingCard, lastAction }`；`parseState` 只做结构校验，注册时以 `stateSchema: { parse: parseState }` 接入（不引入 zod）。
- 激活条件：`user/message` 的 `data.source = { kind: 'skill-invocation', name: 'engineering-workflow' }`，或 `tool/call` / `tool/ptc-dispatch-start` 的 `name === 'skill'` 且 `arguments.name === 'engineering-workflow'`。仅在 `active === false` 时激活：`workflowSeq + 1`、`cardSeq = 0`、`topic = ''`、`pendingCard = null`、`lastAction = null`、`phase = 'alignment'`。激活期间再次加载技能不重置。
- 事件参数：`tool/call.arguments` 是模型产出的原始 JSON 字符串（需 `JSON.parse`，失败则忽略）；`tool/ptc-dispatch-start.arguments` 已是对象；`workflow_gate` 的 callId 分别取 `tool/call.callId` 与 `tool/ptc-dispatch-start.subCallId`（后者等于 PTC 子调用的 `exec.callId`）。
- 卡片台账事件只处理 `plugin:dsh-deep-ptc-mode/cards` 且 `data.v === 2`：
  - `op: 'show'`：`id === pendingCard.id`、`body.kind === 'question'`、`validateCardStructure(pendingCard.kind, body)` 通过，且 `rev` 大于已知 `shownRev`（或首次）时记录 `pendingCard.shownRev = rev`；
  - `op: 'phase'` 且 `phase === 'answered'`：要求 `id === pendingCard.id`、`rev === pendingCard.shownRev`、`result.answers` 为对象。`alignment` 至少一个非空回答 → `requirements_draft`（空回答只清 pendingCard）；`requirements_confirm` / `design_confirm` 的 `answers.decision === 'pass'` 前进，否则退回 `requirements_draft` / `requirements_confirmed`；`cancel` 的 `pass` → `active = false, phase = 'cancelled'`；处理完一律清除 `pendingCard`；
  - `op: 'phase'` 且 `phase === 'unanswered'`，或 `op: 'dismiss'`（同 id 且 `rev === shownRev`）：清除 `pendingCard`，阶段不变（模型需重新申请新卡）。
- 卡片 ID：`ewf-<workflowSeq>-<kind>-<cardSeq>`，总长不超过 64（Deep PTC `MAX_ID`）。
- `lastAction`：`applyAction` 合法时写入 `{ callId, action }`（`status` 也写入，但其它状态不变）。`workflow_gate.execute` 用 `state.lastAction.callId === exec.callId && lastAction.action === action` 确认本次调用已被折叠进投影（DSH 在准备/执行工具体之前追加 `tool/call` 与 `tool/ptc-dispatch-start`），不匹配就抛错；不会用执行结果直接改状态。

### 守卫（`ctx.tools.guard`）

- 激活前、`design_confirmed`、`completed`、`cancelled`：放行。受控阶段：`alignment`、`requirements_draft`、`requirements_confirmed`。
- 受控阶段：`subagent`、`subagent_fork`、`team_task_create`、`team_task_update` 一律拒绝；`team_task_list`、`team_task_get` 与其他只读工具放行。
- `write`/`edit` 取 `arguments.file_path`；`apply_patch` 从 `input` 的 `*** Add File:` / `*** Update File:` / `*** Delete File:` / `*** Move to:` 行提取路径；相对 `session.header.cwd || process.cwd()` 用 `node:path` 规范化后判断是否位于 `.engineering-workflow/<topic>/` 内。
- 允许写入：`alignment` 全部拒绝；`requirements_draft` 仅该目录内非 `design-` 开头文件；`requirements_confirmed` 仅该目录内任意文件；topic 为空或无效、缺少有效 `file_path`、`apply_patch` 未解析出路径或任一目标越界时拒绝。
- `ask_user`：仅当 `arguments.id === pendingCard.id` 时用 `validatePendingAskUser` 校验参数（与 show 校验共用 `validateCardStructure`）；其他 id 不校验、不推进。pendingCard 存在时即使阶段是 `design_confirmed`（取消卡）也校验参数。
- 拒绝返回 `{ reason, info: { name: 'EngineeringWorkflowGateError', code: 'EWF_GATE_DENIED' } }`；`reason` 由 `describePhase` 拼出「当前阶段 + 被禁止动作 + 当前阶段允许 + 应完成的下一步」。
- 投影读取抛错或缺少 agent/session 时放行（fail-open），避免门禁自身故障阻断会话。

## 编码约定

- 中文注释、中文拒绝文案；标识符英文；2 空格缩进、单引号、分号。
- 无构建步骤，ESM only（`type: module`）。
- 改动状态字段或折叠语义时同步递增 `stateVersion` 并更新测试。

## 已知坑

- 相对路径按 `session.header.cwd || process.cwd()` 解析（设计文档 §3.2 规定）。若会话通过 worktree / forge 切换了实时 working directory（`ctx.workingDirectory` 投影），`header.cwd` 会与实时 cwd 不一致，相对路径解析可能有偏差；需要精确时可在 `evaluateGuard` 中优先读 `exec.agent.ctx.workingDirectory.get(session)`。
- Deep PTC 卡片台账格式（`v: 2`、`show`/`phase`/`dismiss`、`result.answers`、`rev === shownRev`）是外部契约；Deep PTC 升级改变格式后要同步 `foldCardEvent` 与 `tests/state.test.js` 里的样例。
- 守卫只看工具名与参数，不解析 `run_code` 程序或 `bash` 命令（tools-only 范围）。
- `Object.is` 引用相等是投影性能前提：不关心的事件必须原样返回 `state`，不要在 fold 中做无意义拷贝。
- `apply` 里 `ctx.sessionProjections.register` 需要 `await`，返回句柄的 `stateOf(session)` 是同步读取；三个注册都挂在 `ctx.effect` 上，测试用假 ctx 验证 disposer。

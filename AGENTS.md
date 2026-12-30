# AGENTS.md — dsh-engineering-workflow-gate 维护说明

本文件面向 AI / 维护者；面向用户的安装与使用说明见 [README.md](README.md)。同一事实只在对应读者文档维护一处，另一处一行指向。

## 目录结构

| 文件 | 职责 |
| --- | --- |
| `index.js` | Cordis 插件入口：`name`/`inject: [tools, sessionProjections, commands, skills]`/`apply`；`workflow_gate` 工具定义（参数枚举随 `ACTIONS`，含 `advance`/`rework`/`finish`）、按 `askTool` 生成 `ask_user` / `ask_user_question` 参数模板与结果组装；`/workflow-gate on|off|cancel|trim <design|coding|review>=<on|off>` 命令解析（导出 `parseGateCommand`）与 handler（`gateCommandResult`）；`agent/pre-step` 技能与阶段上下文注入接线；技能自动安装触发 |
| `lib/state.js` | 纯状态机：`PROJECTION_KEY`、`STATE_VERSION`、`PHASES`/`PHASE_LABELS`、`CARD_KINDS`、`ACTIONS`、`STAGE_IDS`/`STAGE_LABELS`、`parseGateCommand`、`switchCommandEvent`、阶段裁剪与启用阶段计算、`blankState`、`parseState`、`foldState`、`applyAction`（`advance`/`rework`/`finish` 等）、`describePhase`、`validateCardStructure` / `validateNativeAskStructure`、`nativeAnswersToAnswers`、`gateView`/`parseGateView` 与常量 |
| `lib/guard.js` | 纯守卫：`evaluateGuard(exec, readState, options)`、`GATED_PHASES`、`extractPatchPaths(input)`、`validatePendingAskUser(exec, card)`、`validatePendingNativeAskUser(exec, card)` |
| `lib/ask-tool.js` | 提问工具检测：`resolveAskTool(tools, agent)` / `makeAskToolFor(tools)` 按公开的 `ctx.tools.get(name, agent)` 选择 Deep PTC `ask_user` 或原生 `ask_user_question`（受工具限制影响） |
| `lib/phase-context.js` | 阶段上下文消息（含启用/裁剪阶段摘要）：`phaseContextKey`、`phaseContextText`、`createPhaseContextMessage`、`hasPhaseContextMessage` |
| `lib/paths.js` | cwd 解析、topic 校验、路径规范化与工作流文档目录归属判断 |
| `lib/skill-install.js` | 随插件内附技能：`ensureWorkflowSkill` 检测用户技能根目录，缺失时把 `skill/SKILL.md` 写入 `$DSH_HOME/skills/engineering-workflow/SKILL.md`，已存在不覆盖 |
| `lib/skill-inject.js` | 强制加载与阶段上下文：`renderWorkflowSkillContent`、`createWorkflowSkillMessage`、`hasWorkflowSkillMessage`、`userRequestedWorkflowSkill`、`createSkillInjector({ readState, loadSkill, resolveAskTool, logger })`（技能加载条件为 `active && !skillLoaded && phase 非 inactive/cancelled`，阶段上下文注入含阶段配置摘要） |
| `client.js` | 浏览器半（`window.__ModuleLoader__.load`）：`conversation.chat.commandview`（`workflow-gate` 命令行隐藏、错误显示）；`conversation.input.dock`（「工程化」设置按钮与设置浮层：工作流使能开关、设计/编码/审核裁剪开关、取消工作流按钮）；`conversation.view`（会话内「工程化」页面：状态栏与阶段流程图、阶段产物列表、产物内容区）；经 `remote.commands.execute(sessionId, '/workflow-gate ...', [])` 执行命令，经 `remote.workspaceFiles.list/read` 枚举/读取 `.engineering-workflow` 产物、`sidebarRight.openResource` 调用 DSH 预览；包含约定文件名匹配与文档头部元信息解析 |
| `skill/SKILL.md` | 插件附带的 `engineering-workflow` 技能原文档（与 `/root/.dsh/skills/engineering-workflow/SKILL.md` 完全同步维护，发版前用 `cmp -s` 校验） |
| `.github/workflows/publish.yml` | GitHub Release（`published`）触发：校验 release tag 与 `package.json` 版本一致、运行测试、通过 npm Trusted Publishing（OIDC，`id-token: write`）执行 `npm publish --provenance --access public`；需在 npm 包设置配置 Trusted Publisher（workflow 名 `publish.yml`） |
| `LICENSE` | MIT 许可 |
| `cordis.patch.yml` | bundle patch：`- insert: - id: engineering-workflow-gate / name: dsh-engineering-workflow-gate` |
| `package.json` | `type: module`、`main: index.js`、`exports`（`.`/`./client`/`./cordis.patch.yml`/`./package.json`）、`dsh.bundle.patch`、`dsh.client`（web、`client.js`、`inject` 含 `@deepseek-ai/dsh-client-ui-conversation`、`@deepseek-ai/dsh-client-locale`、`@deepseek-ai/dsh-api-remotes`、`@deepseek-ai/dsh-client-ui-sidebar-right`）、版本 `0.3.1`、`scripts.test` |
| `tests/state.test.js` | 状态机：on/off/cancel/trim 命令折叠与引用不变量、技能加载 `skillLoaded`、阶段上下文 `contextKey` 折叠与去重、compaction 重置、原生 `ask_user_question` 绑定/答案批/timed pending/延迟回答推进、选项顺序校验、五阶段推进与裁剪跳过、需求/设计确认 pass/revise、`advance`/`rework` 合法性与退回目标（含编码/审核裁剪组合）、`finish` 仅验收阶段且自动进入新 `alignment`（`workflowSeq` 递增、`lastAction` 保留、可直接 `begin`）、卡片类型不再包含 cancel、wire 视图 `stages`/`trim`（含 inactive/cancelled/回退）、完整流程 |
| `tests/guard.test.js` | 守卫：`GATED_PHASES` 各受控阶段写入范围（alignment 全拒、requirements_draft 非 `design-` 文件、requirements_confirmed/design_draft 目录内任意文件）、apply_patch 路径、子代理/团队工具、嵌套调用、`ask_user` 与 `ask_user_question` 参数校验、拒绝文案与指引 |
| `tests/plugin.test.js` | 插件接线：假 ctx/假 session 验证 `apply` 注册、提问工具检测、`/workflow-gate` 命令（on/off/cancel/trim 语法与状态校验、错误文案、hint）、pre-step 技能与阶段上下文注入、`workflow_gate` 执行与原生降级模板（含 `advance`/`rework`/`finish`）、守卫分派、投影按会话隔离 |
| `tests/ask-tool.test.js` | 提问工具检测：两种工具优先 `ask_user`、仅原生时降级、缺失/异常回退与包装函数 |
| `tests/skill-inject.test.js` | 注入器：规范渲染、首次注入、已加载/手势/拒绝/取消/非受控阶段跳过、阶段上下文注入与去重、启用/裁剪阶段摘要、原生环境提示、失败只告警 |
| `tests/client.test.js` | 客户端 bundle：fake react/ctx 校验 `window.__ModuleLoader__` 注册、commandview 隐藏与错误显示、输入区按钮与设置浮层（外部点击/Esc 关闭、开关/裁剪/取消可用性与命令调用）、`conversation.view` 页面注册与渲染结构、产物文件名识别/头部元信息解析/topic 分组与当前 topic 置顶/被裁剪阶段过滤 |
| `tests/skill-install.test.js` | 技能自动安装：缺失时写入内附技能、已存在不覆盖、`~/.agents` 根检测、`apply` 触发安装 |

## 约束（不要违反）

- 零第三方依赖：宿主代码与测试只用 `node:` 内置模块（生产代码仅 `node:path`、`node:fs`、`node:os`、`node:url`、`node:crypto`；测试用 `node:test`、`node:assert/strict`、`node:fs`、`node:vm`、`node:url`）；客户端只允许 `require('react')`，不 require 任何 DSH 客户端包。
- 不导入任何 DSH 内部包（`@deepseek-ai/*`、`dsh-*`）：本地 link 插件在 profile 里解析不到官方模块。
- 工具定义必须是普通对象（不能 import `defineTool`），含 `name`、`resident: true`、`description`、`parameters`、`output: { schema, render }`、`execute`。
- 不修改 profile（`package.json` / `cordis.patch.yml`）；安装由主代理经 `plugin_manager` 执行，不手工编辑 profile。
- 投影状态必须是纯 JSON，`foldState`/`applyAction` 同步且纯：不关心的事件必须 `return state`（同一引用，`Object.is`）；`trim` 字段未变化时也返回原引用。
- 守卫同步、只读内存状态，不做文件系统 I/O。
- 技能自动安装只在 `apply(ctx)` 启动时执行一次：检测 `$DSH_HOME/skills` 与 `$DSH_AGENTS_HOME/skills` 下的目录包 `engineering-workflow/SKILL.md` 或扁平 `engineering-workflow.md`；任一存在即返回 `exists`，不覆盖；都不存在才复制内附 `skill/SKILL.md` 到 `$DSH_HOME/skills/engineering-workflow/SKILL.md`；失败只 `logger.warn` 不阻断插件。
- 更新技能内容时同时更新 `/root/.dsh/skills/engineering-workflow/SKILL.md` 与插件内 `skill/SKILL.md`，保持两份完全一致；发版前用 `cmp` 校验。
- 客户端不依赖 DSH 客户端包、不读写其他插件内部 DOM，也不查询 `[data-conversation-tabs]`（页面通过 `conversation.view` 槽位注册）；服务未就绪时不注册依赖它的插槽，不抛错阻断其他插件。

## 命令

在 `/home/dsh/engineering-workflow-gate` 下：

- 测试：`node --test tests/*.test.js`（等价 `npm test`）。
- 语法检查：`node --check index.js client.js lib/state.js lib/guard.js lib/ask-tool.js lib/phase-context.js lib/paths.js lib/skill-install.js lib/skill-inject.js`。
- 技能两份一致性：`cmp -s skill/SKILL.md /root/.dsh/skills/engineering-workflow/SKILL.md`（返回 0）。
- 安装（主代理执行）：`plugin_manager({ action: 'install_bundle', target: '/home/dsh/engineering-workflow-gate' })`。

## 关键不变量

### 投影（key `engineeringWorkflowGate`，stateVersion `4`）

- 状态结构：`{ v: 4, active, phase, topic, workflowSeq, cardSeq, pendingCard, lastAction, skillLoaded, contextKey, trim, beforeCancel }`。`trim` 为 `{ design: boolean, coding: boolean, review: boolean }`，默认全部 `true`；`beforeCancel` 为取消前阶段或 `null`；`pendingCard` 可带 `nativeCallId`、`shownRev`；`contextKey = "<workflowSeq>:<phase>"`，初始 `'0:inactive'`。`parseState` 校验 `v === 4`、`trim` 三个布尔、`beforeCancel` 为 `null` 或合法阶段名等结构；注册时以 `stateSchema: { parse: parseState }` 接入，同时提供 `wire: { viewSchema: { parse: parseGateView }, view: gateView, summary: false }` 供客户端 `useProjection('engineeringWorkflowGate')` 读取（不引入 zod）。
- 阶段集合：`PHASES = [inactive, alignment, requirements_draft, requirements_confirmed, design_draft, coding, reviewing, acceptance, cancelled]`；不再有 `design_confirmed`、`completed` 长期停留阶段。`CARD_KINDS = [alignment, requirements_confirm, design_confirm]`（无 cancel 卡）。`ACTIONS = [status, begin, request_alignment, request_requirements_confirm, request_design_confirm, advance, rework, finish]`（不含取消申请动作）。
- 阶段裁剪：启用阶段固定顺序为 需求→设计（`trim.design`）→编码（`trim.coding`）→审核（`trim.review`）→验收（需求、验收不可裁剪），阶段推进按启用阶段自动跳过裁剪阶段；`stateVersion` 升级丢弃 0.2.x 旧状态。
- 开关/流程命令（`command/run` 的 `data.name === 'workflow-gate'`，用 `parseGateCommand` 解析 `data.args`，大小写不敏感）：
  - `on`：仅 `active === false` 时激活：`active = true`、`phase = 'alignment'`、`topic = ''`、`workflowSeq + 1`、`cardSeq = 0`、`pendingCard = null`、`lastAction = null`、`beforeCancel = null`；保留 `trim`、`skillLoaded`、`contextKey`；已激活时重复 `on` 不重置。
  - `off`：`active = false`、`phase = 'inactive'`、`pendingCard = null`、`beforeCancel = null`；保留 `trim`、`skillLoaded`、`topic`、`workflowSeq`；不解绑已加载技能内容（日志 append-only）。
  - `cancel`：仅 `active === true` 生效：`active = false`、`phase = 'cancelled'`、`pendingCard = null`、`beforeCancel = 原 phase`、`lastAction` 不变；保留 `trim`、`skillLoaded`、`topic`、`workflowSeq`；不自动开始新对齐。取消只能由用户界面触发，AI 工具无动作入口。
  - `trim <design|coding|review>=<on|off>`（可空格分隔多个赋值，大小写不敏感）：仅 `active !== true` 更新 `trim`；字段未变化时返回原引用（`Object.is`）；`active === true` 时忽略并返回原引用（运行中不可修改裁剪配置）。
  - 非法参数/目标非本命令时折叠忽略（返回原引用/无变化）；宿主命令 `gateCommandResult` 对非法参数返回 `{ kind: 'error', text: '用法：/workflow-gate on | off | cancel | trim <design|coding|review>=<on|off>' }`，`cancel` 无进行中工作流与 `trim` 运行中同样返回 error 文案；合法返回 `{ kind: 'success' }`（无 `text`）。
- 技能加载事件（`user/message` 的 `source = { kind: 'skill-invocation', name: 'engineering-workflow' }`，或 `tool/call` / `tool/ptc-dispatch-start` 的 `name === 'skill'` 且 `arguments.name === 'engineering-workflow'`）只把 `skillLoaded` 置 `true`，不激活门禁。
- 阶段上下文事件（`user/message` 的 `source = { kind: 'engineering-workflow-phase', phase, workflowSeq }`）：只有 `phase === state.phase` 且 `workflowSeq === state.workflowSeq` 时才把 `contextKey` 置为 ``${workflowSeq}:${phase}``；不匹配或已相同则返回原引用。成功的 `compaction/end`（无 `error`）在非空白/非 inactive 会话里把 `contextKey` 清为 `''`，下一步重新注入当前阶段上下文。`finish` 自动递增 `workflowSeq` 后下一步注入新一轮 `alignment` 上下文。
- 原生提问事件：`tool/call`（原生调用，`arguments` 为 JSON 字符串）或 `tool/ptc-dispatch-start`（PTC 子调用，`arguments` 为对象）的 `name === 'ask_user_question'` 且 `validateNativeAskStructure(pendingCard.kind, args)` 通过、`pendingCard.nativeCallId` 尚未设置时，记录 `nativeCallId`；随后匹配 `nativeCallId` 的 `tool/result`（`callId` 匹配）或 `tool/ptc-dispatch`（`subCallId` 匹配）解析首个 text 块 JSON：`isError` 或既非 `pending: true` 也无 `answers` 则清 `pendingCard`；`pending: true` 保留卡片与 `nativeCallId` 等待延迟回答；`answers` 批用 `nativeAnswersToAnswers` 转换后走与问题卡相同的 `applyAnswers` 推进/退回/取消/清卡。timed 延迟回答以 `user/message`（`source = { kind: 'user-question-reply', callId, outcome: 'answered' }`，正文 JSON `{ kind: 'answer_to_pending_question', tool: 'ask_user_question', callId, answers }`）到达，callId 匹配时同样走 `applyAnswers`。
- 事件参数：`tool/call.arguments` 是模型产出的原始 JSON 字符串（需 `JSON.parse`，失败则忽略）；`tool/ptc-dispatch-start.arguments` 已是对象；`workflow_gate` 的 callId 分别取 `tool/call.callId` 与 `tool/ptc-dispatch-start.subCallId`（后者等于 PTC 子调用的 `exec.callId`）。
- 卡片台账事件只处理 `plugin:dsh-deep-ptc-mode/cards` 且 `data.v === 2`：
  - `op: 'show'`：`id === pendingCard.id`、`body.kind === 'question'`、`validateCardStructure(pendingCard.kind, body)` 通过，且 `rev` 大于已知 `shownRev`（或首次）时记录 `pendingCard.shownRev = rev`；
  - `op: 'phase'` 且 `phase === 'answered'`：要求 `id === pendingCard.id`、`rev === pendingCard.shownRev`、`result.answers` 为对象。处理完一律清除 `pendingCard`：`alignment` 至少一个非空回答 → `requirements_draft`（空回答只清 `pendingCard`，阶段不变）；`requirements_confirm` 的 `answers.decision === 'pass'` → 按启用阶段下一阶段（设计→`design_draft`；否则编码→`coding`；否则审核→`reviewing`；否则 `acceptance`），否则退回/停留 `requirements_draft`；`design_confirm` 的 `answers.decision === 'pass'` → 编码启用→`coding`，否则审核启用→`reviewing`，否则 `acceptance`，否则停留 `design_draft`；取消流程不经卡片（由用户命令完成）；
  - `op: 'phase'` 且 `phase === 'unanswered'`，或 `op: 'dismiss'`（同 id 且 `rev === shownRev`）：清除 `pendingCard`，阶段不变（模型需重新申请新卡）。
- 卡片校验：确认卡 `decision` 单选，`pass` 推荐在前、`revise` 在后（原生 label 标记校验相同）；不含 cancel 分支。
- 卡片 ID：`ewf-<workflowSeq>-<kind>-<cardSeq>`，总长不超过 64（Deep PTC `MAX_ID`）；`finish` 自动重置后新一轮卡片使用新 `workflowSeq`。
- 工具动作（`workflow_gate`）：`status`、`begin`、`request_alignment`（仅 `alignment`、topic 有效且无 pendingCard）、`request_requirements_confirm`（仅 `requirements_draft`）、`request_design_confirm`（仅 `design_draft`）、`advance`（`coding` 且无 pendingCard → `trim.review ? 'reviewing' : 'acceptance'`；`reviewing` → `acceptance`）、`rework`（`reviewing`/`acceptance` 且无 pendingCard：`reviewing` → `trim.coding ? 'coding' : 'reviewing'`；`acceptance` → `trim.coding ? 'coding' : (trim.review ? 'reviewing' : 'acceptance')`）、`finish`（仅 `acceptance` 且无 pendingCard）。`requirements_confirmed` 保留为合法阶段常量与守卫/描述分支，正常确认通过流程按启用阶段直接推进、不额外停留。
- `finish`：以 `accept(activate(state))` 形式把状态重置为新一轮 `alignment`（`active = true`、`workflowSeq + 1`、`topic = ''`、`cardSeq = 0`、`pendingCard = null`、`beforeCancel = null`，保留 `trim`/`skillLoaded`/`contextKey`），并由 `accept` 写入本次 `lastAction = { callId, action: 'finish' }`；不得清空该字段，否则 `workflow_gate.execute` 的 `lastAction.callId/action` 校验失败。完成后可直接再次 `begin`，无需用户关闭/重开开关。
- `rework`：用于审核不通过或验收不通过；编码启用时退回 `coding`，编码已裁剪时不跳回已裁剪阶段（`reviewing` 留在 `reviewing`，`acceptance` 在审核启用时退回 `reviewing`，否则留在 `acceptance`），由主代理在实现/审核阶段修订重试；退回后 wire `stages` 自动将目标阶段及其后续标记为未完成、之前阶段保持已完成。
- `lastAction`：合法 `applyAction` 时写入 `{ callId, action }`（`status` 也写入，其他状态不变）。`workflow_gate.execute` 用 `state.lastAction.callId === exec.callId && lastAction.action === action` 确认本次调用已被折叠进投影（DSH 在准备/执行工具体之前追加 `tool/call` 与 `tool/ptc-dispatch-start`），不匹配就抛错；不会用执行结果直接改状态。
- wire 视图 `gateView(state)` 字段：`{ active, phase, phaseLabel, skillLoaded, topic, workflowSeq, trim, stages }`；`stages: [{ id: requirements|design|coding|review|acceptance, status: completed|current|pending }]` 仅包含启用阶段（固定顺序）；当前阶段映射为 `current`，之前启用阶段 `completed`，之后 `pending`；`inactive` 全部 `pending`；`cancelled` 用 `beforeCancel` 计算保留取消前颜色（`null` 时全部 `pending`）；`parseGateView` 同步校验。

### 开关命令与技能注入

- 宿主注册全局命令 `/workflow-gate`（`GATE_COMMAND_NAME`，`input.hint` 为 `on | off | cancel | trim <design|coding|review>=<on|off>`），handler 接收 `{ rawInput, agent, commandId }`：投影 `apply` 包装按 `commandId` 记录本次 `command/run` 是否真正改变状态（`commandEffects.get(commandId) = { type, applied: !Object.is(next, state) }`，Map 最多保留 100 条），handler 取出 `commandEffect` 并连同 `readState` 传给 `gateCommandResult(rawInput, readState, agent, commandEffect)`；`parseGateCommand` 在 `lib/state.js` 实现并由 `index.js` 重新导出供测试。切换/配置成功返回 `{ kind: 'success' }`（不带 `text`）；语法错误或状态不允许返回 error 文案：`cancel` 真实运行时用 `commandEffect.type === 'cancel' && commandEffect.applied === true` 判断（合法 cancel 折叠后 `state.active` 已为 false），仅直接调用（无 `commandEffect`）时回退到折叠后 `state.active === true` 状态检查；`trim` 仍按折叠后 `state.active === true` 判断运行中不可修改。命令生命周期 `command/run` / `command/done` 由 DSH 写入会话日志，投影折叠 `command/run.args`（含分隔空白，需 `trim().toLowerCase()` 后解析）。客户端为 `conversation.chat.commandview` 的 `workflow-gate` 键注册渲染：成功/运行中输出隐藏标记，由 `[data-chat-flow-kind="command"]:has(.ewfg-command-hidden)` 整行隐藏；`outcome.kind === 'error'` 时显示错误文案，不隐藏。
- `ctx.on('agent/pre-step', createSkillInjector({ readState, loadSkill, resolveAskTool: askToolFor, logger }))` 在一次 pre-step 中依次尝试两类注入：
  - 技能注入：仅当 `state.active === true`、`state.skillLoaded === false` 且阶段既不是 `inactive` 也不是 `cancelled`（受控或编码/审核/验收阶段均可能首次注入）时注入；若决策/声称消息里已有 `engineering-workflow` 技能消息或用户文本含 `/engineering-workflow` 手势（tool-skill 会自行注入）则跳过；技能不可用或读状态失败只 `logger.warn`。
  - 阶段上下文：当 `state.contextKey !== "<workflowSeq>:<phase>"` 且决策/声称消息里没有匹配当前阶段与工作流序号的阶段上下文消息时，追加一条 `phaseContextText(state, askTool)` 消息；不限于受控阶段（含 `cancelled`、完成后自动进入的新一轮 `alignment` 与开关关闭后的 `inactive`），compaction 重置 `contextKey` 后会补发。文本含阶段配置摘要（如“阶段配置：已启用 需求阶段、设计阶段、验收阶段；已裁剪 编码阶段、审核阶段。”，按固定阶段顺序由 `state.trim` 计算）。`resolveAskTool(agent)` 返回 `ask_user_question` 时，提示文案使用原生工具说明。
- 注入消息形状与 DSH 技能加载一致：`{ id: randomUUID(), role: 'user', content: [{ type: 'text', text: <skill_content>…</skill_content> }], source: { kind: 'skill-invocation', name: 'engineering-workflow', form: 'instructions' } }`；阶段上下文为 `{ id: randomUUID(), role: 'user', content: [{ type: 'text', text: '[engineering-workflow] 当前阶段 …' }], source: { kind: 'engineering-workflow-phase', phase, workflowSeq } }`；两者按顺序追加到 `decision.messages` 末尾。写入日志后分别使 `skillLoaded = true`、`contextKey` 更新，后续步骤/轮次不重复注入。

### 守卫（`ctx.tools.guard`）

- `GATED_PHASES = ['alignment', 'requirements_draft', 'requirements_confirmed', 'design_draft']`；其余阶段（`coding`、`reviewing`、`acceptance`、`cancelled`、`inactive`、激活前）全部放行。
- 受控阶段：`subagent`、`subagent_fork`、`team_task_create`、`team_task_update` 一律拒绝；`team_task_list`、`team_task_get` 与其他只读工具放行。
- `write`/`edit` 取 `arguments.file_path`；`apply_patch` 从 `input` 的 `*** Add File:` / `*** Update File:` / `*** Delete File:` / `*** Move to:` 行提取路径；相对 `session.header.cwd || process.cwd()` 用 `node:path` 规范化后判断是否位于 `.engineering-workflow/<topic>/` 内。
- 允许写入：`alignment` 全部拒绝；`requirements_draft` 仅该目录内非 `design-` 开头文件；`requirements_confirmed` 与 `design_draft` 仅该目录内任意文件；`topic` 为空或无效、缺少有效 `file_path`、`apply_patch` 未解析出路径或任一目标越界时拒绝。审核阶段独立性由技能流程约定与独立子智能体审查报告保证，门禁不按写入者身份限制主代理写入。
- `ask_user`：仅当 `arguments.id === pendingCard.id` 时用 `validatePendingAskUser` 校验参数（与 show 校验共用 `validateCardStructure`）；其他 id 不校验、不推进。pendingCard 存在时（对齐卡/需求确认卡/设计确认卡）校验参数。
- `ask_user_question`：pendingCard 存在时用 `validatePendingNativeAskUser` 校验 `questions`（对齐卡每题 `id` 唯一、`question` 非空；确认卡须有 `id === 'decision'` 单选，选项 label 分别带 `pass` / `revise` 标记，且推荐项在前——确认卡 `pass` 在前）；不合规则拒绝，提示按 `workflow_gate` 返回的 `askUser` 模板重试。原生模式 pendingCard 存在时会校验该阶段所有 `ask_user_question` 调用。
- 拒绝返回 `{ reason, info: { name: 'EngineeringWorkflowGateError', code: 'EWF_GATE_DENIED' } }`；`reason` 由 `describePhase(state, { askTool })` 拼出「当前阶段 + 被禁止动作 + 当前阶段允许 + 应完成的下一步」，并追加共享的 `GATE_GUIDANCE`（「请按应完成的下一步处理，不要尝试关闭工作流开关或绕过门禁。」，`workflow_gate` 非法动作拒绝文案同样附带）；`options.askToolFor(agent)` 由 `apply` 传入，原生环境下 `describePhase` 的下一步提示指向 `ask_user_question`。审核/验收阶段的 `next` 提示说明通过时调用 `advance`/`finish`、不通过时调用 `rework` 退回实现阶段。
- 投影读取抛错或缺少 agent/session 时放行（fail-open），避免门禁自身故障阻断会话。

### 客户端 UI（`client.js`）

- 客户端 bundle 用 `window.__ModuleLoader__.load` 注册，插件 `inject` 为 `['slots', 'locale']`；命令服务内部通过 `ctx.inject(['remote', 'remote:commands'], ...)` 注册槽位（属性访问仍写 `remote.commands.execute`）；「工程化」页面通过 `ctx.inject(['remote', 'remote:workspaceFiles', 'sidebarRight'], ...)` 获取 `remote.workspaceFiles.list/read` 与 `sidebarRight.openResource`，服务未就绪时不注册依赖它的插槽，不抛错阻断其他插件。
- 槽位：`conversation.chat.commandview`（`workflow-gate` 命令渲染与隐藏）；`conversation.input.dock`（id `engineering-workflow-gate`，order 90，locale：「工程化」设置按钮与锚定浮层）；`conversation.view`（id `engineering-workflow`，order 40，locale，label 用 locale thunk：会话内「工程化」页面，页面入口为会话内「工程化」页面 Tab，与「上下文」「编队」并列）。
- 输入区设置浮层：工作流使能开关（`role="switch"`、`aria-checked`，发送 `/workflow-gate on|off`）；设计/编码/审核裁剪开关（反映 `view.trim.*`，仅 `view.active !== true` 可操作，否则 `disabled` 并显示运行中不可修改提示，发送 `/workflow-gate trim design=off` 等）；取消工作流按钮（仅 `view.active === true` 可用，发送 `/workflow-gate cancel`）；错误文案区；命令执行中禁用控件；点击浮层外部或按 Esc 关闭（document 的 mousedown/keydown 监听在关闭/卸载时清理）；点击浮层内部不关闭；文案走 locale 服务（中文「工程化」、英文「Engineering」）。
- 「工程化」页面只使用投影 wire 字段 `active`、`phase`、`phaseLabel`、`skillLoaded`、`topic`、`workflowSeq`、`trim`、`stages`（`useProjection('engineeringWorkflowGate')`）与 `useSession`、`sessionId`、`t`、`locale`；不得在客户端自行折叠会话事件算阶段，流程图用 `view.stages`，阶段标签按 `phase` 本地化。
- 布局：桌面三栏（状态显示区约 200–240px、产物列表区约 240–280px、产物内容区 `1fr`），使用 `--dsw-alias-*` 主题 token；`.ewfg-view` 设 `container-type: inline-size; container-name: ewfg-view`，窄屏通过 `@media (max-width: 760px)` 与 `@container ewfg-view (max-width: 760px)` 两套等效规则生效：状态区保留在上方，产物列表与内容区按容器上的 `.ewfg-cols[data-has-file="true"|"false"]` 属性互斥显示（`true` 显示内容区并隐藏列表、`false` 显示列表并隐藏内容区，均提供「返回列表」）。
- 高度与滚动约束：DSH 会话视图 `.viewArea` 默认为 `flex: 1 0 auto; min-height: auto` 未约束高度，会导致 `.ewfg-content-body` 与内容同高而无法滚动；必须保留三组 CSS 规则——scroll 子容器 `[data-conversation-scroll] :has(> [data-slot="conversation.view"] .ewfg-view){flex:1 1 0%!important;min-height:0!important;height:auto!important;max-height:none!important;display:flex!important;flex-direction:column!important;overflow:hidden!important;}`（并保留 `[data-conversation-scroll]:has(.ewfg-view){overflow:hidden!important;}`）、viewArea 父级 `[data-conversation-scroll]>div:has(.ewfg-view){flex:1 1 0%!important;min-height:0!important;display:flex!important;flex-direction:column!important;overflow:hidden!important;}` 与 slot `[data-slot="conversation.view"]:has(.ewfg-view){flex:1 1 0%!important;min-height:0!important;height:100%!important;width:100%!important;max-width:none!important;padding:0!important;display:flex!important;flex-direction:column!important;overflow:hidden!important;}`，使 `.ewfg-view` 与内容区获得确定高度并在 `.ewfg-content-body` 内滚动。
- 状态显示区：状态栏（`active === true && phase !== 'cancelled'` → 已开启；`phase === 'cancelled'` → 已取消；否则未开启；当前阶段及子状态如需求阶段·需求对齐；当前 topic 空显示 `—`）；阶段流程图按 `view.stages` 从上到下渲染启用阶段，当前 `current` 蓝色边框、已完成 `completed` 绿色边框、未进行 `pending` 灰色边框；裁剪阶段不出现；`inactive` 全灰；`cancelled` 保留取消前颜色；点击阶段切换产物列表所选阶段（`aria-pressed`/高亮）；默认所选当前 `current` 阶段，无 current 或所选不再启用时回退到第一个启用阶段。
- 阶段产物列表：`useSession(s => s.cwd)` 取工作区根；用 `remote.workspaceFiles.list(sessionId, { path: joinHostPath(cwd, '.engineering-workflow') }, signal)` 列出 topic 目录再列每个 topic 直接子项；文件名按约定匹配（`requirements-<topic>.md` 需求；`design-<topic>-NN.md` 设计，NN 两位及以上数字；`coding-<topic>.md` 编码；`review-<topic>.md` 审核；`verification-<topic>.md` 验收），topic 做正则转义，其他文件忽略；每个匹配文件读取前 40 行（`remote.workspaceFiles.read(sessionId, { path }, { offset: 1, limit: 40 }, signal)`）解析头部元信息（去掉行首列表标记与 `*`/反引号后匹配 `状态：草稿|定稿` 与 `版本：V1/V2`，允许 `版本号`），读取/解析失败仍展示文件、徽标为空；目录不存在按空产物处理；所有远程调用捕获错误并使用 AbortController/取消标记避免过期请求覆盖新结果。
- 列表展示：只显示当前所选阶段对应产物并排除被裁剪阶段（`design` 禁用忽略设计文档、`coding` 禁用忽略编码清单、`review` 禁用忽略审核报告；需求/验收始终显示）；按 topic 分组，当前会话 `view.topic` 有产物时置顶，其余 topic 名称升序；组内按文件名/设计编号升序；每项显示文件名、状态徽标与版本徽标；空态（该阶段暂无产物）、加载中与读取失败提示；刷新时机为挂载/打开页面、切换所选阶段、投影状态变化（`active`、`phase`、`workflowSeq`、`trim.design/coding/review`、`topic`）与切换会话（`sessionId` 变化），不轮询。
- 产物内容区：点击文件用 `remote.workspaceFiles.read` 逐页读取（每页 5000 行直到 `eof`，上限 40 页或 20000 行，超出提示并保留已读内容；切换文件/卸载时取消旧请求）；区内轻量安全渲染 Markdown/纯文本（标题、段落、列表、引用、围栏代码块、水平线、GFM 表格、行内代码/粗体；表格支持 `| --- | :---: | ---: |` 分隔行对齐、单元格内行内代码/粗体、`\|` 转义与行内代码中的竖线不拆分，外层 `.ewfg-md-table-wrap` 横向滚动；不执行 HTML、不用 `dangerouslySetInnerHTML`，React 文本节点转义）；头部显示文件名、topic、所属阶段标签与状态/版本徽标；「用 DSH 预览打开」按钮构造 `dsh-resource://file/session/<encodeSegment(sessionId)>/<encodePath(normalizedAbsolutePath)>`（`\` 归一为 `/`、去掉开头 `./`、逐段 `encodeURIComponent` 且保留 `:`）并调用 `sidebarRight.openResource(address, {})`，调用抛错显示错误提示，`sidebarRight` 缺失时隐藏按钮或不注册依赖；未选择文件显示空态提示。
- 产物识别/元信息解析等纯逻辑可在测试中暴露；客户端只 `require('react')`，不 require 任何 DSH 客户端包。

## 编码约定

- 中文注释、中文拒绝文案；标识符英文；2 空格缩进、单引号、分号。
- 无构建步骤，ESM only（`type: module`）。
- 改动状态字段或折叠语义时同步递增 `stateVersion` 并更新测试。

## 已知坑

- 相对路径按 `session.header.cwd || process.cwd()` 解析（设计文档规定）。若会话通过 worktree / forge 切换了实时 working directory（`ctx.workingDirectory` 投影），`header.cwd` 会与实时 cwd 不一致，相对路径解析可能有偏差；需要精确时可在 `evaluateGuard` 中优先读 `exec.agent.ctx.workingDirectory.get(session)`。
- Deep PTC 卡片台账格式（`v: 2`、`show`/`phase`/`dismiss`、`result.answers`、`rev === shownRev`）是外部契约；Deep PTC 升级改变格式后要同步 `foldCardEvent` 与 `tests/state.test.js` 里的样例。
- 守卫只看工具名与参数，不解析 `run_code` 程序或 `bash` 命令（tools-only 范围）；裁剪配置只能由用户经界面命令修改，`workflow_gate` 不提供 trim/cancel 动作，`ACTIONS` 中不得加入这些动作。
- `Object.is` 引用相等是投影性能前提：不关心的事件必须原样返回 `state`；`trim` 未变化与运行中被忽略时同样返回原引用，不要在 fold 中做无意义拷贝。
- `finishAction` 必须写成 `accept(activate(state))` 保留 `lastAction`，否则 `workflow_gate.execute` 校验会失败；`finish` 自动重置后 `phase=alignment`、`workflowSeq` 已递增，直接可再次 `begin`，不要手工清 `lastAction`。
- DSH 执行命令时先追加 `command/run` 并同步折叠投影，再调用命令处理器：因此合法 `/workflow-gate cancel` 折叠后 `state.active` 已为 `false`。`index.js` 的投影 `apply` 包装按 `commandId` 记录本次命令是否真正改变状态（`commandEffects` 的 `applied`）并传给 `gateCommandResult`，真实运行时 `cancel` 必须以此判断成功/失败，直接调用才回退到状态检查；不要退回到仅凭 post-fold `state.active` 判断 cancel 合法性。`commandEffects` 需按 `commandId` 取出后删除并限制大小，避免跨会话/长会话累积。
- 客户端 bundle 与宿主靠 `remote.commands.execute(sessionId, '/workflow-gate on', [])` 通信；`dsh.client` 需要在 `package.json` 声明，且 `client.js` 的插件 `inject` 为 `['slots', 'locale']`、内部 `ctx.inject(['remote', 'remote:commands'], ...)` 注册命令相关槽位。改 `client.js` 或 `package.json` 后需要 profile 重新组合或刷新页面才能在 Web 中看到。
- DSH 0.4.0 起 Cordis 关联服务键名使用 `:`（升级指南 v0.4.0-alpha.1 `cordis-associate-colon`）：`client.js` 注入键为 `remote:commands`、`remote:workspaceFiles`，不要退回旧 `.` 键名；`engines.dsh` 声明为 `>=0.4.0-rc.1 <0.5.0`。`package.json` 的 `dsh.client.inject` 需包含 `@deepseek-ai/dsh-api-remotes`、`@deepseek-ai/dsh-client-ui-sidebar-right`（以及 `@deepseek-ai/dsh-client-ui-conversation`、`@deepseek-ai/dsh-client-locale`），否则页面依赖的远程文件/侧边栏服务缺失。
- 工程化页面高度依赖上述三组祖先/容器 CSS 约束；CSS 不允许嵌套 `:has()`，例如 `[data-conversation-scroll] :has(> [data-slot="conversation.view"]:has(.ewfg-view))` 会被浏览器丢弃，必须写成单 `:has()` 形式 `[data-conversation-scroll] :has(> [data-slot="conversation.view"] .ewfg-view)`；不要删除 scroll 子容器、viewArea 父级（`overflow:hidden!important`）与 slot 约束，否则内容区高度膨胀无法滚动。
- 输入区开关行 `.ewfg-row` 设 `width:100%` 与 `margin:0`，左内边距用宿主公开变量 `--dsh-composer-card-max-width` / `--dsh-composer-side-clearance` 计算 `clearance + max(0, (100% - 2*clearance - cardMax) / 2) + 4px` 对齐输入卡片左边缘；`margin` 必须为 `0` 而不是 `0 auto`（主题会给该槽位直接子元素固定宽度，auto 外边距会把开关居中）。设置浮层锚定按钮上方，需在真实页面确认不被输入区容器裁剪。
- 右侧 DSH 预览栏打开会挤窄「工程化」页面容器，仅靠视口 `@media` 不会触发窄屏布局而导致内容列被压成细条：`.ewfg-view` 必须保留 `container-type: inline-size; container-name: ewfg-view`、`@container ewfg-view (max-width: 760px)` 规则及 `.ewfg-cols[data-has-file]`（`true`/`false` 属性需随选中文件与内容区状态同步渲染），不要删除或只在 `@media` 下维护。
- 「工程化」页面产物读取依赖 DSH 提供的 `remote.workspaceFiles`：`list`/`read` 路径为工作区绝对路径，目录不存在按空产物处理；头部元信息只读前 40 行，状态/版本解析失败仅徽标为空；文件内容每页 5000 行、上限 40 页或 20000 行，超限提示并保留已读内容；只识别约定命名的 Markdown 文件，图片、源码等非约定文件不展示；客户端不得自行推断文件归属或依赖 AI 写入清单。
- 投影 `stateVersion` 从 3 升为 4 后旧缓存/旧状态会被丢弃；0.2.x 旧会话需重新打开工作流开关；若再改 state 字段或折叠语义，同步递增 `stateVersion` 并更新 `parseState`、`parseGateView` 与测试。
- 界面开关/裁剪/取消命令成功或运行中的命令行在聊天流中隐藏，仅错误显示文案；不要移除 `commandview` 的隐藏标记或 CSS `:has()` 规则。
- Web profile 中本地技能提供者挂在预设（agent）作用域，`ctx.skills.get('engineering-workflow', ...)` 必须带 `scope: agent`（由 pre-step 的 `agent` 提供），否则宿主层只看到空目录而返回 `undefined`，导致强制加载静默跳过。
- 原生降级用公开的 `ctx.tools.get(name, agent)` 检测（会受 `restrict` 影响），`ask_user` 优先、`ask_user_question` 次之，异常或缺失回退 `ask_user`。当前 Web profile 的 Deep PTC 预设把原生 `ask_user_question` 包装为 timed 模式（默认超时 120s），超时返回 `{ pending: true, callId, message }`，用户延迟回答以 `user-question-reply` 消息到达；投影按此契约保留卡片并用延迟回答推进阶段。
- `askTool` 只影响模板与提示文案；投影里原生答案推进依赖 `ask_user_question` 的 `tool/call` / `tool/result`（或 PTC `tool/ptc-dispatch-start` / `tool/ptc-dispatch`）与 JSON `{ answers: [{ id, selected, custom? }] }` / `{ pending: true }` 契约，以及 `user/message` 的 `user-question-reply` 延迟回答消息；DSH 升级改变结果形状后需同步 `nativeAskResultEvent` / `nativeReplyEvent` / `parseNativeAskResult` / `nativeAnswersToAnswers` 与测试。
- 技能文档有两份副本（插件内 `skill/SKILL.md` 与用户技能目录 `/root/.dsh/skills/engineering-workflow/SKILL.md`），修改任何一份都必须同步另一份并用 `cmp -s` 验证；插件启动时的技能自动安装只补齐缺失文件，不覆盖已有内容。

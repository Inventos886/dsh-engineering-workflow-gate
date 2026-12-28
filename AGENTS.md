# AGENTS.md — dsh-engineering-workflow-gate 维护说明

本文件面向 AI / 维护者；面向用户的安装与使用说明见 [README.md](README.md)。

## 目录结构

| 文件 | 职责 |
| --- | --- |
| `index.js` | Cordis 插件入口：`name`/`inject: [tools, sessionProjections, commands, skills]`/`apply`；`workflow_gate` 工具定义、按 `askTool` 生成 `ask_user` / `ask_user_question` 参数模板与结果组装；`/workflow-gate on|off` 命令与 `agent/pre-step` 上下文注入接线 |
| `lib/state.js` | 纯状态机：`blankState`、`parseState`、`foldState`、`applyAction`、`describePhase`、`validateCardStructure` / `validateNativeAskStructure`、`nativeAnswersToAnswers`、`gateView`/`parseGateView` 与常量 |
| `lib/guard.js` | 纯守卫：`evaluateGuard(exec, readState, options)`、`extractPatchPaths(input)`、`validatePendingAskUser(exec, card)`、`validatePendingNativeAskUser(exec, card)` |
| `lib/ask-tool.js` | 提问工具检测：`resolveAskTool(tools, agent)` / `makeAskToolFor(tools)` 按公开的 `ctx.tools.get(name, agent)` 选择 Deep PTC `ask_user` 或原生 `ask_user_question`（受工具限制影响） |
| `lib/phase-context.js` | 阶段上下文消息：`phaseContextKey`、`phaseContextText`、`createPhaseContextMessage`、`hasPhaseContextMessage` |
| `lib/paths.js` | cwd 解析、topic 校验、路径规范化与工作流文档目录归属判断 |
| `lib/skill-install.js` | 随插件内附技能：`ensureWorkflowSkill` 检测用户技能根目录，缺失时把 `skill/SKILL.md` 写入 `$DSH_HOME/skills/engineering-workflow/SKILL.md`，已存在不覆盖 |
| `lib/skill-inject.js` | 强制加载与阶段上下文：`renderWorkflowSkillContent` 按 DSH 规范渲染、`createWorkflowSkillMessage`、`createSkillInjector({ readState, loadSkill, resolveAskTool, logger })`（pre-step 注入器；技能已加载/手势/非受控阶段不重复加载，阶段或工作流变化时注入一次阶段上下文） |
| `client.js` | 浏览器半（`window.__ModuleLoader__`）：在 `conversation.input.dock`（输入卡片上方左侧一行，新会话与已有会话共用）渲染开关（中文「工程化」、英文「Engineering」），按投影 wire 视图显示，点击经 `remote.commands.execute` 调用 `/workflow-gate on|off`；在 `conversation.chat.commandview` 注册 `workflow-gate` 渲染，成功/运行中的开关命令行隐藏，失败命令保留错误文案 |
| `skill/SKILL.md` | 插件附带的 `engineering-workflow` 技能原文档（与 `/root/.dsh/skills/engineering-workflow/SKILL.md` 同步维护） |
| `LICENSE` | MIT 许可 |
| `cordis.patch.yml` | bundle patch：`- insert: - id: engineering-workflow-gate / name: dsh-engineering-workflow-gate` |
| `package.json` | `type: module`、`main: index.js`、`exports`（`.`/`./client`/`./cordis.patch.yml`/`./package.json`）、`dsh.bundle.patch`、`dsh.client`（web、client.js）、`scripts.test` |
| `tests/state.test.js` | 状态机：开关命令激活/关闭、技能加载只记 `skillLoaded`、阶段上下文 `contextKey` 折叠与去重、compaction 重置、原生 `ask_user_question` 绑定/答案批/timed pending/延迟回答推进、选项顺序校验、动作、show/answered/unanswered/dismiss、revise 退回、旧卡回答不推进、finish 保持开启、完整流程、wire 视图 |
| `tests/guard.test.js` | 守卫：各阶段写入范围、apply_patch 路径、子代理/团队工具、嵌套调用、ask_user 与 ask_user_question 参数校验、拒绝文案与指引、guidance 后缀 |
| `tests/plugin.test.js` | 插件接线：假 ctx/假 session 验证 `apply` 注册、提问工具检测、`/workflow-gate` 命令、pre-step 技能与阶段上下文注入、`workflow_gate` 执行与原生降级模板、守卫分派、投影按会话隔离 |
| `tests/ask-tool.test.js` | 提问工具检测：两种工具优先 `ask_user`、仅原生时降级、缺失/异常回退与包装函数 |
| `tests/skill-inject.test.js` | 注入器：规范渲染、首次注入、已加载/手势/拒绝/非受控阶段跳过、阶段上下文注入与去重、原生环境提示、失败只告警 |
| `tests/client.test.js` | 客户端 bundle：fake react/ctx 校验 `window.__ModuleLoader__` 注册、输入卡片上方单槽位注册开关、中英文标签、开关渲染、命令调用与错误显示 |
| `tests/skill-install.test.js` | 技能自动安装：缺失时写入内附技能、已存在不覆盖、`~/.agents` 根检测、`apply` 触发安装 |

## 约束（不要违反）

- 零第三方依赖：只用 `node:` 内置模块（生产代码仅 `node:path`、`node:fs`、`node:os`、`node:url`、`node:crypto`；测试用 `node:test`、`node:assert/strict`、`node:fs`、`node:vm`、`node:url`）。
- 不导入任何 DSH 内部包（`@deepseek-ai/*`、`dsh-*`）：本地 link 插件在 profile 里解析不到官方模块。
- 工具定义必须是普通对象（不能 import `defineTool`），含 `name`、`resident: true`、`description`、`parameters`、`output: { schema, render }`、`execute`。
- 不修改 profile（`package.json` / `cordis.patch.yml`）；安装由主代理经 `plugin_manager` 执行，不手工编辑 profile。
- 投影状态必须是纯 JSON，`foldState`/`applyAction` 同步且纯：不关心的事件必须 `return state`（同一引用，`Object.is`）。
- 守卫同步、只读内存状态，不做文件系统 I/O。
- 技能自动安装只在 `apply(ctx)` 启动时执行一次：检测 `$DSH_HOME/skills` 与 `$DSH_AGENTS_HOME/skills` 下的目录包 `engineering-workflow/SKILL.md` 或扁平 `engineering-workflow.md`；任一存在即返回 `exists`，不覆盖；都不存在才复制内附 `skill/SKILL.md` 到 `$DSH_HOME/skills/engineering-workflow/SKILL.md`；失败只 `logger.warn` 不阻断插件。
- 更新技能内容时同时更新 `/root/.dsh/skills/engineering-workflow/SKILL.md` 与插件内 `skill/SKILL.md`，保持两份一致；发版前用 `cmp` 校验。

## 命令

在 `/home/dsh/engineering-workflow-gate` 下：

- 测试：`node --test tests/*.test.js`（等价 `npm test`）。
- 语法检查：`node --check index.js client.js lib/state.js lib/guard.js lib/ask-tool.js lib/phase-context.js lib/paths.js lib/skill-install.js lib/skill-inject.js`。
- 安装（主代理执行）：`plugin_manager({ action: 'install_bundle', target: '/home/dsh/engineering-workflow-gate' })`。

## 关键不变量

### 投影（key `engineeringWorkflowGate`，stateVersion `3`）

- 状态结构：`{ v: 3, active, phase, topic, workflowSeq, cardSeq, pendingCard, lastAction, skillLoaded, contextKey }`；`pendingCard` 可带 `nativeCallId`（原生 `ask_user_question` 的调用 ID）。`contextKey = "<workflowSeq>:<phase>"` 记录最近一次注入阶段上下文时的阶段与工作流序号，初始为 `'0:inactive'`；`parseState` 只做结构校验，注册时以 `stateSchema: { parse: parseState }` 接入，同时提供 `wire: { viewSchema: { parse: parseGateView }, view: gateView, summary: false }` 供客户端 `useProjection('engineeringWorkflowGate')` 读取（不引入 zod）。
- 激活条件（开关）：`command/run` 的 `data.name === 'workflow-gate'` 且 `data.args`（去空白、转小写）为 `on`。仅在 `active === false` 时激活：`workflowSeq + 1`、`cardSeq = 0`、`topic = ''`、`pendingCard = null`、`lastAction = null`、`phase = 'alignment'`；已处于激活状态时重复打开不重置。
- 关闭条件：同命令 `args === 'off'` → `active = false`、`phase = 'inactive'`、`pendingCard = null`；保留 `skillLoaded`、`workflowSeq` 等字段，不解绑已加载技能内容（会话日志是 append-only，不裁剪历史）。`/workflow-gate` 其它参数被忽略。
- 技能加载事件（`user/message` 的 `source = { kind: 'skill-invocation', name: 'engineering-workflow' }`，或 `tool/call` / `tool/ptc-dispatch-start` 的 `name === 'skill'` 且 `arguments.name === 'engineering-workflow'`）只把 `skillLoaded` 置 `true`，不再激活门禁。
- 阶段上下文事件（`user/message` 的 `source = { kind: 'engineering-workflow-phase', phase, workflowSeq }`）：只有 `phase === state.phase` 且 `workflowSeq === state.workflowSeq` 时才把 `contextKey` 置为 ``${workflowSeq}:${phase}``；不匹配或已相同则返回原引用。成功的 `compaction/end`（无 `error`）在非空白/非 inactive 会话里把 `contextKey` 清为 `''`，下一步重新注入当前阶段上下文。
- 原生提问事件：`tool/call`（原生调用，`arguments` 为 JSON 字符串）或 `tool/ptc-dispatch-start`（PTC 子调用，`arguments` 为对象）的 `name === 'ask_user_question'` 且 `validateNativeAskStructure(pendingCard.kind, args)` 通过、`pendingCard.nativeCallId` 尚未设置时，记录 `nativeCallId`；随后匹配 `nativeCallId` 的 `tool/result`（`callId` 匹配）或 `tool/ptc-dispatch`（`subCallId` 匹配）解析首个 text 块 JSON：`isError` 或既非 `pending: true` 也无 `answers` 则清 `pendingCard`；`pending: true` 保留卡片与 `nativeCallId` 等待延迟回答；`answers` 批用 `nativeAnswersToAnswers` 转换后走与问题卡相同的 `applyAnswers` 推进/退回/取消/清卡。timed 延迟回答以 `user/message`（`source = { kind: 'user-question-reply', callId, outcome: 'answered' }`，正文 JSON `{ kind: 'answer_to_pending_question', tool: 'ask_user_question', callId, answers }`）到达，callId 匹配时同样走 `applyAnswers`。
- 事件参数：`tool/call.arguments` 是模型产出的原始 JSON 字符串（需 `JSON.parse`，失败则忽略）；`tool/ptc-dispatch-start.arguments` 已是对象；`workflow_gate` 的 callId 分别取 `tool/call.callId` 与 `tool/ptc-dispatch-start.subCallId`（后者等于 PTC 子调用的 `exec.callId`）。
- 卡片台账事件只处理 `plugin:dsh-deep-ptc-mode/cards` 且 `data.v === 2`：
  - `op: 'show'`：`id === pendingCard.id`、`body.kind === 'question'`、`validateCardStructure(pendingCard.kind, body)` 通过，且 `rev` 大于已知 `shownRev`（或首次）时记录 `pendingCard.shownRev = rev`；
  - `op: 'phase'` 且 `phase === 'answered'`：要求 `id === pendingCard.id`、`rev === pendingCard.shownRev`、`result.answers` 为对象。`alignment` 至少一个非空回答 → `requirements_draft`（空回答只清 pendingCard）；`requirements_confirm` / `design_confirm` 的 `answers.decision === 'pass'` 前进，否则退回 `requirements_draft` / `requirements_confirmed`；`cancel` 的 `pass` → `active = false, phase = 'cancelled'`（取消卡由用户确认，属用户动作）；处理完一律清除 `pendingCard`；
  - `op: 'phase'` 且 `phase === 'unanswered'`，或 `op: 'dismiss'`（同 id 且 `rev === shownRev`）：清除 `pendingCard`，阶段不变（模型需重新申请新卡）。
- 卡片 ID：`ewf-<workflowSeq>-<kind>-<cardSeq>`，总长不超过 64（Deep PTC `MAX_ID`）。
- `lastAction`：`applyAction` 合法时写入 `{ callId, action }`（`status` 也写入，但其它状态不变）。`workflow_gate.execute` 用 `state.lastAction.callId === exec.callId && lastAction.action === action` 确认本次调用已被折叠进投影（DSH 在准备/执行工具体之前追加 `tool/call` 与 `tool/ptc-dispatch-start`），不匹配就抛错；不会用执行结果直接改状态。
- `finish`：只在 `design_confirmed` 合法，把 `phase` 置为 `completed`、清空 `pendingCard`，**不**把 `active` 置为 `false`（开关保持开启，由用户手动关闭或执行 `/workflow-gate off`）；`completed` 不在 `GATED_PHASES`，全部工具放行。`design_confirmed` 存在待确认取消卡时，`describePhase` 的 `next` 与 tool/guard 文案使用待确认卡提示。

### 开关命令与技能注入

- 宿主注册全局命令 `/workflow-gate`（`GATE_COMMAND_NAME`，`input.hint: 'on | off'`），handler 与客户端对 `on/off` 的解析一致（`parseGateCommand`）；切换成功返回 `{ kind: 'success' }`（不带 `text`，避免 UI 展示命令结果文案），非法参数返回 error 文案。命令生命周期 `command/run` / `command/done` 由 DSH 写入会话日志，投影折叠 `command/run.args`（含分隔空白，需 `trim().toLowerCase()`）。客户端为 `conversation.chat.commandview` 的 `workflow-gate` 键注册渲染：成功/运行中输出隐藏标记，由 `[data-chat-flow-kind="command"]:has(.ewfg-command-hidden)` 整行隐藏；`outcome.kind === 'error'` 时显示错误文案，不隐藏。
- `ctx.on('agent/pre-step', createSkillInjector({ readState, loadSkill, resolveAskTool: askToolFor, logger }))` 在一次 pre-step 中依次尝试两类注入：
  - 技能注入：仅当 `state.active === true`、`state.skillLoaded === false` 且阶段属于 `GATED_PHASES` 时注入；若决策/声称消息里已有 `engineering-workflow` 技能消息或用户文本含 `/engineering-workflow` 手势（tool-skill 会自行注入）则跳过；技能不可用或读状态失败只 `logger.warn`。
  - 阶段上下文：当 `state.contextKey !== "<workflowSeq>:<phase>"` 且决策/声称消息里没有匹配当前阶段与工作流序号的阶段上下文消息时，追加一条 `phaseContextText(state, askTool)` 消息；不限于受控阶段（含 `completed`、`cancelled` 与开关关闭后的 `inactive`），compaction 重置 `contextKey` 后会补发。`resolveAskTool(agent)` 返回 `ask_user_question` 时，提示文案使用原生工具说明。
- 注入消息形状与 DSH 技能加载一致：`{ id: randomUUID(), role: 'user', content: [{ type: 'text', text: <skill_content>…</skill_content> }], source: { kind: 'skill-invocation', name: 'engineering-workflow', form: 'instructions' } }`；阶段上下文为 `{ id: randomUUID(), role: 'user', content: [{ type: 'text', text: '[engineering-workflow] 当前阶段 …' }], source: { kind: 'engineering-workflow-phase', phase, workflowSeq } }`；两者按顺序追加到 `decision.messages` 末尾。写入日志后分别使 `skillLoaded = true`、`contextKey` 更新，后续步骤/轮次不重复注入。

### 守卫（`ctx.tools.guard`）

- 激活前、`inactive`（开关关闭）、`design_confirmed`、`completed`（即使 `active=true`）、`cancelled`：放行。受控阶段：`alignment`、`requirements_draft`、`requirements_confirmed`。
- 受控阶段：`subagent`、`subagent_fork`、`team_task_create`、`team_task_update` 一律拒绝；`team_task_list`、`team_task_get` 与其他只读工具放行。
- `write`/`edit` 取 `arguments.file_path`；`apply_patch` 从 `input` 的 `*** Add File:` / `*** Update File:` / `*** Delete File:` / `*** Move to:` 行提取路径；相对 `session.header.cwd || process.cwd()` 用 `node:path` 规范化后判断是否位于 `.engineering-workflow/<topic>/` 内。
- 允许写入：`alignment` 全部拒绝；`requirements_draft` 仅该目录内非 `design-` 开头文件；`requirements_confirmed` 仅该目录内任意文件；topic 为空或无效、缺少有效 `file_path`、`apply_patch` 未解析出路径或任一目标越界时拒绝。
- `ask_user`：仅当 `arguments.id === pendingCard.id` 时用 `validatePendingAskUser` 校验参数（与 show 校验共用 `validateCardStructure`）；其他 id 不校验、不推进。pendingCard 存在时即使阶段是 `design_confirmed`（取消卡）也校验参数。
- `ask_user_question`：pendingCard 存在时用 `validatePendingNativeAskUser` 校验 `questions`（对齐卡每题 `id` 唯一、`question` 非空；确认/取消卡须有 `id === 'decision'` 单选，选项 label 分别带 `pass` / `revise` 标记，且推荐项在前——确认卡 `pass` 在前、取消卡 `revise` 在前）；不合规则拒绝，提示按 `workflow_gate` 返回的 `askUser` 模板重试。原生模式 pendingCard 存在时会校验该阶段所有 `ask_user_question` 调用。
- 拒绝返回 `{ reason, info: { name: 'EngineeringWorkflowGateError', code: 'EWF_GATE_DENIED' } }`；`reason` 由 `describePhase(state, { askTool })` 拼出「当前阶段 + 被禁止动作 + 当前阶段允许 + 应完成的下一步」，并追加共享的 `GATE_GUIDANCE`（「请按应完成的下一步处理，不要尝试关闭工作流开关或绕过门禁。」，`workflow_gate` 非法动作拒绝文案同样附带）；`options.askToolFor(agent)` 由 `apply` 传入，原生环境下 `describePhase` 的下一步提示指向 `ask_user_question`。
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
- `apply` 里 `ctx.sessionProjections.register` 需要 `await`，返回句柄的 `stateOf(session)` 是同步读取；投影、工具、守卫、命令、pre-step 五个注册都挂在 `ctx.effect` 上，测试用假 ctx 验证 disposer。
- 客户端 bundle 与宿主靠 `remote.commands.execute(sessionId, '/workflow-gate on', [])` 通信；`dsh.client` 需要在 `package.json` 声明，且 `client.js` 的插件 `inject` 为 `['slots', 'locale']`、内部 `ctx.inject(['remote', 'remote:commands'], ...)` 注册槽位（属性访问仍写 `remote.commands.execute`）。改 `client.js` 后需要 profile 重新组合或刷新页面才能在 Web 中看到。
- DSH 0.4.0 起 Cordis 关联服务键名使用 `:`（升级指南 v0.4.0-alpha.1 `cordis-associate-colon`）：`client.js` 注入键为 `remote:commands`，不要退回旧 `.` 键名；`engines.dsh` 声明为 `>=0.4.0-rc.1 <0.5.0`（覆盖整个 0.4.0 版本线），旧 `.` 兼容层将在后续破坏性版本移除。
- `conversation.input.dock` 在新会话（`variant=hero`）与已有会话（`variant=composer`）都渲染在输入区域上方整行（新会话在工作室布局下可排在工作区选择行上方），只需注册这一个槽位；不要再注册 `conversation.hero.options` 或 `conversation.composer.dock`（会重复出现且挤在右侧）。开关行 `.ewfg-row` 设 `width:100%` 与 `margin:0`，左内边距用宿主公开变量 `--dsh-composer-card-max-width` / `--dsh-composer-side-clearance` 计算 `clearance + max(0, (100% - 2*clearance - cardMax) / 2) + 4px` 来对齐输入卡片左边缘（历史会话中卡片在更宽容器内居中，固定宽度会左偏）；`margin` 必须为 `0` 而不是 `0 auto`（当前 Claude 风格主题会给该槽位直接子元素设置固定宽度，auto 外边距会把开关居中），不要用绝对定位。
- Web profile 中本地技能提供者挂在预设（agent）作用域，`ctx.skills.get('engineering-workflow', ...)` 必须带 `scope: agent`（由 pre-step 的 `agent` 提供），否则宿主层只看到空目录而返回 `undefined`，导致强制加载静默跳过。
- 投影 `stateVersion` 从 2 升 3 后旧缓存/旧状态会被丢弃；若再改 state 字段或折叠语义，同步递增 `stateVersion` 并更新 `parseState` 与测试。
- 原生降级用公开的 `ctx.tools.get(name, agent)` 检测（会受 `restrict` 影响），`ask_user` 优先、`ask_user_question` 次之，异常或缺失回退 `ask_user`。当前 Web profile 的 Deep PTC 预设把原生 `ask_user_question` 包装为 timed 模式（默认超时 120s），超时返回 `{ pending: true, callId, message }`，用户延迟回答以 `user-question-reply` 消息到达；投影按此契约保留卡片并用延迟回答推进阶段。
- `askTool` 只影响模板与提示文案；投影里原生答案推进依赖 `ask_user_question` 的 `tool/call` / `tool/result`（或 PTC `tool/ptc-dispatch-start` / `tool/ptc-dispatch`）与 JSON `{ answers: [{ id, selected, custom? }] }` / `{ pending: true }` 契约，以及 `user/message` 的 `user-question-reply` 延迟回答消息；DSH 升级改变结果形状后需同步 `nativeAskResultEvent` / `nativeReplyEvent` / `parseNativeAskResult` / `nativeAnswersToAnswers` 与测试。

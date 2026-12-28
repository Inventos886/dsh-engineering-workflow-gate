# dsh-engineering-workflow-gate

DeepSeek Harness（DSH）本地插件：为 `engineering-workflow` 技能加上工具级强制确认门禁；门禁由会话输入卡片上方左侧的「工程化」开关触发。

打开会话界面上的开关后，门禁激活、强制加载 `engineering-workflow` 技能（已加载过则不重复加载）并跟踪会话阶段；关闭开关只放开门禁，不剪裁已经加载的技能内容。需求对齐、需求规格确认、设计/实现方案确认三个节点必须通过提问卡得到用户真实回答才会推进；确认通过前，写入源码或越界文件、派发子代理与团队任务会被工具守卫拒绝。模型不能自行关闭工作流开关：`finish` 只把阶段标记为 `completed`，开关保持开启，由用户手动关闭。进入每个阶段时会自动注入一条简短的阶段上下文，说明当前阶段、允许范围与下一步。环境没有 Deep PTC 问题卡 `ask_user` 时自动降级到 DSH 原生 `ask_user_question`。维护说明（目录结构、内部契约、测试命令与已知坑）见 [AGENTS.md](AGENTS.md)。

## 版本与兼容性

- 插件版本：`0.2.3`
- 适用的 DeepSeek Harness 版本：`>=0.4.0-rc.1 <0.5.0`（覆盖 0.4.0-rc.1、0.4.0 及 0.4.x，不含 0.5.0）

## 安装

由主代理/用户在 DSH 会话中把源码目录作为 bundle 安装到 web profile（不要手工编辑 profile 的 `package.json` 或 `cordis.patch.yml`）：

```js
plugin_manager({ action: 'install_bundle', target: '/home/dsh/engineering-workflow-gate' })
```

安装结果 `application` 应为 `applied` 且插件启用。开关状态记录在会话日志中，安装后对会话生效；旧会话需要重新打开界面开关（或执行 `/workflow-gate on`）。

### 自动安装 `engineering-workflow` 技能

插件包内附带技能原文档 [`skill/SKILL.md`](skill/SKILL.md)。插件启用时自动检测用户技能目录：

- 检查 `$DSH_HOME/skills/engineering-workflow/SKILL.md`、`$DSH_HOME/skills/engineering-workflow.md`、`$DSH_AGENTS_HOME/skills/engineering-workflow/SKILL.md`、`$DSH_AGENTS_HOME/skills/engineering-workflow.md`（未设置环境变量时分别回退到 `~/.dsh` 与 `~/.agents`）。
- 任一位置已存在该技能时直接使用，**不覆盖**用户已有内容。
- 全部不存在时，把内附的 `skill/SKILL.md` 写入 `$DSH_HOME/skills/engineering-workflow/SKILL.md`，无需手工复制。
- 安装失败只记录警告，不阻断插件启用；可在 DSH 日志中查看原因。

## 使用（界面与模型侧）

1. 在输入区域上方左侧的「工程化」开关行打开开关（新会话位于工作区选择行上方、输入区域左上角，已有会话位于输入框正上方左侧；也可执行 `/workflow-gate on`）→ 门禁激活到 `alignment`，下一步强制加载 `engineering-workflow` 技能；本会话已加载过技能时不再重复加载。
2. 调用 `workflow_gate` `{ action: 'begin', topic: '<主题>' }`：`topic` 为 1–48 位字母/数字/中文/`._-`，对应工作流文档目录 `.engineering-workflow/<topic>/`。返回对齐卡 ID、当前提问工具 `askTool` 与 `askUser` 模板。
3. 按 `askTool` 调用提问工具发送返回的 `askUser` 模板并等待用户回答：通常为 Deep PTC 的 `ask_user`（`id` 必须是返回的卡片 ID；对齐卡每题至少 2 个可选项并给出 `recommended`）；环境没有问题卡时自动降级为 DSH 原生 `ask_user_question`（传入 `askUser.questions`）。回答到齐后阶段自动进入 `requirements_draft`。
4. 写需求规格说明（仅允许 `.engineering-workflow/<topic>/` 内非 `design-` 开头文件）→ 调用 `workflow_gate` `{ action: 'request_requirements_confirm' }`，按 `askTool` 发送确认卡模板（`decision` 单选：`pass` 确认通过 / `revise` 需要修改，推荐 `pass` 并排在前面；原生模板用选项 label 中的 `pass` / `revise` 标记，推荐项必须在前）。用户选 `pass` → `requirements_confirmed`；选 `revise` → 退回 `requirements_draft`，需重新申请新卡。
5. 写设计/实现说明（允许工作流文档目录内文件）→ 调用 `workflow_gate` `{ action: 'request_design_confirm' }` 并发送确认卡。`pass` → `design_confirmed`（全部放行，可落地实施）；`revise` → 退回 `requirements_confirmed`。
6. 完成后调用 `workflow_gate` `{ action: 'finish' }`：阶段标记为 `completed`、全部工具放行，但门禁开关保持开启，由用户手动关闭；用户明确同意取消时用 `{ action: 'request_cancel' }` 并发送取消卡（`pass` 取消工作流 / `revise` 继续当前工作流，推荐 `revise`）。`status` 可随时查询阶段与待确认卡。

关闭界面开关（或执行 `/workflow-gate off`）会立即解除门禁并回到 `inactive`；已经注入到会话历史的技能内容保持原样，不会被删除或裁剪。重新打开开关会开启一个新的工作流（`workflowSeq + 1`），技能已加载过则只激活门禁、不重复注入。完成工作流后开关仍为开启状态，需要用户手动关闭；关闭后重新打开才会开始新工作流。界面开关切换成功时不显示命令结果文案，对话流中也会隐藏 `workflow-gate` 命令行，只在输入区开关上显示开启/关闭状态。

阶段与写入范围：

| 阶段 | 允许写入 | 子代理 / 团队任务 |
| --- | --- | --- |
| `alignment` | 不允许任何写入 | 拒绝 |
| `requirements_draft` | `.engineering-workflow/<topic>/` 内非 `design-` 开头文件 | 拒绝 |
| `requirements_confirmed` | `.engineering-workflow/<topic>/` 内任意文件 | 拒绝 |
| `design_confirmed` / `completed` / `cancelled` / `inactive`（开关关闭） | 全部放行 | 放行 |

进入每个阶段（含 `completed`、`cancelled` 与开关关闭后的 `inactive`）时，下一步模型请求前会自动注入一条简短的阶段上下文，写明当前阶段、允许范围和应完成的下一步；同一阶段/同一工作流只注入一次，compaction 成功后会重置该标记，下一步重新注入当前阶段上下文。被守卫拒绝时，返回的 `reason` 写明当前阶段、被禁止的动作、允许范围、应完成的下一步，并提示不要关闭开关或绕过门禁；按提示补对应节点即可。

## 范围与限制

- 按用户选择 `tools-only`：`bash` 与 `run_code` 内的直接文件访问不被拦截，可作为绕过路径。守卫只拦截 `write`、`edit`、`apply_patch`、`subagent`、`subagent_fork`、`team_task_create`、`team_task_update`，并校验阶段卡的 `ask_user` / `ask_user_question` 参数。
- 有 Deep PTC 问题时使用问题卡记录（`plugin:dsh-deep-ptc-mode/cards`，版本 2、`show`/`phase answered` 结构）推进阶段；没有 Deep PTC 问题卡时自动降级为 DSH 原生 `ask_user_question`，支持阻塞返回的答案批，也支持 timed 模式返回的 `pending` 结果与之后以 `user-question-reply` 消息到达的延迟回答。Deep PTC 升级改变卡片格式时需要同步适配。
- 门禁只对 DSH 生效；其他 harness 使用同一技能文档时仍为文档级约束。
- 子代理会话按会话独立投影：确认前 `subagent` / `subagent_fork` 已被拦截；确认后派发全部放行（子会话未打开开关时不受门禁约束）。
- 界面开关只提供在 Web 客户端（`client.js`，仅注册在 `conversation.input.dock`，新会话与已有会话均在输入卡片上方左侧渲染；界面名称中文「工程化」、英文「Engineering」）；无 Web 界面的环境可用 `/workflow-gate on|off` 命令切换。

## 测试

在 `/home/dsh/engineering-workflow-gate` 下运行 `node --test tests/*.test.js`（等价 `npm test`），全部基于 Node 内置测试运行器与假 ctx/假 session，不依赖 DSH 运行时。开发与维护细节见 [AGENTS.md](AGENTS.md)。

## 许可

[MIT License](LICENSE)。

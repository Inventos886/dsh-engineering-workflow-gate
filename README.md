# dsh-engineering-workflow-gate

DeepSeek Harness（DSH）本地插件：为 `engineering-workflow` 技能加上工具级强制确认门禁。

加载 `engineering-workflow` 技能后，门禁自动激活并跟踪会话阶段。需求对齐、需求规格确认、设计/实现方案确认三个节点必须通过 `ask_user` 问题卡得到用户真实回答才会推进；确认通过前，写入源码或越界文件、派发子代理与团队任务会被工具守卫拒绝。维护说明（目录结构、内部契约、测试命令与已知坑）见 [AGENTS.md](AGENTS.md)。

## 安装

由主代理/用户在 DSH 会话中把源码目录作为 bundle 安装到 web profile（不要手工编辑 profile 的 `package.json` 或 `cordis.patch.yml`）：

```js
plugin_manager({ action: 'install_bundle', target: '/home/dsh/engineering-workflow-gate' })
```

安装结果 `application` 应为 `applied` 且插件启用。安装后对新会话生效；安装前已加载过 `engineering-workflow` 的会话会在投影折叠时被激活到 `alignment`（属预期行为，验证建议使用新会话）。

### 自动安装 `engineering-workflow` 技能

插件包内附带技能原文档 [`skill/SKILL.md`](skill/SKILL.md)。插件启用时自动检测用户技能目录：

- 检查 `$DSH_HOME/skills/engineering-workflow/SKILL.md`、`$DSH_HOME/skills/engineering-workflow.md`、`$DSH_AGENTS_HOME/skills/engineering-workflow/SKILL.md`、`$DSH_AGENTS_HOME/skills/engineering-workflow.md`（未设置环境变量时分别回退到 `~/.dsh` 与 `~/.agents`）。
- 任一位置已存在该技能时直接使用，**不覆盖**用户已有内容。
- 全部不存在时，把内附的 `skill/SKILL.md` 写入 `$DSH_HOME/skills/engineering-workflow/SKILL.md`，无需手工复制。
- 安装失败只记录警告，不阻断插件启用；可在 DSH 日志中查看原因。

## 使用（模型侧）

1. 加载 `engineering-workflow` 技能 → 门禁自动激活到 `alignment`。
2. 调用 `workflow_gate` `{ action: 'begin', topic: '<主题>' }`：`topic` 为 1–48 位字母/数字/中文/`._-`，对应工作流文档目录 `.engineering-workflow/<topic>/`。返回对齐卡 ID 与 `askUser` 填写要求。
3. 用 `ask_user` 发送返回的 `askUser` 模板（`id` 必须是返回的卡片 ID；对齐卡每题至少 2 个可选项并给出 `recommended`），等待用户回答 → 回答到齐后阶段自动进入 `requirements_draft`。
4. 写需求规格说明（仅允许 `.engineering-workflow/<topic>/` 内非 `design-` 开头文件）→ 调用 `workflow_gate` `{ action: 'request_requirements_confirm' }`，用 `ask_user` 发送返回的确认卡模板（`decision` 单选：`pass` 确认通过 / `revise` 需要修改，推荐 `pass`）。用户选 `pass` → `requirements_confirmed`；选 `revise` → 退回 `requirements_draft`，需重新申请新卡。
5. 写设计/实现说明（允许工作流文档目录内文件）→ 调用 `workflow_gate` `{ action: 'request_design_confirm' }` 并发送确认卡。`pass` → `design_confirmed`（全部放行，可落地实施）；`revise` → 退回 `requirements_confirmed`。
6. 完成后调用 `workflow_gate` `{ action: 'finish' }` 关闭门禁；用户明确同意取消时用 `{ action: 'request_cancel' }` 并发送取消卡（`pass` 取消工作流 / `revise` 继续当前工作流，推荐 `revise`）。`status` 可随时查询阶段与待确认卡。

阶段与写入范围：

| 阶段 | 允许写入 | 子代理 / 团队任务 |
| --- | --- | --- |
| `alignment` | 不允许任何写入 | 拒绝 |
| `requirements_draft` | `.engineering-workflow/<topic>/` 内非 `design-` 开头文件 | 拒绝 |
| `requirements_confirmed` | `.engineering-workflow/<topic>/` 内任意文件 | 拒绝 |
| `design_confirmed` / `completed` / `cancelled` | 全部放行 | 放行 |

被守卫拒绝时，返回的 `reason` 写明当前阶段、被禁止的动作、允许范围和应完成的下一步；按提示补对应节点即可，不要尝试绕过。

## 范围与限制

- 按用户选择 `tools-only`：`bash` 与 `run_code` 内的直接文件访问不被拦截，可作为绕过路径。守卫只拦截 `write`、`edit`、`apply_patch`、`subagent`、`subagent_fork`、`team_task_create`、`team_task_update`，并校验阶段卡的 `ask_user` 参数。
- 门禁依赖 Deep PTC 的问题卡记录（`plugin:dsh-deep-ptc-mode/cards`，版本 2、`show`/`phase answered` 结构）；Deep PTC 升级改变格式或缺少 Deep PTC 问题卡时阶段无法推进，需要适配。
- 门禁只对 DSH 生效；其他 harness 使用同一技能文档时仍为文档级约束。
- 子代理会话按会话独立投影：确认前 `subagent` / `subagent_fork` 已被拦截；确认后派发全部放行（新子会话未加载技能，不激活门禁）。

## 测试

在 `/home/dsh/engineering-workflow-gate` 下运行 `node --test tests/*.test.js`（等价 `npm test`），全部基于 Node 内置测试运行器与假 ctx/假 session，不依赖 DSH 运行时。开发与维护细节见 [AGENTS.md](AGENTS.md)。

## 许可

[MIT License](LICENSE)。

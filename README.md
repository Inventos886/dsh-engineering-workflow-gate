# dsh-engineering-workflow-gate

DeepSeek Harness（DSH）本地插件：为 `engineering-workflow` 技能提供工程化工作流门禁与确定性 Web 展示界面。门禁由会话输入区上方的「工程化」按钮及其设置浮层控制；会话内「工程化」页面 Tab（与「上下文」「编队」Tab 并列）展示工作流状态、阶段产物与产物内容。

当前版本 `0.4.0` 提供五阶段工作流（需求阶段→设计阶段→编码阶段→审核阶段→验收阶段），支持按需裁剪设计、编码、审核阶段；`finish` 完成后保持开关开启并自动回到新一轮需求对齐；需求对齐、需求规格确认、设计/实现方案确认三个节点必须通过提问卡得到用户真实回答才会推进；取消工作流只能由用户通过界面设置浮层操作。确认通过前，写入源码或越界文件、派发子代理与团队任务会被工具守卫拒绝。进入每个阶段时会自动注入一条简短的阶段上下文，说明当前阶段、允许范围、启用/裁剪阶段与下一步。环境没有 Deep PTC 问题卡 `ask_user` 时自动降级到 DSH 原生 `ask_user_question`。0.4.0 新增 DSH Settings「工程化」设置页，可配置提问卡超时机制（开关、秒数与超时行为）；开启后提问优先使用 DSH 原生 timed `ask_user_question` 并传入超时秒数。超时时间仅支持 DSH 官方提问卡（`ask_user_question`），不支持为 Deep PTC 等除官方提问卡以外的提问卡配置超时时间，设置页以黄色提示固定标注该限制。维护说明（目录结构、内部契约、测试命令与已知坑）见 [AGENTS.md](AGENTS.md)。

## 说明文档

- [门禁管理范围](docs/门禁管理范围.md)：受控阶段、允许写入范围、拦截的工具与不受门禁约束的边界；
- [工作流过程](docs/工作流过程.md)：五阶段流程、阶段裁剪、动作推进、退回与完成。

## 版本与兼容性

- 插件版本：`0.4.0`
- 适用的 DeepSeek Harness 版本：`>=0.4.0-rc.1 <0.5.0`（覆盖 0.4.0-rc.1、0.4.0 及 0.4.x，不含 0.5.0）
- 状态版本：投影 `stateVersion` 为 `5`，升级后 0.3.x 及更早版本的旧投影状态会被丢弃，旧会话需要重新打开设置浮层中的工作流开关（或执行 `/workflow-gate on`）；已有按约定命名的文档无需迁移，会在「工程化」页面直接识别展示。

## 安装

由主代理/用户在 DSH 会话中把源码目录作为 bundle 安装到 web profile（不要手工编辑 profile 的 `package.json` 或 `cordis.patch.yml`）：

```js
plugin_manager({ action: 'install_bundle', target: '/home/dsh/engineering-workflow-gate' })
```

安装结果 `application` 应为 `applied` 且插件启用。开关/裁剪状态记录在会话日志中，安装后对会话生效；旧会话需要重新打开界面开关（或执行 `/workflow-gate on`）。

### 自动安装 `engineering-workflow` 技能

插件包内附带技能原文档 [`skill/SKILL.md`](skill/SKILL.md)。插件启用时自动检测用户技能目录：

- 检查 `$DSH_HOME/skills/engineering-workflow/SKILL.md`、`$DSH_HOME/skills/engineering-workflow.md`、`$DSH_AGENTS_HOME/skills/engineering-workflow/SKILL.md`、`$DSH_AGENTS_HOME/skills/engineering-workflow.md`（未设置环境变量时分别回退到 `~/.dsh` 与 `~/.agents`）。
- 任一位置已存在该技能时直接使用，**不覆盖**用户已有内容。
- 全部不存在时，把内附的 `skill/SKILL.md` 写入 `$DSH_HOME/skills/engineering-workflow/SKILL.md`，无需手工复制。
- 安装失败只记录警告，不阻断插件启用；可在 DSH 日志中查看原因。

## 使用

### 界面

- **DSH Settings「工程化」设置页**（设置分区，中文「工程化设置」、英文「Engineering settings」）：配置提问卡超时机制开关（默认关闭）、超时时间秒数（默认 `120`，范围 `1–300`）与超时行为（默认 `recommend`，可选 `pending` / `recommend`）；表单校验、只读与加载/不可用状态处理，保存写入插件配置并持久化生效；设置页固定以黄色文字标注“超时时间仅支持 DSH 官方提问卡（`ask_user_question`），不支持为 Deep PTC 等除官方提问卡以外的提问卡配置超时时间”。详见下文「提问卡超时设置」。
- **输入区「工程化」设置按钮与浮层**（中文「工程化」、英文「Engineering」，位于会话输入区上方左侧）：点击按钮后在按钮上方弹出设置浮层，包含：
  - **工作流使能开关**：开启/关闭当前会话的工程化工作流（对应命令 `/workflow-gate on` / `/workflow-gate off`）；
  - **阶段裁剪开关**：设计、编码、审核三个独立开关，默认全部开启；仅在工作流未开启、已取消或关闭开关后可操作，运行中（含完成后自动进入的新一轮需求对齐）禁用并提示“运行中不可修改裁剪项，请先关闭工作流开关”；
  - **取消工作流按钮**：仅工作流已开启且进行中时可用；点击取消后阶段变为 `cancelled` 并关闭开关，不会自动开始新对齐；
  - 点击浮层外部或按 Esc 关闭；命令失败时在浮层内显示错误文案。
- **会话内「工程化」页面**（通过会话内「工程化」Tab 打开，与「上下文」「编队」Tab 并列）：
  - **左侧状态显示区**：状态栏（工作流状态“已开启/已取消/未开启”、当前阶段及子状态如“需求阶段·需求对齐”、当前 topic）与阶段流程图（仅显示启用阶段，裁剪阶段不显示；当前阶段蓝色边框、已完成绿色边框、未进行灰色边框；未开启时全部置灰；已取消时保留取消前进度颜色；回退后按目标阶段及其后续重置）；点击阶段可切换产物列表所选阶段；
  - **中间阶段产物列表区**：汇总当前工作区 `.engineering-workflow/` 下所有 topic 的约定命名 Markdown 文档，按 topic 分组、当前会话 topic 置顶；仅展示当前所选阶段的产物，被裁剪阶段的文档不显示；每项显示文件名与文档状态/版本徽标；无产物或目录不存在时显示空态提示；页面打开、切换阶段、门禁投影状态变化及切换会话时刷新；
  - **右侧产物内容区**：点击文件内联查看 Markdown/纯文本内容与头部元信息，提供“用 DSH 预览打开”按钮调用 DSH 侧边栏文档预览；窄屏时状态显示区保留在上方，产物列表与内容区切换显示（选中文件显示内容并提供“返回列表”）。

### 提问卡超时设置

- **设置项**：DSH Settings「工程化」设置页提供三项配置：
  - `提问卡超时机制`开关（`timeoutEnabled`）：默认关闭；
  - `超时时间（秒）`（`timeoutSeconds`）：默认 `120`，有效范围为 `1–300` 的整数；
  - `超时行为`（`timeoutBehavior`）：默认 `recommend`；可选 `pending`（官方 timed 语义）或 `recommend`（超时按推荐执行）。
- **开启后的提问与守卫**：超时机制开启时，门禁优先使用 DSH 原生 timed `ask_user_question`，模板与阶段上下文要求调用时传入 `timeout: <配置秒数>`，守卫也校验 `ask_user_question` 的 `timeout` 必须等于配置秒数（缺失、类型错误或数值不同均拒绝）；仅当原生 timed 工具不可用时回退 Deep PTC 提问卡（无超时）。超时机制关闭时门禁保持现有流程不变，不校验 `timeout`。
- **两种超时行为**：
  - `pending`（官方 timed 语义）：超时返回 `pending` 后保留待确认卡与原生调用记录，阶段不自动推进；用户之后作答（延迟回答）按既有流程推进；
  - `recommend`（超时按推荐执行）：超时后不再等待晚答，直接按推荐答案自动执行并清除待确认卡——确认卡按 `pass` 处理并推进到下一启用阶段；对齐卡逐题选择 label 含 `(Recommended)` 或 `（推荐）`（中英文括号/大小写语义一致）且排在选项第一位的选项作为答案，无推荐标记的题按跳过处理，至少一题有推荐答案则进入 `requirements_draft`、全部跳过只清除待确认卡且阶段保持 `alignment`；之后的晚答因待确认卡已清除而被忽略。
  - 提问模板与阶段说明要求对齐卡为每题给出推荐选项，并在 label 中标注 `(Recommended)` 或 `（推荐）` 且排在第一位；确认卡的 `pass` 选项保持在推荐位。
- **仅支持官方提问卡**：超时时间仅支持 DSH 官方提问卡（`ask_user_question`），不支持为 Deep PTC 提问卡 `ask_user` 等除官方提问卡以外的提问卡配置超时时间。设置页固定以黄色文字提示该限制，不进行运行时检测，也不影响配置保存；超时机制开启但原生 timed 工具不可用时门禁仍回退到 Deep PTC 提问卡（无超时能力）。

### 模型侧流程

工作流从开启开关到验收完成并自动进入下一轮的完整过程见 [工作流过程](docs/工作流过程.md)。简要：打开「工程化」开关激活到 `alignment` 并加载 `engineering-workflow` 技能，按需求对齐→需求规格确认→设计/实现方案确认→编码→审核→验收推进；`workflow_gate` 提供 `status`、`begin`、`request_alignment`、`request_requirements_confirm`、`request_design_confirm`、`advance`、`rework`、`finish` 动作，阶段推进依赖提问卡得到用户真实回答；取消工作流只能由用户在设置浮层点击取消（底层命令 `/workflow-gate cancel`）。

### 命令

- `/workflow-gate on` / `/workflow-gate off`：开启/关闭当前会话的工作流开关；
- `/workflow-gate cancel`：取消进行中的工作流（仅工作流使能开启时有效；AI 不得调用）；
- `/workflow-gate trim <design|coding|review>=<on|off>`（可空格分隔多个赋值，如 `trim design=off coding=off`）：配置可裁剪阶段（仅在工作流未开启、已取消或关闭开关后有效；运行中执行会报错提示先关闭工作流开关）；
- 界面开关切换、裁剪配置与取消底层均经这些命令执行；命令行结果在聊天流中隐藏，仅在命令报错时显示错误文案。

## 阶段与写入范围

门禁的受控阶段、允许写入范围、子代理/团队任务拦截、提问卡校验、阶段上下文注入与不受门禁约束的边界见 [门禁管理范围](docs/门禁管理范围.md)。简要：确认通过前（`alignment`、`requirements_draft`、`requirements_confirmed`、`design_draft`）只允许写入 `.engineering-workflow/<topic>/` 内对应文档并拦截子代理/团队任务；进入编码、审核、验收或工作流关闭/取消后全部放行。

阶段裁剪（设计、编码、审核可裁剪，需求与验收不可裁剪）、启用阶段顺序与阶段跳过规则见 [工作流过程](docs/工作流过程.md)。

## 文档与产物约定

所有工作流文档位于工作区 `.engineering-workflow/<topic>/` 下：

| 阶段 | 约定文件名 | 说明 |
| --- | --- | --- |
| 需求阶段 | `requirements-<topic>.md` | 需求规格 |
| 设计阶段 | `design-<topic>-NN.md` | 设计/实现说明，NN 从 01 开始（两位及以上数字）；前端、后端等可独立实现模块分别分册，小功能可只写一份覆盖涉及模块 |
| 编码阶段 | `coding-<topic>.md` | 修改文件清单、子任务完成情况与自测结果 |
| 审核阶段 | `review-<topic>.md` | 审核报告（审查结论与问题） |
| 验收阶段 | `verification-<topic>.md` | 验收报告（核验结果与未验证项） |

- 文档头部元信息记录“状态：草稿/定稿”与“版本：V1/V2”：主代理写入草稿与版本号；用户确认通过后将状态改为“定稿”；退回修改时版本号递增（V1→V2）并在原文件覆盖更新（旧版本由 Git 历史保留）。
- 「工程化」页面按约定文件名确定性识别当前工作区 `.engineering-workflow/` 下的文档，读取文档头部（前 40 行）展示状态与版本徽标；不展示图片、源码等非约定文件；被裁剪阶段的文档不纳入阶段产物列表；旧命名文档按同一约定继续识别。

## 范围与限制

- 门禁的控制边界（仅对 DSH 生效、`tools-only` 拦截范围、提问卡与原生降级、子代理会话隔离）见 [门禁管理范围](docs/门禁管理范围.md)。
- 界面能力仅在 Web 客户端（`client.js`）提供：输入区「工程化」设置浮层与会话内「工程化」页面；无 Web 界面的环境可由用户执行 `/workflow-gate on|off|cancel|trim ...` 命令操作。
- 提问卡超时与设置页限制：
  - 超时时间仅支持 DSH 官方提问卡（`ask_user_question`），不支持为除官方提问卡以外的提问卡（如 Deep PTC 提问卡 `ask_user`）配置超时时间；设置页固定以黄色文字标注该限制，不修改 Deep PTC 插件配置或代码；
  - DSH 原生 `pending` 问题面板在超时后仍保留可答（DSH 无放弃 pending 问题的接口）；`recommend` 模式下门禁自动推进后忽略晚答，但面板仍可能显示该问题；
  - 超时秒数上限为 `300` 秒；超时机制未开启时提问模板、守卫与原有流程不变；
  - 黄色限制提示固定在设置页显示，不做任何运行时检测；
  - 设置页依赖 DSH Settings 设置扩展点与 `configForms` 服务，服务不可用时不注册/显示不可用提示，不影响输入区浮层、命令视图与会话内「工程化」页面。
- 界面已知限制：
  - 页面内联 Markdown 为轻量安全渲染（标题、段落、列表、引用、代码块、水平线、表格、行内代码/粗体），完整格式或其他文件通过“用 DSH 预览打开”查看；
  - 产物内容按每页 5000 行逐页读取，达到页数/总行数上限（40 页或 20000 行）时提示截断并保留已读内容；
  - 阶段产物列表只展示当前工作区 `.engineering-workflow/` 下约定命名的 Markdown 文档。

## 测试

在 `/home/dsh/engineering-workflow-gate` 下运行 `node --test tests/*.test.js`（等价 `npm test`），全部基于 Node 内置测试运行器与假 ctx/假 session，不依赖 DSH 运行时。开发与维护细节见 [AGENTS.md](AGENTS.md)。

## 许可

[MIT License](LICENSE)。

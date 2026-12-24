// DSH 本地插件 dsh-engineering-workflow-gate：engineering-workflow 强制确认门禁。
// 只依赖 node: 内置模块与插件自身文件；不导入任何 DSH 内部包。

import {
  ACTIONS, GATE_COMMAND_NAME, GATE_TOOL_NAME, PROJECTION_KEY, STATE_VERSION, WORKFLOW_SKILL_NAME,
  blankState, describePhase, foldState, gateView, parseGateView, parseState,
} from './lib/state.js';
import { evaluateGuard } from './lib/guard.js';
import { ensureWorkflowSkill } from './lib/skill-install.js';
import { createSkillInjector } from './lib/skill-inject.js';
import { resolveCwd } from './lib/paths.js';

export const name = 'engineering-workflow-gate';
export const inject = ['tools', 'sessionProjections', 'commands', 'skills'];

/** 解析 /workflow-gate 的原始输入，只接受 on / off。 */
export function parseGateCommand(rawInput) {
  const value = typeof rawInput === 'string' ? rawInput.trim().toLowerCase() : '';
  if (value === 'on') return 'on';
  if (value === 'off') return 'off';
  return null;
}

/** /workflow-gate 命令结果：开关状态本身由 command/run 事件折叠进投影。 */
export function gateCommandResult(rawInput) {
  const value = parseGateCommand(rawInput);
  if (value === 'on') {
    return { kind: 'success', text: '工程化工作流门禁已开启：将强制加载 engineering-workflow 技能并进入需求对齐流程。' };
  }
  if (value === 'off') {
    return { kind: 'success', text: '工程化工作流门禁已关闭：只放开门禁，不剪裁已加载的 engineering-workflow 技能内容。' };
  }
  return { kind: 'error', text: '用法：/workflow-gate on 或 /workflow-gate off' };
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function phaseTitle(state) {
  return `${state.phase}（${describePhase(state).label}）`;
}

function decisionQuestion(prompt, passLabel, reviseLabel, recommended) {
  return {
    id: 'decision',
    prompt,
    type: 'single',
    options: [
      { value: 'pass', label: passLabel },
      { value: 'revise', label: reviseLabel },
    ],
    recommended,
  };
}

/** 各卡片类型可直接传给 ask_user 的参数模板（id 为 workflow_gate 返回的卡片 ID）。 */
export function askUserTemplate(kind, cardId) {
  if (kind === 'alignment') {
    // 对齐问题由模型按填写要求自行拟定；这里给出结构示例，示例本身也满足校验规则。
    return {
      id: cardId,
      title: '需求对齐：<本次需要用户决策的问题>',
      subtitle: '回答这些对齐问题后才会开始编写需求规格说明。',
      questions: [
        {
          id: 'q1',
          prompt: '<对齐问题，例如：本次需求的范围与验收标准是什么？>',
          type: 'single',
          options: [
            { value: 'o1', label: '<选项一>' },
            { value: 'o2', label: '<选项二>' },
          ],
          recommended: 'o1',
        },
      ],
    };
  }
  if (kind === 'requirements_confirm') {
    return {
      id: cardId,
      title: '确认需求规格说明',
      subtitle: '确认通过后进入需求规格已确认阶段，可编写设计/实现说明；选择需要修改则退回需求规格草稿。',
      questions: [decisionQuestion('是否确认通过需求规格说明？', '确认通过', '需要修改', 'pass')],
    };
  }
  if (kind === 'design_confirm') {
    return {
      id: cardId,
      title: '确认设计/实现说明',
      subtitle: '确认通过后进入设计已确认阶段，可落地实施；选择需要修改则退回设计/实现说明阶段。',
      questions: [decisionQuestion('是否确认通过设计/实现说明？', '确认通过', '需要修改', 'pass')],
    };
  }
  if (kind === 'cancel') {
    return {
      id: cardId,
      title: '确认取消当前工程化工作流',
      subtitle: '确认取消后门禁解除；选择继续当前工作流则保持当前阶段。',
      questions: [decisionQuestion('是否确认取消当前工程化工作流？', '确认取消工作流', '继续当前工作流', 'revise')],
    };
  }
  return null;
}

/** 各卡片类型的填写要求与后续步骤提示。 */
export function instructionsFor(kind, cardId) {
  if (kind === 'alignment') {
    return [
      `调用 ask_user，id 必须为 ${cardId}；参数按 askUser 的结构填写，并替换其中的占位文字`,
      'title 必填且非空；至少 1 题；每题至少 2 个 options，并给出 recommended（必须是某个 option 的 value）',
      '等待用户回答对齐卡；用户回答后阶段自动进入 requirements_draft，才允许写需求规格说明',
    ];
  }
  if (kind === 'requirements_confirm') {
    return [
      `调用 ask_user，id 必须为 ${cardId}；参数使用 askUser 模板（decision 单选：pass = 确认通过，revise = 需要修改，推荐 pass）`,
      '等待用户回答：pass 进入 requirements_confirmed；revise 退回 requirements_draft，需要重新申请新的确认卡并再次确认通过',
    ];
  }
  if (kind === 'design_confirm') {
    return [
      `调用 ask_user，id 必须为 ${cardId}；参数使用 askUser 模板（decision 单选：pass = 确认通过，revise = 需要修改，推荐 pass）`,
      '等待用户回答：pass 进入 design_confirmed，才允许落地实施；revise 退回 requirements_confirmed，需要重新申请新的确认卡并再次确认通过',
    ];
  }
  if (kind === 'cancel') {
    return [
      `调用 ask_user，id 必须为 ${cardId}；参数使用 askUser 模板（decision 单选：pass = 确认取消工作流，revise = 继续当前工作流，推荐 revise）`,
      '等待用户回答：pass 取消工作流（phase = cancelled，门禁关闭）；revise 保持当前阶段',
    ];
  }
  return [];
}

function statusMessage(state) {
  const info = describePhase(state);
  if (state.active !== true) {
    return `门禁未激活（phase=${state.phase}）：打开会话界面上的“工程化工作流”开关（或执行 /workflow-gate on）后激活。`;
  }
  const pending = state.pendingCard;
  if (pending !== null) {
    return `当前阶段 ${phaseTitle(state)}：待确认提问卡 ${pending.id}（${pending.kind}），请用 ask_user 发送并等待用户回答。`;
  }
  return `当前阶段 ${phaseTitle(state)}：没有待确认的提问卡。下一步：${info.next}。`;
}

function resultFor(state, action) {
  const info = describePhase(state);
  const pending = state.pendingCard;
  const card = pending === null ? null : {
    id: pending.id,
    kind: pending.kind,
    shownRev: typeof pending.shownRev === 'number' ? pending.shownRev : null,
  };
  const base = {
    action,
    active: state.active,
    phase: state.phase,
    phaseLabel: info.label,
    topic: state.topic,
    pendingCard: card,
    allowed: info.allowed,
    next: info.next,
  };
  if (action === 'status') {
    return { ...base, askUser: null, instructions: [], message: statusMessage(state) };
  }
  if (action === 'finish') {
    return {
      ...base,
      askUser: null,
      instructions: ['工作流已完成（phase=completed），门禁关闭；如需开始新工作流，请重新打开会话界面上的“工程化工作流”开关。'],
      message: '工作流已完成，全部工具放行。',
    };
  }
  if (card === null) {
    return { ...base, askUser: null, instructions: [], message: `当前阶段 ${phaseTitle(state)} 没有待确认的提问卡，请调用 workflow_gate status 查询状态后重试。` };
  }
  const askUser = askUserTemplate(card.kind, card.id);
  return {
    ...base,
    askUser,
    instructions: instructionsFor(card.kind, card.id),
    message: `已申请 ${card.kind} 提问卡 ${card.id}：请调用 ask_user（id 必须为 ${card.id}，参数使用 askUser）并等待用户回答；不要自行声明确认。`,
  };
}

function rejectionMessage(state, action) {
  const info = describePhase(state);
  const requested = action === '' ? '（缺少 action）' : action;
  return `workflow_gate 拒绝动作 ${requested}：当前阶段 ${phaseTitle(state)}，该动作在当前阶段不合法或缺少必要参数（例如 begin 需要合法 topic 且须在 alignment 阶段）。当前阶段允许：${info.allowed}。应完成的下一步：${info.next}。`;
}

/** workflow_gate 工具定义（resident：常驻 PTC 初始 SDK，不在压缩时被隔离）。 */
export function workflowGateTool(readState) {
  return {
    name: GATE_TOOL_NAME,
    resident: true,
    description: 'Engineering workflow confirmation gate. 维护本会话的 engineering-workflow 阶段（alignment → requirements_draft → requirements_confirmed → design_confirmed → completed/cancelled）。打开会话界面上的“工程化工作流”开关（或执行 /workflow-gate on）后门禁激活到 alignment 并强制加载 engineering-workflow 技能（已加载过则不重复加载）；关闭开关只放开门禁。需求对齐与两次确认（需求规格、设计/实现）必须由用户对返回的问题卡真实回答才推进。用法：1) begin：传 topic（1-48 位字母/数字/中文/._-，决定工作流文档目录 .engineering-workflow/<topic>/）申请需求对齐卡 ID，返回 ask_user 填写要求；2) 用 ask_user 发送返回的 askUser 模板（id 必须是返回的卡片 ID）并等待用户回答；3) 完成需求规格后 request_requirements_confirm；4) 完成设计/实现说明后 request_design_confirm；5) 两次确认通过（design_confirmed）后可落地实施，完成后 finish；需要用户明确同意时 request_cancel；status 查询当前阶段与待确认卡。工具本身不推进阶段；被守卫拒绝时按拒绝原因补对应节点，不要绕过。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['action'],
      properties: {
        action: {
          type: 'string',
          enum: [...ACTIONS],
          description: 'status | begin | request_alignment | request_requirements_confirm | request_design_confirm | request_cancel | finish',
        },
        topic: {
          type: 'string',
          description: 'begin：本次工作流的 topic（1-48 位字母/数字/中文/._-），对应工作流文档目录 .engineering-workflow/<topic>/；仅首次 begin 时设置，重复 begin 必须使用同一 topic。',
        },
      },
    },
    output: {
      schema: {},
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }],
    },
    async execute(args, exec) {
      const action = isObject(args) && typeof args.action === 'string' ? args.action : '';
      let state;
      try {
        state = readState(exec?.agent?.session);
      } catch (error) {
        throw new Error(`workflow_gate 无法读取门禁状态：${error instanceof Error ? error.message : String(error)}`);
      }
      if (!isObject(state)) state = blankState();
      const last = state.lastAction;
      const accepted = isObject(last) && last.callId === exec?.callId && last.action === action;
      if (!accepted) throw new Error(rejectionMessage(state, action));
      return resultFor(state, action);
    },
  };
}

/** Cordis 插件入口：注册投影、workflow_gate 工具与守卫，全部挂在 effect 上随插件卸载释放。 */
export async function apply(ctx) {
  // 安装/启用插件时检测 engineering-workflow 技能；缺失则自动安装内附技能，已存在不覆盖。
  try {
    const skill = ensureWorkflowSkill();
    if (skill.status === 'installed') ctx.logger?.info?.('engineering-workflow-gate: installed bundled skill at %s', skill.path);
  } catch (error) {
    ctx.logger?.warn?.('engineering-workflow-gate: unable to install bundled engineering-workflow skill (%s)', error?.message ?? error);
  }
  const projection = await ctx.sessionProjections.register({
    key: PROJECTION_KEY,
    stateVersion: STATE_VERSION,
    stateSchema: { parse: parseState },
    init: () => blankState(),
    apply: foldState,
    wire: { viewSchema: { parse: parseGateView }, view: gateView, summary: false },
  });
  ctx.effect(() => () => projection.dispose(), 'engineering-workflow-gate: projection');
  const readState = session => projection.stateOf(session);
  ctx.effect(() => ctx.tools.register(workflowGateTool(readState)), 'engineering-workflow-gate: tool');
  ctx.effect(() => ctx.tools.guard(exec => evaluateGuard(exec, readState)), 'engineering-workflow-gate: guard');
  ctx.effect(() => ctx.commands.register({
    name: GATE_COMMAND_NAME,
    description: '打开或关闭工程化工作流门禁（界面开关的宿主操作）',
    input: { hint: 'on | off' },
    handler: ({ rawInput }) => gateCommandResult(rawInput),
  }), 'engineering-workflow-gate: command');
  const injectSkill = createSkillInjector({
    readState,
    // Web 中本地技能提供者挂在预设（agent）作用域，必须带 scope: agent 才能看到用户的 engineering-workflow 技能。
    loadSkill: ({ agent, session, signal }) => ctx.skills.get(WORKFLOW_SKILL_NAME, { scope: agent, cwd: resolveCwd(session), signal }),
    logger: ctx.logger,
  });
  ctx.effect(() => ctx.on('agent/pre-step', injectSkill), 'engineering-workflow-gate: skill-inject');
}

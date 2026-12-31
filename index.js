// DSH 本地插件 dsh-engineering-workflow-gate：engineering-workflow 强制确认门禁。
// 只依赖 node: 内置模块与插件自身文件；不导入任何 DSH 内部包。

import {
  ACTIONS, ASK_TOOL_DEEP_PTC, ASK_TOOL_NATIVE, GATE_COMMAND_NAME, GATE_TOOL_NAME, PROJECTION_KEY, STATE_VERSION, WORKFLOW_SKILL_NAME,
  blankState, describePhase, foldState, gateView, parseGateCommand, parseGateView, parseState, stageConfigSummary,
} from './lib/state.js';
import { GATE_GUIDANCE, evaluateGuard } from './lib/guard.js';
import { ensureWorkflowSkill } from './lib/skill-install.js';
import { createSkillInjector } from './lib/skill-inject.js';
import { makeAskToolFor } from './lib/ask-tool.js';
import { resolveCwd } from './lib/paths.js';
import { Config, DEFAULT_TIMEOUT_CONFIG, readTimeoutConfig as readTimeoutConfigFrom } from './lib/config.js';

export const name = 'engineering-workflow-gate';
export const inject = ['tools', 'sessionProjections', 'commands', 'skills'];

export { Config, parseGateCommand };

const COMMAND_USAGE = '用法：/workflow-gate on | off | cancel | trim <design|coding|review>=<on|off>';

/**
 * /workflow-gate 命令结果：开关状态、裁剪配置与取消状态都由 command/run 事件折叠进投影，
 * 成功时不向 UI 输出提示文案；cancel/trim 还需要结合当前会话状态校验可执行时机。
 */
export function gateCommandResult(rawInput, readState, agent, commandEffect) {
  const command = parseGateCommand(rawInput);
  if (command === null) return { kind: 'error', text: COMMAND_USAGE };
  if (typeof readState !== 'function' || agent === undefined || agent === null) return { kind: 'success' };
  let state;
  try {
    state = readState(agent.session);
  } catch {
    return { kind: 'error', text: '无法读取当前会话的工程化工作流状态，请稍后重试。' };
  }
  if (!isObject(state)) return { kind: 'error', text: '无法读取当前会话的工程化工作流状态，请稍后重试。' };
  if (command.type === 'cancel') {
    // DSH 先追加 command/run 并同步折叠投影，再调用命令处理器，因此合法 cancel 折叠后 state.active 已为 false。
    // 真实运行时以本次命令是否真正改变投影状态（按 commandId 记录的 commandEffect）判断；直接调用回退到状态检查。
    const cancelled = isObject(commandEffect)
      ? commandEffect.type === 'cancel' && commandEffect.applied === true
      : state.active === true;
    if (!cancelled) return { kind: 'error', text: '当前没有进行中的工程化工作流，无法取消。' };
  }
  if (command.type === 'trim' && state.active === true) {
    return { kind: 'error', text: '运行中不可修改裁剪项，请先关闭工作流开关。' };
  }
  return { kind: 'success' };
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function phaseTitle(state) {
  return `${state.phase}（${describePhase(state).label}）`;
}

function normalizeAskTool(askTool) {
  return askTool === ASK_TOOL_NATIVE ? ASK_TOOL_NATIVE : ASK_TOOL_DEEP_PTC;
}

function safeAskToolFor(askToolFor, agent) {
  try {
    return normalizeAskTool(typeof askToolFor === 'function' ? askToolFor(agent) : ASK_TOOL_DEEP_PTC);
  } catch {
    return ASK_TOOL_DEEP_PTC;
  }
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

function nativeDecisionQuestion(header, question, passLabel, reviseLabel) {
  return {
    id: 'decision',
    header,
    question,
    options: [
      { label: passLabel, description: '第一个选项为 pass，表示确认通过' },
      { label: reviseLabel, description: '第二个选项为 revise，表示需要修改或保持当前阶段' },
    ],
  };
}

function timeoutSettings(timeoutConfig) {
  return readTimeoutConfigFrom(timeoutConfig);
}

function addNativeTimeout(template, timeoutConfig) {
  if (template === null) return null;
  const config = timeoutSettings(timeoutConfig);
  return config.timeoutEnabled === true ? { ...template, timeout: config.timeoutSeconds } : template;
}

/** 各卡片类型可直接传给 ask_user 的参数模板（id 为 workflow_gate 返回的卡片 ID）。 */
export function askUserTemplate(kind, cardId, askTool = ASK_TOOL_DEEP_PTC, timeoutConfig) {
  if (normalizeAskTool(askTool) === ASK_TOOL_NATIVE) {
   if (kind === 'alignment') {
     // 原生 timed 模式推荐选项必须位于首位并在 label 中标注 (Recommended) 或（推荐），供超时 recommend 行为自动执行。
      const alignmentTimeout = timeoutSettings(timeoutConfig);
      const alignmentOptions = alignmentTimeout.timeoutEnabled === true
        ? [{ label: '<推荐选项 (Recommended)>' }, { label: '<选项二>' }]
        : [{ label: '<选项一>' }, { label: '<选项二>' }];
     return addNativeTimeout({
       questions: [
         {
           id: 'q1',
           header: '需求对齐',
           question: '<对齐问题，例如：本次需求的范围与验收标准是什么？>',
            options: alignmentOptions,
         },
       ],
     }, timeoutConfig);
   }
    if (kind === 'requirements_confirm') {
      return addNativeTimeout({ questions: [nativeDecisionQuestion('确认需求规格说明', '是否确认通过需求规格说明？', '确认通过 (pass)', '需要修改 (revise)')] }, timeoutConfig);
    }
    if (kind === 'design_confirm') {
      return addNativeTimeout({ questions: [nativeDecisionQuestion('确认设计/实现说明', '是否确认通过设计/实现说明？请先核对设计产物：可能存在多份设计文档（design-<topic>-NN.md）', '确认通过 (pass)', '需要修改 (revise)')] }, timeoutConfig);
    }
    return null;
  }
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
      subtitle: '确认通过后按启用阶段进入下一阶段（设计/编码/审核/验收，自动跳过裁剪阶段）；选择需要修改则退回需求规格草稿。',
      questions: [decisionQuestion('是否确认通过需求规格说明？', '确认通过', '需要修改', 'pass')],
    };
  }
  if (kind === 'design_confirm') {
    return {
      id: cardId,
      title: '确认设计/实现说明',
      subtitle: '确认通过后按启用阶段进入编码/审核/验收阶段（自动跳过裁剪阶段）；选择需要修改则退回设计/实现说明草稿。确认前请核对设计产物：可能存在多份设计文档（design-<topic>-NN.md）。',
      questions: [decisionQuestion('是否确认通过设计/实现说明？', '确认通过', '需要修改', 'pass')],
    };
  }
  return null;
}

// 原生 timed 模式下按超时配置追加的填写要求（Deep PTC 卡片不受影响）。
function timeoutInstructions(timeoutConfig) {
  const config = timeoutSettings(timeoutConfig);
  if (config.timeoutEnabled !== true) return [];
  const lines = [
    `调用 ask_user_question 时必须传入 timeout: ${config.timeoutSeconds}（当前提问卡超时设置）；timeout 必须等于该值，否则守卫会拒绝。`,
  ];
  if (config.timeoutBehavior === 'recommend') {
    lines.push(
      `超时（${config.timeoutSeconds} 秒）后返回 pending 时按推荐答案自动执行：确认卡按 pass 处理，对齐题取排在第一位且 label 含 (Recommended) 或（推荐）的推荐选项，无推荐标记的题按跳过处理，全部跳过不推进阶段；对齐题必须给出选项并在首位标注推荐项，超时自动执行后晚答被忽略。`,
    );
  } else {
    lines.push(`超时（${config.timeoutSeconds} 秒）后返回 pending：待确认卡保留可答，用户晚些回答仍有效并按回答推进阶段。`);
  }
  return lines;
}

/** 各卡片类型的填写要求与后续步骤提示。 */
export function instructionsFor(kind, cardId, askTool = ASK_TOOL_DEEP_PTC, timeoutConfig) {
  if (normalizeAskTool(askTool) === ASK_TOOL_NATIVE) {
   if (kind === 'alignment') {
      const alignmentLines = [
       '当前环境没有 Deep PTC 问题卡，已降级使用 DSH 原生 ask_user_question；把 askUser.questions 作为参数传入并替换占位文字',
       '每题 id 唯一且 question 必填；options 可省略，若提供则每项 label 必填；原生问题卡不带 title/subtitle',
       '等待用户回答对齐问题；用户回答后阶段自动进入 requirements_draft，才允许写需求规格说明',
      ];
      if (timeoutSettings(timeoutConfig).timeoutEnabled === true) {
        alignmentLines.push('对齐题必须给出选项，并把推荐选项放在第一位、在 label 中标注 (Recommended) 或（推荐）');
      }
      return [...alignmentLines, ...timeoutInstructions(timeoutConfig)];
   }
    if (kind === 'requirements_confirm') {
      return [
        '当前环境没有 Deep PTC 问题卡，已降级使用 DSH 原生 ask_user_question；把 askUser.questions 作为参数传入',
        'decision 为单选且不能多选，选项顺序必须把带 pass 标记的推荐项放在前面：选择 pass 按启用阶段进入下一阶段（自动跳过裁剪阶段）；选择 revise 退回 requirements_draft，需要重新申请新的确认卡并再次确认通过',
        ...timeoutInstructions(timeoutConfig),
      ];
    }
    if (kind === 'design_confirm') {
      return [
        '当前环境没有 Deep PTC 问题卡，已降级使用 DSH 原生 ask_user_question；把 askUser.questions 作为参数传入',
        '请先核对设计产物：可能存在多份设计文档（design-<topic>-NN.md，前端、后端等可独立实现模块分别分册，小功能可一份）；确认卡问题中已提醒用户核对可能存在的多份设计文档',
        'decision 为单选且不能多选，选项顺序必须把带 pass 标记的推荐项放在前面：选择 pass 按启用阶段进入编码/审核/验收阶段（自动跳过裁剪阶段）；选择 revise 退回 design_draft，需要重新申请新的确认卡并再次确认通过',
        ...timeoutInstructions(timeoutConfig),
      ];
    }
    return [];
  }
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
      '等待用户回答：pass 按启用阶段进入下一阶段（自动跳过裁剪阶段）；revise 退回 requirements_draft，需要重新申请新的确认卡并再次确认通过',
    ];
  }
  if (kind === 'design_confirm') {
    return [
      `调用 ask_user，id 必须为 ${cardId}；参数使用 askUser 模板（decision 单选：pass = 确认通过，revise = 需要修改，推荐 pass）`,
      '申请前核对设计产物：可能存在多份设计文档（design-<topic>-NN.md，前端、后端等可独立实现模块分别分册，小功能可一份）；确认卡会提醒用户核对可能存在的多份设计文档',
      '等待用户回答：pass 按启用阶段进入编码/审核/验收阶段（自动跳过裁剪阶段）；revise 退回 design_draft，需要重新申请新的确认卡并再次确认通过',
    ];
  }
  return [];
}

function statusMessage(state, askTool) {
  const info = describePhase(state, { askTool });
  if (state.phase === 'cancelled') {
    return '工作流已取消（phase=cancelled）：门禁已解除；如需开始新工作流，由用户重新打开开关（或执行 /workflow-gate on）。';
  }
  if (state.active !== true) {
    return `门禁未激活（phase=${state.phase}）：打开会话界面上的“工程化”开关（或执行 /workflow-gate on）后激活。`;
  }
  const pending = state.pendingCard;
  if (pending !== null) {
    const callHint = normalizeAskTool(askTool) === ASK_TOOL_NATIVE ? 'ask_user_question（questions 使用 askUser 模板）' : 'ask_user';
    return `当前阶段 ${phaseTitle(state)}：待确认提问卡 ${pending.id}（${pending.kind}），请用 ${callHint} 发送并等待用户回答。`;
  }
  return `当前阶段 ${phaseTitle(state)}：没有待确认的提问卡。下一步：${info.next}。`;
}

function resultFor(state, action, askTool, timeoutConfig) {
  const info = describePhase(state, { askTool });
  const pending = state.pendingCard;
  const card = pending === null ? null : {
    id: pending.id,
    kind: pending.kind,
    shownRev: typeof pending.shownRev === 'number' ? pending.shownRev : null,
  };
  const base = {
    action,
    askTool: normalizeAskTool(askTool),
    active: state.active,
    phase: state.phase,
    phaseLabel: info.label,
    topic: state.topic,
    trim: state.trim,
    stageConfig: stageConfigSummary(state.trim),
    pendingCard: card,
    allowed: info.allowed,
    next: info.next,
  };
  if (action === 'status') {
    return { ...base, askUser: null, instructions: [], message: statusMessage(state, askTool) };
  }
  if (action === 'finish') {
    return {
      ...base,
      askUser: null,
      instructions: [
        `工作流已完成并自动进入新一轮需求对齐（phase=${state.phase}，workflowSeq=${state.workflowSeq}）；开关保持开启，上一轮文档与产物保留，可直接调用 begin 开始下一轮；只有用户可关闭开关或取消工作流。`,
        '模型不能关闭工作流开关、不能自行取消工作流、不能修改阶段裁剪配置；如需关闭开关或取消，由用户在会话界面操作“工程化”设置浮层。',
      ],
      message: `工作流已完成并自动进入新一轮需求对齐（phase=${state.phase}，workflowSeq=${state.workflowSeq}）；开关保持开启，上一轮文档与产物保留，可直接调用 begin 开始下一轮；只有用户可关闭开关或取消工作流。`,
    };
  }
  if (action === 'advance' || action === 'rework') {
    return {
      ...base,
      askUser: null,
      instructions: [],
      message: `${action === 'advance' ? '已推进' : '已退回'}，当前阶段 ${phaseTitle(state)}。下一步：${info.next}。`,
    };
  }
  if (card === null) {
    return { ...base, askUser: null, instructions: [], message: `当前阶段 ${phaseTitle(state)} 没有待确认的提问卡，请调用 workflow_gate status 查询状态后重试。` };
  }
  const askUser = askUserTemplate(card.kind, card.id, askTool, timeoutConfig);
  const callHint = normalizeAskTool(askTool) === ASK_TOOL_NATIVE
    ? `调用 ask_user_question（questions 使用 askUser 模板）并等待用户回答`
    : `调用 ask_user（id 必须为 ${card.id}，参数使用 askUser）并等待用户回答`;
  return {
    ...base,
    askUser,
    instructions: instructionsFor(card.kind, card.id, askTool, timeoutConfig),
    message: `已申请 ${card.kind} 提问卡 ${card.id}：请${callHint}；不要自行声明确认。`,
  };
}

function rejectionMessage(state, action, askTool) {
  const info = describePhase(state, { askTool });
  const requested = action === '' ? '（缺少 action）' : action;
  return `workflow_gate 拒绝动作 ${requested}：当前阶段 ${phaseTitle(state)}，该动作在当前阶段不合法或缺少必要参数（例如 begin 需要合法 topic 且须在 alignment 阶段，advance 仅 coding/reviewing 阶段合法，rework 仅 reviewing/acceptance 阶段合法，finish 仅 acceptance 阶段合法）。当前阶段允许：${info.allowed}。应完成的下一步：${info.next}。${GATE_GUIDANCE}`;
}

/** workflow_gate 工具定义（resident：常驻 PTC 初始 SDK，不在压缩时被隔离）。 */
export function workflowGateTool(readState, askToolFor = () => ASK_TOOL_DEEP_PTC, readTimeoutConfig = () => DEFAULT_TIMEOUT_CONFIG) {
  return {
    name: GATE_TOOL_NAME,
    resident: true,
    description: 'Engineering workflow confirmation gate. 维护本会话的 engineering-workflow 五阶段工作流：需求阶段（alignment → requirements_draft → requirements_confirmed）、设计阶段（design_draft）、编码阶段（coding）、审核阶段（reviewing）、验收阶段（acceptance），以及取消（cancelled）。开关由用户在会话界面控制：打开后门禁激活到 alignment 并强制加载 engineering-workflow 技能（已加载过则不重复加载）；关闭开关只放开门禁。设计/编码/审核三个阶段可由用户裁剪（默认全部启用，裁剪阶段自动跳过、不要求产物与确认卡）；模型不能关闭开关、不能修改裁剪配置、不能自行取消工作流。进入每个阶段时会自动注入一条简洁的阶段上下文（当前阶段、允许范围、启用/裁剪阶段与下一步）。需求对齐与需求/设计确认卡必须由用户对返回的问题卡真实回答才推进：确认卡 pass 进入下一启用阶段（自动跳过裁剪阶段），revise 退回当前草稿阶段；若环境没有 Deep PTC 问题卡 ask_user，会自动降级使用 DSH 原生 ask_user_question（返回的 askTool 指出当前使用的工具，askUser 为对应参数模板）。用法：1) begin：传 topic（1-48 位字母/数字/中文/._-，决定工作流文档目录 .engineering-workflow/<topic>/）申请需求对齐卡 ID，返回填写要求；2) 按 askTool 调用对应提问工具发送返回的 askUser 模板并等待用户回答；3) 完成需求规格后 request_requirements_confirm，用户确认通过后写设计/实现说明（若启用）并 request_design_confirm；4) 编码阶段（若启用）完成后调用 advance 进入审核（若启用）或验收，审核完成后调用 advance 进入验收；审核不通过或验收不通过时调用 rework 退回实现阶段修订重试；5) 验收通过并产出验收报告后调用 finish；finish 成功后自动进入新一轮需求对齐（phase=alignment、workflowSeq+1、开关保持开启），可直接 begin 下一轮；status 查询当前阶段与待确认卡。工具本身不推进阶段；被守卫拒绝时按拒绝原因补对应节点，不要绕过。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['action'],
      properties: {
        action: {
          type: 'string',
          enum: [...ACTIONS],
          description: 'status | begin | request_alignment | request_requirements_confirm | request_design_confirm | advance | rework | finish',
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
      const askTool = safeAskToolFor(askToolFor, exec?.agent);
      let state;
      try {
        state = readState(exec?.agent?.session);
      } catch (error) {
        throw new Error(`workflow_gate 无法读取门禁状态：${error instanceof Error ? error.message : String(error)}`);
      }
      if (!isObject(state)) state = blankState();
      const last = state.lastAction;
      const accepted = isObject(last) && last.callId === exec?.callId && last.action === action;
      if (!accepted) throw new Error(rejectionMessage(state, action, askTool));
      let timeoutConfig;
      try {
        timeoutConfig = typeof readTimeoutConfig === 'function' ? readTimeoutConfig() : undefined;
      } catch {
        timeoutConfig = undefined;
      }
      return resultFor(state, action, askTool, timeoutConfig);
    },
  };
}

/** Cordis 插件入口：注册投影、workflow_gate 工具与守卫，全部挂在 effect 上随插件卸载释放。 */
export async function apply(ctx, config = {}) {
  // 所有使用点实时读取当前配置（不缓存启动快照），支持 DSH Settings 热更新；读取/校验失败回退默认配置。
  const readTimeoutConfig = () => {
    try {
      return readTimeoutConfigFrom(config);
    } catch {
      return DEFAULT_TIMEOUT_CONFIG;
    }
  };
  // 安装/启用插件时检测 engineering-workflow 技能；缺失则自动安装内附技能，已存在不覆盖。
  try {
    const skill = ensureWorkflowSkill();
    if (skill.status === 'installed') ctx.logger?.info?.('engineering-workflow-gate: installed bundled skill at %s', skill.path);
  } catch (error) {
    ctx.logger?.warn?.('engineering-workflow-gate: unable to install bundled engineering-workflow skill (%s)', error?.message ?? error);
  }
  // 合法 cancel 会在命令处理器运行前折叠投影，这里按 commandId 记录本次命令是否真正改变了状态，供处理器判断。
  const commandEffects = new Map();
  const foldProjection = (state, event) => {
    const next = foldState(state, event, { timeoutConfig: readTimeoutConfig() });
    if (isObject(event) && event.type === 'command/run' && isObject(event.data)
      && event.data.name === GATE_COMMAND_NAME && typeof event.data.commandId === 'string') {
      const command = parseGateCommand(event.data.args);
      if (command !== null) {
        commandEffects.set(event.data.commandId, { type: command.type, applied: !Object.is(next, state) });
        if (commandEffects.size > 100) {
          const oldest = commandEffects.keys().next().value;
          commandEffects.delete(oldest);
        }
      }
    }
    return next;
  };
  const projection = await ctx.sessionProjections.register({
    key: PROJECTION_KEY,
    stateVersion: STATE_VERSION,
    stateSchema: { parse: parseState },
    init: () => blankState(),
    apply: foldProjection,
    wire: { viewSchema: { parse: parseGateView }, view: gateView, summary: false },
  });
  ctx.effect(() => () => projection.dispose(), 'engineering-workflow-gate: projection');
  const readState = session => projection.stateOf(session);
  const askToolFor = makeAskToolFor(ctx.tools, () => readTimeoutConfig().timeoutEnabled);
  ctx.effect(() => ctx.tools.register(workflowGateTool(readState, askToolFor, readTimeoutConfig)), 'engineering-workflow-gate: tool');
  ctx.effect(() => ctx.tools.guard(exec => evaluateGuard(exec, readState, { askToolFor, readTimeoutConfig })), 'engineering-workflow-gate: guard');
  ctx.effect(() => ctx.commands.register({
    name: GATE_COMMAND_NAME,
    description: '打开、关闭、取消工程化工作流或修改阶段裁剪配置（界面设置的宿主操作）',
    input: { hint: 'on | off | cancel | trim <design|coding|review>=<on|off>' },
    handler: ({ rawInput, agent, commandId }) => {
      let commandEffect;
      if (typeof commandId === 'string' && commandEffects.has(commandId)) {
        commandEffect = commandEffects.get(commandId);
        commandEffects.delete(commandId);
      }
      return gateCommandResult(rawInput, readState, agent, commandEffect);
    },
  }), 'engineering-workflow-gate: command');
  const injectSkill = createSkillInjector({
    readState,
    // Web 中本地技能提供者挂在预设（agent）作用域，必须带 scope: agent 才能看到用户的 engineering-workflow 技能。
    loadSkill: ({ agent, session, signal }) => ctx.skills.get(WORKFLOW_SKILL_NAME, { scope: agent, cwd: resolveCwd(session), signal }),
    resolveAskTool: askToolFor,
    readTimeoutConfig,
    logger: ctx.logger,
  });
  ctx.effect(() => ctx.on('agent/pre-step', injectSkill), 'engineering-workflow-gate: skill-inject');
}

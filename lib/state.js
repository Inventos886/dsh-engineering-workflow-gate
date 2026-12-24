// engineering-workflow 门禁的纯状态机：状态结构、投影折叠、workflow_gate 动作与阶段描述。
// 不导入 DSH 内部包，不读写文件系统；只依赖插件自身模块 ./paths.js。

import { isValidTopic } from './paths.js';

export const PROJECTION_KEY = 'engineeringWorkflowGate';
export const STATE_VERSION = 3;

export const PHASES = Object.freeze([
  'inactive',
  'alignment',
  'requirements_draft',
  'requirements_confirmed',
  'design_confirmed',
  'completed',
  'cancelled',
]);

export const CARD_KINDS = Object.freeze(['alignment', 'requirements_confirm', 'design_confirm', 'cancel']);

export const ACTIONS = Object.freeze([
  'status',
  'begin',
  'request_alignment',
  'request_requirements_confirm',
  'request_design_confirm',
  'request_cancel',
  'finish',
]);

export const LEDGER_EVENT = 'plugin:dsh-deep-ptc-mode/cards';
export const LEDGER_VERSION = 2;
export const GATE_TOOL_NAME = 'workflow_gate';
export const GATE_COMMAND_NAME = 'workflow-gate';
export const SKILL_TOOL_NAME = 'skill';
export const WORKFLOW_SKILL_NAME = 'engineering-workflow';
export const MAX_CARD_ID = 64;
export const ASK_TOOL_DEEP_PTC = 'ask_user';
export const ASK_TOOL_NATIVE = 'ask_user_question';
export const PHASE_CONTEXT_SOURCE = 'engineering-workflow-phase';

const PHASE_LABELS = Object.freeze({
  inactive: '未激活',
  alignment: '需求对齐',
  requirements_draft: '需求规格草稿',
  requirements_confirmed: '需求规格已确认',
  design_confirmed: '设计已确认',
  completed: '工作流已完成',
  cancelled: '工作流已取消',
});

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** 空白状态：门禁开关默认关闭，技能尚未加载。 */
export function blankState() {
  return {
    v: STATE_VERSION,
    active: false,
    phase: 'inactive',
    topic: '',
    workflowSeq: 0,
    cardSeq: 0,
    pendingCard: null,
    lastAction: null,
    skillLoaded: false,
    contextKey: '0:inactive',
  };
}

/** 校验持久化的投影状态（DSH 只调用 parse）；不合法时抛错。 */
export function parseState(value) {
  if (!isObject(value) || value.v !== STATE_VERSION) {
    throw new Error('Invalid engineering workflow gate state: expected v 3');
  }
  if (typeof value.active !== 'boolean') throw new Error('Invalid engineering workflow gate state: active must be a boolean');
  if (typeof value.skillLoaded !== 'boolean') throw new Error('Invalid engineering workflow gate state: skillLoaded must be a boolean');
  if (typeof value.contextKey !== 'string') throw new Error('Invalid engineering workflow gate state: contextKey must be a string');
  if (!PHASES.includes(value.phase)) {
    throw new Error(`Invalid engineering workflow gate state: unknown phase ${JSON.stringify(value.phase)}`);
  }
  if (typeof value.topic !== 'string') throw new Error('Invalid engineering workflow gate state: topic must be a string');
  if (!Number.isSafeInteger(value.workflowSeq) || value.workflowSeq < 0) {
    throw new Error('Invalid engineering workflow gate state: workflowSeq must be a non-negative integer');
  }
  if (!Number.isSafeInteger(value.cardSeq) || value.cardSeq < 0) {
    throw new Error('Invalid engineering workflow gate state: cardSeq must be a non-negative integer');
  }
  if (value.pendingCard !== null) {
    const card = value.pendingCard;
    if (!isObject(card) || typeof card.id !== 'string' || card.id === '' || card.id.length > MAX_CARD_ID) {
      throw new Error('Invalid engineering workflow gate state: pendingCard.id must be a non-empty string of at most 64 characters');
    }
    if (!CARD_KINDS.includes(card.kind)) {
      throw new Error(`Invalid engineering workflow gate state: unknown card kind ${JSON.stringify(card.kind)}`);
    }
    if (card.shownRev !== undefined && (!Number.isSafeInteger(card.shownRev) || card.shownRev < 0)) {
      throw new Error('Invalid engineering workflow gate state: pendingCard.shownRev must be a non-negative integer');
    }
    if (card.nativeCallId !== undefined && (typeof card.nativeCallId !== 'string' || card.nativeCallId === '')) {
      throw new Error('Invalid engineering workflow gate state: pendingCard.nativeCallId must be a non-empty string');
    }
  }
  if (value.lastAction !== null) {
    const last = value.lastAction;
    if (!isObject(last) || typeof last.callId !== 'string' || last.callId === '' || !ACTIONS.includes(last.action)) {
      throw new Error('Invalid engineering workflow gate state: lastAction must be { callId, action }');
    }
  }
  return value;
}

// ---- 激活 ------------------------------------------------------------------------------------

function activate(state) {
  return {
    ...state,
    active: true,
    phase: 'alignment',
    topic: '',
    workflowSeq: state.workflowSeq + 1,
    cardSeq: 0,
    pendingCard: null,
    lastAction: null,
  };
}

// 关闭开关：解除门禁并回到未激活；已加载的技能内容留在会话历史里，不在此处裁剪。
function deactivate(state) {
  return { ...state, active: false, phase: 'inactive', pendingCard: null };
}

// 开关命令：/workflow-gate on|off，args 是 command/run 记录的原始输入（含分隔空白）。
function switchCommandEvent(event) {
  if (event.type !== 'command/run') return null;
  if (!isObject(event.data) || event.data.name !== GATE_COMMAND_NAME) return null;
  const raw = typeof event.data.args === 'string' ? event.data.args.trim().toLowerCase() : '';
  if (raw === 'on') return 'on';
  if (raw === 'off') return 'off';
  return null;
}

// tool/call 的 arguments 是模型产出的原始 JSON 字符串；tool/ptc-dispatch-start 已是对象。
function parseToolArguments(event) {
  const raw = event.data.arguments;
  if (typeof raw !== 'string') return raw;
  try {
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
}

function skillLoadedEvent(event) {
  if (event.type === 'user/message') {
    const source = isObject(event.data) ? event.data.source : undefined;
    return isObject(source) && source.kind === 'skill-invocation' && source.name === WORKFLOW_SKILL_NAME;
  }
  if (event.type === 'tool/call' || event.type === 'tool/ptc-dispatch-start') {
    if (!isObject(event.data) || event.data.name !== SKILL_TOOL_NAME) return false;
    const args = parseToolArguments(event);
    return isObject(args) && args.name === WORKFLOW_SKILL_NAME;
  }
  return false;
}

function gateCallEvent(event) {
  if (!isObject(event.data) || event.data.name !== GATE_TOOL_NAME) return null;
  if (event.type === 'tool/call') {
    const callId = event.data.callId;
    if (typeof callId !== 'string' || callId === '') return null;
    return { callId, args: parseToolArguments(event) };
  }
  if (event.type === 'tool/ptc-dispatch-start') {
    const callId = event.data.subCallId;
    if (typeof callId !== 'string' || callId === '') return null;
    return { callId, args: event.data.arguments };
  }
  return null;
}

function phaseContextEvent(event) {
  if (event.type !== 'user/message' || !isObject(event.data)) return null;
  const source = event.data.source;
  if (!isObject(source) || source.kind !== PHASE_CONTEXT_SOURCE) return null;
  if (typeof source.phase !== 'string' || !Number.isSafeInteger(source.workflowSeq)) return null;
  return { phase: source.phase, workflowSeq: source.workflowSeq };
}

function nativeAskCallEvent(event) {
  if (!isObject(event.data) || event.data.name !== ASK_TOOL_NATIVE) return null;
  if (event.type === 'tool/call') {
    const callId = event.data.callId;
    if (typeof callId !== 'string' || callId === '') return null;
    return { callId, args: parseToolArguments(event) };
  }
  if (event.type === 'tool/ptc-dispatch-start') {
    const callId = event.data.subCallId;
    if (typeof callId !== 'string' || callId === '') return null;
    return { callId, args: event.data.arguments };
  }
  return null;
}

function nativeAskResultEvent(event) {
  if (event.type === 'tool/result') {
    if (!isObject(event.data) || !isObject(event.data.message)) return null;
    const callId = event.data.message.toolCallId;
    if (typeof callId !== 'string' || callId === '') return null;
    return {
      callId,
      isError: event.data.error !== undefined || event.data.message.isError === true,
      content: event.data.message.content,
    };
  }
  if (event.type === 'tool/ptc-dispatch') {
    if (!isObject(event.data) || event.data.name !== ASK_TOOL_NATIVE) return null;
    const callId = event.data.subCallId;
    if (typeof callId !== 'string' || callId === '') return null;
    return {
      callId,
      isError: event.data.isError === true || event.data.error !== undefined,
      content: event.data.content,
    };
  }
  return null;
}

function parseNativeAskResult(content) {
  if (!Array.isArray(content)) return null;
  const block = content.find(entry => isObject(entry) && entry.type === 'text' && typeof entry.text === 'string');
  if (block === undefined) return null;
  try {
    const parsed = JSON.parse(block.text);
    if (!isObject(parsed)) return null;
    if (parsed.pending === true) return { pending: true };
    return Array.isArray(parsed.answers) ? { answers: parsed.answers } : null;
  } catch {
    return null;
  }
}

function nativeReplyEvent(event) {
  if (event.type !== 'user/message' || !isObject(event.data)) return null;
  const source = event.data.source;
  if (!isObject(source) || source.kind !== 'user-question-reply') return null;
  const callId = typeof source.callId === 'string' && source.callId !== '' ? source.callId : null;
  if (callId === null) return null;
  if (!Array.isArray(event.data.content)) return null;
  const block = event.data.content.find(entry => isObject(entry) && entry.type === 'text' && typeof entry.text === 'string');
  if (block === undefined) return null;
  try {
    const parsed = JSON.parse(block.text);
    if (!isObject(parsed) || parsed.kind !== 'answer_to_pending_question') return null;
    if (parsed.tool !== ASK_TOOL_NATIVE || parsed.callId !== callId || !Array.isArray(parsed.answers)) return null;
    return { callId, answers: parsed.answers };
  } catch {
    return null;
  }
}

// ---- 投影折叠 --------------------------------------------------------------------------------

/** 纯函数：保留同一引用表示不关心该事件。 */
export function foldState(state, event) {
  if (!isObject(state) || !isObject(event)) return state;
  const context = phaseContextEvent(event);
  if (context !== null) {
    if (context.phase !== state.phase || context.workflowSeq !== state.workflowSeq) return state;
    const key = `${state.workflowSeq}:${state.phase}`;
    return state.contextKey === key ? state : { ...state, contextKey: key };
  }
  // 技能加载只记录“已加载”，不再触发门禁；门禁由界面开关（命令事件）触发。
  if (skillLoadedEvent(event)) {
    return state.skillLoaded === true ? state : { ...state, skillLoaded: true };
  }
  const switched = switchCommandEvent(event);
  if (switched === 'on') return state.active === true ? state : activate(state);
  if (switched === 'off') return state.active === false && state.phase === 'inactive' ? state : deactivate(state);
  if (event.type === 'compaction/end' && isObject(event.data) && event.data.error === undefined) {
    if (state.phase === 'inactive' && state.active !== true) return state;
    return state.contextKey === '' ? state : { ...state, contextKey: '' };
  }
  const nativeCall = nativeAskCallEvent(event);
  if (nativeCall !== null) {
    const pending = state.pendingCard;
    if (pending !== null && pending.nativeCallId === undefined && validateNativeAskStructure(pending.kind, nativeCall.args).length === 0) {
      return { ...state, pendingCard: { ...pending, nativeCallId: nativeCall.callId } };
    }
    return state;
  }
  const nativeResult = nativeAskResultEvent(event);
  if (nativeResult !== null) {
    const pending = state.pendingCard;
    if (pending === null || pending.nativeCallId === undefined || nativeResult.callId !== pending.nativeCallId) return state;
    if (nativeResult.isError) return { ...state, pendingCard: null };
    const parsed = parseNativeAskResult(nativeResult.content);
    if (parsed === null) return { ...state, pendingCard: null };
    if (parsed.pending === true) return state;
    return applyAnswers(state, pending, nativeAnswersToAnswers(pending.kind, parsed.answers));
  }
  const nativeReply = nativeReplyEvent(event);
  if (nativeReply !== null) {
    const pending = state.pendingCard;
    if (pending === null || pending.nativeCallId === undefined || nativeReply.callId !== pending.nativeCallId) return state;
    return applyAnswers(state, pending, nativeAnswersToAnswers(pending.kind, nativeReply.answers));
  }
  const call = gateCallEvent(event);
  if (call !== null) return applyAction(state, call.args, call.callId);
  if (event.type === LEDGER_EVENT) return foldCardEvent(state, event.data);
  return state;
}

function foldCardEvent(state, record) {
  if (!isObject(record) || record.v !== LEDGER_VERSION) return state;
  const pending = state.pendingCard;
  if (pending === null) return state;
  if (record.op === 'show') return foldShow(state, pending, record);
  if (record.op === 'phase') return foldPhase(state, pending, record);
  if (record.op === 'dismiss') return foldDismiss(state, pending, record);
  return state;
}

// op === show：只有与待确认卡同 id、kind === question 且问题结构满足当前卡片类型要求时才记录 shownRev。
function foldShow(state, pending, record) {
  if (record.id !== pending.id) return state;
  if (!Number.isSafeInteger(record.rev) || record.rev < 0) return state;
  const body = record.body;
  if (!isObject(body) || body.kind !== 'question') return state;
  if (validateCardStructure(pending.kind, body).length > 0) return state;
  if (pending.shownRev !== undefined && record.rev <= pending.shownRev) return state;
  return { ...state, pendingCard: { ...pending, shownRev: record.rev } };
}

function foldPhase(state, pending, record) {
  if (record.id !== pending.id) return state;
  if (record.phase === 'answered') {
    if (pending.shownRev === undefined || record.rev !== pending.shownRev) return state;
    const result = record.result;
    const answers = isObject(result) ? result.answers : undefined;
    if (!isObject(answers)) return state;
    return applyAnswers(state, pending, answers);
  }
  if (record.phase === 'unanswered') {
    if (pending.shownRev === undefined || record.rev !== pending.shownRev) return state;
    return { ...state, pendingCard: null };
  }
  return state;
}

function foldDismiss(state, pending, record) {
  if (record.id !== pending.id) return state;
  if (pending.shownRev === undefined || record.rev !== pending.shownRev) return state;
  return { ...state, pendingCard: null };
}

// 阶段推进只认与 pendingCard.id 和 shownRev 匹配的用户真实回答；revise 退回对应草稿阶段。
function applyAnswers(state, pending, answers) {
  const cleared = { ...state, pendingCard: null };
  switch (pending.kind) {
    case 'alignment':
      return Object.values(answers).some(answerHasContent) ? { ...cleared, phase: 'requirements_draft' } : cleared;
    case 'requirements_confirm':
      return { ...cleared, phase: answers.decision === 'pass' ? 'requirements_confirmed' : 'requirements_draft' };
    case 'design_confirm':
      return { ...cleared, phase: answers.decision === 'pass' ? 'design_confirmed' : 'requirements_confirmed' };
    case 'cancel':
      return answers.decision === 'pass' ? { ...cleared, active: false, phase: 'cancelled' } : cleared;
    default:
      return state;
  }
}

function answerHasContent(answer) {
  if (typeof answer === 'string') return answer.trim() !== '';
  if (Array.isArray(answer)) return answer.some(item => typeof item === 'string' && item.trim() !== '');
  if (isObject(answer) && typeof answer.custom === 'string') return answer.custom.trim() !== '';
  return false;
}

// ---- workflow_gate 动作 ----------------------------------------------------------------------

function cardIdFor(state, kind, cardSeq) {
  const id = `ewf-${state.workflowSeq}-${kind}-${cardSeq}`;
  return id.length > MAX_CARD_ID ? id.slice(0, MAX_CARD_ID) : id;
}

function issueCard(state, kind) {
  const cardSeq = state.cardSeq + 1;
  return { cardSeq, pendingCard: { id: cardIdFor(state, kind, cardSeq), kind } };
}

/**
 * 应用一个 workflow_gate 动作：合法动作返回新状态并记录 lastAction；
 * 不合法动作返回原状态引用（不推进、不抛错，由工具执行时抛错）。
 */
export function applyAction(state, args, callId) {
  if (!isObject(state) || !isObject(args) || typeof args.action !== 'string') return state;
  if (typeof callId !== 'string' || callId === '') return state;
  const action = args.action;
  const accept = nextState => ({ ...nextState, lastAction: { callId, action } });
  switch (action) {
    case 'status':
      return accept(state);
    case 'begin':
      return beginAction(state, args, accept);
    case 'request_alignment':
      return requestAlignment(state, accept);
    case 'request_requirements_confirm':
      return requestConfirm(state, 'requirements_confirm', 'requirements_draft', accept);
    case 'request_design_confirm':
      return requestConfirm(state, 'design_confirm', 'requirements_confirmed', accept);
    case 'request_cancel':
      return requestCancel(state, accept);
    case 'finish':
      return finishAction(state, accept);
    default:
      return state;
  }
}

function beginAction(state, args, accept) {
  if (state.active !== true || state.phase !== 'alignment') return state;
  const topic = typeof args.topic === 'string' ? args.topic : '';
  if (!isValidTopic(topic)) return state;
  if (state.topic !== '' && state.topic !== topic) return state;
  // 重复 begin：topic 相同且当前卡已经是 alignment 卡时幂等返回同一张卡。
  if (state.topic === topic && state.pendingCard !== null && state.pendingCard.kind === 'alignment') {
    return accept(state);
  }
  const card = issueCard(state, 'alignment');
  return accept({ ...state, topic, cardSeq: card.cardSeq, pendingCard: card.pendingCard });
}

function requestAlignment(state, accept) {
  if (state.phase !== 'alignment' || state.topic === '' || state.pendingCard !== null) return state;
  const card = issueCard(state, 'alignment');
  return accept({ ...state, cardSeq: card.cardSeq, pendingCard: card.pendingCard });
}

function requestConfirm(state, kind, phase, accept) {
  if (state.phase !== phase || state.pendingCard !== null) return state;
  const card = issueCard(state, kind);
  return accept({ ...state, cardSeq: card.cardSeq, pendingCard: card.pendingCard });
}

function requestCancel(state, accept) {
  if (state.active !== true || state.pendingCard !== null) return state;
  const card = issueCard(state, 'cancel');
  return accept({ ...state, cardSeq: card.cardSeq, pendingCard: card.pendingCard });
}

function finishAction(state, accept) {
  if (state.phase !== 'design_confirmed') return state;
  return accept({ ...state, phase: 'completed', pendingCard: null });
}

// ---- 阶段描述 --------------------------------------------------------------------------------

/** 当前阶段的名称、允许范围与应完成的下一步（供工具返回与守卫拒绝文案使用）。 */
export function describePhase(state, options = {}) {
  const phase = isObject(state) && PHASES.includes(state.phase) ? state.phase : 'inactive';
  const pending = isObject(state) && isObject(state.pendingCard) ? state.pendingCard : null;
  const askTool = options?.askTool === ASK_TOOL_NATIVE ? ASK_TOOL_NATIVE : ASK_TOOL_DEEP_PTC;
  const pendingHint = pending === null ? null : (askTool === ASK_TOOL_NATIVE
    ? `待确认问题（${pending.kind}）：请调用 ask_user_question 使用 workflow_gate 返回的模板并等待用户回答；不要自行声明确认`
    : `已申请卡片 ${pending.id}（${pending.kind}）：请调用 ask_user 发送该卡片（id 必须为 ${pending.id}），然后等待用户回答；不要自行声明确认`);
  switch (phase) {
    case 'alignment':
      return {
        phase,
        label: PHASE_LABELS[phase],
        allowed: '只读调查与提问（不写任何文件，不派发子代理与团队任务）',
        next: pendingHint ?? `调用 workflow_gate begin（topic）申请需求对齐卡，再用 ${askTool} 发送并等待用户回答`,
      };
    case 'requirements_draft':
      return {
        phase,
        label: PHASE_LABELS[phase],
        allowed: '仅允许写入工作流文档目录内的非 design- 文件（不派发子代理与团队任务）',
        next: pendingHint ?? `完成需求规格说明后调用 workflow_gate request_requirements_confirm，再用 ${askTool} 发送确认卡并等待用户确认`,
      };
    case 'requirements_confirmed':
      return {
        phase,
        label: PHASE_LABELS[phase],
        allowed: '仅允许写入工作流文档目录内的文件（需求与设计/实现文档；不派发子代理与团队任务）',
        next: pendingHint ?? `完成设计/实现说明后调用 workflow_gate request_design_confirm，再用 ${askTool} 发送确认卡并等待用户确认`,
      };
    case 'design_confirmed':
      return {
        phase,
        label: PHASE_LABELS[phase],
        allowed: '全部工具放行（可落地实施）',
        next: pendingHint ?? '可以落地实施；完成后调用 workflow_gate finish 标记工作流完成（开关保持开启，由用户关闭）',
      };
    case 'completed':
      return { phase, label: PHASE_LABELS[phase], allowed: '全部工具放行（无门禁拦截）', next: '工作流已完成；等待用户关闭界面开关，或由用户重新打开开关开启新工作流' };
    case 'cancelled':
      return { phase, label: PHASE_LABELS[phase], allowed: '全部工具放行（无门禁拦截）', next: '工作流已取消；如需开始新工作流，由用户重新打开开关' };
    case 'inactive':
    default:
      return {
        phase: 'inactive',
        label: PHASE_LABELS.inactive,
        allowed: '不受门禁限制',
        next: '打开会话界面上的“工程化工作流”开关（或执行 /workflow-gate on）后门禁激活并加载 engineering-workflow 技能',
      };
  }
}

// ---- 投影线视图（供客户端开关读取） ------------------------------------------------------------

/** 客户端投影视图：只暴露开关与阶段信息，保持纯 JSON。 */
export function gateView(state) {
  const info = describePhase(state);
  return {
    active: state.active === true,
    phase: info.phase,
    phaseLabel: info.label,
    skillLoaded: state.skillLoaded === true,
  };
}

export function parseGateView(value) {
  if (!isObject(value)) throw new Error('Invalid engineering workflow gate view: expected an object');
  if (typeof value.active !== 'boolean') throw new Error('Invalid engineering workflow gate view: active must be a boolean');
  if (!PHASES.includes(value.phase)) throw new Error('Invalid engineering workflow gate view: unknown phase');
  if (typeof value.phaseLabel !== 'string') throw new Error('Invalid engineering workflow gate view: phaseLabel must be a string');
  if (typeof value.skillLoaded !== 'boolean') throw new Error('Invalid engineering workflow gate view: skillLoaded must be a boolean');
  return value;
}

// ---- 卡片结构校验 ----------------------------------------------------------------------------

/**
 * 校验 ask_user 参数或 Deep PTC show 事件里的卡片体是否满足卡片类型要求，返回问题列表（空数组表示通过）。
 * alignment：title 非空、至少 1 题；每题至少 2 个 options 且给出 recommended，带 value 时 recommended 必须命中某个 value。
 * requirements_confirm / design_confirm / cancel：必须包含 id === decision 的单选问题，选项值含 pass 与 revise，
 * recommended 分别为 pass / pass / revise。
 */
export function validateCardStructure(kind, card) {
  const issues = [];
  if (!isObject(card)) return ['卡片参数必须是对象'];
  const questions = Array.isArray(card.questions) ? card.questions : [];
  if (kind === 'alignment') {
    const title = typeof card.title === 'string' ? card.title.trim() : '';
    if (title === '') issues.push('title 必填且不能为空');
    if (questions.length < 1) issues.push('questions 至少需要 1 题');
    questions.forEach((question, index) => {
      if (!isObject(question)) {
        issues.push(`questions[${index}] 必须是对象`);
        return;
      }
      const values = optionValues(question.options);
      if (values.length < 2) issues.push(`questions[${index}].options 至少需要 2 个可选项`);
      const recommended = recommendedValues(question.recommended);
      if (recommended.length === 0) issues.push(`questions[${index}].recommended 必须给出推荐项`);
      else if (!recommended.every(value => values.includes(value))) {
        issues.push(`questions[${index}].recommended 必须是某个选项的 value（可选：${values.join('、') || '无'}）`);
      }
    });
  } else if (kind === 'requirements_confirm' || kind === 'design_confirm' || kind === 'cancel') {
    const decision = questions.find(question => isObject(question) && question.id === 'decision');
    if (decision === undefined) {
      issues.push("questions 必须包含 id 为 'decision' 的单选问题");
    } else {
      const type = decision.type === undefined ? (decision.options === undefined ? 'text' : 'single') : decision.type;
      if (type !== 'single') issues.push('questions.decision 必须是单选（type 为 single）');
      const values = optionValues(decision.options);
      for (const value of ['pass', 'revise']) {
        if (!values.includes(value)) issues.push(`questions.decision.options 缺少选项值 ${value}`);
      }
      const expected = kind === 'cancel' ? 'revise' : 'pass';
      const recommended = recommendedValues(decision.recommended);
      if (recommended.length !== 1 || recommended[0] !== expected) {
        issues.push(`questions.decision.recommended 必须是 ${expected}`);
      }
    }
  } else {
    issues.push(`未知的卡片类型 ${JSON.stringify(kind)}`);
  }
  return issues;
}

/**
 * 校验 DSH 原生 ask_user_question 参数（questions 数组）。
 * alignment：至少 1 题，id 唯一且 question 非空；options 若提供则每项 label 非空。
 * requirements_confirm / design_confirm / cancel：必须包含 id === 'decision' 的单选问题，
 * 选项 label 分别带 pass 与 revise 标记（如“确认通过 (pass)”“需要修改 (revise)”）。
 */
export function validateNativeAskStructure(kind, card) {
  const issues = [];
  if (!isObject(card)) return ['卡片参数必须是对象'];
  const questions = Array.isArray(card.questions) ? card.questions : [];
  if (questions.length < 1) return ['questions 至少需要 1 题'];
  const ids = new Set();
  questions.forEach((question, index) => {
    if (!isObject(question)) {
      issues.push(`questions[${index}] 必须是对象`);
      return;
    }
    const id = typeof question.id === 'string' ? question.id.trim() : '';
    if (id === '') issues.push(`questions[${index}].id 必填`);
    else if (ids.has(id)) issues.push(`questions[${index}].id 不能重复：${id}`);
    else ids.add(id);
    if (typeof question.question !== 'string' || question.question.trim() === '') issues.push(`questions[${index}].question 必填`);
    if (question.options !== undefined) {
      if (!Array.isArray(question.options) || question.options.length === 0) {
        issues.push(`questions[${index}].options 必须是非空数组`);
      } else {
        question.options.forEach((option, optionIndex) => {
          if (!isObject(option) || typeof option.label !== 'string' || option.label.trim() === '') {
            issues.push(`questions[${index}].options[${optionIndex}].label 必填`);
          }
        });
      }
    }
    if (question.multi_select !== undefined && typeof question.multi_select !== 'boolean') {
      issues.push(`questions[${index}].multi_select 必须是布尔值`);
    }
  });
  if (kind === 'requirements_confirm' || kind === 'design_confirm' || kind === 'cancel') {
    const decision = questions.find(question => isObject(question) && question.id === 'decision');
    if (decision === undefined) {
      issues.push("questions 必须包含 id 为 'decision' 的问题");
    } else {
      if (decision.multi_select === true) issues.push('questions.decision 不能多选');
      const labels = Array.isArray(decision.options)
        ? decision.options.map(option => isObject(option) && typeof option.label === 'string' ? option.label : '')
        : [];
      const passIndex = labels.findIndex(label => /\bpass\b/i.test(label));
      const reviseIndex = labels.findIndex(label => /\brevise\b/i.test(label));
      if (passIndex === -1) issues.push('questions.decision.options 缺少带 pass 标记的选项');
      if (reviseIndex === -1) issues.push('questions.decision.options 缺少带 revise 标记的选项');
      if (passIndex !== -1 && reviseIndex !== -1) {
        if (kind === 'cancel' && reviseIndex > passIndex) {
          issues.push('questions.decision.options 必须把带 revise 标记的推荐项放在前面');
        } else if (kind !== 'cancel' && passIndex > reviseIndex) {
          issues.push('questions.decision.options 必须把带 pass 标记的推荐项放在前面');
        }
      }
    }
  } else if (kind !== 'alignment') {
    issues.push(`未知的卡片类型 ${JSON.stringify(kind)}`);
  }
  return issues;
}

/** 把原生答案批 [{ id, selected:[label], custom? }] 转换为内部 answers 对象。 */
export function nativeAnswersToAnswers(kind, batch) {
  if (!Array.isArray(batch)) return {};
  const answers = {};
  for (const item of batch) {
    if (!isObject(item) || typeof item.id !== 'string' || item.id === '') continue;
    const selected = Array.isArray(item.selected)
      ? item.selected.filter(label => typeof label === 'string' && label.trim() !== '')
      : [];
    const custom = typeof item.custom === 'string' && item.custom.trim() !== '' ? item.custom : '';
    if (item.id === 'decision' && (kind === 'requirements_confirm' || kind === 'design_confirm' || kind === 'cancel')) {
      const text = [...selected, custom].join(' ');
      if (/\brevise\b/i.test(text)) answers.decision = 'revise';
      else if (/\bpass\b/i.test(text)) answers.decision = 'pass';
      else answers.decision = '';
    } else {
      answers[item.id] = selected.length > 0 ? selected : custom;
    }
  }
  return answers;
}

// 选项值：与深 PTC 规则一致，未给 value 时按位置取 o1、o2…
function optionValues(options) {
  if (!Array.isArray(options)) return [];
  return options.map((option, index) => {
    const raw = isObject(option) ? option.value : undefined;
    if (raw === undefined) return `o${index + 1}`;
    return typeof raw === 'string' ? raw : '';
  });
}

function recommendedValues(recommended) {
  if (typeof recommended === 'string') return recommended === '' ? [] : [recommended];
  if (Array.isArray(recommended)) return recommended.filter(item => typeof item === 'string' && item !== '');
  return [];
}

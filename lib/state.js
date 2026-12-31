// engineering-workflow 门禁的纯状态机：状态结构、投影折叠、workflow_gate 动作与阶段描述。
// 不导入 DSH 内部包，不读写文件系统；只依赖插件自身模块 ./paths.js。

import { isValidTopic } from './paths.js';
import { readTimeoutConfig } from './config.js';

export const PROJECTION_KEY = 'engineeringWorkflowGate';
export const STATE_VERSION = 5;

export const PHASES = Object.freeze([
  'inactive',
  'alignment',
  'requirements_draft',
  'requirements_confirmed',
  'design_draft',
  'coding',
  'reviewing',
  'acceptance',
  'cancelled',
]);

// 可被用户取消命令中断的阶段（取消时记录到 beforeCancel）。
const CANCELLABLE_PHASES = Object.freeze([
  'alignment',
  'requirements_draft',
  'requirements_confirmed',
  'design_draft',
  'coding',
  'reviewing',
  'acceptance',
]);

export const CARD_KINDS = Object.freeze(['alignment', 'requirements_confirm', 'design_confirm']);

export const ACTIONS = Object.freeze([
  'status',
  'begin',
  'request_alignment',
  'request_requirements_confirm',
  'request_design_confirm',
  'advance',
  'rework',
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
  design_draft: '设计/实现说明草稿',
  coding: '编码中',
  reviewing: '代码审查',
  acceptance: '最终验收',
  cancelled: '工作流已取消',
});

// 阶段（UI 流程图/阶段上下文）固定顺序与名称；设计/编码/审核可按 trim 裁剪，需求与验收始终启用。
export const STAGE_IDS = Object.freeze(['requirements', 'design', 'coding', 'review', 'acceptance']);
export const STAGE_LABELS = Object.freeze({
  requirements: '需求阶段',
  design: '设计阶段',
  coding: '编码阶段',
  review: '审核阶段',
  acceptance: '验收阶段',
});
const TRIM_KEYS = Object.freeze({ design: 'design', coding: 'coding', review: 'review' });
const PHASE_STAGE = Object.freeze({
  alignment: 'requirements',
  requirements_draft: 'requirements',
  requirements_confirmed: 'requirements',
  design_draft: 'design',
  coding: 'coding',
  reviewing: 'review',
  acceptance: 'acceptance',
});
const STAGE_STATUSES = Object.freeze(['completed', 'current', 'pending']);
const DEFAULT_TRIM = Object.freeze({ design: true, coding: true, review: true });

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function trimEnabled(trim, key) {
  return isObject(trim) ? trim[key] !== false : true;
}

/** 启用阶段 ID 列表（固定顺序，需求与验收始终启用）。 */
export function enabledStageIds(trim) {
  return STAGE_IDS.filter(id => {
    const key = TRIM_KEYS[id];
    return key === undefined || trimEnabled(trim, key);
  });
}

function stageOfPhase(phase) {
  return typeof phase === 'string' && Object.prototype.hasOwnProperty.call(PHASE_STAGE, phase) ? PHASE_STAGE[phase] : null;
}

/** 阶段配置摘要（阶段上下文消息使用）：按固定阶段顺序列出启用与裁剪项。 */
export function stageConfigSummary(trim) {
  const enabled = enabledStageIds(trim);
  const trimmed = STAGE_IDS.filter(id => !enabled.includes(id));
  const enabledText = enabled.map(id => STAGE_LABELS[id]).join('、') || '无';
  const trimmedText = trimmed.map(id => STAGE_LABELS[id]).join('、') || '无';
  return `阶段配置：已启用 ${enabledText}；已裁剪 ${trimmedText}。`;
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
    trim: { design: true, coding: true, review: true },
    beforeCancel: null,
  };
}

/** 校验持久化的投影状态（DSH 只调用 parse）；不合法时抛错。 */
export function parseState(value) {
  if (!isObject(value) || value.v !== STATE_VERSION) {
    throw new Error('Invalid engineering workflow gate state: expected v 5');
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
  if (!isObject(value.trim) || typeof value.trim.design !== 'boolean' || typeof value.trim.coding !== 'boolean' || typeof value.trim.review !== 'boolean') {
    throw new Error('Invalid engineering workflow gate state: trim.design/coding/review must be booleans');
  }
  if (value.beforeCancel !== null && !CANCELLABLE_PHASES.includes(value.beforeCancel)) {
    throw new Error(`Invalid engineering workflow gate state: invalid beforeCancel ${JSON.stringify(value.beforeCancel)}`);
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
    if (card.nativeRecommended !== undefined) {
      if (!isObject(card.nativeRecommended)) {
        throw new Error('Invalid engineering workflow gate state: pendingCard.nativeRecommended must be an object');
      }
      for (const answer of Object.values(card.nativeRecommended)) {
        if (!Array.isArray(answer) || answer.some(item => typeof item !== 'string')) {
          throw new Error('Invalid engineering workflow gate state: pendingCard.nativeRecommended values must be string arrays');
        }
      }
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
    beforeCancel: null,
  };
}

// 关闭开关：解除门禁并回到未激活；已加载的技能内容留在会话历史里，不在此处裁剪。
function deactivate(state) {
  return { ...state, active: false, phase: 'inactive', pendingCard: null, beforeCancel: null };
}

/** 解析 /workflow-gate 原始输入：on | off | cancel | trim <design|coding|review>=<on|off>。 */
export function parseGateCommand(rawInput) {
  if (typeof rawInput !== 'string') return null;
  const tokens = rawInput.trim().toLowerCase().split(/\s+/).filter(token => token !== '');
  if (tokens.length === 0) return null;
  if (tokens.length === 1) {
    if (tokens[0] === 'on') return { type: 'on' };
    if (tokens[0] === 'off') return { type: 'off' };
    if (tokens[0] === 'cancel') return { type: 'cancel' };
    return null;
  }
  if (tokens[0] !== 'trim') return null;
  const changes = {};
  for (const token of tokens.slice(1)) {
    const match = /^(design|coding|review)=(on|off)$/.exec(token);
    if (match === null) return null;
    const key = match[1];
    const value = match[2] === 'on';
    if (Object.prototype.hasOwnProperty.call(changes, key) && changes[key] !== value) return null;
    changes[key] = value;
  }
  if (Object.keys(changes).length === 0) return null;
  return { type: 'trim', changes };
}

// 命令事件：/workflow-gate on|off|cancel|trim ...，args 是 command/run 记录的原始输入（含分隔空白）。
function switchCommandEvent(event) {
  if (event.type !== 'command/run') return null;
  if (!isObject(event.data) || event.data.name !== GATE_COMMAND_NAME) return null;
  if (typeof event.data.args !== 'string') return null;
  return parseGateCommand(event.data.args);
}

// 用户取消命令：关闭开关并停在 cancelled，记录取消前阶段用于 UI 保留进度颜色。
function cancelCommand(state) {
  if (state.active !== true) return state;
  if (!CANCELLABLE_PHASES.includes(state.phase)) return state;
  return { ...state, active: false, phase: 'cancelled', pendingCard: null, beforeCancel: state.phase };
}

// 裁剪配置命令：仅工作流未开启（含已取消/关闭开关）时可改；无变化时返回原引用。
function trimCommand(state, changes) {
  if (state.active === true) return state;
  const source = isObject(state.trim) ? state.trim : DEFAULT_TRIM;
  const current = { design: source.design !== false, coding: source.coding !== false, review: source.review !== false };
  const next = { ...current, ...changes };
  if (isObject(state.trim) && next.design === source.design && next.coding === source.coding && next.review === source.review) return state;
  return { ...state, trim: next };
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

// 原生问题选项 label 中的推荐标记：支持 (Recommended)、（推荐）、(推荐) 等中英文括号组合，忽略大小写与括号内空白。
const RECOMMENDED_OPTION_LABEL = /[(（]\s*(?:recommended|推荐)\s*[)）]/i;

/**
 * 根据原生 ask_user_question 参数推导超时 recommend 行为下自动执行的推荐答案：
 * 确认卡按 pass 处理；对齐卡逐题取排在第一位且 label 带推荐标记的选项，否则记录空数组表示跳过。
 */
export function recommendedNativeAnswers(kind, args) {
  if (kind === 'requirements_confirm' || kind === 'design_confirm') return { decision: 'pass' };
  if (kind !== 'alignment') return {};
  const questions = isObject(args) && Array.isArray(args.questions) ? args.questions : [];
  const answers = {};
  for (const question of questions) {
    if (!isObject(question) || typeof question.id !== 'string' || question.id.trim() === '') continue;
    if (Object.prototype.hasOwnProperty.call(answers, question.id)) continue;
    const options = Array.isArray(question.options) ? question.options : [];
    const first = options.length > 0 && isObject(options[0]) && typeof options[0].label === 'string' ? options[0].label : '';
    answers[question.id] = first !== '' && RECOMMENDED_OPTION_LABEL.test(first) ? [first] : [];
  }
  return answers;
}

// ---- 投影折叠 --------------------------------------------------------------------------------

/** 纯函数：保留同一引用表示不关心该事件。 */
export function foldState(state, event, options = {}) {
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
  if (switched !== null) {
    if (switched.type === 'on') return state.active === true ? state : activate(state);
    if (switched.type === 'off') {
      const alreadyInactive = state.active === false && state.phase === 'inactive' && state.beforeCancel === null;
      return alreadyInactive ? state : deactivate(state);
    }
    if (switched.type === 'cancel') return cancelCommand(state);
    if (switched.type === 'trim') return trimCommand(state, switched.changes);
  }
  if (event.type === 'compaction/end' && isObject(event.data) && event.data.error === undefined) {
    if (state.phase === 'inactive' && state.active !== true) return state;
    return state.contextKey === '' ? state : { ...state, contextKey: '' };
  }
  const nativeCall = nativeAskCallEvent(event);
  if (nativeCall !== null) {
    const pending = state.pendingCard;
    if (pending !== null && pending.nativeCallId === undefined && validateNativeAskStructure(pending.kind, nativeCall.args).length === 0) {
      const nativeRecommended = recommendedNativeAnswers(pending.kind, nativeCall.args);
      return { ...state, pendingCard: { ...pending, nativeCallId: nativeCall.callId, nativeRecommended } };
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
    if (parsed.pending === true) {
      const timeoutConfig = readTimeoutConfig(options?.timeoutConfig);
      if (timeoutConfig.timeoutEnabled === true && timeoutConfig.timeoutBehavior === 'recommend' && isObject(pending.nativeRecommended)) {
        // recommend 行为：超时后按推荐答案自动执行并清除待确认卡，后续晚答因卡片已清空被忽略。
        return applyAnswers(state, pending, pending.nativeRecommended);
      }
      return state;
    }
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
      return { ...cleared, phase: answers.decision === 'pass' ? nextAfterRequirements(state.trim) : 'requirements_draft' };
    case 'design_confirm':
      return { ...cleared, phase: answers.decision === 'pass' ? nextAfterDesign(state.trim) : 'design_draft' };
    default:
      return state;
  }
}

// 需求确认通过后按启用阶段取下一阶段（自动跳过裁剪阶段）。
function nextAfterRequirements(trim) {
  if (trimEnabled(trim, 'design')) return 'design_draft';
  if (trimEnabled(trim, 'coding')) return 'coding';
  if (trimEnabled(trim, 'review')) return 'reviewing';
  return 'acceptance';
}

// 设计确认通过后按启用阶段取下一阶段（自动跳过裁剪阶段）。
function nextAfterDesign(trim) {
  if (trimEnabled(trim, 'coding')) return 'coding';
  if (trimEnabled(trim, 'review')) return 'reviewing';
  return 'acceptance';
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
      return requestConfirm(state, 'design_confirm', 'design_draft', accept);
    case 'advance':
      return advanceAction(state, accept);
    case 'rework':
      return reworkAction(state, accept);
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

// 编码/审核完成后由主代理调用 advance 推进到下一启用阶段（审核裁剪时编码直接进入验收）。
function advanceAction(state, accept) {
  if (state.pendingCard !== null) return state;
  if (state.phase === 'coding') {
    return accept({ ...state, phase: trimEnabled(state.trim, 'review') ? 'reviewing' : 'acceptance' });
  }
  if (state.phase === 'reviewing') return accept({ ...state, phase: 'acceptance' });
  return state;
}

// 审核或验收不通过：编码阶段启用时退回 coding；编码已裁剪时不跳回已裁剪阶段，留在/退回仍启用的阶段重试。
function reworkAction(state, accept) {
  if (state.pendingCard !== null) return state;
  if (state.phase === 'reviewing') {
    return accept({ ...state, phase: trimEnabled(state.trim, 'coding') ? 'coding' : 'reviewing', pendingCard: null });
  }
  if (state.phase === 'acceptance') {
    const next = trimEnabled(state.trim, 'coding') ? 'coding' : (trimEnabled(state.trim, 'review') ? 'reviewing' : 'acceptance');
    return accept({ ...state, phase: next, pendingCard: null });
  }
  return state;
}

// 验收完成后自动进入新一轮需求对齐（保持开关开启、workflowSeq+1），保留本次 finish 的 lastAction 供执行校验。
function finishAction(state, accept) {
  if (state.phase !== 'acceptance' || state.pendingCard !== null) return state;
  return accept(activate(state));
}

// ---- 阶段描述 --------------------------------------------------------------------------------

/** 当前阶段的名称、允许范围与应完成的下一步（供工具返回与守卫拒绝文案使用）。 */
export function describePhase(state, options = {}) {
  const phase = isObject(state) && PHASES.includes(state.phase) ? state.phase : 'inactive';
  const pending = isObject(state) && isObject(state.pendingCard) ? state.pendingCard : null;
  const trim = isObject(state) ? state.trim : undefined;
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
        allowed: '仅允许写入工作流文档目录内的文件（不派发子代理与团队任务）',
        // 保留的合法阶段常量：正常确认流程按启用阶段直接进入下一阶段，不再停留在此；避免指引非法动作。
        next: pendingHint ?? '需求规格已确认；正常流程会按启用阶段直接进入下一阶段（design_draft/coding/reviewing/acceptance），若仍停留在此阶段请调用 workflow_gate status 查询状态并按返回的 next 处理',
      };
    case 'design_draft':
      return {
        phase,
        label: PHASE_LABELS[phase],
        allowed: '仅允许写入工作流文档目录内的文件（设计/实现说明；不派发子代理与团队任务）',
        next: pendingHint ?? `完成设计/实现说明（按模块划分，可能为多份 design-<topic>-NN.md，小功能可一份）后调用 workflow_gate request_design_confirm，再用 ${askTool} 发送确认卡并等待用户确认`,
      };
    case 'coding':
      return {
        phase,
        label: PHASE_LABELS[phase],
        allowed: '全部工具放行（可派发子代理与团队任务、落地实施）',
        next: pendingHint ?? `完成编码并产出 coding-<topic>.md 后调用 workflow_gate advance 推进到下一阶段（${trimEnabled(trim, 'review') ? '审核启用时进入 reviewing 阶段' : '审核已裁剪，直接进入 acceptance 阶段'}）`,
      };
    case 'reviewing':
      return {
        phase,
        label: PHASE_LABELS[phase],
        allowed: '全部工具放行（可派发独立子智能体审查）',
        next: pendingHint ?? '审核通过并产出 review-<topic>.md 后调用 workflow_gate advance 进入验收阶段（acceptance）；审核不通过时调用 workflow_gate rework 退回实现阶段修订重试',
      };
    case 'acceptance':
      return {
        phase,
        label: PHASE_LABELS[phase],
        allowed: '全部工具放行（完成独立核验与验收报告）',
        next: pendingHint ?? '验收通过并产出 verification-<topic>.md 后调用 workflow_gate finish 完成本轮工作流（完成后自动进入新一轮需求对齐）；验收不通过时调用 workflow_gate rework 退回实现阶段修订重试',
      };
    case 'cancelled':
      return { phase, label: PHASE_LABELS[phase], allowed: '全部工具放行（无门禁拦截）', next: '工作流已取消；如需开始新工作流，由用户重新打开开关' };
    case 'inactive':
    default:
      return {
        phase: 'inactive',
        label: PHASE_LABELS.inactive,
        allowed: '不受门禁限制',
        next: '打开会话界面上的“工程化”开关（或执行 /workflow-gate on）后门禁激活并加载 engineering-workflow 技能',
      };
  }
}

// ---- 投影线视图（供客户端开关读取） ------------------------------------------------------------

/** 客户端投影视图：开关、阶段、裁剪配置与阶段流程图状态，保持纯 JSON。 */
export function gateView(state) {
  const info = describePhase(state);
  const source = isObject(state) && isObject(state.trim) ? state.trim : DEFAULT_TRIM;
  const trim = { design: source.design !== false, coding: source.coding !== false, review: source.review !== false };
  let currentStage = null;
  if (isObject(state)) {
    if (info.phase === 'cancelled') currentStage = stageOfPhase(state.beforeCancel);
    else if (info.phase !== 'inactive') currentStage = stageOfPhase(info.phase);
  }
  const currentIndex = currentStage === null ? -1 : STAGE_IDS.indexOf(currentStage);
  const stages = enabledStageIds(trim).map(id => {
    const index = STAGE_IDS.indexOf(id);
    let status = 'pending';
    if (currentIndex >= 0) {
      if (index < currentIndex) status = 'completed';
      else if (index === currentIndex) status = 'current';
    }
    return { id, status };
  });
  return {
    active: isObject(state) && state.active === true,
    phase: info.phase,
    phaseLabel: info.label,
    skillLoaded: isObject(state) && state.skillLoaded === true,
    topic: isObject(state) && typeof state.topic === 'string' ? state.topic : '',
    workflowSeq: isObject(state) && Number.isSafeInteger(state.workflowSeq) ? state.workflowSeq : 0,
    trim,
    stages,
  };
}

export function parseGateView(value) {
  if (!isObject(value)) throw new Error('Invalid engineering workflow gate view: expected an object');
  if (typeof value.active !== 'boolean') throw new Error('Invalid engineering workflow gate view: active must be a boolean');
  if (!PHASES.includes(value.phase)) throw new Error('Invalid engineering workflow gate view: unknown phase');
  if (typeof value.phaseLabel !== 'string') throw new Error('Invalid engineering workflow gate view: phaseLabel must be a string');
  if (typeof value.skillLoaded !== 'boolean') throw new Error('Invalid engineering workflow gate view: skillLoaded must be a boolean');
  if (typeof value.topic !== 'string') throw new Error('Invalid engineering workflow gate view: topic must be a string');
  if (!Number.isSafeInteger(value.workflowSeq) || value.workflowSeq < 0) {
    throw new Error('Invalid engineering workflow gate view: workflowSeq must be a non-negative integer');
  }
  if (!isObject(value.trim) || typeof value.trim.design !== 'boolean' || typeof value.trim.coding !== 'boolean' || typeof value.trim.review !== 'boolean') {
    throw new Error('Invalid engineering workflow gate view: trim.design/coding/review must be booleans');
  }
  if (!Array.isArray(value.stages)) throw new Error('Invalid engineering workflow gate view: stages must be an array');
  const allowed = enabledStageIds(value.trim);
  const seen = new Set();
  for (const stage of value.stages) {
    if (!isObject(stage) || !STAGE_IDS.includes(stage.id)) throw new Error('Invalid engineering workflow gate view: invalid stage id');
    if (!allowed.includes(stage.id)) throw new Error('Invalid engineering workflow gate view: disabled stage must not be present');
    if (seen.has(stage.id)) throw new Error('Invalid engineering workflow gate view: duplicate stage id');
    if (!STAGE_STATUSES.includes(stage.status)) throw new Error('Invalid engineering workflow gate view: invalid stage status');
    seen.add(stage.id);
  }
  return value;
}

// ---- 卡片结构校验 ----------------------------------------------------------------------------

/**
 * 校验 ask_user 参数或 Deep PTC show 事件里的卡片体是否满足卡片类型要求，返回问题列表（空数组表示通过）。
 * alignment：title 非空、至少 1 题；每题至少 2 个 options 且给出 recommended，带 value 时 recommended 必须命中某个 value。
 * requirements_confirm / design_confirm：必须包含 id === decision 的单选问题，选项值含 pass 与 revise，
 * recommended 必须为 pass（推荐项在前）。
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
  } else if (kind === 'requirements_confirm' || kind === 'design_confirm') {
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
      const recommended = recommendedValues(decision.recommended);
      if (recommended.length !== 1 || recommended[0] !== 'pass') {
        issues.push('questions.decision.recommended 必须是 pass');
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
 * requirements_confirm / design_confirm：必须包含 id === 'decision' 的单选问题，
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
  if (kind === 'requirements_confirm' || kind === 'design_confirm') {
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
      if (passIndex !== -1 && reviseIndex !== -1 && passIndex > reviseIndex) {
        issues.push('questions.decision.options 必须把带 pass 标记的推荐项放在前面');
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
    if (item.id === 'decision' && (kind === 'requirements_confirm' || kind === 'design_confirm')) {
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

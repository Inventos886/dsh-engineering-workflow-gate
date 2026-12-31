// 门禁守卫：按会话投影阶段拦截落地实施类工具、越界写入与不合规的阶段提问卡。
// 同步纯函数：不读写文件系统，不导入 DSH 内部包。

import path from 'node:path';
import { isInsideDirectory, isValidTopic, normalizeTargetPath, resolveCwd, workflowDir } from './paths.js';
import { DEFAULT_TIMEOUT_CONFIG, readTimeoutConfig } from './config.js';
import {
  ASK_TOOL_DEEP_PTC, ASK_TOOL_NATIVE, PHASES, describePhase, validateCardStructure, validateNativeAskStructure,
} from './state.js';

export const GATE_ERROR_NAME = 'EngineeringWorkflowGateError';
export const GATE_DENIED_CODE = 'EWF_GATE_DENIED';

export const GATED_PHASES = Object.freeze(['alignment', 'requirements_draft', 'requirements_confirmed', 'design_draft']);

const SUBAGENT_TOOLS = new Set(['subagent', 'subagent_fork']);
const TEAM_TASK_TOOLS = new Set(['team_task_create', 'team_task_update']);
const FILE_WRITE_TOOLS = new Set(['write', 'edit']);
const PATCH_TOOL = 'apply_patch';
const ASK_USER_TOOL = 'ask_user';
const PATCH_HEADER_MARKERS = Object.freeze([
  '*** Add File:',
  '*** Update File:',
  '*** Delete File:',
  '*** Move to:',
]);

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function deny(reason) {
  return { reason, info: { name: GATE_ERROR_NAME, code: GATE_DENIED_CODE } };
}

function sessionOf(exec) {
  return isObject(exec.agent) ? exec.agent.session : undefined;
}

function phaseName(state, askTool) {
  return `当前阶段 ${state.phase}（${describePhase(state, { askTool }).label}）`;
}

function resolveAskToolFor(exec, options) {
  try {
    const tool = typeof options?.askToolFor === 'function' ? options.askToolFor(exec.agent) : ASK_TOOL_DEEP_PTC;
    return tool === ASK_TOOL_NATIVE ? ASK_TOOL_NATIVE : ASK_TOOL_DEEP_PTC;
  } catch {
    return ASK_TOOL_DEEP_PTC;
  }
}

// 守卫只读内存配置；读取失败或未提供读取器时按超时关闭处理，避免门禁自身故障阻断会话。
function resolveTimeoutConfig(options) {
  try {
    const config = typeof options?.readTimeoutConfig === 'function' ? options.readTimeoutConfig() : undefined;
    return readTimeoutConfig(config);
  } catch {
    return DEFAULT_TIMEOUT_CONFIG;
  }
}

// 超时机制开启时校验原生 timed ask_user_question 的 timeout 参数必须是配置秒数（整数）。
function validateNativeTimeout(args, timeoutSeconds) {
  const value = isObject(args) ? args.timeout : undefined;
  if (Number.isSafeInteger(value) && value === timeoutSeconds) return [];
  let formatted;
  try {
    formatted = JSON.stringify(value);
  } catch {
    formatted = String(value);
  }
  const actual = value === undefined ? '未提供（缺失）' : `当前实际值 ${formatted}`;
  return [`调用 ask_user_question 的 timeout 不符合配置：配置要求 timeout: ${timeoutSeconds}；${actual}。请按 workflow_gate 返回的 askUser 模板补全后重试`];
}

/**
 * 工具执行前的门禁判定：返回 undefined 放行，返回 ToolGuardDenial 拒绝。
 * @param exec - DSH ToolExecution（name、arguments、agent.session 等）。
 * @param readState - session => 投影状态（apply 中接 projection.stateOf）。
 */
export function evaluateGuard(exec, readState, options = {}) {
  if (!isObject(exec)) return undefined;
  const state = readActiveState(exec, readState);
  if (state === undefined) return undefined;
  const toolName = typeof exec.name === 'string' ? exec.name : '';
  const args = isObject(exec.arguments) ? exec.arguments : {};
  const askTool = resolveAskToolFor(exec, options);

  const pending = state.pendingCard;
  if (toolName === ASK_USER_TOOL && pending !== null && args.id === pending.id) {
    const issues = validatePendingAskUser(exec, pending);
    if (issues.length === 0) return undefined;
    return deny(askUserReason(state, pending, issues, askTool));
  }
  if (toolName === ASK_TOOL_NATIVE && pending !== null) {
    const structuralIssues = validatePendingNativeAskUser(exec, pending);
    const timeoutConfig = resolveTimeoutConfig(options);
    if (timeoutConfig.timeoutEnabled === true) {
      const issues = [...structuralIssues, ...validateNativeTimeout(args, timeoutConfig.timeoutSeconds)];
      if (issues.length === 0) return undefined;
      return deny(nativeAskReason(state, pending, issues, askTool, timeoutConfig));
    }
    if (structuralIssues.length === 0) return undefined;
    return deny(nativeAskReason(state, pending, structuralIssues, askTool, timeoutConfig));
  }

  // coding / reviewing / acceptance / cancelled / inactive 等非受控阶段：直接放行。
  if (!GATED_PHASES.includes(state.phase)) return undefined;

  if (SUBAGENT_TOOLS.has(toolName)) return deny(settlementReason(state, `派发子代理（${toolName}）`, askTool));
  if (TEAM_TASK_TOOLS.has(toolName)) return deny(settlementReason(state, `派发或更新团队任务（${toolName}）`, askTool));
  if (FILE_WRITE_TOOLS.has(toolName)) return guardFileWrite(state, exec, toolName, args, askTool);
  if (toolName === PATCH_TOOL) return guardPatchWrite(state, exec, args, askTool);
  return undefined;
}

// 会话未激活、阶段非法或投影读取失败时放行，避免门禁自身故障阻断会话。
function readActiveState(exec, readState) {
  let state;
  try {
    const session = sessionOf(exec);
    state = typeof readState === 'function' ? readState(session) : readState;
  } catch {
    return undefined;
  }
  if (!isObject(state) || state.active !== true) return undefined;
  if (!PHASES.includes(state.phase)) return undefined;
  return state;
}

function guardFileWrite(state, exec, toolName, args, askTool) {
  const rawPath = args.file_path;
  if (typeof rawPath !== 'string' || rawPath.trim() === '') {
    return deny(writeReason(state, toolName, '（缺少有效的 file_path）', '缺少有效的 file_path 参数，无法确认写入范围', askTool));
  }
  const cwd = resolveCwd(sessionOf(exec));
  const target = normalizeTargetPath(cwd, rawPath);
  const verdict = writeVerdict(state, cwd, target);
  if (verdict.allowed) return undefined;
  return deny(writeReason(state, toolName, target, verdict.reason, askTool));
}

function guardPatchWrite(state, exec, args, askTool) {
  const input = typeof args.input === 'string' ? args.input : '';
  const paths = extractPatchPaths(input);
  if (paths.length === 0) {
    return deny(patchReason(state, '未解析出任何写入路径（需要 *** Add File: / *** Update File: / *** Delete File: / *** Move to: 行），安全起见拒绝', askTool));
  }
  const cwd = resolveCwd(sessionOf(exec));
  for (const rawPath of paths) {
    const target = normalizeTargetPath(cwd, rawPath);
    const verdict = writeVerdict(state, cwd, target);
    if (!verdict.allowed) {
      return deny(patchReason(state, `目标 ${rawPath}（${target}）越界：${verdict.reason}`, askTool));
    }
  }
  return undefined;
}

// 写入范围判定（只在 alignment / requirements_draft / requirements_confirmed / design_draft 四个受控阶段调用）。
function writeVerdict(state, cwd, target) {
  if (state.phase === 'alignment') {
    return { allowed: false, reason: '需求对齐阶段禁止写入任何文件（工作流文档目录内也不允许）' };
  }
  if (!isValidTopic(state.topic)) {
    return { allowed: false, reason: '当前工作流 topic 为空或无效，无法确定允许写入的工作流文档目录' };
  }
  const dir = workflowDir(cwd, state.topic);
  if (!isInsideDirectory(dir, target)) {
    return { allowed: false, reason: `目标不在工作流文档目录 ${dir} 内` };
  }
  if (state.phase === 'requirements_draft' && path.basename(target).startsWith('design-')) {
    return { allowed: false, reason: '需求规格草稿阶段禁止写入 design- 开头的设计文档' };
  }
  return { allowed: true };
}

/** 从 apply_patch 的 input 中提取所有 *** Add/Update/Delete File 与 *** Move to 行路径。 */
export function extractPatchPaths(input) {
  if (typeof input !== 'string') return [];
  const paths = [];
  for (const rawLine of input.split(/\r?\n/)) {
    const line = rawLine.trim();
    const marker = PATCH_HEADER_MARKERS.find(entry => line.startsWith(entry));
    if (marker === undefined) continue;
    const value = line.slice(marker.length).trim();
    if (value !== '') paths.push(value);
  }
  return paths;
}

/** 校验 pending 卡的 ask_user 参数，返回问题列表（空数组表示通过）。 */
export function validatePendingAskUser(exec, card) {
  if (!isObject(card) || typeof card.kind !== 'string') return ['当前没有待确认的提问卡'];
  const args = isObject(exec) && isObject(exec.arguments) ? exec.arguments : {};
  return validateCardStructure(card.kind, args);
}

/** 校验 pending 卡的原生 ask_user_question 参数，返回问题列表（空数组表示通过）。 */
export function validatePendingNativeAskUser(exec, card) {
  if (!isObject(card) || typeof card.kind !== 'string') return ['当前没有待确认的提问卡'];
  const args = isObject(exec) && isObject(exec.arguments) ? exec.arguments : {};
  return validateNativeAskStructure(card.kind, args);
}

// ---- 拒绝文案：当前阶段 + 被禁止动作 + 允许范围 + 应完成的下一步 ---------------------------------

export const GATE_GUIDANCE = '请按应完成的下一步处理，不要尝试关闭工作流开关或绕过门禁。';

function writeReason(state, toolName, target, detail, askTool) {
  const info = describePhase(state, { askTool });
  return `${phaseName(state, askTool)}：禁止写入 ${target}（被禁止的动作：${toolName}）。原因：${detail}。当前阶段允许：${info.allowed}。应完成的下一步：${info.next}。${GATE_GUIDANCE}`;
}

function patchReason(state, detail, askTool) {
  const info = describePhase(state, { askTool });
  return `${phaseName(state, askTool)}：禁止 apply_patch 写入（被禁止的动作：apply_patch）。原因：${detail}。当前阶段允许：${info.allowed}。应完成的下一步：${info.next}。${GATE_GUIDANCE}`;
}

function settlementReason(state, blocked, askTool) {
  const info = describePhase(state, { askTool });
  return `${phaseName(state, askTool)}：禁止${blocked}。子代理与团队任务在需求与设计两次确认通过前一律拒绝。当前阶段允许：${info.allowed}。应完成的下一步：${info.next}。${GATE_GUIDANCE}`;
}

function askUserReason(state, pending, issues, askTool) {
  const info = describePhase(state, { askTool });
  return `${phaseName(state, askTool)}：ask_user 卡片 ${pending.id}（${pending.kind}）参数不符合要求：${issues.join('；')}。请按 workflow_gate 返回的参数模板/填写要求重新调用 ask_user（id 必须为 ${pending.id}）。当前阶段允许：${info.allowed}。应完成的下一步：${info.next}。${GATE_GUIDANCE}`;
}

function nativeAskReason(state, pending, issues, askTool, timeoutConfig) {
  const info = describePhase(state, { askTool });
  const timeoutHint = timeoutConfig?.timeoutEnabled === true ? `（超时机制已开启：timeout 必须等于配置的 ${timeoutConfig.timeoutSeconds}）` : '';
  return `${phaseName(state, askTool)}：ask_user_question（${pending.kind}）参数不符合要求：${issues.join('；')}。请按 workflow_gate 返回的 askUser 模板补全参数后重新调用 ask_user_question（确认题 id 必须为 decision，选项 label 需带 pass/revise 标记）${timeoutHint}。当前阶段允许：${info.allowed}。应完成的下一步：${info.next}。${GATE_GUIDANCE}`;
}

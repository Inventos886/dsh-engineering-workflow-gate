import { randomUUID } from 'node:crypto';
import { ASK_TOOL_DEEP_PTC, ASK_TOOL_NATIVE, PHASE_CONTEXT_SOURCE, describePhase, stageConfigSummary } from './state.js';
import { readTimeoutConfig } from './config.js';

export function phaseContextKey(state) {
  return `${state?.workflowSeq ?? 0}:${state?.phase ?? 'inactive'}`;
}

/** 原生提问且超时机制开启时的阶段上下文摘要；Deep PTC 提问卡或未开启时为空字符串。 */
export function timeoutContextSummary(askTool, timeoutConfig) {
  if (askTool !== ASK_TOOL_NATIVE) return '';
  const config = readTimeoutConfig(timeoutConfig);
  if (config.timeoutEnabled !== true) return '';
  return `提问卡超时：已开启（${config.timeoutSeconds} 秒，超时行为：${config.timeoutBehavior}）；调用 ask_user_question 必须传入 timeout: ${config.timeoutSeconds}。`;
}

export function phaseContextText(state, askTool = ASK_TOOL_DEEP_PTC, timeoutConfig) {
  const info = describePhase(state, { askTool });
  const summary = stageConfigSummary(state?.trim);
  const base = `[engineering-workflow] 当前阶段 ${info.phase}（${info.label}）。当前允许：${info.allowed}。应完成的下一步：${info.next}。${summary}不要自行关闭工作流开关或绕过门禁。`;
  const timeout = timeoutContextSummary(askTool, timeoutConfig);
  return timeout === '' ? base : `${base}\n${timeout}`;
}

export function createPhaseContextMessage(state, askTool = ASK_TOOL_DEEP_PTC, timeoutConfig) {
  return {
    id: randomUUID(),
    role: 'user',
    content: [{ type: 'text', text: phaseContextText(state, askTool, timeoutConfig) }],
    source: { kind: PHASE_CONTEXT_SOURCE, phase: state.phase, workflowSeq: state.workflowSeq },
  };
}

export function hasPhaseContextMessage(messages, state) {
  if (!Array.isArray(messages)) return false;
  return messages.some(message => {
    const source = message?.source;
    return source?.kind === PHASE_CONTEXT_SOURCE && source.phase === state.phase && source.workflowSeq === state.workflowSeq;
  });
}

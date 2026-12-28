import { randomUUID } from 'node:crypto';
import { ASK_TOOL_DEEP_PTC, PHASE_CONTEXT_SOURCE, describePhase, stageConfigSummary } from './state.js';

export function phaseContextKey(state) {
  return `${state?.workflowSeq ?? 0}:${state?.phase ?? 'inactive'}`;
}

export function phaseContextText(state, askTool = ASK_TOOL_DEEP_PTC) {
  const info = describePhase(state, { askTool });
  const summary = stageConfigSummary(state?.trim);
  return `[engineering-workflow] 当前阶段 ${info.phase}（${info.label}）。当前允许：${info.allowed}。应完成的下一步：${info.next}。${summary}不要自行关闭工作流开关或绕过门禁。`;
}

export function createPhaseContextMessage(state, askTool = ASK_TOOL_DEEP_PTC) {
  return {
    id: randomUUID(),
    role: 'user',
    content: [{ type: 'text', text: phaseContextText(state, askTool) }],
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

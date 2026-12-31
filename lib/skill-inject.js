// 门禁开关打开后强制加载 engineering-workflow 技能：按 DSH 技能注入的规范格式生成消息，
// 在 agent/pre-step 只注入一次；技能已经在会话里加载过就不再重复加载。
// 只用 node: 内置模块，不导入 DSH 内部包。

import { randomUUID } from 'node:crypto';
import { ASK_TOOL_DEEP_PTC, ASK_TOOL_NATIVE, WORKFLOW_SKILL_NAME } from './state.js';
import { createPhaseContextMessage, hasPhaseContextMessage, phaseContextKey } from './phase-context.js';

const SKILL_GESTURE = /(^|\s)\/engineering-workflow(?=\s|$)/;

function escapeAttr(value) {
  return String(value).replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;');
}

function escapeText(value) {
  return String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

function resourceHint(skill) {
  const base = skill.resourceBase;
  if (base === undefined) {
    return [
      `Resources for this skill are managed by provider "${escapeText(skill.provider ?? '')}".`,
      'Load referenced resources only as needed.',
    ];
  }
  if (base.kind === 'directory') {
    const host = base.host === undefined ? '' : ` on host ${escapeText(JSON.stringify(base.host))}`;
    return [
      `Base directory for this skill: ${escapeText(base.path)}${host}`,
      'Resolve relative paths mentioned by this skill against the base directory before using them. Load referenced resources only as needed.',
    ];
  }
  if (base.kind === 'url') {
    return [
      `Base URL for this skill: ${escapeText(base.url)}`,
      'Resolve relative URLs mentioned by this skill against the base URL before using them. Load referenced resources only as needed.',
    ];
  }
  if (base.kind === 'opaque') {
    return [`Resources for this skill: ${escapeText(base.description)}`, 'Load referenced resources only as needed.'];
  }
  return ['Load referenced resources only as needed.'];
}

/** 与 DSH renderSkillContent 相同的规范 <skill_content> 文本。 */
export function renderWorkflowSkillContent(skill) {
  return [
    `<skill_content name="${escapeAttr(skill.name ?? WORKFLOW_SKILL_NAME)}">`,
    '<skill_resources>',
    ...resourceHint(skill),
    '</skill_resources>',
    '',
    '<skill_instructions>',
    typeof skill.content === 'string' ? skill.content : '',
    '</skill_instructions>',
    '</skill_content>',
  ].join('\n');
}

/** 生成一条模型可见的技能调用消息，形状与 DSH 技能加载消息一致。 */
export function createWorkflowSkillMessage(skill) {
  return {
    id: randomUUID(),
    role: 'user',
    content: [{ type: 'text', text: renderWorkflowSkillContent(skill) }],
    source: { kind: 'skill-invocation', name: WORKFLOW_SKILL_NAME, form: 'instructions' },
  };
}

/** 判断消息里是否已经带有 engineering-workflow 的加载消息。 */
export function hasWorkflowSkillMessage(messages) {
  if (!Array.isArray(messages)) return false;
  return messages.some(message => {
    const source = message?.source;
    return source?.kind === 'skill-invocation' && source?.name === WORKFLOW_SKILL_NAME;
  });
}

/** 判断本轮声称的用户文本里是否出现了 /engineering-workflow 手势（技能插件会自行注入，避免重复）。 */
export function userRequestedWorkflowSkill(messages) {
  if (!Array.isArray(messages)) return false;
  return messages.some(message => {
    if (message?.source?.kind !== 'user' || !Array.isArray(message?.content)) return false;
    return message.content.some(block => block?.type === 'text' && typeof block.text === 'string' && SKILL_GESTURE.test(block.text));
  });
}

function safeAskTool(resolveAskTool, agent) {
  try {
    const tool = typeof resolveAskTool === 'function' ? resolveAskTool(agent) : ASK_TOOL_DEEP_PTC;
    return tool === ASK_TOOL_NATIVE ? ASK_TOOL_NATIVE : ASK_TOOL_DEEP_PTC;
  } catch {
    return ASK_TOOL_DEEP_PTC;
  }
}

/**
 * 创建 agent/pre-step 上下文注入器：
 * 1) 开关打开、处于 active 非取消阶段且技能尚未加载时，向本轮消息追加一次技能内容；
 * 2) 阶段切换（或新工作流）后尚未告知模型时，追加一条简短阶段上下文与下一步提示（含超时配置摘要）。
 * 注入后会话日志记录对应消息，后续步骤与后续轮次据此不再重复注入。
 */
export function createSkillInjector({ readState, loadSkill, resolveAskTool, readTimeoutConfig, logger }) {
  return async function workflowSkillInjector(payload, next) {
    const decision = await next();
    if (!decision || decision.kind === 'reject') return decision;
    const agent = payload?.agent;
    const session = agent?.session;
    if (!session) return decision;
    let state;
    try {
      state = readState(session);
    } catch (error) {
      logger?.warn?.('engineering-workflow-gate: unable to read gate state before skill injection (%s)', error?.message ?? error);
      return decision;
    }
    if (!state) return decision;
    const askTool = safeAskTool(resolveAskTool, agent);
    let messages = Array.isArray(decision.messages) ? decision.messages : [];
    let changed = false;
    const skillNeeded = state.active === true && state.skillLoaded !== true && state.phase !== 'inactive' && state.phase !== 'cancelled';
    if (skillNeeded && !hasWorkflowSkillMessage(decision.messages) && !hasWorkflowSkillMessage(payload.messages) && !userRequestedWorkflowSkill(payload.messages)) {
      let skill;
      let loadFailed = false;
      try {
        skill = await loadSkill({ agent, session, signal: payload.signal });
      } catch (error) {
        loadFailed = true;
        logger?.warn?.('engineering-workflow-gate: unable to load engineering-workflow skill (%s)', error?.message ?? error);
      }
      if (skill && typeof skill.content === 'string') {
        messages = [...messages, createWorkflowSkillMessage(skill)];
        changed = true;
      } else if (!loadFailed) {
        logger?.warn?.('engineering-workflow-gate: engineering-workflow skill is unavailable for forced loading');
      }
    }
    const key = phaseContextKey(state);
    if (state.contextKey !== key && !hasPhaseContextMessage(messages, state) && !hasPhaseContextMessage(payload.messages, state)) {
      let timeoutConfig;
      try {
        timeoutConfig = typeof readTimeoutConfig === 'function' ? readTimeoutConfig() : undefined;
      } catch (error) {
        logger?.warn?.('engineering-workflow-gate: unable to read timeout config before phase context injection (%s)', error?.message ?? error);
        timeoutConfig = undefined;
      }
      messages = [...messages, createPhaseContextMessage(state, askTool, timeoutConfig)];
      changed = true;
    }
    return changed ? { ...decision, messages } : decision;
  };
}

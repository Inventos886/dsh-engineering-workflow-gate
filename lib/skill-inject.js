// 门禁开关打开后强制加载 engineering-workflow 技能：按 DSH 技能注入的规范格式生成消息，
// 在 agent/pre-step 只注入一次；技能已经在会话里加载过就不再重复加载。
// 只用 node: 内置模块，不导入 DSH 内部包。

import { randomUUID } from 'node:crypto';
import { GATED_PHASES } from './guard.js';
import { WORKFLOW_SKILL_NAME } from './state.js';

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

/**
 * 创建 agent/pre-step 注入器：开关打开且还在受控阶段、技能尚未加载时，向本轮消息追加一次技能内容。
 * 注入后会话日志会记下 skill-invocation 消息，后续步骤与后续轮次据此不再重复加载。
 */
export function createSkillInjector({ readState, loadSkill, logger }) {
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
    if (!state || state.active !== true || state.skillLoaded === true) return decision;
    if (!GATED_PHASES.includes(state.phase)) return decision;
    if (hasWorkflowSkillMessage(decision.messages) || hasWorkflowSkillMessage(payload.messages) || userRequestedWorkflowSkill(payload.messages)) {
      return decision;
    }
    let skill;
    try {
      skill = await loadSkill({ agent, session, signal: payload.signal });
    } catch (error) {
      logger?.warn?.('engineering-workflow-gate: unable to load engineering-workflow skill (%s)', error?.message ?? error);
      return decision;
    }
    if (!skill || typeof skill.content !== 'string') {
      logger?.warn?.('engineering-workflow-gate: engineering-workflow skill is unavailable for forced loading');
      return decision;
    }
    const current = Array.isArray(decision.messages) ? decision.messages : [];
    const injected = { ...decision, messages: [...current, createWorkflowSkillMessage(skill)] };
    return injected;
  };
}

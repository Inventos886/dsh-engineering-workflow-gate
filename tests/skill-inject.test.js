import test from 'node:test';
import assert from 'node:assert/strict';

import {
  createSkillInjector, hasWorkflowSkillMessage, renderWorkflowSkillContent, userRequestedWorkflowSkill,
} from '../lib/skill-inject.js';
import { phaseContextText } from '../lib/phase-context.js';
import { ASK_TOOL_DEEP_PTC, ASK_TOOL_NATIVE } from '../lib/state.js';

const SKILL = {
  name: 'engineering-workflow',
  provider: 'test-provider',
  resourceBase: { kind: 'directory', path: '/root/.dsh/skills/engineering-workflow' },
  content: '# 工程化工作流\n正文',
};
const ALL_ENABLED = { design: true, coding: true, review: true };
const signal = new AbortController().signal;

function makeInjector(overrides = {}) {
  const calls = { next: 0, load: 0, warnings: [] };
  const readState = overrides.readState ?? (() => ({
    active: true, phase: 'alignment', skillLoaded: false, workflowSeq: 1, contextKey: '1:alignment', trim: { ...ALL_ENABLED },
  }));
  const loadSkill = overrides.loadSkill ?? (async () => SKILL);
  const injector = createSkillInjector({
    readState,
    loadSkill: async input => { calls.load += 1; return loadSkill(input); },
    resolveAskTool: overrides.resolveAskTool ?? (() => ASK_TOOL_DEEP_PTC),
    readTimeoutConfig: overrides.readTimeoutConfig,
    logger: { warn: (...args) => calls.warnings.push(args) },
  });
  const run = async (payload = {}, base = { kind: 'enter', messages: [] }) => {
    const decision = await injector(
      { agent: { session: { header: { cwd: '/ws' } } }, messages: [], signal, ...payload },
      async () => { calls.next += 1; return base; },
    );
    return { decision, calls };
  };
  return { run, calls };
}

test('renderWorkflowSkillContent 与 DSH 技能消息格式一致', () => {
  const text = renderWorkflowSkillContent(SKILL);
  assert.ok(text.startsWith('<skill_content name="engineering-workflow">\n<skill_resources>\n'));
  assert.ok(text.includes('Base directory for this skill: /root/.dsh/skills/engineering-workflow'));
  assert.ok(text.includes('<skill_instructions>\n# 工程化工作流\n正文\n</skill_instructions>'));
  const plain = renderWorkflowSkillContent({ name: 'engineering-workflow', provider: 'p', content: 'x' });
  assert.ok(plain.includes('Resources for this skill are managed by provider "p".'));
  const url = renderWorkflowSkillContent({ name: 'engineering-workflow', provider: 'p', resourceBase: { kind: 'url', url: 'https://example.test/s' }, content: 'x' });
  assert.ok(url.includes('Base URL for this skill: https://example.test/s'));
  const opaque = renderWorkflowSkillContent({ name: 'engineering-workflow', provider: 'p', resourceBase: { kind: 'opaque', description: 'managed' }, content: 'x' });
  assert.ok(opaque.includes('Resources for this skill: managed'));
  const escaped = renderWorkflowSkillContent({ name: 'a"b', provider: 'p&q', resourceBase: { kind: 'directory', path: '/a<b' }, content: 'c' });
  assert.ok(escaped.includes('<skill_content name="a&quot;b">'));
  assert.ok(escaped.includes('/a&lt;b'));
});

test('开关打开且未加载时注入一条技能消息，保留已有消息顺序', async () => {
  const existing = { source: { kind: 'user' }, content: [{ type: 'text', text: '开始' }] };
  const { run, calls } = makeInjector({
    loadSkill: async input => { assert.equal(input.session.header.cwd, '/ws'); return SKILL; },
  });
  const { decision } = await run({ messages: [existing] }, { kind: 'enter', messages: [existing] });
  assert.equal(calls.next, 1);
  assert.equal(calls.load, 1);
  assert.equal(decision.kind, 'enter');
  assert.equal(decision.messages.length, 2);
  assert.equal(decision.messages[0], existing);
  const injected = decision.messages[1];
  assert.equal(injected.role, 'user');
  assert.deepEqual(injected.source, { kind: 'skill-invocation', name: 'engineering-workflow', form: 'instructions' });
  assert.ok(injected.content[0].text.includes('# 工程化工作流'));
});

test('开关未打开、技能已加载、已取消或非 active 阶段不注入（含阶段上下文 key 已匹配）', async () => {
  for (const state of [
    { active: false, phase: 'inactive', skillLoaded: false, workflowSeq: 0, contextKey: '0:inactive', trim: { ...ALL_ENABLED } },
    { active: true, phase: 'alignment', skillLoaded: true, workflowSeq: 1, contextKey: '1:alignment', trim: { ...ALL_ENABLED } },
    { active: true, phase: 'cancelled', skillLoaded: false, workflowSeq: 1, contextKey: '1:cancelled', trim: { ...ALL_ENABLED } },
    { active: true, phase: 'inactive', skillLoaded: false, workflowSeq: 1, contextKey: '1:inactive', trim: { ...ALL_ENABLED } },
  ]) {
    const { run, calls } = makeInjector({ readState: () => state });
    const { decision } = await run();
    assert.deepEqual(decision.messages, [], state.phase);
    assert.equal(calls.load, 0, state.phase);
  }
});

test('active 的 coding/reviewing/acceptance 阶段技能未加载时也会注入技能', async () => {
  for (const phase of ['coding', 'reviewing', 'acceptance']) {
    const state = { active: true, phase, skillLoaded: false, workflowSeq: 1, contextKey: `1:${phase}`, trim: { ...ALL_ENABLED } };
    const { run, calls } = makeInjector({ readState: () => state });
    const { decision } = await run();
    assert.equal(calls.load, 1, phase);
    assert.equal(decision.messages.length, 1, phase);
    assert.deepEqual(decision.messages[0].source, { kind: 'skill-invocation', name: 'engineering-workflow', form: 'instructions' }, phase);
  }
});

test('已有技能加载消息、用户手势或拒绝决策时不重复注入', async () => {
  const existingSkill = await (await makeInjector()).run();
  const skillMessage = existingSkill.decision.messages[0];
  const cases = [
    { payload: {}, base: { kind: 'enter', messages: [skillMessage] } },
    { payload: { messages: [skillMessage] }, base: { kind: 'enter', messages: [skillMessage] } },
    { payload: { messages: [{ source: { kind: 'user' }, content: [{ type: 'text', text: '请按 /engineering-workflow 执行' }] }] }, base: { kind: 'enter', messages: [] } },
    { payload: {}, base: { kind: 'reject', reason: 'nope' } },
  ];
  for (const { payload, base } of cases) {
    const { run, calls } = makeInjector();
    const { decision } = await run(payload, base);
    assert.equal(calls.load, 0);
    if (base.kind === 'reject') assert.deepEqual(decision, base);
    else if (payload.messages?.[0]?.source?.kind === 'user') assert.deepEqual(decision.messages, []);
    else assert.deepEqual(decision.messages, base.messages);
  }
});

test('技能不可用或状态读取失败时跳过注入并记录警告', async () => {
  const missing = makeInjector({ loadSkill: async () => undefined });
  const { decision } = await missing.run();
  assert.deepEqual(decision.messages, []);
  assert.equal(missing.calls.load, 1);
  assert.ok(missing.calls.warnings.length > 0);

  const broken = makeInjector({ loadSkill: async () => { throw new Error('load failed'); } });
  const failed = await broken.run();
  assert.deepEqual(failed.decision.messages, []);
  assert.ok(broken.calls.warnings.length > 0);

  const noState = makeInjector({ readState: () => { throw new Error('projection missing'); } });
  const unread = await noState.run();
  assert.deepEqual(unread.decision.messages, []);
  assert.equal(noState.calls.load, 0);
  assert.ok(noState.calls.warnings.length > 0);
});

test('消息检测辅助函数只认 engineering-workflow', () => {
  assert.equal(hasWorkflowSkillMessage([{ source: { kind: 'skill-invocation', name: 'engineering-workflow' } }]), true);
  assert.equal(hasWorkflowSkillMessage([{ source: { kind: 'skill-invocation', name: 'other' } }]), false);
  assert.equal(hasWorkflowSkillMessage(null), false);
  assert.equal(userRequestedWorkflowSkill([{ source: { kind: 'user' }, content: [{ type: 'text', text: '/engineering-workflow' }] }]), true);
  assert.equal(userRequestedWorkflowSkill([{ source: { kind: 'user' }, content: [{ type: 'text', text: '/engineering-workflow-x' }] }]), false);
  assert.equal(userRequestedWorkflowSkill([{ source: { kind: 'skill-invocation' }, content: [{ type: 'text', text: '/engineering-workflow' }] }]), false);
});

test('进入新阶段时注入一条阶段上下文（含阶段配置摘要），原生降级环境提示 ask_user_question', async () => {
  const state = { active: true, phase: 'requirements_draft', skillLoaded: true, workflowSeq: 1, contextKey: '1:alignment', trim: { ...ALL_ENABLED } };
  const { run, calls } = makeInjector({ readState: () => state, resolveAskTool: () => ASK_TOOL_NATIVE });
  const { decision } = await run();
  assert.equal(calls.load, 0);
  assert.equal(decision.messages.length, 1);
  const message = decision.messages[0];
  assert.equal(message.role, 'user');
  assert.deepEqual(message.source, { kind: 'engineering-workflow-phase', phase: 'requirements_draft', workflowSeq: 1 });
  assert.ok(message.content[0].text.includes('当前阶段 requirements_draft'));
  assert.ok(message.content[0].text.includes('request_requirements_confirm'));
  assert.ok(message.content[0].text.includes('ask_user_question'));
  assert.ok(message.content[0].text.includes('不要自行关闭工作流开关'));
  assert.ok(message.content[0].text.includes('阶段配置：已启用 需求阶段、设计阶段、编码阶段、审核阶段、验收阶段；已裁剪 无。'));

  const again = await makeInjector({ readState: () => state }).run({ messages: [message] }, { kind: 'enter', messages: [message] });
  assert.deepEqual(again.decision.messages, [message]);

  const nextState = { ...state, phase: 'requirements_confirmed', contextKey: '1:requirements_draft' };
  const next = await makeInjector({ readState: () => nextState }).run({}, { kind: 'enter', messages: [message] });
  assert.equal(next.decision.messages.length, 2);
  assert.equal(next.decision.messages[1].source.phase, 'requirements_confirmed');
  assert.ok(next.decision.messages[1].content[0].text.includes('workflow_gate status'));
  assert.ok(!next.decision.messages[1].content[0].text.includes('request_design_confirm'));
});

test('阶段上下文按 state.trim 输出启用与裁剪阶段摘要（所有阶段均带摘要）', () => {
  const trimmed = { design: false, coding: false, review: true };
  const expected = '阶段配置：已启用 需求阶段、审核阶段、验收阶段；已裁剪 设计阶段、编码阶段。';
  for (const phase of ['inactive', 'alignment', 'requirements_draft', 'requirements_confirmed', 'design_draft', 'coding', 'reviewing', 'acceptance', 'cancelled']) {
    const text = phaseContextText({ phase, trim: trimmed });
    assert.ok(text.includes(expected), `${phase} should include stage summary: ${text}`);
  }
  const allOff = phaseContextText({ phase: 'coding', trim: { design: false, coding: false, review: false } });
  assert.ok(allOff.includes('阶段配置：已启用 需求阶段、验收阶段；已裁剪 设计阶段、编码阶段、审核阶段。'));
  assert.ok(allOff.includes('workflow_gate advance'));
  const reviewing = phaseContextText({ phase: 'reviewing', trim: { design: true, coding: true, review: true } });
  assert.ok(reviewing.includes('workflow_gate advance'));
  assert.ok(reviewing.includes('workflow_gate rework'));
  const acceptance = phaseContextText({ phase: 'acceptance', trim: { design: true, coding: true, review: true } });
  assert.ok(acceptance.includes('workflow_gate finish'));
  assert.ok(acceptance.includes('workflow_gate rework'));
  // 缺省 trim 视为全部启用
  assert.ok(phaseContextText({ phase: 'inactive' }).includes('阶段配置：已启用 需求阶段、设计阶段、编码阶段、审核阶段、验收阶段；已裁剪 无。'));
});

test('阶段上下文注入携带裁剪配置与原生 askTool 提示', async () => {
  const state = {
    active: true, phase: 'design_draft', skillLoaded: true, workflowSeq: 1, contextKey: '1:requirements_draft',
    trim: { design: true, coding: false, review: false },
  };
  const { run } = makeInjector({ readState: () => state, resolveAskTool: () => ASK_TOOL_NATIVE });
  const { decision } = await run();
  assert.equal(decision.messages.length, 1);
  const text = decision.messages[0].content[0].text;
  assert.ok(text.includes('阶段配置：已启用 需求阶段、设计阶段、验收阶段；已裁剪 编码阶段、审核阶段。'));
  assert.ok(text.includes('request_design_confirm'));
  assert.ok(text.includes('ask_user_question'));
});

test('finish 自动递增 workflowSeq 后注入新一轮 alignment 阶段上下文', async () => {
  const state = { active: true, phase: 'alignment', skillLoaded: true, workflowSeq: 2, contextKey: '1:acceptance', trim: { design: false, coding: false, review: false } };
  const { run, calls } = makeInjector({ readState: () => state });
  const { decision } = await run();
  assert.equal(calls.load, 0);
  assert.equal(decision.messages.length, 1);
  assert.deepEqual(decision.messages[0].source, { kind: 'engineering-workflow-phase', phase: 'alignment', workflowSeq: 2 });
  const text = decision.messages[0].content[0].text;
  assert.ok(text.includes('当前阶段 alignment'));
  assert.ok(text.includes('workflow_gate begin'));
  assert.ok(text.includes('阶段配置：已启用 需求阶段、验收阶段；已裁剪 设计阶段、编码阶段、审核阶段。'));
});

test('技能加载失败时仍注入阶段上下文', async () => {
  const { run, calls } = makeInjector({
    readState: () => ({ active: true, phase: 'alignment', skillLoaded: false, workflowSeq: 1, contextKey: '0:inactive', trim: { ...ALL_ENABLED } }),
    loadSkill: async () => { throw new Error('load failed'); },
  });
  const { decision } = await run();
  assert.equal(calls.load, 1);
  assert.equal(calls.warnings.length, 1);
  assert.equal(decision.messages.length, 1);
  assert.equal(decision.messages[0].source.kind, 'engineering-workflow-phase');
});

test('原生且超时开启时阶段上下文追加超时摘要，Deep PTC 或未开启时不追加', () => {
  const state = { phase: 'alignment', trim: { design: true, coding: true, review: true } };
  const recommend = { timeoutEnabled: true, timeoutSeconds: 30, timeoutBehavior: 'recommend' };
  const pending = { timeoutEnabled: true, timeoutSeconds: 45, timeoutBehavior: 'pending' };
  const disabled = { timeoutEnabled: false, timeoutSeconds: 30, timeoutBehavior: 'recommend' };
  const nativeText = phaseContextText(state, ASK_TOOL_NATIVE, recommend);
  assert.ok(nativeText.includes('提问卡超时：已开启（30 秒，超时行为：recommend）；调用 ask_user_question 必须传入 timeout: 30。'));
  assert.ok(nativeText.includes('当前阶段 alignment'));
  assert.ok(phaseContextText(state, ASK_TOOL_NATIVE, pending).includes('提问卡超时：已开启（45 秒，超时行为：pending）；调用 ask_user_question 必须传入 timeout: 45。'));
  assert.ok(!phaseContextText(state, ASK_TOOL_NATIVE, disabled).includes('提问卡超时'));
  assert.ok(!phaseContextText(state, ASK_TOOL_NATIVE, undefined).includes('提问卡超时'));
  assert.ok(!phaseContextText(state, ASK_TOOL_DEEP_PTC, recommend).includes('提问卡超时'));
});

test('注入器读取实时超时配置并在阶段上下文中输出摘要，读取失败按关闭处理', async () => {
  const state = { active: true, phase: 'alignment', skillLoaded: true, workflowSeq: 1, contextKey: '0:inactive', trim: { ...ALL_ENABLED } };
  const config = { timeoutEnabled: true, timeoutSeconds: 20, timeoutBehavior: 'pending' };
  const { run } = makeInjector({ readState: () => state, resolveAskTool: () => ASK_TOOL_NATIVE, readTimeoutConfig: () => config });
  const { decision } = await run();
  assert.equal(decision.messages.length, 1);
  const text = decision.messages[0].content[0].text;
  assert.ok(text.includes('提问卡超时：已开启（20 秒，超时行为：pending）；调用 ask_user_question 必须传入 timeout: 20。'));

  // 配置变化后下一次注入使用新值
  config.timeoutSeconds = 60;
  config.timeoutBehavior = 'recommend';
  const nextState = { ...state, phase: 'requirements_draft', contextKey: '1:alignment' };
  const second = makeInjector({ readState: () => nextState, resolveAskTool: () => ASK_TOOL_NATIVE, readTimeoutConfig: () => config });
  const next = await second.run();
  assert.ok(next.decision.messages[0].content[0].text.includes('已开启（60 秒，超时行为：recommend）；调用 ask_user_question 必须传入 timeout: 60。'));

  // 配置读取抛错时不阻断注入，也不输出超时摘要
  const broken = makeInjector({
    readState: () => state,
    resolveAskTool: () => ASK_TOOL_NATIVE,
    readTimeoutConfig: () => { throw new Error('config unavailable'); },
  });
  const failed = await broken.run();
  assert.equal(failed.decision.messages.length, 1);
  assert.equal(failed.decision.messages[0].source.kind, 'engineering-workflow-phase');
  assert.ok(!failed.decision.messages[0].content[0].text.includes('提问卡超时'));
  assert.ok(failed.calls.warnings.length > 0);
});

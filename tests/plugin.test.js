import test from 'node:test';
import assert from 'node:assert/strict';

import { apply, inject, name } from '../index.js';
import { blankState, foldState } from '../lib/state.js';

const ROOT = '/workspace/project';
const SESSION = { id: 'session-1', header: { cwd: ROOT } };
const sessionOf = id => ({ id, header: { cwd: ROOT } });

const SKILL_USER_MESSAGE = {
  type: 'user/message',
  data: { role: 'user', content: [], source: { kind: 'skill-invocation', name: 'engineering-workflow', form: 'instructions' } },
};
const toolCall = (name, callId, args) => ({ type: 'tool/call', data: { callId, name, arguments: JSON.stringify(args) } });
const ledger = data => ({ type: 'plugin:dsh-deep-ptc-mode/cards', data: { v: 2, ...data } });
const showCard = (id, rev, body) => ledger({ op: 'show', id, rev, turn: 1, body });
const answered = (id, rev, answers) => ledger({ op: 'phase', id, rev, phase: 'answered', result: { answers } });

const ALIGNMENT_CARD = 'ewf-1-alignment-1';
const REQUIREMENTS_CARD = 'ewf-1-requirements_confirm-2';
const DESIGN_CARD = 'ewf-1-design_confirm-3';

const alignmentBody = () => ({
  kind: 'question', title: '需求对齐',
  questions: [{ id: 'q1', prompt: '范围？', type: 'single', options: [{ value: 'a', label: '方案A' }, { value: 'b', label: '方案B' }], recommended: 'a' }],
});
const confirmBody = () => ({
  kind: 'question', title: '确认',
  questions: [{ id: 'decision', prompt: '是否确认通过？', type: 'single', options: [{ value: 'pass', label: '确认通过' }, { value: 'revise', label: '需要修改' }], recommended: 'pass' }],
});

// 假 ctx：记录投影注册、工具注册、守卫注册与 effect，并提供假的投影句柄按 session 读写状态。
function createHarness() {
  const states = new Map();
  const registered = { definitions: [], tools: [], guards: [], effects: [], disposed: 0, unregisteredTools: 0, removedGuards: 0 };

  const handle = {
    stateOf(session) {
      assert.ok(session, 'session is required');
      const state = states.get(session);
      if (state === undefined) throw new Error('no projection state for session');
      return state;
    },
    readerFor(session) { return () => handle.stateOf(session); },
    dispose: async () => { registered.disposed += 1; },
  };

  const ctx = {
    sessionProjections: {
      async register(definition) {
        registered.definitions.push(definition);
        return handle;
      },
    },
    tools: {
      register(tool) {
        registered.tools.push(tool);
        return () => { registered.unregisteredTools += 1; };
      },
      guard(guard) {
        registered.guards.push(guard);
        return () => { registered.removedGuards += 1; };
      },
    },
    effect(callback, label) {
      const disposer = callback();
      registered.effects.push({ label, disposer });
      return disposer;
    },
  };

  const definition = () => registered.definitions[0];
  const tool = () => registered.tools[0];
  const guard = () => registered.guards[0];

  function start(session = SESSION) {
    const initial = definition().init(session.header, 0);
    states.set(session, initial);
    return initial;
  }
  function feed(event, session = SESSION) {
    const next = definition().apply(states.get(session), event);
    states.set(session, next);
    return next;
  }
  function feedAll(events, session = SESSION) {
    for (const event of events) feed(event, session);
    return states.get(session);
  }
  const stateOf = (session = SESSION) => states.get(session);
  return { ctx, registered, definition, tool, guard, start, feed, feedAll, stateOf };
}

function execOf(name, args, callId, overrides = {}) {
  return {
    callId, rootCallId: callId, name, arguments: args,
    agent: { session: SESSION },
    signal: new AbortController().signal,
    ...overrides,
  };
}

async function callGate(harness, action, callId, extra = {}, session = SESSION) {
  const args = { action, ...extra };
  harness.feed(toolCall('workflow_gate', callId, args), session);
  return harness.tool().execute(args, { ...execOf('workflow_gate', args, callId), agent: { session } });
}

test('apply 注册投影、workflow_gate 工具与守卫，并在释放时调用 disposer', async () => {
  const harness = createHarness();
  assert.equal(name, 'engineering-workflow-gate');
  assert.deepEqual(inject, ['tools', 'sessionProjections']);
  await apply(harness.ctx);

  assert.equal(harness.registered.definitions.length, 1);
  const definition = harness.definition();
  assert.equal(definition.key, 'engineeringWorkflowGate');
  assert.equal(definition.stateVersion, 1);
  assert.equal(typeof definition.stateSchema.parse, 'function');
  assert.equal(definition.apply, foldState);
  assert.deepEqual(definition.init(SESSION.header, 0), blankState());
  assert.deepEqual(definition.stateSchema.parse(blankState()), blankState());
  assert.throws(() => definition.stateSchema.parse({ v: 2 }));
  assert.throws(() => definition.stateSchema.parse(null));

  assert.equal(harness.registered.tools.length, 1);
  const tool = harness.tool();
  assert.equal(tool.name, 'workflow_gate');
  assert.equal(tool.resident, true);
  assert.equal(typeof tool.execute, 'function');
  assert.equal(typeof tool.output.render, 'function');
  assert.deepEqual(tool.parameters.required, ['action']);
  assert.deepEqual(tool.parameters.properties.action.enum, ['status', 'begin', 'request_alignment', 'request_requirements_confirm', 'request_design_confirm', 'request_cancel', 'finish']);
  assert.equal(typeof tool.parameters.properties.topic.description, 'string');

  assert.equal(harness.registered.guards.length, 1);
  assert.equal(typeof harness.guard(), 'function');

  assert.deepEqual(harness.registered.effects.map(entry => entry.label), [
    'engineering-workflow-gate: projection',
    'engineering-workflow-gate: tool',
    'engineering-workflow-gate: guard',
  ]);
  for (const entry of harness.registered.effects) {
    assert.equal(typeof entry.disposer, 'function');
    entry.disposer();
  }
  assert.equal(harness.registered.disposed, 1);
  assert.equal(harness.registered.unregisteredTools, 1);
  assert.equal(harness.registered.removedGuards, 1);
});

test('workflow_gate status：未激活会话返回 inactive 且不被守卫拦截', async () => {
  const harness = createHarness();
  await apply(harness.ctx);
  harness.start();

  const result = await callGate(harness, 'status', 'call-status');
  assert.equal(result.action, 'status');
  assert.equal(result.active, false);
  assert.equal(result.phase, 'inactive');
  assert.equal(result.pendingCard, null);
  assert.equal(result.askUser, null);
  assert.ok(result.message.includes('未激活'));

  assert.equal(harness.guard()(execOf('write', { file_path: 'src/index.js', content: '' }, 'call-write')), undefined);

  const rendered = harness.tool().output.render({ action: 'status' }, result);
  assert.deepEqual(rendered, [{ type: 'text', text: JSON.stringify(result) }]);
});

test('workflow_gate begin 结合投影折叠返回对齐卡与 ask_user 模板', async () => {
  const harness = createHarness();
  await apply(harness.ctx);
  harness.start();
  harness.feed(SKILL_USER_MESSAGE);

  const result = await callGate(harness, 'begin', 'call-begin', { topic: 'gate' });
  assert.equal(harness.stateOf().phase, 'alignment');
  assert.equal(harness.stateOf().topic, 'gate');
  assert.equal(result.pendingCard.id, ALIGNMENT_CARD);
  assert.deepEqual(result.pendingCard, { id: ALIGNMENT_CARD, kind: 'alignment', shownRev: null });
  assert.equal(result.askUser.id, ALIGNMENT_CARD);
  assert.ok(result.instructions.length >= 3);
  assert.ok(result.next.includes(ALIGNMENT_CARD));
  assert.ok(result.message.includes(ALIGNMENT_CARD));

  // 工具返回的 ask_user 模板本身通过守卫校验
  assert.equal(harness.guard()(execOf('ask_user', result.askUser, 'call-ask')), undefined);
  // 守卫此刻拒绝写需求规格文档
  const denial = harness.guard()(execOf('write', { file_path: '.engineering-workflow/gate/requirements-gate.md', content: 'x' }, 'call-write'));
  assert.equal(denial.info.code, 'EWF_GATE_DENIED');
  assert.ok(denial.reason.includes('当前阶段 alignment'));
});

test('workflow_gate 拒绝非法动作：错误包含当前阶段、被拒动作与下一步', async () => {
  const harness = createHarness();
  await apply(harness.ctx);
  harness.start();
  harness.feed(SKILL_USER_MESSAGE);
  await callGate(harness, 'begin', 'call-begin', { topic: 'gate' });

  const wrong = { action: 'request_requirements_confirm' };
  harness.feed(toolCall('workflow_gate', 'call-wrong', wrong));
  assert.equal(harness.stateOf().phase, 'alignment');
  await assert.rejects(() => harness.tool().execute(wrong, execOf('workflow_gate', wrong, 'call-wrong')), error => {
    assert.ok(error.message.includes('当前阶段 alignment'));
    assert.ok(error.message.includes('request_requirements_confirm'));
    assert.ok(error.message.includes('应完成的下一步'));
    return true;
  });

  // 伪造确认动作（AC5）：投影不推进，工具报错
  const fake = { action: 'confirm' };
  harness.feed(toolCall('workflow_gate', 'call-fake', fake));
  assert.equal(harness.stateOf().phase, 'alignment');
  await assert.rejects(() => harness.tool().execute(fake, execOf('workflow_gate', fake, 'call-fake')), /拒绝动作 confirm/);

  // 事件尚未被折叠（callId 不匹配）时同样拒绝
  await assert.rejects(() => harness.tool().execute(wrong, execOf('workflow_gate', wrong, 'call-not-logged')), /拒绝动作 request_requirements_confirm/);

  // begin 缺少合法 topic
  harness.feed(SKILL_USER_MESSAGE);
  const badBegin = { action: 'begin', topic: 'bad topic' };
  harness.feed(toolCall('workflow_gate', 'call-bad-begin', badBegin));
  await assert.rejects(() => harness.tool().execute(badBegin, execOf('workflow_gate', badBegin, 'call-bad-begin')), /拒绝动作 begin/);
});

test('完整工作流经插件：折叠顺序、卡片模板、守卫分派与最终放行（AC1-AC4/AC8）', async () => {
  const harness = createHarness();
  await apply(harness.ctx);
  harness.start();
  harness.feed(SKILL_USER_MESSAGE);
  const guard = harness.guard();

  const begun = await callGate(harness, 'begin', 'call-begin', { topic: 'gate' });
  // 对齐卡已展示但未回答：写需求规格文档被拒绝（AC1）
  harness.feed(showCard(ALIGNMENT_CARD, 10, alignmentBody()));
  assert.equal(harness.stateOf().pendingCard.shownRev, 10);
  assert.ok(guard(execOf('write', { file_path: '.engineering-workflow/gate/requirements-gate.md', content: 'x' }, 'w1'))?.reason.includes('当前阶段 alignment'));

  // 用户回答对齐卡 → requirements_draft
  harness.feed(answered(ALIGNMENT_CARD, 10, { q1: 'a' }));
  assert.equal(harness.stateOf().phase, 'requirements_draft');
  const requirementsPath = `.engineering-workflow/gate/requirements-gate.md`;
  assert.equal(guard(execOf('write', { file_path: requirementsPath, content: 'x' }, 'w2')), undefined);
  assert.ok(guard(execOf('write', { file_path: '.engineering-workflow/gate/design-gate-01.md', content: 'x' }, 'w3'))?.info.code === 'EWF_GATE_DENIED');
  assert.ok(guard(execOf('write', { file_path: 'src/index.js', content: 'x' }, 'w4'))?.reason.includes('request_requirements_confirm'));

  // 申请需求确认卡并发送模板
  const req = await callGate(harness, 'request_requirements_confirm', 'call-req');
  assert.equal(req.pendingCard.id, REQUIREMENTS_CARD);
  assert.equal(req.askUser.questions[0].id, 'decision');
  assert.equal(req.askUser.questions[0].recommended, 'pass');
  assert.deepEqual(req.askUser.questions[0].options.map(option => option.value), ['pass', 'revise']);
  assert.equal(guard(execOf('ask_user', req.askUser, 'call-ask-req')), undefined);
  assert.ok(guard(execOf('ask_user', { ...req.askUser, questions: [{ ...req.askUser.questions[0], recommended: 'revise' }] }, 'call-ask-bad'))?.info.code === 'EWF_GATE_DENIED');

  // 展示需求确认卡；用户选 revise → 退回 requirements_draft（AC8）
  harness.feed(showCard(REQUIREMENTS_CARD, 20, confirmBody()));
  harness.feed(answered(REQUIREMENTS_CARD, 20, { decision: 'revise' }));
  assert.equal(harness.stateOf().phase, 'requirements_draft');
  assert.ok(guard(execOf('write', { file_path: 'src/index.js', content: 'x' }, 'w5'))?.reason.includes('当前阶段 requirements_draft'));

  // 重新申请并展示、回答 pass → requirements_confirmed
  const req2 = await callGate(harness, 'request_requirements_confirm', 'call-req-2');
  assert.equal(req2.pendingCard.id, 'ewf-1-requirements_confirm-3');
  harness.feed(showCard('ewf-1-requirements_confirm-3', 21, confirmBody()));
  // 旧卡回答（rev 20、旧 id）不推进
  harness.feed(answered(REQUIREMENTS_CARD, 20, { decision: 'pass' }));
  assert.equal(harness.stateOf().phase, 'requirements_draft');
  harness.feed(answered('ewf-1-requirements_confirm-3', 21, { decision: 'pass' }));
  assert.equal(harness.stateOf().phase, 'requirements_confirmed');
  assert.equal(guard(execOf('write', { file_path: '.engineering-workflow/gate/design-gate-01.md', content: 'x' }, 'w6')), undefined);
  assert.ok(guard(execOf('write', { file_path: 'src/index.js', content: 'x' }, 'w7'))?.reason.includes('request_design_confirm'));
  assert.ok(guard(execOf('subagent', { description: 'x', prompt: 'y' }, 'call-sub'))?.info.code === 'EWF_GATE_DENIED');

  // 申请设计确认卡并回答 pass → design_confirmed
  const design = await callGate(harness, 'request_design_confirm', 'call-design');
  assert.equal(design.pendingCard.id, 'ewf-1-design_confirm-4');
  harness.feed(showCard('ewf-1-design_confirm-4', 30, confirmBody()));
  harness.feed(answered('ewf-1-design_confirm-4', 30, { decision: 'pass' }));
  assert.equal(harness.stateOf().phase, 'design_confirmed');
  assert.equal(guard(execOf('write', { file_path: 'src/index.js', content: 'x' }, 'w8')), undefined);
  assert.equal(guard(execOf('subagent', { description: 'x', prompt: 'y' }, 'call-sub-2')), undefined);

  // finish 关闭门禁
  const done = await callGate(harness, 'finish', 'call-finish');
  assert.equal(done.phase, 'completed');
  assert.equal(done.active, false);
  assert.equal(guard(execOf('write', { file_path: 'src/index.js', content: 'x' }, 'w9')), undefined);

  // 持久化后经 stateSchema 恢复仍可继续折叠
  const persisted = JSON.parse(JSON.stringify(harness.stateOf()));
  assert.deepEqual(harness.definition().stateSchema.parse(persisted), harness.stateOf());
  const reactivated = harness.feed(SKILL_USER_MESSAGE);
  assert.equal(reactivated.phase, 'alignment');
  assert.equal(reactivated.workflowSeq, 2);
});

test('PTC 子调用事件按 subCallId 折叠并驱动工具执行', async () => {
  const harness = createHarness();
  await apply(harness.ctx);
  harness.start();
  harness.feed(SKILL_USER_MESSAGE);
  const args = { action: 'begin', topic: 'gate' };
  const subCallId = 'call-run:ptc:1';
  harness.feed({ type: 'tool/ptc-dispatch-start', data: { rootCallId: 'call-run', parentCallId: 'call-run', subCallId, name: 'workflow_gate', arguments: args } });
  const result = await harness.tool().execute(args, execOf('workflow_gate', args, subCallId));
  assert.equal(result.phase, 'alignment');
  assert.equal(result.pendingCard.id, ALIGNMENT_CARD);
  assert.deepEqual(harness.stateOf().lastAction, { callId: subCallId, action: 'begin' });
});

test('投影按会话隔离：未加载技能的普通会话不受拦截（AC7）', async () => {
  const harness = createHarness();
  await apply(harness.ctx);
  const workflowSession = sessionOf('workflow-session');
  const plainSession = sessionOf('plain-session');
  harness.start(workflowSession);
  harness.start(plainSession);
  harness.feed(SKILL_USER_MESSAGE, workflowSession);
  await callGate(harness, 'begin', 'call-begin', { topic: 'gate' }, workflowSession);

  const guard = harness.guard();
  const writeArgs = { file_path: 'src/index.js', content: 'x' };
  // 工作流会话：alignment 阶段拒绝

  const denied = guard({ ...execOf('write', writeArgs, 'w1'), agent: { session: workflowSession } });
  assert.equal(denied.info.code, 'EWF_GATE_DENIED');
  // 普通会话：未激活，放行
  assert.equal(guard({ ...execOf('write', writeArgs, 'w2'), agent: { session: plainSession } }), undefined);
  assert.equal(guard({ ...execOf('subagent', { description: 'x', prompt: 'y' }, 's2'), agent: { session: plainSession } }), undefined);
  // 折叠普通会话的无关事件不影响工作流会话状态
  const before = harness.stateOf(workflowSession);
  harness.feed({ type: 'tool/call', data: { callId: 'c1', name: 'write', arguments: JSON.stringify(writeArgs) } }, plainSession);
  assert.equal(harness.stateOf(workflowSession), before);
  assert.equal(harness.stateOf(plainSession).phase, 'inactive');
});

test('注册的守卫通过 readState 读取投影状态并分派各类工具', async () => {
  const harness = createHarness();
  await apply(harness.ctx);
  harness.start();
  harness.feed(SKILL_USER_MESSAGE);
  await callGate(harness, 'begin', 'call-begin', { topic: 'gate' });
  const guard = harness.guard();

  const writeInside = execOf('write', { file_path: '.engineering-workflow/gate/requirements-gate.md', content: 'x' }, 'w1');
  const deniedWrite = guard(writeInside);
  assert.equal(deniedWrite.info.name, 'EngineeringWorkflowGateError');
  assert.equal(deniedWrite.info.code, 'EWF_GATE_DENIED');
  assert.ok(deniedWrite.reason.includes('alignment'));
  assert.equal(guard(execOf('read', { file_path: 'src/index.js' }, 'r1')), undefined);
  assert.equal(guard(execOf('bash', { command: 'echo hi' }, 'b1')), undefined);
  assert.ok(guard(execOf('subagent', { description: 'x', prompt: 'y' }, 's1')).reason.includes('subagent'));
  assert.ok(guard(execOf('team_task_create', { subject: 'x', description: 'y' }, 't1')).reason.includes('team_task_create'));
  assert.equal(guard(execOf('team_task_list', {}, 't2')), undefined);

  // 对齐卡模板已通过校验；缺少推荐项的自拟对齐问题被拒绝
  const begun = harness.stateOf().pendingCard.id;
  const template = harness.tool().output.render({}, { ok: true });
  assert.ok(template.length === 1);
  const validQuestion = { id: begun, title: '对齐', questions: [{ id: 'q1', prompt: 'p', options: [{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }], recommended: 'a' }] };
  assert.equal(guard(execOf('ask_user', validQuestion, 'a1')), undefined);
  const invalidQuestion = { id: begun, title: '对齐', questions: [{ id: 'q1', prompt: 'p', options: [{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }] }] };
  const askDenied = guard(execOf('ask_user', invalidQuestion, 'a2'));
  assert.ok(askDenied.reason.includes('recommended'));
  assert.ok(askDenied.reason.includes(begun));
});

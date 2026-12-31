import test from 'node:test';
import assert from 'node:assert/strict';

import { Config, apply, askUserTemplate, gateCommandResult, inject, instructionsFor, name, parseGateCommand } from '../index.js';
import { ASK_TOOL_DEEP_PTC, ASK_TOOL_NATIVE, blankState, foldState } from '../lib/state.js';

const ROOT = '/workspace/project';
const SESSION = { id: 'session-1', header: { cwd: ROOT } };
const sessionOf = id => ({ id, header: { cwd: ROOT } });

const SKILL_USER_MESSAGE = {
  type: 'user/message',
  data: { role: 'user', content: [], source: { kind: 'skill-invocation', name: 'engineering-workflow', form: 'instructions' } },
};
const switchEvent = value => ({
  type: 'command/run',
  data: { commandId: `cmd-${value}`, name: 'workflow-gate', args: ` ${value}`, source: { kind: 'user' } },
});
const ACTIVATE = switchEvent('on');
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
  const registered = {
    definitions: [], tools: [], guards: [], commands: [], preSteps: [], effects: [],
    disposed: 0, unregisteredTools: 0, removedGuards: 0, unregisteredCommands: 0, removedPreSteps: 0,
    skillLookups: [], warnings: [], toolNames: new Set(['ask_user', 'ask_user_question']),
  };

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
      get(name, scope) {
        assert.ok(scope, 'agent is required');
        return registered.toolNames.has(name) ? { name } : undefined;
      },
    },
    commands: {
      register(definition) {
        registered.commands.push(definition);
        return () => { registered.unregisteredCommands += 1; };
      },
    },
    skills: {
      async get(name, options) {
        registered.skillLookups.push({ name, options });
        return registered.skill;
      },
    },
    on(event, handler) {
      if (event !== 'agent/pre-step') return () => {};
      registered.preSteps.push(handler);
      return () => { registered.removedPreSteps += 1; };
    },
    logger: {
      info() {},
      warn(...args) { registered.warnings.push(args); },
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

test('apply 注册投影、workflow_gate 工具、命令与守卫，并在释放时调用 disposer', async () => {
  const harness = createHarness();
  assert.equal(name, 'engineering-workflow-gate');
  assert.deepEqual(inject, ['tools', 'sessionProjections', 'commands', 'skills']);
  await apply(harness.ctx);

  assert.equal(harness.registered.definitions.length, 1);
  const definition = harness.definition();
  assert.equal(definition.key, 'engineeringWorkflowGate');
  assert.equal(definition.stateVersion, 5);
  assert.equal(typeof definition.stateSchema.parse, 'function');
  assert.deepEqual(definition.apply(blankState(), switchEvent('on')), foldState(blankState(), switchEvent('on')));
  assert.equal(typeof definition.wire.viewSchema.parse, 'function');
  assert.equal(typeof definition.wire.view, 'function');
  assert.equal(definition.wire.summary, false);
  assert.deepEqual(definition.init(SESSION.header, 0), blankState());
  assert.deepEqual(definition.stateSchema.parse(blankState()), blankState());
  assert.throws(() => definition.stateSchema.parse({ v: 1 }));
  assert.throws(() => definition.stateSchema.parse({ ...blankState(), v: 3 }));
  assert.throws(() => definition.stateSchema.parse({ ...blankState(), v: 4 }));
  assert.throws(() => definition.stateSchema.parse(null));
  assert.equal(Config['~standard'].vendor, 'schemastery');

  assert.equal(harness.registered.tools.length, 1);
  const tool = harness.tool();
  assert.equal(tool.name, 'workflow_gate');
  assert.equal(tool.resident, true);
  assert.equal(typeof tool.execute, 'function');
  assert.equal(typeof tool.output.render, 'function');
  assert.ok(tool.description.includes('rework'));
  assert.ok(tool.description.includes('裁剪'));
  assert.deepEqual(tool.parameters.required, ['action']);
  assert.deepEqual(tool.parameters.properties.action.enum, ['status', 'begin', 'request_alignment', 'request_requirements_confirm', 'request_design_confirm', 'advance', 'rework', 'finish']);
  assert.equal(typeof tool.parameters.properties.topic.description, 'string');

  assert.equal(harness.registered.guards.length, 1);
  assert.equal(typeof harness.guard(), 'function');
  assert.equal(harness.registered.commands.length, 1);
  assert.equal(harness.registered.commands[0].name, 'workflow-gate');
  assert.equal(harness.registered.commands[0].input.hint, 'on | off | cancel | trim <design|coding|review>=<on|off>');
  assert.equal(typeof harness.registered.commands[0].handler, 'function');
  assert.equal(harness.registered.preSteps.length, 1);
  assert.deepEqual(parseGateCommand(' TRIM DESIGN=OFF CODING=ON '), { type: 'trim', changes: { design: false, coding: true } });
  assert.equal(parseGateCommand('maybe'), null);

  assert.deepEqual(harness.registered.effects.map(entry => entry.label), [
    'engineering-workflow-gate: projection',
    'engineering-workflow-gate: tool',
    'engineering-workflow-gate: guard',
    'engineering-workflow-gate: command',
    'engineering-workflow-gate: skill-inject',
  ]);
  for (const entry of harness.registered.effects) {
    assert.equal(typeof entry.disposer, 'function');
    entry.disposer();
  }
  assert.equal(harness.registered.disposed, 1);
  assert.equal(harness.registered.unregisteredTools, 1);
  assert.equal(harness.registered.removedGuards, 1);
  assert.equal(harness.registered.unregisteredCommands, 1);
  assert.equal(harness.registered.removedPreSteps, 1);
});

test('workflow_gate status：未激活会话返回 inactive 且不被守卫拦截', async () => {
  const harness = createHarness();
  await apply(harness.ctx);
  harness.start();

  const result = await callGate(harness, 'status', 'call-status');
  assert.equal(result.action, 'status');
  assert.equal(result.active, false);
  assert.equal(result.phase, 'inactive');
  assert.deepEqual(result.trim, { design: true, coding: true, review: true });
  assert.ok(result.stageConfig.includes('已启用 需求阶段、设计阶段、编码阶段、审核阶段、验收阶段'));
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
  harness.feed(ACTIVATE);

  const result = await callGate(harness, 'begin', 'call-begin', { topic: 'gate' });
  assert.equal(harness.stateOf().phase, 'alignment');
  assert.equal(harness.stateOf().topic, 'gate');
  assert.equal(result.pendingCard.id, ALIGNMENT_CARD);
  assert.deepEqual(result.pendingCard, { id: ALIGNMENT_CARD, kind: 'alignment', shownRev: null });
  assert.equal(result.askUser.id, ALIGNMENT_CARD);
  assert.ok(result.instructions.length >= 3);
  assert.ok(result.next.includes(ALIGNMENT_CARD));
  assert.ok(result.message.includes(ALIGNMENT_CARD));

  assert.equal(harness.guard()(execOf('ask_user', result.askUser, 'call-ask')), undefined);
  const denial = harness.guard()(execOf('write', { file_path: '.engineering-workflow/gate/requirements-gate.md', content: 'x' }, 'call-write'));
  assert.equal(denial.info.code, 'EWF_GATE_DENIED');
  assert.ok(denial.reason.includes('当前阶段 alignment'));
});

test('workflow_gate 拒绝非法动作：错误包含当前阶段、被拒动作与下一步', async () => {
  const harness = createHarness();
  await apply(harness.ctx);
  harness.start();
  harness.feed(ACTIVATE);
  await callGate(harness, 'begin', 'call-begin', { topic: 'gate' });

  const wrong = { action: 'request_requirements_confirm' };
  harness.feed(toolCall('workflow_gate', 'call-wrong', wrong));
  assert.equal(harness.stateOf().phase, 'alignment');
  await assert.rejects(() => harness.tool().execute(wrong, execOf('workflow_gate', wrong, 'call-wrong')), error => {
    assert.ok(error.message.includes('当前阶段 alignment'));
    assert.ok(error.message.includes('request_requirements_confirm'));
    assert.ok(error.message.includes('应完成的下一步'));
    assert.ok(error.message.includes('不要尝试关闭工作流开关或绕过门禁'));
    return true;
  });

  for (const action of ['confirm', 'cancel', 'request_cancel', 'trim']) {
    const fake = { action };
    const callId = `call-fake-${action}`;
    harness.feed(toolCall('workflow_gate', callId, fake));
    assert.equal(harness.stateOf().phase, 'alignment');
    await assert.rejects(() => harness.tool().execute(fake, execOf('workflow_gate', fake, callId)), new RegExp(`拒绝动作 ${action}`));
  }

  // 阶段不合法的高级动作：advance / rework / finish 在 alignment 均被拒绝
  for (const action of ['advance', 'rework', 'finish']) {
    const args = { action };
    const callId = `call-early-${action}`;
    harness.feed(toolCall('workflow_gate', callId, args));
    assert.equal(harness.stateOf().phase, 'alignment');
    await assert.rejects(() => harness.tool().execute(args, { ...execOf('workflow_gate', args, callId), agent: { session: SESSION } }), new RegExp(`拒绝动作 ${action}`));
  }

  // 事件尚未被折叠（callId 不匹配）时同样拒绝
  await assert.rejects(() => harness.tool().execute(wrong, execOf('workflow_gate', wrong, 'call-not-logged')), /拒绝动作 request_requirements_confirm/);

  // begin 缺少合法 topic
  harness.feed(ACTIVATE);
  const badBegin = { action: 'begin', topic: 'bad topic' };
  harness.feed(toolCall('workflow_gate', 'call-bad-begin', badBegin));
  await assert.rejects(() => harness.tool().execute(badBegin, execOf('workflow_gate', badBegin, 'call-bad-begin')), /拒绝动作 begin/);
});

test('完整工作流经插件：五阶段推进、回退、卡片模板、守卫分派、rework 与 finish 自动新对齐', async () => {
  const harness = createHarness();
  await apply(harness.ctx);
  harness.start();
  harness.feed(ACTIVATE);
  const guard = harness.guard();

  const begun = await callGate(harness, 'begin', 'call-begin', { topic: 'gate' });
  assert.equal(begun.pendingCard.id, ALIGNMENT_CARD);
  harness.feed(showCard(ALIGNMENT_CARD, 10, alignmentBody()));
  assert.equal(harness.stateOf().pendingCard.shownRev, 10);
  assert.ok(guard(execOf('write', { file_path: '.engineering-workflow/gate/requirements-gate.md', content: 'x' }, 'w1'))?.reason.includes('当前阶段 alignment'));
  assert.ok(guard(execOf('subagent', { description: 'x', prompt: 'y' }, 's0'))?.info.code === 'EWF_GATE_DENIED');

  // 用户回答对齐卡 → requirements_draft
  harness.feed(answered(ALIGNMENT_CARD, 10, { q1: 'a' }));
  assert.equal(harness.stateOf().phase, 'requirements_draft');
  const requirementsPath = '.engineering-workflow/gate/requirements-gate.md';
  assert.equal(guard(execOf('write', { file_path: requirementsPath, content: 'x' }, 'w2')), undefined);
  assert.ok(guard(execOf('write', { file_path: '.engineering-workflow/gate/design-gate-01.md', content: 'x' }, 'w3'))?.info.code === 'EWF_GATE_DENIED');
  assert.ok(guard(execOf('write', { file_path: 'src/index.js', content: 'x' }, 'w4'))?.reason.includes('request_requirements_confirm'));

  // 申请需求确认卡并发送模板
  const req = await callGate(harness, 'request_requirements_confirm', 'call-req');
  assert.equal(req.pendingCard.id, REQUIREMENTS_CARD);
  assert.equal(req.askUser.questions[0].id, 'decision');
  assert.equal(req.askUser.questions[0].recommended, 'pass');
  assert.deepEqual(req.askUser.questions[0].options.map(option => option.value), ['pass', 'revise']);
  assert.ok(req.askUser.subtitle.includes('按启用阶段'));
  assert.ok(req.instructions.some(line => line.includes('自动跳过裁剪阶段')));
  assert.equal(guard(execOf('ask_user', req.askUser, 'call-ask-req')), undefined);
  assert.ok(guard(execOf('ask_user', { ...req.askUser, questions: [{ ...req.askUser.questions[0], recommended: 'revise' }] }, 'call-ask-bad'))?.info.code === 'EWF_GATE_DENIED');

  // 展示需求确认卡；用户选 revise → 退回 requirements_draft（AC8）
  harness.feed(showCard(REQUIREMENTS_CARD, 20, confirmBody()));
  harness.feed(answered(REQUIREMENTS_CARD, 20, { decision: 'revise' }));
  assert.equal(harness.stateOf().phase, 'requirements_draft');
  assert.ok(guard(execOf('write', { file_path: 'src/index.js', content: 'x' }, 'w5'))?.reason.includes('当前阶段 requirements_draft'));

  // 重新申请并展示、回答 pass → design_draft（自动进入设计阶段）
  const req2 = await callGate(harness, 'request_requirements_confirm', 'call-req-2');
  assert.equal(req2.pendingCard.id, 'ewf-1-requirements_confirm-3');
  harness.feed(showCard('ewf-1-requirements_confirm-3', 21, confirmBody()));
  harness.feed(answered(REQUIREMENTS_CARD, 20, { decision: 'pass' }));
  assert.equal(harness.stateOf().phase, 'requirements_draft');
  harness.feed(answered('ewf-1-requirements_confirm-3', 21, { decision: 'pass' }));
  assert.equal(harness.stateOf().phase, 'design_draft');
  assert.equal(guard(execOf('write', { file_path: '.engineering-workflow/gate/design-gate-01.md', content: 'x' }, 'w6')), undefined);
  assert.ok(guard(execOf('write', { file_path: 'src/index.js', content: 'x' }, 'w7'))?.reason.includes('request_design_confirm'));
  assert.ok(guard(execOf('subagent', { description: 'x', prompt: 'y' }, 'call-sub'))?.info.code === 'EWF_GATE_DENIED');

  // 设计确认卡 pass → coding
  const design = await callGate(harness, 'request_design_confirm', 'call-design');
  assert.equal(design.pendingCard.id, 'ewf-1-design_confirm-4');
  assert.ok(guard(execOf('write', { file_path: 'src/index.js', content: 'x' }, 'w7b'))?.reason.includes('ewf-1-design_confirm-4'));
  harness.feed(showCard('ewf-1-design_confirm-4', 30, confirmBody()));
  harness.feed(answered('ewf-1-design_confirm-4', 30, { decision: 'pass' }));
  assert.equal(harness.stateOf().phase, 'coding');
  assert.equal(guard(execOf('write', { file_path: 'src/index.js', content: 'x' }, 'w8')), undefined);
  assert.equal(guard(execOf('subagent', { description: 'x', prompt: 'y' }, 'call-sub-2')), undefined);
  assert.equal(guard(execOf('team_task_create', { subject: 'x', description: 'y' }, 'call-team-2')), undefined);

  // 编码完成 advance → reviewing；审核不通过 rework → coding；再 advance → reviewing → acceptance
  const toReview = await callGate(harness, 'advance', 'call-adv-review');
  assert.equal(toReview.phase, 'reviewing');
  assert.ok(toReview.next.includes('advance'));
  assert.ok(toReview.next.includes('rework'));
  assert.equal(guard(execOf('write', { file_path: 'src/index.js', content: 'x' }, 'w9')), undefined);
  assert.equal(guard(execOf('subagent', { description: 'x', prompt: 'y' }, 'call-sub-3')), undefined);

  const backToCoding = await callGate(harness, 'rework', 'call-rework-1');
  assert.equal(backToCoding.phase, 'coding');
  assert.deepEqual(harness.stateOf().lastAction, { callId: 'call-rework-1', action: 'rework' });
  assert.ok(backToCoding.message.includes('已退回'));
  assert.ok(backToCoding.next.includes('advance'));

  await callGate(harness, 'advance', 'call-adv-review-2');
  const toAcceptance = await callGate(harness, 'advance', 'call-adv-accept');
  assert.equal(toAcceptance.phase, 'acceptance');
  assert.ok(toAcceptance.next.includes('finish'));
  assert.ok(toAcceptance.next.includes('rework'));
  assert.equal(guard(execOf('write', { file_path: 'src/index.js', content: 'x' }, 'w10')), undefined);

  // 验收不通过 rework → coding；再推进到 acceptance 并 finish
  const reworkAcceptance = await callGate(harness, 'rework', 'call-rework-2');
  assert.equal(reworkAcceptance.phase, 'coding');
  await callGate(harness, 'advance', 'call-adv-review-3');
  await callGate(harness, 'advance', 'call-adv-accept-2');
  assert.equal(harness.stateOf().phase, 'acceptance');

  const done = await callGate(harness, 'finish', 'call-finish');
  assert.equal(done.phase, 'alignment');
  assert.equal(done.active, true);
  assert.equal(done.topic, '');
  assert.equal(harness.stateOf().phase, 'alignment');
  assert.equal(harness.stateOf().workflowSeq, 2);
  assert.equal(harness.stateOf().pendingCard, null);
  assert.deepEqual(harness.stateOf().lastAction, { callId: 'call-finish', action: 'finish' });
  assert.ok(done.message.includes('工作流已完成并自动进入新一轮需求对齐'));
  assert.ok(done.message.includes('workflowSeq=2'));
  assert.ok(done.message.includes('开关保持开启'));
  assert.ok(done.instructions[0].includes('自动进入新一轮需求对齐'));
  assert.ok(done.instructions[0].includes('可直接调用 begin'));
  assert.ok(done.instructions[0].includes('只有用户可关闭开关或取消工作流'));
  // finish 后回到新一轮 alignment，守卫重新拦截写入与派发
  assert.ok(guard(execOf('write', { file_path: 'src/index.js', content: 'x' }, 'w11'))?.reason.includes('当前阶段 alignment'));
  assert.ok(guard(execOf('subagent', { description: 'x', prompt: 'y' }, 'call-sub-4'))?.info.code === 'EWF_GATE_DENIED');

  // 可以直接开始下一轮（新卡片 ID 使用 workflowSeq 2）
  const nextRound = await callGate(harness, 'begin', 'call-begin-2', { topic: 'gate' });
  assert.equal(nextRound.pendingCard.id, 'ewf-2-alignment-1');

  // 持久化后经 stateSchema 恢复仍可继续折叠
  const persisted = JSON.parse(JSON.stringify(harness.stateOf()));
  assert.deepEqual(harness.definition().stateSchema.parse(persisted), harness.stateOf());
  const beforeRepeat = harness.stateOf();
  assert.ok(Object.is(harness.feed(ACTIVATE), beforeRepeat));
  const off = harness.feed(switchEvent('off'));
  assert.equal(off.active, false);
  const reactivated = harness.feed(ACTIVATE);
  assert.equal(reactivated.phase, 'alignment');
  assert.equal(reactivated.workflowSeq, 3);
});

test('PTC 子调用事件按 subCallId 折叠并驱动工具执行', async () => {
  const harness = createHarness();
  await apply(harness.ctx);
  harness.start();
  harness.feed(ACTIVATE);
  const args = { action: 'begin', topic: 'gate' };
  const subCallId = 'call-run:ptc:1';
  harness.feed({ type: 'tool/ptc-dispatch-start', data: { rootCallId: 'call-run', parentCallId: 'call-run', subCallId, name: 'workflow_gate', arguments: args } });
  const result = await harness.tool().execute(args, execOf('workflow_gate', args, subCallId));
  assert.equal(result.phase, 'alignment');
  assert.equal(result.pendingCard.id, ALIGNMENT_CARD);
  assert.deepEqual(harness.stateOf().lastAction, { callId: subCallId, action: 'begin' });
});

test('投影按会话隔离：未打开开关的普通会话不受拦截（AC7）', async () => {
  const harness = createHarness();
  await apply(harness.ctx);
  const workflowSession = sessionOf('workflow-session');
  const plainSession = sessionOf('plain-session');
  harness.start(workflowSession);
  harness.start(plainSession);
  harness.feed(ACTIVATE, workflowSession);
  await callGate(harness, 'begin', 'call-begin', { topic: 'gate' }, workflowSession);

  const guard = harness.guard();
  const writeArgs = { file_path: 'src/index.js', content: 'x' };
  const denied = guard({ ...execOf('write', writeArgs, 'w1'), agent: { session: workflowSession } });
  assert.equal(denied.info.code, 'EWF_GATE_DENIED');
  assert.equal(guard({ ...execOf('write', writeArgs, 'w2'), agent: { session: plainSession } }), undefined);
  assert.equal(guard({ ...execOf('subagent', { description: 'x', prompt: 'y' }, 's2'), agent: { session: plainSession } }), undefined);
  const before = harness.stateOf(workflowSession);
  harness.feed({ type: 'tool/call', data: { callId: 'c1', name: 'write', arguments: JSON.stringify(writeArgs) } }, plainSession);
  assert.equal(harness.stateOf(workflowSession), before);
  assert.equal(harness.stateOf(plainSession).phase, 'inactive');
});

test('注册的守卫通过 readState 读取投影状态并分派各类工具', async () => {
  const harness = createHarness();
  await apply(harness.ctx);
  harness.start();
  harness.feed(ACTIVATE);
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

test('/workflow-gate 命令解析 on/off/cancel/trim 并校验状态可执行时机', async () => {
  const harness = createHarness();
  await apply(harness.ctx);
  harness.start();
  const command = harness.registered.commands[0];
  const agent = { session: SESSION };
  const USAGE = '用法：/workflow-gate on | off | cancel | trim <design|coding|review>=<on|off>';

  // 语法校验（未传 agent 时只做语法判断）
  assert.deepEqual(command.handler({ rawInput: ' on' }), { kind: 'success' });
  assert.deepEqual(command.handler({ rawInput: ' off' }), { kind: 'success' });
  assert.deepEqual(command.handler({ rawInput: ' cancel' }), { kind: 'success' });
  assert.deepEqual(command.handler({ rawInput: ' trim design=off' }), { kind: 'success' });
  assert.deepEqual(command.handler({ rawInput: ' maybe' }), { kind: 'error', text: USAGE });
  assert.deepEqual(gateCommandResult(''), { kind: 'error', text: USAGE });
  assert.deepEqual(gateCommandResult('on extra'), { kind: 'error', text: USAGE });

  // 未开启时 cancel 被拒绝，trim 允许；开启后 trim 被拒绝，cancel 允许
  assert.deepEqual(command.handler({ rawInput: ' cancel', agent }), { kind: 'error', text: '当前没有进行中的工程化工作流，无法取消。' });
  assert.deepEqual(command.handler({ rawInput: ' trim design=off', agent }), { kind: 'success' });
  assert.deepEqual(command.handler({ rawInput: ' TRIM DESIGN=OFF CODING=ON', agent }), { kind: 'success' });
  harness.feed(ACTIVATE);
  assert.deepEqual(command.handler({ rawInput: ' trim design=off', agent }), { kind: 'error', text: '运行中不可修改裁剪项，请先关闭工作流开关。' });
  assert.deepEqual(command.handler({ rawInput: ' cancel', agent }), { kind: 'success' });
  harness.feed(switchEvent('cancel'));
  assert.equal(harness.stateOf().phase, 'cancelled');
  assert.deepEqual(command.handler({ rawInput: ' cancel', agent }), { kind: 'error', text: '当前没有进行中的工程化工作流，无法取消。' });
  assert.deepEqual(command.handler({ rawInput: ' trim design=off', agent }), { kind: 'success' });
  assert.deepEqual(command.handler({ rawInput: ' trim design=maybe', agent }), { kind: 'error', text: USAGE });
  assert.deepEqual(command.handler({ rawInput: ' on', agent }), { kind: 'success' });

  // 状态读取失败返回 error
  const failingRead = gateCommandResult(' on', () => { throw new Error('projection missing'); }, agent);
  assert.equal(failingRead.kind, 'error');
  assert.ok(failingRead.text.includes('无法读取'));
  const undefinedState = gateCommandResult(' cancel', () => undefined, agent);
  assert.equal(undefinedState.kind, 'error');
  assert.ok(undefinedState.text.includes('无法读取'));
});

test('command/run 先折叠再调用处理器：合法 cancel 返回 success，非进行中或重复 cancel 返回 error', async () => {
  const harness = createHarness();
  await apply(harness.ctx);
  harness.start();
  const agent = { session: SESSION };
  const cancel = commandId => ({ type: 'command/run', data: { commandId, name: 'workflow-gate', args: ' cancel', source: { kind: 'user' } } });
  // 未开启：折叠忽略（状态不变），处理器返回 error
  harness.feed(cancel('cmd-cancel-0'));
  assert.deepEqual(harness.registered.commands[0].handler({ rawInput: ' cancel', agent, commandId: 'cmd-cancel-0' }), { kind: 'error', text: '当前没有进行中的工程化工作流，无法取消。' });
  harness.feed(ACTIVATE);
  // 进行中：command/run 已折叠为 cancelled 后处理器才运行，仍应返回 success
  harness.feed(cancel('cmd-cancel-1'));
  assert.equal(harness.stateOf().phase, 'cancelled');
  assert.deepEqual(harness.registered.commands[0].handler({ rawInput: ' cancel', agent, commandId: 'cmd-cancel-1' }), { kind: 'success' });
  // 已取消后重复 cancel：折叠不再改变状态，处理器返回 error
  harness.feed(cancel('cmd-cancel-2'));
  assert.deepEqual(harness.registered.commands[0].handler({ rawInput: ' cancel', agent, commandId: 'cmd-cancel-2' }), { kind: 'error', text: '当前没有进行中的工程化工作流，无法取消。' });
});

test('开关关闭后守卫放行并保留 skillLoaded 标记，不裁剪已记录内容', async () => {
  const harness = createHarness();
  await apply(harness.ctx);
  harness.start();
  harness.feed(ACTIVATE);
  harness.feed(SKILL_USER_MESSAGE);
  await callGate(harness, 'begin', 'call-begin', { topic: 'gate' });
  assert.ok(harness.guard()(execOf('write', { file_path: 'src/index.js', content: 'x' }, 'w1'))?.info.code === 'EWF_GATE_DENIED');

  harness.feed(switchEvent('off'));
  assert.equal(harness.stateOf().active, false);
  assert.equal(harness.stateOf().phase, 'inactive');
  assert.equal(harness.stateOf().pendingCard, null);
  assert.equal(harness.stateOf().skillLoaded, true);
  assert.equal(harness.guard()(execOf('write', { file_path: 'src/index.js', content: 'x' }, 'w2')), undefined);
  assert.equal(harness.guard()(execOf('subagent', { description: 'x', prompt: 'y' }, 's2')), undefined);
});

test('开关打开且技能未加载时，agent/pre-step 注入一次技能内容与含裁剪摘要的阶段上下文', async () => {
  const harness = createHarness();
  harness.registered.skill = {
    name: 'engineering-workflow',
    provider: 'test',
    resourceBase: { kind: 'directory', path: '/skills/engineering-workflow' },
    content: '# skill body',
  };
  await apply(harness.ctx);
  harness.start();
  const agent = { session: SESSION };
  const step = messages => harness.registered.preSteps[0](
    { agent, messages, signal: new AbortController().signal },
    async () => ({ kind: 'enter', messages: [] }),
  );

  let decision = await step([{ source: { kind: 'user' }, content: [{ type: 'text', text: '你好' }] }]);
  assert.deepEqual(decision.messages, []);
  assert.equal(harness.registered.skillLookups.length, 0);

  harness.feed(ACTIVATE);
  decision = await step([{ source: { kind: 'user' }, content: [{ type: 'text', text: '开始' }] }]);
  assert.equal(decision.messages.length, 2);
  const message = decision.messages[0];
  assert.equal(message.role, 'user');
  assert.equal(typeof message.id, 'string');
  assert.deepEqual(message.source, { kind: 'skill-invocation', name: 'engineering-workflow', form: 'instructions' });
  assert.ok(message.content[0].text.includes('<skill_content name="engineering-workflow">'));
  assert.ok(message.content[0].text.includes('# skill body'));
  const context = decision.messages[1];
  assert.equal(context.role, 'user');
  assert.deepEqual(context.source, { kind: 'engineering-workflow-phase', phase: 'alignment', workflowSeq: 1 });
  assert.ok(context.content[0].text.includes('当前阶段 alignment'));
  assert.ok(context.content[0].text.includes('workflow_gate begin'));
  assert.ok(context.content[0].text.includes('不要自行关闭工作流开关'));
  assert.ok(context.content[0].text.includes('阶段配置：已启用 需求阶段、设计阶段、编码阶段、审核阶段、验收阶段；已裁剪 无。'));
  assert.equal(harness.registered.skillLookups.length, 1);
  assert.equal(harness.registered.skillLookups[0].name, 'engineering-workflow');
  assert.equal(harness.registered.skillLookups[0].options.cwd, ROOT);
  assert.equal(harness.registered.skillLookups[0].options.scope, agent);

  harness.feed({ type: 'user/message', data: message });
  harness.feed({ type: 'user/message', data: { role: 'user', content: context.content, source: context.source } });
  assert.equal(harness.stateOf().skillLoaded, true);
  assert.equal(harness.stateOf().contextKey, '1:alignment');
  decision = await step([{ source: { kind: 'user' }, content: [{ type: 'text', text: '下一轮' }] }]);
  assert.deepEqual(decision.messages, []);
  assert.equal(harness.registered.skillLookups.length, 1);
});

test('技能已加载过时打开开关不再重复注入', async () => {
  const harness = createHarness();
  harness.registered.skill = { name: 'engineering-workflow', provider: 'test', content: '# skill body' };
  await apply(harness.ctx);
  harness.start();
  harness.feed(SKILL_USER_MESSAGE);
  harness.feed(ACTIVATE);
  assert.equal(harness.stateOf().active, true);
  assert.equal(harness.stateOf().skillLoaded, true);

  const decision = await harness.registered.preSteps[0](
    { agent: { session: SESSION }, messages: [], signal: new AbortController().signal },
    async () => ({ kind: 'enter', messages: [] }),
  );
  assert.equal(decision.messages.length, 1);
  assert.deepEqual(decision.messages[0].source, { kind: 'engineering-workflow-phase', phase: 'alignment', workflowSeq: 1 });
  assert.equal(harness.registered.skillLookups.length, 0);
});

test('没有 Deep PTC 问题卡时自动降级 ask_user_question（模板、指引、守卫与原生推进）', async () => {
  const harness = createHarness();
  harness.registered.toolNames = new Set(['ask_user_question']);
  harness.registered.skill = { name: 'engineering-workflow', provider: 'test', content: '# skill body' };
  await apply(harness.ctx);
  harness.start();
  harness.feed(ACTIVATE);

  const decision = await harness.registered.preSteps[0](
    { agent: { session: SESSION }, messages: [], signal: new AbortController().signal },
    async () => ({ kind: 'enter', messages: [] }),
  );
  assert.equal(decision.messages.length, 2);
  const context = decision.messages.find(message => message.source?.kind === 'engineering-workflow-phase');
  assert.ok(context.content[0].text.includes('ask_user_question'));
  assert.ok(context.content[0].text.includes('workflow_gate begin'));
  assert.ok(context.content[0].text.includes('不要自行关闭工作流开关'));

  const status = await callGate(harness, 'status', 'call-status');
  assert.equal(status.askTool, 'ask_user_question');
  assert.ok(status.next.includes('ask_user_question'));

  const begin = await callGate(harness, 'begin', 'call-begin', { topic: 'native' });
  assert.equal(begin.askTool, 'ask_user_question');
  assert.equal(begin.pendingCard.id, ALIGNMENT_CARD);
  assert.ok(Array.isArray(begin.askUser.questions));
  assert.equal(begin.askUser.id, undefined);
  assert.ok(begin.message.includes('ask_user_question'));
  assert.ok(begin.instructions.some(line => line.includes('ask_user_question')));

  const guard = exec => harness.guard()(exec);
  assert.equal(guard(execOf('ask_user_question', begin.askUser, 'ask-align')), undefined);
  const badAsk = guard(execOf('ask_user_question', { questions: [] }, 'ask-bad'));
  assert.ok(badAsk?.reason.includes('ask_user_question'));
  assert.ok(badAsk?.reason.includes('当前阶段 alignment'));
  assert.ok(badAsk?.reason.includes('不要尝试关闭工作流开关'));
  const deniedWrite = guard(execOf('write', { file_path: 'src/index.js', content: 'x' }, 'w-native'));
  assert.ok(deniedWrite?.reason.includes('ask_user_question'));
  assert.ok(deniedWrite?.reason.includes('不要尝试关闭工作流开关'));

  harness.feed(toolCall('ask_user_question', 'ask-align', begin.askUser));
  assert.equal(harness.stateOf().pendingCard.nativeCallId, 'ask-align');
  harness.feed({
    type: 'tool/result',
    data: { message: { toolCallId: 'ask-align', content: [{ type: 'text', text: JSON.stringify({ answers: [{ id: 'q1', selected: ['方案A'] }] }) }] } },
  });
  assert.equal(harness.stateOf().phase, 'requirements_draft');
  assert.equal(harness.stateOf().pendingCard, null);

  const req = await callGate(harness, 'request_requirements_confirm', 'call-req');
  assert.equal(req.askUser.id, undefined);
  assert.equal(req.askUser.questions[0].id, 'decision');
  assert.ok(req.askUser.questions[0].options.some(option => /pass/i.test(option.label)));
  assert.ok(req.askUser.questions[0].options.some(option => /revise/i.test(option.label)));
  assert.ok(req.instructions.some(line => line.includes('自动跳过裁剪阶段')));
  assert.equal(guard(execOf('ask_user_question', req.askUser, 'ask-req')), undefined);
  const invalidConfirm = guard(execOf('ask_user_question', { questions: [{ id: 'decision', question: '确认？', options: [{ label: '确认' }] }] }, 'ask-req-bad'));
  assert.ok(invalidConfirm?.reason.includes('pass'));

  harness.feed(toolCall('ask_user_question', 'ask-req', req.askUser));
  harness.feed({
    type: 'tool/result',
    data: { message: { toolCallId: 'ask-req', content: [{ type: 'text', text: JSON.stringify({ answers: [{ id: 'decision', selected: ['确认通过 (pass)'] }] }) }] } },
  });
  assert.equal(harness.stateOf().phase, 'design_draft');

  const design = await callGate(harness, 'request_design_confirm', 'call-design');
  assert.equal(design.askUser.id, undefined);
  assert.equal(design.pendingCard.id, 'ewf-1-design_confirm-3');
  harness.feed(toolCall('ask_user_question', 'ask-design', design.askUser));
  harness.feed({
    type: 'tool/result',
    data: { message: { toolCallId: 'ask-design', content: [{ type: 'text', text: JSON.stringify({ answers: [{ id: 'decision', selected: ['确认通过 (pass)'] }] }) }] } },
  });
  assert.equal(harness.stateOf().phase, 'coding');
});

test('确认卡模板与指引移除取消卡并说明自动跳过裁剪阶段', () => {
  for (const askTool of [ASK_TOOL_DEEP_PTC, ASK_TOOL_NATIVE]) {
    assert.equal(askUserTemplate('cancel', 'ewf-1-cancel-2', askTool), null);
    assert.deepEqual(instructionsFor('cancel', 'ewf-1-cancel-2', askTool), []);
    const reqTemplate = askUserTemplate('requirements_confirm', REQUIREMENTS_CARD, askTool);
    const designTemplate = askUserTemplate('design_confirm', DESIGN_CARD, askTool);
    if (askTool === ASK_TOOL_NATIVE) {
      assert.ok(reqTemplate.questions[0].options[0].label.includes('pass'));
      assert.ok(instructionsFor('requirements_confirm', REQUIREMENTS_CARD, askTool).some(line => line.includes('自动跳过裁剪阶段')));
      assert.ok(instructionsFor('requirements_confirm', REQUIREMENTS_CARD, askTool).some(line => line.includes('requirements_draft')));
      assert.ok(designTemplate.questions[0].question.includes('多份设计文档'));
      assert.ok(instructionsFor('design_confirm', DESIGN_CARD, askTool).some(line => line.includes('多份设计文档')));
      assert.ok(instructionsFor('design_confirm', DESIGN_CARD, askTool).some(line => line.includes('design_draft')));
    } else {
      assert.ok(reqTemplate.subtitle.includes('按启用阶段'));
      assert.ok(reqTemplate.subtitle.includes('自动跳过裁剪阶段'));
      assert.ok(instructionsFor('requirements_confirm', REQUIREMENTS_CARD, askTool).some(line => line.includes('requirements_draft')));
      assert.ok(designTemplate.subtitle.includes('多份设计文档'));
      assert.ok(instructionsFor('design_confirm', DESIGN_CARD, askTool).some(line => line.includes('多份设计文档')));
      assert.ok(instructionsFor('design_confirm', DESIGN_CARD, askTool).some(line => line.includes('design_draft')));
    }
  }
  assert.equal(askUserTemplate('unknown', 'x', ASK_TOOL_DEEP_PTC), null);
  assert.deepEqual(instructionsFor('unknown', 'x', ASK_TOOL_NATIVE), []);
});

test('模板与说明按超时配置加入 timeout 与推荐项要求，Deep PTC 模板不受影响', () => {
  const recommend = { timeoutEnabled: true, timeoutSeconds: 40, timeoutBehavior: 'recommend' };
  const pending = { timeoutEnabled: true, timeoutSeconds: 40, timeoutBehavior: 'pending' };
  const disabled = { timeoutEnabled: false, timeoutSeconds: 40, timeoutBehavior: 'recommend' };
 const nativeAlign = askUserTemplate('alignment', ALIGNMENT_CARD, ASK_TOOL_NATIVE, recommend);
 assert.equal(nativeAlign.timeout, 40);
 assert.ok(nativeAlign.questions[0].options[0].label.includes('(Recommended)'));
  const disabledAlign = askUserTemplate('alignment', ALIGNMENT_CARD, ASK_TOOL_NATIVE, disabled);
  assert.ok(!('timeout' in disabledAlign));
  assert.ok(!disabledAlign.questions[0].options[0].label.includes('(Recommended)'));
  const nativeConfirm = askUserTemplate('requirements_confirm', REQUIREMENTS_CARD, ASK_TOOL_NATIVE, recommend);
  assert.equal(nativeConfirm.timeout, 40);
  assert.ok(nativeConfirm.questions[0].options[0].label.includes('pass'));
  assert.equal(askUserTemplate('design_confirm', DESIGN_CARD, ASK_TOOL_NATIVE, pending).timeout, 40);

  const recommendLines = instructionsFor('alignment', ALIGNMENT_CARD, ASK_TOOL_NATIVE, recommend);
  assert.ok(recommendLines.some(line => line.includes('timeout: 40')));
  assert.ok(recommendLines.some(line => line.includes('(Recommended)') && line.includes('（推荐）')));
  assert.ok(recommendLines.some(line => line.includes('按推荐答案自动执行') && line.includes('跳过') && line.includes('不推进阶段')));
  const confirmLines = instructionsFor('requirements_confirm', REQUIREMENTS_CARD, ASK_TOOL_NATIVE, recommend);
  assert.ok(confirmLines.some(line => line.includes('timeout: 40')));
  assert.ok(confirmLines.some(line => line.includes('pass')));
  const pendingLines = instructionsFor('alignment', ALIGNMENT_CARD, ASK_TOOL_NATIVE, pending);
  assert.ok(pendingLines.some(line => line.includes('timeout: 40')));
  assert.ok(pendingLines.some(line => line.includes('待确认卡保留可答') && line.includes('晚些回答仍有效')));
  assert.ok(!pendingLines.some(line => line.includes('按推荐答案自动执行')));
 const disabledLines = instructionsFor('alignment', ALIGNMENT_CARD, ASK_TOOL_NATIVE, disabled);
 assert.ok(!disabledLines.some(line => line.includes('调用 ask_user_question 时必须传入 timeout')));
  assert.ok(!disabledLines.some(line => line.includes('(Recommended)')));
  for (const kind of ['alignment', 'requirements_confirm', 'design_confirm']) {
    const template = askUserTemplate(kind, ALIGNMENT_CARD, ASK_TOOL_DEEP_PTC, recommend);
    assert.equal(template.timeout, undefined);
  }
  assert.ok(!instructionsFor('alignment', ALIGNMENT_CARD, ASK_TOOL_DEEP_PTC, recommend).some(line => line.includes('timeout: 40')));
});

test('apply(ctx, config) 实时读取超时配置：提问工具优先、模板 timeout、守卫校验与热更新', async () => {
  const harness = createHarness();
  const WRITE = Symbol.for('cosmokit.volatile.write');
  const resolved = Config['~standard'].validate({ timeoutEnabled: true, timeoutSeconds: 45, timeoutBehavior: 'recommend' }).value;
  resolved.timeoutSeconds[WRITE](60);
  await apply(harness.ctx, resolved);
  harness.start();
  harness.feed(ACTIVATE);

  // 同时存在两种提问工具时超时开启仍优先原生 timed ask_user_question
  const status = await callGate(harness, 'status', 'call-status');
  assert.equal(status.askTool, ASK_TOOL_NATIVE);
  const begin = await callGate(harness, 'begin', 'call-begin', { topic: 'timeout' });
  assert.equal(begin.askTool, ASK_TOOL_NATIVE);
  assert.equal(begin.askUser.timeout, 60);
  assert.ok(begin.askUser.questions[0].options[0].label.includes('(Recommended)'));
  assert.ok(begin.instructions.some(line => line.includes('timeout: 60')));
  assert.ok(begin.instructions.some(line => line.includes('(Recommended)') && line.includes('（推荐）')));

  // 守卫按实时配置校验 timeout
  assert.equal(harness.guard()(execOf('ask_user_question', begin.askUser, 'ask-timeout')), undefined);
  const missingTimeout = { ...begin.askUser };
  delete missingTimeout.timeout;
  const denied = harness.guard()(execOf('ask_user_question', missingTimeout, 'ask-missing'));
  assert.ok(denied?.reason.includes('timeout: 60'));

  // 热更新秒数与行为：重复 begin 返回同一卡片但使用最新模板与说明
  resolved.timeoutSeconds[WRITE](90);
  resolved.timeoutBehavior[WRITE]('pending');
  const beginAgain = await callGate(harness, 'begin', 'call-begin-2', { topic: 'timeout' });
  assert.equal(beginAgain.askUser.timeout, 90);
  assert.ok(beginAgain.instructions.some(line => line.includes('timeout: 90')));
  assert.ok(beginAgain.instructions.some(line => line.includes('待确认卡保留可答')));
  const oldTimeout = harness.guard()(execOf('ask_user_question', { ...begin.askUser }, 'ask-old-timeout'));
  assert.ok(oldTimeout?.reason.includes('timeout: 90'));
  assert.equal(harness.guard()(execOf('ask_user_question', { ...begin.askUser, timeout: 90 }, 'ask-new-timeout')), undefined);

  // 热更新关闭超时机制：提问工具优先顺序与模板恢复原行为
  resolved.timeoutEnabled[WRITE](false);
  const statusAfter = await callGate(harness, 'status', 'call-status-2');
  assert.equal(statusAfter.askTool, ASK_TOOL_DEEP_PTC);
  const beginDeep = await callGate(harness, 'begin', 'call-begin-3', { topic: 'timeout' });
  assert.equal(beginDeep.askTool, ASK_TOOL_DEEP_PTC);
  assert.equal(beginDeep.askUser.timeout, undefined);
  const { timeout: _ignoredTimeout, ...nativeNoTimeout } = begin.askUser;
  assert.equal(harness.guard()(execOf('ask_user_question', nativeNoTimeout, 'ask-disabled')), undefined);
});

test('apply 投影折叠按配置执行 recommend / pending 超时行为', async () => {
  const recommendHarness = createHarness();
  await apply(recommendHarness.ctx, { timeoutEnabled: true, timeoutSeconds: 12, timeoutBehavior: 'recommend' });
  recommendHarness.start();
  recommendHarness.feed(ACTIVATE);
  const begin = await callGate(recommendHarness, 'begin', 'call-begin', { topic: 'rec' });
  const args = { ...begin.askUser };
  recommendHarness.feed(toolCall('ask_user_question', 'ask-rec', args));
  assert.equal(recommendHarness.stateOf().pendingCard.nativeCallId, 'ask-rec');
  assert.deepEqual(recommendHarness.stateOf().pendingCard.nativeRecommended, { q1: [args.questions[0].options[0].label] });
  recommendHarness.feed({
    type: 'tool/result',
    data: { message: { toolCallId: 'ask-rec', content: [{ type: 'text', text: JSON.stringify({ pending: true, callId: 'ask-rec', message: 'pending' }) }] } },
  });
  assert.equal(recommendHarness.stateOf().phase, 'requirements_draft');
  assert.equal(recommendHarness.stateOf().pendingCard, null);
  const after = recommendHarness.stateOf();
  recommendHarness.feed({
    type: 'user/message',
    data: {
      role: 'user',
      content: [{ type: 'text', text: JSON.stringify({ kind: 'answer_to_pending_question', tool: 'ask_user_question', callId: 'ask-rec', questions: [], answers: [{ id: 'q1', selected: ['方案B'] }] }) }],
      source: { kind: 'user-question-reply', callId: 'ask-rec', outcome: 'answered' },
    },
  });
  assert.equal(recommendHarness.stateOf(), after);
  assert.equal(recommendHarness.stateOf().phase, 'requirements_draft');

  const pendingHarness = createHarness();
  await apply(pendingHarness.ctx, { timeoutEnabled: true, timeoutSeconds: 12, timeoutBehavior: 'pending' });
  pendingHarness.start();
  pendingHarness.feed(ACTIVATE);
  const beginPending = await callGate(pendingHarness, 'begin', 'call-begin', { topic: 'pend' });
  pendingHarness.feed(toolCall('ask_user_question', 'ask-pend', { ...beginPending.askUser }));
  pendingHarness.feed({
    type: 'tool/result',
    data: { message: { toolCallId: 'ask-pend', content: [{ type: 'text', text: JSON.stringify({ pending: true, callId: 'ask-pend', message: 'pending' }) }] } },
  });
  assert.equal(pendingHarness.stateOf().phase, 'alignment');
  assert.equal(pendingHarness.stateOf().pendingCard.nativeCallId, 'ask-pend');
  pendingHarness.feed({
    type: 'user/message',
    data: {
      role: 'user',
      content: [{ type: 'text', text: JSON.stringify({ kind: 'answer_to_pending_question', tool: 'ask_user_question', callId: 'ask-pend', questions: [], answers: [{ id: 'q1', selected: ['方案A'] }] }) }],
      source: { kind: 'user-question-reply', callId: 'ask-pend', outcome: 'answered' },
    },
  });
  assert.equal(pendingHarness.stateOf().phase, 'requirements_draft');
  assert.equal(pendingHarness.stateOf().pendingCard, null);
});

test('apply(ctx, config) 的阶段上下文注入包含实时超时摘要', async () => {
  const harness = createHarness();
  harness.registered.skill = { name: 'engineering-workflow', provider: 'test', content: '# skill body' };
  await apply(harness.ctx, { timeoutEnabled: true, timeoutSeconds: 25, timeoutBehavior: 'recommend' });
  harness.start();
  harness.feed(ACTIVATE);
  const decision = await harness.registered.preSteps[0](
    { agent: { session: SESSION }, messages: [], signal: new AbortController().signal },
    async () => ({ kind: 'enter', messages: [] }),
  );
  const context = decision.messages.find(message => message.source?.kind === 'engineering-workflow-phase');
  assert.ok(context);
  const text = context.content[0].text;
  assert.ok(text.includes('ask_user_question'));
  assert.ok(text.includes('提问卡超时：已开启（25 秒，超时行为：recommend）；调用 ask_user_question 必须传入 timeout: 25。'));
});

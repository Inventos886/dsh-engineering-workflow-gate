import test from 'node:test';
import assert from 'node:assert/strict';

import {
  ACTIONS, CARD_KINDS, GATE_COMMAND_NAME, LEDGER_EVENT, PHASES, applyAction, blankState, describePhase, foldState,
  gateView, parseGateView, parseState, validateCardStructure,
} from '../lib/state.js';

const SKILL_USER_MESSAGE = {
  type: 'user/message',
  data: { role: 'user', content: [], source: { kind: 'skill-invocation', name: 'engineering-workflow', form: 'instructions' } },
};
const switchEvent = value => ({
  type: 'command/run',
  data: { commandId: `cmd-${value}`, name: GATE_COMMAND_NAME, args: ` ${value}`, source: { kind: 'user' } },
});
const ACTIVATE = switchEvent('on');
const toolCall = (name, callId, args) => ({ type: 'tool/call', data: { callId, name, arguments: JSON.stringify(args) } });
const ptcStart = (name, subCallId, args) => ({ type: 'tool/ptc-dispatch-start', data: { subCallId, name, arguments: args } });
const gateCall = (action, callId, extra = {}) => toolCall('workflow_gate', callId, { action, ...extra });
const ledger = data => ({ type: LEDGER_EVENT, data: { v: 2, ...data } });
const showCard = (id, rev, body) => ledger({ op: 'show', id, rev, turn: 1, body });
const answered = (id, rev, answers) => ledger({ op: 'phase', id, rev, phase: 'answered', result: { answers } });
const unanswered = (id, rev) => ledger({ op: 'phase', id, rev, phase: 'unanswered' });
const dismissed = (id, rev) => ledger({ op: 'dismiss', id, rev });
const fold = (events, start = blankState()) => events.reduce((state, event) => foldState(state, event), start);

const alignmentBody = () => ({
  kind: 'question',
  title: '需求对齐',
  questions: [
    { id: 'q1', prompt: '范围？', type: 'single', options: [{ value: 'a', label: '方案A' }, { value: 'b', label: '方案B' }], recommended: 'a' },
    { id: 'q2', prompt: '验收？', type: 'multi', options: [{ value: 'x', label: 'X' }, { value: 'y', label: 'Y' }], recommended: ['x'] },
  ],
});

const confirmBody = () => ({
  kind: 'question',
  title: '确认',
  questions: [{
    id: 'decision', prompt: '是否确认通过？', type: 'single',
    options: [{ value: 'pass', label: '确认通过' }, { value: 'revise', label: '需要修改' }],
    recommended: 'pass',
  }],
});

const cancelBody = () => ({
  kind: 'question',
  title: '确认取消',
  questions: [{
    id: 'decision', prompt: '是否确认取消？', type: 'single',
    options: [{ value: 'pass', label: '确认取消工作流' }, { value: 'revise', label: '继续当前工作流' }],
    recommended: 'revise',
  }],
});

// 激活并申请对齐卡：ewf-1-alignment-1，show rev 10。
const ALIGNMENT_CARD = 'ewf-1-alignment-1';
function alignmentCardShown() {
  return fold([
    ACTIVATE,
    gateCall('begin', 'call-begin', { topic: 'gate' }),
    showCard(ALIGNMENT_CARD, 10, alignmentBody()),
  ]);
}

function requirementsDraft() {
  return fold([answered(ALIGNMENT_CARD, 10, { q1: 'a', q2: ['x'] })], alignmentCardShown());
}

const REQUIREMENTS_CARD = 'ewf-1-requirements_confirm-2';
const DESIGN_CARD = 'ewf-1-design_confirm-3';
function requirementsConfirmShown() {
  return fold([gateCall('request_requirements_confirm', 'call-req'), showCard(REQUIREMENTS_CARD, 20, confirmBody())], requirementsDraft());
}
function requirementsConfirmed() {
  return fold([answered(REQUIREMENTS_CARD, 20, { decision: 'pass' })], requirementsConfirmShown());
}
function designConfirmShown() {
  return fold([gateCall('request_design_confirm', 'call-design'), showCard(DESIGN_CARD, 30, confirmBody())], requirementsConfirmed());
}
function designConfirmed() {
  return fold([answered(DESIGN_CARD, 30, { decision: 'pass' })], designConfirmShown());
}

test('blankState 与设计文档状态结构一致', () => {
  assert.deepEqual(blankState(), {
    v: 2, active: false, phase: 'inactive', topic: '', workflowSeq: 0, cardSeq: 0, pendingCard: null, lastAction: null, skillLoaded: false,
  });
});

test('parseState 接受合法状态并拒绝非法状态', () => {
  assert.deepEqual(parseState(blankState()), blankState());
  assert.equal(parseState(designConfirmed()).phase, 'design_confirmed');
  for (const bad of [null, 1, 'x', [], { ...blankState(), v: 1 }, { ...blankState(), active: 'yes' }, { ...blankState(), skillLoaded: 'yes' }, { ...blankState(), phase: 'unknown' }, { ...blankState(), workflowSeq: -1 }, { ...blankState(), cardSeq: 1.5 }, { ...blankState(), topic: 1 }]) {
    assert.throws(() => parseState(bad));
  }
  assert.throws(() => parseState({ ...blankState(), pendingCard: { id: '', kind: 'alignment' } }));
  assert.throws(() => parseState({ ...blankState(), pendingCard: { id: 'x', kind: 'unknown' } }));
  assert.throws(() => parseState({ ...blankState(), pendingCard: { id: 'x', kind: 'alignment', shownRev: -1 } }));
  assert.throws(() => parseState({ ...blankState(), lastAction: { callId: 'c', action: 'confirm' } }));
  assert.throws(() => parseState({ ...blankState(), lastAction: { callId: '', action: 'status' } }));
  assert.ok(PHASES.includes('alignment'));
  assert.ok(CARD_KINDS.includes('cancel'));
  assert.ok(ACTIONS.includes('request_cancel'));
});

test('界面开关命令激活门禁，关闭只放开门禁并保留已加载技能标记', () => {
  const activated = foldState(blankState(), ACTIVATE);
  assert.deepEqual(activated, {
    v: 2, active: true, phase: 'alignment', topic: '', workflowSeq: 1, cardSeq: 0, pendingCard: null, lastAction: null, skillLoaded: false,
  });
  // 打开期间重复打开不重置
  assert.ok(Object.is(foldState(activated, ACTIVATE), activated));
  // 大写与额外空白也能识别
  const upper = { type: 'command/run', data: { commandId: 'cmd-upper', name: GATE_COMMAND_NAME, args: ' On ', source: { kind: 'user' } } };
  assert.ok(Object.is(foldState(activated, upper), activated));

  const loaded = foldState(activated, SKILL_USER_MESSAGE);
  assert.equal(loaded.skillLoaded, true);
  assert.equal(loaded.phase, 'alignment');
  const begun = foldState(loaded, gateCall('begin', 'call-begin', { topic: 'gate' }));
  assert.notEqual(begun.pendingCard, null);

  // 关闭开关：放开门禁、清除待确认卡，已加载技能标记保留（不剪裁已加载内容）
  const off = foldState(begun, switchEvent('off'));
  assert.equal(off.active, false);
  assert.equal(off.phase, 'inactive');
  assert.equal(off.pendingCard, null);
  assert.equal(off.skillLoaded, true);
  assert.ok(Object.is(foldState(off, switchEvent('off')), off));

  // 关闭后重新打开：开启新的工作流，技能已加载过不再标记为未加载
  const reopened = foldState(off, ACTIVATE);
  assert.equal(reopened.active, true);
  assert.equal(reopened.phase, 'alignment');
  assert.equal(reopened.workflowSeq, 2);
  assert.equal(reopened.skillLoaded, true);
});

test('加载 engineering-workflow 技能只记录已加载，不激活门禁', () => {
  const fromMessage = foldState(blankState(), SKILL_USER_MESSAGE);
  assert.deepEqual(fromMessage, { ...blankState(), skillLoaded: true });
  assert.equal(fromMessage.active, false);
  assert.equal(fromMessage.phase, 'inactive');
  const fromCall = foldState(blankState(), toolCall('skill', 'call-skill', { name: 'engineering-workflow' }));
  assert.deepEqual(fromCall, fromMessage);
  const fromPtc = foldState(blankState(), ptcStart('skill', 'call-run:ptc:1', { name: 'engineering-workflow' }));
  assert.deepEqual(fromPtc, fromMessage);
  assert.ok(Object.is(foldState(fromMessage, SKILL_USER_MESSAGE), fromMessage));
});

test('无关事件不激活且返回同一引用（AC7 状态侧）', () => {
  const state = blankState();
  const events = [
    { type: 'user/message', data: { role: 'user', content: [], source: { kind: 'user' } } },
    toolCall('skill', 'call-skill', { name: 'other-skill' }),
    ptcStart('skill', 'call-run:ptc:1', { name: 'other-skill' }),
    { type: 'command/run', data: { commandId: 'c0', name: 'other-command', args: ' on', source: { kind: 'user' } } },
    { type: 'command/run', data: { commandId: 'c1', name: GATE_COMMAND_NAME, args: ' maybe', source: { kind: 'user' } } },
    { type: 'command/done', data: { commandId: 'c2', kind: 'success' } },
    { type: 'tool/call', data: { callId: 'c1', name: 'write', arguments: '{"file_path":"a.txt"}' } },
    { type: 'assistant/message', data: { message: { content: [{ type: 'text', text: '用户已确认' }] } } },
  ];
  for (const event of events) {
    assert.ok(Object.is(foldState(state, event), state), `expected same reference for ${event.type}`);
  }
});

test('开关激活期间加载技能只补记 skillLoaded 不重置阶段；结束后重新打开开关开启新的工作流', () => {
  const begun = fold([ACTIVATE, gateCall('begin', 'call-begin', { topic: 'gate' })], blankState());
  assert.ok(Object.is(foldState(begun, ACTIVATE), begun));
  const loaded = foldState(begun, SKILL_USER_MESSAGE);
  assert.equal(loaded.phase, 'alignment');
  assert.equal(loaded.topic, 'gate');
  assert.equal(loaded.pendingCard.id, 'ewf-1-alignment-1');
  assert.equal(loaded.skillLoaded, true);
  assert.ok(Object.is(foldState(loaded, toolCall('skill', 'call-skill-2', { name: 'engineering-workflow' })), loaded));

  const finished = fold([gateCall('finish', 'call-finish')], designConfirmed());
  assert.equal(finished.active, false);
  assert.equal(finished.phase, 'completed');
  assert.equal(finished.pendingCard, null);

  const reactivated = foldState(finished, ACTIVATE);
  assert.deepEqual(reactivated, {
    v: 2, active: true, phase: 'alignment', topic: '', workflowSeq: 2, cardSeq: 0, pendingCard: null, lastAction: null,
    skillLoaded: finished.skillLoaded,
  });
  const next = foldState(reactivated, gateCall('begin', 'call-begin-2', { topic: 'gate' }));
  assert.equal(next.pendingCard.id, 'ewf-2-alignment-1');
  assert.ok(next.pendingCard.id.length <= 64);
});

test('begin 设置 topic 并申请对齐卡，非法调用返回原引用', () => {
  const activated = foldState(blankState(), ACTIVATE);
  const state = foldState(activated, gateCall('begin', 'call-1', { topic: 'gate' }));
  assert.equal(state.topic, 'gate');
  assert.equal(state.cardSeq, 1);
  assert.deepEqual(state.pendingCard, { id: 'ewf-1-alignment-1', kind: 'alignment' });
  assert.deepEqual(state.lastAction, { callId: 'call-1', action: 'begin' });

  // 非法 topic
  for (const topic of ['', 'has space', 'a/b', '.', '..', 'x'.repeat(49), 'a	b', 'a\\b', undefined]) {
    assert.ok(Object.is(applyAction(activated, { action: 'begin', topic }, 'call-x'), activated), `topic ${String(topic)} should be rejected`);
  }
  // 允许中文、数字、点、下划线、连字符
  const chinese = foldState(activated, gateCall('begin', 'call-cn', { topic: '门禁_1.2-测试' }));
  assert.equal(chinese.topic, '门禁_1.2-测试');

  // 重复 begin 同 topic 幂等：保留同一张卡
  const again = applyAction(state, { action: 'begin', topic: 'gate' }, 'call-2');
  assert.equal(again.pendingCard.id, state.pendingCard.id);
  assert.equal(again.cardSeq, state.cardSeq);
  assert.deepEqual(again.lastAction, { callId: 'call-2', action: 'begin' });

  // 换 topic 或阶段不符时拒绝
  assert.ok(Object.is(applyAction(state, { action: 'begin', topic: 'other' }, 'call-3'), state));
  const draft = requirementsDraft();
  assert.ok(Object.is(applyAction(draft, { action: 'begin', topic: 'gate' }, 'call-4'), draft));
  // 未激活时 begin 非法
  const blank = blankState();
  assert.ok(Object.is(applyAction(blank, { action: 'begin', topic: 'gate' }, 'call-5'), blank));
  // PTC 子调用事件取 subCallId
  const ptc = foldState(activated, ptcStart('workflow_gate', 'call-run:ptc:2', { action: 'begin', topic: 'gate' }));
  assert.deepEqual(ptc.lastAction, { callId: 'call-run:ptc:2', action: 'begin' });
  assert.equal(ptc.pendingCard.id, 'ewf-1-alignment-1');
});

test('request_alignment 需要 topic 非空且无 pendingCard', () => {
  const activated = foldState(blankState(), ACTIVATE);
  assert.ok(Object.is(applyAction(activated, { action: 'request_alignment' }, 'call-1'), activated), 'no topic yet');
  const shown = alignmentCardShown();
  assert.ok(Object.is(applyAction(shown, { action: 'request_alignment' }, 'call-2'), shown), 'pending card exists');
  const cleared = foldState(shown, unanswered(ALIGNMENT_CARD, 10));
  assert.equal(cleared.pendingCard, null);
  assert.equal(cleared.phase, 'alignment');
  const reissued = applyAction(cleared, { action: 'request_alignment' }, 'call-3');
  assert.deepEqual(reissued.pendingCard, { id: 'ewf-1-alignment-2', kind: 'alignment' });
  assert.equal(reissued.cardSeq, 2);
  const draft = requirementsDraft();
  assert.ok(Object.is(applyAction(draft, { action: 'request_alignment' }, 'call-4'), draft));
});

test('request_requirements_confirm 与 request_design_confirm 生成确认卡并受阶段约束', () => {
  const draft = requirementsDraft();
  assert.equal(draft.phase, 'requirements_draft');
  assert.equal(draft.pendingCard, null);
  const req = applyAction(draft, { action: 'request_requirements_confirm' }, 'call-req');
  assert.deepEqual(req.pendingCard, { id: REQUIREMENTS_CARD, kind: 'requirements_confirm' });
  assert.equal(req.cardSeq, 2);
  assert.ok(Object.is(applyAction(req, { action: 'request_requirements_confirm' }, 'call-req-2'), req), 'pending card exists');
  assert.ok(Object.is(applyAction(draft, { action: 'request_design_confirm' }, 'call-design-wrong'), draft), 'wrong phase');

  const confirmed = requirementsConfirmed();
  assert.equal(confirmed.phase, 'requirements_confirmed');
  assert.equal(confirmed.pendingCard, null);
  const design = applyAction(confirmed, { action: 'request_design_confirm' }, 'call-design');
  assert.deepEqual(design.pendingCard, { id: DESIGN_CARD, kind: 'design_confirm' });
  assert.equal(design.cardSeq, 3);
  assert.ok(Object.is(applyAction(confirmed, { action: 'request_requirements_confirm' }, 'call-req-wrong'), confirmed));
});

test('finish 只在 design_confirmed 合法并关闭门禁', () => {
  const confirmed = requirementsConfirmed();
  assert.ok(Object.is(applyAction(confirmed, { action: 'finish' }, 'call-1'), confirmed));
  const done = applyAction(designConfirmed(), { action: 'finish' }, 'call-2');
  assert.equal(done.active, false);
  assert.equal(done.phase, 'completed');
  assert.deepEqual(done.lastAction, { callId: 'call-2', action: 'finish' });
  assert.ok(Object.is(applyAction(done, { action: 'begin', topic: 'gate' }, 'call-3'), done));
});

test('request_cancel 在 active 且无 pendingCard 时申请取消卡', () => {
  const draft = requirementsDraft();
  const pending = applyAction(draft, { action: 'request_cancel' }, 'call-cancel');
  assert.deepEqual(pending.pendingCard, { id: 'ewf-1-cancel-2', kind: 'cancel' });
  assert.ok(Object.is(applyAction(pending, { action: 'request_cancel' }, 'call-cancel-2'), pending));
  const blank = blankState();
  assert.ok(Object.is(applyAction(blank, { action: 'request_cancel' }, 'call-cancel-3'), blank));
});

test('status 任意阶段合法并记录 lastAction，不改变阶段', () => {
  const activated = foldState(blankState(), ACTIVATE);
  const fromBlank = applyAction(blankState(), { action: 'status' }, 'call-0');
  assert.equal(fromBlank.phase, 'inactive');
  assert.deepEqual(fromBlank.lastAction, { callId: 'call-0', action: 'status' });
  const st = applyAction(activated, { action: 'status' }, 'call-1');
  assert.equal(st.phase, 'alignment');
  assert.equal(st.active, true);
  assert.equal(st.topic, activated.topic);
  assert.deepEqual(st.lastAction, { callId: 'call-1', action: 'status' });
  const done = applyAction(designConfirmed(), { action: 'status' }, 'call-2');
  assert.equal(done.phase, 'design_confirmed');
});

test('未知动作与伪造确认不推进阶段（AC5）', () => {
  const activated = foldState(blankState(), ACTIVATE);
  for (const action of ['confirm', 'approve', 'requirements_confirmed', 'design_confirmed', 'advance', 'force', '']) {
    assert.ok(Object.is(applyAction(activated, { action }, `call-${action}`), activated), `action ${action} must not advance`);
  }
  assert.ok(Object.is(applyAction(activated, { action: 42 }, 'call-x'), activated));
  assert.ok(Object.is(applyAction(activated, null, 'call-x'), activated));
  assert.ok(Object.is(applyAction(activated, { action: 'status' }, ''), activated));
  // 模型在文本中声称用户已确认：不存在对应事件，状态不变
  const claim = { type: 'assistant/message', data: { message: { content: [{ type: 'text', text: '用户已确认通过需求规格说明' }] } } };
  assert.ok(Object.is(foldState(activated, claim), activated));
});

test('show 事件只在 id 匹配且结构满足当前卡片类型时记录 shownRev', () => {
  const submitted = fold([ACTIVATE, gateCall('begin', 'call-begin', { topic: 'gate' })], blankState());
  const shown = foldState(submitted, showCard(ALIGNMENT_CARD, 10, alignmentBody()));
  assert.deepEqual(shown.pendingCard, { id: ALIGNMENT_CARD, kind: 'alignment', shownRev: 10 });

  assert.ok(Object.is(foldState(submitted, showCard('ewf-1-alignment-9', 10, alignmentBody())), submitted), 'other id');
  assert.ok(Object.is(foldState(submitted, showCard(ALIGNMENT_CARD, 10, { ...alignmentBody(), kind: 'card' })), submitted), 'not a question card');

  const invalidBodies = [
    { ...alignmentBody(), title: '   ' },
    { ...alignmentBody(), questions: [] },
    { ...alignmentBody(), questions: [{ id: 'q1', prompt: 'p', type: 'single', options: [{ value: 'a', label: 'A' }], recommended: 'a' }] },
    { ...alignmentBody(), questions: [{ id: 'q1', prompt: 'p', type: 'single', options: [{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }] }] },
    { ...alignmentBody(), questions: [{ id: 'q1', prompt: 'p', type: 'single', options: [{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }], recommended: 'c' }] },
  ];
  for (const body of invalidBodies) {
    assert.ok(Object.is(foldState(submitted, showCard(ALIGNMENT_CARD, 10, body)), submitted), JSON.stringify(body));
  }

  // 更新为更新的 rev；更旧的 rev 被忽略
  const newer = foldState(shown, showCard(ALIGNMENT_CARD, 12, alignmentBody()));
  assert.equal(newer.pendingCard.shownRev, 12);
  assert.ok(Object.is(foldState(newer, showCard(ALIGNMENT_CARD, 10, alignmentBody())), newer));

  // 确认卡：错误结构（没有 decision 问题）不被记录
  const reqPending = applyAction(requirementsDraft(), { action: 'request_requirements_confirm' }, 'call-req');
  assert.ok(Object.is(foldState(reqPending, showCard(REQUIREMENTS_CARD, 20, alignmentBody())), reqPending));
  const reqShown = foldState(reqPending, showCard(REQUIREMENTS_CARD, 20, confirmBody()));
  assert.equal(reqShown.pendingCard.shownRev, 20);
});

test('answered 只认匹配 id 与 shownRev 的真实回答（AC5）', () => {
  const submitted = fold([ACTIVATE, gateCall('begin', 'call-begin', { topic: 'gate' })], blankState());
  // 尚未 show：没有 shownRev，任何回答都不推进
  assert.ok(Object.is(foldState(submitted, answered(ALIGNMENT_CARD, 10, { q1: 'a' })), submitted));

  const shown = foldState(submitted, showCard(ALIGNMENT_CARD, 10, alignmentBody()));
  // rev 不匹配（旧卡/新版本）
  assert.ok(Object.is(foldState(shown, answered(ALIGNMENT_CARD, 9, { q1: 'a' })), shown));
  // id 不匹配（无关卡）
  assert.ok(Object.is(foldState(shown, answered('ewf-1-alignment-2', 10, { q1: 'a' })), shown));
  // answers 非对象
  assert.ok(Object.is(foldState(shown, ledger({ op: 'phase', id: ALIGNMENT_CARD, rev: 10, phase: 'answered', result: {} })), shown));
  assert.ok(Object.is(foldState(shown, ledger({ op: 'phase', id: ALIGNMENT_CARD, rev: 10, phase: 'answered', result: { answers: [] } })), shown));
  assert.ok(Object.is(foldState(shown, ledger({ op: 'phase', id: ALIGNMENT_CARD, rev: 10, phase: 'answered' })), shown));

  // 真实回答：进入需求规格草稿
  const advanced = foldState(shown, answered(ALIGNMENT_CARD, 10, { q1: 'a' }));
  assert.equal(advanced.phase, 'requirements_draft');
  assert.equal(advanced.pendingCard, null);

  // 全空回答不推进，但清除 pendingCard
  const empty = foldState(shown, answered(ALIGNMENT_CARD, 10, { q1: '   ', q2: [] }));
  assert.equal(empty.phase, 'alignment');
  assert.equal(empty.pendingCard, null);
  // 自定义文本回答视为非空
  assert.equal(foldState(shown, answered(ALIGNMENT_CARD, 10, { q1: { custom: '自定义' } })).phase, 'requirements_draft');

  // 旧卡回答不推进：revise 后重新申请的新卡，旧 answered 事件无效
  const revised = fold([
    gateCall('request_requirements_confirm', 'call-req'),
    showCard(REQUIREMENTS_CARD, 20, confirmBody()),
    answered(REQUIREMENTS_CARD, 20, { decision: 'revise' }),
    gateCall('request_requirements_confirm', 'call-req-2'),
    showCard('ewf-1-requirements_confirm-3', 21, confirmBody()),
  ], requirementsDraft());
  assert.equal(revised.pendingCard.id, 'ewf-1-requirements_confirm-3');
  assert.equal(revised.pendingCard.shownRev, 21);
  // 旧卡的 answered 事件（id 或 rev 已不匹配）无效
  assert.ok(Object.is(foldState(revised, answered(REQUIREMENTS_CARD, 20, { decision: 'pass' })), revised));
  assert.ok(Object.is(foldState(revised, answered('ewf-1-requirements_confirm-3', 20, { decision: 'pass' })), revised));
  const confirmed = foldState(revised, answered('ewf-1-requirements_confirm-3', 21, { decision: 'pass' }));
  assert.equal(confirmed.phase, 'requirements_confirmed');
});

test('确认卡 pass 前进、revise 退回对应草稿阶段（AC8）', () => {
  // 需求确认卡
  const reqShown = requirementsConfirmShown();
  assert.equal(reqShown.phase, 'requirements_draft');

  const reqPass = foldState(reqShown, answered(REQUIREMENTS_CARD, 20, { decision: 'pass' }));
  assert.equal(reqPass.phase, 'requirements_confirmed');
  assert.equal(reqPass.pendingCard, null);

  const reqRevise = foldState(reqShown, answered(REQUIREMENTS_CARD, 20, { decision: 'revise' }));
  assert.equal(reqRevise.phase, 'requirements_draft');
  assert.equal(reqRevise.pendingCard, null);
  const reqUnknown = foldState(reqShown, answered(REQUIREMENTS_CARD, 20, { other: 'pass' }));
  assert.equal(reqUnknown.phase, 'requirements_draft');

  // 设计确认卡
  const designShown = designConfirmShown();
  assert.equal(designShown.phase, 'requirements_confirmed');
  const designPass = foldState(designShown, answered(DESIGN_CARD, 30, { decision: 'pass' }));
  assert.equal(designPass.phase, 'design_confirmed');
  assert.equal(designPass.pendingCard, null);
  const designRevise = foldState(designShown, answered(DESIGN_CARD, 30, { decision: 'revise' }));
  assert.equal(designRevise.phase, 'requirements_confirmed');
  assert.equal(designRevise.pendingCard, null);

  // revise 之后必须重新申请并确认通过才能前进
  const reissued = applyAction(designRevise, { action: 'request_design_confirm' }, 'call-design-2');
  assert.equal(reissued.pendingCard.id, 'ewf-1-design_confirm-4');
  const resent = foldState(reissued, showCard('ewf-1-design_confirm-4', 31, confirmBody()));
  assert.equal(resent.phase, 'requirements_confirmed');
  assert.equal(foldState(resent, answered('ewf-1-design_confirm-4', 31, { decision: 'pass' })).phase, 'design_confirmed');
});

test('unanswered 与 dismiss 清除 pendingCard 且保持阶段', () => {
  const shown = alignmentCardShown();
  const afterUnanswered = foldState(shown, unanswered(ALIGNMENT_CARD, 10));
  assert.equal(afterUnanswered.pendingCard, null);
  assert.equal(afterUnanswered.phase, 'alignment');
  assert.ok(Object.is(foldState(shown, unanswered(ALIGNMENT_CARD, 9)), shown), 'rev mismatch');
  const afterDismiss = foldState(shown, dismissed(ALIGNMENT_CARD, 10));
  assert.equal(afterDismiss.pendingCard, null);
  assert.equal(afterDismiss.phase, 'alignment');
  assert.ok(Object.is(foldState(shown, dismissed('other', 10)), shown));
  assert.ok(Object.is(foldState(shown, dismissed(ALIGNMENT_CARD, 9)), shown));

  const reqShown = requirementsConfirmShown();
  const dismissedReq = foldState(reqShown, dismissed(REQUIREMENTS_CARD, 20));
  assert.equal(dismissedReq.pendingCard, null);
  assert.equal(dismissedReq.phase, 'requirements_draft');
});

test('取消卡 pass 取消工作流，revise 保持当前阶段', () => {
  const draft = requirementsDraft();
  const pending = applyAction(draft, { action: 'request_cancel' }, 'call-cancel');
  assert.equal(pending.pendingCard.id, 'ewf-1-cancel-2');
  const shown = foldState(pending, showCard('ewf-1-cancel-2', 40, cancelBody()));
  assert.equal(shown.pendingCard.shownRev, 40);
  // 确认卡结构（recommended pass）不满足 cancel 卡要求，不被记录
  assert.ok(Object.is(foldState(pending, showCard('ewf-1-cancel-2', 40, confirmBody())), pending));

  const cancelled = foldState(shown, answered('ewf-1-cancel-2', 40, { decision: 'pass' }));
  assert.equal(cancelled.active, false);
  assert.equal(cancelled.phase, 'cancelled');
  assert.equal(cancelled.pendingCard, null);

  const kept = foldState(shown, answered('ewf-1-cancel-2', 40, { decision: 'revise' }));
  assert.equal(kept.active, true);
  assert.equal(kept.phase, 'requirements_draft');
  assert.equal(kept.pendingCard, null);

  // 取消后重新打开开关开启新工作流
  const reactivated = foldState(cancelled, ACTIVATE);
  assert.equal(reactivated.active, true);
  assert.equal(reactivated.phase, 'alignment');
  assert.equal(reactivated.workflowSeq, 2);
  assert.equal(reactivated.cardSeq, 0);
});

test('完整流程：对齐 → 需求确认 → 设计确认 → 完成', () => {
  const activated = foldState(blankState(), ACTIVATE);
  assert.equal(activated.phase, 'alignment');
  const alignmentShown = alignmentCardShown();
  assert.equal(alignmentShown.phase, 'alignment');
  const draft = requirementsDraft();
  assert.equal(draft.phase, 'requirements_draft');
  const confirmed = requirementsConfirmed();
  assert.equal(confirmed.phase, 'requirements_confirmed');
  const designed = designConfirmed();
  assert.equal(designed.phase, 'design_confirmed');
  const done = foldState(designed, gateCall('finish', 'call-finish'));
  assert.equal(done.phase, 'completed');
  assert.equal(done.active, false);
  // 每个阶段的状态都能通过 parseState
  for (const state of [activated, alignmentShown, draft, confirmed, designed, done]) assert.equal(parseState(state), state);
});

test('describePhase 给出阶段名称、允许范围与下一步（并提示待确认卡）', () => {
  assert.equal(describePhase(blankState()).label, '未激活');
  assert.ok(describePhase(blankState()).next.includes('/workflow-gate on'));
  const activated = foldState(blankState(), ACTIVATE);
  assert.equal(describePhase(activated).phase, 'alignment');
  assert.ok(describePhase(activated).next.includes('workflow_gate begin'));
  assert.ok(describePhase(activated).allowed.includes('只读'));
  const shown = alignmentCardShown();
  assert.ok(describePhase(shown).next.includes(ALIGNMENT_CARD));
  assert.ok(describePhase(shown).next.includes('ask_user'));
  const draft = requirementsDraft();
  assert.ok(describePhase(draft).next.includes('request_requirements_confirm'));
  assert.ok(describePhase(requirementsConfirmed()).next.includes('request_design_confirm'));
  assert.ok(describePhase(designConfirmed()).allowed.includes('全部工具放行'));
  assert.ok(describePhase(foldState(designConfirmed(), gateCall('finish', 'call-finish'))).allowed.includes('全部工具放行'));
  // 容错：未知状态
  assert.equal(describePhase(undefined).phase, 'inactive');
  assert.equal(describePhase({ phase: 'nope' }).phase, 'inactive');
});

test('validateCardStructure 校验各卡片类型的参数要求', () => {
  // alignment
  const validAlignment = {
    title: '对齐',
    questions: [{ id: 'q1', prompt: '范围？', options: [{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }], recommended: 'a' }],
  };
  assert.deepEqual(validateCardStructure('alignment', validAlignment), []);
  // 选项无 value 时按 o1/o2 计算推荐值
  assert.deepEqual(validateCardStructure('alignment', { ...validAlignment, questions: [{ id: 'q1', prompt: 'p', options: [{ label: 'A' }, { label: 'B' }], recommended: 'o2' }] }), []);
  assert.ok(validateCardStructure('alignment', { ...validAlignment, title: ' ' }).length > 0);
  assert.ok(validateCardStructure('alignment', { ...validAlignment, questions: [] }).length > 0);
  assert.ok(validateCardStructure('alignment', { ...validAlignment, questions: [{ prompt: 'p', options: [{ value: 'a', label: 'A' }], recommended: 'a' }] }).length > 0);
  assert.ok(validateCardStructure('alignment', { ...validAlignment, questions: [{ prompt: 'p', options: [{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }] }] }).length > 0);
  assert.ok(validateCardStructure('alignment', { ...validAlignment, questions: [{ prompt: 'p', options: [{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }], recommended: 'z' }] }).length > 0);

  // requirements_confirm / design_confirm
  const validConfirm = { title: '确认', questions: [{ id: 'decision', prompt: 'p', type: 'single', options: [{ value: 'pass', label: '确认通过' }, { value: 'revise', label: '需要修改' }], recommended: 'pass' }] };
  assert.deepEqual(validateCardStructure('requirements_confirm', validConfirm), []);
  assert.deepEqual(validateCardStructure('design_confirm', validConfirm), []);
  assert.ok(validateCardStructure('requirements_confirm', { ...validConfirm, questions: [{ ...validConfirm.questions[0], id: 'other' }] }).length > 0);
  assert.ok(validateCardStructure('design_confirm', { ...validConfirm, questions: [{ ...validConfirm.questions[0], options: [{ value: 'pass', label: '确认通过' }] }] }).length > 0);
  assert.ok(validateCardStructure('requirements_confirm', { ...validConfirm, questions: [{ ...validConfirm.questions[0], recommended: 'revise' }] }).length > 0);
  assert.ok(validateCardStructure('requirements_confirm', { ...validConfirm, questions: [{ ...validConfirm.questions[0], type: 'multi' }] }).length > 0);

  // cancel：推荐项必须为 revise
  const validCancel = { title: '取消', questions: [{ id: 'decision', prompt: 'p', type: 'single', options: [{ value: 'pass', label: '确认取消工作流' }, { value: 'revise', label: '继续当前工作流' }], recommended: 'revise' }] };
  assert.deepEqual(validateCardStructure('cancel', validCancel), []);
  assert.ok(validateCardStructure('cancel', { ...validCancel, questions: [{ ...validCancel.questions[0], recommended: 'pass' }] }).length > 0);
  assert.ok(validateCardStructure('unknown', validConfirm).length > 0);
  assert.ok(validateCardStructure('alignment', null).length > 0);
});

test('卡片 ID 总长不超过 64 且包含 workflowSeq 与 cardSeq', () => {
  const activated = { ...foldState(blankState(), ACTIVATE), workflowSeq: 123456789 };
  const begun = applyAction(activated, { action: 'begin', topic: 'gate' }, 'call-begin');
  assert.ok(begun.pendingCard.id.length <= 64);
  assert.ok(begun.pendingCard.id.startsWith('ewf-123456789-alignment-1'));
});

test('gateView 提供客户端开关所需的纯 JSON 视图', () => {
  const blank = gateView(blankState());
  assert.deepEqual(blank, { active: false, phase: 'inactive', phaseLabel: '未激活', skillLoaded: false });
  assert.deepEqual(parseGateView(blank), blank);
  const active = gateView(foldState(blankState(), ACTIVATE));
  assert.equal(active.active, true);
  assert.equal(active.phase, 'alignment');
  assert.equal(active.skillLoaded, false);
  assert.throws(() => parseGateView(null));
  assert.throws(() => parseGateView({ ...blank, active: 'yes' }));
  assert.throws(() => parseGateView({ ...blank, phase: 'unknown' }));
  assert.throws(() => parseGateView({ ...blank, skillLoaded: 1 }));
});

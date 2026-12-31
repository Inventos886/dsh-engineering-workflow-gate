import test from 'node:test';
import assert from 'node:assert/strict';

import {
  ACTIONS, ASK_TOOL_DEEP_PTC, ASK_TOOL_NATIVE, CARD_KINDS, GATE_COMMAND_NAME, LEDGER_EVENT, PHASE_CONTEXT_SOURCE, PHASES,
  STAGE_IDS, applyAction, blankState, describePhase, enabledStageIds, foldState, gateView, nativeAnswersToAnswers,
  parseGateCommand, parseGateView, parseState, recommendedNativeAnswers, stageConfigSummary, validateCardStructure, validateNativeAskStructure,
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

// 激活并申请对齐卡：ewf-1-alignment-1，show rev 10。
const ALIGNMENT_CARD = 'ewf-1-alignment-1';
const REQUIREMENTS_CARD = 'ewf-1-requirements_confirm-2';
const DESIGN_CARD = 'ewf-1-design_confirm-3';

const alignmentCardShown = () => fold([
  ACTIVATE,
  gateCall('begin', 'call-begin', { topic: 'gate' }),
  showCard(ALIGNMENT_CARD, 10, alignmentBody()),
]);
const requirementsDraft = () => fold([answered(ALIGNMENT_CARD, 10, { q1: 'a', q2: ['x'] })], alignmentCardShown());
const requirementsConfirmShown = () => fold([
  gateCall('request_requirements_confirm', 'call-req'),
  showCard(REQUIREMENTS_CARD, 20, confirmBody()),
], requirementsDraft());
const designDraft = () => fold([answered(REQUIREMENTS_CARD, 20, { decision: 'pass' })], requirementsConfirmShown());
const designConfirmShown = () => fold([
  gateCall('request_design_confirm', 'call-design'),
  showCard(DESIGN_CARD, 30, confirmBody()),
], designDraft());
const codingState = () => fold([answered(DESIGN_CARD, 30, { decision: 'pass' })], designConfirmShown());
const reviewingState = () => fold([gateCall('advance', 'call-advance-review')], codingState());
const acceptanceState = () => fold([gateCall('advance', 'call-advance-accept')], reviewingState());

// 带裁剪配置的流程辅助：trimArgs 例如 'design=off coding=on review=off'。
function alignmentFor(trimArgs) {
  return fold([
    switchEvent(`trim ${trimArgs}`),
    ACTIVATE,
    gateCall('begin', 'call-begin', { topic: 'gate' }),
    showCard(ALIGNMENT_CARD, 10, alignmentBody()),
  ]);
}
function requirementsDraftFor(trimArgs) {
  return fold([answered(ALIGNMENT_CARD, 10, { q1: 'a' })], alignmentFor(trimArgs));
}
function requirementsPassedFor(trimArgs) {
  return fold([
    gateCall('request_requirements_confirm', 'call-req'),
    showCard(REQUIREMENTS_CARD, 20, confirmBody()),
    answered(REQUIREMENTS_CARD, 20, { decision: 'pass' }),
  ], requirementsDraftFor(trimArgs));
}
function designPassedFor(trimArgs) {
  return fold([
    gateCall('request_design_confirm', 'call-design'),
    showCard(DESIGN_CARD, 30, confirmBody()),
    answered(DESIGN_CARD, 30, { decision: 'pass' }),
  ], requirementsPassedFor(trimArgs));
}

test('blankState 与设计文档状态结构一致', () => {
  assert.deepEqual(blankState(), {
    v: 5, active: false, phase: 'inactive', topic: '', workflowSeq: 0, cardSeq: 0, pendingCard: null, lastAction: null, skillLoaded: false,
    contextKey: '0:inactive', trim: { design: true, coding: true, review: true }, beforeCancel: null,
  });
});

test('parseState 接受合法状态并拒绝非法状态', () => {
  assert.deepEqual(parseState(blankState()), blankState());
  assert.equal(parseState(codingState()).phase, 'coding');
  assert.equal(parseState(reviewingState()).phase, 'reviewing');
  assert.equal(parseState(acceptanceState()).phase, 'acceptance');
  const cancelled = foldState(requirementsDraft(), switchEvent('cancel'));
  assert.equal(parseState(cancelled).beforeCancel, 'requirements_draft');
  for (const bad of [
    null, 1, 'x', [], { ...blankState(), v: 3 }, { ...blankState(), v: 4 }, { ...blankState(), active: 'yes' }, { ...blankState(), skillLoaded: 'yes' },
    { ...blankState(), contextKey: 1 }, { ...blankState(), phase: 'unknown' }, { ...blankState(), phase: 'design_confirmed' },
    { ...blankState(), phase: 'completed' }, { ...blankState(), workflowSeq: -1 }, { ...blankState(), cardSeq: 1.5 },
    { ...blankState(), topic: 1 }, { ...blankState(), trim: null }, { ...blankState(), trim: { design: true, coding: true } },
    { ...blankState(), trim: { design: true, coding: true, review: 'yes' } },
    { ...blankState(), beforeCancel: 'inactive' }, { ...blankState(), beforeCancel: 'cancelled' },
    { ...blankState(), beforeCancel: 'design_confirmed' }, { ...blankState(), beforeCancel: 'unknown' },
    { ...blankState(), beforeCancel: 1 }, { ...blankState(), beforeCancel: undefined },
  ]) {
    assert.throws(() => parseState(bad));
  }
  assert.throws(() => parseState({ ...blankState(), pendingCard: { id: '', kind: 'alignment' } }));
  assert.throws(() => parseState({ ...blankState(), pendingCard: { id: 'x', kind: 'unknown' } }));
  assert.throws(() => parseState({ ...blankState(), pendingCard: { id: 'x', kind: 'cancel' } }));
  assert.throws(() => parseState({ ...blankState(), pendingCard: { id: 'x', kind: 'alignment', shownRev: -1 } }));
  assert.throws(() => parseState({ ...blankState(), pendingCard: { id: 'x', kind: 'alignment', nativeCallId: '' } }));
  assert.throws(() => parseState({ ...blankState(), pendingCard: { id: 'x', kind: 'alignment', nativeRecommended: null } }));
  assert.throws(() => parseState({ ...blankState(), pendingCard: { id: 'x', kind: 'alignment', nativeRecommended: [] } }));
  assert.throws(() => parseState({ ...blankState(), pendingCard: { id: 'x', kind: 'alignment', nativeRecommended: { q1: 'a' } } }));
  assert.throws(() => parseState({ ...blankState(), pendingCard: { id: 'x', kind: 'alignment', nativeRecommended: { q1: [1] } } }));
  assert.throws(() => parseState({ ...blankState(), lastAction: { callId: 'c', action: 'confirm' } }));
  assert.throws(() => parseState({ ...blankState(), lastAction: { callId: '', action: 'status' } }));
  const withRecommended = { ...blankState(), pendingCard: { id: 'x', kind: 'alignment', nativeCallId: 'c1', nativeRecommended: { q1: ['方案A'], q2: [] } } };
  assert.deepEqual(parseState(withRecommended).pendingCard.nativeRecommended, { q1: ['方案A'], q2: [] });
  assert.ok(PHASES.includes('design_draft') && PHASES.includes('coding') && PHASES.includes('reviewing') && PHASES.includes('acceptance'));
  assert.ok(!PHASES.includes('design_confirmed') && !PHASES.includes('completed'));
  assert.deepEqual([...CARD_KINDS], ['alignment', 'requirements_confirm', 'design_confirm']);
  assert.deepEqual([...ACTIONS], ['status', 'begin', 'request_alignment', 'request_requirements_confirm', 'request_design_confirm', 'advance', 'rework', 'finish']);
  assert.ok(!ACTIONS.includes('request_cancel'));
});

test('界面开关命令激活门禁，关闭只放开门禁并保留已加载技能与裁剪配置', () => {
  const activated = foldState(blankState(), ACTIVATE);
  assert.deepEqual(activated, {
    v: 5, active: true, phase: 'alignment', topic: '', workflowSeq: 1, cardSeq: 0, pendingCard: null, lastAction: null, skillLoaded: false,
    contextKey: '0:inactive', trim: { design: true, coding: true, review: true }, beforeCancel: null,
  });
  assert.ok(Object.is(foldState(activated, ACTIVATE), activated));
  const upper = { type: 'command/run', data: { commandId: 'cmd-upper', name: GATE_COMMAND_NAME, args: ' On ', source: { kind: 'user' } } };
  assert.ok(Object.is(foldState(activated, upper), activated));

  const loaded = foldState(activated, SKILL_USER_MESSAGE);
  assert.equal(loaded.skillLoaded, true);
  assert.equal(loaded.phase, 'alignment');
  const begun = foldState(loaded, gateCall('begin', 'call-begin', { topic: 'gate' }));
  assert.notEqual(begun.pendingCard, null);

  const off = foldState(begun, switchEvent('off'));
  assert.equal(off.active, false);
  assert.equal(off.phase, 'inactive');
  assert.equal(off.pendingCard, null);
  assert.equal(off.skillLoaded, true);
  assert.deepEqual(off.trim, { design: true, coding: true, review: true });
  assert.equal(off.beforeCancel, null);
  assert.ok(Object.is(foldState(off, switchEvent('off')), off));

  // 关闭前修改裁剪配置，关闭后保留
  const trimmedOff = foldState(off, switchEvent('trim design=off'));
  assert.deepEqual(trimmedOff.trim, { design: false, coding: true, review: true });
  const reopened = foldState(trimmedOff, ACTIVATE);
  assert.equal(reopened.active, true);
  assert.equal(reopened.phase, 'alignment');
  assert.equal(reopened.workflowSeq, 2);
  assert.equal(reopened.skillLoaded, true);
  assert.deepEqual(reopened.trim, { design: false, coding: true, review: true });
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
    { type: 'command/run', data: { commandId: 'c2', name: GATE_COMMAND_NAME, args: ' trim design=maybe', source: { kind: 'user' } } },
    { type: 'command/run', data: { commandId: 'c3', name: GATE_COMMAND_NAME, args: ' cancel', source: { kind: 'user' } } },
    { type: 'command/done', data: { commandId: 'c4', kind: 'success' } },
    { type: 'tool/call', data: { callId: 'c5', name: 'write', arguments: '{"file_path":"a.txt"}' } },
    { type: 'assistant/message', data: { message: { content: [{ type: 'text', text: '用户已确认' }] } } },
  ];
  for (const event of events) {
    assert.ok(Object.is(foldState(state, event), state), `expected same reference for ${event.type}`);
  }
});

test('开关激活期间加载技能只补记 skillLoaded 不重置阶段；finish 后自动开启新一轮', () => {
  const begun = fold([ACTIVATE, gateCall('begin', 'call-begin', { topic: 'gate' })], blankState());
  assert.ok(Object.is(foldState(begun, ACTIVATE), begun));
  const loaded = foldState(begun, SKILL_USER_MESSAGE);
  assert.equal(loaded.phase, 'alignment');
  assert.equal(loaded.topic, 'gate');
  assert.equal(loaded.pendingCard.id, 'ewf-1-alignment-1');
  assert.equal(loaded.skillLoaded, true);
  assert.ok(Object.is(foldState(loaded, toolCall('skill', 'call-skill-2', { name: 'engineering-workflow' })), loaded));

  const finished = foldState(acceptanceState(), gateCall('finish', 'call-finish'));
  assert.equal(finished.active, true);
  assert.equal(finished.phase, 'alignment');
  assert.equal(finished.topic, '');
  assert.equal(finished.workflowSeq, 2);
  assert.equal(finished.cardSeq, 0);
  assert.equal(finished.pendingCard, null);
  assert.equal(finished.beforeCancel, null);
  assert.deepEqual(finished.lastAction, { callId: 'call-finish', action: 'finish' });
  const next = foldState(finished, gateCall('begin', 'call-begin-2', { topic: 'gate' }));
  assert.equal(next.pendingCard.id, 'ewf-2-alignment-1');
  assert.ok(next.pendingCard.id.length <= 64);

  const off = foldState(finished, switchEvent('off'));
  assert.equal(off.active, false);
  assert.equal(off.phase, 'inactive');
  const reactivated = foldState(off, ACTIVATE);
  assert.equal(reactivated.workflowSeq, 3);
  assert.equal(reactivated.phase, 'alignment');
});

test('begin 设置 topic 并申请对齐卡，非法调用返回原引用', () => {
  const activated = foldState(blankState(), ACTIVATE);
  const state = foldState(activated, gateCall('begin', 'call-1', { topic: 'gate' }));
  assert.equal(state.topic, 'gate');
  assert.equal(state.cardSeq, 1);
  assert.deepEqual(state.pendingCard, { id: 'ewf-1-alignment-1', kind: 'alignment' });
  assert.deepEqual(state.lastAction, { callId: 'call-1', action: 'begin' });

  for (const topic of ['', 'has space', 'a/b', '.', '..', 'x'.repeat(49), 'a\tb', 'a\\b', undefined]) {
    assert.ok(Object.is(applyAction(activated, { action: 'begin', topic }, 'call-x'), activated), `topic ${String(topic)} should be rejected`);
  }
  const chinese = foldState(activated, gateCall('begin', 'call-cn', { topic: '门禁_1.2-测试' }));
  assert.equal(chinese.topic, '门禁_1.2-测试');

  const again = applyAction(state, { action: 'begin', topic: 'gate' }, 'call-2');
  assert.equal(again.pendingCard.id, state.pendingCard.id);
  assert.equal(again.cardSeq, state.cardSeq);
  assert.deepEqual(again.lastAction, { callId: 'call-2', action: 'begin' });

  assert.ok(Object.is(applyAction(state, { action: 'begin', topic: 'other' }, 'call-3'), state));
  const draft = requirementsDraft();
  assert.ok(Object.is(applyAction(draft, { action: 'begin', topic: 'gate' }, 'call-4'), draft));
  const blank = blankState();
  assert.ok(Object.is(applyAction(blank, { action: 'begin', topic: 'gate' }, 'call-5'), blank));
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

  const designed = designDraft();
  assert.equal(designed.phase, 'design_draft');
  assert.equal(designed.pendingCard, null);
  const design = applyAction(designed, { action: 'request_design_confirm' }, 'call-design');
  assert.deepEqual(design.pendingCard, { id: DESIGN_CARD, kind: 'design_confirm' });
  assert.equal(design.cardSeq, 3);
  assert.ok(Object.is(applyAction(designed, { action: 'request_requirements_confirm' }, 'call-req-wrong'), designed));
  // requirements_confirmed 保留为合法阶段，但不再是正常流程停留阶段；request_design_confirm 仅 design_draft 合法
  const confirmedLegacy = { ...designed, phase: 'requirements_confirmed' };
  assert.ok(Object.is(applyAction(confirmedLegacy, { action: 'request_design_confirm' }, 'call-design-legacy'), confirmedLegacy));
});

test('advance 仅在 coding/reviewing 无待确认卡时合法', () => {
  const coding = codingState();
  const advanced = applyAction(coding, { action: 'advance' }, 'call-adv-1');
  assert.equal(advanced.phase, 'reviewing');
  assert.deepEqual(advanced.lastAction, { callId: 'call-adv-1', action: 'advance' });
  const accepted = applyAction(advanced, { action: 'advance' }, 'call-adv-2');
  assert.equal(accepted.phase, 'acceptance');
  assert.deepEqual(accepted.lastAction, { callId: 'call-adv-2', action: 'advance' });

  for (const [state, label] of [[blankState(), 'inactive'], [foldState(blankState(), ACTIVATE), 'alignment'], [requirementsDraft(), 'requirements_draft'], [designDraft(), 'design_draft'], [acceptanceState(), 'acceptance'], [foldState(codingState(), switchEvent('cancel')), 'cancelled']]) {
    assert.ok(Object.is(applyAction(state, { action: 'advance' }, 'call-x'), state), `advance must be rejected in ${label}`);
  }
  const withPending = { ...coding, pendingCard: { id: 'ewf-1-alignment-9', kind: 'alignment' } };
  assert.ok(Object.is(applyAction(withPending, { action: 'advance' }, 'call-adv-3'), withPending));
  // 其他动作不得冒充 advance
  for (const action of ['next', 'approve', 'confirm', 'advance_ok']) {
    assert.ok(Object.is(applyAction(coding, { action }, `call-${action}`), coding));
  }
});

test('rework 仅在 reviewing/acceptance 合法并按裁剪配置退回实现阶段', () => {
  const fromReviewing = applyAction(reviewingState(), { action: 'rework' }, 'call-rework-1');
  assert.equal(fromReviewing.phase, 'coding');
  assert.deepEqual(fromReviewing.lastAction, { callId: 'call-rework-1', action: 'rework' });
  const fromAcceptance = applyAction(acceptanceState(), { action: 'rework' }, 'call-rework-2');
  assert.equal(fromAcceptance.phase, 'coding');
  assert.deepEqual(fromAcceptance.lastAction, { callId: 'call-rework-2', action: 'rework' });

  for (const [state, label] of [[blankState(), 'inactive'], [foldState(blankState(), ACTIVATE), 'alignment'], [requirementsDraft(), 'requirements_draft'], [designDraft(), 'design_draft'], [codingState(), 'coding'], [foldState(codingState(), switchEvent('cancel')), 'cancelled']]) {
    assert.ok(Object.is(applyAction(state, { action: 'rework' }, 'call-x'), state), `rework must be rejected in ${label}`);
  }
  const withPending = { ...reviewingState(), pendingCard: { id: 'ewf-1-alignment-9', kind: 'alignment' } };
  assert.ok(Object.is(applyAction(withPending, { action: 'rework' }, 'call-rework-3'), withPending));

  // 编码裁剪：reviewing 留在 reviewing；acceptance 在审核启用时退回 reviewing
  const trimNoCoding = 'design=off coding=off review=on';
  const reviewingNoCoding = requirementsPassedFor(trimNoCoding);
  assert.equal(reviewingNoCoding.phase, 'reviewing');
  const reworkStay = applyAction(reviewingNoCoding, { action: 'rework' }, 'call-rework-4');
  assert.equal(reworkStay.phase, 'reviewing');
  assert.deepEqual(reworkStay.lastAction, { callId: 'call-rework-4', action: 'rework' });
  const acceptNoCoding = foldState(reviewingNoCoding, gateCall('advance', 'call-adv'));
  assert.equal(acceptNoCoding.phase, 'acceptance');
  const reworkToReview = applyAction(acceptNoCoding, { action: 'rework' }, 'call-rework-5');
  assert.equal(reworkToReview.phase, 'reviewing');

  // 编码与审核都裁剪：acceptance 无处可退，停留 acceptance 但记录 lastAction
  const acceptNoCodingNoReview = requirementsPassedFor('design=off coding=off review=off');
  assert.equal(acceptNoCodingNoReview.phase, 'acceptance');
  const reworkStayAcceptance = applyAction(acceptNoCodingNoReview, { action: 'rework' }, 'call-rework-6');
  assert.equal(reworkStayAcceptance.phase, 'acceptance');
  assert.deepEqual(reworkStayAcceptance.lastAction, { callId: 'call-rework-6', action: 'rework' });
});

test('finish 仅在 acceptance 无待确认卡时合法，完成后自动回到新一轮需求对齐', () => {
  for (const [state, label] of [[blankState(), 'inactive'], [foldState(blankState(), ACTIVATE), 'alignment'], [requirementsDraft(), 'requirements_draft'], [designDraft(), 'design_draft'], [codingState(), 'coding'], [reviewingState(), 'reviewing'], [foldState(codingState(), switchEvent('cancel')), 'cancelled']]) {
    assert.ok(Object.is(applyAction(state, { action: 'finish' }, 'call-x'), state), `finish must be rejected in ${label}`);
  }
  const acceptance = acceptanceState();
  const withPending = { ...acceptance, pendingCard: { id: 'ewf-1-design_confirm-9', kind: 'design_confirm' } };
  assert.ok(Object.is(applyAction(withPending, { action: 'finish' }, 'call-finish-pending'), withPending));

  const withSkill = fold([SKILL_USER_MESSAGE, phaseContextMessage('acceptance', 1)], acceptance);
  assert.equal(withSkill.skillLoaded, true);
  assert.equal(withSkill.contextKey, '1:acceptance');
  const done = foldState(withSkill, gateCall('finish', 'call-finish'));
  assert.equal(done.active, true);
  assert.equal(done.phase, 'alignment');
  assert.equal(done.topic, '');
  assert.equal(done.workflowSeq, 2);
  assert.equal(done.cardSeq, 0);
  assert.equal(done.pendingCard, null);
  assert.equal(done.beforeCancel, null);
  assert.equal(done.skillLoaded, true);
  assert.equal(done.contextKey, '1:acceptance');
  assert.deepEqual(done.trim, { design: true, coding: true, review: true });
  assert.deepEqual(done.lastAction, { callId: 'call-finish', action: 'finish' });
  // 可以直接开始下一轮，卡片 ID 使用新的 workflowSeq
  const nextRound = applyAction(done, { action: 'begin', topic: 'gate' }, 'call-begin-2');
  assert.equal(nextRound.pendingCard.id, 'ewf-2-alignment-1');
  // finish 后新 alignment 仍由守卫约束（状态侧阶段为 alignment）
  assert.equal(done.phase, 'alignment');
});

test('阶段裁剪组合：确认通过后按启用顺序自动跳过裁剪阶段', () => {
  const combos = [
    { design: true, coding: true, review: true, afterReq: 'design_draft', afterDesign: 'coding', afterCodingAdvance: 'reviewing' },
    { design: true, coding: true, review: false, afterReq: 'design_draft', afterDesign: 'coding', afterCodingAdvance: 'acceptance' },
    { design: true, coding: false, review: true, afterReq: 'design_draft', afterDesign: 'reviewing' },
    { design: true, coding: false, review: false, afterReq: 'design_draft', afterDesign: 'acceptance' },
    { design: false, coding: true, review: true, afterReq: 'coding', afterCodingAdvance: 'reviewing' },
    { design: false, coding: true, review: false, afterReq: 'coding', afterCodingAdvance: 'acceptance' },
    { design: false, coding: false, review: true, afterReq: 'reviewing' },
    { design: false, coding: false, review: false, afterReq: 'acceptance' },
  ];
  for (const combo of combos) {
    const trimArgs = `design=${combo.design ? 'on' : 'off'} coding=${combo.coding ? 'on' : 'off'} review=${combo.review ? 'on' : 'off'}`;
    const afterReq = requirementsPassedFor(trimArgs);
    assert.equal(afterReq.phase, combo.afterReq, trimArgs);
    if (combo.design) {
      const afterDesign = designPassedFor(trimArgs);
      assert.equal(afterDesign.phase, combo.afterDesign, trimArgs);
      if (combo.afterDesign === 'coding') {
        const advanced = foldState(afterDesign, gateCall('advance', 'call-adv'));
        assert.equal(advanced.phase, combo.afterCodingAdvance, trimArgs);
      }
    } else if (combo.afterReq === 'coding') {
      const advanced = foldState(afterReq, gateCall('advance', 'call-adv'));
      assert.equal(advanced.phase, combo.afterCodingAdvance, trimArgs);
    }
  }
});

test('finish 保留裁剪配置与技能标记，并可在裁剪流程中直接验收', () => {
  const trimmedCodingOnly = 'design=off coding=on review=off';
  const accepted = foldState(requirementsPassedFor(trimmedCodingOnly), gateCall('advance', 'call-adv'));
  assert.equal(accepted.phase, 'acceptance');
  const withSkill = foldState(accepted, SKILL_USER_MESSAGE);
  const done = foldState(withSkill, gateCall('finish', 'call-finish'));
  assert.equal(done.phase, 'alignment');
  assert.equal(done.workflowSeq, 2);
  assert.deepEqual(done.trim, { design: false, coding: true, review: false });
  assert.equal(done.skillLoaded, true);
  assert.deepEqual(done.lastAction, { callId: 'call-finish', action: 'finish' });

  const noStages = requirementsPassedFor('design=off coding=off review=off');
  assert.equal(noStages.phase, 'acceptance');
  assert.equal(foldState(noStages, gateCall('finish', 'call-finish')).phase, 'alignment');
});

test('cancel 命令关闭开关、停在 cancelled 并记录 beforeCancel 与保留配置', () => {
  const draft = requirementsDraft();
  const cancelled = foldState(draft, switchEvent('cancel'));
  assert.equal(cancelled.active, false);
  assert.equal(cancelled.phase, 'cancelled');
  assert.equal(cancelled.pendingCard, null);
  assert.equal(cancelled.beforeCancel, 'requirements_draft');
  assert.equal(cancelled.topic, 'gate');
  assert.equal(cancelled.workflowSeq, 1);
  assert.deepEqual(cancelled.trim, { design: true, coding: true, review: true });
  assert.deepEqual(cancelled.lastAction, draft.lastAction);

  // 有 pending 对齐卡时取消也清卡
  const shown = alignmentCardShown();
  const cancelPending = foldState(shown, switchEvent('cancel'));
  assert.equal(cancelPending.pendingCard, null);
  assert.equal(cancelPending.beforeCancel, 'alignment');
  assert.equal(cancelPending.active, false);

  // 非进行中状态 cancel 不生效（同一引用）
  const blank = blankState();
  assert.ok(Object.is(foldState(blank, switchEvent('cancel')), blank));
  assert.ok(Object.is(foldState(cancelled, switchEvent('cancel')), cancelled));

  // 取消后允许修改裁剪配置；重新打开开关开始新工作流并清 beforeCancel，保留 trim
  const trimmed = foldState(cancelled, switchEvent('trim design=off coding=off'));
  assert.equal(trimmed.phase, 'cancelled');
  assert.equal(trimmed.beforeCancel, 'requirements_draft');
  assert.deepEqual(trimmed.trim, { design: false, coding: false, review: true });
  const reopened = foldState(trimmed, ACTIVATE);
  assert.equal(reopened.active, true);
  assert.equal(reopened.phase, 'alignment');
  assert.equal(reopened.workflowSeq, 2);
  assert.equal(reopened.beforeCancel, null);
  assert.deepEqual(reopened.trim, { design: false, coding: false, review: true });
  const begun = foldState(reopened, gateCall('begin', 'call-begin-2', { topic: 'gate' }));
  assert.equal(begun.pendingCard.id, 'ewf-2-alignment-1');

  // 已取消后关闭开关回到 inactive 并清 beforeCancel
  const off = foldState(cancelled, switchEvent('off'));
  assert.equal(off.active, false);
  assert.equal(off.phase, 'inactive');
  assert.equal(off.beforeCancel, null);
  assert.deepEqual(off.trim, cancelled.trim);
});

test('trim 命令仅在工作流未开启时可修改且无变化返回原引用', () => {
  const blank = blankState();
  const changed = foldState(blank, switchEvent('trim design=off'));
  assert.deepEqual(changed.trim, { design: false, coding: true, review: true });
  assert.equal(changed.phase, 'inactive');
  assert.equal(changed.lastAction, null);
  assert.equal(changed.contextKey, '0:inactive');
  assert.ok(Object.is(foldState(changed, switchEvent('trim design=off')), changed));
  assert.ok(Object.is(foldState(changed, switchEvent('trim coding=on review=on')), changed));
  const multi = foldState(blank, switchEvent('trim DESIGN=OFF CODING=OFF REVIEW=OFF'));
  assert.deepEqual(multi.trim, { design: false, coding: false, review: false });
  const backOn = foldState(multi, switchEvent('trim design=on coding=on review=on'));
  assert.deepEqual(backOn.trim, { design: true, coding: true, review: true });
  assert.ok(Object.is(foldState(blank, switchEvent('trim design=maybe')), blank));
  assert.ok(Object.is(foldState(blank, switchEvent('trim foo=on')), blank));
  assert.ok(Object.is(foldState(blank, switchEvent('trim design=off design=on')), blank));

  // 运行中禁止修改（含 finish 自动进入的新一轮 alignment）
  const active = foldState(blank, ACTIVATE);
  assert.ok(Object.is(foldState(active, switchEvent('trim design=off')), active));
  assert.ok(Object.is(foldState(active, switchEvent('trim coding=off review=off')), active));
  const done = foldState(acceptanceState(), gateCall('finish', 'call-finish'));
  assert.ok(Object.is(foldState(done, switchEvent('trim design=off')), done));
  const cancelled = foldState(requirementsDraft(), switchEvent('cancel'));
  const modified = foldState(cancelled, switchEvent('trim design=off'));
  assert.deepEqual(modified.trim, { design: false, coding: true, review: true });
  assert.equal(modified.phase, 'cancelled');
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
  const reviewing = applyAction(reviewingState(), { action: 'status' }, 'call-2');
  assert.equal(reviewing.phase, 'reviewing');
  const cancelled = foldState(requirementsDraft(), switchEvent('cancel'));
  const stCancelled = applyAction(cancelled, { action: 'status' }, 'call-3');
  assert.equal(stCancelled.phase, 'cancelled');
});

test('未知动作与伪造确认不推进阶段（AC5）', () => {
  const activated = foldState(blankState(), ACTIVATE);
  for (const action of ['confirm', 'approve', 'requirements_confirmed', 'design_confirmed', 'completed', 'request_cancel', 'cancel', 'force', '']) {
    assert.ok(Object.is(applyAction(activated, { action }, `call-${action}`), activated), `action ${action} must not advance`);
  }
  assert.ok(Object.is(applyAction(activated, { action: 42 }, 'call-x'), activated));
  assert.ok(Object.is(applyAction(activated, null, 'call-x'), activated));
  assert.ok(Object.is(applyAction(activated, { action: 'status' }, ''), activated));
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

  const newer = foldState(shown, showCard(ALIGNMENT_CARD, 12, alignmentBody()));
  assert.equal(newer.pendingCard.shownRev, 12);
  assert.ok(Object.is(foldState(newer, showCard(ALIGNMENT_CARD, 10, alignmentBody())), newer));

  const reqPending = applyAction(requirementsDraft(), { action: 'request_requirements_confirm' }, 'call-req');
  assert.ok(Object.is(foldState(reqPending, showCard(REQUIREMENTS_CARD, 20, alignmentBody())), reqPending));
  const reqShown = foldState(reqPending, showCard(REQUIREMENTS_CARD, 20, confirmBody()));
  assert.equal(reqShown.pendingCard.shownRev, 20);
});

test('answered 只认匹配 id 与 shownRev 的真实回答（AC5）', () => {
  const submitted = fold([ACTIVATE, gateCall('begin', 'call-begin', { topic: 'gate' })], blankState());
  assert.ok(Object.is(foldState(submitted, answered(ALIGNMENT_CARD, 10, { q1: 'a' })), submitted));

  const shown = foldState(submitted, showCard(ALIGNMENT_CARD, 10, alignmentBody()));
  assert.ok(Object.is(foldState(shown, answered(ALIGNMENT_CARD, 9, { q1: 'a' })), shown));
  assert.ok(Object.is(foldState(shown, answered('ewf-1-alignment-2', 10, { q1: 'a' })), shown));
  assert.ok(Object.is(foldState(shown, ledger({ op: 'phase', id: ALIGNMENT_CARD, rev: 10, phase: 'answered', result: {} })), shown));
  assert.ok(Object.is(foldState(shown, ledger({ op: 'phase', id: ALIGNMENT_CARD, rev: 10, phase: 'answered', result: { answers: [] } })), shown));
  assert.ok(Object.is(foldState(shown, ledger({ op: 'phase', id: ALIGNMENT_CARD, rev: 10, phase: 'answered' })), shown));

  const advanced = foldState(shown, answered(ALIGNMENT_CARD, 10, { q1: 'a' }));
  assert.equal(advanced.phase, 'requirements_draft');
  assert.equal(advanced.pendingCard, null);

  const empty = foldState(shown, answered(ALIGNMENT_CARD, 10, { q1: '   ', q2: [] }));
  assert.equal(empty.phase, 'alignment');
  assert.equal(empty.pendingCard, null);
  assert.equal(foldState(shown, answered(ALIGNMENT_CARD, 10, { q1: { custom: '自定义' } })).phase, 'requirements_draft');

  const revised = fold([
    gateCall('request_requirements_confirm', 'call-req'),
    showCard(REQUIREMENTS_CARD, 20, confirmBody()),
    answered(REQUIREMENTS_CARD, 20, { decision: 'revise' }),
    gateCall('request_requirements_confirm', 'call-req-2'),
    showCard('ewf-1-requirements_confirm-3', 21, confirmBody()),
  ], requirementsDraft());
  assert.equal(revised.pendingCard.id, 'ewf-1-requirements_confirm-3');
  assert.equal(revised.pendingCard.shownRev, 21);
  assert.ok(Object.is(foldState(revised, answered(REQUIREMENTS_CARD, 20, { decision: 'pass' })), revised));
  assert.ok(Object.is(foldState(revised, answered('ewf-1-requirements_confirm-3', 20, { decision: 'pass' })), revised));
  const designed = foldState(revised, answered('ewf-1-requirements_confirm-3', 21, { decision: 'pass' }));
  assert.equal(designed.phase, 'design_draft');
});

test('确认卡 pass 推进到下一启用阶段、revise 退回当前草稿阶段（AC8）', () => {
  const reqShown = requirementsConfirmShown();
  assert.equal(reqShown.phase, 'requirements_draft');
  const reqPass = foldState(reqShown, answered(REQUIREMENTS_CARD, 20, { decision: 'pass' }));
  assert.equal(reqPass.phase, 'design_draft');
  assert.equal(reqPass.pendingCard, null);
  const reqRevise = foldState(reqShown, answered(REQUIREMENTS_CARD, 20, { decision: 'revise' }));
  assert.equal(reqRevise.phase, 'requirements_draft');
  assert.equal(reqRevise.pendingCard, null);
  assert.equal(foldState(reqShown, answered(REQUIREMENTS_CARD, 20, { other: 'pass' })).phase, 'requirements_draft');

  const designShown = designConfirmShown();
  assert.equal(designShown.phase, 'design_draft');
  const designPass = foldState(designShown, answered(DESIGN_CARD, 30, { decision: 'pass' }));
  assert.equal(designPass.phase, 'coding');
  assert.equal(designPass.pendingCard, null);
  const designRevise = foldState(designShown, answered(DESIGN_CARD, 30, { decision: 'revise' }));
  assert.equal(designRevise.phase, 'design_draft');
  assert.equal(designRevise.pendingCard, null);

  const reissued = applyAction(designRevise, { action: 'request_design_confirm' }, 'call-design-2');
  assert.equal(reissued.pendingCard.id, 'ewf-1-design_confirm-4');
  const resent = foldState(reissued, showCard('ewf-1-design_confirm-4', 31, confirmBody()));
  assert.equal(resent.phase, 'design_draft');
  assert.equal(foldState(resent, answered('ewf-1-design_confirm-4', 31, { decision: 'pass' })).phase, 'coding');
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

test('完整流程：对齐 → 需求确认 → 设计确认 → 编码 → 审核 → 验收 → 自动回到新一轮对齐', () => {
  const activated = foldState(blankState(), ACTIVATE);
  assert.equal(activated.phase, 'alignment');
  const alignmentShown = alignmentCardShown();
  assert.equal(alignmentShown.phase, 'alignment');
  const draft = requirementsDraft();
  assert.equal(draft.phase, 'requirements_draft');
  const designed = designDraft();
  assert.equal(designed.phase, 'design_draft');
  const coding = codingState();
  assert.equal(coding.phase, 'coding');
  const reviewing = reviewingState();
  assert.equal(reviewing.phase, 'reviewing');
  const acceptance = acceptanceState();
  assert.equal(acceptance.phase, 'acceptance');
  const done = foldState(acceptance, gateCall('finish', 'call-finish'));
  assert.equal(done.phase, 'alignment');
  assert.equal(done.active, true);
  assert.equal(done.workflowSeq, 2);
  assert.equal(done.pendingCard, null);
  assert.deepEqual(done.lastAction, { callId: 'call-finish', action: 'finish' });
  for (const state of [activated, alignmentShown, draft, designed, coding, reviewing, acceptance, done]) assert.equal(parseState(state), state);
});

test('describePhase 给出新阶段名称、允许范围与下一步（并提示待确认卡）', () => {
  assert.equal(describePhase(blankState()).label, '未激活');
  assert.ok(describePhase(blankState()).next.includes('/workflow-gate on'));
  const activated = foldState(blankState(), ACTIVATE);
  assert.equal(describePhase(activated).phase, 'alignment');
  assert.equal(describePhase(activated).label, '需求对齐');
  assert.ok(describePhase(activated).next.includes('workflow_gate begin'));
  assert.ok(describePhase(activated).allowed.includes('只读'));
  const shown = alignmentCardShown();
  assert.ok(describePhase(shown).next.includes(ALIGNMENT_CARD));
  assert.ok(describePhase(shown).next.includes('ask_user'));
  const draft = requirementsDraft();
  assert.equal(describePhase(draft).label, '需求规格草稿');
  assert.ok(describePhase(draft).next.includes('request_requirements_confirm'));
  const designed = designDraft();
  assert.equal(describePhase(designed).label, '设计/实现说明草稿');
  assert.ok(describePhase(designed).next.includes('request_design_confirm'));
  const legacy = { ...designed, phase: 'requirements_confirmed' };
  assert.equal(describePhase(legacy).label, '需求规格已确认');
  assert.ok(describePhase(legacy).next.includes('workflow_gate status'));
  assert.ok(!describePhase(legacy).next.includes('request_design_confirm'));
  const coding = codingState();
  assert.equal(describePhase(coding).label, '编码中');
  assert.ok(describePhase(coding).next.includes('advance'));
  const reviewing = reviewingState();
  assert.equal(describePhase(reviewing).label, '代码审查');
  assert.ok(describePhase(reviewing).next.includes('advance'));
  assert.ok(describePhase(reviewing).next.includes('rework'));
  const acceptance = acceptanceState();
  assert.equal(describePhase(acceptance).label, '最终验收');
  assert.ok(describePhase(acceptance).next.includes('finish'));
  assert.ok(describePhase(acceptance).next.includes('rework'));
  const cancelled = foldState(draft, switchEvent('cancel'));
  assert.equal(describePhase(cancelled).label, '工作流已取消');
  assert.ok(describePhase(cancelled).next.includes('重新打开开关'));
  // 设计确认卡待回答时 next 提示待确认卡而不是申请新卡
  const designShown = designConfirmShown();
  assert.ok(describePhase(designShown).next.includes(DESIGN_CARD));
  assert.ok(!describePhase(designShown).next.includes('request_design_confirm'));
  // 容错：未知状态
  assert.equal(describePhase(undefined).phase, 'inactive');
  assert.equal(describePhase({ phase: 'nope' }).phase, 'inactive');
});

test('describePhase 在原生降级环境指向 ask_user_question', () => {
  const activated = foldState(blankState(), ACTIVATE);
  assert.ok(describePhase(activated, { askTool: ASK_TOOL_NATIVE }).next.includes('ask_user_question'));
  const shown = alignmentCardShown();
  assert.ok(describePhase(shown, { askTool: ASK_TOOL_NATIVE }).next.includes('ask_user_question'));
  assert.ok(describePhase(shown, { askTool: ASK_TOOL_DEEP_PTC }).next.includes('ask_user'));
  const designShown = designConfirmShown();
  assert.ok(describePhase(designShown, { askTool: ASK_TOOL_NATIVE }).next.includes('待确认问题（design_confirm）'));
  assert.ok(describePhase(designShown, { askTool: ASK_TOOL_NATIVE }).next.includes('ask_user_question'));
});

test('validateCardStructure 校验各卡片类型的参数要求且不再接受 cancel', () => {
  const validAlignment = {
    title: '对齐',
    questions: [{ id: 'q1', prompt: '范围？', options: [{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }], recommended: 'a' }],
  };
  assert.deepEqual(validateCardStructure('alignment', validAlignment), []);
  assert.deepEqual(validateCardStructure('alignment', { ...validAlignment, questions: [{ id: 'q1', prompt: 'p', options: [{ label: 'A' }, { label: 'B' }], recommended: 'o2' }] }), []);
  assert.ok(validateCardStructure('alignment', { ...validAlignment, title: ' ' }).length > 0);
  assert.ok(validateCardStructure('alignment', { ...validAlignment, questions: [] }).length > 0);
  assert.ok(validateCardStructure('alignment', { ...validAlignment, questions: [{ prompt: 'p', options: [{ value: 'a', label: 'A' }], recommended: 'a' }] }).length > 0);
  assert.ok(validateCardStructure('alignment', { ...validAlignment, questions: [{ prompt: 'p', options: [{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }] }] }).length > 0);
  assert.ok(validateCardStructure('alignment', { ...validAlignment, questions: [{ prompt: 'p', options: [{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }], recommended: 'z' }] }).length > 0);

  const validConfirm = { title: '确认', questions: [{ id: 'decision', prompt: 'p', type: 'single', options: [{ value: 'pass', label: '确认通过' }, { value: 'revise', label: '需要修改' }], recommended: 'pass' }] };
  assert.deepEqual(validateCardStructure('requirements_confirm', validConfirm), []);
  assert.deepEqual(validateCardStructure('design_confirm', validConfirm), []);
  assert.ok(validateCardStructure('requirements_confirm', { ...validConfirm, questions: [{ ...validConfirm.questions[0], id: 'other' }] }).length > 0);
  assert.ok(validateCardStructure('design_confirm', { ...validConfirm, questions: [{ ...validConfirm.questions[0], options: [{ value: 'pass', label: '确认通过' }] }] }).length > 0);
  assert.ok(validateCardStructure('requirements_confirm', { ...validConfirm, questions: [{ ...validConfirm.questions[0], recommended: 'revise' }] }).length > 0);
  assert.ok(validateCardStructure('requirements_confirm', { ...validConfirm, questions: [{ ...validConfirm.questions[0], type: 'multi' }] }).length > 0);

  // cancel 卡片类型已移除
  const cancelBody = { title: '取消', questions: [{ id: 'decision', prompt: 'p', type: 'single', options: [{ value: 'pass', label: '确认取消工作流' }, { value: 'revise', label: '继续当前工作流' }], recommended: 'revise' }] };
  assert.ok(validateCardStructure('cancel', cancelBody).some(issue => issue.includes('未知的卡片类型')));
  assert.ok(validateCardStructure('unknown', validConfirm).length > 0);
  assert.ok(validateCardStructure('alignment', null).length > 0);
});

test('validateNativeAskStructure 校验原生 ask_user_question 参数且不接受 cancel', () => {
  const nativeAlignmentArgs = () => ({ questions: [{ id: 'q1', question: '范围？', options: [{ label: '方案A' }, { label: '方案B' }] }] });
  const nativeConfirmArgs = () => ({
    questions: [{
      id: 'decision', header: '确认', question: '是否确认通过？',
      options: [{ label: '确认通过 (pass)' }, { label: '需要修改 (revise)' }],
    }],
  });
  assert.deepEqual(validateNativeAskStructure('alignment', nativeAlignmentArgs()), []);
  assert.deepEqual(validateNativeAskStructure('alignment', { questions: [{ id: 'q1', question: '无选项也允许' }] }), []);
  assert.ok(validateNativeAskStructure('alignment', null).length > 0);
  assert.ok(validateNativeAskStructure('alignment', { questions: [] }).length > 0);
  assert.ok(validateNativeAskStructure('alignment', { questions: [{ question: '缺 id' }] }).length > 0);
  assert.ok(validateNativeAskStructure('alignment', { questions: [{ id: 'q1', question: ' ' }] }).length > 0);
  assert.ok(validateNativeAskStructure('alignment', { questions: [{ id: 'q1', question: 'a' }, { id: 'q1', question: 'b' }] }).length > 0);
  assert.ok(validateNativeAskStructure('alignment', { questions: [{ id: 'q1', question: 'a', options: [] }] }).length > 0);
  assert.ok(validateNativeAskStructure('alignment', { questions: [{ id: 'q1', question: 'a', options: [{ label: '' }] }] }).length > 0);
  assert.ok(validateNativeAskStructure('alignment', { questions: [{ id: 'q1', question: 'a', multi_select: 'yes' }] }).length > 0);

  assert.deepEqual(validateNativeAskStructure('requirements_confirm', nativeConfirmArgs()), []);
  assert.deepEqual(validateNativeAskStructure('design_confirm', nativeConfirmArgs()), []);
  const confirm = nativeConfirmArgs();
  assert.ok(validateNativeAskStructure('requirements_confirm', { questions: [{ ...confirm.questions[0], id: 'other' }] }).length > 0);
  assert.ok(validateNativeAskStructure('requirements_confirm', { questions: [{ ...confirm.questions[0], multi_select: true }] }).length > 0);
  assert.ok(validateNativeAskStructure('requirements_confirm', { questions: [{ ...confirm.questions[0], options: [{ label: '确认通过' }] }] }).length > 0);
  assert.ok(validateNativeAskStructure('design_confirm', { questions: [{ ...confirm.questions[0], options: [{ label: '需要修改 (revise)' }] }] }).length > 0);
  const cancel = { questions: [{ id: 'decision', question: '取消？', options: [{ label: '继续当前工作流 (revise)' }, { label: '确认取消工作流 (pass)' }] }] };
  assert.ok(validateNativeAskStructure('cancel', cancel).some(issue => issue.includes('未知的卡片类型')));
  assert.ok(validateNativeAskStructure('unknown', nativeAlignmentArgs()).length > 0);
});

test('validateNativeAskStructure 要求 pass 推荐项排在前', () => {
  const confirm = { questions: [{ id: 'decision', question: '确认？', options: [{ label: '需要修改 (revise)' }, { label: '确认通过 (pass)' }] }] };
  assert.ok(validateNativeAskStructure('requirements_confirm', confirm).some(issue => issue.includes('pass 标记的推荐项放在前面')));
  assert.ok(validateNativeAskStructure('design_confirm', confirm).some(issue => issue.includes('pass 标记的推荐项放在前面')));
});

test('nativeAnswersToAnswers 把原生答案批转换为内部 answers', () => {
  assert.deepEqual(nativeAnswersToAnswers('alignment', [{ id: 'q1', selected: ['方案A'] }]), { q1: ['方案A'] });
  assert.deepEqual(nativeAnswersToAnswers('alignment', [{ id: 'q1', selected: [], custom: '自定义' }]), { q1: '自定义' });
  assert.deepEqual(nativeAnswersToAnswers('alignment', [{ id: 'q1', selected: ['a'] }, null, { id: '' }, { id: 'q2', selected: [''] }]), { q1: ['a'], q2: '' });
  assert.equal(nativeAnswersToAnswers('requirements_confirm', [{ id: 'decision', selected: ['确认通过 (pass)'] }]).decision, 'pass');
  assert.equal(nativeAnswersToAnswers('requirements_confirm', [{ id: 'decision', selected: ['需要修改 (revise)'] }]).decision, 'revise');
  assert.equal(nativeAnswersToAnswers('design_confirm', [{ id: 'decision', custom: 'PASS' }]).decision, 'pass');
  assert.equal(nativeAnswersToAnswers('design_confirm', [{ id: 'decision', selected: ['其他'] }]).decision, '');
  assert.deepEqual(nativeAnswersToAnswers('requirements_confirm', null), {});
  // 已移除的 cancel 类型按普通答案处理（不映射 decision 语义）
  assert.deepEqual(nativeAnswersToAnswers('cancel', [{ id: 'decision', selected: ['确认取消工作流 (pass)'] }]), { decision: ['确认取消工作流 (pass)'] });
});

test('卡片 ID 总长不超过 64 且包含 workflowSeq 与 cardSeq', () => {
  const activated = { ...foldState(blankState(), ACTIVATE), workflowSeq: 123456789 };
  const begun = applyAction(activated, { action: 'begin', topic: 'gate' }, 'call-begin');
  assert.ok(begun.pendingCard.id.length <= 64);
  assert.ok(begun.pendingCard.id.startsWith('ewf-123456789-alignment-1'));
});
const phaseContextMessage = (phase, workflowSeq) => ({
  type: 'user/message',
  data: { role: 'user', content: [{ type: 'text', text: '阶段上下文' }], source: { kind: PHASE_CONTEXT_SOURCE, phase, workflowSeq } },
});
const nativeCall = (args, callId = 'ask-call-1') => toolCall('ask_user_question', callId, args);
const nativeResult = (callId, value, overrides = {}) => ({
  type: 'tool/result',
  data: { message: { toolCallId: callId, content: [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value) }] }, ...overrides },
});
const nativeReply = (callId, answers, overrides = {}) => ({
  type: 'user/message',
  data: {
    role: 'user',
    content: [{ type: 'text', text: JSON.stringify({ kind: 'answer_to_pending_question', tool: 'ask_user_question', callId, questions: [], answers }) }],
    source: { kind: 'user-question-reply', callId, outcome: 'answered' },
    ...overrides,
  },
});
const nativeAlignmentArgs = () => ({ questions: [{ id: 'q1', question: '范围？', options: [{ label: '方案A' }, { label: '方案B' }] }] });
const nativeConfirmArgs = () => ({
  questions: [{
    id: 'decision', header: '确认', question: '是否确认通过？',
    options: [{ label: '确认通过 (pass)' }, { label: '需要修改 (revise)' }],
  }],
});

test('原生 ask_user_question 调用与结果批推进、退回与清卡', () => {
  const shown = alignmentCardShown();
  assert.ok(Object.is(foldState(shown, nativeCall({ questions: [] }, 'bad-call')), shown));
  const bound = foldState(shown, nativeCall(nativeAlignmentArgs()));
  assert.equal(bound.pendingCard.nativeCallId, 'ask-call-1');
  assert.ok(Object.is(foldState(bound, nativeCall(nativeAlignmentArgs(), 'ask-call-2')), bound));
  assert.ok(Object.is(foldState(bound, nativeResult('other-call', { answers: [{ id: 'q1', selected: ['方案A'] }] })), bound));
  const broken = foldState(bound, nativeResult('ask-call-1', 'not-json'));
  assert.equal(broken.pendingCard, null);
  assert.equal(broken.phase, 'alignment');
  const errored = foldState(bound, nativeResult('ask-call-1', { answers: [] }, { error: { message: 'cancelled' } }));
  assert.equal(errored.pendingCard, null);
  assert.equal(errored.phase, 'alignment');
  const draft = foldState(bound, nativeResult('ask-call-1', { answers: [{ id: 'q1', selected: ['方案A'] }] }));
  assert.equal(draft.phase, 'requirements_draft');
  assert.equal(draft.pendingCard, null);
  const reqPending = applyAction(draft, { action: 'request_requirements_confirm' }, 'call-req');
  const reqBound = foldState(reqPending, nativeCall(nativeConfirmArgs(), 'ask-req'));
  const designed = foldState(reqBound, nativeResult('ask-req', { answers: [{ id: 'decision', selected: ['确认通过 (pass)'] }] }));
  assert.equal(designed.phase, 'design_draft');
  const designPending = applyAction(designed, { action: 'request_design_confirm' }, 'call-design');
  const designBound = foldState(designPending, nativeCall(nativeConfirmArgs(), 'ask-design'));
  const revised = foldState(designBound, nativeResult('ask-design', { answers: [{ id: 'decision', selected: ['需要修改 (revise)'] }] }));
  assert.equal(revised.phase, 'design_draft');
  assert.equal(revised.pendingCard, null);
  const designPending2 = applyAction(revised, { action: 'request_design_confirm' }, 'call-design-2');
  const designBound2 = foldState(designPending2, nativeCall(nativeConfirmArgs(), 'ask-design-2'));
  const coding = foldState(designBound2, nativeResult('ask-design-2', { answers: [{ id: 'decision', selected: ['确认通过 (pass)'] }] }));
  assert.equal(coding.phase, 'coding');
});

test('PTC 子调用路径的原生 ask_user_question 同样折叠推进', () => {
  const shown = alignmentCardShown();
  const start = { type: 'tool/ptc-dispatch-start', data: { subCallId: 'sub-ask', name: 'ask_user_question', arguments: nativeAlignmentArgs() } };
  const bound = foldState(shown, start);
  assert.equal(bound.pendingCard.nativeCallId, 'sub-ask');
  const result = {
    type: 'tool/ptc-dispatch', data: {
      subCallId: 'sub-ask', name: 'ask_user_question',
      content: [{ type: 'text', text: JSON.stringify({ answers: [{ id: 'q1', selected: ['方案B'] }] }) }],
    },
  };
  const draft = foldState(bound, result);
  assert.equal(draft.phase, 'requirements_draft');
  assert.equal(draft.pendingCard, null);
});

test('原生 timed 提问返回 pending 时保留待确认卡，延迟回答消息推进阶段', () => {
  const shown = alignmentCardShown();
  const bound = foldState(shown, nativeCall(nativeAlignmentArgs(), 'timed-ask'));
  const pending = foldState(bound, nativeResult('timed-ask', { pending: true, callId: 'timed-ask', message: 'pending' }));
  assert.equal(pending.pendingCard.nativeCallId, 'timed-ask');
  assert.equal(pending.phase, 'alignment');
  assert.ok(Object.is(foldState(pending, nativeReply('other-call', [{ id: 'q1', selected: ['方案A'] }])), pending));
  assert.ok(Object.is(foldState(pending, { type: 'user/message', data: { source: { kind: 'user-question-reply', callId: 'timed-ask' }, content: [{ type: 'text', text: 'not-json' }] } }), pending));
  const draft = foldState(pending, nativeReply('timed-ask', [{ id: 'q1', selected: ['方案A'] }]));
  assert.equal(draft.phase, 'requirements_draft');
  assert.equal(draft.pendingCard, null);
  const reqPending = applyAction(draft, { action: 'request_requirements_confirm' }, 'call-req');
  const reqBound = foldState(reqPending, nativeCall(nativeConfirmArgs(), 'timed-req'));
  const reqWaiting = foldState(reqBound, nativeResult('timed-req', { pending: true, callId: 'timed-req', message: 'pending' }));
  assert.equal(reqWaiting.pendingCard.nativeCallId, 'timed-req');
  const revised = foldState(reqWaiting, nativeReply('timed-req', [{ id: 'decision', selected: ['需要修改 (revise)'] }]));
  assert.equal(revised.phase, 'requirements_draft');
  assert.equal(revised.pendingCard, null);
});

test('PTC 子调用 timed pending 结果保留卡片并由延迟回答推进', () => {
  const shown = alignmentCardShown();
  const start = { type: 'tool/ptc-dispatch-start', data: { subCallId: 'sub-timed', name: 'ask_user_question', arguments: nativeAlignmentArgs() } };
  const bound = foldState(shown, start);
  const pending = foldState(bound, {
    type: 'tool/ptc-dispatch', data: {
      subCallId: 'sub-timed', name: 'ask_user_question',
      content: [{ type: 'text', text: JSON.stringify({ pending: true, callId: 'sub-timed', message: 'pending' }) }],
    },
  });
  assert.equal(pending.pendingCard.nativeCallId, 'sub-timed');
  assert.equal(pending.phase, 'alignment');
 const draft = foldState(pending, nativeReply('sub-timed', [{ id: 'q1', selected: ['方案B'] }]));
 assert.equal(draft.phase, 'requirements_draft');
 assert.equal(draft.pendingCard, null);
});

test('PTC 子调用 timed pending 在 recommend 行为下按推荐答案自动推进并忽略晚答', () => {
  const shown = alignmentCardShown();
  const args = { questions: [{ id: 'q1', question: '范围？', options: [{ label: '方案A (Recommended)' }, { label: '方案B' }] }] };
  const start = { type: 'tool/ptc-dispatch-start', data: { subCallId: 'sub-rec', name: 'ask_user_question', arguments: args } };
  const bound = foldState(shown, start);
  assert.deepEqual(bound.pendingCard.nativeRecommended, { q1: ['方案A (Recommended)'] });
  const pendingEvent = {
    type: 'tool/ptc-dispatch', data: {
      subCallId: 'sub-rec', name: 'ask_user_question',
      content: [{ type: 'text', text: JSON.stringify({ pending: true, callId: 'sub-rec', message: 'pending' }) }],
    },
  };
  const advanced = foldState(bound, pendingEvent, { timeoutConfig: { timeoutEnabled: true, timeoutSeconds: 30, timeoutBehavior: 'recommend' } });
  assert.equal(advanced.phase, 'requirements_draft');
  assert.equal(advanced.pendingCard, null);
  const late = foldState(advanced, nativeReply('sub-rec', [{ id: 'q1', selected: ['方案B'] }]));
  assert.ok(Object.is(late, advanced));
});

test('recommendedNativeAnswers 按卡片类型与首位选项推荐标记推导推荐答案', () => {
  assert.deepEqual(recommendedNativeAnswers('requirements_confirm', { questions: [] }), { decision: 'pass' });
  assert.deepEqual(recommendedNativeAnswers('design_confirm', {}), { decision: 'pass' });
  assert.deepEqual(recommendedNativeAnswers('unknown', {}), {});
  assert.deepEqual(recommendedNativeAnswers('alignment', null), {});
  const args = {
    questions: [
      { id: 'q1', question: 'a', options: [{ label: '方案A (Recommended)' }, { label: '方案B' }] },
      { id: 'q2', question: 'b', options: [{ label: '方案C（推荐）' }, { label: '方案D' }] },
      { id: 'q3', question: 'c', options: [{ label: '方案E (推荐)' }, { label: '方案F' }] },
      { id: 'q4', question: 'd', options: [{ label: '方案G' }, { label: '方案H (Recommended)' }] },
      { id: 'q5', question: 'e', options: [{ label: '方案I' }] },
      { id: 'q6', question: 'f' },
    ],
  };
  assert.deepEqual(recommendedNativeAnswers('alignment', args), {
    q1: ['方案A (Recommended)'],
    q2: ['方案C（推荐）'],
    q3: ['方案E (推荐)'],
    q4: [],
    q5: [],
    q6: [],
  });
  assert.deepEqual(recommendedNativeAnswers('alignment', { questions: [{ id: 'qw', question: 'q', options: [{ label: 'X ( recommended )' }, { label: 'Y' }] }] }), { qw: ['X ( recommended )'] });
  assert.deepEqual(recommendedNativeAnswers('alignment', { questions: [{ id: 'qe', question: 'q', options: [{ label: 'X（Recommended）' }, { label: 'Y' }] }] }), { qe: ['X（Recommended）'] });
  // 多选题取排在最前的推荐选项
  assert.deepEqual(
    recommendedNativeAnswers('alignment', { questions: [{ id: 'qm', question: 'q', multi_select: true, options: [{ label: '甲 (Recommended)' }, { label: '乙 (Recommended)' }] }] }),
    { qm: ['甲 (Recommended)'] },
  );
});

test('原生调用记录 nativeRecommended 并被 parseState 接受', () => {
  const shown = alignmentCardShown();
  const bound = foldState(shown, nativeCall(nativeAlignmentArgs(), 'rec-call'));
  assert.deepEqual(bound.pendingCard.nativeRecommended, { q1: [] });
  assert.deepEqual(parseState(bound).pendingCard.nativeRecommended, { q1: [] });
  const args = { questions: [{ id: 'q1', question: '范围？', options: [{ label: '方案A (Recommended)' }, { label: '方案B' }] }] };
  const boundRec = foldState(shown, nativeCall(args, 'rec-call-2'));
  assert.deepEqual(boundRec.pendingCard.nativeRecommended, { q1: ['方案A (Recommended)'] });
});

test('超时 recommend 行为：对齐卡按首位推荐选项自动推进，晚答忽略', () => {
  const config = { timeoutEnabled: true, timeoutSeconds: 5, timeoutBehavior: 'recommend' };
  const shown = alignmentCardShown();
  const args = { questions: [{ id: 'q1', question: '范围？', options: [{ label: '方案A (Recommended)' }, { label: '方案B' }] }] };
  const bound = foldState(shown, nativeCall(args, 'timed-ask'));
  const pendingEvent = nativeResult('timed-ask', { pending: true, callId: 'timed-ask', message: 'pending' });
  const advanced = foldState(bound, pendingEvent, { timeoutConfig: config });
  assert.equal(advanced.phase, 'requirements_draft');
  assert.equal(advanced.pendingCard, null);
  const late = nativeReply('timed-ask', [{ id: 'q1', selected: ['方案B'] }]);
  assert.ok(Object.is(foldState(advanced, late, { timeoutConfig: config }), advanced));
});

test('超时 recommend 行为：对齐卡全部跳过只清卡不推进阶段，晚答忽略', () => {
  const config = { timeoutEnabled: true, timeoutSeconds: 5, timeoutBehavior: 'recommend' };
  const shown = alignmentCardShown();
  const bound = foldState(shown, nativeCall(nativeAlignmentArgs(), 'skip-ask'));
  const pendingEvent = nativeResult('skip-ask', { pending: true, callId: 'skip-ask', message: 'pending' });
  const cleared = foldState(bound, pendingEvent, { timeoutConfig: config });
  assert.equal(cleared.phase, 'alignment');
  assert.equal(cleared.pendingCard, null);
  const late = nativeReply('skip-ask', [{ id: 'q1', selected: ['方案A'] }]);
  assert.ok(Object.is(foldState(cleared, late, { timeoutConfig: config }), cleared));
});

test('超时 recommend 行为：确认卡按 pass 自动推进并忽略晚答', () => {
  const config = { timeoutEnabled: true, timeoutSeconds: 5, timeoutBehavior: 'recommend' };
  const draft = requirementsDraft();
  const reqPending = applyAction(draft, { action: 'request_requirements_confirm' }, 'call-req');
  const reqBound = foldState(reqPending, nativeCall(nativeConfirmArgs(), 'timed-req'));
  assert.deepEqual(reqBound.pendingCard.nativeRecommended, { decision: 'pass' });
  const designed = foldState(reqBound, nativeResult('timed-req', { pending: true, callId: 'timed-req', message: 'pending' }), { timeoutConfig: config });
  assert.equal(designed.phase, 'design_draft');
  assert.equal(designed.pendingCard, null);
  const late = nativeReply('timed-req', [{ id: 'decision', selected: ['需要修改 (revise)'] }]);
  assert.ok(Object.is(foldState(designed, late, { timeoutConfig: config }), designed));

  const trimmedDraft = requirementsDraftFor('design=off coding=on review=on');
  const trimmedPending = applyAction(trimmedDraft, { action: 'request_requirements_confirm' }, 'call-req-trim');
  const trimmedBound = foldState(trimmedPending, nativeCall(nativeConfirmArgs(), 'timed-req-trim'));
  const coded = foldState(trimmedBound, nativeResult('timed-req-trim', { pending: true, callId: 'timed-req-trim', message: 'pending' }), { timeoutConfig: config });
  assert.equal(coded.phase, 'coding');
  assert.equal(coded.pendingCard, null);

  const designPending = applyAction(designed, { action: 'request_design_confirm' }, 'call-design');
  const designBound = foldState(designPending, nativeCall(nativeConfirmArgs(), 'timed-design'));
  const codedDesign = foldState(designBound, nativeResult('timed-design', { pending: true, callId: 'timed-design', message: 'pending' }), { timeoutConfig: config });
  assert.equal(codedDesign.phase, 'coding');
  assert.equal(codedDesign.pendingCard, null);
});

test('超时 pending 行为保留待确认卡等待晚答；超时关闭与缺失推荐答案不自动推进', () => {
  const pendingConfig = { timeoutEnabled: true, timeoutSeconds: 5, timeoutBehavior: 'pending' };
  const recommendConfig = { timeoutEnabled: true, timeoutSeconds: 5, timeoutBehavior: 'recommend' };
  const shown = alignmentCardShown();
  const args = { questions: [{ id: 'q1', question: '范围？', options: [{ label: '方案A (Recommended)' }, { label: '方案B' }] }] };
  const bound = foldState(shown, nativeCall(args, 'p-ask'));
  const pendingEvent = nativeResult('p-ask', { pending: true, callId: 'p-ask', message: 'pending' });
  const waiting = foldState(bound, pendingEvent, { timeoutConfig: pendingConfig });
  assert.equal(waiting.phase, 'alignment');
  assert.equal(waiting.pendingCard.nativeCallId, 'p-ask');
  const late = nativeReply('p-ask', [{ id: 'q1', selected: ['方案B'] }]);
  const draft = foldState(waiting, late, { timeoutConfig: pendingConfig });
  assert.equal(draft.phase, 'requirements_draft');
  assert.equal(draft.pendingCard, null);
  // 超时关闭：pending 不推进（旧行为）
  const disabledWaiting = foldState(bound, pendingEvent, { timeoutConfig: { timeoutEnabled: false, timeoutSeconds: 5, timeoutBehavior: 'recommend' } });
  assert.equal(disabledWaiting.phase, 'alignment');
  assert.equal(disabledWaiting.pendingCard.nativeCallId, 'p-ask');
  assert.ok(Object.is(foldState(bound, pendingEvent), bound));
  // 缺失 nativeRecommended 时保守保留 pending
  const missingRec = { ...bound, pendingCard: { ...bound.pendingCard, nativeRecommended: undefined } };
  const conservative = foldState(missingRec, pendingEvent, { timeoutConfig: recommendConfig });
  assert.equal(conservative.phase, 'alignment');
  assert.equal(conservative.pendingCard.nativeCallId, 'p-ask');
});

test('阶段上下文消息按 source 匹配更新 contextKey，不匹配或重复时返回原引用', () => {
  const activated = foldState(blankState(), ACTIVATE);
  assert.equal(activated.contextKey, '0:inactive');
  const aligned = foldState(activated, phaseContextMessage('alignment', 1));
  assert.equal(aligned.contextKey, '1:alignment');
  assert.ok(Object.is(foldState(aligned, phaseContextMessage('alignment', 1)), aligned));
  assert.ok(Object.is(foldState(aligned, phaseContextMessage('requirements_draft', 1)), aligned));
  assert.ok(Object.is(foldState(aligned, phaseContextMessage('alignment', 2)), aligned));
  assert.ok(Object.is(foldState(aligned, { type: 'user/message', data: { source: { kind: PHASE_CONTEXT_SOURCE, phase: 'alignment' } } }), aligned));
  const draft = requirementsDraft();
  assert.equal(foldState(draft, phaseContextMessage('requirements_draft', 1)).contextKey, '1:requirements_draft');
  const off = foldState(aligned, switchEvent('off'));
  assert.equal(off.contextKey, '1:alignment');
  assert.equal(foldState(off, phaseContextMessage('inactive', 1)).contextKey, '1:inactive');
  const cancelled = foldState(draft, switchEvent('cancel'));
  assert.equal(foldState(cancelled, phaseContextMessage('cancelled', 1)).contextKey, '1:cancelled');
});

test('compaction 成功后重置 contextKey 以便下一步重新注入当前阶段上下文', () => {
  const aligned = foldState(foldState(blankState(), ACTIVATE), phaseContextMessage('alignment', 1));
  assert.equal(aligned.contextKey, '1:alignment');
  const compacted = foldState(aligned, { type: 'compaction/end', data: { compactionId: 'c1', turn: null } });
  assert.equal(compacted.contextKey, '');
  assert.equal(foldState(compacted, phaseContextMessage('alignment', 1)).contextKey, '1:alignment');
  assert.ok(Object.is(foldState(aligned, { type: 'compaction/end', data: { compactionId: 'c1', turn: null, error: 'failed' } }), aligned));
  const blank = blankState();
  assert.ok(Object.is(foldState(blank, { type: 'compaction/end', data: { compactionId: 'c1', turn: null } }), blank));
});

test('parseGateCommand 解析 on/off/cancel/trim 语法与非法输入', () => {
  assert.deepEqual(parseGateCommand('on'), { type: 'on' });
  assert.deepEqual(parseGateCommand(' ON '), { type: 'on' });
  assert.deepEqual(parseGateCommand('off'), { type: 'off' });
  assert.deepEqual(parseGateCommand('  cancel '), { type: 'cancel' });
  assert.deepEqual(parseGateCommand('trim design=off'), { type: 'trim', changes: { design: false } });
  assert.deepEqual(parseGateCommand('trim design=off coding=on review=off'), { type: 'trim', changes: { design: false, coding: true, review: false } });
  assert.deepEqual(parseGateCommand('  TRIM   DESIGN=OFF   CODING=ON  '), { type: 'trim', changes: { design: false, coding: true } });
  assert.deepEqual(parseGateCommand('trim design=on design=on'), { type: 'trim', changes: { design: true } });
  for (const bad of [null, undefined, 1, '', '   ', 'on extra', 'off now', 'cancel please', 'timeout-check', 'timeout-check extra', 'trim', 'trim design', 'trim design=maybe', 'trim foo=on', 'trim design=off foo=on', 'trim design=off design=on', 'trim design', 'trim =on', 'trim design=on=off']) {
    assert.equal(parseGateCommand(bad), null, `input ${String(bad)} must be rejected`);
  }
});

test('gateView 提供客户端所需的纯 JSON 视图（阶段状态与裁剪配置）', () => {
  const allPending = STAGE_IDS.map(id => ({ id, status: 'pending' }));
  const blank = gateView(blankState());
  assert.deepEqual(blank, {
    active: false, phase: 'inactive', phaseLabel: '未激活', skillLoaded: false, topic: '', workflowSeq: 0,
    trim: { design: true, coding: true, review: true }, stages: allPending,
  });
  assert.deepEqual(parseGateView(blank), blank);

  const activated = gateView(foldState(blankState(), ACTIVATE));
  assert.equal(activated.active, true);
  assert.equal(activated.phase, 'alignment');
  assert.equal(activated.workflowSeq, 1);
  assert.deepEqual(activated.stages, [
    { id: 'requirements', status: 'current' },
    { id: 'design', status: 'pending' },
    { id: 'coding', status: 'pending' },
    { id: 'review', status: 'pending' },
    { id: 'acceptance', status: 'pending' },
  ]);
  assert.deepEqual(parseGateView(activated), activated);

  const viewOf = state => gateView(state).stages;
  assert.deepEqual(viewOf(requirementsDraft()), [
    { id: 'requirements', status: 'current' }, { id: 'design', status: 'pending' },
    { id: 'coding', status: 'pending' }, { id: 'review', status: 'pending' }, { id: 'acceptance', status: 'pending' },
  ]);
  assert.deepEqual(viewOf(designDraft()), [
    { id: 'requirements', status: 'completed' }, { id: 'design', status: 'current' },
    { id: 'coding', status: 'pending' }, { id: 'review', status: 'pending' }, { id: 'acceptance', status: 'pending' },
  ]);
  assert.deepEqual(viewOf(codingState()), [
    { id: 'requirements', status: 'completed' }, { id: 'design', status: 'completed' },
    { id: 'coding', status: 'current' }, { id: 'review', status: 'pending' }, { id: 'acceptance', status: 'pending' },
  ]);
  assert.deepEqual(viewOf(reviewingState()), [
    { id: 'requirements', status: 'completed' }, { id: 'design', status: 'completed' },
    { id: 'coding', status: 'completed' }, { id: 'review', status: 'current' }, { id: 'acceptance', status: 'pending' },
  ]);
  assert.deepEqual(viewOf(acceptanceState()), [
    { id: 'requirements', status: 'completed' }, { id: 'design', status: 'completed' },
    { id: 'coding', status: 'completed' }, { id: 'review', status: 'completed' }, { id: 'acceptance', status: 'current' },
  ]);
  const reviewingView = gateView(reviewingState());
  assert.equal(reviewingView.topic, 'gate');
  assert.equal(reviewingView.phase, 'reviewing');
  assert.equal(reviewingView.phaseLabel, '代码审查');

  // 回退：回退后目标阶段及后续变为未完成（按当前阶段计算）
  const reworked = foldState(reviewingState(), gateCall('rework', 'call-rework'));
  assert.equal(reworked.phase, 'coding');
  assert.deepEqual(viewOf(reworked), viewOf(codingState()));
  const reworkedAcceptance = foldState(acceptanceState(), gateCall('rework', 'call-rework-2'));
  assert.equal(reworkedAcceptance.phase, 'coding');
  assert.deepEqual(viewOf(reworkedAcceptance), viewOf(codingState()));

  // finish 自动回到新一轮：topic 清空、workflowSeq 递增、阶段回到需求阶段
  const doneView = gateView(foldState(acceptanceState(), gateCall('finish', 'call-finish')));
  assert.equal(doneView.active, true);
  assert.equal(doneView.phase, 'alignment');
  assert.equal(doneView.topic, '');
  assert.equal(doneView.workflowSeq, 2);
  assert.deepEqual(doneView.stages, viewOf(foldState(blankState(), ACTIVATE)));
});

test('gateView 支持裁剪配置、inactive 与 cancelled 的阶段状态', () => {
  const trimmedInactive = gateView(foldState(blankState(), switchEvent('trim design=off coding=off')));
  assert.deepEqual(trimmedInactive.trim, { design: false, coding: false, review: true });
  assert.equal(trimmedInactive.phase, 'inactive');
  assert.deepEqual(trimmedInactive.stages, [
    { id: 'requirements', status: 'pending' },
    { id: 'review', status: 'pending' },
    { id: 'acceptance', status: 'pending' },
  ]);
  assert.deepEqual(parseGateView(trimmedInactive), trimmedInactive);

  const trimmedActive = gateView(requirementsDraftFor('design=off coding=off'));
  assert.deepEqual(trimmedActive.trim, { design: false, coding: false, review: true });
  assert.deepEqual(trimmedActive.stages, [
    { id: 'requirements', status: 'current' },
    { id: 'review', status: 'pending' },
    { id: 'acceptance', status: 'pending' },
  ]);

  // 已取消：按 beforeCancel 保留取消前进度颜色
  const cancelled = foldState(codingState(), switchEvent('cancel'));
  const cancelledView = gateView(cancelled);
  assert.equal(cancelledView.active, false);
  assert.equal(cancelledView.phase, 'cancelled');
  assert.equal(cancelledView.phaseLabel, '工作流已取消');
  assert.deepEqual(cancelledView.stages, [
    { id: 'requirements', status: 'completed' }, { id: 'design', status: 'completed' },
    { id: 'coding', status: 'current' }, { id: 'review', status: 'pending' }, { id: 'acceptance', status: 'pending' },
  ]);
  assert.deepEqual(parseGateView(cancelledView), cancelledView);

  // 取消后修改裁剪配置：裁剪阶段不再显示，当前阶段保持原进度
  const cancelledTrimmed = gateView(foldState(cancelled, switchEvent('trim design=off coding=off')));
  assert.equal(cancelledTrimmed.phase, 'cancelled');
  assert.deepEqual(cancelledTrimmed.stages, [
    { id: 'requirements', status: 'completed' },
    { id: 'review', status: 'pending' },
    { id: 'acceptance', status: 'pending' },
  ]);

  // beforeCancel 为 null 的已取消状态全部 pending
  const cancelledNoProgress = { ...blankState(), phase: 'cancelled', beforeCancel: null };
  assert.deepEqual(gateView(cancelledNoProgress).stages, STAGE_IDS.map(id => ({ id, status: 'pending' })));

  // 非法视图被拒绝
  const valid = gateView(blankState());
  assert.throws(() => parseGateView(null));
  assert.throws(() => parseGateView({ ...valid, active: 'yes' }));
  assert.throws(() => parseGateView({ ...valid, phase: 'unknown' }));
  assert.throws(() => parseGateView({ ...valid, phaseLabel: 1 }));
  assert.throws(() => parseGateView({ ...valid, skillLoaded: 1 }));
  assert.throws(() => parseGateView({ ...valid, topic: 1 }));
  assert.throws(() => parseGateView({ ...valid, workflowSeq: -1 }));
  assert.throws(() => parseGateView({ ...valid, workflowSeq: 1.5 }));
  assert.throws(() => parseGateView({ ...valid, trim: null }));
  assert.throws(() => parseGateView({ ...valid, trim: { design: true, coding: true } }));
  assert.throws(() => parseGateView({ ...valid, trim: { design: 'yes', coding: true, review: true } }));
  assert.throws(() => parseGateView({ ...valid, stages: 'x' }));
  assert.throws(() => parseGateView({ ...valid, stages: [{ id: 'unknown', status: 'pending' }] }));
  assert.throws(() => parseGateView({ ...valid, stages: [{ id: 'requirements', status: 'done' }] }));
  assert.throws(() => parseGateView({ ...valid, stages: [{ id: 'requirements', status: 'pending' }, { id: 'requirements', status: 'pending' }] }));
  assert.throws(() => parseGateView({ ...valid, trim: { design: false, coding: true, review: true }, stages: [{ id: 'design', status: 'pending' }] }));
});

test('enabledStageIds 与 stageConfigSummary 按固定顺序计算启用/裁剪阶段', () => {
  assert.deepEqual(enabledStageIds(undefined), [...STAGE_IDS]);
  assert.deepEqual(enabledStageIds({ design: true, coding: true, review: true }), ['requirements', 'design', 'coding', 'review', 'acceptance']);
  assert.deepEqual(enabledStageIds({ design: false, coding: false, review: true }), ['requirements', 'review', 'acceptance']);
  assert.deepEqual(enabledStageIds({ design: false, coding: true, review: false }), ['requirements', 'coding', 'acceptance']);
  assert.equal(stageConfigSummary({ design: false, coding: false, review: true }), '阶段配置：已启用 需求阶段、审核阶段、验收阶段；已裁剪 设计阶段、编码阶段。');
  assert.equal(stageConfigSummary({ design: true, coding: true, review: true }), '阶段配置：已启用 需求阶段、设计阶段、编码阶段、审核阶段、验收阶段；已裁剪 无。');
  assert.equal(stageConfigSummary(undefined), '阶段配置：已启用 需求阶段、设计阶段、编码阶段、审核阶段、验收阶段；已裁剪 无。');
  assert.equal(stageConfigSummary({ design: true, coding: false, review: false }), '阶段配置：已启用 需求阶段、设计阶段、验收阶段；已裁剪 编码阶段、审核阶段。');
});

import test from 'node:test';
import assert from 'node:assert/strict';

import { ASK_TOOL_NATIVE, applyAction, blankState, foldState } from '../lib/state.js';
import { GATED_PHASES, evaluateGuard, extractPatchPaths, validatePendingAskUser, validatePendingNativeAskUser } from '../lib/guard.js';

const CWD = '/workspace/project';
const TOPIC = 'gate';
const WORKFLOW_DIR = `${CWD}/.engineering-workflow/${TOPIC}`;

const switchEvent = value => ({
  type: 'command/run',
  data: { commandId: `cmd-${value}`, name: 'workflow-gate', args: ` ${value}`, source: { kind: 'user' } },
});
const ACTIVATE = switchEvent('on');
const toolCall = (name, callId, args) => ({ type: 'tool/call', data: { callId, name, arguments: JSON.stringify(args) } });
const gateCall = (action, callId, extra = {}) => toolCall('workflow_gate', callId, { action, ...extra });
const ledger = data => ({ type: 'plugin:dsh-deep-ptc-mode/cards', data: { v: 2, ...data } });
const showCard = (id, rev, body) => ledger({ op: 'show', id, rev, turn: 1, body });
const answered = (id, rev, answers) => ledger({ op: 'phase', id, rev, phase: 'answered', result: { answers } });
const fold = (events, start = blankState()) => events.reduce((state, event) => foldState(state, event), start);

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

const activatedState = () => foldState(blankState(), ACTIVATE);
const alignmentState = () => fold([
  ACTIVATE,
  gateCall('begin', 'call-begin', { topic: TOPIC }),
  showCard(ALIGNMENT_CARD, 10, alignmentBody()),
]);
const requirementsDraftState = () => fold([answered(ALIGNMENT_CARD, 10, { q1: 'a' })], alignmentState());
const requirementsShownState = () => fold([
  gateCall('request_requirements_confirm', 'call-req'),
  showCard(REQUIREMENTS_CARD, 20, confirmBody()),
], requirementsDraftState());
const designDraftState = () => fold([answered(REQUIREMENTS_CARD, 20, { decision: 'pass' })], requirementsShownState());
const designShownState = () => fold([
  gateCall('request_design_confirm', 'call-design'),
  showCard(DESIGN_CARD, 30, confirmBody()),
], designDraftState());
const codingState = () => fold([answered(DESIGN_CARD, 30, { decision: 'pass' })], designShownState());
const reviewingState = () => fold([gateCall('advance', 'call-advance-review')], codingState());
const acceptanceState = () => fold([gateCall('advance', 'call-advance-accept')], reviewingState());
const finishedState = () => fold([gateCall('finish', 'call-finish')], acceptanceState());
const requirementsConfirmedState = () => ({ ...designDraftState(), phase: 'requirements_confirmed' });
const cancelledState = () => foldState(requirementsDraftState(), switchEvent('cancel'));

function execOf(name, args, overrides = {}) {
  return {
    callId: `call-${name}`,
    rootCallId: `call-${name}`,
    name,
    arguments: args,
    agent: { session: { header: { cwd: CWD } } },
    signal: new AbortController().signal,
    ...overrides,
  };
}
function assertDenied(state, exec, ...needles) {
  const denial = evaluateGuard(exec, () => state);
  assert.ok(denial, `expected ${exec.name} to be denied`);
  assert.equal(typeof denial.reason, 'string');
  assert.deepEqual(denial.info, { name: 'EngineeringWorkflowGateError', code: 'EWF_GATE_DENIED' });
  for (const needle of needles) {
    assert.ok(denial.reason.includes(needle), `reason should include ${JSON.stringify(needle)}: ${denial.reason}`);
  }
  return denial;
}
function assertAllowed(state, exec) {
  assert.equal(evaluateGuard(exec, () => state), undefined, `expected ${exec.name} to be allowed`);
}

test('GATED_PHASES 为四个受控阶段，未打开开关与已取消会话不受拦截（AC7）', () => {
  assert.deepEqual([...GATED_PHASES], ['alignment', 'requirements_draft', 'requirements_confirmed', 'design_draft']);
  const state = blankState();
  assertAllowed(state, execOf('write', { file_path: 'src/index.js', content: '' }));
  assertAllowed(state, execOf('edit', { file_path: 'src/index.js', old_string: 'a', new_string: 'b' }));
  assertAllowed(state, execOf('apply_patch', { input: '*** Begin Patch\n*** Add File: src/a.js\n+x\n*** End Patch' }));
  assertAllowed(state, execOf('subagent', { description: 'x', prompt: 'y' }));
  assertAllowed(state, execOf('subagent_fork', { description: 'x', prompt: 'y' }));
  assertAllowed(state, execOf('team_task_create', { subject: 'x', description: 'y' }));
  assertAllowed(state, execOf('team_task_update', { task_id: 'task-1', action: 'claim' }));
  assertAllowed(state, execOf('ask_user', { id: 'any', title: 't', questions: [] }));

  const cancelled = cancelledState();
  assert.equal(cancelled.phase, 'cancelled');
  assertAllowed(cancelled, execOf('write', { file_path: 'src/index.js', content: '' }));
  assertAllowed(cancelled, execOf('subagent', { description: 'x', prompt: 'y' }));
  assertAllowed(cancelled, execOf('team_task_create', { subject: 'x', description: 'y' }));
});

test('alignment 阶段禁写任何文件（AC1）', () => {
  const state = activatedState();
  assertDenied(state, execOf('write', { file_path: '.engineering-workflow/gate/requirements-gate.md', content: 'x' }),
    '当前阶段 alignment（需求对齐）', 'write', '需求对齐阶段禁止写入任何文件', '应完成的下一步', 'workflow_gate begin');
  assertDenied(state, execOf('write', { file_path: `${WORKFLOW_DIR}/requirements-gate.md`, content: 'x' }), 'alignment', 'write');
  assertDenied(state, execOf('write', { file_path: 'src/index.js', content: 'x' }), 'alignment', 'write', '当前阶段允许', '应完成的下一步');
  assertDenied(state, execOf('write', { content: 'x' }), 'file_path');
  assertDenied(state, execOf('write', { file_path: '   ', content: 'x' }), 'file_path');
  assertDenied(state, execOf('edit', { file_path: '.engineering-workflow/gate/requirements-gate.md', old_string: 'a', new_string: 'b' }), 'alignment', 'edit');
  assertDenied(state, execOf('apply_patch', { input: '*** Begin Patch\n*** Add File: .engineering-workflow/gate/requirements-gate.md\n+x\n*** End Patch' }), 'alignment', 'apply_patch', '需求对齐阶段禁止写入任何文件');
  assertDenied(state, execOf('apply_patch', { input: 'not a patch' }), 'alignment', 'apply_patch', '未解析出任何写入路径');

  const pending = alignmentState();
  assertDenied(pending, execOf('write', { file_path: '.engineering-workflow/gate/requirements-gate.md', content: 'x' }),
    '当前阶段 alignment', ALIGNMENT_CARD, 'ask_user');
});

test('alignment 阶段拒绝子代理与团队任务，放行只读工具（AC3/FR6）', () => {
  const state = alignmentState();
  assertDenied(state, execOf('subagent', { description: 'x', prompt: 'y' }), '当前阶段 alignment', 'subagent', '应完成的下一步');
  assertDenied(state, execOf('subagent_fork', { description: 'x', prompt: 'y' }), '当前阶段 alignment', 'subagent_fork');
  assertDenied(state, execOf('team_task_create', { subject: 'x', description: 'y' }), '当前阶段 alignment', 'team_task_create');
  assertDenied(state, execOf('team_task_update', { task_id: 'task-1', action: 'claim' }), '当前阶段 alignment', 'team_task_update');
  for (const [name, args] of [['read', { file_path: 'src/index.js' }], ['grep', { pattern: 'x' }], ['glob', { pattern: '*' }], ['bash', { command: 'rm -rf src' }], ['workflow_gate', { action: 'status' }], ['skill', { name: 'engineering-workflow' }], ['team_task_list', {}], ['team_task_get', { task_id: 'task-1' }]]) {
    assertAllowed(state, execOf(name, args));
  }
  assertAllowed(state, execOf('ask_user', { id: 'general-question', title: '一般问题', questions: [] }));
});

test('requirements_draft 阶段只允许写入工作流文档目录内的非 design- 文件（AC2）', () => {
  const state = requirementsDraftState();
  assertAllowed(state, execOf('write', { file_path: '.engineering-workflow/gate/requirements-gate.md', content: 'x' }));
  assertAllowed(state, execOf('write', { file_path: `${WORKFLOW_DIR}/sub/requirements-more.md`, content: 'x' }));
  assertAllowed(state, execOf('edit', { file_path: '.engineering-workflow/gate/requirements-gate.md', old_string: 'a', new_string: 'b' }));
  assertAllowed(state, execOf('apply_patch', { input: '*** Begin Patch\n*** Add File: .engineering-workflow/gate/requirements-gate.md\n+x\n*** End Patch' }));
  assertAllowed(state, execOf('apply_patch', { input: '*** Begin Patch\n*** Delete File: .engineering-workflow/gate/old.md\n*** End Patch' }));

  assertDenied(state, execOf('write', { file_path: '.engineering-workflow/gate/design-gate-01.md', content: 'x' }),
    '当前阶段 requirements_draft（需求规格草稿）', 'design-', 'request_requirements_confirm', '应完成的下一步');
  assertDenied(state, execOf('write', { file_path: 'src/index.js', content: 'x' }),
    '当前阶段 requirements_draft', 'write', '目标不在工作流文档目录', 'request_requirements_confirm');
  assertDenied(state, execOf('write', { file_path: '.engineering-workflow/other/requirements-gate.md', content: 'x' }), '目标不在工作流文档目录');
  assertDenied(state, execOf('write', { file_path: '.engineering-workflow/gate/../other/requirements.md', content: 'x' }), '目标不在工作流文档目录');
  assertDenied(state, execOf('edit', { file_path: 'src/index.js', old_string: 'a', new_string: 'b' }), 'requirements_draft', 'edit');
  assertDenied(state, execOf('apply_patch', { input: '*** Begin Patch\n*** Add File: .engineering-workflow/gate/requirements-gate.md\n+x\n*** Add File: src/index.js\n+y\n*** End Patch' }), 'apply_patch', '越界', 'src/index.js');
  assertDenied(state, execOf('apply_patch', { input: '*** Begin Patch\n*** Update File: .engineering-workflow/gate/requirements-gate.md\n*** Move to: src/moved.js\n*** End Patch' }), 'apply_patch', '越界', 'src/moved.js');

  assertDenied(state, execOf('subagent', { description: 'x', prompt: 'y' }), 'requirements_draft', 'subagent', 'request_requirements_confirm');
  assertDenied(state, execOf('subagent_fork', { description: 'x', prompt: 'y' }), 'requirements_draft', 'subagent_fork');
  assertDenied(state, execOf('team_task_create', { subject: 'x', description: 'y' }), 'requirements_draft', 'team_task_create');
  assertDenied(state, execOf('team_task_update', { task_id: 'task-1', action: 'complete' }), 'requirements_draft', 'team_task_update');
  assertAllowed(state, execOf('team_task_list', {}));
  assertAllowed(state, execOf('team_task_get', { task_id: 'task-1' }));
});

test('requirements_confirmed 阶段仅允许写工作流目录内文件并拒绝派发', () => {
  const state = requirementsConfirmedState();
  assert.equal(state.phase, 'requirements_confirmed');
  assertAllowed(state, execOf('write', { file_path: '.engineering-workflow/gate/design-gate-01.md', content: 'x' }));
  assertAllowed(state, execOf('write', { file_path: '.engineering-workflow/gate/requirements-gate.md', content: 'x' }));
  assertAllowed(state, execOf('apply_patch', { input: '*** Begin Patch\n*** Add File: .engineering-workflow/gate/design-gate-01.md\n+x\n*** End Patch' }));

  assertDenied(state, execOf('write', { file_path: 'src/index.js', content: 'x' }),
    '当前阶段 requirements_confirmed（需求规格已确认）', 'write', '目标不在工作流文档目录', 'workflow_gate status', '应完成的下一步');
  assertDenied(state, execOf('edit', { file_path: 'src/index.js', old_string: 'a', new_string: 'b' }), 'requirements_confirmed', 'edit', 'workflow_gate status');
  assertDenied(state, execOf('write', { file_path: '/tmp/outside.md', content: 'x' }), 'requirements_confirmed', 'write');
  assertDenied(state, execOf('apply_patch', { input: '*** Begin Patch\n*** Add File: .engineering-workflow/gate/design-gate-01.md\n+x\n*** Add File: src/index.js\n+y\n*** End Patch' }), 'apply_patch', '越界');

  assertDenied(state, execOf('subagent', { description: 'x', prompt: 'y' }), 'requirements_confirmed', 'subagent', 'workflow_gate status');
  assertDenied(state, execOf('subagent_fork', { description: 'x', prompt: 'y' }), 'requirements_confirmed', 'subagent_fork');
  assertDenied(state, execOf('team_task_create', { subject: 'x', description: 'y' }), 'requirements_confirmed', 'team_task_create');
  assertDenied(state, execOf('team_task_update', { task_id: 'task-1', action: 'claim' }), 'requirements_confirmed', 'team_task_update');
});

test('design_draft 阶段仅允许写工作流目录内文件并拒绝派发', () => {
  const state = designDraftState();
  assert.equal(state.phase, 'design_draft');
  assertAllowed(state, execOf('write', { file_path: '.engineering-workflow/gate/design-gate-01.md', content: 'x' }));
  assertAllowed(state, execOf('write', { file_path: '.engineering-workflow/gate/requirements-gate.md', content: 'x' }));
  assertAllowed(state, execOf('edit', { file_path: '.engineering-workflow/gate/design-gate-01.md', old_string: 'a', new_string: 'b' }));
  assertAllowed(state, execOf('apply_patch', { input: '*** Begin Patch\n*** Add File: .engineering-workflow/gate/design-gate-01.md\n+x\n*** End Patch' }));

  assertDenied(state, execOf('write', { file_path: 'src/index.js', content: 'x' }),
    '当前阶段 design_draft（设计/实现说明草稿）', 'write', '目标不在工作流文档目录', 'request_design_confirm', '应完成的下一步');
  assertDenied(state, execOf('edit', { file_path: '/tmp/outside.md', old_string: 'a', new_string: 'b' }), 'design_draft', 'edit', 'request_design_confirm');
  assertDenied(state, execOf('apply_patch', { input: '*** Begin Patch\n*** Add File: .engineering-workflow/gate/design-gate-01.md\n+x\n*** Add File: src/index.js\n+y\n*** End Patch' }), 'apply_patch', '越界');
  assertDenied(state, execOf('subagent', { description: 'x', prompt: 'y' }), 'design_draft', 'subagent', 'request_design_confirm');
  assertDenied(state, execOf('subagent_fork', { description: 'x', prompt: 'y' }), 'design_draft', 'subagent_fork');
  assertDenied(state, execOf('team_task_create', { subject: 'x', description: 'y' }), 'design_draft', 'team_task_create');
  assertDenied(state, execOf('team_task_update', { task_id: 'task-1', action: 'claim' }), 'design_draft', 'team_task_update');

  // 设计确认卡待回答时，写源码仍被拒绝且下一步提示发送设计确认卡
  const shown = designShownState();
  assertDenied(shown, execOf('write', { file_path: 'src/index.js', content: 'x' }), 'design_draft', DESIGN_CARD, 'ask_user');
  assertAllowed(shown, execOf('write', { file_path: '.engineering-workflow/gate/design-gate-02.md', content: 'x' }));
});

test('coding / reviewing / acceptance 阶段全部工具放行', () => {
  for (const [label, state] of [['coding', codingState()], ['reviewing', reviewingState()], ['acceptance', acceptanceState()]]) {
    assert.equal(state.phase, label);
    assertAllowed(state, execOf('write', { file_path: 'src/index.js', content: 'x' }));
    assertAllowed(state, execOf('edit', { file_path: '/tmp/outside.md', old_string: 'a', new_string: 'b' }));
    assertAllowed(state, execOf('apply_patch', { input: '*** Begin Patch\n*** Add File: src/index.js\n+x\n*** End Patch' }));
    assertAllowed(state, execOf('subagent', { description: 'x', prompt: 'y' }));
    assertAllowed(state, execOf('subagent_fork', { description: 'x', prompt: 'y' }));
    assertAllowed(state, execOf('team_task_create', { subject: 'x', description: 'y' }));
    assertAllowed(state, execOf('team_task_update', { task_id: 'task-1', action: 'claim' }));
    assertAllowed(state, execOf('ask_user', { id: 'general', title: '', questions: [] }));
    assertAllowed(state, execOf('ask_user_question', { questions: [] }));
  }
});

test('finish 自动进入新一轮 alignment 后守卫重新约束写入与派发', () => {
  const state = finishedState();
  assert.equal(state.phase, 'alignment');
  assert.equal(state.active, true);
  assert.equal(state.workflowSeq, 2);
  assertDenied(state, execOf('write', { file_path: 'src/index.js', content: 'x' }), '当前阶段 alignment（需求对齐）', 'write', 'workflow_gate begin');
  assertDenied(state, execOf('write', { file_path: '.engineering-workflow/gate/requirements-gate.md', content: 'x' }), 'alignment', '需求对齐阶段禁止写入任何文件');
  assertDenied(state, execOf('subagent', { description: 'x', prompt: 'y' }), '当前阶段 alignment', 'subagent');
  assertDenied(state, execOf('team_task_create', { subject: 'x', description: 'y' }), '当前阶段 alignment', 'team_task_create');
});

test('revise 退回后守卫恢复对应草稿阶段约束（AC8 守卫侧）', () => {
  const pending = applyAction(requirementsDraftState(), { action: 'request_requirements_confirm' }, 'call-req-2');
  const shown = foldState(pending, showCard('ewf-1-requirements_confirm-3', 21, confirmBody()));
  const stillDraft = foldState(shown, answered('ewf-1-requirements_confirm-3', 21, { decision: 'revise' }));
  assert.equal(stillDraft.phase, 'requirements_draft');
  assertDenied(stillDraft, execOf('write', { file_path: '.engineering-workflow/gate/design-gate-02.md', content: 'x' }), 'requirements_draft', 'design-');
  assertDenied(stillDraft, execOf('write', { file_path: 'src/index.js', content: 'x' }), 'requirements_draft', 'write');

  // 设计确认 revise 后回到 design_draft，仍只能写工作流目录内文件
  const designPending = applyAction(designDraftState(), { action: 'request_design_confirm' }, 'call-design-2');
  assert.equal(designPending.pendingCard.id, 'ewf-1-design_confirm-3');
  const designShown = foldState(designPending, showCard('ewf-1-design_confirm-3', 31, confirmBody()));
  const backToDraft = foldState(designShown, answered('ewf-1-design_confirm-3', 31, { decision: 'revise' }));
  assert.equal(backToDraft.phase, 'design_draft');
  assertAllowed(backToDraft, execOf('write', { file_path: '.engineering-workflow/gate/design-gate-03.md', content: 'x' }));
  assertDenied(backToDraft, execOf('write', { file_path: 'src/index.js', content: 'x' }), 'design_draft', 'request_design_confirm');
});

test('run_code 内嵌子调用（带 parent）与子代理受同一门禁约束（AC6）', () => {
  const nested = (name, args) => execOf(name, args, { callId: 'call-run:ptc:1', rootCallId: 'call-run', parent: { token: Symbol('parent'), host: undefined } });
  const alignment = alignmentState();
  assertDenied(alignment, nested('write', { file_path: 'src/index.js', content: 'x' }), '当前阶段 alignment', 'write');
  assertDenied(alignment, nested('subagent', { description: 'x', prompt: 'y' }), '当前阶段 alignment', 'subagent');
  const designed = designDraftState();
  assertDenied(designed, nested('write', { file_path: 'src/index.js', content: 'x' }), '当前阶段 design_draft', 'write');
  assertDenied(designed, nested('team_task_update', { task_id: 'task-1', action: 'claim' }), 'design_draft', 'team_task_update');
  const draft = requirementsDraftState();
  assertAllowed(draft, nested('write', { file_path: '.engineering-workflow/gate/requirements-gate.md', content: 'x' }));
  const coding = codingState();
  assertAllowed(coding, nested('write', { file_path: 'src/index.js', content: 'x' }));
  assertAllowed(coding, nested('subagent', { description: 'x', prompt: 'y' }));
  const acceptance = acceptanceState();
  assertAllowed(acceptance, nested('write', { file_path: 'src/index.js', content: 'x' }));
  assertAllowed(acceptance, nested('subagent', { description: 'x', prompt: 'y' }));
});

test('ask_user 只校验与 pendingCard 同 id 的参数，不合规则拒绝（FR3/FR4/FR5）', () => {
  const state = alignmentState();
  const validAlignment = {
    id: ALIGNMENT_CARD,
    title: '需求对齐',
    questions: [{ id: 'q1', prompt: '范围？', type: 'single', options: [{ value: 'a', label: '选项A' }, { value: 'b', label: '选项B' }], recommended: 'a' }],
  };
  assertAllowed(state, execOf('ask_user', validAlignment));
  assertAllowed(state, execOf('ask_user', { ...validAlignment, questions: [{ id: 'q1', prompt: 'p', options: [{ label: 'A' }, { label: 'B' }], recommended: 'o2' }] }));
  assertAllowed(state, execOf('ask_user', { id: 'unrelated', title: '', questions: [] }));

  assertDenied(state, execOf('ask_user', { ...validAlignment, title: '  ' }), '当前阶段 alignment', 'title', ALIGNMENT_CARD, '应完成的下一步');
  assertDenied(state, execOf('ask_user', { ...validAlignment, questions: [] }), 'questions', '至少需要 1 题');
  assertDenied(state, execOf('ask_user', { ...validAlignment, questions: [{ id: 'q1', prompt: 'p', options: [{ value: 'a', label: 'A' }], recommended: 'a' }] }), '至少需要 2 个可选项');
  assertDenied(state, execOf('ask_user', { ...validAlignment, questions: [{ id: 'q1', prompt: 'p', options: [{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }] }] }), 'recommended');
  assertDenied(state, execOf('ask_user', { ...validAlignment, questions: [{ id: 'q1', prompt: 'p', options: [{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }], recommended: 'z' }] }), 'recommended');

  const draft = requirementsShownState();
  const validConfirm = {
    id: REQUIREMENTS_CARD,
    title: '确认需求规格说明',
    questions: [{ id: 'decision', prompt: '是否确认通过？', type: 'single', options: [{ value: 'pass', label: '确认通过' }, { value: 'revise', label: '需要修改' }], recommended: 'pass' }],
  };
  assertAllowed(draft, execOf('ask_user', validConfirm));
  assertDenied(draft, execOf('ask_user', { ...validConfirm, questions: [{ ...validConfirm.questions[0], id: 'other' }] }), 'decision', '当前阶段 requirements_draft');
  assertDenied(draft, execOf('ask_user', { ...validConfirm, questions: [{ ...validConfirm.questions[0], options: [{ value: 'pass', label: '确认通过' }] }] }), 'revise');
  assertDenied(draft, execOf('ask_user', { ...validConfirm, questions: [{ ...validConfirm.questions[0], recommended: 'revise' }] }), 'recommended 必须是 pass');
  assertDenied(draft, execOf('ask_user', { ...validConfirm, questions: [{ ...validConfirm.questions[0], type: 'multi' }] }), '单选');

  const designed = designShownState();
  const validDesign = { ...validConfirm, id: DESIGN_CARD };
  assertAllowed(designed, execOf('ask_user', validDesign));
  assertDenied(designed, execOf('ask_user', { ...validDesign, questions: [{ ...validDesign.questions[0], recommended: 'revise' }] }), '当前阶段 design_draft', 'recommended 必须是 pass');

  // 没有 pendingCard 时 ask_user 不校验；取消流程不再有取消卡
  assertAllowed(requirementsDraftState(), execOf('ask_user', { id: REQUIREMENTS_CARD, title: '', questions: [] }));
  const draftState = requirementsDraftState();
  assert.ok(Object.is(applyAction(draftState, { action: 'request_cancel' }, 'call-cancel'), draftState));
  assert.ok(Object.is(applyAction(draftState, { action: 'cancel' }, 'call-cancel-2'), draftState));
  const cancelCard = { id: 'ewf-1-cancel-2', kind: 'cancel' };
  const cancelArgs = { id: 'ewf-1-cancel-2', title: '确认取消', questions: [{ id: 'decision', prompt: '取消？', type: 'single', options: [{ value: 'pass', label: '确认取消工作流' }, { value: 'revise', label: '继续当前工作流' }], recommended: 'revise' }] };
  assert.ok(validatePendingAskUser({ arguments: cancelArgs }, cancelCard).some(issue => issue.includes('未知的卡片类型')));
});

test('拒绝结果结构固定，reason 含阶段、动作与下一步（FR8）', () => {
  const denial = evaluateGuard(execOf('write', { file_path: 'src/index.js', content: 'x' }), () => requirementsDraftState());
  assert.deepEqual(denial.info, { name: 'EngineeringWorkflowGateError', code: 'EWF_GATE_DENIED' });
  assert.ok(denial.reason.includes('当前阶段 requirements_draft（需求规格草稿）'));
  assert.ok(denial.reason.includes('src/index.js'));
  assert.ok(denial.reason.includes('write'));
  assert.ok(denial.reason.includes('当前阶段允许：'));
  assert.ok(denial.reason.includes('应完成的下一步：'));
  assert.ok(denial.reason.includes('workflow_gate request_requirements_confirm'));
});

test('topic 为空或无效时受控写入阶段一律拒绝写入', () => {
  const state = { ...requirementsDraftState(), topic: '' };
  assertDenied(state, execOf('write', { file_path: '.engineering-workflow/gate/requirements-gate.md', content: 'x' }), 'topic 为空或无效');
  const bad = { ...requirementsDraftState(), topic: '../escape' };
  assertDenied(bad, execOf('write', { file_path: '.engineering-workflow/escape/requirements.md', content: 'x' }), 'topic 为空或无效');
  const designed = { ...designDraftState(), topic: '' };
  assertDenied(designed, execOf('write', { file_path: '.engineering-workflow/gate/design-gate-01.md', content: 'x' }), 'topic 为空或无效');
});

test('守卫对投影读取失败与缺失会话保持放行（fail-open）', () => {
  const write = execOf('write', { file_path: 'src/index.js', content: 'x' });
  assert.equal(evaluateGuard(write, () => { throw new Error('projection stopped'); }), undefined);
  assert.equal(evaluateGuard(write, () => undefined), undefined);
  const noAgent = { ...write, agent: undefined };
  const readBySession = session => session === undefined ? undefined : requirementsDraftState();
  assert.equal(evaluateGuard(noAgent, readBySession), undefined);
  assert.equal(evaluateGuard(undefined, () => requirementsDraftState()), undefined);
  const unknownPhase = { ...requirementsDraftState(), phase: 'unknown' };
  assert.equal(evaluateGuard(write, () => unknownPhase), undefined);
});

test('extractPatchPaths 解析所有写入路径行', () => {
  const input = ['*** Begin Patch', '*** Add File: a/b.md', '+content', '*** Update File: c.md', '@@', ' context', '*** Move to: d.md', '*** Delete File: e.md', '*** End Patch'].join('\n');
  assert.deepEqual(extractPatchPaths(input), ['a/b.md', 'c.md', 'd.md', 'e.md']);
  assert.deepEqual(extractPatchPaths('  *** Add File:   spaced.md  '), ['spaced.md']);
  assert.deepEqual(extractPatchPaths('+*** Add File: nope.md'), []);
  assert.deepEqual(extractPatchPaths('*** Add File:\n*** End Patch'), []);
  assert.deepEqual(extractPatchPaths(undefined), []);
});

test('validatePendingAskUser 直接调用校验卡片参数', () => {
  const card = { id: ALIGNMENT_CARD, kind: 'alignment' };
  const valid = { id: ALIGNMENT_CARD, title: '对齐', questions: [{ id: 'q1', prompt: 'p', options: [{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }], recommended: 'a' }] };
  assert.deepEqual(validatePendingAskUser({ arguments: valid }, card), []);
  assert.ok(validatePendingAskUser({ arguments: {} }, card).length > 0);
  assert.ok(validatePendingAskUser(undefined, card).length > 0);
  assert.deepEqual(validatePendingAskUser({ arguments: valid }, null), ['当前没有待确认的提问卡']);
});

test('ask_user_question 在 pendingCard 存在时校验原生参数，不合规则拒绝', () => {
  const state = alignmentState();
  const validAlignment = {
    questions: [{ id: 'q1', header: '需求对齐', question: '范围？', options: [{ label: '方案A' }, { label: '方案B' }] }],
  };
  assertAllowed(state, execOf('ask_user_question', validAlignment));
  assertAllowed(state, execOf('ask_user_question', { questions: [{ id: 'q1', question: '无选项也允许' }] }));
  assertDenied(state, execOf('ask_user_question', { questions: [] }), 'ask_user_question', '当前阶段 alignment', 'questions 至少需要 1 题', '应完成的下一步', '不要尝试关闭工作流开关');
  assertDenied(state, execOf('ask_user_question', { questions: [{ id: 'q1', question: 'a' }, { id: 'q1', question: 'b' }] }), 'id 不能重复');
  assertDenied(state, execOf('ask_user_question', { questions: [{ id: 'q1', question: ' ' }] }), 'question 必填');

  const draft = requirementsShownState();
  const validConfirm = {
    questions: [{
      id: 'decision', header: '确认需求规格说明', question: '是否确认通过？',
      options: [{ label: '确认通过 (pass)' }, { label: '需要修改 (revise)' }],
    }],
  };
  assertAllowed(draft, execOf('ask_user_question', validConfirm));
  assertDenied(draft, execOf('ask_user_question', { questions: [{ ...validConfirm.questions[0], id: 'other' }] }), "id 为 'decision'", 'askUser');
  assertDenied(draft, execOf('ask_user_question', { questions: [{ ...validConfirm.questions[0], options: [{ label: '确认通过 (pass)' }] }] }), '缺少带 revise 标记的选项');
  assertDenied(draft, execOf('ask_user_question', { questions: [{ ...validConfirm.questions[0], options: [{ label: '确认通过' }, { label: '需要修改' }] }] }), 'pass');
  assertDenied(draft, execOf('ask_user_question', { questions: [{ ...validConfirm.questions[0], multi_select: true }] }), '不能多选');

  // 设计确认卡在 design_draft 阶段校验
  const designed = designShownState();
  assertAllowed(designed, execOf('ask_user_question', validConfirm));
  assertDenied(designed, execOf('ask_user_question', { questions: [{ ...validConfirm.questions[0], options: [{ label: '需要修改 (revise)' }, { label: '确认通过 (pass)' }] }] }), '当前阶段 design_draft', 'pass 标记的推荐项放在前面');

  // 没有 pendingCard 时原生提问不校验（如 requirements_draft 无确认卡、coding 阶段）
  assertAllowed(requirementsDraftState(), execOf('ask_user_question', { questions: [] }));
  assertAllowed(codingState(), execOf('ask_user_question', { questions: [] }));
});

test('拒绝文案追加不关闭开关与不绕过的指引，并按 askTool 生成下一步', () => {
  const state = requirementsDraftState();
  const write = execOf('write', { file_path: 'src/index.js', content: 'x' });
  const deep = evaluateGuard(write, () => state);
  assert.ok(deep.reason.endsWith('请按应完成的下一步处理，不要尝试关闭工作流开关或绕过门禁。'));
  assert.ok(deep.reason.includes('ask_user'));
  const native = evaluateGuard(write, () => state, { askToolFor: () => ASK_TOOL_NATIVE });
  assert.ok(native.reason.includes('ask_user_question'));
  assert.ok(native.reason.endsWith('请按应完成的下一步处理，不要尝试关闭工作流开关或绕过门禁。'));
  const fallback = evaluateGuard(write, () => state, { askToolFor: () => { throw new Error('tools unavailable'); } });
  assert.ok(fallback.reason.includes('ask_user'));
  const denied = evaluateGuard(execOf('ask_user_question', { questions: [] }), () => alignmentState());
  assert.ok(denied.reason.endsWith('请按应完成的下一步处理，不要尝试关闭工作流开关或绕过门禁。'));
  // 设计阶段拒绝文案指向设计确认卡与原生模板
  const designNative = evaluateGuard(execOf('write', { file_path: 'src/index.js', content: 'x' }), () => designDraftState(), { askToolFor: () => ASK_TOOL_NATIVE });
  assert.ok(designNative.reason.includes('ask_user_question'));
  assert.ok(designNative.reason.includes('request_design_confirm'));
  // coding 阶段放行，不再出现门禁拒绝
  assert.equal(evaluateGuard(write, () => codingState()), undefined);
});

test('validatePendingNativeAskUser 直接调用校验原生卡片参数', () => {
  const card = { id: REQUIREMENTS_CARD, kind: 'requirements_confirm' };
  const valid = { questions: [{ id: 'decision', question: '确认？', options: [{ label: '确认通过 (pass)' }, { label: '需要修改 (revise)' }] }] };
  assert.deepEqual(validatePendingNativeAskUser({ arguments: valid }, card), []);
  assert.ok(validatePendingNativeAskUser({ arguments: { questions: [] } }, card).length > 0);
  assert.ok(validatePendingNativeAskUser(undefined, card).length > 0);
  assert.deepEqual(validatePendingNativeAskUser({ arguments: valid }, null), ['当前没有待确认的提问卡']);
});

test('超时开启时守卫校验 ask_user_question 的 timeout 必须等于配置秒数', () => {
  const state = alignmentState();
  const validAlignment = {
    questions: [{ id: 'q1', header: '需求对齐', question: '范围？', options: [{ label: '方案A (Recommended)' }, { label: '方案B' }] }],
  };
  const config = { timeoutEnabled: true, timeoutSeconds: 30, timeoutBehavior: 'recommend' };
  const options = { askToolFor: () => ASK_TOOL_NATIVE, readTimeoutConfig: () => config };
  assert.equal(evaluateGuard(execOf('ask_user_question', { ...validAlignment, timeout: 30 }), () => state, options), undefined);

  const missing = evaluateGuard(execOf('ask_user_question', validAlignment), () => state, options);
  assert.ok(missing);
  assert.deepEqual(missing.info, { name: 'EngineeringWorkflowGateError', code: 'EWF_GATE_DENIED' });
  for (const needle of ['当前阶段 alignment', 'timeout: 30', '未提供（缺失）', 'workflow_gate 返回的 askUser 模板', '补全', '超时机制已开启', '应完成的下一步', '不要尝试关闭工作流开关或绕过门禁']) {
    assert.ok(missing.reason.includes(needle), `reason should include ${JSON.stringify(needle)}: ${missing.reason}`);
  }
  for (const badTimeout of [29, 31, 0, -1, 30.5, '30', null, true]) {
    const denial = evaluateGuard(execOf('ask_user_question', { ...validAlignment, timeout: badTimeout }), () => state, options);
    assert.ok(denial, `timeout ${String(badTimeout)} should be denied`);
    assert.ok(denial.reason.includes('timeout: 30'));
    assert.ok(denial.reason.includes('当前实际值'));
    assert.ok(denial.reason.endsWith('请按应完成的下一步处理，不要尝试关闭工作流开关或绕过门禁。'));
  }

  const draft = requirementsShownState();
  const confirmQuestions = [{
    id: 'decision', header: '确认需求规格说明', question: '是否确认通过？',
    options: [{ label: '确认通过 (pass)' }, { label: '需要修改 (revise)' }],
  }];
  assert.equal(evaluateGuard(execOf('ask_user_question', { questions: confirmQuestions, timeout: 30 }), () => draft, options), undefined);
  const confirmMissing = evaluateGuard(execOf('ask_user_question', { questions: confirmQuestions }), () => draft, options);
  assert.ok(confirmMissing?.reason.includes('timeout: 30'));
  assert.ok(confirmMissing?.reason.includes('未提供（缺失）'));
});

test('超时关闭或配置读取失败时不校验 timeout，Deep PTC ask_user 卡片路径不要求 timeout', () => {
  const state = alignmentState();
  const validAlignment = {
    questions: [{ id: 'q1', header: '需求对齐', question: '范围？', options: [{ label: '方案A' }, { label: '方案B' }] }],
  };
  // 未提供 readTimeoutConfig（缺省关闭）与显式关闭均不检查 timeout
  assert.equal(evaluateGuard(execOf('ask_user_question', validAlignment), () => state, { askToolFor: () => ASK_TOOL_NATIVE }), undefined);
  const disabled = { timeoutEnabled: false, timeoutSeconds: 30, timeoutBehavior: 'recommend' };
  assert.equal(evaluateGuard(execOf('ask_user_question', validAlignment), () => state, { readTimeoutConfig: () => disabled }), undefined);
  assert.equal(evaluateGuard(execOf('ask_user_question', { ...validAlignment, timeout: 99 }), () => state, { readTimeoutConfig: () => disabled }), undefined);
  // 配置读取异常按关闭处理，fail-open
  assert.equal(evaluateGuard(execOf('ask_user_question', validAlignment), () => state, {
    readTimeoutConfig: () => { throw new Error('config unavailable'); },
  }), undefined);
  // 超时开启但 Deep PTC ask_user 卡片路径不要求 timeout
  const enabled = { timeoutEnabled: true, timeoutSeconds: 30, timeoutBehavior: 'recommend' };
  const card = {
    id: ALIGNMENT_CARD, title: '需求对齐',
    questions: [{ id: 'q1', prompt: '范围？', type: 'single', options: [{ value: 'a', label: '方案A' }, { value: 'b', label: '方案B' }], recommended: 'a' }],
  };
  assert.equal(evaluateGuard(execOf('ask_user', card), () => state, { askToolFor: () => ASK_TOOL_NATIVE, readTimeoutConfig: () => enabled }), undefined);
});

test('超时开启时结构校验与 timeout 校验合并拒绝并给出完整文案', () => {
  const state = alignmentState();
  const config = { timeoutEnabled: true, timeoutSeconds: 30, timeoutBehavior: 'recommend' };
  const options = { askToolFor: () => ASK_TOOL_NATIVE, readTimeoutConfig: () => config };
  const both = evaluateGuard(execOf('ask_user_question', { questions: [] }), () => state, options);
  assert.ok(both);
  assert.ok(both.reason.includes('questions 至少需要 1 题'));
  assert.ok(both.reason.includes('timeout: 30'));
  assert.ok(both.reason.includes('未提供（缺失）'));
  assert.ok(both.reason.endsWith('请按应完成的下一步处理，不要尝试关闭工作流开关或绕过门禁。'));

  const validConfirm = {
    questions: [{
      id: 'decision', header: '确认', question: '确认？',
      options: [{ label: '确认通过 (pass)' }, { label: '需要修改 (revise)' }],
    }],
  };
  const draft = requirementsShownState();
  const wrongTimeout = evaluateGuard(execOf('ask_user_question', { ...validConfirm, timeout: 10 }), () => draft, options);
  assert.ok(wrongTimeout);
  assert.ok(wrongTimeout.reason.includes('timeout: 30'));
  assert.ok(wrongTimeout.reason.includes('当前实际值 10'));
  assert.ok(!wrongTimeout.reason.includes('questions 必须包含'));
});

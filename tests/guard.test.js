import test from 'node:test';
import assert from 'node:assert/strict';

import { ASK_TOOL_NATIVE, applyAction, blankState, foldState } from '../lib/state.js';
import { evaluateGuard, extractPatchPaths, validatePendingAskUser, validatePendingNativeAskUser } from '../lib/guard.js';

const CWD = '/workspace/project';
const TOPIC = 'gate';
const WORKFLOW_DIR = `${CWD}/.engineering-workflow/${TOPIC}`;

const ACTIVATE = {
  type: 'command/run',
  data: { commandId: 'cmd-on', name: 'workflow-gate', args: ' on', source: { kind: 'user' } },
};
const toolCall = (name, callId, args) => ({ type: 'tool/call', data: { callId, name, arguments: JSON.stringify(args) } });
const gateCall = (action, callId, extra = {}) => toolCall('workflow_gate', callId, { action, ...extra });
const ledger = data => ({ type: 'plugin:dsh-deep-ptc-mode/cards', data: { v: 2, ...data } });
const showCard = (id, rev, body) => ledger({ op: 'show', id, rev, turn: 1, body });
const answered = (id, rev, answers) => ledger({ op: 'phase', id, rev, phase: 'answered', result: { answers } });
const fold = (events, start = blankState()) => events.reduce((state, event) => foldState(state, event), start);

const ALIGNMENT_CARD = 'ewf-1-alignment-1';
const REQUIREMENTS_CARD = 'ewf-1-requirements_confirm-2';
const DESIGN_CARD = 'ewf-1-design_confirm-3';
const CANCEL_CARD = 'ewf-1-cancel-2';

const alignmentBody = () => ({
  kind: 'question', title: '需求对齐',
  questions: [{ id: 'q1', prompt: '范围？', type: 'single', options: [{ value: 'a', label: '方案A' }, { value: 'b', label: '方案B' }], recommended: 'a' }],
});
const confirmBody = () => ({
  kind: 'question', title: '确认',
  questions: [{ id: 'decision', prompt: '是否确认通过？', type: 'single', options: [{ value: 'pass', label: '确认通过' }, { value: 'revise', label: '需要修改' }], recommended: 'pass' }],
});
const cancelBody = () => ({
  kind: 'question', title: '确认取消',
  questions: [{ id: 'decision', prompt: '是否确认取消？', type: 'single', options: [{ value: 'pass', label: '确认取消工作流' }, { value: 'revise', label: '继续当前工作流' }], recommended: 'revise' }],
});

function activatedState() { return foldState(blankState(), ACTIVATE); }
function alignmentState() {
  return fold([ACTIVATE, gateCall('begin', 'call-begin', { topic: TOPIC }), showCard(ALIGNMENT_CARD, 10, alignmentBody())]);
}
function requirementsDraftState() { return fold([answered(ALIGNMENT_CARD, 10, { q1: 'a' })], alignmentState()); }
function requirementsShownState() {
  return fold([gateCall('request_requirements_confirm', 'call-req'), showCard(REQUIREMENTS_CARD, 20, confirmBody())], requirementsDraftState());
}
function requirementsConfirmedState() { return fold([answered(REQUIREMENTS_CARD, 20, { decision: 'pass' })], requirementsShownState()); }
function designShownState() {
  return fold([gateCall('request_design_confirm', 'call-design'), showCard(DESIGN_CARD, 30, confirmBody())], requirementsConfirmedState());
}
function designConfirmedState() { return fold([answered(DESIGN_CARD, 30, { decision: 'pass' })], designShownState()); }
function completedState() { return foldState(designConfirmedState(), gateCall('finish', 'call-finish')); }
function cancelledState() {
  const pending = applyAction(requirementsDraftState(), { action: 'request_cancel' }, 'call-cancel');
  return fold([showCard(CANCEL_CARD, 40, cancelBody()), answered(CANCEL_CARD, 40, { decision: 'pass' })], pending);
}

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
const guardFor = state => exec => evaluateGuard(exec, () => state);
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

test('未打开开关的普通会话不受拦截（AC7）', () => {
  const state = blankState();
  assertAllowed(state, execOf('write', { file_path: 'src/index.js', content: '' }));
  assertAllowed(state, execOf('edit', { file_path: 'src/index.js', old_string: 'a', new_string: 'b' }));
  assertAllowed(state, execOf('apply_patch', { input: '*** Begin Patch\n*** Add File: src/a.js\n+x\n*** End Patch' }));
  assertAllowed(state, execOf('subagent', { description: 'x', prompt: 'y' }));
  assertAllowed(state, execOf('subagent_fork', { description: 'x', prompt: 'y' }));
  assertAllowed(state, execOf('team_task_create', { subject: 'x', description: 'y' }));
  assertAllowed(state, execOf('team_task_update', { task_id: 'task-1', action: 'claim' }));
  assertAllowed(state, execOf('ask_user', { id: 'any', title: 't', questions: [] }));

  // 门禁关闭后的阶段（completed / cancelled）同样放行
  assertAllowed(completedState(), execOf('write', { file_path: 'src/index.js', content: '' }));
  assertAllowed(completedState(), execOf('subagent', { description: 'x', prompt: 'y' }));
  assertAllowed(cancelledState(), execOf('write', { file_path: 'src/index.js', content: '' }));
  assertAllowed(cancelledState(), execOf('team_task_create', { subject: 'x', description: 'y' }));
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

  // 有 pending 对齐卡时，拒绝文案的下一步提示发送该卡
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

test('requirements_confirmed 阶段允许写设计文档但拒绝写源码与派发（AC3）', () => {
  const state = requirementsConfirmedState();
  assertAllowed(state, execOf('write', { file_path: '.engineering-workflow/gate/design-gate-01.md', content: 'x' }));
  assertAllowed(state, execOf('write', { file_path: '.engineering-workflow/gate/requirements-gate.md', content: 'x' }));
  assertAllowed(state, execOf('apply_patch', { input: '*** Begin Patch\n*** Add File: .engineering-workflow/gate/design-gate-01.md\n+x\n*** End Patch' }));

  assertDenied(state, execOf('write', { file_path: 'src/index.js', content: 'x' }),
    '当前阶段 requirements_confirmed（需求规格已确认）', 'write', '目标不在工作流文档目录', 'request_design_confirm', '应完成的下一步');
  assertDenied(state, execOf('edit', { file_path: 'src/index.js', old_string: 'a', new_string: 'b' }), 'requirements_confirmed', 'edit', 'request_design_confirm');
  assertDenied(state, execOf('write', { file_path: '/tmp/outside.md', content: 'x' }), 'requirements_confirmed', 'write');
  assertDenied(state, execOf('apply_patch', { input: '*** Begin Patch\n*** Add File: .engineering-workflow/gate/design-gate-01.md\n+x\n*** Add File: src/index.js\n+y\n*** End Patch' }), 'apply_patch', '越界');

  assertDenied(state, execOf('subagent', { description: 'x', prompt: 'y' }), 'requirements_confirmed', 'subagent', 'request_design_confirm');
  assertDenied(state, execOf('subagent_fork', { description: 'x', prompt: 'y' }), 'requirements_confirmed', 'subagent_fork');
  assertDenied(state, execOf('team_task_create', { subject: 'x', description: 'y' }), 'requirements_confirmed', 'team_task_create');
  assertDenied(state, execOf('team_task_update', { task_id: 'task-1', action: 'claim' }), 'requirements_confirmed', 'team_task_update');

  // 设计确认卡待回答时，写源码仍被拒绝且下一步提示发送设计确认卡
  const shown = designShownState();
  assertDenied(shown, execOf('write', { file_path: 'src/index.js', content: 'x' }), 'requirements_confirmed', DESIGN_CARD, 'ask_user');
});

test('design_confirmed 之后全部工具放行（AC4）', () => {
  const state = designConfirmedState();
  assertAllowed(state, execOf('write', { file_path: 'src/index.js', content: 'x' }));
  assertAllowed(state, execOf('edit', { file_path: '/tmp/outside.md', old_string: 'a', new_string: 'b' }));
  assertAllowed(state, execOf('apply_patch', { input: '*** Begin Patch\n*** Add File: src/index.js\n+x\n*** End Patch' }));
  assertAllowed(state, execOf('subagent', { description: 'x', prompt: 'y' }));
  assertAllowed(state, execOf('subagent_fork', { description: 'x', prompt: 'y' }));
  assertAllowed(state, execOf('team_task_create', { subject: 'x', description: 'y' }));
  assertAllowed(state, execOf('team_task_update', { task_id: 'task-1', action: 'claim' }));
});

test('revise 退回后写设计文档与源码重新被拒绝（AC8 守卫侧）', () => {
  const pending = applyAction(requirementsDraftState(), { action: 'request_requirements_confirm' }, 'call-req-2');
  const shown = foldState(pending, showCard('ewf-1-requirements_confirm-3', 21, confirmBody()));
  const stillDraft = foldState(shown, answered('ewf-1-requirements_confirm-3', 21, { decision: 'revise' }));
  assert.equal(stillDraft.phase, 'requirements_draft');
  assertDenied(stillDraft, execOf('write', { file_path: '.engineering-workflow/gate/design-gate-02.md', content: 'x' }), 'requirements_draft', 'design-');
  assertDenied(stillDraft, execOf('write', { file_path: 'src/index.js', content: 'x' }), 'requirements_draft', 'write');

  // 设计确认 revise 后回到 requirements_confirmed，写源码仍被拒绝
  const designPending = applyAction(requirementsConfirmedState(), { action: 'request_design_confirm' }, 'call-design-2');
  assert.equal(designPending.pendingCard.id, 'ewf-1-design_confirm-3');
  const designShown = foldState(designPending, showCard('ewf-1-design_confirm-3', 31, confirmBody()));
  const backToConfirmed = foldState(designShown, answered('ewf-1-design_confirm-3', 31, { decision: 'revise' }));
  assert.equal(backToConfirmed.phase, 'requirements_confirmed');
  assertAllowed(backToConfirmed, execOf('write', { file_path: '.engineering-workflow/gate/design-gate-03.md', content: 'x' }));
  assertDenied(backToConfirmed, execOf('write', { file_path: 'src/index.js', content: 'x' }), 'requirements_confirmed', 'request_design_confirm');
});

test('run_code 内嵌子调用（带 parent）与子代理受同一门禁约束（AC6）', () => {
  const nested = (name, args) => execOf(name, args, { callId: `call-run:ptc:1`, rootCallId: 'call-run', parent: { token: Symbol('parent'), host: undefined } });
  const alignment = alignmentState();
  assertDenied(alignment, nested('write', { file_path: 'src/index.js', content: 'x' }), '当前阶段 alignment', 'write');
  assertDenied(alignment, nested('subagent', { description: 'x', prompt: 'y' }), '当前阶段 alignment', 'subagent');
  const confirmed = requirementsConfirmedState();
  assertDenied(confirmed, nested('write', { file_path: 'src/index.js', content: 'x' }), '当前阶段 requirements_confirmed', 'write');
  assertDenied(confirmed, nested('team_task_update', { task_id: 'task-1', action: 'claim' }), 'requirements_confirmed', 'team_task_update');
  const done = designConfirmedState();
  assertAllowed(done, nested('write', { file_path: 'src/index.js', content: 'x' }));
  assertAllowed(done, nested('subagent', { description: 'x', prompt: 'y' }));
  const draft = requirementsDraftState();
  assertAllowed(draft, nested('write', { file_path: '.engineering-workflow/gate/requirements-gate.md', content: 'x' }));
});

test('ask_user 只校验与 pendingCard 同 id 的参数，不合规则拒绝（FR3/FR4/FR5）', () => {
  // alignment 卡（pending，尚未 show 也校验参数）
  const state = alignmentState();
  const validAlignment = {
    id: ALIGNMENT_CARD,
    title: '需求对齐',
    questions: [{ id: 'q1', prompt: '范围？', type: 'single', options: [{ value: 'a', label: '选项A' }, { value: 'b', label: '选项B' }], recommended: 'a' }],
  };
  assertAllowed(state, execOf('ask_user', validAlignment));
  // 选项无 value 时按 o1/o2 计值
  assertAllowed(state, execOf('ask_user', { ...validAlignment, questions: [{ id: 'q1', prompt: 'p', options: [{ label: 'A' }, { label: 'B' }], recommended: 'o2' }] }));
  // 其他 id 不校验
  assertAllowed(state, execOf('ask_user', { id: 'unrelated', title: '', questions: [] }));

  assertDenied(state, execOf('ask_user', { ...validAlignment, title: '  ' }), '当前阶段 alignment', 'title', ALIGNMENT_CARD, '应完成的下一步');
  assertDenied(state, execOf('ask_user', { ...validAlignment, questions: [] }), 'questions', '至少需要 1 题');
  assertDenied(state, execOf('ask_user', { ...validAlignment, questions: [{ id: 'q1', prompt: 'p', options: [{ value: 'a', label: 'A' }], recommended: 'a' }] }), '至少需要 2 个可选项');
  assertDenied(state, execOf('ask_user', { ...validAlignment, questions: [{ id: 'q1', prompt: 'p', options: [{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }] }] }), 'recommended');
  assertDenied(state, execOf('ask_user', { ...validAlignment, questions: [{ id: 'q1', prompt: 'p', options: [{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }], recommended: 'z' }] }), 'recommended');

  // 需求确认卡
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

  // 设计确认卡
  const confirmed = designShownState();
  const validDesign = { ...validConfirm, id: DESIGN_CARD };
  assertAllowed(confirmed, execOf('ask_user', validDesign));
  assertDenied(confirmed, execOf('ask_user', { ...validDesign, questions: [{ ...validDesign.questions[0], recommended: 'revise' }] }), '当前阶段 requirements_confirmed', 'recommended 必须是 pass');

  // 没有 pendingCard（draft 完成对齐后）时 ask_user 不校验
  assertAllowed(requirementsDraftState(), execOf('ask_user', { id: REQUIREMENTS_CARD, title: '', questions: [] }));

  // 取消卡：在任何激活阶段都校验推荐项为 revise（含 design_confirmed 阶段申请的取消卡）
  const cancelPending = applyAction(requirementsDraftState(), { action: 'request_cancel' }, 'call-cancel');
  assert.equal(cancelPending.pendingCard.id, CANCEL_CARD);
  const validCancel = {
    id: CANCEL_CARD,
    title: '确认取消当前工程化工作流',
    questions: [{ id: 'decision', prompt: '是否确认取消？', type: 'single', options: [{ value: 'pass', label: '确认取消工作流' }, { value: 'revise', label: '继续当前工作流' }], recommended: 'revise' }],
  };
  assertAllowed(cancelPending, execOf('ask_user', validCancel));
  assertDenied(cancelPending, execOf('ask_user', { ...validCancel, questions: [{ ...validCancel.questions[0], recommended: 'pass' }] }), 'recommended 必须是 revise');
  const designPendingCancel = applyAction(designConfirmedState(), { action: 'request_cancel' }, 'call-cancel-2');
  assert.equal(designPendingCancel.phase, 'design_confirmed');
  assertDenied(designPendingCancel, execOf('ask_user', { ...validCancel, id: designPendingCancel.pendingCard.id, questions: [{ ...validCancel.questions[0], recommended: 'pass' }] }), 'recommended 必须是 revise');
  assertAllowed(designPendingCancel, execOf('write', { file_path: 'src/index.js', content: 'x' }));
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

test('topic 为空或无效时 requirements_draft 阶段一律拒绝写入', () => {
  const state = { ...requirementsDraftState(), topic: '' };
  assertDenied(state, execOf('write', { file_path: '.engineering-workflow/gate/requirements-gate.md', content: 'x' }), 'topic 为空或无效');
  const bad = { ...requirementsDraftState(), topic: '../escape' };
  assertDenied(bad, execOf('write', { file_path: '.engineering-workflow/escape/requirements.md', content: 'x' }), 'topic 为空或无效');
});

test('守卫对投影读取失败与缺失会话保持放行（fail-open）', () => {
  const write = execOf('write', { file_path: 'src/index.js', content: 'x' });
  assert.equal(evaluateGuard(write, () => { throw new Error('projection stopped'); }), undefined);
  assert.equal(evaluateGuard(write, () => undefined), undefined);
  const noAgent = { ...write, agent: undefined };
  const readBySession = session => session === undefined ? undefined : requirementsDraftState();
  assert.equal(evaluateGuard(noAgent, readBySession), undefined);
  assert.equal(evaluateGuard(undefined, () => requirementsDraftState()), undefined);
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

  assertAllowed(requirementsDraftState(), execOf('ask_user_question', { questions: [] }));
  const designPendingCancel = applyAction(designConfirmedState(), { action: 'request_cancel' }, 'call-cancel');
  const cancelArgs = { questions: [{ id: 'decision', question: '取消？', options: [{ label: '继续当前工作流 (revise)' }, { label: '确认取消工作流 (pass)' }] }] };
  assertAllowed(designPendingCancel, execOf('ask_user_question', cancelArgs));
  assertDenied(designPendingCancel, execOf('ask_user_question', { questions: [{ ...cancelArgs.questions[0], options: [{ label: '确认' }] }] }), '当前阶段 design_confirmed', 'pass');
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
  assertAllowed(completedState(), write);
  const denied = evaluateGuard(execOf('ask_user_question', { questions: [] }), () => alignmentState());
  assert.ok(denied.reason.endsWith('请按应完成的下一步处理，不要尝试关闭工作流开关或绕过门禁。'));
});

test('validatePendingNativeAskUser 直接调用校验原生卡片参数', () => {
  const card = { id: REQUIREMENTS_CARD, kind: 'requirements_confirm' };
  const valid = { questions: [{ id: 'decision', question: '确认？', options: [{ label: '确认通过 (pass)' }, { label: '需要修改 (revise)' }] }] };
  assert.deepEqual(validatePendingNativeAskUser({ arguments: valid }, card), []);
  assert.ok(validatePendingNativeAskUser({ arguments: { questions: [] } }, card).length > 0);
  assert.ok(validatePendingNativeAskUser(undefined, card).length > 0);
  assert.deepEqual(validatePendingNativeAskUser({ arguments: valid }, null), ['当前没有待确认的提问卡']);
});

test('design_confirmed 待确认取消卡的拒绝文案提示待确认问题而不是继续实施', () => {
  const pending = applyAction(designConfirmedState(), { action: 'request_cancel' }, 'call-cancel-pending');
  const denial = assertDenied(pending, execOf('ask_user_question', { questions: [] }), '当前阶段 design_confirmed', '（cancel）', pending.pendingCard.id, '不要尝试关闭工作流开关');
  assert.ok(!denial.reason.includes('完成后调用 workflow_gate finish'));
});

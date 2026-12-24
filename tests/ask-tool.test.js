import test from 'node:test';
import assert from 'node:assert/strict';

import { ASK_TOOL_DEEP_PTC, ASK_TOOL_NATIVE } from '../lib/state.js';
import { makeAskToolFor, resolveAskTool } from '../lib/ask-tool.js';

const toolsWith = names => ({ get(name, agent) { return agent !== undefined && names.has(name) ? { name } : undefined; } });

test('resolveAskTool：两种提问工具都存在时优先 Deep PTC ask_user', () => {
  const agent = { session: {} };
  assert.equal(resolveAskTool(toolsWith(new Set(['ask_user', 'ask_user_question'])), agent), ASK_TOOL_DEEP_PTC);
  assert.equal(resolveAskTool(toolsWith(new Set(['ask_user'])), agent), ASK_TOOL_DEEP_PTC);
});

test('resolveAskTool：缺少 ask_user 时降级原生 ask_user_question', () => {
  const agent = { session: {} };
  assert.equal(resolveAskTool(toolsWith(new Set(['ask_user_question'])), agent), ASK_TOOL_NATIVE);
  assert.equal(resolveAskTool(toolsWith(new Set(['ask_user_question', 'write'])), agent), ASK_TOOL_NATIVE);
});

test('resolveAskTool：工具缺失、异常或未知时回退 Deep PTC', () => {
  const agent = { session: {} };
  assert.equal(resolveAskTool(toolsWith(new Set()), agent), ASK_TOOL_DEEP_PTC);
  assert.equal(resolveAskTool(toolsWith(undefined), agent), ASK_TOOL_DEEP_PTC);
  assert.equal(resolveAskTool(undefined, agent), ASK_TOOL_DEEP_PTC);
  assert.equal(resolveAskTool(null, agent), ASK_TOOL_DEEP_PTC);
  assert.equal(resolveAskTool(toolsWith(new Set(['ask_user_question'])), undefined), ASK_TOOL_DEEP_PTC);
  const throwing = { get() { throw new Error('registry unavailable'); } };
  assert.equal(resolveAskTool(throwing, agent), ASK_TOOL_DEEP_PTC);
});

test('resolveAskTool：被 restrict 隐藏的 ask_user 不再被选中', () => {
  const agent = { session: {} };
  const restricted = { get(name) { return name === 'ask_user_question' ? { name } : undefined; } };
  assert.equal(resolveAskTool(restricted, agent), ASK_TOOL_NATIVE);
});

test('makeAskToolFor 绑定 tools 并返回检测结果', () => {
  const agent = { session: {} };
  const askToolFor = makeAskToolFor(toolsWith(new Set(['ask_user_question'])));
  assert.equal(askToolFor(agent), ASK_TOOL_NATIVE);
  assert.equal(askToolFor(undefined), ASK_TOOL_DEEP_PTC);
});

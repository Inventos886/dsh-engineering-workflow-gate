import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const CLIENT_FILE = fileURLToPath(new URL('../client.js', import.meta.url));

function loadClientBundle() {
  const code = fs.readFileSync(CLIENT_FILE, 'utf8');
  let captured;
  const window = { __ModuleLoader__: { load(config) { captured = config; } } };
  vm.runInNewContext(code, { window });
  assert.ok(captured, 'client bundle must call window.__ModuleLoader__.load');
  return captured;
}

function createFakeReact() {
  const states = [];
  let cursor = 0;
  const react = {
    Fragment: 'fragment',
    createElement(type, props, ...children) { return { type, props: props ?? {}, children }; },
    useState(initial) {
      const slot = cursor;
      cursor += 1;
      if (states.length <= slot) states.push(initial);
      return [states[slot], next => { states[slot] = typeof next === 'function' ? next(states[slot]) : next; }];
    },
  };
  return { react, states, reset() { cursor = 0; } };
}

function flatten(node) {
  if (node === null || node === undefined || node === false) return [];
  if (Array.isArray(node)) return node.flatMap(flatten);
  if (typeof node !== 'object') return [node];
  return [node, ...(node.children ?? []).flatMap(flatten)];
}

function makeTranslator(catalog) {
  return (key, vars) => {
    const text = catalog[key] ?? String(key);
    if (vars === undefined) return text;
    return text.replace(/\{(\w+)\}/g, (_, name) => String(vars[name] ?? ''));
  };
}

function createFakeContext() {
  const calls = { execute: [], locale: null, slots: [] };
  const execute = async (...args) => { calls.execute.push(args); return { ok: true, value: { commandId: 'cmd', result: { kind: 'success' } } }; };
  const slots = {
    inject(owner, factory) { return factory(); },
    register(definition, component) { calls.slots.push({ definition, component }); return () => {}; },
  };
  const ctx = {
    effect(fn) { const dispose = fn(); return typeof dispose === 'function' ? dispose : () => {}; },
    locale: {
      register(ns, catalog) { calls.locale = { ns, catalog }; return () => {}; },
      bind() { return (key, vars) => vars === undefined ? String(key) : `${key}:${JSON.stringify(vars)}`; },
    },
    slots,
    inject(deps, callback) {
      assert.equal(Array.isArray(deps), true);
      assert.equal(deps.join(','), 'remote,remote.commands');
      return callback({ remote: { commands: { execute } }, slots });
    },
  };
  return { ctx, calls };
}

test('client bundle 声明插件、在输入卡片上方注册开关并接入 /workflow-gate 命令', async () => {
  const config = loadClientBundle();
  assert.equal(config.id, 'dsh-engineering-workflow-gate');
  const { react, reset } = createFakeReact();
  const plugin = config.factory(name => {
    assert.equal(name, 'react');
    return react;
  });
  assert.equal(plugin.inject.join(','), 'slots,locale');
  const { ctx, calls } = createFakeContext();
  plugin.apply(ctx);
  assert.equal(calls.locale.ns, 'engineering-workflow-gate');
  assert.deepEqual(Object.keys(calls.locale.catalog.zh).sort(), Object.keys(calls.locale.catalog.en).sort());
  assert.equal(calls.locale.catalog.zh.label, '工程化');
  assert.equal(calls.locale.catalog.en.label, 'Engineering');
  assert.equal(calls.slots.length, 2);
  assert.deepEqual(calls.slots.map(slot => slot.definition.name).sort(), [
    'conversation.chat.commandview',
    'conversation.input.dock',
  ]);
  const commandRowSlot = calls.slots.find(slot => slot.definition.name === 'conversation.chat.commandview');
  assert.ok(commandRowSlot);
  assert.equal(commandRowSlot.definition.key, 'workflow-gate');
  assert.equal(commandRowSlot.definition.locale, 'engineering-workflow-gate');
  const hiddenNodes = flatten(commandRowSlot.component({}));
  assert.ok(hiddenNodes.some(node => node.type === 'style' && String(node.children[0]).includes('data-chat-flow-kind="command"')));
  assert.ok(hiddenNodes.some(node => node.type === 'span' && node.props.className === 'ewfg-command-hidden'));
  const errorNodes = flatten(commandRowSlot.component({
    node: { outcome: { kind: 'error', text: '用法：/workflow-gate on 或 /workflow-gate off' } },
    t: key => key,
  }));
  assert.ok(errorNodes.some(node => node.type === 'span' && node.props.className === 'ewfg-command-error'
    && node.children.includes('用法：/workflow-gate on 或 /workflow-gate off')));
  assert.ok(!errorNodes.some(node => node?.props?.className === 'ewfg-command-hidden'));
  const { definition, component } = calls.slots.find(slot => slot.definition.name === 'conversation.input.dock');
  assert.equal(definition.name, 'conversation.input.dock');
  assert.equal(definition.id, 'engineering-workflow-gate');
  assert.equal(definition.order, 90);
  assert.equal(definition.locale, 'engineering-workflow-gate');

  const injected = definition.inject();
  const props = {
    sessionId: 'session-1',
    useProjection: key => { assert.equal(key, 'engineeringWorkflowGate'); return { active: false, phase: 'inactive', phaseLabel: '未激活', skillLoaded: false }; },
    t: makeTranslator(calls.locale.catalog.zh),
    ...injected,
  };
  reset();
  const tree = component(props);
  const nodes = flatten(tree);
  const styleNode = nodes.find(node => node.type === 'style');
  assert.ok(String(styleNode.children[0]).includes('--dsh-composer-card-max-width'));
  assert.ok(String(styleNode.children[0]).includes('--dsh-composer-side-clearance'));
  assert.ok(String(styleNode.children[0]).includes('width:100%;margin:0;'));
  assert.ok(String(styleNode.children[0]).includes('max(0px, (100%'));
  assert.ok(nodes.some(node => node.type === 'span' && node.props.className === 'ewfg-label' && node.children.includes('工程化')));
  assert.ok(nodes.some(node => node.type === 'span' && node.props.className === 'ewfg-status' && node.children.includes('已关闭')));
  const button = nodes.find(node => node.type === 'button');
  assert.ok(button);
  assert.equal(button.props.role, 'switch');
  assert.equal(button.props['aria-checked'], false);
  assert.equal(button.props['aria-label'], '工程化');
  assert.equal(button.props.disabled, false);
  button.props.onClick();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(JSON.stringify(calls.execute), JSON.stringify([['session-1', '/workflow-gate on', []]]));

  reset();
  const enNodes = flatten(component({ ...props, t: makeTranslator(calls.locale.catalog.en) }));
  assert.ok(enNodes.some(node => node.type === 'span' && node.props.className === 'ewfg-label' && node.children.includes('Engineering')));
  assert.equal(enNodes.find(node => node.type === 'button').props['aria-label'], 'Engineering');
});

test('开关按投影状态显示已开启，点击发送 /workflow-gate off', async () => {
  const config = loadClientBundle();
  const { react, reset } = createFakeReact();
  const plugin = config.factory(() => react);
  const { ctx, calls } = createFakeContext();
  plugin.apply(ctx);
  const { definition, component } = calls.slots.find(slot => slot.definition.name === 'conversation.input.dock');
  const injected = definition.inject();
  const props = {
    sessionId: 'session-2',
    useProjection: () => ({ active: true, phase: 'alignment', phaseLabel: '需求对齐', skillLoaded: true }),
    t: makeTranslator(calls.locale.catalog.zh),
    ...injected,
  };
  reset();
  const nodes = flatten(component(props));
  const button = nodes.find(node => node.type === 'button');
  assert.equal(button.props['aria-checked'], true);
  assert.ok(nodes.some(node => node.type === 'span' && node.props.className === 'ewfg-status is-on' && node.children.includes('已开启 · 需求对齐')));
  button.props.onClick();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(JSON.stringify(calls.execute), JSON.stringify([['session-2', '/workflow-gate off', []]]));
});

test('宿主命令失败时显示错误文案，命令不可用时开关禁用', async () => {
  const config = loadClientBundle();
  const { react, states, reset } = createFakeReact();
  const plugin = config.factory(() => react);
  const { ctx, calls } = createFakeContext();
  ctx.inject = (deps, callback) => {
    const failing = async (...args) => { calls.execute.push(args); return { ok: false, error: { message: 'boom' } }; };
    return callback({ remote: { commands: { execute: failing } }, slots: ctx.slots });
  };
  plugin.apply(ctx);
  const { definition, component } = calls.slots.find(slot => slot.definition.name === 'conversation.input.dock');
  const injected = definition.inject();
  const props = {
    sessionId: 'session-3',
    useProjection: () => ({ active: false, phase: 'inactive', phaseLabel: '未激活', skillLoaded: false }),
    t: (key, vars) => vars === undefined ? key : `${key}:${JSON.stringify(vars)}`,
    ...injected,
  };
  reset();
  const first = flatten(component(props));
  first.find(node => node.type === 'button').props.onClick();
  await new Promise(resolve => setImmediate(resolve));
  reset();
  const second = flatten(component(props));
  assert.ok(second.some(node => node.type === 'span' && node.children.includes('failed:{"message":"boom"}')));
  assert.ok(states.length >= 2);
});

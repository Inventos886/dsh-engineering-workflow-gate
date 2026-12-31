import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const CLIENT_FILE = fileURLToPath(new URL('../client.js', import.meta.url));
const PACKAGE_FILE = fileURLToPath(new URL('../package.json', import.meta.url));
const TICK = String.fromCharCode(96);

function loadClientBundle() {
  const code = fs.readFileSync(CLIENT_FILE, 'utf8');
  let captured;
  const sandbox = {
    window: { __ModuleLoader__: { load(config) { captured = config; } } },
    AbortController,
    console,
  };
  vm.runInNewContext(code, sandbox);
  assert.ok(captured, 'client bundle must call window.__ModuleLoader__.load');
  return { config: captured, sandbox };
}

function makeTranslator(catalog) {
  return (key, vars) => {
    const template = catalog[key] !== undefined ? catalog[key] : String(key);
    if (vars === undefined) return template;
    return template.replace(/\{(\w+)\}/g, (_whole, name) => (vars[name] === undefined ? '' : String(vars[name])));
  };
}

function flatten(node) {
  if (node === null || node === undefined || node === false) return [];
  if (Array.isArray(node)) return node.flatMap(flatten);
  if (typeof node !== 'object') return [node];
  return [node, ...(node.children ?? []).flatMap(flatten)];
}

function textContent(node) {
  if (node === null || node === undefined || node === false) return '';
  if (Array.isArray(node)) return node.map(textContent).join('');
  if (typeof node !== 'object') return String(node);
  return (node.children ?? []).map(textContent).join('');
}

function plain(value) {
  return JSON.parse(JSON.stringify(value));
}

function hasClass(node, className) {
  if (!node || typeof node !== 'object' || !node.props) return false;
  const value = node.props.className;
  return typeof value === 'string' && value.split(/\s+/).includes(className);
}

function findNode(nodes, predicate) {
  return nodes.find(node => node && typeof node === 'object' && predicate(node));
}

function findAllNodes(nodes, predicate) {
  return nodes.filter(node => node && typeof node === 'object' && predicate(node));
}

function containsNode(root, target) {
  if (root === target) return true;
  if (Array.isArray(root)) return root.some(item => containsNode(item, target));
  if (!root || typeof root !== 'object') return false;
  const children = root.children;
  if (!Array.isArray(children)) return false;
  return children.some(child => containsNode(child, target));
}

function depsChanged(previous, next) {
  if (previous === undefined || next === undefined) return true;
  if (previous.length !== next.length) return true;
  for (let index = 0; index < previous.length; index += 1) {
    if (!Object.is(previous[index], next[index])) return true;
  }
  return false;
}

function createFakeReact() {
  const hooks = [];
  let cursor = 0;
  const react = {
    Fragment: 'fragment',
    createElement(type, props, ...children) {
      const elementProps = props ?? {};
      const node = { type, props: elementProps, children };
      if (elementProps.ref && typeof elementProps.ref === 'object') elementProps.ref.current = node;
      node.contains = target => containsNode(node, target);
      return node;
    },
    useState(initial) {
      const index = cursor;
      cursor += 1;
      if (!hooks[index] || hooks[index].kind !== 'state') {
        hooks[index] = { kind: 'state', value: typeof initial === 'function' ? initial() : initial };
      }
      const hook = hooks[index];
      const setState = next => {
        hook.value = typeof next === 'function' ? next(hook.value) : next;
      };
      return [hook.value, setState];
    },
    useRef(initial) {
      const index = cursor;
      cursor += 1;
      if (!hooks[index] || hooks[index].kind !== 'ref') hooks[index] = { kind: 'ref', ref: { current: initial } };
      return hooks[index].ref;
    },
    useEffect(fn, deps) {
      const index = cursor;
      cursor += 1;
      let hook = hooks[index];
      if (!hook || hook.kind !== 'effect') {
        hook = { kind: 'effect', deps: undefined, cleanup: undefined, pending: null };
        hooks[index] = hook;
      }
      if (deps === undefined || hook.deps === undefined || depsChanged(hook.deps, deps)) {
        hook.pending = { fn, deps };
      }
    },
  };
  function beginRender() {
    cursor = 0;
  }
  function flushEffects() {
    for (const hook of hooks) {
      if (!hook || hook.kind !== 'effect' || !hook.pending) continue;
      const pending = hook.pending;
      hook.pending = null;
      if (typeof hook.cleanup === 'function') {
        const cleanup = hook.cleanup;
        hook.cleanup = undefined;
        cleanup();
      }
      hook.deps = pending.deps;
      const result = pending.fn();
      hook.cleanup = typeof result === 'function' ? result : undefined;
    }
  }
  function unmount() {
    for (const hook of hooks) {
      if (hook && hook.kind === 'effect' && typeof hook.cleanup === 'function') {
        const cleanup = hook.cleanup;
        hook.cleanup = undefined;
        cleanup();
      }
    }
  }
  return { react, beginRender, flushEffects, unmount };
}

function createFakeDocument() {
  const listeners = new Map();
  const document = {
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      if (listeners.has(type)) listeners.get(type).delete(fn);
    },
    listenerCount(type) {
      return listeners.has(type) ? listeners.get(type).size : 0;
    },
    dispatch(type, event) {
      const set = listeners.get(type);
      if (!set) return;
      for (const fn of [...set]) fn(event);
    },
    querySelectorAll() {
      return [];
    },
  };
  return document;
}

function createFakeContext(options = {}) {
  const calls = {
    execute: [],
    locale: null,
    slots: [],
    slotInjections: [],
    injectDeps: [],
    openResource: [],
    listCalls: [],
    readCalls: [],
    configFormGet: [],
  };
  const execute = async (...args) => {
    calls.execute.push(args);
    if (typeof options.execute === 'function') return options.execute(...args);
    return { ok: true, value: { commandId: 'cmd', result: { kind: 'success' } } };
  };
  let workspaceFiles;
  if (options.workspaceFiles === null) workspaceFiles = null;
  else if (options.workspaceFiles !== undefined) workspaceFiles = options.workspaceFiles;
  else {
    workspaceFiles = {
      list: async (sessionId, location, signal) => {
        calls.listCalls.push({ sessionId, path: location.path, signal });
        return { ok: true, value: { path: location.path, entries: [], truncated: false } };
      },
      read: async (sessionId, location, range, signal) => {
        calls.readCalls.push({ sessionId, path: location.path, range, signal });
        return { ok: true, value: { text: '', offset: range.offset, lines: 0, eof: true, absolutePath: location.path, version: 'v1' } };
      },
    };
  }
  const sidebarRight = options.sidebarRight === null
    ? null
    : options.sidebarRight !== undefined
      ? options.sidebarRight
      : {
        openResource: (...args) => { calls.openResource.push(args); },
        mounted: {
          getSnapshot: () => (Object.prototype.hasOwnProperty.call(options, 'mountedSessionId') ? options.mountedSessionId : 'session-1'),
        },
      };
  const configForm = Object.prototype.hasOwnProperty.call(options, 'configForm') ? options.configForm : createFakeConfigForm();
  const configForms = options.configForms === null
    ? null
    : options.configForms !== undefined
      ? options.configForms
      : {
        get(namespace) {
          calls.configFormGet.push(namespace);
          return configForm;
        },
      };
  const slots = {
    inject(owner, factory) {
      calls.slotInjections.push(owner);
      const disposer = factory();
      return typeof disposer === 'function' ? disposer : () => {};
    },
    register(definition, component) {
      calls.slots.push({ definition, component });
      return () => {};
    },
  };
  const ctx = {
    effect(fn) {
      const disposer = fn();
      return typeof disposer === 'function' ? disposer : () => {};
    },
    locale: {
      register(ns, catalog) {
        calls.locale = { ns, catalog };
        return () => {};
      },
      bind() {
        return (key, vars) => {
          const catalog = calls.locale && calls.locale.catalog ? calls.locale.catalog : {};
          const dict = catalog[options.locale || 'zh'] || catalog.zh || {};
          return makeTranslator(dict)(key, vars);
        };
      },
    },
    slots,
    inject(deps, callback) {
      assert.equal(Array.isArray(deps), true);
      calls.injectDeps.push(deps.join(','));
      if (deps.includes('configForms')) {
        if (options.settingsReady === false || configForms === null) return undefined;
        if (options.settingsInjectThrows === true) throw new Error('settings inject failed');
        return callback({
          configForms,
          slots,
        });
      }
      if (deps.includes('remote:commands')) {
        if (options.commandsReady === false) return undefined;
        return callback({ remote: { commands: { execute } }, slots });
      }
      if (deps.includes('remote:workspaceFiles')) {
        if (options.injectThrows === true) throw new Error('inject failed');
        if (options.viewReady === false || workspaceFiles === null || sidebarRight === null) return undefined;
        return callback({
          remote: { workspaceFiles },
          slots,
          sidebarRight,
          'remote:workspaceFiles': workspaceFiles,
        });
      }
      return callback({ slots });
    },
  };
  return { ctx, calls, workspaceFiles, sidebarRight };
}

function createFakeConfigForm(options = {}) {
  const calls = { mutate: [], subscribe: 0, unsubscribe: 0 };
  const state = {
    status: options.status || 'ready',
    value: {
      timeoutEnabled: options.timeoutEnabled === true,
      timeoutSeconds: options.timeoutSeconds !== undefined ? options.timeoutSeconds : 120,
      timeoutBehavior: options.timeoutBehavior || 'recommend',
      ...(options.value || {}),
    },
    revision: options.revision || 'rev-1',
    writable: options.writable !== false,
  };
  let revisionCounter = 1;
  const listeners = new Set();
  function applyOps(ops) {
    if (!Array.isArray(ops)) return;
    for (const op of ops) {
      if (op && op.op === 'set' && Array.isArray(op.path) && op.path.length === 1) state.value[op.path[0]] = op.value;
    }
    revisionCounter += 1;
    state.revision = 'rev-' + revisionCounter;
  }
  function notify() {
    const snapshot = form.getSnapshot();
    for (const listener of [...listeners]) listener(snapshot);
  }
  const form = {
    calls,
    state,
    getSnapshot() {
      return { status: state.status, value: { ...state.value }, revision: state.revision, writable: state.writable };
    },
    subscribe(listener) {
      calls.subscribe += 1;
      listeners.add(listener);
      return () => {
        calls.unsubscribe += 1;
        listeners.delete(listener);
      };
    },
    mutate(ops, revision) {
      calls.mutate.push({ ops: JSON.parse(JSON.stringify(ops)), revision });
      if (options.mutateThrows) throw new Error('mutate failed');
      if (options.mutateFalse) return Promise.resolve(false);
      if (typeof options.deferred === 'function') {
        return new Promise((resolve, reject) => {
          options.deferred({
            resolve(value) {
              if (value !== false) {
                applyOps(ops);
                notify();
              }
              resolve(value);
            },
            reject,
          });
        });
      }
      applyOps(ops);
      notify();
      return Promise.resolve(true);
    },
    emit(next) {
      if (next && typeof next === 'object') Object.assign(state, next);
      notify();
    },
  };
  return form;
}

function baseView(overrides = {}) {
  return {
    active: true,
    phase: 'alignment',
    phaseLabel: '需求对齐',
    skillLoaded: true,
    topic: 'demo',
    workflowSeq: 1,
    trim: { design: true, coding: true, review: true },
    stages: [
      { id: 'requirements', status: 'current' },
      { id: 'design', status: 'pending' },
      { id: 'coding', status: 'pending' },
      { id: 'review', status: 'pending' },
      { id: 'acceptance', status: 'pending' },
    ],
    ...overrides,
  };
}

function makeWorkspaceFiles(tree) {
  const calls = { list: [], read: [] };
  const api = {
    async list(sessionId, location, signal) {
      calls.list.push({ sessionId, path: location.path, signal });
      const node = tree[location.path];
      if (node === undefined) {
        return { ok: false, error: { code: 'workspace-file/not-found', message: 'No entry at ' + location.path } };
      }
      if (node && node.listError) return { ok: false, error: node.listError };
      return { ok: true, value: { path: location.path, entries: node.entries || [], truncated: false } };
    },
    async read(sessionId, location, range, signal) {
      calls.read.push({ sessionId, path: location.path, range, signal });
      const content = tree[location.path];
      if (typeof content === 'string') {
        const allLines = content.split('\n');
        const offset = range && range.offset ? range.offset : 1;
        const limit = range && range.limit ? range.limit : allLines.length;
        const start = offset - 1;
        const page = allLines.slice(start, start + limit);
        return {
          ok: true,
          value: {
            text: page.join('\n'),
            offset,
            lines: page.length,
            eof: start + page.length >= allLines.length,
            absolutePath: location.path,
            version: 'v1',
          },
        };
      }
      if (content && content.readError) return { ok: false, error: content.readError };
      return { ok: false, error: { code: 'workspace-file/not-found', message: 'No file at ' + location.path } };
    },
  };
  return { api, calls };
}

async function settle() {
  await Promise.resolve();
  await Promise.resolve();
  await new Promise(resolve => setImmediate(resolve));
  await Promise.resolve();
}

test('client bundle 声明插件、注册 locale 与四个槽位并保留命令隐藏逻辑', () => {
  const { config } = loadClientBundle();
  assert.equal(config.id, 'dsh-engineering-workflow-gate');
  const fakeReact = createFakeReact();
  const plugin = config.factory(name => {
    assert.equal(name, 'react');
    return fakeReact.react;
  });
  assert.equal(plugin.inject.join(','), 'slots,locale');
  const { ctx, calls } = createFakeContext();
  plugin.apply(ctx);
  assert.equal(calls.locale.ns, 'engineering-workflow-gate');
  assert.deepEqual(Object.keys(calls.locale.catalog.zh).sort(), Object.keys(calls.locale.catalog.en).sort());
  assert.equal(calls.locale.catalog.zh.label, '工程化');
  assert.equal(calls.locale.catalog.en.label, 'Engineering');
  assert.equal(calls.locale.catalog.zh.viewTab, '工程化');
  assert.equal(calls.locale.catalog.en.viewTab, 'Engineering');
  assert.deepEqual(calls.injectDeps.sort(), [
    'configForms',
    'remote,remote:commands',
    'remote,remote:workspaceFiles,sidebarRight',
  ]);
  assert.deepEqual(calls.slots.map(slot => slot.definition.name).sort(), [
    'conversation.chat.commandview',
    'conversation.input.dock',
    'conversation.view',
    'settings.section',
  ]);
  assert.deepEqual(calls.configFormGet, ['engineering-workflow-gate']);

  const commandRowSlot = calls.slots.find(slot => slot.definition.name === 'conversation.chat.commandview');
  assert.ok(commandRowSlot);
  assert.equal(commandRowSlot.definition.key, 'workflow-gate');
  assert.equal(commandRowSlot.definition.locale, 'engineering-workflow-gate');
  const hiddenNodes = flatten(commandRowSlot.component({}));
  assert.ok(hiddenNodes.some(node => node.type === 'style' && String(node.children[0]).includes('data-chat-flow-kind="command"')));
  assert.ok(hiddenNodes.some(node => node.type === 'span' && node.props.className === 'ewfg-command-hidden'));
  const errorNodes = flatten(commandRowSlot.component({
    node: { outcome: { kind: 'error', text: '用法：/workflow-gate on | off | cancel | trim <design|coding|review>=<on|off>' } },
    t: key => key,
  }));
  assert.ok(errorNodes.some(node => node.type === 'span' && node.props.className === 'ewfg-command-error'
    && node.children.includes('用法：/workflow-gate on | off | cancel | trim <design|coding|review>=<on|off>')));
  assert.ok(!errorNodes.some(node => node && node.props && node.props.className === 'ewfg-command-hidden'));

  const inputDockSlot = calls.slots.find(slot => slot.definition.name === 'conversation.input.dock');
  assert.equal(inputDockSlot.definition.id, 'engineering-workflow-gate');
  assert.equal(inputDockSlot.definition.order, 90);
  assert.equal(inputDockSlot.definition.locale, 'engineering-workflow-gate');
  assert.equal(typeof inputDockSlot.definition.inject().runGateCommand, 'function');

  const viewSlot = calls.slots.find(slot => slot.definition.name === 'conversation.view');
  assert.equal(viewSlot.definition.id, 'engineering-workflow');
  assert.equal(viewSlot.definition.order, 40);
  assert.equal(viewSlot.definition.locale, 'engineering-workflow-gate');
  assert.equal(viewSlot.definition.label(), '工程化');
  const injectedView = viewSlot.definition.inject();
  assert.ok(injectedView.workspaceFiles);
  assert.equal(typeof injectedView.openResource, 'function');
});

test('服务未就绪时不注册工程化页面，注水异常不阻断其他槽位', () => {
  const { config } = loadClientBundle();
  const fakeReact = createFakeReact();
  const plugin = config.factory(() => fakeReact.react);
  const ready = createFakeContext({ workspaceFiles: null });
  plugin.apply(ready.ctx);
  assert.deepEqual(ready.calls.slots.map(slot => slot.definition.name).sort(), [
    'conversation.chat.commandview',
    'conversation.input.dock',
    'settings.section',
  ]);

  const sidebarMissing = createFakeContext({ sidebarRight: null });
  plugin.apply(sidebarMissing.ctx);
  assert.ok(!sidebarMissing.calls.slots.some(slot => slot.definition.name === 'conversation.view'));
  assert.ok(sidebarMissing.calls.slots.some(slot => slot.definition.name === 'settings.section'));

  const throwing = createFakeContext({ injectThrows: true });
  assert.doesNotThrow(() => plugin.apply(throwing.ctx));
  assert.ok(!throwing.calls.slots.some(slot => slot.definition.name === 'conversation.view'));
  assert.ok(throwing.calls.slots.some(slot => slot.definition.name === 'conversation.input.dock'));
  assert.ok(throwing.calls.slots.some(slot => slot.definition.name === 'settings.section'));

  const noConfigForms = createFakeContext({ configForms: null });
  assert.doesNotThrow(() => plugin.apply(noConfigForms.ctx));
  assert.ok(!noConfigForms.calls.slots.some(slot => slot.definition.name === 'settings.section'));
  assert.ok(noConfigForms.calls.slots.some(slot => slot.definition.name === 'conversation.input.dock'));
  assert.ok(noConfigForms.calls.slots.some(slot => slot.definition.name === 'conversation.view'));

  const settingsThrow = createFakeContext({ settingsInjectThrows: true });
  assert.doesNotThrow(() => plugin.apply(settingsThrow.ctx));
  assert.ok(!settingsThrow.calls.slots.some(slot => slot.definition.name === 'settings.section'));
  assert.ok(settingsThrow.calls.slots.some(slot => slot.definition.name === 'conversation.input.dock'));
  assert.ok(settingsThrow.calls.slots.some(slot => slot.definition.name === 'conversation.view'));
});

function setupDock(options = {}) {
  const { config, sandbox } = loadClientBundle();
  const fakeDocument = createFakeDocument();
  sandbox.document = fakeDocument;
  const fakeReact = createFakeReact();
  const plugin = config.factory(() => fakeReact.react);
  const { ctx, calls } = createFakeContext(options);
  plugin.apply(ctx);
  const slot = calls.slots.find(entry => entry.definition.name === 'conversation.input.dock');
  const injected = slot.definition.inject();
  const state = {
    view: options.view || baseView({ active: false, phase: 'inactive', topic: '', workflowSeq: 0, stages: [
      { id: 'requirements', status: 'pending' },
      { id: 'design', status: 'pending' },
      { id: 'coding', status: 'pending' },
      { id: 'review', status: 'pending' },
      { id: 'acceptance', status: 'pending' },
    ] }),
    lang: options.lang || 'zh',
    sessionId: options.sessionId || 'session-1',
  };
  function props(extra = {}) {
    return {
      sessionId: state.sessionId,
      useProjection: () => state.view,
      t: makeTranslator(calls.locale.catalog[state.lang]),
      ...injected,
      ...extra,
    };
  }
  function render(extra = {}) {
    fakeReact.beginRender();
    const tree = slot.component(props(extra));
    fakeReact.flushEffects();
    return flatten(tree);
  }
  return { config, sandbox, fakeDocument, fakeReact, plugin, ctx, calls, slot, injected, state, render, props };
}

function openDock(env) {
  let nodes = env.render();
  const trigger = findNode(nodes, node => hasClass(node, 'ewfg-trigger'));
  assert.ok(trigger, 'dock trigger must render');
  trigger.props.onClick();
  nodes = env.render();
  return nodes;
}

test('输入区设置按钮渲染状态摘要，浮层开关、点击外部与 Esc 关闭', () => {
  const env = setupDock();
  const initial = env.render();
  assert.equal(env.calls.slots.find(slot => slot.definition.name === 'conversation.input.dock').definition.id, 'engineering-workflow-gate');
  const styleNode = findNode(initial, node => node.type === 'style');
  const css = String(styleNode.children[0]);
  assert.ok(css.includes('--dsh-composer-card-max-width'));
  assert.ok(css.includes('--dsh-composer-side-clearance'));
  assert.ok(css.includes('width:100%;margin:0;'));
  assert.ok(css.includes('max(0px, (100%'));
  assert.ok(css.includes('@media (max-width:760px)'));
  assert.ok(css.includes('@container ewfg-view (max-width:760px)'));
  assert.ok(css.includes('[data-conversation-scroll] :has(> [data-slot="conversation.view"] .ewfg-view)'));
  assert.ok(css.includes('[data-slot="conversation.view"]'));
  assert.ok(css.includes('[data-conversation-scroll]:has(.ewfg-view)'));
  const trigger = findNode(initial, node => hasClass(node, 'ewfg-trigger'));
  assert.ok(trigger);
  assert.equal(trigger.props['aria-expanded'], false);
  assert.ok(findNode(initial, node => hasClass(node, 'ewfg-label') && textContent(node) === '工程化'));
  assert.ok(findNode(initial, node => hasClass(node, 'ewfg-status') && textContent(node) === '已关闭'));
  assert.equal(findNode(initial, node => node.props && node.props.role === 'dialog'), undefined);

  let nodes = openDock(env);
  const dialog = findNode(nodes, node => node.props && node.props.role === 'dialog');
  assert.ok(dialog);
  assert.equal(findNode(nodes, node => hasClass(node, 'ewfg-trigger')).props['aria-expanded'], true);
  const switches = findAllNodes(nodes, node => node.props && node.props.role === 'switch');
  assert.equal(switches.length, 4);
  const enableSwitch = switches.find(node => hasClass(node, 'ewfg-enable-switch'));
  assert.equal(enableSwitch.props['aria-checked'], false);
  assert.equal(enableSwitch.props.disabled, false);
  const trimSwitches = switches.filter(node => hasClass(node, 'ewfg-trim-switch'));
  assert.deepEqual(trimSwitches.map(node => node.props['data-trim-key']), ['design', 'coding', 'review']);
  assert.ok(trimSwitches.every(node => node.props['aria-checked'] === true && node.props.disabled === false));
  const cancelButton = findNode(nodes, node => hasClass(node, 'ewfg-cancel-btn'));
  assert.equal(cancelButton.props.disabled, true);
  assert.ok(!nodes.some(node => hasClass(node, 'ewfg-locked-hint')));
  assert.equal(env.fakeDocument.listenerCount('mousedown'), 1);
  assert.equal(env.fakeDocument.listenerCount('keydown'), 1);

  const triggerInside = findNode(nodes, node => hasClass(node, 'ewfg-trigger'));
  env.fakeDocument.dispatch('mousedown', { target: triggerInside });
  nodes = env.render();
  assert.ok(findNode(nodes, node => node.props && node.props.role === 'dialog'), 'clicking inside anchor must not close');

  const dialogNode = findNode(nodes, node => node.props && node.props.role === 'dialog');
  env.fakeDocument.dispatch('mousedown', { target: dialogNode });
  nodes = env.render();
  assert.ok(findNode(nodes, node => node.props && node.props.role === 'dialog'), 'clicking inside popover must not close');

  env.fakeDocument.dispatch('mousedown', { target: { outside: true } });
  nodes = env.render();
  assert.equal(findNode(nodes, node => node.props && node.props.role === 'dialog'), undefined);
  assert.equal(env.fakeDocument.listenerCount('mousedown'), 0);
  assert.equal(env.fakeDocument.listenerCount('keydown'), 0);

  nodes = openDock(env);
  assert.ok(findNode(nodes, node => node.props && node.props.role === 'dialog'));
  env.fakeDocument.dispatch('keydown', { key: 'Escape' });
  nodes = env.render();
  assert.equal(findNode(nodes, node => node.props && node.props.role === 'dialog'), undefined);
  assert.equal(env.fakeDocument.listenerCount('keydown'), 0);
});

test('浮层开关按 active/trim 状态发送正确命令并限制裁剪与取消', async () => {
  const env = setupDock();
  let nodes = openDock(env);
  let enableSwitch = findNode(nodes, node => hasClass(node, 'ewfg-enable-switch'));
  enableSwitch.props.onClick();
  await settle();
  assert.equal(JSON.stringify(env.calls.execute), JSON.stringify([['session-1', '/workflow-gate on', []]]));
  nodes = env.render();
  enableSwitch = findNode(nodes, node => hasClass(node, 'ewfg-enable-switch'));
  assert.equal(enableSwitch.props.disabled, false);

  let trimSwitches = findAllNodes(nodes, node => hasClass(node, 'ewfg-trim-switch'));
  trimSwitches[0].props.onClick();
  await settle();
  assert.equal(env.calls.execute[1][1], '/workflow-gate trim design=off');
  nodes = env.render();
  env.state.view = baseView({ active: false, phase: 'cancelled', topic: 'demo', trim: { design: false, coding: true, review: false }, stages: [
    { id: 'requirements', status: 'completed' },
    { id: 'coding', status: 'current' },
    { id: 'acceptance', status: 'pending' },
  ] });
  nodes = env.render();
  assert.ok(findNode(nodes, node => hasClass(node, 'ewfg-status') && textContent(node) === '已取消'));
  enableSwitch = findNode(nodes, node => hasClass(node, 'ewfg-enable-switch'));
  assert.equal(enableSwitch.props['aria-checked'], false);
  assert.equal(enableSwitch.props.disabled, false);
  trimSwitches = findAllNodes(nodes, node => hasClass(node, 'ewfg-trim-switch'));
  assert.equal(trimSwitches[0].props['aria-checked'], false);
  assert.equal(trimSwitches[1].props['aria-checked'], true);
  assert.equal(trimSwitches[2].props['aria-checked'], false);
  assert.ok(trimSwitches.every(node => node.props.disabled === false));
  trimSwitches[0].props.onClick();
  await settle();
  assert.equal(env.calls.execute[2][1], '/workflow-gate trim design=on');
  trimSwitches[2].props.onClick();
  await settle();
  assert.equal(env.calls.execute[3][1], '/workflow-gate trim review=on');
  const cancelButton = findNode(env.render(), node => hasClass(node, 'ewfg-cancel-btn'));
  assert.equal(cancelButton.props.disabled, true);

  env.state.view = baseView({ active: true, phase: 'alignment', topic: 'demo', trim: { design: false, coding: true, review: false } });
  nodes = env.render();
  assert.ok(findNode(nodes, node => hasClass(node, 'ewfg-status') && textContent(node) === '已开启 · 需求阶段·需求对齐'));
  enableSwitch = findNode(nodes, node => hasClass(node, 'ewfg-enable-switch'));
  assert.equal(enableSwitch.props['aria-checked'], true);
  trimSwitches = findAllNodes(nodes, node => hasClass(node, 'ewfg-trim-switch'));
  assert.ok(trimSwitches.every(node => node.props.disabled === true));
  assert.ok(findNode(nodes, node => hasClass(node, 'ewfg-locked-hint') && textContent(node).includes('运行中不可修改裁剪项')));
  const activeCancel = findNode(nodes, node => hasClass(node, 'ewfg-cancel-btn'));
  assert.equal(activeCancel.props.disabled, false);
  enableSwitch.props.onClick();
  await settle();
  assert.equal(env.calls.execute[4][1], '/workflow-gate off');
  activeCancel.props.onClick();
  await settle();
  assert.equal(env.calls.execute[5][1], '/workflow-gate cancel');
});

test('浮层命令失败显示错误，执行期间禁用控件', async () => {
  let release;
  const deferred = new Promise(resolve => { release = resolve; });
  const env = setupDock({ execute: () => deferred });
  let nodes = openDock(env);
  const enableSwitch = findNode(nodes, node => hasClass(node, 'ewfg-enable-switch'));
  enableSwitch.props.onClick();
  assert.equal(env.calls.execute.length, 1);
  nodes = env.render();
  const disabledSwitches = findAllNodes(nodes, node => node.props && node.props.role === 'switch');
  assert.ok(disabledSwitches.every(node => node.props.disabled === true));
  assert.equal(findNode(nodes, node => hasClass(node, 'ewfg-cancel-btn')).props.disabled, true);
  const triggerWhilePending = findNode(nodes, node => hasClass(node, 'ewfg-trigger'));
  assert.ok(triggerWhilePending.props['aria-expanded']);
  release({ ok: false, error: { message: 'boom' } });
  await settle();
  nodes = env.render();
  const errorNode = findNode(nodes, node => hasClass(node, 'ewfg-pop-error'));
  assert.ok(errorNode);
  assert.equal(errorNode.props.role, 'alert');
  assert.equal(textContent(errorNode), '操作失败：boom');
  assert.ok(findAllNodes(nodes, node => node.props && node.props.role === 'switch').every(node => node.props.disabled === false));

  const noCommandEnv = setupDock();
  nodes = openDock(noCommandEnv);
  const noCommandNodes = noCommandEnv.render({ runGateCommand: undefined });
  assert.ok(findAllNodes(noCommandNodes, node => node.props && node.props.role === 'switch').every(node => node.props.disabled === true));
  assert.equal(findNode(noCommandNodes, node => hasClass(node, 'ewfg-cancel-btn')).props.disabled, true);

  const outcomeEnv = setupDock({ execute: async () => ({ ok: true, value: { commandId: 'x', result: { kind: 'error', text: '运行中不可修改裁剪项' } } }) });
  let outcomeNodes = openDock(outcomeEnv);
  findNode(outcomeNodes, node => hasClass(node, 'ewfg-enable-switch')).props.onClick();
  await settle();
  outcomeNodes = outcomeEnv.render();
  assert.ok(textContent(findNode(outcomeNodes, node => hasClass(node, 'ewfg-pop-error'))).includes('运行中不可修改裁剪项'));
});

function setupView(options = {}) {
  const { config, sandbox } = loadClientBundle();
  const fakeReact = createFakeReact();
  const plugin = config.factory(() => fakeReact.react);
  const { ctx, calls } = createFakeContext(options);
  plugin.apply(ctx);
  const slot = calls.slots.find(entry => entry.definition.name === 'conversation.view');
  const injected = slot.definition.inject();
  const state = {
    view: options.view || baseView(),
    cwd: Object.prototype.hasOwnProperty.call(options, 'cwd') ? options.cwd : '/work',
    sessionId: options.sessionId || 'sess-1',
    lang: options.lang || 'zh',
  };
  function render(extra = {}) {
    const props = {
      sessionId: state.sessionId,
      useProjection: () => state.view,
      useSession: selector => selector({ cwd: state.cwd }),
      t: makeTranslator(calls.locale.catalog[state.lang]),
      ...injected,
      ...(options.props || {}),
      ...extra,
    };
    fakeReact.beginRender();
    const tree = slot.component(props);
    fakeReact.flushEffects();
    return flatten(tree);
  }
  return { config, sandbox, fakeReact, plugin, ctx, calls, slot, injected, state, render };
}

test('工程化页面渲染状态栏、阶段流程图与置灰/取消/裁剪状态', async () => {
  const env = setupView({ view: baseView({ phase: 'alignment', topic: 'demo' }) });
  let nodes = env.render();
  assert.ok(findNode(nodes, node => hasClass(node, 'ewfg-view')));
  let text = textContent(nodes);
  assert.ok(text.includes('工作流状态'));
  assert.ok(text.includes('已开启'));
  assert.ok(text.includes('需求阶段·需求对齐'));
  assert.ok(text.includes('demo'));
  let stageButtons = findAllNodes(nodes, node => hasClass(node, 'ewfg-stage'));
  assert.deepEqual(stageButtons.map(node => node.props['data-stage-id']), ['requirements', 'design', 'coding', 'review', 'acceptance']);
  assert.equal(stageButtons[0].props['data-stage-status'], 'current');
  assert.equal(stageButtons[0].props['aria-pressed'], true);
  assert.ok(hasClass(stageButtons[0], 'is-current'));
  assert.ok(hasClass(stageButtons[1], 'is-pending'));
  await settle();
  nodes = env.render();
  assert.ok(textContent(nodes).includes('该阶段暂无产物'));

  stageButtons = findAllNodes(nodes, node => hasClass(node, 'ewfg-stage'));
  stageButtons[1].props.onClick();
  nodes = env.render();
  const designStage = findNode(nodes, node => node.props && node.props['data-stage-id'] === 'design');
  assert.equal(designStage.props['aria-pressed'], true);
  assert.ok(hasClass(designStage, 'is-selected'));
  assert.ok(textContent(nodes).includes('阶段产物 · 设计阶段'));
  await settle();
  nodes = env.render();
  assert.equal(findNode(nodes, node => node.props && node.props['data-stage-id'] === 'requirements').props['aria-pressed'], false);

  env.state.view = baseView({ active: false, phase: 'inactive', topic: '', stages: [
    { id: 'requirements', status: 'pending' },
    { id: 'design', status: 'pending' },
    { id: 'coding', status: 'pending' },
    { id: 'review', status: 'pending' },
    { id: 'acceptance', status: 'pending' },
  ] });
  const inactiveEnv = setupView({ view: env.state.view });
  nodes = inactiveEnv.render();
  text = textContent(nodes);
  assert.ok(text.includes('未开启'));
  stageButtons = findAllNodes(nodes, node => hasClass(node, 'ewfg-stage'));
  assert.ok(stageButtons.every(node => node.props['data-stage-status'] === 'pending' && hasClass(node, 'is-pending')));
  assert.equal(findNode(nodes, node => node.props && node.props['data-stage-id'] === 'requirements').props['aria-pressed'], true);

  env.state.view = baseView({ active: false, phase: 'cancelled', topic: 'demo', stages: [
    { id: 'requirements', status: 'completed' },
    { id: 'design', status: 'current' },
    { id: 'coding', status: 'pending' },
    { id: 'review', status: 'pending' },
    { id: 'acceptance', status: 'pending' },
  ] });
  nodes = env.render();
  text = textContent(nodes);
  assert.ok(text.includes('已取消'));
  stageButtons = findAllNodes(nodes, node => hasClass(node, 'ewfg-stage'));
  assert.ok(hasClass(stageButtons[0], 'is-completed'));
  assert.ok(hasClass(stageButtons[1], 'is-current'));
  assert.ok(hasClass(stageButtons[2], 'is-pending'));
  assert.equal(stageButtons[1].props['aria-pressed'], true);

  env.state.view = baseView({ phase: 'coding', trim: { design: false, coding: true, review: false }, stages: [
    { id: 'requirements', status: 'completed' },
    { id: 'coding', status: 'current' },
    { id: 'acceptance', status: 'pending' },
  ] });
  nodes = env.render();
  stageButtons = findAllNodes(nodes, node => hasClass(node, 'ewfg-stage'));
  assert.deepEqual(stageButtons.map(node => node.props['data-stage-id']), ['requirements', 'coding', 'acceptance']);
  assert.equal(findNode(nodes, node => node.props && node.props['data-stage-id'] === 'coding').props['aria-pressed'], true);

  const noWorkspace = setupView({ cwd: undefined, view: baseView({ active: false, phase: 'inactive' }) });
  const noWorkspaceNodes = noWorkspace.render();
  assert.ok(textContent(noWorkspaceNodes).includes('当前会话没有工作区目录'));
});

test('工程化页面加载产物、元数据、Markdown 内容与 DSH 预览，支持阶段切换和返回列表', async () => {
  const tree = {
    '/work/.engineering-workflow': {
      entries: [
        { name: 'demo', type: 'directory' },
        { name: 'other', type: 'directory' },
        { name: 'README.md', type: 'file' },
        { name: '..', type: 'directory' },
      ],
    },
    '/work/.engineering-workflow/demo': {
      entries: [
        { name: 'requirements-demo.md', type: 'file' },
        { name: 'design-demo-01.md', type: 'file' },
        { name: 'design-demo-02.md', type: 'file' },
        { name: 'image.png', type: 'file' },
        { name: 'notes.txt', type: 'file' },
        { name: 'nested', type: 'directory' },
      ],
    },
    '/work/.engineering-workflow/other': {
      entries: [
        { name: 'review-other.md', type: 'file' },
      ],
    },
    '/work/.engineering-workflow/demo/requirements-demo.md': '# 需求规格\n- 状态：草稿\n- 版本：V1\n正文 **加粗** 与 ' + TICK + 'code' + TICK,
    '/work/.engineering-workflow/demo/design-demo-01.md': '# 设计一\n状态：定稿\n版本：V2',
    '/work/.engineering-workflow/demo/design-demo-02.md': '# 设计二\n状态：定稿\n版本：V2',
    '/work/.engineering-workflow/other/review-other.md': '# 审核',
  };
  const fsSetup = makeWorkspaceFiles(tree);
  const env = setupView({
    workspaceFiles: fsSetup.api,
    view: baseView({
      phase: 'requirements_draft',
      phaseLabel: '需求规格草稿',
      topic: 'demo',
      stages: [
        { id: 'requirements', status: 'current' },
        { id: 'design', status: 'pending' },
        { id: 'coding', status: 'pending' },
        { id: 'review', status: 'pending' },
        { id: 'acceptance', status: 'pending' },
      ],
    }),
  });
  let nodes = env.render();
  assert.ok(textContent(nodes).includes('加载中'));
  await settle();
  nodes = env.render();
  let files = findAllNodes(nodes, node => hasClass(node, 'ewfg-file'));
  assert.deepEqual(files.map(node => node.props['data-path']), ['/work/.engineering-workflow/demo/requirements-demo.md']);
  let text = textContent(nodes);
  assert.ok(text.includes('requirements-demo.md'));
  assert.ok(text.includes('草稿'));
  assert.ok(text.includes('V1'));
  assert.ok(text.includes('当前'));
  assert.ok(!text.includes('design-demo-01.md'));
  assert.ok(!text.includes('image.png'));
  assert.ok(!text.includes('notes.txt'));
  assert.ok(!text.includes('该阶段暂无产物'));
  assert.deepEqual(fsSetup.calls.list.map(call => call.path), [
    '/work/.engineering-workflow',
    '/work/.engineering-workflow/demo',
    '/work/.engineering-workflow/other',
  ]);
  const metaReads = fsSetup.calls.read.filter(call => call.range && call.range.limit === 40);
  assert.equal(metaReads.length, 4);
  assert.ok(metaReads.every(call => call.range.offset === 1));
  assert.ok(metaReads.some(call => call.path.endsWith('requirements-demo.md')));

  files = findAllNodes(nodes, node => hasClass(node, 'ewfg-file'));
  files[0].props.onClick();
  nodes = env.render();
  assert.ok(textContent(nodes).includes('加载中'));
  await settle();
  nodes = env.render();
  assert.ok(hasClass(findNode(nodes, node => hasClass(node, 'ewfg-view')), 'ewfg-view'));
  const headings = findAllNodes(nodes, node => node.type === 'h1');
  assert.ok(headings.some(node => textContent(node) === '需求规格'));
  assert.ok(findNode(nodes, node => node.type === 'strong' && textContent(node) === '加粗'));
  assert.ok(findNode(nodes, node => node.type === 'code' && textContent(node) === 'code'));
  const contentHead = findNode(nodes, node => hasClass(node, 'ewfg-content-head'));
  assert.ok(contentHead);
  const headText = textContent(contentHead);
  assert.ok(headText.includes('requirements-demo.md'));
  assert.ok(headText.includes('demo'));
  assert.ok(headText.includes('需求阶段'));
  assert.ok(headText.includes('草稿'));
  assert.ok(headText.includes('V1'));
  assert.ok(findNode(nodes, node => hasClass(node, 'ewfg-back')));
  const contentReads = fsSetup.calls.read.filter(call => call.path.endsWith('requirements-demo.md') && call.range.limit === 5000);
  assert.ok(contentReads.length >= 1);

  const previewButton = findNode(nodes, node => hasClass(node, 'ewfg-open-preview'));
  assert.ok(previewButton);
  previewButton.props.onClick();
  assert.equal(env.calls.openResource.length, 1);
  assert.deepEqual(plain(env.calls.openResource[0]), [
    'dsh-resource://file/session/sess-1//work/.engineering-workflow/demo/requirements-demo.md',
    {},
  ]);
  assert.ok(!nodes.some(node => node && typeof node === 'object' && node.props && Object.prototype.hasOwnProperty.call(node.props, 'dangerouslySetInnerHTML')));

  const designButton = findNode(nodes, node => node.props && node.props['data-stage-id'] === 'design');
  designButton.props.onClick();
  nodes = env.render();
  await settle();
  nodes = env.render();
  files = findAllNodes(nodes, node => hasClass(node, 'ewfg-file'));
  assert.deepEqual(files.map(node => node.props['data-path']), [
    '/work/.engineering-workflow/demo/design-demo-01.md',
    '/work/.engineering-workflow/demo/design-demo-02.md',
  ]);
  text = textContent(nodes);
  assert.ok(text.includes('定稿'));
  assert.ok(text.includes('V2'));
  assert.ok(text.includes('请选择产物文件查看内容'));

  files[0].props.onClick();
  nodes = env.render();
  await settle();
  nodes = env.render();
  assert.ok(textContent(nodes).includes('设计一'));
  const backButton = findNode(nodes, node => hasClass(node, 'ewfg-back'));
  backButton.props.onClick();
  nodes = env.render();
  assert.ok(textContent(nodes).includes('请选择产物文件查看内容'));

  env.state.view = baseView({
    phase: 'requirements_draft',
    topic: 'demo',
    trim: { design: false, coding: true, review: true },
    stages: [
      { id: 'requirements', status: 'current' },
      { id: 'coding', status: 'pending' },
      { id: 'review', status: 'pending' },
      { id: 'acceptance', status: 'pending' },
    ],
  });
  nodes = env.render();
  await settle();
  nodes = env.render();
  const stageIds = findAllNodes(nodes, node => hasClass(node, 'ewfg-stage')).map(node => node.props['data-stage-id']);
  assert.deepEqual(stageIds, ['requirements', 'coding', 'review', 'acceptance']);
  assert.ok(!textContent(nodes).includes('design-demo-01.md'));
  assert.equal(findNode(nodes, node => node.props && node.props['data-stage-id'] === 'requirements').props['aria-pressed'], true);
});

test('工程化页面处理列表读取失败与目录不存在', async () => {
  const notFoundEnv = setupView();
  assert.ok(textContent(notFoundEnv.render()).includes('加载中'));
  await settle();
  let nodes = notFoundEnv.render();
  assert.ok(textContent(nodes).includes('该阶段暂无产物'));
  assert.equal(findNode(nodes, node => hasClass(node, 'ewfg-error')), undefined);

  const failing = makeWorkspaceFiles({
    '/work/.engineering-workflow': {
      listError: { code: 'workspace-file/outside-workspace', message: 'denied path' },
    },
  });
  const errorEnv = setupView({ workspaceFiles: failing.api });
  errorEnv.render();
  await settle();
  nodes = errorEnv.render();
  const errorNode = findNode(nodes, node => hasClass(node, 'ewfg-error'));
  assert.ok(errorNode);
  assert.equal(errorNode.props.role, 'alert');
  assert.ok(textContent(errorNode).includes('读取产物失败：denied path'));

  const readFail = makeWorkspaceFiles({
    '/work/.engineering-workflow': { entries: [{ name: 'demo', type: 'directory' }] },
    '/work/.engineering-workflow/demo': { entries: [{ name: 'requirements-demo.md', type: 'file' }] },
    '/work/.engineering-workflow/demo/requirements-demo.md': { readError: { code: 'workspace-file/not-text', message: 'not text' } },
  });
  const indexEnv = setupView({ workspaceFiles: readFail.api });
  const initial = indexEnv.render();
  await settle();
  const loaded = indexEnv.render();
  assert.ok(textContent(loaded).includes('requirements-demo.md'));
  assert.ok(!textContent(loaded).includes('草稿'));
  assert.ok(textContent(initial).includes('加载中'));
});

test('产物文件名识别与头部元信息解析', () => {
  const { config } = loadClientBundle();
  const plugin = config.factory(() => createFakeReact().react);
  const internals = plugin.__internals;
  assert.equal(plugin.inject.join(','), 'slots,locale');

  const req = internals.classifyArtifact('demo', 'requirements-demo.md');
  assert.deepEqual(plain(req), { stage: 'requirements', designNumber: null });
  assert.deepEqual(plain(internals.classifyArtifact('demo', 'design-demo-01.md')), { stage: 'design', designNumber: 1 });
  assert.deepEqual(plain(internals.classifyArtifact('demo', 'design-demo-123.md')), { stage: 'design', designNumber: 123 });
  assert.equal(internals.classifyArtifact('demo', 'design-demo-1.md'), null);
  assert.equal(internals.classifyArtifact('demo', 'design-demo.md'), null);
  assert.deepEqual(plain(internals.classifyArtifact('demo', 'coding-demo.md')), { stage: 'coding', designNumber: null });
  assert.deepEqual(plain(internals.classifyArtifact('demo', 'review-demo.md')), { stage: 'review', designNumber: null });
  assert.deepEqual(plain(internals.classifyArtifact('demo', 'verification-demo.md')), { stage: 'acceptance', designNumber: null });
  assert.equal(internals.classifyArtifact('demo', 'requirements-other.md'), null);
  assert.equal(internals.classifyArtifact('demo', 'requirements-demo.txt'), null);
  assert.equal(internals.classifyArtifact('demo', 'image.png'), null);
  assert.equal(internals.classifyArtifact('demo', 'requirements-demo-extra.md'), null);
  assert.equal(internals.classifyArtifact('', 'requirements-.md'), null);
  assert.deepEqual(plain(internals.classifyArtifact('a.b+c', 'design-a.b+c-02.md')), { stage: 'design', designNumber: 2 });
  assert.equal(internals.classifyArtifact('a.b+c', 'design-axb+c-02.md'), null);

  assert.deepEqual(plain(internals.parseMetadata('# 需求\n\n- 状态：草稿\n- 版本：V1\n')), { status: '草稿', version: 'V1' });
  assert.deepEqual(plain(internals.parseMetadata('状态：**定稿**\n版本号：v2')), { status: '定稿', version: 'V2' });
  assert.deepEqual(plain(internals.parseMetadata('1. ' + TICK + '状态' + TICK + '：草稿\n> ' + TICK + '版本号' + TICK + '：V2')), { status: '草稿', version: 'V2' });
  assert.deepEqual(plain(internals.parseMetadata('null')), { status: null, version: null });
  assert.deepEqual(plain(internals.parseMetadata('')), { status: null, version: null });
  assert.deepEqual(plain(internals.parseMetadata('状态：其他\n版本：V3')), { status: null, version: null });
  const lines = [];
  for (let index = 0; index < 39; index += 1) lines.push('第 ' + (index + 1) + ' 行');
  lines.push('状态：定稿');
  lines.push('版本：V1');
  assert.deepEqual(plain(internals.parseMetadata(lines.join('\n'))), { status: '定稿', version: null });
  const early = [];
  for (let index = 0; index < 38; index += 1) early.push('第 ' + (index + 1) + ' 行');
  early.push('状态：定稿');
  early.push('版本：V1');
  assert.deepEqual(plain(internals.parseMetadata(early.join('\n'))), { status: '定稿', version: 'V1' });

  assert.equal(internals.statusBadgeText('草稿', internals.fallbackT), '草稿');
  assert.equal(internals.statusBadgeText('定稿', internals.fallbackT), '定稿');
  assert.equal(internals.statusBadgeText('', internals.fallbackT), '');
  const enT = makeTranslator(internals.en);
  assert.equal(internals.statusBadgeText('草稿', enT), 'Draft');
  assert.equal(internals.statusBadgeText('定稿', enT), 'Final');
});

test('产物分组、当前 topic 置顶、排序与裁剪阶段过滤', () => {
  const { config } = loadClientBundle();
  const internals = config.factory(() => createFakeReact().react).__internals;
  const artifacts = [
    { topic: 'zeta', name: 'requirements-zeta.md', stage: 'requirements', designNumber: null },
    { topic: 'alpha', name: 'requirements-alpha.md', stage: 'requirements', designNumber: null },
    { topic: 'demo', name: 'requirements-demo.md', stage: 'requirements', designNumber: null },
    { topic: 'demo', name: 'design-demo-10.md', stage: 'design', designNumber: 10 },
    { topic: 'demo', name: 'design-demo-02.md', stage: 'design', designNumber: 2 },
    { topic: 'demo', name: 'design-demo-01.md', stage: 'design', designNumber: 1 },
    { topic: 'alpha', name: 'design-alpha-01.md', stage: 'design', designNumber: 1 },
    { topic: 'demo', name: 'coding-demo.md', stage: 'coding', designNumber: null },
    { topic: 'demo', name: 'review-demo.md', stage: 'review', designNumber: null },
    { topic: 'demo', name: 'verification-demo.md', stage: 'acceptance', designNumber: null },
  ];
  const fullTrim = { design: true, coding: true, review: true };
  const reqGroups = internals.groupArtifacts(internals.filterArtifacts(artifacts, 'requirements', fullTrim), 'demo');
  assert.deepEqual(plain(reqGroups.map(group => group.topic)), ['demo', 'alpha', 'zeta']);
  assert.equal(reqGroups[0].current, true);
  assert.equal(reqGroups[1].current, false);
  assert.equal(reqGroups[0].items[0].name, 'requirements-demo.md');

  const designGroups = internals.groupArtifacts(internals.filterArtifacts(artifacts, 'design', fullTrim), 'demo');
  assert.deepEqual(plain(designGroups.map(group => group.topic)), ['demo', 'alpha']);
  assert.deepEqual(plain(designGroups[0].items.map(item => item.designNumber)), [1, 2, 10]);

  assert.deepEqual(plain(internals.filterArtifacts(artifacts, 'design', { design: false, coding: true, review: true })), []);
  assert.equal(internals.filterArtifacts(artifacts, 'coding', { design: true, coding: false, review: true }).length, 0);
  assert.equal(internals.filterArtifacts(artifacts, 'review', { design: true, coding: true, review: false }).length, 0);
  assert.equal(internals.filterArtifacts(artifacts, 'requirements', { design: false, coding: false, review: false }).length, 3);
  assert.equal(internals.filterArtifacts(artifacts, 'acceptance', fullTrim).length, 1);
  const noCurrent = internals.groupArtifacts(internals.filterArtifacts(artifacts, 'requirements', fullTrim), 'missing');
  assert.ok(noCurrent.every(group => group.current === false));
  assert.deepEqual(plain(noCurrent.map(group => group.topic)), ['alpha', 'demo', 'zeta']);

  const normalized = internals.normalizeView({
    active: true,
    phase: 'coding',
    topic: 't',
    workflowSeq: 2,
    trim: { design: false, coding: true },
    stages: [
      { id: 'requirements', status: 'completed' },
      { id: 'design', status: 'current' },
      { id: 'coding', status: 'current' },
      { id: 'acceptance', status: 'pending' },
      { id: 'unknown', status: 'current' },
    ],
  });
  assert.deepEqual(plain(normalized.trim), { design: false, coding: true, review: true });
  assert.deepEqual(plain(normalized.stages), [
    { id: 'requirements', status: 'completed' },
    { id: 'coding', status: 'current' },
    { id: 'acceptance', status: 'pending' },
  ]);
  const fallback = internals.normalizeView(undefined);
  assert.equal(fallback.active, false);
  assert.equal(fallback.phase, 'inactive');
  assert.equal(fallback.workflowSeq, 0);
  assert.deepEqual(plain(fallback.stages.map(stage => stage.id)), ['requirements', 'design', 'coding', 'review', 'acceptance']);
  assert.ok(fallback.stages.every(stage => stage.status === 'pending'));
  assert.equal(internals.workflowStatusKind(normalized), 'on');
  assert.equal(internals.workflowStatusKind({ active: false, phase: 'cancelled' }), 'cancelled');
  assert.equal(internals.workflowStatusKind(fallback), 'off');
  assert.equal(internals.phaseText(normalized, internals.fallbackT), '编码中');
  assert.equal(internals.phaseText({ phase: 'cancelled' }, internals.fallbackT), '已取消');
});

test('路径拼接与 DSH 资源地址编码', () => {
  const { config } = loadClientBundle();
  const internals = config.factory(() => createFakeReact().react).__internals;
  assert.equal(internals.joinHostPath('/work', '.engineering-workflow'), '/work/.engineering-workflow');
  assert.equal(internals.joinHostPath('/work/', '.engineering-workflow', 'demo', 'a.md'), '/work/.engineering-workflow/demo/a.md');
  assert.equal(internals.joinHostPath('/', 'x'), '/x');
  assert.equal(internals.joinHostPath('C:\\work', '.engineering-workflow', 'demo'), 'C:\\work\\.engineering-workflow\\demo');
  assert.equal(internals.joinHostPath('C:\\', 'x'), 'C:\\x');
  assert.equal(internals.joinHostPath('', 'a', 'b'), 'a/b');

  assert.equal(
    internals.sessionFileAddress('sess-1', '/work/a b/中文.md'),
    'dsh-resource://file/session/sess-1//work/a%20b/%E4%B8%AD%E6%96%87.md',
  );
  assert.equal(
    internals.sessionFileAddress('s:1', 'C:\\work\\.engineering-workflow\\demo\\a.md'),
    'dsh-resource://file/session/s:1/C:/work/.engineering-workflow/demo/a.md',
  );
  assert.equal(
    internals.sessionFileAddress('sess-1', './relative/path.md'),
    'dsh-resource://file/session/sess-1/relative/path.md',
  );
});

test('异步读取产物索引与内容分页/超限/错误处理', async () => {
  const { config } = loadClientBundle();
  const internals = config.factory(() => createFakeReact().react).__internals;
  const fsSetup = makeWorkspaceFiles({
    '/work/.engineering-workflow': {
      entries: [
        { name: 'demo', type: 'directory' },
        { name: 'empty', type: 'directory' },
        { name: '..', type: 'directory' },
        { name: 'skip.txt', type: 'file' },
      ],
    },
    '/work/.engineering-workflow/demo': {
      entries: [
        { name: 'requirements-demo.md', type: 'file' },
        { name: 'design-demo-01.md', type: 'file' },
        { name: 'nested', type: 'directory' },
        { name: 'image.png', type: 'file' },
      ],
    },
    '/work/.engineering-workflow/empty': { entries: [] },
    '/work/.engineering-workflow/demo/requirements-demo.md': '状态：定稿\n版本：V2',
    '/work/.engineering-workflow/demo/design-demo-01.md': { readError: { code: 'workspace-file/not-text', message: 'not text' } },
  });
  const artifacts = await internals.loadArtifactIndex(fsSetup.api, 'sess-1', '/work');
  assert.equal(artifacts.length, 2);
  const req = artifacts.find(item => item.name === 'requirements-demo.md');
  const design = artifacts.find(item => item.name === 'design-demo-01.md');
  assert.deepEqual(plain(req), {
    topic: 'demo',
    name: 'requirements-demo.md',
    stage: 'requirements',
    designNumber: null,
    path: '/work/.engineering-workflow/demo/requirements-demo.md',
    status: '定稿',
    version: 'V2',
  });
  assert.equal(design.status, null);
  assert.equal(design.version, null);
  assert.equal(design.stage, 'design');
  const metaReads = fsSetup.calls.read.filter(call => call.range && call.range.limit === 40 && call.range.offset === 1);
  assert.equal(metaReads.length, 2);

  const missing = makeWorkspaceFiles({});
  assert.deepEqual(plain(await internals.loadArtifactIndex(missing.api, 'sess-1', '/work')), []);

  const failing = makeWorkspaceFiles({
    '/work/.engineering-workflow': { listError: { code: 'workspace-file/outside-workspace', message: 'denied' } },
  });
  await assert.rejects(() => internals.loadArtifactIndex(failing.api, 'sess-1', '/work'), /denied/);

  const ranges = [];
  const pageResults = [
    { text: 'a\nb', lines: 2, eof: false },
    { text: 'c\nd', lines: 2, eof: false },
    { text: 'e', lines: 1, eof: true },
  ];
  let pageIndex = 0;
  const paged = {
    async read(_sessionId, _location, range) {
      ranges.push({ offset: range.offset, limit: range.limit });
      const page = pageResults[pageIndex];
      pageIndex += 1;
      return { ok: true, value: { ...page, offset: range.offset } };
    },
  };
  const complete = await internals.readAllContent(paged, 'sess-1', '/file.md', undefined);
  assert.equal(complete.text, 'a\nb\nc\nd\ne');
  assert.equal(complete.truncated, false);
  assert.deepEqual(plain(ranges.map(range => range.offset)), [1, 3, 5]);
  assert.deepEqual(plain(ranges.map(range => range.limit)), [5000, 5000, 5000]);

  let linePageCalls = 0;
  const lineCapped = {
    async read() {
      linePageCalls += 1;
      return { ok: true, value: { text: 'line ' + linePageCalls, lines: 5000, eof: false } };
    },
  };
  const lineResult = await internals.readAllContent(lineCapped, 'sess-1', '/big.md', undefined);
  assert.equal(lineResult.truncated, true);
  assert.equal(lineResult.pages, 4);
  assert.equal(linePageCalls, 4);
  assert.ok(lineResult.text.startsWith('line 1'));

  let pageCountCalls = 0;
  const pageCapped = {
    async read(_sessionId, _location, range) {
      pageCountCalls += 1;
      return { ok: true, value: { text: 'p' + pageCountCalls, lines: 1, eof: false, offset: range.offset } };
    },
  };
  const pageResult = await internals.readAllContent(pageCapped, 'sess-1', '/many.md', undefined);
  assert.equal(pageResult.truncated, true);
  assert.equal(pageResult.pages, 40);
  assert.equal(pageCountCalls, 40);

  const readError = {
    async read() {
      return { ok: false, error: { code: 'workspace-file/too-large', message: 'page too large' } };
    },
  };
  await assert.rejects(() => internals.readAllContent(readError, 'sess-1', '/big.md', undefined), /page too large/);
});

test('轻量 Markdown 解析与安全渲染覆盖标题、列表、引用、代码块、分割线、行内代码与粗体', () => {
  const { config } = loadClientBundle();
  const internals = config.factory(() => createFakeReact().react).__internals;
  const fence = TICK + TICK + TICK;
  const markdown = [
    '# 标题',
    '',
    '段落 **加粗** 与 ' + TICK + 'code' + TICK + ' 以及 <script>alert(1)</script>',
    '',
    '- 项一',
    '- 项二 **重点**',
    '',
    '1. 第一',
    '2. 第二',
    '',
    '> 引用 ' + TICK + 'x' + TICK,
    '',
    fence + 'js',
    'const x = 1;',
    fence,
    '',
    '---',
    '',
    '结尾段落',
  ].join('\n');
  const blocks = internals.parseMarkdown(markdown);
  assert.deepEqual(plain(blocks.map(block => block.type)), ['heading', 'paragraph', 'ul', 'ol', 'quote', 'code', 'hr', 'paragraph']);
  assert.equal(blocks[0].level, 1);
  assert.equal(blocks[0].text, '标题');
  assert.equal(blocks[5].lang, 'js');
  assert.equal(blocks[5].text, 'const x = 1;');
  assert.deepEqual(plain(blocks[2].items), ['项一', '项二 **重点**']);

  const tokens = internals.parseInlineTokens('a **b** ' + TICK + 'c' + TICK);
  assert.deepEqual(plain(tokens.map(token => token.type)), ['text', 'strong', 'text', 'code']);
  assert.equal(tokens[1].text, 'b');
  assert.equal(tokens[3].text, 'c');

  const rendered = internals.renderMarkdown(markdown);
  const nodes = flatten(rendered);
  assert.ok(nodes.some(node => node.type === 'h1' && textContent(node) === '标题'));
  assert.ok(nodes.some(node => node.type === 'p'));
  assert.ok(nodes.some(node => node.type === 'ul'));
  assert.ok(nodes.some(node => node.type === 'ol'));
  assert.ok(nodes.some(node => node.type === 'blockquote'));
  assert.ok(nodes.some(node => node.type === 'pre'));
  assert.ok(nodes.some(node => node.type === 'code' && textContent(node) === 'const x = 1;'));
  assert.ok(nodes.some(node => node.type === 'hr'));
  assert.ok(nodes.some(node => node.type === 'strong' && textContent(node) === '加粗'));
  assert.ok(nodes.some(node => node.type === 'strong' && textContent(node) === '重点'));
  assert.ok(nodes.some(node => node.type === 'code' && textContent(node) === 'x'));
  const allText = textContent(rendered);
  assert.ok(allText.includes('<script>alert(1)</script>'));
  assert.ok(!nodes.some(node => node && typeof node === 'object' && node.type === 'script'));
  assert.ok(!nodes.some(node => node && typeof node === 'object' && node.props && Object.prototype.hasOwnProperty.call(node.props, 'dangerouslySetInnerHTML')));
  const unclosed = internals.parseMarkdown(fence + '\nno close');
  assert.equal(unclosed[0].type, 'code');
  assert.equal(unclosed[0].text, 'no close');
});

test('轻量 Markdown 支持 GFM 表格、对齐与单元格内行内格式', () => {
  const { config } = loadClientBundle();
  const internals = config.factory(() => createFakeReact().react).__internals;
  const markdown = [
    '| 列A | 列B | 列C |',
    '| --- | :---: | ---: |',
    '| 值1 | **粗体** | ' + TICK + 'on|off' + TICK + ' |',
    '| 值2 | a\\|b |  |',
    '',
    '结尾段落',
  ].join('\n');
  const blocks = internals.parseMarkdown(markdown);
  assert.equal(blocks[0].type, 'table');
  assert.equal(blocks[0].header.length, 3);
  assert.equal(blocks[0].header[0], '列A');
  assert.deepEqual(plain(blocks[0].align), [null, 'center', 'right']);
  assert.equal(blocks[0].rows.length, 2);
  assert.equal(blocks[0].rows[0][2], TICK + 'on|off' + TICK);
  assert.equal(blocks[0].rows[1][1], 'a|b');
  assert.equal(blocks[0].rows[1][2], '');
  assert.equal(blocks[1].type, 'paragraph');

  const rendered = internals.renderMarkdown(markdown);
  const nodes = flatten(rendered);
  assert.ok(nodes.some(node => node.type === 'table' && hasClass(node, 'ewfg-md-table')));
  assert.ok(nodes.some(node => node.type === 'div' && hasClass(node, 'ewfg-md-table-wrap')));
  const headers = nodes.filter(node => node.type === 'th');
  assert.equal(headers.length, 3);
  assert.deepEqual(plain(headers.map(textContent)), ['列A', '列B', '列C']);
  assert.equal(headers[1].props.style.textAlign, 'center');
  assert.equal(headers[2].props.style.textAlign, 'right');
  const cells = nodes.filter(node => node.type === 'td');
  assert.equal(cells.length, 6);
  assert.deepEqual(plain(cells.map(textContent)), ['值1', '粗体', 'on|off', '值2', 'a|b', '']);
  assert.ok(nodes.some(node => node.type === 'strong' && textContent(node) === '粗体'));
  assert.ok(nodes.some(node => node.type === 'code' && textContent(node) === 'on|off'));

  // 单元格内容转义为文本节点，不生成脚本节点
  const unsafe = internals.renderMarkdown('| 列 |\n| --- |\n| <script>x</script> |');
  const unsafeNodes = flatten(unsafe);
  assert.ok(!unsafeNodes.some(node => node && typeof node === 'object' && node.type === 'script'));
  assert.ok(textContent(unsafe).includes('<script>x</script>'));
});
function setupSettings(options = {}) {
  const { config, sandbox } = loadClientBundle();
  const fakeReact = createFakeReact();
  const plugin = config.factory(() => fakeReact.react);
  const form = Object.prototype.hasOwnProperty.call(options, 'configForm')
    ? options.configForm
    : createFakeConfigForm(options.form || {});
  const { ctx, calls } = createFakeContext({ ...options, configForm: form });
  plugin.apply(ctx);
  const slot = calls.slots.find(entry => entry.definition.name === 'settings.section');
  const injected = slot.definition.inject();
  const state = { lang: options.lang || 'zh' };
  function render(extra = {}) {
    const props = {
      t: makeTranslator(calls.locale.catalog[state.lang]),
      ...injected,
      ...(options.props || {}),
      ...extra,
    };
    fakeReact.beginRender();
    const tree = slot.component(props);
    fakeReact.flushEffects();
    return flatten(tree);
  }
  return { config, sandbox, fakeReact, plugin, ctx, calls, slot, injected, form, state, render };
}

test('DSH Settings 工程化设置分区注册、渲染配置字段并处理加载/不可用/只读状态', () => {
  const env = setupSettings();
  assert.equal(env.slot.definition.name, 'settings.section');
  assert.equal(env.slot.definition.id, 'engineering-workflow');
  assert.equal(env.slot.definition.order, 30);
  assert.equal(env.slot.definition.locale, 'engineering-workflow-gate');
  assert.equal(env.slot.definition.label(), '工程化设置');
  assert.deepEqual(env.calls.configFormGet, ['engineering-workflow-gate']);
  assert.deepEqual(Object.keys(env.injected), ['configForm']);

  let nodes = env.render();
  const css = String(findNode(nodes, node => node.type === 'style').children[0]);
  assert.ok(css.includes('.ewfg-settings-warn'));
  assert.ok(css.includes('--dsw-alias-state-warn-label,#b45309'));
  assert.ok(!css.includes('.ewfg-settings-red-hint'));
  assert.ok(textContent(nodes).includes('工程化设置'));
  assert.ok(textContent(nodes).includes('启用提问卡超时机制'));
  const warn = findNode(nodes, node => hasClass(node, 'ewfg-settings-warn'));
  assert.ok(warn);
  assert.equal(warn.props.role, 'note');
  assert.ok(textContent(warn).includes('仅支持 DSH 官方提问卡'));
  assert.ok(textContent(warn).includes('不支持为 Deep PTC 等除官方提问卡以外的提问卡配置超时时间'));
  assert.ok(!textContent(nodes).includes('检测到 deep-ptc'));
  const toggle = findNode(nodes, node => node.props && node.props['data-setting'] === 'timeoutEnabled');
  assert.equal(toggle.props.role, 'switch');
  assert.equal(toggle.props['aria-checked'], false);
  const seconds = findNode(nodes, node => node.props && node.props['data-setting'] === 'timeoutSeconds');
  assert.equal(seconds.props.value, '120');
  const behavior = findNode(nodes, node => node.props && node.props['data-setting'] === 'timeoutBehavior');
  assert.equal(behavior.props.value, 'recommend');
  const optionTexts = findAllNodes(nodes, node => node.type === 'option').map(textContent);
  assert.deepEqual(optionTexts, ['pending（官方 timed 语义）', 'recommend（超时按推荐执行）']);
  const save = findNode(nodes, node => hasClass(node, 'ewfg-settings-save'));
  assert.equal(save.props.disabled, false);
  assert.equal(textContent(save), '保存');

  const enNodes = env.render({ t: makeTranslator(env.calls.locale.catalog.en) });
  assert.ok(textContent(enNodes).includes('Enable question-card timeout'));
  assert.ok(textContent(enNodes).includes('official question card'));
  assert.equal(env.slot.definition.label() === '工程化设置', true);

  const loadingEnv = setupSettings({ form: { status: 'loading' } });
  const loadingNodes = loadingEnv.render();
  assert.ok(textContent(loadingNodes).includes('加载中'));
  assert.ok(findNode(loadingNodes, node => hasClass(node, 'ewfg-settings-warn')));
  assert.equal(findNode(loadingNodes, node => hasClass(node, 'ewfg-settings-save')), undefined);

  const unavailableEnv = setupSettings({ form: { status: 'unavailable' } });
  assert.ok(textContent(unavailableEnv.render()).includes('配置服务暂不可用'));
  const nullFormEnv = setupSettings({ configForm: null });
  assert.ok(textContent(nullFormEnv.render()).includes('配置服务暂不可用'));

  const readonlyEnv = setupSettings({ form: { writable: false } });
  const readonlyNodes = readonlyEnv.render();
  assert.ok(textContent(readonlyNodes).includes('只读'));
  assert.equal(findNode(readonlyNodes, node => node.props && node.props['data-setting'] === 'timeoutEnabled').props.disabled, true);
  assert.equal(findNode(readonlyNodes, node => node.props && node.props['data-setting'] === 'timeoutSeconds').props.disabled, true);
  assert.equal(findNode(readonlyNodes, node => node.props && node.props['data-setting'] === 'timeoutBehavior').props.disabled, true);
  assert.equal(findNode(readonlyNodes, node => hasClass(node, 'ewfg-settings-save')).props.disabled, true);
});

test('设置页校验超时秒数，保存调用 mutate 并处理保存中/失败状态', async () => {
  const env = setupSettings();
  let nodes = env.render();
  const badValues = ['0', '301', 'abc', '1.5', ''];
  for (const bad of badValues) {
    findNode(nodes, node => node.props && node.props['data-setting'] === 'timeoutSeconds').props.onChange({ target: { value: bad } });
    nodes = env.render();
    findNode(nodes, node => hasClass(node, 'ewfg-settings-save')).props.onClick();
    nodes = env.render();
    const error = findNode(nodes, node => hasClass(node, 'ewfg-settings-field-error'));
    assert.ok(error, 'invalid seconds must show field error: ' + bad);
    assert.equal(error.props.role, 'alert');
    assert.ok(textContent(error).includes('1–300'));
    assert.equal(env.form.calls.mutate.length, 0);
  }

  findNode(nodes, node => node.props && node.props['data-setting'] === 'timeoutSeconds').props.onChange({ target: { value: '45' } });
  nodes = env.render();
  findNode(nodes, node => node.props && node.props['data-setting'] === 'timeoutBehavior').props.onChange({ target: { value: 'pending' } });
  nodes = env.render();
  findNode(nodes, node => hasClass(node, 'ewfg-settings-save')).props.onClick();
  await settle();
  nodes = env.render();
  assert.deepEqual(plain(env.form.calls.mutate[0]), {
    ops: [
      { op: 'set', path: ['timeoutEnabled'], value: false },
      { op: 'set', path: ['timeoutSeconds'], value: 45 },
      { op: 'set', path: ['timeoutBehavior'], value: 'pending' },
    ],
    revision: 'rev-1',
  });
  assert.equal(env.calls.execute.length, 0);
  assert.equal(findNode(nodes, node => hasClass(node, 'ewfg-settings-field-error')), undefined);
  assert.equal(findNode(nodes, node => hasClass(node, 'ewfg-settings-save')).props.disabled, false);

  let releaseMutate;
  const deferredEnv = setupSettings({ form: { deferred(control) { releaseMutate = control; } } });
  let deferredNodes = deferredEnv.render();
  findNode(deferredNodes, node => hasClass(node, 'ewfg-settings-save')).props.onClick();
  await settle();
  deferredNodes = deferredEnv.render();
  const savingButton = findNode(deferredNodes, node => hasClass(node, 'ewfg-settings-save'));
  assert.equal(savingButton.props.disabled, true);
  assert.equal(textContent(savingButton), '保存中…');
  assert.equal(findNode(deferredNodes, node => node.props && node.props['data-setting'] === 'timeoutEnabled').props.disabled, true);
  releaseMutate.resolve(true);
  await settle();
  deferredNodes = deferredEnv.render();
  assert.equal(textContent(findNode(deferredNodes, node => hasClass(node, 'ewfg-settings-save'))), '保存');

  const falseEnv = setupSettings({ form: { mutateFalse: true } });
  let falseNodes = falseEnv.render();
  findNode(falseNodes, node => hasClass(node, 'ewfg-settings-save')).props.onClick();
  await settle();
  falseNodes = falseEnv.render();
  const rejectError = findNode(falseNodes, node => hasClass(node, 'ewfg-settings-save-error'));
  assert.ok(rejectError);
  assert.equal(rejectError.props.role, 'alert');
  assert.equal(textContent(rejectError), '保存失败：配置写入被拒绝');
  assert.equal(findNode(falseNodes, node => hasClass(node, 'ewfg-settings-save')).props.disabled, false);

  const throwEnv = setupSettings({ form: { mutateThrows: true } });
  let throwNodes = throwEnv.render();
  findNode(throwNodes, node => hasClass(node, 'ewfg-settings-save')).props.onClick();
  await settle();
  throwNodes = throwEnv.render();
  assert.ok(textContent(findNode(throwNodes, node => hasClass(node, 'ewfg-settings-save-error'))).includes('保存失败：mutate failed'));
});

test('设置页保存超时配置不调用远程命令，始终显示黄色限制提示', async () => {
  const env = setupSettings({
    execute: async () => ({ ok: true, value: { commandId: 'cmd', result: { kind: 'error', text: 'remote command must not be called' } } }),
  });
  let nodes = env.render();
  findNode(nodes, node => node.props && node.props['data-setting'] === 'timeoutEnabled').props.onClick();
  nodes = env.render();
  assert.equal(findNode(nodes, node => node.props && node.props['data-setting'] === 'timeoutEnabled').props['aria-checked'], true);
  findNode(nodes, node => hasClass(node, 'ewfg-settings-save')).props.onClick();
  await settle();
  nodes = env.render();
  assert.equal(env.calls.execute.length, 0);
  assert.equal(env.form.calls.mutate.length, 1);
  assert.equal(env.form.calls.mutate[0].ops[0].value, true);
  assert.equal(findNode(nodes, node => hasClass(node, 'ewfg-settings-red-hint')), undefined);
  const warn = findNode(nodes, node => hasClass(node, 'ewfg-settings-warn'));
  assert.ok(warn);
  assert.ok(textContent(warn).includes('仅支持 DSH 官方提问卡'));

  // 已开启状态下保存其他字段：同样不触发远程命令，黄色提示保持显示
  findNode(nodes, node => node.props && node.props['data-setting'] === 'timeoutSeconds').props.onChange({ target: { value: '90' } });
  nodes = env.render();
  findNode(nodes, node => hasClass(node, 'ewfg-settings-save')).props.onClick();
  await settle();
  nodes = env.render();
  assert.equal(env.calls.execute.length, 0);
  assert.equal(env.form.calls.mutate.length, 2);
  assert.equal(env.form.calls.mutate[1].ops[1].value, 90);
  assert.ok(findNode(nodes, node => hasClass(node, 'ewfg-settings-warn')));

  // 关闭超时机制：不触发远程命令，提示仍显示
  findNode(nodes, node => node.props && node.props['data-setting'] === 'timeoutEnabled').props.onClick();
  nodes = env.render();
  findNode(nodes, node => hasClass(node, 'ewfg-settings-save')).props.onClick();
  await settle();
  nodes = env.render();
  assert.equal(env.calls.execute.length, 0);
  assert.equal(env.form.calls.mutate.length, 3);
  assert.ok(findNode(nodes, node => hasClass(node, 'ewfg-settings-warn')));
  assert.equal(findNode(nodes, node => hasClass(node, 'ewfg-settings-red-hint')), undefined);
});

test('设置页订阅表单快照、保留用户草稿并在卸载时取消订阅', () => {
  const env = setupSettings({ form: { status: 'loading' } });
  let nodes = env.render();
  assert.equal(env.form.calls.subscribe, 1);
  assert.ok(textContent(nodes).includes('加载中'));
  env.form.emit({ status: 'ready', value: { timeoutEnabled: false, timeoutSeconds: 120, timeoutBehavior: 'recommend' } });
  nodes = env.render();
  assert.ok(textContent(nodes).includes('启用提问卡超时机制'));

  findNode(nodes, node => node.props && node.props['data-setting'] === 'timeoutSeconds').props.onChange({ target: { value: '77' } });
  nodes = env.render();
  env.form.emit({ value: { timeoutEnabled: false, timeoutSeconds: 120, timeoutBehavior: 'recommend' } });
  nodes = env.render();
  assert.equal(findNode(nodes, node => node.props && node.props['data-setting'] === 'timeoutSeconds').props.value, '77');

  const followEnv = setupSettings();
  let followNodes = followEnv.render();
  followEnv.form.emit({ value: { timeoutEnabled: true, timeoutSeconds: 200, timeoutBehavior: 'pending' } });
  followNodes = followEnv.render();
  assert.equal(findNode(followNodes, node => node.props && node.props['data-setting'] === 'timeoutSeconds').props.value, '200');
  assert.equal(findNode(followNodes, node => node.props && node.props['data-setting'] === 'timeoutEnabled').props['aria-checked'], true);
  assert.equal(findNode(followNodes, node => node.props && node.props['data-setting'] === 'timeoutBehavior').props.value, 'pending');

  env.fakeReact.unmount();
  assert.equal(env.form.calls.unsubscribe, 1);
  followEnv.fakeReact.unmount();
  assert.equal(followEnv.form.calls.unsubscribe, 1);
});

test('设置辅助函数校验超时秒数并归一化已保存配置', () => {
  const { config } = loadClientBundle();
  const internals = config.factory(() => createFakeReact().react).__internals;
  assert.equal(internals.parseTimeoutSecondsInput('120'), 120);
  assert.equal(internals.parseTimeoutSecondsInput(' 30 '), 30);
  assert.equal(internals.parseTimeoutSecondsInput(300), 300);
  assert.equal(internals.parseTimeoutSecondsInput(1), 1);
  assert.equal(internals.parseTimeoutSecondsInput('0'), null);
  assert.equal(internals.parseTimeoutSecondsInput('301'), null);
  assert.equal(internals.parseTimeoutSecondsInput('1.5'), null);
  assert.equal(internals.parseTimeoutSecondsInput('abc'), null);
  assert.equal(internals.parseTimeoutSecondsInput(''), null);
  assert.equal(internals.parseTimeoutSecondsInput(true), null);
  assert.equal(internals.parseTimeoutSecondsInput(-5), null);
  assert.deepEqual(plain(internals.normalizeSavedSettings(undefined)), { timeoutEnabled: false, timeoutSeconds: 120, timeoutBehavior: 'recommend' });
  assert.deepEqual(plain(internals.normalizeSavedSettings({ timeoutEnabled: true, timeoutSeconds: 999, timeoutBehavior: 'bad' })), { timeoutEnabled: true, timeoutSeconds: 120, timeoutBehavior: 'recommend' });
  assert.deepEqual(plain(internals.normalizeSavedSettings({ timeoutEnabled: false, timeoutSeconds: 45, timeoutBehavior: 'pending' })), { timeoutEnabled: false, timeoutSeconds: 45, timeoutBehavior: 'pending' });
  assert.equal(internals.isDeepPtcCheckResult, undefined);
  assert.equal(internals.DEEP_PTC_CHECK_RESULT, undefined);
});

test('package.json 版本、客户端注入清单与脚本保持有效', () => {
  const pkg = JSON.parse(fs.readFileSync(PACKAGE_FILE, 'utf8'));
  assert.equal(pkg.name, 'dsh-engineering-workflow-gate');
  assert.equal(pkg.version, '0.4.0');
  assert.equal(pkg.type, 'module');
  assert.equal(pkg.main, 'index.js');
  assert.equal(pkg.exports['./client'], './client.js');
  assert.equal(pkg.dsh.bundle.patch, './cordis.patch.yml');
  assert.equal(pkg.dsh.client.platform, 'web');
  assert.equal(pkg.dsh.client.immediately, true);
  assert.deepEqual(pkg.dsh.client.inject, [
    '@deepseek-ai/dsh-client-ui-conversation',
    '@deepseek-ai/dsh-client-locale',
    '@deepseek-ai/dsh-api-remotes',
    '@deepseek-ai/dsh-client-ui-sidebar-right',
    '@deepseek-ai/dsh-client-ui-settings',
  ]);
  assert.equal(typeof pkg.scripts.test, 'string');
  assert.ok(pkg.files.includes('client.js'));
  assert.ok(pkg.files.includes('lib'));
  assert.ok(pkg.files.includes('tests'));
});

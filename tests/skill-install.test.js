import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  bundledSkillPath, ensureWorkflowSkill, findInstalledSkill, resolveAgentsHome, resolveDshHome, skillCandidates,
} from '../lib/skill-install.js';
import { apply } from '../index.js';

function makeRoot(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function envFor(root) {
  return { DSH_HOME: path.join(root, 'dsh'), DSH_AGENTS_HOME: path.join(root, 'agents') };
}

test('缺失技能时写入内附 SKILL.md 到 $DSH_HOME/skills', () => {
  const root = makeRoot('ewf-skill-');
  try {
    const env = envFor(root);
    const result = ensureWorkflowSkill({ env, home: root });
    assert.equal(result.status, 'installed');
    assert.equal(result.path, path.join(root, 'dsh', 'skills', 'engineering-workflow', 'SKILL.md'));
    const installed = fs.readFileSync(result.path, 'utf8');
    const bundled = fs.readFileSync(bundledSkillPath(), 'utf8');
    assert.equal(installed, bundled);
    assert.match(installed, /name: engineering-workflow/);
    assert.equal(findInstalledSkill({ env, home: root }), result.path);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('技能已存在时不覆盖已有内容', () => {
  const root = makeRoot('ewf-skill-existing-');
  try {
    const env = envFor(root);
    const existing = path.join(root, 'dsh', 'skills', 'engineering-workflow', 'SKILL.md');
    fs.mkdirSync(path.dirname(existing), { recursive: true });
    fs.writeFileSync(existing, '# user customized skill\n', 'utf8');
    const result = ensureWorkflowSkill({ env, home: root });
    assert.equal(result.status, 'exists');
    assert.equal(result.path, existing);
    assert.equal(fs.readFileSync(existing, 'utf8'), '# user customized skill\n');
    assert.equal(fs.existsSync(path.join(root, 'dsh', 'skills', 'engineering-workflow.md')), false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('仅在 ~/.agents 根存在时视为已安装且不写入 DSH 根', () => {
  const root = makeRoot('ewf-skill-agents-');
  try {
    const env = envFor(root);
    const existing = path.join(root, 'agents', 'skills', 'engineering-workflow', 'SKILL.md');
    fs.mkdirSync(path.dirname(existing), { recursive: true });
    fs.writeFileSync(existing, 'agents skill', 'utf8');
    const result = ensureWorkflowSkill({ env, home: root });
    assert.equal(result.status, 'exists');
    assert.equal(result.path, existing);
    assert.equal(fs.existsSync(path.join(root, 'dsh', 'skills', 'engineering-workflow', 'SKILL.md')), false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('支持扁平 engineering-workflow.md 技能文件检测', () => {
  const root = makeRoot('ewf-skill-flat-');
  try {
    const env = envFor(root);
    const existing = path.join(root, 'dsh', 'skills', 'engineering-workflow.md');
    fs.mkdirSync(path.dirname(existing), { recursive: true });
    fs.writeFileSync(existing, 'flat skill', 'utf8');
    const result = ensureWorkflowSkill({ env, home: root });
    assert.equal(result.status, 'exists');
    assert.equal(result.path, existing);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('环境变量缺省时回退到 home 下 .dsh 与 .agents，并展开 ~ 路径', () => {
  const root = makeRoot('ewf-skill-home-');
  try {
    assert.equal(resolveDshHome({}, root), path.join(root, '.dsh'));
    assert.equal(resolveAgentsHome({}, root), path.join(root, '.agents'));
    assert.equal(resolveDshHome({ DSH_HOME: '~/custom-dsh' }, root), path.join(root, 'custom-dsh'));
    const candidates = skillCandidates({ env: {}, home: root });
    assert.equal(candidates.length, 4);
    assert.ok(candidates.includes(path.join(root, '.dsh', 'skills', 'engineering-workflow', 'SKILL.md')));
    assert.ok(candidates.includes(path.join(root, '.agents', 'skills', 'engineering-workflow.md')));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

function createFakeCtx(warnings) {
  const definitions = [];
  return {
    ctx: {
      logger: { info() {}, warn(...args) { warnings.push(args); } },
      sessionProjections: {
        async register(definition) {
          definitions.push(definition);
          return { dispose() {}, stateOf() { return undefined; } };
        },
      },
      tools: {
        register(definition) { definitions.push(definition); return () => {}; },
        guard() { return () => {}; },
      },
      commands: {
        register(definition) { definitions.push(definition); return () => {}; },
      },
      skills: {
        async get() { return undefined; },
      },
      on() { return () => {}; },
      effect(fn) { const dispose = fn(); if (typeof dispose === 'function') dispose(); },
    },
    definitions,
  };
}

test('apply 检测到技能缺失时自动安装，且继续注册投影/工具/守卫', async () => {
  const root = makeRoot('ewf-skill-apply-');
  const savedDsh = process.env.DSH_HOME;
  const savedAgents = process.env.DSH_AGENTS_HOME;
  process.env.DSH_HOME = path.join(root, 'dsh');
  process.env.DSH_AGENTS_HOME = path.join(root, 'agents');
  try {
    const warnings = [];
    const { ctx, definitions } = createFakeCtx(warnings);
    await apply(ctx);
    const target = path.join(root, 'dsh', 'skills', 'engineering-workflow', 'SKILL.md');
    assert.equal(fs.existsSync(target), true);
    assert.equal(fs.readFileSync(target, 'utf8'), fs.readFileSync(bundledSkillPath(), 'utf8'));
    assert.equal(definitions.length, 3);
    assert.equal(warnings.length, 0);
  } finally {
    if (savedDsh === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = savedDsh;
    if (savedAgents === undefined) delete process.env.DSH_AGENTS_HOME; else process.env.DSH_AGENTS_HOME = savedAgents;
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('apply 自动安装技能失败只记录警告，不阻断插件注册', async () => {
  const root = makeRoot('ewf-skill-fail-');
  const savedDsh = process.env.DSH_HOME;
  const savedAgents = process.env.DSH_AGENTS_HOME;
  try {
    // 让 $DSH_HOME/skills 成为普通文件，写入子目录必然失败。
    fs.mkdirSync(path.join(root, 'dsh'), { recursive: true });
    fs.writeFileSync(path.join(root, 'dsh', 'skills'), 'blocker', 'utf8');
    process.env.DSH_HOME = path.join(root, 'dsh');
    process.env.DSH_AGENTS_HOME = path.join(root, 'agents');
    const warnings = [];
    const { ctx, definitions } = createFakeCtx(warnings);
    await apply(ctx);
    assert.equal(definitions.length, 3);
    assert.equal(warnings.length, 1);
    assert.match(String(warnings[0][0]), /unable to install bundled engineering-workflow skill/);
  } finally {
    if (savedDsh === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = savedDsh;
    if (savedAgents === undefined) delete process.env.DSH_AGENTS_HOME; else process.env.DSH_AGENTS_HOME = savedAgents;
    fs.rmSync(root, { recursive: true, force: true });
  }
});

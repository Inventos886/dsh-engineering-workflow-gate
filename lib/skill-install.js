// 插件内附 engineering-workflow 技能：启动时检测用户技能根目录，缺失则自动安装。
// 只用 node: 内置模块；检测到任意用户技能根目录已有该技能时不覆盖。

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const BUNDLED_SKILL_NAME = 'engineering-workflow';
const BUNDLED_SKILL_FILE = fileURLToPath(new URL('../skill/SKILL.md', import.meta.url));

function nonEmpty(value) {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
}

function expandHome(value, home) {
  if (value === '~') return home;
  if (value.startsWith('~/') || value.startsWith('~\\')) return path.join(home, value.slice(2));
  return value;
}

/** 解析 DSH 用户数据根目录：$DSH_HOME 或 ~/.dsh（与 DSH dsh-home-paths 规则一致）。 */
export function resolveDshHome(env = process.env, home = os.homedir()) {
  const configured = nonEmpty(env.DSH_HOME);
  return path.resolve(configured === undefined ? path.join(home, '.dsh') : expandHome(configured, home));
}

/** 解析共享 agent 配置根目录：$DSH_AGENTS_HOME 或 ~/.agents。 */
export function resolveAgentsHome(env = process.env, home = os.homedir()) {
  const configured = nonEmpty(env.DSH_AGENTS_HOME);
  return path.resolve(configured === undefined ? path.join(home, '.agents') : expandHome(configured, home));
}

/** 插件包内附带的 SKILL.md 路径。 */
export function bundledSkillPath() {
  return BUNDLED_SKILL_FILE;
}

/** 候选技能文件：DSH 用户根与 ~/.agents 根下的目录包 SKILL.md 和同名扁平 .md。 */
export function skillCandidates(options = {}) {
  const env = options.env ?? process.env;
  const home = options.home ?? os.homedir();
  const roots = [resolveDshHome(env, home), resolveAgentsHome(env, home)];
  return roots.flatMap(root => [
    path.join(root, 'skills', BUNDLED_SKILL_NAME, 'SKILL.md'),
    path.join(root, 'skills', `${BUNDLED_SKILL_NAME}.md`),
  ]);
}

/** 检测技能是否已安装：返回已存在的候选文件路径，未找到返回 undefined。 */
export function findInstalledSkill(options = {}) {
  const exists = options.existsSync ?? fs.existsSync;
  for (const candidate of skillCandidates(options)) {
    try { if (exists(candidate)) return candidate; } catch { /* 单个根目录不可读则继续检查其他根 */ }
  }
  return undefined;
}

/**
 * 确保 engineering-workflow 技能已安装。
 * 已存在（无论 DSH 用户根或 ~/.agents 根）时原样返回，不覆盖用户自定义内容；
 * 不存在时把插件内附的 skill/SKILL.md 写入 $DSH_HOME/skills/engineering-workflow/SKILL.md。
 * @returns {{ status: 'exists' | 'installed', path: string }}
 */
export function ensureWorkflowSkill(options = {}) {
  const existing = findInstalledSkill(options);
  if (existing !== undefined) return { status: 'exists', path: existing };
  const env = options.env ?? process.env;
  const home = options.home ?? os.homedir();
  const target = path.join(resolveDshHome(env, home), 'skills', BUNDLED_SKILL_NAME, 'SKILL.md');
  const bundled = options.bundledPath ?? bundledSkillPath();
  const mkdirSync = options.mkdirSync ?? fs.mkdirSync;
  const copyFileSync = options.copyFileSync ?? fs.copyFileSync;
  mkdirSync(path.dirname(target), { recursive: true });
  copyFileSync(bundled, target);
  return { status: 'installed', path: target };
}

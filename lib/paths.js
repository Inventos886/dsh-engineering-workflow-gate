// cwd 解析、topic 校验与工作流文档目录归属判断。
// 纯函数：只依赖 node:path 与 process.cwd()，不读写文件系统。

import path from 'node:path';

export const WORKFLOW_ROOT = '.engineering-workflow';

// topic：1–48 位字母 / 数字 / 中文 / . _ -
const TOPIC_PATTERN = /^[A-Za-z0-9\p{Script=Han}._-]{1,48}$/u;

/** 判断 topic 是否合法：1–48 位字母/数字/中文/._-，且不能是 . 或 ..。 */
export function isValidTopic(topic) {
  if (typeof topic !== 'string') return false;
  if (topic === '.' || topic === '..') return false;
  return TOPIC_PATTERN.test(topic);
}

/** 取会话工作目录：session.header.cwd，缺失时回退到 process.cwd()。 */
export function resolveCwd(session) {
  const cwd = session?.header?.cwd;
  return typeof cwd === 'string' && cwd.trim() !== '' ? cwd : process.cwd();
}

/** 工作流文档目录：<cwd>/.engineering-workflow/<topic>/。 */
export function workflowDir(cwd, topic) {
  return path.resolve(cwd, WORKFLOW_ROOT, topic);
}

/** 按标准 path.resolve 规则把相对路径规范化为绝对路径（折叠 .. 与 .）。 */
export function normalizeTargetPath(cwd, filePath) {
  return path.resolve(cwd, filePath);
}

/** 目标是否位于目录内（含目录本身）；越界或为 .. 时返回 false。 */
export function isInsideDirectory(directory, target) {
  const rel = path.relative(directory, target);
  if (rel === '') return true;
  if (path.isAbsolute(rel)) return false;
  return rel !== '..' && !rel.startsWith(`..${path.sep}`);
}

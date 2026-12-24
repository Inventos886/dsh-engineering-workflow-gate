import { ASK_TOOL_DEEP_PTC, ASK_TOOL_NATIVE } from './state.js';

/**
 * 用公开的 ctx.tools.get(name, agent) 判断当前作用域可用提问工具。
 * ask_user 优先，缺失时降级 ask_user_question；异常、缺少 agent 或两者都不可用时回退 ask_user。
 */
export function resolveAskTool(tools, agent) {
  try {
    if (agent !== undefined && tools !== undefined && tools !== null && typeof tools.get === 'function') {
      if (tools.get(ASK_TOOL_DEEP_PTC, agent) !== undefined) return ASK_TOOL_DEEP_PTC;
      if (tools.get(ASK_TOOL_NATIVE, agent) !== undefined) return ASK_TOOL_NATIVE;
    }
  } catch {
    return ASK_TOOL_DEEP_PTC;
  }
  return ASK_TOOL_DEEP_PTC;
}

export function makeAskToolFor(tools) {
  return agent => resolveAskTool(tools, agent);
}

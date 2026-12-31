import { ASK_TOOL_DEEP_PTC, ASK_TOOL_NATIVE } from './state.js';

/**
 * 用公开的 ctx.tools.get(name, agent) 判断当前作用域可用提问工具。
 * 默认 ask_user 优先，缺失时降级 ask_user_question；
 * options.preferNative 为 true（超时机制开启）时优先 ask_user_question，缺失时回退 ask_user。
 * 异常、缺少 agent 或两者都不可用时回退 ask_user。
 */
export function resolveAskTool(tools, agent, options = {}) {
  try {
    if (agent !== undefined && tools !== undefined && tools !== null && typeof tools.get === 'function') {
      if (options?.preferNative === true) {
        if (tools.get(ASK_TOOL_NATIVE, agent) !== undefined) return ASK_TOOL_NATIVE;
        if (tools.get(ASK_TOOL_DEEP_PTC, agent) !== undefined) return ASK_TOOL_DEEP_PTC;
      } else {
        if (tools.get(ASK_TOOL_DEEP_PTC, agent) !== undefined) return ASK_TOOL_DEEP_PTC;
        if (tools.get(ASK_TOOL_NATIVE, agent) !== undefined) return ASK_TOOL_NATIVE;
      }
    }
  } catch {
    return ASK_TOOL_DEEP_PTC;
  }
  return ASK_TOOL_DEEP_PTC;
}

export function makeAskToolFor(tools, preferNative = false) {
  const resolvePreferNative = () => {
    try {
      if (typeof preferNative === 'function') return preferNative() === true;
      return preferNative === true;
    } catch {
      return false;
    }
  };
  return agent => resolveAskTool(tools, agent, { preferNative: resolvePreferNative() });
}

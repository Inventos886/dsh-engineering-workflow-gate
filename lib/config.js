// 零依赖的 DSH Settings 兼容配置：提问卡超时开关、秒数与超时行为。
// 不导入 DSH 内部包与 schemastery，按 schemastery 风格描述字段并提供 ~standard 校验。

const VOLATILE_WRITE = Symbol.for('cosmokit.volatile.write');

export const TIMEOUT_BEHAVIORS = Object.freeze(['pending', 'recommend']);
export const TIMEOUT_SECONDS_MIN = 1;
export const TIMEOUT_SECONDS_MAX = 300;

export const DEFAULT_TIMEOUT_CONFIG = Object.freeze({
  timeoutEnabled: false,
  timeoutSeconds: 120,
  timeoutBehavior: 'recommend',
});

const DESCRIPTION = '工程化工作流提问卡超时机制配置';
const FIELD_DESCRIPTIONS = Object.freeze({
  timeoutEnabled: '启用提问卡超时机制：优先使用 DSH 原生 timed ask_user_question，并在超时后按配置行为处理',
  timeoutSeconds: '提问卡超时秒数（1–300，默认 120）；原生 ask_user_question 调用必须传入相同的 timeout',
  timeoutBehavior: '超时行为：pending（超时返回 pending，保留待确认卡并支持晚答）或 recommend（超时按推荐答案自动执行）',
});

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isValidTimeoutSeconds(value) {
  return Number.isSafeInteger(value) && value >= TIMEOUT_SECONDS_MIN && value <= TIMEOUT_SECONDS_MAX;
}

function isValidTimeoutBehavior(value) {
  return value === 'pending' || value === 'recommend';
}

/** 纯函数校验并归一化超时配置；缺省字段使用默认值，非法值抛出中文错误。 */
export function normalizeTimeoutConfig(raw) {
  let input = raw;
  if (input === undefined || input === null) input = {};
  if (!isPlainObject(input)) throw new Error('工程化配置必须是对象');
  const timeoutEnabled = input.timeoutEnabled === undefined ? DEFAULT_TIMEOUT_CONFIG.timeoutEnabled : input.timeoutEnabled;
  if (typeof timeoutEnabled !== 'boolean') throw new Error('工程化配置 timeoutEnabled 必须是布尔值');
  const timeoutSeconds = input.timeoutSeconds === undefined ? DEFAULT_TIMEOUT_CONFIG.timeoutSeconds : input.timeoutSeconds;
  if (!isValidTimeoutSeconds(timeoutSeconds)) {
    throw new Error(`工程化配置 timeoutSeconds 必须是 ${TIMEOUT_SECONDS_MIN}–${TIMEOUT_SECONDS_MAX} 之间的整数`);
  }
  const timeoutBehavior = input.timeoutBehavior === undefined ? DEFAULT_TIMEOUT_CONFIG.timeoutBehavior : input.timeoutBehavior;
  if (!isValidTimeoutBehavior(timeoutBehavior)) throw new Error('工程化配置 timeoutBehavior 必须是 pending 或 recommend');
  return { timeoutEnabled, timeoutSeconds, timeoutBehavior };
}

/** 构造与 cosmokit createVolatile 一致的字段引用：get() 读取快照，写符号更新快照。 */
function createVolatileValue(initial) {
  let current = initial;
  return Object.freeze({
    get: () => current,
    [VOLATILE_WRITE]: next => { current = next; },
  });
}

function fieldSpecs() {
  return {
    timeoutEnabled: {
      type: 'boolean',
      meta: { volatile: true, default: DEFAULT_TIMEOUT_CONFIG.timeoutEnabled, description: FIELD_DESCRIPTIONS.timeoutEnabled },
    },
    timeoutSeconds: {
      type: 'number',
      meta: {
        volatile: true,
        default: DEFAULT_TIMEOUT_CONFIG.timeoutSeconds,
        min: TIMEOUT_SECONDS_MIN,
        max: TIMEOUT_SECONDS_MAX,
        step: 1,
        description: FIELD_DESCRIPTIONS.timeoutSeconds,
      },
    },
    timeoutBehavior: {
      // 必须使用标量类型：DSH 0.4.0 的 schemastery 用 uid/refs 序列化 schema，
      // union 的 list 内联对象在客户端反序列化时会被当作 ref id 查表成 undefined，
      // 导致整个配置快照校验失败、设置页一直停在“加载中”。枚举值由 normalizeTimeoutConfig 与设置页下拉框约束。
      type: 'string',
      meta: { volatile: true, default: DEFAULT_TIMEOUT_CONFIG.timeoutBehavior, description: FIELD_DESCRIPTIONS.timeoutBehavior },
    },
  };
}

function cloneSpec(spec) {
  return {
    type: spec.type,
    meta: { ...spec.meta },
    ...(spec.list ? { list: spec.list.map(item => ({ type: item.type, meta: { ...item.meta }, value: item.value })) } : {}),
  };
}

// 每次调用返回全新的平铺 JSON schema，避免 DSH 的 volatile 元数据剥离操作污染描述对象。
function schemaJSON() {
  const specs = fieldSpecs();
  return {
    type: 'object',
    meta: { default: {}, description: DESCRIPTION },
    dict: Object.fromEntries(Object.entries(specs).map(([key, spec]) => [key, cloneSpec(spec)])),
  };
}

// DSH 的 volatileForm/plainSchema 会对每个 volatile 字段调用 toJSON() 重建表单 schema。
function fieldDescriptor(spec) {
  return {
    ...cloneSpec(spec),
    toJSON() {
      return cloneSpec(spec);
    },
  };
}

function buildSchema() {
  const specs = fieldSpecs();
  return {
    type: 'object',
    meta: { default: {}, description: DESCRIPTION },
    dict: Object.fromEntries(Object.entries(specs).map(([key, spec]) => [key, fieldDescriptor(spec)])),
  };
}

const rootSchema = buildSchema();

/** DSH Settings 兼容 Config：描述可编辑字段，~standard.validate 返回带 volatile 引用的配置。 */
export const Config = {
  ...rootSchema,
  toJSON() {
    return schemaJSON();
  },
 '~standard': {
   version: 1,
    // 使用 schemastery 厂商标识，使 DSH loader 的 isSchemastery/equalExceptVolatile 将字段视为 volatile 并走热更新提交。
    vendor: 'schemastery',
   validate(value) {
      try {
        const normalized = normalizeTimeoutConfig(value);
        return {
          value: {
            timeoutEnabled: createVolatileValue(normalized.timeoutEnabled),
            timeoutSeconds: createVolatileValue(normalized.timeoutSeconds),
            timeoutBehavior: createVolatileValue(normalized.timeoutBehavior),
          },
        };
      } catch (error) {
        return { issues: [{ message: error instanceof Error ? error.message : String(error) }] };
      }
    },
  },
};

function isVolatileRef(value) {
  return value !== null && typeof value === 'object' && typeof value.get === 'function' && VOLATILE_WRITE in value;
}

function unwrapVolatile(value) {
  let current = value;
  for (let depth = 0; depth < 4 && isVolatileRef(current); depth += 1) current = current.get();
  return current;
}

/** 实时读取超时配置：支持 volatile 引用、普通对象或缺失配置，非法字段回退默认值。 */
export function readTimeoutConfig(config) {
  let source;
  try {
    source = unwrapVolatile(config);
  } catch {
    source = undefined;
  }
  const record = isPlainObject(source) ? source : {};
  const pick = (key, valid, fallback) => {
    try {
      const value = unwrapVolatile(record[key]);
      return valid(value) ? value : fallback;
    } catch {
      return fallback;
    }
  };
  return {
    timeoutEnabled: pick('timeoutEnabled', value => typeof value === 'boolean', DEFAULT_TIMEOUT_CONFIG.timeoutEnabled),
    timeoutSeconds: pick('timeoutSeconds', isValidTimeoutSeconds, DEFAULT_TIMEOUT_CONFIG.timeoutSeconds),
    timeoutBehavior: pick('timeoutBehavior', isValidTimeoutBehavior, DEFAULT_TIMEOUT_CONFIG.timeoutBehavior),
  };
}

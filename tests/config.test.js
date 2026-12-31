import test from 'node:test';
import assert from 'node:assert/strict';

import {
  Config, DEFAULT_TIMEOUT_CONFIG, TIMEOUT_BEHAVIORS, TIMEOUT_SECONDS_MAX, TIMEOUT_SECONDS_MIN,
  normalizeTimeoutConfig, readTimeoutConfig,
} from '../lib/config.js';

const WRITE = Symbol.for('cosmokit.volatile.write');

const isVolatile = value => value !== null && typeof value === 'object' && typeof value.get === 'function' && typeof value[WRITE] === 'function';

test('默认超时配置：关闭、120 秒、recommend', () => {
  assert.deepEqual(DEFAULT_TIMEOUT_CONFIG, { timeoutEnabled: false, timeoutSeconds: 120, timeoutBehavior: 'recommend' });
  assert.ok(Object.isFrozen(DEFAULT_TIMEOUT_CONFIG));
  assert.deepEqual([...TIMEOUT_BEHAVIORS], ['pending', 'recommend']);
  assert.equal(TIMEOUT_SECONDS_MIN, 1);
  assert.equal(TIMEOUT_SECONDS_MAX, 300);
});

test('normalizeTimeoutConfig 合并默认值并校验类型、范围与枚举', () => {
  assert.deepEqual(normalizeTimeoutConfig(undefined), DEFAULT_TIMEOUT_CONFIG);
  assert.deepEqual(normalizeTimeoutConfig(null), DEFAULT_TIMEOUT_CONFIG);
  assert.deepEqual(normalizeTimeoutConfig({}), DEFAULT_TIMEOUT_CONFIG);
  assert.deepEqual(normalizeTimeoutConfig({ timeoutEnabled: true }), { timeoutEnabled: true, timeoutSeconds: 120, timeoutBehavior: 'recommend' });
  assert.deepEqual(normalizeTimeoutConfig({ timeoutSeconds: 1, timeoutBehavior: 'pending' }), { timeoutEnabled: false, timeoutSeconds: 1, timeoutBehavior: 'pending' });
  assert.deepEqual(normalizeTimeoutConfig({ timeoutEnabled: true, timeoutSeconds: 300, timeoutBehavior: 'recommend', extra: 1 }), { timeoutEnabled: true, timeoutSeconds: 300, timeoutBehavior: 'recommend' });
  for (const bad of [1, 'x', [], true]) {
    assert.throws(() => normalizeTimeoutConfig(bad), /工程化配置必须是对象/);
  }
  assert.throws(() => normalizeTimeoutConfig({ timeoutEnabled: 'yes' }), /timeoutEnabled 必须是布尔值/);
  for (const bad of [0, 301, -1, 1.5, '120', NaN, Infinity, null]) {
    assert.throws(() => normalizeTimeoutConfig({ timeoutSeconds: bad }), /timeoutSeconds 必须是 1–300 之间的整数/);
  }
  assert.throws(() => normalizeTimeoutConfig({ timeoutBehavior: 'auto' }), /timeoutBehavior 必须是 pending 或 recommend/);
  assert.throws(() => normalizeTimeoutConfig({ timeoutBehavior: null }), /timeoutBehavior 必须是 pending 或 recommend/);
});

test('Config 提供 DSH Settings 兼容的 schema 描述与可复原 toJSON', () => {
  assert.equal(Config.type, 'object');
  assert.deepEqual(Config.meta.default, {});
  assert.equal(typeof Config.meta.description, 'string');
  const fields = Config.dict;
  assert.equal(fields.timeoutEnabled.type, 'boolean');
  assert.equal(fields.timeoutEnabled.meta.volatile, true);
  assert.equal(fields.timeoutEnabled.meta.default, false);
  assert.equal(typeof fields.timeoutEnabled.meta.description, 'string');
  assert.equal(fields.timeoutSeconds.type, 'number');
  assert.equal(fields.timeoutSeconds.meta.volatile, true);
  assert.equal(fields.timeoutSeconds.meta.default, 120);
  assert.equal(fields.timeoutSeconds.meta.min, 1);
  assert.equal(fields.timeoutSeconds.meta.max, 300);
  assert.equal(fields.timeoutSeconds.meta.step, 1);
  // DSH 0.4.0 的 schemastery uid/refs 序列化不支持内联 list 等嵌套 schema，字段必须是标量类型
  assert.equal(fields.timeoutBehavior.type, 'string');
  assert.equal(fields.timeoutBehavior.meta.volatile, true);
  assert.equal(fields.timeoutBehavior.meta.default, 'recommend');
  assert.equal('list' in fields.timeoutBehavior, false);
  assert.equal('inner' in fields.timeoutBehavior, false);
  assert.equal('sKey' in fields.timeoutBehavior, false);

  const json = Config.toJSON();
  assert.deepEqual(json, JSON.parse(JSON.stringify(json)));
  assert.equal(json.dict.timeoutEnabled.meta.volatile, true);
  // DSH volatileForm 会对每个 volatile 字段调用 toJSON() 重建表单 schema
  for (const key of ['timeoutEnabled', 'timeoutSeconds', 'timeoutBehavior']) {
    assert.equal(typeof fields[key].toJSON, 'function');
    const fieldJson = fields[key].toJSON();
    assert.deepEqual(fieldJson, JSON.parse(JSON.stringify(fieldJson)));
    assert.equal(fieldJson.meta.volatile, true);
    assert.equal(fieldJson.type, fields[key].type);
    assert.equal('toJSON' in fieldJson, false);
    fieldJson.meta.volatile = false;
    assert.equal(fields[key].meta.volatile, true);
  }
  // toJSON 返回独立副本，修改不影响 Config 描述
  json.dict.timeoutEnabled.meta.default = true;
  assert.equal(Config.dict.timeoutEnabled.meta.default, false);
  assert.notEqual(Config.toJSON(), Config.toJSON());
});

test('Config 字段均为标量 schema，避免 schemastery uid/refs 反序列化失败', () => {
  const scalarTypes = new Set(['boolean', 'number', 'string', 'any']);
  for (const [key, field] of Object.entries(Config.toJSON().dict)) {
    assert.equal(scalarTypes.has(field.type), true, `${key} 必须是标量类型`);
    for (const nestedKey of ['dict', 'list', 'inner', 'sKey']) {
      assert.equal(nestedKey in field, false, `${key} 不得携带嵌套 schema ${nestedKey}`);
    }
  }
  for (const [key, field] of Object.entries(Config.dict)) {
    const fieldJson = field.toJSON();
    for (const nestedKey of ['dict', 'list', 'inner', 'sKey']) {
      assert.equal(nestedKey in fieldJson, false, `${key}.toJSON() 不得携带嵌套 schema ${nestedKey}`);
    }
  }
});

test('Config ~standard.validate 校验并返回三个字段的 volatile 引用', () => {
  const standard = Config['~standard'];
  assert.equal(standard.version, 1);
  assert.equal(standard.vendor, 'schemastery');
  assert.equal(typeof standard.validate, 'function');

  const defaults = standard.validate(undefined);
  assert.equal(defaults.issues, undefined);
  assert.ok(isVolatile(defaults.value.timeoutEnabled));
  assert.ok(isVolatile(defaults.value.timeoutSeconds));
  assert.ok(isVolatile(defaults.value.timeoutBehavior));
  assert.equal(defaults.value.timeoutEnabled.get(), false);
  assert.equal(defaults.value.timeoutSeconds.get(), 120);
  assert.equal(defaults.value.timeoutBehavior.get(), 'recommend');

  const custom = standard.validate({ timeoutEnabled: true, timeoutSeconds: 45, timeoutBehavior: 'pending' }).value;
  assert.equal(custom.timeoutEnabled.get(), true);
  assert.equal(custom.timeoutSeconds.get(), 45);
  assert.equal(custom.timeoutBehavior.get(), 'pending');

  // volatile 写协议可热更新字段值
  custom.timeoutSeconds[WRITE](90);
  custom.timeoutEnabled[WRITE](false);
  custom.timeoutBehavior[WRITE]('recommend');
  assert.equal(custom.timeoutSeconds.get(), 90);
  assert.equal(custom.timeoutEnabled.get(), false);
  assert.equal(custom.timeoutBehavior.get(), 'recommend');

  const invalid = standard.validate({ timeoutSeconds: 0 });
  assert.ok(Array.isArray(invalid.issues));
  assert.ok(invalid.issues.length > 0);
  assert.ok(invalid.issues[0].message.includes('timeoutSeconds'));
  assert.equal(standard.validate('bad').issues.length, 1);
});

test('readTimeoutConfig 支持普通对象、volatile 引用与缺失配置，非法字段回退默认值', () => {
  assert.deepEqual(readTimeoutConfig(undefined), DEFAULT_TIMEOUT_CONFIG);
  assert.deepEqual(readTimeoutConfig(null), DEFAULT_TIMEOUT_CONFIG);
  assert.deepEqual(readTimeoutConfig('bad'), DEFAULT_TIMEOUT_CONFIG);
  assert.deepEqual(readTimeoutConfig([]), DEFAULT_TIMEOUT_CONFIG);
  assert.deepEqual(readTimeoutConfig({ timeoutEnabled: true, timeoutSeconds: 10, timeoutBehavior: 'pending' }), { timeoutEnabled: true, timeoutSeconds: 10, timeoutBehavior: 'pending' });

  // 字段为 volatile 引用（Config['~standard'].validate 返回的配置形态）
  const volatileConfig = Config['~standard'].validate({ timeoutEnabled: true, timeoutSeconds: 30, timeoutBehavior: 'pending' }).value;
  assert.deepEqual(readTimeoutConfig(volatileConfig), { timeoutEnabled: true, timeoutSeconds: 30, timeoutBehavior: 'pending' });
  volatileConfig.timeoutEnabled[WRITE](false);
  volatileConfig.timeoutSeconds[WRITE](75);
  assert.deepEqual(readTimeoutConfig(volatileConfig), { timeoutEnabled: false, timeoutSeconds: 75, timeoutBehavior: 'pending' });

  // 根配置本身是 volatile 引用
  let root = { timeoutEnabled: true, timeoutSeconds: 60, timeoutBehavior: 'recommend' };
  const rootRef = { get: () => root, [WRITE]: next => { root = next; } };
  assert.deepEqual(readTimeoutConfig(rootRef), { timeoutEnabled: true, timeoutSeconds: 60, timeoutBehavior: 'recommend' });
  root = { timeoutEnabled: false, timeoutSeconds: 5, timeoutBehavior: 'pending' };
  assert.deepEqual(readTimeoutConfig(rootRef), { timeoutEnabled: false, timeoutSeconds: 5, timeoutBehavior: 'pending' });

  // 非法字段逐项回退默认值
  assert.deepEqual(readTimeoutConfig({ timeoutEnabled: 'yes', timeoutSeconds: 500, timeoutBehavior: 'auto' }), DEFAULT_TIMEOUT_CONFIG);
  assert.deepEqual(readTimeoutConfig({ timeoutEnabled: true, timeoutSeconds: 500 }), { timeoutEnabled: true, timeoutSeconds: 120, timeoutBehavior: 'recommend' });
  const throwingRef = { get() { throw new Error('broken'); }, [WRITE]() {} };
  assert.deepEqual(readTimeoutConfig({ timeoutEnabled: throwingRef, timeoutSeconds: 15 }), { timeoutEnabled: false, timeoutSeconds: 15, timeoutBehavior: 'recommend' });
  assert.deepEqual(readTimeoutConfig(throwingRef), DEFAULT_TIMEOUT_CONFIG);
  // 普通对象中嵌套的可能 volatile 字段引用
  assert.deepEqual(readTimeoutConfig({ timeoutSeconds: { get: () => 25, [WRITE]() {} } }), { timeoutEnabled: false, timeoutSeconds: 25, timeoutBehavior: 'recommend' });
  // 每次读取返回独立对象
  const first = readTimeoutConfig(undefined);
  first.timeoutEnabled = true;
  assert.equal(readTimeoutConfig(undefined).timeoutEnabled, false);
});

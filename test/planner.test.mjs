import assert from 'node:assert/strict';
import test from 'node:test';
import { commitDecision, planBatch } from '../scripts/planner.mjs';

function code(id, path, extra = {}) {
  return { id, title: id, kind: 'code', paths: [path], ...extra };
}

function plan(tasks, options) {
  return planBatch([{ id: 'chat', tasks }], options);
}

test('空规格回 W2，已经完成的规格才允许交付', () => {
  assert.equal(planBatch([]).status, 'empty');
  assert.equal(plan([]).status, 'empty');
  assert.equal(plan([{ id: 'T-CS-06', done: true }]).status, 'done');
  assert.equal(planBatch([
    { id: 'done', tasks: [{ id: 'T-01', done: true }] },
    { id: 'incomplete', tasks: [] },
  ]).status, 'empty');
});

test('先满足功能依赖与任务依赖，下一批才允许使用本批结果', () => {
  const features = [
    { id: 'api', tasks: [{ id: 'T-01' }] },
    { id: 'ui', dependsOn: ['api'], tasks: [
      code('T-01', 'src/login.js'),
      code('T-02', 'src/form.js', { dependsOn: ['T-01'] }),
      code('T-03', 'src/list.js', { dependsOn: ['T-01'] }),
    ] },
  ];
  assert.equal(planBatch(features, { preferFeature: 'ui' }).feature, 'api');
  features[0].tasks[0].done = true;
  const first = planBatch(features);
  assert.equal(first.feature, 'ui');
  assert.equal(first.mode, 'serial');
  assert.deepEqual(first.tasks, [features[1].tasks[0]]);
  features[1].tasks[0].done = true;
  assert.deepEqual(planBatch(features).tasks.map(task => task.id), ['T-02', 'T-03']);
});

test('优先延续进行中的功能，即使其他功能能并行也不会混批', () => {
  const features = [
    { id: 'one', tasks: [code('T-01', 'src/one.js')] },
    { id: 'two', tasks: [code('T-01', 'src/first.js'), code('T-02', 'src/second.js')] },
  ];
  assert.equal(planBatch(features).feature, 'two');
  const result = planBatch(features, { preferFeature: 'one' });
  assert.equal(result.mode, 'serial');
  assert.equal(result.feature, 'one');
  assert.deepEqual(result.tasks, features[0].tasks);
});

test('不会漏掉排在宽目录后面的独立任务，遵守并行上限且不改写输入', () => {
  const tasks = [
    code('all', 'src/'),
    code('web', 'src/web'),
    code('web2', 'src/web2'),
    code('api', 'src/api'),
    code('cli', 'src/cli'),
  ];
  const before = structuredClone(tasks);
  const result = plan(tasks);
  assert.equal(result.mode, 'parallel');
  assert.deepEqual(result.tasks.map(task => task.id), ['web', 'web2', 'api']);
  assert.equal(plan(tasks, { maxParallel: 2 }).tasks.length, 2);
  assert.equal(plan(tasks, { maxParallel: 1 }).mode, 'serial');
  assert.equal(plan(tasks, { agents: false }).mode, 'serial');
  assert.equal(plan(tasks, { maxParallel: 0 }).status, 'blocked');
  assert.deepEqual(tasks, before);
});

test('保留关键路径任务并跳过挡住两个子目录的宽范围任务，仍遵守联合隔离', () => {
  const tasks = [
    code('api', 'api'), code('all', 'web'), code('view', 'web/view'), code('data', 'web/data'),
    code('next', 'api/test', { dependsOn: ['api'] }),
  ];
  assert.deepEqual(plan(tasks).tasks.map(item => item.id), ['api', 'view', 'data']);
  const policyFor = () => ({ hotspots: [{ active: true, paths: ['api', 'web/view', 'web/data'] }] });
  assert.deepEqual(plan(tasks, { policyFor }).tasks.map(item => item.id), ['api', 'view']);
  assert.equal(plan(tasks, { maxParallel: 2 }).tasks.length, 2);
});

test('目录前缀、Windows 大小写、反斜杠及其余写入路径都参与冲突检查', () => {
  for (const path of ['src/WEB', '.\\SRC\\Web\\', 'src/web/./a.js', 'src//web//a.js']) {
    const result = plan([
      code('one', 'src/web/a.js'),
      code('two', 'other', { paths: ['other', path] }),
    ]);
    assert.equal(result.mode, 'serial', path);
  }
});

test('未知写入范围、绝对路径、回跳与通配符一律串行', () => {
  for (const paths of [
    undefined, [], [''], ['.'], ['src/**'], ['lib/{a,b}'], ['lib/[a]'],
    ['lib/a?.js'], ['/tmp/code'], ['D:\\code'], ['..\\code'], ['src/../code'], ['ok', null],
  ]) {
    assert.equal(plan([code('a', 'src/a'), { id: 'b', paths }]).mode, 'serial', String(paths));
  }
});

test('数据库、测试与外部状态任务不可并行，未指定 kind 的普通代码可以并行', () => {
  for (const kind of ['db', 'test', 'external', 'other']) {
    assert.equal(plan([code('a', 'src/a'), code('b', 'src/b', { kind })]).mode, 'serial');
  }
  assert.equal(plan([code('a', 'src/a'), { id: 'b', paths: ['src/b'] }]).mode, 'parallel');
});

test('任务编号重复、未知依赖、环和错误的完成记录都阻止调度', () => {
  for (const [items, reason] of [
    [[{ id: 'a' }, { id: 'a' }], /重复/],
    [[{ id: 'a', dependsOn: ['b'] }], /未知依赖/],
    [[{ id: 'a', dependsOn: ['b'] }, { id: 'b', dependsOn: ['a'] }], /循环/],
    [[{ id: 'a', done: true, dependsOn: ['b'] }, { id: 'b' }], /尚未完成/],
    [[{ id: 'a', done: 'false' }], /布尔值/],
    [[{ id: 'a', dependsOn: 'b' }], /编号数组/],
    [[{ id: 'a', dependsOn: ['b', 'b'] }, { id: 'b' }], /重复/],
  ]) {
    const result = plan(items);
    assert.equal(result.status, 'blocked');
    assert.match(result.reason, reason);
  }
});

test('功能级校验同样覆盖重复、未知、循环与跨功能提前完成', () => {
  const first = { id: 'first', tasks: [{ id: 'one' }] };
  const second = { id: 'second', tasks: [{ id: 'two' }], dependsOn: ['first'] };
  for (const features of [
    [first, first],
    [second],
    [{ ...first, dependsOn: ['second'] }, second],
    [first, { ...second, tasks: [{ id: 'two', done: true }, { id: 'three' }] }],
  ]) {
    assert.equal(planBatch(features).status, 'blocked');
  }
});

test('task 每批审查，feature 依据完成状态和累计行数判定提交点', () => {
  assert.equal(commitDecision({ mode: 'task', pending: 8, lines: 1 }).due, true);
  assert.equal(commitDecision({ pending: 0, lines: 7 }).due, true);
  assert.equal(commitDecision({ pending: 1, lines: 799 }).due, false);
  assert.equal(commitDecision({ pending: 1, lines: 800 }).due, true);
  assert.equal(commitDecision({ pending: 1, lines: 801 }).due, true);
  assert.equal(commitDecision({ pending: 3, lines: 5, limit: 5 }).due, true);
  assert.throws(() => commitDecision({ mode: 'unknown' }), /模式/);
  assert.throws(() => commitDecision({ lines: 0 }), /pending/);
  assert.throws(() => commitDecision({ pending: 1, lines: -1 }), /lines/);
  assert.throws(() => commitDecision({ pending: 1, lines: 5, limit: 0 }), /limit/);
});

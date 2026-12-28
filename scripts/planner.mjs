// W3 / W4 和 W7a 的纯函数。运行环境负责读写规格、执行任务与保存断点。
// 每次只看当前事实，不修改传入的任务，也不把“这批将完成”算作已完成。

function validId(id) {
  return typeof id === 'string' && id.length > 0 && id.trim() === id;
}

// 两层依赖图用同一套规则，任务编号只在所属 feature 内唯一。
function checkGraph(items, label, hasStarted, isDone, depth) {
  const byId = new Map();
  for (const item of items) {
    if (!validId(item?.id)) return `${label}缺少有效编号`;
    if (byId.has(item.id)) return `${label}编号重复：${item.id}`;
    byId.set(item.id, item);
  }

  const remaining = new Map();
  const children = new Map(items.map(({ id }) => [id, []]));
  const queue = [];
  for (const item of items) {
    const deps = item.dependsOn === undefined ? [] : item.dependsOn;
    if (!Array.isArray(deps) || !deps.every(validId)) {
      return `${label} ${item.id} 的 dependsOn 必须是编号数组`;
    }
    if (new Set(deps).size !== deps.length) return `${label} ${item.id} 的依赖重复`;
    for (const id of deps) {
      if (!byId.has(id)) return `${label} ${item.id} 引用了未知依赖 ${id}`;
      if (hasStarted(item) && !isDone(byId.get(id))) {
        return `${label} ${item.id} 已有完成记录，但依赖 ${id} 尚未完成`;
      }
      children.get(id).push(item.id);
    }
    remaining.set(item.id, deps.length);
    if (deps.length === 0) queue.push(item.id);
  }

  // 拓扑排序只用于校验。被移出队列并不代表业务任务实际完成。
  for (const id of queue) {
    for (const child of children.get(id)) {
      const count = remaining.get(child) - 1;
      remaining.set(child, count);
      if (count === 0) queue.push(child);
    }
  }
  if (queue.length !== items.length) {
    const stuck = items.filter(({ id }) => remaining.get(id) > 0);
    return `${label}存在循环依赖，受影响的编号有 ${stuck.map(item => item.id).join('、')}`;
  }
  // 反向遍历拓扑序，算出当前任务到最远下游需要几批。仅对同一功能
  // 内已经就绪的任务排优先级，不能把尚未完成的依赖当作已完成。
  if (depth) {
    for (let i = queue.length - 1; i >= 0; i--) {
      const id = queue[i];
      let longest = 1;
      for (const child of children.get(id)) longest = Math.max(longest, 1 + depth.get(child));
      depth.set(id, longest);
    }
  }
  return '';
}

function taskDone(task) {
  return task.done === true;
}

function featureDone(feature) {
  return feature.tasks.every(taskDone);
}

// 只接受能确定范围的仓库相对路径。路径声明不完整的任务仍可串行执行。
export function normalizePath(path) {
  if (typeof path !== 'string' || !path || path.trim() !== path) return null;
  const normalized = path.replaceAll('\\', '/').normalize('NFC').toLowerCase();
  if (normalized.startsWith('/') || /[:*?"<>|\[\]{}!\x00-\x1f]/u.test(normalized)) return null;
  const parts = normalized.split('/').filter(part => part && part !== '.');
  if (!parts.length || parts[0] === '.workflow' || parts.includes('.git') ||
      parts.some(part => /[. ]$/.test(part))) return null;
  return parts.join('/');
}

export function overlaps(a, b) {
  return a === b || a.startsWith(b + '/') || b.startsWith(a + '/');
}

// 联合失败只阻止原组合再次同批，不能把整批的失败归罪于任意一个文件。
function repeatsIncident(paths, risks) {
  return risks.some(risk => risk.paths.every(path => paths.some(candidate => overlaps(candidate, path))));
}

function parallelGroup(ready, limit, risks) {
  const candidates = [];
  const seen = new Set();
  for (const task of ready) {
    if (task.kind !== undefined && task.kind !== 'code') continue;
    if (!Array.isArray(task.paths) || !task.paths.length) continue;
    const paths = task.paths.map(normalizePath);
    if (!paths.every(Boolean)) continue;
    const signature = [...paths].sort().join('\0');
    if (seen.has(signature)) continue;
    seen.add(signature);
    if (!repeatsIncident(paths, risks)) candidates.push({ task, paths });
  }

  // 先走常用的贪心路径。遇到宽目录挡住多个子目录时，尝试跳过它。
  // 默认三个槽位，只需修正第二个选择。限制额外搜索，避免大规模冲突图拖慢取批。
  let best = [];
  let alternatives = 4096;
  const fits = (used, paths) => !paths.some(path => used.some(other => overlaps(path, other))) &&
    (!risks.length || !repeatsIncident([...used, ...paths], risks));
  for (let start = 0; start < candidates.length - best.length; start++) {
    const group = [];
    const used = [];
    let second;
    for (let index = start; index < candidates.length; index++) {
      const { task, paths } = candidates[index];
      if (!fits(used, paths)) continue;
      if (group.length === 1) second = index;
      group.push(task);
      used.push(...paths);
      if (group.length === limit) return group;
    }
    if (group.length > best.length) best = group;
    if (group.length !== 2 || limit !== 3 || !alternatives) continue;
    const first = candidates[start];
    for (let i = second + 1; i + 1 < candidates.length && alternatives; i++) {
      alternatives--;
      const middle = candidates[i];
      if (!fits(first.paths, middle.paths)) continue;
      const combined = [...first.paths, ...middle.paths];
      for (let j = i + 1; j < candidates.length && alternatives; j++) {
        alternatives--;
        if (fits(combined, candidates[j].paths)) return [first.task, middle.task, candidates[j].task];
      }
    }
  }
  return best;
}

function readyItems(items, isDone) {
  const completed = new Set(items.filter(isDone).map(item => item.id));
  return items.filter(item =>
    !completed.has(item.id) && (item.dependsOn ?? []).every(id => completed.has(id))
  );
}

function nextBatch(feature, maxParallel, agents, depth, policy) {
  const ready = readyItems(feature.tasks, taskDone);
  const limit = Math.min(maxParallel, policy?.maxParallel ?? maxParallel);
  const risks = policy?.hotspots?.filter(item => item.active) ?? [];
  // 多个等长分支沿用规格顺序。只对有竞争的执行槽位做排序。
  if (ready.length > (agents ? limit : 1)) {
    ready.sort((a, b) => depth.get(b.id) - depth.get(a.id));
  }
  const group = agents && limit > 1 ? parallelGroup(ready, limit, risks) : [];
  if (group.length >= 2) {
    return {
      status: 'ready', feature: feature.id, mode: 'parallel', tasks: group,
      criticalDepth: Math.max(...group.map(task => depth.get(task.id))),
      reason: `${group.length} 个代码任务依赖已满足，写入范围互不重叠，可并行开发。`,
    };
  }

  let reason = '本批只有一个就绪任务，串行开发。';
  if (!agents) reason = '当前没有可用的并行代理，由主会话串行开发。';
  else if (limit === 1) reason = policy?.reason || '并行上限为 1，按顺序执行。';
  else if (risks.length && ready.length > 1 && parallelGroup(ready, limit, []).length >= 2) {
    reason = '同一写入范围曾多次失败，拆开验证，避免重复组合。';
  }
  else if (ready.length > 1) reason = '找不到两个写入范围明确且互不重叠的代码任务，先串行执行一项。';
  return { status: 'ready', feature: feature.id, mode: 'serial', tasks: [ready[0]], criticalDepth: depth.get(ready[0].id), reason };
}

export function planBatch(features, { maxParallel = 3, agents = true, preferFeature = '', policyFor } = {}) {
  if (!Array.isArray(features) || !features.length) {
    return { status: 'empty', reason: '尚无功能规格，请先在 W2 拆分需求。' };
  }
  if (!Number.isSafeInteger(maxParallel) || maxParallel < 1 || typeof agents !== 'boolean') {
    return { status: 'blocked', reason: 'maxParallel 需为正整数，agents 需为布尔值。' };
  }
  const depths = new Map();
  for (const feature of features) {
    if (!validId(feature?.id)) return { status: 'blocked', reason: '功能缺少有效编号' };
    if (!Array.isArray(feature.tasks) || !feature.tasks.length) {
      return { status: 'empty', reason: `功能 ${feature.id} 暂无任务，请先在 W2 补全规格。` };
    }
    if (feature.tasks.some(task => task?.done !== undefined && typeof task.done !== 'boolean')) {
      return { status: 'blocked', reason: `功能 ${feature.id} 中的任务 done 需为布尔值。` };
    }
    const depth = new Map();
    const problem = checkGraph(feature.tasks, `功能 ${feature.id} 的任务`, taskDone, taskDone, depth);
    if (problem) return { status: 'blocked', reason: problem };
    depths.set(feature.id, depth);
  }
  const problem = checkGraph(features, '功能', feature => feature.tasks.some(taskDone), featureDone);
  if (problem) return { status: 'blocked', reason: problem };

  const available = readyItems(features, featureDone);
  const preferred = available.find(item => item.id === preferFeature);
  const pick = feature => nextBatch(feature, maxParallel, agents, depths.get(feature.id), policyFor?.(feature.id));
  if (preferred) return pick(preferred);
  let first;
  for (const feature of available) {
    const batch = pick(feature);
    if (batch.mode === 'parallel') return batch;
    first ??= batch;
  }
  return first ?? { status: 'done', reason: '全部功能的任务均已完成。' };
}

// pending 只统计当前 feature。lines 是自上次提交以来累计的新增和删除行数。
export function commitDecision({ mode = 'feature', pending, lines, limit = 800 } = {}) {
  if (mode === 'task') return { due: true, reason: 'task 模式每批进入提交点。' };
  if (mode !== 'feature') throw new TypeError('提交模式只能是 feature 或 task');
  if (!Number.isSafeInteger(pending) || pending < 0) throw new TypeError('pending 需为非负整数');
  if (!Number.isSafeInteger(limit) || limit < 1) throw new TypeError('limit 需为正整数');
  if (!pending) return { due: true, reason: '当前功能的任务已全部完成，进入提交点。' };
  if (!Number.isSafeInteger(lines) || lines < 0) throw new TypeError('lines 需为非负整数');
  if (lines >= limit) return { due: true, reason: `累计改动 ${lines} 行，已达到 ${limit} 行提交阈值。` };
  return { due: false, reason: `当前功能剩余 ${pending} 项，累计改动 ${lines}/${limit} 行，继续取批。` };
}

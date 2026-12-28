// 在隔离仓库用真实批测驱动策略变化。停在取批节点，便于在浏览器检查对照结果。
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const source = resolve(dirname(fileURLToPath(import.meta.url)), "..");

export function exerciseLearning(root, { recover = false } = {}) {
  function run(program, args, expected = 0) {
    const result = spawnSync(program, args, { cwd: root, encoding: "utf8", windowsHide: true });
    assert.equal(result.status, expected, result.stderr + result.stdout);
    return result.stdout;
  }
  const git = (...args) => run("git", args);
  const cli = (command, ...args) => JSON.parse(run(process.execPath,
    [join(source, "workflow.mjs"), command, "--project", root, ...args]));
  const file = join(root, "stock.mjs");
  const state = () => readFileSync(join(root, ".workflow/state.json"), "utf8");
  const dir = join(root, "specs/features/orders");
  mkdirSync(dir, { recursive: true });
  const tasks = [
    ["库存扣减", "stock", []], ["禁止负库存", "stock", [1]],
    ["限购校验", "stock", [2]], ["订单编号", "order", [2]], ["金额展示", "price", [2]],
    ["库存查询", "stock", [3]], ["库存预警", "stock", [6]],
    ["订单导出", "export", [6]], ["通知展示", "notify", [6]],
  ];
  const id = n => "T-0" + n;
  writeFileSync(join(dir, "tasks.md"), tasks.map(([title, path, deps], i) => {
    const meta = { kind: "code", paths: [path + ".mjs"], dependsOn: deps.map(id) };
    return "- [ ] " + id(i + 1) + " " + title + " (AC-0" + (i + 1) + ")\n  <!-- yd " + JSON.stringify(meta) + " -->\n";
  }).join(""));
  writeFileSync(join(root, ".gitignore"), ".workflow/\n");
  writeFileSync(join(root, "check.mjs"), [
    'import assert from "node:assert/strict";',
    'import * as stock from "./stock.mjs";',
    "assert.equal(stock.left(5, 2), 3);",
    "if (stock.limit) assert.equal(stock.left(2, 5), 0);",
    "if (stock.allowed) assert.equal(stock.allowed(6), false);",
    "if (stock.available) assert.equal(stock.available(0), false);",
    'console.log("库存校验通过");', "",
  ].join("\n"));
  git("init", "-b", "learning-lab");
  git("add", ".");
  git("-c", "user.name=Learning Lab", "-c", "user.email=lab@example.invalid", "commit", "-m", "fixture baseline");
  cli("init", "--agents");
  const verify = ["--", process.execPath, "check.mjs"];
  const fixed = "export const left = (n, count) => n - count;\n";
  const safe = "export const limit = 5;\nexport const left = (n, count) => Math.max(0, n - count);\n";
  for (const [broken, corrected, note] of [
    [fixed.replace("n -", "n +"), fixed, "扣减误用了加法，改为减法，验证剩余库存。"],
    ["export const limit = 5;\n" + fixed, safe, "超卖时库存为负，增加零值下限，验证超量扣减。"],
  ]) {
    cli("next");
    writeFileSync(file, broken);
    cli("next");
    run(process.execPath, [join(source, "workflow.mjs"), "verify", "--project", root, ...verify], 2);
    assert.equal(cli("status").node, "05-fix");
    writeFileSync(file, corrected);
    cli("next", "--note", note);
    cli("verify", ...verify);
    assert.equal(cli("next").node, "02-plan");
  }
  const before = state();
  const plan = cli("plan", "--compare");
  assert.deepEqual(plan.comparison.baseline.tasks, ["T-03", "T-04", "T-05"]);
  assert.deepEqual(plan.comparison.selected.tasks, ["T-04", "T-05"]);
  assert.deepEqual(cli("dispatch").preview, plan);
  assert.equal(cli("plan", "--ignore-experience").tasks.length, 3);
  assert.equal(cli("learn").profile.lessons.filter(item => item.verified).length, 2);
  assert.equal(state(), before, "只读对照不应改变断点");
  if (!recover) return plan.comparison;

  const parallel = cli("next").current;
  assert.deepEqual(parallel.tasks, plan.tasks);
  assert.equal(parallel.learning.lessons.length, 0);
  writeFileSync(join(root, "order.mjs"), "export const order = n => 'O' + n;\n");
  writeFileSync(join(root, "price.mjs"), "export const price = n => n.toFixed(2);\n");
  cli("next");
  cli("verify", "--", process.execPath, "--input-type=module", "-e",
    'import { order } from "./order.mjs"; import { price } from "./price.mjs"; import assert from "node:assert/strict"; assert.equal(order(1),"O1"); assert.equal(price(1),"1.00");');
  cli("next");
  for (const extra of ["export const allowed = n => n <= limit;", "export const available = n => n > 0;"]) {
    const batch = cli("next").current;
    assert.equal(batch.mode, "serial");
    assert.equal(batch.learning.lessons.length, 2);
    assert.equal(batch.learning.hotspots.length, 1);
    writeFileSync(file, readFileSync(file, "utf8") + extra + "\n");
    cli("next");
    cli("verify", ...verify);
    cli("next");
  }
  const restored = cli("plan", "--compare");
  assert.equal(restored.comparison.changed, false);
  assert.equal(restored.learning.hotspots.length, 0);
  assert.equal(restored.tasks.length, 3);
  return restored.comparison;
}

if (resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const scratch = join(source, ".scratch");
  mkdirSync(scratch, { recursive: true });
  const root = mkdtempSync(join(scratch, "learning-"));
  const comparison = exerciseLearning(root);
  writeFileSync(join(scratch, "learning-result.json"), JSON.stringify({ root, comparison }, null, 2));
  console.log({ root, comparison });
}

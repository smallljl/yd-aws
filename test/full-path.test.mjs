import test from "node:test";
import assert from "node:assert/strict";
import { detailedStates, detailedRoute, pathNodes } from "../web/full-path.mjs";

test("完整路径保留实际节点和 W6、W7 两次门禁，缺记录不补完成状态", () => {
  assert.equal(pathNodes.length, 10);
  assert.equal(pathNodes.filter(item => item.code === "W6").length, 2);
  const states = detailedStates([], "08-regression", "blocked");
  assert.equal(states["08-regression"], "blocked");
  assert.equal(states["04-review"], "pending");
  assert.equal(states["01-init"], "pending");
});

test("回放只读取传入历史，新批次清除旧门禁，修复不沿用失败结果", () => {
  const history = [
    { from: "01-init", to: "02-plan" },
    { from: "02-plan", to: "03-implement" },
    { from: "03-implement", to: "06-batch-qa" },
    { from: "06-batch-qa", to: "07-consolidate" },
    { from: "07-consolidate", to: "02-plan" },
    { from: "02-plan", to: "03-implement" },
  ];
  const states = detailedStates(history, "03-implement", "running");
  assert.equal(states["01-init"], "done");
  assert.equal(states["07-consolidate"], "pending");
  assert.equal(states["06-batch-qa"], "pending");
  assert.equal(states["03-implement"], "active");
  const failed = detailedStates([...history, { from: "06-batch-qa", to: "05-fix" }], "05-fix", "running");
  assert.equal(failed["06-batch-qa"], "pending");
  assert.equal(failed["05-fix"], "active");
  const route = detailedRoute([{ from: "06-batch-qa", to: "05-fix" }], { label: "批测转修复" });
  assert.deepEqual(route, { from: "06-batch-qa", to: "05-fix", label: "批测转修复" });
});

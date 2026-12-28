import assert from "node:assert/strict";
import test from "node:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { git, snapshot } from "../scripts/repository.mjs";
import { readProbe } from "../scripts/review-access.mjs";
import { runReview } from "../scripts/codex-review.mjs";
import { experienceFor } from "../scripts/experience.mjs";

function reviewed(point, files, blocked = false, scope = ["src"]) {
  return {
    event: "reviewed", from: "04-review",
    context: { feature: "cart", tasks: [{ id: "T-01", paths: scope }] },
    review: {
      scope: "point", point, tree: "tree-" + point, changedFiles: files,
      blockers: blocked ? [1] : [], blockingFiles: blocked ? ["src/a.js"] : [],
    },
  };
}

const risks = history => experienceFor({ run: "sample", history }, "cart").hotspots;

test("目录声明下仅同一实际变更文件的两次独立清洁审查可恢复", () => {
  const history = [reviewed(1, ["src/a.js"], true), reviewed(2, ["src/a.js"], true)];
  assert.ok(risks(history)[0].active);
  const trial = reviewed(3, ["src/a.js"]);
  trial.review.simulated = true;
  history.push(trial);
  assert.equal(risks(history)[0].cleanPasses, 0);
  history.push(reviewed(3, ["src/b.js"]), reviewed(4, [], false, ["src/a.js"]));
  assert.equal(risks(history)[0].cleanPasses, 0);
  history.push(reviewed(5, ["src\\a.js"]), reviewed(5, ["src/a.js"]));
  assert.equal(risks(history)[0].cleanPasses, 1);
  history.push(reviewed(6, ["src/a.js", "src/b.js"]));
  assert.equal(risks(history)[0].active, false);
});

test("范围外文件、缺失的变更项与旧断点的目录声明均不能误触发或解除隔离", () => {
  const history = [
    reviewed(1, ["src/a.js"], true, ["src/b.js"]),
    reviewed(2, ["src/b.js"], true),
  ];
  assert.deepEqual(risks(history), []);
  history.push(reviewed(3, undefined, true), reviewed(4, undefined, true));
  history.push(reviewed(5, undefined), reviewed(6, undefined));
  assert.equal(risks(history)[0].cleanPasses, 0);
  assert.ok(risks(history)[0].active);
  history.push(reviewed(7, undefined, false, ["src/a.js"]), reviewed(8, undefined, false, ["src/a.js"]));
  assert.equal(risks(history)[0].active, false);
});

test("恢复缓存报告复用 Git 差异中的实际变更清单，排除删除、未变文件及缓存自报路径", t => {
  const parent = resolve(".scratch");
  mkdirSync(parent, { recursive: true });
  const root = mkdtempSync(join(parent, "review-recovery-"));
  t.after(() => {
    assert.equal(dirname(root), parent);
    rmSync(root, { recursive: true, maxRetries: 3 });
  });
  const file = name => join(root, "src", name);
  git(root, ["init", "-b", "test"]);
  mkdirSync(join(root, "src"));
  for (const name of ["a.js", "b.js", "old.js"]) writeFileSync(file(name), "initial\n");
  git(root, ["add", "."]);
  git(root, ["-c", "user.name=Fixture", "-c", "user.email=test@example.invalid",
    "-c", "commit.gpgsign=false", "commit", "-m", "baseline"]);
  const head = git(root, ["rev-parse", "HEAD"]);
  writeFileSync(file("a.js"), "updated\n");
  writeFileSync(file("新增 文件.js"), "new\n");
  rmSync(file("old.js"));
  const tree = snapshot(root);
  const probe = readProbe(root, head, tree);
  const state = {
    node: "04-review", base: head, head, point: 1,
    pending: [{ feature: "cart", tasks: [{ id: "T-01", paths: ["src"], ac: ["AC-01"] }] }],
  };
  const dir = join(root, ".workflow", "reviews");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "cp-1.json"), JSON.stringify({
    tree, head, base: head, access: probe.proof, changedFiles: ["src/b.js"],
    report: { summary: "cache fixture only", findings: [] },
  }));
  const review = runReview(root, state, tree);
  assert.deepEqual(review.changedFiles.sort(), ["src/a.js", "src/新增 文件.js"]);
  assert.equal(Object.hasOwn(review.access, "changedFiles"), false, "保持旧版读仓证明兼容");
});

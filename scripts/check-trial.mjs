// 复核已经运行的隔离演练与本机 React 预览。仅读取本机结果，不执行开发命令。
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { chromium } from "playwright-core";

const lab = JSON.parse(await readFile(new URL("../.scratch/trial-result.json", import.meta.url), "utf8"));
const address = "http://127.0.0.1:" + (process.env.PORT || "4173");
const snapshot = await fetch(address + "/api/state?project=trial").then(res => res.json());
assert.equal(snapshot.root, lab.root, "请在演练完成后重启预览");
assert.equal(snapshot.status, "done");
assert.equal(snapshot.simulated, true);
assert.equal(snapshot.assessment.points, 0);
assert.equal(snapshot.assessment.features[0].actualPairs, 0);
assert.equal(snapshot.assessment.features[0].status, "simulated");
assert.deepEqual(snapshot.learning.policies[0].throughput.trial, lab.trial);
const browser = await chromium.launch({
  headless: true, executablePath: process.env.FLOW_BROWSER || undefined,
  channel: !process.env.FLOW_BROWSER && process.platform === "win32" ? "msedge" : undefined,
});
try {
  for (const width of [1440, 390, 320]) {
    const page = await browser.newPage({ viewport: { width, height: width > 800 ? 1024 : 844 } });
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    page.setDefaultTimeout(8000);
    const panel = page.getByRole("dialog");
    await page.goto(address + "/?project=trial&panel=learning");
    await panel.getByText(/隔离演练.*模拟审查/).waitFor();
    const score = panel.getByRole("region", { name: "长期并行收益" });
    assert.match(await score.innerText(), /演练不计分.*0 \/ 4 分/);
    assert.deepEqual(await score.locator("progress").evaluateAll(items => items.map(el => el.value)), [0, 0, 0]);
    const expected = lab.trial.reductionPct;
    const headline = await page.locator(".trial-headline").innerText();
    if (expected) assert.ok(headline.includes((expected > 0 ? "减少 " : "增加 ") + Math.abs(expected) + "%"));
    else assert.match(headline, /相同/);
    if (width > 800) {
      const section = panel.locator(".throughput");
      await section.scrollIntoViewIfNeeded();
      await section.screenshot({ path: ".scratch/benefit-summary.png" });
    }
    await panel.locator(".trial-pairs summary").click();
    const table = panel.getByRole("table", { name: "配对明细" });
    await table.waitFor();
    assert.equal(await table.locator("tbody tr").count(), lab.trial.paired);
    for (const pair of lab.trial.pairs) {
      const row = table.getByRole("row").filter({ hasText: pair.run.slice(0, 8) })
        .filter({ hasText: "第 " + pair.serialBatch + " 批" });
      assert.equal(await row.count(), 1);
      assert.ok((await row.innerText()).includes("第 " + pair.parallelBatch + " 批"));
    }
    await table.scrollIntoViewIfNeeded();
    assert.ok(await page.locator(".panel-body").evaluate(el => el.scrollWidth <= el.clientWidth + 1));
    if (width > 800) {
      await table.screenshot({ path: ".scratch/trial-panel-" + width + ".png" });
    } else {
      await panel.screenshot({ path: ".scratch/trial-panel-" + width + ".png" });
    }
    await page.goto(address + "/?project=trial&panel=reviews");
    await panel.getByText(/隔离演练.*模拟审查/).first().waitFor();
    assert.doesNotMatch(await panel.innerText(), /独立读仓已核验/);
    assert.deepEqual(errors, []);
    await page.close();
    console.log("PASS · " + width + "px 实验标志、配对明细、耗时结果、审查来源一致");
  }
} finally {
  await browser.close();
}

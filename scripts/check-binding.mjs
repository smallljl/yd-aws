// 用隔离的 Git 仓库做端到端验收，浏览器只读，所有状态变更均通过 CLI 完成。
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { cpSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const moduleFlag = process.argv.indexOf("--module");
const { chromium } = require(moduleFlag >= 0 ? process.argv[moduleFlag + 1] : "playwright-core");
const source = realpathSync(fileURLToPath(new URL("../", import.meta.url)));
const scratch = join(source, ".scratch");
mkdirSync(scratch, { recursive: true });
assert.equal(realpathSync(scratch), scratch, "测试目录不能指向项目外部");
const root = mkdtempSync(join(scratch, "ui-binding-"));

function execute(file, args, expected = 0) {
  const result = spawnSync(file, args, { cwd: root, encoding: "utf8", windowsHide: true });
  if (result.error) throw result.error;
  assert.equal(result.status, expected, result.stderr + result.stdout);
}

function runCli(expected, action, ...args) {
  execute(process.execPath, [join(source, "workflow.mjs"), action, "--project", root, ...args], expected);
}

const cli = (...args) => runCli(0, ...args);
// 主动暂停和验证未通过时 CLI 都会先更新断点，再以 2 退出。
const expectInterruption = (...args) => runCli(2, ...args);

function initializeProject() {
  cpSync(join(source, "examples/support/specs"), join(root, "specs"), { recursive: true });
  writeFileSync(join(root, ".gitignore"), ".workflow/\n");
  execute("git", ["init", "-b", "binding"]);
  execute("git", ["config", "user.name", "Binding Test"]);
  execute("git", ["config", "user.email", "binding@example.invalid"]);
  execute("git", ["add", "."]);
  execute("git", ["commit", "-m", "baseline"]);
  cli("init");
}

function serverAddress(server) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Error("预览服务启动超时")), 30_000);
    let output = "";
    server.stdout.setEncoding("utf8").on("data", chunk => {
      output += chunk;
      const address = output.match(/http:\/\/127\.0\.0\.1:\d+(?=\s)/)?.[0];
      if (address) {
        clearTimeout(timer);
        resolve(address);
      }
    });
    server.once("error", error => {
      clearTimeout(timer);
      reject(error);
    });
    server.once("exit", code => {
      clearTimeout(timer);
      reject(Error("预览服务提前退出，退出码 " + code));
    });
  });
}

async function waitForNode(page, node) {
  try {
    await page.locator(`[data-testid="live-node"][data-node="${node}"]`).waitFor();
  } catch (error) {
    console.error("界面停止在", page.url(), await page.locator("body").innerText());
    throw error;
  }
}

function waitForStatus(page, status) {
  return page.locator(".title-row").getByText(status, { exact: true }).waitFor();
}

async function checkPathControls(page) {
  const board = page.getByRole("region", { name: "执行路径" });
  const controls = ["上一事件", "事件进度", "缩小", "重置缩放", "放大", "全屏查看"];
  const dialog = page.getByRole("dialog", { name: "执行日志" });
  for (const [width, height] of [[320, 640], [390, 844], [1024, 576], [1280, 844]]) {
    await page.setViewportSize({ width, height });
    const area = await board.boundingBox();
    assert.ok(area && area.x >= -1 && area.x + area.width <= width + 1, width + "px 执行路径超出屏幕");
    const seen = [];
    const tools = await board.locator(".event-bar").boundingBox();
    for (const caption of await board.locator(".stage-caption").all()) {
      const box = await caption.boundingBox();
      assert.ok(box && box.y + box.height < tools.y, width + "px 阶段说明被回放条遮挡");
    }
    for (const name of controls) {
      const role = name === "事件进度" ? "slider" : "button";
      const box = await board.getByRole(role, { name, exact: true }).boundingBox();
      assert.ok(box && box.width > 0 && box.height > 0 && box.x >= area.x - 1 && box.y >= area.y - 1 &&
        box.x + box.width <= area.x + area.width + 1 && box.y + box.height <= area.y + area.height + 1,
        width + "px " + name + " 超出执行路径");
      for (const other of seen) {
        assert.ok(box.x + box.width <= other.x + 1 || other.x + other.width <= box.x + 1 ||
          box.y + box.height <= other.y + 1 || other.y + other.height <= box.y + 1,
          width + "px " + name + " 与 " + other.name + " 重叠");
      }
      seen.push({ name, ...box });
    }

    // 直接点击回环，确保没有被浮动控件拦截，且只打开当前失败事件。
    await board.getByRole("button", { name: "批测转修复，查看事件" }).click();
    const event = dialog.locator("button[data-event-index]");
    await event.first().waitFor();
    assert.equal(await event.count(), 1);
    assert.equal(await event.getAttribute("data-event-index"), "5");
    assert.match(await event.innerText(), /验证失败/);
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });
  }
}

async function checkFullPathReplay(page) {
  const board = page.getByRole("region", { name: "执行路径" });
  await board.getByRole("button", { name: "W1–W8 完整路径" }).click();
  await board.locator('[data-node-id="05-fix"][data-state="active"]').waitFor();
  assert.match(await board.locator(".path-summary").innerText(), /主线完成\s*3\s*\/\s*9/);
  const marks = board.locator(".event-track i");
  assert.equal(await marks.nth(2).getAttribute("data-tone"), "attention");
  assert.equal(await marks.nth(5).getAttribute("data-tone"), "failure");

  for (const width of [1054, 390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    await board.locator(width > 520 ? '.scene[viewBox="0 0 1140 788"]' : '.scene[viewBox="0 0 620 1916"]').waitFor();
    // 检查实际绘制的曲线，折线的外接矩形会包含中间正常经过的整排节点。
    const clear = await board.evaluate(element => {
      const path = element.querySelector("[data-transition] path");
      const nodes = [...element.querySelectorAll(".node-focus")].map(node => node.getBoundingClientRect());
      const matrix = path.getScreenCTM();
      const length = path.getTotalLength();
      for (let i = 0; i <= length; i += 4) {
        const { x, y } = path.getPointAtLength(i).matrixTransform(matrix);
        if (nodes.some(box => x > box.left && x < box.right && y > box.top && y < box.bottom)) return false;
      }
      return true;
    });
    assert.ok(clear, width + "px 修复回跳线穿过节点");
  }
  await page.setViewportSize({ width: 1280, height: 844 });
  await board.getByRole("button", { name: "批测转修复，查看事件" }).click();
  await page.locator('dialog [data-event-index="5"]').waitFor();
  await page.keyboard.press("Escape");
}

async function checkHistory(page) {
  const button = name => page.getByRole("button", { name, exact: true });
  const progress = page.getByRole("slider", { name: "事件进度" });
  const dialog = page.getByRole("dialog");
  const logs = page.getByRole("region", { name: "耗时分布" }).locator("[data-log]");

  // 共八条记录。界面编号始于 1，搜索结果需保留原始的零基索引。
  assert.equal(await progress.getAttribute("min"), "1");
  assert.equal(await progress.getAttribute("max"), "8");
  await button("查看日志").click();
  const search = dialog.getByLabel("搜索事件", { exact: true });
  const events = dialog.locator("button[data-event-index]");
  for (const [query, index] of [["打包与沉淀", 7], ["完成开发", 4], ["等待验收环境", 2]]) {
    await search.fill(query);
    await dialog.locator(`button[data-event-index="${index}"]`).waitFor();
    await events.nth(1).waitFor({ state: "hidden" });
    assert.equal(await events.getAttribute("data-event-index"), String(index), query);
  }
  await events.click();
  await dialog.waitFor({ state: "hidden" });
  await button("返回实时").waitFor();
  await waitForStatus(page, "已暂停");
  assert.equal(await progress.inputValue(), "3");
  assert.equal(await logs.count(), 0, "回放暂停事件时不应提前显示后续验证日志");
  await page.waitForURL(/event=3$/);
  await page.reload();
  await waitForStatus(page, "已暂停");
  assert.equal(await progress.inputValue(), "3", "刷新回放链接后应定位到相同事件");

  await button("下一事件").click();
  await waitForStatus(page, "运行中");
  assert.equal(await progress.inputValue(), "4");
  await button("上一事件").click();
  await waitForStatus(page, "已暂停");
  assert.equal(await progress.inputValue(), "3");

  await progress.press("Home");
  await waitForNode(page, "02-plan");
  assert.equal(await progress.inputValue(), "1");
  await progress.press("End");
  await progress.press("ArrowLeft");
  await progress.press("ArrowLeft");
  await waitForNode(page, "05-fix");
  assert.equal(await progress.inputValue(), "6");
  assert.match(await page.locator(".event-preview").innerText(), /#6[\s\S]*验证失败/);
  await progress.press("Escape");
  await page.locator(".event-preview").waitFor({ state: "hidden" });
  await page.locator("[data-transition]").first().waitFor();
  assert.equal(await logs.count(), 1, "回放失败时只能查看当时的验证输出");
  await checkPathControls(page);
  await checkFullPathReplay(page);

  await button("返回实时").click();
  await button("实时只读").waitFor();
  await waitForNode(page, "07-consolidate");
  assert.equal(await progress.inputValue(), "8");
  assert.equal(await logs.count(), 2);
}

async function checkBinding(browser, address) {
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", error => {
    console.error(error);
    errors.push(error.message);
  });
  page.setDefaultTimeout(12_000);

  await page.goto(address);
  await waitForNode(page, "02-plan");
  assert.equal(await page.locator(".full-stage").count(), 10);
  await page.getByRole("button", { name: "W2 / W3 规格与取批 · 执行中", exact: true }).waitFor();
  await page.getByRole("button", { name: "W1 准备恢复 · 已完成", exact: true }).click();
  await page.getByRole("dialog", { name: "执行日志" }).waitFor();
  assert.equal(await page.locator("button[data-event-index]").count(), 1);
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "五阶段概览", exact: true }).click();
  assert.ok((await page.locator("#project").innerText()).includes(basename(root)));
  cli("next");
  await waitForNode(page, "03-implement");
  expectInterruption("block", "--reason", "等待验收环境");
  await waitForStatus(page, "已暂停");
  cli("resume", "--note", "验收环境已恢复");
  await waitForStatus(page, "运行中");
  await waitForNode(page, "03-implement");
  cli("next");
  await waitForNode(page, "06-batch-qa");

  // 将标记拆开，排除仅显示命令行参数却没有读到实际输出的情况。
  expectInterruption("verify", "--", process.execPath, "-e",
    "console.error('binding-' + 'failed'); process.exitCode = 1");
  await waitForNode(page, "05-fix");
  await page.locator("[data-transition]").first().waitFor();
  await page.locator("[data-log]").first().click();
  await page.getByRole("dialog").filter({ hasText: "binding-failed" }).waitFor();
  await page.keyboard.press("Escape");
  cli("next", "--note", "移除测试命令里的故意失败，重新执行批测");
  await waitForNode(page, "06-batch-qa");
  cli("verify", "--", process.execPath, "-e", "console.log('binding-' + 'check')");
  await waitForNode(page, "07-consolidate");
  await page.getByRole("button", { name: "运行概览" }).click();
  await page.getByRole("button", { name: "项目体检" }).click();
  await page.getByText("核验通过 1 份日志与审查报告").waitFor();
  const forecast = page.getByRole("region", { name: "串并行预演" });
  await forecast.getByText(/3 项待办中，2 项代码任务/).waitFor();
  await forecast.locator("summary").click();
  await forecast.getByText(/T-FAQ-01、T-FAQ-02 暂无同规模配对/).waitFor();
  for (const width of [390, 320, 1280]) {
    await page.setViewportSize({ width, height: 844 });
    assert.ok(await forecast.isVisible());
    assert.ok(await page.locator(".panel-body").evaluate(el => el.scrollWidth <= el.clientWidth + 1),
      width + "px 项目体检区域溢出");
  }
  await page.getByRole("button", { name: "重新检查" }).click();
  await page.getByText("核验通过 1 份日志与审查报告").waitFor();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "自进化" }).click();
  const learning = page.getByRole("region", { name: "项目经验" });
  await learning.getByText("修复后验证通过").waitFor();
  await learning.getByText(/样本不足/).waitFor();
  assert.deepEqual(await learning.locator("dd").allTextContents(), ["1 批", "1 次", "0 次", "1 条"]);
  await page.waitForURL(/panel=learning/);
  await page.reload();
  await learning.getByText("修复后验证通过").waitFor();
  await learning.locator(".learning-note").getByRole("button", { name: /#7 / }).click();
  await page.locator('button[data-event-index="6"]').waitFor();
  await page.keyboard.press("Escape");
  await checkHistory(page);
  await page.locator("[data-log]").last().click();
  await page.getByRole("dialog").filter({ hasText: "binding-check" }).waitFor();
  await page.keyboard.press("Escape");
  await page.locator("#project").click();
  await page.locator('button[data-project="demo"]').click();
  await page.locator("#project").filter({ hasText: "yd-github-02" }).waitFor();
  await page.getByTestId("live-node").waitFor({ state: "hidden" });
  assert.deepEqual(errors, []);
}

let server;
let browser;
try {
  initializeProject();
  server = spawn(process.execPath, ["scripts/preview.mjs", "--project", root], {
    cwd: source, env: { ...process.env, PORT: "0" }, windowsHide: true,
    stdio: ["ignore", "pipe", "inherit"],
  });
  const address = await serverAddress(server);
  browser = await chromium.launch({
    headless: true,
    executablePath: process.env.FLOW_BROWSER || undefined,
    channel: !process.env.FLOW_BROWSER && process.platform === "win32" ? "msedge" : undefined,
  });
  await checkBinding(browser, address);
  console.log("PASS · CLI 状态同步、暂停恢复、失败与修复、多尺寸回放控件与回环详情、自进化统计与证据跳转、事件检索与步进、历史日志隔离、返回实时与切回示例");
} finally {
  try {
    await browser?.close();
  } finally {
    if (server?.pid && server.exitCode === null && server.signalCode === null) {
      const stopped = once(server, "exit");
      server.kill();
      await stopped;
    }
    const target = realpathSync(root);
    assert.equal(dirname(target), scratch);
    assert.ok(basename(target).startsWith("ui-binding-"));
    rmSync(target, { recursive: true, maxRetries: 3 });
  }
}

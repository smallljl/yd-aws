// 直接打开构建出的单文件，断开网络验收 React 回放和桌面、手机布局。
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const entry = process.argv.indexOf("--module");
const { chromium } = require(entry >= 0 ? process.argv[entry + 1] : "playwright-core");
const scratch = new URL("../.scratch/", import.meta.url);
mkdirSync(scratch, { recursive: true });
const browser = await chromium.launch({
  headless: true,
  executablePath: process.env.FLOW_BROWSER || undefined,
  channel: !process.env.FLOW_BROWSER && process.platform === "win32" ? "msedge" : undefined,
});

async function checkLayout(page, filename) {
  const { width } = page.viewportSize();
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    width + "px 页面出现横向滚动条");
  for (const name of ["执行路径", "阶段详情", "耗时分布"]) {
    const box = await page.getByRole(name === "阶段详情" ? "complementary" : "region", { name }).boundingBox();
    assert.ok(box && box.width > 0 && box.height > 0 && box.x >= -1 && box.x + box.width <= width + 1,
      name + " 超出 " + width + "px 可视区域");
  }
  await page.screenshot({ path: fileURLToPath(new URL(filename, scratch)), fullPage: true });
}

async function checkStageArt(page, selector, expected) {
  // 只比较图案，排除底座、状态徽章和节点文字带来的差异。
  const icons = await page.locator(selector).evaluateAll(stages => stages.map(stage => {
    const art = stage.querySelector(".stage-art");
    const box = art?.getBoundingClientRect();
    return box?.width && box.height ? art.innerHTML : null;
  }));
  assert.equal(icons.length, expected, "执行路径节点数量不符");
  assert.ok(icons.every(Boolean), "每个节点都应显示图标");
  assert.equal(new Set(icons).size, expected, "执行路径中的节点图标不应重复");
}

async function checkReplay(page) {
  const button = name => page.getByRole("button", { name, exact: true });
  const slider = page.getByRole("slider", { name: "回放时间" });
  const details = page.getByRole("complementary", { name: "阶段详情" });
  const dialog = page.getByRole("dialog");
  async function inspectPanel(name, content) {
    await button(name).click();
    await dialog.waitFor();
    if (content) assert.match(await dialog.innerText(), content);
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });
  }

  // 固定计时器，避免不同机器的渲染耗时影响时间轴和倍速断言。
  const start = new Date("2026-01-01T00:00:00Z");
  await page.clock.install({ time: start });
  await page.clock.pauseAt(new Date(start.getTime() + 60_000));
  await page.goto(new URL("../dist/index.html", import.meta.url).href);
  await button("暂停回放").waitFor();
  await checkStageArt(page, ".full-stage", 10);
  await button("W1 准备恢复 · 已完成").waitFor();
  await button("W7a 打包沉淀 · 已完成").waitFor();
  await button("W7b 硬门提交 · 待执行").waitFor();
  await button("五阶段概览").click();
  await checkStageArt(page, ".stage[data-stage]", 5);
  await checkLayout(page, "flow-desktop.png");
  assert.match(await details.innerText(), /SESSION\.md/);
  assert.equal(await slider.getAttribute("aria-valuetext"), "02:47");
  await button("暂停回放").click();

  await button("放大").click();
  assert.equal(await button("重置缩放").innerText(), "110%");
  await button("重置缩放").click();
  assert.equal(await button("重置缩放").innerText(), "100%");
  await button("缩小").click();
  assert.equal(await button("重置缩放").innerText(), "90%");
  await button("全屏查看").click();
  await button("退出全屏").waitFor();
  const board = await page.getByRole("region", { name: "执行路径" }).boundingBox();
  assert.equal(board.height, page.viewportSize().height);
  await page.keyboard.press("Escape");
  await button("全屏查看").waitFor();
  assert.equal(await button("重置缩放").innerText(), "100%");

  await button("任务规划 · 已完成").click();
  await details.getByRole("heading", { name: "任务规划", level: 2 }).waitFor();
  await button("发布交付 · 待执行").press("Enter");
  await details.getByRole("heading", { name: "发布交付", level: 2 }).waitFor();
  await button("Codex CR · 执行中").click();
  await inspectPanel("对比两轮差异", /SESSION\.md/);
  await inspectPanel("触发补审", /SESSION\.md/);
  await inspectPanel("查看日志", /SESSION\.md/);
  for (const name of ["运行概览", "审查记录", "性能分析", "设置"]) await inspectPanel(name);

  for (const [label, time, status] of [
    ["本次补审", "02:47", "补审中"],
    ["回归验证", "00:54", "验证中"],
    ["首次审查", "00:00", "审查中"],
  ]) {
    await button("跳到" + label).click();
    assert.equal(await slider.getAttribute("aria-valuetext"), time);
    await page.getByText(status, { exact: true }).waitFor();
  }

  await page.getByRole("combobox", { name: "播放速度" }).selectOption("4");
  await button("继续回放").click();
  await page.clock.runFor(2000);
  await button("暂停回放").click();
  assert.equal(Number(await slider.inputValue()), 8);
  await page.clock.runFor(1000);
  assert.equal(Number(await slider.inputValue()), 8);

  const { x, y, width, height } = await slider.boundingBox();
  await page.mouse.move(x + width * .04, y + height / 2);
  await page.mouse.down();
  await page.mouse.move(x + width / 2, y + height / 2, { steps: 8 });
  await page.mouse.up();
  assert.ok(Math.abs(Number(await slider.inputValue()) - 107.5) < 2, "时间轴未拖到中间");
  await button("回归验证 · 执行中").waitFor();
  await slider.press("End");
  await button("重新回放").click();
  assert.equal(await slider.getAttribute("aria-valuetext"), "00:00");
  await button("跳到本次补审").click();

  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await checkLayout(page, width === 320 ? "flow-320.png" : "flow-mobile.png");
    await inspectPanel("触发补审", /SESSION\.md/);
  }
  await inspectPanel("对比两轮差异", /SESSION\.md/);
  await button("全屏查看").click();
  await page.locator('.path-board[data-layout="portrait"]').waitFor();
  const labels = await page.locator(".stage-label").evaluateAll(items =>
    items.map(item => item.getBoundingClientRect().y));
  assert.ok(labels.length === 5 && labels.every((y, i) => !i || y > labels[i - 1]), "竖屏全屏应从上到下显示五个阶段");
  await inspectPanel("触发补审", /SESSION\.md/);
  await button("退出全屏").click();
}

try {
  const page = await browser.newPage({ viewport: { width: 1586, height: 992 }, offline: true });
  page.setDefaultTimeout(10_000);
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await checkReplay(page);
  assert.deepEqual(errors, []);
  console.log("PASS · 离线回放、缩放与全屏、节点详情、补审差异、日志、倍速与拖动、桌面与手机布局");
} finally {
  await browser.close();
}

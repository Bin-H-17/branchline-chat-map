import { test, expect } from "@playwright/test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

async function openDemo(page: any) {
  await page.goto("/");
  const dialog = page.getByRole("dialog", { name: "选择会话图谱" });
  await expect(dialog).toBeVisible();
  await page
    .getByRole("button")
    .filter({ hasText: "示例 · 让聊天长成一张地图" })
    .click();
  await expect(page.locator(".react-flow__node").first()).toBeVisible();
}
test("edit, colors, links, persistence, context, checkpoints, theme and screenshots", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await openDemo(page);
  await page.locator('[data-id="demo-0"]').click();
  await page
    .getByLabel("节点标题", { exact: true })
    .fill("把对话整理成可编辑的地图");
  await page
    .getByLabel("节点摘要", { exact: true })
    .fill("这是一条手动结论，Agent 不应自动覆盖。");
  await page.getByRole("button", { name: "保存编辑", exact: true }).click();
  await expect(page.locator('[data-id="demo-0"] strong')).toHaveText(
    "把对话整理成可编辑的地图",
  );
  await page.getByRole("button", { name: "颜色 blue", exact: true }).click();
  await expect(page.locator('[data-id="demo-0"] .topic')).toHaveClass(
    /color-blue/,
  );
  await page.getByRole("button", { name: "附上链接", exact: true }).click();
  await page.getByLabel("名称", { exact: true }).fill("官方扩展文档");
  await page
    .getByLabel("网页链接", { exact: true })
    .fill("https://developers.openai.com/plugins/build/extensions");
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await expect(
    page.locator(".topic strong").filter({ hasText: "官方扩展文档" }),
  ).toBeVisible();
  await page.getByLabel("界面风格").selectOption("graphite");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "graphite");
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "graphite");
  await expect(page.locator('[data-id="demo-0"] strong')).toHaveText(
    "把对话整理成可编辑的地图",
  );
  await page.getByLabel("版本与检查点", { exact: true }).click();
  await page.getByRole("button", { name: "创建检查点" }).click();
  await page.getByLabel("名称", { exact: true }).fill("浏览器验收检查点");
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await expect(
    page.getByText("浏览器验收检查点", { exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "下一轮上下文" }).click();
  await expect(page.getByText("下一轮的上下文", { exact: true })).toBeVisible();
  await expect(
    page.getByRole("button", { name: "附到当前聊天", exact: true }),
  ).toBeDisabled();
  await page.getByLabel("关闭详情", { exact: true }).click();
  mkdirSync("artifacts/screenshots", { recursive: true });
  await page.screenshot({ path: "artifacts/screenshots/graphite.png" });
  await page.getByLabel("界面风格").selectOption("paper");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "paper");
  await expect(page.locator(".react-flow__controls-button").first()).toHaveCSS(
    "background-color",
    "rgb(255, 255, 255)",
  );
  await page.screenshot({ path: "artifacts/screenshots/paper.png" });
  await page.getByLabel("界面风格").selectOption("midnight");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "midnight");
  await page.screenshot({ path: "artifacts/screenshots/midnight.png" });
  await page.setViewportSize({ width: 480, height: 820 });
  await page.getByLabel("切换详情面板", { exact: true }).click();
  await expect(page.locator(".inspector")).toBeVisible();
  await page.screenshot({ path: "artifacts/screenshots/narrow.png" });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBeTruthy();
  expect(errors).toEqual([]);
});
test("drag saves exact positions across reload; rejected script URL leaves no new node", async ({
  page,
}) => {
  await openDemo(page);
  const node = page.locator('[data-id="demo-1"]');
  const before = await node.getAttribute("style");
  const box = (await node.boundingBox())!;
  await page.mouse.move(box.x + 60, box.y + 40);
  await page.mouse.down();
  await page.mouse.move(box.x + 125, box.y + 100, { steps: 12 });
  await page.mouse.up();
  await expect(node).not.toHaveAttribute("style", before!);
  await expect(page.getByText("已保存到本地", { exact: true })).toBeVisible();
  const after = await node.getAttribute("style");
  await page.reload();
  await expect(node).toHaveAttribute("style", after!);
  await page.getByRole("button", { name: "链接", exact: true }).click();
  await page.getByLabel("名称", { exact: true }).fill("恶意链接");
  await page
    .getByLabel("网页链接", { exact: true })
    .fill("javascript:alert(1)");
  await page.getByRole("button", { name: "保存", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("HTTP/HTTPS");
  await expect(
    page.locator(".topic strong").filter({ hasText: "恶意链接" }),
  ).toHaveCount(0);
});

import { expect, test, type Locator } from "@playwright/test";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const demo = pathToFileURL(resolve("dist/Demo.html")).href;

async function insideCanvas(card: Locator) {
  await expect
    .poll(() =>
      card.evaluate((node) => {
        const r = node.getBoundingClientRect();
        const canvas = node.closest(".canvas")!.getBoundingClientRect();
        return (
          r.width > 180 &&
          r.left >= canvas.left &&
          r.top >= canvas.top &&
          r.right <= canvas.right &&
          r.bottom <= canvas.bottom
        );
      }),
    )
    .toBe(true);
}

for (const [width, height] of [
  [360, 640],
  [420, 820],
  [768, 850],
  [1440, 900],
]) {
  test(`offline demo keeps edits, switches branches and returns twice at ${width}px`, async ({
    page,
  }) => {
    const unexpected: string[] = [];
    page.on("request", (r) => {
      if (/^https?:/.test(r.url())) unexpected.push(r.url());
    });
    page.on("pageerror", (e) => unexpected.push(e.message));
    await page.setViewportSize({ width, height });
    await page.goto(demo);
    const handoff = page.getByRole("button", { name: "下一轮上下文" });
    const preview = page.locator(".context-list");
    const json = page.locator(".context-json");
    const toggle = page.getByRole("switch", { name: "下一轮带入图谱" });
    const anchor = page.locator(".branch-anchor");
    await expect(anchor).toHaveText("地铁降噪");
    const open = async () => {
      if ((await handoff.getAttribute("aria-expanded")) === "false")
        await handoff.click();
      await expect(preview).toBeVisible();
    };
    await open();
    await expect(preview).toContainText("200 元");
    await insideCanvas(page.locator('.react-flow__node[data-id="metro"]'));
    if (width === 1440) {
      // The only image in the public release is always drawn from this in-memory fixture.
      await page.getByLabel("界面风格").selectOption("solarized-light");
      await expect(page.locator("html")).toHaveAttribute(
        "data-theme",
        "solarized-light",
      );
      await page.evaluate(() => document.fonts.ready);
      await page.waitForTimeout(450);
      await page.screenshot({
        path: "artifacts/screenshots/solarized-light.png",
        animations: "disabled",
      });
    }
    await page.getByRole("button", { name: "改预算" }).click();
    const input = page.getByLabel("节点摘要");
    await expect(input).toHaveValue("预算上限 200 元。");
    await input.fill("预算上限 300 元。");
    const save = page.getByRole("button", { name: "保存编辑" });
    await expect(save).toBeInViewport({ ratio: 1 });
    await insideCanvas(page.locator('.react-flow__node[data-id="budget"]'));
    await save.click();
    await expect(preview).toBeVisible();
    await expect(preview.getByText("预算上限 300 元。")).toBeInViewport({
      ratio: 1,
    });
    await expect(json).not.toContainText("200 元");
    await expect(json).toContainText("300 元");
    await page.getByText("预览图谱上下文", { exact: true }).click();
    await json.scrollIntoViewIfNeeded();
    await page.getByRole("button", { name: "聊跑步" }).click();
    await expect(anchor).toHaveText("跑步防水");
    await expect(json).not.toContainText("300 元");
    await expect(preview.locator(".current")).toBeInViewport({ ratio: 1 });
    await page.getByLabel("切换讨论位置").selectOption("fit");
    await expect(anchor).toHaveText("佩戴稳固性");
    await expect(json).not.toContainText("300 元");
    await page.getByRole("button", { name: /返回话题 · 跑步/ }).click();
    await expect(anchor).toHaveText("跑步防水");
    await page.getByRole("button", { name: /返回话题 · 地铁/ }).click();
    await expect(anchor).toHaveText("地铁降噪");
    await expect(page.getByRole("button", { name: /返回话题/ })).toHaveCount(0);
    await expect(preview).toContainText("300 元");
    expect(
      JSON.parse((await json.textContent())!).nodes.map(
        (n: { id: string }) => n.id,
      ),
    ).toEqual(["metro", "budget", "needs"]);
    await toggle.uncheck();
    await expect(json).toHaveCount(0);
    await expect(handoff).toContainText("回传已关");
    await toggle.check();
    await expect(preview).toContainText("300 元");
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
    ).toBe(true);
    await page.reload();
    await expect(anchor).toHaveText("地铁降噪");
    await open();
    await expect(preview).toContainText("200 元");
    await expect(preview).not.toContainText("300 元");
    expect(
      await page.evaluate(() => localStorage.length + sessionStorage.length),
    ).toBe(0);
    expect(unexpected).toEqual([]);
  });
}

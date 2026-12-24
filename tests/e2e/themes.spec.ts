import { test, expect } from "@playwright/test";

test("editor color themes persist and style the full canvas in wide and narrow panels", async ({
  page,
}) => {
  await page.goto("/");
  await page
    .getByRole("button")
    .filter({ hasText: "示例 · 让聊天长成一张地图" })
    .click();
  const themes = [
    ["solarized-light", "light", "rgb(253, 246, 227)"],
    ["solarized-dark", "dark", "rgb(0, 43, 54)"],
    ["vscode-light", "light", "rgb(255, 255, 255)"],
    ["vscode-dark", "dark", "rgb(30, 30, 30)"],
  ];
  for (const [theme, mode, canvas] of themes) {
    await page.getByLabel("界面风格").selectOption(theme);
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    await expect(page.locator(".react-flow")).toHaveClass(
      new RegExp(`\\b${mode}\\b`),
    );
    await expect(page.locator(".canvas")).toHaveCSS("background-color", canvas);
    await page.reload();
    await expect(page.getByLabel("界面风格")).toHaveValue(theme);
    await expect(page.locator("html")).toHaveCSS("color-scheme", mode);
    // Main, secondary and button text remain legible on their actual surfaces.
    const contrast = await page.evaluate(() => {
      const style = getComputedStyle(document.documentElement);
      const rgb = (color: string) => {
        const el = document.createElement("span");
        el.style.color = color;
        document.body.append(el);
        const values = getComputedStyle(el)
          .color.match(/[\d.]+/g)!
          .slice(0, 3)
          .map(Number);
        el.remove();
        return values.map((v) => {
          v /= 255;
          return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
        });
      };
      const light = (token: string) =>
        rgb(style.getPropertyValue(token)).reduce(
          (v, c, i) => v + c * [0.2126, 0.7152, 0.0722][i],
          0,
        );
      const ratio = (a: string, b: string) =>
        (Math.max(light(a), light(b)) + 0.05) /
        (Math.min(light(a), light(b)) + 0.05);
      return [
        ratio("--text", "--surface"),
        ratio("--muted", "--surface"),
        ratio("--on-accent", "--accent"),
      ];
    });
    expect(
      contrast.every((value) => value >= 4.5),
      `${theme}: ${contrast.join(", ")}`,
    ).toBeTruthy();
    if (theme === "solarized-light") {
      await page.locator('[data-id="demo-3"] .discuss').click();
      await expect(
        page.locator('[data-id="demo-3"] .current-topic'),
      ).toBeVisible();
      const finder = page.getByRole("dialog", { name: "查找话题" });
      await page.getByRole("button", { name: "查找话题" }).click();
      await finder.getByRole("textbox").fill("探索");
      await finder.getByRole("button", { name: /从这里聊 · 继续探索/ }).click();
      await expect(
        page.locator('[data-id="demo-4"] .current-topic'),
      ).toBeVisible();
      await expect(
        page.getByRole("button", { name: /返回话题 · 稳定/ }),
      ).toBeVisible();
      await page.reload();
      await expect(
        page.getByRole("button", { name: /返回话题 · 稳定/ }),
      ).toBeVisible();
      await expect(page.locator(".inspector")).toHaveCount(0);
      await page.getByRole("button", { name: "查找话题" }).click();
      await expect(finder.getByRole("textbox")).toBeFocused();
      await page.screenshot({ path: "artifacts/qa/nav-finder.png" });
      await finder.getByRole("textbox").press("Escape");
      // Let the focus animation finish before framing the full graph.
      await page.waitForTimeout(500);
      await page.locator(".react-flow__controls-fitview").click();
      await page.waitForTimeout(450);
    }
    await page.screenshot({ path: `artifacts/screenshots/${theme}.png` });
    if (theme === "solarized-light") {
      await page.getByRole("button", { name: "恢复全局上下文" }).click();
      await expect(page.locator(".branch-anchor")).toHaveCount(0);
    }
  }
  await page.getByLabel("界面风格").selectOption("solarized-light");
  await page.setViewportSize({ width: 480, height: 820 });
  await expect(page.getByLabel("界面风格")).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBeTruthy();
  await page.screenshot({
    path: "artifacts/screenshots/solarized-light-narrow.png",
  });
});

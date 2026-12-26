import { test, expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { createTempDirs } from "../fixtures/temp";
import { Store, stableId } from "../../server/store";
import { runHook } from "../../server/hooks";
import { seedDemo } from "../../server/demo";
import { dispatch } from "../../server/service";
import { compileContext } from "../../shared/model";

const tempDir = createTempDirs(test.afterEach);

test("a completed turn offers a local excerpt until an edited summary is saved", async ({
  page,
}) => {
  const h = await mount(page);
  const turn = { session_id: "excerpt", turn_id: "one" };
  const id = stableId("b", turn.session_id);
  const node = stableId("n", turn.turn_id);
  try {
    runHook(
      { ...turn, hook_event_name: "UserPromptSubmit", prompt: "预算多少？" },
      h.store,
    );
    runHook(
      {
        ...turn,
        hook_event_name: "Stop",
        last_assistant_message: "上限暂定 200 元。",
      },
      h.store,
    );
    const initial = h.store.get(id);
    await h.hostOpen(initial);
    const card = h.app.locator(`.react-flow__node[data-id="${node}"]`);
    await expect(card).toContainText("本地摘录");
    await expect(card).toContainText("上限暂定 200 元");
    await card.click();
    const editor = h.app.getByLabel("节点摘要", { exact: true });
    const draft = h.app.getByRole("button", {
      name: "用摘录起草",
      exact: true,
    });
    await draft.click();
    await expect(editor).toHaveValue(/上限暂定 200 元/);
    const decision = "最终上限 300 元。";
    await editor.fill(decision);
    expect(h.store.get(id)).toEqual(initial);
    await h.app.getByRole("button", { name: "保存编辑", exact: true }).click();
    await expect
      .poll(() => h.store.get(id).nodes[0])
      .toMatchObject({
        summary: decision,
        origin: "user",
        locked: true,
      });
    expect(h.store.reflect(id, node, "旧预算", "200 元", 1).skipped).toBe(true);
    await page.reload();
    await expect(h.app.locator('[data-id="demo-0"]')).toBeVisible();
    await h.hostOpen(h.store.get(id));
    await expect(card).toContainText(decision);
    await expect(card).not.toContainText("本地摘录");
    await card.click();
    await expect(editor).toHaveValue(decision);
    await expect(draft).toHaveCount(0);
  } finally {
    h.store.close();
  }
});

test("a narrow panel edits the actual handoff and the next captured leaf stays in view", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 785 });
  const h = await mount(page);
  const session_id = "narrow";
  const id = stableId("b", session_id);
  const capture = (turn_id: string, prompt: string) =>
    runHook(
      {
        session_id,
        turn_id,
        hook_event_name: "UserPromptSubmit",
        prompt,
      },
      h.store,
    ).hookSpecificOutput!.additionalContext;
  const first = stableId("n", "0");
  try {
    for (let i = 0; i < 14; i++) {
      const turn_id = String(i);
      capture(turn_id, i === 13 ? "原价上限 200 元" : "公开问题 " + i);
      if (i !== 13)
        h.store.reflect(
          id,
          stableId("n", turn_id),
          "讨论 " + i,
          "决定 " + i,
          1,
        );
      runHook(
        {
          session_id,
          turn_id,
          hook_event_name: "Stop",
          last_assistant_message: i === 13 ? "旧答复 200 元" : "公开答复 " + i,
        },
        h.store,
      );
      if (!i)
        h.store.mutate(id, h.store.revision(id), { type: "focus", id: first });
    }
    const before = h.store.get(id);
    const app = h.app;
    await h.hostOpen(before);
    const anchor = app.locator(".branch-anchor");
    await expect(anchor).toContainText("200 元");
    const card = (n: string) =>
      app.locator(`.react-flow__node[data-id="${n}"]`);
    await expect(card(before.focusId!)).toBeInViewport({ ratio: 1 });
    await app.locator(".handoff").click();
    await app.locator(".preview-item.current button").click();
    const summary = app.getByLabel("节点摘要", { exact: true });
    await summary.fill("采购上限改为 300 元。");
    await app.getByLabel("关闭详情", { exact: true }).click();
    await expect(summary).toHaveValue("采购上限改为 300 元。");
    await app.getByRole("button", { name: "保存编辑", exact: true }).click();
    const wire = app.locator(".context-json");
    await expect(app.locator(".preview-item.current")).toContainText("300 元");
    await expect(app.locator(".context-list")).not.toContainText("200 元");
    await expect(wire).not.toContainText("200 元");
    const next = await wire.textContent();
    expect(next).toEqual(compileContext(h.store.get(id)).text);
    const delivered = capture("14", "预算是多少？");
    expect(delivered.slice(delivered.indexOf('{"schema":'))).toBe(next);
    const leaf = stableId("n", "14");
    expect(h.store.get(id).focusId).toBe(leaf);
    await expect(anchor).toContainText("预算是多少？", { timeout: 8000 });
    await expect(card(leaf)).toBeInViewport({ ratio: 1 });
    await expect(app.locator(".preview-meta")).toContainText("15 项");
    await expect(wire).toContainText("300 元");
    await expect(wire).not.toContainText("200 元");
    await h.hostOpen(h.other);
    await expect(app.locator(".board-name")).toContainText("另一张图谱");
    await expect(wire).not.toContainText("300 元");
  } finally {
    h.store.close();
  }
});

test("find a distant topic without changing context, jump, return and check the host payload", async ({
  page,
}) => {
  const h = await mount(page);
  try {
    const app = h.app;
    const board = () => h.store.get(h.initial.id);
    const latest = () =>
      h.delivered.filter((m) => m.method === "ui/update-model-context").at(-1)
        ?.params.content[0]?.text;
    const sentIds = () =>
      JSON.parse(latest().slice(latest().indexOf('{"schema":')))
        .nodes.map((node: { id: string }) => node.id)
        .sort();
    const search = app.getByRole("button", { name: "查找话题" });
    const finder = app.getByRole("dialog", { name: "查找话题" });
    const query = finder.getByRole("textbox");
    await app.locator('[data-id="demo-3"] .discuss').click();
    await app.getByRole("button", { name: "下一轮上下文" }).click();
    await app
      .getByRole("button", { name: "附到当前聊天", exact: true })
      .click();
    await expect.poll(latest).toContain(compileContext(board()).text);
    const original = board();
    await app.getByRole("button", { name: "想法", exact: true }).click();
    await expect(
      app
        .getByRole("dialog", { name: "编辑内容" })
        .locator(".note-destination"),
    ).toContainText(
      original.nodes.find((n) => n.id === original.focusId)!.title,
    );
    await app.getByLabel("关闭编辑").click();
    await page.setViewportSize({ width: 390, height: 820 });
    await search.click();
    await expect(query).toBeFocused();
    await query.fill("不存在的题目");
    await expect(finder.getByText(/没有匹配/)).toBeVisible();
    await query.fill("原始对话");
    await finder.getByRole("button", { name: /查看 · 继续探索/ }).click();
    await expect(finder).toHaveCount(0);
    expect(board().revision).toBe(original.revision);
    expect(board().focusId).toBe("demo-3");
    await search.click();
    await query.fill("继续探索");
    await finder.getByRole("button", { name: /从这里聊 · 继续探索/ }).click();
    await expect.poll(() => board().focusId).toBe("demo-4");
    await expect.poll(latest).toContain(compileContext(board()).text);
    expect(latest()).not.toContain("demo-3");
    expect(sentIds()).toEqual([
      "demo-0",
      "demo-2",
      "demo-4",
      "demo-file",
      "demo-link",
    ]);
    const back = app.getByRole("button", { name: /返回话题 · 稳定/ });
    await expect(back).toBeVisible();
    expect(
      await app
        .locator("html")
        .evaluate((el) => el.scrollWidth <= el.clientWidth),
    ).toBe(true);
    await back.click();
    await expect.poll(() => board().focusId).toBe("demo-3");
    await expect.poll(latest).toContain(compileContext(board()).text);
    expect(latest()).not.toContain("demo-4");
    expect(sentIds()).toEqual(["demo-0", "demo-1", "demo-3"]);
    expect(board().edges).toEqual(original.edges);
    await expect(app.getByRole("button", { name: /返回话题/ })).toHaveCount(0);
    await search.click();
    await query.fill("预算草稿");
    await h.hostOpen(h.other);
    await expect(finder).toHaveCount(0);
    await expect(app.getByRole("button", { name: /返回话题/ })).toHaveCount(0);
    await search.click();
    await expect(query).toHaveValue("");
    await query.press("Escape");
    await expect(finder).toHaveCount(0);
  } finally {
    h.store.close();
  }
});

test("the finder distinguishes duplicate titles, excluded nodes and a failed switch", async ({
  page,
}) => {
  const h = await mount(page);
  try {
    const app = h.app;
    const change = (operation: object) =>
      h.store.mutate(h.initial.id, h.store.revision(h.initial.id), operation);
    change({ type: "focus", id: "demo-3" });
    for (const id of ["demo-3", "demo-4"])
      change({ type: "edit", id, patch: { title: "两种方案" } });
    await h.hostOpen(
      change({ type: "edit", id: "demo-3", patch: { included: false } }),
    );
    await expect(app.locator(".branch-anchor")).toContainText("两种方案");
    await app.getByRole("button", { name: "查找话题" }).click();
    const finder = app.getByRole("dialog", { name: "查找话题" });
    await finder.getByRole("textbox").fill("两种 方案");
    await expect(finder.locator(".finder-row")).toHaveCount(2);
    await expect(finder.getByText("当前 · 已排除")).toBeVisible();
    await expect(
      finder.getByRole("button", { name: /查看 · 两种方案 · 4/ }),
    ).toContainText("形态");
    await expect(
      finder.getByRole("button", { name: /查看 · 两种方案 · 5/ }),
    ).toContainText("上下文");
    h.conflictOnce("focus");
    await finder
      .getByRole("button", { name: /从这里聊 · 两种方案 · 5/ })
      .click();
    await expect(app.getByRole("alert")).toBeVisible();
    const current = h.store.get(h.initial.id);
    expect(current.focusId).toBe("demo-3");
    expect(current.returnId).toBeUndefined();
  } finally {
    h.store.close();
  }
});

test("choose a branch, bring back one summary and retrace it in the same panel", async ({
  page,
}) => {
  const h = await mount(page);
  try {
    const app = h.app;
    const where = app.getByLabel("切换讨论位置");
    const focus = () => h.store.get(h.initial.id).focusId;
    await app.locator('[data-id="demo-3"] .discuss').click();
    await expect.poll(focus).toBe("demo-3");
    await expect(
      app.locator('[data-id="demo-3"] .current-topic'),
    ).toBeVisible();
    await where.selectOption("demo-0");
    await expect.poll(focus).toBe("demo-0");
    await where.selectOption("demo-2");
    await expect.poll(focus).toBe("demo-2");
    await app.locator('[data-id="demo-1"] strong').click();
    expect(focus()).toBe("demo-2");
    await app.getByRole("button", { name: "把摘要引用到当前分支" }).click();
    await expect(
      app.getByRole("button", { name: "当前分支已引用摘要" }),
    ).toBeDisabled();
    await app.getByRole("button", { name: "下一轮上下文" }).click();
    await app.getByText("预览图谱上下文", { exact: true }).click();
    const data = JSON.parse(
      (await app.locator(".context-json").textContent())!,
    );
    expect(data.nodes.map((n: { id: string }) => n.id)).toEqual([
      "demo-2",
      "demo-1",
      "demo-0",
    ]);
    expect(data.nodes[1].summaryOnly).toBe(true);
    expect(data.nodes[1].turns).toHaveLength(0);
    await app
      .getByRole("button", { name: "附到当前聊天", exact: true })
      .click();
    await expect
      .poll(() =>
        h.delivered.some((m) =>
          m.params?.content?.[0]?.text?.includes(JSON.stringify(data)),
        ),
      )
      .toBe(true);
    await app.getByLabel("关闭详情", { exact: true }).click();
    await page.setViewportSize({ width: 390, height: 820 });
    await where.selectOption("demo-4");
    await expect.poll(focus).toBe("demo-4");
    await expect(app.locator(".branch-anchor")).toContainText("继续探索");
    expect(
      await app
        .locator("html")
        .evaluate((el) => el.scrollWidth <= el.clientWidth),
    ).toBe(true);
    await app.getByRole("button", { name: "恢复全局上下文" }).click();
    await expect.poll(focus).toBeNull();
  } finally {
    h.store.close();
  }
});

async function mount(page: Page, options: { clearFailure?: boolean } = {}) {
  const store = new Store(tempDir());
  try {
    return await mountHost(page, store, options);
  } catch (error) {
    store.close();
    throw error;
  }
}

async function mountHost(
  page: Page,
  store: Store,
  options: { clearFailure?: boolean },
) {
  seedDemo(store);
  const initial = store.get(String(store.list()[0].id));
  const other = store.importBoard({ ...initial, title: "另一张图谱" });
  const delivered: any[] = [];
  let clearAttempts = 0,
    failClear = !!options.clearFailure;
  let releaseGet: (() => void) | undefined,
    delayGet = false,
    getStarted = false;
  let releaseSave: (() => void) | undefined,
    delaySave = false,
    saveStarted = false;
  const listQueries: string[] = [];
  let resumeSearch: (() => void) | undefined;
  let delayHistory = false,
    historyStarted = false;
  let conflictOperation: string | undefined;
  const historyReleases: (() => void)[] = [];
  await page.exposeFunction("hostCall", async (c: any) => {
    if (c.action === "list") {
      listQueries.push(c.query);
      if (c.query === "迟到") {
        await new Promise<void>((resolve) => (resumeSearch = resolve));
        throw Error("过期的搜索错误");
      }
    }
    if (c.action === "history" && c.id === initial.id && delayHistory) {
      historyStarted = true;
      const result = dispatch(store, c);
      await new Promise<void>((r) => historyReleases.push(r));
      return result;
    }
    if (c.action === "get" && c.id === other.id && delayGet) {
      getStarted = true;
      await new Promise<void>((r) => (releaseGet = r));
      delayGet = false;
    }
    if (
      delaySave &&
      (c.action === "restore" ||
        (c.action === "mutate" && c.operation.type === "edit"))
    ) {
      saveStarted = true;
      await new Promise<void>((r) => (releaseSave = r));
      delaySave = false;
    }
    if (c.action === "mutate" && c.operation.type === conflictOperation) {
      conflictOperation = undefined;
      store.mutate(c.id, store.revision(c.id), {
        type: "rename",
        title: "外部修订",
      });
    }
    return dispatch(store, c);
  });
  await page.exposeFunction("hostBridge", (m: any) => {
    if (m.method === "ui/update-model-context" && !m.params.content.length) {
      clearAttempts++;
      if (failClear) {
        failClear = false;
        throw Error("模拟清空失败");
      }
    }
    delivered.push(m);
    return {};
  });
  await page.route("http://widget.test/", (r) =>
    r.fulfill({
      contentType: "text/html; charset=utf-8",
      body: readFileSync("dist/ui.html", "utf8"),
    }),
  );
  await page.route("http://host.test/", (r) =>
    r.fulfill({
      contentType: "text/html; charset=utf-8",
      body: `<!doctype html><html><head><meta charset="utf-8"></head><body style="margin:0"><iframe sandbox="allow-scripts allow-same-origin" style="width:100vw;height:100vh;border:0" src="http://widget.test/"></iframe><script>
 const initial=${JSON.stringify(initial).replaceAll("<", "\\u003c")};
 addEventListener('message',async event=>{const m=event.data;if(!m||m.jsonrpc!=='2.0')return;try{let result={};
 if(m.method==='ui/initialize')result={protocolVersion:'2026-01-26',hostInfo:{name:'Regression test host',version:'1'},hostCapabilities:{serverTools:{},updateModelContext:{text:{}}},hostContext:{theme:'light',displayMode:'fullscreen'}};
 else if(m.method==='ui/notifications/initialized'){event.source.postMessage({jsonrpc:'2.0',method:'ui/notifications/tool-result',params:{content:[],_meta:{branchline:{board:initial}}}},event.origin);return;}
 else if(m.method==='tools/call')result={content:[],_meta:{branchline:await window.hostCall(m.params.arguments.command)}};
 else if(m.method==='ui/update-model-context')result=await window.hostBridge(m);
 if(m.id!==undefined)event.source.postMessage({jsonrpc:'2.0',id:m.id,result},event.origin);
 }catch(e){event.source.postMessage({jsonrpc:'2.0',id:m.id,error:{code:-32603,message:e.message}},event.origin);}});
 </script></body></html>`,
    }),
  );
  await page.goto("http://host.test/");
  const app = page.frameLocator("iframe");
  await expect(app.locator('[data-id="demo-0"]')).toBeVisible();
  return {
    store,
    initial,
    other,
    app,
    delivered,
    listQueries,
    finishSearch: () => resumeSearch?.(),
    hostOpen: (board: typeof initial) =>
      page.evaluate((board) => {
        document.querySelector("iframe")!.contentWindow!.postMessage(
          {
            jsonrpc: "2.0",
            method: "ui/notifications/tool-result",
            params: { content: [], _meta: { branchline: { board } } },
          },
          "http://widget.test",
        );
      }, board),
    conflictOnce(type: string) {
      conflictOperation = type;
    },
    get clearAttempts() {
      return clearAttempts;
    },
    delayHistory() {
      delayHistory = true;
    },
    historyStarted() {
      return historyStarted;
    },
    releaseHistory() {
      delayHistory = false;
      historyReleases.splice(0).forEach((r) => r());
    },
    delay() {
      delayGet = true;
    },
    started() {
      return getStarted;
    },
    release() {
      releaseGet?.();
    },
    delaySave() {
      delaySave = true;
    },
    saveStarted() {
      return saveStarted;
    },
    releaseSave() {
      releaseSave?.();
    },
  };
}

test("a known map loads other titles only in the picker and discards a late search", async ({
  page,
}) => {
  const h = await mount(page);
  try {
    const picker = h.app.getByRole("dialog", { name: "选择会话图谱" });
    const trigger = h.app.locator(".board-name");
    const search = picker.getByLabel("搜索图谱");
    await page.waitForTimeout(350); // Beyond the picker's debounce.
    expect(h.listQueries).toEqual([]);
    await trigger.click();
    await expect(picker.getByText(h.other.title)).toBeVisible();
    expect(h.listQueries).toEqual([""]);
    await search.fill("迟到");
    await expect.poll(() => h.listQueries).toEqual(["", "迟到"]);
    await picker.getByLabel("关闭选择器").click();
    await expect(picker).toHaveCount(0);
    h.finishSearch();
    await trigger.click();
    await expect(search).toHaveValue("");
    await expect(picker.getByText(h.other.title)).toBeVisible();
    await expect(h.app.getByText("过期的搜索错误")).toHaveCount(0);
    expect(h.listQueries).toEqual(["", "迟到", ""]);
  } finally {
    h.finishSearch();
    h.store.close();
  }
});

test("failed host context clear stays retryable and prevents stale context crossing maps", async ({
  page,
}) => {
  const h = await mount(page, { clearFailure: true });
  try {
    await h.app.getByRole("button", { name: "下一轮上下文" }).click();
    await h.app
      .getByRole("button", { name: "附到当前聊天", exact: true })
      .click();
    await expect.poll(() => h.delivered.length).toBe(1);
    await h.app.locator(".board-name").click();
    await h.app.getByRole("button").filter({ hasText: "另一张图谱" }).click();
    await expect(h.app.getByRole("alert")).toContainText("模拟清空失败");
    await expect(h.app.locator(".board-name")).toContainText(h.initial.title);
    expect(h.clearAttempts).toBe(1);
    await h.app.getByRole("button").filter({ hasText: "另一张图谱" }).click();
    await expect(h.app.locator(".board-name")).toContainText("另一张图谱");
    expect(h.clearAttempts).toBe(2);
    expect(h.delivered.at(-1).params.content).toEqual([]);
  } finally {
    h.store.close();
  }
});

for (const conflict of [false, true]) {
  test(`host navigation clears A and keeps B displayed after a delayed A write (${conflict ? "conflict" : "success"})`, async ({
    page,
  }) => {
    const h = await mount(page);
    try {
      await h.app.getByRole("button", { name: "下一轮上下文" }).click();
      await h.app
        .getByRole("button", { name: "附到当前聊天", exact: true })
        .click();
      await expect.poll(() => h.delivered.length).toBe(1);
      await h.app.locator('[data-id="demo-0"]').click();
      h.delaySave();
      if (conflict) h.conflictOnce("edit");
      await h.app.getByLabel("颜色 blue").click();
      await expect.poll(() => h.saveStarted()).toBe(true);
      await h.hostOpen(h.other);
      await expect(h.app.locator(".board-name")).toContainText(h.other.title);
      expect(h.delivered.at(-1).params.content).toEqual([]);
      h.releaseSave();
      await h.app.locator('[data-id="demo-0"]').click();
      await expect(h.app.getByLabel("节点标题", { exact: true })).toBeEnabled();
      await expect(h.app.locator(".board-name")).toContainText(h.other.title);
      expect(h.delivered.at(-1).params.content).toEqual([]);
      const current = h.store.get(h.initial.id);
      if (conflict) expect(current.title).toBe("外部修订");
      else expect(current.nodes[0].color).toBe("blue");
    } finally {
      h.releaseSave();
      h.store.close();
    }
  });
}

test("host navigation preserves dirty node text and can retry a rejected context clear", async ({
  page,
}) => {
  const h = await mount(page, { clearFailure: true });
  try {
    await h.app.getByRole("button", { name: "下一轮上下文" }).click();
    await h.app
      .getByRole("button", { name: "附到当前聊天", exact: true })
      .click();
    await expect.poll(() => h.delivered.length).toBe(1);
    await h.app.locator('[data-id="demo-0"]').click();
    await h.app.getByLabel("节点摘要", { exact: true }).fill("待保存的结论");
    await h.hostOpen(h.other);
    await expect(h.app.getByRole("alert")).toContainText("请先保存或放弃");
    await expect(h.app.getByLabel("节点摘要", { exact: true })).toHaveValue(
      "待保存的结论",
    );
    expect(h.clearAttempts).toBe(0);
    await h.app.getByRole("button", { name: "放弃", exact: true }).click();
    await h.hostOpen(h.other);
    await expect(h.app.getByRole("alert")).toContainText("模拟清空失败");
    await expect(h.app.locator(".board-name")).toContainText(h.initial.title);
    await h.hostOpen(h.other);
    await expect(h.app.locator(".board-name")).toContainText(h.other.title);
    expect(h.clearAttempts).toBe(2);
    expect(h.delivered.at(-1).params.content).toEqual([]);
  } finally {
    h.store.close();
  }
});

for (const operation of ["rename", "group"] as const) {
  test(`a ${operation} revision conflict preserves the modal draft for retry`, async ({
    page,
  }) => {
    const h = await mount(page);
    try {
      if (operation === "rename") {
        await h.app.getByRole("button", { name: "版本与检查点" }).click();
        await h.app.getByRole("button", { name: "重命名图谱" }).click();
      } else {
        await h.app.locator('[data-id="demo-0"]').click();
        await h.app
          .locator('[data-id="demo-1"]')
          .click({ modifiers: ["Shift"] });
        await h.app.getByRole("button", { name: "合为话题" }).click();
      }
      const dialog = h.app.getByRole("dialog", { name: "编辑内容" });
      const draft = "修改冲突时保留的标题";
      await dialog.getByRole("textbox", { name: "名称" }).fill(draft);
      h.conflictOnce(operation);
      if (operation === "rename")
        await dialog.getByRole("textbox", { name: "名称" }).press("Enter");
      else
        await dialog.getByRole("button", { name: "保存", exact: true }).click();
      await expect(h.app.getByRole("alert")).toContainText("已有新变化");
      await expect(dialog.getByRole("textbox", { name: "名称" })).toHaveValue(
        draft,
      );
      await dialog.getByRole("button", { name: "保存", exact: true }).click();
      await expect(dialog).toHaveCount(0);
      const result = h.store.get(h.initial.id);
      if (operation === "rename") expect(result.title).toBe(draft);
      else
        expect(result.nodes.find((n) => n.id === "demo-0")?.title).toBe(draft);
    } finally {
      h.store.close();
    }
  });
}

test("map navigation protects existing drafts and locks input while the destination loads", async ({
  page,
}) => {
  const h = await mount(page);
  try {
    await h.app.locator('[data-id="demo-0"]').click();
    await h.app.getByLabel("节点摘要", { exact: true }).fill("尚未保存的草稿");
    await h.app.locator(".board-name").click();
    await h.app.getByRole("button").filter({ hasText: "另一张图谱" }).click();
    await expect(h.app.getByRole("alert")).toContainText("请先保存或放弃");
    await h.app.getByRole("button", { name: "关闭选择器" }).click();
    await expect(h.app.getByLabel("节点摘要", { exact: true })).toHaveValue(
      "尚未保存的草稿",
    );
    await h.app.getByRole("button", { name: "放弃", exact: true }).click();
    h.delay();
    await h.app.locator(".board-name").click();
    await h.app.getByRole("button").filter({ hasText: "另一张图谱" }).click();
    await expect.poll(() => h.started()).toBe(true);
    await h.app.getByRole("button", { name: "关闭选择器" }).click();
    await expect(h.app.getByLabel("节点摘要", { exact: true })).toBeDisabled();
    await expect(h.app.getByLabel("节点标题", { exact: true })).toBeDisabled();
    h.release();
    await expect(h.app.locator(".board-name")).toContainText("另一张图谱");
    await h.app.locator('[data-id="demo-0"]').click();
    await expect(h.app.getByLabel("节点摘要", { exact: true })).toBeEnabled();
  } finally {
    h.release();
    h.store.close();
  }
});

test("concurrent edit preserves local draft and requires explicit rebase; native deletion works without modal permission", async ({
  page,
}) => {
  const h = await mount(page);
  try {
    await h.app.locator('[data-id="demo-0"]').click();
    await h.app
      .getByLabel("节点摘要", { exact: true })
      .fill("本地尚未保存的结论");
    h.store.mutate(h.initial.id, h.store.get(h.initial.id).revision, {
      type: "edit",
      id: "demo-0",
      patch: { title: "另一窗口的新标题" },
    });
    await expect(h.app.locator('[data-id="demo-0"] strong')).toHaveText(
      "另一窗口的新标题",
    );
    await h.app.getByRole("button", { name: "保存编辑", exact: true }).click();
    await expect(h.app.getByRole("alert")).toContainText("已有新变化");
    await expect(h.app.getByLabel("节点摘要", { exact: true })).toHaveValue(
      "本地尚未保存的结论",
    );
    await h.app
      .getByRole("button", { name: "基于最新版重试（保留草稿）", exact: true })
      .click();
    await h.app.getByRole("button", { name: "保存编辑", exact: true }).click();
    await expect
      .poll(() => h.store.get(h.initial.id).nodes[0].summary)
      .toBe("本地尚未保存的结论");
    expect(h.store.get(h.initial.id).nodes[0].title).toBe("另一窗口的新标题");
    await h.app.getByRole("button", { name: "移除节点", exact: true }).click();
    await h.app
      .getByRole("dialog", { name: "确认操作" })
      .getByRole("button", { name: "确认", exact: true })
      .click();
    await expect(h.app.locator('[data-id="demo-0"]')).toHaveCount(0);
  } finally {
    h.store.close();
  }
});

test("pending save temporarily locks the editor and later edits remain a new draft", async ({
  page,
}) => {
  const h = await mount(page);
  try {
    await h.app.locator('[data-id="demo-0"]').click();
    await h.app
      .getByLabel("节点摘要", { exact: true })
      .fill("保存按钮点击时的结论");
    h.delaySave();
    await h.app.getByRole("button", { name: "保存编辑", exact: true }).click();
    await expect.poll(() => h.saveStarted()).toBe(true);
    await expect(h.app.getByLabel("节点摘要", { exact: true })).toBeDisabled();
    await expect(h.app.getByLabel("节点标题", { exact: true })).toBeDisabled();
    await expect(
      h.app.getByRole("button", { name: "放弃", exact: true }),
    ).toBeDisabled();
    h.releaseSave();
    await expect(h.app.getByLabel("节点摘要", { exact: true })).toBeEnabled();
    await h.app
      .getByLabel("节点摘要", { exact: true })
      .fill("保存完成后继续输入的新草稿");
    await expect(
      h.app.getByRole("button", { name: "保存编辑", exact: true }),
    ).toBeVisible();
    expect(h.store.get(h.initial.id).nodes[0].summary).toBe(
      "保存按钮点击时的结论",
    );
    await expect(h.app.getByLabel("节点摘要", { exact: true })).toHaveValue(
      "保存完成后继续输入的新草稿",
    );
  } finally {
    h.releaseSave();
    h.store.close();
  }
});

test("context switch clears attached data and stays off across reload, while capture continues", async ({
  page,
}) => {
  const h = await mount(page, { clearFailure: true });
  try {
    await h.app.getByRole("button", { name: "下一轮上下文" }).click();
    await h.app
      .getByRole("button", { name: "附到当前聊天", exact: true })
      .click();
    await expect.poll(() => h.delivered.length).toBe(1);
    await h.app.getByRole("switch", { name: "下一轮带入图谱" }).click();
    await expect(h.app.getByRole("alert")).toContainText("模拟清空失败");
    await expect(
      h.app.getByRole("switch", { name: "下一轮带入图谱" }),
    ).toBeChecked();
    expect(h.store.get(h.initial.id).contextEnabled).toBe(true);
    await h.app.getByRole("switch", { name: "下一轮带入图谱" }).click();
    await expect(
      h.app.getByRole("switch", { name: "下一轮带入图谱" }),
    ).not.toBeChecked();
    expect(h.delivered.at(-1).params.content).toEqual([]);
    expect(h.store.get(h.initial.id).contextEnabled).toBe(false);
    await expect(
      h.app.getByRole("button", { name: "附到当前聊天", exact: true }),
    ).toHaveCount(0);
    await expect(
      h.app.getByRole("button", { name: "带图谱新开会话草稿", exact: true }),
    ).toHaveCount(0);
    await expect(
      h.app.locator(".context-list, .context-json, .handoff .count"),
    ).toHaveCount(0);
    await expect(h.app.locator(".handoff")).toContainText("回传已关");
    await page.reload();
    await expect(h.app.locator('[data-id="demo-0"]')).toBeVisible();
    await expect
      .poll(() => h.store.get(h.initial.id).contextEnabled)
      .toBe(false);
    await h.app.getByRole("button", { name: "下一轮上下文" }).click();
    await expect(
      h.app.getByRole("switch", { name: "下一轮带入图谱" }),
    ).not.toBeChecked();
    await h.app.getByRole("switch", { name: "下一轮带入图谱" }).click();
    await expect(
      h.app.getByRole("switch", { name: "下一轮带入图谱" }),
    ).toBeChecked();
  } finally {
    h.store.close();
  }
});

test("reloaded native panel clears retained host context, including failure retry without attachment refs", async ({
  page,
}) => {
  const h = await mount(page, { clearFailure: true });
  try {
    await h.app.getByRole("button", { name: "下一轮上下文" }).click();
    await h.app
      .getByRole("button", { name: "附到当前聊天", exact: true })
      .click();
    await expect.poll(() => h.delivered.length).toBe(1);
    const current = h.store.get(h.initial.id);
    h.store.mutate(current.id, current.revision, {
      type: "context",
      enabled: false,
    });
    await page.reload();
    await expect(h.app.locator('[data-id="demo-0"]')).toBeVisible();
    await h.app.getByRole("button", { name: "下一轮上下文" }).click();
    await expect(
      h.app.getByRole("switch", { name: "下一轮带入图谱" }),
    ).not.toBeChecked();
    await expect(h.app.getByRole("alert")).toContainText("宿主未确认清空");
    await expect(h.app.locator(".context-note")).toContainText("请先重试清空");
    expect(h.delivered.at(-1).params.content.length).toBe(1);
    await h.app
      .getByRole("button", { name: "重试清空已附上下文", exact: true })
      .click();
    await expect.poll(() => h.delivered.at(-1).params.content.length).toBe(0);
    expect(h.store.get(h.initial.id).contextEnabled).toBe(false);
    await expect(h.app.locator(".context-note")).toContainText(
      "仍会在本机保存公开问答",
    );
  } finally {
    h.store.close();
  }
});

test("switching maps clears edge selection and rejects a delayed checkpoint list from another map", async ({
  page,
}) => {
  const h = await mount(page);
  try {
    h.store.checkpoint(h.initial.id, "A-only checkpoint");
    h.store.checkpoint(h.other.id, "B-only checkpoint");
    await h.app.locator(".react-flow__edge").first().dispatchEvent("click");
    await expect(
      h.app.getByRole("button", { name: "移除连线", exact: true }),
    ).toBeVisible();
    await h.app.getByLabel("版本与检查点", { exact: true }).click();
    await expect(
      h.app.getByText("A-only checkpoint", { exact: true }),
    ).toBeVisible();
    h.delayHistory();
    await h.app.getByLabel("版本与检查点", { exact: true }).click();
    await expect.poll(() => h.historyStarted()).toBeTruthy();
    await h.app.locator(".board-name").click();
    await h.app.getByRole("button").filter({ hasText: "另一张图谱" }).click();
    await expect(
      h.app.getByText("B-only checkpoint", { exact: true }),
    ).toBeVisible();
    await expect(
      h.app.getByText("A-only checkpoint", { exact: true }),
    ).toHaveCount(0);
    await expect(
      h.app.getByRole("button", { name: "移除连线", exact: true }),
    ).toHaveCount(0);
    expect(h.store.get(h.other.id).edges).toEqual(h.other.edges);
    h.releaseHistory();
    await page.waitForTimeout(150);
    await expect(
      h.app.getByText("A-only checkpoint", { exact: true }),
    ).toHaveCount(0);
    await expect(
      h.app.getByText("B-only checkpoint", { exact: true }),
    ).toBeVisible();
  } finally {
    h.releaseHistory();
    h.store.close();
  }
});

test("a late restore response cannot switch the panel back to the previous map", async ({
  page,
}) => {
  const h = await mount(page);
  try {
    h.store.checkpoint(h.initial.id, "restore-A");
    h.delaySave();
    await h.app.getByLabel("版本与检查点", { exact: true }).click();
    await h.app.getByLabel("恢复 restore-A", { exact: true }).click();
    await h.app.getByRole("button", { name: "确认", exact: true }).click();
    await expect.poll(() => h.saveStarted()).toBe(true);
    await h.hostOpen(h.other);
    await expect(h.app.locator(".board-name")).toContainText(h.other.title);
    h.releaseSave();
    await expect
      .poll(() => h.store.revision(h.initial.id))
      .toBeGreaterThan(h.initial.revision);
    await h.app.locator('[data-id="demo-0"]').click();
    await expect(h.app.getByLabel("节点标题", { exact: true })).toBeEnabled();
    await expect(h.app.locator(".board-name")).toContainText(h.other.title);
    expect(h.store.get(h.other.id)).toEqual(h.other);
  } finally {
    h.releaseSave();
    h.store.close();
  }
});

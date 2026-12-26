import { test, expect } from "@playwright/test";
import { readFileSync } from "node:fs";
import { createTempDirs } from "../fixtures/temp";
import { Store } from "../../server/store";
import { seedDemo } from "../../server/demo";
import { dispatch } from "../../server/service";

const tempDir = createTempDirs(test.afterEach);

test("MCP iframe handshake, app tool writes, live hook poll and next-turn context bridge", async ({
  page,
}) => {
  const store = new Store(tempDir());
  try {
    seedDemo(store);
    const boardId = String(store.list()[0].id);
    const messages: any[] = [];
    const initial = store.get(boardId);
    await page.exposeFunction("hostCall", (args: any) => dispatch(store, args));
    await page.exposeFunction("recordBridge", (m: any) => messages.push(m));
    const html = readFileSync("dist/ui.html", "utf8");
    await page.route("http://branchline.test/widget", (route) =>
      route.fulfill({ contentType: "text/html", body: html }),
    );
    await page.route("http://branchline.test/", (route) =>
      route.fulfill({
        contentType: "text/html",
        body: `<!doctype html><html><head><meta charset="utf-8"></head><body style="margin:0"><iframe sandbox="allow-scripts allow-same-origin" style="width:100vw;height:100vh;border:0" src="/widget"></iframe><script>
 const initial=${JSON.stringify(initial).replaceAll("<", "\\u003c")};
 addEventListener('message',async event=>{const m=event.data;if(!m||m.jsonrpc!=='2.0')return;let result={};try{
 if(m.method==='ui/initialize'){result={protocolVersion:'2026-01-26',hostInfo:{name:'Branchline test host',version:'1'},hostCapabilities:{serverTools:{},updateModelContext:{text:{}},message:{text:{}},downloadFile:{},experimental:{'openai/message':{}}},hostContext:{theme:'light',displayMode:'fullscreen'}};}
 else if(m.method==='ui/notifications/initialized'){event.source.postMessage({jsonrpc:'2.0',method:'ui/notifications/tool-result',params:{content:[],structuredContent:{opened:true},_meta:{branchline:{board:initial}}}},event.origin);return;}
 else if(m.method==='tools/call'){result={content:[],structuredContent:{ok:true},_meta:{branchline:await window.hostCall(m.params.arguments.command)}};}
 else if(m.method==='ui/update-model-context'||m.method==='ui/message'||m.method==='ui/download-file'){await window.recordBridge(m);}
 if(m.id!==undefined)event.source.postMessage({jsonrpc:'2.0',id:m.id,result},event.origin);
 }catch(e){event.source.postMessage({jsonrpc:'2.0',id:m.id,error:{code:-32603,message:e.message}},event.origin);}});
 </script></body></html>`,
      }),
    );
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto("http://branchline.test/");
    const app = page.frameLocator("iframe");
    await expect(app.getByText("面板已连接", { exact: true })).toBeVisible();
    await expect(app.locator('[data-id="demo-0"]')).toBeVisible();
    await app.locator('[data-id="demo-0"]').click();
    await app.getByLabel("节点摘要", { exact: true }).fill("宿主桥接已保存");
    await app.getByRole("button", { name: "保存编辑", exact: true }).click();
    await expect
      .poll(() => store.get(boardId).nodes[0].summary)
      .toBe("宿主桥接已保存");
    const latest = store.get(boardId);
    store.mutate(boardId, latest.revision, {
      type: "edit",
      id: "demo-1",
      patch: { title: "来自另一个进程的新变化" },
    });
    await expect(app.locator('[data-id="demo-1"] strong')).toHaveText(
      "来自另一个进程的新变化",
    );
    await app.getByRole("button", { name: "下一轮上下文" }).click();
    await app
      .getByRole("button", { name: "附到当前聊天", exact: true })
      .click();
    await expect
      .poll(
        () =>
          messages.filter((m) => m.method === "ui/update-model-context").length,
      )
      .toBe(1);
    expect(
      messages.find((m) => m.method === "ui/update-model-context").params
        .content[0].text,
    ).toContain("宿主桥接已保存");
    await app
      .getByRole("button", { name: "带图谱新开会话草稿", exact: true })
      .click();
    await expect
      .poll(() => messages.filter((m) => m.method === "ui/message").length)
      .toBe(1);
    expect(
      messages.find((m) => m.method === "ui/message").params._meta[
        "openai/message"
      ],
    ).toEqual({ target: "new", send: false });
    expect(errors).toEqual([]);
  } finally {
    store.close();
  }
});

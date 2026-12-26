import { request } from "node:http";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createTempDirs } from "./fixtures/temp";
import { resolve } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { Store, stableId } from "../server/store";
import { runHook } from "../server/hooks";
import { previewApp } from "../server/preview";
import { freshNode, freshBoard, compileContext } from "../shared/model";

const tempDir = createTempDirs(after);
test("a file offered by the hook stays readable for this revision even if capture fills the budget", async () => {
  const dir = tempDir();
  const store = new Store(dir);
  const client = new Client({ name: "same-revision", version: "1" });
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [resolve("dist/server.cjs")],
    env: { BRANCHLINE_DATA_DIR: dir },
    stderr: "pipe",
  });
  try {
    const b = freshBoard(stableId("b", "file-chat"));
    for (let i = 0; i < 10; i++) {
      const n = freshNode(String(i), "topic", i ? "note" : "file");
      n.summary = "L" + i + "长".repeat(1566);
      if (!i)
        n.attachment = {
          mime: "text/plain",
          base64: Buffer.from("source text").toString("base64"),
        };
      b.nodes.push(n);
      if (i)
        b.edges.push({
          id: "e" + i,
          source: String(i - 1),
          target: n.id,
          kind: "context",
        });
      b.focusId = n.id;
    }
    const preview = compileContext(store.save(b));
    assert.match(preview.text, /branchline_attachment/);
    const delivered = runHook(
      {
        hook_event_name: "UserPromptSubmit",
        session_id: "file-chat",
        turn_id: "check",
        prompt: "CHECK",
      },
      store,
    ).hookSpecificOutput!.additionalContext;
    assert.ok(delivered.endsWith(preview.text));
    const after = store.get(b.id);
    assert.equal(
      compileContext(after).entries.some((e) => e.attachment),
      false,
    );
    await client.connect(transport);
    const read = () =>
      client.callTool({
        name: "branchline_attachment",
        arguments: { boardId: b.id, nodeId: "0" },
      });
    const result = await read();
    assert.equal((result.content as any)[0].resource?.text, "source text");
    store.mutate(b.id, after.revision, {
      type: "edit",
      id: "0",
      patch: { included: false },
    });
    assert.equal((await read()).isError, true);
  } finally {
    await client.close();
    await transport.close();
    store.close();
  }
});

test("MCP native panel metadata, resource, UI tools and validation work over real stdio", async () => {
  const client = new Client({ name: "branchline-test", version: "1.0.0" });
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [resolve("dist/server.cjs")],
    env: {
      ...Object.fromEntries(
        Object.entries(process.env).filter(
          (e): e is [string, string] => e[1] !== undefined,
        ),
      ),
      BRANCHLINE_DATA_DIR: tempDir(),
    },
    stderr: "pipe",
  });
  await client.connect(transport);
  try {
    const listed = await client.listTools();
    const open = listed.tools.find((t) => t.name === "branchline_open")!;
    assert.deepEqual((open._meta?.["openai/ui"] as any).entrypoints, [
      { type: "thread" },
      { type: "global" },
    ]);
    const ui = listed.tools.find((t) => t.name === "branchline_ui")!;
    assert.deepEqual((ui._meta?.ui as any).visibility, ["app"]);
    const resource = await client.readResource({
      uri: "ui://branchline/map.html",
    });
    assert.equal(resource.contents[0].mimeType, "text/html;profile=mcp-app");
    assert((resource.contents[0] as any).text.includes("Branchline"));
    const created = await client.callTool({
      name: "branchline_ui",
      arguments: { command: { action: "create", title: "MCP test" } },
    });
    const board = ((created._meta as any).branchline as any).board;
    const privateNode = freshNode("excluded", "EXCLUDED_CONTENT_SENTINEL");
    privateNode.included = false;
    privateNode.attachment = {
      mime: "text/plain",
      base64: Buffer.from("PRIVATE_ATTACHMENT_SENTINEL").toString("base64"),
    };
    const edited = await client.callTool({
      name: "branchline_ui",
      arguments: {
        command: {
          action: "mutate",
          id: board.id,
          revision: board.revision,
          operation: { type: "add", node: privateNode },
        },
      },
    });
    assert(
      !JSON.stringify({
        content: edited.content,
        structuredContent: edited.structuredContent,
      }).includes("EXCLUDED_CONTENT_SENTINEL"),
    );
    const unbound = await client.callTool({
      name: "branchline_open",
      arguments: {},
    });
    assert.deepEqual((unbound._meta as any).branchline, {});
    assert(!JSON.stringify(unbound).includes(board.id));
    const opened = await client.callTool({
      name: "branchline_open",
      arguments: { boardId: board.id },
    });
    assert.equal(((opened._meta as any).branchline as any).board.id, board.id);
    const modelVisible = JSON.stringify({
      content: opened.content,
      structuredContent: opened.structuredContent,
    });
    assert(!modelVisible.includes("EXCLUDED_CONTENT_SENTINEL"));
    assert(!modelVisible.includes(privateNode.attachment.base64));
    assert(JSON.stringify(opened._meta).includes("EXCLUDED_CONTENT_SENTINEL"));
    const enabledContext = await client.callTool({
      name: "branchline_context",
      arguments: { boardId: board.id },
    });
    assert(
      Array.isArray(JSON.parse((enabledContext.content as any)[0].text).nodes),
    );
    const readFile = () =>
      client.callTool({
        name: "branchline_attachment",
        arguments: { boardId: board.id, nodeId: privateNode.id },
      });
    let revision = (edited._meta as any).branchline.board.revision;
    const mutate = async (operation: Record<string, unknown>) => {
      const result = await client.callTool({
        name: "branchline_ui",
        arguments: {
          command: { action: "mutate", id: board.id, revision, operation },
        },
      });
      assert(!result.isError);
      revision = (result._meta as any).branchline.board.revision;
    };
    const expectOutsideSelection = async () => {
      const result = await readFile();
      assert.equal(result.isError, true);
      assert.match((result.content as any)[0].text, /当前上下文/);
    };
    await expectOutsideSelection();
    await mutate({
      type: "edit",
      id: privateNode.id,
      patch: { included: true },
    });
    assert.equal(((await readFile()).content as any)[0].type, "resource");
    await mutate({
      type: "add",
      node: freshNode("another-topic", "Another topic"),
    });
    await mutate({ type: "focus", id: "another-topic" });
    await expectOutsideSelection();
    await client.callTool({
      name: "branchline_ui",
      arguments: {
        command: {
          action: "mutate",
          id: board.id,
          revision,
          operation: { type: "context", enabled: false },
        },
      },
    });
    const disabledContext = await client.callTool({
      name: "branchline_context",
      arguments: { boardId: board.id },
    });
    assert(JSON.stringify(disabledContext.content).includes("switched off"));
    assert(!JSON.stringify(disabledContext.content).includes(board.id));
    const disabledAttachment = await client.callTool({
      name: "branchline_attachment",
      arguments: { boardId: board.id, nodeId: privateNode.id },
    });
    assert(JSON.stringify(disabledAttachment.content).includes("switched off"));
    assert(
      !JSON.stringify(disabledAttachment.content).includes(
        "PRIVATE_ATTACHMENT_SENTINEL",
      ),
    );
    const invalid = await client.callTool({
      name: "branchline_ui",
      arguments: { command: { action: "get", id: "../../private" } },
    });
    assert.equal(invalid.isError, true);
    const error = await client.callTool({
      name: "branchline_ui",
      arguments: { command: { action: "shell", command: "whoami" } },
    });
    assert(error.isError);
  } finally {
    await client.close();
    await transport.close();
  }
});
test("preview rejects CSRF, DNS rebinding, missing token, invalid JSON; serves no private files", async () => {
  const store = new Store(tempDir());
  const server = previewApp(
    store,
    readFileSync("dist/ui.html", "utf8"),
    "test-token",
  ).listen(0, "127.0.0.1");
  await new Promise<void>((r) => server.on("listening", r));
  const port = (server.address() as any).port,
    url = `http://127.0.0.1:${port}`;
  try {
    let r = await fetch(url);
    assert.equal(r.status, 200);
    assert(
      r.headers
        .get("content-security-policy")
        ?.includes("frame-ancestors 'none'"),
    );
    r = await fetch(url + "/api", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    });
    assert.equal(r.status, 403);
    r = await fetch(url + "/api", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Branchline-Token": "test-token",
        Origin: "https://evil.example",
      },
      body: "{}",
    });
    assert.equal(r.status, 403);
    const rebinding = await new Promise<number | undefined>(
      (resolveResponse) => {
        const req = request(
          url,
          { headers: { Host: "evil.example" } },
          (response) => {
            response.resume();
            resolveResponse(response.statusCode);
          },
        );
        req.end();
      },
    );
    assert.equal(rebinding, 403);
    r = await fetch(url + "/.env");
    assert.equal(r.status, 404);
    r = await fetch(url + "/api", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Branchline-Token": "test-token",
      },
      body: "{",
    });
    assert.equal(r.status, 400);
    r = await fetch(url + "/api", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Branchline-Token": "test-token",
      },
      body: JSON.stringify({ action: "create", title: "hello" }),
    });
    assert.equal(r.status, 200);
    assert((await r.json()).board.id);
  } finally {
    await new Promise<void>((r) => server.close(() => r()));
    store.close();
  }
});

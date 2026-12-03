import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { resolve, join } from "node:path";
import {
  applyOperation,
  compileContext,
  freshBoard,
  freshNode,
  selectedIds,
  validateBoard,
  LIMITS,
} from "../shared/model";
import { Store, stableId, ConflictError } from "../server/store";
import { runHook } from "../server/hooks";
import { spawn, spawnSync } from "node:child_process";
import { dispatch } from "../server/service";

mkdirSync(".tmp/tests", { recursive: true });
const freshStore = () => new Store(mkdtempSync(resolve(".tmp/tests/store-")));
test("attachment bytes survive export/import, stay out of context, and obey size bounds", () => {
  const s = freshStore();
  try {
    const b = graph();
    const n = b.nodes[3];
    n.kind = "file";
    n.fileName = "笔记.md";
    n.attachment = {
      mime: "text/plain",
      base64: Buffer.from("Confidential sample attachment").toString("base64"),
    };
    const saved = s.importBoard(b),
      loaded = s.get(saved.id);
    assert.equal(
      Buffer.from(loaded.nodes[3].attachment!.base64, "base64").toString(),
      "Confidential sample attachment",
    );
    assert(!compileContext(loaded).text.includes(n.attachment.base64));
    assert.deepEqual(
      dispatch(s, {
        action: "get",
        id: saved.id,
        afterRevision: saved.revision,
      }),
      { unchanged: true },
    );
    const imported = s.importBoard(JSON.parse(JSON.stringify(loaded)));
    assert.equal(imported.nodes[3].attachment!.base64, n.attachment.base64);
    n.attachment.base64 = "?";
    assert.throws(() => validateBoard(b));
    n.attachment.base64 = Buffer.alloc(1048577).toString("base64");
    assert.throws(() => validateBoard(b));
  } finally {
    s.close();
  }
});
function graph() {
  const b = freshBoard("test");
  for (const id of ["root", "a", "b", "file"]) b.nodes.push(freshNode(id, id));
  b.edges = [
    { id: "1", source: "root", target: "a", kind: "context" },
    { id: "2", source: "root", target: "b", kind: "context" },
    { id: "3", source: "a", target: "file", kind: "reference" },
  ];
  return b;
}
test("focus isolates sibling branch and includes upstream plus references", () => {
  const b = graph();
  b.focusId = "a";
  assert.deepEqual([...selectedIds(b)].sort(), ["a", "file", "root"]);
  const c = JSON.parse(compileContext(b).text);
  assert.equal(c.nodes.length, 3);
  assert(!c.nodes.some((n: any) => n.id === "b"));
});
test("excluded nodes and disconnected reference disappear from compiled context", () => {
  let b = graph();
  b.focusId = "a";
  b = applyOperation(b, { type: "disconnect", id: "3" });
  b = applyOperation(b, {
    type: "edit",
    id: "root",
    patch: { included: false },
  });
  assert.deepEqual([...selectedIds(b)], ["a"]);
});
test("cycle, self edge, dangling edge, duplicate IDs and invalid URL rejected", () => {
  assert.throws(
    () =>
      applyOperation(graph(), {
        type: "connect",
        source: "a",
        target: "root",
        kind: "context",
      }),
    /成环/,
  );
  assert.throws(() =>
    applyOperation(graph(), {
      type: "connect",
      source: "a",
      target: "a",
      kind: "reference",
    }),
  );
  for (const url of [
    "javascript:alert(1)",
    "data:text/html,test",
    "file:///private",
    "https://user:password@example.com",
  ])
    assert.throws(() =>
      applyOperation(graph(), { type: "edit", id: "a", patch: { url } }),
    );
  const b = graph();
  b.nodes.push(b.nodes[0]);
  assert.throws(() => validateBoard(b));
  assert.throws(() =>
    applyOperation(graph(), {
      type: "connect",
      source: "absent",
      target: "a",
      kind: "context",
    }),
  );
});
test("group preserves original turn membership; grouping across a cycle is rejected atomically", () => {
  const b = graph();
  b.nodes.slice(0, 3).forEach((n) => {
    const t = {
      id: `t-${n.id}`,
      prompt: n.id,
      answer: "answer",
      createdAt: "now",
      status: "complete" as const,
    };
    b.turns.push(t);
    n.kind = "conversation";
    n.turnIds = [t.id];
  });
  const grouped = applyOperation(b, {
    type: "group",
    ids: ["root", "a"],
    title: "topic",
  });
  assert.equal(grouped.nodes.length, 3);
  assert.equal(grouped.nodes[0].turnIds.length, 2);
  b.edges.push({ id: "4", source: "a", target: "b", kind: "context" });
  assert.throws(() =>
    applyOperation(b, { type: "group", ids: ["root", "b"], title: "bad" }),
  );
});
test("untrusted text remains data; parser strips prototype and unknown properties", () => {
  const op = JSON.parse(
    '{"type":"edit","id":"a","patch":{"title":"</script><script>alert(1)</script>","__proto__":{"polluted":true}}}',
  );
  const b = applyOperation(graph(), op);
  assert.equal(({} as any).polluted, undefined);
  assert.equal(b.nodes[1].title, op.patch.title);
  assert(!JSON.stringify(b).includes("polluted"));
});
test("context budget is valid JSON under 18K with explicit omitted count on large graphs", () => {
  const b = freshBoard("large");
  for (let i = 0; i < 2000; i++) {
    const n = freshNode(`n-${i}`, "title");
    n.summary = "中".repeat(6000);
    b.nodes.push(n);
    if (i)
      b.edges.push({
        id: `e-${i}`,
        source: `n-${i - 1}`,
        target: n.id,
        kind: "context",
      });
  }
  b.focusId = "n-1999";
  const start = performance.now();
  validateBoard(b);
  const result = compileContext(b);
  const elapsed = performance.now() - start;
  assert(result.text.length <= LIMITS.context);
  assert(JSON.parse(result.text).omitted > 1900);
  assert.equal(result.selectedCount, 2000);
  assert(elapsed < 5000);
  writeFileSync(
    ".tmp/tests/scale.json",
    JSON.stringify(
      {
        nodes: 2000,
        edges: 1999,
        elapsedMs: elapsed,
        contextCharacters: result.text.length,
        omitted: result.omitted,
      },
      null,
      2,
    ),
  );
});
test("bounds reject large payload, NaN coordinates and excessive nodes", () => {
  assert.throws(() =>
    applyOperation(graph(), {
      type: "move",
      positions: [{ id: "a", x: NaN, y: 0 }],
    }),
  );
  assert.throws(() =>
    applyOperation(graph(), {
      type: "move",
      positions: [{ id: "a", x: 100001, y: 0 }],
    }),
  );
  const b = freshBoard("big");
  b.nodes = Array.from({ length: 2001 }, (_, i) => freshNode(`n${i}`, "x"));
  assert.throws(() => validateBoard(b));
});
test("hooks capture immediately, complete idempotently and inject correct persisted revision", () => {
  const s = freshStore();
  try {
    const event = {
      session_id: "session",
      turn_id: "turn",
      hook_event_name: "UserPromptSubmit",
      prompt: "First question",
    };
    const out = runHook(event, s) as any;
    const id = stableId("b", "session");
    let b = s.get(id);
    assert.equal(b.nodes.length, 1);
    assert.equal(b.turns[0].status, "running");
    assert.equal(b.lastInjectedRevision, b.revision);
    assert(
      out.hookSpecificOutput.additionalContext.includes(
        `revision ${b.revision}`,
      ),
    );
    runHook(event, s);
    assert.equal(s.get(id).nodes.length, 1);
    runHook(
      {
        ...event,
        hook_event_name: "Stop",
        last_assistant_message: "Final answer",
        analysis: "PRIVATE_REASONING_NEVER_STORE",
        transcript_path: "UNREAD_PATH",
      },
      s,
    );
    b = s.get(id);
    assert.equal(b.turns[0].answer, "Final answer");
    assert(!JSON.stringify(b).includes("PRIVATE_REASONING"));
    const revision = b.revision;
    runHook(
      {
        ...event,
        hook_event_name: "Stop",
        last_assistant_message: "Final answer",
      },
      s,
    );
    assert.equal(s.get(id).revision, revision);
  } finally {
    s.close();
  }
});
test("public summary never overrides user-edited text", () => {
  const s = freshStore();
  try {
    let { board: b, nodeId } = s.capture({
      session_id: "s",
      turn_id: "t",
      hook_event_name: "UserPromptSubmit",
      prompt: "test",
    });
    b = s.mutate(b.id, b.revision, {
      type: "edit",
      id: nodeId,
      patch: { summary: "Human decision" },
    });
    const r = s.reflect(b.id, nodeId!, "AI topic", "AI summary");
    assert(r.skipped);
    assert.equal(r.board.nodes[0].summary, "Human decision");
  } finally {
    s.close();
  }
});
test("restart recovery, optimistic concurrency, restore backup and immutable conversation log", () => {
  let s = freshStore();
  const directory = s.directory;
  let { board: b } = s.capture({
    session_id: "s",
    turn_id: "t1",
    hook_event_name: "UserPromptSubmit",
    prompt: "one",
  });
  const cp = s.checkpoint(b.id, "before");
  b = s.mutate(b.id, b.revision, {
    type: "move",
    positions: [{ id: b.nodes[0].id, x: 321, y: 123 }],
  });
  assert.throws(
    () => s.mutate(b.id, 1, { type: "rename", title: "stale" }),
    ConflictError,
  );
  s.close();
  s = new Store(directory);
  try {
    assert.equal(s.get(b.id).nodes[0].x, 321);
    s.capture({
      session_id: "s",
      turn_id: "t2",
      hook_event_name: "UserPromptSubmit",
      prompt: "two",
    });
    b = s.get(b.id);
    const restored = s.restore(b.id, cp, b.revision);
    assert.equal(restored.nodes.length, 1);
    assert.equal(restored.turns.length, 2);
    assert(s.history(b.id).some((x) => x.title === "恢复前自动备份"));
    assert.throws(() => s.restore(b.id, "missing", restored.revision));
    assert.equal(s.get(b.id).revision, restored.revision);
  } finally {
    s.close();
  }
});
test("imports get a distinct identity and preserve the existing board", () => {
  const s = freshStore();
  try {
    const a = s.importBoard(graph()),
      b = s.importBoard(graph());
    assert.notEqual(a.id, b.id);
    assert.equal(s.list().length, 2);
  } finally {
    s.close();
  }
});
test("real hook executable fails open on malformed stdin without exposing input", () => {
  const result = spawnSync(process.execPath, ["dist/server.cjs", "--hook"], {
    input: "not JSON secret-string",
    encoding: "utf8",
    env: { ...process.env, BRANCHLINE_DATA_DIR: resolve(".tmp/tests/invalid") },
  });
  assert.equal(result.status, 0);
  const out = JSON.parse(result.stdout);
  assert(out.systemMessage);
  assert(!result.stdout.includes("secret-string"));
});
test("eight simultaneous hook processes persist without lost turns", async () => {
  const directory = mkdtempSync(resolve(".tmp/tests/concurrent-"));
  const s = new Store(directory);
  s.close();
  const results = await Promise.all(
    Array.from(
      { length: 8 },
      (_, i) =>
        new Promise<string>((resolvePromise, reject) => {
          const p = spawn(process.execPath, ["dist/server.cjs", "--hook"], {
            env: { ...process.env, BRANCHLINE_DATA_DIR: directory },
            stdio: ["pipe", "pipe", "pipe"],
          });
          let out = "";
          p.stdout.on("data", (b) => (out += b));
          p.on("error", reject);
          p.on("exit", (code) =>
            code ? reject(Error(`exit ${code}`)) : resolvePromise(out),
          );
          p.stdin.end(
            JSON.stringify({
              session_id: "parallel",
              turn_id: `turn-${i}`,
              hook_event_name: "UserPromptSubmit",
              prompt: `Question ${i}`,
            }),
          );
        }),
    ),
  );
  assert(results.every((r) => JSON.parse(r).hookSpecificOutput));
  const reopened = new Store(directory);
  try {
    const b = reopened.get(stableId("b", "parallel"));
    assert.equal(b.nodes.length, 8);
    assert.equal(b.turns.length, 8);
  } finally {
    reopened.close();
  }
});

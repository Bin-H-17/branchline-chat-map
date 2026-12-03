import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { resolve, join } from "node:path";
import { Store, dataDirectory } from "../server/store";
import { runHook } from "../server/hooks";
import {
  freshBoard,
  freshNode,
  applyOperation,
  compileContext,
  validateBoard,
} from "../shared/model";
import { spawnSync, spawn } from "node:child_process";
mkdirSync(".tmp/tests", { recursive: true });
const makeStore = () =>
  new Store(mkdtempSync(resolve(".tmp/tests/regression-")));

test("grouping cannot re-include excluded conversation content through selection order", () => {
  for (const ids of [
    ["visible", "hidden"],
    ["hidden", "visible"],
  ]) {
    const board = freshBoard("group-inclusion");
    for (const id of ids) {
      const node = freshNode(id, id, "conversation");
      node.included = id === "visible";
      node.summary = `${id} summary`;
      node.turnIds = [`turn-${id}`];
      board.nodes.push(node);
      board.turns.push({
        id: node.turnIds[0],
        prompt: `${id} question`,
        answer: `${id} answer`,
        status: "complete",
        createdAt: "",
      });
    }
    const grouped = applyOperation(board, {
      type: "group",
      ids,
      title: "Topic",
    });
    assert.equal(grouped.nodes[0].included, false);
    assert.deepEqual(JSON.parse(compileContext(grouped).text).nodes, []);
    const enabled = applyOperation(grouped, {
      type: "edit",
      id: ids[0],
      patch: { included: true },
    });
    const result = JSON.parse(compileContext(enabled).text).nodes[0];
    assert.match(result.summary, /hidden summary/);
    assert(
      result.turns.some((turn: { answer: string }) => turn.answer === "hidden answer"),
    );
  }
});

test("a replayed prompt for a removed node does not request reflection or resurrect it", () => {
  const store = makeStore();
  try {
    const event = {
      session_id: "removed-node",
      turn_id: "turn",
      hook_event_name: "UserPromptSubmit",
      prompt: "removed prompt",
    };
    const { board, nodeId } = store.capture(event);
    store.mutate(board.id, board.revision, { type: "remove", ids: [nodeId] });
    for (const enabled of [true, false]) {
      const current = store.get(board.id);
      store.mutate(board.id, current.revision, { type: "context", enabled });
      const output = runHook(event, store).hookSpecificOutput!.additionalContext;
      assert(output.includes(board.id));
      assert(!output.includes("undefined"));
      assert(!output.includes("branchline_reflect"));
      assert(!output.includes("removed prompt"));
      assert.equal(store.get(board.id).nodes.length, 0);
      assert.equal(store.get(board.id).turns.length, 1);
    }
  } finally {
    store.close();
  }
});

test("merged long turns retain their focused topic and publish clipping metadata", () => {
  let b = freshBoard("long");
  for (let i = 0; i < 6; i++) {
    const n = freshNode(`n${i}`, `Topic ${i}`, "conversation");
    n.turnIds = [`t${i}`];
    n.summary = "A meaningful conclusion";
    b.nodes.push(n);
    b.turns.push({
      id: `t${i}`,
      prompt: "Q".repeat(1400),
      answer: "A".repeat(1800),
      status: "complete",
      createdAt: String(i),
    });
  }
  b = applyOperation(b, {
    type: "group",
    ids: ["n5", "n0", "n1", "n2", "n3", "n4"],
    title: "Grouped topic",
  });
  b.focusId = "n5";
  assert.deepEqual(b.nodes[0].turnIds, ["t0", "t1", "t2", "t3", "t4", "t5"]);
  const c = compileContext(b),
    j = JSON.parse(c.text);
  assert.equal(j.nodes[0].title, "Grouped topic");
  assert(j.nodes[0].summary.includes("meaningful"));
  assert(c.text.length <= 18000);
  assert(c.truncatedFields > 0);
});
test("raw messages exceed 16K without loss and null stop cannot erase completion", () => {
  const s = makeStore();
  try {
    const prompt = "q".repeat(18000) + "PROMPT_TAIL",
      answer = "a".repeat(18000) + "ANSWER_TAIL";
    let { board: b } = s.capture({
      session_id: "long",
      turn_id: "one",
      hook_event_name: "UserPromptSubmit",
      prompt,
    });
    s.capture({
      session_id: "long",
      turn_id: "one",
      hook_event_name: "Stop",
      last_assistant_message: answer,
    });
    s.capture({
      session_id: "long",
      turn_id: "one",
      hook_event_name: "Stop",
      last_assistant_message: null,
    });
    b = s.get(b.id);
    assert.equal(b.turns[0].prompt, prompt);
    assert.equal(b.turns[0].answer, answer);
  } finally {
    s.close();
  }
});
test("color and inclusion edits preserve semantic ownership; semantic edits lock", () => {
  let b = freshBoard("colors");
  const n = freshNode("node", "topic", "conversation");
  n.origin = "capture";
  b.nodes.push(n);
  b = applyOperation(b, {
    type: "edit",
    id: n.id,
    patch: { color: "rose", included: false },
  });
  assert.equal(b.nodes[0].locked, false);
  assert.equal(b.nodes[0].origin, "capture");
  b = applyOperation(b, {
    type: "edit",
    id: n.id,
    patch: { summary: "my conclusion" },
  });
  assert.equal(b.nodes[0].locked, true);
});
test("omitted dense relations are counted and result always obeys byte-independent character budget", () => {
  const b = freshBoard("dense");
  for (let i = 0; i < 40; i++)
    b.nodes.push(freshNode(`node-${i}-` + "x".repeat(105), "short"));
  for (let i = 0; i < 40; i++)
    for (let j = i + 1; j < 40; j++)
      b.edges.push({
        id: `e-${i}-${j}`,
        source: b.nodes[i].id,
        target: b.nodes[j].id,
        kind: "context",
      });
  const c = compileContext(b);
  const j = JSON.parse(c.text);
  assert(c.omittedRelations > 0);
  assert.equal(c.omittedRelations + j.relations.length, 780);
  assert(c.text.length <= 18000);
});
test("server-side search and pagination keep older maps discoverable", () => {
  const s = makeStore();
  try {
    s.transaction(() => {
      for (let i = 0; i < 205; i++)
        s.save(freshBoard(`board-${i}`, `Unique discussion ${i}`));
    });
    assert.equal(s.list().length, 200);
    assert.equal(s.list("", 200).length, 5);
    assert.equal(s.list("Unique discussion 0").length, 1);
  } finally {
    s.close();
  }
});
test("corrupt or relative explicit data config fails instead of opening another database", () => {
  const root = mkdtempSync(resolve(".tmp/tests/config-"));
  const previous = {
    root: process.env.PLUGIN_ROOT,
    data: process.env.BRANCHLINE_DATA_DIR,
    pluginData: process.env.PLUGIN_DATA,
  };
  try {
    delete process.env.BRANCHLINE_DATA_DIR;
    process.env.PLUGIN_ROOT = root;
    process.env.PLUGIN_DATA = join(root, "fallback");
    writeFileSync(join(root, "runtime.local.json"), "{ broken");
    assert.throws(() => dataDirectory(), /不切换数据目录/);
    writeFileSync(
      join(root, "runtime.local.json"),
      JSON.stringify({ dataDirectory: "relative" }),
    );
    assert.throws(() => dataDirectory(), /绝对数据目录/);
  } finally {
    for (const [key, value] of Object.entries({
      PLUGIN_ROOT: previous.root,
      BRANCHLINE_DATA_DIR: previous.data,
      PLUGIN_DATA: previous.pluginData,
    })) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});
test("packaging blocks ignored secret paths before archive creation, while allowing exact UI resource", () => {
  const result = spawnSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `import {validateReleaseEntries as check} from './scripts/release-policy.mjs';import assert from 'node:assert/strict';check({'plugins/branchline/dist/ui.html':new TextEncoder().encode('<html>safe</html>')});assert.throws(()=>check({'src/.env':new TextEncoder().encode('PRIVATE_VALUE=yes')}));assert.throws(()=>check({'src/auth.json':new TextEncoder().encode('{}')}));console.log('PASS');`,
    ],
    { encoding: "utf8" },
  );
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout.trim(), "PASS");
});

test("simultaneous first startup captures every turn without a pre-created database", async () => {
  for (let round = 0; round < 5; round++) {
    const dir = mkdtempSync(resolve(".tmp/tests/cold-"));
    await Promise.all(
      Array.from(
        { length: 8 },
        (_, i) =>
          new Promise<void>((done, fail) => {
            const child = spawn(
              process.execPath,
              [
                "--import",
                "tsx",
                "tests/fixtures/capture-worker.ts",
                dir,
                String(i),
              ],
              { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] },
            );
            let output = "",
              error = "";
            child.stdout.on("data", (c) => (output += c));
            child.stderr.on("data", (c) => (error += c));
            child.on("error", fail);
            child.on("exit", (code) => {
              try {
                assert.equal(code, 0, error);
                assert.equal(output, "captured");
                done();
              } catch (e) {
                fail(e);
              }
            });
          }),
      ),
    );
    const s = new Store(dir);
    try {
      assert.equal(s.get(String(s.list()[0].id)).turns.length, 8);
    } finally {
      s.close();
    }
  }
});
test("hook wire budget accepts large Chinese prompts and preserves their tail", () => {
  const dir = mkdtempSync(resolve(".tmp/tests/unicode-")),
    prompt = "汉".repeat(800000) + "TAIL";
  const child = spawnSync(
    process.execPath,
    ["--import", "tsx", "tests/fixtures/hook-entry.ts"],
    {
      windowsHide: true,
      encoding: "utf8",
      maxBuffer: 2_000_000,
      env: { ...process.env, BRANCHLINE_DATA_DIR: dir },
      input: JSON.stringify({
        session_id: "unicode",
        turn_id: "unicode-turn",
        hook_event_name: "UserPromptSubmit",
        prompt,
      }),
    },
  );
  assert.equal(child.status, 0, child.stderr);
  assert(JSON.parse(child.stdout).hookSpecificOutput);
  const s = new Store(dir);
  try {
    assert.equal(s.get(String(s.list()[0].id)).turns[0].prompt, prompt);
  } finally {
    s.close();
  }
});
test("agent reflection never overwrites user notes, even when imported unlocked", () => {
  const s = makeStore();
  try {
    let b = s.create("User notes");
    const n = freshNode("manual", "My conclusion");
    assert.equal(n.locked, true);
    n.locked = false;
    n.summary = "User-authored conclusion";
    b = s.mutate(b.id, b.revision, { type: "add", node: n });
    const r = s.reflect(b.id, n.id, "Agent title", "Agent replacement");
    assert.equal(r.skipped, true);
    assert.equal(s.get(b.id).nodes[0].summary, n.summary);
    const captured = s.capture({
      session_id: "reflection",
      turn_id: "turn",
      hook_event_name: "UserPromptSubmit",
      prompt: "Capture me",
    });
    assert.equal(
      s.reflect(
        captured.board.id,
        captured.nodeId!,
        "Public title",
        "Public conclusion",
      ).skipped,
      false,
    );
  } finally {
    s.close();
  }
});

test("per-chat context switch persists, preserves capture and summary, and migrates old maps", () => {
  const legacy: any = freshBoard("legacy");
  delete legacy.contextEnabled;
  assert.equal(validateBoard(legacy).contextEnabled, true);
  const s = makeStore();
  let id = "";
  try {
    const captured = s.capture({
      session_id: "toggle-chat",
      turn_id: "first",
      hook_event_name: "UserPromptSubmit",
      prompt: "GRAPH_ONLY_SENTINEL",
    });
    id = captured.board.id;
    const snapshot = s.checkpoint(id, "Before switching context off");
    let b = s.mutate(id, captured.board.revision, {
      type: "context",
      enabled: false,
    });
    b = s.restore(id, snapshot, b.revision);
    assert.equal(b.contextEnabled, false);
    const output = runHook(
      {
        session_id: "toggle-chat",
        turn_id: "second",
        hook_event_name: "UserPromptSubmit",
        prompt: "New public question",
      },
      s,
    );
    const text = JSON.stringify(output);
    assert(!text.includes("GRAPH_ONLY_SENTINEL"));
    assert(text.includes("context OFF"));
    assert(text.includes("branchline_reflect"));
    b = s.get(id);
    assert.equal(b.turns.length, 2);
    assert.equal(b.lastInjectedRevision, null);
    const node = b.nodes.find((n) => n.turnIds.includes(b.turns[1].id))!;
    assert.equal(
      s.reflect(id, node.id, "Public title", "Public conclusion").skipped,
      false,
    );
    runHook(
      {
        session_id: "toggle-chat",
        turn_id: "second",
        hook_event_name: "Stop",
        last_assistant_message: "Final answer",
      },
      s,
    );
    assert.equal(s.get(id).turns[1].answer, "Final answer");
    const other = s.capture({
      session_id: "another-chat",
      turn_id: "other",
      hook_event_name: "UserPromptSubmit",
      prompt: "Independent chat",
    });
    assert.equal(other.board.contextEnabled, true);
    assert.notEqual(other.board.id, id);
  } finally {
    s.close();
  }
  const reopened = new Store(s.directory);
  try {
    let b = reopened.get(id);
    assert.equal(b.contextEnabled, false);
    b = reopened.mutate(id, b.revision, { type: "context", enabled: true });
    const output = runHook(
      {
        session_id: "toggle-chat",
        turn_id: "third",
        hook_event_name: "UserPromptSubmit",
        prompt: "Continue with the map",
      },
      reopened,
    );
    assert(JSON.stringify(output).includes("GRAPH_ONLY_SENTINEL"));
    assert(reopened.get(id).lastInjectedRevision !== null);
  } finally {
    reopened.close();
  }
});

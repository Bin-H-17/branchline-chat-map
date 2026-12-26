import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync } from "node:fs";
import { resolve } from "node:path";
import { test } from "node:test";
import { runHook } from "../server/hooks";
import { Store, stableId } from "../server/store";
import {
  applyOperation,
  compileContext,
  freshBoard,
  freshNode,
  validateBoard,
} from "../shared/model";

function setup() {
  mkdirSync(".tmp/tests", { recursive: true });
  const store = new Store(mkdtempSync(resolve(".tmp/tests/handoff-")));
  const id = stableId("b", "s");
  function ask(turn_id: string, prompt: string) {
    const response = runHook(
      {
        session_id: "s",
        turn_id,
        hook_event_name: "UserPromptSubmit",
        prompt,
      },
      store,
    ).hookSpecificOutput!.additionalContext;
    return response.slice(response.indexOf('{"schema":'));
  }
  function stop(turn_id: string, answer: string) {
    runHook(
      {
        session_id: "s",
        turn_id,
        hook_event_name: "Stop",
        last_assistant_message: answer,
      },
      store,
    );
  }
  return { store, id, ask, stop };
}

test("a new prompt uses exactly the saved preview, even at the budget boundary", () => {
  const { store, id, ask, stop } = setup();
  try {
    const first = ask("r", "FIRST_PROMPT");
    assert.deepEqual(JSON.parse(first).nodes, []);
    assert.equal(store.get(id).turns[0].prompt, "FIRST_PROMPT");
    stop("r", "earlier");
    store.mutate(id, store.revision(id), {
      type: "focus",
      id: stableId("n", "r"),
    });
    for (let i = 0; i < 14; i++) {
      const turn = String(i);
      const before = store.get(id);
      const text = ask(turn, "QUESTION_" + i);
      assert.equal(text, compileContext(before).text);
      assert.equal(store.get(id).lastInjectedRevision, before.revision);
      assert.equal(store.get(id).focusId, stableId("n", turn));
      assert.ok(text.length <= 18000);
      store.reflect(
        id,
        stableId("n", turn),
        "topic " + i,
        "c" + i + "文".repeat(1528),
      );
      stop(turn, "ANSWER_" + i);
    }
    assert.ok(compileContext(store.get(id)).omitted > 0);
  } finally {
    store.close();
  }
});

test("automatic summaries replace excerpts by default, even after a title edit", () => {
  const { store, id, ask, stop } = setup();
  try {
    ask("a", "old 200");
    const nodeId = stableId("n", "a");
    store.reflect(id, nodeId, "price", "budget 300");
    stop("a", "raw answer");
    const preview = compileContext(store.get(id));
    assert.deepEqual(preview.summaryIds, [nodeId]);
    assert.match(preview.text, /budget 300/);
    assert.doesNotMatch(preview.text, /200|raw answer/);
    const edit = (patch: object) =>
      store.mutate(id, store.revision(id), { type: "edit", id: nodeId, patch });
    assert.doesNotMatch(
      compileContext(edit({ title: "new title" })).text,
      /old 200|raw answer/,
    );
    assert.match(
      compileContext(edit({ summaryOnly: false })).text,
      /raw answer/,
    );
    assert.equal(store.get(id).turns[0].prompt, "old 200");
    edit({ summary: "budget 400" });
    ask("a", "steering");
    assert.match(compileContext(store.get(id)).text, /budget 400/);
    assert.doesNotMatch(
      compileContext(store.get(id)).text,
      /old 200|raw answer/,
    );
  } finally {
    store.close();
  }
});

test("new steering retires an outdated automatic conclusion, replays do not", () => {
  const { store, id, ask, stop } = setup();
  try {
    ask("a", "first");
    const nodeId = stableId("n", "a");
    store.reflect(id, nodeId, "old title", "obsolete conclusion");
    stop("a", "prior answer");
    assert.doesNotMatch(ask("a", "first"), /first|prior answer/);
    assert.equal(store.get(id).nodes[0].summary, "obsolete conclusion");
    const steering = ask("a", "budget 300");
    assert.doesNotMatch(steering, /obsolete conclusion|budget 300/);
    stop("a", "updated");
    const next = ask("b", "continue");
    assert.match(next, /budget 300/);
    assert.doesNotMatch(next, /obsolete conclusion|old title/);
    assert.match(store.get(id).turns[0].prompt, /first/);
  } finally {
    store.close();
  }
});

test("a note added at the focus enters the next handoff without changing the focus", () => {
  const b = freshBoard("map");
  b.nodes.push(
    freshNode("a", "A", "conversation"),
    freshNode("b", "B", "conversation"),
  );
  b.focusId = "a";
  const added = applyOperation(b, {
    type: "add",
    node: { ...freshNode("cost", "cost"), summary: "limit 300" },
    parentId: "a",
  });
  assert.equal(added.focusId, "a");
  assert.equal(added.edges[0].kind, "reference");
  assert.match(compileContext(added).text, /limit 300/);
  assert.doesNotMatch(
    compileContext(applyOperation(added, { type: "focus", id: "b" })).text,
    /limit 300/,
  );
});

test("back follows multiple switches, skips removed topics and stays local to the map", () => {
  let b = freshBoard("map");
  b.nodes = ["a", "b", "c", "d"].map((id) => freshNode(id, "private-" + id));
  for (const id of ["a", "b", "c", "d"])
    b = applyOperation(b, { type: "focus", id });
  b = validateBoard(JSON.parse(JSON.stringify(b)));
  assert.doesNotMatch(
    compileContext(b).text,
    /private-[abc]|returnTrail|returnId/,
  );
  b = applyOperation(b, { type: "remove", ids: ["b"] });
  b = applyOperation(b, { type: "back", id: "c" });
  assert.equal(b.focusId, "c");
  assert.equal(b.returnId, "a");
  assert.throws(() => applyOperation(b, { type: "back", id: "d" }));
  b = applyOperation(b, { type: "back", id: "a" });
  assert.equal(b.focusId, "a");
  assert.equal(b.returnId, undefined);
});

test("a replay cannot reveal the URL or file hidden by an automatic summary", () => {
  const { store, id, ask, stop } = setup();
  try {
    ask("a", "original prompt");
    const nodeId = stableId("n", "a");
    store.reflect(id, nodeId, "topic", "public decision");
    stop("a", "original answer");
    const b = store.get(id);
    Object.assign(b.nodes[0], {
      content: "RAW_BLOCK",
      fileName: "RAW_FILE",
      url: "https://example.org/RAW_URL",
      attachment: { mime: "text/plain", base64: "cHJpdmF0ZQ==" },
    });
    const saved = store.save(b);
    const preview = compileContext(saved).text;
    assert.doesNotMatch(preview, /RAW_|branchline_attachment/);
    assert.equal(ask("a", "original prompt"), preview);
    assert.doesNotMatch(
      ask("a", "correction"),
      /RAW_|branchline_attachment|public decision/,
    );
    assert.doesNotMatch(
      compileContext(store.get(id)).text,
      /RAW_|branchline_attachment/,
    );
    assert.ok(store.get(id).nodes[0].attachment);
  } finally {
    store.close();
  }
});

test("a long first exchange does not bury a later correction or accept a stale stop", () => {
  const { store, id, ask, stop } = setup();
  try {
    ask("a", "INITIAL_200" + "p".repeat(900));
    const old = "FIRST_200" + "a".repeat(1200);
    stop("a", old);
    ask("a", "CHANGE_300");
    stop("a", old);
    assert.equal(store.get(id).turns[0].status, "running");
    stop("a", "LATEST_300");
    const text = ask("b", "continue");
    assert.match(text, /CHANGE_300/);
    assert.match(text, /LATEST_300/);
    assert.equal(JSON.parse(text).truncatedFields, 1);
  } finally {
    store.close();
  }
});

test("late, unversioned and replayed reflections cannot replace a newer correction", () => {
  const { store, id, stop } = setup();
  const send = (prompt: string) =>
    runHook(
      {
        session_id: "s",
        turn_id: "a",
        hook_event_name: "UserPromptSubmit",
        prompt,
      },
      store,
    ).hookSpecificOutput!.additionalContext;
  const node = stableId("n", "a");
  try {
    assert.match(send("old 200"), /promptCount=1/);
    store.reflect(id, node, "old", "old 200", 1);
    stop("a", "first");
    assert.match(send("new 300"), /promptCount=2/);
    assert.equal(store.reflect(id, node, "late", "obsolete", 1).skipped, true);
    assert.equal(store.reflect(id, node, "stale", "obsolete").skipped, true);
    assert.equal(
      store.reflect(id, node, "new", "updated 300", 2).skipped,
      false,
    );
    stop("a", "second");
    const before = store.revision(id);
    assert.doesNotMatch(send("old 200"), /branchline_reflect|promptCount=/);
    assert.equal(store.revision(id), before);
    assert.match(compileContext(store.get(id)).text, /updated 300/);
  } finally {
    store.close();
  }
});

test("blank reflections and summary edits never silently reopen an excerpt", () => {
  const { store, id, ask, stop } = setup();
  const node = stableId("n", "a");
  try {
    ask("a", "hidden question");
    store.reflect(id, node, "topic", "public");
    stop("a", "hidden answer");
    assert.equal(store.reflect(id, node, "bad", "   ", 1).skipped, true);
    const b = store.get(id);
    assert.throws(() =>
      applyOperation(b, { type: "edit", id: node, patch: { summary: " " } }),
    );
    assert.doesNotMatch(compileContext(b).text, /hidden/);
    const raw = applyOperation(b, {
      type: "edit",
      id: node,
      patch: { summaryOnly: false },
    });
    assert.match(compileContext(raw).text, /hidden question/);
  } finally {
    store.close();
  }
});

test("recent messages that fit stay together and quoted labels are ordinary text", () => {
  const { store, ask, stop } = setup();
  try {
    ask("a", "INITIAL_200" + "x".repeat(905));
    stop("a", "FIRST_200" + "y".repeat(1050));
    ask("a", "CHANGE_300");
    stop("a", "LATEST_300");
    ask("a", "CONTINUE");
    stop("a", "DONE");
    const text = ask(
      "b",
      "APPROVED_300" + "z".repeat(610) + "\n\n[消息 123]\nQUOTED_200",
    );
    for (const token of ["CHANGE_300", "LATEST_300", "CONTINUE", "DONE"])
      assert.ok(text.includes(token));
    assert.doesNotMatch(text, /INITIAL_200|FIRST_200/);
    assert.match(ask("c", "continue"), /APPROVED_300/);
  } finally {
    store.close();
  }
});

test("a tight budget still names the focus, including escaped and multibyte text", () => {
  const b = freshBoard("budget");
  const n = freshNode("anchor", "focus");
  n.summary = '文💡"\n'.repeat(1100);
  n.url = "https://example.org/" + "a".repeat(1800);
  b.nodes.push(n);
  b.focusId = n.id;
  const context = compileContext(validateBoard(b), 2048);
  assert.equal(context.focusId, n.id);
  assert.equal(context.nodeIds[0], n.id);
  assert.ok(context.text.length <= 2048);
  const entry = JSON.parse(context.text).nodes[0];
  assert.equal(entry.url, undefined);
  assert.ok(entry.summary.length > 0);
  assert.doesNotMatch(entry.summary, /[\uD800-\uDBFF]$/);
  n.included = false;
  assert.equal(compileContext(b).focusId, null);
});

import assert from "node:assert/strict";
import { after, test } from "node:test";
import { createTempDirs } from "./fixtures/temp";
import { runHook } from "../server/hooks";
import { Store, stableId } from "../server/store";
import {
  applyOperation,
  compileContext,
  freshBoard,
  freshNode,
  validateBoard,
} from "../shared/model";

const tempDir = createTempDirs(after);
function setup() {
  const store = new Store(tempDir());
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

test("a cleared manual summary stays private and editable after restore", () => {
  const { store, id, ask } = setup();
  try {
    const node = stableId("n", "a");
    ask("a", "RAW");
    store.reflect(id, node, "title", "OLD");
    const edit = (patch: object) =>
      store.mutate(id, store.revision(id), { type: "edit", id: node, patch });
    edit({ summaryOnly: true });
    const checkpoint = store.checkpoint(id, "compact");
    edit({ summaryOnly: false, summary: "" });
    const restored = store.restore(id, checkpoint, store.revision(id));
    assert.doesNotMatch(compileContext(restored).text, /RAW|OLD/);
    assert.equal(edit({ included: false }).nodes[0].included, false);
  } finally {
    store.close();
  }
});

test("an interrupted turn ignores an empty stop and a late summary", () => {
  const { store, id, ask } = setup();
  try {
    ask("a", "question");
    const turn = { session_id: "s", turn_id: "a" };
    store.capture({ ...turn, hook_event_name: "Interrupt" });
    store.capture({ ...turn, hook_event_name: "Stop" });
    assert.equal(store.get(id).turns[0].status, "interrupted");
    assert.equal(
      store.reflect(id, stableId("n", "a"), "late", "answer").skipped,
      true,
    );
  } finally {
    store.close();
  }
});

test("restoring across a group boundary keeps both versions out of the handoff", () => {
  const { store, id, ask } = setup();
  try {
    const a = stableId("n", "a"),
      b = stableId("n", "b");
    ask("a", "RAW_A");
    store.reflect(id, a, "first", "OLD_200");
    ask("b", "RAW_B");
    store.reflect(id, b, "second", "OTHER");
    const separate = store.checkpoint(id, "separate");
    store.mutate(id, store.revision(id), {
      type: "group",
      ids: [a, b],
      title: "group",
    });
    const grouped = store.checkpoint(id, "grouped");
    const edit = () =>
      store.mutate(id, store.revision(id), {
        type: "edit",
        id: a,
        patch: { summary: "NEW_300", included: true },
      });
    edit();
    const split = store.restore(id, separate, store.revision(id));
    assert.ok(split.nodes.every((n) => !n.included));
    assert.deepEqual(compileContext(split).nodeIds, []);
    edit();
    store.mutate(id, store.revision(id), {
      type: "edit",
      id: b,
      patch: { included: true },
    });
    const merged = store.restore(id, grouped, store.revision(id));
    assert.equal(merged.nodes[0].included, false);
    assert.doesNotMatch(ask("c", "continue"), /OLD_|RAW_|OTHER|NEW_/);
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

for (const scenario of [
  "refreshed",
  "summary only",
  "awaiting summary",
  "manual",
] as const) {
  test(`checkpoint restore after same-turn correction: ${scenario}`, () => {
    const { store, id, ask, stop } = setup();
    const node = stableId("n", "a");
    const edit = (patch: object) =>
      store.mutate(id, store.revision(id), { type: "edit", id: node, patch });
    const restore = (snapshot: string) =>
      store.restore(id, snapshot, store.revision(id));
    try {
      ask("a", "RAW_INITIAL_200");
      store.reflect(id, node, "OLD_TITLE", "OLD_SUMMARY_200", 1);
      stop("a", "RAW_ANSWER_200");
      const initial = store.checkpoint(id, "automatic");
      if (scenario === "summary only") edit({ summaryOnly: true });
      if (scenario === "manual") edit({ summary: "USER_DECISION" });
      const snapshot = store.checkpoint(id, "before correction");
      // A later manual correction must also survive an automatic checkpoint.
      if (scenario === "manual") {
        const recovered = restore(initial).nodes[0];
        assert.equal(recovered.summary, "USER_DECISION");
        assert.equal(recovered.locked, true);
      }

      ask("a", "RAW_CORRECTION_300");
      if (scenario === "refreshed" || scenario === "manual") {
        const result = store.reflect(
          id,
          node,
          "NEW_TITLE",
          "NEW_SUMMARY_300",
          2,
        );
        assert.equal(result.skipped, scenario === "manual");
      }
      stop("a", "RAW_ANSWER_300");

      const restored = restore(snapshot);
      assert.match(restored.turns[0].prompt, /RAW_CORRECTION_300/);
      const preview = compileContext(store.get(id));
      assert.equal(ask("b", "continue"), preview.text);
      assert.deepEqual(preview.summaryIds, [node]);
      assert.doesNotMatch(preview.text, /RAW_|OLD_SUMMARY_200/);
      const entry = preview.entries[0];
      if (scenario === "manual") {
        assert.equal(entry.summary, "USER_DECISION");
        assert.equal(restored.nodes[0].locked, true);
      } else {
        assert.notEqual(restored.nodes[0].title, "OLD_TITLE");
        if (scenario === "refreshed") {
          assert.equal(entry.summary, "NEW_SUMMARY_300");
        } else {
          assert.equal(restored.nodes[0].summaryOnly, true);
          assert.ok(entry.summary.trim());
        }
      }
    } finally {
      store.close();
    }
  });
}

test("restoring separate nodes keeps a grouped topic's summary-only setting", () => {
  const { store, id, ask } = setup();
  try {
    ask("a", "RAW_A");
    ask("b", "RAW_B");
    const checkpoint = store.checkpoint(id, "separate");
    const a = stableId("n", "a");
    store.mutate(id, store.revision(id), {
      type: "group",
      ids: [a, stableId("n", "b")],
      title: "Topic",
    });
    store.mutate(id, store.revision(id), {
      type: "edit",
      id: a,
      patch: { summary: "Manual conclusion", summaryOnly: true },
    });
    const restored = store.restore(id, checkpoint, store.revision(id));
    assert.equal(restored.nodes.length, 2);
    assert.ok(restored.nodes.every((n) => n.summaryOnly && n.summary.trim()));
    assert.doesNotMatch(ask("c", "next"), /RAW_|Manual conclusion/);
  } finally {
    store.close();
  }
});

for (const scenario of ["locked", "pending", "before summary"] as const) {
  test(`restoring a checkpoint keeps later summary-only protection: ${scenario}`, () => {
    const { store, id, ask } = setup();
    const node = stableId("n", "a");
    const edit = (patch: object) =>
      store.mutate(id, store.revision(id), { type: "edit", id: node, patch });
    try {
      ask("a", "RAW_PROMPT");
      if (scenario === "locked") {
        edit({ summary: "MANUAL", summaryOnly: false });
      } else if (scenario === "pending") {
        store.reflect(id, node, "Initial", "First", 1);
        edit({ summaryOnly: true });
        ask("a", "RAW_CORRECTION");
      }
      const checkpoint = store.checkpoint(id, "earlier");
      if (scenario === "locked") edit({ summaryOnly: true });
      else
        store.reflect(
          id,
          node,
          "Current",
          "LATEST",
          scenario === "pending" ? 2 : 1,
        );
      const restored = store.restore(id, checkpoint, store.revision(id));
      const preview = compileContext(restored);
      assert.equal(ask("b", "next"), preview.text);
      assert.doesNotMatch(preview.text, /RAW_/);
      assert.equal(
        preview.entries[0].summary,
        scenario === "locked" ? "MANUAL" : "LATEST",
      );
    } finally {
      store.close();
    }
  });
}

test("checkpoint restore keeps exclusions when splitting a topic or restoring a source", () => {
  const { store, id, ask } = setup();
  const mutate = (operation: object) =>
    store.mutate(id, store.revision(id), operation);
  try {
    ask("public", "VISIBLE");
    ask("a", "HIDDEN_A");
    ask("b", "HIDDEN_B");
    const a = stableId("n", "a");
    const b = stableId("n", "b");
    mutate({ type: "add", node: freshNode("note", "HIDDEN_NOTE") });
    const checkpoint = store.checkpoint(id, "separate");
    mutate({ type: "group", ids: [a, b], title: "Topic" });
    for (const target of [a, "note"])
      mutate({ type: "edit", id: target, patch: { included: false } });
    const restored = store.restore(id, checkpoint, store.revision(id));
    const preview = compileContext(restored);
    assert.deepEqual(preview.nodeIds, [stableId("n", "public")]);
    assert.equal(ask("c", "next"), preview.text);
    assert.doesNotMatch(preview.text, /HIDDEN/);
  } finally {
    store.close();
  }
});

test("checkpoint restore does not put a corrected auto summary back on the same prompt", () => {
  const { store, id, ask } = setup();
  try {
    ask("a", "RAW");
    const node = stableId("n", "a");
    store.reflect(id, node, "first", "OLD", 1);
    const checkpoint = store.checkpoint(id, "first");
    // A prior version allowed multiple reflections for one input.
    const legacy = store.get(id);
    Object.assign(legacy.nodes[0], { title: "corrected", summary: "NEW" });
    store.save(legacy);
    const restored = store.restore(id, checkpoint, store.revision(id));
    assert.equal(restored.nodes[0].summary, "NEW");
    assert.doesNotMatch(ask("b", "next"), /RAW|OLD/);
  } finally {
    store.close();
  }
});

test("checkpoint restore after history sync invalidates an old conclusion", () => {
  const { store, id, ask } = setup();
  try {
    ask("a", "RAW_200");
    store.reflect(id, stableId("n", "a"), "old", "OLD_200", 1);
    const checkpoint = store.checkpoint(id, "first");
    store.syncPublicHistory(
      {
        threadId: "s",
        turns: [
          {
            id: "a",
            status: "running",
            messages: [
              { id: "first", role: "user", text: "RAW_200" },
              { id: "later", role: "user", text: "RAW_300" },
            ],
          },
        ],
      },
      store.revision(id),
    );
    const restored = store.restore(id, checkpoint, store.revision(id));
    assert.match(restored.turns[0].prompt, /RAW_300/);
    assert.doesNotMatch(ask("b", "next"), /RAW_|OLD_200/);
  } finally {
    store.close();
  }
});

test("checkpoint restore preserves an explicit summary-only choice through later steering", () => {
  const { store, id, ask } = setup();
  try {
    ask("a", "RAW_FIRST");
    const node = stableId("n", "a");
    store.reflect(id, node, "topic", "OLD", 1);
    const checkpoint = store.checkpoint(id, "implicit");
    store.mutate(id, store.revision(id), {
      type: "edit",
      id: node,
      patch: { summaryOnly: true },
    });
    store.restore(id, checkpoint, store.revision(id));
    ask("a", "RAW_FOLLOWUP");
    assert.equal(store.get(id).nodes[0].summaryOnly, true);
    assert.doesNotMatch(ask("b", "next"), /RAW_|OLD/);
  } finally {
    store.close();
  }
});

test("restoring a checkpoint pauses handoff on widening focus or losing the chosen topic", () => {
  const { store, id, ask } = setup();
  const node = stableId("n", "a");
  const mutate = (operation: object) =>
    store.mutate(id, store.revision(id), operation);
  try {
    ask("a", "PRIVATE");
    const all = store.checkpoint(id, "full map");
    mutate({ type: "focus", id: node });
    const focused = store.checkpoint(id, "branch");
    assert.equal(
      store.restore(id, all, store.revision(id)).contextEnabled,
      false,
    );
    mutate({ type: "context", enabled: true });
    mutate({ type: "remove", ids: [node] });
    const restored = store.restore(id, focused, store.revision(id));
    assert.equal(restored.nodes[0].included, false);
    assert.equal(restored.contextEnabled, false);
  } finally {
    store.close();
  }
});

test("same-millisecond checkpoints keep the newest 30, including the recovery copy", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1000 });
  const { store, id, ask } = setup();
  try {
    ask("a", "initial");
    let newest = "";
    for (let i = 0; i < 31; i++) newest = store.checkpoint(id, String(i));
    assert.equal(store.history(id)[0].id, newest);
    store.restore(id, newest, store.revision(id));
    const history = store.history(id);
    assert.equal(history.length, 30);
    assert.equal(history[0].title, "恢复前自动备份");
  } finally {
    store.close();
  }
});

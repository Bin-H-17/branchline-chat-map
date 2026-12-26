import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdirSync, mkdtempSync } from "node:fs";
import { resolve } from "node:path";
import { Store } from "../server/store";
import { runHook } from "../server/hooks";
import {
  applyOperation,
  compileContext,
  freshBoard,
  freshNode,
} from "../shared/model";

test("one chat can revisit a fork twice, quote one conclusion and keep the original", () => {
  mkdirSync(".tmp/tests", { recursive: true });
  const store = new Store(mkdtempSync(resolve(".tmp/tests/focus-")));
  try {
    function ask(turn_id: string) {
      const event = { session_id: "same-chat", turn_id };
      const result = runHook(
        { ...event, hook_event_name: "UserPromptSubmit", prompt: turn_id },
        store,
      );
      const text = result.hookSpecificOutput!.additionalContext;
      const payload = JSON.parse(text.slice(text.indexOf('{"schema":')));
      runHook(
        {
          ...event,
          hook_event_name: "Stop",
          last_assistant_message: "answer " + turn_id,
        },
        store,
      );
      const node = store.get(payload.boardId).nodes.at(-1)!;
      store.reflect(payload.boardId, node.id, turn_id, "summary " + turn_id);
      return { id: node.id, payload };
    }
    const root = ask("root");
    const boardId = root.payload.boardId;
    const focus = (id: string) =>
      store.mutate(boardId, store.revision(boardId), { type: "focus", id });
    focus(root.id);
    const a = ask("A");
    ask("A1");
    focus(a.id);
    const leaf = ask("initial budget 200");
    focus(root.id);
    const b = ask("B");
    const next = ask("B1");
    const board = store.get(boardId);
    assert.equal(
      new Set(board.nodes.map((n) => n.x + "/" + n.y)).size,
      board.nodes.length,
    );
    assert.equal(board.focusId, next.id);
    assert.deepEqual(
      next.payload.nodes.map((n: { id: string }) => n.id),
      [b.id, root.id],
    );
    const edited = store.mutate(boardId, board.revision, {
      type: "edit",
      id: leaf.id,
      patch: { summary: "budget 300" },
    });
    const quoted = store.mutate(boardId, edited.revision, {
      type: "connect",
      source: next.id,
      target: leaf.id,
      kind: "reference",
    });
    assert.equal(store.reflect(boardId, leaf.id, "old", "200").skipped, true);
    assert.equal(
      quoted.turns.some((t) => t.prompt.includes("200")),
      true,
    );
    const follow = ask("next");
    const json = JSON.stringify(follow.payload);
    assert.match(json, /budget 300/);
    assert.doesNotMatch(json, /initial budget|summary A/);
    assert.equal(
      follow.payload.nodes.find((n: { id: string }) => n.id === leaf.id).turns
        .length,
      0,
    );
    const resumed = focus(leaf.id);
    assert.doesNotMatch(compileContext(resumed).text, /initial budget/);
    const restored = applyOperation(resumed, {
      type: "edit",
      id: leaf.id,
      patch: { summaryOnly: false },
    });
    assert.match(compileContext(restored).text, /initial budget/);
    const removed = applyOperation(resumed, { type: "remove", ids: [leaf.id] });
    assert.equal(removed.contextEnabled, false);
  } finally {
    store.close();
  }
});

test("a reference to a different branch carries its summary, never its source turns", () => {
  const board = freshBoard("case");
  const source = freshNode("s", "old question", "conversation");
  source.turnIds = ["old"];
  source.summary = "reviewed finding";
  board.turns.push({
    id: "old",
    prompt: "raw question",
    answer: "raw answer",
    status: "complete",
    createdAt: "",
  });
  board.nodes.push(source, freshNode("t", "work"));
  board.focusId = "t";
  board.edges.push({ id: "r", source: "t", target: "s", kind: "reference" });
  const context = compileContext(board);
  assert.match(context.text, /reviewed finding/);
  assert.doesNotMatch(context.text, /old question|raw answer|raw question/);
  source.included = false;
  assert.doesNotMatch(compileContext(board).text, /reviewed finding/);
});

test("a budget edit follows a shared reference but leaves a separate alternative intact", () => {
  for (const shared of [true, false]) {
    const board = freshBoard("alternatives");
    board.nodes.push(
      freshNode("a", "Plan A"),
      freshNode("b", "Plan B"),
      { ...freshNode("cost-a", "Budget"), summary: "217" },
      { ...freshNode("cost-b", "Budget"), summary: "217" },
    );
    board.edges.push(
      { id: "ra", source: "a", target: "cost-a", kind: "reference" },
      {
        id: "rb",
        source: "b",
        target: shared ? "cost-a" : "cost-b",
        kind: "reference",
      },
    );
    board.focusId = "a";
    const edited = applyOperation(board, {
      type: "edit",
      id: "cost-a",
      patch: { summary: "463" },
    });
    const other = applyOperation(edited, { type: "focus", id: "b" });
    const preview = compileContext(other);
    assert.deepEqual(preview.nodeIds, ["b", shared ? "cost-a" : "cost-b"]);
    assert.equal(preview.entries[1].summary, shared ? "463" : "217");
    const back = applyOperation(other, { type: "back", id: "a" });
    assert.equal(compileContext(back).entries[1].summary, "463");
  }
});

test("a nearby citation beats distant ancestors and follows only included sources", () => {
  const board = freshBoard("long");
  for (let i = 0; i <= 12; ++i) {
    const n = freshNode("n" + i, "topic", "conversation");
    n.summary = "答".repeat(1500);
    board.nodes.push(n);
    if (i)
      board.edges.push({
        id: "e" + i,
        source: "n" + (i - 1),
        target: n.id,
        kind: "context",
      });
  }
  board.focusId = "n12";
  const citation = freshNode("citation", "original question", "conversation");
  citation.summary = "other finding";
  board.nodes.push(citation);
  board.edges.push({
    id: "r",
    source: "n11",
    target: citation.id,
    kind: "reference",
  });
  const ctx = compileContext(board);
  assert.ok(ctx.omitted > 0);
  assert.deepEqual(ctx.nodeIds.slice(0, 3), ["n12", "n11", "citation"]);
  assert.deepEqual(ctx.summaryIds, ["citation"]);
  board.nodes[11].included = false;
  assert.doesNotMatch(compileContext(board).text, /other finding/);
  board.edges.push({
    id: "r2",
    source: "n12",
    target: citation.id,
    kind: "reference",
  });
  assert.deepEqual(compileContext(board).summaryIds, ["citation"]);
  board.nodes[12].summary = "short";
  board.nodes[11].included = true;
  board.edges.pop();
  assert.doesNotMatch(compileContext(board, 2048).text, /other finding/);
  board.nodes[10].summary = "short";
  board.edges.push({
    id: "r3",
    source: "n10",
    target: citation.id,
    kind: "reference",
  });
  const retried = compileContext(board, 2048);
  assert.deepEqual(retried.summaryIds, ["citation"]);
  assert.deepEqual(retried.nodeIds, ["n12", "n10", "citation"]);
  citation.summary = "长".repeat(1601);
  assert.equal(compileContext(board).truncatedFields, 1);
});
test("return survives automatic follow-ups and reopening, without adding its target to context", () => {
  mkdirSync(".tmp/tests", { recursive: true });
  const dir = mkdtempSync(resolve(".tmp/tests/return-"));
  let store = new Store(dir);
  try {
    const board = freshBoard("manual");
    board.nodes.push(
      freshNode("a", "earlier subject"),
      freshNode("b", "current subject"),
    );
    board.focusId = "a";
    const start = store.importBoard(board);
    const picked = store.mutate(start.id, start.revision, {
      type: "focus",
      id: "b",
    });
    assert.equal(picked.returnId, "a");
    assert.doesNotMatch(
      compileContext(picked).text,
      /earlier subject|returnId/,
    );
    store.close();
    store = new Store(dir);
    assert.equal(store.get(start.id).returnId, "a");
    const follow = store.capture({
      session_id: "return-test",
      turn_id: "root",
      prompt: "main",
      hook_event_name: "UserPromptSubmit",
    }).board;
    const root = follow.nodes[0].id;
    const second = store.capture({
      session_id: "return-test",
      turn_id: "first",
      prompt: "first branch",
      hook_event_name: "UserPromptSubmit",
    }).board;
    const leaf = second.nodes.at(-1)!.id;
    const select = (id: string) =>
      store.mutate(second.id, store.revision(second.id), { type: "focus", id });
    select(leaf);
    select(root);
    const next = store.capture({
      session_id: "return-test",
      turn_id: "second",
      prompt: "other branch",
      hook_event_name: "UserPromptSubmit",
    }).board;
    assert.equal(next.returnId, leaf);
    assert.doesNotMatch(compileContext(next).text, /first branch/);
    const back = select(next.returnId!);
    assert.equal(back.returnId, next.focusId);
    assert.equal(back.focusId, leaf);
    assert.equal(back.edges.length, 2);
    assert.doesNotMatch(compileContext(back).text, /other branch/);
    assert.equal(store.get(start.id).returnId, "a");
  } finally {
    store.close();
  }
});

test("unavailable return targets disappear and never widen the focus", () => {
  const board = freshBoard("availability");
  board.nodes.push(
    freshNode("a", "one", "conversation"),
    freshNode("b", "two", "conversation"),
    freshNode("c", "three", "conversation"),
  );
  board.focusId = "a";
  board.contextEnabled = false;
  const switched = applyOperation(board, { type: "focus", id: "b" });
  const excluded = applyOperation(switched, {
    type: "edit",
    id: "a",
    patch: { included: false },
  });
  assert.equal(excluded.returnId, undefined);
  assert.throws(() => applyOperation(excluded, { type: "focus", id: "a" }));
  assert.equal(
    applyOperation(switched, { type: "remove", ids: ["a"] }).returnId,
    undefined,
  );
  assert.equal(
    applyOperation(switched, { type: "group", ids: ["c", "a"], title: "group" })
      .returnId,
    undefined,
  );
  assert.equal(
    applyOperation(switched, { type: "group", ids: ["a", "c"], title: "group" })
      .returnId,
    undefined,
  );
  const back = applyOperation(switched, { type: "focus", id: "a" });
  assert.equal(back.contextEnabled, false);
  assert.equal(back.focusId, "a");
});

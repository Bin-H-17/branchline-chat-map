import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync } from "node:fs";
import { resolve } from "node:path";
import { Store, stableId, ConflictError } from "../server/store";
import { fetchPublicHistory } from "../server/codex-history";
import {
  extractPublicHistory,
  PublicHistoryInput,
} from "../server/public-history";

mkdirSync(".tmp/tests", { recursive: true });
const makeStore = () => new Store(mkdtempSync(resolve(".tmp/tests/history-")));
const fixture = (): PublicHistoryInput => ({
  threadId: "thread",
  turns: [
    {
      id: "native-turn",
      status: "complete",
      messages: [
        { id: "u1", role: "user", text: "first question" },
        { id: "a1", role: "assistant", text: "clarification" },
        { id: "u2", role: "user", text: "follow up" },
        { id: "u3", role: "user", text: "follow up" },
        { id: "a2", role: "assistant", text: "final answer" },
      ],
    },
  ],
});
test("public history allowlist rejects another chat and excludes non-final/private items", () => {
  const t = {
    id: "thread",
    historyMode: "legacy",
    turns: [
      {
        id: "turn",
        status: "completed",
        itemsView: "full",
        items: [
          {
            id: "u",
            type: "userMessage",
            content: [
              { type: "text", text: "user" },
              { type: "image", url: "PRIVATE_IMAGE" },
            ],
          },
          {
            id: "a",
            type: "agentMessage",
            phase: "final_answer",
            text: "public",
          },
          {
            id: "b",
            type: "agentMessage",
            phase: "commentary",
            text: "PRIVATE_COMMENTARY",
          },
          { id: "c", type: "reasoning", text: "PRIVATE_REASONING" },
          { id: "d", type: "agentMessage", text: "UNKNOWN_PHASE" },
          { id: "e", type: "commandExecution", text: "PRIVATE_TOOL" },
        ],
      },
    ],
  };
  const result = extractPublicHistory(t, "thread");
  assert.equal(result.turns[0].messages.length, 2);
  assert(!/PRIVATE|UNKNOWN/.test(JSON.stringify(result)));
  assert.throws(() => extractPublicHistory(t, "other"));
});
test("history uses native IDs, preserves steering and repeated messages, and is idempotent with live hooks", () => {
  const s = makeStore();
  try {
    let r = s.syncPublicHistory(fixture(), null);
    assert.equal(r.board.id, stableId("b", "thread"));
    assert.equal(r.board.turns.length, 1);
    assert.match(
      r.board.turns[0].prompt,
      /\[消息 3\]\nfollow up[\s\S]*\[消息 4\]\nfollow up/,
    );
    assert.match(
      r.board.turns[0].answer,
      /\[消息 2\]\nclarification[\s\S]*\[消息 5\]\nfinal answer/,
    );
    const rev = r.board.revision;
    r = s.syncPublicHistory(fixture(), rev);
    assert.equal(r.board.revision, rev);
    s.capture({
      session_id: "thread",
      turn_id: "native-turn",
      hook_event_name: "Stop",
      last_assistant_message: "final answer",
    });
    assert.equal(s.get(r.board.id).revision, rev);
    s.capture({
      session_id: "thread",
      turn_id: "native-turn",
      hook_event_name: "UserPromptSubmit",
      prompt: "new steering",
    });
    s.capture({
      session_id: "thread",
      turn_id: "native-turn",
      hook_event_name: "Stop",
      last_assistant_message: "new answer",
    });
    const latest = s.get(r.board.id);
    r = s.syncPublicHistory(fixture(), latest.revision);
    assert.match(r.board.turns[0].prompt, /new steering/);
    assert.match(r.board.turns[0].answer, /final answer[\s\S]*new answer/);
    assert.equal(s.list().length, 1);
  } finally {
    s.close();
  }
});
test("history reconciles hook messages once and protects user edits, deleted nodes and disabled context", () => {
  const s = makeStore();
  try {
    let b = s.capture({
      session_id: "thread",
      turn_id: "native-turn",
      hook_event_name: "UserPromptSubmit",
      prompt: "first question",
    }).board;
    b = s.mutate(b.id, b.revision, {
      type: "edit",
      id: b.nodes[0].id,
      patch: { title: "My title", summary: "My summary" },
    });
    b = s.mutate(b.id, b.revision, { type: "context", enabled: false });
    b = s.syncPublicHistory(fixture(), b.revision).board;
    assert.equal(b.turns[0].prompt.split("first question").length, 2);
    assert.equal(b.nodes[0].title, "My title");
    assert.equal(b.contextEnabled, false);
    b = s.mutate(b.id, b.revision, { type: "remove", ids: [b.nodes[0].id] });
    assert.equal(
      s.syncPublicHistory(fixture(), b.revision).board.nodes.length,
      0,
    );
    assert.equal(
      s.capture({
        session_id: "thread",
        turn_id: "native-turn",
        hook_event_name: "Stop",
        last_assistant_message: "another answer",
      }).board.nodes.length,
      0,
    );
  } finally {
    s.close();
  }
});
test("conflicting revision or over-limit history rolls back both tables", () => {
  const s = makeStore();
  try {
    const b = s.syncPublicHistory(fixture(), null).board;
    const rows = JSON.stringify(
      s.db.prepare("SELECT * FROM public_messages").all(),
    );
    assert.throws(() => s.syncPublicHistory(fixture(), null), ConflictError);
    const huge = fixture();
    huge.turns[0].messages.push({
      id: "u4",
      role: "user",
      text: "x".repeat(1_000_000),
    });
    assert.throws(() => s.syncPublicHistory(huge, b.revision));
    assert.equal(
      JSON.stringify(s.db.prepare("SELECT * FROM public_messages").all()),
      rows,
    );
    assert.equal(s.get(b.id).revision, b.revision);
  } finally {
    s.close();
  }
});
test("late hook activation creates an answer-only turn and later history fills the same turn", () => {
  const s = makeStore();
  try {
    const b = s.capture({
      session_id: "thread",
      turn_id: "native-turn",
      hook_event_name: "Stop",
      last_assistant_message: "final answer",
    }).board;
    assert.equal(b.turns.length, 1);
    const synced = s.syncPublicHistory(fixture(), b.revision).board;
    assert.equal(synced.turns.length, 1);
    assert.equal(synced.turns[0].answer.split("final answer").length, 2);
  } finally {
    s.close();
  }
});

test("older history backfill keeps chronological order without backwards automatic edges", () => {
  const s = makeStore();
  try {
    const b = s.capture({
      session_id: "thread",
      turn_id: "new",
      hook_event_name: "UserPromptSubmit",
      prompt: "new",
    }).board;
    const original = structuredClone(b.nodes[0]);
    const h: PublicHistoryInput = {
      threadId: "thread",
      turns: ["old", "middle", "new"].map((id) => ({
        id,
        status: "running",
        messages: [{ id: `m-${id}`, role: "user", text: id }],
      })),
    };
    const r = s.syncPublicHistory(h, b.revision).board;
    assert.deepEqual(
      r.turns.map((t) => t.id),
      h.turns.map((t) => stableId("t", t.id)),
    );
    assert.deepEqual(
      r.nodes.find((n) => n.id === original.id),
      original,
    );
    const order = new Map(h.turns.map((t, i) => [stableId("n", t.id), i]));
    assert(r.edges.every((e) => order.get(e.source)! < order.get(e.target)!));
  } finally {
    s.close();
  }
});

test("a full snapshot with a new correction can reopen a completed turn", () => {
  const s = makeStore();
  try {
    const initial = fixture();
    initial.turns[0].messages = initial.turns[0].messages.slice(0, 2);
    const b = s.syncPublicHistory(initial, null).board;
    s.reflect(b.id, b.nodes[0].id, "old", "200", 1);
    initial.turns[0].messages.push({
      id: "u2",
      role: "user",
      text: "correct to 300",
    });
    initial.turns[0].status = "running";
    const after = s.syncPublicHistory(initial, s.revision(b.id)).board;
    assert.equal(after.turns[0].status, "running");
    assert.match(after.turns[0].prompt, /correct to 300/);
    assert.doesNotMatch(after.nodes[0].summary, /200/);
  } finally {
    s.close();
  }
});

test("stale completed snapshots cannot finish newer steering; partial snapshots cannot reorder messages", () => {
  const s = makeStore();
  try {
    let b = s.syncPublicHistory(fixture(), null).board;
    b = s.capture({
      session_id: "thread",
      turn_id: "native-turn",
      hook_event_name: "UserPromptSubmit",
      prompt: "still working",
    }).board;
    b = s.syncPublicHistory(fixture(), b.revision).board;
    assert.equal(b.turns[0].status, "running");
    const subset = fixture();
    subset.turns[0].messages = subset.turns[0].messages.slice(2);
    assert.throws(() => s.syncPublicHistory(subset, b.revision));
    assert.equal(s.get(b.id).revision, b.revision);
    assert.throws(() =>
      extractPublicHistory(
        { id: "thread", historyMode: "paginated", turns: [] },
        "thread",
      ),
    );
    assert.throws(() =>
      extractPublicHistory(
        {
          id: "thread",
          turns: [
            {
              id: "turn",
              status: "completed",
              itemsView: "summary",
              items: [],
            },
          ],
        },
        "thread",
      ),
    );
  } finally {
    s.close();
  }
});

test("partial or permuted native turn histories are rejected without changing the saved graph", () => {
  const s = makeStore();
  try {
    const h: PublicHistoryInput = {
      threadId: "thread",
      turns: ["one", "two", "three"].map((id) => ({
        id,
        status: "complete",
        messages: [{ id: `m-${id}`, role: "user", text: id }],
      })),
    };
    const b = s.syncPublicHistory(h, null).board;
    assert.throws(() =>
      s.syncPublicHistory({ ...h, turns: [h.turns[1]] }, b.revision),
    );
    assert.throws(() =>
      s.syncPublicHistory({ ...h, turns: [...h.turns].reverse() }, b.revision),
    );
    assert.deepEqual(s.get(b.id), b);
    assert.deepEqual(
      s.syncPublicHistory({ ...h, turns: h.turns.slice(0, 2) }, b.revision)
        .board,
      b,
    );
  } finally {
    s.close();
  }
});

test("paginated Codex history follows every cursor with full items, and rejects partial/cyclic pages", async () => {
  const requested: any[] = [];
  const turn = (id: string) => ({
    id,
    status: "completed",
    itemsView: "full",
    items: [
      {
        id: `u-${id}`,
        type: "userMessage",
        content: [{ type: "text", text: id }],
      },
    ],
  });
  const result = await fetchPublicHistory(async (method, params: any) => {
    requested.push({ method, params });
    if (method === "thread/read")
      return { thread: { id: "thread", historyMode: "paginated" } };
    return params.cursor
      ? { data: [turn("two")], nextCursor: null }
      : { data: [turn("one")], nextCursor: "next" };
  }, "thread");
  assert.deepEqual(
    result.turns.map((t) => t.id),
    ["one", "two"],
  );
  assert(
    requested
      .slice(1)
      .every(
        (r) =>
          r.params.itemsView === "full" &&
          r.params.sortDirection === "asc" &&
          r.params.threadId === "thread",
      ),
  );
  await assert.rejects(
    fetchPublicHistory(
      async (method) =>
        method === "thread/read"
          ? { thread: { id: "thread", historyMode: "paginated" } }
          : { data: [], nextCursor: "same" },
      "thread",
    ),
  );
  await assert.rejects(
    fetchPublicHistory(
      async (method) =>
        method === "thread/read"
          ? { thread: { id: "thread", historyMode: "paginated" } }
          : {
              data: [{ ...turn("one"), itemsView: "summary" }],
              nextCursor: null,
            },
      "thread",
    ),
  );
});

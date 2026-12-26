import { after, test } from "node:test";
import assert from "node:assert/strict";
import { createTempDirs } from "./fixtures/temp";
import { Store, stableId, ConflictError } from "../server/store";
import { fetchPublicHistory } from "../server/codex-history";
import { compileContext, freshNode, localExcerpt } from "../shared/model";
import {
  extractPublicHistory,
  PublicHistoryInput,
} from "../server/public-history";

const tempDir = createTempDirs(after);
const makeStore = () => new Store(tempDir());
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
    assert.equal(
      localExcerpt(r.board.nodes[0], r.board.turns[0]),
      "new answer",
    );
    // This read predates the latest correction. Do not give the stale reader
    // a count that would let it overwrite the latest exchange.
    assert.deepEqual(r.pending, []);
    assert.equal(s.list().length, 1);
  } finally {
    s.close();
  }
});
test("a history retry offers only missing summaries and each prompt batch accepts one", () => {
  const s = makeStore();
  try {
    const history = fixture();
    const { board, pending } = s.syncPublicHistory(history, null);
    const { id } = board;
    const nodeId = board.nodes[0].id;
    const sync = () => s.syncPublicHistory(history, s.revision(id));
    const write = (summary: string, count?: number) =>
      s.reflect(id, nodeId, "topic", summary, count).skipped;
    assert.deepEqual(pending, [
      { nodeId, turnIds: [board.turns[0].id], promptCount: 3 },
    ]);
    assert.deepEqual(sync().pending, pending);
    assert.equal(write("missing count"), true);
    assert.equal(write(" ", 3), true);
    assert.equal(write("current 300", 3), false);
    const revision = s.revision(id);
    assert.equal(write("late 200", 3), true);
    assert.deepEqual(sync().pending, []);
    assert.equal(s.revision(id), revision);
    assert.equal(s.get(id).nodes[0].summary, "current 300");

    history.turns[0].messages.push(
      { id: "u4", role: "user", text: "replace with 400" },
      { id: "a3", role: "assistant", text: "updated 400" },
    );
    const changed = sync();
    assert.deepEqual(changed.pending, [{ ...pending[0], promptCount: 4 }]);
    assert.equal(write("obsolete 300", 3), true);
    assert.equal(write("corrected 400", 4), false);
    assert.deepEqual(sync().pending, []);
    assert.equal(s.get(id).nodes[0].summary, "corrected 400");
  } finally {
    s.close();
  }
});
test("partial history never queues unrelated, interrupted or grouped turns", () => {
  const s = makeStore();
  try {
    const history = fixture();
    const first = history.turns[0];
    history.turns.push(
      { ...first, id: "later" },
      { ...first, id: "interrupted", status: "interrupted" },
    );
    const { board, pending } = s.syncPublicHistory(history, null);
    assert.deepEqual(
      pending.map((item) => item.nodeId),
      [stableId("n", first.id), stableId("n", "later")],
    );
    const prefix = s.syncPublicHistory(fixture(), board.revision);
    assert.deepEqual(prefix.pending, [pending[0]]);
    const grouped = s.mutate(board.id, prefix.board.revision, {
      type: "group",
      title: "Combined",
      ids: pending.map((item) => item.nodeId),
    });
    assert.deepEqual(
      s.syncPublicHistory(history, grouped.revision).pending,
      [],
    );
  } finally {
    s.close();
  }
});
test("an empty Stop cannot present the old answer as a reply to newer steering", () => {
  const s = makeStore();
  try {
    const turn = { session_id: "thread", turn_id: "native-turn" };
    const ask = (prompt: string) =>
      s.capture({ ...turn, hook_event_name: "UserPromptSubmit", prompt });
    const stop = (last_assistant_message: string | null) =>
      s.capture({ ...turn, hook_event_name: "Stop", last_assistant_message })
        .board;
    ask("budget");
    const first = stop("OLD_200");
    assert.equal(localExcerpt(first.nodes[0], first.turns[0]), "OLD_200");
    ask("CORRECTION_300");
    const empty = stop(null);
    assert.match(empty.turns[0].answer, /OLD_200/);
    assert.equal(localExcerpt(empty.nodes[0], empty.turns[0]), "");
    const preview = compileContext(empty).text;
    assert.match(preview, /CORRECTION_300/);
    assert.doesNotMatch(preview, /OLD_200/);
    const latest = stop("UPDATED_300");
    assert.equal(localExcerpt(latest.nodes[0], latest.turns[0]), "UPDATED_300");
    assert.match(compileContext(latest).text, /UPDATED_300/);
  } finally {
    s.close();
  }
});
test("a local answer excerpt is bounded and never becomes a cross-branch summary", () => {
  const s = makeStore();
  try {
    const history = fixture();
    history.turns[0].messages.at(-1)!.text =
      "LOCAL_" + "x".repeat(152) + "💡".repeat(80);
    const { board } = s.syncPublicHistory(history, null);
    const [node] = board.nodes;
    const [turn] = board.turns;
    const excerpt = localExcerpt(node, turn);
    assert.match(excerpt, /^LOCAL_/);
    assert.ok(excerpt.length <= 160);
    assert.match(excerpt, /…$/);
    assert.doesNotMatch(excerpt, /[\uD800-\uDBFF](?![\uDC00-\uDFFF])/);
    assert.equal(node.summary, "");
    assert.equal(localExcerpt(node, undefined), "");
    assert.equal(localExcerpt({ ...node, locked: true }, turn), "");
    assert.equal(localExcerpt({ ...node, summaryOnly: true }, turn), "");
    assert.equal(localExcerpt({ ...node, summary: "manual" }, turn), "");
    assert.equal(localExcerpt({ ...node, turnIds: [turn.id, "b"] }, turn), "");
    assert.equal(localExcerpt(node, { ...turn, status: "interrupted" }), "");
    assert.equal(localExcerpt(node, { ...turn, status: "running" }), "");
    board.nodes.push(freshNode("other", "Other branch"));
    board.focusId = "other";
    board.edges.push({
      id: "ref",
      kind: "reference",
      source: "other",
      target: node.id,
    });
    const preview = compileContext(board);
    assert.ok(preview.summaryIds.includes(node.id));
    assert.doesNotMatch(preview.text, /LOCAL_|clarification|follow up/);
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
    const synced = s.syncPublicHistory(fixture(), b.revision);
    assert.deepEqual(synced.pending, []);
    b = synced.board;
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
    const { board: after, pending } = s.syncPublicHistory(
      initial,
      s.revision(b.id),
    );
    assert.deepEqual(pending, []);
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

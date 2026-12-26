import { DatabaseSync } from "node:sqlite";
import { mkdirSync, readFileSync, existsSync } from "node:fs";
import { resolve, dirname, join, isAbsolute } from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { homedir } from "node:os";
import {
  PublicHistory,
  StoredMessage,
  mergePublicMessages,
  projectMessages,
} from "./public-history";
import {
  applyOperation,
  Board,
  compileContext,
  freshBoard,
  freshNode,
  LIMITS,
  prefersSummary,
  validateBoard,
} from "../shared/model";

export function dataDirectory() {
  if (process.env.BRANCHLINE_DATA_DIR)
    return resolve(process.env.BRANCHLINE_DATA_DIR);
  const root =
    process.env.PLUGIN_ROOT || resolve(dirname(process.argv[1]), "..");
  const configPath = join(root, "runtime.local.json");
  if (existsSync(configPath)) {
    let config;
    try {
      config = JSON.parse(readFileSync(configPath, "utf8"));
    } catch {
      throw Error(
        "runtime.local.json 无法读取或解析；为保护原有图谱，不切换数据目录",
      );
    }
    if (
      typeof config.dataDirectory !== "string" ||
      !isAbsolute(config.dataDirectory)
    )
      throw Error(
        "runtime.local.json 必须指定绝对数据目录；为保护原有图谱，不切换数据目录",
      );
    return resolve(config.dataDirectory);
  }
  if (process.env.PLUGIN_DATA)
    return join(process.env.PLUGIN_DATA, "branchline");
  return join(homedir(), ".local", "share", "branchline");
}
export const stableId = (type: string, value: string) =>
  `${type}_${createHash("sha256").update(value).digest("hex").slice(0, 32)}`;
export class ConflictError extends Error {
  constructor() {
    super("图谱已有新变化，请刷新后重试；本次修改尚未保存");
  }
}
// The first accepted summary consumes this input. Only new user input
// reopens a captured node for automatic reflection.
function canReflect(node: Board["nodes"][number]) {
  return (
    node.origin === "capture" &&
    node.kind === "conversation" &&
    !node.locked &&
    node.turnIds.length === 1
  );
}

function invalidateSummary(node: Board["nodes"][number]) {
  node.title = "本轮有补充";
  node.summary = node.summaryOnly ? "等待更新摘要" : "";
  node.origin = "capture";
}

// A checkpoint owns the layout and human edits, but not the conversation log.
function reconcileSummaries(restored: Board, current: Board) {
  const oldPrompts = new Map(restored.turns.map((t) => [t.id, t.prompt]));
  const prompts = new Map(current.turns.map((t) => [t.id, t.prompt]));
  const latest = new Map(current.nodes.map((n) => [n.id, n]));
  const owner = new Map(
    current.nodes.flatMap((n) => n.turnIds.map((id) => [id, n] as const)),
  );
  for (const node of restored.nodes) {
    // A split or merged topic is as private as its most restricted turn.
    // Recover deleted cards visibly, without adding them to the next prompt.
    const next = latest.get(node.id);
    // A conclusion for a group cannot be assigned to any one of its members.
    node.included &&=
      !!next?.included &&
      node.turnIds.length === next.turnIds.length &&
      node.turnIds.every((id) => owner.get(id) === next);
    if (node.kind !== "conversation") continue;
    const compact = node.turnIds.some((id) => {
      const source = owner.get(id);
      return source && prefersSummary(source);
    });
    if (compact) {
      node.summaryOnly = true;
      if (!node.summary.trim()) node.summary = "等待更新摘要";
    }
    if (node.locked || node.origin === "user" || node.turnIds.length !== 1)
      continue;
    const [id] = node.turnIds;
    if (
      next?.turnIds.length === 1 &&
      next.turnIds[0] === id &&
      (next.locked || (next.origin === "agent" && next.summary.trim()))
    ) {
      node.title = next.title;
      node.summary =
        node.summaryOnly && !next.summary.trim() ? "暂无摘要" : next.summary;
      node.origin = next.origin;
      node.locked = next.locked;
    } else if (oldPrompts.get(id) !== prompts.get(id)) {
      // Preserve implicit summary-only display even when the summary expires.
      if (prefersSummary(node)) node.summaryOnly = true;
      invalidateSummary(node);
    }
  }
}

export class Store {
  db: DatabaseSync;
  constructor(public directory: string) {
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    this.db = new DatabaseSync(join(directory, "branchline.sqlite"));
    // Install contention handling BEFORE the first operation on a new database.
    // Concurrent plugin/hook startup can race both WAL setup and schema creation.
    try {
      this.db.exec("PRAGMA busy_timeout=1000;");
      const deadline = Date.now() + 4000;
      for (;;) {
        try {
          this.db.exec("PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;");
          this.db.exec(
            "CREATE TABLE IF NOT EXISTS boards (id TEXT PRIMARY KEY, revision INTEGER NOT NULL, updated TEXT NOT NULL, body TEXT NOT NULL); CREATE TABLE IF NOT EXISTS snapshots (id TEXT PRIMARY KEY, board_id TEXT NOT NULL REFERENCES boards(id), title TEXT NOT NULL, created TEXT NOT NULL, body TEXT NOT NULL);",
          );
          this.db.exec(
            "CREATE TABLE IF NOT EXISTS public_messages (board_id TEXT NOT NULL, turn_id TEXT NOT NULL, body TEXT NOT NULL, PRIMARY KEY(board_id,turn_id));",
          );
          this.db.exec(
            "CREATE TABLE IF NOT EXISTS offered_files (board_id TEXT PRIMARY KEY REFERENCES boards(id), revision INTEGER NOT NULL, node_ids TEXT NOT NULL);",
          );
          break;
        } catch (error) {
          if (
            Date.now() >= deadline ||
            !/database (?:is )?(?:locked|busy)/i.test(String(error))
          )
            throw error;
          Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25);
        }
      }
      this.db.exec("PRAGMA busy_timeout=5000;");
    } catch (error) {
      this.db.close();
      throw error;
    }
  }
  close() {
    this.db.close();
  }
  list(query = "", offset = 0) {
    return this.db
      .prepare(
        "SELECT id, revision, updated, json_extract(body,'$.title') title, json_array_length(body,'$.nodes') nodeCount FROM boards WHERE instr(lower(json_extract(body,'$.title')),lower(?)) > 0 ORDER BY updated DESC, id LIMIT 200 OFFSET ?",
      )
      .all(query, offset);
  }
  get(id: string): Board {
    const row = this.db
      .prepare("SELECT body FROM boards WHERE id=?")
      .get(id) as { body: string } | undefined;
    if (!row) throw Error("图谱不存在");
    return validateBoard(JSON.parse(row.body));
  }
  has(id: string) {
    return !!this.db.prepare("SELECT id FROM boards WHERE id=?").get(id);
  }
  revision(id: string) {
    const row = this.db
      .prepare("SELECT revision FROM boards WHERE id=?")
      .get(id) as { revision: number } | undefined;
    if (!row) throw Error("图谱不存在");
    return row.revision;
  }
  save(b: Board) {
    b = validateBoard(b);
    const messageSize = this.db
      .prepare(
        "SELECT coalesce(sum(length(cast(body AS BLOB))),0) bytes FROM public_messages WHERE board_id=?",
      )
      .get(b.id) as { bytes: number };
    if (messageSize.bytes > LIMITS.importBytes)
      throw Error("公开消息索引已达到 16 MB 上限，未截断或覆盖原文");
    b.revision++;
    b.updatedAt = new Date().toISOString();
    const body = JSON.stringify(b);
    if (Buffer.byteLength(body) > LIMITS.importBytes)
      throw Error("图谱已达到 16 MB 存储上限，请导出并开启新图谱");
    this.db
      .prepare(
        "INSERT INTO boards(id,revision,updated,body) VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET revision=excluded.revision,updated=excluded.updated,body=excluded.body",
      )
      .run(b.id, b.revision, b.updatedAt, body);
    return b;
  }
  transaction<T>(fn: () => T): T {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const result = fn();
      this.db.exec("COMMIT");
      return result;
    } catch (e) {
      this.db.exec("ROLLBACK");
      throw e;
    }
  }
  create(title: string) {
    return this.transaction(() =>
      this.save(freshBoard(`b_${randomUUID()}`, title)),
    );
  }
  mutate(id: string, revision: number, op: unknown) {
    return this.transaction(() => {
      const b = this.get(id);
      if (b.revision !== revision) throw new ConflictError();
      return this.save(applyOperation(b, op));
    });
  }
  snapshotInside(b: Board, title: string) {
    const id = randomUUID();
    this.db
      .prepare(
        "INSERT INTO snapshots(id,board_id,title,created,body) VALUES(?,?,?,?,?)",
      )
      .run(
        id,
        b.id,
        title.slice(0, 160),
        new Date().toISOString(),
        JSON.stringify(b),
      );
    this.db
      .prepare(
        "DELETE FROM snapshots WHERE board_id=? AND id NOT IN (SELECT id FROM snapshots WHERE board_id=? ORDER BY created DESC, rowid DESC LIMIT 30)",
      )
      .run(b.id, b.id);
    return id;
  }
  checkpoint(id: string, title: string) {
    return this.transaction(() => this.snapshotInside(this.get(id), title));
  }
  history(id: string) {
    return this.db
      .prepare(
        "SELECT id,title,created FROM snapshots WHERE board_id=? ORDER BY created DESC, rowid DESC",
      )
      .all(id);
  }
  restore(id: string, snapshotId: string, revision: number) {
    return this.transaction(() => {
      const current = this.get(id);
      if (current.revision !== revision) throw new ConflictError();
      const row = this.db
        .prepare("SELECT body FROM snapshots WHERE id=? AND board_id=?")
        .get(snapshotId, id) as { body: string } | undefined;
      if (!row) throw Error("检查点不存在");
      const restored = validateBoard(JSON.parse(row.body));
      reconcileSummaries(restored, current);
      this.snapshotInside(current, "恢复前自动备份");
      // Do not silently switch from a branch to the full map or a hidden focus.
      const usableFocus = restored.focusId
        ? restored.nodes.some((n) => n.id === restored.focusId && n.included)
        : !current.focusId;
      // Restore graph structure, never roll back the immutable captured conversation log.
      return this.save({
        ...restored,
        turns: current.turns,
        contextEnabled: current.contextEnabled && usableFocus,
        revision: current.revision,
        lastInjectedRevision: current.lastInjectedRevision,
      });
    });
  }
  importBoard(input: unknown) {
    const b = validateBoard(input);
    return this.transaction(() =>
      this.save({
        ...b,
        id: `b_${randomUUID()}`,
        title: `${b.title} · 导入`.slice(0, 160),
        revision: 0,
        lastInjectedRevision: null,
      }),
    );
  }
  reflect(
    id: string,
    nodeId: string,
    title: string,
    summary: string,
    promptCount?: number,
  ) {
    return this.transaction(() => {
      const b = this.get(id),
        n = b.nodes.find((n) => n.id === nodeId);
      if (!n) throw Error("节点不存在");
      if (
        !canReflect(n) ||
        !summary.trim() ||
        !title.trim() ||
        b.turns.find((t) => t.id === n.turnIds[0])?.status === "interrupted"
      )
        return { board: b, skipped: true };
      const count = this.messages(b, n.turnIds[0]).filter(
        (m) => m.role === "user",
      ).length;
      // Old clients can still summarize an unambiguous single prompt.
      if ((promptCount ?? 1) !== count) return { board: b, skipped: true };
      n.title = title;
      n.summary = summary;
      n.origin = "agent";
      return { board: this.save(b), skipped: false };
    });
  }
  private messages(b: Board, turnId: string): StoredMessage[] {
    const row = this.db
      .prepare(
        "SELECT body FROM public_messages WHERE board_id=? AND turn_id=?",
      )
      .get(b.id, turnId) as { body: string } | undefined;
    if (row) return JSON.parse(row.body);
    const turn = b.turns.find((t) => t.id === turnId);
    return [
      ...(turn?.prompt
        ? [
            {
              id: "legacy-user",
              role: "user" as const,
              text: turn.prompt,
              source: "legacy" as const,
            },
          ]
        : []),
      ...(turn?.answer
        ? [
            {
              id: "legacy-assistant",
              role: "assistant" as const,
              text: turn.answer,
              source: "legacy" as const,
            },
          ]
        : []),
    ];
  }
  private saveMessages(
    b: Board,
    turnId: string,
    messages: StoredMessage[],
    newUserInput: boolean,
  ) {
    const turn = b.turns.find((t) => t.id === turnId)!;
    if (newUserInput) {
      const node = b.nodes.find((n) => n.turnIds.includes(turnId));
      if (
        node?.origin === "capture" &&
        !node.locked &&
        node.turnIds.length === 1 &&
        messages.filter((m) => m.role === "user").length > 1
      )
        node.title = "本轮有补充";
      // A correction can arrive after reflect, including through history sync.
      // Preserve explicit privacy settings and human edits across this gap.
      if (
        node?.origin === "agent" &&
        !node.locked &&
        node.turnIds.length === 1
      ) {
        // Imported conversations can contain embedded sources. Never unmask
        // those sources while waiting for an updated summary.
        if (
          prefersSummary(node) &&
          (node.attachment || node.url || node.fileName || node.content)
        )
          node.summaryOnly = true;
        invalidateSummary(node);
      }
    }
    Object.assign(turn, projectMessages(messages));
    // Keep absent offsets absent without reordering existing keys on a replay.
    if (turn.promptStart === undefined) delete turn.promptStart;
    if (turn.answerStart === undefined) delete turn.answerStart;
    this.db
      .prepare(
        "INSERT INTO public_messages(board_id,turn_id,body) VALUES(?,?,?) ON CONFLICT(board_id,turn_id) DO UPDATE SET body=excluded.body",
      )
      .run(b.id, turnId, JSON.stringify(messages));
  }
  private ensureTurn(
    b: Board,
    nativeTurnId: string,
    prompt = "",
    historyParent?: string | null,
  ) {
    const turnId = stableId("t", nativeTurnId);
    const existing = b.turns.find((t) => t.id === turnId);
    if (existing) return existing; // Never resurrect a node the user removed/grouped.
    if (b.turns.length >= LIMITS.turns || b.nodes.length >= LIMITS.nodes)
      throw Error("图谱容量已满，请导出后开启新聊天");
    const turn: Board["turns"][number] = {
      id: turnId,
      prompt: "",
      answer: "",
      status: "running",
      createdAt: new Date().toISOString(),
    };
    b.turns.push(turn);
    const n = freshNode(
      stableId("n", nativeTurnId),
      prompt.replace(/\s+/g, " ").slice(0, 52) || "待归纳的讨论",
      "conversation",
    );
    n.origin = "capture";
    n.turnIds = [turnId];
    const parent =
      historyParent !== undefined
        ? b.nodes.find((n) => n.id === historyParent)
        : b.focusId
          ? b.nodes.find((n) => n.id === b.focusId)
          : b.nodes.filter((n) => n.kind === "conversation").at(-1);
    n.x = parent ? parent.x + 310 : 40;
    n.y = parent
      ? parent.y +
        b.edges.filter((e) => e.source === parent.id && e.kind === "context")
          .length *
          190
      : 80;
    if (n.x > 99000) {
      n.x = 40;
      n.y = (parent?.y || 0) + 220;
    }
    // Siblings in another subtree can occupy the same column and row.
    // Probe free slots without displacing nodes the user has arranged.
    while (
      n.y > 99000 ||
      b.nodes.some(
        (other) =>
          Math.abs(other.x - n.x) < 270 && Math.abs(other.y - n.y) < 170,
      )
    ) {
      n.y += 190;
      if (n.y > 99000) {
        n.y = 80;
        n.x = n.x + 310 > 99000 ? 40 : n.x + 310;
      }
    }
    b.nodes.push(n);
    if (parent)
      b.edges.push({
        id: randomUUID(),
        source: parent.id,
        target: n.id,
        kind: "context",
      });
    if (b.focusId && historyParent === undefined) b.focusId = n.id;
    if (b.turns.length === 1) b.title = n.title;
    return turn;
  }
  syncPublicHistory(raw: unknown, expectedRevision: number | null) {
    const history = PublicHistory.parse(raw);
    if (Buffer.byteLength(JSON.stringify(history)) > LIMITS.importBytes)
      throw Error("公开聊天历史超过 16 MB，未同步");
    return this.transaction(() => {
      const id = stableId("b", history.threadId);
      if ((this.has(id) ? this.revision(id) : null) !== expectedRevision)
        throw new ConflictError();
      const b = this.has(id) ? this.get(id) : freshBoard(id);
      const before = JSON.stringify(b);
      const originalTurns = new Set(b.turns.map((t) => t.id));
      const canonicalIds = history.turns.map((t) => stableId("t", t.id));
      const confirmedTurnSet = new Set(
        (
          this.db
            .prepare(
              "SELECT turn_id FROM public_messages WHERE board_id=? AND EXISTS(SELECT 1 FROM json_each(public_messages.body) m WHERE json_extract(m.value,'$.source')='history')",
            )
            .all(id) as { turn_id: string }[]
        ).map((row) => row.turn_id),
      );
      const confirmedOrder = b.turns
        .filter((t) => confirmedTurnSet.has(t.id))
        .map((t) => t.id);
      const sharedTurns = canonicalIds.filter((id) => confirmedTurnSet.has(id));
      if (
        confirmedOrder.length &&
        canonicalIds.length &&
        (!sharedTurns.length ||
          sharedTurns.some((id, i) => id !== confirmedOrder[i]))
      )
        throw Error("轮次历史不完整或顺序冲突，未改动已保存内容");
      const originalNodes = new Map(
        b.nodes.flatMap((n) => n.turnIds.map((t) => [t, n] as const)),
      );
      const anchors: (
        { node: Board["nodes"][number]; index: number } | undefined
      )[] = [];
      let nextAnchor: (typeof anchors)[number];
      for (let i = history.turns.length - 1; i >= 0; i--) {
        anchors[i] = nextAnchor;
        const node = originalNodes.get(canonicalIds[i]);
        if (node) nextAnchor = { node, index: i };
      }
      let messagesChanged = false;
      const turnIds = new Set<string>();
      const pending: {
        nodeId: string;
        turnIds: string[];
        promptCount: number;
      }[] = [];
      let count = 0;
      let previousNode: string | null = null;
      for (const [entryIndex, entry] of history.turns.entries()) {
        if (turnIds.has(entry.id)) throw Error("历史包含重复轮次，未同步");
        turnIds.add(entry.id);
        if (!entry.messages.length) continue;
        const turn = this.ensureTurn(
          b,
          entry.id,
          entry.messages.find((m) => m.role === "user")?.text,
          previousNode,
        );
        const node = b.nodes.find((n) => n.turnIds.includes(turn.id));
        // Backfill older nodes before later captured nodes; do not move or
        // reconnect any existing user layout, focus, deleted or grouped node.
        if (!originalTurns.has(turn.id) && node) {
          const anchor = anchors[entryIndex];
          if (anchor) {
            const distance = anchor.index - entryIndex;
            node.x = anchor.node.x - 310 * distance;
            node.y = anchor.node.y;
            if (node.x < -99000) {
              node.x = -99000 + ((distance - 1) % 300) * 310;
              node.y = Math.min(
                99000,
                node.y + Math.ceil(distance / 300) * 220,
              );
            }
          }
        }
        previousNode = node?.id || null;
        const previous = this.messages(b, turn.id);
        const messages = mergePublicMessages(previous, entry.messages);
        if (JSON.stringify(previous) !== JSON.stringify(messages))
          messagesChanged = true;
        const userCount = (items: StoredMessage[]) =>
          items.filter((m) => m.role === "user").length;
        const promptCount = userCount(messages);
        const hasNewPrompt = promptCount > userCount(previous);
        this.saveMessages(b, turn.id, messages, hasNewPrompt);
        const incomingIds = new Set(entry.messages.map((m) => m.id));
        const hasLaterMessages = messages.some(
          (m) => m.source !== "history" || !incomingIds.has(m.id),
        );
        // An old completed snapshot must not finish newer, unanswered steering.
        if (
          !hasLaterMessages &&
          (hasNewPrompt ||
            turn.status !== "complete" ||
            entry.status === "complete")
        )
          turn.status = entry.status;
        if (
          !hasLaterMessages &&
          node?.included &&
          canReflect(node) &&
          promptCount &&
          turn.status === "complete" &&
          messages.at(-1)?.role === "assistant" &&
          messages.at(-1)?.text.trim()
        )
          pending.push({ nodeId: node.id, turnIds: node.turnIds, promptCount });
        count += entry.messages.length;
      }
      const order = new Map(canonicalIds.map((id, i) => [id, i]));
      b.turns.sort(
        (a, c) => (order.get(a.id) ?? Infinity) - (order.get(c.id) ?? Infinity),
      );
      if (!count && !this.has(id)) throw Error("这次聊天尚无可导入的公开消息");
      if (messagesChanged || JSON.stringify(b) !== before)
        Object.assign(b, this.save(b));
      return { board: b, publicMessageCount: count, pending };
    });
  }
  capture(
    event: {
      session_id: string;
      turn_id: string;
      hook_event_name: string;
      prompt?: string;
      last_assistant_message?: string | null;
    },
    prepareHandoff = false,
  ) {
    return this.transaction(() => {
      const id = stableId("b", event.session_id),
        turnId = stableId("t", event.turn_id);
      const b = this.has(id) ? this.get(id) : freshBoard(id);
      let turn = b.turns.find((t) => t.id === turnId);
      const existing = turn ? this.messages(b, turnId) : [];
      const replay = existing.some(
        (m) => m.role === "user" && m.text === event.prompt,
      );
      // Freeze the same revision the panel can preview, before spending any
      // space on the incoming prompt. The host already supplies that prompt.
      const handoff =
        prepareHandoff &&
        b.contextEnabled &&
        event.hook_event_name === "UserPromptSubmit"
          ? compileContext(
              turn
                ? {
                    ...b,
                    nodes: b.nodes.map((n) =>
                      !n.locked &&
                      n.origin !== "user" &&
                      !(replay && prefersSummary(n)) &&
                      n.turnIds.length === 1 &&
                      n.turnIds[0] === turnId
                        ? {
                            ...n,
                            title: "本轮讨论",
                            summary: "",
                            turnIds: [],
                            summaryOnly: true,
                          }
                        : n,
                    ),
                  }
                : b,
            )
          : null;
      const before = JSON.stringify(b);
      if (
        event.hook_event_name === "UserPromptSubmit" ||
        (event.hook_event_name === "Stop" && event.last_assistant_message)
      ) {
        turn = this.ensureTurn(b, event.turn_id, event.prompt);
        const messages = existing;
        const role =
          event.hook_event_name === "UserPromptSubmit" ? "user" : "assistant";
        const text =
          (role === "user" ? event.prompt : event.last_assistant_message) || "";
        // Hooks have no item ID. Treat exact replays as idempotent; history sync
        // supplies item IDs and can distinguish identical legitimate messages.
        if (text && !messages.some((m) => m.role === role && m.text === text)) {
          messages.push({
            id: `hook-${randomUUID()}`,
            role,
            text,
            source: "hook",
          });
          this.saveMessages(b, turnId, messages, role === "user");
          turn.status = role === "user" ? "running" : "complete";
        }
      } else if (
        turn &&
        event.hook_event_name === "Stop" &&
        turn.status === "running"
      ) {
        turn.status = "complete";
      } else if (
        turn &&
        event.hook_event_name === "Interrupt" &&
        turn.status === "running"
      ) {
        turn.status = "interrupted";
      }
      const changed = JSON.stringify(b) !== before;
      if (handoff) b.lastInjectedRevision = b.revision;
      if (changed) Object.assign(b, this.save(b));
      else if (handoff)
        this.db
          .prepare("UPDATE boards SET body=? WHERE id=?")
          .run(JSON.stringify(b), id);
      if (handoff) {
        // New prompts consume space only after the preview was delivered. Keep
        // just the IDs offered to that turn. Any graph edit changes the revision.
        const files = handoff.entries
          .filter((e) => e.attachment)
          .map((e) => e.id);
        if (files.length)
          this.db
            .prepare("INSERT OR REPLACE INTO offered_files VALUES(?,?,?)")
            .run(id, b.revision, JSON.stringify(files));
        else
          this.db.prepare("DELETE FROM offered_files WHERE board_id=?").run(id);
      }
      const node = b.nodes.find((n) => n.turnIds.includes(turnId));
      return {
        board: b,
        nodeId: node?.id,
        handoff,
        promptCount:
          replay || !node || !canReflect(node)
            ? undefined
            : existing.filter((m) => m.role === "user").length,
      };
    });
  }
  offeredFile(b: Board, nodeId: string) {
    const row = this.db
      .prepare(
        "SELECT node_ids FROM offered_files WHERE board_id=? AND revision=?",
      )
      .get(b.id, b.revision) as { node_ids: string } | undefined;
    return !!row && (JSON.parse(row.node_ids) as string[]).includes(nodeId);
  }
  context(id: string) {
    return compileContext(this.get(id));
  }
}

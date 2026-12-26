import { z } from "zod";
import { THEME_IDS } from "./themes";

export const LIMITS = {
  nodes: 2000,
  edges: 6000,
  turns: 5000,
  body: 16000,
  message: 1_000_000,
  promptExcerpt: 600,
  answerExcerpt: 900,
  importBytes: 16_000_000,
  context: 18000,
};
export const ID = z
  .string()
  .min(1)
  .max(120)
  .regex(/^[\w.-]+$/);
const text = (n: number) => z.string().max(n);
export const Color = z.enum(["mint", "blue", "amber", "rose", "slate"]);
export const Theme = z.enum(THEME_IDS);
export const AttachmentSchema = z.object({
  mime: z.enum([
    "text/plain",
    "application/pdf",
    "image/png",
    "image/jpeg",
    "image/webp",
    "application/octet-stream",
  ]),
  base64: z
    .string()
    .max(1_400_000)
    .regex(/^[A-Za-z0-9+/]*={0,2}$/),
});
export const TurnSchema = z.object({
  id: ID,
  prompt: text(LIMITS.message),
  answer: text(LIMITS.message),
  promptStart: z.number().int().min(0).max(LIMITS.message).optional(),
  answerStart: z.number().int().min(0).max(LIMITS.message).optional(),
  latestAnswerStart: z.number().int().min(0).max(LIMITS.message).optional(),
  status: z.enum(["running", "complete", "interrupted"]),
  createdAt: text(40),
});
export const NodeSchema = z.object({
  id: ID,
  kind: z.enum(["conversation", "note", "file", "link"]),
  title: text(160),
  summary: text(6000),
  color: Color,
  x: z.number().finite().min(-100000).max(100000),
  y: z.number().finite().min(-100000).max(100000),
  turnIds: z.array(ID).max(LIMITS.turns),
  url: text(2048).default(""),
  fileName: text(240).default(""),
  content: text(LIMITS.body).default(""),
  locked: z.boolean(),
  summaryOnly: z.boolean().optional(),
  included: z.boolean(),
  origin: z.enum(["capture", "agent", "user"]),
  attachment: AttachmentSchema.optional(),
});
export const EdgeSchema = z.object({
  id: ID,
  source: ID,
  target: ID,
  kind: z.enum(["context", "reference"]),
});
export const BoardSchema = z.object({
  schema: z.literal(1),
  id: ID,
  title: text(160),
  revision: z.number().int().nonnegative(),
  nodes: z.array(NodeSchema).max(LIMITS.nodes),
  edges: z.array(EdgeSchema).max(LIMITS.edges),
  turns: z.array(TurnSchema).max(LIMITS.turns),
  focusId: ID.nullable(),
  // Existing maps store only the top of the back stack.
  returnId: ID.optional(),
  returnTrail: z.array(ID).max(LIMITS.nodes).optional(),
  theme: Theme,
  contextEnabled: z.boolean().default(true),
  updatedAt: text(40),
  lastInjectedRevision: z.number().int().nullable(),
});
export type Board = z.infer<typeof BoardSchema>;
export type GraphNode = z.infer<typeof NodeSchema>;
export type Turn = z.infer<typeof TurnSchema>;
export type GraphEdge = z.infer<typeof EdgeSchema>;
export const OperationSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("add"),
    node: NodeSchema,
    parentId: ID.nullable().optional(),
  }),
  z.object({
    type: z.literal("edit"),
    id: ID,
    patch: NodeSchema.pick({
      title: true,
      summary: true,
      color: true,
      url: true,
      fileName: true,
      content: true,
      included: true,
      summaryOnly: true,
      locked: true,
    }).partial(),
  }),
  z.object({
    type: z.literal("move"),
    positions: z
      .array(
        z.object({ id: ID, x: z.number().finite(), y: z.number().finite() }),
      )
      .max(LIMITS.nodes),
  }),
  z.object({
    type: z.literal("connect"),
    source: ID,
    target: ID,
    kind: z.enum(["context", "reference"]),
  }),
  z.object({ type: z.literal("disconnect"), id: ID }),
  z.object({
    type: z.literal("remove"),
    ids: z.array(ID).min(1).max(LIMITS.nodes),
  }),
  z.object({
    type: z.literal("group"),
    ids: z.array(ID).min(2).max(100),
    title: text(160),
  }),
  z.object({ type: z.literal("focus"), id: ID.nullable() }),
  z.object({ type: z.literal("back"), id: ID }),
  z.object({ type: z.literal("theme"), theme: Theme }),
  z.object({ type: z.literal("context"), enabled: z.boolean() }),
  z.object({ type: z.literal("rename"), title: text(160) }),
]);
export type Operation = z.infer<typeof OperationSchema>;
export function freshBoard(id: string, title = "新的会话图谱"): Board {
  return {
    schema: 1,
    id,
    title,
    revision: 0,
    nodes: [],
    edges: [],
    turns: [],
    focusId: null,
    theme: "auto",
    contextEnabled: true,
    updatedAt: new Date().toISOString(),
    lastInjectedRevision: null,
  };
}
export function freshNode(
  id: string,
  title: string,
  kind: GraphNode["kind"] = "note",
): GraphNode {
  return {
    id,
    title,
    kind,
    summary: "",
    color:
      kind === "conversation"
        ? "mint"
        : kind === "link"
          ? "blue"
          : kind === "file"
            ? "amber"
            : "slate",
    x: 0,
    y: 0,
    turnIds: [],
    url: "",
    fileName: "",
    content: "",
    locked: kind !== "conversation",
    included: true,
    origin: "user",
  };
}
export function safeUrl(value: string) {
  try {
    const u = new URL(value);
    return ["https:", "http:"].includes(u.protocol) &&
      !u.username &&
      !u.password
      ? u.href
      : null;
  } catch {
    return null;
  }
}
function returnPath(b: Board) {
  return b.returnId ? [...(b.returnTrail ?? []), b.returnId] : [];
}

function setReturnPath(b: Board, path: string[]) {
  const available = new Set(
    b.nodes.filter((n) => n.included && n.id !== b.focusId).map((n) => n.id),
  );
  // Keep the most recent visit to each topic. The list cannot outgrow the map.
  const valid = [
    ...new Set(path.reverse().filter((id) => available.has(id))),
  ].reverse();
  const last = valid.pop();
  if (last) b.returnId = last;
  else delete b.returnId;
  if (valid.length) b.returnTrail = valid;
  else delete b.returnTrail;
}

export function validateBoard(input: unknown): Board {
  const b = BoardSchema.parse(input);
  const ids = new Set(b.nodes.map((n) => n.id)),
    turns = new Set(b.turns.map((t) => t.id));
  if (
    ids.size !== b.nodes.length ||
    turns.size !== b.turns.length ||
    new Set(b.edges.map((e) => e.id)).size !== b.edges.length
  )
    throw Error("重复的标识符");
  const assigned = new Set<string>();
  for (const n of b.nodes) {
    if (n.url && !safeUrl(n.url))
      throw Error("只接受无登录凭据的 HTTP/HTTPS 链接");
    if (n.attachment) {
      let size;
      try {
        size = atob(n.attachment.base64).length;
      } catch {
        throw Error("附件编码无效");
      }
      if (size > 1048576) throw Error("每个附件最大 1 MB");
    }
    for (const id of n.turnIds) {
      if (!turns.has(id) || assigned.has(id)) throw Error("轮次归属无效或重复");
      assigned.add(id);
    }
  }
  if (b.focusId && !ids.has(b.focusId)) throw Error("关注节点不存在");
  if (b.returnId || b.returnTrail) setReturnPath(b, returnPath(b));
  const pairs = new Set<string>();
  for (const e of b.edges) {
    const key = `${e.source}/${e.target}/${e.kind}`;
    if (
      !ids.has(e.source) ||
      !ids.has(e.target) ||
      e.source === e.target ||
      pairs.has(key)
    )
      throw Error("无效或重复关系");
    pairs.add(key);
  }
  // Kahn traversal is iterative and O(V+E); reference edges may form cycles.
  const degree = new Map(b.nodes.map((n) => [n.id, 0]));
  const children = new Map<string, string[]>();
  for (const e of b.edges.filter((e) => e.kind === "context")) {
    degree.set(e.target, degree.get(e.target)! + 1);
    children.set(e.source, [...(children.get(e.source) || []), e.target]);
  }
  const q = [...degree].filter(([, v]) => !v).map(([id]) => id);
  let count = 0;
  for (let i = 0; i < q.length; i++) {
    count++;
    for (const t of children.get(q[i]) || []) {
      degree.set(t, degree.get(t)! - 1);
      if (!degree.get(t)) q.push(t);
    }
  }
  if (count !== b.nodes.length)
    throw Error("上下文关系不能成环；关联资料可使用引用关系");
  return b;
}
export function applyOperation(board: Board, raw: unknown): Board {
  const op = OperationSchema.parse(raw),
    b = structuredClone(board);
  const find = (id: string) => {
    const n = b.nodes.find((n) => n.id === id);
    if (!n) throw Error("节点不存在");
    return n;
  };
  switch (op.type) {
    case "add":
      if (b.nodes.some((n) => n.id === op.node.id)) throw Error("节点已存在");
      b.nodes.push(op.node);
      if (op.parentId) {
        find(op.parentId);
        b.edges.push({
          id: crypto.randomUUID(),
          source: op.parentId,
          target: op.node.id,
          kind:
            op.node.kind === "file" ||
            op.node.kind === "link" ||
            (op.node.kind === "note" && op.parentId === b.focusId)
              ? "reference"
              : "context",
        });
      }
      break;
    case "edit": {
      const node = find(op.id);
      const wasCompact = prefersSummary(node);
      Object.assign(node, op.patch);
      if (
        node.kind === "conversation" &&
        op.patch.summaryOnly === undefined &&
        ((op.patch.summary !== undefined &&
          (wasCompact || node.summary.trim())) ||
          (op.patch.title !== undefined && wasCompact))
      ) {
        node.summaryOnly = true;
      }
      if (node.summaryOnly && !node.summary.trim())
        throw Error("请填写摘要，或先关闭「仅带摘要」");
      if (op.patch.title !== undefined || op.patch.summary !== undefined) {
        node.origin = "user";
        node.locked = true;
      }
      break;
    }
    case "move":
      for (const p of op.positions)
        Object.assign(find(p.id), { x: p.x, y: p.y });
      break;
    case "connect":
      b.edges.push({
        id: crypto.randomUUID(),
        source: op.source,
        target: op.target,
        kind: op.kind,
      });
      break;
    case "disconnect":
      b.edges = b.edges.filter((e) => e.id !== op.id);
      break;
    case "remove":
      b.nodes = b.nodes.filter((n) => !op.ids.includes(n.id));
      b.edges = b.edges.filter(
        (e) => !op.ids.includes(e.source) && !op.ids.includes(e.target),
      );
      if (b.focusId && op.ids.includes(b.focusId)) {
        b.focusId = null;
        // Losing a branch must never silently widen the next handoff.
        b.contextEnabled = false;
      }
      break;
    case "group": {
      const ids = [...new Set(op.ids)],
        nodes = ids.map(find);
      setReturnPath(
        b,
        returnPath(b).filter((id) => !ids.includes(id)),
      );
      if (nodes.some((n) => n.kind !== "conversation"))
        throw Error("只能将会话节点合为一个话题");
      const first = nodes[0];
      first.title = op.title || first.title;
      // A topic has one inclusion switch for the summaries and excerpts of every member.
      first.included = nodes.every((n) => n.included);
      if (nodes.some(prefersSummary)) first.summaryOnly = true;
      const groupedTurns = new Set(nodes.flatMap((n) => n.turnIds));
      first.turnIds = b.turns
        .filter((t) => groupedTurns.has(t.id))
        .map((t) => t.id);
      first.summary = nodes
        .map((n) => n.summary)
        .filter(Boolean)
        .join("\n")
        .slice(0, 6000);
      first.locked = true;
      first.origin = "user";
      b.nodes = b.nodes.filter((n) => !ids.includes(n.id) || n.id === first.id);
      const seen = new Set<string>();
      b.edges = b.edges.flatMap((e) => {
        const source = ids.includes(e.source) ? first.id : e.source,
          target = ids.includes(e.target) ? first.id : e.target,
          key = `${source}/${target}/${e.kind}`;
        if (source === target || seen.has(key)) return [];
        seen.add(key);
        return [{ ...e, source, target }];
      });
      if (b.focusId && ids.includes(b.focusId)) b.focusId = first.id;
      break;
    }
    case "focus": {
      if (op.id && !find(op.id).included)
        throw Error("请先将该节点纳入上下文，再从这里聊");
      const path = returnPath(b);
      if (b.focusId && b.focusId !== op.id) path.push(b.focusId);
      b.focusId = op.id;
      setReturnPath(b, path);
      break;
    }
    case "back": {
      const path = returnPath(b);
      if (path.pop() !== op.id || !find(op.id).included)
        throw Error("返回位置已变化，请重新选择");
      b.focusId = op.id;
      setReturnPath(b, path);
      break;
    }
    case "theme":
      b.theme = op.theme;
      break;
    case "context":
      b.contextEnabled = op.enabled;
      break;
    case "rename":
      b.title = op.title;
      break;
  }
  return validateBoard(b);
}
// Traverse nearest parents first, including every parent of a joined topic.
export function upstreamIds(b: Board) {
  if (!b.focusId) return new Set(b.nodes.map((n) => n.id));
  const ids = new Set([b.focusId]);
  const incoming = new Map<string, string[]>();
  for (const e of b.edges) {
    if (e.kind !== "context") continue;
    const parents = incoming.get(e.target) ?? [];
    parents.push(e.source);
    incoming.set(e.target, parents);
  }
  for (const id of ids) {
    for (const parent of incoming.get(id) ?? []) ids.add(parent);
  }
  return ids;
}
export function prefersSummary(n: GraphNode) {
  return (
    n.kind === "conversation" &&
    (n.summaryOnly ??
      (n.origin === "agent" && n.turnIds.length === 1 && !!n.summary.trim()))
  );
}
export function summaryOnlyFor(n: GraphNode, upstream: Set<string>) {
  return (
    n.kind === "conversation" && (prefersSummary(n) || !upstream.has(n.id))
  );
}
function selection(b: Board, upstream: Set<string>) {
  const enabled = new Set(b.nodes.filter((n) => n.included).map((n) => n.id));
  const references = new Map<string, string[]>();
  if (!b.focusId) return { ids: enabled, references };
  for (const e of b.edges) {
    if (
      e.kind !== "reference" ||
      !enabled.has(e.target) ||
      upstream.has(e.target)
    )
      continue;
    const targets = references.get(e.source) ?? [];
    targets.push(e.target);
    references.set(e.source, targets);
  }
  const ids = new Set<string>();
  for (const id of upstream) {
    if (!enabled.has(id)) continue;
    ids.add(id);
    for (const target of references.get(id) ?? []) ids.add(target);
  }
  return { ids, references };
}
export function selectedIds(b: Board, upstream = upstreamIds(b)) {
  return selection(b, upstream).ids;
}

type ContextEntry = {
  id: string;
  kind: GraphNode["kind"];
  title: string;
  summaryOnly?: boolean;
  summary: string;
  origin: GraphNode["origin"];
  url?: string;
  file?: string;
  attachment?: { tool: string; boardId: string; nodeId: string; mime: string };
  content?: string;
  turns: { id: string; prompt: string; answer: string; truncated: boolean }[];
  omittedTurns: number;
  truncatedFields: number;
};

// Avoid leaving one half of an emoji at an excerpt boundary.
function clip(value: string, count: number) {
  if (value.length <= count) return value;
  return value.slice(0, count).replace(/[\uD800-\uDBFF]$/, "");
}

function excerpt(value: string, count: number, start = 0) {
  // Offsets come from structured messages, never by parsing quoted user text.
  const recent = value.slice(start);
  if (recent.length <= count) return recent;
  const tail = Math.floor(count / 3);
  return (
    clip(recent, count - tail - 3) +
    "\n…\n" +
    recent.slice(-tail).replace(/^[\uDC00-\uDFFF]/, "")
  );
}

// A local reading aid, never a summary that can travel across a reference.
export function localExcerpt(node: GraphNode, turn?: Turn) {
  if (
    node.kind !== "conversation" ||
    node.origin !== "capture" ||
    node.locked ||
    node.turnIds.length !== 1 ||
    node.turnIds[0] !== turn?.id ||
    node.summary.trim() ||
    node.summaryOnly ||
    turn.status !== "complete" ||
    turn.latestAnswerStart === undefined
  )
    return "";
  const text = turn.answer
    .slice(turn.latestAnswerStart, turn.latestAnswerStart + 1000)
    .replace(/^\s{0,3}#{1,6}\s+/gm, "")
    .replace(/\*\*/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return text.length <= 160 ? text : clip(text, 159) + "…";
}

export function compileContext(b: Board, budget = LIMITS.context) {
  if (!Number.isSafeInteger(budget) || budget < 2048)
    throw Error("上下文预算至少 2048 字符");
  const upstream = upstreamIds(b),
    { ids, references } = selection(b, upstream),
    turnMap = new Map(b.turns.map((t) => [t.id, t]));
  const byId = new Map(b.nodes.map((n) => [n.id, n]));
  const selected = Array.from(ids, (id) => byId.get(id)!);
  const candidates = b.edges.filter(
    (e) => ids.has(e.source) && ids.has(e.target),
  );
  const entries: ContextEntry[] = [];
  const envelope = {
    schema: 1,
    boardId: b.id,
    revision: b.revision,
    focusId: b.focusId && ids.has(b.focusId) ? b.focusId : null,
    nodes: entries,
    relations: [] as { source: string; target: string; kind: string }[],
    omitted: 0,
    omittedRelations: 0,
    omittedTurns: 0,
    truncatedFields: 0,
  };
  // Count each serialized fragment once, including its comma. The margins below
  // reserve space for omission counters and the next stage of the handoff.
  let used = JSON.stringify(envelope).length;
  const cost = (list: unknown[], value: unknown) =>
    JSON.stringify(value).length + Number(list.length > 0);
  const ordered = b.focusId ? selected : selected.reverse();
  const included = new Set<string>();
  // Preserve topic/summary before allocating space to excerpts of potentially huge grouped turns.
  function place(n: GraphNode) {
    // A captured title can itself be the original prompt, including a superseded value.
    const summaryOnly = summaryOnlyFor(n, upstream);
    const item: ContextEntry = {
      id: n.id,
      kind: n.kind,
      title: summaryOnly ? "讨论结论" : n.title,
      summaryOnly: summaryOnly || undefined,
      summary: clip(n.summary, 1600),
      origin: n.origin,
      url: summaryOnly ? undefined : n.url || undefined,
      file: summaryOnly ? undefined : n.fileName || undefined,
      attachment:
        !summaryOnly && n.attachment
          ? {
              tool: "branchline_attachment",
              boardId: b.id,
              nodeId: n.id,
              mime: n.attachment.mime,
            }
          : undefined,
      content: summaryOnly ? undefined : clip(n.content, 1000) || undefined,
      turns: [],
      omittedTurns: summaryOnly ? 0 : n.turnIds.length,
      truncatedFields:
        Number(n.summary.length > 1600) +
        Number(!summaryOnly && n.content.length > 1000),
    };
    const focal = n.id === envelope.focusId;
    const room = budget - used - (focal ? 100 : 700);
    let length = cost(entries, item);
    if (length > room && focal) {
      // Even a small budget must describe the active topic. Never cut a URL.
      for (const field of [
        "content",
        "url",
        "file",
        "title",
        "summary",
      ] as const) {
        if (length <= room) break;
        const original = item[field];
        if (!original) continue;
        item.truncatedFields++;
        if (field === "url" || field === "file") delete item[field];
        else {
          let lo = 0,
            hi = original.length;
          while (lo < hi) {
            const middle = Math.ceil((lo + hi) / 2);
            item[field] = clip(original, middle);
            if (cost(entries, item) <= room) lo = middle;
            else hi = middle - 1;
          }
          item[field] = clip(original, lo);
        }
        length = cost(entries, item);
      }
    }
    if (length > room) return false;
    used += length;
    entries.push(item);
    included.add(n.id);
    return true;
  }
  // A skipped source must not reserve a reference shared with a later source.
  for (const n of ordered) {
    if (!upstream.has(n.id) || !place(n)) continue;
    for (const id of references.get(n.id) ?? []) {
      if (!included.has(id)) place(byId.get(id)!);
    }
  }
  envelope.omitted = selected.length - included.size;
  for (const e of candidates) {
    if (!included.has(e.source) || !included.has(e.target)) {
      envelope.omittedRelations++;
      continue;
    }
    const relation = { source: e.source, target: e.target, kind: e.kind };
    const extra = cost(envelope.relations, relation);
    if (used + extra > budget - 200) {
      envelope.omittedRelations++;
    } else {
      used += extra;
      envelope.relations.push(relation);
    }
  }
  for (const entry of entries) {
    envelope.truncatedFields += entry.truncatedFields;
    if (entry.summaryOnly) continue;
    const source = byId.get(entry.id)!;
    for (const id of [...source.turnIds].reverse()) {
      const t = turnMap.get(id);
      if (!t) continue;
      const part = {
        id,
        prompt: excerpt(t.prompt, LIMITS.promptExcerpt, t.promptStart),
        answer: excerpt(t.answer, LIMITS.answerExcerpt, t.answerStart),
        truncated:
          t.prompt.length > LIMITS.promptExcerpt ||
          t.answer.length > LIMITS.answerExcerpt,
      };
      const extra = cost(entry.turns, part);
      if (used + extra > budget - 100) continue;
      used += extra;
      entry.turns.unshift(part);
      if (
        entry.origin === "capture" &&
        source.turnIds.length === 1 &&
        entry.title === t.prompt.replace(/\s+/g, " ").slice(0, 52)
      ) {
        // Keep the fallback title when the excerpt does not fit, never echo both.
        used -= JSON.stringify(entry.title).length - 2;
        entry.title = "";
      }
      entry.omittedTurns--;
    }
    envelope.omittedTurns += entry.omittedTurns;
    envelope.truncatedFields += entry.turns.filter((t) => t.truncated).length;
  }
  return {
    text: JSON.stringify(envelope),
    entries,
    focusId: envelope.focusId,
    nodeIds: entries.map((entry): string => entry.id),
    summaryIds: entries
      .filter((entry) => entry.summaryOnly)
      .map((entry): string => entry.id),
    nodeCount: entries.length,
    omitted: envelope.omitted,
    omittedRelations: envelope.omittedRelations,
    omittedTurns: envelope.omittedTurns,
    truncatedFields: envelope.truncatedFields,
    selectedCount: selected.length,
  };
}

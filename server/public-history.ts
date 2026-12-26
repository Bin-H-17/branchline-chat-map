import { z } from "zod";
import { LIMITS } from "../shared/model";

export const PublicMessage = z.object({
  id: z.string().min(1).max(200),
  role: z.enum(["user", "assistant"]),
  text: z.string().max(LIMITS.message),
});
export const PublicHistory = z.object({
  threadId: z.string().min(1).max(200),
  turns: z
    .array(
      z.object({
        id: z.string().min(1).max(200),
        status: z.enum(["running", "complete", "interrupted"]),
        messages: z.array(PublicMessage).max(10000),
      }),
    )
    .max(LIMITS.turns),
});
export type PublicHistoryInput = z.infer<typeof PublicHistory>;
export type StoredMessage = z.infer<typeof PublicMessage> & {
  source: "history" | "hook" | "legacy";
};

// The allowlist is intentionally narrower than all text-bearing host items.
// Never persist reasoning, commentary, tools, system/developer messages or images.
export function extractPublicHistory(
  thread: any,
  expectedThreadId: string,
  paginationManaged = false,
): PublicHistoryInput {
  if (thread?.id !== expectedThreadId || !Array.isArray(thread.turns))
    throw Error("宿主返回了不同聊天或不完整的历史，未同步");
  for (const part of [thread, ...thread.turns]) {
    if (
      (part.historyMode &&
        part.historyMode !== "legacy" &&
        !(paginationManaged && part.historyMode === "paginated")) ||
      (part.itemsView && part.itemsView !== "full") ||
      part.hasMore === true ||
      part.nextCursor ||
      part.next_cursor
    )
      throw Error("宿主只返回部分历史，未同步；请请求完整聊天");
  }
  if (thread.turns.some((turn: any) => !Array.isArray(turn.items)))
    throw Error("宿主未返回完整的轮次内容，未同步");
  return PublicHistory.parse({
    threadId: expectedThreadId,
    turns: thread.turns.map((turn: any) => ({
      id: turn.id,
      status:
        turn.status === "completed"
          ? "complete"
          : ["interrupted", "failed"].includes(turn.status)
            ? "interrupted"
            : "running",
      messages: (turn.items || []).flatMap((item: any) => {
        if (item.type === "userMessage") {
          const text = (item.content || [])
            .filter((c: any) => c.type === "text")
            .map((c: any) => c.text)
            .join("\n");
          return [{ id: item.id, role: "user", text }];
        }
        if (item.type === "agentMessage" && item.phase === "final_answer")
          return [{ id: item.id, role: "assistant", text: item.text }];
        return [];
      }),
    })),
  });
}

export function mergePublicMessages(
  previous: StoredMessage[],
  incoming: z.infer<typeof PublicMessage>[],
) {
  const confirmed = previous.filter((m) => m.source === "history");
  const confirmedIds = new Set(confirmed.map((m) => m.id));
  const shared = incoming.filter((m) => confirmedIds.has(m.id));
  // Full reads may be an older prefix, but never a suffix, page or permutation.
  if (
    confirmed.length &&
    incoming.length &&
    (!shared.length || shared.some((m, i) => m.id !== confirmed[i].id))
  )
    throw Error("历史不完整或消息顺序冲突，未改动已保存内容");
  const remaining = [...previous];
  const merged: StoredMessage[] = [];
  const seen = new Set<string>();
  for (const item of incoming) {
    if (seen.has(item.id)) throw Error("历史包含重复消息标识，未同步");
    seen.add(item.id);
    let at = remaining.findIndex(
      (m) => m.source === "history" && m.id === item.id,
    );
    if (
      at >= 0 &&
      (remaining[at].role !== item.role || remaining[at].text !== item.text)
    )
      throw Error("已保存的公开消息发生变化，未覆盖原文");
    if (at < 0)
      at = remaining.findIndex(
        (m) =>
          m.source !== "history" &&
          m.role === item.role &&
          m.text === item.text,
      );
    if (at >= 0) remaining.splice(at, 1);
    merged.push({ ...item, source: "history" });
  }
  // A stale host snapshot may be a prefix. It must never erase later hook events.
  return [...merged, ...remaining];
}

export function projectMessages(messages: StoredMessage[]) {
  const numbered =
    messages.length > 2 ||
    (messages.length === 2 &&
      (messages[0].role !== "user" || messages[1].role !== "assistant"));
  const project = (role: StoredMessage["role"], limit: number) => {
    const parts = messages
      .map((m, i) => ({ ...m, ordinal: i + 1 }))
      .filter((m) => m.role === role);
    const items =
      !numbered && parts.length <= 1
        ? [parts[0]?.text || ""]
        : parts.map((m) => `[消息 ${m.ordinal}]\n${m.text}`);
    const value = items.join("\n\n");
    if (value.length > LIMITS.message)
      throw Error("本轮公开内容超出存储上限，未截断或覆盖原文");
    // Keep the most recent complete messages that fit. If the latest alone
    // exceeds the excerpt size, the compiler will shorten that message.
    let start = 0;
    for (let i = 0; i < items.length - 1 && value.length - start > limit; i++)
      start += items[i].length + 2;
    return { value, start: start || undefined };
  };
  const q = project("user", LIMITS.promptExcerpt);
  const a = project("assistant", LIMITS.answerExcerpt);
  // Preserve every reply for the inspector. Only the last message can be a
  // current answer. An end offset means the latest question is unanswered.
  const last = messages.at(-1);
  const answered = last?.role === "assistant" && last.text.trim();
  const latestAnswerStart = a.value.length - (answered ? last.text.length : 0);
  return {
    prompt: q.value,
    answer: a.value,
    promptStart: q.start,
    answerStart: answered ? a.start : a.value.length,
    latestAnswerStart,
  };
}

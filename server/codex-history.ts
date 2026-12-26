import pkg from "../package.json" with { type: "json" };
import { spawn } from "node:child_process";
import { resolveCodexExecutable } from "../plugin/codex-runtime.mjs";
import { extractPublicHistory } from "./public-history";
import { LIMITS } from "../shared/model";

export async function fetchPublicHistory(
  call: (method: string, params: unknown) => Promise<any>,
  threadId: string,
) {
  const metadata = await call("thread/read", { threadId, includeTurns: false });
  if (metadata.thread?.id !== threadId)
    throw Error("宿主返回了不同聊天，未同步");
  if (metadata.thread.historyMode !== "paginated") {
    const result = await call("thread/read", { threadId, includeTurns: true });
    return extractPublicHistory(result.thread, threadId);
  }
  // historyMode names the persisted contract, not whether a response is full.
  // Request complete items for each turn and exhaust the official turn cursor.
  const turns = [],
    seen = new Set<string>(),
    turnIds = new Set<string>();
  let cursor: string | undefined;
  for (let pageNumber = 0; pageNumber <= LIMITS.turns; pageNumber++) {
    const page = await call("thread/turns/list", {
      threadId,
      itemsView: "full",
      sortDirection: "asc",
      limit: 100,
      ...(cursor !== undefined ? { cursor } : {}),
    });
    if (
      !Array.isArray(page.data) ||
      (page.hasMore === true && page.nextCursor == null)
    )
      throw Error("宿主历史分页不完整，未同步");
    const publicPage = extractPublicHistory(
      { id: threadId, historyMode: "paginated", turns: page.data },
      threadId,
      true,
    );
    for (const turn of publicPage.turns) {
      if (turnIds.has(turn.id)) throw Error("宿主历史分页包含重复轮次，未同步");
      turnIds.add(turn.id);
      turns.push(turn);
    }
    if (turns.length > LIMITS.turns)
      throw Error("历史轮次数量超过图谱容量，未同步");
    if (page.nextCursor == null) return { threadId, turns };
    if (typeof page.nextCursor !== "string" || seen.has(page.nextCursor))
      throw Error("宿主历史游标无效或重复，未同步");
    cursor = page.nextCursor;
    seen.add(cursor!);
  }
  throw Error("宿主历史分页过多，未同步");
}

// Explicit single-chat read. No list/read-all, resume, trust, turn/start or model call.
export async function readCodexPublicHistory(
  threadId: string,
  executable?: string,
) {
  const codex = await resolveCodexExecutable(
    executable ?? process.env.BRANCHLINE_CODEX_PATH,
    executable !== undefined ||
      process.env.BRANCHLINE_CODEX_PATH_MODE === "explicit",
  );
  const child = spawn(codex, ["app-server"], {
    stdio: ["pipe", "pipe", "pipe"],
    windowsHide: true,
  });
  let sequence = 0,
    buffer = "",
    received = 0;
  const pending = new Map<
    number,
    { resolve: (v: any) => void; reject: (e: Error) => void }
  >();
  const fail = (error: Error) => {
    for (const p of pending.values()) p.reject(error);
    pending.clear();
  };
  const timer = setTimeout(() => {
    fail(Error("读取当前聊天超时；原有图谱未改变"));
    child.kill();
  }, 25000);
  child.on("error", () =>
    fail(Error("无法启动 Codex 历史读取器，请重新安装插件或指定 Codex 程序")),
  );
  // close follows stdio drainage (and also fires for a failed spawn).
  const closed = new Promise<void>((resolve) =>
    child.once("close", () => {
      fail(Error("Codex 历史读取器已退出；原有图谱未改变"));
      resolve();
    }),
  );
  child.stderr.on("data", () => {});
  child.stdin.on("error", () => fail(Error("无法连接 Codex 历史读取器")));
  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (chunk: string) => {
    received += Buffer.byteLength(chunk);
    if (received > 64_000_000) {
      fail(Error("聊天历史过大，未导入；请开启新图谱"));
      child.kill();
      return;
    }
    buffer += chunk;
    let end;
    while ((end = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, end);
      buffer = buffer.slice(end + 1);
      try {
        const message = JSON.parse(line),
          waiter = pending.get(message.id);
        if (!waiter) continue;
        pending.delete(message.id);
        // Do not leak host errors containing raw transcript/config paths into the model.
        if (message.error)
          waiter.reject(
            Error("宿主无法读取这次聊天，请确认聊天 ID 与当前登录账号"),
          );
        else waiter.resolve(message.result);
      } catch {
        fail(Error("宿主历史响应格式无效，未同步"));
      }
    }
  });
  const call = (method: string, params: unknown) =>
    new Promise<any>((resolve, reject) => {
      const id = ++sequence;
      pending.set(id, { resolve, reject });
      child.stdin.write(
        JSON.stringify({ id, method, params }) + "\n",
        (error) => {
          if (error) fail(Error("无法连接 Codex 历史读取器"));
        },
      );
    });
  try {
    await call("initialize", {
      clientInfo: { name: "branchline_public_history", version: pkg.version },
      capabilities: { experimentalApi: true },
    });
    child.stdin.write(
      JSON.stringify({ method: "initialized", params: {} }) + "\n",
    );
    return await fetchPublicHistory(call, threadId);
  } finally {
    clearTimeout(timer);
    child.stdin.end();
    child.kill();
    child.stdout.destroy();
    child.stderr.destroy();
    const forceExit = setTimeout(() => child.kill("SIGKILL"), 1000);
    try {
      await closed;
    } finally {
      clearTimeout(forceExit);
    }
  }
}

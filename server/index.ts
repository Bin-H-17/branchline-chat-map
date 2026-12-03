import { dirname, join } from "node:path";
import { Store, dataDirectory, stableId } from "./store";
import { readCodexPublicHistory } from "./codex-history";
import { hookMain } from "./hooks";
import { mcpMain } from "./mcp";
import { previewMain } from "./preview";
import { seedDemo } from "./demo";

async function main() {
  if (process.argv.includes("--hook")) return hookMain();
  const store = new Store(dataDirectory());
  if (process.argv.includes("--sync-chat")) {
    try {
      const index = process.argv.indexOf("--thread");
      const threadId = index >= 0 ? process.argv[index + 1] : undefined;
      if (!threadId || !/^[\w.-]{1,200}$/.test(threadId))
        throw Error("必须明确指定 --thread 聊天 ID");
      const id = stableId("b", threadId);
      const revision = store.has(id) ? store.revision(id) : null;
      const history = await readCodexPublicHistory(threadId);
      const result = store.syncPublicHistory(history, revision);
      process.stdout.write(
        JSON.stringify({
          boardId: id,
          nodes: result.board.nodes.length,
          publicMessages: result.publicMessageCount,
        }) + "\n",
      );
      return;
    } finally {
      store.close();
    }
  }
  const html = join(dirname(process.argv[1]), "ui.html");
  if (process.argv.includes("--preview")) {
    if (process.argv.includes("--demo")) seedDemo(store);
    const port = Number(process.env.BRANCHLINE_PORT || 4318);
    if (!Number.isInteger(port) || port < 1024 || port > 65535)
      throw Error("无效端口");
    const http = previewMain(store, html, port);
    const close = () =>
      http.close(() => {
        store.close();
        process.exit(0);
      });
    process.on("SIGINT", close);
    process.on("SIGTERM", close);
  } else {
    await mcpMain(store, html);
    process.stdin.on("end", () => {
      store.close();
    });
  }
}
main().catch(() => {
  process.stderr.write(
    "Branchline 启动失败，请检查 Node 版本、数据目录权限和构建文件。\n",
  );
  process.exitCode = 1;
});

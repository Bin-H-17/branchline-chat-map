// Read-only Codex host capability probe. Never starts a chat or runs a model turn.
import pkg from "../package.json" with { type: "json" };
import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
const codex = process.argv[2];
if (!codex) throw Error("Pass the Codex executable path.");
const child = spawn(codex, ["app-server"], {
  stdio: ["pipe", "pipe", "pipe"],
  windowsHide: true,
});
let seq = 0,
  buffer = "";
const waiting = new Map();
function failPending(error) {
  for (const request of waiting.values()) {
    clearTimeout(request.timer);
    request.reject(error);
  }
  waiting.clear();
}
child.on("error", () => failPending(Error("Could not start Codex.")));
child.on("close", () =>
  failPending(Error("Codex closed the probe connection.")),
);
child.stdin.on("error", () =>
  failPending(Error("Codex closed the probe input.")),
);
child.stdout.setEncoding("utf8");
child.stdout.on("data", (chunk) => {
  buffer += chunk;
  let end;
  while ((end = buffer.indexOf("\n")) >= 0) {
    const line = buffer.slice(0, end);
    buffer = buffer.slice(end + 1);
    try {
      const m = JSON.parse(line),
        pending = waiting.get(m.id);
      if (pending) {
        clearTimeout(pending.timer);
        waiting.delete(m.id);
        m.error
          ? pending.reject(Error(m.error.message))
          : pending.resolve(m.result);
      }
    } catch {}
  }
});
child.stderr.on("data", () => {});
function call(method, params) {
  return new Promise((res, rej) => {
    const id = ++seq;
    const timer = setTimeout(() => {
      waiting.delete(id);
      rej(Error(`${method} timed out`));
    }, 20000);
    waiting.set(id, { resolve: res, reject: rej, timer });
    child.stdin.write(JSON.stringify({ id, method, params }) + "\n");
  });
}
const report = { checkedAt: new Date().toISOString(), noModelTurn: true };
try {
  const init = await call("initialize", {
    clientInfo: { name: "branchline_native_probe", version: pkg.version },
    capabilities: { experimentalApi: true },
  });
  child.stdin.write(
    JSON.stringify({ method: "initialized", params: {} }) + "\n",
  );
  report.host = init.userAgent;
  const plugin = await call("plugin/read", {
    pluginName: "branchline",
    marketplacePath: resolve(
      `release/branchline-${pkg.version}/.agents/plugins/marketplace.json`,
    ),
  });
  report.plugin = plugin.plugin?.summary?.name;
  report.installed = plugin.plugin?.summary?.installed;
  report.enabled = plugin.plugin?.summary?.enabled;
  const hooks = await call("hooks/list", { cwds: [process.cwd()] });
  report.hooks = hooks.data.flatMap((entry) =>
    entry.hooks
      .filter((h) => h.pluginId === "branchline@branchline-local")
      .map(({ eventName, trustStatus, enabled }) => ({
        eventName,
        trustStatus,
        enabled,
      })),
  );
  report.hookErrors = hooks.data
    .flatMap((entry) => entry.errors)
    .filter((e) => e.path?.includes("branchline")).length;
  const status = await call("mcpServerStatus/list", {
    serverName: "branchline",
    detail: "full",
  });
  const server = status.data.find((s) => s.name === "branchline");
  report.tools = Object.keys(server?.tools || {}).sort();
  report.toolsLoaded = Boolean(server && !server.toolsError);
} catch (e) {
  report.error = e.message;
} finally {
  child.stdin.end();
  child.kill();
}
mkdirSync("artifacts/private", { recursive: true });
writeFileSync(
  "artifacts/private/native-probe.json",
  JSON.stringify(report, null, 2),
);
console.log(JSON.stringify(report, null, 2));
if (
  report.error ||
  !report.installed ||
  !report.enabled ||
  report.hookErrors ||
  !report.toolsLoaded ||
  !["userPromptSubmit", "stop", "interrupt"].every((event) =>
    report.hooks?.some(
      (hook) =>
        hook.eventName === event &&
        hook.enabled &&
        ["trusted", "managed"].includes(hook.trustStatus),
    ),
  ) ||
  ![
    "branchline_open",
    "branchline_sync_chat",
    "branchline_context",
    "branchline_attachment",
    "branchline_reflect",
    "branchline_ui",
  ].every((name) => report.tools?.includes(name))
)
  process.exitCode = 1;

import { existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import {
  resolve,
  dirname,
  join,
  relative,
  isAbsolute,
  sep,
  basename,
} from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { execFileSync } from "node:child_process";

const arg = (name) => {
  const index = process.argv.indexOf(name);
  if (index < 0) return undefined;
  const value = process.argv[index + 1];
  if (!value || value.startsWith("--"))
    throw Error(`Missing value for ${name}`);
  return value;
};
const here = dirname(fileURLToPath(import.meta.url));
const packaged = existsSync(join(here, "plugins"));
const market = resolve(
  arg("--market") ||
    (packaged
      ? here
      : join(
          here,
          "../release/branchline-" +
            JSON.parse(readFileSync(join(here, "../package.json"), "utf8"))
              .version,
        )),
);
const plugin = join(market, "plugins/branchline");
const { legacyStorePath, resolveCodexExecutable } = await import(
  pathToFileURL(
    resolve(
      here,
      packaged ? "plugins/branchline" : "../plugin",
      "codex-runtime.mjs",
    ),
  ).href
);
const runtimePath = join(plugin, "runtime.local.json");
let runtime = {};
if (existsSync(runtimePath)) {
  try {
    runtime = JSON.parse(readFileSync(runtimePath, "utf8"));
    if (
      typeof runtime?.dataDirectory !== "string" ||
      !isAbsolute(runtime.dataDirectory)
    )
      throw Error();
  } catch {
    throw Error(
      "runtime.local.json 必须包含有效的绝对数据目录，请修复原配置后重试。",
    );
  }
}
const data = resolve(
  arg("--data") ||
    runtime.dataDirectory ||
    join(dirname(market), "branchline-data"),
);
const dataRelative = relative(plugin, data);
if (
  !dataRelative ||
  (!(dataRelative === ".." || dataRelative.startsWith(".." + sep)) &&
    !isAbsolute(dataRelative))
)
  throw Error("Data must be stored outside the plugin installation folder.");
if (!existsSync(join(market, ".agents/plugins/marketplace.json")))
  throw Error("Build the package first: npm run package");
const [major, minor] = process.versions.node.split(".").map(Number);
if (major < 22 || (major === 22 && minor < 13))
  throw Error("Node.js 22.13+ required; 24 LTS recommended.");
const mcpPath = join(plugin, ".mcp.json"),
  mcp = JSON.parse(readFileSync(mcpPath, "utf8"));
mcp.mcpServers.branchline.command = process.execPath;
mcp.mcpServers.branchline.args = [join(plugin, "dist/server.cjs")];
mcp.mcpServers.branchline.cwd = plugin;
const hooksPath = join(plugin, "hooks/hooks.json"),
  hooks = JSON.parse(readFileSync(hooksPath, "utf8"));
if (process.platform === "win32") {
  for (const groups of Object.values(hooks.hooks))
    for (const group of groups)
      for (const handler of group.hooks)
        handler.commandWindows = `& '${process.execPath.replaceAll("'", "''")}' (Join-Path $env:PLUGIN_ROOT 'dist/server.cjs') --hook`;
}
const env = mcp.mcpServers.branchline.env ?? {};
const oldPath = env.BRANCHLINE_CODEX_PATH;
let selected = arg("--codex");
if (
  !selected &&
  oldPath &&
  (env.BRANCHLINE_CODEX_PATH_MODE === "explicit" ||
    (oldPath !== "codex" && !legacyStorePath(oldPath)))
)
  selected = oldPath;
const prepareOnly = process.argv.includes("--prepare-only");
let codex;
if (selected) {
  codex = await resolveCodexExecutable(selected, true);
  env.BRANCHLINE_CODEX_PATH =
    selected === basename(selected) ? selected : codex;
  env.BRANCHLINE_CODEX_PATH_MODE = "explicit";
} else {
  delete env.BRANCHLINE_CODEX_PATH;
  delete env.BRANCHLINE_CODEX_PATH_MODE;
  if (!prepareOnly)
    codex = await resolveCodexExecutable(
      process.env.BRANCHLINE_CODEX_PATH,
      process.env.BRANCHLINE_CODEX_PATH_MODE === "explicit",
    );
}
if (Object.keys(env).length) mcp.mcpServers.branchline.env = env;
else delete mcp.mcpServers.branchline.env;
mkdirSync(data, { recursive: true });
if (runtime.dataDirectory !== data)
  writeFileSync(
    runtimePath,
    JSON.stringify({ ...runtime, dataDirectory: data }, null, 2),
  );
writeFileSync(mcpPath, JSON.stringify(mcp, null, 2));
writeFileSync(hooksPath, JSON.stringify(hooks, null, 2));
if (prepareOnly) {
  console.log(
    "Prepared local runtime configuration. No Codex settings changed.",
  );
  process.exit(0);
}
const run = (args) =>
  execFileSync(codex, args, { stdio: "inherit", windowsHide: true });
run(["plugin", "marketplace", "add", market]);
run(["plugin", "add", "branchline@branchline-local", "--json"]);
console.log(`Branchline installed. Persistent data: ${data}`);
console.log(
  "Review and trust Branchline hooks in Codex, then reopen the app and choose Branchline in the conversation panel.",
);
console.log("This installer does not trust hooks or restart the app.");

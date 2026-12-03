import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { delimiter, dirname, join, resolve } from "node:path";
import { readCodexPublicHistory } from "../server/codex-history";
import { resolveCodexExecutable } from "../plugin/codex-runtime.mjs";

const project = resolve(".");
const windows = process.platform === "win32";
const filename = windows ? "codex.exe" : "codex";
const stale =
  "Z:\\Program Files\\WindowsApps\\OpenAI.Codex_0.0.0.0_x64__2p2nqsd0c76g0\\app\\resources\\codex.exe";
function temp(t: TestContext) {
  const root = join(project, ".tmp/tests");
  mkdirSync(root, { recursive: true });
  const dir = mkdtempSync(join(root, "runtime-"));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
  return dir;
}
async function withPath<T>(path: string, cwd: string, task: () => Promise<T>) {
  const previousPath = process.env.PATH;
  const previousCwd = process.cwd();
  try {
    process.chdir(cwd);
    process.env.PATH = path;
    return await task();
  } finally {
    process.chdir(previousCwd);
    if (previousPath === undefined) delete process.env.PATH;
    else process.env.PATH = previousPath;
  }
}
test("runtime skips relative PATH entries and the working directory, and honors explicit selection", async (t) => {
  const dir = temp(t);
  const bin = join(dir, "trusted bin");
  mkdirSync(bin);
  for (const file of [join(bin, filename), join(dir, filename)]) {
    writeFileSync(file, "");
    chmodSync(file, 0o755);
  }
  await withPath(["", ".", dir, bin].join(delimiter), dir, async () => {
    assert.equal(await resolveCodexExecutable(undefined), join(bin, filename));
    assert.equal(
      await resolveCodexExecutable(join(dir, filename), true),
      join(dir, filename),
    );
    await assert.rejects(
      resolveCodexExecutable(join(dir, "missing.exe")),
      /指定/,
    );
    if (windows) {
      assert.equal(await resolveCodexExecutable(stale), join(bin, filename));
      await assert.rejects(resolveCodexExecutable(stale, true), /指定/);
    }
  });
});

test("the history reader runs one stdio server per read including host failures", async (t) => {
  const dir = temp(t);
  writeFileSync(join(dir, "package.json"), '{"type":"commonjs"}');
  // Use Node as the selected CLI, with its app-server argument as a
  // fixture script. This reaches the production spawn and JSON-RPC code on Windows too.
  writeFileSync(
    join(dir, "app-server"),
    `
    const fs = require("node:fs");
    fs.appendFileSync("starts", "s");
    require("node:readline").createInterface({ input: process.stdin }).on("line", line => {
      const {id, method, params} = JSON.parse(line);
      if (!id) return;
      const response = method === "initialize" ? {id, result: {}} :
        params.threadId === "rejected" ? {id, error: {message: "host denied"}} :
        {id, result: { thread: {id: params.threadId, historyMode: "legacy", turns: []} }};
      console.log(JSON.stringify(response));
    });`,
  );
  await withPath("", dir, async () => {
    const key = "BRANCHLINE_CODEX_PATH",
      mode = "BRANCHLINE_CODEX_PATH_MODE";
    const oldPath = process.env[key],
      oldMode = process.env[mode];
    try {
      process.env[key] = process.execPath;
      delete process.env[mode];
      assert.deepEqual(await readCodexPublicHistory("t"), {
        threadId: "t",
        turns: [],
      });
      await assert.rejects(readCodexPublicHistory("rejected"), /宿主无法读取/);
      await assert.rejects(
        readCodexPublicHistory("t", join(dir, "missing.exe")),
        /指定/,
      );
      assert.equal(readFileSync(join(dir, "starts"), "utf8"), "ss");
    } finally {
      if (oldPath === undefined) delete process.env[key];
      else process.env[key] = oldPath;
      if (oldMode === undefined) delete process.env[mode];
      else process.env[mode] = oldMode;
    }
  });
});

test("source and extracted installers keep data and explicit CLI choices across preparation", (t) => {
  const market = temp(t),
    plugin = join(market, "plugins/branchline");
  const data = join(market, "custom data");
  const config = join(plugin, "runtime.local.json"),
    mcp = join(plugin, ".mcp.json");
  mkdirSync(join(plugin, "hooks"), { recursive: true });
  mkdirSync(join(market, ".agents/plugins"), { recursive: true });
  writeFileSync(join(market, ".agents/plugins/marketplace.json"), "{}");
  copyFileSync(
    join(project, "plugin/hooks/hooks.json"),
    join(plugin, "hooks/hooks.json"),
  );
  copyFileSync(
    join(project, "scripts/install.mjs"),
    join(market, "Install.mjs"),
  );
  copyFileSync(
    join(project, "plugin/codex-runtime.mjs"),
    join(plugin, "codex-runtime.mjs"),
  );
  writeFileSync(config, JSON.stringify({ dataDirectory: data, keep: "yes" }));
  const originalConfig = readFileSync(config, "utf8");
  writeFileSync(
    mcp,
    JSON.stringify({
      mcpServers: {
        branchline: {
          env: {
            BRANCHLINE_CODEX_PATH: windows ? stale : "codex",
            KEEP: "yes",
          },
        },
      },
    }),
  );
  function prepare(installer: string, ...extra: string[]) {
    return spawnSync(
      process.execPath,
      [installer, "--market", market, "--prepare-only", ...extra],
      { encoding: "utf8" },
    );
  }
  const source = join(project, "scripts/install.mjs"),
    extracted = join(market, "Install.mjs");
  let r = prepare(source);
  assert.equal(r.status, 0, r.stderr);
  const env = () =>
    JSON.parse(readFileSync(mcp, "utf8")).mcpServers.branchline.env;
  assert.deepEqual(env(), { KEEP: "yes" });
  r = prepare(extracted, "--codex", process.execPath);
  assert.equal(r.status, 0, r.stderr);
  r = prepare(source);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(env().BRANCHLINE_CODEX_PATH, process.execPath);
  assert.equal(env().BRANCHLINE_CODEX_PATH_MODE, "explicit");
  assert.equal(readFileSync(config, "utf8"), originalConfig);
  if (windows) {
    const wrapper = join(market, "Install.ps1");
    copyFileSync(join(project, "scripts/install.ps1"), wrapper);
    const powershell = join(
      process.env.SystemRoot!,
      "System32/WindowsPowerShell/v1.0/powershell.exe",
    );
    r = spawnSync(
      powershell,
      [
        "-NoProfile",
        "-NonInteractive",
        "-ExecutionPolicy",
        "RemoteSigned",
        "-File",
        wrapper,
        "-CodexPath",
        process.execPath,
        "-PrepareOnly",
      ],
      { encoding: "utf8" },
    );
    assert.equal(r.status, 0, r.stderr);
    assert.equal(readFileSync(config, "utf8"), originalConfig);
    assert.equal(env().BRANCHLINE_CODEX_PATH, process.execPath);
  }
  const capturedMcp = readFileSync(mcp, "utf8");
  assert.notEqual(
    prepare(
      extracted,
      "--codex",
      join(dirname(process.execPath), "missing-branchline-test.exe"),
    ).status,
    0,
  );
  for (const invalid of ["{broken", '{"dataDirectory":"relative"}']) {
    writeFileSync(config, invalid);
    r = prepare(extracted);
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /runtime\.local\.json/);
    assert.equal(readFileSync(config, "utf8"), invalid);
    assert.equal(readFileSync(mcp, "utf8"), capturedMcp);
  }
});

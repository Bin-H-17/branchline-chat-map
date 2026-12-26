import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { resolve, join } from "node:path";
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import { sourcePaths, validateReleaseEntries } from "./release-policy.mjs";

mkdirSync(".tmp/tests", { recursive: true });
const directory = mkdtempSync(resolve(".tmp/tests/ignore-"));
try {
  const git = process.env.BRANCHLINE_GIT || "git";
  writeFileSync(join(directory, ".gitignore"), readFileSync(".gitignore"));
  execFileSync(git, ["init", "--quiet", directory], { windowsHide: true });
  const ignored = [
    ".env",
    ".env.local",
    "src/.env",
    ".npmrc",
    "nested/.netrc",
    "branchline-b_0123456789abcdef.json",
    "nested/branchline-export.json",
    "downloads/branchline-b_98765 (1).json",
    "auth.json",
    "nested/auth.json",
    "credentials.json",
    "runtime.local.json",
    ".branchline/data/branchline.sqlite",
    ".branchline-preview/session.json",
    "tests/.branchline-preview/session.json",
    "tests/.codex/config.json",
    "src/.aws/credentials",
    "tests/artifacts/private/review.json",
    "src/artifacts/qa/results.json",
    "src/docs/research/README.md",
    "tests/artifacts/screenshots/solarized-light.png",
    "PROJECT_LOG.md",
    "docs/IMPLEMENTATION.md",
    "artifacts/screenshots/local-capture.png",
    ".tmp/private.json",
    ".cache/npm/file",
    "release/plugin.zip",
    "private.pem",
    "private.key",
    "trace.log",
    "store.sqlite",
    "store.sqlite-journal",
    "store.sqlite3",
    "store.sqlite3-wal",
    "local.db",
    "local.db-shm",
    "store.sqlite-wal",
    "store.sqlite-shm",
    "artifacts/private/review.json",
    "artifacts/qa/results.json",
    "test-results/trace.zip",
    "docs/research/snapshot.md",
    "tests/__pycache__/comparison.pyc",
    "tests/standalone.pyc",
    "node_modules/module/index.js",
  ];
  const output = execFileSync(
    git,
    ["-C", directory, "check-ignore", "--no-index", "--stdin"],
    { input: ignored.join("\n") + "\n", encoding: "utf8", windowsHide: true },
  );
  const actual = new Set(output.trim().split(/\r?\n/));
  for (const path of ignored) {
    assert(actual.has(path), `Sensitive path is not ignored: ${path}`);
    assert.throws(() => validateReleaseEntries({ [path]: new Uint8Array() }));
  }
  for (const path of [
    "src/notes.ts",
    "plugin/a.png",
    "src/../README.md",
    "tests/context_selector.py",
  ])
    assert.throws(() => validateReleaseEntries({ [path]: new Uint8Array() }));
  assert.throws(() =>
    validateReleaseEntries({
      "artifacts/screenshots/solarized-light.png": new Uint8Array(),
    }),
  );
  let sourceIgnored = false;
  try {
    execFileSync(
      git,
      ["-C", directory, "check-ignore", "--no-index", ...sourcePaths],
      { stdio: "pipe", windowsHide: true },
    );
    sourceIgnored = true;
  } catch (e) {
    if (e.status !== 1) throw e;
  }
  assert(!sourceIgnored, "Product source must remain trackable");
  const report = {
    checkedAt: new Date().toISOString(),
    sensitivePathsChecked: ignored.length,
    publicPathsChecked: sourcePaths.length,
    sourceTrackable: true,
    passed: true,
  };
  mkdirSync("artifacts/qa", { recursive: true });
  writeFileSync(
    "artifacts/qa/ignore-audit.json",
    JSON.stringify(report, null, 2),
  );
  console.log(JSON.stringify(report));
} finally {
  rmSync(directory, { recursive: true, force: true, maxRetries: 5 });
}

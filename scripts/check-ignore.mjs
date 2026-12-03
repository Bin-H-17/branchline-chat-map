import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve, join } from "node:path";
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";

mkdirSync(".tmp/tests", { recursive: true });
const directory = mkdtempSync(resolve(".tmp/tests/ignore-"));
const git = process.env.BRANCHLINE_GIT || "git";
writeFileSync(join(directory, ".gitignore"), readFileSync(".gitignore"));
execFileSync(git, ["init", "--quiet", directory], { windowsHide: true });
const ignored = [
  ".env",
  ".env.local",
  "src/.env",
  "auth.json",
  "nested/auth.json",
  "credentials.json",
  "runtime.local.json",
  ".branchline/data/branchline.sqlite",
  ".branchline-preview/session.json",
  "docs/IMPLEMENTATION.md",
  "artifacts/screenshots/local-capture.png",
  ".tmp/private.json",
  ".cache/npm/file",
  "release/plugin.zip",
  "private.pem",
  "private.key",
  "trace.log",
  "store.sqlite",
  "store.sqlite-wal",
  "store.sqlite-shm",
  "artifacts/private/review.json",
  "artifacts/qa/results.json",
  "test-results/trace.zip",
  "docs/research/snapshot.md",
  "node_modules/module/index.js",
];
const output = execFileSync(
  git,
  ["-C", directory, "check-ignore", "--no-index", "--stdin"],
  { input: ignored.join("\n") + "\n", encoding: "utf8", windowsHide: true },
);
const actual = new Set(output.trim().split(/\r?\n/));
for (const path of ignored)
  assert(actual.has(path), `Sensitive path is not ignored: ${path}`);
let sourceIgnored = false;
try {
  execFileSync(
    git,
    ["-C", directory, "check-ignore", "--no-index", "src/App.tsx"],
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
  sourceTrackable: true,
  passed: true,
};
mkdirSync("artifacts/qa", { recursive: true });
writeFileSync(
  "artifacts/qa/ignore-audit.json",
  JSON.stringify(report, null, 2),
);
console.log(JSON.stringify(report));

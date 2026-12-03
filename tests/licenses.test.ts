import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { collectPackageNotice } from "../scripts/third-party-notices.mjs";

test("packaging requires license text for the installed, locked version", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "branchline-license-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const meta = { name: "example", version: "1.0.0" };
  await writeFile(join(dir, "package.json"), JSON.stringify(meta));
  await writeFile(join(dir, "NOTICE.txt"), "upstream attribution");
  await assert.rejects(collectPackageNotice(dir, meta), /Missing license text/);
  await writeFile(join(dir, "LICENSE-MIT"), "\n");
  await assert.rejects(collectPackageNotice(dir, meta), /Empty license/);
  await writeFile(join(dir, "LICENSE-MIT"), "original license");
  await assert.rejects(collectPackageNotice(dir, { version: "2.0.0" }), /differs from lockfile/);
  const notice = await collectPackageNotice(dir, meta);
  assert.match(notice, /original license/);
  assert.match(notice, /upstream attribution/);
});

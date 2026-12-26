import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import {
  catalogPath,
  catalog,
  pluginInputs,
  sourcePaths,
  validateReleaseEntries,
  validateReleasePair,
} from "../scripts/release-policy.mjs";

test("release checks match both archives to one version and one build", () => {
  const version = "1.2.3";
  const json = (data: unknown) => Buffer.from(JSON.stringify(data));
  const source: Record<string, Buffer> = Object.fromEntries(
    sourcePaths.map((p) => [
      p,
      p.endsWith(".png") ? readFileSync(p) : Buffer.from(p),
    ]),
  );
  source["package.json"] = source["plugin/.codex-plugin/plugin.json"] = json({
    version,
  });
  source["package-lock.json"] = json({
    version,
    packages: { "": { version } },
  });
  const plugin: Record<string, Buffer> = Object.fromEntries(
    pluginInputs.map(([name, path]) => [
      name,
      source[path] ?? Buffer.from(path),
    ]),
  );
  plugin[catalogPath] = Buffer.from(JSON.stringify(catalog, null, 2));
  const digest = (path: string) =>
    createHash("sha256").update(plugin[path]).digest("hex");
  const dist = "plugins/branchline/dist/";
  plugin[dist + "build.json"] = json({
    version,
    uiSha256: digest(dist + "ui.html"),
    serverSha256: digest(dist + "server.cjs"),
    demoSha256: digest("Demo.html"),
  });
  validateReleasePair(source, plugin, version);
  for (const wrong of [
    json({}),
    Buffer.from(
      JSON.stringify(catalog, null, 2).replace(
        "./plugins/branchline",
        "./other",
      ),
    ),
  ]) {
    assert.throws(
      () =>
        validateReleasePair(
          source,
          { ...plugin, [catalogPath]: wrong },
          version,
        ),
      /marketplace catalog/,
    );
  }
  assert.throws(
    () => validateReleasePair(source, plugin, "1.2.4"),
    /version mismatch/,
  );
  for (const name of [
    dist + "ui.html",
    dist + "server.cjs",
    "Demo.html",
    "Install.mjs",
    "plugins/branchline/hooks/hooks.json",
  ]) {
    assert.throws(
      () =>
        validateReleasePair(
          source,
          { ...plugin, [name]: Buffer.from("other") },
          version,
        ),
      /digest mismatch|differs from source/,
    );
  }
});

test("release warnings never echo sensitive values", () => {
  for (const value of [
    "github_pat_" + "x".repeat(50),
    "ASIA" + "B".repeat(16),
    "https://" + ["example", "password"].join(":") + "@example.invalid",
    ["D:", "Users", "示例", "private"].join("/"),
  ]) {
    assert.throws(
      () => validateReleaseEntries({ "README.md": Buffer.from(value) }),
      (e: Error) =>
        e.message.includes("redacted") && !e.message.includes(value),
    );
  }
});

// The release inventory is explicit. Local files beside a source file are never inputs.
const list = (prefix, names) =>
  names
    .trim()
    .split(/\s+/)
    .map((name) => prefix + name);
const screenshot = "artifacts/screenshots/solarized-light.png";
const common = [
  "LICENSE",
  "README.md",
  "README.zh-CN.md",
  "CREDITS.md",
  "SECURITY.md",
  "THIRD_PARTY_NOTICES.txt",
  "docs/ACCEPTANCE.md",
  "docs/NATIVE_DESIGN.md",
  "docs/COLOR_THEMES.md",
  screenshot,
];
const plugin = [
  ".mcp.json",
  "codex-runtime.mjs",
  ".codex-plugin/plugin.json",
  "hooks/hooks.json",
];
const dist = [
  "ui.html",
  "ui.LICENSE.txt",
  "server.cjs",
  "server.cjs.LEGAL.txt",
  "build.json",
];
export const sourcePaths = [
  ...common,
  ".gitignore",
  ".prettierignore",
  "package.json",
  "package-lock.json",
  "tsconfig.json",
  "playwright.config.ts",
  ...plugin.map((f) => "plugin/" + f),
  ...list(
    "src/",
    "App.tsx bridge.ts ContextPreview.tsx demo-bridge.ts env.d.ts main.tsx style.css TopicFinder.tsx",
  ),
  ...list(
    "server/",
    "codex-history.ts demo.ts hooks.ts index.ts mcp.ts preview.ts public-history.ts service.ts store.ts",
  ),
  ...list("shared/", "model.ts themes.ts"),
  ...list(
    "scripts/",
    `audit-release.mjs build.mjs check-ignore.mjs Install.cmd install.mjs install.ps1
    native-probe.mjs package.mjs preview.ps1 release-policy.mjs third-party-notices.mjs`,
  ),
  ...list(
    "scripts/licenses/",
    `colorsublime-pinned.txt colorsublime-vscode.txt nginx.txt solarized.txt
    unicode.txt vscode.txt whatwg-encoding.txt`,
  ),
  ...list(
    "tests/",
    `compare_selection.py core.test.ts focus.test.ts handoff.test.ts history.test.ts
    licenses.test.ts protocol.test.ts regression.test.ts runtime-path.test.ts`,
  ),
  ...list(
    "tests/e2e/",
    "app.spec.ts demo.spec.ts native-bridge.spec.ts regressions.spec.ts themes.spec.ts",
  ),
  ...list("tests/fixtures/", "capture-worker.ts hook-entry.ts"),
];
export const catalogPath = ".agents/plugins/marketplace.json";
export const pluginInputs = [
  ...common.map((f) => [f, f]),
  ...plugin.map((f) => ["plugins/branchline/" + f, "plugin/" + f]),
  ...dist.map((f) => ["plugins/branchline/dist/" + f, "dist/" + f]),
  ["plugins/branchline/LICENSE", "LICENSE"],
  ["plugins/branchline/THIRD_PARTY_NOTICES.txt", "THIRD_PARTY_NOTICES.txt"],
  ["Install.ps1", "scripts/install.ps1"],
  ["Install.mjs", "scripts/install.mjs"],
  ["Install.cmd", "scripts/Install.cmd"],
  ["Preview.ps1", "scripts/preview.ps1"],
  ["Demo.html", "dist/Demo.html"],
];
const pluginPaths = [catalogPath, ...pluginInputs.map(([p]) => p)];
const allowed = new Set([...sourcePaths, ...pluginPaths]);
export const secretPatterns = [
  /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/,
  /\bgh[pousr]_[A-Za-z0-9]{30,}\b/,
  /\bsk-(?:proj-)?[A-Za-z0-9_-]{40,}\b/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /[A-Z]:[\\/]Users[\\/](?!Public[\\/])[a-zA-Z0-9_.-]+[\\/]/i,
];
export function validateReleaseEntries(files, kind) {
  if (kind) {
    const expected =
      kind === "source" ? sourcePaths : kind === "plugin" ? pluginPaths : [];
    if (
      !expected.length ||
      Object.keys(files).length !== expected.length ||
      expected.some((p) => !Object.hasOwn(files, p))
    )
      throw Error("Release inventory mismatch");
  }
  for (const [path, data] of Object.entries(files)) {
    if (!allowed.has(path)) throw Error("Unapproved release file: " + path);
    if (path === screenshot) {
      const bytes = Buffer.from(data);
      if (
        bytes.subarray(0, 8).toString("hex") !== "89504e470d0a1a0a" ||
        bytes.subarray(-12).toString("hex") !== "0000000049454e44ae426082" ||
        /tEXt|iTXt|zTXt|eXIf/.test(bytes.toString("latin1"))
      )
        throw Error("Expected a PNG preview without embedded text or EXIF");
      continue;
    }
    const text = new TextDecoder("utf-8", { fatal: true }).decode(data);
    if (text.includes("\0") || secretPatterns.some((p) => p.test(text)))
      throw Error(
        "Possible private data or binary file in " + path + " (value redacted)",
      );
  }
}

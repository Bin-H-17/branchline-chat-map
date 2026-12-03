import { readdir, readFile, writeFile, mkdir } from "node:fs/promises";
import { join, dirname, resolve, relative } from "node:path";
import { createHash } from "node:crypto";
import { zipSync } from "fflate";
import { existsSync } from "node:fs";
import { validateReleaseEntries } from "./release-policy.mjs";
import { generateNotices } from "./third-party-notices.mjs";

const version = JSON.parse(await readFile("package.json", "utf8")).version;
const root = resolve("."),
  release = join(root, "release"),
  market = join(release, `branchline-${version}`);
async function walk(path) {
  const result = [];
  for (const e of await readdir(path, { withFileTypes: true })) {
    if (e.isSymbolicLink()) throw Error("Symlinks are excluded from release");
    const p = join(path, e.name);
    if (e.isDirectory()) result.push(...(await walk(p)));
    else result.push(p);
  }
  return result;
}
await writeFile("THIRD_PARTY_NOTICES.txt", await generateNotices());
const pluginFiles = {};
const add = async (path, from) => {
  pluginFiles[path] = new Uint8Array(await readFile(from));
};
for (const f of await walk("plugin"))
  await add(
    `plugins/branchline/${relative("plugin", f).replaceAll("\\", "/")}`,
    f,
  );
for (const file of ["ui.html", "ui.LICENSE.txt", "server.cjs", "server.cjs.LEGAL.txt", "build.json"])
  await add(`plugins/branchline/dist/${file}`, join("dist", file));
for (const f of [
  "README.md",
  "README.zh-CN.md",
  "CREDITS.md",
  "LICENSE",
  "SECURITY.md",
  "THIRD_PARTY_NOTICES.txt",
  "docs/ACCEPTANCE.md",
  "docs/NATIVE_DESIGN.md",
  "docs/COLOR_THEMES.md",
])
  await add(f, f);
for (const f of ["LICENSE", "THIRD_PARTY_NOTICES.txt"])
  await add(`plugins/branchline/${f}`, f);
await add("Install.ps1", "scripts/install.ps1");
await add("Install.mjs", "scripts/install.mjs");
await add("Install.cmd", "scripts/Install.cmd");
await add("Preview.ps1", "scripts/preview.ps1");
const catalog = {
  name: "branchline-local",
  interface: { displayName: "Branchline · 枝序" },
  plugins: [
    {
      name: "branchline",
      source: { source: "local", path: "./plugins/branchline" },
      policy: { installation: "AVAILABLE", authentication: "ON_INSTALL" },
      category: "Productivity",
    },
  ],
};
const catalogPath = ".agents/plugins/marketplace.json";
pluginFiles[catalogPath] = new TextEncoder().encode(
  JSON.stringify(catalog, null, 2),
);
const sourceFiles = {};
const sourcePaths = [
  "package.json",
  "package-lock.json",
  "tsconfig.json",
  "playwright.config.ts",
  ".gitignore",
  ".prettierignore",
  "README.md",
  "README.zh-CN.md",
  "CREDITS.md",
  "LICENSE",
  "SECURITY.md",
  "THIRD_PARTY_NOTICES.txt",
  "docs/NATIVE_DESIGN.md",
  "docs/ACCEPTANCE.md",
  "docs/COLOR_THEMES.md",
];
for (const dir of ["src", "server", "shared", "tests", "scripts", "plugin"])
  sourcePaths.push(...(await walk(dir)));
for (const f of sourcePaths)
  sourceFiles[f.replaceAll("\\", "/")] = new Uint8Array(await readFile(f));
// Public example generated from the preview fixture.
const screenshot = "artifacts/screenshots/solarized-light.png";
sourceFiles[screenshot] = new Uint8Array(await readFile(screenshot));
pluginFiles[screenshot] = sourceFiles[screenshot];
await mkdir(release, { recursive: true });
// Fail before publishing either ZIP, even when a private file hides inside src/.
validateReleaseEntries(pluginFiles);
validateReleaseEntries(sourceFiles);
// Validate both payloads before touching the installable directory as well.
// Never copy arbitrary workspace files into an already installed marketplace.
const installed = existsSync(join(market, "plugins/branchline/runtime.local.json"));
if (!installed) {
  for (const [path, data] of Object.entries(pluginFiles)) {
    const target = join(market, path);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, data);
  }
}
const manifest = { version, createdAt: new Date().toISOString(), archives: {} };
for (const [kind, files] of [
  ["plugin", pluginFiles],
  ["source", sourceFiles],
]) {
  const name = `branchline-${version}-${kind}.zip`;
  const data = zipSync(files, { level: 6 });
  await writeFile(join(release, name), data);
  manifest.archives[name] = {
    sha256: createHash("sha256").update(data).digest("hex"),
    bytes: data.length,
    files: Object.keys(files).sort(),
  };
}
await writeFile(
  join(release, "manifest.json"),
  JSON.stringify(manifest, null, 2),
);
console.log(
  JSON.stringify(
    {
      market,
      localMarketplaceUpdated: !installed,
      archives: Object.fromEntries(
        Object.entries(manifest.archives).map(([k, v]) => [
          k,
          { bytes: v.bytes, sha256: v.sha256 },
        ]),
      ),
    },
    null,
    2,
  ),
);

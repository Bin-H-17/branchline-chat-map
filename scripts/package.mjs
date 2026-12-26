import { lstat, readFile, writeFile, mkdir } from "node:fs/promises";
import { join, dirname, resolve } from "node:path";
import { createHash } from "node:crypto";
import { zipSync } from "fflate";
import { existsSync } from "node:fs";
import {
  validateReleaseEntries,
  pluginInputs,
  sourcePaths,
  catalogPath,
} from "./release-policy.mjs";
import { generateNotices } from "./third-party-notices.mjs";

async function checkPath(file) {
  let current = ".";
  for (const part of file.split("/")) {
    current = join(current, part);
    if ((await lstat(current)).isSymbolicLink())
      throw Error("Symlinks are excluded from release");
  }
}
const version = JSON.parse(await readFile("package.json", "utf8")).version;
const root = resolve("."),
  release = join(root, "release"),
  market = join(release, `branchline-${version}`);
if (!/^\d+\.\d+\.\d+$/.test(version)) throw Error("Invalid package version");
const inputs = new Set([
  ...sourcePaths,
  ...pluginInputs.map(([, from]) => from),
]);
for (const f of inputs)
  if (f !== "THIRD_PARTY_NOTICES.txt" || existsSync(f)) await checkPath(f);
await writeFile("THIRD_PARTY_NOTICES.txt", await generateNotices());
const data = new Map();
for (const f of inputs) data.set(f, new Uint8Array(await readFile(f)));
const sourceFiles = Object.fromEntries(
  sourcePaths.map((f) => [f, data.get(f)]),
);
const pluginFiles = Object.fromEntries(
  pluginInputs.map(([f, from]) => [f, data.get(from)]),
);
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
pluginFiles[catalogPath] = new TextEncoder().encode(
  JSON.stringify(catalog, null, 2),
);
await mkdir(release, { recursive: true });
validateReleaseEntries(pluginFiles, "plugin");
validateReleaseEntries(sourceFiles, "source");
// Validate both payloads before touching the installable directory as well.
// Never copy arbitrary workspace files into an already installed marketplace.
const installed = existsSync(
  join(market, "plugins/branchline/runtime.local.json"),
);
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

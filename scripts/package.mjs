import { lstat, readFile, writeFile, mkdir } from "node:fs/promises";
import { join, dirname, resolve } from "node:path";
import { createHash } from "node:crypto";
import { zipSync } from "fflate";
import { existsSync } from "node:fs";
import {
  validateReleasePair,
  pluginInputs,
  sourcePaths,
  catalogPath,
  catalog,
} from "./release-policy.mjs";

async function checkPath(file) {
  let current = ".";
  for (const part of file.split("/")) {
    current = join(current, part);
    const stat = await lstat(current).catch((e) => {
      if (e.code !== "ENOENT") throw e;
    });
    if (!stat) return;
    if (stat.isSymbolicLink())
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
for (const f of inputs) await checkPath(f);
// Always rebuild. A previous dist/ may belong to another revision.
const { thirdPartyNotices } = await import("./build.mjs");
const data = new Map();
for (const f of inputs)
  data.set(
    f,
    f === "THIRD_PARTY_NOTICES.txt"
      ? Buffer.from(thirdPartyNotices)
      : await readFile(f),
  );
const sourceFiles = Object.fromEntries(
  sourcePaths.map((f) => [f, data.get(f)]),
);
const pluginFiles = Object.fromEntries(
  pluginInputs.map(([f, from]) => [f, data.get(from)]),
);
pluginFiles[catalogPath] = new TextEncoder().encode(
  JSON.stringify(catalog, null, 2),
);
validateReleasePair(sourceFiles, pluginFiles, version);
await checkPath("release/manifest.json");
for (const kind of ["source", "plugin"])
  await checkPath(`release/branchline-${version}-${kind}.zip`);
await checkPath(`release/branchline-${version}`);
await mkdir(release, { recursive: true });
await writeFile("THIRD_PARTY_NOTICES.txt", thirdPartyNotices);
// Validate both payloads before touching the installable directory as well.
// Never copy arbitrary workspace files into an already installed marketplace.
const installed = existsSync(
  join(market, "plugins/branchline/runtime.local.json"),
);
if (!installed) {
  for (const path of Object.keys(pluginFiles))
    await checkPath(`release/branchline-${version}/${path}`);
  for (const [path, data] of Object.entries(pluginFiles)) {
    const target = join(market, path);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, data);
  }
}
const archives = new Map();
const manifest = { version, createdAt: new Date().toISOString(), archives: {} };
for (const [kind, files] of [
  ["plugin", pluginFiles],
  ["source", sourceFiles],
]) {
  const name = `branchline-${version}-${kind}.zip`;
  // A fixed ZIP date keeps identical inputs byte-for-byte comparable.
  const data = zipSync(files, { level: 6, mtime: new Date(2000, 0, 1) });
  const path = join(release, name);
  if (installed && existsSync(path) && !(await readFile(path)).equals(data))
    throw Error(
      "The installed release differs. Change the version or build in a separate checkout.",
    );
  archives.set(path, data);
  manifest.archives[name] = {
    sha256: createHash("sha256").update(data).digest("hex"),
    bytes: data.length,
    files: Object.keys(files).sort(),
  };
}
for (const [path, data] of archives) await writeFile(path, data);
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

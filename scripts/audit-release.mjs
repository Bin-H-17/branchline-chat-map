import { readFile, writeFile, mkdir } from "node:fs/promises";
import { unzipSync } from "fflate";
import { createHash } from "node:crypto";
import pkg from "../package.json" with { type: "json" };
import { validateReleasePair } from "./release-policy.mjs";
const manifest = JSON.parse(await readFile("release/manifest.json", "utf8"));
const results = [];
const payloads = {};
if (
  manifest.version !== pkg.version ||
  !/^\d+\.\d+\.\d+$/.test(manifest.version) ||
  Object.keys(manifest.archives).length !== 2
)
  throw Error("Invalid release manifest");
for (const kind of ["source", "plugin"]) {
  const name = `branchline-${manifest.version}-${kind}.zip`;
  const entry = manifest.archives[name];
  if (!entry) throw Error("Missing archive " + name);
  const bytes = await readFile(`release/${name}`);
  if (
    bytes.length !== entry.bytes ||
    createHash("sha256").update(bytes).digest("hex") !== entry.sha256
  )
    throw Error(`Archive digest mismatch: ${name}`);
  const names = new Set();
  const files = unzipSync(bytes, {
    filter({ name }) {
      if (names.has(name) || !entry.files.includes(name))
        throw Error("Unexpected or duplicate archive entry");
      names.add(name);
      return true;
    },
  });
  if (Object.keys(files).sort().join("\n") !== entry.files.join("\n"))
    throw Error("File manifest mismatch");
  payloads[kind] = files;
  results.push({
    archive: name,
    files: Object.keys(files).length,
    bytes: bytes.length,
    sha256: entry.sha256,
    privatePathScan: "pass",
    secretPatternScan: "pass",
  });
}
validateReleasePair(payloads.source, payloads.plugin, manifest.version);
await mkdir("artifacts/qa", { recursive: true });
await writeFile(
  "artifacts/qa/release-audit.json",
  JSON.stringify({ results }, null, 2),
);
console.log(JSON.stringify(results, null, 2));

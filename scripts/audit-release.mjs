import { readFile, writeFile, mkdir } from "node:fs/promises";
import { unzipSync } from "fflate";
import { createHash } from "node:crypto";
const manifest = JSON.parse(await readFile("release/manifest.json", "utf8"));
const results = [];
const blocked =
  /(^|\/)(node_modules|\.cache|\.tmp|\.branchline|\.local|test-results|playwright-report)(\/|$)|(^|\/)(runtime\.local\.json|auth\.json|credentials\.json|\.env(\..*)?)$|\.(sqlite(-wal|-shm)?|pem|key|log)$/i;
const signatures = [
  /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/,
  /\bgh[pousr]_[A-Za-z0-9]{30,}\b/,
  /\bsk-(?:proj-)?[A-Za-z0-9_-]{40,}\b/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /C:[\\/]Users[\\/](?!Public[\\/])[a-zA-Z0-9_.-]+[\\/]/i,
];
for (const [name, entry] of Object.entries(manifest.archives)) {
  const bytes = await readFile(`release/${name}`);
  if (createHash("sha256").update(bytes).digest("hex") !== entry.sha256)
    throw Error(`Archive digest mismatch: ${name}`);
  const files = unzipSync(bytes);
  if (Object.keys(files).sort().join("\n") !== entry.files.join("\n"))
    throw Error("File manifest mismatch");
  for (const [path, data] of Object.entries(files)) {
    if (
      blocked.test(path) ||
      path.includes("../") ||
      path.startsWith("/") ||
      path.includes("docs/research")
    )
      throw Error(`Private or unsafe path: ${path}`);
    if (!path.endsWith(".png")) {
      const text = new TextDecoder().decode(data);
      for (const pattern of signatures)
        if (pattern.test(text))
          throw Error(
            `Potential credential or private machine path in ${path}; value redacted`,
          );
    }
  }
  results.push({
    archive: name,
    files: Object.keys(files).length,
    bytes: bytes.length,
    sha256: entry.sha256,
    privatePathScan: "pass",
    secretPatternScan: "pass",
  });
}
await mkdir("artifacts/qa", { recursive: true });
await writeFile(
  "artifacts/qa/release-audit.json",
  JSON.stringify({ results }, null, 2),
);
console.log(JSON.stringify(results, null, 2));

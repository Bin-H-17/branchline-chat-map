import { build } from "esbuild";
import { mkdir, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
await mkdir("dist", { recursive: true });
const ui = await build({
  entryPoints: ["src/main.tsx"],
  bundle: true,
  metafile: true,
  write: false,
  outdir: "dist/ui",
  format: "iife",
  platform: "browser",
  target: "es2022",
  minify: true,
  loader: { ".woff2": "dataurl", ".woff": "dataurl" },
  define: { "process.env.NODE_ENV": '"production"' },
  legalComments: "external",
  footer: { js: "/*! For bundled license information see ui.LICENSE.txt */" },
});
const js = ui.outputFiles.find((f) => f.path.endsWith(".js")).text,
  css = ui.outputFiles.find((f) => f.path.endsWith(".css")).text;
const html = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Branchline · 枝序</title><style>${css.replaceAll("</style", "<\\/style")}</style></head><body><div id="root"></div><script>${js.replaceAll("</script", "<\\/script")}</script></body></html>`;
await writeFile("dist/ui.html", html);
const server = await build({
  entryPoints: ["server/index.ts"],
  outfile: "dist/server.cjs",
  bundle: true,
  metafile: true,
  format: "cjs",
  platform: "node",
  target: "node22",
  minify: false,
  legalComments: "linked",
});
// Capture installed package paths, including nested and optional dependencies.
const bundledPackages = new Set();
for (const { metafile } of [ui, server]) {
  for (const input of Object.keys(metafile.inputs)) {
    const path = input.match(/^(?:.*\/)?node_modules\/(?:@[^/]+\/)?[^/]+/);
    if (path) bundledPackages.add(path[0]);
  }
}
await writeFile(
  "dist/ui.LICENSE.txt",
  ui.outputFiles
    .filter((f) => f.path.endsWith(".LEGAL.txt"))
    .map((f) => f.text)
    .join("\n"),
);
await writeFile(
  "dist/build.json",
  JSON.stringify(
    {
      version: "0.1.1",
      builtAt: new Date().toISOString(),
      bundledPackages: [...bundledPackages].sort(),
      uiSha256: createHash("sha256").update(html).digest("hex"),
    },
    null,
    2,
  ),
);
console.log(
  `Built native MCP server + self-contained UI (${(Buffer.byteLength(html) / 1024 / 1024).toFixed(2)} MB)`,
);

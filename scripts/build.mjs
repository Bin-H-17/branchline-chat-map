import pkg from "../package.json" with { type: "json" };
import { sourcePaths } from "./release-policy.mjs";
import { build } from "esbuild";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { generateNotices } from "./third-party-notices.mjs";
import { createHash } from "node:crypto";
await mkdir("dist", { recursive: true });
const options = {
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
};
const ui = await build(options);
const demo = await build({
  ...options,
  legalComments: "inline",
  footer: {},
  plugins: [
    {
      name: "offline-demo",
      setup(build) {
        build.onResolve({ filter: /^\.\/bridge$/ }, () => ({
          path: resolve("src/demo-bridge.ts"),
        }));
      },
    },
  ],
});
if (
  !demo.metafile.inputs["src/demo-bridge.ts"] ||
  demo.metafile.inputs["src/bridge.ts"] ||
  ui.metafile.inputs["src/demo-bridge.ts"]
)
  throw Error("Unexpected bridge in UI bundle");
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
for (const { metafile } of [ui, demo, server]) {
  for (const input of Object.keys(metafile.inputs)) {
    const path = input.match(/^(?:.*\/)?node_modules\/(?:@[^/]+\/)?[^/]+/);
    if (path) bundledPackages.add(path[0]);
    else if (!sourcePaths.includes(input))
      throw Error("Unlisted local build input: " + input);
  }
}
await writeFile(
  "dist/ui.LICENSE.txt",
  ui.outputFiles
    .filter((f) => f.path.endsWith(".LEGAL.txt"))
    .map((f) => f.text)
    .join("\n"),
);
// The downloadable demo uses the real renderer and compiler, with an in-memory
// transport. No host APIs or network connections are available to the page.
const demoJs = demo.outputFiles
  .find((f) => f.path.endsWith(".js"))
  .text.replaceAll("</script", "<\\/script")
  .replaceAll("\r\n", "\n");
const demoCss = demo.outputFiles
  .find((f) => f.path.endsWith(".css"))
  .text.replaceAll("</style", "<\\/style");
const hash = createHash("sha256").update(demoJs).digest("base64");
const policy = `default-src 'none'; script-src 'sha256-${hash}'; style-src 'unsafe-inline'; font-src data:; img-src data: blob:; base-uri 'none'; form-action 'none'`;
export const thirdPartyNotices = await generateNotices([...bundledPackages]);
const notices = ((await readFile("LICENSE", "utf8")) + "\n" + thirdPartyNotices)
  .replaceAll("&", "&amp;")
  .replaceAll("<", "&lt;");
const page = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${policy}">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Branchline · 离线试用</title><style>${demoCss}</style></head>
<body><div id="root"></div><template id="licenses">${notices}</template><script>${demoJs}</script></body></html>`;
await writeFile("dist/Demo.html", page);
const sha256 = (data) => createHash("sha256").update(data).digest("hex");
await writeFile(
  "dist/build.json",
  JSON.stringify(
    {
      version: pkg.version,
      bundledPackages: [...bundledPackages].sort(),
      uiSha256: sha256(html),
      serverSha256: sha256(await readFile("dist/server.cjs")),
      demoSha256: sha256(page),
    },
    null,
    2,
  ),
);
console.log(
  `Built native MCP server + self-contained UI (${(Buffer.byteLength(html) / 1024 / 1024).toFixed(2)} MB)`,
);

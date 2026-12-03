import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";

const assets = [
  ["Solarized palette", "solarized", "https://github.com/altercation/solarized/blob/master/LICENSE"],
  ["Visual Studio Code color themes", "vscode", "https://github.com/microsoft/vscode/blob/main/LICENSE.txt"],
  ["Colorsublime notice distributed by Visual Studio Code", "colorsublime-vscode", "https://github.com/microsoft/vscode/blob/main/ThirdPartyNotices.txt"],
  ["Colorsublime license at the revision registered by Visual Studio Code", "colorsublime-pinned", "https://github.com/Colorsublime/Colorsublime-Themes/blob/c10fdd8b144486b7a4f3cb4e2251c66df222a825/LICENSE"],
  ["Unicode encoding data used by iconv-lite", "unicode", "https://www.unicode.org/license.txt"],
  ["WHATWG encoding data used by iconv-lite", "whatwg-encoding", "https://github.com/whatwg/encoding/blob/main/LICENSE"],
  ["nginx media type data used by mime-db", "nginx", "https://github.com/nginx/nginx/blob/master/LICENSE"],
];

async function readText(file) {
  const text = (await readFile(file, "utf8")).replaceAll("\r\n", "\n");
  if (!text.trim()) throw Error(`Empty license or notice: ${file}`);
  return text;
}

export async function collectPackageNotice(path, entry) {
  const meta = JSON.parse(await readFile(join(path, "package.json"), "utf8"));
  if (meta.version !== entry.version)
    throw Error(`Installed version differs from lockfile: ${path}`);
  const names = (await readdir(path, { withFileTypes: true }))
    .filter((file) => file.isFile())
    .map((file) => file.name)
    .sort();
  const isLicense = /^(licen[cs]e|copying|ofl)(?:[._-]|$)/i;
  const isNotice = /^(notice|third[._-]?party[._-]?notices?)(?:[._-]|$)/i;
  if (!names.some((name) => isLicense.test(name)))
    throw Error(`Missing license text: ${path}`);
  const parts = [`=== ${meta.name} ${meta.version} ===`];
  for (const name of names.filter((name) => isLicense.test(name) || isNotice.test(name))) {
    parts.push(name, await readText(join(path, name)));
  }
  return parts.join("\n");
}

export async function generateNotices() {
  const { packages } = JSON.parse(await readFile("package-lock.json", "utf8"));
  const build = JSON.parse(await readFile("dist/build.json", "utf8"));
  if (!Array.isArray(build.bundledPackages) || !build.bundledPackages.length)
    throw Error("Rebuild Branchline to collect bundled dependency licenses.");
  const paths = new Set(build.bundledPackages);
  for (const [path, pkg] of Object.entries(packages)) {
    if (path && !pkg.dev && !pkg.optional) paths.add(path);
  }
  const sections = [
    "Branchline third-party notices",
    "This distribution uses Manrope by the Manrope Project Authors (SIL OFL 1.1) and Lucide icons (ISC), including icons derived from Feather by Cole Bemis (MIT). Their original notices appear below.",
    "The Solarized and Visual Studio Code palettes were adapted for the graph. Microsoft's Solarized extensions reference Colorsublime-Themes. This product includes software developed by the Colorsublime.com.",
    "iconv-lite derives encoding tables from Unicode and WHATWG mappings and credits node-iconv, Ben Noordhuis and the libiconv authors for generated single-byte mappings. mime-db aggregates the IANA Media Types registry (https://www.iana.org/assignments/media-types/), Apache httpd's public-domain mime.types file and nginx media type data.",
  ];
  for (const [label, file, url] of assets) {
    sections.push(`=== ${label} ===\n${url}\n\n${await readText(`scripts/licenses/${file}.txt`)}`);
  }
  sections.push("Installed package license texts (bundler inputs and locked production dependencies)");
  for (const path of [...paths].sort()) {
    if (!packages[path]) throw Error(`Bundler input absent from lockfile: ${path}`);
    sections.push(await collectPackageNotice(path, packages[path]));
  }
  return sections.join("\n\n").trimEnd() + "\n";
}

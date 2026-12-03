import { execFile } from "node:child_process";
import { accessSync, constants, statSync } from "node:fs";
import {
  basename,
  delimiter,
  isAbsolute,
  join,
  relative,
  resolve,
} from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);
const windows = process.platform === "win32";

/** The previous installer recorded the exact Store package version as a path. */
export function legacyStorePath(path) {
  return (
    windows &&
    /^[a-z]:\\(?:Program Files\\)?WindowsApps\\OpenAI\.Codex_\d+(?:\.\d+){3}_(?:x64|arm64|x86)__2p2nqsd0c76g0\\app\\resources\\codex\.exe$/i.test(
      path.replaceAll("/", "\\"),
    )
  );
}

function executableFile(path) {
  try {
    if (!statSync(path).isFile()) return false;
    if (windows) return /\.exe$/i.test(path);
    accessSync(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function onPath(name) {
  const filename = windows && !/\.exe$/i.test(name) ? name + ".exe" : name;
  for (const entry of (process.env.PATH || "").split(delimiter)) {
    const dir = windows ? entry.replace(/^"(.*)"$/, "$1") : entry;
    // Only deliberate PATH entries may supply executable code. A plugin or
    // project directory must not become a fallback through "." or empty entries.
    if (
      !isAbsolute(dir) ||
      (windows && !/^(?:[a-z]:[\\/]|\\\\)/i.test(dir)) ||
      relative(process.cwd(), dir) === ""
    )
      continue;
    const candidate = join(dir, filename);
    if (executableFile(candidate)) return candidate;
  }
}

async function registeredCodex() {
  const powershell = join(
    process.env.SystemRoot || "C:\\Windows",
    "System32/WindowsPowerShell/v1.0/powershell.exe",
  );
  try {
    const { stdout } = await run(
      powershell,
      [
        "-NoLogo",
        "-NonInteractive",
        "-NoProfile",
        "-Command",
        "(Get-AppxPackage -Name 'OpenAI.Codex' | Where-Object PackageFamilyName -eq 'OpenAI.Codex_2p2nqsd0c76g0' | Select-Object -First 1).InstallLocation",
      ],
      { encoding: "utf8", windowsHide: true, timeout: 5000 },
    );
    const location = stdout.trim();
    if (isAbsolute(location)) {
      const candidate = join(location, "app/resources/codex.exe");
      if (executableFile(candidate)) return candidate;
    }
  } catch {
    // The CLI can be installed independently of the Microsoft Store.
  }
}

/**
 * Resolve before spawning. Once app-server starts, its RPC errors, exit, or
 * timeout must never trigger another process or replay requests.
 * @param {string | undefined} configured
 * @param {boolean} pinned
 */
export async function resolveCodexExecutable(configured, pinned = false) {
  if (configured && (pinned || configured !== "codex")) {
    const path =
      configured === basename(configured)
        ? onPath(configured)
        : resolve(configured);
    if (path && executableFile(path)) return path;
    if (pinned || !legacyStorePath(configured))
      throw Error(
        "找不到指定的 Codex 可执行程序，请检查 --codex 或 BRANCHLINE_CODEX_PATH。",
      );
    // Only a removed legacy Store package may be replaced automatically.
    try {
      statSync(configured);
    } catch (error) {
      if (error.code === "ENOENT" || error.code === "ENOTDIR")
        configured = undefined;
    }
    if (configured) throw Error("Codex 安装路径无法访问，请检查程序权限。");
  }
  const discovered = onPath("codex") || (windows && (await registeredCodex()));
  if (discovered) return discovered;
  throw Error(
    "未找到 Codex 可执行程序，请安装 Codex 或通过 --codex 指定路径。",
  );
}

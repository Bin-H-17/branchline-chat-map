export const blockedPath =
  /(^|\/)(node_modules|\.cache|\.tmp|\.branchline|\.local|test-results|playwright-report)(\/|$)|(^|\/)(runtime\.local\.json|auth\.json|credentials\.json|\.env(\..*)?)$|\.(sqlite(-wal|-shm)?|pem|key|log)$/i;
export const secretPatterns = [
  /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/,
  /\bgh[pousr]_[A-Za-z0-9]{30,}\b/,
  /\bsk-(?:proj-)?[A-Za-z0-9_-]{40,}\b/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /C:[\\/]Users[\\/](?!Public[\\/])[a-zA-Z0-9_.-]+[\\/]/i,
];
export function validateReleaseEntries(files) {
  for (const [path, data] of Object.entries(files)) {
    if (
      blockedPath.test(path) ||
      path.includes("../") ||
      path.startsWith("/") ||
      path.includes("docs/research")
    )
      throw Error(`Private or unsafe release path: ${path}`);
    if (
      !/\.(ts|tsx|css|mjs|ps1|cmd|json|md|txt|png|cjs)$/.test(path) &&
      ![
        "LICENSE",
        ".gitignore",
        ".prettierignore",
        "plugins/branchline/dist/ui.html",
      ].includes(path) &&
      !path.endsWith("/LICENSE")
    )
      throw Error(`Unapproved release file type: ${path}`);
    if (!path.endsWith(".png")) {
      const text = new TextDecoder().decode(data);
      for (const pattern of secretPatterns)
        if (pattern.test(text))
          throw Error(
            `Potential credential or private machine path in ${path}; value redacted`,
          );
    }
  }
}

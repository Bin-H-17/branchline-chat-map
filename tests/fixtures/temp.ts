import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";

// A suite owns only its freshly created directory. Other workers and old
// test data can share the parent, even when a run is interrupted.
export function createTempDirs(after: (cleanup: () => void) => void) {
  let root: string | undefined;
  after(() => {
    if (!root) return;
    rmSync(root, { recursive: true, force: true, maxRetries: 5 });
    root = undefined;
  });
  return () => {
    if (!root) {
      const parent = resolve(".tmp/tests");
      mkdirSync(parent, { recursive: true });
      root = mkdtempSync(join(parent, "run-"));
    }
    return mkdtempSync(join(root, "case-"));
  };
}

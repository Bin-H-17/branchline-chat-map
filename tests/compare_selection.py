"""Offline comparison of single-focus, enabled, context-only DAGs.

Run with Python 3.11 after installing the project's Node dev dependencies:
    python -I -B tests/compare_selection.py /path/to/context_selector.py

Only ID order is compared. References, replies, revisions, and budget policies
are outside the common subset. The deep chain tests traversal alone.
"""

import sys

sys.dont_write_bytecode = True

import argparse
import hashlib
import json
import os
import random
import subprocess
from pathlib import Path
from types import ModuleType

ROOT = Path(__file__).resolve().parents[1]
# 1ring2rta/codex-decision-tree@ed66cd19e8c133f1e39ad0b7d9108f9e1ab7b48c
# plugin/context_selector.py (Apache-2.0), supplied locally by the developer.
DIGEST = "dc95e8aa76ea8d4efbe2953be83f4baa38d27b7ed92b6d06771286d9c3197fc5"

NODE = """
import { readFileSync } from 'node:fs';
import { compileContext, freshBoard, freshNode, upstreamIds, validateBoard } from './shared/model.ts';

const cases = JSON.parse(readFileSync(0, 'utf8'));
const results = cases.map(({ name, parents, focus, short }) => {
  const b = freshBoard('comparison');
  b.focusId = focus;
  for (const [target, sources] of Object.entries(parents)) {
    b.nodes.push(freshNode(target, target));
    for (const source of sources)
      b.edges.push({ id: 'e' + b.edges.length, source, target, kind: 'context' });
  }
  const board = validateBoard(b);
  const result = { upstreamIds: [...upstreamIds(board)] };
  if (short) {
    const ctx = compileContext(board);
    if (ctx.omitted || ctx.omittedRelations || ctx.omittedTurns || ctx.truncatedFields)
      throw new Error(name + ' exceeded the short-case budget');
    result.nodeIds = ctx.nodeIds;
  }
  return result;
});
process.stdout.write(JSON.stringify(results));
"""


def cases():
    yield "isolated", [[]], 0
    yield "single-parent", [[], [0], [1]], 2
    yield "joined", [[], [0], [0], [2, 1]], 3
    yield "bypass", [[], [0], [1], [0], [3], [0, 2], [5]], 5
    rng = random.Random(20261226)
    for i in range(64):
        size = rng.randint(8, 36)
        graph = [rng.sample(range(j), rng.randint(0, min(j, 3))) for j in range(size)]
        yield f"dag-{i}", graph, rng.randrange(size // 2, size)
    yield "deep-chain", [[]] + [[j] for j in range(1999)], 1999


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("selector", type=Path)
    source = parser.parse_args().selector.read_bytes()
    if hashlib.sha256(source).hexdigest() != DIGEST:
        parser.error("SHA-256 mismatch, refusing to execute the supplied file")
    ref = ModuleType("_verified_selector")
    sys.modules[ref.__name__] = ref
    exec(compile(source, "<verified context_selector.py>", "exec"), ref.__dict__)

    tests, expected = [], []
    for name, graph, pos in cases():
        parents = {str(i): list(map(str, row)) for i, row in enumerate(graph)}
        index = ref.DecisionIndex(parents, {key: "1" for key in parents})
        expected.append(list(ref.select_context(index, [str(pos)]).order))
        tests.append(dict(name=name, parents=parents, focus=str(pos), short=name != "deep-chain"))

    env = {**os.environ, "TSX_DISABLE_CACHE": "1"}
    env.pop("NODE_OPTIONS", None)
    env.pop("NODE_PATH", None)
    run = subprocess.run(
        ["node", "--import", "tsx", "--input-type=module", "--eval", NODE],
        cwd=ROOT, input=json.dumps(tests), stdout=subprocess.PIPE, encoding="utf-8",
        env=env, timeout=60, check=True,
    )
    for case, want, result in zip(tests, expected, json.loads(run.stdout), strict=True):
        for key in ("upstreamIds", "nodeIds") if case["short"] else ("upstreamIds",):
            if result[key] != want:
                raise SystemExit(f"{case['name']} {key}: got {result[key]}, expected {want}")
    print(f"PASS: {len(tests)} upstreamIds, {sum(t['short'] for t in tests)} compileContext.nodeIds")


if __name__ == "__main__":
    main()

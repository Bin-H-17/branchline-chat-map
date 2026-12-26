# Credits

## Implementation

| Part | Upstream |
| --- | --- |
| Canvas and graph interaction | [React Flow](https://github.com/xyflow/xyflow), [React](https://github.com/facebook/react) |
| Panel protocol and client/server bindings | [MCP Apps](https://github.com/modelcontextprotocol/ext-apps), [MCP TypeScript SDK](https://github.com/modelcontextprotocol/typescript-sdk) |
| Icons and typeface | [Lucide](https://lucide.dev/license), including icons from Cole Bemis’s [Feather](https://github.com/feathericons/feather). [Manrope](https://github.com/sharanda/manrope) is bundled via [Fontsource](https://fontsource.org/fonts/manrope). |
| Markdown, validation and local preview | [react-markdown](https://github.com/remarkjs/react-markdown), [Zod](https://github.com/colinhacks/zod), [Express](https://expressjs.com/), [Helmet](https://helmetjs.github.io/) |
| Editor palettes | Ethan Schoonover’s [Solarized](https://github.com/altercation/solarized) and the [Visual Studio Code themes](https://github.com/microsoft/vscode/tree/main/extensions/theme-defaults). Branchline adapts their colors for graph nodes, edges and labels. |

[Third-party notices](THIRD_PARTY_NOTICES.txt) · [Theme sources](docs/COLOR_THEMES.md)

## Design references

The early design survey considered several approaches to editing chat context.

- [PMX Canvas](https://github.com/pskoett/pmx-canvas/blob/main/docs/mcp.md) for sharing sources and a focus point with an agent.
- Canvas Chat for [navigation between parents and children](https://github.com/ericmjl/canvas-chat/pull/254) and [choosing where to attach a response](https://github.com/ericmjl/canvas-chat/pull/276).
- [ThoughtDAG](https://github.com/chenxiachan/thoughtdag) for making prompt inputs visible on a graph.
- [Conversations in Space](https://arxiv.org/abs/2605.15848) for observations about how people interpret context across branches.
- [BranchBoard](https://github.com/sidorovrv/BranchBoard) for using graph connections to select context.
- [VoiceTree](https://github.com/voicetreelab/voicetree) for navigating a conversation spatially.
- [CaudalFlow](https://github.com/caudal-labs/caudalflow) for exposing canvas state to an agent and finding a discussion across a large canvas.
- [Git Context Controller](https://github.com/faugustdev/git-context-controller) for checkpoints in a discussion.

- [Weaver Next](https://github.com/guangtouwangba/weaver-next) and [Vibe Canvas](https://github.com/prozacLaputa/vibe-canvas) for connecting a visual selection to an existing chat.
- [叙图](https://github.com/liqingchao456789-ui/xutu/blob/1ed3d145a10bae2641a8116699b44cefcf7abf2b/src/utils/__tests__/inheritance.test.ts) for upstream selection and summary privacy cases.
- [diagram-4-llm](https://github.com/ProductPope/diagram-4-llm/blob/155d1fee7de7e570d3acec20064172b8d4701963/packages/core/src/context.ts) for comparing a draft and its submitted context. [ivy](https://github.com/furawaa/ivy) for reviewing how a selection affects the next request.

## Optional comparison

[Codex Decision Tree](https://github.com/1ring2rta/codex-decision-tree/tree/ed66cd19e8c133f1e39ad0b7d9108f9e1ab7b48c) supplies the independent reference implementation for [one offline test](https://github.com/Bin-H-17/branchline-chat-map/blob/v0.4.0/tests/compare_selection.py). Its [Apache 2.0 license](https://github.com/1ring2rta/codex-decision-tree/blob/ed66cd19e8c133f1e39ad0b7d9108f9e1ab7b48c/LICENSE) and [upstream notices](https://github.com/1ring2rta/codex-decision-tree/blob/ed66cd19e8c133f1e39ad0b7d9108f9e1ab7b48c/NOTICE) apply to that implementation. The upstream file is supplied separately and stays outside the plugin and source archives.

After `npm ci`, review and save the [pinned selector](https://raw.githubusercontent.com/1ring2rta/codex-decision-tree/ed66cd19e8c133f1e39ad0b7d9108f9e1ab7b48c/plugin/context_selector.py) with its original line endings outside the repository. The test checks SHA-256 before running the file. Use Python 3.11 or later.

```sh
python -I -B tests/compare_selection.py /path/to/context_selector.py
```

The test compares ID order for 69 traversals and 68 compiled selections. The common subset has one focus, all nodes enabled, directed acyclic context edges and enough room for the selected nodes. A 2,000-node chain compares traversal alone.

Codex is a product of OpenAI. Branchline is independently maintained.

This product includes software developed by the Colorsublime.com.

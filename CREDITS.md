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

- [PMX Canvas](https://github.com/pskoett/pmx-canvas) for placing sources alongside a conversation.
- [BranchBoard](https://github.com/sidorovrv/BranchBoard) for using graph connections to select context.
- [VoiceTree](https://github.com/voicetreelab/voicetree) for navigating a conversation spatially.
- [CaudalFlow](https://github.com/caudal-labs/caudalflow) for exposing canvas state to an agent.
- [Git Context Controller](https://github.com/faugustdev/git-context-controller) for checkpoints in a discussion.

These projects informed the design survey. The packaged implementation uses the components listed above. Codex is a product of OpenAI. Branchline is independently maintained.

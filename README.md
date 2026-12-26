# Branchline Chat Map

[简体中文](README.zh-CN.md) · [Try the offline demo](https://github.com/Bin-H-17/branchline-chat-map/releases/download/v0.4.2/Demo.html) · [Watch 21 seconds](https://github.com/Bin-H-17/branchline-chat-map/releases/download/v0.4.0/branchline-040.mp4) · [Download the plugin](https://github.com/Bin-H-17/branchline-chat-map/releases/download/v0.4.2/branchline-0.4.2-plugin.zip)

Branchline puts an editable map beside your Codex chat. Follow a question down a branch, explore a second tangent, then step back to the original discussion. The panel is in Chinese.

![A subway listening test with a budget attached. The panel shows the three entries selected for the next turn.](artifacts/screenshots/solarized-light.png)

## Try it with a sample conversation

Download `Demo.html` above and open it in a browser. The demo runs offline. Refresh to reset it.

1. Click **改预算** (edit budget), replace 200 with 300, and save with **保存编辑**. The next-turn preview shows the new limit.
2. Click **聊跑步** (discuss running). The budget belongs to the subway branch, so it disappears from the preview.
3. Choose **佩戴稳固性** (fit) under **切换分支**. Click **返回** twice to retrace your steps. Back on the subway branch, the limit is still 300.

## Use it in Codex

1. Install Node.js 22.13 or later and a Codex desktop version with plugin panels and hooks. The desktop integration has been tested on Windows.
2. Extract the plugin ZIP into a folder you plan to keep. Run `node Install.mjs` there, or double-click `Install.cmd` on Windows.
3. Review the three Branchline hooks in **Settings → Hooks** or use `/hooks` in the CLI. Trusting them enables local capture of prompts, final replies and interruptions in chats using the plugin. Reopen Codex to load it.
4. Ask Codex to “Sync this chat to Branchline and open its map.” Keep typing in the original chat. Each turn adds a node. Follow-ups within a turn stay together.

## Choose what goes into the next turn

**Explore.** Click a node to inspect the exchange. Drag a card to arrange the canvas. The magnifying glass searches titles and summaries. Choose **从这里聊** to change the focus, **切换分支** to jump to a sibling, parent or child, and **全图** to restore the full map.

**Edit.** A focused branch includes the current topic, its upstream discussion and direct references. Use **想法** to add a constraint. To borrow a finding from another branch, open its node and choose **把摘要引用到当前分支**.

**Share or separate.** Editing a shared budget node updates the summary that both plans reference. Give each plan its own node to compare different limits. If an old answer still appears in the preview, go back to the fork before asking again. [See the same question on two branches.](docs/ACCEPTANCE.md#同题切换方案)

**Summaries.** Branchline asks the current agent for one summary per input. A new follow-up can replace an earlier automatic summary. Editing a title or summary locks the card. Clear **仅带摘要** to include excerpts again on the active path.

**Local excerpts.** If the agent skips the summary, a completed card can show the start of the latest final reply as **本地摘录**. Choose **用摘录起草** to edit it. Save the draft to make it available as a cross-branch summary. Branchline makes no extra model request.

**Preview.** Click **下一轮** to inspect the selected summaries, excerpts and references. Click an entry to edit it. Saving takes you back to the preview. A new turn uses the latest saved map at submission. The panel flags any omissions or shortened fields.

Each Codex chat has its own map. New maps have **带入图谱** enabled. Turning it off stops the hook from appending map content. The hook still records turns locally and supplies IDs and summary instructions. Earlier messages remain in Codex history. If you see **重试清空已附上下文**, retry clearing the attachment before sending a message. Disable the hooks to stop automatic capture.

## Storage and upgrades

**导出图谱** saves a plain JSON file with all recorded turns, including those from excluded or removed nodes, and every current attachment. To share a single conclusion, copy it from the next-turn preview. Save a checkpoint before removing nodes.

Restoring a checkpoint keeps the recorded conversation and makes a recovery copy of the current layout. Previously excluded, deleted or regrouped cards need your review before inclusion. Restoring a hidden focus or going from a branch to the whole map pauses automatic handoff.

Maps live in a local SQLite database. The installer records its location in `plugins/branchline/runtime.local.json`. Back up that data directory before moving the installation. To upgrade, extract the new ZIP into the same plugin source folder and rerun the installer. If you move the source, remove its old registration with `codex plugin marketplace remove branchline-local`, then run `node Install.mjs --data "<existing-data-directory>"` from the new folder.

Uninstall with `codex plugin remove branchline@branchline-local`. The data directory stays on disk. [Security and data handling](SECURITY.md)

## Build from source

```sh
npm ci
npm run build
npm test
npm run audit:ignore
npm run package
npm run audit:release
```

Packaging rebuilds the plugin and writes both archives to `release/`. For a local preview with sample conversations, set `BRANCHLINE_DATA_DIR` to a separate empty directory and run `npm start`. Visit `http://127.0.0.1:4318`. Run `npm run test:e2e` after building. Tests start their own isolated previews. Set `BRANCHLINE_BROWSER` to your Chromium executable if needed.

[Architecture](docs/NATIVE_DESIGN.md) · [Verification](docs/ACCEPTANCE.md) · [Credits and design references](CREDITS.md)

## License

Branchline code is licensed under the [MIT License](LICENSE). Bundled libraries, icons, fonts and palette credits carry their [upstream notices](THIRD_PARTY_NOTICES.txt).

This product includes software developed by the Colorsublime.com.

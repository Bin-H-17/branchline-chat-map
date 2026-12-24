# Branchline Chat Map

[简体中文](README.zh-CN.md)

Branchline maps a Codex chat in its side panel. Follow a question down a branch, bring back a conclusion and pick up the original discussion. Each chat has its own editable map.

![A sample conversation with five topics, a design note and links in the Solarized Light theme](artifacts/screenshots/solarized-light.png)

## Try it in a chat

1. Install Node.js 22.13 or later and a Codex desktop version with plugin panels and hooks. The desktop integration has been tested on Windows. The panel UI is in Chinese.
2. Download `branchline-0.3.0-plugin.zip` from the [release](https://github.com/Bin-H-17/branchline-chat-map/releases/tag/v0.3.0) and extract it to a folder you plan to keep. Run `node Install.mjs` there, or double-click `Install.cmd` on Windows.
3. Under **Settings → Hooks** in Codex (or `/hooks` in the CLI), review and trust the three Branchline hooks to enable automatic capture. They record a submitted prompt, save the final reply and mark interrupted turns. Reopen Codex to load the plugin.
4. In a chat, ask Codex to “Sync this chat to Branchline and open its map.” Click a node to see the exchange behind it. Ask a follow-up and watch a new node appear.

For example, add a note with a spending limit, enable **下一轮带入图谱** (include map on the next turn), then ask Codex for the limit. Change the amount in the note before asking again.

## Working with the map

Suppose you are comparing headphones. You leave noise cancellation to work out a budget. Two questions later, **返回** takes you back to noise cancellation. Click it again to resume the latest budget discussion.

Use the magnifying glass to search titles and summaries in this map. Parent titles help distinguish similar results. Click a title to inspect it or **从这里聊** to change the focus. Each map remembers the last topic you left, even after you reopen the panel.

Click a node to inspect it. Drag it to arrange the canvas. Choose **从这里聊** to continue from that point in the same chat. The next captured question branches from there. Use **切换分支** to retrace the discussion or visit a child. **全图** returns to the whole map.

With a focus set, Branchline adds the upstream discussion and its direct references. To bring back one finding, open a conversation on another branch and choose **把摘要引用到当前分支**. The reference follows the saved summary. The original turns stay on that branch. Editing a conversation summary locks it against agent updates and turns on **仅带摘要**. Clear that checkbox to include excerpts again on the active path.

The preview shows what fits now. The next prompt adds a node and can change the selection. Changing focus affects the map supplement. Codex still has its own chat history.

Each chat has its own map and context switch. Turning the switch off stops future map input while capture and summaries continue. Earlier messages remain in the chat history. To stop capture, disable the hooks. Checkpoints save graph revisions, and JSON export includes the conversation and attached files.

## Storage and upgrades

Maps live in a local SQLite database. The installer records its location in `plugins/branchline/runtime.local.json`. Back up that data directory before moving the installation. To upgrade, extract the new ZIP into the same plugin source folder and rerun the installer. If you move the source, remove its old registration with `codex plugin marketplace remove branchline-local`, then run `node Install.mjs --data "<existing-data-directory>"` from the new folder.

Uninstall with `codex plugin remove branchline@branchline-local`. The data directory stays on disk. [Security and data handling](SECURITY.md)

## Build from source

```sh
npm ci
npm run build
npm test
npm run package
npm run audit:release
```

The plugin and source archives are written to `release/`. For a local preview with sample conversations, set `BRANCHLINE_DATA_DIR` to a separate empty directory and run `npm start`. Visit `http://127.0.0.1:4318`. With that preview running, run `npm run test:e2e` in a second terminal. Set `BRANCHLINE_BROWSER` to your Chromium executable if needed.

[Architecture](docs/NATIVE_DESIGN.md) · [Verification](docs/ACCEPTANCE.md) · [Credits and design references](CREDITS.md)

## License

Branchline code is licensed under the [MIT License](LICENSE). Bundled libraries, icons, fonts and palette credits carry their [upstream notices](THIRD_PARTY_NOTICES.txt).

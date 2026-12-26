# Security and privacy

Report a vulnerability privately through GitHub. Include the affected Branchline version, the Codex and operating system versions, the impact, and steps to reproduce with synthetic data. [Report a vulnerability](https://github.com/Bin-H-17/branchline-chat-map/security/advisories/new)

## Local data

Branchline stores graphs, captured messages and attachments in a SQLite database under the installer's data directory. The database and JSON exports are unencrypted. Protect both with operating system access controls and disk encryption as needed. An export includes all recorded turns, even from excluded or removed nodes, and current attachment bytes. For a selection, copy only the relevant text from the next-turn preview.

Removing a node changes the current map. Its original turns stay in the database. Up to 30 checkpoints per map can retain earlier attachments. Removing a node does not create a checkpoint. The panel has no command for erasing individual turns or deleting an entire map.

Uninstalling leaves the database in place. To remove all local maps, first disable the plugin and close its clients, including any preview. Check the active data location. `BRANCHLINE_DATA_DIR` takes precedence over `plugins/branchline/runtime.local.json`. Remove only `branchline.sqlite` and its matching `-wal`, `-shm` and `-journal` files in that directory. Copies, exports and Codex history are separate.

Trusting the plugin's hooks in Codex enables capture of user messages and final answers in chats where the plugin is enabled. Disable the hooks or the plugin to stop automatic capture. An explicit history sync reads the specified chat and imports user text and final answers. The plugin sends no telemetry.

## Data shared with Codex

New maps start with context enabled. While it is on, the prompt hook sends selected graph content to the current chat. The attachment tool checks the switch and accepts files in the current selection or the prompt hook’s file list for this exact map revision. A revision change invalidates the prior list. Turning the switch off stops the hook from appending graph content. It still provides identifiers, a revision, a prompt count and instructions for the agent to write a public summary. Previously sent content remains in the chat history.

A manual panel attachment can share a selection with another chat. Review the destination before attaching. The panel requests updates when the map changes. If Codex has not confirmed clearing a previous attachment, retry before sending the next message. Treat text from nodes, files and links as user-supplied reference material. Branchline stores URLs as references and attachments as data, up to 1 MB per file. Graph text can include previews of selected text attachments. Reading a full attachment through the tool returns its contents to the agent.

## Offline demo

`Demo.html` runs a sample map in memory with a separate adapter. It does not open the local database, connect to Codex or send messages. Reloading discards changes.

## Local connections

The native plugin communicates with Codex over MCP stdio. The optional browser preview listens on `127.0.0.1`, validates the Host header and any supplied Origin, and requires a per-process token for API requests. Branchline is designed for one OS account. Code running with access to that account's data directory can read its graphs.

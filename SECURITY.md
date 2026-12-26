# Security and privacy

Report a vulnerability privately through GitHub. Include the affected Branchline version, the Codex and operating system versions, the impact, and steps to reproduce with synthetic data. [Report a vulnerability](https://github.com/Bin-H-17/branchline-chat-map/security/advisories/new)

## Local data

Branchline stores graphs, captured messages and attachments in a SQLite database under the installer's data directory. The database and JSON exports are unencrypted. Protect both with operating system access controls and disk encryption as needed. An export includes the graph's messages and attachment bytes.

Trusting the plugin's hooks in Codex enables capture of user messages and final answers in chats where the plugin is enabled. Disable the hooks or the plugin to stop capture. An explicit history sync reads the specified chat and imports user text and final answers. The plugin sends no telemetry.

## Data shared with Codex

Each graph has a context switch. While it is on, the prompt hook sends selected graph content to the current chat. The attachment tool checks the switch and accepts files in the current selection or the prompt hook’s file list for this exact map revision. A revision change invalidates the prior list. Turning the switch off stops future graph input. Previously sent content remains in the chat history.

A manual panel attachment can share a selection with another chat. Review the destination before attaching. Treat text from nodes, files and links as user-supplied reference material. Branchline stores URLs as references and attachments as data, up to 1 MB per file. Graph text can include previews of selected text attachments. Reading a full attachment through the tool returns its contents to the agent.

## Offline demo

`Demo.html` runs a sample map in memory with a separate adapter. It does not open the local database, connect to Codex or send messages. Reloading discards changes.

## Local connections

The native plugin communicates with Codex over MCP stdio. The optional browser preview listens on `127.0.0.1`, validates the Host header and any supplied Origin, and requires a per-process token for API requests. Branchline is designed for one OS account. Code running with access to that account's data directory can read its graphs.

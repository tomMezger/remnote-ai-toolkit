# RemNote AI Toolkit

**[Download for Windows x64](https://github.com/tomMezger/remnote-ai-toolkit/releases/latest/download/RemNote-AI-Toolkit-Windows.zip)** &nbsp;·&nbsp; [Portable ZIP](https://github.com/tomMezger/remnote-ai-toolkit/releases/latest/download/RemNote-AI-Toolkit-Portable.zip) &nbsp;·&nbsp; [Release notes and checksums](https://github.com/tomMezger/remnote-ai-toolkit/releases/latest)

An unofficial local companion for RemNote Desktop. Preview changes to flashcards, move existing Rems in place and verify that card IDs, review history and content stayed intact. Use it from an MCP assistant or the command line.

**Try it in a minute.** Extract either ZIP and open **Sample.html**. The report uses fictional notes and works offline, even without RemNote or an AI account.

![The sample report moves calculation hints below both steps of the answer and shows the card ID and review dates](docs/images/order-preview.jpg)

## What it does

| Task | Example |
| --- | --- |
| Move | Put two answer lines after a specific step, or move an entire question with its children into another document. |
| Inspect markings | Check whether a line is really an Extra Card Detail, an answer, or a same-name tag. |
| Read progress | See each card direction, ID, graded reviews, last review, next due date and available history. |
| Insert | Place a line, detail or new flashcard between existing Rems. Inline LaTeX is supported. |
| Read selectively | Return just the questions, previously reviewed cards or ordering problems in one section. |

The toolkit uses the [RemNote Plugin SDK](https://plugins.remnote.com/). It works alongside the official RemNote MCP server. Keep that server for finding documents and everyday note operations. The toolkit also works on its own if you know the Rem ID.

## Install on Windows

1. **Extract all** files from the Windows ZIP into a permanent folder on your own computer. It includes a Node.js runtime. No development tools or administrator account are needed.
2. Double-click **Toolkit.cmd**. Keep the window open during setup.
3. In **RemNote Desktop**, open **Settings → Plugins → Build → Develop from localhost**. Enter `http://localhost:29161/` and select **Develop**. Review the permission to read, create and modify Rems across the knowledge base.
4. Type the eight characters shown in RemNote into the toolkit window. If the message disappears, use the RemNote command menu and search for **RemNote AI Toolkit: Connection**. Pair only with a bridge you started yourself.
5. When the window reports a connection, type **C** for your assistant configuration. Follow the [assistant guide](docs/assistants.md) for Claude, Codex or Antigravity. Press **Enter** to leave the bridge running.
6. Ask your assistant to **run `rn_status` and report the connected plugin version without reading any notes**. Start with a small test document and read-only access.

**On later starts**, run **Start bridge.cmd** before opening RemNote. To start the bridge at sign-in, press **Win + R**, open `shell:startup` and put a shortcut to **Start bridge.cmd** in that folder. RemNote Desktop must be running with the correct knowledge base open. The browser and mobile apps are outside the tested setup.

**Portable build** &nbsp; Use [Node.js](https://nodejs.org/) 22.16 or newer. In the extracted folder run `node toolkit.mjs setup`, then follow steps 3–6. Use `node toolkit.mjs start` on later starts. Only the Windows desktop setup was tested live.

## What to ask an assistant

> Find my practice document with the official RemNote tools. Use rn_query to return only question IDs and text. Follow every page. Do not edit anything.

> Run rn_preview with action sort and dryRun set to true. Show the proposed changes and explain each skipped case. Do not apply a plan.

Sorting considers direct answer lines and verified details. It keeps answers together and places calculator hints, shortcuts, special cases and other details after them. You can [supply your own prefix groups](docs/usage.md#sort). An ambiguous line leaves the entire question out of the automatic sort.

![An answer that looks like a calculator hint is flagged for manual review and left in place](docs/images/manual-review.jpg)

## How changes work

A preview never writes to RemNote. A normal preview with changes saves a local plan. A dry run returns no executable plan. Review the proposed IDs and order before approving a write. The toolkit checks the starting state again and verifies the result. Keep the plan ID for inspection or undo.

**Changes are not atomic.** Avoid studying, syncing conflicting edits or editing the same section during a change. If a call stops or times out, check `rn_status` and `rn_verify` before doing anything else. Undo requires a recognizable, unchanged state. To undo an insertion, move the new Rem to a separate holding document. No toolkit tool deletes Rems, grades cards or changes scheduling fields directly.

See the [examples and recovery guide](docs/usage.md) and [what was actually tested](docs/validation.md).

## Privacy and requirements

`Assistant ⇄ MCP over stdio ⇄ local bridge ⇄ sandboxed plugin ⇄ RemNote SDK`

The CLI uses the same bridge. It listens on the loopback interface on port 29161. There is no toolkit account, hosted API, analytics or direct database access. RemNote can still sync your notes. Your assistant can send returned content to its own provider. Use the CLI for local-only analysis and keep reports, plan files and pairing credentials private.

Use a trusted computer. Apps running as your user may be able to access the local credentials. The optional `--read-only` argument hides the write tools for that MCP process. It leaves the plugin permissions and CLI unchanged. [Extra Card Detail](https://help.remnote.com/en/articles/6751966-extra-card-detail-powerup) is a RemNote Pro feature. The toolkit does not unlock it.

## Update or remove

- **Update** &nbsp; Finish any pending changes and save plan IDs. Stop the bridge with **S** in **Toolkit.cmd** or `node toolkit.mjs stop`. Extract the new release into a fresh folder. Update any assistant and Startup paths. Start the new bridge, reload RemNote and check `rn_status`. Keep the old folder until the connection works.
- **Remove** &nbsp; Resolve any undo needs first. Disable or remove the plugin in RemNote, remove the `remnote-toolkit` assistant entry and any Startup shortcut, then stop the bridge and delete the extracted folder. Your home folder contains `.remnote-ai-toolkit` with connection credentials and receipts. Removing that folder also removes the ability to verify or undo those plans. Reports are saved separately. Removing the software leaves existing edits in RemNote.

## For developers

[Architecture and build instructions](docs/development.md) · [Change log](CHANGELOG.md) · [MIT license](LICENSE)

Independent project, unaffiliated with RemNote. Third-party components retain their own licenses. Both distributions include notices and the Windows package includes the Node.js license.

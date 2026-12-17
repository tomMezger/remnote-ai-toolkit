# How the toolkit works

The code has three boundaries. The [plugin](../src/plugin) uses the official [Rem](https://plugins.remnote.com/api/classes/Rem) and [Card](https://plugins.remnote.com/api/classes/Card) APIs. The [bridge](../src/server.ts) runs one operation at a time. The [MCP adapter](../src/mcp.ts) and [CLI](../src/main.ts) share query and change logic.

```text
RemNote Desktop
  └─ sandboxed plugin ── paired WebSocket ── local bridge
                                               ├─ authenticated local RPC ← CLI
                                               └─ authenticated local RPC ← MCP stdio ← assistant
```

The bridge serves versioned plugin code on loopback. A code displayed by the plugin identifies the initial pairing offer. Subsequent sessions use fresh nonces and mutual HMAC proofs. A separate local credential protects the command endpoint. Only one plugin can be active. A hash of the built-in Document power-up ID binds receipts to the current knowledge base without requesting account details.

The [manifest](../plugin/manifest.json) requests read, create and modify scope for all Rems. See [SDK permissions](https://plugins.remnote.com/advanced/permissions). Native mode is off. Plugin assets are public on loopback. Browsers cannot issue normal cross-origin RPC calls. Run this only under a trusted OS account. Local software with access to the profile or control over the plugin port is outside the protection of this design.

## Data flow

1. [Read](../src/plugin/read.ts) fetches a tree, checks child membership and gathers the requested card and marker data. The bridge checks row identity, hierarchy and card ownership. Large replies travel as numbered batches of rows.
2. [Queries](../src/query.ts) filter locally, project selected fields and return cursor pages from an in-memory snapshot. This reduces what goes to an assistant. The plugin may still need the whole section.
3. [Classification](../src/domain.ts) keeps effective power-up flags separate from names and applies stable detail priorities. [Ordering](../src/order.ts) works from the right-hand anchor to build steps that move only selected IDs.
4. [Plans](../src/plans.ts) store sibling lists and fingerprints of the affected subtrees. Content includes raw rich text and type, document and practice properties, and unchanged parent and child relationships. Separate fingerprints cover observed markings, tag identities, cards, scheduling data and available review history.
5. [Writes](../src/plugin/write.ts) use `setParent` for existing items. The plugin checks sibling lists before and after each move. New text and markings are set only on new drafts. The bridge journals progress and re-reads the affected branches after the operation.
6. Verify compares the current state to the plan, including known intermediate orders. Undo reverses acknowledged moves, allowing for one lost acknowledgement at interruption. A mismatched fingerprint stops automatic restoration. No background job replays changes.

The default local profile is `~/.remnote-ai-toolkit`. `client.json` contains secrets. The `journal` directory holds IDs, orders, hashes and the proposed text of an insertion until validated. The plugin keeps a pairing secret in RemNote local plugin storage. The bridge holds query snapshots in memory. Treat all of this as private. `RN_TOOLKIT_HOME` selects a separate profile for tests. Never run two bridges on the same port.

## Build and test

Use Node.js 22.16 or later and npm. The Windows release uses Node.js 26.13.1. Dependencies are locked. The SDK ships a prebuilt bundle with embedded libraries, so npm metadata alone cannot describe all shipped code.

```sh
npm ci --ignore-scripts
npm test
npm run build
node dist/toolkit.mjs report --example demo.html
node dist/toolkit.mjs setup
```

Tests use temporary profiles, fake SDK objects, an isolated loopback port and the compiled MCP process. Running `npm test` needs no RemNote installation. Do live validation separately in a disposable document with synthetic cards.

For release archives, run [scripts/package.ps1](../scripts/package.ps1) from the project root on Windows with the [official Node.js Windows x64 ZIP](https://nodejs.org/dist/v26.13.1/). Supply a new output directory.

```powershell
.\scripts\package.ps1 -NodeArchive .\node-v26.13.1-win-x64.zip -OutputDirectory out
```

The script checks the archive and runtime hashes, the executable signature, the license inventory and version consistency. It builds from an explicit file list. Only distribute the two ZIPs and `SHA256SUMS.txt`. Review [the SDK notices](../licenses/remnote-sdk.txt) when upgrading the prebuilt SDK.

## Extend one capability

Add a typed schema to [input.ts](../src/input.ts), implement the smallest necessary SDK call and keep decision logic in a testable module. Expose it through the shared server, then register an MCP tool if needed. Extend the existing mock and transport tests. For any write, test interrupted execution and verification against actual SDK data before enabling it. Keep assistant configuration and real examples outside the repository.

## Related projects

The [official React template](https://github.com/remnoteio/remnote-plugin-template-react) shows a full plugin setup. This project uses a small esbuild entry point for a command-only plugin. [robert7/remnote-mcp-server](https://github.com/robert7/remnote-mcp-server) is worth exploring for broader note automation. [agent-remnote](https://github.com/yoyooyooo/agent-remnote) explores a different local database and queue architecture. The toolkit uses a dedicated SDK adapter so that a preview, targeted in-place move, post-write comparison and recovery share one operation record. No local RemNote database access is required.

# Connect your assistant

Complete [setup](../README.md#install-on-windows) first. Both the assistant's local MCP process and RemNote need access to the same computer and user profile. This is a local **stdio** server. Do not enter the plugin's localhost address as a remote MCP URL.

## Get the paths

Run **Toolkit.cmd** and type **C**. On a portable installation use `node toolkit.mjs setup`, then **C**. The generated JSON contains the absolute paths for this installation. Keep your other MCP servers and merge just the `remnote-toolkit` entry into `mcpServers`.

The examples below use an imaginary folder. Replace both paths with the ones from setup. They start in read-only mode. Remove the last argument `--read-only` only if you want to enable `rn_apply` and `rn_undo` in this client. Setup prints the version with all six tools.

```json
{
  "mcpServers": {
    "remnote-toolkit": {
      "command": "C:\\Tools\\RemNote AI Toolkit\\node.exe",
      "args": ["C:\\Tools\\RemNote AI Toolkit\\toolkit.mjs", "mcp", "--read-only"]
    }
  }
}
```

## Claude Desktop

Open **Settings → Developer → Edit Config**. Merge the JSON entry above, save and fully quit and reopen Claude Desktop when your other work is saved. Check that the local server appears. Some managed environments restrict local servers. See the [MCP desktop setup guide](https://modelcontextprotocol.io/docs/develop/connect-local-servers) and [Claude support](https://support.claude.com/en/articles/10949351-getting-started-with-local-mcp-servers-on-claude-desktop).

## Claude Code

Open a terminal and use the actual paths from setup. User scope makes the tool available across projects. Use the scope that fits your workflow. In an existing installation, check for a server of the same name first.

```powershell
claude mcp add --transport stdio --scope user remnote-toolkit -- "C:\Tools\RemNote AI Toolkit\node.exe" "C:\Tools\RemNote AI Toolkit\toolkit.mjs" mcp --read-only
claude mcp get remnote-toolkit
```

Check `/mcp` in a new session. [Claude Code MCP documentation](https://code.claude.com/docs/en/mcp)

## Codex

Add a single table to `~/.codex/config.toml`, or edit the existing table if you are upgrading. Single quotes keep Windows backslashes literal.

```toml
[mcp_servers.remnote-toolkit]
command = 'C:\Tools\RemNote AI Toolkit\node.exe'
args = ['C:\Tools\RemNote AI Toolkit\toolkit.mjs', 'mcp', '--read-only']
startup_timeout_sec = 30
tool_timeout_sec = 600
```

Start a fresh session. Check the MCP list or run `codex mcp get remnote-toolkit`. [Codex MCP documentation](https://developers.openai.com/codex/mcp/)

## Antigravity

Use the MCP manager's raw configuration editor or merge the JSON entry into `~/.gemini/config/mcp_config.json`. Refresh the server list or open a fresh session. In the CLI, `/mcp` shows server status. [Antigravity MCP documentation](https://antigravity.google/docs/mcp/)

## Verify a real connection

A listed server only confirms configuration. Ask the assistant to **call** `rn_status`. A good response has `connected: true`, `busy: false` and a matching plugin version. Then ask for `rn_query` on one known test Rem with `scope: "self"`, `view: "rows"` and `fields: ["id","text"]`. Check the returned text against RemNote.

For read-only sessions, the client should list `rn_status`, `rn_query`, `rn_preview` and `rn_verify`. Plans made there are dry runs even if the request omits `dryRun`. Each MCP process has its own mode. Other configured tools, the CLI and the underlying plugin keep their own permissions.

## Troubleshooting

| Symptom | Check |
| --- | --- |
| Bridge unreachable | Run **Start bridge.cmd**. Check the path and run the bridge and assistant under the same OS user. Use `node toolkit.mjs serve` in the extracted folder for startup diagnostics if the bridge is stopped. |
| Connected is false | Open the desktop knowledge base, then the command **RemNote AI Toolkit: Connection**. If the bridge was down when RemNote opened, toggle the plugin off and on in Settings → Plugins. Close duplicate plugin sessions. |
| Pairing expired or no longer recognized | Choose **RemNote AI Toolkit: Show new pairing code**, then enter the new code in setup. Do not paste it into a chat. |
| Plugin version mismatch | Stop the old bridge, run the new release and reload the plugin in RemNote. Check both versions again. |
| Busy or timed out | Wait until `rn_status` is idle. [Verify the plan](usage.md#verify-and-recover) before any new write. A timeout does not imply a rollback. |
| Only some rows appear | Use the returned cursor until it is null, or use the CLI with `--all`. Check the selected root, scope and view. |
| Permission or feature unavailable | Check the plugin permissions, app version and subscription for the specific RemNote feature. Avoid changing permissions unrelated to this plugin. |

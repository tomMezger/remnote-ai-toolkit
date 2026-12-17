# Queries, changes and recovery

Use a test document first. All IDs here are placeholders. Get the raw Rem ID from a copied Rem link or the official RemNote tools. A **Rem** is one outline item. Its **cards** have separate IDs, for example one for each direction. Moves and query roots take Rem IDs.

## Command line

These PowerShell examples run in the extracted Windows folder. For the portable ZIP use `node` instead of `.\node.exe`. Pipe JSON to `-`, pass a UTF-8 file as `@filename.json`, or supply a single JSON argument. Use UTF-8 for non-ASCII input.

```powershell
$OutputEncoding = [System.Text.UTF8Encoding]::new($false)
.\node.exe toolkit.mjs status
'{"root":"SECTION","fields":["id","text","study"]}' | .\node.exe toolkit.mjs query - --all
.\node.exe toolkit.mjs report SECTION preview.html
```

`report` creates a new, private, static HTML file. The report shows proposed orders and skipped questions under the default rules. Open the file locally. Its contents can include notes, IDs and review dates. `report --example sample-copy.html` generates a fictional example offline.

The same JSON works in MCP. The tool names below map to CLI commands by dropping `rn_`. Replace placeholders before use.

## Read a section

`rn_query` defaults to all Rems with cards in the selected tree and returns only ID and text. To narrow the work, choose a section as `root`. Each line below is a separate request.

```jsonl
{"root":"SECTION","view":"questions","study":"reviewed","fields":["id","text","cards"]}
{"root":"SECTION","view":"prompts","fields":["id","text","basis"]}
{"root":"QUESTION","scope":"children","view":"rows","fields":["id","text","marks"]}
{"root":"SECTION","view":"rows","mark":"extra","fields":["parent","id","text"]}
{"root":"SECTION","view":"rows","tag":"Lab","fields":["id","text","tags"]}
{"root":"QUESTION","scope":"self","view":"rows","fields":["id","history"]}
{"root":"SECTION","view":"issues","fields":["id","text","order"]}
```

- **Scope** &nbsp; `tree` includes the root. `self` includes just the requested Rem. `children` returns its direct children. Order and prompt checks may inspect descendants locally even when the response is narrowed.
- **View** &nbsp; `questions` requires at least one SDK card. `prompts` also finds parents of marked answer rows. `basis` distinguishes `card` and `answer-lines-only`. These are structural signals and may include a heading. `issues` shows proposed changes and skipped cases. `rows` includes ordinary Rems.
- **Filters** &nbsp; Combine `contains` for a case-insensitive front-text match, `tag` for a direct tag name or ID, `study` and `mark`. Mark filters are `answer`, `extra`, `legacy`, `list`, `disabled`, `multipleChoice`, `typeAnswer` and `autoSort`. Filtering applies to each returned row. Use `rows` to find details on answers.
- **Fields** &nbsp; `id`, `parent`, `children`, `text`, `back`, `path`, `document`, `direction`, `type`, `tags`, `marks`, `study`, `cards`, `history`, `order`, `signature`, `basis`. Paths start within the selected snapshot. Text is a rendering, with placeholders for media. Unsupported rich text can set `partialText`. The signature hashes raw front, back and type.
- **Pages** &nbsp; Responses contain `scanned`, `total`, `offset`, `rows` and `cursor`. The default request is 50 rows, at most 500, with smaller pages for long text. Send only `{"cursor":"RETURNED_UUID"}` and optionally `limit` until the cursor is null. Check the combined count against `total`. A snapshot expires after 15 minutes or a bridge restart. Start a new query after edits. The CLI's `--all` checks and combines pages locally.

### Understand study data

`cards` gives per-card summaries. `history` adds available events with timestamps and scores. Times are UTC. `reviewed` means at least one recorded grade, including cram reviews, across the available history of a card. It does not measure mastery. The toolkit counts scores 0, 0.5, 1 and 1.5 as grades. It preserves other events separately and reports the last visible reset.

The `study` filter is `reviewed` if all directions have grades, `mixed` if only some do, `new` if all appear unreviewed, and `unknown` if there is insufficient evidence. RemNote may omit history. When the due and creation timestamps match and there is no last repetition or wrong streak, `inferredFromInitialSchedule` explains the estimate. A missing count stays null. Check `incomplete` and individual event dates when precision matters.

## Preview a change

`rn_preview` never edits RemNote. Set `dryRun: true` for a non-executable preview. When you need a saved plan, omit that flag or set it to false in a write-capable session. If no changes are needed, `plan` is null. MCP defaults to compact output. Use `compact: false` to compare full `before` and `after` lists. Movement indices describe successive steps. Use the final lists to see where each item will end up.

### Sort

```json
{"action":"sort","root":"SECTION","ids":["QUESTION_A","QUESTION_B"],"dryRun":true,"compact":false}
```

Omit `ids` to check every Rem with cards under the root. Only verified details move. Answer order and the order inside each detail group stay stable. Children travel with their parent. Default groups are 🧮 calculator, ⏱ or ⏲ shortcut, special cases and fallbacks, then other details. See [the literal defaults](../src/domain.ts) for the exact labels.

Use `groups` to replace the prefix rules. The longest matching prefix wins, after case and Unicode normalization. Unmatched details come last. An empty array keeps all details in one group.

```json
{"action":"sort","root":"QUESTION","groups":[["Hint","Tip"],["Example"],["Exception"]],"dryRun":true}
```

The sorter skips uncertain questions, including conflicting markers, unclassified children, same-name tags, nested questions, incomplete text and special answer types. It never infers a working detail from a name or emoji alone. A question with no applicable answer structure is counted as `notApplicable`.

### Move

```json
{"action":"move","ids":["LINE_A","LINE_B"],"parent":"QUESTION","position":{"after":"STEP"},"dryRun":true}
```

Choose siblings from one source parent in the desired order. The destination can be another question or document. To move entire cards use the question Rem IDs. Use `"first"`, `"last"`, `{"before":"ANCHOR"}`, `{"after":"ANCHOR"}` or `{"index":2}` for the third slot after removing the moving items. An anchor must stay in the destination.

### Insert

```jsonl
{"action":"insert","parent":"QUESTION","position":{"before":"LAST_STEP"},"entry":{"kind":"answer","text":"Divide by $r$."},"dryRun":true}
{"action":"insert","parent":"DOC","position":{"after":"QUESTION"},"entry":{"kind":"card","text":"Unit of force?","back":"Newton","tags":["TAG_ID"]},"dryRun":true}
{"action":"insert","parent":"DOC","position":"last","entry":{"kind":"multiline","text":"Speed?","answers":[{"text":"Divide distance by time."},{"text":"Use consistent units.","detail":true}]},"dryRun":true}
```

Use `line` for plain text, `answer` or `detail` under an existing question, `card` for a forward card, `both` for both directions, or `multiline` for a question with answer rows. Supply `back` only for `card` and `both`. Use direct, regular tag IDs. Text fields are single lines with optional inline `$...$` math. Other Markdown and tag syntax are treated as text. Use explicit entry types and tags.

## Verify and recover

Save the returned plan UUID. To authorize a reviewed plan, pass `{"plan":"PLAN_UUID"}` to `rn_apply`. Use that same input for `rn_verify`. Add `"verbose":true` to verification to inspect current sibling lists. Keep other edits and study sessions out of the selected branches until verification is complete.

| Result | Action |
| --- | --- |
| `state=applied` and `intact=true` | The target order and tracked data match. Reapplying a confirmed plan only verifies it. |
| `state=original` and `intact=true` | The source order matches. Check `phase` to distinguish preview, interruption and restoration. |
| `state=partial` and `intact=true` | A known prefix of steps was found. Verify again when idle. Use undo if the receipt and actual progress agree. |
| `diverged`, `intact=false`, or a verification error | Stop. Inspect `problems`, the affected Rems and the receipt. Do not retry blindly or remove the journal. |

For a move or sort, `rn_undo` takes `{"plan":"PLAN_UUID"}`. For an insertion, use `{"plan":"PLAN_UUID","park":"HOLDING_DOC"}` with a separate document outside the original parent. Verify `state=original` and `intact=true` after undo. A new review, unrelated change inside a tracked subtree or unknown insertion outcome may prevent automated recovery. A failed insertion can leave a draft or partially populated Rem. Inspect it manually before deciding what to keep.

CLI equivalents are `node toolkit.mjs apply PLAN_UUID`, `node toolkit.mjs verify PLAN_UUID` and `node toolkit.mjs undo PLAN_UUID`. Keep the receipt and use the same local profile and knowledge base. Receipts hold comparisons and order records. Keep a separate backup for note contents.

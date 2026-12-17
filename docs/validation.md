# Validation and limits

## Live checks for version 1.0.0

Tested with RemNote Desktop 1.30.9 on Windows x64. All write trials used a separate document containing only synthetic notes. These checks cover a specific desktop build and sample data. They cannot guarantee the behavior of future RemNote releases, sync conflicts or every card type.

| Check | Observation |
| --- | --- |
| Same-parent move | The SDK counted the destination gap before removing the moving item. An initial downward test detected a mismatch. After correcting the index, moving up, down and to the end produced the expected lists. |
| Multiple siblings and nested math | A group moved in the requested order. A line containing LaTeX kept its child. Undo restored the original hierarchy. |
| Whole questions | Questions moved within a document and between documents. Two synthetic cards with a recorded practice grade retained their card IDs, directions and observable review data. |
| Details and tags | A normal tag appeared by ID and name. In the tested queue, a legacy same-name power-up still behaved as an answer. A real detail was excluded from the graded answer items and returned true for `hasPowerup('x')`. |
| Sort | A six-step test moved verified details and left two ambiguous cases out. Reapplying the same receipt made no additional changes. A fresh preview proposed zero further moves. Repeated undo matched the original state. |
| Insertion | Tested a tagged line, inline math, an answer between two answers, a detail, forward and two-way cards, and a multiline question with a detail. Card generation could lag the SDK acknowledgement. The toolkit now re-reads the same ID before judging the result. Undo parked created Rems in another document. |
| Interrupted operation | Stopped the bridge during a six-step sort. Four steps had been journaled and five had reached RemNote. Verification recognized the partial order, a blind retry was rejected, and undo restored the original data. |
| Invalid requests | Stale previews, cycles, moving anchors and invalid positions were rejected. |
| Large reads | Compared a complete multi-page outline with an independent read through RemNote's official tools. The IDs and ordered child lists matched. |
| Clients | Claude Code, Codex app server and Antigravity CLI each called the local MCP tools to check status and read a synthetic question. Claude Desktop is a separate configuration path. |

## Interpretation

- A move uses the SDK's `setParent` on existing Rems. The toolkit checks the data the SDK exposes. It cannot restore review history or make an atomic transaction. Keep a current backup and avoid editing or reviewing affected notes while a change is running.
- The [Extra Card Detail feature](https://help.remnote.com/en/articles/6751966-extra-card-detail-powerup) is distinct from a tag with identical text. A direct same-name tag triggers a review flag even if its name looks correct. The effective flag comes from the built-in power-up. The sorter does not repair ambiguous tags.
- An omitted history is different from an empty history. The toolkit reports uncertainty and labels initial-schedule inference. A recorded practice grade is evidence of prior study, including practice outside normal scheduling. A full multi-year review cycle was not simulated.
- The sorter works on direct children of actual card Rems. It leaves unsupported or ambiguous outlines alone. An explicit move has different semantics and can change what belongs to a card. Always inspect the target.
- Each SDK snapshot must fit in memory. A single plugin request can time out after three minutes, and individual WebSocket messages must fit within 64 MiB. Use a smaller subtree for very large collections. A failed operation may have already written one or more changes.
- RemNote Desktop is the live target. The browser build did not complete the localhost setup in testing. No mobile or cross-platform compatibility is claimed.

## Repeat the checks

Run `npm test` for the automated suite. To check a new RemNote version, create two temporary documents with synthetic notes. Include one nested answer, a regular tag, a real detail and a same-name tag. Review a synthetic card, capture the IDs and history, preview a move, apply it, verify and undo. Compare the full result with the original. Check the actual practice queue as well as the API. Use only a disposable test profile for an intentional interruption.

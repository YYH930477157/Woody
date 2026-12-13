# Project memory and codebase memory

Open **Memory** in a project's desktop explorer to create, search, edit or import notes.
Local search works without a model or database. In a workspace chat using `aionrs`,
**Distill now** asks the conversation's model for durable notes. Automatic distillation
waits for five quiet minutes and skips team, scheduled and channel conversations.

## Changing a requirement

Open **Memory → Versions and changes** on a note. The panel shows its current text,
suggestions, source conversation when available, reasons for changes, and earlier
versions with the same audience. Click an active note's name to edit it directly.

| Example in a project chat                 | Expected behavior after distillation                                                      |
| ----------------------------------------- | ----------------------------------------------------------------------------------------- |
| “Set the freeze period to 15 minutes.”    | The model can create a project note at V1.                                                |
| “Change the freeze period to 30 minutes.” | An explicit update to the same untouched, automatically created note replaces V1 with V2. |
| “What if we change it to 60 minutes?”     | If the model proposes a change, it waits for review. V2 stays active.                     |
| Accept the 60-minute suggestion           | V3 becomes current. Rejecting instead leaves V2 in place.                                 |
| Restore V1 after accepting V3             | V4 uses the 15-minute rule. The original three versions remain in history.                |

The conversation model identifies the note by file and returns the full proposed
text. Woody checks an exact quote against the most recent visible user text
in the last 30 messages, excluding appended memory blocks. Automatic changes
also require explicit wording, a complete source note and an unchanged file hash.
The wording checks cover common Chinese and English expressions. The model may miss
a change or select the wrong note. Inspect the panel for important decisions.
Manual edits, imports, restorations and approvals are protected from automatic
replacement. Give requirements for different platforms distinct names.

Suggestions for an existing note apply only to the file hash that was reviewed.
An edit supersedes outstanding suggestions. A draft for a new note stays out of
automatic recall until accepted. **Retire note** withdraws a requirement while
keeping it available for inspection. Restoring an earlier version retains the
current audience and expiration date. An expired note needs a new validity period
to become active again.

Ordinary requests use the current version. A question about a specific note's
change history can include up to five earlier versions labelled for reference
within the message budget. This does not acknowledge an outstanding update.
Earlier chat messages already visible to a model remain in its context.

For shared notes the panel lists conversations that acknowledged an older version,
along with related modules and experts from the current code graph. A running
indicator describes the conversation's runtime. It cannot establish what the
agent is working on. Open recipients receive a change notice. With automatic
recall enabled, the next regular send prioritizes the latest text or a withdrawal
notice. This does not interrupt a running task. A failed send leaves the update
outstanding.

## Enable semantic recall

1. Start a local Qdrant instance. This PowerShell example binds the HTTP port to
   loopback and keeps data in a Docker volume across restarts.

   ```powershell
   docker run -d --name woody-memory --restart unless-stopped -p 127.0.0.1:6333:6333 -v woody-memory-data:/qdrant/storage qdrant/qdrant:v1.18.0
   Invoke-RestMethod http://127.0.0.1:6333/healthz
   ```

   For an existing `woody-memory` container use `docker start woody-memory`.
   `docker stop woody-memory` stops the service and preserves its volume.

2. Choose an embedding model in the Workbench document library. The endpoint must
   support the OpenAI embeddings request format. To override it, set both the URL
   and model in the environment of the desktop process before starting Woody.
3. In **Memory**, enable **Semantic recall (Mem0 + Qdrant)** and wait for the ready
   status. Use **Sync index** after editing Markdown externally, changing models
   or restoring a service. A useful smoke test is a note about `UART` followed
   by a search for `串口` using a multilingual model.

| Desktop environment variable  | Behavior                                                       |
| ----------------------------- | -------------------------------------------------------------- |
| `AION_MEMORY_QDRANT_URL`      | Defaults to `http://127.0.0.1:6333`                            |
| `AION_MEMORY_QDRANT_KEY`      | Optional Qdrant API key                                        |
| `AION_MEMORY_EMBEDDING_URL`   | Embedding API base, e.g. `http://127.0.0.1:8080/v1`            |
| `AION_MEMORY_EMBEDDING_MODEL` | Model identifier served by that endpoint                       |
| `AION_MEMORY_EMBEDDING_KEY`   | Optional key for the overridden embedding endpoint             |
| `AIONRS_MEMORY_DIR`           | Overrides the base directory for both current and legacy files |

Semantic recall defaults to off. The switch applies to all projects in this desktop
profile. When enabled, note titles, descriptions, bodies and search or chat queries
go to the selected embedding provider. Qdrant stores note text, metadata and vectors,
including notes restricted to a conversation. Scope controls which notes are
recalled. It does not create separate database credentials. Disabling semantic
recall stops new lookups and syncs. It leaves previously indexed records in place.

## Storage, migration and recovery

The Electron main process owns the files, SDK clients and configuration. The renderer
uses the [memory bridge](../../packages/desktop/src/process/bridge/memoryBridge.ts).
The desktop profile's `memory/state.json` stores settings and distillation timestamps.

- **Open folder** shows the active directory under
  `<appData>/aionrs/woody-projects/<project-id>/memory`. The ID is a SHA-256 hash of
  the resolved workspace path, lowercased on Windows. Moving a checkout changes the ID.
- Earlier `projects/<sanitized-workspace>/memory` folders can be shared by unrelated
  paths. Review the names in the panel, then import single notes or use Import all.
  Import copies a snapshot and leaves the original in place. The separate AionCore
  backend can still use the old directory. Subsequent changes do not mirror between them.
- Individual Markdown files are authoritative. `MEMORY.md` lists them. Writes are
  queued per project. An edit saves the previous revision under `.history` and
  replaces the file atomically. On conflict, reopen the note to review the current
  content. Deletion moves the active file to the recycle bin. History is retained.
- `woodyVersion` in the Markdown header carries the note identity and revision.
  `.versions.sqlite` in the same project folder stores snapshots, suggestions,
  rejected-message identifiers and delivery records. Include it and `.history`
  in backups. An older unversioned note becomes V1 on its first edit. External
  edits that preserve the header are grouped into one revision until the next
  save in Woody. Removing the header or renaming the file can break the history link.
- Automatic updates require an intact distillation checksum and the revision seen
  when the hidden turn began. Manually edited or imported notes are protected.

## How a note reaches a chat

1. A normal project chat uses project notes and notes for that conversation. A team
   send uses explicitly shared notes and notes for the current agent conversation.
   An agent's scope is its conversation ID and does not follow it to another chat.
2. [Code bindings](../../packages/desktop/src/process/services/memory/bindings.ts)
   match up to 16 comma-separated module IDs, expert IDs, functions or relative
   paths. A current architecture graph expands matches within a module. For
   example, linking `src/uart.c` can match a question mentioning `readPacket`
   if that module lists both. Missing files or modification times newer than the
   note pause automatic recall. Review the note and save it to resume.
3. A change to the code index mode, library exclusion or included/excluded paths
   invalidates the previous scan. Rebuild **Codebase memory** before querying
   the architecture or using MCP again. Indexes built before scope fingerprints
   keep answering queries; the panel suggests a rebuild, and the next scope
   change marks them stale. Worker count changes alone preserve the index.
4. [Search](../../packages/desktop/src/process/services/memory/search.ts) combines
   BM25, code matches, manual preferences and optional semantic ranks. Mem0 OSS
   uses `infer: false` because AionCore already distilled the note. The collection
   depends on the endpoint and model. Results must match the current project's
   ID, file and local revision. A missing model, an offline database or a semantic
   lookup exceeding 1.2 seconds leaves local retrieval available.
5. Automatic recall skips expired and stale notes, removes repeated text and fits
   up to three notes into a message-dependent budget. A successful send confirms
   the included versions for that conversation in the running app. A failed send
   can retry. Expired notes remain available in panel search.

## Integration checks

The optional SDK test runs against a disposable Qdrant instance. It serves
deterministic embeddings on loopback and checks persistence across clients,
workspace isolation, revision changes and deletion. It skips when
`AION_MEMORY_TEST_QDRANT` is unset. Run these commands in PowerShell from the
repository root, waiting for the health check to succeed before running Vitest.

```powershell
docker run --rm -d --name woody-memory-test -p 127.0.0.1:65132:6333 qdrant/qdrant:v1.18.0
$env:AION_MEMORY_TEST_QDRANT = 'http://127.0.0.1:65132'
Invoke-RestMethod "$env:AION_MEMORY_TEST_QDRANT/healthz"
bun run test tests/unit/process/services/memory tests/unit/codebaseMemory tests/unit/chat/sessionMarkers.test.ts
bun run test --maxWorkers=10 --testTimeout=45000
Remove-Item Env:AION_MEMORY_TEST_QDRANT
docker stop woody-memory-test
```

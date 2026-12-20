# Codex protocol reference

Checked on 2026-12-12 against the public `openai/codex` main commit
[`640a5d9e2442628656617620ff45059c2c2aacc2`](https://github.com/openai/codex/commit/640a5d9e2442628656617620ff45059c2c2aacc2).
This is a pinned reference, not a claim that every desktop build uses this commit.

## Observed upstream behavior

- [`core/src/client.rs`](https://github.com/openai/codex/blob/640a5d9e2442628656617620ff45059c2c2aacc2/codex-rs/core/src/client.rs#L1851): `get_incremental_items` compares the previous input plus returned output with the new input. Compatible continuations send the remaining items and a response reference. Prewarm uses `generate=false`.
- The same file retains completed output items for continuation state. A wire delta is not a full conversation, and failed/incomplete output must not silently become a successful continuation.
- [`app-server/README.md`](https://github.com/openai/codex/blob/640a5d9e2442628656617620ff45059c2c2aacc2/codex-rs/app-server/README.md): application events are distinct from raw model transport; replay can be partial. Viewer uses app-server to run tasks and the proxy to observe the model transport. It does not present application events as wire requests.

## Viewer behavior

- The web workspace starts one [Codex app-server](https://developers.openai.com/codex/app-server/) lazily via stdio. It calls `initialize` / `initialized` once, `thread/start` for a new chat and `turn/start` for each new input. Only an unloaded thread needs `thread/resume`. A restart or inference route change invalidates the loaded-thread cache. Stop sends `turn/interrupt`. No prompt replay, viewer-driven compaction or automatic retry of an uncertain submission.
- Viewer allows one task at a time. Command and file-change approvals require an explicit decision; unsupported server requests return an RPC error. Use `--runner exec` for the legacy one-process-per-turn path. The native terminal entry point is unchanged.
- Check `/api/status` → `app_server` for process liveness, PID and loaded threads. A Viewer run tracks one turn, not a process. On a shared socket each `response.create` gets its own run binding; later frames use the matching request, not the most recent user submission.
- The proxy's HTTP and WS paths preserve payload bytes. Responses WS is no longer converted to an HTTP/SSE bridge. Native-terminal connection commands use process-local overrides, not edits to the user's global config; existing desktop processes are not automatically intercepted.
- The default view is the captured context snapshot before the selected request. Raw wire payload remains independently available. `--max-events` is a soft budget: stream deltas and auxiliary events are evicted before context evidence, and context evidence can exceed the budget. CLI capture checkpoints survive restarts; old eviction and payload truncation are never claimed repaired. Capture byte limits do not truncate forwarded data.

- **Sent input:** the exact input in the selected captured request. Raw JSON is never rewritten.
- **Linked context:** evidence from explicitly referenced, earlier responses: ancestor input, captured ancestor output, and the current delta. Every item retains its original request and field path. No adjacent-request concatenation without a response reference.
- Top-level instructions/tools in the active view come only from the selected request, never accumulated from ancestors. Historical declarations remain audit evidence in JSON. Linked entries and character counts are not effective-context token accounting.
- **Tool execution:** model-issued calls are paired with later input results by explicit `call_id`, within an explicitly identified native thread (or one viewer run if thread metadata is absent). Replayed results stay visible; absence is not success. Definitions are separate from execution.
- Transport IDs separate concurrent connections. Missing, ambiguous, truncated or unsuccessful ancestry produces warnings rather than invented history. Full resends start a new visible baseline.
- Reasoning/compaction items are retained as opaque protocol evidence. Viewer does not decrypt them or emulate server-side compaction, hidden instructions, item-reference resolution, or context updates.

`get_incremental_items` was rechecked at the pinned source on 2026-12-13: continuation requires the previous input plus returned output to remain a prefix of the new input. Shortened/changed input falls back to a full request. Viewer follows that explicit reference, not adjacent request order. A post-compaction full request becomes the new baseline; its next delta extends only that baseline. Same-thread request navigation spans viewer runs, but ancestry crosses runs only with an explicit matching `previous_response_id`. The independent `conversation.requests` audit ledger never changes `context.input`, never imports later requests, and preserves earlier baselines for inspection only.

Regression coverage lives in `test/context-chain.test.js`; fixtures are synthetic and contain no captured credentials or user prompts.

## Runtime-matched verification (2026-12-13)

The follow-up [five-pass verification report](context-verification.md) covers the
eight-generation PDF example, temporal snapshot fixes, real CLI auto-compaction,
WebSocket persistence, compressed HTTP capture and five browser interaction passes.

[`client.rs::map_response_events`](https://github.com/openai/codex/blob/rust-v0.169.1/codex-rs/core/src/client.rs#L2699)
collects `OutputItemDone` in arrival order for continuation. The terminal response
is separate evidence; merging it again duplicates anonymous items or imports
items the native continuation did not consume. Viewer snapshots ancestry when
each request arrives, not after future responses have altered the ledger.

[`client.rs::responses_request_compression`](https://github.com/openai/codex/blob/rust-v0.169.1/codex-rs/core/src/client.rs#L1855)
can select Zstd for Codex-backend HTTP traffic. Viewer preserves the original
compressed bytes as `body_base64`, labels decoded `body_text` explicitly and parses
it for observation only. gzip, Brotli and deflate are also supported. Decoding is
bounded by `--proxy-max-json`; errors are surfaced rather than parsed as empty input.
See the [Node zlib API](https://nodejs.org/api/zlib.html) for runtime encoding support.

The inspected local rollout reports CLI `0.169.1`. The corresponding public
[`rust-v0.169.1` client](https://github.com/openai/codex/blob/rust-v0.169.1/codex-rs/core/src/client.rs#L1598)
was checked in addition to the pinned main reference above. This matches a reported version, not a verified binary commit.
The client compares previous input plus returned items with the next input, ignoring internal message metadata during prefix comparison. A changed or shortened input is not an incremental continuation.
[`compact.rs`](https://github.com/openai/codex/blob/rust-v0.169.1/codex-rs/core/src/compact.rs#L423)
replaces history with the new compacted window; viewer does not append discarded history to the next full input.

- Request navigation distinguishes all captured wire requests, generation attempts and `generate=false` prewarm. Retries count as attempts, not successful model answers. Native turn IDs are displayed only when present in captured metadata.
- Raw frame selection matches its derived request by source ID. Response selection stays on the same run and transport connection, rather than the nearest globally preceding request. Explicit request selection pins the view; reading JSON does not disable live follow.
- The default `codex-viewer.context.v2` export is a **before-selected-request** snapshot. Full input appears once under `context`; selected request parameters are retained. `transport.previous_response_id` is evidence, not an instruction to replay the expanded input. `selection` reports the exact call and whether later generation attempts exist.
- Original requests and outputs remain in a separate v1 audit download. A raw-scope export is still the unmodified captured request body. Neither export changes native traffic.
- Wire payloads and native rollout records are different representations. In the inspected PDF run, item IDs, ordering, message/tool content and image bytes matched for all five generation snapshots (7, 10, 12, 14, 16 input items). Differences were internal message metadata, response metadata and an image `detail` field omitted on the wire. Viewer preserves wire evidence rather than copying rollout-only fields or claiming byte equality to internal history.
- The run contained six wire requests: one prewarm plus five generation attempts, with four tool calls and four results. The supplied first-call export correctly had seven inputs, but the old UI/export did not make the selected point in time clear. No later output is now presented as input to that earlier call.

Private captures are not test fixtures or package assets. Regression tests use synthetic data in `test/context-selection.test.js`, `test/context-export.test.js` and `test/context-ui.test.js`. The optional isolated Chrome suite runs with `I18N_PLAYWRIGHT_PATH` pointing to an installed Playwright module; it exercises the actual app, streaming contrast in both themes, raw/snapshot exports and live/pinned selection without starting a real Codex task.

## Harness design references

- [`exec/src/exec_events.rs`](https://github.com/openai/codex/blob/main/codex-rs/exec/src/exec_events.rs) (main, read 2026-12-12): the JSONL contract separates `thread.started`, `turn.started/completed/failed`, and item lifecycle events. A turn encompasses processing a user prompt, not one model response. `item.completed` is terminal, not necessarily successful. This reference was read on main; it is not pinned to the commit above.
- [`core/src/context_manager/history.rs`](https://github.com/openai/codex/blob/640a5d9e2442628656617620ff45059c2c2aacc2/codex-rs/core/src/context_manager/history.rs#L121): history retains protocol item envelopes in order. This is distinct from the request projection and transport delta, not one viewer-generated conversation string.
- [`protocol/src/user_input.rs`](https://github.com/openai/codex/blob/640a5d9e2442628656617620ff45059c2c2aacc2/codex-rs/protocol/src/user_input.rs#L15) and [`exec/src/cli.rs`](https://github.com/openai/codex/blob/640a5d9e2442628656617620ff45059c2c2aacc2/codex-rs/exec/src/cli.rs): native input and CLI image options do not provide a generic PDF CLI attachment flag. Do not invent a `--file` or treat PDFs as `--image`.

The Harness view presents observed CLI boundaries and execution items separately from model call/result pairing. The adapter normalizes acknowledged thread IDs into `thread.started` events. When `source: app-server` and `reused: true`, this is a binding to a loaded thread, not a new thread RPC. In exec mode the CLI emits this event directly. Repeated IDs identify related viewer runs, but do not authorize merging their request histories. Raw traffic lacks a guaranteed native thread/turn association, especially with concurrent agents. Missing boundaries remain unknown. A request without `previous_response_id` is labeled "no continuation reference", not "complete context".

Source references explain the design; they do not establish what happened in a particular capture. Tests: `test/harness-evidence.test.js`.

## Native context-window observation

References read on 2026-12-12 (main, not the pinned reference above):

- [`tui/src/token_usage.rs`](https://github.com/openai/codex/blob/main/codex-rs/tui/src/token_usage.rs): latest context usage is distinct from cumulative session usage. The native TUI may normalize percentages against its baseline; viewer shows the raw reported token ratio instead.
- [`core/src/session/mod.rs`](https://github.com/openai/codex/blob/main/codex-rs/core/src/session/mod.rs): native token-count information and model context-window metadata.
- [`protocol/src/models.rs`](https://github.com/openai/codex/blob/main/codex-rs/protocol/src/models.rs): reasoning, compaction and configuration/control items are not ordinary chat messages. Viewer retains their original JSON without simulating their server-side effects.

The composer prefers `thread/tokenUsage/updated` (`tokenUsage.last.totalTokens / tokenUsage.modelContextWindow`) for the active thread and turn. Rollout fallback uses `last_token_usage.total_tokens / model_context_window` and requires a matching turn ID for app-server runs. The backend validates the UUID and rollout session ID, reads a bounded tail, and emits a separate `native.context` observation. Only the current runner's native thread can be queried; unrelated sessions and conversation text are not returned. Rollouts are never modified. If metadata is absent, the fallback is the latest captured model response's usage and a locally cached model window, explicitly labeled as an estimate. Missing values stay unknown. `turn.completed` totals and character counts are never used as current context occupancy.

The value is the latest reported snapshot, not a prediction of unsent text or pending attachments. Native compaction can reduce it. Cache limits can differ from the native effective window; native metadata wins. Large/incomplete rollout lines or omitted metadata may leave the snapshot unavailable. Tests: `test/context-window.test.js` and the native metadata route assertions in `test/native-runner.test.js`.

## Local files and PDFs

Viewer stores uploaded bytes locally, preserves the extension, and appends a visible file-path manifest to the **current** user prompt. Images use native `localImage` input (`--image` in exec mode) instead. This is a viewer input adapter, not an upstream upload-to-model API. The resolved prompt is retained in `session.request.resolved_task` for inspection; the proxy never rewrites the model request.

"Saved" means bytes reached local storage, not that Codex parsed the document. PDF text extraction, scanned-page OCR, encryption handling, and sandbox permissions remain capabilities of the actual Codex tools/environment. Viewer does not silently inject extracted pages or claim the entire PDF entered model context. Inspect CLI tool results and actual model input to establish what was read.

Uploads accept up to 20 files / 20 MB per batch. Failed or pending attachments block submission; missing/unreadable local paths are rejected before starting a run. Stored files are private to the current OS user. Batch matching, byte fidelity for a 4.3 MB PDF, and delivery to a fixture CLI are covered by `test/attachment-state.test.js` and `test/pdf-upload.test.js`; the fixture is not an end-to-end model comprehension test.

Attachment-only submissions use the selected native runner. Draft text and attachments are consumed only after the server accepts the task; rejected submissions retain them. Legacy display-only chats offer an explicit backup-and-start action instead of an invisible rejection or synthetic history replay. The chat displays captured native command/MCP results and links to the model tool trace. A missing PDF utility, tool failure or unsupported document remains a real Codex result, not a viewer upload-success claim. Viewer neither installs PDF tools nor extracts document text itself.

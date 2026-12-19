# Context fidelity verification

Verified on 2026-12-13 against the installed Codex CLI reporting `0.169.1`.
Source references are in [upstream compatibility](upstream-compatibility.md).
This record distinguishes observed evidence, synthetic tests and native execution.
It is not a claim about inaccessible server state or every future protocol version.

Initial integrated run: **239 tests passed, 0 failed, 0 skipped**, with the browser,
private replay and both native-CLI scenarios enabled. `git diff --check` passed.
The npm dry-run included 62 files and no private captures, checkpoints or tests;
no package was published. The local service was gracefully restarted on its existing
ports, and all 3,000 retained events were compared before/after with exact equality.

## Image-send follow-up

After the desktop update, the installed CLI reports `0.177.3`. The image-send
regression was reproduced in its real argument parser: variadic `--image`
consumed the prompt, and the runner exited before making a model request.
Generated commands now put all options before `--` and positional arguments after
it. Plain startup diagnostics are retained separately from assistant messages.
The final integrated follow-up passed **256 tests, 0 failed, 0 skipped**, including
the private PDF replay and the browser/native image end-to-end scenario.

Acceptance checks use the real browser, upload API, WebSocket, runner, installed
CLI and proxy, with only the upstream replaced by a local SSE fixture:

- Upload preserves image bytes; a Chinese prompt reaches the model with an image.
- The reply appears in the browser and survives refresh. A second turn resumes
  the same native thread, retains the image and appears in that session's trace.
- Raw captured requests equal those received by the fixture. No display history
  is injected into the native request.
- Separate native tests cover two-image resume, quoted paths, a prompt beginning
  with `--`, and image-only input.
- Failed startup exposes stderr and can restore input and attachment paths without
  overwriting a draft or resending automatically. Rejection before a run starts
  does not mark the previous successful turn as failed.

This validates the transport and UI, not the quality of online image recognition.
No private user image is sent to an online model by these tests.

## The request 7 / 8 case

The old list showed the size of each **wire JSON payload**, not the expanded input.
The eighth call sent a delta containing another PDF page image. Its payload was
slightly smaller, but its expanded input included both captured images.

| Generation | Sent items | Wire JSON characters | Expanded input items | Expanded input characters |
| --- | ---: | ---: | ---: | ---: |
| 7 | 20 | 775,606 | 20 | 773,503 |
| 8 | 1 | 772,909 | 23 | 1,545,554 |

Counts use `JSON.stringify(value).length`: compact JSON UTF-16 code units, not
tokens, encoded network bytes or formatted export size. Expanded input counts
exclude top-level `instructions` and `tools`, which remain separately visible.
The updated list shows both measurements instead of comparing unlike scopes.

## Five fidelity passes

1. **Actual evidence:** all eight generation requests in the supplied two-turn
   PDF capture were compared with original wire frames and the native rollout.
   IDs, order, text, tool calls/results and image bytes matched. Rollout-only
   metadata and an image `detail` field are recorded as representation differences,
   not silently copied into wire evidence. The supplied final input matched exactly.
2. **Adversarial boundaries:** regression cases cover missing/late stream items,
   duplicate response IDs, concurrent connections, failed/incomplete responses,
   truncation, unresolved server references, HTTP terminal responses and shared SSE
   source IDs. An incomplete capture is never upgraded into a verified full chain.
3. **Independent simulation:** five seeds, 180 inference inputs each, 900 total.
   A separate harness owns the expected input before wire encoding. Every snapshot
   is compared after retention and JSON reload, including multiple native threads,
   user turns, full resends, compaction, changed tools, Unicode and image payloads.
4. **Real installed CLI:** an isolated local model fixture drives two actual Codex
   turns and harmless shell tool executions. Normal resume verifies four requests;
   native automatic compaction verifies five, including the compaction request.
   After compaction, the next native request contains the summary, not discarded
   old tool history. These tests use a temporary CODEX_HOME, not user credentials.
5. **Real transport and persistence:** a localhost WebSocket upstream validates 16
   inference inputs across two interleaved threads and four user turns, fragmented
   frames, reconnect, PDF-sized image data, compaction and private disk restoration.
   Additional HTTP tests verify Zstd requests and gzip SSE responses retain exact
   transmitted bytes while their decoded JSON feeds the inspector.

## Five interaction passes

1. Streamed and completed text, inline code, code blocks and links maintain at
   least 4.5:1 measured contrast in light/dark themes; explicit theme overrides work.
2. Request navigation, prewarm versus generation counts, earlier-request warnings,
   expanded snapshot and exact raw JSON exports remain consistent. Lineage and audit
   links explicitly use wire numbering, not generation numbering.
3. Live follow, pinned history, latest-request recovery, language switching and
   390/760/1360-pixel layouts remain usable without horizontal page overflow.
4. Incoming events preserve search focus/selection, expanded directories, JSON
   keyboard focus, disclosures and scroll position. Locale changes preserve view state.
5. JSON expansion/collapse, formatted mode, exact download, clipboard denial and
   retry are exercised in Chrome. Mobile readers retain useful height instead of
   shrinking beneath metadata. A 1200x730 desktop with the legacy capture warning
   keeps JSON visible without scrolling; opening the inspector reveals the selected
   request in its list. Private replay additionally checks every actual PDF
   input export against independently audited hashes, including the 1.5M-character input.

## Reproduction

```sh
npm test
```

The release workflow also runs browser tests with Chrome and the locked Playwright dependency. To reproduce locally, use the following commands. The native CLI checks use a local test upstream, never an online model:

```sh
CONTEXT_NATIVE_CLI=/absolute/path/to/codex node --test test/context-native-cli.test.js
I18N_PLAYWRIGHT_PATH="$PWD/node_modules/playwright-core/index.mjs" node --test test/context-ui.test.js test/trace-workspace.test.js test/i18n.test.js
CONTEXT_NATIVE_CLI=/absolute/path/to/codex I18N_PLAYWRIGHT_PATH=/absolute/path/to/playwright/index.mjs node --test test/native-image.test.js test/native-image-ui.test.js
```

Private replay additionally accepts `CONTEXT_CAPTURE_FILE` and `CONTEXT_AUDIT_FILE`.
Captures, audit hashes and screenshots stay under ignored `output/`; private runtime
checkpoints stay under ignored `.codex-viewer/`. None are published in npm packages.

## Guarantees and boundaries

- Viewer does not manufacture a conversation transcript, append future outputs,
  restore discarded pre-compaction input, or decrypt opaque reasoning/compaction.
- A snapshot is fixed at request arrival. Later completions or duplicate IDs cannot
  rewrite its inherited input. Streaming continuations use captured `OutputItemDone`
  order; terminal snapshots remain separate audit evidence.
- Failed decoding, unsupported encodings, configured capture/parse limits and
  unavailable references are explicit limitations. Original forwarded bytes are not
  shortened. Native Zstd support is required to inspect Zstd on older Node runtimes.
- Old data already evicted or truncated cannot be recovered from missing evidence.
  The event budget is soft for new captures: context-critical events are retained.
- A full resend is authoritative even if smaller. Server-only transformations and
  unsupported reference forms remain unknown, rather than being guessed from the UI.

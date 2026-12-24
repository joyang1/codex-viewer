<h1 align="center">codex-viewer</h1>

<p align="center">
  <strong>English</strong> | <a href="https://github.com/joyang1/codex-viewer/blob/main/docs/README.zh-CN.md">简体中文</a>
</p>

<p align="center">
  <strong>See what Codex sends to the model and how tool results shape the next request.</strong>
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/@tommyyang94/codex-viewer"><img alt="npm" src="https://img.shields.io/npm/v/@tommyyang94/codex-viewer?style=flat-square&amp;color=ff6b21"></a>
  <a href="https://github.com/joyang1/codex-viewer/blob/main/LICENSE"><img alt="MIT License" src="https://img.shields.io/badge/license-MIT-52ad00?style=flat-square"></a>
  <a href="https://github.com/joyang1/codex-viewer"><img alt="GitHub: joyang1/codex-viewer" src="https://img.shields.io/badge/GitHub-joyang1%2Fcodex--viewer-181818?style=flat-square&amp;logo=github&amp;logoColor=white"></a>
</p>

**codex-viewer** is a local proxy and context inspector for Codex CLI. Follow a turn from the system prompt to tool calls and results, then compare the original HTTP or WebSocket request with the context linked from earlier responses. Codex still manages the conversation, runs tools and compacts history.

```bash
npx @tommyyang94/codex-viewer --port 3789
```

Open [127.0.0.1:3789](http://127.0.0.1:3789). Already using Codex in a terminal? Open **Local proxy** and copy the connection command.

![Request trace with instruction layers, tool definitions and ordered input](https://raw.githubusercontent.com/joyang1/codex-viewer/main/docs/screenshots/context-en.png)

*One turn, two generation requests and one connection prewarm. All screenshots use synthetic data.*

## What's new in 0.1.9

**Check TLS before sending a prompt.** Open **Local proxy → Check TLS** to distinguish the local listener, actual upstream requests and a separate TLS handshake. The check sends no login credentials, starts no Codex turn and adds nothing to the trace or token counts. [Network troubleshooting](#network-troubleshooting) · [Issue #20](https://github.com/joyang1/codex-viewer/issues/20)

**Upgrading?** The GitHub branch can be ahead of npm. Check the published version with `npm view @tommyyang94/codex-viewer version`. Once 0.1.9 is published, stop the previous Viewer, run `npx @tommyyang94/codex-viewer@0.1.9 --port 3789` and reload the tab. Look for **v0.1.9** under **Codex Viewer**. If your CLI does not support `codex app-server`, append `--runner exec`.

## Quick start

Use Node.js 20 or newer (the release workflow uses Node.js 24) and an authenticated Codex CLI. Check that `codex --version` works in your terminal. For a global install instead of `npx`:

```bash
npm install -g @tommyyang94/codex-viewer
codex-viewer --port 3789
```

<details>
<summary>macOS / Linux: npm reports EACCES under /usr/local</summary>

Install or update just this package under your home directory. This leaves the system installation and npm's default prefix unchanged.

```bash
npm install -g --prefix "$HOME/.local" @tommyyang94/codex-viewer@latest
"$HOME/.local/bin/codex-viewer" --version
```

If `command -v codex-viewer` still points to the old installation, start the new one with `"$HOME/.local/bin/codex-viewer"`.

</details>

Choose how you want to run Codex:

| Entry point | First steps | Where to look |
| --- | --- | --- |
| **Web workspace** | Select a local project. Keep the local model default. Ask “Which file starts the proxy?” and send with Cmd/Ctrl + Enter. | Open **Request trace → Current conversation**. |
| **Native terminal** | Open **Local proxy → Copy connection command**. Run it in a new terminal in your project, then use Codex normally. | Open **Request trace → All captures** to see independently connected sessions. |

Viewer overrides the inference address for the launched process only. It forwards to your configured `openai_base_url` or named provider's HTTP(S) `base_url`, preserving its path. It does not change `chatgpt_base_url`, edit your configuration or attach to an existing desktop session. Addresses with embedded credentials, query strings or fragments are left alone.

**One process, separate conversations.** The first web task starts a local [Codex app-server](https://developers.openai.com/codex/app-server/) over stdio. Viewer sends only new input to the loaded thread via `turn/start`. After a restart or unload, it calls `thread/resume` with the saved thread ID. Codex decides what goes into each model request.

![Two turns in one chat: separate exec processes vs a persistent app-server, both using the same capture proxy](https://raw.githubusercontent.com/joyang1/codex-viewer/main/docs/architecture-en.svg)

To verify reuse, send two messages and check [Viewer status](http://127.0.0.1:3789/api/status) after each one. In the default mode, `app_server.pid` and `native_session.thread_id` should stay the same while `native_session.turn_id` changes. Before the first task, `app_server.running` is `false`.

**Where is the reply?** In **Session context**, select **Jump to reply** to reach the last row. This unnumbered output is not part of the request or its input token count. The row identifies replies sourced from the CLI.

If **Raw events** shows `session.request` but no `model.request`, check the running version under **Codex Viewer** and the proxy indicator. For a completed workspace turn, opening the trace or usage panel can read a matching local Codex session log on loopback. Its items and token estimates are labeled separately, never exported as captured requests. If no log matches, the trace shows the available CLI events. Send a new message after restoring capture to verify the actual wire input.

> **Before sharing a trace:** Requests can contain source code, prompts, files, images, tool output and metadata. Keep the viewer on loopback, inspect exports before sharing and keep `.codex-viewer/` out of version control. Use `--no-persist-capture` to disable proxy checkpoints.

## Read a trace

### Why does a request with two new items show seven inputs?

In the example above, the first generation request contains two developer messages and a user question. The model responds with two tool calls. Codex runs both tools and sends their results with `previous_response_id`.

| View | What you see in generation request 2 |
| --- | --- |
| **Wire request** | The captured request body. Its `input` contains only the two new tool results. |
| **Session context** | Three earlier inputs + two previous tool calls + two new results = **seven ordered items**. The current answer is not part of its own input. |
| **Session request history** | The captured requests through this point, including the prewarm, retries if any and previous baselines. |

Each numbered block opens one original input item, not a percentage of the token budget. The directory separates **System Prompt** (base and other instructions), **Skills**, **Permissions** (sandbox and approvals), and **Agent Harness** (roles and collaboration modes). Several sections can come from one developer message. The input sequence and JSON keep that message intact.

**Tool Registry** shows the initial deferred tool catalog and subsequent declarations in input order. A single developer message can add and remove namespaces. **Tools** lists schemas and `additional_tools`; **Tool calls / results** shows executions. A declaration alone does not prove a tool ran.

**Why is a developer message after a tool result?** Codex can refresh its catalog before the next model request. If that request contains a result at `input[0]` and a declaration at `input[1]`, Viewer preserves that order. In later requests, **Prior input** points back to the original request. Switch to **Raw request** to see exactly what was sent this time.

![Tool Registry showing when a namespace declaration was added, removed and restored](https://raw.githubusercontent.com/joyang1/codex-viewer/main/docs/screenshots/registry-en.png)

Select an earlier request to pin it, **Changes** to compare adjacent requests or **Latest context** to follow new calls again. A `generate: false` prewarm does not count as a generation attempt. A generation attempt is not necessarily a successful answer or a whole user turn.

### Follow a tool call

**Tool execution trace** pairs each model call with its returned result by `call_id`. Jump to either request to see when the model first received the result. Native thread, turn and item events are shown separately from network evidence.

![Two tool calls with arguments, matching results and links to the source requests](https://raw.githubusercontent.com/joyang1/codex-viewer/main/docs/screenshots/tools-en.png)

### Inspect and export JSON

Use **Context JSON** to expand individual fields or switch to formatted source. Searching and folding the tree do not trim what you copy or download.

| Export | Contents |
| --- | --- |
| **Session context** (`codex-viewer.context.v2`) | The selected model input, current parameters, provenance and capture warnings. A linked snapshot is not a replayable wire payload. |
| **Wire request** | The captured JSON body for that request, without expanding history. |
| **Request and response audit** (`codex-viewer.context.v1`) | Captured requests and responses through the selection, including earlier declarations. |
| **Raw events** | Retained events in the selected conversation or all captures. Export the full scope or the current filter. Proxy totals remain global. |

<details>
<summary>View the expandable JSON inspector</summary>

![Context JSON tree with copy, download and expansion controls](https://raw.githubusercontent.com/joyang1/codex-viewer/main/docs/screenshots/json-en.png)

</details>

## Work in the browser

![Workspace with project picker, example prompts, attachments, model selection and context meter](https://raw.githubusercontent.com/joyang1/codex-viewer/main/docs/screenshots/workspace-en.png)

- **Sessions.** Stop interrupts the active turn, not the server. A failed turn is never automatically resubmitted. Review command and file-change approvals in the workspace. Starting a chat clears its trace view, not previous captures. Reopening a saved chat restores its trace. Legacy chats without a native ID are read-only; export them or start a new chat without replaying their text.
- **Models.** The picker reads the local cache under `CODEX_HOME`. A listed model is not a guarantee of account access. Reload to discard a temporary override. Use `--codex-bin` to select the same CLI build as your desktop client.
- **Attachments.** Images use native `localImage` input (`--image` in exec mode). Files, including PDFs, are saved locally and referenced by path in the current prompt. “Saved” does not mean “read”: check the actual tool result. A batch supports up to 20 files and 20 MB total. Reattach missing temporary files before retrying.
- **Controls.** Starter prompts fill an editable draft. Stop a running task before sending another. Restoring failed input does not resubmit it. Use the header to switch between English and Chinese or follow the system theme. Captured text is never translated.

### Context window

Open the meter next to **Send**. The window belongs to the active Codex session, not the model's advertised API maximum. It excludes unsent drafts and is not cumulative usage.

- **Reported by Codex** uses the latest `thread/tokenUsage/updated` window and last usage, or matching rollout metadata (`last_token_usage`, `model_context_window`). These take precedence over estimates.
- **Local estimate** uses the latest response for usage, or `?` before the first response. For the limit, the viewer reads the top-level `model_context_window` in [config.toml](https://developers.openai.com/codex/config-reference/) and caps it at the model's known maximum. If unset, it uses the cached model window. It then applies the [usable percentage](https://github.com/openai/codex/blob/main/codex-rs/protocol/src/openai_models.rs) once, if available. The GPT-6.2-Sol example below shows 500k × 95% = 475k.

<img src="https://raw.githubusercontent.com/joyang1/codex-viewer/main/docs/screenshots/usage-en.png" width="390" alt="Context window and estimated tokens for five input categories">

The colored bar shows **estimated tokens in the latest captured input**. Switch to **Show characters** for text lengths. The browser tokenizes visible text and compact tool schemas locally with `o200k_base`. Percentages are shares of that input, not the whole window or a billing breakdown. Skills are counted once; MCP covers recognizable definitions, while calls and results count as Conversation. Media and encrypted content are excluded, so the sum can differ from Codex's reported usage.

### Reading capture statistics

**Current conversation** counts retained events for the selected session. **All captures** uses the server totals. Model tool calls and CLI execution items are separate observations, not two counts to add. The Skills and Tools directories group identical declarations and link back to each occurrence; the original input and character counts still include repeated declarations.

A filtered trace export freezes the matching rows before fetching deferred raw bodies. Its statistics describe the selected scope before filtering. If a required body is no longer retained, the export stops instead of substituting a preview.

## Capture boundaries

- **Continuation and compaction.** The viewer follows captured response IDs. A full resend or a new post-compaction baseline replaces the earlier input. Pre-compaction traffic stays in history, not in the new input. Run `/compact` in native Codex.
- **Missing evidence.** Uncaptured requests, hidden server state and encrypted reasoning cannot be reconstructed. Missing references and truncated captures are flagged. A resolved chain does not guarantee every original frame is still available.
- **Transport.** The proxy forwards HTTP, SSE and WebSocket payloads without flattening messages or converting WebSocket traffic to SSE. It decodes compressed HTTP bodies only on the observation copy, with a bounded single-frame fallback when native Zstd is unavailable. `session.request` describes a viewer task; `source_event_id` links a derived `model.request` to its raw event.
- **Retention.** The default checkpoint is `.codex-viewer/capture-<port>.json` under the startup project. Restarting restores observations, not running tasks. Stream deltas and auxiliary events may be dropped before context evidence, so long sessions can exceed the soft event budget. New events and evictions are written to a private `.json.journal` beside the checkpoint. Stop the service and back up **both files together**. A crash can lose recent changes. The byte budget limits the serialized size of retained events, not peak RAM or disk space during compaction. The oldest evidence can be evicted at this limit; the capture notice reports losses.

### Network troubleshooting

Open the proxy menu on **localhost** and select **Check TLS**. A listening local proxy does not guarantee a working connection to the model service. The check uses the configured provider or the last matching built-in service (ChatGPT by default). It respects proxy environment variables, `NO_PROXY` and macOS system proxy settings. It never sends an HTTP request to the model or upgrades a WebSocket.

<img src="https://raw.githubusercontent.com/joyang1/codex-viewer/main/docs/screenshots/tls-en.png" alt="Local proxy listening while TLS verification fails for a simulated upstream" width="352">

- **Verified** means the TLS certificate and hostname passed. Check the displayed host, issuer and validity dates. This does not test login, model access or WebSocket upgrade support.
- **PROXY_HTTP_407** means the proxy requires authentication. The check deliberately omits proxy credentials, even if configured. Plain HTTP endpoints have no TLS to test.
- **UNABLE_TO_VERIFY_LEAF_SIGNATURE** means Node could not verify the certificate chain. Check for missing intermediates. A private root trusted by system curl may be absent from [Node's trust store](https://nodejs.org/api/tls.html#tlsgetcacertificatestype). Certificate failures are not retried by Viewer.

<details>
<summary>macOS: use a verified corporate CA for one Viewer launch</summary>

Ask your administrator for the approved public CA certificate and its SHA-256 fingerprint. In [Keychain Access](https://support.apple.com/guide/keychain-access/import-and-export-keychain-items-kyca35961/mac), select that certificate under **Certificates**, then **File → Export Items**. Export only the certificate, never a private key or identity. Save it as `~/Downloads/company-root.cer` (DER). If you already have a PEM file, skip conversion.

```bash
openssl x509 -inform DER -in "$HOME/Downloads/company-root.cer" -out "$HOME/company-root.pem"
openssl x509 -in "$HOME/company-root.pem" -noout -subject -issuer -fingerprint -sha256
```

Compare the fingerprint with the approved one. Only if it matches, stop the old process and start the installed CLI with [NODE_EXTRA_CA_CERTS](https://nodejs.org/api/cli.html#node_extra_ca_certsfile) set for this invocation:

```bash
NODE_EXTRA_CA_CERTS="$HOME/company-root.pem" codex-viewer --port 3789
```

Node reads this variable at startup. Reload the page and check TLS again. Do not disable certificate verification or trust an unknown certificate to suppress the error.

</details>

## CLI options

```bash
codex-viewer --cd /path/to/project --port 3789 --proxy-port 0
```

| Option | Default | Purpose |
| --- | --- | --- |
| `--host`, `--port` | `127.0.0.1`, `3789` | Web interface address |
| `--cd` | Current directory | Initial project |
| `--codex-bin` | Executable `CODEX_APP_RUNTIME_CLI_PATH`, then `codex` on `PATH` | Codex executable |
| `--runner` | `app-server` | Persistent workspace runner. Use `--runner exec` for a CLI that only supports one-shot `exec` / `exec resume`. |
| `--proxy-port` | `0` | Pick a free local proxy port |
| `--max-events` | `3000` | Soft event budget |
| `--max-capture-mb` | `256` | Hard retained event limit in MiB (1–384) |
| `--response-timeout-ms` | `180000` | HTTP and pending Responses WebSocket inactivity timeout, not the lifetime of an idle connection |
| `--proxy-max-body`, `--proxy-max-ws`, `--proxy-max-json` | `4194304` each | Capture and parse limits in bytes, not forwarding limits |
| `--capture-file` | Project checkpoint | Custom checkpoint path |
| `--no-persist-capture` | Off | Skip checkpoint reads and writes |

If a capture was truncated, raise the appropriate limit and rerun the task. Larger limits use more memory. If a project path is incompatible with your CLI, creating a compatibility mirror is optional. Verify the actual working directory before editing files in a mirror.

## Development

To run this checkout rather than the version on npm:

```bash
npm ci
npm start -- --port 3789
```

Run `npm test` and `npm run pack:check` before submitting changes. See the [Codex protocol notes](https://github.com/joyang1/codex-viewer/blob/main/docs/upstream-compatibility.md), [verification guide](https://github.com/joyang1/codex-viewer/blob/main/docs/context-verification.md), [contribution and release guide](https://github.com/joyang1/codex-viewer/blob/main/CONTRIBUTING.md) and [publish workflow](https://github.com/joyang1/codex-viewer/blob/main/.github/workflows/publish.yml).

## License

[MIT](https://github.com/joyang1/codex-viewer/blob/main/LICENSE). This is an independent project, not an official OpenAI application. The [Codex icons](https://github.com/joyang1/codex-viewer/blob/main/public/assets/NOTICE.md) are OpenAI brand assets and are not covered by the MIT license.

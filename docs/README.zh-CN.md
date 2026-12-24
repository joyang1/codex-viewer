<h1 align="center">codex-viewer</h1>

<p align="center">
  <a href="../README.md">English</a> | <strong>简体中文</strong>
</p>

<p align="center">
  <strong>逐次查看 Codex 发给模型的内容，以及工具如何改变下一次请求。</strong>
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/@tommyyang94/codex-viewer"><img alt="npm" src="https://img.shields.io/npm/v/@tommyyang94/codex-viewer?style=flat-square&amp;color=ff6b21"></a>
  <a href="../LICENSE"><img alt="MIT License" src="https://img.shields.io/badge/license-MIT-52ad00?style=flat-square"></a>
  <a href="https://github.com/joyang1/codex-viewer"><img alt="GitHub: joyang1/codex-viewer" src="https://img.shields.io/badge/GitHub-joyang1%2Fcodex--viewer-181818?style=flat-square&amp;logo=github&amp;logoColor=white"></a>
</p>

**codex-viewer** 是 Codex CLI 的本地代理与上下文检查器。你可以从系统指令一路追踪到工具调用和回传，对照原始 HTTP 或 WebSocket 请求，查看一次模型调用关联了哪些历史内容。对话续接、工具执行和上下文压缩仍由 Codex 负责。

```bash
npx @tommyyang94/codex-viewer --port 3789
```

打开 [127.0.0.1:3789](http://127.0.0.1:3789)。习惯在终端里用 Codex？点开顶部的**本地代理**，复制接入命令即可。

![请求追踪：分别查看 System Prompt、Skills、Tools 和按原始顺序排列的输入](./screenshots/context-zh-CN.png)

*一次用户提问，两次生成请求，一次连接预热。所有截图均使用模拟数据。*

## 0.1.9 更新

**发消息前就能检查 TLS。** 点击**本地代理 → 检查 TLS**，分别查看本地代理、真实上游请求和 TLS 握手的状态。自检不发送提示词或登录凭据，不启动 Codex 对话，不计入请求追踪和 Token 统计。[网络排查](#网络排查) · [Issue #20](https://github.com/joyang1/codex-viewer/issues/20)

**升级前**，先用 `npm view @tommyyang94/codex-viewer version` 查看 npm 已发布的版本。GitHub 主分支可能先于 npm 更新。确认 0.1.9 已发布后，停止旧服务，运行 `npx @tommyyang94/codex-viewer@0.1.9 --port 3789`，再刷新页面。确认 **Codex Viewer** 下方显示 **v0.1.9**。如果本机 CLI 不支持 `codex app-server`，在命令末尾加上 `--runner exec` 即可使用兼容模式。

## 快速开始

建议使用 Node.js 20 或更高版本（发布工作流使用 Node.js 24）。请先安装 Codex CLI 并完成登录，确认终端能运行 `codex --version`。除了 `npx`，也可以全局安装：

```bash
npm install -g @tommyyang94/codex-viewer
codex-viewer --port 3789
```

<details>
<summary>macOS / Linux：npm 在 /usr/local 下报 EACCES 权限错误</summary>

把这个包安装或更新到自己的用户目录，不改动系统中的旧版，也不更改 npm 的默认安装路径。

```bash
npm install -g --prefix "$HOME/.local" @tommyyang94/codex-viewer@latest
"$HOME/.local/bin/codex-viewer" --version
```

如果 `command -v codex-viewer` 仍指向旧版，可用 `"$HOME/.local/bin/codex-viewer"` 直接启动新版。

</details>

根据你的使用习惯选择入口：

| 入口 | 如何开始 | 在哪里查看 |
| --- | --- | --- |
| **对话工作区** | 选择本地项目，保留默认模型。输入“哪个文件负责启动代理？”，用 Cmd/Ctrl + Enter 发送。 | 打开**请求追踪 → 当前会话**。 |
| **原生终端** | 点击**本地代理 → 复制接入命令**，在项目的新终端里运行，再像平时一样使用 Codex。 | 打开**请求追踪 → 全部捕获**，查看从终端接入的会话。 |

Viewer 只为当前启动的进程设置推理地址，按原路径转发到配置中的 `openai_base_url` 或指定模型服务的 HTTP(S) `base_url`。不会覆盖 `chatgpt_base_url`、修改配置文件或接管已打开的桌面会话。地址中含账号密码、查询参数或片段时，保留原连接方式，不强行代理。

**一个常驻进程，多个独立会话。** 首次发送时，Viewer 启动本机 [Codex app-server](https://developers.openai.com/codex/app-server/)，通过标准输入输出与它通信。续聊时，Viewer 通过 `turn/start` 只提交本轮新增输入。进程重启或线程被卸载后，再用 `thread/resume` 按原 ID 恢复会话。每次发给模型的上下文仍由 Codex 组装。

![同一会话连续两轮：旧版分别启动 CLI，新版复用常驻进程，模型请求均经过本地代理](./architecture-zh-CN.svg)

想验证是否复用进程？在同一会话中连续发两条消息，每次发送后查看 [Viewer 状态](http://127.0.0.1:3789/api/status)。默认模式下，`app_server.pid` 和 `native_session.thread_id` 应保持不变，`native_session.turn_id` 则会变化。首次发送前，`app_server.running` 为 `false` 是正常的。

**本次回复在哪里？** 在**会话上下文**中点击**跳到回复**，即可查看列表最后一行。回复属于输出，不占输入编号，不写入原始请求，也不计入本次输入 Token。来自 CLI 的回复会标明来源。

如果**原始事件**只有 `session.request`、没有 `model.request`，先看 **Codex Viewer** 下方的运行版本和代理状态。在本机打开已完成轮次的追踪或用量面板时，Viewer 会尝试读取匹配的 Codex 本地会话记录。记录和 Token 估算会单独标注，不会作为抓包请求导出。未匹配到记录时，仍可查看已有 CLI 事件。恢复代理后，请发送一条新消息核实实际请求。

> **分享前请检查内容。** 请求可能包含源代码、提示词、文件、图片、工具输出和元数据。建议只监听本机回环地址，不要将 `.codex-viewer/` 提交到版本库。需要关闭代理存档时，使用 `--no-persist-capture`。

## 读懂一次请求

### 为什么只发了两项，却能看到七项输入？

以上图为例，第一次生成请求包含两条开发者消息和一个用户问题。模型返回两次工具调用。Codex 执行工具后，带着 `previous_response_id` 把两条结果发回模型。

| 视图 | 第二次生成请求里能看到什么 |
| --- | --- |
| **原始请求** | 本次捕获的请求体。`input` 里只有两条新回传的工具结果。 |
| **会话上下文** | 之前的三条输入 + 上次模型输出的两次工具调用 + 本次回传的两条工具结果，共**七项输入**。本次回答不属于它自己的输入。 |
| **会话请求历史** | 截至所选请求的捕获记录，包括预热、可能发生的重试，以及压缩前的请求。 |

每个编号色块对应一个原始输入项，不代表 token 占比。目录把 **System Prompt**（基础指令与其他指令）、**Skills**、**权限策略**（沙箱和审批）与 **Agent Harness**（角色与协作模式）分开显示。一条开发者消息可以包含多个区段，输入序列和 JSON 仍保留完整消息。

**工具注册表**按输入顺序展示初始工具目录和后续声明。同一条 developer 消息可以同时新增和移除命名空间。**Tools** 展示工具定义和 `additional_tools`，**工具调用 / 回传** 展示执行记录。出现工具声明不代表调用过该工具。

**为什么工具回传后还有 developer 消息？** Codex 可以在准备下一次模型请求时更新工具目录。如果同一次请求的 `input[0]` 是工具回传，`input[1]` 是目录声明，Viewer 就按这个顺序展示。后续请求中标为**历史输入**的声明仍指向原请求。切换到**原始请求**，即可核对本次实际发送的内容。

![工具注册表：按输入顺序查看命名空间声明的新增、移除和恢复](./screenshots/registry-zh-CN.png)

选择较早的请求可以固定查看位置，点**本轮变化**对比相邻请求，点**最新上下文**恢复自动跟随。`generate: false` 的预热不计入生成次数。一次生成请求只代表一次尝试，不一定得到成功回答，也不等于一整个用户轮次。

### 追踪工具调用与回传

**工具执行链路**通过 `call_id` 配对模型发起的调用与后续回传。点击“定位请求”或“定位回传请求”，可以确认模型何时收到执行结果。原生 Thread、Turn 和 Item 事件与网络请求分开展示。

![两次工具调用的参数、对应结果和来源请求](./screenshots/tools-zh-CN.png)

### 查看和导出 JSON

打开**上下文 JSON**，可以逐层展开字段，也可以切换到格式化原文。搜索和折叠不会裁剪复制或下载的内容。

| 导出内容 | 包含什么 |
| --- | --- |
| **会话上下文**（`codex-viewer.context.v2`） | 所选调用的输入、当前参数、来源和捕获告警。关联快照不是可直接重放的原始请求。 |
| **原始请求** | 该次捕获的 JSON 请求体，不展开历史。 |
| **原始请求与响应审计包**（`codex-viewer.context.v1`） | 截至所选调用的请求、响应和历史声明。 |
| **原始事件** | 当前会话或全部捕获范围内保留的事件，可导出完整范围或筛选结果。代理总统计仍为全局指标。 |

<details>
<summary>查看可折叠的 JSON 检查器</summary>

![上下文 JSON 树、复制、下载和展开控件](./screenshots/json-zh-CN.png)

</details>

## 在浏览器中使用

![对话工作区：切换项目、选择示例问题、添加附件、选择模型和查看上下文用量](./screenshots/workspace-zh-CN.png)

- **会话管理。** 停止只中断本轮，不关闭常驻进程。失败的任务不会自动重发。需要审批的命令或文件变更会在工作区显示，供你确认或拒绝。新建会话会清空当前追踪视图，但不会删除历史捕获。切回历史会话即可查看关联请求。没有原生 ID 的旧会话只读，可导出备份或另开新会话，不会将旧记录拼接到提示词中。
- **选择模型。** 模型列表读取 `CODEX_HOME` 下的本地缓存，不代表当前账号拥有所有模型的权限。刷新页面会恢复本地默认配置。使用 `--codex-bin` 可以指定与桌面端一致的 CLI。
- **图片和文件。** 图片使用原生 `localImage` 输入（exec 兼容模式使用 `--image`）。PDF 等文件先保存到本机，再以路径形式附在当前提示词里。“已保存”不等于“已读取”，请查看工具的实际执行结果。每批最多 20 个文件，合计不超过 20 MB。重新发送前，需补充已被清理的临时文件。
- **日常操作。** 示例问题只填入草稿。运行中的任务可以停止，再发送下一条消息；恢复失败输入时不会自动重发。顶部可以切换中英文，也可以跟随系统外观。捕获原文不会被翻译。

### 上下文窗口

点开发送按钮旁的**上下文**。这里看的是当前 Codex 会话的可用窗口，不是模型的 API 最大容量，也不是累计 token 消耗。未发送的草稿不计入用量。

- **Codex 原生报告**：优先使用 `thread/tokenUsage/updated` 返回的最近一次用量和上下文窗口，也可读取匹配的本地记录（`last_token_usage` 和 `model_context_window`）。不重复扣除预留空间。
- **本地估算**：用量取最近一次响应，尚无响应时显示 `?`。窗口大小优先读取 [config.toml](https://developers.openai.com/codex/config-reference/) 顶层的 `model_context_window`，不超过模型已知的上限。未配置时使用模型缓存中的窗口大小。如果缓存提供了[可用比例](https://github.com/openai/codex/blob/main/codex-rs/protocol/src/openai_models.rs)，再按该比例折算一次。下图以 GPT-6.2-Sol 为例，500k × 95% = 475k。

<img src="./screenshots/usage-zh-CN.png" width="390" alt="上下文窗口：上方为窗口用量，下方为五类输入的 Token 估算">

彩色条展示**最近一次捕获的输入中，各类内容的 Token 估算值**。点「查看字符」可切换统计方式。浏览器使用 `o200k_base` 在本地对可见文本和工具定义的紧凑 JSON 分词。百分比以这些输入为分母，不代表整个窗口或计费用量。Skills 片段只计一次，MCP 只统计可识别的工具定义，工具调用与回传计入 Conversation。媒体和加密内容不参与估算，合计可能与 Codex 报告的用量不同。

### 如何读捕获统计

**当前会话**只统计该会话仍保留的事件，**全部捕获**使用服务端汇总。模型工具调用和 CLI 执行项分别展示，不相加。Skills 和 Tools 目录合并相同声明，可查看每次出现的位置；原始输入和字符统计仍保留重复内容。

导出筛选结果时，先固定当前匹配的事件，再按需获取原始报文。导出文件中的统计对应筛选前的所选范围。如果所需原文已被淘汰，导出会停止，不用摘要代替原文。

## 捕获边界

- **续接和压缩。** 只沿捕获到的响应 ID 关联历史。遇到全量重发或压缩后的新基线，以 Codex 发来的输入为准。压缩前的内容保留在请求历史中，不追加到新输入。需要手动压缩时，请在原生 Codex 中使用 `/compact`。
- **缺失内容。** 未捕获的前序请求、服务端隐藏状态和加密推理内容无法还原。缺失引用和截断会明确提示。关联成功不意味着所有原始网络帧都还在。
- **传输方式。** 代理转发 HTTP、SSE 和 WebSocket 载荷，不把消息列表拼成文本，也不把 WebSocket 转成 SSE。压缩的 HTTP 内容只在观测副本中解码；运行时没有原生 Zstd 支持时，可在大小限制内解码单帧数据。`session.request` 是任务元数据，`model.request` 通过 `source_event_id` 关联原始事件。
- **留存策略。** 默认存档为启动项目下的 `.codex-viewer/capture-<port>.json`。重启只恢复观测数据，不会重启任务。优先省略流式增量和辅助事件，因此长会话可能超过事件软预算。新增事件和淘汰记录写入旁边的 `.json.journal`。备份时请先停止服务，**同时保留两个文件**。异常退出可能丢失最近尚未写入的事件。容量上限按保留事件的 JSON 字节数计算，不是内存或合并存档时的磁盘占用峰值。达到上限会从最旧的事件开始淘汰，包括上下文证据，页面会提示缺失数量。

### 网络排查

通过本机 **localhost** 打开 Viewer，在代理菜单中点击**检查 TLS**。本地代理已启动，不代表能连上模型服务。自检使用已配置的服务商地址，或最近匹配的内置服务（默认 ChatGPT）。它遵循代理环境变量、`NO_PROXY` 和 macOS 系统代理设置，不向模型发送 HTTP 请求，也不发起 WebSocket 升级。

<img src="./screenshots/tls-zh-CN.png" alt="本地代理已启动，但模拟上游证书校验失败" width="389">

- **验证通过**：证书链和主机名校验成功，可核对目标主机、签发机构及有效期。不代表账号已登录、模型有权限或 WebSocket 升级成功。
- **PROXY_HTTP_407**：代理要求认证。即使本机配置了代理凭据，自检也不会发送。明文 HTTP 地址没有 TLS，自检会跳过。
- **UNABLE_TO_VERIFY_LEAF_SIGNATURE**：Node 无法验证证书链。请先检查上游是否遗漏中间证书。即使系统 curl 可以访问，[Node 信任库](https://nodejs.org/api/tls.html#tlsgetcacertificatestype)也可能缺少企业私有根证书。Viewer 不会对证书校验错误反复重试。

<details>
<summary>macOS：从钥匙串导出可信 CA，仅用于本次 Viewer 启动</summary>

向管理员确认企业 CA 的公开证书及 SHA-256 指纹。打开[钥匙串访问](https://support.apple.com/zh-cn/guide/keychain-access/kyca35961/mac)，在“证书”中选中该证书，点击“文件 → 导出项目”。只导出证书，不要导出私钥或身份。将 DER 格式的证书保存为 `~/Downloads/company-root.cer`。已有 PEM 文件可跳过转换。

```bash
openssl x509 -inform DER -in "$HOME/Downloads/company-root.cer" -out "$HOME/company-root.pem"
openssl x509 -in "$HOME/company-root.pem" -noout -subject -issuer -fingerprint -sha256
```

核对管理员提供的指纹。**只有确认匹配后**，才停止旧服务，用以下命令启动已安装的 CLI，单次设置 [NODE_EXTRA_CA_CERTS](https://nodejs.org/api/cli.html#node_extra_ca_certsfile)：

```bash
NODE_EXTRA_CA_CERTS="$HOME/company-root.pem" codex-viewer --port 3789
```

Node 只在启动时读取这个变量。重启后刷新页面，再次检查 TLS。请勿关闭证书校验，也不要为消除报错而信任来源不明的证书。

</details>

## 命令行参数

```bash
codex-viewer --cd /path/to/project --port 3789 --proxy-port 0
```

| 参数 | 默认值 | 用途 |
| --- | --- | --- |
| `--host`、`--port` | `127.0.0.1`、`3789` | 网页监听地址和端口 |
| `--cd` | 当前目录 | 初始项目目录 |
| `--codex-bin` | 优先使用可执行的 `CODEX_APP_RUNTIME_CLI_PATH`，其次是 `PATH` 中的 `codex` | 指定 Codex CLI |
| `--runner` | `app-server` | 网页工作区默认使用常驻进程。旧版 CLI 可显式使用 `--runner exec`，每轮分别执行 `exec` 或 `exec resume`。 |
| `--proxy-port` | `0` | 自动分配本地代理端口 |
| `--max-events` | `3000` | 事件保留软预算 |
| `--max-capture-mb` | `256` | 保留事件硬上限，单位 MiB，范围 1 至 384 |
| `--response-timeout-ms` | `180000` | HTTP 及等待 Responses 响应的 WebSocket 无活动超时，不限制空闲连接的总时长 |
| `--proxy-max-body`、`--proxy-max-ws`、`--proxy-max-json` | 每项 `4194304` | 捕获和解析上限，单位为字节，不限制实际转发量 |
| `--capture-file` | 项目内默认存档 | 自定义存档路径 |
| `--no-persist-capture` | 默认不启用 | 不保存也不恢复代理存档 |

如果捕获被截断，需调高相应上限后重新运行任务。更大的上限会增加内存占用。若 CLI 不兼容当前路径，可手动创建兼容目录镜像；镜像不是原项目，修改文件前请核对实际工作目录。

## 本地开发

如需运行当前检出的源码，而非 npm 已发布版本：

```bash
npm ci
npm start -- --port 3789
```

提交前运行 `npm test` 和 `npm run pack:check`。更多信息见 [Codex 协议对照](./upstream-compatibility.md)、[上下文验证方法](./context-verification.md)、[协作与发布指南](./CONTRIBUTING.zh-CN.md)及[发布工作流](../.github/workflows/publish.yml)。

## 许可证

[MIT](../LICENSE)。本项目为独立开源工具，并非 OpenAI 官方应用。[Codex 图标](../public/assets/NOTICE.md)属于 OpenAI 品牌资源，不适用本项目的 MIT 许可证。

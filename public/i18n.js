// Only UI-authored strings belong here. Captured content must never be dictionary input.
export const STORAGE_KEY = 'codex-viewer.locale';
export const DEFAULT_LOCALE = 'zh-CN';
export const messages = {
  'nav.subtitle': ['Local workspace / request and execution trace', '本地工作台 / 请求与执行追踪'],
  'nav.workspace': ['Workspace', '对话工作区'],
  'nav.trace': ['Request trace', '请求追踪'],
  'nav.sections': ['Main sections', 'top level sections'],
  'nav.more': ['More actions', '更多操作'],
  'session.new': ['New chat', '新建对话'],
  'session.stop': ['Stop task', '停止任务'],
  'session.clear': ['Clear view', '清空视图'],
  'session.current': ['Current chat', '当前会话'],
  'history.title': ['Chat history', '历史会话'],
  'history.empty': ['No saved chats for this project yet.', '此项目暂无历史会话。'],
  'history.untitled': ['Untitled chat', '未命名会话'],
  'history.current': ['Current', '当前'],
  'history.resumable': ['Can resume', '可继续'],
  'history.readOnly': ['Legacy · read-only', '旧记录 · 只读'],
  'history.busy': ['Wait for the current task to finish or stop it before switching chats.', '请等待当前任务完成，或停止后再切换会话。'],
  'history.notFound': ['This saved chat is no longer available.', '未找到这条历史会话。'],
  'history.opened': ['Opened saved chat. Nothing was sent to Codex.', '已打开历史会话，没有向 Codex 发送任何内容。'],
  'history.storageUnavailable': ['Browser storage is unavailable. Chat switching is disabled to protect history.', '浏览器存储不可用，已阻止切换，避免丢失历史。'],
  'history.storageUnreadable': ['Saved history could not be read. Original data is preserved; do not clear browser storage.', '历史记录读取失败，原始数据未覆盖；请勿清空浏览器存储。'],
  'history.storageFull': ['Chat could not be saved. Nothing was cleared; free browser storage or export a backup first.', '会话保存失败，未清空当前记录；请先导出备份或释放浏览器存储空间。'],
  'session.local': ['Local chat', '本地会话'],
  'session.turn': ['Turn {count}', '第 {count} 轮'],
  'session.running': ['Running', '执行中'],
  'session.compacted': ['{count} turns compacted', '已压缩 {count} 轮'],
  'session.empty': ['No conversation yet.', '当前还没有多轮对话内容。'],
  'session.waiting': ['Waiting for the model...', '等待模型响应...'],
  'session.stopped': ['Generation stopped. You can send another message.', '已停止生成，可继续发送消息。'],
  'model.default': ['Local Codex · {model}', '本地 Codex · {model}'],
  'model.loading': ['Reading local models…', '正在读取本地模型列表…'],
  'model.cache': ['{count} models in the local Codex cache. Access depends on your provider.', '本地 Codex 缓存中有 {count} 个模型。实际可用性取决于上游授权。'],
  'model.noCache': ['No local cache. Use the Codex default or enter a model ID.', '暂无本地模型缓存；仍可跟随 Codex 配置或临时输入模型 ID。'],
  'model.readError': ['Could not read local models. The Codex default is still available.', '无法读取本地模型列表；默认仍跟随 Codex 配置。'],
  'model.unknown': ['Model not recorded', '模型未记录'],
  'role.user': ['User', '用户'],
  'session.rename': ['Rename chat', '重命名会话'],
  'session.messages': ['Chat messages', '会话消息目录'],
  'session.turns': ['{count} turns', '{count} 轮'],
  'session.showAll': ['Show all {count} turns', '显示全部 {count} 轮'],
  'session.showRecent': ['Show latest 3 turns', '仅显示最近 3 轮'],
  'session.showAllStatic': ['Show all turns', '显示全部轮次'],
  'session.native': ['Native Codex session · {id}', '原生 Codex 会话 · {id}'],
  'session.legacy': ['This legacy chat is read-only and has no native session ID. Start a new chat; this history will not be injected into model requests.', '旧版记录仅供查看，没有原生会话 ID。请新建对话；这些历史不会注入模型请求。'],
  'session.managed': ['Codex manages history and context natively. The viewer only proxies and captures actual requests.', '历史与上下文由 Codex 原生管理，viewer 只代理捕获实际请求。'],
  'session.recover': ['Keep old chat, start new and send', '保留旧记录，新建并发送'],
  'session.recoveryMessage': ['This legacy chat has no native Codex session ID and has not been sent. Keep the old chat, start a native chat and send the current text and attachments. Old history will not be injected into the model.', '此旧版对话没有原生 Codex 会话 ID，尚未发送。可保留旧记录后新建原生对话，发送当前文字和附件；旧历史不会注入模型。'],
  'session.archive': ['Export old chat backup', '导出旧对话备份'],
  'theme.system': ['Theme: System', '主题：跟随系统'],
  'theme.light': ['Theme: Light', '主题：浅色'],
  'theme.dark': ['Theme: Dark', '主题：深色'],
  'language.switch': ['Switch to Chinese', 'Switch to English'],
  'status.online': ['socket: online', '连接：在线'],
  'status.offline': ['socket: offline', '连接：离线'],
  'status.idle': ['state: idle', '状态：空闲'],
  'status.running': ['state: running', '状态：运行中'],
  'status.exited': ['state: exited', '状态：已结束'],
  'status.failed': ['state: failed', '状态：失败'],
  'proxy.title': ['Connect native Codex', '接入原生 Codex'],
  'proxy.online': ['Local proxy', '本地代理'],
  'proxy.offline': ['Proxy offline', '代理未连接'],
  'proxy.degraded': ['Upstream error', '上游异常'],
  'proxy.tlsError': ['Check failed', '自检异常'],
  'tls.title': ['Connection diagnostics', '连接诊断'],
  'tls.local': ['Local proxy', '本地代理'],
  'tls.upstream': ['Upstream request', '上游请求'],
  'tls.label': ['TLS check', 'TLS 自检'],
  'tls.check': ['Check TLS', '检查 TLS'],
  'tls.retry': ['Check again', '重新检查'],
  'tls.checking': ['Checking…', '检测中…'],
  'tls.running': ['Listening', '已启动'],
  'tls.offline': ['Offline', '未连接'],
  'tls.unknown': ['No result yet', '暂无结果'],
  'tls.success': ['Succeeded', '成功'],
  'tls.error': ['Failed', '失败'],
  'tls.idle': ['Not checked', '未检测'],
  'tls.ok': ['Verified', '验证通过'],
  'tls.failed': ['Check failed', '检测失败'],
  'tls.skipped': ['Not tested', '未执行'],
  'tls.direct': ['Direct', '直连'],
  'tls.proxy': ['Via proxy', '经代理'],
  'tls.stage.config': ['Configuration', '本机配置'],
  'tls.stage.proxy': ['Proxy connection', '代理连接'],
  'tls.stage.target': ['Upstream connection', '上游连接'],
  'tls.issuer': ['Issuer', '签发机构'],
  'tls.validity': ['Validity', '有效期'],
  'tls.extraLoaded': ['Extra CA loaded by Node', 'Node 已加载额外 CA'],
  'tls.extraMissing': ['Node did not load any extra CAs. Check NODE_EXTRA_CA_CERTS, the PEM file and read permissions, then restart Viewer.', 'Node 未加载额外 CA。请检查 NODE_EXTRA_CA_CERTS、PEM 文件和读取权限，再重启 Viewer。'],
  'tls.privacy': ['Handshake only. No prompts, credentials or account checks.', '只检测握手，不发送提示词或凭据，不验证账号权限。'],
  'tls.ca': ['Check the certificate chain. For a private CA, set NODE_EXTRA_CA_CERTS to a verified PEM file and restart Viewer.', '请检查证书链。使用私有 CA 时，将 NODE_EXTRA_CA_CERTS 指向已核实的 PEM 文件并重启 Viewer。'],
  'tls.bundle': ['The configured CA file could not be loaded. Check its path, permissions and PEM format.', '无法加载 CA 文件。请检查路径、读取权限和 PEM 格式。'],
  'tls.expiry': ['Check the system clock and the certificate validity period.', '请检查系统时间和证书有效期。'],
  'tls.hostname': ['The certificate does not match the hostname. Check the provider URL and proxy configuration.', '证书与主机名不匹配。请检查服务商地址及代理配置。'],
  'tls.auth': ['The proxy requires authentication. This check does not send proxy credentials.', '代理要求认证。自检不会发送代理凭据。'],
  'tls.http': ['The configured endpoint uses plain HTTP, so TLS cannot be tested.', '当前地址使用明文 HTTP，无法进行 TLS 自检。'],
  'tls.route': ['Check your Codex provider URL and proxy settings.', '请检查 Codex 服务商地址及代理设置。'],
  'tls.timeout': ['Handshake timed out. Check network and proxy connectivity.', '握手超时，请检查网络和代理连接。'],
  'tls.network': ['Check DNS, network connectivity and proxy settings.', '请检查 DNS、网络连接和代理设置。'],
  'tls.localOnly': ['Run the check from localhost on the Viewer machine.', '请在 Viewer 所在机器通过 localhost 打开并检测。'],
  'tls.busy': ['Another check is in progress. Try again shortly.', '已有检测正在进行，请稍后重试。'],
  'proxy.help': ['Run in a project terminal to trace a new Codex session without changing global settings.', '在项目终端运行以下命令，追踪新会话的原始请求，不修改全局配置。'],
  'proxy.copy': ['Copy connection command', '复制接入命令'],
  'proxy.copied': ['Connection command copied.', '已复制接入命令。'],
  'proxy.copyError': ['Select the command and copy it manually.', '复制失败，请选中接入命令手动复制。'],
  'proxy.unavailable': ['No local proxy connection.', '本地代理未连接。'],
  'proxy.loading': ['Reading local proxy address…', '正在读取代理地址…'],
  'proxy.retry': ['Restart the viewer to get the command.', '请重启 viewer 服务以获取接入命令。'],
  'capture.omitted': ['Omitted {count} auxiliary or streaming events from storage and export. All key context events were retained.', '已省略 {count} 条流式 / 辅助事件，未淘汰上下文关键事件。原始事件导出不含这些已省略事件。'],
  'capture.evicted': ['Earlier captures lost {count} events{critical}. Missing requests cannot be restored. New captures retain key context events.', '旧捕获中已淘汰 {count} 条事件{critical}。缺失的原始请求不能恢复；从新请求开始保留上下文关键事件。'],
  'capture.critical': [', including {count} key context events', '，其中 {count} 条为上下文关键事件'],
  'capture.persistError': ['Could not save context: {error}. Data remains in memory. Export before closing.', '上下文存档失败：{error}。当前数据仍在内存中，请先导出再关闭。'],
  'capture.truncated': ['{count} payloads exceeded capture or JSON limits. Traffic was forwarded intact, but records are incomplete. Increase --proxy-max-body / --proxy-max-ws / --proxy-max-json and capture again.', '{count} 个 payload 超过捕获或 JSON 解析上限。转发未裁剪，但当前记录不完整；可增大 --proxy-max-body / --proxy-max-ws / --proxy-max-json 后重新捕获。'],
  'capture.decodeError': ['Failed to decode {count} compressed payloads. Forwarded bytes were unchanged. See body_decode_error in Raw events. Zstd requires a compatible Node.js runtime.', '{count} 个压缩 payload 解码失败；转发字节未修改，请在原始事件中查看 body_decode_error。Zstd 需要支持该编码的 Node.js 运行时。'],
  'run.unconfirmed': ['Could not confirm the previous submission. Check the trace before resending.', '未能确认上次提交是否成功，请先检查请求追踪再决定是否重发。'],
  'run.network': ['Connection failed', '网络异常'],
  'run.details': ['Error details', '错误详情'],
  'run.copy': ['Copy error', '复制错误'],
  'run.copied': ['Copied', '已复制'],
  'run.copyFailed': ['Select the error and copy manually', '请选中错误内容手动复制'],
  'run.failed': ['Request failed', '本次请求失败'],
  'run.adjustModel': ['Change model', '调整模型'],
  'run.heading': ['Run Codex', '运行 Codex'],
  'run.help': ['Resume native sessions. Proxy actual requests without rebuilding history.', '原生会话续接，只代理实际请求，不拼接历史。'],
  'run.waiting': ['Waiting for task', '等待任务'],
  'run.running': ['Running', '正在执行'],
  'run.exited': ['Finished', '执行结束'],
  'run.error': ['Failed', '执行失败'],
  'run.startHint': ['Send a message to inspect requests and execution.', '发送一条消息，开始查看请求与执行过程。'],
  'approval.command': ['Allow this command?', '允许执行这条命令？'],
  'approval.file': ['Allow these file changes?', '允许这些文件变更？'],
  'approval.decline': ['Decline', '拒绝'],
  'approval.accept': ['Allow once', '仅允许本次'],
  'run.title': ['Run #{id} · {state}', '运行 #{id} · {state}'],
  'project.directory': ['Projects and chats', '项目与会话'],
  'project.settings': ['View or change project folder', '查看或更改项目目录'],
  'project.current': ['Current project', '当前项目'],
  'project.open': ['Open folder', '打开文件夹'],
  'project.copy': ['Copy path', '复制路径'],
  'project.hint': ['Tasks will run in the selected folder.', '选择文件夹后，后续任务将在该目录执行。'],
  'project.analysis': ['Inspection views', '分析入口'],
  'project.files': ['Files', '文件目录'],
  'project.collapse': ['Collapse folders', '收起目录'],
  'project.expand': ['Expand folders', '展开目录'],
  'project.refresh': ['Refresh files', '刷新文件目录'],
  'project.tree': ['Project files', '项目文件目录'],
  'project.check': ['Check project folder', '检查项目目录'],
  'project.checking': ['Checking', '检查中'],
  'project.ready': ['Ready', '就绪'],
  'project.blocked': ['Unavailable', '不可用'],
  'project.readyTitle': ['Project ready', '项目已就绪'],
  'project.blockedTitle': ['Project folder unavailable', '项目目录不可用'],
  'project.mirror': ['Create compatible folder', '创建兼容目录'],
  'project.recheck': ['Check again', '重新检查'],
  'model.label': ['Model', '模型'],
  'model.local': ['Use local Codex setting', '跟随本地 Codex'],
  'model.choose': ['Choose model', '选择模型'],
  'model.custom': ['Override model ID', '临时指定模型 ID'],
  'model.placeholder': ['Enter your model ID', '输入你的模型 ID'],
  'model.use': ['Use for this run', '本次使用'],
  'welcome.title': ['What should Codex work on?', '想让 Codex 做什么？'],
  'welcome.subtitle': ['Work in your local project and inspect the context and tools behind each request.', '在本地项目中运行任务，追踪每次请求的上下文与工具调用。'],
  'welcome.starters': ['Draft a prompt', '填入示例问题'],
  'welcome.project': ['Explore project', '了解项目'],
  'welcome.flow': ['Trace a call', '梳理调用链'],
  'welcome.review': ['Review changes', '审查改动'],
  'welcome.projectPrompt': ['Explain this project, its entry points and key modules. Reference the relevant files without changing them.', '介绍这个项目的用途、入口和核心模块，标出对应文件，不要修改代码。'],
  'welcome.flowPrompt': ['Follow one typical request from entry to output. Show the key functions and how data changes at each step.', '选一条典型请求，从入口追踪到返回结果，列出关键函数和每一步的数据变化。'],
  'welcome.reviewPrompt': ['Review my uncommitted changes for bugs, regressions and missing tests. Give file and line references. Do not edit files.', '审查当前未提交的改动，重点检查潜在错误、回归风险和遗漏的测试，标出文件和行号，不要修改代码。'],
  'composer.task': ['Task for Codex', '给 Codex 的任务'],
  'composer.placeholder': ['Describe a task or attach an image or file…', '描述任务，或添加图片和文件…'],
  'composer.send': ['Send', '发送'],
  'composer.empty': ['Enter a task or add an attachment.', '请输入任务或添加附件。'],
  'composer.stop': ['Stop', '停止'],
  'composer.stopping': ['Stopping', '正在停止'],
  'composer.sendTitle': ['Send message', '发送消息'],
  'composer.stopTitle': ['Stop generating, keep received content', '停止生成，保留已收到的内容'],
  'composer.stopLabel': ['Stop generating', '停止生成'],
  'composer.wait': ['Waiting for the task to exit', '等待当前任务退出'],
  'composer.disconnected': ['Disconnected, reconnecting', '连接已断开，正在重连'],
  'composer.shortcut': ['{modifier} + Enter to send', '{modifier} + Enter 发送'],
  'composer.generating': ['Generating · stop at any time', '生成中 · 可随时停止'],
  'composer.stoppingHint': ['Stopping the current task…', '正在停止当前任务…'],
  'attachment.add': ['Add attachment', '添加附件'],
  'attachment.addTitle': ['Add images or files', '添加图片或文件'],
  'attachment.image': ['Image', '图片'],
  'attachment.file': ['File', '文件'],
  'attachment.addImage': ['Add image', '添加图片'],
  'attachment.addFile': ['Add file', '添加文件'],
  'attachment.empty': ['No images or files attached.', '当前没有附加图片或文件。'],
  'attachment.remove': ['Remove', '移除'],
  'attachment.removeNamed': ['Remove {name}', '移除 {name}'],
  'attachment.location': ['Local path and delivery', '本地路径与读取方式'],
  'attachment.imageDelivery': ['Sent as a native Codex image input.', '通过 Codex 原生图片输入发送。'],
  'attachment.fileDelivery': ['Codex receives the file path, not extracted text. Check the tool result. Scans, encrypted files or missing PDF tools may need extra steps.', '路径随本次用户输入交给 Codex，不会自动转成 PDF 正文。是否读取成功请查看工具执行结果；扫描件、加密文件或缺少 PDF 解析工具可能需要额外处理。'],
  'attachment.uploading': ['Uploading…', '正在上传…'],
  'attachment.ready': ['Added to current input', '已添加到当前输入'],
  'attachment.imageReady': ['Ready · will be sent as image input', '已就绪 · 将作为图片输入发送'],
  'attachment.fileReady': ['Saved locally · waiting for Codex to read', '已保存到本地 · 等待 Codex 工具读取'],
  'trace.context': ['Context structure', '上下文结构'],
  'trace.sameRunPreview': ['This event has no direct request link. Showing a captured generation from run {id}.', '所选事件未直接关联模型请求。这里显示同一次运行（run {id}）中捕获的生成请求。'],
  'trace.awaitingRequest': ['Waiting for this turn’s model request. Showing turn {count}.', '正在等待本轮模型请求，当前显示第 {count} 轮的上下文。'],
  'trace.noGeneration': ['No generation request captured for this turn. Showing turn {count}.', '本轮未捕获生成请求，当前显示第 {count} 轮的上下文。'],
  'trace.openCaptured': ['Open last captured request', '查看最近捕获的请求'],
  'trace.unlinked': ['No request linked to this event', '当前事件没有可关联的模型请求'],
  'trace.unlinkedHint': ['Other requests are available. Open one explicitly to inspect its input.', '此范围已有其他模型请求。可直接查看最近捕获的请求，或从原始事件中选择。'],
  'trace.missing': ['No readable model request yet', '尚未捕获可解析的模型请求'],
  'trace.bypass': ['The CLI started without a proxy override', '启动 Codex 时没有注入代理地址'],
  'trace.bypassHint': ['Check the running viewer version and proxy status. A new turn is needed to capture network traffic.', '请检查运行版本和代理状态。旧轮次无法补抓网络请求，修复后请发送新消息验证。'],
  'trace.offline': ['The local proxy was offline at launch', '启动任务时本地代理不可用'],
  'trace.offlineHint': ['Restart Viewer and check the proxy indicator before sending a new message.', '请重启 Viewer，确认本地代理已连接后再发送新消息。'],
  'trace.config': ['Cannot read Codex configuration', '无法读取 Codex 配置'],
  'trace.configHint': ['Check config.toml syntax and read access.', '请检查 config.toml 语法和读取权限。'],
  'trace.provider': ['Provider route not supported', '模型服务地址暂不支持代理'],
  'trace.providerHint': ['Check the provider base URL. Addresses with embedded credentials, queries or fragments are not overridden.', '请检查模型服务的基础地址。含账号、密码、查询参数或片段的地址不会被覆盖。'],
  'trace.command': ['The command has its own connection settings', '命令未使用 Viewer 的接入地址'],
  'trace.commandHint': ['Use the web workspace or the Local proxy command.', '请通过对话工作区或本地代理提供的命令启动。'],
  'trace.cliRecord': ['CLI events · no wire request', 'CLI 执行记录 · 未捕获模型请求'],
  'trace.localRecord': ['Codex session log · not a wire request', 'Codex 会话记录 · 非原始请求'],
  'trace.localItems': ['Recorded items through the last input', '截至最后一次输入的记录'],
  'trace.localNote': ['Local response items through the last user input or tool result. These records do not prove what the model received.', '仅展示原生会话中截至本轮最后一次用户输入或工具回传的记录，不能据此确认模型实际收到的内容。'],
  'trace.loadingRecord': ['Checking local Codex records…', '正在核对本地 Codex 会话记录…'],
  'trace.noRecord': ['No matching local session record. CLI events alone cannot establish model input.', '未匹配到本地会话记录。仅凭 CLI 输出无法还原模型输入。'],
  'contextUsage.local': ['Estimated from local session items, not captured model input.', '按本地会话记录估算，非抓包输入。'],
  'trace.noTraffic': ['CLI output received, but no model input', '收到了 CLI 输出，但代理没收到模型请求'],
  'trace.noTrafficHint': ['Check the CLI provider and base URL. The transcript cannot substitute for a model request.', '请检查 Codex 实际使用的模型服务和请求地址。仅凭对话记录无法还原模型输入。'],
  'trace.unrecognized': ['Unrecognized input format', '收到请求，但未识别输入格式'],
  'trace.unrecognizedHint': ['Check the client frame type and Content-Encoding in Raw events. No model input was inferred.', '请在原始事件查看请求帧类型和 Content-Encoding。不会用其他请求推测这次输入。'],
  'trace.missingHint': ['CLI events alone do not contain the model input. Check Raw events for model.request and confirm the configured provider uses this proxy.', '只有 CLI 事件无法还原模型输入。请在原始事件中查找 model.request，并确认配置的模型服务经过此代理。'],
  'trace.decode': ['Request decoding failed', '压缩请求无法解码'],
  'trace.decodeHint': ['Check Node.js codec support and capture limits. The raw bytes are in body_base64.', '请检查 Node.js 编码支持和捕获上限。原始压缩字节保留在 body_base64。'],
  'trace.truncated': ['Request capture truncated', '请求已截断，无法完整解析'],
  'trace.truncatedHint': ['Increase the capture limit and run the task again. Existing captures cannot restore omitted bytes.', '请提高捕获上限后重新运行，旧的截断内容无法恢复。'],
  'trace.events': ['Raw events', '原始事件'],
  'trace.terminal': ['Terminal output', '终端输出'],
  'trace.follow': ['Follow latest events', '跟随最新事件'],
  'trace.statistics': ['Proxy totals', '代理总统计'],
  'trace.statisticsHint': ['Events, tools and cumulative tokens in the selected scope', '所选范围的事件、工具与累计 token'],
  'trace.eventCount': ['Events', '事件'],
  'trace.requestCount': ['Generation starts', '生成请求（不含明确重试）'],
  'trace.prewarm': ['Prewarm', '预热'],
  'trace.retries': ['Identified retries', '明确重试'],
  'trace.reconnects': ['Handshake retries', '握手重连'],
  'trace.responseCount': ['Completed responses', '完成响应'],
  'trace.toolCount': ['Model tool calls', '模型工具调用'],
  'trace.executionCount': ['CLI executions', 'CLI 执行项'],
  'trace.errorCount': ['Errors', '错误'],
  'trace.networkCount': ['Network events', '网络事件'],
  'trace.inputTokens': ['Input tokens', '输入 token'],
  'trace.cachedTokens': ['Cached tokens', '缓存 token'],
  'trace.outputTokens': ['Output tokens', '输出 token'],
  'trace.heading': ['Context and Harness', '上下文与 Harness'],
  'trace.help': ['Inspect actual model input, compare requests and trace tool execution.', '检查真实模型输入，比较请求变化，追溯工具执行链路。'],
  'trace.views': ['Inspector views', '检查视图'],
  'trace.inspector': ['Context inspector', '上下文检查器'],
  'trace.overview': ['Overview', '概览'],
  'trace.request': ['Request content', '请求内容'],
  'trace.response': ['Responses and tools', '响应与工具'],
  'trace.harness': ['Harness trace', 'Harness 链路'],
  'trace.json': ['Raw JSON', '原始 JSON'],
  'trace.dimensions': ['Context dimensions', '按上下文维度查看'],
  'trace.compare': ['Full context / compare', '完整上下文 / 对比'],
  'trace.requestHint': ['Prompt, model, attachments and entry command', 'prompt、模型、附件、入口命令'],
  'trace.responseHint': ['Assistant output and multi-turn tool calls', 'assistant 输出与多轮工具调用'],
  'trace.diagnostics': ['Session diagnostics', '会话诊断信息'],
  'trace.timeline': ['Event timeline', '事件时间线'],
  'trace.timelineHint': ['Browse in execution order; select an event for details.', '按执行顺序浏览，点击事件查看详情。'],
  'trace.search': ['Search events', '搜索事件'],
  'trace.searchPlaceholder': ['Type, request ID, content…', '类型、请求 ID、内容…'],
  'trace.reset': ['Reset filters', '重置筛选'],
  'trace.export': ['Export all JSON', '导出全部 JSON'],
  'trace.exportFiltered': ['Export filtered JSON', '导出筛选 JSON'],
  'trace.exportHint': ['Exports contain retained raw requests and responses. Check sensitive content before sharing.', '导出包含当前保留的原始请求与响应，分享前请检查其中的敏感内容。'],
  'trace.matches': ['{count} matching / {total} retained', '{count} 匹配 / {total} 已保留'],
  'picker.title': ['Open project folder', '打开项目文件夹'],
  'picker.hint': ['Browse local folders. The project changes only after confirmation. No files are uploaded.', '浏览本机目录，确认后才切换项目。这里不会上传文件。'],
  'picker.back': ['Back', '返回'],
  'picker.backLabel': ['Back to previous folder', '返回上次浏览的目录'],
  'picker.up': ['Up', '上一级'],
  'picker.upLabel': ['Parent folder', '上一级目录'],
  'picker.path': ['Folder path', '文件夹路径'],
  'picker.placeholder': ['Enter an absolute folder path', '输入文件夹绝对路径'],
  'picker.open': ['Open', '打开'],
  'picker.filter': ['Filter current folder', '筛选当前目录'],
  'picker.filterPlaceholder': ['Filter current folder…', '筛选当前目录…'],
  'picker.list': ['Available folders and files', '可选文件夹及文件'],
  'picker.selection': ['Folder to use', '将使用此文件夹'],
  'picker.use': ['Choose this folder', '选择此文件夹'],
  'common.cancel': ['Cancel', '取消'],
  'common.save': ['Save', '保存'],
  'common.name': ['Name', '名称'],
  'rename.hint': ['Up to 80 characters. Leave blank for the default name. Changes only the local display, not model input.', '最多 80 字。留空恢复默认名称；仅修改本地显示，不改变发送给模型的内容。'],
  'json.copy': ['Copy JSON', '复制 JSON'],
  'json.copied': ['Copied JSON', '已复制 JSON'],
  'json.copyFailed': ['Copy failed', '复制失败'],
  'json.retryCopy': ['Retry copy', '重试复制'],
  'json.downloaded': ['Downloaded full JSON for this scope. Review sensitive content before sharing.', '已下载当前范围的完整 JSON，请检查敏感信息后再分享。'],
  'json.contextCopied': ['Copied context JSON · {count} characters', '已复制会话上下文 JSON · {count} 字符'],
  'json.requestCopied': ['Copied wire request JSON · {count} characters', '已复制本次请求 JSON · {count} 字符'],
  'json.incomplete': ['History is incomplete.', '历史存在缺失。'],
  'json.expanding': ['Expanding…', '正在展开…'],
  'json.tree': ['view tree', '查看树状结构'],
  'json.source': ['view json', '查看 JSON'],
  'json.top': ['scroll top', '滚动到顶部'],
  'json.bottom': ['scroll bottom', '滚动到底部'],
  'json.download': ['download json', '下载 JSON'],
  'json.collapse': ['collapse all', '全部收起'],
  'json.expand': ['expand all', '全部展开'],
  'json.index': ['Index {index}', '索引 {index}'],
  'json.characters': ['{count} characters', '{count} 字符'],
  'json.items': ['{count} items', '{count} 项'],
  'json.fields': ['{count} fields', '{count} 个字段'],
  'common.close': ['close', '关闭'],
  'context.previous': ['Previous call', '上一调用'],
  'context.next': ['Next call', '下一调用'],
  'context.overview': ['Back to overview', '回到总览'],
  'context.linked': ['Linked context', '关联上下文'],
  'context.sent': ['Sent this time · {count}', '本次发送 · {count}'],
  'context.tools': ['Tool execution trace · {count}', '工具执行链路 · {count}'],
  'context.json': ['Full JSON', '完整 JSON'],
  'context.copy': ['Copy full JSON in the current scope', '复制当前范围的完整 JSON'],
  'context.copyContent': ['Copy content', '复制内容'],
  'context.directory': ['Context directory', '上下文目录'],
  'context.search': ['Find name or content', '查找名称或内容'],
  'context.searchPlaceholder': ['Search context…', '搜索上下文…'],
  'context.calls': ['Model calls', '模型调用'],
  'contextWindow.label': ['Context', '上下文'],
  'contextWindow.heading': ['Context window', '上下文窗口'],
  'contextWindow.reported': ['Reported by Codex', 'Codex 原生报告'],
  'contextWindow.estimated': ['Local estimate', '本地估算'],
  'contextWindow.unavailable': ['Window size unknown', '窗口大小未知'],
  'contextWindow.progress': ['Context window usage', '上下文窗口使用比例'],
  'contextWindow.native': ['Latest native Codex context usage, not cumulative session usage.', 'Codex 原生最近上下文用量，不是会话累计消耗。'],
  'contextWindow.response': ['Estimated from the last response usage; the limit comes from the local model cache, not a native window snapshot.', '根据上一次响应的 usage 估算；上限来自本地模型缓存，非原生窗口快照。'],
  'contextWindow.unknown': ['Context usage is not available yet; no character-based estimate.', '尚未获得上下文用量；不按字符数推测。'],
  'contextUsage.close': ['Close context usage', '关闭上下文用量'],
  'contextUsage.composition': ['Input composition · character share', '输入构成 · 字符占比'],
  'contextUsage.partial': ['Partial capture', '部分捕获'],
  'contextUsage.system': ['System Prompt', 'System Prompt'],
  'contextUsage.tools': ['Tools', 'Tools'],
  'contextUsage.conversation': ['Conversation', 'Conversation'],
  'contextUsage.mcp': ['MCP', 'MCP'],
  'contextUsage.skills': ['Skills', 'Skills'],
  'contextUsage.chars': ['{count} chars', '{count} 字符'],
  'contextUsage.empty': ['No readable input captured for this conversation yet.', '当前会话尚未捕获可读输入。'],
  'contextUsage.method': ['Sources and measurement', '数据来源与统计口径'],
  'contextUsage.tokenEstimate': ['Input · estimated tokens', '输入构成 · Token 估算'],
  'contextUsage.toChars': ['Show characters', '查看字符'],
  'contextUsage.toTokens': ['Show tokens', '查看 Token'],
  'contextUsage.counting': ['Counting locally…', '正在本地分词…'],
  'contextUsage.previous': ['Input from turn {count}', '显示第 {count} 轮输入'],
  'contextUsage.unavailable': ['Tokenizer unavailable. Showing characters.', '分词器不可用，已切换为字符统计。'],
  'contextUsage.explanation': ['The window above and the captured input have different scopes. Each visible text segment and compact tool schema is tokenized locally with o200k_base. These estimates may not sum to the reported usage. Skills are counted once. MCP counts identifiable definitions; calls and results count as Conversation. Media and opaque data are excluded.', '上方是窗口用量。下方仅对可见输入文本和工具定义的紧凑 JSON 分段统计，可切换字符数。Token 由本地 o200k_base 分词估算，合计不等于账单，也不一定与窗口用量相同。Skills 只计一次，MCP 仅统计可识别的定义，调用与结果计入 Conversation。不含媒体和加密内容。'],
  'contextUsage.excluded': ['Excluded: {media} media · {opaque} opaque · {other} unclassified items.', '未计入：{media} 个媒体项 · {opaque} 个不透明项 · {other} 个未分类项。'],
  'contextUsage.request': ['Input request', '输入请求'],
  'session.failed': ['This run failed', '本次运行失败'],
  'session.noReply': ['No reply captured', '未捕获到回复'],
  'session.noReplyHint': ['The run ended without captured assistant text. Check the request trace or restore the input to retry.', '运行已经结束，但没有捕获到助手回复。可检查请求追踪，或恢复输入后重试。'],
  'session.restoreInput': ['Restore input', '恢复输入'],
  'session.restoreBlocked': ['There is already a draft or attachment in the composer. Handle it first; nothing was overwritten.', '输入框已有草稿或附件，请先处理；没有覆盖现有内容。'],
  'session.restoredInput': ['Text and local attachments restored, not sent. The original record is preserved.', '已恢复文字和本地附件，尚未发送；原记录仍然保留。'],
  'trace.scope': ['Trace conversation scope', '请求追踪会话范围'],
  'trace.currentConversation': ['Current conversation', '当前会话'],
  'trace.allCaptures': ['All captures', '全部捕获'],
  'trace.allCapturesHint': ['All retained proxy traffic, across conversations.', '代理保留的全部流量，包含不同会话。'],
  'trace.newConversationHint': ['Send a message in this conversation to capture its requests.', '在当前会话发送消息后，显示对应的请求。'],
  'trace.conversationEmpty': ['No requests in this conversation yet', '当前会话暂无请求'],
  'trace.conversationEmptyHint': ['New conversations start with an empty trace. Previous captures are preserved: select a history conversation or choose All captures.', '新建会话从空追踪开始，历史捕获仍然保留。可切回历史会话，或选择“全部捕获”查看。'],
  'tool.heading': ['Tool execution', '工具执行'],
  'tool.source': ['Native CLI event', '原生 CLI 事件'],
  'tool.empty': ['This event has no output body. Inspect model tool results in Request trace.', '此事件未提供输出正文，请查看请求追踪中的模型工具回传。'],
  'tool.json': ['Raw execution item JSON', '原始执行项 JSON'],
  'tool.trace': ['Inspect how tool results enter context', '查看工具回传如何进入上下文'],
  'tool.completed': ['Completed', '已完成'],
  'tool.failed': ['Failed', '失败'],
  'tool.in_progress': ['Running', '执行中'],
  'tool.declined': ['Declined', '已拒绝'],
  'tool.interrupted': ['Interrupted', '已中断'],
  'tool.ended': ['Ended, status not reported', '已结束，状态未报告'],
};

export function normalizeLocale(value) {
  if (typeof value !== 'string') return null;
  if (/^en(?:-|$)/i.test(value)) return 'en';
  if (/^zh(?:-|$)/i.test(value)) return 'zh-CN';
  return null;
}

export function translate(key, params = {}, locale = DEFAULT_LOCALE, fallback) {
  const entry = Object.hasOwn(messages, key) ? messages[key] : null;
  const template = entry?.[normalizeLocale(locale) === 'en' ? 0 : 1] ?? entry?.[0] ?? fallback ?? key;
  return String(template).replace(/\{(\w+)\}/g, (token, name) => Object.hasOwn(params, name) ? String(params[name]) : token);
}

// These roots carry captured/user content. Even accidental markers inside them are ignored.
const CONTENT = '[data-i18n-ignore], [translate="no"], [contenteditable], pre, code, .json-viewer, #conversationThread, .conversation-attachments, #threadList, #workspaceTree, #projectPickerList, #conversationStatus, #sessionNavTitle, #projectName, #modelPickerValue, #localModelOptions, #eventList, #eventHero, #eventFacts, #eventHighlights, #eventMessages, #requestOverview, #responseFlow, #protocolFlow, #jsonModalTitle, #jsonModalMeta, #composerFeedbackMessage, #runAlertMessage, .attachment-title, .attachment-location > p, .cx-document, .cx-node, .cx-schema tbody, .cx-reader-title h3';
const CONTENT_OUTSIDE_JSON = CONTENT.split(', ').filter((selector) => selector !== '.json-viewer').join(', ');
const ATTRIBUTES = ['title', 'placeholder', 'aria-label'];
const MARKERS = ['[data-i18n]', ...ATTRIBUTES.map((name) => `[data-i18n-${name}]`)].join(', ');
const TOOL_CHROME = '#conversationThread .conversation-tools .tool-ui-label, #conversationThread .conversation-tools .tool-ui-status, #conversationThread .conversation-tools > button[data-open-tool-trace]';
const JSON_CHROME = '.jt-summary > .jt-count[data-i18n="json.characters"], .jt-summary > .jt-count[data-i18n="json.items"], .jt-summary > .jt-count[data-i18n="json.fields"], .jt-summary > .jt-index[data-i18n-aria-label="json.index"], .jt-line > .jt-index[data-i18n-aria-label="json.index"]';

function protectedContent(node) {
  if (!node.closest(CONTENT)) return false;
  // Tree metadata is app-authored; keys, previews, values and source JSON stay protected.
  if (node.matches(JSON_CHROME) && node.closest('.json-viewer') && !node.closest(CONTENT_OUTSIDE_JSON)) return false;
  // Only these app-authored labels are allowed inside a captured conversation.
  return !node.matches(TOOL_CHROME) || Boolean(node.closest('pre, code, [data-i18n-ignore], [translate="no"], [contenteditable], .conversation-attachments, .conversation-bubble-text'));
}

// Exact UI-only selectors, not generic button/span/text selectors in captured regions.
const DYNAMIC = [
  '#inputThemeToggle', '#runTask', '#runTask > span:not([aria-hidden])', '#stop', '#composerHint',
  '#nativeSessionNotice', '#sessionTurnCount', '#threadsToggle', '#workspaceGuardBadge', '#workspaceGuardTitle',
  '#workspaceTreeCollapse', '#jsonModalViewJson', '#jsonModalCopyJson', '#copyProxyCommand',
  '#composerRecovery', '#downloadLegacyArchive',
  '#socketBadge', '#stateBadge',
  '#contextWindow > summary', '#contextWindow .context-window-label', '#contextWindow .context-window-heading',
  '#contextWindowSource', '#contextWindowProgress', TOOL_CHROME,
  '#attachmentList > .empty-hint',
  '#attachmentList > .attachment-chip > .attachment-thumb > span',
  '#attachmentList > .attachment-chip > .attachment-body > .attachment-location > summary',
  '#attachmentList > .attachment-chip > .attachment-remove',
  '.detail-tabbar > button[data-detail-tab]', '#contextDimensions > button[data-context-view]',
  '#contextInspector .cx-paging > button', '#contextInspector .cx-scope > button',
  '#contextInspector .cx-json-actions > button', '#contextInspector .cx-directory > summary',
  '#contextInspector .cx-search > span', '#contextInspector .cx-column-title > span',
  '#contextInspector .cx-reader-title > button[data-context-copy]',
].join(', ');

const exactKeys = new Map();
for (const [key, pair] of Object.entries(messages)) {
  if (!pair.some((value) => /\{\w+\}/.test(value))) for (const value of pair) exactKeys.set(value, key);
}
exactKeys.set('copy json', 'json.copy');

function elements(root, selector) {
  return [...(root.matches?.(selector) ? [root] : []), ...root.querySelectorAll(selector)];
}

function directText(element, transform) {
  // Never replace a subtree: icons, listeners and nested content retain their identity.
  for (const node of element.childNodes) {
    if (node.nodeType !== 3 || !node.textContent.trim()) continue;
    const current = node.textContent;
    const next = transform(current.trim());
    if (next !== current.trim()) node.textContent = current.replace(/\S[\s\S]*\S|\S/, () => next);
  }
}

export function createI18n({ document: doc, window: win, storage, locale = DEFAULT_LOCALE } = {}) {
  let current = normalizeLocale(locale) || DEFAULT_LOCALE;
  try { current = normalizeLocale(storage?.getItem(STORAGE_KEY)) || current; } catch { /* Storage may be disabled. */ }
  let observer;
  let started = false;
  const t = (key, params, fallback) => translate(key, params, current, fallback);
  const exact = (value) => exactKeys.has(value) ? t(exactKeys.get(value)) : value;
  function uiText(value) {
    const match = value.match(/^(\d+) (?:轮|turns)$/);
    if (match) return t('session.turns', { count: match[1] });
    const all = value.match(/^(?:显示全部 (\d+) 轮|Show all (\d+) turns)$/);
    if (all) return t('session.showAll', { count: all[1] || all[2] });
    const shortcut = value.match(/^(Cmd\/Ctrl|Cmd|Ctrl) \+ Enter (?:发送|to send)$/);
    if (shortcut) return t('composer.shortcut', { modifier: shortcut[1] });
    const native = value.match(/^(?:原生 Codex 会话|Native Codex session) · ([a-f0-9-]+)$/i);
    if (native) return t('session.native', { id: native[1] });
    const sent = value.match(/^(?:本次发送|Sent this time) · (\d+)$/);
    if (sent) return t('context.sent', { count: sent[1] });
    const tools = value.match(/^(?:工具执行链路|Tool execution trace) · (\d+)$/);
    if (tools) return t('context.tools', { count: tools[1] });
    return exact(value);
  }

  function observe() {
    if (!observer) return;
    // No body/document observer. New opt-in roots are registered by refresh().
    for (const node of elements(doc, `${MARKERS}, [data-i18n-watch], ${DYNAMIC}`)) {
      if (!protectedContent(node)) observer.observe(node, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: [...ATTRIBUTES, 'data-i18n', 'data-i18n-params', 'data-status', ...ATTRIBUTES.map((name) => `data-i18n-${name}`)] });
    }
  }

  function translateUi(root = doc) {
    if (!root) return;
    observer?.disconnect();
    try {
      for (const node of elements(root, MARKERS)) {
        if (protectedContent(node)) continue;
        let params = {};
        try { params = JSON.parse(node.getAttribute('data-i18n-params') || '{}') || {}; } catch { /* Keep unresolved placeholders. */ }
        const key = node.getAttribute('data-i18n');
        if (key && !node.matches('input, textarea, select')) {
          if (!node.childNodes.length) node.textContent = t(key, params);
          else directText(node, () => t(key, params));
        }
        for (const name of ATTRIBUTES) {
          const attrKey = node.getAttribute(`data-i18n-${name}`);
          if (attrKey) node.setAttribute(name, t(attrKey, params));
        }
      }
      for (const node of elements(root, DYNAMIC)) {
        if (protectedContent(node) || node.hasAttribute('data-i18n')) continue;
        if (node.matches('.tool-ui-status')) {
          const key = `tool.${node.getAttribute('data-status')}`;
          if (Object.hasOwn(messages, key)) directText(node, () => t(key));
        } else directText(node, uiText);
        for (const name of ['title', 'aria-label']) {
          const value = node.getAttribute(name);
          if (value && !node.hasAttribute(`data-i18n-${name}`)) node.setAttribute(name, exact(value));
        }
        if (node.matches('.attachment-remove')) {
          const name = node.parentElement.querySelector('.attachment-title')?.textContent;
          if (name != null) node.setAttribute('aria-label', t('attachment.removeNamed', { name }));
        }
      }
      for (const node of elements(root, '#attachmentList > .attachment-chip:not([data-status="error"]) > .attachment-body > .attachment-meta')) {
        if (node.closest(CONTENT)) continue;
        directText(node, (value) => {
          const parts = value.split(' · ');
          if (parts.length < 3) return value;
          return [exact(parts[0]), parts[1], exact(parts.slice(2).join(' · '))].join(' · ');
        });
      }
      for (const node of elements(root, '#runTitle')) {
        if (node.closest(CONTENT)) continue;
        directText(node, (value) => {
          const match = value.match(/^(?:运行|Run) #(\d+) · (.+)$/);
          return match ? t('run.title', { id: match[1], state: exact(match[2]) }) : exact(value);
        });
      }
      for (const node of elements(root, '#traceCount')) {
        if (node.closest(CONTENT)) continue;
        directText(node, (value) => {
          const match = value.match(/^(\d+) (?:匹配|matching) \/ (\d+) (?:已保留|retained)$/);
          return match ? t('trace.matches', { count: match[1], total: match[2] }) : value;
        });
      }
      for (const node of elements(root, '#contextInspector .cx-search > input#contextNodeSearch')) {
        if (!node.closest(CONTENT)) node.setAttribute('placeholder', t('context.searchPlaceholder'));
      }
      doc.documentElement.lang = current;
      const toggle = doc.querySelector('#languageToggle');
      if (toggle) {
        toggle.textContent = current === 'en' ? '中文' : 'EN';
        toggle.lang = current === 'en' ? 'zh-CN' : 'en';
        toggle.setAttribute('aria-label', t('language.switch'));
        toggle.setAttribute('title', t('language.switch'));
      }
    } finally { observe(); }
  }

  function setLocale(next, { persist = true } = {}) {
    const normalized = normalizeLocale(next);
    if (!normalized) return current;
    const changed = current !== normalized;
    current = normalized;
    if (persist) try { storage?.setItem(STORAGE_KEY, current); } catch { /* In-memory switching still works. */ }
    translateUi();
    if (changed && win?.CustomEvent) doc?.dispatchEvent(new win.CustomEvent('codex-viewer:localechange', { detail: { locale: current } }));
    return current;
  }
  const onToggle = () => setLocale(current === 'en' ? 'zh-CN' : 'en');
  const onRefresh = (event) => translateUi(event.detail?.root || doc);
  const onStorage = (event) => {
    if (event.key === STORAGE_KEY || event.key === null) setLocale(event.newValue || DEFAULT_LOCALE, { persist: false });
  };
  function start() {
    if (started || !doc) return;
    started = true;
    if (win?.MutationObserver) observer = new win.MutationObserver(() => translateUi());
    doc.querySelector('#languageToggle')?.addEventListener('click', onToggle);
    doc.addEventListener('codex-viewer:i18n-refresh', onRefresh);
    win?.addEventListener('storage', onStorage);
    translateUi();
  }
  function destroy() {
    observer?.disconnect();
    observer = undefined;
    doc?.querySelector('#languageToggle')?.removeEventListener('click', onToggle);
    doc?.removeEventListener('codex-viewer:i18n-refresh', onRefresh);
    win?.removeEventListener('storage', onStorage);
    started = false;
  }
  return { t, translateUi, refresh: translateUi, setLocale, getLocale: () => current, start, destroy };
}

let storage;
try { if (globalThis.window) storage = globalThis.localStorage; } catch { /* Private browsing may reject access. */ }
const i18n = createI18n({ document: globalThis.document, window: globalThis.window, storage });
export const t = i18n.t;
export const translateUi = i18n.translateUi;
export const refresh = i18n.refresh;
export const setLocale = i18n.setLocale;
export const getLocale = i18n.getLocale;
if (globalThis.document) {
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', i18n.start, { once: true });
  else i18n.start();
}

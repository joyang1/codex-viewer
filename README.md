# codex-viewer

`codex-viewer` 是一个可全局安装的 npm CLI，用于逆向可视化 Codex 执行过程。
它支持两种模式：

- **实时监控（live）**：直接拉起 `codex exec --json`，流式展示事件
- **离线回放（serve/analyze）**：对 JSON/JSONL trace 做分析

它会从 JSON/JSONL trace 日志里抽取并展示：

- 请求 / 响应
- 上下文线索（messages / input）
- token 消耗（input / output / total / context）
- `agent.md` 相关引用
- skills 调用
- tools 调用
- 多模态图片事件

## 安装

```bash
npm install -g codex-viewer
```

本地开发可用：

```bash
npm install
npm test
npm run analyze -- ./test/fixtures/sample.jsonl
npm run start -- ./test/fixtures/sample.jsonl
```

## 使用

### 1) 实时监控（推荐）

```bash
codex-viewer live
```

可选参数（多项目根目录）：

```bash
codex-viewer live --project-root /path/workspace-a /path/workspace-b --model gpt-5.4 --sandbox workspace-write
```

打开 `http://127.0.0.1:3789` 可实时看到：

- 请求 / 响应
- 上下文变化
- token 消耗
- `agent.md` / skills / tools / 图片多模态事件（取决于 Codex 事件本身是否暴露）

左侧支持：

- 项目入口列表（自动扫描 project root 下的一层项目）
- 选择当前项目
- 在页面里直接输入 Prompt 并启动/停止 Codex 任务

说明：

- `live` 模式不依赖 jsonl 文件
- 数据源是 `codex exec --json` 的标准输出流
- 当前版本是“通过 `codex-viewer live` 启动新任务并监控”；不附着到已在别处运行的旧会话

### 2) 命令行汇总（离线）

```bash
codex-viewer analyze /path/to/trace-or-folder
```

输出摘要统计，可加 `--json` 导出机器可读结果：

```bash
codex-viewer analyze /path/to/trace --json -o summary.json
```

### 3) 启动可视化面板（离线）

```bash
codex-viewer serve /path/to/trace-or-folder --port 3789 --host 127.0.0.1
```

打开 `http://127.0.0.1:3789` 可查看：

- 概览卡片（事件数、token、时长、文件数）
- 分类分布
- token 分布
- 时间线表格
- 事件详情 JSON

支持接口：

- `GET /api/summary`
- `GET /api/events?category=tool_call&q=exec_command&limit=200`
- `GET /api/events/:id`
- `POST /api/reload`
- `GET /api/live/status`（仅 live 模式）
- `GET /api/projects`（仅 live 模式）
- `POST /api/projects/select`（仅 live 模式）
- `POST /api/live/start`（仅 live 模式）
- `POST /api/live/stop`（仅 live 模式）

## 输入日志格式

兼容：

- `.jsonl` / `.ndjson`（每行一个 JSON 事件）
- `.json`（对象、数组、或 `{ events: [] }`）

该版本采用“宽松解析 + 规则识别”，尽量兼容不同 trace 形态；如果字段不一致，可在 `src/core/normalize.js` 里扩展规则。

## GitHub 自动化所需权限

要让 Codex 直接帮你创建仓库、推分支、自动开 PR，需要先安装并授权 GitHub App（当前会话里 `installations=[]` 说明尚未安装）。

建议最小权限：

- Repository metadata: `Read`
- Contents: `Read and write`
- Pull requests: `Read and write`
- Issues: `Read`（可选，用于评论/联动）

安装并把目标账号/组织授权后，我就可以继续：

1. 创建远端仓库 `codex-viewer`
2. 创建分支并提交代码
3. 自动创建 PR（draft 或 ready）
4. 提醒你做 CR

## 发布到 npm

1. 确认包名可用：`npm view codex-viewer`
2. 登录 npm：`npm login`
3. 发布：`npm publish --access public`

发布后即可全局安装：

```bash
npm install -g codex-viewer
```

## Roadmap

- 对接真实 Codex 原生事件 schema（减少启发式）
- token 时序图和调用链图
- 会话对比（A/B trace diff）
- PR 评论中的 trace 片段自动链接

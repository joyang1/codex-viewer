<h1 align="center">参与 codex-viewer 开发</h1>

<p align="center">
  <a href="../CONTRIBUTING.md">English</a> | <strong>简体中文</strong>
</p>

codex-viewer 负责观测 Codex。它应该展示 CLI 实际发送和接收的内容，而不是从聊天界面重新拼接历史。请始终区分原始请求与根据响应引用关联出的上下文。

## 本地运行

从最新的 `main` 创建分支。Codex 开发使用 `codex/*`，新功能和问题修复也可分别使用 `feat/*` 和 `fix/*`。例如：

```bash
git switch main
git pull --ff-only
git switch -c codex/trace-navigation
npm ci
npm start -- --port 3789
```

打开 [127.0.0.1:3789](http://127.0.0.1:3789)。运行环境和代理设置见[中文 README](./README.zh-CN.md)。

## 验证改动

```bash
npm test
npm run pack:check
```

修复问题时请补充回归测试。提交前检查打包文件列表，并根据改动范围验证以下交互：

- **请求追踪**：追踪一次请求、响应和工具结果。跨轮次对比原始请求和关联上下文，包括压缩后的请求。历史缺失时明确标注，不自行补全。
- **对话工作区**：发送并停止任务。切换会话后，确认请求追踪跟随当前会话更新。
- **界面**：检查中英文及深浅色主题。展开、复制并下载完整 JSON，确认折叠节点不会改变导出内容。
- **命令行**：如果改动涉及打包或启动流程，请在干净目录中测试打包后的 CLI。

抓取示例与限制见[上下文验证方法](./context-verification.md)和 [Codex 协议对照](./upstream-compatibility.md)。

## 提交拉取请求

1. 检查差异，只暂存本次改动。不要提交凭据、证书、私钥、本地日志、临时文件、`.codex-viewer/mitm-ca/`、`.npm-cache/` 或 `node_modules/`。测试样例和截图使用模拟数据。
2. 用简短的提交信息概括改动，然后执行 `git push -u origin HEAD`。
3. 向 `main` 提交草稿 PR。Codex 开发的 PR 标题可写成 `[codex] 让请求追踪跟随当前会话`。
4. 说明解决的问题、用户可见的变化、验证步骤和已知限制。检查通过后标记为可评审，评审通过后再合并。

### Codex 署名

对于由 Codex 编写的改动，在仓库中执行一次 `sh .github/ai_commit_config.sh`，之后可用 `git codex-commit -m "改动摘要"` 代替 `git commit`。脚本只在当前仓库添加命令别名，不修改你的 Git 身份。共同完成的改动请保留自己的作者身份，在提交信息末尾空一行，再加上 `Co-authored-by: Codex <noreply@openai.com>`。压缩合并 PR 时请保留这行署名。

## 发布版本

本节仅供维护者使用。推送到 `main`、推送匹配 `v*` 的标签或手动触发时，[发布工作流](https://github.com/joyang1/codex-viewer/blob/main/.github/workflows/publish.yml)会运行测试并检查打包内容。如果本地版本与 npm 最新版本相同，就跳过发布。

1. 在 [npm 包设置](https://www.npmjs.com/package/@tommyyang94/codex-viewer)中核对[可信发布者](https://docs.npmjs.com/trusted-publishers/)。选择 GitHub Actions，所有者填 `joyang1`，仓库填 `codex-viewer`，工作流文件名填 `publish.yml`，环境留空。工作流需要执行 `npm publish` 的权限。
2. 在发布分支上，补丁版本可用 `npm version patch --no-git-tag-version` 更新，其他版本按需指定。PR 应同时包含 `package.json` 和 `package-lock.json` 的版本变更。
3. 合并后检查[工作流运行结果](https://github.com/joyang1/codex-viewer/actions/workflows/publish.yml)，再用 `npm view @tommyyang94/codex-viewer version` 确认已发布的版本。

### 发布失败时

上传时收到 `404` 不一定表示包不存在。重试前先核对包名和可信发布者设置。本机的 `npm whoami` 只检查个人登录状态，不能验证工作流身份。

如需本地发布，请使用已通过评审且没有未提交改动的代码。先确认该版本尚未发布，且登录账号具备发布权限。请在浏览器或终端中完成身份验证，不要在 PR 或聊天中发送验证信息。

```bash
npm login --registry=https://registry.npmjs.org
npm whoami --registry=https://registry.npmjs.org
npm ci
npm test
npm run pack:check
npm publish --access public --registry=https://registry.npmjs.org
npm view @tommyyang94/codex-viewer version --registry=https://registry.npmjs.org
```

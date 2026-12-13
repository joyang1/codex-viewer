# Contributing To codex-viewer

## Branch Strategy

- `main`：稳定分支，只接收已通过验证和代码评审的改动
- `codex/*`：Codex 或日常开发分支
- `feat/*`、`fix/*`：也可以保留给人工开发使用

推荐分支命名：

```bash
codex/<short-description>
```

例如：

```bash
codex/real-gpt-trace
codex/npm-release
fix/json-modal-scroll
```

## Local Development Checklist

开始开发前：

```bash
npm install
```

提交前至少执行：

```bash
npm test
npm run pack:check
```

如果改动涉及前端界面，建议额外手动检查：

- `codex input`
- `request visualization`
- `timeline`
- `protocol`
- `view json`

## Pull Request Workflow

1. 从 `main` 创建新分支

```bash
git checkout main
git pull
git checkout -b codex/<short-description>
```

2. 完成开发与自测

3. 提交代码

```bash
git add .
git commit -m "short summary"
```

4. 推送分支

```bash
git push -u origin HEAD
```

5. 创建 Draft PR

PR 标题建议：

```text
[codex] short summary
```

6. 在 PR 描述中写清楚：

- 改了什么
- 为什么要改
- 用户能看到什么变化
- 如何验证
- 是否有风险或已知限制

7. 完成 Code Review 后再转为 Ready for review / 合并

## PR Review Focus

评审时重点看：

- 是否影响请求拦截链路
- request / response / tool call / tool response 展示是否清晰
- 多轮上下文是否被正确保留
- npm CLI 安装与启动是否仍然可用
- 是否引入了敏感文件、证书、私钥或本地缓存

## Sensitive Files

以下文件或目录不要提交：

- `.codex-viewer/mitm-ca/`
- `.npm-cache/`
- `node_modules/`
- 本地日志、临时文件、证书和私钥

## Release Flow

默认推荐用 GitHub Actions 发布，而不是本地发布。

### GitHub Actions Release

1. 确保默认分支已经包含：
   - `.github/workflows/publish.yml`
2. 在 npm 包 `@tommyyang94/codex-viewer` 的设置中配置 Trusted Publisher：
   - GitHub user/org: `joyang1`
   - repository: `codex-viewer`
   - workflow filename: `publish.yml`
3. 在 `main` 上提升版本并推送：

```bash
git checkout main
git pull
npm version patch
git push origin main --follow-tags
```

4. GitHub Actions 会在推到 `main` 后自动运行
5. 如果该版本尚未发布，会自动发布到 npm
6. 如果该版本已经存在，会自动跳过发布

### Local Fallback Release

如果必须本地发布，再执行：

```bash
npm whoami
npm test
npm run pack:check
npm publish --access public --otp=<6-digit-code>
```

如果账号启用了 2FA，本地发布必须补 `--otp=<code>`。

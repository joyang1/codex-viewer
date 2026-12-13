<h1 align="center">Contributing to codex-viewer</h1>

<p align="center">
  <strong>English</strong> | <a href="./docs/CONTRIBUTING.zh-CN.md">简体中文</a>
</p>

codex-viewer observes Codex. It should show what the CLI actually sent and received, not rebuild conversation history from the chat UI. Keep captured requests separate from context inferred by linking responses.

## Run locally

Start from an up-to-date `main`. Use `codex/*` for Codex work, or `feat/*` and `fix/*` for features and fixes. For example:

```bash
git switch main
git pull --ff-only
git switch -c codex/trace-navigation
npm ci
npm start -- --port 3789
```

Open [127.0.0.1:3789](http://127.0.0.1:3789). See the [README](./README.md) for prerequisites and proxy setup.

## Verify your change

```bash
npm test
npm run pack:check
```

Add a regression test for a bug fix. Review the package file list before submitting. For changes to the viewer, check the relevant interactions:

- **Capture:** Trace a request, its response and a tool result. Compare the raw request with the linked context across turns, including after compaction. Flag missing history rather than filling it in.
- **Workspace:** Send and stop a task. Switch conversations and check that the trace follows the active conversation.
- **Interface:** Check both languages and color schemes. Expand, copy and download the full JSON. Verify that folding a node does not change the export.
- **CLI:** If packaging or startup changed, test the packed CLI in a clean directory.

See the [verification guide](./docs/context-verification.md) and [Codex protocol notes](./docs/upstream-compatibility.md) for capture examples and limitations.

## Open a pull request

1. Review your diff and stage only the intended files. Keep credentials, certificates, private keys, local logs, temporary files, `.codex-viewer/mitm-ca/`, `.npm-cache/` and `node_modules/` out of Git. Use synthetic data in fixtures and screenshots.
2. Commit with a short summary and run `git push -u origin HEAD`.
3. Open a draft PR against `main`. For Codex work, use a title such as `[codex] Keep the trace in sync with the conversation`.
4. Describe the problem, user-visible changes, verification steps and known limitations. Mark the PR ready for review when checks pass. Merge only after review.

### Credit Codex

For a change authored by Codex, run `sh .github/ai_commit_config.sh` once in the checkout, then use `git codex-commit -m "Summary"` instead of `git commit`. This installs a repository-local alias without changing your Git identity. For a shared change, keep your own authorship and add `Co-authored-by: Codex <noreply@openai.com>` after a blank line in the commit message. Preserve that line when squashing a PR.

## Publish a release

For maintainers only. The [publish workflow](https://github.com/joyang1/codex-viewer/blob/main/.github/workflows/publish.yml) runs on pushes to `main`, tags matching `v*` and manual dispatches. It tests the checkout, checks the tarball and skips publishing when the local version matches npm's latest version.

1. In the [npm package settings](https://www.npmjs.com/package/@tommyyang94/codex-viewer), check the [trusted publisher](https://docs.npmjs.com/trusted-publishers/). Select GitHub Actions, owner `joyang1`, repository `codex-viewer`, filename `publish.yml` and no environment. The workflow needs permission to run `npm publish`.
2. On a release branch, use `npm version patch --no-git-tag-version` for a patch release, or choose the appropriate version. Include both `package.json` and `package-lock.json` in the PR.
3. After the merge, check the [workflow run](https://github.com/joyang1/codex-viewer/actions/workflows/publish.yml) and verify the published version with `npm view @tommyyang94/codex-viewer version`.

### If publishing fails

A registry `404` during upload does not necessarily mean the package is missing. Check the package name and trusted publisher settings before retrying. Local `npm whoami` checks your own login, not the workflow's identity.

For a local release, use a clean checkout of the reviewed version. Confirm the version is not already published and the signed-in account has publish access. Complete authentication in your browser or terminal, never in a PR or chat.

```bash
npm login --registry=https://registry.npmjs.org
npm whoami --registry=https://registry.npmjs.org
npm ci
npm test
npm run pack:check
npm publish --access public --registry=https://registry.npmjs.org
npm view @tommyyang94/codex-viewer version --registry=https://registry.npmjs.org
```

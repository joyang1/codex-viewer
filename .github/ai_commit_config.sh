#!/bin/sh
# Keep the developer's identity for ordinary commits, including in other worktrees.
git config --local alias.codex-commit 'commit --author="Codex <noreply@openai.com>"'

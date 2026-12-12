#!/bin/sh
# run-ruff.sh: runs the pinned Ruff through uv, or a Ruff on PATH if uv is missing.
RUFF_VERSION=0.17.7

if command -v uvx >/dev/null 2>&1; then
  exec uvx --quiet "ruff@$RUFF_VERSION" "$@"
elif command -v ruff >/dev/null 2>&1; then
  exec ruff "$@"
fi
echo "run-ruff: install uv (https://docs.astral.sh/uv/) or ruff $RUFF_VERSION to commit Python files." >&2
exit 1

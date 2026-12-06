#!/usr/bin/env bash
# The type declarations of Claude Code's mod API, for `npm run check`.
# They are Anthropic's and are not kept in this repository: this fetches the
# file of the version the mod is tested on into .tools/ (git-ignored).
set -euo pipefail
VERSION="${CLAUDE_CODE_VERSION:-2.1.337}"
TARGET="$(dirname "$0")/../.tools/claude-code-types"
mkdir -p "$TARGET"
curl -fsSL "https://raw.githubusercontent.com/anthropics/claude-code/v${VERSION}/mods/types/claude-code.d.ts" \
	-o "$TARGET/claude-code.d.ts"
echo "claude-code.d.ts of ${VERSION} is in ${TARGET}"

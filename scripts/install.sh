#!/bin/sh
# Link the CLI into ~/.local/bin and the add-analytics skill into ~/.claude/skills.
set -e
root=$(cd "$(dirname "$0")/.." && pwd)
mkdir -p "$HOME/.local/bin" "$HOME/.claude/skills"
ln -sfn "$root/bin/tally.mjs" "$HOME/.local/bin/tally"
ln -sfn "$root/skills/add-analytics" "$HOME/.claude/skills/add-analytics"
echo "Installed: tally, skill add-analytics"

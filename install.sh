#!/bin/bash
# Install the Claude conversation panel for Rex on this machine.
#
#   ./install.sh               link the scripts, add the Claude Code hooks and the Rex key binding
#   ./install.sh --uninstall   remove all three
#
# Safe to run again: it replaces what an earlier install added instead of adding it twice.

set -euo pipefail

REPO="$(cd "$(dirname "$0")" && pwd)"
DEST="$HOME/.claude/rex-panel"
SETTINGS="$HOME/.claude/settings.json"
REX_INIT="${REX_CONFIG:-${XDG_CONFIG_HOME:-$HOME/.config}/rex/init.lua}"
BEGIN='-- >>> rex-pane'
END='-- <<< rex-pane'

need() { command -v "$1" >/dev/null 2>&1 || { echo "rex-pane: '$1' is not installed or not on PATH" >&2; exit 1; }; }

backup_once() { [ -f "$1" ] && [ ! -f "$1.bak-rex-pane" ] && cp "$1" "$1.bak-rex-pane" || true; }

# Drop the hooks an earlier install added (any hook whose command runs rex-panel.sh).
strip_hooks() {
  jq '
    def strip: map(select(([.hooks[]?.command // ""] | any(test("rex-panel\\.sh"))) | not));
    if .hooks then
      .hooks.SessionStart = ((.hooks.SessionStart // []) | strip)
      | .hooks.SessionEnd = ((.hooks.SessionEnd // []) | strip)
    else . end'
}

# Print init.lua without the block between the markers.
strip_lua() { awk -v b="$BEGIN" -v e="$END" '$0==b{skip=1;next} $0==e{skip=0;next} !skip' "$1"; }

reload_rex() {
  [ "${REX_PANE_NO_RELOAD:-}" = 1 ] && return 0
  if rex config check "$REX_INIT" >/dev/null; then rex config reload >/dev/null && echo "Reloaded the Rex config."
  else echo "rex-pane: 'rex config check' reported errors in $REX_INIT" >&2; return 1; fi
}

if [ "${1:-}" = "--uninstall" ]; then
  if [ -f "$SETTINGS" ]; then
    tmp="$(mktemp)"; strip_hooks < "$SETTINGS" > "$tmp" && mv "$tmp" "$SETTINGS"
    echo "Removed the hooks from $SETTINGS."
  fi
  if [ -f "$REX_INIT" ]; then
    tmp="$(mktemp)"; strip_lua "$REX_INIT" > "$tmp" && mv "$tmp" "$REX_INIT"
    echo "Removed the key binding from $REX_INIT."
    command -v rex >/dev/null 2>&1 && reload_rex || true
  fi
  rm -f "$DEST/panel.js" "$DEST/rex-panel.sh" "$DEST/panel.log"
  rm -rf "$DEST/state"
  rmdir "$DEST" 2>/dev/null || true
  echo "Uninstalled. Open panels close when their Claude session ends."
  exit 0
fi

need jq
need node
need rex

# 1. Scripts: symlinks, so a git pull updates the installed panel.
mkdir -p "$DEST/state"
chmod +x "$REPO/panel.js" "$REPO/rex-panel.sh"
for f in panel.js rex-panel.sh; do ln -sfn "$REPO/$f" "$DEST/$f"; done
echo "Linked $DEST -> $REPO."

# 2. Claude Code hooks.
mkdir -p "$(dirname "$SETTINGS")"
[ -f "$SETTINGS" ] || echo '{}' > "$SETTINGS"
backup_once "$SETTINGS"
tmp="$(mktemp)"
strip_hooks < "$SETTINGS" | jq --slurpfile add "$REPO/config/claude-settings.json" '
  .hooks.SessionStart = ((.hooks.SessionStart // []) + $add[0].hooks.SessionStart)
  | .hooks.SessionEnd = ((.hooks.SessionEnd // []) + $add[0].hooks.SessionEnd)' > "$tmp"
mv "$tmp" "$SETTINGS"
echo "Added the SessionStart and SessionEnd hooks to $SETTINGS."

# 3. Rex action and key binding.
mkdir -p "$(dirname "$REX_INIT")"
touch "$REX_INIT"
backup_once "$REX_INIT"
tmp="$(mktemp)"
{ strip_lua "$REX_INIT"; echo; cat "$REPO/config/init.lua"; } | cat -s > "$tmp"
mv "$tmp" "$REX_INIT"
echo "Added the claude_panel action and shift+cmd+i to $REX_INIT."
reload_rex

echo
echo "Done. New Claude sessions in wide Rex panes get the panel; shift+cmd+i toggles it."
echo "Sessions that were already running need a restart (exit, then 'claude --continue')."

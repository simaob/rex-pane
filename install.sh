#!/bin/bash
# Install the Claude conversation panel for Rex on this machine.
#
#   ./install.sh                  link the scripts, add the Claude Code hooks, wrap the status line,
#                                 add the Rex key binding, and add the menu bar item if SwiftBar is installed
#   ./install.sh --with-swiftbar  the same, installing SwiftBar with Homebrew first (macOS)
#   ./install.sh --uninstall      remove all of it
#
# Safe to run again: it replaces what an earlier install added instead of adding it twice.

set -euo pipefail

REPO="$(cd "$(dirname "$0")" && pwd)"
DEST="$HOME/.claude/rex-panel"
SETTINGS="$HOME/.claude/settings.json"
REX_INIT="${REX_CONFIG:-${XDG_CONFIG_HOME:-$HOME/.config}/rex/init.lua}"
WRAPPER='bash "$HOME/.claude/rex-panel/statusline.sh"'
SWIFTBAR_PLUGIN="claude-usage.30s.sh"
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

swiftbar_dir() {
  local d
  d="$(defaults read com.ameba.SwiftBar PluginDirectory 2>/dev/null || true)"
  printf '%s' "${d/#\~/$HOME}"
}

swiftbar_installed() { [ "$(uname)" = Darwin ] && { [ -d /Applications/SwiftBar.app ] || [ -d "$HOME/Applications/SwiftBar.app" ]; }; }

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
  # Put the status line back as it was before the install.
  if [ -f "$SETTINGS" ] && jq -e '.statusLine.command // "" | test("rex-panel/statusline\\.sh")' "$SETTINGS" >/dev/null; then
    tmp="$(mktemp)"
    if [ -s "$DEST/statusline-inner" ]; then
      jq --arg c "$(cat "$DEST/statusline-inner")" '.statusLine.command = $c' "$SETTINGS" > "$tmp"
    else
      jq 'del(.statusLine)' "$SETTINGS" > "$tmp"
    fi
    mv "$tmp" "$SETTINGS"
    echo "Restored your status line in $SETTINGS."
  fi
  sb="$(swiftbar_dir)"
  if [ -n "$sb" ] && [ -L "$sb/$SWIFTBAR_PLUGIN" ]; then
    rm -f "$sb/$SWIFTBAR_PLUGIN"
    open -g "swiftbar://refreshallplugins" 2>/dev/null || true
    echo "Removed the menu bar item."
  fi
  rm -f "$DEST/panel.js" "$DEST/rex-panel.sh" "$DEST/usage.js" "$DEST/statusline.sh" \
    "$DEST/statusline-inner" "$DEST/usage.json" "$DEST/panel.log"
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
chmod +x "$REPO/panel.js" "$REPO/rex-panel.sh" "$REPO/usage.js" "$REPO/statusline.sh" "$REPO/swiftbar/$SWIFTBAR_PLUGIN"
for f in panel.js rex-panel.sh usage.js statusline.sh; do ln -sfn "$REPO/$f" "$DEST/$f"; done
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

# 3. Status line: keep your command, and wrap it so it also saves the plan usage.
current="$(jq -r '.statusLine.command // empty' "$SETTINGS")"
if [[ "$current" != *rex-panel/statusline.sh* ]]; then
  printf '%s' "$current" > "$DEST/statusline-inner"
  tmp="$(mktemp)"
  jq --arg c "$WRAPPER" '.statusLine = ((.statusLine // {type: "command", padding: 0}) + {type: "command", command: $c})' "$SETTINGS" > "$tmp"
  mv "$tmp" "$SETTINGS"
  if [ -n "$current" ]; then echo "Wrapped your status line ($current) to save the plan usage."
  else echo "Added a status line that saves the plan usage (it prints nothing)."; fi
else
  echo "The status line is already wrapped (your own command: $(cat "$DEST/statusline-inner" 2>/dev/null))."
fi

# 4. Rex action and key binding.
mkdir -p "$(dirname "$REX_INIT")"
touch "$REX_INIT"
backup_once "$REX_INIT"
tmp="$(mktemp)"
{ strip_lua "$REX_INIT"; echo; cat "$REPO/config/init.lua"; } | cat -s > "$tmp"
mv "$tmp" "$REX_INIT"
echo "Added the claude_panel action and shift+cmd+i to $REX_INIT."
reload_rex

# 5. Menu bar item, through SwiftBar (macOS).
if [ "${1:-}" = "--with-swiftbar" ] && ! swiftbar_installed; then
  need brew
  brew install --cask swiftbar
fi
if swiftbar_installed; then
  sb="$(swiftbar_dir)"
  if [ -z "$sb" ]; then
    # SwiftBar asks for a plugin folder on first launch unless one is set.
    sb="$HOME/.config/swiftbar/plugins"
    defaults write com.ameba.SwiftBar PluginDirectory "$sb"
  fi
  mkdir -p "$sb"
  ln -sfn "$REPO/swiftbar/$SWIFTBAR_PLUGIN" "$sb/$SWIFTBAR_PLUGIN"
  open -g -a SwiftBar 2>/dev/null || true
  open -g "swiftbar://refreshallplugins" 2>/dev/null || true
  echo "Added the Claude usage item to the menu bar (SwiftBar plugin in $sb)."
else
  echo "SwiftBar isn't installed, so no menu bar item. Run ./install.sh --with-swiftbar to add it."
fi

echo
echo "Done. New Claude sessions in wide Rex panes get the panel; shift+cmd+i toggles it."
echo "Sessions that were already running need a restart (exit, then 'claude --continue')."

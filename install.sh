#!/bin/bash
# Install the Claude conversation panel for Rex and Zellij, whichever this machine has.
#
#   ./install.sh                  link the scripts, add the Claude Code hooks, wrap the status line,
#                                 add the Rex key binding, and add the menu bar item if SwiftBar is installed
#   ./install.sh --with-swiftbar  the same, installing SwiftBar with Homebrew first (macOS)
#   ./install.sh --zellij-key     the same, adding the key binding to Zellij too (see the README: on macOS
#                                 Zellij can crash when a key runs a command)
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
PICKUP_PLIST="$HOME/Library/LaunchAgents/com.rex-pane.pickup.plist"
BEGIN='-- >>> rex-pane'
END='-- <<< rex-pane'
ZJ_BEGIN='// >>> rex-pane'
ZJ_END='// <<< rex-pane'

have() { command -v "$1" >/dev/null 2>&1; }
need() { have "$1" || { echo "rex-pane: '$1' is not installed or not on PATH" >&2; exit 1; }; }

backup_once() { [ -f "$1" ] && [ ! -f "$1.bak-rex-pane" ] && cp "$1" "$1.bak-rex-pane" || true; }

# Drop the hooks an earlier install added (any hook whose command runs rex-panel.sh).
strip_hooks() {
  jq '
    def strip: map(select(([.hooks[]?.command // ""] | any(test("rex-panel\\.sh"))) | not));
    if .hooks then .hooks |= (map_values(strip) | with_entries(select(.value | length > 0))) else . end'
}

# Print a file without the block between two markers.
strip_block() { awk -v b="$2" -v e="$3" '$0==b{skip=1;next} $0==e{skip=0;next} !skip' "$1"; }
strip_lua() { strip_block "$1" "$BEGIN" "$END"; }

# The config file Zellij reads, whether or not it exists yet.
zellij_config() {
  local f
  f="$(zellij setup --check 2>/dev/null | sed -n 's/^\[LOOKING FOR CONFIG FILE FROM\]: "\(.*\)"$/\1/p')"
  printf '%s' "${f:-${ZELLIJ_CONFIG_DIR:-${XDG_CONFIG_HOME:-$HOME/.config}/zellij}/config.kdl}"
}

# Print the Zellij config with our key in it. Zellij reads one keybinds block, so the key goes inside
# yours if there is one. Fails if that block doesn't open on a line of its own.
add_zellij_key() {
  if ! grep -q '^keybinds' "$1"; then
    cat "$1"; echo; echo "$ZJ_BEGIN"; echo 'keybinds {'; cat "$REPO/config/zellij.kdl"; echo '}'; echo "$ZJ_END"
  elif grep -qE '^keybinds[^{]*\{[[:space:]]*(//.*)?$' "$1"; then
    awk -v b="$ZJ_BEGIN" -v e="$ZJ_END" -v f="$REPO/config/zellij.kdl" '{print}
      !done && /^keybinds[^{]*\{[[:space:]]*(\/\/.*)?$/ {print b; while ((getline line < f) > 0) print line; print e; done=1}' "$1"
  else return 1; fi
}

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
    have rex && reload_rex || true
  fi
  if have zellij; then
    zj="$(zellij_config)"
    if [ -f "$zj" ] && grep -qxF "$ZJ_BEGIN" "$zj"; then
      tmp="$(mktemp)"; strip_block "$zj" "$ZJ_BEGIN" "$ZJ_END" > "$tmp" && cat "$tmp" > "$zj"; rm -f "$tmp"
      echo "Removed the key binding from $zj."
    fi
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
  if [ -f "$PICKUP_PLIST" ]; then
    launchctl bootout "gui/$(id -u)" "$PICKUP_PLIST" 2>/dev/null || true
    rm -f "$PICKUP_PLIST"
    echo "Removed the school pickup reminder."
  fi
  rm -f "$DEST/panel.js" "$DEST/rex-panel.sh" "$DEST/usage.js" "$DEST/statusline.sh" "$DEST/pickup.js" \
    "$DEST/statusline-inner" "$DEST/usage.json" "$DEST/panel.log" "$DEST/pickup.log"
  rm -rf "$DEST/state"
  rmdir "$DEST" 2>/dev/null || true
  echo "Uninstalled. Open panels close when their Claude session ends."
  exit 0
fi

need jq
need node
have rex || have zellij || { echo "rex-pane: neither 'rex' nor 'zellij' is installed or on PATH" >&2; exit 1; }

# 1. Scripts: symlinks, so a git pull updates the installed panel.
mkdir -p "$DEST/state"
chmod +x "$REPO/panel.js" "$REPO/rex-panel.sh" "$REPO/usage.js" "$REPO/statusline.sh" "$REPO/pickup.js" "$REPO/swiftbar/$SWIFTBAR_PLUGIN"
for f in panel.js rex-panel.sh usage.js statusline.sh pickup.js; do ln -sfn "$REPO/$f" "$DEST/$f"; done
echo "Linked $DEST -> $REPO."

# 2. Claude Code hooks. Rex already knows what Claude is doing; Zellij needs a few more hooks for that.
mkdir -p "$(dirname "$SETTINGS")"
[ -f "$SETTINGS" ] || echo '{}' > "$SETTINGS"
backup_once "$SETTINGS"
hooks=("$REPO/config/claude-settings.json")
if have zellij; then hooks+=("$REPO/config/claude-settings-zellij.json"); fi
tmp="$(mktemp)"
strip_hooks < "$SETTINGS" | jq --slurpfile add <(cat "${hooks[@]}") '
  reduce ($add[].hooks | to_entries[]) as $e (.; .hooks[$e.key] = ((.hooks[$e.key] // []) + $e.value))' > "$tmp"
mv "$tmp" "$SETTINGS"
echo "Added the hooks to $SETTINGS."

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
if have rex; then
  mkdir -p "$(dirname "$REX_INIT")"
  touch "$REX_INIT"
  backup_once "$REX_INIT"
  tmp="$(mktemp)"
  { strip_lua "$REX_INIT"; echo; cat "$REPO/config/init.lua"; } | cat -s > "$tmp"
  mv "$tmp" "$REX_INIT"
  echo "Added the claude_panel action and shift+cmd+i to $REX_INIT."
  reload_rex
else
  echo "'rex' isn't on PATH, so no Rex key binding."
fi

# 4b. Zellij key binding: only when asked for, or when an earlier install added it.
if have zellij; then zj="$(zellij_config)"; fi
if have zellij && { [ "${1:-}" = "--zellij-key" ] || grep -qxF "$ZJ_BEGIN" "$zj" 2>/dev/null; }; then
  mkdir -p "$(dirname "$zj")"
  touch "$zj"
  backup_once "$zj"
  old="$(mktemp)"; tmp="$(mktemp)"
  strip_block "$zj" "$ZJ_BEGIN" "$ZJ_END" > "$old"
  if add_zellij_key "$old" > "$tmp" && zellij --config "$tmp" setup --check >/dev/null 2>&1; then
    cat "$tmp" > "$zj"   # not mv: the config may be a symlink into your dotfiles
    echo "Added shift+cmd+i to $zj."
  else
    echo "rex-pane: couldn't add the key to $zj, so it is unchanged. Add this to its keybinds block yourself:" >&2
    cat "$REPO/config/zellij.kdl" >&2
  fi
  rm -f "$old" "$tmp"
fi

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

# 6. School pickup reminder, through launchd (macOS), on a machine that has ~/.claude/rex-panel/pickup.
if [ "$(uname)" = Darwin ]; then
  launchctl bootout "gui/$(id -u)" "$PICKUP_PLIST" 2>/dev/null || true
  when="$(node "$REPO/pickup.js" --describe)"
  if [[ "$when" == off* ]]; then
    rm -f "$PICKUP_PLIST"
    echo "No school pickup reminder ($when; see the README)."
  else
    mkdir -p "$(dirname "$PICKUP_PLIST")"
    node "$REPO/pickup.js" --plist > "$PICKUP_PLIST"
    launchctl bootstrap "gui/$(id -u)" "$PICKUP_PLIST"
    echo "Added the school pickup reminder: $when."
  fi
fi

echo
echo "Done. New Claude sessions in wide panes get the panel. To open or close it yourself:"
if have rex; then echo "  Rex: shift+cmd+i"; fi
if have zellij; then echo "  Zellij: run ~/.claude/rex-panel/rex-panel.sh toggle in another pane of Claude's tab$(grep -qxF "$ZJ_BEGIN" "$zj" 2>/dev/null && echo ', or press shift+cmd+i' || true)"; fi
echo "Sessions that were already running need a restart (exit, then 'claude --continue')."

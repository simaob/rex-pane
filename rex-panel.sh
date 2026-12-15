#!/bin/bash
# Conversation panel for Claude Code sessions in Rex.
#
#   rex-panel.sh hook-start      SessionStart hook (JSON on stdin): record the session, open the panel on wide panes
#   rex-panel.sh hook-end        SessionEnd hook (JSON on stdin): close the panel when Claude exits
#   rex-panel.sh toggle BLOCK    open or close the panel for the Claude pane BLOCK (or the panel BLOCK itself)
#   rex-panel.sh open BLOCK      open the panel for the Claude pane BLOCK
#
# Set REX_PANEL_MIN_COLS to change the width above which the panel opens on its own (default 200).

set -u
export PATH="$HOME/.asdf/shims:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:$PATH"

DIR="$HOME/.claude/rex-panel"
STATE_DIR="$DIR/state"
LOG="$DIR/panel.log"
MIN_COLS="${REX_PANEL_MIN_COLS:-200}"
RATIO="${REX_PANEL_RATIO:-26}"
mkdir -p "$STATE_DIR"

REX="$(command -v rex 2>/dev/null)"
[ -z "$REX" ] && REX="$HOME/Library/Application Support/com.superlogical.rex/RexServer/Versions/Current/Rex Server.app/Contents/MacOS/rex"
export REX_PANEL_REX="$REX"

log() { printf '%s %s\n' "$(date '+%F %T')" "$*" >> "$LOG"; }

state_file() { printf '%s/%s.json' "$STATE_DIR" "$(printf '%s' "$1" | tr -c 'A-Za-z0-9_-' '_')"; }

block_alive() { [ -n "${1:-}" ] && "$REX" block inspect "$1" --json >/dev/null 2>&1; }

panel_of() { jq -r '.panel_block // empty' "$1" 2>/dev/null; }

open_panel() {
  local block="$1" sf
  sf="$(state_file "$block")"
  [ -f "$sf" ] || { log "open: no Claude session recorded for $block"; return 1; }
  if block_alive "$(panel_of "$sf")"; then return 0; fi
  local out panel session
  out="$("$REX" split -b "$block" --split=right --ratio "$RATIO" --focus=false --label Conversation \
    --json -- node "$DIR/panel.js" "$block" 2>>"$LOG")" || { log "open: split failed for $block"; return 1; }
  panel="$(printf '%s' "$out" | jq -r '.block_ids[0] // empty')"
  session="$("$REX" block inspect "$block" --json 2>/dev/null | jq -r '.session_id // empty')"
  # The split ignores --ratio in the Mac app, so move the border afterwards.
  if [ -n "$panel" ] && [ -n "$session" ]; then
    "$REX" api call -s "$session" session.resize_pane "$(jq -nc --arg s "$session" --arg a "$block" --arg b "$panel" \
      --argjson r "$(awk -v p="$RATIO" 'BEGIN{print 1-p/100}')" \
      '{session_id:$s, direction:"horizontal", before_block_id:$a, after_block_id:$b, ratio:$r}')" >/dev/null 2>>"$LOG"
  fi
}

close_panel() {
  local sf="$1" panel
  panel="$(panel_of "$sf")"
  if block_alive "$panel"; then "$REX" block close "$panel" >/dev/null 2>&1; fi
  local tmp="$sf.$$"
  jq 'del(.panel_block)' "$sf" > "$tmp" 2>/dev/null && mv "$tmp" "$sf"
}

case "${1:-}" in
  hook-start)
    input="$(cat)"
    [ -n "${REX_BLOCK:-}" ] || exit 0
    sf="$(state_file "$REX_BLOCK")"
    tmp="$sf.$$"
    prev='{}'; [ -f "$sf" ] && prev="$(cat "$sf")"
    printf '%s' "$input" | jq --argjson prev "$prev" --arg block "$REX_BLOCK" \
      '$prev + {claude_block: $block, session_id, transcript_path, cwd, source, updated: (now|todate)}' > "$tmp" \
      && mv "$tmp" "$sf" || { rm -f "$tmp"; exit 0; }
    # Already showing a panel: it follows the new transcript on its own.
    block_alive "$(panel_of "$sf")" && exit 0
    cols="$("$REX" block call -b "$REX_BLOCK" size 2>/dev/null | jq -r '.columns // 0')"
    if [ "${cols:-0}" -ge "$MIN_COLS" ]; then open_panel "$REX_BLOCK"; fi
    exit 0
    ;;
  hook-end)
    input="$(cat)"
    [ -n "${REX_BLOCK:-}" ] || exit 0
    reason="$(printf '%s' "$input" | jq -r '.reason // empty')"
    # /clear ends one session and starts the next in the same pane: keep the panel.
    [ "$reason" = "clear" ] && exit 0
    sf="$(state_file "$REX_BLOCK")"
    [ -f "$sf" ] || exit 0
    close_panel "$sf"
    rm -f "$sf"
    exit 0
    ;;
  toggle)
    b="${2:-}"
    [ -n "$b" ] || { echo "usage: $0 toggle BLOCK" >&2; exit 2; }
    sf="$(state_file "$b")"
    if [ ! -f "$sf" ]; then
      # Maybe BLOCK is a panel: find the Claude pane it belongs to.
      sf="$(grep -l "\"panel_block\": \"$b\"" "$STATE_DIR"/*.json 2>/dev/null | head -1)"
    fi
    if [ -z "$sf" ] || [ ! -f "$sf" ]; then
      # Maybe the focus is elsewhere in a window that holds a Claude pane.
      win="$("$REX" block inspect "$b" --json 2>/dev/null | jq -r '.block.window_id // empty')"
      for f in "$STATE_DIR"/*.json; do
        [ -f "$f" ] || continue
        cb="$(jq -r '.claude_block' "$f")"
        if [ -n "$win" ] && [ "$("$REX" block inspect "$cb" --json 2>/dev/null | jq -r '.block.window_id // empty')" = "$win" ]; then sf="$f"; break; fi
      done
    fi
    [ -n "$sf" ] && [ -f "$sf" ] || { echo "No Claude session in this tab" >&2; exit 1; }
    if block_alive "$(panel_of "$sf")"; then close_panel "$sf"; else open_panel "$(jq -r '.claude_block' "$sf")"; fi
    ;;
  open)
    open_panel "${2:?block}"
    ;;
  *)
    sed -n '2,10p' "$0"; exit 2
    ;;
esac

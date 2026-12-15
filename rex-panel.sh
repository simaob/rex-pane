#!/bin/bash
# Conversation panel for Claude Code sessions in Rex or Zellij.
#
#   rex-panel.sh hook-start      SessionStart hook (JSON on stdin): record the session, open the panel on wide panes
#   rex-panel.sh hook-end        SessionEnd hook (JSON on stdin): close the panel when Claude exits
#   rex-panel.sh hook-status     the other hooks (JSON on stdin), in Zellij only: record what Claude is doing
#   rex-panel.sh toggle [BLOCK]  open or close the panel for the Claude pane BLOCK (or the panel BLOCK itself)
#   rex-panel.sh open BLOCK      open the panel for the Claude pane BLOCK
#
# BLOCK is a Rex block id, or zellij:<session>:<pane number>. Without it, toggle looks for Claude in this tab.
# Set REX_PANEL_MIN_COLS to change the width above which the panel opens on its own (default 200).

set -u

# The pane this runs in. Zellij comes first: in Zellij inside Rex, REX_BLOCK is the pane around all of Zellij.
if [ -n "${ZELLIJ_PANE_ID:-}" ] && [ -n "${ZELLIJ_SESSION_NAME:-}" ]; then HERE="zellij:$ZELLIJ_SESSION_NAME:$ZELLIJ_PANE_ID"
else HERE="${REX_BLOCK:-}"; fi

# This one runs on every tool call, so leave early where it has nothing to do.
if [ "${1:-}" = hook-status ] && [[ "$HERE" != zellij:* ]]; then exit 0; fi

export PATH="$HOME/.asdf/shims:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:$PATH:$HOME/.cargo/bin"

DIR="$HOME/.claude/rex-panel"
STATE_DIR="$DIR/state"
LOG="$DIR/panel.log"
MIN_COLS="${REX_PANEL_MIN_COLS:-200}"
RATIO="${REX_PANEL_RATIO:-26}"
mkdir -p "$STATE_DIR"

log() { printf '%s %s\n' "$(date '+%F %T')" "$*" >> "$LOG"; }

state_file() { printf '%s/%s.json' "$STATE_DIR" "$(printf '%s' "$1" | tr -c 'A-Za-z0-9_-' '_')"; }

# ---------- Rex ----------

REX="$(command -v rex 2>/dev/null)"
[ -z "$REX" ] && REX="$HOME/Library/Application Support/com.superlogical.rex/RexServer/Versions/Current/Rex Server.app/Contents/MacOS/rex"

block_alive() { [ -n "${1:-}" ] && "$REX" block inspect "$1" --json >/dev/null 2>&1; }

panel_of() { jq -r '.panel_block // empty' "$1" 2>/dev/null; }

rex_open() {
  local block="$1" out panel session
  export REX_PANEL_REX="$REX"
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

# The state file of the Claude pane that BLOCK belongs to: itself, its panel, or a pane in the same tab.
rex_find() {
  local b="$1" sf win f cb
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
  printf '%s' "$sf"
}

# ---------- Zellij ----------
# Pane numbers change when Zellij brings back a dead session, so a panel is always found by
# the command it runs, never by a number saved earlier: that could be your editor by now.

# zj BLOCK ACTION...: always name the session. Without -s, zellij hangs in a session that was renamed.
# It exits 1 when it can't find the session, which happens now and then while Zellij is busy: try again.
zj() {
  local s="${1#zellij:}" out rc=1 n
  shift
  for n in 1 2 3 4; do
    out="$(zellij -s "${s%:*}" action "$@" </dev/null 2>&1)"; rc=$?
    [ "$rc" = 1 ] || break
    sleep 0.2
  done
  if [ "$rc" = 0 ]; then printf '%s\n' "$out"; elif [ "$rc" != 2 ]; then log "zellij $1 failed ($rc): ${out%%$'\n'*}"; fi
  return "$rc"
}

zj_panes() { zj "$1" list-panes --json --all | jq -c '[.[] | select(.is_plugin | not)]'; }

# The pane number of the running panel for the Claude pane BLOCK.
zj_panel() {
  zj_panes "$1" | jq -r --arg b "$1" 'first(.[]
    | select((.terminal_command // "" | endswith("/rex-panel/panel.js " + $b)) and (.is_held or .exited | not)) | .id)'
}

# A session that Zellij brought back has its old panels waiting for Enter: close the ones in this tab.
zj_close_old() {
  local id
  zj_panes "$1" | jq -r --arg p "${1##*:}" '(.[] | select((.id | tostring) == $p) | .tab_id) as $tab
    | .[] | select(.tab_id == $tab and .is_held and (.terminal_command // "" | contains("/rex-panel/panel.js zellij:"))) | .id' |
    while read -r id; do zj "$1" close-pane -p "terminal_$id" >/dev/null; done
}

zj_open() {
  local block="$1" id wide n v tab settings=()
  tab="$(zj_panes "$block" | jq -r --arg p "${block##*:}" '.[] | select((.id | tostring) == $p and (.is_floating | not)) | .tab_id')"
  [ -n "$tab" ] || { echo "Claude is in a floating pane, so there is no room beside it" >&2; return 1; }
  # Zellij (0.45) loses a pane split off while floating panes show, and the key's own pane is one.
  zj "$block" hide-floating-panes --tab-id "$tab" >/dev/null
  # The new pane gets Zellij's environment, not this one: hand it the panel's settings.
  while IFS= read -r v; do settings+=("$v"); done < <(env | grep '^REX_PANEL_')
  # It starts in DIR so that a project's .tool-versions doesn't pick the node it runs on.
  id="$(ZELLIJ_PANE_ID="${block##*:}" zj "$block" new-pane -d right --near-current-pane --no-focus --close-on-exit \
    --name Conversation --cwd "$DIR" -- env ${settings[@]+"${settings[@]}"} node "$DIR/panel.js" "$block")" \
    && [[ "$id" == terminal_* ]] || { log "open: new-pane failed for $block"; return 1; }
  # Zellij splits in half, and moves a border by 5% of the tab at a time. Measure before each step:
  # the sizes can lag behind a pane that has just opened or closed.
  for n in 1 2 3 4 5 6 7 8 9 10 11 12; do
    wide="$(zj_panes "$block" | jq -r --arg c "${block##*:}" --arg p "${id#terminal_}" --argjson r "$RATIO" '
      (.[] | select((.id | tostring) == $p)) as $panel | (.[] | select((.id | tostring) == $c)) as $claude
      | ([.[] | select(.tab_id == $panel.tab_id and (.is_floating | not)) | .pane_x + .pane_columns] | max) as $tab
      | $panel.pane_columns - ($panel.pane_columns + $claude.pane_columns) * $r / 100 > $tab * 0.025')"
    case "$wide" in
      true) zj "$block" resize -p "$id" decrease left >/dev/null || break ;;
      false) break ;;
      *) sleep 0.1 ;;
    esac
  done
}

# The state file of the Claude pane in BLOCK's tab, the focused one first.
zj_find() {
  local b sf
  while IFS= read -r b; do
    sf="$(state_file "$b")"
    [ -f "$sf" ] && { printf '%s' "$sf"; return; }
  done < <(zj_panes "$1" | jq -r --arg prefix "${1%:*}:" --arg p "${1##*:}" '(.[] | select((.id | tostring) == $p) | .tab_id) as $tab
    | [.[] | select(.tab_id == $tab and (.is_held | not))] | sort_by(.is_focused | not) | .[]
    | (.terminal_command // "") as $cmd
    | if $cmd | contains("/rex-panel/panel.js zellij:") then $cmd | sub("^.*/rex-panel/panel\\.js "; "")
      elif .pane_command // "" | test("claude") then $prefix + (.id | tostring) else empty end')
}

# ---------- both ----------

columns() {
  case "$1" in
    zellij:*) zj_panes "$1" | jq -r --arg p "${1##*:}" '.[] | select((.id | tostring) == $p) | .pane_content_columns' ;;
    *) "$REX" block call -b "$1" size 2>/dev/null | jq -r '.columns // 0' ;;
  esac
}

panel_alive() {
  local block; block="$(jq -r '.claude_block // empty' "$1" 2>/dev/null)"
  case "$block" in
    zellij:*) [ -n "$(zj_panel "$block")" ] ;;
    *) block_alive "$(panel_of "$1")" ;;
  esac
}

open_panel() {
  local block="$1" sf
  sf="$(state_file "$block")"
  [ -f "$sf" ] || { log "open: no Claude session recorded for $block"; return 1; }
  panel_alive "$sf" && return 0
  case "$block" in
    zellij:*) zj_close_old "$block"; zj_open "$block" ;;
    *) rex_open "$block" ;;
  esac
}

close_panel() {
  local sf="$1" block panel
  block="$(jq -r '.claude_block // empty' "$sf")"
  if [[ "$block" == zellij:* ]]; then
    panel="$(zj_panel "$block")"
    [ -n "$panel" ] && zj "$block" close-pane -p "terminal_$panel" >/dev/null
    return 0
  fi
  panel="$(panel_of "$sf")"
  if block_alive "$panel"; then "$REX" block close "$panel" >/dev/null 2>&1; fi
  local tmp="$sf.$$"
  jq 'del(.panel_block)' "$sf" > "$tmp" 2>/dev/null && mv "$tmp" "$sf"
}

case "${1:-}" in
  hook-start)
    input="$(cat)"
    [ -n "$HERE" ] || exit 0
    sf="$(state_file "$HERE")"
    tmp="$sf.$$"
    prev='{}'; [ -f "$sf" ] && prev="$(cat "$sf")"
    printf '%s' "$input" | jq --argjson prev "$prev" --arg block "$HERE" \
      '$prev + {claude_block: $block, session_id, transcript_path, cwd, source, updated: (now|todate)}' > "$tmp" \
      && mv "$tmp" "$sf" || { rm -f "$tmp"; exit 0; }
    # Compaction starts a "session" in the middle of a turn; the others start idle.
    [ "$(jq -r '.source' "$sf")" = compact ] || rm -f "${sf%.json}.status"
    # Already showing a panel: it follows the new transcript on its own.
    panel_alive "$sf" && exit 0
    case "$HERE" in zellij:*) zj_close_old "$HERE" ;; esac
    cols="$(columns "$HERE")"
    if [ "${cols:-0}" -ge "$MIN_COLS" ]; then open_panel "$HERE"; fi
    exit 0
    ;;
  hook-end)
    input="$(cat)"
    [ -n "$HERE" ] || exit 0
    reason="$(printf '%s' "$input" | jq -r '.reason // empty')"
    # /clear ends one session and starts the next in the same pane: keep the panel.
    [ "$reason" = "clear" ] && exit 0
    sf="$(state_file "$HERE")"
    [ -f "$sf" ] || exit 0
    close_panel "$sf"
    rm -f "$sf" "${sf%.json}.status"
    exit 0
    ;;
  hook-status)
    # The same states Claude Code reports to Rex: working, blocked (and on what), done, idle or error.
    sf="$(state_file "$HERE")"
    status="$(jq -r '.hook_event_name as $e
      | if $e == "PermissionRequest" then
          if .tool_name == "AskUserQuestion" or .tool_name == "ExitPlanMode" then "blocked question" else "blocked permission" end
        elif $e == "Elicitation" then "blocked question"
        elif $e == "Stop" then "done"
        elif $e == "StopFailure" then "error"
        elif $e == "Interrupt" then "idle"
        elif .agent_id then "unblocked"
        else "working" end')"
    # A subagent can work on after the main turn ends, so its tools only clear a permission it was waiting for.
    if [ "$status" = unblocked ]; then
      case "$(cat "${sf%.json}.status" 2>/dev/null)" in blocked*) status=working ;; *) exit 0 ;; esac
    fi
    [ -n "$status" ] && [ -f "$sf" ] && printf '%s\n' "$status" > "${sf%.json}.status"
    exit 0
    ;;
  toggle)
    b="${2:-$HERE}"
    [ -n "$b" ] || { echo "usage: $0 toggle BLOCK" >&2; exit 2; }
    case "$b" in
      zellij:*) sf="$(state_file "$b")"; [ -f "$sf" ] || sf="$(zj_find "$b")" ;;
      *) sf="$(rex_find "$b")" ;;
    esac
    [ -n "$sf" ] && [ -f "$sf" ] || { echo "No Claude session in this tab (one started before the install needs a restart)" >&2; exit 1; }
    if panel_alive "$sf"; then close_panel "$sf"; else open_panel "$(jq -r '.claude_block' "$sf")"; fi
    ;;
  open)
    open_panel "${2:?block}"
    ;;
  *)
    sed -n '2,11p' "$0"; exit 2
    ;;
esac

#!/bin/bash
# Claude Code status line wrapper.
#
# Saves the plan usage Claude Code sends to the status line (rate_limits: the 5-hour
# and weekly windows) to ~/.claude/rex-panel/usage.json, where the panel and the menu
# bar read it, then runs your own status line command unchanged. install.sh keeps that
# command in ~/.claude/rex-panel/statusline-inner.
#
# Every open session refreshes its status line, idle ones included, and an idle
# session still carries the figures from its last reply. So the figures are dated by
# the session's last transcript write, and older figures never replace newer ones.

DIR="$HOME/.claude/rex-panel"
USAGE="$DIR/usage.json"
input="$(cat)"

mtime() { stat -f %m "$1" 2>/dev/null || stat -c %Y "$1" 2>/dev/null; }

if command -v jq >/dev/null 2>&1; then
  transcript="$(printf '%s' "$input" | jq -r '.transcript_path // empty' 2>/dev/null)"
  observed="$( [ -n "$transcript" ] && mtime "$transcript")"
  observed="${observed:-$(date +%s)}"
  previous="$(jq -r '.observed_at // 0' "$USAGE" 2>/dev/null)"
  if [ "$observed" -ge "${previous:-0}" ] 2>/dev/null; then
    usage="$(printf '%s' "$input" | jq -c --argjson o "$observed" \
      'select(.rate_limits != null) | {rate_limits, observed_at: $o, captured_at: (now | floor)}' 2>/dev/null)"
    if [ -n "$usage" ]; then
      tmp="$USAGE.$$"
      printf '%s\n' "$usage" > "$tmp" && mv "$tmp" "$USAGE"
    fi
  fi
fi

inner="$(cat "$DIR/statusline-inner" 2>/dev/null)"
if [ -n "$inner" ]; then
  printf '%s' "$input" | sh -c "$inner"
fi

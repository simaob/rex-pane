#!/bin/bash
# Claude Code status line wrapper.
#
# Saves the plan usage Claude Code sends to the status line (rate_limits: the 5-hour
# and weekly windows) to ~/.claude/rex-panel/usage.json, where the panel and the menu
# bar read it, then runs your own status line command unchanged. install.sh keeps that
# command in ~/.claude/rex-panel/statusline-inner.

DIR="$HOME/.claude/rex-panel"
input="$(cat)"

usage="$(printf '%s' "$input" | jq -c 'select(.rate_limits != null) | {rate_limits, captured_at: (now | floor)}' 2>/dev/null)"
if [ -n "$usage" ]; then
  tmp="$DIR/usage.json.$$"
  printf '%s\n' "$usage" > "$tmp" && mv "$tmp" "$DIR/usage.json"
fi

inner="$(cat "$DIR/statusline-inner" 2>/dev/null)"
if [ -n "$inner" ]; then
  printf '%s' "$input" | sh -c "$inner"
fi

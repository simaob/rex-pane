-- >>> rex-pane
-- Claude conversation panel (rex-pane repo): shift+cmd+i opens or closes it
-- beside the Claude session in the current tab. It opens on its own in wide panes.
rex.action{
  name  = "claude_panel",
  title = "Toggle Claude Conversation Panel",
  keywords = "claude conversation info panel commits",
  run   = function(ctx, args)
    local r, err = rex.exec(
      { "/bin/bash", os.getenv("HOME") .. "/.claude/rex-panel/rex-panel.sh", "toggle", ctx.block_id or "" },
      { timeout = 15 })
    if not r then error(err, 0) end
    if not r.ok then error((r.stderr ~= "" and r.stderr) or "rex-panel failed", 0) end
  end,
}
rex.bind("shift+cmd+i", "claude_panel")
-- <<< rex-pane

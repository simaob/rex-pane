# rex-pane

A side panel for [Claude Code](https://claude.com/claude-code) sessions running in [Rex](https://www.superlogical.com/rex). It sits on the right of the Claude pane and keeps the key facts about the conversation in view:

```
 fix-login-redirect
 Login redirect loops after SSO
 since 09:12 (1h 40m) · 7 prompts
 active 2m ago · 186k ctx · 41k out · Opus 5.5

 TOPIC
 Users who sign in through SSO land back on the login page
 instead of the dashboard. Can you find out why?

 LATEST PROMPT  10:49
 Add a test for the expired-token case too.

 COMMITS  2
 3f2a91c Keep the return URL through the SSO callback
 8c01d7e Add tests for the SSO redirect

 FILES EDITED  3 · 1 uncommitted
 ✓ src/auth/callback.ts ×3
 ✓ test/auth/callback.test.ts
 ● test/auth/expired-token.test.ts

 ● uncommitted  ✓ committed · q close
```

- **Title**: the `/rename` name if the session has one, then Claude's own title for it.
- **Session**: start time, how long it has run, prompts, last activity, context and output tokens, and the model.
- **Topic and latest prompt**: your first prompt and your most recent one.
- **Commits**: the commits this session made, even when other sessions commit to the same repository.
- **Files edited**: ● still uncommitted, ✓ committed, ✎ outside the repository.
- **Google files changed**: a count of the Google Slides, Sheets, Docs or Drive files the session changed through the Google connectors, when it has any.
- **Tasks**: the session's todo list, when it has one.

## How it opens

- **On its own**: when a Claude session starts in a Rex pane at least 200 columns wide, the panel opens beside it. It follows the new conversation after `/clear` and closes when Claude exits.
- **With a key**: <kbd>Shift</kbd>+<kbd>Cmd</kbd>+<kbd>I</kbd> opens or closes the panel for the Claude session in the current tab, at any width. The command palette has it as "Toggle Claude Conversation Panel". Press <kbd>q</kbd> in the panel to close it.

## Install

You need Rex 1.0 or later, Claude Code, Node.js, `jq` and `git`.

```sh
git clone <this repo> ~/Dev/rex-pane
~/Dev/rex-pane/install.sh
```

The script:

1. links `panel.js` and `rex-panel.sh` into `~/.claude/rex-panel/`, so a `git pull` updates the installed panel;
2. adds a SessionStart and a SessionEnd hook to `~/.claude/settings.json` (from `config/claude-settings.json`);
3. adds the `claude_panel` action and its key to Rex's `init.lua` (from `config/init.lua`, between `-- >>> rex-pane` and `-- <<< rex-pane`), then reloads the Rex config.

It keeps a copy of each file it changes the first time (`*.bak-rex-pane`), and you can run it again: it replaces what an earlier install added. Claude sessions that were already running don't have the hooks; exit and run `claude --continue` in the same pane.

To remove everything: `./install.sh --uninstall`.

## Settings

Set these in the environment Claude Code runs in:

| Variable | Default | What it does |
| --- | --- | --- |
| `REX_PANEL_MIN_COLS` | `200` | The pane width, in columns, from which the panel opens on its own. |
| `REX_PANEL_RATIO` | `26` | The panel's share of the width, in percent. |

To use another key, change `shift+cmd+i` in `config/init.lua` and run `./install.sh` again.

## How it works

- `rex-panel.sh hook-start` runs when a Claude session starts. It writes the session's transcript path and working directory to `~/.claude/rex-panel/state/<block>.json`, keyed by the Rex pane (`$REX_BLOCK`), and opens the panel if the pane is wide enough. Outside Rex it does nothing.
- `panel.js <block>` reads that state file and the transcript (`~/.claude/projects/…/<session>.jsonl`) incrementally, and redraws once a second when something changed. It runs `git` in each repository the session edited or committed to, to check which edited files still have changes.
- **Commits** come from the transcript, not from `git log` alone: the panel finds each `git commit` the session ran, reads the subject from the command (`-m` or a heredoc) and looks for a commit with that subject made after the call. A commit with no subject in its command is matched by time instead. That keeps other sessions' commits to the same repository out. It follows `cd` and `git -C` in the command, so commits to another repository count too, shown with that repository's name.
- `rex-panel.sh hook-end` closes the panel when Claude exits (but not on `/clear`). The panel also closes itself if the Claude pane disappears.
- `rex-panel.sh toggle <block>` is what the key runs. It works from the Claude pane, the panel, or another pane in the same tab.

## Troubleshooting

- **See what the panel would show for any transcript**: `node panel.js x --once ~/.claude/projects/<project>/<session>.jsonl`
- **Log**: `~/.claude/rex-panel/panel.log` has the output of failed splits.
- **The panel opens at half width**: the Rex Mac app ignores `rex split --ratio`, so the script moves the border with the `session.resize_pane` API right after the split. If the API changes, that call is the place to look.
- **The key does nothing**: run `rex keymap` and check that `shift+cmd+i` maps to `claude_panel`, and `rex config check` for errors.

## Limitations

- Files changed by shell commands (`sed`, `mv`, scripts) only show up when Claude Code records them as edits.
- A commit amended or rebased into a different subject is no longer matched.
- Subagent work isn't counted.

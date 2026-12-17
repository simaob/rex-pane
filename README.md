# rex-pane

A side panel for [Claude Code](https://claude.com/claude-code) sessions running in [Rex](https://www.superlogical.com/rex) or [Zellij](https://zellij.dev). It sits on the right of the Claude pane and keeps the key facts about the conversation in view, under your Claude plan usage. The usage also goes to the macOS menu bar, so you see it outside Rex too.

```
 CLAUDE PLAN  updated just now
 you@example.com · Example Ltd · Team plan
 5h ██░░░░░░░░  18%  resets in 3h 31m (14:10)
 7d █░░░░░░░░░   6%  resets in 3d 2h (Fri 18 Dec 12:00)
 ────────────────────────────────────────────────────────────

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

- **Claude plan**: the account Claude Code is logged in with (email, organization and plan), and how much of the 5-hour window and the weekly limit you've used, and when each resets. The bar turns yellow from 50% and red from 80%. It's the same in every panel.
- **Title**: the `/rename` name if the session has one, then Claude's own title for it.
- **Session**: start time, how long it has run, prompts, last activity, context and output tokens, and the model.
- **Topic and latest prompt**: your first prompt and your most recent one.
- **Commits**: the commits this session made, even when other sessions commit to the same repository.
- **Files edited**: ● still uncommitted, ✓ committed, ✎ outside the repository.
- **Google files changed**: a count of the Google Slides, Sheets, Docs or Drive files the session changed through the Google connectors, when it has any.
- **Tasks**: the session's todo list, when it has one.
- **Buddies**: a little dinosaur and a ladybug live at the bottom of the panel (see below).

## The buddies

A pixel-art dinosaur and ladybug, drawn with half-block characters in full colour, act out what Claude is doing:

![The dinosaur and the ladybug, the dinosaur saying "hmm, interesting" while Claude works](docs/buddies.svg)

- **Claude is working**: the dino paces about and the ladybug buzzes around it, with the odd remark ("on it!", "beep boop", "coffee?") in a speech bubble: bold white text on dark green for the dino and dark red for the ladybug, with a tail pointing at whoever is talking.
- **Claude needs you** (a permission, a question or a login): both run to the edge next to Claude, jump and call out ("psst! Claude needs a yes", "Claude has a question!") with a flashing `!`.
- **A turn finishes**: "all done!" and a high five.
- **You send a prompt**: "ooh, a new task!"
- **The session commits**: a jump for joy and confetti.
- **Claude hits an error**: the dino gets dizzy.
- **Idle**: they play: ball (until the dino takes one on the nose), the ladybug perching on the dino's nose until it sneezes, chases, roars and dance breaks. And they bicker: they walk up to each other, trade a few lines, louder each time, and turn their backs with a "hmph!".
- **Idle for 5 minutes**: they fall asleep, the ladybug on the dino's back, z's floating up.

### Christmas

![The kids in Santa hats next to a little tree, in the snow: "Santa likes me more" / "no, ME!"](docs/christmas.svg)

From 1 December to 6 January the buddies dress up: Santa hats, falling snow, a little decorated tree and snow on the ground, red and green confetti for commits ("merry commit-mas!"), and festive lines and squabbles ("Santa likes me more" / "no, ME!"). `REX_PANEL_SEASON=christmas` turns it on any day, `REX_PANEL_SEASON=none` turns it off.

### School pickup

On the machines where you turn it on, at 17:50 on work days (Monday to Friday) it's time to go and pick the kids up from school:

- a window with the kids on it says so, and stays until you click "On my way!" (or for 10 minutes);
- with SwiftBar, a red "🎒 School pickup" sits in the menu bar until 18:20;
- a macOS notification comes too, if Script Editor may post notifications (System Settings → Notifications) and no Focus holds it back;
- in the panel, until 18:20, the buddies drop what they're doing once a minute to run to the middle and nag ("time to pick us up!" / "come get us!").

A launchd job does the first three, so they come whether or not a Claude session is open; if the Mac was asleep at 17:50 they come on wakIt's off unless the machine has `~/.claude/rex-panel/pickup` (kept out of the repo), with the time and, optionally, the Claude account it's for, so it only runs while Claude Code is logged in with that account (say, only on the work laptop):

```
17:50
account you@example.com
```

`off` instead of the time turns it off. Run `./install.sh` after creating the file or changing the time, so the launchd job is added or moves. `node pickup.js --describe` says whether it's on here and why not, and `node pickup.js --test` sends it all now. The window's icon is `pickup-icon.png`, drawn from the kids theme by `node pickup.js --icon`.

ds theme by `node pickup.js --icon`.

### Drawn themes

You can swap the dinosaur and the ladybug for two buddies of your own, drawn in the same pixel art. A theme is one JSON file: a palette and a character map per buddy, one character per pixel (two pixels per text row), `.` for none. Make a first draft from two pictures (stickers, drawings, photos on a plain background):

```sh
node make-theme.js kids first.png second.png        # --height 26 --colours 12 by default
```

It resizes them (with macOS `sips`), removes a solid background and a white sticker border, shrinks them to 26 pixels tall and reduces them to 12 colours, into `~/.claude/rex-panel/themes/kids.json`. An automatic draft blurs faces at this size, so touch up the eyes and mouth by hand in the file: a few pixels make the difference. Themes in `~/.claude/rex-panel/themes/` stay on this machine (pictures of people can be personal); put one in this repository's `themes/` folder to take it with you.

![The kids theme: a big sister and her little brother bickering, "STOP IT" / "stop copying me!"](docs/kids.svg)

The repository comes with one: `kids`, a big sister and her little brother (two years younger, so a head shorter), drawn by hand. She laughs a lot; he never lets go of his football. Their faces follow what they say: cross, shouting, sad (with a tear), surprised or asleep. They bicker like siblings: whose turn it is, who had the ball first, who Claude likes more.

Press <kbd>t</kbd> in any panel to switch theme; every panel follows, and new panels start with it (the choice is in `~/.claude/rex-panel/buddies-theme`). Drawn buddies don't fly, so they hop instead, and they have their own lines and games: ball, chase, "boo!", hugs and dance parties. A buddy can also have faces: `"faces": { "from": 5, "cross": [rows], "shout": [...], "sad": [...], "surprised": [...], "sleepy": [...] }` under `a` or `b`, rows that replace the sprite's rows from row `from` down. While a buddy talks, its words pick the face (`faceFor` in `buddies.js`: "not fair!" is sad, "STOP IT" is a shout, "hmph!" is cross, "psst!" is surprised); otherwise it looks sleepy asleep, sad after an error, and happy (the sprite itself) the rest of the time. A theme can set its own `"lines"` (same keys as `LINES.drawn` in `buddies.js`) and bubble colours (`"bubbles": { "dino": "#c44278", "bug": "#246e3c" }`, for the first and second buddy).

The pictures in this README are drawn by the scene itself: `node docs/make-art.js` runs it with seeded random numbers, stops on a chosen moment and saves the frame as an SVG. Run it again after changing the buddies.

They need a pane at least 24 rows tall (taller themes need more). Press <kbd>b</kbd> in the panel to hide or show them. In Rex, they read Claude's state from Rex (`rex block call program_status`, which Claude Code reports with the Program Status protocol, OSC 7501) once a second. In Zellij, Claude Code's hooks write it to a file. They animate at 10 frames a second, redrawing only the lines that change.

## How it opens

- **On its own**: when a Claude session starts in a pane at least 200 columns wide, the panel opens beside it. It follows the new conversation after `/clear` and closes when Claude exits.
- **With a key, in Rex**: <kbd>Shift</kbd>+<kbd>Cmd</kbd>+<kbd>I</kbd> opens or closes the panel for the Claude session in the current tab, at any width. The command palette has it as "Toggle Claude Conversation Panel".
- **With a command, in Zellij**: run `~/.claude/rex-panel/rex-panel.sh toggle` in any other pane of Claude's tab. There is a key too, but it is off by default (see below).

Press <kbd>q</kbd> in the panel to close it.

### The key in Zellij

`./install.sh --zellij-key` adds <kbd>Shift</kbd>+<kbd>Cmd</kbd>+<kbd>I</kbd> to Zellij's `config.kdl`. The terminal has to pass <kbd>Cmd</kbd> keys on to Zellij (the Kitty keyboard protocol). To use another key, change `Super Shift i` in `config/zellij.kdl` and run `./install.sh` again.

It is off by default because Zellij on macOS sometimes crashes when panes open and close quickly ([zellij#5423](https://github.com/zellij-org/zellij/issues/5423), open in December 2026), and a Zellij key can only run a command by opening a pane for it. In a stress test on Zellij 0.45.1, a key that ran nothing but `sleep` crashed it about once in 120 presses, and that ends every program in the session. The command above opens no extra pane, and 670 runs of it in open sessions caused no crash.

## Plan usage in the menu bar

With [SwiftBar](https://swiftbar.app) installed, the menu bar shows an orange starburst and `5h 18% · 7d 6%`, in yellow or red as you near a limit. Click it for the account and the reset times. It updates every 30 seconds.

The icon is `swiftbar/claude-icon.png`, drawn by `node swiftbar/make-icon.js` (no dependencies). Change the colour or the rays there and run it again.

## Install

You need Rex 1.0 or later or Zellij (tested with 0.45.1), Claude Code, Node.js, `jq` and `git`.

```sh
git clone <this repo> ~/Dev/rex-pane
~/Dev/rex-pane/install.sh                  # or --with-swiftbar to install SwiftBar with Homebrew first
```

The script:

1. links `panel.js`, `rex-panel.sh`, `usage.js`, `statusline.sh` and `pickup.js` into `~/.claude/rex-panel/`, so a `git pull` updates the installed panel;
2. adds a SessionStart and a SessionEnd hook to `~/.claude/settings.json` (from `config/claude-settings.json`), and, if you have Zellij, the hooks that follow Claude's state (from `config/claude-settings-zellij.json`);
3. wraps your status line: `statusLine.command` becomes `statusline.sh`, which saves the plan usage and then runs your own command (kept in `~/.claude/rex-panel/statusline-inner`), so the status line looks the same;
4. if you have Rex, adds the `claude_panel` action and its key to Rex's `init.lua` (from `config/init.lua`, between `-- >>> rex-pane` and `-- <<< rex-pane`), then reloads the Rex config. With `--zellij-key`, it also adds the key to Zellij's `config.kdl` (from `config/zellij.kdl`, between the same markers);
5. if SwiftBar is installed, links `swiftbar/claude-usage.30s.sh` into its plugin folder (setting the folder to `~/.config/swiftbar/plugins` if SwiftBar has none yet);
6. on macOS, if `~/.claude/rex-panel/pickup` turns the school pickup reminder on, adds it as a launchd job (`~/Library/LaunchAgents/com.rex-pane.pickup.plist`).

If your Homebrew belongs to another account, `--with-swiftbar` can't install SwiftBar. Install it from that account (`brew install --cask swiftbar`) or download it from [swiftbar.app](https://swiftbar.app) into `~/Applications`, then run `./install.sh` again.

It keeps a copy of each file it changes the first time (`*.bak-rex-pane`), and you can run it again: it replaces what an earlier install added. Claude sessions that were already running don't have the hooks; exit and run `claude --continue` in the same pane.

To remove everything, and put your status line back: `./install.sh --uninstall`.

## Settings

Set these in the environment Claude Code runs in:

| Variable | Default | What it does |
| --- | --- | --- |
| `REX_PANEL_MIN_COLS` | `200` | The pane width, in columns, from which the panel opens on its own. |
| `REX_PANEL_RATIO` | `26` | The panel's share of the width, in percent. |
| `REX_PANEL_BUDDIES` | `1` | `0` starts the panel without the buddies (<kbd>b</kbd> still shows them). |
| `REX_PANEL_SLEEP_MIN` | `5` | Minutes of idling before the buddies fall asleep. |
| `REX_PANEL_SEASON` | by date | `christmas` or `none`, to force the season on or off. |
| `REX_PANEL_THEME` | `pixel` | The theme to use until one is chosen with <kbd>t</kbd>. |

To use another key, change `shift+cmd+i` in `config/init.lua` and run `./install.sh` again.

## How it works

- `rex-panel.sh hook-start` runs when a Claude session starts. It writes the session's transcript path and working directory to `~/.claude/rex-panel/state/<block>.json`, keyed by the Rex pane (`$REX_BLOCK`) or the Zellij one (`zellij:<session>:<pane number>`), and opens the panel if the pane is wide enough. Outside both it does nothing. In Zellij inside Rex, the panel opens in Zellij.
- `rex-panel.sh hook-status` runs on Claude's other events, in Zellij only. It writes what Claude is doing to `state/<block>.status`: working, blocked, done, idle or error.
- In Zellij, the script finds a panel by the command it runs, not by a saved pane number: Zellij can renumber panes when it brings back a dead session.
- `panel.js <block>` reads that state file and the transcript (`~/.claude/projects/…/<session>.jsonl`) incrementally, and redraws once a second when something changed. It runs `git` in each repository the session edited or committed to, to check which edited files still have changes.
- **Commits** come from the transcript, not from `git log` alone: the panel finds each `git commit` the session ran, reads the subject from the command (`-m` or a heredoc) and looks for a commit with that subject made after the call. A commit with no subject in its command is matched by time instead. That keeps other sessions' commits to the same repository out. It follows `cd` and `git -C` in the command, so commits to another repository count too, shown with that repository's name.
- **Plan usage**: Claude Code sends the 5-hour and weekly usage (`rate_limits`) to the status line each time it updates it. `statusline.sh` saves them to `~/.claude/rex-panel/usage.json`; all sessions share the account's limits. Idle sessions refresh their status line too, with the figures from their last reply, so the figures are dated by the session's last transcript write and older ones never replace newer ones. `usage.js` reads it for the panel and the menu bar, and falls back to ccstatusline's cache (`~/.cache/ccstatusline/usage*.json`) when that is newer. When a window's reset time has passed, it shows 0% until fresh figures arrive. The account comes from `oauthAccount` in `~/.claude.json` (or `$CLAUDE_CONFIG_DIR/.claude.json`), which holds no tokens. `node usage.js` prints both.
- `rex-panel.sh hook-end` closes the panel when Claude exits (but not on `/clear`). The panel also closes itself if the Claude pane disappears.
- `rex-panel.sh toggle <block>` is what the key runs. It works from the Claude pane, the panel, or another pane in the same tab.

## Troubleshooting

- **See what the panel would show for any transcript**: `node panel.js x --once ~/.claude/projects/<project>/<session>.jsonl`
- **Log**: `~/.claude/rex-panel/panel.log` has the output of failed splits.
- **The panel opens at half width**: the Rex Mac app ignores `rex split --ratio`, so the script moves the border with the `session.resize_pane` API right after the split. If the API changes, that call is the place to look.
- **The panel doesn't open in Zellij**: look in the log. If the session was renamed, the panes opened before that still have the old name, so start Claude in a new pane.
- **The key does nothing in Rex**: run `rex keymap` and check that `shift+cmd+i` maps to `claude_panel`, and `rex config check` for errors.

## Limitations

- In Zellij, the buddies keep asking for a yes after you approve a command, until it finishes: Claude Code has no hook for the approval itself.
- Files changed by shell commands (`sed`, `mv`, scripts) only show up when Claude Code records them as edits.
- A commit amended or rebased into a different subject is no longer matched.
- Subagent work isn't counted.
- The plan usage is only as fresh as the last status line update in any Claude session, so it goes stale when none is running. The "updated" time shows how old it is, and usage from claude.ai or the desktop app shows up only at the next update.

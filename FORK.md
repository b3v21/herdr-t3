# This fork

Changes on the `custom` branch of [b3v21/herdr-t3](https://github.com/b3v21/herdr-t3), kept here rather than in the changelogs so merging upstream doesn't conflict.

## Inbox

- **Waiting**: an agent whose turn is over but whose background shell or monitor is still running (Claude Code's "1 shell still running") shows a cyan pause mark and **Waiting** instead of Working, at full brightness.
- **Done, read or unread**: a finished agent you haven't looked at shows a green **Done** and a green dot by its title; once you've looked, it shows a grey **Done** with how long ago. An agent that hasn't finished a turn shows only the time.
- **Git status on cards** (layout prop `gitStatus: true` on the `inbox` block, on in this fork's layout): after the branch, a yellow dot and **N changed** when the checkout has uncommitted changes, or a green check and **Clean** when it's clean; then the branch's pull request from `gh`, if there is one: its number, coloured by state (open green, draft grey, merged purple, closed red), with a check when approved or a red `!` when changes are requested. Hover for the PR's title; click to open it. Changes are reread every 15 seconds while the Inbox is drawn, pull requests every 2 minutes (10 after a failure). Needs `gh` signed in; trunk branches (`main`, `master`, `develop`, `trunk`) aren't looked up.

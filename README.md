# quarterdeck

| Mod | For |
| --- | --- |
| `quarterdeck` | The full skin, including Slurm queue views. Use it on an HPC cluster where `squeue` is available. |
| `quarterdeck-noslurm` | The same skin with every Slurm feature removed. Use it on a laptop or any machine without a scheduler. |

Install one or the other, not both: they register the same commands (`/tabs`, `/waiting`, `/holding`, ...).

## quarterdeck

![quarterdeck: the /waiting box and the HUD strip above the prompt](docs/previews/hud.svg)

A skin for the Claude Code terminal UI:

- HUD strip above the prompt (project, session name, branch, Slurm counts, model, goal progress) with a TABS button
- Tabs: Work, Git (issues, PRs, branches, worktrees, stashes, commits), Slurm, Files, Notes
- `/waiting`: a green box of running subagents, background shells and Monitor watches; each spins while live and draws a check (or a red cross on failure) when it ends
- `/holding`: a yellow HOLDING bar marking the session as an open window that needs no attention right now; `/holding` again clears it
- `/label <text>`: an orange bar with your text above the prompt; `/label` alone clears it. Kept per session, so resuming a session brings its label back
- `/toggle-git`: pause git and gh polling (e.g. in a folder that is not a repository, or has no GitHub remote, where every refresh would print an error); the HUD shows `⑂ git off` and the Git and Work tabs say polling is off; `/toggle-git` again resumes it
- `/toggle-slurm` (quarterdeck only): pause squeue polling; the HUD shows `SLURM off` and the Slurm and Work tabs say polling is off instead of listing stale jobs; `/toggle-slurm` again resumes it
- Shared polling: every open session reads one result per poll instead of running its own. `squeue` runs once for all sessions (every 20 s, or every 5 min after two failures in a row until one succeeds); GitHub PRs and issues and the worktree scan once per repository; local git status once per worktree. Results live in `~/.claude/mods-data/<mod>/shared/`
- `/transcript on|off`: folded rows for finished tool calls, coloured Bash and diff cards
- `/note <text>` adds a note to this session's Notes tab; `/notes` opens it, and `/notes share` hands the notes to Claude
- Notifications: a toast when a Slurm job leaves the queue (quarterdeck only) or a PR's checks, reviews or state change
- `/wave`: a faint animated ASCII wave above the prompt; with it on, the lead ship carries the latest notification for one lap
- `/wrap-up`: a card where Haiku lists the session's threads of work; keep or drop each, then Compact (fills `/compact` with what to keep), Handoff (Sonnet writes a handoff, clears the session and fills it into the fresh prompt) or Rename
- `/wind-down [note]`: tells the agent in control to stop starting work, settle subagents, record running jobs and pending branches, and write a READ ON RESUME memory, ending with the resume command
- `/make-goal [hint]`: Sonnet reads the conversation and drafts one long-running `/goal`. A card shows the draft next to any goal already set; Apply sets it (and the HUD shows it), Edit puts `/goal …` in the prompt to change first, Cancel changes nothing. A goal already set is given to Sonnet as context; the draft may refine or replace it
- `/make-goal-tmux [hint]`: the same card, but the goal is drafted for an unattended run (overnight in tmux, nobody watching). It only covers work the agent can do and check alone, leaves out anything that needs you (approvals, merges, credentials, open choices), says to record blockers and open decisions for the morning instead of waiting or guessing, and counts a written morning summary as part of done

### Tabs

TABS (or `/tabs`) opens them all; `/work-panel`, `/git`, `/slurm`, `/files` and `/notes` open one.

| Work | Git |
| --- | --- |
| ![Work tab: issues and PRs touched this session, running Slurm jobs, worktrees, subagents](docs/previews/tab-work.svg) | ![Git tab: PRs with checks and review state, issues, branches, worktrees, stashes, commits](docs/previews/tab-git.svg) |
| **Slurm** | **Notes** |
| ![Slurm tab: your jobs, running first, with elapsed time, limit and node](docs/previews/tab-slurm.svg) | ![Notes tab: per-session notes, typed in the pane or with /note](docs/previews/tab-notes.svg) |

## quarterdeck-noslurm

`quarterdeck` without Slurm. Everything else is identical. Removed:

- the SLURM ▶/⏸ counts in the HUD strip
- the Slurm tab and `/slurm` (TABS and `/tabs` toggle Work, Git, Files and Notes)
- the Slurm preview in the Work tab
- "job left the queue" notifications
- the Slurm step of the `/wind-down` brief, which now asks to record any long-running jobs or processes instead

![quarterdeck-noslurm with /toggle-git and /holding on: HUD without Slurm, Git tab with polling off](docs/previews/noslurm-toggle-git.svg)

It never calls `squeue`. Its state and notes live under its own name (`~/.claude/mods-data/quarterdeck-noslurm/notes/`), separate from `quarterdeck`.

## Previews

The images in `docs/previews/` are real captures of Claude Code running these mods (`tmux capture-pane -e`, converted to SVG with [rich](https://github.com/Textualize/rich)), on a throwaway demo repository with stand-in `squeue` and `gh` output, so the jobs, issues and PRs shown are made up.

## Theme

Both mods colour themselves from theme keys. The matching theme ships as `quarterdeck/quarterdeck.theme.json` ("Quarterdeck": OpenCode neutrals, Claude orange `#D77757` accent, cyan `#5EB0BA`, lavender `#A99CF0`). Install it with:

```
mkdir -p ~/.claude/themes
cp quarterdeck/quarterdeck.theme.json ~/.claude/themes/quarterdeck.json
```

then set `"theme": "custom:quarterdeck"` in `~/.claude/settings.json`.

## Install

```
/plugin marketplace add djriffle/quarterdeck
/plugin install quarterdeck@djriffle-msk
```

or, without Slurm:

```
/plugin install quarterdeck-noslurm@djriffle-msk
```

### Grouping Slurm jobs

The Slurm tab can group your jobs by name. Set the `slurmJobGroups` option to a regular expression: jobs whose name matches are grouped under capture group 1 and shown by capture group 2 (or their whole name); the rest go under `other`. Left empty (the default), the tab is one plain list.

For jobs named `myexp-<12 hex>-<stage>`, grouped by experiment and shown by stage:

```
^(myexp-[0-9a-f]{12})-(.*)$
```

Set it in `/config`, or from the command line:

```
echo '{"slurmJobGroups": "^(myexp-[0-9a-f]{12})-(.*)$"}' | claude plugin configure quarterdeck@djriffle-msk --values-stdin
```

An invalid pattern stops the mod from loading, with the error naming it.

## License

MIT; see [LICENSE](LICENSE).

Check and test with `claude plugin validate <mod>` and `claude plugin test <mod>` (run `test` from inside the mod's directory).

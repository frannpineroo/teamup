# Superpowers

This repository implements features **inline** in the same agent session.

Default: `superpowers:executing-plans`. The session that has the plan is the
session that writes the code, runs the tests, and commits. Do not farm cortes
out to parallel or event-driven subagents.

## Skills that apply to the whole repo

Use these. They live in the Superpowers / gstack / caveman plugins; this file
only names which ones bind here.

| When | Skill |
| --- | --- |
| Starting any agent turn | `superpowers:using-superpowers` |
| Design before a multi-step change | `superpowers:brainstorming`, then `superpowers:writing-plans` |
| Execute a written plan (`docs/phases/`, `docs/superpowers/plans/`, cortes) | **`superpowers:executing-plans`** (default) |
| Tests for a behavior change | `superpowers:test-driven-development` |
| Isolated checkout if you need one | `superpowers:using-git-worktrees` |
| Review a finished task/branch | `superpowers:requesting-code-review` |
| Close a feature (tests, merge, push, PR) when the human asks | **`superpowers:finishing-a-development-branch`** |
| Sequential implementer → reviewer loop, only if the human asks for SDD | `superpowers:subagent-driven-development` |
| gstack workflows (plan, review, QA, ship, …) | `gstack` (and the specific gstack skill it routes to) |
| Compressed replies when the human asks | `caveman` |

SDD is available. It is not the default. If you use it, keep it sequential
(one implementer, then one reviewer). The controller may implement the corte
itself via executing-plans instead.

## Do not use

- **Event-driven / parallel multi-agent** loops (`sub-agents-event-driven`,
  `dispatching-parallel-agents` as the way to implement a phase, `cavecrew` as
  the implementation loop). Several agents must not write the same branch at
  once.
- The old rule “the controller does not implement; dispatch a fresh
  implementer per task.” That rule is **removed**.
- Do **not** skip `executing-plans` just because the Task tool exists.

## How a phase runs

1. Load the plan. Review it. Raise gaps before coding.
2. Execute each corte **in this session**: TDD when the plan says so, tests,
   one local commit per corte unless the human says otherwise.
3. When the human wants the branch closed: `finishing-a-development-branch`
   (verify tests, then merge / PR / push as they asked).

Scratch ledgers may still live under `.superpowers/sdd/<plan>/` (gitignored)
if you need a progress file. They are optional notes, not a dispatch bus.

## Constraints that stay in force

Repo `AGENTS.md` still wins for specs, Postgres, and secrets.

- Do not push, merge, or force-push unless the human asks.
- Do not commit `.env`, secrets, `.playwright-mcp/`, or `.superpowers/sdd/` scratch.

# Superpowers

This repository executes implementation plans with
**Subagent-Driven Development** (`superpowers:subagent-driven-development`).
That applies to every branch and every phase, not only the plan that created
the current checkout.

## When it applies

Any work that follows a plan with independent tasks: `docs/phases/fase-*.md`,
`docs/superpowers/plans/`, or an equivalent corte list.

## Required loop

1. Open or create the plan workspace with `sdd-workspace` (scratch under
   `.superpowers/sdd/<plan>/`, gitignored).
2. Ledger progress in that directory. Do not re-dispatch completed tasks.
3. Fresh **implementer** subagent per task (TDD when the plan says so, tests,
   local commit).
4. Fresh **reviewer** subagent on the task diff (spec + quality).
5. Fix loop if the review is not approved. Then the next task.

The controller session coordinates. It does not implement the task itself.

Do **not** use `executing-plans` in this repo when subagents are available.

## Constraints that stay in force

Repo `AGENTS.md` still wins for specs, Postgres, and secrets.

- One corte = one local commit unless the human says otherwise.
- Do not push, merge, or force-push unless the human asks.
- Do not commit `.env`, secrets, or `.superpowers/sdd/` scratch.

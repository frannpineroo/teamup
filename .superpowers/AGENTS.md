# Superpowers

Every **feature** in this repo (a phase, a plan, a corte list) is implemented
with **Subagent-Driven Development** (`superpowers:subagent-driven-development`).
That is mandatory, not optional. The spec / plan corte is the only scope: the
implementer does not add work “because it would be nice”, and the reviewer
rejects extras.

The controller session coordinates. It does **not** implement the corte itself.

Walk the plan with `superpowers:executing-plans` (load, review, next corte).
Each corte still goes through SDD (fresh implementer, then fresh reviewer).

## Why SDD is required

Cursor agents drift: they patch adjacent files, invent helpers, or “improve”
copy that the spec never asked for. SDD splits that:

1. The **brief** is the corte text + binding specs (`shared/api.md`,
   `shared/entities.md`, the phase doc). Nothing else is in scope.
2. A **fresh implementer** sees only that brief. TDD when the plan says so,
   tests, one local commit.
3. A **fresh reviewer** scores spec compliance first (missing / extra /
   misunderstood), then quality. Extras are a failed spec review.

## Skills that apply to the whole repo

| When | Skill |
| --- | --- |
| Starting any agent turn | `superpowers:using-superpowers` |
| Design before a multi-step change | `superpowers:brainstorming`, then `superpowers:writing-plans` |
| Walk a written plan corte by corte | `superpowers:executing-plans` (outer loop) |
| **Implement each corte / feature** | **`superpowers:subagent-driven-development` (required)** |
| Tests for a behavior change | `superpowers:test-driven-development` |
| Isolated checkout if you need one | `superpowers:using-git-worktrees` |
| Review a finished task/branch | `superpowers:requesting-code-review` |
| Close a feature (tests, merge, push, PR) when the human asks | **`superpowers:finishing-a-development-branch`** |
| gstack workflows (plan, review, QA, ship, …) | `gstack` (and the specific gstack skill it routes to) |
| Compressed replies when the human asks | `caveman` |

Tiny non-feature work (typo in a comment, gitignore, this methodology file)
may stay in the controller session. Anything with a plan, a corte, or a
product behavior change is a feature → SDD.

## Do not use

- **Event-driven or parallel multi-agent** loops (`sub-agents-event-driven`,
  `dispatching-parallel-agents` as the way to implement a phase, `cavecrew` as
  the implementation loop). SDD is **sequential**: one implementer finishes,
  then one reviewer. Never two implementers on the same branch at once.
- Skipping the reviewer because “the implementer self-reviewed”.
- Expanding the corte because the implementer saw a nearby cleanup.

## How a feature runs

1. Spec exists in `docs/specs/`. Plan exists in `docs/plans/` (or
   `docs/superpowers/plans/`). If the plan does not, write it first
   (`writing-plans`) from the spec.
2. Ledger progress under `.superpowers/sdd/<plan>/` (gitignored). Do not
   re-dispatch cortes already marked complete.
3. For each corte: write the brief from the plan → implementer → reviewer
   (spec + quality). Fix loop until approved. One local commit per corte
   unless the human says otherwise.
4. When the human wants the branch closed: `finishing-a-development-branch`.

## Constraints that stay in force

Repo `AGENTS.md` still wins for specs, Postgres, and secrets.

- Do not push, merge, or force-push unless the human asks.
- Do not commit `.env`, secrets, `.playwright-mcp/`, or `.superpowers/sdd/` scratch.

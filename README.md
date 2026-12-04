# ShipCheck

> Know if a release is really ready to ship — one score, every blocker, and an agent that explains why.

Atlassian Codegeist 2026 — Category: **Apps for Software Teams**.
Bonus targets: **Best Rovo Agents** + **Best Teamwork Graph integration**.

## What it does

Pick a Jira version (release) or an epic. ShipCheck pulls the release's issues,
linked Confluence decisions, and owners, traverses the Teamwork Graph (release →
goals it serves → open decisions → people), and computes a **0–100 Readiness Score
from transparent signals**: unresolved blockers, unassigned criticals, open
decisions, stale reviews, late scope. The dashboard shows the score, the blocker
list with owners, what changed since the last check, and a Rovo agent ("Ask
ShipCheck") that answers in plain language and drafts the go/no-go summary.

## Structure

- `manifest.yml` — Forge modules: `jira:projectPage` (Custom UI), `rovo:agent` +
  3 GET actions, functions, scopes. No license (installation link must work).
- `src/twg.ts` — Teamwork Graph client (curated GraphQL, paging, retries).
- `src/jira.ts` — Jira REST helpers (versions, issues by version/epic, links).
- `src/scoring.ts` — Readiness scoring engine (pure, transparent, tunable).
- `src/storage.ts` — Forge SQL: score history + thresholds.
- `src/agent.ts` — Rovo action implementations.
- `src/index.ts` — Custom UI resolver + action handlers.
- `prompts/prompt.md` — Rovo agent prompt.
- `static/shipcheck/` — Custom UI dashboard (Vite + React).

## Rules of this repo

- **No Forge LLM APIs** — 0 free credits, costs real money. AI = Rovo agent +
  deterministic logic only.
- **No real money spent.** Free Forge allowance only (200,000 GB-seconds/month).
- **No hardcoded demo data** — everything reads live from the installed site.
- All user-facing text in English.

## Status

M0 skeleton (3 Dec 2026). See `../BUILD.md` for the build log and `../SPIKE.md`
for the M1 spike plan (Rovo activation + TWG API + seeded data — all need login).

## Commands (after `forge login`)

```bash
export XDG_CONFIG_HOME=~/workspace/tools/forge-config   # required in this VM (see ../BUILD.md)
forge register        # assigns the real app id into manifest.yml
forge deploy          # deploy to development
forge install --demo-site
forge tunnel          # local dev + logs
forge lint            # manifest + source checks
```

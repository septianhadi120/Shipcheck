# ShipCheck — Judge Test Instructions

ShipCheck scores whether a Jira release (version) or epic is really ready
to ship, from five transparent signals read live from your own site:
unresolved blockers, unassigned criticals, open decisions (linked
Confluence pages), stale reviews, and late scope. Nothing is guessed:
anything ShipCheck cannot verify is reported as a note, never penalised.

**Time needed:** about 5–6 minutes end to end (verified 16 Dec 2026 on a fresh Forge demo site: Jira install via this link took about 1–2 minutes).
**Installation link:** `https://developer.atlassian.com/console/install/c08f09b6-03bb-47ba-8f75-76f0d584346f?signature=AYABeA5N9LeLu8FRC4HNLSLxOGwAAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucBwffJqkEAUnwyq4V4Qavw0QAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDK3GrNgJXjoegVo0KAIBEIA7Wx6fiO%2BwuBxvoeW9tpGj%2FZ0BrIMMEsQzyr3%2BopS8Db1Ah0asFQ44BoNSTQkmZSn2EploJi25Ay3MowkAB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgFAyKBzHFxsj%2FE%2BQXDey6flAAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMr0A7%2BywUAYISribvAgEQgDtaDIZtNU0l%2BGQa6zbZrw2zgv8kcgBz3avono%2BFgpr7NKhDxaZ%2BkMzk99kg%2BIulBnZLMM6fxn1AM%2FmZDwAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEAZXrPCNIJlH7XzE0ny4d9dQAAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAwoNE3B8Qrs3NNlKWoCARCAO%2FPbx4zdwIDAkbuFLOvj%2FsHUz9glXB7foy98BCxBN1jkNY6QtQepZs3M0YlD2ccg6xTuPcfjJV0L38kfAgAAAAAMAAAQAAAAAAAAAAAAAAAAAAVIxMmSTrY48kCo8x%2FDnnb%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADKH3UX7ioWMJ%2F1a02ClKYF%2F1T2L0T0W6d4ucgJRHq0aBORoM6ZZLCzBru%2Bv%2FlyT5v3TtAU7mh3oHHywtHdeF6GpPjc%3D&product=jira`

## 1. Prerequisites

- A Jira Cloud site where you are a **site admin** (installing any Forge
  app requires admin rights).
- **Confluence on the same site** — needed only for the open-decisions
  signal. Without it, ShipCheck still works; decision pages simply read
  as "unknown" and are not penalised.
- A Jira project with at least one **version** (fixVersion) or **epic**
  containing a few issues. Section 5 has an optional 5-minute seed recipe
  if you want the exact demo contrast from our video.
- Rovo is **not** required for the dashboard, which is the product core.
  On a Rovo-enabled site (including Forge demo sites) the ShipCheck agent
  is available in Rovo chat after install — verified live 16 Dec 2026
  (section 6).

## 2. Install ShipCheck

1. Open the installation link above while signed in as a site admin.
2. Choose your site and confirm the install.
3. Approve the requested permissions. ShipCheck asks for **read-only**
   access only:
   - `read:jira-work`, `read:jira-user` — read issues, versions, links
   - `read:page:confluence` — read linked decision pages and their labels
   - Teamwork Graph read scopes (`read:graph:issue:jira`,
     `read:graph:issue-status:jira`, `read:graph:issue-comment:jira`,
     `read:graph:user:atlassian`, `read:graph:team:atlassian`,
     `read:graph:goal:atlassian`) — goals/team context for the scope
4. If your site has Confluence, install ShipCheck into **both Jira and
   Confluence** when prompted (the Confluence install is what lets the
   decision signal read pages; a Jira-only install leaves decisions
   "unknown", by design).
5. **Note:** the install dialog ends without an "Open app" button. That
   is expected — close the dialog and open ShipCheck from a project as
   in section 3. ShipCheck does **not** appear in the global Apps menu.

## 3. Open ShipCheck and run a check

1. Open a Jira project that has a version or epic. ShipCheck lives on
   the project page under the **More** tab — it is not in the global
   Apps menu. (On a seeded Forge demo site there are many spaces/projects
   and no signpost to a demo project: pick a software project with
   versions. In our 16 Dec 2026 fresh-site test the right one was
   **PLAT**, version **Alpha**; another seeded project, TD, had no
   versions and correctly showed an empty picker.)
2. Type the **project key** yourself (for example `PLAT`, or `SCD` on
   our demo project). The field does not auto-fill from the project you
   opened ShipCheck in.
3. Click **Load versions & epics**, then pick a version or epic from the
   dropdown. (You can also type a version name or epic key manually.)
4. Click **Check readiness**.

## 4. What to look at

- **Score ring + band** — 0–100, banded Ready to ship (≥85), Caution
  (60–84), or Not ready (<60). An empty scope shows an honest
  "No issues in scope" state instead of a fake 100.
- **Five signals** — each with its penalty and the evidence behind it.
- **What must change** — every blocking item grouped by signal, each
  linked to the Jira issue or Confluence page behind it.
- **Draft go/no-go** — a copy-paste summary of the verdict and what must
  change before shipping.
- **Score history** — a timeline of previous checks for the scope, with
  the delta versus the previous check.
- **Tune thresholds** — every weight, cap, and band edge is adjustable;
  invalid values are rejected with a clear error. Save, then Re-run check.

Things worth trying: check a messy release and a clean one back to back;
resolve a blocker and re-run; link a Confluence page labelled `open` to
an issue in scope and watch the decision signal appear.

## 5. Optional: recreate the demo contrast (5 minutes)

Our demo project ("ShipCheck Demo", key `SCD`) has two versions. On seed
day, with default thresholds:

- **Version 1.0 — 42/100, Not ready:** 2 unresolved blockers (24),
  2 unassigned criticals (16), 1 open decision (6), late scope capped
  (12). A second decision page labelled `decided` is reported as closed
  in the notes and costs nothing.
- **Version 1.1 — 88/100, Ready to ship:** 3 healthy issues; only the
  late-scope signal fires (12) because the issues are newly created.

To recreate: create a company-managed Scrum project, add an
"In Review" status, two unreleased versions, then issues matching the
pattern above (two issues "is blocked by" unresolved issues, two
unassigned Highest/High issues, one issue with a web link to a
Confluence page labelled `open`, one labelled `decided`).

**Age warning:** two signals depend on issue age, so exact scores move
over time — stale reviews fire only after an issue has been in a review
status for more than 5 days, and late scope stops firing once issues are
more than 7 days old. On our own site the demo scores therefore read
42/88 on seed day, dip when the stale signal activates, and rise again
when late scope expires. The signal breakdown always shows why.

## 6. Honest limits

- **Rovo agent (verified live 16 Dec 2026):** ShipCheck ships a
  `rovo:agent` module ("ShipCheck") with three actions (get readiness,
  list blockers, draft go/no-go) — the same code paths the dashboard
  uses. On our fresh Forge demo site the agent was chattable in Rovo
  and answered consistently with the dashboard. Try, for example:
  "Is version Alpha in project PLAT ready to ship?" (adjust project key
  and version to your site), "What is blocking this release?", or
  "Draft a go/no-go summary for this release." On sites without Rovo,
  the dashboard is unaffected.
- **Unknown decisions are never penalised.** If a linked Confluence page
  cannot be read or carries no open/closed label, ShipCheck says so in
  the notes and charges nothing.
- **Goals context is best-effort** (Teamwork Graph, first 10 issues in
  scope) and never affects the score.
- **Very large scopes:** issue search paginates up to **1,000 issues**
  per scope. If a version/epic contains more, ShipCheck scores the
  first 1,000 and says so in its notes (truncation is reported, never
  hidden).
- ShipCheck is **read-only**: it never edits issues, and no Forge LLM
  APIs are used anywhere — scoring is deterministic.

## 7. Troubleshooting

- **Empty version/epic picker:** the project has no versions or epics
  yet, or the project key is wrong. Create a version, add issues to it
  via fixVersion, then load again.
- **Decisions always "unknown":** ShipCheck is probably installed into
  Jira only. Install it into Confluence on the same site too, and make
  sure decision pages are linked from issues (web link to the page URL)
  and labelled `open` or `decided`.
- **No Rovo agent visible:** Rovo is not provisioned on that site. The
  dashboard is unaffected. (On Forge demo sites Rovo is active and the
  agent appears after install — verified 16 Dec 2026.)
- **Can't find ShipCheck after installing:** there is no "Open app"
  button in the install dialog and no entry in the global Apps menu.
  Open a project and use its **More** tab.
- **Empty picker on a seeded demo site:** some seeded projects have no
  versions (e.g. TD in our test). Use a project with versions — PLAT /
  Alpha scored 100/100 Ready in our 16 Dec 2026 fresh-site test.
- **Score looks "too kind" on an old release:** late scope and stale
  reviews are age-based (section 5); check the signal breakdown — it
  shows exactly what fired and what did not.

---

*Devpost copy-paste block (short form):*

> **Try ShipCheck:** https://developer.atlassian.com/console/install/c08f09b6-03bb-47ba-8f75-76f0d584346f?signature=AYABeA5N9LeLu8FRC4HNLSLxOGwAAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucBwffJqkEAUnwyq4V4Qavw0QAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDK3GrNgJXjoegVo0KAIBEIA7Wx6fiO%2BwuBxvoeW9tpGj%2FZ0BrIMMEsQzyr3%2BopS8Db1Ah0asFQ44BoNSTQkmZSn2EploJi25Ay3MowkAB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgFAyKBzHFxsj%2FE%2BQXDey6flAAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMr0A7%2BywUAYISribvAgEQgDtaDIZtNU0l%2BGQa6zbZrw2zgv8kcgBz3avono%2BFgpr7NKhDxaZ%2BkMzk99kg%2BIulBnZLMM6fxn1AM%2FmZDwAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEAZXrPCNIJlH7XzE0ny4d9dQAAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAwoNE3B8Qrs3NNlKWoCARCAO%2FPbx4zdwIDAkbuFLOvj%2FsHUz9glXB7foy98BCxBN1jkNY6QtQepZs3M0YlD2ccg6xTuPcfjJV0L38kfAgAAAAAMAAAQAAAAAAAAAAAAAAAAAAVIxMmSTrY48kCo8x%2FDnnb%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADKH3UX7ioWMJ%2F1a02ClKYF%2F1T2L0T0W6d4ucgJRHq0aBORoM6ZZLCzBru%2Bv%2FlyT5v3TtAU7mh3oHHywtHdeF6GpPjc%3D&product=jira — install as a site admin into
> Jira (and Confluence on the same site for the decision signal),
> approve the read-only scopes, open ShipCheck from a project's More tab (not the Apps menu),
> type the project key, load versions & epics, and run a check. Full
> instructions, demo seed recipe, and honest limits: [judge instructions link]

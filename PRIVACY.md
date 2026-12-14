# ShipCheck — Privacy Policy

Last updated: 14 December 2026

ShipCheck is a Forge app for Jira (with optional Confluence reads) that
scores release readiness from data on the site where it is installed.

## What ShipCheck accesses

ShipCheck requests read-only scopes only:

- Jira work items, versions, links, and user display information
  (`read:jira-work`, `read:jira-user`)
- Confluence pages linked from Jira issues, including their labels
  (`read:page:confluence`)
- Teamwork Graph context: issues, statuses, comments, users, teams, and
  goals (`read:graph:*` scopes)

## What ShipCheck stores

ShipCheck stores, inside Atlassian Forge-hosted storage for the
installing site only:

- Readiness score history (score, band, scope key, timestamp)
- Threshold settings configured by the site's users

No issue content, page content, or personal data is copied out of
Atlassian systems. ShipCheck does not send data to any third-party
service, does not use Forge LLM APIs, and contains no analytics or
tracking.

## Data sharing

ShipCheck shares no data with anyone. All computation happens inside
Atlassian Forge infrastructure, acting as the signed-in user, so users
only ever see data they already have permission to see.

## Uninstalling

Uninstalling ShipCheck from a site removes its access immediately.
Stored score history and settings are held in Forge storage scoped to
that installation.

## Contact

Questions: open an issue at
https://github.com/septianhadi120/Shipcheck

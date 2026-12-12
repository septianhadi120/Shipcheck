// ShipCheck action items — pure shaping, no API calls.
// The scoring engine already computes all five signal lists; this module
// only attaches the Jira/Confluence URL to each item so the dashboard can
// render every signal category as an actionable list. Scoring logic and
// Confluence classification are untouched — this only exposes data that
// buildScoringInput already computed.

export interface BlockerItem {
  key: string;
  summary: string;
  status: string;
  url: string;
}

export interface CriticalItem {
  key: string;
  summary: string;
  priority: string;
  url: string;
}

export interface DecisionItem {
  title: string;
  url: string;
}

export interface StaleReviewItem {
  key: string;
  summary: string;
  daysInStatus: number;
  url: string;
}

export interface LateScopeItem {
  key: string;
  summary: string;
  addedDaysAgo: number;
  url: string;
}

export interface ActionItems {
  blockers: BlockerItem[];
  unassignedCriticals: CriticalItem[];
  openDecisions: DecisionItem[];
  staleReviews: StaleReviewItem[];
  lateScope: LateScopeItem[];
}

export function emptyActionItems(): ActionItems {
  return { blockers: [], unassignedCriticals: [], openDecisions: [], staleReviews: [], lateScope: [] };
}

export function countActionItems(items: ActionItems): number {
  return (
    items.blockers.length +
    items.unassignedCriticals.length +
    items.openDecisions.length +
    items.staleReviews.length +
    items.lateScope.length
  );
}

// Attach a web URL to every issue-based item from the scope's issue map.
// Items whose issue is not in the map (should not happen for the four
// issue lists, which are all derived from scope issues) get an empty URL
// rather than a guessed one — the frontend renders those without a link.
// Plain-text go/no-go draft built from all five action-item groups, so the
// Rovo draft and the dashboard "What must change" section name the same
// items. URLs are included only when present — never guessed.
export function formatGoNoGoDraft(args: {
  scopeName: string;
  scopeType: string;
  score: number;
  verdict: string;
  mustChange: string[];
  actionItems: ActionItems;
}): string {
  const items = args.actionItems;
  const link = (url: string) => (url ? ` (${url})` : "");
  const group = (label: string, lines: string[]) =>
    lines.length > 0 ? [`${label} (${lines.length}):`, ...lines.map((l) => `- ${l}`)] : [];
  const itemLines = [
    ...group(
      "Unresolved blockers",
      items.blockers.map((b) => `${b.key}: ${b.summary} (${b.status})${link(b.url)}`),
    ),
    ...group(
      "Unassigned criticals",
      items.unassignedCriticals.map((c) => `${c.key}: ${c.summary} (priority: ${c.priority})${link(c.url)}`),
    ),
    ...group(
      "Open decisions",
      items.openDecisions.map((d) => `${d.title}${link(d.url)}`),
    ),
    ...group(
      "Stale reviews",
      items.staleReviews.map((s) => `${s.key}: ${s.summary} (${s.daysInStatus} days in review)${link(s.url)}`),
    ),
    ...group(
      "Late scope",
      items.lateScope.map((s) => `${s.key}: ${s.summary} (added ${s.addedDaysAgo} days ago)${link(s.url)}`),
    ),
  ];
  const lines = [
    `Go/No-Go — ${args.scopeName} (${args.scopeType})`,
    `Score: ${args.score}/100 — ${args.verdict}`,
    ``,
    `What must change (${countActionItems(items)}):`,
    ...(itemLines.length > 0 ? itemLines : ["- Nothing blocking — every signal is clear."]),
    ``,
    `Signal summary:`,
    ...(args.mustChange.length > 0 ? args.mustChange.map((m) => `- ${m}`) : ["- Nothing blocking."]),
  ];
  return lines.join("\n");
}

export function buildActionItems(parts: {
  blockers: BlockerItem[];
  unassignedCriticals: Array<{ key: string; summary: string; priority: string }>;
  openDecisions: DecisionItem[];
  staleReviews: Array<{ key: string; summary: string; daysInStatus: number }>;
  lateScope: Array<{ key: string; summary: string; addedDaysAgo: number }>;
  webUrlByKey: Record<string, string>;
}): ActionItems {
  const url = (key: string) => parts.webUrlByKey[key] || "";
  return {
    blockers: parts.blockers,
    unassignedCriticals: parts.unassignedCriticals.map((c) => ({ ...c, url: url(c.key) })),
    openDecisions: parts.openDecisions,
    staleReviews: parts.staleReviews.map((s) => ({ ...s, url: url(s.key) })),
    lateScope: parts.lateScope.map((s) => ({ ...s, url: url(s.key) })),
  };
}

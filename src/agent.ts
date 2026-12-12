// ShipCheck Rovo actions + shared scope-readiness computation.
// Actions are GET-only (agents triggered by automation rules never call
// CREATE/UPDATE/DELETE/TRIGGER actions). Every action returns plain JSON the
// agent verbalises, with a `notes` array for anything that could not be read
// — the prompt tells the agent to say "may be incomplete" instead of "nothing".
import { computeReadiness, DEFAULT_THRESHOLDS, ReadinessScore, ScoringInput, Thresholds } from "./scoring";
import { ActionItems, applyEmptyScopeState, BlockerItem, buildActionItems, formatGoNoGoDraft, PresentedBand } from "./actionItems";
import { checkDecisions, isConfluenceUrl } from "./confluence";
import { daysInReviewStatus, epicIssues, getIssue, isReviewStatus, JiraIssue, listVersions, remoteLinks, searchIssues, versionIssues } from "./jira";
import { getThresholds, saveScore } from "./storage";
import { twgAll, Q, workItemAri } from "./twg";

const DONE = /^(done|closed|resolved)$/i;
const isDone = (status: string) => DONE.test(status);
const daysAgo = (iso: string) => (Date.now() - new Date(iso).getTime()) / 86400000;

export interface ScopeRef {
  type: "version" | "epic";
  key: string;
  name: string;
  projectKey: string;
}

export interface ReadinessResult extends Omit<ReadinessScore, "band"> {
  // "no-issues" is a presentation band for a zero-issue scope (see
  // applyEmptyScopeState) — the scoring engine's own bands are unchanged.
  band: PresentedBand;
  emptyScope: boolean;
  totalIssues: number;
  blockers: BlockerItem[];
  actionItems: ActionItems;
  goals: Array<{ name: string; url: string }>;
  notes: string[];
}

// Rovo action / resolver: list the versions and epics of a project so the
// dashboard can offer a picker instead of free-text scope entry. Answers
// { versions, epics } or { error } — never throws.
// Project keys go into JQL strings, so only accept the Jira key shape —
// anything else (spaces, operators) is rejected instead of interpolated.
const PROJECT_KEY = /^[A-Z][A-Z0-9_]*$/;

export async function listScopes(payload: any) {
  const projectKey = String(payload?.projectKey || "").trim().toUpperCase();
  if (!projectKey) return { error: "Project key is required." };
  if (!PROJECT_KEY.test(projectKey)) return { error: `"${projectKey}" is not a valid project key.` };
  const versions = await listVersions(projectKey);
  if (!versions.ok) return { error: `Could not list versions for ${projectKey} (${versions.error}).` };
  const epics = await searchIssues(`project = ${projectKey} AND issuetype = Epic ORDER BY updated DESC`, 100);
  if (!epics.ok) return { error: `Could not list epics for ${projectKey} (${epics.error}).` };
  if (versions.data.length === 0 && epics.data.issues.length === 0) {
    return { error: `No versions or epics found in project ${projectKey}.` };
  }
  const notes: string[] = [];
  if (epics.data.truncated) {
    notes.push(
      `Showing the ${epics.data.limit} most recently updated epics in ${projectKey}; older epics are not listed — type the epic key directly.`,
    );
  }
  return {
    projectKey,
    versions: versions.data.map((v) => ({ id: v.id, name: v.name })),
    epics: epics.data.issues.map((e) => ({ key: e.key, summary: e.summary })),
    notes,
  };
}

// Resolve project + scope from action inputs (or from context). Returns an
// error string when the scope cannot be determined — the agent then asks.
export async function resolveScope(payload: any): Promise<{ scope: ScopeRef | null; error: string | null }> {
  const projectKey = String(payload?.projectKey || "").trim().toUpperCase();
  const scopeKey = String(payload?.scopeKey || "").trim();
  const contextIssueKey = String(payload?.context?.jira?.issueKey || "").trim().toUpperCase();
  const projectFromContext = String(payload?.context?.jira?.projectKey || "").trim().toUpperCase();

  // Epic key given (PROJ-123, any case) — project is its prefix.
  if (/^[A-Za-z][A-Za-z0-9]+-\d+$/.test(scopeKey)) {
    const epicKey = scopeKey.toUpperCase();
    const project = projectKey || epicKey.split("-")[0];
    const issue = await getIssue(epicKey);
    if (!issue.ok) return { scope: null, error: `Could not read epic ${epicKey} (${issue.error}).` };
    return {
      scope: { type: "epic", key: epicKey, name: issue.data.summary || epicKey, projectKey: project },
      error: null,
    };
  }
  // Version name given — needs a project to look the version up in.
  const project = projectKey || projectFromContext;
  if (project && !PROJECT_KEY.test(project)) {
    return { scope: null, error: `"${project}" is not a valid project key.` };
  }
  if (scopeKey && project) {
    const versions = await listVersions(project);
    if (!versions.ok) return { scope: null, error: `Could not list versions for ${project} (${versions.error}).` };
    const v = versions.data.find((x) => x.name.toLowerCase() === scopeKey.toLowerCase());
    if (!v) {
      return {
        scope: null,
        error: `No version named "${scopeKey}" in ${project}. Available: ${versions.data.map((x) => x.name).join(", ") || "none"}.`,
      };
    }
    return { scope: { type: "version", key: v.id, name: v.name, projectKey: project }, error: null };
  }
  // Open on an issue — use its parent epic when it has one.
  if (contextIssueKey) {
    const issue = await getIssue(contextIssueKey);
    if (issue.ok) {
      const parent = (issue.data as any).parentKey;
      if (parent) {
        return {
          scope: { type: "epic", key: parent, name: parent, projectKey: parent.split("-")[0] },
          error: null,
        };
      }
    }
  }
  return {
    scope: null,
    error: "Tell me the project key and a version name (for example 2.4) or an epic key (for example PROJ-12).",
  };
}

async function buildScoringInput(
  scope: ScopeRef,
  thresholds: Thresholds,
  notes: string[],
): Promise<{ input: ScoringInput | null; issues: JiraIssue[]; actionItems: ActionItems | null; error: string | null }> {
  const fetched =
    scope.type === "version"
      ? await versionIssues(scope.projectKey, scope.key)
      : await epicIssues(scope.key);
  if (!fetched.ok) return { input: null, issues: [], actionItems: null, error: `Could not read issues in scope (${fetched.error}).` };
  const issues = fetched.data.issues;
  if (fetched.data.truncated) {
    notes.push(
      `This scope has more than ${fetched.data.limit} issues; only the ${fetched.data.limit} most recently updated were scored, so the score may be incomplete.`,
    );
  }
  const byKey = new Map(issues.map((i) => [i.key, i]));

  // Open blockers: issues linked as "is blocked by" an unresolved issue.
  const blockerKeys = new Set<string>();
  for (const issue of issues) {
    for (const link of issue.issueLinks) {
      if (link.inwardIssueKey && /block/i.test(link.type)) blockerKeys.add(link.inwardIssueKey);
    }
  }
  const blockers: Array<{ key: string; summary: string; status: string; url: string }> = [];
  for (const key of blockerKeys) {
    const known = byKey.get(key);
    if (known) {
      if (!isDone(known.status)) blockers.push({ key, summary: known.summary, status: known.status, url: known.webUrl });
    } else {
      const r = await getIssue(key);
      if (r.ok && !isDone(r.data.status)) {
        blockers.push({ key, summary: r.data.summary, status: r.data.status, url: r.data.webUrl });
      } else if (!r.ok) {
        notes.push(`Blocker ${key} could not be read: ${r.error}`);
      }
    }
  }

  const unassignedCriticals = issues
    .filter((i) => !isDone(i.status) && !i.assignee && /^(highest|high)$/i.test(i.priority || ""))
    .map((i) => ({ key: i.key, summary: i.summary, priority: i.priority || "" }));

  // Stale reviews (M2-D): actual days in the review status from the
  // changelog, not the `updated` approximation — a comment touching the
  // issue no longer hides a stale review. When the changelog cannot be read
  // for an issue we fall back to the approximation and say so once.
  const staleReviews: Array<{ key: string; summary: string; daysInStatus: number }> = [];
  let reviewAgeFallbacks = 0;
  let reviewAgeInexact = 0;
  for (const i of issues.filter((x) => !isDone(x.status) && isReviewStatus(x.status))) {
    const age = await daysInReviewStatus(i);
    let days: number;
    if (age.ok) {
      days = age.data.daysInStatus;
      if (!age.data.exact) reviewAgeInexact++;
    } else {
      days = Math.floor(daysAgo(i.updated));
      reviewAgeFallbacks++;
    }
    if (days > thresholds.staleDays) {
      staleReviews.push({ key: i.key, summary: i.summary, daysInStatus: days });
    }
  }
  if (reviewAgeFallbacks > 0) {
    notes.push(
      `Changelog could not be read for ${reviewAgeFallbacks} review issue(s); age approximated from last update.`,
    );
  } else if (reviewAgeInexact > 0) {
    notes.push(
      `${reviewAgeInexact} review issue(s) show no status transition in the changelog; age measured from creation.`,
    );
  }

  const lateScope = issues
    .filter((i) => daysAgo(i.created) <= thresholds.lateScopeDays)
    .map((i) => ({ key: i.key, summary: i.summary, addedDaysAgo: Math.floor(daysAgo(i.created)) }));

  // Linked Confluence decisions (M2-B): each linked page is read via the
  // Confluence content API and classified open / closed / unknown from its
  // lifecycle status and labels. Unknown is never guessed and never
  // penalised — it is reported in `notes` instead.
  const confluenceUrls: string[] = [];
  for (const issue of issues.slice(0, 20)) {
    const r = await remoteLinks(issue.key);
    if (r.ok) {
      for (const l of r.data) if (isConfluenceUrl(l.url)) confluenceUrls.push(l.url);
    } else {
      notes.push(`Remote links for ${issue.key} could not be read: ${r.error}`);
    }
  }
  if (issues.length > 20) notes.push(`Confluence links checked for the first 20 of ${issues.length} issues only.`);
  const decisions = await checkDecisions(confluenceUrls);
  const openDecisions = decisions
    .filter((d) => d.status === "open")
    .map((d) => ({ title: d.title, url: d.url }));
  for (const d of decisions.filter((d) => d.status === "unknown")) {
    notes.push(`Decision "${d.title}" status unknown: ${d.note}`);
  }
  const closedCount = decisions.filter((d) => d.status === "closed").length;
  if (closedCount > 0) {
    notes.push(
      `${closedCount} linked decision(s) already closed: ${decisions
        .filter((d) => d.status === "closed")
        .map((d) => d.title)
        .join(", ")}.`,
    );
  }

  const input: ScoringInput = {
    scope: { type: scope.type, key: scope.name, name: scope.name },
    openBlockers: blockers.map((b) => ({ key: b.key, summary: b.summary, status: b.status })),
    unassignedCriticals,
    openDecisions,
    staleReviews,
    lateScope,
    totalIssues: issues.length,
  };
  // Expose the already-computed lists as actionable items (same data the
  // scoring input carries, plus each issue's Jira URL). No scoring change.
  const webUrlByKey: Record<string, string> = {};
  for (const i of issues) webUrlByKey[i.key] = i.webUrl;
  const actionItems = buildActionItems({ blockers, unassignedCriticals, openDecisions, staleReviews, lateScope, webUrlByKey });
  return { input, issues, actionItems, error: null };
}

// Goals linked to the scope's issues via Teamwork Graph (best effort).
async function scopeGoals(
  issues: JiraIssue[],
  cloudId: string | undefined,
  notes: string[],
): Promise<Array<{ name: string; url: string }>> {
  if (!cloudId) {
    notes.push("Teamwork Graph goals skipped: no cloud id in context.");
    return [];
  }
  const goals = new Map<string, { name: string; url: string }>();
  for (const issue of issues.slice(0, 10)) {
    const r = await twgAll(
      "workItemGoals",
      Q.workItemGoals,
      { id: workItemAri(cloudId, issue.id) },
      "jiraWorkItemGoals",
      1,
    );
    if (!r.ok) {
      notes.push(`Goals for ${issue.key} could not be read: ${r.error}`);
      continue;
    }
    for (const g of r.nodes as any[]) goals.set(g.url || g.name, { name: g.name, url: g.url });
  }
  if (issues.length > 10) notes.push(`Teamwork Graph goals checked for the first 10 of ${issues.length} issues only.`);
  return [...goals.values()];
}

export async function computeScopeReadiness(
  scope: ScopeRef,
  payload: any,
  opts: { saveHistory?: boolean } = {},
): Promise<ReadinessResult | { error: string }> {
  const notes: string[] = [];
  const t = await getThresholds(`${scope.projectKey}:${scope.name}`);
  const thresholds = t.ok ? t.data : DEFAULT_THRESHOLDS;
  if (!t.ok) notes.push(`Saved thresholds could not be read (${t.error}); using defaults.`);

  const built = await buildScoringInput(scope, thresholds, notes);
  if (!built.input) return { error: built.error as string };
  const score = computeReadiness(built.input, thresholds);
  // Zero issues would present as 100 / "Ready to ship" — replace band and
  // verdict with the honest empty state everywhere downstream (dashboard,
  // draft, agent summary). The engine's score math is untouched.
  const presented = applyEmptyScopeState({
    band: score.band,
    verdict: score.verdict,
    totalIssues: built.input.totalIssues,
    scopeName: scope.name,
    scopeType: scope.type,
  });
  if (presented.emptyScope) {
    notes.push(`No issues in scope: "${scope.name}" (${scope.type}) is empty, so no readiness score applies.`);
  }
  const goals = await scopeGoals(built.issues, payload?.context?.cloudId, notes);

  // Blockers may live outside the scope; actionItems already carries the
  // URL fetched for those, so reuse it instead of re-deriving from scope
  // issues only (which dropped external blocker URLs).
  const blockers = (built.actionItems as ActionItems).blockers;

  // Best-effort history write — a storage failure must not fail the action.
  // Only an explicit readiness check records history; listBlockers and
  // draftGoNoGo recompute the same score and must not add duplicate
  // timeline entries seconds after the check that produced them. An empty
  // scope records nothing either — a 100 in the timeline for a version with
  // no issues would read as a real "ready" check.
  const saved = opts.saveHistory === false || presented.emptyScope ? { ok: true, error: null } : await saveScore({
    scopeType: scope.type,
    scopeKey: `${scope.projectKey}:${scope.name}`,
    score: score.score,
    band: score.band,
    signalsJson: JSON.stringify(score.signals),
    computedAt: score.computedAt,
    computedBy: String(payload?.context?.accountId || "rovo-agent"),
  });
  if (!saved.ok) notes.push(`Score history could not be saved (${saved.error}).`);

  return {
    ...score,
    band: presented.band,
    verdict: presented.verdict,
    emptyScope: presented.emptyScope,
    totalIssues: built.input.totalIssues,
    blockers,
    actionItems: built.actionItems as ActionItems,
    goals,
    notes,
  };
}

// Rovo action 1: readiness score.
export async function getReadiness(payload: any) {
  const resolved = await resolveScope(payload);
  if (!resolved.scope) return { error: resolved.error };
  const r = await computeScopeReadiness(resolved.scope, payload);
  if ("error" in r) return { error: r.error };
  return {
    scope: `${resolved.scope.name} (${resolved.scope.type})`,
    scopeKey: `${resolved.scope.projectKey}:${resolved.scope.name}`,
    score: r.score,
    band: r.band,
    verdict: r.verdict,
    emptyScope: r.emptyScope,
    totalIssues: r.totalIssues,
    actionItems: r.actionItems,
    signals: r.signals.map((s) => ({ label: s.label, penalty: s.penalty, value: s.value, detail: s.detail })),
    goals: r.goals,
    notes: r.notes,
  };
}

// Rovo action 2: blockers only.
export async function listBlockers(payload: any) {
  const resolved = await resolveScope(payload);
  if (!resolved.scope) return { error: resolved.error };
  const r = await computeScopeReadiness(resolved.scope, payload, { saveHistory: false });
  if ("error" in r) return { error: r.error };
  return {
    scope: `${resolved.scope.name} (${resolved.scope.type})`,
    score: r.score,
    band: r.band,
    verdict: r.verdict,
    emptyScope: r.emptyScope,
    totalIssues: r.totalIssues,
    blockers: r.blockers,
    actionItems: r.actionItems,
    unassignedCriticals: r.signals.find((s) => s.id === "unassigned-criticals")?.detail || "",
    staleReviews: r.signals.find((s) => s.id === "stale-reviews")?.detail || "",
    notes: r.notes,
  };
}

// Rovo action 3: go/no-go draft.
export async function draftGoNoGo(payload: any) {
  const resolved = await resolveScope(payload);
  if (!resolved.scope) return { error: resolved.error };
  const r = await computeScopeReadiness(resolved.scope, payload, { saveHistory: false });
  if ("error" in r) return { error: r.error };
  const mustChange = r.signals
    .filter((s) => s.penalty > 0)
    .map((s) => `${s.label}: ${s.detail}`);
  const summary = formatGoNoGoDraft({
    scopeName: resolved.scope.name,
    scopeType: resolved.scope.type,
    score: r.score,
    verdict: r.verdict,
    mustChange,
    actionItems: r.actionItems,
    emptyScope: r.emptyScope,
  });
  return { scope: `${resolved.scope.name} (${resolved.scope.type})`, score: r.score, band: r.band, verdict: r.verdict, emptyScope: r.emptyScope, totalIssues: r.totalIssues, summary, mustChange, actionItems: r.actionItems, notes: r.notes };
}

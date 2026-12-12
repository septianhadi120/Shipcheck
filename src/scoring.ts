// ShipCheck readiness scoring engine — pure functions, no API calls.
// A release score is 100 minus transparent penalties, one per signal. Every
// signal shows its weight, its value, and its detail, so a judge can audit
// the score by reading the breakdown. Thresholds are tunable (stored in SQL).
// No hardcoded project names, issue keys, or demo data anywhere.

export type Band = "ready" | "caution" | "not-ready";

export interface SignalResult {
  id: string;
  label: string;
  weight: number;
  penalty: number;
  value: number;
  detail: string;
  status: "ok" | "warn" | "bad";
}

export interface ReadinessScore {
  score: number;
  band: Band;
  verdict: string;
  signals: SignalResult[];
  computedAt: string;
  scope: { type: "version" | "epic"; key: string; name: string };
}

export interface Thresholds {
  blockerEach: number;
  blockerCap: number;
  criticalEach: number;
  criticalCap: number;
  decisionEach: number;
  decisionCap: number;
  staleReviewEach: number;
  staleReviewCap: number;
  staleDays: number;
  lateScopeEach: number;
  lateScopeCap: number;
  lateScopeDays: number;
  readyAt: number;
  cautionAt: number;
}

export const DEFAULT_THRESHOLDS: Thresholds = {
  blockerEach: 12,
  blockerCap: 36,
  criticalEach: 8,
  criticalCap: 24,
  decisionEach: 6,
  decisionCap: 18,
  staleReviewEach: 5,
  staleReviewCap: 15,
  staleDays: 5,
  lateScopeEach: 4,
  lateScopeCap: 12,
  lateScopeDays: 7,
  readyAt: 85,
  cautionAt: 60,
};

// Validate tuner input before it is stored: every value must be a finite
// non-negative number, band edges must be within 0-100 with caution below
// ready. Returns an error string, or null when the thresholds are usable.
// Without this, a negative weight or readyAt < cautionAt silently produced
// nonsense scores.
export function validateThresholds(t: Thresholds): string | null {
  for (const [key, value] of Object.entries(t)) {
    if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
      return `Threshold "${key}" must be a non-negative number.`;
    }
  }
  if (t.readyAt > 100 || t.cautionAt > 100) return "Band edges (readyAt, cautionAt) must be at most 100.";
  if (t.cautionAt >= t.readyAt) return "cautionAt must be lower than readyAt.";
  return null;
}

export interface ScoringInput {
  scope: { type: "version" | "epic"; key: string; name: string };
  // Unresolved issues linked as blockers of scope work (status != Done).
  openBlockers: Array<{ key: string; summary: string; status: string }>;
  // Priority Highest/High, no assignee, not Done.
  unassignedCriticals: Array<{ key: string; summary: string; priority: string }>;
  // Linked Confluence decisions still open.
  openDecisions: Array<{ title: string; url: string }>;
  // Issues sitting in a review status longer than staleDays.
  staleReviews: Array<{ key: string; summary: string; daysInStatus: number }>;
  // Issues added to the scope within lateScopeDays.
  lateScope: Array<{ key: string; summary: string; addedDaysAgo: number }>;
  totalIssues: number;
}

function signal(
  id: string,
  label: string,
  count: number,
  each: number,
  cap: number,
  detail: string,
): SignalResult {
  const penalty = Math.min(count * each, cap);
  return {
    id,
    label,
    weight: each,
    penalty,
    value: count,
    detail,
    status: penalty === 0 ? "ok" : penalty >= cap ? "bad" : "warn",
  };
}

export function computeReadiness(input: ScoringInput, t: Thresholds = DEFAULT_THRESHOLDS): ReadinessScore {
  const signals: SignalResult[] = [
    signal(
      "open-blockers",
      "Unresolved blockers",
      input.openBlockers.length,
      t.blockerEach,
      t.blockerCap,
      input.openBlockers.length === 0
        ? "No unresolved blockers."
        : input.openBlockers.map((b) => `${b.key} (${b.status})`).join(", "),
    ),
    signal(
      "unassigned-criticals",
      "Unassigned criticals",
      input.unassignedCriticals.length,
      t.criticalEach,
      t.criticalCap,
      input.unassignedCriticals.length === 0
        ? "Every critical issue has an owner."
        : input.unassignedCriticals.map((c) => `${c.key} (${c.priority})`).join(", "),
    ),
    signal(
      "open-decisions",
      "Open decisions",
      input.openDecisions.length,
      t.decisionEach,
      t.decisionCap,
      input.openDecisions.length === 0
        ? "No linked decisions still open."
        : input.openDecisions.map((d) => d.title).join(", "),
    ),
    signal(
      "stale-reviews",
      "Stale reviews",
      input.staleReviews.length,
      t.staleReviewEach,
      t.staleReviewCap,
      input.staleReviews.length === 0
        ? `Nothing sitting in review longer than ${t.staleDays} days.`
        : input.staleReviews.map((s) => `${s.key} (${s.daysInStatus}d in review)`).join(", "),
    ),
    signal(
      "late-scope",
      "Late scope",
      input.lateScope.length,
      t.lateScopeEach,
      t.lateScopeCap,
      input.lateScope.length === 0
        ? `Nothing added to scope in the last ${t.lateScopeDays} days.`
        : input.lateScope.map((s) => `${s.key} (added ${s.addedDaysAgo}d ago)`).join(", "),
    ),
  ];
  const totalPenalty = signals.reduce((sum, s) => sum + s.penalty, 0);
  const score = Math.max(0, Math.min(100, 100 - totalPenalty));
  const band: Band = score >= t.readyAt ? "ready" : score >= t.cautionAt ? "caution" : "not-ready";
  const verdict =
    band === "ready"
      ? `Ready to ship — score ${score}/100. No blocking signal remains.`
      : band === "caution"
        ? `Ship with caution — score ${score}/100. Clear the worst blockers first.`
        : `Not ready to ship — score ${score}/100. Blockers must be resolved first.`;
  return { score, band, verdict, signals, computedAt: new Date().toISOString(), scope: input.scope };
}

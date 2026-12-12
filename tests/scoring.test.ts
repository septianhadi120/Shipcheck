// ShipCheck scoring engine — unit tests (M2-A).
// Dependency-free: Node 24 built-in node:test + node:assert, run against the
// tsc-compiled output (see `npm test` in package.json). No API calls here —
// computeReadiness is pure, so every vector is deterministic.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  computeReadiness,
  DEFAULT_THRESHOLDS,
  ScoringInput,
  Thresholds,
  validateThresholds,
} from "../src/scoring";

const SCOPE = { type: "epic" as const, key: "PROJ-1", name: "PROJ-1" };

function input(over: Partial<ScoringInput> = {}): ScoringInput {
  return {
    scope: SCOPE,
    openBlockers: [],
    unassignedCriticals: [],
    openDecisions: [],
    staleReviews: [],
    lateScope: [],
    totalIssues: 0,
    ...over,
  };
}

const blocker = (key: string) => ({ key, summary: `Blocker ${key}`, status: "In Progress" });
const critical = (key: string) => ({ key, summary: `Critical ${key}`, priority: "Highest" });
const decision = (title: string) => ({ title, url: `https://example.invalid/wiki/${title}` });
const stale = (key: string, days = 7) => ({ key, summary: `Stale ${key}`, daysInStatus: days });
const late = (key: string, days = 2) => ({ key, summary: `Late ${key}`, addedDaysAgo: days });

function signalOf(r: ReturnType<typeof computeReadiness>, id: string) {
  const s = r.signals.find((x) => x.id === id);
  assert.ok(s, `signal ${id} exists`);
  return s;
}

// --- Empty scope / all-zero -------------------------------------------------

test("empty scope scores 100, band ready, every signal ok with zero penalty", () => {
  const r = computeReadiness(input());
  assert.equal(r.score, 100);
  assert.equal(r.band, "ready");
  assert.equal(r.signals.length, 5);
  for (const s of r.signals) {
    assert.equal(s.penalty, 0);
    assert.equal(s.value, 0);
    assert.equal(s.status, "ok");
  }
  assert.match(r.verdict, /Ready to ship/);
  assert.deepEqual(r.scope, SCOPE);
  assert.ok(!Number.isNaN(Date.parse(r.computedAt)));
});

// --- Each signal firing on its own ------------------------------------------

test("one blocker costs 12", () => {
  const r = computeReadiness(input({ openBlockers: [blocker("PROJ-2")] }));
  assert.equal(r.score, 88);
  assert.equal(r.band, "ready");
  const s = signalOf(r, "open-blockers");
  assert.equal(s.penalty, 12);
  assert.equal(s.value, 1);
  assert.equal(s.weight, 12);
  assert.equal(s.status, "warn");
  assert.match(s.detail, /PROJ-2/);
});

test("one unassigned critical costs 8", () => {
  const r = computeReadiness(input({ unassignedCriticals: [critical("PROJ-3")] }));
  assert.equal(r.score, 92);
  assert.equal(signalOf(r, "unassigned-criticals").penalty, 8);
});

test("one open decision costs 6", () => {
  const r = computeReadiness(input({ openDecisions: [decision("Ship date")] }));
  assert.equal(r.score, 94);
  assert.equal(signalOf(r, "open-decisions").penalty, 6);
  assert.match(signalOf(r, "open-decisions").detail, /Ship date/);
});

test("one stale review costs 5", () => {
  const r = computeReadiness(input({ staleReviews: [stale("PROJ-4")] }));
  assert.equal(r.score, 95);
  assert.equal(signalOf(r, "stale-reviews").penalty, 5);
  assert.match(signalOf(r, "stale-reviews").detail, /7d in review/);
});

test("one late-scope issue costs 4", () => {
  const r = computeReadiness(input({ lateScope: [late("PROJ-5")] }));
  assert.equal(r.score, 96);
  assert.equal(signalOf(r, "late-scope").penalty, 4);
});

test("signals add up: 1 blocker + 1 critical + 1 decision + 1 stale + 1 late = 35 penalty", () => {
  const r = computeReadiness(
    input({
      openBlockers: [blocker("PROJ-2")],
      unassignedCriticals: [critical("PROJ-3")],
      openDecisions: [decision("Ship date")],
      staleReviews: [stale("PROJ-4")],
      lateScope: [late("PROJ-5")],
    }),
  );
  assert.equal(r.score, 65);
  assert.equal(r.band, "caution");
  assert.equal(r.signals.reduce((sum, s) => sum + s.penalty, 0), 35);
});

// --- Per-signal caps ---------------------------------------------------------

test("blocker penalty caps at 36 (10 blockers would cost 120)", () => {
  const r = computeReadiness(
    input({ openBlockers: Array.from({ length: 10 }, (_, i) => blocker(`PROJ-${10 + i}`)) }),
  );
  const s = signalOf(r, "open-blockers");
  assert.equal(s.value, 10);
  assert.equal(s.penalty, 36);
  assert.equal(s.status, "bad");
  assert.equal(r.score, 64);
});

test("critical penalty caps at 24", () => {
  const r = computeReadiness(
    input({ unassignedCriticals: Array.from({ length: 10 }, (_, i) => critical(`PROJ-${10 + i}`)) }),
  );
  assert.equal(signalOf(r, "unassigned-criticals").penalty, 24);
  assert.equal(signalOf(r, "unassigned-criticals").status, "bad");
});

test("decision penalty caps at 18", () => {
  const r = computeReadiness(
    input({ openDecisions: Array.from({ length: 10 }, (_, i) => decision(`Decision ${i}`)) }),
  );
  assert.equal(signalOf(r, "open-decisions").penalty, 18);
});

test("stale-review penalty caps at 15", () => {
  const r = computeReadiness(
    input({ staleReviews: Array.from({ length: 10 }, (_, i) => stale(`PROJ-${10 + i}`)) }),
  );
  assert.equal(signalOf(r, "stale-reviews").penalty, 15);
});

test("late-scope penalty caps at 12", () => {
  const r = computeReadiness(
    input({ lateScope: Array.from({ length: 10 }, (_, i) => late(`PROJ-${10 + i}`)) }),
  );
  assert.equal(signalOf(r, "late-scope").penalty, 12);
});

test("exactly at cap is bad, one below cap is warn", () => {
  const atCap = computeReadiness(input({ openBlockers: [blocker("A"), blocker("B"), blocker("C")] }));
  assert.equal(signalOf(atCap, "open-blockers").penalty, 36);
  assert.equal(signalOf(atCap, "open-blockers").status, "bad");
  const belowCap = computeReadiness(input({ openBlockers: [blocker("A"), blocker("B")] }));
  assert.equal(signalOf(belowCap, "open-blockers").penalty, 24);
  assert.equal(signalOf(belowCap, "open-blockers").status, "warn");
});

// --- Band boundaries ---------------------------------------------------------

test("score 85 is ready (3 stale reviews = 15 penalty)", () => {
  const r = computeReadiness(
    input({ staleReviews: [stale("A"), stale("B"), stale("C")] }),
  );
  assert.equal(r.score, 85);
  assert.equal(r.band, "ready");
});

test("score 84 is caution (1 blocker + 1 late-scope = 16 penalty)", () => {
  const r = computeReadiness(input({ openBlockers: [blocker("A")], lateScope: [late("B")] }));
  assert.equal(r.score, 84);
  assert.equal(r.band, "caution");
  assert.match(r.verdict, /caution/);
});

test("score 60 is caution (3 blockers + 1 late-scope = 40 penalty)", () => {
  const r = computeReadiness(
    input({ openBlockers: [blocker("A"), blocker("B"), blocker("C")], lateScope: [late("D")] }),
  );
  assert.equal(r.score, 60);
  assert.equal(r.band, "caution");
});

test("score 59 is not-ready (3 blockers + 1 stale review = 41 penalty)", () => {
  const r = computeReadiness(
    input({ openBlockers: [blocker("A"), blocker("B"), blocker("C")], staleReviews: [stale("D")] }),
  );
  assert.equal(r.score, 59);
  assert.equal(r.band, "not-ready");
  assert.match(r.verdict, /Not ready/);
});

// --- Score floor -------------------------------------------------------------

test("score never drops below 0: all signals maxed (105 penalty) floors at 0", () => {
  const r = computeReadiness(
    input({
      openBlockers: Array.from({ length: 10 }, (_, i) => blocker(`B${i}`)),
      unassignedCriticals: Array.from({ length: 10 }, (_, i) => critical(`C${i}`)),
      openDecisions: Array.from({ length: 10 }, (_, i) => decision(`D${i}`)),
      staleReviews: Array.from({ length: 10 }, (_, i) => stale(`S${i}`)),
      lateScope: Array.from({ length: 10 }, (_, i) => late(`L${i}`)),
    }),
  );
  assert.equal(r.score, 0);
  assert.equal(r.band, "not-ready");
  assert.equal(r.signals.reduce((sum, s) => sum + s.penalty, 0), 105);
});

// --- Custom thresholds -------------------------------------------------------

test("custom thresholds change weights, caps and band edges", () => {
  const custom: Thresholds = {
    ...DEFAULT_THRESHOLDS,
    blockerEach: 10,
    blockerCap: 20,
    readyAt: 90,
    cautionAt: 70,
  };
  // 2 blockers at 10 each = 20 penalty -> score 80, caution under custom bands
  // (would have been 76 / caution under defaults too, but band edge differs).
  const r = computeReadiness(input({ openBlockers: [blocker("A"), blocker("B")] }), custom);
  assert.equal(signalOf(r, "open-blockers").penalty, 20);
  assert.equal(r.score, 80);
  assert.equal(r.band, "caution");
  // 1 blocker = 10 penalty -> score 90 -> ready under custom readyAt 90.
  const r2 = computeReadiness(input({ openBlockers: [blocker("A")] }), custom);
  assert.equal(r2.score, 90);
  assert.equal(r2.band, "ready");
  // Same input under defaults: 88, also ready — so assert the weight, not band.
  assert.equal(signalOf(r2, "open-blockers").weight, 10);
});

test("custom staleDays is reflected in the stale-review detail text", () => {
  const custom: Thresholds = { ...DEFAULT_THRESHOLDS, staleDays: 3 };
  const r = computeReadiness(input(), custom);
  assert.match(signalOf(r, "stale-reviews").detail, /3 days/);
  const customLate: Thresholds = { ...DEFAULT_THRESHOLDS, lateScopeDays: 3 };
  const r2 = computeReadiness(input(), customLate);
  assert.match(signalOf(r2, "late-scope").detail, /3 days/);
});

test("custom readyAt/cautionAt move the band edges", () => {
  const strict: Thresholds = { ...DEFAULT_THRESHOLDS, readyAt: 95, cautionAt: 80 };
  // Score 92 (1 critical) is ready by default but only caution when strict.
  const r = computeReadiness(input({ unassignedCriticals: [critical("A")] }), strict);
  assert.equal(r.score, 92);
  assert.equal(r.band, "caution");
  // Score 79 (3 stale + 1 decision = 21 penalty) is caution by default,
  // not-ready when strict (cautionAt 80).
  const r2 = computeReadiness(
    input({ staleReviews: [stale("A"), stale("B"), stale("C")], openDecisions: [decision("D")] }),
    strict,
  );
  assert.equal(r2.score, 79);
  assert.equal(r2.band, "not-ready");
});

// --- Defaults sanity ---------------------------------------------------------

test("DEFAULT_THRESHOLDS matches the documented weights and bands", () => {
  assert.deepEqual(DEFAULT_THRESHOLDS, {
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
  });
});

test("validateThresholds accepts defaults and rejects nonsense tuner input", () => {
  assert.equal(validateThresholds(DEFAULT_THRESHOLDS), null);
  assert.match(validateThresholds({ ...DEFAULT_THRESHOLDS, blockerEach: -1 }) || "", /blockerEach/);
  assert.match(validateThresholds({ ...DEFAULT_THRESHOLDS, staleDays: NaN }) || "", /staleDays/);
  assert.match(validateThresholds({ ...DEFAULT_THRESHOLDS, readyAt: 101 }) || "", /at most 100/);
  assert.match(validateThresholds({ ...DEFAULT_THRESHOLDS, readyAt: 60, cautionAt: 85 }) || "", /cautionAt/);
});

// Unit tests for src/actionItems.ts — pure shaping only (no Forge APIs).
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { applyEmptyScopeState, buildActionItems, countActionItems, emptyActionItems, formatGoNoGoDraft } from "../src/actionItems";

const URLS: Record<string, string> = {
  "SCD-1": "https://example.atlassian.net/browse/SCD-1",
  "SCD-2": "https://example.atlassian.net/browse/SCD-2",
  "SCD-3": "https://example.atlassian.net/browse/SCD-3",
  "SCD-4": "https://example.atlassian.net/browse/SCD-4",
};

describe("buildActionItems", () => {
  it("attaches the issue URL to every issue-based item", () => {
    const items = buildActionItems({
      blockers: [{ key: "SCD-1", summary: "Blocked work", status: "In Progress", url: URLS["SCD-1"] }],
      unassignedCriticals: [{ key: "SCD-2", summary: "No owner", priority: "Highest" }],
      openDecisions: [{ title: "Checkout provider", url: "https://example.atlassian.net/wiki/pages/1" }],
      staleReviews: [{ key: "SCD-3", summary: "Waiting", daysInStatus: 7 }],
      lateScope: [{ key: "SCD-4", summary: "Just added", addedDaysAgo: 2 }],
      webUrlByKey: URLS,
    });
    assert.equal(items.unassignedCriticals[0].url, URLS["SCD-2"]);
    assert.equal(items.staleReviews[0].url, URLS["SCD-3"]);
    assert.equal(items.lateScope[0].url, URLS["SCD-4"]);
    // Blockers and decisions already carry their own URL — passed through.
    assert.equal(items.blockers[0].url, URLS["SCD-1"]);
    assert.equal(items.openDecisions[0].url, "https://example.atlassian.net/wiki/pages/1");
    assert.equal(countActionItems(items), 5);
  });

  it("uses an empty URL instead of guessing when an issue is not in the map", () => {
    const items = buildActionItems({
      blockers: [],
      unassignedCriticals: [{ key: "SCD-99", summary: "Unknown issue", priority: "High" }],
      openDecisions: [],
      staleReviews: [],
      lateScope: [],
      webUrlByKey: URLS,
    });
    assert.equal(items.unassignedCriticals[0].url, "");
    assert.equal(countActionItems(items), 1);
  });

  it("preserves every field of each item", () => {
    const items = buildActionItems({
      blockers: [{ key: "SCD-1", summary: "B", status: "To Do", url: URLS["SCD-1"] }],
      unassignedCriticals: [{ key: "SCD-2", summary: "C", priority: "High" }],
      openDecisions: [{ title: "D", url: "https://example.invalid/d" }],
      staleReviews: [{ key: "SCD-3", summary: "S", daysInStatus: 12 }],
      lateScope: [{ key: "SCD-4", summary: "L", addedDaysAgo: 0 }],
      webUrlByKey: URLS,
    });
    assert.equal(items.staleReviews[0].daysInStatus, 12);
    assert.equal(items.lateScope[0].addedDaysAgo, 0);
    assert.equal(items.unassignedCriticals[0].priority, "High");
    assert.equal(items.blockers[0].status, "To Do");
  });
});

describe("emptyActionItems / countActionItems", () => {
  it("empty has zero items in every group and counts to 0", () => {
    const items = emptyActionItems();
    assert.deepEqual(Object.keys(items).sort(), [
      "blockers",
      "lateScope",
      "openDecisions",
      "staleReviews",
      "unassignedCriticals",
    ]);
    assert.equal(countActionItems(items), 0);
  });
});

describe("formatGoNoGoDraft", () => {
  it("names items from all five groups with URLs when present", () => {
    const items = buildActionItems({
      blockers: [{ key: "SCD-1", summary: "Blocked work", status: "In Progress", url: URLS["SCD-1"] }],
      unassignedCriticals: [{ key: "SCD-2", summary: "No owner", priority: "Highest" }],
      openDecisions: [{ title: "Checkout provider", url: "https://example.atlassian.net/wiki/pages/1" }],
      staleReviews: [{ key: "SCD-3", summary: "Waiting", daysInStatus: 7 }],
      lateScope: [{ key: "SCD-99", summary: "Just added", addedDaysAgo: 2 }],
      webUrlByKey: URLS,
    });
    const draft = formatGoNoGoDraft({
      scopeName: "v1.0",
      scopeType: "version",
      score: 42,
      verdict: "Not ready to ship — score 42/100.",
      mustChange: ["Unresolved blockers: SCD-1 (In Progress)"],
      actionItems: items,
    });
    assert.match(draft, /What must change \(5\):/);
    assert.match(draft, /Unresolved blockers \(1\):\n- SCD-1: Blocked work \(In Progress\) \(https:\/\/example\.atlassian\.net\/browse\/SCD-1\)/);
    assert.match(draft, /Unassigned criticals \(1\):\n- SCD-2: No owner \(priority: Highest\)/);
    assert.match(draft, /Open decisions \(1\):\n- Checkout provider/);
    assert.match(draft, /Stale reviews \(1\):\n- SCD-3: Waiting \(7 days in review\)/);
    // Empty URL is omitted, never rendered as "()" or a guessed link.
    assert.match(draft, /Late scope \(1\):\n- SCD-99: Just added \(added 2 days ago\)\n/);
    assert.doesNotMatch(draft, /\(\)/);
  });

  it("says nothing blocking when every group is empty", () => {
    const draft = formatGoNoGoDraft({
      scopeName: "v1.1",
      scopeType: "version",
      score: 88,
      verdict: "Ready to ship — score 88/100.",
      mustChange: [],
      actionItems: emptyActionItems(),
    });
    assert.match(draft, /What must change \(0\):\n- Nothing blocking/);
  });
});

describe("applyEmptyScopeState", () => {
  it("replaces a blind 100/ready with the no-issues state for a zero-issue scope", () => {
    const r = applyEmptyScopeState({
      band: "ready",
      verdict: "Ready to ship — score 100/100. No blocking signal remains.",
      totalIssues: 0,
      scopeName: "v2.0",
      scopeType: "version",
    });
    assert.equal(r.band, "no-issues");
    assert.equal(r.emptyScope, true);
    assert.match(r.verdict, /No issues in scope/);
    assert.doesNotMatch(r.verdict, /Ready to ship/);
    assert.doesNotMatch(r.verdict, /100\/100/);
  });

  it("leaves band and verdict untouched when the scope has issues", () => {
    const ready = applyEmptyScopeState({
      band: "ready",
      verdict: "Ready to ship — score 88/100. No blocking signal remains.",
      totalIssues: 12,
      scopeName: "v1.1",
      scopeType: "version",
    });
    assert.deepEqual(ready, {
      band: "ready",
      verdict: "Ready to ship — score 88/100. No blocking signal remains.",
      emptyScope: false,
    });
    const notReady = applyEmptyScopeState({
      band: "not-ready",
      verdict: "Not ready to ship — score 42/100. Blockers must be resolved first.",
      totalIssues: 9,
      scopeName: "v1.0",
      scopeType: "version",
    });
    assert.equal(notReady.band, "not-ready");
    assert.equal(notReady.emptyScope, false);
  });
});

describe("formatGoNoGoDraft empty scope", () => {
  it("says no issues in scope instead of quoting a ready score", () => {
    const draft = formatGoNoGoDraft({
      scopeName: "v2.0",
      scopeType: "version",
      score: 100,
      verdict: "No issues in scope — nothing to score yet.",
      mustChange: [],
      actionItems: emptyActionItems(),
      emptyScope: true,
    });
    assert.match(draft, /Go\/No-Go — v2\.0 \(version\)/);
    assert.match(draft, /No issues in scope/);
    assert.doesNotMatch(draft, /Score: 100\/100/);
    assert.doesNotMatch(draft, /Nothing blocking/);
    assert.doesNotMatch(draft, /Ready to ship/);
  });
});

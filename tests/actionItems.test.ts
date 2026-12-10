// Unit tests for src/actionItems.ts — pure shaping only (no Forge APIs).
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { buildActionItems, countActionItems, emptyActionItems } from "../src/actionItems";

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

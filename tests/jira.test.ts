// ShipCheck Jira helpers — unit tests (M2-D).
// Covers only the pure function reviewEntryDate (changelog parsing): the
// API calls need a live site and are verified by CI deploy + the M4
// fresh-site install test, not here. Run via `npm test`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { isReviewStatus, reviewEntryDate } from "../src/jira";

test("isReviewStatus matches common review statuses", () => {
  assert.equal(isReviewStatus("In Review"), true);
  assert.equal(isReviewStatus("in review"), true);
  assert.equal(isReviewStatus("Waiting for Review"), true);
  assert.equal(isReviewStatus("Code Review"), true);
  assert.equal(isReviewStatus("In Progress"), false);
  assert.equal(isReviewStatus("Done"), false);
  assert.equal(isReviewStatus("To Do"), false);
});

const h = (created: string, field: string, to: string | null) => ({
  created,
  items: [{ field, toString: to }],
});

test("reviewEntryDate finds the newest transition into the current status", () => {
  const r = reviewEntryDate(
    [
      h("2026-12-01T10:00:00.000Z", "status", "In Progress"),
      h("2026-12-03T10:00:00.000Z", "status", "In Review"),
      h("2026-12-05T10:00:00.000Z", "status", "In Progress"),
      h("2026-12-06T10:00:00.000Z", "status", "In Review"),
    ],
    "In Review",
    "2026-11-20T10:00:00.000Z",
  );
  assert.deepEqual(r, { since: "2026-12-06T10:00:00.000Z", exact: true });
});

test("reviewEntryDate works when histories arrive oldest-first", () => {
  const r = reviewEntryDate(
    [
      h("2026-12-06T10:00:00.000Z", "status", "In Review"),
      h("2026-12-03T10:00:00.000Z", "status", "In Review"),
    ],
    "In Review",
    "2026-11-20T10:00:00.000Z",
  );
  assert.deepEqual(r, { since: "2026-12-06T10:00:00.000Z", exact: true });
});

test("reviewEntryDate matches status case-insensitively", () => {
  const r = reviewEntryDate(
    [h("2026-12-03T10:00:00.000Z", "status", "IN REVIEW")],
    "In Review",
    "2026-11-20T10:00:00.000Z",
  );
  assert.equal(r.exact, true);
});

test("reviewEntryDate ignores non-status changes and other statuses", () => {
  const r = reviewEntryDate(
    [
      h("2026-12-04T10:00:00.000Z", "assignee", "someone"),
      h("2026-12-04T10:00:00.000Z", "status", "In Progress"),
      { created: "2026-12-05T10:00:00.000Z", items: [{ field: "status", toString: null }] },
    ],
    "In Review",
    "2026-11-20T10:00:00.000Z",
  );
  assert.deepEqual(r, { since: "2026-11-20T10:00:00.000Z", exact: false });
});

test("reviewEntryDate falls back to creation when the issue was created in review", () => {
  const r = reviewEntryDate([], "In Review", "2026-11-20T10:00:00.000Z");
  assert.deepEqual(r, { since: "2026-11-20T10:00:00.000Z", exact: false });
});

// ShipCheck Jira helpers — unit tests (M2-D).
// Covers only the pure function reviewEntryDate (changelog parsing): the
// API calls need a live site and are verified by CI deploy + the M4
// fresh-site install test, not here. Run via `npm test`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { collectSearchPages, isReviewStatus, reviewEntryDate, SearchPage } from "../src/jira";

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

// --- collectSearchPages (M4 pagination) -------------------------------------
// Fake fetcher over an in-memory list, mimicking /search/jql cursor pages:
// each page returns up to pageSize items, a nextPageToken while more remain,
// and isLast on the final page.
function fakeSearch(total: number) {
  const calls: Array<{ token: string | undefined; pageSize: number }> = [];
  const fetchPage = async (token: string | undefined, pageSize: number) => {
    calls.push({ token, pageSize });
    const start = token ? Number(token) : 0;
    const issues = Array.from({ length: Math.max(0, Math.min(pageSize, total - start)) }, (_, i) => start + i);
    const next = start + issues.length;
    const page: SearchPage<number> =
      next >= total ? { issues, isLast: true } : { issues, isLast: false, nextPageToken: String(next) };
    return { ok: true as const, data: page, error: null };
  };
  return { calls, fetchPage };
}

test("collectSearchPages returns a single last page without a second call", async () => {
  const { calls, fetchPage } = fakeSearch(3);
  const r = await collectSearchPages(fetchPage, { pageSize: 100, maxTotal: 1000 });
  assert.equal(r.ok, true);
  if (!r.ok) return;
  assert.deepEqual(r.data.issues, [0, 1, 2]);
  assert.equal(r.data.truncated, false);
  assert.equal(r.data.pages, 1);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].token, undefined);
});

test("collectSearchPages follows nextPageToken across pages (>100 scope)", async () => {
  const { calls, fetchPage } = fakeSearch(250);
  const r = await collectSearchPages(fetchPage, { pageSize: 100, maxTotal: 1000 });
  assert.equal(r.ok, true);
  if (!r.ok) return;
  assert.equal(r.data.issues.length, 250);
  assert.equal(r.data.issues[249], 249);
  assert.equal(r.data.truncated, false);
  assert.equal(r.data.pages, 3);
  assert.deepEqual(calls.map((c) => c.token), [undefined, "100", "200"]);
});

test("collectSearchPages caps at maxTotal and reports truncated", async () => {
  const { calls, fetchPage } = fakeSearch(5000);
  const r = await collectSearchPages(fetchPage, { pageSize: 100, maxTotal: 250 });
  assert.equal(r.ok, true);
  if (!r.ok) return;
  assert.equal(r.data.issues.length, 250);
  assert.equal(r.data.truncated, true);
  assert.equal(r.data.limit, 250);
  // Last request shrinks to the remaining room instead of over-fetching.
  assert.deepEqual(calls.map((c) => c.pageSize), [100, 100, 50]);
});

test("collectSearchPages hitting the cap exactly on the last page is not truncated", async () => {
  const { fetchPage } = fakeSearch(200);
  const r = await collectSearchPages(fetchPage, { pageSize: 100, maxTotal: 200 });
  assert.equal(r.ok, true);
  if (!r.ok) return;
  assert.equal(r.data.issues.length, 200);
  assert.equal(r.data.truncated, false);
});

test("collectSearchPages stops when the token disappears even if isLast is false", async () => {
  const fetchPage = async () => ({
    ok: true as const,
    data: { issues: [1, 2], isLast: false } as SearchPage<number>,
    error: null,
  });
  const r = await collectSearchPages(fetchPage, { pageSize: 100, maxTotal: 1000 });
  assert.equal(r.ok, true);
  if (!r.ok) return;
  assert.deepEqual(r.data.issues, [1, 2]);
  assert.equal(r.data.truncated, false);
  assert.equal(r.data.pages, 1);
});

test("collectSearchPages stops on a repeated token and reports truncated", async () => {
  const fetchPage = async () => ({
    ok: true as const,
    data: { issues: [1], isLast: false, nextPageToken: "same" } as SearchPage<number>,
    error: null,
  });
  const r = await collectSearchPages(fetchPage, { pageSize: 100, maxTotal: 1000 });
  assert.equal(r.ok, true);
  if (!r.ok) return;
  assert.equal(r.data.truncated, true);
  assert.equal(r.data.pages, 2);
});

test("collectSearchPages fails the whole search on a mid-walk error", async () => {
  let call = 0;
  const fetchPage = async () => {
    call++;
    if (call === 1) {
      return {
        ok: true as const,
        data: { issues: [1, 2], isLast: false, nextPageToken: "2" } as SearchPage<number>,
        error: null,
      };
    }
    return { ok: false as const, data: null, error: "jira search failed (500)" };
  };
  const r = await collectSearchPages(fetchPage, { pageSize: 2, maxTotal: 1000 });
  assert.equal(r.ok, false);
  if (r.ok) return;
  assert.match(r.error, /jira search failed \(500\) \(after 2 issue\(s\) in 1 page\(s\)\)/);
});

test("collectSearchPages handles an empty result set", async () => {
  const { fetchPage } = fakeSearch(0);
  const r = await collectSearchPages(fetchPage, { pageSize: 100, maxTotal: 1000 });
  assert.equal(r.ok, true);
  if (!r.ok) return;
  assert.deepEqual(r.data.issues, []);
  assert.equal(r.data.truncated, false);
});

// ShipCheck Confluence helpers — unit tests (M2-B).
// Covers only the pure functions (URL parsing + decision classification):
// the API calls need a live site and are verified by CI deploy + the M4
// fresh-site install test, not here. Run via `npm test`.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  classifyDecision,
  isConfluenceUrl,
  parseConfluencePageId,
  parseV2Labels,
  parseV2Page,
} from "../src/confluence";

test("parseConfluencePageId reads the id from /spaces/.../pages/<id>/ links", () => {
  assert.equal(
    parseConfluencePageId("https://example.atlassian.net/wiki/spaces/ENG/pages/123456/Ship-decision"),
    "123456",
  );
});

test("parseConfluencePageId reads pageId from viewpage.action links", () => {
  assert.equal(
    parseConfluencePageId("https://example.atlassian.net/wiki/pages/viewpage.action?pageId=98765"),
    "98765",
  );
});

test("parseConfluencePageId returns null for tiny links and display links", () => {
  assert.equal(parseConfluencePageId("https://example.atlassian.net/wiki/x/AbCdEf"), null);
  assert.equal(parseConfluencePageId("https://example.atlassian.net/wiki/display/ENG/Ship+decision"), null);
  assert.equal(parseConfluencePageId("https://example.com/not-confluence"), null);
});

test("isConfluenceUrl matches wiki links only", () => {
  assert.equal(isConfluenceUrl("https://example.atlassian.net/wiki/spaces/ENG/pages/1/x"), true);
  assert.equal(isConfluenceUrl("https://example.atlassian.net/wiki/display/ENG/x"), true);
  assert.equal(isConfluenceUrl("https://example.atlassian.net/browse/PROJ-1"), false);
  assert.equal(isConfluenceUrl("https://example.com/wiki/page"), true);
});

test("classifyDecision: archived page is closed", () => {
  assert.deepEqual(classifyDecision("archived", []), {
    status: "closed",
    note: "Page is archived, so the decision is treated as closed.",
  });
  assert.equal(classifyDecision("trashed", ["open"]).status, "closed");
});

test("classifyDecision: closed labels close the decision", () => {
  for (const label of ["decided", "decision-closed", "approved", "closed", "accepted"]) {
    const r = classifyDecision("current", [label]);
    assert.equal(r.status, "closed", label);
  }
});

test("classifyDecision: open labels open the decision", () => {
  for (const label of ["open", "undecided", "pending", "decision-open", "draft"]) {
    const r = classifyDecision("current", [label]);
    assert.equal(r.status, "open", label);
  }
});

test("classifyDecision: label matching ignores case and separators", () => {
  assert.equal(classifyDecision("current", ["Decision-Closed"]).status, "closed");
  assert.equal(classifyDecision("current", ["DECIDED"]).status, "closed");
  assert.equal(classifyDecision("current", ["decision_open"]).status, "open");
});

test("classifyDecision: no labels means unknown, never guessed", () => {
  const r = classifyDecision("current", []);
  assert.equal(r.status, "unknown");
  assert.match(r.note, /no decision labels/);
});

test("classifyDecision: unrelated labels mean unknown", () => {
  const r = classifyDecision("current", ["release-notes", "q4"]);
  assert.equal(r.status, "unknown");
  assert.match(r.note, /say nothing about the decision/);
});

test("classifyDecision: contradictory labels mean unknown", () => {
  const r = classifyDecision("current", ["open", "decided"]);
  assert.equal(r.status, "unknown");
  assert.match(r.note, /both open and closed/);
});

// --- v2 response parsing (Confluence REST API v2, 8 Dec 2026) ----------------
// Live shapes: GET /wiki/api/v2/pages/{id}?include-labels=true returns
// { id, status, title, labels: { results: [{ id, name, prefix }],
// meta: { hasMore } } }; GET /wiki/api/v2/pages/{id}/labels returns
// { results: [{ id, name, prefix }], _links: {...} }.

test("parseV2Page reads id/title/status/labels from a v2 page with include-labels", () => {
  const r = parseV2Page({
    id: "294914",
    status: "current",
    title: "Ship 1.0 — go-live decision",
    labels: {
      results: [{ id: "1", name: "open", prefix: "global" }],
      meta: { hasMore: false },
    },
  });
  assert.equal(r.id, "294914");
  assert.equal(r.title, "Ship 1.0 — go-live decision");
  assert.equal(r.status, "current");
  assert.deepEqual(r.labels, ["open"]);
  assert.equal(r.labelsTruncated, false);
});

test("parseV2Page preserves archived status and closed labels", () => {
  const r = parseV2Page({
    id: "294927",
    status: "archived",
    title: "Old decision",
    labels: { results: [{ id: "2", name: "decided", prefix: "global" }], meta: {} },
  });
  assert.equal(r.status, "archived");
  assert.deepEqual(r.labels, ["decided"]);
  assert.equal(r.labelsTruncated, false);
});

test("parseV2Page: missing labels block means truncated, not 'no labels'", () => {
  const r = parseV2Page({ id: "123", status: "current", title: "No labels key" });
  assert.deepEqual(r.labels, []);
  assert.equal(r.labelsTruncated, true);
});

test("parseV2Page: labels.meta.hasMore means the embedded list is partial", () => {
  const r = parseV2Page({
    id: "123",
    status: "current",
    title: "Many labels",
    labels: {
      results: [{ id: "1", name: "open", prefix: "global" }],
      meta: { hasMore: true, cursor: "abc" },
    },
  });
  assert.deepEqual(r.labels, ["open"]);
  assert.equal(r.labelsTruncated, true);
});

test("parseV2Page: empty embedded results are genuinely no labels", () => {
  const r = parseV2Page({
    id: "123",
    status: "current",
    title: "Unlabelled",
    labels: { results: [], meta: { hasMore: false } },
  });
  assert.deepEqual(r.labels, []);
  assert.equal(r.labelsTruncated, false);
});

test("parseV2Page coerces numeric ids and lowercases status", () => {
  const r = parseV2Page({ id: 294914, status: "Current", title: "T", labels: { results: [] } });
  assert.equal(r.id, "294914");
  assert.equal(r.status, "current");
});

test("parseV2Labels reads names from a v2 labels list", () => {
  assert.deepEqual(
    parseV2Labels({
      results: [
        { id: "1", name: "decided", prefix: "global" },
        { id: "2", name: "q4", prefix: "global" },
        { id: "3", name: "", prefix: "global" },
      ],
    }),
    ["decided", "q4"],
  );
  assert.deepEqual(parseV2Labels({ results: [] }), []);
  assert.deepEqual(parseV2Labels({}), []);
  assert.deepEqual(parseV2Labels(null), []);
});

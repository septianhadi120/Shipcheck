// ShipCheck Confluence helpers — unit tests (M2-B).
// Covers only the pure functions (URL parsing + decision classification):
// the API calls need a live site and are verified by CI deploy + the M4
// fresh-site install test, not here. Run via `npm test`.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  classifyDecision,
  isConfluenceUrl,
  parseConfluencePageHint,
  parseConfluencePageId,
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

test("parseConfluencePageHint reads space key + title from /display/ links", () => {
  assert.deepEqual(
    parseConfluencePageHint("https://example.atlassian.net/wiki/display/ENG/Ship+decision"),
    { spaceKey: "ENG", title: "Ship decision" },
  );
  assert.equal(parseConfluencePageHint("https://example.atlassian.net/wiki/spaces/ENG/pages/123/x"), null);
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

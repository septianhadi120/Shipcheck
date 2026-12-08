// Confluence decision-status wiring (M2-B). All calls run as the user
// (asUser), so results are permission-filtered to what that person can
// already see. Every helper answers { ok, data, error } and never throws.
//
// How a linked page becomes "open" or "closed":
// Confluence has no built-in decision status field, so we read what the
// page itself says:
//   1. Page lifecycle status (v1 content API): archived / trashed pages are
//      retired, so the decision they held is closed.
//   2. Labels (v1 content-labels API): teams commonly mark decisions with
//      labels such as "decided", "approved", "open" or "undecided".
//   3. Anything else is "unknown" — reported honestly in `notes`, never
//      guessed, and never penalised in the score.
//
// Endpoints used (all Confluence REST v1, under /wiki):
//   GET /rest/api/content/{id}?status=any   — classic scope
//     read:confluence-content.summary (no expansions used).
//   GET /rest/api/content/{id}/label        — same classic scope family
//     (label reads; official v1 label-info doc lists
//     read:confluence-content.summary as the Classic scope).
//   GET /rest/api/content/search?cql=...    — classic scope
//     search:confluence (CQL fallback when a link carries no page id).
// The v2 pages API is deliberately NOT used: it needs the granular
// read:page:confluence scope, which the classic summary scope does not cover.
// CI `forge lint` validates the manifest scopes for these endpoints.
import api, { route, Route } from "@forge/api";

export type DecisionStatus = "open" | "closed" | "unknown";

export interface ConfluenceDecision {
  title: string;
  url: string;
  status: DecisionStatus;
  labels: string[];
  /** How the status was determined, or why it could not be determined. */
  note: string;
}

interface Ok<T> {
  ok: true;
  data: T;
  error: null;
}
interface Err {
  ok: false;
  data: null;
  error: string;
}
type Res<T> = Ok<T> | Err;

const ok = <T>(data: T): Res<T> => ({ ok: true, data, error: null });
const err = (error: string): Res<never> => ({ ok: false, data: null, error });

// NOTE: `route` is a tagged template that REJECTS a whole path passed as one
// interpolation (`route`${path}`` throws "Disallowing path manipulation
// attempt" for any path containing "/"). Routes must be built with the path
// literal in the template and only single segments interpolated. Verified
// live against @forge/api 8.4.0 (node, 8 Dec 2026). Query values
// interpolated after a literal "?" ARE percent-encoded, which is correct.
async function confluenceGet<T>(url: Route, label: string): Promise<Res<T>> {
  try {
    const res = await api.asUser().requestConfluence(url);
    if (!res.ok) return err(`confluence GET ${label} failed (${res.status})`);
    return ok((await res.json()) as T);
  } catch (e: any) {
    return err(`confluence GET ${label} error: ${String(e?.message || e)}`);
  }
}

// --- URL parsing ------------------------------------------------------------
// Confluence page links come in several shapes:
//   https://<site>.atlassian.net/wiki/spaces/<KEY>/pages/<ID>/<slug>
//   https://<site>.atlassian.net/wiki/pages/viewpage.action?pageId=<ID>
//   https://<site>.atlassian.net/wiki/display/<KEY>/<Title+With+Plus>
//   https://<site>.atlassian.net/wiki/x/<tiny-link-code>  (unresolvable here)
// Only the first two carry a numeric page id. The display form carries a
// space key + title, which the CQL fallback can search for. Tiny links carry
// neither and cannot be resolved without the page itself.

export function parseConfluencePageId(url: string): string | null {
  const m =
    url.match(/\/pages\/(\d+)(?:\/|$|\?|#)/) ||
    url.match(/[?&]pageId=(\d+)(?:&|$|#)/);
  return m ? m[1] : null;
}

export function parseConfluencePageHint(url: string): { spaceKey: string; title: string } | null {
  const m = url.match(/\/display\/([^/?#]+)\/([^/?#]+)/);
  if (!m) return null;
  const title = decodeURIComponent(m[2].replace(/\+/g, " ")).trim();
  if (!title) return null;
  return { spaceKey: m[1], title };
}

export function isConfluenceUrl(url: string): boolean {
  return /atlassian\.net\/wiki|\/wiki\//i.test(url);
}

// --- Page reads --------------------------------------------------------------

interface PageSummary {
  id: string;
  title: string;
  type: string;
  status: string;
}

async function getPageById(pageId: string): Promise<Res<PageSummary>> {
  const r = await confluenceGet<any>(
    route`/wiki/rest/api/content/${pageId}?status=any`,
    `content/${pageId}`,
  );
  if (!r.ok) return r;
  return ok({
    id: String(r.data.id),
    title: r.data.title || "",
    type: r.data.type || "page",
    status: String(r.data.status || "current").toLowerCase(),
  });
}

async function getPageLabels(pageId: string): Promise<Res<string[]>> {
  const r = await confluenceGet<any>(
    route`/wiki/rest/api/content/${pageId}/label?limit=200`,
    `content/${pageId}/label`,
  );
  if (!r.ok) return r;
  const labels = (r.data.results || [])
    .map((l: any) => String(l.name || ""))
    .filter((n: string) => n.length > 0);
  return ok(labels);
}

// CQL fallback: find a page by space key + title (used for /display/ links,
// which carry no page id). Title matching is fuzzy on purpose — the slug in
// a display URL is the page title with spaces as "+" — so we search by the
// title text and take the first exact (case-insensitive) title match.
async function searchPageByTitle(spaceKey: string, title: string): Promise<Res<PageSummary>> {
  const cql = `space=${spaceKey} AND type=page AND title~"${title.replace(/"/g, "")}"`;
  const r = await confluenceGet<any>(
    route`/wiki/rest/api/content/search?cql=${cql}`,
    "content/search",
  );
  if (!r.ok) return r;
  const exact = (r.data.results || []).find(
    (c: any) => String(c.title || "").toLowerCase() === title.toLowerCase(),
  );
  const first = exact || r.data.results?.[0];
  if (!first) return err(`no Confluence page titled "${title}" in space ${spaceKey}`);
  return ok({
    id: String(first.id),
    title: first.title || title,
    type: first.type || "page",
    status: String(first.status || "current").toLowerCase(),
  });
}

// --- Classification ----------------------------------------------------------
// Labels teams use to mark a decision's outcome. Normalised: lowercased,
// hyphens/underscores/spaces stripped, so "decision-closed", "decision_closed"
// and "decisionclosed" all match. A page carrying both an open and a closed
// label is contradictory — status stays unknown, never guessed.
const CLOSED_LABELS = new Set([
  "decided",
  "decisionclosed",
  "closed",
  "approved",
  "done",
  "resolved",
  "accepted",
  "final",
  "shipped",
  "decisionmade",
]);
const OPEN_LABELS = new Set([
  "open",
  "undecided",
  "pending",
  "draft",
  "proposed",
  "inprogress",
  "decisionopen",
  "todo",
  "todecide",
  "awaitingdecision",
]);

const normaliseLabel = (label: string) => label.toLowerCase().replace(/[-_ ]/g, "");

export function classifyDecision(pageStatus: string, labels: string[]): { status: DecisionStatus; note: string } {
  if (pageStatus === "archived" || pageStatus === "trashed" || pageStatus === "deleted") {
    return { status: "closed", note: `Page is ${pageStatus}, so the decision is treated as closed.` };
  }
  const normalised = labels.map(normaliseLabel);
  const hasClosed = normalised.some((l) => CLOSED_LABELS.has(l));
  const hasOpen = normalised.some((l) => OPEN_LABELS.has(l));
  if (hasClosed && hasOpen) {
    return {
      status: "unknown",
      note: `Page carries both open and closed labels (${labels.join(", ")}); status not determined.`,
    };
  }
  if (hasClosed) {
    const hit = labels.find((l) => CLOSED_LABELS.has(normaliseLabel(l)));
    return { status: "closed", note: `Label "${hit}" marks the decision closed.` };
  }
  if (hasOpen) {
    const hit = labels.find((l) => OPEN_LABELS.has(normaliseLabel(l)));
    return { status: "open", note: `Label "${hit}" marks the decision open.` };
  }
  return {
    status: "unknown",
    note:
      labels.length === 0
        ? "Page has no decision labels and is still current; status not determined."
        : `Page labels (${labels.join(", ")}) say nothing about the decision; status not determined.`,
  };
}

// --- Public API --------------------------------------------------------------

// Resolve one linked Confluence page and determine its decision status.
// Never throws; an unresolvable or unreadable page comes back as
// status "unknown" with a note explaining why.
export async function checkDecision(url: string): Promise<ConfluenceDecision> {
  const pageId = parseConfluencePageId(url);
  let page: Res<PageSummary>;
  let resolvedBy = "page id from link";
  if (pageId) {
    page = await getPageById(pageId);
  } else {
    const hint = parseConfluencePageHint(url);
    if (!hint) {
      return {
        title: url,
        url,
        status: "unknown",
        labels: [],
        note: "Link carries no Confluence page id or title, so the page could not be resolved.",
      };
    }
    page = await searchPageByTitle(hint.spaceKey, hint.title);
    resolvedBy = `CQL search for "${hint.title}" in space ${hint.spaceKey}`;
  }
  if (!page.ok) {
    return {
      title: url,
      url,
      status: "unknown",
      labels: [],
      note: `Page could not be read (${resolvedBy}): ${page.error}`,
    };
  }
  const labels = await getPageLabels(page.data.id);
  if (!labels.ok) {
    // Labels unreadable (for example a scope gap) — fall back to the page
    // lifecycle status alone and say so; never guess from nothing.
    const classified = classifyDecision(page.data.status, []);
    return {
      title: page.data.title || url,
      url,
      status: classified.status,
      labels: [],
      note: `${classified.note} Labels could not be read (${labels.error}).`,
    };
  }
  const classified = classifyDecision(page.data.status, labels.data);
  return { title: page.data.title || url, url, status: classified.status, labels: labels.data, note: classified.note };
}

// Check every linked page. Duplicated links are checked once.
export async function checkDecisions(urls: string[]): Promise<ConfluenceDecision[]> {
  const seen = new Set<string>();
  const out: ConfluenceDecision[] = [];
  for (const url of urls) {
    if (seen.has(url)) continue;
    seen.add(url);
    out.push(await checkDecision(url));
  }
  return out;
}

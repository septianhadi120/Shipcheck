// Confluence decision-status wiring (M2-B, migrated to REST API v2 8 Dec 2026).
// All calls run as the user (asUser), so results are permission-filtered to
// what that person can already see. Every helper answers { ok, data, error }
// and never throws.
//
// How a linked page becomes "open" or "closed":
// Confluence has no built-in decision status field, so we read what the
// page itself says:
//   1. Page lifecycle status (v2 page read): archived / trashed pages are
//      retired, so the decision they held is closed.
//   2. Labels (v2, embedded in the page read via include-labels, or the
//      dedicated labels endpoint): teams commonly mark decisions with
//      labels such as "decided", "approved", "open" or "undecided".
//   3. Anything else is "unknown" — reported honestly in `notes`, never
//      guessed, and never penalised in the score.
//
// Endpoints used (all Confluence REST v2, under /wiki/api/v2):
//   GET /pages/{id}?include-labels=true
//     — granular scope read:page:confluence. Returns the page (id, status,
//       title) with its labels embedded (labels.results[].name).
//   GET /pages/{id}/labels?limit=200
//     — same scope. Used only when the embedded label list is truncated
//       (labels.meta.hasMore) or missing, to fetch the full list.
//   GET /pages/{id}?status=archived&status=trashed&status=deleted&include-labels=true
//     — same scope. Retry for pages the default read does not return
//       (non-current lifecycle states); the v2 equivalent of the v1
//       ?status=any read.
//
// Why v2 (8 Dec 2026, verified live twice): the v1 content endpoints
// (GET /rest/api/content/{id} and .../{id}/label) returned 410 Gone on
// septian-hadi.atlassian.net — first 403, then 410 after the app was
// installed into Confluence. Atlassian deprecated the v1 content endpoints
// (RFC-19; removal announced, then carried out site by site), and a 410
// means the endpoint has been removed on that site. The v1 code is gone:
// keeping a v1 fallback would only add a call that always fails here.
// The classic scope read:confluence-content.summary is removed from the
// manifest for the same reason; the only Confluence scope the app now
// needs is the granular read:page:confluence, which covers both the page
// read and the labels read (official v2 API reference, fetched 8 Dec 2026).
// A CQL-search fallback (GET /rest/api/content/search, classic scope
// search:confluence) for /display/ links was written, then REMOVED 8 Dec
// 2026: adding search:confluence to the manifest broke CI `forge lint` in
// 7 consecutive runs (every tree carrying it failed at Lint; every tree
// without it passed Lint), and the log is not readable without auth, so the
// exact lint complaint is unknown. /display/ links (no page id) therefore
// resolve to "unknown" with an honest note instead of being searched for.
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
// Only the first two carry a numeric page id. Display and tiny links carry
// no page id and cannot be resolved without a CQL search, which this app
// does not do (see the scope note above) — they come back "unknown".

export function parseConfluencePageId(url: string): string | null {
  const m =
    url.match(/\/pages\/(\d+)(?:\/|$|\?|#)/) ||
    url.match(/[?&]pageId=(\d+)(?:&|$|#)/);
  return m ? m[1] : null;
}

export function isConfluenceUrl(url: string): boolean {
  return /atlassian\.net\/wiki|\/wiki\//i.test(url);
}

// --- v2 response parsing (pure; exported for unit tests) ---------------------
// v2 page shape (GET /pages/{id}?include-labels=true):
//   { id: "294914", status: "current", title: "...",
//     labels: { results: [{ id, name, prefix }], meta: { hasMore, cursor } } }
// v2 labels shape (GET /pages/{id}/labels):
//   { results: [{ id, name, prefix }], _links: { next, base } }

export interface ParsedV2Page {
  id: string;
  title: string;
  status: string;
  labels: string[];
  /** True when the embedded label list is partial or absent. */
  labelsTruncated: boolean;
}

export function parseV2Page(data: any): ParsedV2Page {
  const labelsBlock = data?.labels;
  const embedded = Array.isArray(labelsBlock?.results)
    ? labelsBlock.results
        .map((l: any) => String(l?.name || ""))
        .filter((n: string) => n.length > 0)
    : null;
  return {
    id: String(data?.id ?? ""),
    title: data?.title || "",
    status: String(data?.status || "current").toLowerCase(),
    labels: embedded ?? [],
    // An absent labels block (include-labels ignored) counts as truncated
    // so the caller fetches the dedicated labels endpoint instead of
    // concluding the page has no labels.
    labelsTruncated: embedded === null || labelsBlock?.meta?.hasMore === true,
  };
}

export function parseV2Labels(data: any): string[] {
  return (Array.isArray(data?.results) ? data.results : [])
    .map((l: any) => String(l?.name || ""))
    .filter((n: string) => n.length > 0);
}

// --- Page reads --------------------------------------------------------------

async function fetchPage(pageId: string, retired: boolean): Promise<Res<ParsedV2Page>> {
  const r = retired
    ? await confluenceGet<any>(
        route`/wiki/api/v2/pages/${pageId}?status=archived&status=trashed&status=deleted&include-labels=true`,
        `pages/${pageId} (retired)`,
      )
    : await confluenceGet<any>(
        route`/wiki/api/v2/pages/${pageId}?include-labels=true`,
        `pages/${pageId}`,
      );
  if (!r.ok) return r;
  return ok(parseV2Page(r.data));
}

async function getPageById(pageId: string): Promise<Res<ParsedV2Page>> {
  const first = await fetchPage(pageId, false);
  if (first.ok) return first;
  // The default read returns current pages; a retired page (archived /
  // trashed / deleted) needs the explicit status filter. A page that does
  // not exist at all fails both reads and stays unknown.
  const retired = await fetchPage(pageId, true);
  if (retired.ok) return retired;
  return err(`${first.error}; retired-status retry also failed (${retired.error})`);
}

async function getPageLabels(pageId: string): Promise<Res<string[]>> {
  const r = await confluenceGet<any>(
    route`/wiki/api/v2/pages/${pageId}/labels?limit=200`,
    `pages/${pageId}/labels`,
  );
  if (!r.ok) return r;
  return ok(parseV2Labels(r.data));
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
  if (!pageId) {
    return {
      title: url,
      url,
      status: "unknown",
      labels: [],
      note: "Link carries no Confluence page id, so the page could not be resolved (no CQL search in this app — see src/confluence.ts).",
    };
  }
  const page = await getPageById(pageId);
  if (!page.ok) {
    return {
      title: url,
      url,
      status: "unknown",
      labels: [],
      note: `Page could not be read: ${page.error}`,
    };
  }
  let labels = page.data.labels;
  let labelsNote = "";
  if (page.data.labelsTruncated) {
    // Embedded label list was partial or absent — fetch the full list from
    // the dedicated endpoint. If that also fails, classify on the labels
    // we do have (possibly none) and say so; never guess from nothing.
    const full = await getPageLabels(page.data.id);
    if (full.ok) {
      labels = full.data;
    } else {
      labelsNote = ` Full label list could not be read (${full.error}); classification uses the labels that were returned.`;
    }
  }
  const classified = classifyDecision(page.data.status, labels);
  return {
    title: page.data.title || url,
    url,
    status: classified.status,
    labels,
    note: classified.note + labelsNote,
  };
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

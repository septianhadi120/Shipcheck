// Jira REST helpers for ShipCheck. All calls run as the user (asUser), so
// results are permission-filtered to what that person can already see.
// Every helper answers { ok, data, error } and never throws.
import api, { route, Route } from "@forge/api";

export interface JiraIssue {
  key: string;
  id: string;
  summary: string;
  status: string;
  priority: string | null;
  assignee: { accountId: string; displayName: string } | null;
  reporter: { accountId: string; displayName: string } | null;
  created: string;
  updated: string;
  webUrl: string;
  issueLinks: Array<{
    type: string;
    inwardIssueKey?: string;
    outwardIssueKey?: string;
  }>;
}

export interface JiraVersion {
  id: string;
  name: string;
  released: boolean;
  releaseDate?: string;
  startDate?: string;
}

export interface RemoteLink {
  id: number;
  title: string;
  url: string;
  relationship?: string;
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

// NOTE (M2-B): `route` is a tagged template that REJECTS a whole path passed
// as one interpolation (`route`${path}`` throws "Disallowing path
// manipulation attempt" for any path containing "/"). Routes must be built
// with the path literal in the template and only single segments
// interpolated. Verified live against @forge/api 8.4.0 (node, 8 Dec 2026):
// whole-path interpolation throws, segment interpolation works.
async function jiraGet<T>(url: Route): Promise<Res<T>> {
  try {
    const res = await api.asUser().requestJira(url);
    if (!res.ok) return err(`jira GET ${url.value} failed (${res.status})`);
    return ok((await res.json()) as T);
  } catch (e: any) {
    return err(`jira GET ${url.value} error: ${String(e?.message || e)}`);
  }
}

function toIssue(raw: any, siteUrl: string): JiraIssue {
  const f = raw.fields || {};
  return {
    key: raw.key,
    id: String(raw.id),
    summary: f.summary || "",
    status: f.status?.name || "Unknown",
    priority: f.priority?.name || null,
    assignee: f.assignee
      ? { accountId: f.assignee.accountId, displayName: f.assignee.displayName }
      : null,
    reporter: f.reporter
      ? { accountId: f.reporter.accountId, displayName: f.reporter.displayName }
      : null,
    created: f.created || "",
    updated: f.updated || "",
    webUrl: `${siteUrl}/browse/${raw.key}`,
    issueLinks: (f.issuelinks || []).map((l: any) => ({
      type: l.type?.name || l.type?.inward || "links",
      inwardIssueKey: l.inwardIssue?.key,
      outwardIssueKey: l.outwardIssue?.key,
    })),
  };
}

const ISSUE_FIELDS = "summary,status,priority,assignee,reporter,created,updated,issuelinks";

export async function getProject(projectKey: string): Promise<Res<{ key: string; name: string }>> {
  return jiraGet<{ key: string; name: string }>(route`/rest/api/3/project/${projectKey}`);
}

export async function listVersions(projectKey: string): Promise<Res<JiraVersion[]>> {
  const r = await jiraGet<any[]>(route`/rest/api/3/project/${projectKey}/versions`);
  if (!r.ok) return r;
  return ok(
    r.data.map((v) => ({
      id: String(v.id),
      name: v.name,
      released: !!v.released,
      releaseDate: v.releaseDate,
      startDate: v.startDate,
    })),
  );
}

// --- Paginated JQL search (M4) ----------------------------------------------
// POST /rest/api/3/search/jql pages by cursor, not offset: the request body
// carries { jql, fields, maxResults, nextPageToken? } and each response
// carries { issues, nextPageToken?, isLast } — there is no `total`. The last
// page sets isLast and omits nextPageToken. (Verified against Atlassian's
// enhanced-search docs/migration notes, CHANGE-2046, 12 Dec 2026.) The old
// single call with maxResults=100 silently cut any scope over 100 issues.

export interface SearchPage<T> {
  issues: T[];
  nextPageToken?: string;
  isLast?: boolean;
}

export interface PaginatedSearch<T> {
  issues: T[];
  /** True when the cap stopped the walk while more results remained. */
  truncated: boolean;
  /** The total cap that was applied. */
  limit: number;
  pages: number;
}

export const SEARCH_PAGE_SIZE = 100;
export const SEARCH_MAX_TOTAL = 1000;

// Pure pagination walk over a page fetcher — unit-tested with a fake fetcher
// in tests/jira.test.ts. Stops on isLast, on a missing token, on an empty
// page, or on a repeated token (a misbehaving cursor must not loop forever;
// that stop is reported as truncated, never as complete). A fetch error
// mid-walk fails the whole search: returning the partial pages as if they
// were the full scope would silently understate the score's inputs.
export async function collectSearchPages<T>(
  fetchPage: (nextPageToken: string | undefined, pageSize: number) => Promise<Res<SearchPage<T>>>,
  opts: { pageSize?: number; maxTotal?: number } = {},
): Promise<Res<PaginatedSearch<T>>> {
  const pageSize = Math.max(1, opts.pageSize ?? SEARCH_PAGE_SIZE);
  const limit = Math.max(1, opts.maxTotal ?? SEARCH_MAX_TOTAL);
  const issues: T[] = [];
  const seenTokens = new Set<string>();
  let nextPageToken: string | undefined;
  let pages = 0;
  for (;;) {
    const want = Math.min(pageSize, limit - issues.length);
    const page = await fetchPage(nextPageToken, want);
    if (!page.ok) {
      return err(
        pages === 0 ? page.error : `${page.error} (after ${issues.length} issue(s) in ${pages} page(s))`,
      );
    }
    pages++;
    const batch = page.data.issues || [];
    const room = limit - issues.length;
    issues.push(...batch.slice(0, room));
    const droppedFromPage = batch.length > room;
    const hasMore = !page.data.isLast && !!page.data.nextPageToken;
    if (issues.length >= limit) {
      return ok({ issues, truncated: droppedFromPage || hasMore, limit, pages });
    }
    if (!hasMore || batch.length === 0) {
      return ok({ issues, truncated: false, limit, pages });
    }
    if (seenTokens.has(page.data.nextPageToken as string)) {
      return ok({ issues, truncated: true, limit, pages });
    }
    seenTokens.add(page.data.nextPageToken as string);
    nextPageToken = page.data.nextPageToken;
  }
}

export interface SearchResult {
  issues: JiraIssue[];
  truncated: boolean;
  limit: number;
}

// Search all issues matching `jql`, paging 100 at a time up to `maxTotal`
// (default 1000). Callers MUST surface `truncated` to the user (dashboard
// notes / agent notes) — a capped scope scored as if complete is a lie.
export async function searchIssues(jql: string, maxTotal = SEARCH_MAX_TOTAL): Promise<Res<SearchResult>> {
  const walked = await collectSearchPages<JiraIssue>(
    async (nextPageToken, pageSize) => {
      try {
        const body: Record<string, unknown> = {
          jql,
          fields: ISSUE_FIELDS.split(","),
          maxResults: pageSize,
        };
        if (nextPageToken) body.nextPageToken = nextPageToken;
        const res = await api.asUser().requestJira(route`/rest/api/3/search/jql`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
        if (!res.ok) return err(`jira search failed (${res.status}) for jql: ${jql}`);
        const json: any = await res.json();
        // webUrl base is derived from the page's first issue's self URL host.
        const siteUrl = (json.issues?.[0]?.self || "").replace(/\/rest\/api\/3\/issue\/.*$/, "") || "";
        return ok({
          issues: (json.issues || []).map((raw: any) => toIssue(raw, siteUrl)),
          nextPageToken: json.nextPageToken || undefined,
          isLast: json.isLast === true,
        });
      } catch (e: any) {
        return err(`jira search error: ${String(e?.message || e)}`);
      }
    },
    { maxTotal },
  );
  if (!walked.ok) return walked;
  return ok({ issues: walked.data.issues, truncated: walked.data.truncated, limit: walked.data.limit });
}

export async function getIssue(issueKey: string): Promise<Res<JiraIssue>> {
  // Field list is literal in the template: interpolating it would
  // percent-encode the commas (harmless) — literal keeps the URL readable.
  const r = await jiraGet<any>(
    route`/rest/api/3/issue/${issueKey}?fields=summary,status,priority,assignee,reporter,created,updated,issuelinks`,
  );
  if (!r.ok) return r;
  const siteUrl = (r.data.self || "").replace(/\/rest\/api\/3\/issue\/.*$/, "") || "";
  return ok(toIssue(r.data, siteUrl));
}

export async function versionIssues(projectKey: string, versionId: string): Promise<Res<SearchResult>> {
  return searchIssues(`project = ${projectKey} AND fixVersion = ${versionId} ORDER BY updated DESC`);
}

export async function epicIssues(epicKey: string): Promise<Res<SearchResult>> {
  return searchIssues(`parent = ${epicKey} ORDER BY updated DESC`);
}

export async function remoteLinks(issueKey: string): Promise<Res<RemoteLink[]>> {
  const r = await jiraGet<any[]>(route`/rest/api/3/issue/${issueKey}/remotelink`);
  if (!r.ok) return r;
  return ok(
    r.data.map((l: any) => ({
      id: l.id,
      title: l.object?.title || l.object?.url || "link",
      url: l.object?.url || "",
      relationship: l.relationship,
    })),
  );
}

// Counts issues in the scope whose status is "In Review"-like and untouched
// for more than `staleDays`. Status names vary by project; we match common
// review statuses case-insensitively.
export function isReviewStatus(status: string): boolean {
  return /review|in progress review|waiting for review/i.test(status);
}

// --- Stale-review age from the changelog (M2-D) ------------------------------
// `updated` only says when the issue last changed at all (a comment refreshes
// it), so the M0 approximation understated review age whenever anything
// touched the issue. The changelog says exactly when the issue entered its
// current status. Pure parsing, unit-tested in tests/jira.test.ts.

export interface ChangelogHistory {
  created: string;
  items: Array<{ field: string; toString?: string | null }>;
}

const daysAgo = (iso: string) => (Date.now() - new Date(iso).getTime()) / 86400000;

// Find when the issue entered `currentStatus`: the newest changelog history
// whose status change lands on it. Falls back to the creation date when no
// such transition exists (the issue was created in that status, or the
// returned histories do not reach back far enough) — `exact` says which.
export function reviewEntryDate(
  histories: ChangelogHistory[],
  currentStatus: string,
  created: string,
): { since: string; exact: boolean } {
  const target = currentStatus.toLowerCase();
  const sorted = [...histories].sort(
    (a, b) => new Date(b.created).getTime() - new Date(a.created).getTime(),
  );
  for (const h of sorted) {
    for (const it of h.items || []) {
      if (it.field === "status" && String(it.toString || "").toLowerCase() === target) {
        return { since: h.created, exact: true };
      }
    }
  }
  return { since: created, exact: false };
}

export interface ReviewAge {
  daysInStatus: number;
  /** True when a status transition into the current status was found. */
  exact: boolean;
}

// Actual days the issue has spent in its current status, from the changelog.
// Returns an error (caller falls back to the `updated` approximation) when
// the changelog cannot be read.
export async function daysInReviewStatus(issue: JiraIssue): Promise<Res<ReviewAge>> {
  const r = await jiraGet<any>(
    route`/rest/api/3/issue/${issue.key}?expand=changelog&fields=status,created`,
  );
  if (!r.ok) return err(r.error);
  const histories = ((r.data.changelog?.histories || []) as ChangelogHistory[]).map((h) => ({
    created: h.created,
    items: (h.items || []).map((it: any) => ({ field: it.field, toString: it.toString ?? null })),
  }));
  const created = r.data.fields?.created || issue.created;
  const entry = reviewEntryDate(histories, issue.status, created);
  return ok({ daysInStatus: Math.floor(daysAgo(entry.since)), exact: entry.exact });
}

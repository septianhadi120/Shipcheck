// Teamwork Graph (TWG) client for ShipCheck Forge backend functions.
//
// Adapted from the verified Codegeist 2026 tutorial pattern (dev.to, Oct 2026,
// tested live): curated GraphQL queries only — raw Cypher sent at request time
// is refused for apps, and the broad read:graph:jira scope is being retired.
// Every operation needs a name shaped `[company]_[operation]` (company >= 3
// chars, operation >= 4 chars). Without it the API answers HTTP 200 with a
// DataFetchingException. Curated connections return at most 25 rows per page.
// A rate-limited call can come back with zero rows: treat "empty plus errors"
// as "could not read", never as "nothing there". Retries with backoff.
// @forge/api exposes requestTeamworkGraph on asUser() only.
import api from "@forge/api";

const OP_PREFIX = "shipcheck_";

export const PAGE_SIZE = 25;

const TRANSIENT = /RATE_LIMIT|THROTTL|429|502|503|504/i;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export const userAri = (accountId: string) => `ari:cloud:identity::user/${accountId}`;
export const workItemAri = (cloudId: string, issueId: string | number) =>
  `ari:cloud:jira:${cloudId}:issue/${issueId}`;

export interface TwgResult<T = any> {
  ok: boolean;
  data: T | null;
  error: string | null;
  ms: number;
}

export interface TwgPage<T = any> {
  ok: boolean;
  nodes: T[];
  complete: boolean;
  error: string | null;
}

// One GraphQL call as the user, with up to 3 retries on transient errors.
// Answers { ok, data, error, ms } and never throws.
export async function twg<T = any>(
  opName: string,
  query: string,
  variables: Record<string, unknown>,
): Promise<TwgResult<T>> {
  const operationName = `${OP_PREFIX}${opName}`;
  const text = query.replace("query OP", `query ${operationName}`);
  const t0 = Date.now();
  for (let attempt = 0; ; attempt++) {
    let status = 0;
    let json: any = null;
    try {
      const res = await api.asUser().requestTeamworkGraph(text, variables, operationName);
      status = res.status;
      json = await res.json().catch(() => null);
    } catch (e: any) {
      json = { errors: [{ message: String(e?.message || e) }] };
    }
    const errors: any[] = Array.isArray(json?.errors) ? json.errors : [];
    const firstError = errors[0]
      ? `${errors[0].extensions?.classification || errors[0].extensions?.errorType || "error"}: ${String(errors[0].message).slice(0, 160)}`
      : status >= 400
        ? `http-${status}`
        : null;
    if (!firstError && json?.data) return { ok: true, data: json.data as T, error: null, ms: Date.now() - t0 };
    if (attempt < 3 && TRANSIENT.test(`${firstError} ${status}`)) {
      await sleep(Math.min(1200, 200 * 2 ** attempt) + Math.floor(Math.random() * 250));
      continue;
    }
    return { ok: false, error: firstError || "no-data", data: (json?.data as T) || null, ms: Date.now() - t0 };
  }
}

// Reads a curated connection page by page. `field` is the root field name.
// Answers { ok, nodes, complete, error }. complete=false means we stopped
// early (maxPages) or a page failed.
export async function twgAll<T = any>(
  opName: string,
  query: string,
  variables: Record<string, unknown>,
  field: string,
  maxPages = 4,
): Promise<TwgPage<T>> {
  const nodes: T[] = [];
  let after: string | null = null;
  for (let page = 0; page < maxPages; page++) {
    const r: TwgResult<any> = await twg(opName, query, { ...variables, first: PAGE_SIZE, after });
    if (!r.ok) return { ok: nodes.length > 0, nodes, complete: false, error: r.error };
    const conn: any = (r.data as any)?.[field];
    if (!conn || !Array.isArray(conn.edges)) return { ok: false, nodes, complete: false, error: "no-connection" };
    for (const e of conn.edges) if (e?.node) nodes.push(e.node as T);
    if (!conn.pageInfo?.hasNextPage || !conn.pageInfo?.endCursor) return { ok: true, nodes, complete: true, error: null };
    after = conn.pageInfo.endCursor;
  }
  return { ok: true, nodes, complete: false, error: "stopped-after-max-pages" };
}

// Curated queries verified in the tutorial (Oct 2026, live site). Each query
// starts with `query OP`; twg() swaps in the real operation name.
//
// M2-C finding (8 Dec 2026, checked against the full official catalog at
// developer.atlassian.com/platform/teamwork-graph/curated-queries/):
// NO curated query returns Confluence pages linked to a Jira work item.
// The catalog has 25 fields; the closest are `jiraWorkItemLinkedExternal
// Designs/Deployments/PullRequests` (external objects only, never Confluence
// pages) and `confluencePageLinkedConfluencePages` (starts from a Confluence
// page, not a Jira issue). So there is no Q.decisionPages to add — inventing
// one would fail at runtime with a DataFetchingException. REST fallback
// (kept): Jira remote links (jira.ts `remoteLinks`) give the linked page
// URLs, and src/confluence.ts resolves each URL to open/closed/unknown via
// the Confluence v1 content + labels APIs. That path also reads the page
// lifecycle status and labels, which TWG nodes do not carry.
// Future option (not built in M2): a persisted Cypher query registered for
// the traversal JiraWorkItem -> remote link -> ConfluencePage (see the
// "Persisted Cypher queries" docs). It needs a registration step with a
// propagation delay and is unproven from this VM, so it stays a stretch
// goal for M3+, not an M2 dependency.
export const Q = {
  userTeams: `query OP($userId: ID!, $first: Int, $after: String) {
    atlassianUserInTeams(userId: $userId, first: $first, after: $after) {
      edges { node { ... on AtlassianTeam { id displayName } } }
      pageInfo { hasNextPage endCursor }
    }
  }`,
  teamMembers: `query OP($teamAri: ID!, $first: Int, $after: String) {
    atlassianTeamMembers(teamAri: $teamAri, first: $first, after: $after) {
      edges { node { ... on AtlassianUser { accountId name } } }
      pageInfo { hasNextPage endCursor }
    }
  }`,
  assignedWork: `query OP($userId: ID!, $first: Int, $after: String) {
    atlassianUserAssignedJiraWorkItems(userId: $userId, first: $first, after: $after) {
      edges { node { ... on JiraWorkItem { key summary webUrl status { name } } } }
      pageInfo { hasNextPage endCursor }
    }
  }`,
  workItemComments: `query OP($id: ID!, $since: String!, $first: Int, $after: String) {
    jiraWorkItemComments(id: $id, since: $since, first: $first, after: $after) {
      edges { node { ... on JiraWorkItemComment { createdAt author { name ... on AtlassianUser { accountId } } } } }
      pageInfo { hasNextPage endCursor }
    }
  }`,
  workItemGoals: `query OP($id: ID!, $first: Int, $after: String) {
    jiraWorkItemGoals(id: $id, first: $first, after: $after) {
      edges { node { ... on AtlassianGoal { name url } } }
      pageInfo { hasNextPage endCursor }
    }
  }`,
};

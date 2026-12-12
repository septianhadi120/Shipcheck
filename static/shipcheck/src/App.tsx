import { useState } from "react";
import { invoke } from "@forge/bridge";

interface Signal {
  label: string;
  penalty: number;
  value: number;
  detail: string;
}

interface Blocker {
  key: string;
  summary: string;
  status: string;
  url: string;
}

interface ActionItems {
  blockers: Blocker[];
  unassignedCriticals: Array<{ key: string; summary: string; priority: string; url: string }>;
  openDecisions: Array<{ title: string; url: string }>;
  staleReviews: Array<{ key: string; summary: string; daysInStatus: number; url: string }>;
  lateScope: Array<{ key: string; summary: string; addedDaysAgo: number; url: string }>;
}

interface ScopeLists {
  versions: Array<{ id: string; name: string }>;
  epics: Array<{ key: string; summary: string }>;
  notes?: string[];
}

interface Readiness {
  scope: string;
  scopeKey: string;
  score: number;
  band: "ready" | "caution" | "not-ready" | "no-issues";
  verdict: string;
  emptyScope?: boolean;
  totalIssues: number;
  actionItems?: ActionItems;
  signals: Signal[];
  goals: Array<{ name: string; url: string }>;
  notes: string[];
}

interface HistoryRow {
  id: number;
  score: number;
  band: string;
  computedAt: string;
  computedBy: string;
}

const BAND_LABEL: Record<string, string> = {
  ready: "Ready to ship",
  caution: "Ship with caution",
  "not-ready": "Not ready",
  "no-issues": "No issues in scope",
};

// Human labels + one-line hints for the threshold tuner, in display order.
// Keys must match the backend Thresholds shape; unknown keys (added later)
// still render with their raw name instead of disappearing.
const THRESHOLD_FIELDS: Array<{ key: string; label: string; hint: string }> = [
  { key: "blockerEach", label: "Blocker penalty (per blocker)", hint: "Points deducted for each unresolved blocker." },
  { key: "blockerCap", label: "Blocker penalty cap", hint: "Most points blockers can deduct in total." },
  { key: "criticalEach", label: "Unassigned critical penalty (per issue)", hint: "Points deducted for each Highest/High issue with no owner." },
  { key: "criticalCap", label: "Unassigned critical penalty cap", hint: "Most points unassigned criticals can deduct in total." },
  { key: "decisionEach", label: "Open decision penalty (per decision)", hint: "Points deducted for each linked decision still open." },
  { key: "decisionCap", label: "Open decision penalty cap", hint: "Most points open decisions can deduct in total." },
  { key: "staleReviewEach", label: "Stale review penalty (per issue)", hint: "Points deducted for each issue stuck in review." },
  { key: "staleReviewCap", label: "Stale review penalty cap", hint: "Most points stale reviews can deduct in total." },
  { key: "staleDays", label: "Stale review age (days)", hint: "A review counts as stale after more than this many days in review." },
  { key: "lateScopeEach", label: "Late scope penalty (per issue)", hint: "Points deducted for each recently added issue." },
  { key: "lateScopeCap", label: "Late scope penalty cap", hint: "Most points late scope can deduct in total." },
  { key: "lateScopeDays", label: "Late scope window (days)", hint: "Issues created within this many days count as late scope." },
  { key: "readyAt", label: "Ready threshold (score)", hint: 'Scores at or above this are "Ready to ship".' },
  { key: "cautionAt", label: "Caution threshold (score)", hint: 'Scores at or above this (but below Ready) are "Ship with caution".' },
];

// Items without a URL render as plain text — an empty href would reload
// the dashboard iframe instead of opening the issue.
function ItemLink({ url, children }: { url: string; children: string }) {
  if (!url) return <>{children}</>;
  return (
    <a href={url} target="_blank" rel="noreferrer">
      {children}
    </a>
  );
}

function ScoreRing({ score, band }: { score: number; band: string }) {
  const r = 52;
  const c = 2 * Math.PI * r;
  const color = band === "ready" ? "#1f8455" : band === "caution" ? "#b7791f" : "#c9372c";
  return (
    <svg className="ring" width="140" height="140" viewBox="0 0 140 140" role="img" aria-label={`Score ${score} of 100`}>
      <circle cx="70" cy="70" r={r} fill="none" stroke="#dfe1e6" strokeWidth="12" />
      <circle
        cx="70"
        cy="70"
        r={r}
        fill="none"
        stroke={color}
        strokeWidth="12"
        strokeLinecap="round"
        strokeDasharray={c}
        strokeDashoffset={c * (1 - score / 100)}
        transform="rotate(-90 70 70)"
      />
      <text x="70" y="66" textAnchor="middle" className="ring-score">
        {score}
      </text>
      <text x="70" y="86" textAnchor="middle" className="ring-of">
        / 100
      </text>
    </svg>
  );
}

export default function App() {
  const [projectKey, setProjectKey] = useState("");
  const [scopeKey, setScopeKey] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<Readiness | null>(null);
  const [history, setHistory] = useState<HistoryRow[]>([]);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [thresholds, setThresholds] = useState<Record<string, number> | null>(null);
  const [settingsMsg, setSettingsMsg] = useState<string | null>(null);
  const [draft, setDraft] = useState<string | null>(null);
  const [draftLoading, setDraftLoading] = useState(false);
  const [draftError, setDraftError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [scopes, setScopes] = useState<ScopeLists | null>(null);
  const [scopesLoading, setScopesLoading] = useState(false);
  const [scopesError, setScopesError] = useState<string | null>(null);
  const [scopeChoice, setScopeChoice] = useState("");

  async function loadScopes() {
    if (!projectKey.trim()) {
      setScopesError("Enter a project key first.");
      return;
    }
    setScopesLoading(true);
    setScopesError(null);
    setScopes(null);
    setScopeChoice("");
    try {
      const r = (await invoke("listScopes", { projectKey: projectKey.trim() })) as any;
      if (r?.error) {
        setScopesError(String(r.error));
        return;
      }
      setScopes({ versions: r.versions || [], epics: r.epics || [], notes: r.notes || [] });
    } catch (e: any) {
      setScopesError(`Could not load versions and epics: ${String(e?.message || e)}`);
    } finally {
      setScopesLoading(false);
    }
  }

  async function check() {
    if (!projectKey.trim() || !scopeKey.trim()) {
      setError("Enter a project key and a version name or epic key.");
      return;
    }
    setLoading(true);
    setError(null);
    setResult(null);
    setHistory([]);
    setSettingsOpen(false);
    setThresholds(null);
    setSettingsMsg(null);
    setDraft(null);
    setDraftError(null);
    setCopied(false);
    try {
      const r = (await invoke("getReadiness", { projectKey: projectKey.trim(), scopeKey: scopeKey.trim() })) as any;
      if (r?.error) {
        setError(String(r.error));
        return;
      }
      setResult(r as Readiness);
      const h = (await invoke("getHistory", { scopeKey: r.scopeKey })) as any;
      if (!h?.error && Array.isArray(h.data)) setHistory(h.data as HistoryRow[]);
    } catch (e: any) {
      setError(`Could not reach the backend: ${String(e?.message || e)}`);
    } finally {
      setLoading(false);
    }
  }

  async function openSettings() {
    if (!result) return;
    setSettingsOpen(true);
    setSettingsMsg(null);
    try {
      const t = (await invoke("getThresholds", { scopeKey: result.scopeKey })) as any;
      if (t?.error) {
        setSettingsMsg(String(t.error));
        return;
      }
      setThresholds(t.thresholds as Record<string, number>);
    } catch (e: any) {
      setSettingsMsg(`Could not load thresholds: ${String(e?.message || e)}`);
    }
  }

  async function saveSettings() {
    if (!result || !thresholds) return;
    try {
      const r = (await invoke("saveThresholds", { scopeKey: result.scopeKey, thresholds })) as any;
      if (r?.error) {
        setSettingsMsg(String(r.error));
        return;
      }
      setSettingsMsg("Thresholds saved. Re-run the check to apply them.");
    } catch (e: any) {
      setSettingsMsg(`Could not save thresholds: ${String(e?.message || e)}`);
    }
  }

  async function draftSummary() {
    if (!result) return;
    setDraftLoading(true);
    setDraftError(null);
    setCopied(false);
    try {
      const d = (await invoke("draftGoNoGo", { projectKey: projectKey.trim(), scopeKey: scopeKey.trim() })) as any;
      if (d?.error) {
        setDraftError(String(d.error));
        return;
      }
      setDraft(String(d.summary || ""));
    } catch (e: any) {
      setDraftError(`Could not draft the summary: ${String(e?.message || e)}`);
    } finally {
      setDraftLoading(false);
    }
  }

  async function copyDraft() {
    if (!draft) return;
    try {
      await navigator.clipboard.writeText(draft);
      setCopied(true);
    } catch {
      setCopied(false);
      setDraftError("Copy failed — select the text manually.");
    }
  }

  // Action items from the latest check (getReadiness returns all five
  // groups; the empty fallback only covers a malformed response).
  const actionItems: ActionItems = result?.actionItems ?? {
    blockers: [],
    unassignedCriticals: [],
    openDecisions: [],
    staleReviews: [],
    lateScope: [],
  };
  const totalActionItems =
    actionItems.blockers.length +
    actionItems.unassignedCriticals.length +
    actionItems.openDecisions.length +
    actionItems.staleReviews.length +
    actionItems.lateScope.length;

  return (
    <div className="page">
      <header>
        <h1>ShipCheck</h1>
        <p className="subtitle">Release readiness, scored from real signals — never guessed.</p>
      </header>

      <section className="card form-card">
        <label>
          Project key
          <input
            value={projectKey}
            onChange={(e) => {
              setProjectKey(e.target.value.toUpperCase());
              setScopes(null);
              setScopesError(null);
              setScopeChoice("");
            }}
            placeholder="PROJ"
          />
        </label>
        <button className="secondary" onClick={loadScopes} disabled={scopesLoading || !projectKey.trim()}>
          {scopesLoading ? "Loading…" : "Load versions & epics"}
        </button>
        {scopes && (
          <label>
            Version or epic
            <select
              value={scopeChoice}
              onChange={(e) => {
                setScopeChoice(e.target.value);
                setScopeKey(e.target.value);
              }}
            >
              <option value="">Choose a version or epic…</option>
              {scopes.versions.length > 0 && (
                <optgroup label="Versions">
                  {scopes.versions.map((v) => (
                    <option key={v.id} value={v.name}>
                      {v.name}
                    </option>
                  ))}
                </optgroup>
              )}
              {scopes.epics.length > 0 && (
                <optgroup label="Epics">
                  {scopes.epics.map((e) => (
                    <option key={e.key} value={e.key}>
                      {e.key} — {e.summary}
                    </option>
                  ))}
                </optgroup>
              )}
            </select>
          </label>
        )}
        <label>
          Version name or epic key
          <input
            value={scopeKey}
            onChange={(e) => {
              setScopeKey(e.target.value);
              setScopeChoice("");
            }}
            placeholder="2.4 or PROJ-12"
          />
        </label>
        <button onClick={check} disabled={loading}>
          {loading ? "Checking…" : "Check readiness"}
        </button>
      </section>

      {scopesError && (
        <section className="card error-card" role="alert">
          {scopesError}
        </section>
      )}

      {scopes?.notes && scopes.notes.length > 0 && (
        <section className="card notes-card">
          <ul>
            {scopes.notes.map((n, i) => (
              <li key={i}>{n}</li>
            ))}
          </ul>
        </section>
      )}

      {error && (
        <section className="card error-card" role="alert">
          {error}
        </section>
      )}

      {!result && !loading && !error && (
        <section className="card empty-card">
          Enter a project key and a version or epic to see its readiness score, blockers, and what must change before
          shipping.
        </section>
      )}

      {result && (
        <>
          <section className="card score-card">
            {/* An empty scope has no score to ring — showing 100 would claim
                "ready" for a version with nothing in it. */}
            {!result.emptyScope && <ScoreRing score={result.score} band={result.band} />}
            <div>
              <span className={`band band-${result.band}`}>{BAND_LABEL[result.band] || result.band}</span>
              <h2>{result.scope}</h2>
              <p>{result.verdict}</p>
              <p className="muted">{result.totalIssues} issue(s) in scope.</p>
              <button className="secondary" onClick={openSettings}>
                Tune thresholds
              </button>{" "}
              <button className="secondary" onClick={draftSummary} disabled={draftLoading}>
                {draftLoading ? "Drafting…" : "Draft go/no-go"}
              </button>
            </div>
          </section>

          {draftError && (
            <section className="card error-card" role="alert">
              {draftError}
            </section>
          )}

          {draft !== null && (
            <section className="card">
              <h2>Go/No-Go draft</h2>
              <pre className="draft">{draft}</pre>
              <button className="secondary" onClick={copyDraft}>
                {copied ? "Copied" : "Copy summary"}
              </button>
            </section>
          )}

          {!result.emptyScope && (
            <>
          <section className="card">
            <h2>Signals</h2>
            <ul className="signals">
              {result.signals.map((s) => (
                <li key={s.label}>
                  <strong>{s.label}</strong> — penalty {s.penalty}
                  <span className="muted"> · {s.detail}</span>
                </li>
              ))}
            </ul>
          </section>

          <section className="card">
            <h2>What must change ({totalActionItems})</h2>
            {totalActionItems === 0 ? (
              <p className="muted">Nothing blocking — every signal is clear.</p>
            ) : null}

            <div className="action-group">
              <h3>Unresolved blockers ({actionItems.blockers.length})</h3>
              {actionItems.blockers.length === 0 ? (
                <p className="muted">None — good.</p>
              ) : (
                <ul>
                  {actionItems.blockers.map((b) => (
                    <li key={b.key}>
                      <ItemLink url={b.url}>{b.key}</ItemLink>{" "}
                      — {b.summary} <span className="muted">({b.status})</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="action-group">
              <h3>Unassigned criticals ({actionItems.unassignedCriticals.length})</h3>
              {actionItems.unassignedCriticals.length === 0 ? (
                <p className="muted">None — good.</p>
              ) : (
                <ul>
                  {actionItems.unassignedCriticals.map((c) => (
                    <li key={c.key}>
                      <ItemLink url={c.url}>{c.key}</ItemLink>{" "}
                      — {c.summary} <span className="muted">(priority: {c.priority})</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="action-group">
              <h3>Open decisions ({actionItems.openDecisions.length})</h3>
              {actionItems.openDecisions.length === 0 ? (
                <p className="muted">None — good.</p>
              ) : (
                <ul>
                  {actionItems.openDecisions.map((d) => (
                    <li key={d.url}>
                      <ItemLink url={d.url}>{d.title}</ItemLink>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="action-group">
              <h3>Stale reviews ({actionItems.staleReviews.length})</h3>
              {actionItems.staleReviews.length === 0 ? (
                <p className="muted">None — good.</p>
              ) : (
                <ul>
                  {actionItems.staleReviews.map((s) => (
                    <li key={s.key}>
                      <ItemLink url={s.url}>{s.key}</ItemLink>{" "}
                      — {s.summary}{" "}
                      <span className="muted">({s.daysInStatus} days in review)</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="action-group">
              <h3>Late scope ({actionItems.lateScope.length})</h3>
              {actionItems.lateScope.length === 0 ? (
                <p className="muted">None — good.</p>
              ) : (
                <ul>
                  {actionItems.lateScope.map((s) => (
                    <li key={s.key}>
                      <ItemLink url={s.url}>{s.key}</ItemLink>{" "}
                      — {s.summary}{" "}
                      <span className="muted">(added {s.addedDaysAgo} days ago)</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </section>
            </>
          )}

          {result.goals.length > 0 && (
            <section className="card">
              <h2>Goals this release serves</h2>
              <ul>
                {result.goals.map((g) => (
                  <li key={g.url || g.name}>
                    <ItemLink url={g.url}>{g.name}</ItemLink>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {result.notes.length > 0 && (
            <section className="card notes-card">
              <h2>Notes — data that could not be fully read</h2>
              <ul>
                {result.notes.map((n, i) => (
                  <li key={i}>{n}</li>
                ))}
              </ul>
            </section>
          )}

          {history.length > 0 && (
            <section className="card">
              <h2>Score history</h2>
              <ul className="timeline">
                {history.map((h, i) => {
                  // History arrives newest first (ORDER BY computed_at DESC).
                  const prev = history[i + 1];
                  const delta = prev ? h.score - prev.score : null;
                  const deltaText =
                    delta === null
                      ? ""
                      : delta > 0
                        ? ` (+${delta} vs previous)`
                        : delta < 0
                          ? ` (${delta} vs previous)`
                          : " (no change)";
                  return (
                    <li key={h.id}>
                      <strong>{h.score}/100</strong> — {BAND_LABEL[h.band] || h.band}
                      {deltaText}
                      <span className="muted">
                        {" "}
                        · {new Date(h.computedAt).toLocaleString()} · {h.computedBy}
                      </span>
                    </li>
                  );
                })}
              </ul>
            </section>
          )}

          {settingsOpen && thresholds && (
            <section className="card">
              <h2>Thresholds</h2>
              <p className="muted">Weights are penalty points per item; caps limit the total per signal.</p>
              <div className="thresholds">
                {[
                  ...THRESHOLD_FIELDS.filter((f) => f.key in thresholds),
                  ...Object.keys(thresholds)
                    .filter((k) => !THRESHOLD_FIELDS.some((f) => f.key === k))
                    .map((k) => ({ key: k, label: k, hint: "" })),
                ].map((f) => (
                  <label key={f.key}>
                    {f.label}
                    {f.hint && <span className="threshold-hint">{f.hint}</span>}
                    <input
                      type="number"
                      value={thresholds[f.key]}
                      onChange={(e) => setThresholds({ ...thresholds, [f.key]: Number(e.target.value) })}
                    />
                  </label>
                ))}
              </div>
              <button onClick={saveSettings}>Save thresholds</button>{" "}
              <button className="secondary" onClick={check} disabled={loading}>
                Re-run check
              </button>
              {settingsMsg && <p className="muted">{settingsMsg}</p>}
            </section>
          )}
        </>
      )}
    </div>
  );
}

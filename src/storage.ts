// Forge SQL storage for ShipCheck: score history + tunable thresholds.
// Uses migrationRunner so schema changes apply once, in order. All values go
// through bindParams (never string-concatenated) to prevent SQL injection.
// Every function answers { ok, data, error } and never throws.
import sql, { migrationRunner } from "@forge/sql";
import { DEFAULT_THRESHOLDS, Thresholds } from "./scoring";

export interface StoredScore {
  id: number;
  scopeType: string;
  scopeKey: string;
  score: number;
  band: string;
  signalsJson: string;
  computedAt: string;
  computedBy: string;
}

let schemaReady = false;

export async function ensureSchema(): Promise<{ ok: boolean; error: string | null }> {
  if (schemaReady) return { ok: true, error: null };
  try {
    migrationRunner
      .enqueue(
        "001-create-scores",
        `CREATE TABLE IF NOT EXISTS shipcheck_scores (
          id INT NOT NULL AUTO_INCREMENT,
          scope_type VARCHAR(20) NOT NULL,
          scope_key VARCHAR(255) NOT NULL,
          score INT NOT NULL,
          band VARCHAR(20) NOT NULL,
          signals_json JSON NOT NULL,
          computed_at DATETIME NOT NULL,
          computed_by VARCHAR(255) NOT NULL,
          PRIMARY KEY (id)
        )`,
      )
      .enqueue(
        "002-create-thresholds",
        `CREATE TABLE IF NOT EXISTS shipcheck_thresholds (
          scope_key VARCHAR(255) NOT NULL,
          thresholds_json JSON NOT NULL,
          updated_at DATETIME NOT NULL,
          PRIMARY KEY (scope_key)
        )`,
      );
    await migrationRunner.run();
    schemaReady = true;
    return { ok: true, error: null };
  } catch (e: any) {
    return { ok: false, error: String(e?.message || e) };
  }
}

export async function saveScore(input: {
  scopeType: string;
  scopeKey: string;
  score: number;
  band: string;
  signalsJson: string;
  computedAt: string;
  computedBy: string;
}): Promise<{ ok: boolean; error: string | null }> {
  const s = await ensureSchema();
  if (!s.ok) return s;
  try {
    await sql
      .prepare(
        `INSERT INTO shipcheck_scores
          (scope_type, scope_key, score, band, signals_json, computed_at, computed_by)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .bindParams(
        input.scopeType,
        input.scopeKey,
        input.score,
        input.band,
        input.signalsJson,
        input.computedAt,
        input.computedBy,
      )
      .execute();
    return { ok: true, error: null };
  } catch (e: any) {
    return { ok: false, error: String(e?.message || e) };
  }
}

export async function latestScores(
  scopeKey: string,
  limit = 20,
): Promise<{ ok: boolean; data: StoredScore[]; error: string | null }> {
  const s = await ensureSchema();
  if (!s.ok) return { ok: false, data: [], error: s.error };
  try {
    const r = await sql
      .prepare<StoredScore>(
        `SELECT id, scope_type AS scopeType, scope_key AS scopeKey, score, band,
                signals_json AS signalsJson, computed_at AS computedAt, computed_by AS computedBy
         FROM shipcheck_scores WHERE scope_key = ? ORDER BY computed_at DESC LIMIT ?`,
      )
      .bindParams(scopeKey, limit)
      .execute();
    return { ok: true, data: r.rows || [], error: null };
  } catch (e: any) {
    return { ok: false, data: [], error: String(e?.message || e) };
  }
}

export async function getThresholds(
  scopeKey: string,
): Promise<{ ok: boolean; data: Thresholds; error: string | null }> {
  const s = await ensureSchema();
  if (!s.ok) return { ok: false, data: DEFAULT_THRESHOLDS, error: s.error };
  try {
    const r = await sql
      .prepare<{ thresholds_json: string }>(
        `SELECT thresholds_json FROM shipcheck_thresholds WHERE scope_key = ?`,
      )
      .bindParams(scopeKey)
      .execute();
    const row = (r.rows || [])[0];
    if (!row) return { ok: true, data: DEFAULT_THRESHOLDS, error: null };
    return { ok: true, data: { ...DEFAULT_THRESHOLDS, ...JSON.parse(row.thresholds_json) }, error: null };
  } catch (e: any) {
    return { ok: false, data: DEFAULT_THRESHOLDS, error: String(e?.message || e) };
  }
}

export async function saveThresholds(
  scopeKey: string,
  thresholds: Thresholds,
): Promise<{ ok: boolean; error: string | null }> {
  const s = await ensureSchema();
  if (!s.ok) return s;
  try {
    await sql
      .prepare(
        `INSERT INTO shipcheck_thresholds (scope_key, thresholds_json, updated_at)
         VALUES (?, ?, NOW())
         ON DUPLICATE KEY UPDATE thresholds_json = VALUES(thresholds_json), updated_at = NOW()`,
      )
      .bindParams(scopeKey, JSON.stringify(thresholds))
      .execute();
    return { ok: true, error: null };
  } catch (e: any) {
    return { ok: false, error: String(e?.message || e) };
  }
}

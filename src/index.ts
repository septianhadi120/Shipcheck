// ShipCheck entry point: Custom UI resolver + Rovo action handlers.
// The resolver dispatches frontend invoke() calls; the action handlers are
// invoked by the Rovo agent (manifest function keys must match these exports).
import Resolver from "@forge/resolver";
import { draftGoNoGo, getReadiness, listBlockers, listScopes } from "./agent";
import { getThresholds, latestScores, saveThresholds } from "./storage";
import { DEFAULT_THRESHOLDS, validateThresholds } from "./scoring";

export { getReadiness, listBlockers, draftGoNoGo, listScopes };

const resolverObj = new Resolver();

resolverObj.define("getReadiness", async (req: any) => {
  return getReadiness({ ...(req.payload || {}), context: req.context });
});

resolverObj.define("listBlockers", async (req: any) => {
  return listBlockers({ ...(req.payload || {}), context: req.context });
});

resolverObj.define("listScopes", async (req: any) => {
  return listScopes({ ...(req.payload || {}), context: req.context });
});

resolverObj.define("draftGoNoGo", async (req: any) => {
  return draftGoNoGo({ ...(req.payload || {}), context: req.context });
});

resolverObj.define("getHistory", async (req: any) => {
  const scopeKey = String(req.payload?.scopeKey || "");
  if (!scopeKey) return { error: "scopeKey is required." };
  return latestScores(scopeKey, 20);
});

resolverObj.define("getThresholds", async (req: any) => {
  const scopeKey = String(req.payload?.scopeKey || "");
  if (!scopeKey) return { error: "scopeKey is required." };
  const t = await getThresholds(scopeKey);
  return { thresholds: t.data, defaults: DEFAULT_THRESHOLDS, notes: t.ok ? [] : [t.error] };
});

resolverObj.define("saveThresholds", async (req: any) => {
  const scopeKey = String(req.payload?.scopeKey || "");
  const thresholds = req.payload?.thresholds;
  if (!scopeKey || !thresholds) return { error: "scopeKey and thresholds are required." };
  const merged = { ...DEFAULT_THRESHOLDS, ...thresholds };
  const invalid = validateThresholds(merged);
  if (invalid) return { error: invalid };
  const r = await saveThresholds(scopeKey, merged);
  if (!r.ok) return { error: r.error };
  return { ok: true, thresholds: merged };
});

export const resolver = resolverObj.getDefinitions();

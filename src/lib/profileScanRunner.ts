import { parseXPostUrl } from "./channels/xRules";
import { medianViews } from "./analytics";
import { activePlan, planPillars } from "./plans";
import { matchPost, resolvePosts } from "./postMeta";
import {
  buildScanPrompt,
  isReplyOrRepost,
  nextCursor,
  parseScanAnalysis,
  planScanChanges,
  postKey,
  scanSummary,
  scanFetchSince,
  scanWindow,
  selectScanPosts,
  type ChangeKind,
  type ScanPost,
} from "./profileScan";
import {
  aiGenerate,
  deleteLearningRule,
  getProfileScanState,
  grokProfilePosts,
  isTauri,
  listAnalyzedScanPosts,
  listLearningRules,
  listProfileScans,
  listRows,
  markScanPostsAnalyzed,
  restoreLearningRuleSnapshot,
  rowsChanged,
  saveProfileScan,
  saveProfileScanState,
  unmarkScanPosts,
  upsertLearningRule,
  upsertRow,
  type ProfileScanRecord,
} from "./storage";
import type { Draft, GrowthPlan, LearningRule, Profile, Provider, PublishedPost } from "./types";

/** Runs "Scan my profile" end to end and undoes a scan. Called from the app-level job store. */

export interface ScanChangeView {
  kind: ChangeKind;
  text: string;
  polarity: string;
  scope: string;
  reason: string;
  evidence: string[];
}

export interface ScanResult {
  scanId: string | null;
  analyzed: number;
  summary: string;
  analysis: string;
  changes: ScanChangeView[];
  dropped: string[];
  fresh: number;
  deferred: number;
  notes: string[];
  finishedAt: string;
}

interface UndoData {
  created: string[];
  before: LearningRule[];
  state: { horizon_at: string; cursor_at: string; last_scan_at: string; last_scan_id: string };
  rule_stamps: Record<string, string>;
}

function setting<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem("perch:setting:" + key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

const metricsOf = (p: { views: number | null; likes: number | null; replies: number | null; reposts: number | null; bookmarks: number | null }) =>
  Object.fromEntries(Object.entries({ views: p.views, likes: p.likes, replies: p.replies, reposts: p.reposts, bookmarks: p.bookmarks }).filter(([, v]) => v !== null && v !== undefined));

export async function runProfileScan(progress: (label: string) => void = () => {}): Promise<ScanResult> {
  const startedAt = new Date().toISOString();
  const now = Date.now();
  const [plans, profiles] = await Promise.all([listRows<GrowthPlan>("growth_plans"), listRows<Profile>("profiles")]);
  const plan = activePlan(plans);
  const handle = (plan?.handle || profiles[0]?.handle || "").replace(/^@/, "").trim();
  if (!handle) throw new Error("Set your X handle in Plan first, so Notegami knows which profile to scan.");

  const state = await getProfileScanState();
  const win = scanWindow(state, now);
  const notes: string[] = [];

  const fetchSince = scanFetchSince(state, now);
  progress("Reading your posts on X since " + new Date(fetchSince).toLocaleDateString() + "…");
  if (isTauri()) {
    try {
      const res = await grokProfilePosts(handle, fetchSince.slice(0, 10));
      const rows = await listRows<PublishedPost>("published_posts");
      const taken = new Set<number>();
      const seenIds = new Set<string>();
      for (const p of res.posts) {
        if (isReplyOrRepost(p.body)) continue;
        const x_post_id = p.url.match(/status\/(\d+)/)?.[1] ?? null;
        if (x_post_id) {
          if (seenIds.has(x_post_id)) continue;
          seenIds.add(x_post_id);
        }
        const t = p.published_at ? new Date(p.published_at) : null;
        const snowflakeMs = x_post_id && x_post_id.length >= 15 && x_post_id.length <= 20 ? Number((BigInt(x_post_id) >> 22n) + 1288834974657n) : NaN;
        const snowflake = Number.isFinite(snowflakeMs) && snowflakeMs <= now + 3_600_000 ? new Date(snowflakeMs) : null;
        const knownTime = t && !Number.isNaN(t.getTime()) ? t : snowflake;
        const incoming = { x_post_id, body: p.body, published_at: knownTime ? knownTime.toISOString() : null };
        const old = matchPost(rows, incoming, taken);
        if (old) {
          taken.add(old.id);
          await upsertRow("published_posts", { id: old.id, ...metricsOf(p), ...(x_post_id && !old.x_post_id ? { x_post_id } : {}) });
          if (x_post_id && !old.x_post_id) rows[rows.indexOf(old)] = { ...old, x_post_id };
        } else {
          const saved = await upsertRow<PublishedPost>("published_posts", { body: p.body, x_post_id, published_at: incoming.published_at ?? new Date().toISOString(), ...metricsOf(p), is_v2_candidate: 0 });
          rows.push(saved);
        }
      }
      rowsChanged();
    } catch (e) {
      rowsChanged();
      const msg = e instanceof Error ? e.message : String(e);
      throw new Error("Could not finish reading your posts from X (" + msg + "). Your scan position was not changed. Try again.");
    }
  } else {
    notes.push("Browser preview: analyzed the posts already logged in Results.");
  }
  progress("Picking the posts to analyze…");
  const [posts, drafts, analyzedKeys, rules] = await Promise.all([
    listRows<PublishedPost>("published_posts"),
    listRows<Draft>("drafts"),
    listAnalyzedScanPosts(),
    listLearningRules(),
  ]);
  const all = resolvePosts(posts, drafts) as ScanPost[];
  const sel = selectScanPosts(all, analyzedKeys, state, now);

  if (sel.batch.length === 0) {
    const finishedAt = new Date().toISOString();
    const cursor = nextCursor(sel, state, now);
    await saveProfileScanState({
      horizon_at: state.horizon_at || win.since,
      cursor_at: cursor,
      last_scan_at: finishedAt,
      last_scan_id: state.last_scan_id,
    });
    const fresh = sel.fresh.length;
    return {
      scanId: null,
      analyzed: 0,
      summary: fresh
        ? `No posts ready to analyze yet. ${fresh} ${fresh === 1 ? "post is" : "posts are"} less than 24 hours old and will be included next time.`
        : "No new posts since the last scan.",
      analysis: "",
      changes: [],
      dropped: [],
      fresh,
      deferred: 0,
      notes,
      finishedAt,
    };
  }

  progress(`Analyzing ${sel.batch.length} ${sel.batch.length === 1 ? "post" : "posts"} against your median, plan and rules…`);
  const median = medianViews(all);
  const history = [...all].filter((p) => p.views !== null).sort((a, b) => b.published_at.localeCompare(a.published_at));
  const { system, prompt } = buildScanPrompt({ handle, batch: sel.batch, history, median, plan, pillars: planPillars(plan), rules, now });
  const provider = setting<Provider>("provider", "xai");
  const model = setting<string>("model", "");
  const ollamaUrl = setting<string>("ollamaUrl", "http://localhost:11434");
  const res = await aiGenerate({ provider, model: model || null, system, prompt, base_url: provider === "ollama" ? ollamaUrl : null, deep_analysis: true });
  const analysis = parseScanAnalysis(res.text);

  progress("Updating your playbook…");
  // Rules may have changed while the AI worked; plan against the latest.
  const latestRules = await listLearningRules();
  const planned = planScanChanges(analysis, latestRules, sel.batch, handle);
  const scanId = "scan-" + crypto.randomUUID();
  const undo: UndoData = { created: [], before: [], state: { ...state }, rule_stamps: {} };
  const views: ScanChangeView[] = [];
  try {
  for (const c of planned.changes) {
    if (c.kind === "new") {
      const saved = await upsertLearningRule(c.fields);
      const existing = latestRules.find((rule) => rule.id === saved.id);
      if (existing) {
        // Storage merged this into a rule that already existed. Undo must restore it, never delete it.
        if (!undo.before.some((b) => b.id === existing.id)) undo.before.push(existing);
      } else {
        undo.created.push(saved.id);
      }
      undo.rule_stamps[saved.id] = saved.updated_at;
      views.push({ kind: "new", text: saved.rule, polarity: saved.polarity, scope: saved.scope, reason: c.reason, evidence: c.evidence });
    } else if (c.rule_id) {
      const before = latestRules.find((r) => r.id === c.rule_id);
      if (!before) continue;
      const saved = await upsertLearningRule({ id: c.rule_id, ...c.fields });
      if (!undo.before.some((b) => b.id === before.id)) undo.before.push(before);
      undo.rule_stamps[saved.id] = saved.updated_at;
      views.push({ kind: c.kind, text: c.text, polarity: c.polarity, scope: c.scope, reason: c.reason, evidence: c.evidence });
    }
  }

  await markScanPostsAnalyzed(sel.batch.map((p) => ({ post_key: postKey(p), published_at: p.published_at })), scanId);
  const finishedAt = new Date().toISOString();
  await saveProfileScanState({
    horizon_at: state.horizon_at || win.since,
    cursor_at: nextCursor(sel, state, now),
    last_scan_at: finishedAt,
    last_scan_id: scanId,
  });
  const extra = [
    sel.fresh.length ? `${sel.fresh.length} newer ${sel.fresh.length === 1 ? "post is" : "posts are"} under 24 hours old and will be included next time` : "",
    sel.deferred.length ? `${sel.deferred.length} older ${sel.deferred.length === 1 ? "post waits" : "posts wait"} for the next scan` : "",
  ].filter(Boolean).join("; ");
  const summary = scanSummary(sel.batch.length, views, extra);
  await saveProfileScan({
    id: scanId,
    started_at: startedAt,
    finished_at: finishedAt,
    status: "done",
    analyzed_count: sel.batch.length,
    summary,
    changes: views,
    undo: undo as unknown as Record<string, unknown>,
  });
    return { scanId, analyzed: sel.batch.length, summary, analysis: analysis.summary, changes: views, dropped: planned.dropped, fresh: sel.fresh.length, deferred: sel.deferred.length, notes, finishedAt };
  } catch (e) {
    try {
      const current = await listLearningRules();
      for (const id of undo.created) {
        const rule = current.find((r) => r.id === id);
        if (rule && rule.updated_at === undo.rule_stamps[id]) await deleteLearningRule(id);
      }
      for (const before of undo.before) {
        const rule = current.find((r) => r.id === before.id);
        if (rule && rule.updated_at === undo.rule_stamps[before.id]) await restoreLearningRuleSnapshot(before);
      }
      await unmarkScanPosts(scanId);
      await saveProfileScanState(state);
      // Keep the failed scan out of the way of the previous scan's Undo.
      if ((await listProfileScans(1000)).some((x) => x.id === scanId)) {
        await saveProfileScan({ id: scanId, status: "undone", undone_at: new Date().toISOString() });
      }
    } catch (rollback) {
      const at = new Date().toISOString();
      await saveProfileScan({ id: scanId, started_at: startedAt, finished_at: at, status: "done", analyzed_count: 0, summary: "Scan interrupted; use Undo to restore the previous rules", changes: views, undo: undo as unknown as Record<string, unknown> }).catch(() => undefined);
      await saveProfileScanState({ ...state, horizon_at: state.horizon_at || win.since, last_scan_id: scanId }).catch(() => undefined);
      throw new Error("The scan could not be saved (" + String(e) + "), and restoring the previous data failed (" + String(rollback) + ").");
    }
    throw e;
  }
}

/** Reverts every rule change of a scan and lets its posts be analyzed again. Rules edited since the scan are kept. */
export async function undoProfileScan(scanId: string): Promise<string> {
  const scan = (await listProfileScans(1000)).find((s: ProfileScanRecord) => s.id === scanId);
  if (!scan) throw new Error("That scan is no longer saved.");
  if (scan.status === "undone") return "This scan was already undone.";
  const currentState = await getProfileScanState();
  if (currentState.last_scan_id && currentState.last_scan_id !== scanId) {
    throw new Error("Only the latest scan can be undone, so newer rule changes are not overwritten.");
  }
  const undo = scan.undo as unknown as UndoData;
  const rules = await listLearningRules();
  let kept = 0;
  const editedSince = (id: string) => {
    const r = rules.find((x) => x.id === id);
    const stamp = undo.rule_stamps?.[id];
    return Boolean(r && stamp && r.updated_at !== stamp);
  };
  for (const id of undo.created ?? []) {
    if (editedSince(id)) {
      kept++;
      continue;
    }
    if (rules.some((r) => r.id === id)) await deleteLearningRule(id);
  }
  for (const before of undo.before ?? []) {
    // A rule the user deleted since the scan stays deleted.
    if (!rules.some((r) => r.id === before.id)) continue;
    if (editedSince(before.id)) {
      kept++;
      continue;
    }
    await restoreLearningRuleSnapshot(before);
  }
  await unmarkScanPosts(scanId);
  const state = await getProfileScanState();
  if (state.last_scan_id === scanId && undo.state) {
    await saveProfileScanState({ ...undo.state, last_scan_at: state.last_scan_at });
  }
  await saveProfileScan({ id: scanId, status: "undone", undone_at: new Date().toISOString() });
  return "Scan undone: the playbook is back to how it was before this scan." + (kept ? ` ${kept} ${kept === 1 ? "rule" : "rules"} you edited since then ${kept === 1 ? "was" : "were"} kept.` : "");
}

export const postIdOf = (link: string) => parseXPostUrl(link)?.id ?? link;

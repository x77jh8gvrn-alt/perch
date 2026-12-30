import { parseXPostUrl } from "./channels/xRules";
import { startJob } from "./jobs";
import { activePlan, planPillars } from "./plans";
import { watchedHandles } from "./scoutView";
import { aiGenerate, fetchXPost, getDefaultRulesState, grokViralDiscover, listLearningRules, listRows, listTodayFeed, upsertTodayFeed } from "./storage";
import {
  DEFAULT_BATCH_SIZE,
  DEFAULT_CHAR_LIMIT,
  dedupeViralSources,
  generateDraftForSource,
  isMissingKeyError,
  normalizeGrokViralPost,
  pickBestPillar,
  rankViralSources,
  viralSourceFromFetched,
  type ViralSource,
} from "./todayFeed";
import type { GrowthPlan, Provider, ScoutItem, TodayFeedItem, VoiceSample } from "./types";
import { voiceContext } from "./voice";

/**
 * Today's long runs (Find new posts, Draft from URL, Regenerate), started through the app-level job store so
 * they keep going when the Today screen unmounts. Everything they need is read from storage when they start.
 */

function setting<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem("perch:setting:" + key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

async function context() {
  const [plans, samples, rules, defaultRules] = await Promise.all([listRows<GrowthPlan>("growth_plans"), listRows<VoiceSample>("voice_samples"), listLearningRules(), getDefaultRulesState()]);
  const plan = activePlan(plans) ?? null;
  const pillars = planPillars(plan);
  const voice = voiceContext(samples, plan?.handle);
  const provider = setting<Provider>("provider", "xai");
  const model = setting<string>("model", "");
  const ollamaUrl = setting<string>("ollamaUrl", "http://localhost:11434");
  const generate = async ({ system, prompt }: { system: string; prompt: string }) => {
    const res = await aiGenerate({ provider, model: model || null, system, prompt, base_url: provider === "ollama" ? ollamaUrl : null });
    return res.text;
  };
  return { plan, pillars, voice, rules, defaultRules, generate };
}

const msgOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Finds viral posts and writes drafts. Blocked while a Draft from URL run is going, as before. */
export function startFindNewPosts(): boolean {
  return startJob(
    "today-find",
    async ({ progress, produced }) => {
      progress({ label: "Searching X for posts taking off right now…", done: 0, total: DEFAULT_BATCH_SIZE });
      const [{ plan, pillars, voice, rules, defaultRules, generate }, scoutRows, feedRows] = await Promise.all([context(), listRows<ScoutItem>("scout_items"), listTodayFeed()]);
      const watched = watchedHandles(scoutRows);
      const queries = scoutRows.filter((r) => r.source === "query").map((r) => r.body);
      const res = await grokViralDiscover({
        pillars: pillars.map((p) => p.name),
        watched_handles: watched,
        queries,
        hours_back: 24,
        handle: plan?.handle || null,
      });

      const normalized = res.posts.map(normalizeGrokViralPost).filter((p): p is ViralSource => p !== null);
      const fresh = dedupeViralSources(normalized, feedRows, plan?.handle);
      if (fresh.length === 0) {
        return {
          notice:
            normalized.length > 0
              ? "Every viral post returned is already in your feed or skipped. Try again later or paste a specific X link."
              : "No qualifying viral posts came back from X Search this time. Try again in a few minutes or paste any X link below.",
          produced: 0,
        };
      }

      const ranked = rankViralSources(fresh, { pillars, watched: new Set(watched), now: Date.now() }).slice(0, DEFAULT_BATCH_SIZE);
      let created = 0;
      let firstErr: string | null = null;
      for (let i = 0; i < ranked.length; i++) {
        const { source, score, pillar } = ranked[i];
        progress({ label: "Writing draft " + (i + 1) + " of " + ranked.length + "…", done: i, total: ranked.length });
        try {
          const gen = await generateDraftForSource(source, { voice, plan, pillar, pillars, rules, defaultRules, limit: DEFAULT_CHAR_LIMIT, generate });
          await upsertTodayFeed({
            source_url: source.url,
            source_post_id: source.postId,
            source_author: source.author,
            source_handle: source.handle,
            source_author_followers: source.authorFollowers,
            source_excerpt: source.text,
            source_posted_at: source.postedAt,
            source_views: source.views,
            source_likes: source.likes,
            source_replies: source.replies,
            source_reposts: source.reposts,
            source_score: score,
            pillar,
            structure_note: gen.structureNote,
            draft_body: gen.draftBody,
            status: "active",
          });
          created++;
          produced(created);
        } catch (e) {
          const msg = msgOf(e);
          if (!firstErr) firstErr = msg;
          if (isMissingKeyError(msg)) break;
        }
      }
      if (firstErr && created === 0) throw new Error(firstErr);
      return {
        notice:
          firstErr
            ? "Added " + created + " of " + ranked.length + " drafts. One item skipped: " + firstErr
            : created > 0
              ? "Added " + created + " fresh " + (created === 1 ? "draft" : "drafts") + " to Today."
              : null,
        produced: created,
      };
    },
    { blockedBy: ["today-url"], label: "Searching X for posts taking off right now…" },
  );
}

/** Drafts from a pasted X link. Returns "invalid" when the link is not an X post, false when a run is busy. */
export function startDraftFromUrl(raw: string): boolean | "invalid" {
  const url = raw.trim();
  if (!url) return false;
  if (!parseXPostUrl(url)) return "invalid";
  return startJob(
    "today-url",
    async ({ progress, produced }) => {
      progress({ label: "Reading the post and writing a draft…", done: 0, total: 1 });
      const { plan, pillars, voice, rules, defaultRules, generate } = await context();
      const fetched = await fetchXPost(url);
      const source = viralSourceFromFetched(fetched, pillars[0]?.name ?? "");
      if (!source) throw new Error(fetched.note || "Could not read text from that X post link.");
      const pillar = pickBestPillar(source, pillars);
      const gen = await generateDraftForSource(source, { voice, plan, pillar, pillars, rules, defaultRules, limit: DEFAULT_CHAR_LIMIT, generate });
      await upsertTodayFeed({
        source_url: source.url,
        source_post_id: source.postId,
        source_author: source.author,
        source_handle: source.handle,
        source_author_followers: null,
        source_excerpt: source.text,
        source_posted_at: source.postedAt,
        source_views: source.views,
        source_likes: source.likes,
        source_replies: source.replies,
        source_reposts: source.reposts,
        source_score: null,
        pillar,
        structure_note: gen.structureNote,
        draft_body: gen.draftBody,
        status: "active",
      });
      produced(1);
      return { notice: "Draft created from @" + (source.handle || "post") + ".", produced: 1, result: { url } };
    },
    { blockedBy: ["today-find"], label: "Reading the post and writing a draft…" },
  );
}

/** Rewrites one Today card. One regeneration at a time, as before. */
export function startRegenerate(item: TodayFeedItem, currentBody: string): boolean {
  return startJob(
    "today-regen",
    async ({ produced }) => {
      const { pillars, voice, plan, rules, defaultRules, generate } = await context();
      const source: Pick<ViralSource, "author" | "handle" | "text" | "pillar"> = {
        author: item.source_author,
        handle: item.source_handle,
        text: item.source_excerpt,
        pillar: item.pillar,
      };
      const gen = await generateDraftForSource(source, {
        voice,
        plan,
        pillar: item.pillar || pillars[0]?.name || "",
        pillars,
        rules,
        defaultRules,
        limit: DEFAULT_CHAR_LIMIT,
        previousDraft: currentBody,
        generate,
      });
      await upsertTodayFeed({ id: item.id, draft_body: gen.draftBody, structure_note: gen.structureNote || item.structure_note });
      produced(1);
      return { produced: 1 };
    },
    { target: item.id, label: "Rewriting…" },
  );
}

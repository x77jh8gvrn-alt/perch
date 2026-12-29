import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ArrowDownCircle,
  BarChart3,
  Bookmark,
  CalendarClock,
  ChevronDown,
  ChevronRight,
  Command as CommandIcon,
  Image,
  Loader2,
  Moon,
  PenLine,
  Radar,
  Settings as SettingsIcon,
  Sparkles,
  Sun,
  Target,
} from "lucide-react";
import { Today } from "./modules/Today";
import { Saved } from "./modules/Saved";
import { Plan } from "./modules/Plan";
import { CommandPalette, type Command } from "./modules/CommandPalette";
import { Scout, type ScoutTab } from "./modules/Scout";
import { NEW_IDEA_KEY } from "./modules/IdeaBank";
import { Studio } from "./modules/Studio";
import { Visuals } from "./modules/Visuals";
import { Rhythm, type RhythmFocus, type RhythmTab } from "./modules/Rhythm";
import { Measure } from "./modules/Measure";
import { Settings } from "./modules/Settings";
import { downloadText, exportBackup, isTauri, listIdeas, listRows, listenNative } from "./lib/storage";
import { ideaSeedText, openIdeaDraft, topIdea } from "./lib/ideas";
import { activePlan, exportPlanBundle, planPillars } from "./lib/plans";
import { useJobs, useLocalSetting, useRows, useTodayFeed } from "./lib/hooks";
import { resultsRunning, todayBadge } from "./lib/jobs";
import { runScout, startScoutAutoRefresh } from "./lib/scoutRunner";
import { QUICK_CAPTURE_EVENT, isQuickCaptureKey } from "./lib/quickCapture";
import { QuickCaptureModal } from "./components/QuickCaptureModal";
import { SlotDuePrompt } from "./components/SlotDuePrompt";
import { migrateWhyQueue } from "./lib/engage";
import { startReminders } from "./lib/reminders";
import { setStudioSeed, type StudioSeed } from "./lib/studioSeed";
import { VISUAL_SEED_KEY, type VisualSeed } from "./lib/visualsModel";
import type { SlotSeed } from "./modules/RhythmDialogs";
import type { Draft, GrowthPlan } from "./lib/types";
import { useUpdaterState } from "./lib/useUpdater";
import { openUpdateModal, runUpdateCheck, startUpdateWatcher, updateBadgeLabel } from "./lib/updater";
import { UpdateModal } from "./components/UpdateModal";
import { BrandSidebar } from "./components/Brand";

type View = "today" | "saved" | "measure" | "plan" | "scout" | "studio" | "visuals" | "rhythm";

export const PLAN_IMPORT_EVENT = "perch:open-plan-import";

const PRIMARY_NAV: { id: View; label: string; icon: typeof Sparkles }[] = [
  { id: "today", label: "Today", icon: Sparkles },
  { id: "saved", label: "Saved", icon: Bookmark },
  { id: "measure", label: "Results", icon: BarChart3 },
];

const MORE_NAV: { id: View; label: string; step: string; icon: typeof Radar }[] = [
  { id: "plan", label: "Plan", step: "00", icon: Target },
  { id: "scout", label: "Scout", step: "01", icon: Radar },
  { id: "studio", label: "Studio", step: "02", icon: PenLine },
  { id: "visuals", label: "Visuals", step: "03", icon: Image },
  { id: "rhythm", label: "Rhythm & Queue", step: "04", icon: CalendarClock },
];

const MORE_IDS = new Set<View>(MORE_NAV.map((n) => n.id));

export default function App() {
  const [view, setView] = useState<View>("today");
  const [moreOpen, setMoreOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [scoutTab, setScoutTab] = useState<ScoutTab>("radar");
  const [rhythmTab, setRhythmTab] = useState<RhythmTab>("calendar");
  const [slotSeed, setSlotSeed] = useState<SlotSeed | null>(null);
  const [rhythmFocus, setRhythmFocus] = useState<RhythmFocus | null>(null);
  const [captureOpen, setCaptureOpen] = useState(false);
  const [captured, setCaptured] = useState<string | null>(null);
  const plans = useRows<GrowthPlan>("growth_plans");
  const todayFeed = useTodayFeed();
  const jobs = useJobs();
  const todayNav = todayBadge(jobs);
  const resultsBusy = resultsRunning(jobs);
  const pillars = useMemo(() => planPillars(activePlan(plans.rows)), [plans.rows]);
  const savedCount = useMemo(
    () => todayFeed.rows.filter((i) => i.status === "saved" || i.status === "copied").length,
    [todayFeed.rows],
  );
  const [theme, setTheme] = useLocalSetting<"light" | "dark" | "system">("theme", "system");
  const updater = useUpdaterState();
  const updateBadge = updateBadgeLabel(updater);

  const navigate = useCallback((next: View) => {
    setView(next);
    if (MORE_IDS.has(next)) setMoreOpen(true);
  }, []);

  // Automatic update checks: 3s after launch, on window focus (max every 30 min), every 3 hours.
  useEffect(() => startUpdateWatcher(), []);

  // Scout's 15-minute refresh runs here, so it keeps going on every tab. Off until switched on in Scout.
  useEffect(() => startScoutAutoRefresh(), []);

  // Slot and audition reminders run here, so they arrive on every tab.
  useEffect(() => startReminders(), []);

  // v0.8 keeps the "Why?" queue in SQLite. Items stay in localStorage until every one is saved there.
  useEffect(() => {
    void migrateWhyQueue().catch((e: unknown) => console.error("Moving the Why? queue failed; it will be retried on the next launch.", e));
  }, []);

  const openCapture = useCallback(() => {
    setPaletteOpen(false);
    setCaptureOpen(true);
  }, []);

  // ⌥⇧P pressed in any app: the Rust core brings Notegami forward and sends this event.
  useEffect(() => listenNative(QUICK_CAPTURE_EVENT, openCapture), [openCapture]);

  useEffect(() => {
    if (!captured) return;
    const t = setTimeout(() => setCaptured(null), 5000);
    return () => clearTimeout(t);
  }, [captured]);

  const openScout = (tab: ScoutTab) => {
    setScoutTab(tab);
    navigate("scout");
  };

  const openStudio = (seed: StudioSeed) => {
    setStudioSeed(seed);
    navigate("studio");
  };

  const openRhythm = (focus: RhythmFocus) => {
    setRhythmTab(focus.tab);
    setRhythmFocus(focus);
    navigate("rhythm");
  };

  const openMeasureSection = (label: string) => {
    navigate("measure");
    // Measure draws the section once its posts are loaded.
    let tries = 0;
    const find = () => {
      const el = document.querySelector('[aria-label="' + label + '"]');
      if (el) el.scrollIntoView({ block: "start", behavior: "smooth" });
      else if (tries++ < 20) setTimeout(find, 50);
    };
    setTimeout(find, 50);
  };

  const writeForSlot = (planned_at: string) => {
    openStudio({ planned_at });
  };

  const openDraft = (id: number, seed?: { context?: string; label?: string }) => {
    setStudioSeed(seed ?? null, id);
    navigate("studio");
  };

  /** Plan's Start Post: the top Idea Bank item goes to Studio as the seed. With an empty bank, Scout is the place to find one. */
  const startPost = async () => {
    const idea = topIdea(await listIdeas());
    if (!idea) return openScout("radar");
    const { id } = await openIdeaDraft(idea, await listRows<Draft>("drafts"));
    openDraft(id, { context: ideaSeedText(idea), label: "Top pick from your Idea Bank" });
  };

  useEffect(() => {
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const apply = () => {
      const dark = theme === "dark" || (theme === "system" && mq.matches);
      document.documentElement.classList.toggle("dark", dark);
    };
    apply();
    mq.addEventListener("change", apply);
    return () => mq.removeEventListener("change", apply);
  }, [theme]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isQuickCaptureKey(e)) {
        e.preventDefault();
        openCapture();
        return;
      }
      if (!(e.metaKey || e.ctrlKey)) return;
      if (e.key === ",") {
        e.preventDefault();
        setSettingsOpen(true);
      }
      if (e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteOpen((o) => !o);
        return;
      }
      const idx = ["1", "2", "3"].indexOf(e.key);
      if (idx >= 0) {
        e.preventDefault();
        navigate(PRIMARY_NAV[idx].id);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [openCapture, navigate]);

  const commands: Command[] = [
    ...PRIMARY_NAV.map((n, i) => ({
      id: "go-" + n.id,
      label: "Go to " + n.label,
      hint: "⌘" + (i + 1),
      run: () => navigate(n.id),
    })),
    ...MORE_NAV.map((n) => ({
      id: "go-" + n.id,
      label: "Go to " + n.step + " " + n.label,
      hint: "More",
      run: () => navigate(n.id),
    })),
    { id: "quick-capture", label: "Quick capture an idea", hint: "⌥⇧P", run: openCapture },
    { id: "idea-bank", label: "Open Idea Bank", hint: "01 Scout", run: () => openScout("ideas") },
    {
      id: "new-idea",
      label: "New idea",
      hint: "Idea Bank",
      run: () => {
        sessionStorage.setItem(NEW_IDEA_KEY, "1");
        openScout("ideas");
        window.dispatchEvent(new Event(NEW_IDEA_KEY));
      },
    },
    {
      id: "new-draft",
      label: "Create draft",
      hint: "02 Studio",
      run: () => {
        openStudio({ body: "" });
      },
    },
    {
      id: "grok-scout",
      label: "Run Live Grok Scout",
      hint: "01 Scout · x_search",
      run: () => {
        openScout("radar");
        void runScout();
      },
    },
    { id: "start-post", label: "Start next post", hint: "Idea Bank → 02 Studio", run: () => void startPost().catch((e: unknown) => window.alert(e instanceof Error ? e.message : String(e))) },
    { id: "rhythm-calendar", label: "Open Rhythm Calendar", hint: "04 Rhythm & Queue", run: () => openRhythm({ tab: "calendar" }) },
    { id: "rhythm-day", label: "Open today's timeline", hint: "04 Rhythm & Queue", run: () => openRhythm({ tab: "day" }) },
    { id: "rhythm-queue", label: "Open draft queue", hint: "04 Rhythm & Queue", run: () => openRhythm({ tab: "queue" }) },
    { id: "engage-radar", label: "Open Engage Radar", hint: "04 Rhythm & Queue", run: () => openRhythm({ tab: "engage" }) },
    { id: "measure-takeaways", label: "Open Results Takeaways", hint: "Results", run: () => openMeasureSection("Takeaways") },
    { id: "playbook-memory", label: "Open Account Playbook Memory", hint: "Results", run: () => openMeasureSection("Account Playbook Memory") },
    {
      id: "import-plan",
      label: "Import plan JSON",
      hint: "00 Plan",
      run: () => {
        navigate("plan");
        setTimeout(() => window.dispatchEvent(new Event(PLAN_IMPORT_EVENT)), 80);
      },
    },
    {
      id: "export-plan",
      label: "Export active plan JSON",
      hint: "00 Plan",
      run: async () => {
        try {
          const b = await exportPlanBundle();
          downloadText("notegami-plan.json", JSON.stringify(b, null, 2), "application/json");
        } catch (e) {
          window.alert(e instanceof Error ? e.message : String(e));
        }
      },
    },
    {
      id: "export-backup",
      label: "Export full backup",
      hint: "All tables",
      run: async () => {
        const b = await exportBackup();
        downloadText("notegami-backup.json", JSON.stringify(b, null, 2), "application/json");
      },
    },
    { id: "settings", label: "Open Settings", hint: "⌘,", run: () => setSettingsOpen(true) },
    {
      id: "check-updates",
      label: "Check for Updates",
      hint: updater.availableVersion ? "v" + updater.availableVersion + " available" : "App updates",
      run: () => {
        void runUpdateCheck({ manual: true });
      },
    },
  ];

  // Modules that draw their own top bar with controls.
  const ownHeader =
    view === "today" ||
    view === "saved" ||
    view === "scout" ||
    view === "studio" ||
    view === "visuals" ||
    view === "rhythm" ||
    view === "measure";
  const dark = typeof document !== "undefined" && document.documentElement.classList.contains("dark");
  const isMoreActive = MORE_IDS.has(view);

  return (
    <div className="flex h-full">
      <aside className="flex w-[240px] shrink-0 flex-col border-r pt-11" style={{ background: "var(--sidebar)", borderColor: "var(--border)" }} data-tauri-drag-region>
        <div className="brand-slot pb-4 pt-0">
          <BrandSidebar />
        </div>
        <nav className="flex-1 overflow-y-auto px-2.5">
          <div className="space-y-0.5">
            {PRIMARY_NAV.map((n, i) => {
              const Icon = n.icon;
              const active = n.id === view;
              return (
                <button
                  key={n.id}
                  onClick={() => navigate(n.id)}
                  className={"nav-item " + (active ? "nav-item-active" : "")}
                  aria-current={active ? "page" : undefined}
                  title={n.label + " (⌘" + (i + 1) + ")"}
                >
                  <Icon size={15} className="nav-icon" />
                  <span className="truncate">{n.label}</span>
                  {n.id === "today" && todayNav.running ? (
                    <Loader2 size={13} className="nav-job ml-auto animate-spin" aria-label="Finding posts" />
                  ) : n.id === "today" && todayNav.count > 0 ? (
                    <span className="nav-count ml-auto" aria-label={todayNav.count + " new drafts"}>{todayNav.count}</span>
                  ) : n.id === "measure" && resultsBusy ? (
                    <Loader2 size={13} className="nav-job ml-auto animate-spin" aria-label="Working in Results" />
                  ) : n.id === "saved" && savedCount > 0 ? (
                    <span className="nav-count ml-auto">{savedCount}</span>
                  ) : (
                    <span className="kbd ml-auto">⌘{i + 1}</span>
                  )}
                </button>
              );
            })}
          </div>

          <div className="nav-more-wrap">
            <button
              className={"nav-more-toggle " + (isMoreActive && !moreOpen ? "nav-more-active" : "")}
              onClick={() => setMoreOpen((o) => !o)}
              aria-expanded={moreOpen}
            >
              {moreOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
              <span>More</span>
            </button>
            {moreOpen && (
              <div className="mt-1 space-y-0.5">
                {MORE_NAV.map((n) => {
                  const Icon = n.icon;
                  const active = n.id === view;
                  return (
                    <button
                      key={n.id}
                      onClick={() => navigate(n.id)}
                      className={"nav-item nav-item-sub " + (active ? "nav-item-active" : "")}
                      aria-current={active ? "page" : undefined}
                      title={n.step + " " + n.label}
                    >
                      <Icon size={14} className="nav-icon" />
                      <span className="truncate">{n.label}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </nav>

        <div className="space-y-0.5 border-t p-2.5" style={{ borderColor: "var(--border)" }}>
          {updateBadge && (
            <button
              className="btn btn-primary mb-1 w-full"
              onClick={() => openUpdateModal()}
              title="Show the available update"
            >
              <ArrowDownCircle size={15} /> {updateBadge}
            </button>
          )}
          <button className="nav-item" onClick={() => setPaletteOpen(true)}>
            <CommandIcon size={15} className="nav-icon" /> Commands <span className="kbd ml-auto">⌘K</span>
          </button>
          <button className="nav-item" onClick={() => setSettingsOpen(true)}>
            <SettingsIcon size={15} className="nav-icon" /> Settings <span className="kbd ml-auto">⌘,</span>
          </button>
          <button className="nav-item" onClick={() => setTheme(dark ? "light" : "dark")}>
            {dark ? <Sun size={15} className="nav-icon" /> : <Moon size={15} className="nav-icon" />} {dark ? "Light mode" : "Dark mode"}
          </button>
          <div className="muted flex items-center gap-2 px-2.5 pb-1 pt-2 text-[11px]">
            <span className="status-dot" />
            {isTauri() ? "Local-first · synced" : "Browser preview · localStorage"}
          </div>
        </div>
      </aside>

      <main className="flex min-w-0 flex-1 flex-col">
        {!ownHeader && (
          <header className="flex h-12 shrink-0 items-center border-b px-6" style={{ borderColor: "var(--border)", background: "color-mix(in srgb, var(--sidebar) 60%, var(--bg))" }} data-tauri-drag-region>
            <h1 className="flex items-center text-[14px] font-semibold">
              <span className="muted mr-2 tabular-nums">00</span>
              Plan
              <span className="mx-2 font-normal" style={{ color: "var(--faint)" }}>/</span>
              <span className="muted font-normal">90-Day Growth Roadmap</span>
            </h1>
            <span className="plan-autosave-pill ml-auto">Local plan · autosaved</span>
          </header>
        )}
        <div className={ownHeader ? "flex min-h-0 flex-1 flex-col overflow-hidden" : "flex-1 overflow-y-auto p-6"}>
          {view === "today" && (
            <Today
              onOpenSettings={() => setSettingsOpen(true)}
              onOpenPlan={() => navigate("plan")}
              onOpenStudio={openStudio}
              onOpenSaved={() => navigate("saved")}
            />
          )}
          {view === "saved" && (
            <Saved
              onOpenToday={() => navigate("today")}
              onOpenStudio={openStudio}
            />
          )}
          {view === "plan" && <Plan onStartPost={startPost} onOpenStudio={() => navigate("studio")} onOpenDraft={(id) => openDraft(id)} onOpenRhythm={openRhythm} />}
          {view === "scout" && <Scout tab={scoutTab} onTab={setScoutTab} onQuickCapture={openCapture} onOpenDraft={openDraft} />}
          {view === "studio" && <Studio onOpenVisuals={() => navigate("visuals")} onOpenRhythm={openRhythm} onOpenMemory={() => openMeasureSection("Account Playbook Memory")} />}
          {view === "visuals" && <Visuals onOpenDraft={(id) => openDraft(id)} />}
          {view === "rhythm" && (
            <Rhythm focus={rhythmFocus} onFocusUsed={() => setRhythmFocus(null)} tab={rhythmTab} onTab={setRhythmTab} onEditDraft={(id) => openDraft(id)} onWriteFor={writeForSlot} slotSeed={slotSeed} onSlotSeedUsed={() => setSlotSeed(null)} />
          )}
          {view === "measure" && (
            <Measure
              onOpenDraft={(id) => openDraft(id)}
              onOpenStudio={openStudio}
              onOpenVisuals={(seed: VisualSeed) => {
                sessionStorage.setItem(VISUAL_SEED_KEY, JSON.stringify(seed));
                navigate("visuals");
              }}
              onOpenIdeas={() => openScout("ideas")}
              onOpenSlots={(seed) => {
                setRhythmTab("calendar");
                setSlotSeed(seed);
                navigate("rhythm");
              }}
            />
          )}
        </div>
      </main>
      {settingsOpen && <Settings onClose={() => setSettingsOpen(false)} />}
      <UpdateModal />
      <SlotDuePrompt />
      {captureOpen && (
        <QuickCaptureModal
          pillars={pillars}
          onClose={() => setCaptureOpen(false)}
          onSaved={(idea) => {
            setCaptureOpen(false);
            setCaptured(idea.title);
          }}
        />
      )}
      {captured && (
        <div className="qc-toast" role="status">
          <span className="truncate">Saved to Idea Bank: {captured}</span>
          <button className="studio-mini-btn" onClick={() => { setCaptured(null); openScout("ideas"); }}>View</button>
        </div>
      )}
      {paletteOpen && <CommandPalette commands={commands} onClose={() => setPaletteOpen(false)} />}
    </div>
  );
}

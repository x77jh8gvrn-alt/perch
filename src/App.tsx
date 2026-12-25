import { useEffect, useState } from "react";
import { BarChart3, CalendarClock, Command as CommandIcon, Image, Moon, Radar, Settings as SettingsIcon, Sun, PenLine, Target, ArrowDownCircle } from "lucide-react";
import { Plan } from "./modules/Plan";
import { CommandPalette, type Command } from "./modules/CommandPalette";
import { Scout } from "./modules/Scout";
import { Studio } from "./modules/Studio";
import { Visuals } from "./modules/Visuals";
import { Rhythm } from "./modules/Rhythm";
import { Measure } from "./modules/Measure";
import { Settings } from "./modules/Settings";
import { downloadText, exportBackup, isTauri } from "./lib/storage";
import { exportPlanBundle } from "./lib/plans";
import { useLocalSetting } from "./lib/hooks";
import { useUpdaterState } from "./lib/useUpdater";
import { openUpdateModal, runUpdateCheck, startUpdateWatcher, updateBadgeLabel } from "./lib/updater";
import { UpdateModal } from "./components/UpdateModal";

type View = "plan" | "scout" | "studio" | "visuals" | "rhythm" | "measure";

export const PLAN_IMPORT_EVENT = "perch:open-plan-import";
export const SCOUT_RUN_EVENT = "perch:run-grok-scout";

const NAV: { id: View; label: string; step: string; icon: typeof Radar }[] = [
  { id: "plan", label: "Plan", step: "00", icon: Target },
  { id: "scout", label: "Scout", step: "01", icon: Radar },
  { id: "studio", label: "Studio", step: "02", icon: PenLine },
  { id: "visuals", label: "Visuals", step: "03", icon: Image },
  { id: "rhythm", label: "Rhythm & Queue", step: "04", icon: CalendarClock },
  { id: "measure", label: "Measure", step: "05", icon: BarChart3 },
];

export default function App() {
  const [view, setView] = useState<View>("plan");
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [theme, setTheme] = useLocalSetting<"light" | "dark" | "system">("theme", "system");
  const updater = useUpdaterState();
  const updateBadge = updateBadgeLabel(updater);

  // Automatic update checks: 3s after launch, on window focus (max every 30 min), every 3 hours.
  // A found update sends a native notification and opens the small update modal.
  useEffect(() => startUpdateWatcher(), []);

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
      const idx = ["1", "2", "3", "4", "5", "6"].indexOf(e.key);
      if (idx >= 0) {
        e.preventDefault();
        setView(NAV[idx].id);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const commands: Command[] = [
    ...NAV.map((n) => ({ id: "go-" + n.id, label: `Go to ${n.step} ${n.label}`, hint: "Navigate", run: () => setView(n.id) })),
    {
      id: "new-draft",
      label: "Create draft",
      hint: "02 Studio",
      run: () => {
        sessionStorage.removeItem("perch:studio-draft-id");
        sessionStorage.setItem("perch:studio-seed", JSON.stringify({ body: "" }));
        setView("studio");
      },
    },
    {
      id: "grok-scout",
      label: "Run Live Grok Scout",
      hint: "01 Scout · x_search",
      run: () => {
        sessionStorage.setItem("perch:run-grok-scout", "1");
        setView("scout");
        setTimeout(() => window.dispatchEvent(new Event(SCOUT_RUN_EVENT)), 50);
      },
    },
    {
      id: "import-plan",
      label: "Import plan JSON",
      hint: "00 Plan",
      run: () => {
        setView("plan");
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
          downloadText("perch-plan.json", JSON.stringify(b, null, 2), "application/json");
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
        downloadText("perch-backup.json", JSON.stringify(b, null, 2), "application/json");
      },
    },
    { id: "settings", label: "Open Settings", hint: "⌘,", run: () => setSettingsOpen(true) },
    {
      id: "check-updates",
      label: "Check for Updates",
      hint: updater.availableVersion ? `v${updater.availableVersion} available` : "App updates",
      run: () => {
        void runUpdateCheck({ manual: true });
      },
    },
  ];

  const current = NAV.find((n) => n.id === view) ?? NAV[0];
  const dark = typeof document !== "undefined" && document.documentElement.classList.contains("dark");

  return (
    <div className="flex h-full">
      <aside className="flex w-[240px] shrink-0 flex-col border-r pt-11" style={{ background: "var(--sidebar)", borderColor: "var(--border)" }} data-tauri-drag-region>
        <div className="flex items-center gap-2.5 px-4 pb-5 pt-1">
          <span className="brand-mark" aria-hidden>P</span>
          <div className="min-w-0">
            <div className="text-[15px] font-semibold leading-tight tracking-tight">Perch</div>
            <div className="muted truncate text-[11px]">X Creator Command Center</div>
          </div>
        </div>
        <div className="micro px-4 pb-2">Workflow</div>
        <nav className="flex-1 space-y-0.5 px-2.5">
          {NAV.map((n, i) => {
            const Icon = n.icon;
            const active = n.id === view;
            return (
              <button
                key={n.id}
                onClick={() => setView(n.id)}
                className={"nav-item " + (active ? "nav-item-active" : "")}
                aria-current={active ? "page" : undefined}
                title={`${n.step} ${n.label} (⌘${i + 1})`}
              >
                <Icon size={15} className="nav-icon" />
                <span className="nav-step muted w-5 text-[11px] tabular-nums">{n.step}</span>
                <span className="truncate">{n.label}</span>
                <span className="kbd ml-auto">⌘{i + 1}</span>
              </button>
            );
          })}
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
            {isTauri() ? "Local-first · synced to perch.db" : "Browser preview · localStorage"}
          </div>
        </div>
      </aside>
      <main className="flex min-w-0 flex-1 flex-col">
        {view !== "visuals" && view !== "studio" && (
          <header className="flex h-12 shrink-0 items-center border-b px-6" style={{ borderColor: "var(--border)", background: "color-mix(in srgb, var(--sidebar) 60%, var(--bg))" }} data-tauri-drag-region>
            <h1 className="flex items-center text-[14px] font-semibold">
              <span className="muted mr-2 tabular-nums">{current.step}</span>
              {current.label}
              {view === "plan" && (
                <>
                  <span className="mx-2 font-normal" style={{ color: "var(--faint)" }}>/</span>
                  <span className="muted font-normal">90-Day Growth Roadmap</span>
                </>
              )}
            </h1>
            {view === "plan" && <span className="plan-autosave-pill ml-auto">Local plan · autosaved</span>}
          </header>
        )}
        <div className={view === "visuals" || view === "studio" ? "flex min-h-0 flex-1 flex-col overflow-hidden" : "flex-1 overflow-y-auto p-6"}>
          {view === "plan" && <Plan onOpenStudio={() => setView("studio")} />}
          {view === "scout" && <Scout onOpenStudio={() => setView("studio")} />}
          {view === "studio" && <Studio />}
          {view === "visuals" && <Visuals />}
          {view === "rhythm" && (
            <Rhythm
              onEditDraft={(id) => {
                sessionStorage.setItem("perch:studio-draft-id", String(id));
                setView("studio");
              }}
            />
          )}
          {view === "measure" && <Measure onOpenStudio={() => setView("studio")} />}
        </div>
      </main>
      {settingsOpen && <Settings onClose={() => setSettingsOpen(false)} />}
      <UpdateModal />
      {paletteOpen && <CommandPalette commands={commands} onClose={() => setPaletteOpen(false)} />}
    </div>
  );
}

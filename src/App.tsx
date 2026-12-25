import { useEffect, useState } from "react";
import { BarChart3, CalendarClock, Image, Moon, Radar, Settings as SettingsIcon, Sun, PenLine } from "lucide-react";
import { Scout } from "./modules/Scout";
import { Studio } from "./modules/Studio";
import { Visuals } from "./modules/Visuals";
import { Rhythm } from "./modules/Rhythm";
import { Measure } from "./modules/Measure";
import { Settings } from "./modules/Settings";
import { isTauri } from "./lib/storage";
import { useLocalSetting } from "./lib/hooks";

type View = "scout" | "studio" | "visuals" | "rhythm" | "measure";

const NAV: { id: View; label: string; step: string; icon: typeof Radar }[] = [
  { id: "scout", label: "Scout", step: "01", icon: Radar },
  { id: "studio", label: "Studio", step: "02", icon: PenLine },
  { id: "visuals", label: "Visuals", step: "03", icon: Image },
  { id: "rhythm", label: "Rhythm & Queue", step: "04", icon: CalendarClock },
  { id: "measure", label: "Measure", step: "05", icon: BarChart3 },
];

export default function App() {
  const [view, setView] = useState<View>("scout");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [theme, setTheme] = useLocalSetting<"light" | "dark" | "system">("theme", "system");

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
      const idx = ["1", "2", "3", "4", "5"].indexOf(e.key);
      if (idx >= 0) {
        e.preventDefault();
        setView(NAV[idx].id);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const current = NAV.find((n) => n.id === view) ?? NAV[0];
  const dark = typeof document !== "undefined" && document.documentElement.classList.contains("dark");

  return (
    <div className="flex h-full">
      <aside className="flex w-56 shrink-0 flex-col border-r pt-12" style={{ background: "var(--sidebar)", borderColor: "var(--border)" }} data-tauri-drag-region>
        <div className="px-4 pb-4">
          <div className="text-lg font-semibold tracking-tight">Perch</div>
          <div className="muted text-[12px]">X Creator Command Center</div>
        </div>
        <nav className="flex-1 space-y-1 px-2">
          {NAV.map((n) => {
            const Icon = n.icon;
            const active = n.id === view;
            return (
              <button
                key={n.id}
                onClick={() => setView(n.id)}
                className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-[13px] font-medium"
                style={{ background: active ? "var(--accent-soft)" : "transparent", color: active ? "var(--accent)" : "var(--text)" }}
              >
                <Icon size={16} />
                <span className="muted w-5 text-[11px] tabular-nums">{n.step}</span>
                {n.label}
              </button>
            );
          })}
        </nav>
        <div className="space-y-1 border-t p-2" style={{ borderColor: "var(--border)" }}>
          <button className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-[13px]" onClick={() => setSettingsOpen(true)}>
            <SettingsIcon size={16} /> Settings <span className="muted ml-auto text-[11px]">⌘,</span>
          </button>
          <button className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-[13px]" onClick={() => setTheme(dark ? "light" : "dark")}>
            {dark ? <Sun size={16} /> : <Moon size={16} />} {dark ? "Light mode" : "Dark mode"}
          </button>
          {!isTauri() && <p className="muted px-3 py-1 text-[11px]">Browser preview · data in localStorage</p>}
        </div>
      </aside>
      <main className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-12 shrink-0 items-center border-b px-6" style={{ borderColor: "var(--border)" }} data-tauri-drag-region>
          <h1 className="text-[15px] font-semibold">
            <span className="muted mr-2">{current.step}</span>
            {current.label}
          </h1>
        </header>
        <div className="flex-1 overflow-y-auto p-6">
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
    </div>
  );
}

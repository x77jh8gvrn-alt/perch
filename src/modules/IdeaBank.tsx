import { useEffect, useState } from "react";
import { ArrowRight, ExternalLink, LayoutGrid, List, PenLine, Plus, Search, Trash2 } from "lucide-react";
import { Empty, Notice, errorMessage, fmtDate } from "../components/ui";
import { PillarChips, PillarTag } from "../components/PillarChips";
import { useLocalSetting, useRows, type useIdeas } from "../lib/hooks";
import { deleteIdea, openExternal, updateIdeaStatus, upsertIdea } from "../lib/storage";
import { IDEA_SOURCES, IDEA_STATUSES, filterIdeas, groupIdeas, ideaSeedText, linkedDraft, sourceLabel, turnIdeaIntoDraft, type IdeaFilter } from "../lib/ideas";
import type { Pillar } from "../lib/plans";
import type { Draft, Idea, IdeaStatus } from "../lib/types";

export const NEW_IDEA_KEY = "perch:new-idea";
const DRAG_TYPE = "text/plain";

interface Props {
  bank: ReturnType<typeof useIdeas>;
  pillars: Pillar[];
  onOpenDraft: (id: number, seed?: { context?: string; label?: string }) => void;
}

export function IdeaBank({ bank, pillars, onOpenDraft }: Props) {
  const drafts = useRows<Draft>("drafts");
  const [layout, setLayout] = useLocalSetting<"board" | "list">("ideaLayout", "board");
  const [filter, setFilter] = useState<IdeaFilter>({ pillar: "", source: "all", query: "" });
  // "new", or the id of the idea being edited.
  const [editing, setEditing] = useState<string | null>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  const [over, setOver] = useState<IdeaStatus | null>(null);
  const [error, setError] = useState<string | null>(null);

  // ⌘K → New idea opens the form.
  useEffect(() => {
    const open = () => {
      if (!sessionStorage.getItem(NEW_IDEA_KEY)) return;
      sessionStorage.removeItem(NEW_IDEA_KEY);
      setEditing("new");
    };
    open();
    window.addEventListener(NEW_IDEA_KEY, open);
    return () => window.removeEventListener(NEW_IDEA_KEY, open);
  }, []);

  const visible = filterIdeas(bank.ideas, filter);
  const groups = groupIdeas(visible);
  const filtered = visible.length !== bank.ideas.length;

  const guard = async (work: () => Promise<unknown>) => {
    setError(null);
    try {
      await work();
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  const actions = (idea: Idea): CardActions => {
    const draft = linkedDraft(idea, drafts.rows);
    return {
      hasDraft: draft !== null,
      onStatus: (s) => void guard(() => updateIdeaStatus(idea.id, s)),
      onDelete: () => void guard(() => deleteIdea(idea.id)),
      onEdit: () => setEditing(idea.id),
      onDraft: () =>
        void guard(async () => {
          const id = draft ? draft.id : await turnIdeaIntoDraft(idea);
          onOpenDraft(id, { context: ideaSeedText(idea), label: "From your Idea Bank" });
        }),
    };
  };

  const saveForm = (values: IdeaFormValues) =>
    guard(async () => {
      if (editing === "new") await upsertIdea({ ...values, source: "manual", status: "idea" });
      else if (editing) await upsertIdea({ ...values, id: editing });
      setEditing(null);
    });

  const drop = (status: IdeaStatus, id: string) => {
    setOver(null);
    setDragging(null);
    const idea = bank.ideas.find((i) => i.id === id);
    if (idea && idea.status !== status) void guard(() => updateIdeaStatus(id, status));
  };

  const editingIdea = editing && editing !== "new" ? bank.ideas.find((i) => i.id === editing) : undefined;

  return (
    <div className="ib">
      <section className="panel sc-bar">
        <PillarChips pillars={pillars} value={filter.pillar} onChange={(pillar) => setFilter({ ...filter, pillar })} all="All pillars" />
        <div className="sc-bar-controls">
          <label className="ib-search">
            <Search size={13} />
            <input className="input" placeholder="Search ideas" aria-label="Search ideas" value={filter.query} onChange={(e) => setFilter({ ...filter, query: e.target.value })} />
          </label>
          <select className="input sc-sort" value={filter.source} onChange={(e) => setFilter({ ...filter, source: e.target.value as IdeaFilter["source"] })} aria-label="Source">
            <option value="all">All sources</option>
            {IDEA_SOURCES.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
          </select>
          <div className="seg" role="group" aria-label="Layout">
            <button className={"seg-btn " + (layout === "board" ? "seg-btn-active" : "")} aria-pressed={layout === "board"} onClick={() => setLayout("board")}><LayoutGrid size={13} /> Board</button>
            <button className={"seg-btn " + (layout === "list" ? "seg-btn-active" : "")} aria-pressed={layout === "list"} onClick={() => setLayout("list")}><List size={13} /> List</button>
          </div>
          <button className="btn btn-primary" onClick={() => setEditing("new")}><Plus size={14} /> New idea</button>
        </div>
      </section>

      {(error || bank.error) && <Notice tone="bad">{error || bank.error}</Notice>}
      {editing && (editing === "new" || editingIdea) && <IdeaForm key={editing} idea={editingIdea} pillars={pillars} onSave={saveForm} onCancel={() => setEditing(null)} />}

      {!bank.loading && bank.ideas.length === 0 ? (
        <div className="panel sc-empty"><Empty>Your Idea Bank is empty. Add an idea here, save posts and headlines from the radar, or press ⌥⇧P to capture one.</Empty></div>
      ) : layout === "board" ? (
        <div className="ib-board">
          {IDEA_STATUSES.map((col) => (
            <section
              key={col.id}
              className={"ib-col plan-tone-" + col.tone + (over === col.id ? " ib-col-over" : "")}
              aria-label={col.label}
              onDragOver={(e) => {
                if (!dragging) return;
                e.preventDefault();
                e.dataTransfer.dropEffect = "move";
                if (over !== col.id) setOver(col.id);
              }}
              onDragLeave={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver((o) => (o === col.id ? null : o));
              }}
              onDrop={(e) => {
                e.preventDefault();
                drop(col.id, dragging ?? e.dataTransfer.getData(DRAG_TYPE));
              }}
            >
              <h2 className="ib-col-head"><span className="sc-dot" /> {col.label} <span className="sc-chip-count">{groups[col.id].length}</span></h2>
              {groups[col.id].length === 0 && <p className="ib-col-empty">{filtered ? "No matches" : "Drop an idea here"}</p>}
              {groups[col.id].map((idea) => (
                <IdeaCard
                  key={idea.id}
                  idea={idea}
                  pillars={pillars}
                  dragging={dragging === idea.id}
                  onDragStart={(e) => {
                    e.dataTransfer.effectAllowed = "move";
                    e.dataTransfer.setData(DRAG_TYPE, idea.id);
                    setDragging(idea.id);
                  }}
                  onDragEnd={() => {
                    setDragging(null);
                    setOver(null);
                  }}
                  {...actions(idea)}
                />
              ))}
            </section>
          ))}
        </div>
      ) : visible.length === 0 ? (
        <div className="panel sc-empty"><Empty>No ideas match these filters.</Empty></div>
      ) : (
        <ul className="panel ib-list">
          {visible.map((idea) => <IdeaRow key={idea.id} idea={idea} pillars={pillars} {...actions(idea)} />)}
        </ul>
      )}
    </div>
  );
}

interface CardActions {
  hasDraft: boolean;
  onStatus: (s: IdeaStatus) => void;
  onDelete: () => void;
  onEdit: () => void;
  onDraft: () => void;
}

function StatusSelect({ idea, onStatus }: { idea: Idea; onStatus: (s: IdeaStatus) => void }) {
  const tone = IDEA_STATUSES.find((s) => s.id === idea.status)?.tone ?? "slate";
  return (
    <select className={"ib-status plan-tone-" + tone} value={idea.status} onChange={(e) => onStatus(e.target.value as IdeaStatus)} aria-label={"Status of " + idea.title}>
      {IDEA_STATUSES.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
    </select>
  );
}

function IdeaButtons({ idea, hasDraft, onDraft, onDelete }: { idea: Idea } & Pick<CardActions, "hasDraft" | "onDraft" | "onDelete">) {
  return (
    <>
      <button className="studio-mini-btn sc-primary" onClick={onDraft}><PenLine size={12} /> {hasDraft ? "Open draft" : <>Send to Studio <ArrowRight size={12} /></>}</button>
      {idea.source_url && <button className="icon-btn" onClick={() => void openExternal(idea.source_url)} aria-label={"Open source of " + idea.title} title={idea.source_url}><ExternalLink size={13} /></button>}
      <button className="icon-btn" onClick={onDelete} aria-label={"Delete " + idea.title} title="Delete idea"><Trash2 size={13} /></button>
    </>
  );
}

function IdeaCard({
  idea,
  pillars,
  dragging,
  onDragStart,
  onDragEnd,
  hasDraft,
  onStatus,
  onDelete,
  onEdit,
  onDraft,
}: { idea: Idea; pillars: Pillar[]; dragging: boolean; onDragStart: (e: React.DragEvent) => void; onDragEnd: () => void } & CardActions) {
  return (
    <article className={"ib-card " + (dragging ? "ib-card-dragging" : "")} draggable onDragStart={onDragStart} onDragEnd={onDragEnd}>
      <button className="ib-card-title" onClick={onEdit} title="Edit idea">{idea.title}</button>
      {idea.notes && <p className="ib-card-notes">{idea.notes}</p>}
      <div className="ib-card-meta">
        {idea.pillar && <PillarTag name={idea.pillar} pillars={pillars} />}
        <span className="muted">{sourceLabel(idea.source)}</span>
      </div>
      <div className="ib-card-foot">
        <StatusSelect idea={idea} onStatus={onStatus} />
        <IdeaButtons idea={idea} hasDraft={hasDraft} onDraft={onDraft} onDelete={onDelete} />
      </div>
    </article>
  );
}

function IdeaRow({ idea, pillars, hasDraft, onStatus, onDelete, onEdit, onDraft }: { idea: Idea; pillars: Pillar[] } & CardActions) {
  return (
    <li className="ib-row">
      <StatusSelect idea={idea} onStatus={onStatus} />
      <button className="ib-row-title" onClick={onEdit} title={idea.notes || "Edit idea"}>{idea.title}</button>
      <span className="ib-row-pillar">{idea.pillar && <PillarTag name={idea.pillar} pillars={pillars} />}</span>
      <span className="muted ib-row-source">{sourceLabel(idea.source)}</span>
      <span className="muted ib-row-date tabular-nums">{fmtDate(idea.updated_at)}</span>
      <span className="ib-row-actions"><IdeaButtons idea={idea} hasDraft={hasDraft} onDraft={onDraft} onDelete={onDelete} /></span>
    </li>
  );
}

interface IdeaFormValues {
  title: string;
  notes: string;
  pillar: string;
  source_url: string;
}

function IdeaForm({ idea, pillars, onSave, onCancel }: { idea?: Idea; pillars: Pillar[]; onSave: (v: IdeaFormValues) => Promise<void>; onCancel: () => void }) {
  const [v, setV] = useState<IdeaFormValues>({ title: idea?.title ?? "", notes: idea?.notes ?? "", pillar: idea?.pillar ?? "", source_url: idea?.source_url ?? "" });
  const save = () => {
    if (v.title.trim()) void onSave(v);
  };
  return (
    <section
      className="panel ib-form"
      aria-label={idea ? "Edit idea" : "New idea"}
      onKeyDown={(e) => {
        if (e.key === "Escape") onCancel();
        else if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) save();
      }}
    >
      <input className="input ib-form-title" autoFocus placeholder="What's the idea?" aria-label="Idea" value={v.title} onChange={(e) => setV({ ...v, title: e.target.value })} onKeyDown={(e) => e.key === "Enter" && !e.metaKey && !e.ctrlKey && save()} />
      <textarea className="input" rows={3} placeholder="Notes (optional)" aria-label="Notes" value={v.notes} onChange={(e) => setV({ ...v, notes: e.target.value })} />
      <input className="input" placeholder="Source link (optional)" aria-label="Source link" value={v.source_url} onChange={(e) => setV({ ...v, source_url: e.target.value })} />
      <div className="ib-form-foot">
        <PillarChips pillars={pillars} value={v.pillar} onChange={(pillar) => setV({ ...v, pillar })} />
        <button className="btn ml-auto" onClick={onCancel}>Cancel</button>
        <button className="btn btn-primary" disabled={!v.title.trim()} onClick={save}>{idea ? "Save changes" : "Add idea"}</button>
      </div>
    </section>
  );
}

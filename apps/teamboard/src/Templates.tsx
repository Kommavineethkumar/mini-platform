// Board templates: choosing one for the organisation, a workspace or a board, and saving a board's setup as a new one.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { Button, Checkbox, Chip, Dialog, ErrorNote, Icon, Select, Skeleton } from "@mini/kit";
import { bare, explain } from "./core";
import type { Board, BoardCan, SettingsLevel, Template } from "./core";
import { columnsInUse } from "./portal";
import { focusOnMount } from "./parts";
import type { BoardApi, LevelTarget } from "./portal";

/** The levels the person may write on this board, widest last, with words for the picker. */
export function levelChoices(board: Board, can: BoardCan | undefined): { value: SettingsLevel; label: string }[] {
  const lv = can?.levels;
  const out: { value: SettingsLevel; label: string }[] = [];
  if (lv?.project && board.project) out.push({ value: "project", label: `This project only (${board.project.name})` });
  if (lv?.workspace) out.push({ value: "workspace", label: `${board.workspace?.name ?? "This"} workspace${board.project ? " and its projects" : ""}` });
  if (lv?.org) out.push({ value: "org", label: "Whole organisation (the default for every board)" });
  return out;
}

/** Where an edit most likely belongs: the level the setting already comes from, else the board's own level, else the narrowest allowed. */
export function defaultLevel(board: Board, can: BoardCan | undefined, source?: string): SettingsLevel {
  const choices = levelChoices(board, can).map((c) => c.value);
  if (source && (source === "org" || source === "workspace" || source === "project") && choices.includes(source)) return source;
  const own: SettingsLevel = board.project ? "project" : "workspace";
  if (choices.includes(own)) return own;
  return choices[0] ?? own;
}

export function targetOf(board: Board, level: SettingsLevel): LevelTarget {
  return { level, workspaceId: board.workspaceId ?? board.workspace?.id, projectId: board.projectId ?? board.project?.id ?? undefined };
}

export function useTemplates(api: BoardApi) {
  const [attempt, setAttempt] = useState(0);
  const source = useMemo(() => ({ api }), [api, attempt]);
  const [result, setResult] = useState<{ source: typeof source; list?: Template[]; error?: string }>();
  useEffect(() => {
    let current = true;
    void source.api.templates().then(
      list => { if (current) setResult({ source, list }); },
      error => { if (current) setResult({ source, error: explain(error) }); },
    );
    return () => { current = false; };
  }, [source]);
  const current = result?.source === source ? result : { list: null, error: null };
  return { ...current, retry: () => setAttempt(attempt + 1) };
}

/** One template as a tile: its columns in order and its fields. */
function Tile({ t, selected, onPick, busy, disabled }: { t: Template; selected: boolean; onPick: () => void; busy: boolean; disabled: boolean }) {
  const source = t.builtin === true ? "Built-in" : t.builtin === false ? "Organisation template" : undefined;
  return (
    <div class={`tpl${selected ? " sel" : ""}`}>
      <div class="tpl-head">
        <b>{t.name}</b>
        {source && <span class="tpl-own">{source}</span>}
      </div>
      {t.description && <div class="tpl-desc">{t.description}</div>}
      <div class="tpl-cols" aria-label="Columns">{t.columns.map((c, i) => <span key={c.id}>{c.name}{i < t.columns.length - 1 && <Icon name="right" size={12} />}</span>)}</div>
      <div class="tpl-fields" aria-label="Fields">
        {t.fields.length === 0 ? <span class="muted">No custom fields</span> : t.fields.map((f) => <Chip key={f.id}>{f.name}</Chip>)}
      </div>
      <Button size="sm" kind={selected ? "primary" : ""} label={`${busy ? "Applying…" : "Use this template"} ${t.name}${selected ? ", in use now" : ""}`} onClick={onPick} disabled={disabled}>{busy ? "Applying…" : "Use this template"}</Button>
    </div>
  );
}

/**
 * The template tiles with the "apply to" choice. Applying asks first when it would leave tasks in columns the template does not have
 * (the portal says which), and moves them to the first column if the person agrees.
 */
export function TemplatePicker({ api, board, can, onApplied, compact }: { api: BoardApi; board: Board; can: BoardCan; onApplied: () => void; compact?: boolean }) {
  const { list, error, retry } = useTemplates(api);
  const choices = levelChoices(board, can);
  const [level, setLevel] = useState<SettingsLevel>(() => defaultLevel(board, can));
  const levelAllowed = choices.some(choice => choice.value === level);
  const [resetBelow, setResetBelow] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  type Apply = Parameters<BoardApi["applyTemplate"]>[1];
  type Review = { id: string; name: string; options: Apply; moves: { board: string; column: string; tasks: number }[]; first: string };
  const [ask, setAsk] = useState<Review | null>(null);
  const review = useRef<Review | null>(null);
  const writing = useRef(false);
  const selectionVersion = useRef(0);
  const shownVersion = selectionVersion.current;
  const retireReview = () => { review.current = null; setAsk(null); };
  const edit = (update: () => void) => {
    if (writing.current) return;
    selectionVersion.current++;
    retireReview();
    update();
  };
  const target = targetOf(board, level);
  const scope = useMemo(() => ({}), [api, level, target.workspaceId, target.projectId, levelAllowed]);
  const activeScope = useRef<object>();
  useLayoutEffect(() => {
    activeScope.current = scope;
    setAsk(null);
    return () => { activeScope.current = undefined; review.current = null; };
  }, [scope]);
  const run = async (id: string, options: Apply) => {
    if (!levelAllowed || activeScope.current !== scope || writing.current) return;
    const version = selectionVersion.current;
    const current = () => activeScope.current === scope && version === selectionVersion.current;
    writing.current = true;
    retireReview();
    setBusy(id); setProblem(null);
    try {
      const expectedScope = options.level === "project" ? options.projectId
        : options.level === "workspace" ? options.workspaceId : board.orgId || bare(mini.context?.org);
      const result = await api.applyTemplate(id, options);
      if (!current()) return;
      if (!expectedScope || result?.dryRun || result?.applied?.template !== id ||
          result.applied.level !== options.level || result.applied.scopeId !== expectedScope) {
        throw new Error("Board could not confirm this template was applied. Check the board settings before applying it again.");
      }
      mini.ui.toast("Template applied");
      onApplied();
    } catch (e) {
      if (!current()) return;
      const d = columnsInUse(e);
      if (d && !options.moveTasks) {
        const name = list?.find((t) => t.id === id)?.name ?? "That template";
        const next = { id, name, options, moves: (d.boards ?? []).map((b) => ({ board: b.board, column: b.column, tasks: b.tasks })), first: d.boards?.[0]?.firstColumn ?? "the first column" };
        review.current = next;
        setAsk(next);
      } else setProblem(explain(e));
    } finally {
      writing.current = false;
      setBusy(null);
    }
  };
  const start = (id: string) => {
    if (shownVersion !== selectionVersion.current || review.current) return;
    void run(id, { ...target, moveTasks: false, resetBelow: level !== "project" && resetBelow ? true : undefined });
  };
  const confirm = (selected: Review) => {
    if (review.current !== selected) return;
    void run(selected.id, { ...selected.options, moveTasks: true });
  };

  if (choices.length === 0) return <div class="muted">Only an admin can choose a template.</div>;
  return (
    <div class={`tpl-picker${compact ? " compact" : ""}`}>
      <div class="tpl-level">
        <Select<SettingsLevel | ""> label="Use it for" value={levelAllowed ? level : ""} disabled={busy !== null}
          onChange={value => { if (value) edit(() => { setLevel(value); if (!levelAllowed) setResetBelow(false); }); }}
          options={levelAllowed ? choices : [{ value: "", label: "Choose a permitted scope" }, ...choices]} width={compact ? "100%" : 360} />
        {!levelAllowed && <p role="status">You no longer have access to apply a template there. Choose another scope to continue.</p>}
        {levelAllowed && level !== "project" && <Checkbox checked={resetBelow} disabled={busy !== null} onChange={value => edit(() => setResetBelow(value))} label="Also replace setups that individual boards changed" sub="Otherwise boards with their own setup keep it." />}
      </div>
      {error && <div><ErrorNote error={error} /><Button size="sm" onClick={retry}>Retry templates</Button></div>}
      {!list && !error && <div class="tpl-grid"><Skeleton height={120} radius={10} /><Skeleton height={120} radius={10} /></div>}
      {list && (
        <div class="tpl-grid">
          {list.map((t) => <Tile key={t.id} t={t} selected={board.template === t.id} busy={busy === t.id} disabled={!levelAllowed || busy !== null || !!ask} onPick={() => start(t.id)} />)}
        </div>
      )}
      {problem && <ErrorNote error={problem} />}
      {levelAllowed && ask && (
        <Dialog title="Move tasks to a column that exists?" width={420} onClose={retireReview}
          footer={<><Button onClick={retireReview}>Cancel</Button><Button kind="primary" disabled={busy !== null} onClick={() => confirm(ask)}>Move tasks and apply</Button></>}>
          <span>{ask.name} does not have {ask.moves.length === 1 ? "this column" : "these columns"}, and tasks are in {ask.moves.length === 1 ? "it" : "them"}:</span>
          <ul class="plain">{ask.moves.map((m, i) => <li key={i}><b>{m.column}</b> on {m.board}: {m.tasks} {m.tasks === 1 ? "task" : "tasks"}</li>)}</ul>
          <span class="muted">They move to {ask.first}, keeping their order. Nothing is deleted, and field values are kept.</span>
        </Dialog>
      )}
    </div>
  );
}

/** The one-time card admins see until a template is chosen (or the default is kept). */
export function ChooseTemplateCard({ api, board, can, onDone }: { api: BoardApi; board: Board; can: BoardCan; onDone: () => void }) {
  const [open, setOpen] = useState(false);
  const choices = levelChoices(board, can);
  const allowed = choices.length > 0;
  const { level, workspaceId, projectId } = targetOf(board, defaultLevel(board, can, board.sources?.onboarded));
  const scope = useMemo(() => ({ saving: false }), [api, level, workspaceId, projectId, allowed]);
  const active = useRef<typeof scope>();
  const [pending, setPending] = useState<typeof scope>();
  useLayoutEffect(() => {
    active.current = scope;
    return () => { active.current = undefined; };
  }, [scope]);
  const keep = async () => {
    if (!allowed || active.current !== scope || scope.saving) return;
    scope.saving = true;
    setPending(scope);
    try { await api.putConfig({ level, workspaceId, projectId }, { onboarded: true }); }
    catch (e) {
      if (active.current !== scope) return;
      scope.saving = false;
      setPending(undefined);
      mini.ui.toastError(explain(e));
      return;
    }
    if (active.current === scope) onDone();
  };
  if (!allowed) return null;
  return (
    <section class="tpl-card" aria-label="Choose a template for your boards">
      <div class="tpl-card-head">
        <div>
          <div class="tpl-card-title">Choose a template for your boards</div>
          <div class="muted">Pick the columns and fields your team works with. You can change everything later in the board settings.</div>
        </div>
        <span class="tpl-card-acts">
          <Button kind="ghost" size="sm" disabled={pending === scope} onClick={() => void keep()}>Keep the simple default</Button>
          <Button size="sm" icon={open ? "up" : "down"} onClick={() => setOpen(!open)}>{open ? "Hide templates" : "Browse templates"}</Button>
        </span>
      </div>
      {open && <TemplatePicker api={api} board={board} can={can} onApplied={onDone} compact />}
    </section>
  );
}

/** Saves the board's current setup as a template every board in the organisation can start from. */
export function SaveTemplateDialog({ api, board, onClose }: { api: BoardApi; board: Board; onClose: () => void }) {
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const latest = useRef({ name: "", description: "" });
  const writing = useRef(false);
  const [saving, setSaving] = useState(false);
  const changeName = (name: string) => { if (!writing.current) { latest.current.name = name; setName(name); } };
  const changeDescription = (description: string) => { if (!writing.current) { latest.current.description = description; setDescription(description); } };
  const composing = useRef(new Set<"name" | "description">());
  const [isComposing, setComposing] = useState(false);
  const beginComposition = (field: "name" | "description") => {
    composing.current.add(field); setComposing(true);
  };
  const finishComposition = (field: "name" | "description", value: string) => {
    if (field === "name") changeName(value);
    else changeDescription(value);
    composing.current.delete(field); setComposing(composing.current.size > 0);
  };
  const retired = useRef(false);
  useLayoutEffect(() => () => { retired.current = true; }, []);
  const leave = () => {
    if (retired.current) return;
    retired.current = true;
    onClose();
  };
  const close = () => { if (!writing.current) leave(); };
  const [dismissHint, setDismissHint] = useState(false);
  const dismiss = () => {
    // Avoid even repainting the inputs while an input method owns the unfinished text.
    if (retired.current || writing.current || composing.current.size) return;
    if (latest.current.name || latest.current.description) setDismissHint(true);
    else leave();
  };
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    const name = latest.current.name.trim();
    const description = latest.current.description.trim();
    if (!name || writing.current || retired.current || composing.current.size > 0) return;
    writing.current = true;
    setSaving(true); setError(null); setDismissHint(false);
    try {
      const saved = await api.saveTemplate(name, description || undefined, { workspaceId: board.workspaceId ?? board.workspace?.id, projectId: board.projectId ?? board.project?.id ?? undefined });
      if (retired.current) return;
      // Portal's Rust trim also removes Unicode whitespace such as NEL that JS trim keeps.
      const confirmedDescription = description.replace(/^\p{White_Space}+|\p{White_Space}+$/gu, "");
      if (saved?.name !== name || saved.description !== confirmedDescription || typeof saved.id !== "string" || !saved.id.trim()) {
        throw new Error("Board could not confirm this save. Check the saved templates before trying again.");
      }
      mini.ui.toast(`Saved as "${name}"`);
      leave();
    } catch (e) {
      if (retired.current) return;
      setError(explain(e)); writing.current = false; setSaving(false);
    }
  };
  return (
    <Dialog title="Save as an organisation template" sub="Everyone who sets up a board can start from it. It copies this board's columns, fields and card fields as they are saved now." width={440} onClose={dismiss}
      footer={<><Button onClick={close} disabled={saving}>Cancel</Button><Button kind="primary" onClick={() => void save()} disabled={!name.trim() || saving || isComposing}>{saving ? "Saving…" : "Save template"}</Button></>}>
      <div>
        <label class="lbl" for="tpl-name">Name</label>
        <input id="tpl-name" class="inp" value={name} maxLength={60} ref={focusOnMount} placeholder="e.g. Design requests" readOnly={saving} onInput={(e) => changeName(e.currentTarget.value)}
          onCompositionStart={() => beginComposition("name")} onCompositionEnd={(e) => finishComposition("name", e.currentTarget.value)} onKeyDown={(e) => {
          if (e.defaultPrevented || e.key !== "Enter" || e.isComposing || e.keyCode === 229) return;
          e.preventDefault();
          if (!e.repeat) void save();
        }} />
      </div>
      <div>
        <label class="lbl" for="tpl-desc">Description (optional)</label>
        <input id="tpl-desc" class="inp" value={description} maxLength={200} placeholder="What it is for" readOnly={saving} onInput={(e) => changeDescription(e.currentTarget.value)}
          onCompositionStart={() => beginComposition("description")} onCompositionEnd={(e) => finishComposition("description", e.currentTarget.value)} />
      </div>
      <ErrorNote error={error} />
      {dismissHint && <p class="muted" role="alert">Save the template or choose Cancel to discard this draft.</p>}
    </Dialog>
  );
}

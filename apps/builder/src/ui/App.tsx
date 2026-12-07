import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Icon, Segmented } from "@mini/kit";
import { blueprint } from "../core/blueprints";
import { manifestJson } from "../core/generate";
import { applyFix, validateDraft } from "../core/validate";
import type { Fix, FileKey, Draft } from "../core/types";
import { History, type Store } from "../core/persist";
import { VisualStudio } from "./VisualStudio";
import type { InstalledAction } from "../core/visual";
import { CopyButton } from "./CopyButton";
import type { WorkshopStore } from "../core/workshopStore";
import { Problems } from "./Problems";
import { ReadinessCard } from "./Readiness";
import { DraftBar, type Ask } from "./DraftBar";
import { readiness } from "../core/readiness";
import type { FsApi, FsState } from "./Ship";

type Pane = "visual" | "compose" | "code" | "preview" | "ship" | "workshop";
type Lens = "build" | "manifest";

const loadWorkshopUI = () => import("./Workshop");
const loadCompose = () => import("./Compose");
const loadCodeEditor = () => import("./CodeEditor");
const loadPreviewPane = () => import("./PreviewPane");
const loadShip = () => import("./Ship");

const moduleCache = new WeakMap<() => Promise<unknown>, unknown>();
const inflightCache = new WeakMap<() => Promise<unknown>, Promise<unknown>>();

function useLazy<T>(load: () => Promise<T>, active: boolean): T | null {
  const cached = moduleCache.get(load) as T | undefined;
  const [mod, setMod] = useState<T | null>(() => cached ?? null);
  useEffect(() => {
    if (!active || mod) return;
    const hit = moduleCache.get(load) as T | undefined;
    if (hit) { setMod(() => hit); return; }
    let cancelled = false;
    let p = inflightCache.get(load) as Promise<T> | undefined;
    if (!p) {
      p = load().then((m) => { moduleCache.set(load, m); inflightCache.delete(load); return m; });
      inflightCache.set(load, p);
    }
    void p.then((m) => { if (!cancelled) setMod(() => m); });
    return () => { cancelled = true; };
  }, [active, load, mod]);
  return cached ?? mod;
}

function useNarrow(): boolean {
  const [narrow, setNarrow] = useState(() =>
    typeof window !== "undefined" && typeof window.matchMedia === "function"
      ? window.matchMedia("(max-width: 960px)").matches
      : false,
  );
  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const mq = window.matchMedia("(max-width: 960px)");
    const onChange = () => setNarrow(mq.matches);
    onChange();
    mq.addEventListener?.("change", onChange);
    return () => mq.removeEventListener?.("change", onChange);
  }, []);
  return narrow;
}

/**
 * `value` as the work derived from it should see it while someone types. The first change after a quiet spell of `ms` comes through
 * at once (a single edit, a click, an undo look exactly as before). Further changes inside the burst are folded into one, `ms` after
 * the last of them. `now(shown, next)` lets a change through at once regardless (a fix, another project).
 */
export function useSettled<T>(value: T, ms: number, now: (shown: T, next: T) => boolean): T {
  const s = useRef({ shown: value, seen: value, at: Number.NEGATIVE_INFINITY }).current;
  const [, wake] = useState(0);
  if (value !== s.seen) {
    const t = Date.now();
    if (t - s.at >= ms || now(s.shown, value)) s.shown = value;
    s.seen = value;
    s.at = t;
  }
  useEffect(() => {
    if (s.shown === value) return;
    const timer = setTimeout(() => { s.shown = value; wake((n) => n + 1); }, ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return s.shown;
}

export interface Host {
  store: Store;
  fs: FsApi | null;
  fsState: Promise<FsState>;
  theme: () => "light" | "dark";
  onTheme: (f: (t: "light" | "dark") => void) => void;
  setTitle: (t: string, sub?: string) => void;
  /** Ask Mini's agent (agent.ask.v1). Absent outside Mini; it rejects when Agent is not installed. */
  ask?: Ask | null;
  /** Hosted in Mini's shell, whose header already shows the app's icon and name and the title set here. */
  embedded?: boolean;
  actions?: InstalledAction[];
  /** The team's private workshop: this project's Portal listing, or a local catalog kept in this profile. */
  workshop?: WorkshopStore;
  /** Lazy loader for the workshop store so initial boot doesn't block on or bundle Workshop. */
  loadWorkshop?: () => Promise<WorkshopStore>;
}

/** The studio. It is alive from the first frame: a blueprint is already open, the preview is running, and nothing waits on a permission. */
export function App({ initial, host }: { initial: Draft; host: Host }) {
  const [draft, setDraft] = useState<Draft>(initial);
  const [pane, setPane] = useState<Pane>("visual");
  const [lens, setLens] = useState<Lens>("build");
  const [file, setFile] = useState<FileKey>("view");
  const [theme, setTheme] = useState<"light" | "dark">(host.theme());
  const [fsState, setFsState] = useState<FsState>("probing");
  const [storage, setStorage] = useState(() => ({
    durable: host.store.durable,
    error: host.store.persistenceError,
  }));
  const [workshopStore, setWorkshopStore] = useState<WorkshopStore | null>(() => host.workshop ?? null);
  const narrow = useNarrow();
  const history = useRef(new History(initial));
  const edited = useRef(false);
  const currentDraft = useRef<Draft | null>(initial);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const switchSeq = useRef(0);

  useEffect(() => { host.onTheme(setTheme); host.fsState.then(setFsState); }, []);
  useEffect(() => {
    const sync = () =>
      setStorage((prev) =>
        prev.durable === host.store.durable && prev.error === host.store.persistenceError
          ? prev
          : { durable: host.store.durable, error: host.store.persistenceError },
      );
    sync();
    return host.store.subscribe(sync);
  }, [host.store]);

  const cancelPendingSave = useCallback(() => {
    if (saveTimer.current !== null) {
      clearTimeout(saveTimer.current);
      saveTimer.current = null;
    }
  }, []);

  // Keep the draft: after a pause in typing, never on every keystroke.
  useEffect(() => {
    if (!edited.current) return;
    cancelPendingSave();
    saveTimer.current = setTimeout(() => {
      saveTimer.current = null;
      void host.store.save(draft);
    }, 400);
    return cancelPendingSave;
  }, [draft, host.store, cancelPendingSave]);

  const update = useCallback((d: Draft) => {
    switchSeq.current += 1;
    if (currentDraft.current?.projectId !== d.projectId) history.current.reset(d);
    else history.current.push(d);
    currentDraft.current = d;
    edited.current = true;
    setDraft(d);
  }, []);
  useEffect(() => {
    if (host.workshop) { setWorkshopStore(host.workshop); return; }
    if (pane !== "workshop" || workshopStore || !host.loadWorkshop) return;
    let cancelled = false;
    void host.loadWorkshop().then((ws) => { if (!cancelled) setWorkshopStore(ws); });
    return () => { cancelled = true; };
  }, [pane, host.workshop, host.loadWorkshop, workshopStore]);

  const showCols = pane !== "visual" && pane !== "workshop";
  const showCompose = showCols && (!narrow || pane === "compose");
  const showCode = showCols && (!narrow || pane === "code");
  const showPreview = showCols && (!narrow || pane === "preview");
  const showShip = showCols && (!narrow || pane === "ship");

  const workshopMod = useLazy(loadWorkshopUI, pane === "workshop");
  const composeMod = useLazy(loadCompose, showCompose);
  const codeMod = useLazy(loadCodeEditor, showCode && lens === "build");
  const previewMod = useLazy(loadPreviewPane, showPreview);
  const shipMod = useLazy(loadShip, showShip);

  // Validation, readiness and the manifest each rebuild the manifest and scaffold. A burst of typing runs them twice (its first key
  // and once after it), not per key. A fix, or another project or blueprint, is checked at once so no stale fix is offered.
  const fixed = useRef<Draft | null>(null);
  const settled = useSettled(draft, 150, (shown, next) => next === fixed.current || shown.projectId !== next.projectId || shown.blueprint !== next.blueprint);
  const issues = useMemo(() => validateDraft(settled), [settled]);
  const ready = useMemo(() => (showShip ? readiness(settled) : null), [settled, showShip]);
  const manifestText = useMemo(() => (showCode && lens === "manifest" ? manifestJson(settled) : ""), [settled, showCode, lens]);
  const onFix = useCallback((f: Fix) => {
    const next = applyFix(draft, f);
    fixed.current = next;
    update(next);
  }, [draft, update]);
  // A drafted project opens as its blueprint's draft. What was open is saved first, under its own blueprint.
  const applyDrafted = async (next: Draft, base: Draft): Promise<boolean> => {
    if (currentDraft.current !== base) return false;
    if (next.blueprint !== base.blueprint) {
      cancelPendingSave();
      await host.store.save(base);
    }
    if (currentDraft.current !== base) return false;
    update(next);
    setFile(next.surfaces.includes("main") ? "view" : "worker");
    return true;
  };
  const pick = async (id: string) => {
    if (id === draft.blueprint) return;
    const seq = ++switchSeq.current;
    const leaving = currentDraft.current;
    currentDraft.current = null;
    cancelPendingSave();
    if (leaving) await host.store.save(leaving);
    const next = await host.store.load(id);
    if (switchSeq.current !== seq) return;
    update(next);
    setFile("view");
  };
  const b = blueprint(draft.blueprint);
  const errors = useMemo(() => issues.filter((i) => i.severity === "error").length, [issues]);
  const embedded = host.embedded === true;
  const hasWorkshop = Boolean(host.workshop || host.loadWorkshop);
  // The live title is the app being built (or its blueprint); the shell pairs it with Builder's own name.
  const activeTitle = draft.name.trim() || b.title;
  // Typing the name posts the title to the shell twice a burst (its first key and after it), not per key.
  const shownTitle = useSettled(activeTitle, 300, () => false);
  useEffect(() => { host.setTitle(shownTitle, "Builder"); }, [shownTitle]);

  return (
    <div class={`bd${embedded ? " embedded" : ""}`}>
      <header class="bd-top">
        {!embedded && <div class="brand"><span class="logo"><Icon name="box" size={15} /></span><h1>Builder</h1><span class="muted ell">{b.title}</span></div>}
        <nav class="panes" aria-label="Sections">
          <Segmented<Pane> label="Section" value={pane} onChange={setPane} items={[
            { value: "visual", label: "Visual studio" }, { value: "compose", label: "Compose" }, { value: "code", label: "Code" }, { value: "preview", label: "Preview" },
            ...(hasWorkshop ? [{ value: "workshop" as const, label: "Workshop" }] : []),
            { value: "ship", label: <>Check{errors > 0 ? <span class="badge-n num" aria-label={`${errors} errors`}>{errors}</span> : null}</> },
          ]} />
        </nav>
      </header>
      <div class="row-gap" style={{padding:"var(--sp-2) var(--sp-4)"}}><button class="btn" disabled={!history.current.canUndo} onClick={() => { switchSeq.current += 1; const d=history.current.undo();currentDraft.current=d;edited.current=true;setDraft(d); }}>Undo</button><button class="btn" disabled={!history.current.canRedo} onClick={() => { switchSeq.current += 1; const d=history.current.redo();currentDraft.current=d;edited.current=true;setDraft(d); }}>Redo</button><button class="btn" onClick={() => setPane(pane==="code"?"visual":"code")}>Code / Advanced</button></div>
      {pane === "visual" && <VisualStudio draft={draft} set={update} store={host.store} actions={host.actions} onPreview={() => setPane("preview")} />}
      <DraftBar draft={draft} ask={host.ask ?? null} onApply={applyDrafted} />
      {!storage.durable && (
        <p class="strip" role="status">
          {storage.error
            ? `Could not save to storage (${storage.error}). Drafts are kept for this session only until a save succeeds.`
            : "Drafts are kept for this session only: storage is not available here."}
        </p>
      )}

      {pane === "workshop" && hasWorkshop && (
        workshopMod && workshopStore
          ? <workshopMod.Workshop store={workshopStore} />
          : <p class="muted pad" role="status">Loading workshop…</p>
      )}

      {showCols && (
        <div class="cols">
          {showCompose && (
            <section class="col" data-pane="compose" data-active={pane === "compose"} aria-label="Compose">
              {composeMod ? (
                <>
                  <div class="panel">
                    <h2 class="cap-t">Blueprint</h2>
                    <composeMod.BlueprintPicker current={draft.blueprint} onPick={pick} />
                    <ul class="hl" aria-label="What this blueprint does">{b.highlights.map((h) => <li key={h}><Icon name="check" size={12} />{h}</li>)}</ul>
                  </div>
                  <div class="panel"><h2 class="cap-t">App</h2><composeMod.Details draft={draft} set={update} issues={issues} /></div>
                  <div class="panel"><h2 class="cap-t">Surfaces</h2><composeMod.Surfaces draft={draft} set={update} /></div>
                  <div class="panel">
                    <div class="ph"><h2 class="cap-t">Permissions</h2></div>
                    <composeMod.Permissions draft={draft} set={update} />
                    <composeMod.ReviewCard draft={draft} />
                  </div>
                </>
              ) : <div class="panel"><p class="muted pad" role="status">Loading composer…</p></div>}
            </section>
          )}

          {showCode && (
            <section class="col" data-pane="code" data-active={pane === "code"} aria-label="Code">
              <div class="panel grow-p">
                <div class="ph">
                  <h2 class="cap-t">{lens === "build" ? "Code" : "manifest.json"}</h2>
                  <span class="grow" />
                  <Segmented<Lens> label="Show" value={lens} onChange={setLens} items={[{ value: "build", label: "Code" }, { value: "manifest", label: "Manifest" }]} />
                </div>
                {lens === "build"
                  ? (codeMod
                    ? <codeMod.CodeEditor draft={draft} set={update} issues={issues} file={file} onFile={setFile} />
                    : <p class="muted pad" role="status">Loading editor…</p>)
                  : (
                    <div class="editor">
                      <div class="ed-bar"><span class="muted">Built from your choices. It is what the host reads.</span><CopyButton text={() => manifestText} label="Copy manifest.json" word="Copy manifest" /></div>
                      <pre class="code mono ro" tabIndex={0} aria-label="manifest.json, read only">{manifestText}</pre>
                    </div>
                  )}
              </div>
            </section>
          )}

          {(showPreview || showShip) && (
            <div class="col right" data-pane="preview" data-active={pane === "preview" || pane === "ship"}>
              {showPreview && (
                <div class="panel" data-sub="preview" data-on={pane === "preview"}>
                  {previewMod
                    ? <previewMod.PreviewPane draft={draft} theme={theme} onTheme={setTheme} active={showPreview} />
                    : <p class="muted pad" role="status">Loading preview…</p>}
                </div>
              )}
              {showShip && (
                <div class="panel" data-sub="ship" data-on={pane === "ship"}>
                  {ready && <ReadinessCard result={ready} onFix={onFix} />}
                  <Problems issues={issues} onFix={onFix} />
                  {shipMod
                    ? <shipMod.Ship draft={draft} settled={settled} issues={issues} fs={host.fs} fsState={fsState} />
                    : <p class="muted pad" role="status">Loading export…</p>}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

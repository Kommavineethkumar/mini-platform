import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Icon, Segmented } from "@mini/kit";
import { blueprint } from "../core/blueprints";
import { manifestJson } from "../core/generate";
import { applyFix, validateDraft } from "../core/validate";
import type { Fix, FileKey, Draft } from "../core/types";
import { History, type Store } from "../core/persist";
import { VisualStudio } from "./VisualStudio";
import type { InstalledAction } from "../core/visual";
import { BlueprintPicker, Details, Permissions, ReviewCard, Surfaces } from "./Compose";
import { CodeEditor } from "./CodeEditor";
import { CopyButton } from "./CopyButton";
import { PreviewPane } from "./PreviewPane";
import { Workshop } from "./Workshop";
import type { WorkshopStore } from "../core/workshopStore";
import { Problems } from "./Problems";
import { ReadinessCard } from "./Readiness";
import { DraftBar, type Ask } from "./DraftBar";
import { readiness } from "../core/readiness";
import { Ship, type FsApi, type FsState } from "./Ship";

type Pane = "visual" | "compose" | "code" | "preview" | "ship" | "workshop";
type Lens = "build" | "manifest";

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
  const issues = useMemo(() => validateDraft(draft), [draft]);
  const ready = useMemo(() => readiness(draft), [draft]);
  const onFix = (f: Fix) => update(applyFix(draft, f));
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
  const errors = issues.filter((i) => i.severity === "error").length;
  const embedded = host.embedded === true;
  // The live title is the app being built (or its blueprint); the shell pairs it with Builder's own name.
  const activeTitle = draft.name.trim() || b.title;
  useEffect(() => { host.setTitle(activeTitle, "Builder"); }, [activeTitle]);

  return (
    <div class={`bd${embedded ? " embedded" : ""}`}>
      <header class="bd-top">
        {!embedded && <div class="brand"><span class="logo"><Icon name="box" size={15} /></span><h1>Builder</h1><span class="muted ell">{b.title}</span></div>}
        <nav class="panes" aria-label="Sections">
          <Segmented<Pane> label="Section" value={pane} onChange={setPane} items={[
            { value: "visual", label: "Visual studio" }, { value: "compose", label: "Compose" }, { value: "code", label: "Code" }, { value: "preview", label: "Preview" },
            ...(host.workshop ? [{ value: "workshop" as const, label: "Workshop" }] : []),
            { value: "ship", label: <>Check{errors > 0 ? <span class="badge-n num" aria-label={`${errors} errors`}>{errors}</span> : null}</> },
          ]} />
        </nav>
      </header>
      <div class="row-gap" style={{padding:"8px 16px"}}><button class="btn" disabled={!history.current.canUndo} onClick={() => { switchSeq.current += 1; const d=history.current.undo();currentDraft.current=d;edited.current=true;setDraft(d); }}>Undo</button><button class="btn" disabled={!history.current.canRedo} onClick={() => { switchSeq.current += 1; const d=history.current.redo();currentDraft.current=d;edited.current=true;setDraft(d); }}>Redo</button><button class="btn" onClick={() => setPane(pane==="code"?"visual":"code")}>Code / Advanced</button></div>
      {pane === "visual" && <VisualStudio draft={draft} set={update} store={host.store} actions={host.actions} onPreview={() => setPane("preview")} />}
      <DraftBar draft={draft} ask={host.ask ?? null} onApply={applyDrafted} />
      {!storage.durable && (
        <p class="strip" role="status">
          {storage.error
            ? `Could not save to storage (${storage.error}). Drafts are kept for this session only until a save succeeds.`
            : "Drafts are kept for this session only: storage is not available here."}
        </p>
      )}

      {pane === "workshop" && host.workshop && <Workshop store={host.workshop} />}

      <div class="cols" hidden={pane === "visual" || pane === "workshop"}>
        <section class="col" data-pane="compose" data-active={pane === "compose"} aria-label="Compose">
          <div class="panel">
            <h2 class="cap-t">Blueprint</h2>
            <BlueprintPicker current={draft.blueprint} onPick={pick} />
            <ul class="hl" aria-label="What this blueprint does">{b.highlights.map((h) => <li key={h}><Icon name="check" size={12} />{h}</li>)}</ul>
          </div>
          <div class="panel"><h2 class="cap-t">App</h2><Details draft={draft} set={update} issues={issues} /></div>
          <div class="panel"><h2 class="cap-t">Surfaces</h2><Surfaces draft={draft} set={update} /></div>
          <div class="panel">
            <div class="ph"><h2 class="cap-t">Permissions</h2></div>
            <Permissions draft={draft} set={update} />
            <ReviewCard draft={draft} />
          </div>
        </section>

        <section class="col" data-pane="code" data-active={pane === "code"} aria-label="Code">
          <div class="panel grow-p">
            <div class="ph">
              <h2 class="cap-t">{lens === "build" ? "Code" : "manifest.json"}</h2>
              <span class="grow" />
              <Segmented<Lens> label="Show" value={lens} onChange={setLens} items={[{ value: "build", label: "Code" }, { value: "manifest", label: "Manifest" }]} />
            </div>
            {lens === "build"
              ? <CodeEditor draft={draft} set={update} issues={issues} file={file} onFile={setFile} />
              : (
                <div class="editor">
                  <div class="ed-bar"><span class="muted">Built from your choices. It is what the host reads.</span><CopyButton text={() => manifestJson(draft)} label="Copy manifest.json" word="Copy manifest" /></div>
                  <pre class="code mono ro" tabIndex={0} aria-label="manifest.json, read only">{manifestJson(draft)}</pre>
                </div>
              )}
          </div>
        </section>

        <div class="col right" data-pane="preview" data-active={pane === "preview" || pane === "ship"}>
          <div class="panel" data-sub="preview" data-on={pane === "preview"}><PreviewPane draft={draft} theme={theme} onTheme={setTheme} /></div>
          <div class="panel" data-sub="ship" data-on={pane === "ship"}>
            <ReadinessCard result={ready} onFix={onFix} />
            <Problems issues={issues} onFix={onFix} />
            <Ship draft={draft} issues={issues} fs={host.fs} fsState={fsState} />
          </div>
        </div>
      </div>
    </div>
  );
}

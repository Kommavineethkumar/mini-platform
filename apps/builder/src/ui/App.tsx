import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Banner, Button, Chip, Dialog, EmptyPanel, Icon, Kbd, ListRow, Segmented } from "@mini/kit";
import { blueprint } from "../core/blueprints";
import { manifestJson } from "../core/generate";
import { toggleSurface } from "../core/edit";
import { previewTabs } from "../core/preview";
import { canReplaceVisualLayout } from "../core/draftCreate";
import { applyFix, validateDraft } from "../core/validate";
import type { Fix, FileKey, Draft } from "../core/types";
import { History, type Store } from "../core/persist";
import { VisualStudio } from "./VisualStudio";
import { WidgetDesigner } from "./WidgetDesign";
import { useEdgeCue } from "./edgeCue";
import type { InstalledAction } from "../core/visual";
import { CopyButton } from "./CopyButton";
import type { WorkshopStore } from "../core/workshopStore";
import { Problems } from "./Problems";
import { ReadinessCard } from "./Readiness";
import { ImprovementsCard } from "./Improvements";
import { DraftBar, type Ask } from "./DraftBar";
import { readiness } from "../core/readiness";
import { applyImprovement, improvements, pageOf, type ImprovementId } from "../core/improve";
import { rapidOn } from "../core/rapid";
import { setupTalkOn } from "../core/setupTalk";
import { sentenceAppOn } from "../core/sentenceApp";
import type { FsApi, FsState } from "./Ship";
import { FOLDER_CAP, cameBack, libraryTarget, nextTaken, type AccessWord } from "../core/accessTaken";

/** The Builder's tools, in the order of the side nav. */
export const PANES = ["compose", "code", "widget", "visual", "problems", "readiness", "bot", "ship", "workshop"] as const;
export type Pane = (typeof PANES)[number];
const PANE_LABEL: Record<Pane, string> = { compose: "Compose", code: "Code", widget: "Widget", visual: "Visual", problems: "Problems", readiness: "Readiness", bot: "Bot", ship: "Ship", workshop: "Workshop" };
type Lens = "build" | "manifest";

const loadWorkshopUI = () => import("./Workshop");
const loadCompose = () => import("./Compose");
const loadCodeEditor = () => import("./CodeEditor");
const loadPreviewPane = () => import("./PreviewPane");
const loadShip = () => import("./Ship");
const loadSetupTalk = () => import("./SetupTalk");
const loadSentenceApp = () => import("./SentenceApp");
const loadRapid = () => import("./Rapid");
/** Builder has no installed state to read; a project in the Builder is always a draft. */
const DRAFT_STATUS = "Draft";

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
  /** Non-blocking loader for installed actions (only needed in Visual studio) so Builder's first frame never waits on GET /actions. */
  actionsPromise?: Promise<InstalledAction[]>;
  /** The team's private workshop: this project's Portal listing, or a local catalog kept in this profile. */
  workshop?: WorkshopStore;
  /** Lazy loader for the workshop store so initial boot doesn't block on or bundle Workshop. */
  loadWorkshop?: () => Promise<WorkshopStore>;
  /** Builder's own settings (its Labs switches), as they are now. Absent outside Mini, where every lab is off. */
  settings?: () => Record<string, unknown> | null | undefined;
  /** Called whenever Builder's settings change. */
  onSettings?: (f: (s: Record<string, unknown>) => void) => void;
  /** A sentence Builder was opened with (a suggestion on the Dashboard). It starts in the sentence box and nothing is made from it until the person asks. */
  prefill?: string;
  /** What it can touch: the person took one of Builder's areas back on Mini's map, or put it back (`mini.on("access")`). Returns a way to stop listening. */
  onAccess?: (f: (change: AccessWord) => void) => () => void;
  /** Whether the workspace folder can be written now: the same check Builder makes when it opens. */
  probeFs?: () => Promise<FsState>;
  /** Called when Builder's view is shown again after being hidden. Returns a way to stop listening. */
  onShown?: (f: () => void) => () => void;
  /** Open a view in Mini (Builder's page in the Library, from "Open in Library"). */
  openView?: (target: ReturnType<typeof libraryTarget>) => void;
}

/** The studio. It is alive from the first frame: a blueprint is already open, the preview is running, and nothing waits on a permission. */
export function App({ initial, host }: { initial: Draft; host: Host }) {
  const [draft, setDraft] = useState<Draft>(initial);
  const [pane, setPane] = useState<Pane>("compose");
  const visualKey = draft.projectId ? `project:${draft.projectId}` : `blueprint:${draft.blueprint}`;
  const [visualWords, setVisualWords] = useState(() => new Map<string, string>());
  const [visualTransfer, setVisualTransfer] = useState<{ key: string; kept: boolean; focus: boolean }>();
  const transfer = visualTransfer?.key === visualKey ? visualTransfer : undefined;
  // Keep the visual editor mounted. A preview belongs to this revision, not a project that finishes loading later.
  const [preview, setPreview] = useState<{ source: Draft; snapshot: Draft; selectedBlockId?: string }>();
  const visualPreview = pane === "visual" && draft === preview?.source ? preview.snapshot : undefined;
  const closePreview = () => setPreview(undefined);
  // A generated local preview is not the frozen package that Private Workshop reviews.
  const reviewDraft = visualPreview && draft.visual?.intent === "app" &&
    draft.surfaces.includes("main") && canReplaceVisualLayout(draft) ? visualPreview : undefined;
  const reviewBlock = reviewDraft?.visual?.blocks.find(b => b.id === preview?.selectedBlockId);
  const reviewBlockText = reviewBlock?.text.replace(/\s+/g, " ").trim() ?? "";
  useEffect(() => { if (preview && !visualPreview) setPreview(undefined); }, [preview, visualPreview]);
  const [lens, setLens] = useState<Lens>("build");
  const [file, setFile] = useState<FileKey>("view");
  const [theme, setTheme] = useState<"light" | "dark">(host.theme());
  const [fsState, setFsState] = useState<FsState>("probing");
  const [loadedActions, setLoadedActions] = useState<InstalledAction[] | undefined>(host.actions);
  useEffect(() => {
    if (host.actions) { setLoadedActions(host.actions); return; }
    if (!host.actionsPromise) return;
    let live = true;
    void host.actionsPromise.then((list) => { if (live) setLoadedActions(list); }, () => {});
    return () => { live = false; };
  }, [host.actions, host.actionsPromise]);
  const [firstLook, setFirstLook] = useState(() => { try { return host.settings?.()?.labsFirstLook === true; } catch { return false; } });
  const [storage, setStorage] = useState(() => ({
    durable: host.store.durable,
    error: host.store.persistenceError,
  }));
  const [workshopStore, setWorkshopStore] = useState<WorkshopStore | null>(() => host.workshop ?? null);
  const history = useRef(new History(initial));
  const edited = useRef(false);
  const currentDraft = useRef<Draft | null>(initial);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const switchSeq = useRef(0);
  // ⌘S: keep the draft now (not after the pause in typing) and rebuild the preview now. `saved` is the draft that was kept.
  const [saves, setSaves] = useState(0);
  const [saved, setSaved] = useState<Draft | null>(null);
  // How long the preview took to rebuild for a save, once it has: the Saved pill then reads "Saved · Reloaded in N ms".
  const [saveReload, setSaveReload] = useState<{ saves: number; ms: number } | null>(null);
  // Labs: Set up by talking. Off unless the Builder setting `labsSetupTalk` is on.
  const [talkLab, setTalkLab] = useState(() => { try { return setupTalkOn(host.settings?.()); } catch { return false; } });
  const [talking, setTalking] = useState(false);
  const [talked, setTalked] = useState(false);
  // Labs: From sentence to app. Off unless the Builder setting `labsSentenceApp` is on.
  const [sentenceLab, setSentenceLab] = useState(() => { try { return sentenceAppOn(host.settings?.()); } catch { return false; } });
  const [sentencing, setSentencing] = useState(false);
  const [published, setPublished] = useState("");
  // Labs: Rapid. Off unless the Builder setting `labsRapid` is on.
  const [rapidLab, setRapidLab] = useState(() => { try { return rapidOn(host.settings?.()); } catch { return false; } });
  const [rapiding, setRapiding] = useState(() => rapidLab && Boolean(host.prefill));
  const [picked, setPicked] = useState("");
  // BLD-01: the "What are you making?" sheet, opened from Compose's New… button.
  const [starting, setStarting] = useState(false);
  // One listener for Builder's Labs switches (Set up by talking, First look, From sentence to app, Rapid): a host may keep only the last one it was given.
  useEffect(() => { host.onSettings?.((s) => {
    const on = setupTalkOn(s); setTalkLab(on); if (!on) setTalking(false); setFirstLook(s?.labsFirstLook === true);
    const said = sentenceAppOn(s); setSentenceLab(said); if (!said) { setSentencing(false); setPublished(""); }
    const rapid = rapidOn(s); setRapidLab(rapid); if (!rapid) { setRapiding(false); setPicked(""); }
  }); }, []);

  // What it can touch (core/accessTaken.ts): the workspace folder the person took back on Mini's map. While it is taken Ship
  // offers only the download and says why, and a write under way stops at the next file. Put back (or found allowed again when
  // Builder is shown), the folder is checked again; nothing is written until the person presses Write to workspace.
  const takenRef = useRef<string[]>([]);
  const fsSeq = useRef(0);
  const takeFolder = useCallback(() => {
    takenRef.current = nextTaken(takenRef.current, { lost: [FOLDER_CAP], back: [] });
    fsSeq.current += 1;
    setFsState((s) => (s === "standalone" ? s : "taken"));
  }, []);
  const recheckFolder = useCallback((onlyIfReady: boolean) => {
    const seq = ++fsSeq.current;
    const probe = host.probeFs?.() ?? Promise.resolve<FsState>(host.fs ? "ready" : "denied");
    void probe.then((s) => {
      if (seq !== fsSeq.current || (onlyIfReady && s !== "ready")) return;
      takenRef.current = [];
      setFsState(s);
    }, () => {});
  }, [host]);
  useEffect(() => {
    host.onTheme(setTheme);
    // The first check stands only if no word about the folder came while it ran.
    void host.fsState.then((s) => { if (fsSeq.current === 0) setFsState(s); });
  }, []);
  useEffect(() => {
    const offAccess = host.onAccess?.((c) => {
      const prev = takenRef.current;
      const next = nextTaken(prev, c);
      if (next.includes(FOLDER_CAP)) { takeFolder(); return; }
      takenRef.current = next;
      if (cameBack(prev, c, FOLDER_CAP)) recheckFolder(false);
    });
    // Allowed again some way that sends no word (the lab off): looked at again only when Builder is shown and it is taken.
    const offShown = host.onShown?.(() => { if (takenRef.current.includes(FOLDER_CAP)) recheckFolder(true); });
    return () => { offAccess?.(); offShown?.(); };
  }, [host, takeFolder, recheckFolder]);
  const openLibrary = useMemo(() => (host.openView ? () => host.openView?.(libraryTarget()) : undefined), [host]);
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

  const save = useCallback(() => {
    const d = currentDraft.current;
    if (!d) return;
    cancelPendingSave();
    void host.store.save(d);
    setSaved(d);
    setSaves((n) => n + 1);
  }, [host.store, cancelPendingSave]);
  const onCodeKey = (e: KeyboardEvent) => {
    if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "s") { e.preventDefault(); save(); }
  };

  const update = useCallback((d: Draft, expected?: Draft) => {
    // Reviewed proposals must not overwrite a newer edit or an in-flight project switch.
    if (expected && expected !== currentDraft.current) return;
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

  const writeVisualWords = (text: string) => setVisualWords(words => {
    const next = new Map(words);
    if (text) next.set(visualKey, text); else next.delete(visualKey);
    return next;
  });
  const useInVisual = (text: string) => {
    if (pane !== "compose" || currentDraft.current !== draft || !text.trim() ||
      (draft.visual && draft.visual.intent !== "app")) return;
    const existing = visualWords.get(visualKey);
    const kept = !!existing && existing !== text;
    if (!kept && existing !== text) writeVisualWords(text);
    setVisualTransfer({ key: visualKey, kept, focus: true });
    setPane("visual");
  };
  const showCompose = pane === "compose";
  const showCode = pane === "code";
  const showWidget = pane === "widget";
  const showBot = pane === "bot";
  const showPreview = showCompose || showCode || showWidget || showBot || pane === "visual";
  const showReadiness = pane === "readiness";
  const showShip = pane === "ship";

  const workshopMod = useLazy(loadWorkshopUI, pane === "workshop");
  const composeMod = useLazy(loadCompose, showCompose);
  const codeMod = useLazy(loadCodeEditor, showCode && lens === "build");
  const previewMod = useLazy(loadPreviewPane, showPreview || (talkLab && talking) || (sentenceLab && sentencing) || (rapidLab && rapiding));
  const shipMod = useLazy(loadShip, showShip);
  const talkMod = useLazy(loadSetupTalk, talkLab && talking);
  const sentenceMod = useLazy(loadSentenceApp, sentenceLab && sentencing);
  const rapidMod = useLazy(loadRapid, rapidLab && rapiding);

  // Validation, readiness and the manifest each rebuild the manifest and scaffold. A burst of typing runs them twice (its first key
  // and once after it), not per key. A fix, or another project or blueprint, is checked at once so no stale fix is offered.
  const fixed = useRef<Draft | null>(null);
  const settled = useSettled(draft, 150, (shown, next) => next === fixed.current || shown.projectId !== next.projectId || shown.blueprint !== next.blueprint);
  const issues = useMemo(() => validateDraft(settled), [settled]);
  const ready = useMemo(() => (showReadiness ? readiness(settled) : null), [settled, showReadiness]);
  const better = useMemo(() => (showReadiness ? improvements(settled) : null), [settled, showReadiness]);
  const repairsReadOnly = useMemo(() => !!(showReadiness && draft.visual && !canReplaceVisualLayout(draft)), [showReadiness, draft]);
  const offered = useMemo(() => (showWidget || showBot ? previewTabs(settled) : []), [settled, showWidget, showBot]);
  const manifestText = useMemo(() => (showCode && lens === "manifest" ? manifestJson(settled) : ""), [settled, showCode, lens]);
  const onFix = useCallback((f: Fix) => {
    const next = applyFix(draft, f);
    fixed.current = next;
    update(next);
  }, [draft, update]);
  const onImprove = useCallback((id: ImprovementId) => {
    const next = applyImprovement(draft, id);
    if (next === draft) return;
    fixed.current = next;
    update(next, draft);
  }, [draft, update]);
  const onFixAll = useCallback((fs: Fix[]) => {
    const next = fs.reduce(applyFix, draft);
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
  const createTalked = async (next: Draft, base: Draft): Promise<boolean> => {
    const ok = await applyDrafted(next, base);
    if (ok) { setTalking(false); setTalked(true); setPane("compose"); }
    return ok;
  };
  // BLD-01: a new project from the start sheet. What was open is saved first, as it is, then the new one opens beside it.
  const createNew = async (next: Draft, base: Draft): Promise<boolean> => {
    if (currentDraft.current !== base) return false;
    cancelPendingSave();
    await host.store.save(base);
    return applyDrafted(next, base);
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

  const problems = useMemo(() => issues.filter((i) => i.severity !== "hint").length, [issues]);
  const undo = () => { switchSeq.current += 1; const d = history.current.undo(); currentDraft.current = d; edited.current = true; setDraft(d); };
  const redo = () => { switchSeq.current += 1; const d = history.current.redo(); currentDraft.current = d; edited.current = true; setDraft(d); };
  const tools = PANES.filter((p) => p !== "workshop" || hasWorkshop);
  const sideRef = useRef<HTMLElement>(null);
  useEdgeCue(sideRef, pane);

  return (
    <div class={`bd${embedded ? " embedded" : ""}`}>
      <nav class="bd-side" ref={sideRef} aria-label="Builder tools">
        <div class="bd-org"><span class="bd-av" aria-hidden="true">{(activeTitle[0] ?? "B").toUpperCase()}</span><b class="ell">{activeTitle}</b></div>
        {tools.map((p) => (
          <ListRow
            key={p}
            class="bd-n"
            size="sm"
            title={PANE_LABEL[p]}
            selected={pane === p}
            current="page"
            onClick={() => { setVisualTransfer(undefined); setPane(p); }}
            meta={p === "problems" && problems > 0 ? <span class="badge-n num">{problems}</span> : undefined}
            aria-label={p === "problems" && problems > 0 ? `Problems, ${problems} open` : undefined}
          />
        ))}
        <div class="bd-me"><span>{DRAFT_STATUS}<small class="num ell">{draft.id} {draft.version}</small></span></div>
      </nav>
      <div class="bd-main">
        <header class="bd-head">
          <div>
            <div class="bd-eye">Builder › {PANE_LABEL[pane]}</div>
            <h2 class="bd-title">{PANE_LABEL[pane]}</h2>
          </div>
          <div class="bd-act">
            {pane === "code" && lens === "build" && (
              <>
                {saved === draft && <span role="status"><Chip tone="ok" size="sm">Saved{saveReload?.saves === saves ? ` · Reloaded in ${saveReload.ms} ms` : ""} <Kbd>⌘S</Kbd></Chip></span>}
                <button type="button" class="btn" onClick={save}>Save</button>
              </>
            )}
            <button type="button" class="btn" disabled={!history.current.canUndo} onClick={undo}>Undo</button>
            <button type="button" class="btn" disabled={!history.current.canRedo} onClick={redo}>Redo</button>
          </div>
        </header>
        <div class="bd-body">
          {rapidLab && rapiding
            ? (rapidMod
              ? <rapidMod.Rapid draft={draft} initial={host.prefill} onApply={applyDrafted} onClose={() => setRapiding(false)}
                  onUsed={(v) => { setRapiding(false); setPicked(`${v.title}, ${v.page.charAt(0).toLowerCase()}${v.page.slice(1)}`); setPane("compose"); }}
                  preview={previewMod ? (d) => <previewMod.PreviewPane draft={d} theme={theme} onTheme={setTheme} active only={previewTabs(d)[0]} /> : undefined} />
              : <p class="muted pad" role="status">Loading…</p>)
            : sentenceLab && sentencing
            ? (sentenceMod
              ? <sentenceMod.SentenceApp draft={draft} ask={host.ask ?? null} fs={host.fs} fsState={fsState} onApply={applyDrafted} onTaken={takeFolder}
                  onPublished={(said) => { setSentencing(false); setPublished(said); setPane("compose"); }} onClose={() => setSentencing(false)}
                  preview={previewMod ? (d) => <previewMod.PreviewPane draft={d} theme={theme} onTheme={setTheme} active /> : undefined} />
              : <p class="muted pad" role="status">Loading…</p>)
            : talkLab && talking
            ? (talkMod
              ? <talkMod.SetupTalk draft={draft} ask={host.ask ?? null} onCreate={createTalked} onClose={() => setTalking(false)}
                  preview={previewMod ? (d) => <previewMod.PreviewPane draft={d} theme={theme} onTheme={setTheme} active /> : undefined} />
              : <p class="muted pad" role="status">Loading…</p>)
            : <DraftBar draft={draft} ask={host.ask ?? null} initial={host.prefill} onApply={applyDrafted}
                onUseInVisual={showCompose && (!draft.visual || draft.visual.intent === "app") ? useInVisual : undefined}
                extra={talkLab || sentenceLab || rapidLab ? (
                  <>
                    {rapidLab && <button type="button" class="btn" onClick={() => { setPicked(""); setTalking(false); setSentencing(false); setRapiding(true); }}>Rapid</button>}
                    {sentenceLab && <button type="button" class="btn" onClick={() => { setPublished(""); setTalking(false); setRapiding(false); setSentencing(true); }}>From a sentence</button>}
                    {talkLab && <button type="button" class="btn" onClick={() => { setTalked(false); setSentencing(false); setRapiding(false); setTalking(true); }}>Set up by talking</button>}
                  </>
                ) : undefined} />}
          {published && pane === "compose" && !sentencing && (
            <Banner class="note" tone="ok" role="status" title="Published for you"
              action={<Button size="sm" onClick={() => setPublished("")}>Done</Button>}>
              {published}
            </Banner>
          )}
          {picked && pane === "compose" && !rapiding && (
            <Banner class="note" tone="info" role="status" title="This take is now your draft"
              action={<Button size="sm" onClick={() => setPicked("")}>Done</Button>}>
              {picked}. Change anything here, or describe a change in Draft with Agent above.
            </Banner>
          )}
          {talked && pane === "compose" && !talking && (
            <Banner class="note" tone="info" role="note" title="Set up in the conversation"
              action={<Button size="sm" onClick={() => setTalked(false)}>Looks right</Button>}>
              The blueprint, the name, where it shows up and what it may use come from what you said. Check them here and change anything before you publish.
            </Banner>
          )}
          {!storage.durable && (
            <p class="strip" role="status">
              {storage.error
                ? `Could not save to storage (${storage.error}). Drafts are kept for this session only until a save succeeds.`
                : "Drafts are kept for this session only: storage is not available here."}
            </p>
          )}

          {pane === "visual" && <VisualStudio draft={draft} set={update} store={host.store} actions={loadedActions}
            description={{
              text: visualWords.get(visualKey) ?? "",
              set: (text) => { setVisualTransfer(undefined); writeVisualWords(text); },
              kept: transfer?.kept,
              focus: transfer?.focus ? () => setVisualTransfer(current => current === transfer ? { ...current, focus: false } : current) : undefined,
            }}
            renderEditingPreview={(draft) => previewMod
              ? <previewMod.PreviewPane draft={draft} theme={theme} onTheme={setTheme} only="view" />
              : <p role="status">Loading preview…</p>}
            onPreview={(snapshot, selectedBlockId) => {
              if (!snapshot) closePreview();
              else if (currentDraft.current === draft) setPreview({ source: draft, snapshot, selectedBlockId });
            }}
            renderSuggestionPreview={(snapshot, back) => previewMod
              ? <previewMod.PreviewPane draft={snapshot} theme={theme} onTheme={setTheme} only="view" onSuggestionEscape={() => {
                  if (currentDraft.current === draft) back();
                }} />
              : <p role="status">Loading preview…</p>}
            onEditCode={() => { setLens("build"); setPane("code"); }} />}
          {visualPreview && <Dialog title="Preview draft" width={840}
            sub={draft.visual ? "Try it with sample data. Connected actions are simulated." : "Sample layout only. Your project is unchanged."}
            onClose={closePreview} footer={<Button onClick={closePreview}>Back to editing</Button>}>
            {reviewDraft && <details class="draft-preview-review small">
              <summary tabIndex={0}>Draft review details</summary>
              <div class="stack">
                <p><strong>{reviewDraft.name.trim() || "Untitled project"}</strong> · Version {reviewDraft.version.trim() || "not set"}</p>
                {reviewBlock && <p>Selected block: {reviewBlock.kind}{reviewBlockText && ` · ${reviewBlockText.slice(0, 100)}${reviewBlockText.length > 100 ? "…" : ""}`}</p>}
                <p class="muted">Local preview only. Not a Workshop submission.</p>
              </div>
            </details>}
            {previewMod
              ? <previewMod.PreviewPane draft={visualPreview} theme={theme} onTheme={setTheme}
                  only={visualPreview.visual?.intent === "bot" ? "simulator" : visualPreview.visual?.intent === "skill" ? "skill" : "view"}
                  onDraftPreviewEscape={reviewDraft ? () => {
                    if (currentDraft.current === preview?.source) setPreview(current => current === preview ? undefined : current);
                  } : undefined} />
              : <p role="status">Loading preview…</p>}
          </Dialog>}

          {pane === "workshop" && hasWorkshop && (
            workshopMod && workshopStore
              ? <workshopMod.Workshop store={workshopStore} firstLook={firstLook} />
              : <p class="muted pad" role="status">Loading workshop…</p>
          )}

          {showCompose && (
            <section class="bd-cols" aria-label="Compose">
              {composeMod ? (
                <>
                  <div class="bd-col">
                    <div class="panel">
                      <div class="ph"><h2 class="cap-t">Blueprint</h2><span class="grow" /><button type="button" class="btn sm" onClick={() => setStarting(true)}>New…</button></div>
                      <composeMod.BlueprintPicker current={draft.blueprint} onPick={pick} />
                      <ul class="hl" aria-label="What this blueprint does">{b.highlights.map((h) => <li key={h}><Icon name="check" size={12} />{h}</li>)}</ul>
                    </div>
                    <div class="panel"><h2 class="cap-t">App</h2><composeMod.Details draft={draft} set={update} issues={issues} /></div>
                    <div class="panel"><h2 class="cap-t">Surfaces</h2><composeMod.Surfaces draft={draft} set={update} /></div>
                  </div>
                  <div class="bd-col">
                    <div class="panel">
                      <div class="ph"><h2 class="cap-t">Preview</h2><span class="grow" /><span class="muted small bd-ver">{draft.version} · draft</span></div>
                      {previewMod
                        ? <previewMod.PreviewPane draft={draft} theme={theme} onTheme={setTheme} active saves={saves} onSaveReload={setSaveReload} />
                        : <p class="muted pad" role="status">Loading preview…</p>}
                    </div>
                  </div>
                  <div class="bd-col">
                    <div class="panel">
                      <div class="ph"><h2 class="cap-t">What it will be able to touch</h2></div>
                      <composeMod.Permissions draft={draft} set={update} />
                      <composeMod.ReviewCard draft={draft} />
                    </div>
                    <div class="row-gap"><span class="grow" /><button type="button" class="btn sm" onClick={() => setPane("ship")}>Publish…</button></div>
                  </div>
                </>
              ) : <div class="panel"><p class="muted pad" role="status">Loading composer…</p></div>}
              {starting && composeMod && <composeMod.StartNew draft={draft} onCreate={createNew} onClose={() => setStarting(false)} />}
            </section>
          )}

          {showCode && (
            <div class="bd-split" onKeyDown={onCodeKey}>
              <section class="panel grow-p" aria-label="Code">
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
              </section>
              <div class="panel">
                {previewMod
                  ? <previewMod.PreviewPane draft={draft} theme={theme} onTheme={setTheme} active saves={saves} onSaveReload={setSaveReload} />
                  : <p class="muted pad" role="status">Loading preview…</p>}
              </div>
            </div>
          )}

          {showWidget && (offered.includes("widget")
            ? <div class="panel"><WidgetDesigner draft={draft} set={update} />{previewMod ? <previewMod.PreviewPane draft={draft} theme={theme} onTheme={setTheme} active only="widget" /> : <p class="muted pad" role="status">Loading preview…</p>}</div>
            : <EmptyPanel title="This app has no widget yet" body={b.offers.includes("widget") ? "A widget is the small tile the Dashboard draws from your app's data." : `${b.title} does not offer a widget. Pick a blueprint that does in Compose.`} action={b.offers.includes("widget") ? { label: "Add a widget", onClick: () => update(toggleSurface(draft, "widget", true)) } : undefined} />)}

          {showBot && (offered.includes("simulator")
            ? <div class="panel">{previewMod ? <previewMod.PreviewPane draft={draft} theme={theme} onTheme={setTheme} active only="simulator" /> : <p class="muted pad" role="status">Loading preview…</p>}</div>
            : <EmptyPanel title="This app has no bot yet" body={b.offers.includes("bot") ? "Turn on the Bot surface to try its conversation here." : `${b.title} does not offer a bot. Pick a blueprint that does in Compose.`} action={b.offers.includes("bot") ? { label: "Add a bot", onClick: () => update(toggleSurface(draft, "bot", true)) } : undefined} />)}

          {pane === "problems" && <div class="panel"><Problems issues={issues} onFix={onFix} onFixAll={onFixAll} /></div>}

          {showReadiness && <div class="panel">{ready && <ReadinessCard result={ready} onFix={onFix} />}{better && <ImprovementsCard found={better} page={pageOf(settled) !== null} readOnly={repairsReadOnly} onFix={onImprove} />}</div>}

          {showShip && (
            <div class="panel">
              {shipMod
                ? <shipMod.Ship draft={draft} settled={settled} issues={issues} fs={host.fs} fsState={fsState} set={firstLook ? update : undefined}
                    onTaken={takeFolder} openLibrary={openLibrary} />
                : <p class="muted pad" role="status">Loading export…</p>}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

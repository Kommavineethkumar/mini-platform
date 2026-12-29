import { deriveCaps } from "../core/app/permissions";
import type { ComponentChildren } from "preact";
import { createPortal } from "preact/compat";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Chip, frameHidden, Icon, IconButton, ListRow, motionLevel, Segmented, Tabs, formatShortcut, MenuItem, MenuSep, Popover, textScaleNow } from "@mini/kit";
import { type Located, readLocated, readPointed, type Pointed } from "../core/point";
import { beforeLabel, clampSplit, splitKey, type Before } from "../core/compare";
import { readRetext, type Retext } from "../core/words";
import { type Claim, readLeave, type WatchPhase } from "../core/watchWork";
import { type Mark, readMarks, readToured, type Toured } from "../core/whereChanged";
import { POINT_AT, pointAtMessage } from "../core/pointAt";
import type { Look } from "../core/look";
import { readViews, type Views } from "../core/screens";
import type { PreviewAnswer } from "../core/app/reach";
import type { RealRead, RealReads } from "../core/app/realPreview";
import { keepFramesHere, LOCKED_SANDBOX } from "../core/app/lockPage";
import { RealData } from "./RealData";
import { LOOK_WIDTH, LookPanel } from "./LookPanel";
import type { TrialStore } from "../core/keptTrial";
import { DataStage, type StageSaved, useKeepsData } from "./DataStage";
import { FieldsPanel, type StageFields } from "./FieldsPanel";
import { HandMade, HandPanel, type StageHand, useHand } from "./HandPanel";
import { ScreenPanel, type ScreensAt, type StageScreens } from "./ScreenPanel";
import { TestButton, TestView } from "./TestFix";
import { type TestHost, useTestFix } from "./useTestFix";
import { motionNow, useCompareGlide, useStageSize } from "./motion";
import { drawFrame } from "./repaint";

/** Try it: the app works as it will in Mini. Edit: a press on the app picks what to change. Map: every screen of the app at once. Data: what it has saved. */
type StageMode = "try" | "edit" | "map" | "data";
import { draftToManifest, skillName } from "../core/generate";
import { buildAppDoc, previewSandbox, previewTabs, type PreviewTab } from "../core/preview";
import type { Draft } from "../core/types";
import type { WidgetDef } from "../core/widget";
import { usePreview, type RunResult } from "./usePreview";
import { BotSimulator } from "./BotSimulator";
import { WidgetSimulator } from "./WidgetTile";

const TAB_LABEL: Record<PreviewTab, string> = { view: "View", widget: "Widget preview", command: "Command", alert: "Alert", skill: "Skill", simulator: "Bot conversation & flow simulator" };

/** `only` shows that one tab and no tab bar: the Widget and Bot sections of the side nav each own one stage of the preview. */
export function PreviewPane({ draft, theme, onTheme, active = true, only, saves = 0, onSaveReload }: {
  draft: Draft; theme: "light" | "dark"; onTheme: (t: "light" | "dark") => void; active?: boolean; only?: PreviewTab; saves?: number;
  /** Told when the rebuild a save asked for has loaded: which save (the `saves` count) and how long it took. */
  onSaveReload?: (r: { saves: number; ms: number }) => void;
}) {
  const [endpointUp, setEndpointUp] = useState(true);
  const tabs = previewTabs(draft).filter((t) => !only || t === only);
  const [tab, setTab] = useState<PreviewTab>(tabs[0] ?? "skill");
  useEffect(() => { if (!tabs.includes(tab)) setTab(tabs[0] ?? "skill"); }, [tabs.join(",")]);
  const p = usePreview(draft, theme, endpointUp, active, saves);
  useEffect(() => { if (p.saveReload) onSaveReload?.(p.saveReload); }, [p.saveReload]);
  const usesNet = draft.capabilities.some((c) => c.id === "net.fetch");
  // Typing in a file swaps `files` on every key; the manifest reads none of the files but the worker (a visual project keeps the
  // blueprint actions its worker still defines), so it is rebuilt only when what it reads changes.
  const manifest = useMemo(
    () => draftToManifest(draft) as Manifest,
    [draft.blueprint, draft.tailor, draft.surfaces, draft.visual, draft.widgetDesign, draft.visual ? draft.files.worker : "", draft.id, draft.name, draft.version, draft.description, draft.publisherId, draft.publisherName, draft.capabilities],
  );

  return (
    <section class="preview" aria-label="Live preview">
      <div class="pv-bar">
        {only ? <b class="pv-name">{TAB_LABEL[only]}</b> : tabs.length > 0 ? <Tabs label="Preview" items={tabs.map((t) => ({ value: t, label: TAB_LABEL[t] }))} value={tab} onChange={setTab} /> : <span class="muted">Turn on a surface to preview it.</span>}
        <span class="grow" />
        {p.reloadMs !== null && <span role="status" class="pv-reload"><Chip tone="ok" size="sm">Reloaded in {p.reloadMs} ms</Chip></span>}
        <Segmented kind="choice" label="Theme" value={theme} onChange={onTheme} items={[{ value: "light", label: "Light" }, { value: "dark", label: "Dark" }]} />
        <IconButton icon="refresh" label="Reload preview" onClick={p.reload} />
      </div>

      <div class="stage" hidden={tab !== "view"}>
        {/* Opaque origin, scripts (and an html app's dialogs) only: the person's code cannot reach Builder or the real Mini. */}
        <iframe ref={p.frame} title="Preview of the app's main view" sandbox={previewSandbox(draft)} srcDoc={p.doc} class="frame" onLoad={p.loaded} />
      </div>
      {tab === "view" && !draft.app && !draft.surfaces.includes("main") && <p class="muted pad">The main view is off.</p>}

      {tab === "widget" && <WidgetSimulator widgets={manifest.widgets ?? []} run={p.run} />}
      {tab === "command" && <CommandStage manifest={manifest} run={p.run} view={draft.surfaces.includes("main")} />}
      {tab === "alert" && <AlertStage manifest={manifest} run={p.run} up={endpointUp} setUp={setEndpointUp} />}
      {tab === "skill" && <SkillStage md={draft.files.skill} />}
      {tab === "simulator" && <BotSimulator draft={draft} />}

      {usesNet && (
        <div class="mock">
          <span class="lbl">Pretend endpoints are</span>
          <Segmented kind="choice" label="Mock endpoint" value={endpointUp ? "up" : "down"} onChange={(v) => setEndpointUp(v === "up")} items={[{ value: "up", label: "Up" }, { value: "down", label: "Down" }]} />
        </div>
      )}
      {p.errors.length > 0 && (
        <div class="pv-err" role="alert"><Icon name="warn" size={13} /><div>{p.errors.map((e, i) => <p key={i}>{e}</p>)}</div></div>
      )}
      {p.toast && <div class="pv-toast" role="status"><Icon name="info" size={13} />{p.toast}<IconButton icon="x" label="Dismiss message" size={12} onClick={p.clearToast} /></div>}

      <details class="calls" open>
        <summary>Pretend calls to Mini <span class="bd-apps-count num">{p.calls.length}</span></summary>
        {p.calls.length === 0 ? <p class="muted small pad">Nothing yet. Use the preview and the calls it makes show up here, with the permission each one needs.</p> : (
          <ol class="log" aria-label="Calls the preview made">
            {p.calls.slice(-12).map((c) => (
              <li key={c.n} class={c.kind === "denied" ? "denied" : undefined}>
                <span class="k">{c.kind === "denied" ? "Refused" : c.kind === "cap" ? "Called" : c.kind === "log" ? "Logged" : "Used"}</span>
                <span class="mono ell">{c.what}</span>
                {c.detail !== undefined && c.detail !== null && <span class="muted mono ell">{typeof c.detail === "string" ? c.detail : JSON.stringify(c.detail)}</span>}
              </li>
            ))}
          </ol>
        )}
      </details>
    </section>
  );
}

/** What the app's storage holds at start: nothing, or a few records from the last smoke run (§1.10). */
export type StageData = "empty" | "sample";
export type StageWidth = "phone" | "tablet" | "wide";
/** What the size label beside the device switch says for each width. Phone and tablet are the widths the frame is held to. */
export const STAGE_SIZE: Record<StageWidth, string> = { phone: "390 px wide", tablet: "768 px wide", wide: "Full width" };

export interface AppStageProps {
  /** A draft with an html app (`draft.app`). */
  draft: Draft;
  theme: "light" | "dark";
  data: StageData;
  onData: (d: StageData) => void;
  width: StageWidth;
  onWidth: (w: StageWidth) => void;
  /** The "With sample data" records, keyed as the app names them. Undefined until a smoke run has seen the app save. */
  sample?: Record<string, string>;
  /** What that data is, when it is the person's own ("With your rows"). */
  dataName?: string;
  /** Shown over the app while a change to it runs (BuildProgress.tsx StageBusy). */
  busy?: ComponentChildren;
  /** Point at your app (Labs `labsPointAt`). Absent: no Point button and no pointer in the frame. */
  point?: StagePoint;
  /**
   * Before and now (Labs `labsCompare`). Absent: no Compare button. `before` is the version the last change replaced, or null
   * when there is none yet (then there is no button either).
   */
  compare?: { before: Before | null };
  /** Change the words (Labs `labsWords`). Absent: no Edit text button and no editor in the frame. */
  words?: StageWords;
  /** Quick style (Labs `labsLook`). Absent: no Style button and nothing in the frame to show a style with. */
  look?: StageLook;
  /** Click to edit (ui/HandPanel.tsx): the part picked with Point is changed there by hand. Absent: a picked part is only talked about. */
  hand?: StageHand;
  /** What the app keeps, changed by hand (ui/FieldsPanel.tsx). Absent: no Fields button. */
  fields?: StageFields;
  /** The app's screens, changed by hand (ui/ScreenPanel.tsx). Absent: no Screens button. */
  screens?: StageScreens;
  /** Test and fix (ui/TestFix.tsx): the app at every size, what is wrong with it, and one press to put it right. Absent: no Test. */
  test?: TestHost;
  /**
   * Answers the app's `mini.ask` in the preview with Builder's own model (core/app/reach.ts). Absent: the call fails in the
   * preview with a plain message. Only used when the app's kept permissions include the AI model, which the person allowed.
   */
  answer?: PreviewAnswer;
  /** Your own data in the preview (Labs `labsRealPreview`): what this app may show, and how it is read. Absent: only samples. */
  real?: RealReads & { read: RealRead };
  /** Show where it changed (Labs `labsWhereChanged`). Absent: nothing in the frame notes the app's parts or walks through them. */
  where?: StageWhere;
  /** Watch it work (Labs `labsWatchWork`). Absent: nothing in the frame shows where a change is landing. */
  watch?: StageWatch;
  /**
   * Point at the part (Trail, Labs `labsTrail`): the words of the part a note in the list is about while it is under the
   * pointer or has the focus, else null. Absent: nothing in the frame outlines a part.
   */
  pointAt?: { words: string | null };
  /**
   * The sketch beside the app (Trail, Labs `labsTrail`; ui/SketchBeside.tsx): a toggle for the bar and, while open, a panel shown
   * beside the live app. Absent: neither.
   */
  beside?: { toggle: ComponentChildren; panel?: ComponentChildren | null };
  /** The app's screens (core/screens.ts), for the no-code view. Absent: nothing in the frame says which screens there are. */
  views?: StageViews;
  /** The map of all screens, shown in place of the app while it is on. Absent: an app of one screen, or the view is off. */
  map?: { on: boolean; onToggle: (on: boolean) => void; node: ComponentChildren };
  /** Saved data (ui/DataView.tsx): the app as it is in the person's Mini. Absent: only what was put in while trying it here shows. */
  saved?: StageSaved;
  /** Where what was put in is kept when Builder closes. */
  keptTrial?: TrialStore;
  /**
   * App first (docs/design/builder-no-code.md): the stage has no bar of its own. How the app is shown (Try it, Edit, Map) goes in
   * the header and the rest in the row under the app, both drawn here since the stage knows their state. Null until on screen.
   */
  slots?: { mode: HTMLElement | null; tools: HTMLElement | null; /** The row is over the app, in a window about a phone's width. */ narrow?: boolean };
}

/** What the stage needs to say which screens the app has, and to open one. A new `key` asks again. */
export interface StageViews {
  onViews: (v: Views) => void;
  open?: { key: number; name: string };
}

/** Mini's accent as the theme set it on this document, for the outline Point at the part draws (checked again in pointAt.ts). */
const themeAccent = (): string => {
  try { return getComputedStyle(document.documentElement).getPropertyValue("--sys-accent").trim(); } catch { return ""; }
};

/** What the stage needs to show a change landing: the places it is working on, where the turn stands, and Leave it. */
export interface StageWatch {
  claims: readonly Claim[];
  phase: WatchPhase;
  /** The person pressed Leave it (or Undo) on a place's chip. */
  onLeave: (id: string) => void;
}

/** What the stage needs to walk through a change: which walk to make, and where what it found goes. */
export interface StageWhere {
  /**
   * A walk through what changed since `before` (the html of the version before), made once the version on show is the current
   * one. A new `key` asks again.
   */
  tour?: { key: number; before: string };
  /** What the walk found, for the walk with this key. */
  onToured: (key: number, t: Toured) => void;
}

/** Parts noted per shown version are kept for this many versions, so the one before a change is still known when it lands. */
const MARKS_KEPT = 12;

/** What the stage needs for Quick style: where a kept look goes, and whether a change is running. */
export interface StageLook {
  onKeep: (look: Look) => void;
  busy?: boolean;
}

/** What the stage needs for typing over the app's words: whether it is on, and where a change goes. */
export interface StageWords {
  on: boolean;
  onToggle: (on: boolean) => void;
  onRetext: (r: Retext) => void;
  /** A change is running: the button waits, so two changes never race. */
  busy?: boolean;
}

/** What the stage needs for pointing: whether Point is on, the pins, and what to glow once the new version shows. */
export interface StagePoint {
  on: boolean;
  onToggle: (on: boolean) => void;
  pins: readonly Pointed[];
  onPointed: (p: Pointed, add: boolean) => void;
  /** The parts that wait in the list were looked for in the version on screen: what was asked for, and what was found. */
  onLocated?: (asked: readonly Pointed[], found: readonly Located[]) => void;
  /** Picks a part from the list again. A new `key` asks again. */
  open?: { key: number; path: string };
  /** Places to light once, after the next reload. A new `key` asks again. */
  glow?: { key: number; paths: readonly string[] };
}

/**
 * The working screen's stage (build plan §2): the html app, live, under a short toolbar: the data, the device size with a label
 * of its width, and Reload. With two or more ways to change the app by hand it also has Try it and Edit (docs/design/
 * builder-no-code.md, Part 4): Edit puts those ways on the bar in place of what only matters while trying. It has no theme switch (the app follows Mini's), no tabs and no call log: an html app
 * talks to no pretend SDK.
 */
export function AppStage({ draft: kept, theme, data, onData, width, onWidth, sample, dataName = "With sample data", busy, point, compare, words, look, hand: byHand, fields, screens, test, answer, real, where, watch, pointAt, beside, views, map, saved, keptTrial, slots }: AppStageProps) {
  // Fields (FieldsPanel.tsx): the page with the changes so far runs in place of the kept one while the panel is open.
  const [trial, setTrial] = useState<string | null>(null);
  const draft = useMemo(() => (trial !== null && kept.app ? { ...kept, app: { ...kept.app, html: trial } } : kept), [kept, trial]);
  const [listing, setListing] = useState<{ table?: string } | null>(null);
  // Screens (ScreenPanel.tsx) works the same way. `want`: the screen the page with the changes opens at.
  const [screening, setScreening] = useState<ScreensAt | null>(null);
  const fromEdit = useRef(false);
  const want = useRef("");
  const [nudge, setNudge] = useState(0);
  const unkept = useRef(false);
  // Answered only while the app as it stands uses the model (which the person allowed when that was added), not by what its header remembers.
  const answers = answer && draft.app && deriveCaps(draft.app.html, [], []).caps.includes("model") ? answer : undefined;
  const [comparing, setComparing] = useState(false);
  const [testing, setTesting] = useState(false);
  const [styling, setStyling] = useState<{ x: number; y: number } | null>(null);
  const before = compare?.before ?? null;
  const showCompare = comparing && before !== null;
  const editing = words?.on === true;
  const styles = Boolean(look && draft.app);
  // Two or more ways to change the app by hand (select a part, edit text, style) make one Edit mode, beside Try it; one way
  // alone keeps its own button.
  const grouped = Boolean(point && byHand) || [point, words, styles].filter(Boolean).length >= 2;
  const mode: "point" | "words" | null = point?.on ? "point" : editing ? "words" : null;
  // Edit with no way in hand: every one of them waits for the change that is running.
  const [idle, setIdle] = useState(false);
  const inEdit = grouped && (mode !== null || styling !== null || listing !== null || screening !== null || idle);
  const showMap = map?.on === true && !inEdit;
  // Saved data (DataView.tsx) stands in place of the app, which stays loaded behind it.
  const keeps = useKeepsData(draft.app?.html);
  const [seeing, setSeeing] = useState(false);
  const showData = seeing && keeps && !inEdit && !showMap;
  // Pointing, editing, comparing, the map and the data take the place of the test.
  const showTest = Boolean(test && draft.app) && testing && !inEdit && !mode && !showCompare && !showMap && !showData;
  useEffect(() => { if (testing && !showTest) setTesting(false); }, [testing, showTest]);
  /** Takes up one way to change the app by hand, or none; each turns the others off. */
  const take = (way: "point" | "words" | "style" | "fields" | "screens" | null) => {
    if (way !== "fields" && way !== "screens" && unkept.current) { setNudge((n) => n + 1); return; }
    if (way !== "fields") setListing(null);
    if (way !== "screens") setScreening(null);
    setComparing(false);
    setIdle(false);
    setSeeing(false);
    if (map?.on) map.onToggle(false);
    if (way !== "style") setStyling(null);
    if (point && point.on !== (way === "point")) point.onToggle(way === "point");
    if (words && words.on !== (way === "words")) words.onToggle(way === "words");
  };
  const startEdit = () => {
    if (point) take("point");
    else if (words && !words.busy) take("words");
    else { take(null); setIdle(true); }
  };
  const openStyle = (e: { currentTarget: EventTarget | null }) => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    take("style");
    setStyling({ x: Math.max(8, Math.min(r.left, window.innerWidth - LOOK_WIDTH - 8)), y: r.bottom + 4 });
  };
  const closeStyle = () => { if (grouped) startEdit(); else setStyling(null); };
  const openFields = (table?: string) => { if (screening && unkept.current) { setNudge((n) => n + 1); return; } take("fields"); setNudge(0); setListing(table ? { table } : {}); };
  const closeFields = () => { unkept.current = false; setListing(null); startEdit(); };
  const openScreens = (to: ScreensAt) => {
    if (listing && unkept.current) { setNudge((n) => n + 1); return; }
    if (!screening) fromEdit.current = inEdit;
    take("screens");
    setNudge(0);
    setScreening({ ...to });
  };
  // Back to what the person was doing: trying the app, or editing it.
  const closeScreens = () => { unkept.current = false; if (fromEdit.current) { setScreening(null); startEdit(); } else take(null); };
  const askedScreens = useRef(screens?.open?.key ?? 0);
  useEffect(() => { if (screens?.open && screens.open.key !== askedScreens.current) { askedScreens.current = screens.open.key; openScreens(screens.open); } }, [screens?.open?.key]);
  const asked = useRef(fields?.open?.key ?? 0);
  useEffect(() => { if (fields?.open && fields.open.key !== asked.current) { asked.current = fields.open.key; openFields(fields.open.table); } }, [fields?.open?.key]);
  const toggleCompare = () => { const on = !showCompare; take(null); setComparing(on); };
  // Once the change is done, the way that was waiting is taken up.
  useEffect(() => { if (idle && words && !words.busy) take("words"); }, [idle, words?.busy]);
  // Pointing and editing text listen for Esc themselves (App.tsx, and the frame); Edit with nothing in hand listens here.
  useEffect(() => {
    if (!idle) return;
    const off = (e: KeyboardEvent) => { if (e.key === "Escape") setIdle(false); };
    window.addEventListener("keydown", off);
    return () => window.removeEventListener("keydown", off);
  }, [idle]);
  // Your own data (Labs): from the person's press until the app reads something it did not then, or it is changed by hand or
  // compared, which tell Builder what is on the page. The stage is one app's, so another app or a restart starts with samples.
  const [pressed, setPressed] = useState<readonly string[] | null>(null);
  const own = pressed && real?.ids.every((id) => pressed.includes(id)) && !mode && !styling && !idle && !showCompare ? real : undefined;
  useEffect(() => { if (pressed && !own) setPressed(null); }, [pressed, own]);
  const ownRef = useRef(own);
  ownRef.current = own;
  const handRef = useRef(null as unknown as ReturnType<typeof useHand>);
  const toolsRef = useRef<HTMLFieldSetElement>(null);
  const pointRef = useRef(point);
  pointRef.current = point;
  const wordsRef = useRef(words);
  wordsRef.current = words;
  const whereRef = useRef(where);
  whereRef.current = where;
  const watchRef = useRef(watch);
  watchRef.current = watch;
  const viewsRef = useRef(views);
  viewsRef.current = views;
  const openScreen = useRef("");
  const reopening = useRef(false);
  // Show where it changed: each shown version's parts, by data and page, and which page the frame last loaded.
  const marks = useRef(new Map<string, Mark[]>());
  const shownHtml = useRef<string | undefined>(undefined);
  const shownData = useRef(data);
  const htmlNow = draft.app?.html;
  const htmlNowRef = useRef(htmlNow);
  htmlNowRef.current = htmlNow;
  const dataRef = useRef(data);
  dataRef.current = data;
  const toured = useRef(where?.tour?.key ?? 0);
  const walking = useRef(0);
  // Parts moved, copied, taken out or added by hand make another page: the stage runs that one until it is a version (ui/HandPanel.tsx).
  const [arranged, setArranged] = useState<string | null>(null);
  const shown = useMemo(() => (arranged !== null && draft.app ? { ...draft, app: { ...draft.app, html: arranged } } : draft), [draft, arranged]);
  const p = usePreview(shown, theme, true, true, 0, data === "sample" ? sample : undefined, point || words || look || where || watch || pointAt || views || answers || real || keeps ? {
    seat: data,
    ...(keptTrial ? { trial: keptTrial } : {}),
    ...(own ? { real: own } : {}),
    noted: Boolean(real),
    ...(answers ? { answer: answers } : {}),
    point: Boolean(point),
    hand: Boolean(point && byHand),
    words: Boolean(words),
    look: Boolean(look),
    where: Boolean(where),
    watch: Boolean(watch),
    pointAt: Boolean(pointAt),
    views: Boolean(views),
    onEvent: (e) => {
      if (e.type === "views") {
        const got = readViews(e);
        if (!got) return;
        // With the person's own data on it, a screen may be called by it: only names the page itself has written out go on.
        if (ownRef.current && !got.names.every((n) => htmlNowRef.current?.includes(n))) return;
        // A reload opens the app at its first screen; the one the person was on is opened again (`loaded`), so it is not forgotten.
        if (!reopening.current) openScreen.current = got.names[got.at] ?? "";
        setTabNames(got);
        viewsRef.current?.onViews(got);
        return;
      }
      if (e.type === "watch-leave") {
        const w = watchRef.current;
        const id = w ? readLeave(e, w.claims) : null;
        if (w && id) w.onLeave(id);
        return;
      }
      if (e.type === "marks") {
        const got = readMarks(e);
        if (!got || shownHtml.current === undefined) return;
        const m = marks.current;
        const k = `${shownData.current}|${shownHtml.current}`;
        m.delete(k);
        m.set(k, got);
        while (m.size > MARKS_KEPT) m.delete(m.keys().next().value as string);
        return;
      }
      if (e.type === "toured") {
        const got = readToured(e);
        if (got && walking.current) whereRef.current?.onToured(walking.current, got);
        return;
      }
      if (e.type === "words-off") { wordsRef.current?.onToggle(false); return; }
      if (e.type === "retext") {
        const got = readRetext(e);
        if (got) wordsRef.current?.onRetext(got);
        return;
      }
      const now = pointRef.current;
      if (!now) return;
      if (e.type === "point-off") { if (handRef.current.part) handRef.current.close(); else now.onToggle(false); return; }
      if (e.type === "hand-key") { const way = e.way; if (way === "up" || way === "down" || way === "remove") handRef.current.key(way); return; }
      if (e.type === "located") { now.onLocated?.(sought.current, readLocated(e)); return; }
      const got = readPointed(e);
      if (got && e.add !== true && handRef.current.pick(e.part, got)) return;
      if (got) now.onPointed(got, e.add === true);
    },
  } : undefined);
  const [tabNames, setTabNames] = useState<{ names: readonly string[]; at: number }>({ names: [], at: 0 });
  const hand = useHand({ html: draft.app?.html, hand: point ? byHand : undefined, screens: tabNames.names, screen: tabNames.names[tabNames.at] ?? "", command: p.command, onPage: setArranged });
  handRef.current = hand;
  // Another way to edit, trying the app or the map: the part in hand is let go, and what was changed is kept.
  useEffect(() => { if (!point?.on && hand.part) hand.close(); }, [point?.on]);
  useStageSize(p.frame, width);
  const tester = useTestFix({ html: kept.app?.html ?? "", kv: data === "sample" ? sample : undefined, open: showTest, host: own || trial !== null ? undefined : test, frame: p.frame });
  const toggleTest = () => { if (!showTest) take(null); setTesting(!showTest); };
  useLayoutEffect(() => { if (want.current) { openScreen.current = want.current; want.current = ""; } reopening.current = openScreen.current !== ""; }, [p.doc]);
  useEffect(() => { if (views?.open) p.command("view", { name: views.open.name }); }, [views?.open?.key]);
  const on = point?.on === true;
  // The parts by the chat box have a number; the one in hand has a ring of its own. One that is not found yet has neither.
  const pins = point?.pins ?? [], paths = pins.map((x) => (x.seek ? "" : x.path));
  const inHand = hand.paths.find((x) => !paths.includes(x));
  const pathKey = `${paths.join("\n")}\n${inHand ?? ""}`;
  // Those in the list are looked for in every version that is shown: a change may have moved them.
  const sought = useRef<readonly Pointed[]>([]);
  const seek = () => {
    const list = pins.filter((x) => x.said);
    sought.current = list;
    if (list.length) p.command("locate", { parts: list.map(({ path, kind, text }) => ({ path, kind, text })) });
  };
  useEffect(seek, [pins.filter((x) => x.seek).map((x) => x.path).join("\n"), p.command]);
  // The frame forgets everything on a reload, so the pointer's state is sent again on every load as well as on every change.
  const sync = () => {
    const sendWords = () => { if (words) p.command("words", { on: editing, wait: words.busy === true }); };
    // The one that is on goes last: turning the other off also puts the app's own pointer back.
    if (!editing) sendWords();
    if (point) {
      p.command("point", { on });
      p.command("pins", { paths, ...(inHand ? { own: inHand } : {}) });
    }
    if (editing) sendWords();
  };
  useEffect(sync, [on, editing, words?.busy, pathKey, p.command]);
  useEffect(() => {
    if (!point?.open) return;
    take("point");
    p.command("point", { on: true });
    p.command("pick", { path: point.open.path, key: true });
  }, [point?.open?.key]);
  const glowed = useRef(point?.glow?.key ?? 0);
  // A walk is sent once the version on show is the current one; the frame starts it when its page has settled.
  const walk = () => {
    const t = whereRef.current?.tour;
    if (!t || t.key === toured.current || shownHtml.current !== htmlNowRef.current) return;
    toured.current = t.key;
    const before = marks.current.get(`${dataRef.current}|${t.before}`);
    if (!before) return;
    walking.current = t.key;
    p.command("tour", { before });
  };
  useEffect(walk, [where?.tour?.key, p.command]);
  // Watch it work: the places are drawn on the version on show only once it is the current one, so the receipts of a kept
  // change land on the new page, not on the old one just before it reloads.
  const watchKey = watch ? `${watch.phase}|${JSON.stringify(watch.claims)}` : "";
  const sendWatch = () => {
    const w = watchRef.current;
    if (!w || shownHtml.current !== htmlNowRef.current) return;
    p.command("watch", w.claims.length ? { phase: w.phase, claims: w.claims.map((c) => ({ ...c })) } : { phase: "off", claims: [] });
  };
  useEffect(sendWatch, [watchKey, p.command]);
  // Point at the part: outline the part a note is about, or take the outline away; sent again on every load, which forgets it.
  const pointAtRef = useRef(pointAt);
  pointAtRef.current = pointAt;
  const pointing = useRef<string | null>(null);
  const sendPointAt = (always = false) => {
    const pa = pointAtRef.current;
    if (!pa) return;
    if (!always && pa.words === pointing.current) return;
    pointing.current = pa.words;
    if (always && pa.words === null) return;
    p.command(POINT_AT, { ...pointAtMessage(pa.words, { smooth: motionLevel() === "full" && !frameHidden(), accent: themeAccent() }) });
  };
  useEffect(() => sendPointAt(), [pointAt?.words, p.command]);
  const loaded = () => {
    p.loaded();
    shownHtml.current = htmlNowRef.current;
    shownData.current = dataRef.current;
    if (reopening.current) { reopening.current = false; p.command("view", { name: openScreen.current }); }
    sync();
    seek();
    hand.sync();
    walk();
    sendWatch();
    sendPointAt(true);
    const g = pointRef.current?.glow;
    if (g && g.key !== glowed.current) {
      glowed.current = g.key;
      p.command("glow", { paths: [...g.paths] });
    }
  };
  const modes = (
    <Segmented<StageMode> label="Try your app or edit it" value={showData ? "data" : showMap ? "map" : inEdit ? "edit" : "try"}
      onChange={(v) => {
        if (v === "map") { if (!showMap) { take(null); map?.onToggle(true); } }
        else if (v === "data") { if (!showData) { take(null); setPressed(null); setSeeing(!unkept.current); } }
        else if (v === "edit") { if (!inEdit) startEdit(); }
        else take(null);
      }}
      items={[{ value: "try", label: "Try it" }, ...(grouped ? [{ value: "edit" as const, label: "Edit" }] : []), ...(map ? [{ value: "map" as const, label: "Map" }] : []), ...(keeps ? [{ value: "data" as const, label: "Data" }] : [])]} />
  );
  const editTools = (
    <fieldset class="bd-stage-tools" ref={toolsRef}>
      <legend class="sr-only">Ways to edit</legend>
      {point && (
        <Button size="sm" kind="ghost" icon="cursor" pressed={on} onClick={() => take("point")} title={byHand ? "Press any part of your app and change its words, look or behavior." : "Press a part of your app, then say what to change."}>Select a part</Button>
      )}
      {words && (
        <Button size="sm" kind="ghost" icon="edit" pressed={editing} disabled={words.busy && !editing} onClick={() => take("words")}
          title={words.busy && !editing ? WAITS : "Press any words in your app and type over them."}>Edit text</Button>
      )}
      {look && styles && (
        <Button size="sm" kind="ghost" icon="sliders" haspopup="dialog" expanded={Boolean(styling)} disabled={look.busy && !styling} onClick={openStyle}
          title={look.busy && !styling ? WAITS : "Try another colour and typeface on your app."}>Style</Button>
      )}
      {fields && (
        <Button size="sm" kind="ghost" icon="list" pressed={listing !== null} disabled={fields.busy && !listing} onClick={() => { if (!listing) openFields(); }}
          title={fields.busy && !listing ? WAITS : "Add, rename or hide what your app keeps."}>Fields</Button>
      )}
      {screens && (
        <Button size="sm" kind="ghost" icon="layers" pressed={screening !== null} disabled={screens.busy && !screening} onClick={() => { if (!screening) openScreens({}); }}
          title={screens.busy && !screening ? WAITS : "Add, change, move or remove the screens of your app."}>Screens</Button>
      )}
    </fieldset>
  );
  return (
    <section class="bd-stage" aria-label="Your app" data-pointing={on ? "true" : undefined} data-editing={editing ? "true" : undefined}>
      {!slots && <div class="bd-stage-bar">
        {grouped ? modes : (
          <>
          {point && (
            <Button size="sm" kind={on ? "primary" : undefined} icon="cursor" pressed={on} onClick={() => take(on ? null : "point")}
              title={on ? "Stop pointing (Esc)" : "Point at a part of your app to change it. Shift adds another."}>
              Point
            </Button>
          )}
          {words && (
            <Button size="sm" kind={editing ? "primary" : undefined} icon="edit" pressed={editing} disabled={words.busy && !editing}
              onClick={() => take(editing ? null : "words")}
              title={words.busy && !editing ? WAITS : editing ? "Stop editing text (Esc)" : "Click any text in your app and type over it. Enter keeps it."}>
              Edit text
            </Button>
          )}
          {look && styles && (
            <Button size="sm" icon="sliders" haspopup="dialog" expanded={Boolean(styling)} disabled={look.busy && !styling}
              onClick={(e) => { if (styling) setStyling(null); else openStyle(e); }}
              title={look.busy && !styling ? WAITS : "Try another accent colour and typeface on your app."}>
              Style
            </Button>
          )}
          </>
        )}
        {/* Edit swaps what only matters while trying (the data, Compare, Reload) for the ways to change the app. */}
        {inEdit && editTools}
        {(!inEdit || beside?.panel) && beside?.toggle}
        {!inEdit && (
          <Segmented kind="choice" label="Data" value={data} onChange={onData}
            items={[{ value: "empty", label: "Empty" }, { value: "sample", label: dataName }]} />
        )}
        {compare && before && !inEdit && (
          <Button size="sm" icon="split" pressed={showCompare} onClick={toggleCompare}
            title={showCompare ? "Stop comparing (Esc)" : "See this version beside the one before the last change."}>
            Compare
          </Button>
        )}
        <span class="grow" />
        {/* The size label and the switch it describes stay on one row; on a narrow pane the label steps aside (styles.css). */}
        {!showTest && <span class="bd-stage-device">
          <span class="bd-stage-size muted small num" aria-live="polite">{width === "wide" ? "" : STAGE_SIZE[width]}</span>
          <Segmented<StageWidth> kind="choice" label="Device size" value={width} onChange={onWidth}
            items={[{ value: "phone", label: "Phone" }, { value: "tablet", label: "Tablet" }, { value: "wide", label: "Wide" }]} />
        </span>}
        {test && !inEdit && <TestButton count={tester.count} on={showTest} onToggle={toggleTest} />}
        {!inEdit && <IconButton icon="refresh" label="Reload the app" onClick={p.reload} />}
      </div>}
      {slots?.mode && createPortal(grouped || map || keeps ? modes : null, slots.mode)}
      {slots?.tools && createPortal(inEdit ? editTools : showMap || showData ? null : (
        <StageTools dataName={dataName} data={data} onData={onData} width={width} toggle={beside?.toggle} onWidth={onWidth}
          {...(test ? { test: <TestButton count={tester.count} on={showTest} onToggle={toggleTest} /> } : {})} testing={showTest}
          {...(compare && before ? { comparing: showCompare, onCompare: toggleCompare } : {})} onReload={p.reload} narrow={slots.narrow} />
      ), slots.tools)}
      {styling && look && draft.app && (
        <LookPanel html={draft.app.html} x={styling.x} y={styling.y}
          show={(vars, font) => p.command("look", { vars, ...(font ? { font } : {}) })}
          onKeep={look.onKeep} onClose={closeStyle} busy={look.busy === true} />
      )}
      {busy}
      {showTest && kept.app && (
        <TestView tester={tester} html={kept.app.html} {...(data === "sample" && sample ? { kv: sample } : {})} theme={theme} name={kept.name || kept.app.header.name} onClose={() => setTesting(false)} />
      )}
      {showMap && map?.node}
      {showData && draft.app && (
        <DataStage html={draft.app.html} name={draft.name.trim() || draft.app.header.name} place={`${draft.projectId ?? draft.id}|${data}`} tried={p.data} onTry={() => setSeeing(false)}
          {...(saved ? { saved } : {})} {...(data === "empty" ? { sample: { name: dataName === "With sample data" ? "Fill it with sample data" : dataName, run: () => onData("sample") } } : {})} />
      )}
      {/* While the test, the map or the data shows, the live app stays loaded behind it, so going back keeps its state. */}
      <div class={`bd-stage-view${width === "wide" ? "" : ` ${width}`}`} hidden={showTest || showMap || showData}>
        {/* Opaque origin, scripts and the app's dialogs only: the app cannot reach Builder or the real Mini. */}
        <iframe key={p.real ? "own" : "sample"} ref={p.frame} title="Your app" sandbox={p.real ? LOCKED_SANDBOX : previewSandbox(draft)} srcDoc={p.doc} class="bd-stage-frame" onLoad={loaded} />
        {showCompare && before && (
          <CompareLayer before={before} theme={theme} kv={data === "sample" ? sample : undefined} sandbox={previewSandbox(draft)}
            onClose={() => setComparing(false)} />
        )}
        {!showCompare && !listing && !screening && beside?.panel}
        {hand.part && on && !showCompare && (
          <HandPanel hand={hand} frame={p.frame} listed={pins} {...(fields ? { onFields: () => openFields() } : {})} {...(look && styles && !look.busy ? { onStyle: () => openStyle({ currentTarget: toolsRef.current }) } : {})} />
        )}
        {listing && fields && (
          <FieldsPanel fields={fields} {...(listing.table ? { table: listing.table } : {})} nudge={nudge} show={setTrial} dirty={(is) => { unkept.current = is; }} onClose={closeFields} {...(data === "sample" && sample ? { sample } : {})}
            // The page with the changes stays on until it is the kept one, so the app is not drawn twice.
            onKeep={(html, ask) => { void fields.onKeep(html, ask).finally(() => setTrial(null)); }} />
        )}
        {screening && screens && (
          <ScreenPanel screens={screens} start={screening} nudge={nudge} show={(html, name) => { if (name) want.current = name; setTrial(html); }} look={(name) => p.command("view", { name })}
            dirty={(is) => { unkept.current = is; }} onClose={closeScreens} {...(fields ? { onFields: openFields } : {})}
            onKeep={(html, ask) => { void screens.onKeep(html, ask).finally(() => setTrial(null)); }} />
        )}
      </div>
      {real && !inEdit && !showTest && !showMap && !showData && !showCompare && (
        <RealData on={own !== undefined} apps={real.apps} onToggle={() => {
          if (own) { setPressed(null); return; }
          keepFramesHere(document);
          setPressed(real.ids);
        }} />
      )}
      {inEdit
        ? <EditHint way={listing || screening ? "fields" : styling ? "style" : hand.part ? "hand" : mode} picked={pins.some((x) => !x.said)} waiting={[...(words?.busy ? ["Edit text"] : []), ...(styles && look?.busy ? ["Style"] : [])]} />
        : on && <p class="bd-point-hint" role="status">Click a part of your app to talk about it. Shift adds another; Esc stops.</p>}
      {inEdit && byHand && !hand.part && draft.app && !listing && !screening && (
        <HandMade html={draft.app.html} busy={byHand.busy} onBack={(html, name) => { if (kept.app) void byHand.onKeep(kept.app.html, html, `Put back ${name}`, "Took back what was changed by hand."); }} />
      )}
      {p.putIn && !inEdit && !on && !showTest && !p.real && !showData && <p class="bd-point-hint" role="status">{p.data.kept === "kept" ? "What you add here is only for trying the app. It stays here until you start over, under Data." : "What you add here is only for trying the app. It isn't kept."}</p>}
      {data === "sample" && sample && Object.keys(sample).length === 0 && (
        <p class="muted small" role="status">The app saved nothing in its test run, so there is no sample data yet.</p>
      )}
      {p.errors.length > 0 && (
        <div class="pv-err" role="alert"><Icon name="warn" size={13} /><div>{p.errors.map((e, i) => <p key={i}>{e}</p>)}</div></div>
      )}
      {p.toast && <div class="pv-toast" role="status"><Icon name="info" size={13} />{p.toast}<IconButton icon="x" label="Dismiss message" size={12} onClick={p.clearToast} /></div>}
    </section>
  );
}

const VIEW_MENU_WIDTH = 230;

/** App first: how the app is tried, in the row under it. The two sizes used most are here; the rest is in the View menu. */
function StageTools({ dataName, data, onData, width, onWidth, test, testing = false, comparing, onCompare, onReload, toggle, narrow = false }: {
  dataName: string; data: StageData; onData: (d: StageData) => void; width: StageWidth; onWidth: (w: StageWidth) => void; test?: ComponentChildren; testing?: boolean;
  comparing?: boolean; onCompare?: () => void; onReload: () => void; toggle?: ComponentChildren; narrow?: boolean;
}) {
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const pick = (act: () => void) => () => { setMenu(null); act(); };
  // The window is about a phone's width already, so a size is offered only to leave one picked in a wider window.
  const widths = narrow && width === "wide" ? [] : (["wide", "tablet", "phone"] as const);
  return (
    <div class="bd-stage-under">
      {toggle}
      {test}
      {comparing && <Button size="sm" icon="split" pressed onClick={onCompare} title="Stop comparing (Esc)">Compare</Button>}
      {/* The test has its own sizes, and copies of its own. */}
      {!testing && <Button size="sm" icon="sliders" haspopup="menu" expanded={Boolean(menu)} title={narrow ? "Sample data, compare and reload" : "Size, sample data, compare and reload"}
        onClick={(e) => {
          const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
          setMenu(menu ? null : { x: Math.max(8, r.right - VIEW_MENU_WIDTH), y: narrow ? r.bottom + 4 : r.top - 6 });
        }}>View{width !== "wide" ? `: ${WIDTH_WORD[width]}` : data === "sample" ? `: ${dataName.replace(/^With /, "")}` : ""}</Button>}
      {menu && (
        <Popover x={menu.x} y={menu.y} up={!narrow} width={VIEW_MENU_WIDTH} label="View" onClose={() => setMenu(null)}>
          {widths.map((w) => (
            <MenuItem key={w} icon={WIDTH_ICON[w]} check={width === w} onClick={pick(() => onWidth(w))}>{WIDTH_WORD[w]}</MenuItem>
          ))}
          {widths.length > 0 && <MenuSep />}
          <MenuItem icon="db" check={data === "sample"} onClick={pick(() => onData(data === "sample" ? "empty" : "sample"))}>{dataName}</MenuItem>
          {onCompare && <MenuItem icon="split" check={comparing === true} onClick={pick(onCompare)}>Compare versions</MenuItem>}
          <MenuItem icon="refresh" onClick={pick(onReload)}>Reload the app</MenuItem>
        </Popover>
      )}
    </div>
  );
}
const WIDTH_WORD: Record<StageWidth, string> = { wide: "Full width", tablet: "Tablet", phone: "Phone" };
const WIDTH_ICON: Record<StageWidth, string> = { wide: "laptop", tablet: "tablet", phone: "mobile" };

/** Why a way to edit is not to be had right now. */
const WAITS = "Wait for the change that is running.";

/** Edit's one line under the app: what to do now, and what waits while a change runs. The keys are left out where there are none. */
function EditHint({ way, picked, waiting }: { way: "point" | "words" | "style" | "fields" | "hand" | null; picked: boolean; waiting: readonly string[] }) {
  const held = waiting.length > 0 ? `${waiting.join(" and ")} ${waiting.length > 1 ? "wait" : "waits"} until this change is done.` : "";
  const [now, keys] = way === "hand" ? ["Your app changes as you go. Done keeps it as a version.", ""] : held && way !== "point" ? ["", ""]
    : way === "point" ? (picked ? ["Now pick a quick change by the chat box, or type what should change.", ""] : ["Press a part of your app to change it.", held ? "" : "Shift adds another. Esc goes back to Try it."])
    : way === "words" ? ["Press any words in your app and type over them.", "Enter keeps them. Esc goes back to Try it."]
    : way === "fields" ? ["Your app changes as you go. Keep saves all of it.", ""]
    : ["Your app shows each choice straight away. Keep saves it.", ""];
  return <p class="bd-point-hint" role="status">{now}{keys && <span class="bd-hint-keys"> {keys}</span>}{now && held ? " " : ""}{held}</p>;
}

interface Manifest {
  widgets?: WidgetDef[];
  actions?: { id: string; handler: string; title: string }[];
  topbar?: { activities?: any[] };
}
type Run = (action: string, input?: unknown) => Promise<RunResult>;

function CommandStage({ manifest, run, view }: { manifest: Manifest; run: Run; view: boolean }) {
  const a = manifest.actions?.find((x) => x.handler === "ui");
  const [res, setRes] = useState<RunResult | null>(null);
  const [busy, setBusy] = useState(false);
  if (!a) return <p class="muted pad">No command yet.</p>;
  const go = async () => { setBusy(true); setRes(await run(a.id, { title: "Email signature" })); setBusy(false); };
  return (
    <div class="stage pad">
      <div class="palette" role="group" aria-label="Command bar">
        <div class="pal-in"><Icon name="search" size={14} /><span class="muted">Type a command</span></div>
        <ListRow icon="zap" title={a.title} meta={<><span class="mono">{a.id}</span> <kbd class="kbd">{formatShortcut("Enter")}</kbd></>} onClick={go} disabled={busy || !view} aria-label={`Run ${a.title}`} />
      </div>
      {!view && <p class="muted">The command runs in the main view, which is off.</p>}
      {res && (res.ok ? <p class="ok" role="status"><Icon name="check" size={13} /> {JSON.stringify(res.output)}</p> : <p class="danger" role="alert">{res.error?.message}</p>)}
      <p class="muted small">Actions with a title appear in the palette. This one runs inside the open view, where the clipboard is.</p>
    </div>
  );
}

function AlertStage({ manifest, run, up, setUp }: { manifest: Manifest; run: Run; up: boolean; setUp: (v: boolean) => void }) {
  const act = manifest.topbar?.activities?.[0];
  const [res, setRes] = useState<RunResult | null>(null);
  const bg = (manifest as any).background?.triggers?.find((t: any) => t.on === "schedule" || t.on === "startup");
  if (!act) return <p class="muted pad">No alert yet. Turn on the background check.</p>;
  const failed = res && !res.ok;
  const go = async () => setRes(await run(bg?.action ?? manifest.actions?.[0]?.id ?? ""));
  return (
    <div class="stage pad">
      <div class="topband" role="group" aria-label="Top bar">
        <span class="muted small">Top bar</span>
        {failed ? (
          <span class={`alert ${act.compact?.tint ?? "warn"}`} role="status"><Icon name={act.compact?.icon ?? "warn"} size={13} />{act.compact?.text ?? act.title}</span>
        ) : <span class="muted small">Nothing to report</span>}
      </div>
      <div class="row-gap">
        <button type="button" class="btn sm" onClick={go}>Run {bg?.action ?? "the check"}</button>
        <button type="button" class="btn sm ghost" onClick={() => setUp(!up)}>{up ? "Make endpoints fail" : "Make endpoints work"}</button>
      </div>
      {res && <p class={failed ? "danger" : "ok"} role="status">{failed ? res.error?.message : "The check passed, so there is no alert."}</p>}
      {failed && act.expanded?.body && <p class="muted">{act.expanded.body}</p>}
      <p class="muted small">The alert starts when the app's own schedule ends in an error, at most once a minute.</p>
    </div>
  );
}

function SkillStage({ md }: { md: string }) {
  const name = skillName(md);
  return (
    <div class="stage pad">
      <div class="skill">
        <div class="sk-h"><Icon name="wand" size={14} /><b>/{name || "skill"}</b></div>
        <pre class="mono small">{md}</pre>
      </div>
      <p class="muted small">The agent sees the name and first line, and reads the rest when it uses the skill. A skill is guidance only: the agent still asks before every action.</p>
    </div>
  );
}


/**
 * Before and now: the version before the last change, laid over the live app and cut at a line. Left of the line is before,
 * right of it is now. Drag anywhere on the app (or use the arrow keys on the line) to move it; neither app takes clicks while
 * comparing. The earlier version runs in its own copy of the same sandbox, with the same start data and no channel back.
 */
export function CompareLayer({ before, theme, kv, sandbox, onClose, words }: {
  before: Before; theme: "light" | "dark"; kv?: Record<string, string>; sandbox: string; onClose?: () => void;
  /** What the two sides are called, when they are not the app before and after its last change. The keyboard then stays where it is. */
  words?: { before: string; after: string };
}) {
  const [x, setX] = useState(50);
  const box = useRef<HTMLDivElement>(null);
  const line = useRef<HTMLDivElement>(null), earlier = useRef<HTMLIFrameElement>(null);
  const { glide, stop } = useCompareGlide(earlier, line);
  /** A press that puts the line somewhere else: it travels there. */
  const slide = (to: number) => { glide(x, to); setX(to); };
  const doc = useMemo(() => buildAppDoc(before.html, { theme, textScale: textScaleNow(), motion: motionNow(), ...(kv ? { kv } : {}) }), [before.html, theme, kv]);
  useEffect(() => {
    // Escape, or Compare pressed again, gives the keyboard back to the button that opened it.
    const opener = document.activeElement;
    if (!words) line.current?.focus({ preventScroll: true });
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") onClose?.(); };
    window.addEventListener("keydown", esc);
    return () => {
      window.removeEventListener("keydown", esc);
      if (box.current?.contains(document.activeElement) && opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true });
    };
  }, []);
  const at = (clientX: number) => {
    const r = box.current?.getBoundingClientRect();
    stop();
    if (r && r.width > 0) setX(clampSplit(((clientX - r.left) / r.width) * 100));
  };
  const down = (e: PointerEvent) => {
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
    at(e.clientX);
  };
  const move = (e: PointerEvent) => { if (e.buttons & 1) at(e.clientX); };
  const key = (e: KeyboardEvent) => {
    const next = splitKey(x, e.key, e.shiftKey);
    if (next === null) return;
    e.preventDefault();
    stop();
    setX(next);
  };
  const label = words?.before ?? beforeLabel(before), laid = useRef(false);
  return (
    <div class="bd-compare">
      <div class="bd-compare-box" ref={box}>
        <iframe ref={earlier} title={words ? words.before : "Your app before the last change"} sandbox={sandbox} srcDoc={doc} class="bd-stage-frame bd-compare-before" tabIndex={-1}
          // The earlier version is laid over the app from its edge, once there is something of it to see.
          onLoad={(e) => { drawFrame(e.currentTarget); if (!laid.current) { laid.current = true; glide(0, x); } }}
          style={{ clipPath: `inset(0 ${100 - x}% 0 0)` }} />
        {/* The whole app is the handle while comparing, so neither copy is pressed by a stray click. */}
        <div class="bd-compare-surface" onPointerDown={down} onPointerMove={move} aria-hidden="true" />
        <div class="bd-compare-line" ref={line} role="slider" tabIndex={0} aria-label={words ? `${words.before} and ${words.after}` : "Before and now"}
          aria-valuemin={0} aria-valuemax={100} aria-valuenow={x} aria-valuetext={words ? `${x}% ${words.before}` : `${x}% before`}
          style={{ left: `${x}%` }} onKeyDown={key} onPointerDown={down} onPointerMove={move} />
        <div class="bd-compare-tags">
          <button type="button" class="bd-compare-tag" onClick={() => slide(100)} title={words ? `Show all of ${words.before}` : "Show all of the version before"}>{label}</button>
          <button type="button" class="bd-compare-tag" onClick={() => slide(0)} title={words ? `Show all of ${words.after}` : "Show all of the app as it is now"}>{words?.after ?? "Now"}</button>
        </div>
      </div>
    </div>
  );
}

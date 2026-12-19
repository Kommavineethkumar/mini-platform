import { deriveCaps } from "../core/app/permissions";
import type { ComponentChildren } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Chip, frameHidden, Icon, IconButton, ListRow, MenuItem, motionLevel, Popover, Segmented, Tabs } from "@mini/kit";
import { readPointed, type Pointed } from "../core/point";
import { beforeLabel, clampSplit, splitKey, type Before } from "../core/compare";
import { readRetext, type Retext } from "../core/words";
import { type Claim, readLeave, type WatchPhase } from "../core/watchWork";
import { type Mark, readMarks, readToured, type Toured } from "../core/whereChanged";
import { POINT_AT, pointAtMessage } from "../core/pointAt";
import type { Look } from "../core/look";
import type { PreviewAnswer } from "../core/app/reach";
import { LOOK_WIDTH, LookPanel } from "./LookPanel";
import { AllSizes } from "./AllSizes";

/** The "Edit" menu on the stage bar, when it holds two or more ways to change the app by hand. */
const EDIT_MENU_WIDTH = 260;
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
        <Segmented label="Theme" value={theme} onChange={onTheme} items={[{ value: "light", label: "Light" }, { value: "dark", label: "Dark" }]} />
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
          <Segmented label="Mock endpoint" value={endpointUp ? "up" : "down"} onChange={(v) => setEndpointUp(v === "up")} items={[{ value: "up", label: "Up" }, { value: "down", label: "Down" }]} />
        </div>
      )}
      {p.errors.length > 0 && (
        <div class="pv-err" role="alert"><Icon name="warn" size={13} /><div>{p.errors.map((e, i) => <p key={i}>{e}</p>)}</div></div>
      )}
      {p.toast && <div class="pv-toast" role="status"><Icon name="info" size={13} />{p.toast}<IconButton icon="x" label="Dismiss message" size={12} onClick={p.clearToast} /></div>}

      <details class="calls" open>
        <summary>Pretend SDK calls <span class="muted num">{p.calls.length}</span></summary>
        {p.calls.length === 0 ? <p class="muted small pad">Nothing yet. Use the preview and the calls it makes show up here, with the permission each one needs.</p> : (
          <ol class="log" aria-label="Calls the preview made">
            {p.calls.slice(-12).map((c) => (
              <li key={c.n} class={c.kind}>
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
  /** Shown over the app while a change to it runs (BuildProgress.tsx StageBusy). */
  busy?: ComponentChildren;
  /** Point at your app (Labs `labsPointAt`). Absent: no Point button and no pointer in the frame. */
  point?: StagePoint;
  /**
   * Before and now (Labs `labsCompare`). Absent: no Compare button. `before` is the version the last change replaced, or null
   * when there is none yet (the button then says so instead of comparing).
   */
  compare?: { before: Before | null };
  /** Change the words (Labs `labsWords`). Absent: no Edit text button and no editor in the frame. */
  words?: StageWords;
  /** Quick style (Labs `labsLook`). Absent: no Style button and nothing in the frame to show a style with. */
  look?: StageLook;
  /**
   * Every size at once (Labs `labsAllSizes`). Absent: the Device size switch has no All. `onFix` puts a change request in the
   * chat box when a size does not fit.
   */
  sizes?: { onFix?: (ask: string) => void };
  /**
   * Answers the app's `mini.ask` in the preview with Builder's own model (core/app/reach.ts). Absent: the call fails in the
   * preview with a plain message. Only used when the app's kept permissions include the AI model, which the person allowed.
   */
  answer?: PreviewAnswer;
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
  /** Places to light once, after the next reload. A new `key` asks again. */
  glow?: { key: number; paths: readonly string[] };
}

/**
 * The working screen's stage (build plan §2): the html app, live, under a toolbar of four controls: the data, the device size
 * with a label of its width, and Reload. It has no theme switch (the app follows Mini's), no tabs and no call log: an html app
 * talks to no pretend SDK.
 */
export function AppStage({ draft, theme, data, onData, width, onWidth, sample, busy, point, compare, words, look, sizes, answer, where, watch, pointAt, beside }: AppStageProps) {
  // Answered only while the app as it stands uses the model (which the person allowed when that was added), not by what its header remembers.
  const answers = answer && draft.app && deriveCaps(draft.app.html, [], []).caps.includes("model") ? answer : undefined;
  const [comparing, setComparing] = useState(false);
  const compareOpener = useRef<HTMLButtonElement | null>(null);
  const [allSizes, setAllSizes] = useState(false);
  const [styling, setStyling] = useState<{ x: number; y: number } | null>(null);
  const before = compare?.before ?? null;
  const canCompare = before !== null;
  const showCompare = comparing && canCompare;
  // Losing the lab or undoing to the first version ends the session. Restoring it must not refocus the slider.
  useEffect(() => { if (!canCompare) setComparing(false); }, [canCompare]);
  const editing = words?.on === true;
  // Two or more ways to change the app by hand (Point, Edit text, Style) share one "Edit" button with a menu, so the bar
  // stays short; while one of them is on, the button names it and a press stops it.
  const grouped = [point, words, look && draft.app].filter(Boolean).length >= 2;
  const [menuAt, setMenuAt] = useState<{ x: number; y: number } | null>(null);
  const mode: "point" | "words" | null = point?.on ? "point" : editing ? "words" : null;
  // Pointing, editing text and comparing work on the one live app, so starting any of them goes back to one size.
  const canShowAll = Boolean(sizes) && !mode && !showCompare;
  const showAll = canShowAll && allSizes;
  useEffect(() => { if (!canShowAll) setAllSizes(false); }, [canShowAll]);
  const toggleCompare = (e: MouseEvent) => {
    if (!showCompare && e.currentTarget instanceof HTMLButtonElement) compareOpener.current = e.currentTarget;
    if (!showCompare && point?.on) point.onToggle(false);
    if (!showCompare && editing) words?.onToggle(false);
    setComparing(!showCompare);
  };
  const pointRef = useRef(point);
  pointRef.current = point;
  const wordsRef = useRef(words);
  wordsRef.current = words;
  const whereRef = useRef(where);
  whereRef.current = where;
  const watchRef = useRef(watch);
  watchRef.current = watch;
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
    const p = usePreview(draft, theme, true, true, 0, data === "sample" ? sample : undefined, point || words || look || where || watch || pointAt || answers ? {
    ...(answers ? { answer: answers } : {}),
    point: Boolean(point),
    words: Boolean(words),
    look: Boolean(look),
    where: Boolean(where),
    watch: Boolean(watch),
    pointAt: Boolean(pointAt),
    onEvent: (e) => {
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
      if (e.type === "point-off") { now.onToggle(false); return; }
      const got = readPointed(e);
      if (got) now.onPointed(got, e.add === true);
    },
  } : undefined);
  const on = point?.on === true;
  const paths = (point?.pins ?? []).map((x) => x.path);
  const pathKey = paths.join("\n");
  // The frame forgets everything on a reload, so the pointer's state is sent again on every load as well as on every change.
  const sync = () => {
    if (words) p.command("words", { on: editing });
    if (!point) return;
    p.command("point", { on });
    p.command("pins", { paths });
  };
  useEffect(sync, [on, editing, pathKey, p.command]);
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
    sync();
    walk();
    sendWatch();
    sendPointAt(true);
    const g = pointRef.current?.glow;
    if (g && g.key !== glowed.current) {
      glowed.current = g.key;
      p.command("glow", { paths: [...g.paths] });
    }
  };
  return (
    <section class="bd-stage" aria-label="Your app" data-pointing={on ? "true" : undefined} data-editing={editing ? "true" : undefined}>
      <div class="bd-stage-bar">
        {grouped ? (
          <Button size="sm" kind={mode ? "primary" : undefined} icon={mode === "point" ? "cursor" : "edit"} pressed={Boolean(mode)}
            haspopup={mode ? undefined : "menu"} expanded={mode ? undefined : Boolean(menuAt)}
            onClick={(e) => {
              if (mode === "point") { point?.onToggle(false); return; }
              if (mode === "words") { words?.onToggle(false); return; }
              if (styling) { setStyling(null); return; }
              if (menuAt) { setMenuAt(null); return; }
              const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
              setMenuAt({ x: Math.max(8, Math.min(r.left, window.innerWidth - EDIT_MENU_WIDTH - 8)), y: r.bottom + 4 });
            }}
            title={mode === "point" ? "Stop pointing (Esc)" : mode === "words" ? "Stop editing text (Esc)" : "Change your app by hand: point at a part, edit its text or try another style."}>
            {mode === "point" ? "Pointing" : mode === "words" ? "Editing text" : "Edit"}
          </Button>
        ) : (
          <>
          {point && (
            <Button size="sm" kind={on ? "primary" : undefined} icon="cursor" pressed={on} onClick={() => { if (!on) { setComparing(false); words?.onToggle(false); } point.onToggle(!on); }}
              title={on ? "Stop pointing (Esc)" : "Point at a part of your app to change it. Shift adds another."}>
              Point
            </Button>
          )}
          {words && (
            <Button size="sm" kind={editing ? "primary" : undefined} icon="edit" pressed={editing} disabled={words.busy && !editing}
              onClick={() => { if (!editing) { setComparing(false); point?.onToggle(false); } words.onToggle(!editing); }}
              title={words.busy && !editing ? "Wait for the change that is running." : editing ? "Stop editing text (Esc)" : "Click any text in your app and type over it. Enter keeps it."}>
              Edit text
            </Button>
          )}
          {look && draft.app && (
            <Button size="sm" icon="sliders" haspopup="dialog" expanded={Boolean(styling)} disabled={look.busy && !styling}
              onClick={(e) => {
                if (styling) { setStyling(null); return; }
                setComparing(false); point?.onToggle(false); words?.onToggle(false);
                const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
                setStyling({ x: Math.max(8, Math.min(r.left, window.innerWidth - LOOK_WIDTH - 8)), y: r.bottom + 4 });
              }}
              title={look.busy && !styling ? "Wait for the change that is running." : "Try another accent colour and typeface on your app."}>
              Style
            </Button>
          )}
          </>
        )}
        {compare && (
          <Button size="sm" kind={showCompare ? "primary" : undefined} icon="split" pressed={showCompare} disabled={!before}
            onClick={toggleCompare}
            title={!before ? "Nothing to compare yet: make a change first." : showCompare ? "Stop comparing (Esc)" : "See this version beside the one before the last change."}>
            Compare
          </Button>
        )}
        {beside?.toggle}
        <Segmented label="Data" value={data} onChange={onData}
          items={[{ value: "empty", label: "Empty" }, { value: "sample", label: "With sample data" }]} />
        <span class="grow" />
        {/* The size label and the switch it describes stay on one row; on a narrow pane the label steps aside (styles.css). */}
        <span class="bd-stage-device">
          <span class="bd-stage-size muted small num" aria-live="polite">{showAll ? "Three sizes" : STAGE_SIZE[width]}</span>
          <Segmented<StageWidth | "all"> label="Device size" value={showAll ? "all" : width}
            onChange={(v) => {
              if (v === "all") { if (canShowAll) { setStyling(null); setAllSizes(true); } return; }
              setAllSizes(false);
              onWidth(v);
            }}
            items={[{ value: "phone", label: "Phone" }, { value: "tablet", label: "Tablet" }, { value: "wide", label: "Wide" },
              ...(sizes ? [{ value: "all" as const, label: "All" }] : [])]} />
        </span>
        <IconButton icon="refresh" label="Reload the app" onClick={p.reload} />
      </div>
      {menuAt && grouped && (
        <Popover x={menuAt.x} y={menuAt.y} width={EDIT_MENU_WIDTH} label="Edit" onClose={() => setMenuAt(null)}>
          {point && (
            <MenuItem icon="cursor" sub="Shift adds another" onClick={() => {
              setMenuAt(null); setComparing(false); words?.onToggle(false); point.onToggle(true);
            }}>Point at a part</MenuItem>
          )}
          {words && (
            <MenuItem icon="edit" sub="Enter keeps it" disabled={words.busy} onClick={() => {
              setMenuAt(null); setComparing(false); point?.onToggle(false); words.onToggle(true);
            }}>Edit text</MenuItem>
          )}
          {look && draft.app && (
            <MenuItem icon="sliders" sub="Accent colour and type" disabled={look.busy} onClick={() => {
              const at = { x: Math.max(8, Math.min(menuAt.x, window.innerWidth - LOOK_WIDTH - 8)), y: menuAt.y };
              setMenuAt(null); setComparing(false); point?.onToggle(false); words?.onToggle(false); setStyling(at);
            }}>Style</MenuItem>
          )}
        </Popover>
      )}
      {styling && look && draft.app && (
        <LookPanel html={draft.app.html} x={styling.x} y={styling.y}
          show={(vars, font) => p.command("look", { vars, ...(font ? { font } : {}) })}
          onKeep={look.onKeep} onClose={() => setStyling(null)} />
      )}
      {busy}
      {showAll && draft.app && (
        <AllSizes html={draft.app.html} theme={theme} kv={data === "sample" ? sample : undefined} sandbox={previewSandbox(draft)}
          onPick={(w) => { setAllSizes(false); onWidth(w); }} {...(sizes?.onFix ? { onFix: sizes.onFix } : {})} />
      )}
      {/* While every size shows, the live app stays loaded behind them, so going back to one size keeps its state. */}
      <div class={`bd-stage-view${width === "wide" ? "" : ` ${width}`}`} hidden={showAll}>
        {/* Opaque origin, scripts and the app's dialogs only: the app cannot reach Builder or the real Mini. */}
        <iframe ref={p.frame} title="Your app" sandbox={previewSandbox(draft)} srcDoc={p.doc} class="bd-stage-frame" onLoad={loaded} />
        {showCompare && before && (
          <CompareLayer before={before} theme={theme} kv={data === "sample" ? sample : undefined} sandbox={previewSandbox(draft)}
            onClose={(restoreFocus) => {
              setComparing(false);
              const opener = compareOpener.current;
              if (restoreFocus && opener?.isConnected && !opener.disabled) opener.focus({ preventScroll: true });
            }} />
        )}
        {!showCompare && beside?.panel}
      </div>
      {on && <p class="bd-point-hint" role="status">Click a part of your app to talk about it. Shift adds another; Esc stops.</p>}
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
      <div class="palette" role="group" aria-label="Command palette">
        <div class="pal-in"><Icon name="search" size={14} /><span class="muted">Type a command</span></div>
        <ListRow icon="zap" title={a.title} meta={<><span class="mono">{a.id}</span> <kbd class="kbd">↵</kbd></>} onClick={go} disabled={busy || !view} aria-label={`Run ${a.title}`} />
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
function CompareLayer({ before, theme, kv, sandbox, onClose }: {
  before: Before; theme: "light" | "dark"; kv?: Record<string, string>; sandbox: string; onClose: (restoreFocus: boolean) => void;
}) {
  const [x, setX] = useState(50);
  const box = useRef<HTMLDivElement>(null);
  const line = useRef<HTMLDivElement>(null);
  const doc = useMemo(() => buildAppDoc(before.html, { theme, ...(kv ? { kv } : {}) }), [before.html, theme, kv]);
  useEffect(() => {
    line.current?.focus({ preventScroll: true });
    const esc = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      // Return focus only if closing Compare removes the control that owns it.
      const layer = box.current;
      onClose(!!layer?.contains(layer.ownerDocument.activeElement));
    };
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, []);
  const at = (clientX: number) => {
    const r = box.current?.getBoundingClientRect();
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
    setX(next);
  };
  const label = beforeLabel(before);
  return (
    <div class="bd-compare">
      <div class="bd-compare-box" ref={box}>
        <iframe title="Your app before the last change" sandbox={sandbox} srcDoc={doc} class="bd-stage-frame bd-compare-before" tabIndex={-1}
          style={{ clipPath: `inset(0 ${100 - x}% 0 0)` }} />
        {/* The whole app is the handle while comparing, so neither copy is pressed by a stray click. */}
        <div class="bd-compare-surface" onPointerDown={down} onPointerMove={move} aria-hidden="true" />
        <div class="bd-compare-line" ref={line} role="slider" tabIndex={0} aria-label="Before and now"
          aria-valuemin={0} aria-valuemax={100} aria-valuenow={x} aria-valuetext={`${x}% before`}
          style={{ left: `${x}%` }} onKeyDown={key} onPointerDown={down} onPointerMove={move} />
        <div class="bd-compare-tags">
          <button type="button" class="bd-compare-tag" onClick={() => setX(100)} title="Show all of the version before">{label}</button>
          <button type="button" class="bd-compare-tag" onClick={() => setX(0)} title="Show all of the app as it is now">Now</button>
        </div>
      </div>
    </div>
  );
}

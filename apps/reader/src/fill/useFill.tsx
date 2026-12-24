// Fill in a PDF (Labs, the Reader's `labsFillPdf`), the small part every Reader loads: the switch, whether something was typed into
// this PDF before, and starting and stopping. The rest (FillMode.tsx) is fetched on the first "Fill in…". Off, nothing is read.
import type { ComponentChildren } from "preact";
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { Button } from "@mini/kit";
import type { Prefs, Rotation } from "../core";
import { fingerprint } from "../filePlace";
import { lazyPanel } from "../lazyPanel";
import type { ReaderSession } from "../session";
import type { PageScrollerHandle } from "../view/PageScroller";
import type { PageBox } from "../view/layout";
import { keepKey } from "./keepKey";
import type { KeepAt, KeepKv } from "./store";
import "./offer.css";

const FillMode = lazyPanel(() => import("./FillMode").then((m) => m.FillMode));

/** What the mode gives the App while it runs. */
export interface FillLayer {
  over(box: PageBox, rotation: Rotation, label: string): ComponentChildren;
  /** Puts the tool or the picked thing away; false when there is none. */
  escape(): boolean;
  typed(): boolean;
}
export interface FillDeps {
  session: ReaderSession;
  s: { generation: number; status: string; path: string; name: string; rotation: Rotation };
  view: "page" | "reflow";
  /** The view the person has chosen, put back when filling in ends. */
  chosen: Prefs["view"];
  setView(view: Prefs["view"]): void;
  /** Another panel is beside the pages; `close` puts it away. */
  others: { open: boolean; close(): void };
  presenting: boolean;
  narrow: boolean;
  pages: { current: PageScrollerHandle | null };
  label(page: number): string;
  observe(page: number): void;
  focusPage(): void;
  say(text: string): void;
  tell(text: string): void;
  problem(text: string): void;
}
export interface FillApi {
  /** The row in More; null while the switch is off, or while filling in. */
  row: { label: string; run(): void } | null;
  /** Pages are drawn without what is in their boxes, which the layer over them shows. */
  on: boolean;
  layer: FillLayer | null;
  /** The panel, or a word that something was started here. */
  ui: ComponentChildren;
  escape(): boolean;
  /** Something was typed that printing the open PDF would leave out. */
  typed(): boolean;
}

const switchOn = (settings: unknown): boolean => !!settings && typeof settings === "object" && (settings as Record<string, unknown>).labsFillPdf === true;
const settingsNow = (): unknown => { try { return mini.settings; } catch { return undefined; } };
function useSwitch(): boolean {
  const [on, setOn] = useState(() => switchOn(settingsNow()));
  useEffect(() => {
    let off: unknown;
    try { off = mini.on("settings", (v) => setOn(switchOn(v))); } catch { return undefined; }
    return typeof off === "function" ? () => { (off as () => void)(); } : undefined;
  }, []);
  return on;
}
/** Stored for this PDF: something was typed or put on it. */
const started = (raw: unknown): boolean => {
  const d = raw as { v?: unknown; values?: unknown; items?: unknown } | null | undefined;
  const any = (o: unknown) => !!o && typeof o === "object" && Object.values(o).some((e) => (e as { v?: unknown } | null)?.v != null);
  return d?.v === 1 && (any(d.values) || any(d.items));
};

export function useFill(d: FillDeps): FillApi {
  const lab = useSwitch(), last = useRef(d);
  last.current = d;
  const { generation, status, path } = d.s, ready = lab && status === "ready";
  const [mode, setMode] = useState<{ generation: number; chosen: Prefs["view"]; seen: boolean } | null>(null);
  const [layer, setLayer] = useState<FillLayer | null>(null);
  const [kept, setKept] = useState<{ generation: number; at: KeepAt | null; started: boolean; told: boolean } | null>(null);
  const on = ready && mode?.generation === generation, known = kept?.generation === generation ? kept : null;

  // Where this PDF's typing is kept, and whether there is some. Read once for each PDF, and only with the switch on.
  useEffect(() => {
    if (!ready) return;
    let live = true;
    void (async () => {
      let at: KeepAt | null = null, has = false;
      try {
        const kv = mini.kv as unknown as KeepKv | undefined, workspace = mini.context?.workspace, bytes = path ? null : last.current.session.wholeBytes();
        const hash = path ? "" : bytes ? await fingerprint(bytes) : "";
        if (kv && workspace && (path || hash)) at = { kv, workspace, key: keepKey(workspace, path ? { path } : { hash }) };
        if (at) has = started(await at.kv.get(at.key, workspace));
      } catch (e) { console.warn("reader: whether this PDF was being filled in could not be read", e); }
      if (live) setKept({ generation, at, started: has, told: false });
    })();
    return () => { live = false; };
  }, [ready, generation, path]);

  const stop = useCallback((why?: string) => {
    const now = last.current, was = modeRef.current;
    if (!was) return;
    const typed = layerRef.current?.typed() ?? false;
    modeRef.current = null;
    setMode(null);
    setLayer(null);
    setKept((k) => (k && k.generation === was.generation ? { ...k, started: typed, told: true } : k));
    if (now.view === "page" && now.chosen !== was.chosen && now.s.generation === was.generation) now.setView(was.chosen);
    if (typed) now.tell(`${why ? `${why} ` : ""}What you typed is kept on this device.`);
    if (!why) now.focusPage();
  }, []);
  const modeRef = useRef(mode), layerRef = useRef(layer);
  modeRef.current = mode;
  layerRef.current = layer;
  const start = () => {
    const now = last.current;
    now.others.close();
    setMode({ generation: now.s.generation, chosen: now.chosen, seen: false });
    if (now.view !== "page") now.setView("page");
  };
  // Another PDF, the switch turned off, another panel, or the reading view (which has no places to type in) ends it.
  useEffect(() => { if (mode && !on) { modeRef.current = null; setMode(null); setLayer(null); } }, [mode, on]);
  useEffect(() => { if (on && d.others.open) stop("Filling in stopped."); }, [d.others.open]);
  useEffect(() => {
    if (!on || !mode) return;
    if (d.view === "page") { if (!mode.seen) setMode({ ...mode, seen: true }); } else if (mode.seen) stop("Filling in stopped: it works on the pages.");
  }, [on, mode, d.view]);

  const label = known?.started ? "Go on filling in…" : "Fill in…";
  const offer = ready && !on && known?.started && !known.told && !d.presenting;
  return {
    row: ready && !on ? { label, run: start } : null,
    on: on && layer !== null, layer: on ? layer : null,
    escape: () => (on && layerRef.current?.escape()) || false,
    typed: () => (on && layerRef.current?.typed()) || false,
    ui: on && known ? (
      <FillMode key={generation} session={d.session} s={d.s} keep={known.at} narrow={d.narrow} quiet={d.presenting} pages={d.pages} label={d.label} observe={d.observe}
        focusPage={d.focusPage} say={d.say} tell={d.tell} onApi={setLayer} onStop={stop}
        onLoadFailed={() => { stop(); last.current.problem("Couldn’t open filling in. Your PDF is still open."); }} />
    ) : offer ? (
      <div class="notice fill-offer" role="status">
        <span>You started filling this in.</span>
        <Button size="sm" onClick={start}>Go on</Button>
        <Button size="sm" kind="ghost" onClick={() => { setKept((k) => (k ? { ...k, told: true } : k)); d.focusPage(); }}>Not now</Button>
      </div>
    ) : null,
  };
}

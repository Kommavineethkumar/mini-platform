// App styles for the App (docs/design/builder-styles.md): the place's styles read once and again when the place changes, the
// window that keeps them, the vibe check of the open app, and which style a new app is made in.
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import type { ComponentChildren } from "preact";
import type { VibeResult } from "@mini/types/vibe";
import { applyStyle, readStyle } from "../core/app/look";
import type { HostModel } from "../core/app/model";
import type { Draft } from "../core/types";
import { fixAsk, vibeCheck } from "../core/vibe/check";
import { ALONE, myBots, type PlaceHost, type PlaceNow, readHere, saveHere } from "../core/vibe/place";
import { chosenOf, type HouseStyle, madeIn, namedIn, restyled, STANDARD } from "../core/vibe/styles";
import { askModel, modelRefusal } from "../core/modelAsk";
import { StylePick, StylesDialog, VibeDialog } from "./Styles";

export interface StylesHost {
  styles?: PlaceHost;
  onTeam?: (f: () => void) => () => void;
  model?: HostModel | null;
}

export interface StylesUi {
  /** The style of an app: the one it was made in where this place has it. Without an app, the one a new app is made in. */
  of(d: Pick<Draft, "app" | "style"> | null | undefined): HouseStyle;
  /** The style of the next app: the one its ask names, else the one chosen on Start. */
  next(ask: string): HouseStyle;
  /** A ready-made page as this place has it. One that nobody chose a style for keeps the look it was drawn with. */
  made(html: string): string;
  /** What Builder keeps in mind of a style with an ask: all of it for a new app, and for one that was made in a style of this place. */
  minded(d: Draft): { name: string; rules: readonly string[] } | undefined;
  /** The button on Start. */
  start: ComponentChildren;
  /** The line over the box of an app. */
  line(d: Draft, onPick: (s: HouseStyle) => void, busy: boolean): ComponentChildren;
  check(d: Draft, onFix: (ask: string) => void): void;
  windows: ComponentChildren;
}

const NAMES = { org: "", workspace: "", project: "" };

export function useStyles(host: StylesHost, label: () => { org?: string; workspace?: string; project?: string } | undefined): StylesUi {
  const [now, setNow] = useState<PlaceNow>(ALONE);
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<string>();
  const [run, setRun] = useState<{ draft: Draft; style: HouseStyle; result: VibeResult | null; onFix: (ask: string) => void } | null>(null);
  const seq = useRef(0), ctl = useRef<AbortController | null>(null);
  const load = useCallback(async () => {
    if (!host.styles) return;
    const n = ++seq.current, next = await readHere(host.styles).catch(() => ALONE);
    if (seq.current === n) setNow(next);
  }, [host.styles]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => host.onTeam?.(() => { setOpen(false); setPicked(undefined); void load(); }), [host.onTeam, load]);
  // What an admin changed meanwhile, before the window shows it.
  useEffect(() => { if (open) void load(); }, [open]);
  useEffect(() => () => ctl.current?.abort(), []);

  const of: StylesUi["of"] = (d) => chosenOf(now.place, (d?.app && readStyle(d.app.html)?.of) || d?.style || picked);
  const check = (d: Draft, onFix: (ask: string) => void) => {
    if (!d.app) return;
    ctl.current?.abort();
    const mine = new AbortController(), style = of(d), model = host.model;
    ctl.current = mine;
    setRun({ draft: d, style, result: null, onFix });
    const ask = async (system: string, user: string, maxTokens: number) => {
      if (!model) throw new Error("no model");
      return askModel(model, system, user, { maxTokens, temperature: 0, signal: mine.signal });
    };
    void (async () => {
      const no = model ? await modelRefusal(model) : "Your model is not set up yet.";
      const got = await vibeCheck({ name: d.name, html: d.app?.html ?? "" }, style, no ? null : ask);
      if (!mine.signal.aborted) setRun((r) => r && { ...r, result: no && got.verdict === "unchecked" ? { ...got, reason: `${no} The rules were not checked.` } : got });
    })();
  };
  const minded: StylesUi["minded"] = (d) => {
    const s = d.app ? now.place.styles.find((x) => x.id === readStyle(d.app?.html ?? "")?.of) : of(d);
    // Mini standard is what Builder is taught anyway.
    return s?.rules.length && s !== STANDARD ? { name: s.name, rules: s.rules } : undefined;
  };
  const closeCheck = () => { ctl.current?.abort(); setRun(null); };
  const names = { ...NAMES, ...(host.styles?.where() ? label() : {}) };
  return {
    of, check, minded,
    next: (ask) => namedIn(now.place, ask) ?? of(null),
    made: (html) => { const s = of(null); return s === STANDARD ? html : applyStyle(html, restyled(readStyle(html), s)); },
    start: host.styles ? <StylePick now={now} value={chosenOf(now.place, picked)} onPick={(s) => setPicked(s.id)} onManage={() => setOpen(true)} /> : null,
    line: (d, onPick, busy) => (host.styles && d.app && readStyle(d.app.html) ? <StylePick line now={now} value={madeIn(now.place, readStyle(d.app.html)?.of)} disabled={busy} onPick={onPick} onManage={() => setOpen(true)} /> : null),
    windows: (
      <>
        {open && host.styles && <StylesDialog now={now} names={names} onClose={() => setOpen(false)} bots={() => myBots(host.styles as PlaceHost)}
          onSave={async (level, change) => { await saveHere(host.styles as PlaceHost, level, change); await load(); }} />}
        {run && <VibeDialog name={run.draft.name} style={run.style} result={run.result} onClose={closeCheck} onAgain={() => check(run.draft, run.onFix)}
          {...(run.result ? { onFix: () => { const ask = fixAsk(run.result as VibeResult); closeCheck(); run.onFix(ask); } } : {})} />}
      </>
    ),
  };
}

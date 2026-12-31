// App styles for the App (docs/design/builder-styles.md): the place's styles read once and again when the place changes, the
// window that keeps them, the vibe check of the open app, and which style a new app is made in.
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import type { ComponentChildren } from "preact";
import { ToastStack } from "@mini/kit";
import { countLine, type VibeResult } from "@mini/types/vibe";
import { applyStyle, readStyle } from "../core/app/look";
import type { HostModel } from "../core/app/model";
import type { Draft } from "../core/types";
import { vibeCheck } from "../core/vibe/check";
import { canFix } from "../core/vibe/fix";
import { ALONE, myBots, type PlaceHost, type PlaceNow, readHere, saveHere } from "../core/vibe/place";
import { chosenOf, type HouseStyle, madeIn, namedIn, restyled, STANDARD } from "../core/vibe/styles";
import { askModel, modelRefusal } from "../core/modelAsk";
import { StylePick, StylesDialog, VibeButton, VibeDialog } from "./Styles";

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
  /** The button beside Share: the last check of this version, or a new one. */
  button(d: Draft): ComponentChildren;
  /** Runs the check in its window. `fix`: what it finds is put right at once, for a press elsewhere that asked for that. */
  check(d: Draft, how?: { fix?: boolean }): void;
  /** Checks a version that was just put right, without a window over the app, and says how it came out. */
  again(d: Draft): void;
  windows: ComponentChildren;
}

const NAMES = { org: "", workspace: "", project: "" };

/** Puts right what a check found in the open app: App makes the change, then calls `again`. */
export type PutRight = (style: HouseStyle, found: VibeResult) => void;

export function useStyles(host: StylesHost, label: () => { org?: string; workspace?: string; project?: string } | undefined, putRight: { current: PutRight }, busy: boolean): StylesUi {
  const [now, setNow] = useState<PlaceNow>(ALONE);
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<string>();
  const [run, setRun] = useState<{ draft: Draft; style: HouseStyle; result: VibeResult | null } | null>(null);
  // The last answer, and the version and style that it is of. Without a window: `quiet` while it is read, `told` once it is.
  const [last, setLast] = useState<{ of: string; result: VibeResult } | null>(null);
  const [quiet, setQuiet] = useState<string | null>(null);
  const [told, setTold] = useState<{ draft: Draft; result: VibeResult } | null>(null);
  const here = useRef<PlaceNow>(ALONE);
  const seq = useRef(0), ctl = useRef<AbortController | null>(null);
  const load = useCallback(async () => {
    if (!host.styles) return;
    const n = ++seq.current, next = await readHere(host.styles).catch(() => ALONE);
    if (seq.current !== n) return;
    here.current = next;
    setNow(next);
  }, [host.styles]);
  const manage = () => { setOpen(true); if (here.current.unread) void load(); };
  // The first reading. A check waits for it: held against another place's style, it would say the wrong thing, and a fix would do it.
  const first = useRef<Promise<void>>(Promise.resolve());
  useEffect(() => { first.current = load(); }, [load]);
  useEffect(() => host.onTeam?.(() => { setOpen(false); setPicked(undefined); first.current = load(); }), [host.onTeam, load]);
  // What an admin changed meanwhile, before the window shows it.
  useEffect(() => { if (open) void load(); }, [open]);
  useEffect(() => () => ctl.current?.abort(), []);

  const of: StylesUi["of"] = (d) => chosenOf(here.current.place, (d?.app && readStyle(d.app.html)?.of) || d?.style || picked);
  const versionOf = (d: Draft) => JSON.stringify([d.projectId, d.app?.turns[d.app.head]?.sha, of(d)]);
  /** One at a time: a new check, and closing its window, end the one before. */
  const begin = (): AbortController => { ctl.current?.abort(); ctl.current = new AbortController(); return ctl.current; };
  const read = async (d: Draft, style: HouseStyle, mine: AbortController): Promise<VibeResult | null> => {
    // Without the place's styles there is nothing to hold it against, and Mini's own would be the wrong ones.
    const { stale, place } = here.current, model = host.model, version = versionOf(d);
    if (stale && !place.styles.length) return mine.signal.aborted ? null : { verdict: "unchecked", style, items: [], reason: "The styles of this workspace can't be read now. Try again when its Portal can be reached." };
    const ask = async (system: string, user: string, maxTokens: number) => {
      if (!model) throw new Error("no model");
      return askModel(model, system, user, { maxTokens, temperature: 0, signal: mine.signal });
    };
    const no = model ? await modelRefusal(model) : "Your model is not set up yet.";
    const got = await vibeCheck({ name: d.name, html: d.app?.html ?? "" }, style, no ? null : ask);
    if (mine.signal.aborted) return null;
    const result = no && got.verdict === "unchecked" ? { ...got, reason: `${no} The rules were not checked.` } : got;
    setLast({ of: version, result });
    return result;
  };
  const check: StylesUi["check"] = (d, how) => {
    if (!d.app) return;
    setTold(null); setQuiet(null);
    setRun({ draft: d, style: of(d), result: null });
    const mine = begin();
    void (async () => {
      await first.current;
      if (mine.signal.aborted) return;
      const style = of(d);
      setRun((r) => r && { ...r, style });
      const result = await read(d, style, mine);
      if (!result) return;
      if (how?.fix && canFix(result)) { setRun(null); putRight.current(style, result); }
      else setRun((r) => r && { ...r, result });
      if (!here.current.stale) void load(); // what an admin asks for now, for the line under the answer
    })();
  };
  const again: StylesUi["again"] = (d) => {
    if (!d.app) return;
    const version = versionOf(d);
    setTold(null); setQuiet(version);
    void read(d, of(d), begin()).then((result) => {
      if (!result) return;
      setQuiet((q) => (q === version ? null : q));
      setTold({ draft: d, result });
    });
  };
  const minded: StylesUi["minded"] = (d) => {
    const s = d.app ? now.place.styles.find((x) => x.id === readStyle(d.app?.html ?? "")?.of) : of(d);
    // Mini standard is what Builder is taught anyway.
    return s?.rules.length && s !== STANDARD ? { name: s.name, rules: s.rules } : undefined;
  };
  const closeCheck = () => { ctl.current?.abort(); setRun(null); };
  const button: StylesUi["button"] = (d) => {
    const version = versionOf(d), here = last?.of === version ? last.result : null;
    return <VibeButton now={quiet === version ? { state: "checking" } : here ? { state: "done", result: here } : { state: "none" }}
      onClick={() => { if (here) { setTold(null); setRun({ draft: d, style: of(d), result: here }); } else check(d); }} />;
  };
  const names = { ...NAMES, ...(host.styles?.where() ? label() : {}) };
  return {
    of, check, again, button, minded,
    next: (ask) => namedIn(now.place, ask) ?? of(null),
    made: (html) => { const s = of(null); return s === STANDARD ? html : applyStyle(html, restyled(readStyle(html), s)); },
    start: host.styles ? <StylePick now={now} value={chosenOf(now.place, picked)} onPick={(s) => setPicked(s.id)} onManage={manage} /> : null,
    line: (d, onPick, busy) => (host.styles && d.app && readStyle(d.app.html) ? <StylePick line now={now} value={madeIn(now.place, readStyle(d.app.html)?.of)} disabled={busy} onPick={onPick} onManage={manage} /> : null),
    windows: (
      <>
        {open && host.styles && <StylesDialog now={now} names={names} onClose={() => setOpen(false)} bots={() => myBots(host.styles as PlaceHost)}
          onSave={async (level, change) => { await saveHere(host.styles as PlaceHost, level, change); await load(); }} />}
        {run && <VibeDialog name={run.draft.name} style={run.style} result={run.result} onClose={closeCheck} onAgain={() => check(run.draft)}
          {...(now.place.check.mustPass ? { mustPass: names.project || names.workspace || names.org || "this workspace" } : {})}
          {...(busy /* one change at a time */ ? {} : { onFix: () => { const { style, result } = run; closeCheck(); if (result) putRight.current(style, result); } })} />}
        {told && !run && <ToastStack label="Vibe check" items={[{
          id: "vibe", icon: told.result.verdict === "clear" ? "check" : "info", text: told.result.verdict === "clear" ? "Fixed. The vibe check is clear" : `The vibe check: ${countLine(told.result)}`, duration: 8000,
          actions: [{ label: "Show", run: () => { setRun({ draft: told.draft, style: of(told.draft), result: told.result }); setTold(null); } }],
        }]} onDismiss={() => setTold(null)} pauseOnHover />}
      </>
    ),
  };
}

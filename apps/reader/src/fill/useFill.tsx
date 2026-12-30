// Fill in and sign (Labs: the Reader's `labsFillSign`), as the Reader's own screen holds it: the menu row, the quiet offer on a PDF
// that is a form, and the bar and page layer while one is filled in. Off, nothing is read and nothing shows; on, everything but
// this is fetched when it is first needed.
import type { ComponentChildren } from "preact";
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { Button, Icon } from "@mini/kit";
import type { Rotation } from "../core";
import { useLabSwitches } from "../labs/settings";
import { lazyPanel } from "../lazyPanel";
import type { DocState, ReaderSession } from "../session";
import type { PageBox } from "../view/layout";
import type { PageScrollerHandle } from "../view/PageScroller";
import type { FillDesk } from "./desk";
import type { Found } from "./open";

const FillUi = lazyPanel(() => import("./FillUi").then((m) => m.FillUi));
const FillPage = lazyPanel(() => import("./FillUi").then((m) => m.FillPage));

export interface FillDeps {
  session: ReaderSession;
  pages: { current: PageScrollerHandle | null };
  say(text: string): void;
  tell(text: string): void;
  problem(text: string): void;
  /** Put focus on the page, where a bar that goes hands it back to. */
  focusPage(): void;
  /** Something else has the foot of the page, or the whole of it. */
  busy: boolean;
}
export interface FillApi {
  /** Filling in: the pages show as pages, and their own drawing of the form's boxes makes way. */
  on: boolean;
  isOn(): boolean;
  /** Begins, or goes on; nothing with the switch off and while filling in. */
  start?: () => void;
  row(close: () => void): ComponentChildren;
  over: ((b: PageBox) => ComponentChildren) | undefined;
  layer: ComponentChildren;
}

/** In a narrow pane a whole page is too small to write on, so it is shown at a size its words can be read at, and only while it is filled in. */
export const readable = <P extends { fit: string; zoom: number }>(on: boolean, width: number, prefs: P): P => (on && width > 0 && width < 560 && prefs.fit !== "actual" ? { ...prefs, fit: "actual", zoom: 0.8 * prefs.zoom } : prefs);

/** How long a PDF is left alone before it is looked at, so turning through files reads nothing. */
const LOOK_MS = 900;

export function useFill(d: FillDeps, s: DocState): FillApi {
  const lab = useLabSwitches().fillSign, ready = s.status === "ready";
  const deps = useRef(d);
  deps.current = d;
  const [held, setHeld] = useState<{ generation: number; desk: FillDesk } | null>(null), live = useRef(held);
  live.current = held;
  const [found, setFound] = useState<(Found & { generation: number }) | null>(null), [opening, setOpening] = useState(false);
  const desk = lab && ready && held?.generation === s.generation ? held.desk : null, deskNow = useRef(desk);
  deskNow.current = desk;

  // Another PDF, or the switch turned off: what was filled in is kept for when this one is opened again.
  useEffect(() => () => { live.current?.desk.close(); setHeld(null); setFound(null); setOpening(false); }, [s.generation, lab]);
  useEffect(() => {
    if (!lab || !ready) return;
    let stop = false;
    const { session } = deps.current, { generation } = session.state;
    const t = setTimeout(() => {
      void import("./open").then((m) => m.lookFor(session, () => stop)).then((f) => { if (!stop && f && !deskNow.current) setFound({ ...f, generation }); }).catch(() => { /* no offer; the menu row still works */ });
    }, LOOK_MS);
    return () => { stop = true; clearTimeout(t); };
  }, [lab, ready, s.generation]);
  // Mini may put the window away without a word: what is typed is in storage by then.
  useEffect(() => {
    if (!desk) return;
    const keep = () => { if (document.hidden) void desk.keep(); };
    document.addEventListener("visibilitychange", keep);
    window.addEventListener("pagehide", keep);
    return () => { document.removeEventListener("visibilitychange", keep); window.removeEventListener("pagehide", keep); };
  }, [desk]);

  const start = useCallback(async () => {
    const { session } = deps.current, { generation } = session.state;
    if (session.state.status !== "ready" || deskNow.current) return;
    setFound(null); setOpening(true);
    try {
      const m = await import("./open");
      const next = await m.openDesk(session, { say: (t) => deps.current.say(t),
        // The last of it may be refused after the PDF is closed, when nothing of it is here any more.
        problem: (t) => deps.current.problem(session.state.generation === generation ? t : "What you filled in last could not be kept on this device."), show: (page, y, x) => { deps.current.pages.current?.scrollToPage(page, { x, y }); session.observe(page); } });
      if (session.state.generation !== generation) return;
      if (typeof next === "string") { deps.current.problem(next); return; }
      setHeld({ generation, desk: next.desk });
      if (next.note) deps.current.tell(next.note);
      deps.current.say("Filling in this form. Tab goes from one place to the next.");
      void next.desk.readOn();
    } catch { if (session.state.generation === generation) deps.current.problem("This form could not be opened for filling in. Your PDF is still open."); }
    finally { if (session.state.generation === generation) setOpening(false); }
  }, []);
  const stop = useCallback(() => { live.current?.desk.close(); setHeld(null); deps.current.focusPage(); }, []);
  const hush = () => { const { session } = deps.current; setFound(null); deps.current.focusPage(); void import("./open").then((m) => m.hush(session)); };
  const { rotation } = s;
  const over = useCallback((b: PageBox) => (desk ? <FillPage key={`fill-${b.page}`} desk={desk} box={b} rotation={rotation as Rotation} /> : null), [desk, rotation]);
  const offer = lab && ready && !desk && !opening && !d.busy && found?.generation === s.generation ? found : null;

  return {
    start: lab && !desk && !opening ? () => void start() : undefined,
    on: !!desk,
    isOn: useCallback(() => !!deskNow.current, []),
    row: (close) => (lab && !desk ? <button type="button" role="menuitem" disabled={opening} onClick={() => { close(); void start(); }}><Icon name="edit" size={14} />{found?.why === "draft" ? "Go on filling this in" : "Fill in and sign"}</button> : null),
    over: desk ? over : undefined,
    layer: desk ? <FillUi desk={desk} session={d.session} page={() => d.session.state.page} onClose={stop} onLoadFailed={() => { stop(); d.problem("This form could not be opened for filling in. Your PDF is still open."); }} />
      : offer ? (
        <div class="fill-offer" role="status" data-mini-region="fill-offer" data-mini-region-label="Fill in this form">
          <Icon name="edit" size={14} /><span>{offer.why === "draft" ? `You started filling this in${offer.when ? ` ${offer.when}` : ""}.` : "This looks like a form."}</span>
          <Button size="sm" onClick={() => void start()}>{offer.why === "draft" ? "Go on" : "Fill in and sign"}</Button>
          <button type="button" class="tool plain" aria-label="Not now" title="Not now" onClick={hush}><Icon name="x" size={12} /></button>
        </div>
      ) : null,
  };
}

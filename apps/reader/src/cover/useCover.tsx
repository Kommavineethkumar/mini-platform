// Cover details in a PDF (Labs: the Reader's `labsCoverPdf`), as the Reader's own screen holds it: the menu row, and the bar, the
// list and the page layer while details are covered. Off, nothing is read and nothing shows; on, everything but this is fetched
// when it is first needed, and nothing is looked at before the person asks.
import type { ComponentChildren } from "preact";
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { Icon } from "@mini/kit";
import type { Rotation } from "../core";
import { useLabSwitches } from "../labs/settings";
import { lazyPanel } from "../lazyPanel";
import type { DocState, ReaderSession } from "../session";
import type { PageBox } from "../view/layout";
import type { PageScrollerHandle } from "../view/PageScroller";
import type { CoverDesk } from "./desk";

const CoverUi = lazyPanel(() => import("./CoverUi").then((m) => m.CoverUi));
const CoverPage = lazyPanel(() => import("./CoverUi").then((m) => m.CoverPage));

export interface CoverDeps {
  session: ReaderSession;
  pages: { current: PageScrollerHandle | null };
  say(text: string): void;
  problem(text: string): void;
  /** Put focus on the page, where a bar that goes hands it back to. */
  focusPage(): void;
  /** Other panels and Find make way: they would lie over the same place. */
  makeWay(): void;
  narrow: boolean;
}
export interface CoverApi {
  on: boolean;
  isOn(): boolean;
  row(close: () => void): ComponentChildren;
  over: ((b: PageBox) => ComponentChildren) | undefined;
  /** `crowded`: another panel is open where the list goes. */
  layer(crowded: boolean): ComponentChildren;
}
const FAILED = "Covering could not be started. Your PDF is still open.";

export function useCover(d: CoverDeps, s: DocState): CoverApi {
  const lab = useLabSwitches().coverPdf, ready = s.status === "ready", deps = useRef(d);
  deps.current = d;
  const [held, setHeld] = useState<{ generation: number; desk: CoverDesk } | null>(null), live = useRef(held), [opening, setOpening] = useState(false);
  live.current = held;
  const desk = lab && ready && held?.generation === s.generation ? held.desk : null, deskNow = useRef(desk);
  deskNow.current = desk;
  // Another PDF, or the switch turned off: what was covered is forgotten.
  useEffect(() => () => { live.current?.desk.close(); setHeld(null); setOpening(false); }, [s.generation, lab]);

  const start = useCallback(async () => {
    const { session } = deps.current, { generation } = session.state, here = () => session.state.generation === generation;
    if (session.state.status !== "ready" || deskNow.current) return;
    setOpening(true);
    try {
      const m = await import("./open"), next = await m.openDesk(session, { say: (t) => deps.current.say(t), show: (page, y, x) => { deps.current.pages.current?.scrollToPage(page, { x, y }); session.observe(page); } });
      if (!here()) return;
      if (typeof next === "string") { deps.current.problem(next); return; }
      deps.current.makeWay();
      setHeld({ generation, desk: next });
      deps.current.say("Covering details. Press a word on the page, or type a name in the list.");
      void next.readAll();
    } catch { if (here()) deps.current.problem(FAILED); }
    finally { if (here()) setOpening(false); }
  }, []);
  const stop = useCallback(() => { live.current?.desk.close(); setHeld(null); deps.current.focusPage(); }, []);
  const { rotation } = s, over = useCallback((b: PageBox) => (desk ? <CoverPage key={`cover-${b.page}`} desk={desk} box={b} rotation={rotation as Rotation} /> : null), [desk, rotation]);
  return {
    on: !!desk,
    isOn: useCallback(() => !!deskNow.current, []),
    row: (close) => (lab && !desk ? <button type="button" role="menuitem" disabled={opening} onClick={() => { close(); void start(); }}><Icon name="eyeoff" size={14} />Cover details…</button> : null),
    over: desk ? over : undefined,
    layer: (crowded) => (desk ? <CoverUi crowded={crowded} desk={desk} session={d.session} page={() => d.session.state.page} narrow={d.narrow} onClose={stop} onLoadFailed={() => { stop(); d.problem(FAILED); }} /> : null),
  };
}

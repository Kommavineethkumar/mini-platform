// The look at a button that was picked in Mini's command bar: every step with what is filled in, what it changes, sends or deletes, and
// what it will still ask. Run has the keyboard, so Return runs it. Its questions and approvals come after, as for any press.
import type { ComponentChildren } from "preact";
import { useEffect, useLayoutEffect, useRef } from "preact/hooks";
import { Button, Dialog, EmptyPanel, Icon, Spinner } from "@mini/kit";
import type { RemoteCtl } from "../../ui/state";
import type { ButtonPage, PageButton } from "../model";
import { isLive, type Runs } from "../runs";
import { Marks, StepRow } from "../share/OpenDialog";
import { EFFECT_WORDS } from "../share/preview";
import { ownView, stepsLine, type OwnView } from "./own";
import type { AskedApi } from "./useAsked";

/** Run takes no press this soon after it came up: a Return meant for what was on screen before does not run a button. */
export const SETTLE_MS = 400;

function useSettled(): (fn: () => void) => () => void {
  const at = useRef(performance.now());
  return (fn) => () => { if (performance.now() - at.current >= SETTLE_MS) fn(); };
}
/** A Return that is still held down from the command bar presses nothing here. */
const notHeld = (e: KeyboardEvent) => { if (e.repeat && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); e.stopPropagation(); } };

type Found = { page: ButtonPage; button: PageButton };
interface Props { ctl: RemoteCtl; ask: AskedApi; runs: Runs; strip: boolean }

export function RunAsk({ ctl, ask, runs, strip }: Props) {
  const { asked, found } = ask;
  if (!asked) return null;
  const Look = strip ? StripLook : DialogLook, waits = !asked.ready || (!!found && !ctl.snapshot.apps.length);
  if (waits) return <Look key={asked.n} ask={ask} state="wait" />;
  if (!found) return <Look key={`${asked.n} gone`} ask={ask} state="gone" />;
  const view = ownView(found.button, ctl.snapshot.apps);
  return <Look key={`${asked.n} ready`} ask={ask} state={isLive(runs.of(found.button.id)) ? "live" : view.problem ? "problem" : "ready"} found={found} view={view} via={ctl.via} />;
}

type State = "wait" | "gone" | "live" | "problem" | "ready";
interface LookProps { ask: AskedApi; state: State; found?: Found; view?: OwnView; via?: RemoteCtl["via"] }
const GONE = { title: "That button is not on your pages now", body: "It was deleted, or its page was. Nothing was run." };

const Tile = ({ b }: { b: PageButton }) => <span class="pg-mini pg-hue" data-tone={b.tone} aria-hidden="true"><Icon name={b.icon} size={14} /></span>;

function DialogLook({ ask, state, found, view, via = "mini" }: LookProps) {
  const settled = useSettled();
  if (state === "wait") return <Dialog title="My buttons" width={480} onClose={ask.close} class="pg-dialog"><p class="pg-lead ra-wait" role="status"><Spinner size={14} /> Looking up your button…</p></Dialog>;
  if (state === "gone" || !found || !view) {
    return (
      <Dialog title="My buttons" width={480} onClose={ask.close} class="pg-dialog" first=".df .btn" footer={<Button kind="primary" onClick={ask.close}>Close</Button>}>
        <EmptyPanel size="compact" icon="dock" announce title={GONE.title} body={GONE.body} />
      </Dialog>
    );
  }
  const { button, page } = found, many = view.steps.length > 1, ready = state === "ready";
  const title: ComponentChildren = <span class="ps-button-name"><Tile b={button} />{button.label}</span>;
  return (
    <div class="ra" onKeyDownCapture={notHeld}>
      <Dialog title={title} label={`Run ${button.label}?`} width={480} onClose={ask.close} class="pg-dialog ra-dialog" first={ready ? ".ra-run" : ".df .btn"}
        sub={state === "live" ? "It is running now. Its steps are on the page behind this." : ready ? `On ${page.name}. Look at what it does, then run it.` : `On ${page.name}. It can't run now.`}
        footer={<><Button kind="ghost" onClick={ask.close}>{ready ? "Cancel" : "Close"}</Button>{ready && <Button kind="primary" icon="play" class="ra-run" onClick={settled(() => ask.run(found))}>Run</Button>}</>}>
        <div class="pg-form">
          {state !== "problem" && view.effects.length > 0 && <Marks effects={view.effects} />}
          {many ? <ol class="ps-steps ra-steps">{view.steps.map((s, i) => <li key={i}><span class="ps-n" aria-hidden="true">{i + 1}</span><StepRow s={s} via={via} marks own /></li>)}</ol> : <div class="ps-steps ra-steps">{view.steps[0] && <StepRow s={view.steps[0]} via={via} own />}</div>}
        </div>
      </Dialog>
    </div>
  );
}

const riskWords = (view: OwnView): string[] => view.effects.flatMap((e) => (e === "none" || e === "changes" ? [] : [EFFECT_WORDS[e]]));
/** What is filled in goes with its step: "Create a note (Text: Milk)". */
const withValues = (view: OwnView) => stepsLine(view.steps.map((s) => ({ title: s.values.length ? `${s.title} (${s.values.map((v) => `${v.title}: ${v.value.replace(/\s+/g, " ")}`).join(", ")})` : s.title })));

/** In the bar under the window, in place of the bar. */
function StripLook({ ask, state, found, view }: LookProps) {
  const settled = useSettled(), run = useRef<HTMLButtonElement>(null), shut = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => { (run.current ?? shut.current)?.focus({ preventScroll: true }); }, [state]);
  // The pane gets the keyboard a moment after it is opened.
  useEffect(() => { const on = () => { const a = document.activeElement; if (!a || a === document.body) (run.current ?? shut.current)?.focus({ preventScroll: true }); }; globalThis.addEventListener("focus", on); return () => globalThis.removeEventListener("focus", on); }, []);
  const ready = state === "ready", b = found?.button, does = view && withValues(view);
  const says = state === "wait" ? "Looking up your button…" : state === "gone" ? GONE.body : state === "live" ? "It is running now." : state === "problem" ? view?.problem : does;
  return (
    <section class="tb sub ra-strip" aria-label={b ? `Run ${b.label}?` : "My buttons"} onKeyDownCapture={notHeld} onKeyDown={(e) => { if (e.key === "Escape") ask.close(); }}>
      <button ref={shut} type="button" class="tb-btn icon close" aria-label="Close" title="Close" onClick={ask.close}><Icon name="x" size={14} /></button>
      {b && <Tile b={b} />}
      <span class="ra-words" role="status"><strong>{b?.label ?? (state === "wait" ? "My buttons" : GONE.title)}</strong><span class="muted" title={does}>{says}</span></span>
      {ready && view!.effects.length > 0 && <span class="ra-marks"><Marks effects={view!.effects.filter((e) => e !== "changes").slice(0, 2)} /></span>}
      {ready && <button type="button" class="tb-btn" onClick={ask.more}>Details</button>}
      {ready && <button ref={run} type="button" class="tb-btn on ra-run" aria-describedby="ra-does" onClick={settled(() => ask.run(found!))}><Icon name="play" size={12} />Run</button>}
      {ready && <span id="ra-does" class="sr-only">{[...riskWords(view!), does].join(". ")}</span>}
    </section>
  );
}

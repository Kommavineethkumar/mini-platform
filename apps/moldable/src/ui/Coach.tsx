// First-run card above the editor: what Moldable is for, one example view to open, and one word in it to change. It never blocks,
// and says the next thing by watching the views that are kept.
import { useEffect, useState } from "preact/hooks";
import { Button } from "@mini/kit";
import { EXAMPLE_TITLE, EXAMPLE_VIEW } from "../core/samples";
import type { Services } from "../services";
import { useFocusAfter } from "./hooks";
import { Room } from "./Room";

interface Props { services: Services; running: boolean; /** A script of the person's own ran to its end. */ ranOwn?: boolean; /** The example is the thing to press, so nothing else on the page leads. */ onLead(leads: boolean): void; onExample(): void; onLoadSample(): void }

/** Not tried, tried, or changed into something of the person's own. */
export function coachStep(tools: readonly { title: string; source: string }[]): "start" | "change" | "own" {
  if (!tools.some((t) => t.title === EXAMPLE_TITLE)) return "start";
  return tools.some((t) => !EXAMPLE_VIEW.includes(t.source.trim())) ? "own" : "change";
}

export function Coach({ services: { session, store }, running, ranOwn = false, onLead, onExample, onLoadSample }: Props) {
  const [dismissed, setDismissed] = useState<boolean | null>(null); // null: not read yet
  const [step, setStep] = useState(() => coachStep(session.listTools()));

  useEffect(() => {
    let live = true;
    store.get<{ dismissed: boolean }>("coach").then((c) => live && setDismissed(!!c?.dismissed)).catch(() => { /* not known: it stays away */ });
    return () => { live = false; };
  }, [store]);
  useEffect(() => session.onToolsChange(() => setStep(coachStep(session.listTools()))), [session]);

  // Somebody whose own script has run knows what Play is for: the first step has done its work, and its room is theirs.
  useEffect(() => {
    if (!ranOwn || dismissed !== false || step !== "start") return;
    setDismissed(true);
    void store.set("coach", { dismissed: true });
  }, [ranOwn, dismissed, step, store]);

  const leads = dismissed === false && step === "start";
  useEffect(() => onLead(leads), [leads]);

  const focusAfter = useFocusAfter();
  // The script under it moves up into the room of a strip that is skipped.
  if (dismissed !== false) return <Room shows="" />;
  const script = (e: MouseEvent) => (e.currentTarget as HTMLElement).closest(".mo-play")?.querySelector<HTMLElement>(".mo-editor-input");
  const dismiss = (e: MouseEvent) => {
    // The card goes with its button: the keyboard goes on to the script below it.
    const next = script(e);
    focusAfter(() => next);
    setDismissed(true); void store.set("coach", { dismissed: true });
  };
  const open = (e: MouseEvent) => { const next = script(e); focusAfter(() => next); onExample(); };
  return (
    <Room shows="steps">
    <aside class="mo-coach" aria-label="Getting started">
      <div role="status">
        <h2 class="mo-coach-t">{step === "start" ? "Look at data with small scripts" : step === "change" ? "That chart is a view. Now make it yours" : "That view is yours"}</h2>
        <p class="mo-note">{step === "start" ? "For people who write a little JavaScript. Run a script and see what comes out as a table, a list or a chart of your own."
          : step === "change" ? <>In the script, change <code>"status"</code> to <code>"customer"</code> and press Run and inspect. The chart follows.</>
            : "It is kept in Tools, and shows as a tab on anything it fits."}</p>
      </div>
      <div class="mo-row-gap">
        {step === "start" && <Button size="sm" kind="primary" icon="play" disabled={running} onClick={open}>Open an example view</Button>}
        {step !== "own" && <Button size="sm" kind="ghost" onClick={(e) => { onLoadSample(); dismiss(e); }}>Load sample notebook</Button>}
        <Button size="sm" kind={step === "own" ? undefined : "ghost"} onClick={dismiss}>{step === "own" ? "Done" : "Skip"}</Button>
      </div>
    </aside>
    </Room>
  );
}

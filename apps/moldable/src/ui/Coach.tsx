// First-run strip above the editor: what Moldable is for, then one step at a time. It never blocks: each step ticks itself by watching what happens in the Playground.
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, Icon } from "@mini/kit";
import type { Services } from "../services";
import { useFocusAfter } from "./hooks";

interface Props { services: Services; /** Successful runs so far, and whether one is in progress. */ ran: number; running: boolean; onAddView(): void; onLoadSample(): void }

export function Coach({ services: { session, store }, ran, running, onAddView, onLoadSample }: Props) {
  const [dismissed, setDismissed] = useState<boolean | null>(null); // null: not read yet
  const [toolAt, setToolAt] = useState<number | null>(null); // `ran` once a tool was added
  const latest = useRef({ ran, running });
  latest.current = { ran, running };

  useEffect(() => {
    let live = true;
    store.get<{ dismissed: boolean }>("coach").then((c) => live && setDismissed(!!c?.dismissed));
    return () => { live = false; };
  }, [store]);

  useEffect(() => {
    let tools = session.listTools().length;
    return session.onToolsChange(() => {
      const before = tools;
      tools = session.listTools().length;
      // A tool added by the run in progress does not count that run as the "again".
      if (tools > before) setToolAt((at) => at ?? latest.current.ran + (latest.current.running ? 1 : 0));
    });
  }, [session]);

  const focusAfter = useFocusAfter();
  if (dismissed !== false) return null;
  const done = [ran >= 1, toolAt !== null, toolAt !== null && ran > toolAt];
  const dismiss = (e: MouseEvent) => {
    // The strip goes with its button: the keyboard goes on to the script below it.
    const script = (e.currentTarget as HTMLElement).closest(".mo-play")?.querySelector<HTMLElement>(".mo-editor-input");
    focusAfter(() => script);
    setDismissed(true); void store.set("coach", { dismissed: true });
  };
  const steps: [string, string | null][] = [
    ["Press Run and inspect. The orders in this script open beside it as a table.", null],
    ["Add a view, a tab of your own for this kind of data, then press Run and inspect.", "Add a view"],
    ["Press Run and inspect again. Your new tab is open.", null],
  ];
  const now = done.indexOf(false);
  return (
    <aside class="mo-coach" aria-label="Getting started">
      <h2 class="mo-coach-t">Look at data with small scripts</h2>
      <p class="mo-note">For people who write a little JavaScript. Run a script and see what comes out as tables, lists and charts.</p>
      <ol>
        {steps.map(([text, action], i) => (
          <li hidden={!done[i] && i !== now} aria-current={now === i ? "step" : undefined} class={done[i] ? "done" : undefined}>
            {done[i] ? <Icon name="check" size={14} /> : <span class="mo-todo" aria-hidden="true" />}
            <span>{text}{done[i] && <span class="mo-sr"> (done)</span>}</span>
            {action && !done[i] && <Button size="sm" onClick={onAddView}>{action}</Button>}
          </li>
        ))}
      </ol>
      {done[2] && <p role="status" class="mo-note">That tab is your tool. Find it in Tools.</p>}
      <div class="mo-row-gap">
        <Button size="sm" kind="ghost" onClick={(e) => { onLoadSample(); dismiss(e); }}>Load sample notebook</Button>
        <Button size="sm" kind="ghost" onClick={dismiss}>{done[2] ? "Done" : "Skip"}</Button>
      </div>
    </aside>
  );
}

// Notes that can't wait (useNowNotes.ts), under the timer while a block runs: who, what, and one press to answer. The timer runs on.
import { Button } from "@mini/kit";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { Note } from "./focusNotes";
import type { NowNotes } from "./useNowNotes";

export function NowNotesView({ now, whenOf, onLost }: { now: NowNotes; whenOf: (iso: string) => string; /** The last one went, and the keyboard with it. */ onLost: () => void }) {
  const id = useId(), { list } = now;
  const [problem, setProblem] = useState(""), [did, setDid] = useState(""), [say, setSay] = useState("");
  const box = useRef<HTMLElement>(null), held = useRef(false), busy = useRef(new Set<string>());
  const newest = list.at(-1);
  // Said once the empty line is there to say it, or a screen reader may miss it.
  useEffect(() => { if (newest) { setDid(""); setSay(`${newest.who} says this can’t wait: ${newest.text}`); } }, [newest?.id]);
  // Answered, taken back or its writer taken off: the keyboard goes on to the next one, or to the timer.
  useLayoutEffect(() => {
    if (!held.current || (document.activeElement && document.activeElement !== document.body)) return;
    held.current = false;
    const next = box.current?.querySelector<HTMLElement>("button");
    if (next) next.focus(); else onLost();
  });
  const answer = async (n: Note, what: "after" | "coming") => {
    if (busy.current.has(n.id)) return;
    busy.current.add(n.id);
    setProblem("");
    const done = await now.answer(n, what);
    busy.current.delete(n.id);
    if (done) setDid(what === "coming" ? `${n.who} is told that you are coming.` : `${n.who} is told that you answer after this block. The note is kept until then.`);
    else setProblem(`${n.who} was not told. Try again.`);
  };
  return <>
    <p class="sr-only" role="status">{did || (list.length ? say : "")}</p>
    {list.length > 0 && <section ref={box} class="now-notes" aria-label={list.length > 1 ? "Notes that can’t wait" : "A note that can’t wait"} data-mini-region="now-notes" data-mini-region-label="Notes that can’t wait"
      onFocusIn={() => { held.current = true; }}
      onFocusOut={(e) => { const el = e.target as HTMLElement; queueMicrotask(() => { if (el.isConnected && !box.current?.contains(document.activeElement)) held.current = false; }); }}>
      {list.map((n, i) => <div key={n.id} class="now-note">
        <p class="note-line"><bdi class="note-from">{n.who}</bdi> says this can’t wait <time class="note-when" dateTime={new Date(n.at).toISOString()}>{whenOf(new Date(n.at).toISOString())}</time></p>
        <p id={`${id}-${i}`} class="note-text" dir="auto">{n.text}</p>
        <div class="note-acts">
          <Button size="sm" label={`After this block, to ${n.who}`} describedBy={`${id}-${i}`} title="The note waits here until the block ends" onClick={() => void answer(n, "after")}>After this block</Button>
          <Button size="sm" label={`I’m coming, to ${n.who}`} describedBy={`${id}-${i}`} title="Your block runs on until you pause or finish it" onClick={() => void answer(n, "coming")}>I’m coming</Button>
        </div>
      </div>)}
      {problem && <p role="alert" class="note-line note-problem">{problem}</p>}
    </section>}
  </>;
}

// What a finished block that came from a note offers: one line added to that note, while it is still fresh. Nothing is written
// before the person adds it, and the note is read by nobody here.
import { mini } from "@mini/sdk";
import { Icon } from "@mini/kit";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { actionIds } from "./focusTasks";
import { isRecord, oneLine, type Origin } from "./sentIn";

export const NOTES_APP = "dev.mini.notes", APPEND = "notes.append.v1", LINE_MAX = 500;

/** The note a block came from, by its id there, or null when it came from anything else. */
export const noteOf = (o: Origin | null): string | null => {
  const id = o?.app === NOTES_APP ? o.back?.params.noteId : undefined;
  return typeof id === "string" && id.length > 0 && id.length <= 200 ? id : null;
};

type Step = { is: "none" } | { is: "offer" } | { is: "writing"; problem?: string } | { is: "adding"; asking?: boolean } | { is: "added" };

/** Keyed by its block, so another block's note starts fresh. */
export function LineToNote({ noteId, workspace }: { noteId: string; workspace: string }) {
  const [step, setStep] = useState<Step>({ is: "none" });
  const [text, setText] = useState("");
  const field = useRef<HTMLInputElement>(null), button = useRef<HTMLButtonElement>(null), said = useRef<HTMLParagraphElement>(null);
  const alive = useRef(true), stop = useRef<AbortController>(), follow = useRef(false);
  useEffect(() => {
    alive.current = true;
    Promise.resolve().then(() => mini.cap("actions.invoke", "list", {})).then(actionIds, () => null)
      .then((ids) => { if (alive.current && ids?.has(APPEND)) setStep((s) => (s.is === "none" ? { is: "offer" } : s)); });
    return () => { alive.current = false; stop.current?.abort(); };
  }, []);
  // The button that was pressed goes with what it did: the keyboard goes to what took its place.
  useLayoutEffect(() => {
    if (!follow.current || step.is === "adding") return;
    follow.current = false;
    (step.is === "writing" ? field : step.is === "offer" ? button : said).current?.focus();
  }, [step]);
  const show = (s: Step) => { follow.current = true; setStep(s); };
  const add = async () => {
    const line = oneLine(field.current?.value ?? text, LINE_MAX);
    if (!line || step.is === "adding") return;
    follow.current = true;
    setStep({ is: "adding" });
    stop.current = new AbortController();
    try {
      const r = await mini.invokeOrWait(APPEND, { id: noteId, text: line, expectedWorkspace: workspace }, { signal: stop.current.signal, onPending: () => { if (alive.current) setStep({ is: "adding", asking: true }); } });
      if (!alive.current) return;
      if (r.status === "denied") throw r.error;
      setText("");
      show({ is: "added" });
    } catch (e) {
      const why = isRecord(e) || e instanceof Error ? (e as { message?: unknown }).message : "";
      if (alive.current) show({ is: "writing", problem: `It was not added. ${typeof why === "string" && why ? why : "Notes did not answer."}` });
    }
  };
  if (step.is === "none") return null;
  if (step.is === "offer") return <button ref={button} type="button" class="sec-btn quiet" onClick={() => show({ is: "writing" })}><Icon name="note" size={13} />Add a line to the note</button>;
  if (step.is === "added") return <p ref={said} class="line-note-said" tabIndex={-1} role="status">Added to the end of the note.</p>;
  const adding = step.is === "adding";
  return <form class="line-note" onSubmit={(e) => { e.preventDefault(); void add(); }}>
    <div class="line-note-row">
      <input ref={field} class="inp" aria-label="A line for the note" placeholder="What came of it?" maxLength={LINE_MAX} autocomplete="off" enterkeyhint="done" value={text} readOnly={adding}
        onInput={(e) => setText(e.currentTarget.value)}
        onKeyDown={(e) => { if (e.key === "Escape" && !e.isComposing && !adding) { e.preventDefault(); e.stopPropagation(); show({ is: "offer" }); } }} />
      <button type="submit" class="sec-btn" disabled={adding || !text.trim()}>{adding ? "Adding…" : "Add"}</button>
    </div>
    {step.is === "adding" && step.asking && <p class="line-note-said" role="status">Waiting for your answer in Requests.</p>}
    {step.is === "writing" && step.problem && <p class="error" role="alert">{step.problem}</p>}
  </form>;
}

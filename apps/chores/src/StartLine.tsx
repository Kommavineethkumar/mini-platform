// The first chores: one line of plain typing, read as it is typed, and the days it may have been done last, each of which adds it.
// "Change the water filter, a month ago" says at once when it is due next. The line stays while Chores is open, so the second and
// third chore are as quick as the first, and it never comes back to a list that has chores.
import { Button, Chip, ChipGroup, ErrorNote, Field } from "@mini/kit";
import { useEffect, useState } from "preact/hooks";
import type { FormValues } from "./ChoreForm";
import { STARTERS } from "./ideas";
import { lastChoices, readLine, saysOf } from "./typed";
import { explain } from "./useChores";

/** How long the person pauses before the reading is said aloud. */
const SAY_MS = 700;

/** The keyboard goes to the line, once it is drawn. */
export const focusLine = (): void => { requestAnimationFrame(() => document.querySelector<HTMLElement>(".ch-start input")?.focus()); };

export function StartLine({ have, today, first, onAdd, onForm, onIdeas }: { have: readonly string[]; today: string; first: boolean; onAdd: (v: FormValues) => Promise<void>; /** The whole form, for a press with nothing typed. */ onForm: () => void; onIdeas: () => void }) {
  const [text, setText] = useState(""), [busy, setBusy] = useState(false), [error, setError] = useState("");
  const read = readLine(text, today), asks = read && !read.lastDone;
  // What it is read as stands under the box: with a screen reader it is heard there, and so is the question that came.
  const sentence = read ? `${[read.name, saysOf(read, today).replaceAll(" · ", ", ")].filter(Boolean).join(", ")}.${asks ? " When did you last do it?" : ""}` : "", [said, setSaid] = useState("");
  useEffect(() => { const t = setTimeout(() => setSaid(sentence), sentence ? SAY_MS : 0); return () => clearTimeout(t); }, [sentence]);
  const left = STARTERS.filter((i) => !have.some((n) => n.toLowerCase() === i.name.toLowerCase()));
  async function add(lastDone?: string) {
    if (!read || busy) return;
    setBusy(true); setError("");
    try {
      await onAdd({ name: read.name, rhythm: read.rhythm, place: read.place ?? "", notes: "", months: read.months ?? [], lastDone: lastDone ?? read.lastDone ?? "unknown" });
      setText("");
    } catch (e) { setError(explain(e)); }
    setBusy(false); focusLine();
  }
  return (
    <section class="ch-start" data-first={first ? "" : undefined} aria-label={first ? "Your first chore" : "Add one more"}>
      {!first && <h2 class="ch-start-head">Add one more</h2>}
      <div class="ch-line-own">
        <Field ariaLabel="What needs doing, and how often" placeholder="Water the plants every 3 days" value={text} onInput={(v) => { setText(v); setError(""); }} onEnter={() => (read ? void add() : undefined)} />
        <Button kind={first ? "primary" : ""} haspopup={read ? undefined : "dialog"} onClick={() => (read ? void add() : onForm())}>Add chore</Button>
      </div>
      <ErrorNote error={error} />
      <p class="sr-only" role="status">{said}</p>
      {read && <p class="ch-reads">{`${read.name} · ${saysOf(read, today)}`}</p>}
      {asks ? (
        <div class="ch-ask"><span id="ch-ask">When did you last do it?</span>
          <ChipGroup labelledBy="ch-ask">{lastChoices(read, today).map((c) => <Chip key={c.label} disabled={busy} onClick={() => void add(c.day)}>{c.label}</Chip>)}<Chip disabled={busy} onClick={() => void add()}>I don't know</Chip></ChipGroup></div>
      ) : !read && (
        <ChipGroup label="Start with one of these" class="ch-starters">
          {left.map((i) => <Chip key={i.name} icon="plus" onClick={() => { setText(`${i.name} ${i.rhythm}`); focusLine(); }}>{i.name}</Chip>)}
          <Chip icon="list" haspopup="dialog" onClick={onIdeas}>More ideas</Chip>
        </ChipGroup>
      )}
    </section>
  );
}

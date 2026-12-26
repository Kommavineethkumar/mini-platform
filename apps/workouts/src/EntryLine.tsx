// The line for something already done. While the person types, a panel under it says how it is understood; Enter saves exactly
// what the panel shows.
import { Button, Icon } from "@mini/kit";
import type { RefObject } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { call, type Desk, messageOf, newBests } from "./api";
import { dayTitle } from "./days";
import { exampleIn, readLine } from "./line";
import { Words } from "./parts";
import { KIND_WORDS, setsText } from "./sets";

/** How long the person pauses before the reading is said aloud. */
const SAY_MS = 700;

export function EntryLine({ desk, text, setText, inputRef, onAdded }: { desk: Desk; text: string; setText: (t: string) => void; inputRef: RefObject<HTMLInputElement>; onAdded: (id: string) => void }) {
  const [near, setNear] = useState(false), [error, setError] = useState<string | null>(null), [said, setSaid] = useState("");
  const busy = useRef(false), form = useRef<HTMLFormElement>(null), typed = text.trim() !== "";
  const reading = typed ? readLine(text, desk.exercises, desk.units, desk.today) : null;
  const sentence = reading?.ok ? [...reading.items.map((i) => `${i.exercise.name} ${setsText(i.exercise.kind, i.sets)}`), dayTitle(reading.date, desk.today)].join(", ") : "";
  useEffect(() => { const t = setTimeout(() => setSaid(sentence), sentence ? SAY_MS : 0); return () => clearTimeout(t); }, [sentence]);

  async function save(): Promise<void> {
    if (busy.current) return;
    if (!reading?.ok) { setError(reading?.help ?? `Type what you did, like ${exampleIn(desk.units)}.`); inputRef.current?.focus(); return; }
    busy.current = true;
    try {
      const r = await call("workouts.log.v1", { text });
      setText("");
      setError(null);
      desk.tell(r.message + await newBests(r.workout), r.undo ?? undefined);
      onAdded(r.workout.id);
      await desk.refresh();
    } catch (e) { setError(messageOf(e)); } finally { busy.current = false; inputRef.current?.focus(); }
  }

  const help = error ?? (reading?.ok === false ? reading.help : "");
  return (
    <form ref={form} class="entry" aria-label="Write down what you did" onSubmit={(e) => { e.preventDefault(); void save(); }} onFocusIn={() => setNear(true)}
      onFocusOut={(e) => { if (!form.current?.contains(e.relatedTarget as Node | null)) { setNear(false); if (!typed) setError(null); } }}>
      <div class="entry-line">
        <input ref={inputRef} class="inp" type="text" autocomplete="off" spellcheck={false} enterkeyhint="done" aria-label="What you did" placeholder={`Already done? Try: ${exampleIn(desk.units)}`} value={text} aria-invalid={error ? true : undefined} aria-describedby={help && (near || error) ? "entry-help" : undefined}
          onInput={(e) => { setError(null); setText(e.currentTarget.value); }} onKeyDown={(e) => { if (e.key === "Escape" && text) { e.preventDefault(); setText(""); setError(null); } }} />
        <Button type="submit">Write down</Button>
      </div>
      {(typed ? near || error : error) && (
        <div class="entry-panel">
          {reading?.ok && !error ? (
            <>
              <p class="entry-day">{dayTitle(reading.date, desk.today)}</p>
              <ul>{reading.items.map((i, n) => <li key={n}><b><Words>{i.exercise.name}</Words></b> <span class="num">{setsText(i.exercise.kind, i.sets)}</span>{i.isNew && !i.exercise.id && <span class="muted">{`New exercise, ${KIND_WORDS[i.exercise.kind].toLowerCase()}`}</span>}</li>)}</ul>
              {reading.note && <p class="muted">{`Note: ${reading.note}`}</p>}
            </>
          ) : <p id="entry-help" class="entry-help" role={error ? "alert" : undefined}><Icon name="info" size={14} /> {help}</p>}
        </div>
      )}
      <span class="sr-only" role="status">{said}</span>
    </form>
  );
}

// "Copy a week's plan" (weekText.ts), from the More menu: which week, what to leave out, and the words that are copied. Nothing is
// sent or saved. In a shared schedule the person's Only me events start out unticked: they were kept from others on purpose.
import { Button, Checkbox, Dialog, Select } from "@mini/kit";
import { useEffect, useId, useMemo, useRef, useState } from "preact/hooks";
import { copyText } from "@mini/kit/src/copyText";
import { addDays, type Occurrence, type Span } from "./model";
import { weekOption } from "./repeatWeek";
import { lineWhen, linesOf, weekText, type WeekLine } from "./weekText";

/** How many weeks from the first one can be chosen, and how many rows of the text show before it scrolls. */
const WEEKS = 5, TEXT_ROWS = 8;

export function WeekTextDialog({ first, thisWeek, mine, now, hour12, notes, onClose }: {
  /** The first day of the week on screen, and of the one that is going on. */
  first: number; thisWeek: number;
  /** The person's own events in a stretch of time. */
  mine: (span: Span) => Occurrence[];
  now: number; hour12: boolean;
  /** What is not in it that a person might expect. */
  notes: readonly string[];
  onClose: () => void;
}) {
  const [week, setWeek] = useState(first);
  /** Ticked or unticked by hand; without that, everything but what is Only me among others, and birthdays when it says only when they are busy. */
  const [chosen, setChosen] = useState<ReadonlyMap<string, boolean>>(new Map());
  const [busyOnly, setBusyOnly] = useState(false);
  const [copied, setCopied] = useState<{ text: string; ok: boolean } | null>(null);
  const alive = useRef(true), preview = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const [listName, textId] = [useId(), useId()];
  const weeks = useMemo(() => [...new Set([first, ...Array.from({ length: WEEKS }, (_, i) => addDays(thisWeek, i * 7))])].sort((a, b) => a - b), [first, thisWeek]);
  const lines = linesOf(mine({ start: week, end: addDays(week, 7) }));
  const takes = (l: WeekLine) => chosen.get(l.key) ?? !(l.onlyMe || (busyOnly && l.birthday));
  const text = weekText({ lines: lines.filter(takes), first: week, now, hour12, busyOnly });
  const copy = async () => {
    const ok = await copyText(text, () => alive.current);
    if (!alive.current) return;
    setCopied({ text, ok });
    if (!ok && preview.current) { preview.current.focus(); preview.current.select(); }
  };
  const said = copied?.text !== text ? null : copied.ok ? "Copied. Paste it where you want it." : "Mini could not copy it here. The text is selected, so you can copy it yourself.";
  return (
    <Dialog title="Copy a week’s plan" sub="For a message to someone who does not see this schedule. Nothing is sent." width={460} onClose={onClose}
      footer={<>
        <span class="grow share-said" role="status">{said}</span>
        <Button onClick={onClose}>Close</Button>
        <Button kind="primary" icon="copy" disabled={!text} onClick={() => void copy()}>Copy</Button>
      </>}>
      <div class="share-free">
        <Select label="Week" value={String(week)} options={weeks.map((w) => ({ value: String(w), label: weekOption(w, now) }))} onChange={(v) => setWeek(Number(v))} />
        {lines.length === 0 ? <p class="share-by" role="status">Nothing of yours is planned that week.</p> : <>
          <Checkbox label="Say only when I am busy" checked={busyOnly} onChange={setBusyOnly} />
          <h3 class="lbl" id={listName}>What goes in it</h3>
          {/* biome-ignore lint/a11y/noRedundantRoles: WebKit takes the list role off a list drawn without bullets. */}
          <ul class="share-times" role="list" aria-labelledby={listName}>
            {lines.map((l) => (
              <li key={l.key}><Checkbox checked={takes(l)} label={l.title} sub={`${lineWhen(l, hour12)}${l.onlyMe ? " · Only me" : ""}`} onChange={(on) => setChosen(new Map([...chosen, [l.key, on]]))} /></li>
            ))}
          </ul>
          {text ? <div>
            <label class="lbl" for={textId}>What is copied</label>
            <textarea id={textId} class="inp share-text" ref={preview} readOnly rows={Math.min(TEXT_ROWS, text.split("\n").length)} value={text} />
          </div> : <p class="share-by">Everything is left out. Tick something to copy it.</p>}
        </>}
        {notes.map((n) => <p key={n} class="share-by">{n}</p>)}
      </div>
    </Dialog>
  );
}

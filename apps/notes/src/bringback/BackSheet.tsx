// "Bring back…" (labs): when, in one press or in the person's own words, and why, if they like. The button says the day it will be.
import { Button, Dialog, Field, IconButton } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import { WHY_MOST, awayWords, cleanWhy, longDay, onDay, quickDays, shortDay, type Back, type QuickId } from "./model";
import { WHEN_NOT, readWhen, writeWhen } from "./when";

export function BackSheet({ title, was, today, onSave, onClose }: {
  title: string; was: Back | null; today: string;
  /** Keeps it; answers why not in words, or null. */
  onSave: (day: string, why: string) => Promise<string | null>; onClose: () => void;
}) {
  const quick = quickDays(today);
  const ahead = was && was.day > today ? was.day : null;
  // By its name and not its day, so "Tomorrow" is still tomorrow when midnight passes with this open.
  const [pick, setPick] = useState<QuickId | null>(() => (ahead ? quick.find((q) => q.day === ahead)?.id ?? null : "tomorrow"));
  const [typed, setTyped] = useState(() => (ahead && !quick.some((q) => q.day === ahead) ? writeWhen(ahead, today) : ""));
  const [why, setWhy] = useState(was?.why ?? "");
  const [busy, setBusy] = useState(false);
  const [no, setNo] = useState("");
  const tiles = useRef<HTMLDivElement>(null);
  const calendar = useRef<HTMLInputElement>(null);
  const live = useRef(true);
  useEffect(() => () => { live.current = false; }, []);

  const read = typed.trim() ? readWhen(typed, today) : null;
  const day = read ? read.day : quick.find((q) => q.id === pick)?.day ?? null;
  const chosen = read ? null : pick;
  const save = async () => {
    if (!day || busy) return;
    setBusy(true); setNo("");
    const said = await onSave(day, cleanWhy(why));
    if (!live.current) return;
    setBusy(false);
    if (said) setNo(said);
  };
  const choose = (id: QuickId) => { setPick(id); setTyped(""); };
  const move = (e: KeyboardEvent) => {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.key === "Enter") { e.preventDefault(); if (!e.repeat) void save(); return; }
    const by = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    const at = quick.findIndex((q) => q.id === (e.target as HTMLElement).dataset.day), to = by && at >= 0 ? quick[(at + by + quick.length) % quick.length] : undefined;
    if (!to) return;
    e.preventDefault();
    choose(to.id);
    tiles.current?.querySelector<HTMLElement>(`[data-day="${to.id}"]`)?.focus();
  };
  const openCalendar = () => {
    const input = calendar.current;
    if (!input) return;
    input.value = day ?? "";
    // Where a calendar cannot be opened from a button, the field beside it takes the day in words.
    try { input.showPicker(); } catch { input.closest(".back-other")?.querySelector<HTMLInputElement>('input[type="text"]')?.focus(); }
  };
  const stop = chosen ?? "tomorrow";

  return (
    <Dialog class="back-sheet" title={was ? "Change when it comes back" : "Bring this note back"} sub={<bdi>{title}</bdi>} width={400} onClose={onClose}
      first={read ? '.back-other input[type="text"]' : '[role="radio"][tabindex="0"]'}
      footer={<Button kind="primary" busy={busy} disabled={!day || busy} onClick={() => void save()}>{day ? `Bring back ${onDay(day, today)}` : "Bring back"}</Button>}>
      {/* biome-ignore lint/a11y/useSemanticElements: the choices are drawn as tiles with two lines, which a native radio cannot be */}
      <div ref={tiles} class="back-tiles" role="radiogroup" aria-label="When" onKeyDown={move}>
        {quick.map((q) => (
          // biome-ignore lint/a11y/useSemanticElements: as above
          <button key={q.id} type="button" role="radio" aria-checked={chosen === q.id} tabIndex={q.id === stop ? 0 : -1} data-day={q.id} class="back-tile" onClick={() => choose(q.id)}>
            <span class="back-name">{q.label}</span><span class="back-date">{shortDay(q.day, today)}</span>
          </button>
        ))}
      </div>
      <div class="back-other">
        <Field label="Or another day" value={typed} onInput={(v) => { setTyped(v); setNo(""); }} onEnter={() => void save()} placeholder="Friday, 12 March, in 3 weeks"
          hint={<span role="status" class={read?.day ? "back-read" : undefined}>{read ? (read.day !== null ? `${longDay(read.day, today)}, ${awayWords(read.day, today)}` : WHEN_NOT[read.why]) : "Write it the way you would say it."}</span>}
          trailing={<span class="back-cal"><input ref={calendar} type="date" tabIndex={-1} aria-hidden="true" min={quick[0]?.day} onChange={(e) => { const v = e.currentTarget.value; if (v) setTyped(writeWhen(v, today)); }} /><IconButton icon="cal" label="Choose from a calendar" onClick={openCalendar} /></span>} />
      </div>
      <Field label="Why, if you like" value={why} onInput={(v) => setWhy(Array.from(v).slice(0, WHY_MOST).join(""))} onEnter={() => void save()} placeholder="Ask about the price" error={no || undefined} />
    </Dialog>
  );
}

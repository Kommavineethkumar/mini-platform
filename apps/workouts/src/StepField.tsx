// A number or a time with − and + beside it. The kit's NumberField steps from nothing; here an empty field shows what is
// offered (last time's number), and a step goes on from that. It is a text field, so 62,5 and 1:30 can be typed.
import { Icon } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";

export function StepField({ label, value, offer, step, min, read, write, onValue, onEnter, onLeave }: {
  label: string; value: number | undefined; offer?: number; step: number; min: number;
  read: (text: string) => number | null; write: (n: number) => string;
  /** `undefined`: emptied, or something that is no number. */
  onValue: (n: number | undefined) => void; onEnter?: () => void; onLeave?: () => void;
}) {
  const shown = value === undefined ? "" : write(value);
  const [typed, setTyped] = useState<string | null>(null), input = useRef<HTMLInputElement>(null);
  // What the person types stays as they typed it until they leave the field; a change from elsewhere shows at once.
  const sent = useRef(value);
  useEffect(() => { if (value !== sent.current) { sent.current = value; setTyped(null); } }, [value]);
  const send = (n: number | undefined): void => { sent.current = n; onValue(n); };
  const from = value ?? offer, bad = typed !== null && typed.trim() !== "" && value === undefined;
  const stepBy = (by: number): void => {
    const next = from === undefined ? (by > 0 ? Math.max(min, step) : undefined) : Math.max(min, Math.round((from + by) * 100) / 100);
    setTyped(null);
    if (next !== undefined) send(next);
  };
  return (
    <span class="step" data-bad={bad || undefined}>
      <button type="button" tabIndex={-1} aria-label={`Less: ${label}`} disabled={from === undefined || from <= min} onClick={() => stepBy(-step)}><Icon name="minus" size={12} /></button>
      <input ref={input} type="text" inputMode="decimal" autocomplete="off" enterkeyhint="next" aria-label={label} aria-invalid={bad || undefined} placeholder={offer === undefined ? "" : write(offer)} value={typed ?? shown}
        onInput={(e) => { const text = e.currentTarget.value, n = read(text); setTyped(text); send(n === null || n < min ? undefined : n); }}
        onFocus={(e) => e.currentTarget.select()} onBlur={() => { if (!bad) setTyped(null); onLeave?.(); }}
        onKeyDown={(e) => {
          if (e.altKey || e.ctrlKey || e.metaKey || e.isComposing) return;
          if (e.key === "ArrowUp" || e.key === "ArrowDown") { e.preventDefault(); stepBy(e.key === "ArrowUp" ? step : -step); }
          if (e.key === "Enter") { e.preventDefault(); onEnter?.(); }
        }} />
      <button type="button" tabIndex={-1} aria-label={`More: ${label}`} onClick={() => stepBy(step)}><Icon name="plus" size={12} /></button>
    </span>
  );
}

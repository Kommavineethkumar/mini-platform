// The first bills, typed as one line each. It stands on the empty screen with the keyboard in it, and stays over the list while the
// person goes on adding; the next time Bills opens with something in it, the line is not there.
import { Button, Chip, ChipGroup, IconButton, useFirstField } from "@mini/kit";
import { useRef, useState } from "preact/hooks";
import { sayAmount, useMoney } from "./amounts";
import { lineExample, readBillLine, readingText } from "./readLine";
import type { BillInput } from "./core";
import { alreadyHere } from "./fromPage";
import type { BillOut } from "./outlook";
import { STARTERS } from "./starters";
import { explain } from "./useBills";

/** `asked` goes up each time Mini asks for the first step. `onClose`: there are bills by now, and the line can go: also with Escape, while nothing is typed in it. */
export function BillLine({ today, asked, bills, onAdd, onClose }: { today: string; asked: number; /** The bills there are, to say when one is there already. */ bills: readonly BillOut[]; onAdd: (bill: BillInput) => Promise<void>; onClose?: () => void }) {
  const m = useMoney(), form = useRef<HTMLFormElement>(null), busy = useRef(false);
  const [text, setText] = useState(""), [wrong, setWrong] = useState("");
  useFirstField(form, asked);
  const field = () => form.current?.querySelector("input");
  const put = (t: string) => { setWrong(""); setText(t); };
  const read = text.trim() ? readBillLine(text, m.cash, today) : null, example = lineExample(m.cash);
  const had = read?.ok ? alreadyHere(bills, read.bill.name, "") : undefined;
  async function save() {
    if (busy.current) return;
    if (!read?.ok) { setWrong(read ? read.help : `Type what it is and what it costs, like ${example}.`); field()?.focus(); return; }
    busy.current = true;
    // The next one may have been typed after it by then: only what was added goes.
    try { await onAdd(read.bill); setWrong(""); setText((t) => (t.startsWith(text) ? t.slice(text.length).trimStart() : t)); } catch (e) { setWrong(explain(e)); } finally { busy.current = false; }
  }
  return (
    <form ref={form} class="bi-line" onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <div class="bi-line-row">
        <input class="inp" type="text" autocomplete="off" enterkeyhint="done" aria-label="A bill in one line" placeholder={onClose ? "Another one" : example} value={text}
          aria-invalid={wrong ? true : undefined} aria-describedby="bi-line-says" onInput={(e) => put(e.currentTarget.value)}
          onKeyDown={(e) => { if (e.key === "Escape" && onClose && !text && !e.isComposing) { e.preventDefault(); onClose(); } }} />
        <Button kind={onClose ? "" : "primary"} type="submit">Add</Button>
        {onClose && <IconButton icon="x" label="Close the line" onClick={onClose} />}
      </div>
      <p id="bi-line-says" class="bi-line-says" role={wrong ? "alert" : "status"} data-wrong={wrong ? "" : undefined}>
        {wrong || (read ? read.ok ? <><b>{read.bill.name}</b>, <b class="num">{sayAmount(m, read.bill.amount, read.varies)}</b> {readingText(read)}{had && !had.cancelled && <>. <span class="bi-had">{`You already have ${had.name}.`}</span></>}</> : read.help : onClose ? "" : "Say how often and on which day, or leave it out for every month.")}
      </p>
      {!onClose && <ChipGroup label="Start with one of these" class="bi-starters">
        {STARTERS.map((s) => <Chip key={s.name} icon="plus" onClick={() => { put(s.before + s.after); requestAnimationFrame(() => { const f = field(); f?.focus(); f?.setSelectionRange(s.before.length, s.before.length); }); }}>{s.name}</Chip>)}
      </ChipGroup>}
    </form>
  );
}

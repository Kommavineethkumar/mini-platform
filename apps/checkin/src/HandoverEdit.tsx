// The handover while it is written or changed: the first day back, and the lines, each with who takes it. See handover.ts.
import { useRef, useState } from "preact/hooks";
import { Button, ErrorNote, Field, IconButton, LinkButton, Select, TextArea, useListMotion } from "@mini/kit";
import { MOST, takersOf, TEXT_MAX, type DraftLine } from "./handover";
import { useFocusNext } from "./keepFocus";
import { shortText } from "./openBlockers";
import { listNames } from "./round";
import type { Draft, Handovers } from "./useHandovers";

const upper = (s: string): string => s === "this project" ? "This project" : s;
const PASTED_MARK = /^\s*[-*•+]\s+/;

/** `onDone`: there is a handover to go back to, so the focus goes on from there. */
export function HandoverEdit({ hands, draft, onDone }: { hands: Handovers; draft: Draft; onDone(): void }) {
  const { people, place, edit } = hands, { lines } = draft;
  const [problem, setProblem] = useState<string | null>(null), [saving, setSaving] = useState(false), [said, setSaid] = useState("");
  const root = useRef<HTMLFieldSetElement>(null), list = useRef<HTMLUListElement>(null), busy = useRef(false);
  const { focusOn } = useFocusNext(root);
  useState(() => { focusOn(draft.back ? ".hand-line textarea, .hand-add" : 'input[type="date"]', true); });
  useListMotion(list, lines.map(l => l.id), { selector: ":scope > li" });

  const change = (go: (lines: DraftLine[]) => DraftLine[]) => { setProblem(null); edit(d => ({ ...d, lines: go(d.lines) })); };
  const boxOf = (id: string) => `[data-row="${id}"] textarea`;
  const add = (after?: string) => {
    if (lines.length >= MOST) { setProblem(`${MOST} lines at most.`); return; }
    const row: DraftLine = { id: crypto.randomUUID(), text: "" };
    change(now => { const at = after === undefined ? now.length : now.findIndex(l => l.id === after) + 1; return [...now.slice(0, at), row, ...now.slice(at)]; });
    focusOn(boxOf(row.id), true);
  };
  // A list that is pasted into a line is as many lines.
  const write = (line: DraftLine, text: string) => {
    const [first = "", ...more] = text.split(/\r?\n/).map(s => s.replace(PASTED_MARK, "")).filter((s, i) => i === 0 || s.trim());
    const rows = /\n/.test(text) ? [{ ...line, text: first }, ...more.map(t => ({ id: crypto.randomUUID(), text: t, ...(line.to ? { to: line.to } : {}) }))] : [{ ...line, text }];
    change(now => now.flatMap(l => l.id === line.id ? rows : [l]));
    const last = rows.at(-1);
    if (last && rows.length > 1) focusOn(boxOf(last.id), true);
  };
  const share = async () => {
    if (busy.current) return;
    busy.current = true;
    setSaving(true); setProblem(null);
    const failed = await hands.share().finally(() => { busy.current = false; setSaving(false); });
    if (failed) setProblem(failed); else onDone();
  };
  const cancel = () => { hands.cancel(); if (!draft.fresh) onDone(); };

  const takers = takersOf(lines), names = takers.map(p => p.name), free = lines.filter(l => l.text.trim() && !l.to).length;
  const known = [...people ?? [], ...takers.filter(t => people && !people.some(p => p.id === t.id)).map(t => ({ id: t.id, name: `${t.name} (not in ${place} any more)` })), ...people ? [] : takers];
  const options = [{ value: "", label: "Nobody yet" }, ...known.map(p => ({ value: p.id, label: p.name }))];
  const who = (id: string) => people?.find(p => p.id === id) ?? takers.find(p => p.id === id);
  const seen = names.length === 1 ? `${names[0]} and everyone else in ${place}` : names.length ? `${listNames(names)}, and everyone else in ${place}` : `everyone in ${place}`;

  return <fieldset ref={root} class="hand-edit" aria-label="Hand over before you are away" onKeyDown={e => {
    // With something written, only Cancel lets go of it.
    if (e.key === "Escape" && !e.isComposing && !draft.touched) { e.stopPropagation(); cancel(); }
  }}>
    <span class="sr-only" role="status">{said}</span>
    <Field label="First day back" type="date" value={draft.back} disabled={saving} onInput={back => { setProblem(null); edit(d => ({ ...d, back })); }} />
    {draft.fresh && <p class="muted lab-small" role="status">{draft.looking ? "Looking for what you have open…" : draft.took.length ? "These are yours and open right now. Take out what can wait." : "Nothing of yours is open here. Write what somebody should look after."}</p>}
    <ul class="lab-list" ref={list}>{lines.map((l, i) => {
      const words = l.text.trim(), what = words ? `“${shortText(words)}”` : `line ${i + 1}`;
      return <li key={l.id} class="way-row hand-line" data-row={l.id}>
        {/* biome-ignore lint/a11y/noStaticElementInteractions: watches Enter from the text box inside, which stays the keyboard path */}
        <div class="hand-words" onKeyDown={e => {
          if (e.key !== "Enter" || e.shiftKey || e.isComposing || e.ctrlKey || e.metaKey) return;
          e.preventDefault();
          if (words) add(l.id);
        }}><TextArea ariaLabel={`Line ${i + 1}`} rows={1} value={l.text} placeholder="What should somebody look after?" disabled={saving} invalid={words.length > TEXT_MAX} onInput={text => write(l, text)} /></div>
        <span class="hand-who">
          <Select ariaLabel={`Who takes ${what}`} value={l.to?.id ?? ""} options={options} disabled={saving} onChange={id => { const to = who(id); change(now => now.map(x => { if (x.id !== l.id) return x; const { to: _, ...rest } = x; return to ? { ...rest, to: { id: to.id, name: to.name } } : rest; })); }} />
          <IconButton icon="x" label={`Take out ${what}`} disabled={saving} onClick={() => {
            const next = lines[i + 1] ?? lines[i - 1];
            change(now => now.filter(x => x.id !== l.id));
            setSaid(`${what.replace(/^l/, "L")} is taken out.`);
            focusOn(next ? `[data-row="${next.id}"] .ib` : ".hand-add", true);
          }} />
        </span>
      </li>;
    })}</ul>
    <LinkButton class="hand-add" icon="plus" tone="muted" disabled={saving} onClick={() => add()}>Add a line</LinkButton>
    {lines.length > 1 && !!people?.length && <Select label={free === lines.length || !names.length ? "Give all of it to" : "Give the lines nobody has to"} value="" disabled={saving || !free} options={[{ value: "", label: free ? "Choose a teammate" : "Each line has somebody" }, ...people.map(p => ({ value: p.id, label: p.name }))]}
      onChange={id => { const to = who(id); if (!to) return; change(now => now.map(x => x.to ? x : { ...x, to: { id: to.id, name: to.name } })); setSaid(`${to.name} takes ${free} of the lines.`); }} />}
    {people?.length === 0 && <p class="muted lab-small">There is nobody else in {place} to hand this to yet.</p>}
    <p class="muted lab-small">{upper(place)} can read all of it. {names.length ? "Whoever you name sees it first, and says whether they have it." : "Name somebody on a line and they are asked whether they have it."}{!draft.fresh && " Somebody who has answered is asked again only about a line you change."} Nothing is shared until you press the button.</p>
    {hands.offline && <p class="muted lab-small" role="status">You are offline. You can go on writing, and share it once you are back online.</p>}
    <ErrorNote error={problem} />
    <div class="way-acts"><Button kind="primary" class="way-send" busy={saving} onClick={() => void share()}>{draft.fresh ? `Share with ${seen}` : `Save for ${seen}`}</Button><Button kind="ghost" disabled={saving} onClick={cancel}>Cancel</Button></div>
  </fieldset>;
}

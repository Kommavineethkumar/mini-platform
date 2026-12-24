// "Your own templates" (labs): the note as the next one will start, with the parts that change marked. A press on a marked part
// keeps it as it is; a press on other words, or choosing some with the pointer, makes them a blank. One Tab stop: the arrow
// keys move between the parts.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Icon } from "@mini/kit";
import { blanksIn } from "./model";
import { addBlank, flip, rowsOf, shownAs, type Part, type Piece, type Plan } from "./propose";

/** What stands in a part's place, its blanks by their names. */
function Shown({ part }: { part: Part }) {
  if (!part.put) return <span class="tpl-blank">Empty to-do</span>;
  const words = shownAs(part), out = [];
  let at = 0;
  for (const b of blanksIn(words)) { if (b.from > at) out.push(words.slice(at, b.from)); out.push(<span key={b.from} class="tpl-blank">{b.name}</span>); at = b.to; }
  if (at < words.length && at > 0) out.push(words.slice(at));
  return at ? <span>{out}</span> : <span class="tpl-blank"><Icon name="cal" size={11} />{words}</span>;
}

function sayPart(p: Piece): string {
  if (!p.part) return p.text;
  if (p.part.fixed) return `${blanksIn(p.part.put)[0]?.name ?? ""}, a blank already`;
  if (!p.part.on) return p.text || "Nothing here";
  const words = shownAs(p.part), names = blanksIn(words).map((b) => b.name);
  return `${names.length ? names.join(", ") : words || "Empty to-do"}, changes each time.${p.text ? ` In this note: ${p.text.slice(0, 200)}` : ""}`;
}

export function Paper({ plan, onChange, announce }: { plan: Plan; onChange: (next: Plan) => void; announce: (text: string) => void }) {
  const root = useRef<HTMLDivElement>(null);
  /** The part the keyboard is at, by its place in the note, which a press does not change. */
  const [at, setAt] = useState(-1);
  const moved = useRef(false);
  const rows = rowsOf(plan), live = rows.flatMap((r) => (r.kind === "code" || r.kind === "drawn" ? [] : r.pieces.filter((p) => p.part || p.text.trim())));
  const here = live.find((p) => at >= p.from && at < Math.max(p.to, p.from + 1)) ?? live[0];
  const focusOn = (p: Piece | undefined) => { if (!p) return; moved.current = true; setAt(p.from); };
  useLayoutEffect(() => {
    if (!moved.current) return;
    moved.current = false;
    root.current?.querySelector<HTMLElement>('[role="button"][tabindex="0"]')?.focus();
  });
  const change = (next: Plan | null, from: number, words: string) => {
    if (!next) return;
    onChange(next);
    moved.current = true;
    setAt(from);
    announce(words);
  };
  const press = (p: Piece) => {
    if (p.part?.fixed) return;
    if (p.part) change(flip(plan, p.part), p.from, p.part.on ? "Stays the same." : "Changes each time.");
    else change(addBlank(plan, p.from, p.to), p.from, "Changes each time.");
  };
  /** Words chosen with the pointer become one blank as it lets go. */
  const choose = () => {
    const s = window.getSelection();
    if (!s || s.isCollapsed || !s.rangeCount || !root.current) return;
    const range = s.getRangeAt(0);
    if (!root.current.contains(range.commonAncestorContainer)) return;
    const place = (node: Node, offset: number, end: boolean): number | null => {
      const el = (node instanceof Element ? node.children[Math.min(offset, node.children.length - 1)] ?? node : node.parentElement)?.closest<HTMLElement>("[data-from]");
      if (!el) return null;
      const from = Number(el.dataset.from), to = Number(el.dataset.to);
      return "plain" in el.dataset && !(node instanceof Element) ? from + offset : end ? to : from;
    };
    const from = place(range.startContainer, range.startOffset, false), to = place(range.endContainer, range.endOffset, true);
    s.removeAllRanges();
    if (from !== null && to !== null && to > from) change(addBlank(plan, from, to), from, "Changes each time.");
  };
  const chosen = useRef(false);
  useEffect(() => {
    const up = () => { const s = window.getSelection(); chosen.current = !!s && !s.isCollapsed && !!root.current?.contains(s.anchorNode); if (chosen.current) chooseNow.current(); };
    const down = () => { chosen.current = false; };
    document.addEventListener("mousedown", down, true);
    document.addEventListener("mouseup", up);
    return () => { document.removeEventListener("mousedown", down, true); document.removeEventListener("mouseup", up); };
  }, []);
  const chooseNow = useRef(choose);
  chooseNow.current = choose;
  const onKey = (e: KeyboardEvent) => {
    const i = here ? live.indexOf(here) : -1;
    if (i < 0) return;
    const rowAt = (p: Piece) => rows.findIndex((r) => r.pieces.includes(p));
    const sideways = (by: number) => live[i + by];
    const upDown = (by: number) => { for (let r = (here ? rowAt(here) : 0) + by; r >= 0 && r < rows.length; r += by) { const p = rows[r]?.pieces.find((x) => live.includes(x)); if (p) return p; } return undefined; };
    const go: Record<string, () => Piece | undefined> = { ArrowRight: () => sideways(1), ArrowLeft: () => sideways(-1), ArrowDown: () => upDown(1), ArrowUp: () => upDown(-1), Home: () => live[0], End: () => live[live.length - 1] };
    const move = go[e.key];
    if (e.key === "Enter" || e.key === " ") { if (here) press(here); }
    else if (move) focusOn(move());
    else return;
    e.preventDefault();
  };
  return (
    // biome-ignore lint/a11y/useSemanticElements: a named group of parts to press, not a form's fieldset
    <div ref={root} class="tpl-paper" role="group" aria-label="The note as the next one will start. Arrow keys move between its parts." onKeyDown={onKey}>
      {rows.map((r, i) => {
        if (!r.pieces.length) return <div key={r.from} class="tpl-gap" />;
        const box = /\[ \]/.test(r.marks), number = /\d+[.)]/.exec(r.marks)?.[0];
        const inset = /^\s*/.exec(r.marks)?.[0].replace(/\t/g, "  ").length ?? 0;
        return (
          <div key={r.from} class={`tpl-row ${r.kind}${r.kind === "heading" ? ` h${Math.min(r.level, 3)}` : ""}${i === 0 ? " first" : ""}`} style={inset ? { paddingLeft: `${Math.min(inset, 12)}ch` } : undefined}>
            {(box || r.kind === "item") && <span class={box ? "tpl-box" : "tpl-dot"} aria-hidden="true">{box ? "" : number ?? "•"}</span>}
            <span class="tpl-words">
              {r.pieces.map((p) => {
                if (r.kind === "code" || r.kind === "drawn" || (!p.part && !p.text.trim())) return <span key={p.from}>{p.text}</span>;
                const on = !!p.part?.on;
                return (
                  // biome-ignore lint/a11y/useKeyWithClickEvents: the group round the parts has the keys, Enter and Space with them
                  // biome-ignore lint/a11y/useSemanticElements: words inside a <button> cannot be chosen with the pointer
                  <span key={`${p.from}:${p.part ? "p" : "w"}`} role="button" tabIndex={p === here ? 0 : -1} aria-pressed={on} aria-disabled={p.part?.fixed || undefined} aria-label={sayPart(p)}
                    class={`tpl-part${on ? " on" : ""}${p.part?.fixed ? " fixed" : ""}`} title={on && p.text && !p.part?.fixed ? `In this note: ${p.text.slice(0, 300)}` : undefined}
                    data-from={p.from} data-to={p.to} data-plain={on ? undefined : ""} onFocus={() => setAt(p.from)}
                    onClick={() => { if (chosen.current) { chosen.current = false; return; } press(p); }}>
                    {on && p.part ? <Shown part={p.part} /> : p.text || <span class="tpl-none">Nothing here</span>}
                  </span>
                );
              })}
            </span>
          </div>
        );
      })}
    </div>
  );
}

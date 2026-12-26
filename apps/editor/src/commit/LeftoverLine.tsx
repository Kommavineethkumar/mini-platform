// The last look before a commit (leftovers.ts): one quiet line above Commit, the short list it opens, and the one question about a
// password or a key. Where something is and what it looks like, never what it says.
import { useEffect, useId, useRef, useState } from "preact/hooks";
import { Button, Icon } from "@mini/kit";
import "../run/run.css"; // a place reads as an error of a run does
import { askWords, type Finding, lineWords, placeWords } from "./leftovers";
import type { Leftovers } from "./useLeftovers";
import "./leftovers.css";

/** Rows drawn at once. */
const MOST_ROWS = 50;

function Place({ f, bare, onOpen }: { f: Finding; /** What it is was said above. */ bare?: boolean; onOpen(path: string, line: number): void }) {
  const inner = <>{!bare && <span class="m">{f.words}</span>}<span class="l">{placeWords(f)}</span></>, at = `${f.path}${f.line ? `, line ${f.line}` : ""}`;
  // A folder, or a very large file, has no place to go to.
  return f.line || (f.files?.length === 1 && f.files[0] === f.path && f.rule !== "large") ? <button type="button" class="run-row" title={`Open ${at}`} onClick={() => onOpen(f.path, f.line ?? 1)}>{inner}</button> : <div class="run-row lo-still" title={at}>{inner}</div>;
}

export function LeftoverLine({ left, onOpen, onOut }: { left: Leftovers; onOpen(path: string, line: number): void; onOut(paths: readonly string[]): void }) {
  const [open, setOpen] = useState(false);
  const id = useId(), box = useRef<HTMLDivElement>(null), { list } = left, n = list.length, words = n ? lineWords(list) : "";
  useEffect(() => { if (!n) setOpen(false); }, [n]);
  if (!n) return null;
  /** Its row goes, so the keyboard goes on to the next one, or to Commit after the last. */
  const settle = (i: number, act: () => void) => {
    act();
    requestAnimationFrame(() => { const b = box.current?.querySelectorAll<HTMLElement>(".lo-fine") ?? [], to = b[Math.min(i, b.length - 1)]; if (to) to.focus(); else document.querySelector<HTMLElement>(".ed-commit .gc-go .btn")?.focus(); });
  };
  /** Esc puts the list away and stays in the view, on the line it was opened from. */
  const keys = (e: KeyboardEvent) => { if (e.key !== "Escape" || !open || e.isComposing) return; e.preventDefault(); setOpen(false); box.current?.querySelector<HTMLElement>(".lo-line")?.focus(); };
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: Esc from the buttons inside, each a control of its own
    <div class="lo" ref={box} onKeyDown={keys}>
      {/* Beside the button: what is inside one is read only when the keyboard is on it. */}
      <span class="sr-only" role="status">{words}</span>
      <button type="button" class="lo-line" aria-expanded={open} aria-controls={open ? id : undefined} onClick={() => setOpen(!open)}><Icon name={open ? "down" : "right"} size={12} /><span>{words}</span></button>
      {open && <ul id={id} class="lo-list" aria-label="Things to look at before the commit">
        {list.slice(0, MOST_ROWS).map((f, i) => (
          <li key={f.id}><Place f={f} onOpen={onOpen} />
            {f.files && <Button size="sm" kind="ghost" title={f.files.length === 1 ? "Untick the file, so it stays out of this commit" : "Untick these files, so they stay out of this commit"} onClick={() => settle(i, () => onOut(f.files ?? []))}>Leave out</Button>}
            <Button size="sm" kind="ghost" class="lo-fine" label={`It's fine: ${f.words}, ${placeWords(f)}`} title="Not mentioned again for this commit" onClick={() => settle(i, () => left.fine(f))}>It's fine</Button></li>
        ))}
        {n > MOST_ROWS && <li class="lo-more">{(n - MOST_ROWS).toLocaleString("en-US")} more, shown as these are dealt with.</li>}
        {left.missed > 0 && <li class="lo-more">{left.missed === 1 ? "1 long file was" : `${left.missed.toLocaleString("en-US")} long files were`} not looked through.</li>}
      </ul>}
    </div>
  );
}

export function LeftoverAsk({ left, onOpen, onStay, onAnyway }: { left: Leftovers; onOpen(path: string, line: number): void; /** Not yet: the question goes, Changes stays. */ onStay(): void; onAnyway(): void }) {
  const list = left.asking ?? [], id = useId(), stay = useRef<HTMLDivElement>(null);
  // The keyboard goes to the answer that changes nothing, also when Commit is pressed once more.
  useEffect(() => { stay.current?.querySelector<HTMLElement>(".lo-stay")?.focus(); }, [left.pressed]);
  return (
    <div class="lo lo-ask" role="alertdialog" aria-labelledby={id} ref={stay} onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); onStay(); } }}>
      <p id={id}>{askWords(list)}</p>
      <ul class="lo-list" aria-label="Where">{list.slice(0, MOST_ROWS).map((f) => <li key={f.id}><Place f={f} bare={list.length === 1} onOpen={onOpen} /></li>)}</ul>
      <div class="lo-acts"><Button class="lo-stay" onClick={onStay}>Don't commit yet</Button><Button kind="danger" onClick={onAnyway}>Commit anyway</Button></div>
    </div>
  );
}

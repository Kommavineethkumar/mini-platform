/** biome-ignore-all lint/a11y/useFocusableInteractive: the combobox pattern with aria-activedescendant: the field keeps the focus, the rows never take it */
/** biome-ignore-all lint/a11y/useKeyWithClickEvents: every key is handled on the dialog, from the field that has the focus; Escape does what a press outside does */
/** biome-ignore-all lint/a11y/noStaticElementInteractions: a press outside closes the list, as in Quick open; Escape is its key */
// "Go to a part of the file" (Labs): the list ⌘⇧O opens over the file in front, in Quick open's look. Moving through it shows
// each place in the editor; Enter stays there, Escape goes back to the caret and scroll there were before. Nothing is changed.
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { ensureSyntaxTree, language, syntaxTree } from "@codemirror/language";
import type { Text } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { EmptyPanel, Icon, Kbd, formatShortcut, useExit } from "@mini/kit";
import { fuzzy } from "../fuzzy";
import { colLetter } from "../grid/csv";
import { type Part, KIND_WORDS, parents, partAt, partRule, partsOf } from "./parts";

/** Rows drawn at once. A longer list says so; typing finds the rest. */
const MAX_ROWS = 600, MAX_MATCHES = 60;
/** How long a tree still being read may be waited for. */
const TREE_MS = 400;
/** A file opened a moment ago may still be fetching its language: looked at again this often, this many times. */
const AGAIN_MS = 60, AGAIN = 50;
/** Below this width the list sits under the place it shows instead of beside it. */
const BESIDE = 700;

interface Read { doc: Text; parts: Part[]; up: number[]; /** The tree ends before the file does. */ partial: boolean; /** Its language is still being fetched, so nothing is known yet. */ waiting: boolean }
interface Row { part: Part; at: number; hits: number[] }

function read(view: EditorView, name: string): Read {
  const doc = view.state.doc, text = doc.toString();
  const needs = !!partRule(name)?.tree, waiting = needs && !view.state.facet(language);
  const tree = needs ? ensureSyntaxTree(view.state, doc.length, TREE_MS) ?? syntaxTree(view.state) : null;
  const parts = partsOf(text, name, tree);
  return { doc, parts, up: parents(parts), partial: !!tree && tree.length < doc.length && !waiting, waiting };
}

/** The name with the letters that matched in bold, as Quick open draws them. */
function Marked({ text, hits }: { text: string; hits: number[] }) {
  if (!hits.length) return <>{text}</>;
  const on = new Set(hits), out: preact.ComponentChild[] = [];
  let from = 0;
  for (let i = 1; i <= text.length; i++) if (i === text.length || on.has(i) !== on.has(from)) { const run = text.slice(from, i); out.push(on.has(from) ? <b key={from}>{run}</b> : run); from = i; }
  return <>{out}</>;
}

export function PartsList({ view, name, onClose }: { view: EditorView; name: string; onClose: () => void }) {
  const [got, setGot] = useState(() => read(view, name));
  const [q, setQ] = useState("");
  // Where the person was, before anything moves.
  const [home] = useState(() => ({ selection: view.state.selection, doc: view.state.doc, top: view.scrollDOM.scrollTop, left: view.scrollDOM.scrollLeft, focus: document.activeElement as HTMLElement | null }));
  const here = useMemo(() => partAt(got.parts, home.selection.main.head), [got]);
  const [i, setI] = useState(() => Math.max(0, here));
  const [low, setLow] = useState(false);
  const input = useRef<HTMLInputElement>(null), list = useRef<HTMLDivElement>(null), box = useRef<HTMLDivElement>(null);
  useExit(box);
  const composing = useRef(false), done = useRef(false), moved = useRef(false);
  const id = useId(), rule = partRule(name), words = rule ? KIND_WORDS[rule.kind] : { one: "part", many: "parts" };

  const rows = useMemo((): Row[] => {
    const query = q.trim();
    if (!query) return got.parts.slice(0, MAX_ROWS).map((part, at) => ({ part, at, hits: [] }));
    return got.parts.flatMap((part, at) => { const m = fuzzy(query, part.name); return m ? [{ part, at, hits: m.positions, score: m.score }] : []; })
      .sort((a, b) => b.score - a.score || a.at - b.at).slice(0, MAX_MATCHES);
  }, [q, got]);
  const selected = Math.min(i, rows.length - 1);

  const back = () => {
    if (!moved.current) return;
    moved.current = false;
    // The text was changed meanwhile by someone else: the caret stays inside it, the scroll goes back all the same.
    const sel = home.doc === view.state.doc ? home.selection : { anchor: Math.min(home.selection.main.head, view.state.doc.length) };
    view.dispatch({ selection: sel });
    const put = () => { view.scrollDOM.scrollTop = home.top; view.scrollDOM.scrollLeft = home.left; };
    put();
    // CodeMirror measures lines it had not drawn yet, which can move the text once more.
    view.requestMeasure({ read: () => null, write: put });
  };
  const show = (row: Row | undefined, stay = false) => {
    if (!row) return;
    if (view.state.doc !== got.doc) { setGot(read(view, name)); return; }
    moved.current = true;
    const pos = Math.min(row.part.from, view.state.doc.length);
    view.dispatch({ selection: { anchor: pos }, effects: EditorView.scrollIntoView(pos, low && !stay ? { y: "start", yMargin: 48 } : { y: "center" }) });
  };
  const close = (keep: boolean) => {
    if (done.current) return;
    done.current = true;
    if (!keep) back();
    onClose();
    // Back to what had the keyboard: the editor, or the button this was opened from.
    const was = home.focus?.isConnected && home.focus !== document.body ? home.focus : null;
    if (keep || !was) view.focus(); else was.focus({ preventScroll: true });
    // Another view of the same text can be the one showing (the editor is then hidden and takes no focus).
    if (keep && was && !view.hasFocus) was.focus({ preventScroll: true });
  };
  const pick = (row: Row | undefined) => { if (!row || composing.current || done.current || input.current?.value !== q) return; show(row, true); close(true); };
  const [waits, setWaits] = useState(0);
  useEffect(() => {
    if (!got.waiting || waits >= AGAIN) return;
    const timer = setTimeout(() => {
      if (!view.state.facet(language)) { setWaits(waits + 1); return; }
      const next = read(view, name);
      setGot(next);
      if (!q.trim()) setI(Math.max(0, partAt(next.parts, home.selection.main.head)));
    }, AGAIN_MS);
    return () => clearTimeout(timer);
  }, [got, waits, q]);
  const move = (next: number) => { const n = Math.max(0, Math.min(rows.length - 1, next)); setI(n); show(rows[n]); };
  const type = (next: string) => { setQ(next); if (!next.trim()) { setI(Math.max(0, here)); back(); } else setI(0); };
  // What typing leaves on top is shown like any other choice.
  const best = q.trim() ? rows[0] : undefined;
  useEffect(() => { if (best) show(best); }, [best]);

  useLayoutEffect(() => {
    setLow((box.current?.parentElement?.clientWidth ?? 1_000) < BESIDE);
    input.current?.focus({ preventScroll: true });
    view.requestMeasure();
  }, []);
  useLayoutEffect(() => { list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: i === here && !moved.current ? "center" : "nearest" }); }, [selected, rows, low]);

  const key = (e: KeyboardEvent) => {
    if (e.defaultPrevented || composing.current || e.isComposing || e.keyCode === 229) return;
    const page = Math.max(1, Math.floor((list.current?.clientHeight ?? 280) / 28) - 1);
    const to = e.key === "ArrowDown" ? selected + 1 : e.key === "ArrowUp" ? selected - 1 : e.key === "PageDown" ? selected + page : e.key === "PageUp" ? selected - page : null;
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(false); }
    else if (to !== null) { e.preventDefault(); move(to); }
    else if (e.key === "Enter") { e.preventDefault(); if (!e.repeat) pick(rows[selected]); }
    else if (e.key === "Tab") { e.preventDefault(); } // the field is the list's one stop; Escape leaves it
  };

  return (
    <>
      <div class="qo-scrim" onClick={() => close(false)} />
      <div ref={box} class={`qo parts${low ? " low" : ""}`} role="dialog" aria-label="Go to a part of this file" onKeyDown={key}>
        <div class="qo-in"><Icon name="list" size={14} />
          <input ref={input} role="combobox" aria-expanded="true" aria-controls={id} aria-activedescendant={selected >= 0 ? `${id}-${selected}` : undefined} aria-label={`Go to a ${words.one} in ${name}`} placeholder={`Go to a ${words.one}`} value={q}
            onCompositionStart={() => { composing.current = true; }} onCompositionEnd={(e) => { composing.current = false; type(e.currentTarget.value); }} onInput={(e) => type(e.currentTarget.value)} />
        </div>
        <div ref={list} class="qo-list" id={id} role="listbox" aria-label={words.many}>
          {rows.map((r, n) => {
            const up = q.trim() ? got.parts[got.up[r.at] ?? -1]?.name : undefined;
            return (
              <div key={r.at} class="res" role="option" id={`${id}-${n}`} aria-selected={n === selected} onClick={() => pick(r)} style={q.trim() ? undefined : { paddingLeft: `calc(var(--sp-25) + ${Math.min(r.part.depth, 6)} * var(--sp-35))` }}>
                <span class="n" title={r.part.name.length > 36 ? r.part.name : undefined}><Marked text={r.part.name} hits={r.hits} /></span>
                {up && <span class="d">{up}</span>}
                {/* Columns are all on line 1: what tells one from the next is its letter. */}
                <span class="ln"><span class="sr-only">{rule?.kind === "column" ? "column " : "line "}</span>{rule?.kind === "column" ? colLetter(r.at) : r.part.line.toLocaleString()}</span>
              </div>
            );
          })}
          {!rows.length && <EmptyPanel size="inline" icon={null} title={got.waiting && waits < AGAIN ? "Reading the file…" : got.parts.length ? `No ${words.one} matches “${q}”.` : rule ? `This file has no ${words.many}.` : "This kind of file has no parts to list."} announce />}
          {!q.trim() && got.parts.length > MAX_ROWS && <EmptyPanel size="inline" icon={null} title={`The first ${MAX_ROWS} of ${got.parts.length.toLocaleString()}. Type to find the rest.`} />}
          {got.partial && <EmptyPanel size="inline" icon={null} title="This file is long, so only its first part could be read." />}
        </div>
        <div class="qo-foot"><Kbd>↑↓</Kbd> look <Kbd>{formatShortcut("Enter")}</Kbd> go there <Kbd>esc</Kbd> back to where you were</div>
      </div>
    </>
  );
}

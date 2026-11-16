// Saved commands: search, insert or run, add and delete. Placeholders (`{{name}}`) are asked for before the text is typed.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Kbd } from "@mini/kit";
import { expandSnippet, placeholders, searchSnippets, type Snippet } from "./profiles";

export function SnippetPicker(props: {
  snippets: Snippet[];
  ended: boolean;
  /** Text to prefill a new snippet with (the selection). */
  draft?: string;
  /** Type the snippet's expanded text; `run` presses Enter after it. */
  onPick(text: string, run: boolean): void;
  onSave(next: Snippet[]): void;
  onClose(): void;
}) {
  const [q, setQ] = useState("");
  const [i, setI] = useState(0);
  const [adding, setAdding] = useState<Snippet | null>(props.draft ? { id: "", name: "", text: props.draft, run: false } : null);
  const [filling, setFilling] = useState<{ s: Snippet; values: Record<string, string> } | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const results = useMemo(() => searchSnippets(props.snippets, q), [props.snippets, q]);
  useLayoutEffect(() => { if (!adding && !filling) input.current?.focus(); }, [adding, filling]);
  useEffect(() => setI(0), [q]);

  const choose = (s: Snippet | undefined) => {
    if (!s || props.ended) return;
    const names = placeholders(s.text);
    if (names.length) { setFilling({ s, values: Object.fromEntries(names.map((n) => [n, ""])) }); return; }
    props.onPick(s.text, s.run);
  };
  const key = (e: KeyboardEvent) => {
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); if (adding || filling) { setAdding(null); setFilling(null); } else props.onClose(); return; }
    if (adding || filling) return;
    if (e.key === "ArrowDown") { e.preventDefault(); setI((x) => Math.min(results.length - 1, x + 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setI((x) => Math.max(0, x - 1)); }
    else if (e.key === "Enter") { e.preventDefault(); choose(results[i]); }
  };
  const save = () => {
    if (!adding || !adding.name.trim() || !adding.text.trim()) return;
    const s = { ...adding, id: adding.id || `s${Date.now().toString(36)}`, name: adding.name.trim() };
    props.onSave([...props.snippets.filter((x) => x.id !== s.id), s]);
    setAdding(null);
  };

  return (
    <div class="histpick snippick" role="dialog" aria-label="Snippets" onKeyDown={key} onClick={(e) => e.stopPropagation()}>
      {filling ? (
        <form class="snipform" onSubmit={(e) => { e.preventDefault(); const f = filling; setFilling(null); props.onPick(expandSnippet(f.s.text, f.values), f.s.run); }}>
          <div class="histn">Fill in “{filling.s.name}”</div>
          {Object.keys(filling.values).map((n, k) => (
            <label key={n} class="snipfield"><span>{n}</span>
              <input class="inp" autoFocus={k === 0} value={filling.values[n]} spellcheck={false}
                onInput={(e) => setFilling({ ...filling, values: { ...filling.values, [n]: (e.target as HTMLInputElement).value } })} /></label>
          ))}
          <pre class="pastepre">{expandSnippet(filling.s.text, filling.values)}</pre>
          <div class="snipacts"><button type="button" class="se-btn" onClick={() => setFilling(null)}>Back</button><button type="submit" class="se-btn primary">{filling.s.run ? "Run" : "Insert"}</button></div>
        </form>
      ) : adding ? (
        <form class="snipform" onSubmit={(e) => { e.preventDefault(); save(); }}>
          <div class="histn">{adding.id ? "Edit snippet" : "New snippet"}</div>
          <label class="snipfield"><span>Name</span><input class="inp" autoFocus value={adding.name} onInput={(e) => setAdding({ ...adding, name: (e.target as HTMLInputElement).value })} placeholder="Run the tests" /></label>
          <label class="snipfield"><span>Command</span><textarea class="inp" rows={3} spellcheck={false} value={adding.text} onInput={(e) => setAdding({ ...adding, text: (e.target as HTMLTextAreaElement).value })} placeholder="npm test -- {{pattern}}" /></label>
          <label class="snipcheck"><input type="checkbox" checked={adding.run} onChange={(e) => setAdding({ ...adding, run: (e.target as HTMLInputElement).checked })} /> Press Enter after typing it</label>
          <div class="histfoot">Use <code>{"{{name}}"}</code> for parts you fill in each time. Don't save passwords here.</div>
          <div class="snipacts"><button type="button" class="se-btn" onClick={() => setAdding(null)}>Cancel</button><button type="submit" class="se-btn primary" disabled={!adding.name.trim() || !adding.text.trim()}>Save</button></div>
        </form>
      ) : (
        <>
          <div class="snipbar">
            <input ref={input} class="inp histq" type="text" role="combobox" aria-expanded="true" aria-controls="snip-list" aria-label="Search snippets"
              aria-activedescendant={results.length ? `snip-o-${i}` : undefined} placeholder="Search snippets" spellcheck={false} autocomplete="off"
              value={q} onInput={(e) => setQ((e.target as HTMLInputElement).value)} />
            <button type="button" class="se-btn" onClick={() => setAdding({ id: "", name: "", text: "", run: false })}>New</button>
          </div>
          <div class="histn" aria-live="polite">{props.ended ? "This session has ended." : results.length ? `${results.length} snippet${results.length === 1 ? "" : "s"}` : props.snippets.length ? "No snippets match." : "No snippets yet. Save commands you run often."}</div>
          <div class="histlist" id="snip-list" role="listbox" aria-label="Snippets">
            {results.map((s, n) => (
              <div key={s.id} id={`snip-o-${n}`} class="hrow sniprow" role="option" aria-selected={n === i} onMouseMove={() => setI(n)} onClick={() => choose(s)}>
                <span class="snipname">{s.name}{s.run && <span class="snipbadge">runs</span>}</span>
                <code class="cmd">{s.text.split("\n")[0]}</code>
                <span class="snipedit">
                  <button type="button" class="linkbtn" onClick={(e) => { e.stopPropagation(); setAdding(s); }}>Edit</button>
                  <button type="button" class="linkbtn" onClick={(e) => { e.stopPropagation(); props.onSave(props.snippets.filter((x) => x.id !== s.id)); }}>Delete</button>
                </span>
              </div>
            ))}
          </div>
          <div class="histfoot"><Kbd>↑↓</Kbd> move <Kbd>↵</Kbd> insert (or run) <Kbd>esc</Kbd> close</div>
        </>
      )}
    </div>
  );
}

// Saved commands: search, insert or run, add and delete. Placeholders (`{{name}}`) are asked for before the text is typed.
import { useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Checkbox, Chip, Icon, Kbd, LinkButton, useExit, useFocusScope, formatShortcut } from "@mini/kit";
import { expandSnippet, placeholders, searchSnippets, snippetParts, worthSaving, type Snippet } from "./profiles";

/** `autofocus` works once per page, so a form's first field takes the keyboard itself. One function, so only a new field does. */
const takeFocus = (el: HTMLInputElement | null) => { el?.focus(); };

/** Lines of a snippet after the one its row shows. */
const moreLines = (text: string) => text.trim().split("\n").length - 1;

export function SnippetPicker(props: {
  snippets: Snippet[];
  ended: boolean;
  /** Recent commands, newest first: the longer ones are offered to save. Lines that look like secrets are never in it (history.ts). */
  history?: readonly string[];
  /** Text to prefill a new snippet with (the selection). */
  draft?: string;
  /** Type the snippet's expanded text; `run` presses Enter after it. */
  onPick(text: string, run: boolean): void;
  onSave(next: Snippet[]): void;
  onClose(): void;
}) {
  const [q, setQ] = useState("");
  const list = useRef({ from: props.snippets, current: props.snippets });
  if (list.current.from !== props.snippets) list.current = { from: props.snippets, current: props.snippets };
  const changeList = (next: Snippet[]) => {
    list.current.current = next;
    props.onSave(next);
  };
  const [i, paintSelection] = useState(0);
  const selection = useRef(0);
  const setI = (next: number) => { selection.current = next; paintSelection(next); };
  const settled = useRef(false);
  const [adding, paintAdding] = useState<Snippet | null>(props.draft ? { id: "", name: "", text: props.draft, run: false } : null);
  const draft = useRef(adding);
  const composingField = useRef<HTMLInputElement | HTMLTextAreaElement | null>(null);
  const setAdding = (next: Snippet | null) => {
    if (!next || !draft.current) composingField.current = null;
    draft.current = next;
    paintAdding(next);
  };
  const editAdding = (patch: Partial<Snippet>) => {
    if (draft.current) setAdding({ ...draft.current, ...patch });
  };
  // One "new" control at a time: the bar's New once snippets exist, the empty list's New snippet before that.
  const startNew = (text = "") => setAdding({ id: "", name: "", text, run: false });
  const offers = useMemo(() => (props.ended || q.trim() ? [] : worthSaving(props.history ?? [], props.snippets)), [props.history, props.snippets, props.ended, q]);
  type Fill = { s: Snippet; values: Record<string, string> };
  const [filling, paintFilling] = useState<Fill | null>(null);
  const currentFill = useRef<Fill | null>(null);
  const setFilling = (next: Fill | null) => {
    if (!next) composingField.current = null;
    currentFill.current = next;
    paintFilling(next);
  };
  const updateFill = (reviewed: Snippet, name: string, value: string) => {
    const current = currentFill.current;
    if (current?.s === reviewed) setFilling({ ...current, values: { ...current.values, [name]: value } });
  };
  const input = useRef<HTMLInputElement>(null);
  // The picker floats over the terminal, which answers no key while it is open: Tab stays inside, so Escape always closes it.
  const root = useRef<HTMLDivElement>(null);
  useExit(root);
  useFocusScope(root, { trap: true, restore: false, autofocus: false });
  const results = useMemo(() => searchSnippets(props.snippets, q), [props.snippets, q]);
  useLayoutEffect(() => { if (!adding && !filling) input.current?.focus(); }, [adding, filling]);

  const choose = (s: Snippet | undefined) => {
    if (!s || !list.current.current.includes(s) || props.ended || settled.current || composingField.current || draft.current || currentFill.current) return;
    const names = placeholders(s.text);
    if (names.length) { setFilling({ s, values: Object.fromEntries(names.map((n) => [n, ""])) }); return; }
    settled.current = true;
    props.onPick(s.text, s.run);
  };
  const key = (e: KeyboardEvent) => {
    if (settled.current || composingField.current || e.defaultPrevented || e.isComposing || e.keyCode === 229) return;
    if (e.key === "Escape") {
      e.preventDefault(); e.stopPropagation();
      if (e.repeat) return;
      if (draft.current || currentFill.current) { setAdding(null); setFilling(null); }
      else { settled.current = true; props.onClose(); }
      return;
    }
    if (draft.current || currentFill.current || e.target !== input.current) return;
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp" && e.key !== "Enter") return;
    const currentResults = searchSnippets(list.current.current, input.current?.value ?? q);
    if (e.key === "ArrowDown") { e.preventDefault(); setI(Math.max(0, Math.min(currentResults.length - 1, selection.current + 1))); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setI(Math.max(0, selection.current - 1)); }
    else if (e.key === "Enter") {
      e.preventDefault();
      if (!e.repeat && !e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey) choose(currentResults[selection.current]);
    }
  };
  const save = () => {
    const value = draft.current;
    if (!value || composingField.current || !value.name.trim() || !value.text.trim()) return;
    const s = { ...value, id: value.id || `s${Date.now().toString(36)}`, name: value.name.trim() };
    setAdding(null);
    changeList([...list.current.current.filter((x) => x.id !== s.id), s]);
  };

  return (
    <div ref={root} class="histpick snippick" role="dialog" aria-label="Snippets" onKeyDown={key} onClick={(e) => e.stopPropagation()}>
      {filling ? (
        <form class="snipform" onSubmit={(e) => {
          e.preventDefault();
          const current = currentFill.current;
          if (!current || composingField.current || props.ended || settled.current) return;
          settled.current = true;
          setFilling(null);
          props.onPick(expandSnippet(current.s.text, current.values), current.s.run);
        }}>
          <div class="histn">Fill in “{filling.s.name}”</div>
          {Object.keys(filling.values).map((n, k) => (
            <label key={n} class="snipfield"><span>{n}</span>
              <input class="inp" autoFocus={k === 0} ref={k === 0 ? takeFocus : undefined} value={filling.values[n]} spellcheck={false}
                onCompositionStart={(e) => { if (currentFill.current?.s === filling.s) composingField.current = e.currentTarget; }}
                onCompositionEnd={(e) => {
                  if (composingField.current !== e.currentTarget) return;
                  composingField.current = null;
                  updateFill(filling.s, n, e.currentTarget.value);
                }}
                onInput={(e) => updateFill(filling.s, n, e.currentTarget.value)} /></label>
          ))}
          <pre class="pastepre">{snippetParts(filling.s.text, filling.values).map((p, k) => (p.empty ? <span key={k} class="slot">{p.text}</span> : p.text))}</pre>
          <div class="snipacts"><Button size="sm" onClick={() => setFilling(null)}>Back</Button><Button size="sm" kind="primary" type="submit">{filling.s.run ? "Run" : "Insert"}</Button></div>
        </form>
      ) : adding ? (
        <form class="snipform" onSubmit={(e) => { e.preventDefault(); save(); }}>
          <div class="histn">{adding.id ? "Edit snippet" : "New snippet"}</div>
          <label class="snipfield"><span>Name</span><input class="inp words" autoFocus ref={takeFocus} value={adding.name} onInput={(e) => editAdding({ name: e.currentTarget.value })}
            onCompositionStart={(e) => { if (draft.current) composingField.current = e.currentTarget; }}
            onCompositionEnd={(e) => {
              if (composingField.current !== e.currentTarget) return;
              composingField.current = null; editAdding({ name: e.currentTarget.value });
            }} placeholder="Run the tests" /></label>
          <label class="snipfield"><span>Command</span><textarea class="inp" rows={3} spellcheck={false} value={adding.text} onInput={(e) => editAdding({ text: e.currentTarget.value })}
            onCompositionStart={(e) => { if (draft.current) composingField.current = e.currentTarget; }}
            onCompositionEnd={(e) => {
              if (composingField.current !== e.currentTarget) return;
              composingField.current = null; editAdding({ text: e.currentTarget.value });
            }} placeholder="npm test -- {{pattern}}" /></label>
          <Checkbox checked={adding.run} onChange={(run) => editAdding({ run })} label="Press Enter after typing it" />
          <div class="histfoot">Use <code>{"{{name}}"}</code> for parts you fill in each time. Don't save passwords here.</div>
          <div class="snipacts"><Button size="sm" onClick={() => setAdding(null)}>Cancel</Button><Button size="sm" kind="primary" type="submit" disabled={!adding.name.trim() || !adding.text.trim()}>Save</Button></div>
        </form>
      ) : (
        <>
          <div class="snipbar">
            <input ref={input} class="inp histq" type="text" role="combobox" aria-expanded="true" aria-controls="snip-list" aria-label="Search snippets"
              aria-activedescendant={results.length ? `snip-o-${i}` : undefined} placeholder="Search snippets" spellcheck={false} autocomplete="off"
              value={q} onInput={(e) => { setI(0); setQ(e.currentTarget.value); }}
              onCompositionStart={(e) => { if (!settled.current) composingField.current = e.currentTarget; }}
              onCompositionEnd={(e) => {
                if (composingField.current !== e.currentTarget) return;
                composingField.current = null; setI(0); setQ(e.currentTarget.value);
              }} />
            {props.snippets.length > 0 && <Button size="sm" onClick={() => startNew()}>New</Button>}
          </div>
          <div class="histn" aria-live="polite">{props.ended ? "This session has ended." : results.length ? `${results.length} snippet${results.length === 1 ? "" : "s"}` : props.snippets.length ? "No snippets match." : "No snippets yet. Save commands you run often."}</div>
          {props.snippets.length === 0 && !props.ended && <div><Button kind="primary" size="sm" icon="plus" onClick={() => startNew()}>New snippet</Button></div>}
          <div class="histlist" id="snip-list" role="listbox" aria-label="Snippets">
            {results.map((s, n) => (
              <div key={s.id} id={`snip-o-${n}`} class="hrow sniprow" role="option" aria-selected={n === i} onMouseMove={() => { if (input.current?.value === q) setI(n); }} onClick={() => { if (input.current?.value === q) choose(s); }}>
                <span class="snipname"><span title={s.name}>{s.name}</span>{s.run && <Chip size="sm">runs</Chip>}{moreLines(s.text) > 0 && <span class="snipmore">{moreLines(s.text) === 1 ? "and 1 more line" : `and ${moreLines(s.text)} more lines`}</span>}</span>
                <code class="cmd" title={s.text}>{s.text.trim().split("\n")[0]}</code>
                <span class="snipedit">
                  {/* The arrows pick a row; Tab then reaches that row's own buttons, not every row's. */}
                  <LinkButton tabIndex={n === i ? 0 : -1} onClick={(e) => { e.stopPropagation(); if (list.current.current.includes(s)) setAdding(s); }}>Edit</LinkButton>
                  <LinkButton tone="danger" tabIndex={n === i ? 0 : -1} onClick={(e) => {
                    e.stopPropagation();
                    if (settled.current || !list.current.current.includes(s)) return;
                    // The row goes, and its button with it: back to the search field, where the arrows and Escape work.
                    input.current?.focus();
                    changeList(list.current.current.filter(x => x.id !== s.id));
                  }}>Delete</LinkButton>
                </span>
              </div>
            ))}
          </div>
          {offers.length > 0 && (
            <div class="snipoffers" role="group" aria-label="Save a command you ran">
              <div class="histn">Save a command you ran</div>
              {offers.map((c) => <button key={c} type="button" class="hrow snipoffer" title={c} onClick={() => startNew(c)}><code class="cmd">{c}</code><Icon name="plus" size={13} /></button>)}
            </div>
          )}
          <div class="histfoot">{results.length > 0 && !props.ended && <><Kbd>↑↓</Kbd> move <Kbd>{formatShortcut("Enter")}</Kbd> insert (or run) </>}<Kbd>esc</Kbd> close</div>
        </>
      )}
    </div>
  );
}

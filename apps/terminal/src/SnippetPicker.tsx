// Saved commands: search, insert or run, add and delete. Placeholders (`{{name}}`) are asked for before the text is typed. In a team
// workspace the snippets the team shared stand under the person's own. A teammate wrote those, so they only ever go to the prompt.
import { useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Checkbox, Chip, Icon, Kbd, LinkButton, useExit, useFocusScope, formatShortcut } from "@mini/kit";
import { plainName, plainText } from "./commandShare";
import { expandSnippet, placeholders, searchSnippets, SNIPPET_MAX_CHARS, SNIPPETS_MAX, snippetParts, worthSaving, type Snippet } from "./profiles";
import type { TeamSnippet } from "./shareRoom";
import type { TeamSnippets } from "./teamShare";

/** `autofocus` works once per page, so a form's first field takes the keyboard itself. One function, so only a new field does. */
const takeFocus = (el: HTMLInputElement | null) => { el?.focus(); };

/** Lines of a snippet after the one its row shows. */
const moreLines = (text: string) => text.trim().split("\n").length - 1;

const isTeams = (s: Snippet | TeamSnippet): s is TeamSnippet => "key" in s;
const NONE: readonly TeamSnippet[] = [];

export function SnippetPicker(props: {
  snippets: Snippet[];
  ended: boolean;
  /** Recent commands, newest first: the longer ones are offered to save. Lines that look like secrets are never in it (history.ts). */
  history?: readonly string[];
  /** Text to prefill a new snippet with (the selection). */
  draft?: string;
  /** Secrets are covered in this session (Labs): how a line reads in the lists. What is inserted, run or edited is the snippet itself. */
  cover?: ((text: string) => string) | undefined;
  /** Type the snippet's expanded text; `run` presses Enter after it. */
  onPick(text: string, run: boolean): void;
  /** False when it could not be kept: the person has been told, and a new one is in its form again. */
  onSave(next: Snippet[]): void | Promise<boolean>;
  /** Absent in a personal workspace. `onPick` puts a text at the prompt without Enter; false when it did not. */
  team?: (TeamSnippets & { onPick(text: string): Promise<boolean> }) | undefined;
  onClose(): void;
}) {
  const { team } = props, shared = team?.list ?? NONE;
  const [q, setQ] = useState("");
  const list = useRef({ from: props.snippets, current: props.snippets });
  if (list.current.from !== props.snippets) list.current = { from: props.snippets, current: props.snippets };
  const changeList = (next: Snippet[]) => {
    list.current.current = next;
    return props.onSave(next);
  };
  /** The snippet just deleted and where it stood, for Undo. */
  const [gone, setGone] = useState<{ s: Snippet; at: number } | null>(null);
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
  const read = (text: string) => props.cover?.(text) ?? text;
  const offers = useMemo(() => (props.ended || q.trim() ? [] : worthSaving(props.history ?? [], props.snippets)), [props.history, props.snippets, props.ended, q]);
  type Fill = { s: Snippet | TeamSnippet; values: Record<string, string> };
  const [filling, paintFilling] = useState<Fill | null>(null);
  const currentFill = useRef<Fill | null>(null);
  const setFilling = (next: Fill | null) => {
    if (!next) composingField.current = null;
    currentFill.current = next;
    paintFilling(next);
  };
  const updateFill = (reviewed: Fill["s"], name: string, value: string) => {
    const current = currentFill.current;
    if (current?.s === reviewed) setFilling({ ...current, values: { ...current.values, [name]: value } });
  };
  const input = useRef<HTMLInputElement>(null);
  // The picker floats over the terminal, which answers no key while it is open: Tab stays inside, so Escape always closes it.
  const root = useRef<HTMLDivElement>(null);
  useExit(root);
  useFocusScope(root, { trap: true, restore: false, autofocus: false });
  const find = (own: readonly Snippet[], words: string) => [...searchSnippets(own, words), ...searchSnippets(shared, words)];
  const results = useMemo(() => find(props.snippets, q), [props.snippets, shared, q]);
  const any = props.snippets.length + shared.length > 0;
  // A teammate can take one away while the list is open.
  useLayoutEffect(() => { if (selection.current >= results.length) setI(Math.max(0, results.length - 1)); }, [shared]);
  const rows = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { rows.current?.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: "nearest" }); }, [i]);
  useLayoutEffect(() => { if (!adding && !filling) input.current?.focus(); }, [adding, filling]);

  const pick = (s: Snippet | TeamSnippet, text: string) => {
    settled.current = true;
    if (!isTeams(s)) props.onPick(text, s.run);
    // Not put there: the person has been told why, and the list stays for another.
    else void Promise.resolve(team?.onPick(text)).then((done) => { if (!done) settled.current = false; });
  };
  const choose = (s: Snippet | TeamSnippet | undefined) => {
    if (!s || !(isTeams(s) || list.current.current.includes(s)) || props.ended || settled.current || composingField.current || draft.current || currentFill.current) return;
    const names = placeholders(s.text);
    if (names.length) { setFilling({ s, values: Object.fromEntries(names.map((n) => [n, ""])) }); return; }
    pick(s, s.text);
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
    const by = { ArrowDown: 1, ArrowUp: -1, PageDown: 10, PageUp: -10 }[e.key];
    if (!by && e.key !== "Enter") return;
    const currentResults = find(list.current.current, input.current?.value ?? q);
    if (by) { e.preventDefault(); setI(Math.max(0, Math.min(currentResults.length - 1, selection.current + by))); }
    else if (e.key === "Enter") {
      e.preventDefault();
      if (!e.repeat && !e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey) choose(currentResults[selection.current]);
    }
  };
  /** Why it can't be saved as it stands: read back, a longer one would be cut in the middle of a command, and one too many would not be there. */
  const tooMuch = (value: Snippet): string | null => value.text.length > SNIPPET_MAX_CHARS ? `This is too long for a snippet (${SNIPPET_MAX_CHARS.toLocaleString("en-US")} characters at most). Save it as a script and call that from here.`
    : !value.id && list.current.current.length >= SNIPPETS_MAX ? `You have ${SNIPPETS_MAX} snippets, which is as many as Terminal keeps. Delete one first.` : null;
  const save = () => {
    const value = draft.current;
    if (!value || composingField.current || !value.name.trim() || !value.text.trim() || tooMuch(value)) return;
    const s = { ...value, id: value.id || `s${Date.now().toString(36)}`, name: value.name.trim() };
    setAdding(null);
    void Promise.resolve(changeList([...list.current.current.filter((x) => x.id !== s.id), s])).then((kept) => { if (kept === false && !draft.current && !currentFill.current && !settled.current) setAdding(value); });
  };

  const remove = (s: Snippet) => {
    const at = list.current.current.indexOf(s);
    if (at < 0) return;
    changeList(list.current.current.filter((x) => x.id !== s.id));
    setGone({ s, at });
  };
  const putBack = () => {
    if (!gone) return;
    const now = list.current.current;
    setGone(null);
    if (!now.some((x) => x.id === gone.s.id)) changeList([...now.slice(0, gone.at), gone.s, ...now.slice(gone.at)]);
  };

  /** The row's button goes, or a dialog opens over the list: the keyboard is at the search field, where the arrows and Escape work. */
  const act = (e: MouseEvent, f: () => void) => { e.stopPropagation(); if (settled.current) return; input.current?.focus(); f(); };
  const tools = (s: Snippet | TeamSnippet, tab: 0 | -1) => {
    if (isTeams(s)) {
      if (s.mine) return team?.canShare && <>
        <LinkButton label={`Change ${s.name}`} tabIndex={tab} onClick={(e) => act(e, () => team.onChange(s))}>Change</LinkButton>
        <LinkButton tone="danger" label={`Stop sharing ${s.name}`} tabIndex={tab} onClick={(e) => act(e, () => team.onStop(s))}>Stop sharing</LinkButton>
      </>;
      // Through the form, so the whole text is read before it is one of the person's own.
      return !props.snippets.some((x) => x.name === s.name && x.text === s.text)
        && <LinkButton label={`Save a copy of ${s.name}`} tabIndex={tab} onClick={(e) => { e.stopPropagation(); setAdding({ id: "", name: s.name, text: s.text, run: false }); }}>Save a copy</LinkButton>;
    }
    const name = plainName(s.name), text = plainText(s.text).trim(), already = shared.some((x) => x.mine && x.name === name && x.text === text);
    return <>
      <LinkButton label={`Edit ${s.name}`} tabIndex={tab} onClick={(e) => { e.stopPropagation(); if (list.current.current.includes(s)) setAdding(s); }}>Edit</LinkButton>
      {team?.canShare && !already && <LinkButton label={`Share ${s.name}…`} tabIndex={tab} onClick={(e) => act(e, () => team.onShare(s))}>Share…</LinkButton>}
      <LinkButton tone="danger" label={`Delete ${s.name}`} tabIndex={tab} onClick={(e) => act(e, () => remove(s))}>Delete</LinkButton>
    </>;
  };
  const row = (s: Snippet | TeamSnippet, n: number) => (
    <div key={isTeams(s) ? s.key : s.id} id={`snip-o-${n}`} class="hrow sniprow" role="option" aria-selected={n === i} onMouseMove={() => { if (input.current?.value === q) setI(n); }} onClick={() => { if (input.current?.value === q) choose(s); }}>
      <span class="snipname"><span title={s.name}>{s.name}</span>
        {isTeams(s) ? <span class="snipmore by">{s.mine ? "by you" : `by ${s.by}`}{s.waiting && ", not sent yet"}</span> : s.run && <Chip size="sm">runs</Chip>}
        {moreLines(s.text) > 0 && <span class="snipmore">{moreLines(s.text) === 1 ? "and 1 more line" : `and ${moreLines(s.text)} more lines`}</span>}</span>
      <code class="cmd" title={read(s.text)}>{read(s.text.trim().split("\n")[0] ?? "")}</code>
      {/* The arrows pick a row; Tab then reaches that row's own buttons, not every row's. */}
      <span class="snipedit">{tools(s, n === i ? 0 : -1)}</span>
    </div>
  );

  return (
    <div ref={root} class="histpick snippick" role="dialog" aria-label="Snippets" onKeyDown={key} onClick={(e) => e.stopPropagation()}>
      {filling ? (
        <form class="snipform" onSubmit={(e) => {
          e.preventDefault();
          const current = currentFill.current;
          if (!current || composingField.current || props.ended || settled.current) return;
          pick(current.s, expandSnippet(current.s.text, current.values));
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
          <div class="snipacts"><Button size="sm" onClick={() => setFilling(null)}>Back</Button><Button size="sm" kind="primary" type="submit">{!isTeams(filling.s) && filling.s.run ? "Run" : "Insert"}</Button></div>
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
          {tooMuch(adding) && <div class="histfoot" role="alert">{tooMuch(adding)}</div>}
          <div class="snipacts"><Button size="sm" onClick={() => setAdding(null)}>Cancel</Button><Button size="sm" kind="primary" type="submit" disabled={!adding.name.trim() || !adding.text.trim() || !!tooMuch(adding)}>Save</Button></div>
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
            {any && <Button size="sm" onClick={() => startNew()}>New</Button>}
          </div>
          <div class="histn" aria-live="polite">{props.ended ? "This session has ended." : results.length ? `${results.length} snippet${results.length === 1 ? "" : "s"}` : any ? "No snippets match." : "No snippets yet. Save commands you run often."}</div>
          {gone && <div class="histn" role="status">Deleted “{gone.s.name}”. <LinkButton onClick={(e) => act(e, putBack)}>Undo</LinkButton></div>}
          {!any && !props.ended && <div><Button kind="primary" size="sm" icon="plus" onClick={() => startNew()}>New snippet</Button></div>}
          <div ref={rows} class="histlist" id="snip-list" role="listbox" aria-label="Snippets">
            {results.map((s, n) => (isTeams(s) ? null : row(s, n)))}
            {team && results.some(isTeams) && (
              // biome-ignore lint/a11y/useSemanticElements: a group of a listbox's options, which no element of HTML is
              <div role="group" aria-label={`Shared with ${team.name}`}>
                <div class="histn snipgroup" aria-hidden="true">Shared with {team.name}</div>
                {results.map((s, n) => (isTeams(s) ? row(s, n) : null))}
              </div>
            )}
          </div>
          {team?.onRetry && <div class="histn" role="status">Could not reach your team's snippets. <LinkButton onClick={(e) => act(e, () => team.onRetry?.())}>Try again</LinkButton></div>}
          {offers.length > 0 && (
            <div class="snipoffers" role="group" aria-label="Save a command you ran">
              <div class="histn">Save a command you ran</div>
              {offers.map((c) => <button key={c} type="button" class="hrow snipoffer" title={read(c)} onClick={() => startNew(c)}><code class="cmd">{read(c)}</code><Icon name="plus" size={13} /></button>)}
            </div>
          )}
          <div class="histfoot">{results.length > 0 && !props.ended && <><Kbd>↑↓</Kbd> move <Kbd>{formatShortcut("Enter")}</Kbd> insert (or run) </>}<Kbd>esc</Kbd> close</div>
        </>
      )}
    </div>
  );
}

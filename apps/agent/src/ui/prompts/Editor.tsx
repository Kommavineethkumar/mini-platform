// Writing a prompt, or changing one: its name, its folder, its words, and what each blank asks for. A blank is made by a press (the
// words selected become one) or by typing {{its name}}. Beside the form stands the prompt as it will be read.
import { Banner, Button, Checkbox, Disclosure, Field, Icon, IconButton, Select, useFieldId } from "@mini/kit";
import type { RefObject } from "preact";
import { useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { APP_BLANKS, blanksIn, piecesOf, plainBlanks, PROMPT_LIMITS, readOptions, renameBlank, startDay, sayDay, type PromptDraft } from "../../core/promptLibrary";
import type { PromptBlank, PromptBlankKind } from "../../core/types";
import { canPick } from "../appMentions";
import type { Controller } from "../controller";
import type { PromptLibraryState } from "../controllerPrompts";
import { notesAction } from "../noteMentions";
import { KIND_WORDS, PromptWords } from "./parts";

export interface EditorHandle { save(): void }
type Wrong = NonNullable<ReturnType<Controller["prompts"]["problem"]>>;

/** Whether the app a blank asks for is here. */
export const canFill = (c: Pick<Controller, "state">, kind: PromptBlankKind): boolean =>
  !APP_BLANKS.includes(kind) || (kind === "note" ? !!notesAction(c.state.actions ?? [], "search") && !!notesAction(c.state.actions ?? [], "get") : canPick(c, kind as "task" | "event" | "app"));

/** A name for a new blank that none of the others has. */
function freeName(have: readonly PromptBlank[]): string {
  for (let n = 1; ; n++) { const name = `Blank ${n}`; if (!have.some((b) => b.name.toLowerCase() === name.toLowerCase())) return name; }
}

export function PromptEditor({ c, edit, folders, handle, onDirty, onSaved }: { c: Controller; edit: NonNullable<PromptLibraryState["edit"]>; folders: readonly string[]; handle: RefObject<EditorHandle>; onDirty: (dirty: boolean) => void; onSaved: (id: string, title: string) => void }) {
  const id = useFieldId("prompt");
  const [title, setTitle] = useState(edit.title);
  const [folder, setFolder] = useState(edit.folder);
  const [words, setWords] = useState(edit.words);
  const [name, setName] = useState(edit.name ?? "");
  const [fav, setFav] = useState(!!edit.fav);
  /** How each blank was set up, also one whose words are gone for the moment: typing its name again brings it back. */
  const [setUp, setSetUp] = useState<PromptBlank[]>(edit.blanks);
  const [wrong, setWrong] = useState<Wrong>();
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const box = useRef<HTMLTextAreaElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const caret = useRef<[number, number]>();
  const blanks = useMemo(() => blanksIn(words, setUp), [words, setUp]);
  const now = JSON.stringify([title, folder, words, name, fav, blanks]);
  const [opened] = useState(now);
  useLayoutEffect(() => onDirty(now !== opened), [now]);
  useLayoutEffect(() => {
    const at = caret.current;
    if (!at || !box.current) return;
    caret.current = undefined;
    box.current.focus();
    box.current.setSelectionRange(at[0], at[1]);
  }, [words]);

  const draft = (): PromptDraft => ({ ...(edit.id ? { id: edit.id } : {}), title, words, folder, blanks, fav, ...(name.trim() ? { name } : {}) });
  const save = async () => {
    if (saving) return;
    const p = c.prompts.problem(draft());
    setWrong(p);
    setError("");
    if (p) {
      requestAnimationFrame(() => root.current?.querySelector<HTMLElement>(p.at === "blank" ? `[data-blank="${CSS.escape((p.blank ?? "").toLowerCase())}"] [data-choices] input` : '[aria-invalid="true"]')?.focus());
      return;
    }
    setSaving(true);
    try { onSaved(await c.prompts.save(draft()), title.trim()); } catch (e) { setError(e instanceof Error ? e.message : String(e)); setSaving(false); }
  };
  useImperativeHandle(handle, () => ({ save: () => void save() }));

  /** Every blank as it is now, with one changed, and the ones whose words are gone as they were. */
  const keep = (was: PromptBlank | undefined, next: PromptBlank) => setSetUp((all) => {
    const now = [...blanks.filter((x) => x !== was), next];
    return [...all.filter((x) => !now.some((y) => y.name.toLowerCase() === x.name.toLowerCase())), ...now];
  });
  const change = (b: PromptBlank, p: Partial<PromptBlank>) => {
    const next = { ...b, ...p };
    for (const k of ["options", "start", "optional"] as const) if (next[k] === undefined) delete next[k];
    keep(b, next);
    // Choices written in the words themselves are this list from now on.
    if (/\{\{[^{}\n]*:/.test(words)) setWords((w) => plainBlanks(w));
    if (wrong?.at === "blank") setWrong(undefined);
  };
  const rename = (b: PromptBlank, to: string) => {
    const next = renameBlank(plainBlanks(words), b.name, to), made = blanksIn(next).map((x) => x.name);
    keep(b, { ...b, name: made[blanks.indexOf(b)] ?? b.name });
    setWords(next);
  };
  /** The words selected become a blank that starts with them; with none selected, a new one stands at the caret, its name selected to type over. */
  const addBlank = () => {
    const el = box.current;
    if (!el) return;
    const from = el.selectionStart, to = el.selectionEnd, picked = words.slice(from, to).trim();
    const fits = picked && !/[{}\n]/.test(picked) && picked.length <= PROMPT_LIMITS.option;
    const blank = freeName(blanks);
    if (fits) keep(undefined, { name: blank, kind: "text", start: picked });
    const lead = fits ? words.slice(from, to).indexOf(picked) : 0, at = fits ? from + lead : to, end = fits ? at + picked.length : to;
    setWords(`${words.slice(0, at)}{{${blank}}}${words.slice(end)}`);
    caret.current = [at + 2, at + 2 + blank.length];
  };
  const starts = useMemo(() => Object.fromEntries(blanks.map((b) => [b.name.toLowerCase(), b.kind === "date" ? sayDay(startDay(b.start, new Date())) : b.start ?? ""])), [blanks]);
  const kinds = (Object.keys(KIND_WORDS) as PromptBlankKind[]);

  const row = (b: PromptBlank, i: number) => {
    const bad = wrong?.at === "blank" && wrong.blank?.toLowerCase() === b.name.toLowerCase();
    return (
      // By place, not by name: renaming one must not take the box from under the keyboard.
      // biome-ignore lint/suspicious/noArrayIndexKey: see above
      <li key={i} class="pl-ask" data-blank={b.name.toLowerCase()}>
        <span class="pl-ask-icon" aria-hidden="true"><Icon name={KIND_WORDS[b.kind].icon} size={15} /></span>
        <BlankName value={b.name} others={blanks.filter((x) => x !== b).map((x) => x.name)} onName={(v) => rename(b, v)} />
        <Select ariaLabel={`What ${b.name} takes`} value={b.kind} options={kinds.filter((k) => k === b.kind || canFill(c, k)).map((k) => ({ value: k, label: KIND_WORDS[k].label }))}
          onChange={(kind) => change(b, { kind, options: kind === "choice" ? b.options ?? [] : undefined, start: APP_BLANKS.includes(kind) || kind === "date" || b.kind === "date" || kind === "choice" ? undefined : b.start })} />
        <div class="pl-ask-more">
          {b.kind === "choice" && <div data-choices="" style={{ flex: "2 1 200px" }}><Choices value={b.options ?? []} bad={bad ? wrong?.text : undefined} label={`Choices for ${b.name}`} onChange={(options) => change(b, { options, start: b.start && options.includes(b.start) ? b.start : undefined })} /></div>}
          {b.kind === "choice" && (b.options?.length ?? 0) > 1 && <Select width={150} ariaLabel={`${b.name} starts with`} value={b.start ?? ""} options={[{ value: "", label: "Starts empty" }, ...(b.options ?? []).map((o) => ({ value: o, label: `Starts as ${o}` }))]} onChange={(v) => change(b, { start: v || undefined })} />}
          {b.kind === "date" && <Select width={170} ariaLabel={`${b.name} starts with`} value={b.start ?? ""} options={[{ value: "", label: "Starts empty" }, { value: "today", label: "Starts as today" }, { value: "tomorrow", label: "Starts as tomorrow" }]} onChange={(v) => change(b, { start: v || undefined })} />}
          {(b.kind === "text" || b.kind === "long") && <div style={{ flex: "1 1 180px" }}><Field ariaLabel={`${b.name} starts with`} placeholder="Starts empty. Write what is usual" value={b.start ?? ""} onInput={(v) => change(b, { start: v.slice(0, PROMPT_LIMITS.option) || undefined })} /></div>}
          {APP_BLANKS.includes(b.kind) && <span class="pl-hint">You pick one, and the Agent can read it.</span>}
          <Checkbox size="sm" checked={!!b.optional} onChange={(on) => change(b, { optional: on || undefined })} label="Can stay empty" />
        </div>
      </li>
    );
  };

  return (
    <div ref={root} class="pl-edit">
      <div class="pl-form">
        {error && <Banner tone="danger" role="alert" onDismiss={() => setError("")}>{error}</Banner>}
        <div class="pl-two">
          <Field label="Name" value={title} placeholder="Weekly update" error={wrong?.at === "title" ? wrong.text : undefined} onInput={(v) => { setTitle(v.slice(0, PROMPT_LIMITS.title)); if (wrong?.at === "title") setWrong(undefined); }}
            trailing={<IconButton icon="star" size={15} label={fav ? "Take out of favourites" : "Add to favourites"} pressed={fav} onClick={() => setFav(!fav)} />} />
          <div class="pl-folder">
            <label class="lbl" for={`${id}-f`}>Folder</label>
            <input id={`${id}-f`} class="inp" list={`${id}-fs`} value={folder} maxLength={PROMPT_LIMITS.folder} placeholder="None" autocomplete="off" onInput={(e) => setFolder(e.currentTarget.value)} />
            <datalist id={`${id}-fs`}>{folders.map((f) => <option key={f} value={f} />)}</datalist>
          </div>
        </div>
        <div>
          <div class="pl-words-head">
            <label class="lbl" for={`${id}-w`}>What the Agent should do</label>
            {/* The press must not take the selection away before it is read. */}
            <span onMouseDown={(e) => e.preventDefault()}><Button size="sm" icon="plus" title="Select words first to turn them into a blank" disabled={blanks.length >= PROMPT_LIMITS.blanks} onClick={addBlank}>Add a blank</Button></span>
          </div>
          <div class="pl-write" data-bad={wrong?.at === "words" ? "" : undefined}>
            <div aria-hidden="true">{piecesOfAll(words, blanks)}{"\n"}</div>
            <textarea ref={box} id={`${id}-w`} value={words} maxLength={PROMPT_LIMITS.words} placeholder={"Write a reply to this message: {{Message}}\nTone: {{Tone: warm, formal}}"} aria-invalid={wrong?.at === "words" ? true : undefined} aria-describedby={`${id}-wd`}
              onInput={(e) => { setWords(e.currentTarget.value); if (wrong?.at === "words") setWrong(undefined); }} />
          </div>
          <p id={`${id}-wd`} class="hint" role={wrong?.at === "words" ? "alert" : undefined} style={wrong?.at === "words" ? { color: "var(--danger-ink)" } : undefined}>{wrong?.at === "words" ? wrong.text : <>A blank is asked for each time you use the prompt. Type <code>{"{{its name}}"}</code>, or select words and press Add a blank.</>}</p>
        </div>
        {blanks.length > 0 && <section aria-labelledby={`${id}-b`}>
          <h3 id={`${id}-b`} class="lbl">{blanks.length === 1 ? "The blank" : `The ${blanks.length} blanks`}</h3>
          <ul class="pl-asks">{blanks.map(row)}</ul>
        </section>}
        <Disclosure title="More details" defaultOpen={wrong?.at === "name"} {...(wrong?.at === "name" ? { open: true } : {})}>
          <Field label="What to type after /" value={name} placeholder="Made from the name" error={wrong?.at === "name" ? wrong.text : undefined} hint="In an empty message box, / and this finds the prompt." onInput={(v) => { setName(v.replace(/^\//, "").toLowerCase().replace(/\s+/g, "-").slice(0, 40)); if (wrong?.at === "name") setWrong(undefined); }} />
        </Disclosure>
      </div>
      <aside class="pl-shown" aria-label="How it reads">
        <h3 class="lbl">How it reads</h3>
        <div class="pl-paper">{words.trim() ? <PromptWords words={words} blanks={blanks} values={starts} /> : <span class="muted">Your prompt shows here as you write it.</span>}</div>
      </aside>
    </div>
  );
}

/** The words again under the ones being typed, with a mark behind each blank. The same letters, so that the two stand on each other. */
function piecesOfAll(words: string, blanks: readonly PromptBlank[]) {
  // The braces are part of what is typed, so the text is cut around whole marks.
  const out = [];
  let at = 0;
  for (const m of words.matchAll(/\{\{[^{}\n]{1,300}?\}\}/g)) {
    if (!piecesOf(m[0], blanks).some((p) => p.blank)) continue;
    out.push(words.slice(at, m.index), <mark key={m.index}>{m[0]}</mark>);
    at = m.index + m[0].length;
  }
  out.push(words.slice(at));
  return out;
}

/** A blank's name. What is typed goes into the words at once, unless it is empty or the name of another. */
function BlankName({ value, others, onName }: { value: string; others: readonly string[]; onName: (v: string) => void }) {
  const [typed, setTyped] = useState(value), given = useRef(value);
  if (given.current !== value) { given.current = value; if (typed.trim().toLowerCase() !== value.toLowerCase()) setTyped(value); }
  const taken = others.some((o) => o.toLowerCase() === typed.trim().toLowerCase());
  return <input class="inp" aria-label={`Name of the blank ${value}`} value={typed} maxLength={PROMPT_LIMITS.blankName} aria-invalid={taken || !typed.trim() ? true : undefined}
    onInput={(e) => {
      const v = e.currentTarget.value.replace(/[{}:|]/g, "");
      setTyped(v);
      if (v.trim() && !others.some((o) => o.toLowerCase() === v.trim().toLowerCase())) { given.current = v.trim(); onName(v); }
    }}
    onBlur={() => { if (!typed.trim() || taken) setTyped(value); }} />;
}

/** The choices as they are typed: a comma at the end is not lost while the next one is being thought of. */
function Choices({ value, bad, label, onChange }: { value: readonly string[]; bad?: string | undefined; label: string; onChange: (v: string[]) => void }) {
  const [typed, setTyped] = useState(value.join(", "));
  return <Field ariaLabel={label} placeholder="Friendly, formal, short" value={typed} error={bad} onInput={(v) => { setTyped(v); onChange(readOptions(v)); }} />;
}

// The form of a prompt with blanks: one box for each, made for what it takes, beside the message as it will read. Its main button puts
// the message in the message box; Send sends it from there at once. A note, a task, an event or an app picked here goes along as a
// chip, so the Agent reads the thing itself and not only its name.
import { Button, Chip, Dialog, Field, Icon, RadioGroup, Select, Spinner, TextArea, useFieldId } from "@mini/kit";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { APP_BLANKS, dayStamp, fillPrompt, missingBlanks, PROMPT_LIMITS, sayDay, startDay } from "../../core/promptLibrary";
import type { PromptBlank } from "../../core/types";
import { attachPick, findPicks, suggestPicks, type AppPick } from "../appMentions";
import type { Controller } from "../controller";
import type { PromptFillState } from "../controllerPrompts";
import { suggestNotes, type NotePick } from "../noteMentions";
import { canFill } from "./Editor";
import { KIND_WORDS, PromptTile, PromptWords } from "./parts";
import "./prompts.css";

/** What a box holds. `day`: the day itself, said in words in the message. `note`, `pick`: what goes along. */
interface Filled { text: string; day?: string; note?: NotePick; pick?: AppPick }
type Values = Record<string, Filled>;
const keyOf = (b: Pick<PromptBlank, "name">) => b.name.toLowerCase();
const WAIT_MS = 200, MOST = 6;
/** Choices up to here are buttons; more are a list to open. */
const BUTTONS = 5;

function begin(fill: PromptFillState, now: Date): Values {
  const out: Values = {};
  for (const b of fill.prompt.blanks) {
    const day = b.kind === "date" ? startDay(b.start, now) : "";
    out[keyOf(b)] = b.kind === "date" ? { text: day && sayDay(day), day } : { text: APP_BLANKS.includes(b.kind) ? "" : b.start ?? "" };
  }
  // Words typed after the prompt's name are the answer to its first question in words.
  const first = fill.prompt.blanks.find((b) => b.kind === "text" || b.kind === "long");
  if (fill.start && first) out[keyOf(first)] = { text: fill.start };
  return out;
}

export function PromptFillIn({ c, fill, running }: { c: Controller; fill: PromptFillState; running: boolean }) {
  const { prompt } = fill, id = useFieldId("fill");
  const [values, setValues] = useState<Values>(() => begin(fill, new Date()));
  const [missing, setMissing] = useState<ReadonlySet<string>>(new Set());
  const [on, setOn] = useState<string>();
  const [busy, setBusy] = useState<"put" | "send">();
  const root = useRef<HTMLDivElement>(null);
  const said = useMemo(() => Object.fromEntries(Object.entries(values).map(([k, v]) => [k, v.text.trim()])), [values]);
  const put = (b: PromptBlank, v: Filled) => {
    setValues((all) => ({ ...all, [keyOf(b)]: v }));
    if (missing.has(keyOf(b)) && v.text.trim()) setMissing((m) => new Set([...m].filter((x) => x !== keyOf(b))));
  };
  const left = missingBlanks(prompt.blanks, said);
  const goTo = (key: string) => root.current?.querySelector<HTMLElement>(`[data-ask="${CSS.escape(key)}"] :is(input, textarea, select, [role="radio"][tabindex="0"])`)?.focus();

  // The first box that still needs an answer has the keyboard.
  useEffect(() => { requestAnimationFrame(() => goTo(keyOf(left[0] ?? prompt.blanks[0] ?? { name: "" }))); }, []);

  const finish = async (go: boolean) => {
    if (busy) return;
    if (left.length) { setMissing(new Set(left.map(keyOf))); goTo(keyOf(left[0]!)); return; }
    setBusy(go ? "send" : "put");
    c.set({ error: undefined });
    for (const { note, pick } of Object.values(values)) {
      if (note) await c.attachNote(note.id, note.title);
      else if (pick) await attachPick(c, pick);
    }
    // What could not be read is said over the message box, so the message waits there and is not sent without it.
    c.prompts.put(prompt, fillPrompt(prompt.words, prompt.blanks, said), go && !c.state.error);
  };
  /** Enter in a one-line box goes on: to the next box without an answer, and from the last one into the message box. */
  const after = (b: PromptBlank) => prompt.blanks.slice(prompt.blanks.indexOf(b) + 1).find((x) => !said[keyOf(x)]);
  const next = (b: PromptBlank) => { const to = after(b); if (to) goTo(keyOf(to)); else void finish(false); };
  /** Something was picked: the keyboard goes on too, and waits on the main button when that was the last. */
  const pickedOne = (b: PromptBlank) => {
    const to = after(b);
    if (to) goTo(keyOf(to)); else root.current?.closest('[role="dialog"]')?.querySelector<HTMLElement>(".pl-put")?.focus();
  };

  const ask = (b: PromptBlank) => {
    const key = keyOf(b), v = values[key] ?? { text: "" }, bad = missing.has(key), error = bad ? "Fill this in first." : undefined;
    const label = `${b.name}${b.optional ? " (optional)" : ""}`;
    const options = b.options ?? [];
    return (
      <div key={key} class="pl-q" data-ask={key} onFocusIn={() => setOn(key)}>
        {b.kind === "long" ? <TextArea label={label} rows={3} value={v.text} error={error} maxLength={PROMPT_LIMITS.words} onInput={(text) => put(b, { text })} />
          : b.kind === "date" ? <div class="pl-day">
            <Field label={label} type="date" value={v.day ?? ""} error={error} width="fit-content" onInput={(day) => put(b, { day, text: sayDay(day) })} onEnter={() => next(b)} />
            <span class="pl-quick">{([["Today", 0], ["Tomorrow", 1], ["In a week", 7]] as const).map(([word, days]) => {
              const n = new Date(), day = dayStamp(new Date(n.getFullYear(), n.getMonth(), n.getDate() + days));
              return <button key={word} type="button" class="pick" aria-label={`${b.name}: ${word}`} aria-pressed={v.day === day} onClick={() => put(b, { day, text: sayDay(day) })}>{word}</button>;
            })}</span>
          </div>
            : b.kind === "choice" && options.length <= BUTTONS ? <>
              <span class="lbl" id={`${id}-${key}`}>{label}</span>
              <RadioGroup class="pl-choices" labelledBy={`${id}-${key}`}>
                {options.map((o) => <button key={o} type="button" role="radio" aria-checked={v.text === o} class="pl-choice" onClick={() => put(b, { text: b.optional && v.text === o ? "" : o })}>{o}</button>)}
              </RadioGroup>
              {error && <div class="hint" role="alert" style={{ color: "var(--danger-ink)" }}>Choose one.</div>}
            </>
              : b.kind === "choice" ? <Select label={label} value={v.text} invalid={bad} hint={bad ? "Choose one." : undefined} options={[{ value: "", label: b.optional ? "None" : "Choose…" }, ...options.map((o) => ({ value: o, label: o }))]} onChange={(text) => put(b, { text })} />
                : APP_BLANKS.includes(b.kind) && canFill(c, b.kind) ? <PickOne c={c} b={b} label={label} value={v} error={error} onPick={(x) => put(b, x)} onNext={() => next(b)} onTaken={() => pickedOne(b)} />
                  : <Field label={label} value={v.text} error={error} hint={APP_BLANKS.includes(b.kind) ? "That app is not here, so write its name." : undefined} onInput={(text) => put(b, { text })} onEnter={() => next(b)} />}
      </div>
    );
  };

  const typed = Object.values(values).map((v) => v.text);
  // Escape in a list of things to pick from closes that list first.
  return (
    <Dialog class="pl-dialog pl-filling" width={820} title={prompt.title} sub="Fill in the blanks. You can still change the message before it goes." label={prompt.title} typed={busy ? undefined : typed} canEscape={() => !root.current?.querySelector('[role="combobox"][aria-expanded="true"]')} onClose={() => c.prompts.closeFill()}
      footer={<>
        <span class="pl-left" role="status">{left.length ? `${left.length} left to fill in` : "All filled in"}</span>
        <span style={{ flex: 1 }} />
        <Button onClick={() => c.prompts.closeFill()}>Cancel</Button>
        {!running && <Button icon="send" busy={busy === "send"} onClick={() => void finish(true)}>Send now</Button>}
        <Button kind="primary" class="pl-put" busy={busy === "put"} onClick={() => void finish(false)}>Put in the message box</Button>
      </>}>
      <div ref={root} class="pl-edit">
        <div class="pl-form">{prompt.blanks.map(ask)}</div>
        <aside class="pl-shown" aria-label="Your message">
          <h3 class="lbl">Your message</h3>
          <div class="pl-paper"><PromptWords words={prompt.words} blanks={prompt.blanks} values={said} {...(on ? { at: on } : {})} /></div>
          <div class="pl-from"><PromptTile p={prompt} /><span>{prompt.folder || "Prompt"}<small>/{prompt.name}</small></span></div>
        </aside>
      </div>
    </Dialog>
  );
}

type Row = { id: string; title: string; sub?: string; value: Filled };

/** A box that finds something in another app of Mini as its name is typed, and holds the one that was picked. */
function PickOne({ c, b, label, value, error, onPick, onNext, onTaken }: { c: Controller; b: PromptBlank; label: string; value: Filled; error: string | undefined; onPick: (v: Filled) => void; onNext: () => void; onTaken: () => void }) {
  const id = useFieldId("pick"), kind = b.kind as "note" | "task" | "event" | "app";
  const [q, setQ] = useState("");
  const [found, setFound] = useState<{ q: string; rows: Row[]; silent?: boolean }>();
  const [open, setOpen] = useState(false);
  const [sel, setSel] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const picked = value.note ?? value.pick;
  useEffect(() => {
    if (!open || picked) return;
    let stale = false;
    const t = setTimeout(() => {
      const rows = kind === "note"
        ? c.findNotes(q).then((n) => n && suggestNotes(n, q, new Set(), true).map((x): Row => ({ id: x.id, title: x.title, value: { text: `“${x.title}”`, note: x } })))
        : findPicks(c, kind, q).then((n) => n && suggestPicks(n, q, new Set(), true).map((x, i): Row => ({ id: `${x.from.id}:${i}`, title: x.title, sub: x.sub, value: { text: `“${x.title}”`, pick: x } })));
      void rows.catch(() => undefined).then((r) => { if (!stale) { setFound({ q, rows: (r ?? []).slice(0, MOST), ...(r ? {} : { silent: true }) }); setSel(0); } });
    }, found ? WAIT_MS : 0);
    return () => { stale = true; clearTimeout(t); };
  }, [open, q, kind, !!picked]);
  const take = (r: Row) => { setOpen(false); setQ(""); onPick(r.value); requestAnimationFrame(onTaken); };
  if (picked) {
    return (
      <div id={`${id}-chip`}>
        <span class="lbl">{label}</span>
        <div class="pl-picked"><Chip icon={KIND_WORDS[b.kind].icon} removeLabel={`Pick another for ${b.name}`} onRemove={() => { onPick({ text: "" }); setOpen(true); requestAnimationFrame(() => input.current?.focus()); }}>{picked.title}</Chip><span class="pl-hint">Goes along, so the Agent can read it.</span></div>
      </div>
    );
  }
  const rows = open ? found?.rows ?? [] : [], waiting = open && found?.q !== q;
  return (
    <div class="pl-find" onFocusOut={(e) => { if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node | null)) setOpen(false); }}>
      <label class="lbl" for={id}>{label}</label>
      <div style={{ position: "relative" }}>
        <input ref={input} id={id} class="inp" role="combobox" autocomplete="off" aria-autocomplete="list" aria-expanded={rows.length > 0} aria-controls={`${id}-l`} aria-activedescendant={rows[sel] ? `${id}-${sel}` : undefined} aria-invalid={error ? true : undefined} aria-describedby={`${id}-d`}
          placeholder={kind === "note" ? "Find a note by its name" : kind === "task" ? "Find a task on your board" : kind === "event" ? "Find an event of the next 30 days" : "Find an app you are making"}
          value={q} onFocus={() => setOpen(true)} onClick={() => setOpen(true)} onInput={(e) => { setQ(e.currentTarget.value); setOpen(true); }}
          onKeyDown={(e) => {
            if (e.isComposing) return;
            const r = rows[sel];
            if ((e.key === "ArrowDown" || e.key === "ArrowUp") && rows.length) { e.preventDefault(); setSel((sel + (e.key === "ArrowDown" ? 1 : -1) + rows.length) % rows.length); }
            else if (e.key === "Enter" && !e.metaKey && !e.ctrlKey) { e.preventDefault(); if (r && !waiting) take(r); else if (!open) onNext(); }
            else if (e.key === "Escape" && open && rows.length) { e.preventDefault(); e.stopPropagation(); setOpen(false); }
          }} />
        {waiting && <span class="pl-spin"><Spinner size={12} /></span>}
      </div>
      {rows.length > 0 && <div id={`${id}-l`} role="listbox" aria-label={b.name} class="pl-rows">
        {rows.map((r, i) => <button key={r.id} id={`${id}-${i}`} type="button" role="option" tabIndex={-1} aria-selected={i === sel} class="mrow" onMouseDown={(e) => { e.preventDefault(); take(r); }}>
          <span class="l"><Icon name={KIND_WORDS[b.kind].icon} size={14} />{r.title}</span>{r.sub && <span class="s">{r.sub}</span>}
        </button>)}
      </div>}
      <div id={`${id}-d`} class="hint" role={error ? "alert" : "status"} style={error ? { color: "var(--danger-ink)" } : undefined}>
        {error ? "Pick one first." : open && found && !waiting && !rows.length ? (found.silent ? "It could not be looked up right now." : q ? `Nothing matches “${q}”.` : "There is nothing to pick yet. Write its name instead.") : ""}
      </div>
      {open && found && !waiting && !rows.length && q.trim() && <Button size="sm" onClick={() => { setOpen(false); onPick({ text: q.trim() }); onNext(); }}>Use “{q.trim()}” as it is</Button>}
      {!open && value.text && <span class="pl-hint">Uses “{value.text}” as it is.</span>}
    </div>
  );
}

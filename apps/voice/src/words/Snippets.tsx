// Saved texts: a phrase to say, and what is written in its place.
import { useEffect, useId, useLayoutEffect, useRef, useState } from "preact/hooks";
import { BLANKS, filled, phraseKey, type Snippet } from "@mini/sdk/dictation";
import { Button, Empty, Field, IconButton, TextArea, useListMotion } from "@mini/kit";
import { useKeepFocus } from "@mini/kit/src/keepFocus";
import { PHRASE_MAX, snippetProblem, TEXT_MAX, withoutSnippet, withSnippet } from "./lexicon";
import type { Words } from "./useWords";
import { FAILED, type Say } from "./say";

const STARTS: readonly Snippet[] = [{ say: "my home address", text: "" }, { say: "my email sign off", text: "Best regards,\n" }, { say: "my meeting link", text: "https://" }, { say: "today's heading", text: "{day}, {date}" }];
const hasBlank = (t: string) => filled(t, new Date(2000, 0, 1)) !== t;

export function Snippets({ words, find, say }: { words: Words; find: string; say: Say }) {
  const list = words.now.snippets, [edit, setEdit] = useState<{ was?: string; from: Snippet } | null>(null);
  const root = useRef<HTMLDivElement>(null), rows = useRef<HTMLUListElement>(null);
  const q = find.trim().toLowerCase(), shown = q ? list.filter((s) => `${s.say} ${s.text}`.toLowerCase().includes(q)) : list;
  useListMotion(rows, shown.map((s) => phraseKey(s.say)));
  useKeepFocus(root, ({ at }) => { const left = root.current?.querySelectorAll<HTMLElement>("li") ?? []; return left[Math.min(at, left.length - 1)]?.querySelector<HTMLElement>("button") ?? root.current?.querySelector<HTMLElement>(".wx-add"); }, { rows: "li" });
  const close = () => { setEdit(null); requestAnimationFrame(() => root.current?.querySelector<HTMLElement>(".wx-add")?.focus()); };
  const save = async (s: Snippet, was?: string): Promise<string> => {
    let why = "";
    const done = await words.change((now) => { why = snippetProblem(now.snippets, s, was); const next = why ? null : withSnippet(now.snippets, s, was); return next && { snippets: next }; }).catch(() => null);
    if (done === null) return FAILED;
    if (!done) return why || FAILED;
    say(was ? `Changed “${s.say.trim()}”.` : `Say “${s.say.trim()}” and Voice writes your text.`);
    close();
    return "";
  };
  const remove = async (s: Snippet) => {
    const at = list.findIndex((x) => x.say === s.say);
    if (!(await words.change((now) => ({ snippets: withoutSnippet(now.snippets, s.say) })).catch(() => false))) { say(FAILED); return; }
    say(`Removed “${s.say}”.`, async () => { await words.change((now) => (now.snippets.some((x) => phraseKey(x.say) === phraseKey(s.say)) ? null : { snippets: [...now.snippets.slice(0, at), s, ...now.snippets.slice(at)] })); });
  };
  return (
    <div ref={root} class="wx-panel">
      {edit && <Editor key={edit.was ?? "new"} from={edit.from} was={edit.was} list={list} onSave={(s) => save(s, edit.was)} onClose={close} />}
      {!edit && list.length > 0 && <div class="wx-panel-top"><p class="sub">Say the phrase anywhere in a sentence. Say “literal” before it to keep the phrase itself.</p><Button size="sm" kind="primary" class="wx-add" icon="plus" onClick={() => setEdit({ from: { say: "", text: "" } })}>New snippet</Button></div>}
      {!edit && list.length === 0 && (
        <Empty icon="text" level={3} title="Say a little, write a lot" sub="Pick a phrase and the text it stands for. When you say the phrase, Voice writes the text."
          action={<div class="wx-starts">{STARTS.map((s) => <Button key={s.say} size="sm" class="wx-add" onClick={() => setEdit({ from: s })}>{`“${s.say}”`}</Button>)}<Button size="sm" kind="primary" icon="plus" onClick={() => setEdit({ from: { say: "", text: "" } })}>New snippet</Button></div>} />
      )}
      <span class="sr-only" role="status">{!q || !list.length ? "" : shown.length ? `${shown.length} ${shown.length === 1 ? "snippet" : "snippets"} found` : `No snippet has “${find.trim()}”.`}</span>
      {shown.length > 0 && (
        // biome-ignore lint/a11y/noRedundantRoles: WebKit drops the list role of a list drawn without markers, so it is given back.
        <ul ref={rows} role="list" class="wx-list" aria-label="Your snippets">{shown.filter((s) => s.say !== edit?.was).map((s) => (
          <li key={phraseKey(s.say)} data-flip-key={phraseKey(s.say)} class="wx-snip">
            <div class="wx-snip-words"><div class="wx-phrase">“{s.say}”</div><p class="wx-text" dir="auto">{s.text}</p></div>
            <IconButton icon="edit" label={`Change “${s.say}”`} onClick={() => setEdit({ was: s.say, from: s })} />
            <IconButton icon="trash" label={`Remove “${s.say}”`} onClick={() => void remove(s)} />
          </li>
        ))}</ul>
      )}
      {q && list.length > 0 && !shown.length && <p class="sub wx-none">No snippet has “{find.trim()}”.</p>}
    </div>
  );
}

function Editor({ from, was, list, onSave, onClose }: { from: Snippet; was?: string; list: readonly Snippet[]; onSave: (s: Snippet) => Promise<string>; onClose: () => void }) {
  const [phrase, setPhrase] = useState(from.say), [text, setText] = useState(from.text), [err, setErr] = useState(""), [busy, setBusy] = useState(false);
  const form = useRef<HTMLFormElement>(null), id = useId();
  const box = () => form.current?.querySelector("textarea") ?? null;
  useLayoutEffect(() => { (from.say ? box() : form.current?.querySelector("input"))?.focus(); const b = box(); if (from.say && b) b.setSelectionRange(b.value.length, b.value.length); }, []);
  useEffect(() => setErr(""), [phrase, text]);
  const save = async () => {
    if (busy) return;
    const why = snippetProblem(list, { say: phrase, text }, was);
    if (why) { setErr(why); return; }
    setBusy(true);
    const wrong = await onSave({ say: phrase, text });
    setBusy(false); setErr(wrong);
  };
  const put = (name: string) => {
    const b = box(), a = b?.selectionStart ?? text.length, z = b?.selectionEnd ?? a, next = `${text.slice(0, a)}{${name}}${text.slice(z)}`;
    if (next.length > TEXT_MAX) return;
    setText(next);
    requestAnimationFrame(() => { const at = a + name.length + 2; b?.focus(); b?.setSelectionRange(at, at); });
  };
  return (
    <form ref={form} class="vcard wx-edit" aria-labelledby={`${id}-h`} onSubmit={(e) => { e.preventDefault(); void save(); }}
      onKeyDown={(e) => { if (e.isComposing) return; if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); onClose(); } else if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); void save(); } }}>
      <h3 id={`${id}-h`}>{was ? "Change this snippet" : "New snippet"}</h3>
      <Field label="When you say" value={phrase} onInput={(v) => setPhrase(v.slice(0, PHRASE_MAX))} placeholder="my home address" />
      <TextArea label="Voice writes" rows={3} value={text} maxLength={TEXT_MAX} onInput={setText} placeholder="12 Lake Road, Pune 411001" />
      <fieldset class="wx-blanks"><legend class="sub">Fill in when you say it</legend>{BLANKS.map((b) => <button key={b.name} type="button" class="wx-blank" aria-label={`Put in ${b.what}`} title={b.what} onClick={() => put(b.name)}>{b.name}</button>)}</fieldset>
      {hasBlank(text) && <p class="sub wx-today">Now it would write: <span dir="auto">{filled(text)}</span></p>}
      {err && <p class="wx-err" role="alert">{err}</p>}
      <div class="btns"><Button size="sm" kind="primary" type="submit" busy={busy} disabled={busy}>Save</Button><Button size="sm" kind="ghost" onClick={onClose}>Cancel</Button></div>
    </form>
  );
}

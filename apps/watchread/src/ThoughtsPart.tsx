// On a title's page: the thoughts and lines that were kept from it, the last one first, and the box for another. Where they are now
// stands in the box already, so that one press keeps a line with its page.
import { BusyButton, Button, Checkbox, ErrorNote, Field, IconButton, TextArea, useKeepFocus, useListMotion } from "@mini/kit";
import { mini } from "@mini/sdk";
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { explain, watchread } from "./api";
import { dateText } from "./days";
import { useEscapeHere } from "./escapeHere";
import { atText, type Row } from "./rows";
import type { Thought } from "./thoughts";
import type { Undo } from "./worker";

/** In sight before the others are asked for. */
const SHOWN = 4;
/** One change can write several records: they are read once. */
const GATHER_MS = 60;

function useThoughts(id: string): { all: Thought[] | null; error: string; reload: () => Promise<void> } {
  const [state, setState] = useState<{ all: Thought[] | null; error: string }>({ all: null, error: "" }), turn = useRef(0);
  const reload = useCallback(async () => {
    const mine = ++turn.current;
    try { const { thoughts } = await watchread.call("watchread.thoughts.list.v1", { id }); if (mine === turn.current) setState({ all: thoughts, error: "" }); } catch (e) { if (mine === turn.current) setState((s) => ({ ...s, error: explain(e) })); }
  }, [id]);
  useEffect(() => {
    void reload();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const off = mini.on("storage.changed", (e) => { const c = e as { appId?: string; workspace?: string }; if (c.appId === mini.app.id && c.workspace === mini.context.workspace) { clearTimeout(timer); timer = setTimeout(() => void reload(), GATHER_MS); } });
    return () => { turn.current++; clearTimeout(timer); off(); };
  }, [reload]);
  return { ...state, reload };
}

/** What was typed for a title and not kept yet: it is there again when the page was closed over it. */
const drafts = new Map<string, { text: string; at: string; quote: boolean }>();

function ThoughtForm({ was, title, at: here, onSave, onClose }: { was?: Thought; title: string; at: string; onSave: (f: { text: string; at: string; quote: boolean }) => Promise<void>; onClose: () => void }) {
  const [text, setText] = useState(was?.text ?? drafts.get(title)?.text ?? ""), [at, setAt] = useState(was ? was.at ?? "" : drafts.get(title)?.at ?? here), [quote, setQuote] = useState(was ? !!was.quote : !!drafts.get(title)?.quote), [busy, setBusy] = useState(false), [error, setError] = useState(""), form = useRef<HTMLFormElement>(null);
  useEffect(() => form.current?.querySelector("textarea")?.focus(), []);
  useEffect(() => { if (was) return; if (text.trim()) drafts.set(title, { text, at, quote }); else drafts.delete(title); }, [text, at, quote]);
  const leave = () => { if (!was) drafts.delete(title); onClose(); };
  // With words in it Escape does nothing, so that none are lost.
  useEscapeHere(form, true, () => { if (was ? text === was.text : !text.trim()) leave(); });
  async function save() {
    if (busy) return;
    if (!text.trim()) { setError("Write down what you want to keep first."); form.current?.querySelector("textarea")?.focus(); return; }
    setBusy(true); setError("");
    try { drafts.delete(title); await onSave({ text, at, quote }); } catch (e) { if (!was) drafts.set(title, { text, at, quote }); setError(explain(e)); setBusy(false); }
  }
  return (
    <form ref={form} class="wr-thought-form" onSubmit={(e) => { e.preventDefault(); void save(); }} onKeyDown={(e) => {
      if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && !e.repeat) { e.preventDefault(); void save(); }
    }}>
      <TextArea label="What do you want to keep" value={text} onInput={(v) => { setText(v); setError(""); }} rows={3} placeholder="A thought, or a line you liked" invalid={!!error && !text.trim()} describedBy="wr-thought-says" />
      <Checkbox checked={quote} onChange={setQuote} label="These are its own words" />
      <Field label="Where in it (optional)" value={at} onInput={setAt} placeholder="Page 143" onEnter={() => void save()} />
      <ErrorNote id="wr-thought-says" error={error} />
      <div class="wr-acts"><BusyButton kind="primary" busy={busy} busyLabel="Saving…" onClick={() => void save()}>{was ? "Save changes" : "Keep it"}</BusyButton><Button onClick={leave}>Cancel</Button></div>
    </form>
  );
}

export function ThoughtsPart({ row, today, say }: { row: Row; today: string; say: (text: string, undo?: Undo | null) => void }) {
  const { all, error, reload } = useThoughts(row.id), [open, setOpen] = useState<"new" | string | null>(null), [every, setEvery] = useState(false), part = useRef<HTMLElement>(null), list = useRef<HTMLUListElement>(null);
  useKeepFocus(part);
  const shown = !all ? [] : every || all.length <= SHOWN + 1 ? all : all.slice(0, SHOWN), { episodes: _e, chapters: _c, pages: _p, ...place } = row;
  useListMotion(list, shown.map((t) => t.id), { ready: !!all });
  // The keyboard goes back to where the form was opened from.
  const close = (back: string) => { setOpen(null); requestAnimationFrame(() => part.current?.querySelector<HTMLElement>(back)?.focus()); };
  async function save(f: { text: string; at: string; quote: boolean }, was?: Thought) {
    const { undo } = was ? await watchread.call("watchread.thoughts.change.v1", { id: row.id, thought: was.id, ...f }) : await watchread.call("watchread.thoughts.add.v1", { id: row.id, ...f });
    await reload();
    close(was ? `[data-thought="${CSS.escape(was.id)}"] button` : ".wr-keep");
    if (was) say("Saved", undo);
  }
  async function remove(t: Thought) { try { const { undo } = await watchread.call("watchread.thoughts.delete.v1", { id: row.id, thought: t.id }); await reload(); say("Deleted what you kept", undo); } catch (e) { say(explain(e)); } }
  // Before it is begun there is nothing to keep from it, unless it was put back.
  if (row.state === "waiting" && !all?.length) return null;
  return (
    <section ref={part} aria-labelledby="wr-thoughts">
      <div class="wr-part-head"><h3 class="lbl" id="wr-thoughts">Thoughts and lines{!!all?.length && <span class="wr-count num"> {all.length}</span>}</h3>{open !== "new" && <Button size="sm" kind="ghost" icon="plus" class="wr-keep" onClick={() => setOpen("new")}>Keep one</Button>}</div>
      {open === "new" && <ThoughtForm title={row.id} at={row.state === "underway" ? atText(place) ?? "" : ""} onSave={(f) => save(f)} onClose={() => close(".wr-keep")} />}
      <ErrorNote error={error} />
      {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
      {shown.length > 0 && <ul ref={list} role="list" class="wr-thoughts">{shown.map((t) => <li key={t.id} data-id={t.id} data-flip-key={t.id} data-thought={t.id} data-kind={row.kind} data-quote={t.quote ? "" : undefined}>
        {open === t.id ? <ThoughtForm was={t} title={row.id} at="" onSave={(f) => save(f, t)} onClose={() => close(`[data-thought="${CSS.escape(t.id)}"] button`)} /> : <>
          <p class="wr-thought">{t.quote ? `“${t.text}”` : t.text}</p>
          <div class="wr-thought-foot"><span class="muted">{[t.at, dateText(t.on, today)].filter(Boolean).join(" · ")}</span><IconButton icon="edit" label={`Change: ${t.text.slice(0, 40)}`} onClick={() => setOpen(t.id)} /><IconButton icon="x" label={`Delete: ${t.text.slice(0, 40)}`} onClick={() => void remove(t)} /></div>
        </>}
      </li>)}</ul>}
      {all && shown.length < all.length && <Button size="sm" kind="ghost" onClick={() => setEvery(true)}>{`Show ${all.length - shown.length} more`}</Button>}
    </section>
  );
}

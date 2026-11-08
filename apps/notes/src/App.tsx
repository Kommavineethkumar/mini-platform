import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { Button, Dialog, Empty, ErrorNote, Field, Icon, IconButton, Skeleton, Spinner, Kbd, ago } from "@mini/kit";
import { api, explain } from "./api";
import { NoteView, SearchHit, previewOf, sortNotes, titleOf, words } from "./core";

type Sel = { kind: "none" } | { kind: "new" } | { kind: "note"; id: string };
type SaveState = "idle" | "saving" | "saved" | "error";

const sortSetting = (): "recent" | "title" => (mini.settings.sort === "title" ? "title" : "recent");
const wordCount = (t: string) => (t.trim() ? t.trim().split(/\s+/).length : 0);

function copyText(text: string, ta: HTMLTextAreaElement | null): Promise<void> {
  if (navigator.clipboard?.writeText) return navigator.clipboard.writeText(text).catch(() => legacyCopy(ta));
  return legacyCopy(ta);
}
function legacyCopy(ta: HTMLTextAreaElement | null): Promise<void> {
  if (!ta) return Promise.reject(new Error("nothing to copy"));
  ta.select();
  return document.execCommand("copy") ? Promise.resolve() : Promise.reject(new Error("copy blocked"));
}

function Highlight({ text, query }: { text: string; query: string }) {
  const ws = words(query);
  if (!ws.length) return <>{text}</>;
  const re = new RegExp(`(${ws.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`, "gi");
  return <>{text.split(re).map((p, i) => (i % 2 ? <mark>{p}</mark> : p))}</>;
}

export function App() {
  const [notes, setNotes] = useState<NoteView[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sel, setSel] = useState<Sel>({ kind: "none" });
  const [draft, setDraft] = useState("");
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<SearchHit[] | null>(null);
  const [save, setSave] = useState<SaveState>("idle");
  const [saveErr, setSaveErr] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [width, setWidth] = useState(9999);
  const rootRef = useRef<HTMLDivElement>(null);
  const taRef = useRef<HTMLTextAreaElement>(null);
  const compact = width < 560 || mini.view.slot === "sidebar-panel";

  // Refs mirror state so the serialized save queue always sees the latest values.
  const selRef = useRef(sel); selRef.current = sel;
  const pending = useRef<string | null>(null);
  const timer = useRef<number>();
  const chain = useRef<Promise<void>>(Promise.resolve());

  const upsert = useCallback((n: NoteView) => setNotes((cur) => sortNotes([...(cur ?? []).filter((x) => x.id !== n.id), n], sortSetting())), []);

  const load = useCallback(async () => {
    try { setNotes(sortNotes(await api.list(), sortSetting())); setError(null); } catch (e) { setError(explain(e)); setNotes((c) => c ?? []); }
  }, []);

  // ---- saving: one serialized queue; the first keystroke of a new note creates it
  const runSave = useCallback(() => {
    chain.current = chain.current.then(async () => {
      const text = pending.current;
      if (text === null) return;
      pending.current = null;
      setSave("saving");
      try {
        const s = selRef.current;
        if (s.kind === "note") upsert(await api.update(s.id, { text }));
        else if (s.kind === "new") {
          if (!text.trim()) { setSave("idle"); return; }
          const r = await api.create(text);
          upsert(r.note);
          const next: Sel = { kind: "note", id: r.id };
          selRef.current = next; setSel(next);
        }
        setSave("saved"); setSaveErr(null);
      } catch (e) { pending.current ??= text; setSave("error"); setSaveErr(explain(e)); }
    });
    return chain.current;
  }, [upsert]);

  const flush = useCallback(() => { window.clearTimeout(timer.current); return runSave(); }, [runSave]);
  const onInput = (text: string) => {
    setDraft(text); pending.current = text; setSave("idle");
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(runSave, 700);
  };

  // ---- boot + external changes
  useEffect(() => {
    void load().then(() => {
      const id = (mini.view.params as { noteId?: string } | undefined)?.noteId;
      if (id) openNote(id);
    });
    const offCtx = mini.on("context", () => { void flush().then(() => { setSel({ kind: "none" }); setDraft(""); setQuery(""); setHits(null); return load(); }); });
    const offVis = mini.on("visibility", (v) => { if (v) void load(); else void flush(); });
    const onFocus = () => { void load(); };
    const onHide = () => { void flush(); };
    window.addEventListener("focus", onFocus); window.addEventListener("pagehide", onHide);
    const offSet = mini.on("settings", () => setNotes((c) => (c ? sortNotes(c, sortSetting()) : c)));
    // A later hand-off (a Dashboard widget, the sidebar) to the open view: `command view.params {noteId}`.
    const offParams = mini.on("command", ({ name, args }) => {
      const id = name === "view.params" ? (args as { noteId?: unknown } | undefined)?.noteId : undefined;
      if (typeof id === "string") void load().then(() => openNote(id));
    });
    // Pinned notes in Mini's sidebar: clicking one opens it here; "Unpin" from its menu unpins it.
    const offSbOpen = mini.sidebar?.on("activate", async ({ id }) => { await openNote(id); return { opened: true }; }) ?? (() => {});
    const offSbAct = mini.sidebar?.on("action", async ({ id, action }) => {
      if (action !== "unpin") return { done: false };
      try { upsert(await api.update(id, { pinned: false })); } catch (e) { setError(explain(e)); }
      return { done: true };
    }) ?? (() => {});
    const ro = new ResizeObserver(([e]) => setWidth(e!.contentRect.width));
    if (rootRef.current) ro.observe(rootRef.current);
    return () => { offCtx(); offVis(); offSet(); offParams(); offSbOpen(); offSbAct(); ro.disconnect(); window.removeEventListener("focus", onFocus); window.removeEventListener("pagehide", onHide); };
  }, []);

  useEffect(() => { mini.ui.setTitle("Notes", notes ? `${notes.length} ${notes.length === 1 ? "note" : "notes"}` : undefined); }, [notes?.length]);

  // ---- search (through notes.search.v1)
  useEffect(() => {
    if (!query.trim()) { setHits(null); return; }
    let live = true;
    const t = setTimeout(() => { api.search(query).then((h) => live && setHits(h)).catch((e) => live && setError(explain(e))); }, 160);
    return () => { live = false; clearTimeout(t); };
  }, [query]);

  // ---- navigation
  const openNote = useCallback(async (id: string) => {
    await flush();
    const n = (await api.list().catch(() => null))?.find((x) => x.id === id);
    if (!n) { setError("That note no longer exists."); return; }
    pending.current = null; setSave("idle"); setSaveErr(null);
    setDraft(n.text); const s: Sel = { kind: "note", id }; selRef.current = s; setSel(s);
  }, [flush]);

  const select = async (n: NoteView) => {
    if (sel.kind === "note" && sel.id === n.id) return;
    await flush();
    pending.current = null; setSave("idle"); setSaveErr(null);
    setDraft(n.text); const s: Sel = { kind: "note", id: n.id }; selRef.current = s; setSel(s);
  };
  const startNew = async () => {
    await flush();
    pending.current = null; setSave("idle"); setSaveErr(null); setQuery(""); setHits(null);
    setDraft(""); const s: Sel = { kind: "new" }; selRef.current = s; setSel(s);
    setTimeout(() => taRef.current?.focus(), 0);
  };
  const back = async () => { await flush(); setSel({ kind: "none" }); selRef.current = { kind: "none" }; };

  // Top-bar actions (AK17): "New note" and "Search" in the strip run these through the UI-handled actions below.
  const acts = useRef({ startNew, back });
  acts.current = { startNew, back };
  useEffect(() => {
    const offNew = mini.handle("notes.new.v1", async () => { await acts.current.startNew(); return { started: true }; });
    const offFind = mini.handle("notes.search.open.v1", async () => {
      if (selRef.current.kind !== "none") await acts.current.back();
      setTimeout(() => { const f = rootRef.current?.querySelector<HTMLInputElement>(".list-head input"); f?.focus(); f?.select(); }, 0);
      return { focused: true };
    });
    return () => { offNew(); offFind(); };
  }, []);

  const current = sel.kind === "note" ? notes?.find((n) => n.id === sel.id) : undefined;
  const togglePin = async () => {
    if (!current) return;
    try { upsert(await api.update(current.id, { pinned: !current.pinned })); } catch (e) { setError(explain(e)); }
  };
  const remove = async () => {
    if (sel.kind !== "note") return;
    setConfirmDelete(false);
    try {
      pending.current = null; window.clearTimeout(timer.current);
      await api.remove(sel.id);
      setNotes((c) => (c ?? []).filter((n) => n.id !== sel.id));
      setSel({ kind: "none" }); selRef.current = { kind: "none" }; setDraft("");
      mini.ui.toast("Note deleted");
    } catch (e) { setError(explain(e)); }
  };
  const copy = async () => {
    try { await copyText(draft, taRef.current); mini.ui.toast("Copied"); } catch { mini.ui.toast("Could not copy"); }
  };

  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "n") { e.preventDefault(); void startNew(); }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") { e.preventDefault(); void flush(); }
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  });

  const shown: (NoteView & { snippet?: string })[] | null = query.trim() ? hits : notes;
  const sections = useMemo(() => {
    const list = shown ?? [];
    if (query.trim()) return [{ label: "", items: list }];
    const pinned = list.filter((n) => n.pinned);
    const rest = list.filter((n) => !n.pinned);
    return [{ label: pinned.length && rest.length ? "Pinned" : "", items: pinned }, { label: pinned.length ? "Notes" : "", items: rest }].filter((s) => s.items.length);
  }, [shown, query]);

  const editing = sel.kind !== "none";
  const showList = !compact || !editing;
  const showEditor = !compact || editing;

  return (
    <div ref={rootRef} class={`notes mini-root${compact ? " compact" : ""}`}>
      {showList && (
        <section class="list" aria-label="Notes list">
          <div class="list-head">
            <div class="grow">
              <Field value={query} onInput={setQuery} placeholder="Search notes" icon="search" />
            </div>
            <IconButton icon="plus" label="New note" onClick={startNew} />
          </div>
          {error && <div class="pad"><ErrorNote error={error} /><div style={{ marginTop: 8 }}><Button size="sm" icon="refresh" onClick={() => { setError(null); void load(); }}>Try again</Button></div></div>}
          <div class="scroll">
            {shown === null || notes === null ? (
              <div class="skel" aria-busy="true" aria-label="Loading notes">{[0, 1, 2, 3].map((i) => <div key={i}><Skeleton width={i % 2 ? "70%" : "55%"} height={11} /><div style={{ height: 6 }} /><Skeleton height={9} /></div>)}</div>
            ) : notes.length === 0 && !error ? (
              <Empty icon="note" title="No notes yet" sub="Capture a thought, a link or a to-do. Notes stay on this device, and your agent can read them." action={<Button kind="primary" icon="plus" onClick={startNew}>New note</Button>} />
            ) : shown.length === 0 && query.trim() ? (
              <Empty icon="search" title="No matches" sub={`Nothing in your notes has “${query.trim()}”.`} />
            ) : (
              sections.map((s) => (
                <div key={s.label || "all"}>
                  {s.label && <div class="sec">{s.label}</div>}
                  {s.items.map((n) => (
                    <button key={n.id} type="button" class="item" aria-current={sel.kind === "note" && sel.id === n.id} onClick={() => select(n)}>
                      <div class="top">
                        <span class="title"><Highlight text={n.title} query={query} /></span>
                        {n.pinned && <span aria-label="Pinned" style={{ color: "var(--agent)", display: "flex" }}><Icon name="pin" size={11} /></span>}
                        <span class="when">{ago(n.updatedAt)}</span>
                      </div>
                      <div class="sub"><Highlight text={("snippet" in n && n.snippet ? n.snippet : previewOf(n.text)) || "No additional text"} query={query} /></div>
                    </button>
                  ))}
                </div>
              ))
            )}
          </div>
        </section>
      )}

      {showEditor && (
        <section class="editor" aria-label="Note editor">
          {!editing ? (
            <div class="center">{notes && notes.length > 0 ? <Empty icon="note" title="Select a note" sub="Pick a note on the left, or start a new one." action={<Button icon="plus" onClick={startNew}>New note <Kbd>⌘N</Kbd></Button>} /> : <span class="muted">Press <Kbd>⌘N</Kbd> to start a note</span>}</div>
          ) : (
            <>
              <div class="bar">
                {compact && <IconButton icon="left" label="Back to notes" onClick={back} />}
                <span class="grow">{titleOf(draft)}</span>
                <IconButton icon="pin" label={current?.pinned ? "Unpin note" : "Pin note"} active={!!current?.pinned} color={current?.pinned ? "var(--agent)" : undefined} onClick={togglePin} disabled={!current} />
                <IconButton icon="copy" label="Copy note text" onClick={copy} disabled={!draft} />
                <IconButton icon="trash" label="Delete note" onClick={() => setConfirmDelete(true)} disabled={!current} />
              </div>
              <textarea ref={taRef} class="body" aria-label="Note text" value={draft} placeholder="Start writing. The first line becomes the title." spellcheck onInput={(e) => onInput((e.target as HTMLTextAreaElement).value)} onBlur={() => void flush()} />
              <div class="foot" role="status">
                {save === "saving" && <><Spinner /> Saving…</>}
                {save === "saved" && <><Icon name="check" size={11} /> Saved</>}
                {save === "error" && <span class="err">Not saved: {saveErr} <button type="button" class="btn sm" onClick={() => void flush()}>Retry</button></span>}
                {save === "idle" && current && <>Last edited · {ago(current.updatedAt)}</>}
                <span style={{ flex: 1 }} />
                <span class="num">{wordCount(draft)} words</span>
              </div>
            </>
          )}
        </section>
      )}

      {confirmDelete && current && (
        <Dialog title="Delete this note?" sub={current.title} width={380} onClose={() => setConfirmDelete(false)}
          footer={<><Button onClick={() => setConfirmDelete(false)}>Cancel</Button><Button kind="danger" icon="trash" onClick={remove}>Delete</Button></>}>
          <span class="muted">It will be removed from this device and cannot be recovered.</span>
        </Dialog>
      )}
    </div>
  );
}

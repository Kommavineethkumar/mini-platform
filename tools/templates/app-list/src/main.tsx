import "@mini/kit"; // design tokens and styles: light, dark and the person's text size follow the shell
import "./styles.css";
import { render } from "preact";
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { Button, Checkbox, Dialog, Empty, ErrorNote, Field, IconButton, TextArea, useKeepFocus } from "@mini/kit";
import { MAX_NOTE, matching, titleProblem, type Item } from "./items";
import type { Actions } from "./worker";

// The same actions an agent calls: whatever this screen can do, the agent, the launcher and the widget can do too.
const actions = mini.typed<Actions>();

function EditDialog({ item, onClose, onSaved }: { item: Item; onClose: () => void; onSaved: () => void }) {
  const [title, setTitle] = useState(item.title);
  const [note, setNote] = useState(item.note);
  const [error, setError] = useState<string | null>(null);
  async function save() {
    const problem = titleProblem(title);
    if (problem) return setError(problem);
    try {
      await actions.call("__NS__.update.v1", { id: item.id, title, note });
      onSaved();
      onClose();
    } catch (e) { setError((e as Error).message); }
  }
  return (
    <Dialog title="Edit item" onClose={onClose} width={440} footer={<><Button onClick={onClose}>Cancel</Button><Button kind="primary" onClick={save}>Save</Button></>}>
      <div class="stack">
        <Field label="Title" value={title} onInput={setTitle} onEnter={save} autoFocus />
        <TextArea label="Note" value={note} onInput={setNote} rows={4} maxLength={MAX_NOTE} />
        <ErrorNote error={error} />
      </div>
    </Dialog>
  );
}

function App() {
  const [items, setItems] = useState<Item[] | null>(null); // null: not read yet
  const [draft, setDraft] = useState("");
  const [query, setQuery] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const removed = useRef<Item | null>(null);
  const list = useRef<HTMLUListElement>(null);
  useKeepFocus(list); // when a row is deleted, the keyboard lands on the next one

  const load = useCallback(async () => {
    try { setItems((await actions.call("__NS__.list.v1", {})).items); setError(null); }
    catch (e) { setError((e as Error).message); }
  }, []);

  /** Runs one change, then reads the list again. What failed is said on the screen. */
  const change = useCallback(async (run: () => Promise<unknown>) => {
    try { await run(); await load(); return true; }
    catch (e) { setError((e as Error).message); return false; }
  }, [load]);

  useEffect(() => {
    void load();
    const openFrom = (params: unknown) => { const item = (params as { item?: unknown } | undefined)?.item; if (typeof item === "string") setEditing(item); };
    openFrom(mini.view.params);
    const off = [
      // Someone else changed the list: the agent, the widget, the launcher or another window.
      mini.on("storage.changed", () => void load()),
      mini.on("context", () => { setItems(null); void load(); }),
      mini.on("params", openFrom),
      mini.on("command", ({ name, args }) => {
        const back = removed.current;
        if (name !== "toast.action" || (args as { action?: string })?.action !== "Undo" || !back) return;
        removed.current = null;
        void change(() => actions.call("__NS__.restore.v1", { item: back }));
      }),
    ];
    return () => { for (const stop of off) stop(); };
  }, [load, change]);

  async function add() {
    const title = draft.trim();
    if (title && await change(() => actions.call("__NS__.add.v1", { title }))) { setDraft(""); setQuery(""); }
  }
  async function remove(item: Item) {
    if (!await change(() => actions.call("__NS__.remove.v1", { id: item.id }))) return;
    removed.current = item;
    mini.ui.toast(`Deleted “${item.title.slice(0, 40)}”`, "Undo");
  }

  const shown = matching(items ?? [], query);
  const edited = items?.find((it) => it.id === editing);
  return (
    <main class="mini-root page">
      <form class="add" onSubmit={(e) => { e.preventDefault(); void add(); }}>
        <Field ariaLabel="New item" value={draft} onInput={setDraft} placeholder="Add an item" width="100%" autoFocus />
        <Button kind="primary" type="submit" disabled={!draft.trim()}>Add</Button>
      </form>
      <ErrorNote error={error} />
      {(query !== "" || (items?.length ?? 0) > 5) && <Field ariaLabel="Search" icon="search" value={query} onInput={setQuery} placeholder="Search" />}
      {items?.length === 0 && <Empty icon="list" title="Nothing here yet" sub="Type your first item above and press Add." />}
      {!!items?.length && !shown.length && <Empty icon="search" title="No match" sub={`Nothing holds “${query.trim()}”.`} action={<Button onClick={() => setQuery("")}>Clear search</Button>} />}
      <ul class="items" ref={list} aria-label="Items">
        {shown.map((it) => (
          <li key={it.id} class="item" data-done={it.done || undefined}>
            <Checkbox checked={it.done} label={it.title} sub={it.note || undefined} onChange={(done) => void change(() => actions.call("__NS__.update.v1", { id: it.id, done }))} />
            <span class="tools">
              <IconButton icon="edit" label={`Edit ${it.title}`} onClick={() => setEditing(it.id)} />
              <IconButton icon="trash" label={`Delete ${it.title}`} onClick={() => void remove(it)} />
            </span>
          </li>
        ))}
      </ul>
      {edited && <EditDialog key={edited.id} item={edited} onClose={() => setEditing(null)} onSaved={() => void load()} />}
    </main>
  );
}

const root = document.getElementById("app") as HTMLElement;
mini.ready().then(
  () => render(<App />, root),
  (e) => { root.textContent = (e as Error).message; }, // not inside Mini, or the shell did not answer
);

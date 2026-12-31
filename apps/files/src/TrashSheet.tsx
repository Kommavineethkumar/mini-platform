import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { Button, Dialog, EmptyPanel, Icon, Sheet, useListMotion } from "@mini/kit";
import { api, explain } from "./api";
import { fileIcon, formatBytes, relativeTime, type TrashItem } from "./core";
import { focusFell } from "./focus";
import { SearchField } from "./SearchField";
import type { TrashLook } from "./worker";

const readable = (value: unknown): value is TrashItem => {
  const item = value as Partial<TrashItem> | null;
  return !!item && typeof item.id === "string" && !!item.id && typeof item.name === "string" && !!item.name &&
    typeof item.from === "string" && typeof item.kind === "string" && typeof item.trashedAt === "number";
};
/** Where it was, as the row says it. */
const placeOf = (item: TrashItem) => item.placeUnknown ? "Its old place is not known" : `from ${folderOf(item.home ?? item.from)}`;
const folderOf = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf("/"))) || "the workspace folder";
/** More than this and a field to find one by its name or folder shows. */
const FIND_FROM = 8;

/** What an item is, under its row: enough of it to know it again. */
function Look({ id, kind }: { id: string; kind: string }) {
  const [seen, setSeen] = useState<TrashLook | { problem: string }>();
  useEffect(() => {
    let live = true;
    api.lookInTrash(id).then((look) => { if (live) setSeen(look); }, (e) => { if (live) setSeen({ problem: explain(e) }); });
    return () => { live = false; };
  }, [id]);
  const words = !seen ? (kind === "dir" ? "Reading the folder…" : "Reading the file…") : "problem" in seen ? seen.problem
    : seen.kind === "dir" ? (seen.names.length ? `Holds ${seen.names.join(", ")}${seen.more ? " and more" : ""}.` : "The folder is empty.")
    : seen.text === undefined ? "This file is not text. Put it back to open it." : seen.text.trim() ? "" : "The file is empty.";
  const text = !words && seen && "text" in seen ? `${seen.text}${seen.more ? "…" : ""}` : "";
  return <div class="trash-look">
    <p class="muted" role="status">{words}</p>
    {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a scrolling block must take focus so the keyboard can scroll it. */}
    {text && <section class="trash-words" tabIndex={0} aria-label="How the file starts">{text}</section>}
  </div>;
}

/**
 * Trash: what was moved there, each with a look at what it is and a way back, and a way to delete one or all for good, which asks first.
 * `onRestored` tells the view which path came back, so the list on screen can show it.
 */
export function TrashSheet({ onClose, onRestored }: { onClose: () => void; onRestored: (path: string) => void }) {
  const [items, setItems] = useState<TrashItem[]>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<string>();
  /** What would be deleted for good, as it was listed: what comes to Trash after that stays. */
  const [asking, setAsking] = useState<{ all: boolean; items: TrashItem[] }>();
  /** The one item that is looked into. */
  const [looking, setLooking] = useState<string>();
  const [query, setQuery] = useState("");
  const live = useRef(true);
  const flight = useRef(false);
  const request = useRef(0);
  const workspace = useRef(mini.context?.workspace);
  const current = () => live.current && workspace.current === mini.context?.workspace;

  const load = async () => {
    const mine = ++request.current;
    try {
      const reply = await api.trash();
      if (!current() || mine !== request.current) return;
      if (!Array.isArray(reply?.items) || !reply.items.every(readable)) throw new Error("Files could not read what is in Trash.");
      setItems(reply.items);
    } catch (e) { if (current() && mine === request.current) { setItems([]); setError(explain(e)); } }
  };
  useEffect(() => { void load(); return () => { live.current = false; }; }, []);

  const run = async (key: string, work: () => Promise<void>) => {
    if (flight.current || !current()) return;
    flight.current = true;
    setBusy(key);
    setError("");
    try { await work(); }
    catch (e) { if (current()) { setError(explain(e)); void load(); } }
    finally { flight.current = false; if (live.current) setBusy(undefined); }
  };
  const putBack = (item: TrashItem) => run(item.id, async () => {
    const out = await api.restoreTrash(item.id);
    if (!current()) return;
    if (typeof out?.path !== "string" || !out.path || out.from !== item.from) throw new Error("Files could not confirm this item was put back. Check the folder before trying again.");
    setItems((rows) => rows?.filter((row) => row.id !== item.id));
    mini.ui.toast(item.placeUnknown ? `Put back in the workspace folder as ${out.path}` : out.keptBoth
      ? `Put back as ${out.path}, because ${item.home ?? item.from} is in use now`
      : `Put back ${out.path}`);
    onRestored(out.path);
  });
  const remove = ({ all, items: gone }: { all: boolean; items: TrashItem[] }) => run("empty", async () => {
    setAsking(undefined);
    const ids = new Set(gone.map((item) => item.id)), out = await api.emptyTrash([...ids]);
    if (!current()) return;
    if (typeof out?.removed !== "number") throw new Error(all ? "Files could not confirm that Trash was emptied." : "Files could not confirm that it was deleted.");
    setItems((rows) => rows?.filter((row) => !ids.has(row.id)));
    mini.ui.toast(all ? "Trash emptied" : `Deleted ${gone[0]?.name} for good`);
    await load();
  });

  const count = items?.length ?? 0;
  const wanted = query.trim().toLocaleLowerCase();
  const found = items?.filter((item) => !wanted || item.name.toLocaleLowerCase().includes(wanted) || folderOf(item.home ?? item.from).toLocaleLowerCase().includes(wanted));
  // A row put back takes its button with it: focus goes to the row that took its place, and to the list once Trash is empty.
  const list = useRef<HTMLElement>(null);
  const rows = useRef<HTMLUListElement>(null);
  const pressed = useRef(0);
  useLayoutEffect(() => {
    if (busy || items === undefined || !focusFell()) return;
    const buttons = list.current?.querySelectorAll<HTMLElement>(".trash-back") ?? [];
    (buttons[Math.min(pressed.current, buttons.length - 1)] ?? list.current)?.focus({ preventScroll: true });
  }, [busy, count]);
  useListMotion(rows, (found ?? []).map((item) => item.id), { view: wanted });
  return <>
    <Sheet title="Trash" sub={items === undefined ? undefined : count === 1 ? "1 item" : `${count} items`} onClose={onClose}
      footer={count > 0 ? <Button kind="danger" icon="trash" disabled={!!busy} onClick={() => setAsking({ all: true, items: items ?? [] })}>Empty Trash…</Button> : undefined}>
      {items === undefined && <p role="status">Reading Trash…</p>}
      {error && <p class="error-note" role="alert">{error}</p>}
      <section ref={list} tabIndex={-1} class="checkpoint-list" aria-label="Items in Trash">
        {(count > FIND_FROM || !!query) && <SearchField value={query} onInput={setQuery} label="Find in Trash" placeholder="Find in Trash" width="100%" />}
        <span class="sr-only" role="status">{!wanted || !count ? "" : found?.length ? `${found.length} ${found.length === 1 ? "item" : "items"} found` : `Nothing in Trash matches “${query.trim()}”.`}</span>
        <ul ref={rows} class="checkpoint-rows">{found?.map((item, index) => <li key={item.id} data-flip-key={item.id} class="checkpoint-card trash-card">
          <button type="button" class="checkpoint-main" aria-expanded={looking === item.id} onClick={() => setLooking(looking === item.id ? undefined : item.id)}>
            <Icon name={fileIcon({ kind: item.kind === "dir" ? "dir" : "file", name: item.name })} /><span>
              <strong>{item.name}</strong>
              <small title={item.placeUnknown ? "It goes back into the workspace folder" : `Moved to Trash ${new Date(item.trashedAt).toLocaleString()}, ${placeOf(item)}`}>{[item.placeUnknown ? "" : relativeTime(item.trashedAt), placeOf(item), item.kind === "dir" ? "" : formatBytes(item.size)].filter(Boolean).join(" · ")}</small>
            </span></button>
          <Button size="sm" class="trash-back" disabled={!!busy} label={`Put back ${item.name}`} onClick={() => { pressed.current = index; void putBack(item); }}>Put back</Button>
          {looking === item.id && <><Look id={item.id} kind={item.kind} />
            <Button size="sm" kind="danger" class="trash-delete" disabled={!!busy} label={`Delete ${item.name} for good`} onClick={() => { pressed.current = index; setAsking({ all: false, items: [item] }); }}>Delete for good…</Button></>}
        </li>)}</ul>
        {count > 0 && !found?.length && <EmptyPanel size="compact" icon="search" title={`Nothing in Trash matches “${query.trim()}”`} action={{ label: "Clear search", onClick: () => { list.current?.querySelector("input")?.focus(); setQuery(""); } }} />}
        {items !== undefined && !count && !error && <EmptyPanel size="compact" icon="trash" title="Trash is empty" body="Files and folders you move to Trash wait here until you empty it." />}
      </section>
    </Sheet>
    {asking && <Dialog title={asking.all ? "Empty Trash?" : `Delete “${asking.items[0]?.name}” for good?`}
      sub={asking.all ? `${asking.items.length === 1 ? "1 item" : `${asking.items.length} items`} will be deleted for good. This cannot be undone.` : "It can’t be put back after that. The rest of Trash stays."} onClose={() => setAsking(undefined)}
      footer={<><Button onClick={() => setAsking(undefined)}>Cancel</Button><Button kind="danger" onClick={() => void remove(asking)}>{asking.all ? "Empty Trash" : "Delete for good"}</Button></>} />}
  </>;
}

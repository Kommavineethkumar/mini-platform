import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { Button, Dialog, Icon, Sheet, useListMotion } from "@mini/kit";
import { api, explain } from "./api";
import { formatBytes, type TrashItem } from "./core";
import { focusFell } from "./focus";

const readable = (value: unknown): value is TrashItem => {
  const item = value as Partial<TrashItem> | null;
  return !!item && typeof item.id === "string" && !!item.id && typeof item.name === "string" && !!item.name &&
    typeof item.from === "string" && typeof item.kind === "string" && typeof item.trashedAt === "number";
};
const folderOf = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf("/"))) || "the workspace folder";

/**
 * Trash: what was moved there, each with a way back, and one way to delete it all for good, which asks first.
 * `onRestored` tells the view which path came back, so the list on screen can show it.
 */
export function TrashSheet({ onClose, onRestored }: { onClose: () => void; onRestored: (path: string) => void }) {
  const [items, setItems] = useState<TrashItem[]>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<string>();
  const [asking, setAsking] = useState(false);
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
    mini.ui.toast(out.keptBoth
      ? `Put back as ${out.path}, because ${item.from} is in use now`
      : `Put back ${out.path}`);
    onRestored(out.path);
  });
  const empty = () => run("empty", async () => {
    setAsking(false);
    const out = await api.emptyTrash();
    if (!current()) return;
    if (typeof out?.removed !== "number") throw new Error("Files could not confirm that Trash was emptied.");
    setItems([]);
    mini.ui.toast("Trash emptied");
  });

  const count = items?.length ?? 0;
  // A row put back takes its button with it: focus goes to the row that took its place, and to the list once Trash is empty.
  const list = useRef<HTMLElement>(null);
  const rows = useRef<HTMLUListElement>(null);
  const pressed = useRef(0);
  useLayoutEffect(() => {
    if (busy || items === undefined || !focusFell()) return;
    const buttons = list.current?.querySelectorAll<HTMLElement>("[data-flip-key] button") ?? [];
    (buttons[Math.min(pressed.current, buttons.length - 1)] ?? list.current)?.focus({ preventScroll: true });
  }, [busy, count]);
  useListMotion(rows, (items ?? []).map((item) => item.id));
  return <>
    <Sheet title="Trash" sub={items === undefined ? undefined : count === 1 ? "1 item" : `${count} items`} onClose={onClose}
      footer={count > 0 ? <Button kind="danger" icon="trash" disabled={!!busy} onClick={() => setAsking(true)}>Empty Trash…</Button> : undefined}>
      {items === undefined && <p role="status">Reading Trash…</p>}
      {error && <p class="error-note" role="alert">{error}</p>}
      <section ref={list} tabIndex={-1} class="checkpoint-list" aria-label="Items in Trash">
        <ul ref={rows} class="checkpoint-rows">{items?.map((item, index) => <li key={item.id} data-flip-key={item.id} class="checkpoint-card trash-card">
          <span class="checkpoint-main trash-main"><Icon name={item.kind === "dir" ? "folder" : "file"} /><span>
            <strong>{item.name}</strong>
            <small>From {folderOf(item.from)}{item.kind === "dir" ? "" : ` · ${formatBytes(item.size)}`} · {new Date(item.trashedAt).toLocaleString()}</small>
          </span></span>
          <Button size="sm" disabled={!!busy} label={`Put back ${item.name}`} onClick={() => { pressed.current = index; void putBack(item); }}>Put back</Button>
        </li>)}</ul>
        {items !== undefined && !count && !error && <div class="empty-list"><span class="empty-icon" aria-hidden="true"><Icon name="trash" size={20} /></span><strong>Trash is empty</strong><span>Files and folders you move to Trash wait here until you empty it.</span></div>}
      </section>
    </Sheet>
    {asking && <Dialog title="Empty Trash?" sub={`${count === 1 ? "1 item" : `${count} items`} will be deleted for good. This cannot be undone.`} onClose={() => setAsking(false)}
      footer={<><Button onClick={() => setAsking(false)}>Cancel</Button><Button kind="danger" onClick={() => void empty()}>Empty Trash</Button></>} />}
  </>;
}

// Chores deleted in the last 30 days, or taken off the shared list, each with a way back.
import { Button, Dialog, ErrorNote, ListRow, Skeleton, useKeepFocus, useListMotion } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import { chores, explain } from "./useChores";
import { capital } from "./days";

interface Gone { id: string; name: string; when: string }
const own = () => chores.call("chores.deleted.v1", {}).then((r) => r.chores);

export function DeletedDialog({ title = "Deleted chores", load = own, onRestore, onClose }: { title?: string; load?: () => Promise<Gone[]>; onRestore: (id: string) => Promise<void>; onClose: () => void }) {
  const [gone, setGone] = useState<Gone[] | null>(null);
  const [error, setError] = useState(""), [said, setSaid] = useState("");
  const list = useRef<HTMLDivElement>(null);
  useKeepFocus(list);
  useListMotion(list, gone?.map((c) => c.id) ?? [], { ready: !!gone });
  useEffect(() => { load().then(setGone, (e) => setError(explain(e))); }, []);
  // The last row takes the keyboard with it, so it goes to Close.
  useEffect(() => {
    if (gone?.length === 0 && document.activeElement === document.body) [...list.current?.closest('[role="dialog"]')?.querySelectorAll("button") ?? []].pop()?.focus();
  }, [gone]);
  async function restore({ id, name }: Gone) {
    setError("");
    try { await onRestore(id); setGone((all) => all?.filter((c) => c.id !== id) ?? null); setSaid(`Brought back: ${name}`); } catch (e) { setError(explain(e)); }
  }
  return (
    <Dialog title={title} sub="Each is kept for 30 days, with its history." width={440} onClose={onClose} footer={<Button onClick={onClose}>Close</Button>}>
      <div ref={list} class="ch-deleted">
        {!gone && !error && <Skeleton height={34} />}
        {gone?.length === 0 && <p class="muted">Nothing left to bring back.</p>}
        {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
        {!!gone?.length && <ul role="list">{gone.map((c) => <li key={c.id} data-flip-key={c.id}><ListRow size="lg" wrap title={c.name} sub={capital(c.when)} actions={<Button size="sm" label={`Bring back ${c.name}`} onClick={() => void restore(c)}>Bring back</Button>} /></li>)}</ul>}
      </div>
      <p class="sr-only" role="status">{said}</p>
      <ErrorNote error={error} />
    </Dialog>
  );
}

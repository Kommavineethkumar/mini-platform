// People deleted in the last 30 days, each with a way back.
import { Button, Dialog, ErrorNote, ListRow, Skeleton, useKeepFocus, useListMotion } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import { capital } from "./glances";
import { explain, keep } from "./usePeople";

export function DeletedDialog({ onRestore, onClose }: { onRestore: (id: string) => Promise<void>; onClose: () => void }) {
  const [gone, setGone] = useState<{ id: string; name: string; when: string }[] | null>(null);
  const [error, setError] = useState("");
  /** For a screen reader only: the row that leaves shows it to everyone else. */
  const [said, setSaid] = useState("");
  const list = useRef<HTMLDivElement>(null);
  useKeepFocus(list);
  useListMotion(list, gone?.map((c) => c.id) ?? [], { selector: "li", ready: !!gone });
  useEffect(() => { keep.call("keepintouch.deleted.v1", {}).then((r) => setGone(r.people), (e) => setError(explain(e))); }, []);
  // The last row takes the keyboard with it, so it goes to Close.
  useEffect(() => {
    if (gone?.length === 0 && document.activeElement === document.body) [...list.current?.closest('[role="dialog"]')?.querySelectorAll("button") ?? []].pop()?.focus();
  }, [gone]);
  async function restore(id: string, name: string) {
    setError("");
    try { await onRestore(id); setGone((all) => all?.filter((c) => c.id !== id) ?? null); setSaid(`Back again: ${name}`); } catch (e) { setError(explain(e)); }
  }
  return (
    <Dialog title="Deleted people" sub="Each is kept for 30 days, with everything about them." width={440} onClose={onClose} footer={<Button onClick={onClose}>Close</Button>}>
      <div ref={list} class="kt-deleted">
        {!gone && !error && <Skeleton height={34} />}
        {gone?.length === 0 && <p class="muted">Nobody left to bring back.</p>}
        {!!gone?.length && (
          // biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none
          <ul role="list">{gone.map((c) => <li key={c.id}><ListRow size="lg" wrap title={c.name} sub={capital(c.when)} actions={<Button size="sm" label={`Bring back ${c.name}`} onClick={() => void restore(c.id, c.name)}>Bring back</Button>} /></li>)}</ul>
        )}
      </div>
      <p class="sr-only" role="status">{said}</p>
      <ErrorNote error={error} />
    </Dialog>
  );
}

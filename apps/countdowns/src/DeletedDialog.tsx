// The countdowns that were deleted lately, each one press from being back.
import { Button, Dialog, ErrorNote, ListRow, Skeleton, useKeepFocus, useListMotion } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import { counts, explain } from "./useCountdowns";
import type { Gone } from "./worker";

export function DeletedDialog({ onRestore, onClose }: { onRestore: (id: string) => Promise<void>; onClose: () => void }) {
  const [gone, setGone] = useState<Gone[] | null>(null), [error, setError] = useState(""), [said, setSaid] = useState(""), list = useRef<HTMLDivElement>(null);
  useKeepFocus(list);
  useListMotion(list, gone?.map((d) => d.id) ?? [], { selector: "li", ready: !!gone });
  useEffect(() => { counts.call("countdowns.deleted.v1", {}).then((r) => setGone(r.deleted), (e) => setError(explain(e))); }, []);
  // The last row takes the keyboard with it, so it goes to Close.
  useEffect(() => { if (gone?.length === 0 && document.activeElement === document.body) [...list.current?.closest('[role="dialog"]')?.querySelectorAll("button") ?? []].pop()?.focus(); }, [gone]);
  async function restore(d: Gone) {
    setError("");
    try { await onRestore(d.id); setGone((all) => all?.filter((x) => x.id !== d.id) ?? null); setSaid(`Back in your list: ${d.name}`); } catch (e) { setError(explain(e)); }
  }
  return (
    <Dialog title="Deleted countdowns" sub="Each is kept for 30 days." width={440} onClose={onClose} footer={<Button onClick={onClose}>Close</Button>}>
      <div ref={list}>
        {!gone && !error && <Skeleton height={34} />}
        {gone?.length === 0 && <p class="muted">Nothing left to bring back.</p>}
        {!!gone?.length && (
          // biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none
          <ul role="list" class="cd-gone">{gone.map((d) => <li key={d.id}><ListRow size="lg" wrap title={d.name} sub={d.when} actions={<Button size="sm" label={`Bring back ${d.name}`} onClick={() => void restore(d)}>Bring back</Button>} /></li>)}</ul>
        )}
      </div>
      <p class="sr-only" role="status">{said}</p>
      <ErrorNote error={error} />
    </Dialog>
  );
}

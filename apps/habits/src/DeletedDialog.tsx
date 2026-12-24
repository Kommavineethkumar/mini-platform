// Habits deleted in the last 30 days, each with a way back.
import { mini } from "@mini/sdk";
import { Button, Dialog, ErrorNote, ListRow, Skeleton, useKeepFocus, useListMotion } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import { explain } from "./useHabits";
import type { Actions, Deleted } from "./worker";

const actions = mini.typed<Actions>();

export function DeletedDialog({ onRestore, onClose }: { onRestore: (id: string) => Promise<void>; onClose: () => void }) {
  const [gone, setGone] = useState<Deleted[] | null>(null), [error, setError] = useState("");
  const list = useRef<HTMLDivElement>(null);
  useKeepFocus(list);
  useListMotion(list, gone?.map((h) => h.id) ?? [], { selector: ":scope > .mini-lr", ready: !!gone });
  useEffect(() => { actions.call("habits.deleted.v1", {}).then((r) => setGone(r.habits), (e) => setError(explain(e))); }, []);
  async function restore(id: string) {
    setError("");
    try { await onRestore(id); setGone((all) => all?.filter((h) => h.id !== id) ?? null); } catch (e) { setError(explain(e)); }
  }
  return (
    <Dialog title="Deleted habits" sub="Each is kept for 30 days, with its history." width={440} onClose={onClose} footer={<Button onClick={onClose}>Close</Button>}>
      <div ref={list} class="deleted">
        {!gone && !error && <Skeleton height={34} />}
        {gone?.length === 0 && <p class="muted">Nothing left to bring back.</p>}
        {gone?.map((h) => <ListRow key={h.id} size="lg" wrap title={h.name} sub={h.when} actions={<Button size="sm" label={`Bring back ${h.name}`} onClick={() => void restore(h.id)}>Bring back</Button>} />)}
      </div>
      <ErrorNote error={error} />
    </Dialog>
  );
}

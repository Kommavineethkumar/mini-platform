// "Recently deleted" of what a team shares: who deleted each item and when, and the way back for everyone.
import { Button, Dialog, ErrorNote, IconButton, ListRow, Skeleton, ago, useKeepFocus, useListMotion } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import type { Gone, Past } from "./past";
import "./past.css";

const why = (e: unknown): string => (e instanceof Error && e.message ? e.message : "That did not work. Try again.");
const low = (words: string): string => words.charAt(0).toLowerCase() + words.slice(1);

export function DeletedShared<T>({ past, what, place, there, describe, mayForget = () => true, sure: warning = "Delete it for good, with its earlier versions? Nobody can bring it back then.", sub, onBack, onForgot, onClose }: {
  /** The past of a room, or what an app reads elsewhere, like a Portal's deleted tasks. */
  past: Pick<Past<T>, "state" | "canWrite" | "open" | "deleted" | "back" | "forget">;
  /** What the items are called together: "notes". */
  what: string;
  /** Whose they are: "Design". */
  place: string;
  /** The item is in its room, so it is not deleted (any more). */
  there: (of: string) => boolean;
  /** How an item is known: its title, and a line of what is in it. */
  describe: (value: T, of: string) => { title: string; line?: string };
  /** Whether this person may delete it for good. */
  mayForget?: (of: string) => boolean;
  /** What is asked before that. */
  sure?: string;
  /** Who sees these and for how long, where it is not everyone in `place`. */
  sub?: string;
  /** Put it back in its room, where it is still gone. It rejects with words that can be shown. */
  onBack: (item: Gone<T>) => Promise<void>;
  /** It was deleted for good: what the app keeps about it elsewhere can go too. */
  onForgot?: (of: string) => unknown;
  onClose: () => void;
}) {
  const list = useRef<HTMLDivElement>(null);
  const [error, setError] = useState(""), [said, setSaid] = useState(""), [busy, setBusy] = useState<string | null>(null);
  const [sure, setSure] = useState<string | null>(null);
  const items = past.state === "ready" ? past.deleted(there) : null, failed = past.state === "failed";
  useEffect(() => { void past.open(); }, [past]);
  useKeepFocus(list);
  useListMotion(list, items?.map((g) => g.of) ?? [], { ready: !!items });
  // The last row takes the keyboard with it, so it goes to Close.
  useEffect(() => {
    if (items?.length === 0 && document.activeElement === document.body) [...list.current?.closest('[role="dialog"]')?.querySelectorAll("button") ?? []].pop()?.focus();
  }, [items?.length]);
  const act = async (g: Gone<T>, job: () => Promise<void>, done: string) => {
    if (busy) return;
    setError(""); setBusy(g.of);
    try { await job(); setSaid(done); setSure(null); } catch (e) { setError(why(e)); } finally { setBusy(null); }
  };
  return (
    <Dialog title={`Recently deleted ${what}`} sub={sub ?? `Everyone in ${place} sees these. Each is kept for 30 days, or until room is needed.`} width={460} onClose={onClose} footer={<Button onClick={onClose}>Close</Button>}>
      <div ref={list} class="past-deleted">
        {!items && !failed && <Skeleton height={34} />}
        {failed && <><p class="muted">What was deleted could not be read.</p><Button size="sm" icon="refresh" onClick={() => void past.open()}>Try again</Button></>}
        {items?.length === 0 && <p class="muted">Nothing was deleted in the last 30 days.</p>}
        {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
        {!!items?.length && <ul role="list" aria-label={`Recently deleted ${what}`}>{items.map((g) => {
          const { title, line } = describe(g.value, g.of), who = `Deleted by ${g.mine ? "you" : g.by.name.trim() || "a teammate"}, ${low(ago(g.at))}`;
          return (
            <li key={g.of} data-flip-key={g.of}>
              <ListRow size="lg" wrap title={title} sub={sure === g.of ? warning : line ? `${who} · ${line}` : who}
                actions={past.canWrite ? sure === g.of
                  ? <><Button size="sm" onClick={() => setSure(null)}>Keep</Button><Button size="sm" kind="danger" disabled={!!busy} label={`Delete ${title} for good`} onClick={() => void act(g, async () => { await past.forget(g.of); onForgot?.(g.of); }, `Deleted for good: ${title}`)}>Delete for good</Button></>
                  : <><Button size="sm" disabled={!!busy} label={`Bring back ${title}`} onClick={() => void act(g, async () => { await onBack(g); await past.back(g.of); }, `Brought back: ${title}`)}>Bring back</Button>{mayForget(g.of) && <IconButton icon="trash" size={14} label={`Delete ${title} for good`} disabled={!!busy} onClick={() => setSure(g.of)} />}</> : undefined} />
            </li>
          );
        })}</ul>}
      </div>
      {items && !past.canWrite && items.length > 0 && <p class="muted">You can look, but not bring back.</p>}
      <p class="sr-only" role="status">{said}</p>
      <ErrorNote error={error} />
    </Dialog>
  );
}

// "Linked work" on a task: what was added to it from Notes, Canvas and Creative, with a way to open each and take it off.
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { ErrorNote, Icon, IconButton } from "@mini/kit";
import { WORK_APPS, countWords } from "./linkedWork";
import type { WorkLink } from "./linkedWork";

/** The small count on a card. Nothing at all for a task without links. */
export function LinkedCount({ count }: { count: number }) {
  return count > 0 ? <span class="cc" title={countWords(count)}><Icon name="link" size={12} /> {count}<span class="sr-only"> {count === 1 ? "linked item" : "linked items"}</span></span> : null;
}

const messageOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));

export function LinkedWork({ links, canWrite, fresh, onOpen, onRemove, onPutBack }: {
  links: readonly WorkLink[]; canWrite: boolean;
  /** The key of the link that was just added: it is brought into sight. */
  fresh?: string | undefined;
  /** Opens it in its own app. Answers why not, in words, or null. */
  onOpen: (link: WorkLink) => Promise<string | null>;
  onRemove: (link: WorkLink) => Promise<void>; onPutBack: (link: WorkLink) => Promise<void>;
}) {
  const box = useRef<HTMLElement>(null);
  const [removed, setRemoved] = useState<WorkLink | null>(null);
  const [error, setError] = useState<string | null>(null);
  const busy = useRef(false);
  // Where the focus goes once the row that had it is gone, or is back.
  const next = useRef<string | null>(null);
  useLayoutEffect(() => {
    const want = next.current;
    if (want === null) return;
    const to = [...(box.current?.querySelectorAll<HTMLElement>("[data-work]") ?? [])].find((el) => el.dataset.work === want);
    if (to) { next.current = null; to.focus({ preventScroll: true }); }
  }, [links, removed]);
  const freshHere = !!fresh && links.some((l) => l.key === fresh);
  useLayoutEffect(() => { if (freshHere) box.current?.scrollIntoView?.({ block: "nearest" }); }, [freshHere, fresh]);
  // Someone else may have put it back meanwhile.
  const undo = removed && canWrite && !links.some((l) => l.key === removed.key) ? removed : null;
  if (!links.length && !undo && !error) return null;

  const run = async (step: () => Promise<void>) => {
    if (busy.current) return;
    busy.current = true;
    setError(null);
    try { await step(); } catch (e) { next.current = null; setError(messageOf(e)); }
    finally { busy.current = false; }
  };
  const remove = (link: WorkLink) => run(async () => { await onRemove(link); next.current = "undo"; setRemoved(link); });
  const putBack = (link: WorkLink) => run(async () => { next.current = link.key; await onPutBack(link); setRemoved(null); });
  const open = (link: WorkLink) => run(async () => { const no = await onOpen(link); if (no) setError(no); });
  return (
    <section ref={box} class="work" aria-label="Linked work">
      <h3 class="lbl">Linked work</h3>
      {links.length > 0 && (
        // biome-ignore lint/a11y/noRedundantRoles: WebKit drops the list role of a list drawn without markers, so it is given back.
        <ul class="work-list" role="list">{links.map((l) => {
          const app = WORK_APPS[l.from];
          return (
            <li key={l.key}>
              <Icon name={app.icon} size={14} />
              <span class="work-t"><span>{l.title}</span> <span class="muted">{app.name}</span></span>
              <button type="button" class="btn sm" data-work={l.key} aria-label={`Open ${l.title} in ${app.name}`} title={`Open in ${app.name}`} onClick={() => void open(l)}>Open</button>
              {canWrite && <IconButton icon="x" size={12} label={`Remove ${l.title} from this task`} onClick={() => void remove(l)} />}
            </li>
          );
        })}</ul>
      )}
      <div class="work-undo" role="status">{undo && <>
        <span class="work-t">Removed “{undo.title}”. It is still in {WORK_APPS[undo.from].name}.</span>
        <button type="button" class="btn sm" data-work="undo" onClick={() => void putBack(undo)}>Undo</button>
      </>}</div>
      <ErrorNote error={error} />
    </section>
  );
}

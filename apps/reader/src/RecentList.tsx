// The rows of Continue reading on the start screen, each with a way off the list, and the Undo for it. The reading shelf
// (shelf/) lists a project's PDFs with the same rows; one the Reader has no page of has no pages (0).
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import type { Context } from "@mini/types";
import { Icon, IconButton, LinkButton, useListMotion, useMakesRoom, useProjectHere } from "@mini/kit";
import { activeContext, api, explain, sameWorkspace } from "./api";
import type { DocRecord } from "./core";
import { isFinished } from "./continueWidget";
import { onRowKey } from "./labs/PanelShell";
import { basename } from "./policy";
import { readWhen } from "./readWhen";
import { offerAction } from "./toastActions";

/** How far it is read, in the words of the shelf (shelf/model.ts). One page has no place in it to say. */
const placeOf = (d: DocRecord): string => (d.pages === 1 ? "1 page" : isFinished(d) ? `Read · ${d.pages} pages` : `Page ${d.page} of ${d.pages}`);

export function RecentList({ docs, fold = 0, onOpen, onRemove }: { docs: readonly DocRecord[]; /** How many show at first, the rest behind a row that says how many; 0 for all. */ fold?: number; onOpen: (path: string) => void; onRemove?: (doc: DocRecord) => void }) {
  const list = useRef<HTMLUListElement>(null);
  const [all, setAll] = useState(false), unfolded = useRef(false);
  // One row more is no reason to fold: the row that says so would take its place.
  const hidden = fold && !all && docs.length > fold + 1 ? docs.length - fold : 0;
  // The button goes with the press: the keyboard goes on at the first row it brought.
  useLayoutEffect(() => {
    if (!unfolded.current) return;
    unfolded.current = false;
    list.current?.querySelectorAll<HTMLElement>(".ropen")[fold]?.focus({ preventScroll: true });
  }, [all, fold]);
  // Statements and invoices often share one title: those rows say their file's name as well.
  const titles = new Map<string, number>();
  for (const d of docs) titles.set(d.title, (titles.get(d.title) ?? 0) + 1);
  const fileOf = (d: DocRecord) => ((titles.get(d.title) ?? 0) > 1 ? ` · ${basename(d.path)}` : "");
  const whenOf = (d: DocRecord) => { const when = readWhen(d.updatedAt); return when && ` · ${when}`; };
  // A PDF taken off fades where it stood, and the others close the gap. The start screen is centred, so the card itself goes to a new
  // place too: it slides there, or its rows would be cut at its edge on their way.
  const card = useRef<HTMLDivElement>(null), paths = docs.map((d) => d.path);
  useMakesRoom(card, paths.join("\n"), ":scope > [data-new]");
  useListMotion(list, paths);
  const remove = (doc: DocRecord, at: number) => {
    // The row goes with the button that was pressed: the keyboard moves to the next PDF, or to Open a PDF… after the last one.
    const rows = [...list.current?.querySelectorAll<HTMLElement>(".ropen") ?? []];
    const next = rows[at + 1] ?? rows[at - 1] ?? list.current?.closest(".empty-state")?.querySelector<HTMLElement>(".btn.primary");
    next?.focus({ preventScroll: true });
    onRemove?.(doc);
  };
  return <div ref={card}>
    <ul class="recent" ref={list} onKeyDown={onRowKey}>{(hidden ? docs.slice(0, fold) : docs).map((d, i) => <li key={d.path} data-flip-key={d.path}>
      <button type="button" class="ropen" data-row="" title={d.path} onClick={() => onOpen(d.path)}>
        <span class="doc-badge" aria-hidden="true"><Icon name="doc" size={16} /></span>
        <span class="rbody"><span class="rt">{d.title}</span>{d.pages > 0 ? <><span class="rm">{placeOf(d)}{fileOf(d)}{whenOf(d)}</span><span class="bar" aria-hidden="true"><i style={{ width: `${Math.round(d.progress * 100)}%` }} /></span></> : <span class="rm">No page saved yet{fileOf(d)}</span>}</span>
      </button>
      {onRemove && <span class="rgone"><IconButton icon="x" size={14} label={`Remove ${d.title} from this list`} title="Remove from this list" onClick={() => remove(d, i)} /></span>}
    </li>)}</ul>
    {hidden > 0 && <LinkButton class="recent-more" expanded={false} onClick={() => { unfolded.current = true; setAll(true); }}>Show {hidden} more</LinkButton>}
  </div>;
}

/** Take a PDF off the list and keep its line, so Undo on the message puts it back where it was, with its page. */
export function useRemoveRecent({ docs, take, reload, problem }: {
  /** The list as it is shown. */
  docs: () => readonly DocRecord[];
  take: (path: string) => void;
  reload: () => void;
  problem: (text: string) => void;
}): { remove: (doc: DocRecord) => void } {
  const project = useProjectHere();
  const now = useRef({ reload, problem });
  now.current = { reload, problem };
  const putBack = (doc: DocRecord, index: number, context: Context | undefined) => void api.putBack(doc, index, context).then(
    () => { if (sameWorkspace(context, activeContext())) now.current.reload(); },
    (e: unknown) => { now.current.problem(`Could not put ${doc.title} back. ${explain(e)}`); },
  );
  const remove = (doc: DocRecord) => {
    const context = activeContext(), index = docs().findIndex((d) => d.path === doc.path);
    if (index < 0) return;
    take(doc.path);
    void api.forget(doc.path, context).then(
      () => { offerAction(project ? `Removed ${doc.title} from the list, with the page you were on` : `Removed ${doc.title} from the list`, "Undo", () => putBack(doc, index, context)); },
      (e: unknown) => {
        if (!sameWorkspace(context, activeContext())) return;
        problem(`Could not remove ${doc.title}. ${explain(e)}`);
        reload();
      },
    );
  };
  return { remove };
}

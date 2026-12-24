// The rows of Continue reading on the start screen, each with a way off the list, and the Undo for it. The reading shelf
// (shelf/) lists a project's PDFs with the same rows; one the Reader has no page of has no pages (0).
import { useRef } from "preact/hooks";
import type { Context } from "@mini/types";
import { Icon, IconButton, useProjectHere } from "@mini/kit";
import { activeContext, api, explain, sameWorkspace } from "./api";
import type { DocRecord } from "./core";
import { offerAction } from "./toastActions";

export function RecentList({ docs, onOpen, onRemove }: { docs: readonly DocRecord[]; onOpen: (path: string) => void; onRemove?: (doc: DocRecord) => void }) {
  const list = useRef<HTMLUListElement>(null);
  const remove = (doc: DocRecord, at: number) => {
    // The row goes with the button that was pressed: the keyboard moves to the next PDF, or to Open a PDF… after the last one.
    const rows = [...list.current?.querySelectorAll<HTMLElement>(".ropen") ?? []];
    const next = rows[at + 1] ?? rows[at - 1] ?? list.current?.closest(".empty-state")?.querySelector<HTMLElement>(".btn.primary");
    next?.focus({ preventScroll: true });
    onRemove?.(doc);
  };
  return (
    <ul class="recent" ref={list}>{docs.map((d, i) => <li key={d.path}>
      <button type="button" class="ropen" title={d.path} onClick={() => onOpen(d.path)}>
        <span class="doc-badge" aria-hidden="true"><Icon name="doc" size={15} /></span>
        <span class="rbody"><span class="rt">{d.title}</span>{d.pages > 0 ? <><span class="rm">Page {d.page} of {d.pages}</span><span class="bar" aria-hidden="true"><i style={{ width: `${Math.round(d.progress * 100)}%` }} /></span></> : <span class="rm">No page saved yet</span>}</span>
      </button>
      {onRemove && <span class="rgone"><IconButton icon="x" size={14} label={`Remove ${d.title} from this list`} title="Remove from this list" onClick={() => remove(d, i)} /></span>}
    </li>)}</ul>
  );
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

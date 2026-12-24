// The rows of Continue reading on the start screen, each with a way off the list, and the Undo for it. The reading shelf
// (shelf/) lists a project's PDFs with the same rows; one the Reader has no page of has no pages (0).
import { useRef } from "preact/hooks";
import { mini } from "@mini/sdk";
import type { Context } from "@mini/types";
import { Icon, IconButton, useProjectHere } from "@mini/kit";
import { activeContext, api, explain, sameWorkspace } from "./api";
import type { DocRecord } from "./core";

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

const UNDO = "Undo";

/** Take a PDF off the list and keep its line, so Undo on the message puts it back where it was, with its page. */
export function useRemoveRecent({ docs, take, reload, problem }: {
  /** The list as it is shown. */
  docs: () => readonly DocRecord[];
  take: (path: string) => void;
  reload: () => void;
  problem: (text: string) => void;
}): { remove: (doc: DocRecord) => void; /** A press of a button on one of Mini's messages (`toast.action`). */ pressed: (action: unknown) => void } {
  const project = useProjectHere();
  const last = useRef<{ doc: DocRecord; index: number; context: Context | undefined; done: Promise<unknown> } | null>(null);
  const pressed = (action: unknown) => {
    const was = last.current;
    if (action !== UNDO || !was) return;
    last.current = null;
    void was.done.then(() => api.putBack(was.doc, was.index, was.context)).then(
      () => { if (sameWorkspace(was.context, activeContext())) reload(); },
      (e: unknown) => { problem(`Could not put ${was.doc.title} back. ${explain(e)}`); },
    );
  };
  const remove = (doc: DocRecord) => {
    const context = activeContext(), index = docs().findIndex((d) => d.path === doc.path);
    if (index < 0) return;
    take(doc.path);
    const done = api.forget(doc.path, context);
    const removal = { doc, index, context, done };
    last.current = removal;
    void done.then(
      () => { if (last.current === removal) mini.ui.toast(project ? `Removed ${doc.title} from the list, with the page you were on` : `Removed ${doc.title} from the list`, UNDO); },
      (e: unknown) => {
        if (last.current === removal) last.current = null;
        if (!sameWorkspace(context, activeContext())) return;
        problem(`Could not remove ${doc.title}. ${explain(e)}`);
        reload();
      },
    );
  };
  return { remove, pressed };
}

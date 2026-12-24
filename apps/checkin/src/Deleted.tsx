// Where a check-in was: "Check-in deleted. Undo", or what stopped it. It stays until the next one is deleted, undone or closed.
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import type { ComponentChild, RefObject } from "preact";
import { IconButton, LinkButton } from "@mini/kit";
import { explain, type Context, type Update } from "./core";
import { deleteOwn, putBackOwn, withUpdate } from "./deleteOwn";
import { draftKey, type DraftKv } from "./keptDraft";
import type { Client } from "./service";

interface Last { ctx: Context; update: Update; gone: boolean; problem?: string }

/** `edit`: changes the list on screen the same way. `focusEntry`: puts focus on a check-in that is back, or on the list's heading. */
export function useDeleted(o: { ctx: Context; client: Client; kv: DraftKv | undefined; edit: (change: (list: Update[]) => Update[]) => void; focusEntry: (id: string | null) => void; onNotice: (text: string) => void }) {
  const { ctx, client, kv, edit, focusEntry, onNotice } = o;
  const [last, setLast] = useState<Last | null>(null);
  const scope = useRef(ctx), busy = useRef(false), line = useRef<HTMLParagraphElement>(null), back = useRef<string | null>(null);
  scope.current = ctx;
  const go = async (update: Update, gone: boolean) => {
    if (busy.current) return;
    busy.current = true;
    onNotice("");
    try {
      await (gone ? deleteOwn : putBackOwn)(client, ctx, update);
      // Changes to it that were never saved are words of it too.
      if (gone) void kv?.delete(draftKey(ctx, `edit:${update.id}`), ctx.workspace).catch(() => {});
      if (scope.current !== ctx) return;
      edit(list => gone ? list.filter(u => u.id !== update.id) : withUpdate(list, update));
      if (!gone) back.current = update.id;
      setLast(gone ? { ctx, update, gone } : null);
    } catch (e) {
      if (scope.current === ctx) setLast({ ctx, update, gone: !gone, problem: explain(e) });
    } finally { busy.current = false; }
  };
  // The button that was pressed went with its check-in: focus goes to Undo, and from Undo to the check-in that is back.
  useLayoutEffect(() => {
    if (last?.gone) line.current?.querySelector("button")?.focus({ preventScroll: true });
    else if (back.current) { focusEntry(back.current); back.current = null; }
  }, [last]);
  const here = last?.ctx === ctx ? last : null;
  return {
    remove: (u: Update) => void go(u, true),
    /** The cards of `list`, with the line where the deleted one was, or under the one that could not be deleted. */
    place(list: readonly Update[] | undefined, cards: readonly ComponentChild[] | undefined) {
      if (!list || !cards || !here) return cards;
      const at = list.filter(u => u.createdAt > here.update.createdAt || (!here.gone && u.id === here.update.id)).length;
      return [...cards.slice(0, at), <DeletedLine key="deleted" line={line} last={here} onUndo={() => void go(here.update, false)}
        onClose={() => { setLast(null); focusEntry(here.gone ? null : here.update.id); }} />, ...cards.slice(at)];
    },
  };
}

function DeletedLine({ line, last, onUndo, onClose }: { line: RefObject<HTMLParagraphElement>; last: Last; onUndo: () => void; onClose: () => void }) {
  return <p ref={line} class="muted entry-gone">
    <span role={last.problem ? "alert" : "status"}>{last.problem ?? "Check-in deleted."}</span>
    {last.gone && <LinkButton onClick={onUndo}>{last.problem ? "Try again" : "Undo"}</LinkButton>}
    <IconButton size={14} icon="x" label="Close this message" onClick={onClose} />
  </p>;
}

// What the sheets that write something for the whole team share (NoticeDialog.tsx, DateDialog.tsx).
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, Field } from "@mini/kit";
import type { TeamRoom } from "../teamRoom";
import { modal, useStore } from "./ctx";

/**
 * Close the sheet once the person is in another workspace, or when what it was opened for is not there (`has`): there is
 * nothing to write any more. `moved` is said unless it was saved already.
 */
export function useSameTeam(team: Pick<TeamRoom<unknown>, "scope">, saved: { readonly current: boolean }, moved: string, has: boolean): void {
  const store = useStore();
  const was = useRef(team.scope.peek()?.key), key = team.scope.value?.key;
  useEffect(() => {
    if (key === was.current && has) return;
    modal.value = null;
    if (!saved.current && key !== was.current) store.say(moved, "warn");
  }, [key]);
}

/** A link that most people leave out: a button until it is asked for. */
export function LinkField({ name, value, error, onInput, onEnter }: { name: string; value: string; error?: string; onInput: (v: string) => void; onEnter: () => void }) {
  const [open, setOpen] = useState(!!value);
  if (open) return <Field label="Link (optional)" name={name} value={value} placeholder="example.com" error={error} onInput={onInput} onEnter={onEnter} />;
  return <span class="nd-add"><Button size="sm" kind="ghost" icon="link" onClick={() => { setOpen(true); setTimeout(() => document.querySelector<HTMLElement>(`[name="${name}"]`)?.focus(), 0); }}>Add a link</Button></span>;
}

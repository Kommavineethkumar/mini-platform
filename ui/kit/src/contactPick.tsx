// "Choose from People" beside a box where names are typed (docs/design/people.md, "Picked from another app"). Mini opens its own list of the
// person's contacts over the app, and the app hears one thing: the name of the one that was pressed.
//
//   watchContactPick(mini);                                    // in main.tsx, before mini.ready()
//   <Field … trailing={<PickContact onPick={(name) => onInput(addName(value, name))} />} /> // draws nothing while Mini does not offer it
//
// The shell keeps the list of apps that may (ui/shell/src/frame/contactPickFrames.ts `MAY_PICK_CONTACT`).
import { CONTACT_ASKED, CONTACT_MAY, CONTACT_PICKED, parseContactPicked } from "@mini/types/contactPick";
import { useEffect, useRef } from "preact/hooks";
import { IconButton } from "./components";
import { createLabSwitch, type LabCommandSource } from "./labSwitch";

const may = createLabSwitch(CONTACT_MAY);
/** Who waits for a name: the button that asked last. */
let waiting: { id: string; take: (name: string) => void } | null = null;
let asked = 0;

/** Listen for the shell. Call before the handshake, so nothing said right after it is missed. */
export function watchContactPick(m: LabCommandSource): () => void {
  const off = [may.watch(m), m.on("command", (cmd) => {
    if (cmd?.name !== CONTACT_PICKED) return;
    const got = parseContactPicked(cmd.args);
    if (!got || got.id !== waiting?.id) return;
    const { take } = waiting;
    waiting = null;
    take(got.name);
  })];
  return () => { for (const f of off) f(); };
}
/** For tests. */
export const setCanPickContact = may.set;

export const CHOOSE_CONTACT = "Choose from People";

/** `name` put after the names typed so far, unless it is there already. */
export function addName(typed: string, name: string): string {
  const had = typed.split(",").map((s) => s.trim()).filter(Boolean);
  return had.some((s) => s.toLocaleLowerCase() === name.toLocaleLowerCase()) ? typed : [...had, name].join(", ");
}

/** The button. A name with commas in it comes without them (`Rao, Asha` is `Rao Asha`), since the boxes it goes into put commas between people. */
export function PickContact({ onPick, disabled }: { onPick: (name: string) => void; disabled?: boolean }) {
  const can = may.use(), at = useRef<HTMLSpanElement>(null), mine = useRef(""), take = useRef(onPick);
  take.current = onPick;
  useEffect(() => () => { if (waiting?.id === mine.current) waiting = null; }, []);
  if (!can) return null;
  const ask = () => {
    if (window.parent === window) return;
    const id = `c${++asked}`, r = at.current?.getBoundingClientRect();
    mine.current = id;
    waiting = { id, take: (name) => take.current(name.replace(/\s*,\s*/g, " ").trim()) };
    window.parent.postMessage({ mini: 1, type: CONTACT_ASKED, id, ...(r ? { at: { x: Math.round(r.right), y: Math.round(r.bottom) } } : {}) }, "*");
  };
  return <span ref={at} data-pick-contact="" style={{ display: "inline-flex" }}><IconButton icon="users" label={CHOOSE_CONTACT} haspopup="dialog" disabled={disabled} onClick={ask} /></span>;
}

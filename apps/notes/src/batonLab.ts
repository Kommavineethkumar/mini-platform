// Baton's switch in Notes (labs, core setting `labs.baton`): the shell sends `command baton.state { on }` when the lab is
// on as the frame starts, and again whenever the switch changes. `watchBaton` is called from main.tsx before the app's
// first render, so the first one, sent right after `init`, is not missed. Nothing is sent back.
import { mini } from "@mini/sdk";
import { BATON_STATE, batonSwitch } from "./baton";

let on = false;
const subs = new Set<(on: boolean) => void>();

export const batonLab = {
  get on(): boolean { return on; },
  set(next: boolean): void {
    if (next === on) return;
    on = next;
    for (const fn of [...subs]) fn(on);
  },
  subscribe(fn: (on: boolean) => void): () => void { subs.add(fn); return () => { subs.delete(fn); }; },
};

/** Follow the shell's `baton.state` command; returns a function that stops it. */
export function watchBaton(m: Pick<typeof mini, "on"> = mini): () => void {
  return m.on("command", ({ name, args }) => {
    if (name !== BATON_STATE) return;
    const v = batonSwitch(args);
    if (v !== null) batonLab.set(v);
  });
}

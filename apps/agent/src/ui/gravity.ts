// Gravity, with Pins as places (labs, core setting `labs.gravity`; design hub sidebar.html#gravity and #places). The switch is a
// core setting the Agent cannot read, so the shell tells it, as it tells Notes, the Editor and the Reader: `labs.gravity {on}`
// (ui/shell/src/frame/gravityBrowser.ts). Until it does, the lab is off here. With it on, the Agent tells the shell how far through
// each pinned chat its kept spots are (core/placeMarks.ts, ui/sidebar.ts), so Places can draw the small page with the spot marked.
// Hearing the word changes nothing the Agent may do.

/** The command the shell sends (the same name as `GRAVITY_COMMAND` in the shell). */
export const GRAVITY_COMMAND = "labs.gravity";

let on = false;
const subs = new Set<(on: boolean) => void>();

/** What the shell said of Gravity, and a way to hear it change. */
export const gravityLab = {
  get on(): boolean { return on; },
  set(next: boolean): void {
    if (next === on) return;
    on = next;
    for (const fn of [...subs]) fn(on);
  },
  subscribe(fn: (on: boolean) => void): () => void { subs.add(fn); return () => { subs.delete(fn); }; },
};

/** Follow the shell's `labs.gravity` command. Returns a function that stops it. */
export function watchGravity(m: { on(ev: "command", fn: (cmd: { name: string; args?: unknown }) => void): () => void }): () => void {
  return m.on("command", (cmd) => {
    if (cmd.name !== GRAVITY_COMMAND) return;
    gravityLab.set((cmd.args as { on?: unknown } | undefined)?.on === true);
  });
}

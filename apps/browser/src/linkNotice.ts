// What the Browser says when a link from outside Mini cannot be followed ("That tab is closed."). It goes on the shell's own toast
// (the same icon, place and timing as every other app's notice), with at most one button for the next step. The shell sends the
// press back as `command toast.action` with the label pressed (as for the tidy and page-place Undo), which runs that step once.
// Only the newest note's step can run: a button left on an older toast does nothing.

export interface LinkNoticeAction { label: string; run(): void }

export interface LinkNoticeDeps {
  toast(text: string, action?: string): void;
  on(listen: (cmd: { name: string; args?: unknown }) => void): () => void;
}

export function createLinkNotice(deps: LinkNoticeDeps) {
  let pending: LinkNoticeAction | undefined;
  const off = deps.on((cmd) => {
    if (cmd?.name !== "toast.action") return;
    const pressed = (cmd.args as { action?: unknown } | undefined)?.action;
    const step = pending;
    if (!step || pressed !== step.label) return;
    pending = undefined; // taken before it runs: a second press finds nothing
    step.run();
  });
  return {
    say(text: string, action?: LinkNoticeAction): void {
      pending = action;
      deps.toast(text, action?.label);
    },
    stop(): void { pending = undefined; off(); },
  };
}

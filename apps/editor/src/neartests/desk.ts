// The Editor's side of ./near.ts, loaded with the first press: from the file in front to its tests, the short list, and the hand-offs.
import { mini } from "@mini/sdk";
import { explain, fsx } from "../files";
import { basename } from "../paths";
import type { Runnable } from "../run/model";
import { isCode } from "../scripts/testFiles";
import { type From, makeNear, runsOf } from "./near";
import type { NearPanelState, NearParts } from "./useNearTests";

/** An answer that takes longer than this says it is looking. */
const SAY_MS = 700;
export type NearDesk = ReturnType<typeof makeNearDesk>;

export function makeNearDesk(p: () => NearParts, show: (panel: NearPanelState | null) => void) {
  let asked = 0, panel: NearPanelState | null = null;
  const set = (next: NearPanelState | null) => { panel = next; show(next); };
  const key = () => `${p().seq.current}:${p().turns.current}:${p().folderTaken()}`;
  const near = makeNear({ key, open: (path) => p().docOf(path)?.toString() });
  const open = async (path: string, line?: number) => { await p().openFile(path, line ? { line } : undefined).catch(() => {}); p().view.current?.focus(); };
  const failed = (e: unknown) => mini.ui.toastError(`The folder could not be looked through. ${explain(e)}`);
  return {
    changed: near.changed,
    async go(other?: string): Promise<void> {
      const mine = ++asked, path = other ?? p().active.current, tab = p().tabs.current?.find((t) => t.path === path), v = p().view.current;
      if (!path || tab?.draft || (tab && tab.kind !== "text") || !isCode(path)) { mini.ui.toast("This kind of file has no tests to go to"); return; }
      if (p().folderTaken()) { mini.ui.toast("The folder can't be read until access comes back"); return; }
      const at = key(), fits = () => mine === asked && key() === at;
      set(null);
      const slow = setTimeout(() => { if (fits()) mini.ui.toast("Looking through the tests of this project…"); }, SAY_MS);
      try {
        const text = p().docOf(path)?.toString() ?? await fsx.read(path), line = v && p().active.current === path ? v.state.doc.lineAt(v.state.selection.main.head).number : 0;
        const from: From = { path, text, line }, went = await near.go(from);
        if (!fits()) return;
        if ("go" in went) { await open(went.go.path, went.go.line); return; }
        p().clearWay();
        set({ from, side: went.side });
      } catch (e) { if (fits()) failed(e); } finally { clearTimeout(slow); }
    },
    pick(path: string): void {
      const was = panel, mine = ++asked;
      set(null);
      if (was) void near.landing(was.from, was.side.to, path).catch(() => undefined).then((line) => { if (mine === asked) void open(path, line); });
    },
    close(): void { asked++; set(null); p().view.current?.focus(); },
    /** Another list came, or the workspace was left. */
    leave(): void { asked++; if (panel) set(null); },
    write(paths: readonly string[]): void {
      const at = key();
      set(null);
      void near.write(paths).then((a) => { if (a && key() === at) p().ask(a, paths.length === 1 ? `Tests for ${basename(paths[0] ?? "")}` : "Tests for what you changed"); }).catch(failed);
    },
    async changedRuns(): Promise<Runnable[]> {
      const c = p().folderTaken() ? null : await near.changed();
      return c ? runsOf(c) : [];
    },
  };
}

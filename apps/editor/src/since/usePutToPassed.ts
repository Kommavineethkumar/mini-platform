// Put one file back to how it was when the command last passed (../gitchanges/putBack.tsx draws it, as for the Agent's own runs). The
// Editor does it itself: it has the text, and may write. A file that is not as it was looked at is left alone until the person has
// seen what would go. Undo brings back exactly what was there, and only while nobody changed the file since.
import { useEffect, useRef, useState } from "preact/hooks";
import type { ChangedFile } from "../gitchanges/files";
import type { PutBack, PutBackWords } from "../gitchanges/putBack";
import { explain, fsx, isNotText } from "../files";
import { RESTORE, TRASH } from "../trash/trash";
import { asOnDisk, type Beside, rowsBetween, textNow } from "./past";

interface Done { path: string; /** What it was before, null: not there. */ before: string | null; after: string | null; /** In the Trash of Files. */ trash?: string }

/** `shown`: the file as it is on screen now, compared. `changed`: something was written. `call`: an action of another app. */
export function usePutToPassed({ command, file, shown, unsaved, changed, call }: { command: string; file?: ChangedFile; shown: Beside | null; unsaved: boolean; changed(): void; call(action: string, input: unknown): Promise<unknown> }): PutBack {
  const [said, setSaid] = useState<PutBack["said"]>(null), [busy, setBusy] = useState(false);
  const done = useRef<Done | null>(null), path = file?.path;
  useEffect(() => { setSaid((s) => (s?.path === path ? s : null)); }, [path]);

  const was = shown && "text" in shown.past ? shown.past : null, made = was?.text === null, gone = shown?.now === null;
  const words: PutBackWords = {
    put: gone ? "Bring this file back" : "Put back to when it passed", putTip: `This file as it was when ${command} last passed`,
    remove: "Remove this new file", removeTip: "It was not there when the command passed. It goes to the Trash",
    back: (name) => `${name} is as it was when it passed.`, changed: (name) => `${name} was changed since you looked at it, so it was left as it is.`,
  };

  const act = async (on: string, fn: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    try { await fn(); } catch (e) { setSaid({ path: on, is: "no", say: isNotText(e) ? "It is not text now, so it was left as it is." : explain(e) }); } finally { setBusy(false); }
  };
  const away = async (on: string): Promise<string | undefined> => { const id = (await call(TRASH, { path: on }) as { item?: { id?: unknown } } | null)?.item?.id; return typeof id === "string" ? id : undefined; };
  /** From `now`, which was just read, to how it was. */
  const put = async (on: string, now: string | null) => {
    if (!was) return;
    if (was.text === null) { const trash = await away(on); done.current = { path: on, before: now, after: null, ...(trash ? { trash } : {}) }; setSaid({ path: on, is: "back", made: true }); }
    else { const text = asOnDisk(was.text, now); await fsx.write(on, text, true); done.current = { path: on, before: now, after: text }; setSaid({ path: on, is: "back" }); }
    changed();
  };

  return {
    said, busy, words,
    offer: was && shown && !shown.same && said?.is !== "seeing" && !(said?.path === path && said?.is === "changed") ? { is: "there", ...(made ? { made: true as const } : {}) } : undefined,
    rows: said?.is === "seeing" && said.path === path ? said.rows : undefined,
    back: () => {
      if (path === undefined || !shown) return;
      if (unsaved) { setSaid({ path, is: "no", say: "It has edits that are not saved. Save them first, or undo them." }); return; }
      void act(path, async () => { const now = await textNow(path); if (now === shown.now) await put(path, now); else setSaid({ path, is: "changed" }); });
    },
    look: async () => {
      if (path === undefined || !was) return;
      await act(path, async () => { const now = await textNow(path); setSaid({ path, is: "seeing", seen: now ?? "\0", rows: rowsBetween(now, was.text) }); });
    },
    anyway: () => {
      if (said?.is !== "seeing") return;
      const { path: on, seen } = said;
      void act(on, async () => { const now = await textNow(on); if ((now ?? "\0") === seen) await put(on, now); else setSaid({ path: on, is: "changed" }); });
    },
    undo: () => {
      const d = done.current;
      if (said?.is !== "back" || !d || d.path !== said.path) return;
      void act(d.path, async () => {
        if ((await textNow(d.path)) !== d.after) { setSaid({ path: d.path, is: "no", say: "It was changed since, so Undo would lose that. It was left as it is." }); return; }
        if (d.trash) await call(RESTORE, { id: d.trash });
        else if (d.before === null) await away(d.path);
        else await fsx.write(d.path, d.before, true);
        done.current = null;
        setSaid({ path: d.path, is: "again" });
        changed();
      });
    },
    leave: () => setSaid(null),
  };
}

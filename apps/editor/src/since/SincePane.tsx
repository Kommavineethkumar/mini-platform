// "See what changed" from the line after a failure in Terminal (Labs, What to do after a command fails there): the files that changed
// since the command last passed, one after another in the review view, each beside how it was then. One can be put back, with Undo, and
// the Agent can be asked with the command, what failed and these changes: filled in there, not sent. Loaded with the hand-off.
import { useCallback, useEffect, useMemo, useState } from "preact/hooks";
import { Button } from "@mini/kit";
import { mini } from "@mini/sdk";
import { agoWords } from "@mini/sdk/since-pass";
import type { ChangedFile } from "../gitchanges/files";
import { ReviewPane, type Reviewed } from "../gitchanges/ReviewPane";
import { asChanged, type Beside, besidePast, sinceAsk } from "./past";
import { usePutToPassed } from "./usePutToPassed";
import type { Since } from "./useSince";

const none = () => {}, NONE: Reviewed["look"]["looked"] = new Map();
const short = (command: string): string => (command.length > 40 ? `${command.slice(0, 39)}…` : command);

/** `changed`: a file was written here. */
export function SincePane({ since, unsaved, onEdit, changed }: { since: Since; unsaved: ReadonlySet<string>; onEdit(file: ChangedFile, line?: number): void; changed(): void }) {
  const pass = since.pass, files = useMemo(() => pass?.files.map(asChanged) ?? [], [pass, since.stamp]);
  const i = Math.max(0, files.findIndex((f) => f.path === since.path)), listed = files[i];
  const [shown, setShown] = useState<{ path: string; is: Beside } | null>(null), [asking, setAsking] = useState(false);
  const compare = useCallback(async (path: string): Promise<Beside> => {
    const f = pass?.files.find((x) => x.path === path);
    if (!pass || !f) throw new Error("This file is not among them.");
    const is = await besidePast(pass, f);
    setShown({ path, is });
    return is;
  }, [pass]);
  useEffect(() => { setShown(null); }, [pass]);
  // Once it is read, what it is now counts: it may have been put back, or changed again.
  const seen = shown && shown.path === listed?.path ? shown.is : null, there = seen && "text" in seen.past ? seen : null;
  const file: ChangedFile | undefined = listed && there ? { ...listed, kind: there.now === null ? "deleted" : there.past && "text" in there.past && there.past.text === null ? "new" : "changed" } : listed;
  const back = usePutToPassed({ command: short(pass?.command ?? ""), file, shown: seen, unsaved: !!file && unsaved.has(file.path), changed, call: (action, input) => mini.call(action, input) });
  // It opens with the hand-off, often before the Editor is on screen, where nothing can take the keyboard: once it can, J and K work at once.
  useEffect(() => {
    const take = () => { if (document.activeElement === document.body) document.querySelector<HTMLElement>(".rv .rv-body")?.focus({ preventScroll: true }); };
    const off = mini.on("visibility", (v) => { if (v) requestAnimationFrame(take); });
    window.addEventListener("focus", take);
    return () => { off(); window.removeEventListener("focus", take); };
  }, []);
  if (!pass) return null;

  const ask = async () => {
    setAsking(true);
    try {
      const all = [];
      for (const f of pass.files) all.push({ file: f, is: await besidePast(pass, f).catch(() => null) });
      await mini.intents.send(sinceAsk(pass, agoWords(pass.passedAt, Date.now()), all)); // what went wrong there, Mini has said itself
    } catch { mini.ui.toastError("Could not hand the changes to the Agent. Try again."); } finally { setAsking(false); }
  };
  const git: Reviewed = {
    files, asked: null, listed: true, head: "", compare, refresh: async () => changed(), toList: since.close,
    look: { file, queue: files, place: i + 1, step: (dir) => { const to = files[i + dir]; if (to) since.go(to.path); }, looked: NONE, left: 0, others: 0, ended: false, notes: [], fine: none, undo: none, note: none, dropNote: none, end: none, start: none, widen: none, leave: since.close, sendNotes: async () => {} },
    than: {
      label: "Changed since it passed", more: pass.more ?? 0, from: `When ${short(pass.command)} passed, ${agoWords(pass.passedAt, Date.now())}`, close: "Close", back,
      words: { since: "it passed", failed: "Can't show how it was" },
      acts: <Button size="sm" kind="primary" icon="agent" disabled={asking} title="Puts the command, what failed and these changes in the Agent's box, for you to read and send" onClick={() => void ask()}>Ask the Agent</Button>,
    },
  };
  return <ReviewPane git={git} unsaved={unsaved} onEdit={onEdit} />;
}

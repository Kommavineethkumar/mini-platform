// The words Voice gets wrong, for the offer after a correction and the list in Settings. Kept only in a personal workspace: in a team's,
// somebody else may be signed in on this computer when Voice opens again, and the names a person talks about are their own.
import { useEffect, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { isPersonalWorkspaceId } from "@mini/types/workspace";
import { changeFixes, FIXES_KEY, readFixes, withFix, withoutFix, type WordFix } from "../core/wordFixes";

export interface WordFixes {
  list: readonly WordFix[];
  /** Rejects when it could not be saved; false when there was no room or nothing to add. */
  add(fix: WordFix): Promise<boolean>;
  remove(from: string): Promise<boolean>;
}
const own = (): boolean => isPersonalWorkspaceId(mini.context?.workspace);

/** Undefined where they cannot be kept. */
export function useWordFixes(): WordFixes | undefined {
  const [list, setList] = useState<readonly WordFix[]>([]);
  const [here, setHere] = useState(own);
  useEffect(() => {
    let live = true;
    const read = () => {
      setHere(own());
      if (!own()) { setList([]); return; }
      void mini.kv.get(FIXES_KEY).then((raw) => { if (live) setList(own() ? readFixes(raw) : []); }, () => { /* keep what is shown */ });
    };
    read();
    const offs = [mini.on("storage.changed", (e) => { if (e.key === FIXES_KEY) read(); }), mini.on("context", () => { setList([]); read(); })];
    return () => { live = false; for (const off of offs) off(); };
  }, []);
  const change = async (fn: (now: WordFix[]) => WordFix[] | null): Promise<boolean> => {
    if (!own()) return false;
    const done = await changeFixes(mini.kv, fn);
    if (done) setList(readFixes(await mini.kv.get(FIXES_KEY)));
    return done;
  };
  return here ? { list, add: (fix) => change((now) => withFix(now, fix)), remove: (from) => change((now) => withoutFix(now, from)) } : undefined;
}

// What the person taught Voice, for its own view: the terms, the saved texts and the writing styles, kept beside their corrections
// (ui/useWordFixes.ts) and read again when another view or window changes them.
import { useEffect, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { ownFixesKey } from "../session/teamOf";
import { changeWords, readTaught, wordsKeyBeside, type Taught } from "./lexicon";

export interface Words {
  phase: "opening" | "failed" | "open";
  now: Taught;
  /** Rejects when it could not be saved; false when there was no room or nothing to do. */
  change(fn: (now: Taught) => Partial<Taught> | null): Promise<boolean>;
  retry(): void;
}
const place = (): string | null => { const at = ownFixesKey(mini); return at ? wordsKeyBeside(at) : null; };

/** Undefined where they cannot be kept: a team's workspace while it is not known who is signed in. */
export function useWords(): Words | undefined {
  const [here, setHere] = useState(place), [turn, setTurn] = useState(0);
  const [state, setState] = useState<{ phase: Words["phase"]; now: Taught }>({ phase: "opening", now: readTaught(null) });
  const at = useRef(here);
  useEffect(() => {
    let live = true;
    const read = (fresh = false) => {
      const key = place();
      at.current = key; setHere(key);
      if (!key) return;
      if (fresh) setState({ phase: "opening", now: readTaught(null) });
      void mini.kv.get(key).then((raw) => { if (live && at.current === key) setState({ phase: "open", now: readTaught(raw) }); },
        () => { if (live && at.current === key) setState((was) => (was.phase === "open" ? was : { ...was, phase: "failed" })); });
    };
    read(turn > 0);
    const offs = [mini.on("storage.changed", (e) => { if (e.key === at.current) read(); }), mini.on("context", () => read(true))];
    return () => { live = false; for (const off of offs) off(); };
  }, [turn]);
  if (!here) return undefined;
  return {
    ...state, retry: () => setTurn((n) => n + 1),
    async change(fn) {
      const key = place();
      if (!key || key !== here) return false;
      const done = await changeWords(mini.kv, key, fn);
      if (done) { const now = readTaught(await mini.kv.get(key)); if (at.current === key) setState({ phase: "open", now }); }
      return done;
    },
  };
}

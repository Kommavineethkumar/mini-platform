// "Work through it in Terminal" in a note's More menu: opens the note's commands as steps beside a shell (Labs, off by default; the
// switch is Terminal's). Only the note's id travels (docs/design/cross-app-flow.md); Terminal reads the note itself, puts a command at
// the prompt on the person's press, and never presses Enter. Offered while the note has a command, by the reader Terminal uses, and
// Terminal says that it can take one. A team's shared note cannot be read by its id, so it does not get the row.
import { mini } from "@mini/sdk";
import { useEffect, useState } from "preact/hooks";
import { kindOf, type NoteView } from "../core";
import { runKindOf } from "./starters";

const TERMINAL = "dev.mini.terminal", READY = "terminal.steps.ready.v1";

/** What the row does, or undefined when it is not offered. `shared`: the note lives in a team's space. */
export function useStepsThis(note: NoteView | undefined, shared: boolean): (() => void) | undefined {
  // Which note has commands, and which one Terminal can take: another note starts from nothing, so its menu never shows the row of
  // the one before. Terminal is asked once for a note, not at every word written in it.
  const [has, setHas] = useState<string | null>(null), [here, setHere] = useState<string | null>(null);
  const id = note?.id ?? null;
  // A recipe or notebook note runs in an app of its own. The mark is enough to pass over the many notes with no code at all.
  const text = note && !shared && !runKindOf(kindOf(note)) && /`|~~~/.test(note.text) ? note.text : null;
  useEffect(() => {
    if (!text) { setHas(null); return; }
    let live = true;
    void import("@mini/kit/src/noteSteps").then((m) => { if (live) setHas(m.hasSteps(text) ? id : null); }, () => {});
    return () => { live = false; };
  }, [id, text]);
  const asking = has === id ? id : null;
  useEffect(() => {
    setHere(null);
    if (!asking) return;
    let live = true;
    // Refused or not found: no Terminal here, or an older one.
    void mini.invoke(READY, {}, { waitMs: 0 }).then((r) => { if (live && r.status === "ok" && (r.output as { on?: unknown } | null)?.on === true) setHere(asking); }, () => {});
    return () => { live = false; };
  }, [asking]);
  if (!asking || here !== asking) return undefined;
  return () => { mini.ui.openView({ app: TERMINAL, view: "main", params: { steps: { noteId: asking } } }); };
}

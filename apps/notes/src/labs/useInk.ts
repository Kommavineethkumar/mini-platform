// Circle it (labs; src/ink.ts, src/inkView.ts): the shell reads a pen stroke over this pane and asks which block of the open
// note is under it (`ink.at`, read only). Only after the person pressed Do it does it pick (select) a block or cut one, which
// goes through the same path as typing; a cut can be put back (`ink.uncut`). Only the shell sends these commands.
import { useEffect, useRef } from "preact/hooks";
import { mini } from "@mini/sdk";
import { cableRefusal, type CableState } from "../cables";
import { INK_AT, INK_CUT, INK_FOLLOW, INK_FOLLOW_READ, INK_PICK, INK_UNCUT } from "../ink";
import { makeInkActs } from "../inkView";
import type { Announce, NotesRefs, Ref } from "../ui/types";

export function useInk(
  { selRef, draftRef, taRef, previewRef }: NotesRefs,
  { draft, cableStateRef, onInput, announce }: { draft: string; cableStateRef: Ref<() => CableState>; onInput: (text: string) => void; announce: Announce },
) {
  const onInputRef = useRef(onInput); onInputRef.current = onInput;
  const inkActs = useRef<ReturnType<typeof makeInkActs> | null>(null);
  inkActs.current ??= makeInkActs({
    text: () => draftRef.current,
    noteId: () => (selRef.current.kind === "note" ? selRef.current.id : null),
    ta: () => taRef.current,
    preview: () => previewRef.current,
    // A cut is the person's own edit, like typing, so a team note takes it; the rest of the cable's reasons hold.
    refusal: () => cableRefusal({ ...cableStateRef.current(), team: false }),
    edit: (next) => onInputRef.current(next),
    announce: (t) => announce(t),
  });
  // Each edit of the open note moves the paragraphs an arrow's cable follows (one edited stretch at a time).
  useEffect(() => { inkActs.current?.track(); }, [draft]);
  useEffect(() => {
    const ink = () => inkActs.current;
    const offs = [
      mini.handle(INK_AT, (input: unknown) => ink()?.at(input) ?? { block: null }),
      mini.handle(INK_PICK, (input: unknown) => ink()?.pick(input) ?? { ok: false, reason: "Notes is not ready." }),
      mini.handle(INK_CUT, (input: unknown) => ink()?.cut(input) ?? { ok: false, reason: "Notes is not ready." }),
      mini.handle(INK_UNCUT, (input: unknown) => ink()?.uncut(input) ?? { ok: false, reason: "Notes is not ready." }),
      // An arrow's cable follows its paragraph as it changes (Patch cables): the shell asks for it now and then. Reads only.
      mini.handle(INK_FOLLOW, (input: unknown) => ink()?.follow(input) ?? { ok: false, reason: "Notes is not ready." }),
      mini.handle(INK_FOLLOW_READ, (input: unknown) => ink()?.read(input) ?? { ok: false, reason: "Notes is not ready." }),
    ];
    return () => { for (const off of offs) off(); };
  }, []);
}

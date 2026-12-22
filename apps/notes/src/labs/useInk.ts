// Circle it (labs; src/ink.ts, src/inkView.ts): the shell reads a pen stroke over this pane and asks which block of the open
// note is under it (`ink.at`, read only). Only after the person pressed Do it does it pick (select) a block or cut one, which
// goes through the same path as typing; a cut can be put back (`ink.uncut`). Only the shell sends these commands.
import { useEffect, useRef } from "preact/hooks";
import { mini } from "@mini/sdk";
import { cableRefusal, type CableState } from "../cables";
import { INK_AT, INK_CUT, INK_FOLLOW, INK_FOLLOW_READ, INK_PICK, INK_UNCUT } from "../ink";
import { makeInkActs, type InkAnswer } from "../inkView";
import type { Announce, NotesRefs, Ref } from "../ui/types";

export function useInk(
  { selRef, shownSel, draftRef, taRef, previewRef, workspace }: NotesRefs,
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
    // The shell prompt can stay open as Notes changes selection. Scope its opaque block ID to this visit, not the note name
    // or its words: two notes can contain the same paragraph, and reopening one is a new visit.
    let visit: { owner: typeof selRef.current; ws: string | undefined; prefix: string } | undefined;
    const visibleOwner = () => {
      const owner = selRef.current;
      return owner.kind === "note" && owner === shownSel.current && workspace.current === mini.context?.workspace ? owner : null;
    };
    const readBlock = (input: unknown) => {
      const owner = visibleOwner();
      if (!owner) return { block: null };
      const block = ink()?.at(input).block;
      if (!block) return { block: null };
      const ws = workspace.current;
      if (visit?.owner !== owner || visit.ws !== ws) visit = { owner, ws, prefix: `${crypto.randomUUID()}:` };
      return { block: { ...block, id: visit.prefix + block.id } };
    };
    const onBlock = (method: "pick" | "cut" | "follow", input: unknown): InkAnswer => {
      const payload = typeof input === "object" && input !== null ? input as Record<string, unknown> : {};
      const { id } = payload, owner = visibleOwner();
      if (!visit || visit.owner !== owner || visit.ws !== workspace.current || typeof id !== "string" || !id.startsWith(visit.prefix)) {
        return { ok: false, reason: "Read the paragraph in the open note again." };
      }
      return ink()?.[method]({ ...payload, id: id.slice(visit.prefix.length) }) ?? { ok: false, reason: "Notes is not ready." };
    };
    const offs = [
      mini.handle(INK_AT, readBlock),
      mini.handle(INK_PICK, (input: unknown) => onBlock("pick", input)),
      mini.handle(INK_CUT, (input: unknown) => onBlock("cut", input)),
      mini.handle(INK_UNCUT, (input: unknown) => ink()?.uncut(input) ?? { ok: false, reason: "Notes is not ready." }),
      // An arrow's cable follows its paragraph as it changes (Patch cables): the shell asks for it now and then. Reads only.
      mini.handle(INK_FOLLOW, (input: unknown) => onBlock("follow", input)),
      mini.handle(INK_FOLLOW_READ, (input: unknown) => ink()?.read(input) ?? { ok: false, reason: "Notes is not ready." }),
    ];
    return () => { for (const off of offs) off(); };
  }, []);
}

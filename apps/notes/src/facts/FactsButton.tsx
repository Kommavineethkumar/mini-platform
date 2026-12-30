// "Update facts" under a report the Agent wrote: reads its figures from the apps again and puts them in the note, as an edit with
// Undo. What the person wrote stays, and a figure they changed is left and counted. The Agent holds how each fact is read
// (`agent.report.facts.v1`) and does the reading, by its own rules, with no model; Notes only asks and writes the text.
import { mini } from "@mini/sdk";
import { Button } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import { mayHoldFacts } from "./footnotes";

const ACTION = "agent.report.facts.v1";
interface Change { name: string; from: string; to: string }
interface Answer { known: boolean; count?: number; text?: string; changed?: Change[]; kept?: string[]; notRead?: { name: string; why: string }[] }

const facts = (n: number) => (n === 1 ? "1 fact" : `${n} facts`);
/** One line for the person: what changed, and what did not and why. */
export function updatedWords(a: Pick<Answer, "changed" | "kept" | "notRead">): string {
  const changed = a.changed?.length ?? 0, kept = a.kept?.length ?? 0, missed = a.notRead ?? [];
  const parts = [changed ? `${facts(changed)} updated.` : missed.length ? "" : "Everything is up to date."];
  if (kept) parts.push(`${kept === 1 ? "One you changed was" : `${kept} you changed were`} left as you wrote ${kept === 1 ? "it" : "them"}.`);
  if (missed.length) parts.push(`${facts(missed.length)} could not be read: ${(missed[0]?.why ?? "").replace(/\.?$/, ".")}`);
  return parts.filter(Boolean).join(" ");
}

export function FactsButton({ noteId, text, fixed, onChange }: {
  noteId: string; text: string; fixed: boolean;
  /** Write the note with an Undo, only while it still reads `before` (todos/TickedMenu.tsx `useListAgain`). */
  onChange: (noteId: string | null, before: string, after: string, said: string, back?: string) => void;
}) {
  const [known, setKnown] = useState<string | null>(null), [busy, setBusy] = useState(false);
  const may = mayHoldFacts(text), now = useRef({ noteId, text });
  now.current = { noteId, text };
  useEffect(() => {
    setKnown(null);
    if (!may) return;
    let live = true;
    // Without the Agent, or with an older one, there is nothing to offer.
    void mini.invoke(ACTION, { id: noteId }, { waitMs: 0 }).then((r) => { if (live && r.status === "ok" && (r.output as Answer | null)?.known === true) setKnown(noteId); }).catch(() => undefined);
    return () => { live = false; };
  }, [noteId, may]);
  if (known !== noteId || !may) return null;
  const update = async () => {
    setBusy(true);
    try {
      // Typed on meanwhile: the new facts go into the words as they are now.
      for (let tries = 0; tries < 3; tries++) {
        const before = now.current.text, r = await mini.invoke(ACTION, { id: noteId, text: before }, { waitMs: 0 });
        if (now.current.noteId !== noteId) return;
        if (r.status !== "ok") throw new Error("The Agent could not read them.");
        const a = r.output as Answer;
        if (!a.known || typeof a.text !== "string") throw new Error("The Agent no longer knows where these facts come from.");
        if (now.current.text !== before) continue;
        const said = updatedWords(a);
        if (a.text !== before) onChange(noteId, before, a.text, said, "The facts are back as they were");
        else void mini.ui.toast(said);
        return;
      }
      void mini.ui.toast("The note kept changing. Stop typing for a moment, then try again.");
    } catch (e) {
      mini.ui.toastError(`The facts were not updated. ${String((e as Error)?.message ?? e)}`);
    } finally { setBusy(false); }
  };
  return <Button class="on-tasks" kind="ghost" size="sm" icon="refresh" busy={busy} disabled={fixed || busy} title="Read the figures from your apps again. What you wrote stays." onClick={() => void update()}><span class="on-words">Update facts</span></Button>;
}

// Customs (labs, moonshots.html#customs), round nineteen: the customs note for bringing a note across. "Bring it into this
// room" on a stop no longer copies a note the person has not seen here: it opens this note, holding the other Room's note
// for the person to read and edit, and only what it holds when they press "Bring this into <room>" crosses, as a copy in
// this Room (the original stays where it was). The agent never sees it unless it crosses. Cancel, or Escape, and nothing
// moves. Ctrl+Enter (Cmd+Enter on a Mac) is the press, so accepting a good note takes one key.
import { useEffect, useRef } from "preact/hooks";
import { Button, TextArea } from "@mini/kit";
import { MAX_DETAIL, MAX_TEXT } from "../core/memory/limits";
import type { Controller } from "./controller";

export function CustomsBring({ c }: { c: Controller }) {
  const x = c.state.customsBring;
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    box.current?.querySelector("textarea")?.focus();
  }, [x?.stepId]);
  if (!x) return null;
  const from = x.roomName ?? "the other room";
  const here = x.hereName ?? "this room";
  const bringing = x.state === "bringing";
  const empty = !x.text.trim();
  const currentDraft = () => {
    const current = c.state.customsBring;
    return current?.runId === x.runId && current.stepId === x.stepId && current.state === "editing" ? current : undefined;
  };
  const bring = () => { if (currentDraft()?.text.trim()) void c.bringNote(); };
  const cancel = () => { if (currentDraft()) c.closeBring(); };
  const edit = (patch: Parameters<Controller["editBring"]>[0]) => { if (currentDraft()) c.editBring(patch); };
  const onKeyDown = (e: KeyboardEvent) => {
    const current = currentDraft();
    if (!current) return;
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      cancel();
    } else if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && current.text.trim()) {
      e.preventDefault();
      bring();
    }
  };
  return (
    // biome-ignore lint/a11y/useSemanticElements: a panel of the note and its presses, not a form; a fieldset brings a form's box and disabled semantics
    <div ref={box} class="customs-note" role="group" aria-label={`Note from ${from}`} onKeyDown={onKeyDown}
      style={{ display: "flex", flexDirection: "column", gap: "var(--sp-15)", flexBasis: "100%", maxWidth: 560 }}>
      <TextArea label="Your note: the only thing that goes to the other room" rows={3} value={x.text} maxLength={MAX_TEXT} disabled={bringing}
        onInput={(v) => edit({ text: v })}
        hint={`This is the note kept in ${from}. Only you see it here, not the agent. Take out anything that should stay there.`} />
      {x.detail !== undefined && (
        <TextArea label="Its detail" rows={2} value={x.detail} maxLength={MAX_DETAIL} disabled={bringing}
          onInput={(v) => edit({ detail: v })} hint="Clear it to leave the detail behind." />
      )}
      <div style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: "var(--sp-15)" }}>
        <Button size="sm" kind="primary" disabled={bringing || empty} onClick={bring}>{`Bring this into ${here}`}</Button>
        <Button size="sm" kind="ghost" disabled={bringing} onClick={cancel}>Cancel</Button>
      </div>
      <span class="muted">{empty
        ? "Write what should cross, or cancel to leave it there."
        : `A copy goes into ${here}, and the note in ${from} stays as it is. Ctrl+Enter brings it.`}</span>
    </div>
  );
}

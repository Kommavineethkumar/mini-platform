// Customs (labs, moonshots.html#customs), the crossing: the customs note, the one short text the person reads and edits,
// which is the only thing that crosses to the other Room. It opens from a stop's "Ask in … instead" with only the
// person's own question in it, and their press copies it for the other Room: the shell has no call that lets the Agent
// start a run in, or move the window to, another Room, so the person pastes it into a new chat there. The answer stays
// in that Room; nothing flows back by itself.
import { Button, TextArea } from "@mini/kit";
import { MAX_CUSTOMS_NOTE, crossingDoneText, crossingPressLabel } from "../core/memory/customs";
import type { Controller } from "./controller";

export function CustomsNote({ c }: { c: Controller }) {
  const x = c.state.customsCrossing;
  if (!x) return null;
  const where = x.roomName ?? "that room";
  return (
    <div class="customs-note" role="group" aria-label={`Customs note for ${where}`}
      style={{ display: "flex", flexDirection: "column", gap: "var(--sp-15)", flexBasis: "100%", maxWidth: 560 }}>
      <TextArea label="Customs note: the only thing that crosses" rows={3} value={x.text} maxLength={MAX_CUSTOMS_NOTE}
        onInput={(v) => c.editCrossing(v)}
        hint={`Only your question is here, nothing this run read or wrote. Edit it freely before it goes to ${where}.`} />
      <div style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: "var(--sp-15)" }}>
        {x.state === "copied"
          ? <Button size="sm" kind="ghost" onClick={() => c.closeCrossing()}>Done</Button>
          : <>
              <Button size="sm" kind="primary" disabled={!x.text.trim()} onClick={() => void c.crossOver()}>{crossingPressLabel(x)}</Button>
              <Button size="sm" kind="ghost" onClick={() => c.closeCrossing()}>Cancel</Button>
            </>}
      </div>
      {x.state === "copied" && <span role="status">{crossingDoneText(x)}</span>}
      {x.state === "failed" && <span role="status" style={{ color: "var(--danger-ink)" }}>{x.error}</span>}
      {x.state === "editing" && <span class="muted">Mini cannot open another room from here yet, so this copies the note for you to paste there.</span>}
    </div>
  );
}

// Customs (labs, moonshots.html#customs), the crossing: the customs note, the one short text the person reads and edits,
// which is the only thing that crosses to the other Room. It opens from a stop's "Ask in … instead" with only the
// person's own question in it. Their press asks Mini to take it there (`room.ask`): Mini shows its own card, and only the
// person's press on that card moves the window to that Room and puts the question in the Agent's composer there, unsent.
// When Mini cannot (the lab is off, an older shell, a refusal), the note is copied for the person to paste instead. The
// answer stays in that Room; nothing flows back by itself.
// Round fifty-nine: "Start fresh in <room>", the hub's "Start fresh in Birch, no note": the same card from Mini, but nothing
// crosses, not even the question; the Agent there opens an empty new chat. Offered only where Mini can ask.
import { Button, TextArea } from "@mini/kit";
import { freshDoneText, freshLabel } from "../core/customs-arrival";
import { MAX_CUSTOMS_NOTE, crossingAskLabel, crossingAskedText, crossingDoneText, crossingPressLabel } from "../core/memory/customs";
import type { Controller } from "./controller";

export function CustomsNote({ c }: { c: Controller }) {
  const x = c.state.customsCrossing;
  if (!x) return null;
  const where = x.roomName ?? "that room";
  const ask = c.canAskAcross(x);
  const crossed = x.state === "copied" || x.state === "asked" || x.state === "started";
  const asking = x.state === "asking";
  return (
    <div class="customs-note" role="group" aria-label={`Customs note for ${where}`}
      style={{ display: "flex", flexDirection: "column", gap: "var(--sp-15)", flexBasis: "100%", maxWidth: 560 }}>
      <TextArea label="Customs note: the only thing that crosses" rows={3} value={x.text} maxLength={MAX_CUSTOMS_NOTE} disabled={asking}
        onInput={(v) => c.editCrossing(v)}
        hint={`Only your question is here, nothing this run read or wrote. Edit it freely before it goes to ${where}.`} />
      <div style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: "var(--sp-15)" }}>
        {crossed
          ? <Button size="sm" kind="ghost" onClick={() => c.closeCrossing()}>Done</Button>
          : <>
              <Button size="sm" kind="primary" disabled={asking || !x.text.trim()} onClick={() => void c.crossOver()}>{ask ? crossingAskLabel(x) : crossingPressLabel(x)}</Button>
              {ask && <Button size="sm" kind="ghost" disabled={asking || !x.text.trim()} onClick={() => void c.copyCrossing()}>Copy</Button>}
              {ask && <Button size="sm" kind="ghost" disabled={asking} onClick={() => void c.startFresh()}>{freshLabel(x)}</Button>}
              <Button size="sm" kind="ghost" disabled={asking} onClick={() => c.closeCrossing()}>Cancel</Button>
            </>}
      </div>
      {crossed && <span role="status">{x.state === "copied" ? crossingDoneText(x) : x.state === "started" ? freshDoneText(x) : crossingAskedText(x)}</span>}
      {asking && <span role="status">{`Answer Mini's card to go to ${where}.`}</span>}
      {x.declined && <span role="status">You cancelled in Mini. Nothing moved.</span>}
      {x.error && !crossed && <span role="status" style={{ color: "var(--danger-ink)" }}>{x.error}</span>}
      {x.state === "editing" && !x.error && !x.declined && <span class="muted">{ask
        ? `Mini asks you before it opens ${where}. The question arrives there as a draft, and nothing is sent.`
        : "Mini cannot open another room from here, so this copies the note for you to paste there."}</span>}
    </div>
  );
}
